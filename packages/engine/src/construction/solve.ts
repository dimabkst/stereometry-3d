/**
 * The planes a construction's conditions allow, how a plane stands to the solid, and the current plane chosen among them: the
 * state's own where it satisfies the conditions, else the nearest that does.
 */
import type { BoxFace, ConstructionDiagnostic } from '@stereometry-3d/schema';
import { type ConstructionState, type Elements, type Pose, requirementOf, type ValidRequirement } from './elements.ts';
import type { ConstructionSolid } from './solid.ts';
import {
  add,
  cross,
  dot,
  EPSILON,
  length,
  minus,
  negate,
  perpendicularTo,
  rotated,
  times,
  UP,
  unit,
  type Vec,
} from './vector.ts';

/**
 * The normals a set of planes may have: any; those perpendicular to an axis (a circle of them); those at a fixed cosine to an
 * axis (a cone); or a finite list, each up to its sign, as n and −n are one plane.
 */
export type Orientation =
  | { readonly kind: 'free' }
  | { readonly kind: 'circle'; readonly axis: Vec }
  | { readonly kind: 'cone'; readonly axis: Vec; readonly cos: number }
  | { readonly kind: 'fixed'; readonly normals: readonly Vec[] };

/** An orthonormal basis of the span of the vectors, by Gram–Schmidt; nearly dependent vectors add nothing. */
function basisOf(vectors: readonly Vec[]): Vec[] {
  const basis: Vec[] = [];
  for (const vector of vectors) {
    let rest = vector;
    for (const b of basis) rest = minus(rest, times(b, dot(rest, b)));
    if (length(rest) > EPSILON * Math.max(1, length(vector))) basis.push(unit(rest));
  }
  return basis;
}

const sameUpToSign = (a: Vec, b: Vec) => Math.abs(Math.abs(dot(a, b)) - 1) < EPSILON;
function distinctUpToSign(normals: readonly Vec[]): Vec[] {
  const kept: Vec[] = [];
  for (const normal of normals) if (!kept.some((other) => sameUpToSign(other, normal))) kept.push(normal);
  return kept;
}

/** The normals at cosines c₁, c₂ to two axes: up to two pairs ±n for each choice of signs, distinct up to sign. */
function twoCones(a: Vec, ca: number, b: Vec, cb: number): Orientation | undefined {
  const g = dot(a, b);
  const axis = cross(a, b);
  if (length(axis) < EPSILON) {
    // Parallel axes: one cone if the cosines agree, none otherwise.
    return Math.abs(ca - cb) < EPSILON ? coneOrientation(a, ca) : undefined;
  }
  const normals: Vec[] = [];
  for (const sb of [1, -1]) {
    // n = α a + β b + γ (a × b): α + gβ = ca, gα + β = sb·cb, and |n| = 1 fixes γ up to its sign.
    const det = 1 - g * g;
    const alpha = (ca - g * sb * cb) / det;
    const beta = (sb * cb - g * ca) / det;
    const inPlane = add(times(a, alpha), times(b, beta));
    const rest = (1 - dot(inPlane, inPlane)) / dot(axis, axis);
    if (rest < -EPSILON) continue;
    const gamma = Math.sqrt(Math.max(0, rest));
    normals.push(unit(add(inPlane, times(axis, gamma))), unit(add(inPlane, times(axis, -gamma))));
  }
  const distinct = distinctUpToSign(normals);
  return distinct.length === 0 ? undefined : { kind: 'fixed', normals: distinct };
}

function coneOrientation(axis: Vec, cos: number): Orientation {
  if (cos > 1 - EPSILON) return { kind: 'fixed', normals: [axis] };
  if (cos < EPSILON) return { kind: 'circle', axis };
  return { kind: 'cone', axis, cos };
}

