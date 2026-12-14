import { CONNECT_CALLBACK_PATH } from '@flow-ea/shared';
import {
  beginSignIn, clientForPeople, discover, finishSignIn, refresh, signInAsOrganisation, type Discovery, type SignInTarget, type Tokens,
} from './agent/oauth.js';
import type { Ctx } from './context.js';
import type { Tx } from './db.js';
import { AppError, conflict } from './errors.js';
import * as signIns from './repo/sourceSignIn.js';

/**
 * Signing in to sources (14.26), and handing out access tokens to whoever reads them: the agent worker
 * for a run, or an Administrator testing a source. Each step that calls a source runs between
 * transactions, never inside one, so a slow sign-in server holds no database connection. Only this
 * module reads refresh tokens.
 */

/** Opens a transaction of its own each time it is called. */
export type InTx = <T>(fn: (tx: Tx, ctx: Ctx) => Promise<T>) => Promise<T>;
export interface SignInDeps { publicUrl: string | null; fetch?: typeof fetch }

const target = (s: signIns.SignInSource): SignInTarget => ({ name: s.name, url: s.url, allowPrivate: s.allowPrivate, scope: s.scope });

export function callbackUrl(publicUrl: string | null): string {
  if (!publicUrl) throw conflict('This server has no PUBLIC_URL, so nobody can sign in to sources. See /docs/operations/reviews-against-sources/');
  return `${publicUrl}${CONNECT_CALLBACK_PATH}`;
}

/** Starts my sign-in to a source: returns the address of its sign-in page to send me to. */
export async function startConnect(inTx: InTx, deps: SignInDeps, sourceId: string, returnTo: string | null): Promise<{ url: string }> {
  const redirectUri = callbackUrl(deps.publicUrl);
  const source = await inTx((tx, ctx) => signIns.signInSource(tx, ctx.orgId, sourceId));
  if (source.signIn !== 'person') throw conflict(`${source.name} is not signed in to by each person`);
  const d = await discover(target(source), deps.fetch);
  const { client, registered } = await clientForPeople(target(source), d, source.client, redirectUri, deps.publicUrl!, deps.fetch);
  return inTx(async (tx, ctx) => {
    if (registered) await signIns.saveRegisteredClient(tx, ctx.orgId, source.id, registered);
    const state = signIns.newState(ctx.orgId);
    const { url, verifier } = await beginSignIn(d, client, redirectUri, state);
    await signIns.savePending(tx, ctx, { state, sourceId: source.id, verifier, redirectUri, returnTo });
    return { url };
  });
}

/** Finishes my sign-in when the source sends me back, and returns where to go next. */
export async function finishConnect(inTx: InTx, deps: SignInDeps, input: { state: string; code?: string | undefined; error?: string | undefined; errorDescription?: string | undefined }) {
  const pending = await inTx((tx, ctx) => signIns.takePending(tx, ctx, input.state));
  const source = await inTx((tx, ctx) => signIns.signInSource(tx, ctx.orgId, pending.sourceId));
  if (input.error || !input.code) {
    const why = input.error === 'access_denied' ? 'you did not allow it' : input.errorDescription ?? input.error ?? 'no code came back';
    throw conflict(`${source.name} did not sign you in: ${why}`);
  }
  const d = await discover(target(source), deps.fetch);
  const { client } = await clientForPeople(target(source), d, source.client, pending.redirectUri, deps.publicUrl ?? '', deps.fetch);
  const tokens = await finishSignIn(target(source), d, client, input.code, pending.verifier, pending.redirectUri, deps.fetch);
  await inTx((tx, ctx) => signIns.saveConnection(tx, ctx, source.id, ctx.userId, tokens));
  return { sourceId: source.id, sourceName: source.name, returnTo: pending.returnTo };
}

const SOON_MS = 60_000;
const WAIT_MS = 300;
const WAIT_TRIES = 40;
const usable = (c: signIns.Connection | null): c is signIns.Connection & { access: string } =>
  !!c?.access && c.status === 'connected' && (!c.expiresAt || c.expiresAt.getTime() > Date.now() + SOON_MS);

