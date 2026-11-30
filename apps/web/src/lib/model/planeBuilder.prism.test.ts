import {
  constructionSolidOf,
  helperGeometry,
  resolve,
  segmentKindOf,
  segmentsOf,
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
  editConditionEdge,
  editNumber,
  editPoint,
  initialBuilder,
  type Relation,
  startBuilder,
  statusOf,
  withSolid,
} from './planeBuilder.ts';
import { builderPanel, catalogOf, initialTools } from './planeBuilderView.ts';

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec) => Math.hypot(...a);
const unit = (a: Vec): Vec => times(a, 1 / length(a));
const along = (a: Vec, b: Vec, t: number): Vec => add(a, times(minus(b, a), t));
const mid = (a: Vec, b: Vec) => along(a, b, 0.5);

const cuboid = (widthRatio = 1.5, heightRatio = 2) => constructionSolidOf({ kind: 'cuboid', widthRatio, heightRatio });
const parallelepiped = (offsetXRatio = 0.5, offsetYRatio = 0.25, baseAngleDeg = 50) =>
  constructionSolidOf({ kind: 'parallelepiped', baseSideRatio: 0.75, heightRatio: 1, baseAngleDeg, offsetXRatio, offsetYRatio });
const regularPrism = (baseSides: 3 | 4 | 5 | 6 | 8, offsetXRatio = 0, offsetYRatio = 0) =>
  constructionSolidOf({ kind: 'prism', baseType: 'regular', baseSides, heightRatio: 1.5, offsetXRatio, offsetYRatio });
const trianglePrism = (offsetXRatio = 0, offsetYRatio = 0) =>
  constructionSolidOf({
    kind: 'prism',
    baseType: 'triangle',
    baseSideRatio: 1.5,
    baseAngleDeg: 70,
    heightRatio: 1.2,
    offsetXRatio,
    offsetYRatio,
  });
const trapezoidPrism = (offsetXRatio = 0) =>
  constructionSolidOf({
    kind: 'prism',
    baseType: 'trapezoid',
    parallelSideRatio: 0.5,
    baseHeightRatio: 0.6,
    baseShiftRatio: 0.1,
    heightRatio: 1,
    offsetXRatio,
    offsetYRatio: 0,
  });

const started = (solid: BuilderSolid) => startBuilder(initialBuilder(solid));
const vertex = (name: string): BuilderElement => ({ kind: 'vertex', vertex: name as never });
const segment = (p: string, q: string): BuilderElement => ({ kind: 'segment', ends: [p, q] as never });
const face = (name: string): BuilderElement => ({ kind: 'face', face: name });
const withConditions = (state: BuilderState, entries: readonly [Relation, BuilderElement][]) =>
  entries.reduce((next, [relation, element]) => addCondition(next, relation, element), state);
function withPoint(state: BuilderState, edge: [string, string], first: string, second: string) {
  const next = addPoint(state, { edge: edge as never, mode: 'ratio', first, second });
  return { state: next, point: { kind: 'point', id: (next.points.at(-1) as { id: string }).id } as BuilderElement };
}
function planeOf(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution;
}
const off = (state: BuilderState, point: Vec) => {
  const { pose } = planeOf(state);
  return Math.abs(dot(pose.normal, point) - pose.offset);
};
const lateral = (solid: BuilderSolid) => minus(solid.vertices.A1, solid.vertices.A);

