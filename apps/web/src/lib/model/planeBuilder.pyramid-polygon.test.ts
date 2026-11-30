import {
  constructionSolidOf,
  helperGeometry,
  resolve,
  segmentKindOf,
  segmentsOf,
  triangleFaces,
  type Vec,
} from '@stereometry-3d/engine/construction';
import { describe, expect, it } from 'vitest';
import {
  addCondition,
  addHelper,
  addPoint,
  type BuilderElement,
  type BuilderSolid,
  type BuilderState,
  editNumber,
  editPoint,
  helperShape,
  initialBuilder,
  namedPoints,
  type Relation,
  removeCondition,
  startBuilder,
  statusOf,
  withSolid,
} from './planeBuilder.ts';
import { builderPanel, catalogOf, initialTools } from './planeBuilderView.ts';

/** The first helper's geometry with its ends' letters, and its point's description, as the page shows them. */
const shapeOf = (state: BuilderState) =>
  helperShape(state, state.helpers[0] as never) as NonNullable<ReturnType<typeof helperShape>>;
const footDetail = (state: BuilderState) => namedPoints(state).find((point) => point.helper === state.helpers[0]?.id)?.detail;

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Vec, b: Vec, t: number): Vec => add(a, times(minus(b, a), t));
const mid = (a: Vec, b: Vec) => along(a, b, 0.5);

type Apex = readonly [number, number];
const regular = (baseSides: 3 | 4 | 5 | 6 | 8, [apexXRatio, apexYRatio]: Apex = [0, 0], heightRatio = 1) =>
  constructionSolidOf({ kind: 'pyramid', baseType: 'regular', baseSides, heightRatio, apexXRatio, apexYRatio });
const parallelogram = ([apexXRatio, apexYRatio]: Apex = [0, 0]) =>
  constructionSolidOf({
    kind: 'pyramid',
    baseType: 'parallelogram',
    baseSideRatio: 0.7,
    baseAngleDeg: 65,
    heightRatio: 1.1,
    apexXRatio,
    apexYRatio,
  });
const trapezoid = ([apexXRatio, apexYRatio]: Apex = [0, 0]) =>
  constructionSolidOf({
    kind: 'pyramid',
    baseType: 'trapezoid',
    parallelSideRatio: 0.5,
    baseHeightRatio: 0.6,
    baseShiftRatio: 0.15,
    heightRatio: 1,
    apexXRatio,
    apexYRatio,
  });

const started = (solid: BuilderSolid) => startBuilder(initialBuilder(solid));
const vertex = (name: string): BuilderElement => ({ kind: 'vertex', vertex: name as never });
const segment = (p: string, q: string): BuilderElement => ({ kind: 'segment', ends: [p, q] as never });
const face = (name: string): BuilderElement => ({ kind: 'face', face: name });
const lastPoint = (state: BuilderState): BuilderElement => ({ kind: 'point', id: (state.points.at(-1) as { id: string }).id });
const withConditions = (state: BuilderState, entries: readonly [Relation, BuilderElement][]) =>
  entries.reduce((next, [relation, element]) => addCondition(next, relation, element), state);
const withPoint = (state: BuilderState, edge: [string, string], first: string, second: string) =>
  addPoint(state, { edge: edge as never, mode: 'ratio', first, second });
function planeOf(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution;
}
const off = (state: BuilderState, point: Vec) => {
  const { pose } = planeOf(state);
  return Math.abs(dot(pose.normal, point) - pose.offset);
};
const V = (solid: BuilderSolid) => solid.vertices as Readonly<Record<string, Vec>>;

describe('every pyramid’s topology', () => {
  it('n + 1 vertices, 2n edges, n(n − 3)/2 base diagonals, no body diagonals; triangle helpers on the lateral faces only', () => {
    for (const [sides, diagonals] of [
      [4, 2],
      [5, 5],
      [6, 9],
      [8, 20],
    ] as const) {
      const solid = regular(sides);
      const kinds = segmentsOf(solid).map((ends) => segmentKindOf(solid, ends));
      expect(solid.topology.vertices).toHaveLength(sides + 1);
      expect(kinds.filter((kind) => kind === 'edge')).toHaveLength(2 * sides);
      expect(kinds.filter((kind) => kind === 'face-diagonal')).toHaveLength(diagonals);
      expect(kinds.filter((kind) => kind === 'body-diagonal')).toHaveLength(0);
      const panel = builderPanel(started(solid), initialTools(), { picking: false, limit: undefined, direction: 0 });
      expect(panel.options.filter((option) => option.group === 'Діагоналі основ')).toHaveLength(diagonals);
      // The base is a polygon, not a triangle, whatever its render mesh: only the n lateral faces take a median.
      expect(triangleFaces(solid)).toHaveLength(sides);
      expect(triangleFaces(solid)).not.toContain(solid.topology.lowerBase);
    }
    expect(catalogOf(regular(4)).map((entry) => entry.label)).toEqual([
      'Точка на ребрі',
      'Діагональ',
      'Відрізок між точками',
      'Медіана',
      'Висота грані',
      'Бісектриса',
      'Середня лінія',
      'Висота піраміди',
    ]);
  });
});

