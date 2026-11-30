import { buildModelArtifacts, loadGeometryKernel, MODEL_SETTINGS_PATH } from '@stereometry-3d/engine';
import type { ShapeKind } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { readThreeMfPart } from '../../../../../packages/engine/src/export/three-mf.test-helper.ts';
import { type DisclosureGroup, type ParameterField, shapePanel } from '../shapes.ts';
import {
  canResetShapeParameters,
  initialParameterChoices,
  initialParameterTexts,
  magnetAllowancesChanged,
  type ParameterChoices,
  type ParameterTexts,
  resetMagnetAllowances,
  resetShapeParameters,
  resolveModelRequest,
} from './parameters.ts';

const kernel = await loadGeometryKernel();
const texts = (overrides: Partial<ParameterTexts> = {}): ParameterTexts => ({ ...initialParameterTexts(), ...overrides });
const choices = (overrides: Partial<ParameterChoices> = {}): ParameterChoices => ({ ...initialParameterChoices(), ...overrides });

const DEFAULT_SETTINGS = {
  type: 'magnet',
  count: 3,
  magnetDiameterMm: 6,
  magnetThicknessMm: 2,
  diameterAllowanceMm: 0.2,
  depthAllowanceMm: 0.1,
} as const;

const connectorGroup = (kind: ShapeKind, overrides: Partial<ParameterTexts>, chosen: ParameterChoices) => {
  const current = texts(overrides);
  const { values, sectionRanges, connectorStatus } = resolveModelRequest(kind, current, chosen, { connectorEdits: {} });
  const panel = shapePanel(kind, chosen, {
    values,
    sectionRanges,
    connectorStatus,
    magnetAllowancesChanged: magnetAllowancesChanged(kind, current),
  });
  const found = panel.type === 'parameters' ? panel.sections.find((group) => group.title === 'Кріплення') : undefined;
  if (found === undefined) throw new Error('No connector group');
  return found;
};

const disclosureOf = (fields: readonly ParameterField[]) =>
  fields.find((field): field is DisclosureGroup => field.type === 'disclosure') as DisclosureGroup;

describe('magnet pockets in the panel', () => {
  it('keeps no removed placement setting anywhere, which could override the automatic placement', () => {
    const keys = Object.keys(initialParameterTexts()).filter((key) => key.includes('Magnet'));
    expect(keys.filter((key) => /EdgeClearance|Wall|Spacing|Chamfer/.test(key))).toEqual([]);
    // Five fields for each of the nine solids with sections.
    expect(keys).toHaveLength(45);
  });

  it('shows the hole the allowances give, and restores those two alone', () => {
    const chosen = choices({ ballSection: 'horizontal', ballConnector: 'magnet' });
    const changed = {
      ballMagnetCount: '5',
      ballMagnetDiameterMm: '8',
      ballMagnetThicknessMm: '3',
      ballMagnetDiameterAllowanceMm: '0,35',
      ballMagnetDepthAllowanceMm: '0,25',
      printSizeMm: '120',
      ballSectionOffsetPercent: '20',
    };
    const disclosure = disclosureOf(connectorGroup('ball', changed, chosen).fields);
    expect(disclosure.fields).toContainEqual(expect.objectContaining({ text: 'Розмір отвору: Ø8,35 × 3,25 мм' }));
    expect(disclosure.fields.at(-1)).toMatchObject({ disabled: false });
    const state = { texts: texts(changed), choices: chosen };
    expect(magnetAllowancesChanged('ball', state.texts)).toBe(true);
    const restored = resetMagnetAllowances('ball', state);
    expect(restored.texts).toEqual({ ...state.texts, ballMagnetDiameterAllowanceMm: '0,2', ballMagnetDepthAllowanceMm: '0,1' });
    expect(restored.choices).toBe(state.choices);
    expect(magnetAllowancesChanged('ball', restored.texts)).toBe(false);
  });

  it('refuses settings outside their windows and a fractional count, in Ukrainian', () => {
    const chosen = choices({ ballSection: 'horizontal', ballConnector: 'magnet' });
    const errorsOf = (overrides: Partial<ParameterTexts>) => resolveModelRequest('ball', texts(overrides), chosen).errors;
    expect(errorsOf({ ballMagnetCount: '2,5' })).toEqual({ ballMagnetCount: 'Введіть ціле число пар від 1 до 12.' });
    expect(errorsOf({ ballMagnetCount: '13' })).toEqual({ ballMagnetCount: 'Допустимі значення — від 1 до 12.' });
    expect(errorsOf({ ballMagnetDiameterMm: '0' })).toEqual({ ballMagnetDiameterMm: 'Допустимі значення — від 1 мм до 30 мм.' });
    expect(errorsOf({ ballMagnetDepthAllowanceMm: '1,05' })).toEqual({
      ballMagnetDepthAllowanceMm: 'Допустимі значення — від 0 мм до 1 мм.',
    });
    expect(errorsOf({ ballMagnetThicknessMm: 'abc' }).ballMagnetThicknessMm).toMatch(/^Введіть число/);
  });

  it('a whole reset returns the magnets to their defaults', () => {
    const state = {
      texts: texts({ cylinderMagnetCount: '5', cylinderMagnetDiameterMm: '8' }),
      choices: choices({ cylinderSection: 'parallel-to-bases', cylinderConnector: 'magnet' }),
    };
    expect(canResetShapeParameters('cylinder', state)).toBe(true);
    const reset = resetShapeParameters('cylinder', state);
    expect(reset.texts).toMatchObject({ cylinderMagnetCount: '3', cylinderMagnetDiameterMm: '6' });
    expect(reset.choices.cylinderConnector).toBe('none');
  });

  it('the download holds the pockets of the request', async () => {
    const result = resolveModelRequest(
      'ball',
      texts({ ballMagnetCount: '4', ballMagnetDiameterMm: '5' }),
      choices({ ballSection: 'horizontal', ballConnector: 'magnet' }),
    );
    if (result.spec === undefined) throw new Error('expected a model');
    const artifacts = await buildModelArtifacts(kernel, result.spec, result.settingsInput);
    const json = JSON.parse(readThreeMfPart(artifacts.printFile.bytes, MODEL_SETTINGS_PATH) as string);
    expect(json.sourceModel.connector.settings).toEqual({ ...DEFAULT_SETTINGS, count: 4, magnetDiameterMm: 5 });
    expect(json.sourceModel.connector.dimensions).toMatchObject({ holeDiameterMm: 5.2, holeDepthMm: 2.1, magnetsTotal: 8 });
    expect(artifacts.model.solids.map((solid) => solid.part)).toEqual(['lower', 'upper']);
  });
});
