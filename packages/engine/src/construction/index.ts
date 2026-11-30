/**
 * The construction of plane sections: a figure and what its plane is to satisfy in, the resolved planes, the remaining freedom,
 * the diagnostics and the solid's section to cut out. A light entry point: it needs no geometry kernel and builds no meshes.
 */
import {
  type ConstructionCondition,
  type ConstructionHelper,
  type PhysicalScale,
  type PlaneConstruction,
  planeConstructionSchema,
  type Section,
} from '@stereometry-3d/schema';
import {
  type ConstructionState,
  draftOf,
  type HelperGeometry,
  helperGeometry,
  helperProblem,
  type NamedPoint,
  namedPoints,
  type Pose,
} from './elements.ts';
import { addLinkedSection, type LinkedConstruction, linkedConstructionOf, sectionView } from './linked.ts';
import { type Freedom, freedomOf, secondPoseOf } from './motion.ts';
import { constructedSectionOf, type SectionProblem, sectionOutlines } from './section.ts';
import { type ConstructionShape, type ConstructionSolid, constructionSolidOf, frameScaleMm } from './solid.ts';
import { initialPose, type Resolution, resolve, settle } from './solve.ts';
import { type ConstructionStatus, statusOf } from './status.ts';
import { length, unit, type Vec } from './vector.ts';

export * from './elements.ts';
export * from './linked.ts';
export * from './motion.ts';
export * from './section.ts';
export * from './solid.ts';
export * from './solve.ts';
export * from './status.ts';
export type { Vec } from './vector.ts';

const poseOf = (pose: { readonly normal: readonly number[]; readonly offset: number }): Pose => {
  const normal = pose.normal as unknown as Vec;
  const size = length(normal);
  if (!(size > 0)) throw new Error('A plane needs a normal.');
  return { normal: unit(normal), offset: pose.offset / size };
};

/**
 * The construction on its solid as the engine works on it. A plane given is taken as it is, the continuity hint among the
 * conditions' planes; without one the plane is sought where it cuts the solid, from the plane parallel to the base halfway up.
 * A second section through a generatrix without a plane starts turned by 60° from the first, as one added is.
 */
export function constructionStateOf(shape: ConstructionShape, construction: PlaneConstruction): ConstructionState {
  const parsed = planeConstructionSchema.parse(construction);
  const solid = constructionSolidOf(shape);
  const base: ConstructionState = {
    solid,
    points: parsed.points,
    diagonals: parsed.diagonals,
    helpers: parsed.helpers,
    conditions: parsed.conditions,
    pose: parsed.pose === undefined ? initialPose(solid) : poseOf(parsed.pose),
    second: parsed.second,
  };
  const first = parsed.pose === undefined ? settle(base) : base;
  if (parsed.linked === undefined) return first;
  const linkedPose = parsed.linked.pose;
  if (linkedPose !== undefined) {
    return { ...first, linked: { conditions: parsed.linked.conditions, pose: poseOf(linkedPose), third: parsed.linked.third } };
  }
  // The linked section's own conditions replace the one `addLinkedSection` starts with; its pose is then sought from there.
  const started = addLinkedSection(first, '__start__');
  const startPose = started?.linked?.pose ?? first.pose;
  const linked = { ...first, linked: { conditions: parsed.linked.conditions, pose: startPose, third: parsed.linked.third } };
  const view = sectionView(linked, 1) as ConstructionState;
  const sought = settle(view);
  return { ...linked, linked: { ...linked.linked, pose: sought.pose } };
}

/** The request's own data of a state: what a construction is, without its solid. */
export function constructionOf(state: ConstructionState): PlaneConstruction {
  return {
    points: state.points.map((point) => ({ ...point })),
    helpers: state.helpers.map((helper) => ({ ...helper })) as ConstructionHelper[],
    diagonals: state.diagonals.map(([a, b]) => [a, b]),
    conditions: state.conditions.map((condition) => ({ ...condition })) as ConstructionCondition[],
    pose: { normal: [...state.pose.normal], offset: state.pose.offset },
    ...(state.second === undefined ? {} : { second: state.second }),
    ...(state.linked === undefined
      ? {}
      : {
          linked: {
            conditions: state.linked.conditions.map((condition) => ({ ...condition })) as ConstructionCondition[],
            pose: { normal: [...state.linked.pose.normal], offset: state.linked.pose.offset },
            third: state.linked.third,
          },
        }),
  };
}

