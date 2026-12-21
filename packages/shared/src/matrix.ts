import { endFits, familyAtEnd, familyOf, type TypeNode } from './hierarchy.js';
import { hierarchicalRelationshipTypes, type HierarchyEnds } from './hierarchyDiagram.js';

/** The two types a matrix diagram joins (3.14). Each axis lists the objects of its type and its subtypes. */
export interface MatrixAxes { rowTypeId: string; columnTypeId: string }

interface Ends { id: string; sourceTypeId: string; targetTypeId: string }

/** A relationship type a matrix can show, and which axis holds its source. */
export interface MatrixOption<R extends Ends = Ends> { type: R; from: 'row' | 'column' }

/**
 * Whether a relationship from an object of one type to an object of another reads from row to column.
 * Where the axes overlap, a relationship could sit at two cells, so it always sits with its source as
 * the row if it can. This depends on the types alone, so paging and filtering never move it.
 */
const readsFromRow = (rowFamily: ReadonlySet<string>, columnFamily: ReadonlySet<string>, sourceTypeId: string, targetTypeId: string) =>
  rowFamily.has(sourceTypeId) && columnFamily.has(targetTypeId);

/**
 * The relationship types that can join some object on one axis to some object on the other, including
 * those defined on a subtype or an ancestor of an axis's type. Pass the derived types (2.18) with the rest.
 */
export function matrixOptions<R extends Ends>(types: readonly TypeNode[], relationshipTypes: readonly R[], axes: MatrixAxes): MatrixOption<R>[] {
  const rows = new Set(familyOf(types, axes.rowTypeId));
  const columns = new Set(familyOf(types, axes.columnTypeId));
  return relationshipTypes.flatMap((type) => {
    const sources = familyAtEnd(types, type.sourceTypeId, type.id);
    const targets = familyAtEnd(types, type.targetTypeId, type.id);
    const out: MatrixOption<R>[] = [];
    if (sources.some((t) => rows.has(t)) && targets.some((t) => columns.has(t))) out.push({ type, from: 'row' });
    const columnSources = sources.filter((t) => columns.has(t));
    const rowTargets = targets.filter((t) => rows.has(t));
    if (columnSources.some((s) => rowTargets.some((t) => !readsFromRow(rows, columns, s, t)))) out.push({ type, from: 'column' });
    return out;
  });
}

/** Whether an option can join a row of this type to a column of this type: one defined on a subtype fits only some cells. */
export function matrixOptionFits(types: readonly TypeNode[], axes: MatrixAxes, option: MatrixOption, rowTypeId: string, columnTypeId: string): boolean {
  const { type, from } = option;
  const [source, target] = from === 'row' ? [rowTypeId, columnTypeId] : [columnTypeId, rowTypeId];
  if (!endFits(types, source, type.sourceTypeId, type.id) || !endFits(types, target, type.targetTypeId, type.id)) return false;
  return from === 'row' || !readsFromRow(new Set(familyOf(types, axes.rowTypeId)), new Set(familyOf(types, axes.columnTypeId)), source, target);
}

/**
 * The options a matrix shows: those of the relationship types chosen for it, or all of them when none
 * are chosen. A chosen type that has since been deleted, or no longer joins the axes, is passed over.
 */
export function shownMatrixOptions<R extends Ends>(options: readonly MatrixOption<R>[], chosen: readonly string[]): MatrixOption<R>[] {
  const shown = options.filter((o) => chosen.includes(o.type.id));
  return shown.length ? shown : [...options];
}

/**
 * The relationship type whose attribute a matrix's cells can show (3.44): the only one it shows, and
 * not one read through a connector type (2.18), which has no attributes of its own. Null otherwise.
 */
export function matrixCellAttributeType(shown: readonly { type: { id: string; derived?: boolean } }[]): string | null {
  const ids = new Set(shown.map((o) => o.type.id));
  return ids.size === 1 && !shown[0]!.type.derived ? shown[0]!.type.id : null;
}

/** An object counted on an axis: its type, and the row or column that stands for it, which is itself or a collapsed parent. */
export interface MatrixMember { objectTypeId: string; cell: string }

/** The cell a relationship sits in, or null when either end is not on show. */
export function matrixCellOf(types: readonly TypeNode[], axes: MatrixAxes, rowMembers: ReadonlyMap<string, MatrixMember>, columnMembers: ReadonlyMap<string, MatrixMember>) {
  const rows = new Set(familyOf(types, axes.rowTypeId));
  const columns = new Set(familyOf(types, axes.columnTypeId));
  return (sourceId: string, targetId: string): { rowId: string; columnId: string; from: 'row' | 'column' } | null => {
    const source = rowMembers.get(sourceId);
    const target = columnMembers.get(targetId);
    if (source && target) return { rowId: source.cell, columnId: target.cell, from: 'row' };
    const s = columnMembers.get(sourceId);
    const t = rowMembers.get(targetId);
    return s && t && !readsFromRow(rows, columns, s.objectTypeId, t.objectTypeId) ? { rowId: t.cell, columnId: s.cell, from: 'column' } : null;
  };
}

