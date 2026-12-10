import { lineageOf, objectTypeOf, rootExclusionsOf, type Cardinality, type DiagramType, type Metamodel, type ObjectType, type RelationshipType } from '@flow-ea/shared';

/** Addresses for the two views that are not a type. Anything else in the URL's hash is an item's id. */
export const DIAGRAM_TYPES = 'diagram-types';
export const FILES = 'import-and-export';

export type Selection =
  | { view: 'type'; typeId: string; focusId: string | null; relationshipId: string | null }
  | { view: 'diagrams'; focusId: string | null }
  | { view: 'files' };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * What the page shows for a URL's hash (1.18). Links from search name attributes, relationship types
 * and so on, which open on the type they belong to. An unknown hash, such as a type just deleted,
 * falls back to the first type, or to import and export when there are none.
 */
export function resolveSelection(m: Metamodel, hash: string): Selection {
  const id = hash.replace(/^#/, '');
  const onType = (typeId: string, focusId: string | null = null, relationshipId: string | null = null): Selection => ({ view: 'type', typeId, focusId, relationshipId });
  if (id === FILES) return { view: 'files' };
  if (id === DIAGRAM_TYPES) return { view: 'diagrams', focusId: null };
  if (id) {
    if (objectTypeOf(m, id)) return onType(id);
    const owner = [m.root, ...m.objectTypes].filter(Boolean).find((t) => [...t.attributes, ...t.statuses].some((x) => x.id === id && !x.inheritedFrom));
    if (owner) return onType(owner.id, id);
    const relationship = m.relationshipTypes.find((r) => r.id === id || r.attributes.some((x) => x.id === id));
    if (relationship) return onType(relationship.sourceTypeId, id, relationship.id);
    if (m.diagramTypes.some((d) => d.id === id)) return { view: 'diagrams', focusId: id };
  }
  const first = [...m.objectTypes].filter((t) => !t.parentTypeId).sort(byName)[0];
  return first ? onType(first.id) : { view: 'files' };
}

export interface TreeNode { type: ObjectType; children: TreeNode[] }

/**
 * Types with their subtypes beneath them. A search keeps matches and the parents leading to them.
 * In a partial list, a type whose parent is not listed takes its place at the top.
 */
export function typeTree(types: readonly ObjectType[], query = ''): TreeNode[] {
  const q = query.trim().toLowerCase();
  const listed = new Set(types.map((t) => t.id));
  const parentOf = (t: ObjectType) => (t.parentTypeId && listed.has(t.parentTypeId) ? t.parentTypeId : null);
  const build = (parentId: string | null): TreeNode[] => types
    .filter((t) => parentOf(t) === parentId)
    .sort(byName)
    .map((type) => ({ type, children: build(type.id) }))
    .filter((n) => !q || n.type.name.toLowerCase().includes(q) || n.children.length > 0);
  return build(null);
}

/** The types to open so that every subtype whose name matches the search can be seen. */
export function typesLeadingToMatches(nodes: readonly TreeNode[], query: string): Set<string> {
  const q = query.trim().toLowerCase();
  const open = new Set<string>();
  if (!q) return open;
  const walk = (n: TreeNode): boolean => {
    const below = n.children.map(walk).some(Boolean);
    if (below) open.add(n.type.id);
    return below || n.type.name.toLowerCase().includes(q);
  };
  nodes.forEach(walk);
  return open;
}

/** Every type in hierarchy order, each followed by its subtypes, for a flat list such as a select. */
export function typesInHierarchy(types: readonly ObjectType[]): { type: ObjectType; depth: number }[] {
  const flatten = (nodes: TreeNode[], depth: number): { type: ObjectType; depth: number }[] =>
    nodes.flatMap((n) => [{ type: n.type, depth }, ...flatten(n.children, depth + 1)]);
  return flatten(typeTree(types), 0);
}

/** Relationship types named with both ends, since several can share a verb, in the order they read. */
export function relationshipChoices(m: Pick<Metamodel, 'objectTypes' | 'relationshipTypes'> & { root?: ObjectType }): { id: string; label: string }[] {
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  return m.relationshipTypes
    .map((r) => ({ id: r.id, label: `${name(r.sourceTypeId)} ${r.name} ${name(r.targetTypeId)}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const treeHas = (nodes: readonly TreeNode[], id: string): boolean => nodes.some((n) => n.type.id === id || treeHas(n.children, id));

export interface RelationshipRow {
  relationship: RelationshipType;
  direction: 'out' | 'in';
  /** Reads from this type's point of view, so a relationship arriving here uses its inverse name. */
  verb: string;
  otherTypeId: string;
  cardinality: Cardinality;
  inheritedFrom: string | null;
  /** A base relationship type (1.23) this type has switched off, or inherited switched off (1.24). */
  switchedOff: boolean;
}

const FLIPPED: Record<Cardinality, Cardinality> = { one_to_one: 'one_to_one', one_to_many: 'many_to_one', many_to_one: 'one_to_many', many_to_many: 'many_to_many' };

/**
 * A type's relationship types, including those it inherits from its ancestors (1.6) and the root (1.23).
 * Base ones it has switched off (1.24) are marked, for the Metamodel page to offer back; other lists leave them out.
 */
export function relationshipsOf(m: Metamodel, typeId: string, opts: { switchedOff?: boolean } = {}): RelationshipRow[] {
  const lineage = lineageOf(m.objectTypes, typeId);
  const off = rootExclusionsOf(m.objectTypes, typeId);
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  const rows = m.relationshipTypes.flatMap((r): RelationshipRow[] => {
    const inherited = (end: string) => (end === typeId ? null : end);
    // Off only where the type would stand at the root's end; at its own end it is the type's own relationship.
    const switchedOff = (end: string) => end === m.root?.id && end !== typeId && off.has(r.id);
    const row = (end: string, other: string, out: boolean): RelationshipRow => ({
      relationship: r, direction: out ? 'out' : 'in', verb: out ? r.name : r.inverseName, otherTypeId: other,
      cardinality: out ? r.cardinality : FLIPPED[r.cardinality], inheritedFrom: inherited(end), switchedOff: switchedOff(end),
    });
    // Each row says whether the type switched it off, so these read the lineage directly. endFits: handled here (1.24)
    const ends = [
      lineage.includes(r.sourceTypeId) && row(r.sourceTypeId, r.targetTypeId, true), // endFits: handled here
      lineage.includes(r.targetTypeId) && row(r.targetTypeId, r.sourceTypeId, false), // endFits: handled here
    ].filter((x): x is RelationshipRow => !!x);
    // From the root to the root reads once. Prefer an end the type can still use.
    const usable = ends.find((x) => !x.switchedOff) ?? ends[0];
    if (!usable || (usable.switchedOff && !opts.switchedOff)) return [];
    return [usable];
  });
  return rows.sort((a, b) => a.verb.localeCompare(b.verb) || name(a.otherTypeId).localeCompare(name(b.otherTypeId)));
}

/** The diagram types that can show this type, which includes any that allow one of its ancestors. */
export function diagramTypesOf(m: Metamodel, typeId: string): DiagramType[] {
  const lineage = lineageOf(m.objectTypes, typeId);
  return m.diagramTypes.filter((d) => d.objectTypeIds.some((id) => lineage.includes(id))).sort(byName);
}
