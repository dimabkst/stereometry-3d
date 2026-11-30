/**
 * The elements a construction refers to — the solid's vertices, edges, diagonals, faces, base centres, apex, axis and base
 * planes — and what is built on them: points of edges and segments, medians, altitudes, bisectors, midlines, a pyramid's
 * height, points of a base's circle, chords, diameters and generatrices. Everything is found by id from the solid as it is now;
 * the labels the request gives are only passed on.
 */
import {
  AXIS_SEGMENT,
  type BoxFace,
  type BoxVertex,
  type ConstructionCondition,
  type ConstructionDiagnostic,
  type ConstructionElement,
  type ConstructionHelper,
  type ConstructionPoint,
  canonicalSegment,
  type HelperProblem,
  type RatioProblem,
  type ReferencePlane,
  SOLID_POINTS,
} from '@stereometry-3d/schema';
import { axisOf, type ConstructionSolid, roundRadius } from './solid.ts';
import { add, cross, DEG, dot, EPSILON, length, middle, minus, perpendicularTo, times, unit, type Vec } from './vector.ts';

export type Helper = ConstructionHelper;
export type Condition = ConstructionCondition;
export type Element = ConstructionElement;

/** A plane n · X = offset with a unit normal, in the construction frame. */
export interface Pose {
  readonly normal: Vec;
  readonly offset: number;
}

/**
 * The construction as the engine works on it: the request's own data on its solid, with the plane `pose` always defined. A
 * caller's state may carry more fields: every operation passes them on.
 */
export interface ConstructionState {
  readonly solid: ConstructionSolid;
  readonly points: readonly ConstructionPoint[];
  readonly diagonals: readonly (readonly [BoxVertex, BoxVertex])[];
  readonly helpers: readonly Helper[];
  readonly conditions: readonly Condition[];
  readonly pose: Pose;
  /** The second parallel plane's position, in percent of the solid's extent along the specification's normal. */
  readonly second?: number | undefined;
  /** A cylinder's second section through the generatrix the first contains, and whether the closing plane is added. */
  readonly linked?: { readonly conditions: readonly Condition[]; readonly pose: Pose; readonly third: boolean } | undefined;
  /** In a second section's view only: the first section's resolved normal, which an angle to it is taken to. */
  readonly planeNormals?: readonly Vec[] | undefined;
  /** In a second section's view only: the first section's conditions, which keep their points and helpers in use. */
  readonly otherConditions?: readonly Condition[] | undefined;
}

export type Elements = Pick<ConstructionState, 'solid' | 'points' | 'helpers'>;

/** An end of a segment: a vertex of the solid, or a named point by its id. */
export type EndRef = Extract<Element, { kind: 'vertex' | 'point' }>;

/** What a named point is, for a caller to describe it. */
export type PointRole =
  | { readonly kind: 'apex' }
  | { readonly kind: 'base-centre'; readonly base: 'lower' | 'upper' }
  | { readonly kind: 'edge-point'; readonly point: ConstructionPoint }
  /** A point of a segment, `ends` as the point's ratio runs, from its first end; undefined once the segment is gone. */
  | { readonly kind: 'segment-point'; readonly point: ConstructionPoint; readonly ends: readonly [EndRef, EndRef] | undefined }
  | { readonly kind: 'rim'; readonly base: 'lower' | 'upper'; readonly azimuth: number }
  | { readonly kind: 'generator-end'; readonly start: EndRef }
  | { readonly kind: 'diameter-end'; readonly opposite: EndRef }
  /** A pyramid's height's foot: on a vertex of the base, inside or on its border, or outside it. */
  | { readonly kind: 'height-foot'; readonly vertex: BoxVertex | undefined; readonly inside: boolean }
  | { readonly kind: 'midpoint'; readonly ends: readonly [BoxVertex, BoxVertex] }
  /** U, V, W of the triangle: the bisector from U divides VW as UV : UW. */
  | { readonly kind: 'bisector-foot'; readonly triangle: readonly [BoxVertex, BoxVertex, BoxVertex] }
  /** U, V, W of the triangle: the altitude from U, its foot on VW or, `beyond`, on its extension. */
  | {
      readonly kind: 'altitude-foot';
      readonly triangle: readonly [BoxVertex, BoxVertex, BoxVertex];
      readonly beyond: boolean;
    };

/** A named point: where it is now, while it can be found; its label as the request gave it, none for the solid's own. */
export interface NamedPoint {
  readonly id: string;
  readonly label: string | undefined;
  readonly at: Vec | undefined;
  readonly role: PointRole;
  /** The helper that made it, if one did. */
  readonly helper: string | undefined;
}

/** What a helper is now on the solid: its segment, by its ends, the points it makes, and a line it extends. */
export interface HelperGeometry {
  /** Whether it has a segment at all: a point of a base's circle has none, its ends then the point itself. */
  readonly segment: boolean;
  readonly from: Vec;
  readonly to: Vec;
  readonly ends: readonly [EndRef, EndRef];
  readonly points: readonly Omit<NamedPoint, 'helper'>[];
  /** The part of the opposite side's line beyond the side, out to an altitude's foot that lies on its extension. */
  readonly guide: readonly [Vec, Vec] | undefined;
}

const vertexRef = (vertex: BoxVertex): EndRef => ({ kind: 'vertex', vertex });
const pointRef = (id: string): EndRef => ({ kind: 'point', id });

/** A segment's end given as a vertex of a polyhedron, `v:A`, beside the ids of named points; see `constructionHelperSchema`. */
export const VERTEX_END = 'v:';
export const vertexEnd = (vertex: BoxVertex): string => `${VERTEX_END}${vertex}`;
/** What a segment's end refers to: a vertex, `v:A`, or a named point by its id. */
export const chordEndRef = (end: string): EndRef =>
  end.startsWith(VERTEX_END) ? vertexRef(end.slice(VERTEX_END.length) as BoxVertex) : pointRef(end);

