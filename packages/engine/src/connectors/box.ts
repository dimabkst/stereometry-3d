import {
  type BoxFace,
  type BoxSectionSpec,
  type BoxVertex,
  boxTopologyOfShape,
  type CubeShape,
  type CuboidShape,
  type ParallelepipedShape,
  type PhysicalScale,
  type PrismShape,
  type PrismTopology,
  PYRAMID_APEX,
  type PyramidShape,
  prismTopology,
  pyramidTopology,
  SECTION_PLATE_THICKNESS_LIMITS,
  SECTION_POSITION_LIMITS,
  type Shape,
  type TetrahedronShape,
} from '@stereometry-3d/schema';
import { GeometryError } from '../errors.ts';
import { cross, dot, length, type Vec3 } from '../mesh.ts';
import { boxEdgeLengthsMm } from '../shapes/box.ts';
import { parallelepipedProportions } from '../shapes/parallelepiped.ts';
import { prismShapeProportions } from '../shapes/prism.ts';
import { type PrismProportions, prismScaleMm, prismVertices } from '../shapes/prism-geometry.ts';
import { pyramidShapeProportions } from '../shapes/pyramid.ts';
import { pyramidScaleMm, pyramidVertices } from '../shapes/pyramid-geometry.ts';
import {
  type BoxPlateSection,
  type BoxSection,
  CONNECTOR_MIN_WALL_MM,
  CONSTRAINT_ROUNDOFF_MM,
  type FrameExtent,
  facetedPlate,
  facetedSection,
  obliqueAxes,
  type Polyhedron,
} from './frame.ts';

/**
 * The solids whose sections are planes through their named vertices: a cube, the parallelepipeds and the prisms, each a prism
 * over its base polygon with 2n vertices, 3n edges and n + 2 faces; the pyramids and the tetrahedron, each a pyramid over its
 * base with n + 1 vertices, 2n edges and n + 1 faces; see `PrismTopology`.
 */
export type BoxLikeShape = CubeShape | CuboidShape | ParallelepipedShape | PrismShape | PyramidShape | TetrahedronShape;

export const isBoxShape = (shape: { readonly kind: string }): shape is BoxLikeShape =>
  ['cube', 'cuboid', 'parallelepiped', 'prism', 'pyramid', 'tetrahedron'].includes(shape.kind);

/** The solid's vertices, faces and edges by name. */
export const boxTopologyOf = (shape: BoxLikeShape): PrismTopology => boxTopologyOfShape(shape as Shape) as PrismTopology;

/** Vertices by name: those of one topology, the 2n names of its prism. */
export type BoxVertices = Readonly<Record<BoxVertex, Vec3>>;

/** The topology of a set of vertices: a pyramid's has its apex S and n base vertices, a prism's two bases of n. */
export const topologyOf = (vertices: BoxVertices): PrismTopology => {
  const count = Object.keys(vertices).length;
  return PYRAMID_APEX in vertices ? pyramidTopology(count - 1) : prismTopology(count / 2);
};

/**
 * A box section's cut: the section without its connector, and whether it is seen from its second plane, for that plane's own
 * connector. The planes follow from the solid each time, so that they keep their relation to its faces and edges.
 */
export interface BoxCut {
  readonly box: BoxSectionSpec;
  readonly atSecond?: true;
  /** A section plate on each of the section's planes, of the same thickness and margin. */
  readonly plate?: { readonly thicknessMm: number; readonly marginMm: number };
}

/**
 * The vertices in millimetres, which the solid is built from as their convex hull, its sections' planes are constructed through
 * and the preview names: a cube or rectangular parallelepiped centred on the Z axis on the plate, z from 0 to c; a
 * parallelepiped's or prism's base the polygon of its proportions, AB along +X, scaled as the prism is, and its upper base moved
 * by the scaled displacement (dx, dy, h).
 */
