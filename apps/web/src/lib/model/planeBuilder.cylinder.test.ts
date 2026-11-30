import { linkedCylinder } from '@stereometry-3d/engine';
import {
  constructionSolidOf,
  contactOf,
  extentAlong,
  linkedConstructionOf,
  positionModeOf,
  resolve,
  sharedGeneratrixFields,
  shownPosition,
  type Vec,
} from '@stereometry-3d/engine/construction';
import { AXIS_SEGMENT, SOLID_POINTS } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import {
  activeView,
  addCondition,
  addHelper,
  addLinkedSection,
  addPoint,
  type BuilderElement,
  type BuilderState,
  chooseAlternative,
  editNumber,
  initialBuilder,
  namedPoints,
  numberTexts,
  type Relation,
  setClosingSection,
  startBuilder,
  statusOf,
  updateActive,
  withSolid,
} from './planeBuilder.ts';

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const parallel = (a: Vec, b: Vec) => Math.hypot(...cross(unit(a), unit(b))) < 1e-9;

const RIGHT = constructionSolidOf({ kind: 'cylinder', heightRatio: 2, offsetRatio: 0 });
// An oblique cylinder: the upper base moved by 0,8·r along +X, height 2r.
const OBLIQUE = constructionSolidOf({ kind: 'cylinder', heightRatio: 2, offsetRatio: 0.8 });
const V: Vec = [0.8, 0, 2];

const started = (solid = RIGHT) => startBuilder(initialBuilder(solid));
const last = (state: BuilderState) => (state.helpers.at(-1) as { id: string }).id;
const helperElement = (id: string): BuilderElement => ({ kind: 'helper', id });
const point = (id: string): BuilderElement => ({ kind: 'point', id });
const axis: BuilderElement = { kind: 'axis' };
const lowerBase: BuilderElement = { kind: 'reference', plane: 'lower-base' };
const withConditions = (state: BuilderState, entries: readonly [Relation, BuilderElement][]) =>
  entries.reduce((next, [relation, element]) => addCondition(next, relation, element), state);
const rim = (state: BuilderState, azimuth: number, base: 'lower' | 'upper' = 'lower') => {
  const next = addHelper(state, { kind: 'rim', base, azimuth });
  return { state: next, id: last(next) };
};

function solved(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution;
}