/** Where a segment's end is now: a vertex the solid has, or a named point already found; undefined otherwise. */
function chordEndAt(solid: ConstructionSolid, end: string, known: readonly NamedPoint[]): Vec | undefined {
  const ref = chordEndRef(end);
  if (ref.kind === 'vertex') return solid.topology.vertices.includes(ref.vertex) ? solid.vertices[ref.vertex] : undefined;
  return known.find((entry) => entry.id === ref.id)?.at;
}

// ---- The solid's elements ----------------------------------------------------------------------------------------------------

export const isEdge = (solid: ConstructionSolid, [p, q]: readonly [BoxVertex, BoxVertex]) =>
  solid.topology.edges.some(([a, b]) => (a === p && b === q) || (a === q && b === p));

const facesHolding = (solid: ConstructionSolid, vertices: readonly BoxVertex[]) =>
  solid.topology.faceNames.filter((face) => vertices.every((vertex) => (solid.topology.faces[face] ?? []).includes(vertex)));

export type SegmentKind = 'edge' | 'face-diagonal' | 'body-diagonal';

export const segmentKindOf = (solid: ConstructionSolid, ends: readonly [BoxVertex, BoxVertex]): SegmentKind =>
  isEdge(solid, ends) ? 'edge' : facesHolding(solid, ends).length > 0 ? 'face-diagonal' : 'body-diagonal';

/** Where a face's diagonal lies: in a base (a prism's lower or upper one) or in a lateral face. */
export const diagonalPlace = (solid: ConstructionSolid, ends: readonly [BoxVertex, BoxVertex]): 'base' | 'lateral' =>
  facesHolding(solid, ends).some((face) => face === solid.topology.lowerBase || face === solid.topology.upperBase)
    ? 'base'
    : 'lateral';

/** Whether a segment's ends are both vertices of the solid. */
export const hasSegment = (solid: ConstructionSolid, ends: readonly [BoxVertex, BoxVertex]) =>
  ends.every((end) => solid.topology.vertices.includes(end));

/** Every segment of the solid between two vertices, each in its stable order. */
export const segmentsOf = (solid: ConstructionSolid): readonly (readonly [BoxVertex, BoxVertex])[] => {
  const names = solid.topology.vertices;
  return names.flatMap((p, i) => names.slice(i + 1).map((q) => canonicalSegment([p, q])));
};

/** The faces that are triangles: those a median, an altitude, a bisector or a midline is drawn in. */
export const triangleFaces = (solid: ConstructionSolid): readonly BoxFace[] =>
  solid.topology.faceNames.filter((face) => (solid.topology.faces[face] ?? []).length === 3);

/** The edges of a face in its own order, each as the face runs along it. */
export const faceEdges = (solid: ConstructionSolid, face: BoxFace): (readonly [BoxVertex, BoxVertex])[] => {
  const corners = solid.topology.faces[face] ?? [];
  return corners.map((corner, index) => [corner, corners[(index + 1) % corners.length] as BoxVertex] as const);
};

/** A face's first edge in its own order, from which a trace's angle is measured until another is chosen. */
export const firstEdgeOf = (solid: ConstructionSolid, face: BoxFace): readonly [BoxVertex, BoxVertex] => {
  const corners = solid.topology.faces[face] ?? [];
  return [corners[0] as BoxVertex, corners[1] as BoxVertex];
};

export const faceNormal = (solid: ConstructionSolid, face: BoxFace): Vec => {
  const [a, b, c] = (solid.topology.faces[face] ?? []).map((vertex) => solid.vertices[vertex]) as [Vec, Vec, Vec];
  return unit(cross(minus(b, a), minus(c, a)));
};

/** A round solid's base planes: a cylinder's two, a cone's one; none of a polyhedron, whose bases are faces. */
export const referencePlanesOf = (solid: ConstructionSolid): readonly ReferencePlane[] =>
  solid.cylinder !== undefined ? ['lower-base', 'upper-base'] : solid.cone !== undefined ? ['base'] : [];

/** Every reference plane is a base's plane, parallel to z = 0. */
export const referenceNormal = (_plane: ReferencePlane): Vec => [0, 0, 1];

/** The base a point of a round solid lies in, if it lies in one: z = 0 the lower, z = h a cylinder's upper. */
export function baseOfPoint(solid: ConstructionSolid, point: Vec): 'lower' | 'upper' | undefined {
  const axis = axisOf(solid);
  if (axis === undefined) return undefined;
  if (Math.abs(point[2]) < 1e-9) return 'lower';
  // A cone's apex is no base.
  if (solid.cylinder !== undefined && Math.abs(point[2] - axis[2]) < 1e-9) return 'upper';
  return undefined;
}

export const baseCentre = (solid: ConstructionSolid, base: 'lower' | 'upper'): Vec =>
  base === 'lower' ? [0, 0, 0] : (solid.cylinder?.axis ?? [0, 0, 0]);

/** Whether a point lies on the circle of a round solid's base. */
export const onRim = (solid: ConstructionSolid, point: Vec): boolean => {
  const base = baseOfPoint(solid, point);
  return base !== undefined && Math.abs(length(minus(point, baseCentre(solid, base))) - roundRadius(solid)) < 1e-9;
};

/**
 * A cylinder's generatrix through a point of either base's circle, from its lower end to its upper one: a point of the upper
 * circle lies one axis vector OO₁ above its lower end, in an oblique cylinder too.
 */
export function generatrixThrough(
  solid: ConstructionSolid,
  point: Vec,
): { readonly lower: Vec; readonly upper: Vec } | undefined {
  const axis = solid.cylinder?.axis;
  if (axis === undefined || !onRim(solid, point)) return undefined;
  return baseOfPoint(solid, point) === 'upper'
    ? { lower: minus(point, axis), upper: point }
    : { lower: point, upper: add(point, axis) };
}

