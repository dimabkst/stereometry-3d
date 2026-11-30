import type { PlaneConstruction } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { buildModelArtifacts } from '../artifacts.ts';
import { InvalidModelSpecError } from '../errors.ts';
import { loadGeometryKernel } from '../kernel.ts';
import { generateModel } from '../model.ts';
import { constructionSolidOf, resolveConstruction } from './index.ts';
import type { Vec } from './vector.ts';

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const SCALE = { longestDimensionMm: 80 } as const;
const PYRAMID = { kind: 'pyramid', baseType: 'regular', baseSides: 3, heightRatio: 1, apexXRatio: 0, apexYRatio: 0 } as const;
const CUBE = { kind: 'cube' } as const;
const CYLINDER = { kind: 'cylinder', heightRatio: 2, offsetRatio: 0.8 } as const;

/** Through the pyramid's apex S and its base's median AM: the plane SAM, M the engine's own midpoint of BC. */
const MEDIAN_PLANE: PlaneConstruction = {
  helpers: [{ id: 'h1', kind: 'median', face: 'ABC', vertex: 'A', foot: 'M' }],
  conditions: [
    { id: 'c2', relation: 'contains', element: { kind: 'helper', id: 'h1' } },
    { id: 'c3', relation: 'through', element: { kind: 'vertex', vertex: 'S' } },
  ],
};

