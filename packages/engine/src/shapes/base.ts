import { parallelogramVertices } from './parallelogram.ts';
import type { Vec2 } from './polygon.ts';
import { regularPolygonVertices } from './regular-polygon.ts';
import { trapezoidLegs, trapezoidVertices } from './trapezoid.ts';
import { triangleThirdSide, triangleVertices } from './triangle.ts';

/** The base fields of a prism or pyramid specification, by base type; the schema's shapes match these structurally. */
export type BaseShape =
  | { readonly baseType: 'regular'; readonly baseSides: number }
  | { readonly baseType: 'triangle'; readonly baseSideRatio: number; readonly baseAngleDeg: number }
  | { readonly baseType: 'parallelogram'; readonly baseSideRatio: number; readonly baseAngleDeg: number }
  | { readonly baseType: 'rectangle'; readonly baseSideRatio: number }
  | { readonly baseType: 'rhombus'; readonly baseAngleDeg: number }
  | {
      readonly baseType: 'trapezoid';
      readonly parallelSideRatio: number;
      readonly baseHeightRatio: number;
      readonly baseShiftRatio: number;
    };

/** The parallelogram's families as one: AD/AB and ∠BAD, a rectangle's angle 90°, a rhombus's sides equal. */
export function parallelogramOf(base: Extract<BaseShape, { baseType: 'rectangle' | 'rhombus' | 'parallelogram' }>): {
  readonly sideRatio: number;
  readonly angleDeg: number;
} {
  switch (base.baseType) {
    case 'rectangle':
      return { sideRatio: base.baseSideRatio, angleDeg: 90 };
    case 'rhombus':
      return { sideRatio: 1, angleDeg: base.baseAngleDeg };
    case 'parallelogram':
      return { sideRatio: base.baseSideRatio, angleDeg: base.baseAngleDeg };
  }
}

/**
 * The base with its reference edge a0 = 1 along +X, counter-clockwise seen from +Z and centred at its area centroid:
 * the centre of a regular polygon or parallelogram, the centroid of a triangle or trapezoid.
 */
export function baseVertices(base: BaseShape): Vec2[] {
  switch (base.baseType) {
    case 'regular':
      return regularPolygonVertices(base.baseSides);
    case 'triangle':
      return triangleVertices(1, base.baseSideRatio, base.baseAngleDeg);
    case 'rectangle':
    case 'rhombus':
    case 'parallelogram': {
      const { sideRatio, angleDeg } = parallelogramOf(base);
      return parallelogramVertices(1, sideRatio, angleDeg);
    }
    case 'trapezoid':
      return trapezoidVertices(1, base.parallelSideRatio, base.baseHeightRatio, base.baseShiftRatio);
  }
}

/** The physical base sides besides a, and the trapezoid's height t; undefined where the base has no such side. */
export interface BaseSides {
  readonly b?: number;
  readonly c?: number;
  readonly d?: number;
  /** The trapezoid's height t: the distance between its parallel sides within the base plane. */
  readonly t?: number;
}

/** The sides of the base whose reference edge is a millimetres long. */
export function baseSidesMm(base: BaseShape, a: number): BaseSides {
  switch (base.baseType) {
    case 'regular':
      return {};
    case 'triangle': {
      const b = base.baseSideRatio * a;
      return { b, c: triangleThirdSide(a, b, base.baseAngleDeg) };
    }
    case 'rectangle':
    case 'rhombus':
    case 'parallelogram':
      return { b: parallelogramOf(base).sideRatio * a };
    case 'trapezoid': {
      const [b, t] = [base.parallelSideRatio * a, base.baseHeightRatio * a];
      return { b, ...trapezoidLegs(a, b, t, base.baseShiftRatio * a), t };
    }
  }
}
