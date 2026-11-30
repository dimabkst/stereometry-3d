import {
  type ConnectorProfile,
  DEFAULT_CONNECTOR_PROFILE,
  DEFAULT_ROUND_CONNECTOR,
  type DovetailEntrance,
  type ModelSpecInput,
  type ShapeKind,
} from '@stereometry-3d/schema';
import { faceName, type SegmentKey, segmentKey, segmentName, segmentOf, vertexName } from './names.ts';
import type { ConnectorChoice, ParameterChoices, ParameterValues, SectionChoice } from './parameters.ts';

/**
 * The solids whose sections are planes through their named vertices: a cube, the parallelepipeds and the prisms, each a prism
 * over its base with 2n vertices, and the pyramids and the tetrahedron, each a pyramid with n + 1; see `PrismTopology`.
 */
export const BOX_SOLIDS = ['cube', 'cuboid', 'parallelepiped', 'prism', 'pyramid', 'tetrahedron'] as const;

export type BoxSolid = (typeof BOX_SOLIDS)[number];

export const isBoxSolid = (kind: ShapeKind): kind is BoxSolid => (BOX_SOLIDS as readonly string[]).includes(kind);

/** The numeric fields of a box solid's connector and section plate, each solid with its own, as every other solid has. */
export const BOX_NUMBER_FIELDS = [
  'DovetailSize',
  'DovetailLengthPercent',
  'DovetailClearanceMm',
  'RoundSpacingPercent',
  'RoundDiameter',
  'RoundDepth',
  'PlugClearanceMm',
  'DowelLowerClearanceMm',
  'DowelUpperClearanceMm',
  'PlateThicknessMm',
  'PlateMarginMm',
] as const;

type BoxNumberField = (typeof BOX_NUMBER_FIELDS)[number];

export type BoxNumberKey = `${BoxSolid}${BoxNumberField}`;

export type { SegmentKey };

/**
 * A box solid's choices: its section's type and second plane, which the request derives from the builder's resolved section and
 * never stores, and the connector's choices as other solids have them.
 */
type BoxChoiceFields = {
  Section: SectionChoice;
  SecondCut: boolean;
  Connector: ConnectorChoice;
  DovetailEntrance: DovetailEntrance;
  RoundCount: 1 | 2;
  RoundProfile: ConnectorProfile;
  PartsSeparated: boolean;
  /** Whether each of the section's planes carries a section plate. */
  Plate: boolean;
};

type BoxChoiceField = keyof BoxChoiceFields;

export type BoxChoices = {
  [Key in `${BoxSolid}${BoxChoiceField}`]: Key extends `${BoxSolid}${infer Field extends BoxChoiceField}`
    ? BoxChoiceFields[Field]
    : never;
};

export const BOX_CHOICE_FIELDS = [
  'Section',
  'SecondCut',
  'Connector',
  'DovetailEntrance',
  'RoundCount',
  'RoundProfile',
  'PartsSeparated',
  'Plate',
] as const satisfies readonly BoxChoiceField[];

/** One solid's keys, each a key of every box solid so that the code that reads them serves them all. */
export type BoxKeysOf = {
  readonly [Field in BoxNumberField]: `${BoxSolid}${Field}`;
} & {
  readonly [Field in BoxChoiceField]: `${BoxSolid}${Field}`;
};

export const boxKeysOf = (solid: BoxSolid) =>
  Object.fromEntries(
    [...BOX_NUMBER_FIELDS, ...BOX_CHOICE_FIELDS].map((field) => [field, `${solid}${field}`]),
  ) as unknown as BoxKeysOf;

export { faceName, segmentKey, segmentName, segmentOf, vertexName };

type BaseChoices = Pick<ParameterChoices, 'prismBaseType' | 'prismBaseSides' | 'pyramidBaseType' | 'pyramidBaseSides'>;

