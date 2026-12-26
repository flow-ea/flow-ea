import {
  carriesChange, connectorOf, type ConnectorEnd,
  canContain, containmentOptions, endFits, familyOf, lineageOf, objectLink, rootExclusionsOf, rootOf, storedCalculation, uniqueKey, validateAttributes, type AttributeDef, type Cardinality, type FieldError, type HierarchyChild, type ObjectLink,
} from '@flow-ea/shared';
import { recordChange, recordChanges, type EntityKind } from '../changes.js';
import type { Ctx } from '../context.js';
import { withArchived, type Tx } from '../db.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import { connectorModel } from './connectorLines.js';
import { loadTypeNodes } from './typeNodes.js';
import { closeFindingsForChange } from './reviews.js';

/**
 * Every read and write of objects and relationships goes through this file. Promotion to Live
 * (phase 7a) matches editing items to their Live copies and refuses other writes to Live, so this
 * is the one layer that will need to change.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const toAttribute = (r: any): AttributeDef => ({
  id: r.id, key: r.key, name: r.name, type: r.type, required: r.required, unique: r.is_unique,
  defaultValue: r.default_value, options: r.options, targetObjectTypeId: r.target_object_type_id, unit: r.unit, calculation: storedCalculation(r.calculation), position: r.position,
});
export const toObject = (r: any) => ({
  id: r.id, workspaceId: r.workspace_id, objectTypeId: r.object_type_id, statusId: r.status_id, name: r.name,
  parentId: r.parent_id ?? null, domainId: r.domain_id ?? null, links: r.links ?? [],
  attributes: r.attributes, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});
export const toRelationship = (r: any) => ({
  id: r.id, workspaceId: r.workspace_id, relationshipTypeId: r.relationship_type_id, sourceId: r.source_id,
  targetId: r.target_id, label: r.label ?? null, attributes: r.attributes, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});

export async function assertWorkspace(tx: Tx, workspaceId: string) {
  const { rows } = await tx.query('SELECT id FROM app.workspaces WHERE id = $1', [workspaceId]);
  if (!rows[0]) throw notFound('Workspace');
}

export async function typeNodes(tx: Tx) {
  const { nodes } = await loadTypeNodes(tx, 'id, carries_change');
  return nodes.map(({ row, ...n }) => ({ ...n, carriesChange: row.carries_change as boolean }));
}

/** The organisation's Live workspace and the workspace where its changes are made (8.8), if marked. */
export async function liveWorkspaces(tx: Tx): Promise<{ liveWorkspaceId: string | null; editingWorkspaceId: string | null }> {
  const { rows: [o] } = await tx.query('SELECT live_workspace_id, editing_workspace_id FROM app.organisations WHERE id = app.current_org()');
  return { liveWorkspaceId: o?.live_workspace_id ?? null, editingWorkspaceId: o?.editing_workspace_id ?? null };
}

/** Initiatives are made only in the editing workspace, and reach Live only by promotion (1.22, 9.1). */
async function checkInitiativeWorkspace(tx: Tx, workspaceId: string, objectTypeId: string) {
  if (!carriesChange(await typeNodes(tx), objectTypeId)) return;
  const { editingWorkspaceId } = await liveWorkspaces(tx);
  if (workspaceId === editingWorkspaceId) return;
  const { rows: [t] } = await tx.query('SELECT name FROM app.object_types WHERE id = $1', [objectTypeId]);
  throw invalid(`${t.name} objects are initiatives, which can only be created in the editing workspace`, [{ field: 'objectTypeId', message: 'Create initiatives in the editing workspace' }]);
}

/** A subtype carries its ancestors' attributes as well as its own (1.6), and every type the root's, less those it switched off (1.23, 1.24). */
export async function attributesOf(tx: Tx, column: 'object_type_id' | 'relationship_type_id', typeId: string): Promise<AttributeDef[]> {
  if (column === 'relationship_type_id') {
    const { rows } = await tx.query('SELECT * FROM app.attributes WHERE relationship_type_id = $1 ORDER BY position', [typeId]);
    return rows.map(toAttribute);
  }
  const nodes = await typeNodes(tx);
  const off = rootExclusionsOf(nodes, typeId);
  const { rows } = await tx.query('SELECT * FROM app.attributes WHERE object_type_id = ANY($1::uuid[]) ORDER BY position', [lineageOf(nodes, typeId)]);
  return rows.filter((r) => !off.has(r.id)).map(toAttribute);
}

/**
 * The keys of the root's attributes this type has switched off (1.24). Their values stay stored but
 * take no part: a write ignores them in what it is given and keeps what was there, so switching the
 * attribute back on brings them back.
 */
async function hiddenKeys(tx: Tx, typeId: string): Promise<string[]> {
  const off = rootExclusionsOf(await typeNodes(tx), typeId);
  if (off.size === 0) return [];
  const { rows } = await tx.query('SELECT key FROM app.attributes WHERE id = ANY($1::uuid[])', [[...off]]);
  return rows.map((r) => r.key as string);
}
const withoutKeys = (keys: string[], values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([k]) => !keys.includes(k)));
const onlyKeys = (keys: string[], values: Record<string, unknown>) => Object.fromEntries(Object.entries(values ?? {}).filter(([k]) => keys.includes(k)));

/** Checks the attribute rules that need the database, and the shape rules shared with the forms. */
async function checkAttributes(tx: Tx, workspaceId: string, defs: AttributeDef[], input: Record<string, unknown>, nameError?: FieldError) {
  const { values, errors } = validateAttributes(defs, input);
  if (nameError) errors.unshift(nameError);
  for (const def of defs) {
    const v = values[def.key];
    if (v === undefined) continue;
    if (def.type === 'reference') {
      const { rows } = await tx.query('SELECT 1 FROM app.objects WHERE id = $1 AND workspace_id = $2 AND object_type_id = ANY($3::uuid[])', [v, workspaceId, familyOf(await typeNodes(tx), def.targetObjectTypeId!)]);
      if (!rows[0]) errors.push({ field: def.key, message: `${def.name} must refer to an existing object of the right type` });
    }
    if (def.type === 'user') {
      const { rows } = await tx.query('SELECT 1 FROM app.org_members WHERE user_id = $1 AND org_id = app.current_org()', [v]);
      if (!rows[0]) errors.push({ field: def.key, message: `${def.name} must be a member of this organisation` });
    }
  }
  if (errors.length) throw invalid(errors[0]!.message, errors);
  return values;
}

