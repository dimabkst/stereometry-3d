/**
 * The section builder as the page keeps it: the construction, which the engine resolves, with what is chosen, typed and said
 * beside it. Every geometric answer — the solid's elements, the helpers, the conditions' planes, the freedom left, the numbers —
 * is the engine's (`@stereometry-3d/engine/construction`); this module names points, keeps drafts and words the engine's codes.
 */
import {
  addLinkedSection as addEngineLinkedSection,
  addSecond as addEngineSecond,
  type ConstructionSolid,
  type ConstructionState,
  chooseAlternative as chooseEngineAlternative,
  chordEndRef,
  dependentsOf,
  diagonalPlace,
  type Element,
  type Elements,
  type EndRef,
  elementKey,
  elementProblem,
  helperGeometry as engineHelperGeometry,
  helperProblem as engineHelperProblem,
  lockOf as engineLockOf,
  namedPoints as engineNamedPoints,
  pointShare as enginePointShare,
  statusOf as engineStatusOf,
  firstEdgeOf,
  generatrixThrough,
  type HelperDraft,
  type HelperGeometry,
  helperPointIds,
  helperValid,
  initialPose,
  isEdge,
  type LinkedProblem,
  type NumberKey,
  type NumberProblem,
  numbersOf,
  offsetDirection,
  onSolid,
  type PointRole,
  type Pose,
  positionModeOf,
  type Resolution,
  referencePlanesOf,
  resolve,
  rotate as rotateEngine,
  roundSegmentKind,
  sameElement,
  sameHelper,
  sectionView,
  segmentKindOf,
  setNumber,
  settle,
  shownDirection,
  shownPosition,
  translate as translateEngine,
  translateSecond as translateEngineSecond,
  updateSection,
  type Vec,
} from '@stereometry-3d/engine/construction';
import {
  type BoxFace,
  type BoxVertex,
  type ConstructionCondition,
  type ConstructionDiagnostic,
  type ConstructionHelper,
  type ConstructionPoint,
  canonicalSegment,
  type HelperKind,
  type HelperProblem,
  type RatioProblem,
  type ReferencePlane,
  type Relation,
  SOLID_POINTS,
} from '@stereometry-3d/schema';
import { formatDecimal, parseDecimal } from '../decimal.ts';
import { segmentName, vertexName } from './names.ts';

export type BuilderSolid = ConstructionSolid;
export type BuilderElement = Element;
export type Condition = ConstructionCondition;
export type Helper = ConstructionHelper;
export type EdgePoint = ConstructionPoint;
export type { HelperDraft, HelperKind, NumberKey, Pose, ReferencePlane, Relation, Vec };

/** The builder as the page keeps it, replaced as a whole on every change: the engine's construction and the page's own. */
export interface BuilderState extends ConstructionState {
  /** Whether a section has been added: until then the solid has none, and nothing else here applies. */
  readonly active: boolean;
  readonly selected: BuilderElement | undefined;
  /** The numbers as typed, while they differ from the plane's own; each with its error where it was refused. */
  readonly drafts: Readonly<Partial<Record<NumberKey, string | undefined>>>;
  readonly errors: Readonly<Partial<Record<NumberKey, string | undefined>>>;
  /** The conditions' angles as typed, by condition: a text that is no number leaves the condition's angle missing. */
  readonly angleDrafts: Readonly<Record<string, string>>;
  /** Why the last action was refused, said where it was taken. */
  readonly notice: string | undefined;
  readonly nextId: number;
  /** Which of a cylinder's two sections through one generatrix is edited. */
  readonly editing?: 0 | 1 | undefined;
  /**
   * The in-plane axis a plane free to turn any way is tilted about by its first handle, the second turning it about the plane's
   * line across it: the handles' own frame, carried along as the plane moves so that they never jump; see `handleFrame`.
   */
  readonly handleAxis?: Vec | undefined;
}

const WORDS: Readonly<
  Record<BuilderSolid['kind'], { readonly genitive: string; readonly accusative: string; readonly pronoun: string }>
> = {
  cube: { genitive: 'куба', accusative: 'куб', pronoun: 'його' },
  cuboid: { genitive: 'паралелепіпеда', accusative: 'паралелепіпед', pronoun: 'його' },
  parallelepiped: { genitive: 'паралелепіпеда', accusative: 'паралелепіпед', pronoun: 'його' },
  prism: { genitive: 'призми', accusative: 'призму', pronoun: 'її' },
  pyramid: { genitive: 'піраміди', accusative: 'піраміду', pronoun: 'її' },
  tetrahedron: { genitive: 'тетраедра', accusative: 'тетраедр', pronoun: 'його' },
  cylinder: { genitive: 'циліндра', accusative: 'циліндр', pronoun: 'його' },
  cone: { genitive: 'конуса', accusative: 'конус', pronoun: 'його' },
};

const REFERENCE: Readonly<Record<ReferencePlane, { readonly name: string; readonly title: string }>> = {
  'lower-base': { name: 'нижньої основи', title: 'Площина нижньої основи' },
  'upper-base': { name: 'верхньої основи', title: 'Площина верхньої основи' },
  base: { name: 'основи', title: 'Площина основи' },
};

/** The letters of a round solid's own points. */
const SOLID_POINT_NAMES: Readonly<Record<string, string>> = {
  [SOLID_POINTS.apex]: 'S',
  [SOLID_POINTS.lowerBaseCentre]: 'O',
  [SOLID_POINTS.upperBaseCentre]: 'O₁',
};

const axisTitle = (solid: BuilderSolid) => (solid.cone !== undefined ? 'SO' : 'OO₁');

// H is kept for the foot of a pyramid's height, as school notation has it, so that no other point takes it.
const POINT_NAMES = ['M', 'N', 'P', 'K', 'L', 'Q', 'R', 'T', 'E', 'F', 'G'] as const;
// A round solid's points of its circles: A, B, C as school problems name them.
const RIM_POINT_NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'K', 'L', 'M', 'N', 'P', 'Q', 'T'] as const;
const HEIGHT_FOOT = 'H';

export const initialBuilder = (solid: BuilderSolid): BuilderState => ({
  solid,
  active: false,
  points: [],
  diagonals: [],
  helpers: [],
  conditions: [],
  pose: initialPose(solid),
  second: undefined,
  selected: undefined,
  drafts: {},
  errors: {},
  angleDrafts: {},
  notice: undefined,
  nextId: 1,
});

const clean = <S extends BuilderState>(state: S): S => ({ ...state, drafts: {}, errors: {} });
/** The state with the plane made the one its conditions resolve to, so that the next change starts from what is shown. */
const settled = (state: BuilderState): BuilderState => {
  const next = settle(state);
  return next === state ? state : clean(next);
};

export const faceTitle = (solid: BuilderSolid, face: BoxFace) => (solid.topology.faces[face] ?? []).map(vertexName).join('');

// ---- Points and their names --------------------------------------------------------------------------------------------------

