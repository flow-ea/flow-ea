import {
  carriesChange, type AttributeDef, type CatalogueTypeFilter, type ChangedField, type ChangeItem, type ChangeList, type Initiative, type EditingMarkInput, type InitiativeItemsInput, type LiveMarkInput, type LiveSettings, type Metamodel, type Promotion, type ScopeItem,
} from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import { withArchived, withLiveWrites, type Tx } from '../db.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import { toDiagram } from './diagrams.js';
import { loadMetamodel } from './metamodel.js';
import { objectTypeClauses, relationshipTypeClauses } from './typeFilter.js';
import { createRelationship, insertPromotedObject, liveWorkspaces, typeNodes, updateRelationship, writePromotedObject } from './model.js';

/**
 * Live and its editing workspace (8.8, 8.9), copying a workspace (8.5), and initiatives: their scope,
 * what differs from Live, and promotion (1.22, 9.1 to 9.5, 9.11 to 9.13).
 *
 * Each object, relationship, diagram and domain in the editing workspace names its Live copy in
 * live_id. Live is changed only here, with Live writes turned on (withLiveWrites), and every row is
 * written through model.ts, so promotion meets the same rules as any other write.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Replaces every id found in a value, as a value or inside a key, by the one it maps to. Others stay. */
export function remapIds<T>(value: T, map: ReadonlyMap<string, string>): T {
  return JSON.parse(JSON.stringify(value ?? null).replace(UUID, (u) => map.get(u.toLowerCase()) ?? u));
}

function idsIn(value: unknown): string[] {
  return [...new Set((JSON.stringify(value ?? null).match(UUID) ?? []).map((u) => u.toLowerCase()))];
}

/** JSON with object keys sorted, so that two equal values always compare equal. */
function stable(v: unknown): string {
  const sort = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(sort);
    if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort((x as Record<string, unknown>)[k])]));
    return x === undefined ? null : x;
  };
  return JSON.stringify(sort(v));
}

export async function getLiveSettings(tx: Tx): Promise<LiveSettings> {
  return liveWorkspaces(tx);
}

/** Refuses something that would only fail later in Live, such as an import, with the reason up front (8.9). */
export async function refuseIfLive(tx: Tx, workspaceId: string) {
  const { liveWorkspaceId, editingWorkspaceId } = await liveWorkspaces(tx);
  if (workspaceId !== liveWorkspaceId) return;
  throw Object.assign(new AppError(409, 'live_read_only', 'This is the Live workspace, which changes only when an initiative is promoted. Make the change in the editing workspace'), { editingWorkspaceId });
}

// ---- Copying a workspace (8.5, 8.8)

interface Copied { objects: number; relationships: number; diagrams: number; domains: number }

/**
 * Copies what one workspace holds into another, empty, one: domains, objects, relationships, their
 * unique values and diagrams, but not the archive. Each copy names its original in live_id, which
 * marking Live keeps and a plain copy clears. Written in bulk, because a workspace can hold an
 * estate at N3 scale, and recorded as one change rather than one per item.
 */
async function copyContents(tx: Tx, from: string, to: string): Promise<Copied> {
  // Each statement is given only the workspaces it names, since Postgres cannot type an unused parameter.
  const q = (sql: string) => (sql.includes('$1') ? tx.query(sql, [from, to]) : tx.query(sql.replaceAll('$2', '$1'), [to]));
  const domains = await q(`INSERT INTO app.domains (org_id, workspace_id, name, live_id) SELECT org_id, $2, name, id FROM app.domains WHERE workspace_id = $1`);
  const objects = await q(
    `INSERT INTO app.objects (org_id, workspace_id, object_type_id, status_id, name, attributes, domain_id, links, live_id, synced_version)
     SELECT o.org_id, $2, o.object_type_id, o.status_id, o.name, o.attributes, d.id, o.links, o.id, 1
     FROM app.objects o LEFT JOIN app.domains d ON d.workspace_id = $2 AND d.live_id = o.domain_id
     WHERE o.workspace_id = $1`,
  );
  await q(
    `UPDATE app.objects c SET parent_id = p.id FROM app.objects s, app.objects p
     WHERE c.workspace_id = $2 AND s.id = c.live_id AND s.parent_id IS NOT NULL AND p.workspace_id = $2 AND p.live_id = s.parent_id`,
  );
  const relationships = await q(
    `INSERT INTO app.relationships (org_id, workspace_id, relationship_type_id, source_id, target_id, attributes, label, live_id, synced_version)
     SELECT r.org_id, $2, r.relationship_type_id, s.id, t.id, r.attributes, r.label, r.id, 1
     FROM app.relationships r
     JOIN app.objects s ON s.workspace_id = $2 AND s.live_id = r.source_id
     JOIN app.objects t ON t.workspace_id = $2 AND t.live_id = r.target_id
     WHERE r.workspace_id = $1`,
  );
  // A reference attribute holds an object's id, so it is pointed at the copy.
  const { rows: refs } = await tx.query(`SELECT DISTINCT key, object_type_id IS NOT NULL AS on_object FROM app.attributes WHERE type = 'reference'`);
  for (const r of refs) {
    const table = r.on_object ? 'objects' : 'relationships';
    await tx.query(
      `UPDATE app.${table} e SET attributes = jsonb_set(e.attributes, ARRAY[$2::text], to_jsonb(t.id::text))
       FROM app.objects t WHERE e.workspace_id = $1 AND e.attributes ? $2 AND t.workspace_id = $1 AND t.live_id::text = e.attributes->>$2`,
      [to, r.key],
    );
  }
  await q(
    `INSERT INTO app.unique_values (org_id, workspace_id, attribute_id, value, entity_id)
     SELECT u.org_id, $2, u.attribute_id, u.value, e.id FROM app.unique_values u JOIN app.objects e ON e.workspace_id = $2 AND e.live_id = u.entity_id WHERE u.workspace_id = $1
     UNION ALL
     SELECT u.org_id, $2, u.attribute_id, u.value, e.id FROM app.unique_values u JOIN app.relationships e ON e.workspace_id = $2 AND e.live_id = u.entity_id WHERE u.workspace_id = $1`,
  );
  const diagrams = await q(
    `INSERT INTO app.diagrams (org_id, workspace_id, diagram_type_id, subject_object_id, name, description, settings, pinned, domain_id, live_id)
     SELECT d.org_id, $2, d.diagram_type_id, s.id, d.name, d.description, d.settings, d.pinned, m.id, d.id
     FROM app.diagrams d
     LEFT JOIN app.objects s ON s.workspace_id = $2 AND s.live_id = d.subject_object_id
     LEFT JOIN app.domains m ON m.workspace_id = $2 AND m.live_id = d.domain_id
     WHERE d.workspace_id = $1`,
  );
  await q(
    `INSERT INTO app.diagram_elements (org_id, diagram_id, object_id, x, y, width, height)
     SELECT e.org_id, n.id, o.id, e.x, e.y, e.width, e.height FROM app.diagram_elements e
     JOIN app.diagrams n ON n.workspace_id = $2 AND n.live_id = e.diagram_id
     JOIN app.objects o ON o.workspace_id = $2 AND o.live_id = e.object_id`,
  );
  for (const table of ['diagram_edges', 'diagram_connectors']) {
    await q(
      `INSERT INTO app.${table} (org_id, diagram_id, relationship_id)
       SELECT e.org_id, n.id, r.id FROM app.${table} e
       JOIN app.diagrams n ON n.workspace_id = $2 AND n.live_id = e.diagram_id
       JOIN app.relationships r ON r.workspace_id = $2 AND r.live_id = e.relationship_id`,
    );
  }
  await q(
    `INSERT INTO app.diagram_contributors (org_id, diagram_id, user_id)
     SELECT c.org_id, n.id, c.user_id FROM app.diagram_contributors c JOIN app.diagrams n ON n.workspace_id = $2 AND n.live_id = c.diagram_id`,
  );
  // What was added to initiatives directly (9.14). Archived items are not copied, so neither is their place.
  await q(
    `INSERT INTO app.initiative_items (org_id, workspace_id, initiative_id, object_id, relationship_id, added_by, added_at)
     SELECT a.org_id, $2, i.id, o.id, r.id, a.added_by, a.added_at FROM app.initiative_items a
     JOIN app.objects i ON i.workspace_id = $2 AND i.live_id = a.initiative_id
     LEFT JOIN app.objects o ON o.workspace_id = $2 AND o.live_id = a.object_id
     LEFT JOIN app.relationships r ON r.workspace_id = $2 AND r.live_id = a.relationship_id
     WHERE a.workspace_id = $1 AND (o.id IS NOT NULL OR r.id IS NOT NULL)`,
  );
  // Diagram settings name objects and relationships, such as where a card sits while nested.
  const { rows: copied } = await tx.query('SELECT id, settings FROM app.diagrams WHERE workspace_id = $1', [to]);
  const named = [...new Set(copied.flatMap((d) => idsIn(d.settings)))];
  if (named.length) {
    const { rows: pairs } = await tx.query(
      `SELECT live_id::text AS source, id::text AS copy FROM app.objects WHERE workspace_id = $1 AND live_id = ANY($2::uuid[])
       UNION ALL SELECT live_id::text, id::text FROM app.relationships WHERE workspace_id = $1 AND live_id = ANY($2::uuid[])`,
      [to, named],
    );
    const map = new Map(pairs.map((p) => [p.source as string, p.copy as string]));
    for (const d of copied) {
      const settings = remapIds(d.settings, map);
      if (stable(settings) !== stable(d.settings)) await tx.query('UPDATE app.diagrams SET settings = $2 WHERE id = $1', [d.id, JSON.stringify(settings)]);
    }
  }
  return { objects: objects.rowCount ?? 0, relationships: relationships.rowCount ?? 0, diagrams: diagrams.rowCount ?? 0, domains: domains.rowCount ?? 0 };
}

