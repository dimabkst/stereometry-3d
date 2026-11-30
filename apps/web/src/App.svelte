<script lang="ts">
import { THREE_MF_MEDIA_TYPE } from '@stereometry-3d/engine';
import {
  type ConstructionKind,
  type ConstructionShape,
  chordEndRef,
  constructionOf,
  constructionSolidOf,
  isConstructionShape,
  resolvedState,
  triangleFaces,
  vertexEnd,
} from '@stereometry-3d/engine/construction';
import { type BoxSegment, type BoxVertex, type ShapeKind } from '@stereometry-3d/schema';
import { untrack } from 'svelte';
import AppHeader from './lib/components/AppHeader.svelte';
import Button from './lib/components/Button.svelte';
import ControlsPanel from './lib/components/ControlsPanel.svelte';
import NumberField from './lib/components/NumberField.svelte';
import PreviewPanel from './lib/components/PreviewPanel.svelte';
import type { Problem } from './lib/components/ProblemPanel.svelte';
import Select from './lib/components/Select.svelte';
import ThemeToggle from './lib/components/ThemeToggle.svelte';
import { formatDecimal } from './lib/decimal.ts';
import { saveFile } from './lib/download.ts';
import { boxShapeOf, segmentKey, segmentOf } from './lib/model/box.ts';
import { buildModel } from './lib/model/buildModel.ts';
import type { ConnectorScale } from './lib/model/connectorScale.ts';
import {
  BALL_STEP_PERCENT,
  type ConstructionField,
  type ConstructionModel,
  type ConstructionPick,
  canonicalSegment,
  type HandleDrag,
} from './lib/model/constructionView.ts';
import { describeModelError, type ModelState, visibleArtifacts } from './lib/model/modelState.ts';
import {
  activeConnector,
  activeSection,
  addSecondCut,
  type ConnectorEdits,
  canResetShapeParameters,
  commitConnectorEdit,
  initialParameterChoices,
  initialParameterTexts,
  magnetAllowancesChanged,
  type ParameterExact,
  type ParameterState,
  PLATE_TWIST_NOTICE,
  partsSeparated,
  plateChosen,
  plateConnectorFallback,
  removeSecondCut,
  resetMagnetAllowances,
  resetShapeParameters,
  resolveModelRequest,
  type SectionRanges,
  sectionKeys,
  switchTiltMode,
} from './lib/model/parameters.ts';
import {
  activeView,
  addCondition,
  addDiagonal,
  addHelper,
  addLinkedSection,
  addPoint,
  addSecond,
  type BuilderState,
  chooseAlternative,
  editAngle,
  editChord,
  editConditionEdge,
  editNumber,
  editPoint,
  editRim,
  editSection,
  elementFromKey,
  initialBuilder,
  pointShare,
  removeCondition,
  removeHelper,
  removeLinkedSection,
  removePoint,
  removeSecond,
  removeSection,
  rotate,
  selectElement,
  setClosingSection,
  startBuilder,
  translate,
  translateSecond,
  updateActive,
  withSolid,
} from './lib/model/planeBuilder.ts';
import {
  type BuilderEvent,
  type BuilderTools,
  builderOverlay,
  builderPanel,
  chordDraftFor,
  chordEndFor,
  editsElement,
  handleAmount,
  helperDraftOf,
  initialTools,
  isTriangleTool,
  sphereDraftFor,
  sphereHelperDraftOf,
  turnAxis,
  withHandleFrame,
} from './lib/model/planeBuilderView.ts';
import { loadPrintSizeText, savePrintSize } from './lib/model/printSize.ts';
import { applyTheme, loadTheme, saveTheme, type Theme } from './lib/model/theme.ts';
import { initialTiltModes, type TiltMode, type TiltSolid } from './lib/model/tilt.ts';
import {
  isAvailableShape,
  type PanelAction,
  printSizeField,
  sectionNumberFields,
  shapeLabel,
  shapeOptions,
  shapePanel,
} from './lib/shapes.ts';

// Parameter edits are coalesced briefly so that typing "1,75" does not rebuild the model for every keystroke.
const EDIT_DEBOUNCE_MS = 150;

let selectedShape = $state<string>('cube');
// The page's theme, as index.html already applied it before the first paint; kept apart from every shape and its reset.
let theme = $state<Theme>(loadTheme());

function toggleTheme() {
  theme = theme === 'light' ? 'dark' : 'light';
  applyTheme(theme);
  saveTheme(theme);
}
// The print size is the only setting remembered between visits.
let parameterTexts = $state({ ...initialParameterTexts(), ...withStoredPrintSize() });
let parameterChoices = $state(initialParameterChoices());
// Replaced as a whole, never mutated: the exact values behind converted texts and each solid's tilt input mode.
let parameterExact = $state.raw<ParameterExact>({});
let tiltModes = $state.raw(initialTiltModes());
let connectorEdits = $state.raw<ConnectorEdits>({});
let attempt = $state(0);
// Raw state: the artifacts hold large typed arrays that must not be wrapped in deep reactive proxies.
let model = $state.raw<ModelState>({ status: 'generating', stale: undefined });
let controls = $state<ControlsPanel>();
// Why the page replaced a connector, such as on turning a section plate on; cleared once it no longer applies.
let plateNotice = $state<string | undefined>();
// The control hovered or focused in the panel, whose effect the preview shows stronger.
let activeField = $state<string>();
/**
 * The pilot's construction as the page has it, apart from the parameters: the field open, whose elements a tap on the model
 * chooses; a first vertex picked; why the last tap chose nothing.
 */
let construction = $state.raw<{
  readonly field: ConstructionField | undefined;
  readonly pending: BoxVertex | undefined;
  readonly notice: string | undefined;
}>({ field: undefined, pending: undefined, notice: undefined });
// Each builder solid's section builder, and the tools of the one shown, apart from the parameters, which follow it; the builder
// as a handle's drag began. Each starts on its solid's default proportions, replaced by the actual solid as soon as it is known.
// The ball has no builder: its section is set by its offset from the centre alone, see `ballPlaneSection`.
const builderOf = (shape: ConstructionShape) => initialBuilder(constructionSolidOf(shape));
let builders = $state.raw<Readonly<Record<ConstructionKind, BuilderState>>>({
  cube: builderOf({ kind: 'cube' }),
  pyramid: builderOf({ kind: 'pyramid', baseType: 'regular', baseSides: 3, heightRatio: 1, apexXRatio: 0, apexYRatio: 0 }),
  tetrahedron: builderOf({ kind: 'tetrahedron' }),
  cuboid: builderOf({ kind: 'cuboid', widthRatio: 1.5, heightRatio: 2 }),
  parallelepiped: builderOf({
    kind: 'parallelepiped',
    baseSideRatio: 1,
    heightRatio: 1,
    baseAngleDeg: 60,
    offsetXRatio: 0,
    offsetYRatio: 0,
  }),
  prism: builderOf({ kind: 'prism', baseType: 'regular', baseSides: 3, heightRatio: 2, offsetXRatio: 0, offsetYRatio: 0 }),
  cylinder: builderOf({ kind: 'cylinder', heightRatio: 2, offsetRatio: 0 }),
  cone: builderOf({ kind: 'cone', heightRatio: 2, offsetRatio: 0 }),
});
let builderTools = $state.raw<BuilderTools>(initialTools());
let dragStart: BuilderState | undefined;
// Whether a builder's handle is held: its plane follows at once, the printable model only once it is let go.
let handleDragging = $state(false);

