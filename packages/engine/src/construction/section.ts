/**
 * The construction's planes as the solid's own sections, which the cutting, the connectors and the plates take: a polyhedron's
 * plane by its inclination, direction and position; a cylinder's or a cone's by how it stands to the solid — parallel to the
 * bases, across Y, parallel to the axis, through the apex, any other through its point of the axis's line — and two through a
 * shared generatrix by their angles. The conversion lives here only, between the construction frame and the millimetres of the
 * export's scale.
 */
import type { PhysicalScale, Section } from '@stereometry-3d/schema';
import { type BoxLikeShape, boxSection } from '../connectors/box.ts';
import {
  atLinkedPlane,
  atSecondPlane,
  cutOfSection,
  facetedCut,
  type PlaneCut,
  planeOfSection,
  roundExtentAlong,
  solidCut,
} from '../connectors/frame.ts';
import { roundDimensionsMm } from '../shapes/round.ts';
import type { ConstructionState, Pose } from './elements.ts';
import { linkedConstructionOf, sharedGeneratrixFields } from './linked.ts';
import { numbersOf, secondPoseOf } from './motion.ts';
import type { ConstructionShape } from './solid.ts';
import { resolve } from './solve.ts';
import { DEG, dot, type Vec } from './vector.ts';

// The roundoff of the solving, about 1e-14, is not passed on: values are kept to 12 decimals, so that a value given with as
// many comes back as given.
const tidy = (value: number) => Math.round(value * 1e12) / 1e12 + 0;
const degreesOf = (radians: number) => (((radians / DEG) % 360) + 360) % 360;

/** The plane signed as the specifications sign it: its normal towards +Z, or as it is where it is vertical. */
const specPose = (pose: Pose): Pose =>
  pose.normal[2] < -1e-12 ? { normal: [-pose.normal[0], -pose.normal[1], -pose.normal[2]], offset: -pose.offset } : pose;

type CylinderShape = Extract<ConstructionShape, { kind: 'cylinder' }>;
type ConeShape = Extract<ConstructionShape, { kind: 'cone' }>;

/** A single plane as the cylinder's own section. */
export function cylinderPlaneSection(
  shape: CylinderShape,
  pose: Pose,
): Extract<Section, { type: 'parallel-to-bases' | 'vertical' | 'axis-parallel' | 'oblique' }> {
  const { normal: n, offset: d } = specPose(pose);
  const axis: Vec = [shape.offsetRatio, 0, shape.heightRatio];
  const across = Math.hypot(n[0], n[1]);
  if (across < 1e-9) return { type: 'parallel-to-bases', positionPercent: tidy((100 * d) / shape.heightRatio) };
  if (Math.abs(dot(n, axis)) < 1e-9) {
    // Parallel to the axis: by the plane's own normal, ψ and ψ + 180° being one plane.
    const { normal: m, offset: e } = pose;
    // Across Y, n = (0, ±1, 0), the plane is the vertical one of a right or a leaning cylinder: y = offset.
    if (Math.abs(m[0]) < 1e-9) return { type: 'vertical', offsetPercent: tidy((100 * e) / m[1]) };
    return {
      type: 'axis-parallel',
      offsetPercent: tidy((100 * e) / across),
      directionDeg: tidy(degreesOf(Math.atan2(m[1], m[0]))),
    };
  }
  // n = (−sin α cos φ, −sin α sin φ, cos α) through the axis's point t·v: n·(t·v) = d.
  return {
    type: 'oblique',
    positionPercent: tidy((100 * d) / dot(n, axis)),
    inclinationDeg: tidy(Math.acos(Math.min(1, n[2])) / DEG),
    directionDeg: tidy(degreesOf(Math.atan2(-n[1], -n[0]))),
  };
}

/**
 * A single plane as the cone's own section, its apex S = (d, 0, h)·r: parallel to the base at its height; across Y, the cone's
 * vertical plane; through S, the plane through the apex, axial where it holds O too; parallel to SO otherwise, by its base-plane
 * line as a cylinder's; any other through its point of the line SO.
 */
export function conePlaneSection(
  shape: ConeShape,
  pose: Pose,
): Extract<Section, { type: 'parallel-to-bases' | 'vertical' | 'oblique' | 'oblique-apex' | 'axis-parallel' }> {
  const { normal: n, offset: d } = specPose(pose);
  const apex: Vec = [shape.offsetRatio, 0, shape.heightRatio];
  if (Math.hypot(n[0], n[1]) < 1e-9) return { type: 'parallel-to-bases', positionPercent: tidy((100 * d) / shape.heightRatio) };
  const { normal: m, offset: e } = pose;
  if (Math.abs(m[0]) < 1e-9 && Math.abs(m[2]) < 1e-9) return { type: 'vertical', offsetPercent: tidy((100 * e) / m[1]) };
  const angles = {
    inclinationDeg: tidy(Math.acos(Math.min(1, n[2])) / DEG),
    directionDeg: tidy(degreesOf(Math.atan2(-n[1], -n[0]))),
  };
  if (Math.abs(dot(n, apex) - d) < 1e-9) {
    return { type: 'oblique-apex', ...angles, ...(Math.abs(d) < 1e-9 ? { axial: true } : {}) };
  }
  const along = dot(n, apex);
  if (Math.abs(along) < 1e-9) {
    const across = Math.hypot(m[0], m[1]);
    return {
      type: 'axis-parallel',
      offsetPercent: tidy((100 * e) / across),
      directionDeg: tidy(degreesOf(Math.atan2(m[1], m[0]))),
    };
  }
  return { type: 'oblique', positionPercent: tidy((100 * d) / along), ...angles };
}

