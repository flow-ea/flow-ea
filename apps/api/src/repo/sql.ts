import { familyOf, type CatalogueTypeFilter, type TypeNode } from '@flow-ea/shared';

/** Builds a WHERE clause and its parameters together, so that every value is passed as a parameter. */
export class Sql {
  readonly params: unknown[] = [];
  readonly where: string[] = [];
  p(v: unknown): string { this.params.push(v); return `$${this.params.length}`; }
  add(clause: string) { this.where.push(clause); }
  get whereSql() { return this.where.join(' AND '); }
}

/** Escapes what someone typed for ILIKE, matching it anywhere. */
export const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * The catalogue's tree (4.1, 4.2) applied to the objects aliased `o`: only the types ticked, and a
 * type with relationships ticked narrowed to its objects that have one. Objects of other types are
 * not affected by a relationship, and nor is a missing object, such as a diagram with no subject.
 */
export function typeChoiceWhere(sql: Sql, o: string, types: readonly TypeNode[], f: CatalogueTypeFilter) {
  if (f.objectTypeIds) sql.add(`${o}.object_type_id = ANY(${sql.p(f.objectTypeIds)}::uuid[])`);
  for (const t of f.typeRelationships ?? []) {
    const relationshipTypes = sql.p(t.relationshipTypeIds);
    const has = (end: string) => `EXISTS (SELECT 1 FROM app.relationships r WHERE r.${end} = ${o}.id AND r.relationship_type_id = ANY(${relationshipTypes}::uuid[]))`;
    sql.add(`(${o}.id IS NULL OR ${o}.object_type_id <> ALL(${sql.p(familyOf(types, t.objectTypeId))}::uuid[]) OR ${has('source_id')} OR ${has('target_id')})`);
  }
}
