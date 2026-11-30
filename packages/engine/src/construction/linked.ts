/**
 * A cylinder's two sections through one generatrix AA₁: the second has its own conditions and plane, edited through a view in
 * which they are the conditions, the first plane's normal its reference; and the closing plane through the other generatrices.
 */
import type { ConstructionState, Helper, Pose } from './elements.ts';
import { generatrixThrough, namedPoints } from './elements.ts';
import { resolve } from './solve.ts';
import { cross, DEG, dot, length, minus, rotated, times, unit, type Vec } from './vector.ts';

/** The generatrix the first section contains by a condition, which a second section through the same one shares. */
export function sharedGeneratorOf(state: ConstructionState): Extract<Helper, { kind: 'generator' }> | undefined {
  for (const condition of state.conditions) {
    if (condition.relation !== 'contains' || condition.element.kind !== 'helper') continue;
    const id = condition.element.id;
    const helper = state.helpers.find((entry) => entry.id === id);
    if (helper?.kind === 'generator') return helper;
  }
  return undefined;
}

/** The generatrix's lower end A, whichever of its ends it was made through. */
function generatrixStart(state: ConstructionState, generator: Extract<Helper, { kind: 'generator' }>): Vec | undefined {
  const through = namedPoints(state).find((point) => point.id === generator.through)?.at;
  return through === undefined ? undefined : generatrixThrough(state.solid, through)?.lower;
}

/**
 * A section's own view, 0 the first, 1 the second through the same generatrix: its conditions and plane as the state's, with the
 * first plane's resolved normal, which an angle to it is taken to, and the first's conditions, which keep their points in use.
 */
export function sectionView<S extends ConstructionState>(state: S, index: 0 | 1): S | undefined {
  if (index === 0) return state;
  const linked = state.linked;
  if (linked === undefined) return undefined;
  const first = resolve(state);
  return {
    ...state,
    conditions: linked.conditions,
    pose: linked.pose,
    second: undefined,
    linked: undefined,
    planeNormals: [first.status === 'solved' ? first.pose.normal : state.pose.normal],
    otherConditions: state.conditions,
  };
}

/** The second section's plane solved again, once the first or the solid has changed: an angle to the first follows it. */
function resettledLinked<S extends ConstructionState>(state: S): S {
  const view = sectionView(state, 1);
  if (view === undefined || state.linked === undefined) return state;
  const resolution = resolve(view);
  return resolution.status === 'solved' ? { ...state, linked: { ...state.linked, pose: resolution.pose } } : state;
}

/**
 * A change made to a section: to the first as it is, the second then solved again; to the second through its view, its
 * conditions and plane written back, whatever else changed meanwhile — points, helpers — shared by both.
 */
export function updateSection<S extends ConstructionState>(state: S, index: 0 | 1, change: (view: S) => S): S {
  if (index === 0 || state.linked === undefined) return resettledLinked(change(state));
  const next = change(sectionView(state, 1) as S);
  return {
    ...next,
    conditions: state.conditions,
    pose: state.pose,
    second: state.second,
    linked: { ...state.linked, conditions: next.conditions, pose: next.pose },
    planeNormals: state.planeNormals,
    otherConditions: state.otherConditions,
  };
}

/**
 * A second section through the first's generatrix AA₁: it contains AA₁, by the condition of the id given, and starts turned by
 * 60° about it, a pose, not a condition, until a point of the base or an angle to the first fixes it.
 */
export function addLinkedSection<S extends ConstructionState>(state: S, conditionId: string): S | undefined {
  const generator = sharedGeneratorOf(state);
  const axis = state.solid.cylinder?.axis;
  const resolution = resolve(state);
  if (generator === undefined || axis === undefined || resolution.status !== 'solved') return undefined;
  const start = generatrixStart(state, generator);
  if (start === undefined) return undefined;
  const normal = unit(rotated(resolution.pose.normal, unit(axis), 60 * DEG));
  return {
    ...state,
    second: undefined,
    linked: {
      conditions: [{ id: conditionId, relation: 'contains', element: { kind: 'helper', id: generator.id } }],
      pose: { normal, offset: dot(normal, start) },
      third: false,
    },
  };
}

/** Why two sections through a generatrix make no such construction. */
export type LinkedProblem =
  | { readonly code: 'linked-unsolved' }
  | { readonly code: 'linked-generator'; readonly generator: string }
  | { readonly code: 'linked-coincident' }
  | { readonly code: 'linked-tangent' }
  | { readonly code: 'linked-no-closing' };

