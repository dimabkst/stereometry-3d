/**
 * What the conditions leave free and how the plane moves within it: rotations about its free axes, a move along its normal, its
 * numbers (inclination, direction, position) read and set, a second parallel plane, and the plane kept when the solid changes.
 */
import type { ConstructionState, Pose, ValidRequirement } from './elements.ts';
import { elementProblem } from './elements.ts';
import { axisOf, type ConstructionSolid } from './solid.ts';
import {
  candidatesOf,
  extentAlong,
  initialPose,
  nearest,
  pivotOf,
  poseSign,
  type Resolution,
  resolve,
  settle,
  solve,
  specNormal,
} from './solve.ts';
import { centroid, cross, DEG, dot, EPSILON, length, negate, rotated, UP, unit, type Vec } from './vector.ts';

/** The rotations the conditions leave, each about an axis through a pivot; and whether the plane may move along its normal. */
export interface Freedom {
  readonly rotations: readonly { readonly id: 'tilt' | 'turn' | 'axis'; readonly axis: Vec }[];
  readonly pivot: Vec;
  readonly translate: boolean;
}

export function freedomOf(solid: ConstructionSolid, resolution: Extract<Resolution, { status: 'solved' }>): Freedom {
  const { orientation, pose, points } = resolution;
  const pivot = points.length === 0 ? pivotOf(solid, pose) : centroid(points);
  const translate = points.length === 0;
  if (orientation.kind === 'fixed') return { rotations: [], pivot, translate };
  if (orientation.kind === 'circle' || orientation.kind === 'cone') {
    return { rotations: [{ id: 'axis', axis: orientation.axis }], pivot, translate };
  }
  // Free: tilting about the plane's horizontal line changes the inclination, turning about the vertical the direction. A
  // horizontal plane has no such line and turns into itself about the vertical: it tilts about X and Y instead, a stable frame
  // that keeps both rotations it is free to make, the plane itself unchanged.
  const horizontal = cross(UP, pose.normal);
  if (length(horizontal) < 1e-6) {
    return {
      rotations: [
        { id: 'tilt', axis: [1, 0, 0] },
        { id: 'turn', axis: [0, 1, 0] },
      ],
      pivot,
      translate,
    };
  }
  return {
    rotations: [
      { id: 'tilt', axis: unit(horizontal) },
      { id: 'turn', axis: UP },
    ],
    pivot,
    translate,
  };
}

/**
 * The plane turned about one of its free axes from a starting state, by an angle in radians. A plane free to turn any way turns
 * about `about` where it is given, an axis of the caller's own frame of its handles, which then stay where the plane takes them;
 * a plane with one rotation left turns about that one alone.
 */
export function rotate<S extends ConstructionState>(start: S, id: 'tilt' | 'turn' | 'axis', angle: number, about?: Vec): S {
  const resolution = resolve(start);
  if (resolution.status !== 'solved') return start;
  const freedom = freedomOf(start.solid, resolution);
  const rotation = freedom.rotations.find((entry) => entry.id === id);
  if (rotation === undefined) return start;
  const free = resolution.orientation.kind === 'free';
  const axis = free && about !== undefined && length(about) > EPSILON ? unit(about) : rotation.axis;
  const normal = unit(rotated(resolution.pose.normal, axis, angle));
  return { ...start, pose: turnedPose(start.solid, resolution, normal, freedom.pivot) };
}

/**
 * The plane turned to a new normal, continuous with the old one: through its points where it has any; a round solid's plane
 * parallel to its axis keeping its offset from the axis, d/|n_h|, as its field shows it; any other about its pivot.
 */