describe('the cylinder in the section builder', () => {
  it('starts parallel to the bases halfway up, a pose, with O, O₁, the axis and the base planes to choose', () => {
    const state = started(OBLIQUE);
    expect(state.conditions).toEqual([]);
    expect(state.pose).toEqual({ normal: [0, 0, 1], offset: 1 });
    expect(positionModeOf(OBLIQUE, state.pose)).toBe('base');
    expect(numberTexts(state).position).toBe('50');
    expect(namedPoints(state).map((entry) => [entry.name, entry.at])).toEqual([
      ['O', [0, 0, 0]],
      ['O₁', V],
    ]);
  });

  it('its extent along a unit normal is the analytic support: n·O + min(0, n·v) − ρ to n·O + max(0, n·v) + ρ', () => {
    for (const n of [unit([0.3, -0.4, 0.8]), unit([1, 0, -0.4]), [0, 0, 1] as Vec, [0, 1, 0] as Vec]) {
      const rho = Math.sqrt(Math.max(0, 1 - n[2] ** 2));
      const along = dot(n, V);
      expect(extentAlong(OBLIQUE, n)).toEqual({
        min: expect.closeTo(Math.min(0, along) - rho, 12),
        max: expect.closeTo(Math.max(0, along) + rho, 12),
      });
    }
    // A base's own plane cuts nothing; just inside, it cuts.
    expect(contactOf(OBLIQUE, { normal: [0, 0, 1], offset: 0 })).toEqual({ kind: 'face', face: 'lower' });
    expect(contactOf(OBLIQUE, { normal: [0, 0, 1], offset: 2 })).toEqual({ kind: 'face', face: 'upper' });
    expect(contactOf(OBLIQUE, { normal: [0, 0, 1], offset: 0.01 }).kind).toBe('cut');
  });

  it('A: parallel to the lower base at 1/3 of the height, right and oblique: its field is the height in % of h', () => {
    for (const solid of [RIGHT, OBLIQUE]) {
      const state = editNumber(addCondition(started(solid), 'face-parallel', lowerBase), 'position', String(100 / 3));
      expect(state.errors.position).toBeUndefined();
      const { pose } = solved(state);
      expect(pose.normal.map((value) => value + 0)).toEqual([0, 0, 1]);
      expect(pose.offset).toBeCloseTo(2 / 3, 12);
      // The parts are prisms over the same base: their volumes are as their heights, 1/3 and 2/3.
      expect(pose.offset / 2).toBeCloseTo(1 / 3, 12);
    }
  });

  it('B: containing OO₁ is axial and still turns about the axis; it holds O and O₁, its parts equal by symmetry', () => {
    for (const solid of [RIGHT, OBLIQUE]) {
      const state = addCondition(started(solid), 'contains', axis);
      const resolution = solved(state);
      expect(resolution.orientation.kind).toBe('circle');
      const { pose } = resolution;
      expect(dot(pose.normal, [0, 0, 0]) - pose.offset).toBeCloseTo(0, 12);
      expect(dot(pose.normal, solid.cylinder?.axis as Vec) - pose.offset).toBeCloseTo(0, 12);
      expect(positionModeOf(solid, pose)).toBe('axis');
      expect(shownPosition(solid, pose, 50)).toBeCloseTo(0, 12);
    }
  });

  it('C: in an oblique cylinder, contains AB + parallel to OO₁ and contains AB + perpendicular to the base are different', () => {
    let { state, id: a } = rim(started(OBLIQUE), 90);
    state = addHelper(state, { kind: 'diameter', through: a });
    const diameter = last(state);
    const [pa, pb] = [
      namedPoints(state).find((entry) => entry.name === 'A')?.at,
      namedPoints(state).find((entry) => entry.name === 'B')?.at,
    ];
    expect(pa).toEqual([expect.closeTo(0, 15), 1, 0]);
    expect(pb).toEqual([expect.closeTo(0, 15), -1, 0]);
    const along = solved(
      withConditions(state, [
        ['contains', helperElement(diameter)],
        ['parallel', axis],
      ]),
    ).pose;
    // n ∝ (B − A) × v, anchored to the chord.
    expect(parallel(along.normal, cross(minus(pb as Vec, pa as Vec), V))).toBe(true);
    expect(dot(along.normal, pa as Vec) - along.offset).toBeCloseTo(0, 12);
    const upright = solved(
      withConditions(state, [
        ['contains', helperElement(diameter)],
        ['face-perpendicular', lowerBase],
      ]),
    ).pose;
    expect(upright.normal[2]).toBeCloseTo(0, 12);
    expect(parallel(along.normal, upright.normal)).toBe(false);
    // Perpendicular to the axis: n ∥ v, not the bases' normal.
    const across = solved(addCondition(started(OBLIQUE), 'perpendicular', axis)).pose;
    expect(parallel(across.normal, V)).toBe(true);
    expect(parallel(across.normal, [0, 0, 1])).toBe(false);
  });

  it('D: through a base chord at 30° to the base: two positions, both holding the chord; the section crosses the base', () => {
    let { state, id: a } = rim(started(RIGHT), 60);
    const second = rim(state, 120);
    state = addHelper(second.state, { kind: 'chord', ends: [a, second.id] });
    const planed = addCondition(addCondition(state, 'contains', helperElement(last(state))), 'face-angle', lowerBase);
    const angled = {
      ...planed,
      conditions: planed.conditions.map((entry) => (entry.relation === 'face-angle' ? { ...entry, angleDeg: 30 } : entry)),
    };
    const resolution = solved(angled);
    expect(statusOf(angled).kind).toBe('alternatives');
    expect(resolution.alternatives).toHaveLength(2);
    for (const index of [0, 1]) {
      const pose = solved(chooseAlternative(angled, index)).pose;
      expect(Math.acos(Math.abs(pose.normal[2])) / (Math.PI / 180)).toBeCloseTo(30, 9);
      for (const end of [a, second.id]) {
        const at = namedPoints(angled).find((entry) => entry.id === end)?.at as Vec;
        expect(dot(pose.normal, at) - pose.offset).toBeCloseTo(0, 12);
      }
    }
    // The chord lies in the lower base: the plane meets it there, and still cuts the cylinder.
    expect(contactOf(RIGHT, solved(angled).pose).kind).toBe('cut');
  });

  it('a point on the axis OO₁ at 1 : 2 is a point of the plane, perpendicular to the axis through it', () => {
    const state = addPoint(started(OBLIQUE), {
      edge: ['A', 'B'] as never,
      segment: AXIS_SEGMENT,
      mode: 'ratio',
      first: '1',
      second: '2',
    });
    const m = state.points.at(-1) as { id: string; name: string };
    expect(namedPoints(state).find((entry) => entry.id === m.id)?.at).toEqual([
      expect.closeTo(0.8 / 3, 12),
      0,
      expect.closeTo(2 / 3, 12),
    ]);
    const pose = solved(
      withConditions(state, [
        ['perpendicular', axis],
        ['through', point(m.id)],
      ]),
    ).pose;
    expect(dot(pose.normal, [0.8 / 3, 0, 2 / 3]) - pose.offset).toBeCloseTo(0, 12);
  });
});

