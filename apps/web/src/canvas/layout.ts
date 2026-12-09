import dagre from '@dagrejs/dagre';
import type { Placement } from './ops';

export type Positioned = Placement & { id: string };
export type Move = { objectId: string; x: number; y: number };
export type AlignMode = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

const toMoves = (items: Positioned[], place: (p: Positioned) => { x: number; y: number }): Move[] =>
  items.map((p) => ({ objectId: p.id, ...place(p) }));

/**
 * Where to put new cards so that they cover nothing: in rows beneath everything on the diagram,
 * or from the given point on an empty one.
 */
export function gridBelow(existing: readonly Placement[], count: number, onEmpty: { x: number; y: number }, size: { width: number; height: number }, perRow = 4, gap = 40): { x: number; y: number }[] {
  const origin = existing.length
    ? { x: Math.min(...existing.map((p) => p.x)), y: Math.max(...existing.map((p) => p.y + p.height)) + gap * 2 }
    : onEmpty;
  return Array.from({ length: count }, (_, i) => ({
    x: origin.x + (i % perRow) * (size.width + gap),
    y: origin.y + Math.floor(i / perRow) * (size.height + gap),
  }));
}

export function align(items: Positioned[], mode: AlignMode): Move[] {
  if (items.length === 0) return [];
  const left = Math.min(...items.map((p) => p.x));
  const right = Math.max(...items.map((p) => p.x + p.width));
  const top = Math.min(...items.map((p) => p.y));
  const bottom = Math.max(...items.map((p) => p.y + p.height));
  return toMoves(items, (p) => {
    switch (mode) {
      case 'left': return { x: left, y: p.y };
      case 'centre': return { x: (left + right) / 2 - p.width / 2, y: p.y };
      case 'right': return { x: right - p.width, y: p.y };
      case 'top': return { x: p.x, y: top };
      case 'middle': return { x: p.x, y: (top + bottom) / 2 - p.height / 2 };
      case 'bottom': return { x: p.x, y: bottom - p.height };
    }
  });
}

/** Evens out the gaps between elements, keeping the outermost two where they are. */
export function distribute(items: Positioned[], axis: 'horizontal' | 'vertical'): Move[] {
  if (items.length < 3) return toMoves(items, (p) => ({ x: p.x, y: p.y }));
  const start = axis === 'horizontal' ? 'x' : 'y';
  const size = axis === 'horizontal' ? 'width' : 'height';
  const sorted = [...items].sort((a, b) => a[start] - b[start]);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const used = sorted.reduce((sum, p) => sum + p[size], 0);
  const gap = (last[start] + last[size] - first[start] - used) / (sorted.length - 1);
  let cursor = first[start];
  const moves: Move[] = [];
  for (const p of sorted) {
    moves.push({ objectId: p.id, x: axis === 'horizontal' ? cursor : p.x, y: axis === 'horizontal' ? p.y : cursor });
    cursor += p[size] + gap;
  }
  return moves;
}

export function gridLayout(items: Positioned[], spacing = 60): Move[] {
  const columns = Math.max(1, Math.ceil(Math.sqrt(items.length)));
  const width = Math.max(...items.map((p) => p.width), 0) + spacing;
  const height = Math.max(...items.map((p) => p.height), 0) + spacing;
  return [...items]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((p, i) => ({ objectId: p.id, x: (i % columns) * width, y: Math.floor(i / columns) * height }));
}

export function layeredLayout(items: Positioned[], links: { source: string; target: string }[]): Move[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 50, ranksep: 110 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const p of items) g.setNode(p.id, { width: p.width, height: p.height });
  for (const l of links) if (g.hasNode(l.source) && g.hasNode(l.target)) g.setEdge(l.source, l.target);
  dagre.layout(g);
  return items.map((p) => {
    const n = g.node(p.id);
    return { objectId: p.id, x: n.x - p.width / 2, y: n.y - p.height / 2 };
  });
}
