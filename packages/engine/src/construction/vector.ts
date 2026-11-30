/** Vectors of the construction frame, see `solid.ts`. */
export type Vec = readonly [number, number, number];

export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec): Vec => times(a, 1 / length(a));
export const negate = (a: Vec): Vec => [-a[0], -a[1], -a[2]];
export const middle = (a: Vec, b: Vec): Vec => times(add(a, b), 0.5);
/** Any unit vector perpendicular to a unit vector. */
export const perpendicularTo = (a: Vec): Vec => unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]));
/** Rodrigues' rotation of v about the unit axis by the angle. */
export const rotated = (v: Vec, axis: Vec, angle: number): Vec => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return add(add(times(v, c), times(cross(axis, v), s)), times(axis, dot(axis, v) * (1 - c)));
};
export const centroid = (points: readonly Vec[]): Vec =>
  times(
    points.reduce((sum, point) => add(sum, point), [0, 0, 0] as Vec),
    1 / points.length,
  );
export const DEG = Math.PI / 180;
export const UP: Vec = [0, 0, 1];
// Lengths and cosines below this count as zero: far below any value typed with 12 decimals, far above double roundoff.
export const EPSILON = 1e-9;