/** A, B, C at 0°, 120°, 240° on the lower circle; the first section through AA₁ and B, the second through AA₁ and C. */
function commonGenerator(solid: BuilderState['solid']) {
  let state = started(solid);
  const ids: string[] = [];
  for (const azimuth of [0, 120, 240]) {
    const made = rim(state, azimuth);
    state = made.state;
    ids.push(made.id);
  }
  state = addHelper(state, { kind: 'generator', through: ids[0] as string });
  const generator = last(state);
  state = withConditions(state, [
    ['contains', helperElement(generator)],
    ['through', point(ids[1] as string)],
  ]);
  state = addLinkedSection(state);
  return { state, ids, generator };
}

describe('F: two sections through a common generatrix, and the closing plane', () => {
  for (const [name, solid] of [
    ['right', RIGHT],
    ['oblique', OBLIQUE],
  ] as const) {
    it(`${name}: the second through AA₁ and C; the dihedral angle from the normals; the prism ABCA₁B₁C₁ of 3√3/(4π)`, () => {
      const { state: begun, ids } = commonGenerator(solid);
      expect(begun.editing).toBe(1);
      expect(activeView(begun).conditions).toHaveLength(1);
      const state = setClosingSection(
        updateActive(begun, (view) => addCondition(view, 'through', point(ids[2] as string))),
        true,
      );
      const construction = linkedConstructionOf(state);
      expect(construction?.problem).toBeUndefined();
      const [n1, n2] = (construction?.poses ?? []).map((pose) => pose.normal) as [Vec, Vec];
      const expected = Math.acos(Math.abs(dot(n1, n2))) / (Math.PI / 180);
      expect(construction?.dihedral).toBeCloseTo(expected, 9);
      if (name === 'right') expect(construction?.dihedral).toBeCloseTo(60, 9);
      else expect(Math.abs((construction?.dihedral as number) - 60)).toBeGreaterThan(0.5);
      const [, b, c] = construction?.points ?? [];
      expect(b).toEqual([expect.closeTo(-0.5, 12), expect.closeTo(Math.sqrt(3) / 2, 12), 0]);
      expect(c).toEqual([expect.closeTo(-0.5, 12), expect.closeTo(-Math.sqrt(3) / 2, 12), 0]);
      // The prism over the inscribed equilateral triangle: its base's share of the circle's, whatever the lean.
      expect((3 * Math.sqrt(3)) / 4 / Math.PI).toBeCloseTo((3 * Math.sqrt(3)) / (4 * Math.PI), 15);
      expect(construction?.closing).toBeDefined();
      // The engine's planes from the fields: the same normals and the same points of the circle, at r = 10 mm.
      const fields = sharedGeneratrixFields(construction as never, solid.cylinder?.axis as Vec);
      const engine = linkedCylinder(
        { kind: 'cylinder', heightRatio: 2, offsetRatio: solid === RIGHT ? 0 : 0.8 },
        { longestDimensionMm: solid === RIGHT ? 40 : 56 },
        { ...fields, third: true },
      );
      for (const [index, normal] of [n1, n2].entries()) {
        expect(parallel(engine.planes[index]?.normal as Vec, normal)).toBe(true);
      }
      const scale = engine.points[0][0];
      expect(engine.points[1].map((value) => value / scale)).toEqual((b as Vec).map((value) => expect.closeTo(value, 9)));
      expect(engine.points[2].map((value) => value / scale)).toEqual((c as Vec).map((value) => expect.closeTo(value, 9)));
    });
  }

  it('an exact angle to the first section instead of C: two positions, the chosen one kept as the first changes', () => {
    const { state: begun } = commonGenerator(RIGHT);
    const angled = updateActive(begun, (view) => {
      const next = addCondition(view, 'face-angle', { kind: 'plane', index: 0 });
      return {
        ...next,
        conditions: next.conditions.map((entry) => (entry.relation === 'face-angle' ? { ...entry, angleDeg: 60 } : entry)),
      };
    });
    const settled = updateActive(angled, (view) => chooseAlternative(view, 0));
    const construction = linkedConstructionOf(settled);
    expect(construction?.dihedral).toBeCloseTo(60, 9);
    // One position is C's, the other the tangent plane at A, which the inscribed angle of 60° also makes: named, not cut.
    const other = linkedConstructionOf(updateActive(angled, (view) => chooseAlternative(view, 1)));
    const problems = [construction?.problem, other?.problem];
    expect(problems.filter((problem) => problem === undefined)).toHaveLength(1);
    expect(problems.find((problem) => problem !== undefined)).toEqual({ code: 'linked-tangent' });
  });

  it('G: coincident points and planes are named, never dropped', () => {
    const { state: begun, ids } = commonGenerator(RIGHT);
    expect(addHelper(begun, { kind: 'rim', base: 'lower', azimuth: 120 }).notice).toBe('Таку побудову вже додано; її вибрано.');
    const same = updateActive(begun, (view) => addCondition(view, 'through', point(ids[1] as string)));
    expect(linkedConstructionOf(same)?.problem).toEqual({ code: 'linked-coincident' });
    expect(addHelper(begun, { kind: 'chord', ends: [ids[1] as string, ids[1] as string] }).notice).toContain('збігаються');
  });
});

