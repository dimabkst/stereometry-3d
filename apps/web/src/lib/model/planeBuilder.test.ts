import { boxPlane, boxSection, boxVertices } from '@stereometry-3d/engine';
import {
  constructedSectionOf,
  constructionSolidOf,
  freedomOf,
  numbersOf,
  resolve,
  type Vec,
} from '@stereometry-3d/engine/construction';
import { describe, expect, it } from 'vitest';
import {
  addCondition,
  addPoint,
  addSecond,
  type BuilderElement,
  type BuilderState,
  chooseAlternative,
  editAngle,
  editNumber,
  editPoint,
  initialBuilder,
  lockOf,
  type Relation,
  removeCondition,
  removePoint,
  rotate,
  startBuilder,
  statusOf,
  translate,
} from './planeBuilder.ts';
import { builderOverlay, initialTools } from './planeBuilderView.ts';

const V = constructionSolidOf({ kind: 'cube' }).vertices;
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vertex = (name: keyof typeof V): BuilderElement => ({ kind: 'vertex', vertex: name });
const segment = (p: keyof typeof V, q: keyof typeof V): BuilderElement => ({ kind: 'segment', ends: [p, q] });
const face = (name: string): BuilderElement => ({ kind: 'face', face: name });
const CUBE = constructionSolidOf({ kind: 'cube' });
const started = () => startBuilder(initialBuilder(CUBE));
/** The cube's section the engine cuts for a builder's state, the inclined plane's numbers among them; none while there is none. */
function builderPlane(state: BuilderState) {
  if (!state.active) return undefined;
  const cut = constructedSectionOf({ kind: 'cube' }, { longestDimensionMm: 1 }, state);
  if (!('section' in cut) || cut.section.type !== 'inclined') return undefined;
  const { inclinationDeg, directionDeg, positionPercent, secondPositionPercent } = cut.section;
  return { inclination: inclinationDeg, direction: directionDeg, position: positionPercent, second: secondPositionPercent };
}
/** The engine's own plane of the inclined plane's numbers, as the request builds it. */
const enginePlane = (_solid: unknown, numbers: { inclination: number; direction: number; position: number }) =>
  boxPlane(boxVertices({ kind: 'cube' }, { longestDimensionMm: 1 }), {
    type: 'inclined',
    inclinationDeg: numbers.inclination,
    directionDeg: numbers.direction,
    positionPercent: numbers.position,
  });
const withConditions = (entries: readonly [Relation, BuilderElement][], state: BuilderState = started()) =>
  entries.reduce((next, [relation, element]) => addCondition(next, relation, element), state);
/** A point of an edge, and the state with it; its id is the state's last point. */
function withPoint(state: BuilderState, edge: [keyof typeof V, keyof typeof V], first: string, second: string) {
  const next = addPoint(state, { edge, mode: 'ratio', first, second });
  return { state: next, point: { kind: 'point', id: (next.points.at(-1) as { id: string }).id } as BuilderElement };
}

/** The resolved plane, checked to hold every point within 1e-12 at an edge of 1. */
function planeOf(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution;
}
const on = (state: BuilderState, point: Vec) => {
  const { pose } = planeOf(state);
  return Math.abs(dot(pose.normal, point) - pose.offset);
};
const mid = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