/** What a segment between two points of a round solid is: a base's diameter or chord, a generatrix, or another segment. */
export function roundSegmentKind(
  solid: ConstructionSolid,
  from: Vec,
  to: Vec,
): 'base-diameter' | 'base-chord' | 'generator' | 'segment' {
  const cone = solid.cone;
  if (cone !== undefined) {
    const atApex = (point: Vec) => length(minus(point, cone.apex)) < 1e-9;
    if (onRim(solid, from) && onRim(solid, to)) return length(middle(from, to)) < 1e-9 ? 'base-diameter' : 'base-chord';
    if ((atApex(from) && onRim(solid, to)) || (atApex(to) && onRim(solid, from))) return 'generator';
    return 'segment';
  }
  const cylinder = solid.cylinder;
  if (cylinder === undefined) return 'segment';
  const [p, q] = [baseOfPoint(solid, from), baseOfPoint(solid, to)];
  if (p !== undefined && p === q && onRim(solid, from) && onRim(solid, to)) {
    return length(minus(middle(from, to), baseCentre(solid, p))) < 1e-9 ? 'base-diameter' : 'base-chord';
  }
  const along = minus(to, from);
  if (onRim(solid, from) && onRim(solid, to) && length(minus(along, cylinder.axis)) < 1e-9) return 'generator';
  if (onRim(solid, from) && onRim(solid, to) && length(add(along, cylinder.axis)) < 1e-9) return 'generator';
  return 'segment';
}

// ---- Points ------------------------------------------------------------------------------------------------------------------

/** The share of a point along its edge or segment from its first end, or why there is none. */
export function pointShare(
  point: Pick<ConstructionPoint, 'mode' | 'first' | 'second'>,
): { readonly share: number } | { readonly problem: RatioProblem } {
  if (point.mode === 'midpoint') return { share: 0.5 };
  const [a, b] = [point.first, point.second];
  if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) return { problem: 'ratio-missing' };
  if (a < 0 || b < 0) return { problem: 'ratio-negative' };
  if (!(a + b > 0)) return { problem: 'ratio-zero' };
  // M = P + a / (a + b) · (Q − P) for PM : MQ = a : b.
  return { share: a / (a + b) };
}

/** Where an edge point is, while its ratio is valid and its edge is one of the solid's. */
export function edgePointPosition(solid: ConstructionSolid, point: ConstructionPoint): Vec | undefined {
  const edge = point.edge;
  if (edge === undefined || !isEdge(solid, edge) || !hasSegment(solid, edge)) return undefined;
  const share = pointShare(point);
  if (!('share' in share)) return undefined;
  const [p, q] = [solid.vertices[edge[0]], solid.vertices[edge[1]]];
  return add(p, times(minus(q, p), share.share));
}

// ---- Helpers -----------------------------------------------------------------------------------------------------------------

/** A round solid's helper, which the points made before it define, not a polyhedron's faces. */
export const isRoundHelper = <T extends { readonly kind: string }>(
  helper: T,
): helper is Extract<T, { readonly kind: 'diameter' | 'rim' | 'generator' }> =>
  helper.kind === 'diameter' || helper.kind === 'rim' || helper.kind === 'generator';

export const helperPointId = (helper: Helper, index = 0) =>
  helper.kind === 'midline' ? `${helper.id}${index === 0 ? 'a' : 'b'}` : helper.kind === 'diameter' ? `${helper.id}a` : helper.id;

/** The ids of the points a helper makes: none for a segment between points, or a cone's generatrix, which are others'. */
export const helperPointIds = (helper: Helper): string[] =>
  helper.kind === 'chord'
    ? []
    : helper.kind === 'midline'
      ? [helperPointId(helper, 0), helperPointId(helper, 1)]
      : [helperPointId(helper)];

/** A triangular face as U and the side VW opposite it, in the face's own order from U. */
function triangleFrom(solid: ConstructionSolid, face: BoxFace, vertex: BoxVertex): readonly [BoxVertex, BoxVertex, BoxVertex] {
  const corners = solid.topology.faces[face] ?? [];
  const index = corners.indexOf(vertex);
  return [vertex, corners[(index + 1) % 3] as BoxVertex, corners[(index + 2) % 3] as BoxVertex];
}

/** The foot of the pyramid's height: the apex projected perpendicularly onto the actual base plane. */
function heightFoot(solid: ConstructionSolid): { readonly apex: Vec; readonly foot: Vec } {
  const { topology, vertices } = solid;
  const [a, b, c] = (topology.faces[topology.lowerBase] ?? []).map((name) => vertices[name]) as [Vec, Vec, Vec];
  const n = unit(cross(minus(b, a), minus(c, a)));
  const apex = vertices[topology.apex as BoxVertex];
  return { apex, foot: minus(apex, times(n, dot(minus(apex, a), n))) };
}

/** Where the point lies against the base polygon: on a vertex, inside or on its border, or outside. */
function baseLocation(
  solid: ConstructionSolid,
  point: Vec,
): { readonly vertex: BoxVertex | undefined; readonly inside: boolean } {
  const { topology, vertices } = solid;
  const corners = topology.faces[topology.lowerBase] ?? [];
  const vertex = corners.find((name) => length(minus(vertices[name], point)) < 1e-9);
  const points = corners.map((name) => vertices[name]);
  const normal = cross(minus(points[1] as Vec, points[0] as Vec), minus(points[2] as Vec, points[0] as Vec));
  const inside = points.every((p, index) => {
    const q = points[(index + 1) % points.length] as Vec;
    return dot(cross(minus(q, p), minus(point, p)), normal) >= -1e-12;
  });
  return { vertex, inside };
}