async function workspaceRow(tx: Tx, id: string) {
  const { rows: [w] } = await tx.query('SELECT id, name FROM app.workspaces WHERE id = $1', [id]);
  if (!w) throw notFound('Workspace');
  return w as { id: string; name: string };
}

async function createWorkspace(tx: Tx, ctx: Ctx, name: string) {
  const { rows: [w] } = await tx.query('INSERT INTO app.workspaces (org_id, name) VALUES ($1, $2) RETURNING id, name', [ctx.orgId, name]);
  return w as { id: string; name: string };
}

/**
 * SQL that is true when workspace w holds no objects, diagrams or domains, archived ones included.
 * Run it within withArchived.
 */
const IS_EMPTY = `NOT (EXISTS (SELECT 1 FROM app.objects WHERE workspace_id = w.id)
  OR EXISTS (SELECT 1 FROM app.diagrams WHERE workspace_id = w.id)
  OR EXISTS (SELECT 1 FROM app.domains WHERE workspace_id = w.id))`;

async function isEmpty(tx: Tx, workspaceId: string): Promise<boolean> {
  const { rows: [w] } = await withArchived(tx, () => tx.query(`SELECT ${IS_EMPTY} AS empty FROM app.workspaces w WHERE w.id = $1`, [workspaceId]));
  return w.empty === true;
}

/** How much a workspace holds, archived items included. */
async function holdings(tx: Tx, workspaceId: string) {
  const { rows: [held] } = await withArchived(tx, () => tx.query(
    `SELECT (SELECT count(*)::int FROM app.objects WHERE workspace_id = w.id) AS objects,
       (SELECT count(*)::int FROM app.relationships WHERE workspace_id = w.id) AS relationships,
       (SELECT count(*)::int FROM app.diagrams WHERE workspace_id = w.id) AS diagrams,
       (SELECT count(*)::int FROM app.domains WHERE workspace_id = w.id) AS domains,
       ${IS_EMPTY} AS empty
     FROM app.workspaces w WHERE w.id = $1`, [workspaceId],
  ));
  return held as { objects: number; relationships: number; diagrams: number; domains: number; empty: boolean };
}

/**
 * Deletes for good what a workspace holds: its objects, relationships, diagrams, domains and archive,
 * with what hangs from them (diagram rows, share links, initiative scopes and promotions). The
 * workspace, its history, saved views and import jobs stay. One change log entry and one
 * workspace.emptied event say what went (8.8, 8.11). Live's triggers are turned off for this alone.
 */
async function emptyWorkspace(tx: Tx, ctx: Ctx, workspace: { id: string; name: string }) {
  const held = await holdings(tx, workspace.id);
  await withLiveWrites(tx, () => withArchived(tx, async () => {
    // Relationships point at objects, and objects at domains, without cascading.
    for (const table of ['relationships', 'diagrams', 'objects', 'domains', 'archives', 'unique_values']) {
      await tx.query(`DELETE FROM app.${table} WHERE workspace_id = $1`, [workspace.id]);
    }
  }));
  const { objects, relationships, diagrams, domains } = held;
  await recordChange(tx, ctx, { kind: 'workspace', id: workspace.id, workspaceId: workspace.id, action: 'emptied', before: { name: workspace.name, objects, relationships, diagrams, domains } });
}

/** The organisation's workspaces, with which is Live, which is its editing workspace, and which are empty. */
export async function listWorkspaces(tx: Tx) {
  const { rows } = await withArchived(tx, () => tx.query(
    `SELECT w.id, w.name, w.id = o.live_workspace_id AS live, w.id = o.editing_workspace_id AS editing, ${IS_EMPTY} AS empty
     FROM app.workspaces w JOIN app.organisations o ON o.id = w.org_id ORDER BY lower(w.name)`,
  ));
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, live: r.live === true, editing: r.editing === true, empty: r.empty === true }));
}

/** Duplicates a workspace within the organisation, with nothing linking the copy to its original (8.5). */
export async function copyWorkspace(tx: Tx, ctx: Ctx, sourceId: string, name: string) {
  const source = await workspaceRow(tx, sourceId);
  const target = await createWorkspace(tx, ctx, name);
  const copied = await copyContents(tx, source.id, target.id);
  for (const table of ['objects', 'relationships']) {
    await tx.query(`UPDATE app.${table} SET live_id = NULL, synced_version = NULL WHERE workspace_id = $1`, [target.id]);
  }
  for (const table of ['diagrams', 'domains']) await tx.query(`UPDATE app.${table} SET live_id = NULL WHERE workspace_id = $1`, [target.id]);
  await recordChange(tx, { ...ctx, route: 'copy' }, { kind: 'workspace', id: target.id, workspaceId: target.id, action: 'copied', after: { sourceWorkspaceId: source.id, ...copied } });
  return { ...target, copied };
}

/** The workspace Live is to be edited in, existing or created now (8.8, 8.11). */
async function editingWorkspaceFor(tx: Tx, ctx: Ctx, liveId: string, choice: LiveMarkInput['editing']) {
  if (!('workspaceId' in choice)) return createWorkspace(tx, ctx, choice.name);
  const editing = await workspaceRow(tx, choice.workspaceId);
  if (editing.id === liveId) throw invalid('Choose a different workspace to edit Live in', [{ field: 'editing', message: 'Live and its editing workspace must differ' }]);
  return editing;
}

/**
 * Makes a workspace Live's editing workspace (8.8, 8.11). If it is empty, or Live is, they cannot
 * clash: Live is copied in, each copy matched to its original, or with Live empty the editing
 * workspace is kept as it is, everything in it new to Live. If both hold content, the
 * Administrator chose which to discard and typed its name. Discarding the editing workspace's
 * content leaves it empty for Live to be copied into. Discarding Live's leaves nothing to copy.
 * Either way the editing workspace then names no Live copies but those copied now.
 */
async function startEditing(
  tx: Tx, ctx: Ctx, live: { id: string; name: string }, editing: { id: string; name: string },
  i: { discard?: 'live' | 'editing'; confirmName?: string },
  before: { liveWorkspaceId: string | null; editingWorkspaceId: string | null },
) {
  if (!(await isEmpty(tx, live.id)) && !(await isEmpty(tx, editing.id))) {
    if (!i.discard) {
      throw conflict(`${live.name} and ${editing.name} both hold content. Choose which to discard`, [{ field: 'discard', message: 'Choose which content to discard' }]);
    }
    const discarded = i.discard === 'live' ? live : editing;
    if (i.confirmName?.trim() !== discarded.name.trim()) {
      throw invalid('Type the name of the workspace whose content is discarded, exactly, to confirm', [{ field: 'confirmName', message: `Type ${discarded.name} to confirm` }]);
    }
    await emptyWorkspace(tx, ctx, discarded);
  }
  // A workspace once edited for Live, and later unmarked, still names copies from then.
  for (const table of ['objects', 'relationships']) {
    await withArchived(tx, () => tx.query(`UPDATE app.${table} SET live_id = NULL, synced_version = NULL WHERE workspace_id = $1 AND live_id IS NOT NULL`, [editing.id]));
  }
  for (const table of ['diagrams', 'domains']) await tx.query(`UPDATE app.${table} SET live_id = NULL WHERE workspace_id = $1 AND live_id IS NOT NULL`, [editing.id]);
  const copied = await isEmpty(tx, editing.id) ? await copyContents(tx, live.id, editing.id) : null;
  await tx.query('UPDATE app.organisations SET live_workspace_id = $2, editing_workspace_id = $3 WHERE id = $1', [ctx.orgId, live.id, editing.id]);
  if (copied) await recordChange(tx, { ...ctx, route: 'copy' }, { kind: 'workspace', id: editing.id, workspaceId: editing.id, action: 'copied', after: { sourceWorkspaceId: live.id, ...copied } });
  await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'updated', before, after: { liveWorkspaceId: live.id, editingWorkspaceId: editing.id } });
  return { liveWorkspaceId: live.id, editingWorkspaceId: editing.id, editingWorkspaceName: editing.name, copied: copied ?? { objects: 0, relationships: 0, diagrams: 0, domains: 0 } };
}

