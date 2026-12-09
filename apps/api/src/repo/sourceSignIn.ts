import { randomBytes } from 'node:crypto';
import type { MyConnection, SignIn, UnconnectedSource } from '@flow-ea/shared';
import type { ClientRecord, Tokens } from '../agent/oauth.js';
import { recordChange } from '../changes.js';
import { decryptToken, encryptToken } from '../connectors/secrets.js';
import type { Ctx } from '../context.js';
import type { Tx } from '../db.js';
import { AppError, notFound } from '../errors.js';

/**
 * Sign-ins to sources (14.6, 14.26): the client Flow signs in as, each person's connection and
 * the organisation's, and sign-ins under way. Every token and secret is encrypted for the organisation.
 * The calls out to sources are in agent/oauth.ts and sourceSignIn.ts, between these transactions.
 */

export interface SignInSource {
  id: string; name: string; url: string; allowPrivate: boolean; scope: string; signIn: SignIn; paused: boolean;
  client: ClientRecord | null;
}

export async function signInSource(tx: Tx, orgId: string, id: string): Promise<SignInSource> {
  const { rows: [r] } = await tx.query('SELECT * FROM app.sources WHERE id = $1', [id]);
  if (!r) throw notFound('Source');
  return {
    id: r.id, name: r.name, url: r.url, allowPrivate: r.allow_private, scope: r.scope ?? '', signIn: r.sign_in, paused: r.status === 'paused',
    client: r.client_id ? {
      clientId: r.client_id, clientSecret: r.client_secret_encrypted ? decryptToken(orgId, r.client_secret_encrypted) : null, registeredFor: r.client_registered_for,
    } : null,
  };
}

/** Keeps a client Flow registered with the source for itself, unless an Administrator entered one meanwhile. */
export async function saveRegisteredClient(tx: Tx, orgId: string, sourceId: string, c: ClientRecord) {
  await tx.query(
    `UPDATE app.sources SET client_id = $2, client_secret_encrypted = $3, client_registered_for = $4
     WHERE id = $1 AND (client_id IS NULL OR client_registered_for IS NOT NULL)`,
    [sourceId, c.clientId, c.clientSecret ? encryptToken(orgId, c.clientSecret) : null, c.registeredFor],
  );
}

export interface Connection {
  id: string; status: 'connected' | 'lapsed'; access: string | null; refresh: string | null;
  expiresAt: Date | null; refreshedAt: string | null;
}

const CONNECTION_SELECT = 'SELECT *, refreshed_at::text AS refreshed_at_text FROM app.source_connections';

const toConnection = (orgId: string, r: Record<string, any>): Connection => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
  id: r.id, status: r.status,
  access: r.access_encrypted ? decryptToken(orgId, r.access_encrypted) : null,
  refresh: r.refresh_encrypted ? decryptToken(orgId, r.refresh_encrypted) : null,
  expiresAt: r.expires_at ? new Date(r.expires_at) : null,
  // As text, so that comparing it after a wait is exact.
  refreshedAt: r.refreshed_at_text,
});

/** A person's connection, or the organisation's when userId is null. */
export async function connectionOf(tx: Tx, orgId: string, sourceId: string, userId: string | null): Promise<Connection | null> {
  const { rows: [r] } = await tx.query(`${CONNECTION_SELECT} WHERE source_id = $1 AND user_id IS NOT DISTINCT FROM $2`, [sourceId, userId]);
  return r ? toConnection(orgId, r) : null;
}

export async function readConnection(tx: Tx, orgId: string, id: string): Promise<Connection | null> {
  const { rows: [r] } = await tx.query(`${CONNECTION_SELECT} WHERE id = $1`, [id]);
  return r ? toConnection(orgId, r) : null;
}

const PENDING_MINUTES = 15;

/** The state names the organisation, so the page people return to knows where to finish the sign-in. */
export const newState = (orgId: string) => `${orgId}.${randomBytes(24).toString('base64url')}`;

/** Keeps a sign-in under way until the person returns. */
export async function savePending(tx: Tx, ctx: Ctx, p: { state: string; sourceId: string; verifier: string; redirectUri: string; returnTo: string | null }) {
  await tx.query(`DELETE FROM app.oauth_pending WHERE created_at < now() - interval '${PENDING_MINUTES} minutes'`);
  await tx.query(
    'INSERT INTO app.oauth_pending (state, org_id, source_id, user_id, verifier_encrypted, redirect_uri, return_to) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [p.state, ctx.orgId, p.sourceId, ctx.userId, encryptToken(ctx.orgId, p.verifier), p.redirectUri, p.returnTo],
  );
}

/** Ends a sign-in, once: only the person who started it, and only for a while. */
export async function takePending(tx: Tx, ctx: Ctx, state: string) {
  const { rows: [r] } = await tx.query(
    `DELETE FROM app.oauth_pending WHERE state = $1 RETURNING *, created_at > now() - interval '${PENDING_MINUTES} minutes' AS fresh`, [state]);
  if (!r || r.user_id !== ctx.userId) throw new AppError(409, 'sign_in_unknown', 'This sign-in was already finished or was started by someone else. Connect again');
  if (!r.fresh) throw new AppError(409, 'sign_in_unknown', 'This sign-in took too long. Connect again');
  return { sourceId: r.source_id as string, verifier: decryptToken(ctx.orgId, r.verifier_encrypted), redirectUri: r.redirect_uri as string, returnTo: r.return_to as string | null };
}

