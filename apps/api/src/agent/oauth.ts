import {
  discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, registerClient, selectClientAuthMethod, startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js';
import { InvalidClientError, InvalidGrantError, OAuthError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { checkResourceAllowed } from '@modelcontextprotocol/sdk/shared/auth-utils.js';
import { OAuthTokensSchema, type AuthorizationServerMetadata, type OAuthClientInformationMixed, type OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { AppError, conflict } from '../errors.js';
import { assertReachable, guardedFetch } from './net.js';

/**
 * Signing in to sources with OAuth (14.6, 14.26), as the MCP specification describes: the source names
 * its sign-in server, which says where to send people and where to get tokens. Flow signs in as a
 * client an Administrator entered, as a client described by a document it publishes, or as one it
 * registers itself, in that order. Every address a source points to goes through the private-address
 * check, and must use https unless the source is allowed a private address, so that a source cannot
 * point a token request at an internal service. Nothing here touches the database.
 */

export interface SignInTarget { name: string; url: string; allowPrivate: boolean; scope: string }
export interface Discovery {
  authorizationServerUrl: string;
  metadata: AuthorizationServerMetadata;
  /** The resource to ask tokens for (RFC 8707), when the source names itself. */
  resource: URL | undefined;
  scope: string | undefined;
}
/** The client Flow signs in as. registeredFor is the return address a registered client was made for, or null for one entered. */
export interface ClientRecord { clientId: string; clientSecret: string | null; registeredFor: string | null }
export interface Tokens { access: string; refresh: string | null; expiresAt: Date | null }

/** Where the client metadata document is served, under the deployment's public address. */
export const CLIENT_METADATA_PATH = '/api/oauth/client.json';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function requireHttps(url: string, allowPrivate: boolean, name: string) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw conflict(`${name} gave a sign-in address that is not a web address`);
  }
  if (u.protocol === 'https:' || (allowPrivate && u.protocol === 'http:')) return;
  throw conflict(`${name} gave a sign-in address that does not use https: ${u.origin}`);
}

/** A fetch for sign-in addresses: https only unless private addresses are allowed, checked as each resolves. */
export function signInFetch(t: { name: string; allowPrivate: boolean }, base: typeof fetch = fetch): typeof fetch {
  const guarded = guardedFetch(t.allowPrivate, base);
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requireHttps(url, t.allowPrivate, t.name);
    return guarded(input, init);
  }) as typeof fetch;
}

/** Finds the source's sign-in server and what it offers. */
export async function discover(t: SignInTarget, base: typeof fetch = fetch): Promise<Discovery> {
  await assertReachable(t.url, t.allowPrivate);
  let info: Awaited<ReturnType<typeof discoverOAuthServerInfo>>;
  try {
    info = await discoverOAuthServerInfo(t.url, { fetchFn: signInFetch(t, base) });
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw conflict(`How to sign in to ${t.name} could not be found: ${message(e)}`);
  }
  const m = info.authorizationServerMetadata;
  if (!m) throw conflict(`${t.name} does not say how to sign in to it. Check its address, or choose that it needs no sign-in`);
  requireHttps(info.authorizationServerUrl, t.allowPrivate, t.name);
  for (const u of [m.authorization_endpoint, m.token_endpoint, m.registration_endpoint]) {
    if (u) requireHttps(u, t.allowPrivate, t.name);
  }
  let resource: URL | undefined;
  if (info.resourceMetadata?.resource) {
    resource = new URL(info.resourceMetadata.resource);
    if (!checkResourceAllowed({ requestedResource: t.url, configuredResource: resource })) {
      throw conflict(`${t.name} says it is ${resource.href}, which is not its address`);
    }
  }
  const offered = info.resourceMetadata?.scopes_supported?.join(' ');
  return { authorizationServerUrl: info.authorizationServerUrl, metadata: m, resource, scope: t.scope || offered || undefined };
}

const asClient = (c: ClientRecord): OAuthClientInformationMixed => ({ client_id: c.clientId, ...(c.clientSecret ? { client_secret: c.clientSecret } : {}) });

/**
 * The client to sign a person in as, and a newly registered one to keep. An entered client is always
 * used; a registered one only for the return address it was registered for.
 */
export async function clientForPeople(t: SignInTarget, d: Discovery, saved: ClientRecord | null, redirectUri: string, publicUrl: string, base: typeof fetch = fetch):
Promise<{ client: OAuthClientInformationMixed; registered?: ClientRecord }> {
  if (saved && (saved.registeredFor === null || saved.registeredFor === redirectUri)) return { client: asClient(saved) };
  if (d.metadata.client_id_metadata_document_supported && publicUrl.startsWith('https://')) {
    return { client: { client_id: `${publicUrl}${CLIENT_METADATA_PATH}` } };
  }
  if (!d.metadata.registration_endpoint) {
    throw conflict(`${t.name} needs a client registered for Flow. An Administrator can register one with it and enter it on the source`);
  }
  try {
    const r = await registerClient(d.authorizationServerUrl, {
      metadata: d.metadata,
      clientMetadata: clientMetadata(redirectUri),
      ...(d.scope ? { scope: d.scope } : {}),
      fetchFn: signInFetch(t, base),
    });
    const registered = { clientId: r.client_id, clientSecret: r.client_secret ?? null, registeredFor: redirectUri };
    return { client: asClient(registered), registered };
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw conflict(`Flow could not register itself with ${t.name}: ${message(e)}. An Administrator can register a client with it and enter it on the source`);
  }
}

