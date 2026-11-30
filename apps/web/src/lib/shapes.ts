import {
  DOVETAIL_PROPORTIONS,
  ROUND_CONNECTOR_PROPORTIONS,
  ROUND_CONNECTOR_STEPS_MM,
  type TrapezoidKind,
  TWIST_STEPS_MM,
  trapezoidKind,
} from '@stereometry-3d/engine';
import {
  BASE_ANGLE_LIMITS,
  BASE_SHIFT_LIMITS,
  CONNECTOR_PROFILES,
  type ConnectorProfile,
  DIAMETRAL_CLEARANCE_LIMITS,
  DOVETAIL_CLEARANCE_LIMITS,
  type DovetailEntrance,
  defaultModelSpecs,
  MAGNET_LIMITS,
  MAX_LONGEST_DIMENSION_MM,
  MIN_LONGEST_DIMENSION_MM,
  PRISM_BASE_SIDES,
  PRISM_BASE_TYPES,
  type PrismBaseSides,
  PYRAMID_BASE_TYPES,
  type PyramidBaseType,
  RATIO_LIMITS,
  ROUND_HEIGHT_LIMITS,
  SECTION_PLATE_MARGIN_LIMITS,
  SECTION_PLATE_THICKNESS_LIMITS,
  type ShapeKind,
  TWIST_AXIAL_CLEARANCE_LIMITS,
  TWIST_CLEARANCE_LIMITS,
} from '@stereometry-3d/schema';
import { formatDecimal, type StepRange } from './decimal.ts';
import { type BoxSolid, isBoxSolid } from './model/box.ts';
import {
  type ConnectorScale,
  connectorScaleOf,
  connectorUnits,
  percentRange,
  physicalRange,
  type ScaledConnectorKey,
} from './model/connectorScale.ts';
import {
  activeSection,
  type ChoiceKey,
  type ConnectorChoice,
  type ConnectorStatus,
  type CutType,
  canSwitchTiltMode,
  type ParameterChoices,
  type ParameterKey,
  type ParameterValues,
  PLATE_CLIPPED_NOTE,
  PLATE_MARGIN_INCREMENT_MM,
  PLATE_THICKNESS_INCREMENT_MM,
  PLATE_UNAVAILABLE_ELSEWHERE_MESSAGE,
  PLATE_UNAVAILABLE_MESSAGE,
  PLATES_UNAVAILABLE_MESSAGE,
  plateChosen,
  type SectionChoice,
  type SectionRanges,
  secondCutChosen,
  sectionKeys,
  type ToggleKey,
  TWIST_UNSUPPORTED_MESSAGE,
  twistAvailable,
} from './model/parameters.ts';
import type { BuilderPanel } from './model/planeBuilderView.ts';
import {
  DIRECTION_LIMITS,
  inclinationRange,
  initialTiltModes,
  offsetRange,
  RIGHT_INCLINATION_DEG,
  type TiltMode,
  type TiltModes,
  type TiltSolid,
  tiltKeys,
} from './model/tilt.ts';

type ShapeOption = {
  readonly value: ShapeKind;
  readonly label: string;
};

/** Optional help: a short question that reveals the explanation on demand. */
export type Help = {
  readonly label: string;
  readonly text: string;
};

/**
 * A numeric field: "label [value] suffix", e.g. "Ширина b [1,5] × a" for a multiplier or "Кут α [60] °" for an angle,
 * with a slider over `range`, the values the field allows.
 */
export type NumericField = {
  readonly type: 'number';
  readonly key: ParameterKey;
  readonly label: string;
  /** The unit after the entry, such as "× a" or "°"; empty when the label names it. */
  readonly suffix: string;
  /**
   * The allowed values, shared by the entry, the slider and the buttons, and the increment of their steps; undefined
   * while no value is allowed, or while a connector's other settings are not valid numbers yet.
   */
  readonly range: StepRange | undefined;
  /**
   * For a setting stored as a multiplier or percentage but shown in millimetres: the millimetres per stored unit. The
   * entry, slider and range are then in millimetres, and what is typed is converted back.
   */
  readonly unit?: number;
  /** The field changes nothing now: every control is off, and the value stays for when it does again. */
  readonly disabled?: boolean;
  /** The id of a note that explains why it is disabled. */
  readonly describedBy?: string;
  /** A setting of a round connector: editing it by hand ends what the section's capacity decided for it. */
  readonly editsRoundConnector?: boolean;
  /** The field of a section's first (0) or second (1) plane, marked with that plane's colour in the preview. */
  readonly sectionTone?: 0 | 1;
};

/** A parameter picked from fixed options, such as the base type or the regular polygon. */
type ChoiceField = {
  readonly type: 'choice';
  readonly key: ChoiceKey;
  readonly label: string;
  readonly options: readonly {
    readonly value: ParameterChoices[ChoiceKey];
    readonly label: string;
    /** Listed, but not to be chosen now; a note among the fields says why. */
    readonly disabled?: boolean;
  }[];
};

/** A switch, such as whether the preview moves the parts of a section apart. */
type ToggleField = {
  readonly type: 'toggle';
  readonly key: ToggleKey;
  readonly label: string;
  /** Not to be switched now; the note named by `describedBy` says why. */
  readonly disabled?: boolean;
  readonly describedBy?: string;
};

/**
 * A displacement, such as of a prism's upper base or a pyramid's apex, entered as offsets or as angles, with a reset to
 * zero. Whether it is centred follows from the offsets, which the angle mode also reports; nothing else stores it.
 */
export type TiltGroup = {
  readonly type: 'tilt';
  readonly key: string;
  readonly solid: TiltSolid;
  readonly mode: TiltMode;
  /** "Зміщення" and "Кути", or "Кут" where only the inclination is entered. */
  readonly modeLabels: Readonly<Record<TiltMode, string>>;
  /** Whether the current input converts to the other mode; it does not while a value it needs is invalid. */
  readonly canSwitch: boolean;
  /** The fields of the current mode. */
  readonly fields: readonly [NumericField, ...NumericField[]];
  /** The offsets in either mode, for the centred or moved state. */
  readonly offsetKeys: readonly ParameterKey[];
  /** The texts that remove the displacement in the current mode: zero offsets, or an inclination of 90°. */
  readonly centredTexts: readonly (readonly [ParameterKey, string])[];
  readonly resetLabel: string;
  /** The state for all offsets zero and otherwise, such as "пряма" and "похила". */
  readonly status: { readonly centred: string; readonly moved: string };
};

/**
 * The trapezoid base: the parallel side b, the base height t and the shift δ of side b, with one-time alignment actions
 * for δ and a line naming the special case the values describe.
 */
export type TrapezoidGroup = {
  readonly type: 'trapezoid';
  readonly key: string;
  readonly fields: readonly [side: NumericField, height: NumericField, shift: NumericField];
};

/** A short explanation among the fields, such as what a single round connector allows. */
export type NoteField = {
  readonly type: 'note';
  readonly key: string;
  readonly text: string;
  /** `status`: announced as it changes, such as an automatic correction; `alert`: also shown as an error. */
  readonly tone?: 'status' | 'alert';
};

/** A button among the fields, whose effect belongs to the page. */
export type ActionField = {
  readonly type: 'action';
  readonly key: string;
  readonly label: string;
  readonly action: PanelAction;
  /** Nothing to do now, such as a reset of values that are already the defaults. */
  readonly disabled?: boolean;
  /**
   * A section's own action, shown in the sidebar's fixed bar while its group is open instead of among its fields: the picking's
   * switch as the main one, the section's removal set apart.
   */
  readonly sectionBar?: 'main' | 'remove';
};

export type PanelAction =
  | 'download-pins'
  | 'linked-alternative'
  | 'linked-axial'
  | 'download-trial'
  | 'choose-no-connector'
  | 'reset-magnet-allowances'
  | 'add-second-cut'
  | 'remove-second-cut'
  /** A section by its own action, without a type to choose: the ball's, through its centre. */
  | 'add-section'
  | 'remove-section'
  /** The ball's planes edited on the model, with their height handles, or that editing done. */
  | 'edit-on-model'
  | 'edit-done'
  | 'axial-section'
  | 'trace-through'
  | 'normal-manual'
  | 'height-foot';

/**
 * Further fields within a group, collapsed at first, such as the magnets' fit allowances. Opening or closing it changes no value
 * and no geometry; its fields count as the group's own for errors and focus.
 */
export type DisclosureGroup = {
  readonly type: 'disclosure';
  readonly key: string;
  readonly label: string;
  readonly fields: readonly (NumericField | ChoiceField | NoteField | ActionField)[];
};

/** A section built from conditions, see `planeBuilder.ts`: its whole panel, which the page computes. */
type PlaneBuilderField = {
  readonly type: 'plane-builder';
  readonly key: string;
  readonly panel: BuilderPanel;
};

export type ParameterField =
  | PlaneBuilderField
  | NumericField
  | ChoiceField
  | ToggleField
  | NoteField
  | ActionField
  | TiltGroup
  | TrapezoidGroup
  | DisclosureGroup;

/** A collapsible group of the sidebar, such as "Основа" or "Нахил". */
export type ParameterSection = {
  /** Unique across all shapes, so that each group keeps its own open state. Every group starts collapsed. */
  readonly key: string;
  readonly title: string;
  readonly fields: readonly ParameterField[];
  readonly help?: Help | undefined;
  /**
   * A short state for the summary, such as the chosen section; highlighted when it departs from the default. Tilt groups
   * derive theirs from the current offsets instead.
   */
  readonly status?: { readonly text: string; readonly highlighted: boolean } | undefined;
  /**
   * A section's group: shown on a sidebar screen of its own, apart from the figure's parameters, which show an entry to it, or
   * the way to add one while there is none.
   */
  readonly ownScreen?: boolean | undefined;
};

/** The sidebar of a shape: one line for fixed proportions, otherwise the reference length's help and the groups. */
export type ShapePanel =
  | { readonly type: 'fixed'; readonly note: string }
  | {
      readonly type: 'parameters';
      /** The reference length's explanation; a solid with fixed proportions has a line of its own instead. */
      readonly help?: Help;
      readonly note?: string;
      readonly sections: readonly ParameterSection[];
    };

export const shapeOptions: readonly ShapeOption[] = [
  { value: 'cube', label: 'Куб' },
  { value: 'cuboid', label: 'Прямокутний паралелепіпед' },
  { value: 'parallelepiped', label: 'Паралелепіпед' },
  { value: 'prism', label: 'Призма' },
  { value: 'pyramid', label: 'Піраміда' },
  { value: 'tetrahedron', label: 'Правильний тетраедр' },
  { value: 'cylinder', label: 'Циліндр' },
  { value: 'cone', label: 'Конус' },
  { value: 'ball', label: 'Куля' },
  // The other regular polyhedra last: they take no section.
  { value: 'octahedron', label: 'Октаедр' },
  { value: 'icosahedron', label: 'Ікосаедр' },
  { value: 'dodecahedron', label: 'Додекаедр' },
];

export const isAvailableShape = (value: string): value is ShapeKind => Object.hasOwn(defaultModelSpecs, value);

export const shapeLabel = (value: string): string => shapeOptions.find((shape) => shape.value === value)?.label ?? '—';

const sizeFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });

/** Width × depth × height of the exported model, e.g. "40 × 34,6 × 80 мм". */
export const formatSize = (size: readonly number[] | undefined): string =>
  size === undefined ? '— мм' : `${size.map((value) => sizeFormat.format(value)).join(' × ')} мм`;

type FixedShapeKind = 'cube' | 'tetrahedron' | 'octahedron' | 'icosahedron' | 'dodecahedron';

const fixedNotes: Readonly<Record<FixedShapeKind, string>> = {
  cube: 'Усі ребра рівні, грані — квадрати. Пропорції фіксовані.',
  tetrahedron: 'Усі ребра рівні, грані — рівносторонні трикутники. Пропорції фіксовані.',
  octahedron: '8 граней — рівносторонні трикутники; модель лежить на грані. Пропорції фіксовані.',
  icosahedron: '20 граней — рівносторонні трикутники; модель лежить на грані. Пропорції фіксовані.',
  dodecahedron: '12 граней — правильні п’ятикутники; модель лежить на грані. Пропорції фіксовані.',
};

const BALL_NOTE = 'Суцільна куля. Пропорції фіксовані.';

/**
 * The shared print size: the longest of the exported model's width, depth and height. Arrow keys step by 5 mm; any
 * typed value within the limits is kept.
 */
export const printSizeField: NumericField = {
  type: 'number',
  key: 'printSizeMm',
  label: 'Найбільший габарит',
  suffix: 'мм',
  range: { min: MIN_LONGEST_DIMENSION_MM, max: MAX_LONGEST_DIMENSION_MM, increment: 5 },
};

/** "Що означає × AB?": what the reference length is and how the print size rescales everything. */
function referenceHelp(reference: string, meaning: string): Help {
  return {
    label: `Що означає × ${reference}?`,
    text:
      `${meaning} Множник задає розмір відносно ${reference}: «2 × ${reference}» — удвічі більше за ${reference}. ` +
      `Міліметри задає поле «${printSizeField.label}»: модель рівномірно масштабується так, щоб її найбільший вимір ` +
      `дорівнював цьому значенню, тому зміна множників змінює й саме ${reference}. Поточні габарити показано під переглядом.`,
  };
}

