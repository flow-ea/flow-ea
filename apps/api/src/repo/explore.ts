import { familyAtEnd, familyOf, relationshipTypeReach, type AttributeFilter, type Metamodel, type ObjectFilter, type ObjectQuery, type RecentObjectExtras, type RecentObjectsQuery, type RelationshipFilter, type RelationshipQuery } from '@flow-ea/shared';
import type { Tx } from '../db.js';
import { invalid } from '../errors.js';
import { connectorModel, findLines } from './connectorLines.js';
import { addableToDiagram } from './diagrams.js';
import { assertWorkspace, getObject, toObject, toRelationship } from './model.js';
import { like, Sql, typeChoiceWhere } from './sql.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Turns what someone typed into a prefix search, keeping only what cannot break the query. */
export function prefixQuery(q: string): string | null {
  const words = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 8);
  return words.length ? words.map((w) => `${w}:*`).join(' & ') : null;
}

function attributeClause(sql: Sql, f: AttributeFilter, alias: string, type: string | undefined) {
  if (type === 'calculated') throw invalid(`${f.key} is calculated, so a list cannot be filtered by it yet`);
  const key = sql.p(f.key);
  const text = `${alias}.attributes->>(${key}::text)`;
  switch (f.op) {
    case 'set': sql.add(`${alias}.attributes ? (${key}::text)`); return;
    case 'not_set': sql.add(`NOT (${alias}.attributes ? (${key}::text))`); return;
    case 'contains': sql.add(`${text} ILIKE ${sql.p(like(String(f.value ?? '')))}`); return;
    case 'eq':
      if (type === 'multi_select') sql.add(`${alias}.attributes->(${key}::text) ? ${sql.p(String(f.value ?? ''))}`);
      else sql.add(`${text} = ${sql.p(String(f.value ?? ''))}`);
      return;
    case 'gt':
    case 'lt': {
      const op = f.op === 'gt' ? '>' : '<';
      if (type === 'number') {
        const n = Number(f.value);
        if (Number.isNaN(n)) throw invalid(`${f.key} is a number, so compare it with a number`);
        sql.add(`(${text})::numeric ${op} ${sql.p(n)}::numeric`);
      } else sql.add(`${text} ${op} ${sql.p(String(f.value ?? ''))}`);
    }
  }
}

function objectWhere(m: Metamodel, workspaceId: string, f: ObjectFilter, sql: Sql) {
  sql.add(`o.workspace_id = ${sql.p(workspaceId)}`);
  if (f.objectTypeId) sql.add(`o.object_type_id = ANY(${sql.p(familyOf(m.objectTypes, f.objectTypeId))}::uuid[])`);
  if (f.q) {
    const prefix = prefixQuery(f.q);
    const name = `o.name ILIKE ${sql.p(like(f.q))}`;
    sql.add(prefix ? `(${name} OR o.search @@ to_tsquery('simple'::regconfig, ${sql.p(prefix)}))` : name);
  }
  if (f.statusIds?.length) sql.add(`o.status_id = ANY(${sql.p(f.statusIds)}::uuid[])`);
  if (f.domainId === 'none') sql.add('o.domain_id IS NULL');
  else if (f.domainId) sql.add(`o.domain_id = ${sql.p(f.domainId)}`);
  if (f.parentId === 'root') sql.add('o.parent_id IS NULL');
  else if (f.parentId) sql.add(`o.parent_id = ${sql.p(f.parentId)}`);
  if (f.diagramId) sql.add(`EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = ${sql.p(f.diagramId)} AND e.object_id = o.id)`);
  for (const a of f.attributes ?? []) {
    const def = m.objectTypes.flatMap((t) => t.attributes).find((d) => d.key === a.key);
    attributeClause(sql, a, 'o', def?.type);
  }
  if (f.related) {
    const r = f.related;
    const parts: string[] = [];
    const out = r.direction !== 'incoming';
    const inc = r.direction !== 'outgoing';
    const type = r.relationshipTypeId ? ` AND r.relationship_type_id = ${sql.p(r.relationshipTypeId)}` : '';
    const other = (column: string) => (r.objectId ? ` AND r.${column} = ${sql.p(r.objectId)}` : '');
    if (out) parts.push(`EXISTS (SELECT 1 FROM app.relationships r WHERE r.source_id = o.id${type}${other('target_id')})`);
    if (inc) parts.push(`EXISTS (SELECT 1 FROM app.relationships r WHERE r.target_id = o.id${type}${other('source_id')})`);
    sql.add(`${r.none ? 'NOT ' : ''}(${parts.join(' OR ')})`);
  }
  typeChoiceWhere(sql, 'o', m.objectTypes, f);
}

