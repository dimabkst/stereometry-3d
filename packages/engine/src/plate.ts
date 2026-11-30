import type { Vec2 as KernelVec2, Vec3 as KernelVec3, Manifold } from 'manifold-3d';
import {
  CONSTRAINT_ROUNDOFF_MM,
  type FrameExtent,
  frameMatrix,
  framePoint,
  type PlateSection,
  type SectionFrame,
} from './connectors/frame.ts';
import { GeometryError } from './errors.ts';
import type { GeometryKernel } from './kernel.ts';
import type { Vec3 } from './mesh.ts';
import type { Track } from './scope.ts';
import { circularSegments } from './shapes/round.ts';

/**
 * The plate's corner radius, at most its margin: the rounded corner of a rectangle grown by m around a box then lies at
 * least m from the box, since a box corner sits (m − ρ)·√2 inside the arc's centre and ρ + (m − ρ)·√2 ≥ m. The inscribed
 * arc's polygon gives up at most MAX_CIRCLE_DEVIATION_MM of that.
 */
export const PLATE_CORNER_RADIUS_MM = 2;

/**
 * A corner of the plate's outline less its corner radius, in the frame's local (x, y) = (v, u): the centre of the corner's arc,
 * and the directions of the edges' outward normals it turns between, lo ≤ hi.
 */
export interface PlateCorner {
  readonly x: number;
  readonly y: number;
  readonly lo: number;
  readonly hi: number;
}

/**
 * A section plate as built and recorded, T/2 to either side of the cut's middle frame: a rounded rectangle, or for a solid with
 * named vertices the section polygon's rounded outline.
 */
export interface SectionPlateGeometry {
  readonly thickness: number;
  readonly margin: number;
  readonly cornerRadius: number;
  /** The cut's middle frame; the plate lies between −T/2 and T/2 along its n. */
  readonly frame: SectionFrame;
  /**
   * The outline's extent along the frame's u and v from its origin, as requested: the slab's own extent grown by the margin.
   * The plate is this outline, extruded, before the standing plane cuts it.
   */
  readonly outline: { readonly u: FrameExtent; readonly v: FrameExtent };
  /**
   * For a polygon plate, its outline as `polygonCorners` makes it, counter-clockwise; `outline` is then its extent. Absent for
   * a rounded rectangle.
   */
  readonly corners?: readonly PlateCorner[];
  /** The height of the plane the uncut solid stands on; the plate never reaches below it. */
  readonly standingLevel: number;
  /**
   * Whether the extruded outline would reach below the standing plane, which then cuts it off flat: the margin there is
   * smaller or none, everywhere else as requested. The solid stands on that plane, so the cut only takes plate outside it.
   */
  readonly clippedAtBase: boolean;
  /** The plate's actual extent along u and v from the origin, after that cut; the outline's own where nothing is cut. */
  readonly extent: { readonly u: FrameExtent; readonly v: FrameExtent };
  /**
   * Where the standing plane cuts the plate: the radius that rounds the two corners the cut makes at the ends of its flat
   * contact, the plate's own corner radius unless that would leave less than half of the contact flat; zero leaves them
   * sharp. Absent where nothing is cut.
   */
  readonly baseCornerRadius?: number;
}

type UnclippedPlate = Omit<SectionPlateGeometry, 'standingLevel' | 'clippedAtBase' | 'extent' | 'baseCornerRadius'>;

export function sectionPlateGeometry(section: PlateSection): SectionPlateGeometry {
  const { margin, slab, standingLevel } = section;
  const grown = ({ min, max }: FrameExtent): FrameExtent => ({ min: min - margin, max: max + margin });
  const cornerRadius = Math.min(PLATE_CORNER_RADIUS_MM, margin);
  const polygon =
    section.type === 'box-plate' && section.slabPoints !== undefined
      ? polygonCorners(section.slabPoints, section.frame, margin - cornerRadius)
      : undefined;
  const unclipped: UnclippedPlate = {
    thickness: 2 * section.halfThickness,
    margin,
    cornerRadius,
    frame: section.frame,
    outline:
      polygon === undefined
        ? { u: grown(slab.u), v: grown(slab.v) }
        : {
            u: {
              min: Math.min(...polygon.map(({ y }) => y)) - cornerRadius,
              max: Math.max(...polygon.map(({ y }) => y)) + cornerRadius,
            },
            v: {
              min: Math.min(...polygon.map(({ x }) => x)) - cornerRadius,
              max: Math.max(...polygon.map(({ x }) => x)) + cornerRadius,
            },
          },
    ...(polygon === undefined ? {} : { corners: polygon }),
  };
  const corners = prismCorners(unclipped);
  const clippedAtBase = Math.min(...corners.map((corner) => corner[2])) < standingLevel - CONSTRAINT_ROUNDOFF_MM;
  if (!clippedAtBase) return { ...unclipped, standingLevel, clippedAtBase, extent: unclipped.outline };
  const baseCornerRadius = baseCornerRadiusOf(unclipped, standingLevel);
  const points = openedPlate(unclipped, standingLevel, baseCornerRadius).map(({ point }) => point);
  return { ...unclipped, standingLevel, clippedAtBase, extent: extentOf(points, unclipped.frame), baseCornerRadius };
}