const selectedKind = $derived(isAvailableShape(selectedShape) ? selectedShape : undefined);
const selectedShapeName = $derived(shapeLabel(selectedShape));
const parameterState = $derived<ParameterState>({
  texts: parameterTexts,
  choices: parameterChoices,
  exact: parameterExact,
  tiltModes,
  connectorEdits,
});
/**
 * The solid whose sections the builder makes, if the one shown is such: every box solid, a cube, a parallelepiped, a prism or a
 * pyramid of any base, the tetrahedron among them, a cylinder and a cone; by its kind alone, so that a value being typed does not
 * switch the panel.
 */
const builderKind = $derived<ConstructionKind | undefined>(
  selectedKind !== undefined && isConstructionShape({ kind: selectedKind }) ? (selectedKind as ConstructionKind) : undefined,
);
const builder = $derived(builderKind === undefined ? undefined : builders[builderKind]);
// The construction the request carries, the builder's own data: the engine resolves it for the request and the download alike.
const builderConstruction = $derived(builder?.active === true ? constructionOf(builder) : undefined);
// The last valid scale of each solid with connectors, so that its settings stay in millimetres while the print size or
// the solid is being corrected.
let lastConnectorScales = $state.raw<Partial<Record<ShapeKind, ConnectorScale>>>({});
const lastConnectorScale = $derived(selectedKind === undefined ? undefined : lastConnectorScales[selectedKind]);
const request = $derived(
  selectedKind === undefined
    ? undefined
    : resolveModelRequest(selectedKind, parameterTexts, parameterChoices, {
        exact: parameterExact,
        tiltModes,
        connectorScale: lastConnectorScale,
        connectorEdits,
        ...(isConstructionShape({ kind: selectedKind }) ? { builder: { construction: builderConstruction } } : {}),
      }),
);
// The choices as the request made them: a builder's section's type and planes among them, which the panel's fields follow.
const requestChoices = $derived(request?.choices ?? parameterChoices);
// The scale of the connector's fields, with the span of the section the request resolved.
const connectorScale = $derived(request?.connectorScale ?? lastConnectorScale);
$effect.pre(() => {
  if (selectedKind === undefined) return;
  // Only a different scale is stored: the request reads it, so storing an equal copy would recompute it in a loop.
  const last = untrack(() => lastConnectorScales[selectedKind]);
  const current = request?.connectorScale;
  if (
    current !== undefined &&
    (current.longestDimensionMm !== last?.longestDimensionMm ||
      current.radiusMm !== last?.radiusMm ||
      current.heightMm !== last?.heightMm ||
      current.spanMm !== last?.spanMm)
  ) {
    lastConnectorScales = { ...untrack(() => lastConnectorScales), [selectedKind]: current };
  }
});
// The last feasible ranges of the chosen cut and connector, so that their sliders keep their ranges while one of their
// fields is being typed; ranges of another cut, connector or count are never shown.
let lastSectionRanges = $state.raw<{ readonly context: string; readonly ranges: SectionRanges } | undefined>();
const connectorContext = $derived(
  selectedKind === undefined
    ? ''
    : [
        selectedKind,
        activeSection(selectedKind, requestChoices) ?? 'none',
        activeConnector(selectedKind, requestChoices) ?? 'none',
        parameterChoices[sectionKeys[selectedKind]?.round.count ?? 'cylinderRoundCount'],
        parameterChoices[sectionKeys[selectedKind]?.round.profile ?? 'cylinderRoundProfile'],
        parameterChoices[sectionKeys[selectedKind]?.dovetailEntrance ?? 'cylinderDovetailEntrance'],
        plateChosen(selectedKind, requestChoices) ? 'plate' : 'no-plate',
      ].join(':'),
);
$effect.pre(() => {
  const ranges = request?.sectionRanges;
  if (ranges === undefined) return;
  // Merged, not replaced; the request reads no ranges, so this cannot loop.
  const previous = untrack(() => lastSectionRanges);
  const kept = previous?.context === connectorContext ? previous.ranges : undefined;
  lastSectionRanges = { context: connectorContext, ranges: { ...kept, ...ranges } };
});
// A plane beyond its limit has no connector ranges of its own, so the last ones stay until it is corrected.
const sectionRanges = $derived.by(() => {
  const last = lastSectionRanges?.context === connectorContext ? lastSectionRanges.ranges : undefined;
  return { ...last, ...request?.sectionRanges };
});
// Texts that denote the same specification ("1,5" and "1.50") share a key and do not trigger a rebuild.
const requestKey = $derived(request?.key);
// The builder's solid as its valid values make it now; while they are not valid, the builder keeps the last one.
const builderShape = $derived.by((): ConstructionShape | undefined => {
  if (builderKind === undefined) return undefined;
  if (builderKind === 'cube') return { kind: 'cube' };
  const values = request?.values ?? {};
  if (builderKind === 'cylinder' || builderKind === 'cone') {
    const prefix = builderKind === 'cylinder' ? 'cylinder' : 'cone';
    const heightRatio = values[`${prefix}HeightRatio`];
    const offsetRatio = values[`${prefix}OffsetRatio`];
    return heightRatio === undefined || offsetRatio === undefined ? undefined : { kind: builderKind, heightRatio, offsetRatio };
  }
  const shape = boxShapeOf(builderKind, values, parameterChoices);
  return shape !== undefined && shape.kind === builderKind ? (shape as ConstructionShape) : undefined;
});
$effect.pre(() => {
  const kind = builderKind;
  const shape = builderShape;
  if (kind === undefined || shape === undefined) return;
  const solid = constructionSolidOf(shape);
  const all = untrack(() => builders);
  if (all[kind].solid !== solid) builders = { ...all, [kind]: updateActive(all[kind], (state) => withSolid(state, solid)) };
});
/** A change to the section being edited: the only one, or one of a cylinder's two through a generatrix. */
function updateBuilder(change: (state: BuilderState) => BuilderState) {
  if (builderKind === undefined) return;
  builders = { ...builders, [builderKind]: updateActive(builders[builderKind], change) };
}
/** A change to the builder as a whole: a cylinder's second section through a generatrix added, removed or chosen. */
function updateWholeBuilder(change: (state: BuilderState) => BuilderState) {
  if (builderKind === undefined) return;
  builders = { ...builders, [builderKind]: change(builders[builderKind]) };
}
// The construction as the engine resolves it on the solid at the export's scale: its section and their outlines, for the preview.
const builderScale = $derived({ longestDimensionMm: request?.values.printSizeMm ?? 80 });
const builderResult = $derived(
  builder?.active === true && builderShape !== undefined && builder.solid === constructionSolidOf(builderShape)
    ? resolvedState(builderShape, builder, builderScale)
    : undefined,
);
// Whether the builder gives a section now: planes that cut the solid as one of its own sections.
const builderGives = $derived(builderResult?.section !== undefined);
// A horizontal plane has no direction of its own: its field shows 0°.
const builderDirection = 0;
const builderLimit = $derived(
  builder === undefined || !builder.active ? undefined : (request?.sectionLimit ?? request?.connectorStatus?.unavailable),
);
// The ball's planes are edited on the model while its section is there and its editing is open, as a builder's are.
const ballEditing = $derived(
  selectedKind === 'ball' && parameterChoices.ballSection === 'horizontal' && construction.field === 'ball',
);
const builderPanelView = $derived(
  builder === undefined
    ? undefined
    : builderPanel(activeView(builder), builderTools, {
        picking: construction.field === 'builder',
        limit: builderLimit,
        direction: builderDirection,
        whole: builder,
      }),
);
const panel = $derived(
  selectedKind === undefined
    ? { type: 'fixed' as const, note: '' }
    : shapePanel(selectedKind, requestChoices, {
        tiltModes,
        values: request?.values,
        connectorScale,
        sectionRanges,
        connectorStatus: request?.connectorStatus,
        connectorNotice: plateNotice,
        magnetAllowancesChanged: selectedKind !== undefined && magnetAllowancesChanged(selectedKind, parameterTexts),
        plateClipped: request?.plateClipped,
        cutHorizontal: request?.cutHorizontal,
        ballEditing,
        planeBuilder: builderPanelView,
      }),
);
const invalidFields = $derived(
  [printSizeField, ...(panel.type === 'fixed' ? [] : panel.sections.flatMap(sectionNumberFields))]
    .filter((field) => request?.errors[field.key] !== undefined)
    .map(({ key, label }) => ({ key, label })),
);
/**
 * Every current problem, said once beside the preview whatever the sidebar shows: the fields refused, a section the builder does
 * not give or cannot print, a connector that does not fit, a model that failed; each with the way to its controls. None of them
 * stops the editing: only the export waits for valid data.
 */
