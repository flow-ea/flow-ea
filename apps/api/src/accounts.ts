import { randomInt } from 'node:crypto';

/** A sign-in account in the identity provider, as far as Flow needs to know it. */
export interface Account { id: string; email: string; enabled: boolean }

/**
 * Makes and disables people's accounts in the identity provider, so that Administrators can add and
 * remove people without its admin console (15.11, 15.13, 15.17). It is called between transactions,
 * never inside one. Flow never stores a password: it makes a one-time one, hands it to the
 * provider as temporary, so the person must choose their own at the next sign-in, and shows it once.
 */
export interface Accounts {
  findByEmail(email: string): Promise<Account | null>;
  create(a: { email: string; firstName: string; lastName: string }): Promise<string>;
  /** Enables the account if need be, and makes the password one the person must replace when they sign in. */
  setTemporaryPassword(id: string, password: string): Promise<void>;
  enable(id: string): Promise<void>;
  /** Corrects the names on an account, for someone added again before they have signed in (15.11). */
  setNames(id: string, names: { firstName: string; lastName: string }): Promise<void>;
  /** Disables the account and ends its sessions, so a refresh token stops working at once. */
  disable(id: string): Promise<void>;
}

/** No look-alike characters (0 and O, 1, l and I), so it can be read out or typed from a note. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

/** 16 characters in four groups, about 92 bits. */
export function oneTimePassword(): string {
  const chars = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
}

export class AccountsError extends Error {}

/**
 * Keycloak's admin REST API, signed in as the flow-ea-admin service account, which holds only
 * view-users and manage-users in its realm. The address is Keycloak's own inside the network.
 */
export function keycloakAccounts(o: { url: string; realm: string; clientId: string; clientSecret: string; fetch?: typeof fetch }): Accounts {
  const f = o.fetch ?? fetch;
  const base = o.url.replace(/\/$/, '');
  const admin = `${base}/admin/realms/${encodeURIComponent(o.realm)}`;
  let token: { value: string; until: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && Date.now() < token.until) return token.value;
    const res = await f(`${base}/realms/${encodeURIComponent(o.realm)}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: o.clientId, client_secret: o.clientSecret }),
    });
    if (!res.ok) throw new AccountsError(`Flow could not sign in to Keycloak as ${o.clientId} (${res.status})`);
    const body = await res.json() as { access_token: string; expires_in: number };
    // Renewed 30 seconds early, so a token never expires in the middle of a call.
    token = { value: body.access_token, until: Date.now() + (body.expires_in - 30) * 1000 };
    return token.value;
  }

  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const res = await f(`${admin}${path}`, {
      method,
      headers: { authorization: `Bearer ${await accessToken()}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new AccountsError(`Keycloak refused ${method} ${path.split('?')[0]} (${res.status})`);
    return res;
  }

  const userPath = (id: string) => `/users/${encodeURIComponent(id)}`;
  // The whole representation is sent back, because Keycloak's user profile can clear what an update leaves out.
  async function setEnabled(id: string, enabled: boolean) {
    const user = await (await call('GET', userPath(id))).json() as Record<string, unknown>;
    if (user.enabled !== enabled) await call('PUT', userPath(id), { ...user, enabled });
  }

  return {
    async findByEmail(email) {
      const res = await call('GET', `/users?exact=true&briefRepresentation=true&email=${encodeURIComponent(email)}`);
      const users = await res.json() as { id: string; email?: string; enabled: boolean }[];
      const u = users.find((x) => x.email?.toLowerCase() === email.toLowerCase());
      return u ? { id: u.id, email: u.email!, enabled: u.enabled } : null;
    },
    async create(a) {
      const res = await call('POST', '/users', { username: a.email, email: a.email, firstName: a.firstName, lastName: a.lastName, enabled: true });
      const id = res.headers.get('location')?.split('/').pop();
      if (!id) throw new AccountsError('Keycloak created the account but did not say where');
      return decodeURIComponent(id);
    },
    async setTemporaryPassword(id, password) {
      await setEnabled(id, true);
      await call('PUT', `${userPath(id)}/reset-password`, { type: 'password', value: password, temporary: true });
    },
    enable: (id) => setEnabled(id, true),
    async setNames(id, names) {
      const user = await (await call('GET', userPath(id))).json() as Record<string, unknown>;
      await call('PUT', userPath(id), { ...user, ...names });
    },
    async disable(id) {
      await setEnabled(id, false);
      await call('POST', `${userPath(id)}/logout`);
    },
  };
}
