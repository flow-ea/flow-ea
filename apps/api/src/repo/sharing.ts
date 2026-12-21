/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash, randomBytes } from 'node:crypto';
import type { ShareLink, ShareView } from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import { withTx, type Db, type Tx } from '../db.js';
import { notFound } from '../errors.js';

/**
 * Share links (11.1, 11.2, 11.5, 11.6). A link is a read-only live view of one diagram for people
 * without a seat. Only a hash of its token is stored, so the link is shown once, when it is made.
 */

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A link as its token resolves, which is all an anonymous request is allowed to know. */
export interface ResolvedShare { id: string; orgId: string; workspaceId: string; diagramId: string; limitToDiagram: boolean; view: ShareView | null; showPeople: boolean }

const toLink = (r: any): ShareLink => ({
  id: r.id, diagramId: r.diagram_id, limitToDiagram: r.limit_to_diagram, view: r.view && Object.keys(r.view).length ? r.view : null, showPeople: r.show_people,
  createdBy: r.created_by, createdByName: r.created_by_name ?? null, createdAt: r.created_at,
});

/**
 * Callouts are not shown on a share link (3.43): they carry attribute values and notes, which are
 * object details. These leave them out of a diagram's settings, and of the changes sent live.
 */
export function settingsForShare<S extends { callouts?: unknown }>(settings: S): S {
  return { ...settings, callouts: {} };
}
export function opsForShare(ops: unknown[]): unknown[] {
  return ops.flatMap((op) => {
    const o = op as { op?: string; settings?: Record<string, unknown> };
    if (o.op === 'set_callout') return [];
    if (o.op === 'update_settings' && o.settings && 'callouts' in o.settings) {
      const { callouts: _hidden, ...settings } = o.settings;
      return [{ ...o, settings }];
    }
    return [op];
  });
}

/** What the change log keeps of a link. Never the token or its hash. */
const historyOf = (l: ShareLink) => ({ diagramId: l.diagramId, limitToDiagram: l.limitToDiagram, showPeople: l.showPeople });

export async function createShareLink(tx: Tx, ctx: Ctx, workspaceId: string, diagramId: string, i: { limitToDiagram: boolean; view: ShareView | null; showPeople: boolean }) {
  const { rows: [d] } = await tx.query('SELECT id FROM app.diagrams WHERE id = $1 AND workspace_id = $2', [diagramId, workspaceId]);
  if (!d) throw notFound('Diagram');
  const token = randomBytes(32).toString('base64url');
  const { rows: [r] } = await tx.query(
    `INSERT INTO app.share_links (org_id, workspace_id, diagram_id, token_hash, limit_to_diagram, view, show_people, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [ctx.orgId, workspaceId, diagramId, hashToken(token), i.limitToDiagram, JSON.stringify(i.view ?? {}), i.showPeople, ctx.userId],
  );
  const link = toLink(r);
  await recordChange(tx, ctx, { kind: 'share_link', id: link.id, workspaceId, action: 'created', after: historyOf(link) });
  return { ...link, token };
}

export async function listShareLinks(tx: Tx, workspaceId: string, diagramId: string): Promise<ShareLink[]> {
  const { rows } = await tx.query(
    `SELECT l.*, u.display_name AS created_by_name FROM app.share_links l LEFT JOIN app.users u ON u.id = l.created_by
     WHERE l.workspace_id = $1 AND l.diagram_id = $2 ORDER BY l.created_at DESC`,
    [workspaceId, diagramId],
  );
  return rows.map(toLink);
}

/** Revoking deletes the link, so its token stops working at once, and open views close. */
export async function deleteShareLink(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const { rows: [r] } = await tx.query('DELETE FROM app.share_links WHERE id = $1 AND workspace_id = $2 RETURNING *', [id, workspaceId]);
  if (!r) throw notFound('Share link');
  await recordChange(tx, ctx, { kind: 'share_link', id, workspaceId, action: 'deleted', before: historyOf(toLink(r)) });
}

export async function sharingEnabled(tx: Tx, orgId: string): Promise<boolean> {
  const { rows: [r] } = await tx.query('SELECT share_links_enabled FROM app.organisations WHERE id = $1', [orgId]);
  return r.share_links_enabled;
}

/** Turning sharing off stops every existing link without deleting them, and on brings them back (11.5). */
export async function setSharingEnabled(tx: Tx, ctx: Ctx, enabled: boolean) {
  const before = await sharingEnabled(tx, ctx.orgId);
  await tx.query('UPDATE app.organisations SET share_links_enabled = $2 WHERE id = $1', [ctx.orgId, enabled]);
  if (before !== enabled) {
    await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'updated', before: { shareLinksEnabled: before }, after: { shareLinksEnabled: enabled } });
  }
  return { enabled };
}

/** The link a token names, or null if there is none or the organisation has turned sharing off. */
export async function resolveShare(db: Db, token: string): Promise<ResolvedShare | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { rows: [r] } = await withTx(db, {}, (tx) => tx.query('SELECT * FROM app.resolve_share_link($1)', [hashToken(token)]));
  if (!r) return null;
  return {
    id: r.id, orgId: r.org_id, workspaceId: r.workspace_id, diagramId: r.diagram_id, limitToDiagram: r.limit_to_diagram,
    view: r.view && Object.keys(r.view).length ? r.view : null, showPeople: r.show_people,
  };
}

/**
 * Refuses a diagram the link does not reach: anything but its own when limited (11.2), and
 * otherwise anything outside its workspace. Refusals look like a missing diagram.
 */
export async function assertReachable(tx: Tx, link: ResolvedShare, diagramId: string) {
  if (diagramId === link.diagramId) return;
  if (link.limitToDiagram) throw notFound('Diagram');
  const { rows: [d] } = await tx.query('SELECT 1 FROM app.diagrams WHERE id = $1 AND workspace_id = $2', [diagramId, link.workspaceId]);
  if (!d) throw notFound('Diagram');
}

/**
 * The rows of a catalogue diagram the link reaches (3.15), with only the columns it shows, since
 * share-link viewers see the diagram and nothing more of the model.
 */
export async function catalogueTypeColumns(tx: Tx, link: ResolvedShare, objectTypeId: string): Promise<string[] | null> {
  const { rows } = await tx.query(
    `SELECT id, settings->'catalogue' AS catalogue FROM app.diagrams
     WHERE workspace_id = $1 AND settings->'catalogue'->>'objectTypeId' = $2 AND ($3::uuid IS NULL OR id = $3)`,
    [link.workspaceId, objectTypeId, link.limitToDiagram ? link.diagramId : null],
  );
  if (rows.length === 0) return null;
  return [...new Set(rows.flatMap((r) => (r.catalogue?.attributeKeys ?? []) as string[]))];
}