describe('A: a quadrilateral pyramid through its apex and a base diagonal', () => {
  for (const [name, solid, changed] of [
    ['square', regular(4), regular(4, [0.35, -0.2], 1.6)],
    ['parallelogram', parallelogram(), parallelogram([-0.3, 0.25])],
  ] as const) {
    it(`${name}: through S and AC, after the height and the apex change too`, () => {
      const built = withConditions(started(solid), [
        ['through', vertex('S')],
        ['contains', segment('A', 'C')],
      ]);
      for (const name of ['S', 'A', 'C']) expect(off(built, V(solid)[name] as Vec)).toBeLessThan(1e-12);
      // B and D on either side at equal distances: the halves SABC and SACD on equal bases, the same apex.
      const { pose } = planeOf(built);
      expect(dot(pose.normal, V(solid).B as Vec) - pose.offset).toBeCloseTo(
        -(dot(pose.normal, V(solid).D as Vec) - pose.offset),
        12,
      );
      const moved = withSolid(built, changed);
      for (const name of ['S', 'A', 'C']) expect(off(moved, V(changed)[name] as Vec)).toBeLessThan(1e-12);
      expect(statusOf(moved).kind).toBe('unique');
    });
  }
});

describe('B, C: an edge and a point of another edge, with their own boundary cases', () => {
  for (const apex of [
    [0, 0],
    [0.4, 0.3],
  ] as const) {
    const solid = regular(4, apex);
    const P = V(solid);
    it(`B (apex ${apex}): AB and the midpoint of CS hold the midpoint of DS; M = C is the base, M = S the face SAB`, () => {
      const pointed = withPoint(started(solid), ['C', 'S'], '1', '1');
      const built = withConditions(pointed, [
        ['contains', segment('A', 'B')],
        ['through', lastPoint(pointed)],
      ]);
      expect(off(built, mid(P.D as Vec, P.S as Vec))).toBeLessThan(1e-12);
      const id = (pointed.points[0] as { id: string }).id;
      const atC = editPoint(built, id, { edge: ['C', 'S'], mode: 'ratio', first: '0', second: '1' });
      expect(statusOf(atC)).toMatchObject({ kind: 'face', valid: false });
      expect(statusOf(atC).text).toContain('гранню ABCD');
      const atS = editPoint(built, id, { edge: ['C', 'S'], mode: 'ratio', first: '1', second: '0' });
      expect(statusOf(atS).text).toContain('гранню SAB');
      expect(statusOf(editPoint(atS, id, { edge: ['C', 'S'], mode: 'midpoint', first: '1', second: '1' })).kind).toBe('unique');
    });

    it(`C (apex ${apex}): SA and M on BC — M = B is the face SAB, M = C the diagonal section SAC`, () => {
      const pointed = withPoint(started(solid), ['B', 'C'], '1', '2');
      const built = withConditions(pointed, [
        ['contains', segment('A', 'S')],
        ['through', lastPoint(pointed)],
      ]);
      expect(statusOf(built).kind).toBe('unique');
      const id = (pointed.points[0] as { id: string }).id;
      const atB = editPoint(built, id, { edge: ['B', 'C'], mode: 'ratio', first: '0', second: '1' });
      expect(statusOf(atB).text).toContain('гранню SAB');
      const atC = editPoint(built, id, { edge: ['B', 'C'], mode: 'ratio', first: '1', second: '0' });
      expect(statusOf(atC)).toMatchObject({ kind: 'unique', valid: true });
      expect(off(atC, P.C as Vec)).toBeLessThan(1e-12);
    });

    it(`D (apex ${apex}): parallel to SAB halfway towards CD holds the midpoints of AD, BC, CS and DS`, () => {
      const built = editNumber(addCondition(started(solid), 'face-parallel', face('SAB')), 'position', '50');
      for (const [p, q] of [
        ['A', 'D'],
        ['B', 'C'],
        ['C', 'S'],
        ['D', 'S'],
      ] as const) {
        expect(off(built, mid(P[p] as Vec, P[q] as Vec))).toBeLessThan(1e-12);
      }
    });
  }
});