describe('plane builder: the acceptance cases', () => {
  it('1: parallel to ABCD through P on AA₁ at AP : PA₁ = 1 : 2 is z = 1/3', () => {
    const { state, point } = withPoint(started(), ['A', 'A1'], '1', '2');
    const built = withConditions(
      [
        ['face-parallel', face('ABCD')],
        ['through', point],
      ],
      state,
    );
    const { pose } = planeOf(built);
    expect(Math.abs(pose.normal[2])).toBeCloseTo(1, 12);
    expect(pose.offset / pose.normal[2]).toBeCloseTo(1 / 3, 12);
    expect(statusOf(built).kind).toBe('unique');
    // Parallel alone: the orientation is fixed and the plane still moves along its normal.
    const parallel = withConditions([['face-parallel', face('ABCD')]]);
    expect(statusOf(parallel).kind).toBe('free');
    expect(freedomOf(constructionSolidOf({ kind: 'cube' }), planeOf(parallel))).toMatchObject({ rotations: [], translate: true });
    const moved = translate(parallel, 0.2);
    expect(planeOf(moved).pose.offset).toBeCloseTo(0.7, 12);
  });

  it('2: through A, C, A₁ the plane also holds C₁', () => {
    const built = withConditions([
      ['through', vertex('A')],
      ['through', vertex('C')],
      ['through', vertex('A1')],
    ]);
    expect(on(built, V.C1)).toBeLessThan(1e-12);
    expect(statusOf(built).kind).toBe('unique');
  });

  it('3: through AB and the midpoint of CC₁ the plane holds the midpoint of DD₁', () => {
    const point = addPoint(started(), { edge: ['C', 'C1'], mode: 'midpoint', first: '1', second: '1' });
    const built = withConditions(
      [
        ['contains', segment('A', 'B')],
        ['through', { kind: 'point', id: point.points[0]?.id as string }],
      ],
      point,
    );
    expect(on(built, mid(V.D, V.D1))).toBeLessThan(1e-12);
  });

  it('4: through AC at 45° to ABCD has two planes, each selectable, at 45°', () => {
    const built = withConditions([
      ['contains', segment('A', 'C')],
      ['face-angle', face('ABCD')],
    ]);
    const resolution = planeOf(built);
    expect(resolution.alternatives).toHaveLength(2);
    expect(statusOf(built).kind).toBe('alternatives');
    for (const index of [0, 1]) {
      const chosen = chooseAlternative(built, index);
      const { pose } = planeOf(chosen);
      expect(Math.abs(pose.normal[2])).toBeCloseTo(Math.SQRT1_2, 12);
      expect(on(chosen, V.A)).toBeLessThan(1e-12);
      expect(on(chosen, V.C)).toBeLessThan(1e-12);
      expect(planeOf(chosen).chosen).toBe(index);
      // Each one cuts the cube: B₁'s or D₁'s side.
      expect(planeOf(chosen).contact.kind).toBe('cut');
    }
    const [first, second] = resolution.alternatives.map(({ pose }) => pose.normal);
    expect(Math.abs(dot(first as Vec, second as Vec))).toBeLessThan(1 - 1e-6);
  });

  it('5: M ∈ AB (1 : 2), N ∈ AD (1 : 3), P ∈ AA₁ (2 : 1) give 6x + 8y + 3z = 2 from A along AB, AD, AA₁', () => {
    let state = started();
    const points: BuilderElement[] = [];
    for (const [edge, a, b] of [
      [['A', 'B'], '1', '2'],
      [['A', 'D'], '1', '3'],
      [['A', 'A1'], '2', '1'],
    ] as const) {
      const next = withPoint(state, [...edge], a, b);
      state = next.state;
      points.push(next.point);
    }
    expect(state.points.map((point) => point.name)).toEqual(['M', 'N', 'P']);
    const built = withConditions(
      points.map((point) => ['through', point] as [Relation, BuilderElement]),
      state,
    );
    const { pose } = planeOf(built);
    // In the app's coordinates x = X + ½, y = Y + ½, z = Z: 6X + 8Y + 3Z = −5.
    const expected = [6, 8, 3].map((value) => value / Math.sqrt(109));
    const sign = Math.sign(pose.normal[2]);
    for (const [index, value] of pose.normal.entries()) expect(value * sign).toBeCloseTo(expected[index] as number, 12);
    expect(pose.offset * sign).toBeCloseTo(-5 / Math.sqrt(109), 12);
    // The numbers the request gets, made back into a plane by the engine, are the same plane.
    const plane = enginePlane(constructionSolidOf({ kind: 'cube' }), numbersOf(constructionSolidOf({ kind: 'cube' }), pose));
    const m: Vec = [-0.5 + 1 / 3, -0.5, 0];
    const n: Vec = [-0.5, -0.5 + 1 / 4, 0];
    const p: Vec = [-0.5, -0.5, 2 / 3];
    for (const point of [m, n, p]) expect(Math.abs(dot(plane.normal as Vec, point) - plane.offset)).toBeLessThan(1e-12);
  });

  it('6: perpendicular to AC₁ through the centre cuts a regular hexagon', () => {
    // The centre is no point of an edge: the plane perpendicular to AC₁ is moved there by its position, 50 %.
    const built = withConditions([['perpendicular', segment('A', 'C1')]]);
    const parallel = planeOf(built);
    expect(statusOf(built).kind).toBe('free');
    expect(lockOf(built, 'inclination')).toBeDefined();
    expect(lockOf(built, 'position')).toBeUndefined();
    const moved = editNumber(built, 'position', '50');
    const plane = builderPlane(moved);
    expect(plane).toBeDefined();
    const { contour } = boxSection({ kind: 'cube' } as never, { longestDimensionMm: 1 }, {
      box: {
        type: 'inclined',
        inclinationDeg: plane?.inclination,
        directionDeg: plane?.direction,
        positionPercent: plane?.position,
      },
    } as never);
    expect(contour).toHaveLength(6);
    const sides = contour.map((corner, index) => {
      const next = contour[(index + 1) % contour.length] as Vec;
      return Math.hypot(next[0] - corner[0], next[1] - corner[1], next[2] - corner[2]);
    });
    for (const side of sides) expect(side).toBeCloseTo(Math.SQRT1_2, 9);
    expect(Math.abs(Math.abs(parallel.pose.normal[0]) - 1 / Math.sqrt(3))).toBeLessThan(1e-12);
  });

  it('7: containing AC and parallel to AA₁ holds A₁ and C₁; parallel to AA₁ alone does not hold AA₁', () => {
    const built = withConditions([
      ['contains', segment('A', 'C')],
      ['parallel', segment('A', 'A1')],
    ]);
    expect(on(built, V.A1)).toBeLessThan(1e-12);
    expect(on(built, V.C1)).toBeLessThan(1e-12);
    const parallel = withConditions([['parallel', segment('A', 'A1')]]);
    // Vertical, from the centre: A and A₁ off it unless it is moved there.
    expect(Math.abs(planeOf(parallel).pose.normal[2])).toBeLessThan(1e-12);
    expect(statusOf(parallel).kind).toBe('free');
    expect(on(parallel, V.A)).toBeGreaterThan(0.1);
  });
});