/**
 * Marks a Live workspace and the one its changes are made in (8.8). Nothing is copied into Live.
 * See startEditing for what happens to what either holds.
 */
export async function markLive(tx: Tx, ctx: Ctx, i: LiveMarkInput) {
  const { rows: [org] } = await tx.query('SELECT live_workspace_id FROM app.organisations WHERE id = $1 FOR UPDATE', [ctx.orgId]);
  if (org.live_workspace_id) throw conflict('This organisation already has a Live workspace. Unmark it first');
  const live = await workspaceRow(tx, i.liveWorkspaceId);
  const editing = await editingWorkspaceFor(tx, ctx, live.id, i.editing);
  return startEditing(tx, ctx, live, editing, i, { liveWorkspaceId: null, editingWorkspaceId: null });
}

/** Gives Live a new editing workspace once its last one was deleted (8.10, 8.11), exactly as marking Live does. */
export async function markEditing(tx: Tx, ctx: Ctx, i: EditingMarkInput) {
  const { rows: [org] } = await tx.query('SELECT live_workspace_id, editing_workspace_id FROM app.organisations WHERE id = $1 FOR UPDATE', [ctx.orgId]);
  if (!org.live_workspace_id) throw conflict('There is no Live workspace. Make one Live first');
  if (org.editing_workspace_id) throw conflict('Live already has an editing workspace');
  const live = await workspaceRow(tx, org.live_workspace_id);
  const editing = await editingWorkspaceFor(tx, ctx, live.id, i.editing);
  return startEditing(tx, ctx, live, editing, i, { liveWorkspaceId: live.id, editingWorkspaceId: null });
}

/**
 * Renames a workspace, Live and the editing workspace included, since a name is only a label and
 * everything refers to a workspace by id (8.12). Names are unique in the organisation, ignoring case.
 * Recorded in the change log without an event, as events carry the workspace's id, not its name.
 */
export async function renameWorkspace(tx: Tx, ctx: Ctx, workspaceId: string, name: string) {
  const target = await workspaceRow(tx, workspaceId);
  if (name === target.name) return target;
  const { rows: [taken] } = await tx.query('SELECT 1 FROM app.workspaces WHERE lower(name) = lower($1) AND id <> $2', [name, target.id]);
  if (taken) throw conflict(`A workspace named ${name} already exists`, [{ field: 'name', message: 'Choose a name no other workspace has' }]);
  await tx.query('UPDATE app.workspaces SET name = $2 WHERE id = $1', [target.id, name]);
  await recordChange(tx, ctx, { kind: 'workspace', id: target.id, workspaceId: target.id, action: 'updated', before: { name: target.name }, after: { name } });
  return { id: target.id, name };
}

/**
 * Deletes a workspace and everything it holds, its archive included, for good (8.10). One holding
 * anything is deleted only once its name is typed. Live is refused, since it changes only by
 * promotion. Deleting the editing workspace leaves Live without one, so nobody can change Live
 * until an Administrator chooses another (8.11). Every table holding a workspace's rows cascades
 * from app.workspaces, and a test checks that nothing of it is left.
 */
export async function deleteWorkspace(tx: Tx, ctx: Ctx, workspaceId: string, confirmName: string | undefined) {
  const { rows: [org] } = await tx.query('SELECT live_workspace_id, editing_workspace_id FROM app.organisations WHERE id = $1 FOR UPDATE', [ctx.orgId]);
  const target = await workspaceRow(tx, workspaceId);
  if (target.id === org.live_workspace_id) throw conflict(`${target.name} is Live. Stop treating it as Live before deleting it`);
  const held = await holdings(tx, target.id);
  if (!held.empty && confirmName?.trim() !== target.name.trim()) {
    throw invalid('Type the workspace\'s name exactly to confirm', [{ field: 'confirmName', message: `Type ${target.name} to confirm` }]);
  }
  const wasEditing = target.id === org.editing_workspace_id;
  if (wasEditing) await tx.query('UPDATE app.organisations SET editing_workspace_id = NULL WHERE id = $1', [ctx.orgId]);
  await tx.query('DELETE FROM app.workspaces WHERE id = $1', [target.id]);
  const { objects, relationships, diagrams, domains } = held;
  await recordChange(tx, ctx, { kind: 'workspace', id: target.id, action: 'deleted', before: { name: target.name, editing: wasEditing, objects, relationships, diagrams, domains } });
  if (wasEditing) {
    await recordChange(tx, ctx, {
      kind: 'organisation', id: ctx.orgId, action: 'updated',
      before: { liveWorkspaceId: org.live_workspace_id, editingWorkspaceId: target.id }, after: { liveWorkspaceId: org.live_workspace_id, editingWorkspaceId: null },
    });
  }
}

/** Live becomes an ordinary workspace again. The editing workspace keeps its matches, which nothing reads until Live is marked again. */
export async function unmarkLive(tx: Tx, ctx: Ctx) {
  const { rows: [org] } = await tx.query('SELECT live_workspace_id, editing_workspace_id FROM app.organisations WHERE id = $1 FOR UPDATE', [ctx.orgId]);
  if (!org.live_workspace_id) throw conflict('There is no Live workspace');
  const { rows: [{ count }] } = await tx.query('SELECT count(*)::int AS count FROM app.object_types WHERE carries_change');
  if (count > 0) throw conflict(`${count} object type(s) carry change. Turn that off in Metamodel first, since their initiatives need a Live workspace`);
  await tx.query('UPDATE app.organisations SET live_workspace_id = NULL, editing_workspace_id = NULL WHERE id = $1', [ctx.orgId]);
  await recordChange(tx, ctx, {
    kind: 'organisation', id: ctx.orgId, action: 'updated',
    before: { liveWorkspaceId: org.live_workspace_id, editingWorkspaceId: org.editing_workspace_id }, after: { liveWorkspaceId: null, editingWorkspaceId: null },
  });
}

// ---- Initiatives and their scope (9.1, 9.2)

async function initiativeTypeIds(tx: Tx): Promise<string[]> {
  const nodes = await typeNodes(tx);
  return nodes.filter((t) => carriesChange(nodes, t.id)).map((t) => t.id);
}

async function requireEditing(tx: Tx, workspaceId: string) {
  const live = await liveWorkspaces(tx);
  if (!live.liveWorkspaceId) throw conflict('There is no Live workspace. An Administrator can mark one in Settings');
  if (workspaceId !== live.editingWorkspaceId) throw conflict('Initiatives belong to the editing workspace. Open it to see them');
  return live as { liveWorkspaceId: string; editingWorkspaceId: string };
}

async function initiativeRow(tx: Tx, workspaceId: string, id: string) {
  const { rows: [o] } = await tx.query('SELECT * FROM app.objects WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
  if (!o || !(await initiativeTypeIds(tx)).includes(o.object_type_id)) throw notFound('Initiative');
  return o;
}

export async function listInitiatives(tx: Tx, workspaceId: string): Promise<Initiative[]> {
  await requireEditing(tx, workspaceId);
  const { rows } = await tx.query(
    `SELECT o.id, o.name, o.object_type_id, o.status_id,
       (SELECT coalesce(json_agg(json_build_object('id', d.id, 'name', d.name) ORDER BY lower(d.name), d.id), '[]'::json) FROM app.diagrams d WHERE d.subject_object_id = o.id) AS diagrams,
       (SELECT max(p.promoted_at) FROM app.promotions p WHERE p.initiative_id = o.id) AS last_promoted_at
     FROM app.objects o WHERE o.workspace_id = $1 AND o.object_type_id = ANY($2::uuid[]) ORDER BY lower(o.name), o.id`,
    [workspaceId, await initiativeTypeIds(tx)],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, objectTypeId: r.object_type_id, statusId: r.status_id, diagrams: r.diagrams, lastPromotedAt: r.last_promoted_at }));
}

interface Scope {
  objectIds: Set<string>;
  relationshipIds: Set<string>;
  diagramIds: string[];
  /** The first of the initiative's diagrams that shows each object. */
  shownOn: Map<string, string>;
  /** Every diagram of the initiative that shows each object, in diagram order. */
  drawnOn: Map<string, string[]>;
}

/**
 * The initiative, its diagrams, everything drawn on them, everything added to it directly, and
 * every relationship between two of those objects, drawn or not (9.2, 9.14). A connector line counts
 * its connector object as drawn. A relationship added directly is in scope without its ends. What
 * is archived is hidden by the archive policy, so it is out of scope until restored.
 */