describe('E: parallel to the base halfway, for every base family, also with the apex beyond the base', () => {
  for (const [name, solid] of [
    ['triangle', regular(3)],
    ['square', regular(4)],
    ['parallelogram', parallelogram([0.2, 0.1])],
    ['trapezoid', trapezoid([0.1, -0.1])],
    ['pentagon', regular(5)],
    ['hexagon', regular(6, [0.3, 0])],
    ['octagon', regular(8)],
    ['square, apex beyond the base', regular(4, [1.2, 0.3])],
  ] as const) {
    it(`${name}: through the midpoints of the lateral edges`, () => {
      const built = editNumber(addCondition(started(solid), 'face-parallel', face(solid.topology.lowerBase)), 'position', '50');
      for (const [, corner] of solid.topology.lateralEdges) {
        expect(off(built, mid(V(solid)[corner] as Vec, V(solid).S as Vec))).toBeLessThan(1e-12);
      }
    });
  }

  it('the height’s foot H of an apex beyond the base lies outside it, under S, and is said so', () => {
    const solid = regular(4, [1.2, 0.3]);
    const made = addHelper(started(solid), { kind: 'height' });
    const geometry = shapeOf(made);
    expect(geometry.to[0]).toBeCloseTo((V(solid).S as Vec)[0], 12);
    expect(geometry.to[1]).toBeCloseTo((V(solid).S as Vec)[1], 12);
    expect(geometry.to[2]).toBeCloseTo(0, 12);
    expect(footDetail(made)).toBe('основа висоти піраміди, поза основою');
  });
});

describe('F: pentagonal, hexagonal and octagonal pyramids through the apex and a base diagonal', () => {
  for (const apex of [
    [0, 0],
    [0.35, 0.2],
  ] as const) {
    it(`hexagon (apex ${apex}): through S and AC, and S and AD`, () => {
      const solid = regular(6, apex);
      for (const [p, q] of [
        ['A', 'C'],
        ['A', 'D'],
      ] as const) {
        const built = withConditions(started(solid), [
          ['through', vertex('S')],
          ['contains', segment(p, q)],
        ]);
        for (const name of ['S', p, q]) expect(off(built, V(solid)[name] as Vec)).toBeLessThan(1e-12);
        expect(planeOf(built).contact.kind).toBe('cut');
      }
    });
  }

  it('pentagon and octagon: through S and a diagonal, each its own plane', () => {
    for (const [solid, p, q] of [
      [regular(5, [0.2, 0]), 'B', 'E'],
      [regular(8, [0.1, 0.2]), 'A', 'E'],
    ] as const) {
      const built = withConditions(started(solid), [
        ['through', vertex('S')],
        ['contains', segment(p, q)],
      ]);
      for (const name of ['S', p, q]) expect(off(built, V(solid)[name] as Vec)).toBeLessThan(1e-12);
    }
  });
});

describe('G: triangle helpers on lateral faces, and the actual height', () => {
  it('the median SM of SAB: still turning about SM; through S redundant; through C the plane SMC', () => {
    const solid = regular(5, [0.25, 0.1]);
    const made = addHelper(started(solid), { kind: 'median', face: 'SAB', vertex: 'S' });
    const median: BuilderElement = { kind: 'helper', id: (made.helpers[0] as { id: string }).id };
    const geometry = shapeOf(made);
    expect(Math.hypot(...minus(geometry.to, mid(V(solid).A as Vec, V(solid).B as Vec)))).toBeLessThan(1e-12);
    const about = addCondition(made, 'contains', median);
    expect(planeOf(about).orientation.kind).toBe('circle');
    const redundant = addCondition(about, 'through', vertex('S'));
    expect(planeOf(redundant).orientation.kind).toBe('circle');
    expect(statusOf(redundant).kind).toBe('free');
    const fixed = addCondition(redundant, 'through', vertex('C'));
    expect(statusOf(fixed).kind).toBe('unique');
    for (const point of [V(solid).S as Vec, geometry.to, V(solid).C as Vec]) expect(off(fixed, point)).toBeLessThan(1e-12);
  });

  it('on a scalene lateral face, an altitude’s foot beyond its side, drawn with the side extended; a bisector by side lengths', () => {
    // The apex far beyond A: the face SAB is obtuse at A, the altitude from B falls beyond A on SA's line.
    const solid = regular(4, [-1.6, -0.9], 0.6);
    const P = V(solid);
    const altitude = addHelper(started(solid), { kind: 'altitude', face: 'SAB', vertex: 'B' });
    const geometry = shapeOf(altitude);
    const [s, a] = [P.S as Vec, P.A as Vec];
    const t = dot(minus(geometry.to, s), minus(a, s)) / dot(minus(a, s), minus(a, s));
    expect(t).toBeGreaterThan(1);
    expect(geometry.guide).toBeDefined();
    expect(dot(minus(geometry.to, P.B as Vec), minus(a, s))).toBeCloseTo(0, 12);
    const bisector = addHelper(started(solid), { kind: 'bisector', face: 'SAB', vertex: 'S' });
    const foot = helperGeometry(solid, bisector.helpers[0] as never).to;
    const ratio = Math.hypot(...minus(foot, a)) / Math.hypot(...minus(P.B as Vec, foot));
    expect(ratio).toBeCloseTo(Math.hypot(...minus(a, s)) / Math.hypot(...minus(P.B as Vec, s)), 12);
  });

  it('the height SH follows the apex: H under S, never a lateral edge or the base centre', () => {
    const made = addHelper(started(regular(6, [0.2, 0.1])), { kind: 'height' });
    const built = addCondition(made, 'contains', { kind: 'helper', id: (made.helpers[0] as { id: string }).id });
    const moved = regular(6, [-0.4, 0.3]);
    const after = withSolid(built, moved);
    expect(off(after, V(moved).S as Vec)).toBeLessThan(1e-12);
    expect(off(after, [(V(moved).S as Vec)[0], (V(moved).S as Vec)[1], 0])).toBeLessThan(1e-12);
    // Vertical: the height is perpendicular to the base.
    expect(Math.abs(planeOf(after).pose.normal[2])).toBeLessThan(1e-12);
  });
});

