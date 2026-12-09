import { familyOf, type CatalogueTypeFilter } from '@flow-ea/shared';
import type { Tx } from '../db.js';
import { typeNodes } from './model.js';

/**
 * SQL for the catalogue's tree of types and relationships (4.1, 4.2), which every list of objects or
 * relationships is filtered by (4.10). Each function appends its values to params and returns
 * clauses that start with AND, so they can follow any WHERE.
 */

/** Objects (alias o): exactly the types ticked, and a type and its subtypes narrowed to the objects with one of the relationships ticked beneath it. */
export async function objectTypeClauses(tx: Tx, f: CatalogueTypeFilter, params: unknown[], o = 'o'): Promise<string> {
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  let sql = '';
  if (f.objectTypeIds) sql += ` AND ${o}.object_type_id = ANY(${p(f.objectTypeIds)}::uuid[])`;
  if (f.typeRelationships?.length) {
    const types = await typeNodes(tx);
    for (const t of f.typeRelationships) {
      const ids = p(t.relationshipTypeIds);
      const has = (end: string) => `EXISTS (SELECT 1 FROM app.relationships x WHERE x.${end} = ${o}.id AND x.relationship_type_id = ANY(${ids}::uuid[]))`;
      sql += ` AND (${o}.object_type_id <> ALL(${p(familyOf(types, t.objectTypeId))}::uuid[]) OR ${has('source_id')} OR ${has('target_id')})`;
    }
  }
  return sql;
}

/**
 * Relationships (alias r), as the relationship list shows them (4.3): those with an end of a ticked
 * type. Where relationship types are ticked beneath that end's type, only relationships of those types.
 */
export async function relationshipTypeClauses(tx: Tx, f: CatalogueTypeFilter, params: unknown[], r = 'r'): Promise<string> {
  if (!f.objectTypeIds && !f.typeRelationships?.length) return '';
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const types = f.typeRelationships?.length ? await typeNodes(tx) : [];
  const endPasses = (end: string) => {
    let test = f.objectTypeIds ? `tf_end.object_type_id = ANY(${p(f.objectTypeIds)}::uuid[])` : 'true';
    for (const t of f.typeRelationships ?? []) {
      test += ` AND (tf_end.object_type_id <> ALL(${p(familyOf(types, t.objectTypeId))}::uuid[]) OR ${r}.relationship_type_id = ANY(${p(t.relationshipTypeIds)}::uuid[]))`;
    }
    return `EXISTS (SELECT 1 FROM app.objects tf_end WHERE tf_end.id = ${r}.${end} AND ${test})`;
  };
  return ` AND (${endPasses('source_id')} OR ${endPasses('target_id')})`;
}
