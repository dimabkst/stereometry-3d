import { resolveConstruction } from '@stereometry-3d/engine/construction';
import type { PlaneConstruction } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import {
  commitConnectorEdit,
  initialParameterChoices,
  initialParameterTexts,
  type ParameterState,
  resolveModelRequest,
} from './parameters.ts';

/** A plane parallel to a cylinder's lower base, its position the user's: 30 % of h = 2r. */
const CYLINDER_PARALLEL: PlaneConstruction = {
  conditions: [{ id: 'c1', relation: 'face-parallel', element: { kind: 'reference', plane: 'lower-base' } }],
  pose: { normal: [0, 0, 1], offset: 0.6 },
};

/** A cube's plane parallel to its base ABCD at the given share of its height. */
const cubeParallel = (share: number): PlaneConstruction => ({
  conditions: [{ id: 'c1', relation: 'face-parallel', element: { kind: 'face', face: 'ABCD' } }],
  pose: { normal: [0, 0, 1], offset: share },
});

describe('a request whose section is a builder’s construction', () => {
  it('carries the construction itself, with the plate typed beside it; the key is of the section the engine resolves', () => {
    const request = resolveModelRequest(
      'cylinder',
      initialParameterTexts(),
      { ...initialParameterChoices(), cylinderPlate: true },
      { builder: { construction: CYLINDER_PARALLEL } },
    );
    expect(request.errors).toEqual({});
    expect(request.spec?.section).toMatchObject({ type: 'construction', plate: { thicknessMm: 1.6, marginMm: 10 } });
    expect(request.choices?.cylinderSection).toBe('parallel-to-bases');
    // The engine resolves the very same construction to the cylinder's own section at 30 % of h.
    const resolved = resolveConstruction({
      shape: { kind: 'cylinder', heightRatio: 2, offsetRatio: 0 },
      construction: CYLINDER_PARALLEL,
      scale: { longestDimensionMm: 80 },
    });
    expect(resolved.section).toEqual({ type: 'parallel-to-bases', positionPercent: 30 });
    expect(request.key).toContain('"positionPercent":30');
  });

  it('takes a connector on the builder’s plane, checked against the engine’s section', () => {
    const request = resolveModelRequest(
      'cube',
      initialParameterTexts(),
      { ...initialParameterChoices(), cubeConnector: 'dovetail' },
      { builder: { construction: cubeParallel(0.5) } },
    );
    expect(request.errors).toEqual({});
    expect(request.spec?.section).toMatchObject({ type: 'construction', connector: { type: 'dovetail' } });
  });

  it('says a plane that cuts but cannot be printed, and makes no model of it', () => {
    const request = resolveModelRequest('cube', initialParameterTexts(), initialParameterChoices(), {
      builder: { construction: cubeParallel(0.05) },
    });
    expect(request.sectionLimit).toContain('від 10 % до 90 %');
    // No model of it: the last valid one stays on screen, never the whole solid passed off as this section.
    expect(request.spec).toBeUndefined();
    expect(request.errors).toEqual({});
  });

  it('gives no section while none is added, and none from the old section fields', () => {
    const none = resolveModelRequest('cube', initialParameterTexts(), initialParameterChoices(), {
      builder: { construction: undefined },
    });
    expect(none.spec?.section).toBeUndefined();
    const fields = resolveModelRequest('cylinder', initialParameterTexts(), {
      ...initialParameterChoices(),
      cylinderSection: 'parallel-to-bases',
    });
    expect(fields.spec?.section).toBeUndefined();
  });

  it('takes a cone’s plane parallel to SO wherever it lies, its connector’s span the engine’s section', () => {
    const raw = [-1.6, 1.2, 0.4];
    const size = Math.hypot(...raw);
    const normal = raw.map((value) => value / size) as [number, number, number];
    const construction: PlaneConstruction = { pose: { normal, offset: 1 / 3 } };
    const request = resolveModelRequest(
      'cone',
      { ...initialParameterTexts(), coneOffsetRatio: '0,5' },
      { ...initialParameterChoices(), coneConnector: 'magnet' },
      { builder: { construction } },
    );
    expect(request.sectionLimit).toBeUndefined();
    expect(request.errors).toEqual({});
    expect(request.choices?.coneSection).toBe('axis-parallel');
    expect(request.spec?.section).toMatchObject({ type: 'construction', connector: { type: 'magnet' } });
    expect(request.connectorScale?.spanMm).toBeGreaterThan(0);
    expect(request.cutHorizontal).toBe(false);
  });

  it('builds the chosen parallelogram family with its own fields alone, a square rectangle staying a rectangle', () => {
    const rhombus = resolveModelRequest(
      'prism',
      { ...initialParameterTexts(), prismRhombusAngleDeg: '70' },
      { ...initialParameterChoices(), prismBaseType: 'rhombus' },
    );
    expect(rhombus.spec?.shape).toEqual(expect.objectContaining({ baseType: 'rhombus', baseAngleDeg: 70 }));
    expect(rhombus.spec?.shape).not.toHaveProperty('baseSideRatio');
    const square = resolveModelRequest(
      'pyramid',
      { ...initialParameterTexts(), pyramidRectangleSideRatio: '1' },
      { ...initialParameterChoices(), pyramidBaseType: 'rectangle' },
    );
    expect(square.spec?.shape).toEqual(expect.objectContaining({ baseType: 'rectangle', baseSideRatio: 1 }));
    expect(square.spec?.shape).not.toHaveProperty('baseAngleDeg');
    const flat = resolveModelRequest(
      'prism',
      { ...initialParameterTexts(), prismParallelogramAngleDeg: '5' },
      { ...initialParameterChoices(), prismBaseType: 'parallelogram' },
    );
    expect(flat.errors.prismParallelogramAngleDeg).toBe('Допустимі значення — від 15° до 165°.');
  });

  it('keeps a round connector’s dimension typed by hand on a builder’s plane, whose section the stored choice does not name', () => {
    const choices = { ...initialParameterChoices(), cylinderConnector: 'plug' as const };
    const requestOf = (state: ParameterState) =>
      resolveModelRequest('cylinder', state.texts, state.choices, {
        connectorEdits: state.connectorEdits,
        builder: { construction: CYLINDER_PARALLEL },
      });
    const state: ParameterState = { texts: initialParameterTexts(), choices, connectorEdits: {} };
    expect(choices.cylinderSection).toBe('none');
    const fitted = requestOf(state).values.cylinderRoundDiameter as number;
    // Before the edit, what is shown becomes what is stored, in the context of this plane; then the typed value counts.
    const committed = commitConnectorEdit('cylinder', state, requestOf(state));
    expect(committed.connectorEdits?.cylinder).toBeTruthy();
    const typed = { ...committed, texts: { ...committed.texts, cylinderRoundDiameter: '0,1' } };
    expect(requestOf(typed).values.cylinderRoundDiameter).toBe(0.1);
    expect(fitted).not.toBe(0.1);
  });
});
