import type { LeanixPreview, LeanixPreviewGroup, LeanixPreviewItem, Metamodel } from '@flow-ea/shared';
import { rootOf, objectTypeOf } from '@flow-ea/shared';
import { typeTree, type TreeNode } from './metamodelNavigation';
import { tr } from '../i18n';

export interface SelectionNode {
  id: string;
  label: string;
  /** Says which node this is out of context, for a screen reader or a test. */
  fullLabel: string;
  colour?: string | undefined;
  items: LeanixPreviewItem[];
  children: SelectionNode[];
}

/** Everything under a node, however deep. */
export const allItems = (n: SelectionNode): LeanixPreviewItem[] => [...n.items, ...n.children.flatMap(allItems)];
export const allOf = (nodes: readonly SelectionNode[]) => nodes.flatMap(allItems);

/**
 * Types with their subtypes beneath them, keeping only those LeanIX has something for. A type's
 * own fact sheets become a row of their own when it also has subtypes, so that they can be
 * unticked without its subtypes.
 */
export function objectTree(m: Pick<Metamodel, 'objectTypes'>, groups: readonly LeanixPreviewGroup[]): SelectionNode[] {
  const byType = new Map(groups.map((g) => [g.id, g]));
  const build = (nodes: TreeNode[]): SelectionNode[] => nodes.flatMap((n): SelectionNode[] => {
    const children = build(n.children);
    const items = byType.get(n.type.id)?.items ?? [];
    const base = { id: n.type.id, label: n.type.name, fullLabel: n.type.name, colour: n.type.colour };
    if (children.length === 0) return items.length ? [{ ...base, items, children: [] }] : [];
    const own = tr('{{type}} with no subtype', { type: n.type.name });
    return [{ ...base, items: [], children: items.length ? [...children, { id: `own:${n.type.id}`, label: own, fullLabel: own, colour: n.type.colour, items, children: [] }] : children }];
  });
  return build(typeTree(m.objectTypes as Metamodel['objectTypes']));
}

/** Relationship types under the top-level type they start from. Nesting has no such type, so it comes last. */
export function relationshipTree(m: Pick<Metamodel, 'objectTypes' | 'relationshipTypes'>, groups: readonly LeanixPreviewGroup[]): SelectionNode[] {
  const headings = new Map<string, SelectionNode>();
  const loose: SelectionNode[] = [];
  for (const g of groups) {
    const type = m.relationshipTypes.find((t) => t.id === g.id);
    if (!type) { loose.push({ id: g.id, label: g.label, fullLabel: g.label, items: g.items, children: [] }); continue; }
    const rootId = rootOf(m.objectTypes, type.sourceTypeId);
    const root = objectTypeOf(m, rootId)!;
    let heading = headings.get(rootId);
    if (!heading) {
      heading = { id: `from:${rootId}`, label: root.name, fullLabel: tr('relationships from {{type}}', { type: root.name }), colour: root.colour, items: [], children: [] };
      headings.set(rootId, heading);
    }
    // Beneath its heading the name need not repeat. A subtype's relationship keeps its own.
    const label = g.label.startsWith(`${root.name} `) ? g.label.slice(root.name.length + 1) : g.label;
    heading.children.push({ id: g.id, label, fullLabel: g.label, items: g.items, children: [] });
  }
  return [...[...headings.values()].sort((a, b) => a.label.localeCompare(b.label)), ...loose];
}

/** A node whose own name matches keeps everything in it. Otherwise only what matches, and the way down to it. */
export function filterTree(nodes: readonly SelectionNode[], query: string): SelectionNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];
  return nodes.flatMap((n): SelectionNode[] => {
    if (n.label.toLowerCase().includes(q)) return [n];
    const items = n.items.filter((i) => i.label.toLowerCase().includes(q));
    const children = filterTree(n.children, q);
    return items.length || children.length ? [{ ...n, items, children }] : [];
  });
}

export const previewTrees = (m: Pick<Metamodel, 'objectTypes' | 'relationshipTypes'>, p: Pick<LeanixPreview, 'objectGroups' | 'relationshipGroups'>) => ({
  objects: objectTree(m, p.objectGroups),
  relationships: relationshipTree(m, p.relationshipGroups),
});

/** The items that cannot be chosen for now, each with the object types it is waiting for (12.10). */
export function unavailableItems(groups: readonly LeanixPreviewGroup[], objectGroups: readonly LeanixPreviewGroup[], excludedObjects: ReadonlySet<string>): Map<string, string[]> {
  const groupOf = new Map(objectGroups.flatMap((g) => g.items.map((i) => [i.id, g.label] as const)));
  const out = new Map<string, string[]>();
  for (const g of groups) {
    for (const i of g.items) {
      const missing = (i.ends ?? []).filter((e) => excludedObjects.has(e));
      if (missing.length) out.set(i.id, [...new Set(missing.map((e) => groupOf.get(e) ?? 'other'))]);
    }
  }
  return out;
}
