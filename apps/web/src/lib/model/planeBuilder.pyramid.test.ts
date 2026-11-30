import {
  coincidentKinds,
  constructionSolidOf,
  contactOf,
  helperGeometry,
  numbersOf,
  resolve,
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
  editNumber,
  editPoint,
  type HelperDraft,
  helperShape,
  initialBuilder,
  namedPoints,
  type Relation,
  removeCondition,
  removeHelper,
  startBuilder,
  statusOf,
  withSolid,
} from './planeBuilder.ts';
import { builderOverlay, builderPanel, initialTools } from './planeBuilderView.ts';

/** The first helper's geometry with its ends' letters, and its point's description, as the page shows them. */
const shapeOf = (state: BuilderState) =>
  helperShape(state, state.helpers[0] as never) as NonNullable<ReturnType<typeof helperShape>>;
const footDetail = (state: BuilderState) => namedPoints(state).find((point) => point.helper === state.helpers[0]?.id)?.detail;

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec) => Math.hypot(...a);
const mid = (a: Vec, b: Vec): Vec => times(add(a, b), 0.5);
const along = (a: Vec, b: Vec, t: number): Vec => add(a, times(minus(b, a), t));

/** A scalene triangular pyramid, AC = 1,5·AB, ∠BAC = 70°, its apex moved off the centroid. */
const scalene = (apexXRatio = 0.25, apexYRatio = 0.1) =>
  constructionSolidOf({
    kind: 'pyramid',
    baseType: 'triangle',
    baseSideRatio: 1.5,
    baseAngleDeg: 70,
    heightRatio: 1.2,
    apexXRatio,
    apexYRatio,
  });
/** An obtuse base, ∠BAC = 120°, so that the altitudes from B and C fall on the extensions of the opposite sides. */
const obtuse = () =>
  constructionSolidOf({
    kind: 'pyramid',
    baseType: 'triangle',
    baseSideRatio: 1,
    baseAngleDeg: 120,
    heightRatio: 1,
    apexXRatio: 0,
    apexYRatio: 0,
  });
const tetrahedron = () => constructionSolidOf({ kind: 'tetrahedron' });

const started = (solid: BuilderSolid) => startBuilder(initialBuilder(solid));
const vertex = (name: string): BuilderElement => ({ kind: 'vertex', vertex: name as never });
const segment = (p: string, q: string): BuilderElement => ({ kind: 'segment', ends: [p, q] as never });
const face = (name: string): BuilderElement => ({ kind: 'face', face: name });
const helperOf = (state: BuilderState): BuilderElement => ({ kind: 'helper', id: (state.helpers.at(-1) as { id: string }).id });
const footOf = (state: BuilderState): BuilderElement => ({ kind: 'point', id: (state.helpers.at(-1) as { id: string }).id });
const withConditions = (state: BuilderState, entries: readonly [Relation, BuilderElement][]) =>
  entries.reduce((next, [relation, element]) => addCondition(next, relation, element), state);
function withPoint(state: BuilderState, edge: [string, string], first: string, second: string) {
  const next = addPoint(state, { edge: edge as never, mode: 'ratio', first, second });
  return { state: next, point: { kind: 'point', id: (next.points.at(-1) as { id: string }).id } as BuilderElement };
}
const helper = (state: BuilderState, draft: HelperDraft) => addHelper(state, draft);

function planeOf(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution;
}
const off = (state: BuilderState, point: Vec) => {
  const { pose } = planeOf(state);
  return Math.abs(dot(pose.normal, point) - pose.offset);
};
const sameNormal = (a: Vec, b: Vec) => Math.abs(Math.abs(dot(a, b)) - 1);

