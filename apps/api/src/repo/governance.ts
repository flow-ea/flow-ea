import {
  familyOf, fingerprintOf, governanceKinds, governanceTaskInput, hasAccess, ACCESS, MAX_ITEMS_PER_TASK_RUN, proposal as proposalSchemas, targetOf,
  type AgentProposal, type FindingKind, type GovernanceEstimate, type GovernanceFinding, type GovernanceFindingQuery, type GovernanceFindings,
  type GovernanceProposal, type GovernanceTask, type Proposal, type ReviewRun, type RunStep, type TaskScope,
} from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import { withRollback, type Tx } from '../db.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import * as diagrams from './diagrams.js';
import { loadMetamodel } from './metamodel.js';
import * as model from './model.js';
import { refuseIfLive } from './promotion.js';
import * as reviews from './reviews.js';
import { Sql } from './sql.js';
import { objectTypeClauses } from './typeFilter.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Governance tasks (14.27 to 14.33): what people holding the governance role have the agent check, and
 * what it finds. Runs, their trace, sources and the month's limit are the reviews' own (reviews.ts). What
 * differs is here: a task covers objects or diagrams, needs no source, and its findings are shared by
 * everyone who governs, who may apply them whatever other roles they hold.
 */

// ---- Tasks (14.28, 14.29)

const taskNotFound = () => notFound('Governance task');

async function toTasks(tx: Tx, workspaceId: string, rows: any[]): Promise<GovernanceTask[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const { rows: sources } = await tx.query('SELECT task_id, source_id FROM app.governance_task_sources WHERE task_id = ANY($1::uuid[])', [ids]);
  const { rows: runs } = await tx.query(
    `SELECT DISTINCT ON (task_id) task_id, id, status, created_at FROM app.review_runs WHERE task_id = ANY($1::uuid[]) AND workspace_id = $2 ORDER BY task_id, created_at DESC`,
    [ids, workspaceId]);
  const { rows: open } = await tx.query(
    `SELECT f.task_id, count(*)::int AS n FROM app.findings f LEFT JOIN app.objects o ON o.id = f.object_id
     WHERE f.governance AND f.status = 'open' AND f.workspace_id = $2 AND f.task_id = ANY($1::uuid[]) AND (f.object_id IS NULL OR o.id IS NOT NULL) GROUP BY f.task_id`,
    [ids, workspaceId]);
  const chosenIds = (kind: TaskScope['kind']) => rows.flatMap((r) => (r.scope.kind === kind ? r.scope.ids as string[] : []));
  const { rows: named } = await tx.query(
    `SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[]) AND workspace_id = $3 UNION ALL SELECT id, name FROM app.diagrams WHERE id = ANY($2::uuid[]) AND workspace_id = $3`,
    [chosenIds('objects'), chosenIds('diagrams'), workspaceId]);
  const names = new Map(named.map((n) => [n.id as string, n.name as string]));
  return rows.map((r) => {
    const run = runs.find((x) => x.task_id === r.id);
    const scope = r.scope as TaskScope;
    return {
      id: r.id, name: r.name, instructions: r.instructions, scope, budget: Number(r.budget),
      sourceIds: sources.filter((s) => s.task_id === r.id).map((s) => s.source_id),
      chosen: scope.kind === 'objects' || scope.kind === 'diagrams' ? scope.ids.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! })) : [],
      createdBy: r.creator ?? null, updatedAt: r.updated_at,
      lastRun: run ? { id: run.id, status: run.status, createdAt: run.created_at } : null,
      openFindings: open.find((x) => x.task_id === r.id)?.n ?? 0,
    };
  });
}

// A task on chosen objects or diagrams belongs to their workspace. Any other applies in each.
const TASK_SELECT = `SELECT t.*, u.display_name AS creator FROM app.governance_tasks t LEFT JOIN app.users u ON u.id = t.created_by
  WHERE (t.workspace_id IS NULL OR t.workspace_id = $1)`;

export async function listTasks(tx: Tx, workspaceId: string): Promise<GovernanceTask[]> {
  await model.assertWorkspace(tx, workspaceId);
  const { rows } = await tx.query(`${TASK_SELECT} ORDER BY lower(t.name)`, [workspaceId]);
  return toTasks(tx, workspaceId, rows);
}

export async function getTask(tx: Tx, workspaceId: string, id: string): Promise<GovernanceTask> {
  await model.assertWorkspace(tx, workspaceId);
  const { rows } = await tx.query(`${TASK_SELECT} AND t.id = $2`, [workspaceId, id]);
  if (!rows[0]) throw taskNotFound();
  return (await toTasks(tx, workspaceId, rows))[0]!;
}

const SCOPE_TABLE = { object_types: 'object_types', objects: 'objects', diagram_types: 'diagram_types', diagrams: 'diagrams' } as const;
const SCOPE_NAME = { object_types: 'object type', objects: 'object', diagram_types: 'diagram type', diagrams: 'diagram' } as const;

