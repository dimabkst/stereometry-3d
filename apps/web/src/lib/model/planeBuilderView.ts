/**
 * What a section builder shows: its panel, from the builder's state and the page's tools, and its drawing over the model, in the
 * solid's coordinates at a longest dimension of 1; the construction view scales it to the model shown.
 */
import {
  axisOf,
  coincidentKinds,
  diagonalPlace,
  elementKey,
  namedPoints as engineNamedPoints,
  faceEdges,
  freedomOf,
  helperGeometry,
  helperValid,
  linkedConstructionOf,
  numberLimits,
  numbersOf,
  referencePlanesOf,
  resolve,
  secondPoseOf,
  segmentKindOf,
  segmentsOf,
  sharedGeneratorOf,
  shownDirection,
  shownPosition,
  triangleFaces,
  vertexEnd,
} from '@stereometry-3d/engine/construction';
import { AXIS_SEGMENT, type BoxFace, type BoxVertex, SOLID_POINTS } from '@stereometry-3d/schema';
import { formatDecimal, parseDecimal } from '../decimal.ts';
import { segmentName, vertexName } from './names.ts';
import {
  activeView,
  type BuilderElement,
  type BuilderSolid,
  type BuilderState,
  type BuilderStatus,
  chordDependents,
  chordEndName,
  conditionAngleText,
  conditionTitle,
  diagnosticText,
  directionField,
  elementTitle,
  faceTitle,
  type HelperDraft,
  type HelperKind,
  helperProblem,
  helperShape,
  helperTitle,
  linkedProblemText,
  lockOf,
  type NamedPoint,
  type NumberKey,
  namedPoints,
  nextPointName,
  noCutLabel,
  numberTexts,
  type Pose,
  pointDetail,
  positionField,
  positionSuffix,
  type ReferencePlane,
  type Relation,
  relationsOf,
  statusOf,
  type Vec,
} from './planeBuilder.ts';

/** A point of an edge or a segment being added or changed: its edge as oriented, its mode and ratio as typed. */
export interface PointDraft {
  /** The point changed, or none for a new one. */
  readonly editing: string | undefined;
  readonly edge: readonly [BoxVertex, BoxVertex];
  readonly mode: 'midpoint' | 'ratio';
  readonly first: string;
  readonly second: string;
  /**
   * A point on a segment instead of an edge, by its id: a round solid's axis or helper, or a polyhedron's auxiliary segment;
   * counted from its second end where `reversed`.
   */
  readonly segment?: string | undefined;
  readonly reversed?: boolean | undefined;
}

/**
 * A round solid's point of a base circle being made or turned, by its angle φ as typed and its base; or a generatrix or a base's
 * diameter through a point of a circle, by its id.
 */
export interface SphereDraft {
  readonly editing: string | undefined;
  readonly azimuth: string;
  readonly through: string;
  readonly base: 'lower' | 'upper';
}

/**
 * The auxiliary constructions taken in steps: a point of an edge, the cube's diagonal, and those of a triangular face; a round
 * solid's point of a base circle, its generatrix, a base's diameter and a segment between two points.
 */
export type BuilderTool =
  | 'point'
  | 'diagonal'
  | 'median'
  | 'altitude'
  | 'bisector'
  | 'midline'
  | 'diameter'
  | 'chord'
  | 'rim'
  | 'generator';

/** A triangle's helper as chosen so far: its face, then its vertex or, for a midline, the side it is parallel to. */
export interface HelperToolDraft {
  readonly face: BoxFace | undefined;
  readonly vertex: BoxVertex | undefined;
  readonly side: readonly [BoxVertex, BoxVertex] | undefined;
}

/** The builder's tools as the page has them, apart from its state: the auxiliary construction open, and its progress. */
export interface BuilderTools {
  /** The construction whose editor is open; one at a time. */
  readonly tool: BuilderTool | undefined;
  /** A construction left unfinished by «← До перерізу» or «Готово»: its draft below is kept until it is reopened or discarded. */
  readonly parked: BuilderTool | undefined;
  /**
   * The editor that opened a point's editor for a point of its own: a generatrix's or a diameter's, or a segment's for one of
   * its ends, with its draft as it was, which the new point is chosen in once made, or which comes back as it was if the point is
   * not made.
   */
  readonly returnTo:
    | { readonly tool: 'generator' | 'diameter'; readonly sphereDraft: SphereDraft }
    | { readonly tool: 'chord'; readonly chordDraft: ChordDraft; readonly end: 'from' | 'to' }
    | undefined;
  readonly pointDraft: PointDraft;
  /** The diagonal's first vertex, picked on the model. */
  readonly diagonalFirst: BoxVertex | undefined;
  readonly helperDraft: HelperToolDraft;
  readonly sphereDraft: SphereDraft;
  /** A segment's ends, the first picked waiting for the second. */
  readonly chordDraft: ChordDraft;
}

/**
 * A segment between two points being made or changed: each end a named point's id or a polyhedron's vertex as `v:A`, '' while
 * not chosen; the segment changed, or none for a new one.
 */
export interface ChordDraft {
  readonly from: string;
  readonly to: string;
  readonly editing?: string | undefined;
}

/** A segment's draft as it starts: no ends, nothing changed. */
export const chordDraftFor = (): ChordDraft => ({ from: '', to: '' });

/** The end a point made from a segment's editor becomes: the first while it is empty, else the second; the other one stays. */
export const chordEndFor = (draft: ChordDraft): 'from' | 'to' => (draft.from === '' ? 'from' : 'to');

/** A point of a base circle starts at φ = 0 on the lower base; a generatrix or a diameter waits for its point. */
export const sphereDraftFor = (): SphereDraft => ({ editing: undefined, azimuth: '0', through: '', base: 'lower' });

export const initialTools = (): BuilderTools => ({
  tool: undefined,
  parked: undefined,
  returnTo: undefined,
  pointDraft: { editing: undefined, edge: ['A', 'B'], mode: 'midpoint', first: '1', second: '2' },
  diagonalFirst: undefined,
  helperDraft: { face: undefined, vertex: undefined, side: undefined },
  sphereDraft: sphereDraftFor(),
  chordDraft: chordDraftFor(),
});

/** An angle φ of a base circle as typed, or why it is not one: from 0° to 360°. */
function azimuthOf(text: string): { readonly value: number } | { readonly error: string } {
  const value = parseDecimal(text);
  if (value === undefined) return { error: 'Введіть кут числом.' };
  if (value < 0 || value > 360) return { error: 'Допустимі значення — від 0° до 360°.' };
  return { value };
}