describe('plane builder on a triangular pyramid: median AM and the apex S', () => {
  const solid = scalene();
  const V = solid.vertices;
  const median = helper(started(solid), { kind: 'median', face: 'ABC', vertex: 'A' });

  it('makes M at the midpoint of BC and the segment AM, and adds no condition', () => {
    const geometry = shapeOf(median);
    expect(median.conditions).toEqual([]);
    expect(median.helpers[0]).toMatchObject({ kind: 'median', face: 'ABC', vertex: 'A', foot: 'M' });
    expect(length(minus(geometry.to, mid(V.B, V.C)))).toBeLessThan(1e-12);
    expect(length(minus(geometry.from, V.A))).toBeLessThan(1e-12);
    expect(median.selected).toEqual(helperOf(median));
  });

  it('contains AM: still turning about AM; with S, the plane SAM, the same in either order', () => {
    const aboutAM = addCondition(median, 'contains', helperOf(median));
    expect(planeOf(aboutAM).orientation.kind).toBe('circle');
    expect(statusOf(aboutAM).text).toContain('обертання навколо прямої AM');
    const first = addCondition(aboutAM, 'through', vertex('S'));
    const second = withConditions(median, [
      ['through', vertex('S')],
      ['contains', helperOf(median)],
    ]);
    for (const state of [first, second]) {
      expect(statusOf(state).kind).toBe('unique');
      for (const point of [V.S, V.A, mid(V.B, V.C)]) expect(off(state, point)).toBeLessThan(1e-12);
    }
    expect(sameNormal(planeOf(first).pose.normal, planeOf(second).pose.normal)).toBeLessThan(1e-12);
    // B and C lie at equal distances on either side: SAM halves the pyramid, the parts being SABM and SAMC on equal bases.
    const { pose } = planeOf(first);
    expect(dot(pose.normal, V.B) - pose.offset).toBeCloseTo(-(dot(pose.normal, V.C) - pose.offset), 12);
  });

  it('removing S restores the turn about AM; removing AM leaves the plane free to turn about S', () => {
    const both = withConditions(median, [
      ['contains', helperOf(median)],
      ['through', vertex('S')],
    ]);
    const [contains, through] = both.conditions.map((condition) => condition.id) as [string, string];
    const withoutS = removeCondition(both, through);
    expect(planeOf(withoutS).orientation.kind).toBe('circle');
    expect(planeOf(withoutS).points).toHaveLength(2);
    const withoutAM = removeCondition(both, contains);
    expect(planeOf(withoutAM).orientation.kind).toBe('free');
    expect(statusOf(withoutAM).text).toContain('обертання навколо точки S');
    expect(off(withoutAM, V.S)).toBeLessThan(1e-12);
  });

  it('a helper used by a condition is not removed with it; unused, it goes', () => {
    const used = addCondition(median, 'contains', helperOf(median));
    expect(removeHelper(used, (median.helpers[0] as { id: string }).id).helpers).toHaveLength(1);
    expect(removeHelper(used, (median.helpers[0] as { id: string }).id).notice).toContain('Спершу видаліть умову');
    expect(removeHelper(median, (median.helpers[0] as { id: string }).id).helpers).toHaveLength(0);
  });
});