/** A point of an edge or a segment being made: its ratio as typed. */
export type PointDraft = Omit<EdgePoint, 'id' | 'name' | 'first' | 'second' | 'edge'> & {
  readonly edge: readonly [BoxVertex, BoxVertex];
  readonly first: string;
  readonly second: string;
};

const RATIO_TEXTS: Readonly<Record<RatioProblem, string>> = {
  'ratio-missing': 'Введіть обидві частини відношення числами, наприклад 1 і 2.',
  'ratio-negative': 'Частини відношення не можуть бути від’ємними.',
  'ratio-zero': 'Обидві частини відношення не можуть бути нулями.',
};

const pointOfDraft = (draft: PointDraft): Omit<EdgePoint, 'id' | 'name'> => ({
  edge: draft.edge,
  mode: draft.mode,
  ...(draft.mode === 'ratio' ? { first: parseDecimal(draft.first), second: parseDecimal(draft.second) } : {}),
  ...(draft.segment === undefined ? {} : { segment: draft.segment }),
  ...(draft.reversed === undefined ? {} : { reversed: draft.reversed }),
});

/** The share of a point along its edge from its first end, as typed, or why there is none. */
export function pointShare(
  draft: Pick<PointDraft, 'mode' | 'first' | 'second'>,
): { readonly share: number } | { readonly error: string } {
  const share = enginePointShare(
    draft.mode === 'midpoint'
      ? { mode: 'midpoint' }
      : { mode: 'ratio', first: parseDecimal(draft.first), second: parseDecimal(draft.second) },
  );
  return 'share' in share ? share : { error: RATIO_TEXTS[share.problem] };
}

const ratioText = (value: number | undefined) => (value === undefined ? '…' : formatDecimal(value));

/** "Середина AB" or "AM : MB = 1 : 2". */
export function pointDetail(point: EdgePoint): string {
  const [p, q] = point.edge ?? (['A', 'B'] as const);
  if (point.mode === 'midpoint') return `середина ${segmentName([p, q])}`;
  return `${vertexName(p)}${point.name} : ${point.name}${vertexName(q)} = ${ratioText(point.first)} : ${ratioText(point.second)}`;
}

/** A named point as the page shows it: its letter and what it is. */
export interface NamedPoint {
  readonly id: string;
  readonly name: string;
  readonly at: Vec | undefined;
  readonly detail: string;
  /** The helper that made it, if one did. */
  readonly helper: string | undefined;
}

const angleText = (value: number) => formatDecimal(Math.round(value * 1e6) / 1e6);
const RIM_WORDS = { lower: 'нижньої', upper: 'верхньої' } as const;

/** The letter of an end of a segment, among the named points. */
const endName = (ref: EndRef, points: readonly { readonly id: string; readonly name: string }[]) =>
  ref.kind === 'vertex' ? vertexName(ref.vertex) : (points.find((point) => point.id === ref.id)?.name ?? '?');

/** The letter of a segment's end as a helper stores it: a vertex `v:A`, or a named point's id. */
export const chordEndName = (end: string, points: readonly { readonly id: string; readonly name: string }[]) =>
  endName(chordEndRef(end), points);

function detailOf(solid: BuilderSolid, role: PointRole, name: string, points: readonly NamedPoint[]): string {
  switch (role.kind) {
    case 'apex':
      return 'вершина конуса';
    case 'base-centre':
      return solid.cone !== undefined ? 'центр основи' : `центр ${RIM_WORDS[role.base]} основи`;
    case 'edge-point':
      return pointDetail(role.point);
    case 'segment-point': {
      if (role.ends === undefined) return 'відрізка вже немає';
      const [p, q] = role.ends.map((end) => endName(end, points));
      return role.point.mode === 'midpoint'
        ? `середина ${p}${q}`
        : `${p}${name} : ${name}${q} = ${ratioText(role.point.first)} : ${ratioText(role.point.second)}`;
    }
    case 'rim':
      return solid.cone !== undefined
        ? `на колі основи, φ = ${angleText(role.azimuth)}°`
        : `на колі ${RIM_WORDS[role.base]} основи, φ = ${angleText(role.azimuth)}°`;
    case 'generator-end':
      return `кінець твірної ${endName(role.start, points)}${name}`;
    case 'diameter-end':
      return `кінець діаметра, протилежний ${endName(role.opposite, points)}`;
    case 'height-foot':
      return role.vertex !== undefined
        ? `основа висоти піраміди, збігається з ${vertexName(role.vertex)}`
        : role.inside
          ? 'основа висоти піраміди'
          : 'основа висоти піраміди, поза основою';
    case 'midpoint':
      return `середина ${segmentName(role.ends)}`;
    case 'bisector-foot': {
      const [u, v, w] = role.triangle.map(vertexName);
      return `${v}${name} : ${name}${w} = ${u}${v} : ${u}${w}`;
    }
    case 'altitude-foot': {
      const [u, v, w] = role.triangle;
      return role.beyond
        ? `основа висоти з ${vertexName(u)} — на продовженні ${segmentName([v, w])}`
        : `основа висоти з ${vertexName(u)} на ${segmentName([v, w])}`;
    }
  }
}

/** Every named point with its letter and what it is, in the order made. */
export function namedPoints(state: Elements): NamedPoint[] {
  const shown: NamedPoint[] = [];
  for (const point of engineNamedPoints(state)) {
    const name = point.label ?? SOLID_POINT_NAMES[point.id] ?? '?';
    shown.push({
      id: point.id,
      name,
      at: point.at,
      detail: detailOf(state.solid, point.role, name, shown),
      helper: point.helper,
    });
  }
  return shown;
}

const namedPoint = (state: Elements, id: string) => namedPoints(state).find((point) => point.id === id);

/** A helper's geometry with its ends' letters, while it is on the solid. */
export function helperShape(
  state: Elements,
  helper: Helper,
  points: readonly NamedPoint[] = namedPoints(state),
): (HelperGeometry & { readonly names: readonly [string, string] }) | undefined {
  const known = engineNamedPoints(state);
  if (!helperValid(state.solid, helper, known)) return undefined;
  const geometry = engineHelperGeometry(state.solid, helper, known);
  return { ...geometry, names: [endName(geometry.ends[0], points), endName(geometry.ends[1], points)] };
}

const usedNames = (state: Pick<BuilderState, 'points' | 'helpers'>) =>
  new Set([
    ...state.points.map((point) => point.name),
    ...state.helpers.flatMap((helper) =>
      helper.kind === 'midline' || helper.kind === 'diameter'
        ? [...helper.ends]
        : helper.kind === 'rim'
          ? [helper.name]
          : helper.kind === 'generator'
            ? [helper.end]
            : helper.kind === 'chord'
              ? []
              : [helper.foot],
    ),
  ]);

/** The first letter no point has yet; never a vertex's, nor a round solid's O, S or its radius R. */
export function nextPointName(
  state: Pick<BuilderState, 'solid' | 'points' | 'helpers' | 'nextId'>,
  skip: readonly string[] = [],
  pool: readonly string[] = state.solid.cone === undefined && state.solid.cylinder === undefined
    ? POINT_NAMES
    : POINT_NAMES.filter((name) => name !== 'R'),
): string {
  // A hexagon's or an octagon's vertices E, F, G and H are taken: a point never shares a vertex's name.
  const used = new Set([...usedNames(state), ...skip, ...state.solid.topology.vertices, 'O', 'S']);
  return pool.find((letter) => !used.has(letter)) ?? `${pool[0] ?? 'M'}${state.nextId + skip.length}`;
}

