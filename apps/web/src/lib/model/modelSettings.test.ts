import { buildModelArtifacts, loadGeometryKernel, MODEL_SETTINGS_PATH } from '@stereometry-3d/engine';
import { describe, expect, it } from 'vitest';
import { readThreeMfPart } from '../../../../../packages/engine/src/export/three-mf.test-helper.ts';
import { initialParameterChoices, initialParameterTexts, resolveModelRequest } from './parameters.ts';
import { initialTiltModes } from './tilt.ts';

const kernel = await loadGeometryKernel();

const settingsOf = (bytes: Uint8Array) => {
  const part = readThreeMfPart(bytes, MODEL_SETTINGS_PATH);
  if (part === undefined) throw new Error('No settings part');
  return JSON.parse(part);
};

describe('the settings a download records come from the request that generated it', () => {
  // r = 30 mm and H = 100 mm.
  const choices = { ...initialParameterChoices(), cylinderSection: 'parallel-to-bases', cylinderConnector: 'dowel' } as const;
  const texts = { ...initialParameterTexts(), printSizeMm: '100', cylinderHeightRatio: '3,3333333333' };

  it('the default offset input keeps the offsets', async () => {
    const leaning = { ...texts, cylinderOffsetRatio: '0,5' };
    const request = resolveModelRequest('cylinder', leaning, { ...choices, cylinderSection: 'none' });
    if (request.spec === undefined) throw new Error('expected a model');
    expect(request.settingsInput).toEqual({ inclinationInput: { enteredAs: 'offsets' } });
    const json = settingsOf((await buildModelArtifacts(kernel, request.spec, request.settingsInput)).printFile.bytes);
    expect(json.sourceModel.shape).toEqual({
      kind: 'cylinder',
      heightRatio: 3.3333333333,
      offsetRatio: 0.5,
      inclinationInput: 'offsets',
      ratioReference: 'the base radius r',
    });
  });

  it('an angle input keeps the accepted inclination and direction, a nonzero one included', async () => {
    const prismTexts = { ...initialParameterTexts(), prismInclinationDeg: '70', prismDirectionDeg: '135' };
    const request = resolveModelRequest('prism', prismTexts, initialParameterChoices(), {
      tiltModes: { ...initialTiltModes(), prism: 'angle' },
    });
    if (request.spec === undefined) throw new Error('expected a model');
    expect(request.settingsInput).toEqual({ inclinationInput: { enteredAs: 'angles', inclinationDeg: 70, directionDeg: 135 } });
    const json = settingsOf((await buildModelArtifacts(kernel, request.spec, request.settingsInput)).printFile.bytes);
    expect(json.sourceModel.shape).toMatchObject({ inclinationInput: 'angles', inclinationDeg: 70, directionDeg: 135 });
    expect(json.sourceModel.shape).not.toHaveProperty('offsetXRatio');
    expect(json.sourceModel.shape).not.toHaveProperty('offsetYRatio');
    // A cylinder's angle has no direction of its own: that of the offset it gave, along +X.
    const cylinder = resolveModelRequest(
      'cylinder',
      { ...texts, cylinderInclinationDeg: '70' },
      { ...choices, cylinderSection: 'none' },
      { tiltModes: { ...initialTiltModes(), cylinder: 'angle' } },
    );
    if (cylinder.spec === undefined) throw new Error('expected a model');
    const round = settingsOf((await buildModelArtifacts(kernel, cylinder.spec, cylinder.settingsInput)).printFile.bytes);
    expect(round.sourceModel.shape).toEqual({
      kind: 'cylinder',
      heightRatio: 3.3333333333,
      inclinationInput: 'angles',
      inclinationDeg: 70,
      directionDeg: 0,
      ratioReference: 'the base radius r',
    });
  });
});