/** Claims each unique value for this item. A value held by another item blocks the save and names the field. */
async function syncUniqueValues(tx: Tx, ctx: Ctx, workspaceId: string, entityId: string, defs: AttributeDef[], values: Record<string, unknown>) {
  const uniqueDefs = defs.filter((d) => d.unique);
  if (uniqueDefs.length === 0) return;
  // Only these attributes' claims: a switched-off attribute keeps its claim, so switching it back on cannot make duplicates (1.24).
  await tx.query('DELETE FROM app.unique_values WHERE entity_id = $1 AND attribute_id = ANY($2::uuid[])', [entityId, uniqueDefs.map((d) => d.id)]);
  const errors: FieldError[] = [];
  for (const def of uniqueDefs) {
    const v = values[def.key];
    if (v === undefined) continue;
    const res = await tx.query(
      `INSERT INTO app.unique_values (org_id, workspace_id, attribute_id, value, entity_id)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [ctx.orgId, workspaceId, def.id, uniqueKey(v), entityId],
    );
    if (res.rowCount === 0) errors.push({ field: def.key, message: `${def.name} must be unique, and another item already has this value` });
  }
  if (errors.length) throw conflict(errors[0]!.message, errors);
}

/** An update replaces the whole attribute set, so an omitted attribute is cleared and does not take its default. */
const replacingAll = (defs: AttributeDef[], input: Record<string, unknown>) => ({
  ...Object.fromEntries(defs.map((d) => [d.key, null])),
  ...input,
});

// ---- Objects

async function statusesOf(tx: Tx, objectTypeId: string) {
  const lineage = lineageOf(await typeNodes(tx), objectTypeId);
  const { rows } = await tx.query('SELECT id, name, object_type_id FROM app.statuses WHERE object_type_id = ANY($1::uuid[]) ORDER BY position', [lineage]);
  const owner = lineage.find((t) => rows.some((r) => r.object_type_id === t));
  return rows.filter((r) => r.object_type_id === owner);
}

async function resolveStatus(tx: Tx, objectTypeId: string, statusId: string | null | undefined): Promise<string | null> {
  const rows = await statusesOf(tx, objectTypeId);
  if (statusId === undefined || statusId === null) return rows[0]?.id ?? null;
  if (!rows.some((r) => r.id === statusId)) {
    throw invalid('That status does not belong to this object type', [{ field: 'statusId', message: 'Choose a status defined for this object type' }]);
  }
  return statusId;
}

async function containmentModel(tx: Tx) {
  const { rows } = await tx.query('SELECT id, source_type_id, target_type_id, containment FROM app.relationship_types');
  return {
    objectTypes: await typeNodes(tx),
    relationshipTypes: rows.map((r) => ({ id: r.id as string, sourceTypeId: r.source_type_id as string, targetTypeId: r.target_type_id as string, containment: r.containment as boolean })),
  };
}

/**
 * Nesting says something about the model, so it also creates the relationship it stands for, unless
 * that already exists (2.5). If several types fit, the person nesting says which, and one already
 * between the two answers that. If it cannot be created, for instance because of its cardinality,
 * nothing is saved and the reason is given. A copy cannot ask, so `unasked` nests it with none.
 */
async function ensureContainmentRelationship(tx: Tx, ctx: Ctx, workspaceId: string, child: { id: string; objectTypeId: string; name: string }, parentId: string, answer?: string | null, unasked = false) {
  const { rows: [parent] } = await tx.query('SELECT name, object_type_id FROM app.objects WHERE id = $1', [parentId]);
  const options = containmentOptions(await containmentModel(tx), parent.object_type_id, child.objectTypeId);
  const ends = (o: (typeof options)[number]) => (o.parentIsSource ? [parentId, child.id] : [child.id, parentId]) as [string, string];
  const exists = async (o: (typeof options)[number]) => {
    const { rows } = await tx.query('SELECT 1 FROM app.relationships WHERE relationship_type_id = $1 AND source_id = $2 AND target_id = $3', [o.relationshipTypeId, ...ends(o)]);
    return !!rows[0];
  };
  const chosen = options.find((o) => o.relationshipTypeId === answer);
  if (answer && !chosen) {
    throw invalid('That relationship type cannot connect these two objects', [{ field: 'containmentRelationshipTypeId', message: 'Choose one of the relationship types offered' }]);
  }
  const choice = chosen ?? (options.length === 1 ? options[0]! : null);
  if (!choice) {
    if (unasked) return null;
    for (const o of options) if (await exists(o)) return null;
    throw invalid(`Choose which relationship putting ${child.name} inside ${parent.name} means`, [{ field: 'containmentRelationshipTypeId', message: 'Choose one of the relationship types offered' }]);
  }
  if (await exists(choice)) return null;
  const [sourceId, targetId] = ends(choice);
  try {
    return await createRelationship(tx, ctx, workspaceId, { relationshipTypeId: choice.relationshipTypeId, sourceId, targetId, attributes: {} });
  } catch (e) {
    if (e instanceof AppError) throw new AppError(e.status, e.code, `${child.name} cannot go inside ${parent.name}, because the relationship between them cannot be created. ${e.message}`);
    throw e;
  }
}

/**
 * Archives the containment relationships joining a child to a parent (2.5), so that taking an object
 * out of its parent leaves the model saying so. Each is archived as its own deletion, so each can be
 * restored. Returns how many there were.
 */
async function archiveContainment(tx: Tx, ctx: Ctx, workspaceId: string, childId: string, parentId: string): Promise<number> {
  const { rows } = await tx.query(
    `SELECT r.id FROM app.relationships r JOIN app.relationship_types t ON t.id = r.relationship_type_id AND t.containment
     WHERE r.workspace_id = $3 AND ((r.source_id = $1 AND r.target_id = $2) OR (r.source_id = $2 AND r.target_id = $1)) ORDER BY r.id`,
    [childId, parentId, workspaceId],
  );
  for (const r of rows) await deleteRelationship(tx, ctx, workspaceId, r.id);
  return rows.length;
}

/**
 * Takes a child out of a parent (2.5, 3.35): clears its parent if that names the parent, and archives
 * the containment relationships between them. On a subject diagram a child is made by the relationship
 * alone, so this applies even when the parent field names something else.
 */
export async function takeOutOfParent(tx: Tx, ctx: Ctx, workspaceId: string, childId: string, parentId: string) {
  const { rows: [b] } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [childId, workspaceId]);
  if (!b) throw notFound('Object');
  await getObject(tx, workspaceId, parentId);
  let o = toObject(b);
  if (b.parent_id === parentId) {
    const { rows: [after] } = await tx.query('UPDATE app.objects SET parent_id = NULL, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *', [childId]);
    o = toObject(after);
    await recordChange(tx, ctx, { kind: 'object', id: childId, workspaceId, action: 'updated', before: toObject(b), after: o });
  }
  const archived = await archiveContainment(tx, ctx, workspaceId, childId, parentId);
  return { object: o, archivedRelationships: archived };
}

/** Checks a placement inside a parent against what the metamodel allows, and that it makes no loop (2.5, 1.7). */
async function checkParent(tx: Tx, workspaceId: string, typeId: string, parentId: string | null, selfId?: string) {
  if (!parentId) return;
  const parentError = (message: string) => invalid(message, [{ field: 'parentId', message }]);
  const { rows: [parent] } = await tx.query('SELECT id, name, object_type_id FROM app.objects WHERE id = $1 AND workspace_id = $2', [parentId, workspaceId]);
  if (!parent) throw parentError('That parent does not exist in this workspace');
  if (!canContain(await containmentModel(tx), parent.object_type_id, typeId)) {
    const { rows: [names] } = await tx.query(
      'SELECT (SELECT name FROM app.object_types WHERE id = $1) AS parent, (SELECT name FROM app.object_types WHERE id = $2) AS child',
      [parent.object_type_id, typeId],
    );
    throw parentError(`The metamodel does not let ${names.parent} contain ${names.child}`);
  }
  if (selfId) {
    const { rows } = await tx.query(
      `WITH RECURSIVE up AS (
         SELECT id, parent_id, 0 AS depth FROM app.objects WHERE id = $1
         UNION ALL SELECT o.id, o.parent_id, up.depth + 1 FROM app.objects o JOIN up ON o.id = up.parent_id WHERE up.depth < 100
       ) SELECT 1 FROM up WHERE id = $2 LIMIT 1`,
      [parentId, selfId],
    );
    if (rows[0]) throw parentError('An object cannot sit inside itself or one of its own children');
  }
}

async function checkDomain(tx: Tx, workspaceId: string, domainId: string | null | undefined) {
  if (!domainId) return;
  const { rows } = await tx.query('SELECT 1 FROM app.domains WHERE id = $1 AND workspace_id = $2', [domainId, workspaceId]);
  if (!rows[0]) throw invalid('That domain does not exist in this workspace', [{ field: 'domainId', message: 'Choose a domain from this workspace' }]);
}

/**
 * Relates an object just made on a diagram to the diagram's subject (3.21). In the same transaction,
 * so that if the relationship cannot exist the object is not made either, as with nesting (2.5).
 */
async function relateNewObject(tx: Tx, ctx: Ctx, workspaceId: string, o: { id: string; objectTypeId: string; name: string }, to: { objectId: string; relationshipTypeId: string }) {
  const { rows: [other] } = await tx.query('SELECT name, object_type_id FROM app.objects WHERE id = $1 AND workspace_id = $2', [to.objectId, workspaceId]);
  if (!other) throw invalid('That object does not exist in this workspace');
  const { rows: [type] } = await tx.query('SELECT source_type_id FROM app.relationship_types WHERE id = $1', [to.relationshipTypeId]);
  if (!type) throw invalid('That relationship type does not exist');
  const otherIsSource = endFits(await typeNodes(tx), other.object_type_id, type.source_type_id, to.relationshipTypeId);
  const [sourceId, targetId] = otherIsSource ? [to.objectId, o.id] : [o.id, to.objectId];
  // Nesting it in the same object may already have made this relationship.
  const { rows: found } = await tx.query('SELECT 1 FROM app.relationships WHERE relationship_type_id = $1 AND source_id = $2 AND target_id = $3', [to.relationshipTypeId, sourceId, targetId]);
  if (found[0]) return;
  try {
    await createRelationship(tx, ctx, workspaceId, { relationshipTypeId: to.relationshipTypeId, sourceId, targetId, attributes: {} });
  } catch (e) {
    if (e instanceof AppError) throw new AppError(e.status, e.code, `${o.name} cannot be related to ${other.name}, so it was not created. ${e.message}`);
    throw e;
  }
}

export async function createObject(tx: Tx, ctx: Ctx, workspaceId: string, i: {
  objectTypeId: string; name: string; statusId?: string | null | undefined; attributes: Record<string, unknown>;
  parentId?: string | null | undefined; domainId?: string | null | undefined; links?: ObjectLink[] | undefined; containmentRelationshipTypeId?: string | null | undefined; containmentUnasked?: boolean | undefined;
  relateTo?: { objectId: string; relationshipTypeId: string } | undefined;
}) {
  await assertWorkspace(tx, workspaceId);
  const { rows: [type] } = await tx.query('SELECT id, name, is_root FROM app.object_types WHERE id = $1 FOR SHARE', [i.objectTypeId]);
  if (!type) throw invalid('That object type does not exist', [{ field: 'objectTypeId', message: 'Choose an object type' }]);
  if (type.is_root) throw invalid(`${type.name} is the root type, which every type inherits from, so no object can have it as its type`, [{ field: 'objectTypeId', message: 'Choose an object type' }]);
  await checkInitiativeWorkspace(tx, workspaceId, i.objectTypeId);
  const defs = await attributesOf(tx, 'object_type_id', i.objectTypeId);
  const values = await checkAttributes(tx, workspaceId, defs, withoutKeys(await hiddenKeys(tx, i.objectTypeId), i.attributes));
  const statusId = await resolveStatus(tx, i.objectTypeId, i.statusId);
  await checkParent(tx, workspaceId, i.objectTypeId, i.parentId ?? null);
  await checkDomain(tx, workspaceId, i.domainId);
  const { rows } = await tx.query(
    `INSERT INTO app.objects (org_id, workspace_id, object_type_id, status_id, name, attributes, parent_id, domain_id, links)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [ctx.orgId, workspaceId, i.objectTypeId, statusId, i.name, JSON.stringify(values), i.parentId ?? null, i.domainId ?? null, JSON.stringify(i.links ?? [])],
  );
  const o = toObject(rows[0]);
  await syncUniqueValues(tx, ctx, workspaceId, o.id, defs, values);
  await recordChange(tx, ctx, { kind: 'object', id: o.id, workspaceId, action: 'created', after: o });
  const related = i.parentId ? await ensureContainmentRelationship(tx, ctx, workspaceId, o, i.parentId, i.containmentRelationshipTypeId, i.containmentUnasked) : null;
  if (i.relateTo) await relateNewObject(tx, ctx, workspaceId, o, i.relateTo);
  return related ? { ...o, createdRelationship: related } : o;
}

/**
 * Creates a connector object with its provider and its consumer in one step (3.24), so a line drawn
 * between two cards makes all three or nothing.
 */
export async function createConnector(tx: Tx, ctx: Ctx, workspaceId: string, i: {
  objectTypeId: string; name: string; statusId?: string | null | undefined; attributes: Record<string, unknown>; domainId?: string | null | undefined;
  providerId: string; consumerId: string;
}) {
  const c = connectorOf(await connectorModel(tx), i.objectTypeId);
  if (!c) throw invalid('That object type is not drawn as a connector', [{ field: 'objectTypeId', message: 'Choose a connector type' }]);
  if (i.providerId === i.consumerId) throw invalid('A connector needs two different objects');
  const object = await createObject(tx, ctx, workspaceId, { objectTypeId: i.objectTypeId, name: i.name, statusId: i.statusId, attributes: i.attributes, domainId: i.domainId });
  const relate = (end: ConnectorEnd, otherId: string) => createRelationship(tx, ctx, workspaceId, {
    relationshipTypeId: end.relationshipTypeId, sourceId: end.connectorIsSource ? object.id : otherId, targetId: end.connectorIsSource ? otherId : object.id, attributes: {},
  });
  const provider = await relate(c.provider, i.providerId);
  const consumer = await relate(c.consumer, i.consumerId);
  return { object, relationships: [provider, consumer], line: { id: consumer.id, objectId: object.id, sourceId: i.providerId, targetId: i.consumerId } };
}

export async function getObject(tx: Tx, workspaceId: string, id: string) {
  const { rows } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
  if (!rows[0]) throw notFound('Object');
  return toObject(rows[0]);
}

export async function listObjects(tx: Tx, workspaceId: string, f: { objectTypeId?: string; q?: string; includeAttributes?: boolean; limit: number; offset: number }) {
  await assertWorkspace(tx, workspaceId);
  const { rows } = await tx.query(
    `SELECT * FROM app.objects
     WHERE workspace_id = $1 AND ($2::uuid IS NULL OR object_type_id = $2)
       AND ($3::text IS NULL OR name ILIKE '%' || replace(replace(replace($3, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'
         OR ($6::boolean AND attributes::text ILIKE '%' || replace(replace(replace($3, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'))
     ORDER BY lower(name), id LIMIT $4 OFFSET $5`,
    [workspaceId, f.objectTypeId ?? null, f.q || null, f.limit, f.offset, f.includeAttributes ?? false],
  );
  return rows.map(toObject);
}

export async function updateObject(tx: Tx, ctx: Ctx, workspaceId: string, id: string, i: {
  version: number; name?: string | undefined; statusId?: string | null | undefined; attributes?: Record<string, unknown> | undefined;
  parentId?: string | null | undefined; domainId?: string | null | undefined; links?: ObjectLink[] | undefined; containmentRelationshipTypeId?: string | null | undefined;
}) {
  const { rows: [b] } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!b) throw notFound('Object');
  if (b.version !== i.version) throw conflict('Someone else changed this object. Reload it and try again');
  await tx.query('SELECT id FROM app.object_types WHERE id = $1 FOR SHARE', [b.object_type_id]);
  const defs = await attributesOf(tx, 'object_type_id', b.object_type_id);
  const hidden = await hiddenKeys(tx, b.object_type_id);
  const values = i.attributes
    ? { ...await checkAttributes(tx, workspaceId, defs, replacingAll(defs, withoutKeys(hidden, i.attributes))), ...onlyKeys(hidden, b.attributes) }
    : b.attributes;
  const statusId = i.statusId === undefined ? b.status_id : await resolveStatus(tx, b.object_type_id, i.statusId);
  // A parent it already has stays valid, even if the metamodel would no longer allow that nesting today.
  if (i.parentId !== undefined && i.parentId !== b.parent_id) await checkParent(tx, workspaceId, b.object_type_id, i.parentId, id);
  await checkDomain(tx, workspaceId, i.domainId);
  const { rows } = await tx.query(
    `UPDATE app.objects SET name = $2, status_id = $3, attributes = $4, parent_id = $5, domain_id = $6, links = $7,
       version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, i.name ?? b.name, statusId, JSON.stringify(values),
      i.parentId === undefined ? b.parent_id : i.parentId, i.domainId === undefined ? b.domain_id : i.domainId,
      JSON.stringify(i.links ?? b.links)],
  );
  const o = toObject(rows[0]);
  if (i.attributes) await syncUniqueValues(tx, ctx, workspaceId, id, defs, values);
  await recordChange(tx, ctx, { kind: 'object', id, workspaceId, action: 'updated', before: toObject(b), after: o });
  // Findings about what changed no longer describe the object (14.21).
  await closeFindingsForChange(tx, ctx, id, { statusId: b.status_id, attributes: b.attributes }, { statusId: o.statusId, attributes: o.attributes });
  // Taken out of its parent, it is no longer that parent's child in the model either (2.5).
  if (i.parentId !== undefined && b.parent_id && i.parentId !== b.parent_id) await archiveContainment(tx, ctx, workspaceId, id, b.parent_id);
  const related = i.parentId && i.parentId !== b.parent_id ? await ensureContainmentRelationship(tx, ctx, workspaceId, o, i.parentId, i.containmentRelationshipTypeId) : null;
  return related ? { ...o, createdRelationship: related } : o;
}

// ---- Relationships

/** The relationships of one type below these parents, by parent and child name, so that a hierarchy is drawn in a stable order (3.30). */
export async function hierarchyChildren(tx: Tx, workspaceId: string, relationshipTypeId: string, parentIsSource: boolean, parentIds: string[]): Promise<HierarchyChild[]> {
  // Both column names are fixed here, chosen by the boolean.
  const [parent, child] = parentIsSource ? ['source_id', 'target_id'] : ['target_id', 'source_id'];
  const { rows } = await tx.query(
    `SELECT r.id, r.${parent} AS parent_id, r.${child} AS child_id, c.object_type_id AS child_type_id
     FROM app.relationships r JOIN app.objects p ON p.id = r.${parent} JOIN app.objects c ON c.id = r.${child}
     WHERE r.workspace_id = $1 AND r.relationship_type_id = $2 AND r.${parent} = ANY($3::uuid[])
     ORDER BY lower(p.name), p.id, lower(c.name), c.id, r.id`,
    [workspaceId, relationshipTypeId, parentIds],
  );
  return rows.map((r) => ({ relationshipId: r.id, parentId: r.parent_id, childId: r.child_id, childTypeId: r.child_type_id }));
}

const pretty = (c: Cardinality) => c.replaceAll('_', ' ');

/** Relationship types allowed between two objects, with the ends each would use (2.3). */
export async function relationshipOptions(tx: Tx, workspaceId: string, sourceId: string, targetId: string) {
  const a = await getObject(tx, workspaceId, sourceId);
  const b = await getObject(tx, workspaceId, targetId);
  const nodes = await typeNodes(tx);
  const aKinds = lineageOf(nodes, a.objectTypeId);
  const bKinds = lineageOf(nodes, b.objectTypeId);
  const { rows } = await tx.query(
    `SELECT * FROM app.relationship_types
     WHERE (source_type_id = ANY($1::uuid[]) AND target_type_id = ANY($2::uuid[])) OR (source_type_id = ANY($2::uuid[]) AND target_type_id = ANY($1::uuid[]))
     ORDER BY lower(name)`,
    [aKinds, bKinds],
  );
  // A type that switched off a base relationship type cannot stand at its root end (1.24).
  const fits = (r: any, aType: string, bType: string) => endFits(nodes, aType, r.source_type_id, r.id) && endFits(nodes, bType, r.target_type_id, r.id);
  return rows.flatMap((r) => (fits(r, a.objectTypeId, b.objectTypeId)
    ? [{ relationshipTypeId: r.id, label: r.name, sourceId, targetId }]
    : fits(r, b.objectTypeId, a.objectTypeId) ? [{ relationshipTypeId: r.id, label: r.inverse_name, sourceId: targetId, targetId: sourceId }] : []));
}

export async function createRelationship(tx: Tx, ctx: Ctx, workspaceId: string, i: {
  relationshipTypeId: string; sourceId: string; targetId: string; attributes: Record<string, unknown>; label?: string | null;
}) {
  await assertWorkspace(tx, workspaceId);
  const { rows: [type] } = await tx.query('SELECT * FROM app.relationship_types WHERE id = $1 FOR SHARE', [i.relationshipTypeId]);
  if (!type) throw invalid('That relationship type does not exist', [{ field: 'relationshipTypeId', message: 'Choose a relationship type' }]);
  if (i.sourceId === i.targetId) throw invalid('An object cannot be related to itself');

  // Locked in a fixed order so that two saves cannot deadlock or both pass the cardinality check.
  const { rows: ends } = await tx.query(
    `SELECT o.id, o.name, o.object_type_id, t.name AS type_name FROM app.objects o
     JOIN app.object_types t ON t.id = o.object_type_id
     WHERE o.id = ANY($1::uuid[]) AND o.workspace_id = $2 ORDER BY o.id FOR UPDATE OF o`,
    [[i.sourceId, i.targetId], workspaceId],
  );
  const source = ends.find((e) => e.id === i.sourceId);
  const target = ends.find((e) => e.id === i.targetId);
  if (!source || !target) throw invalid('Both objects must exist in this workspace');

  const nodes = await typeNodes(tx);
  if (!endFits(nodes, source.object_type_id, type.source_type_id, type.id) || !endFits(nodes, target.object_type_id, type.target_type_id, type.id)) {
    const { rows: names } = await tx.query(
      'SELECT (SELECT name FROM app.object_types WHERE id = $1) AS s, (SELECT name FROM app.object_types WHERE id = $2) AS t',
      [type.source_type_id, type.target_type_id],
    );
    throw invalid(`"${type.name}" goes from ${names[0].s} to ${names[0].t}, so it cannot go from ${source.type_name} to ${target.type_name}`);
  }

  const { rows: dupes } = await tx.query(
    'SELECT 1 FROM app.relationships WHERE relationship_type_id = $1 AND source_id = $2 AND target_id = $3',
    [i.relationshipTypeId, i.sourceId, i.targetId],
  );
  if (dupes[0]) throw conflict(`${source.name} already ${type.name} ${target.name}`);

  const card = type.cardinality as Cardinality;
  const count = async (column: 'source_id' | 'target_id', id: string): Promise<number> => (await tx.query(
    `SELECT count(*)::int AS c FROM app.relationships WHERE relationship_type_id = $1 AND ${column} = $2`, [i.relationshipTypeId, id],
  )).rows[0].c;
  if ((card === 'one_to_one' || card === 'many_to_one') && (await count('source_id', i.sourceId)) > 0) {
    throw conflict(`"${type.name}" is ${pretty(card)}, and ${source.name} already has one`);
  }
  if ((card === 'one_to_one' || card === 'one_to_many') && (await count('target_id', i.targetId)) > 0) {
    throw conflict(`"${type.name}" is ${pretty(card)}, and ${target.name} already has one`);
  }

  const defs = await attributesOf(tx, 'relationship_type_id', i.relationshipTypeId);
  const values = await checkAttributes(tx, workspaceId, defs, i.attributes);
  const { rows } = await tx.query(
    `INSERT INTO app.relationships (org_id, workspace_id, relationship_type_id, source_id, target_id, attributes, label)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [ctx.orgId, workspaceId, i.relationshipTypeId, i.sourceId, i.targetId, JSON.stringify(values), i.label ?? null],
  );
  const r = toRelationship(rows[0]);
  await syncUniqueValues(tx, ctx, workspaceId, r.id, defs, values);
  await recordChange(tx, ctx, { kind: 'relationship', id: r.id, workspaceId, action: 'created', after: r });
  return r;
}