/** A catalogue page (4.1, 4.2): the matching objects, how many match in all, and how many children each has. */
export async function queryObjects(tx: Tx, m: Metamodel, workspaceId: string, f: ObjectQuery) {
  await assertWorkspace(tx, workspaceId);
  const sql = new Sql();
  objectWhere(m, workspaceId, f, sql);
  if (f.addableToDiagramId) {
    const { typeIds, subjectId } = await addableToDiagram(tx, workspaceId, f.addableToDiagramId);
    const ofType = `o.object_type_id = ANY(${sql.p(typeIds)}::uuid[])`;
    sql.add(subjectId ? `(${ofType} OR o.id = ${sql.p(subjectId)})` : ofType);
    sql.add(`NOT EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = ${sql.p(f.addableToDiagramId)} AND e.object_id = o.id)`);
    // A connector object already drawn as a line is on the diagram too (3.26).
    sql.add(`NOT EXISTS (SELECT 1 FROM app.diagram_connectors dc JOIN app.relationships r ON r.id = dc.relationship_id
      WHERE dc.diagram_id = ${sql.p(f.addableToDiagramId)} AND (r.source_id = o.id OR r.target_id = o.id))`);
  }
  const { rows: [{ total }] } = await tx.query(`SELECT count(*)::int AS total FROM app.objects o WHERE ${sql.whereSql}`, sql.params);
  const dir = f.dir === 'desc' ? 'DESC' : 'ASC';
  let order = 'lower(o.name)';
  if (f.sort === 'updated') order = 'o.updated_at';
  else if (f.sort === 'type') order = '(SELECT lower(name) FROM app.object_types t WHERE t.id = o.object_type_id)';
  else if (f.sort === 'status') order = '(SELECT lower(name) FROM app.statuses s WHERE s.id = o.status_id)';
  else if (f.sort === 'domain') order = '(SELECT lower(name) FROM app.domains x WHERE x.id = o.domain_id)';
  else if (f.sort.startsWith('attr:')) {
    const key = f.sort.slice(5);
    const def = m.objectTypes.flatMap((t) => t.attributes).find((d) => d.key === key);
    if (!def) throw invalid(`There is no attribute ${key} to sort by`);
    if (def.type === 'calculated') throw invalid(`${def.name} is calculated, so a list cannot be sorted by it yet`);
    // Read as a number only if every value of it is one, so that a stray value cannot break the query.
    order = def.type === 'number'
      ? `(CASE WHEN jsonb_typeof(o.attributes->(${sql.p(key)}::text)) = 'number' THEN (o.attributes->>(${sql.p(key)}::text))::numeric END)`
      : `lower(o.attributes->>(${sql.p(key)}::text))`;
  } else if (f.sort !== 'name') throw invalid('That sort is not available');
  const marks = f.availableOnDiagramId ? await availabilityColumns(tx, workspaceId, f.availableOnDiagramId, sql) : '';
  const { rows } = await tx.query(
    `SELECT o.*, (SELECT count(*)::int FROM app.objects c WHERE c.parent_id = o.id) AS child_count${marks}
     FROM app.objects o WHERE ${sql.whereSql}
     ORDER BY ${order} ${dir} NULLS LAST, o.id LIMIT ${sql.p(f.limit)} OFFSET ${sql.p(f.offset)}`,
    sql.params,
  );
  return {
    total,
    items: rows.map((r) => ({
      ...toObject(r), childCount: r.child_count as number,
      ...(marks ? { unavailable: unavailableOf(r) } : {}),
    })),
  };
}

/** Columns saying whether a diagram can take each object: not if it is already there, as a card or a line, or its type is not one the diagram allows now (3.4). */
async function availabilityColumns(tx: Tx, workspaceId: string, diagramId: string, sql: Sql): Promise<string> {
  const { typeIds, subjectId } = await addableToDiagram(tx, workspaceId, diagramId);
  const diagram = sql.p(diagramId);
  return `,
       (EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = ${diagram} AND e.object_id = o.id)
        OR EXISTS (SELECT 1 FROM app.diagram_connectors dc JOIN app.relationships r ON r.id = dc.relationship_id
          WHERE dc.diagram_id = ${diagram} AND (r.source_id = o.id OR r.target_id = o.id))) AS on_diagram,
       (o.object_type_id = ANY(${sql.p(typeIds)}::uuid[]) OR o.id IS NOT DISTINCT FROM ${sql.p(subjectId)}::uuid) AS allowed`;
}

