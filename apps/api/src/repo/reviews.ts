import { createHash } from 'node:crypto';
import {
  aiModelsInput, aiSettingsInput, attributeValueError, authorityInput, costOf, endFits, familyOf, fingerprintOf, isAdministrator, lineageOf, locatorsInput, proposal as proposalSchemas,
  reviewInput, reviewSettingsInput, runCreate, sourceInput, storedAttributes,
  type AgentProposal, type AiSettings, type Authority, type Evidence, type Finding, type FindingCounts, type FindingKind, type FindingObjectFilter, type FindingQuery, type Metamodel,
  type ObjectType, type Proposal, type Review, type ReviewDefinition, type ReviewRun, type ReviewSettings, type RunEstimate, type RunStep, type Source, type SourceTool,
} from '@flow-ea/shared';
import type { z } from 'zod';
import type { AiAccess, AiEndpoint } from '../agent/ai.js';
import type { McpTool } from '../agent/mcp.js';
import { recordChange } from '../changes.js';
import { decryptToken, encryptToken } from '../connectors/secrets.js';
import { isAgentCtx, type Ctx } from '../context.js';
import type { Tx } from '../db.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import * as diagrams from './diagrams.js';
import { neighbours } from './explore.js';
import { loadMetamodel } from './metamodel.js';
import * as model from './model.js';
import { refuseIfLive } from './promotion.js';
import { objectTypeClauses } from './typeFilter.js';
import { unconnectedSources } from './sourceSignIn.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Reviews against sources (14.5 to 14.25) and the AI connection (15.9). The agent worker reaches
 * this through its own routes, signed in as a service account, and only ever proposes findings.
 * Accepting one is a person's request, which goes through model.ts like any other edit.
 */

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

// ---- AI connection (15.9)

export async function getAiSettings(tx: Tx): Promise<AiSettings | null> {
  const { rows: [r] } = await tx.query('SELECT * FROM app.ai_settings');
  return r ? { url: r.url, model: r.model, authStyle: r.auth_style, inputPrice: Number(r.input_price), outputPrice: Number(r.output_price), tokenSet: true, updatedAt: r.updated_at } : null;
}

/** The change log records that the key changed, and never the key. A new address needs the key again. */
export async function saveAiSettings(tx: Tx, ctx: Ctx, input: unknown): Promise<AiSettings> {
  const i = aiSettingsInput.parse(input);
  const url = i.url.replace(/\/+$/, '');
  const { rows: [current] } = await tx.query('SELECT url, model FROM app.ai_settings FOR UPDATE');
  if (!current && !i.token) throw invalid('Enter the key or token', [{ field: 'token', message: 'Enter the key or token' }]);
  if (current && !i.token && current.url !== url) throw invalid('Enter the key or token again to use it with a new address', [{ field: 'token', message: 'Enter the key or token again for this address' }]);
  const encrypted = i.token ? encryptToken(ctx.orgId, i.token) : null;
  await tx.query(
    `INSERT INTO app.ai_settings AS s (org_id, url, model, auth_style, token_encrypted, input_price, output_price, updated_by)
     VALUES ($1, $2, $3, $4, COALESCE($5, ''), $6, $7, $8)
     ON CONFLICT (org_id) DO UPDATE SET url = $2, model = $3, auth_style = $4, token_encrypted = COALESCE($5, s.token_encrypted),
       input_price = $6, output_price = $7, updated_by = $8, updated_at = now()`,
    [ctx.orgId, url, i.model, i.authStyle, encrypted, i.inputPrice, i.outputPrice, ctx.userId],
  );
  await recordChange(tx, ctx, {
    kind: 'organisation', id: ctx.orgId, action: 'updated',
    before: { ai: current ? { url: current.url, model: current.model } : null }, after: { ai: { url, model: i.model, tokenChanged: !!i.token } },
  });
  return (await getAiSettings(tx))!;
}

/** Removing the connection turns reviews off, since nothing could run them (14.5). */
export async function removeAiSettings(tx: Tx, ctx: Ctx) {
  const { rows: [current] } = await tx.query('DELETE FROM app.ai_settings RETURNING url, model');
  if (!current) return;
  await setReviewsEnabled(tx, ctx, false);
  await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'updated', before: { ai: { url: current.url, model: current.model } }, after: { ai: null } });
}

export async function aiAccess(tx: Tx, orgId: string): Promise<AiAccess> {
  const { rows: [r] } = await tx.query('SELECT * FROM app.ai_settings');
  if (!r) throw conflict('AI is not connected yet. An Administrator can connect it in Settings');
  return { url: r.url, model: r.model, authStyle: r.auth_style, token: decryptToken(orgId, r.token_encrypted), inputPrice: Number(r.input_price), outputPrice: Number(r.output_price) };
}

/**
 * The endpoint to ask for its models (15.9): the form's address and key when a key is entered, or else
 * the saved key, only at the saved address, as saving would require.
 */
export async function aiEndpointFor(tx: Tx, orgId: string, input: unknown): Promise<AiEndpoint> {
  const i = aiModelsInput.parse(input ?? {});
  if (i.token) {
    if (!i.url) throw invalid('Enter the address', [{ field: 'url', message: 'Enter the address' }]);
    return { url: i.url.replace(/\/+$/, ''), token: i.token, authStyle: i.authStyle ?? 'bearer' };
  }
  const { rows: [r] } = await tx.query('SELECT url, auth_style, token_encrypted FROM app.ai_settings');
  if (!r) throw invalid('Enter the key or token to list the models', [{ field: 'token', message: 'Enter the key or token' }]);
  if (i.url && i.url.replace(/\/+$/, '') !== r.url) throw invalid('Enter the key or token again to use it with a new address', [{ field: 'token', message: 'Enter the key or token again for this address' }]);
  return { url: r.url, token: decryptToken(orgId, r.token_encrypted), authStyle: i.authStyle ?? r.auth_style };
}

// ---- Reviews on or off, and the monthly limit (14.5, 14.13)

async function spentThisMonth(tx: Tx): Promise<number> {
  const { rows: [r] } = await tx.query(`SELECT COALESCE(sum(cost), 0) AS spent FROM app.review_runs WHERE created_at >= date_trunc('month', now())`);
  return Number(r.spent);
}

export async function getReviewSettings(tx: Tx): Promise<ReviewSettings> {
  const { rows: [o] } = await tx.query('SELECT reviews_enabled, review_monthly_limit FROM app.organisations WHERE id = app.current_org()');
  const { rows: [ai] } = await tx.query('SELECT 1 FROM app.ai_settings');
  const spent = await spentThisMonth(tx);
  const limit = num(o.review_monthly_limit);
  return { enabled: o.reviews_enabled, monthlyLimit: limit, spentThisMonth: spent, aiConnected: !!ai, limitReached: limit !== null && spent >= limit };
}

/** Turning reviews off stops every run, and keeps the findings (14.5). */
async function setReviewsEnabled(tx: Tx, ctx: Ctx, enabled: boolean) {
  await tx.query('UPDATE app.organisations SET reviews_enabled = $1 WHERE id = $2', [enabled, ctx.orgId]);
  if (!enabled) {
    await tx.query(`UPDATE app.review_runs SET status = 'cancelled', finished_at = now(), error = 'Reviews were turned off' WHERE status IN ('queued', 'running')`);
  }
}

export async function saveReviewSettings(tx: Tx, ctx: Ctx, input: unknown): Promise<ReviewSettings> {
  const i = reviewSettingsInput.parse(input);
  const before = await getReviewSettings(tx);
  if (i.enabled && !before.aiConnected) throw conflict('Connect AI first, so that reviews have a model to use (15.9)');
  await setReviewsEnabled(tx, ctx, i.enabled);
  await tx.query('UPDATE app.organisations SET review_monthly_limit = $1 WHERE id = $2', [i.monthlyLimit, ctx.orgId]);
  await recordChange(tx, ctx, {
    kind: 'organisation', id: ctx.orgId, action: 'updated',
    before: { reviews: { enabled: before.enabled, monthlyLimit: before.monthlyLimit } }, after: { reviews: i },
  });
  return getReviewSettings(tx);
}

export async function assertReviewsOn(tx: Tx) {
  const s = await getReviewSettings(tx);
  if (!s.enabled) throw conflict('Reviews are off. An Administrator can turn them on in Settings');
  if (!s.aiConnected) throw conflict('AI is not connected. An Administrator can connect it in Settings');
  if (s.limitReached) throw conflict('This month\'s limit for reviews has been reached. An Administrator can raise it in Settings');
}

// ---- Sources (14.6 to 14.9, 14.12)

const toTools = (v: unknown): SourceTool[] => (Array.isArray(v) ? v.map((t: any) => ({ name: t.name, description: t.description ?? '', readOnly: !!t.readOnly })) : []);

export async function listSources(tx: Tx): Promise<Source[]> {
  const { rows } = await tx.query(
    `SELECT s.*, c.status AS org_status, c.status_message AS org_message, c.refreshed_at AS org_refreshed_at
     FROM app.sources s LEFT JOIN app.source_connections c ON c.source_id = s.id AND c.user_id IS NULL ORDER BY lower(s.name)`);
  const { rows: locators } = await tx.query('SELECT * FROM app.source_locators');
  const { rows: uses } = await tx.query('SELECT rs.source_id, r.id, r.name FROM app.review_sources rs JOIN app.reviews r ON r.id = rs.review_id ORDER BY lower(r.name)');
  const { rows: tasks } = await tx.query('SELECT ts.source_id, t.id, t.name FROM app.governance_task_sources ts JOIN app.governance_tasks t ON t.id = ts.task_id ORDER BY lower(t.name)');
  return rows.map((r) => ({
    id: r.id, name: r.name, url: r.url, allowPrivate: r.allow_private, guidance: r.guidance,
    signIn: r.sign_in, scope: r.scope ?? '',
    client: r.client_id ? { id: r.client_id, secretSet: !!r.client_secret_encrypted, registered: r.client_registered_for !== null } : null,
    organisationConnection: r.sign_in === 'organisation' && r.org_status ? { status: r.org_status, message: r.org_message, refreshedAt: r.org_refreshed_at } : null,
    tools: toTools(r.tools), allowedTools: r.allowed_tools, status: r.status, statusMessage: r.status_message,
    lastUsedAt: r.last_used_at, testedAt: r.tested_at,
    locators: locators.filter((l) => l.source_id === r.id).map((l) => ({ objectTypeId: l.object_type_id, attributeKey: l.attribute_key, searchByName: l.search_by_name })),
    reviews: uses.filter((u) => u.source_id === r.id).map((u) => ({ id: u.id, name: u.name })),
    tasks: tasks.filter((u) => u.source_id === r.id).map((u) => ({ id: u.id, name: u.name })),
  }));
}