const shiftHelp: Help = {
  label: 'Як працює зміщення?',
  text:
    'Верхня основа зсувається відносно нижньої: X — уздовж AB, Y — перпендикулярно до AB. Обидва нулі дають пряме тіло. ' +
    'Висота — перпендикулярна відстань між площинами основ — не змінюється; бічне ребро AA₁ стає похилим і довшим за неї.',
};

const apexHelp: Help = {
  label: 'Як задано вершину?',
  text:
    'Зміщення вершини S відлічується від центра мас основи: X — уздовж AB, Y — перпендикулярно до AB. Висота лишається ' +
    'перпендикуляром з S до площини основи; S може лежати й поза основою.',
};

const roundShiftHelp = (moving: string): Help => ({
  label: 'Як працює зміщення?',
  text: `${moving} зсувається вздовж осі X на задану частку r. Висота h лишається перпендикуляром до основи.`,
});

const directionText =
  'Напрям зміщення відлічується від осі X проти годинникової стрілки, якщо дивитися згори: 0° — уздовж X ' +
  '(уздовж AB), 90° — уздовж Y. Від повороту камери він не залежить.';

const edgeAngleHelp: Help = {
  label: 'Як задано кути?',
  text:
    'Кут між AA₁ і основою — кут між бічним ребром AA₁, напрямленим від нижньої основи до верхньої, і площиною основи; ' +
    `інші бічні ребра йому паралельні. 90° дає пряме тіло. ${directionText} Висота не змінюється.`,
};

const apexAngleHelp: Help = {
  label: 'Як задано кути?',
  text:
    'Кут до площини основи — кут між цією площиною і відрізком від центра мас основи до вершини S; 90° ставить S ' +
    `над центром. ${directionText} Висота не змінюється.`,
};

/** The lateral edges of a prism or parallelepiped, which its height equals only while the solid is right. */
const prismHeightHelp = (solid: string): Help => ({
  label: 'Що таке висота?',
  text:
    `Перпендикулярна відстань між площинами основ ${solid}. У прямого тіла вона дорівнює бічному ребру AA₁, і поле ` +
    'називається «Висота AA₁». У похилого AA₁ довше за висоту, тому поле називається просто «Висота»; зміщення висоти ' +
    'не змінює.',
});

const pyramidHeightHelp: Help = {
  label: 'Що таке висота?',
  text:
    'Перпендикулярна відстань від вершини S до площини основи. Бічне ребро, наприклад SA, — інший відрізок: воно не ' +
    'коротше за висоту й дорівнює їй, лише коли S лежить точно над A.',
};

const roundAngleHelp = (line: string, right: string, moving: string): Help => ({
  label: 'Як задано кут?',
  text: `Кут до площини основи — кут між цією площиною і ${line}; 90° дає ${right}. ${moving} зсувається вздовж осі X. Висота h не змінюється.`,
});

const roundAngleHelps: Readonly<Record<'cylinder' | 'cone', Help>> = {
  cylinder: roundAngleHelp(
    'відрізком від центра нижньої основи до центра верхньої (йому паралельні твірні)',
    'прямий циліндр',
    'Верхня основа',
  ),
  cone: roundAngleHelp('відрізком від центра основи до вершини', 'прямий конус', 'Вершина'),
};

const triangleHelp: Help = {
  label: 'Як задано трикутник?',
  text: 'Сторонами AB і AC та кутом BAC між ними; третя сторона BC обчислюється автоматично.',
};

const parallelogramHelp: Help = {
  label: 'Як задано паралелограм?',
  text: 'Сторонами AB і AD та кутом BAD між ними; протилежні сторони рівні й паралельні: CD = AB, BC = AD.',
};

const rectangleHelp: Help = {
  label: 'Як задано прямокутник?',
  text: 'Сторонами AB і AD; усі кути прямі, протилежні сторони рівні: CD = AB, BC = AD. За AD = AB це квадрат.',
};

const rhombusHelp: Help = {
  label: 'Як задано ромб?',
  text: 'Стороною AB і кутом BAD; усі чотири сторони рівні: AD = BC = CD = AB. За кута 90° це квадрат.',
};

const trapezoidHelp: Help = {
  label: 'Як задано трапецію?',
  text:
    'AB і CD — паралельні сторони; відстань між ними — висота трапеції. Зміщення сторони CD зсуває її середину уздовж AB ' +
    'відносно середини AB. Якщо CD = AB, основа — паралелограм, а без зміщення — прямокутник.',
};

const trapezoidKindNames: Readonly<Record<TrapezoidKind, string>> = {
  general: 'трапеція',
  isosceles: 'рівнобічна трапеція',
  right: 'прямокутна трапеція',
  parallelogram: 'паралелограм (CD = AB)',
  rectangle: 'прямокутник (CD = AB)',
};

/** The special case of the trapezoid base, such as "рівнобічна трапеція"; undefined while CD or its shift is not valid. */
export const trapezoidKindName = (sideRatio: number | undefined, shiftRatio: number | undefined): string | undefined =>
  sideRatio === undefined || shiftRatio === undefined ? undefined : trapezoidKindNames[trapezoidKind(sideRatio, shiftRatio)];

// Buttons, arrow keys and the slider move ratios and offsets to multiples of 0,25; typed values keep any precision.
const RATIO_INCREMENT = 0.25;
const ratioRange: StepRange = { ...RATIO_LIMITS, increment: RATIO_INCREMENT };
const roundHeightRange: StepRange = { ...ROUND_HEIGHT_LIMITS, increment: RATIO_INCREMENT };
// The base angle moves in whole multiples of 5°.
const angleRange: StepRange = { ...BASE_ANGLE_LIMITS, increment: 5 };
const shiftRange: StepRange = { ...BASE_SHIFT_LIMITS, increment: 0.25 };
// The inclination moves in multiples of 5°, the direction in multiples of 15°, through the axes and the diagonals.
const INCLINATION_INCREMENT = 5;
const directionRange: StepRange = { ...DIRECTION_LIMITS, increment: 15 };

/** A length relative to the reference: AB, the first side of a base, or the radius r of a round solid. */
const ratioField = (key: ParameterKey, label: string, reference = 'AB'): NumericField => ({
  type: 'number',
  key,
  label,
  suffix: `× ${reference}`,
  // h/r spans the ratios' limits applied to the diameter.
  range: reference === 'r' ? roundHeightRange : ratioRange,
});

/**
 * The second side and the angle of a base built from AB along X, another side from A and the angle between them at A: AC and
 * ∠BAC of a triangle, AD and ∠BAD of a parallelogram, as the engine places A, B, C, D.
 */
const twoSidesAndAngle = (
  [side, angle]: readonly [ParameterKey, ParameterKey],
  [sideName, angleName]: readonly [string, string],
): NumericField[] => [
  ratioField(side, `Сторона ${sideName}`),
  { type: 'number', key: angle, label: `Кут ${angleName}`, suffix: '°', range: angleRange },
];

const TRIANGLE_NAMES = ['AC', 'BAC'] as const;
const PARALLELOGRAM_NAMES = ['AD', 'BAD'] as const;

const section = (
  key: string,
  title: string,
  fields: readonly ParameterField[],
  options: { help?: Help | undefined; status?: ParameterSection['status']; ownScreen?: boolean } = {},
): ParameterSection => ({
  key,
  title,
  fields,
  help: options.help,
  status: options.status,
  ownScreen: options.ownScreen,
});

/** What the sidebar shows besides the choices: the tilt input modes, and the valid values that bound the inclination. */
type PanelContext = {
  readonly tiltModes?: TiltModes | undefined;
  readonly values?: ParameterValues | undefined;
  /** The scale that turns connector settings into millimetres; the connector group needs it. */
  readonly connectorScale?: ConnectorScale | undefined;
  /** What became of a round connector's stored dimensions. */
  readonly connectorStatus?: ConnectorStatus | undefined;
  /** The feasible millimetres of the connector's fields, see `SectionRanges`. */
  readonly sectionRanges?: SectionRanges | undefined;
  /** Whether the solid's lower base cuts the chosen section plate off. */
  readonly plateClipped?: boolean | undefined;
  /** Whether the magnets' fit allowances differ from their defaults, which their reset then restores. */
  readonly magnetAllowancesChanged?: boolean | undefined;
  /** A connector replaced by the page, such as on turning a section plate on, said once among the connector's fields. */
  readonly connectorNotice?: string | undefined;
  /** Whether the section's plane is horizontal, its parts the lower and the upper one, as the request found. */
  readonly cutHorizontal?: boolean | undefined;
  /** Whether the ball's planes are being edited on the model. */
  readonly ballEditing?: boolean | undefined;
  /** The cube's section builder, which replaces its choice of a section's type. */
  readonly planeBuilder?: BuilderPanel | undefined;
};

type TiltConfig = {
  readonly title: string;
  /** The inclination's label, such as "Кут між AA₁ і основою"; "Кут до площини основи" by default. */
  readonly inclinationLabel?: string;
  readonly offsetFields: TiltGroup['fields'];
  readonly offsetHelp: Help;
  readonly angleHelp: Help;
  readonly resetLabel: string;
  readonly status: TiltGroup['status'];
};

/**
 * A displacement of an upper base or apex: optional, so its group starts collapsed. The sliders of its fields span the
 * values allowed at the current height and, for an offset, the other offset, or for the inclination, the direction.
 */
function tiltSection(
  solid: TiltSolid,
  key: string,
  config: TiltConfig,
  { tiltModes = initialTiltModes(), values = {} }: PanelContext,
): ParameterSection {
  const keys = tiltKeys[solid];
  const mode = tiltModes[solid];
  const circular = keys.direction === undefined;
  const height = values[keys.height];
  const direction = keys.direction === undefined ? DIRECTION_LIMITS.min : values[keys.direction];
  const inclination: NumericField = {
    type: 'number',
    key: keys.inclination,
    label: config.inclinationLabel ?? 'Кут до площини основи',
    suffix: '°',
    range: { ...inclinationRange(circular, height, direction), increment: INCLINATION_INCREMENT },
  };
  const angleFields: TiltGroup['fields'] =
    keys.direction === undefined
      ? [inclination]
      : [inclination, { type: 'number', key: keys.direction, label: 'Напрям зміщення', suffix: '°', range: directionRange }];
  const [first, ...rest] = config.offsetFields.map((field, index) => {
    const other = keys.offsets[1 - index];
    const range = offsetRange(circular, height, other === undefined ? undefined : values[other]);
    return { ...field, range: { ...range, increment: RATIO_INCREMENT } };
  });
  const offsetFields: TiltGroup['fields'] = [first as NumericField, ...rest];
  const group: TiltGroup = {
    type: 'tilt',
    key: `${key}-offset`,
    solid,
    mode,
    modeLabels: { offset: 'Зміщення', angle: keys.direction === undefined ? 'Кут' : 'Кути' },
    canSwitch: canSwitchTiltMode(solid, values),
    fields: mode === 'offset' ? offsetFields : angleFields,
    offsetKeys: keys.offsets,
    centredTexts:
      mode === 'offset'
        ? keys.offsets.map((offset) => [offset, '0'] as const)
        : [[keys.inclination, formatDecimal(RIGHT_INCLINATION_DEG)]],
    resetLabel: config.resetLabel,
    status: config.status,
  };
  return section(key, config.title, [group], {
    help: mode === 'offset' ? config.offsetHelp : config.angleHelp,
  });
}

/** The offsets X and Y; their ranges follow from the current values, see `tiltSection`. */
const offsetFields = ([x, y]: readonly [ParameterKey, ParameterKey]): TiltGroup['fields'] => [
  { type: 'number', key: x, label: 'Зміщення X', suffix: '× AB', range: ratioRange },
  { type: 'number', key: y, label: 'Зміщення Y', suffix: '× AB', range: ratioRange },
];

const baseTypeNames: Readonly<Record<PyramidBaseType, string>> = {
  regular: 'Правильний багатокутник',
  triangle: 'Трикутник',
  rectangle: 'Прямокутник',
  rhombus: 'Ромб',
  parallelogram: 'Паралелограм',
  trapezoid: 'Трапеція',
};

const baseNames: Readonly<Record<PrismBaseSides, string>> = {
  3: 'Рівносторонній трикутник',
  4: 'Квадрат',
  5: 'Правильний п’ятикутник',
  6: 'Правильний шестикутник',
  8: 'Правильний восьмикутник',
};

/** The keys of one solid family's base fields. */
type BaseFieldKeys = {
  readonly typeKey: 'prismBaseType' | 'pyramidBaseType';
  readonly types: readonly PyramidBaseType[];
  readonly sidesKey: 'prismBaseSides' | 'pyramidBaseSides';
  readonly triangle: readonly [side: ParameterKey, angle: ParameterKey];
  readonly rectangle: ParameterKey;
  readonly rhombus: ParameterKey;
  readonly parallelogram: readonly [side: ParameterKey, angle: ParameterKey];
  readonly trapezoid: { readonly key: string; readonly fields: readonly [ParameterKey, ParameterKey, ParameterKey] };
};

