import { lineageOf, type Metamodel, type ObjectType } from '@flow-ea/shared';

/**
 * What importing a file would do to each item, found by comparing the metamodel with the one the
 * preview returns (1.16). Items keep their ids when a file merges into them, so an id that is not there
 * before is new, and one whose settings differ is changed, with the settings that change.
 */
export interface PreviewMarks {
  added: ReadonlySet<string>;
  changed: ReadonlyMap<string, string[]>;
}

export type Mark = 'new' | 'changed' | null;

const TYPE_FIELDS = ['name', 'pluralName', 'description', 'icon', 'colour', 'shape', 'parentTypeId', 'hotkey', 'connector', 'carriesChange', 'rootExcludes'] as const;
const ATTRIBUTE_FIELDS = ['name', 'type', 'required', 'unique', 'defaultValue', 'options', 'targetObjectTypeId', 'unit', 'calculation'] as const;
const STATUS_FIELDS = ['name', 'colour'] as const;
const RELATIONSHIP_FIELDS = ['name', 'inverseName', 'description', 'sourceTypeId', 'targetTypeId', 'direction', 'cardinality', 'lineStyle', 'containment', 'dataModel', 'bundle'] as const;
const DIAGRAM_FIELDS = ['name', 'description', 'renderer', 'defaultLayout', 'showLegend', 'objectTypeIds'] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(normalise(a)) === JSON.stringify(normalise(b));
// Lists of ids are sets, so their order does not count as a change.
const normalise = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...v].sort() : v ?? null);

export function previewMarks(before: Metamodel, after: Metamodel): PreviewMarks {
  const added = new Set<string>();
  const changed = new Map<string, string[]>();
  const compare = <T extends { id: string }>(was: ReadonlyMap<string, T>, items: readonly T[], fields: readonly (keyof T & string)[]) => {
    for (const item of items) {
      const old = was.get(item.id);
      if (!old) { added.add(item.id); continue; }
      const differ = fields.filter((f) => !same(old[f], item[f]));
      if (differ.length) changed.set(item.id, differ);
    }
  };
  const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((x) => [x.id, x]));
  const own = <T extends { inheritedFrom?: string | null }>(items: readonly T[]) => items.filter((x) => !x.inheritedFrom);
  const types = (m: Metamodel) => [m.root, ...m.objectTypes];

  compare(byId(types(before)), types(after), TYPE_FIELDS);
  compare(byId(types(before).flatMap((t) => own(t.attributes))), types(after).flatMap((t) => own(t.attributes)), ATTRIBUTE_FIELDS);
  compare(byId(types(before).flatMap((t) => own(t.statuses))), types(after).flatMap((t) => own(t.statuses)), STATUS_FIELDS);
  compare(byId(before.relationshipTypes), after.relationshipTypes, RELATIONSHIP_FIELDS);
  compare(byId(before.relationshipTypes.flatMap((r) => r.attributes)), after.relationshipTypes.flatMap((r) => r.attributes), ATTRIBUTE_FIELDS);
  compare(byId(before.diagramTypes), after.diagramTypes, DIAGRAM_FIELDS);
  return { added, changed };
}

export const markOf = (marks: PreviewMarks, id: string): Mark => (marks.added.has(id) ? 'new' : marks.changed.has(id) ? 'changed' : null);

/** Whether the import adds or changes the type itself, or anything it defines: its own attributes and statuses, and relationship types at its end. */
export function typeTouched(m: Metamodel, marks: PreviewMarks, t: ObjectType): boolean {
  if (markOf(marks, t.id)) return true;
  if ([...t.attributes, ...t.statuses].some((x) => !x.inheritedFrom && markOf(marks, x.id))) return true;
  return m.relationshipTypes.some((r) => (r.sourceTypeId === t.id || r.targetTypeId === t.id)
    && (markOf(marks, r.id) || r.attributes.some((a) => markOf(marks, a.id))));
}

/** The types to list when showing only what changes: those touched, and the parents that lead to them. */
export function touchedTypes(m: Metamodel, marks: PreviewMarks): ObjectType[] {
  const keep = new Set<string>();
  for (const t of m.objectTypes) if (typeTouched(m, marks, t)) lineageOf(m.objectTypes, t.id).forEach((id) => keep.add(id));
  return m.objectTypes.filter((t) => keep.has(t.id));
}

/**
 * How many object, relationship and diagram types are new, and how many other items the import adds
 * or changes, such as an attribute on a type already there, for the preview's summary.
 */
export function previewCounts(after: Metamodel, marks: PreviewMarks) {
  const count = (ids: readonly string[]) => ids.filter((id) => marks.added.has(id)).length;
  const types = [after.root, ...after.objectTypes];
  const addedWithin = [
    ...types.filter((t) => !marks.added.has(t.id)).flatMap((t) => [...t.attributes, ...t.statuses].filter((x) => !x.inheritedFrom)),
    ...after.relationshipTypes.filter((r) => !marks.added.has(r.id)).flatMap((r) => r.attributes),
  ].filter((x) => marks.added.has(x.id)).length;
  return {
    objectTypes: count(after.objectTypes.map((t) => t.id)),
    relationshipTypes: count(after.relationshipTypes.map((r) => r.id)),
    diagramTypes: count(after.diagramTypes.map((d) => d.id)),
    other: marks.changed.size + addedWithin,
  };
}
