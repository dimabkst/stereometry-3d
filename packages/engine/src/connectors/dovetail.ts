import {
  DOVETAIL_CLEARANCE_LIMITS,
  type DovetailConnector,
  type DovetailEntrance,
  type PhysicalScale,
} from '@stereometry-3d/schema';
import type { Vec2 as KernelVec2, Vec3 as KernelVec3, Manifold, Mat4 } from 'manifold-3d';
import { ConnectorVerificationError, GeometryError } from '../errors.ts';
import type { GeometryKernel } from '../kernel.ts';
import { cross, dot, type Vec3 } from '../mesh.ts';
import type { Track } from '../scope.ts';
import type { Vec2 } from '../shapes/polygon.ts';
import { type ConnectorFeasibility, connectorFeasibility } from './bounds.ts';
import {
  type AxisParallelCylinderSection,
  type BallHorizontalSection,
  type BoxSection,
  ballPointWall,
  CONNECTOR_MIN_WALL_MM,
  type ConeObliqueSection,
  type ConeParallelSection,
  type ConeVerticalSection,
  type CylinderFaceSection,
  connectorVolumeTolerance,
  cutTypeOf,
  type FacetedSection,
  facesOfPart,
  framePoint,
  insideEnvelope,
  isFaceted,
  isPlateSection,
  lateralWall,
  middleOf,
  type ObliqueCylinderSection,
  type ParallelCylinderSection,
  pointWall,
  type SectionedShape,
  type SectionFrame,
  type SolidCut,
  type SolidFace,
  type SolidSection,
  satisfies,
  solidCut,
  type VerticalCylinderSection,
} from './frame.ts';

/**
 * Initial experimental proportions for print trials, relative to the longest dimension M of the assembled model and the
 * size multiplier k: the tongue's height h = 0,025·M·k normal to the cut and its root width b = 0,075·M·k in the cut;
 * the head is B = b + 2h wide, so that both flanks lean outwards at 45°. At M = 80 mm and k = 1: 2, 6 and 10 mm.
 */
export const DOVETAIL_PROPORTIONS = { height: 0.025, rootWidth: 0.075 } as const;

/**
 * Conservative thresholds for first trials with a 0,4 mm nozzle, not a strength guarantee: the tongue's height, its
 * narrowest width (the neck at the cut), every load-bearing wall of the parts, the undercut that keeps the head behind
 * the groove's neck on each side once the clearance is taken up, and the straight working length of the tongue after
 * its lead-in chamfer. The last has no established project value; it takes the wall's 1,2 mm as an experimental
 * minimum feature.
 */
export const DOVETAIL_MINIMUMS_MM = {
  tongueHeight: 1.2,
  neckWidth: 2.4,
  wall: CONNECTOR_MIN_WALL_MM,
  undercut: 0.4,
  straightLength: CONNECTOR_MIN_WALL_MM,
} as const;

/** How far the tongue reaches into the lower part below the cut, so that the union does not rest on coplanar faces. */
export const DOVETAIL_ROOT_OVERLAP_MM = 0.2;

/** The lead-in chamfer at the tongue's entering end, relative to its height. */
export const DOVETAIL_LEAD_IN_RELATIVE = 0.25;

/** How far beyond the upper part the groove's sweep ends, so that its entrance opens cleanly to the outside. */
export const DOVETAIL_EXIT_MARGIN_MM = 1;

/**
 * The section's frame for the dovetail; u is the sliding direction. The groove opens towards −u and is closed by the stop at
 * +u: with d = −u pointing from the seated tongue towards the entrance in the part with the groove, the tongue's part
 * withdraws relative to it along +d and is inserted along −d; holding the tongue still, the part with the groove moves the
 * other way. The standard entrance of a vertical or oblique cut is at its upper end, so u points downhill; the opposite one
 * turns u, and v = u × n with it, over. The plane, its normal n and the parts' roles stay as they are.
 */
export type DovetailFrame = SectionFrame;

/** A constraint of the connection with its measured value; an issue when that value falls short of its minimum. */
export interface DovetailIssue {
  readonly code:
    | 'tongue-too-low'
    | 'neck-too-narrow'
    | 'undercut-lost'
    | 'tongue-too-short'
    | 'groove-wall-thin'
    | 'stop-thin'
    | 'backing-thin'
    | 'base-thin'
    | 'middle-thin';
  /** Beside a section plate, which part's groove it concerns; the plate carries both tongues. */
  readonly part?: 'lower' | 'upper';
  readonly valueMm: number;
  readonly minimumMm: number;
}

/**
 * One face of a section plate with its tongue, and the part whose groove that tongue slides in: the interface's own frame,
 * with n from the plate into the part and the plan's u, and how far that part slides along +u to come off.
 */
export interface DovetailInterface {
  readonly part: 'lower' | 'upper';
  readonly frame: DovetailFrame;
  readonly exitDistance: number;
}

