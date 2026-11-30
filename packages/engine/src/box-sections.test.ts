import { DEFAULT_MAGNET, type ModelSpecInput, type Section } from '@stereometry-3d/schema';
import type { Manifold } from 'manifold-3d';
import { describe, expect, it } from 'vitest';
import { buildModelArtifacts } from './artifacts.ts';
import { boxSection } from './connectors/box.ts';
import { cutOfSection } from './connectors/frame.ts';
import { planMagnets } from './connectors/magnet.ts';
import { defaultRoundConnector } from './connectors/round-capacity.ts';
import { ConnectorUnsuitableError, InvalidModelSpecError } from './errors.ts';
import { MODEL_SETTINGS_PATH } from './export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from './export/three-mf.test-helper.ts';
import { loadGeometryKernel } from './kernel.ts';
import { findMeshDefects, type TriangleMesh, type Vec3, vertexAt, vertexCount } from './mesh.ts';
import { type GeneratedModel, generateModel } from './model.ts';
import { type Track, withScope } from './scope.ts';

const kernel = await loadGeometryKernel();

const L = 60;
const SCALE = { longestDimensionMm: L };
const CUBE = { kind: 'cube' } as const;
const CUBOID = { kind: 'cuboid', widthRatio: 0.6, heightRatio: 1.4 } as const;
// Leaning along +X and +Y, with a 60° base: no edge of it is axis-aligned but AB.
const OBLIQUE = {
  kind: 'parallelepiped',
  baseSideRatio: 0.7,
  heightRatio: 1.1,
  baseAngleDeg: 60,
  offsetXRatio: 0.3,
  offsetYRatio: 0.2,
} as const;
type BoxShapeInput = Extract<
  ModelSpecInput['shape'],
  { kind: 'cube' | 'cuboid' | 'parallelepiped' | 'prism' | 'pyramid' | 'tetrahedron' }
>;
type Connector = NonNullable<Section['connector']>;

const spec = (shape: BoxShapeInput, section: object, connector?: Connector): ModelSpecInput => ({
  shape,
  scale: SCALE,
  section: { ...section, ...(connector === undefined ? {} : { connector }) } as Section,
});

/** The section's polygon as the engine reads it off the solid's faces. */
const sectionOf = (shape: BoxShapeInput, section: object) => {
  const model = generateModel(kernel, spec(shape, section));
  const cut = cutOfSection(model.spec.section as Section);
  return { model, section: boxSection(model.spec.shape as never, model.spec.scale, cut as never) };
};

const POSITION_TOLERANCE_MM = 1e-4;
/** Touching faces of meshes read back from float32 overlap by their rounding, see plate-cuts.test.ts. */
const FLOAT32_CONTACT_MM3 = 0.02;

const vertices = (mesh: TriangleMesh): Vec3[] => Array.from({ length: vertexCount(mesh) }, (_, index) => vertexAt(mesh, index));
const manifoldOf = (track: Track, mesh: TriangleMesh): Manifold =>
  track(new kernel.Manifold(new kernel.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.triangles })));
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Every part closed, oriented, of genus 0 and one piece, no two overlapping, and all of them the whole solid. */
function expectPartsOfWhole(model: GeneratedModel): void {
  const shape = model.spec.shape;
  const whole = generateModel(kernel, { shape, scale: model.spec.scale }).solids[0]?.measurements.volume as number;
  const parts = model.solids.filter((solid) => solid.part !== 'dowel');
  for (const solid of model.solids) {
    expect(findMeshDefects(solid.mesh)).toEqual([]);
    expect(solid.measurements.volume).toBeGreaterThan(0);
  }
  withScope((track) => {
    const pieces = parts.map((solid) => manifoldOf(track, solid.mesh));
    for (const piece of pieces) {
      expect(piece.decompose().map(track)).toHaveLength(1);
      expect(piece.genus()).toBe(0);
    }
    pieces.forEach((one, index) => {
      for (const other of pieces.slice(index + 1)) expect(track(one.intersect(other)).volume()).toBeLessThan(FLOAT32_CONTACT_MM3);
    });
  });
  const removed = model.section?.connector === undefined ? 0 : undefined;
  const total = parts.reduce((sum, solid) => sum + solid.measurements.volume, 0);
  // Flat faces fill the solid exactly; a connector's holes and grooves take some away, pins and tongues add back.
  if (removed === 0) expect(total / whole).toBeCloseTo(1, 6);
  else expect(total / whole).toBeLessThanOrEqual(1 + 1e-6);
}