export function boxVertices(shape: BoxLikeShape, scale: PhysicalScale): BoxVertices {
  if (shape.kind === 'pyramid' || shape.kind === 'tetrahedron') {
    // The base in z = 0 around its area centroid and the apex S where the generator puts it, at its height, wherever above.
    const proportions = pyramidShapeProportions(shape);
    const s = pyramidScaleMm(proportions, scale);
    const points = pyramidVertices(proportions).map(([x, y, z]): Vec3 => [x * s, y * s, z * s]);
    const { vertices } = pyramidTopology(points.length - 1);
    return Object.fromEntries(vertices.map((name, index) => [name, points[index] as Vec3])) as Record<BoxVertex, Vec3>;
  }
  let points: Vec3[];
  if (shape.kind === 'parallelepiped' || shape.kind === 'prism') {
    const proportions: PrismProportions =
      shape.kind === 'parallelepiped' ? parallelepipedProportions(shape) : prismShapeProportions(shape);
    const s = prismScaleMm(proportions, scale);
    points = prismVertices(proportions).map(([x, y, z]): Vec3 => [x * s, y * s, z * s]);
  } else {
    const [a, b, c] = boxEdgeLengthsMm(shape, scale);
    const base: [number, number][] = [
      [-a / 2, -b / 2],
      [a / 2, -b / 2],
      [a / 2, b / 2],
      [-a / 2, b / 2],
    ];
    points = [...base.map(([x, y]): Vec3 => [x, y, 0]), ...base.map(([x, y]): Vec3 => [x, y, c])];
  }
  const { vertices } = prismTopology(points.length / 2);
  return Object.fromEntries(vertices.map((name, index) => [name, points[index] as Vec3])) as Record<BoxVertex, Vec3>;
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec3): Vec3 => times(a, 1 / length(a));
const mean = (points: readonly Vec3[]): Vec3 => times(points.reduce(plus, [0, 0, 0]), 1 / points.length);

const pointsOf = (vertices: BoxVertices): Vec3[] => topologyOf(vertices).vertices.map((name) => vertices[name]);

const cornersOf = (topology: PrismTopology, face: BoxFace): readonly BoxVertex[] => {
  const corners = topology.faces[face];
  if (corners === undefined) throw new GeometryError(`The solid has no face ${face}.`);
  return corners;
};

/** The solid as a convex polyhedron of its own vertices, edges and faces, each face with its outward normal. */
export function boxPolyhedron(vertices: BoxVertices): Polyhedron {
  const topology = topologyOf(vertices);
  const index = (name: BoxVertex) => topology.vertices.indexOf(name);
  const centre = mean(pointsOf(vertices));
  return {
    vertices: pointsOf(vertices),
    edges: topology.edges.map(([a, b]) => [index(a), index(b)] as const),
    faces: topology.faceNames.map((face) => {
      const corners = cornersOf(topology, face);
      const normal = faceNormal(vertices, corners, centre);
      return { normal, offset: dot(normal, vertices[corners[0] as BoxVertex]), corners: corners.map(index) };
    }),
    // Its faces are its own; this only scales the unused inscribed radius of round solids.
    sides: topology.sides,
  };
}

/** A face's outward unit normal, away from the solid's centre, by Newell's sum over its corners, for any number of them. */
function faceNormal(vertices: BoxVertices, corners: readonly BoxVertex[], centre: Vec3): Vec3 {
  const points = corners.map((name) => vertices[name]);
  const sum = points.reduce<Vec3>(
    (total, point, index) => plus(total, cross(point, points[(index + 1) % points.length] as Vec3)),
    [0, 0, 0],
  );
  const normal = unit(sum);
  return dot(normal, minus(points[0] as Vec3, centre)) > 0 ? normal : times(normal, -1);
}

/** Where the solid lies along a unit normal: min and max of n·vertex. */
export function boxExtent(vertices: BoxVertices, normal: Vec3): FrameExtent {
  const along = pointsOf(vertices).map((point) => dot(normal, point));
  return { min: Math.min(...along), max: Math.max(...along) };
}

/** A plane as a mode constructs it: the unit normal it is measured along, and its offset n·x = d. */
export interface BoxPlane {
  readonly normal: Vec3;
  readonly offset: number;
  /** The solid's extent along that normal, which positions are percentages of. */
  readonly extent: FrameExtent;
}

