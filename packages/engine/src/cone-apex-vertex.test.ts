import type { ModelSpecInput } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { buildModelArtifacts } from './artifacts.ts';
import { readThreeMf } from './export/three-mf.test-helper.ts';
import { loadGeometryKernel } from './kernel.ts';
import { findMeshDefects, measureMesh } from './mesh.ts';

const kernel = await loadGeometryKernel();

describe('a cone cut through its apex and a vertex of its base polygon', () => {
  // The plane SAB of A at φ = 0°, a vertex of the base polygon, and B at 150°: turned onto the bed, a part's cut once rounded
  // to a sliver in float32, which the print file refused.
  it('exports closed parts, which add up to the cone', async () => {
    const spec: ModelSpecInput = {
      shape: { kind: 'cone', heightRatio: 2, offsetRatio: 0 },
      scale: { longestDimensionMm: 80 },
      section: { type: 'oblique-apex', inclinationDeg: 82.626359989, directionDeg: 255 },
    };
    const artifacts = await buildModelArtifacts(kernel, spec);
    const { model } = readThreeMf(artifacts.printFile.bytes);
    expect(model.objects).toHaveLength(2);
    for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
    const total = model.objects.reduce((sum, { mesh }) => sum + measureMesh(mesh).volume, 0);
    const whole = artifacts.model.solids.reduce((sum, solid) => sum + measureMesh(solid.mesh).volume, 0);
    expect(total / whole).toBeCloseTo(1, 6);
  });
});
