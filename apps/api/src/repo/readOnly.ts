import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import type { Tx } from '../db.js';

/** Whether an Administrator has made the organisation's model read-only (15.19). */
export async function modelReadOnly(tx: Tx, orgId: string): Promise<boolean> {
  const { rows: [r] } = await tx.query('SELECT model_read_only FROM app.organisations WHERE id = $1', [orgId]);
  return !!r?.model_read_only;
}

/**
 * Makes the model read-only, or editable again (15.19). While it is read-only the database refuses
 * every change to objects, relationships and domains but an import's, the metamodel's and an
 * Administrator's few housekeeping actions (032_read_only_model.sql), and diagrams stay editable.
 */
export async function setModelReadOnly(tx: Tx, ctx: Ctx, readOnly: boolean) {
  const before = await modelReadOnly(tx, ctx.orgId);
  await tx.query('UPDATE app.organisations SET model_read_only = $2 WHERE id = $1', [ctx.orgId, readOnly]);
  if (before !== readOnly) {
    await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'updated', before: { modelReadOnly: before }, after: { modelReadOnly: readOnly } });
  }
  return { readOnly };
}