describe('H: planes by points', () => {
  it('three points of different edges at unequal ratios', () => {
    const solid = regular(5, [0.2, -0.1]);
    let state = withPoint(started(solid), ['S', 'A'], '1', '2');
    state = addCondition(state, 'through', lastPoint(state));
    state = withPoint(state, ['B', 'C'], '3', '1');
    state = addCondition(state, 'through', lastPoint(state));
    state = withPoint(state, ['S', 'D'], '2', '3');
    state = addCondition(state, 'through', lastPoint(state));
    expect(statusOf(state).kind).toBe('unique');
    const P = V(solid);
    for (const point of [
      along(P.S as Vec, P.A as Vec, 1 / 3),
      along(P.B as Vec, P.C as Vec, 3 / 4),
      along(P.S as Vec, P.D as Vec, 2 / 5),
    ]) {
      expect(off(state, point)).toBeLessThan(1e-12);
    }
  });

  it('four midpoints of the lateral edges: the fourth is redundant; a non-coplanar fourth is named, nothing dropped', () => {
    const solid = regular(4, [0.3, 0.2]);
    let state = started(solid);
    for (const corner of ['A', 'B', 'C', 'D']) {
      state = addPoint(state, { edge: ['S', corner] as never, mode: 'midpoint', first: '1', second: '1' });
      state = addCondition(state, 'through', lastPoint(state));
    }
    expect(statusOf(state).kind).toBe('unique');
    expect(state.conditions).toHaveLength(4);
    const last = state.conditions.at(-1) as { id: string };
    const replaced = withPoint(removeCondition(state, last.id), ['S', 'D'], '1', '3');
    const conflicting = addCondition(replaced, 'through', lastPoint(replaced));
    expect(statusOf(conflicting).kind).toBe('inconsistent');
    expect(conflicting.conditions).toHaveLength(4);
    // Recoverable: the offending condition removed, the plane through the three midpoints again.
    const recovered = removeCondition(conflicting, (conflicting.conditions.at(-1) as { id: string }).id);
    expect(statusOf(recovered).kind).toBe('unique');
  });
});

describe('a base that changes its number of sides', () => {
  it('names the condition whose element is gone, substituting nothing', () => {
    const built = withConditions(started(regular(6)), [
      ['through', vertex('S')],
      ['contains', segment('B', 'F')],
    ]);
    const square = withSolid(built, regular(4));
    expect(statusOf(square).kind).toBe('input');
    expect(statusOf(square).text).toContain('Відрізка BF у цьому тілі немає');
    expect(square.conditions).toEqual(built.conditions);
  });
});

describe('names of points beside a base’s own vertices', () => {
  it('a point never takes a vertex’s letter; the height’s foot of an octagonal pyramid is H′, its vertex H kept', () => {
    const octagon = regular(8);
    let state = started(octagon);
    const names: string[] = [];
    for (let index = 0; index < 9; index += 1) {
      state = addPoint(state, { edge: ['A', 'B'] as never, mode: 'midpoint', first: '1', second: '1' });
      names.push((state.points.at(-1) as { name: string }).name);
    }
    expect(names.filter((name) => octagon.topology.vertices.includes(name as never))).toEqual([]);
    const made = addHelper(started(octagon), { kind: 'height' });
    expect((made.helpers[0] as { foot: string }).foot).toBe('H′');
    expect((addHelper(started(regular(6)), { kind: 'height' }).helpers[0] as { foot: string }).foot).toBe('H');
  });
});
