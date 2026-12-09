import { isAdministrator } from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import { refuseIfArchived, type Tx } from '../db.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { assertWorkspace, updateObject } from './model.js';

// ---- Domains (8.3, 8.4)

export async function listDomains(tx: Tx, workspaceId: string) {
  await assertWorkspace(tx, workspaceId);
  const { rows } = await tx.query(
    `SELECT d.id, d.name, (SELECT count(*)::int FROM app.objects o WHERE o.domain_id = d.id) AS objects,
       (SELECT count(*)::int FROM app.diagrams x WHERE x.domain_id = d.id) AS diagrams
     FROM app.domains d WHERE d.workspace_id = $1 ORDER BY lower(d.name)`,
    [workspaceId],
  );
  return rows;
}

export async function createDomain(tx: Tx, ctx: Ctx, workspaceId: string, name: string) {
  await assertWorkspace(tx, workspaceId);
  const { rows: [d] } = await tx.query('INSERT INTO app.domains (org_id, workspace_id, name) VALUES ($1, $2, $3) RETURNING id, name', [ctx.orgId, workspaceId, name]);
  await recordChange(tx, ctx, { kind: 'domain', id: d.id, workspaceId, action: 'created', after: d });
  return d;
}

export async function renameDomain(tx: Tx, ctx: Ctx, workspaceId: string, id: string, name: string) {
  const { rows: [b] } = await tx.query('SELECT id, name FROM app.domains WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!b) throw notFound('Domain');
  const { rows: [d] } = await tx.query('UPDATE app.domains SET name = $2 WHERE id = $1 RETURNING id, name', [id, name]);
  await recordChange(tx, ctx, { kind: 'domain', id, workspaceId, action: 'updated', before: b, after: d });
  return d;
}

export async function deleteDomain(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const { rows: [b] } = await tx.query('SELECT id, name FROM app.domains WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!b) throw notFound('Domain');
  const { rows: [u] } = await tx.query(
    `SELECT (SELECT count(*)::int FROM app.objects WHERE domain_id = $1) AS objects, (SELECT count(*)::int FROM app.diagrams WHERE domain_id = $1) AS diagrams`, [id],
  );
  if (u.objects + u.diagrams > 0) throw conflict(`${b.name} still holds ${u.objects} object(s) and ${u.diagrams} diagram(s), so move them first`);
  await refuseIfArchived(tx, 'objects', 'domain_id', id, b.name);
  await tx.query('DELETE FROM app.domains WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'domain', id, workspaceId, action: 'deleted', before: b });
}

/** What moving an object to another domain affects, shown before the user confirms (8.4). */
export async function domainMoveImpact(tx: Tx, workspaceId: string, objectId: string, domainId: string | null) {
  const { rows: [o] } = await tx.query('SELECT id, name, domain_id FROM app.objects WHERE id = $1 AND workspace_id = $2', [objectId, workspaceId]);
  if (!o) throw notFound('Object');
  const { rows: relationships } = await tx.query(
    `SELECT r.id, s.name AS source_name, g.name AS target_name, t.name AS type_name,
       CASE WHEN r.source_id = $1 THEN g.domain_id ELSE s.domain_id END AS other_domain,
       (SELECT name FROM app.domains x WHERE x.id = CASE WHEN r.source_id = $1 THEN g.domain_id ELSE s.domain_id END) AS other_domain_name
     FROM app.relationships r JOIN app.relationship_types t ON t.id = r.relationship_type_id
     JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id
     WHERE r.source_id = $1 OR r.target_id = $1 ORDER BY lower(t.name) LIMIT 500`,
    [objectId],
  );
  const { rows: diagrams } = await tx.query(
    `SELECT d.id, d.name, (SELECT name FROM app.domains x WHERE x.id = d.domain_id) AS domain_name FROM app.diagrams d
     WHERE d.subject_object_id = $1 OR EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = d.id AND e.object_id = $1)
     ORDER BY lower(d.name) LIMIT 500`,
    [objectId],
  );
  return {
    object: { id: o.id, name: o.name },
    relationships: relationships.map((r) => ({
      id: r.id, label: `${r.source_name} ${r.type_name} ${r.target_name}`,
      crossesDomains: (r.other_domain ?? null) !== domainId, otherDomain: r.other_domain_name ?? null,
    })),
    diagrams: diagrams.map((d) => ({ id: d.id, name: d.name, domain: d.domain_name ?? null })),
  };
}

export const moveObjectToDomain = (tx: Tx, ctx: Ctx, workspaceId: string, id: string, i: { version: number; domainId: string | null }) =>
  updateObject(tx, ctx, workspaceId, id, i);

// ---- Saved views (4.2)

const toView = (r: { id: string; kind: string; name: string; filter: unknown; created_by: string | null }) =>
  ({ id: r.id, kind: r.kind, name: r.name, filter: r.filter, createdBy: r.created_by });

export async function listViews(tx: Tx, workspaceId: string, kind: string) {
  await assertWorkspace(tx, workspaceId);
  const { rows } = await tx.query('SELECT * FROM app.saved_views WHERE workspace_id = $1 AND kind = $2 ORDER BY lower(name)', [workspaceId, kind]);
  return rows.map(toView);
}

export async function createView(tx: Tx, ctx: Ctx, workspaceId: string, i: { kind: string; name: string; filter: unknown }) {
  await assertWorkspace(tx, workspaceId);
  const { rows } = await tx.query(
    'INSERT INTO app.saved_views (org_id, workspace_id, kind, name, filter, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [ctx.orgId, workspaceId, i.kind, i.name, JSON.stringify(i.filter), ctx.userId],
  );
  return toView(rows[0]);
}

export async function deleteView(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const { rows: [v] } = await tx.query('SELECT created_by FROM app.saved_views WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
  if (!v) throw notFound('View');
  if (v.created_by !== ctx.userId && !isAdministrator(ctx.roles)) throw forbidden('Only the person who saved this view, or an Administrator, can delete it');
  await tx.query('DELETE FROM app.saved_views WHERE id = $1', [id]);
}
