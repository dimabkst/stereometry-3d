import { buildModelArtifacts, loadGeometryKernel, MODEL_SETTINGS_PATH } from '@stereometry-3d/engine';
import { describe, expect, it } from 'vitest';
import { readThreeMfPart } from '../../../../../packages/engine/src/export/three-mf.test-helper.ts';
import { shapePanel } from '../shapes.ts';
import {
  canResetShapeParameters,
  dovetailIssueMessage,
  initialParameterChoices,
  initialParameterTexts,
  type ParameterChoices,
  type ParameterState,
  type ParameterTexts,
  PLATE_TWIST_NOTICE,
  PLATE_UNAVAILABLE_ELSEWHERE_MESSAGE,
  plateConnectorFallback,
  resetShapeParameters,
  resolveModelRequest,
  roundConnectorIssueMessage,
} from './parameters.ts';

const kernel = await loadGeometryKernel();

const choices = (overrides: Partial<ParameterChoices> = {}): ParameterChoices => ({
  ...initialParameterChoices(),
  coneSection: 'parallel-to-bases',
  ...overrides,
});
const texts = (overrides: Partial<ParameterTexts> = {}): ParameterTexts => ({ ...initialParameterTexts(), ...overrides });
const request = (overrides: Partial<ParameterTexts> = {}, chosen: Partial<ParameterChoices> = {}, edits = {}) =>
  resolveModelRequest('cone', texts(overrides), choices(chosen), { connectorEdits: edits });
const connectorGroup = (overrides: Partial<ParameterTexts> = {}, chosen: Partial<ParameterChoices> = {}) => {
  const { values, sectionRanges, connectorStatus } = request(overrides, chosen);
  const panel = shapePanel('cone', choices(chosen), { values, sectionRanges, connectorStatus });
  const found = panel.type === 'parameters' ? panel.sections.find((group) => group.title === 'Кріплення') : undefined;
  if (found === undefined) throw new Error('No connector group');
  return found;
};

describe('the section plate of a cone', () => {
  it('reset turns it off with its defaults, and keeps the print size', () => {
    const state: ParameterState = {
      texts: texts({ printSizeMm: '120', conePlateThicknessMm: '2,4', conePlateMarginMm: '15' }),
      choices: choices({ conePlate: true }),
    };
    expect(canResetShapeParameters('cone', state)).toBe(true);
    const reset = resetShapeParameters('cone', state);
    expect(reset.choices.conePlate).toBe(false);
    expect(reset.texts).toMatchObject({ printSizeMm: '120', conePlateThicknessMm: '1,6', conePlateMarginMm: '10' });
    // A changed thickness of a plate that is off changes nothing to reset.
    const hidden: ParameterState = { texts: texts({ conePlateThicknessMm: '2,4' }), choices: choices() };
    expect(canResetShapeParameters('cone', { ...hidden, choices: initialParameterChoices() })).toBe(false);
  });
});

describe('connectors through the plate', () => {
  it('offers dovetails, plugs and dowels, never the twist connector, which turns into none, said so', () => {
    const group = connectorGroup({}, { conePlate: true });
    const selector = group.fields[0] as unknown as { options: { value: string; disabled?: boolean }[] };
    expect(selector.options.filter((option) => !option.disabled).map((option) => option.value)).toEqual([
      'none',
      'dovetail',
      'plug',
      'dowel',
      'magnet',
    ]);
    const state: ParameterState = { texts: texts(), choices: choices({ conePlate: true, coneConnector: 'twist' }) };
    expect(plateConnectorFallback('cone', state)?.choices.coneConnector).toBe('none');
    expect(plateConnectorFallback('cone', { ...state, choices: choices({ coneConnector: 'twist' }) })).toBeUndefined();
    expect(
      plateConnectorFallback('cone', { ...state, choices: choices({ conePlate: true, coneConnector: 'dowel' }) }),
    ).toBeUndefined();
    const { values, sectionRanges } = request({}, { conePlate: true });
    const panel = shapePanel('cone', choices({ conePlate: true }), {
      values,
      sectionRanges,
      connectorNotice: PLATE_TWIST_NOTICE,
    });
    const connector = panel.type === 'parameters' ? panel.sections.find((part) => part.title === 'Кріплення') : undefined;
    expect(connector?.fields).toContainEqual(expect.objectContaining({ text: PLATE_TWIST_NOTICE, tone: 'status' }));
  });

  it('names the part and the plate in what it explains', () => {
    expect(dovetailIssueMessage({ code: 'backing-thin', part: 'upper', valueMm: 0.8, minimumMm: 1.2 }, 'cone-plate')).toBe(
      'За пазом у верхній частині лишається 0,8 мм, потрібно щонайменше 1,2 мм. Зменште висоту виступу, опустіть переріз або зменште товщину пластини.',
    );
    expect(roundConnectorIssueMessage({ code: 'base-thin', valueMm: 1, minimumMm: 1.2 }, 'plug', 1, 'cone-plate')).toBe(
      'Під виступом лишається 1 мм, потрібно щонайменше 1,2 мм нижньої частини. Підніміть переріз, зменште товщину пластини або збільште найбільший габарит.',
    );
  });
});