/** "Основа": the base type selector and the selected base's own fields, with help for the non-regular bases. */
function baseSection(kind: 'prism' | 'pyramid', keys: BaseFieldKeys, baseType: PyramidBaseType): ParameterSection {
  const selector: ChoiceField = {
    type: 'choice',
    key: keys.typeKey,
    label: 'Тип основи',
    options: keys.types.map((type) => ({ value: type, label: baseTypeNames[type] })),
  };
  const [side, height, shift] = keys.trapezoid.fields;
  const fields: Record<PyramidBaseType, ParameterField[]> = {
    regular: [
      {
        type: 'choice',
        key: keys.sidesKey,
        label: 'Багатокутник',
        options: PRISM_BASE_SIDES.map((sides) => ({ value: sides, label: baseNames[sides] })),
      },
    ],
    triangle: twoSidesAndAngle(keys.triangle, TRIANGLE_NAMES),
    // A rectangle's angle is 90° and a rhombus's sides are equal: neither has the field that would make it another parallelogram.
    rectangle: [ratioField(keys.rectangle, 'Сторона AD')],
    rhombus: [{ type: 'number', key: keys.rhombus, label: 'Кут BAD', suffix: '°', range: angleRange }],
    parallelogram: twoSidesAndAngle(keys.parallelogram, PARALLELOGRAM_NAMES),
    trapezoid: [
      {
        type: 'trapezoid',
        key: keys.trapezoid.key,
        fields: [
          ratioField(side, 'Сторона CD'),
          // The trapezoid's height: its feet on AB and CD are not named points.
          ratioField(height, 'Відстань між AB і CD'),
          { type: 'number', key: shift, label: 'Зміщення сторони CD', suffix: '× AB', range: shiftRange },
        ],
      },
    ],
  };
  const help: Record<PyramidBaseType, Help | undefined> = {
    regular: undefined,
    triangle: triangleHelp,
    rectangle: rectangleHelp,
    rhombus: rhombusHelp,
    parallelogram: parallelogramHelp,
    trapezoid: trapezoidHelp,
  };
  return section(`${kind}-base`, 'Основа', [selector, ...fields[baseType]], { help: help[baseType] });
}

const prismBaseKeys: BaseFieldKeys = {
  typeKey: 'prismBaseType',
  types: PRISM_BASE_TYPES,
  sidesKey: 'prismBaseSides',
  triangle: ['prismTriangleSideRatio', 'prismTriangleAngleDeg'],
  rectangle: 'prismRectangleSideRatio',
  rhombus: 'prismRhombusAngleDeg',
  parallelogram: ['prismParallelogramSideRatio', 'prismParallelogramAngleDeg'],
  trapezoid: {
    key: 'prismTrapezoid',
    fields: ['prismTrapezoidSideRatio', 'prismTrapezoidHeightRatio', 'prismTrapezoidShiftRatio'],
  },
};

const pyramidBaseKeys: BaseFieldKeys = {
  typeKey: 'pyramidBaseType',
  types: PYRAMID_BASE_TYPES,
  sidesKey: 'pyramidBaseSides',
  triangle: ['pyramidTriangleSideRatio', 'pyramidTriangleAngleDeg'],
  rectangle: 'pyramidRectangleSideRatio',
  rhombus: 'pyramidRhombusAngleDeg',
  parallelogram: ['pyramidParallelogramSideRatio', 'pyramidParallelogramAngleDeg'],
  trapezoid: {
    key: 'pyramidTrapezoid',
    fields: ['pyramidTrapezoidSideRatio', 'pyramidTrapezoidHeightRatio', 'pyramidTrapezoidShiftRatio'],
  },
};

const sideAMeaning = 'AB — сторона основи.';

// A cut's position and its distance from the axis move in steps of 5 percentage points; a typed value between them is kept.
const SECTION_PERCENT_INCREMENT = 5;

const sectionNames: Readonly<Record<SectionChoice, string>> = {
  none: 'Без перерізу',
  'parallel-to-bases': 'Паралельно основам',
  vertical: 'Вертикальний',
  oblique: 'Похилий',
  horizontal: 'Горизонтальний',
  'axis-parallel': 'Паралельно осі',
  'shared-generatrix': 'Через спільну твірну',
  'oblique-apex': 'Через вершину',
  inclined: 'Похилий',
};

const CONE_PLATE_HELP =
  'Січна пластина — окрема пласка деталь, що показує переріз. Із фігури вирізається шар завтовшки з пластину, ' +
  'посередині якого лежить площина перерізу; товщина вимірюється перпендикулярно до площини. Частини не зсуваються й не ' +
  'масштабуються, тож складена модель — це та сама фігура, а пластина виступає за її поверхню на заданий виступ. Дві ' +
  'грані пластини перетинають фігуру по різних перерізах, з різними розмірами й центрами. Контур пластини — прямокутник у ' +
  'площині перерізу навколо всього вирізаного шару, із заокругленими кутами.\n\n' +
  'Товщина обмежена так, щоб кожна частина лишалася не тоншою за 1,2 мм. Пластина з кріпленням друкується разом із ' +
  'частинами як третій об’єкт.';

const APEX_PLATE_HELP =
  'Площина проходить через вершину, тож шар пластини забирає вершину з обох частин: їхні грані біля пластини вже не ' +
  'трикутники, а вершина опиняється всередині пластини.';

const BALL_PLATE_HELP =
  'Якщо шар пластини містить центр кулі, куля найширша саме всередині пластини: контур пластини охоплює весь екватор, хоча ' +
  'обидві грані менші за нього.';

const CYLINDER_PLATE_HELP =
  'Якщо шар пластини містить вісь циліндра, циліндр найширший саме всередині пластини, і контур охоплює цю ширину. Похилий ' +
  'переріз може зачіпати основи, тож грані пластини не завжди є повними еліпсами. Поворотне з’єднання з пластиною ' +
  'недоступне.';

const withPlateHelp = (help: Help, throughApex = false, extra?: string): Help => ({
  ...help,
  text: [help.text, CONE_PLATE_HELP, ...(throughApex ? [APEX_PLATE_HELP] : []), ...(extra === undefined ? [] : [extra])].join(
    '\n\n',
  ),
});

const plateThicknessWindow: StepRange = { ...SECTION_PLATE_THICKNESS_LIMITS, increment: PLATE_THICKNESS_INCREMENT_MM };
const plateMarginRange: StepRange = { ...SECTION_PLATE_MARGIN_LIMITS, increment: PLATE_MARGIN_INCREMENT_MM };

const ballSectionHelp: Help = {
  label: 'Як задано переріз?',
  text:
    'Переріз кулі площиною — круг. «Додати переріз» ставить площину через центр O: зміщення 0 % ділить кулю на дві ' +
    'півкулі. Зміщення s — відстань від O до площини у відсотках радіуса кулі R (не діаметра): додатне піднімає ' +
    'площину, від’ємне — опускає. Радіус перерізу — √(R² − s²): за s = ±R/2 (±50 %) він дорівнює √3/2·R.\n\n' +
    'Частини експортуються окремими об’єктами в одному масштабі; розсування змінює лише перегляд. Межі ±80 % відсувають ' +
    'площину від полюсів, але не гарантують, що тонку частину вдасться надрукувати.',
};

const BALL_SECOND_CUT_HELP =
  'Другий переріз паралельний першому, і кожен задано зміщенням від центра всієї кулі, тож куля ділиться на три частини: ' +
  'нижню, середню й верхню. Перерізи можуть лежати по різні боки від центра, з одного боку або один — через центр; ' +
  'середня частина має бути не тоншою за десяту частину діаметра. Кріплення однакове на обох перерізах, а для середньої ' +
  'частини враховано обидва.';

const connectorNames: Readonly<Record<ConnectorChoice, string>> = {
  none: 'Без кріплення',
  dovetail: 'Ластівчин хвіст',
  plug: 'Виступ і отвір',
  dowel: 'Знімні штифти',
  twist: 'Поворотне з’єднання',
  magnet: 'Магнітні гнізда',
};

/** How magnet pockets work, with the practical notes their fit depends on. */
const magnetHelp = (plated: boolean): Help => ({
  label: 'Як працюють магнітні гнізда?',
  text:
    'Кожна пара — два глухі гнізда на одній осі, по одному в кожній частині, тож N пар потребують 2N магнітів. Розміри ' +
    'магнітів — справжні міліметри друку: вони не змінюються разом із розміром моделі.\n\n' +
    'Гнізда розміщуються автоматично: подалі від краю перерізу й рівномірно навколо його середини. Усе гніздо разом із 2 мм ' +
    'матеріалу навколо й під дном має вміститися в обидві частини, а не лише його отвір. Невелика фаска на вході ' +
    'полегшує вставлення магніту.' +
    (plated
      ? '\n\nЗ січною пластиною гнізда є лише у двох частинах, а пластина лишається суцільною між ними: магніти тягнуть ' +
        'одне одного крізь неї, тож тонша пластина тримає краще.'
      : '') +
    '\n\nЦе стартові значення для пробного друку. Перевірка геометрії не гарантує сили притягання чи надійності: це ' +
    'залежить від магнітів, відстані між ними, матеріалу, налаштувань слайсера й клею.\n\n' +
    'Спершу надрукуйте маленький пробний зразок гнізда. Перевірте полярність кожної пари, перш ніж закріпити магніти. У ' +
    'гнізда із зазором вклейте магніти відповідним клеєм; магніт має сидіти врівень із гранню або трохи глибше. У ' +
    'слайсері перегляньте стінки й нижні шари навколо гнізд.',
});

const CONNECTOR_PROFILE_NAMES: Readonly<Record<ConnectorProfile, string>> = {
  circle: 'Круг',
  triangle: 'Трикутник',
  square: 'Квадрат',
  hexagon: 'Шестикутник',
  'flatted-circle': 'Круг зі зрізаним боком',
};

// A dovetail's dimensions move in steps of 0,25 mm, clearances in 0,05 mm, a round connector's as the engine's defaults are
// rounded; typed values between the steps are kept.
const DIMENSION_INCREMENT_MM = 0.25;
const dovetailClearanceRange: StepRange = { ...DOVETAIL_CLEARANCE_LIMITS, increment: 0.05 };
const diametralClearanceRange: StepRange = { ...DIAMETRAL_CLEARANCE_LIMITS, increment: 0.05 };

const BOUNDS_HELP =
  'Межі повзунків залежать від моделі, положення перерізу та інших розмірів кріплення: вони зберігають мінімальні ' +
  'товщини стінок і довжини робочих ділянок. Ці межі означають лише, що кріплення можна побудувати; міцність і ' +
  'зручність посадки перевіряє пробний друк.';

const dovetailHelp: Help = {
  label: 'Як працює кріплення?',
  text:
    'На нижній частині є виступ, у верхній — паз. Щоб скласти модель, насуньте верхню частину вздовж перерізу до ' +
    'упора. Для розбирання посуньте її назад. Похилі боки під кутом 45° утримують половинки від роз’єднання ' +
    'перпендикулярно до перерізу, але не блокують зворотне зсування.\n\n' +
    'Висота визначає, наскільки виступ піднімається над перерізом. Довжина вимірюється вздовж напряму насування. ' +
    'Зазор — заданий у моделі проміжок між відповідними поверхнями виступу й паза.\n\n' +
    BOUNDS_HELP,
};

const plugHelp: Help = {
  label: 'Як працює кріплення?',
  text:
    'Виступ друкується разом із нижньою половинкою та входить в отвір верхньої. Частини з’єднують і розбирають ' +
    'рухом перпендикулярно до перерізу.\n\n' +
    'Висота виступу визначає, наскільки він заходить у верхню частину. Отвір має додаткові 0,3 мм глибини, щоб його ' +
    'дно не заважало зімкнути половинки.\n\n' +
    'Збільшення діаметра отвору визначає, наскільки отвір ширший за виступ. Наприклад, для виступу діаметром 5 мм ' +
    'значення 0,2 мм дає отвір діаметром 5,2 мм.\n\n' +
    BOUNDS_HELP,
};

const dowelHelp: Help = {
  label: 'Як працює кріплення?',
  text:
    'Штифти друкуються окремо та вставляються в отвори обох половинок. Їх можна вийняти або замінити.\n\n' +
    'Поле довжини задає повну довжину штифта. Номінально в кожну половинку входить половина цієї довжини. Кожен ' +
    'отвір має додаткові 0,3 мм глибини, тому штифт може трохи зміщуватися вздовж осі.\n\n' +
    'Розміри отворів нижньої та верхньої частин налаштовуються окремо. Наприклад, для штифта діаметром 5 мм ' +
    'збільшення діаметра отвору на 0,2 мм дає отвір діаметром 5,2 мм.\n\n' +
    BOUNDS_HELP,
};

const twistHelp: Help = {
  label: 'Як працює кріплення?',
  text:
    'Вставте частини, поверніть до упору. Для розбирання поверніть назад і роз’єднайте. З’єднання не має окремого фіксатора від ' +
    'зворотного повороту.\n\n' +
    'Якщо дивитися зверху, верхню частину вставляють повернутою на 45° за годинниковою стрілкою від зібраного положення, а потім ' +
    'повертають проти годинникової стрілки до упору. Одне вушко ширше за два інші, тому частини сходяться лише в одному положенні. ' +
    'Виступи гнізда під вушками не дають роз’єднати частини прямо.\n\n' +
    'Нижня частина друкується на основі, кріпленням угору; низ вушок — короткі пласкі нависання. Верхня друкується перерізом на ' +
    'столі: виступи гнізда — перші шари, а склепіння скошене під 45°.\n\n' +
    'Розміри шийки, головки й вушок — пробні, а не перевірена міцність. Спершу надрукуйте пробне з’єднання: воно має те саме ' +
    'кріплення в малих тримачах, і масштабувати його не можна.\n\n' +
    BOUNDS_HELP,
};