const problems = $derived.by((): Problem[] => {
  const list: Problem[] = [];
  const errors = request?.errors ?? {};
  for (const field of invalidFields) {
    list.push({
      key: `field-${field.key}`,
      title: field.label,
      text: errors[field.key] ?? '',
      action: { label: 'Показати поле', run: () => controls?.focusField(field.key) },
    });
  }
  const section = selectedKind === undefined ? undefined : `${selectedKind}-section`;
  const toBuilder =
    builderKind === undefined || section === undefined
      ? undefined
      : { label: 'Показати переріз', run: () => controls?.revealField(section, `${builderKind}-plane-builder`) };
  if (builder?.active === true && builderResult !== undefined && !builderGives && builderPanelView !== undefined) {
    list.push({ key: 'section-missing', title: 'Переріз не визначено', text: builderPanelView.status.text, action: toBuilder });
  }
  if (request?.sectionLimit !== undefined) {
    list.push({ key: 'section-limit', title: 'Переріз не придатний до друку', text: request.sectionLimit, action: toBuilder });
  }
  const unavailable = request?.connectorStatus?.unavailable;
  const keys = selectedKind === undefined ? undefined : sectionKeys[selectedKind];
  if (unavailable !== undefined && keys !== undefined && selectedKind !== undefined) {
    const group = `${selectedKind}-connector`;
    list.push({
      key: 'connector',
      title: 'Кріплення не вміщується',
      text: unavailable,
      action: { label: 'Показати кріплення', run: () => controls?.revealField(group, keys.connector) },
    });
  }
  if (model.status === 'error') {
    list.push({
      key: 'model-error',
      title: 'Не вдалося створити модель',
      text: model.message,
      action: { label: 'Спробувати ще раз', run: () => (attempt += 1) },
    });
  }
  return list;
});
/** What the problems mean for the preview and the export. */
const consequence = $derived(
  problems.length === 0
    ? undefined
    : model.status === 'invalid'
      ? 'Перегляд не оновлено: показано останню правильну модель. Завантаження вимкнено, доки параметри не стануть правильними.'
      : request?.connectorStatus?.unavailable !== undefined
        ? 'Показано переріз без кріплення; завантаження вимкнено.'
        : model.status === 'error'
          ? 'Завантаження вимкнено.'
          : undefined,
);
// With the choices as the request made them: a builder's section, which the reset removes too, counts as a change.
const canReset = $derived(
  selectedKind !== undefined && canResetShapeParameters(selectedKind, { ...parameterState, choices: requestChoices }),
);
// The download exports the parts of the chosen section, or the whole solid.
const sectioned = $derived(selectedKind !== undefined && activeSection(selectedKind, requestChoices) !== undefined);
const separated = $derived(selectedKind !== undefined && partsSeparated(selectedKind, parameterChoices));
// While no section is chosen, the cut still on screen keeps its placement, apart or together as it was shown, until the whole
// solid or the next section replaces it: removing a section from a builder's view, together, never shows it apart on the way.
let shownApart = $state(false);
$effect.pre(() => {
  if (sectioned) shownApart = separated && constructionForPreview === undefined;
});
const previewSeparated = $derived(sectioned ? separated : shownApart);
// The model shown for a connector that does not fit is the plain cut, which nobody asked to print; nor is the plain solid shown
// for the pilot's construction while it gives no section.
const canDownload = $derived(
  model.status === 'ready' &&
    request?.connectorStatus?.unavailable === undefined &&
    !(builder?.active === true && (!builderGives || request?.sectionLimit !== undefined)),
);
const pinsFile = $derived(model.status === 'ready' && model.key === requestKey ? model.artifacts.pinsFile : undefined);
const trialFile = $derived(model.status === 'ready' && model.key === requestKey ? model.artifacts.trialFile : undefined);

// The construction's view is the builder's or the ball's: without its section, it ends.
$effect.pre(() => {
  const field = untrack(() => construction.field);
  const open =
    field === 'ball' ? selectedKind === 'ball' && parameterChoices.ballSection === 'horizontal' : builder?.active === true;
  if (field !== undefined && !open) {
    construction = { field: undefined, pending: undefined, notice: undefined };
  }
});
// Parts set apart explicitly end the construction: its picking works on the assembled solid.
let wasSeparated = untrack(() => separated);
$effect.pre(() => {
  const now = separated;
  if (now && !wasSeparated && untrack(() => construction.field) !== undefined) {
    construction = { ...untrack(() => construction), field: undefined, pending: undefined };
  }
  wasSeparated = now;
});
/** A ball's height handle being dragged: which plane, and its offset as the drag began. */
let ballDrag = $state.raw<{ readonly index: 0 | 1; readonly start: number } | undefined>();
const BALL_OFFSET_KEYS = ['ballSectionOffsetPercent', 'ballSectionSecondOffsetPercent'] as const;
const constructionForPreview = $derived(
  // The construction view follows the editing alone: never an error, a missing section or a model still being made.
  builder?.active === true && construction.field === 'builder' ? builderView(builder) : ballEditing ? ballView() : undefined,
);

/**
 * The construction view of the ball's planes: the assembled ball faint, its outline as construction lines, each plane's square,
 * its section from the engine and its height handle, at the offsets the fields hold now, so that a handle, the field, its slider
 * and the drawing move together; the model follows once the handle is let go. Nothing to pick: the ball has no elements.
 */