describe('triangle helpers from the actual geometry', () => {
  const solid = scalene();
  const V = solid.vertices;
  const from = (kind: 'median' | 'altitude' | 'bisector', faceName = 'ABC', at = 'A') =>
    helperGeometry(solid, { id: 'h', kind, face: faceName, vertex: at as never, foot: 'T' });

  it('median, altitude and bisector from A differ on a scalene base and keep their defining properties', () => {
    const [median, altitude, bisector] = [from('median'), from('altitude'), from('bisector')];
    expect(length(minus(median.to, mid(V.B, V.C)))).toBeLessThan(1e-12);
    // The altitude's foot is on BC's line and AT ⟂ BC.
    expect(length(cross(minus(altitude.to, V.B), minus(V.C, V.B)))).toBeLessThan(1e-12);
    expect(dot(minus(altitude.to, V.A), minus(V.C, V.B))).toBeCloseTo(0, 12);
    // BT : TC = AB : AC.
    const ratio = length(minus(bisector.to, V.B)) / length(minus(V.C, bisector.to));
    expect(ratio).toBeCloseTo(length(minus(V.B, V.A)) / length(minus(V.C, V.A)), 12);
    expect(length(minus(median.to, altitude.to))).toBeGreaterThan(0.01);
    expect(length(minus(median.to, bisector.to))).toBeGreaterThan(0.01);
    expect(length(minus(altitude.to, bisector.to))).toBeGreaterThan(0.01);
  });

  it('planes through S and each of them are three different planes, each holding its foot', () => {
    const normals = (['median', 'altitude', 'bisector'] as const).map((kind) => {
      const made = helper(started(solid), { kind, face: 'ABC', vertex: 'A' });
      const built = withConditions(made, [
        ['contains', helperOf(made)],
        ['through', vertex('S')],
      ]);
      expect(off(built, helperGeometry(solid, made.helpers[0] as never).to)).toBeLessThan(1e-12);
      expect(contactOf(solid, planeOf(built).pose).kind).toBe('cut');
      return planeOf(built).pose.normal;
    });
    expect(sameNormal(normals[0] as Vec, normals[1] as Vec)).toBeGreaterThan(1e-4);
    expect(sameNormal(normals[1] as Vec, normals[2] as Vec)).toBeGreaterThan(1e-4);
  });

  it('works on a lateral face: the median from S in SBC goes to the midpoint of BC', () => {
    const made = helper(started(solid), { kind: 'median', face: 'SBC', vertex: 'S' });
    const geometry = shapeOf(made);
    expect(length(minus(geometry.from, V.S))).toBeLessThan(1e-12);
    expect(length(minus(geometry.to, mid(V.B, V.C)))).toBeLessThan(1e-12);
    const altitude = helper(started(solid), { kind: 'altitude', face: 'SAB', vertex: 'S' });
    const foot = helperGeometry(solid, altitude.helpers[0] as never).to;
    expect(dot(minus(foot, V.S), minus(V.B, V.A))).toBeCloseTo(0, 12);
  });

  it('an altitude whose foot lies beyond its side is not clamped: it is drawn with the side extended', () => {
    const blunt = obtuse();
    const W = blunt.vertices;
    const made = helper(started(blunt), { kind: 'altitude', face: 'ABC', vertex: 'B' });
    const geometry = shapeOf(made);
    const t = dot(minus(geometry.to, W.C), minus(W.A, W.C)) / dot(minus(W.A, W.C), minus(W.A, W.C));
    expect(t).toBeGreaterThan(1);
    expect(dot(minus(geometry.to, W.B), minus(W.A, W.C))).toBeCloseTo(0, 12);
    expect(geometry.guide).toBeDefined();
    expect(footDetail(made)).toContain('на продовженні');
    expect(builderOverlay(made, initialTools()).guides).toHaveLength(1);
  });

  it('a midline parallel to BC joins the midpoints of AB and AC', () => {
    const made = helper(started(solid), { kind: 'midline', face: 'ABC', side: ['B', 'C'] });
    const geometry = shapeOf(made);
    expect(length(minus(geometry.from, mid(V.A, V.B)))).toBeLessThan(1e-12);
    expect(length(minus(geometry.to, mid(V.A, V.C)))).toBeLessThan(1e-12);
    expect(geometry.names).toEqual(['M', 'N']);
  });

  it('on the regular tetrahedron the three coincide, and say so; on a scalene base they do not', () => {
    const regular = tetrahedron();
    const made = helper(started(regular), { kind: 'median', face: 'ABC', vertex: 'A' });
    expect(coincidentKinds(regular, made.helpers[0] as never)).toEqual(['altitude', 'bisector']);
    const own = helper(started(solid), { kind: 'median', face: 'ABC', vertex: 'A' });
    expect(coincidentKinds(solid, own.helpers[0] as never)).toEqual([]);
  });

  it('the same helper twice is one; a vertex off its face is refused', () => {
    const once = helper(started(solid), { kind: 'median', face: 'ABC', vertex: 'A' });
    const twice = helper(once, { kind: 'median', face: 'ABC', vertex: 'A' });
    expect(twice.helpers).toHaveLength(1);
    expect(helper(started(solid), { kind: 'median', face: 'ABC', vertex: 'S' }).notice).toBe('Оберіть вершину трикутника ABC.');
  });
});

