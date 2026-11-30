/**
 * The parallelogram's families as bases of prisms and pyramids: a rectangle (AD/AB, ∠BAD = 90°), a rhombus (AD = AB, ∠BAD) and a
 * parallelogram (both), one implementation with each family's restriction in the contract. Checked on the base itself, on the
 * solids' volumes, base area·h and base area·h/3, and on a construction cut and exported from a request alone.
 */
import { modelSpecSchema, type PlaneConstruction } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { buildModelArtifacts } from '../artifacts.ts';
import { boxVertices } from '../connectors/box.ts';
import { resolveConstruction } from '../construction/index.ts';
import { loadGeometryKernel } from '../kernel.ts';
import { generateModel } from '../model.ts';
import { baseVertices } from './base.ts';
import type { Vec2 } from './polygon.ts';

const minus = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const length = (a: Vec2) => Math.hypot(...a);
const angleDeg = (a: Vec2, b: Vec2) => (Math.acos((a[0] * b[0] + a[1] * b[1]) / (length(a) * length(b))) * 180) / Math.PI;
const crossZ = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const SCALE = { longestDimensionMm: 80 } as const;

/** A, B, C, D of a base and the sides AB, AD, BC, DC, as vectors. */
function sides(base: Parameters<typeof baseVertices>[0]) {
  const [A, B, C, D] = baseVertices(base) as [Vec2, Vec2, Vec2, Vec2];
  return { A, B, C, D, AB: minus(B, A), AD: minus(D, A), BC: minus(C, B), DC: minus(C, D) };
}

describe('the parallelogram’s families as bases', () => {
  it('a rectangle: AD/AB as given and every angle right, also a square, which stays a rectangle', () => {
    for (const ratio of [0.6, 1, 2.5]) {
      const { AB, AD, BC, DC } = sides({ baseType: 'rectangle', baseSideRatio: ratio });
      expect(length(AD) / length(AB)).toBeCloseTo(ratio, 12);
      for (const [p, q] of [
        [AB, AD],
        [AB, BC],
        [DC, AD],
      ] as const)
        expect(angleDeg(p, q)).toBeCloseTo(90, 9);
    }
    const square = modelSpecSchema.parse({
      shape: { kind: 'prism', baseType: 'rectangle', baseSideRatio: 1, heightRatio: 1 },
      scale: SCALE,
    });
    expect(square.shape).toMatchObject({ baseType: 'rectangle', baseSideRatio: 1 });
  });

  it('a rhombus: four equal sides and ∠BAD as given, also 90°', () => {
    for (const angle of [40, 90, 130]) {
      const { AB, AD, BC, DC } = sides({ baseType: 'rhombus', baseAngleDeg: angle });
      for (const side of [AD, BC, DC]) expect(length(side)).toBeCloseTo(length(AB), 12);
      expect(angleDeg(AB, AD)).toBeCloseTo(angle, 9);
    }
  });

  it('a parallelogram: opposite sides parallel and equal, AD/AB and ∠BAD as given', () => {
    const { AB, AD, BC, DC } = sides({ baseType: 'parallelogram', baseSideRatio: 0.7, baseAngleDeg: 50 });
    expect(crossZ(AB, DC)).toBeCloseTo(0, 12);
    expect(crossZ(AD, BC)).toBeCloseTo(0, 12);
    expect(length(DC)).toBeCloseTo(length(AB), 12);
    expect(length(BC)).toBeCloseTo(length(AD), 12);
    expect(length(AD) / length(AB)).toBeCloseTo(0.7, 12);
    expect(angleDeg(AB, AD)).toBeCloseTo(50, 9);
  });

  it('the contract holds each family: no angle for a rectangle, no side ratio for a rhombus, no flat base', () => {
    const parse = (shape: object) => modelSpecSchema.safeParse({ shape, scale: SCALE }).success;
    for (const kind of [
      { kind: 'prism', heightRatio: 1 },
      { kind: 'pyramid', heightRatio: 1 },
    ]) {
      expect(parse({ ...kind, baseType: 'rectangle', baseSideRatio: 0.5 })).toBe(true);
      expect(parse({ ...kind, baseType: 'rectangle', baseSideRatio: 0.5, baseAngleDeg: 60 })).toBe(false);
      expect(parse({ ...kind, baseType: 'rhombus', baseAngleDeg: 60 })).toBe(true);
      expect(parse({ ...kind, baseType: 'rhombus', baseAngleDeg: 60, baseSideRatio: 2 })).toBe(false);
      expect(parse({ ...kind, baseType: 'parallelogram', baseSideRatio: 0.5, baseAngleDeg: 60 })).toBe(true);
      expect(parse({ ...kind, baseType: 'rhombus', baseAngleDeg: 10 })).toBe(false);
      expect(parse({ ...kind, baseType: 'rectangle', baseSideRatio: 0 })).toBe(false);
    }
  });
});

