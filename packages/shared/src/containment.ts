import type { NestedPlacement } from './diagrams.js';

const PADDING = 14;
const HEADER = 62;
const GAP = 14;
const MIN_WIDTH = 120;
const MIN_HEIGHT = 60;

export interface Nested { x: number; y: number; width: number; height: number; parentId: string | null; minWidth: number; minHeight: number }
interface Item { id: string; parentId: string | null; x: number; y: number; width: number; height: number }

/**
 * What a collapsed card hides (3.20): each hidden card, with the outermost card that hides it and
 * is itself showing. Only parents on this diagram count.
 */
export function hiddenWithin(items: readonly Item[], collapsed: readonly string[]): Map<string, string> {
  const hidden = new Map<string, string>();
  if (collapsed.length === 0) return hidden;
  const byId = new Map(items.map((i) => [i.id, i]));
  const closed = new Set(collapsed);
  for (const item of items) {
    let hider: string | null = null;
    for (let a = item.parentId ? byId.get(item.parentId) : undefined; a; a = a.parentId ? byId.get(a.parentId) : undefined) {
      if (closed.has(a.id)) hider = a.id;
    }
    if (hider) hidden.set(item.id, hider);
  }
  return hidden;
}

/**
 * Lays children inside their parents for the containment display (3.8). Only a parent on this
 * diagram counts. Top-level objects keep their saved position, and positions of children are
 * relative to their parent. What someone chose while the display was on comes from `saved`, apart
 * from the saved layout, which comes back when the display is switched off. A child nobody has
 * placed goes in the first free gap, and a parent is never smaller than what it holds. Parents
 * come before children in the result, as React Flow requires. `header` is the space kept above a
 * parent's children.
 */
export function nestedLayout(items: readonly Item[], saved: Readonly<Record<string, NestedPlacement>> = {}, header = HEADER): Map<string, Nested> {
  const byId = new Map(items.map((i) => [i.id, i]));
  const childrenOf = new Map<string, string[]>();
  for (const i of items) {
    if (i.parentId && byId.has(i.parentId)) childrenOf.set(i.parentId, [...(childrenOf.get(i.parentId) ?? []), i.id]);
  }
  interface Measured { width: number; height: number; minWidth: number; minHeight: number; spots: Map<string, { x: number; y: number }> }
  const measured = new Map<string, Measured>();
  const measure = (id: string): Measured => {
    const known = measured.get(id);
    if (known) return known;
    const self = byId.get(id)!;
    const kids = childrenOf.get(id) ?? [];
    const own = saved[id];
    const isNested = !!self.parentId && byId.has(self.parentId);
    // A card alone at the top level is resized in the saved layout like any other.
    const chosen = isNested || kids.length > 0 ? own : undefined;
    const wanted = { width: chosen?.width ?? self.width, height: chosen?.height ?? self.height };
    if (kids.length === 0) {
      const leaf = { ...wanted, minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT, spots: new Map() };
      measured.set(id, leaf);
      return leaf;
    }
    const spots = new Map<string, { x: number; y: number }>();
    const taken: { x: number; y: number; width: number; height: number }[] = [];
    const loose: string[] = [];
    for (const k of kids) {
      const at = saved[k];
      if (at?.x === undefined || at.y === undefined) { loose.push(k); continue; }
      const spot = { x: Math.max(PADDING, at.x), y: Math.max(header, at.y) };
      spots.set(k, spot);
      taken.push({ ...spot, width: measure(k).width, height: measure(k).height });
    }
    if (loose.length > 0) {
      const cellW = Math.max(...loose.map((k) => measure(k).width));
      const cellH = Math.max(...loose.map((k) => measure(k).height));
      const fits = Math.floor((wanted.width - PADDING * 2 + GAP) / (cellW + GAP));
      const across = Math.max(1, Math.ceil(Math.sqrt(kids.length)), Math.min(fits, kids.length));
      let slot = 0;
      for (const k of loose) {
        const size = measure(k);
        for (;; slot++) {
          const spot = { x: PADDING + (slot % across) * (cellW + GAP), y: header + Math.floor(slot / across) * (cellH + GAP) };
          const clash = taken.some((t) => spot.x < t.x + t.width + GAP && spot.x + size.width + GAP > t.x && spot.y < t.y + t.height + GAP && spot.y + size.height + GAP > t.y);
          if (clash) continue;
          spots.set(k, spot);
          taken.push({ ...spot, ...size });
          slot++;
          break;
        }
      }
    }
    const minWidth = Math.max(MIN_WIDTH, ...taken.map((t) => t.x + t.width + PADDING));
    const minHeight = Math.max(MIN_HEIGHT, ...taken.map((t) => t.y + t.height + PADDING));
    const out = { width: Math.max(wanted.width, minWidth), height: Math.max(chosen?.height ?? 0, minHeight), minWidth, minHeight, spots };
    measured.set(id, out);
    return out;
  };
  const result = new Map<string, Nested>();
  const place = (id: string, parentId: string | null, x: number, y: number) => {
    const m = measure(id);
    result.set(id, { parentId, x, y, width: m.width, height: m.height, minWidth: m.minWidth, minHeight: m.minHeight });
    for (const [k, spot] of m.spots) place(k, id, spot.x, spot.y);
  };
  for (const i of items) {
    if (!i.parentId || !byId.has(i.parentId)) place(i.id, null, i.x, i.y);
  }
  return result;
}
