/**
 * What the construction view draws over the model: a section builder's plane, points, auxiliary segments, handles and the
 * sections' outlines, on the solid's own vertices, edges and faces or a round solid's circles; and what a tap on it may choose.
 * Display only: never a printed object, a cutting tool or a connector's input.
 */
import {
  type BoxLikeShape,
  ballCentreMm,
  ballRadiusMm,
  ballSection,
  boxTopologyOf,
  boxVertices,
  roundDimensionsMm,
  toGltfPosition,
} from '@stereometry-3d/engine';
import {
  type BoxFace,
  type BoxSegment,
  type BoxVertex,
  boxFacesHolding,
  type ConeShape,
  type CylinderShape,
  canonicalSegment,
  type PhysicalScale,
  type PrismTopology,
} from '@stereometry-3d/schema';
import { type SegmentKey, segmentKey } from './names.ts';
import type { ReferencePlane } from './planeBuilder.ts';
import type { BuilderOverlay, HandleId } from './planeBuilderView.ts';

export { canonicalSegment };

/** The construction view, while it is open: the section builder's, or the ball's planes' editing. */
export type ConstructionField = 'builder' | 'ball';

type Vec = readonly [number, number, number];

/** The solid and scale a drawing is of: the latest construction revision's, which every part of the drawing shares. */
export interface ConstructionModel {
  readonly shape: BoxLikeShape | CylinderShape | ConeShape | { readonly kind: 'ball' };
  readonly scale: PhysicalScale;
}

/**
 * The construction as drafted, which the view draws over the model at once. Its plane, handles, points and outlines are all of
 * one revision of the construction, on the solid and scale of `model`; the model shown under it may still be an earlier one.
 */
export interface ConstructionDraft {
  /** The solid and scale of this revision; without them, the drawing is placed on the model shown. */
  readonly model?: ConstructionModel | undefined;
  /** A face chosen, or the face a triangle's helper is drawn on. */
  readonly face?: BoxFace | undefined;
  /** The edge a new point is put on. */
  readonly pointEdge?: BoxSegment | undefined;
  /** A section builder's plane, points, auxiliary segments and handles, in its solid's coordinates. */
  readonly builder?: BuilderOverlay | undefined;
  /** A ball's planes being edited: each one's offset from the centre in percent of the radius, by plane index. */
  readonly ball?: { readonly offsets: readonly number[] } | undefined;
  /** The planes' outlines on the solid, in millimetres, by section index: the engine's, of the same revision. */
  readonly outlines?: readonly (readonly Vec[])[] | undefined;
  /** Millimetres per unit of the builder's construction frame, the engine's, which its drawing is scaled by. */
  readonly frameScaleMm?: number | undefined;
}

/**
 * The display-only geometry of a construction, in the preview's glTF coordinates: the solid's own vertices and edges, its faces'
 * outward normals for telling hidden edges and vertices, the builder's drawing and the sections' corners.
 */