const rimName = (state: Pick<BuilderState, 'solid' | 'points' | 'helpers' | 'nextId'>, skip: readonly string[] = []) =>
  nextPointName(state, skip, RIM_POINT_NAMES);

/** The foot of a pyramid's height: H, as school notation has it, or H′ where the base has a vertex H, an octagon's. */
const heightFootName = (state: Pick<BuilderState, 'solid' | 'points' | 'helpers' | 'nextId'>) => {
  const taken = new Set([...usedNames(state), ...state.solid.topology.vertices]);
  return !taken.has(HEIGHT_FOOT) ? HEIGHT_FOOT : !taken.has(`${HEIGHT_FOOT}′`) ? `${HEIGHT_FOOT}′` : nextPointName(state);
};

// ---- Titles ------------------------------------------------------------------------------------------------------------------

const HELPER_NOUNS: Readonly<Record<HelperKind, string>> = {
  rim: 'Точка кола основи',
  generator: 'Твірна',
  median: 'Медіана',
  altitude: 'Висота',
  bisector: 'Бісектриса',
  midline: 'Середня лінія',
  height: 'Висота піраміди',
  diameter: 'Діаметр',
  chord: 'Відрізок',
};

const HELPER_ACCUSATIVE: Readonly<Record<HelperKind, string>> = {
  rim: 'точку',
  generator: 'твірну',
  median: 'медіану',
  altitude: 'висоту',
  bisector: 'бісектрису',
  midline: 'середню лінію',
  height: 'висоту піраміди',
  diameter: 'діаметр',
  chord: 'відрізок',
};

const ROUND_SEGMENT_KINDS = {
  'base-diameter': 'діаметр основи',
  'base-chord': 'хорда основи',
  generator: 'твірна',
  segment: 'відрізок',
} as const;

export function helperTitle(state: Elements, helper: Helper, points: readonly NamedPoint[] = namedPoints(state)): string {
  const { solid } = state;
  const shape = helperShape(state, helper, points);
  if (helper.kind === 'rim' || helper.kind === 'generator' || helper.kind === 'diameter' || helper.kind === 'chord') {
    if (shape === undefined) return `${HELPER_NOUNS[helper.kind]}: її точок уже немає`;
    const [from, to] = shape.names;
    if (helper.kind === 'rim') {
      return solid.cone !== undefined
        ? `Точка ${from} на колі основи (φ = ${angleText(helper.azimuth)}°)`
        : `Точка ${from} на колі ${RIM_WORDS[helper.base]} основи (φ = ${angleText(helper.azimuth)}°)`;
    }
    if (helper.kind === 'generator') return `Твірна ${from}${to}`;
    if (helper.kind === 'diameter') return `Діаметр основи ${from}${to}`;
    if (solid.cylinder === undefined && solid.cone === undefined)
      return `Відрізок ${from}${to}${polyhedronChordNote(state, helper)}`;
    return `Відрізок ${from}${to} — ${ROUND_SEGMENT_KINDS[roundSegmentKind(solid, shape.from, shape.to)]}`;
  }
  if (shape === undefined) {
    return helper.kind === 'height'
      ? HELPER_NOUNS.height
      : `${HELPER_NOUNS[helper.kind]} у грані ${helper.face}, якої тепер немає`;
  }
  const [from, to] = shape.names;
  if (helper.kind === 'height') return `${HELPER_NOUNS.height} ${from}${to}`;
  const face = faceTitle(solid, helper.face);
  if (helper.kind === 'midline') return `Середня лінія ${from}${to} трикутника ${face}, ∥ ${segmentName(helper.side)}`;
  return `${HELPER_NOUNS[helper.kind]} ${from}${to} трикутника ${face}`;
}

/**
 * A polyhedron's segment between two of its vertices lies on an edge or a diagonal, which it stays apart from: it is no face's
 * boundary, so a trace's angle is never measured from it. Said beside its name.
 */
function polyhedronChordNote(state: Elements, helper: Extract<Helper, { kind: 'chord' }>): string {
  const [p, q] = helper.ends.map(chordEndRef);
  if (p?.kind !== 'vertex' || q?.kind !== 'vertex') return '';
  const kind = segmentKindOf(state.solid, [p.vertex, q.vertex]);
  return kind === 'edge' ? ' (уздовж ребра)' : ' (уздовж діагоналі)';
}

const findHelper = (state: Pick<BuilderState, 'helpers'>, id: string) => state.helpers.find((helper) => helper.id === id);
const findPoint = (state: Pick<BuilderState, 'points'>, id: string) => state.points.find((point) => point.id === id);

export function elementTitle(state: Elements, element: BuilderElement): string {
  switch (element.kind) {
    case 'vertex':
      return `Вершина ${vertexName(element.vertex)}`;
    case 'point': {
      const point = namedPoint(state, element.id);
      return point === undefined ? 'Точка' : `Точка ${point.name} (${point.detail})`;
    }
    case 'segment': {
      const kind = segmentKindOf(state.solid, element.ends);
      const name = segmentName(element.ends);
      return kind === 'edge'
        ? `Ребро ${name}`
        : kind === 'face-diagonal'
          ? diagonalPlace(state.solid, element.ends) === 'base'
            ? `Діагональ основи ${name}`
            : `Діагональ грані ${name}`
          : `Діагональ ${WORDS[state.solid.kind].genitive} ${name}`;
    }
    case 'helper': {
      const helper = findHelper(state, element.id);
      return helper === undefined ? 'Допоміжний відрізок' : helperTitle(state, helper);
    }
    case 'face':
      return `Грань ${faceTitle(state.solid, element.face)}`;
    case 'reference':
      return REFERENCE[element.plane].title;
    case 'axis':
      return `Вісь ${axisTitle(state.solid)}`;
    case 'plane':
      return 'Перший переріз';
  }
}

const shortName = (state: Elements, element: BuilderElement): string => {
  switch (element.kind) {
    case 'vertex':
      return vertexName(element.vertex);
    case 'point':
      return namedPoint(state, element.id)?.name ?? '?';
    case 'segment':
      return segmentName(element.ends);
    case 'helper': {
      const helper = findHelper(state, element.id);
      const shape = helper === undefined ? undefined : helperShape(state, helper);
      return shape === undefined ? '?' : shape.names.join('');
    }
    case 'face':
      return faceTitle(state.solid, element.face);
    case 'reference':
      return REFERENCE[element.plane].name;
    case 'axis':
      return axisTitle(state.solid);
    case 'plane':
      return 'першого перерізу';
  }
};

export { elementKey };