/** The orientations allowed by an angle within a circle of normals perpendicular to its axis. */
function circleWithAngle(circleAxis: Vec, axis: Vec, cos: number): Orientation | undefined {
  const e1 = perpendicularTo(circleAxis);
  const e2 = cross(circleAxis, e1);
  const [a, b] = [dot(e1, axis), dot(e2, axis)];
  const r = Math.hypot(a, b);
  if (r < EPSILON) return cos < EPSILON ? { kind: 'circle', axis: circleAxis } : undefined;
  if (cos > r + EPSILON) return undefined;
  // n(t) · axis = r cos(t − τ) = cos θ.
  const tau = Math.atan2(b, a);
  const spread = Math.acos(Math.min(1, cos / r));
  const at = (t: number) => add(times(e1, Math.cos(t)), times(e2, Math.sin(t)));
  return { kind: 'fixed', normals: distinctUpToSign([at(tau + spread), at(tau - spread)]) };
}

const fitsAngle = (normal: Vec, angle: { axis: Vec; cos: number }) =>
  Math.abs(Math.abs(dot(normal, angle.axis)) - angle.cos) < 1e-7;

/** The orientations allowed by linear conditions on the normal and by angles, or undefined where none is. */
function orientationOf(perpendicular: readonly Vec[], angles: readonly { axis: Vec; cos: number }[]): Orientation | undefined {
  const basis = basisOf(perpendicular);
  let orientation: Orientation | undefined =
    basis.length === 0
      ? { kind: 'free' }
      : basis.length === 1
        ? { kind: 'circle', axis: basis[0] as Vec }
        : basis.length === 2
          ? { kind: 'fixed', normals: [unit(cross(basis[0] as Vec, basis[1] as Vec))] }
          : undefined;
  for (const angle of angles) {
    if (orientation === undefined) return undefined;
    if (orientation.kind === 'free') orientation = coneOrientation(angle.axis, angle.cos);
    else if (orientation.kind === 'circle') orientation = circleWithAngle(orientation.axis, angle.axis, angle.cos);
    else if (orientation.kind === 'cone') orientation = twoCones(orientation.axis, orientation.cos, angle.axis, angle.cos);
    else {
      const normals = orientation.normals.filter((normal) => fitsAngle(normal, angle));
      orientation = normals.length === 0 ? undefined : { kind: 'fixed', normals };
    }
  }
  return orientation;
}

/** What the conditions together allow, or which of them conflict, or which of them are not given yet. */
export type Solution =
  | {
      readonly status: 'solved';
      readonly orientation: Orientation;
      /** The points the plane passes through: they fix its position, and rotations turn about them. */
      readonly points: readonly Vec[];
    }
  | { readonly status: 'inconsistent'; readonly conflict: readonly string[] }
  | { readonly status: 'input'; readonly problems: readonly { readonly id: string; readonly problem: ConstructionDiagnostic }[] };

function solveRequirements(requirements: readonly ValidRequirement[]): { orientation: Orientation; points: Vec[] } | undefined {
  const points = requirements.flatMap((requirement) => requirement.points);
  const first = points[0];
  const perpendicular = [
    ...requirements.flatMap((requirement) => requirement.perpendicular),
    ...(first === undefined ? [] : points.slice(1).map((point) => minus(point, first))),
  ];
  const angles = requirements.flatMap((requirement) => (requirement.angle === undefined ? [] : [requirement.angle]));
  const orientation = orientationOf(perpendicular, angles);
  return orientation === undefined ? undefined : { orientation, points: [...points] };
}

/**
 * The planes satisfying every condition. The answer depends on the set of conditions only, not on their order; conflicting ones
 * are named by a smallest subset that already conflicts, found by leaving out each condition the rest still conflict without.
 */
export function solve(
  state: Elements & Pick<ConstructionState, 'conditions' | 'planeNormals'>,
  extra: readonly ValidRequirement[] = [],
): Solution {
  const requirements = state.conditions.map((condition) => ({ id: condition.id, requirement: requirementOf(state, condition) }));
  const problems = requirements.flatMap(({ id, requirement }) =>
    'error' in requirement ? [{ id, problem: requirement.error }] : [],
  );
  if (problems.length > 0) return { status: 'input', problems };
  const valid = requirements as { id: string; requirement: ValidRequirement }[];
  const solved = solveRequirements([...valid.map(({ requirement }) => requirement), ...extra]);
  if (solved !== undefined) return { status: 'solved', ...solved };
  let conflict = valid;
  for (const candidate of valid) {
    const without = conflict.filter((entry) => entry !== candidate);
    if (solveRequirements([...without.map(({ requirement }) => requirement), ...extra]) === undefined) conflict = without;
  }
  return { status: 'inconsistent', conflict: conflict.map(({ id }) => id) };
}