/** What Flow says about itself when it registers, or in its client metadata document. */
export function clientMetadata(redirectUri: string, clientId?: string) {
  return {
    ...(clientId ? { client_id: clientId } : {}),
    client_name: 'Flow',
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}

/** The address of the source's sign-in page, and the PKCE verifier to keep until the person returns. */
export async function beginSignIn(d: Discovery, client: OAuthClientInformationMixed, redirectUri: string, state: string) {
  const { authorizationUrl, codeVerifier } = await startAuthorization(d.authorizationServerUrl, {
    metadata: d.metadata, clientInformation: client, redirectUrl: redirectUri, state,
    ...(d.scope ? { scope: d.scope } : {}), ...(d.resource ? { resource: d.resource } : {}),
  });
  return { url: authorizationUrl.href, verifier: codeVerifier };
}

const toTokens = (t: OAuthTokens, previousRefresh: string | null = null): Tokens => ({
  access: t.access_token,
  refresh: t.refresh_token ?? previousRefresh,
  expiresAt: typeof t.expires_in === 'number' ? new Date(Date.now() + t.expires_in * 1000) : null,
});

function signInError(t: SignInTarget, e: unknown, doing: string): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof InvalidGrantError) return new AppError(409, 'sign_in_lapsed', `The sign-in to ${t.name} has expired or was withdrawn. Connect again`);
  if (e instanceof InvalidClientError) return conflict(`${t.name} did not accept Flow's client. An Administrator can check it on the source`);
  if (e instanceof OAuthError) return conflict(`${doing} ${t.name} failed: ${e.message}`);
  return conflict(`${doing} ${t.name} failed: ${message(e)}`);
}

export async function finishSignIn(t: SignInTarget, d: Discovery, client: OAuthClientInformationMixed, code: string, verifier: string, redirectUri: string, base: typeof fetch = fetch): Promise<Tokens> {
  try {
    return toTokens(await exchangeAuthorization(d.authorizationServerUrl, {
      metadata: d.metadata, clientInformation: client, authorizationCode: code, codeVerifier: verifier, redirectUri,
      ...(d.resource ? { resource: d.resource } : {}), fetchFn: signInFetch(t, base),
    }));
  } catch (e) {
    throw signInError(t, e, 'Signing in to');
  }
}

export async function refresh(t: SignInTarget, d: Discovery, client: OAuthClientInformationMixed, refreshToken: string, base: typeof fetch = fetch): Promise<Tokens> {
  try {
    return toTokens(await refreshAuthorization(d.authorizationServerUrl, {
      metadata: d.metadata, clientInformation: client, refreshToken,
      ...(d.resource ? { resource: d.resource } : {}), fetchFn: signInFetch(t, base),
    }), refreshToken);
  } catch (e) {
    throw signInError(t, e, 'Renewing the sign-in to');
  }
}

/** Signs in as the organisation with the client credentials grant. */
export async function signInAsOrganisation(t: SignInTarget, d: Discovery, client: ClientRecord, base: typeof fetch = fetch): Promise<Tokens> {
  if (!client.clientSecret) throw conflict(`Enter the secret of the client ${client.clientId} to sign in to ${t.name} as the organisation`);
  const params = new URLSearchParams({ grant_type: 'client_credentials' });
  if (d.scope) params.set('scope', d.scope);
  if (d.resource) params.set('resource', d.resource.href);
  const headers = new Headers({ 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' });
  const method = selectClientAuthMethod(asClient(client), d.metadata.token_endpoint_auth_methods_supported ?? []);
  if (method === 'client_secret_post') {
    params.set('client_id', client.clientId);
    params.set('client_secret', client.clientSecret);
  } else {
    headers.set('authorization', `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`).toString('base64')}`);
  }
  try {
    const res = await signInFetch(t, base)(d.metadata.token_endpoint, { method: 'POST', headers, body: params });
    const text = await res.text();
    if (!res.ok) {
      let reason = `${res.status}`;
      try { reason = (JSON.parse(text) as { error_description?: string; error?: string }).error_description ?? (JSON.parse(text) as { error?: string }).error ?? reason; } catch { /* not JSON */ }
      throw conflict(`Signing in to ${t.name} as the organisation failed: ${reason}`);
    }
    return toTokens(OAuthTokensSchema.parse(JSON.parse(text)));
  } catch (e) {
    throw signInError(t, e, 'Signing in as the organisation to');
  }
}