export function elementFromKey(solid: BuilderSolid, key: string): BuilderElement | undefined {
  const [kind, rest] = [key.slice(0, 2), key.slice(2)];
  const names = solid.topology.vertices as readonly string[];
  if (kind === 'v:' && names.includes(rest)) return { kind: 'vertex', vertex: rest as BoxVertex };
  if (kind === 'p:') return { kind: 'point', id: rest };
  if (kind === 'h:') return { kind: 'helper', id: rest };
  if (kind === 's:') {
    const ends = rest.split('-') as [BoxVertex, BoxVertex];
    if (ends.length === 2 && ends.every((end) => names.includes(end)) && ends[0] !== ends[1]) {
      return { kind: 'segment', ends: canonicalSegment(ends) };
    }
  }
  if (kind === 'f:' && solid.topology.faceNames.includes(rest)) return { kind: 'face', face: rest };
  if (kind === 'r:' && (referencePlanesOf(solid) as readonly string[]).includes(rest)) {
    return { kind: 'reference', plane: rest as ReferencePlane };
  }
  if (key === 'a:axis' && (solid.cylinder !== undefined || solid.cone !== undefined)) return { kind: 'axis' };
  if (key === 'q:0' && solid.cylinder !== undefined) return { kind: 'plane', index: 0 };
  return undefined;
}

/** The relations an element offers, with their buttons' labels. */
export function relationsOf(element: BuilderElement): readonly { readonly relation: Relation; readonly label: string }[] {
  switch (element.kind) {
    case 'vertex':
    case 'point':
      return [{ relation: 'through', label: 'Площина проходить через точку' }];
    case 'axis':
      return [
        { relation: 'contains', label: 'Містить вісь' },
        { relation: 'parallel', label: 'Паралельна до осі' },
        { relation: 'perpendicular', label: 'Перпендикулярна до осі' },
      ];
    case 'plane':
      return [{ relation: 'face-angle', label: 'Під кутом до першого перерізу' }];
    case 'segment':
    case 'helper':
      return [
        { relation: 'contains', label: 'Містить відрізок' },
        { relation: 'parallel', label: 'Паралельна до нього' },
        { relation: 'perpendicular', label: 'Перпендикулярна до нього' },
      ];
    case 'face':
      return [
        { relation: 'face-parallel', label: 'Паралельна грані' },
        { relation: 'face-perpendicular', label: 'Перпендикулярна до грані' },
        { relation: 'face-angle', label: 'Під кутом до грані' },
        { relation: 'trace-angle', label: 'Слід у грані під кутом до ребра' },
      ];
    case 'reference':
      return [
        { relation: 'face-parallel', label: 'Паралельна площині' },
        { relation: 'face-perpendicular', label: 'Перпендикулярна до площини' },
        { relation: 'face-angle', label: 'Під кутом до площини' },
      ];
  }
}

/** A condition's angle as the page shows it: as typed, or the angle given. */
export const conditionAngleText = (state: Pick<BuilderState, 'angleDrafts'>, condition: Condition): string =>
  state.angleDrafts[condition.id] ?? (condition.angleDeg === undefined ? '' : formatDecimal(condition.angleDeg));

export function conditionTitle(state: Elements & Partial<Pick<BuilderState, 'angleDrafts'>>, condition: Condition): string {
  const { element } = condition;
  const name = shortName(state, element);
  const angle = conditionAngleText({ angleDrafts: state.angleDrafts ?? {} }, condition).trim() || '…';
  switch (condition.relation) {
    case 'through':
      if (element.kind === 'point') {
        const point = namedPoint(state, element.id);
        return point === undefined ? 'Через точку' : `Через точку ${point.name}: ${point.detail}`;
      }
      return `Через вершину ${name}`;
    case 'contains': {
      if (element.kind === 'helper') {
        const helper = findHelper(state, element.id);
        return `Містить ${helper === undefined ? 'відрізок' : HELPER_ACCUSATIVE[helper.kind]} ${name}`;
      }
      if (element.kind === 'reference') return `Містить площину ${name}`;
      if (element.kind === 'axis') return `Містить вісь ${name}`;
      const kind = element.kind === 'segment' ? segmentKindOf(state.solid, element.ends) : 'edge';
      const noun =
        kind === 'edge'
          ? 'ребро'
          : kind === 'face-diagonal'
            ? element.kind === 'segment' && diagonalPlace(state.solid, element.ends) === 'base'
              ? 'діагональ основи'
              : 'діагональ грані'
            : `діагональ ${WORDS[state.solid.kind].genitive}`;
      return `Містить ${noun} ${name}`;
    }
    case 'parallel':
      return `Паралельна до прямої ${name}`;
    case 'perpendicular':
      return `Перпендикулярна до прямої ${name}`;
    case 'face-parallel':
      return element.kind === 'reference' ? `Паралельна площині ${name}` : `Паралельна грані ${name}`;
    case 'face-perpendicular':
      return element.kind === 'reference' ? `Перпендикулярна до площини ${name}` : `Перпендикулярна до грані ${name}`;
    case 'face-angle':
      return element.kind === 'plane'
        ? `Під кутом ${angle}° до ${name}`
        : `Під кутом ${angle}° до ${element.kind === 'reference' ? 'площини' : 'грані'} ${name}`;
    case 'trace-angle':
      return `Слід у грані ${name} під кутом ${angle}° до ребра ${condition.edge === undefined ? '…' : segmentName(condition.edge)}`;
  }
}

// ---- The engine's codes in words ---------------------------------------------------------------------------------------------

/** Why a condition is not given or names what the solid no longer has. */
export function diagnosticText(state: Elements, problem: ConstructionDiagnostic): string {
  switch (problem.code) {
    case 'vertex-missing':
      return `Вершини ${vertexName(problem.vertex)} у цьому тілі немає; змініть або видаліть умову.`;
    case 'segment-missing':
      return `Відрізка ${segmentName(problem.ends)} у цьому тілі немає; змініть або видаліть умову.`;
    case 'face-missing':
      return `Грані ${problem.face} у цьому тілі немає; змініть або видаліть умову.`;
    case 'point-edge-missing':
      return `Точка ${findPoint(state, problem.point)?.name ?? '?'} лежить на ребрі ${segmentName(problem.edge)}, якого в цьому тілі немає; змініть точку чи умову.`;
    case 'helper-point-missing':
    case 'helper-missing': {
      const helper = findHelper(state, problem.helper);
      const title = helper === undefined ? '' : helperTitle(state, helper);
      return problem.code === 'helper-missing'
        ? `Побудову «${title}» не знайдено; видаліть умову.`
        : `Точку побудови «${title}» не знайдено; видаліть умову.`;
    }
    case 'reference-missing':
      return 'Такої опорної площини в цього тіла немає.';
    case 'axis-missing':
      return 'Осі в цього тіла немає.';
    case 'plane-missing':
      return 'Першого перерізу тут немає.';
    case 'point-gone':
      return 'Цієї точки вже немає.';
    case 'point-undefined':
      return `Точка ${namedPoint(state, problem.point)?.name ?? '?'}: ${problem.ratio === undefined ? 'її не задано.' : RATIO_TEXTS[problem.ratio]}`;
    case 'first-plane-undefined':
      return 'Перший переріз ще не визначено; спершу задайте його.';
    case 'angle-missing':
      return 'Введіть кут числом, наприклад 45.';
    case 'angle-range':
      return problem.relation === 'trace-angle' ? 'Кут сліду до ребра — від 0° до 180°.' : 'Кут між площинами — від 0° до 90°.';
    case 'segment-gone':
      return 'Цього відрізка вже немає.';
    case 'segment-degenerate':
      return 'Відрізок вироджений: його кінці збігаються.';
    case 'trace-edge':
      return `Оберіть ребро грані ${faceTitle(state.solid, problem.face)}, від якого відкладається кут.`;
    case 'not-applicable':
      return 'Ця умова не застосовна до вибраного елемента.';
  }
}

