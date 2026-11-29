import { z } from 'zod';
import { baseAngleSchema } from './base-angle.ts';
import { ratioSchema } from './ratio.ts';

// Base polygons shared by prisms and pyramids. Each base is given relative to its reference edge a, so a solid's
// specification adds only its height and the position of its upper base or apex.

/** The triangle's or parallelogram's sides a and b = baseSideRatio·a with the angle α = baseAngleDeg between them. */
export const twoSidesAndAngleFields = {
  baseSideRatio: ratioSchema,
  baseAngleDeg: baseAngleSchema,
};

/** The triangle's defaults: b = a and α = 60°, an equilateral triangle. */
export const DEFAULT_TRIANGLE_BASE = { baseSideRatio: 1, baseAngleDeg: 60 } as const;

/** The parallelogram's defaults, as for the configurable parallelepiped: a rhombus with α = 60°. */
export const DEFAULT_PARALLELOGRAM_BASE = { baseSideRatio: 1, baseAngleDeg: 60 } as const;

/**
 * The parallelogram's own families: a rectangle ABCD takes AD = baseSideRatio·AB alone, ∠BAD being 90°; a rhombus takes
 * ∠BAD = baseAngleDeg alone, AD being AB. Neither has the field that would make it another parallelogram, so that a
 * specification of either is that family whatever it holds; a square is both, and keeps the family it was given as.
 */
export const rectangleBaseFields = { baseSideRatio: ratioSchema };
export const rhombusBaseFields = { baseAngleDeg: baseAngleSchema };

/** The rectangle's defaults: AD = AB/2. The rhombus's: ∠BAD = 60°. */
export const DEFAULT_RECTANGLE_BASE = { baseSideRatio: 0.5 } as const;
export const DEFAULT_RHOMBUS_BASE = { baseAngleDeg: 60 } as const;

/**
 * The base types of a prism and a pyramid alike: a regular polygon, a triangle, the parallelogram's families and a trapezoid,
 * in the order the base selector offers them.
 */
export const BASE_TYPES = ['regular', 'triangle', 'rectangle', 'rhombus', 'parallelogram', 'trapezoid'] as const;

// Practical application limits for the trapezoid's shift δ/a of side b relative to side a.
export const BASE_SHIFT_LIMITS = { min: -2, max: 2 } as const;

export const baseShiftSchema = z.number().min(BASE_SHIFT_LIMITS.min).max(BASE_SHIFT_LIMITS.max);

/**
 * The trapezoid's parallel sides a and b = parallelSideRatio·a at the distance t = baseHeightRatio·a within the base
 * plane, the midpoint of b displaced by δ = baseShiftRatio·a along X from that of a. Either parallel side may be the
 * longer one; b = a gives a parallelogram, and a rectangle when δ = 0.
 */
export const trapezoidFields = {
  parallelSideRatio: ratioSchema,
  baseHeightRatio: ratioSchema,
  baseShiftRatio: baseShiftSchema,
};

/** The trapezoid's defaults: b = a/2 and t = a/2, with side b centred over side a. */
export const DEFAULT_TRAPEZOID_BASE = { parallelSideRatio: 0.5, baseHeightRatio: 0.5, baseShiftRatio: 0 } as const;