describe('pyramid height SH', () => {
  it('H is the apex projected onto the base plane, outside the base where the apex leans beyond it', () => {
    const solid = scalene(1.4, 0.2);
    const made = helper(started(solid), { kind: 'height' });
    const geometry = shapeOf(made);
    const V = solid.vertices;
    expect(geometry.names).toEqual(['S', 'H']);
    expect(geometry.to[2]).toBeCloseTo(0, 12);
    expect(geometry.to[0]).toBeCloseTo(V.S[0], 12);
    expect(geometry.to[1]).toBeCloseTo(V.S[1], 12);
    expect(footDetail(made)).toBe('основа висоти піраміди, поза основою');
    // A point named H, apart from any face altitude's foot.
    const both = helper(made, { kind: 'altitude', face: 'ABC', vertex: 'A' });
    expect(both.helpers.map((entry) => ('foot' in entry ? entry.foot : ''))).toEqual(['H', 'M']);
  });

  it('6: parallel to SA and BC, then through H: n ⟂ SA, n ⟂ BC, H on the plane', () => {
    const solid = scalene();
    const V = solid.vertices;
    const made = helper(started(solid), { kind: 'height' });
    const built = withConditions(made, [
      ['parallel', segment('A', 'S')],
      ['parallel', segment('B', 'C')],
      ['through', footOf(made)],
    ]);
    const { pose } = planeOf(built);
    expect(dot(pose.normal, minus(V.S, V.A))).toBeCloseTo(0, 12);
    expect(dot(pose.normal, minus(V.C, V.B))).toBeCloseTo(0, 12);
    expect(off(built, helperGeometry(solid, made.helpers[0] as never).to)).toBeLessThan(1e-12);
    expect(statusOf(built).kind).toBe('unique');
  });
});