const TWIST_SCALE_NOTE =
  'Показано фактичний розмір. Спочатку його визначає місце в обох частинах; заданий вручну зберігається, поки вміщується. ' +
  'Розмір і зазори задано в міліметрах і не змінюються разом із моделлю.';

const VERTICAL_PRINT_NOTE =
  'Вісь кріплення горизонтальна, а частини у файлі стоять вертикально, тому виступи й отвори можуть потребувати ' +
  'підтримок або іншої орієнтації в слайсері.';

/** How a dovetail along a vertical or inclined slide is assembled, for each entrance; neither entrance makes it a latch. */
const VERTICAL_DOVETAIL_MOTION: Readonly<Record<DovetailEntrance, string>> = {
  standard:
    'Паз відкритий угорі та закінчується упором унизу. Щоб скласти модель, опустіть половинку з виступом уздовж паза ' +
    'до упора. Для розбирання утримуйте половинку з пазом і підніміть половинку з виступом. У такому положенні її вага ' +
    'притискає виступ до нижнього упора.',
  opposite:
    'Паз відкритий унизу та закінчується упором угорі. Щоб скласти модель, підніміть половинку з виступом уздовж паза ' +
    'знизу до упора. Для розбирання утримуйте половинку з пазом і опустіть половинку з виступом. У такому положенні її ' +
    'вага тягне виступ із паза, тож модель треба тримати або покласти.',
};

const verticalDovetailHelp = (entrance: DovetailEntrance): Help => ({
  label: 'Як працює кріплення?',
  text:
    `${VERTICAL_DOVETAIL_MOTION[entrance]}\n\n` +
    'Виступ — на частині 1, паз — у частині 2. Похилі боки під кутом 45° утримують половинки від роз’єднання ' +
    'перпендикулярно до перерізу, але це не замок: половинки роз’єднаються, якщо утримувати іншу або перевернути модель.\n\n' +
    'Висота визначає, наскільки виступ виходить за переріз. Довжина вимірюється вертикально, вздовж паза. Зазор — ' +
    'заданий у моделі проміжок між відповідними поверхнями виступу й паза.\n\n' +
    BOUNDS_HELP,
});

/** What every connector through a shared generatrix adds: one at each plane, apart from each other in the middle part. */
const LINKED_CONNECTOR_NOTE =
  'Біля кожної площини стоїть своє кріплення з тими самими налаштуваннями, підігнане до її перерізу. Їхні отвори й пази ' +
  'в середній частині мають лишатися щонайменше на 1,2 мм від інших граней і одне від одного; інакше модель не ' +
  'створюється й пояснюється чому.';

/** The connectors of planes through a shared generatrix: the middle part against each outer part. */
const linkedConnectorHelps = (entrance: DovetailEntrance): Record<Exclude<ConnectorChoice, 'none'>, Help> => ({
  dovetail: {
    label: 'Як працює кріплення?',
    text:
      `${VERTICAL_DOVETAIL_MOTION[entrance]}\n\n` +
      'Виступи — на середній частині, пази — у відрізаних частинах. Похилі боки під кутом 45° утримують частини від ' +
      'роз’єднання перпендикулярно до перерізу, але це не замок.\n\n' +
      `${LINKED_CONNECTOR_NOTE}\n\n${BOUNDS_HELP}`,
  },
  plug: {
    label: 'Як працює кріплення?',
    text:
      'Виступи друкуються разом із середньою частиною та входять в отвори відрізаних частин. Кожну частину з’єднують і ' +
      'розбирають рухом перпендикулярно до її перерізу. Отвір має додаткові 0,3 мм глибини, щоб його дно не заважало ' +
      `зімкнути частини.\n\n${VERTICAL_PRINT_NOTE}\n\n${LINKED_CONNECTOR_NOTE}\n\n${BOUNDS_HELP}`,
  },
  dowel: {
    label: 'Як працює кріплення?',
    text:
      'Штифти друкуються окремо та вставляються в отвори середньої й відрізаної частини. Поле довжини задає повну довжину ' +
      'штифта; номінально в кожну частину входить половина. Збільшення діаметра отворів середньої та відрізаних частин ' +
      `налаштовуються окремо.\n\n${VERTICAL_PRINT_NOTE}\n\n${LINKED_CONNECTOR_NOTE}\n\n${BOUNDS_HELP}`,
  },
  twist: twistHelp,
  magnet: {
    ...magnetHelp(false),
    text: `${magnetHelp(false).text}\n\n${LINKED_CONNECTOR_NOTE}`,
  },
});

const OBLIQUE_PRINT_NOTE =
  'Вісь кріплення перпендикулярна до нахиленої площини, а кожна частина у файлі стоїть на своїй плоскій грані, тому ' +
  'виступи й отвори можуть потребувати підтримок або іншої орієнтації в слайсері.';

const OBLIQUE_DOVETAIL_MOTION: Readonly<Record<DovetailEntrance, string>> = {
  standard:
    'Виступ — на частині 1, паз — у частині 2. Паз відкритий угорі схилу площини й закінчується упором унизу. Щоб скласти ' +
    'модель, насуньте частину 1 уздовж площини вниз по схилу до упора. Для розбирання утримуйте частину 2 й посуньте ' +
    'частину 1 вгору по схилу.\n\n' +
    'Рух іде вздовж нахиленої площини, а не обов’язково вертикально. Коли модель стоїть прямо, вага частини 1 має складову ' +
    'вниз по схилу, але це не замок і не гарантія посадки без тертя.',
  opposite:
    'Виступ — на частині 1, паз — у частині 2. Паз відкритий унизу схилу площини й закінчується упором угорі. Щоб скласти ' +
    'модель, насуньте частину 1 уздовж площини вгору по схилу до упора. Для розбирання утримуйте частину 2 й посуньте ' +
    'частину 1 вниз по схилу.\n\n' +
    'Рух іде вздовж нахиленої площини, а не обов’язково вертикально. Коли модель стоїть прямо, вага частини 1 тягне її вниз ' +
    'по схилу, до входу, тож модель треба тримати або покласти; це не замок.',
};

const obliqueDovetailHelp = (entrance: DovetailEntrance): Help => ({
  label: 'Як працює кріплення?',
  text:
    `${OBLIQUE_DOVETAIL_MOTION[entrance]} Похилі боки під кутом 45° утримують половинки від ` +
    'роз’єднання перпендикулярно до перерізу.\n\n' +
    'Висота визначає, наскільки виступ виходить за переріз. Довжина вимірюється вздовж паза. Зазор — заданий у моделі ' +
    'проміжок між відповідними поверхнями виступу й паза.\n\n' +
    OBLIQUE_PRINT_NOTE +
    '\n\n' +
    BOUNDS_HELP,
});

const numberedPlugHelp = (printNote: string): Help => ({
  label: 'Як працює кріплення?',
  text:
    'Виступ друкується разом із частиною 1 та входить в отвір частини 2. Частини з’єднують і розбирають рухом ' +
    'перпендикулярно до перерізу.\n\n' +
    'Висота виступу визначає, наскільки він заходить у частину 2. Отвір має додаткові 0,3 мм глибини, щоб його дно не ' +
    'заважало зімкнути половинки.\n\n' +
    'Збільшення діаметра отвору визначає, наскільки отвір ширший за виступ. Наприклад, для виступу діаметром 5 мм ' +
    'значення 0,2 мм дає отвір діаметром 5,2 мм.\n\n' +
    printNote +
    '\n\n' +
    BOUNDS_HELP,
});

const numberedDowelHelp = (printNote: string): Help => ({
  label: 'Як працює кріплення?',
  text:
    'Штифти друкуються окремо та вставляються в отвори обох половинок. Їх можна вийняти або замінити.\n\n' +
    'Поле довжини задає повну довжину штифта. Номінально в кожну половинку входить половина цієї довжини. Кожен ' +
    'отвір має додаткові 0,3 мм глибини, тому штифт може трохи зміщуватися вздовж осі.\n\n' +
    'Розміри отворів частин 1 і 2 налаштовуються окремо. Наприклад, для штифта діаметром 5 мм збільшення діаметра ' +
    'отвору на 0,2 мм дає отвір діаметром 5,2 мм.\n\n' +
    printNote +
    '\n\n' +
    BOUNDS_HELP,
});

const BOX_PRINT_NOTE =
  'Кожна частина у файлі лежить на плоскій грані, яка її утримує: на залишку основи, на іншій грані або на площині ' +
  'перерізу. Вісь кріплення перпендикулярна до перерізу, тож виступи, пази й отвори можуть потребувати підтримок або іншої ' +
  'орієнтації в слайсері.';

/** A box's connector helps: by the parts' place for a horizontal plane, by their numbers for any other. */
const boxHelps = (horizontal: boolean, entrance: DovetailEntrance): Record<Exclude<ConnectorChoice, 'none'>, Help> =>
  horizontal
    ? {
        dovetail: { ...dovetailHelp, text: `${dovetailHelp.text}\n\n${BOX_PRINT_NOTE}` },
        plug: { ...plugHelp, text: `${plugHelp.text}\n\n${BOX_PRINT_NOTE}` },
        dowel: { ...dowelHelp, text: `${dowelHelp.text}\n\n${BOX_PRINT_NOTE}` },
        twist: twistHelp,
        magnet: magnetHelp(false),
      }
    : {
        dovetail: obliqueDovetailHelp(entrance),
        plug: numberedPlugHelp(BOX_PRINT_NOTE),
        dowel: numberedDowelHelp(BOX_PRINT_NOTE),
        twist: twistHelp,
        magnet: magnetHelp(false),
      };

const CONE_PRINT_NOTE =
  'Верхня частина звужується, тому ближче до вершини кріплення вміщується гірше: повзунки враховують усю глибину отвору ' +
  'чи паза, а не лише переріз. У файлі зрізаний конус стоїть на основі, а менший конус — на площині перерізу, вершиною ' +
  'догори, тому його отвори й паз відкриваються до столу. Їхні склепіння можуть потребувати підтримок або іншої ' +
  'орієнтації в слайсері.';

const withConeNote = (help: Help): Help => ({ ...help, text: `${help.text}\n\n${CONE_PRINT_NOTE}` });

const CONE_PLATE_PRINT_NOTE =
  'У файлі зрізаний конус стоїть на основі, а менший конус — на грані біля пластини, вершиною догори, тож його отвори чи ' +
  'паз відкриваються до столу й можуть потребувати підтримок. Пластина з отворами або без кріплення лежить пласко. З ' +
  'виступами на обох гранях вона стоїть на ребрі, виступами вздовж висоти друку: додайте кайму (brim) і перевірте в ' +
  'слайсері, чи потрібні підтримки.';

const CYLINDER_PLATE_PRINT_NOTE =
  'У файлі нижня частина стоїть на нижній основі, а верхня перевернута на верхню, тож отвори чи пази обох частин ' +
  'відкриваються догори. Пластина з отворами або без кріплення лежить пласко. З виступами на обох гранях вона стоїть на ' +
  'ребрі, виступами вздовж висоти друку: додайте кайму (brim) і перевірте в слайсері, чи потрібні підтримки.';

const EXPLODED_PLATE_NOTE = 'Розсунутий перегляд лише показує деталі окремо вздовж нормалі до пластини; це не напрям складання.';

const BALL_PLATE_PRINT_NOTE =
  'У файлі кожна частина кулі без виступу лежить гранню біля пластини на столі, тож склепіння її отворів чи паза можуть ' +
  'потребувати підтримок. Пластина з отворами або без кріплення лежить пласко. З виступами на обох гранях вона стоїть на ребрі, ' +
  'виступами вздовж висоти друку: додайте кайму (brim) і перевірте в слайсері, чи потрібні підтримки.';

const NUMBERED_PLATE_PRINT_NOTE =
  'У файлі частини стоять так само, як без пластини, а вісь кріплення лежить уздовж нормалі до перерізу, тож отвори й ' +
  'пази можуть потребувати підтримок або іншої орієнтації в слайсері. Пластина з отворами або без кріплення лежить ' +
  'пласко. З виступами на обох гранях вона стоїть на ребрі, виступами вздовж висоти друку: додайте кайму (brim) і ' +
  'перевірте в слайсері, чи потрібні підтримки.';

/** The parts' names beside a plate: below and above it on a cut parallel to the base, by number on any other. */
const plateParts = (numbered: boolean) =>
  numbered
    ? { both: 'частинах 1 і 2', first: 'частиною 1', firstOf: 'частини 1', second: 'частини 2', into: 'частину 2' }
    : {
        both: 'нижній і верхній частинах',
        first: 'нижньою частиною',
        firstOf: 'нижньої частини',
        second: 'верхньої частини',
        into: 'верхню частину',
      };

