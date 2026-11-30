/**
 * The coverage audit's starred prism tasks, once left out of the register, built in the section builder as a pupil would:
 * Merzlyak 11, 16.30 and 16.31; Nelin–Dolgova 11, 3.10, 3.13 and 3.14. Each plane is checked against the elements it must hold.
 */
import { constructionSolidOf, resolve, type Vec, vertexEnd } from '@stereometry-3d/engine/construction';
import { describe, expect, it } from 'vitest';
import {
  addCondition,
  addHelper,
  addPoint,
  type BuilderElement,
  type BuilderState,
  initialBuilder,
  namedPoints,
  startBuilder,
} from './planeBuilder.ts';

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mean = (...points: Vec[]): Vec =>
  [0, 1, 2].map((axis) => points.reduce((sum, point) => sum + (point[axis] as number), 0) / points.length) as unknown as Vec;
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const segment = (a: string, b: string): BuilderElement => ({ kind: 'segment', ends: [a, b] as never });
const lastPoint = (state: BuilderState) => (state.points.at(-1) as { id: string }).id;
const lastHelper = (state: BuilderState) => (state.helpers.at(-1) as { id: string }).id;
const at = (state: BuilderState, id: string) => namedPoints(state).find((point) => point.id === id)?.at as Vec;

function plane(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution.pose;
}
const onPlane = (state: BuilderState, point: Vec) => Math.abs(dot(plane(state).normal, point) - plane(state).offset) < 1e-9;

const prism = (base: object, lean: readonly [number, number] = [0, 0]) =>
  constructionSolidOf({ kind: 'prism', heightRatio: 1.4, offsetXRatio: lean[0], offsetYRatio: lean[1], ...base } as never);
const SQUARE = { baseType: 'regular', baseSides: 4 } as const;

describe('the starred prism tasks of the coverage audit', () => {
  it('16.30, 16.31: through the diagonals AB₁ and B₁C of adjacent lateral faces, which share B₁, of an oblique prism', () => {
    const solid = prism(SQUARE, [0.3, 0.2]);
    let state = startBuilder(initialBuilder(solid));
    state = addCondition(state, 'contains', segment('A', 'B1'));
    state = addCondition(state, 'contains', segment('B1', 'C'));
    for (const vertex of ['A', 'B1', 'C'] as const) expect(onPlane(state, solid.vertices[vertex])).toBe(true);
  });

  it('3.10: over a right triangle, through the hypotenuse’s midpoint perpendicular to the hypotenuse', () => {
    const solid = prism({ baseType: 'triangle', baseSideRatio: 0.8, baseAngleDeg: 90 });
    const { A, B, C } = solid.vertices;
    // The right angle at A: BC is the hypotenuse.
    expect(Math.abs(dot(minus(B, A), minus(C, A)))).toBeLessThan(1e-9);
    let state = startBuilder(initialBuilder(solid));
    state = addPoint(state, { edge: ['B', 'C'], mode: 'midpoint', first: '1', second: '1' } as never);
    const midpoint = lastPoint(state);
    state = addCondition(state, 'perpendicular', segment('B', 'C'));
    state = addCondition(state, 'through', { kind: 'point', id: midpoint });
    expect(onPlane(state, mean(B, C))).toBe(true);
    expect(Math.hypot(...cross(plane(state).normal, unit(minus(C, B))))).toBeLessThan(1e-9);
  });

  it('3.13: through the base diagonal AC parallel to the prism’s diagonal BD₁', () => {
    const solid = prism(SQUARE, [0.2, 0]);
    const { A, C, B, D1 } = solid.vertices;
    let state = startBuilder(initialBuilder(solid));
    state = addCondition(state, 'contains', segment('A', 'C'));
    state = addCondition(state, 'parallel', segment('B', 'D1'));
    expect(onPlane(state, A) && onPlane(state, C)).toBe(true);
    expect(Math.abs(dot(plane(state).normal, unit(minus(D1, B))))).toBeLessThan(1e-9);
  });

  it('3.14: through the base side AB and the midpoint of the segment between the bases’ centres, a triangular base’s centre on its median at 2 : 1', () => {
    const solid = prism({ baseType: 'regular', baseSides: 3 }, [0.3, 0]);
    const v = solid.vertices;
    let state = startBuilder(initialBuilder(solid));
    const centre = (face: string, vertex: string) => {
      state = addHelper(state, { kind: 'median', face, vertex } as never);
      state = addPoint(state, { edge: ['A', 'B'], segment: lastHelper(state), mode: 'ratio', first: '2', second: '1' } as never);
      return lastPoint(state);
    };
    const [lower, upper] = [centre('ABC', 'A'), centre('A1B1C1', 'A1')];
    state = addHelper(state, { kind: 'chord', ends: [lower, upper] });
    state = addPoint(state, { edge: ['A', 'B'], segment: lastHelper(state), mode: 'midpoint', first: '1', second: '1' } as never);
    const middle = lastPoint(state);
    state = addCondition(state, 'contains', segment('A', 'B'));
    state = addCondition(state, 'through', { kind: 'point', id: middle });
    const expected = mean(mean(v.A, v.B, v.C), mean(v.A1, v.B1, v.C1));
    expect(Math.hypot(...minus(at(state, middle), expected))).toBeLessThan(1e-9);
    expect(onPlane(state, v.A) && onPlane(state, v.B) && onPlane(state, expected)).toBe(true);
  });

  it('3.14: the same over a quadrilateral base, each centre the midpoint of a base diagonal', () => {
    const solid = prism(SQUARE, [0, 0.25]);
    const v = solid.vertices;
    let state = startBuilder(initialBuilder(solid));
    const centre = (p: string, q: string) => {
      state = addHelper(state, { kind: 'chord', ends: [vertexEnd(p as never), vertexEnd(q as never)] });
      state = addPoint(state, {
        edge: ['A', 'B'],
        segment: lastHelper(state),
        mode: 'midpoint',
        first: '1',
        second: '1',
      } as never);
      return lastPoint(state);
    };
    const [lower, upper] = [centre('A', 'C'), centre('A1', 'C1')];
    state = addHelper(state, { kind: 'chord', ends: [lower, upper] });
    state = addPoint(state, { edge: ['A', 'B'], segment: lastHelper(state), mode: 'midpoint', first: '1', second: '1' } as never);
    const middle = lastPoint(state);
    state = addCondition(state, 'contains', segment('A', 'B'));
    state = addCondition(state, 'through', { kind: 'point', id: middle });
    const expected = mean(mean(v.A, v.B, v.C, v.D), mean(v.A1, v.B1, v.C1, v.D1));
    expect(Math.hypot(...minus(at(state, middle), expected))).toBeLessThan(1e-9);
    expect(onPlane(state, v.A) && onPlane(state, v.B) && onPlane(state, expected)).toBe(true);
  });
});
