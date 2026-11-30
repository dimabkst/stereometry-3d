
<script lang="ts">
import { LINKED_PREVIEW_COLORS } from '@stereometry-3d/engine';
import type { BoxVertex } from '@stereometry-3d/schema';
import { onMount } from 'svelte';
import { vertexName } from '../model/box.ts';
import {
  type ConstructionGeometry,
  type ConstructionPick,
  type ConstructionView,
  CONSTRUCTION_HOVER_ATTRIBUTE as HOVER_ATTRIBUTE,
} from '../model/constructionView.ts';
import { type Camera, projectPoint, readCamera, type Vec, type ViewerElement } from '../viewerCamera.ts';
import PointLabel from './PointLabel.svelte';

let {
  viewer,
  view,
  onpick,
}: {
  viewer: HTMLElement;
  view: ConstructionView;
  onpick: (pick: ConstructionPick) => void;
} = $props();

const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const sameCamera = (a: Camera, b: Camera) =>
  a.width === b.width &&
  a.height === b.height &&
  a.scale === b.scale &&
  [a.position, a.forward, a.right].every((vector, index) =>
    vector.every((value, axis) => value === ([b.position, b.forward, b.right][index] as Vec)[axis]),
  );

// Followed every frame, and replaced only when it moved, so that a still view renders nothing.
let camera = $state.raw<Camera | undefined>();
onMount(() => {
  let frame = 0;
  const step = () => {
    const next = readCamera(viewer as ViewerElement);
    if (camera === undefined || !sameCamera(camera, next)) camera = next;
    frame = requestAnimationFrame(step);
  };
  step();
  return () => cancelAnimationFrame(frame);
});

type Projected = {
  readonly points: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
  readonly facing: readonly boolean[];
};

/**
 * Where each point of the construction is on the canvas, and which faces turn towards the camera: an edge or a vertex whose faces
 * all turn away is hidden behind the convex solid. Derived from the geometry and the camera together.
 */
function project(geometry: ConstructionGeometry, at: Camera): Projected {
  const points: Record<string, { x: number; y: number }> = {};
  for (const [id, point] of Object.entries(geometry.points)) {
    const placed = projectPoint(point, at);
    if (placed !== undefined) points[id] = placed;
  }
  const facing = geometry.faces.map(({ normal, point }) => dot(normal, minus(at.position, point)) > 0);
  return { points, facing };
}

const projected = $derived<Projected>(camera === undefined ? { points: {}, facing: [] } : project(view.geometry, camera));

// A tap chooses; a drag turns the model. Within this distance and time a press is a tap, wherever the camera went meanwhile.
const TAP_SLOP_PX = { mouse: 6, touch: 12 };
const TAP_MS = 600;
// How near a tap must be to a vertex or an edge on screen, more for a finger.
const VERTEX_REACH_PX = { mouse: 16, touch: 28 };
const EDGE_REACH_PX = { mouse: 10, touch: 22 };

const distanceToSegment = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/**
 * The element a tap at this point of the canvas chooses: the nearest vertex within reach, else the nearest edge; or none. Only
 * the targets count, except that a tap for the segment reaches every vertex, so that the page can say why one makes no segment.
 */
function pickAt(point: { x: number; y: number }, touch: boolean): ConstructionPick | undefined {
  if (view.field === undefined) return undefined;
  // The builder offers every kind of element at once: a vertex, else a point of an edge, else an edge or a diagonal, else a face.
  const kind = touch ? 'touch' : 'mouse';
  const vertices = view.vertexTargets
    .map((vertex) => ({ vertex, at: projected.points[vertex] }))
    .filter((candidate): candidate is { vertex: BoxVertex; at: { x: number; y: number } } => candidate.at !== undefined)
    .map(({ vertex, at }) => ({ vertex, distance: Math.hypot(point.x - at.x, point.y - at.y) }))
    .filter(({ distance }) => distance <= VERTEX_REACH_PX[kind])
    .sort((a, b) => a.distance - b.distance || a.vertex.localeCompare(b.vertex));
  if (vertices[0] !== undefined) return { kind: 'vertex', vertex: vertices[0].vertex };
  const points = (view.pointTargets ?? [])
    .flatMap((id) => {
      const at = projected.points[id];
      return at === undefined ? [] : [{ id, distance: Math.hypot(point.x - at.x, point.y - at.y) }];
    })
    .filter(({ distance }) => distance <= VERTEX_REACH_PX[kind])
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  if (points[0] !== undefined) return { kind: 'point', id: points[0].id };
  const edges = [...view.geometry.edges, ...(view.lines ?? [])]
    .filter(({ key }) => view.edgeTargets.includes(key))
    .flatMap(({ key, ends }) => {
      const [a, b] = [projected.points[ends[0]], projected.points[ends[1]]];
      return a === undefined || b === undefined ? [] : [{ key, distance: distanceToSegment(point, a, b) }];
    })
    .filter(({ distance }) => distance <= EDGE_REACH_PX[kind])
    .sort((a, b) => a.distance - b.distance || a.key.localeCompare(b.key));
  if (edges[0] !== undefined) return lineOf(edges[0].key);
  if (view.rimTarget === true) return rimAt(point, kind);
  return view.faceTargets.length > 0 ? faceAt(point) : undefined;
}