function ballView() {
  const values = request?.values ?? {};
  const first = values.ballSectionOffsetPercent;
  const second = parameterChoices.ballSecondCut ? values.ballSectionSecondOffsetPercent : undefined;
  const offsets = first === undefined ? [] : second === undefined ? [first] : [first, second];
  return {
    field: 'ball' as const,
    pending: undefined,
    draft: {
      model: { shape: { kind: 'ball' as const }, scale: { longestDimensionMm: values.printSizeMm ?? 80 } },
      ball: { offsets },
    },
    vertexTargets: [],
    edgeTargets: [],
    faceTargets: [],
    ondrag: dragBallHandle,
  };
}

/**
 * A ball's height handle dragged: its plane's offset field, the slider's and the number's own, follows by the handle's steps of
 * one percent of r from where the drag began, within the range the engine allows there; the other plane keeps its offset.
 */
function dragBallHandle(drag: HandleDrag) {
  const index = drag.id === 'move' ? 0 : drag.id === 'move-second' ? 1 : undefined;
  if (index === undefined) return;
  const key = BALL_OFFSET_KEYS[index];
  if (drag.phase === 'start') {
    const start = request?.values[key];
    ballDrag = start === undefined ? undefined : { index, start };
    return;
  }
  if (drag.phase === 'end') {
    ballDrag = undefined;
    return;
  }
  if (drag.phase !== 'move' || ballDrag === undefined || ballDrag.index !== index) return;
  const range = sectionRanges[key];
  const wanted = ballDrag.start + drag.steps * BALL_STEP_PERCENT;
  const within = range === undefined || range === null ? wanted : Math.min(range.max, Math.max(range.min, wanted));
  const text = formatDecimal(Math.round(within * 10) / 10);
  if (parameterTexts[key] !== text) parameterTexts[key] = text;
}

/**
 * One revision of the builder's drawing: the engine's outlines and frame scale of the very construction, solid and scale whose
 * plane and handles are drawn, so that all of them change in the same frame, whatever model is still being generated under them.
 * Without a resolution of the current solid, as while a value is typed, the drawing is placed on the model shown.
 */
function builderOutlines(): {
  outlines: readonly (readonly (readonly [number, number, number])[])[];
  frameScaleMm?: number;
  model?: ConstructionModel;
} {
  if (builderResult === undefined || builderShape === undefined) return { outlines: [] };
  return {
    outlines: builderResult.outlines,
    ...(builderResult.frameScaleMm === undefined ? {} : { frameScaleMm: builderResult.frameScaleMm }),
    model: { shape: builderShape, scale: builderScale },
  };
}

/**
 * The construction view of a section builder: the plane and its section, the points, the cube's diagonals and the helpers drawn,
 * the element chosen marked, and every vertex, point, edge, segment and face to pick; while a tool is open, only what it takes.
 */
function builderView(state: BuilderState) {
  if (state.solid.cylinder !== undefined || state.solid.cone !== undefined) return cylinderBuilderView(state);
  const overlay = builderOverlay(state, builderTools);
  const { topology } = state.solid;
  const { tool, helperDraft } = builderTools;
  const picking = construction.field === 'builder';
  const selected = state.selected;
  const selectedKey = selected?.kind === 'segment' ? segmentKey(selected.ends) : undefined;
  const drawn = state.diagonals.map((ends) => ({
    key: segmentKey(ends),
    ends,
    state: segmentKey(ends) === selectedKey ? ('selected' as const) : ('candidate' as const),
  }));
  const segments = overlay.segments.map(({ key, ends, state: shown }) => ({ key, ends, state: shown }));
  const lines = [
    ...(selected?.kind === 'segment' && !drawn.some(({ key }) => key === selectedKey)
      ? [...drawn, { key: segmentKey(selected.ends), ends: selected.ends, state: 'selected' as const }]
      : drawn),
    ...segments,
  ];
  const edges = topology.edges.map((edge) => segmentKey(canonicalSegment(edge)));
  const triangle = isTriangleTool(tool);
  // A triangle's tool takes a face first, then one of its vertices or, for a midline, one of its sides.
  const faceCorners = helperDraft.face === undefined ? [] : (topology.faces[helperDraft.face] ?? []);
  const faceSides = faceCorners.map((corner, index) =>
    segmentKey(canonicalSegment([corner, faceCorners[(index + 1) % faceCorners.length] as BoxVertex])),
  );
  return {
    field: picking ? ('builder' as const) : undefined,
    pending: overlay.pending,
    draft: {
      face: triangle ? helperDraft.face : selected?.kind === 'face' ? selected.face : undefined,
      pointEdge: tool === 'point' ? (builderTools.pointDraft.edge as BoxSegment) : undefined,
      builder: overlay,
      ...builderOutlines(),
    },
    lines,
    vertexTargets: !picking
      ? []
      : triangle
        ? tool === 'midline'
          ? []
          : [...faceCorners]
        : tool === 'point'
          ? []
          : [...topology.vertices],
    edgeTargets: !picking
      ? []
      : triangle
        ? tool === 'midline'
          ? faceSides
          : []
        : tool === 'diagonal' || tool === 'chord'
          ? []
          : tool === 'point'
            ? [...edges, ...segments.map(({ key }) => key)]
            : [...edges, ...drawn.map(({ key }) => key), ...segments.map(({ key }) => key)],
    faceTargets: !picking ? [] : triangle ? [...triangleFaces(state.solid)] : tool !== undefined ? [] : [...topology.faceNames],
    pointTargets: !picking || (tool !== undefined && tool !== 'chord') ? [] : overlay.points.map(({ id }) => id),
    // A segment's first end, while its second is awaited, is marked as an element chosen is.
    selectedPoint:
      tool === 'chord' && builderTools.chordDraft.from !== ''
        ? endTarget(builderTools.chordDraft.from)
        : selected?.kind === 'vertex'
          ? selected.vertex
          : selected?.kind === 'point'
            ? selected.id
            : undefined,
    ondrag: dragBuilderHandle,
  };
}

/** A segment's end as the view marks it: a vertex by its name, a point by its id. */
const endTarget = (end: string) => {
  const ref = chordEndRef(end);
  return ref.kind === 'vertex' ? ref.vertex : ref.id;
};

/**
 * The construction view of the ball's builder: its guides, O and the points built, the diameters and segments, the plane and its
 * section from the ball's own section; a tap chooses a point or a segment, and, while a surface point's or a diameter's tool is
 * open, a point of the sphere; nothing of its mesh.
 */
function cylinderBuilderView(state: BuilderState) {
  const overlay = builderOverlay(state, builderTools);
  const { tool } = builderTools;
  const picking = construction.field === 'builder';
  const segments = overlay.segments.map(({ key, ends, state: shown }) => ({ key, ends, state: shown }));
  const view = activeView(state);
  return {
    field: picking ? ('builder' as const) : undefined,
    pending: undefined,
    draft: {
      builder: overlay,
      ...builderOutlines(),
    },
    lines: segments,
    vertexTargets: [],
    edgeTargets: !picking || (tool !== undefined && tool !== 'point') ? [] : segments.map(({ key }) => key),
    faceTargets: [],
    pointTargets:
      !picking || (tool !== undefined && tool !== 'chord' && tool !== 'generator' && tool !== 'diameter')
        ? []
        : overlay.points.map(({ id }) => id),
    rimTarget: picking && tool === 'rim',
    selectedPoint:
      tool === 'chord' && builderTools.chordDraft.from !== ''
        ? builderTools.chordDraft.from
        : view.selected?.kind === 'point'
          ? view.selected.id
          : undefined,
    ondrag: dragBuilderHandle,
  };
}