describe('the section plate of a ball', () => {
  const ballChoices = (overrides: Partial<ParameterChoices> = {}): ParameterChoices => ({
    ...initialParameterChoices(),
    ballSection: 'horizontal',
    ...overrides,
  });
  const ballRequest = (overrides: Partial<ParameterTexts> = {}, chosen: Partial<ParameterChoices> = {}) =>
    resolveModelRequest('ball', texts(overrides), ballChoices(chosen), { connectorEdits: {} });
  const ballGroup = (title: string, overrides: Partial<ParameterTexts> = {}, chosen: Partial<ParameterChoices> = {}) => {
    const { values, sectionRanges, connectorStatus } = ballRequest(overrides, chosen);
    const panel = shapePanel('ball', ballChoices(chosen), { values, sectionRanges, connectorStatus });
    const found = panel.type === 'parameters' ? panel.sections.find((group) => group.title === title) : undefined;
    if (found === undefined) throw new Error(`No ${title}`);
    return found;
  };

  it('offers the same switch and fields after the cut’s own, off at first, and the cut without it stays as it was', () => {
    expect(initialParameterChoices().ballPlate).toBe(false);
    expect(ballRequest().spec?.section).toEqual({ type: 'horizontal', offsetPercent: 0 });
    const plated = ballRequest({ ballSectionOffsetPercent: '30' }, { ballPlate: true, ballConnector: 'dowel' });
    expect(plated.errors).toEqual({});
    expect(plated.spec?.section).toMatchObject({
      type: 'horizontal',
      offsetPercent: 30,
      plate: { thicknessMm: 1.6, marginMm: 10 },
      connector: { type: 'dowel' },
    });
    const group = ballGroup('Переріз', {}, { ballPlate: true });
    expect(group.fields.map((field) => field.key).slice(-4)).toEqual([
      'ballPartsSeparated',
      'ballPlate',
      'ballPlateThicknessMm',
      'ballPlateMarginMm',
    ]);
    expect(group.status).toEqual({ text: 'з пластиною', highlighted: true });
    expect(group.help?.text).toContain('контур пластини охоплює весь екватор');
    const connector = ballGroup('Кріплення', {}, { ballPlate: true, ballConnector: 'plug' });
    expect(connector.help?.text).toContain('Виступ друкується разом із нижньою частиною');
    expect(connector.help?.text).toContain('кожна частина кулі без виступу лежить гранню біля пластини');
    const dovetail = ballGroup('Кріплення', {}, { ballPlate: true, ballConnector: 'dovetail' });
    // The tongues are the plate's: no part of the ball carries one that would keep it off its cut face.
    expect(dovetail.fields.some((field) => field.key === 'ball-connector-print-placement')).toBe(false);
  });

  it('narrows the thickness to what both caps keep, and is unavailable where none fits', () => {
    // R = 10 mm at 20 mm; at 75 % of r the upper cap reaches 2,5 mm.
    const tight = ballRequest(
      { printSizeMm: '20', ballSectionOffsetPercent: '75', ballPlateThicknessMm: '3' },
      { ballPlate: true },
    );
    expect(tight.sectionRanges?.ballPlateThicknessMm?.max).toBeCloseTo(2.6, 9);
    expect(tight.errors.ballPlateThicknessMm).toMatch(/^За цього перерізу допустимо від 1,2 мм до 2,6 мм/);
    // R = 5 mm at 10 mm; at 70 % the cap reaches 1,5 mm, too little for any plate.
    const none = ballGroup('Переріз', { printSizeMm: '10', ballSectionOffsetPercent: '70' });
    expect(none.fields.find((field) => field.key === 'ballPlate')).toMatchObject({ disabled: true });
    expect(none.fields).toContainEqual(expect.objectContaining({ text: PLATE_UNAVAILABLE_ELSEWHERE_MESSAGE }));
  });

  it('reset turns it off with its defaults and keeps the print size', () => {
    const state: ParameterState = {
      texts: texts({ printSizeMm: '120', ballPlateThicknessMm: '3', ballPlateMarginMm: '20' }),
      choices: ballChoices({ ballPlate: true }),
    };
    expect(canResetShapeParameters('ball', state)).toBe(true);
    const reset = resetShapeParameters('ball', state);
    expect(reset.choices.ballPlate).toBe(false);
    expect(reset.texts).toMatchObject({ printSizeMm: '120', ballPlateThicknessMm: '1,6', ballPlateMarginMm: '10' });
  });

  it('records the ball’s cut with its plate in the download', async () => {
    const result = ballRequest({ ballSectionOffsetPercent: '-20' }, { ballPlate: true, ballConnector: 'dovetail' });
    if (result.spec === undefined) throw new Error('expected a model');
    const artifacts = await buildModelArtifacts(kernel, result.spec, result.settingsInput);
    const json = JSON.parse(readThreeMfPart(artifacts.printFile.bytes, MODEL_SETTINGS_PATH) as string);
    expect(json.sourceModel.section).toEqual({
      type: 'horizontal',
      offsetPercent: -20,
      plate: { thicknessMm: 1.6, marginMm: 10 },
    });
    expect(artifacts.model.solids.map((solid) => solid.part)).toEqual(['lower', 'upper', 'plate']);
    expect(artifacts.printFile.fileName).toBe('ball-horizontal-section-plate.3mf');
  });
});