/** The solid from valid values, its displacement included, and for a prism its chosen base; undefined while one is not valid. */
export function boxShapeOf(
  kind: BoxSolid,
  values: ParameterValues,
  choices: BaseChoices | undefined,
): Extract<ModelSpecInput['shape'], { kind: BoxSolid }> | undefined {
  if (kind === 'cube' || kind === 'tetrahedron') return { kind };
  if (kind === 'pyramid') {
    // The base is chosen, not typed: without the choices there is no pyramid.
    if (choices === undefined) return undefined;
    const { pyramidHeightRatio: heightRatio, pyramidApexXRatio: apexXRatio, pyramidApexYRatio: apexYRatio } = values;
    if (heightRatio === undefined || apexXRatio === undefined || apexYRatio === undefined) return undefined;
    const apex = { kind, heightRatio, apexXRatio, apexYRatio } as const;
    switch (choices.pyramidBaseType) {
      case 'regular':
        return { ...apex, baseType: 'regular', baseSides: choices.pyramidBaseSides };
      case 'triangle':
      case 'parallelogram': {
        const [baseSideRatio, baseAngleDeg] =
          choices.pyramidBaseType === 'triangle'
            ? [values.pyramidTriangleSideRatio, values.pyramidTriangleAngleDeg]
            : [values.pyramidParallelogramSideRatio, values.pyramidParallelogramAngleDeg];
        if (baseSideRatio === undefined || baseAngleDeg === undefined) return undefined;
        return { ...apex, baseType: choices.pyramidBaseType, baseSideRatio, baseAngleDeg };
      }
      case 'rectangle': {
        const baseSideRatio = values.pyramidRectangleSideRatio;
        return baseSideRatio === undefined ? undefined : { ...apex, baseType: 'rectangle', baseSideRatio };
      }
      case 'rhombus': {
        const baseAngleDeg = values.pyramidRhombusAngleDeg;
        return baseAngleDeg === undefined ? undefined : { ...apex, baseType: 'rhombus', baseAngleDeg };
      }
      case 'trapezoid': {
        const {
          pyramidTrapezoidSideRatio: parallelSideRatio,
          pyramidTrapezoidHeightRatio: baseHeightRatio,
          pyramidTrapezoidShiftRatio: baseShiftRatio,
        } = values;
        if (parallelSideRatio === undefined || baseHeightRatio === undefined || baseShiftRatio === undefined) return undefined;
        return { ...apex, baseType: 'trapezoid', parallelSideRatio, baseHeightRatio, baseShiftRatio };
      }
    }
  }
  if (kind === 'cuboid') {
    const { cuboidWidthRatio: widthRatio, cuboidHeightRatio: heightRatio } = values;
    return widthRatio === undefined || heightRatio === undefined ? undefined : { kind, widthRatio, heightRatio };
  }
  if (kind === 'prism') {
    // The base is chosen, not typed: without the choices there is no prism.
    if (choices === undefined) return undefined;
    const { prismHeightRatio: heightRatio, prismOffsetXRatio: offsetXRatio, prismOffsetYRatio: offsetYRatio } = values;
    if (heightRatio === undefined || offsetXRatio === undefined || offsetYRatio === undefined) return undefined;
    const tilt = { kind, heightRatio, offsetXRatio, offsetYRatio } as const;
    switch (choices.prismBaseType) {
      case 'regular':
        return { ...tilt, baseType: 'regular', baseSides: choices.prismBaseSides };
      case 'triangle': {
        const { prismTriangleSideRatio: baseSideRatio, prismTriangleAngleDeg: baseAngleDeg } = values;
        if (baseSideRatio === undefined || baseAngleDeg === undefined) return undefined;
        return { ...tilt, baseType: 'triangle', baseSideRatio, baseAngleDeg };
      }
      case 'parallelogram': {
        const { prismParallelogramSideRatio: baseSideRatio, prismParallelogramAngleDeg: baseAngleDeg } = values;
        if (baseSideRatio === undefined || baseAngleDeg === undefined) return undefined;
        return { ...tilt, baseType: 'parallelogram', baseSideRatio, baseAngleDeg };
      }
      case 'rectangle': {
        const baseSideRatio = values.prismRectangleSideRatio;
        return baseSideRatio === undefined ? undefined : { ...tilt, baseType: 'rectangle', baseSideRatio };
      }
      case 'rhombus': {
        const baseAngleDeg = values.prismRhombusAngleDeg;
        return baseAngleDeg === undefined ? undefined : { ...tilt, baseType: 'rhombus', baseAngleDeg };
      }
      case 'trapezoid': {
        const {
          prismTrapezoidSideRatio: parallelSideRatio,
          prismTrapezoidHeightRatio: baseHeightRatio,
          prismTrapezoidShiftRatio: baseShiftRatio,
        } = values;
        if (parallelSideRatio === undefined || baseHeightRatio === undefined || baseShiftRatio === undefined) return undefined;
        return { ...tilt, baseType: 'trapezoid', parallelSideRatio, baseHeightRatio, baseShiftRatio };
      }
    }
  }
  const {
    parallelepipedBaseSideRatio: baseSideRatio,
    parallelepipedHeightRatio: heightRatio,
    parallelepipedBaseAngleDeg: baseAngleDeg,
    parallelepipedOffsetXRatio: offsetXRatio,
    parallelepipedOffsetYRatio: offsetYRatio,
  } = values;
  if (
    baseSideRatio === undefined ||
    heightRatio === undefined ||
    baseAngleDeg === undefined ||
    offsetXRatio === undefined ||
    offsetYRatio === undefined
  )
    return undefined;
  return { kind, baseSideRatio, heightRatio, baseAngleDeg, offsetXRatio, offsetYRatio };
}

/** The initial choices of each box solid: no section, the parts apart once there is one, no connector and no plate. */
export const initialBoxChoices = (): BoxChoices =>
  Object.fromEntries(
    BOX_SOLIDS.flatMap((solid) => {
      const initial: BoxChoiceFields = {
        Section: 'none',
        SecondCut: false,
        Connector: 'none',
        DovetailEntrance: 'standard',
        RoundCount: DEFAULT_ROUND_CONNECTOR.count,
        RoundProfile: DEFAULT_CONNECTOR_PROFILE,
        PartsSeparated: true,
        Plate: false,
      };
      return Object.entries(initial).map(([field, value]) => [`${solid}${field}`, value]);
    }),
  ) as BoxChoices;