const unavailableOf = (r: { on_diagram: boolean; allowed: boolean }) => (r.on_diagram ? 'on_diagram' : r.allowed ? null : 'not_allowed');

/**
 * Objects by when they last changed, newest first, with who made that change (3.4). `mine` keeps those whose
 * last change was this person's. Each says whether the diagram can take it: not if it is already there,
 * drawn as a line or a card, or if its type is not one the diagram allows now.
 */
export async function recentObjects(tx: Tx, workspaceId: string, userId: string, f: RecentObjectsQuery): Promise<{ total: number; items: (ReturnType<typeof toObject> & RecentObjectExtras)[] }> {
  await assertWorkspace(tx, workspaceId);
  const { typeIds, subjectId } = await addableToDiagram(tx, workspaceId, f.diagramId);
  const sql = new Sql();
  // The last change to each object, read through the change log's index on the object.
  const last = 'LEFT JOIN LATERAL (SELECT c.actor_user_id FROM app.change_log c WHERE c.entity_id = o.id ORDER BY c.id DESC LIMIT 1) last ON true';
  const where = `WHERE o.workspace_id = ${sql.p(workspaceId)}${f.mine ? ` AND last.actor_user_id = ${sql.p(userId)}` : ''}`;
  const { rows: [{ total }] } = await tx.query(`SELECT count(*)::int AS total FROM app.objects o ${last} ${where}`, sql.params);
  const marks = await availabilityColumns(tx, workspaceId, f.diagramId, sql);
  const { rows } = await tx.query(
    `SELECT o.*, u.id AS actor_id, u.display_name${marks}
     FROM app.objects o ${last} LEFT JOIN app.users u ON u.id = last.actor_user_id ${where}
     ORDER BY o.updated_at DESC, o.id LIMIT ${sql.p(f.limit)} OFFSET ${sql.p(f.offset)}`,
    sql.params,
  );
  return {
    total,
    items: rows.map((r) => ({
      ...toObject(r),
      changedBy: r.actor_id ? { id: r.actor_id, name: r.display_name } : null,
      unavailable: unavailableOf(r),
    })),
  };
}

/**
 * Filters relationships, and reports whether the filter had to look at the objects at each end.
 * A relationship type fixes what its ends can be, so a filter on the type of an end usually needs
 * only the relationship types. That avoids joining every relationship to its objects.
 */
function relationshipWhere(m: Metamodel, workspaceId: string, f: RelationshipFilter, sql: Sql): boolean {
  let needsEnds = false;
  sql.add(`r.workspace_id = ${sql.p(workspaceId)}`);
  if (f.relationshipTypeId) sql.add(`r.relationship_type_id = ${sql.p(f.relationshipTypeId)}`);
  if (f.relationshipTypeIds) sql.add(`r.relationship_type_id = ANY(${sql.p(f.relationshipTypeIds)}::uuid[])`);
  if (f.objectId) { const id = sql.p(f.objectId); sql.add(`(r.source_id = ${id} OR r.target_id = ${id})`); }
  if (f.objectTypeIds) {
    const ticked = new Set(f.objectTypeIds);
    const match = f.endMatch ?? 'either';
    const reaching = (reach: 'some' | 'all') => m.relationshipTypes.filter((r) => relationshipTypeReach(m.objectTypes, r, ticked, match) === reach).map((r) => r.id);
    const whole = reaching('all');
    const partial = reaching('some');
    sql.add(`r.relationship_type_id = ANY(${sql.p([...whole, ...partial])}::uuid[])`);
    // As below: only a relationship type the ticked types cover in part has to read its objects.
    if (partial.length) {
      needsEnds = true;
      const ids = sql.p(f.objectTypeIds);
      sql.add(`(r.relationship_type_id = ANY(${sql.p(whole)}::uuid[]) OR (s.object_type_id = ANY(${ids}::uuid[]) ${match === 'both' ? 'AND' : 'OR'} g.object_type_id = ANY(${ids}::uuid[])))`);
    }
  }
  const endType = (typeId: string, end: 'sourceTypeId' | 'targetTypeId', alias: string) => {
    const family = familyOf(m.objectTypes, typeId);
    const candidates = m.relationshipTypes.filter((r) => familyAtEnd(m.objectTypes, r[end], r.id).some((t) => family.includes(t)));
    sql.add(`r.relationship_type_id = ANY(${sql.p(candidates.map((r) => r.id))}::uuid[])`);
    // Only a filter narrower than the relationship type's own end has to read the objects.
    if (!candidates.every((r) => family.includes(r[end]))) {
      needsEnds = true;
      sql.add(`${alias}.object_type_id = ANY(${sql.p(family)}::uuid[])`);
    }
  };
  if (f.sourceTypeId) endType(f.sourceTypeId, 'sourceTypeId', 's');
  if (f.targetTypeId) endType(f.targetTypeId, 'targetTypeId', 'g');
  if (f.sourceStatusIds?.length) { needsEnds = true; sql.add(`s.status_id = ANY(${sql.p(f.sourceStatusIds)}::uuid[])`); }
  if (f.targetStatusIds?.length) { needsEnds = true; sql.add(`g.status_id = ANY(${sql.p(f.targetStatusIds)}::uuid[])`); }
  if (f.endStatusIds?.length) { needsEnds = true; const ids = sql.p(f.endStatusIds); sql.add(`(s.status_id = ANY(${ids}::uuid[]) OR g.status_id = ANY(${ids}::uuid[]))`); }
  if (f.q) {
    // Finds the objects first, because testing both names on every joined relationship is far slower.
    const matching = `(SELECT o.id FROM app.objects o WHERE o.workspace_id = ${sql.p(workspaceId)} AND o.name ILIKE ${sql.p(like(f.q))})`;
    sql.add(`(r.source_id IN ${matching} OR r.target_id IN ${matching})`);
  }
  for (const a of f.attributes ?? []) {
    const def = m.relationshipTypes.flatMap((t) => t.attributes).find((d) => d.key === a.key);
    attributeClause(sql, a, 'r', def?.type);
  }
  return needsEnds;
}

