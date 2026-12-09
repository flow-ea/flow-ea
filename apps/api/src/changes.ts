import { randomUUID } from 'node:crypto';
import { isAgentCtx, type Ctx } from './context.js';
import { noticeAfterCommit, type Tx } from './db.js';

export type EntityKind =
  | 'object_type' | 'relationship_type' | 'diagram_type' | 'attribute' | 'status'
  | 'object' | 'relationship' | 'diagram' | 'domain' | 'organisation' | 'share_link' | 'workspace'
  | 'source' | 'review' | 'governance_task' | 'finding' | 'member';

export type ChangeAction = 'created' | 'updated' | 'deleted' | 'archived' | 'restored' | 'reset' | 'copied' | 'emptied' | 'accepted' | 'rejected' | 'closed';

/** Only changes to these kinds emit an event (requirements section 18). */
const EVENT_KINDS = new Set<EntityKind>(['object_type', 'relationship_type', 'diagram_type', 'object', 'relationship', 'diagram']);
/** `deleted` means removed for good: a metamodel definition or diagram deleted, or an archived item purged. */
const EVENT_ACTIONS = new Set<ChangeAction>(['created', 'updated', 'archived', 'restored', 'deleted']);

/** The event type for a change, or undefined when the change emits none. */
export function eventTypeOf(kind: EntityKind, action: ChangeAction): string | undefined {
  // Copying, emptying or deleting a workspace is one event, not one per item, so consumers are not flooded (8.5, 8.8, 8.10).
  if (kind === 'workspace') return action === 'copied' || action === 'emptied' || action === 'deleted' ? `workspace.${action}` : undefined;
  // A finding is created, accepted, rejected or closed (14.25). The change accepting it makes emits its own events.
  if (kind === 'finding') return action === 'created' || action === 'accepted' || action === 'rejected' || action === 'closed' ? `finding.${action}` : undefined;
  return EVENT_KINDS.has(kind) && EVENT_ACTIONS.has(action) ? `${kind}.${action}` : undefined;
}

/** The item an event carries: its state after the change (null once archived or deleted) and, unless created, before it (18.9). */
function eventItem(id: string, action: ChangeAction, before: unknown, after: unknown) {
  return { id, state: after ?? null, ...(action === 'created' ? {} : { previousState: before ?? null }) };
}

/** Whether an event's workspace is the organisation's Live workspace, so consumers can take Live alone (18.12). */
const isLive = (liveWorkspaceId: string | null, workspaceId: string | undefined | null) => !!workspaceId && workspaceId === liveWorkspaceId;

const METAMODEL_KINDS = new Set<EntityKind>(['object_type', 'relationship_type', 'diagram_type', 'attribute', 'status']);

/**
 * The single path for recording a write. It runs in the same transaction as the write, so history
 * and events exist only if the write commits, and the worker publishes events only after that.
 */