function turnedPose(
  solid: ConstructionSolid,
  resolution: Extract<Resolution, { status: 'solved' }>,
  normal: Vec,
  pivot: Vec,
): Pose {
  if (
    axisOf(solid) !== undefined &&
    resolution.points.length === 0 &&
    positionModeOf(solid, resolution.pose) === 'axis' &&
    positionModeOf(solid, { normal, offset: 0 }) === 'axis'
  ) {
    const across = (n: Vec) => Math.hypot(n[0], n[1]);
    return { normal, offset: (resolution.pose.offset / across(resolution.pose.normal)) * across(normal) };
  }
  return { normal, offset: dot(normal, pivot) };
}

/**
 * The second plane's pose: parallel to the first, at its position in percent of the extent along the normal as the
 * specification signs it (towards +Z), where the request puts it too.
 */
export function secondPoseOf(solid: ConstructionSolid, pose: Pose, second: number): Pose {
  const normal = specNormal(pose.normal);
  const { min, max } = extentAlong(solid, normal);
  const offset = min + (second / 100) * (max - min);
  return normal === pose.normal ? { normal, offset } : { normal: pose.normal, offset: -offset };
}

/** The plane moved along its normal from a starting state, by a distance in the construction frame. */
export function translate<S extends ConstructionState>(start: S, distance: number): S {
  const resolution = resolve(start);
  if (resolution.status !== 'solved' || resolution.points.length > 0) return start;
  const { min, max } = extentAlong(start.solid, resolution.pose.normal);
  const offset = Math.min(max, Math.max(min, resolution.pose.offset + distance));
  return { ...start, pose: { normal: resolution.pose.normal, offset } };
}

/** The second plane moved along the normal from a starting state, in percent of the extent. */
export function translateSecond<S extends ConstructionState>(start: S, distance: number): S {
  if (start.second === undefined) return start;
  const { min, max } = extentAlong(start.solid, start.pose.normal);
  // The position is along the specification's normal: a drag along a normal turned the other way moves it back.
  const percent = Math.min(100, Math.max(0, start.second + (poseSign(start.pose) * 100 * distance) / (max - min)));
  return { ...start, second: percent };
}

/** The second plane added at a usable distance from the first: a quarter of the extent on the side with more room. */
export function addSecond<S extends ConstructionState>(state: S): S {
  const { position } = numbersOf(state.solid, state.pose);
  return { ...state, second: position <= 50 ? Math.min(90, position + 25) : Math.max(10, position - 25) };
}

// ---- Numbers -----------------------------------------------------------------------------------------------------------------

export type NumberKey = 'inclination' | 'direction' | 'position' | 'second';

/**
 * The plane as its numbers: its inclination α to the base plane, the direction φ of its rise, and its position in percent of
 * the solid's extent along the specification's normal. n = (−sin α cos φ, −sin α sin φ, cos α), as `obliqueAxes` has it.
 */
export function numbersOf(
  solid: ConstructionSolid,
  pose: Pose,
  previousDirection = 0,
): { inclination: number; direction: number; position: number } {
  const normal = specNormal(pose.normal);
  const offset = normal === pose.normal ? pose.offset : -pose.offset;
  // A vertical plane's normal may keep a roundoff below zero in z: its inclination is 90°, never a hair beyond the field's range.
  const inclination = Math.min(90, Math.acos(Math.min(1, Math.max(-1, normal[2]))) / DEG);
  const direction =
    Math.hypot(normal[0], normal[1]) < 1e-12
      ? previousDirection
      : (((Math.atan2(-normal[1], -normal[0]) / DEG) % 360) + 360) % 360;
  const { min, max } = extentAlong(solid, normal);
  return { inclination, direction, position: (100 * (offset - min)) / (max - min) };
}

/** The normal of an inclination and a direction, as `obliqueAxes` has it. */
export const normalOf = (inclination: number, direction: number): Vec => [
  -Math.sin(inclination * DEG) * Math.cos(direction * DEG),
  -Math.sin(inclination * DEG) * Math.sin(direction * DEG),
  Math.cos(inclination * DEG),
];

export const NUMBER_LIMITS: Readonly<Record<NumberKey, { readonly min: number; readonly max: number }>> = {
  inclination: { min: 0, max: 90 },
  direction: { min: 0, max: 360 },
  position: { min: 0, max: 100 },
  second: { min: 0, max: 100 },
};