/** The helper a round solid's tool makes from its draft, or why it cannot yet. */
export function sphereHelperDraftOf(tools: BuilderTools): HelperDraft | { readonly error: string } | undefined {
  const { tool, sphereDraft, chordDraft } = tools;
  if (tool === 'chord') {
    return chordDraft.from === '' || chordDraft.to === ''
      ? { error: 'Оберіть обидва кінці відрізка.' }
      : { kind: 'chord', ends: [chordDraft.from, chordDraft.to] };
  }
  if (tool === 'rim') {
    const azimuth = azimuthOf(sphereDraft.azimuth);
    return 'error' in azimuth
      ? { error: `φ: ${azimuth.error}` }
      : { kind: 'rim', base: sphereDraft.base, azimuth: azimuth.value };
  }
  if (tool === 'generator') {
    return sphereDraft.through === ''
      ? { error: 'Оберіть точку кола основи.' }
      : { kind: 'generator', through: sphereDraft.through };
  }
  if (tool !== 'diameter') return undefined;
  return sphereDraft.through === '' ? { error: 'Оберіть точку.' } : { kind: 'diameter', through: sphereDraft.through };
}

export const isTriangleTool = (tool: BuilderTool | undefined): tool is 'median' | 'altitude' | 'bisector' | 'midline' =>
  tool === 'median' || tool === 'altitude' || tool === 'bisector' || tool === 'midline';

/** The helper a triangle's tool makes once its face and its vertex or side are chosen; undefined until then. */
export function helperDraftOf(tools: BuilderTools): HelperDraft | undefined {
  const { tool, helperDraft } = tools;
  if (!isTriangleTool(tool) || helperDraft.face === undefined) return undefined;
  if (tool === 'midline')
    return helperDraft.side === undefined ? undefined : { kind: tool, face: helperDraft.face, side: helperDraft.side };
  return helperDraft.vertex === undefined ? undefined : { kind: tool, face: helperDraft.face, vertex: helperDraft.vertex };
}

/**
 * The auxiliary constructions a solid offers, in the order they are listed, none hidden behind a mode: a point of an edge always;
 * a diagonal where two vertices make no edge; a triangle's lines where the solid has triangular faces, either base of a
 * triangular prism among them; the height of a pyramid.
 */
export function catalogOf(solid: BuilderSolid): readonly { readonly tool: BuilderTool | 'height'; readonly label: string }[] {
  if (solid.cylinder !== undefined || solid.cone !== undefined) {
    return [
      { tool: 'rim', label: 'Точка на колі основи' },
      { tool: 'generator', label: solid.cone !== undefined ? 'Твірна SA' : 'Твірна' },
      { tool: 'diameter', label: 'Діаметр основи' },
      { tool: 'chord', label: 'Хорда чи відрізок' },
      { tool: 'point', label: 'Точка на відрізку' },
    ];
  }
  const triangles = triangleFaces(solid).length > 0;
  const diagonals = segmentsOf(solid).some((ends) => segmentKindOf(solid, ends) !== 'edge');
  return [
    { tool: 'point', label: 'Точка на ребрі' },
    ...(diagonals ? [{ tool: 'diagonal' as const, label: 'Діагональ' }] : []),
    { tool: 'chord', label: 'Відрізок між точками' },
    ...(triangles
      ? [
          { tool: 'median' as const, label: 'Медіана' },
          { tool: 'altitude' as const, label: 'Висота грані' },
          { tool: 'bisector' as const, label: 'Бісектриса' },
          { tool: 'midline' as const, label: 'Середня лінія' },
        ]
      : []),
    ...(solid.topology.apex === undefined ? [] : [{ tool: 'height' as const, label: 'Висота піраміди' }]),
  ];
}

const TRIANGLE_NOUNS: Readonly<Record<'median' | 'altitude' | 'bisector' | 'midline', string>> = {
  median: 'медіана',
  altitude: 'висота',
  bisector: 'бісектриса',
  midline: 'середня лінія',
};

const COINCIDENT_NOUNS: Readonly<Record<HelperKind, string>> = {
  median: 'медіаною',
  altitude: 'висотою',
  bisector: 'бісектрисою',
  midline: 'середньою лінією',
  height: 'висотою піраміди',
  diameter: 'діаметром',
  chord: 'відрізком',
  rim: 'точкою',
  generator: 'твірною',
};

export interface BuilderPanel {
  /** The prefix of the panel's element ids: cube-builder, pyramid-builder, tetrahedron-builder. */
  readonly id: string;
  readonly active: boolean;
  /** Whether the model's picking is on for the builder. */
  readonly picking: boolean;
  readonly status: BuilderStatus;
  /** Why the plane cannot be printed or joined as it is, from the request at the export's scale. */
  readonly limit: string | undefined;
  readonly notice: string | undefined;
  /** What a tap on the model chooses while no tool is open. */
  readonly pickHint: string;
  readonly start: string;
  readonly conditions: readonly {
    readonly id: string;
    readonly title: string;
    readonly angle: string | undefined;
    readonly problem: string | undefined;
    readonly conflicting: boolean;
    /** The angle field's own label and range: between planes, or of a trace to an edge within a face. */
    readonly angleLabel: string;
    readonly angleMax: number;
    /** A trace angle's reference edge among its face's edges. */
    readonly edges: readonly { readonly value: string; readonly label: string }[] | undefined;
    readonly edge: string | undefined;
  }[];
  readonly alternatives: readonly { readonly value: string; readonly label: string }[];
  readonly chosen: string | undefined;
  readonly selected:
    | { readonly key: string; readonly title: string; readonly relations: readonly { relation: Relation; label: string }[] }
    | undefined;
  readonly options: readonly { readonly value: string; readonly label: string; readonly group: string }[];
  readonly tools: BuilderTools;
  readonly catalog: readonly { readonly tool: BuilderTool | 'height'; readonly label: string }[];
  /** The construction's editor while one is open: its title and, when an element is being changed, which. */
  readonly editor: EditorTitle | undefined;
  /** A construction left unfinished, to reopen or discard from the overview. */
  readonly draft: EditorTitle | undefined;
  /** A triangle's tool as open: its face, vertex or side to choose by name, and what it still needs. */
  readonly triangleTool:
    | {
        readonly kind: 'median' | 'altitude' | 'bisector' | 'midline';
        readonly hint: string;
        readonly faces: readonly { readonly value: string; readonly label: string }[];
        readonly face: string;
        /** A median's, an altitude's or a bisector's vertex; a midline's side. */
        readonly ends: readonly { readonly value: string; readonly label: string }[];
        readonly endLabel: string;
        readonly end: string;
        readonly ready: boolean;
      }
    | undefined;
  /** A round solid's tool of a base circle's point, a generatrix or a base's diameter, as open. */
  readonly sphereTool:
    | {
        readonly kind: 'diameter' | 'rim' | 'generator';
        /** A cylinder's two bases to choose a circle from; a cone has one. */
        readonly twoBases: boolean;
        readonly base: string;
        readonly hint: string;
        readonly azimuth: string;
        readonly error: string | undefined;
        readonly through: string;
        readonly throughOptions: readonly { readonly value: string; readonly label: string }[];
        readonly editing: boolean;
        readonly ready: boolean;
      }
    | undefined;
  readonly chordTool:
    | {
        readonly hint: string;
        readonly from: string;
        readonly to: string;
        /** The ends to choose from: a polyhedron's vertices, then the named points, each in its group. */
        readonly options: readonly { readonly value: string; readonly label: string; readonly group: string }[];
        /** Why the ends chosen make no segment, said beside them without blocking anything else. */
        readonly error: string | undefined;
        readonly editing: boolean;
        /** Which end a point made from here becomes, and that point editor's name. */
        readonly newPoint: { readonly end: 'from' | 'to'; readonly label: string };
        readonly ready: boolean;
      }
    | undefined;
  /** Whether a point lies on a segment built or the axis, a round solid's, not on an edge: its draft's `segment`. */
  readonly segmentPoints: boolean;
  /** The point tool's segment's field label, its ends' names as oriented, and what a tap on the model does. */
  readonly pointField: string;
  readonly pointEnds: readonly [string, string];
  readonly pointHint: string;
  /** The point's name in the ratio's labels: the one changed, or the one a new point will get. */
  readonly pointName: string;
  readonly edges: readonly { readonly value: string; readonly label: string }[];
  /** The point's edge among `edges`, whichever way it is oriented. */
  readonly edgeKey: string;
  /** `title` names a point in full; `summary`, after its name, says where it is: "на AB · AM : MB = 1 : 2". */
  readonly points: readonly { readonly id: string; readonly name: string; readonly title: string; readonly summary: string }[];
  readonly helpers: readonly {
    readonly id: string;
    readonly title: string;
    readonly note: string | undefined;
    /** A point of a base circle, whose angle can be changed. */
    readonly editable: boolean;
  }[];
  readonly numbers: readonly {
    readonly key: NumberKey;
    readonly label: string;
    readonly text: string;
    readonly value: number | undefined;
    readonly error: string | undefined;
    readonly lock: string | undefined;
    readonly limits: { readonly min: number; readonly max: number };
    readonly suffix: string;
  }[];
  readonly second:
    | {
        readonly text: string;
        readonly value: number | undefined;
        readonly error: string | undefined;
        readonly label: string;
        readonly suffix: string;
        readonly limits: { readonly min: number; readonly max: number };
        /** Why the two planes are one, where they coincide. */
        readonly coincident: string | undefined;
      }
    | undefined;
  /** Whether a parallel plane can be added now: only beside a plane that gives a section. */
  readonly canAddSecond: boolean;
  /**
   * A cylinder's two sections through one generatrix: which is edited, the angle between them as it is, why they give no
   * section, and the closing plane; or whether a second one through the first's generatrix can be added now.
   */
  readonly linked:
    | {
        readonly editing: 0 | 1;
        readonly readout: string | undefined;
        readonly problem: string | undefined;
        readonly third: boolean;
        readonly names: readonly [string, string];
        /** The base circle seen from above with A, B and C, as the former construction's diagram draws it. */
        readonly diagram:
          | {
              readonly a: { readonly x: number; readonly y: number };
              readonly b: { readonly x: number; readonly y: number };
              readonly c: { readonly x: number; readonly y: number };
              readonly third: boolean;
            }
          | undefined;
      }
    | { readonly canAdd: boolean }
    | undefined;
}

