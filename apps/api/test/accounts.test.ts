import { describe, expect, it } from 'vitest';
import { AccountsError, keycloakAccounts, oneTimePassword } from '../src/accounts.js';

/** Keycloak's token and admin endpoints, answering from a list of users and recording every call. */
function fakeKeycloak() {
  const users = new Map<string, Record<string, unknown>>([
    ['u1', { id: 'u1', username: 'a@example.com', email: 'a@example.com', firstName: 'A', lastName: 'B', enabled: true, attributes: { kept: ['yes'] } }],
  ]);
  const calls: { method: string; url: string; body?: unknown; auth?: string | null }[] = [];
  let tokens = 0;
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : undefined;
    calls.push({ method, url: url.pathname + url.search, body, auth: new Headers(init.headers).get('authorization') });
    const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
    if (url.pathname === '/kc/realms/flow-ea/protocol/openid-connect/token') {
      if (body.client_secret !== 's3cret') return json({ error: 'unauthorized_client' }, 401);
      tokens++;
      return json({ access_token: `t${tokens}`, expires_in: 300 });
    }
    const m = url.pathname.match(/^\/kc\/admin\/realms\/flow-ea\/users(?:\/([^/]+))?(\/reset-password|\/logout)?$/);
    if (!m) return json({}, 404);
    const [, id, action] = m;
    if (!id && method === 'GET') return json([...users.values()].filter((u) => u.email === url.searchParams.get('email')));
    if (!id && method === 'POST') {
      if ([...users.values()].some((u) => u.email === body.email)) return json({ errorMessage: 'User exists' }, 409);
      users.set('u2', { id: 'u2', ...body });
      return new Response(null, { status: 201, headers: { location: 'http://kc/admin/realms/flow-ea/users/u2' } });
    }
    const user = users.get(id!);
    if (!user) return json({}, 404);
    if (!action && method === 'GET') return json(user);
    if (!action && method === 'PUT') { users.set(id!, body); return new Response(null, { status: 204 }); }
    return new Response(null, { status: 204 });
  }) as typeof globalThis.fetch;
  return { fetch, users, calls, tokens: () => tokens };
}

const connect = (k: ReturnType<typeof fakeKeycloak>, clientSecret = 's3cret') =>
  keycloakAccounts({ url: 'http://kc/kc/', realm: 'flow-ea', clientId: 'flow-ea-admin', clientSecret, fetch: k.fetch });

describe('Keycloak accounts (15.11, 15.13, 15.17)', () => {
  it('finds by exact email, creates, and signs in once for several calls', async () => {
    const k = fakeKeycloak();
    const a = connect(k);
    expect(await a.findByEmail('A@example.com')).toBeNull();
    expect(await a.findByEmail('a@example.com')).toEqual({ id: 'u1', email: 'a@example.com', enabled: true });
    expect(await a.create({ email: 'n@example.com', firstName: 'N', lastName: 'P' })).toBe('u2');
    expect(k.users.get('u2')).toMatchObject({ username: 'n@example.com', email: 'n@example.com', firstName: 'N', lastName: 'P', enabled: true });
    expect(k.tokens()).toBe(1);
    expect(k.calls.filter((c) => c.url.includes('/admin/')).every((c) => c.auth === 'Bearer t1')).toBe(true);
    expect(k.calls.find((c) => c.url.startsWith('/kc/admin/realms/flow-ea/users?'))!.url).toContain('exact=true');
  });

  it('sets a temporary password, and disables by sending the whole account back before ending its sessions', async () => {
    const k = fakeKeycloak();
    const a = connect(k);
    await a.disable('u1');
    // Nothing the account had is lost, since Keycloak's user profile can clear what an update leaves out.
    expect(k.users.get('u1')).toMatchObject({ enabled: false, firstName: 'A', lastName: 'B', attributes: { kept: ['yes'] } });
    expect(k.calls.at(-1)).toMatchObject({ method: 'POST', url: '/kc/admin/realms/flow-ea/users/u1/logout' });

    await a.setTemporaryPassword('u1', 'abcd-efgh-jkmn-pqrs');
    expect(k.users.get('u1')!.enabled).toBe(true);
    expect(k.calls.at(-1)).toMatchObject({ method: 'PUT', url: '/kc/admin/realms/flow-ea/users/u1/reset-password', body: { type: 'password', value: 'abcd-efgh-jkmn-pqrs', temporary: true } });

    await a.setNames('u1', { firstName: 'C', lastName: 'D' });
    expect(k.users.get('u1')).toMatchObject({ firstName: 'C', lastName: 'D', enabled: true, attributes: { kept: ['yes'] } });

    // Enabling an enabled account changes nothing.
    const before = k.calls.length;
    await a.enable('u1');
    expect(k.calls.slice(before).map((c) => c.method)).toEqual(['GET']);
  });

  it('reports a refused sign-in or call as an AccountsError', async () => {
    await expect(connect(fakeKeycloak(), 'wrong').findByEmail('a@example.com')).rejects.toThrow(AccountsError);
    const k = fakeKeycloak();
    await expect(connect(k).create({ email: 'a@example.com', firstName: 'A', lastName: 'B' })).rejects.toThrow(/409/);
    await expect(connect(k).disable('missing')).rejects.toThrow(AccountsError);
  });

  it('makes one-time passwords of 16 characters without look-alikes, different each time', () => {
    const seen = new Set(Array.from({ length: 200 }, oneTimePassword));
    expect(seen.size).toBe(200);
    for (const p of seen) expect(p).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{4}(-[A-HJ-NP-Za-hj-np-z2-9]{4}){3}$/);
  });
});