/** Why a helper cannot be made. */
export function helperProblemText(state: Elements, problem: HelperProblem): string {
  switch (problem.code) {
    case 'one-base':
      return 'У конуса одна основа.';
    case 'rim-angle':
      return 'Кут φ точки кола — від 0° до 360°, від осі x до осі y.';
    case 'generator-point':
      return problem.cone
        ? 'Оберіть точку кола основи: твірна SA іде від неї до вершини S.'
        : 'Оберіть точку кола однієї з основ: твірна AA₁ іде через неї паралельно осі OO₁.';
    case 'diameter-through':
      return 'Діаметр основи будують через точку її кола.';
    case 'diameter-point':
      return 'Оберіть точку кола однієї з основ.';
    case 'round-only':
      return 'Ця побудова є лише в циліндра й конуса.';
    case 'no-faces':
      return 'Тут немає граней і вершин.';
    case 'no-apex':
      return 'У цього тіла немає вершини піраміди.';
    case 'triangle-face':
      return 'Оберіть трикутну грань.';
    case 'triangle-side':
      return `Оберіть сторону трикутника ${faceTitle(state.solid, problem.face)}.`;
    case 'triangle-vertex':
      return `Оберіть вершину трикутника ${faceTitle(state.solid, problem.face)}.`;
    case 'chord-points':
      return 'Оберіть обидва кінці відрізка серед наявних точок.';
    case 'chord-coincident': {
      const points = namedPoints(state);
      const [p, q] = problem.ends.map((end) => chordEndName(end, points));
      return p === q
        ? `Кінці відрізка збігаються: це та сама точка ${p}.`
        : `Точки ${p} і ${q} збігаються: відрізка між ними немає.`;
    }
  }
}

/** Why the solid has no such helper, in words; undefined where it has. */
export const helperProblem = (state: Elements, draft: HelperDraft): string | undefined => {
  const problem = engineHelperProblem(state.solid, draft, engineNamedPoints(state));
  return problem === undefined ? undefined : helperProblemText(state, problem);
};

const NUMBER_TEXTS: Readonly<Record<Exclude<NumberProblem['code'], 'range'>, string>> = {
  'locked-position': 'Положення визначають точки, через які проходить площина.',
  'locked-alternatives': 'Нахил визначено умовами; інший варіант — серед положень вище.',
  'locked-orientation': 'Нахил визначено умовами; змінити його можна, змінивши чи видаливши умову.',
  'conditions-first': 'Спершу виправте умови.',
  incompatible: 'Таке значення несумісне з умовами.',
  'direction-reversed': 'У цьому напрямі площина з такими умовами не піднімається; спробуйте протилежний.',
};

const numberProblemText = (problem: NumberProblem) =>
  problem.code === 'range' ? `Допустимі значення — від ${problem.min} до ${problem.max}.` : NUMBER_TEXTS[problem.code];

/** Why a number cannot be changed now, while the conditions fix it; undefined where it can. */
export function lockOf(state: ConstructionState, key: NumberKey): string | undefined {
  const lock = engineLockOf(state, key);
  return lock === undefined ? undefined : numberProblemText(lock);
}

export function linkedProblemText(state: Elements, problem: LinkedProblem): string {
  switch (problem.code) {
    case 'linked-unsolved':
      return 'Умови одного з перерізів не виконуються разом; виправте їх.';
    case 'linked-generator': {
      const helper = findHelper(state, problem.generator);
      const shape = helper === undefined ? undefined : helperShape(state, helper);
      return `Обидва перерізи мають містити твірну ${shape === undefined ? 'AA₁' : shape.names.join('')}.`;
    }
    case 'linked-coincident':
      return 'Перерізи збігаються: кут між ними 0°. Змініть точку чи кут другого перерізу.';
    case 'linked-tangent':
      return 'Площина лише дотикається до циліндра вздовж твірної, тож не розтинає його. Оберіть іншу точку чи кут.';
    case 'linked-no-closing':
      return 'Сліди перерізів сходяться в одній точці кола: замикальної площини немає.';
  }
}

// ---- Numbers and their fields ------------------------------------------------------------------------------------------------

const POSITION_FIELDS: Readonly<Record<ReturnType<typeof positionModeOf>, { readonly label: string; readonly suffix: string }>> =
  {
    extent: { label: 'Положення', suffix: '%' },
    base: { label: 'Від нижньої основи', suffix: '% h' },
    axis: { label: 'Зміщення від осі', suffix: '% r' },
    'axis-point': { label: 'Точка на осі від нижньої основи', suffix: '% h' },
  };

// A cone has one base; its axis is SO, whose points are counted from O as well.
const CONE_FIELDS: Readonly<Partial<Record<ReturnType<typeof positionModeOf>, string>>> = {
  base: 'Від основи',
  'axis-point': 'Точка на осі від основи',
};

export const positionField = (solid: BuilderSolid, pose: Pose = initialPose(solid)) => {
  const mode = positionModeOf(solid, pose);
  return (solid.cone === undefined ? undefined : CONE_FIELDS[mode]) ?? POSITION_FIELDS[mode].label;
};
export const positionSuffix = (solid: BuilderSolid, pose: Pose = initialPose(solid)) =>
  POSITION_FIELDS[positionModeOf(solid, pose)].suffix;
export const directionField = (solid: BuilderSolid, pose: Pose = initialPose(solid)) =>
  offsetDirection(solid, pose) ? 'Напрям зміщення' : 'Напрям нахилу';

/** A number as its field shows it: the solver's roundoff below 1e-9 dropped, −0 as 0. */
const shownText = (value: number) => formatDecimal(Math.round(value * 1e9) / 1e9 + 0);

/** The texts the numbers show: as typed where a draft is kept, else the plane's own values. */
export function numberTexts(state: BuilderState, direction = 0): Record<NumberKey, string> {
  const numbers = numbersOf(state.solid, state.pose, direction);
  return {
    inclination: state.drafts.inclination ?? shownText(numbers.inclination),
    direction: state.drafts.direction ?? shownText(shownDirection(state.solid, state.pose, numbers.direction)),
    position: state.drafts.position ?? shownText(shownPosition(state.solid, state.pose, numbers.position)),
    second:
      state.drafts.second ?? (state.second === undefined ? '' : shownText(shownPosition(state.solid, state.pose, state.second))),
  };
}

