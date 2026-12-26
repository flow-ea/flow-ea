import {
  calculationResult, familyOf, objectTypeOf, rootExclusionsOf, storedAttributes,
  type AttributeDef, type CalculatedValue, type CalculationBreakdown, type CatalogueTypeFilter, type Metamodel,
} from '@flow-ea/shared';
import type { Tx } from '../db.js';
import { notFound } from '../errors.js';
import { getObject } from './model.js';
import { Sql, typeChoiceWhere } from './sql.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Calculated attributes' results (1.28, 2.20), worked out from the model when they are read. Archived objects
 * and relationships are hidden by row-level security, so they never count.
 */

/** Which objects each owner reaches, once each however many relationships join them. Reads as a subquery of (owner_id, item_id). */
function reached(sql: Sql, workspaceId: string, a: AttributeDef, owners?: { ids: string[] } | { itemOf: string }): string {
  const step = a.calculation!.path[0]!;
  const ws = sql.p(workspaceId);
  const type = sql.p(step.relationshipTypeId);
  const ids = owners && 'ids' in owners ? sql.p(owners.ids) : null;
  const way = (near: string, far: string) => `SELECT DISTINCT r.${near} AS owner_id, r.${far} AS item_id FROM app.relationships r
    WHERE r.workspace_id = ${ws} AND r.relationship_type_id = ${type}${ids ? ` AND r.${near} = ANY(${ids}::uuid[])` : ''}${owners && 'itemOf' in owners ? ` AND r.${far} = ${owners.itemOf}` : ''}`;
  // UNION rather than UNION ALL, so that an object joined both ways counts once too.
  return [
    ...(step.direction !== 'incoming' ? [way('source_id', 'target_id')] : []),
    ...(step.direction !== 'outgoing' ? [way('target_id', 'source_id')] : []),
  ].join(' UNION ');
}

/** The value a calculation uses from the object aliased i, or null where it has none, and which of the objects count: those with its statuses and its chosen values (1.32). */
function usedValue(sql: Sql, m: Metamodel, a: AttributeDef): { value: string; where: string } {
  const c = a.calculation!;
  const attribute = (id: string | null | undefined) => (id ? [m.root, ...m.objectTypes].flatMap((t) => t.attributes).find((x) => x.id === id) : undefined);
  // A type that has switched a root attribute off keeps its values stored, and they take no part (1.24).
  const unlessOff = (id: string) => {
    const off = m.objectTypes.filter((t) => rootExclusionsOf(m.objectTypes, t.id).has(id)).map((t) => t.id);
    return off.length ? ` AND i.object_type_id <> ALL(${sql.p(off)}::uuid[])` : '';
  };
  let where = c.statusIds.length ? ` AND i.status_id = ANY(${sql.p(c.statusIds)}::uuid[])` : '';
  const by = attribute(c.where?.attributeId);
  // The same test fits a single select, stored as text, and a multi select, stored as a list. No value matches nothing.
  if (c.where && by) where += ` AND i.attributes->(${sql.p(by.key)}::text) ?| ${sql.p(c.where.values)}::text[]${unlessOff(by.id)}`;
  const used = attribute(c.attributeId);
  if (!used) return { value: 'NULL::numeric', where };
  const key = sql.p(used.key);
  const kept = unlessOff(used.id);
  return {
    value: used.type === 'date'
      ? `CASE WHEN jsonb_typeof(i.attributes->(${key}::text)) = 'string'${kept} THEN i.attributes->>(${key}::text) END COLLATE "C"`
      : `CASE WHEN jsonb_typeof(i.attributes->(${key}::text)) = 'number'${kept} THEN (i.attributes->>(${key}::text))::numeric END`,
    where,
  };
}

const toValue = (v: unknown, type: 'number' | 'date') => (v === null || v === undefined ? null : type === 'date' ? String(v) : Number(v));