// ---- How a plane stands to the solid -----------------------------------------------------------------------------------------

/** The plane's normal signed as a specification has it: towards +Z, or as it is where vertical. */
export const specNormal = (normal: Vec): Vec => (normal[2] < -EPSILON ? negate(normal) : normal);
/** +1 where the plane's own normal is the specification's, towards +Z; −1 where it is the other way. */
export const poseSign = (pose: Pose) => (specNormal(pose.normal) === pose.normal ? 1 : -1);

/**
 * The solid's extent along a normal, n · X over the whole solid: a polyhedron's vertices; a round solid's own support, not its
 * polygon's, ρ = R·√(|n|² − n_z²) about each base's centre, and a cone's apex.
 */
export function extentAlong(solid: ConstructionSolid, normal: Vec): { readonly min: number; readonly max: number } {
  if (solid.cone !== undefined) {
    const { radius, apex } = solid.cone;
    const reach = radius * Math.sqrt(Math.max(0, dot(normal, normal) - normal[2] ** 2));
    const top = dot(normal, apex);
    return { min: Math.min(-reach, top), max: Math.max(reach, top) };
  }
  if (solid.cylinder !== undefined) {
    const { radius, axis } = solid.cylinder;
    const reach = radius * Math.sqrt(Math.max(0, dot(normal, normal) - normal[2] ** 2));
    const along = dot(normal, axis);
    return { min: Math.min(0, along) - reach, max: Math.max(0, along) + reach };
  }
  const values = solid.topology.vertices.map((vertex) => dot(normal, solid.vertices[vertex]));
  return { min: Math.min(...values), max: Math.max(...values) };
}

/** The plane parallel to the base halfway up the solid: the initial pose, not a condition. */
export const initialPose = (solid: ConstructionSolid): Pose => {
  const { min, max } = extentAlong(solid, UP);
  return { normal: UP, offset: (min + max) / 2 };
};

/**
 * How a plane stands to the solid: it cuts it; holds a whole face, or a round solid's base; touches it at an edge, a vertex, a
 * cone's apex or a generatrix; or misses it.
 */
export type Contact =
  | { readonly kind: 'cut' }
  | { readonly kind: 'face'; readonly face: BoxFace }
  | { readonly kind: 'touching' }
  | { readonly kind: 'miss' };

export function contactOf(solid: ConstructionSolid, pose: Pose): Contact {
  if (solid.cone !== undefined || solid.cylinder !== undefined) {
    const { min, max } = extentAlong(solid, pose.normal);
    if (Math.hypot(pose.normal[0], pose.normal[1]) < EPSILON) {
      if (Math.abs(pose.offset) < EPSILON) return { kind: 'face', face: 'lower' };
      if (solid.cylinder !== undefined && Math.abs(pose.offset - dot(pose.normal, solid.cylinder.axis)) < EPSILON) {
        return { kind: 'face', face: 'upper' };
      }
    }
    return pose.offset > min + EPSILON && pose.offset < max - EPSILON
      ? { kind: 'cut' }
      : pose.offset >= min - EPSILON && pose.offset <= max + EPSILON
        ? { kind: 'touching' }
        : { kind: 'miss' };
  }
  const names = solid.topology.vertices;
  const sides = names.map((vertex) => dot(pose.normal, solid.vertices[vertex]) - pose.offset);
  if (sides.some((side) => side > EPSILON) && sides.some((side) => side < -EPSILON)) return { kind: 'cut' };
  const on = new Set(names.filter((_, index) => Math.abs(sides[index] as number) <= EPSILON));
  if (on.size === 0) return { kind: 'miss' };
  const face = solid.topology.faceNames.find((name) => (solid.topology.faces[name] ?? []).every((corner) => on.has(corner)));
  return face === undefined ? { kind: 'touching' } : { kind: 'face', face };
}

