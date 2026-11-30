/**
 * An auxiliary segment between any two points, a polyhedron's vertices among them, on any edges, faces or bases: built, changed,
 * refused where its ends coincide or depend on it, and used as an edge is by the conditions and by the points built on it.
 */
import { constructionSolidOf, isConstructionShape, resolve, type Vec, vertexEnd } from '@stereometry-3d/engine/construction';
import { AXIS_SEGMENT } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import {
  addCondition,
  addHelper,
  addPoint,
  type BuilderElement,
  type BuilderState,
  editChord,
  editPoint,
  editRim,
  helperShape,
  helperTitle,
  initialBuilder,
  namedPoints,
  removeHelper,
  removePoint,
  startBuilder,
  statusOf,
  withSolid,
} from './planeBuilder.ts';
import { builderPanel, catalogOf, initialTools } from './planeBuilderView.ts';

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const close = (a: Vec, b: Vec) => Math.hypot(...minus(a, b)) < 1e-9;

const CUBE = constructionSolidOf({ kind: 'cube' });
const started = (solid = CUBE) => startBuilder(initialBuilder(solid));
const lastHelper = (state: BuilderState) => (state.helpers.at(-1) as { id: string }).id;
const lastPoint = (state: BuilderState) => (state.points.at(-1) as { id: string }).id;
const helper = (id: string): BuilderElement => ({ kind: 'helper', id });
const at = (state: BuilderState, id: string) => namedPoints(state).find((entry) => entry.id === id)?.at as Vec;
const edgePoint = (state: BuilderState, edge: readonly [string, string], first = '1', second = '1') =>
  addPoint(state, {
    edge: edge as never,
    mode: first === second ? 'midpoint' : 'ratio',
    first,
    second,
  } as never);

function plane(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution.pose;
}
const onPlane = (state: BuilderState, point: Vec) => {
  const { normal, offset } = plane(state);
  return Math.abs(dot(normal, point) - offset) < 1e-9;
};

/** A cube with M the midpoint of AB, N on C₁D₁ with C₁N : ND₁ = 1 : 3, and the segment MN between them. */
function cubeSegment() {
  let state = edgePoint(started(), ['A', 'B']);
  const m = lastPoint(state);
  state = edgePoint(state, ['C1', 'D1'], '1', '3');
  const n = lastPoint(state);
  state = addHelper(state, { kind: 'chord', ends: [m, n] });
  return { state, m, n, segment: lastHelper(state) };
}