describe('A: the affine construction through AB₁ and a point of DD₁', () => {
  for (const [name, solid] of [
    ['rectangular', cuboid()],
    ['oblique', parallelepiped()],
  ] as const) {
    it(`${name}: the midpoint of DD₁ gives that of C₁D₁; DM : MD₁ = 1 : 2 gives N = D₁ + ⅔(C₁ − D₁), after changes too`, () => {
      const { state, point } = withPoint(started(solid), ['D', 'D1'], '1', '1');
      const built = withConditions(state, [
        ['contains', segment('A', 'B1')],
        ['through', point],
      ]);
      const V = solid.vertices;
      expect(off(built, mid(V.C1, V.D1))).toBeLessThan(1e-12);
      const id = (state.points[0] as { id: string }).id;
      const third = editPoint(built, id, { edge: ['D', 'D1'], mode: 'ratio', first: '1', second: '2' });
      expect(off(third, add(V.D1, times(minus(V.C1, V.D1), 2 / 3)))).toBeLessThan(1e-12);
      expect(off(third, along(V.D, V.D1, 1 / 3))).toBeLessThan(1e-12);
      // New proportions and a new lean: the same named elements, the same relations.
      const changed = name === 'rectangular' ? cuboid(0.8, 1.3) : parallelepiped(-0.3, 0.6, 75);
      const moved = withSolid(third, changed);
      const W = changed.vertices;
      expect(off(moved, add(W.D1, times(minus(W.C1, W.D1), 2 / 3)))).toBeLessThan(1e-12);
      expect(off(moved, along(W.D, W.D1, 1 / 3))).toBeLessThan(1e-12);
      expect(off(moved, W.A)).toBeLessThan(1e-12);
      expect(off(moved, W.B1)).toBeLessThan(1e-12);
    });
  }
});

describe('B, C: an oblique parallelepiped', () => {
  const solid = parallelepiped();
  const V = solid.vertices;

  it('parallel to ABCD through M on AA₁ at 1 : 2 holds the points of every lateral edge at 1 : 2', () => {
    const { state, point } = withPoint(started(solid), ['A', 'A1'], '1', '2');
    const built = withConditions(state, [
      ['face-parallel', face('ABCD')],
      ['through', point],
    ]);
    for (const [p, q] of [
      ['B', 'B1'],
      ['C', 'C1'],
      ['D', 'D1'],
    ] as const) {
      expect(off(built, along(V[p], V[q], 1 / 3))).toBeLessThan(1e-12);
    }
  });

  it('through A, C and A₁ holds C₁', () => {
    const built = withConditions(started(solid), [
      ['through', vertex('A')],
      ['through', vertex('C')],
      ['through', vertex('A1')],
    ]);
    expect(off(built, V.C1)).toBeLessThan(1e-12);
  });

  it('containing AC and parallel to AA₁ is not containing AC and perpendicular to ABCD; perpendicular to AA₁ is n ∥ AA₁', () => {
    const solid = parallelepiped(-0.2, 0.6);
    const V = solid.vertices;
    const v = lateral(solid);
    const horizontal: Vec = [v[0], v[1], 0];
    // The lean's horizontal part is not along AC, or the two planes would coincide.
    expect(length(minus(unit(horizontal), unit(minus(V.C, V.A))))).toBeGreaterThan(0.1);
    const longitudinal = withConditions(started(solid), [
      ['contains', segment('A', 'C')],
      ['parallel', segment('A', 'A1')],
    ]);
    const upright = withConditions(started(solid), [
      ['contains', segment('A', 'C')],
      ['face-perpendicular', face('ABCD')],
    ]);
    const [n1, n2] = [planeOf(longitudinal).pose.normal, planeOf(upright).pose.normal];
    expect(dot(n1, v)).toBeCloseTo(0, 12);
    expect(n2[2]).toBeCloseTo(0, 12);
    expect(Math.abs(Math.abs(dot(n1, n2)) - 1)).toBeGreaterThan(1e-3);
    // Containing AC and parallel to AA₁ holds A₁C₁, the diagonal section; the upright plane does not.
    expect(off(longitudinal, V.A1)).toBeLessThan(1e-12);
    expect(off(upright, V.A1)).toBeGreaterThan(1e-3);
    // Parallel to the lateral edges does not put the plane through one: AA₁ is a direction here, not a line.
    const parallelOnly = withConditions(started(solid), [['parallel', segment('A', 'A1')]]);
    expect(planeOf(parallelOnly).points).toHaveLength(0);
    const normal = withConditions(started(solid), [['perpendicular', segment('A', 'A1')]]);
    expect(Math.abs(dot(planeOf(normal).pose.normal, unit(v)))).toBeCloseTo(1, 12);
  });
});