/** A round solid's helper's geometry from its definition and the points already made, which a segment's ends are found among. */
function roundHelperGeometry(solid: ConstructionSolid, helper: Helper, known: readonly NamedPoint[]): HelperGeometry | undefined {
  const radius = roundRadius(solid);
  const own = (id: string) => known.find((entry) => entry.id === id);
  if (helper.kind === 'rim') {
    const at = add(baseCentre(solid, helper.base), [
      radius * Math.cos(helper.azimuth * DEG),
      radius * Math.sin(helper.azimuth * DEG),
      0,
    ]);
    const id = helperPointId(helper);
    return {
      segment: false,
      from: at,
      to: at,
      ends: [pointRef(id), pointRef(id)],
      points: [{ id, label: helper.name, at, role: { kind: 'rim', base: helper.base, azimuth: helper.azimuth } }],
      guide: undefined,
    };
  }
  if (helper.kind === 'generator' && solid.cone !== undefined) {
    // A cone's generatrix SA, from the apex to A: it makes no point of its own.
    const point = own(helper.through);
    if (point?.at === undefined) return undefined;
    return {
      segment: true,
      from: solid.cone.apex,
      to: point.at,
      ends: [pointRef(SOLID_POINTS.apex), pointRef(point.id)],
      points: [],
      guide: undefined,
    };
  }
  if (helper.kind === 'generator') {
    // Through a point of the lower circle, its other end A₁ = A + OO₁ above it; through one of the upper circle, A = A₁ − OO₁
    // below it. The segment runs from the lower end either way.
    const point = own(helper.through);
    const line = point?.at === undefined ? undefined : generatrixThrough(solid, point.at);
    if (point === undefined || line === undefined) return undefined;
    const upper = baseOfPoint(solid, point.at as Vec) === 'upper';
    const end = upper ? line.lower : line.upper;
    const id = helperPointId(helper);
    const made = { id, label: helper.end, at: end, role: { kind: 'generator-end' as const, start: pointRef(point.id) } };
    return {
      segment: true,
      from: line.lower,
      to: line.upper,
      ends: upper ? [pointRef(id), pointRef(point.id)] : [pointRef(point.id), pointRef(id)],
      points: [made],
      guide: undefined,
    };
  }
  if (helper.kind === 'diameter') {
    // A base's diameter through a point of its circle, through that base's centre.
    const point = own(helper.through);
    if (point?.at === undefined) return undefined;
    const base = baseOfPoint(solid, point.at);
    const centre = base === undefined ? solid.centre : baseCentre(solid, base);
    const opposite = minus(times(centre, 2), point.at);
    const id = helperPointId(helper);
    return {
      segment: true,
      from: opposite,
      to: point.at,
      ends: [pointRef(id), pointRef(point.id)],
      points: [{ id, label: helper.ends[0], at: opposite, role: { kind: 'diameter-end', opposite: pointRef(point.id) } }],
      guide: undefined,
    };
  }
  return undefined;
}

/**
 * A segment between two points of any solid with a construction: vertices of a polyhedron, the points built on it or a round
 * solid's own, on any edges, faces or bases. It refers to its ends, so it follows them as they or the solid change.
 */
function chordGeometry(
  solid: ConstructionSolid,
  helper: Extract<Helper, { kind: 'chord' }>,
  known: readonly NamedPoint[],
): HelperGeometry | undefined {
  const [from, to] = helper.ends.map((end) => chordEndAt(solid, end, known));
  if (from === undefined || to === undefined) return undefined;
  return {
    segment: true,
    from,
    to,
    ends: [chordEndRef(helper.ends[0]), chordEndRef(helper.ends[1])],
    points: [],
    guide: undefined,
  };
}

export function helperGeometry(solid: ConstructionSolid, helper: Helper, known: readonly NamedPoint[] = []): HelperGeometry {
  const { vertices } = solid;
  if (helper.kind === 'chord') {
    const geometry = chordGeometry(solid, helper, known);
    if (geometry === undefined) throw new Error(`The helper ${helper.id} is not on this solid.`);
    return geometry;
  }
  if (isRoundHelper(helper)) {
    const geometry = roundHelperGeometry(solid, helper, known);
    if (geometry === undefined) throw new Error(`The helper ${helper.id} is not on this solid.`);
    return geometry;
  }
  if (helper.kind === 'height') {
    const { apex, foot } = heightFoot(solid);
    const where = baseLocation(solid, foot);
    const id = helperPointId(helper);
    return {
      segment: true,
      from: apex,
      to: foot,
      ends: [vertexRef(solid.topology.apex as BoxVertex), pointRef(id)],
      points: [{ id, label: helper.foot, at: foot, role: { kind: 'height-foot', vertex: where.vertex, inside: where.inside } }],
      guide: undefined,
    };
  }
  if (helper.kind === 'midline') {
    const [v, w] = helper.side;
    const u = (solid.topology.faces[helper.face] ?? []).find((corner) => corner !== v && corner !== w) as BoxVertex;
    const [p, q] = [middle(vertices[u], vertices[v]), middle(vertices[u], vertices[w])];
    const [first, second] = [helperPointId(helper, 0), helperPointId(helper, 1)];
    return {
      segment: true,
      from: p,
      to: q,
      ends: [pointRef(first), pointRef(second)],
      points: [
        { id: first, label: helper.ends[0], at: p, role: { kind: 'midpoint', ends: [u, v] } },
        { id: second, label: helper.ends[1], at: q, role: { kind: 'midpoint', ends: [u, w] } },
      ],
      guide: undefined,
    };
  }
  if (helper.kind !== 'median' && helper.kind !== 'altitude' && helper.kind !== 'bisector') {
    throw new Error(`The helper ${helper.id} is not on this solid.`);
  }
  const triangle = triangleFrom(solid, helper.face, helper.vertex);
  const [u, v, w] = triangle;
  const [pu, pv, pw] = [vertices[u], vertices[v], vertices[w]];
  const side = minus(pw, pv);
  let foot: Vec;
  let role: PointRole;
  let guide: readonly [Vec, Vec] | undefined;
  if (helper.kind === 'median') {
    foot = middle(pv, pw);
    role = { kind: 'midpoint', ends: [v, w] };
  } else if (helper.kind === 'bisector') {
    // The internal bisector divides the opposite side in the ratio of the adjacent sides: VT : TW = UV : UW.
    const [uv, uw] = [length(minus(pv, pu)), length(minus(pw, pu))];
    foot = add(pv, times(side, uv / (uv + uw)));
    role = { kind: 'bisector-foot', triangle };
  } else {
    // The perpendicular from U to the line VW, whose foot lies beyond V or W in an obtuse triangle.
    const t = dot(minus(pu, pv), side) / dot(side, side);
    foot = add(pv, times(side, t));
    const beyond = t < -1e-9 ? pv : t > 1 + 1e-9 ? pw : undefined;
    guide = beyond === undefined ? undefined : [beyond, foot];
    role = { kind: 'altitude-foot', triangle, beyond: beyond !== undefined };
  }
  const id = helperPointId(helper);
  return {
    segment: true,
    from: pu,
    to: foot,
    ends: [vertexRef(u), pointRef(id)],
    points: [{ id, label: helper.foot, at: foot, role }],
    guide,
  };
}