async function checkScope(tx: Tx, workspaceId: string, scope: TaskScope): Promise<TaskScope> {
  if (scope.kind === 'all_objects' || scope.kind === 'all_diagrams') return scope;
  const ids = [...new Set(scope.ids)];
  const inWorkspace = scope.kind === 'objects' || scope.kind === 'diagrams';
  const { rows } = await tx.query(`SELECT id FROM app.${SCOPE_TABLE[scope.kind]} WHERE id = ANY($1::uuid[])${inWorkspace ? ' AND workspace_id = $2' : ''}`, inWorkspace ? [ids, workspaceId] : [ids]);
  if (rows.length !== ids.length) {
    const message = `A chosen ${SCOPE_NAME[scope.kind]} does not exist${inWorkspace ? ' in this workspace' : ''}`;
    throw invalid(message, [{ field: 'scope.ids', message }]);
  }
  return { ...scope, ids };
}

/** Saves a new task, or the one with this id, for whichever governance user is editing it: tasks are shared. */
async function saveTask(tx: Tx, ctx: Ctx, workspaceId: string, id: string | null, input: unknown): Promise<GovernanceTask> {
  const i = governanceTaskInput.parse(input);
  const before = id ? await getTask(tx, workspaceId, id) : null;
  if (!id) await model.assertWorkspace(tx, workspaceId);
  const scope = await checkScope(tx, workspaceId, i.scope);
  const { rows: sources } = await tx.query('SELECT id FROM app.sources WHERE id = ANY($1::uuid[])', [i.sourceIds]);
  if (sources.length !== i.sourceIds.length) throw invalid('A chosen source does not exist', [{ field: 'sourceIds', message: 'Choose sources that exist' }]);
  const own = scope.kind === 'objects' || scope.kind === 'diagrams' ? workspaceId : null;
  const { rows: [r] } = id
    ? await tx.query(
      'UPDATE app.governance_tasks SET name = $2, instructions = $3, scope = $4, budget = $5, workspace_id = $6, updated_at = now() WHERE id = $1 RETURNING id',
      [id, i.name, i.instructions, JSON.stringify(scope), i.budget, own])
    : await tx.query(
      'INSERT INTO app.governance_tasks (org_id, name, instructions, scope, budget, workspace_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
      [ctx.orgId, i.name, i.instructions, JSON.stringify(scope), i.budget, own, ctx.userId]);
  await tx.query('DELETE FROM app.governance_task_sources WHERE task_id = $1', [r.id]);
  for (const s of i.sourceIds) await tx.query('INSERT INTO app.governance_task_sources (org_id, task_id, source_id) VALUES ($1, $2, $3)', [ctx.orgId, r.id, s]);
  const after = { ...i, scope };
  await recordChange(tx, ctx, {
    kind: 'governance_task', id: r.id, action: id ? 'updated' : 'created',
    ...(before ? { before: { name: before.name, instructions: before.instructions, scope: before.scope, sourceIds: before.sourceIds, budget: before.budget } } : {}), after,
  });
  return getTask(tx, workspaceId, r.id);
}
export const createTask = (tx: Tx, ctx: Ctx, workspaceId: string, input: unknown) => saveTask(tx, ctx, workspaceId, null, input);
export const updateTask = (tx: Tx, ctx: Ctx, workspaceId: string, id: string, input: unknown) => saveTask(tx, ctx, workspaceId, id, input);