/**
 * A cylinder's base circle near the pointer: the nearest of its points, one per degree of φ, within an edge's reach on screen,
 * either base; nothing of its polygon.
 */
function rimAt(point: { x: number; y: number }, kind: 'mouse' | 'touch'): ConstructionPick | undefined {
  const rim = view.geometry.cylinder?.rim;
  if (rim === undefined) return undefined;
  let best: { base: 'lower' | 'upper'; azimuth: number; distance: number } | undefined;
  for (const base of ['lower', 'upper'] as const) {
    for (const [azimuth, id] of rim[base].entries()) {
      const at = projected.points[id];
      if (at === undefined) continue;
      const distance = Math.hypot(point.x - at.x, point.y - at.y);
      if (distance <= EDGE_REACH_PX[kind] && (best === undefined || distance < best.distance)) best = { base, azimuth, distance };
    }
  }
  return best === undefined ? undefined : { kind: 'rim', base: best.base, azimuth: best.azimuth };
}

onMount(() => {
  let press: { id: number; x: number; y: number; time: number; touch: boolean } | undefined;
  const down = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    press = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      touch: event.pointerType !== 'mouse',
    };
  };
  const up = (event: PointerEvent) => {
    const started = press;
    press = undefined;
    if (started === undefined || started.id !== event.pointerId) return;
    const moved = Math.hypot(event.clientX - started.x, event.clientY - started.y);
    if (moved > TAP_SLOP_PX[started.touch ? 'touch' : 'mouse'] || event.timeStamp - started.time > TAP_MS) return;
    const box = viewer.getBoundingClientRect();
    const pick = pickAt({ x: event.clientX - box.left, y: event.clientY - box.top }, started.touch);
    if (pick !== undefined) onpick(pick);
  };
  const cancel = () => {
    press = undefined;
  };
  // A mouse over a target, not while dragging, marks it and shows the pointer cursor.
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || event.buttons !== 0) {
      hovered = undefined;
      return;
    }
    const box = viewer.getBoundingClientRect();
    hovered = pickAt({ x: event.clientX - box.left, y: event.clientY - box.top }, false);
  };
  const leave = () => {
    hovered = undefined;
  };
  const listeners: [string, (event: PointerEvent) => void][] = [
    ['pointerdown', down],
    ['pointerup', up],
    ['pointercancel', cancel],
    ['pointermove', move],
    ['pointerleave', leave],
  ];
  for (const [type, listener] of listeners) viewer.addEventListener(type, listener as EventListener);
  return () => {
    for (const [type, listener] of listeners) viewer.removeEventListener(type, listener as EventListener);
  };
});

let hovered = $state.raw<ConstructionPick | undefined>();
$effect(() => {
  viewer.toggleAttribute(HOVER_ATTRIBUTE, hovered !== undefined);
  return () => viewer.removeAttribute(HOVER_ATTRIBUTE);
});
const pickKey = (pick: ConstructionPick) =>
  pick.kind === 'rim'
    ? `rim:${pick.base}:${pick.azimuth}`
    : pick.kind === 'vertex'
      ? `vertex:${pick.vertex}`
      : pick.kind === 'point'
        ? `point:${pick.id}`
        : pick.kind === 'edge'
          ? `edge:${pick.edge}`
          : pick.kind === 'helper'
            ? `helper:${pick.id}`
            : `face:${pick.face}`;
const isHovered = (pick: ConstructionPick) => hovered !== undefined && pickKey(hovered) === pickKey(pick);
// A section builder's auxiliary segment is a line keyed `helper:<id>`; any other line is an edge or a diagonal by its ends.
const HELPER_LINE = 'helper:';
const lineOf = (key: string): ConstructionPick =>
  key.startsWith(HELPER_LINE)
    ? { kind: 'helper', id: key.slice(HELPER_LINE.length) }
    : { kind: 'edge', edge: key as Extract<ConstructionPick, { kind: 'edge' }>['edge'] };