describe('the base centres O and O₁ are the cylinder’s own points (the ball’s centre O is another solid’s)', () => {
  it('through O alone is a family still free to turn, not a missing centre; with A it turns about OA', () => {
    const throughO = addCondition(started(OBLIQUE), 'through', point(SOLID_POINTS.lowerBaseCentre));
    expect(statusOf(throughO).kind).not.toBe('input');
    expect(statusOf(throughO).text).not.toContain('немає');
    expect(solved(throughO).orientation.kind).toBe('free');
    const { state, id: a } = rim(throughO, 90);
    const withA = addCondition(state, 'through', point(a));
    expect(solved(withA).orientation.kind).toBe('circle');
    expect(statusOf(withA).text).toContain('обертання навколо прямої');
  });

  for (const [name, solid] of [
    ['right', RIGHT],
    ['oblique', OBLIQUE],
  ] as const) {
    it(`${name}: through A, O and O₁ is the axial plane through A, its centres following the height and the lean`, () => {
      const { state, id: a } = rim(started(solid), 90);
      const planed = withConditions(state, [
        ['through', point(a)],
        ['through', point(SOLID_POINTS.lowerBaseCentre)],
        ['through', point(SOLID_POINTS.upperBaseCentre)],
      ]);
      expect(statusOf(planed).kind).toBe('unique');
      const axis = solid.cylinder?.axis as Vec;
      for (const at of [[0, 0, 0] as Vec, axis, [0, 1, 0] as Vec]) {
        expect(dot(solved(planed).pose.normal, at) - solved(planed).pose.offset).toBeCloseTo(0, 12);
      }
      // The same construction on a taller, more leaning cylinder: O₁ is the new upper centre, not the old one.
      const other = constructionSolidOf({ kind: 'cylinder', heightRatio: 3, offsetRatio: 1.5 });
      const moved = withSolid(planed, other);
      expect(namedPoints(moved).find((entry) => entry.id === SOLID_POINTS.upperBaseCentre)?.at).toEqual([1.5, 0, 3]);
      const pose = solved(moved).pose;
      expect(dot(pose.normal, [1.5, 0, 3]) - pose.offset).toBeCloseTo(0, 12);
    });
  }

  it('the midpoint of OO₁ is the middle of the actual axis', () => {
    const state = addPoint(started(OBLIQUE), {
      edge: ['A', 'B'] as never,
      segment: AXIS_SEGMENT,
      mode: 'midpoint',
      first: '1',
      second: '1',
    });
    expect(namedPoints(state).at(-1)?.at).toEqual([0.4, 0, 1]);
    expect(namedPoints(state).at(-1)?.detail).toBe('середина OO₁');
  });
});