export interface DovetailPlan {
  readonly type: 'dovetail';
  /** Which end the groove opens at, as chosen; `frame` turns it into directions. */
  readonly entrance: DovetailEntrance;
  readonly frame: DovetailFrame;
  /** h, b and B of the tongue, in millimetres. */
  readonly height: number;
  readonly rootWidth: number;
  readonly headWidth: number;
  /** The tongue's length along u, centred on the section. */
  readonly length: number;
  readonly clearance: number;
  readonly leadIn: number;
  /** The tongue's cross-section in (v, n), counter-clockwise, including the root overlap below the cut. */
  readonly tongueProfile: readonly Vec2[];
  /** The tongue's profile offset by the clearance normal to every edge: the cross-section of the groove. */
  readonly grooveProfile: readonly Vec2[];
  /**
   * How far the tongue travels along −u relative to the upper part, from the assembled position until it is entirely
   * outside the upper part; equally, how far the upper part slides along +u to come off.
   */
  readonly exitDistance: number;
  /** The free movement of the engaged upper part along n: the flank clearance measured along n, c·√2. */
  readonly normalPlay: number;
  /** On each side, how far the head reaches beyond the groove's neck: what keeps the parts together along n. */
  readonly undercut: number;
  /**
   * With a section plate: both of its faces, lower first, each with a tongue of these dimensions; `frame` and `exitDistance`
   * are then the upper interface's. Absent without a plate, where the tongue stands on the lower part.
   */
  readonly interfaces?: readonly DovetailInterface[];
  readonly issues: readonly DovetailIssue[];
}

const scaleVec = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor];
/** The convex hull of the points; manifold-3d's typings ask for mutable tuples. */
const hullOf = (kernel: GeometryKernel, points: readonly Vec3[]): Manifold =>
  kernel.Manifold.hull(points.map((point) => [...point] as KernelVec3));

/** h, b and B in millimetres for the multiplier k and the assembled model's longest dimension M. */
export function dovetailProfileMm(sizeFactor: number, longestDimensionMm: number) {
  return dovetailProfileOfHeight(DOVETAIL_PROPORTIONS.height * longestDimensionMm * sizeFactor);
}

/** b = 3h and B = b + 2h for the tongue's height h. */
export function dovetailProfileOfHeight(height: number) {
  const rootWidth = (DOVETAIL_PROPORTIONS.rootWidth / DOVETAIL_PROPORTIONS.height) * height;
  return { height, rootWidth, headWidth: rootWidth + 2 * height };
}

/**
 * The cross-section in (v, n), counter-clockwise: root width b at the cut, n = 0, widening by 45° on each side to the
 * head width B at n = h. The flanks continue below the cut by the root overlap, which keeps the polygon convex.
 */
function tongueProfileOf(height: number, rootWidth: number, overlap: number): Vec2[] {
  const root = rootWidth / 2;
  return [
    [-(root - overlap), -overlap],
    [root - overlap, -overlap],
    [root + height, height],
    [-(root + height), height],
  ];
}

/**
 * Moves each edge of a convex counter-clockwise polygon outwards by its distance, measured normal to the edge, and
 * joins neighbouring edges at the intersection of their lines: a physical offset of sloped edges too, not a scaling.
 */
export function offsetConvexPolygon(points: readonly Vec2[], distances: readonly number[]): Vec2[] {
  const lines = points.map(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length] as Vec2;
    const edge = Math.hypot(nextX - x, nextY - y);
    const normal: Vec2 = [(nextY - y) / edge, -(nextX - x) / edge];
    return { normal, offset: normal[0] * x + normal[1] * y + (distances[index] as number) };
  });
  return lines.map((line, index) => {
    const previous = lines[(index + lines.length - 1) % lines.length] as typeof line;
    const [[a, b], [c, d]] = [previous.normal, line.normal];
    const determinant = a * d - b * c;
    return [(previous.offset * d - line.offset * b) / determinant, (a * line.offset - c * previous.offset) / determinant];
  });
}

/** Whether every turn of the counter-clockwise polygon is strictly to the left. */
export function isStrictlyConvex(points: readonly Vec2[]): boolean {
  return points.every(([x0, y0], index) => {
    const [x1, y1] = points[(index + 1) % points.length] as Vec2;
    const [x2, y2] = points[(index + 2) % points.length] as Vec2;
    return (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1) > 0;
  });
}

/** The physical dimensions that the constraints read, in millimetres. */
export interface DovetailDimensions {
  /** h, normal to the cut; b and B follow from it. */
  readonly height: number;
  /** The tongue's length along u, centred on the section. */
  readonly length: number;
  /** c, between each pair of mating surfaces. */
  readonly clearance: number;
  /** Which end of the slide axis the groove opens at; `standard` unless given. */
  readonly entrance?: DovetailEntrance;
}

/**
 * The groove's extent, from the implemented profiles: the tongue offset by c normal to each edge. The 45° flanks move
 * by c·√2 across, so the groove is b/2 + c·√2 wide on each side at the cut, and its top corners, at n = h + c, lie
 * b/2 + h + c·(1 + √2) from the centre plane; the tests compare both with the offset polygon.
 */
function grooveExtent({ height, clearance }: DovetailDimensions) {
  const { rootWidth, headWidth } = dovetailProfileOfHeight(height);
  return {
    neckHalfWidth: rootWidth / 2 + clearance * Math.SQRT2,
    halfWidth: headWidth / 2 + clearance * (1 + Math.SQRT2),
    top: height + clearance,
  };
}

/**
 * Every construction constraint of the dovetail, satisfied or not, always the same ones in the same order for a cut, so
 * that the bounds of each dimension can be solved from them (see `dovetailFeasibility`).
 *
 * - The tongue is at least 1,2 mm high and 2,4 mm wide at its neck.
 * - The undercut B/2 − (b/2 + c·√2) = h − c·√2 keeps at least 0,4 mm on each side once the clearance is taken up.
 * - After its lead-in chamfer the tongue keeps a straight working length L − 0,25·h of at least 1,2 mm.
 * - The walls around the groove keep 1,2 mm, see `parallelWalls`, `verticalWalls`, `obliqueWalls` and `coneWalls`; they are
 *   measured for the chosen entrance, with the stop at the other end, where the material may differ.
 *
 * Each value is concave in h, L and c, which the bounds rely on.
 */
