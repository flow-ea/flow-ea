import { sameCalculation } from './calculations.js';
import type { MetamodelDocument } from './document.js';

/**
 * Merging a metamodel file into an organisation's metamodel (1.15, 1.16). Items are matched by name,
 * case and surrounding spaces ignored: object and diagram types by their name, attributes and statuses
 * by their name within their type, and relationship types by their name and the types at both ends.
 * The root is always the organisation's root, whatever the file calls it.
 *
 * An item the file names takes the file's settings. Its lists (attributes, statuses, options, a diagram
 * type's object types, what a type switches off of the root's) gain what the file adds and keep what it
 * leaves out. Nothing is deleted. The API applies a file by the same rules, using these comparisons.
 */

type Doc = MetamodelDocument;
type DocType = Doc['objectTypes'][number];
type DocAttribute = DocType['attributes'][number];
type DocStatus = DocType['statuses'][number];
type DocRelationship = Doc['relationshipTypes'][number];
type DocDiagram = Doc['diagramTypes'][number];
type DocRoot = NonNullable<Doc['root']>;

export type MergeKind = 'root' | 'objectType' | 'attribute' | 'status' | 'relationshipType' | 'diagramType';

export interface MergeChange {
  kind: MergeKind;
  action: 'add' | 'update';
  name: string;
  /** For an attribute or status, the type it belongs to. For a relationship type's attribute, the relationship type with its ends. */
  owner?: string;
  /** For a relationship type, the types at its ends. */
  source?: string;
  target?: string;
  /** For an update, the settings that change, such as colour or options. */
  fields: string[];
}

export interface MergePlan {
  changes: MergeChange[];
  /** Items the file names that already match it exactly. */
  unchanged: number;
}

/** The form in which names are matched. */
export const mergeKey = (name: string | undefined | null) => (name ?? '').trim().toLowerCase();
export const sameName = (a: string | undefined | null, b: string | undefined | null) => mergeKey(a) === mergeKey(b);

const json = (v: unknown) => JSON.stringify(v ?? null);
const missingFrom = (current: readonly string[], incoming: readonly string[]) => incoming.some((x) => !current.some((c) => sameName(c, x)));

/** The file's lists keep what is there and gain what it adds. */
export function mergedList(current: readonly string[], incoming: readonly string[]): string[] {
  return [...current, ...incoming.filter((x) => !current.some((c) => sameName(c, x)))];
}
/** Options are compared exactly, since an object's value must match one exactly. */
export function mergedOptions(current: readonly string[], incoming: readonly string[]): string[] {
  return [...current, ...incoming.filter((x) => !current.includes(x))];
}

export function attributeChanges(current: Omit<DocAttribute, 'name' | 'key'>, incoming: Omit<DocAttribute, 'name' | 'key'>): string[] {
  const f: string[] = [];
  if (current.type !== incoming.type) f.push('type');
  if (current.required !== incoming.required) f.push('required');
  if (current.unique !== incoming.unique) f.push('unique');
  if (json(current.defaultValue) !== json(incoming.defaultValue)) f.push('defaultValue');
  if (incoming.options.some((o) => !current.options.includes(o))) f.push('options');
  if (!sameName(current.targetType, incoming.targetType)) f.push('targetType');
  if ((current.unit ?? null) !== (incoming.unit ?? null)) f.push('unit');
  if (!sameCalculation(current.calculation, incoming.calculation)) f.push('calculation');
  return f;
}

export function statusChanges(current: Pick<DocStatus, 'colour'>, incoming: Pick<DocStatus, 'colour'>): string[] {
  return current.colour.toLowerCase() === incoming.colour.toLowerCase() ? [] : ['colour'];
}

export function rootChanges(current: DocRoot, incoming: DocRoot): string[] {
  const f: string[] = [];
  if (current.name !== incoming.name) f.push('name');
  if (incoming.pluralName !== undefined && current.pluralName !== incoming.pluralName) f.push('pluralName');
  if (current.description !== incoming.description) f.push('description');
  return f;
}

export function objectTypeChanges(current: DocType, incoming: DocType): string[] {
  const f: string[] = [];
  for (const k of ['pluralName', 'description', 'icon', 'colour', 'shape'] as const) if (current[k] !== incoming[k]) f.push(k);
  if (!sameName(current.parent, incoming.parent)) f.push('parent');
  if ((current.hotkey ?? null) !== (incoming.hotkey ?? null)) f.push('hotkey');
  if (!sameName(current.connector?.provider, incoming.connector?.provider) || !sameName(current.connector?.consumer, incoming.connector?.consumer)) f.push('connector');
  if ((current.carriesChange ?? false) !== (incoming.carriesChange ?? false)) f.push('carriesChange');
  if (missingFrom(current.excludes?.attributes ?? [], incoming.excludes?.attributes ?? [])
    || missingFrom(current.excludes?.relationshipTypes ?? [], incoming.excludes?.relationshipTypes ?? [])) f.push('excludes');
  return f;
}