const at = ({ min, max }: FrameExtent, percent: number) => min + (percent / 100) * (max - min);

// A normal component this small makes the plane horizontal or vertical for its orientation.
const AXIS_ROUNDOFF = 1e-12;

/** The plane of a section on this solid: n = (−sin α cos φ, −sin α sin φ, cos α), at its position across the extent along n. */
export function boxPlane(vertices: BoxVertices, spec: BoxSectionSpec): BoxPlane {
  const normal = obliqueAxes(spec.inclinationDeg, spec.directionDeg).n;
  const extent = boxExtent(vertices, normal);
  return { normal, offset: at(extent, spec.positionPercent), extent };
}

/**
 * The plane's settled orientation: its normal turned upwards, or, for a vertical plane, towards +Y and then +X, so that the
 * parts below and above a horizontal plane are the lower and the upper one, and a frame's directions do not depend on how a
 * mode happened to construct it. The plane itself does not change.
 */
function settled({ normal, offset }: { normal: Vec3; offset: number }): { normal: Vec3; offset: number } {
  const [x, y, z] = normal;
  const flip =
    z < -AXIS_ROUNDOFF || (Math.abs(z) <= AXIS_ROUNDOFF && (y < -AXIS_ROUNDOFF || (Math.abs(y) <= AXIS_ROUNDOFF && x < 0)));
  // + 0 turns −0 into 0.
  return flip ? { normal: [-x + 0, -y + 0, -z + 0], offset: -offset } : { normal: [x + 0, y + 0, z + 0], offset };
}

/** The positions of a section's planes along its measured normal, the first and the second, in percent of the extent. */
export function boxPlanePercents(vertices: BoxVertices, spec: BoxSectionSpec) {
  const plane = boxPlane(vertices, spec);
  const span = plane.extent.max - plane.extent.min;
  return { first: (100 * (plane.offset - plane.extent.min)) / span, second: spec.secondPositionPercent };
}

/**
 * The section of a cube or parallelepiped by the plane its mode makes, read off the actual solid's faces like any polyhedron's,
 * so that a triangle, a quadrilateral, a pentagon or a hexagon is what it is: a plane through vertices merges the corners it
 * meets. From its second plane, the plane parallel to the first at that percentage of the extent. u points uphill within the
 * plane, or along the plane's +Y for a horizontal one; part A lies on the negative side of the settled normal.
 */
export function boxSection(shape: BoxLikeShape, scale: PhysicalScale, cut: BoxCut): BoxSection {
  const vertices = boxVertices(shape, scale);
  const plane = boxPlane(vertices, cut.box);
  const second = cut.box.secondPositionPercent;
  const own = cut.atSecond === true && second !== undefined ? at(plane.extent, second) : plane.offset;
  const { normal: n, offset } = settled({ normal: plane.normal, offset: own });
  const flipped = n[0] !== plane.normal[0] + 0 || n[1] !== plane.normal[1] + 0 || n[2] !== plane.normal[2] + 0;
  const up: Vec3 = Math.abs(n[2]) > 1 - AXIS_ROUNDOFF ? [0, 1, 0] : [0, 0, 1];
  const u = unit(minus(up, times(n, dot(up, n))));
  const v = cross(u, n);
  const section = facetedSection(boxPolyhedron(vertices), { n, u, v }, offset, boxRadius(vertices));
  const other = second === undefined ? undefined : cut.atSecond === true ? plane.offset : at(plane.extent, second);
  const otherOffset = other === undefined ? undefined : flipped ? -other : other;
  return {
    ...section,
    type: 'box-section',
    cutType: cut.box.type,
    ...(otherOffset === undefined
      ? {}
      : { middle: { side: otherOffset > offset ? 'positive' : 'negative', thickness: Math.abs(otherOffset - offset) } }),
  };
}

/** Half the solid's greatest distance from its vertex A, which bounds its sections' curvature-free search radius. */
const boxRadius = (vertices: BoxVertices) => Math.max(...pointsOf(vertices).map((point) => length(minus(point, vertices.A)))) / 2;