const plateDovetailHelp = (numbered: boolean, entrance: DovetailEntrance, printNote: string): Help => ({
  label: 'Як працює кріплення?',
  text:
    `Виступи друкуються на обох гранях січної пластини, пази — у ${plateParts(numbered).both}. Обидва пази відкриті з ` +
    `${numbered ? `обраного боку — ${entrance === 'standard' ? 'угорі' : 'внизу'} — ` : 'того самого боку '}й закінчуються ` +
    'упором з протилежного. Утримуючи пластину, насуньте кожну частину вздовж пластини до упора; знімаються частини ' +
    'незалежно одна від одної, зворотним зсуванням. Похилі боки під кутом 45° не дають частинам відійти від пластини ' +
    'перпендикулярно до неї, але не блокують зсування.\n\n' +
    `${EXPLODED_PLATE_NOTE}\n\n` +
    'Висота, довжина й зазор спільні для обох виступів, і повзунки враховують обидва пази разом. Довжина вимірюється ' +
    'вздовж напряму насування.\n\n' +
    `${printNote}\n\n${BOUNDS_HELP}`,
});

const platePlugHelp = (numbered: boolean, printNote: string): Help => {
  const names = plateParts(numbered);
  return {
    label: 'Як працює кріплення?',
    text:
      `Виступ друкується разом із ${names.first}, проходить крізь отвір пластини й входить у глухий отвір ${names.second}. ` +
      `Над ${names.first} він має висоту, що дорівнює товщині пластини плюс заглибленню; поле задає саме заглиблення у ` +
      `${names.into}. Глухий отвір має додаткові 0,3 мм глибини.\n\n` +
      `Отвір пластини наскрізний, із тим самим збільшенням діаметра, що й отвір ${names.second}. Частини й пластину ` +
      'з’єднують і розбирають рухом перпендикулярно до перерізу.\n\n' +
      `${EXPLODED_PLATE_NOTE}\n\n${printNote}\n\n${BOUNDS_HELP}`,
  };
};

const plateDowelHelp = (numbered: boolean, printNote: string): Help => ({
  label: 'Як працює кріплення?',
  text:
    'Штифти друкуються окремо, проходять крізь отвори пластини й входять у глухі отвори обох частин. Поле задає довжину ' +
    `в частинах — суму заглиблень у ${numbered ? 'частини 1 і 2' : 'нижню й верхню'}; повна довжина штифта більша на ` +
    'товщину пластини. Кожен глухий отвір має додаткові 0,3 мм глибини.\n\n' +
    'Отвори пластини мають більше з двох збільшень діаметра: так штифт вільно проходить крізь неї, а посадку визначають ' +
    'отвори частин.\n\n' +
    `${EXPLODED_PLATE_NOTE}\n\n${printNote}\n\n${BOUNDS_HELP}`,
});

const ENTRY_NOTCH_NOTE = 'У звуженій верхній частині може бути помітна виїмка для входу в паз.';

const CONE_VERTICAL_DOVETAIL_MOTION: Readonly<Record<DovetailEntrance, string>> = {
  standard:
    'Щоб скласти модель, опустіть частину з виступом уздовж паза до упора. Для розбирання утримуйте частину з пазом і ' +
    'підніміть частину з виступом. Паз відкритий угорі, упор — унизу; рух вертикальний, також у похилого конуса.\n\n' +
    ENTRY_NOTCH_NOTE,
  opposite:
    'Щоб скласти модель, підніміть частину з виступом уздовж паза знизу до упора. Для розбирання утримуйте частину з пазом і ' +
    'опустіть частину з виступом. Паз відкритий унизу, біля основи, упор — угорі; рух вертикальний, також у похилого конуса. ' +
    'Вага частини з виступом тягне її з паза, тож модель треба тримати або покласти.',
};

const coneVerticalDovetailHelp = (entrance: DovetailEntrance): Help => ({
  label: 'Як працює кріплення?',
  text:
    `${CONE_VERTICAL_DOVETAIL_MOTION[entrance]}\n\n` +
    'Виступ — на частині 1, паз — у частині 2. Похилі боки під кутом 45° утримують половинки від роз’єднання ' +
    'перпендикулярно до перерізу, але це не замок: половинки роз’єднаються, якщо утримувати іншу або перевернути модель.\n\n' +
    'Висота визначає, наскільки виступ виходить за переріз. Довжина вимірюється вертикально, вздовж паза. Зазор — ' +
    'заданий у моделі проміжок між відповідними поверхнями виступу й паза.\n\n' +
    BOUNDS_HELP,
});

const CONE_VERTICAL_NOTE =
  'Конус звужується догори, а порожнина перетинає різні висоти й іде до вигнутої поверхні, тому повзунки враховують ' +
  'увесь її об’єм, а не лише вхід. ';

const BALL_PRINT_NOTE =
  'Куля вигинається всередину навколо отвору чи паза, тому повзунки враховують увесь їхній об’єм, а не лише вхід. У файлі ' +
  'частини лежать перерізом на столі, якщо він вільний. Частина, більша за півкулю, розширюється над столом, а склепіння ' +
  'отворів і паза можуть потребувати підтримок.';

const PROTRUDING_ON_BALL_NOTE =
  'Частина з виступом розміщена перерізом догори. Перед друком налаштуйте підтримки під її округлою поверхнею.';

const withBallNote = (help: Help): Help => ({ ...help, text: `${help.text}\n\n${BALL_PRINT_NOTE}` });

const SCALE_NOTE =
  'Показано фактичні розміри для поточного масштабу моделі. Розміри кріплення змінюються разом із найбільшим габаритом.';
const ROUND_SCALE_NOTE =
  'Показано фактичні розміри кріплення. Спочатку їх визначає місце в обох частинах; задані вручну змінюються разом із ' +
  'найбільшим габаритом, а якщо вже не вміщуються, зменшуються автоматично.';
// A hole is the pin's outline moved outwards, whatever its shape; the circle's help above says it in diameters.
const PROFILE_CLEARANCE_HELP =
  'Отвір має той самий контур, що й кріплення, зсунутий назовні на половину значення збільшення, тому кожна грань отримує ' +
  'однаковий зазор, а кути отвору лишаються гострими й не зменшують його.';
const TRIAL_VALUES_HELP =
  'Початкові збільшення отворів — лише орієнтир для пробного друку, а не перевірене налаштування принтера чи матеріалу.';
const CLEARANCE_NOTE = 'Значення 0,4 мм дає зазор 0,2 мм з кожного боку.';

/** What one connector of this profile leaves free; a pair of different sizes leaves one position, whatever the profile. */
const countNote = (profile: ConnectorProfile): string => {
  const pair = 'Два кріплення різного розміру задають їхнє взаємне положення.';
  if (profile === 'circle')
    return 'Одне кругле кріплення дозволяє повертати половинки. Два кріплення різного діаметра задають їхнє взаємне положення.';
  if (profile === 'flatted-circle')
    return 'Зрізаний бік допускає лише одне положення половинок уже за одного кріплення. Невеликий люфт через зазор нормальний.';
  const turns = { triangle: '120°', square: '90°', hexagon: '60°' }[profile];
  return `Одне таке кріплення дозволяє складати половинки з поворотом на ${turns}. ${pair}`;
};

/** What the nominal size of a profile measures: never a side or the width across flats. */
const sizeNote = (profile: ConnectorProfile): string | undefined => {
  if (profile === 'circle') return undefined;
  if (profile === 'flatted-circle') return 'Розмір — діаметр вихідного кола, з якого зрізано один бік.';
  return profile === 'square'
    ? 'Розмір — діаметр описаного кола, тобто діагональ квадрата.'
    : 'Розмір — діаметр описаного кола, а не довжина сторони.';
};

/** A millimetre value for the linked lines; "—" while the setting it follows is not valid. */
const millimetres = (value: number | undefined): string =>
  value === undefined ? '— мм' : `${formatDecimal(Math.round(value * 1000) / 1000)} мм`;

/**
 * "Кріплення", after the section's own group: the connector's type and the settings of the chosen one. Settings stored
 * as multipliers or percentages are shown in millimetres at the current scale, with their linked dimensions on one
 * line each: the dovetail's widths, a pair's second diameter, a dowel's insertion into each part. Shown while a section
 * is chosen; a connector is optional, so its state is summarised.
 */