/** Why a construction gives no section to cut: its planes do not cut the solid. */
export type SectionProblem = { readonly code: 'no-section' };

/**
 * The construction's section of the solid, without its connector or plate: one plane, with the second parallel one where there
 * is one; or two through a shared generatrix with the closing plane where it is added; or why there is none.
 */
export function constructedSectionOf(
  shape: ConstructionShape,
  scale: PhysicalScale,
  state: ConstructionState,
): { readonly section: Section } | { readonly problem: SectionProblem } {
  if (state.linked !== undefined && shape.kind === 'cylinder') {
    const construction = linkedConstructionOf(state);
    if (construction === undefined || construction.problem !== undefined) return { problem: { code: 'no-section' } };
    const fields = sharedGeneratrixFields(construction, [shape.offsetRatio, 0, shape.heightRatio]);
    return {
      section: {
        type: 'shared-generatrix',
        generatrixDeg: tidy(fields.generatrixDeg),
        firstPlaneDeg: tidy(fields.firstPlaneDeg),
        dihedralDeg: tidy(fields.dihedralDeg),
        otherSide: fields.otherSide,
        third: state.linked.third,
      },
    };
  }
  const resolution = resolve(state);
  if (resolution.status !== 'solved' || resolution.contact.kind !== 'cut') return { problem: { code: 'no-section' } };
  if (shape.kind !== 'cylinder' && shape.kind !== 'cone') {
    const numbers = numbersOf(state.solid, resolution.pose);
    return {
      section: {
        type: 'inclined',
        inclinationDeg: numbers.inclination,
        directionDeg: numbers.direction,
        positionPercent: numbers.position,
        ...(state.second === undefined ? {} : { secondPositionPercent: state.second }),
      },
    };
  }
  const first = shape.kind === 'cone' ? conePlaneSection(shape, resolution.pose) : cylinderPlaneSection(shape, resolution.pose);
  if (state.second === undefined) return { section: first };
  // The second plane at its share of the polygonal solid's extent along the engine's normal, as the engine places it; the
  // construction's extent is the round solid's own, so its position is carried over through millimetres.
  const second = secondPoseOf(state.solid, resolution.pose, state.second);
  const plane = planeOfSection(solidCut(shape, scale, cutOfSection(first)));
  const radius = roundDimensionsMm(shape, scale).radius;
  const sign = dot(plane.normal, second.normal) < 0 ? -1 : 1;
  const offset = sign * second.offset * radius;
  const extent = roundExtentAlong(shape, scale, plane.normal);
  return { section: { ...first, secondPositionPercent: tidy((100 * (offset - extent.min)) / (extent.max - extent.min)) } };
}

/**
 * The outlines the section's planes have on the solid as it is cut, in millimetres, by section index: the first, the second
 * parallel one, or those through a shared generatrix and the closing one. A plane the solid does not take has none.
 */
export function sectionOutlines(shape: ConstructionShape, scale: PhysicalScale, section: Section): (readonly Vec[])[] {
  if (shape.kind !== 'cylinder' && shape.kind !== 'cone') {
    const box = section as Extract<Section, { type: 'inclined' }>;
    const cuts = box.secondPositionPercent === undefined ? [{ box }] : [{ box }, { box, atSecond: true as const }];
    return cuts.map((cut) => boxSection(shape as BoxLikeShape, scale, cut).contour as readonly Vec[]);
  }
  const planes =
    section.type === 'shared-generatrix'
      ? Array.from({ length: section.third ? 3 : 2 }, (_, index) => atLinkedPlane(section, index))
      : 'secondPositionPercent' in section && section.secondPositionPercent !== undefined
        ? [section, atSecondPlane(section)]
        : [section];
  // The outline the polygonal solid has in each plane, as it is cut.
  return planes.map((plane) => {
    const cut = cutOfSection(plane);
    if (plane.type !== 'shared-generatrix') return facetedCut(shape, scale, cut as PlaneCut).contour as readonly Vec[];
    const linked = solidCut(shape, scale, cut);
    return 'contour' in linked ? (linked.contour as readonly Vec[]) : [];
  });
}
