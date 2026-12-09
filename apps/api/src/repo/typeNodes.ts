import type { TypeNode } from '@flow-ea/shared';
import type { Tx } from '../db.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type TypeRow = Record<string, any>;

/**
 * Object types as inheritance sees them (1.23, 1.24): every type but the root, each naming the root and
 * the root's items it has switched off. The root is left out, because it is abstract and only ever an
 * ancestor. Every list of types the shared rules read is built here or by loadMetamodel.
 */
export function typeNodesFrom<R extends TypeRow>(rows: readonly R[], exclusions: readonly TypeRow[]): { rootId: string | null; nodes: (TypeNode & { row: R })[] } {
  const rootId = (rows.find((r) => r.is_root)?.id as string | undefined) ?? null;
  const excludes = new Map<string, string[]>();
  for (const e of exclusions) {
    const list = excludes.get(e.object_type_id) ?? [];
    list.push(e.attribute_id ?? e.relationship_type_id);
    excludes.set(e.object_type_id, list);
  }
  return {
    rootId,
    nodes: rows.filter((r) => !r.is_root).map((r) => ({
      id: r.id as string, parentTypeId: r.parent_type_id as string | null, rootTypeId: rootId, rootExcludes: excludes.get(r.id) ?? [], row: r,
    })),
  };
}

export async function loadTypeNodes(tx: Tx, columns = 'id, parent_type_id, is_root') {
  const { rows } = await tx.query(`SELECT ${columns}, is_root, parent_type_id FROM app.object_types`);
  const { rows: exclusions } = await tx.query('SELECT object_type_id, attribute_id, relationship_type_id FROM app.root_exclusions');
  return typeNodesFrom(rows, exclusions);
}

/** The organisation's root type id (1.23). Every organisation has one, made by migration 026 or when it is created. */
export async function rootTypeId(tx: Tx): Promise<string> {
  const { rows: [r] } = await tx.query('SELECT id FROM app.object_types WHERE is_root');
  return r.id;
}
