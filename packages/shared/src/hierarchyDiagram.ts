import { CARD_HEIGHT, CARD_WIDTH, relationshipTypesBetweenAllowed, type HierarchyLinks } from './diagrams.js';
import { nestedLayout } from './containment.js';
import { familyAtEnd, familyOf, type TypeNode } from './hierarchy.js';
import type { DiagramType, RelationshipType } from './metamodel.js';

/** The most cards one hierarchy diagram is given. Above this it would be slow to open and hard to read. */
export const HIERARCHY_MAX_CARDS = 2000;

export type HierarchyEnds = Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId' | 'containment'>;
type HierarchyModel<R> = { objectTypes: readonly TypeNode[]; relationshipTypes: readonly R[] };

/**
 * The relationship types a hierarchy can be drawn from on this diagram type (3.30): containment is
 * on, and the type joins a type to itself or to one of its subtypes, so that containment can repeat.
 * The flag alone is not enough, since it is on by default for every relationship type.
 */
export function hierarchicalRelationshipTypes<R extends HierarchyEnds>(m: HierarchyModel<R>, diagramType: Pick<DiagramType, 'objectTypeIds'>): R[] {
  return relationshipTypesBetweenAllowed(m, diagramType).filter((r) =>
    r.containment && familyAtEnd(m.objectTypes, r.sourceTypeId, r.id).some((t) => familyAtEnd(m.objectTypes, r.targetTypeId, r.id).includes(t)));
}

/** The object types that can be a root: those at the parent's end of the relationship that this diagram type allows. */
export function hierarchyRootTypeIds(
  m: HierarchyModel<unknown>,
  diagramType: Pick<DiagramType, 'objectTypeIds'>,
  relationshipType: Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId'>,
  parentIsSource: boolean,
): Set<string> {
  const allowed = new Set(diagramType.objectTypeIds.flatMap((t) => familyOf(m.objectTypes, t)));
  return new Set(familyAtEnd(m.objectTypes, parentIsSource ? relationshipType.sourceTypeId : relationshipType.targetTypeId, relationshipType.id).filter((t) => allowed.has(t)));
}

export interface HierarchyChild { relationshipId: string; parentId: string; childId: string; childTypeId: string }

export interface HierarchyPlan {
  /** Every card, each after its parent. */
  cards: string[];
  links: HierarchyLinks;
  /** Objects that could not be drawn because of their type. What lies beneath them is left out too. */
  leftOut: number;
  /** More cards were found than `maxCards`, so the walk stopped early and `cards` is incomplete. */
  tooLarge: boolean;
}

/**
 * Finds what to draw (3.30), a level at a time from the roots. `childrenOf` gives the relationships
 * below some parents, in the order to try them. An object is drawn once, under the first parent to
 * reach it, so the shallowest wins, and a cycle ends when it comes back round. A root stays at the
 * top level even when it is also another root's descendant.
 */
export async function walkHierarchy(
  rootIds: readonly string[],
  depth: number,
  childrenOf: (parentIds: string[]) => Promise<HierarchyChild[]>,
  canDraw: (typeId: string) => boolean,
  maxCards = HIERARCHY_MAX_CARDS,
): Promise<HierarchyPlan> {
  const cards = new Set(rootIds);
  const links: HierarchyLinks = {};
  const leftOut = new Set<string>();
  let level = [...cards];
  for (let at = 0; at < depth && level.length > 0 && cards.size <= maxCards; at++) {
    const next: string[] = [];
    for (const c of await childrenOf(level)) {
      if (cards.has(c.childId)) continue;
      if (!canDraw(c.childTypeId)) { leftOut.add(c.childId); continue; }
      cards.add(c.childId);
      links[c.childId] = { parentId: c.parentId, relationshipId: c.relationshipId };
      next.push(c.childId);
    }
    level = next;
  }
  return { cards: [...cards], links, leftOut: leftOut.size, tooLarge: cards.size > maxCards };
}

const ROOT_GAP = 60;

/**
 * Where each card of a hierarchy goes in the saved layout: roots in rows, and children beneath their
 * parent's own card, so that nothing overlaps when containment is switched off (3.8).
 */
export function hierarchyPositions(cards: readonly string[], links: HierarchyLinks): Map<string, { x: number; y: number }> {
  const laidOut = nestedLayout(
    cards.map((id) => ({ id, parentId: links[id]?.parentId ?? null, x: 0, y: 0, width: CARD_WIDTH, height: CARD_HEIGHT })),
    {},
    CARD_HEIGHT + ROOT_GAP / 3,
  );
  const roots = [...laidOut].filter(([, n]) => !n.parentId);
  const area = roots.reduce((sum, [, n]) => sum + (n.width + ROOT_GAP) * (n.height + ROOT_GAP), 0);
  const rowWidth = Math.max(Math.sqrt(area) * 1.5, ...roots.map(([, n]) => n.width));
  const at = new Map<string, { x: number; y: number }>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const [id, n] of roots) {
    if (x > 0 && x + n.width > rowWidth) { x = 0; y += rowHeight + ROOT_GAP; rowHeight = 0; }
    at.set(id, { x, y });
    x += n.width + ROOT_GAP;
    rowHeight = Math.max(rowHeight, n.height);
  }
  // Parents come first in a layout, so each child's parent already has its place.
  for (const [id, n] of laidOut) {
    if (!n.parentId) continue;
    const parent = at.get(n.parentId)!;
    at.set(id, { x: parent.x + n.x, y: parent.y + n.y });
  }
  return at;
}