describe('a construction described by a caller of the engine alone', () => {
  it('a pyramid median and S: the engine makes M, the midpoint of BC, and the plane through S, A and M', () => {
    const result = resolveConstruction({ shape: PYRAMID, construction: MEDIAN_PLANE, scale: SCALE });
    const { A, B, C, S } = result.solid.vertices as Record<string, Vec>;
    const m = result.points.find((point) => point.id === 'h1')?.at as Vec;
    for (const axis of [0, 1, 2] as const) expect(m[axis]).toBeCloseTo(((B as Vec)[axis] + (C as Vec)[axis]) / 2, 12);
    expect(result.status).toMatchObject({ kind: 'unique', valid: true });
    const [plane] = result.planes;
    for (const point of [S, A, m] as Vec[])
      expect(dot(plane?.pose.normal as Vec, point) - (plane?.pose.offset ?? 0)).toBeCloseTo(0, 12);
    expect(result.section).toMatchObject({ type: 'inclined' });
    // The section through S and a median of the base is the triangle SAM.
    expect(result.outlines[0]).toHaveLength(3);
  });

  it('a cylinder’s base centres O and O₁ are its own: through O, O₁ and a point of the base circle is an axial plane', () => {
    const construction: PlaneConstruction = {
      helpers: [{ id: 'h1', kind: 'rim', name: 'A', base: 'lower', azimuth: 90 }],
      conditions: [
        { id: 'c2', relation: 'through', element: { kind: 'point', id: 'lower-base-centre' } },
        { id: 'c3', relation: 'through', element: { kind: 'point', id: 'upper-base-centre' } },
        { id: 'c4', relation: 'through', element: { kind: 'point', id: 'h1' } },
      ],
    };
    const result = resolveConstruction({ shape: CYLINDER, construction, scale: SCALE });
    const centres = result.points.filter((point) => point.role.kind === 'base-centre');
    expect(centres.map((point) => [point.id, point.at])).toEqual([
      ['lower-base-centre', [0, 0, 0]],
      ['upper-base-centre', [0.8, 0, 2]],
    ]);
    expect(result.status.kind).toBe('unique');
    const pose = result.planes[0]?.pose;
    for (const point of [
      [0, 0, 0],
      [0.8, 0, 2],
      [0, 1, 0],
    ] as Vec[]) {
      expect(dot(pose?.normal as Vec, point) - (pose?.offset ?? 0)).toBeCloseTo(0, 12);
    }
    // Through O alone the plane stays a family, never a refusal.
    const family = resolveConstruction({
      shape: CYLINDER,
      construction: { conditions: [construction.conditions?.[0] as NonNullable<PlaneConstruction['conditions']>[number]] },
    });
    expect(family.status).toMatchObject({ kind: 'free', rotation: 'about-point' });
  });

  it('incomplete, incompatible, boundary-only and print-limited constructions are told apart', () => {
    const incomplete = resolveConstruction({
      shape: CUBE,
      construction: { conditions: [{ id: 'c1', relation: 'face-angle', element: { kind: 'face', face: 'ABCD' } }] },
    });
    expect(incomplete.status).toMatchObject({ kind: 'input', condition: 'c1', problem: { code: 'angle-missing' } });
    const incompatible = resolveConstruction({
      shape: CUBE,
      construction: {
        conditions: [
          { id: 'c1', relation: 'face-parallel', element: { kind: 'face', face: 'ABCD' } },
          { id: 'c2', relation: 'face-parallel', element: { kind: 'face', face: 'ABB1A1' } },
        ],
      },
    });
    expect(incompatible.status).toMatchObject({ kind: 'inconsistent', conflict: ['c1', 'c2'] });
    const onFace = resolveConstruction({
      shape: CUBE,
      construction: {
        conditions: ['A', 'B', 'C'].map((vertex, index) => ({
          id: `c${index}`,
          relation: 'through' as const,
          element: { kind: 'vertex' as const, vertex: vertex as 'A' },
        })),
      },
      scale: SCALE,
    });
    expect(onFace.status).toMatchObject({ kind: 'face', face: 'ABCD' });
    expect(onFace.sectionProblem).toEqual({ code: 'no-section' });
    // A plane that cuts the cube 5 % above its base is a section, but not one to print: the request is refused.
    const thin: PlaneConstruction = {
      conditions: [{ id: 'c1', relation: 'face-parallel', element: { kind: 'face', face: 'ABCD' } }],
      pose: { normal: [0, 0, 1], offset: 0.05 },
    };
    const low = resolveConstruction({ shape: CUBE, construction: thin, scale: SCALE });
    expect(low.status).toMatchObject({ kind: 'free', valid: true });
    expect(low.section).toMatchObject({ type: 'inclined', positionPercent: expect.closeTo(5, 9) });
    expect(() =>
      generateModel({} as never, { shape: CUBE, scale: SCALE, section: { type: 'construction', construction: thin } }),
    ).toThrow(InvalidModelSpecError);
  });

  it('two parallel planes keep their identities, whichever lies lower: the first is section 0 however they are sorted', async () => {
    const construction: PlaneConstruction = {
      conditions: [{ id: 'c1', relation: 'face-parallel', element: { kind: 'face', face: 'ABCD' } }],
      pose: { normal: [0, 0, 1], offset: 0.7 },
      second: 30,
    };
    const result = resolveConstruction({ shape: CUBE, construction, scale: SCALE });
    expect(result.planes.map(({ index, pose }) => [index, pose.offset])).toEqual([
      [0, 0.7],
      [1, expect.closeTo(0.3, 12)],
    ]);
    const kernel = await loadGeometryKernel();
    const model = generateModel(kernel, { shape: CUBE, scale: SCALE, section: { type: 'construction', construction } });
    // The lower plane, at 30 % of the 80 mm cube, is the second; the upper one, at 70 %, the first.
    expect(model.section?.plane.offset).toBeCloseTo(24, 9);
    expect(model.section?.sectionIndex).toBe(1);
    expect(model.section?.secondInterface).toMatchObject({ plane: { offset: expect.closeTo(56, 9) }, sectionIndex: 0 });
    expect(model.solids.filter((solid) => solid.part !== undefined)).toHaveLength(3);
  });

  it('the model and its 3MF from the request alone: the pyramid cut through S and the median, two separate objects', async () => {
    const kernel = await loadGeometryKernel();
    const artifacts = await buildModelArtifacts(kernel, {
      shape: PYRAMID,
      scale: SCALE,
      section: { type: 'construction', construction: MEDIAN_PLANE },
    });
    expect(artifacts.model.spec.section?.type).toBe('inclined');
    const parts = artifacts.model.solids.filter((solid) => solid.part !== undefined);
    expect(parts).toHaveLength(2);
    // The plane through S and the median AM halves the regular pyramid.
    const [first, second] = parts.map((solid) => solid.measurements.volume) as [number, number];
    expect(first / second).toBeCloseTo(1, 6);
    expect(artifacts.printFile.bytes.byteLength).toBeGreaterThan(0);
  });

  it('a cone’s plane parallel to SO, neither across y nor through SO, is cut as the cone’s own plane along its axis', async () => {
    // A leaning cone, S − O = (d, 0, h)·r: n ⊥ S − O, neither ±y nor through O, a third of r from the axis along n.
    const cone = { kind: 'cone', heightRatio: 2, offsetRatio: 0.5 } as const;
    const raw: Vec = [-1.6, 1.2, 0.4];
    const normal = raw.map((value) => value / Math.hypot(...raw)) as [number, number, number];
    const construction: PlaneConstruction = { pose: { normal, offset: 1 / 3 } };
    const resolved = resolveConstruction({ shape: cone, construction, scale: SCALE });
    expect(resolved.sectionProblem).toBeUndefined();
    const across = Math.hypot(normal[0], normal[1]);
    expect(resolved.section).toEqual({
      type: 'axis-parallel',
      offsetPercent: expect.closeTo(100 / 3 / across, 9),
      directionDeg: expect.closeTo((Math.atan2(normal[1], normal[0]) * 180) / Math.PI, 9),
    });
    const kernel = await loadGeometryKernel();
    const artifacts = await buildModelArtifacts(kernel, {
      shape: cone,
      scale: SCALE,
      section: { type: 'construction', construction },
    });
    const parts = artifacts.model.solids.filter((solid) => solid.part !== undefined);
    expect(parts.map((solid) => solid.part)).toEqual(['part-1', 'part-2']);
    const whole = generateModel(kernel, { shape: cone, scale: SCALE }).solids[0]?.measurements.volume as number;
    expect(parts.reduce((sum, solid) => sum + solid.measurements.volume, 0) / whole).toBeCloseTo(1, 6);
    // The cut plane is the construction's: its normal along n, parallel to SO.
    const plane = artifacts.model.section?.plane as { normal: Vec };
    expect(Math.abs(dot(plane.normal, normal))).toBeCloseTo(1, 9);
    expect(dot(plane.normal, [0.5, 0, 2])).toBeCloseTo(0, 9);
    expect(artifacts.printFile.bytes.byteLength).toBeGreaterThan(0);
  });

  it('keeps one solid for the same proportions in any order of their fields, as the schema parses them', () => {
    const solid = constructionSolidOf({
      kind: 'prism',
      baseType: 'regular',
      baseSides: 3,
      heightRatio: 2,
      offsetXRatio: 0,
      offsetYRatio: 0,
    });
    const parsed = {
      offsetYRatio: 0,
      offsetXRatio: 0,
      heightRatio: 2,
      baseSides: 3,
      baseType: 'regular',
      kind: 'prism',
    } as const;
    expect(constructionSolidOf(parsed)).toBe(solid);
    expect(constructionSolidOf({ ...parsed, heightRatio: 1.5 })).not.toBe(solid);
  });
});
