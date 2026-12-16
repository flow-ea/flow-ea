import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Account, Accounts } from '../src/accounts.js';
import { buildApp, type Identity } from '../src/app.js';
import type { Db } from '../src/db.js';
import { startEmbedded } from '../src/embedded.js';
import { migrate } from '../src/migrate.js';
import type { ModelLibrary } from '../src/modelLibrary.js';
import { conformance } from './conformance.js';

const HOST = process.env.TEST_DB_HOST ?? '127.0.0.1:5433';
const SUPERUSER = process.env.TEST_DB_SUPERUSER_PASSWORD ?? 'postgres-dev';
const OWNER = process.env.TEST_DB_OWNER_PASSWORD ?? 'owner-dev';
const APP = process.env.TEST_DB_APP_PASSWORD ?? 'app-dev';
const WORKER = process.env.TEST_DB_WORKER_PASSWORD ?? 'worker-dev';

/** Creates a fresh database using the same roles and migrations as production. */
async function openPostgres() {
  const dbName = `flow_ea_test_${process.pid}_${Date.now()}`;
  const admin = new pg.Client({ connectionString: `postgres://postgres:${SUPERUSER}@${HOST}/flow_ea` });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  const setup = new pg.Client({ connectionString: `postgres://postgres:${SUPERUSER}@${HOST}/${dbName}` });
  await setup.connect();
  await setup.query('CREATE SCHEMA app AUTHORIZATION flow_ea_owner');
  await setup.end();
  await migrate(`postgres://flow_ea_owner:${OWNER}@${HOST}/${dbName}`, () => undefined);

  const pool = new pg.Pool({ connectionString: `postgres://flow_ea_app:${APP}@${HOST}/${dbName}` });
  const workerPool = new pg.Pool({ connectionString: `postgres://flow_ea_worker:${WORKER}@${HOST}/${dbName}` });
  const stop = async () => {
    await pool.end();
    await workerPool.end();
    const a = new pg.Client({ connectionString: `postgres://postgres:${SUPERUSER}@${HOST}/flow_ea` });
    await a.connect();
    await a.query(`DROP DATABASE ${dbName} WITH (FORCE)`);
    await a.end();
  };
  return { pool: pool as Db, workerPool: workerPool as Db, stop };
}

/**
 * Keycloak's accounts, in memory (15.11). An account's id is what a test token for its email would be, so that
 * a test can sign in as the person it added: an example.com address by its local part, any other whole.
 */
export function fakeAccounts() {
  const all = new Map<string, Account & { firstName?: string; lastName?: string; password?: string; temporary?: boolean; loggedOut?: number }>();
  const accounts: Accounts = {
    findByEmail: async (email) => [...all.values()].find((a) => a.email === email.toLowerCase()) ?? null,
    create: async ({ email, firstName, lastName }) => {
      // The same rule as a test token: example.com addresses by their local part, others whole.
      const id = email.endsWith('@example.com') ? email.split('@')[0]! : email;
      all.set(id, { id, email, enabled: true, firstName, lastName });
      return id;
    },
    setTemporaryPassword: async (id, password) => { const a = all.get(id); if (a) Object.assign(a, { enabled: true, password, temporary: true }); },
    enable: async (id) => { const a = all.get(id); if (a) a.enabled = true; },
    setNames: async (id, names) => { const a = all.get(id); if (a) Object.assign(a, names); },
    disable: async (id) => { const a = all.get(id); if (a) Object.assign(a, { enabled: false, loggedOut: (a.loggedOut ?? 0) + 1 }); },
  };
  return { accounts, all };
}

