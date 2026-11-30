import { WebIO } from '@gltf-transform/core';
import { DEFAULT_MAGNET, type ModelSpecInput, type Section } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { buildModelArtifacts } from './artifacts.ts';
import { type BoxLikeShape, boxPlateSection, boxPlateThicknessRange } from './connectors/box.ts';
import { type BoxPlateSection, cutOfSection } from './connectors/frame.ts';
import { defaultRoundConnector } from './connectors/round-capacity.ts';
import { InvalidModelSpecError } from './errors.ts';
import { readThreeMf } from './export/three-mf.test-helper.ts';
import { loadGeometryKernel } from './kernel.ts';
import { dot, findMeshDefects, measureMesh, type TriangleMesh, type Vec3, vertexAt, vertexCount } from './mesh.ts';
import { type GeneratedModel, generateModel, type ModelSection, type Solid } from './model.ts';
import { plateOutline, type SectionPlateGeometry } from './plate.ts';
import type { Plane } from './section.ts';
import { MAX_CIRCLE_DEVIATION_MM } from './shapes/round.ts';

const kernel = await loadGeometryKernel();
const SCALE = { longestDimensionMm: 60 };
const PLATE = { thicknessMm: 1.6, marginMm: 10 } as const;
// Positions of a model some ten millimetres across, read back from float32 meshes.
const MESH_ROUNDOFF_MM = 1e-4;

type BoxShapeInput = Extract<
  ModelSpecInput['shape'],
  { kind: 'cube' | 'cuboid' | 'parallelepiped' | 'prism' | 'pyramid' | 'tetrahedron' }
>;
type Connector = NonNullable<Section['connector']>;

const CUBE = { kind: 'cube' } as const;
// Leaning along +X and +Y over a 60° base.
const OBLIQUE = {
  kind: 'parallelepiped',
  baseSideRatio: 0.7,
  heightRatio: 1.1,
  baseAngleDeg: 60,
  offsetXRatio: 0.3,
  offsetYRatio: 0.2,
} as const;
const HEXAGONAL = { kind: 'prism', baseSides: 6, heightRatio: 1.2, offsetXRatio: 0.4, offsetYRatio: 0 } as const;
const PYRAMID = { kind: 'pyramid', baseSides: 4, heightRatio: 1 } as const;
const TETRAHEDRON = { kind: 'tetrahedron' } as const;

const inclined = (inclinationDeg: number, directionDeg: number, positionPercent: number, secondPositionPercent?: number) =>
  ({
    type: 'inclined',
    inclinationDeg,
    directionDeg,
    positionPercent,
    ...(secondPositionPercent === undefined ? {} : { secondPositionPercent }),
  }) as const;

const spec = (
  shape: BoxShapeInput,
  section: object,
  plate: { thicknessMm: number; marginMm: number } | undefined = PLATE,
  connector?: Connector,
): ModelSpecInput => ({
  shape,
  scale: SCALE,
  section: {
    ...section,
    ...(plate === undefined ? {} : { plate }),
    ...(connector === undefined ? {} : { connector }),
  } as Section,
});

const points = (mesh: TriangleMesh): Vec3[] => Array.from({ length: vertexCount(mesh) }, (_, index) => vertexAt(mesh, index));
/** Where a mesh lies along a plane's normal, from the plane. */
const signedExtent = (mesh: TriangleMesh, { normal, offset }: Plane) => {
  const heights = points(mesh).map((point) => dot(normal, point) - offset);
  return { min: Math.min(...heights), max: Math.max(...heights) };
};
const solidsOf = (model: GeneratedModel, part: Solid['part']) => model.solids.filter((solid) => solid.part === part);

/** The engine's own section with a plate on the given plane, as the model was built from. */
const plateSectionOf = (model: GeneratedModel, atSecond = false): BoxPlateSection => {
  const section = model.spec.section as Section;
  const cut = cutOfSection((atSecond ? { ...section, atSecond: true } : section) as Section);
  return boxPlateSection(model.spec.shape as BoxLikeShape, model.spec.scale, cut as never);
};