export async function getSource(tx: Tx, id: string): Promise<Source> {
  const s = (await listSources(tx)).find((x) => x.id === id);
  if (!s) throw notFound('Source');
  return s;
}

/** Signing in as the organisation needs a client registered for it, with its secret (client credentials). */
function checkClient(i: z.infer<typeof sourceInput>, saved: { clientId: string | null; secretSet: boolean; registered: boolean }) {
  if (i.signIn !== 'organisation') return;
  const keepsSaved = !i.clearClient && !saved.registered && !!saved.clientId && (!i.clientId || i.clientId === saved.clientId);
  if (!i.clientId && !keepsSaved) throw invalid('Enter the client registered with the source for Flow', [{ field: 'clientId', message: 'Enter the client to sign in as the organisation' }]);
  if (!i.clientSecret && !(keepsSaved && saved.secretSet)) throw invalid('Enter the client\'s secret', [{ field: 'clientSecret', message: 'Enter the client\'s secret' }]);
}

export async function createSource(tx: Tx, ctx: Ctx, input: unknown): Promise<Source> {
  const i = sourceInput.parse(input);
  checkClient(i, { clientId: null, secretSet: false, registered: false });
  const { rows: [r] } = await tx.query(
    `INSERT INTO app.sources (org_id, name, url, sign_in, client_id, client_secret_encrypted, scope, allow_private, guidance, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [ctx.orgId, i.name, i.url, i.signIn, i.clientId || null, i.clientId && i.clientSecret ? encryptToken(ctx.orgId, i.clientSecret) : null,
      i.scope, i.allowPrivate, i.guidance, i.paused ? 'paused' : 'untested'],
  );
  await recordChange(tx, ctx, { kind: 'source', id: r.id, action: 'created', after: { name: i.name, url: i.url, signIn: i.signIn, allowPrivate: i.allowPrivate } });
  return getSource(tx, r.id);
}

/**
 * A new address, or a new way of signing in, ends every connection to the source, so that a sign-in
 * is never sent somewhere nobody signed in to (as with LeanIX). An entered client's secret is kept
 * only for the same address. A client Flow registered is dropped with its address.
 */
export async function updateSource(tx: Tx, ctx: Ctx, id: string, input: unknown): Promise<Source> {
  const i = sourceInput.parse(input);
  const { rows: [b] } = await tx.query('SELECT * FROM app.sources WHERE id = $1 FOR UPDATE', [id]);
  if (!b) throw notFound('Source');
  const moved = b.url !== i.url || b.allow_private !== i.allowPrivate;
  const enteredBefore = b.client_id && b.client_registered_for === null;
  if (enteredBefore && b.client_secret_encrypted && moved && !i.clientSecret && !i.clearClient && (!i.clientId || i.clientId === b.client_id)) {
    throw invalid('Enter the client\'s secret again to use it with a new address', [{ field: 'clientSecret', message: 'Enter the secret again for this address' }]);
  }
  checkClient(i, { clientId: b.client_id, secretSet: !!b.client_secret_encrypted, registered: b.client_registered_for !== null });
  // The client: newly entered, removed, or kept, unless it was registered for an address no longer used.
  let client: { id: string | null; secret: string | null; registeredFor: string | null };
  if (i.clientId) {
    const sameClient = enteredBefore && i.clientId === b.client_id;
    client = { id: i.clientId, secret: i.clientSecret ? encryptToken(ctx.orgId, i.clientSecret) : sameClient ? b.client_secret_encrypted : null, registeredFor: null };
  } else if (i.clearClient || (b.client_registered_for !== null && moved)) {
    client = { id: null, secret: null, registeredFor: null };
  } else {
    client = { id: b.client_id, secret: b.client_secret_encrypted, registeredFor: b.client_registered_for };
  }
  const clientChanged = client.id !== b.client_id || client.secret !== b.client_secret_encrypted;
  const known = new Set(toTools(b.tools).map((t) => t.name));
  const unknown = i.allowedTools.filter((t) => !known.has(t));
  if (unknown.length) throw invalid(`${unknown.join(', ')} is not a tool this source has listed. Test the connection to list its tools again`);
  // Anything that changes how it is reached needs testing again, and ends the connections made the old way.
  const signInChanged = b.sign_in !== i.signIn || clientChanged || (b.scope ?? '') !== i.scope;
  if (moved || signInChanged) await tx.query('DELETE FROM app.source_connections WHERE source_id = $1', [id]);
  const status = i.paused ? 'paused' : b.status === 'paused' || moved || signInChanged ? 'untested' : b.status;
  await tx.query(
    `UPDATE app.sources SET name = $2, url = $3, sign_in = $4, client_id = $5, client_secret_encrypted = $6, client_registered_for = $7, scope = $8,
       allow_private = $9, guidance = $10, allowed_tools = $11, status = $12 WHERE id = $1`,
    [id, i.name, i.url, i.signIn, client.id, client.secret, client.registeredFor, i.scope, i.allowPrivate, i.guidance, i.allowedTools, status],
  );
  await recordChange(tx, ctx, {
    kind: 'source', id, action: 'updated',
    before: { name: b.name, url: b.url, signIn: b.sign_in, clientId: b.client_id, scope: b.scope, allowPrivate: b.allow_private, allowedTools: b.allowed_tools, status: b.status },
    after: { name: i.name, url: i.url, signIn: i.signIn, clientId: client.id, scope: i.scope, allowPrivate: i.allowPrivate, allowedTools: i.allowedTools, status, secretChanged: !!i.clientSecret },
  });
  return getSource(tx, id);
}

/**
 * Removing a source takes it out of every review, closes the findings only it supported, and deletes
 * the excerpts it gave (14.7). The links stay, naming the source, for history.
 */
export async function deleteSource(tx: Tx, ctx: Ctx, id: string) {
  const { rows: [b] } = await tx.query('SELECT name, url FROM app.sources WHERE id = $1 FOR UPDATE', [id]);
  if (!b) throw notFound('Source');
  const { rows: alone } = await tx.query(
    `SELECT f.id FROM app.findings f WHERE f.status = 'open'
       AND EXISTS (SELECT 1 FROM app.finding_evidence e WHERE e.finding_id = f.id AND e.source_id = $1)
       AND NOT EXISTS (SELECT 1 FROM app.finding_evidence e WHERE e.finding_id = f.id AND e.source_id IS DISTINCT FROM $1)`,
    [id],
  );
  for (const f of alone) await closeFinding(tx, ctx, f.id, 'outdated', `Its source, ${b.name}, was removed`);
  await tx.query('UPDATE app.finding_evidence SET excerpt = NULL WHERE source_id = $1', [id]);
  await tx.query('DELETE FROM app.sources WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'source', id, action: 'deleted', before: { name: b.name, url: b.url } });
}

/**
 * Records what testing a source found (14.7, 14.8). Tools seen for the first time are ticked only if
 * the server marks them read-only, and a ticked tool the server no longer lists is dropped.
 */
export async function recordSourceTest(tx: Tx, id: string, result: { ok: true; tools: McpTool[] } | { ok: false; message: string }): Promise<Source> {
  const { rows: [b] } = await tx.query('SELECT tools, allowed_tools, status FROM app.sources WHERE id = $1 FOR UPDATE', [id]);
  if (!b) throw notFound('Source');
  const paused = b.status === 'paused';
  if (!result.ok) {
    await tx.query(`UPDATE app.sources SET status = $2, status_message = $3, tested_at = now() WHERE id = $1`, [id, paused ? 'paused' : 'failing', result.message]);
    return getSource(tx, id);
  }
  const before = new Set(toTools(b.tools).map((t) => t.name));
  const listed = new Set(result.tools.map((t) => t.name));
  const allowed = [
    ...(b.allowed_tools as string[]).filter((t) => listed.has(t)),
    ...result.tools.filter((t) => !before.has(t.name) && t.readOnly).map((t) => t.name),
  ];
  const tools = result.tools.map(({ name, description, readOnly }) => ({ name, description, readOnly }));
  await tx.query(
    `UPDATE app.sources SET tools = $2, allowed_tools = $3, status = $4, status_message = NULL, tested_at = now() WHERE id = $1`,
    [id, JSON.stringify(tools), [...new Set(allowed)], paused ? 'paused' : 'connected'],
  );
  return getSource(tx, id);
}

/** Replaces how each type is found in a source (14.9). Each attribute must belong to its type. */
export async function saveLocators(tx: Tx, ctx: Ctx, sourceId: string, input: unknown): Promise<Source> {
  const { locators } = locatorsInput.parse(input);
  await getSource(tx, sourceId);
  const m = await loadMetamodel(tx);
  for (const l of locators) {
    const type = m.objectTypes.find((t) => t.id === l.objectTypeId);
    if (!type) throw invalid('That object type does not exist');
    if (l.attributeKey && !storedAttributes(type.attributes).some((a) => a.key === l.attributeKey)) throw invalid(`${type.name} has no attribute ${l.attributeKey}`);
  }
  await tx.query('DELETE FROM app.source_locators WHERE source_id = $1', [sourceId]);
  for (const l of locators) {
    await tx.query(
      'INSERT INTO app.source_locators (org_id, source_id, object_type_id, attribute_key, search_by_name) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (source_id, object_type_id) DO UPDATE SET attribute_key = $4, search_by_name = $5',
      [ctx.orgId, sourceId, l.objectTypeId, l.attributeKey, l.searchByName],
    );
  }
  await recordChange(tx, ctx, { kind: 'source', id: sourceId, action: 'updated', after: { locators } });
  return getSource(tx, sourceId);
}

export async function listAuthorities(tx: Tx): Promise<Authority[]> {
  const { rows } = await tx.query('SELECT * FROM app.source_authorities');
  return rows.map((r) => ({ objectTypeId: r.object_type_id, attributeKey: r.attribute_key === '' ? null : r.attribute_key, sourceId: r.source_id }));
}

/** Sets or clears the source authoritative for one attribute of a type, or its status (14.12). */
export async function saveAuthority(tx: Tx, ctx: Ctx, input: unknown): Promise<Authority[]> {
  const i = authorityInput.parse(input);
  const key = i.attributeKey ?? '';
  if (i.sourceId) {
    await getSource(tx, i.sourceId);
    const type = (await loadMetamodel(tx)).objectTypes.find((t) => t.id === i.objectTypeId);
    if (!type) throw invalid('That object type does not exist');
    if (i.attributeKey && !storedAttributes(type.attributes).some((a) => a.key === i.attributeKey)) throw invalid(`${type.name} has no attribute ${i.attributeKey}`);
    await tx.query(
      `INSERT INTO app.source_authorities (org_id, object_type_id, attribute_key, source_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (object_type_id, attribute_key) DO UPDATE SET source_id = $4`,
      [ctx.orgId, i.objectTypeId, key, i.sourceId],
    );
  } else {
    await tx.query('DELETE FROM app.source_authorities WHERE object_type_id = $1 AND attribute_key = $2', [i.objectTypeId, key]);
  }
  await recordChange(tx, ctx, { kind: 'organisation', id: ctx.orgId, action: 'updated', after: { authority: i } });
  return listAuthorities(tx);
}

// ---- Reviews (14.10, 14.11)

export async function listReviews(tx: Tx): Promise<Review[]> {
  const { rows } = await tx.query('SELECT * FROM app.reviews ORDER BY lower(name)');
  const { rows: types } = await tx.query('SELECT review_id, object_type_id FROM app.review_types');
  const { rows: sources } = await tx.query('SELECT review_id, source_id FROM app.review_sources');
  return rows.map((r) => ({
    id: r.id, name: r.name, instructions: r.instructions, kinds: r.kinds, budget: Number(r.budget),
    objectTypeIds: types.filter((t) => t.review_id === r.id).map((t) => t.object_type_id),
    sourceIds: sources.filter((s) => s.review_id === r.id).map((s) => s.source_id),
  }));
}

async function getReview(tx: Tx, id: string): Promise<Review> {
  const r = (await listReviews(tx)).find((x) => x.id === id);
  if (!r) throw notFound('Review');
  return r;
}

async function checkDefinition(tx: Tx, d: ReviewDefinition) {
  const m = await loadMetamodel(tx);
  if (d.objectTypeIds.some((id) => !m.objectTypes.some((t) => t.id === id))) throw invalid('A chosen object type does not exist', [{ field: 'objectTypeIds', message: 'Choose object types that exist' }]);
  const { rows } = await tx.query('SELECT id FROM app.sources WHERE id = ANY($1::uuid[])', [d.sourceIds]);
  if (rows.length !== new Set(d.sourceIds).size) throw invalid('A chosen source does not exist', [{ field: 'sourceIds', message: 'Choose sources that exist' }]);
}

async function saveReviewRow(tx: Tx, ctx: Ctx, id: string | null, input: unknown): Promise<Review> {
  const i = reviewInput.parse(input);
  await checkDefinition(tx, i);
  const values = [i.name, i.instructions, i.kinds, i.budget];
  let reviewId = id;
  if (reviewId) {
    const { rowCount } = await tx.query(
      'UPDATE app.reviews SET name = $2, instructions = $3, kinds = $4, budget = $5 WHERE id = $1',
      [reviewId, ...values],
    );
    if (!rowCount) throw notFound('Review');
    await tx.query('DELETE FROM app.review_types WHERE review_id = $1', [reviewId]);
    await tx.query('DELETE FROM app.review_sources WHERE review_id = $1', [reviewId]);
  } else {
    reviewId = (await tx.query(
      'INSERT INTO app.reviews (org_id, name, instructions, kinds, budget) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [ctx.orgId, ...values],
    )).rows[0].id as string;
  }
  for (const t of new Set(i.objectTypeIds)) await tx.query('INSERT INTO app.review_types (org_id, review_id, object_type_id) VALUES ($1, $2, $3)', [ctx.orgId, reviewId, t]);
  for (const s of new Set(i.sourceIds)) await tx.query('INSERT INTO app.review_sources (org_id, review_id, source_id) VALUES ($1, $2, $3)', [ctx.orgId, reviewId, s]);
  const after = await getReview(tx, reviewId);
  await recordChange(tx, ctx, { kind: 'review', id: reviewId, action: id ? 'updated' : 'created', after });
  return after;
}

export const createReview = (tx: Tx, ctx: Ctx, input: unknown) => saveReviewRow(tx, ctx, null, input);
export const updateReview = (tx: Tx, ctx: Ctx, id: string, input: unknown) => saveReviewRow(tx, ctx, id, input);

export async function deleteReview(tx: Tx, ctx: Ctx, id: string) {
  const before = await getReview(tx, id);
  await tx.query(`UPDATE app.review_runs SET status = 'cancelled', finished_at = now(), error = 'The review was deleted' WHERE review_id = $1 AND status IN ('queued', 'running')`, [id]);
  await tx.query('DELETE FROM app.reviews WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'review', id, action: 'deleted', before });
}

// ---- Runs (14.14, 14.15, 14.24)

export const toRun = (r: any): ReviewRun => ({
  id: r.id, workspaceId: r.workspace_id, reviewId: r.review_id, reviewName: r.review_name,
  requestedBy: r.requested_by ? { id: r.requested_by, name: r.requester_name ?? '' } : null,
  governance: r.governance, dryRun: r.dry_run, status: r.status,
  progress: { total: r.object_ids.length + r.diagram_ids.length, reviewed: r.reviewed, findings: r.findings, unlocated: r.unlocated },
  cost: Number(r.cost), inputTokens: Number(r.input_tokens), outputTokens: Number(r.output_tokens),
  error: r.error, unreachableSources: r.unreachable_sources, createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at,
});
export const RUN_SELECT = 'SELECT x.*, u.display_name AS requester_name FROM app.review_runs x LEFT JOIN app.users u ON u.id = x.requested_by';

/**
 * A run reads sources with my own sign-in, so I am asked to connect first, or to run without them (14.14).
 * Returns how many of the sources it could still reach, or null when nothing is left out.
 */
export async function assertConnected(tx: Tx, ctx: Ctx, sourceIds: string[], without: boolean | undefined): Promise<number | null> {
  const unconnected = await unconnectedSources(tx, ctx.userId, sourceIds);
  if (unconnected.length === 0) return null;
  if (!without) {
    throw Object.assign(new AppError(409, 'sources_not_connected', `Connect to ${unconnected.map((u) => u.name).join(', ')} first, or run without ${unconnected.length === 1 ? 'it' : 'them'}`), { sources: unconnected });
  }
  const { rows: [usable] } = await tx.query(`SELECT count(*)::int AS n FROM app.sources WHERE id = ANY($1::uuid[]) AND status <> 'paused'`, [sourceIds]);
  return Math.max(0, usable.n - unconnected.length);
}

/** Reviews one object, chosen objects or a whole type (14.14, 14.15), or tries a review on samples (14.10). */
export async function createRun(tx: Tx, ctx: Ctx, workspaceId: string, input: unknown): Promise<ReviewRun> {
  const i = runCreate.parse(input);
  await model.assertWorkspace(tx, workspaceId);
  // Findings are accepted where they were found, and Live changes only by promotion (8.9, 14.17).
  await refuseIfLive(tx, workspaceId);
  await assertReviewsOn(tx);
  let definition: ReviewDefinition;
  let review: Review | null = null;
  if ('dryRun' in i) {
    if (!isAdministrator(ctx.roles)) throw new AppError(403, 'forbidden', 'Only an Administrator can try a review');
    await checkDefinition(tx, i.definition);
    definition = i.definition;
  } else {
    review = await getReview(tx, i.reviewId);
    definition = review;
  }
  if (definition.sourceIds.length === 0) throw conflict('This review has no sources left. An Administrator can choose some');
  if (await assertConnected(tx, ctx, definition.sourceIds, i.withoutUnconnected) === 0) throw conflict('Connect to at least one of this review\'s sources first');
  const types = await model.typeNodes(tx);
  const allowed = new Set(definition.objectTypeIds.flatMap((t) => familyOf(types, t)));
  let objectIds: string[];
  if ('objectTypeId' in i && i.objectTypeId) {
    // A whole type can be thousands of objects, so only Administrators, who see what it may cost, start one (14.15).
    if (!isAdministrator(ctx.roles)) throw new AppError(403, 'forbidden', 'Only an Administrator can review a whole type');
    if (!allowed.has(i.objectTypeId)) throw invalid('This review does not cover that type', [{ field: 'objectTypeId', message: 'Choose a type the review covers' }]);
    const { rows } = await tx.query(
      'SELECT id FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) ORDER BY lower(name) LIMIT 5001',
      [workspaceId, familyOf(types, i.objectTypeId)],
    );
    if (rows.length === 0) throw invalid('There are no objects of that type to review');
    if (rows.length > 5000) throw invalid('A run reviews 5,000 objects at most. Review a narrower selection');
    objectIds = rows.map((r) => r.id);
  } else {
    const ids = [...new Set(i.objectIds ?? [])];
    const { rows } = await tx.query('SELECT id, object_type_id FROM app.objects WHERE workspace_id = $1 AND id = ANY($2::uuid[])', [workspaceId, ids]);
    if (rows.length !== ids.length) throw notFound('Object');
    const outside = rows.filter((r) => !allowed.has(r.object_type_id)).length;
    if (outside) throw invalid(`${outside === 1 ? 'One chosen object is' : `${outside} chosen objects are`} not of a type this review covers`);
    objectIds = ids;
  }
  const { rows: [r] } = await tx.query(
    `INSERT INTO app.review_runs (org_id, workspace_id, review_id, review_name, definition, requested_by, dry_run, object_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [ctx.orgId, workspaceId, review?.id ?? null, review?.name ?? 'Trial', JSON.stringify(definition), ctx.userId, !review, objectIds],
  );
  return getRun(tx, r.id);
}

/**
 * What reviewing a whole type may cost (14.13, 14.15): how many objects, the most it can cost at the
 * review's budget for each, and an estimate from what its finished runs cost an object, if any.
 */
export async function estimateRun(tx: Tx, workspaceId: string, reviewId: string, objectTypeId: string): Promise<RunEstimate> {
  const review = await getReview(tx, reviewId);
  const types = await model.typeNodes(tx);
  if (!review.objectTypeIds.some((t) => familyOf(types, t).includes(objectTypeId))) throw invalid('This review does not cover that type');
  const { rows: [c] } = await tx.query('SELECT count(*)::int AS n FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[])',
    [workspaceId, familyOf(types, objectTypeId)]);
  const { rows: [past] } = await tx.query(
    `SELECT sum(cost) AS cost, sum(reviewed)::int AS reviewed FROM app.review_runs WHERE review_id = $1 AND NOT dry_run AND reviewed > 0`, [reviewId]);
  const settings = await getReviewSettings(tx);
  const perObject = past?.reviewed ? Number(past.cost) / past.reviewed : null;
  return {
    objects: c.n, budget: review.budget, maxCost: c.n * review.budget,
    averagePerObject: perObject, estimatedCost: perObject === null ? null : perObject * c.n,
    monthlyLimit: settings.monthlyLimit, spentThisMonth: settings.spentThisMonth,
  };
}

/** My runs, or everyone's (owner everyone), which only Administrators ask for. */
export async function listRuns(tx: Tx, workspaceId: string, owner: FindingOwner, f: { limit: number; offset: number }): Promise<ReviewRun[]> {
  const mine = 'everyone' in owner ? null : owner.ownerId;
  const { rows } = await tx.query(
    `${RUN_SELECT} WHERE x.workspace_id = $1 AND NOT x.governance AND ($4::uuid IS NULL OR x.requested_by = $4) ORDER BY x.created_at DESC LIMIT $2 OFFSET $3`,
    [workspaceId, f.limit, f.offset, mine]);
  return rows.map(toRun);
}

export async function getRun(tx: Tx, id: string): Promise<ReviewRun> {
  const { rows: [r] } = await tx.query(`${RUN_SELECT} WHERE x.id = $1`, [id]);
  if (!r) throw notFound('Review run');
  return toRun(r);
}

/** The run with its trace and, for a dry run, what it found without storing it (14.10, 14.24). */
export async function runDetail(tx: Tx, id: string) {
  const run = await getRun(tx, id);
  const { rows } = await tx.query('SELECT * FROM app.review_run_steps WHERE run_id = $1 ORDER BY seq', [id]);
  const { rows: [x] } = await tx.query('SELECT definition, object_ids, diagram_ids, dry_findings FROM app.review_runs WHERE id = $1', [id]);
  const steps: RunStep[] = rows.map((s) => ({ seq: s.seq, at: s.at, kind: s.kind, objectId: s.object_id, diagramId: s.diagram_id, sourceName: s.source_name, detail: s.detail }));
  const { rows: objects } = await tx.query('SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[])', [x.object_ids]);
  const { rows: diagrams } = await tx.query('SELECT id, name FROM app.diagrams WHERE id = ANY($1::uuid[])', [x.diagram_ids]);
  return {
    ...run, definition: x.definition as ReviewDefinition, objects: objects.map((o) => ({ id: o.id, name: o.name })),
    diagrams: diagrams.map((d) => ({ id: d.id, name: d.name })), steps, dryFindings: x.dry_findings,
  };
}

export async function cancelRun(tx: Tx, id: string): Promise<ReviewRun> {
  const run = await getRun(tx, id);
  if (run.status === 'queued' || run.status === 'running') {
    await tx.query(`UPDATE app.review_runs SET status = 'cancelled', finished_at = now() WHERE id = $1`, [id]);
  }
  return getRun(tx, id);
}

// ---- Findings (14.16 to 14.22)

const hashEvidence = (sourceId: string | null, link: string | null, excerpt: string | null) =>
  createHash('sha256').update(`${sourceId ?? ''}\n${link ?? ''}\n${(excerpt ?? '').replace(/\s+/g, ' ').trim()}`).digest('hex');

const keyOf = (f: { kind: FindingKind; proposal: any }): string | null | undefined =>
  f.kind === 'attribute_mismatch' || f.kind === 'conflict' ? f.proposal.attributeKey : undefined;

/**
 * Clauses narrowing findings by their object `o`, as the catalogue's tree does (4.1, 4.2): exactly the
 * types ticked, and a type and its subtypes to the objects with one of the relationships ticked beneath it.
 */
const objectClauses = (tx: Tx, f: FindingObjectFilter, params: unknown[]) => objectTypeClauses(tx, f, params);

/** Findings, the most agreed on first, then those an authoritative source supports, then by confidence (14.12, 14.16). */
/** Whose findings to read: one person's, or everyone's (owner undefined), which only Administrators ask for. Governance tasks' findings are never among them (14.31). */
export type FindingOwner = { ownerId: string } | { everyone: true };
const ownerClause = (o: FindingOwner, params: unknown[]) => {
  if ('everyone' in o) return ' AND NOT f.governance';
  params.push(o.ownerId);
  return ` AND NOT f.governance AND f.owner_id = $${params.length}`;
};

/** The evidence of each finding, oldest first, with whose access read it (14.16). */
export async function evidenceOf(tx: Tx, findingIds: string[]): Promise<Map<string, Evidence[]>> {
  const { rows } = await tx.query(
    `SELECT e.*, u.display_name AS reader_name FROM app.finding_evidence e LEFT JOIN app.users u ON u.id = e.read_by
     WHERE e.finding_id = ANY($1::uuid[]) ORDER BY e.read_at`, [findingIds]);
  const byFinding = new Map<string, Evidence[]>();
  for (const e of rows) {
    const list = byFinding.get(e.finding_id) ?? [];
    list.push({
      id: e.id, sourceId: e.source_id, sourceName: e.source_name, link: e.link, excerpt: e.excerpt, readAt: e.read_at, confidence: num(e.confidence),
      readAs: e.read_as, readBy: e.read_by ? { id: e.read_by, name: e.reader_name ?? '' } : null,
    });
    byFinding.set(e.finding_id, list);
  }
  return byFinding;
}

export async function listFindings(tx: Tx, workspaceId: string, owner: FindingOwner, f: Partial<FindingQuery> & { limit: number; offset: number }): Promise<Finding[]> {
  const params: unknown[] = [workspaceId, f.objectId ?? null, f.status ?? null, f.sourceId ?? null, f.reviewId ?? null, f.kind ?? null, f.limit, f.offset];
  const mine = ownerClause(owner, params);
  const byObject = await objectClauses(tx, f, params);
  const { rows } = await tx.query(
    `SELECT f.*, o.name AS object_name, o.object_type_id, r.name AS review_name, u.display_name AS closer, w.display_name AS owner_name
     FROM app.findings f JOIN app.objects o ON o.id = f.object_id LEFT JOIN app.reviews r ON r.id = f.review_id
       LEFT JOIN app.users u ON u.id = f.closed_by LEFT JOIN app.users w ON w.id = f.owner_id
     WHERE f.workspace_id = $1 AND ($2::uuid IS NULL OR f.object_id = $2) AND ($3::text IS NULL OR f.status = $3)
       AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM app.finding_evidence e WHERE e.finding_id = f.id AND e.source_id = $4))
       AND ($5::uuid IS NULL OR f.review_id = $5) AND ($6::text IS NULL OR f.kind = $6)${mine}${byObject}
     ORDER BY f.created_at DESC LIMIT $7 OFFSET $8`,
    params,
  );
  if (rows.length === 0) return [];
  const evidence = await evidenceOf(tx, rows.map((r) => r.id));
  const authorities = await listAuthorities(tx);
  const types = await model.typeNodes(tx);
  const findings = rows.map((r): Finding => {
    const ev = evidence.get(r.id) ?? [];
    const sources = new Set(ev.map((e) => e.sourceId ?? e.sourceName));
    const key = keyOf(r);
    const lineage = lineageOf(types, r.object_type_id);
    const authority = key === undefined ? null
      : authorities.find((a) => lineage.includes(a.objectTypeId) && a.attributeKey === key && ev.some((e) => e.sourceId === a.sourceId)) ?? null;
    return {
      id: r.id, workspaceId: r.workspace_id, objectId: r.object_id, objectName: r.object_name, objectTypeId: r.object_type_id,
      reviewId: r.review_id, reviewName: r.review_name, runId: r.run_id, kind: r.kind, summary: r.summary, proposal: r.proposal,
      confidence: num(r.confidence), status: r.status, reason: r.reason, sourceCount: sources.size, authoritativeSourceId: authority?.sourceId ?? null,
      owner: r.owner_id ? { id: r.owner_id, name: r.owner_name ?? '' } : null,
      evidence: ev, createdAt: r.created_at, closedAt: r.closed_at, closedBy: r.closer ?? null,
    };
  });
  const rank = (x: Finding) => [x.status === 'open' ? 1 : 0, x.sourceCount, x.authoritativeSourceId ? 1 : 0, x.confidence ?? 0];
  return findings.sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return rb[i]! - ra[i]!;
    return 0;
  });
}