export function dovetailChecks(section: SolidSection, dimensions: DovetailDimensions): DovetailIssue[] {
  const { height, length } = dimensions;
  const { rootWidth, headWidth } = dovetailProfileOfHeight(height);
  const groove = grooveExtent(dimensions);
  const { tongueHeight, neckWidth, undercut, straightLength } = DOVETAIL_MINIMUMS_MM;
  return [
    { code: 'tongue-too-low', valueMm: height, minimumMm: tongueHeight },
    { code: 'neck-too-narrow', valueMm: rootWidth, minimumMm: neckWidth },
    { code: 'undercut-lost', valueMm: headWidth / 2 - groove.neckHalfWidth, minimumMm: undercut },
    { code: 'tongue-too-short', valueMm: length - DOVETAIL_LEAD_IN_RELATIVE * height, minimumMm: straightLength },
    ...wallsOf(section, dimensions, groove),
    ...middleWalls(section, groove),
  ];
}

/**
 * Between two parallel planes the middle part takes the groove of the plane below it, h + c deep, and the tongue of the plane
 * above it, whose root reaches into it by the root overlap: what remains between them keeps one wall.
 */
function middleWalls(section: SolidSection, groove: ReturnType<typeof grooveExtent>): DovetailIssue[] {
  const middle = middleOf(section);
  if (middle === undefined) return [];
  const value = middle.thickness - groove.top - DOVETAIL_ROOT_OVERLAP_MM;
  return [{ code: 'middle-thin', valueMm: value, minimumMm: DOVETAIL_MINIMUMS_MM.wall }];
}

/**
 * The walls of the groove for its entrance. A cylinder's parallel and vertical cuts and a ball's horizontal one are symmetric
 * under the half turn that swaps the two ends of the slide axis, about the cut's normal through the section's centroid, so that
 * their walls are the same for either entrance; the others are measured on the faces, towards the actual stop.
 */
function wallsOf(
  section: SolidSection,
  dimensions: DovetailDimensions,
  groove: ReturnType<typeof grooveExtent>,
): DovetailIssue[] {
  const towardsStop = stopAlongSection(section, dimensions.entrance);
  switch (section.type) {
    case 'parallel-to-bases':
      return parallelWalls(section, dimensions, groove);
    case 'vertical':
      return verticalWalls(section, dimensions, groove);
    case 'oblique':
      return obliqueWalls(section, dimensions, groove, towardsStop);
    case 'ball-horizontal':
      return ballWalls(section, dimensions, groove, towardsStop);
    case 'cone-parallel':
    case 'cone-vertical':
    case 'cone-oblique':
      return coneWalls(section, dimensions, groove, towardsStop);
    case 'cylinder-face':
    case 'axis-parallel':
    case 'box-section':
      return coneWalls(section, dimensions, groove, towardsStop);
    case 'cone-plate':
      return (['upper', 'lower'] as const).flatMap((part) => plateInterfaceWalls(section.interfaces[part], part, dimensions));
    case 'ball-plate':
      return (['upper', 'lower'] as const).flatMap((part) => plateInterfaceWalls(section.interfaces[part], part, dimensions));
    case 'cylinder-plate':
      return (['upper', 'lower'] as const).flatMap((part) => plateInterfaceWalls(section.interfaces[part], part, dimensions));
    case 'box-plate':
      return (['upper', 'lower'] as const).flatMap((part) => plateInterfaceWalls(section.interfaces[part], part, dimensions));
  }
}

/**
 * The walls of one part's groove beside a section plate: those of the solid's cut at the plate's face, in the interface's own
 * frame, towards that interface's stop; a cylinder's are read off its faces as a cone's are, since the face may meet a base. The
 * tongue's root lies in the plate, which is solid across its whole thickness, so no part keeps material under it.
 */
function plateInterfaceWalls(
  section:
    | ConeParallelSection
    | ConeVerticalSection
    | ConeObliqueSection
    | BallHorizontalSection
    | CylinderFaceSection
    | BoxSection,
  part: 'lower' | 'upper',
  dimensions: DovetailDimensions,
): DovetailIssue[] {
  const groove = grooveExtent(dimensions);
  const towardsStop = stopAlongSection(section, dimensions.entrance);
  const walls =
    section.type === 'ball-horizontal'
      ? ballWalls(section, dimensions, groove, towardsStop)
      : coneWalls(section, dimensions, groove, towardsStop);
  return walls.filter(({ code }) => code !== 'base-thin').map((issue) => ({ ...issue, part }));
}

/**
 * Around the groove's closed end at u = L/2 + c, its top corners stay at least 1,2 mm inside the polygon's inscribed
 * circle, measured radially from the section's centre moved by an oblique cylinder's lean at the groove's top. These
 * corners are the groove's farthest points beyond the entrance, so the walls beside the engaged groove and the stop
 * behind it are at least as thick; the open channel towards the entrance is intentional. For a right cylinder this is
 * L ≤ 2·(√((R − w)² − A²) − c), with A the groove's half width at its top and R the inscribed radius. Over the groove
 * the upper part keeps 1,2 mm, under the tongue's root overlap the lower part too.
 */
