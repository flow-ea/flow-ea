import { isDrawnBoundary, type Boundary, type BoundaryRule, type ObjectType } from '@flow-ea/shared';
import type { ModelObject } from '../session';
import type { Move } from './layout';
import type { Placement } from './ops';

const PADDING = 20;
const HEADER = 36;
const GAP = 20;

/** Does the model put this object in this boundary? Reading the model is what makes membership follow it (3.13). */
export function isMember(rule: BoundaryRule, object: ModelObject, type: ObjectType | undefined, relationshipMembers: readonly string[] | undefined): boolean {
  switch (rule.kind) {
    case 'attribute': {
      const v = object.attributes[rule.key];
      return Array.isArray(v) ? v.includes(rule.value) : v !== undefined && String(v) === rule.value;
    }
    case 'status':
      return type?.statuses.find((s) => s.id === object.statusId)?.name === rule.name;
    case 'relationship':
      return !!relationshipMembers?.includes(object.id);
  }
}

const contains = (b: Boundary, p: Placement) => p.x >= b.x && p.y >= b.y && p.x + p.width <= b.x + b.width && p.y + p.height <= b.y + b.height;
const overlaps = (a: Placement, b: Placement) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The moves that put objects where the model says they belong: into the first ruled boundary that
 * claims them, and out of any that no longer does. Boundaries with no rule are just drawings, so
 * objects stay wherever they were put. Returns nothing once everything is in place, so it settles.
 */
export function reconcileBoundaries(
  elements: ReadonlyMap<string, Placement>,
  boundaries: readonly Boundary[],
  objects: ReadonlyMap<string, ModelObject>,
  typeOf: (id: string) => ObjectType | undefined,
  members: Record<string, string[]>,
  skip: ReadonlySet<string> = new Set(),
): Move[] {
  const ruled = boundaries.filter((b) => b.rule);
  if (ruled.length === 0) return [];
  const moves: Move[] = [];
  const placed = new Map(elements);
  const place = (id: string, at: { x: number; y: number }) => {
    moves.push({ objectId: id, ...at });
    placed.set(id, { ...placed.get(id)!, ...at });
  };
  const ids = [...elements.keys()].filter((id) => !skip.has(id)).sort();
  for (const id of ids) {
    const o = objects.get(id);
    const e = placed.get(id);
    if (!o || !e) continue;
    const home = ruled.find((b) => isMember(b.rule!, o, typeOf(o.objectTypeId), members[b.id]));
    if (home) {
      if (contains(home, e)) continue;
      place(id, freeSpot(home, e, placed, id));
    } else {
      const wrongly = ruled.find((b) => overlaps(b, e));
      if (wrongly) place(id, { x: Math.max(...ruled.map((b) => b.x + b.width)) + GAP * 2, y: wrongly.y });
    }
  }
  return moves;
}

/** The first gap inside the boundary, left to right and top to bottom, that fits the card. */
function freeSpot(b: Boundary, e: Placement, placed: ReadonlyMap<string, Placement>, self: string) {
  const left = b.x + PADDING;
  const top = b.y + HEADER;
  const across = Math.max(1, Math.floor((b.width - PADDING * 2 + GAP) / (e.width + GAP)));
  const others = [...placed].filter(([id]) => id !== self).map(([, p]) => p);
  for (let i = 0; i < 500; i++) {
    const spot = { x: left + (i % across) * (e.width + GAP), y: top + Math.floor(i / across) * (e.height + GAP) };
    if (!others.some((o) => overlaps(o, { ...e, ...spot }))) return spot;
  }
  return { x: left, y: top };
}

const LANE_HEIGHT = 200;

/** Stacks one lane per value, wide enough to cover what is already drawn. */
export function lanesFor(values: { label: string; rule: BoundaryRule }[], extent: { x: number; y: number; width: number }, makeId: () => string): Boundary[] {
  return values.map((v, i) => ({
    id: makeId(), kind: 'lane', label: v.label, rule: v.rule,
    x: extent.x - PADDING, y: extent.y + i * (LANE_HEIGHT + GAP), width: Math.max(1200, extent.width + PADDING * 2), height: LANE_HEIGHT,
  }));
}

/** The drawn boundary a card placed here belongs to: the smallest whose outline holds its centre (3.39). */
export function drawnBoundaryAt(boundaries: readonly Boundary[], card: Placement): Boundary | undefined {
  const cx = card.x + card.width / 2;
  const cy = card.y + card.height / 2;
  let best: Boundary | undefined;
  for (const b of boundaries) {
    if (!isDrawnBoundary(b) || cx < b.x || cx > b.x + b.width || cy < b.y || cy > b.y + b.height) continue;
    if (!best || b.width * b.height < best.width * best.height) best = b;
  }
  return best;
}