/**
 * A cylinder's point of a base circle, generatrix, diameter or segment made from its tool's draft, or a point's angle changed;
 * the tool then closes, the helper selected. Made on the section being edited, whose view the change takes.
 */
function buildSphereHelper(tools: BuilderTools) {
  if (builder === undefined) return;
  const draft = sphereHelperDraftOf(tools);
  if (draft === undefined) return;
  if ('error' in draft) {
    updateBuilder((state) => ({ ...state, notice: draft.error }));
    return;
  }
  const editing = draft.kind === 'chord' ? tools.chordDraft.editing : tools.sphereDraft.editing;
  const view = activeView(builder);
  const next =
    editing !== undefined && draft.kind === 'rim'
      ? editRim(view, editing, draft.azimuth)
      : editing !== undefined && draft.kind === 'chord'
        ? editChord(view, editing, draft.ends)
        : addHelper(view, draft);
  updateBuilder(() => next);
  const refused = next.notice !== undefined && next.selected?.kind !== 'helper';
  if (refused) {
    builderTools = tools;
    return;
  }
  // A circle's point made for a generatrix or a diameter: back to its editor, the new point chosen there; a circle's point is
  // its helper's own id.
  const made = next.selected?.kind === 'helper' ? next.selected.id : undefined;
  builderTools =
    tools.returnTo !== undefined && draft.kind === 'rim'
      ? backWithPoint(tools, made)
      : { ...tools, tool: undefined, sphereDraft: sphereDraftFor(), chordDraft: chordDraftFor() };
}

/**
 * The editor that opened a point's editor, back with its draft as it was and, where the point was made, that point chosen in
 * it: a generatrix's or a diameter's point, or the segment's end it was made for, the other end kept.
 */
function backWithPoint(tools: BuilderTools, made: string | undefined): BuilderTools {
  const parent = tools.returnTo;
  if (parent === undefined) return { ...tools, tool: undefined };
  if (parent.tool === 'chord') {
    return {
      ...tools,
      tool: 'chord',
      chordDraft: made === undefined ? parent.chordDraft : { ...parent.chordDraft, [parent.end]: made },
      returnTo: undefined,
    };
  }
  return {
    ...tools,
    tool: parent.tool,
    sphereDraft: made === undefined ? parent.sphereDraft : { ...parent.sphereDraft, through: made },
    returnTo: undefined,
  };
}

/** The editor that opened a point's editor, back with its draft as it was; none else. */
const backToParent = (tools: BuilderTools): BuilderTools | undefined =>
  tools.returnTo === undefined ? undefined : backWithPoint(tools, undefined);

/** A handle dragged: the plane as the drag began, moved or turned by the whole drag so far. */
function dragBuilderHandle(drag: HandleDrag) {
  if (builder === undefined) return;
  if (drag.phase !== 'move') {
    // The handles' frame as drawn at the press goes with the drag: the plane turns about the knob's own axis, which the frame
    // then carries along, so that the knob stays where the plane takes it.
    dragStart = drag.phase === 'start' ? withHandleFrame(activeView(builder)) : undefined;
    handleDragging = drag.phase === 'start';
    return;
  }
  const start = dragStart ?? builder;
  const amount = handleAmount(drag.steps);
  const axis = start.handleAxis;
  updateBuilder(() =>
    drag.id === 'move'
      ? translate(start, amount)
      : drag.id === 'move-second'
        ? translateSecond(start, amount)
        : drag.id === 'turn' && start.handleAxis !== undefined
          ? rotate(start, 'turn', amount, turnAxis(start))
          : rotate(start, drag.id, amount, axis),
  );
}

/** A triangle's helper made once its tool has its face and its vertex or side; the tool then closes, the helper selected. */
function buildHelper(tools: BuilderTools) {
  const draft = helperDraftOf(tools);
  if (draft === undefined) {
    builderTools = tools;
    return;
  }
  if (builder === undefined) return;
  const next = addHelper(builder, draft);
  updateBuilder(() => next);
  const refused = next.notice !== undefined && next.selected?.kind !== 'helper';
  builderTools = refused ? tools : { ...tools, tool: undefined, helperDraft: initialTools().helperDraft };
}

/**
 * A tap on the model for the builder: an element chosen, an edge for a new point, a diagonal's vertices, or a triangle's face
 * and then its vertex or side for a helper.
 */
function pickForBuilder(pick: ConstructionPick) {
  const { tool, diagonalFirst, helperDraft } = builderTools;
  if (tool === 'rim') {
    if (pick.kind !== 'rim') return;
    const sphereDraft = { ...builderTools.sphereDraft, base: pick.base, azimuth: String(pick.azimuth) };
    // A new point of a circle is made where it is tapped; one whose angle is being changed is shown first.
    if (sphereDraft.editing === undefined) buildSphereHelper({ ...builderTools, sphereDraft });
    else builderTools = { ...builderTools, sphereDraft };
    return;
  }
  if (tool === 'generator' || tool === 'diameter') {
    if (pick.kind !== 'point') return;
    buildSphereHelper({ ...builderTools, sphereDraft: { ...builderTools.sphereDraft, through: pick.id } });
    return;
  }
  if (tool === 'chord') {
    // An end is a vertex of a polyhedron or any point there is; the second one tapped makes the segment, or changes it.
    const end = pick.kind === 'point' ? pick.id : pick.kind === 'vertex' ? vertexEnd(pick.vertex) : undefined;
    if (end === undefined) return;
    const { from, to, editing } = builderTools.chordDraft;
    // Changing a segment with both ends set, a tap starts its ends anew; the second tap saves it.
    if (editing !== undefined && to !== '') {
      builderTools = { ...builderTools, chordDraft: { from: end, to: '', editing } };
      return;
    }
    if (from === '' || from === end) {
      builderTools = { ...builderTools, chordDraft: { from: from === '' ? end : '', to: '', editing } };
      return;
    }
    buildSphereHelper({ ...builderTools, chordDraft: { from, to: end, editing } });
    return;
  }
  if (tool === 'point' && (builder?.solid.cylinder !== undefined || builder?.solid.cone !== undefined)) {
    if (pick.kind === 'helper') {
      builderTools = { ...builderTools, pointDraft: { ...builderTools.pointDraft, segment: pick.id, reversed: false } };
    }
    return;
  }
  if (tool === 'point') {
    if (pick.kind === 'edge') {
      builderTools = {
        ...builderTools,
        pointDraft: {
          ...builderTools.pointDraft,
          edge: canonicalSegment(segmentOf(pick.edge)),
          segment: undefined,
          reversed: undefined,
        },
      };
    } else if (pick.kind === 'helper') {
      // A polyhedron's auxiliary segment carries points as an edge does.
      builderTools = { ...builderTools, pointDraft: { ...builderTools.pointDraft, segment: pick.id, reversed: false } };
    }
    return;
  }
  if (tool === 'diagonal') {
    if (pick.kind !== 'vertex') return;
    if (diagonalFirst === undefined || diagonalFirst === pick.vertex) {
      builderTools = { ...builderTools, diagonalFirst: diagonalFirst === undefined ? pick.vertex : undefined };
      return;
    }
    if (builder === undefined) return;
    const next = addDiagonal(builder, [diagonalFirst, pick.vertex]);
    updateBuilder(() => next);
    builderTools = next.notice === undefined ? { ...builderTools, tool: undefined, diagonalFirst: undefined } : builderTools;
    return;
  }
  if (isTriangleTool(tool)) {
    if (pick.kind === 'face') {
      builderTools = { ...builderTools, helperDraft: { face: pick.face, vertex: undefined, side: undefined } };
    } else if (pick.kind === 'vertex' && tool !== 'midline' && helperDraft.face !== undefined) {
      buildHelper({ ...builderTools, helperDraft: { ...helperDraft, vertex: pick.vertex } });
    } else if (pick.kind === 'edge' && tool === 'midline' && helperDraft.face !== undefined) {
      buildHelper({ ...builderTools, helperDraft: { ...helperDraft, side: segmentOf(pick.edge) } });
    }
    return;
  }
  updateBuilder((state) =>
    selectElement(
      state,
      pick.kind === 'vertex'
        ? { kind: 'vertex', vertex: pick.vertex }
        : pick.kind === 'point'
          ? { kind: 'point', id: pick.id }
          : pick.kind === 'helper'
            ? pick.id === 'axis'
              ? { kind: 'axis' }
              : { kind: 'helper', id: pick.id }
            : pick.kind === 'edge'
              ? { kind: 'segment', ends: canonicalSegment(segmentOf(pick.edge)) }
              : pick.kind === 'face'
                ? { kind: 'face', face: pick.face }
                : state.selected,
    ),
  );
}