describe('D: a scalene triangular prism, right and oblique', () => {
  for (const [name, solid] of [
    ['right', trianglePrism()],
    ['oblique', trianglePrism(0.4, -0.2)],
  ] as const) {
    const V = solid.vertices;
    it(`${name}: the median AM and parallel to AA₁ holds A₁ and M₁; the base helpers work on the upper base too`, () => {
      const made = addHelper(started(solid), { kind: 'median', face: 'ABC', vertex: 'A' });
      const helper = { kind: 'helper', id: (made.helpers[0] as { id: string }).id } as BuilderElement;
      const built = withConditions(made, [
        ['contains', helper],
        ['parallel', segment('A', 'A1')],
      ]);
      expect(off(built, V.A1)).toBeLessThan(1e-12);
      expect(off(built, mid(V.B1, V.C1))).toBeLessThan(1e-12);
      const upper = addHelper(started(solid), { kind: 'median', face: 'A1B1C1', vertex: 'A1' });
      const geometry = helperGeometry(solid, upper.helpers[0] as never);
      expect(length(minus(geometry.to, mid(V.B1, V.C1)))).toBeLessThan(1e-12);
    });

    it(`${name}: AB and P on CC₁ — P = C is the base, P = C₁ the genuine section ABC₁`, () => {
      const { state, point } = withPoint(started(solid), ['C', 'C1'], '1', '1');
      const built = withConditions(state, [
        ['contains', segment('A', 'B')],
        ['through', point],
      ]);
      const id = (state.points[0] as { id: string }).id;
      const atC = editPoint(built, id, { edge: ['C', 'C1'], mode: 'ratio', first: '0', second: '1' });
      expect(statusOf(atC)).toMatchObject({ kind: 'face', valid: false });
      expect(statusOf(atC).text).toContain('гранню ABC');
      const atC1 = editPoint(built, id, { edge: ['C', 'C1'], mode: 'ratio', first: '1', second: '0' });
      expect(statusOf(atC1)).toMatchObject({ kind: 'unique', valid: true });
      expect(off(atC1, V.C1)).toBeLessThan(1e-12);
    });
  }

  it('has no body diagonals, and offers the triangle helpers; a square prism offers none of them', () => {
    const solid = trianglePrism();
    expect(segmentsOf(solid).filter((ends) => segmentKindOf(solid, ends) === 'body-diagonal')).toEqual([]);
    expect(catalogOf(solid).map((entry) => entry.label)).toEqual([
      'Точка на ребрі',
      'Діагональ',
      'Відрізок між точками',
      'Медіана',
      'Висота грані',
      'Бісектриса',
      'Середня лінія',
    ]);
    expect(catalogOf(regularPrism(4)).map((entry) => entry.label)).toEqual([
      'Точка на ребрі',
      'Діагональ',
      'Відрізок між точками',
    ]);
    // A median is a triangle's: on a quadrilateral face it is refused, not drawn under a triangle's name.
    expect(addHelper(started(solid), { kind: 'median', face: 'ABB1A1', vertex: 'A' }).notice).toBe('Оберіть трикутну грань.');
  });
});