/** What a helper is to be: its kind and what defines it; its labels are given when it is made. */
export type HelperDraft =
  | { readonly kind: 'median' | 'altitude' | 'bisector'; readonly face: BoxFace; readonly vertex: BoxVertex }
  | { readonly kind: 'midline'; readonly face: BoxFace; readonly side: readonly [BoxVertex, BoxVertex] }
  | { readonly kind: 'height' }
  | { readonly kind: 'diameter'; readonly through: string }
  | { readonly kind: 'chord'; readonly ends: readonly [string, string] }
  | { readonly kind: 'rim'; readonly base: 'lower' | 'upper'; readonly azimuth: number }
  | { readonly kind: 'generator'; readonly through: string };

/** Why the solid has no such helper: a round solid's from its points, a polyhedron's from its faces and apex. */
export function helperProblem(
  solid: ConstructionSolid,
  draft: HelperDraft,
  known: readonly NamedPoint[] = [],
): HelperProblem | undefined {
  const at = (id: string) => known.find((entry) => entry.id === id);
  if (draft.kind === 'chord') {
    const [p, q] = draft.ends.map((end) => chordEndAt(solid, end, known));
    if (p === undefined || q === undefined) return { code: 'chord-points' };
    if (draft.ends[0] === draft.ends[1] || length(minus(p, q)) < 1e-9) return { code: 'chord-coincident', ends: draft.ends };
    return undefined;
  }
  if (isRoundHelper(draft)) {
    if (axisOf(solid) === undefined) return { code: 'round-only' };
    if (draft.kind === 'rim' && draft.base === 'upper' && solid.cone !== undefined) return { code: 'one-base' };
    if (draft.kind === 'rim') {
      return Number.isFinite(draft.azimuth) && draft.azimuth >= 0 && draft.azimuth <= 360 ? undefined : { code: 'rim-angle' };
    }
    if (draft.kind === 'generator') {
      // A cone's generatrix runs from its base's circle to the apex; a cylinder's through a point of either circle.
      const point = at(draft.through);
      return point?.at !== undefined && onRim(solid, point.at)
        ? undefined
        : { code: 'generator-point', cone: solid.cone !== undefined };
    }
    if (draft.kind === 'diameter') {
      const point = at(draft.through);
      return point?.at !== undefined && onRim(solid, point.at) ? undefined : { code: 'diameter-point' };
    }
    return undefined;
  }
  if (axisOf(solid) !== undefined) return { code: 'no-faces' };
  if (draft.kind === 'height') return solid.topology.apex === undefined ? { code: 'no-apex' } : undefined;
  const corners = solid.topology.faces[draft.face];
  if (corners === undefined || corners.length !== 3) return { code: 'triangle-face' };
  if (draft.kind === 'midline') {
    return corners.includes(draft.side[0]) && corners.includes(draft.side[1]) && draft.side[0] !== draft.side[1]
      ? undefined
      : { code: 'triangle-side', face: draft.face };
  }
  return corners.includes(draft.vertex) ? undefined : { code: 'triangle-vertex', face: draft.face };
}

/** The draft a helper was made from, which `helperProblem` checks against the solid as it is now. */
export function draftOf(helper: Helper): HelperDraft {
  switch (helper.kind) {
    case 'median':
    case 'altitude':
    case 'bisector':
      return { kind: helper.kind, face: helper.face, vertex: helper.vertex };
    case 'midline':
      return { kind: 'midline', face: helper.face, side: helper.side };
    case 'height':
      return { kind: 'height' };
    case 'diameter':
      return { kind: 'diameter', through: helper.through };
    case 'chord':
      return { kind: 'chord', ends: helper.ends };
    case 'rim':
      return { kind: 'rim', base: helper.base, azimuth: helper.azimuth };
    case 'generator':
      return { kind: 'generator', through: helper.through };
  }
}

/** Whether the solid still has what a helper is drawn in: after its base changes, a face or a vertex may be gone. */
export const helperValid = (solid: ConstructionSolid, helper: Helper, known: readonly NamedPoint[] = []) =>
  helperProblem(solid, draftOf(helper), known) === undefined;

const sameSide = (a: readonly [BoxVertex, BoxVertex], b: readonly [BoxVertex, BoxVertex]) =>
  (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);

