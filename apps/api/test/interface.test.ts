import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ACCESS, hasAccess, ROLES } from '@flow-ea/shared';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asyncApi } from '../spec/asyncapi.js';
import { EVENTS } from '../spec/events.js';
import { openApi } from '../spec/openapi.js';
import { operations } from '../spec/operations.js';
import { ERROR_CODES, WorkspaceExport } from '../spec/schemas.js';
import { buildApp } from '../src/app.js';
import { eventTypeOf, type ChangeAction, type EntityKind } from '../src/changes.js';
import { runNextImport } from '../src/repo/imports.js';
import { differences } from './conformance.js';
import { importModel, ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

/**
 * Keeps the published documentation of the API and events (13.9, 18.13, N21) true. What routes answer is checked by
 * every other test too, through conformance.ts.
 */

const repo = (path: string) => new URL(`../../../${path}`, import.meta.url);
const read = (path: string) => readFileSync(repo(path), 'utf8');
/** The release the documents describe, which is the one docker-compose.yml runs. */
const version = read('docker-compose.yml').match(/FLOW_EA_VERSION:-([^}]+)\}/)![1]!;

describe('the published documents', () => {
  for (const [path, build] of [['apps/docs/public/openapi.json', openApi], ['apps/docs/public/asyncapi.json', asyncApi]] as const) {
    it(`13.9, 18.13: ${path} is up to date`, () => {
      const text = `${JSON.stringify(build(version), null, 2)}\n`;
      if (process.env.UPDATE_SPEC) writeFileSync(repo(path), text);
      expect(readFileSync(repo(path), { encoding: 'utf8', flag: 'a+' }) === text, 'Run npm run spec -w @flow-ea/api').toBe(true);
    });
  }

  it('18.13: the events document is valid AsyncAPI', () => {
    const ajv = new Ajv({ strict: false, logger: false, meta: false, validateSchema: false });
    (addFormats as unknown as (a: Ajv) => void)(ajv);
    const { schemas } = createRequire(import.meta.url)('@asyncapi/specs') as { schemas: Record<string, object> };
    const valid = ajv.compile(schemas['3.0.0']!);
    expect(valid(asyncApi(version)), JSON.stringify(valid.errors?.slice(0, 3))).toBe(true);
  });

  it('13.9: every reference in them leads somewhere, and operations have names of their own', () => {
    for (const doc of [openApi(version), asyncApi(version)]) {
      const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"#\/([^"]+)"/g)].map((m) => m[1]!);
      for (const ref of new Set(refs)) expect(ref.split('/').reduce<any>((x, k) => x?.[k], doc), ref).toBeDefined();
    }
    expect(new Set(operations.map((x) => x.id)).size).toBe(operations.length);
  });
});