describe('the section plate of a cylinder', () => {
  it('names the part and the plate in what it explains', () => {
    expect(
      roundConnectorIssueMessage(
        { code: 'hole-bottom-thin', part: 'upper', valueMm: 1, minimumMm: 1.2 },
        'plug',
        1,
        'parallel-to-bases',
        'circle',
        true,
      ),
    ).toBe(
      'Під дном отвору у верхній частині лишається 1 мм, потрібно щонайменше 1,2 мм. Зменште заглиблення виступу або опустіть переріз, або зменште товщину пластини.',
    );
    expect(dovetailIssueMessage({ code: 'groove-wall-thin', part: 'lower', valueMm: 1, minimumMm: 1.2 }, 'vertical')).toBe(
      'Стінка біля паза у частині 1 — 1 мм, потрібно щонайменше 1,2 мм. Зменште висоту чи довжину виступу, товщину пластини або зменште зміщення від осі.',
    );
  });
});

describe('the plug through a ball’s plate', () => {
  it('names the ball’s own plate thickness in its height', () => {
    const chosen: ParameterChoices = {
      ...initialParameterChoices(),
      ballSection: 'horizontal',
      ballPlate: true,
      ballConnector: 'plug',
    };
    const result = resolveModelRequest('ball', texts({ ballPlateThicknessMm: '2,2' }), chosen, { connectorEdits: {} });
    const panel = shapePanel('ball', chosen, { values: result.values, sectionRanges: result.sectionRanges });
    const group = panel.type === 'parameters' ? panel.sections.find((part) => part.title === 'Кріплення') : undefined;
    const notes = group?.fields.flatMap((field) => (field.type === 'note' ? [field.text] : [])) ?? [];
    expect(notes.some((text) => text.includes('2,2 мм крізь пластину'))).toBe(true);
  });
});