/** Whether a point lies within a convex polygon on screen, its border included, whichever way round its corners run. */
function within(point: { x: number; y: number }, corners: readonly { x: number; y: number }[]): boolean {
  let sign = 0;
  for (const [index, a] of corners.entries()) {
    const b = corners[(index + 1) % corners.length] as { x: number; y: number };
    const side = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    if (side === 0) continue;
    if (sign !== 0 && Math.sign(side) !== sign) return false;
    sign = Math.sign(side);
  }
  return true;
}

/**
 * The face a tap at this point chooses: of the solid's faces turned towards the camera, the one under the pointer, which on a convex
 * solid is the nearest there; faces turned away lie behind it, to be reached by turning the model or by name.
 */
function faceAt(point: { x: number; y: number }): ConstructionPick | undefined {
  for (const [index, face] of view.geometry.faces.entries()) {
    if (!view.faceTargets.includes(face.name) || projected.facing[index] !== true) continue;
    const corners = face.corners.map(at);
    if (corners.some((corner) => corner === undefined)) continue;
    if (within(point, corners as { x: number; y: number }[])) return { kind: 'face', face: face.name };
  }
  return undefined;
}

const facePoints = (corners: readonly string[]) =>
  corners
    .map((corner) => at(corner))
    .filter((corner) => corner !== undefined)
    .map(({ x, y }) => `${x},${y}`)
    .join(' ');

const at = (id: string) => projected.points[id];
// The sections in their planes' colours, as their cut faces have in the preview.
const [firstColor, secondColor, thirdColor] = LINKED_PREVIEW_COLORS.planes;
const sectionOutlines = $derived(
  view.geometry.sections.map((corners) =>
    corners
      .map(at)
      .filter((point) => point !== undefined)
      .map(({ x, y }) => `${x},${y}`)
      .join(' '),
  ),
);
const pointEdgeEnds = $derived(view.geometry.pointEdge === undefined ? undefined : view.geometry.pointEdge.ends.map(at));
const pendingAt = $derived(view.pending === undefined ? undefined : at(view.pending));

// The labels stand a little outside each vertex, away from the solid's middle on screen, so that neither the vertex, nor its
// target ring, nor the edges meeting there are covered; only the text moves, never the point it names.
const LABEL_OFFSET_PX = 18;
// A label's half size, about: it is kept this far inside the canvas, never cut off at its edge.
const LABEL_HALF_PX = { x: 14, y: 10 };
const inside = (x: number, y: number) => ({
  x: Math.min(Math.max(x, LABEL_HALF_PX.x), (camera?.width ?? x) - LABEL_HALF_PX.x),
  y: Math.min(Math.max(y, LABEL_HALF_PX.y), (camera?.height ?? y) - LABEL_HALF_PX.y),
});
const labels = $derived.by(() => {
  const shown = view.geometry.vertices.flatMap((vertex) => {
    const point = at(vertex);
    return point === undefined ? [] : [{ vertex, point }];
  });
  const middle = shown.reduce((sum, { point }) => ({ x: sum.x + point.x / shown.length, y: sum.y + point.y / shown.length }), {
    x: 0,
    y: 0,
  });
  return shown.map(({ vertex, point }) => {
    const [dx, dy] = [point.x - middle.x, point.y - middle.y];
    const length = Math.hypot(dx, dy);
    const [ux, uy] = length < 1 ? [Math.SQRT1_2, -Math.SQRT1_2] : [dx / length, dy / length];
    const faces = view.geometry.vertexFaces[vertex] ?? [];
    return {
      vertex,
      ...inside(point.x + ux * LABEL_OFFSET_PX, point.y + uy * LABEL_OFFSET_PX),
      hidden: !faces.some((face) => projected.facing[face] === true),
    };
  });
});

