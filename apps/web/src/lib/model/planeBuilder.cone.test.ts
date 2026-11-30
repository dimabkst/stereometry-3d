import { cutOfSection, planeOfSection, roundDimensionsMm, solidCut } from '@stereometry-3d/engine';
import {
  conePlaneSection,
  constructedSectionOf,
  constructionSolidOf,
  contactOf,
  extentAlong,
  type Pose,
  resolve,
  secondPoseOf,
  type Vec,
} from '@stereometry-3d/engine/construction';
import type { ConeShape, Section } from '@stereometry-3d/schema';
import { SOLID_POINTS } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import {
  addCondition,
  addHelper,
  addSecond,
  type BuilderElement,
  type BuilderState,
  initialBuilder,
  namedPoints,
  type Relation,
  startBuilder,
  statusOf,
} from './planeBuilder.ts';

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const parallel = (a: Vec, b: Vec) => Math.hypot(...cross(unit(a), unit(b))) < 1e-9;

const RIGHT = constructionSolidOf({ kind: 'cone', heightRatio: 2, offsetRatio: 0 });
// An oblique cone: the apex moved by 0,8·r along +X, height 2r.
const OBLIQUE = constructionSolidOf({ kind: 'cone', heightRatio: 2, offsetRatio: 0.8 });
const S: Vec = [0.8, 0, 2];
const SCALE = { longestDimensionMm: 80 } as const;

const started = (solid = RIGHT) => startBuilder(initialBuilder(solid));
const last = (state: BuilderState) => (state.helpers.at(-1) as { id: string }).id;
const helper = (id: string): BuilderElement => ({ kind: 'helper', id });
const point = (id: string): BuilderElement => ({ kind: 'point', id });
const apex = point(SOLID_POINTS.apex);
const withConditions = (state: BuilderState, entries: readonly [Relation, BuilderElement][]) =>
  entries.reduce((next, [relation, element]) => addCondition(next, relation, element), state);
const rim = (state: BuilderState, azimuth: number) => {
  const next = addHelper(state, { kind: 'rim', base: 'lower', azimuth });
  return { state: next, id: last(next) };
};
function solved(state: BuilderState) {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') throw new Error(`not solved: ${resolution.status}`);
  return resolution;
}

/** The engine's plane of a section is the builder's, scaled to millimetres, whichever way its normal points. */
function expectSamePlane(shape: ConeShape, section: Section, pose: Pose) {
  const radius = roundDimensionsMm(shape, SCALE).radius;
  const { normal, offset } = planeOfSection(solidCut(shape, SCALE, cutOfSection(section)));
  const sign = dot(normal as Vec, pose.normal) < 0 ? -1 : 1;
  for (const axis of [0, 1, 2]) expect(normal[axis]).toBeCloseTo(sign * (pose.normal[axis] as number), 9);
  expect(offset).toBeCloseTo(sign * pose.offset * radius, 6);
}

