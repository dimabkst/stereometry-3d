import {
  type BoxLikeShape,
  ballRadiusMm,
  boxVertices,
  cutOfSection,
  DOVETAIL_PROPORTIONS,
  ROUND_CONNECTOR_PROPORTIONS,
  roundDimensionsMm,
  type SectionedShape,
  solidCut,
} from '@stereometry-3d/engine';
import type { PhysicalScale, Section, ShapeKind } from '@stereometry-3d/schema';
import { formatDecimal, formatSteppedDecimal, parseDecimal, type StepRange } from '../decimal.ts';
import { BOX_SOLIDS, type BoxSolid, boxShapeOf, isBoxSolid } from './box.ts';
import type { ParameterChoices, ParameterValues } from './parameters.ts';

/** What turns the connector settings into millimetres: the assembled model's longest side M and the solid's size. */
export type ConnectorScale = {
  readonly longestDimensionMm: number;
  readonly radiusMm: number;
  readonly heightMm: number;
  /**
   * The current or last valid section's extent along its u, the engine's own: what a dovetail's length and a pair's spacing are
   * percentages of. A cut parallel to a cylinder's bases spans its diameter; a plane through a shared generatrix is measured with
   * the second plane at a right angle, so that the second plane does not change the first one's connector.
   */
  readonly spanMm?: number | undefined;
};

/** The fields shown in millimetres as generated: a multiplier or percentage, or a twist connector's millimetres. */
export type ScaledConnectorKey =
  | 'cylinderDovetailSize'
  | 'cylinderDovetailLengthPercent'
  | 'cylinderRoundDiameter'
  | 'cylinderRoundDepth'
  | 'cylinderRoundSpacingPercent'
  | 'cylinderTwistSizeMm'
  | 'coneDovetailSize'
  | 'coneDovetailLengthPercent'
  | 'coneRoundDiameter'
  | 'coneRoundDepth'
  | 'coneRoundSpacingPercent'
  | 'ballDovetailSize'
  | 'ballDovetailLengthPercent'
  | 'ballRoundDiameter'
  | 'ballRoundDepth'
  | 'ballRoundSpacingPercent'
  | `${BoxSolid}${'DovetailSize' | 'DovetailLengthPercent' | 'RoundDiameter' | 'RoundDepth' | 'RoundSpacingPercent'}`;

/**
 * Millimetres per unit of each stored setting, following the engine's formulas: the dovetail's height h = 0,025·M·k and its length
 * L = (p/100)·S along the section's span S; the round connectors' diameter d = 0,0625·M·k_d, a plug's height e = 0,05·M·k_e or a
 * dowel's whole length 2e, and a pair's distance from the centre s = (p/100)·S/2. The stored values stay the source of truth, so a
 * new M scales every connector as before and a new solid or plane keeps the proportions.
 */
export function connectorUnits(
  { longestDimensionMm: m, radiusMm: r, spanMm }: ConnectorScale,
  roundType: 'plug' | 'dowel',
): Readonly<Record<ScaledConnectorKey, number>> {
  const span = spanMm ?? 2 * r;
  const size = DOVETAIL_PROPORTIONS.height * m;
  const length = span / 100;
  const diameter = ROUND_CONNECTOR_PROPORTIONS.diameter * m;
  const depth = ROUND_CONNECTOR_PROPORTIONS.insertion * m * (roundType === 'dowel' ? 2 : 1);
  const spacing = span / 2 / 100;
  return {
    cylinderDovetailSize: size,
    cylinderDovetailLengthPercent: length,
    cylinderRoundDiameter: diameter,
    cylinderRoundDepth: depth,
    cylinderRoundSpacingPercent: spacing,
    // Stored in millimetres already: it shares the fields that show the generated value rather than the stored one.
    cylinderTwistSizeMm: 1,
    coneDovetailSize: size,
    coneDovetailLengthPercent: length,
    coneRoundDiameter: diameter,
    coneRoundDepth: depth,
    coneRoundSpacingPercent: spacing,
    ballDovetailSize: size,
    ballDovetailLengthPercent: length,
    ballRoundDiameter: diameter,
    ballRoundDepth: depth,
    ballRoundSpacingPercent: spacing,
    ...(Object.fromEntries(
      BOX_SOLIDS.flatMap((solid) => [
        [`${solid}DovetailSize`, size],
        [`${solid}DovetailLengthPercent`, length],
        [`${solid}RoundDiameter`, diameter],
        [`${solid}RoundDepth`, depth],
        [`${solid}RoundSpacingPercent`, spacing],
      ]),
    ) as Record<
      `${BoxSolid}${'DovetailSize' | 'DovetailLengthPercent' | 'RoundDiameter' | 'RoundDepth' | 'RoundSpacingPercent'}`,
      number
    >),
  };
}