/**
 * What a plane's position is given as: a polyhedron's in % of its extent; a round solid's by how it stands to it, as school
 * problems give it — parallel to the bases, its height above the lower base in % of h; parallel to the axis, its offset from
 * the axis in % of r; any other, the point where it meets the axis's line, in % of h from O.
 */
export type PositionMode = 'extent' | 'base' | 'axis' | 'axis-point';

export function positionModeOf(solid: ConstructionSolid, pose: Pose): PositionMode {
  const axis = axisOf(solid);
  if (axis === undefined) return 'extent';
  const normal = specNormal(pose.normal);
  if (Math.hypot(normal[0], normal[1]) < 1e-9) return 'base';
  return Math.abs(dot(normal, unit(axis))) < 1e-9 ? 'axis' : 'axis-point';
}

/** The offset s from the axis in % of r of a position p in % of the extent, [−r, r] about it: s/r = 2p/100 − 1. */
const axisOffsetOf = (position: number) => 2 * position - 100;
const positionOfAxisOffset = (offset: number) => (offset + 100) / 2;

/**
 * A position p in % of the extent along the specification's normal as its field gives it: a round solid's offset from the axis,
 * its height in % of h parallel to the bases, or the axis's point t = d / (n·v) in % of h, O at the origin; p itself otherwise.
 */
export function shownPosition(solid: ConstructionSolid, pose: Pose, position: number): number {
  const mode = positionModeOf(solid, pose);
  // A plane parallel to the axis keeps its own normal's sign, which its offset's direction ψ is read off, typed either way.
  if (mode === 'axis') return poseSign(pose) * axisOffsetOf(position);
  const axis = axisOf(solid);
  if (mode !== 'axis-point' || axis === undefined) return position;
  const normal = specNormal(pose.normal);
  const { min, max } = extentAlong(solid, normal);
  return (100 * (min + (position / 100) * (max - min))) / dot(normal, axis);
}

/** The position p in % of the extent of a value as its field gives it; see `shownPosition`. */
export function positionOfShown(solid: ConstructionSolid, pose: Pose, shown: number): number {
  const mode = positionModeOf(solid, pose);
  if (mode === 'axis') return positionOfAxisOffset(poseSign(pose) * shown);
  const axis = axisOf(solid);
  if (mode !== 'axis-point' || axis === undefined) return shown;
  const normal = specNormal(pose.normal);
  const { min, max } = extentAlong(solid, normal);
  return (100 * ((shown / 100) * dot(normal, axis) - min)) / (max - min);
}

/** A round solid's plane parallel to its axis gives the direction its offset is taken along, ψ = φ + 180°, not its rise's. */
export const offsetDirection = (solid: ConstructionSolid, pose: Pose) =>
  axisOf(solid) !== undefined && positionModeOf(solid, pose) === 'axis';

/** The direction a plane's field gives: ψ of its own normal's horizontal part where it is parallel to the axis, else φ. */
export const shownDirection = (solid: ConstructionSolid, pose: Pose, direction: number) =>
  offsetDirection(solid, pose) ? (((Math.atan2(pose.normal[1], pose.normal[0]) / DEG) % 360) + 360) % 360 : direction;

const turnedHalf = (degrees: number) => (degrees + 180) % 360;

/** A number's range as its field gives it: an offset from the axis from −100 % to 100 % of r, an axis's point as it stands. */
export function numberLimits(
  solid: ConstructionSolid,
  key: NumberKey,
  pose: Pose = initialPose(solid),
): { readonly min: number; readonly max: number } {
  if (key !== 'position' && key !== 'second') return NUMBER_LIMITS[key];
  const mode = positionModeOf(solid, pose);
  if (mode === 'axis') return { min: -100, max: 100 };
  if (mode !== 'axis-point') return NUMBER_LIMITS[key];
  // The axis's points of the planes through the solid at this orientation: from one support plane to the other, outwards.
  const [a, b] = [shownPosition(solid, pose, 0), shownPosition(solid, pose, 100)];
  return { min: Math.floor(Math.min(a, b)), max: Math.ceil(Math.max(a, b)) };
}

