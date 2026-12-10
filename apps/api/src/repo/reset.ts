import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import { withArchived, type Tx } from '../db.js';
import { invalid } from '../errors.js';

/**
 * Empties an organisation (15.5): every workspace and what it holds, the archive, the metamodel, the
 * organisation's defaults, the change log and events. The organisation and its members stay, so
 * people can still sign in and start again, and one record says who did this and how much went.
 * A test checks every table with an org_id is empty afterwards, so a new table cannot be missed.
 */
export async function resetOrganisation(tx: Tx, ctx: Ctx, confirmName: string) {
  const { rows: [org] } = await tx.query('SELECT name FROM app.organisations WHERE id = $1 FOR UPDATE', [ctx.orgId]);
  if (confirmName.trim() !== org.name.trim()) {
    throw invalid('Type the organisation\'s name exactly to confirm', [{ field: 'confirmName', message: `Type ${org.name} to confirm` }]);
  }
  const { rows: [removed] } = await withArchived(tx, () => tx.query(
    `SELECT (SELECT count(*)::int FROM app.workspaces) AS workspaces, (SELECT count(*)::int FROM app.objects) AS objects,
       (SELECT count(*)::int FROM app.relationships) AS relationships, (SELECT count(*)::int FROM app.diagrams) AS diagrams,
       (SELECT count(*)::int FROM app.object_types WHERE NOT is_root) AS object_types`,
  ));

  // Live refuses writes (8.9), so it stops being Live before its workspace goes.
  await tx.query('UPDATE app.organisations SET live_workspace_id = NULL, editing_workspace_id = NULL WHERE id = $1', [ctx.orgId]);
  // Everything in a workspace goes with it. Foreign key cascades do not depend on what the role can see.
  await tx.query('DELETE FROM app.workspaces');
  await tx.query('DELETE FROM app.connector_settings');
  // Runs and findings went with their workspaces. Reviews, governance tasks, sources and the AI connection belong to the organisation (14.5, 14.28, 15.9).
  for (const table of ['reviews', 'governance_tasks', 'sources', 'ai_settings']) await tx.query(`DELETE FROM app.${table}`);
  // Object types and relationship types name each other through the connector setting (1.20).
  await tx.query('UPDATE app.object_types SET connector_provider_type_id = NULL, connector_consumer_type_id = NULL');
  for (const table of ['diagram_type_object_types', 'diagram_types', 'root_exclusions', 'attributes', 'statuses', 'relationship_types']) {
    await tx.query(`DELETE FROM app.${table}`);
  }
  // The root type stays, emptied and named as a new organisation's is (1.23).
  await tx.query('DELETE FROM app.object_types WHERE NOT is_root');
  await tx.query(`UPDATE app.object_types SET name = 'Object', plural_name = 'Objects', description = '', icon = 'box', colour = '#6b7280', shape = 'rounded'`);
  await tx.query('UPDATE app.organisations SET diagram_defaults = DEFAULT, metamodel_revision = 0, leanix_enabled = DEFAULT, reviews_enabled = false, review_monthly_limit = NULL WHERE id = $1', [ctx.orgId]);
  await tx.query('SELECT app.purge_history($1)', [ctx.orgId]);
  await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'reset', before: removed });
}