describe('the earlier constructions of a triangular pyramid', () => {
  const solid = scalene();
  const V = solid.vertices;

  it('3: AB and M on CS at CM : MS = 1 : 2, a genuine section; M = C gives ABC, M = S gives SAB', () => {
    const { state, point } = withPoint(started(solid), ['C', 'S'], '1', '2');
    const built = withConditions(state, [
      ['contains', segment('A', 'B')],
      ['through', point],
    ]);
    for (const at of [V.A, V.B, along(V.C, V.S, 1 / 3)]) expect(off(built, at)).toBeLessThan(1e-12);
    expect(statusOf(built).kind).toBe('unique');
    const id = (state.points[0] as { id: string }).id;
    const atC = editPoint(built, id, { edge: ['C', 'S'], mode: 'ratio', first: '0', second: '1' });
    expect(statusOf(atC)).toMatchObject({ kind: 'face', valid: false });
    expect(statusOf(atC).text).toContain('гранню ABC');
    const atS = editPoint(built, id, { edge: ['C', 'S'], mode: 'ratio', first: '1', second: '0' });
    expect(statusOf(atS).text).toContain('гранню SAB');
    // Recoverable: the same point back at 1 : 2 gives the section again.
    expect(statusOf(editPoint(atS, id, { edge: ['C', 'S'], mode: 'ratio', first: '1', second: '2' })).kind).toBe('unique');
  });

  it('4: through A, P on SB and Q on SC with unequal ratios', () => {
    const p = withPoint(started(solid), ['S', 'B'], '1', '2');
    const q = withPoint(p.state, ['S', 'C'], '3', '1');
    const built = withConditions(q.state, [
      ['through', vertex('A')],
      ['through', p.point],
      ['through', q.point],
    ]);
    for (const at of [V.A, along(V.S, V.B, 1 / 3), along(V.S, V.C, 3 / 4)]) expect(off(built, at)).toBeLessThan(1e-12);
    expect(statusOf(built).kind).toBe('unique');
  });

  it('5: three points of SA, SB and SC at unequal ratios, not parallel to the base', () => {
    const a = withPoint(started(solid), ['S', 'A'], '1', '1');
    const b = withPoint(a.state, ['S', 'B'], '1', '2');
    const c = withPoint(b.state, ['S', 'C'], '2', '1');
    const built = withConditions(c.state, [
      ['through', a.point],
      ['through', b.point],
      ['through', c.point],
    ]);
    for (const at of [along(V.S, V.A, 1 / 2), along(V.S, V.B, 1 / 3), along(V.S, V.C, 2 / 3)]) {
      expect(off(built, at)).toBeLessThan(1e-12);
    }
    expect(numbersOf(solid, planeOf(built).pose).inclination).toBeGreaterThan(1);
  });

  it('7: parallel to each face halfway to its opposite vertex', () => {
    const opposite: Readonly<Record<string, string>> = { ABC: 'S', SAB: 'C', SBC: 'A', SCA: 'B' };
    const normals: Vec[] = [];
    for (const [name, apex] of Object.entries(opposite)) {
      const built = editNumber(addCondition(started(solid), 'face-parallel', face(name)), 'position', '50');
      const { pose } = planeOf(built);
      const corner = V[(solid.topology.faces[name] as string[])[0] as never] as Vec;
      const far = V[apex as never] as Vec;
      // Halfway: the support distance to the face and to the opposite vertex are equal at 50 %.
      expect(numbersOf(solid, pose).position).toBeCloseTo(50, 9);
      expect(dot(pose.normal, corner) - pose.offset).toBeCloseTo(-(dot(pose.normal, far) - pose.offset), 12);
      normals.push(pose.normal);
    }
    for (const [i, a] of normals.entries()) {
      for (const b of normals.slice(i + 1)) expect(sameNormal(a, b)).toBeGreaterThan(1e-3);
    }
  });

  it('the cube’s opposite faces are not transplanted: every pair of vertices is an edge, and there are no diagonals', () => {
    expect(segmentsOf(solid)).toHaveLength(6);
    const panel = builderPanel(started(solid), initialTools(), { picking: false, limit: undefined, direction: 0 });
    expect(new Set(panel.options.map((option) => option.group))).toEqual(new Set(['Вершини', 'Ребра', 'Грані']));
    expect(panel.catalog.map((entry) => entry.label)).toEqual([
      'Точка на ребрі',
      'Відрізок між точками',
      'Медіана',
      'Висота грані',
      'Бісектриса',
      'Середня лінія',
      'Висота піраміди',
    ]);
  });

  it('a segment with an angle to a face gives alternatives; a conflict is named, a boundary face is not a conflict', () => {
    const angled = withConditions(started(solid), [
      ['contains', segment('A', 'B')],
      ['face-angle', face('ABC')],
    ]);
    expect(planeOf(angled).alternatives).toHaveLength(2);
    const conflict = withConditions(started(solid), [
      ['face-parallel', face('ABC')],
      ['perpendicular', segment('A', 'B')],
    ]);
    expect(statusOf(conflict).kind).toBe('inconsistent');
    const onFace = withConditions(started(solid), [
      ['through', vertex('A')],
      ['through', vertex('B')],
      ['through', vertex('C')],
    ]);
    expect(statusOf(onFace).kind).toBe('face');
  });

  it('a vertical plane through a lateral median is at 90°, not beyond it by roundoff (regression)', () => {
    const blunt = obtuse();
    const made = helper(started(blunt), { kind: 'median', face: 'SBC', vertex: 'S' });
    const built = withConditions(made, [
      ['contains', helperOf(made)],
      ['through', vertex('A')],
    ]);
    expect(numbersOf(blunt, planeOf(built).pose).inclination).toBeLessThanOrEqual(90);
    expect(numbersOf(blunt, planeOf(built).pose).inclination).toBeCloseTo(90, 9);
  });

  it('perpendicular to an edge or a constructed segment', () => {
    const made = helper(started(solid), { kind: 'median', face: 'SBC', vertex: 'S' });
    const built = withConditions(made, [
      ['perpendicular', helperOf(made)],
      ['through', vertex('A')],
    ]);
    const geometry = shapeOf(made);
    const direction = minus(geometry.to, geometry.from);
    expect(sameNormal(planeOf(built).pose.normal, times(direction, 1 / length(direction)))).toBeLessThan(1e-12);
  });
});

