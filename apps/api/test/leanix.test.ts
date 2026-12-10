import { LEANIX_LINK_ATTRIBUTE } from '@flow-ea/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { withTx } from '../src/db.js';
import { runNextImport } from '../src/repo/imports.js';
import { ok, seedOrg, startTestApp, type TestApp, importModel } from './helpers.js';

process.env.CONNECTOR_SECRET_KEY = 'test-connector-key';

const TOKEN = 'super-secret-leanix-token';
const URL_BASE = 'https://acme.leanix.net';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [CRM, ERP, CAP, CHILD_CAP, API_, TEAM, ARCHIVED, THING] = [1, 2, 3, 4, 5, 6, 7, 8].map(id) as [string, string, string, string, string, string, string, string];
const rel = (...ids: string[]) => ({ edges: ids.map((x) => ({ node: { factSheet: { id: x, type: 'Any' } } })) });

interface Options { sheets?: Record<string, object[]>; tokenStatus?: number; jwt?: string; graphqlErrors?: string; schema?: 'current' | 'older' | 'none' }
const defaults: Record<string, object[]> = {
  Application: [
    { id: CRM, type: 'Application', name: 'CRM', description: 'Customer records', status: 'ACTIVE', category: 'businessApplication', lifecycle: { asString: 'phaseOut' }, relApplicationToBusinessCapability: rel(CAP), relProviderApplicationToInterface: rel(API_), relConsumerApplicationToInterface: rel(), relToRequires: rel(ERP), businessCriticality: 'high', relApplicationToOther: rel(THING) },
    { id: ERP, type: 'Application', name: 'ERP', description: null, status: 'ACTIVE', category: null, lifecycle: null, relApplicationToBusinessCapability: rel(CAP), relProviderApplicationToInterface: rel(), relConsumerApplicationToInterface: rel(API_), relToRequires: rel(), relApplicationToOther: rel() },
    { id: ARCHIVED, type: 'Application', name: 'Gone', description: '', status: 'ARCHIVED', category: null, lifecycle: null, relApplicationToBusinessCapability: rel(), relProviderApplicationToInterface: rel(), relConsumerApplicationToInterface: rel(), relToRequires: rel(), relApplicationToOther: rel() },
  ],
  BusinessCapability: [
    { id: CAP, type: 'BusinessCapability', name: 'Sales', description: 'Selling', status: 'ACTIVE', relBusinessCapabilityToApplication: rel(CRM, ERP), relToParent: rel() },
    { id: CHILD_CAP, type: 'BusinessCapability', name: 'Quoting', description: '', status: 'ACTIVE', relBusinessCapabilityToApplication: rel(), relToParent: rel(CAP) },
  ],
  Interface: [{ id: API_, type: 'Interface', name: 'Orders API', description: '', status: 'ACTIVE', category: 'api', lifecycle: { asString: 'active' } }],
  Organization: [{ id: TEAM, type: 'Organization', name: 'Sales team', description: '', status: 'ACTIVE', category: 'team' }],
  Spaceship: [{ id: THING, type: 'Spaceship', name: 'Not asked for', status: 'ACTIVE' }],
};