/** Saves what a sign-in gave, replacing any earlier connection. */
export async function saveConnection(tx: Tx, ctx: Ctx, sourceId: string, userId: string | null, t: Tokens) {
  const values = [ctx.orgId, sourceId, userId, encryptToken(ctx.orgId, t.access), t.refresh ? encryptToken(ctx.orgId, t.refresh) : null, t.expiresAt];
  await tx.query('DELETE FROM app.source_connections WHERE source_id = $1 AND user_id IS NOT DISTINCT FROM $2', [sourceId, userId]);
  await tx.query(
    `INSERT INTO app.source_connections (org_id, source_id, user_id, access_encrypted, refresh_encrypted, expires_at, refreshed_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())`, values);
  if (userId) await recordChange(tx, ctx, { kind: 'source', id: sourceId, action: 'updated', after: { connected: true } });
}

/** The organisation's connection row, made empty if there is none yet, so that one refresh can claim it. */
export async function ensureOrganisationConnection(tx: Tx, orgId: string, sourceId: string) {
  await tx.query(
    `INSERT INTO app.source_connections (org_id, source_id, user_id) VALUES ($1, $2, NULL)
     ON CONFLICT (source_id) WHERE user_id IS NULL DO NOTHING`, [orgId, sourceId]);
}

/**
 * Claims the right to renew a connection, if nobody is renewing it and it has not been renewed since it
 * was read. Sources may replace the refresh token each time, so two renewals at once could lose it.
 */
export async function claimRefresh(tx: Tx, id: string, refreshedAt: string | null): Promise<boolean> {
  const { rowCount } = await tx.query(
    `UPDATE app.source_connections SET refreshing_until = now() + interval '30 seconds'
     WHERE id = $1 AND (refreshing_until IS NULL OR refreshing_until < now()) AND refreshed_at::text IS NOT DISTINCT FROM $2`,
    [id, refreshedAt],
  );
  return rowCount === 1;
}

export async function saveRefreshed(tx: Tx, orgId: string, id: string, t: Tokens) {
  await tx.query(
    `UPDATE app.source_connections SET access_encrypted = $2, refresh_encrypted = $3, expires_at = $4, refreshed_at = now(),
       refreshing_until = NULL, status = 'connected', status_message = NULL WHERE id = $1`,
    [id, encryptToken(orgId, t.access), t.refresh ? encryptToken(orgId, t.refresh) : null, t.expiresAt],
  );
}

/**
 * A renewal that failed. A person's connection lapses only when the source withdrew the sign-in, and must
 * then be connected again. The organisation's shows as needing attention, and is tried again next time.
 */
export async function markFailed(tx: Tx, id: string, message: string, o: { lapse: boolean; forget: boolean }) {
  await tx.query(
    `UPDATE app.source_connections SET refreshing_until = NULL, status_message = $2,
       status = CASE WHEN $3 THEN 'lapsed' ELSE status END,
       access_encrypted = CASE WHEN $4 THEN NULL ELSE access_encrypted END,
       refresh_encrypted = CASE WHEN $4 THEN NULL ELSE refresh_encrypted END
     WHERE id = $1`,
    [id, message.slice(0, 1000), o.lapse, o.forget],
  );
}

/** The sources each person signs in to, and whether I have (14.26). */
export async function myConnections(tx: Tx, userId: string): Promise<MyConnection[]> {
  const { rows } = await tx.query(
    `SELECT s.id, s.name, s.status AS source_status, c.status, c.status_message, c.connected_at
     FROM app.sources s LEFT JOIN app.source_connections c ON c.source_id = s.id AND c.user_id = $1
     WHERE s.sign_in = 'person' ORDER BY lower(s.name)`,
    [userId],
  );
  return rows.map((r) => ({
    sourceId: r.id, sourceName: r.name, paused: r.source_status === 'paused',
    status: r.status ?? 'not_connected', message: r.status_message, connectedAt: r.connected_at,
  }));
}

export async function disconnect(tx: Tx, ctx: Ctx, sourceId: string) {
  const { rowCount } = await tx.query('DELETE FROM app.source_connections WHERE source_id = $1 AND user_id = $2', [sourceId, ctx.userId]);
  if (rowCount) await recordChange(tx, ctx, { kind: 'source', id: sourceId, action: 'updated', after: { connected: false } });
}

/** Of these sources, those signed in to by each person that this person has not connected, or whose connection lapsed (14.14). */
export async function unconnectedSources(tx: Tx, userId: string, sourceIds: string[]): Promise<UnconnectedSource[]> {
  const { rows } = await tx.query(
    `SELECT s.id, s.name FROM app.sources s
     WHERE s.id = ANY($1::uuid[]) AND s.sign_in = 'person' AND s.status <> 'paused'
       AND NOT EXISTS (SELECT 1 FROM app.source_connections c WHERE c.source_id = s.id AND c.user_id = $2 AND c.status = 'connected')
     ORDER BY lower(s.name)`,
    [sourceIds, userId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name }));
}