function connectorSection(
  kind: 'cylinder' | 'cone' | 'ball' | BoxSolid,
  choices: ParameterChoices,
  context: PanelContext,
): ParameterSection[] {
  const keys = sectionKeys[kind];
  const scale = context.connectorScale ?? connectorScaleOf(kind, context.values ?? {}, undefined, choices);
  if (keys === undefined || scale === undefined || activeSection(kind, choices) === undefined) return [];
  const chosen = choices[keys.connector];
  const values = context.values ?? {};
  const offersTwist = twistAvailable(kind, choices, values);
  // Through a section plate the pins also cross its thickness, which their fields leave out.
  const plated = plateChosen(kind, choices);
  const plateThickness = plated && keys.plate !== undefined ? values[keys.plate.thickness] : undefined;
  const selector: ChoiceField = {
    type: 'choice',
    key: keys.connector,
    label: 'Тип кріплення',
    options: (['none', 'dovetail', 'plug', 'dowel', 'twist', 'magnet'] as const).map((value) => ({
      value,
      label: connectorNames[value],
      ...(value === 'twist' && !offersTwist ? { disabled: true } : {}),
    })),
  };
  const { dovetail, round } = keys;
  const cut = activeSection(kind, choices) as CutType;
  // Only a parallel cut has a lower and an upper part wherever it runs, and a box's horizontal plane; the others number theirs.
  const boxHorizontal = isBoxSolid(kind) && context.cutHorizontal === true;
  const numbered = isBoxSolid(kind) ? !boxHorizontal : cut !== 'parallel-to-bases' && cut !== 'horizontal';
  const units = connectorUnits(scale, chosen === 'dowel' ? 'dowel' : 'plug');
  const fittedToSection = chosen === 'plug' || chosen === 'dowel' || chosen === 'twist';
  /** The feasible range that the request computed; the calibration window, or nothing, until it can. */
  const rangeOf = (key: ParameterKey, increment: number, fallback?: StepRange): StepRange | undefined => {
    const interval = context.sectionRanges?.[key];
    return interval === undefined ? fallback : physicalRange(interval, increment);
  };
  /** A stored multiplier or percentage shown in millimetres, over its feasible range. */
  const millimetreField = (key: ScaledConnectorKey, label: string, increment = DIMENSION_INCREMENT_MM): NumericField => ({
    type: 'number',
    key,
    label,
    suffix: '',
    unit: units[key],
    range: rangeOf(key, increment),
    ...(fittedToSection ? { editsRoundConnector: true } : {}),
  });
  const clearanceField = (key: ParameterKey, label: string, window: StepRange): NumericField => ({
    type: 'number',
    key,
    label,
    suffix: '',
    range: rangeOf(key, window.increment, window),
    ...(fittedToSection ? { editsRoundConnector: true } : {}),
  });
  const shown = (key: ScaledConnectorKey) => {
    const value = values[key];
    return value === undefined ? undefined : value * units[key];
  };
  const note = (key: string, text: string): NoteField => ({ type: 'note', key: `${kind}-${key}`, text });
  const scaleNote = note('connector-scale', SCALE_NOTE);
  const height = shown(dovetail.size);
  const pair = choices[round.count] === 2;
  const diameter = shown(round.diameter);
  const profile = choices[round.profile];
  const circular = profile === 'circle';
  const pinName = chosen === 'plug' ? 'виступу' : 'штифта';
  const diameterLabel =
    profile === 'flatted-circle'
      ? 'Діаметр вихідного кола, мм'
      : circular
        ? `Діаметр ${pinName}, мм`
        : 'Діаметр описаного кола, мм';
  const enlargement = circular ? 'Збільшення діаметра' : 'Збільшення';
  const unavailable = context.connectorStatus?.unavailable;
  const corrections = (context.connectorStatus?.corrections ?? []).map(
    (text, index): NoteField => ({ ...note(`connector-correction-${index}`, text), tone: 'status' }),
  );
  const size = sizeNote(profile);
  const profileField: ChoiceField = {
    type: 'choice',
    key: round.profile,
    label: 'Профіль',
    options: CONNECTOR_PROFILES.map((value) => ({ value, label: CONNECTOR_PROFILE_NAMES[value] })),
  };
  const countField: ChoiceField = {
    type: 'choice',
    key: round.count,
    label: 'Кількість',
    options: [
      { value: 1, label: '1' },
      { value: 2, label: '2' },
    ],
  };
  const roundFields = (lengthField: NumericField, lengthNote: NoteField[]): ParameterField[] =>
    unavailable !== undefined
      ? [
          profileField,
          countField,
          { ...note('connector-unavailable', unavailable), tone: 'alert' },
          { type: 'action', key: `${kind}-choose-no-connector`, label: 'Обрати «Без кріплення»', action: 'choose-no-connector' },
        ]
      : [
          note('connector-scale', ROUND_SCALE_NOTE),
          profileField,
          countField,
          note('connector-count', countNote(profile)),
          ...corrections,
          millimetreField(round.diameter, diameterLabel, ROUND_CONNECTOR_STEPS_MM.size),
          ...(size === undefined ? [] : [note('connector-size', size)]),
          ...(pair
            ? [
                note(
                  'connector-second-diameter',
                  `Друге кріплення: ${circular ? 'діаметр' : 'розмір'} ${millimetres(diameter === undefined ? undefined : ROUND_CONNECTOR_PROPORTIONS.secondaryDiameter * diameter)}.`,
                ),
                millimetreField(round.spacing, 'Від центра до осі кріплення, мм', ROUND_CONNECTOR_STEPS_MM.spacing),
              ]
            : []),
          lengthField,
          ...lengthNote,
        ];
  const twistKeys = keys.twist;
  const entrance = choices[keys.dovetailEntrance];
  // On a horizontal cut the slide has no upper and lower end; the two sides are named by the cut's own frame.
  const horizontalCut = cut === 'parallel-to-bases' || cut === 'horizontal' || boxHorizontal;
  const entranceField: ChoiceField = {
    type: 'choice',
    key: keys.dovetailEntrance,
    label: 'Вхід у паз',
    options: [
      { value: 'standard', label: horizontalCut ? 'З одного боку' : 'Зверху' },
      { value: 'opposite', label: horizontalCut ? 'З протилежного боку' : 'Знизу' },
    ],
  };
  const plugLength = shown(round.depth);
  const magnetKeys = keys.magnet;
  const magnetMm = (key: ParameterKey, label: string, limits: { min: number; max: number }, increment: number): NumericField => ({
    type: 'number',
    key,
    label,
    suffix: '',
    range: { ...limits, increment },
  });
  const sumOf = (first: ParameterKey, second: ParameterKey) =>
    values[first] === undefined || values[second] === undefined
      ? undefined
      : (values[first] as number) + (values[second] as number);
  const pocketDiameter = sumOf(magnetKeys.DiameterMm, magnetKeys.DiameterAllowanceMm);
  const pocketDepth = sumOf(magnetKeys.ThicknessMm, magnetKeys.DepthAllowanceMm);
  const hundredths = (value: number | undefined) => (value === undefined ? '—' : value.toFixed(2).replace('.', ','));
  const fields: Record<ConnectorChoice, ParameterField[]> = {
    none: [],
    magnet: [
      ...(unavailable === undefined
        ? []
        : [
            { ...note('connector-unavailable', unavailable), tone: 'alert' as const },
            {
              type: 'action',
              key: `${kind}-choose-no-connector`,
              label: 'Обрати «Без кріплення»',
              action: 'choose-no-connector',
            } as const,
          ]),
      {
        type: 'number',
        key: magnetKeys.Count,
        label: 'Кількість пар магнітів',
        suffix: '',
        range: { ...MAGNET_LIMITS.count, increment: 1 },
      },
      note('magnet-pairs', 'Одна пара — два магніти, по одному в кожній частині.'),
      magnetMm(magnetKeys.DiameterMm, 'Діаметр магніту, мм', MAGNET_LIMITS.magnetDiameterMm, 0.1),
      magnetMm(magnetKeys.ThicknessMm, 'Товщина магніту, мм', MAGNET_LIMITS.magnetThicknessMm, 0.1),
      {
        type: 'disclosure',
        key: `${kind}-magnet-fit`,
        label: 'Додаткові налаштування',
        fields: [
          magnetMm(magnetKeys.DiameterAllowanceMm, 'Запас за діаметром, мм', MAGNET_LIMITS.diameterAllowanceMm, 0.05),
          note('magnet-diameter-allowance', 'Додається до повного діаметра магніту.'),
          magnetMm(magnetKeys.DepthAllowanceMm, 'Запас за глибиною, мм', MAGNET_LIMITS.depthAllowanceMm, 0.05),
          note('magnet-depth-allowance', 'Додається до товщини магніту.'),
          note('magnet-hole', `Розмір отвору: Ø${hundredths(pocketDiameter)} × ${hundredths(pocketDepth)} мм`),
          {
            type: 'action',
            key: `${kind}-magnet-fit-reset`,
            label: 'Відновити стандартні значення',
            action: 'reset-magnet-allowances',
            disabled: !context.magnetAllowancesChanged,
          },
        ],
      },
    ],
    twist:
      twistKeys === undefined || unavailable !== undefined
        ? [
            { ...note('connector-unavailable', unavailable ?? TWIST_UNSUPPORTED_MESSAGE), tone: 'alert' },
            {
              type: 'action',
              key: `${kind}-choose-no-connector`,
              label: 'Обрати «Без кріплення»',
              action: 'choose-no-connector',
            },
          ]
        : [
            note('twist-scale', TWIST_SCALE_NOTE),
            ...corrections,
            millimetreField(twistKeys[0], 'Розмір кріплення, мм', TWIST_STEPS_MM.size),
            note('twist-size', 'Розмір — діаметр кола навколо всієї головки разом із вушками, а не діаметр шийки.'),
            clearanceField(twistKeys[1], 'Збільшення гнізда Δ, мм', {
              ...TWIST_CLEARANCE_LIMITS,
              increment: TWIST_STEPS_MM.clearance,
            }),
            note(
              'twist-clearance',
              'Значення 0,5 мм дає зазор 0,25 мм з кожного боку. Бічний зазор дає змогу вставити й повернути головку.',
            ),
            clearanceField(twistKeys[2], 'Осьовий зазор, мм', {
              ...TWIST_AXIAL_CLEARANCE_LIMITS,
              increment: TWIST_STEPS_MM.clearance,
            }),
            note(
              'twist-axial',
              'Проміжок окремо над головкою й під нею. Більше значення зменшує ризик заїдання по висоті, але дає більший люфт уздовж осі.',
            ),
            { type: 'action', key: `${kind}-download-trial`, label: 'Завантажити пробне з’єднання', action: 'download-trial' },
          ],
    dovetail: [
      entranceField,
      ...(plated ? [note('dovetail-plate', 'Виступи — на обох гранях пластини, пази — в обох частинах.')] : []),
      scaleNote,
      millimetreField(dovetail.size, 'Висота виступу, мм'),
      note(
        'dovetail-widths',
        `Ширина виступу: біля основи ${millimetres(height === undefined ? undefined : (height * DOVETAIL_PROPORTIONS.rootWidth) / DOVETAIL_PROPORTIONS.height)}, ` +
          `угорі ${millimetres(height === undefined ? undefined : height * (2 + DOVETAIL_PROPORTIONS.rootWidth / DOVETAIL_PROPORTIONS.height))}.`,
      ),
      millimetreField(dovetail.length, 'Довжина виступу, мм'),
      clearanceField(dovetail.clearance, 'Зазор між поверхнями, мм', dovetailClearanceRange),
    ],
    plug: [
      ...(plated
        ? roundFields(millimetreField(round.depth, 'Заглиблення виступу, мм', ROUND_CONNECTOR_STEPS_MM.length), [
            note(
              'plug-height',
              `Над ${plateParts(numbered).first} виступ має ${millimetres(plugLength === undefined || plateThickness === undefined ? undefined : plugLength + plateThickness)}: ` +
                `${millimetres(plateThickness)} крізь пластину й ${millimetres(plugLength)} у ${plateParts(numbered).into}.`,
            ),
          ])
        : roundFields(millimetreField(round.depth, 'Висота виступу, мм', ROUND_CONNECTOR_STEPS_MM.length), [
            note('plug-height', 'Висота від площини перерізу: на стільки виступ заходить в отвір другої частини.'),
          ])),
      clearanceField(round.plugClearance, `${enlargement} отвору, мм`, diametralClearanceRange),
      note('connector-clearance', CLEARANCE_NOTE),
    ],
    dowel: [
      ...(plated
        ? roundFields(millimetreField(round.depth, 'Довжина штифта в частинах, мм', ROUND_CONNECTOR_STEPS_MM.length), [
            note(
              'dowel-insertion',
              `Повна довжина штифта — ${millimetres(plugLength === undefined || plateThickness === undefined ? undefined : plugLength + plateThickness)}: ` +
                `по ${millimetres(shownHalf(plugLength))} у кожній частині та ${millimetres(plateThickness)} крізь пластину.`,
            ),
          ])
        : roundFields(millimetreField(round.depth, 'Повна довжина штифта, мм', ROUND_CONNECTOR_STEPS_MM.length), [
            note('dowel-insertion', `У кожну половинку штифт входить на ${millimetres(shownHalf(shown(round.depth)))}.`),
          ])),
      clearanceField(
        round.dowelLowerClearance,
        cut === 'shared-generatrix'
          ? `${enlargement} отворів середньої частини, мм`
          : numbered
            ? `${enlargement} отворів частини 1, мм`
            : `${enlargement} нижніх отворів, мм`,
        diametralClearanceRange,
      ),
      clearanceField(
        round.dowelUpperClearance,
        cut === 'shared-generatrix'
          ? `${enlargement} отворів відрізаних частин, мм`
          : numbered
            ? `${enlargement} отворів частини 2, мм`
            : `${enlargement} верхніх отворів, мм`,
        diametralClearanceRange,
      ),
      note('connector-clearance', CLEARANCE_NOTE),
      ...(plated
        ? [note('plate-hole-clearance', 'Отвори пластини мають більше з двох збільшень, щоб штифт проходив крізь неї вільно.')]
        : []),
      ...(unavailable === undefined
        ? [{ type: 'action', key: `${kind}-download-pins`, label: 'Завантажити лише штифти', action: 'download-pins' } as const]
        : []),
    ],
  };
  const helps: Record<CutType, Record<Exclude<ConnectorChoice, 'none'>, Help>> = {
    'parallel-to-bases': {
      dovetail: dovetailHelp,
      plug: plugHelp,
      dowel: dowelHelp,
      twist: twistHelp,
      magnet: magnetHelp(false),
    },
    vertical: {
      dovetail: verticalDovetailHelp(entrance),
      plug: numberedPlugHelp(VERTICAL_PRINT_NOTE),
      dowel: numberedDowelHelp(VERTICAL_PRINT_NOTE),
      twist: twistHelp,
      magnet: magnetHelp(false),
    },
    oblique: {
      dovetail: obliqueDovetailHelp(entrance),
      plug: numberedPlugHelp(OBLIQUE_PRINT_NOTE),
      dowel: numberedDowelHelp(OBLIQUE_PRINT_NOTE),
      twist: twistHelp,
      magnet: magnetHelp(false),
    },
    'oblique-apex': {
      dovetail: obliqueDovetailHelp(entrance),
      plug: numberedPlugHelp(OBLIQUE_PRINT_NOTE),
      dowel: numberedDowelHelp(OBLIQUE_PRINT_NOTE),
      twist: twistHelp,
      magnet: magnetHelp(false),
    },
    'axis-parallel': {
      dovetail: verticalDovetailHelp(entrance),
      plug: numberedPlugHelp(VERTICAL_PRINT_NOTE),
      dowel: numberedDowelHelp(VERTICAL_PRINT_NOTE),
      twist: twistHelp,
      magnet: magnetHelp(false),
    },
    'shared-generatrix': linkedConnectorHelps(entrance),
    horizontal: {
      dovetail: withBallNote(dovetailHelp),
      plug: withBallNote(plugHelp),
      dowel: withBallNote(dowelHelp),
      twist: twistHelp,
      magnet: magnetHelp(false),
    },
    inclined: boxHelps(boxHorizontal, entrance),
  };
  // A chosen one explains itself; otherwise the disabled option is explained here.
  const unsupportedNote =
    !offersTwist && chosen !== 'twist'
      ? [
          note(
            'twist-unsupported',
            plated && kind === 'cylinder'
              ? 'Поворотне з’єднання не працює із січною пластиною; його налаштування збережено.'
              : 'Поворотне з’єднання поки доступне лише для прямого циліндра з перерізом, паралельним основам.',
          ),
        ]
      : [];
  // Only this part leaves the bed without a flat face, and it holds for this model, whatever the plane.
  const printNote =
    kind === 'ball' && (chosen === 'plug' || (chosen === 'dovetail' && !plated))
      ? [note('connector-print-placement', PROTRUDING_ON_BALL_NOTE)]
      : [];
  const helpOf = (type: Exclude<ConnectorChoice, 'none'>): Help => {
    if (type === 'magnet') return magnetHelp(plated);
    if (plated && type !== 'twist') {
      const note =
        kind === 'ball'
          ? BALL_PLATE_PRINT_NOTE
          : numbered
            ? NUMBERED_PLATE_PRINT_NOTE
            : kind === 'cylinder'
              ? CYLINDER_PLATE_PRINT_NOTE
              : CONE_PLATE_PRINT_NOTE;
      return type === 'dovetail'
        ? plateDovetailHelp(numbered, entrance, note)
        : type === 'plug'
          ? platePlugHelp(numbered, note)
          : plateDowelHelp(numbered, note);
    }
    if (kind !== 'cone' || type === 'twist') return helps[cut][type];
    if (cut === 'parallel-to-bases') return withConeNote(helps[cut][type]);
    if (cut === 'vertical' && type === 'dovetail') return coneVerticalDovetailHelp(entrance);
    if (type === 'dovetail') {
      // Only an entrance at the top opens through the narrowing part of the cone, near its apex.
      const { label, text } = helps[cut][type];
      return entrance === 'standard' ? { label, text: `${ENTRY_NOTCH_NOTE}\n\n${text}` } : { label, text };
    }
    const printNote = cut === 'vertical' ? VERTICAL_PRINT_NOTE : OBLIQUE_PRINT_NOTE;
    return (type === 'plug' ? numberedPlugHelp : numberedDowelHelp)(CONE_VERTICAL_NOTE + printNote);
  };
  const withRoundNotes = (type: Exclude<ConnectorChoice, 'none'>, help: Help): Help =>
    type === 'dovetail' || type === 'twist' || type === 'magnet'
      ? help
      : {
          ...help,
          text: [help.text, ...(circular ? [] : [PROFILE_CLEARANCE_HELP]), TRIAL_VALUES_HELP].join('\n\n'),
        };
  const bothPlanes =
    chosen !== 'none' && secondCutChosen(kind, choices)
      ? [
          note(
            'connector-both-planes',
            numbered
              ? 'Кріплення однакове на обох перерізах: між частиною 1 і середньою та між середньою й частиною 2.'
              : 'Кріплення однакове на обох перерізах: між нижньою й середньою та між середньою й верхньою частинами.',
          ),
        ]
      : [];
  const notice =
    context.connectorNotice === undefined
      ? []
      : [{ ...note('connector-notice', context.connectorNotice), tone: 'status' as const }];
  return [
    section(
      `${kind}-connector`,
      'Кріплення',
      [selector, ...bothPlanes, ...notice, ...unsupportedNote, ...printNote, ...fields[chosen]],
      {
        help: chosen === 'none' ? undefined : withRoundNotes(chosen, helpOf(chosen)),
        status:
          chosen !== 'none' && unavailable !== undefined && chosen !== 'dovetail'
            ? { text: chosen === 'twist' && !offersTwist ? 'недоступно' : 'не вміщується', highlighted: true }
            : { text: chosen === 'none' ? 'немає' : connectorNames[chosen].toLowerCase(), highlighted: chosen !== 'none' },
      },
    ),
  ];
}