describe('plane builder: conditions', () => {
  it('gives the same plane whatever the order the conditions are added in', () => {
    const entries: [Relation, BuilderElement][] = [
      ['through', vertex('B')],
      ['contains', segment('A', 'D1')],
      ['through', vertex('C1')],
    ];
    const forward = planeOf(withConditions(entries)).pose;
    const backward = planeOf(withConditions([...entries].reverse())).pose;
    const sign = Math.sign(dot(forward.normal, backward.normal));
    for (const [index, value] of forward.normal.entries()) {
      expect(value).toBeCloseTo(sign * (backward.normal[index] as number), 12);
    }
    expect(forward.offset).toBeCloseTo(sign * backward.offset, 12);
  });

  it('accepts redundant conditions and does not count collinear points as independent', () => {
    const redundant = withConditions([
      ['contains', segment('A', 'B')],
      ['through', vertex('A')],
      ['through', vertex('B')],
    ]);
    expect(statusOf(redundant).kind).toBe('free');
    expect(freedomOf(constructionSolidOf({ kind: 'cube' }), planeOf(redundant)).rotations).toHaveLength(1);
    // A, B and the midpoint of AB are collinear: still a rotation about AB.
    const point = addPoint(started(), { edge: ['A', 'B'], mode: 'midpoint', first: '1', second: '1' });
    const collinear = withConditions(
      [
        ['through', vertex('A')],
        ['through', vertex('B')],
        ['through', { kind: 'point', id: point.points[0]?.id as string }],
      ],
      point,
    );
    expect(statusOf(collinear).text).toContain('обертання навколо прямої');
    expect(addCondition(redundant, 'through', vertex('A')).notice).toBe('Таку умову вже додано.');
  });

  it('tells a plane on a face from one not yet fixed and from conflicting conditions (A, B, C; A, C and ∥ ABCD)', () => {
    const face = withConditions([
      ['through', vertex('A')],
      ['through', vertex('B')],
      ['through', vertex('C')],
    ]);
    expect(statusOf(face)).toMatchObject({ kind: 'face', valid: false });
    expect(statusOf(face).text).toContain('збігається з гранню ABCD');
    // Compatible, not conflicting: the plane of ABCD.
    const parallel = withConditions([
      ['through', vertex('A')],
      ['through', vertex('C')],
      ['face-parallel', { kind: 'face', face: 'ABCD' }],
    ]);
    expect(statusOf(parallel).kind).toBe('face');
    expect(builderPlane(parallel)).toBeUndefined();
  });

  it('names conflicting conditions, keeps the last valid plane, and recovers when one is removed', () => {
    const valid = withConditions([
      ['face-parallel', face('ABCD')],
      ['through', vertex('A1')],
    ]);
    expect(statusOf(valid).kind).toBe('face');
    const cutting = withConditions([['face-parallel', face('ABCD')]]);
    const conflicting = addCondition(cutting, 'perpendicular', segment('A', 'B'));
    const resolution = resolve(conflicting);
    expect(resolution.status).toBe('inconsistent');
    expect(statusOf(conflicting).text).toContain('«Паралельна грані ABCD»');
    expect(statusOf(conflicting).text).toContain('«Перпендикулярна до прямої AB»');
    expect(conflicting.pose).toEqual(cutting.pose);
    expect(builderPlane(conflicting)).toBeUndefined();
    const recovered = removeCondition(conflicting, conflicting.conditions[0]?.id as string);
    expect(statusOf(recovered).kind).toBe('free');
    expect(Math.abs(planeOf(recovered).pose.normal[0])).toBeCloseTo(1, 12);
  });

  it('edits an angle in place, refuses an invalid one as a draft, and keeps the branch nearest the current plane', () => {
    const built = withConditions([
      ['contains', segment('A', 'C')],
      ['face-angle', face('ABCD')],
    ]);
    const second = chooseAlternative(built, 1);
    const id = second.conditions[1]?.id as string;
    const invalid = editAngle(second, id, '120');
    expect(resolve(invalid).status).toBe('input');
    expect(statusOf(invalid).text).toContain('від 0° до 90°');
    expect(invalid.pose).toEqual(second.pose);
    const edited = editAngle(invalid, id, '60');
    const resolution = planeOf(edited);
    expect(Math.abs(resolution.pose.normal[2])).toBeCloseTo(0.5, 12);
    expect(resolution.chosen).toBe(1);
    // An angle at 90° leaves one plane, the diagonal section; at 0°, ABCD's own plane holds a face.
    expect(planeOf(editAngle(edited, id, '90')).alternatives).toHaveLength(1);
    expect(statusOf(editAngle(edited, id, '0')).kind).toBe('face');
  });

  it('lets only one angle alternative cut the cube where the other misses it', () => {
    // Through edge AB at 30° to ABCD: the plane leaning outside the cube only touches it along AB.
    const built = withConditions([
      ['contains', segment('A', 'B')],
      ['face-angle', face('ABCD')],
    ]);
    const edited = editAngle(built, built.conditions[1]?.id as string, '30');
    const resolution = planeOf(edited);
    expect(resolution.alternatives.map(({ contact }) => contact.kind).sort()).toEqual(['cut', 'touching']);
    const cutting = resolution.alternatives.findIndex(({ contact }) => contact.kind === 'cut');
    expect(planeOf(chooseAlternative(edited, cutting)).contact.kind).toBe('cut');
  });

  it('keeps a point by its edge and ratio: an edited ratio moves every condition through it, a used point is not removed', () => {
    const { state, point } = withPoint(started(), ['B', 'B1'], '1', '1');
    const built = withConditions(
      [
        ['contains', segment('A', 'D')],
        ['through', point],
      ],
      state,
    );
    const id = (point as { id: string }).id;
    const edited = editPoint(built, id, { edge: ['B', 'B1'], mode: 'ratio', first: '1', second: '3' });
    expect(on(edited, [0.5, -0.5, 0.25])).toBeLessThan(1e-12);
    // Reversed edge B₁B at 1 : 3 is the point at 3/4 of BB₁.
    const reversed = editPoint(built, id, { edge: ['B1', 'B'], mode: 'ratio', first: '1', second: '3' });
    expect(on(reversed, [0.5, -0.5, 0.75])).toBeLessThan(1e-12);
    expect(removePoint(built, id).points).toHaveLength(1);
    expect(removePoint(built, id).notice).toContain('Спершу видаліть умову');
    const invalid = editPoint(built, id, { edge: ['B', 'B1'], mode: 'ratio', first: '0', second: '0' });
    expect(statusOf(invalid).kind).toBe('input');
  });
});

