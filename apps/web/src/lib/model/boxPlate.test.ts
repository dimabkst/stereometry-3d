/**
 * A polyhedron's section plate in the request and the sidebar: the same switch, thickness and margin as a round solid's, on one
 * plane or on each of two parallel ones, hidden while the section is built on the model.
 */
import { constructionSolidOf } from '@stereometry-3d/engine/construction';
import type { PlaneConstruction } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { type ParameterField, type ParameterSection, shapePanel } from '../shapes.ts';
import {
  initialParameterChoices,
  initialParameterTexts,
  type ParameterChoices,
  type ParameterTexts,
  plateChosen,
  resolveModelRequest,
} from './parameters.ts';
import { initialBuilder, startBuilder } from './planeBuilder.ts';
import { builderPanel, initialTools } from './planeBuilderView.ts';

/** A cube's plane parallel to its base ABCD at the given share of its height, and a second one at that percentage. */
const cubeParallel = (share: number, second?: number): PlaneConstruction => ({
  conditions: [{ id: 'c1', relation: 'face-parallel', element: { kind: 'face', face: 'ABCD' } }],
  pose: { normal: [0, 0, 1], offset: share },
  ...(second === undefined ? {} : { second }),
});

/** A plane of the cube by its pose alone, tilted towards +X and +Y. */
const cubeInclined: PlaneConstruction = {
  pose: { normal: [0.3, 0.2, Math.sqrt(1 - 0.13)], offset: 0.45 },
};

const request = (construction: PlaneConstruction, texts: Partial<ParameterTexts> = {}, choices: Partial<ParameterChoices> = {}) =>
  resolveModelRequest(
    'cube',
    { ...initialParameterTexts(), ...texts },
    { ...initialParameterChoices(), cubePlate: true, ...choices },
    { builder: { construction } },
  );

describe('a polyhedron’s section plate in the request', () => {
  it('rides on the builder’s plane with the typed thickness and margin, inclined planes included', () => {
    for (const construction of [cubeParallel(0.5), cubeInclined]) {
      const resolved = request(construction);
      expect(resolved.errors).toEqual({});
      expect(resolved.spec?.section).toMatchObject({ type: 'construction', plate: { thicknessMm: 1.6, marginMm: 10 } });
      expect(resolved.sectionRanges?.cubePlateThicknessMm).toEqual({ min: 1.2, max: 4 });
    }
    // Off, the request carries none, while the range still says whether one would fit.
    const off = request(cubeParallel(0.5), {}, { cubePlate: false });
    expect(off.spec?.section).not.toHaveProperty('plate');
    expect(off.sectionRanges?.cubePlateThicknessMm).toEqual({ min: 1.2, max: 4 });
  });

  it('stays on beside a second parallel plane, one plate on each, unlike a round solid’s', () => {
    const resolved = request(cubeParallel(0.3, 70));
    expect(resolved.errors).toEqual({});
    expect(resolved.spec?.section).toMatchObject({ construction: { second: 70 }, plate: { thicknessMm: 1.6, marginMm: 10 } });
    expect(plateChosen('cube', resolved.choices as ParameterChoices)).toBe(true);
    expect(plateChosen('cylinder', { ...initialParameterChoices(), cylinderPlate: true, cylinderSecondCut: true })).toBe(false);
  });

  it('says how thick the plates may be where the part between them would grow too thin', () => {
    // 80 mm, the planes 12 % = 9,6 mm apart: the middle part keeps 8 mm, which leaves 1,6 mm for the plates.
    const thick = request(cubeParallel(0.4, 52), { cubePlateThicknessMm: '2' });
    expect(thick.errors.cubePlateThicknessMm).toBe(
      'За цього положення перерізів допустимо від 1,2 мм до 1,6 мм: усі частини мають лишатися придатними до друку.',
    );
    expect(thick.spec).toBeUndefined();
    expect(request(cubeParallel(0.4, 52), { cubePlateThicknessMm: '1,6' }).errors).toEqual({});
  });
});

const fieldsOf = (sections: readonly ParameterSection[]): ParameterField[] => sections.flatMap((group) => group.fields);
const keysOf = (fields: readonly ParameterField[]) => fields.map((field) => ('key' in field ? field.key : undefined));

describe('a polyhedron’s section plate in the sidebar', () => {
  const resolved = request(cubeParallel(0.3, 70));
  const choices = resolved.choices as ParameterChoices;
  const builder = startBuilder(initialBuilder(constructionSolidOf({ kind: 'cube' })));
  const panelOf = (picking: boolean) =>
    shapePanel('cube', choices, {
      values: resolved.values,
      sectionRanges: resolved.sectionRanges,
      planeBuilder: { ...builderPanel(builder, initialTools(), { picking, limit: undefined, direction: 0 }), second: undefined },
    });

  it('offers the switch, the thickness and the margin once the section is done, and hides them while it is built', () => {
    const done = panelOf(false);
    if (done.type !== 'parameters') throw new Error('No parameters');
    const shown = keysOf(fieldsOf(done.sections));
    expect(shown).toEqual(
      expect.arrayContaining(['cubePartsSeparated', 'cubePlate', 'cubePlateThicknessMm', 'cubePlateMarginMm']),
    );
    const group = done.sections.find((each) => each.key === 'cube-section');
    expect(group?.status?.text).toBe('з пластиною');
    const picking = panelOf(true);
    if (picking.type !== 'parameters') throw new Error('No parameters');
    const hidden = keysOf(fieldsOf(picking.sections));
    for (const key of ['cubePartsSeparated', 'cubePlate', 'cubePlateThicknessMm', 'cubePlateMarginMm']) {
      expect(hidden).not.toContain(key);
    }
  });
});
