import type { CylinderShape, Section } from '@stereometry-3d/schema';
import { describe, expect, it } from 'vitest';
import { atSecondPlane, cutOfSection, planeOfSection, solidCut } from '../connectors/frame.ts';
import { roundDimensionsMm } from '../shapes/round.ts';
import type { ConstructionState, Pose } from './elements.ts';
import { constructionStateOf } from './index.ts';
import { addSecond, secondPoseOf, setNumber } from './motion.ts';
import { constructedSectionOf, cylinderPlaneSection } from './section.ts';
import { resolve } from './solve.ts';
import type { Vec } from './vector.ts';

const numbered = (state: ConstructionState, key: 'inclination' | 'direction', value: number) => {
  const result = setNumber(state, key, value);
  if ('problem' in result) throw new Error(result.problem.code);
  return result.state;
};
const sectionOf = (shape: CylinderShape, state: ConstructionState) => {
  const cut = constructedSectionOf(shape, SCALE, state);
  return 'section' in cut ? cut.section : undefined;
};

const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const SCALE = { longestDimensionMm: 80 } as const;

/** The engine's plane of a section: n·x = d in millimetres, the cylinder's lower base's centre at the origin. */
const enginePlane = (shape: CylinderShape, section: Section) => planeOfSection(solidCut(shape, SCALE, cutOfSection(section)));

/** The same plane, whichever way its normal points, as the builder's at radius 1 scaled to the engine's millimetres. */
function expectSamePlane(shape: CylinderShape, section: Section, pose: Pose) {
  const radius = roundDimensionsMm(shape, SCALE).radius;
  const { normal, offset } = enginePlane(shape, section);
  const sign = normal[0] * pose.normal[0] + normal[1] * pose.normal[1] + normal[2] * pose.normal[2] < 0 ? -1 : 1;
  for (const axis of [0, 1, 2]) expect(normal[axis]).toBeCloseTo(sign * (pose.normal[axis] as number), 9);
  expect(offset).toBeCloseTo(sign * pose.offset * radius, 6);
}

describe('the cylinder builder’s planes as the cylinder’s own sections', () => {
  for (const [name, shape] of [
    ['right', { kind: 'cylinder', heightRatio: 2, offsetRatio: 0 }],
    ['oblique', { kind: 'cylinder', heightRatio: 2, offsetRatio: 0.8 }],
  ] as const) {
    it(`${name}: parallel to the bases, across Y, parallel to the axis and any other: the engine cuts the very plane`, () => {
      const axis: Vec = [shape.offsetRatio, 0, shape.heightRatio];
      const cases: [string, Pose][] = [
        ['parallel-to-bases', { normal: [0, 0, 1], offset: 2 / 3 }],
        ['vertical', { normal: [0, 1, 0], offset: 0.3 }],
        ['vertical', { normal: [0, -1, 0], offset: 0.3 }],
        ['oblique', { normal: unit([0.3, -0.4, 0.8]), offset: 0.7 }],
        ['oblique', { normal: unit([-0.9, 0.2, 0.3]), offset: 0.1 }],
      ];
      // A plane parallel to the leaning axis: n ⊥ v, its horizontal part along 45°.
      const across = unit([Math.SQRT1_2 * axis[2], Math.SQRT1_2 * axis[2], -Math.SQRT1_2 * axis[0] - Math.SQRT1_2 * 0]);
      if (shape.offsetRatio !== 0) cases.push(['axis-parallel', { normal: across, offset: 0.2 }]);
      for (const [type, pose] of cases) {
        const section = cylinderPlaneSection(shape, pose);
        expect(section.type).toBe(type);
        expectSamePlane(shape, section, pose);
      }
    });
  }

  it('a right cylinder’s plane parallel to the axis in any direction is the plane at that distance from the axis', () => {
    const shape = { kind: 'cylinder', heightRatio: 2, offsetRatio: 0 } as const;
    // At d = r/2 from OO₁, its normal at 40° from +X: whatever the direction, the cut is the one at that distance.
    const direction = (40 * Math.PI) / 180;
    const pose: Pose = { normal: [Math.cos(direction), Math.sin(direction), 0], offset: 0.5 };
    const section = cylinderPlaneSection(shape, pose);
    expect(section).toMatchObject({ type: 'axis-parallel', offsetPercent: 50, directionDeg: 40 });
    expectSamePlane(shape, section, pose);
    const { normal, offset } = enginePlane(shape, section);
    expect(normal[2]).toBeCloseTo(0, 12);
    expect(Math.abs(offset)).toBeCloseTo(0.5 * roundDimensionsMm(shape, SCALE).radius, 6);
  });

  it('a plane through a base chord, its axis point beyond OO₁, is still the oblique section of the same plane', () => {
    const shape = { kind: 'cylinder', heightRatio: 2, offsetRatio: 0 } as const;
    // Through the chord y = 0,8 of the lower base at 75° to it: it meets the axis's line far above the upper base.
    const normal = unit([0, -Math.sin((75 * Math.PI) / 180), Math.cos((75 * Math.PI) / 180)]);
    const pose = { normal, offset: normal[1] * 0.8 };
    const section = cylinderPlaneSection(shape, pose);
    expect(section).toMatchObject({ type: 'oblique', inclinationDeg: 75, directionDeg: 90 });
    expect((section as { positionPercent: number }).positionPercent).toBeLessThan(0);
    expectSamePlane(shape, section, pose);
  });

  it('the second parallel plane is where the builder puts it, at its percentage of the engine’s polygonal extent', () => {
    const shape = { kind: 'cylinder', heightRatio: 2, offsetRatio: 0.8 } as const;
    let state = constructionStateOf(shape, {});
    state = numbered(numbered(state, 'inclination', 30), 'direction', 40);
    state = addSecond(state);
    const section = sectionOf(shape, state) as Section;
    expect(section.type).toBe('oblique');
    const resolution = resolve(state);
    if (resolution.status !== 'solved') throw new Error('not solved');
    expectSamePlane(shape, section, resolution.pose);
    expectSamePlane(shape, atSecondPlane(section), secondPoseOf(state.solid, resolution.pose, state.second as number));
  });

  it('a construction that gives no section gives the request none', () => {
    const shape = { kind: 'cylinder', heightRatio: 2, offsetRatio: 0 } as const;
    const onBase = constructionStateOf(shape, {
      conditions: [{ id: 'c1', relation: 'face-parallel', element: { kind: 'reference', plane: 'lower-base' } }],
      pose: { normal: [0, 0, 1], offset: 0 },
    });
    expect(constructedSectionOf(shape, SCALE, onBase)).toEqual({ problem: { code: 'no-section' } });
  });
});