export interface ConstructionRequest {
  readonly shape: ConstructionShape;
  readonly construction: PlaneConstruction;
  /** The export's scale: with it the section to cut and its outlines in millimetres come too. */
  readonly scale?: PhysicalScale | undefined;
}

/** A section's plane, by its stable index: 0 the first, 1 the second (parallel, or through the shared generatrix), 2 the closing. */
export interface ResolvedPlane {
  readonly index: 0 | 1 | 2;
  readonly pose: Pose;
}

export interface ConstructionResult {
  readonly solid: ConstructionSolid;
  readonly state: ConstructionState;
  readonly points: readonly NamedPoint[];
  readonly helpers: readonly { readonly id: string; readonly geometry: HelperGeometry | undefined }[];
  readonly resolution: Resolution;
  readonly status: ConstructionStatus;
  readonly freedom: Freedom | undefined;
  /** The second section's own resolution and status, of two through a generatrix. */
  readonly linked:
    | {
        readonly resolution: Resolution;
        readonly status: ConstructionStatus;
        readonly construction: LinkedConstruction | undefined;
      }
    | undefined;
  /** The planes as they are now, by section index, while the first is solved. */
  readonly planes: readonly ResolvedPlane[];
  /** Millimetres per unit of the construction frame, with a scale. */
  readonly frameScaleMm: number | undefined;
  /** The solid's section to cut, without connector or plate, with a scale; or why there is none. */
  readonly section: Section | undefined;
  readonly sectionProblem: SectionProblem | undefined;
  /** Each plane's outline on the solid as it is cut, in millimetres, by section index. */
  readonly outlines: readonly (readonly Vec[])[];
}

/** Everything a construction resolves to: from the figure and the construction alone, without any meshes. */
export function resolveConstruction(request: ConstructionRequest): ConstructionResult {
  const state = constructionStateOf(request.shape, request.construction);
  return resolvedState(request.shape, state, request.scale);
}

/** The same for a state already on its solid, as an interactive caller keeps it. */
export function resolvedState(
  shape: ConstructionShape,
  state: ConstructionState,
  scale: PhysicalScale | undefined,
): ConstructionResult {
  const resolution = resolve(state);
  const status = statusOf(state, resolution);
  const points = namedPoints(state);
  const helpers = state.helpers.map((helper) => ({
    id: helper.id,
    geometry:
      helperProblem(state.solid, draftOf(helper), points) === undefined ? helperGeometry(state.solid, helper, points) : undefined,
  }));
  const view = state.linked === undefined ? undefined : (sectionView(state, 1) as ConstructionState);
  const linkedResolution = view === undefined ? undefined : resolve(view);
  const construction = view === undefined ? undefined : linkedConstructionOf(state);
  const planes: ResolvedPlane[] = [];
  if (resolution.status === 'solved') {
    planes.push({ index: 0, pose: resolution.pose });
    if (construction !== undefined) {
      planes.push({ index: 1, pose: construction.poses[1] });
      if (construction.closing !== undefined) planes.push({ index: 2, pose: construction.closing });
    } else if (state.second !== undefined) {
      planes.push({ index: 1, pose: secondPoseOf(state.solid, resolution.pose, state.second) });
    }
  }
  const cut = scale === undefined ? undefined : constructedSectionOf(shape, scale, state);
  const section = cut !== undefined && 'section' in cut ? cut.section : undefined;
  return {
    solid: state.solid,
    state,
    points,
    helpers,
    resolution,
    status,
    freedom: resolution.status === 'solved' ? freedomOf(state.solid, resolution) : undefined,
    linked:
      view === undefined || linkedResolution === undefined
        ? undefined
        : { resolution: linkedResolution, status: statusOf(view, linkedResolution), construction },
    planes,
    frameScaleMm: scale === undefined ? undefined : frameScaleMm(shape, scale),
    section,
    sectionProblem: cut !== undefined && 'problem' in cut ? cut.problem : undefined,
    outlines: section === undefined || scale === undefined ? [] : outlinesOf(shape, scale, section),
  };
}

/** The outlines, or none where the solid does not take a plane: never a thrown error for a preview. */
function outlinesOf(shape: ConstructionShape, scale: PhysicalScale, section: Section): (readonly Vec[])[] {
  try {
    return sectionOutlines(shape, scale, section);
  } catch {
    return [];
  }
}