describe('the regular tetrahedron', () => {
  it('8: parallel to SA and BC halfway between them is a square', () => {
    const solid = tetrahedron();
    const V = solid.vertices;
    const built = editNumber(
      withConditions(started(solid), [
        ['parallel', segment('A', 'S')],
        ['parallel', segment('B', 'C')],
      ]),
      'position',
      '50',
    );
    const { pose } = planeOf(built);
    expect(numbersOf(solid, pose).position).toBeCloseTo(50, 9);
    const cut = (p: Vec, q: Vec) => along(p, q, (pose.offset - dot(pose.normal, p)) / dot(pose.normal, minus(q, p)));
    const corners = [cut(V.A, V.B), cut(V.B, V.S), cut(V.S, V.C), cut(V.C, V.A)];
    const sides = corners.map((corner, index) => minus(corners[(index + 1) % 4] as Vec, corner));
    for (const side of sides) expect(length(side)).toBeCloseTo(length(sides[0] as Vec), 12);
    for (const [index, side] of sides.entries()) expect(dot(side, sides[(index + 1) % 4] as Vec)).toBeCloseTo(0, 12);
  });

  it('the same plane of a scalene pyramid is a parallelogram, not in general a square', () => {
    const solid = scalene();
    const V = solid.vertices;
    const built = withConditions(started(solid), [
      ['parallel', segment('A', 'S')],
      ['parallel', segment('B', 'C')],
    ]);
    const { pose } = planeOf(built);
    const cut = (p: Vec, q: Vec) => along(p, q, (pose.offset - dot(pose.normal, p)) / dot(pose.normal, minus(q, p)));
    const corners = [cut(V.A, V.B), cut(V.B, V.S), cut(V.S, V.C), cut(V.C, V.A)];
    const sides = corners.map((corner, index) => minus(corners[(index + 1) % 4] as Vec, corner));
    expect(Math.abs(length(sides[0] as Vec) - length(sides[1] as Vec))).toBeGreaterThan(1e-3);
  });
});

describe('changing the solid after the construction', () => {
  it('10: the median and its plane SAM follow new proportions and a moved apex', () => {
    const before = scalene();
    const made = helper(started(before), { kind: 'median', face: 'ABC', vertex: 'A' });
    const built = withConditions(made, [
      ['contains', helperOf(made)],
      ['through', vertex('S')],
    ]);
    const after = scalene(-0.6, 0.4);
    const moved = withSolid(built, after);
    const V = after.vertices;
    for (const point of [V.S, V.A, mid(V.B, V.C)]) expect(off(moved, point)).toBeLessThan(1e-12);
    expect(statusOf(moved).kind).toBe('unique');
  });

  it('conditions that the new apex makes incompatible are named, and nothing is substituted', () => {
    // Apex above A: SH is SA, so a plane holding SH, parallel to SA and through the midpoint of BC is SA and that point; with the
    // apex moved, SH and SA part, and the one plane holding SH and parallel to SA misses that point.
    const regular = constructionSolidOf({
      kind: 'pyramid',
      baseType: 'triangle',
      baseSideRatio: 1.5,
      baseAngleDeg: 70,
      heightRatio: 1.2,
      apexXRatio: 0,
      apexYRatio: 0,
    });
    const R = regular.vertices;
    const ab = length(minus(R.B, R.A));
    const centroid = times(add(add(R.A, R.B), R.C), 1 / 3);
    const aboveA = scalene((R.A[0] - centroid[0]) / ab, (R.A[1] - centroid[1]) / ab);
    const made = helper(started(aboveA), { kind: 'height' });
    expect(footDetail(made)).toBe('основа висоти піраміди, збігається з A');
    const middle = addPoint(made, { edge: ['B', 'C'], mode: 'midpoint', first: '1', second: '1' });
    const built = withConditions(middle, [
      ['contains', helperOf(made)],
      ['through', { kind: 'point', id: (middle.points[0] as { id: string }).id }],
      ['parallel', segment('A', 'S')],
    ]);
    expect(statusOf(built).kind).toBe('unique');
    const moved = withSolid(built, scalene());
    expect(statusOf(moved).kind).toBe('inconsistent');
    expect(statusOf(moved).text).toContain('Містить висоту піраміди SH');
    expect(moved.conditions).toEqual(built.conditions);
    expect(moved.pose).toEqual({ ...built.pose, offset: moved.pose.offset });
  });

  it('a free plane keeps its position in percent', () => {
    const free = started(scalene());
    const moved = withSolid(free, scalene(0.5, -0.3));
    expect(numbersOf(moved.solid, moved.pose).position).toBeCloseTo(50, 9);
  });
});