type RelationshipSettings = Pick<DocRelationship, 'inverseName' | 'description' | 'direction' | 'cardinality' | 'lineStyle' | 'dataModel' | 'bundle' | 'containment'>;

export function relationshipTypeChanges(current: RelationshipSettings, incoming: RelationshipSettings): string[] {
  const f: string[] = [];
  for (const k of ['inverseName', 'description', 'direction', 'cardinality', 'lineStyle', 'dataModel', 'bundle'] as const) if (current[k] !== incoming[k]) f.push(k);
  // Left out, containment keeps what it is, since its default depends on the ends (1.7, 1.23).
  if (incoming.containment !== undefined && current.containment !== incoming.containment) f.push('containment');
  return f;
}

export function diagramTypeChanges(current: DocDiagram, incoming: DocDiagram): string[] {
  const f: string[] = [];
  for (const k of ['description', 'renderer', 'defaultLayout', 'showLegend'] as const) if (current[k] !== incoming[k]) f.push(k);
  if (missingFrom(current.objectTypes, incoming.objectTypes)) f.push('objectTypes');
  return f;
}

/** A relationship type's identity: its name and the types at both ends, with the root under the organisation's name for it. */
export function relationshipMatchKey(r: { name: string; source: string; target: string }, rootName: (n: string) => string = (n) => n): string {
  return JSON.stringify([mergeKey(rootName(r.source)), mergeKey(r.name), mergeKey(rootName(r.target))]);
}

/**
 * What merging `incoming` into `current` would do. `current` is the organisation's metamodel as a file,
 * with its root always present.
 */
export function planMerge(current: Doc & { root: DocRoot }, incoming: Doc): MergePlan {
  const changes: MergeChange[] = [];
  let unchanged = 0;
  const rootName = (n: string) => (incoming.root && sameName(n, incoming.root.name) ? current.root.name : n);

  // A calculation names relationship types by their ends, so the root goes under the organisation's name for it.
  const settled = (a: DocAttribute): DocAttribute => (a.calculation
    ? { ...a, calculation: { ...a.calculation, path: a.calculation.path.map((s) => ({ ...s, source: rootName(s.source), target: rootName(s.target) })) } } : a);

  const children = (owner: string, cur: { attributes: DocAttribute[]; statuses?: DocStatus[] }, inc: { attributes: DocAttribute[]; statuses?: DocStatus[] }) => {
    for (const a of inc.attributes) {
      const found = cur.attributes.find((x) => sameName(x.name, a.name));
      if (!found) changes.push({ kind: 'attribute', action: 'add', name: a.name, owner, fields: [] });
      else {
        const fields = attributeChanges(found, settled(a));
        if (fields.length) changes.push({ kind: 'attribute', action: 'update', name: found.name, owner, fields });
        else unchanged++;
      }
    }
    for (const s of inc.statuses ?? []) {
      const found = (cur.statuses ?? []).find((x) => sameName(x.name, s.name));
      if (!found) changes.push({ kind: 'status', action: 'add', name: s.name, owner, fields: [] });
      else {
        const fields = statusChanges(found, s);
        if (fields.length) changes.push({ kind: 'status', action: 'update', name: found.name, owner, fields });
        else unchanged++;
      }
    }
  };

  if (incoming.root) {
    const fields = rootChanges(current.root, incoming.root);
    if (fields.length) changes.push({ kind: 'root', action: 'update', name: current.root.name, fields });
    else unchanged++;
    children(current.root.name, current.root, incoming.root);
  }
  for (const t of incoming.objectTypes) {
    const found = current.objectTypes.find((x) => sameName(x.name, t.name));
    if (!found) { changes.push({ kind: 'objectType', action: 'add', name: t.name, fields: [] }); continue; }
    const fields = objectTypeChanges(found, t);
    if (fields.length) changes.push({ kind: 'objectType', action: 'update', name: found.name, fields });
    else unchanged++;
    children(found.name, found, t);
  }
  for (const r of incoming.relationshipTypes) {
    const key = relationshipMatchKey(r, rootName);
    const found = current.relationshipTypes.find((x) => relationshipMatchKey(x) === key);
    const source = rootName(r.source);
    const target = rootName(r.target);
    if (!found) { changes.push({ kind: 'relationshipType', action: 'add', name: r.name, source, target, fields: [] }); continue; }
    const fields = relationshipTypeChanges(found, r);
    if (fields.length) changes.push({ kind: 'relationshipType', action: 'update', name: found.name, source: found.source, target: found.target, fields });
    else unchanged++;
    children(`${found.source} ${found.name} ${found.target}`, found, r);
  }
  for (const d of incoming.diagramTypes) {
    const found = current.diagramTypes.find((x) => sameName(x.name, d.name));
    if (!found) { changes.push({ kind: 'diagramType', action: 'add', name: d.name, fields: [] }); continue; }
    const fields = diagramTypeChanges(found, d);
    if (fields.length) changes.push({ kind: 'diagramType', action: 'update', name: found.name, fields });
    else unchanged++;
  }
  return { changes, unchanged };
}