async function scopeOf(tx: Tx, workspaceId: string, initiativeId: string): Promise<Scope> {
  const { rows: diagrams } = await tx.query('SELECT id FROM app.diagrams WHERE workspace_id = $1 AND subject_object_id = $2 ORDER BY lower(name), id', [workspaceId, initiativeId]);
  const diagramIds = diagrams.map((d) => d.id as string);
  const { rows: drawn } = await tx.query(
    `SELECT diagram_id, object_id FROM app.diagram_elements WHERE diagram_id = ANY($1::uuid[])
     UNION ALL SELECT c.diagram_id, r.source_id FROM app.diagram_connectors c JOIN app.relationships r ON r.id = c.relationship_id WHERE c.diagram_id = ANY($1::uuid[])
     UNION ALL SELECT c.diagram_id, r.target_id FROM app.diagram_connectors c JOIN app.relationships r ON r.id = c.relationship_id WHERE c.diagram_id = ANY($1::uuid[])`,
    [diagramIds],
  );
  const order = new Map(diagramIds.map((d, i) => [d, i]));
  const drawnOn = new Map<string, string[]>();
  for (const r of drawn.sort((a, b) => order.get(a.diagram_id)! - order.get(b.diagram_id)!)) {
    const list = drawnOn.get(r.object_id) ?? [];
    if (!list.includes(r.diagram_id)) list.push(r.diagram_id);
    drawnOn.set(r.object_id, list);
  }
  const shownOn = new Map([...drawnOn].map(([id, list]) => [id, list[0]!]));
  const { rows: added } = await tx.query(
    `SELECT a.object_id AS id, 'object' AS kind FROM app.initiative_items a JOIN app.objects o ON o.id = a.object_id WHERE a.initiative_id = $1
     UNION ALL SELECT a.relationship_id, 'relationship' FROM app.initiative_items a JOIN app.relationships r ON r.id = a.relationship_id WHERE a.initiative_id = $1`,
    [initiativeId],
  );
  const objectIds = new Set<string>([initiativeId, ...drawnOn.keys(), ...added.filter((a) => a.kind === 'object').map((a) => a.id as string)]);
  const { rows: rels } = await tx.query(
    'SELECT id FROM app.relationships WHERE workspace_id = $1 AND source_id = ANY($2::uuid[]) AND target_id = ANY($2::uuid[])',
    [workspaceId, [...objectIds]],
  );
  const relationshipIds = new Set([...rels.map((r) => r.id as string), ...added.filter((a) => a.kind === 'relationship').map((a) => a.id as string)]);
  return { objectIds, relationshipIds, diagramIds, shownOn, drawnOn };
}

/**
 * Every object and relationship in the scope of some initiative, for 9.13. A relationship counts if
 * it was added to one directly, or both its ends are in the same one's scope.
 */
async function allScopes(tx: Tx, workspaceId: string) {
  const { rows } = await tx.query(
    `WITH i AS (SELECT id FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[])),
     d AS (SELECT g.id, g.subject_object_id AS initiative FROM app.diagrams g JOIN i ON i.id = g.subject_object_id WHERE g.workspace_id = $1),
     s AS (
       SELECT id AS initiative, id AS object_id FROM i
       UNION SELECT d.initiative, e.object_id FROM app.diagram_elements e JOIN d ON d.id = e.diagram_id
       UNION SELECT d.initiative, r.source_id FROM app.diagram_connectors c JOIN d ON d.id = c.diagram_id JOIN app.relationships r ON r.id = c.relationship_id
       UNION SELECT d.initiative, r.target_id FROM app.diagram_connectors c JOIN d ON d.id = c.diagram_id JOIN app.relationships r ON r.id = c.relationship_id
       UNION SELECT a.initiative_id, a.object_id FROM app.initiative_items a JOIN i ON i.id = a.initiative_id JOIN app.objects o ON o.id = a.object_id
     )
     SELECT 'object' AS kind, object_id AS id FROM s
     UNION SELECT 'relationship', r.id FROM app.relationships r
       JOIN s a ON a.object_id = r.source_id JOIN s b ON b.object_id = r.target_id AND b.initiative = a.initiative
     WHERE r.workspace_id = $1
     UNION SELECT 'relationship', r.id FROM app.initiative_items a JOIN i ON i.id = a.initiative_id JOIN app.relationships r ON r.id = a.relationship_id`,
    [workspaceId, await initiativeTypeIds(tx)],
  );
  return {
    objectIds: rows.filter((r) => r.kind === 'object').map((r) => r.id as string),
    relationshipIds: rows.filter((r) => r.kind === 'relationship').map((r) => r.id as string),
  };
}

/** Everything in an initiative's scope, changed or not, with how each item came to be in it (9.15). */
export async function initiativeScope(tx: Tx, workspaceId: string, initiativeId: string): Promise<ScopeItem[]> {
  await requireEditing(tx, workspaceId);
  const initiative = await initiativeRow(tx, workspaceId, initiativeId);
  const scope = await scopeOf(tx, workspaceId, initiativeId);
  const { rows: diagrams } = await tx.query('SELECT id, name FROM app.diagrams WHERE id = ANY($1::uuid[])', [scope.diagramIds]);
  const diagramName = new Map(diagrams.map((d) => [d.id as string, d.name as string]));
  const { rows: added } = await tx.query(
    `SELECT a.id, coalesce(a.object_id, a.relationship_id) AS item_id, a.added_at, u.display_name FROM app.initiative_items a
     LEFT JOIN app.users u ON u.id = a.added_by WHERE a.initiative_id = $1`,
    [initiativeId],
  );
  const addedOf = new Map(added.map((a) => [a.item_id as string, { itemId: a.id as string, by: (a.display_name as string | null) ?? null, at: new Date(a.added_at).toISOString() }]));
  const { rows: objects } = await tx.query(
    'SELECT o.id, o.name, t.name AS type_name FROM app.objects o JOIN app.object_types t ON t.id = o.object_type_id WHERE o.id = ANY($1::uuid[])',
    [[...scope.objectIds]],
  );
  const { rows: rels } = await tx.query(
    `SELECT r.id, s.name || ' ' || t.name || ' ' || g.name AS label, t.name AS type_name, r.source_id, r.target_id FROM app.relationships r
     JOIN app.relationship_types t ON t.id = r.relationship_type_id JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id
     WHERE r.id = ANY($1::uuid[])`,
    [[...scope.relationshipIds]],
  );
  const byName = (a: ScopeItem, b: ScopeItem) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
  const drawnOf = (id: string) => (scope.drawnOn.get(id) ?? []).map((d) => ({ id: d, name: diagramName.get(d) ?? '' }));
  const objectItems: ScopeItem[] = objects.filter((o) => o.id !== initiativeId).map((o) => ({
    kind: 'object', id: o.id, label: o.name, typeName: o.type_name, initiative: false,
    drawnOn: drawnOf(o.id), added: addedOf.get(o.id) ?? null, between: false,
  }));
  const relationshipItems: ScopeItem[] = rels.map((r) => ({
    kind: 'relationship', id: r.id, label: r.label, typeName: r.type_name, initiative: false, drawnOn: [],
    added: addedOf.get(r.id) ?? null, between: scope.objectIds.has(r.source_id) && scope.objectIds.has(r.target_id),
  }));
  const typeName = objects.find((o) => o.id === initiativeId)?.type_name ?? '';
  return [
    { kind: 'object', id: initiativeId, label: initiative.name, typeName, initiative: true, drawnOn: drawnOf(initiativeId), added: null, between: false },
    ...scope.diagramIds.map((d): ScopeItem => ({ kind: 'diagram', id: d, label: diagramName.get(d) ?? '', typeName: 'Diagram', initiative: false, drawnOn: [], added: null, between: false })),
    ...objectItems.sort(byName),
    ...relationshipItems.sort(byName),
  ];
}

/**
 * Adds objects and relationships to an initiative's scope directly (9.14), optionally with each
 * object's direct children as they are now. Their ends are not added with relationships. What is
 * already added is left as it is. Recorded in the initiative's history, without an event, since the
 * initiative itself does not change.
 */