function parallelWalls(
  { inradius, leanAcross, lowerThickness, upperThickness }: ParallelCylinderSection,
  { length, clearance }: DovetailDimensions,
  groove: ReturnType<typeof grooveExtent>,
): DovetailIssue[] {
  const { wall } = DOVETAIL_MINIMUMS_MM;
  const corner = Math.hypot(length / 2 + clearance, groove.halfWidth + leanAcross * groove.top);
  return [
    { code: 'groove-wall-thin', valueMm: inradius - corner, minimumMm: wall },
    { code: 'backing-thin', valueMm: upperThickness - groove.top, minimumMm: wall },
    { code: 'base-thin', valueMm: lowerThickness - DOVETAIL_ROOT_OVERLAP_MM, minimumMm: wall },
  ];
}

/**
 * The tongue and the engaged groove are convex prisms along the vertical sliding direction, so their corners bound
 * them (see `lateralWall`). The farthest corners from the leaning axis lie at the closed end, L/2 + c from the centroid
 * along u, where the lean has moved the section by lean·(L/2 + c): those at the cut with the groove's neck, and those at
 * the groove's top. Above the seated tongue the channel may leave the section through the side of a strongly leaning
 * cylinder: that opening lies above the tongue, as an entrance must, and its walls taper off like the ones at any
 * entrance. Below the closed end the stop keeps 1,2 mm to the lower base; the tongue is centred, so that its other end
 * stays further than that from the upper base. Behind the tongue's root overlap part A keeps 1,2 mm as well.
 */
function verticalWalls(
  section: VerticalCylinderSection,
  { height, length, clearance }: DovetailDimensions,
  groove: ReturnType<typeof grooveExtent>,
): DovetailIssue[] {
  const { wall } = DOVETAIL_MINIMUMS_MM;
  const { offset, lean } = section;
  const reachOf = (halfWidth: number, end: number) => halfWidth + lean * end;
  const closedEnd = length / 2 + clearance;
  const { rootWidth } = dovetailProfileOfHeight(height);
  return [
    {
      code: 'groove-wall-thin',
      valueMm: Math.min(
        lateralWall(section, reachOf(groove.neckHalfWidth, closedEnd), offset),
        lateralWall(section, reachOf(groove.halfWidth, closedEnd), offset + groove.top),
      ),
      minimumMm: wall,
    },
    { code: 'stop-thin', valueMm: section.height / 2 - closedEnd, minimumMm: wall },
    {
      code: 'base-thin',
      valueMm: lateralWall(
        section,
        reachOf(rootWidth / 2 - DOVETAIL_ROOT_OVERLAP_MM, length / 2),
        offset - DOVETAIL_ROOT_OVERLAP_MM,
      ),
      minimumMm: wall,
    },
  ];
}

/**
 * The engaged groove is a convex prism along u, so its corners at both ends bound its walls, across its full width at the
 * cut and at its top; an oblique section need not be symmetric about its centroid, so the seated tongue's end towards the
 * entrance counts as well. Beyond that end the channel runs to its entrance, where its walls taper off as at any entrance.
 * Faces ahead of the closed end, which the stop rests on, are told apart from the others. Behind the tongue's root overlap,
 * part A keeps 1,2 mm at both ends, the faces being those of its own side. `towardsStop` is the sign of the stop along the
 * section's u, which points uphill.
 */
function obliqueWalls(
  section: ObliqueCylinderSection,
  { height, length, clearance }: DovetailDimensions,
  groove: ReturnType<typeof grooveExtent>,
  towardsStop: 1 | -1,
): DovetailIssue[] {
  const { wall } = DOVETAIL_MINIMUMS_MM;
  const closedEnd = towardsStop * (length / 2 + clearance);
  const openEnd = -towardsStop * (length / 2);
  const corners = (along: number) => [...neckCorners(along, groove), ...topCorners(along, groove)];
  const faces = facesOfPart(section, 'positive');
  const ahead = faces.filter((face) => towardsStop * face.alongU > 0);
  const beside = faces.filter((face) => towardsStop * face.alongU <= 0);
  return [
    {
      code: 'groove-wall-thin',
      valueMm: Math.min(wallOf(corners(openEnd), faces), wallOf(corners(closedEnd), beside)),
      minimumMm: wall,
    },
    { code: 'stop-thin', valueMm: wallOf(corners(closedEnd), ahead), minimumMm: wall },
    { code: 'base-thin', valueMm: rootWall(section, length, height), minimumMm: wall },
  ];
}

/**
 * Read off the faces, for a cone and for a cylinder's cut beside a section plate, which may meet a base or reach past the axis.
 * The cone narrows above the cut, or upwards along a vertical one, so the expanded groove can run out of material although
 * the tongue's footprint fits in the section. The engaged groove is a convex prism along u, so that its corners at the
 * closed end and at the seated tongue's end towards the entrance bound it: at its top they measure the material behind
 * it, at the cut the side walls, and ahead of the closed end the stop. An oblique cone is not symmetric across the groove,
 * so that both sides count. `towardsStop` is the sign of the stop along the section's u.
 *
 * Towards the entrance the channel leaves the cone beyond the tongue, the one opening meant to exist, which a vertical cut
 * shows as a notch where the narrowing cone gets thinner than the groove. That leaves nothing floating: what remains of
 * the convex part is the union of the convex pieces beyond the groove's flanks, beyond its top and beyond its closed end,
 * and the first three each meet the last at the closed end's corners, which these walls keep inside the part.
 */