/**
 * A number typed: the plane changed to the one with that value nearest to the current one, among those the conditions allow; a
 * text that is not a valid value, or a value no such plane has, is kept with its error, and the plane stays as it was.
 */
export function editNumber(state: BuilderState, key: NumberKey, text: string): BuilderState {
  const drafted = { ...state, drafts: { ...state.drafts, [key]: text }, errors: { ...state.errors, [key]: undefined } };
  const refuse = (message: string) => ({ ...drafted, errors: { ...drafted.errors, [key]: message } });
  const typed = parseDecimal(text);
  if (typed === undefined) return refuse('Введіть число.');
  const result = setNumber(drafted, key, typed);
  return 'problem' in result ? refuse(numberProblemText(result.problem)) : result.state;
}

// ---- Status ------------------------------------------------------------------------------------------------------------------

/** The builder's state of the plane, said in words, with whether the plane gives a section to build. */
export interface BuilderStatus {
  readonly kind: 'free' | 'unique' | 'alternatives' | 'inconsistent' | 'input' | 'face' | 'no-cut';
  readonly text: string;
  readonly valid: boolean;
}

export function statusOf(state: BuilderState, resolution: Resolution = resolve(state)): BuilderStatus {
  const words = WORDS[state.solid.kind];
  const status = engineStatusOf(state, resolution);
  switch (status.kind) {
    case 'input':
      return { kind: 'input', text: `Умову не задано: ${diagnosticText(state, status.problem)}`, valid: false };
    case 'inconsistent': {
      const titles = status.conflict.map((id) => {
        const condition = state.conditions.find((entry) => entry.id === id);
        return condition === undefined ? '' : `«${conditionTitle(state, condition)}»`;
      });
      return {
        kind: 'inconsistent',
        text: `Умови несумісні: ${titles.join(', ')} не виконуються разом. Змініть або видаліть одну з них; площину залишено останньою допустимою.`,
        valid: false,
      };
    }
    case 'face':
      return {
        kind: 'face',
        text:
          state.solid.cone !== undefined
            ? 'Площина збігається з площиною основи, тож перерізу немає. Зсуньте її або змініть умови.'
            : state.solid.cylinder !== undefined
              ? `Площина збігається з площиною ${status.face === 'lower' ? 'нижньої' : 'верхньої'} основи, тож перерізу немає. Зсуньте її або змініть умови.`
              : `Площина збігається з гранню ${faceTitle(state.solid, status.face)}, тож перерізу немає. Змініть умови.`,
        valid: false,
      };
    case 'no-cut':
      return {
        kind: 'no-cut',
        text:
          status.contact === 'touching' && state.solid.cone !== undefined
            ? 'Площина лише дотикається до конуса — у вершині чи вздовж твірної — й не розтинає його. Зсуньте чи поверніть її або змініть умови.'
            : status.contact === 'touching'
              ? `Площина лише дотикається до ${words.genitive} й не розтинає ${words.pronoun}. Змініть умови.`
              : `Площина не перетинає ${words.accusative}. Змініть умови.`,
        valid: false,
      };
    case 'alternatives':
      return {
        kind: 'alternatives',
        text:
          `Умови задають ${status.count} різні площини${status.anchored ? '' : ' (кожну ще можна зсувати)'}; оберіть положення.` +
          (status.cutting < status.count ? ` Не кожна з них розтинає ${words.accusative}.` : ''),
        valid: true,
      };
    case 'unique':
      return { kind: 'unique', text: 'Площину визначено однозначно.', valid: true };
    case 'free': {
      if (status.rotation === 'none') {
        return {
          kind: 'free',
          text: `Нахил визначено; лишається зсув уздовж нормалі — маркером або полем «${positionField(state.solid, state.pose)}».`,
          valid: true,
        };
      }
      const points = namedPoints(state);
      const at = [...new Set(status.anchors.map((ref) => endName(ref, points)))].join('');
      const rotation =
        status.rotation === 'any'
          ? 'будь-яке обертання'
          : status.rotation === 'about-point'
            ? `обертання навколо точки ${at}`
            : status.rotation === 'keep-angle'
              ? 'обертання зі збереженням кута до грані'
              : status.rotation === 'about-line'
                ? `обертання навколо прямої ${at}`
                : status.rotation === 'about-line-through'
                  ? `обертання навколо прямої через ${at}`
                  : 'обертання навколо одного напряму';
      return {
        kind: 'free',
        text: `Площина допустима, але ще не визначена: лишається ${rotation}${status.translate ? ' і зсув' : ''}. Перетягуйте маркери або задайте числа.`,
        valid: true,
      };
    }
  }
}

/** "Не розтинає куб", "не розтинає піраміду": a plane among alternatives that gives no section. */
export const noCutLabel = (solid: BuilderSolid) => `не розтинає ${WORDS[solid.kind].accusative}`;

// ---- Changes -----------------------------------------------------------------------------------------------------------------

export const startBuilder = (state: BuilderState): BuilderState =>
  state.active
    ? state
    : {
        ...initialBuilder(state.solid),
        active: true,
        points: state.points,
        diagonals: state.diagonals,
        helpers: state.helpers,
        nextId: state.nextId,
      };

export const removeSection = (state: BuilderState): BuilderState => ({ ...initialBuilder(state.solid), nextId: state.nextId });

/**
 * The solid changed, its proportions or its apex: the engine finds every element again by its id and solves every condition
 * again on it; an element chosen that the new solid lacks is let go.
 */
export function withSolid(state: BuilderState, solid: BuilderSolid): BuilderState {
  if (state.solid === solid) return state;
  const moved = onSolid(state, solid, state.active);
  const selected =
    state.selected !== undefined && elementProblem({ ...state, solid }, state.selected) !== undefined
      ? undefined
      : state.selected;
  return clean({ ...moved, selected });
}

export const selectElement = (state: BuilderState, element: BuilderElement | undefined): BuilderState => ({
  ...state,
  selected: element,
  notice: undefined,
});

export function addCondition(state: BuilderState, relation: Relation, element: BuilderElement): BuilderState {
  if (state.conditions.some((condition) => condition.relation === relation && sameElement(condition.element, element))) {
    return { ...state, notice: 'Таку умову вже додано.' };
  }
  const condition: Condition = {
    id: `c${state.nextId}`,
    relation,
    element,
    ...(relation === 'face-angle' ? { angleDeg: 45 } : {}),
    ...(relation === 'trace-angle' && element.kind === 'face'
      ? { angleDeg: 0, edge: firstEdgeOf(state.solid, element.face) }
      : {}),
  };
  return settled({ ...state, conditions: [...state.conditions, condition], nextId: state.nextId + 1, notice: undefined });
}

export const removeCondition = (state: BuilderState, id: string): BuilderState =>
  settled({ ...state, conditions: state.conditions.filter((condition) => condition.id !== id), notice: undefined });

/** The edge a trace's angle is measured from, changed in place. */
export const editConditionEdge = (state: BuilderState, id: string, edge: readonly [BoxVertex, BoxVertex]): BuilderState =>
  settled({
    ...state,
    conditions: state.conditions.map((condition) => (condition.id === id ? { ...condition, edge } : condition)),
  });