/** A construction's editor as titled: its catalog name, and the element it changes, if it changes one. */
export interface EditorTitle {
  readonly tool: BuilderTool;
  readonly title: string;
  readonly editing: string | undefined;
  /** The construction this one was opened from, to go back to: a generatrix's or a diameter's, for a point of its own. */
  readonly returnTo: string | undefined;
}

/** Whether the draft kept for a construction changes an element rather than adds one. */
export const editsElement = (tools: BuilderTools): boolean =>
  (tools.parked ?? tools.tool) === 'point'
    ? tools.pointDraft.editing !== undefined
    : (tools.parked ?? tools.tool) === 'chord'
      ? tools.chordDraft.editing !== undefined
      : tools.sphereDraft.editing !== undefined && (tools.parked ?? tools.tool) === 'rim';

function editorTitle(
  state: BuilderState,
  tools: BuilderTools,
  tool: BuilderTool | undefined,
  points: readonly NamedPoint[],
): EditorTitle | undefined {
  if (tool === undefined) return undefined;
  const titleOf = (of: BuilderTool) => catalogOf(state.solid).find((entry) => entry.tool === of)?.label ?? '';
  const title = titleOf(tool);
  const returnTo = tool === tools.tool && tools.returnTo !== undefined ? titleOf(tools.returnTo.tool) : undefined;
  const changed =
    tool === 'point'
      ? state.points.find((point) => point.id === tools.pointDraft.editing)?.name
      : tool === 'rim' || tool === 'chord'
        ? (() => {
            const editing = tool === 'rim' ? tools.sphereDraft.editing : tools.chordDraft.editing;
            const helper = state.helpers.find((entry) => entry.id === editing);
            return helper === undefined ? undefined : helperTitle(state, helper, points);
          })()
        : undefined;
  return { tool, title, editing: changed, returnTo };
}

const sideKey = (side: readonly [BoxVertex, BoxVertex]) => `${side[0]}-${side[1]}`;

function triangleToolOf(state: BuilderState, tools: BuilderTools): BuilderPanel['triangleTool'] {
  const { solid } = state;
  const { tool, helperDraft } = tools;
  if (!isTriangleTool(tool)) return undefined;
  const faces = triangleFaces(solid);
  const face = helperDraft.face;
  const corners = face === undefined ? [] : (solid.topology.faces[face] ?? []);
  const sides = corners.map((corner, index) => [corner, corners[(index + 1) % corners.length] as BoxVertex] as const);
  const noun = TRIANGLE_NOUNS[tool];
  const hint =
    face === undefined
      ? `Клацніть трикутну грань на моделі або оберіть її нижче: у ній буде ${noun}.`
      : tool === 'midline'
        ? `Тепер клацніть сторону трикутника ${faceTitle(solid, face)}, паралельну середній лінії, або оберіть її нижче.`
        : `Тепер клацніть вершину трикутника ${faceTitle(solid, face)}, з якої проводиться ${noun}, або оберіть її нижче.`;
  const draft = helperDraftOf(tools);
  return {
    kind: tool,
    hint,
    faces: faces.map((name) => ({ value: name, label: faceTitle(solid, name) })),
    face: face ?? '',
    ends:
      tool === 'midline'
        ? sides.map((side) => ({ value: sideKey(side), label: segmentName(side) }))
        : corners.map((corner) => ({ value: corner, label: vertexName(corner) })),
    endLabel: tool === 'midline' ? 'Паралельна стороні' : 'З вершини',
    end:
      tool === 'midline'
        ? helperDraft.side === undefined
          ? ''
          : (sides.map(sideKey).find((key) => {
              const [a, b] = key.split('-');
              const [p, q] = helperDraft.side as readonly [BoxVertex, BoxVertex];
              return (a === p && b === q) || (a === q && b === p);
            }) ?? '')
        : (helperDraft.vertex ?? ''),
    ready: draft !== undefined && helperProblem(state, draft) === undefined,
  };
}

