/**
 * A plane section described by what it is to satisfy, not by its plane: the solid's own elements, the points and auxiliary
 * segments built on them, and conditions the plane meets; the engine finds the plane. Every point, helper and condition is
 * known by its id; a label is only the letter shown beside it. Coordinates are the construction frame's: a polyhedron at a
 * longest dimension of 1 as `boxVertices` places it, a cylinder or a cone at a base radius of 1 with the base's centre at the
 * origin, Z up. The engine owns that frame and its conversion to the export's millimetres.
 */
import { z } from 'zod';
import type { BoxFace, BoxVertex } from './section.ts';

const vertexSchema = z.custom<BoxVertex>((value) => typeof value === 'string' && value.length > 0, 'A vertex name.');
const faceSchema = z.custom<BoxFace>((value) => typeof value === 'string' && value.length > 0, 'A face name.');
const idSchema = z.string().min(1);
const vertexPairSchema = z.tuple([vertexSchema, vertexSchema]).readonly();
const vectorSchema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);

/** The named points every cylinder or cone has from the start, by their ids: never a letter, which is only shown. */
export const SOLID_POINTS = {
  /** A cone's apex S. */
  apex: 'apex',
  /** The centre O of a cylinder's lower base or a cone's base: a base's centre, not the solid's. */
  lowerBaseCentre: 'lower-base-centre',
  /** The centre O₁ of a cylinder's upper base. */
  upperBaseCentre: 'upper-base-centre',
} as const;

/** A point's segment that is the round solid's own axis, OO₁ or SO from O, rather than a helper's. */
export const AXIS_SEGMENT = 'axis';

/**
 * A segment between two vertices in its stable order, by letter, then the lower base's vertex before the upper one's: the
 * identity of an edge or a diagonal whichever way it was picked.
 */
export function canonicalSegment([first, second]: readonly [BoxVertex, BoxVertex]): readonly [BoxVertex, BoxVertex] {
  const rank = (vertex: BoxVertex) => [vertex.charCodeAt(0), vertex.length > 1 ? 1 : 0] as const;
  const [a, b] = [rank(first), rank(second)];
  return a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [first, second] : [second, first];
}

/** A round solid's base planes, auxiliary references that are no polygon faces of it. */
export const REFERENCE_PLANES = ['lower-base', 'upper-base', 'base'] as const;
export type ReferencePlane = (typeof REFERENCE_PLANES)[number];

export const RELATIONS = [
  'through',
  'contains',
  'parallel',
  'perpendicular',
  'face-parallel',
  'face-perpendicular',
  'face-angle',
  /** The plane's trace in a face runs at an angle to one of its edges: an angle within the face, not between planes. */
  'trace-angle',
] as const;
export type Relation = (typeof RELATIONS)[number];

export const constructionElementSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('vertex'), vertex: vertexSchema }),
  /** A point of an edge or a segment, one a helper made, or one of `SOLID_POINTS`. */
  z.strictObject({ kind: z.literal('point'), id: idSchema }),
  /** An edge or a diagonal between two vertices. */
  z.strictObject({ kind: z.literal('segment'), ends: vertexPairSchema }),
  z.strictObject({ kind: z.literal('helper'), id: idSchema }),
  z.strictObject({ kind: z.literal('face'), face: faceSchema }),
  z.strictObject({ kind: z.literal('reference'), plane: z.enum(REFERENCE_PLANES) }),
  /** A round solid's axis OO₁ or SO. */
  z.strictObject({ kind: z.literal('axis') }),
  /** The first section, which a second one through the same generatrix may be at an angle to. */
  z.strictObject({ kind: z.literal('plane'), index: z.literal(0) }),
]);
export type ConstructionElement = z.infer<typeof constructionElementSchema>;

export const constructionConditionSchema = z.strictObject({
  id: idSchema,
  relation: z.enum(RELATIONS),
  element: constructionElementSchema,
  /** The angle of `face-angle` (0°–90°) or `trace-angle` (0°–180°); missing while none is entered. */
  angleDeg: z.number().finite().optional(),
  /** The face's edge a `trace-angle` is measured from, in the face's own order. */
  edge: vertexPairSchema.optional(),
});
export type ConstructionCondition = z.infer<typeof constructionConditionSchema>;

/**
 * A point of an edge PQ, from P, or of a segment (a helper's or the axis, from its first end or, `reversed`, its second): its
 * midpoint, or PM : MQ = first : second.
 */
export const constructionPointSchema = z.strictObject({
  id: idSchema,
  /** The letter shown beside it. */
  name: z.string(),
  edge: vertexPairSchema.optional(),
  segment: idSchema.optional(),
  reversed: z.boolean().optional(),
  mode: z.enum(['midpoint', 'ratio']),
  first: z.number().finite().optional(),
  second: z.number().finite().optional(),
});
export type ConstructionPoint = z.infer<typeof constructionPointSchema>;

const triangleHelper = z.strictObject({
  id: idSchema,
  kind: z.enum(['median', 'altitude', 'bisector']),
  face: faceSchema,
  vertex: vertexSchema,
  /** The label of its foot on the opposite side's line. */
  foot: z.string(),
});

/**
 * An auxiliary construction by what defines it, recomputed from the solid each time; its labels are those of the points it
 * makes. A generatrix's or a diameter's `through` is a point id; a chord's ends are point ids or vertices.
 */