/** The tools' drafts as a construction starts anew, none left unfinished; a point keeps its last segment and ratio. */
const freshDrafts = (tools: BuilderTools): BuilderTools => ({
  ...tools,
  parked: undefined,
  returnTo: undefined,
  diagonalFirst: undefined,
  pointDraft: { ...tools.pointDraft, editing: undefined },
  helperDraft: initialTools().helperDraft,
  sphereDraft: sphereDraftFor(),
  chordDraft: chordDraftFor(),
});

/** What the builder's panel asks for. */
function onBuilder(event: BuilderEvent) {
  if (builder === undefined) return;
  const current = builder;
  const picking = (on: boolean) => {
    construction = { field: on ? 'builder' : undefined, pending: undefined, notice: undefined };
  };
  switch (event.kind) {
    case 'start':
      updateBuilder(startBuilder);
      picking(true);
      return;
    case 'remove-section':
      updateBuilder(removeSection);
      builderTools = initialTools();
      picking(false);
      return;
    case 'picking':
      picking(event.on);
      // «Готово» ends the picking at once; a construction still open is kept unfinished, neither built nor in the way: a circle's
      // point being made for a generatrix or a diameter is dropped, that construction kept.
      if (!event.on && builderTools.tool !== undefined) {
        const open = backToParent(builderTools) ?? builderTools;
        builderTools = { ...open, tool: undefined, parked: open.tool };
      }
      return;
    case 'select': {
      const element = elementFromKey(current.solid, event.key);
      if (element !== undefined) updateBuilder((state) => selectElement(state, element));
      return;
    }
    case 'relation':
      if (current.selected !== undefined) {
        const element = current.selected;
        updateBuilder((state) => addCondition(state, event.relation, element));
      }
      return;
    case 'remove-condition':
      updateBuilder((state) => removeCondition(state, event.id));
      return;
    case 'angle':
      updateBuilder((state) => editAngle(state, event.id, event.text));
      return;
    case 'condition-edge': {
      const [first, second] = event.edge.split('-') as [BoxVertex, BoxVertex];
      updateBuilder((state) => editConditionEdge(state, event.id, [first, second]));
      return;
    }
    case 'alternative':
      updateBuilder((state) => chooseAlternative(state, event.index));
      return;
    case 'number':
      updateBuilder((state) => editNumber(state, event.key, event.text));
      return;
    case 'add-second':
      updateBuilder(addSecond);
      return;
    case 'remove-second':
      updateBuilder(removeSecond);
      return;
    case 'tool':
      // The same construction left unfinished goes on from its draft, unless that draft changes an element: a new one starts.
      builderTools =
        builderTools.parked === event.tool && !editsElement(builderTools)
          ? { ...builderTools, tool: event.tool, parked: undefined }
          : { ...freshDrafts(builderTools), tool: event.tool };
      picking(true);
      return;
    case 'draft-resume':
      if (builderTools.parked === undefined) return;
      builderTools = { ...builderTools, tool: builderTools.parked, parked: undefined };
      picking(true);
      return;
    case 'editor-back':
      if (builderTools.tool === undefined) return;
      builderTools = backToParent(builderTools) ?? { ...builderTools, tool: undefined, parked: builderTools.tool };
      return;
    case 'editor-cancel':
      if (builderTools.tool === undefined) return;
      builderTools = backToParent(builderTools) ?? { ...freshDrafts(builderTools), tool: undefined };
      return;
    case 'draft-discard':
      builderTools = { ...freshDrafts(builderTools), tool: undefined };
      return;
    case 'chord-add-point': {
      // A point for the segment's empty end, or its second: a round solid's on a circle, a polyhedron's on an edge.
      if (builderTools.tool !== 'chord') return;
      const round = current.solid.cylinder !== undefined || current.solid.cone !== undefined;
      const returnTo = { tool: 'chord' as const, chordDraft: builderTools.chordDraft, end: chordEndFor(builderTools.chordDraft) };
      builderTools = round
        ? { ...builderTools, tool: 'rim', sphereDraft: sphereDraftFor(), returnTo }
        : {
            ...builderTools,
            tool: 'point',
            pointDraft: { ...builderTools.pointDraft, editing: undefined, segment: undefined, reversed: undefined },
            returnTo,
          };
      return;
    }
    case 'add-circle-point': {
      const { tool } = builderTools;
      if (tool !== 'generator' && tool !== 'diameter') return;
      builderTools = {
        ...builderTools,
        tool: 'rim',
        sphereDraft: sphereDraftFor(),
        returnTo: { tool, sphereDraft: builderTools.sphereDraft },
      };
      return;
    }
    case 'point-draft':
      builderTools = { ...builderTools, pointDraft: { ...builderTools.pointDraft, ...event.draft } };
      return;
    case 'point-save': {
      const { editing, ...draft } = builderTools.pointDraft;
      const share = pointShare(draft);
      if ('error' in share) {
        updateBuilder((state) => ({ ...state, notice: share.error }));
        return;
      }
      const next = editing === undefined ? addPoint(builder, draft) : editPoint(builder, editing, draft);
      updateBuilder(() => next);
      // A point made for a segment's end: back to the segment's editor, the point chosen there.
      const made = editing === undefined && next.selected?.kind === 'point' ? next.selected.id : undefined;
      builderTools =
        builderTools.returnTo?.tool === 'chord' ? backWithPoint(builderTools, made) : { ...builderTools, tool: undefined };
      return;
    }
    case 'point-edit': {
      const point = current.points.find((entry) => entry.id === event.id);
      if (point === undefined) return;
      const { edge, mode, first, second, segment, reversed } = point;
      builderTools = {
        ...freshDrafts(builderTools),
        tool: 'point',
        pointDraft: {
          editing: point.id,
          edge: edge ?? builderTools.pointDraft.edge,
          mode,
          first: first === undefined ? '1' : formatDecimal(first),
          second: second === undefined ? '2' : formatDecimal(second),
          segment,
          reversed,
        },
      };
      picking(true);
      return;
    }
    case 'point-remove':
      updateBuilder((state) => removePoint(state, event.id));
      return;
    case 'helper-face':
      builderTools = { ...builderTools, helperDraft: { face: event.face, vertex: undefined, side: undefined } };
      return;
    case 'helper-end': {
      const [first, second] = event.end.split('-') as [BoxVertex, BoxVertex | undefined];
      builderTools = {
        ...builderTools,
        helperDraft: {
          ...builderTools.helperDraft,
          ...(second === undefined ? { vertex: first } : { side: [first, second] as const }),
        },
      };
      return;
    }
    case 'helper-build':
      buildHelper(builderTools);
      return;
    case 'height':
      updateBuilder((state) => addHelper(state, { kind: 'height' }));
      builderTools = { ...builderTools, tool: undefined };
      return;
    case 'helper-remove':
      updateBuilder((state) => removeHelper(state, event.id));
      return;
    case 'sphere-draft':
      builderTools = { ...builderTools, sphereDraft: { ...builderTools.sphereDraft, ...event.draft } };
      return;
    case 'sphere-build':
    case 'chord-build':
      buildSphereHelper(builderTools);
      return;
    case 'chord-draft':
      builderTools = { ...builderTools, chordDraft: { ...builderTools.chordDraft, ...event.draft } };
      return;
    case 'helper-edit': {
      const helper = current.helpers.find((entry) => entry.id === event.id);
      if (helper?.kind === 'chord') {
        builderTools = {
          ...freshDrafts(builderTools),
          tool: 'chord',
          chordDraft: { from: helper.ends[0], to: helper.ends[1], editing: helper.id },
        };
        picking(true);
        return;
      }
      if (helper?.kind !== 'rim') return;
      builderTools = {
        ...freshDrafts(builderTools),
        tool: 'rim',
        sphereDraft: {
          editing: helper.id,
          azimuth: formatDecimal(helper.azimuth),
          through: '',
          base: helper.base,
        },
      };
      picking(true);
      return;
    }
    case 'linked-add':
      updateWholeBuilder(addLinkedSection);
      picking(true);
      return;
    case 'linked-remove':
      updateWholeBuilder(removeLinkedSection);
      return;
    case 'linked-edit':
      updateWholeBuilder((state) => editSection(state, event.index));
      return;
    case 'linked-third':
      updateWholeBuilder((state) => setClosingSection(state, event.on));
      return;
  }
}