const GROUP_ORDER = [
  'Вершини',
  'Точки на ребрах',
  'Точки на відрізках',
  'Точки побудов',
  'Ребра',
  'Діагоналі основ',
  'Діагоналі бічних граней',
  'Діагоналі куба',
  'Діагоналі тіла',
  'Допоміжні відрізки',
  'Грані',
  'Центр',
  'Точки',
  'Відрізки',
  'Опорні площини',
  'Центри',
  'Вершина й центр',
  'Вісь',
  'Площини основ',
  'Перерізи',
] as const;

/** A segment's group in the list, by the topology: an edge, a diagonal of a base or of a lateral face, or one through the solid. */
function segmentGroup(solid: BuilderSolid, ends: readonly [BoxVertex, BoxVertex]): string {
  const kind = segmentKindOf(solid, ends);
  if (kind === 'edge') return 'Ребра';
  if (kind === 'face-diagonal') return diagonalPlace(solid, ends) === 'base' ? 'Діагоналі основ' : 'Діагоналі бічних граней';
  return solid.kind === 'cube' ? 'Діагоналі куба' : 'Діагоналі тіла';
}

export function builderPanel(
  state: BuilderState,
  tools: BuilderTools,
  options: {
    readonly picking: boolean;
    readonly limit: string | undefined;
    readonly direction: number;
    /** The whole builder, of which `state` is the section edited: a cylinder's second section through one generatrix. */
    readonly whole?: BuilderState | undefined;
  },
): BuilderPanel {
  const { solid } = state;
  const whole = options.whole ?? state;
  // A cylinder or a cone: the round solids' points, axis, base planes and helpers alike.
  const round = axisOf(solid) !== undefined;
  const cone = solid.cone !== undefined;
  const resolution = resolve(state);
  const status = statusOf(state, resolution);
  const problems = resolution.status === 'input' ? resolution.problems : [];
  const conflict = resolution.status === 'inconsistent' ? resolution.conflict : [];
  const texts = numberTexts(state, options.direction);
  const numbers = numbersOf(solid, state.pose, options.direction);
  // A value typed and accepted has moved the plane already: the slider and its arrows follow it; only a refused one leaves none.
  const valueFor = (key: NumberKey) =>
    state.errors[key] === undefined ? (key === 'second' ? state.second : numbers[key]) : undefined;
  const points = namedPoints(state);
  const known = engineNamedPoints(state);
  // A point of a base circle is a helper with no segment: it is chosen as its point, never as a line.
  const segmentHelpers = state.helpers.filter(
    (helper) => helperValid(solid, helper, known) && helperGeometry(solid, helper, known).segment,
  );
  const elements: BuilderElement[] = [
    ...solid.topology.vertices.map((vertex): BuilderElement => ({ kind: 'vertex', vertex })),
    ...points.map((point): BuilderElement => ({ kind: 'point', id: point.id })),
    // A cube's diagonals are listed all along; a tetrahedron has none, any two of its vertices making an edge.
    ...segmentsOf(solid).map((ends): BuilderElement => ({ kind: 'segment', ends })),
    ...segmentHelpers.map((helper): BuilderElement => ({ kind: 'helper', id: helper.id })),
    ...solid.topology.faceNames.map((face): BuilderElement => ({ kind: 'face', face })),
    ...(round ? [{ kind: 'axis' } as const] : []),
    ...referencePlanesOf(solid).map((plane): BuilderElement => ({ kind: 'reference', plane })),
    // The first section, while the second through the same generatrix is edited: an angle between them is taken to it.
    ...(state.planeNormals === undefined ? [] : [{ kind: 'plane', index: 0 } as const]),
  ];
  const ownPoints: readonly string[] = Object.values(SOLID_POINTS);
  const groupOf = (element: BuilderElement): string =>
    element.kind === 'vertex'
      ? 'Вершини'
      : element.kind === 'point'
        ? round
          ? ownPoints.includes(element.id)
            ? cone
              ? 'Вершина й центр'
              : 'Центри'
            : 'Точки'
          : points.find((point) => point.id === element.id)?.helper !== undefined
            ? 'Точки побудов'
            : state.points.find((point) => point.id === element.id)?.segment === undefined
              ? 'Точки на ребрах'
              : 'Точки на відрізках'
        : element.kind === 'segment'
          ? segmentGroup(solid, element.ends)
          : element.kind === 'helper'
            ? round
              ? 'Відрізки'
              : 'Допоміжні відрізки'
            : element.kind === 'reference'
              ? 'Площини основ'
              : element.kind === 'axis'
                ? 'Вісь'
                : element.kind === 'plane'
                  ? 'Перерізи'
                  : 'Грані';
  const listed = elements
    .map((element) => ({ value: elementKey(element), label: elementTitle(state, element), group: groupOf(element) }))
    .sort(
      (a, b) =>
        GROUP_ORDER.indexOf(a.group as (typeof GROUP_ORDER)[number]) -
        GROUP_ORDER.indexOf(b.group as (typeof GROUP_ORDER)[number]),
    );
  const alternatives = resolution.status === 'solved' && resolution.alternatives.length > 1 ? resolution.alternatives : [];
  const label = (key: NumberKey) =>
    key === 'inclination'
      ? 'Кут до площини основи'
      : key === 'direction'
        ? directionField(solid, state.pose)
        : key === 'position'
          ? positionField(solid, state.pose)
          : '';
  // A position as its field shows it: a round solid's by how the plane stands, see `shownPosition`; a round solid's plane
  // parallel to its axis shows the direction of its offset, φ + 180°.
  const shown = (key: NumberKey, value: number | undefined) =>
    value === undefined
      ? value
      : key === 'position' || key === 'second'
        ? shownPosition(solid, state.pose, value)
        : key === 'direction'
          ? shownDirection(solid, state.pose, value)
          : value;
  const drafted = (key: NumberKey) => {
    const text = state.drafts[key];
    return text === undefined || state.errors[key] !== undefined ? undefined : parseDecimal(text);
  };
  const pyramid = solid.topology.kind === 'pyramid';
  const segmentOf = (id: string | undefined) => {
    if (id === AXIS_SEGMENT && round) return { names: cone ? (['O', 'S'] as const) : (['O', 'O₁'] as const) };
    const helper = state.helpers.find((entry) => entry.id === id);
    return helper === undefined || !segmentHelpers.includes(helper) ? undefined : helperShape(state, helper, points);
  };
  const pointSegment = segmentOf(tools.pointDraft.segment);
  // A polyhedron's point lies on an edge or, where segments are built, on one of them.
  const onSegment = round || pointSegment !== undefined;
  const pointEnds: readonly [string, string] = onSegment
    ? pointSegment === undefined
      ? ['P', 'Q']
      : tools.pointDraft.reversed === true
        ? [pointSegment.names[1], pointSegment.names[0]]
        : pointSegment.names
    : [vertexName(tools.pointDraft.edge[0]), vertexName(tools.pointDraft.edge[1])];
  const firstPosition = numbersOf(solid, state.pose, options.direction).position;
  return {
    id: `${solid.kind}-builder`,
    active: state.active,
    picking: options.picking,
    status,
    limit: options.limit,
    notice: state.notice,
    pickHint: cone
      ? 'Клацніть S, O, точку, вісь SO чи відрізок на моделі або оберіть зі списку; площина основи — у списку.'
      : round
        ? 'Клацніть O, O₁, точку, вісь чи відрізок на моделі або оберіть зі списку; площини основ — у списку.'
        : pyramid
          ? 'Клацніть вершину, точку, ребро, допоміжний відрізок чи грань на моделі або оберіть зі списку.'
          : state.helpers.length > 0
            ? 'Клацніть вершину, точку, ребро, діагональ, допоміжний відрізок чи грань на моделі або оберіть зі списку.'
            : 'Клацніть вершину, точку, ребро, діагональ чи грань на моделі або оберіть зі списку.',
    start: cone
      ? 'Після «Додати переріз» площина паралельна основі посередині висоти: це лише початкове положення, не умова.'
      : round
        ? 'Після «Додати переріз» площина паралельна основам посередині висоти: це лише початкове положення, не умова.'
        : pyramid
          ? 'Після «Додати переріз» площина стоїть посередині висоти, паралельно основі: це лише початкове положення, не умова.'
          : 'Після «Додати переріз» площина стоїть посередині куба, паралельно основі: це лише початкове положення, не умова.',
    conditions: state.conditions.map((condition) => {
      const problem = problems.find((entry) => entry.id === condition.id)?.problem;
      return {
        id: condition.id,
        title: conditionTitle(state, condition),
        angle:
          condition.relation === 'face-angle' || condition.relation === 'trace-angle'
            ? conditionAngleText(state, condition)
            : undefined,
        problem: problem === undefined ? undefined : diagnosticText(state, problem),
        conflicting: conflict.includes(condition.id),
        angleLabel: condition.relation === 'trace-angle' ? 'Кут сліду до ребра, °' : 'Кут між площинами, °',
        angleMax: condition.relation === 'trace-angle' ? 180 : 90,
        edges:
          condition.relation === 'trace-angle' && condition.element.kind === 'face'
            ? faceEdges(solid, condition.element.face).map((edge) => ({
                value: `${edge[0]}-${edge[1]}`,
                label: segmentName(edge),
              }))
            : undefined,
        edge: condition.edge === undefined ? undefined : `${condition.edge[0]}-${condition.edge[1]}`,
      };
    }),
    alternatives: alternatives.map(({ pose, contact }, index) => {
      const { inclination, direction } = numbersOf(solid, pose);
      return {
        value: String(index),
        label:
          `Положення ${index + 1}: ${formatDecimal(inclination)}°, ${formatDecimal(direction)}°` +
          (contact.kind === 'cut' ? '' : ` — ${noCutLabel(solid)}`),
      };
    }),
    chosen: resolution.status === 'solved' && alternatives.length > 1 ? String(resolution.chosen) : undefined,
    selected:
      state.selected === undefined
        ? undefined
        : { key: elementKey(state.selected), title: elementTitle(state, state.selected), relations: relationsOf(state.selected) },
    options: listed,
    tools,
    catalog: catalogOf(solid),
    editor: editorTitle(state, tools, tools.tool, points),
    draft: editorTitle(state, tools, tools.parked, points),
    triangleTool: triangleToolOf(state, tools),
    sphereTool: sphereToolOf(state, tools, points),
    chordTool: chordToolOf(state, tools, points),
    segmentPoints: round,
    pointField: round ? 'Відрізок' : segmentHelpers.length > 0 ? 'Ребро чи відрізок' : 'Ребро',
    pointEnds,
    pointHint: cone
      ? 'Оберіть вісь SO, твірну, хорду чи діаметр основи нижче або клацніть його на моделі.'
      : round
        ? 'Оберіть вісь OO₁, твірну, хорду чи діаметр основи нижче або клацніть його на моделі.'
        : segmentHelpers.length > 0
          ? 'Клацніть ребро чи допоміжний відрізок на моделі або оберіть його нижче.'
          : 'Клацніть ребро на моделі або оберіть його нижче.',
    pointName: state.points.find((point) => point.id === tools.pointDraft.editing)?.name ?? nextPointName(state),
    edges: round
      ? [
          { value: AXIS_SEGMENT, label: cone ? 'Вісь SO' : 'Вісь OO₁' },
          ...segmentHelpers.map((helper) => ({ value: helper.id, label: helperTitle(state, helper, points) })),
        ]
      : [
          ...solid.topology.edges.map((edge) => ({ value: `${edge[0]}-${edge[1]}`, label: `Ребро ${segmentName(edge)}` })),
          ...segmentHelpers.map((helper) => ({ value: helper.id, label: helperTitle(state, helper, points) })),
        ],
    edgeKey: onSegment
      ? pointSegment === undefined
        ? ''
        : (tools.pointDraft.segment ?? '')
      : (() => {
          const [p, q] = tools.pointDraft.edge;
          const edge = solid.topology.edges.find(([a, b]) => (a === p && b === q) || (a === q && b === p));
          return edge === undefined ? '' : `${edge[0]}-${edge[1]}`;
        })(),
    points: state.points.map((point) => {
      const detail = points.find((entry) => entry.id === point.id)?.detail ?? pointDetail(point);
      // The segment as the point's ratio runs along it, from its first end.
      const along =
        round || point.segment !== undefined
          ? (() => {
              const names = segmentOf(point.segment)?.names;
              return names === undefined ? undefined : point.reversed === true ? `${names[1]}${names[0]}` : names.join('');
            })()
          : point.edge === undefined
            ? undefined
            : segmentName(point.edge);
      const where = point.mode === 'midpoint' ? 'середина' : detail;
      return {
        id: point.id,
        name: point.name,
        title: `${point.name} — ${detail}`,
        summary: along === undefined ? `— ${detail}` : `на ${along} · ${where}`,
      };
    }),
    helpers: state.helpers.map((helper) => {
      const same = coincidentKinds(solid, helper);
      const notes = [
        ...points.filter((point) => point.helper === helper.id).map((point) => `${point.name} — ${point.detail}`),
        ...(same.length === 0 ? [] : [`тут збігається з ${same.map((kind) => COINCIDENT_NOUNS[kind]).join(' і ')}`]),
      ];
      return {
        id: helper.id,
        title: helperTitle(state, helper, points),
        note: notes.join('; '),
        editable: helper.kind === 'rim' || helper.kind === 'chord',
      };
    }),
    numbers: (['inclination', 'direction', 'position'] as const).map((key) => ({
      key,
      label: label(key),
      text: texts[key],
      // A value typed and accepted stays where it was typed, 360° of the direction among them, which is the plane of 0°.
      value: drafted(key) ?? shown(key, valueFor(key)),
      error: state.errors[key],
      lock: lockOf(state, key),
      limits: numberLimits(solid, key, state.pose),
      suffix: key === 'position' ? positionSuffix(solid, state.pose) : '°',
    })),
    second:
      state.second === undefined
        ? undefined
        : {
            text: texts.second,
            value: shown('second', valueFor('second')),
            error: state.errors.second,
            label: `Другий переріз: ${positionField(solid, state.pose).toLowerCase()}`,
            suffix: positionSuffix(solid, state.pose),
            limits: numberLimits(solid, 'second', state.pose),
            coincident:
              Math.abs(state.second - firstPosition) < 1e-9
                ? 'Другий переріз збігається з першим: це одна площина, тож розрізу на три частини немає. Зсуньте один із них.'
                : undefined,
          },
    canAddSecond: status.valid && whole.linked === undefined,
    linked: linkedPanelOf(whole, status.valid),
  };
}