describe('the cone in the section builder', () => {
  it('starts parallel to the base halfway up the height, with S and O, no O₁, and one base plane', () => {
    const state = started(OBLIQUE);
    expect(state.pose).toEqual({ normal: [0, 0, 1], offset: 1 });
    expect(namedPoints(state).map((entry) => [entry.name, entry.at])).toEqual([
      ['S', S],
      ['O', [0, 0, 0]],
    ]);
    expect(addHelper(state, { kind: 'rim', base: 'upper', azimuth: 0 }).notice).toBe('У конуса одна основа.');
  });

  it('its extent along a unit normal: min(n·O − ρ, n·S) to max(n·O + ρ, n·S)', () => {
    for (const n of [unit([0.3, -0.4, 0.8]), unit([1, 0, -0.4]), [0, 0, 1] as Vec, [0, 1, 0] as Vec]) {
      const rho = Math.sqrt(Math.max(0, 1 - n[2] ** 2));
      expect(extentAlong(OBLIQUE, n)).toEqual({
        min: expect.closeTo(Math.min(-rho, dot(n, S)), 12),
        max: expect.closeTo(Math.max(rho, dot(n, S)), 12),
      });
    }
    // The base's own plane: a face; the plane through S parallel to the base: it only touches, at the apex.
    expect(contactOf(OBLIQUE, { normal: [0, 0, 1], offset: 0 })).toEqual({ kind: 'face', face: 'lower' });
    expect(contactOf(OBLIQUE, { normal: [0, 0, 1], offset: 2 }).kind).toBe('touching');
  });

  it('A: a plane parallel to the base at t holds O + t(S − O), the section’s centre, also of an oblique cone', () => {
    for (const t of [1 / 2, 1 / 3]) {
      const pose = { normal: [0, 0, 1] as Vec, offset: 2 * t };
      const section = conePlaneSection({ kind: 'cone', heightRatio: 2, offsetRatio: 0.8 }, pose);
      expect(section).toEqual({ type: 'parallel-to-bases', positionPercent: expect.closeTo(100 * t, 9) });
      // The centre O + t(S − O) lies in it; the radius (1 − t)R, the apex part (1 − t)³ — the engine's own cone.
      expect(dot(pose.normal, [0.8 * t, 0, 2 * t]) - pose.offset).toBeCloseTo(0, 12);
    }
  });

  it('through S alone stays free; an apex-only pose is a touching plane, not an impossible one', () => {
    const throughS = addCondition(started(OBLIQUE), 'through', apex);
    expect(solved(throughS).orientation.kind).toBe('free');
    expect(statusOf(throughS).kind).not.toBe('inconsistent');
    const flat = addCondition(throughS, 'face-parallel', { kind: 'reference', plane: 'base' });
    expect(statusOf(flat).text).toContain('дотикається до конуса');
  });

  it('D: contains SA turns about SA; through S is redundant; through B gives SAB in either order', () => {
    let state = started(OBLIQUE);
    const a = rim(state, 0);
    const b = rim(a.state, 150);
    state = addHelper(b.state, { kind: 'generator', through: a.id });
    const generator = last(state);
    const contains = addCondition(state, 'contains', helper(generator));
    expect(solved(contains).orientation.kind).toBe('circle');
    const redundant = addCondition(contains, 'through', apex);
    expect(solved(redundant).orientation.kind).toBe('circle');
    const first = solved(addCondition(redundant, 'through', point(b.id))).pose;
    const second = solved(
      withConditions(state, [
        ['through', point(b.id)],
        ['through', apex],
        ['contains', helper(generator)],
      ]),
    ).pose;
    const [pa, pb] = [
      namedPoints(state).find((e) => e.id === a.id)?.at as Vec,
      namedPoints(state).find((e) => e.id === b.id)?.at as Vec,
    ];
    for (const pose of [first, second]) {
      for (const at of [S, pa, pb]) expect(dot(pose.normal, at) - pose.offset).toBeCloseTo(0, 12);
    }
    expect(parallel(first.normal, second.normal)).toBe(true);
  });

  it('E: an oblique cone: parallel to the base, perpendicular to SO and perpendicular to SA are three planes', () => {
    let state = started(OBLIQUE);
    const a = rim(state, 90);
    state = addHelper(a.state, { kind: 'generator', through: a.id });
    const across = solved(addCondition(state, 'perpendicular', { kind: 'axis' })).pose;
    expect(parallel(across.normal, S)).toBe(true);
    expect(parallel(across.normal, [0, 0, 1])).toBe(false);
    const toGenerator = solved(addCondition(state, 'perpendicular', helper(last(state)))).pose;
    expect(parallel(toGenerator.normal, minus([0, 1, 0], S))).toBe(true);
    expect(parallel(toGenerator.normal, S)).toBe(false);
  });

  it('F: the plane through SA tangent to the base circle at A only touches the cone, said so', () => {
    let state = started(RIGHT);
    const a = rim(state, 0);
    const across = rim(a.state, 90);
    state = addHelper(across.state, { kind: 'diameter', through: across.id });
    const diameter = last(state);
    state = addHelper(state, { kind: 'generator', through: a.id });
    const tangent = withConditions(state, [
      ['contains', helper(last(state))],
      ['parallel', helper(diameter)],
    ]);
    expect(statusOf(tangent).kind).toBe('no-cut');
    expect(statusOf(tangent).text).toContain('вздовж твірної');
  });

  it('the engine cuts the very plane: parallel, across Y, through S (axial or not), parallel to SO and through a point of SO', () => {
    for (const shape of [
      { kind: 'cone', heightRatio: 2, offsetRatio: 0 },
      { kind: 'cone', heightRatio: 2, offsetRatio: 0.8 },
    ] as const) {
      const apexAt: Vec = [shape.offsetRatio, 0, 2];
      const throughApex = (n: Vec): Pose => ({ normal: unit(n), offset: dot(unit(n), apexAt) });
      const cases: [string, Pose][] = [
        ['parallel-to-bases', { normal: [0, 0, 1], offset: 0.6 }],
        ['vertical', { normal: [0, -1, 0], offset: 0.3 }],
        ['oblique-apex', throughApex([-0.8, -0.5, 0.3])],
        ['oblique', { normal: unit([0.3, -0.4, 0.8]), offset: 0.5 }],
        // Parallel to SO, not across Y and not through it: cut by its base-plane line, as a cylinder's plane along its axis.
        ['axis-parallel', { normal: unit(cross(apexAt, [0.6, 0.8, 0])), offset: 0.3 }],
      ];
      for (const [type, pose] of cases) {
        const section = conePlaneSection(shape, pose) as Section;
        expect(section.type).toBe(type);
        expectSamePlane(shape, section, pose);
      }
      // Through S and O: the axial plane through the apex.
      const axial = throughApex(cross(apexAt, [0.6, 0.8, 0]));
      expect(conePlaneSection(shape, axial)).toMatchObject({ type: 'oblique-apex', axial: true });
    }
  });

  it('G: a displaced parallel to a plane through S is a second plane not through S, three parts', () => {
    const shape = { kind: 'cone', heightRatio: 2, offsetRatio: 0.8 } as const;
    let state = started(OBLIQUE);
    const a = rim(state, 60);
    const b = rim(a.state, 300);
    state = addHelper(b.state, { kind: 'chord', ends: [a.id, b.id] });
    state = withConditions(state, [
      ['through', apex],
      ['contains', helper(last(state))],
    ]);
    state = addSecond(state);
    const cut = constructedSectionOf(shape, SCALE, state);
    const section = ('section' in cut ? cut.section : undefined) as Section & { secondPositionPercent?: number };
    expect(section.type).toBe('oblique-apex');
    expect(section.secondPositionPercent).toBeDefined();
    const second = secondPoseOf(state.solid, solved(state).pose, state.second as number);
    expect(Math.abs(dot(second.normal, S) - second.offset)).toBeGreaterThan(0.05);
  });
});
