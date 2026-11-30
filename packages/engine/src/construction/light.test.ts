import { describe, expect, it, vi } from 'vitest';

// Any import of the geometry kernel by the light entry point fails this file: the construction needs no WASM.
vi.mock('manifold-3d', () => {
  throw new Error('The construction loaded the geometry kernel.');
});

describe('the construction entry point', () => {
  it('resolves a construction without loading the geometry kernel', async () => {
    const { resolveConstruction } = await import('./index.ts');
    const result = resolveConstruction({
      shape: { kind: 'cone', heightRatio: 2, offsetRatio: 0 },
      construction: {},
      scale: { longestDimensionMm: 80 },
    });
    expect(result.section).toEqual({ type: 'parallel-to-bases', positionPercent: 50 });
    expect(result.outlines[0]?.length).toBeGreaterThanOrEqual(32);
  });
});