/**
 * The plane n·x = const of a normal in the cube's own axes as the engine's inclined section gives it: n turned towards +Z is
 * (−sin α cos φ, −sin α sin φ, cos α), a vertical normal by its direction alone.
 */
const along = (normal: Vec3, positionPercent: number, rest: object = {}) => {
  const size = Math.hypot(...normal);
  const [x, y, z] = (normal[2] < 0 ? normal.map((value) => -value) : normal).map((value) => value / size) as unknown as Vec3;
  const inclinationDeg = (Math.acos(Math.min(1, z)) * 180) / Math.PI;
  const directionDeg = Math.hypot(x, y) < 1e-12 ? 0 : ((((Math.atan2(-y, -x) * 180) / Math.PI) % 360) + 360) % 360;
  return { type: 'inclined', inclinationDeg, directionDeg, positionPercent, ...rest } as const;
};

/** The cube's own coordinates as the textbook's unit cube has them: (0, 0, 0) at A, (1, 1, 1) at C1. */
const unit = ([x, y, z]: Vec3): Vec3 => [x / L + 0.5, y / L + 0.5, z / L];

describe('sections of a cube by its reference planes', () => {
  it('z = 1/2, parallel to the base: a square with the cube’s area, halving it', () => {
    const { model, section } = sectionOf(CUBE, along([0, 0, 1], 50));
    expect(section.contour).toHaveLength(4);
    for (const corner of section.contour) expect(unit(corner)[2]).toBeCloseTo(0.5, 9);
    expect(section.area).toBeCloseTo(L * L, 6);
    expect(model.name).toBe('cube-inclined-section');
    expect(model.solids.map((solid) => solid.part)).toEqual(['lower', 'upper']);
    for (const solid of model.solids) expect(solid.measurements.volume).toBeCloseTo(L ** 3 / 2, 3);
    expectPartsOfWhole(model);
  });

  it('x = y, through the diagonal AC and the lateral edges, by its angles: a rectangle a × a√2, halving it', () => {
    const { model, section } = sectionOf(CUBE, along([1, -1, 0], 50));
    expect(section.contour).toHaveLength(4);
    for (const corner of section.contour) expect(unit(corner)[0] - unit(corner)[1]).toBeCloseTo(0, 9);
    expect(section.area).toBeCloseTo(L * L * Math.SQRT2, 6);
    expect(model.solids.map((solid) => solid.part)).toEqual(['part-1', 'part-2']);
    for (const solid of model.solids) expect(solid.measurements.volume).toBeCloseTo(L ** 3 / 2, 3);
    expectPartsOfWhole(model);
  });

  it('x + y + z = 1/2, perpendicular to AC1 near A: an equilateral triangle cutting off a corner of a³/48', () => {
    const { model, section } = sectionOf(CUBE, along([1, 1, 1], 100 / 6));
    expect(section.contour).toHaveLength(3);
    for (const corner of section.contour) expect(unit(corner).reduce((sum, value) => sum + value, 0)).toBeCloseTo(0.5, 9);
    const sides = section.contour.map((corner, index) => distance(corner, section.contour[(index + 1) % 3] as Vec3));
    for (const side of sides) expect(side).toBeCloseTo((L * Math.SQRT2) / 2, 6);
    expect(section.area).toBeCloseTo(((Math.sqrt(3) / 4) * (L * L)) / 2, 6);
    const volumes = model.solids.map((solid) => solid.measurements.volume).sort((a, b) => a - b);
    expect(volumes[0]).toBeCloseTo(L ** 3 / 48, 3);
    expectPartsOfWhole(model);
  });

  it('x + y + z = 3/2, perpendicular to AC1 through the centre: a regular hexagon', () => {
    const { model, section } = sectionOf(CUBE, along([1, 1, 1], 50));
    expect(section.contour).toHaveLength(6);
    const side = (L * Math.SQRT2) / 2;
    section.contour.forEach((corner, index) => {
      expect(unit(corner).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1.5, 9);
      expect(distance(corner, section.contour[(index + 1) % 6] as Vec3)).toBeCloseTo(side, 6);
    });
    expect(section.area).toBeCloseTo(((3 * Math.sqrt(3)) / 2) * side * side, 6);
    for (const solid of model.solids) expect(solid.measurements.volume).toBeCloseTo(L ** 3 / 2, 3);
    expectPartsOfWhole(model);
  });

  it('x + 2y + 3z = 5/2, by its angles to the base: a pentagon', () => {
    // n = (1, 2, 3)/√14 = (−sin α cos φ, −sin α sin φ, cos α); positions run over 0 ≤ x + 2y + 3z ≤ 6.
    const inclinationDeg = (Math.acos(3 / Math.sqrt(14)) * 180) / Math.PI;
    const directionDeg = 180 + (Math.atan2(2, 1) * 180) / Math.PI;
    const { model, section } = sectionOf(CUBE, { type: 'inclined', inclinationDeg, directionDeg, positionPercent: 250 / 6 });
    expect(section.contour).toHaveLength(5);
    for (const corner of section.contour) {
      const [x, y, z] = unit(corner);
      expect(x + 2 * y + 3 * z).toBeCloseTo(2.5, 9);
    }
    expectPartsOfWhole(model);
  });
});