/** A condition's angle typed: kept as typed, and given to the condition where it is a number. */
export function editAngle(state: BuilderState, id: string, text: string): BuilderState {
  const value = parseDecimal(text);
  return settled({
    ...state,
    conditions: state.conditions.map((condition) => {
      if (condition.id !== id) return condition;
      const { angleDeg: _angle, ...rest } = condition;
      return value === undefined ? rest : { ...rest, angleDeg: value };
    }),
    angleDrafts: { ...state.angleDrafts, [id]: text },
  });
}

/** A new point of an edge or a segment, named with the first free letter, and selected. */
export function addPoint(state: BuilderState, draft: PointDraft): BuilderState {
  const point: EdgePoint = { ...pointOfDraft(draft), id: `p${state.nextId}`, name: nextPointName(state) };
  return {
    ...state,
    points: [...state.points, point],
    selected: { kind: 'point', id: point.id },
    nextId: state.nextId + 1,
    notice: undefined,
  };
}

/** A point changed in place: every condition through it follows, as it refers to the point, not to where it was. */
export const editPoint = (state: BuilderState, id: string, draft: PointDraft): BuilderState =>
  settled({
    ...state,
    points: state.points.map((point) => {
      if (point.id !== id) return point;
      const { first: _first, second: _second, segment: _segment, reversed: _reversed, ...kept } = point;
      return { ...kept, ...pointOfDraft(draft) };
    }),
    notice: undefined,
  });

/** Every section's conditions: this one's, and the other section's through the same generatrix. */
const allConditions = (state: BuilderState): readonly Condition[] => [
  ...state.conditions,
  ...(state.linked?.conditions ?? []),
  ...(state.otherConditions ?? []),
];

/** A point removed, unless a condition passes through it or a helper is built on it: that one must go first. */
export function removePoint(state: BuilderState, id: string): BuilderState {
  const users = allConditions(state).filter((condition) => condition.element.kind === 'point' && condition.element.id === id);
  const point = findPoint(state, id);
  if (users.length > 0 && point !== undefined) {
    return {
      ...state,
      notice: `Точку ${point.name} використовує умова «${conditionTitle(state, users[0] as Condition)}». Спершу видаліть умову.`,
    };
  }
  const dependent = dependentsOf(state, undefined, [id])[0];
  if (dependent !== undefined && point !== undefined) {
    const other = findHelper(state, dependent.id);
    return {
      ...state,
      notice: `Від точки ${point.name} побудовано «${other === undefined ? dependent.id : helperTitle(state, other)}». Спершу видаліть цю побудову.`,
    };
  }
  const selected = state.selected?.kind === 'point' && state.selected.id === id ? undefined : state.selected;
  return { ...state, points: state.points.filter((entry) => entry.id !== id), selected, notice: undefined };
}

/** A diagonal drawn between two vertices, and selected; an edge is refused, being one already. */
export function addDiagonal(state: BuilderState, ends: readonly [BoxVertex, BoxVertex]): BuilderState {
  const canonical = canonicalSegment(ends);
  if (isEdge(state.solid, canonical)) {
    return { ...state, notice: `${segmentName(canonical)} — ребро ${WORDS[state.solid.kind].genitive}, а не діагональ.` };
  }
  const known = state.diagonals.some(([p, q]) => p === canonical[0] && q === canonical[1]);
  return {
    ...state,
    diagonals: known ? state.diagonals : [...state.diagonals, canonical],
    selected: { kind: 'segment', ends: canonical },
    notice: undefined,
  };
}

/**
 * A helper made and its segment selected, ready for a condition; one the same as an existing one is that one, selected again.
 * Making it adds no condition: through the apex, the centre or anything else, the user says.
 */
export function addHelper(state: BuilderState, draft: HelperDraft): BuilderState {
  const problem = helperProblem(state, draft);
  if (problem !== undefined) return { ...state, notice: problem };
  const same = sameHelper(state, draft);
  if (same !== undefined) {
    return { ...state, selected: { kind: 'helper', id: same.id }, notice: 'Таку побудову вже додано; її вибрано.' };
  }
  const id = `h${state.nextId}`;
  const known = namedPoints(state);
  const nameOf = (pointId: string) => known.find((entry) => entry.id === pointId)?.name ?? '?';
  let helper: Helper;
  if (draft.kind === 'height') helper = { id, kind: 'height', foot: heightFootName(state) };
  else if (draft.kind === 'midline') {
    const first = nextPointName(state);
    helper = { id, kind: 'midline', face: draft.face, side: draft.side, ends: [first, nextPointName(state, [first])] };
  } else if (draft.kind === 'rim') helper = { id, kind: 'rim', name: rimName(state), base: draft.base, azimuth: draft.azimuth };
  else if (draft.kind === 'generator') {
    // A cone's generatrix ends at its apex S; a cylinder's A₁ for A, as school notation pairs a generatrix's ends, and A for A₁
    // when it is made through a point of the upper circle.
    const through = known.find((entry) => entry.id === draft.through);
    const line = through?.at === undefined ? undefined : generatrixThrough(state.solid, through.at);
    const fromUpper = line !== undefined && through?.at !== undefined && line.upper === through.at;
    const name = nameOf(draft.through);
    const paired = fromUpper ? (name.endsWith('₁') ? name.slice(0, -1) : '') : `${name}₁`;
    const end =
      state.solid.cone !== undefined
        ? 'S'
        : paired !== '' && !usedNames(state).has(paired)
          ? paired
          : fromUpper
            ? rimName(state)
            : `${rimName(state)}₁`;
    helper = { id, kind: 'generator', through: draft.through, end };
  } else if (draft.kind === 'chord') helper = { id, kind: 'chord', ends: draft.ends };
  else if (draft.kind === 'diameter') {
    helper = { id, kind: 'diameter', ends: [rimName(state), nameOf(draft.through)], through: draft.through };
  } else helper = { id, kind: draft.kind, face: draft.face, vertex: draft.vertex, foot: nextPointName(state) };
  return {
    ...state,
    helpers: [...state.helpers, helper],
    selected: { kind: 'helper', id },
    nextId: state.nextId + 1,
    notice: undefined,
  };
}

/**
 * The points a segment helper's ends may not be: those built on it and everything drawn from them, which would make the segment
 * defined by itself.
 */
export function chordDependents(state: Pick<BuilderState, 'points' | 'helpers'>, id: string): ReadonlySet<string> {
  const points = new Set<string>();
  const helpers = new Set<string>([id]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const helper of helpers) {
      for (const dependent of dependentsOf(state, helper, [...points])) {
        const set = dependent.kind === 'point' ? points : helpers;
        if (!set.has(dependent.id)) {
          set.add(dependent.id);
          grown = true;
        }
      }
    }
    for (const helperId of helpers) {
      const helper = findHelper(state, helperId);
      for (const pointId of helper === undefined || helperId === id ? [] : helperPointIds(helper)) {
        if (!points.has(pointId)) {
          points.add(pointId);
          grown = true;
        }
      }
    }
  }
  return points;
}