/**
 * The section with a plate on its plane, as a cylinder's: the plate replaces the slab of thickness T centred on the plane, and
 * the parts' faces are the polyhedron's sections at ±T/2. Beside a second plane, which carries its own plate, the part between
 * them loses half a plate on each side: its thickness is the planes' distance less T.
 */
export function boxPlateSection(shape: BoxLikeShape, scale: PhysicalScale, cut: BoxCut): BoxPlateSection {
  if (cut.plate === undefined) throw new GeometryError('A plate section takes the plate it is built with.');
  const vertices = boxVertices(shape, scale);
  const centre = boxSection(shape, scale, cut);
  const plated = facetedPlate(boxPolyhedron(vertices), centre, cut.plate, boxRadius(vertices));
  const { thicknessMm } = cut.plate;
  const thinner = (section: BoxSection): BoxSection =>
    section.middle === undefined
      ? section
      : { ...section, middle: { ...section.middle, thickness: section.middle.thickness - thicknessMm } };
  return {
    ...thinner(centre),
    ...plated,
    interfaces: { lower: thinner(plated.interfaces.lower), upper: thinner(plated.interfaces.upper) },
    type: 'box-plate',
    baseType: 'box-section',
  };
}

/**
 * The plate thicknesses that leave each part at least one wall beyond its face along the normal, as for the other solids
 * (see `plateThicknessRange`); beside a second plane the part between the plates too keeps a usable thickness, see
 * `boxPartMinimumMm`. min > max when none does.
 */
export function boxPlateThicknessRange(shape: BoxLikeShape, scale: PhysicalScale, cut: BoxCut): FrameExtent {
  const vertices = boxVertices(shape, scale);
  const plane = boxPlane(vertices, cut.box);
  const offsets = [plane.offset];
  const second = cut.box.secondPositionPercent;
  if (second !== undefined) offsets.push(at(plane.extent, second));
  const reach = Math.min(...offsets.map((offset) => Math.min(offset - plane.extent.min, plane.extent.max - offset)));
  let room = 2 * (reach - CONNECTOR_MIN_WALL_MM);
  const [first, other] = offsets as [number, number?];
  if (other !== undefined) room = Math.min(room, Math.abs(other - first) - boxPartMinimumMm(plane.extent));
  return { min: SECTION_PLATE_THICKNESS_LIMITS.min, max: Math.min(SECTION_PLATE_THICKNESS_LIMITS.max, room) };
}

/** Whether the plate's thickness fits the section, up to the plans' roundoff. */
export function isBoxPlateThicknessFeasible(shape: BoxLikeShape, scale: PhysicalScale, cut: BoxCut): boolean {
  if (cut.plate === undefined) return true;
  const range = boxPlateThicknessRange(shape, scale, cut);
  const thickness = cut.plate.thicknessMm;
  return thickness >= range.min - CONSTRAINT_ROUNDOFF_MM && thickness <= range.max + CONSTRAINT_ROUNDOFF_MM;
}

/**
 * The least distance each part must keep from a plane along its normal, and a middle part between two planes its thickness: the
 * rule of the other solids' cuts, a tenth of the solid's extent along the normal and at least one wall, which excludes cuts that
 * only touch a face, an edge or a vertex and slivers; an application restriction that does not make every thin part printable.
 */
export function boxPartMinimumMm(extent: FrameExtent): number {
  return Math.max((SECTION_POSITION_LIMITS.min / 100) * (extent.max - extent.min), CONNECTOR_MIN_WALL_MM);
}

/** How far each part of a single cut reaches from its plane, and what each must reach; see `boxPartMinimumMm`. */
export function boxSplitReach(shape: BoxLikeShape, scale: PhysicalScale, cut: BoxCut) {
  const vertices = boxVertices(shape, scale);
  const plane = boxPlane(vertices, cut.box);
  const own =
    cut.atSecond === true && cut.box.secondPositionPercent !== undefined
      ? at(plane.extent, cut.box.secondPositionPercent)
      : plane.offset;
  return { valueMm: Math.min(own - plane.extent.min, plane.extent.max - own), minimumMm: boxPartMinimumMm(plane.extent) };
}