export const constructionHelperSchema = z.union([
  triangleHelper,
  z.strictObject({
    id: idSchema,
    kind: z.literal('midline'),
    face: faceSchema,
    /** The side it is parallel to. */
    side: vertexPairSchema,
    /** The labels of the midpoints of the two other sides, the one nearer the side's first vertex first. */
    ends: z.tuple([z.string(), z.string()]).readonly(),
  }),
  z.strictObject({ id: idSchema, kind: z.literal('height'), foot: z.string() }),
  /** A base's diameter through a point of its circle, from the point opposite it, labelled ends[0], to that point. */
  z.strictObject({
    id: idSchema,
    kind: z.literal('diameter'),
    ends: z.tuple([z.string(), z.string()]).readonly(),
    through: idSchema,
  }),
  /**
   * A segment between two points by reference, so that it follows them: each end a named point's id or, for a polyhedron's
   * vertex, `v:` and its name. Its ends may lie on any edges, faces or bases.
   */
  z.strictObject({ id: idSchema, kind: z.literal('chord'), ends: z.tuple([idSchema, idSchema]).readonly() }),
  /** A point of a base's circle at the angle φ from +X towards +Y about the base's centre. */
  z.strictObject({
    id: idSchema,
    kind: z.literal('rim'),
    name: z.string(),
    base: z.enum(['lower', 'upper']),
    azimuth: z.number().finite(),
  }),
  /** A generatrix through a point A of the lower base's circle: AA₁ of a cylinder, its end labelled `end`; SA of a cone. */
  z.strictObject({ id: idSchema, kind: z.literal('generator'), through: idSchema, end: z.string() }),
]);
export type ConstructionHelper = z.infer<typeof constructionHelperSchema>;
export type HelperKind = ConstructionHelper['kind'];

/** A plane n · X = offset in the construction frame; the normal need not be a unit vector, the engine normalises it. */
export const planePoseSchema = z.strictObject({ normal: vectorSchema, offset: z.number().finite() });
export type PlanePose = z.infer<typeof planePoseSchema>;

/**
 * The whole construction. `pose` gives what the conditions leave free, the plane's orientation and position as the user set
 * them, and is the continuity hint among alternatives; without it the plane starts parallel to the base halfway up. `second`
 * adds a plane parallel to the first at that percentage of the solid's extent along their normal (towards +Z, or as it is where
 * vertical). `linked` adds a cylinder's second section through the generatrix the first contains, with its own conditions, and
 * `third` the closing plane through the two other generatrices.
 */
export const planeConstructionSchema = z.strictObject({
  points: z.array(constructionPointSchema).default([]),
  helpers: z.array(constructionHelperSchema).default([]),
  diagonals: z.array(vertexPairSchema).default([]),
  conditions: z.array(constructionConditionSchema).default([]),
  pose: planePoseSchema.optional(),
  second: z.number().finite().optional(),
  linked: z
    .strictObject({
      conditions: z.array(constructionConditionSchema),
      pose: planePoseSchema.optional(),
      third: z.boolean().default(false),
    })
    .optional(),
});
export type PlaneConstruction = z.input<typeof planeConstructionSchema>;
export type ParsedPlaneConstruction = z.output<typeof planeConstructionSchema>;

/** Why a construction gives no usable plane, or what limits it, with its arguments: the caller words it. */
export type ConstructionDiagnostic =
  | { readonly code: 'vertex-missing'; readonly vertex: BoxVertex }
  | { readonly code: 'segment-missing'; readonly ends: readonly [BoxVertex, BoxVertex] }
  | { readonly code: 'face-missing'; readonly face: BoxFace }
  | { readonly code: 'point-edge-missing'; readonly point: string; readonly edge: readonly [BoxVertex, BoxVertex] }
  | { readonly code: 'helper-point-missing'; readonly helper: string }
  | { readonly code: 'helper-missing'; readonly helper: string }
  | { readonly code: 'reference-missing' }
  | { readonly code: 'axis-missing' }
  | { readonly code: 'plane-missing' }
  | { readonly code: 'point-gone' }
  | { readonly code: 'point-undefined'; readonly point: string; readonly ratio: RatioProblem | undefined }
  | { readonly code: 'first-plane-undefined' }
  | { readonly code: 'angle-missing' }
  | { readonly code: 'angle-range'; readonly relation: 'face-angle' | 'trace-angle' }
  | { readonly code: 'segment-gone' }
  | { readonly code: 'segment-degenerate' }
  | { readonly code: 'trace-edge'; readonly face: BoxFace }
  | { readonly code: 'not-applicable' };

export type RatioProblem = 'ratio-missing' | 'ratio-negative' | 'ratio-zero';

/** Why a helper cannot be made on the solid. */
export type HelperProblem =
  | { readonly code: 'one-base' }
  | { readonly code: 'rim-angle' }
  | { readonly code: 'generator-point'; readonly cone: boolean }
  | { readonly code: 'diameter-through' }
  | { readonly code: 'diameter-point' }
  | { readonly code: 'round-only' }
  | { readonly code: 'no-faces' }
  | { readonly code: 'no-apex' }
  | { readonly code: 'triangle-face' }
  | { readonly code: 'triangle-side'; readonly face: BoxFace }
  | { readonly code: 'triangle-vertex'; readonly face: BoxFace }
  | { readonly code: 'chord-points' }
  | { readonly code: 'chord-coincident'; readonly ends: readonly [string, string] };