export async function addInitiativeItems(tx: Tx, ctx: Ctx, workspaceId: string, initiativeId: string, i: InitiativeItemsInput) {
  await requireEditing(tx, workspaceId);
  await initiativeRow(tx, workspaceId, initiativeId);
  const objectIds = [...new Set(i.objectIds ?? [])];
  const relationshipIds = [...new Set(i.relationshipIds ?? [])];
  const { rows: objects } = await tx.query('SELECT id, name FROM app.objects WHERE workspace_id = $1 AND id = ANY($2::uuid[])', [workspaceId, objectIds]);
  if (objects.length !== objectIds.length) throw invalid('Some of those objects are not in this workspace', [{ field: 'objectIds', message: 'Choose objects in this workspace' }]);
  const { rows: rels } = await tx.query(
    `SELECT r.id, s.name || ' ' || t.name || ' ' || g.name AS name FROM app.relationships r
     JOIN app.relationship_types t ON t.id = r.relationship_type_id JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id
     WHERE r.workspace_id = $1 AND r.id = ANY($2::uuid[])`,
    [workspaceId, relationshipIds],
  );
  if (rels.length !== relationshipIds.length) throw invalid('Some of those relationships are not in this workspace', [{ field: 'relationshipIds', message: 'Choose relationships in this workspace' }]);
  const { rows: children } = i.withChildren && objectIds.length
    ? await tx.query('SELECT id, name FROM app.objects WHERE workspace_id = $1 AND parent_id = ANY($2::uuid[])', [workspaceId, objectIds])
    : { rows: [] };
  const allObjects = [...new Map([...objects, ...children].filter((o) => o.id !== initiativeId).map((o) => [o.id as string, o.name as string]))];
  const { rows: inserted } = await tx.query(
    `INSERT INTO app.initiative_items (org_id, workspace_id, initiative_id, object_id, relationship_id, added_by)
     SELECT $1, $2, $3, x.object_id, x.relationship_id, $4 FROM jsonb_to_recordset($5::jsonb) AS x(object_id uuid, relationship_id uuid)
     ON CONFLICT DO NOTHING RETURNING coalesce(object_id, relationship_id) AS id`,
    [ctx.orgId, workspaceId, initiativeId, ctx.userId, JSON.stringify([
      ...allObjects.map(([id]) => ({ object_id: id, relationship_id: null })),
      ...rels.map((r) => ({ object_id: null, relationship_id: r.id })),
    ])],
  );
  const names = new Map<string, string>([...allObjects, ...rels.map((r) => [r.id as string, r.name as string] as const)]);
  const addedNames = inserted.map((r) => names.get(r.id) ?? '').sort((a, b) => a.localeCompare(b));
  if (addedNames.length) await recordChange(tx, ctx, { kind: 'object', id: initiativeId, workspaceId, action: 'updated', before: {}, after: { scopeAdded: addedNames }, emit: false });
  return { added: inserted.length };
}

/** Takes an item that was added directly back out of an initiative's scope (9.15). Drawn items leave by being taken off their diagram. */
export async function removeInitiativeItem(tx: Tx, ctx: Ctx, workspaceId: string, initiativeId: string, itemId: string) {
  await requireEditing(tx, workspaceId);
  await initiativeRow(tx, workspaceId, initiativeId);
  const { rows: [gone] } = await tx.query(
    'DELETE FROM app.initiative_items WHERE id = $1 AND initiative_id = $2 RETURNING object_id, relationship_id', [itemId, initiativeId],
  );
  if (!gone) throw notFound('Scope item');
  const { rows: [named] } = await withArchived(tx, () => tx.query(
    gone.object_id
      ? 'SELECT name FROM app.objects WHERE id = $1'
      : `SELECT s.name || ' ' || t.name || ' ' || g.name AS name FROM app.relationships r JOIN app.relationship_types t ON t.id = r.relationship_type_id
         JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id WHERE r.id = $1`,
    [gone.object_id ?? gone.relationship_id],
  ));
  await recordChange(tx, ctx, { kind: 'object', id: initiativeId, workspaceId, action: 'updated', before: { scopeRemoved: [named?.name ?? ''] }, after: {}, emit: false });
}

// ---- What differs from Live (9.3, 9.13)

/** What comparing needs to know, loaded once. */
interface Lookups {
  m: Metamodel;
  statusName: Map<string, string>;
  userName: Map<string, string>;
  domainName: Map<string, string>;
}

async function lookups(tx: Tx, editing: string, live: string): Promise<Lookups> {
  const m = await loadMetamodel(tx);
  const { rows: users } = await tx.query('SELECT u.id, u.display_name FROM app.org_members x JOIN app.users u ON u.id = x.user_id WHERE x.org_id = app.current_org()');
  const { rows: domains } = await tx.query('SELECT id, name FROM app.domains WHERE workspace_id = ANY($1::uuid[])', [[editing, live]]);
  return {
    m,
    statusName: new Map(m.objectTypes.flatMap((t) => t.statuses.map((s) => [s.id, s.name] as const))),
    userName: new Map(users.map((u) => [u.id, u.display_name])),
    domainName: new Map(domains.map((d) => [d.id, d.name])),
  };
}

/** Editing ids that have a Live copy still in Live, with that copy's id and both names. */
async function liveCopies(tx: Tx, table: 'objects' | 'relationships', ids: string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const { rows } = await tx.query(
    `SELECT e.id, e.live_id FROM app.${table} e JOIN app.${table} l ON l.id = e.live_id WHERE e.id = ANY($1::uuid[])`, [ids],
  );
  return new Map(rows.map((r) => [r.id as string, r.live_id as string]));
}

async function namesOf(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const { rows } = await withArchived(tx, () => tx.query('SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[])', [ids]));
  return new Map(rows.map((r) => [r.id as string, r.name as string]));
}

const text = (v: unknown): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.length ? v.map((x) => String(x)).join(', ') : null;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

/** Attribute values, by attribute, with references and users shown by name. */
function attributeFields(defs: AttributeDef[], live: Record<string, unknown>, editing: Record<string, unknown>, toLive: (id: unknown) => unknown, names: Map<string, string>, users: Map<string, string>): ChangedField[] {
  const out: ChangedField[] = [];
  const keys = [...new Set([...defs.map((d) => d.key), ...Object.keys(live), ...Object.keys(editing)])];
  for (const key of keys) {
    const def = defs.find((d) => d.key === key);
    const lv = live[key] ?? null;
    const ev = editing[key] ?? null;
    const isRef = def?.type === 'reference';
    if (stable(lv) === stable(isRef ? toLive(ev) : ev)) continue;
    const show = (v: unknown) => (v === null ? null : isRef ? names.get(String(v)) ?? null : def?.type === 'user' ? users.get(String(v)) ?? null : text(v));
    out.push({ label: def?.name ?? key, live: show(lv), editing: show(ev) });
  }
  return out;
}

const mapped = (map: Map<string, string>) => (id: unknown): unknown => (id === null || id === undefined ? null : map.get(String(id)) ?? `new:${String(id)}`);

interface Compared { item: ChangeItem; e: any; l: any | null }

/**
 * Objects in the editing workspace that are new or differ from their Live copy. Only those whose
 * version has moved since Live last matched them are compared in full, so this stays quick on a
 * large workspace. An item that has changed back to what Live holds is not listed.
 */
async function compareObjects(tx: Tx, k: Lookups, editing: string, live: string, f: { ids?: string[]; excluding?: string[]; limit: number; lock?: boolean; types?: CatalogueTypeFilter }): Promise<Compared[]> {
  const params: unknown[] = [editing, f.ids ?? null, f.excluding ?? [], f.limit];
  const byType = f.types ? await objectTypeClauses(tx, f.types, params, 'e') : '';
  const { rows } = await tx.query(
    `SELECT e.* FROM app.objects e LEFT JOIN app.objects l ON l.id = e.live_id
     WHERE e.workspace_id = $1 AND ($2::uuid[] IS NULL OR e.id = ANY($2::uuid[])) AND NOT (e.id = ANY($3::uuid[]))
       AND (l.id IS NULL OR e.synced_version IS DISTINCT FROM e.version)${byType}
     ORDER BY lower(e.name), e.id LIMIT $4 ${f.lock ? 'FOR SHARE OF e' : ''}`,
    params,
  );
  if (rows.length === 0) return [];
  const { rows: lives } = await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[]) AND workspace_id = $2', [rows.map((r) => r.live_id).filter(Boolean), live]);
  const liveById = new Map(lives.map((l) => [l.id as string, l]));
  const types = new Map(k.m.objectTypes.map((t) => [t.id, t]));
  const refsOf = (o: any) => {
    const defs = types.get(o.object_type_id)?.attributes ?? [];
    return [o.parent_id, ...defs.filter((d) => d.type === 'reference').map((d) => o.attributes[d.key])].filter((v) => typeof v === 'string') as string[];
  };
  const toLiveMap = await liveCopies(tx, 'objects', [...new Set(rows.flatMap(refsOf))]);
  const toLive = mapped(toLiveMap);
  const names = await namesOf(tx, [...new Set([...rows.flatMap(refsOf), ...lives.flatMap(refsOf)])]);
  const out: Compared[] = [];
  for (const e of rows) {
    const l = liveById.get(e.live_id) ?? null;
    const type = types.get(e.object_type_id);
    const base = { kind: 'object' as const, id: e.id, liveId: l?.id ?? null, label: e.name, typeName: type?.name ?? '', changedBy: null, changedAt: null, diagramId: null };
    if (!l) { out.push({ item: { ...base, change: 'new', fields: [] }, e, l }); continue; }
    const fields: ChangedField[] = [];
    const add = (label: string, lv: unknown, ev: unknown, lt: string | null, et: string | null) => { if (stable(lv) !== stable(ev)) fields.push({ label, live: lt, editing: et }); };
    add('Name', l.name, e.name, l.name, e.name);
    add('Status', l.status_id, e.status_id, k.statusName.get(l.status_id) ?? null, k.statusName.get(e.status_id) ?? null);
    add('Parent', l.parent_id, toLive(e.parent_id), names.get(l.parent_id) ?? null, names.get(e.parent_id) ?? null);
    const ld = k.domainName.get(l.domain_id) ?? null;
    const ed = k.domainName.get(e.domain_id) ?? null;
    add('Domain', ld?.toLowerCase() ?? null, ed?.toLowerCase() ?? null, ld, ed);
    add('Links', l.links, e.links, text((l.links ?? []).map((x: any) => x.label)), text((e.links ?? []).map((x: any) => x.label)));
    fields.push(...attributeFields(type?.attributes ?? [], l.attributes, e.attributes, toLive, names, k.userName));
    if (fields.length) out.push({ item: { ...base, change: 'changed', fields }, e, l });
  }
  return out;
}