/** The relationship list (4.3), with each end's name so that the list reads on its own. */
export async function queryRelationships(tx: Tx, m: Metamodel, workspaceId: string, f: RelationshipQuery) {
  await assertWorkspace(tx, workspaceId);
  const sql = new Sql();
  const needsEnds = relationshipWhere(m, workspaceId, f, sql);
  const ends = 'JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id';
  const { rows: [{ total }] } = await tx.query(`SELECT count(*)::int AS total FROM app.relationships r ${needsEnds ? ends : ''} WHERE ${sql.whereSql}`, sql.params);
  const dir = f.dir === 'desc' ? 'DESC' : 'ASC';
  const order = { created: 'r.created_at', type: 'r.relationship_type_id', source: 'lower(s.name)', target: 'lower(g.name)' }[f.sort];
  const page = `ORDER BY ${order} ${dir}, r.id LIMIT ${sql.p(f.limit)} OFFSET ${sql.p(f.offset)}`;
  const columns = 'r.*, s.name AS source_name, g.name AS target_name, s.object_type_id AS source_type, g.object_type_id AS target_type';
  // Where the order does not depend on the ends, the page is chosen first, and only its rows read their objects.
  const { rows } = await tx.query(
    needsEnds || f.sort === 'source' || f.sort === 'target'
      ? `SELECT ${columns} FROM app.relationships r ${ends} WHERE ${sql.whereSql} ${page}`
      : `SELECT ${columns} FROM (SELECT r.* FROM app.relationships r WHERE ${sql.whereSql} ${page}) r ${ends} ORDER BY ${order} ${dir}, r.id`,
    sql.params,
  );
  return {
    total,
    items: rows.map((r) => ({ ...toRelationship(r), sourceName: r.source_name, targetName: r.target_name, sourceTypeId: r.source_type, targetTypeId: r.target_type })),
  };
}

// ---- One object's connections

/**
 * The derived relationships through connector objects that touch these objects (2.18). Each counts as one
 * hop between the objects at its two ends, has the connector type's id as its relationship type, and
 * names the connector object it goes through, so it can be traced.
 */
async function derivedLinks(tx: Tx, workspaceId: string, endIds: string[]) {
  const cm = await connectorModel(tx);
  return (await findLines(tx, cm, workspaceId, { endIds })).map((l) => ({
    // Prefixed, because the consumer's own relationship is listed under its own id too.
    id: `derived:${l.id}`, relationshipTypeId: l.ownerTypeId, sourceId: l.sourceId, targetId: l.targetId, viaObjectId: l.objectId,
  }));
}

async function namesOf(tx: Tx, ids: string[]) {
  const { rows } = await tx.query('SELECT id, name, object_type_id FROM app.objects WHERE id = ANY($1::uuid[])', [[...new Set(ids)]]);
  return new Map(rows.map((r) => [r.id as string, { id: r.id as string, name: r.name as string, objectTypeId: r.object_type_id as string }]));
}