/** Open findings counted by source, review and kind, for the overview (14.22), of the objects the tree has ticked. */
export async function findingCounts(tx: Tx, workspaceId: string, owner: FindingOwner, f: FindingObjectFilter = {}): Promise<FindingCounts & { total: number }> {
  const params: unknown[] = [workspaceId];
  const mine = ownerClause(owner, params);
  const open = `FROM app.findings f JOIN app.objects o ON o.id = f.object_id WHERE f.workspace_id = $1 AND f.status = 'open'${mine}${await objectClauses(tx, f, params)}`;
  const { rows: [{ total }] } = await tx.query(`SELECT count(*)::int AS total ${open}`, params);
  const { rows: bySource } = await tx.query(
    `SELECT e.source_name AS name, count(DISTINCT f.id)::int AS count ${open.replace('WHERE', 'JOIN app.finding_evidence e ON e.finding_id = f.id WHERE')} GROUP BY e.source_name ORDER BY count DESC, name`, params);
  const { rows: byReview } = await tx.query(
    `SELECT COALESCE(r.name, 'Removed review') AS name, count(*)::int AS count ${open.replace('WHERE', 'LEFT JOIN app.reviews r ON r.id = f.review_id WHERE')} GROUP BY 1 ORDER BY count DESC, name`, params);
  const { rows: byKind } = await tx.query(`SELECT f.kind, count(*)::int AS count ${open} GROUP BY f.kind ORDER BY count DESC`, params);
  return { total, bySource, byReview, byKind };
}