/** Behaves like LeanIX where it matters: a field missing from the schema fails the whole query. */
function fakeLeanix(o: Options = {}) {
  const sheets = o.sheets ?? defaults;
  const calls: { url: string; auth: string; query?: string }[] = [];
  const fieldsOf = (type: string) => [...new Set([...['id', 'type', 'name'], ...(sheets[type] ?? []).flatMap((s) => Object.keys(s))])];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    const auth = String((init?.headers as Record<string, string>).authorization);
    if (url === `${URL_BASE}/services/mtm/v1/oauth2/token`) {
      calls.push({ url, auth });
      if (o.tokenStatus) return reply(o.tokenStatus, {});
      if (auth !== `Basic ${Buffer.from(`apitoken:${TOKEN}`).toString('base64')}`) return reply(401, {});
      return reply(200, { access_token: o.jwt ?? 'plain-bearer' });
    }
    if (url !== `${URL_BASE}/services/pathfinder/v1/graphql`) throw new Error(`Unexpected call to ${url}`);
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    calls.push({ url, auth, query });
    if (o.graphqlErrors) return reply(200, { errors: [{ message: o.graphqlErrors }] });
    if (query.includes('__type')) {
      // LeanIX's guard against abusive introspection: each of these may appear once in a query.
      for (const field of ['__type', 'possibleTypes', 'fields']) {
        if (query.split(new RegExp(`\\b${field}\\b`)).length > 2) return reply(200, { errors: [{ message: `This request is not asking for introspection in good faith - ${field} is present too often!` }] });
      }
      // Real LeanIX has BaseFactSheet, so a query must ask for that. A workspace could still use the older name.
      const schema = o.schema ?? 'current';
      const named = (schema === 'current' && query.includes('"BaseFactSheet"')) || (schema === 'older' && query.includes('"FactSheet"'));
      return reply(200, { data: { __type: named ? { possibleTypes: Object.keys(sheets).map((name) => ({ name, fields: fieldsOf(name).map((f) => ({ name: f })) })) } : null } });
    }
    if (query.includes('first: 1)')) return reply(200, { data: { allFactSheets: { totalCount: 7 } } });
    const type = /keys: \["(\w+)"\]/.exec(query)![1]!;
    const asked = /\.\.\. on \w+ \{ (.*) \} \} \} \} \}$/.exec(query)![1]!;
    for (const f of asked.match(/\b(rel[A-Z]\w*|category|lifecycle|description|status)\b/g) ?? []) if (!fieldsOf(type).includes(f)) return reply(200, { errors: [{ message: `Unknown field ${f}` }] });
    // One to a page, so that paging is exercised.
    const all = sheets[type] ?? [];
    const at = /after: "(\d+)"/.exec(query)?.[1];
    const index = at ? Number(at) : 0;
    return reply(200, { data: { allFactSheets: { pageInfo: { hasNextPage: index + 1 < all.length, endCursor: String(index + 1) }, edges: all.slice(index, index + 1).map((node) => ({ node })) } } });
  };
  return { fetchFn, calls };
}

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