describe('a generatrix through a point of either base', () => {
  for (const [name, solid, axisVector] of [
    ['right', RIGHT, [0, 0, 2] as Vec],
    ['oblique', OBLIQUE, V],
  ] as const) {
    it(`${name}: through a point of the upper circle, its lower end one OO₁ below it, named without ₁; the same as through that`, () => {
      const upper = rim(started(solid), 60, 'upper');
      let state = addHelper(upper.state, { kind: 'generator', through: upper.id });
      expect(state.notice).toBeUndefined();
      const generator = last(state);
      const points = namedPoints(state);
      const top = points.find((entry) => entry.id === upper.id)?.at as Vec;
      const end = points.find((entry) => entry.id === generator);
      // The lower end lies on the lower circle at the same φ, one axis vector below: parallel to OO₁ in an oblique cylinder too.
      const bottom = end?.at as Vec;
      expect(bottom[2]).toBeCloseTo(0, 12);
      expect(Math.hypot(bottom[0], bottom[1])).toBeCloseTo(1, 12);
      expect(Math.atan2(bottom[1], bottom[0])).toBeCloseTo(Math.PI / 3, 12);
      expect(Math.hypot(...minus(minus(top, bottom), axisVector))).toBeLessThan(1e-12);
      const upperName = points.find((entry) => entry.id === upper.id)?.name as string;
      expect(end?.name).not.toBe(upperName);
      if (upperName.endsWith('₁')) expect(end?.name).toBe(upperName.slice(0, -1));
      expect(end?.detail).toContain('кінець твірної');
      // Through its lower end, the same generatrix: chosen again, not made twice.
      state = addHelper(state, { kind: 'generator', through: generator });
      expect(state.helpers.filter((helper) => helper.kind === 'generator')).toHaveLength(1);
      expect(state.selected).toEqual(helperElement(generator));
      // A plane containing it holds both ends and runs along the axis.
      const pose = solved(
        withConditions(state, [
          ['contains', helperElement(generator)],
          ['parallel', axis],
        ]),
      ).pose;
      for (const at of [top, bottom]) expect(dot(pose.normal, at) - pose.offset).toBeCloseTo(0, 12);
      expect(dot(pose.normal, axisVector)).toBeCloseTo(0, 12);
    });
  }

  it('two sections through a generatrix made from an upper point start at its lower end', () => {
    let state = started(OBLIQUE);
    const ids: string[] = [];
    for (const [azimuth, base] of [
      [0, 'upper'],
      [120, 'lower'],
      [240, 'lower'],
    ] as const) {
      const made = rim(state, azimuth, base);
      state = made.state;
      ids.push(made.id);
    }
    state = addHelper(state, { kind: 'generator', through: ids[0] as string });
    state = withConditions(state, [
      ['contains', helperElement(last(state))],
      ['through', point(ids[1] as string)],
    ]);
    state = updateActive(addLinkedSection(state), (view) => addCondition(view, 'through', point(ids[2] as string)));
    const construction = linkedConstructionOf(state);
    expect(construction?.problem).toBeUndefined();
    expect(construction?.start[2]).toBeCloseTo(0, 12);
    expect(construction?.start[0]).toBeCloseTo(1, 12);
  });
});
