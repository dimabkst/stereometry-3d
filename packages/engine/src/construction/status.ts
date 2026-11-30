/**
 * What a construction's plane is, in codes for a caller to word: not given yet, conflicting, lying in a face or a base, only
 * touching or missing the solid, one of several, unique, or still free to turn or move.
 */
import type { BoxFace, ConstructionDiagnostic } from '@stereometry-3d/schema';
import { type ConstructionState, type EndRef, namedPoints } from './elements.ts';
import { type Resolution, resolve } from './solve.ts';
import { length, minus, type Vec } from './vector.ts';

/** How a plane still free may turn: about anything, a point, a line through points, keeping an angle, or one direction. */
export type FreeRotation = 'none' | 'any' | 'about-point' | 'keep-angle' | 'about-line' | 'about-line-through' | 'one-direction';

export type ConstructionStatus =
  /** A condition is not given yet, or names what the solid no longer has. */
  | { readonly kind: 'input'; readonly condition: string; readonly problem: ConstructionDiagnostic; readonly valid: false }
  /** The conditions are incompatible: the smallest set that conflicts. */
  | { readonly kind: 'inconsistent'; readonly conflict: readonly string[]; readonly valid: false }
  /** The plane is a face's, or a round solid's base's (`lower`, `upper`): no section. */
  | { readonly kind: 'face'; readonly face: BoxFace; readonly valid: false }
  /** The plane only touches the solid (at an edge, a vertex, the apex, along a generatrix), or misses it. */
  | { readonly kind: 'no-cut'; readonly contact: 'touching' | 'miss'; readonly valid: false }
  | {
      readonly kind: 'alternatives';
      readonly count: number;
      readonly cutting: number;
      readonly anchored: boolean;
      readonly valid: true;
    }
  | { readonly kind: 'unique'; readonly valid: true }
  | {
      readonly kind: 'free';
      readonly rotation: FreeRotation;
      /** The points it turns about, the solid's vertices or named points. */
      readonly anchors: readonly EndRef[];
      readonly translate: boolean;
      readonly valid: true;
    };

/** The points a plane passes through as references: a vertex where one is there, else a named point. */
function refsOf(state: ConstructionState, points: readonly Vec[]): EndRef[] {
  const named = namedPoints(state);
  const refs: EndRef[] = [];
  for (const point of points) {
    const vertex = state.solid.topology.vertices.find((name) => length(minus(state.solid.vertices[name], point)) < 1e-9);
    const id = named.find((entry) => entry.at !== undefined && length(minus(entry.at, point)) < 1e-9)?.id;
    const ref: EndRef | undefined =
      vertex !== undefined ? { kind: 'vertex', vertex } : id !== undefined ? { kind: 'point', id } : undefined;
    if (ref === undefined) continue;
    const key = ref.kind === 'vertex' ? `v${ref.vertex}` : `p${ref.id}`;
    if (!refs.some((other) => (other.kind === 'vertex' ? `v${other.vertex}` : `p${other.id}`) === key)) refs.push(ref);
  }
  return refs;
}

export function statusOf(state: ConstructionState, resolution: Resolution = resolve(state)): ConstructionStatus {
  if (resolution.status === 'input') {
    const first = resolution.problems[0] as (typeof resolution.problems)[number];
    return { kind: 'input', condition: first.id, problem: first.problem, valid: false };
  }
  if (resolution.status === 'inconsistent') return { kind: 'inconsistent', conflict: resolution.conflict, valid: false };
  const { contact, orientation, points, alternatives } = resolution;
  if (contact.kind === 'face') return { kind: 'face', face: contact.face, valid: false };
  if (contact.kind !== 'cut') return { kind: 'no-cut', contact: contact.kind, valid: false };
  const anchored = points.length > 0;
  if (orientation.kind === 'fixed') {
    if (alternatives.length > 1) {
      const cutting = alternatives.filter((entry) => entry.contact.kind === 'cut').length;
      return { kind: 'alternatives', count: alternatives.length, cutting, anchored, valid: true };
    }
    return anchored
      ? { kind: 'unique', valid: true }
      : { kind: 'free', rotation: 'none', anchors: [], translate: true, valid: true };
  }
  const distinct = new Set(points.map((point) => point.map((value) => value.toFixed(9)).join(','))).size;
  const rotation: FreeRotation =
    orientation.kind === 'free'
      ? anchored
        ? 'about-point'
        : 'any'
      : orientation.kind === 'cone'
        ? 'keep-angle'
        : anchored && distinct > 1
          ? 'about-line'
          : anchored
            ? 'about-line-through'
            : 'one-direction';
  return { kind: 'free', rotation, anchors: refsOf(state, points), translate: !anchored, valid: true };
}