describe('two parallel planes of a box', () => {
  it('three closed parts of the whole, each plane where it was asked to be, the middle part between them', () => {
    const model = generateModel(kernel, spec(CUBE, along([0, 0, 1], 70, { secondPositionPercent: 30 })));
    expect(model.name).toBe('cube-two-inclined-sections');
    expect(model.solids.map((solid) => solid.part)).toEqual(['lower', 'middle', 'upper']);
    expect(model.section?.plane.offset).toBeCloseTo(0.3 * L, 9);
    expect(model.section?.secondInterface?.plane.offset).toBeCloseTo(0.7 * L, 9);
    expect(model.solids.map((solid) => solid.measurements.volume / L ** 3)).toEqual([
      expect.closeTo(0.3, 6),
      expect.closeTo(0.4, 6),
      expect.closeTo(0.3, 6),
    ]);
    expectPartsOfWhole(model);
    // Along an inclined normal the parts are numbered, the middle one between them.
    const inclined = generateModel(
      kernel,
      spec(OBLIQUE, { type: 'inclined', inclinationDeg: 30, directionDeg: 20, positionPercent: 35, secondPositionPercent: 65 }),
    );
    expect(inclined.solids.map((solid) => solid.part)).toEqual(['part-1', 'middle', 'part-2']);
    expectPartsOfWhole(inclined);
  });

  it('refuses a middle part thinner than a tenth of the solid’s extent along the normal', () => {
    const close = along([0, 0, 1], 50, { secondPositionPercent: 55 });
    expect(() => generateModel(kernel, spec(CUBE, close))).toThrow(/secondPositionPercent/);
    expect(() => generateModel(kernel, spec(CUBE, { ...close, secondPositionPercent: 60 }))).not.toThrow();
  });

  it('fits a connector at both planes on the final parts, and refuses magnets the thin middle part cannot hold', () => {
    const section = along([0, 0, 1], 30, { secondPositionPercent: 70 });
    for (const connector of [
      { type: 'dovetail', sizeFactor: 0.8, lengthPercent: 40, clearanceMm: 0.2 },
      { type: 'magnet', ...DEFAULT_MAGNET },
    ] as const) {
      const model = generateModel(kernel, spec(CUBE, section, connector));
      expect(model.section?.connector).toBeDefined();
      expect(model.section?.secondInterface?.connector).toBeDefined();
      expectPartsOfWhole(model);
    }
    const thin = { ...section, positionPercent: 45, secondPositionPercent: 56 };
    expect(() => generateModel(kernel, spec(CUBE, thin, { type: 'magnet', ...DEFAULT_MAGNET, magnetThicknessMm: 3 }))).toThrow(
      ConnectorUnsuitableError,
    );
  });
});