/**
 * The plate's outline against the section it shows, by their support functions within the plane: in every direction the
 * outline reaches the margin beyond the polygon of the solid between the plate's faces, less the inscribed arcs' chord
 * deviation, and exactly the margin along each of that polygon's edge normals; nowhere more than twice the margin, which a
 * sharp corner's square cut keeps.
 */
function expectOutlineFollows(geometry: SectionPlateGeometry, section: BoxPlateSection): void {
  const { origin, u, v } = geometry.frame;
  const local = (point: Vec3): [number, number] => {
    const d: Vec3 = [point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]];
    return [dot(d, v), dot(d, u)];
  };
  const outline = plateOutline(geometry);
  const slab = (section.slabPoints ?? []).map(local);
  const middle = section.contour.map(local);
  const support = (cloud: readonly (readonly [number, number])[], angle: number) =>
    Math.max(...cloud.map(([x, y]) => x * Math.cos(angle) + y * Math.sin(angle)));
  for (let step = 0; step < 720; step += 1) {
    const angle = (step / 720) * 2 * Math.PI;
    const reach = support(outline, angle);
    expect(reach - support(slab, angle)).toBeGreaterThanOrEqual(geometry.margin - MAX_CIRCLE_DEVIATION_MM - 1e-9);
    expect(reach - support(slab, angle)).toBeLessThanOrEqual(2 * geometry.margin + 1e-9);
    expect(reach - support(middle, angle)).toBeGreaterThanOrEqual(geometry.margin - MAX_CIRCLE_DEVIATION_MM - 1e-9);
  }
  for (const corner of geometry.corners ?? []) {
    for (const angle of [corner.lo, corner.hi]) {
      expect(support(outline, angle) - support(slab, angle)).toBeCloseTo(geometry.margin, 9);
    }
  }
}

/** A plate centred on its plane, T thick along its normal, on or above the solid's base, and one closed solid. */
function expectPlateOn(plate: Solid, plane: Plane, geometry: SectionPlateGeometry): void {
  expect(findMeshDefects(plate.mesh)).toEqual([]);
  const across = signedExtent(plate.mesh, plane);
  expect(across.min).toBeCloseTo(-geometry.thickness / 2, 4);
  expect(across.max).toBeCloseTo(geometry.thickness / 2, 4);
  expect(plate.measurements.bounds.min[2]).toBeGreaterThanOrEqual(geometry.standingLevel - MESH_ROUNDOFF_MM);
}

const singleCases = [
  ['an inclined section of a cube', CUBE, inclined(35, 20, 45)],
  ['an inclined section of an oblique parallelepiped', OBLIQUE, inclined(30, 20, 40)],
  ['an inclined section of an oblique hexagonal prism', HEXAGONAL, inclined(40, 150, 55)],
  ['an inclined section of a pyramid through its base', PYRAMID, inclined(50, 60, 30)],
  ['a horizontal section of a tetrahedron', TETRAHEDRON, inclined(0, 0, 40)],
] as const;