/** Incoming and outgoing relationships grouped by type, with counts and the objects at the other end (4.5). */
export async function dependencies(tx: Tx, workspaceId: string, id: string, perGroup = 200) {
  await getObject(tx, workspaceId, id);
  const { rows } = await tx.query(
    `WITH both_ends AS (
       SELECT r.id, r.relationship_type_id, r.attributes, r.version, 'outgoing' AS direction, r.target_id AS other_id FROM app.relationships r WHERE r.source_id = $1
       UNION ALL
       SELECT r.id, r.relationship_type_id, r.attributes, r.version, 'incoming', r.source_id FROM app.relationships r WHERE r.target_id = $1
     ), ranked AS (
       SELECT b.*, row_number() OVER (PARTITION BY relationship_type_id, direction ORDER BY other_id) AS rn,
         count(*) OVER (PARTITION BY relationship_type_id, direction) AS group_total
       FROM both_ends b
     )
     SELECT x.*, o.name AS other_name, o.object_type_id AS other_type FROM ranked x JOIN app.objects o ON o.id = x.other_id
     WHERE x.rn <= $2 ORDER BY x.relationship_type_id, x.direction, lower(o.name)`,
    [id, perGroup],
  );
  const groups = new Map<string, { relationshipTypeId: string; direction: string; count: number; items: unknown[] }>();
  for (const r of rows) {
    const key = `${r.relationship_type_id}|${r.direction}`;
    if (!groups.has(key)) groups.set(key, { relationshipTypeId: r.relationship_type_id, direction: r.direction, count: Number(r.group_total), items: [] });
    groups.get(key)!.items.push({ relationshipId: r.id, attributes: r.attributes, version: r.version, object: { id: r.other_id, name: r.other_name, objectTypeId: r.other_type } });
  }
  const derived = await derivedLinks(tx, workspaceId, [id]);
  const names = await namesOf(tx, derived.flatMap((l) => [l.sourceId, l.targetId, l.viaObjectId]));
  for (const l of derived) {
    const direction = l.sourceId === id ? 'outgoing' : 'incoming';
    const key = `${l.relationshipTypeId}|${direction}`;
    if (!groups.has(key)) groups.set(key, { relationshipTypeId: l.relationshipTypeId, direction, count: 0, derived: true, items: [] } as never);
    const g = groups.get(key)!;
    g.count++;
    const other = names.get(direction === 'outgoing' ? l.targetId : l.sourceId);
    if (other && g.items.length < perGroup) g.items.push({ relationshipId: l.id, attributes: {}, version: 0, object: other, via: names.get(l.viaObjectId) ?? null });
  }
  return [...groups.values()];
}

/**
 * Everything reachable from an object (4.4). It walks one hop at a time and stops at a fixed size,
 * so a dense model cannot make the query explode.
 */
export async function reach(tx: Tx, workspaceId: string, id: string, f: { relationshipTypeIds?: string[] | undefined; hops: number; direction: 'outgoing' | 'incoming' | 'both' }, limit = 5000) {
  const root = await getObject(tx, workspaceId, id);
  const seen = new Map<string, { hops: number; via: string; from: string }>();
  let frontier = [id];
  let truncated = false;
  const types = f.relationshipTypeIds?.length ? f.relationshipTypeIds : null;
  for (let hop = 1; hop <= f.hops && frontier.length && !truncated; hop++) {
    const rows: any[] = [];
    if (f.direction !== 'incoming') {
      rows.push(...(await tx.query(
        `SELECT id, source_id AS from_id, target_id AS to_id FROM app.relationships WHERE source_id = ANY($1::uuid[]) AND ($2::uuid[] IS NULL OR relationship_type_id = ANY($2::uuid[])) LIMIT 200000`,
        [frontier, types],
      )).rows);
    }
    if (f.direction !== 'outgoing') {
      rows.push(...(await tx.query(
        `SELECT id, target_id AS from_id, source_id AS to_id FROM app.relationships WHERE target_id = ANY($1::uuid[]) AND ($2::uuid[] IS NULL OR relationship_type_id = ANY($2::uuid[])) LIMIT 200000`,
        [frontier, types],
      )).rows);
    }
    // Through connector objects, as one hop (2.18), unless the chosen relationship types leave them out.
    for (const l of await derivedLinks(tx, workspaceId, frontier)) {
      if (types && !types.includes(l.relationshipTypeId)) continue;
      const inFrontier = new Set(frontier);
      if (f.direction !== 'incoming' && inFrontier.has(l.sourceId)) rows.push({ id: l.id, from_id: l.sourceId, to_id: l.targetId });
      if (f.direction !== 'outgoing' && inFrontier.has(l.targetId)) rows.push({ id: l.id, from_id: l.targetId, to_id: l.sourceId });
    }
    const next: string[] = [];
    for (const r of rows) {
      if (r.to_id === id || seen.has(r.to_id)) continue;
      if (seen.size >= limit) { truncated = true; break; }
      seen.set(r.to_id, { hops: hop, via: r.id, from: r.from_id });
      next.push(r.to_id);
    }
    frontier = next;
  }
  const { rows: objects } = await tx.query('SELECT id, name, object_type_id, status_id FROM app.objects WHERE id = ANY($1::uuid[])', [[...seen.keys()]]);
  const groups = new Map<string, { objectTypeId: string; count: number; items: unknown[] }>();
  for (const o of objects.sort((a, b) => seen.get(a.id)!.hops - seen.get(b.id)!.hops || a.name.localeCompare(b.name))) {
    if (!groups.has(o.object_type_id)) groups.set(o.object_type_id, { objectTypeId: o.object_type_id, count: 0, items: [] });
    const g = groups.get(o.object_type_id)!;
    g.count++;
    g.items.push({ id: o.id, name: o.name, statusId: o.status_id, ...seen.get(o.id)! });
  }
  return { object: { id: root.id, name: root.name }, total: seen.size, truncated, groups: [...groups.values()] };
}