/** A helper already made that a draft would make again: the same construction, by what defines it. */
export function sameHelper(state: Elements, draft: HelperDraft): Helper | undefined {
  const known = namedPoints(state);
  const position = (id: string) => known.find((entry) => entry.id === id)?.at;
  return state.helpers.find((helper) => {
    if (helper.kind !== draft.kind) return false;
    switch (draft.kind) {
      case 'height':
        return true;
      case 'midline':
        return helper.kind === 'midline' && helper.face === draft.face && sameSide(helper.side, draft.side);
      case 'median':
      case 'altitude':
      case 'bisector':
        return 'vertex' in helper && helper.face === draft.face && helper.vertex === draft.vertex;
      case 'rim':
        return (
          helper.kind === 'rim' &&
          helper.base === draft.base &&
          Math.abs(((helper.azimuth - draft.azimuth + 540) % 360) - 180) < 1e-9
        );
      case 'generator': {
        if (helper.kind !== 'generator') return false;
        if (helper.through === draft.through) return true;
        // A cylinder's generatrix is another's through its other end: the same lower end.
        const [a, b] = [position(helper.through), position(draft.through)];
        const [p, q] = [a, b].map((point) => (point === undefined ? undefined : generatrixThrough(state.solid, point)));
        return p !== undefined && q !== undefined && length(minus(p.lower, q.lower)) < 1e-9;
      }
      case 'diameter': {
        if (helper.kind !== 'diameter') return false;
        // A base's diameter is another's where it runs through the same point or the one opposite it.
        const [a, b] = [position(helper.through), position(draft.through)];
        if (a === undefined || b === undefined) return false;
        const base = baseOfPoint(state.solid, a);
        if (base === undefined || base !== baseOfPoint(state.solid, b)) return false;
        const centre = baseCentre(state.solid, base);
        return length(minus(a, b)) < 1e-9 || length(minus(add(a, b), times(centre, 2))) < 1e-9;
      }
      case 'chord':
        return (
          helper.kind === 'chord' &&
          ((helper.ends[0] === draft.ends[0] && helper.ends[1] === draft.ends[1]) ||
            (helper.ends[0] === draft.ends[1] && helper.ends[1] === draft.ends[0]))
        );
    }
    return false;
  });
}

/**
 * Which other helpers from the same vertex of the same triangle coincide with this one there, as the median, the altitude and
 * the bisector of an isosceles triangle do from its apex: said, never assumed.
 */
export function coincidentKinds(solid: ConstructionSolid, helper: Helper): ('median' | 'altitude' | 'bisector')[] {
  if (!(helper.kind === 'median' || helper.kind === 'altitude' || helper.kind === 'bisector') || !helperValid(solid, helper)) {
    return [];
  }
  const own = helperGeometry(solid, helper);
  return (['median', 'altitude', 'bisector'] as const).filter((kind) => {
    if (kind === helper.kind) return false;
    const other = helperGeometry(solid, { ...helper, kind });
    return length(minus(other.to, own.to)) < 1e-9;
  });
}

/** What else is built on a point or a helper: the points on its segment, the segments and diameters from its points. */
export function dependentsOf(
  state: Pick<ConstructionState, 'points' | 'helpers'>,
  helperId: string | undefined,
  pointIds: readonly string[],
): { readonly kind: 'point' | 'helper'; readonly id: string }[] {
  return [
    ...state.points
      .filter((point) => helperId !== undefined && point.segment === helperId)
      .map((point) => ({ kind: 'point' as const, id: point.id })),
    ...state.helpers
      .filter(
        (helper) =>
          (helper.kind === 'chord' && helper.ends.some((end) => pointIds.includes(end))) ||
          (helper.kind === 'diameter' && pointIds.includes(helper.through)),
      )
      .map((helper) => ({ kind: 'helper' as const, id: helper.id })),
  ];
}

// ---- Named points ------------------------------------------------------------------------------------------------------------

const idOrder = (id: string) => Number(id.slice(1));
const findHelper = (state: Pick<ConstructionState, 'helpers'>, id: string) => state.helpers.find((helper) => helper.id === id);
const findPoint = (state: Pick<ConstructionState, 'points'>, id: string) => state.points.find((point) => point.id === id);

/** A round solid's own named points: a cylinder's base centres O and O₁, a cone's apex S and base centre O. */
function solidPoints(solid: ConstructionSolid): NamedPoint[] {
  const base = (id: string, at: Vec, which: 'lower' | 'upper'): NamedPoint => ({
    id,
    label: undefined,
    at,
    role: { kind: 'base-centre', base: which },
    helper: undefined,
  });
  if (solid.cone !== undefined) {
    return [
      { id: SOLID_POINTS.apex, label: undefined, at: solid.cone.apex, role: { kind: 'apex' }, helper: undefined },
      base(SOLID_POINTS.lowerBaseCentre, [0, 0, 0], 'lower'),
    ];
  }
  if (solid.cylinder !== undefined) {
    return [
      base(SOLID_POINTS.lowerBaseCentre, [0, 0, 0], 'lower'),
      base(SOLID_POINTS.upperBaseCentre, solid.cylinder.axis, 'upper'),
    ];
  }
  return [];
}

/** The named points a helper is drawn from: a generatrix's or a diameter's point, a segment's ends that are points. */
const helperInputs = (helper: Helper): readonly string[] =>
  helper.kind === 'chord'
    ? helper.ends.filter((end) => !end.startsWith(VERTEX_END))
    : helper.kind === 'generator' || helper.kind === 'diameter'
      ? [helper.through]
      : [];

/**
 * Every named point, in the order made: the solid's own first, then the points of edges and segments and those helpers made,
 * each found from what defines it, as a point on a diameter or a segment between points is. Each waits for the points it is
 * found from, so that a segment whose end was changed to a point made after it still carries the points built on it; what
 * never becomes ready, as in a cycle, is found as missing, in the order made.
 */
export function namedPoints(state: Elements): NamedPoint[] {
  const known = solidPoints(state.solid);
  const pending = [
    ...state.points.map((point) => ({ order: idOrder(point.id), point, helper: undefined })),
    ...state.helpers.map((helper) => ({ order: idOrder(helper.id), point: undefined, helper })),
  ].sort((a, b) => a.order - b.order);
  const ids = new Set(known.map((point) => point.id));
  const inputsOf = (item: (typeof pending)[number]): readonly string[] => {
    if (item.helper !== undefined) return helperInputs(item.helper);
    const helper = item.point?.segment === undefined ? undefined : findHelper(state, item.point.segment);
    return helper === undefined ? [] : helperInputs(helper);
  };
  const take = ({ point, helper }: (typeof pending)[number]) => {
    if (point !== undefined) known.push(segmentPointOf(state, point, known));
    else if (helper !== undefined && helperValid(state.solid, helper, known)) {
      known.push(...helperGeometry(state.solid, helper, known).points.map((entry) => ({ ...entry, helper: helper.id })));
    }
    for (const id of [...(point === undefined ? [] : [point.id]), ...(helper === undefined ? [] : helperPointIds(helper))]) {
      ids.add(id);
    }
  };
  while (pending.length > 0) {
    const ready = pending.findIndex((item) => inputsOf(item).every((id) => ids.has(id)));
    take(pending.splice(Math.max(ready, 0), 1)[0] as (typeof pending)[number]);
  }
  return known;
}