/**
 * The sections through a shared generatrix AA₁ as they are: both planes, the smaller dihedral angle between them,
 * acos |n₁·n₂| — in an oblique cylinder not the angle between their chords in the base — the other points B and C where their
 * traces meet the lower base's circle again, and the closing plane through BB₁ and CC₁; or why they fix no such section.
 */
export interface LinkedConstruction {
  readonly generator: Extract<Helper, { kind: 'generator' }>;
  readonly start: Vec;
  readonly poses: readonly [Pose, Pose];
  readonly dihedral: number;
  readonly points: readonly [Vec, Vec, Vec];
  readonly closing: Pose | undefined;
  readonly problem: LinkedProblem | undefined;
}

/** Where a plane through A's generatrix meets the lower base's circle again: A − u·2(A·u)/(u·u) along its trace u = n × z. */
const otherRimPoint = (start: Vec, normal: Vec): Vec => {
  const trace: Vec = [normal[1], -normal[0], 0];
  return minus(start, times(trace, (2 * dot(start, trace)) / dot(trace, trace)));
};

export function linkedConstructionOf(state: ConstructionState): LinkedConstruction | undefined {
  const generator = sharedGeneratorOf(state);
  const view = sectionView(state, 1);
  const axis = state.solid.cylinder?.axis;
  if (generator === undefined || view === undefined || axis === undefined || state.linked === undefined) return undefined;
  const start = generatrixStart(state, generator);
  if (start === undefined) return undefined;
  const [first, second] = [resolve(state), resolve(view)];
  const poses: [Pose, Pose] = [
    first.status === 'solved' ? first.pose : state.pose,
    second.status === 'solved' ? second.pose : state.linked.pose,
  ];
  const holds = (pose: Pose) => Math.abs(dot(pose.normal, start) - pose.offset) < 1e-9 && Math.abs(dot(pose.normal, axis)) < 1e-9;
  const dihedral = Math.acos(Math.min(1, Math.max(0, Math.abs(dot(poses[0].normal, poses[1].normal))))) / DEG;
  const [b, c] = [otherRimPoint(start, poses[0].normal), otherRimPoint(start, poses[1].normal)];
  const closingNormal = unit(cross(minus(c, b), axis));
  const closing =
    state.linked.third && length(minus(c, b)) > 1e-6 ? { normal: closingNormal, offset: dot(closingNormal, b) } : undefined;
  const radius = state.solid.cylinder?.radius ?? 1;
  const problem: LinkedProblem | undefined =
    first.status !== 'solved' || second.status !== 'solved'
      ? { code: 'linked-unsolved' }
      : !holds(poses[0]) || !holds(poses[1])
        ? { code: 'linked-generator', generator: generator.id }
        : dihedral < 1e-6
          ? { code: 'linked-coincident' }
          : length(minus(b, start)) < 1e-6 * radius || length(minus(c, start)) < 1e-6 * radius
            ? { code: 'linked-tangent' }
            : length(minus(c, b)) < 1e-6 * radius
              ? { code: 'linked-no-closing' }
              : undefined;
  return { generator, start, poses, dihedral, points: [start, b, c], closing, problem };
}

/** The signed angle about the unit k from u to v, both perpendicular to k, in (−180°, 180°]. */
const signedAngleAbout = (u: Vec, v: Vec, k: Vec) => Math.atan2(dot(k, cross(u, v)), dot(u, v)) / DEG;
/** An angle between planes' normals as the smaller one of the planes, in (−90°, 90°]: a normal reversed is the same plane. */
const planeTurn = (degrees: number) => (degrees > 90 ? degrees - 180 : degrees <= -90 ? degrees + 180 : degrees);

/**
 * The cylinder's own fields of the same two sections: the generatrix's angle φ of A, the first plane turned from the axial plane
 * through AA₁ — normal (O − A) × v — about v, and the second turned from the first by the dihedral angle, on the side it lies.
 */
export function sharedGeneratrixFields(
  construction: LinkedConstruction,
  axis: Vec,
): { generatrixDeg: number; firstPlaneDeg: number; dihedralDeg: number; otherSide: boolean } {
  const { start, poses } = construction;
  const direction = unit(axis);
  const reference = unit(cross(times(start, -1), axis));
  const firstPlaneDeg = planeTurn(signedAngleAbout(reference, poses[0].normal, direction));
  const first = rotated(reference, direction, firstPlaneDeg * DEG);
  const turn = planeTurn(signedAngleAbout(first, poses[1].normal, direction));
  const generatrixDeg = (((Math.atan2(start[1], start[0]) / DEG) % 360) + 360) % 360;
  return { generatrixDeg, firstPlaneDeg, dihedralDeg: Math.abs(turn), otherSide: turn < 0 };
}