const builder = $derived(view.geometry.builder);
// A cylinder's base circles, each closed, the circle of a base plane chosen marked; and the arrow φ is taken from.
const cylinderGuides = $derived.by(() => {
  const cylinder = view.geometry.cylinder;
  if (cylinder === undefined || camera === undefined) return [];
  return cylinder.guides.flatMap(({ plane, ids }) =>
    ids.flatMap((id, index) => {
      const [a, b] = [at(id), at(ids[(index + 1) % ids.length] as string)];
      return a === undefined || b === undefined
        ? []
        : [{ key: `${plane}-${index}`, plane, a, b, marked: cylinder.reference === plane }];
    }),
  );
});
const arrow = $derived.by(() => {
  const ends = view.geometry.cylinder?.arrow;
  if (ends === undefined) return undefined;
  const [a, b] = [at(ends[0]), at(ends[1])];
  return a === undefined || b === undefined ? undefined : { a, b };
});
const polygonOf = (ids: readonly string[]) =>
  ids
    .map(at)
    .filter((corner) => corner !== undefined)
    .map(({ x, y }) => `${x},${y}`)
    .join(' ');
const builderPoints = $derived(
  (builder?.points ?? []).flatMap(({ id, name }) => {
    const point = at(id);
    return point === undefined ? [] : [{ id, name, point }];
  }),
);
const selectedAt = $derived(view.selectedPoint === undefined ? undefined : at(view.selectedPoint));
const handles = $derived(
  (builder?.handles ?? []).flatMap((handle) => {
    const [point, from, step] = [at(handle.at), at(handle.from), at(handle.step)];
    return point === undefined || from === undefined || step === undefined ? [] : [{ ...handle, point, from, step }];
  }),
);

const length = (a: Vec) => Math.hypot(...a);

/**
 * How many of a knob's steps a move of the pointer by (dx, dy) on the canvas makes, measured along the way the knob's step moves
 * it on screen where the knob stands now: the pointer's motion along the knob's path, as the plane allows it, never across it. A
 * path seen end on, whose step shrinks on screen, takes at least `LEAST_SHARE` of the step's length across the view as its
 * measure, so that a small motion of the pointer never makes a large turn of the plane.
 */
function stepsAlong(id: string, at: Camera, dx: number, dy: number): number {
  const current = handles.find((entry) => entry.id === id);
  const [knob, step] = [`H-${id}`, `H-${id}-step`].map((key) => view.geometry.points[key]);
  if (current === undefined || knob === undefined || step === undefined) return 0;
  const [sx, sy] = [current.step.x - current.point.x, current.step.y - current.point.y];
  const depth = dot(minus(knob, at.position), at.forward);
  const across = depth > 0 ? (length(minus(step, knob)) / depth) * at.scale : 0;
  const measure = Math.max(sx * sx + sy * sy, (LEAST_SHARE * across) ** 2);
  return measure > 0 ? (dx * sx + dy * sy) / measure : 0;
}

// The least a knob's step counts on screen, as a share of its length across the view; see `stepsAlong`.
const LEAST_SHARE = 0.25;

/** A drag in progress, ended when the view goes, so that a drag never outlives the editing it belongs to. */
let ending: (() => void) | undefined;
onMount(() => () => ending?.());

/** The handle a pointer is over or dragging, which its knob shows as the hover once did. */
let hotHandle = $state<string | undefined>();

// The knob's drawn radius; a press beyond it, within the larger touch target, that ends as a tap chooses what lies there.
const KNOB_RADIUS_PX = 9;

/**
 * A handle dragged: the knob follows the pointer along the path the plane allows it, measured move by move where the knob stands
 * now, see `stepsAlong`; summed in multiples of its step from where the drag began, which the page applies to the plane as it was
 * then. Summing small moves follows the knob round its circle, past a half turn too. The camera does not see the drag.
 *
 * The press keeps being the drag until it is released or cancelled, wherever the pointer goes: its moves are followed on the
 * window by its id, so that neither leaving the target nor losing the pointer capture ends it, and a lost capture is only taken
 * again. Native panning is refused from the very start by the target's `touch-action: none`, which an HTML element honours where
 * an SVG shape may not, and, for browsers that decide on touch events, by cancelling them while the drag lasts; capture alone
 * would not stop a page from scrolling. A press that ends as a tap outside the drawn knob chooses the element under it, so that
 * the larger touch target does not hide the geometry near a knob.
 */