export const namedPoint = (state: Elements, id: string) => namedPoints(state).find((point) => point.id === id);

/** The round solid's own axis as a segment from O: OO₁, or SO's points counted from O. */
const axisEnds = (solid: ConstructionSolid): readonly [EndRef, EndRef] => [
  pointRef(SOLID_POINTS.lowerBaseCentre),
  pointRef(solid.cone !== undefined ? SOLID_POINTS.apex : SOLID_POINTS.upperBaseCentre),
];

/** An edge's point, or a point on a helper's segment or the axis. */
function segmentPointOf(state: Elements, point: ConstructionPoint, known: readonly NamedPoint[]): NamedPoint {
  const base = { id: point.id, label: point.name, helper: undefined };
  if (point.segment === undefined) {
    return { ...base, at: edgePointPosition(state.solid, point), role: { kind: 'edge-point', point } };
  }
  const helper = findHelper(state, point.segment);
  const axis = axisOf(state.solid);
  const geometry =
    point.segment === AXIS_SEGMENT && axis !== undefined
      ? { segment: true, from: [0, 0, 0] as Vec, to: axis, ends: axisEnds(state.solid) }
      : helper !== undefined && helperValid(state.solid, helper, known)
        ? helperGeometry(state.solid, helper, known)
        : undefined;
  if (geometry === undefined || !geometry.segment) {
    return { ...base, at: undefined, role: { kind: 'segment-point', point, ends: undefined } };
  }
  const reversed = point.reversed === true;
  const [from, to] = reversed ? [geometry.to, geometry.from] : [geometry.from, geometry.to];
  const ends: readonly [EndRef, EndRef] = reversed ? [geometry.ends[1], geometry.ends[0]] : geometry.ends;
  const share = pointShare(point);
  const at = 'share' in share ? add(from, times(minus(to, from), share.share)) : undefined;
  return { ...base, at, role: { kind: 'segment-point', point, ends } };
}

// ---- What a condition requires -----------------------------------------------------------------------------------------------

/** What one condition requires of the plane: points it passes through, directions it holds, an angle to an axis. */
export type ValidRequirement = {
  readonly points: readonly Vec[];
  readonly perpendicular: readonly Vec[];
  readonly angle?: { axis: Vec; cos: number };
};
export type Requirement = ValidRequirement | { readonly error: ConstructionDiagnostic };

export const ANGLE_LIMITS = { min: 0, max: 90 } as const;
/** A trace's angle to an edge, from the edge towards the face's inside: 0° along it, 90° across it, up to 180°. */
export const TRACE_ANGLE_LIMITS = { min: 0, max: 180 } as const;

export function angleProblem(
  degrees: number | undefined,
  relation: 'face-angle' | 'trace-angle' = 'face-angle',
): ConstructionDiagnostic | undefined {
  if (degrees === undefined || !Number.isFinite(degrees)) return { code: 'angle-missing' };
  const limits = relation === 'trace-angle' ? TRACE_ANGLE_LIMITS : ANGLE_LIMITS;
  return degrees < limits.min || degrees > limits.max ? { code: 'angle-range', relation } : undefined;
}

/**
 * The direction in a face at an angle θ to its edge PQ: t = cos θ · e + sin θ · m, with e along P → Q and m in the face, across
 * e towards the face's inside. For the lower base and AB this is the angle counter-clockwise from AB seen from above.
 */
export function traceDirection(
  solid: ConstructionSolid,
  face: BoxFace,
  [p, q]: readonly [BoxVertex, BoxVertex],
  degrees: number,
): Vec {
  const corners = (solid.topology.faces[face] ?? []).map((name) => solid.vertices[name]);
  const [from, to] = [solid.vertices[p], solid.vertices[q]];
  const e = unit(minus(to, from));
  const inside = minus(
    times(
      corners.reduce<Vec>((sum, corner) => add(sum, corner), [0, 0, 0]),
      1 / corners.length,
    ),
    from,
  );
  const m = unit(minus(inside, times(e, dot(inside, e))));
  return add(times(e, Math.cos(degrees * DEG)), times(m, Math.sin(degrees * DEG)));
}

/** Why an element is not one of the solid's now: after its base changes, a vertex, an edge or a face may be gone. */
export function elementProblem(state: Elements, element: Element): ConstructionDiagnostic | undefined {
  const { topology } = state.solid;
  switch (element.kind) {
    case 'vertex':
      return topology.vertices.includes(element.vertex) ? undefined : { code: 'vertex-missing', vertex: element.vertex };
    case 'segment':
      return hasSegment(state.solid, element.ends) ? undefined : { code: 'segment-missing', ends: element.ends };
    case 'face':
      return topology.faces[element.face] === undefined ? { code: 'face-missing', face: element.face } : undefined;
    case 'point': {
      const point = findPoint(state, element.id);
      if (
        point?.segment === undefined &&
        point?.edge !== undefined &&
        !(isEdge(state.solid, point.edge) && hasSegment(state.solid, point.edge))
      ) {
        return { code: 'point-edge-missing', point: point.id, edge: point.edge };
      }
      const known = namedPoints(state);
      const helper = state.helpers.find((entry) => helperPointIds(entry).includes(element.id));
      return helper !== undefined && !helperValid(state.solid, helper, known)
        ? { code: 'helper-point-missing', helper: helper.id }
        : undefined;
    }
    case 'helper': {
      const helper = findHelper(state, element.id);
      return helper !== undefined && !helperValid(state.solid, helper, namedPoints(state))
        ? { code: 'helper-missing', helper: helper.id }
        : undefined;
    }
    case 'reference':
      return referencePlanesOf(state.solid).includes(element.plane) ? undefined : { code: 'reference-missing' };
    case 'axis':
      return axisOf(state.solid) === undefined ? { code: 'axis-missing' } : undefined;
    case 'plane':
      return state.solid.cylinder === undefined ? { code: 'plane-missing' } : undefined;
  }
}