/** One calculated attribute's result for each of these objects, in one query. An object that reaches nothing has a result too. */
export async function calculate(tx: Tx, m: Metamodel, workspaceId: string, a: AttributeDef, objectIds: string[]): Promise<Map<string, CalculatedValue>> {
  const c = a.calculation!;
  const { type, unit } = calculationResult(m, c);
  const sql = new Sql();
  const from = reached(sql, workspaceId, a, { ids: objectIds });
  const { value, where } = usedValue(sql, m, a);
  // Sums are Postgres numerics, so that money adds up exactly. The aggregate is one of these five.
  const result = { count: 'count(*)', sum: 'sum(value)', average: 'avg(value)', lowest: 'min(value)', highest: 'max(value)' }[c.function];
  const { rows } = await tx.query(
    `SELECT owner_id, ${result} AS result, count(*)::int AS objects, count(value)::int AS valued
     FROM (SELECT x.owner_id, ${value} AS value FROM (${from}) x JOIN app.objects i ON i.id = x.item_id WHERE true${where}) v
     GROUP BY owner_id`,
    sql.params,
  );
  const found = new Map<string, any>(rows.map((r) => [r.owner_id as string, r]));
  return new Map(objectIds.map((id) => {
    const r = found.get(id);
    const nothing = c.function === 'count' || c.function === 'sum' ? 0 : null;
    return [id, {
      attributeId: a.id, key: a.key, name: a.name, function: c.function, type, unit,
      value: r ? toValue(r.result, type) : nothing, objects: r?.objects ?? 0,
      missing: r && c.function !== 'count' ? r.objects - r.valued : 0,
    }];
  }));
}

/** Every calculated attribute's result for one object (2.20). */
export async function calculatedValues(tx: Tx, m: Metamodel, workspaceId: string, objectId: string): Promise<CalculatedValue[]> {
  const o = await getObject(tx, workspaceId, objectId);
  const attributes = objectTypeOf(m, o.objectTypeId)?.attributes ?? [];
  if (storedAttributes(attributes).length === attributes.length) return [];
  const out: CalculatedValue[] = [];
  for (const a of attributes) if (a.calculation) out.push((await calculate(tx, m, workspaceId, a, [objectId])).get(objectId)!);
  return out;
}

const NAMED_SHARERS = 5;

/**
 * The objects a result was worked out from (2.20), those with no value first, each with the other objects of
 * the same calculation that count it too. The type filter (4.10) narrows this list and not the result.
 */
export async function calculationBreakdown(tx: Tx, m: Metamodel, workspaceId: string, objectId: string, attributeId: string, f: CatalogueTypeFilter & { limit: number; offset: number }): Promise<CalculationBreakdown> {
  const o = await getObject(tx, workspaceId, objectId);
  const a = objectTypeOf(m, o.objectTypeId)?.attributes.find((x) => x.id === attributeId && x.calculation);
  if (!a) throw notFound('Calculated attribute');
  const { type } = calculationResult(m, a.calculation!);
  const sql = new Sql();
  const from = reached(sql, workspaceId, a, { ids: [objectId] });
  const { value, where } = usedValue(sql, m, a);
  typeChoiceWhere(sql, 'i', m.objectTypes, f);
  const items = `FROM (${from}) x JOIN app.objects i ON i.id = x.item_id WHERE true${where}${sql.where.length ? ` AND ${sql.whereSql}` : ''}`;
  // It counts the values too only so that the query uses every parameter the page below shares with it.
  const { rows: [{ total }] } = await tx.query(`SELECT count(*)::int AS total, count(${value}) AS valued ${items}`, sql.params);
  const { rows } = await tx.query(
    `SELECT i.id, i.name, i.object_type_id, i.status_id, ${value} AS value ${items}
     ORDER BY ${a.calculation!.function === 'count' ? '' : `(${value}) IS NOT NULL, `}lower(i.name), i.id LIMIT ${sql.p(f.limit)} OFFSET ${sql.p(f.offset)}`,
    sql.params,
  );
  // Others with this calculation: objects of the type that defines it and its subtypes, unless they switched it off.
  const definedOn = a.inheritedFrom ?? o.objectTypeId;
  const owners = familyOf(m.objectTypes, definedOn).filter((id) => !rootExclusionsOf(m.objectTypes, id).has(a.id));
  const others = new Sql();
  const page = others.p(rows.map((r) => r.id));
  const { rows: shared } = await tx.query(
    `SELECT item.id AS item_id, s.id, s.name, s.total FROM unnest(${page}::uuid[]) AS item(id) CROSS JOIN LATERAL (
       SELECT w.id, w.name, count(*) OVER ()::int AS total FROM (${reached(others, workspaceId, a, { itemOf: 'item.id' })}) x JOIN app.objects w ON w.id = x.owner_id
       WHERE w.id <> ${others.p(objectId)} AND w.object_type_id = ANY(${others.p(owners)}::uuid[])
       ORDER BY lower(w.name), w.id LIMIT ${NAMED_SHARERS}) s`,
    others.params,
  );
  return {
    total,
    items: rows.map((r) => {
      const also = shared.filter((s) => s.item_id === r.id);
      return {
        id: r.id, name: r.name, objectTypeId: r.object_type_id, statusId: r.status_id, value: toValue(r.value, type),
        alsoCountedBy: also.map((s) => ({ id: s.id, name: s.name })), alsoCountedByTotal: also[0]?.total ?? 0,
      };
    }),
  };
}