function openConstruction(field: ConstructionField | undefined) {
  construction = { field, pending: undefined, notice: undefined };
}

/**
 * A figure chosen in the header, also the one chosen before: its groups start collapsed, and a construction in progress ends as
 * when its group is collapsed. Rebuilding a model never comes here, so the groups opened meanwhile stay open.
 */
function chooseShape(shape: string) {
  selectedShape = shape;
  builderTools = initialTools();
  openConstruction(undefined);
  controls?.collapseGroups();
}

/** A tap on the model in the construction view: the builder's, while its picking is on. */
function pickOnModel(pick: ConstructionPick) {
  if (construction.field === 'builder') pickForBuilder(pick);
}

function withStoredPrintSize() {
  const stored = loadPrintSizeText();
  return stored === undefined ? {} : { printSizeMm: stored };
}

// Only a valid size is remembered; a draft being typed, or an invalid one, leaves the stored value as it was.
$effect(() => {
  const size = request?.values.printSizeMm;
  if (size !== undefined) savePrintSize(size);
});

/**
 * Restores the selected shape's initial parameters. Its drafts and their errors go with the texts; the shared print
 * size, other shapes' values and the viewing direction stay.
 */
function resetParameters() {
  if (selectedKind === undefined) return;
  if (builderKind !== undefined) {
    updateBuilder((state) => initialBuilder(state.solid));
    builderTools = initialTools();
    openConstruction(undefined);
  }
  applyState(resetShapeParameters(selectedKind, parameterState));
}

/** Shows the displacement in the other mode; the converted values describe the same solid, so it is not rebuilt. */
function changeTiltMode(solid: TiltSolid, mode: TiltMode) {
  if (tiltModes[solid] === mode || request === undefined) return;
  const next = switchTiltMode(solid, parameterState, request.values);
  if (next !== undefined) applyState(next);
}

function applyState(state: ParameterState) {
  parameterTexts = state.texts;
  parameterChoices = state.choices;
  parameterExact = state.exact ?? {};
  tiltModes = state.tiltModes ?? tiltModes;
  connectorEdits = state.connectorEdits ?? {};
}

/** Before a round connector's field changes by hand, what it shows becomes what it stores. */
function commitRoundEdit() {
  if (selectedKind !== undefined) applyState(commitConnectorEdit(selectedKind, parameterState, request));
}

function runPanelAction(action: PanelAction) {
  if (action === 'download-pins') {
    if (pinsFile !== undefined) saveFile(pinsFile.bytes, pinsFile.fileName, THREE_MF_MEDIA_TYPE);
    return;
  }
  if (action === 'download-trial') {
    if (trialFile !== undefined) saveFile(trialFile.bytes, trialFile.fileName, THREE_MF_MEDIA_TYPE);
    return;
  }
  if (action === 'add-section' || action === 'remove-section') {
    if (selectedKind !== 'ball') return;
    const adding = action === 'add-section';
    // A new section starts through the centre, at an offset of 0; removing it takes the second plane too.
    applyState({
      ...parameterState,
      texts: adding ? { ...parameterState.texts, ballSectionOffsetPercent: '0' } : parameterState.texts,
      choices: { ...parameterState.choices, ballSection: adding ? 'horizontal' : 'none', ballSecondCut: false },
    });
    // As a builder's section starts in its editing on the model, so does the ball's; removing it ends that.
    openConstruction(adding ? 'ball' : undefined);
    return;
  }
  if (action === 'add-second-cut' || action === 'remove-second-cut') {
    if (selectedKind === undefined) return;
    applyState(
      action === 'add-second-cut'
        ? addSecondCut(selectedKind, parameterState, request?.values ?? {})
        : removeSecondCut(selectedKind, parameterState),
    );
    return;
  }
  if (action === 'edit-on-model' || action === 'edit-done') {
    if (selectedKind === 'ball') openConstruction(action === 'edit-on-model' ? 'ball' : undefined);
    return;
  }
  if (action === 'reset-magnet-allowances') {
    if (selectedKind !== undefined) applyState(resetMagnetAllowances(selectedKind, parameterState));
    return;
  }
  const key = selectedKind === undefined ? undefined : sectionKeys[selectedKind]?.connector;
  if (key !== undefined) parameterChoices[key] = 'none';
}

// A section plate turned on with a connector that cannot pass through it gets none instead, and says so while that lasts.
$effect.pre(() => {
  if (selectedKind === undefined) return;
  const next = plateConnectorFallback(selectedKind, parameterState, requestChoices);
  if (next !== undefined) {
    untrack(() => applyState(next));
    plateNotice = PLATE_TWIST_NOTICE;
    return;
  }
  const keys = sectionKeys[selectedKind];
  const stillNone = keys !== undefined && parameterChoices[keys.connector] === 'none';
  if (!plateChosen(selectedKind, requestChoices) || !stillNone) plateNotice = undefined;
});

