/** model-viewer's camera as the page reads it from its public state, and where it puts a point of the scene on screen. */

/** The parts of model-viewer's camera API read here. */
export type ViewerElement = HTMLElement & {
  getCameraOrbit(): { theta: number; phi: number; radius: number };
  getCameraTarget(): { x: number; y: number; z: number };
  getFieldOfView(): number;
};

export type Vec = readonly [number, number, number];

/** The camera as model-viewer renders with it: its position, its axes, the canvas's size and the projection's scale. */
export type Camera = {
  readonly position: Vec;
  readonly right: Vec;
  readonly up: Vec;
  readonly forward: Vec;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
};

const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};

/**
 * model-viewer's camera, from its public state: it orbits its target at the orbit's distance, θ about the vertical axis from +Z
 * towards +X and φ from straight above, looks at the target with +Y up, and projects with the vertical field of view.
 */
export function readCamera(element: ViewerElement): Camera {
  const { theta, phi, radius } = element.getCameraOrbit();
  const target = element.getCameraTarget();
  const centre: Vec = [target.x, target.y, target.z];
  const position: Vec = [
    target.x + radius * Math.sin(phi) * Math.sin(theta),
    target.y + radius * Math.cos(phi),
    target.z + radius * Math.sin(phi) * Math.cos(theta),
  ];
  const forward = unit(minus(centre, position));
  const right = unit(cross(forward, [0, 1, 0]));
  const height = element.clientHeight;
  return {
    position,
    right,
    up: cross(right, forward),
    forward,
    width: element.clientWidth,
    height,
    scale: height / 2 / Math.tan((element.getFieldOfView() * Math.PI) / 360),
  };
}

/** Where a point of the scene is on the canvas, in pixels from its top left corner; undefined behind the camera. */
export function projectPoint(point: Vec, at: Camera): { readonly x: number; readonly y: number } | undefined {
  const offset = minus(point, at.position);
  const depth = dot(offset, at.forward);
  if (!(depth > 0)) return undefined;
  return {
    x: at.width / 2 + (dot(offset, at.right) / depth) * at.scale,
    y: at.height / 2 - (dot(offset, at.up) / depth) * at.scale,
  };
}