/** One step of the explorer (4.6): an object's neighbours, capped so a hub stays readable. */
export async function neighbours(tx: Tx, workspaceId: string, id: string, limit = 50) {
  const object = await getObject(tx, workspaceId, id);
  const { rows } = await tx.query(
    `SELECT r.* FROM app.relationships r WHERE r.source_id = $1 OR r.target_id = $1 ORDER BY r.relationship_type_id, r.id LIMIT $2`,
    [id, limit],
  );
  const { rows: [{ total }] } = await tx.query('SELECT count(*)::int AS total FROM app.relationships WHERE source_id = $1 OR target_id = $1', [id]);
  const derived = (await derivedLinks(tx, workspaceId, [id])).slice(0, limit)
    .map((l) => ({ ...l, attributes: {}, version: 0, derived: true as const }));
  const others = [...rows.map((r) => (r.source_id === id ? r.target_id : r.source_id)), ...derived.map((l) => (l.sourceId === id ? l.targetId : l.sourceId))];
  const { rows: objects } = await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[])', [others]);
  return { object, objects: objects.map(toObject), relationships: [...rows.map(toRelationship), ...derived], total: total + derived.length };
}

/**
 * Relationships of an object's descendants to things outside it, aggregated by type and other end
 * (2.6). Computed on demand, marked as derived, and each keeps the originals it came from.
 */
export async function rollUp(tx: Tx, workspaceId: string, id: string) {
  await getObject(tx, workspaceId, id);
  const { rows } = await tx.query(
    `WITH RECURSIVE tree AS (
       SELECT o.id, o.name, 0 AS depth FROM app.objects o WHERE o.parent_id = $1
       UNION ALL SELECT o.id, o.name, t.depth + 1 FROM app.objects o JOIN tree t ON o.parent_id = t.id WHERE t.depth < 20
     ), edges AS (
       SELECT r.id, r.relationship_type_id, 'outgoing' AS direction, t.id AS child_id, t.name AS child_name, r.target_id AS other_id
       FROM tree t JOIN app.relationships r ON r.source_id = t.id
       UNION ALL
       SELECT r.id, r.relationship_type_id, 'incoming', t.id, t.name, r.source_id
       FROM tree t JOIN app.relationships r ON r.target_id = t.id
     ), outside AS (
       SELECT * FROM edges e WHERE e.other_id <> $1 AND NOT EXISTS (SELECT 1 FROM tree t WHERE t.id = e.other_id)
     )
     SELECT x.relationship_type_id, x.direction, x.other_id, o.name AS other_name, o.object_type_id AS other_type, count(*)::int AS count,
       (json_agg(json_build_object('relationshipId', x.id, 'childId', x.child_id, 'childName', x.child_name) ORDER BY x.child_name))::jsonb AS originals
     FROM outside x JOIN app.objects o ON o.id = x.other_id
     GROUP BY x.relationship_type_id, x.direction, x.other_id, o.name, o.object_type_id
     ORDER BY count(*) DESC, lower(o.name) LIMIT 500`,
    [id],
  );
  const out = rows.map((r) => ({
    derived: true as const, relationshipTypeId: r.relationship_type_id as string, direction: r.direction as string, count: r.count as number,
    other: { id: r.other_id as string, name: r.other_name as string, objectTypeId: r.other_type as string }, originals: r.originals as { relationshipId: string; childId: string; childName: string }[],
  }));
  // Connections through connector objects roll up too (2.18).
  const { rows: tree } = await tx.query(
    `WITH RECURSIVE tree AS (
       SELECT o.id, 0 AS depth FROM app.objects o WHERE o.parent_id = $1
       UNION ALL SELECT o.id, t.depth + 1 FROM app.objects o JOIN tree t ON o.parent_id = t.id WHERE t.depth < 20
     ) SELECT id FROM tree`,
    [id],
  );
  const inside = new Set(tree.map((t) => t.id as string));
  if (inside.size) {
    const links = (await derivedLinks(tx, workspaceId, [...inside])).filter((l) => inside.has(l.sourceId) !== inside.has(l.targetId)
      && (inside.has(l.sourceId) ? l.targetId : l.sourceId) !== id);
    const names = await namesOf(tx, links.flatMap((l) => [l.sourceId, l.targetId]));
    const grouped = new Map<string, (typeof out)[number]>();
    for (const l of links) {
      const outgoing = inside.has(l.sourceId);
      const child = names.get(outgoing ? l.sourceId : l.targetId);
      const other = names.get(outgoing ? l.targetId : l.sourceId);
      if (!child || !other) continue;
      const key = `${l.relationshipTypeId}|${outgoing}|${other.id}`;
      if (!grouped.has(key)) grouped.set(key, { derived: true, relationshipTypeId: l.relationshipTypeId, direction: outgoing ? 'outgoing' : 'incoming', count: 0, other, originals: [] });
      const g = grouped.get(key)!;
      g.count++;
      g.originals.push({ relationshipId: l.id, childId: child.id, childName: child.name });
    }
    out.push(...grouped.values());
    out.sort((a, b) => b.count - a.count || a.other.name.localeCompare(b.other.name));
  }
  return out.slice(0, 500);
}

