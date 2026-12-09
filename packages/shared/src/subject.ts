import { CARD_HEIGHT, CARD_WIDTH, type NestedPlacement } from './diagrams.js';
import { nestedLayout } from './containment.js';

/**
 * Subject diagrams (3.31 to 3.35). A diagram with a subject draws it as a boundary, with its direct
 * children inside and what they and it relate to outside, as a C4 container diagram does.
 */

/** The most cards a subject diagram places at once, as for a hierarchy diagram (3.30). */
export const SUBJECT_MAX_CARDS = 2000;

/** The subject on a diagram, as the canvas knows it: its id and the children drawn inside it. */
export interface DrawnSubject { id: string; children: ReadonlySet<string> }

interface Ends { relationshipTypeId: string; sourceId: string; targetId: string }

/**
 * The object a containment relationship makes a child of the subject (3.31), or null.
 *
 * A relationship type with containment on does not say which end is the parent, so the drag that
 * nested them did, and the child's parent field records it. Most are written parent first, such as
 * "System contains Container", so the subject is the parent at the source end, unless the other
 * object is the subject's own parent. At the target end, the other object is a child only if its
 * parent field names the subject.
 */
export function subjectChildThrough(
  r: Ends,
  subject: { id: string; parentId: string | null },
  parentOf: (objectId: string) => string | null | undefined,
  isContainment: (relationshipTypeId: string) => boolean,
): string | null {
  if (!isContainment(r.relationshipTypeId) || r.sourceId === r.targetId) return null;
  if (r.sourceId === subject.id) return subject.parentId === r.targetId ? null : r.targetId;
  if (r.targetId === subject.id) return parentOf(r.sourceId) === subject.id ? r.sourceId : null;
  return null;
}

/** Every child of the subject that these relationships make (3.31). */
export function subjectChildIds(
  subject: { id: string; parentId: string | null },
  relationships: Iterable<Ends>,
  parentOf: (objectId: string) => string | null | undefined,
  isContainment: (relationshipTypeId: string) => boolean,
): Set<string> {
  const out = new Set<string>();
  for (const r of relationships) {
    const child = subjectChildThrough(r, subject, parentOf, isContainment);
    if (child) out.add(child);
  }
  return out;
}

const PADDING = 14;
const HEADER = 62;
const GAP = 14;

/** A boundary wide enough to hold this many cards in a square-ish grid, as `nestedLayout` lays them. */
export function boundarySize(children: number): { width: number; height: number } {
  const across = Math.max(1, Math.ceil(Math.sqrt(children)));
  const rows = Math.max(1, Math.ceil(children / across));
  return {
    width: Math.max(CARD_WIDTH * 1.5, PADDING * 2 + across * CARD_WIDTH + (across - 1) * GAP),
    height: Math.max(CARD_HEIGHT * 1.5, HEADER + rows * CARD_HEIGHT + (rows - 1) * GAP + PADDING),
  };
}

/** Where each of these cards goes inside a boundary at `box`, before anyone moves them. */
export function insideBox(box: { x: number; y: number; width: number }, count: number): { x: number; y: number }[] {
  const across = Math.max(1, Math.floor((box.width - PADDING * 2 + GAP) / (CARD_WIDTH + GAP)));
  return Array.from({ length: count }, (_, i) => ({
    x: box.x + PADDING + (i % across) * (CARD_WIDTH + GAP),
    y: box.y + HEADER + Math.floor(i / across) * (CARD_HEIGHT + GAP),
  }));
}

/**
 * Places for cards around a boundary (3.31): down its left and right sides, then along its top and
 * bottom, then a ring further out, and so on. Anything already in `taken` is stepped round.
 */
export function aroundBox(
  box: { x: number; y: number; width: number; height: number }, count: number,
  taken: readonly { x: number; y: number; width: number; height: number }[] = [],
): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  const stepX = CARD_WIDTH + 60;
  const stepY = CARD_HEIGHT + 40;
  const clashes = (p: { x: number; y: number }) => [...taken, ...out.map((o) => ({ ...o, width: CARD_WIDTH, height: CARD_HEIGHT }))]
    .some((t) => p.x < t.x + t.width && p.x + CARD_WIDTH > t.x && p.y < t.y + t.height && p.y + CARD_HEIGHT > t.y);
  for (let ring = 0; out.length < count && ring < 200; ring++) {
    const left = box.x - 120 - CARD_WIDTH - ring * stepX;
    const right = box.x + box.width + 120 + ring * stepX;
    const top = box.y - 100 - CARD_HEIGHT - ring * stepY;
    const bottom = box.y + box.height + 100 + ring * stepY;
    const rows = Math.max(1, Math.floor((bottom - top - CARD_HEIGHT) / stepY) + 1);
    const columns = Math.max(1, Math.floor((right - left - CARD_WIDTH) / stepX) + 1);
    const spots: { x: number; y: number }[] = [];
    // The sides first, nearest the middle first, so the first few sit level with the boundary.
    const middleOut = (n: number) => Array.from({ length: n }, (_, i) => i).sort((a, b) => Math.abs(a - (n - 1) / 2) - Math.abs(b - (n - 1) / 2));
    for (const i of middleOut(rows)) { spots.push({ x: left, y: top + i * stepY }); spots.push({ x: right, y: top + i * stepY }); }
    for (const i of middleOut(columns)) {
      const x = left + i * stepX;
      if (x === left || x >= right) continue;
      spots.push({ x, y: top }, { x, y: bottom });
    }
    for (const s of spots) {
      if (out.length >= count) break;
      if (!clashes(s)) out.push(s);
    }
  }
  return out;
}

/**
 * The boundary: at the subject's saved place, and large enough for its children as the containment
 * layout sizes it, or as large as it was saved, so that a card can be said to be inside it or not.
 */
export function drawnBoundary(
  subject: { id: string; x: number; y: number; width: number; height: number },
  children: readonly { id: string; x: number; y: number; width: number; height: number }[],
  nested: Readonly<Record<string, NestedPlacement>>,
): { x: number; y: number; width: number; height: number } {
  const laid = nestedLayout([{ ...subject, parentId: null }, ...children.map((c) => ({ ...c, parentId: subject.id }))], nested);
  const box = laid.get(subject.id)!;
  // A boundary that held more is not taken to have shrunk round what it holds now.
  return { x: subject.x, y: subject.y, width: Math.max(box.width, subject.width), height: Math.max(box.height, subject.height) };
}

export const centreWithin = (card: { x: number; y: number; width: number; height: number }, box: { x: number; y: number; width: number; height: number }) => {
  const cx = card.x + card.width / 2;
  const cy = card.y + card.height / 2;
  return cx >= box.x && cx <= box.x + box.width && cy >= box.y && cy <= box.y + box.height;
};