const CLOSE_ACTION = { accepted: 'accepted', rejected: 'rejected', outdated: 'closed', resolved: 'closed' } as const;

/** Closes a finding and deletes its excerpts, which are kept only while it is open (14.16). */
export async function closeFinding(tx: Tx, ctx: Ctx, id: string, status: keyof typeof CLOSE_ACTION, reason: string | null) {
  const { rows: [f] } = await tx.query(
    `UPDATE app.findings SET status = $2, reason = $3, closed_at = now(), closed_by = $4 WHERE id = $1 AND status = 'open'
     RETURNING id, workspace_id, object_id, diagram_id, task_id, governance, kind, summary, run_id`,
    [id, status, reason, isAgentCtx(ctx) ? null : ctx.userId],
  );
  if (!f) return;
  await tx.query('UPDATE app.finding_evidence SET excerpt = NULL WHERE finding_id = $1', [id]);
  await recordChange(tx, ctx, {
    kind: 'finding', id, workspaceId: f.workspace_id, action: CLOSE_ACTION[status],
    after: { objectId: f.object_id, ...(f.governance ? { diagramId: f.diagram_id, taskId: f.task_id } : {}), kind: f.kind, summary: f.summary, runId: f.run_id, status, reason },
  });
}

/** A finding I can act on: open, and found by a review I started (14.17, 14.18). */
async function openFinding(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const { rows: [f] } = await tx.query('SELECT * FROM app.findings WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!f || f.governance) throw notFound('Finding');
  if (f.owner_id !== ctx.userId) throw new AppError(403, 'forbidden', 'Only the person whose review found this can accept or reject it');
  if (f.status !== 'open') throw conflict('This finding has already been dealt with');
  return f;
}

const changedValue = (input: { value?: unknown }, fallback: unknown) => (Object.hasOwn(input, 'value') ? input.value : fallback);

/**
 * Accepting makes the proposed change through model.ts, with the route agent, so it meets every rule
 * any other edit meets, and history and events say how it came (14.17). Live refuses it like any write.
 * A link to confirm sets the locator's attribute (14.19), and a conflict sets the value chosen (14.20).
 */
export async function acceptFinding(tx: Tx, ctx: Ctx, workspaceId: string, id: string, input: FindingAcceptInput) {
  const f = await openFinding(tx, ctx, workspaceId, id);
  await applyFinding(tx, ctx, workspaceId, f, input);
  return (await listFindings(tx, workspaceId, { ownerId: ctx.userId }, { objectId: f.object_id, limit: 500, offset: 0 })).find((x) => x.id === id)!;
}

export interface FindingAcceptInput {
  name?: string | undefined; attributes?: Record<string, unknown> | undefined; value?: unknown; statusId?: string | null | undefined;
  candidate?: number | undefined; choice?: number | 'keep' | undefined;
}

/**
 * Makes the change an open finding proposes, and closes it with every other that proposed the same. The
 * caller has checked that this person may act on it. Changes to a diagram are only governance tasks' (14.32).
 */
export async function applyFinding(tx: Tx, ctxIn: Ctx, workspaceId: string, f: any, input: FindingAcceptInput): Promise<void> {
  const ctx: Ctx = { ...ctxIn, route: 'agent' };
  const id = f.id as string;
  const kind = f.kind as FindingKind;
  const p = f.proposal;
  // Marked first, so that the object change below does not close it as outdated.
  const closing = kind === 'conflict' || kind === 'link_to_confirm' ? 'resolved' : 'accepted';
  const setValue = async (key: string | null, value: unknown) => {
    const o = await model.getObject(tx, workspaceId, f.object_id);
    if (key === null) return model.updateObject(tx, ctx, workspaceId, o.id, { version: o.version, statusId: value as string | null });
    return model.updateObject(tx, ctx, workspaceId, o.id, { version: o.version, attributes: { ...o.attributes, [key]: value } });
  };
  let reason: string | null = null;
  await tx.query(`UPDATE app.findings SET status = $2 WHERE id = $1`, [id, closing]);
  switch (kind) {
    case 'missing_object': {
      const q = p as Proposal<'missing_object'>;
      const created = await model.createObject(tx, ctx, workspaceId, { objectTypeId: q.objectTypeId, name: input.name ?? q.name, attributes: input.attributes ?? q.attributes });
      const end = (e: string) => (e === 'subject' ? f.object_id : e === 'new' ? created.id : e);
      for (const r of q.relationships) await model.createRelationship(tx, ctx, workspaceId, { relationshipTypeId: r.relationshipTypeId, sourceId: end(r.sourceId), targetId: end(r.targetId), attributes: {} });
      break;
    }
    case 'missing_relationship': {
      const q = p as Proposal<'missing_relationship'>;
      await model.createRelationship(tx, ctx, workspaceId, { relationshipTypeId: q.relationshipTypeId, sourceId: q.sourceId, targetId: q.targetId, attributes: {} });
      break;
    }
    case 'attribute_mismatch': {
      const q = p as Proposal<'attribute_mismatch'>;
      await setValue(q.attributeKey, changedValue(input, q.value));
      break;
    }
    case 'possibly_obsolete': {
      const q = p as Proposal<'possibly_obsolete'>;
      const statusId = input.statusId !== undefined ? input.statusId : q.statusId;
      if (statusId) await setValue(null, statusId);
      else await model.deleteObject(tx, ctx, workspaceId, f.object_id);
      break;
    }
    case 'link_to_confirm': {
      const q = p as Proposal<'link_to_confirm'>;
      if (input.candidate === undefined) throw invalid('Choose which one is right', [{ field: 'candidate', message: 'Choose one' }]);
      const c = q.candidates[input.candidate];
      if (!c) throw invalid('Choose one of the candidates', [{ field: 'candidate', message: 'Choose one' }]);
      await setValue(q.attributeKey, c.value);
      reason = `Confirmed ${c.label}`;
      break;
    }
    case 'conflict': {
      const q = p as Proposal<'conflict'>;
      if (input.choice === undefined) throw invalid('Choose which value is right', [{ field: 'choice', message: 'Choose one' }]);
      if (input.choice === 'keep') { reason = 'Kept the current value'; break; }
      const v = q.values[input.choice];
      if (!v) throw invalid('Choose one of the values', [{ field: 'choice', message: 'Choose one' }]);
      await setValue(q.attributeKey, v.value);
      reason = 'Chose a value';
      break;
    }
    case 'diagram_obsolete':
      await diagrams.deleteDiagram(tx, ctx, workspaceId, f.diagram_id);
      break;
    case 'diagram_add_object':
      await diagrams.applyOps(tx, ctx, workspaceId, f.diagram_id, await diagrams.placeBeside(tx, workspaceId, f.diagram_id, (p as Proposal<'diagram_add_object'>).objectId));
      break;
    case 'diagram_remove_object':
      await diagrams.applyOps(tx, ctx, workspaceId, f.diagram_id, [{ op: 'remove_object', objectId: (p as Proposal<'diagram_remove_object'>).objectId }]);
      break;
    case 'observation':
      throw conflict('This finding proposes no change, so there is nothing to apply. Delete it once it has been dealt with');
  }
  await tx.query(`UPDATE app.findings SET status = 'open' WHERE id = $1`, [id]);
  await closeFinding(tx, ctx, id, closing, reason);
  // The latest change made wins: others' findings proposing the same are closed too (14.21).
  const { rows: same } = await tx.query(
    `SELECT id FROM app.findings WHERE workspace_id = $1 AND fingerprint = $2 AND status = 'open' AND id <> $3`, [workspaceId, f.fingerprint, id]);
  for (const x of same) await closeFinding(tx, ctx, x.id, 'outdated', 'Someone else accepted the same change');
}

export async function rejectFinding(tx: Tx, ctx: Ctx, workspaceId: string, id: string, reason: string | undefined) {
  const f = await openFinding(tx, ctx, workspaceId, id);
  await closeFinding(tx, ctx, id, 'rejected', reason?.trim() || null);
  return (await listFindings(tx, workspaceId, { ownerId: ctx.userId }, { objectId: f.object_id, limit: 500, offset: 0 })).find((x) => x.id === id)!;
}

/**
 * When an object changes, findings about the attributes that changed no longer describe it, so they
 * close as outdated rather than mislead (14.21). Called by model.ts after every object update.
 */
export async function closeFindingsForChange(tx: Tx, ctx: Ctx, objectId: string, before: { statusId: string | null; attributes: Record<string, unknown> }, after: { statusId: string | null; attributes: Record<string, unknown> }) {
  const { rows } = await tx.query(
    `SELECT id, kind, proposal FROM app.findings WHERE object_id = $1 AND status = 'open' AND kind IN ('attribute_mismatch', 'conflict', 'link_to_confirm')`,
    [objectId],
  );
  for (const f of rows) {
    const key: string | null = f.proposal.attributeKey;
    const changed = key === null ? before.statusId !== after.statusId : JSON.stringify(before.attributes?.[key] ?? null) !== JSON.stringify(after.attributes?.[key] ?? null);
    if (changed) await closeFinding(tx, ctx, f.id, 'outdated', 'The object changed since this was found');
  }
}

/** A deleted diagram leaves nothing for its open findings to change (14.33). Called by diagrams.ts before it goes. */
export async function closeFindingsForDiagram(tx: Tx, ctx: Ctx, diagramId: string) {
  const { rows } = await tx.query(`SELECT id FROM app.findings WHERE diagram_id = $1 AND status = 'open'`, [diagramId]);
  for (const f of rows) await closeFinding(tx, ctx, f.id, 'outdated', 'The diagram was deleted');
}

// ---- The agent's side (14.23)

export interface AgentRun {
  id: string; orgId: string; workspaceId: string; reviewId: string | null; reviewName: string; dryRun: boolean;
  definition: ReviewDefinition; objectIds: string[]; status: string;
  /** Whose access reads the sources each person signs in to (14.14). */
  requestedBy: string | null;
  /** A governance task's run (14.30), which checks either objects or diagrams. */
  governance: boolean; taskId: string | null; diagramIds: string[];
}

export async function agentRun(tx: Tx, id: string): Promise<AgentRun> {
  const { rows: [r] } = await tx.query('SELECT * FROM app.review_runs WHERE id = $1', [id]);
  if (!r) throw notFound('Review run');
  return {
    id: r.id, orgId: r.org_id, workspaceId: r.workspace_id, reviewId: r.review_id, reviewName: r.review_name, dryRun: r.dry_run,
    definition: r.definition, objectIds: r.object_ids, status: r.status, requestedBy: r.requested_by,
    governance: r.governance, taskId: r.task_id, diagramIds: r.diagram_ids,
  };
}

/**
 * What a run needs: its definition, the AI connection and each source still there and not paused. Access
 * tokens are asked for separately, source by source, since getting one may mean renewing it (14.26).
 */
export async function agentRunContext(tx: Tx, run: AgentRun) {
  const { rows } = await tx.query('SELECT * FROM app.sources WHERE id = ANY($1::uuid[]) ORDER BY lower(name)', [run.definition.sourceIds]);
  return {
    run: { id: run.id, workspaceId: run.workspaceId, reviewName: run.reviewName, dryRun: run.dryRun, definition: run.definition, objectIds: run.objectIds, governance: run.governance, diagramIds: run.diagramIds },
    ai: await aiAccess(tx, run.orgId),
    sources: rows.map((r) => ({
      id: r.id, name: r.name, url: r.url, signIn: r.sign_in,
      allowPrivate: r.allow_private, guidance: r.guidance, allowedTools: r.allowed_tools as string[], paused: r.status === 'paused',
    })),
    metamodel: await loadMetamodel(tx),
  };
}

const typeName = (m: Metamodel, id: string) => m.objectTypes.find((t) => t.id === id)?.name ?? 'Unknown type';

/** The object, its relationships, where each locator finds it, and the findings it already has (14.9, 14.18). */
export async function agentObjectContext(tx: Tx, run: AgentRun, objectId: string) {
  if (!run.objectIds.includes(objectId)) throw notFound('Object');
  const m = await loadMetamodel(tx);
  const n = await neighbours(tx, run.workspaceId, objectId, 200);
  const o = n.object;
  const type = m.objectTypes.find((t) => t.id === o.objectTypeId)!;
  const others = new Map(n.objects.map((x) => [x.id, x]));
  const types = m.objectTypes;
  const lineage = lineageOf(types, o.objectTypeId);
  const { rows: locators } = await tx.query(
    `SELECT l.*, s.name AS source_name FROM app.source_locators l JOIN app.sources s ON s.id = l.source_id
     WHERE l.source_id = ANY($1::uuid[]) AND l.object_type_id = ANY($2::uuid[])`,
    [run.definition.sourceIds, lineage],
  );
  // The nearest type's locator wins, so a subtype can be found differently from its parent.
  const bySource = new Map<string, any>();
  for (const t of lineage) for (const l of locators) if (l.object_type_id === t && !bySource.has(l.source_id)) bySource.set(l.source_id, l);
  const { rows: findings } = await tx.query(
    `SELECT kind, summary, status, reason FROM app.findings WHERE object_id = $1 AND (status = 'open' OR status = 'rejected')
       AND governance = $2 AND task_id IS NOT DISTINCT FROM $3 ORDER BY created_at DESC LIMIT 50`,
    [objectId, run.governance, run.taskId],
  );
  const relName = new Map(m.relationshipTypes.map((r) => [r.id, r]));
  return {
    object: {
      id: o.id, name: o.name, type: type.name, typeId: type.id,
      status: type.statuses.find((s) => s.id === o.statusId)?.name ?? null,
      statuses: type.statuses.map((s) => s.name),
      attributes: storedAttributes(type.attributes).map((a) => ({ key: a.key, name: a.name, type: a.type, options: a.options, value: o.attributes[a.key] ?? null })),
    },
    relationships: n.relationships.map((r: any) => {
      const outgoing = r.sourceId === objectId;
      const other = others.get(outgoing ? r.targetId : r.sourceId);
      const rt = relName.get(r.relationshipTypeId);
      return {
        relationshipType: rt ? (outgoing ? rt.name : rt.inverseName || rt.name) : 'related to',
        otherId: other?.id ?? null, otherName: other?.name ?? 'unknown', otherType: other ? typeName(m, other.objectTypeId) : '',
        derived: !!r.derived,
      };
    }),
    locators: [...bySource.values()].map((l) => ({
      sourceId: l.source_id, sourceName: l.source_name, attributeKey: l.attribute_key,
      value: l.attribute_key ? o.attributes[l.attribute_key] ?? null : null, searchByName: l.search_by_name,
    })),
    findings: findings.map((f) => ({ kind: f.kind, summary: f.summary, status: f.status, reason: f.reason })),
  };
}

/** Looks up another object in the run's workspace, for the agent's get_object tool. Never one in another workspace. */
export async function agentOtherObject(tx: Tx, run: AgentRun, id: string) {
  const m = await loadMetamodel(tx);
  const o = await model.getObject(tx, run.workspaceId, id);
  const type = m.objectTypes.find((t) => t.id === o.objectTypeId);
  const found = { id: o.id, name: o.name, type: type?.name ?? '', attributes: Object.fromEntries(storedAttributes(type?.attributes ?? []).map((a) => [a.name, o.attributes[a.key] ?? null])) };
  if (!run.governance) return found;
  // A governance task judges the model by itself, so it also sees how the object is joined to others (14.30).
  const n = await neighbours(tx, run.workspaceId, id, 100);
  const others = new Map(n.objects.map((x) => [x.id, x]));
  const names = new Map(m.relationshipTypes.map((r) => [r.id, r]));
  return {
    ...found, status: type?.statuses.find((s) => s.id === o.statusId)?.name ?? null, updatedAt: o.updatedAt,
    relationships: n.relationships.map((r: any) => {
      const outgoing = r.sourceId === id;
      const other = others.get(outgoing ? r.targetId : r.sourceId);
      const rt = names.get(r.relationshipTypeId);
      return { relationship: rt ? (outgoing ? rt.name : rt.inverseName || rt.name) : 'related to', to: other?.name ?? 'unknown', id: other?.id ?? null };
    }),
  };
}

/** Records the trace and what the run has cost, and says whether to stop: cancelled, or the month's limit reached (14.13, 14.24). */
export async function recordSteps(tx: Tx, run: AgentRun, input: {
  steps: { kind: RunStep['kind']; objectId?: string | null | undefined; diagramId?: string | null | undefined; sourceName?: string | null | undefined; detail?: Record<string, unknown> | undefined }[];
  usage?: { input: number; output: number } | undefined;
  sources?: { id: string; ok: boolean; message?: string | undefined }[] | undefined;
}) {
  await insertSteps(tx, run, input.steps);
  if (input.usage && (input.usage.input || input.usage.output)) {
    const { rows: [ai] } = await tx.query('SELECT input_price, output_price FROM app.ai_settings');
    const cost = ai ? costOf(input.usage, { inputPrice: Number(ai.input_price), outputPrice: Number(ai.output_price) }) : 0;
    await tx.query('UPDATE app.review_runs SET cost = cost + $2, input_tokens = input_tokens + $3, output_tokens = output_tokens + $4 WHERE id = $1', [run.id, cost, input.usage.input, input.usage.output]);
  }
  for (const s of input.sources ?? []) {
    await tx.query(
      `UPDATE app.sources SET last_used_at = now(), status = CASE WHEN status = 'paused' THEN status WHEN $2 THEN 'connected' ELSE 'failing' END,
         status_message = CASE WHEN $2 THEN NULL ELSE $3 END WHERE id = $1`,
      [s.id, s.ok, s.message ?? null],
    );
  }
  await tx.query('UPDATE app.review_runs SET heartbeat_at = now() WHERE id = $1', [run.id]);
  const { rows: [r] } = await tx.query('SELECT status FROM app.review_runs WHERE id = $1', [run.id]);
  const settings = await getReviewSettings(tx);
  if (r.status === 'running' && (settings.limitReached || !settings.enabled)) {
    const why = settings.enabled ? 'This month\'s limit for reviews was reached' : 'Reviews were turned off';
    await tx.query(`UPDATE app.review_runs SET status = 'stopped', error = $2, finished_at = now() WHERE id = $1`, [run.id, why]);
    return { stop: true, reason: why };
  }
  return { stop: r.status !== 'running', reason: r.status === 'cancelled' ? 'The run was cancelled' : null };
}

export async function insertSteps(tx: Tx, run: AgentRun, steps: { kind: string; objectId?: string | null | undefined; diagramId?: string | null | undefined; sourceName?: string | null | undefined; detail?: Record<string, unknown> | undefined }[]) {
  if (steps.length === 0) return;
  // The agent records several steps at once, such as two findings in one turn, so numbering waits its turn.
  await tx.query('SELECT 1 FROM app.review_runs WHERE id = $1 FOR UPDATE', [run.id]);
  await tx.query(
    `INSERT INTO app.review_run_steps (org_id, run_id, seq, kind, object_id, diagram_id, source_name, detail)
     SELECT $1, $2, COALESCE((SELECT max(seq) FROM app.review_run_steps WHERE run_id = $2), 0) + x.n, x.kind, x.object_id, x.diagram_id, x.source_name, x.detail
     FROM jsonb_to_recordset($3::jsonb) AS x(kind text, object_id uuid, diagram_id uuid, source_name text, detail jsonb, n int)`,
    [run.orgId, run.id, JSON.stringify(steps.map((s, i) => ({ kind: s.kind, object_id: s.objectId ?? null, diagram_id: s.diagramId ?? null, source_name: s.sourceName ?? null, detail: s.detail ?? {}, n: i + 1 })))],
  );
}

/**
 * After an object's review: counts it, and closes this review's open findings on it that the run no
 * longer found, among those its sources alone supported (14.21). A dry run closes nothing.
 */
/**
 * The newest review of an object replaces what earlier reviews found on it (14.21): once a run has
 * finished an object, having read at least one source, every other open finding on that object closes as
 * outdated, whichever review, source or person's access raised it. Findings this run raised again, merged
 * into or made a conflict of stay open. A run stopped by its budget, or that reached no source, closes nothing.
 */
export async function objectDone(tx: Tx, ctx: Ctx, run: AgentRun, objectId: string, input: { located: boolean; consultedSourceIds: string[]; completed: boolean }) {
  await tx.query('UPDATE app.review_runs SET reviewed = reviewed + 1, unlocated = unlocated + $2 WHERE id = $1', [run.id, input.located ? 0 : 1]);
  await insertSteps(tx, run, [{ kind: 'object', objectId, detail: { done: true, located: input.located, completed: input.completed } }]);
  if (run.dryRun || !input.completed || input.consultedSourceIds.length === 0) return;
  const { rows: stale } = await tx.query(
    `SELECT f.id FROM app.findings f WHERE f.object_id = $1 AND f.workspace_id = $2 AND f.status = 'open' AND f.owner_id IS NOT DISTINCT FROM $4
       AND f.id::text NOT IN (SELECT s.detail->>'findingId' FROM app.review_run_steps s WHERE s.run_id = $3 AND s.object_id = $1 AND s.kind = 'finding' AND s.detail ? 'findingId')`,
    [objectId, run.workspaceId, run.id, run.requestedBy],
  );
  for (const f of stale) await closeFinding(tx, ctx, f.id, 'outdated', 'A later review replaced this');
}

export async function finishRun(tx: Tx, run: AgentRun, input: { status: 'done' | 'failed'; error?: string | null | undefined; unreachableSources?: string[] | undefined }) {
  await tx.query(
    `UPDATE app.review_runs SET status = CASE WHEN status = 'running' THEN $2 ELSE status END, error = COALESCE(error, $3),
       unreachable_sources = $4, finished_at = COALESCE(finished_at, now()) WHERE id = $1`,
    [run.id, input.status, input.error ?? null, input.unreachableSources ?? []],
  );
}

// ---- Turning what the agent proposes into a finding

export type Resolved = { kind: FindingKind; summary: string; confidence: number | null; proposal: Proposal; evidence: { sourceId: string; sourceName: string; link: string | null; excerpt: string | null; confidence: number | null; hash: string }[] };
export const refuse = (message: string) => new AppError(422, 'finding_refused', message);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function findType(m: Metamodel, ref: string | undefined): ObjectType {
  const r = (ref ?? '').trim().toLowerCase();
  const t = m.objectTypes.find((x) => x.id === ref || x.name.toLowerCase() === r || x.pluralName.toLowerCase() === r);
  if (!t) throw refuse(`There is no object type called ${ref ?? '(none)'}. Use one of: ${m.objectTypes.map((x) => x.name).join(', ')}`);
  return t;
}

/** An end as the agent names it: the reviewed object, the proposed one, or another object by id or exact name. */
async function resolveEnd(tx: Tx, run: AgentRun, ref: string, subject: { id: string; objectTypeId: string }, proposedTypeId: string | null) {
  const r = ref.trim();
  if (r.toLowerCase() === 'subject' || r === subject.id) return { id: 'subject', typeId: subject.objectTypeId };
  if (r.toLowerCase() === 'new') {
    if (!proposedTypeId) throw refuse('"new" names the object a missing object finding proposes, and this finding proposes none');
    return { id: 'new', typeId: proposedTypeId };
  }
  const { rows } = await tx.query(
    `SELECT id, object_type_id FROM app.objects WHERE workspace_id = $1 AND (id::text = $2 OR lower(name) = lower($2)) LIMIT 2`,
    [run.workspaceId, r],
  );
  if (rows.length === 0) throw refuse(`There is no object ${r} in the model. Search the model, or propose it as a missing object`);
  if (rows.length > 1) throw refuse(`More than one object is called ${r}. Use its id from search_model`);
  return { id: rows[0].id as string, typeId: rows[0].object_type_id as string };
}

/** The relationship type the agent names, by name or inverse name, oriented so that its ends fit the metamodel. */
function resolveRelationship(m: Metamodel, ref: string, a: { id: string; typeId: string }, b: { id: string; typeId: string }) {
  const r = ref.trim().toLowerCase();
  const fits = (rt: (typeof m.relationshipTypes)[number], s: { typeId: string }, t: { typeId: string }) =>
    endFits(m.objectTypes, s.typeId, rt.sourceTypeId, rt.id) && endFits(m.objectTypes, t.typeId, rt.targetTypeId, rt.id);
  for (const rt of m.relationshipTypes) {
    if (rt.id === ref || rt.name.toLowerCase() === r) {
      if (fits(rt, a, b)) return { relationshipTypeId: rt.id, sourceId: a.id, targetId: b.id };
    }
    if (rt.id === ref || (rt.inverseName && rt.inverseName.toLowerCase() === r)) {
      if (fits(rt, b, a)) return { relationshipTypeId: rt.id, sourceId: b.id, targetId: a.id };
    }
  }
  const allowed = m.relationshipTypes.filter((rt) => fits(rt, a, b) || fits(rt, b, a)).map((rt) => rt.name);
  throw refuse(`The metamodel has no relationship ${ref} between ${typeName(m, a.typeId)} and ${typeName(m, b.typeId)}${allowed.length ? `. It allows: ${allowed.join(', ')}` : ', and allows none between them'}`);
}

function resolveAttribute(type: ObjectType, ref: string | undefined) {
  const r = (ref ?? '').trim().toLowerCase();
  if (r === 'status') return null;
  const a = storedAttributes(type.attributes).find((x) => x.key === ref || x.name.toLowerCase() === r);
  if (!a) throw refuse(`${type.name} has no attribute ${ref ?? '(none)'}. It has: ${['status', ...storedAttributes(type.attributes).map((x) => x.name)].join(', ')}`);
  return a;
}

function resolveStatus(type: ObjectType, ref: string | null | undefined): string | null {
  if (ref === null || ref === undefined || ref === '') return null;
  const s = type.statuses.find((x) => x.id === ref || x.name.toLowerCase() === ref.trim().toLowerCase());
  if (!s) throw refuse(`${type.name} has no status ${ref}. It has: ${type.statuses.map((x) => x.name).join(', ') || 'none'}`);
  return s.id;
}

/** Finds one of the run's sources by the name or id the agent gives, refusing any other. */
async function sourcesOf(tx: Tx, run: AgentRun) {
  const { rows: sources } = await tx.query('SELECT id, name FROM app.sources WHERE id = ANY($1::uuid[])', [run.definition.sourceIds]);
  return (ref: string): { id: string; name: string } => {
    const s = sources.find((x) => x.id === ref || x.name.toLowerCase() === ref.trim().toLowerCase());
    if (!s) throw refuse(`${ref} is not one of this run's sources: ${sources.map((x) => x.name).join(', ') || 'it has none'}`);
    return s;
  };
}

export async function resolveEvidence(tx: Tx, run: AgentRun, given: AgentProposal['evidence']): Promise<Resolved['evidence']> {
  if (given.length === 0) return [];
  const sourceOf = await sourcesOf(tx, run);
  return given.map((e) => {
    const s = sourceOf(e.source);
    // Shown as a link to whoever sees the finding, so only a web address is kept as one.
    const link = /^https?:\/\//i.test(e.link?.trim() ?? '') ? e.link!.trim() : null;
    const excerpt = e.excerpt?.trim() || null;
    return { sourceId: s.id, sourceName: s.name, link, excerpt, confidence: e.confidence ?? null, hash: hashEvidence(s.id, link, excerpt) };
  });
}

export async function resolveProposal(tx: Tx, run: AgentRun, m: Metamodel, objectId: string, a: AgentProposal): Promise<Resolved> {
  if (a.kind !== 'link_to_confirm' && !(run.definition.kinds as string[]).includes(a.kind)) throw refuse(`This run may not propose ${a.kind.replaceAll('_', ' ')} findings`);
  const subject = await model.getObject(tx, run.workspaceId, objectId);
  const type = m.objectTypes.find((t) => t.id === subject.objectTypeId)!;
  const evidence = await resolveEvidence(tx, run, a.evidence);
  let p: Proposal;
  switch (a.kind) {
    case 'missing_object': {
      const t = findType(m, a.objectType);
      const name = (a.name ?? '').trim();
      if (!name) throw refuse('Give the missing object a name');
      const { rows: [dupe] } = await tx.query('SELECT id FROM app.objects WHERE workspace_id = $1 AND object_type_id = $2 AND lower(name) = lower($3)', [run.workspaceId, t.id, name]);
      if (dupe) throw refuse(`${t.name} ${name} is already in the model, with id ${dupe.id}. Propose a missing relationship to it instead`);
      const attributes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(a.attributes ?? {})) {
        const def = resolveAttribute(t, k);
        if (!def) continue;
        const err = attributeValueError(def, v);
        if (err) throw refuse(err);
        attributes[def.key] = v;
      }
      const relationships = [];
      for (const r of a.relationships ?? []) {
        const from = await resolveEnd(tx, run, r.from, subject, t.id);
        const to = await resolveEnd(tx, run, r.to, subject, t.id);
        relationships.push(resolveRelationship(m, r.relationshipType, from, to));
      }
      if (!relationships.some((r) => r.sourceId === 'new' || r.targetId === 'new')) throw refuse('Join the missing object to something, normally the reviewed object ("subject"), with at least one relationship');
      p = { objectTypeId: t.id, name, attributes, relationships };
      break;
    }
    case 'missing_relationship': {
      const from = await resolveEnd(tx, run, a.from ?? '', subject, null);
      const to = await resolveEnd(tx, run, a.to ?? '', subject, null);
      if (from.id !== 'subject' && to.id !== 'subject') throw refuse('A missing relationship must involve the reviewed object ("subject")');
      const r = resolveRelationship(m, a.relationshipType ?? '', from, to);
      const q = { ...r, sourceId: r.sourceId === 'subject' ? objectId : r.sourceId, targetId: r.targetId === 'subject' ? objectId : r.targetId };
      const { rows: [exists] } = await tx.query('SELECT 1 FROM app.relationships WHERE relationship_type_id = $1 AND source_id = $2 AND target_id = $3', [q.relationshipTypeId, q.sourceId, q.targetId]);
      if (exists) throw refuse('That relationship is already in the model');
      p = q;
      break;
    }
    case 'attribute_mismatch': {
      const def = resolveAttribute(type, a.attribute);
      if (def === null) {
        const statusId = resolveStatus(type, typeof a.value === 'string' ? a.value : a.status);
        if (statusId === subject.statusId) throw refuse('The object already has that status');
        p = { attributeKey: null, value: statusId, current: subject.statusId };
      } else {
        const err = a.value === null || a.value === undefined ? null : attributeValueError(def, a.value);
        if (err) throw refuse(err);
        if (same(subject.attributes[def.key], a.value)) throw refuse(`${def.name} already has that value`);
        p = { attributeKey: def.key, value: a.value ?? null, current: subject.attributes[def.key] ?? null };
      }
      break;
    }
    case 'possibly_obsolete':
      p = { statusId: resolveStatus(type, a.status) };
      break;
    case 'link_to_confirm': {
      const s = (await sourcesOf(tx, run))(a.source ?? a.evidence[0]!.source);
      const lineage = lineageOf(m.objectTypes, type.id);
      const { rows: locs } = await tx.query('SELECT object_type_id, attribute_key FROM app.source_locators WHERE source_id = $1 AND object_type_id = ANY($2::uuid[])', [s.id, lineage]);
      const loc = lineage.map((t) => locs.find((l) => l.object_type_id === t)).find(Boolean);
      if (!loc?.attribute_key) throw refuse(`${type.name} has no attribute to remember where it is in ${s.name}, so a link cannot be confirmed. Say so in a note instead`);
      const candidates = (a.candidates ?? []).map((c) => ({ label: c.label, value: c.value, link: c.link ?? null }));
      if (candidates.length < 2) throw refuse('A link to confirm needs at least two candidates. With one, use it');
      p = { sourceId: s.id, attributeKey: loc.attribute_key, candidates };
      break;
    }
  }
  const parsed = (proposalSchemas[a.kind] as z.ZodTypeAny).parse(p) as Proposal;
  const confidence = a.confidence ?? Math.max(...evidence.map((e) => e.confidence ?? 0), 0);
  return { kind: a.kind, summary: a.summary, confidence: confidence || null, proposal: parsed, evidence };
}