export async function recordChange(
  tx: Tx,
  ctx: Ctx,
  change: {
    kind: EntityKind;
    id: string;
    workspaceId?: string;
    action: ChangeAction;
    before?: unknown;
    after?: unknown;
    /** False for a change that is history only, such as a batch of diagram layout ops (18.11). */
    emit?: boolean;
  },
): Promise<void> {
  const revisionSql = METAMODEL_KINDS.has(change.kind)
    ? 'UPDATE app.organisations SET metamodel_revision = metamodel_revision + 1 WHERE id = $1 RETURNING metamodel_revision, live_workspace_id'
    : 'SELECT metamodel_revision, live_workspace_id FROM app.organisations WHERE id = $1';
  const { rows: [org] } = await tx.query(revisionSql, [ctx.orgId]);
  const revision: number = org.metamodel_revision;

  const inserted = await tx.query(
    `INSERT INTO app.change_log
       (org_id, workspace_id, entity_kind, entity_id, action, actor_user_id, route, correlation_id, before_state, after_state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING occurred_at`,
    [
      ctx.orgId, change.workspaceId ?? null, change.kind, change.id, change.action, ctx.userId, ctx.route,
      ctx.correlationId, change.before === undefined ? null : JSON.stringify(change.before),
      change.after === undefined ? null : JSON.stringify(change.after),
    ],
  );

  // A batch of layout ops sends its own notice, with the ops, from applyOps.
  if (!(change.kind === 'diagram' && change.emit === false)) {
    noticeAfterCommit(tx, { type: 'change', orgId: ctx.orgId, workspaceId: change.workspaceId ?? null, kind: change.kind, id: change.id, action: change.action });
  }

  const eventType = change.emit === false ? undefined : eventTypeOf(change.kind, change.action);
  if (!eventType) return;
  const eventId = (await tx.query('SELECT gen_random_uuid() AS id')).rows[0].id as string;
  const payload = {
    id: eventId,
    type: eventType,
    time: inserted.rows[0].occurred_at,
    actor: { type: isAgentCtx(ctx) ? 'agent' : 'user', id: ctx.userId },
    organisationId: ctx.orgId,
    workspaceId: change.workspaceId ?? null,
    live: isLive(org.live_workspace_id, change.workspaceId),
    metamodelVersion: revision,
    route: ctx.route,
    correlationId: ctx.correlationId,
    item: eventItem(change.id, change.action, change.before, change.after),
  };
  await tx.query('INSERT INTO app.events (id, org_id, type, payload) VALUES ($1, $2, $3, $4)', [
    eventId, ctx.orgId, eventType, JSON.stringify(payload),
  ]);
}

export interface BulkChange { kind: EntityKind; id: string; action: 'created' | 'updated' | 'deleted'; before?: unknown; after?: unknown }

/**
 * The same record as recordChange, written in one statement per batch so a large import stays
 * practical. It writes the same change log rows and the same events, one per item (18.6).
 */
export async function recordChanges(tx: Tx, ctx: Ctx, workspaceId: string, changes: BulkChange[]): Promise<void> {
  if (changes.length === 0) return;
  noticeAfterCommit(tx, { type: 'bulk', orgId: ctx.orgId, workspaceId });
  const { rows: [meta] } = await tx.query('SELECT metamodel_revision, live_workspace_id, now() AS at FROM app.organisations WHERE id = $1', [ctx.orgId]);
  await tx.query(
    `INSERT INTO app.change_log (org_id, workspace_id, entity_kind, entity_id, action, actor_user_id, route, correlation_id, before_state, after_state)
     SELECT $1, $2, x.kind, x.id, x.action, $3, $4, $5, x.before, x.after
     FROM jsonb_to_recordset($6::jsonb) AS x(kind text, id uuid, action text, before jsonb, after jsonb)`,
    [ctx.orgId, workspaceId, ctx.userId, ctx.route, ctx.correlationId, JSON.stringify(changes.map((c) => ({ ...c, before: c.before ?? null })))],
  );
  const events = changes.flatMap((c) => {
    const type = eventTypeOf(c.kind, c.action);
    if (!type) return [];
    const id = randomUUID();
    return [{
      id, type,
      payload: {
        id, type, time: meta.at, actor: { type: isAgentCtx(ctx) ? 'agent' : 'user', id: ctx.userId }, organisationId: ctx.orgId, workspaceId, live: isLive(meta.live_workspace_id, workspaceId),
        metamodelVersion: meta.metamodel_revision, route: ctx.route, correlationId: ctx.correlationId, item: eventItem(c.id, c.action, c.before, c.after),
      },
    }];
  });
  if (events.length === 0) return;
  await tx.query(
    `INSERT INTO app.events (id, org_id, type, payload)
     SELECT x.id, $1, x.type, x.payload FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, type text, payload jsonb)`,
    [ctx.orgId, JSON.stringify(events)],
  );
}