async function compareRelationships(tx: Tx, k: Lookups, editing: string, live: string, f: { ids?: string[]; excluding?: string[]; limit: number; lock?: boolean; types?: CatalogueTypeFilter }): Promise<Compared[]> {
  const params: unknown[] = [editing, f.ids ?? null, f.excluding ?? [], f.limit];
  const byType = f.types ? await relationshipTypeClauses(tx, f.types, params, 'e') : '';
  const { rows } = await tx.query(
    `SELECT e.* FROM app.relationships e LEFT JOIN app.relationships l ON l.id = e.live_id
     WHERE e.workspace_id = $1 AND ($2::uuid[] IS NULL OR e.id = ANY($2::uuid[])) AND NOT (e.id = ANY($3::uuid[]))
       AND (l.id IS NULL OR e.synced_version IS DISTINCT FROM e.version)${byType}
     ORDER BY e.created_at, e.id LIMIT $4 ${f.lock ? 'FOR SHARE OF e' : ''}`,
    params,
  );
  if (rows.length === 0) return [];
  const { rows: lives } = await tx.query('SELECT * FROM app.relationships WHERE id = ANY($1::uuid[]) AND workspace_id = $2', [rows.map((r) => r.live_id).filter(Boolean), live]);
  const liveById = new Map(lives.map((l) => [l.id as string, l]));
  const types = new Map(k.m.relationshipTypes.map((t) => [t.id, t]));
  const refsOf = (r: any) => (types.get(r.relationship_type_id)?.attributes ?? []).filter((d) => d.type === 'reference').map((d) => r.attributes[d.key]).filter((v) => typeof v === 'string') as string[];
  const toLive = mapped(await liveCopies(tx, 'objects', [...new Set(rows.flatMap(refsOf))]));
  const names = await namesOf(tx, [...new Set([...rows.flatMap((r) => [r.source_id, r.target_id, ...refsOf(r)]), ...lives.flatMap(refsOf)])]);
  const out: Compared[] = [];
  for (const e of rows) {
    const l = liveById.get(e.live_id) ?? null;
    const type = types.get(e.relationship_type_id);
    const base = {
      kind: 'relationship' as const, id: e.id, liveId: l?.id ?? null, label: `${names.get(e.source_id) ?? ''} ${type?.name ?? ''} ${names.get(e.target_id) ?? ''}`,
      typeName: type?.name ?? '', changedBy: null, changedAt: null, diagramId: null,
    };
    if (!l) { out.push({ item: { ...base, change: 'new', fields: [] }, e, l }); continue; }
    const fields: ChangedField[] = [];
    // A label cleared shows the type's name, so that is what is compared and shown (3.37).
    if ((l.label ?? null) !== (e.label ?? null)) fields.push({ label: 'Label', live: l.label ?? type?.name ?? null, editing: e.label ?? type?.name ?? null });
    fields.push(...attributeFields(type?.attributes ?? [], l.attributes, e.attributes, toLive, names, k.userName));
    if (fields.length) out.push({ item: { ...base, change: 'changed', fields }, e, l });
  }
  return out;
}

/** A diagram's content with every id it names in Live's terms, so that a copy and its original compare. */
async function diagramContent(tx: Tx, d: any, map?: (id: string) => string) {
  const m = map ?? ((id: string) => id);
  const { rows: elements } = await tx.query('SELECT object_id, x, y, width, height FROM app.diagram_elements WHERE diagram_id = $1', [d.id]);
  const { rows: edges } = await tx.query('SELECT relationship_id FROM app.diagram_edges WHERE diagram_id = $1', [d.id]);
  const { rows: connectors } = await tx.query('SELECT relationship_id FROM app.diagram_connectors WHERE diagram_id = $1', [d.id]);
  return {
    elements: elements.map((e) => ({ objectId: m(e.object_id), x: e.x, y: e.y, width: e.width, height: e.height })).sort((a, b) => a.objectId.localeCompare(b.objectId)),
    edges: edges.map((e) => m(e.relationship_id)).sort(),
    connectors: connectors.map((e) => m(e.relationship_id)).sort(),
  };
}

interface ComparedDiagram { item: ChangeItem; e: any; l: any | null }

async function compareDiagrams(tx: Tx, k: Lookups, live: string, diagramIds: string[], toLive: (id: string) => string): Promise<ComparedDiagram[]> {
  if (diagramIds.length === 0) return [];
  const { rows } = await tx.query('SELECT * FROM app.diagrams WHERE id = ANY($1::uuid[]) ORDER BY lower(name), id', [diagramIds]);
  const { rows: lives } = await tx.query('SELECT * FROM app.diagrams WHERE id = ANY($1::uuid[]) AND workspace_id = $2', [rows.map((r) => r.live_id).filter(Boolean), live]);
  const liveById = new Map(lives.map((l) => [l.id as string, l]));
  const typeName = new Map(k.m.diagramTypes.map((t) => [t.id, t.name]));
  const names = await namesOf(tx, [...rows, ...lives].map((d) => d.subject_object_id).filter(Boolean));
  const settingsMap = { get: (u: string) => toLive(u) } as unknown as Map<string, string>;
  const out: ComparedDiagram[] = [];
  for (const e of rows) {
    const l = liveById.get(e.live_id) ?? null;
    const base = { kind: 'diagram' as const, id: e.id, liveId: l?.id ?? null, label: e.name, typeName: typeName.get(e.diagram_type_id) ?? '', changedBy: null, changedAt: null, diagramId: e.id };
    if (!l) { out.push({ item: { ...base, change: 'new', fields: [] }, e, l }); continue; }
    const fields: ChangedField[] = [];
    const add = (label: string, lv: unknown, ev: unknown, lt: string | null, et: string | null) => { if (stable(lv) !== stable(ev)) fields.push({ label, live: lt, editing: et }); };
    add('Name', l.name, e.name, l.name, e.name);
    add('Description', l.description, e.description, text(l.description), text(e.description));
    add('Diagram type', l.diagram_type_id, e.diagram_type_id, typeName.get(l.diagram_type_id) ?? null, typeName.get(e.diagram_type_id) ?? null);
    add('Subject', l.subject_object_id, e.subject_object_id ? toLive(e.subject_object_id) : null, names.get(l.subject_object_id) ?? null, names.get(e.subject_object_id) ?? null);
    const ld = k.domainName.get(l.domain_id) ?? null;
    const ed = k.domainName.get(e.domain_id) ?? null;
    add('Domain', ld?.toLowerCase() ?? null, ed?.toLowerCase() ?? null, ld, ed);
    const [lc, ec] = [await diagramContent(tx, l), await diagramContent(tx, e, toLive)];
    add('Cards and layout', [lc.elements, l.settings], [ec.elements, remapIds(e.settings, settingsMap)], null, null);
    add('Lines', [lc.edges, lc.connectors], [ec.edges, ec.connectors], null, null);
    if (fields.length) out.push({ item: { ...base, change: 'changed', fields }, e, l });
  }
  return out;
}

/** Who last changed each item, and when, from the change log (9.3). */
async function lastChanges(tx: Tx, workspaceId: string, items: ChangeItem[]) {
  if (items.length === 0) return;
  const { rows } = await tx.query(
    `SELECT DISTINCT ON (c.entity_id) c.entity_id, c.occurred_at, u.display_name FROM app.change_log c LEFT JOIN app.users u ON u.id = c.actor_user_id
     WHERE c.workspace_id = $1 AND c.entity_id = ANY($2::uuid[]) ORDER BY c.entity_id, c.id DESC`,
    [workspaceId, items.map((i) => i.id)],
  );
  const by = new Map(rows.map((r) => [r.entity_id as string, r]));
  for (const i of items) {
    const r = by.get(i.id);
    if (r) { i.changedBy = r.display_name ?? null; i.changedAt = r.occurred_at; }
  }
}