// ---- Rolling up a hierarchy (3.42)

/** The relationship types that can make an axis's objects a tree: the same rule as a hierarchy diagram's (3.30). */
export const matrixHierarchies = <R extends HierarchyEnds>(m: { objectTypes: readonly TypeNode[]; relationshipTypes: readonly R[] }, axisTypeId: string): R[] =>
  hierarchicalRelationshipTypes(m, { objectTypeIds: [axisTypeId] });

/** Which parents are open: those above `depth`, where 0 is the top level, except that each id in `toggled` is the other way. */
export interface MatrixExpansion { depth: number; toggled: readonly string[] }

export interface MatrixForest {
  roots: string[];
  childrenOf: Map<string, string[]>;
  parentOf: Map<string, string>;
  /** How many levels it has. */
  levels: number;
}

/**
 * The tree an axis is drawn as. `ids` are its objects in name order, and every one appears once: under
 * its shallowest parent, then the first by name. Objects only in a cycle start from the first by name.
 */
export function matrixForest(ids: readonly string[], edges: readonly { parentId: string; childId: string }[]): MatrixForest {
  const rank = new Map(ids.map((id, i) => [id, i]));
  const byName = (a: string, b: string) => rank.get(a)! - rank.get(b)!;
  const below = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const { parentId, childId } of edges) {
    if (parentId === childId || !rank.has(parentId) || !rank.has(childId)) continue;
    const children = below.get(parentId);
    if (children) children.push(childId); else below.set(parentId, [childId]);
    hasParent.add(childId);
  }
  const childrenOf = new Map<string, string[]>();
  const parentOf = new Map<string, string>();
  const seen = new Set<string>();
  let levels = 0;
  const walk = (starts: string[]) => {
    for (const id of starts) seen.add(id);
    let level = starts;
    for (let depth = 1; level.length > 0; depth++) {
      levels = Math.max(levels, depth);
      const next: string[] = [];
      for (const parent of level) {
        const own = (below.get(parent) ?? []).filter((c) => !seen.has(c) && seen.add(c)).sort(byName);
        if (own.length === 0) continue;
        childrenOf.set(parent, own);
        for (const c of own) { parentOf.set(c, parent); next.push(c); }
      }
      level = next.sort(byName);
    }
  };
  const roots = ids.filter((id) => !hasParent.has(id));
  walk(roots);
  for (const id of ids) if (!seen.has(id)) { roots.push(id); walk([id]); }
  return { roots: roots.sort(byName), childrenOf, parentOf, levels };
}

export interface MatrixTreeItem {
  id: string;
  /** 0 at the top level. */
  depth: number;
  children: number;
  expanded: boolean;
  /** Held open because the filter matched something beneath it. */
  locked: boolean;
}

/**
 * The rows or columns on show, in order. With a filter, an object shows if it matches, holds a match,
 * which it is opened to reveal, or is beneath an open one that matches.
 */
export function matrixTreeItems(forest: MatrixForest, expansion: MatrixExpansion, matches: ReadonlySet<string> | null): MatrixTreeItem[] {
  const above = new Set<string>();
  for (const id of matches ?? []) for (let p = forest.parentOf.get(id); p && !above.has(p); p = forest.parentOf.get(p)) above.add(p);
  const toggled = new Set(expansion.toggled);
  const out: MatrixTreeItem[] = [];
  const stack = [...forest.roots].reverse().map((id) => ({ id, depth: 0, underMatch: false }));
  for (let at = stack.pop(); at; at = stack.pop()) {
    const { id, depth } = at;
    const matched = at.underMatch || !!matches?.has(id);
    const locked = above.has(id);
    if (matches && !matched && !locked) continue;
    const children = forest.childrenOf.get(id) ?? [];
    const expanded = children.length > 0 && (locked || (depth < expansion.depth) !== toggled.has(id));
    out.push({ id, depth, children: children.length, expanded, locked });
    if (expanded) for (let i = children.length - 1; i >= 0; i--) stack.push({ id: children[i]!, depth: depth + 1, underMatch: matched });
  }
  return out;
}

/** An object and everything beneath it, which is what it stands for while collapsed. */
export function matrixMembers(forest: MatrixForest, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const c of forest.childrenOf.get(out[i]!) ?? []) out.push(c);
  return out;
}