/**
 * The extruded outline's corners in the model's millimetres: the polygon at both faces, −T/2 and T/2 along n. The plate is
 * their convex hull, as the outline is convex, so these bound everything it reaches.
 */
function prismCorners(plate: UnclippedPlate): Vec3[] {
  const half = plate.thickness / 2;
  return [-half, half].flatMap((normal) =>
    plateOutline(plate as SectionPlateGeometry).map(([across, along]) => framePoint(plate.frame, [along, across, normal])),
  );
}

/** The extent along the frame's u and v of the points, from its origin. */
function extentOf(points: readonly Vec3[], { origin, u, v }: SectionFrame): { u: FrameExtent; v: FrameExtent } {
  const along = (axis: Vec3): FrameExtent => {
    const values = points.map(
      (point) => (point[0] - origin[0]) * axis[0] + (point[1] - origin[1]) * axis[1] + (point[2] - origin[2]) * axis[2],
    );
    return { min: Math.min(...values), max: Math.max(...values) };
  };
  return { u: along(u), v: along(v) };
}

/** An interval of directions in the plate's plane, as angles in its local (x, y) = (v, u), lo ≤ hi. */
interface Directions {
  readonly lo: number;
  readonly hi: number;
}

/** A corner of a convex solid with the in-plane directions of its outward normals, projected onto the plate's plane. */
interface Corner {
  readonly point: Vec3;
  readonly normals: Directions;
}

/** The smallest interval holding these directions, all within half a turn of the first. */
function spanOf(angles: readonly number[]): Directions {
  const first = angles[0] as number;
  const unwrapped = angles.map((angle) => first + Math.atan2(Math.sin(angle - first), Math.cos(angle - first)));
  return { lo: Math.min(...unwrapped), hi: Math.max(...unwrapped) };
}

// Far below the step between a polygon's normals, which is a full turn over at most a few hundred sides.
const ANGLE_ROUNDOFF = 1e-12;

/** Whether two intervals of directions share more than a boundary; a single direction counts where it falls. */
function overlap(a: Directions, b: Directions): boolean {
  return [-2 * Math.PI, 0, 2 * Math.PI].some((turn) => {
    const [lo, hi] = [a.lo + turn, a.hi + turn];
    if (hi - lo <= ANGLE_ROUNDOFF) return lo >= b.lo - ANGLE_ROUNDOFF && lo <= b.hi + ANGLE_ROUNDOFF;
    return Math.max(lo, b.lo) < Math.min(hi, b.hi) - ANGLE_ROUNDOFF;
  });
}

/** The corners' arc centres of a rounded rectangle, counter-clockwise from the one at (v max, u max). */
function rectangleCorners({ outline, cornerRadius }: UnclippedPlate): PlateCorner[] {
  const centres: [number, number][] = [
    [outline.v.max - cornerRadius, outline.u.max - cornerRadius],
    [outline.v.min + cornerRadius, outline.u.max - cornerRadius],
    [outline.v.min + cornerRadius, outline.u.min + cornerRadius],
    [outline.v.max - cornerRadius, outline.u.min + cornerRadius],
  ];
  return centres.map(([x, y], turn) => ({ x, y, lo: (turn * Math.PI) / 2, hi: ((turn + 1) * Math.PI) / 2 }));
}

const cornersOf = (plate: UnclippedPlate): readonly PlateCorner[] => plate.corners ?? rectangleCorners(plate);

/** How many chords of a circle of this radius an arc between these directions takes, at the circle's own spacing. */
const arcSteps = (radius: number, { lo, hi }: Directions) =>
  Math.max(1, Math.ceil((circularSegments(radius) * (hi - lo)) / (2 * Math.PI) - ANGLE_STEPS_ROUNDOFF));