export interface ConstructionGeometry {
  readonly vertices: readonly BoxVertex[];
  readonly points: Readonly<Record<string, readonly [number, number, number]>>;
  readonly edges: readonly {
    readonly key: SegmentKey;
    readonly ends: readonly [BoxVertex, BoxVertex];
    readonly faces: readonly number[];
  }[];
  readonly faces: readonly {
    readonly name: BoxFace;
    readonly corners: readonly BoxVertex[];
    readonly normal: readonly [number, number, number];
    readonly point: readonly [number, number, number];
  }[];
  /** The face chosen, drawn marked. */
  readonly referenceFace: BoxFace | undefined;
  /** The faces each vertex lies on, by their indices in `faces`: a vertex all of whose faces turn away is hidden. */
  readonly vertexFaces: Readonly<Record<string, readonly number[]>>;
  readonly pointEdge: { readonly ends: readonly [BoxVertex, BoxVertex] } | undefined;
  /** The corners of each section by its index, by their ids among `points`; none without a plane. */
  readonly sections: readonly (readonly string[])[];
  /** The section builder's drawing, by ids among `points`. */
  readonly builder?:
    | {
        readonly plane: readonly string[];
        readonly secondPlane: readonly string[] | undefined;
        readonly stale: boolean;
        readonly points: readonly { readonly id: string; readonly name: string }[];
        /** The extensions of sides out to an altitude's foot, dashed. */
        readonly guides: readonly (readonly [string, string])[];
        readonly handles: readonly { readonly id: HandleId; readonly at: string; readonly from: string; readonly step: string }[];
        readonly thirdPlane?: readonly string[] | undefined;
      }
    | undefined;
  /**
   * A cylinder: its base circles, the one of a base plane chosen marked; the points of each circle a tap on it picks, one per
   * degree of φ from +X towards +Y; and the arrow from O along +X that φ is taken from.
   */
  readonly cylinder?:
    | {
        /** Closed circles drawn as construction lines: a round solid's base circles, a ball's equator and meridians. */
        readonly guides: readonly { readonly plane: string; readonly ids: readonly string[] }[];
        readonly reference: ReferencePlane | undefined;
        readonly rim: { readonly lower: readonly string[]; readonly upper: readonly string[] };
        readonly arrow?: readonly [string, string] | undefined;
      }
    | undefined;
}

// The guides' circles: sparse, few enough not to read as a mesh, enough to look round.
const GUIDE_SEGMENTS = 72;

/** The outlines' corners placed among the points, by section. */
function outlinePoints(
  outlines: readonly (readonly Vec[])[],
  points: Record<string, readonly [number, number, number]>,
): string[][] {
  return outlines.map((contour, index) =>
    contour.map((corner, cornerIndex) => {
      const id = `S${index}-${cornerIndex}`;
      points[id] = toGltfPosition(corner);
      return id;
    }),
  );
}

/** A cylinder's construction geometry: its circles to see and pick, the builder's drawing, and the sections' outlines. */
function cylinderConstructionGeometry(
  shape: CylinderShape | ConeShape,
  scale: PhysicalScale,
  draft: ConstructionDraft,
): ConstructionGeometry {
  const points: Record<string, readonly [number, number, number]> = {};
  const { radius, height, offset } = roundDimensionsMm(shape, scale);
  const sections = outlinePoints(draft.outlines ?? [], points);
  const circle = (base: 'lower' | 'upper', count: number, prefix: string) =>
    Array.from({ length: count }, (_, index) => {
      const t = (2 * Math.PI * index) / count;
      const id = `${prefix}-${base}-${index}`;
      points[id] = toGltfPosition([
        (base === 'upper' ? offset : 0) + radius * Math.cos(t),
        radius * Math.sin(t),
        base === 'upper' ? height : 0,
      ]);
      return id;
    });
  points['X-from'] = toGltfPosition([0, 0, 0]);
  points['X-to'] = toGltfPosition([1.25 * radius, 0, 0]);
  return {
    vertices: [],
    points,
    edges: [],
    faces: [],
    referenceFace: undefined,
    vertexFaces: {},
    pointEdge: undefined,
    sections,
    builder: draft.builder === undefined ? undefined : builderGeometry(draft.builder, draft.frameScaleMm ?? radius, points),
    cylinder: {
      // A cone has its one base, whose plane is called «base»; a cylinder two.
      guides:
        shape.kind === 'cone'
          ? [{ plane: 'base', ids: circle('lower', GUIDE_SEGMENTS, 'C') }]
          : [
              { plane: 'lower-base', ids: circle('lower', GUIDE_SEGMENTS, 'C') },
              { plane: 'upper-base', ids: circle('upper', GUIDE_SEGMENTS, 'C') },
            ],
      reference: draft.builder?.cylinder?.reference,
      rim: { lower: circle('lower', 360, 'R'), upper: shape.kind === 'cone' ? [] : circle('upper', 360, 'R') },
      arrow: ['X-from', 'X-to'],
    },
  };
}