/**
 * The drawn boundaries once these cards have been put where they are by hand (3.39): each belongs to
 * the boundary it was put in, and to no other. The same array if nothing changed, so nothing is saved.
 */
export function regroup(boundaries: Boundary[], cards: readonly ({ id: string } & Placement)[]): Boundary[] {
  if (cards.length === 0 || !boundaries.some(isDrawnBoundary)) return boundaries;
  const homes = new Map(cards.map((c) => [c.id, drawnBoundaryAt(boundaries, c)?.id ?? null]));
  let changed = false;
  const next = boundaries.map((b) => {
    if (!isDrawnBoundary(b)) return b;
    const before = b.members ?? [];
    const members = [...before.filter((m) => !homes.has(m) || homes.get(m) === b.id), ...cards.filter((c) => homes.get(c.id) === b.id && !before.includes(c.id)).map((c) => c.id)];
    if (members.length === before.length && members.every((m, i) => m === before[i])) return b;
    changed = true;
    return { ...b, members };
  });
  return changed ? next : boundaries;
}

const areaOf = (b: Placement) => b.width * b.height;

/** The drawn boundaries nested in this one, however deep (3.39). A loop in saved settings ends the walk. */
export function nestedIn(boundaries: readonly Boundary[], id: string): Set<string> {
  const found = new Set<string>();
  let frontier = [id];
  while (frontier.length) {
    const next: string[] = [];
    for (const b of boundaries) {
      if (b.parentId && frontier.includes(b.parentId) && b.id !== id && !found.has(b.id) && isDrawnBoundary(b)) {
        found.add(b.id);
        next.push(b.id);
      }
    }
    frontier = next;
  }
  return found;
}

/** How many drawn boundaries this one is nested in, so it is drawn above them and can be picked up (3.39). */
export function depthOf(boundaries: readonly Boundary[], id: string): number {
  const byId = new Map(boundaries.map((b) => [b.id, b]));
  const seen = new Set([id]);
  let depth = 0;
  for (let p = byId.get(id)?.parentId; p && byId.has(p) && !seen.has(p); p = byId.get(p)?.parentId) {
    seen.add(p);
    depth++;
  }
  return depth;
}

/**
 * The drawn boundary one put here is nested in: the smallest larger one whose outline holds its centre,
 * as for a card (3.39), and never one nested in it.
 */
export function drawnParentAt(boundaries: readonly Boundary[], b: { id: string } & Placement): Boundary | undefined {
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const inside = nestedIn(boundaries, b.id);
  let best: Boundary | undefined;
  for (const o of boundaries) {
    if (o.id === b.id || inside.has(o.id) || !isDrawnBoundary(o) || areaOf(o) <= areaOf(b)) continue;
    if (cx < o.x || cx > o.x + o.width || cy < o.y || cy > o.y + o.height) continue;
    if (!best || areaOf(o) < areaOf(best)) best = o;
  }
  return best;
}

/**
 * The drawn boundaries once these have been put where they are by hand: each is nested in the one it
 * was put in, and in none once taken out (3.39). The same array if nothing changed.
 */
export function renest(boundaries: Boundary[], ids: Iterable<string>): Boundary[] {
  let next = boundaries;
  for (const id of ids) {
    const b = next.find((x) => x.id === id);
    if (!b || !isDrawnBoundary(b)) continue;
    const parentId = drawnParentAt(next, b)?.id ?? null;
    if ((b.parentId ?? null) === parentId) continue;
    next = next.map((x) => (x.id === id ? { ...x, parentId } : x));
  }
  return next;
}

/** The boundaries once this one is removed. What it held, cards and boundaries, passes to the one it was nested in (3.39). */
export function withoutBoundary(boundaries: readonly Boundary[], id: string): Boundary[] {
  const gone = boundaries.find((b) => b.id === id);
  if (!gone) return [...boundaries];
  const parentId = gone.parentId && boundaries.some((b) => b.id === gone.parentId) ? gone.parentId : null;
  const cards = gone.members ?? [];
  return boundaries.filter((b) => b.id !== id).map((b) => {
    if (b.parentId === id) return { ...b, parentId };
    if (b.id === parentId && cards.length) return { ...b, members: [...(b.members ?? []), ...cards.filter((c) => !b.members?.includes(c))] };
    return b;
  });
}