/** A cylinder's sections through one generatrix as the panel shows them; see `BuilderPanel['linked']`. */
function linkedPanelOf(state: BuilderState, valid: boolean): BuilderPanel['linked'] {
  if (state.solid.cylinder === undefined) return undefined;
  if (state.linked === undefined) {
    return { canAdd: valid && state.second === undefined && sharedGeneratorOf(state) !== undefined };
  }
  const construction = linkedConstructionOf(state);
  const points = namedPoints(state);
  const name = (at: Vec | undefined) =>
    at === undefined
      ? '?'
      : (points.find((point) => point.at !== undefined && Math.hypot(...minus(point.at, at)) < 1e-9)?.name ?? '');
  return {
    editing: state.editing === 1 ? 1 : 0,
    readout:
      construction === undefined
        ? undefined
        : `Кут між перерізами (менший двогранний, acos |n₁·n₂|): ${formatDecimal(Math.round(construction.dihedral * 100) / 100)}°.`,
    problem: construction?.problem === undefined ? undefined : linkedProblemText(state, construction.problem),
    third: state.linked.third,
    names: [name(construction?.points[1]), name(construction?.points[2])],
    diagram:
      construction === undefined || construction.problem !== undefined
        ? undefined
        : {
            a: { x: construction.points[0][0], y: construction.points[0][1] },
            b: { x: construction.points[1][0], y: construction.points[1][1] },
            c: { x: construction.points[2][0], y: construction.points[2][1] },
            third: state.linked.third,
          },
  };
}