describe('E: polygonal prisms and their diagonals', () => {
  it('each base has 2, 5 and 9 diagonals for 4, 5 and 6 sides, listed as the bases’ own; a trapezoid’s 2', () => {
    for (const [sides, count] of [
      [4, 2],
      [5, 5],
      [6, 9],
    ] as const) {
      const solid = regularPrism(sides);
      const lower = segmentsOf(solid).filter(
        (ends) =>
          segmentKindOf(solid, ends) === 'face-diagonal' &&
          ends.every((end) => (solid.topology.faces[solid.topology.lowerBase] ?? []).includes(end)),
      );
      expect(lower).toHaveLength(count);
      const panel = builderPanel(started(solid), initialTools(), { picking: false, limit: undefined, direction: 0 });
      expect(panel.options.filter((option) => option.group === 'Діагоналі основ')).toHaveLength(2 * count);
    }
    const trapezoid = trapezoidPrism();
    expect(
      segmentsOf(trapezoid).filter(
        (ends) => segmentKindOf(trapezoid, ends) === 'face-diagonal' && !ends.some((end) => end.endsWith('1')),
      ),
    ).toHaveLength(2);
  });

  for (const offset of [0, 0.3]) {
    it(`hexagonal prism (offset ${offset}): AC and DF parallel to AA₁ are parallel but distinct; AD through the centre`, () => {
      const solid = regularPrism(6, offset, offset / 2);
      const V = solid.vertices;
      const through = (p: string, q: string) =>
        withConditions(started(solid), [
          ['contains', segment(p, q)],
          ['parallel', segment('A', 'A1')],
        ]);
      const [ac, df, ad] = [through('A', 'C'), through('D', 'F'), through('A', 'D')];
      expect(Math.abs(Math.abs(dot(planeOf(ac).pose.normal, planeOf(df).pose.normal)) - 1)).toBeLessThan(1e-12);
      expect(off(ac, V.D)).toBeGreaterThan(1e-3);
      expect(off(df, V.A)).toBeGreaterThan(1e-3);
      expect(off(ac, V.C1)).toBeLessThan(1e-12);
      const centre = times(
        ['A', 'B', 'C', 'D', 'E', 'F'].reduce<Vec>((sum, name) => add(sum, V[name as 'A']), [0, 0, 0]),
        1 / 6,
      );
      expect(off(ad, centre)).toBeLessThan(1e-12);
    });
  }
});

describe('the two angles: a trace in a face, and between planes', () => {
  it('a trace at 30° to AB in the base, parallel to AA₁: the old longitudinal plane, upright in a right prism', () => {
    for (const solid of [regularPrism(4), trianglePrism(), parallelepiped(0, 0)]) {
      const built = editNumber(
        withConditions(started(solid), [
          ['parallel', segment('A', 'A1')],
          ['trace-angle', face(solid.topology.lowerBase)],
        ]),
        'position',
        '50',
      );
      const id = (built.conditions[1] as { id: string }).id;
      const angled = editConditionEdge(
        { ...built, conditions: built.conditions.map((entry) => (entry.id === id ? { ...entry, angleDeg: 30 } : entry)) },
        id,
        ['A', 'B'],
      );
      const { pose } = planeOf(angled);
      // The plane holds the direction of AA₁, and its trace in the base, n × z, makes 30° with AB.
      const [a, b, a1] = (['A', 'B', 'A1'] as const).map((name) => solid.vertices[name] as Vec) as [Vec, Vec, Vec];
      const lateral: Vec = [a1[0] - a[0], a1[1] - a[1], a1[2] - a[2]];
      expect(Math.abs(dot(pose.normal, lateral))).toBeLessThan(1e-12);
      const trace: Vec = [pose.normal[1], -pose.normal[0], 0];
      const ab: Vec = [b[0] - a[0], b[1] - a[1], 0];
      const cosine = Math.abs(dot(trace, ab)) / (Math.hypot(...trace) * Math.hypot(...ab));
      expect(cosine).toBeCloseTo(Math.cos(Math.PI / 6), 12);
      expect(pose.normal[2]).toBeCloseTo(0, 12);
      expect(statusOf(angled).text).toContain('лишається зсув');
    }
  });

  it('in an oblique prism the same trace gives a plane leaning with AA₁, not upright', () => {
    const solid = regularPrism(4, 0.4, 0.3);
    const built = withConditions(started(solid), [
      ['parallel', segment('A', 'A1')],
      ['trace-angle', face('ABCD')],
    ]);
    const id = (built.conditions[1] as { id: string }).id;
    const angled = {
      ...built,
      conditions: built.conditions.map((entry) => (entry.id === id ? { ...entry, angleDeg: 30 } : entry)),
    };
    const { pose } = planeOf(angled);
    expect(dot(pose.normal, lateral(solid))).toBeCloseTo(0, 12);
    expect(Math.abs(pose.normal[2])).toBeGreaterThan(1e-3);
    // The trace's direction is the same: 30° from AB in the base.
    const trace = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0] as const;
    expect(dot(pose.normal, trace)).toBeCloseTo(0, 12);
  });

  it('a trace angle alone leaves the plane’s tilt and position free; a segment and an angle to a face give two planes', () => {
    const solid = regularPrism(4);
    const traceOnly = withConditions(started(solid), [['trace-angle', face('ABCD')]]);
    expect(planeOf(traceOnly).orientation.kind).toBe('circle');
    const twoPlanes = withConditions(started(solid), [
      ['contains', segment('A', 'C')],
      ['face-angle', face('ABCD')],
    ]);
    expect(planeOf(twoPlanes).alternatives).toHaveLength(2);
    const outOfRange = withConditions(started(solid), [['trace-angle', face('ABCD')]]);
    const id = (outOfRange.conditions[0] as { id: string }).id;
    const wrong = {
      ...outOfRange,
      conditions: outOfRange.conditions.map((entry) => (entry.id === id ? { ...entry, angleDeg: 200 } : entry)),
    };
    expect(statusOf(wrong).text).toContain('від 0° до 180°');
  });
});