/** The builder's drawing placed among the points, the construction frame scaled to the model's millimetres. */
function builderGeometry(
  overlay: BuilderOverlay,
  scale: number,
  points: Record<string, readonly [number, number, number]>,
): NonNullable<ConstructionGeometry['builder']> {
  const place = (id: string, at: Vec) => {
    points[id] = toGltfPosition([at[0] * scale, at[1] * scale, at[2] * scale]);
    return id;
  };
  const { plane, secondPlane, stale, handles, segments, guides } = overlay;
  for (const segment of segments) {
    place(segment.ends[0], segment.from);
    place(segment.ends[1], segment.to);
  }
  return {
    plane: plane.map((corner, index) => place(`Q0-${index}`, corner)),
    secondPlane: secondPlane?.map((corner, index) => place(`Q1-${index}`, corner)),
    stale,
    points: overlay.points.map(({ id, name, at }) => ({ id: place(id, at), name })),
    guides: guides.map(([a, b], index) => [place(`G${index}-a`, a), place(`G${index}-b`, b)] as const),
    handles: handles.map((handle) => ({
      id: handle.id,
      at: place(`H-${handle.id}`, handle.at),
      from: place(`H-${handle.id}-from`, handle.from),
      step: place(`H-${handle.id}-step`, handle.step),
    })),
    thirdPlane: overlay.thirdPlane?.map((corner, index) => place(`Q2-${index}`, corner)),
  };
}

/** A ball's height handle moves its plane by this share of the radius per step: one percent, its field's own unit. */
export const BALL_STEP_PERCENT = 1;
// A ball's knob stands this many radii from its plane, kept within the ball, which the view frames, so that it stays on screen:
// with the planes within ±80 % of r, at least 0,2 r from its plane.
const BALL_HANDLE_LENGTH = 0.4;

/**
 * A ball's planes being edited on the model: the ball's outline as construction lines, its equator and two meridians, sparse and
 * round, never its facets; each plane's square in its colour by its index, its section, the engine's own contour of the ball at
 * that offset, and its one height handle on its normal, which moves it along the fixed normal +Z by `BALL_STEP_PERCENT` of r a step.
 */