/** Deletes a task and stops its runs. What it found stays, to be applied or deleted. */
export async function deleteTask(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const { name, instructions, scope, sourceIds, budget } = await getTask(tx, workspaceId, id);
  await tx.query(`UPDATE app.review_runs SET status = 'cancelled', finished_at = now(), error = 'The task was deleted' WHERE task_id = $1 AND status IN ('queued', 'running')`, [id]);
  await tx.query('DELETE FROM app.governance_tasks WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'governance_task', id, action: 'deleted', before: { name, instructions, scope, sourceIds, budget } });
}

// ---- Runs (14.30)

/** The objects or diagrams a task covers now, those it has never checked first, then those it checked longest ago. */
async function itemsOf(tx: Tx, workspaceId: string, task: { id: string; scope: TaskScope }): Promise<{ ids: string[]; covered: number }> {
  const { scope } = task;
  const target = targetOf(scope.kind);
  const sql = new Sql();
  const workspace = sql.p(workspaceId);
  sql.add(`i.workspace_id = ${workspace}`);
  if (scope.kind === 'object_types') {
    const types = await model.typeNodes(tx);
    sql.add(`i.object_type_id = ANY(${sql.p([...new Set(scope.ids.flatMap((t) => familyOf(types, t)))])}::uuid[])`);
  } else if (scope.kind === 'diagram_types') sql.add(`i.diagram_type_id = ANY(${sql.p(scope.ids)}::uuid[])`);
  else if (scope.kind === 'objects' || scope.kind === 'diagrams') sql.add(`i.id = ANY(${sql.p(scope.ids)}::uuid[])`);
  const column = target === 'object' ? 'object_id' : 'diagram_id';
  const { rows } = await tx.query(
    `SELECT i.id, count(*) OVER ()::int AS covered FROM app.${target === 'object' ? 'objects' : 'diagrams'} i
     LEFT JOIN (SELECT s.${column} AS id, max(s.at) AS at FROM app.review_run_steps s JOIN app.review_runs r ON r.id = s.run_id
       WHERE r.task_id = ${sql.p(task.id)} AND r.workspace_id = ${workspace} AND s.kind = 'object' AND s.detail->>'done' = 'true' GROUP BY 1) last ON last.id = i.id
     WHERE ${sql.whereSql} ORDER BY last.at NULLS FIRST, lower(i.name), i.id LIMIT ${sql.p(MAX_ITEMS_PER_TASK_RUN)}`,
    sql.params,
  );
  return { ids: rows.map((r) => r.id as string), covered: rows[0]?.covered ?? 0 };
}

/** What running a task now may cost: the most at its budget, and an estimate from its earlier runs. */
export async function estimateTask(tx: Tx, workspaceId: string, id: string): Promise<GovernanceEstimate> {
  const task = await getTask(tx, workspaceId, id);
  const { ids, covered } = await itemsOf(tx, workspaceId, task);
  const { rows: [past] } = await tx.query('SELECT sum(cost) AS cost, sum(reviewed)::int AS checked FROM app.review_runs WHERE task_id = $1 AND reviewed > 0', [id]);
  const settings = await reviews.getReviewSettings(tx);
  const perItem = past?.checked ? Number(past.cost) / past.checked : null;
  return {
    covered, items: ids.length, budget: task.budget, maxCost: ids.length * task.budget,
    averagePerItem: perItem, estimatedCost: perItem === null ? null : perItem * ids.length,
    monthlyLimit: settings.monthlyLimit, spentThisMonth: settings.spentThisMonth,
  };
}

/** Queues a run for the agent worker. Only a person starts one, whose access it reads sources with (14.26). */
export async function runTask(tx: Tx, ctx: Ctx, workspaceId: string, id: string, i: { withoutUnconnected?: boolean | undefined }): Promise<ReviewRun> {
  const task = await getTask(tx, workspaceId, id);
  // Findings are applied where they were found, and Live changes only by promotion (8.9).
  await refuseIfLive(tx, workspaceId);
  await reviews.assertReviewsOn(tx);
  const { rows: [active] } = await tx.query(`SELECT 1 FROM app.review_runs WHERE task_id = $1 AND workspace_id = $2 AND status IN ('queued', 'running')`, [id, workspaceId]);
  if (active) throw conflict('This task is already running here. Wait for it to finish, or cancel it');
  let sourceIds = task.sourceIds;
  if (await reviews.assertConnected(tx, ctx, sourceIds, i.withoutUnconnected) !== null) {
    // Sources are optional, so a run without the ones I have not connected to simply does not have them.
    const { rows } = await tx.query(
      `SELECT s.id FROM app.sources s WHERE s.id = ANY($1::uuid[]) AND (s.sign_in <> 'person'
         OR EXISTS (SELECT 1 FROM app.source_connections c WHERE c.source_id = s.id AND c.user_id = $2 AND c.status = 'connected'))`, [sourceIds, ctx.userId]);
    sourceIds = rows.map((r) => r.id as string);
  }
  const target = targetOf(task.scope.kind);
  const { ids } = await itemsOf(tx, workspaceId, task);
  if (ids.length === 0) throw conflict(target === 'object' ? 'This task covers no objects in this workspace' : 'This task covers no diagrams in this workspace');
  const definition = { objectTypeIds: [], sourceIds, kinds: governanceKinds(target), budget: task.budget, instructions: task.instructions };
  const { rows: [r] } = await tx.query(
    `INSERT INTO app.review_runs (org_id, workspace_id, governance, task_id, review_name, definition, requested_by, object_ids, diagram_ids)
     VALUES ($1, $2, true, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [ctx.orgId, workspaceId, id, task.name, JSON.stringify(definition), ctx.userId, target === 'object' ? ids : [], target === 'diagram' ? ids : []],
  );
  return reviews.getRun(tx, r.id);
}

/** Every governance run in a workspace, whoever started it. */
export async function listRuns(tx: Tx, workspaceId: string, f: { limit: number; offset: number }): Promise<ReviewRun[]> {
  const { rows } = await tx.query(`${reviews.RUN_SELECT} WHERE x.workspace_id = $1 AND x.governance ORDER BY x.created_at DESC LIMIT $2 OFFSET $3`, [workspaceId, f.limit, f.offset]);
  return rows.map(reviews.toRun);
}

/** Checks that a run is a governance task's in this workspace, so that nobody's reviews are read or cancelled this way. */
export async function assertRun(tx: Tx, workspaceId: string, id: string) {
  const { rows: [r] } = await tx.query('SELECT 1 FROM app.review_runs WHERE id = $1 AND workspace_id = $2 AND governance', [id, workspaceId]);
  if (!r) throw notFound('Governance run');
}

// ---- Findings (14.31 to 14.33)

export async function listFindings(tx: Tx, workspaceId: string, f: Partial<GovernanceFindingQuery> & { id?: string; limit: number; offset: number }): Promise<GovernanceFindings> {
  const params: unknown[] = [workspaceId, f.id ?? null, f.status ?? null, f.taskId ?? null, f.kind ?? null];
  // The tree narrows by the object a finding is about, or else by its diagram's subject, as the list of diagrams does (3.16, 4.10).
  const byObject = await objectTypeClauses(tx, f, params, 's');
  // An archived object's findings are hidden with it, and come back if it is restored.
  const from = `FROM app.findings f
     LEFT JOIN app.objects o ON o.id = f.object_id LEFT JOIN app.diagrams d ON d.id = f.diagram_id
     LEFT JOIN app.objects s ON s.id = COALESCE(f.object_id, d.subject_object_id)
     LEFT JOIN app.governance_tasks t ON t.id = f.task_id LEFT JOIN app.users u ON u.id = f.closed_by LEFT JOIN app.users w ON w.id = f.owner_id
     WHERE f.governance AND f.workspace_id = $1 AND (f.object_id IS NULL OR o.id IS NOT NULL) AND ($2::uuid IS NULL OR f.id = $2)
       AND ($3::text IS NULL OR f.status = $3) AND ($4::uuid IS NULL OR f.task_id = $4) AND ($5::text IS NULL OR f.kind = $5)${byObject}`;
  const { rows: [{ total }] } = await tx.query(`SELECT count(*)::int AS total ${from}`, params);
  const { rows } = await tx.query(
    `SELECT f.*, o.name AS object_name, o.object_type_id, COALESCE(d.name, f.diagram_name) AS shown_diagram, t.name AS task_name, u.display_name AS closer
     ${from} ORDER BY f.created_at DESC, f.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  const evidence = await reviews.evidenceOf(tx, rows.map((r) => r.id));
  const items = rows.map((r): GovernanceFinding => {
    const ev = evidence.get(r.id) ?? [];
    return {
      id: r.id, workspaceId: r.workspace_id, objectId: r.object_id, objectName: r.object_name ?? null, objectTypeId: r.object_type_id ?? null,
      diagramId: r.diagram_id, diagramName: r.shown_diagram ?? null, taskId: r.task_id, taskName: r.task_name ?? null, runId: r.run_id,
      kind: r.kind, summary: r.summary, proposal: r.proposal, confidence: r.confidence === null ? null : Number(r.confidence),
      status: r.status, reason: r.reason, sourceCount: new Set(ev.map((e) => e.sourceId ?? e.sourceName)).size, authoritativeSourceId: null, owner: null,
      evidence: ev, createdAt: r.created_at, closedAt: r.closed_at, closedBy: r.closer ?? null,
    };
  });
  return { items, total };
}

/** An open governance finding, which anyone holding the governance role may act on, whoever ran the task (14.31). */
async function openFinding(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  if (!hasAccess(ctx.roles, ACCESS.governance)) throw new AppError(403, 'forbidden', 'Only people holding the governance role can do this');
  const { rows: [f] } = await tx.query('SELECT * FROM app.findings WHERE id = $1 AND workspace_id = $2 AND governance FOR UPDATE', [id, workspaceId]);
  if (!f) throw notFound('Finding');
  if (f.status !== 'open') throw conflict('This finding has already been dealt with');
  return f;
}

/** The finding after it was dealt with, or null where its object was archived with it. */
const afterwards = async (tx: Tx, workspaceId: string, id: string) => (await listFindings(tx, workspaceId, { id, limit: 1, offset: 0 })).items[0] ?? null;

/** Makes the change a finding proposes (14.32), by the same rules as any other edit. The governance role alone is enough. */
export async function applyFinding(tx: Tx, ctx: Ctx, workspaceId: string, id: string, input: reviews.FindingAcceptInput) {
  await reviews.applyFinding(tx, ctx, workspaceId, await openFinding(tx, ctx, workspaceId, id), input);
  return afterwards(tx, workspaceId, id);
}

/** Deletes a finding (14.33). It is remembered, so that the task does not raise it again while nothing has changed. */
export async function deleteFinding(tx: Tx, ctx: Ctx, workspaceId: string, id: string, reason: string | undefined) {
  await openFinding(tx, ctx, workspaceId, id);
  await reviews.closeFinding(tx, ctx, id, 'rejected', reason?.trim() || null);
  return afterwards(tx, workspaceId, id);
}

// ---- The agent's side (14.23, 14.30)

/** What an agent carrying out a task may ask of the API only during one. */
function assertGovernanceRun(run: reviews.AgentRun) {
  if (!run.governance) throw notFound('Governance run');
}

/** An object to check: what a review is told, when it last changed and which diagrams show it. */
export async function agentObjectContext(tx: Tx, run: reviews.AgentRun, objectId: string) {
  const context = await reviews.agentObjectContext(tx, run, objectId);
  const o = await model.getObject(tx, run.workspaceId, objectId);
  const { rows } = await tx.query(
    `SELECT d.id, d.name FROM app.diagrams d WHERE d.workspace_id = $2 AND (d.subject_object_id = $1 OR EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = d.id AND e.object_id = $1))
     ORDER BY d.updated_at DESC LIMIT 20`, [objectId, run.workspaceId]);
  return { ...context, createdAt: o.createdAt, updatedAt: o.updatedAt, diagrams: rows as { id: string; name: string }[] };
}

/** How much of a large diagram the agent is told. It can read any object on it by id. */
const MAX_DRAWN_OBJECTS = 300;
const MAX_DRAWN_RELATIONSHIPS = 500;

/**
 * A diagram as the agent sees it, to judge whether it is still relevant, current and useful: what it is for,
 * how recently it changed and how much it is used, what it draws and when that changed, what it drew that
 * has been archived since, and which other diagrams show much of the same and might replace it.
 */
async function describeDiagram(tx: Tx, workspaceId: string, id: string) {
  const m = await loadMetamodel(tx);
  const full = await diagrams.loadDiagram(tx, workspaceId, id);
  const { diagram: d } = full;
  const type = m.diagramTypes.find((t) => t.id === d.diagramTypeId);
  const typeOf = new Map(m.objectTypes.map((t) => [t.id, t]));
  const relationshipName = new Map(m.relationshipTypes.map((r) => [r.id, r.name]));
  const drawn = [...full.objects, ...full.connectorObjects];
  const nameOf = new Map(drawn.map((o) => [o.id as string, o.name as string]));
  const { rows: people } = await tx.query(
    'SELECT u.display_name AS name FROM app.diagram_contributors c JOIN app.users u ON u.id = c.user_id WHERE c.diagram_id = $1 ORDER BY 1 LIMIT 20', [id]);
  // Archiving takes an object off its diagrams and keeps in the archive which they were (2.15).
  const { rows: archived } = await tx.query(
    `SELECT a.label AS name, a.archived_at AS at FROM app.archives a WHERE a.workspace_id = $2 AND a.root_kind = 'object'
       AND a.snapshot->'elements' @> jsonb_build_array(jsonb_build_object('diagram_id', $1::text)) ORDER BY a.archived_at DESC LIMIT 50`, [id, workspaceId]);
  const { rows: similar } = await tx.query(
    `SELECT d.id, d.name, t.name AS type, d.updated_at AS "updatedAt", d.view_count AS views, count(*)::int AS "sharedObjects",
       (SELECT count(*)::int FROM app.diagram_elements x JOIN app.objects o ON o.id = x.object_id WHERE x.diagram_id = d.id) AS objects
     FROM app.diagram_elements mine JOIN app.diagram_elements e ON e.object_id = mine.object_id AND e.diagram_id <> mine.diagram_id
       JOIN app.objects shown ON shown.id = mine.object_id
       JOIN app.diagrams d ON d.id = e.diagram_id JOIN app.diagram_types t ON t.id = d.diagram_type_id
     WHERE mine.diagram_id = $1 AND d.workspace_id = $2 GROUP BY d.id, t.name ORDER BY count(*) DESC, d.updated_at DESC LIMIT 10`, [id, workspaceId]);
  const axis = (typeId: string) => typeOf.get(typeId)?.pluralName ?? 'unknown';
  return {
    id: d.id, name: d.name, description: d.description, type: type?.name ?? '', drawnAs: type?.renderer ?? 'graph',
    shows: d.settings.matrix ? `${axis(d.settings.matrix.rowTypeId)} by ${axis(d.settings.matrix.columnTypeId)}` : d.settings.catalogue ? axis(d.settings.catalogue.objectTypeId) : null,
    subject: full.subject ? { id: full.subject.id, name: full.subject.name, type: typeOf.get(full.subject.objectTypeId)?.name ?? '' } : null,
    createdAt: d.createdAt, updatedAt: d.updatedAt, views: d.views, edits: d.edits, pinned: d.pinned, contributors: people.map((p) => p.name as string),
    objectCount: drawn.length,
    objects: drawn.slice(0, MAX_DRAWN_OBJECTS).map((o) => {
      const t = typeOf.get(o.objectTypeId);
      return { id: o.id as string, name: o.name as string, type: t?.name ?? '', status: t?.statuses.find((s) => s.id === o.statusId)?.name ?? null, updatedAt: o.updatedAt };
    }),
    relationships: full.relationships.slice(0, MAX_DRAWN_RELATIONSHIPS).map((r) => ({
      from: nameOf.get(r.sourceId) ?? r.sourceId, relationship: relationshipName.get(r.relationshipTypeId) ?? 'related to', to: nameOf.get(r.targetId) ?? r.targetId,
    })),
    archivedSince: archived.map((a) => a.name as string),
    similar: similar as { id: string; name: string; type: string; updatedAt: string; views: number; sharedObjects: number; objects: number }[],
  };
}
export type DescribedDiagram = Awaited<ReturnType<typeof describeDiagram>>;

export async function agentDiagramContext(tx: Tx, run: reviews.AgentRun, diagramId: string) {
  assertGovernanceRun(run);
  if (!run.diagramIds.includes(diagramId)) throw notFound('Diagram');
  const { rows: findings } = await tx.query(
    `SELECT kind, summary, status, reason, proposal->>'topic' AS topic FROM app.findings WHERE diagram_id = $1 AND task_id IS NOT DISTINCT FROM $2 AND status IN ('open', 'rejected') ORDER BY created_at DESC LIMIT 50`,
    [diagramId, run.taskId]);
  return { diagram: await describeDiagram(tx, run.workspaceId, diagramId), findings: findings as { kind: string; summary: string; status: string; reason: string | null; topic: string | null }[] };
}

/** Another diagram in the run's workspace, to compare with. Never one in another workspace. */
export async function agentOtherDiagram(tx: Tx, run: reviews.AgentRun, id: string) {
  assertGovernanceRun(run);
  return describeDiagram(tx, run.workspaceId, id);
}

/**
 * After an object or diagram is checked: counts it, and closes what this task found on it before and did not
 * find again, as a newer review does (14.21). Other tasks' findings are untouched. A check stopped by its
 * budget closes nothing.
 */
export async function itemDone(tx: Tx, ctx: Ctx, run: reviews.AgentRun, item: { objectId?: string; diagramId?: string }, input: { completed: boolean }) {
  assertGovernanceRun(run);
  await tx.query('UPDATE app.review_runs SET reviewed = reviewed + 1 WHERE id = $1', [run.id]);
  await reviews.insertSteps(tx, run, [{ kind: 'object', ...item, detail: { done: true, completed: input.completed } }]);
  if (!input.completed) return;
  const { rows: stale } = await tx.query(
    `SELECT f.id FROM app.findings f WHERE f.governance AND f.workspace_id = $1 AND f.task_id = $2 AND f.status = 'open'
       AND ${item.diagramId ? 'f.diagram_id = $4' : 'f.object_id = $4 AND f.diagram_id IS NULL'}
       AND f.id::text NOT IN (SELECT s.detail->>'findingId' FROM app.review_run_steps s WHERE s.run_id = $3 AND s.kind = 'finding' AND s.detail ? 'findingId')`,
    [run.workspaceId, run.taskId, run.id, item.diagramId ?? item.objectId],
  );
  for (const f of stale) await reviews.closeFinding(tx, ctx, f.id, 'outdated', 'A later run of the task no longer found this');
}

type Subject = { objectId: string | null; diagramId: string | null; diagramName: string | null; version: number };
type Resolved = Omit<reviews.Resolved, 'kind'> & { kind: FindingKind; objectId: string | null };

/** An object drawn on the diagram being checked, as the agent names it. */
function drawnObject(full: Awaited<ReturnType<typeof diagrams.loadDiagram>>, ref: string) {
  const r = ref.trim().toLowerCase();
  const all = [...full.objects, ...full.connectorObjects, ...(full.subject ? [full.subject] : [])];
  const byId = all.find((o) => o.id === ref.trim());
  if (byId) return byId;
  const named = all.filter((o, n) => o.name.toLowerCase() === r && all.findIndex((x) => x.id === o.id) === n);
  if (named.length > 1) throw reviews.refuse(`More than one object on this diagram is called ${ref}. Use its id`);
  if (!named[0]) throw reviews.refuse(`There is no object ${ref} on this diagram`);
  return named[0];
}

/** Tries a change to the diagram and undoes it, so that a finding nobody could apply is never stored. */
async function refuseUnlessPossible(tx: Tx, fn: () => Promise<unknown>) {
  const tried = await withRollback(tx, fn);
  if (tried.ok) return;
  if (tried.error instanceof AppError) throw reviews.refuse(tried.error.message);
  throw tried.error;
}

async function resolve(tx: Tx, ctx: Ctx, run: reviews.AgentRun, subject: Subject, a: GovernanceProposal): Promise<Resolved> {
  if (!(run.definition.kinds as string[]).includes(a.kind)) throw reviews.refuse(`A check of ${subject.diagramId ? 'a diagram' : 'an object'} may not propose ${a.kind.replaceAll('_', ' ')} findings`);
  // With no sources there is nothing outside the model to quote, so what the agent gives as evidence is dropped.
  const input = run.definition.sourceIds.length ? a : { ...a, evidence: [] };
  const full = subject.diagramId ? await diagrams.loadDiagram(tx, run.workspaceId, subject.diagramId) : null;
  let objectId = subject.objectId;
  if (full && a.object) objectId = drawnObject(full, a.object).id;
  const made = async (kind: 'diagram_obsolete' | 'diagram_add_object' | 'diagram_remove_object' | 'observation', p: unknown, about: string | null): Promise<Resolved> => ({
    kind, summary: a.summary, confidence: a.confidence ?? null, objectId: about,
    proposal: proposalSchemas[kind].parse(p) as Proposal, evidence: await reviews.resolveEvidence(tx, run, input.evidence),
  });
  switch (a.kind) {
    case 'observation': {
      if (!a.topic?.trim()) throw reviews.refuse('Give the observation a topic: a few words naming the problem, the same each time it is found');
      return made('observation', { topic: a.topic }, objectId);
    }
    case 'diagram_obsolete': {
      const by = a.supersededBy?.trim() || null;
      if (by) {
        const { rows: [d] } = await tx.query('SELECT id FROM app.diagrams WHERE id::text = $1 AND workspace_id = $2', [by, run.workspaceId]);
        if (!d) throw reviews.refuse(`There is no diagram with the id ${by}. Use an id the task gave you, or leave supersededBy out`);
        if (d.id === subject.diagramId) throw reviews.refuse('A diagram cannot replace itself');
      }
      return made('diagram_obsolete', { supersededById: by }, null);
    }
    case 'diagram_remove_object': {
      if (!a.object) throw reviews.refuse('Say which object to take off the diagram, in object');
      await refuseUnlessPossible(tx, () => diagrams.applyOps(tx, ctx, run.workspaceId, subject.diagramId!, [{ op: 'remove_object', objectId: objectId! }]));
      return made('diagram_remove_object', { objectId }, objectId);
    }
    case 'diagram_add_object':
      throw new Error('Resolved before the object is looked for on the diagram');
    default: {
      if (!objectId) throw reviews.refuse('Say which object on the diagram this is about, in object');
      const { object: _object, supersededBy: _by, topic: _topic, ...rest } = input;
      const r = await reviews.resolveProposal(tx, run, await loadMetamodel(tx), objectId, rest as AgentProposal);
      return { ...r, objectId };
    }
  }
}

/** The object to add is in the model and not yet on the diagram, unlike any other the agent names while checking one. */
async function resolveAddition(tx: Tx, ctx: Ctx, run: reviews.AgentRun, diagramId: string, a: GovernanceProposal): Promise<Resolved> {
  const ref = a.object?.trim() ?? '';
  if (!ref) throw reviews.refuse('Say which object to add to the diagram, in object');
  const { rows } = await tx.query('SELECT id FROM app.objects WHERE workspace_id = $1 AND (id::text = $2 OR lower(name) = lower($2)) LIMIT 2', [run.workspaceId, ref]);
  if (rows.length === 0) throw reviews.refuse(`There is no object ${ref} in the model`);
  if (rows.length > 1) throw reviews.refuse(`More than one object is called ${ref}. Use its id from search_model`);
  const objectId = rows[0].id as string;
  await refuseUnlessPossible(tx, async () => diagrams.applyOps(tx, ctx, run.workspaceId, diagramId, await diagrams.placeBeside(tx, run.workspaceId, diagramId, objectId)));
  return {
    kind: 'diagram_add_object', summary: a.summary, confidence: a.confidence ?? null, objectId, proposal: { objectId },
    evidence: await reviews.resolveEvidence(tx, run, run.definition.sourceIds.length ? a.evidence : []),
  };
}

/**
 * Takes what the agent proposes while carrying out a task, checks it as a review's finding is checked, and
 * stores it once for everyone who governs. A repeat joins the finding already open, and one that was deleted
 * is not raised again until what was checked has changed or a source says something new (14.33).
 */
export async function proposeFinding(tx: Tx, ctx: Ctx, run: reviews.AgentRun, item: { objectId?: string | undefined; diagramId?: string | undefined }, input: GovernanceProposal): Promise<reviews.ProposeOutcome> {
  assertGovernanceRun(run);
  let subject: Subject;
  if (item.diagramId) {
    if (!run.diagramIds.includes(item.diagramId)) throw notFound('Diagram');
    const d = await diagrams.getDiagramInfo(tx, run.workspaceId, item.diagramId);
    subject = { objectId: null, diagramId: d.id, diagramName: d.name, version: d.version };
  } else {
    if (!item.objectId || !run.objectIds.includes(item.objectId)) throw notFound('Object');
    const o = await model.getObject(tx, run.workspaceId, item.objectId);
    subject = { objectId: o.id, diagramId: null, diagramName: null, version: o.version };
  }
  const about = subject.diagramId ? { diagramId: subject.diagramId } : { objectId: subject.objectId };
  let r: Resolved;
  try {
    r = input.kind === 'diagram_add_object' && subject.diagramId ? await resolveAddition(tx, ctx, run, subject.diagramId, input) : await resolve(tx, ctx, run, subject, input);
  } catch (e) {
    if (e instanceof AppError && (e.code === 'finding_refused' || e.status === 404)) {
      await reviews.insertSteps(tx, run, [{ kind: 'finding', ...about, detail: { refused: e.message, kind: input.kind, summary: input.summary } }]);
      return { outcome: 'refused', message: e.message };
    }
    throw e;
  }
  const onDiagram = r.kind === 'diagram_obsolete' || r.kind === 'diagram_add_object' || r.kind === 'diagram_remove_object';
  const fingerprint = fingerprintOf(r.kind, onDiagram ? subject.diagramId! : r.objectId ?? subject.diagramId!, r.proposal);
  const step = async (outcome: string, findingId?: string) => {
    const detail: RunStep['detail'] = { fingerprint, outcome, kind: r.kind, summary: r.summary, ...(findingId ? { findingId } : {}) };
    await reviews.insertSteps(tx, run, [{ kind: 'finding', ...about, sourceName: r.evidence[0]?.sourceName, detail }]);
    if (outcome !== 'suppressed') await tx.query('UPDATE app.review_runs SET findings = findings + 1 WHERE id = $1', [run.id]);
  };

  const { rows: deleted } = await tx.query(
    `SELECT f.subject_version, COALESCE((SELECT array_agg(e.evidence_hash) FROM app.finding_evidence e WHERE e.finding_id = f.id), '{}') AS hashes
     FROM app.findings f WHERE f.governance AND f.workspace_id = $1 AND f.task_id = $2 AND f.fingerprint = $3 AND f.status = 'rejected'`,
    [run.workspaceId, run.taskId, fingerprint]);
  if (deleted.some((x) => x.subject_version === subject.version && r.evidence.every((e) => (x.hashes as string[]).includes(e.hash)))) {
    await step('suppressed');
    return { outcome: 'suppressed', message: 'Someone deleted this finding before, and nothing has changed since, so it was not raised again' };
  }

  const { rows: [open] } = await tx.query(
    `SELECT id FROM app.findings WHERE governance AND workspace_id = $1 AND task_id = $2 AND fingerprint = $3 AND status = 'open' FOR UPDATE`, [run.workspaceId, run.taskId, fingerprint]);
  if (open) {
    await reviews.addEvidence(tx, run, open.id, r.evidence);
    await step('merged', open.id);
    return { outcome: 'merged', findingId: open.id, message: 'This finding is already open, so nothing new was stored' };
  }

  // A task holds one opinion of an attribute at a time, so the newer value replaces the older.
  if (r.kind === 'attribute_mismatch') {
    const { rows: rivals } = await tx.query(
      `SELECT id FROM app.findings WHERE governance AND workspace_id = $1 AND task_id = $2 AND object_id = $3 AND status = 'open' AND kind = 'attribute_mismatch' AND proposal->'attributeKey' = $4::jsonb`,
      [run.workspaceId, run.taskId, r.objectId, JSON.stringify((r.proposal as Proposal<'attribute_mismatch'>).attributeKey)]);
    for (const x of rivals) await reviews.closeFinding(tx, ctx, x.id, 'outdated', 'A later check found a different value');
  }

  const { rows: [f] } = await tx.query(
    `INSERT INTO app.findings (org_id, workspace_id, governance, task_id, run_id, object_id, diagram_id, diagram_name, subject_version, kind, fingerprint, summary, proposal, confidence)
     VALUES ($1, $2, true, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [run.orgId, run.workspaceId, run.taskId, run.id, r.objectId, subject.diagramId, subject.diagramName, subject.version, r.kind, fingerprint, r.summary, JSON.stringify(r.proposal), r.confidence]);
  await reviews.addEvidence(tx, run, f.id, r.evidence);
  await recordChange(tx, ctx, {
    kind: 'finding', id: f.id, workspaceId: run.workspaceId, action: 'created',
    after: { objectId: r.objectId, diagramId: subject.diagramId, kind: r.kind, summary: r.summary, proposal: r.proposal, runId: run.id, taskId: run.taskId },
  });
  await step('stored', f.id);
  return { outcome: 'stored', findingId: f.id, message: 'Stored for a person to apply or delete' };
}