function coneWalls(
  section:
    | ConeParallelSection
    | ConeVerticalSection
    | ConeObliqueSection
    | CylinderFaceSection
    | AxisParallelCylinderSection
    | BoxSection,
  { height, length, clearance }: DovetailDimensions,
  groove: ReturnType<typeof grooveExtent>,
  towardsStop: 1 | -1,
): DovetailIssue[] {
  const { wall } = DOVETAIL_MINIMUMS_MM;
  const closedEnd = towardsStop * (length / 2 + clearance);
  const openEnd = -towardsStop * (length / 2);
  const faces = facesOfPart(section, 'positive');
  const ahead = faces.filter((face) => towardsStop * face.alongU > 0);
  const beside = faces.filter((face) => towardsStop * face.alongU <= 0);
  return [
    {
      code: 'groove-wall-thin',
      valueMm: Math.min(wallOf(neckCorners(openEnd, groove), faces), wallOf(neckCorners(closedEnd, groove), beside)),
      minimumMm: wall,
    },
    {
      code: 'stop-thin',
      valueMm: wallOf([...neckCorners(closedEnd, groove), ...topCorners(closedEnd, groove)], ahead),
      minimumMm: wall,
    },
    {
      code: 'backing-thin',
      valueMm: Math.min(wallOf(topCorners(openEnd, groove), faces), wallOf(topCorners(closedEnd, groove), beside)),
      minimumMm: wall,
    },
    { code: 'base-thin', valueMm: rootWall(section, length, height), minimumMm: wall },
  ];
}

/**
 * A ball curves in above and below the cut, so the section's radius says nothing about the groove's top. The engaged groove
 * is a convex prism, so that its corners at the closed end and at the seated tongue's end bound it, measured to the sphere
 * inside the polyhedron: at the closed end the stop, at the other end the side walls at the cut and the roof at the groove's
 * top. Behind the tongue's root overlap, the lower part keeps 1,2 mm as well. Towards the entrance the channel leaves the
 * ball beyond the tongue, the one opening meant to exist; the other pieces each meet the stop's material at the closed
 * end's corners, as in a cone, so that nothing comes loose.
 */
function ballWalls(
  section: BallHorizontalSection,
  { height, length, clearance }: DovetailDimensions,
  groove: ReturnType<typeof grooveExtent>,
  towardsStop: 1 | -1,
): DovetailIssue[] {
  const { wall } = DOVETAIL_MINIMUMS_MM;
  const closedEnd = towardsStop * (length / 2 + clearance);
  const openEnd = -towardsStop * (length / 2);
  const wallOfCorners = (points: readonly FramePosition[]) =>
    Math.min(...points.map(([along, across, normal]) => ballPointWall(section, along, across, normal)));
  const root = dovetailProfileOfHeight(height).rootWidth / 2 - DOVETAIL_ROOT_OVERLAP_MM;
  const rootCorners = [length / 2, -length / 2].map((along): FramePosition => [along, root, -DOVETAIL_ROOT_OVERLAP_MM]);
  return [
    { code: 'groove-wall-thin', valueMm: wallOfCorners(neckCorners(openEnd, groove)), minimumMm: wall },
    {
      code: 'stop-thin',
      valueMm: wallOfCorners([...neckCorners(closedEnd, groove), ...topCorners(closedEnd, groove)]),
      minimumMm: wall,
    },
    { code: 'backing-thin', valueMm: wallOfCorners(topCorners(openEnd, groove)), minimumMm: wall },
    { code: 'base-thin', valueMm: wallOfCorners(rootCorners), minimumMm: wall },
  ];
}

type FramePosition = readonly [along: number, across: number, normal: number];

/** The groove's corners at the cut, at this position along u. */
const neckCorners = (along: number, { neckHalfWidth }: ReturnType<typeof grooveExtent>): FramePosition[] => [
  [along, neckHalfWidth, 0],
  [along, -neckHalfWidth, 0],
];

/** The groove's corners at its top, at this position along u. */
const topCorners = (along: number, { halfWidth, top }: ReturnType<typeof grooveExtent>): FramePosition[] => [
  [along, halfWidth, top],
  [along, -halfWidth, top],
];

/** The least wall from these points to these faces. */
const wallOf = (points: readonly FramePosition[], faces: readonly SolidFace[]): number =>
  Math.min(...faces.flatMap((face) => points.map(([along, across, normal]) => pointWall(face, along, across, normal))));

/** What the part under the tongue keeps behind its root overlap, at both ends of the tongue, to that part's own faces. */
function rootWall(section: FacetedSection, length: number, height: number): number {
  const root = dovetailProfileOfHeight(height).rootWidth / 2 - DOVETAIL_ROOT_OVERLAP_MM;
  const corners = [length / 2, -length / 2].flatMap((along): FramePosition[] => [
    [along, root, -DOVETAIL_ROOT_OVERLAP_MM],
    [along, -root, -DOVETAIL_ROOT_OVERLAP_MM],
  ]);
  return wallOf(corners, facesOfPart(section, 'negative'));
}

/** The settings in millimetres: h from M, and L as its percentage of the section's span 2·halfSpan along u. */
export function dovetailDimensions(
  connector: DovetailConnector,
  longestDimensionMm: number,
  halfSpanMm: number,
): DovetailDimensions {
  return {
    height: dovetailProfileMm(connector.sizeFactor, longestDimensionMm).height,
    length: (connector.lengthPercent / 100) * 2 * halfSpanMm,
    clearance: connector.clearanceMm,
    entrance: connector.entrance ?? 'standard',
  };
}