function ballConstructionGeometry(scale: PhysicalScale, offsets: readonly number[]): ConstructionGeometry {
  const points: Record<string, readonly [number, number, number]> = {};
  const radius = ballRadiusMm(scale);
  const [cx, cy, cz] = ballCentreMm(scale);
  const place = (id: string, [x, y, z]: Vec) => {
    points[id] = toGltfPosition([cx + x, cy + y, cz + z]);
    return id;
  };
  const circle = (name: string, at: (t: number) => Vec) =>
    Array.from({ length: GUIDE_SEGMENTS }, (_, index) => place(`${name}-${index}`, at((2 * Math.PI * index) / GUIDE_SEGMENTS)));
  const guides = [
    { plane: 'equator', ids: circle('E', (t) => [radius * Math.cos(t), radius * Math.sin(t), 0]) },
    { plane: 'meridian-x', ids: circle('MX', (t) => [radius * Math.cos(t), 0, radius * Math.sin(t)]) },
    { plane: 'meridian-y', ids: circle('MY', (t) => [0, radius * Math.cos(t), radius * Math.sin(t)]) },
  ];
  const sections: string[][] = [];
  const reach = 1.25 * radius;
  const squares = offsets.map((offset, index) => {
    const z = (offset / 100) * radius;
    try {
      sections[index] = ballSection(scale, offset).contour.map((corner, cornerIndex) => {
        const id = `S${index}-${cornerIndex}`;
        points[id] = toGltfPosition(corner);
        return id;
      });
    } catch {
      // A plane beyond the ball has no section, only its square.
      sections[index] = [];
    }
    return [
      [-reach, -reach],
      [reach, -reach],
      [reach, reach],
      [-reach, reach],
    ].map(([dx, dy], corner) => place(`Q${index}-${corner}`, [dx as number, dy as number, z]));
  });
  // Each plane's knob on its normal +Z through its centre, as the other solids' height knobs stand on theirs: up from a single
  // plane; of two, each away from the other, so that their arms never overlap on the axis.
  const handles = offsets.map((offset, index) => {
    const z = (offset / 100) * radius;
    const id = index === 0 ? ('move' as const) : ('move-second' as const);
    const other = offsets[1 - index];
    const up = other === undefined || offset > other || (offset === other && index === 0) ? 1 : -1;
    const at: Vec = [0, 0, Math.max(-radius, Math.min(radius, z + up * BALL_HANDLE_LENGTH * radius))];
    return {
      id,
      at: place(`H-${id}`, at),
      from: place(`H-${id}-from`, [0, 0, z]),
      step: place(`H-${id}-step`, [0, 0, at[2] + (BALL_STEP_PERCENT / 100) * radius]),
    };
  });
  return {
    vertices: [],
    points,
    edges: [],
    faces: [],
    referenceFace: undefined,
    vertexFaces: {},
    pointEdge: undefined,
    sections,
    builder: {
      plane: squares[0] ?? [],
      secondPlane: squares[1],
      stale: false,
      points: [],
      guides: [],
      handles,
    },
    cylinder: { guides, reference: undefined, rim: { lower: [], upper: [] } },
  };
}

export function constructionGeometry(
  shape: BoxLikeShape | { readonly kind: 'ball' } | CylinderShape | ConeShape,
  scale: PhysicalScale,
  draft: ConstructionDraft,
): ConstructionGeometry | undefined {
  if (shape.kind === 'ball') return draft.ball === undefined ? undefined : ballConstructionGeometry(scale, draft.ball.offsets);
  if (shape.kind === 'cylinder' || shape.kind === 'cone') {
    return draft.builder === undefined
      ? undefined
      : cylinderConstructionGeometry(shape as CylinderShape | ConeShape, scale, draft);
  }
  const vertices = boxVertices(shape, scale);
  const names = Object.keys(vertices) as BoxVertex[];
  // The solid's own vertices, edges and faces, from its vertices: a prism's of any base.
  const topology: PrismTopology = boxTopologyOf(shape);
  const points: Record<string, readonly [number, number, number]> = {};
  for (const name of names) points[name] = toGltfPosition(vertices[name]);
  const centre = names.reduce<[number, number, number]>(
    (sum, name) => [
      sum[0] + vertices[name][0] / names.length,
      sum[1] + vertices[name][1] / names.length,
      sum[2] + vertices[name][2] / names.length,
    ],
    [0, 0, 0],
  );
  const faces = topology.faceNames.map((face) => {
    const corners = (topology.faces[face] ?? []).map((name) => vertices[name]);
    // Newell's sum, turned away from the solid's centre.
    const normal: [number, number, number] = [0, 0, 0];
    corners.forEach((point, index) => {
      const next = corners[(index + 1) % corners.length] as typeof point;
      normal[0] += (point[1] - next[1]) * (point[2] + next[2]);
      normal[1] += (point[2] - next[2]) * (point[0] + next[0]);
      normal[2] += (point[0] - next[0]) * (point[1] + next[1]);
    });
    const first = corners[0] as (typeof corners)[number];
    const outward =
      normal[0] * (first[0] - centre[0]) + normal[1] * (first[1] - centre[1]) + normal[2] * (first[2] - centre[2]) >= 0 ? 1 : -1;
    return {
      name: face,
      corners: topology.faces[face] ?? [],
      normal: [normal[0] * outward, normal[2] * outward, -normal[1] * outward] as const,
      point: toGltfPosition(first),
    };
  });
  const edges = topology.edges.map((edge) => {
    const ends = canonicalSegment(edge);
    return {
      key: segmentKey(ends),
      ends,
      faces: boxFacesHolding(topology, edge).map((face) => topology.faceNames.indexOf(face)),
    };
  });
  const vertexFaces = Object.fromEntries(
    names.map((name) => [
      name,
      topology.faceNames.flatMap((face, index) => ((topology.faces[face] ?? []).includes(name) ? [index] : [])),
    ]),
  );
  const sections = outlinePoints(draft.outlines ?? [], points);
  // The builder's solid is the model's own at a longest dimension of 1, about the same origin: scaled by AB's ratio.
  const builder =
    draft.builder === undefined
      ? undefined
      : builderGeometry(draft.builder, draft.frameScaleMm ?? scale.longestDimensionMm, points);
  return {
    vertices: names,
    points,
    edges,
    faces,
    builder,
    referenceFace: draft.face,
    vertexFaces,
    pointEdge: draft.pointEdge === undefined ? undefined : { ends: draft.pointEdge },
    sections,
  };
}