describe('connectors on the actual polygon', () => {
  const corner = along([1, 1, 1], 100 / 6);
  const fitted = (section: object, connector: object) => {
    const outcome = defaultRoundConnector(CUBE, SCALE, cutOfSection(section as Section), connector as never);
    if (outcome.status !== 'available') throw new Error('expected a connector');
    return outcome.connector as Connector;
  };

  it.each([
    ['a dovetail', () => ({ type: 'dovetail', sizeFactor: 0.8, lengthPercent: 40, clearanceMm: 0.2 }) as Connector],
    [
      'a plug',
      () =>
        fitted(corner, { type: 'plug', count: 1, profile: 'circle', diameterFactor: 1, depthFactor: 1, holeClearanceMm: 0.4 }),
    ],
    [
      'a pair of dowels',
      () =>
        fitted(corner, {
          type: 'dowel',
          count: 2,
          profile: 'square',
          diameterFactor: 1,
          depthFactor: 1,
          spacingPercent: 40,
          lowerClearanceMm: 0.3,
          upperClearanceMm: 0.5,
        }),
    ],
    ['magnets', () => ({ type: 'magnet', ...DEFAULT_MAGNET, count: 1 }) as Connector],
  ])('%s on the triangle cut off a corner, built and verified there', (_, connector) => {
    const model = generateModel(kernel, spec(CUBE, corner, connector()));
    expect(model.section?.connector).toBeDefined();
    expectPartsOfWhole(model);
  });

  it('places magnets inside the polygon, away from its corners, and refuses them on a section too narrow for them', () => {
    const hexagon = cutOfSection(along([1, 1, 1], 50) as Section);
    const plan = planMagnets(CUBE, SCALE, hexagon, { type: 'magnet', ...DEFAULT_MAGNET, count: 6 });
    expect(plan.issues).toEqual([]);
    const contour = boxSection(CUBE, SCALE, hexagon as never).contour;
    for (const site of plan.sites) {
      // Inside every edge of the hexagon by more than the pocket's radius.
      contour.forEach((a, index) => {
        const b = contour[(index + 1) % contour.length] as Vec3;
        const edge: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const towards: Vec3 = [site.centre[0] - a[0], site.centre[1] - a[1], site.centre[2] - a[2]];
        const cross = Math.hypot(
          edge[1] * towards[2] - edge[2] * towards[1],
          edge[2] * towards[0] - edge[0] * towards[2],
          edge[0] * towards[1] - edge[1] * towards[0],
        );
        expect(cross / Math.hypot(...edge)).toBeGreaterThan(DEFAULT_MAGNET.magnetDiameterMm / 2);
      });
    }
    const tip = cutOfSection(along([1, 1, 1], 10) as Section);
    expect(planMagnets(CUBE, SCALE, tip, { type: 'magnet', ...DEFAULT_MAGNET, count: 3 }).issues.length).toBeGreaterThan(0);
    expect(() =>
      generateModel(kernel, spec(CUBE, { ...corner, positionPercent: 10 }, { type: 'magnet', ...DEFAULT_MAGNET, count: 3 })),
    ).toThrow(ConnectorUnsuitableError);
  });
});