/** A dowel enters each part by half its whole length. */
const shownHalf = (length: number | undefined) => (length === undefined ? undefined : length / 2);

/**
 * "Переріз": optional, so the group starts collapsed with the chosen section in its summary. The position and the
 * separation are shown only while a section is chosen.
 */
function ballPlaneSection(choices: ParameterChoices, context: PanelContext): ParameterSection {
  const keys = sectionKeys.ball;
  if (keys === undefined || keys.secondCut === undefined) throw new Error('No section fields for the ball.');
  const chosen = choices[keys.choice];
  const twoPlanes = choices[keys.secondCut.toggle];
  const plateOn = !twoPlanes && keys.plate !== undefined && choices[keys.plate.toggle];
  const offsetField = (key: ParameterKey, label: string): NumericField => {
    const interval = context.sectionRanges?.[key];
    return {
      type: 'number',
      key,
      label,
      suffix: '% r',
      range: interval === undefined || interval === null ? undefined : percentRange(interval, SECTION_PERCENT_INCREMENT),
    };
  };
  const plateNote = 'ball-second-cut-plate';
  // As a builder's planes, the ball's are moved on the model by their height handles while their editing is open.
  const editAction: ActionField =
    context.ballEditing === true
      ? { type: 'action', key: 'ball-edit-done', label: 'Готово', action: 'edit-done', sectionBar: 'main' }
      : { type: 'action', key: 'ball-edit-on-model', label: 'Обирати на моделі', action: 'edit-on-model', sectionBar: 'main' };
  const removeAction: ActionField = {
    type: 'action',
    key: 'ball-remove-section',
    label: 'Прибрати переріз',
    action: 'remove-section',
    sectionBar: 'remove',
  };
  const planes: ParameterField[] = twoPlanes
    ? [
        { ...offsetField('ballSectionOffsetPercent', 'Перший переріз: зміщення від центра'), sectionTone: 0 },
        { ...offsetField('ballSectionSecondOffsetPercent', 'Другий переріз: зміщення від центра'), sectionTone: 1 },
        { type: 'action', key: 'ball-remove-second-cut', label: 'Прибрати другий переріз', action: 'remove-second-cut' },
        editAction,
        removeAction,
      ]
    : [
        offsetField('ballSectionOffsetPercent', 'Зміщення від центра'),
        editAction,
        removeAction,
        {
          type: 'action',
          key: 'ball-add-second-cut',
          label: 'Додати паралельний переріз',
          action: 'add-second-cut',
          ...(plateOn ? { disabled: true } : {}),
        },
        ...(plateOn
          ? [{ type: 'note' as const, key: plateNote, text: 'Паралельний переріз недоступний із січною пластиною.' }]
          : []),
      ];
  // Two planes take no plate: its switch stays, off, with the reason.
  const plateFields: ParameterField[] =
    twoPlanes && keys.plate !== undefined
      ? [
          { type: 'toggle', key: keys.plate.toggle, label: 'Січна пластина', disabled: true, describedBy: plateNote },
          { type: 'note', key: plateNote, text: 'Січна пластина доступна лише з одним перерізом.' },
        ]
      : plateFieldsOf('ball', keys, choices, context, chosen);
  const help = twoPlanes ? { ...ballSectionHelp, text: `${ballSectionHelp.text}\n\n${BALL_SECOND_CUT_HELP}` } : ballSectionHelp;
  return section(
    'ball-section',
    'Переріз',
    chosen === 'horizontal'
      ? [
          ...planes,
          // While the planes are edited on the model the ball is shown whole, without its plate: their switches return after.
          ...(context.ballEditing === true
            ? []
            : [{ type: 'toggle' as const, key: keys.separated, label: 'Розсунути частини' }, ...plateFields]),
        ]
      : [
          {
            type: 'note',
            key: 'ball-section-start',
            text: 'Площина пройде через центр кулі; її зміщення задасте числом або ручкою на моделі.',
          },
          { type: 'action', key: 'ball-add-section', label: 'Додати переріз', action: 'add-section' },
        ],
    {
      help: chosen !== 'horizontal' ? undefined : plateOn ? withPlateHelp(ballSectionHelp, false, BALL_PLATE_HELP) : help,
      status: {
        text:
          chosen === 'none' ? 'немає' : twoPlanes ? 'два перерізи' : plateOn ? 'з пластиною' : sectionNames[chosen].toLowerCase(),
        highlighted: chosen !== 'none',
      },
      ownScreen: true,
    },
  );
}

/**
 * The section plate's switch and, once it is on, its thickness and margin, for a solid that offers one: the switch is off where
 * no plate fits the current valid solid and cut, which the request knows, and offered while one of them is being typed.
 */
function plateFieldsOf(
  kind: 'cylinder' | 'cone' | 'ball' | BoxSolid,
  keys: NonNullable<(typeof sectionKeys)[ShapeKind]>,
  choices: ParameterChoices,
  context: PanelContext,
  chosen: SectionChoice,
  paired = false,
): ParameterField[] {
  const plate = keys.plate;
  if (plate === undefined) return [];
  const plateOn = choices[plate.toggle];
  const thicknessInterval = context.sectionRanges?.[plate.thickness];
  const fits = thicknessInterval !== null;
  const plateNoteId = `${kind}-plate-unavailable`;
  const unavailableText = paired
    ? PLATES_UNAVAILABLE_MESSAGE
    : chosen === 'parallel-to-bases'
      ? PLATE_UNAVAILABLE_MESSAGE
      : PLATE_UNAVAILABLE_ELSEWHERE_MESSAGE;
  return [
    {
      type: 'toggle',
      key: plate.toggle,
      label: 'Січна пластина',
      ...(!fits && !plateOn ? { disabled: true, describedBy: plateNoteId } : {}),
    },
    // Once chosen, the thickness field itself says why it does not fit, and the switch stays free to turn it off.
    ...(fits || plateOn ? [] : [{ type: 'note' as const, key: plateNoteId, text: unavailableText }]),
    ...(plateOn
      ? [
          {
            type: 'number' as const,
            key: plate.thickness,
            label: 'Товщина пластини, мм',
            suffix: '',
            range:
              thicknessInterval === undefined || thicknessInterval === null
                ? plateThicknessWindow
                : physicalRange(thicknessInterval, PLATE_THICKNESS_INCREMENT_MM),
          },
          { type: 'number' as const, key: plate.margin, label: 'Виступ за межі фігури, мм', suffix: '', range: plateMarginRange },
          ...(context.plateClipped === true
            ? [{ type: 'note' as const, key: `${kind}-plate-clipped`, text: PLATE_CLIPPED_NOTE }]
            : []),
        ]
      : []),
  ];
}

/**
 * What the 3D preview shows stronger while a control is in use: the GLB's materials by name, a section's planes (`plane-…`) and
 * guides (`guide-…`), and the vertex labels by the model's names of them, such as A1.
 */
export type PreviewHighlight = { readonly materials: readonly string[]; readonly labels: readonly string[] };

const CYLINDER_BUILDER_HELP: Help = {
  label: 'Як будується переріз циліндра?',
  text:
    'Після «Додати переріз» площина паралельна основам посередині висоти: це лише початкове положення, не умова. Її можна ' +
    'одразу зсувати чи нахиляти числами або маркерами. Елементи для умов — центри основ O і O₁, вісь OO₁, площини основ, ' +
    'точки на колах основ, твірні AA₁ (A₁ = A + OO₁), хорди й діаметри основ, точки на відрізках. Побудови самі умов не ' +
    'додають; умови діють разом, у будь-якому порядку, кожну можна змінити чи видалити.\n\n' +
    'Осьовий переріз — «Містить вісь»; через хорду AB основи — «Містить відрізок» і «Паралельна до осі» або «Під кутом до ' +
    'площини» основи; перпендикулярний до осі — «Перпендикулярна до осі». У похилого циліндра «паралельна осі», ' +
    '«перпендикулярна до осі» й «перпендикулярна до площини основи» — різні умови.\n\n' +
    'Поле положення залежить від того, як стоїть площина: паралельна основам — висота від нижньої основи у % h; ' +
    'паралельна осі — зміщення від осі у % r і напрям зміщення; інша — точка, де площина перетинає пряму осі, у % h від O ' +
    '(може бути й поза відрізком OO₁, якщо площина перетинає основу). Межі й перевірки тонких частин діють за масштабом ' +
    'друку. Два перерізи через одну твірну: перший — «Містить відрізок» для твірної AA₁ і «через» точку B кола, тоді ' +
    '«Додати переріз через ту саму твірну» і точка C або «Під кутом до першого перерізу»; замикальний переріз проходить ' +
    'через BB₁ і CC₁ і відтинає трикутну призму ABCA₁B₁C₁.',
};

const CONE_BUILDER_HELP: Help = {
  label: 'Як будується переріз конуса?',
  text:
    'Після «Додати переріз» площина паралельна основі посередині висоти: це лише початкове положення, не умова. Її можна ' +
    'одразу зсувати чи нахиляти числами або маркерами. Елементи для умов — вершина S, центр основи O, вісь SO, площина ' +
    'основи, точки на колі основи, твірні SA, хорди й діаметри основи, точки на відрізках. Побудови самі умов не додають; ' +
    'умови діють разом, у будь-якому порядку, кожну можна змінити чи видалити.\n\n' +
    'Через вершину й хорду AB — «через» S і «Містить відрізок» AB; через твірну SA і точку B — «Містить відрізок» SA і ' +
    '«через» B; осьовий — «Містить вісь» SO і ще одна умова чи поворот; через хорду під кутом до основи — «Містить ' +
    'відрізок» AB і «Під кутом до площини» основи. «Через S» сама лишає площину вільною: її ще можна повертати.\n\n' +
    'Поле положення залежить від того, як стоїть площина: паралельна основі — висота від основи у % h; паралельна осі SO — ' +
    'зміщення від осі у % r; інша — точка, де площина перетинає пряму SO, у % h від O. У похилого конуса висота h — ' +
    'відстань від S до площини основи, а не довжина SO. Межі й перевірки тонких частин діють за масштабом друку.',
};

/**
 * A cylinder's or a cone's section by its builder: the builder, then the separation and, with one plane, the section plate
 * where the request offers one; two planes, parallel or through a generatrix, take none.
 */