/** What the construction view shows and what a tap may choose: the model's geometry and the page's state of the construction. */
export type ConstructionView = {
  readonly geometry: ConstructionGeometry;
  /** The field open, whose elements a tap chooses; none while the view only shows a construction that gives no section. */
  readonly field: ConstructionField | undefined;
  /** A first vertex picked, waiting for a second one. */
  readonly pending: BoxVertex | undefined;
  /** What a tap may choose now: vertices, edges and other lines by their stable keys, and faces. */
  readonly vertexTargets: readonly BoxVertex[];
  readonly edgeTargets: readonly (SegmentKey | `helper:${string}`)[];
  readonly faceTargets: readonly BoxFace[];
  /**
   * Lines between vertices drawn besides the solid's edges, such as the base diagonals a longitudinal plane may pass through:
   * offered, chosen, or chosen and lying in the plane. A tap chooses one as it chooses an edge, by its key.
   */
  readonly lines?: readonly {
    /** A segment's own key, or `helper:<id>` for a section builder's auxiliary segment. */
    readonly key: SegmentKey | `helper:${string}`;
    readonly ends: readonly [string, string];
    readonly state: 'candidate' | 'selected' | 'in-plane';
  }[];
  /** The section builder's points of edges a tap may choose, by their ids. */
  readonly pointTargets?: readonly string[];
  /** Whether a tap near a cylinder's base circle picks the point of it there. */
  readonly rimTarget?: boolean;
  /** The builder's element chosen, drawn marked: a vertex or a point by its id among the geometry's points. */
  readonly selectedPoint?: string | undefined;
  /** A drag of a builder's handle: begun, moved by some multiples of its step, or ended. */
  readonly ondrag?: ((drag: HandleDrag) => void) | undefined;
};

export type HandleDrag =
  | { readonly phase: 'start' | 'end'; readonly id: HandleId }
  | { readonly phase: 'move'; readonly id: HandleId; readonly steps: number };

export type ConstructionPick =
  | { readonly kind: 'vertex'; readonly vertex: BoxVertex }
  | { readonly kind: 'point'; readonly id: string }
  /** A section builder's auxiliary segment, by its helper's id. */
  | { readonly kind: 'helper'; readonly id: string }
  | { readonly kind: 'edge'; readonly edge: SegmentKey }
  | { readonly kind: 'face'; readonly face: BoxFace }
  /** A cylinder's base circle at the angle φ, in whole degrees from +X towards +Y. */
  | { readonly kind: 'rim'; readonly base: 'lower' | 'upper'; readonly azimuth: number };

/** Set on the viewer while the mouse is over an element a tap would choose, which then shows the pointer cursor. */
export const CONSTRUCTION_HOVER_ATTRIBUTE = 'data-construction-hover';