// An arc's share of a full turn times a few hundred segments, recomputed from angles: far below one segment.
const ANGLE_STEPS_ROUNDOFF = 1e-6;

/**
 * The outline less `radius` all round, counter-clockwise in local (x, y) = (v, u), each corner with the directions of the
 * edges' normals that meet there: the arcs keep their centres and lose the radius, at the outline's own angles, so that the
 * disc of that radius added back gives exactly the outline's own corners.
 */
function erodedOutline(plate: UnclippedPlate, radius: number): { x: number; y: number; normals: Directions }[] {
  const { cornerRadius } = plate;
  const corners = cornersOf(plate);
  const left = cornerRadius - radius;
  if (left <= CONSTRAINT_ROUNDOFF_MM) return corners.map(({ x, y, lo, hi }) => ({ x, y, normals: { lo, hi } }));
  return corners.flatMap(({ x, y, lo, hi }) => {
    const steps = arcSteps(cornerRadius, { lo, hi });
    const half = (hi - lo) / steps / 2;
    return Array.from({ length: steps + 1 }, (_, step) => {
      const angle = lo + ((hi - lo) * step) / steps;
      return {
        x: x + left * Math.cos(angle),
        y: y + left * Math.sin(angle),
        normals: { lo: step === 0 ? angle : angle - half, hi: step === steps ? angle : angle + half },
      };
    });
  });
}

/**
 * The polygon plate's corners: the convex hull of the slab's points within the plane, in local (x, y) = (v, u), grown by
 * `grow`, the margin less the corner radius, so that the corner radius added back puts every edge the margin from the hull's.
 * A corner grows along its bisector to where both edges' offset lines meet, (m − ρ)/cos(φ/2) for normals φ apart, which
 * keeps the arc at least m from the hull's corner, as for a rectangle. Where that would reach farther than twice the grown
 * distance, at a corner sharper than 60°, it is cut square to the bisector at the grown distance instead, still m from the
 * hull, as the hull lies behind the corner's own bisector normal: a sharp section corner does not make a long spike.
 */
export function polygonCorners(points: readonly Vec3[], frame: SectionFrame, grow: number): PlateCorner[] {
  const { origin, u, v } = frame;
  const local = points.map((point): [number, number] => {
    const d: Vec3 = [point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]];
    return [d[0] * v[0] + d[1] * v[1] + d[2] * v[2], d[0] * u[0] + d[1] * u[1] + d[2] * u[2]];
  });
  const hull = convexHull(local);
  if (hull.length < 3) throw new GeometryError('The section has no area for a plate.');
  const normalOf = (a: [number, number], b: [number, number]) => Math.atan2(-(b[0] - a[0]), b[1] - a[1]);
  return hull.flatMap((point, index): PlateCorner[] => {
    const previous = hull[(index + hull.length - 1) % hull.length] as [number, number];
    const next = hull[(index + 1) % hull.length] as [number, number];
    const lo = normalOf(previous, point);
    const turn = normalOf(point, next) - lo;
    const hi = lo + Math.atan2(Math.sin(turn), Math.cos(turn));
    const bisector = (lo + hi) / 2;
    const half = (hi - lo) / 2;
    const at = (angle: number, distance: number) => ({
      x: point[0] + distance * Math.cos(angle),
      y: point[1] + distance * Math.sin(angle),
    });
    if (grow <= CONSTRAINT_ROUNDOFF_MM || Math.cos(half) >= 0.5) return [{ ...at(bisector, grow / Math.cos(half)), lo, hi }];
    // Two lines at the same distance from the corner meet on the bisector of their normals: the square cut and each edge's
    // offset line at grow / cos(φ/4), halfway between the corner's bisector and that edge's normal.
    const quarter = half / 2;
    return [
      { ...at(bisector - quarter, grow / Math.cos(quarter)), lo, hi: bisector },
      { ...at(bisector + quarter, grow / Math.cos(quarter)), lo: bisector, hi },
    ];
  });
}

// Twice a triangle's area, in square millimetres, below which three hull points count as one line: positions recomputed from
// a frame some hundred millimetres across.
const COLLINEAR_ROUNDOFF_MM2 = 1e-9;