function dragHandle(event: PointerEvent, handle: (typeof handles)[number]) {
  if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0) || view.ondrag === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  ending?.();
  const target = event.currentTarget as HTMLElement;
  const capture = () => {
    try {
      if (target.isConnected) target.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is gone already: its up or cancel ends the drag.
    }
  };
  capture();
  const box = viewer.getBoundingClientRect();
  const start = { x: event.clientX, y: event.clientY, time: event.timeStamp };
  const touch = event.pointerType !== 'mouse';
  const fromKnob = Math.hypot(event.clientX - box.left - handle.point.x, event.clientY - box.top - handle.point.y);
  let last = { x: event.clientX - box.left, y: event.clientY - box.top };
  let travelled = 0;
  let steps = 0;
  const ondrag = view.ondrag;
  hotHandle = handle.id;
  ondrag({ phase: 'start', id: handle.id });
  const move = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    next.preventDefault();
    const point = { x: next.clientX - box.left, y: next.clientY - box.top };
    travelled = Math.max(travelled, Math.hypot(next.clientX - start.x, next.clientY - start.y));
    const delta = stepsAlong(handle.id, readCamera(viewer as ViewerElement), point.x - last.x, point.y - last.y);
    last = point;
    if (delta === 0) return;
    steps += delta;
    ondrag({ phase: 'move', id: handle.id, steps });
  };
  const blockTouch = (next: TouchEvent) => {
    if (next.cancelable) next.preventDefault();
  };
  const lost = () => {
    // Still pressed: the drag goes on, its moves followed on the window; capture again where the target still stands.
    if (ending !== undefined) capture();
  };
  const listeners: [EventTarget, string, EventListener, AddEventListenerOptions][] = [
    [window, 'pointermove', move as EventListener, { capture: true, passive: false }],
    [window, 'pointerup', ((next: PointerEvent) => end(next, true)) as EventListener, { capture: true }],
    [window, 'pointercancel', ((next: PointerEvent) => end(next, false)) as EventListener, { capture: true }],
    [window, 'touchmove', blockTouch as EventListener, { capture: true, passive: false }],
    [window, 'blur', (() => end(undefined, false)) as EventListener, {}],
    [target, 'lostpointercapture', lost, {}],
  ];
  function end(next: PointerEvent | undefined, released: boolean) {
    if (next !== undefined && next.pointerId !== event.pointerId) return;
    for (const [on, type, listener, options] of listeners) on.removeEventListener(type, listener, options);
    ending = undefined;
    hotHandle = undefined;
    try {
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    } catch {
      // Released with the pointer already.
    }
    ondrag({ phase: 'end', id: handle.id });
    const tap =
      released &&
      next !== undefined &&
      travelled <= TAP_SLOP_PX[touch ? 'touch' : 'mouse'] &&
      next.timeStamp - start.time <= TAP_MS &&
      fromKnob > KNOB_RADIUS_PX + 2;
    if (tap) {
      const pick = pickAt({ x: next.clientX - box.left, y: next.clientY - box.top }, touch);
      if (pick !== undefined) onpick(pick);
    }
  }
  ending = () => end(undefined, false);
  for (const [on, type, listener, options] of listeners) on.addEventListener(type, listener, options);
}

/**
 * Cancels a touch that starts on a handle's target, so that a browser deciding on touch events never begins to pan the page, the
 * sidebar or the camera; the pointer events, which drive the drag, still come.
 */
function holdTouch(node: HTMLElement) {
  const hold = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
  };
  node.addEventListener('touchstart', hold, { passive: false });
  return { destroy: () => node.removeEventListener('touchstart', hold) };
}

const HANDLE_TITLES: Readonly<Record<string, string>> = {
  move: 'Зсунути площину',
  'move-second': 'Зсунути другий переріз',
  tilt: 'Змінити нахил',
  turn: 'Повернути площину',
  axis: 'Повернути площину навколо осі',
};
</script>

<!-- Display only: drawn over the viewer, it lets every pointer event through to the camera and to the picking above. -->
<svg
  class="overlay"
  style:--section-color={firstColor}
  style:--second-color={secondColor}
  style:--third-color={thirdColor}
  aria-hidden="true"