/** Why a number cannot be set: the conditions fix it, or allow no plane with that value. */
export type NumberProblem =
  | { readonly code: 'range'; readonly min: number; readonly max: number }
  | { readonly code: 'locked-position' }
  | { readonly code: 'locked-alternatives' }
  | { readonly code: 'locked-orientation' }
  | { readonly code: 'conditions-first' }
  | { readonly code: 'incompatible' }
  | { readonly code: 'direction-reversed' };

/** Why a number cannot be changed now, while the conditions fix it; undefined where it can. */
export function lockOf(state: ConstructionState, key: NumberKey): NumberProblem | undefined {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') return undefined;
  if (key === 'position') return resolution.points.length > 0 ? { code: 'locked-position' } : undefined;
  if (key === 'second') return undefined;
  if (resolution.orientation.kind === 'fixed') {
    return resolution.alternatives.length > 1 ? { code: 'locked-alternatives' } : { code: 'locked-orientation' };
  }
  return undefined;
}

/**
 * A number set as its field gives it: the plane changed to the one with that value nearest to the current one, among those the
 * conditions allow; or why there is no such plane, the state then unchanged.
 */
export function setNumber<S extends ConstructionState>(
  state: S,
  key: NumberKey,
  typed: number,
): { readonly state: S } | { readonly problem: NumberProblem } {
  const limits = numberLimits(state.solid, key, state.pose);
  if (!Number.isFinite(typed) || typed < limits.min || typed > limits.max) return { problem: { code: 'range', ...limits } };
  const value =
    key === 'position' || key === 'second'
      ? positionOfShown(state.solid, state.pose, typed)
      : key === 'direction' && offsetDirection(state.solid, state.pose)
        ? turnedHalf(typed)
        : typed;
  if (key === 'second') return { state: { ...state, second: value } };
  const lock = lockOf(state, key);
  if (lock !== undefined) return { problem: lock };
  const resolution = resolve(state);
  if (resolution.status !== 'solved') return { problem: { code: 'conditions-first' } };
  const current = numbersOf(state.solid, resolution.pose);
  if (key === 'position') {
    const normal = specNormal(resolution.pose.normal);
    const { min, max } = extentAlong(state.solid, normal);
    const offset = min + (value / 100) * (max - min);
    const pose = dot(normal, resolution.pose.normal) < 0 ? { normal: negate(normal), offset: -offset } : { normal, offset };
    return { state: { ...state, pose } };
  }
  // The value as one more condition: an angle to the base plane for the inclination, a vertical plane holding the normal for
  // the direction.
  const extra: ValidRequirement =
    key === 'inclination'
      ? { points: [], perpendicular: [], angle: { axis: UP, cos: Math.cos(value * DEG) } }
      : { points: [], perpendicular: [[-Math.sin(value * DEG), Math.cos(value * DEG), 0]] };
  const solution = solve(state, [extra]);
  if (solution.status !== 'solved') return { problem: { code: 'incompatible' } };
  // The plane aimed at: the value given with the other number kept, made the nearest plane the conditions allow.
  const aimed = key === 'direction' ? normalOf(current.inclination, value) : normalOf(value, current.direction);
  const target = { normal: dot(aimed, resolution.pose.normal) < 0 ? negate(aimed) : aimed, offset: resolution.pose.offset };
  const fitting = candidatesOf(state.solid, solution, target, false).filter((pose) => {
    if (key !== 'direction') return true;
    const numbers = numbersOf(state.solid, pose, value);
    // A plane rising the other way has the direction φ ± 180°, which is not the one given; a vertical one rises both ways.
    return (
      numbers.inclination < 1e-9 ||
      numbers.inclination > 90 - 1e-9 ||
      offsetDirection(state.solid, pose) ||
      Math.abs(((numbers.direction - value + 540) % 360) - 180) < 90
    );
  });
  if (fitting.length === 0) return { problem: { code: key === 'direction' ? 'direction-reversed' : 'incompatible' } };
  const chosen = nearest(fitting, target);
  const pivot = resolution.points.length === 0 ? pivotOf(state.solid, resolution.pose) : centroid(resolution.points);
  // The same plane with its normal the other way: n·x = d is −n·x = −d.
  const flip = (pose: Pose): Pose => ({ normal: negate(pose.normal), offset: -pose.offset });
  const continuous = dot(chosen.normal, resolution.pose.normal) < 0 ? flip(chosen) : chosen;
  // A vertical plane's direction is read off its normal's sign: the one shown is the one given, of the same plane.
  const vertical = Math.abs(continuous.normal[2]) < EPSILON;
  const shown = numbersOf(state.solid, continuous, value).direction;
  // A plane parallel to a round solid's axis: its normal's horizontal part along the direction ψ given, ψ = φ − 180°.
  const along: Vec = [Math.cos((value - 180) * DEG), Math.sin((value - 180) * DEG), 0];
  const flipped =
    key === 'direction' && offsetDirection(state.solid, continuous)
      ? dot(continuous.normal, along) < 0
        ? flip(continuous)
        : continuous
      : key === 'direction' && vertical && Math.abs(((shown - value + 540) % 360) - 180) > 90
        ? flip(continuous)
        : continuous;
  return {
    state: {
      ...state,
      pose: resolution.points.length === 0 ? turnedPose(state.solid, resolution, flipped.normal, pivot) : flipped,
    },
  };
}