/** Runs the same tests on either database: real Postgres by default, or TEST_DB=embedded for PGlite. */
export async function startTestApp(opts: { openOrgCreation?: boolean; accounts?: boolean; sso?: boolean; modelLibrary?: ModelLibrary } = {}) {
  const { pool, workerPool, stop: stopDatabase } = process.env.TEST_DB === 'embedded' ? await startEmbedded() : await openPostgres();

  // Tokens in tests are just the user's name. Real token checks are covered by the stack smoke test.
  const verifyToken = async (token: string): Promise<Identity> => {
    if (token === 'bad') throw new Error('bad token');
    // Adding |stale makes a token from someone who last entered their password an hour ago, and |sso
    // one from someone who signed in through the company's provider (15.15). A subject holding an @ is
    // also the email address, so that a test can choose its domain.
    const [sub, ...flags] = token.split('|') as [string, ...string[]];
    // A token whose name starts with agent comes from the agent worker's service account (14.23).
    return {
      sub, email: sub.includes('@') ? sub : `${sub}@example.com`, name: sub,
      authTime: Math.floor(Date.now() / 1000) - (flags.includes('stale') ? 3600 : 0),
      ...(sub.startsWith('agent') ? { clientId: 'flow-ea-agent' } : {}),
      ...(flags.includes('sso') ? { identityProvider: 'company' } : {}),
    };
  };
  // No test reaches a model: testing the AI connection answers at once (15.9).
  const createMessage = () => async (params: { model: string }) => ({
    id: 'msg_test', type: 'message', role: 'assistant', model: params.model, content: [{ type: 'text', text: 'connected' }],
    stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
  }) as never;
  // Nor does listing models (15.9): each endpoint asked for its models is recorded, key included, for tests to check.
  const modelRequests: { url: string; token: string; authStyle: string }[] = [];
  const listModels = async (ai: { url: string; token: string; authStyle: string }) => {
    modelRequests.push({ url: ai.url, token: ai.token, authStyle: ai.authStyle });
    if (ai.url.includes('no-models')) throw new Error('This endpoint has no Models API');
    return [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }, { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }];
  };
  // Sources send people back to this address after signing in (14.26). Tests play the browser, so it is never visited.
  // Tests create many organisations, so creation is open unless a test asks otherwise (15.18).
  const accounts = fakeAccounts();
  const app = buildApp({
    pool, verifyToken, workerPool, createMessage, listModels, publicUrl: 'http://flow-ea.test', logger: !!process.env.TEST_LOG,
    openOrgCreation: opts.openOrgCreation ?? true, accounts: opts.accounts === false ? null : accounts.accounts,
    // A company provider is connected unless a test asks otherwise. It changes nothing until an organisation uses it (15.15).
    sso: opts.sso === false ? null : { alias: 'company', name: 'Company' },
    // No model library unless a test gives one (1.26), so that no test reaches GitHub.
    modelLibrary: opts.modelLibrary ?? null,
  });
  // Whatever a test asks for, its answers and the events it causes must be as documented (13.9, 18.13).
  const documented = conformance(app);
  await app.ready();

  const as = (user: string) => {
    const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await app.inject({
        method, url, headers: { authorization: `Bearer ${user}`, ...headers },
        ...(body === undefined ? {} : { payload: body as object }),
      });
      const parsed = res.body && res.headers['content-type']?.toString().includes('json') ? JSON.parse(res.body) : res.body;
      return { status: res.statusCode, body: parsed };
    };
    return {
      get: (url: string) => call('GET', url),
      post: (url: string, body?: unknown, headers?: Record<string, string>) => call('POST', url, body ?? {}, headers),
      patch: (url: string, body: unknown) => call('PATCH', url, body),
      del: (url: string) => call('DELETE', url),
      send: call,
    };
  };

  const stop = async () => {
    await app.close();
    const { rows } = await workerPool.query('SELECT payload FROM app.events');
    await stopDatabase();
    for (const r of rows) documented.event(r.payload);
    documented.assert();
  };
  return { app, pool, workerPool, as, stop, modelRequests, accounts: accounts.all };
}
export type TestApp = Awaited<ReturnType<typeof startTestApp>>;

/** An organisation with one workspace and a member in each role. */
export async function seedOrg(t: TestApp, prefix = '') {
  const admin = t.as(`${prefix}admin`);
  const architect = t.as(`${prefix}architect`);
  const viewer = t.as(`${prefix}viewer`);
  const billing = t.as(`${prefix}billing`);
  const org = (await admin.post('/api/orgs', { name: `${prefix}Org` })).body.id as string;
  for (const [who, client, role] of [['architect', architect, 'architect'], ['viewer', viewer, 'viewer'], ['billing', billing, 'billing']] as const) {
    await client.get('/api/me');
    const r = await admin.post(`/api/orgs/${org}/members`, { email: `${prefix}${who}@example.com`, roles: [role] });
    if (r.status !== 201) throw new Error(JSON.stringify(r));
  }
  const ws = (await admin.post(`/api/orgs/${org}/workspaces`, { name: 'Main' })).body.id as string;
  return { org, ws, admin, architect, viewer, billing, M: `/api/orgs/${org}/metamodel`, W: `/api/orgs/${org}/workspaces/${ws}` };
}

/** Imports a copy of a model from flow-ea/flow-models (packages/shared/fixtures), as an Administrator would a file. */
export async function importModel(client: { post: (path: string, body?: unknown) => Promise<{ status: number; body: any }> }, M: string, name: 'enterprise-basics' | 'leanix-v4') {
  const content = readFileSync(new URL(`../../../packages/shared/fixtures/${name}.json`, import.meta.url), 'utf8');
  return client.post(`${M}/import`, { format: 'json', content });
}

export const ok = <T extends { status: number; body: any }>(r: T, status = 200): any => {
  if (r.status !== status) throw new Error(`Expected ${status}, got ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body;
};