// ---- The current plane -------------------------------------------------------------------------------------------------------

/** The normal of the orientation nearest to a given one: kept where free, projected onto a circle or a cone. */
function nearestNormal(orientation: Exclude<Orientation, { kind: 'fixed' }>, previous: Vec): Vec {
  if (orientation.kind === 'free') return previous;
  const { axis } = orientation;
  const along = dot(previous, axis);
  const rest = minus(previous, times(axis, along));
  const side = length(rest) < EPSILON ? perpendicularTo(axis) : unit(rest);
  if (orientation.kind === 'circle') return side;
  const sign = along < 0 ? -1 : 1;
  return add(times(axis, sign * orientation.cos), times(side, Math.sqrt(Math.max(0, 1 - orientation.cos ** 2))));
}

/** The plane's point nearest the solid's centre: where a plane free to move stays while it turns. */
export const pivotOf = (solid: ConstructionSolid, pose: Pose): Vec =>
  add(solid.centre, times(pose.normal, pose.offset - dot(pose.normal, solid.centre)));

/** The normals of a fixed orientation in a stable order, each signed towards +Z (or, if vertical, towards +X, then +Y). */
export function orderedNormals(normals: readonly Vec[]): Vec[] {
  const signed = normals.map((normal) => {
    const key = Math.abs(normal[2]) > EPSILON ? normal[2] : Math.abs(normal[0]) > EPSILON ? normal[0] : normal[1];
    return key < 0 ? negate(normal) : normal;
  });
  const angles = (n: Vec) => [Math.acos(Math.min(1, n[2])), Math.atan2(n[1], n[0])] as const;
  return signed.sort((a, b) => {
    const [x, y] = [angles(a), angles(b)];
    return Math.abs(x[0] - y[0]) > 1e-9 ? x[0] - y[0] : x[1] - y[1];
  });
}

/** Normals spread over an orientation that is not fixed: a circle's, a cone's, or for a free one the upper half of the sphere. */
function sampleNormals(orientation: Exclude<Orientation, { kind: 'fixed' }>): Vec[] {
  if (orientation.kind === 'free') {
    // A Fibonacci spiral: about evenly spread, deterministic.
    const count = 720;
    return Array.from({ length: count }, (_, index) => {
      const z = 1 - (index + 0.5) / count;
      const r = Math.sqrt(1 - z * z);
      const angle = index * Math.PI * (3 - Math.sqrt(5));
      return [r * Math.cos(angle), r * Math.sin(angle), z] as Vec;
    });
  }
  const e1 = perpendicularTo(orientation.axis);
  const steps = 360;
  return Array.from({ length: steps }, (_, index) => {
    const t = (2 * Math.PI * index) / steps;
    if (orientation.kind === 'circle') return rotated(e1, orientation.axis, t / 2);
    const base = add(times(orientation.axis, orientation.cos), times(e1, Math.sqrt(1 - orientation.cos ** 2)));
    return rotated(base, orientation.axis, t);
  });
}

/** How evenly a plane divides the solid: the smaller share of its extent on either side, in percent; 0 where it does not cut. */
function balanceOf(solid: ConstructionSolid, pose: Pose): number {
  if (contactOf(solid, pose).kind !== 'cut') return 0;
  const { min, max } = extentAlong(solid, pose.normal);
  const share = (100 * (pose.offset - min)) / (max - min);
  return Math.min(share, 100 - share);
}

/** A plane of a normal through a point, its normal signed as the previous plane's. */
function withOffset(raw: Vec, anchor: Vec, previous: Pose): Pose {
  const normal = dot(raw, previous.normal) < 0 ? negate(raw) : raw;
  return { normal, offset: dot(normal, anchor) };
}

/**
 * The planes a solution allows for the current one to choose among, each with its offset. `seek`, where conditions changed: a
 * plane still free to turn or move is taken where it cuts the solid, rather than where it would be left on a face or outside.
 */