describe('plane builder: moving the plane', () => {
  it('turns about a point it passes through, keeping it, and about a line it contains', () => {
    const point = withConditions([['through', vertex('C')]]);
    // Horizontal through C would be ABCD's plane: the plane starts where it cuts the cube instead.
    expect(statusOf(point).kind).toBe('free');
    const before = planeOf(point).pose.normal;
    const turned = rotate(point, 'tilt', 0.3);
    expect(on(turned, V.C)).toBeLessThan(1e-12);
    expect(Math.acos(dot(planeOf(turned).pose.normal, before))).toBeCloseTo(0.3, 9);
    const line = withConditions([['contains', segment('B', 'D')]]);
    const rotated = rotate(line, 'axis', 0.4);
    expect(on(rotated, V.B)).toBeLessThan(1e-12);
    expect(on(rotated, V.D)).toBeLessThan(1e-12);
    // No rotation is left once three points fix the plane; no translation while a point is held.
    expect(
      rotate(
        withConditions([
          ['contains', segment('B', 'D')],
          ['through', vertex('A1')],
        ]),
        'axis',
        0.4,
      ).pose,
    ).toEqual(
      withConditions([
        ['contains', segment('B', 'D')],
        ['through', vertex('A1')],
      ]).pose,
    );
    expect(translate(point, 0.2).pose).toEqual(point.pose);
  });

  it('sets the inclination and direction within the conditions, and refuses values no such plane has', () => {
    const line = withConditions([['contains', segment('A', 'C')]]);
    const inclined = editNumber(line, 'inclination', '30');
    expect(numbersOf(constructionSolidOf({ kind: 'cube' }), planeOf(inclined).pose).inclination).toBeCloseTo(30, 9);
    expect(on(inclined, V.A)).toBeLessThan(1e-12);
    // Through AC a plane rises at 135° or 315°; at any other direction only the horizontal one holds AC: ABCD's own plane.
    expect(
      numbersOf(constructionSolidOf({ kind: 'cube' }), planeOf(editNumber(inclined, 'direction', '315')).pose),
    ).toMatchObject({
      inclination: expect.closeTo(30, 9),
      direction: expect.closeTo(315, 9),
    });
    expect(statusOf(editNumber(inclined, 'direction', '0')).kind).toBe('face');
    // A plane containing the vertical AA₁ is vertical: no other inclination, the text kept with its error.
    const vertical = withConditions([['contains', segment('A', 'A1')]]);
    const refused = editNumber(vertical, 'inclination', '30');
    expect(refused.errors.inclination).toBeDefined();
    expect(refused.drafts.inclination).toBe('30');
    expect(refused.pose).toEqual(vertical.pose);
    const free = editNumber(editNumber(started(), 'inclination', '20'), 'direction', '120');
    expect(numbersOf(constructionSolidOf({ kind: 'cube' }), free.pose)).toMatchObject({
      inclination: expect.closeTo(20, 9),
      direction: expect.closeTo(120, 9),
    });
    expect(editNumber(started(), 'inclination', '95').errors.inclination).toBeDefined();
    expect(editNumber(started(), 'position', 'abc').errors.position).toBeDefined();
  });

  it('converts to the inclined plane exactly, its second plane parallel at its own position', () => {
    const built = addSecond(
      withConditions([
        ['through', vertex('B')],
        ['through', vertex('D')],
        ['through', vertex('A1')],
      ]),
    );
    const plane = builderPlane(built);
    expect(plane?.second).toBeDefined();
    const engine = enginePlane(constructionSolidOf({ kind: 'cube' }), plane as never);
    for (const at of [V.B, V.D, V.A1]) expect(Math.abs(dot(engine.normal as Vec, at) - engine.offset)).toBeLessThan(1e-12);
    expect(builderPlane(initialBuilder(CUBE))).toBeUndefined();
  });
});