export async function getRelationship(tx: Tx, workspaceId: string, id: string) {
  const { rows } = await tx.query('SELECT * FROM app.relationships WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
  if (!rows[0]) throw notFound('Relationship');
  return toRelationship(rows[0]);
}

export async function listRelationships(tx: Tx, workspaceId: string, f: { objectId?: string; relationshipTypeId?: string; limit: number; offset: number }) {
  await assertWorkspace(tx, workspaceId);
  const { rows } = await tx.query(
    `SELECT * FROM app.relationships
     WHERE workspace_id = $1 AND ($2::uuid IS NULL OR source_id = $2 OR target_id = $2)
       AND ($3::uuid IS NULL OR relationship_type_id = $3)
     ORDER BY created_at, id LIMIT $4 OFFSET $5`,
    [workspaceId, f.objectId ?? null, f.relationshipTypeId ?? null, f.limit, f.offset],
  );
  return rows.map(toRelationship);
}

/**
 * Changes a relationship's attributes, its label (3.37), or both. Attributes not given stay as they are,
 * and a label not given stays; null clears it, so the line shows its type's name again. Its type never changes.
 */
export async function updateRelationship(tx: Tx, ctx: Ctx, workspaceId: string, id: string, i: { version: number; attributes?: Record<string, unknown>; label?: string | null }) {
  const { rows: [b] } = await tx.query('SELECT * FROM app.relationships WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!b) throw notFound('Relationship');
  if (b.version !== i.version) throw conflict('Someone else changed this relationship. Reload it and try again');
  await tx.query('SELECT id FROM app.relationship_types WHERE id = $1 FOR SHARE', [b.relationship_type_id]);
  const defs = await attributesOf(tx, 'relationship_type_id', b.relationship_type_id);
  const values = i.attributes === undefined ? b.attributes : await checkAttributes(tx, workspaceId, defs, replacingAll(defs, i.attributes));
  const label = i.label === undefined ? b.label ?? null : i.label;
  const { rows } = await tx.query(
    'UPDATE app.relationships SET attributes = $2, label = $3, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *',
    [id, JSON.stringify(values), label],
  );
  const r = toRelationship(rows[0]);
  await syncUniqueValues(tx, ctx, workspaceId, id, defs, values);
  await recordChange(tx, ctx, { kind: 'relationship', id, workspaceId, action: 'updated', before: toRelationship(b), after: r });
  return r;
}

/** Takes a relationship out of the model into the archive, to be restored or purged (2.15). */
export async function deleteRelationship(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const { rows: [b] } = await tx.query('SELECT * FROM app.relationships WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!b) throw notFound('Relationship');
  const { rows: [label] } = await tx.query(
    `SELECT t.name, s.name AS source_name, g.name AS target_name FROM app.relationship_types t, app.objects s, app.objects g
     WHERE t.id = $1 AND s.id = $2 AND g.id = $3`,
    [b.relationship_type_id, b.source_id, b.target_id],
  );
  const archiveId = await openArchive(tx, ctx, workspaceId, 'relationship', id, `${label.source_name} ${label.name} ${label.target_name}`, label.name, { edges: await takeEdges(tx, [id]) });
  await archiveRelationship(tx, ctx, workspaceId, b, archiveId);
}

// ---- Duplicates and bulk edits

/** Objects already using this name in the same hierarchy of types, for the warning in 2.10. */
export async function findDuplicates(tx: Tx, workspaceId: string, objectTypeId: string, name: string, excludeId?: string) {
  const nodes = await typeNodes(tx);
  const { rows } = await tx.query(
    `SELECT id, name, object_type_id FROM app.objects
     WHERE workspace_id = $1 AND lower(name) = lower($2) AND object_type_id = ANY($3::uuid[]) AND ($4::uuid IS NULL OR id <> $4)
     ORDER BY id LIMIT 10`,
    [workspaceId, name.trim(), familyOf(nodes, rootOf(nodes, objectTypeId)), excludeId ?? null],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, objectTypeId: r.object_type_id }));
}

/**
 * Copies the type, status, attributes, links and placement, under a name not yet used (2.9).
 * A unique value cannot be copied, so it is left empty, or suffixed if the attribute is required text.
 */
export async function duplicateObject(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const b = await getObject(tx, workspaceId, id);
  const nodes = await typeNodes(tx);
  const { rows: names } = await tx.query(
    `SELECT lower(name) AS n FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) AND lower(name) LIKE $3`,
    [workspaceId, familyOf(nodes, rootOf(nodes, b.objectTypeId)), `${b.name.toLowerCase().replace(/[\\%_]/g, '\\$&')} copy%`],
  );
  const taken = new Set(names.map((r) => r.n));
  let name = `${b.name} copy`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${b.name} copy ${n}`;

  const defs = await attributesOf(tx, 'object_type_id', b.objectTypeId);
  const attributes = { ...b.attributes } as Record<string, unknown>;
  for (const d of defs.filter((x) => x.unique)) {
    const v = attributes[d.key];
    if (d.required && typeof v === 'string') attributes[d.key] = `${v} ${name.slice(b.name.length + 1)}`;
    else delete attributes[d.key];
  }
  return createObject(tx, ctx, workspaceId, {
    objectTypeId: b.objectTypeId, name, statusId: b.statusId, attributes, parentId: b.parentId, domainId: b.domainId, links: b.links, containmentUnasked: true,
  });
}

/** Sets the same values on many objects (2.11), all or nothing. Attributes not listed keep their values. */
export async function bulkUpdateObjects(tx: Tx, ctx: Ctx, workspaceId: string, i: {
  ids: string[]; statusName?: string | undefined; domainId?: string | null | undefined; attributes?: Record<string, unknown> | undefined;
}) {
  let updated = 0;
  for (const id of new Set(i.ids)) {
    const { rows: [o] } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
    if (!o) throw notFound('Object');
    const fail = (message: string) => invalid(`${o.name}: ${message}`);
    let statusId: string | undefined;
    if (i.statusName !== undefined) {
      const found = (await statusesOf(tx, o.object_type_id)).find((s) => s.name.toLowerCase() === i.statusName!.toLowerCase());
      if (!found) throw fail(`its type has no status called ${i.statusName}`);
      statusId = found.id;
    }
    let attributes: Record<string, unknown> | undefined;
    if (i.attributes) {
      const defs = await attributesOf(tx, 'object_type_id', o.object_type_id);
      const unknown = Object.keys(i.attributes).find((k) => !defs.some((d) => d.key === k));
      if (unknown) throw fail(`its type has no attribute ${unknown}`);
      attributes = { ...o.attributes, ...i.attributes };
    }
    await updateObject(tx, ctx, workspaceId, id, {
      version: o.version,
      ...(statusId !== undefined ? { statusId } : {}), ...(attributes ? { attributes } : {}), ...(i.domainId !== undefined ? { domainId: i.domainId } : {}),
    }).catch((e: Error & { fields?: FieldError[] }) => { throw e.fields ? invalid(`${o.name}: ${e.message}`, e.fields) : e; });
    updated++;
  }
  return { updated };
}

export async function bulkUpdateRelationships(tx: Tx, ctx: Ctx, workspaceId: string, i: { ids: string[]; attributes: Record<string, unknown> }) {
  let updated = 0;
  for (const id of new Set(i.ids)) {
    const { rows: [r] } = await tx.query('SELECT * FROM app.relationships WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
    if (!r) throw notFound('Relationship');
    const defs = await attributesOf(tx, 'relationship_type_id', r.relationship_type_id);
    const unknown = Object.keys(i.attributes).find((k) => !defs.some((d) => d.key === k));
    if (unknown) throw invalid(`That relationship type has no attribute ${unknown}`);
    await updateRelationship(tx, ctx, workspaceId, id, { version: r.version, attributes: { ...r.attributes, ...i.attributes } });
    updated++;
  }
  return { updated };
}

// ---- Deleting from the model (2.13)

/** Reference attributes elsewhere that point at this object, as attribute and holder pairs. */
async function referencesTo(tx: Tx, workspaceId: string, objectId: string, objectTypeId: string) {
  const { rows: attrs } = await tx.query(
    `SELECT id, key, name, object_type_id, relationship_type_id FROM app.attributes
     WHERE type = 'reference' AND target_object_type_id = ANY($1::uuid[])`,
    [lineageOf(await typeNodes(tx), objectTypeId)],
  );
  const found: { attribute: any; kind: 'object' | 'relationship'; row: any }[] = [];
  for (const attribute of attrs) {
    const kind = attribute.object_type_id ? 'object' as const : 'relationship' as const;
    const { rows } = kind === 'object'
      ? await tx.query(`SELECT * FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) AND attributes->>($3::text) = $4 AND id <> $4::uuid FOR UPDATE`, [workspaceId, familyOf(await typeNodes(tx), attribute.object_type_id), attribute.key, objectId])
      : await tx.query(`SELECT * FROM app.relationships WHERE workspace_id = $1 AND relationship_type_id = $2 AND attributes->>($3::text) = $4 AND source_id <> $4::uuid AND target_id <> $4::uuid FOR UPDATE`, [workspaceId, attribute.relationship_type_id, attribute.key, objectId]);
    for (const row of rows) found.push({ attribute, kind, row });
  }
  return found;
}

/** Everything a deletion would touch, shown to the user before they confirm. */
export async function objectImpact(tx: Tx, workspaceId: string, id: string) {
  const o = await getObject(tx, workspaceId, id);
  const { rows: relationships } = await tx.query(
    `SELECT r.id, r.source_id, r.target_id, t.name AS type_name, t.inverse_name, s.name AS source_name, g.name AS target_name
     FROM app.relationships r
     JOIN app.relationship_types t ON t.id = r.relationship_type_id
     JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id
     WHERE r.source_id = $1 OR r.target_id = $1 ORDER BY lower(t.name), r.id`,
    [id],
  );
  const { rows: diagrams } = await tx.query(
    `SELECT d.id, d.name, EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = d.id AND e.object_id = $1) AS placed,
       d.subject_object_id = $1 AS subject
     FROM app.diagrams d
     WHERE d.subject_object_id = $1 OR EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = d.id AND e.object_id = $1)
     ORDER BY lower(d.name)`,
    [id],
  );
  const references = await referencesTo(tx, workspaceId, id, o.objectTypeId);
  const { rows: children } = await tx.query('SELECT id, name FROM app.objects WHERE parent_id = $1 ORDER BY lower(name) LIMIT 1000', [id]);
  return {
    object: { id: o.id, name: o.name },
    children,
    relationships: relationships.map((r) => ({ id: r.id, label: `${r.source_name} ${r.type_name} ${r.target_name}` })),
    diagrams: diagrams.map((d) => ({ id: d.id, name: d.name, placed: d.placed, subject: d.subject === true })),
    references: references.map((r) => ({ id: r.row.id, kind: r.kind, attribute: r.attribute.name, name: r.row.name ?? null })),
  };
}

/**
 * Removes the object and its relationships from the model and from every diagram. The diagrams
 * themselves stay, and a diagram with this subject simply loses its subject. Values in reference
 * attributes that pointed here are cleared, and those holders are recorded as changed.
 */
/**
 * Takes an object out of the model into the archive, with its relationships (2.13, 2.15). The rest
 * of the model behaves as if it had gone, so everything that pointed at it is detached, and the
 * archive remembers what was detached so that restoring can put it back.
 */
export async function deleteObject(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const { rows: [b] } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!b) throw notFound('Object');

  const references: ArchivedReference[] = [];
  for (const { attribute, kind, row } of await referencesTo(tx, workspaceId, id, b.object_type_id)) {
    const table = kind === 'object' ? 'objects' : 'relationships';
    const { rows: [after] } = await tx.query(
      `UPDATE app.${table} SET attributes = attributes - ($2::text), version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
      [row.id, attribute.key],
    );
    const to = kind === 'object' ? toObject : toRelationship;
    await tx.query('DELETE FROM app.unique_values WHERE entity_id = $1 AND attribute_id = $2', [row.id, attribute.id]);
    await recordChange(tx, ctx, { kind, id: row.id, workspaceId, action: 'updated', before: to(row), after: to(after) });
    references.push({ kind, id: row.id, attributeId: attribute.id, key: attribute.key, value: row.attributes[attribute.key] });
  }

  // Children move to the top level.
  const { rows: children } = await tx.query('SELECT * FROM app.objects WHERE parent_id = $1 FOR UPDATE', [id]);
  for (const c of children) {
    const { rows: [after] } = await tx.query('UPDATE app.objects SET parent_id = NULL, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *', [c.id]);
    await recordChange(tx, ctx, { kind: 'object', id: c.id, workspaceId, action: 'updated', before: toObject(c), after: toObject(after) });
  }

  const { rows: relationships } = await tx.query('SELECT * FROM app.relationships WHERE source_id = $1 OR target_id = $1 FOR UPDATE', [id]);
  const { rows: elements } = await tx.query('SELECT diagram_id, x, y, width, height FROM app.diagram_elements WHERE object_id = $1', [id]);
  const { rows: subjectOf } = await tx.query('UPDATE app.diagrams SET subject_object_id = NULL WHERE subject_object_id = $1 RETURNING id', [id]);
  await tx.query('DELETE FROM app.diagram_elements WHERE object_id = $1', [id]);
  const { rows: [type] } = await tx.query('SELECT name FROM app.object_types WHERE id = $1', [b.object_type_id]);
  const snapshot: ArchiveSnapshot = {
    references, children: children.map((c) => c.id), elements, subjectOf: subjectOf.map((d) => d.id), edges: await takeEdges(tx, relationships.map((r) => r.id)),
  };
  const archiveId = await openArchive(tx, ctx, workspaceId, 'object', id, b.name, type.name, snapshot);
  for (const r of relationships) await archiveRelationship(tx, ctx, workspaceId, r, archiveId);
  await tx.query('DELETE FROM app.unique_values WHERE entity_id = $1', [id]);
  await withArchived(tx, () => tx.query('UPDATE app.objects SET archive_id = $2 WHERE id = $1', [id, archiveId]));
  await recordChange(tx, ctx, { kind: 'object', id, workspaceId, action: 'archived', before: toObject(b) });
}