describe('preview and export of a box’s parts', () => {
  it('names the vertices in the preview, moving them with their part, and prints each part resting on a flat face', async () => {
    const section = along([0, -1, 1], 50);
    const artifacts = await buildModelArtifacts(kernel, spec(CUBE, section));
    expect(artifacts.separatedPreviewGlb).toBeDefined();
    const names = (artifacts.vertexLabels ?? []).map((label) => label.name);
    expect(names).toEqual(['A', 'B', 'C', 'D', 'A1', 'B1', 'C1', 'D1']);
    // In glTF metres, Y up: C1 at (L/2, L, −L/2) mm in the assembled preview.
    const c1 = artifacts.vertexLabels?.find((label) => label.name === 'C1')?.position as Vec3;
    expect(c1.map((value) => value * 1000)).toEqual([expect.closeTo(L / 2, 6), expect.closeTo(L, 6), expect.closeTo(-L / 2, 6)]);
    // Assembled, A and B on the plane are one label each, of both parts, and their cut faces are inside the cube.
    for (const label of artifacts.vertexLabels ?? []) expect(label.faceNormals).toHaveLength(3);
    expect(artifacts.vertexLabels?.find((label) => label.name === 'A')?.parts).toEqual(['part-1', 'part-2']);
    const file = readThreeMf(artifacts.printFile.bytes);
    expect(artifacts.printFile.fileName).toBe('cube-inclined-section.3mf');
    expect(file.model.objects.map((object) => object.name)).toEqual(['cube-part-1', 'cube-part-2']);
    for (const object of file.model.objects) {
      const points = vertices(object.mesh);
      const lowest = Math.min(...points.map((point) => point[2]));
      // The wedge above the plane keeps only the edge AB of the base: it is turned onto a face rather than balanced on it.
      const onBed = points.filter((point) => point[2] - lowest < POSITION_TOLERANCE_MM);
      expect(onBed.length).toBeGreaterThanOrEqual(3);
    }
    const settings = JSON.parse(readThreeMfPart(artifacts.printFile.bytes, MODEL_SETTINGS_PATH) as string);
    expect(settings.sourceModel.section).toMatchObject(section);
  });

  it('three parts of two planes, with their connectors, in the preview and the print file', async () => {
    const artifacts = await buildModelArtifacts(
      kernel,
      spec(CUBOID, along([CUBOID.widthRatio, -1, 0], 50, { secondPositionPercent: 80 }), {
        type: 'magnet',
        ...DEFAULT_MAGNET,
        count: 2,
      }),
    );
    const file = readThreeMf(artifacts.printFile.bytes);
    expect(file.model.objects.map((object) => object.name)).toEqual(['cuboid-part-1', 'cuboid-middle-part', 'cuboid-part-2']);
    // A, C, A1 and C1 lie on the plane through AC, between the middle part and part 2, B's side being the one 80 % measures
    // towards: apart, each is shown on both parts beside it, B only on part 1 and D only on part 2.
    expect(artifacts.vertexLabels).toHaveLength(8);
    expect((artifacts.separatedVertexLabels ?? []).map((label) => `${label.name}:${label.parts.join('+')}`)).toEqual([
      'A:middle',
      'A:part-2',
      'B:part-1',
      'C:middle',
      'C:part-2',
      'D:part-2',
      'A1:middle',
      'A1:part-2',
      'B1:part-1',
      'C1:middle',
      'C1:part-2',
      'D1:part-2',
    ]);
    const settings = JSON.parse(readThreeMfPart(artifacts.printFile.bytes, MODEL_SETTINGS_PATH) as string);
    expect(settings.sourceModel.connector.atUpperPlane).toBeDefined();
  });
});

describe('a section of a solid with named vertices on another solid', () => {
  it('is refused, as a round solid’s section is on a box', () => {
    expect(() =>
      generateModel(kernel, {
        shape: { kind: 'cylinder', heightRatio: 2, offsetRatio: 0 },
        scale: SCALE,
        section: along([0, 0, 1], 50),
      }),
    ).toThrow(InvalidModelSpecError);
    expect(() =>
      generateModel(kernel, { shape: CUBE, scale: SCALE, section: { type: 'horizontal', offsetPercent: 0 } }),
    ).toThrow();
  });
});