export function candidatesOf(
  solid: ConstructionSolid,
  solution: Extract<Solution, { status: 'solved' }>,
  previous: Pose,
  seek: boolean,
): Pose[] {
  const { orientation, points } = solution;
  if (seek && orientation.kind !== 'fixed' && points.length > 0) {
    // Turning about held points: the nearest plane where it cuts the solid, else the one of the family dividing it most evenly,
    // so that a plane free to turn is never left on a face or outside the solid.
    const anchor = points[0] as Vec;
    const nearestPose = withOffset(nearestNormal(orientation, previous.normal), anchor, previous);
    if (contactOf(solid, nearestPose).kind === 'cut') return [nearestPose];
    const scored = sampleNormals(orientation).map((normal) => withOffset(normal, anchor, previous));
    const best = scored.reduce((kept, pose) => {
      const [a, b] = [balanceOf(solid, pose), balanceOf(solid, kept)];
      return a > b + 1e-9 ||
        (Math.abs(a - b) <= 1e-9 && Math.abs(dot(pose.normal, previous.normal)) > Math.abs(dot(kept.normal, previous.normal)))
        ? pose
        : kept;
    });
    return [balanceOf(solid, best) > 0 ? best : nearestPose];
  }
  const normals =
    orientation.kind === 'fixed' ? orderedNormals(orientation.normals) : [nearestNormal(orientation, previous.normal)];
  return normals.map((raw) => {
    const normal = dot(raw, previous.normal) < 0 ? negate(raw) : raw;
    const anchor = points[0];
    if (anchor !== undefined) return { normal, offset: dot(normal, anchor) };
    // Free to move: through the previous plane's point nearest the centre, or through the centre where that misses the solid.
    const kept = { normal, offset: dot(normal, pivotOf(solid, previous)) };
    return !seek || contactOf(solid, kept).kind === 'cut' ? kept : { normal, offset: dot(normal, solid.centre) };
  });
}

export const nearest = (candidates: readonly Pose[], previous: Pose) =>
  candidates.reduce((best, candidate) =>
    Math.abs(dot(candidate.normal, previous.normal)) > Math.abs(dot(best.normal, previous.normal)) + 1e-12 ? candidate : best,
  );

/** The current plane and its alternatives, what freedom is left, and how it stands to the solid. */
export type Resolution =
  | {
      readonly status: 'solved';
      readonly pose: Pose;
      readonly orientation: Orientation;
      readonly points: readonly Vec[];
      /** The distinct planes to choose among, where the conditions leave a finite number of orientations. */
      readonly alternatives: readonly { readonly pose: Pose; readonly contact: Contact }[];
      readonly chosen: number;
      readonly contact: Contact;
    }
  | Extract<Solution, { status: 'inconsistent' | 'input' }>;

/** The current plane for the conditions: the state's own pose where it satisfies them, else the nearest one that does. */
export function resolve(state: ConstructionState, seek = false): Resolution {
  const solution = solve(state);
  if (solution.status !== 'solved') return solution;
  const candidates = candidatesOf(state.solid, solution, state.pose, seek);
  const pose = nearest(candidates, state.pose);
  const alternatives =
    solution.orientation.kind === 'fixed'
      ? candidates.map((candidate) => ({ pose: candidate, contact: contactOf(state.solid, candidate) }))
      : [];
  return {
    status: 'solved',
    pose,
    orientation: solution.orientation,
    points: solution.points,
    alternatives,
    chosen: Math.max(0, candidates.indexOf(pose)),
    contact: contactOf(state.solid, pose),
  };
}

/** The state with its pose made the resolved one, sought where the conditions changed, so the next change starts from it. */
export function settle<S extends ConstructionState>(state: S): S {
  const resolution = resolve(state, true);
  return resolution.status === 'solved' ? { ...state, pose: resolution.pose } : state;
}

/** The plane of the alternative chosen, where the conditions leave several. */
export function chooseAlternative<S extends ConstructionState>(state: S, index: number): S | undefined {
  const resolution = resolve(state);
  const alternative = resolution.status === 'solved' ? resolution.alternatives[index] : undefined;
  return alternative === undefined ? undefined : { ...state, pose: alternative.pose };
}