async function setup(prefix: string, on = true) {
  const s = await seedOrg(t, prefix);
  const C = `/api/orgs/${s.org}/connectors/leanix`;
  if (on) {
    ok(await importModel(s.admin, s.M, 'leanix-v4'), 201);
    ok(await s.admin.send('PUT', `${C}/enabled`, { enabled: true }));
  }
  const connect = async () => ok(await s.admin.send('PUT', C, { url: URL_BASE, workspace: 'acme', token: TOKEN }));
  const read = async (o: Options = {}) => {
    const job = ok(await s.admin.post(`${s.W}/imports/leanix`), 201);
    await runNextImport(t.workerPool, t.pool, () => undefined, { fetch: fakeLeanix(o).fetchFn });
    return { id: job.id as string, job: ok(await s.admin.get(`${s.W}/imports/${job.id}`)) };
  };
  const run = async (jobId: string, dryRun: boolean, exclude: { objects?: string[]; relationships?: string[] } = {}) => {
    ok(await s.admin.post(`${s.W}/imports/${jobId}/run`, { dryRun, options: { target: 'leanix', excludeObjects: exclude.objects ?? [], excludeRelationships: exclude.relationships ?? [] } }));
    await runNextImport(t.workerPool, t.pool);
    return ok(await s.admin.get(`${s.W}/imports/${jobId}`));
  };
  const preview = async (jobId: string) => ok(await s.admin.get(`${s.W}/imports/${jobId}/leanix`));
  const objects = async () => {
    const page = ok(await s.admin.post(`${s.W}/objects/query`, { limit: 100 }));
    return page.items as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const relationships = async () => {
    const page = ok(await s.admin.post(`${s.W}/relationships/query`, { limit: 100 }));
    return page.items as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { ...s, C, connect, read, run, preview, objects, relationships };
}

describe('the LeanIX connection in Settings (15.6)', () => {
  it('is for Administrators, never gives the token back, and keeps it out of the database and history', async () => {
    const s = await setup('lxs-');
    expect((await s.architect.send('PUT', s.C, { url: URL_BASE, workspace: 'acme', token: TOKEN })).status).toBe(403);
    expect((await s.architect.get(s.C)).status).toBe(403);
    expect(ok(await s.admin.get(s.C)).settings).toBeNull();

    const saved = await s.connect();
    expect(saved).toMatchObject({ url: URL_BASE, workspace: 'acme', tokenSet: true });
    const read = ok(await s.admin.get(s.C));
    expect(JSON.stringify(read)).not.toContain(TOKEN);
    expect(read.settings.tokenSet).toBe(true);

    const stored = await withTx(t.pool, { orgId: s.org, userId: await adminId(s) }, async (tx) => ({
      settings: (await tx.query('SELECT * FROM app.connector_settings')).rows,
      log: (await tx.query(`SELECT before_state, after_state FROM app.change_log WHERE entity_kind = 'organisation'`)).rows,
    }));
    expect(JSON.stringify(stored)).not.toContain(TOKEN);
    expect(stored.log.length).toBeGreaterThan(0);
  });

  it('only sends a token to LeanIX\'s own https hosts, and asks for it again for a new address', async () => {
    const s = await setup('lxh-');
    for (const url of ['http://acme.leanix.net', 'https://leanix.net.evil.example', 'https://evil.example/acme.leanix.net', 'https://169.254.169.254', 'https://acme.leanix.net:8443']) {
      expect((await s.admin.send('PUT', s.C, { url, workspace: 'acme', token: TOKEN })).status, url).toBe(422);
    }
    // A full page address is fine, and only its host is kept.
    const saved = ok(await s.admin.send('PUT', s.C, { url: 'acme.leanix.net/acme/dashboard', workspace: 'acme', token: TOKEN }));
    expect(saved.url).toBe(URL_BASE);
    ok(await s.admin.send('PUT', s.C, { url: URL_BASE, workspace: 'renamed' }));
    expect((await s.admin.send('PUT', s.C, { url: 'https://other.leanix.net', workspace: 'acme' })).status).toBe(422);
    ok(await s.admin.send('PUT', s.C, { url: 'https://other.leanix.net', workspace: 'acme', token: TOKEN }));
  });

  it('refuses to store a token without a key, and is emptied by a reset and when removed', async () => {
    const s = await setup('lxk-');
    const key = process.env.CONNECTOR_SECRET_KEY;
    delete process.env.CONNECTOR_SECRET_KEY;
    const refused = await s.admin.send('PUT', s.C, { url: URL_BASE, workspace: 'acme', token: TOKEN });
    process.env.CONNECTOR_SECRET_KEY = key;
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('CONNECTOR_SECRET_KEY');

    await s.connect();
    expect((await s.admin.del(s.C)).status).toBe(204);
    expect(ok(await s.admin.get(s.C)).settings).toBeNull();
  });

  it('tests the connection, and reports what LeanIX says', async () => {
    const s = await setup('lxt-');
    await s.connect();
    const app = buildApp({ pool: t.pool, verifyToken: async (x) => ({ sub: x, email: `${x}@example.com`, name: x }), fetch: fakeLeanix().fetchFn });
    await app.ready();
    const res = await app.inject({ method: 'POST', url: `${s.C}/test`, headers: { authorization: 'Bearer lxt-admin' }, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ factSheets: 7 });
    await app.close();
  });
});

describe('importing from LeanIX', () => {
  it('12.8, 15.6: does not exist until an Administrator turns it on, and turning it off keeps the connection', async () => {
    const s = await setup('lxn-', false);
    // Importing the LeanIX model is not enough.
    ok(await importModel(s.admin, s.M, 'leanix-v4'), 201);
    expect(ok(await s.admin.get(s.M)).leanix).toBe(false);
    expect((await s.admin.get(s.C)).status).toBe(404);
    expect((await s.admin.send('PUT', s.C, { url: URL_BASE, workspace: 'acme', token: TOKEN })).status).toBe(404);
    expect((await s.admin.post(`${s.C}/test`)).status).toBe(404);
    expect((await s.admin.get(`${s.W}/imports/leanix`)).status).toBe(404);
    expect((await s.admin.post(`${s.W}/imports/leanix`)).status).toBe(404);
    // Only an Administrator turns it on.
    expect((await s.architect.send('PUT', `${s.C}/enabled`, { enabled: true })).status).toBe(403);
    expect(ok(await s.admin.send('PUT', `${s.C}/enabled`, { enabled: true }))).toEqual({ enabled: true });
    expect(ok(await s.viewer.get(s.M)).leanix).toBe(true);
    expect(ok(await s.admin.get(s.C)).settings).toBeNull();
    await s.connect();
    ok(await s.admin.send('PUT', `${s.C}/enabled`, { enabled: false }));
    expect((await s.admin.get(s.C)).status).toBe(404);
    ok(await s.admin.send('PUT', `${s.C}/enabled`, { enabled: true }));
    expect(ok(await s.admin.get(s.C)).settings).toMatchObject({ url: URL_BASE, workspace: 'acme' });
  });

  it('12.9: is refused without a suitable metamodel, whatever else is set up', async () => {
    const s = await setup('lxm-');
    await s.connect();
    // The model was imported, but its Application type has since been renamed.
    const m = ok(await s.admin.get(s.M));
    const app = m.objectTypes.find((x: any) => x.name === 'Application'); // eslint-disable-line @typescript-eslint/no-explicit-any
    ok(await s.admin.patch(`${s.M}/object-types/${app.id}`, { name: 'System' }));
    const status = ok(await s.admin.get(`${s.W}/imports/leanix`));
    expect(status).toMatchObject({ configured: true, canAddAttributes: false });
    expect(status.missingTypes).toContain('Application');
    const refused = await s.admin.post(`${s.W}/imports/leanix`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('not suitable');
  });

  it('12.9: asks for the connection in Settings first, and is for Administrators', async () => {
    const s = await setup('lxc-');
    const refused = await s.admin.post(`${s.W}/imports/leanix`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('Settings');
    await s.connect();
    expect((await s.architect.post(`${s.W}/imports/leanix`)).status).toBe(403);
    expect((await s.architect.get(`${s.W}/imports/leanix`)).status).toBe(403);
  });

  it('12.9: a metamodel without the attributes can have them added', async () => {
    const s = await setup('lxa-');
    await s.connect();
    const m = ok(await s.admin.get(s.M));
    // The model puts the link on the root type (1.23), so without it every fact sheet type lacks it.
    const link = m.root.attributes.find((a: any) => a.key === LEANIX_LINK_ATTRIBUTE.key); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await s.admin.del(`${s.M}/attributes/${link.id}`)).status).toBeLessThan(300);

    const before = ok(await s.admin.get(`${s.W}/imports/leanix`));
    expect(before.canAddAttributes).toBe(true);
    expect(before.missingAttributes).toHaveLength(12);
    expect(before.missingAttributes).toContainEqual({ type: 'Application', attribute: 'LeanIX fact sheet' });
    expect((await s.admin.post(`${s.W}/imports/leanix`)).status).toBe(409);
    expect((await s.architect.post(`${s.W}/imports/leanix/add-attributes`)).status).toBe(403);
    expect(ok(await s.admin.post(`${s.W}/imports/leanix/add-attributes`))).toEqual({ added: 1 });
    expect(ok(await s.admin.get(`${s.W}/imports/leanix`)).missingAttributes).toEqual([]);
    expect(ok(await s.admin.get(s.M)).root.attributes.map((a: any) => a.key)).toContain(LEANIX_LINK_ATTRIBUTE.key); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it('12.8 and 12.10: reads in the background and offers what the metamodel can hold, by type and by item', async () => {
    const s = await setup('lxr-');
    await s.connect();
    const { id: job, job: read } = await s.read();
    expect(read).toMatchObject({ status: 'uploaded', hasFile: true, format: 'leanix' });
    const p = await s.preview(job);

    const groups = Object.fromEntries(p.objectGroups.map((g: any) => [g.label, g.items.map((i: any) => i.label)])); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(groups).toEqual({
      API: ['Orders API'], Application: ['ERP'], 'Business Application': ['CRM'], 'Business Capability': ['Quoting', 'Sales'], Team: ['Sales team'],
    });
    const relationshipGroups = Object.fromEntries(p.relationshipGroups.map((g: any) => [g.label, g.items.map((i: any) => i.label)])); // eslint-disable-line @typescript-eslint/no-explicit-any
    // Listed from both ends in LeanIX, and offered once. Provider and consumer are told apart.
    expect(relationshipGroups).toEqual({
      'Application supports Business Capability': ['CRM supports Sales', 'ERP supports Sales'],
      'Application provides Interface': ['CRM provides Orders API'],
      'Application consumes Interface': ['ERP consumes Orders API'],
      'Inside a parent': ['Quoting inside Sales'],
    });
    expect(JSON.stringify(p)).not.toContain('Gone');
    expect(JSON.stringify(p)).not.toContain('Not asked for');
    expect(JSON.stringify(p)).not.toContain(TOKEN);
    // What has nowhere to go is shown, not silently dropped.
    expect(p.unmapped).toEqual([{ label: 'Links to Any fact sheets: that type is not being read', count: 1 }]);
  });

  it('12.11: a dry run changes nothing, then name, description, status and a link back come in, and nothing else', async () => {
    const s = await setup('lxi-');
    await s.connect();
    const { id: job } = await s.read();
    const dry = await s.run(job, true);
    expect(dry.report).toMatchObject({ dryRun: true, objects: { created: 6, rejected: 0 }, relationships: { created: 5, rejected: 0 } });
    expect(await s.objects()).toHaveLength(0);

    const real = await s.run(job, false);
    expect(real.report).toMatchObject({ dryRun: false, objects: { created: 6 }, relationships: { created: 5 } });
    expect(real.hasFile).toBe(false);

    const m = ok(await s.admin.get(s.M));
    const typeName = (x: string) => m.objectTypes.find((y: any) => y.id === x)?.name; // eslint-disable-line @typescript-eslint/no-explicit-any
    const list = await s.objects();
    const crm = list.find((o) => o.name === 'CRM');
    expect(typeName(crm.objectTypeId)).toBe('Business Application');
    expect(crm.attributes).toEqual({ description: 'Customer records', leanix_fact_sheet: `${URL_BASE}/acme/factsheet/Application/${CRM}` });
    const status = m.objectTypes.find((y: any) => y.name === 'Application').statuses.find((x: any) => x.id === crm.statusId); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(status.name).toBe('Phase Out');
    const erp = list.find((o) => o.name === 'ERP');
    expect(erp.attributes).toEqual({ leanix_fact_sheet: `${URL_BASE}/acme/factsheet/Application/${ERP}` });
    expect(list.find((o) => o.name === 'Quoting').parentId).toBe(list.find((o) => o.name === 'Sales').id);
    expect((await s.relationships())).toHaveLength(5);
  });

  it('12.10: leaves out what was unticked, and a relationship or parent goes with either of its objects', async () => {
    const s = await setup('lxx-');
    await s.connect();
    const { id: job } = await s.read();
    const p = await s.preview(job);
    const items = p.relationshipGroups.flatMap((g: any) => g.items); // eslint-disable-line @typescript-eslint/no-explicit-any
    const item = (label: string) => items.find((i: any) => i.label === label); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(item('CRM supports Sales').ends).toEqual([CRM, CAP]);
    expect(item('Quoting inside Sales').ends).toEqual([CHILD_CAP, CAP]);

    const report = (await s.run(job, false, { objects: [ERP, TEAM], relationships: [item('CRM provides Orders API').id] })).report;
    expect(report.objects.created).toBe(4);
    // ERP's two go with it, and are not rejections: nobody could have chosen them. Quoting's parent brings the second.
    expect(report.relationships).toMatchObject({ created: 2, rejected: 0 });
    expect(report.rejections).toEqual([]);
    expect((await s.objects()).map((o) => o.name).sort()).toEqual(['CRM', 'Orders API', 'Quoting', 'Sales']);
    expect((await s.relationships())).toHaveLength(2);
  });

  it('12.10: unticking a type removes what relies on it, even if a request still asks for it', async () => {
    const s = await setup('lxy-');
    await s.connect();
    const { id: job } = await s.read();
    // Sales and Quoting are the only Business Capabilities, and nothing here excludes a relationship.
    const report = (await s.run(job, false, { objects: [CAP, CHILD_CAP] })).report;
    expect(report.objects.created).toBe(4);
    expect(report.relationships).toMatchObject({ created: 2, rejected: 0 });
    expect(await s.relationships()).toHaveLength(2);
    expect((await s.objects()).map((o) => o.name)).not.toContain('Sales');

    const child = await setup('lxy2-');
    await child.connect();
    const second = await child.read();
    const result = (await child.run(second.id, false, { objects: [CAP] })).report;
    expect(result.rejectionsTotal).toBe(0);
    // Its parent is not being imported, so it arrives with none rather than being refused.
    expect((await child.objects()).find((o) => o.name === 'Quoting').parentId).toBeNull();
  });

  it('12.12: importing again updates by the link, and adds relationships once both objects are ticked', async () => {
    const s = await setup('lxu-');
    await s.connect();
    const first = await s.read();
    await s.run(first.id, false, { objects: [ERP] });
    const before = await s.objects();
    const crmBefore = before.find((o) => o.name === 'CRM');
    const renamed = JSON.parse(JSON.stringify(defaults)) as Record<string, any[]>; // eslint-disable-line @typescript-eslint/no-explicit-any
    renamed.Application![0].name = 'CRM Cloud';

    const second = await s.read({ sheets: renamed });
    const p = await s.preview(second.id);
    expect(p.objectGroups.flatMap((g: any) => g.items).map((i: any) => i.label)).toContain('CRM Cloud'); // eslint-disable-line @typescript-eslint/no-explicit-any
    // Only ERP is ticked. Sales is already in the workspace, but is not being imported, so nothing links them.
    const report = (await s.run(second.id, false, { objects: [CRM, CAP, CHILD_CAP, API_, TEAM] })).report;
    expect(report.objects).toMatchObject({ created: 1, updated: 0 });
    expect(report.relationships).toMatchObject({ created: 0, rejected: 0 });
    // Someone nests it by hand. LeanIX has no parent for it, and that must not undo their work.
    const erpNow = (await s.objects()).find((o) => o.name === 'ERP');
    ok(await s.admin.patch(`${s.W}/objects/${crmBefore.id}`, { parentId: erpNow.id, version: crmBefore.version }));
    const third = await s.read({ sheets: renamed });
    const again = (await s.run(third.id, false)).report;
    expect(again.objects).toMatchObject({ created: 0, updated: 1, rejected: 0 });
    expect(again.relationships).toMatchObject({ created: 2, rejected: 0 });
    const list = await s.objects();
    expect(list).toHaveLength(6);
    const crmAfter = list.find((o) => o.id === crmBefore.id);
    expect(crmAfter.name).toBe('CRM Cloud');
    expect(crmAfter.parentId).toBe(erpNow.id);
  });

  it('1.15: nesting creates "is parent of", which another link between the same types never becomes', async () => {
    const s = await setup('lxp-');
    await s.connect();
    const sheets = JSON.parse(JSON.stringify(defaults)) as Record<string, any[]>; // eslint-disable-line @typescript-eslint/no-explicit-any
    // A link LeanIX has between two applications, which is not their hierarchy, and which nothing here can hold.
    sheets.Application![0].relApplicationToApplication = rel(ERP);
    sheets.Application![1].relApplicationToApplication = rel();
    sheets.Application![2].relApplicationToApplication = rel();
    const { id: job } = await s.read({ sheets });
    const p = await s.preview(job);
    expect(p.unmapped.map((u: any) => u.label)).toContain('relApplicationToApplication between Business Application and Application: no single relationship type fits'); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(p.relationshipGroups.map((g: any) => g.label)).not.toContain('Application is parent of Application'); // eslint-disable-line @typescript-eslint/no-explicit-any

    await s.run(job, false);
    const m = ok(await s.admin.get(s.M));
    const parentOf = m.relationshipTypes.filter((r: any) => r.name === 'is parent of'); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(parentOf).toHaveLength(12);
    expect(parentOf.every((r: any) => r.inverseName === 'is child of' && r.cardinality === 'many_to_many')).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
    const list = await s.objects();
    const named = (name: string) => list.find((o) => o.name === name);
    const made = (await s.relationships()).filter((r) => parentOf.some((t: any) => t.id === r.relationshipTypeId)); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(made.map((r) => [r.sourceId, r.targetId])).toEqual([[named('Sales').id, named('Quoting').id]]);

    // A child can still move: the old parent's relationship is archived as it leaves (2.5), and the new one is made.
    const other = ok(await s.admin.post(`${s.W}/objects`, { objectTypeId: named('Sales').objectTypeId, name: 'Marketing' }), 201);
    ok(await s.admin.patch(`${s.W}/objects/${named('Quoting').id}`, { parentId: other.id, version: named('Quoting').version }));
    const after = (await s.relationships()).filter((r) => parentOf.some((t: any) => t.id === r.relationshipTypeId)); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(after.map((r) => [r.sourceId, r.targetId])).toEqual([[other.id, named('Quoting').id]]);
  });

  it('1.7: with containment off on "is parent of", a hierarchy cannot be held, and the rest still imports', async () => {
    const s = await setup('lxo3-');
    await s.connect();
    const before = ok(await s.admin.get(s.M));
    for (const type of before.relationshipTypes.filter((r: any) => r.containment)) ok(await s.admin.patch(`${s.M}/relationship-types/${type.id}`, { containment: false })); // eslint-disable-line @typescript-eslint/no-explicit-any
    const { id: job } = await s.read();
    const report = (await s.run(job, false)).report;
    expect(report.relationships.created).toBe(4);
    const list = await s.objects();
    expect(list.find((o) => o.name === 'Quoting').parentId).toBeNull();
  });

  it('12.8: finds fact sheet types under BaseFactSheet, or under the older name', async () => {
    const s = await setup('lxb-');
    await s.connect();
    expect((await s.read()).job.status).toBe('uploaded');
    expect((await s.read({ schema: 'older' })).job.status).toBe('uploaded');
  });

  it('12.8: asks only for the fields a workspace has', async () => {
    const s = await setup('lxd-');
    await s.connect();
    const { job } = await s.read({ sheets: { Application: [{ id: CRM, type: 'Application', name: 'CRM' }] } });
    expect(job.status).toBe('uploaded');
  });

  it('12.8: says what went wrong with LeanIX, without the token, and keeps nothing', async () => {
    const s = await setup('lxf-');
    await s.connect();
    const refused = await s.read({ tokenStatus: 401 });
    expect(refused.job.status).toBe('failed');
    expect(refused.job.error).toContain('refused the API token');
    expect(refused.job.hasFile).toBe(false);
    expect(JSON.stringify(refused.job)).not.toContain(TOKEN);

    const broken = await s.read({ graphqlErrors: 'Nope' });
    expect(broken.job.error).toContain('Nope');

    const noTypes = await s.read({ schema: 'none' });
    expect(noTypes.job.error).toContain('BaseFactSheet');

    const jwt = `x.${Buffer.from(JSON.stringify({ principal: { permission: { workspaceName: 'other' } } })).toString('base64url')}.y`;
    const wrong = await s.read({ jwt });
    expect(wrong.job.error).toContain('belongs to the LeanIX workspace "other"');
  });

  it('12.9: a metamodel changed after the read stops the import', async () => {
    const s = await setup('lxz-');
    await s.connect();
    const { id: job } = await s.read();
    const m = ok(await s.admin.get(s.M));
    const app = m.objectTypes.find((x: any) => x.name === 'Application'); // eslint-disable-line @typescript-eslint/no-explicit-any
    const link = app.attributes.find((a: any) => a.key === LEANIX_LINK_ATTRIBUTE.key); // eslint-disable-line @typescript-eslint/no-explicit-any
    ok(await s.admin.del(`${s.M}/attributes/${link.id}`), 204);
    const result = await s.run(job, true);
    expect(result.status).toBe('failed');
    expect(result.error).toContain('not suitable');
  });

  it('15.6: another organisation cannot see the connection or a reading', async () => {
    const s = await setup('lxo-');
    const other = await setup('lxo2-');
    await s.connect();
    const { id: job } = await s.read();
    expect(ok(await other.admin.get(other.C)).settings).toBeNull();
    expect((await other.admin.get(`${other.W}/imports/${job}/leanix`)).status).toBe(404);
    expect((await other.admin.get(`/api/orgs/${s.org}/connectors/leanix`)).status).toBe(404);
  });
});

async function adminId(s: { admin: { get: (u: string) => Promise<{ body: any }> } }) { // eslint-disable-line @typescript-eslint/no-explicit-any
  return (await s.admin.get('/api/me')).body.id as string;
}