describe('a section plate on a solid with named vertices', () => {
  it.each(singleCases)('%s: the parts leave the slab, the plate fills it and follows the section polygon', (_, shape, cut) => {
    const model = generateModel(kernel, spec(shape, cut));
    const section = model.section as ModelSection;
    const geometry = section.plate as SectionPlateGeometry;
    expect(model.name).toMatch(/-inclined-section-plate$/);
    const parts = model.solids.filter((solid) => solid.part !== 'plate');
    const [plate] = solidsOf(model, 'plate') as [Solid];
    expect(model.solids.map((solid) => solid.name)).toContain(`${model.name.split('-inclined')[0]}-section-plate`);
    expect(parts).toHaveLength(2);
    expectPlateOn(plate, section.plane, geometry);
    // The parts' faces lie T/2 to either side of the plane, and the plate holds what lies between them and more.
    const [negative, positive] = parts as [Solid, Solid];
    expect(signedExtent(negative.mesh, section.plane).max).toBeCloseTo(-geometry.thickness / 2, 4);
    expect(signedExtent(positive.mesh, section.plane).min).toBeCloseTo(geometry.thickness / 2, 4);
    const whole = generateModel(kernel, { shape, scale: SCALE }).solids[0] as Solid;
    const slab = whole.measurements.volume - negative.measurements.volume - positive.measurements.volume;
    expect(slab).toBeGreaterThan(0);
    expect(plate.measurements.volume).toBeGreaterThan(slab);
    const plated = plateSectionOf(model);
    expect(plated.type).toBe('box-plate');
    expect(geometry.corners?.length).toBeGreaterThanOrEqual(3);
    expectOutlineFollows(geometry, plated);
  });

  it('a horizontal section of a cube keeps the rounded rectangle of a round solid’s plate', () => {
    const model = generateModel(kernel, spec(CUBE, inclined(0, 0, 50)));
    const geometry = (model.section as ModelSection).plate as SectionPlateGeometry;
    expect(model.solids.map((solid) => solid.part)).toEqual(['lower', 'upper', 'plate']);
    for (const axis of ['u', 'v'] as const) {
      expect(geometry.outline[axis].min).toBeCloseTo(-30 - PLATE.marginMm, 9);
      expect(geometry.outline[axis].max).toBeCloseTo(30 + PLATE.marginMm, 9);
    }
    // 80 × 80 less the corners' (4 − π)·ρ², by the inscribed arcs a little more.
    const area = 80 * 80 - (4 - Math.PI) * geometry.cornerRadius ** 2;
    expect((solidsOf(model, 'plate')[0] as Solid).measurements.volume).toBeCloseTo(area * PLATE.thicknessMm, 0);
  });

  it('a sharp corner of a pyramid’s section is cut square instead of growing a long spike', () => {
    // Nearly along a lateral face: a thin triangle with an acute corner at the apex side.
    const model = generateModel(kernel, spec({ kind: 'pyramid', baseSides: 3, heightRatio: 2 }, inclined(70, 90, 50)));
    const geometry = (model.section as ModelSection).plate as SectionPlateGeometry;
    expectOutlineFollows(geometry, plateSectionOf(model));
  });

  it('follows the section when the plane moves, and refuses a plate that leaves a part too thin', () => {
    const near = generateModel(kernel, spec(CUBE, inclined(35, 20, 30)));
    const far = generateModel(kernel, spec(CUBE, inclined(35, 20, 60)));
    const area = (model: GeneratedModel) => (solidsOf(model, 'plate')[0] as Solid).measurements.volume;
    expect(area(near)).not.toBeCloseTo(area(far), 0);
    const small = { longestDimensionMm: 20 };
    const cut = cutOfSection({ ...inclined(0, 0, 10), plate: PLATE } as Section);
    const { max } = boxPlateThicknessRange(CUBE, small, cut as never);
    // 2 mm of the 20 mm cube below the plane, less a wall of 1,2 mm beyond the plate's half.
    expect(max).toBeCloseTo(2 * (2 - 1.2), 9);
    const at = (thicknessMm: number): ModelSpecInput => ({
      ...spec(CUBE, inclined(0, 0, 10), { thicknessMm, marginMm: 4 }),
      scale: small,
    });
    expect(() => generateModel(kernel, at(1.6))).not.toThrow();
    expect(() => generateModel(kernel, at(2))).toThrow(InvalidModelSpecError);
  });

  it('refuses a twist connector through a plate', () => {
    expect(() =>
      generateModel(
        kernel,
        spec(CUBE, inclined(0, 0, 50), PLATE, {
          type: 'twist',
          sizeMm: 14,
          holeClearanceMm: 0.5,
          axialClearanceMm: 0.2,
        } as Connector),
      ),
    ).toThrow(/twist connector cannot join the parts through a section plate/);
  });

  const thick = { thicknessMm: 2.4, marginMm: 8 };
  /** A round connector fitted by the engine to the cube's plate section. */
  const fitted = (connector: object) => {
    const cut = cutOfSection({ ...inclined(25, 40, 50), plate: thick } as Section);
    const outcome = defaultRoundConnector(CUBE, SCALE, cut, connector as never);
    if (outcome.status !== 'available') throw new Error('expected a connector');
    return outcome.connector as Connector;
  };

  it.each([
    ['a dovetail', () => ({ type: 'dovetail', sizeFactor: 0.8, lengthPercent: 35, clearanceMm: 0.2 }) as Connector],
    ['magnets', () => ({ type: 'magnet', ...DEFAULT_MAGNET }) as Connector],
    [
      'a plug',
      () => fitted({ type: 'plug', count: 1, profile: 'circle', diameterFactor: 1, depthFactor: 1, holeClearanceMm: 0.4 }),
    ],
    [
      'a pair of dowels',
      () =>
        fitted({
          type: 'dowel',
          count: 2,
          profile: 'square',
          diameterFactor: 1,
          depthFactor: 1,
          spacingPercent: 45,
          lowerClearanceMm: 0.4,
          upperClearanceMm: 0.5,
        }),
    ],
  ] as const)('joins the parts through the plate by %s', (_, connector) => {
    const model = generateModel(kernel, spec(CUBE, inclined(25, 40, 50), thick, connector()));
    const section = model.section as ModelSection;
    expect(section.connector).toBeDefined();
    const [plate] = solidsOf(model, 'plate') as [Solid];
    expect(findMeshDefects(plate.mesh)).toEqual([]);
    for (const solid of model.solids) expect(findMeshDefects(solid.mesh)).toEqual([]);
  });
});

