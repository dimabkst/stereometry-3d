/**
 * The solid a construction is made on, in the construction frame, and that frame's conventions.
 *
 * - A polyhedron (cube, parallelepiped, prism, pyramid, tetrahedron) is the engine's own at a longest dimension of 1: its
 *   vertices are `boxVertices` at 1 mm, so that every millimetre position is the frame's times the longest dimension.
 * - A cylinder or a cone is the engine's own at a base radius of 1, its base's centre O at the origin in z = 0 and its axis
 *   vector (d, 0, h)/r from `roundDimensionsMm`: millimetres are the frame's times that radius.
 * - Z is up. A plane is n · X = offset with a unit normal n; as a specification signs it, n points towards +Z, or is kept as it is
 *   where the plane is vertical (`specNormal`).
 */
import type { BoxVertex, PhysicalScale, PrismTopology, Shape } from '@stereometry-3d/schema';
import { type BoxLikeShape, boxTopologyOf, boxVertices, isBoxShape } from '../connectors/box.ts';
import { roundAxisAtUnitRadius, roundDimensionsMm } from '../shapes/round.ts';
import { add, times, type Vec } from './vector.ts';

export type ConstructionKind = 'cube' | 'cuboid' | 'parallelepiped' | 'prism' | 'pyramid' | 'tetrahedron' | 'cylinder' | 'cone';

/** The shapes a construction may be made on. */
export type ConstructionShape = Extract<Shape, { readonly kind: ConstructionKind }>;

export interface ConstructionSolid {
  readonly kind: ConstructionKind;
  readonly topology: PrismTopology;
  readonly vertices: Readonly<Record<BoxVertex, Vec>>;
  /** The mean of its vertices, or a round solid's centroid: where a free plane is brought back to and turned about. */
  readonly centre: Vec;
  /** A cylinder: its lower base the circle of this radius about O, its upper base moved by the axis v = O₁ − O. */
  readonly cylinder?: { readonly radius: number; readonly axis: Vec };
  /** A cone: its base the circle of this radius about O, its apex S; its height is S's z, not |SO|. */
  readonly cone?: { readonly radius: number; readonly apex: Vec };
}

const CONSTRUCTION_KINDS: readonly string[] = [
  'cube',
  'cuboid',
  'parallelepiped',
  'prism',
  'pyramid',
  'tetrahedron',
  'cylinder',
  'cone',
];

export const isConstructionShape = (shape: { readonly kind: string }): shape is ConstructionShape =>
  CONSTRUCTION_KINDS.includes(shape.kind);

/** A round solid has no vertices or faces of its own: its elements are its base centres, its axis and what is built on them. */
const EMPTY_TOPOLOGY = {
  kind: 'prism',
  sides: 0,
  vertices: [],
  faces: {},
  faceNames: [],
  lowerBase: '',
  upperBase: undefined,
  apex: undefined,
  edges: [],
  lateralEdges: [],
} as unknown as PrismTopology;

const UNIT_SCALE = { longestDimensionMm: 1 };
const solids = new Map<string, { readonly key: string; readonly solid: ConstructionSolid }>();

/**
 * The construction's solid of a shape, the same object for the same proportions, so that an unchanged solid changes nothing. The
 * key ignores the order of the fields: a shape parsed by the schema, as the generation has it, lists them in the schema's order,
 * and must not replace the solid a caller holds for the same proportions.
 */
export function constructionSolidOf(shape: ConstructionShape): ConstructionSolid {
  const key = JSON.stringify(Object.entries(shape).sort(([a], [b]) => (a < b ? -1 : 1)));
  const known = solids.get(shape.kind);
  if (known?.key === key) return known.solid;
  const solid = buildSolid(shape);
  solids.set(shape.kind, { key, solid });
  return solid;
}

function buildSolid(shape: ConstructionShape): ConstructionSolid {
  if (shape.kind === 'cylinder') {
    const axis = roundAxisAtUnitRadius(shape);
    const vertices = {} as Readonly<Record<BoxVertex, Vec>>;
    return { kind: 'cylinder', topology: EMPTY_TOPOLOGY, vertices, centre: times(axis, 0.5), cylinder: { radius: 1, axis } };
  }
  if (shape.kind === 'cone') {
    const apex = roundAxisAtUnitRadius(shape);
    const vertices = {} as Readonly<Record<BoxVertex, Vec>>;
    // Its centroid, a quarter of the way from O to S.
    return { kind: 'cone', topology: EMPTY_TOPOLOGY, vertices, centre: times(apex, 0.25), cone: { radius: 1, apex } };
  }
  if (!isBoxShape(shape)) throw new Error(`No construction on a ${(shape as Shape).kind}.`);
  const topology = boxTopologyOf(shape as BoxLikeShape);
  const vertices = boxVertices(shape as BoxLikeShape, UNIT_SCALE) as Readonly<Record<BoxVertex, Vec>>;
  const names = topology.vertices;
  const centre = times(
    names.reduce<Vec>((sum, name) => add(sum, vertices[name]), [0, 0, 0]),
    1 / names.length,
  );
  return { kind: shape.kind, topology, vertices, centre };
}

/** Millimetres per unit of the construction frame at the export's scale: the longest dimension, or the base's radius. */
export function frameScaleMm(shape: ConstructionShape, scale: PhysicalScale): number {
  return shape.kind === 'cylinder' || shape.kind === 'cone' ? roundDimensionsMm(shape, scale).radius : scale.longestDimensionMm;
}

/** A round solid's axis vector from its base's centre O: a cylinder's O₁ − O, a cone's S − O. */
export const axisOf = (solid: ConstructionSolid): Vec | undefined => solid.cylinder?.axis ?? solid.cone?.apex;
/** A cylinder's or a cone's base radius. */
export const roundRadius = (solid: ConstructionSolid): number => solid.cylinder?.radius ?? solid.cone?.radius ?? 0;