describe('the initial free plane', () => {
  const knobs = (state: BuilderState) =>
    Object.fromEntries(builderOverlay(state, initialTools()).handles.map((handle) => [handle.id, handle.at]));

  it('offers both rotations at once, their knobs apart, without becoming parallel to the base', () => {
    const state = started();
    expect(state.conditions).toEqual([]);
    const handles = knobs(state);
    expect(Object.keys(handles).sort()).toEqual(['move', 'tilt', 'turn']);
    // A horizontal plane has no line to tilt about nor a direction to turn: it tilts about X and about Y, both from here.
    const [tilt, turn] = [handles.tilt as Vec, handles.turn as Vec];
    expect(Math.hypot(tilt[0] - turn[0], tilt[1] - turn[1], tilt[2] - turn[2])).toBeGreaterThan(0.5);
    for (const id of ['tilt', 'turn'] as const) {
      const turned = planeOf(rotate(state, id, 0.2)).pose.normal;
      expect(turned[2]).toBeCloseTo(Math.cos(0.2), 12);
    }
    // The tilts are about different axes, and the plane itself is untouched by the frame.
    expect(planeOf(rotate(state, 'tilt', 0.2)).pose.normal).not.toEqual(planeOf(rotate(state, 'turn', 0.2)).pose.normal);
    expect(planeOf(state).pose).toEqual({ normal: [0, 0, 1], offset: 0.5 });
  });

  it('loses its rotations to a parallel condition, keeps the one about a line it contains, and gets them back', () => {
    const parallel = addCondition(started(), 'face-parallel', face('ABCD'));
    expect(Object.keys(knobs(parallel))).toEqual(['move']);
    const line = addCondition(started(), 'contains', segment('A', 'B'));
    expect(Object.keys(knobs(line))).toEqual(['axis']);
    const id = (parallel.conditions[0] as { id: string }).id;
    expect(Object.keys(knobs(removeCondition(parallel, id))).sort()).toEqual(['move', 'tilt', 'turn']);
  });
});