/** The path from the top of the hierarchy down to an object, for breadcrumbs (2.5). */
export async function ancestors(tx: Tx, workspaceId: string, id: string) {
  const { rows } = await tx.query(
    `WITH RECURSIVE up AS (
       SELECT id, name, parent_id, 0 AS depth FROM app.objects WHERE id = (SELECT parent_id FROM app.objects WHERE id = $1 AND workspace_id = $2)
       UNION ALL SELECT o.id, o.name, o.parent_id, up.depth + 1 FROM app.objects o JOIN up ON o.id = up.parent_id WHERE up.depth < 50
     ) SELECT id, name FROM up ORDER BY depth DESC`,
    [id, workspaceId],
  );
  return rows;
}

// ---- Search (4.8)

/** Finds things across the workspace, each with where it opens. Scenarios and decisions join when they exist. */
export async function search(tx: Tx, m: Metamodel, workspaceId: string, q: string) {
  await assertWorkspace(tx, workspaceId);
  const prefix = prefixQuery(q);
  const text = like(q);
  const objects = prefix ? (await tx.query(
    `SELECT id, name, object_type_id FROM app.objects
     WHERE workspace_id = $1 AND search @@ to_tsquery('simple'::regconfig, $2)
     ORDER BY lower(name) = lower($3) DESC, lower(name) LIKE lower($4) DESC, lower(name) LIMIT 8`,
    [workspaceId, prefix, q, `${q.replace(/[\\%_]/g, '\\$&')}%`],
  )).rows : [];
  const ids = objects.map((o) => o.id);
  const relationships = ids.length ? (await tx.query(
    `SELECT r.id, r.relationship_type_id, r.source_id, r.target_id, s.name AS source_name, g.name AS target_name
     FROM app.relationships r JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id
     WHERE r.id IN (SELECT id FROM app.relationships WHERE source_id = ANY($1::uuid[]) LIMIT 5)
        OR r.id IN (SELECT id FROM app.relationships WHERE target_id = ANY($1::uuid[]) LIMIT 5)
     LIMIT 8`,
    [ids],
  )).rows : [];
  const { rows: diagrams } = await tx.query(
    `SELECT id, name FROM app.diagrams WHERE workspace_id = $1 AND (name ILIKE $2 OR description ILIKE $2) ORDER BY lower(name) LIMIT 8`,
    [workspaceId, text],
  );
  const needle = q.toLowerCase();
  const typeName = new Map([...m.objectTypes, m.root].map((t) => [t.id, t.name]));
  const relName = new Map(m.relationshipTypes.map((t) => [t.id, t.name]));
  const hit = (s: string) => s.toLowerCase().includes(needle);
  const metamodel = [
    ...[m.root, ...m.objectTypes].filter((t) => hit(t.name) || hit(t.pluralName)).map((t) => ({ id: t.id, kind: 'Object type', name: t.name })),
    ...m.relationshipTypes.filter((t) => hit(t.name) || hit(t.inverseName)).map((t) => ({ id: t.id, kind: 'Relationship type', name: `${typeName.get(t.sourceTypeId)} ${t.name} ${typeName.get(t.targetTypeId)}` })),
    ...m.diagramTypes.filter((t) => hit(t.name)).map((t) => ({ id: t.id, kind: 'Diagram type', name: t.name })),
    ...[m.root, ...m.objectTypes].flatMap((t) => t.attributes.filter((a) => !a.inheritedFrom && hit(a.name)).map((a) => ({ id: a.id, kind: 'Attribute', name: `${t.name}: ${a.name}` }))),
  ].slice(0, 8);
  return {
    objects: objects.map((o) => ({ id: o.id, name: o.name, typeName: typeName.get(o.object_type_id) ?? '' })),
    relationships: relationships.map((r) => ({ id: r.id, sourceId: r.source_id, name: `${r.source_name} ${relName.get(r.relationship_type_id) ?? ''} ${r.target_name}` })),
    diagrams,
    metamodel,
  };
}