/** A segment's ends now, of an element that is one: an edge, a diagonal, the axis or a helper's segment. */
export function segmentEnds(state: Elements, element: Element): readonly [Vec, Vec] | undefined {
  if (element.kind === 'segment') {
    if (!hasSegment(state.solid, element.ends)) return undefined;
    return [state.solid.vertices[element.ends[0]], state.solid.vertices[element.ends[1]]];
  }
  if (element.kind === 'axis') {
    const axis = axisOf(state.solid);
    return axis === undefined ? undefined : [[0, 0, 0], axis];
  }
  if (element.kind === 'helper') {
    const helper = findHelper(state, element.id);
    const known = namedPoints(state);
    if (helper === undefined || !helperValid(state.solid, helper, known)) return undefined;
    const { from, to, segment } = helperGeometry(state.solid, helper, known);
    return segment ? [from, to] : undefined;
  }
  return undefined;
}

export function requirementOf(state: Elements & Pick<ConstructionState, 'planeNormals'>, condition: Condition): Requirement {
  const { element, relation } = condition;
  const problem = elementProblem(state, element);
  if (problem !== undefined) return { error: problem };
  if (relation === 'through') {
    if (element.kind === 'vertex') return { points: [state.solid.vertices[element.vertex]], perpendicular: [] };
    if (element.kind === 'point') {
      const point = namedPoint(state, element.id);
      if (point === undefined) return { error: { code: 'point-gone' } };
      if (point.at === undefined) {
        const own = findPoint(state, element.id);
        const share = own === undefined ? undefined : pointShare(own);
        return {
          error: {
            code: 'point-undefined',
            point: element.id,
            ratio: share !== undefined && 'problem' in share ? share.problem : undefined,
          },
        };
      }
      return { points: [point.at], perpendicular: [] };
    }
  }
  if (element.kind === 'plane') {
    const normal = state.planeNormals?.[0];
    if (normal === undefined) return { error: { code: 'first-plane-undefined' } };
    const angle = angleProblem(condition.angleDeg);
    if (angle !== undefined) return { error: angle };
    // The smaller dihedral angle between the planes: |n₁ · n₂| = cos α.
    return { points: [], perpendicular: [], angle: { axis: normal, cos: Math.cos((condition.angleDeg as number) * DEG) } };
  }
  if (element.kind === 'segment' || element.kind === 'helper' || element.kind === 'axis') {
    const ends = segmentEnds(state, element);
    if (ends === undefined) return { error: { code: 'segment-gone' } };
    if (length(minus(ends[1], ends[0])) < EPSILON) return { error: { code: 'segment-degenerate' } };
    const direction = unit(minus(ends[1], ends[0]));
    if (relation === 'contains') return { points: [ends[0], ends[1]], perpendicular: [] };
    if (relation === 'parallel') return { points: [], perpendicular: [direction] };
    if (relation === 'perpendicular') {
      // n ∥ d: n is perpendicular to the two directions perpendicular to d.
      const first = perpendicularTo(direction);
      return { points: [], perpendicular: [first, cross(direction, first)] };
    }
  }
  if (element.kind === 'face' || element.kind === 'reference') {
    const normal = element.kind === 'reference' ? referenceNormal(element.plane) : faceNormal(state.solid, element.face);
    if (relation === 'face-perpendicular') return { points: [], perpendicular: [normal] };
    if (relation === 'face-parallel') {
      const first = perpendicularTo(normal);
      return { points: [], perpendicular: [first, cross(normal, first)] };
    }
    if (relation === 'face-angle') {
      const angle = angleProblem(condition.angleDeg);
      if (angle !== undefined) return { error: angle };
      // The angle between two planes is the acute one between their normals: |n · f| = cos θ.
      return { points: [], perpendicular: [], angle: { axis: normal, cos: Math.cos((condition.angleDeg as number) * DEG) } };
    }
    if (relation === 'trace-angle' && element.kind === 'face') {
      const edge = condition.edge;
      const corners = state.solid.topology.faces[element.face] ?? [];
      if (edge === undefined || !edge.every((end) => corners.includes(end)) || !isEdge(state.solid, edge)) {
        return { error: { code: 'trace-edge', face: element.face } };
      }
      const angle = angleProblem(condition.angleDeg, 'trace-angle');
      if (angle !== undefined) return { error: angle };
      // The trace runs along t: the plane holds that direction, n · t = 0; its position is left to points or the position.
      return {
        points: [],
        perpendicular: [traceDirection(state.solid, element.face, edge, condition.angleDeg as number)],
      };
    }
  }
  return { error: { code: 'not-applicable' } };
}

/** Whether two elements are the same reference. */
export const sameElement = (a: Element, b: Element) => elementKey(a) === elementKey(b);

/** A stable key of an element, for comparing and for lists. */
export const elementKey = (element: Element): string =>
  element.kind === 'vertex'
    ? `v:${element.vertex}`
    : element.kind === 'point'
      ? `p:${element.id}`
      : element.kind === 'segment'
        ? `s:${element.ends[0]}-${element.ends[1]}`
        : element.kind === 'helper'
          ? `h:${element.id}`
          : element.kind === 'reference'
            ? `r:${element.plane}`
            : element.kind === 'axis'
              ? 'a:axis'
              : element.kind === 'plane'
                ? 'q:0'
                : `f:${element.face}`;