>
  <!-- The face a plane is measured from, and the one under the pointer while a face is being chosen; under the sections. -->
  {#each view.geometry.faces as face, index (face.name)}
    {@const reference = view.geometry.referenceFace === face.name}
    {@const hover = isHovered({ kind: 'face', face: face.name })}
    {#if reference || hover}
      <polygon
        class={['face', reference && 'reference', hover && 'hover', projected.facing[index] !== true && 'behind']}
        points={facePoints(face.corners)}
        data-face={face.name}
      />
    {/if}
  {/each}
  <!-- A cylinder's base circles, and the arrow from O along +X that a point's angle φ on a circle is taken from. -->
  {#each cylinderGuides as guide (guide.key)}
    <line
      class={['sphere-guide', guide.marked && 'marked']}
      x1={guide.a.x}
      y1={guide.a.y}
      x2={guide.b.x}
      y2={guide.b.y}
      data-guide-plane={guide.plane}
    />
  {/each}
  {#if arrow !== undefined}
    <line class="guide" x1={arrow.a.x} y1={arrow.a.y} x2={arrow.b.x} y2={arrow.b.y} data-guide="phi-zero" />
  {/if}
  <!-- The builder's plane, larger than the cube, outlined under the section it makes; in the error colour while it is the last
       valid one. -->
  {#if builder !== undefined}
    <polygon
      class={['plane', builder.stale && 'stale']}
      points={polygonOf(builder.plane)}
      data-plane="first"
      data-corners={builder.plane.map((id) => view.geometry.points[id]?.join(' ')).join(';')}
    />
    {#if builder.secondPlane !== undefined}
      <polygon class="plane second" points={polygonOf(builder.secondPlane)} data-plane="second" />
    {/if}
    {#if builder.thirdPlane !== undefined}
      <polygon class="plane third" points={polygonOf(builder.thirdPlane)} data-plane="third" />
    {/if}
  {/if}
  {#each sectionOutlines as outline, index (index)}
    {#if outline !== ''}
      <polygon class={['section', index === 1 && 'second', index === 2 && 'third']} points={outline} />
    {/if}
  {/each}
  {#each view.geometry.edges as edge (edge.key)}
    {@const [a, b] = [at(edge.ends[0]), at(edge.ends[1])]}
    {#if a !== undefined && b !== undefined}
      {@const visible = edge.faces.some((face) => projected.facing[face] === true)}
      <line
        class={[
          'edge',
          !visible && 'hidden',
          view.edgeTargets.includes(edge.key) && 'target',
          isHovered({ kind: 'edge', edge: edge.key }) && 'hover',
        ]}
        x1={a.x}
        y1={a.y}
        x2={b.x}
        y2={b.y}
        data-edge={edge.key}
      />
    {/if}
  {/each}
  <!-- Lines besides the edges, such as the base diagonals offered: faint while offered, marked when chosen. -->
  {#each view.lines ?? [] as line (line.key)}
    {@const [a, b] = [at(line.ends[0]), at(line.ends[1])]}
    {#if a !== undefined && b !== undefined}
      <line
        class={['offered', line.state, line.key.startsWith(HELPER_LINE) && 'helper', isHovered(lineOf(line.key)) && 'hover']}
        x1={a.x}
        y1={a.y}
        x2={b.x}
        y2={b.y}
        data-line={line.key}
      />
    {/if}
  {/each}
  <!-- The edge a new point is being put on. -->
  {#if pointEdgeEnds !== undefined && pointEdgeEnds[0] !== undefined && pointEdgeEnds[1] !== undefined}
    <line
      class="point-edge"
      x1={pointEdgeEnds[0].x}
      y1={pointEdgeEnds[0].y}
      x2={pointEdgeEnds[1].x}
      y2={pointEdgeEnds[1].y}
    />
  {/if}
  {#if pendingAt !== undefined}
    <circle class="pending" cx={pendingAt.x} cy={pendingAt.y} r="16" />
    <!-- The segment the first vertex would make with the vertex under the pointer, before it is chosen. -->
    {#if hovered?.kind === 'vertex' && hovered.vertex !== view.pending && view.vertexTargets.includes(hovered.vertex)}
      {@const end = at(hovered.vertex)}
      {#if end !== undefined}
        <line class="offered candidate hover-preview" x1={pendingAt.x} y1={pendingAt.y} x2={end.x} y2={end.y} />
      {/if}
    {/if}
  {/if}
  <!-- An altitude's foot beyond its side: the side's line extended to it, dashed, as the construction draws it. -->
  {#each builder?.guides ?? [] as [from, to], index (index)}
    {@const [a, b] = [at(from), at(to)]}
    {#if a !== undefined && b !== undefined}
      <line class="guide" x1={a.x} y1={a.y} x2={b.x} y2={b.y} data-guide={index} />
    {/if}
  {/each}
  {#each builderPoints as { id, point } (id)}
    <circle
      class={['builder-point', isHovered({ kind: 'point', id }) && 'hover']}
      cx={point.x}
      cy={point.y}
      r="6"
      data-point={id}
    />
  {/each}
  {#if selectedAt !== undefined}
    <circle class="pending" cx={selectedAt.x} cy={selectedAt.y} r="16" />
  {/if}
  <!-- The handles' knobs, drawn only: each takes the pointer through its target above the drawing. -->
  {#each handles as handle (handle.id)}
    <g class={['handle', handle.id.startsWith('move') ? 'move' : 'turn', handle.id === 'move-second' && 'second']}>
      <line class="handle-stem" x1={handle.from.x} y1={handle.from.y} x2={handle.point.x} y2={handle.point.y} />
      <circle
        class={['handle-knob', hotHandle === handle.id && 'hot']}
        cx={handle.point.x}
        cy={handle.point.y}
        r={KNOB_RADIUS_PX}
        data-handle={handle.id}
        data-position={view.geometry.points[handle.at]?.join(' ')}
      />
    </g>
  {/each}
</svg>
<!-- Above every line and fill of the construction, so that each label stays readable, those of hidden vertices too, which a tap
     still chooses; dimmer there, as their edges are dashed. Display only, like the drawing under it. -->
<div class="labels" aria-hidden="true">
  {#each labels as label (label.vertex)}
    <span class="label-at" style:transform={`translate(${label.x}px, ${label.y}px)`}>
      <PointLabel text={vertexName(label.vertex)} tone={label.hidden ? 'hidden' : 'visible'} />
    </span>
  {/each}
  {#each builderPoints as { id, name, point } (id)}
    {@const placed = inside(point.x + 12, point.y - 14)}
    <span class="label-at" style:transform={`translate(${placed.x}px, ${placed.y}px)`}>
      <PointLabel text={name} tone="visible" />
    </span>
  {/each}
  {#if arrow !== undefined}
    {@const placed = inside(arrow.b.x + 16, arrow.b.y - 12)}
    <span class="label-at" style:transform={`translate(${placed.x}px, ${placed.y}px)`}>
      <PointLabel text="φ = 0°" tone="hidden" />
    </span>
  {/if}
</div>
<!-- The handles' targets: the only parts of the overlay that take the pointer, so that dragging one moves the plane, not the
     camera or the page. HTML elements, larger than the knobs for a finger, centred on them. -->
<div class="handle-targets">
  {#each handles as handle (handle.id)}
    <div
      class="handle-target"
      style:transform={`translate(${handle.point.x}px, ${handle.point.y}px)`}
      data-handle-target={handle.id}
      title={HANDLE_TITLES[handle.id]}
      role="presentation"
      use:holdTouch
      onpointerdown={(event) => dragHandle(event, handle)}
      onpointerenter={(event) => {
        if (event.pointerType === 'mouse' && ending === undefined) hotHandle = handle.id;
      }}
      onpointerleave={() => {
        if (ending === undefined) hotHandle = undefined;
      }}
    ></div>
  {/each}
</div>

<style>
  /* The sections' lines a shade darker than their fills on the light theme, where the pale faces' colours fade into it. */
  .overlay {
    --section-line: color-mix(in oklch, var(--section-color), black var(--section-line-shade));
    --second-line: color-mix(in oklch, var(--second-color), black var(--section-line-shade));
    --third-line: color-mix(in oklch, var(--third-color), black var(--section-line-shade));
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }

  .section {
    fill: color-mix(in srgb, var(--section-color) 25%, transparent);
    stroke: var(--section-line);
    stroke-width: 2.5px;
    stroke-linejoin: round;
  }

  /* A face chosen as a reference: a cool tint and outline, unlike any section's warm or green fill. */
  .face {
    stroke-linejoin: round;
  }

  .face.reference {
    fill: color-mix(in srgb, var(--color-link) 16%, transparent);
    stroke: var(--color-link-hover);
    stroke-width: 2.5px;
  }

  .face.reference.behind {
    fill: color-mix(in srgb, var(--color-link) 8%, transparent);
    stroke-dasharray: 6 5;
  }

  .face.hover:not(.reference) {
    fill: color-mix(in srgb, var(--color-accent) 12%, transparent);
    stroke: var(--color-accent);
    stroke-width: 2px;
  }

  .face.reference.hover {
    stroke: var(--color-accent);
  }

  .section.second {
    fill: color-mix(in srgb, var(--second-color) 25%, transparent);
    stroke: var(--second-line);
  }

  .section.third {
    fill: color-mix(in srgb, var(--third-color) 25%, transparent);
    stroke: var(--third-line);
  }

  .labels {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }

  /* A zero-size anchor at the label's centre; the label is centred on it. */
  .label-at {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 0;
    height: 0;
  }

  .edge {
    stroke: var(--color-text);
    stroke-width: 1.5px;
    stroke-linecap: round;
  }

  .edge.hidden {
    stroke: var(--color-text-muted);
    stroke-dasharray: 6 5;
  }

  /* What a tap may choose: drawn over the edge in the link colour, its dashes kept where it is hidden. */
  .edge.target {
    stroke: var(--color-link-hover);
    stroke-width: 3px;
  }

  .edge.hover {
    stroke: var(--color-accent);
    stroke-width: 4px;
  }

  .offered {
    stroke-linecap: round;
  }

  .offered.candidate {
    stroke: var(--color-link-hover);
    stroke-width: 2px;
    stroke-dasharray: 6 6;
    opacity: 0.75;
  }

  /* Chosen, the plane moved off it: marked, but not in the section's colour. */
  .offered.selected {
    stroke: var(--color-text);
    stroke-width: 3.5px;
  }

  /* Chosen, the plane through it: in the section's colour, as a segment of the plane is. */
  .offered.in-plane {
    stroke: var(--section-line);
    stroke-width: 4px;
  }

  /* A builder's auxiliary segment while it is neither chosen nor in the plane: solid, unlike a hidden edge's dashes. */
  .offered.helper.candidate {
    stroke: var(--color-text);
    stroke-width: 2px;
    stroke-dasharray: none;
    opacity: 0.85;
  }

  .offered.hover {
    stroke: var(--color-accent);
    stroke-width: 4px;
    stroke-dasharray: none;
    opacity: 1;
  }

  /* A new point's edge as chosen: thicker than the solid's own edges. */
  .point-edge {
    stroke: var(--color-text);
    stroke-width: 3.5px;
    stroke-linecap: round;
  }

  .pending {
    fill: none;
    stroke: var(--color-accent);
    stroke-width: 3px;
  }

  /*
   * The builder's plane beyond the solid: its dashed outline only, no fill over the solid, so that nothing it covers is hidden
   * while elements are chosen on the model; the section's own fill shows where it cuts.
   */
  .plane {
    fill: none;
    stroke: var(--section-line);
    stroke-width: 1px;
    stroke-dasharray: 8 6;
    stroke-linejoin: round;
  }

  .plane.second {
    stroke: var(--second-line);
  }

  .plane.third {
    stroke: var(--third-line);
  }

  .plane.stale {
    stroke: var(--color-error);
  }

  .sphere-guide {
    stroke: var(--color-text-muted);
    stroke-width: 1px;
    stroke-linecap: round;
    opacity: 0.7;
  }

  .sphere-guide.hidden {
    stroke-dasharray: 2 4;
    opacity: 0.45;
  }

  /* A reference plane chosen: its great circle in the reference colour a face chosen as one has. */
  .sphere-guide.marked {
    stroke: var(--color-link-hover);
    stroke-width: 2.5px;
    opacity: 1;
  }

  .guide {
    stroke: var(--color-text-muted);
    stroke-width: 1.5px;
    stroke-dasharray: 2 5;
    stroke-linecap: round;
  }

  .builder-point {
    fill: var(--color-text);
    stroke: var(--color-bg);
    stroke-width: 2px;
  }

  .builder-point.hover {
    stroke: var(--color-accent);
    stroke-width: 3px;
  }

  .handle-stem {
    stroke: var(--section-line);
    stroke-width: 2px;
    stroke-dasharray: 3 4;
  }

  .handle.second .handle-stem {
    stroke: var(--second-line);
  }

  .handle-knob {
    fill: var(--color-surface-raised);
    stroke: var(--section-line);
    stroke-width: 3px;
  }

  .handle.turn .handle-knob {
    fill: var(--section-color);
  }

  .handle.second .handle-knob {
    stroke: var(--second-line);
  }

  .handle-knob.hot {
    stroke: var(--color-accent);
  }

  .handle-targets {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }

  /*
   * A zero-size anchor at the knob's centre, its target centred on it: a little larger than the knob for a mouse, a finger's
   * width on a touch screen. No native panning or zooming starts on it.
   */
  .handle-target {
    --handle-target-size: 24px;
    position: absolute;
    top: 0;
    left: 0;
    width: var(--handle-target-size);
    height: var(--handle-target-size);
    margin: calc(var(--handle-target-size) / -2) 0 0 calc(var(--handle-target-size) / -2);
    border-radius: 50%;
    cursor: grab;
    pointer-events: auto;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
  }

  .handle-target:active {
    cursor: grabbing;
  }

  @media (any-pointer: coarse) {
    .handle-target {
      --handle-target-size: 44px;
    }
  }

</style>