// ---- Overview (8.7)

export async function overview(tx: Tx, workspaceId: string, domainId?: string) {
  await assertWorkspace(tx, workspaceId);
  const inDomain = 'AND ($2::uuid IS NULL OR d.domain_id = $2)';
  const diagrams = async (where: string, order: string, limit: number) => (await tx.query(
    `SELECT d.id, d.name, d.pinned, d.view_count, d.edit_count, d.updated_at, t.name AS type_name
     FROM app.diagrams d JOIN app.diagram_types t ON t.id = d.diagram_type_id
     WHERE d.workspace_id = $1 ${inDomain} ${where} ORDER BY ${order} LIMIT ${limit}`,
    [workspaceId, domainId ?? null],
  )).rows.map((d) => ({ id: d.id, name: d.name, pinned: d.pinned, views: d.view_count, edits: d.edit_count, updatedAt: d.updated_at, typeName: d.type_name }));
  const objects = async (order: string) => (await tx.query(
    `SELECT o.id, o.name, o.object_type_id, o.version, o.updated_at FROM app.objects o
     WHERE o.workspace_id = $1 AND ($2::uuid IS NULL OR o.domain_id = $2) ORDER BY ${order} LIMIT 5`,
    [workspaceId, domainId ?? null],
  )).rows.map((o) => ({ id: o.id, name: o.name, objectTypeId: o.object_type_id, edits: o.version - 1, updatedAt: o.updated_at }));
  const { rows: byType } = await tx.query(
    `SELECT object_type_id, count(*)::int AS count FROM app.objects WHERE workspace_id = $1 AND ($2::uuid IS NULL OR domain_id = $2) GROUP BY object_type_id`,
    [workspaceId, domainId ?? null],
  );
  const { rows: [counts] } = await tx.query(
    `SELECT (SELECT count(*)::int FROM app.relationships WHERE workspace_id = $1) AS relationships,
            (SELECT count(*)::int FROM app.diagrams d WHERE d.workspace_id = $1 ${inDomain}) AS diagrams`,
    [workspaceId, domainId ?? null],
  );
  // Health grows with conformance rules in phase 5b. For now, the one gap that needs no rules: objects connected to nothing.
  const { rows: [{ count: unconnected }] } = await tx.query(
    `SELECT count(*)::int AS count FROM app.objects o
     WHERE o.workspace_id = $1 AND ($2::uuid IS NULL OR o.domain_id = $2)
       AND NOT EXISTS (SELECT 1 FROM app.relationships r WHERE r.source_id = o.id)
       AND NOT EXISTS (SELECT 1 FROM app.relationships r WHERE r.target_id = o.id)`,
    [workspaceId, domainId ?? null],
  );
  return {
    counts: { objects: byType.reduce((n, t) => n + t.count, 0), relationships: counts.relationships, diagrams: counts.diagrams },
    byType: byType.map((t) => ({ objectTypeId: t.object_type_id, count: t.count })),
    pinned: await diagrams('AND d.pinned', 'lower(d.name)', 10),
    recent: await diagrams('', 'd.updated_at DESC', 8),
    mostViewed: await diagrams('AND d.view_count > 0', 'd.view_count DESC', 5),
    mostEdited: await diagrams('AND d.edit_count > 0', 'd.edit_count DESC', 5),
    recentObjects: await objects('o.updated_at DESC'),
    mostEditedObjects: (await objects('o.version DESC, o.updated_at DESC')).filter((o) => o.edits > 0),
    health: { unconnected },
  };
}