describe('the routes', () => {
  it('13.9: every route is documented, and nothing else is', async () => {
    const http = new Set<string>();
    const sockets = new Set<string>();
    const app = buildApp({
      pool: null as never, verifyToken: async () => { throw new Error('unused'); },
      onRoute: (r) => { for (const m of [r.method].flat()) if (m !== 'HEAD' && m !== 'OPTIONS') (r.websocket ? sockets : http).add(`${m} ${r.url}`); },
    });
    await app.ready();
    await app.close();
    expect([...http].sort(), 'Describe each route in apps/api/spec/operations.ts').toEqual(operations.map((x) => `${x.method} ${x.path}`).sort());
    const channels = Object.values(asyncApi(version).channels as Record<string, { address: string }>).map((c) => c.address).filter((a) => a.startsWith('/'));
    expect([...sockets].map((x) => x.replace('GET ', '').replace(/:(\w+)/g, '{$1}')).sort(), 'Describe each socket in apps/api/spec/asyncapi.ts').toEqual(channels.sort());
  });

  it('13.9: requests are checked against schemas the documentation is made from', () => {
    for (const file of ['app.ts', 'reviewRoutes.ts', 'live.ts']) {
      expect(read(`apps/api/src/${file}`), `${file} declares a schema of its own: put it in src/requests.ts and name it in spec/operations.ts`).not.toMatch(/\bz\s*\.\s*(object|record|union|array|string)\(/);
    }
  });

  it('13.9: every error code a route gives is documented', () => {
    const files = ['app.ts', 'reviewRoutes.ts', 'errors.ts', 'modelLibrary.ts', 'sourceSignIn.ts', 'accounts.ts',
      ...['promotion', 'reviews', 'diagrams', 'governance', 'sourceSignIn', 'model', 'connectors', 'members', 'sharing'].map((f) => `repo/${f}.ts`), 'agent/oauth.ts', 'agent/mcp.ts', 'agent/net.ts'];
    for (const file of files) {
      for (const [, code] of read(`apps/api/src/${file}`).matchAll(/(?:AppError\(\d+, |error: )'([a-z_]+)'/g)) expect(Object.keys(ERROR_CODES), `${code} in ${file}`).toContain(code);
    }
  });
});

describe('the events', () => {
  it('18.13: every event the API can emit is documented, and nothing else is', () => {
    // Typed so that a new kind or action does not compile until it is listed here.
    const kinds: Record<EntityKind, true> = {
      object_type: true, relationship_type: true, diagram_type: true, attribute: true, status: true, object: true, relationship: true, diagram: true, domain: true, organisation: true,
      share_link: true, workspace: true, source: true, review: true, governance_task: true, finding: true, member: true,
    };
    const actions: Record<ChangeAction, true> = {
      created: true, updated: true, deleted: true, archived: true, restored: true, reset: true, copied: true, emptied: true, accepted: true, rejected: true, closed: true,
    };
    const archivable = new Set(['object', 'relationship']);
    const possible = Object.keys(kinds).flatMap((k) => Object.keys(actions).flatMap((a) => {
      const type = eventTypeOf(k as EntityKind, a as ChangeAction);
      // Only objects and relationships are ever archived (section 18).
      return type && !((a === 'archived' || a === 'restored') && !archivable.has(k)) ? [type] : [];
    }));
    expect(EVENTS.map((e) => e.type).sort()).toEqual(possible.sort());
  });
});

describe('what is documented about who may call', () => {
  let t: TestApp;
  beforeAll(async () => { t = await startTestApp(); });
  afterAll(async () => { await t.stop(); });

  it('13.9, N7: each role can use exactly the operations the documentation says it can', async () => {
    const s = await seedOrg(t, 'who-');
    const governance = t.as('who-governance');
    await governance.get('/api/me');
    ok(await s.admin.post(`/api/orgs/${s.org}/members`, { email: 'who-governance@example.com', roles: ['governance'] }), 201);
    const address = (path: string) => path.replace(':org', s.org).replace(/:\w+/g, () => crypto.randomUUID());
    const call = (who: string | null, x: (typeof operations)[number]) => t.app.inject({
      method: x.method, url: `${address(x.path)}${x.sampleQuery ? `?${x.sampleQuery}` : ''}`,
      headers: { ...(who ? { authorization: `Bearer ${who}` } : {}), ...(x.bodyText ? { 'content-type': 'text/plain' } : {}) },
      ...(x.method === 'GET' ? {} : { payload: (x.sample ?? {}) as object }),
    });
    const wrong: string[] = [];
    for (const x of operations) {
      const anonymous = (await call(null, x)).statusCode;
      if ((anonymous === 401) === (x.who === 'public')) wrong.push(`${x.id}: ${anonymous} without a token`);
      if (x.who === 'agent' && (await call('who-admin', x)).statusCode !== 403) wrong.push(`${x.id}: lets a person in`);
      if (!(x.who in ACCESS)) continue;
      for (const role of ROLES) {
        const res = await call(`who-${role}`, x);
        const refused = res.statusCode === 403 && res.json().error === 'forbidden';
        if (refused === hasAccess([role], ACCESS[x.who as keyof typeof ACCESS])) wrong.push(`${x.id}: ${role} gets ${res.statusCode}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('13.9: answers no other test asks for are as documented', async () => {
    const s = await seedOrg(t, 'rest-');
    ok(await importModel(s.admin, s.M, 'enterprise-basics'), 201);
    const O = `/api/orgs/${s.org}`;
    const m = ok(await s.admin.get(s.M));
    const type = m.objectTypes.find((x: any) => x.name === 'Application');
    ok(await s.viewer.get(O));
    ok(await s.admin.patch(O, { name: 'Renamed' }));
    ok(await s.viewer.get(`${O}/sharing`));
    ok(await s.viewer.get(`${O}/diagram-defaults`));
    ok(await s.admin.get(`${s.W}/imports`));
    ok(await t.as('rest-nobody').get('/api/health'));
    const status = ok(await s.admin.post(`${s.M}/object-types/${type.id}/statuses`, { name: 'Trial' }), 201);
    ok(await s.admin.patch(`${s.M}/statuses/${status.id}`, { name: 'Pilot' }));
    const domain = ok(await s.architect.post(`${s.W}/domains`, { name: 'Sales' }), 201);
    ok(await s.architect.patch(`${s.W}/domains/${domain.id}`, { name: 'Marketing' }));
    ok(await s.viewer.get(`${s.W}/domains`));

    const object = async (name: string) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: type.id, name, domainId: domain.id, links: [{ label: 'Wiki', url: 'https://example.com' }] }), 201).id as string;
    const [a, b] = [await object('CRM'), await object('Billing')];
    const [choice] = ok(await s.viewer.get(`${s.W}/relationship-options?sourceId=${a}&targetId=${b}`));
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: choice.relationshipTypeId, sourceId: choice.sourceId, targetId: choice.targetId }), 201);

    const matrixType = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Grid', renderer: 'matrix', objectTypeIds: [type.id] }), 201).id;
    const matrix = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: matrixType, matrix: { rowTypeId: type.id, columnTypeId: type.id } }), 201).id;
    const { token } = ok(await s.architect.post(`${s.W}/diagrams/${matrix}/share-links`, {}), 201);
    ok(await s.viewer.get(`/api/share/${token}/w/diagrams/${matrix}/info`));
    ok(await s.viewer.get(`/api/share/${token}/w/diagrams/${matrix}/matrix`));
    ok(await s.viewer.post(`/api/share/${token}/w/diagrams/${matrix}/view`), 204);

    // Sent as it is read, so the check every answer gets cannot see it whole.
    expect(differences(WorkspaceExport, ok(await s.viewer.get(`${s.W}/export`)))).toEqual([]);
  });

  it('13.9: the steps in the guide to using the API work as written', async () => {
    const s = await seedOrg(t, 'guide-');
    ok(await importModel(s.admin, s.M, 'enterprise-basics'), 201);
    // An integration signs in once, so that adding it makes no account and no one-time password.
    const program = t.as('guide-nightly');
    expect(ok(await program.get('/api/me')).organisations).toEqual([]);
    const accounts = t.accounts.size;
    expect(ok(await s.admin.post(`/api/orgs/${s.org}/members`, { email: 'guide-nightly@example.com', roles: ['admin'] }), 201).oneTimePassword ?? null).toBeNull();
    expect(t.accounts.size).toBe(accounts);
    const me = ok(await program.get('/api/me'));
    expect(me.organisations[0].id).toBe(s.org);

    const workspaces = ok(await program.get(`/api/orgs/${s.org}/workspaces`));
    expect(workspaces[0]).toMatchObject({ live: false, editing: false });
    const type = ok(await program.get(s.M)).objectTypes.find((x: any) => x.name === 'Application').id;
    const create = async (name: string) => ok(await program.post(`${s.W}/objects`, { objectTypeId: type, name }), 201);
    const object = await create('Payroll');
    expect(ok(await program.patch(`${s.W}/objects/${object.id}`, { version: object.version, name: 'Payroll and expenses' })).version).toBe(object.version + 1);
    expect((await program.patch(`${s.W}/objects/${object.id}`, { version: object.version, name: 'Late' })).status).toBe(409);

    // The bulk change leaves other values alone, and an object's own change replaces them all.
    for (const name of ['Note', 'Cost']) ok(await s.admin.post(`${s.M}/object-types/${type}/attributes`, { name, type: 'text' }), 201);
    ok(await program.post(`${s.W}/objects/bulk`, { ids: [object.id], attributes: { note: 'a' } }));
    ok(await program.post(`${s.W}/objects/bulk`, { ids: [object.id], attributes: { cost: 'b' } }));
    const both = ok(await program.get(`${s.W}/objects/${object.id}`));
    expect(both.attributes).toMatchObject({ note: 'a', cost: 'b' });
    expect(ok(await program.patch(`${s.W}/objects/${object.id}`, { version: both.version, attributes: { note: 'c' } })).attributes.cost ?? null).toBeNull();

    const other = await create('Ledger');
    const [{ relationshipTypeId, sourceId, targetId }] = ok(await program.get(`${s.W}/relationship-options?sourceId=${object.id}&targetId=${other.id}`));
    ok(await program.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId }), 201);
    expect(ok(await program.post(`${s.W}/objects/query`, { objectTypeId: type, q: 'pay', sort: 'updated', dir: 'desc', limit: 50 })).total).toBe(1);

    const upload = await t.app.inject({ method: 'POST', url: `${s.W}/imports?format=csv&filename=apps.csv`, headers: { authorization: 'Bearer guide-nightly', 'content-type': 'text/plain' }, payload: 'name\nLedger\nTimesheets\n' });
    const imports = `${s.W}/imports/${upload.json().id}`;
    for (const dryRun of [true, false]) {
      ok(await program.post(`${imports}/run`, { dryRun, options: { target: 'objects', objectTypeId: type, matchKey: 'name', columns: { name: 'name' } } }));
      expect(ok(await program.get(imports)).status).toBe('queued');
      await runNextImport(t.workerPool, t.pool, () => undefined);
      expect(ok(await program.get(imports))).toMatchObject({ status: 'done', report: { dryRun, objects: { created: 1, unchanged: 1 } } });
    }
    const [event] = ok(await program.get(`/api/orgs/${s.org}/events?type=object.created&limit=20`));
    expect(event).toMatchObject({ type: 'object.created', route: 'import', actor: { id: me.user.id }, item: { state: { name: 'Timesheets' } } });
  });

  it('13.9, 18.13: pages that link to an operation name one that exists', () => {
    const slugs = new Set(operations.map((x) => x.id.toLowerCase()));
    for (const file of readdirSync(repo('apps/docs/src/content/docs'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.mdx?$/.test(f))) {
      for (const [, slug] of read(`apps/docs/src/content/docs/${file}`).matchAll(/\/docs\/reference\/api\/operations\/([\w-]+)\//g)) expect([...slugs], `${slug} in ${file}`).toContain(slug);
    }
    const page = read('apps/docs/src/content/docs/reference/events.mdx');
    for (const kind of new Set(EVENTS.map((e) => e.type.split('.')[0]!))) expect(page, `Add ${kind} to reference/events.mdx`).toContain(`<Messages of="${kind}" />`);
  });
});