// ---- The solid changed -------------------------------------------------------------------------------------------------------

/**
 * A round solid's free plane on the solid changed: what its field gives is kept — its height in % of h above the base, its
 * offset from the axis, or its point of the axis's line in % of h from O — so that a plane through the axis's midpoint stays
 * through it however the solid grows or leans.
 */
function keptRoundPose(before: ConstructionSolid, after: ConstructionSolid, pose: Pose): Pose | undefined {
  const [from, to] = [axisOf(before), axisOf(after)];
  if (from === undefined || to === undefined) return undefined;
  const sign = poseSign(pose);
  const normal = specNormal(pose.normal);
  const offset = sign * pose.offset;
  const mode = positionModeOf(before, pose);
  const kept =
    mode === 'base' ? (offset / from[2]) * to[2] : mode === 'axis' ? offset : (offset / dot(normal, from)) * dot(normal, to);
  return { normal: pose.normal, offset: sign * kept };
}

/**
 * The construction on a changed solid, its proportions or its apex: every element is found again by its id and every condition
 * solved again on it. A plane the conditions leave free to move keeps its position; one they make inconsistent stays as it was.
 * `settled` false only moves the plane, for a construction not yet in use.
 */
export function onSolid<S extends ConstructionState>(state: S, solid: ConstructionSolid, settled = true): S {
  if (state.solid === solid) return state;
  if (!settled) return { ...state, solid, pose: initialPose(solid) };
  const before = extentAlong(state.solid, state.pose.normal);
  const after = extentAlong(solid, state.pose.normal);
  const share = before.max - before.min < EPSILON ? 0.5 : (state.pose.offset - before.min) / (before.max - before.min);
  const pose = keptRoundPose(state.solid, solid, state.pose) ?? {
    normal: state.pose.normal,
    offset: after.min + share * (after.max - after.min),
  };
  return settle({ ...state, solid, pose });
}

/** Whether an element is still one of the solid's: for a caller to let go of a selection the new solid lacks. */
export const elementOnSolid = (state: ConstructionState, element: Parameters<typeof elementProblem>[1]) =>
  elementProblem(state, element) === undefined;