describe('a base that changes its number of sides', () => {
  it('names the condition whose element is gone, substituting nothing; back to six sides it holds again', () => {
    const hexagon = regularPrism(6);
    const built = withConditions(started(hexagon), [
      ['contains', segment('E', 'F')],
      ['parallel', segment('A', 'A1')],
    ]);
    const pentagon = withSolid(built, regularPrism(5));
    expect(statusOf(pentagon).kind).toBe('input');
    expect(statusOf(pentagon).text).toContain('Відрізка EF у цьому тілі немає');
    expect(pentagon.conditions).toEqual(built.conditions);
    const back = withSolid(pentagon, regularPrism(6));
    expect(statusOf(back).kind).not.toBe('input');
    expect(off(back, regularPrism(6).vertices.E1)).toBeLessThan(1e-12);
  });
});

describe('a construction kept as the base changes family', () => {
  const four = (base: object) =>
    constructionSolidOf({ kind: 'prism', heightRatio: 1.2, offsetXRatio: 0.2, offsetYRatio: 0, ...base } as never);

  it('keeps its conditions on A, C and C₁ from a parallelogram to a rectangle and a rhombus, solved again on each', () => {
    const start = withConditions(started(four({ baseType: 'parallelogram', baseSideRatio: 0.7, baseAngleDeg: 55 })), [
      ['through', vertex('A')],
      ['through', vertex('C')],
      ['through', vertex('C1')],
    ]);
    const ids = start.conditions.map(({ id }) => id);
    for (const base of [
      { baseType: 'rectangle', baseSideRatio: 0.7 },
      { baseType: 'rhombus', baseAngleDeg: 120 },
    ]) {
      const next = withSolid(start, four(base));
      expect(next.conditions.map(({ id }) => id)).toEqual(ids);
      expect(statusOf(next).kind).toBe('unique');
      const { pose } = planeOf(next);
      for (const name of ['A', 'C', 'C1'] as const) {
        expect(dot(pose.normal, next.solid.vertices[name] as Vec) - pose.offset).toBeCloseTo(0, 9);
      }
    }
  });
});