/** A round solid's tool of a base circle's point, a generatrix or a base's diameter, as open. */
function sphereToolOf(state: BuilderState, tools: BuilderTools, points: readonly NamedPoint[]): BuilderPanel['sphereTool'] {
  const { tool, sphereDraft } = tools;
  if (tool !== 'diameter' && tool !== 'rim' && tool !== 'generator') return undefined;
  const axis = axisOf(state.solid) ?? [0, 0, 1];
  const radius = state.solid.cylinder?.radius ?? state.solid.cone?.radius ?? 0;
  // The points a diameter or a generatrix goes through: of either base's circle.
  const onCircles = points.filter((point) => {
    if (point.at === undefined) return false;
    const lower = Math.abs(point.at[2]) < 1e-9;
    // A cone's apex is no base.
    const upper = state.solid.cylinder !== undefined && Math.abs(point.at[2] - axis[2]) < 1e-9;
    const centre: Vec = lower ? [0, 0, 0] : axis;
    const onCircle = (lower || upper) && Math.abs(Math.hypot(...minus(point.at, centre)) - radius) < 1e-9;
    return onCircle;
  });
  const draft = sphereHelperDraftOf(tools);
  const error =
    draft === undefined
      ? undefined
      : 'error' in draft
        ? draft.error
        : sphereDraft.editing === undefined
          ? helperProblem(state, draft)
          : undefined;
  return {
    kind: tool,
    twoBases: state.solid.cylinder !== undefined,
    base: sphereDraft.base,
    hint:
      tool === 'rim'
        ? 'Клацніть коло основи на моделі або задайте кут φ: його відлічують від осі x — штрихова стрілка «φ = 0°» від O — ' +
          'проти годинникової стрілки, якщо дивитися згори.'
        : tool === 'generator'
          ? state.solid.cone !== undefined
            ? 'Твірна SA іде від точки A кола основи до вершини S. Клацніть точку на моделі або оберіть її нижче; спершу ' +
              'поставте її «Точкою на колі основи».'
            : 'Твірна AA₁ іде через точку кола будь-якої основи паралельно осі: A₁ = A + (O₁ − O). Клацніть точку на моделі ' +
              'або оберіть її нижче.'
          : 'Діаметр основи проходить через її центр і обрану точку кола; протилежний кінець отримає нову назву.',
    azimuth: sphereDraft.azimuth,
    error,
    through: sphereDraft.through,
    throughOptions: onCircles.map((point) => ({ value: point.id, label: point.name })),
    editing: sphereDraft.editing !== undefined,
    ready: draft !== undefined && !('error' in draft) && error === undefined,
  };
}

/**
 * A segment's tool as open: its two ends among a polyhedron's vertices and every named point there is, on any edges, faces or
 * bases; while a segment is changed, not the points built on it, which would make it defined by itself.
 */
function chordToolOf(state: BuilderState, tools: BuilderTools, points: readonly NamedPoint[]): BuilderPanel['chordTool'] {
  if (tools.tool !== 'chord') return undefined;
  const { from, to, editing } = tools.chordDraft;
  const round = axisOf(state.solid) !== undefined;
  const own = editing === undefined ? new Set<string>() : chordDependents(state, editing);
  const options = [
    ...state.solid.topology.vertices.map((vertex) => ({ value: vertexEnd(vertex), label: vertexName(vertex), group: 'Вершини' })),
    ...points.flatMap((point) =>
      point.at === undefined || own.has(point.id) ? [] : [{ value: point.id, label: point.name, group: 'Точки' }],
    ),
  ];
  const draft: HelperDraft | undefined = from === '' || to === '' ? undefined : { kind: 'chord', ends: [from, to] };
  const error = draft === undefined ? undefined : helperProblem(state, draft);
  const newPoint = chordEndFor(tools.chordDraft);
  return {
    hint:
      from === ''
        ? round
          ? 'Клацніть першу точку на моделі або оберіть кінці нижче: центри основ, вершину, точки кіл, точки на відрізках.'
          : 'Клацніть першу вершину чи точку на моделі або оберіть кінці нижче; кінці можуть лежати на різних ребрах і гранях.'
        : `Перший кінець — ${chordEndName(from, points)}; клацніть другий або оберіть його нижче.`,
    from,
    to,
    options,
    error,
    editing: editing !== undefined,
    newPoint: { end: newPoint, label: round ? 'Точка на колі основи' : 'Точка на ребрі' },
    ready: draft !== undefined && error === undefined,
  };
}

// ---- Drawing -------------------------------------------------------------------------------------------------------------------

export type HandleId = 'move' | 'move-second' | 'tilt' | 'turn' | 'axis';