/** Whether the cut is horizontal, so that its slide axis has no upper and lower end; its two sides are then named by u. */
export const isHorizontalCut = (section: SolidSection): boolean => {
  const type = cutTypeOf(section);
  return (
    type === 'parallel-to-bases' ||
    type === 'cone-parallel' ||
    type === 'ball-horizontal' ||
    ((section.type === 'box-section' || section.type === 'box-plate') && Math.abs(section.frame.n[2]) > 1 - 1e-9)
  );
};

const VERTICAL: Vec3 = [0, 0, 1];

/**
 * The direction from the seated tongue towards the entrance, d, in the model's own coordinates, whatever the camera, the
 * preview or the print orientation: on a cut that is not horizontal, the end of the section's stable slide axis u that rises
 * along the model's vertical for the standard entrance, and the other one for the opposite entrance; on a horizontal cut, −u
 * for the standard entrance and +u for the opposite one.
 */
export function dovetailEntranceDirection(section: SolidSection, entrance: DovetailEntrance = 'standard'): Vec3 {
  const { u } = section.frame;
  const standard = isHorizontalCut(section) || dot(u, VERTICAL) < 0 ? scaleVec(u, -1) : u;
  return entrance === 'opposite' ? scaleVec(standard, -1) : standard;
}

/** The sign of the stop along the section's u: the end opposite the entrance. */
const stopAlongSection = (section: SolidSection, entrance: DovetailEntrance = 'standard'): 1 | -1 =>
  dot(dovetailEntranceDirection(section, entrance), section.frame.u) > 0 ? -1 : 1;

/** The frame the dovetail is built in, with u = −d towards the stop, see `DovetailFrame`. */
function dovetailFrame(section: SolidSection, entrance: DovetailEntrance = 'standard'): DovetailFrame {
  const { frame } = section;
  const u = scaleVec(dovetailEntranceDirection(section, entrance), -1);
  return { ...frame, u, v: cross(u, frame.n) };
}

/**
 * The dovetail of a cut cylinder, in millimetres of the built solid (lower base centred at the origin in z = 0, upper
 * base displaced by d along X): its frame, dimensions and the issues that rule it out. Pure, so that the interface can
 * explain a combination before anything is built.
 *
 * In a parallel cut the sliding direction u is perpendicular to the lean, +Y for every cylinder, so that the lean only
 * moves each section across the groove and the tongue's length runs along a full diameter. The groove opens towards −u
 * and is closed by a stop at +u: the upper part goes on by sliding along −u until the stop meets the tongue, which then
 * leaves the clearance c between them in the assembled position.
 *
 * In a vertical cut the same construction has u pointing down, whatever the lean: part A, with the tongue on it, comes
 * off by moving straight up, and is seated by moving down until the tongue meets the stop. The section reaches H/2
 * above the centroid, where a right cylinder's channel opens through the upper base.
 *
 * A ball's horizontal cut slides like a cylinder's parallel cut too. A cone's cut parallel to its base slides like one, with the stop at +u and the entrance at −u; its
 * vertical cut like a cylinder's, with part A coming off straight up, whatever the cone's lean; its oblique cut along the
 * plane, uphill, with the stop downhill, also through the apex.
 *
 * An oblique cut does the same along the plane: part A comes off uphill and is seated downhill, the entrance uphill and
 * the stop downhill, whatever the plane's direction. See `dovetailChecks` for the constraints.
 *
 * All of this describes the standard entrance. The opposite one reverses the slide axis alone: the groove then opens at the
 * other end, towards the base of a cone cut through its apex, say; its stop, its tongue's lead-in, the exit distance and the
 * walls follow, while the plane, n and the parts' roles stay. Each plan is built from the uncut parts.
 */
export function planDovetail(
  shape: SectionedShape,
  scale: PhysicalScale,
  cut: SolidCut,
  connector: DovetailConnector,
): DovetailPlan {
  const section = solidCut(shape, scale, cut);
  const dimensions = dovetailDimensions(connector, scale.longestDimensionMm, section.span / 2);
  const { height, length: tongueLength, clearance } = dimensions;
  const { rootWidth, headWidth } = dovetailProfileOfHeight(height);
  const tongueProfile = tongueProfileOf(height, rootWidth, DOVETAIL_ROOT_OVERLAP_MM);
  const exitOf = (grooved: SolidSection) =>
    grooveReach(grooved, dimensions) + tongueLength / 2 + clearance + DOVETAIL_EXIT_MARGIN_MM;
  // Both interfaces keep the middle plane's u, and with it the entrance's side, whichever way their n points.
  const interfaces = isPlateSection(section)
    ? (['lower', 'upper'] as const).map(
        (part): DovetailInterface => ({
          part,
          frame: dovetailFrame(section.interfaces[part], dimensions.entrance),
          exitDistance: exitOf(section.interfaces[part]),
        }),
      )
    : undefined;
  const upper = interfaces?.[1];
  return {
    type: 'dovetail',
    entrance: dimensions.entrance ?? 'standard',
    frame: upper?.frame ?? dovetailFrame(section, dimensions.entrance),
    height,
    rootWidth,
    headWidth,
    length: tongueLength,
    clearance,
    leadIn: DOVETAIL_LEAD_IN_RELATIVE * height,
    tongueProfile,
    grooveProfile: offsetConvexPolygon(tongueProfile, [clearance, clearance, clearance, clearance]),
    exitDistance: upper?.exitDistance ?? exitOf(section),
    normalPlay: clearance * Math.SQRT2,
    undercut: headWidth / 2 - grooveExtent(dimensions).neckHalfWidth,
    ...(interfaces === undefined ? {} : { interfaces }),
    issues: dovetailChecks(section, dimensions).filter((check) => !satisfies(check)),
  };
}