function cylinderBuilderSection(
  choices: ParameterChoices,
  context: PanelContext,
  kind: 'cylinder' | 'cone' = 'cylinder',
): ParameterSection {
  const keys = sectionKeys[kind];
  const builder = context.planeBuilder;
  if (keys === undefined) throw new Error(`No section fields for the ${kind}.`);
  // A panel asked for without the page's builder has nothing to show in its section group.
  if (builder === undefined)
    return section(`${kind}-section`, 'Переріз', [], { status: { text: 'немає', highlighted: false }, ownScreen: true });
  const chosen = choices[keys.choice];
  const linked = builder.linked !== undefined && 'editing' in builder.linked;
  const twoPlanes = builder.second !== undefined;
  const usable = builder.status.valid && builder.limit === undefined;
  // While the section is built on the model the solid is shown whole, without its plate: their switches return after «Готово».
  const viewing = builder.active && !builder.picking;
  const plateAvailable = builder.active && !twoPlanes && !linked && chosen !== 'none' && chosen !== 'shared-generatrix';
  const plateOffered = viewing && plateAvailable;
  const plateOn = plateAvailable && keys.plate !== undefined && choices[keys.plate.toggle];
  return section(
    `${kind}-section`,
    'Переріз',
    [
      { type: 'plane-builder', key: `${kind}-plane-builder`, panel: builder },
      ...(viewing
        ? [
            {
              type: 'toggle' as const,
              key: keys.separated,
              label: 'Розсунути частини',
              ...(usable ? {} : { disabled: true }),
            },
          ]
        : []),
      ...(plateOffered ? plateFieldsOf(kind, keys, choices, context, chosen) : []),
    ],
    {
      help:
        kind === 'cone'
          ? plateOn
            ? withPlateHelp(CONE_BUILDER_HELP, chosen === 'oblique-apex')
            : CONE_BUILDER_HELP
          : plateOn
            ? withPlateHelp(CYLINDER_BUILDER_HELP, false, CYLINDER_PLATE_HELP)
            : CYLINDER_BUILDER_HELP,
      status: {
        text: !builder.active
          ? 'немає'
          : !builder.status.valid
            ? 'без перерізу'
            : builder.linked !== undefined && 'editing' in builder.linked
              ? builder.linked.third
                ? 'три перерізи'
                : 'два перерізи'
              : twoPlanes
                ? 'два перерізи'
                : plateOn
                  ? 'з пластиною'
                  : 'один переріз',
        highlighted: builder.active,
      },
      ownScreen: true,
    },
  );
}

function planeSection(kind: 'cylinder' | 'cone', choices: ParameterChoices, context: PanelContext): ParameterSection {
  return cylinderBuilderSection(choices, context, kind);
}

const PLANE_BUILDER_HELP: Help = {
  label: 'Як будується переріз?',
  text:
    'Після «Додати переріз» площина стоїть посередині тіла, паралельно основі: це лише початкове положення, не умова. ' +
    'Оберіть на моделі чи у списку вершину, точку, ребро, діагональ чи допоміжний відрізок або грань і додайте умову: площина проходить через ' +
    'точку, містить відрізок, паралельна чи перпендикулярна до нього, паралельна, перпендикулярна чи під кутом до грані. ' +
    'Допоміжні побудови — точка на ребрі, а в піраміди ще медіана, висота грані, бісектриса, середня лінія трикутної грані й ' +
    'висота піраміди з основою H — самі умов не додають: їх точки й відрізки стають елементами для умов. ' +
    'Умови діють разом, у будь-якому порядку; кожну можна змінити чи видалити. Поки площина не визначена, її можна обертати й ' +
    'зсувати маркерами на моделі або числами — лише так, як дозволяють умови. Кут до основи, напрям нахилу й положення ' +
    '(відсоток відстані між крайніми вершинами вздовж нормалі площини) — ті самі, що в експорті. Межі 10–90 % і перевірки ' +
    'з’єднань діють за масштабом друку. Частини експортуються окремими об’єктами в одному масштабі.',
};

const BOX_PLATE_HELP =
  'Січна пластина — окрема пласка деталь, що показує переріз. Із фігури вирізається шар завтовшки з пластину, посередині ' +
  'якого лежить площина перерізу; товщина вимірюється перпендикулярно до площини. Частини не зсуваються й не масштабуються, ' +
  'тож складена модель — це та сама фігура, а пластина виступає за її поверхню на заданий виступ. Контур пластини — ' +
  'многокутник перерізу, розширений на виступ, із заокругленими кутами; він охоплює весь вирізаний шар, тож у похилому ' +
  'перерізі враховано обидві грані пластини й вершини між ними. Дуже гострий кут контуру зрізано, щоб не утворювався довгий ' +
  'шип; знизу пластина обрізається по рівню основи фігури.\n\n' +
  'З двома паралельними перерізами пластина стоїть на кожному з них, з тією самою товщиною й виступом; середня частина ' +
  'лежить між пластинами. Товщина обмежена так, щоб кожна частина лишалася придатною до друку. Пластини друкуються разом із ' +
  'частинами окремими об’єктами.';

/**
 * The section group of a solid with the builder, a polyhedron's: the builder, its parts apart, the section plate on each plane,
 * and the connectors' group after it. Before a section is added the group offers only that; a builder whose conditions give no
 * section leaves the solid whole, which cannot be downloaded as parts.
 */
function builderSection(kind: BoxSolid, choices: ParameterChoices, context: PanelContext): ParameterSection {
  const keys = sectionKeys[kind];
  const builder = context.planeBuilder;
  if (keys === undefined) throw new Error(`No section fields for ${kind}.`);
  if (builder === undefined)
    return section(`${kind}-section`, 'Переріз', [], { status: { text: 'немає', highlighted: false }, ownScreen: true });
  const chosen = choices[keys.choice];
  const twoPlanes = builder.second !== undefined;
  // While the section is built on the model the solid is shown whole, without its plates: their switches return after «Готово».
  const viewing = builder.active && !builder.picking;
  const plateAvailable = builder.active && chosen !== 'none';
  const plateOn = plateAvailable && keys.plate !== undefined && choices[keys.plate.toggle];
  return section(
    `${kind}-section`,
    'Переріз',
    [
      { type: 'plane-builder', key: `${kind}-plane-builder`, panel: builder },
      ...(viewing
        ? [
            {
              type: 'toggle' as const,
              key: keys.separated,
              label: 'Розсунути частини',
              ...(builder.status.valid && builder.limit === undefined ? {} : { disabled: true }),
            },
          ]
        : []),
      ...(viewing && plateAvailable ? plateFieldsOf(kind, keys, choices, context, chosen, twoPlanes) : []),
    ],
    {
      help: plateOn ? { ...PLANE_BUILDER_HELP, text: `${PLANE_BUILDER_HELP.text}\n\n${BOX_PLATE_HELP}` } : PLANE_BUILDER_HELP,
      status: {
        text: !builder.active
          ? 'немає'
          : !builder.status.valid
            ? 'без перерізу'
            : twoPlanes
              ? plateOn
                ? 'два перерізи з пластинами'
                : 'два перерізи'
              : plateOn
                ? 'з пластиною'
                : 'один переріз',
        highlighted: builder.active,
      },
      ownScreen: true,
    },
  );
}

function boxPlaneSection(kind: BoxSolid, choices: ParameterChoices, context: PanelContext): ParameterSection {
  return builderSection(kind, choices, context);
}

/** A cube's or parallelepiped's section and connector groups. */
const boxSections = (kind: BoxSolid, choices: ParameterChoices, context: PanelContext): ParameterSection[] => [
  boxPlaneSection(kind, choices, context),
  ...connectorSection(kind, choices, context),
];

/** The angle of a prism's or parallelepiped's lateral edges, all parallel to AA₁, with the plane of its base. */
const LATERAL_EDGE_ANGLE_LABEL = 'Кут між AA₁ і основою';

/**
 * The height of a prism or parallelepiped: "Висота AA₁" while the solid is right, as AA₁ is then its altitude; "Висота" once it
 * leans or while its displacement is not valid, as AA₁ is then a slanted lateral edge, longer than the height.
 */
function heightField(solid: 'prism' | 'parallelepiped', { values = {} }: PanelContext): NumericField {
  const { height, offsets } = tiltKeys[solid];
  const right = offsets.every((key) => values[key] === 0);
  return ratioField(height, right ? 'Висота AA₁' : 'Висота');
}

/** The sidebar of the selected shape; for a prism or pyramid, only the selected base type's fields. */
export function shapePanel(kind: ShapeKind, choices: ParameterChoices, context: PanelContext = {}): ShapePanel {
  switch (kind) {
    case 'cube':
      return { type: 'parameters', note: fixedNotes.cube, sections: boxSections(kind, choices, context) };
    case 'tetrahedron':
      return { type: 'parameters', note: fixedNotes.tetrahedron, sections: boxSections(kind, choices, context) };
    case 'octahedron':
    case 'icosahedron':
    case 'dodecahedron':
      return { type: 'fixed', note: fixedNotes[kind] };
    case 'ball':
      return {
        type: 'parameters',
        note: BALL_NOTE,
        sections: [ballPlaneSection(choices, context), ...connectorSection(kind, choices, context)],
      };
    case 'cuboid':
      return {
        type: 'parameters',
        help: referenceHelp('AB', 'AB — довжина; ширину AD і висоту AA₁ задано відносно неї.'),
        sections: [
          section('cuboid-size', 'Розміри', [
            ratioField('cuboidWidthRatio', 'Ширина AD'),
            // Always right: its lateral edge is its height.
            ratioField('cuboidHeightRatio', 'Висота AA₁'),
          ]),
          ...boxSections(kind, choices, context),
        ],
      };
    case 'parallelepiped':
      return {
        type: 'parameters',
        help: referenceHelp('AB', sideAMeaning),
        sections: [
          section(
            'parallelepiped-base',
            'Основа',
            twoSidesAndAngle(['parallelepipedBaseSideRatio', 'parallelepipedBaseAngleDeg'], PARALLELOGRAM_NAMES),
            {
              help: parallelogramHelp,
            },
          ),
          section('parallelepiped-height', 'Висота', [heightField('parallelepiped', context)], {
            help: prismHeightHelp('паралелепіпеда'),
          }),
          tiltSection(
            'parallelepiped',
            'parallelepiped-tilt',
            {
              title: 'Нахил',
              inclinationLabel: LATERAL_EDGE_ANGLE_LABEL,
              offsetFields: offsetFields(['parallelepipedOffsetXRatio', 'parallelepipedOffsetYRatio']),
              offsetHelp: shiftHelp,
              angleHelp: edgeAngleHelp,
              resetLabel: 'Прибрати нахил',
              status: { centred: 'прямий', moved: 'похилий' },
            },
            context,
          ),
          ...boxSections(kind, choices, context),
        ],
      };
    case 'prism':
      return {
        type: 'parameters',
        help: referenceHelp('AB', sideAMeaning),
        sections: [
          baseSection('prism', prismBaseKeys, choices.prismBaseType),
          section('prism-height', 'Висота', [heightField('prism', context)], { help: prismHeightHelp('призми') }),
          tiltSection(
            'prism',
            'prism-tilt',
            {
              title: 'Нахил',
              inclinationLabel: LATERAL_EDGE_ANGLE_LABEL,
              offsetFields: offsetFields(['prismOffsetXRatio', 'prismOffsetYRatio']),
              offsetHelp: shiftHelp,
              angleHelp: edgeAngleHelp,
              resetLabel: 'Прибрати нахил',
              status: { centred: 'пряма', moved: 'похила' },
            },
            context,
          ),
          ...boxSections(kind, choices, context),
        ],
      };
    case 'pyramid':
      return {
        type: 'parameters',
        help: referenceHelp('AB', sideAMeaning),
        sections: [
          baseSection('pyramid', pyramidBaseKeys, choices.pyramidBaseType),
          // The foot of the altitude from S is not a named point, and a lateral edge such as SA is not the height.
          section('pyramid-height', 'Висота', [ratioField('pyramidHeightRatio', 'Висота')], { help: pyramidHeightHelp }),
          tiltSection(
            'pyramid',
            'pyramid-apex',
            {
              title: 'Вершина',
              offsetFields: offsetFields(['pyramidApexXRatio', 'pyramidApexYRatio']),
              offsetHelp: apexHelp,
              angleHelp: apexAngleHelp,
              resetLabel: 'Над центром основи',
              status: { centred: 'над центром', moved: 'зміщена' },
            },
            context,
          ),
          ...boxSections(kind, choices, context),
        ],
      };
    case 'cylinder':
    case 'cone': {
      const [heightKey, offsetKey] =
        kind === 'cylinder'
          ? (['cylinderHeightRatio', 'cylinderOffsetRatio'] as const)
          : (['coneHeightRatio', 'coneOffsetRatio'] as const);
      const offsetLabel = kind === 'cylinder' ? 'Зміщення верхньої основи' : 'Зміщення вершини';
      return {
        type: 'parameters',
        help: referenceHelp('r', 'r — радіус основи.'),
        sections: [
          section(`${kind}-height`, 'Висота', [ratioField(heightKey, 'Висота h', 'r')]),
          tiltSection(
            kind,
            `${kind}-tilt`,
            {
              title: 'Нахил',
              offsetFields: [{ type: 'number', key: offsetKey, label: offsetLabel, suffix: '× r', range: ratioRange }],
              offsetHelp: roundShiftHelp(kind === 'cylinder' ? 'Центр верхньої основи' : 'Вершина'),
              angleHelp: roundAngleHelps[kind],
              resetLabel: 'Прибрати нахил',
              status: { centred: 'прямий', moved: 'похилий' },
            },
            context,
          ),
          planeSection(kind, choices, context),
          ...connectorSection(kind, choices, context),
        ],
      };
    }
  }
}

/** The numeric fields of a section in display order, including those inside groups. */
export function sectionNumberFields(target: ParameterSection): NumericField[] {
  return target.fields.flatMap((field): readonly NumericField[] =>
    field.type === 'number'
      ? [field]
      : field.type === 'tilt' || field.type === 'trapezoid'
        ? field.fields
        : field.type === 'disclosure'
          ? field.fields.filter((inner): inner is NumericField => inner.type === 'number')
          : [],
  );
}