describe('a segment between two points of a polyhedron', () => {
  it('is offered beside the edge’s point and the diagonal, never for the sphere, which has no builder', () => {
    expect(catalogOf(CUBE).map((entry) => entry.tool)).toContain('chord');
    const tetrahedron = constructionSolidOf({ kind: 'tetrahedron' });
    expect(catalogOf(tetrahedron).map((entry) => entry.label)).toContain('Відрізок між точками');
    expect(isConstructionShape({ kind: 'ball' } as never)).toBe(false);
  });

  it('joins points of edges in different faces, and a plane containing it passes through both its ends as they move', () => {
    const { state: made, m, n, segment } = cubeSegment();
    expect(made.notice).toBeUndefined();
    expect(helperTitle(made, made.helpers[0] as never)).toBe('Відрізок MN');
    const contained = addCondition(made, 'contains', helper(segment));
    expect(statusOf(contained).valid).toBe(true);
    for (const id of [m, n]) expect(onPlane(contained, at(contained, id))).toBe(true);
    // N moved along C₁D₁: the segment and the plane follow the point, which they refer to.
    const moved = editPoint(contained, n, { edge: ['C1', 'D1'], mode: 'ratio', first: '3', second: '1' } as never);
    const shape = helperShape(moved, moved.helpers[0] as never);
    expect(close(shape?.to as Vec, at(moved, n))).toBe(true);
    expect(onPlane(moved, at(moved, n))).toBe(true);
    expect(onPlane(moved, at(moved, m))).toBe(true);
  });

  it('runs from a vertex too; parallel keeps its direction in the plane, perpendicular makes it the normal', () => {
    let state = edgePoint(started(), ['C1', 'D1']);
    const n = lastPoint(state);
    state = addHelper(state, { kind: 'chord', ends: [vertexEnd('A'), n] });
    const id = lastHelper(state);
    expect(helperTitle(state, state.helpers[0] as never)).toBe('Відрізок AM');
    const direction = unit(minus(at(state, n), CUBE.vertices.A));
    const parallel = addCondition(state, 'parallel', helper(id));
    expect(Math.abs(dot(plane(parallel).normal, direction))).toBeLessThan(1e-9);
    const perpendicular = addCondition(state, 'perpendicular', helper(id));
    expect(Math.hypot(...cross(plane(perpendicular).normal, direction))).toBeLessThan(1e-9);
  });

  it('carries points as an edge does: its midpoint and a ratio point follow its ends', () => {
    const { state: made, m, n, segment } = cubeSegment();
    const middle = addPoint(made, { edge: ['A', 'B'], segment, mode: 'midpoint', first: '1', second: '2' } as never);
    const k = lastPoint(middle);
    const expected = (state: BuilderState): Vec => {
      const [p, q] = [at(state, m), at(state, n)];
      return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
    };
    expect(close(at(middle, k), expected(middle))).toBe(true);
    const moved = editPoint(middle, n, { edge: ['C1', 'D1'], mode: 'ratio', first: '2', second: '1' } as never);
    expect(close(at(moved, k), expected(moved))).toBe(true);
    // A condition through it holds as the segment moves.
    const through = addCondition(moved, 'through', { kind: 'point', id: k });
    expect(onPlane(through, at(through, k))).toBe(true);
  });

  it('refuses coincident ends, as typed or where two points fall together, with a notice that blocks nothing else', () => {
    const state = started();
    expect(addHelper(state, { kind: 'chord', ends: [vertexEnd('A'), vertexEnd('A')] }).notice).toContain('збігаються');
    // AM : MB = 0 : 1 puts M on A.
    const onA = edgePoint(state, ['A', 'B'], '0', '1');
    const refused = addHelper(onA, { kind: 'chord', ends: [vertexEnd('A'), lastPoint(onA)] });
    expect(refused.notice).toBe('Точки A і M збігаються: відрізка між ними немає.');
    expect(refused.helpers).toHaveLength(0);
  });

  it('is changed in place, keeping its conditions, but never to end at a point built on itself', () => {
    const { state: made, m, segment } = cubeSegment();
    const contained = addCondition(made, 'contains', helper(segment));
    const changed = editChord(contained, segment, [m, vertexEnd('C1')]);
    expect(changed.notice).toBeUndefined();
    expect(changed.conditions).toHaveLength(1);
    expect(onPlane(changed, CUBE.vertices.C1)).toBe(true);
    const withPoint = addPoint(changed, { edge: ['A', 'B'], segment, mode: 'midpoint', first: '1', second: '1' } as never);
    const cycle = editChord(withPoint, segment, [m, lastPoint(withPoint)]);
    expect(cycle.notice).toBe('Кінцем відрізка не може бути точка, побудована на ньому самому.');
    expect(cycle.helpers).toEqual(withPoint.helpers);
    // Its ends are kept while it stands, and it goes once nothing uses it.
    expect(removePoint(changed, m).notice).toContain('Спершу видаліть цю побудову');
    expect(removeHelper(changed, segment).notice).toContain('Спершу видаліть умову');
  });

  it('a segment to a point made after it, as changed, still carries the points built on it', () => {
    const { state: made, m, segment } = cubeSegment();
    const withPoint = addPoint(made, { edge: ['A', 'B'], segment, mode: 'midpoint', first: '1', second: '1' } as never);
    const k = lastPoint(withPoint);
    const later = edgePoint(withPoint, ['B1', 'C1']);
    const p = lastPoint(later);
    const changed = editChord(later, segment, [m, p]);
    const [a, b] = [at(changed, m), at(changed, p)];
    expect(close(at(changed, k), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])).toBe(true);
  });

  it('between two vertices it is named as lying along the edge, and stays a segment, not the edge', () => {
    const state = addHelper(started(), { kind: 'chord', ends: [vertexEnd('A'), vertexEnd('B')] });
    expect(helperTitle(state, state.helpers[0] as never)).toBe('Відрізок AB (уздовж ребра)');
    expect(state.selected).toEqual({ kind: 'helper', id: lastHelper(state) });
  });

  it('whose vertex the solid loses is said, not dropped', () => {
    const hexagon = constructionSolidOf({
      kind: 'prism',
      baseType: 'regular',
      baseSides: 6,
      heightRatio: 1,
      offsetXRatio: 0,
      offsetYRatio: 0,
    });
    const square = constructionSolidOf({
      kind: 'prism',
      baseType: 'regular',
      baseSides: 4,
      heightRatio: 1,
      offsetXRatio: 0,
      offsetYRatio: 0,
    });
    const state = addHelper(started(hexagon), { kind: 'chord', ends: [vertexEnd('A'), vertexEnd('F1')] });
    const contained = addCondition(state, 'contains', helper(lastHelper(state)));
    expect(statusOf(contained).valid).toBe(true);
    const fewer = withSolid(contained, square);
    expect(fewer.helpers).toHaveLength(1);
    expect(statusOf(fewer).valid).toBe(false);
  });

  it('the editor lists the vertices and the points as ends; while one is changed, not the points built on it', () => {
    const { state: made, segment } = cubeSegment();
    const withPoint = addPoint(made, { edge: ['A', 'B'], segment, mode: 'midpoint', first: '1', second: '1' } as never);
    const k = lastPoint(withPoint);
    const panel = (editing?: string) =>
      builderPanel(
        withPoint,
        { ...initialTools(), tool: 'chord', chordDraft: { from: '', to: '', editing } },
        { picking: true, limit: undefined, direction: 0 },
      ).chordTool;
    const fresh = panel();
    expect(fresh?.options.filter((option) => option.group === 'Вершини').map((option) => option.label)).toEqual(
      CUBE.topology.vertices.map((vertex) => (vertex.length > 1 ? `${vertex[0]}₁` : vertex)),
    );
    expect(fresh?.options.some((option) => option.value === k)).toBe(true);
    expect(panel(segment)?.options.some((option) => option.value === k)).toBe(false);
    expect(panel(segment)?.editing).toBe(true);
  });
});