/** The plan seen from one interface of a section plate: its frame and exit distance, with the shared dimensions. */
export const interfacePlan = (plan: DovetailPlan, { frame, exitDistance }: DovetailInterface): DovetailPlan => ({
  ...plan,
  frame,
  exitDistance,
});

/**
 * How far the part with the groove reaches from the section's centre towards the chosen entrance, where the tongue slides:
 * half the span in a symmetric section of a cylinder; otherwise the part's actual extent within the groove's depth.
 */
function grooveReach(section: SolidSection, dimensions: DovetailDimensions): number {
  if (section.type === 'ball-horizontal') {
    // The ball is widest where the groove's layer comes closest to its centre.
    const [low, high] = [section.offset, section.offset + grooveExtent(dimensions).top];
    const nearest = low > 0 ? low : Math.min(high, 0);
    return Math.sqrt(section.radius ** 2 - Math.min(section.radius, Math.abs(nearest)) ** 2);
  }
  if (!isFaceted(section)) return section.span / 2;
  const towardsEntrance = stopAlongSection(section, dimensions.entrance) === 1 ? -1 : 1;
  return section.entranceReachWithin(grooveExtent(dimensions).top, towardsEntrance);
}

/** The dovetail's dimensions in millimetres, each solved for with the others fixed. */
export type DovetailParameter = 'height' | 'length' | 'clearance';

/**
 * Which values of each dimension the current cylinder, cut and other dimensions allow, from the same checks that
 * `planDovetail` applies. The search envelopes follow from the model and the minimum tongue height: a height from half
 * that minimum, where the profile is still a convex polygon, and a length up to the section's span; the clearance stays
 * within its calibration window, a policy for print trials rather than a geometric limit.
 */
export function dovetailFeasibility(
  shape: SectionedShape,
  scale: PhysicalScale,
  cut: SolidCut,
  connector: DovetailConnector,
): ConnectorFeasibility<DovetailParameter, DovetailIssue> {
  const section = solidCut(shape, scale, cut);
  const dimensions = dovetailDimensions(connector, scale.longestDimensionMm, section.span / 2);
  const lowest = DOVETAIL_MINIMUMS_MM.tongueHeight / 2;
  return connectorFeasibility((current) => dovetailChecks(section, current), dimensions, [
    {
      key: 'height',
      envelope: { min: lowest, max: Math.max(2 * section.radius, 2 * lowest) },
      value: dimensions.height,
      with: (current, height) => ({ ...current, height }),
    },
    {
      key: 'length',
      envelope: { min: 0, max: section.span },
      value: dimensions.length,
      with: (current, length) => ({ ...current, length }),
    },
    {
      key: 'clearance',
      envelope: DOVETAIL_CLEARANCE_LIMITS,
      value: dimensions.clearance,
      with: (current, clearance) => ({ ...current, clearance }),
    },
  ]);
}

const ring = (frame: DovetailFrame, profile: readonly Vec2[], along: number): Vec3[] =>
  profile.map(([across, normal]) => framePoint(frame, [along, across, normal]));

/**
 * The tongue's corners: its profile from −L/2 to L/2 − e, and at L/2 the profile inset by the lead-in e on the flanks
 * and the head, which chamfers the edges that enter the groove first. The root keeps its full width up to the end, so
 * the retaining profile is intact over the whole length but the chamfer.
 */
export function tonguePoints(plan: DovetailPlan): Vec3[] {
  const { frame, tongueProfile, length: tongueLength, leadIn } = plan;
  const inset = offsetConvexPolygon(tongueProfile, [0, -leadIn, -leadIn, -leadIn]);
  return [
    ...ring(frame, tongueProfile, -tongueLength / 2),
    ...ring(frame, tongueProfile, tongueLength / 2 - leadIn),
    ...ring(frame, inset, tongueLength / 2),
  ];
}

/**
 * The prism of a counter-clockwise profile in (v, n), along the frame's u from `from` back to `to`. It is extruded rather
 * than taken as a convex hull: at an arbitrary orientation manifold-3d's hull can lose volume between corners that lie on
 * one straight edge, which a sweep's positions do. The columns v, n, −u have determinant v·(n × −u) = v·(u × n) = 1.
 */
function prismAlongU(
  kernel: GeometryKernel,
  track: Track,
  { origin, u, v, n }: SectionFrame,
  profile: readonly Vec2[],
  from: number,
  to: number,
): Manifold {
  const local = track(
    kernel.Manifold.extrude(
      profile.map(([x, y]): KernelVec2 => [x, y]),
      from - to,
    ),
  );
  const start: Vec3 = [origin[0] + from * u[0], origin[1] + from * u[1], origin[2] + from * u[2]];
  return track(local.transform([...v, 0, ...n, 0, -u[0], -u[1], -u[2], 0, ...start, 1] as Mat4));
}

/**
 * The groove cutter: the tongue offset by the clearance (without the lead-in chamfer, which only enlarges the gap),
 * swept along −u from the assembled position until it is beyond the upper part, so the sweep is one prism from the
 * closed end to there. It reaches below the cut, so that no membrane is left over the entrance.
 */
export function grooveCutter(kernel: GeometryKernel, track: Track, plan: DovetailPlan): Manifold {
  const end = plan.length / 2 + plan.clearance;
  return prismAlongU(kernel, track, plan.frame, plan.grooveProfile, end, -end - plan.exitDistance);
}