/** What the construction view draws for the builder, in the construction frame, which the engine scales to the model's. */
export interface BuilderOverlay {
  /** The plane's square, larger than the solid, centred where the plane is nearest its centre; the second one's too. */
  readonly plane: readonly Vec[];
  readonly secondPlane: readonly Vec[] | undefined;
  /** Whether the plane drawn is the last valid one, the conditions now being in conflict or incomplete. */
  readonly stale: boolean;
  /** The named points: of edges, and those the helpers made. */
  readonly points: readonly { readonly id: string; readonly name: string; readonly at: Vec }[];
  readonly diagonals: readonly (readonly [BoxVertex, BoxVertex])[];
  /**
   * The helpers' segments, each by the ids its ends are drawn at, and whether it is chosen or lies in the current plane; a tap on
   * one chooses it, as `helper:<id>`.
   */
  readonly segments: readonly {
    readonly key: `helper:${string}`;
    readonly from: Vec;
    readonly to: Vec;
    readonly ends: readonly [string, string];
    readonly state: 'candidate' | 'selected' | 'in-plane';
  }[];
  /** The extensions of sides out to an altitude's foot beyond them. */
  readonly guides: readonly (readonly [Vec, Vec])[];
  readonly selected: BuilderElement | undefined;
  /**
   * The handles: where each is drawn, the point its stem starts from, and a point a small step along the way it moves, which the
   * view projects to turn a drag on screen into that step's multiples: a distance for a move, an angle in radians for a turn.
   */
  readonly handles: readonly {
    readonly id: HandleId;
    readonly at: Vec;
    readonly from: Vec;
    readonly step: Vec;
    /** The axis a rotation's knob turns the plane about, in the construction frame. */
    readonly axis?: Vec | undefined;
  }[];
  /** The diagonal's first vertex, while one is being drawn. */
  readonly pending: BoxVertex | undefined;
  /** A cylinder: its radius and axis v, with O at the origin, and the base plane chosen, whose circle is marked. */
  readonly cylinder?: { readonly radius: number; readonly axis: Vec; readonly reference: ReferencePlane | undefined };
  /** The closing plane through two other generatrices, of two sections through a cylinder's generatrix. */
  readonly thirdPlane?: readonly Vec[] | undefined;
}

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => times(a, 1 / Math.hypot(...a));
// The square's half side: beyond the farthest vertex from the centre of a solid of longest dimension 1, the cube's at √3 / 2,
// so that the plane is seen around the section.
const HALF_SIDE = 1;
// A small step of a handle, for the view's projection of its motion.
const STEP = 0.05;

const centreOn = (solid: BuilderSolid, pose: Pose): Vec =>
  add(solid.centre, times(pose.normal, pose.offset - dot(pose.normal, solid.centre)));

/** The in-plane direction nearest to `hint`, or none where the hint stands across the plane. */
function inPlane(hint: Vec | undefined, normal: Vec): Vec | undefined {
  if (hint === undefined) return undefined;
  const projected = minus(hint, times(normal, dot(hint, normal)));
  return Math.hypot(...projected) < 1e-6 ? undefined : unit(projected);
}

/**
 * The handles' frame of a plane free to turn any way: the in-plane axis u its tilt handle turns it about, carried over from the
 * frame it had, so that a plane tilted or turned by its handles takes the frame along and nothing jumps; the engine's own tilt
 * axis where there is none yet. Undefined for a plane with fewer rotations left.
 */
export function handleFrame(state: BuilderState): Vec | undefined {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') return undefined;
  const freedom = freedomOf(state.solid, resolution);
  if (resolution.orientation.kind !== 'free' || freedom.rotations.length !== 2) return undefined;
  const { normal } = resolution.pose;
  return inPlane(state.handleAxis, normal) ?? inPlane(freedom.rotations[0]?.axis, normal);
}

/** The state with its handles' frame as they are drawn now, which a drag of one of them keeps; see `handleFrame`. */
export const withHandleFrame = (state: BuilderState): BuilderState => {
  const axis = handleFrame(state);
  return axis === undefined ? state : { ...state, handleAxis: axis };
};

/** The axis the turn handle of a plane free to turn any way turns it about: the line n × u across its frame's u. */
export function turnAxis(state: BuilderState): Vec | undefined {
  const axis = handleFrame(state);
  const resolution = resolve(state);
  return axis === undefined || resolution.status !== 'solved' ? undefined : cross(resolution.pose.normal, axis);
}

function square(solid: BuilderSolid, pose: Pose, along?: Vec): Vec[] {
  const centre = centreOn(solid, pose);
  // The handles' frame where it has one, so that the square turns with the plane; otherwise across Z, or X near the horizontal.
  const u =
    inPlane(along, pose.normal) ??
    unit(Math.abs(pose.normal[2]) < 0.9 ? cross(pose.normal, [0, 0, 1]) : cross(pose.normal, [1, 0, 0]));
  const v = cross(pose.normal, u);
  return [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ].map(([a, b]) => {
    // A cylinder's square reaches beyond its farthest point from its middle.
    const half =
      solid.cylinder !== undefined
        ? 0.5 * Math.hypot(2 * solid.cylinder.radius + Math.abs(solid.cylinder.axis[0]), solid.cylinder.axis[2]) + 0.25
        : HALF_SIDE;
    return add(centre, add(times(u, (a as number) * half), times(v, (b as number) * half)));
  });
}

/** The one axis a plane with a single rotation left turns about, which its square is laid along so that it does not spin. */
function axisOfOne(state: BuilderState): Vec | undefined {
  const resolution = resolve(state);
  if (resolution.status !== 'solved') return undefined;
  const { rotations } = freedomOf(state.solid, resolution);
  return rotations.length === 1 ? rotations[0]?.axis : undefined;
}