describe('a segment between points of different bases of a cylinder, and of a cone', () => {
  const OBLIQUE = constructionSolidOf({ kind: 'cylinder', heightRatio: 2, offsetRatio: 0.8 });
  const CONE = constructionSolidOf({ kind: 'cone', heightRatio: 1.5, offsetRatio: 0.4 });

  it('of an oblique cylinder joins points of both circles; the plane through it follows a point turned on its circle', () => {
    let state = addHelper(started(OBLIQUE), { kind: 'rim', base: 'lower', azimuth: 30 });
    const a = lastHelper(state);
    state = addHelper(state, { kind: 'rim', base: 'upper', azimuth: 200 });
    const b = lastHelper(state);
    state = addHelper(state, { kind: 'chord', ends: [a, b] });
    const segment = lastHelper(state);
    expect(helperTitle(state, state.helpers[2] as never)).toBe('Відрізок AB — відрізок');
    const contained = addCondition(state, 'contains', helper(segment));
    expect(onPlane(contained, at(contained, a))).toBe(true);
    expect(onPlane(contained, at(contained, b))).toBe(true);
    const turned = editRim(contained, b, 250);
    expect(onPlane(turned, at(turned, b))).toBe(true);
    const parallel = addCondition(state, 'parallel', helper(segment));
    expect(Math.abs(dot(plane(parallel).normal, unit(minus(at(state, b), at(state, a)))))).toBeLessThan(1e-9);
  });

  it('of a cone joins a point of the circle to a point of the axis; perpendicular to it, the plane follows a moved point', () => {
    let state = addHelper(started(CONE), { kind: 'rim', base: 'lower', azimuth: 60 });
    const a = lastHelper(state);
    state = addPoint(state, { edge: ['A', 'B'], segment: AXIS_SEGMENT, mode: 'ratio', first: '1', second: '2' } as never);
    const k = lastPoint(state);
    state = addHelper(state, { kind: 'chord', ends: [a, k] });
    const segment = lastHelper(state);
    const perpendicular = addCondition(state, 'perpendicular', helper(segment));
    expect(Math.hypot(...cross(plane(perpendicular).normal, unit(minus(at(state, k), at(state, a)))))).toBeLessThan(1e-9);
    const moved = editPoint(perpendicular, k, {
      edge: ['A', 'B'],
      segment: AXIS_SEGMENT,
      mode: 'ratio',
      first: '2',
      second: '1',
    } as never);
    expect(Math.hypot(...cross(plane(moved).normal, unit(minus(at(moved, k), at(moved, a)))))).toBeLessThan(1e-9);
  });
});