export interface DovetailParts {
  readonly lower: Manifold;
  readonly upper: Manifold;
  readonly tongue: Manifold;
}

/**
 * A section plate's dovetail: a tongue on each face of the plate and the swept groove of each in the part beyond that face;
 * every object is tracked. The parts lie on opposite sides of the plate and slide only parallel to it, so either comes off
 * while the plate and the other part stay where they are.
 */
export function buildPlateDovetail(
  kernel: GeometryKernel,
  track: Track,
  parts: { readonly lower: Manifold; readonly upper: Manifold; readonly plate: Manifold },
  plan: DovetailPlan,
): { readonly lower: Manifold; readonly upper: Manifold; readonly plate: Manifold; readonly tongues: readonly Manifold[] } {
  if (plan.interfaces === undefined) throw new GeometryError('Expected the dovetail of a section plate.');
  if (!isStrictlyConvex(plan.tongueProfile) || !isStrictlyConvex(plan.grooveProfile)) {
    throw new GeometryError('The dovetail profile is not convex.');
  }
  let { lower, upper, plate } = parts;
  const tongues: Manifold[] = [];
  for (const face of plan.interfaces) {
    const seen = interfacePlan(plan, face);
    const tongue = track(hullOf(kernel, tonguePoints(seen)));
    tongues.push(tongue);
    plate = track(plate.add(tongue));
    const groove = grooveCutter(kernel, track, seen);
    if (face.part === 'lower') lower = track(lower.subtract(groove));
    else upper = track(upper.subtract(groove));
  }
  return { lower, upper, plate, tongues };
}

/** Adds the tongue to the lower part and cuts the swept groove from the upper part; every object is tracked. */
export function buildDovetail(
  kernel: GeometryKernel,
  track: Track,
  parts: { readonly lower: Manifold; readonly upper: Manifold },
  plan: DovetailPlan,
): DovetailParts {
  // The tongue's convex hull and the offset that gives the groove hold only for convex profiles.
  if (!isStrictlyConvex(plan.tongueProfile) || !isStrictlyConvex(plan.grooveProfile)) {
    throw new GeometryError('The dovetail profile is not convex.');
  }
  const tongue = track(hullOf(kernel, tonguePoints(plan)));
  return {
    lower: track(parts.lower.add(tongue)),
    upper: track(parts.upper.subtract(grooveCutter(kernel, track, plan))),
    tongue,
  };
}

/** How far past the free play the retention check lifts the upper part. */
const RETENTION_PROBE_MM = 0.05;

/**
 * Checks the built parts in three dimensions; throws ConnectorVerificationError naming the first failed check.
 *
 * - Each part is one connected solid.
 * - Neither part leaves the uncut cylinder: the tongue adds material only inside it.
 * - The assembled parts do not overlap.
 * - The groove has no opening but its entrance: up to the seated tongue's end it stays inside the uncut solid.
 * - The insertion path is clear: the tongue's full profile swept along −u over the whole exit distance, a prism that
 *   holds the chamfered end as well, does not meet the upper part; its end position lies outside the uncut upper part,
 *   so the entrance opens to the outside.
 * - The groove has a stop: the tongue moved along +u by the clearance and a little more meets the upper part.
 * - The undercut retains: the upper part lifted along n by the free play and a little more meets the lower part.
 */
export function verifyDovetail(
  kernel: GeometryKernel,
  track: Track,
  original: { readonly whole: Manifold; readonly upper: Manifold },
  built: DovetailParts,
  plan: DovetailPlan,
  longestDimensionMm: number,
): void {
  const tolerance = connectorVolumeTolerance(longestDimensionMm);
  const volume = (manifold: Manifold) => track(manifold).volume();
  const fail = (check: string): never => {
    throw new ConnectorVerificationError(check);
  };
  const { u, n } = plan.frame;
  for (const part of [built.lower, built.upper]) {
    const pieces = part.decompose();
    for (const piece of pieces) track(piece);
    if (pieces.length !== 1) fail('connected');
  }
  const envelope = insideEnvelope(track, original.whole, plan.frame);
  if (volume(built.lower.subtract(envelope)) > tolerance) fail('lower-inside-envelope');
  if (volume(built.upper.subtract(envelope)) > tolerance) fail('upper-inside-envelope');
  if (volume(built.lower.intersect(built.upper)) > tolerance) fail('no-overlap');
  const engaged = prismAlongU(kernel, track, plan.frame, plan.grooveProfile, plan.length / 2 + plan.clearance, -plan.length / 2);
  if (volume(engaged.subtract(envelope)) > tolerance) fail('single-entrance');
  const sweep = prismAlongU(kernel, track, plan.frame, plan.tongueProfile, plan.length / 2, -plan.length / 2 - plan.exitDistance);
  if (volume(sweep.intersect(built.upper)) > tolerance) fail('clear-path');
  const outside = track(built.tongue.translate(scaleVec(u, -plan.exitDistance)));
  if (volume(outside.intersect(original.upper)) > tolerance) fail('open-entrance');
  const pushed = track(built.tongue.translate(scaleVec(u, plan.clearance + RETENTION_PROBE_MM)));
  if (!(volume(pushed.intersect(built.upper)) > tolerance)) fail('stop');
  const lifted = track(built.upper.translate(scaleVec(n, plan.normalPlay + RETENTION_PROBE_MM)));
  if (!(volume(lifted.intersect(built.lower)) > tolerance)) fail('retention');
}