/** The items in an initiative's scope that are new or differ from Live, with what promotion needs to write them. */
async function initiativeDiff(tx: Tx, editing: string, live: string, initiativeId: string, lock = false) {
  const k = await lookups(tx, editing, live);
  const scope = await scopeOf(tx, editing, initiativeId);
  const objects = await compareObjects(tx, k, editing, live, { ids: [...scope.objectIds], limit: 100_000, lock });
  const relationships = await compareRelationships(tx, k, editing, live, { ids: [...scope.relationshipIds], limit: 100_000, lock });
  const objectMap = await liveCopies(tx, 'objects', [...scope.objectIds]);
  const relationshipMap = await liveCopies(tx, 'relationships', [...scope.relationshipIds]);
  const toLive = (id: string) => objectMap.get(id) ?? relationshipMap.get(id) ?? id;
  const diagrams = await compareDiagrams(tx, k, live, scope.diagramIds, toLive);
  for (const c of objects) c.item.diagramId = scope.shownOn.get(c.e.id) ?? null;
  for (const c of relationships) c.item.diagramId = scope.shownOn.get(c.e.source_id) ?? scope.shownOn.get(c.e.target_id) ?? null;
  const items = [...objects, ...relationships, ...diagrams].map((c) => c.item);
  await lastChanges(tx, editing, items);
  return { scope, objects, relationships, diagrams, items, objectMap, relationshipMap };
}

export async function initiativeChanges(tx: Tx, workspaceId: string, initiativeId: string): Promise<ChangeList> {
  const { liveWorkspaceId } = await requireEditing(tx, workspaceId);
  await initiativeRow(tx, workspaceId, initiativeId);
  return { items: (await initiativeDiff(tx, workspaceId, liveWorkspaceId, initiativeId)).items, truncated: false };
}

const OUTSIDE_LIMIT = 500;

/**
 * Objects and relationships in the editing workspace that differ from Live and are in no
 * initiative's scope (9.13), including those archived here that Live still holds. Such changes
 * never reach Live on their own.
 */
export async function unpromotedChanges(tx: Tx, workspaceId: string, types: CatalogueTypeFilter = {}): Promise<ChangeList> {
  const { liveWorkspaceId: live } = await requireEditing(tx, workspaceId);
  const k = await lookups(tx, workspaceId, live);
  const scoped = await allScopes(tx, workspaceId);
  // Narrowed by the catalogue's tree before the limit, so a filtered list misses nothing that matches (4.10).
  const objects = await compareObjects(tx, k, workspaceId, live, { excluding: scoped.objectIds, limit: OUTSIDE_LIMIT + 1, types });
  const relationships = await compareRelationships(tx, k, workspaceId, live, { excluding: scoped.relationshipIds, limit: OUTSIDE_LIMIT + 1, types });
  const objectParams: unknown[] = [workspaceId, OUTSIDE_LIMIT + 1];
  const objectsByType = await objectTypeClauses(tx, types, objectParams, 'e');
  const relationshipParams: unknown[] = [workspaceId, OUTSIDE_LIMIT + 1];
  const relationshipsByType = await relationshipTypeClauses(tx, types, relationshipParams, 'e');
  const archived = await withArchived(tx, async () => [
    ...(await tx.query(
      `SELECT 'object' AS kind, e.id, e.name AS label, t.name AS type_name, l.id AS live_id FROM app.objects e
         JOIN app.objects l ON l.id = e.live_id AND l.archive_id IS NULL JOIN app.object_types t ON t.id = e.object_type_id
         WHERE e.workspace_id = $1 AND e.archive_id IS NOT NULL${objectsByType}
       LIMIT $2`, objectParams)).rows,
    ...(await tx.query(
      `SELECT 'relationship' AS kind, e.id, s.name || ' ' || t.name || ' ' || g.name AS label, t.name AS type_name, l.id AS live_id FROM app.relationships e
         JOIN app.relationships l ON l.id = e.live_id AND l.archive_id IS NULL JOIN app.relationship_types t ON t.id = e.relationship_type_id
         JOIN app.objects s ON s.id = e.source_id JOIN app.objects g ON g.id = e.target_id
         WHERE e.workspace_id = $1 AND e.archive_id IS NOT NULL${relationshipsByType}
       LIMIT $2`, relationshipParams)).rows,
  ]);
  const items: ChangeItem[] = [
    ...objects.map((c) => c.item), ...relationships.map((c) => c.item),
    ...archived.map((a): ChangeItem => ({ kind: a.kind, id: a.id, liveId: a.live_id, label: a.label, typeName: a.type_name, change: 'archived', fields: [], changedBy: null, changedAt: null, diagramId: null })),
  ];
  const listed = items.slice(0, OUTSIDE_LIMIT);
  await lastChanges(tx, workspaceId, listed);
  return { items: listed, truncated: items.length > OUTSIDE_LIMIT || objects.length > OUTSIDE_LIMIT || relationships.length > OUTSIDE_LIMIT };
}

// ---- Promotion (9.4, 9.5, 9.11, 9.12)

/**
 * Writes everything in an initiative's change list to Live in one step (9.4). New items are created
 * in Live, and items already there take the editing workspace's values, whichever initiative made
 * them (9.11). Nothing in Live is archived. If anything breaks the metamodel, the transaction is
 * rolled back, so nothing is promoted, and every reason found is given.
 */