export function builderOverlay(whole: BuilderState, tools: BuilderTools): BuilderOverlay {
  const { solid } = whole;
  // The handles move the section being edited; both of a cylinder's sections through one generatrix are drawn, in their order.
  const state = activeView(whole);
  const resolution = resolve(state);
  const pose = resolution.status === 'solved' ? resolution.pose : state.pose;
  const known = engineNamedPoints(state);
  const points = namedPoints(state).flatMap((point) =>
    point.at === undefined ? [] : [{ id: point.id, name: point.name, at: point.at }],
  );
  const construction = whole.linked === undefined ? undefined : linkedConstructionOf(whole);
  const firstResolution = resolve(whole);
  const firstPose = firstResolution.status === 'solved' ? firstResolution.pose : whole.pose;
  const secondPose =
    whole.linked !== undefined
      ? (construction?.poses[1] ?? whole.linked.pose)
      : state.second === undefined
        ? undefined
        : secondPoseOf(solid, pose, state.second);
  const onPlane = (point: Vec) => resolution.status === 'solved' && Math.abs(dot(pose.normal, point) - pose.offset) < 1e-9;
  const selectedHelper = state.selected?.kind === 'helper' ? state.selected.id : undefined;
  const geometries = state.helpers
    .filter((helper) => helperValid(solid, helper, known))
    .map((helper) => ({ helper, geometry: helperGeometry(solid, helper, known) }))
    .filter(({ geometry }) => geometry.segment);
  const segments = geometries.map(({ helper, geometry }) => ({
    key: `helper:${helper.id}` as const,
    from: geometry.from,
    to: geometry.to,
    ends: [`L-${helper.id}-a`, `L-${helper.id}-b`] as const,
    state:
      helper.id === selectedHelper
        ? ('selected' as const)
        : onPlane(geometry.from) && onPlane(geometry.to)
          ? ('in-plane' as const)
          : ('candidate' as const),
  }));
  const handles: BuilderOverlay['handles'][number][] = [];
  if (resolution.status === 'solved') {
    const freedom = freedomOf(solid, resolution);
    const centre = centreOn(solid, pose);
    if (freedom.translate) {
      const at = add(centre, times(pose.normal, 0.35));
      handles.push({ id: 'move', at, from: centre, step: add(at, times(pose.normal, STEP)) });
    }
    // A plane free to turn any way turns about two axes of its handles' own frame, u and the line n × u across it, its knobs at
    // −u and n × u from the pivot; one with one rotation left turns about that axis, its knob in the plane beside it.
    const frame = state === whole ? handleFrame(whole) : undefined;
    const axes =
      frame === undefined
        ? freedom.rotations
        : [
            { id: 'tilt' as const, axis: frame },
            { id: 'turn' as const, axis: cross(pose.normal, frame) },
          ];
    for (const rotation of axes) {
      // A knob in the plane, off the axis through the pivot: turning moves it along axis × (knob − pivot).
      const across = cross(rotation.axis, pose.normal);
      const side = Math.hypot(...across) < 1e-6 ? unit(cross(pose.normal, [1, 0, 0])) : unit(across);
      const offset = rotation.id === 'turn' ? -0.75 : 0.75;
      const at = add(freedom.pivot, times(side, offset));
      handles.push({
        id: rotation.id,
        at,
        from: freedom.pivot,
        step: add(at, times(cross(rotation.axis, minus(at, freedom.pivot)), STEP)),
        axis: rotation.axis,
      });
    }
    if (secondPose !== undefined && whole.linked === undefined) {
      const second = centreOn(solid, secondPose);
      const at = add(second, times(pose.normal, -0.35));
      handles.push({ id: 'move-second', at, from: second, step: add(at, times(pose.normal, STEP)) });
    }
  }
  const cylinder =
    solid.cylinder ?? (solid.cone === undefined ? undefined : { radius: solid.cone.radius, axis: solid.cone.apex });
  // The axis OO₁, or a cone's SO, a line of the solid's own to pick.
  const axisSegment =
    cylinder === undefined
      ? []
      : [
          {
            key: 'helper:axis' as const,
            from: [0, 0, 0] as Vec,
            to: cylinder.axis,
            ends: ['L-axis-a', 'L-axis-b'] as const,
            state:
              state.selected?.kind === 'axis'
                ? ('selected' as const)
                : onPlane([0, 0, 0]) && onPlane(cylinder.axis)
                  ? ('in-plane' as const)
                  : ('candidate' as const),
          },
        ];
  return {
    plane: square(solid, firstPose, state === whole ? (handleFrame(whole) ?? axisOfOne(whole)) : undefined),
    secondPlane: secondPose === undefined ? undefined : square(solid, secondPose),
    stale: resolution.status !== 'solved',
    points,
    diagonals: state.diagonals,
    segments: [...axisSegment, ...segments],
    guides: geometries.flatMap(({ geometry }) => (geometry.guide === undefined ? [] : [geometry.guide])),
    selected: state.selected,
    handles,
    pending: tools.tool === 'diagonal' ? tools.diagonalFirst : undefined,
    ...(construction?.closing === undefined ? {} : { thirdPlane: square(solid, construction.closing) }),
    ...(cylinder === undefined
      ? {}
      : {
          cylinder: {
            radius: cylinder.radius,
            axis: cylinder.axis,
            reference: state.selected?.kind === 'reference' ? state.selected.plane : undefined,
          },
        }),
  };
}

/** A drag of a handle by some multiples of its step, as the view measures it: a distance, or an angle in radians. */
export const handleAmount = (steps: number) => steps * STEP;

/** What the builder's panel asks the page to do. */
export type BuilderEvent =
  | { readonly kind: 'start' }
  | { readonly kind: 'remove-section' }
  | { readonly kind: 'picking'; readonly on: boolean }
  | { readonly kind: 'select'; readonly key: string }
  | { readonly kind: 'relation'; readonly relation: Relation }
  | { readonly kind: 'remove-condition'; readonly id: string }
  | { readonly kind: 'angle'; readonly id: string; readonly text: string }
  /** A trace angle's reference edge, as `P-Q`. */
  | { readonly kind: 'condition-edge'; readonly id: string; readonly edge: string }
  | { readonly kind: 'alternative'; readonly index: number }
  | { readonly kind: 'number'; readonly key: NumberKey; readonly text: string }
  | { readonly kind: 'add-second' }
  | { readonly kind: 'remove-second' }
  /** A construction's editor opened from the catalog: its draft kept from before when it was left unfinished. */
  | { readonly kind: 'tool'; readonly tool: BuilderTool }
  /** «← До перерізу»: the editor closed, its draft kept; «Скасувати»: closed, its draft discarded, nothing built. */
  | { readonly kind: 'editor-back' }
  | { readonly kind: 'editor-cancel' }
  /** The construction left unfinished, reopened or discarded from the overview. */
  | { readonly kind: 'draft-resume' }
  | { readonly kind: 'draft-discard' }
  /** From a generatrix's or a diameter's editor: the circle point's editor, coming back with the point made. */
  | { readonly kind: 'add-circle-point' }
  /** A new point for a segment's end, made in the point's own editor and chosen on the way back. */
  | { readonly kind: 'chord-add-point' }
  | { readonly kind: 'point-draft'; readonly draft: Partial<Omit<PointDraft, 'editing'>> }
  | { readonly kind: 'point-save' }
  | { readonly kind: 'point-edit'; readonly id: string }
  | { readonly kind: 'point-remove'; readonly id: string }
  /** A triangle's helper chosen by name: its face, then its vertex or side as `V-W`. */
  | { readonly kind: 'helper-face'; readonly face: BoxFace }
  | { readonly kind: 'helper-end'; readonly end: string }
  | { readonly kind: 'helper-build' }
  | { readonly kind: 'height' }
  | { readonly kind: 'helper-remove'; readonly id: string }
  /** A ball's surface point's or diameter's draft changed, built, or one opened to change its direction. */
  | { readonly kind: 'sphere-draft'; readonly draft: Partial<Omit<SphereDraft, 'editing'>> }
  | { readonly kind: 'sphere-build' }
  | { readonly kind: 'helper-edit'; readonly id: string }
  /** A ball's segment's ends chosen by name, and the segment built. */
  | { readonly kind: 'chord-draft'; readonly draft: Partial<{ readonly from: string; readonly to: string }> }
  | { readonly kind: 'chord-build' }
  /** A cylinder's second section through the first's generatrix: added, removed, edited in turn; the closing plane. */
  | { readonly kind: 'linked-add' }
  | { readonly kind: 'linked-remove' }
  | { readonly kind: 'linked-edit'; readonly index: 0 | 1 }
  | { readonly kind: 'linked-third'; readonly on: boolean };