describe('textbook constructions now built directly (audit: pyramid pilot)', () => {
  const solid = scalene();
  const V = solid.vertices;

  it('Істер 11 №3.46: through AB perpendicular to SC on the regular tetrahedron, through SC’s midpoint', () => {
    const regular = tetrahedron();
    const R = regular.vertices;
    const built = withConditions(started(regular), [
      ['contains', segment('A', 'B')],
      ['perpendicular', segment('C', 'S')],
    ]);
    expect(statusOf(built).kind).toBe('unique');
    expect(off(built, mid(R.S, R.C))).toBeLessThan(1e-12);
    // On a scalene pyramid AB is not perpendicular to SC: the same two conditions conflict, and are named.
    const scaleneBuilt = withConditions(started(solid), [
      ['contains', segment('A', 'B')],
      ['perpendicular', segment('C', 'S')],
    ]);
    expect(statusOf(scaleneBuilt).kind).toBe('inconsistent');
  });

  it('Бурда 10 №678: through S, A and the incentre, which lies on the bisector from A', () => {
    const made = helper(started(solid), { kind: 'bisector', face: 'ABC', vertex: 'A' });
    const built = withConditions(made, [
      ['contains', helperOf(made)],
      ['through', vertex('S')],
    ]);
    const [a, b, c] = [length(minus(V.B, V.C)), length(minus(V.C, V.A)), length(minus(V.A, V.B))];
    const incentre = times(add(add(times(V.A, a), times(V.B, b)), times(V.C, c)), 1 / (a + b + c));
    expect(off(built, incentre)).toBeLessThan(1e-12);
  });

  it('Бевз 10 №964: through S and P on AB, parallel to BC', () => {
    const { state, point } = withPoint(started(solid), ['A', 'B'], '1', '2');
    const built = withConditions(state, [
      ['through', vertex('S')],
      ['through', point],
      ['parallel', segment('B', 'C')],
    ]);
    expect(statusOf(built).kind).toBe('unique');
    expect(off(built, along(V.A, V.B, 1 / 3))).toBeLessThan(1e-12);
    expect(dot(planeOf(built).pose.normal, minus(V.C, V.B))).toBeCloseTo(0, 12);
  });

  it('Бевз 10 №1059: perpendicular to AB at its point P', () => {
    const { state, point } = withPoint(started(solid), ['A', 'B'], '2', '3');
    const built = withConditions(state, [
      ['perpendicular', segment('A', 'B')],
      ['through', point],
    ]);
    const ab = minus(V.B, V.A);
    expect(sameNormal(planeOf(built).pose.normal, times(ab, 1 / length(ab)))).toBeLessThan(1e-12);
    expect(off(built, along(V.A, V.B, 2 / 5))).toBeLessThan(1e-12);
  });

  it('Нелін 10 №3.6: through A, P on the opposite base edge BC and Q on the lateral edge SC', () => {
    const p = withPoint(started(solid), ['B', 'C'], '1', '1');
    const q = withPoint(p.state, ['S', 'C'], '2', '1');
    const built = withConditions(q.state, [
      ['through', vertex('A')],
      ['through', p.point],
      ['through', q.point],
    ]);
    for (const at of [V.A, mid(V.B, V.C), along(V.S, V.C, 2 / 3)]) expect(off(built, at)).toBeLessThan(1e-12);
  });
});
