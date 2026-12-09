import { LEANIX_ATTRIBUTES, LEANIX_OBJECT_TYPES, leanixMetamodelGaps, leanixSettingsInput, type LeanixImportStatus, type LeanixSettings } from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import { allowedLeanixUrl, type LeanixAccess } from '../connectors/leanix.js';
import { decryptToken, encryptToken } from '../connectors/secrets.js';
import type { Ctx } from '../context.js';
import type { Tx } from '../db.js';
import { conflict, invalid, notFound } from '../errors.js';
import { createAttribute, loadMetamodel } from './metamodel.js';

/** Refuses anything to do with LeanIX until an Administrator turns it on, so that nothing mentions it before (12.8). */
export async function assertLeanixOn(tx: Tx): Promise<void> {
  const { rows } = await tx.query('SELECT leanix_enabled FROM app.organisations WHERE id = app.current_org()');
  if (!rows[0]?.leanix_enabled) throw notFound('LeanIX');
}

/** Turning LeanIX off hides it again and keeps its connection, which turning it back on restores (15.6). */
export async function setLeanixEnabled(tx: Tx, ctx: Ctx, enabled: boolean) {
  const { rows: [r] } = await tx.query('SELECT leanix_enabled FROM app.organisations WHERE id = $1 FOR UPDATE', [ctx.orgId]);
  if (r.leanix_enabled !== enabled) {
    await tx.query('UPDATE app.organisations SET leanix_enabled = $2 WHERE id = $1', [ctx.orgId, enabled]);
    await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'updated', before: { leanixEnabled: r.leanix_enabled }, after: { leanixEnabled: enabled } });
  }
  return { enabled };
}

export async function getLeanixSettings(tx: Tx): Promise<LeanixSettings | null> {
  const { rows: [r] } = await tx.query(`SELECT url, workspace, updated_at FROM app.connector_settings WHERE system = 'leanix'`);
  return r ? { url: r.url, workspace: r.workspace, tokenSet: true, updatedAt: r.updated_at } : null;
}

/** The change log records that the token changed, and never the token. */
export async function saveLeanixSettings(tx: Tx, ctx: Ctx, input: unknown): Promise<LeanixSettings> {
  const i = leanixSettingsInput.parse(input);
  const url = allowedLeanixUrl(i.url);
  const { rows: [current] } = await tx.query(`SELECT url, workspace FROM app.connector_settings WHERE system = 'leanix' FOR UPDATE`);
  if (!current && !i.token) throw invalid('Enter the API token', [{ field: 'token', message: 'Enter the API token' }]);
  // Keeping a saved token for a new address would send it there without anyone asking for that.
  if (current && !i.token && current.url !== url) throw invalid('Enter the API token again to use it with a new URL', [{ field: 'token', message: 'Enter the API token again for this URL' }]);
  const encrypted = i.token ? encryptToken(ctx.orgId, i.token) : null;
  await tx.query(
    `INSERT INTO app.connector_settings AS s (org_id, system, url, workspace, token_encrypted, updated_by) VALUES ($1, 'leanix', $2, $3, COALESCE($4, ''), $5)
     ON CONFLICT (org_id, system) DO UPDATE SET url = $2, workspace = $3, token_encrypted = COALESCE($4, s.token_encrypted), updated_by = $5, updated_at = now()`,
    [ctx.orgId, url, i.workspace, encrypted, ctx.userId],
  );
  await recordChange(tx, ctx, {
    kind: 'organisation', id: ctx.orgId, action: 'updated',
    before: current ? { leanix: { url: current.url, workspace: current.workspace } } : { leanix: null },
    after: { leanix: { url, workspace: i.workspace, tokenChanged: !!i.token } },
  });
  return (await getLeanixSettings(tx))!;
}

export async function removeLeanixSettings(tx: Tx, ctx: Ctx) {
  const { rows: [current] } = await tx.query(`DELETE FROM app.connector_settings WHERE system = 'leanix' RETURNING url, workspace`);
  if (current) await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'updated', before: { leanix: { url: current.url, workspace: current.workspace } }, after: { leanix: null } });
}

export async function leanixAccess(tx: Tx, ctx: Pick<Ctx, 'orgId'>): Promise<LeanixAccess> {
  const { rows: [r] } = await tx.query(`SELECT url, workspace, token_encrypted FROM app.connector_settings WHERE system = 'leanix'`);
  if (!r) throw conflict('LeanIX is not set up yet. An Administrator can do that in Settings');
  return { url: r.url, workspace: r.workspace, token: decryptToken(ctx.orgId, r.token_encrypted) };
}

export async function leanixImportStatus(tx: Tx): Promise<LeanixImportStatus> {
  const settings = await getLeanixSettings(tx);
  const gaps = leanixMetamodelGaps(await loadMetamodel(tx));
  return {
    ...gaps, configured: !!settings, url: settings?.url ?? null, workspace: settings?.workspace ?? null,
    canAddAttributes: gaps.missingTypes.length === 0 && gaps.missingAttributes.length > 0,
  };
}

/** The refusal both when a read starts and when an import runs, since the metamodel can change in between (12.9). */
export function unsuitableMessage(status: Pick<LeanixImportStatus, 'missingTypes' | 'missingAttributes'>): string | null {
  if (status.missingTypes.length) return `This metamodel is not suitable for a LeanIX import. It needs these types: ${status.missingTypes.join(', ')}. An Administrator can import the LeanIX v4 model from flow-ea/flow-models in Metamodel`;
  if (status.missingAttributes.length) return `This metamodel is not suitable for a LeanIX import. It needs the attributes ${[...new Set(status.missingAttributes.map((a) => a.attribute))].join(' and ')} on ${[...new Set(status.missingAttributes.map((a) => a.type))].join(', ')}`;
  return null;
}

/** For a metamodel from the LeanIX v4 model before it held these attributes. Everything else about it is already right. */
export async function addLeanixAttributes(tx: Tx, ctx: Ctx) {
  let m = await loadMetamodel(tx);
  const gaps = leanixMetamodelGaps(m);
  if (gaps.missingTypes.length) throw conflict(unsuitableMessage(gaps)!);
  let added = 0;
  // An attribute no fact sheet type has goes on the root type once, which all of them inherit (1.23).
  const types = LEANIX_OBJECT_TYPES.map((name) => m.objectTypes.find((t) => t.name.toLowerCase() === name.toLowerCase())!);
  for (const a of LEANIX_ATTRIBUTES) {
    const nameTaken = [m.root, ...m.objectTypes].some((t) => t.attributes.some((d) => d.name.toLowerCase() === a.name.toLowerCase() || d.key === a.key));
    if (nameTaken || types.some((t) => t.attributes.some((d) => d.key === a.key))) continue;
    await createAttribute(tx, ctx, { kind: 'object_type', id: m.root.id }, { ...a, required: false, unique: false, options: [] });
    added++;
  }
  m = await loadMetamodel(tx);
  for (const name of LEANIX_OBJECT_TYPES) {
    const type = m.objectTypes.find((t) => t.name.toLowerCase() === name.toLowerCase())!;
    for (const a of LEANIX_ATTRIBUTES) {
      if (type.attributes.some((d) => d.key === a.key)) continue;
      await createAttribute(tx, ctx, { kind: 'object_type', id: type.id }, { ...a, required: false, unique: false, options: [] });
      added++;
    }
  }
  return { added };
}