/** Records whose access read each piece (14.16): the run's requester for a source each person signs in to. */
export async function addEvidence(tx: Tx, run: AgentRun, findingId: string, evidence: Resolved['evidence']) {
  const { rows } = await tx.query('SELECT evidence_hash FROM app.finding_evidence WHERE finding_id = $1', [findingId]);
  const have = new Set(rows.map((r) => r.evidence_hash));
  let added = 0;
  for (const e of evidence) {
    if (have.has(e.hash)) continue;
    have.add(e.hash);
    await tx.query(
      `INSERT INTO app.finding_evidence (org_id, finding_id, source_id, source_name, link, excerpt, evidence_hash, confidence, read_as, read_by)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, s.sign_in, CASE WHEN s.sign_in = 'person' THEN $9::uuid END
       FROM (SELECT (SELECT sign_in FROM app.sources WHERE id = $3) AS sign_in) s`,
      [run.orgId, findingId, e.sourceId, e.sourceName, e.link, e.excerpt, e.hash, e.confidence, run.requestedBy],
    );
    added++;
  }
  return added;
}

async function insertFinding(tx: Tx, ctx: Ctx, run: AgentRun, objectId: string, r: Resolved, fingerprint: string) {
  const { rows: [f] } = await tx.query(
    `INSERT INTO app.findings (org_id, workspace_id, object_id, review_id, run_id, kind, fingerprint, summary, proposal, confidence, owner_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [ctx.orgId, run.workspaceId, objectId, run.reviewId, run.id, r.kind, fingerprint, r.summary, JSON.stringify(r.proposal), r.confidence, run.requestedBy],
  );
  await addEvidence(tx, run, f.id, r.evidence);
  await recordChange(tx, ctx, { kind: 'finding', id: f.id, workspaceId: run.workspaceId, action: 'created', after: { objectId, kind: r.kind, summary: r.summary, proposal: r.proposal, runId: run.id, reviewId: run.reviewId } });
  return f.id as string;
}

export type ProposeOutcome = { outcome: 'stored' | 'merged' | 'conflict' | 'suppressed' | 'refused'; findingId?: string; message: string };

/**
 * Takes what the agent proposes, checks it against the metamodel and the model, and stores it, adds its
 * evidence to the same finding from another source, turns a disagreement into a conflict, or drops a
 * repeat of what someone rejected (14.16, 14.18, 14.20, 14.23). A refusal tells the agent why, so it
 * can correct itself, and nothing is stored. A dry run keeps findings on the run only (14.10).
 */
export async function proposeFinding(tx: Tx, ctx: Ctx, run: AgentRun, objectId: string, input: AgentProposal): Promise<ProposeOutcome> {
  if (!run.objectIds.includes(objectId)) throw notFound('Object');
  const m = await loadMetamodel(tx);
  let r: Resolved;
  try {
    r = await resolveProposal(tx, run, m, objectId, input);
  } catch (e) {
    if (e instanceof AppError && e.code === 'finding_refused') {
      await insertSteps(tx, run, [{ kind: 'finding', objectId, detail: { refused: e.message, kind: input.kind, summary: input.summary } }]);
      return { outcome: 'refused', message: e.message };
    }
    if (e instanceof AppError && e.status === 404) return { outcome: 'refused', message: e.message };
    throw e;
  }
  const fingerprint = fingerprintOf(r.kind, objectId, r.proposal);
  const step = async (outcome: string, findingId?: string) => {
    await insertSteps(tx, run, [{ kind: 'finding', objectId, sourceName: r.evidence[0]?.sourceName, detail: { fingerprint, outcome, kind: r.kind, summary: r.summary, ...(findingId ? { findingId } : {}) } }]);
    if (outcome !== 'suppressed') await tx.query('UPDATE app.review_runs SET findings = findings + 1 WHERE id = $1', [run.id]);
  };

  if (run.dryRun) {
    const { rows: [x] } = await tx.query('SELECT dry_findings FROM app.review_runs WHERE id = $1 FOR UPDATE', [run.id]);
    const list = x.dry_findings as any[];
    const existing = list.find((d) => d.fingerprint === fingerprint);
    const evidence = r.evidence.map(({ hash: _hash, ...e }) => e);
    if (existing) existing.evidence.push(...evidence);
    else list.push({ fingerprint, objectId, kind: r.kind, summary: r.summary, proposal: r.proposal, confidence: r.confidence, evidence });
    await tx.query('UPDATE app.review_runs SET dry_findings = $2 WHERE id = $1', [run.id, JSON.stringify(list)]);
    await step(existing ? 'merged' : 'stored');
    return { outcome: existing ? 'merged' : 'stored', message: 'Recorded for the trial. Nothing is stored in the model' };
  }

  // Each person's findings are their own (14.16): only theirs are merged, replaced or remembered as rejected.
  const owner = run.requestedBy;
  // They rejected this, and nothing new supports it (14.18).
  const { rows: rejected } = await tx.query(
    `SELECT f.id, array_agg(e.evidence_hash) AS hashes FROM app.findings f JOIN app.finding_evidence e ON e.finding_id = f.id
     WHERE f.workspace_id = $1 AND f.fingerprint = $2 AND f.status = 'rejected' AND f.owner_id IS NOT DISTINCT FROM $3 GROUP BY f.id`,
    [run.workspaceId, fingerprint, owner],
  );
  if (rejected.some((x) => r.evidence.every((e) => (x.hashes as string[]).includes(e.hash)))) {
    await step('suppressed');
    return { outcome: 'suppressed', message: 'The person who started this run rejected this finding before, on the same evidence, so it was not raised again' };
  }

  const { rows: [open] } = await tx.query(
    `SELECT id FROM app.findings WHERE workspace_id = $1 AND fingerprint = $2 AND status = 'open' AND owner_id IS NOT DISTINCT FROM $3 FOR UPDATE`,
    [run.workspaceId, fingerprint, owner]);
  if (open) {
    await addEvidence(tx, run, open.id, r.evidence);
    if (r.confidence !== null) await tx.query('UPDATE app.findings SET confidence = GREATEST(COALESCE(confidence, 0), $2) WHERE id = $1', [open.id, r.confidence]);
    await step('merged', open.id);
    return { outcome: 'merged', findingId: open.id, message: 'This finding was already open, so the evidence was added to it' };
  }

  if (r.kind === 'attribute_mismatch') {
    const q = r.proposal as Proposal<'attribute_mismatch'>;
    const key = q.attributeKey;
    const newSources = new Set(r.evidence.map((e) => e.sourceId));
    const { rows: [conflictRow] } = await tx.query(
      `SELECT id, proposal FROM app.findings WHERE object_id = $1 AND workspace_id = $2 AND status = 'open' AND kind = 'conflict' AND proposal->'attributeKey' = $3::jsonb
         AND owner_id IS NOT DISTINCT FROM $4 FOR UPDATE`,
      [objectId, run.workspaceId, JSON.stringify(key), owner],
    );
    if (conflictRow) {
      const cp = conflictRow.proposal as Proposal<'conflict'>;
      const match = cp.values.find((v) => same(v.value, q.value));
      if (match) match.sourceIds = [...new Set([...match.sourceIds, ...newSources])];
      else cp.values.push({ value: q.value, sourceIds: [...newSources] });
      await tx.query('UPDATE app.findings SET proposal = $2 WHERE id = $1', [conflictRow.id, JSON.stringify(cp)]);
      await addEvidence(tx, run, conflictRow.id, r.evidence);
      await step('conflict', conflictRow.id);
      return { outcome: 'conflict', findingId: conflictRow.id, message: 'Sources disagree about this value, so it was added to the open conflict' };
    }
    const { rows: rivals } = await tx.query(
      `SELECT f.id, f.proposal, array_agg(e.source_id) AS sources, array_agg(e.id) AS evidence_ids FROM app.findings f JOIN app.finding_evidence e ON e.finding_id = f.id
       WHERE f.object_id = $1 AND f.workspace_id = $2 AND f.status = 'open' AND f.kind = 'attribute_mismatch' AND f.proposal->'attributeKey' = $3::jsonb
         AND f.owner_id IS NOT DISTINCT FROM $4
       GROUP BY f.id`,
      [objectId, run.workspaceId, JSON.stringify(key), owner],
    );
    const rival = rivals[0];
    if (rival) {
      const theirs = new Set((rival.sources as (string | null)[]).filter(Boolean) as string[]);
      if ([...newSources].some((s) => theirs.has(s))) {
        // The same source now says something else: the newer finding replaces the older.
        await closeFinding(tx, ctx, rival.id, 'outdated', 'A later review found a different value');
      } else {
        const values = [{ value: rival.proposal.value, sourceIds: [...theirs] }, { value: q.value, sourceIds: [...newSources] }];
        const resolved: Resolved = { ...r, kind: 'conflict', summary: `Sources disagree about ${key === null ? 'the status' : key}`, proposal: { attributeKey: key, values, current: q.current } };
        const id = await insertFinding(tx, ctx, run, objectId, resolved, fingerprintOf('conflict', objectId, resolved.proposal));
        await tx.query('UPDATE app.finding_evidence SET finding_id = $2 WHERE id = ANY($1::uuid[])', [rival.evidence_ids, id]);
        await closeFinding(tx, ctx, rival.id, 'resolved', 'Became a conflict between sources');
        await step('conflict', id);
        return { outcome: 'conflict', findingId: id, message: 'Another source says something else, so this is now a conflict for a person to resolve' };
      }
    }
  }

  const id = await insertFinding(tx, ctx, run, objectId, r, fingerprint);
  await step('stored', id);
  return { outcome: 'stored', findingId: id, message: 'Stored for a person to accept or reject' };
}