describe('prisms and pyramids over them, cut and exported', async () => {
  const kernel = await loadGeometryKernel();
  const prism = {
    kind: 'prism',
    baseType: 'rhombus',
    baseAngleDeg: 60,
    heightRatio: 1.2,
    offsetXRatio: 0.2,
    offsetYRatio: 0,
  } as const;
  const pyramid = {
    kind: 'pyramid',
    baseType: 'rectangle',
    baseSideRatio: 0.6,
    heightRatio: 1,
    apexXRatio: 0.1,
    apexYRatio: 0,
  } as const;
  /** The lower base's area a·b·sin α in mm², from the solid's own vertices, and its perpendicular height. */
  const measured = (shape: typeof prism | typeof pyramid) => {
    type Point = readonly [number, number, number];
    const v = boxVertices(shape, SCALE) as unknown as Record<'A' | 'B' | 'D', Point> & Record<string, Point>;
    const [A, B, D] = [v.A, v.B, v.D];
    const area = Math.abs((B[0] - A[0]) * (D[1] - A[1]) - (B[1] - A[1]) * (D[0] - A[0]));
    const height = Math.max(...Object.values(v).map(([, , z]) => z));
    return { area, height, v };
  };

  it('volumes: a prism’s base area·h, a pyramid’s base area·h/3, the base area a·b·sin α', () => {
    const p = measured(prism);
    const ab = Math.hypot(p.v.B[0] - p.v.A[0], p.v.B[1] - p.v.A[1]);
    expect(p.area).toBeCloseTo(ab * ab * Math.sin(Math.PI / 3), 6);
    const prismVolume = generateModel(kernel, { shape: prism, scale: SCALE }).solids[0]?.measurements.volume as number;
    expect(prismVolume / (p.area * p.height)).toBeCloseTo(1, 6);
    const q = measured(pyramid);
    const pyramidVolume = generateModel(kernel, { shape: pyramid, scale: SCALE }).solids[0]?.measurements.volume as number;
    expect(pyramidVolume / ((q.area * q.height) / 3)).toBeCloseTo(1, 6);
  });

  it('a diagonal section of the rhombus prism through A, C and C₁ holds them as the base changes; both parts export', async () => {
    const construction: PlaneConstruction = {
      conditions: [
        { id: 'c1', relation: 'through', element: { kind: 'vertex', vertex: 'A' } },
        { id: 'c2', relation: 'through', element: { kind: 'vertex', vertex: 'C' } },
        { id: 'c3', relation: 'through', element: { kind: 'vertex', vertex: 'C1' } },
      ],
    };
    for (const baseAngleDeg of [60, 110]) {
      const shape = { ...prism, baseAngleDeg };
      const resolved = resolveConstruction({ shape, construction, scale: SCALE });
      expect(resolved.status.kind).toBe('unique');
      const { pose } = resolved.resolution as { pose: { normal: readonly number[]; offset: number } };
      for (const name of ['A', 'C', 'C1']) {
        const point = resolved.solid.vertices[name as 'A'];
        expect(
          point[0] * (pose.normal[0] as number) + point[1] * (pose.normal[1] as number) + point[2] * (pose.normal[2] as number),
        ).toBeCloseTo(pose.offset, 9);
      }
      const artifacts = await buildModelArtifacts(kernel, {
        shape,
        scale: SCALE,
        section: { type: 'construction', construction },
      });
      const parts = artifacts.model.solids.filter((solid) => solid.part !== undefined);
      expect(parts).toHaveLength(2);
      // The diagonal AC halves a rhombus, and with it the prism.
      const [first, second] = parts.map((solid) => solid.measurements.volume) as [number, number];
      expect(first / second).toBeCloseTo(1, 5);
      expect(artifacts.model.name).toBe('prism-rhombus-inclined-section');
      expect(artifacts.printFile.bytes.byteLength).toBeGreaterThan(0);
    }
  });
});
