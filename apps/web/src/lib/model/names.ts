/** How the page names a solid's vertices, segments and faces, as a textbook writes them, and its segments' keys. */
import type { BoxFace, BoxSegment, BoxVertex, PrismTopology } from '@stereometry-3d/schema';

export type SegmentKey = `${BoxVertex}-${BoxVertex}`;

export const segmentKey = ([first, second]: readonly [BoxVertex, BoxVertex]): SegmentKey => `${first}-${second}`;

export const segmentOf = (key: SegmentKey): BoxSegment => key.split('-') as BoxSegment;

/** A vertex as a textbook writes it, A₁ for A1. */
export const vertexName = (vertex: BoxVertex): string => vertex.replace('1', '₁');

export const segmentName = ([first, second]: readonly [BoxVertex, BoxVertex]): string =>
  `${vertexName(first)}${vertexName(second)}`;

export const faceName = (topology: PrismTopology, face: BoxFace): string => (topology.faces[face] ?? []).map(vertexName).join('');