export async function promote(tx: Tx, ctxIn: Ctx, workspaceId: string, initiativeId: string): Promise<Promotion> {
  const ctx: Ctx = { ...ctxIn, route: 'promotion' };
  const { liveWorkspaceId: live } = await requireEditing(tx, workspaceId);
  // One promotion at a time in an organisation, so two cannot interleave their writes to Live.
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`promotion:${ctx.orgId}`]);
  const initiative = await initiativeRow(tx, workspaceId, initiativeId);
  const diff = await initiativeDiff(tx, workspaceId, live, initiativeId, true);
  if (diff.items.length === 0) throw conflict(`Nothing in ${initiative.name} differs from Live`);

  // Something an item points at must be in Live already, or be promoted with it.
  const promoting = new Set(diff.objects.map((c) => c.e.id as string));
  const k = await lookups(tx, workspaceId, live);
  const types = new Map(k.m.objectTypes.map((t) => [t.id, t]));
  const pointedAt = [
    ...diff.objects.flatMap((c) => [
      ...(c.e.parent_id ? [{ from: c.e.name as string, id: c.e.parent_id as string, how: 'sits inside' }] : []),
      ...(types.get(c.e.object_type_id)?.attributes ?? []).filter((d) => d.type === 'reference' && typeof c.e.attributes[d.key] === 'string')
        .map((d) => ({ from: c.e.name as string, id: c.e.attributes[d.key] as string, how: `refers through ${d.name} to` })),
    ]),
    // A relationship added directly comes without its ends (9.14), so they must be in Live or promoted with it.
    ...diff.relationships.flatMap((c) => [c.e.source_id as string, c.e.target_id as string].map((id) => ({ from: c.item.label, id, how: 'joins' }))),
  ];
  const inLive = await liveCopies(tx, 'objects', [...new Set(pointedAt.map((p) => p.id))]);
  const missing = pointedAt.filter((p) => !inLive.has(p.id) && !promoting.has(p.id));
  if (missing.length) {
    const names = await namesOf(tx, missing.map((p) => p.id));
    const reasons = missing.map((p) => `${p.from} ${p.how} ${names.get(p.id) ?? 'an object'}, which is not in Live. Add it to this initiative, or draw it on one of its diagrams`);
    throw invalid(`Nothing was promoted. ${reasons[0]}`, reasons.map((message) => ({ field: 'scope', message })));
  }

  const errors: string[] = [];
  const attempt = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      errors.push(`${label}: ${e.message}`);
    }
  };

  const promotion = await withLiveWrites(tx, async () => {
    // Domains are matched by their copy, then by name, and created in Live if neither finds one.
    const domainIds = [...new Set([...diff.objects.map((c) => c.e.domain_id), ...diff.diagrams.map((c) => c.e.domain_id)].filter(Boolean))] as string[];
    const domainMap = new Map<string, string>();
    for (const id of domainIds) {
      const { rows: [d] } = await tx.query(
        `SELECT d.id, d.name, l.id AS live_id FROM app.domains d LEFT JOIN app.domains l ON l.id = d.live_id AND l.workspace_id = $2 WHERE d.id = $1`, [id, live],
      );
      let liveId: string | null = d.live_id;
      if (!liveId) {
        const { rows: [same] } = await tx.query('SELECT id FROM app.domains WHERE workspace_id = $1 AND lower(name) = lower($2)', [live, d.name]);
        liveId = same?.id ?? (await tx.query('INSERT INTO app.domains (org_id, workspace_id, name) VALUES ($1, $2, $3) RETURNING id', [ctx.orgId, live, d.name])).rows[0].id;
        await tx.query('UPDATE app.domains SET live_id = $2 WHERE id = $1', [d.id, liveId]);
      }
      domainMap.set(id, liveId!);
    }

    // Every new object gets its Live id first, so objects can point at each other in any order.
    const objectMap = new Map([...inLive, ...diff.objectMap]);
    for (const c of diff.objects) {
      if (c.l) continue;
      const liveId = await insertPromotedObject(tx, ctx, live, { objectTypeId: c.e.object_type_id, name: c.e.name });
      await tx.query('UPDATE app.objects SET live_id = $2 WHERE id = $1', [c.e.id, liveId]);
      objectMap.set(c.e.id, liveId);
      c.item.liveId = liveId;
    }
    const toLive = (id: string | null) => (id ? objectMap.get(id) ?? null : null);
    const liveAttributes = (defs: AttributeDef[], attributes: Record<string, unknown>) => Object.fromEntries(Object.entries(attributes)
      .map(([key, v]) => [key, defs.find((d) => d.key === key)?.type === 'reference' && typeof v === 'string' ? toLive(v) : v]));

    for (const c of diff.objects) {
      await attempt(c.e.name, () => writePromotedObject(tx, ctx, live, objectMap.get(c.e.id)!, !c.l, {
        name: c.e.name, statusId: c.e.status_id, attributes: liveAttributes(types.get(c.e.object_type_id)?.attributes ?? [], c.e.attributes),
        parentId: toLive(c.e.parent_id), domainId: c.e.domain_id ? domainMap.get(c.e.domain_id) ?? null : null, links: c.e.links,
      }));
    }

    const relationshipTypes = new Map(k.m.relationshipTypes.map((t) => [t.id, t]));
    const relationshipMap = new Map(diff.relationshipMap);
    for (const c of diff.relationships) {
      const attributes = liveAttributes(relationshipTypes.get(c.e.relationship_type_id)?.attributes ?? [], c.e.attributes);
      const [sourceId, targetId] = [toLive(c.e.source_id), toLive(c.e.target_id)];
      await attempt(c.item.label, async () => {
        // Live may already hold the same relationship without the two being matched: it was deleted
        // here and drawn again, so the match sits on the archived row. Then it is that one.
        const { rows: [same] } = c.l ? { rows: [c.l] } : await tx.query(
          'SELECT * FROM app.relationships WHERE workspace_id = $1 AND relationship_type_id = $2 AND source_id = $3 AND target_id = $4', [live, c.e.relationship_type_id, sourceId, targetId],
        );
        const r = same
          ? await updateRelationship(tx, ctx, live, same.id, { version: same.version, attributes, label: c.e.label ?? null })
          : await createRelationship(tx, ctx, live, { relationshipTypeId: c.e.relationship_type_id, sourceId: sourceId!, targetId: targetId!, attributes, label: c.e.label ?? null });
        if (!c.l) {
          // The match moves to the drawn row, so 9.13 stops listing the archived one as differing.
          await withArchived(tx, () => tx.query('UPDATE app.relationships SET live_id = NULL WHERE workspace_id = $1 AND live_id = $2 AND id <> $3', [workspaceId, r.id, c.e.id]));
          await tx.query('UPDATE app.relationships SET live_id = $2 WHERE id = $1', [c.e.id, r.id]);
        }
        relationshipMap.set(c.e.id, r.id);
        c.item.liveId = r.id;
      });
    }

    if (errors.length) {
      throw invalid(`Nothing was promoted, because ${errors.length === 1 ? 'one item breaks' : `${errors.length} items break`} the metamodel. ${errors[0]}`, errors.map((message) => ({ field: 'items', message })));
    }

    // A diagram replaces its Live copy, keeping its id, so share links and open viewers keep working.
    const anyToLive = (id: string) => objectMap.get(id) ?? relationshipMap.get(id) ?? id;
    const settingsMap = { get: (u: string) => anyToLive(u) } as unknown as Map<string, string>;
    // An object is the subject of one Live diagram at most (3.33). The diagrams promoted let go of theirs
    // first, so that a subject can move between two of them, and one still held by another Live diagram is refused.
    await tx.query('UPDATE app.diagrams SET subject_object_id = NULL WHERE id = ANY($1::uuid[])', [diff.diagrams.flatMap((c) => (c.l ? [c.l.id] : []))]);
    for (const c of diff.diagrams) {
      const liveSubject = c.e.subject_object_id ? toLive(c.e.subject_object_id) : null;
      if (liveSubject) {
        const { rows: [holder] } = await tx.query(
          'SELECT d.name, o.name AS subject FROM app.diagrams d JOIN app.objects o ON o.id = d.subject_object_id WHERE d.workspace_id = $1 AND d.subject_object_id = $2 AND d.id IS DISTINCT FROM $3::uuid',
          [live, liveSubject, c.l?.id ?? null],
        );
        if (holder) throw conflict(`Nothing was promoted, because ${holder.subject} is already the subject of the Live diagram ${holder.name}, and an object can be the subject of one diagram. Include that diagram in the initiative, or take its subject off first`);
      }
      const values = [
        c.e.diagram_type_id, c.e.subject_object_id ? toLive(c.e.subject_object_id) : null, c.e.name, c.e.description,
        JSON.stringify(remapIds(c.e.settings, settingsMap)), c.e.domain_id ? domainMap.get(c.e.domain_id) ?? null : null,
      ];
      let liveId: string;
      if (c.l) {
        liveId = c.l.id;
        await tx.query(
          `UPDATE app.diagrams SET diagram_type_id = $2, subject_object_id = $3, name = $4, description = $5, settings = $6, domain_id = $7, version = version + 1, updated_at = now() WHERE id = $1`,
          [liveId, ...values],
        );
        for (const table of ['diagram_elements', 'diagram_edges', 'diagram_connectors']) await tx.query(`DELETE FROM app.${table} WHERE diagram_id = $1`, [liveId]);
      } else {
        liveId = (await tx.query(
          `INSERT INTO app.diagrams (org_id, workspace_id, diagram_type_id, subject_object_id, name, description, settings, domain_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [ctx.orgId, live, ...values],
        )).rows[0].id;
        await tx.query('UPDATE app.diagrams SET live_id = $2 WHERE id = $1', [c.e.id, liveId]);
        c.item.liveId = liveId;
      }
      await tx.query(
        `INSERT INTO app.diagram_elements (org_id, diagram_id, object_id, x, y, width, height)
         SELECT e.org_id, $2, x.live, e.x, e.y, e.width, e.height FROM app.diagram_elements e
         JOIN jsonb_to_recordset($3::jsonb) AS x(editing uuid, live uuid) ON x.editing = e.object_id WHERE e.diagram_id = $1`,
        [c.e.id, liveId, JSON.stringify([...objectMap].map(([editing, l]) => ({ editing, live: l })))],
      );
      for (const table of ['diagram_edges', 'diagram_connectors']) {
        await tx.query(
          `INSERT INTO app.${table} (org_id, diagram_id, relationship_id)
           SELECT e.org_id, $2, x.live FROM app.${table} e JOIN jsonb_to_recordset($3::jsonb) AS x(editing uuid, live uuid) ON x.editing = e.relationship_id WHERE e.diagram_id = $1`,
          [c.e.id, liveId, JSON.stringify([...relationshipMap].map(([editing, l]) => ({ editing, live: l })))],
        );
      }
      await tx.query(
        `INSERT INTO app.diagram_contributors (org_id, diagram_id, user_id) SELECT org_id, $2, user_id FROM app.diagram_contributors WHERE diagram_id = $1 ON CONFLICT DO NOTHING`,
        [c.e.id, liveId],
      );
      const { rows: [after] } = await tx.query('SELECT * FROM app.diagrams WHERE id = $1', [liveId]);
      await recordChange(tx, ctx, c.l
        ? { kind: 'diagram', id: liveId, workspaceId: live, action: 'updated', before: toDiagram(c.l), after: toDiagram(after) }
        : { kind: 'diagram', id: liveId, workspaceId: live, action: 'created', after: toDiagram(after) });
    }

    // Live now matches these, until they change again (9.5).
    await tx.query('UPDATE app.objects SET synced_version = version WHERE id = ANY($1::uuid[])', [[...promoting]]);
    await tx.query('UPDATE app.relationships SET synced_version = version WHERE id = ANY($1::uuid[])', [diff.relationships.map((c) => c.e.id)]);

    const { rows: [p] } = await tx.query(
      `INSERT INTO app.promotions (org_id, workspace_id, initiative_id, promoted_by, correlation_id, summary) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [ctx.orgId, workspaceId, initiativeId, ctx.userId, ctx.correlationId, JSON.stringify({ items: diff.items })],
    );
    return p;
  });
  const { rows: [who] } = await tx.query('SELECT display_name FROM app.users WHERE id = $1', [ctx.userId]);
  return { id: promotion.id, promotedAt: promotion.promoted_at, promotedBy: who?.display_name ?? null, correlationId: promotion.correlation_id, items: diff.items };
}

/** Each promotion of an initiative, latest first, with who made it and what it wrote (9.5). */
export async function listPromotions(tx: Tx, workspaceId: string, initiativeId: string): Promise<Promotion[]> {
  await requireEditing(tx, workspaceId);
  await initiativeRow(tx, workspaceId, initiativeId);
  const { rows } = await tx.query(
    `SELECT p.*, u.display_name FROM app.promotions p LEFT JOIN app.users u ON u.id = p.promoted_by WHERE p.initiative_id = $1 ORDER BY p.promoted_at DESC, p.id`,
    [initiativeId],
  );
  return rows.map((p) => ({ id: p.id, promotedAt: p.promoted_at, promotedBy: p.display_name ?? null, correlationId: p.correlation_id, items: p.summary.items }));
}