/** A segment's ends changed: its id kept, so that every condition and point built on it follows, as they refer to it. */
export function editChord(state: BuilderState, id: string, ends: readonly [string, string]): BuilderState {
  const helper = findHelper(state, id);
  if (helper?.kind !== 'chord') return state;
  const own = chordDependents(state, id);
  if (ends.some((end) => own.has(end))) {
    return { ...state, notice: 'Кінцем відрізка не може бути точка, побудована на ньому самому.' };
  }
  const problem = helperProblem(state, { kind: 'chord', ends });
  if (problem !== undefined) return { ...state, notice: problem };
  return settled({
    ...state,
    helpers: state.helpers.map((entry) => (entry.id === id ? { ...helper, ends } : entry)),
    selected: { kind: 'helper', id },
    notice: undefined,
  });
}

/** A point of a base circle turned to another angle φ: its name kept, every condition and point built on it following. */
export function editRim(state: BuilderState, id: string, azimuth: number): BuilderState {
  const helper = findHelper(state, id);
  if (helper?.kind !== 'rim') return state;
  const problem = helperProblem(state, { kind: 'rim', base: helper.base, azimuth });
  if (problem !== undefined) return { ...state, notice: problem };
  return settled({
    ...state,
    helpers: state.helpers.map((entry) => (entry.id === id ? { ...helper, azimuth } : entry)),
    notice: undefined,
  });
}

/** A helper removed, unless a condition uses its segment or a point it made, or something is built on it: that one goes first. */
export function removeHelper(state: BuilderState, id: string): BuilderState {
  const helper = findHelper(state, id);
  if (helper === undefined) return state;
  const pointIds = helperPointIds(helper);
  const uses = (element: BuilderElement) =>
    (element.kind === 'helper' && element.id === id) || (element.kind === 'point' && pointIds.includes(element.id));
  const user = allConditions(state).find((condition) => uses(condition.element));
  if (user !== undefined) {
    return {
      ...state,
      notice: `Побудову «${helperTitle(state, helper)}» використовує умова «${conditionTitle(state, user)}». Спершу видаліть умову.`,
    };
  }
  const dependent = dependentsOf(state, id, pointIds)[0];
  if (dependent !== undefined) {
    const other = dependent.kind === 'helper' ? findHelper(state, dependent.id) : undefined;
    const point = dependent.kind === 'point' ? findPoint(state, dependent.id) : undefined;
    return {
      ...state,
      notice: `На побудові «${helperTitle(state, helper)}» побудовано ${other === undefined ? `точку ${point?.name ?? dependent.id}` : `«${helperTitle(state, other)}»`}. Спершу видаліть її.`,
    };
  }
  const selected = state.selected !== undefined && uses(state.selected) ? undefined : state.selected;
  return { ...state, helpers: state.helpers.filter((entry) => entry.id !== id), selected, notice: undefined };
}

export const chooseAlternative = (state: BuilderState, index: number): BuilderState => {
  const next = chooseEngineAlternative(state, index);
  return next === undefined ? state : clean(next);
};

/** The plane turned about one of its free axes from a starting state, by an angle in radians. */
export const rotate = (start: BuilderState, id: 'tilt' | 'turn' | 'axis', angle: number, about?: Vec): BuilderState => {
  const next = rotateEngine(start, id, angle, about);
  if (next === start) return start;
  // The handles' frame turns with the plane by the very rotation, so that it never needs to be found again from the new plane:
  // a projection of the old axis onto a plane turned by 90° or more would vanish or point the other way.
  const handleAxis =
    start.handleAxis === undefined || about === undefined ? start.handleAxis : rotatedAbout(start.handleAxis, about, angle);
  return { ...clean(next), handleAxis };
};

/** A vector turned about a unit axis by an angle in radians, by Rodrigues' formula. */
function rotatedAbout(v: Vec, axis: Vec, angle: number): Vec {
  const size = Math.hypot(...axis);
  const k: Vec = [axis[0] / size, axis[1] / size, axis[2] / size];
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const along = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const across: Vec = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [0, 1, 2].map(
    (i) => (v[i] as number) * cos + (across[i] as number) * sin + (k[i] as number) * along * (1 - cos),
  ) as unknown as Vec;
}

/** The plane moved along its normal from a starting state, by a distance in the construction frame. */
export const translate = (start: BuilderState, distance: number): BuilderState => {
  const next = translateEngine(start, distance);
  return next === start ? start : clean(next);
};

/** The second plane moved along the normal from a starting state, in percent of the extent. */
export const translateSecond = (start: BuilderState, distance: number): BuilderState => {
  const next = translateEngineSecond(start, distance);
  return next === start
    ? start
    : { ...next, drafts: { ...next.drafts, second: undefined }, errors: { ...next.errors, second: undefined } };
};

/** The second plane added at a usable distance from the first. */
export const addSecond = (state: BuilderState): BuilderState => addEngineSecond(state);

export const removeSecond = (state: BuilderState): BuilderState => ({
  ...state,
  second: undefined,
  drafts: { ...state.drafts, second: undefined },
  errors: { ...state.errors, second: undefined },
});

// ---- Two sections through a cylinder's generatrix ----------------------------------------------------------------------------

/** The section being edited: the first, or the second through the same generatrix. */
export function activeView(state: BuilderState): BuilderState {
  if (state.editing !== 1) return state;
  const view = sectionView(state, 1);
  return view === undefined ? state : { ...view, editing: undefined };
}

/**
 * A change made to the section being edited: to the first as it is, the second then solved again; to the second through its
 * view, its conditions and plane written back, the points and helpers made meanwhile shared by both.
 */
export function updateActive(state: BuilderState, change: (view: BuilderState) => BuilderState): BuilderState {
  if (state.editing !== 1 || state.linked === undefined) return updateSection(state, 0, change);
  const next = change(activeView(state));
  if (!next.active) {
    return { ...next, linked: undefined, editing: undefined, planeNormals: undefined, otherConditions: undefined };
  }
  return { ...updateSection(state, 1, () => next), editing: 1 };
}

/** A second section through the first's generatrix AA₁, edited at once; see the engine's `addLinkedSection`. */
export function addLinkedSection(state: BuilderState): BuilderState {
  const next = addEngineLinkedSection(state, `c${state.nextId}`);
  if (next === undefined) {
    return { ...state, notice: 'Спершу задайте перший переріз умовою «Містить відрізок» для твірної AA₁.' };
  }
  return { ...clean(next), editing: 1, nextId: state.nextId + 1, selected: undefined, notice: undefined };
}

export const removeLinkedSection = (state: BuilderState): BuilderState => ({
  ...clean(state),
  linked: undefined,
  editing: undefined,
  selected: undefined,
});

export const editSection = (state: BuilderState, index: 0 | 1): BuilderState =>
  state.linked === undefined ? state : { ...clean(state), editing: index, selected: undefined, notice: undefined };

export const setClosingSection = (state: BuilderState, on: boolean): BuilderState =>
  state.linked === undefined ? state : { ...state, linked: { ...state.linked, third: on } };