/**
 * An access token for a source: a person's own, for a source each person signs in to, or the
 * organisation's. Renewed first when it is about to expire, or when the source refused it (fresh).
 * Null for a source that needs no sign-in.
 */
export async function accessToken(inTx: InTx, deps: SignInDeps, sourceId: string, personId: string | null, fresh: boolean): Promise<{ token: string | null; signIn: signIns.SignInSource['signIn'] }> {
  const source = await inTx((tx, ctx) => signIns.signInSource(tx, ctx.orgId, sourceId));
  if (source.signIn === 'none') return { token: null, signIn: 'none' };
  const userId = source.signIn === 'person' ? personId : null;
  if (source.signIn === 'person' && !userId) throw new AppError(409, 'not_connected', `Nobody's sign-in to ${source.name} can be used for this`);
  let seen = await inTx(async (tx, ctx) => {
    if (!userId) await signIns.ensureOrganisationConnection(tx, ctx.orgId, source.id);
    return signIns.connectionOf(tx, ctx.orgId, source.id, userId);
  });
  if (userId && (!seen || seen.status === 'lapsed')) {
    throw new AppError(409, 'not_connected', seen ? `The sign-in to ${source.name} has lapsed. Connect to it again` : `Connect to ${source.name} first`);
  }
  if (!fresh && usable(seen)) return { token: seen.access, signIn: source.signIn };
  const refusedToken = fresh ? seen?.access ?? null : null;

  for (let i = 0; i < WAIT_TRIES; i++) {
    const current = seen!;
    const claimed = await inTx((tx) => signIns.claimRefresh(tx, current.id, current.refreshedAt));
    if (claimed) return { token: await renew(inTx, deps, source, current), signIn: source.signIn };
    // Someone else is renewing it, or just has: use theirs once it is there.
    await new Promise((r) => setTimeout(r, WAIT_MS));
    seen = await inTx((tx, ctx) => signIns.readConnection(tx, ctx.orgId, current.id));
    if (!seen) throw new AppError(409, 'not_connected', `Connect to ${source.name} first`);
    if (userId && seen.status === 'lapsed') throw new AppError(409, 'not_connected', `The sign-in to ${source.name} has lapsed. Connect to it again`);
    if (usable(seen) && seen.access !== refusedToken) return { token: seen.access, signIn: source.signIn };
  }
  throw conflict(`The sign-in to ${source.name} is taking too long to renew`);
}

async function renew(inTx: InTx, deps: SignInDeps, source: signIns.SignInSource, c: signIns.Connection): Promise<string> {
  let tokens: Tokens;
  try {
    const d: Discovery = await discover(target(source), deps.fetch);
    if (source.signIn === 'organisation') {
      if (!source.client) throw conflict(`Enter the client Flow signs in to ${source.name} as`);
      tokens = await signInAsOrganisation(target(source), d, source.client, deps.fetch);
    } else {
      if (!c.refresh) throw new AppError(409, 'sign_in_lapsed', `The sign-in to ${source.name} has expired. Connect to it again`);
      const { client } = await clientForPeople(target(source), d, source.client, callbackUrl(deps.publicUrl), deps.publicUrl ?? '', deps.fetch);
      tokens = await refresh(target(source), d, client, c.refresh, deps.fetch);
    }
  } catch (e) {
    const lapsed = source.signIn === 'person' && e instanceof AppError && e.code === 'sign_in_lapsed';
    const message = e instanceof Error ? e.message : String(e);
    await inTx((tx) => signIns.markFailed(tx, c.id, message, { lapse: lapsed || source.signIn === 'organisation', forget: lapsed }));
    if (lapsed) throw new AppError(409, 'not_connected', message);
    throw e;
  }
  await inTx((tx, ctx) => signIns.saveRefreshed(tx, ctx.orgId, c.id, tokens));
  return tokens.access;
}