describe('section plates on two parallel planes of a solid with named vertices', () => {
  const pairCases = [
    ['an oblique hexagonal prism', HEXAGONAL, inclined(25, 30, 30, 70)],
    ['a cube, horizontally', CUBE, inclined(0, 0, 25, 75)],
    ['a pyramid', PYRAMID, inclined(20, 45, 20, 55)],
  ] as const;

  it.each(pairCases)('%s: a plate on each plane, the middle part between them', (_, shape, cut) => {
    const model = generateModel(kernel, spec(shape, cut));
    const section = model.section as ModelSection;
    const second = section.secondInterface as NonNullable<ModelSection['secondInterface']>;
    expect(model.name).toMatch(/-two-inclined-sections-plates$/);
    const plates = solidsOf(model, 'plate');
    expect(plates.map((plate) => [plate.name.replace(/^.*-section-/, ''), plate.joint])).toEqual([
      ['plate-1', 0],
      ['plate-2', 1],
    ]);
    const lowerGeometry = section.plate as SectionPlateGeometry;
    const upperGeometry = second.plate as SectionPlateGeometry;
    expectPlateOn(plates[0] as Solid, section.plane, lowerGeometry);
    expectPlateOn(plates[1] as Solid, second.plane, upperGeometry);
    expect(dot(lowerGeometry.frame.n, lowerGeometry.frame.origin)).toBeCloseTo(section.plane.offset, 9);
    expect(dot(upperGeometry.frame.n, upperGeometry.frame.origin)).toBeCloseTo(second.plane.offset, 9);
    const half = PLATE.thicknessMm / 2;
    const [middle] = solidsOf(model, 'middle') as [Solid];
    expect(signedExtent(middle.mesh, section.plane).min).toBeCloseTo(half, 4);
    expect(signedExtent(middle.mesh, second.plane).max).toBeCloseTo(-half, 4);
    const outers = model.solids.filter((solid) => solid.part !== 'plate' && solid.part !== 'middle');
    expect(outers).toHaveLength(2);
    expect(signedExtent((outers[0] as Solid).mesh, section.plane).max).toBeCloseTo(-half, 4);
    expect(signedExtent((outers[1] as Solid).mesh, second.plane).min).toBeCloseTo(half, 4);
    // Each plate follows its own plane's polygon.
    const first = plateSectionOf(model, section.sectionIndex === 1);
    const other = plateSectionOf(model, second.sectionIndex === 1);
    expectOutlineFollows(lowerGeometry, first);
    expectOutlineFollows(upperGeometry, other);
    // The part between the plates is the planes' distance less a plate.
    expect(first.middle?.thickness).toBeCloseTo(second.plane.offset - section.plane.offset - PLATE.thicknessMm, 9);
  });

  it('refuses plates that leave the middle part too thin', () => {
    // 7,2 mm between the planes, of which the middle part must keep 6.
    expect(() => generateModel(kernel, spec(CUBE, inclined(0, 0, 40, 52), { thicknessMm: 1.2, marginMm: 10 }))).not.toThrow();
    expect(() => generateModel(kernel, spec(CUBE, inclined(0, 0, 40, 52), { thicknessMm: 1.6, marginMm: 10 }))).toThrow(
      InvalidModelSpecError,
    );
  });

  it('joins each plane through its plate by its own connector', () => {
    const connector = { type: 'dovetail', sizeFactor: 0.8, lengthPercent: 35, clearanceMm: 0.2 } as Connector;
    const model = generateModel(kernel, spec(CUBE, inclined(0, 0, 30, 70), { thicknessMm: 2.4, marginMm: 8 }, connector));
    const section = model.section as ModelSection;
    expect(section.connector?.type).toBe('dovetail');
    expect(section.secondInterface?.connector?.type).toBe('dovetail');
    for (const solid of model.solids) expect(findMeshDefects(solid.mesh)).toEqual([]);
  });

  it('exports five objects, each plate flat, and opens every interface in the separated preview', async () => {
    const artifacts = await buildModelArtifacts(kernel, spec(HEXAGONAL, inclined(25, 30, 30, 70)));
    const { model } = artifacts;
    const section = model.section as ModelSection;
    const file = readThreeMf(artifacts.printFile.bytes);
    expect(artifacts.printFile.fileName).toBe('prism-6-sided-two-inclined-sections-plates.3mf');
    expect(file.model.objects.map((object) => object.name)).toEqual([
      'prism-6-sided-part-1',
      'prism-6-sided-middle-part',
      'prism-6-sided-part-2',
      'prism-6-sided-section-plate-1',
      'prism-6-sided-section-plate-2',
    ]);
    for (const object of file.model.objects) expect(findMeshDefects(object.mesh)).toEqual([]);
    for (const object of file.model.objects.slice(3)) {
      expect(measureMesh(object.mesh).size[2]).toBeCloseTo(PLATE.thicknessMm, 4);
    }
    const root = (await new WebIO().readBinary(artifacts.separatedPreviewGlb as Uint8Array)).getRoot();
    const offsets = Object.fromEntries(root.listNodes().map((node) => [node.getName(), node.getTranslation()]));
    const alongN = (name: string) => {
      const [x, y, z] = offsets[name] as [number, number, number];
      return dot([x * 1000, -z * 1000, y * 1000], section.plane.normal);
    };
    const [part1, middle, part2, plate1, plate2] = model.solids.map((solid) => solid.name) as [
      string,
      string,
      string,
      string,
      string,
    ];
    expect(alongN(middle)).toBe(0);
    expect(alongN(plate1)).toBeLessThan(0);
    expect(alongN(part1)).toBeLessThan(alongN(plate1));
    expect(alongN(plate2)).toBeGreaterThan(0);
    expect(alongN(part2)).toBeGreaterThan(alongN(plate2));
  });
});