let latestRequest = 0;
// The retry the model on screen was built for: a retry builds the same request again.
let builtAttempt = 0;

$effect(() => {
  void attempt;
  const kind = selectedKind;
  const key = requestKey;
  // While a plane is dragged only its fast preview follows; the model is generated once it is let go.
  const dragging = ballDrag !== undefined || handleDragging;
  // One snapshot: the files record the settings of the very request whose specification they were generated from.
  const snapshot = untrack(() => request);
  const spec = snapshot?.spec;
  const settingsInput = snapshot?.settingsInput ?? {};
  // Every change invalidates the current model at once, so outdated geometry can never be downloaded; results of
  // superseded requests are discarded when they arrive.
  const requestId = ++latestRequest;
  const previous = untrack(() => visibleArtifacts(model));
  const stale = previous?.model.kind === kind ? previous : undefined;

  if (kind === undefined) {
    model = { status: 'error', message: 'Ця фігура ще недоступна.' };
    return;
  }
  if (key === undefined || spec === undefined) {
    model = { status: 'invalid', stale };
    return;
  }
  // The model of this very request is on screen already, as when a handle is pressed and let go without a move: nothing to build.
  const shown = untrack(() => model);
  if (shown.status === 'ready' && shown.key === key && builtAttempt === attempt) return;
  builtAttempt = attempt;
  model = { status: 'generating', stale };
  if (dragging) return;
  const timer = setTimeout(
    () => {
      buildModel(spec, settingsInput).then(
        (artifacts) => {
          if (requestId === latestRequest) model = { status: 'ready', key, artifacts };
        },
        (error: unknown) => {
          console.error(error);
          if (requestId === latestRequest) model = { status: 'error', message: describeModelError(error) };
        },
      );
    },
    stale === undefined ? 0 : EDIT_DEBOUNCE_MS,
  );
  return () => clearTimeout(timer);
});

function downloadPrintFile() {
  if (model.status !== 'ready' || model.key !== requestKey || !canDownload) return;
  const { fileName, bytes } = model.artifacts.printFile;
  saveFile(bytes, fileName, THREE_MF_MEDIA_TYPE);
}
</script>

<svelte:head>
  <title>Стереометрія 3D</title>
</svelte:head>

<div class="app-shell">
  <AppHeader>
    <div class="shape-picker">
      <label for="shape">Геометричне тіло</label>
      <Select id="shape" bind:value={() => selectedShape, chooseShape} options={shapeOptions} />
    </div>
    <!-- The print size belongs to the export, not to one shape: it is shared by all and kept between visits. -->
    <div class="export-controls">
      <NumberField
        id={printSizeField.key}
        label={printSizeField.label}
        bind:text={parameterTexts.printSizeMm}
        value={request?.values.printSizeMm}
        range={printSizeField.range}
        suffix={printSizeField.suffix}
        error={request?.errors.printSizeMm}
        variant="entry"
      />
      <Button disabled={!canDownload} loading={model.status === 'generating'} onclick={downloadPrintFile}>
        {#snippet leadingIcon()}
          <svg class="download-icon" viewBox="0 0 16 16"><path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" /></svg>
        {/snippet}
        {sectioned ? 'Завантажити частини · 3MF' : 'Завантажити 3MF'}
      </Button>
      <ThemeToggle {theme} ontoggle={toggleTheme} />
    </div>
  </AppHeader>

  <main class="workspace">
    <div class="controls-area">
      <ControlsPanel
        bind:this={controls}
        {panel}
        bind:texts={parameterTexts}
        bind:choices={parameterChoices}
        values={request?.values ?? {}}
        errors={request?.errors ?? {}}
        {canReset}
        onreset={resetParameters}
        ontiltmode={changeTiltMode}
        pinsReady={pinsFile !== undefined}
        trialReady={trialFile !== undefined}
        onaction={runPanelAction}
        onroundedit={commitRoundEdit}
        onactivefield={(key) => (activeField = key)}
        oncancelpending={() => (construction = { ...construction, pending: undefined })}
        onbuilder={onBuilder}
      />
    </div>
    <div class="preview-area">
      <PreviewPanel
        shapeName={selectedShapeName}
        {model}
        separated={previewSeparated}
        {problems}
        {consequence}
        construction={constructionForPreview}
        onconstructionpick={pickOnModel}
        {theme}
      />
    </div>
  </main>
</div>

<style>
  /*
   * The workspace takes the browser's height: the header row keeps its size, the content row gets the rest and may
   * shrink below its content, so only the sidebar scrolls while the preview keeps its position and size.
   */
  .app-shell {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100vh;
    height: 100dvh;
  }

  .workspace {
    --controls-overflow-y: auto;
    display: grid;
    grid-template-areas: "controls preview";
    grid-template-columns: clamp(300px, 25vw, 340px) minmax(0, 1fr);
    gap: var(--space-4);
    min-height: 0;
    padding: var(--space-4);
  }

  /* Each area passes its bounded height on to its panel, which may shrink below its content. */
  .controls-area,
  .preview-area {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
  }

  .controls-area {
    grid-area: controls;
  }

  .preview-area {
    grid-area: preview;
  }

  .shape-picker {
    display: flex;
    flex: 1 1 18rem;
    align-items: center;
    gap: var(--space-3);
    max-width: 30rem;
    min-width: 0;
  }

  /*
   * The size and the download stay together and wrap below the shape picker where the header is narrow. On the
   * desktop workspace a size error is lifted out of the flow, so that it does not make the header, and with it the
   * workspace below, move.
   */
  .export-controls {
    --field-error-position: absolute;
    --field-error-width: max-content;
    --field-error-padding: var(--space-2) var(--space-3);
    --field-error-background: var(--color-surface-raised);
    --field-error-border: 1px solid var(--color-border-strong);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3) var(--space-4);
    min-width: 0;
  }

  .download-icon {
    width: 100%;
    height: 100%;
    fill: none;
    stroke: currentcolor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 1.75;
  }

  .shape-picker label {
    flex: none;
    color: var(--color-text-muted);
    font-size: var(--text-small);
  }

  /*
   * Narrow screens and high zoom levels (1366 × 768 at 200 % leaves 683 × 384 CSS pixels): one column with the preview
   * above the controls and ordinary page scrolling.
   */
  @media (max-width: 860px), (max-height: 480px) {
    .app-shell {
      display: block;
      height: auto;
    }

    .workspace {
      grid-template-areas:
        "preview"
        "controls";
      grid-template-columns: minmax(0, 1fr);
      /* The page scrolls; the controls grow with their content. */
      --controls-overflow-y: visible;
      --preview-viewport-height: clamp(260px, 55vh, 480px);
    }

    /* The page scrolls anyway: the message takes its place in the flow under the field. */
    .export-controls {
      --field-error-position: static;
      --field-error-width: auto;
      --field-error-padding: 0;
      --field-error-background: transparent;
      --field-error-border: 0;
    }
  }

  @media (max-width: 480px) {
    .workspace {
      padding: var(--space-3);
    }

    .shape-picker {
      flex-wrap: wrap;
      gap: var(--space-1);
    }
  }
</style>