// ---- The archive (2.15, 2.16, 2.17)

interface ArchivedReference { kind: 'object' | 'relationship'; id: string; attributeId: string; key: string; value: unknown }
interface ArchivedEdge { diagram_id: string; relationship_id: string }
interface ArchiveSnapshot {
  references?: ArchivedReference[];
  children?: string[];
  elements?: { diagram_id: string; x: number; y: number; width: number; height: number }[];
  subjectOf?: string[];
  edges?: ArchivedEdge[];
}

async function openArchive(tx: Tx, ctx: Ctx, workspaceId: string, kind: 'object' | 'relationship', rootId: string, label: string, typeName: string, snapshot: ArchiveSnapshot): Promise<string> {
  const { rows: [a] } = await tx.query(
    `INSERT INTO app.archives (org_id, workspace_id, root_kind, root_id, label, type_name, archived_by, snapshot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [ctx.orgId, workspaceId, kind, rootId, label, typeName, ctx.userId, JSON.stringify(snapshot)],
  );
  return a.id;
}

/** Removes these relationships from the diagrams showing them, and returns where they were. */
async function takeEdges(tx: Tx, relationshipIds: string[]): Promise<ArchivedEdge[]> {
  const { rows } = await tx.query('DELETE FROM app.diagram_edges WHERE relationship_id = ANY($1::uuid[]) RETURNING diagram_id, relationship_id', [relationshipIds]);
  return rows;
}

async function archiveRelationship(tx: Tx, ctx: Ctx, workspaceId: string, r: any, archiveId: string) {
  await tx.query('DELETE FROM app.unique_values WHERE entity_id = $1', [r.id]);
  await withArchived(tx, () => tx.query('UPDATE app.relationships SET archive_id = $2 WHERE id = $1', [r.id, archiveId]));
  await recordChange(tx, ctx, { kind: 'relationship', id: r.id, workspaceId, action: 'archived', before: toRelationship(r) });
}

export async function listArchive(tx: Tx, workspaceId: string, f: { limit: number; offset: number }) {
  await assertWorkspace(tx, workspaceId);
  const { rows: [{ total }] } = await tx.query('SELECT count(*)::int AS total FROM app.archives WHERE workspace_id = $1', [workspaceId]);
  const { rows } = await withArchived(tx, () => tx.query(
    `SELECT a.id, a.root_kind, a.root_id, a.label, a.type_name, a.archived_at, u.display_name,
       (SELECT count(*)::int FROM app.relationships r WHERE r.archive_id = a.id AND r.id <> a.root_id) AS relationships,
       coalesce(jsonb_array_length(a.snapshot->'elements'), jsonb_array_length(a.snapshot->'edges'), 0) AS diagrams
     FROM app.archives a LEFT JOIN app.users u ON u.id = a.archived_by
     WHERE a.workspace_id = $1 ORDER BY a.archived_at DESC, a.id LIMIT $2 OFFSET $3`,
    [workspaceId, f.limit, f.offset],
  ));
  return {
    total,
    items: rows.map((a) => ({
      id: a.id, kind: a.root_kind, rootId: a.root_id, label: a.label, typeName: a.type_name, archivedAt: a.archived_at, archivedBy: a.display_name ?? null,
      relationships: a.relationships, diagrams: a.diagrams,
    })),
  };
}

async function archiveRow(tx: Tx, workspaceId: string, id: string) {
  const { rows: [a] } = await tx.query('SELECT * FROM app.archives WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!a) throw notFound('Archived item');
  return a;
}

/** Keeps the values that still fit, because the metamodel or the objects referred to may have changed since. */
async function stillValid(tx: Tx, workspaceId: string, defs: AttributeDef[], attributes: Record<string, unknown>) {
  const kept: Record<string, unknown> = {};
  for (const def of defs) {
    if (attributes[def.key] === undefined) continue;
    const { values, errors } = validateAttributes([def], { [def.key]: attributes[def.key] });
    if (errors.length > 0 || values[def.key] === undefined) continue;
    if (def.type === 'reference') {
      const { rows } = await tx.query('SELECT 1 FROM app.objects WHERE id = $1 AND workspace_id = $2 AND object_type_id = ANY($3::uuid[])', [values[def.key], workspaceId, familyOf(await typeNodes(tx), def.targetObjectTypeId!)]);
      if (!rows[0]) continue;
    }
    if (def.type === 'user') {
      const { rows } = await tx.query('SELECT 1 FROM app.org_members WHERE user_id = $1 AND org_id = app.current_org()', [values[def.key]]);
      if (!rows[0]) continue;
    }
    kept[def.key] = values[def.key];
  }
  return kept;
}

async function restoreObjectRow(tx: Tx, ctx: Ctx, workspaceId: string, o: any) {
  const defs = await attributesOf(tx, 'object_type_id', o.object_type_id);
  const attributes = { ...await stillValid(tx, workspaceId, defs, o.attributes), ...onlyKeys(await hiddenKeys(tx, o.object_type_id), o.attributes) };
  // Its parent may be archived or gone by now, and then it comes back at the top level, if it is allowed to.
  let parentId: string | null = o.parent_id;
  if (parentId) await checkParent(tx, workspaceId, o.object_type_id, parentId, o.id).catch(() => { parentId = null; });
  if (!parentId) {
    await checkParent(tx, workspaceId, o.object_type_id, null).catch(() => { throw conflict(`${o.name} must sit inside a parent, and its parent is not in the model. Restore the parent first`); });
  }
  const { rows: [after] } = await withArchived(tx, () => tx.query(
    'UPDATE app.objects SET archive_id = NULL, attributes = $2, parent_id = $3, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *',
    [o.id, JSON.stringify(attributes), parentId],
  ));
  await syncUniqueValues(tx, ctx, workspaceId, o.id, defs, attributes);
  await recordChange(tx, ctx, { kind: 'object', id: o.id, workspaceId, action: 'restored', after: toObject(after) });
}

async function restoreRelationshipRow(tx: Tx, ctx: Ctx, workspaceId: string, r: any) {
  const { rows: [type] } = await tx.query('SELECT * FROM app.relationship_types WHERE id = $1 FOR SHARE', [r.relationship_type_id]);
  const { rows: ends } = await tx.query('SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[r.source_id, r.target_id]]);
  const name = (id: string) => ends.find((e) => e.id === id)?.name;
  const { rows: same } = await tx.query('SELECT 1 FROM app.relationships WHERE relationship_type_id = $1 AND source_id = $2 AND target_id = $3', [r.relationship_type_id, r.source_id, r.target_id]);
  if (same[0]) throw conflict(`${name(r.source_id)} already ${type.name} ${name(r.target_id)} again, so this cannot be restored. Purge it, or delete the newer one first`);
  const card = type.cardinality as Cardinality;
  const taken = async (column: 'source_id' | 'target_id', id: string) => (await tx.query(`SELECT 1 FROM app.relationships WHERE relationship_type_id = $1 AND ${column} = $2 LIMIT 1`, [r.relationship_type_id, id])).rows.length > 0;
  if ((card === 'one_to_one' || card === 'many_to_one') && await taken('source_id', r.source_id)) throw conflict(`"${type.name}" is ${pretty(card)}, and ${name(r.source_id)} has another one now, so this cannot be restored yet`);
  if ((card === 'one_to_one' || card === 'one_to_many') && await taken('target_id', r.target_id)) throw conflict(`"${type.name}" is ${pretty(card)}, and ${name(r.target_id)} has another one now, so this cannot be restored yet`);
  const defs = await attributesOf(tx, 'relationship_type_id', r.relationship_type_id);
  const attributes = await stillValid(tx, workspaceId, defs, r.attributes);
  const { rows: [after] } = await withArchived(tx, () => tx.query(
    'UPDATE app.relationships SET archive_id = NULL, attributes = $2, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *',
    [r.id, JSON.stringify(attributes)],
  ));
  await syncUniqueValues(tx, ctx, workspaceId, r.id, defs, attributes);
  await recordChange(tx, ctx, { kind: 'relationship', id: r.id, workspaceId, action: 'restored', after: toRelationship(after) });
}

/**
 * Puts an archived item back, with its relationships and what was detached when it was archived
 * (2.16). Anything that has changed since is left as it now is. A rule it would break refuses the
 * whole restore with the reason, because a half-restored object is harder to explain.
 */
export async function restoreArchive(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const a = await archiveRow(tx, workspaceId, id);
  const snapshot: ArchiveSnapshot = a.snapshot;
  const { objects, relationships } = await withArchived(tx, async () => ({
    objects: (await tx.query('SELECT * FROM app.objects WHERE archive_id = $1 FOR UPDATE', [id])).rows,
    relationships: (await tx.query('SELECT * FROM app.relationships WHERE archive_id = $1 ORDER BY id FOR UPDATE', [id])).rows,
  }));
  for (const o of objects) await restoreObjectRow(tx, ctx, workspaceId, o);

  const edges = [...(snapshot.edges ?? [])];
  for (const r of relationships) {
    const { rows: gone } = await withArchived(tx, () => tx.query(
      'SELECT name, archive_id FROM app.objects WHERE id = ANY($1::uuid[]) AND archive_id IS NOT NULL', [[r.source_id, r.target_id]],
    ));
    if (gone[0] && a.root_kind === 'relationship') throw conflict(`${gone[0].name} is archived too, so restore it first`);
    if (gone[0]) {
      // Its other end was archived later, so it comes back when that does.
      const moving = edges.filter((e) => e.relationship_id === r.id);
      await withArchived(tx, () => tx.query('UPDATE app.relationships SET archive_id = $2 WHERE id = $1', [r.id, gone[0].archive_id]));
      await tx.query(
        `UPDATE app.archives SET snapshot = jsonb_set(snapshot, '{edges}', coalesce(snapshot->'edges', '[]'::jsonb) || $2::jsonb) WHERE id = $1`,
        [gone[0].archive_id, JSON.stringify(moving)],
      );
      continue;
    }
    await restoreRelationshipRow(tx, ctx, workspaceId, r);
  }

  const rootId: string = a.root_id;
  if (a.root_kind === 'object') {
    for (const childId of snapshot.children ?? []) {
      const { rows: [c] } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND parent_id IS NULL FOR UPDATE', [childId]);
      if (!c) continue;
      const allowed = await checkParent(tx, workspaceId, c.object_type_id, rootId, c.id).then(() => true, () => false);
      if (!allowed) continue;
      const { rows: [after] } = await tx.query('UPDATE app.objects SET parent_id = $2, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *', [c.id, rootId]);
      await recordChange(tx, ctx, { kind: 'object', id: c.id, workspaceId, action: 'updated', before: toObject(c), after: toObject(after) });
    }
    for (const ref of snapshot.references ?? []) await restoreReference(tx, ctx, workspaceId, ref);
    // It is the subject of one diagram at most (3.33): the first of its diagrams still free takes it back, unless another has since.
    await tx.query(
      `UPDATE app.diagrams SET subject_object_id = $2 WHERE id = (
         SELECT d.id FROM app.diagrams d WHERE d.id = ANY($1::uuid[]) AND d.subject_object_id IS NULL ORDER BY d.updated_at DESC, d.id LIMIT 1
       ) AND NOT EXISTS (SELECT 1 FROM app.diagrams o WHERE o.workspace_id = $3 AND o.subject_object_id = $2)`,
      [snapshot.subjectOf ?? [], rootId, workspaceId],
    );
    for (const e of snapshot.elements ?? []) {
      await tx.query(
        `INSERT INTO app.diagram_elements (org_id, diagram_id, object_id, x, y, width, height)
         SELECT $1, d.id, $3, $4, $5, $6, $7 FROM app.diagrams d WHERE d.id = $2 ON CONFLICT DO NOTHING`,
        [ctx.orgId, e.diagram_id, rootId, e.x, e.y, e.width, e.height],
      );
    }
  }
  // A line returns only to a diagram that still shows both of its ends, and only if it is back in the model.
  for (const e of edges) {
    await tx.query(
      `INSERT INTO app.diagram_edges (org_id, diagram_id, relationship_id)
       SELECT $1, $2, r.id FROM app.relationships r
       WHERE r.id = $3
         AND EXISTS (SELECT 1 FROM app.diagram_elements x WHERE x.diagram_id = $2 AND x.object_id = r.source_id)
         AND EXISTS (SELECT 1 FROM app.diagram_elements x WHERE x.diagram_id = $2 AND x.object_id = r.target_id)
       ON CONFLICT DO NOTHING`,
      [ctx.orgId, e.diagram_id, e.relationship_id],
    );
  }
  await tx.query('DELETE FROM app.archives WHERE id = $1', [id]);
}

async function restoreReference(tx: Tx, ctx: Ctx, workspaceId: string, ref: ArchivedReference) {
  const { rows: [def] } = await tx.query('SELECT is_unique FROM app.attributes WHERE id = $1', [ref.attributeId]);
  if (!def) return;
  const table = ref.kind === 'object' ? 'objects' : 'relationships';
  const { rows: [row] } = await tx.query(`SELECT * FROM app.${table} WHERE id = $1 AND NOT attributes ? $2 FOR UPDATE`, [ref.id, ref.key]);
  if (!row) return;
  if (def.is_unique) {
    const { rowCount } = await tx.query(
      `INSERT INTO app.unique_values (org_id, workspace_id, attribute_id, value, entity_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [ctx.orgId, workspaceId, ref.attributeId, uniqueKey(ref.value), ref.id],
    );
    if (rowCount === 0) return;
  }
  const { rows: [after] } = await tx.query(
    `UPDATE app.${table} SET attributes = attributes || jsonb_build_object($2::text, $3::jsonb), version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
    [ref.id, ref.key, JSON.stringify(ref.value)],
  );
  const to = ref.kind === 'object' ? toObject : toRelationship;
  await recordChange(tx, ctx, { kind: ref.kind, id: ref.id, workspaceId, action: 'updated', before: to(row), after: to(after) });
}

/**
 * Deletes an archived item for good (2.17). Relationships archived on their own can still point at
 * it, and cannot outlive it, so they go too, along with any archive that leaves empty.
 */
export async function purgeArchive(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const a = await archiveRow(tx, workspaceId, id);
  await withArchived(tx, async () => {
    const { rows: objects } = await tx.query('SELECT * FROM app.objects WHERE archive_id = $1 FOR UPDATE', [id]);
    const objectIds = objects.map((o) => o.id);
    const { rows: relationships } = await tx.query(
      'SELECT * FROM app.relationships WHERE archive_id = $1 OR source_id = ANY($2::uuid[]) OR target_id = ANY($2::uuid[]) FOR UPDATE',
      [id, objectIds],
    );
    for (const r of relationships) {
      await tx.query('DELETE FROM app.relationships WHERE id = $1', [r.id]);
      await recordChange(tx, ctx, { kind: 'relationship', id: r.id, workspaceId, action: 'deleted', before: toRelationship(r) });
    }
    for (const o of objects) {
      await tx.query('DELETE FROM app.objects WHERE id = $1', [o.id]);
      await recordChange(tx, ctx, { kind: 'object', id: o.id, workspaceId, action: 'deleted', before: toObject(o) });
    }
    await tx.query(
      `DELETE FROM app.archives x WHERE x.id = $1 OR (x.workspace_id = $2 AND x.root_kind = 'relationship' AND x.root_id = ANY($3::uuid[]))`,
      [a.id, workspaceId, relationships.map((r) => r.id)],
    );
  });
}

const PURGE_CHUNK = 1000;

/**
 * Deletes everything in a workspace's archive for good (2.19), recording what purging each item
 * would. It works in bulk because an archive can hold a whole deleted import. Every archived
 * relationship belongs to one of these archives, so none is left pointing at a purged object.
 */
export async function purgeWholeArchive(tx: Tx, ctx: Ctx, workspaceId: string) {
  await assertWorkspace(tx, workspaceId);
  const { rows: archives } = await tx.query('SELECT id FROM app.archives WHERE workspace_id = $1 FOR UPDATE', [workspaceId]);
  const archiveIds = archives.map((a) => a.id);
  await withArchived(tx, async () => {
    for (const [table, kind, state] of [['relationships', 'relationship', toRelationship], ['objects', 'object', toObject]] as const) {
      const { rows } = await tx.query(`SELECT * FROM app.${table} WHERE archive_id = ANY($1::uuid[]) FOR UPDATE`, [archiveIds]);
      for (let i = 0; i < rows.length; i += PURGE_CHUNK) {
        const chunk = rows.slice(i, i + PURGE_CHUNK);
        await tx.query(`DELETE FROM app.${table} WHERE id = ANY($1::uuid[])`, [chunk.map((r) => r.id)]);
        await recordChanges(tx, ctx, workspaceId, chunk.map((r) => ({ kind, id: r.id, action: 'deleted' as const, before: state(r) })));
      }
    }
    await tx.query('DELETE FROM app.archives WHERE id = ANY($1::uuid[])', [archiveIds]);
  });
}

// ---- Promotion to Live (9.4)

/**
 * Makes the row for an object new to Live, holding only what cannot point at another new object,
 * so that every new object has a Live id before any is written in full by writePromotedObject.
 * The caller has turned on Live writes. Nothing is recorded until the object is written in full.
 */
export async function insertPromotedObject(tx: Tx, ctx: Ctx, liveWorkspaceId: string, i: { objectTypeId: string; name: string }): Promise<string> {
  const { rows: [o] } = await tx.query(
    'INSERT INTO app.objects (org_id, workspace_id, object_type_id, name) VALUES ($1, $2, $3, $4) RETURNING id',
    [ctx.orgId, liveWorkspaceId, i.objectTypeId, i.name],
  );
  return o.id;
}

/**
 * Writes an object's values into its Live copy for a promotion, under the rules any other write
 * meets: attributes, status, parent and domain. Ids are already Live ones. Unlike a write from the
 * canvas, nesting here makes no relationship, because the promotion carries the relationships.
 */
export async function writePromotedObject(tx: Tx, ctx: Ctx, liveWorkspaceId: string, liveId: string, created: boolean, i: {
  name: string; statusId: string | null; attributes: Record<string, unknown>; parentId: string | null; domainId: string | null; links: ObjectLink[];
}) {
  const { rows: [b] } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [liveId, liveWorkspaceId]);
  if (!b) throw notFound('Object');
  const defs = await attributesOf(tx, 'object_type_id', b.object_type_id);
  const hidden = await hiddenKeys(tx, b.object_type_id);
  const values = { ...await checkAttributes(tx, liveWorkspaceId, defs, withoutKeys(hidden, i.attributes)), ...onlyKeys(hidden, i.attributes) };
  const statusId = await resolveStatus(tx, b.object_type_id, i.statusId);
  if (i.parentId !== b.parent_id) await checkParent(tx, liveWorkspaceId, b.object_type_id, i.parentId, liveId);
  await checkDomain(tx, liveWorkspaceId, i.domainId);
  const { rows: [after] } = await tx.query(
    `UPDATE app.objects SET name = $2, status_id = $3, attributes = $4, parent_id = $5, domain_id = $6, links = $7,
       version = version + ${created ? 0 : 1}, updated_at = now() WHERE id = $1 RETURNING *`,
    [liveId, i.name, statusId, JSON.stringify(values), i.parentId, i.domainId, JSON.stringify(i.links)],
  );
  await syncUniqueValues(tx, ctx, liveWorkspaceId, liveId, defs, values);
  const o = toObject(after);
  await recordChange(tx, ctx, created
    ? { kind: 'object', id: liveId, workspaceId: liveWorkspaceId, action: 'created', after: o }
    : { kind: 'object', id: liveId, workspaceId: liveWorkspaceId, action: 'updated', before: toObject(b), after: o });
  return o;
}

// ---- History (2.14)

export async function history(tx: Tx, workspaceId: string, kind: EntityKind, id: string) {
  const { rows } = await tx.query(
    `SELECT c.id, c.action, c.route, c.before_state, c.after_state, c.occurred_at, u.id AS actor_id, u.display_name
     FROM app.change_log c LEFT JOIN app.users u ON u.id = c.actor_user_id
     WHERE c.entity_id = $1 AND c.entity_kind = $2 AND c.workspace_id = $3 ORDER BY c.id DESC LIMIT 500`,
    [id, kind, workspaceId],
  );
  return rows.map((r) => ({
    id: String(r.id), action: r.action, route: r.route, before: r.before_state, after: r.after_state,
    occurredAt: r.occurred_at, actor: { id: r.actor_id, name: r.display_name },
  }));
}