/** The convex hull of points in the plane, counter-clockwise, without collinear points; Andrew's monotone chain. */
function convexHull(points: readonly [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (ordered: readonly [number, number][]) => {
    const kept: [number, number][] = [];
    for (const point of ordered) {
      while (
        kept.length >= 2 &&
        turn(kept[kept.length - 2] as [number, number], kept[kept.length - 1] as [number, number], point) <=
          COLLINEAR_ROUNDOFF_MM2
      ) {
        kept.pop();
      }
      kept.push(point);
    }
    return kept.slice(0, -1);
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

/**
 * The plate as the standing plane cuts it, with the corners that cut makes rounded by `radius`, as the corners of a convex
 * solid with in-plane normals: the clipped prism opened by the disc of that radius in the plate's plane. That is the union of
 * every such disc inside the clipped plate in each plane parallel to its faces, so it only takes material away, and only
 * where no disc fits, at the corners: by the outline's own radius none is lost at its own corners, and the margin, at least
 * that radius, keeps everything within the solid's slab. Being the cut prism eroded and grown back, it is
 * (prism of the eroded outline, cut by the plane lifted by the disc's deepest reach) ⊕ disc, convex, and its corners are
 * the sums of a corner of the first and of the disc whose normals share a direction. The lift makes the disc's lowest point
 * touch the plane exactly, so that the flat contact stays on it, also where no corner of the disc points straight down;
 * it also works across the plate's thickness, where an oblique plate's two faces are cut at different places.
 */
function openedPlate(plate: UnclippedPlate, level: number, radius: number): Corner[] {
  const { origin, u, v, n } = plate.frame;
  const half = plate.thickness / 2;
  // In local (x, y, s), z = origin + x·v_z + y·u_z + s·n_z; the cut's face has its outward normal −Z, in the plane −(v_z, u_z).
  const zAt = (x: number, y: number, s: number) => origin[2] + x * v[2] + y * u[2] + s * n[2];
  const down = Math.atan2(-u[2], -v[2]);
  const count = circularSegments(plate.cornerRadius);
  const disc = Array.from({ length: count }, (_, index) => {
    const angle = (2 * Math.PI * index) / count;
    return {
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      normals: { lo: angle - Math.PI / count, hi: angle + Math.PI / count },
    };
  });
  const lifted = level + Math.max(...disc.map(({ x, y }) => -(x * v[2] + y * u[2])));
  const outline = erodedOutline(plate, radius);
  const corners: { x: number; y: number; s: number; normals: Directions }[] = [];
  for (const s of [-half, half]) {
    outline.forEach((corner, index) => {
      const next = outline[(index + 1) % outline.length] as (typeof outline)[number];
      const [a, b] = [zAt(corner.x, corner.y, s) - lifted, zAt(next.x, next.y, s) - lifted];
      if (a >= 0) corners.push({ ...corner, s });
      if (a >= 0 !== b >= 0) {
        const share = a / (a - b);
        corners.push({
          x: corner.x + share * (next.x - corner.x),
          y: corner.y + share * (next.y - corner.y),
          s,
          normals: spanOf([corner.normals.hi, down]),
        });
      }
    });
  }
  // Where a side edge across the thickness crosses the lifted plane, between the faces.
  for (const corner of outline) {
    const [a, b] = [zAt(corner.x, corner.y, -half) - lifted, zAt(corner.x, corner.y, half) - lifted];
    if (a >= 0 === b >= 0) continue;
    corners.push({
      ...corner,
      s: -half + (a / (a - b)) * 2 * half,
      normals: spanOf([corner.normals.lo, corner.normals.hi, down]),
    });
  }
  return corners.flatMap((corner) =>
    disc
      .filter((offset) => radius === 0 || overlap(corner.normals, offset.normals))
      .map((offset) => ({
        point: framePoint(plate.frame, [corner.y + offset.y, corner.x + offset.x, corner.s]),
        normals: corner.normals,
      })),
  );
}

/**
 * How wide the flat contact on the standing plane is, along the plane's horizontal direction within the plate: the extent of
 * the opened plate's corners on it.
 */
function contactWidth(plate: UnclippedPlate, level: number, radius: number): number {
  const { u, v } = plate.frame;
  const slope = Math.hypot(u[2], v[2]);
  // Horizontal and in the plate's plane: (−u_z, v_z) in local (x, y).
  const across: Vec3 = [(-u[2] * v[0] + v[2] * u[0]) / slope, (-u[2] * v[1] + v[2] * u[1]) / slope, 0];
  const onPlane = openedPlate(plate, level, radius)
    .map(({ point }) => point)
    .filter((point) => point[2] <= level + CONTACT_ROUNDOFF_MM);
  if (onPlane.length === 0) return 0;
  const along = onPlane.map((point) => point[0] * across[0] + point[1] * across[1]);
  return Math.max(...along) - Math.min(...along);
}

// Positions of a model some hundred millimetres across, recomputed from the frame: far below a printed feature.
const CONTACT_ROUNDOFF_MM = 1e-7;

/**
 * The radius for the corners the standing plane cuts: the plate's own corner radius, unless rounding by it would leave less
 * than half the flat contact the cut makes, as where the plane only nicks a corner; then the largest radius that keeps half.
 * Below a twentieth of a millimetre, which no print shows, the corners stay sharp.
 */
function baseCornerRadiusOf(plate: UnclippedPlate, level: number): number {
  const { u, v } = plate.frame;
  if (Math.hypot(u[2], v[2]) <= CONSTRAINT_ROUNDOFF_MM) return plate.cornerRadius;
  const needed = contactWidth(plate, level, 0) / 2;
  const keeps = (radius: number) => contactWidth(plate, level, radius) >= needed;
  if (keeps(plate.cornerRadius)) return plate.cornerRadius;
  let [low, high] = [0, plate.cornerRadius];
  for (let step = 0; step < 40; step += 1) {
    const middle = (low + high) / 2;
    if (keeps(middle)) low = middle;
    else high = middle;
  }
  return low < MIN_BASE_CORNER_RADIUS_MM ? 0 : low;
}

const MIN_BASE_CORNER_RADIUS_MM = 0.05;

/**
 * The outline counter-clockwise in the frame's local (x, y) = (v, u), each corner an inscribed arc: a rectangle's quarter
 * circles, a polygon's arcs between its edges' normals.
 */
export function plateOutline(plate: SectionPlateGeometry): KernelVec2[] {
  const { cornerRadius: radius } = plate;
  if (plate.corners === undefined) {
    const quarter = circularSegments(radius) / 4;
    return rectangleCorners(plate).flatMap(({ x, y }, turn) =>
      Array.from({ length: quarter + 1 }, (_, step): KernelVec2 => {
        const angle = ((turn + step / quarter) * Math.PI) / 2;
        return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
      }),
    );
  }
  const points = plate.corners.flatMap(({ x, y, lo, hi }) => {
    const steps = arcSteps(radius, { lo, hi });
    return Array.from({ length: steps + 1 }, (_, step): KernelVec2 => {
      const angle = lo + ((hi - lo) * step) / steps;
      return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
    });
  });
  // Where two arcs meet without an edge between them, as at a square cut's corners, their ends coincide.
  return points.filter((point, index) => {
    const previous = points[(index + points.length - 1) % points.length] as KernelVec2;
    return Math.hypot(point[0] - previous[0], point[1] - previous[1]) > DUPLICATE_POINT_MM;
  });
}

// Far below a printed feature, far above the roundoff of positions some hundred millimetres across.
const DUPLICATE_POINT_MM = 1e-6;

/**
 * The plate as a solid in the model's millimetres, in the assembled position; tracked. Where it would reach below the standing
 * plane, its whole volume is cut by z ≥ that level, which leaves a flat face on the plane; it is not moved. The two corners that
 * cut makes are rounded across the whole thickness, see `openedPlate`; the solid is convex, and built as the hull of its
 * corners, none three of which lie on one edge, which manifold-3d's hull can get wrong.
 */
export function buildSectionPlate(kernel: GeometryKernel, track: Track, plate: SectionPlateGeometry): Manifold {
  const { origin, n } = plate.frame;
  const half = plate.thickness / 2;
  if (plate.clippedAtBase && (plate.baseCornerRadius ?? 0) > 0) {
    const corners = openedPlate(plate, plate.standingLevel, plate.baseCornerRadius as number);
    return track(kernel.Manifold.hull(corners.map(({ point }) => [...point] as KernelVec3)));
  }
  const bottom: Vec3 = [origin[0] - half * n[0], origin[1] - half * n[1], origin[2] - half * n[2]];
  const local = track(kernel.Manifold.extrude(plateOutline(plate), plate.thickness));
  const placed = track(local.transform(frameMatrix(plate.frame, bottom)));
  return plate.clippedAtBase ? track(placed.trimByPlane([0, 0, 1], plate.standingLevel)) : placed;
}