/** The solid of valid values, or none while one of them is not valid. */
function shapeOf(kind: ShapeKind, values: ParameterValues, choices: ParameterChoices | undefined): SectionedShape | undefined {
  if (isBoxSolid(kind)) return boxShapeOf(kind, values, choices) as SectionedShape | undefined;
  if (kind === 'ball') return { kind: 'ball' };
  if (kind !== 'cylinder' && kind !== 'cone') return undefined;
  const [heightRatio, offsetRatio] =
    kind === 'cylinder'
      ? [values.cylinderHeightRatio, values.cylinderOffsetRatio]
      : [values.coneHeightRatio, values.coneOffsetRatio];
  return heightRatio === undefined || offsetRatio === undefined ? undefined : { kind, heightRatio, offsetRatio };
}

/** The section's span, the engine's, as `ConnectorScale.spanMm` measures it; undefined where the solid does not take the plane. */
function spanOf(shape: SectionedShape, scale: PhysicalScale, section: Section): number | undefined {
  const { connector: _connector, ...plane } = section as Section & { readonly plate?: unknown };
  const { plate: _plate, ...bare } = plane as typeof plane & { readonly plate?: unknown };
  const measured = (bare.type === 'shared-generatrix' ? { ...bare, dihedralDeg: 90 } : bare) as Section;
  try {
    return solidCut(shape, scale, cutOfSection(measured)).span;
  } catch {
    return undefined;
  }
}

/**
 * The scale of the solid's connector settings: M, the solid's radius and height as the engine builds it, and the span of the
 * section to join, the current one or, while it is being corrected, `previous`'s; undefined for a solid without connectors or
 * while a value it needs is invalid.
 */
export function connectorScaleOf(
  kind: ShapeKind,
  values: ParameterValues,
  previous?: ConnectorScale,
  choices?: ParameterChoices,
  section?: Section,
): ConnectorScale | undefined {
  const shape = shapeOf(kind, values, choices);
  const { printSizeMm } = values;
  if (shape === undefined || printSizeMm === undefined) return undefined;
  const scale = { longestDimensionMm: printSizeMm };
  const [radiusMm, heightMm] =
    shape.kind === 'ball'
      ? [ballRadiusMm(scale), 2 * ballRadiusMm(scale)]
      : shape.kind === 'cylinder' || shape.kind === 'cone'
        ? [roundDimensionsMm(shape, scale).radius, roundDimensionsMm(shape, scale).height]
        : [printSizeMm / 2, Math.max(...Object.values(boxVertices(shape as BoxLikeShape, scale)).map(([, , z]) => z))];
  const spanMm = (section === undefined ? undefined : spanOf(shape, scale, section)) ?? previous?.spanMm;
  return { longestDimensionMm: printSizeMm, radiusMm, heightMm, spanMm };
}

/** The scale of the default cylinder at the default size, before any valid one exists. */
export function cylinderConnectorScale(values: ParameterValues): ConnectorScale | undefined {
  return connectorScaleOf('cylinder', values);
}

