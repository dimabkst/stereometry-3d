import { roundDimensionsMm } from '@stereometry-3d/engine';
import { constructionSolidOf, resolvedState } from '@stereometry-3d/engine/construction';
import type { ConeShape, CylinderShape } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { constructionGeometry } from './constructionView.ts';
import { addCondition, editNumber, initialBuilder, startBuilder } from './planeBuilder.ts';
import { builderOverlay, initialTools } from './planeBuilderView.ts';

const SCALE = { longestDimensionMm: 80 } as const;

/** The section outlines the construction view draws, back in the model's millimetres, Z up: glTF (x, z, −y) in metres. */
function outlines(shape: CylinderShape | ConeShape, state: ReturnType<typeof startBuilder>) {
  const result = resolvedState(shape, state, SCALE);
  const geometry = constructionGeometry(shape, SCALE, {
    builder: builderOverlay(state, initialTools()),
    outlines: result.outlines,
    frameScaleMm: result.frameScaleMm,
  });
  if (geometry === undefined) throw new Error('no geometry');
  return geometry.sections.map((ids) =>
    ids.map((id) => {
      const [x, y, z] = geometry.points[id] as readonly [number, number, number];
      return [x * 1000, -z * 1000, y * 1000] as const;
    }),
  );
}

describe('the section a cylinder’s plane parallel to its bases makes is drawn, not only the plane', () => {
  for (const [name, offsetRatio] of [
    ['right', 0],
    ['oblique', 0.8],
  ] as const) {
    for (const t of [0.25, 0.5, 0.8]) {
      it(`${name}, at ${t} of the height: a closed circle of radius R about O + t(O₁ − O), the cut's own polygon`, () => {
        const shape = { kind: 'cylinder', heightRatio: 2, offsetRatio } as const;
        const solid = constructionSolidOf({ kind: 'cylinder', heightRatio: 2, offsetRatio: offsetRatio });
        const state = editNumber(
          addCondition(startBuilder(initialBuilder(solid)), 'face-parallel', { kind: 'reference', plane: 'lower-base' }),
          'position',
          String(100 * t),
        );
        const [outline] = outlines(shape, state);
        // r = 80 / max(2 + d, 2) mm; the circle's centre moved by t along the axis.
        const radius = 80 / Math.max(2 + offsetRatio, 2);
        const centre = [t * offsetRatio * radius, 0, t * 2 * radius];
        expect(outline?.length ?? 0).toBeGreaterThanOrEqual(32);
        for (const [x, y, z] of outline ?? []) {
          expect(z).toBeCloseTo(centre[2] as number, 6);
          const reach = Math.hypot(x - (centre[0] as number), y);
          expect(reach).toBeLessThanOrEqual(radius + 1e-6);
          expect(reach).toBeGreaterThan(radius * Math.cos(Math.PI / 64));
        }
      });
    }
  }

  it('a right cylinder’s plane perpendicular to OO₁ is the same circle; a second parallel plane draws its own', () => {
    const shape = { kind: 'cylinder', heightRatio: 2, offsetRatio: 0 } as const;
    const solid = constructionSolidOf({ kind: 'cylinder', heightRatio: 2, offsetRatio: 0 });
    const state = editNumber(
      addCondition(startBuilder(initialBuilder(solid)), 'perpendicular', { kind: 'axis' }),
      'position',
      '30',
    );
    const [outline] = outlines(shape, state);
    for (const [, , z] of outline ?? []) expect(z).toBeCloseTo(0.3 * 80, 6);
    const both = outlines(shape, { ...state, second: 70 });
    expect(both).toHaveLength(2);
    for (const [, , z] of both[1] ?? []) expect(z).toBeCloseTo(0.7 * 80, 6);
  });
});

describe('the section a cone’s plane parallel to its base makes is drawn: a circle of (1 − t)R about O + t(S − O)', () => {
  for (const [name, offsetRatio] of [
    ['right', 0],
    ['oblique', 0.8],
  ] as const) {
    for (const t of [1 / 3, 1 / 2]) {
      it(`${name}, at t = ${t.toFixed(3)}`, () => {
        const shape = { kind: 'cone', heightRatio: 2, offsetRatio } as const;
        const state = editNumber(
          addCondition(
            startBuilder(initialBuilder(constructionSolidOf({ kind: 'cone', heightRatio: 2, offsetRatio: offsetRatio }))),
            'face-parallel',
            {
              kind: 'reference',
              plane: 'base',
            },
          ),
          'position',
          String(100 * t),
        );
        const [outline] = outlines(shape, state);
        // The engine's own radius: an apex leaning within the base's width leaves the box 2r wide.
        const radius = roundDimensionsMm(shape, SCALE).radius;
        const centre = [t * offsetRatio * radius, 0, t * 2 * radius];
        expect(outline?.length ?? 0).toBeGreaterThanOrEqual(32);
        for (const [x, y, z] of outline ?? []) {
          expect(z).toBeCloseTo(centre[2] as number, 6);
          const reach = Math.hypot(x - (centre[0] as number), y);
          expect(reach).toBeLessThanOrEqual((1 - t) * radius + 1e-6);
          expect(reach).toBeGreaterThan((1 - t) * radius * Math.cos(Math.PI / 64) - 1e-6);
        }
      });
    }
  }
});