// Display and slider precision: a thousandth of a millimetre.
const DIGITS = 3;
const FACTOR = 10 ** DIGITS;
// Absorbs the binary roundoff of a bound that is a decimal in exact arithmetic, such as 38,5 computed as
// 38,49999999999999; a ten-billionth of a millimetre, well inside the plans' roundoff tolerance.
const ROUNDOFF_THOUSANDTHS = 1e-7;
const PERCENT_FACTOR = 100;

/**
 * Feasible millimetres for a slider: rounded inwards to thousandths, so that every slider and button position, and a
 * typed copy of a shown end, is a feasible value. An interval too narrow to hold a thousandth keeps its exact ends
 * rather than reversing them; undefined when no value is feasible.
 */
export function physicalRange(
  interval: { readonly min: number; readonly max: number } | null,
  increment: number,
): StepRange | undefined {
  if (interval === null || !(interval.min <= interval.max)) return undefined;
  // + 0 turns a rounded −0 into 0, which would otherwise read "-0".
  const min = Math.ceil(interval.min * FACTOR - ROUNDOFF_THOUSANDTHS) / FACTOR + 0;
  const max = Math.floor(interval.max * FACTOR + ROUNDOFF_THOUSANDTHS) / FACTOR + 0;
  return min <= max ? { min, max, increment } : { min: interval.min, max: interval.max, increment };
}

/**
 * A vertical plane's allowed distance from the axis in percent of r, for a slider: rounded inwards to hundredths of a
 * percent, and symmetric. Both ends stay reachable, as stepping and the slider stop at them even when they are not
 * multiples of the step.
 */
export function percentRange({ min, max }: { readonly min: number; readonly max: number }, increment: number): StepRange {
  const inwards = (value: number) => Math.floor(value * PERCENT_FACTOR + ROUNDOFF_THOUSANDTHS) / PERCENT_FACTOR;
  return { min: -inwards(-min) + 0, max: inwards(max) + 0, increment };
}

/**
 * A plane's allowed angles in degrees, for a slider: rounded inwards to hundredths, so that every position is an allowed
 * angle. An interval too narrow to hold a hundredth keeps its exact ends rather than reversing them. Both ends stay
 * reachable, as stepping and the slider stop at them even when they are no multiples of the step.
 */
export function planeAngleRange({ min, max }: { readonly min: number; readonly max: number }, increment: number): StepRange {
  const low = Math.ceil(min * PERCENT_FACTOR - ROUNDOFF_THOUSANDTHS) / PERCENT_FACTOR;
  const high = Math.floor(max * PERCENT_FACTOR + ROUNDOFF_THOUSANDTHS) / PERCENT_FACTOR;
  return low <= high ? { min: low, max: high, increment } : { min, max, increment };
}

/** Millimetres for display: rounded to thousandths only here. */
export const formatMillimetres = (value: number): string => formatDecimal(Math.round(value * FACTOR) / FACTOR);

/** A stored value in millimetres, for display. */
export const formatPhysical = (value: number, unit: number): string => formatMillimetres(value * unit);

/**
 * The stored value for a length typed in millimetres. Twelve significant digits remove the binary roundoff of the
 * division, so that 3,3 mm at 1,5 mm per unit stores 2,2 rather than 2,1999999999999997; the remaining error, below a
 * nanometre, is within the plans' roundoff tolerance.
 */
export const storedValue = (physical: number, unit: number): number => Number((physical / unit).toPrecision(12));

/**
 * The stored text for what was typed in millimetres: the exact stored value for a number, or the text itself for a
 * draft that is not one yet, such as "" or "-", which validation then reports.
 */
export function storedText(typed: string, unit: number): string {
  const physical = parseDecimal(typed);
  return physical === undefined || !Number.isFinite(physical) ? typed : formatSteppedDecimal(storedValue(physical, unit));
}

/** The millimetres shown for a stored text: converted when it is a number, as typed otherwise. */
export function shownText(stored: string, unit: number): string {
  const value = parseDecimal(stored);
  return value === undefined || !Number.isFinite(value) ? stored : formatPhysical(value, unit);
}
