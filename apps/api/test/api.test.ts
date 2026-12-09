import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { TEMPLATES } from '@flow-ea/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { withArchived, withTx } from '../src/db.js';
import { publishBatch } from '../src/worker.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const app = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Application', pluralName: 'Applications' }), 201);
  const cap = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Capability', pluralName: 'Capabilities' }), 201);
  const supports = ok(await s.admin.post(`${s.M}/relationship-types`, {
    name: 'supports', inverseName: 'is supported by', sourceTypeId: app.id, targetTypeId: cap.id,
  }), 201);
  return { ...s, app, cap, supports };
}
const events = async (s: { admin: ReturnType<TestApp['as']>; org: string }, type?: string) =>
  ok(await s.admin.get(`/api/orgs/${s.org}/events${type ? `?type=${type}` : ''}`)) as any[];

describe('access', () => {
  it('rejects missing and invalid tokens', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/me' });
    expect(res.statusCode).toBe(401);
    expect((await t.as('bad').get('/api/me')).status).toBe(401);
  });

  it('1.17 and 10.8: applies each role to the metamodel and the model', async () => {
    const s = await setup('roles-');
    const typeBody = { name: 'X', pluralName: 'Xs' };
    for (const who of [s.architect, s.viewer, s.billing]) {
      expect((await who.post(`${s.M}/object-types`, typeBody)).status).toBe(403);
      expect((await who.patch(`${s.M}/object-types/${s.app.id}`, { name: 'Y' })).status).toBe(403);
      expect((await who.del(`${s.M}/object-types/${s.app.id}`)).status).toBe(403);
    }
    expect((await s.architect.get(s.M)).status).toBe(200);
    expect((await s.viewer.get(s.M)).status).toBe(200);
    expect((await s.billing.get(s.M)).status).toBe(403);

    const object = { objectTypeId: s.app.id, name: 'CRM' };
    expect((await s.architect.post(`${s.W}/objects`, object)).status).toBe(201);
    expect((await s.viewer.post(`${s.W}/objects`, object)).status).toBe(403);
    expect((await s.billing.post(`${s.W}/objects`, object)).status).toBe(403);
    expect((await s.viewer.get(`${s.W}/objects`)).status).toBe(200);
    expect((await s.billing.get(`${s.W}/objects`)).status).toBe(403);
    expect((await s.architect.get(`/api/orgs/${s.org}/events`)).status).toBe(403);
    expect((await s.architect.post(`/api/orgs/${s.org}/workspaces`, { name: 'No' })).status).toBe(403);
  });

  it('10.8: someone holding several roles may do what any of them allows, and always holds one', async () => {
    const s = await setup('several-');
    const object = { objectTypeId: s.app.id, name: 'CRM' };
    const id = ok(await s.billing.get('/api/me')).user.id;
    const P = `/api/orgs/${s.org}/members/${id}`;
    expect((await s.architect.patch(P, { roles: ['architect'] })).status).toBe(403);
    // Roles come back once each, in a fixed order, however they were sent.
    expect(ok(await s.admin.patch(P, { roles: ['governance', 'billing', 'architect', 'billing'] }))).toEqual({ id, roles: ['architect', 'billing', 'governance'] });
    expect(ok(await s.billing.get('/api/me')).organisations[0].roles).toEqual(['architect', 'billing', 'governance']);
    ok(await s.billing.post(`${s.W}/objects`, object), 201);
    // Governance on its own reads the model and changes nothing by hand.
    ok(await s.admin.patch(P, { roles: ['governance'] }));
    expect((await s.billing.get(`${s.W}/objects`)).status).toBe(200);
    expect((await s.billing.post(`${s.W}/objects`, object)).status).toBe(403);
    expect((await s.admin.patch(P, { roles: [] })).body.message).toBe('Choose at least one role');
    expect((await s.admin.patch(P, { roles: ['owner'] })).status).toBe(400);
    // Adding a role to the last Administrator is fine, and taking Administrator away is not.
    const me = ok(await s.admin.get('/api/me')).user.id;
    ok(await s.admin.patch(`/api/orgs/${s.org}/members/${me}`, { roles: ['admin', 'governance'] }));
    expect((await s.admin.patch(`/api/orgs/${s.org}/members/${me}`, { roles: ['governance'] })).status).toBe(409);
  });

  it('19.2: a person\'s language is kept with them, and only they change it', async () => {
    const s = await setup('lang-');
    expect(ok(await s.viewer.get('/api/me')).user.language).toBeNull();
    expect(ok(await s.viewer.patch('/api/me', { language: 'pl' })).language).toBe('pl');
    expect(ok(await s.viewer.get('/api/me')).user.language).toBe('pl');
    expect(ok(await s.architect.get('/api/me')).user.language).not.toBe('pl');
    // Any well-formed tag is kept, offered or not, since the web app decides what is offered (19.6).
    expect(ok(await s.viewer.patch('/api/me', { language: 'pt-BR' })).language).toBe('pt-BR');
    expect((await s.viewer.patch('/api/me', { language: 'not a language' })).status).toBe(400);
    expect((await s.viewer.patch('/api/me', { language: 'fr', name: 'Someone else' })).status).toBe(400);
    expect(ok(await s.viewer.patch('/api/me', { language: null })).language).toBeNull();
    expect((await t.app.inject({ method: 'PATCH', url: '/api/me', payload: { language: 'fr' } })).statusCode).toBe(401);
  });

  it('keeps the last Administrator in place', async () => {
    const s = await setup('last-');
    const me = ok(await s.admin.get('/api/me'));
    const r = await s.admin.patch(`/api/orgs/${s.org}/members/${me.user.id}`, { roles: ['viewer'] });
    expect(r.status).toBe(409);
  });
});

describe('announcement (15.10)', () => {
  it('15.10: only Administrators set it, everyone reads it while it is on, and turning it on or changing it shows it again', async () => {
    const s = await setup('announce-');
    const url = `/api/orgs/${s.org}/announcement`;
    expect(ok(await s.viewer.get(url))).toEqual({ enabled: false, text: '', updatedAt: null });
    expect((await s.architect.send('PUT', url, { enabled: true, text: 'Hello' })).status).toBe(403);
    // It cannot be turned on empty, nor run on forever.
    expect((await s.admin.send('PUT', url, { enabled: true, text: '  ' })).status).toBe(400);
    expect((await s.admin.send('PUT', url, { enabled: true, text: 'x'.repeat(5001) })).status).toBe(400);

    // A draft that is off is seen only by Administrators.
    ok(await s.admin.send('PUT', url, { enabled: false, text: 'Draft' }));
    expect(ok(await s.admin.get(url))).toMatchObject({ enabled: false, text: 'Draft', updatedAt: null });
    expect(ok(await s.viewer.get(url))).toEqual({ enabled: false, text: '', updatedAt: null });

    const on = ok(await s.admin.send('PUT', url, { enabled: true, text: '**Maintenance** on [Friday](https://example.com)' }));
    expect(on.updatedAt).not.toBeNull();
    for (const who of [s.architect, s.viewer, s.billing]) {
      expect(ok(await who.get(url))).toEqual({ enabled: true, text: '**Maintenance** on [Friday](https://example.com)', updatedAt: on.updatedAt });
    }
    // Saving it unchanged does not show it again, and changing it does.
    expect(ok(await s.admin.send('PUT', url, { enabled: true, text: on.text })).updatedAt).toBe(on.updatedAt);
    const changed = ok(await s.admin.send('PUT', url, { enabled: true, text: 'Maintenance on Saturday' }));
    expect(changed.updatedAt).not.toBe(on.updatedAt);
    // Off keeps the text for Administrators and hides it from everyone else.
    ok(await s.admin.send('PUT', url, { enabled: false, text: 'Maintenance on Saturday' }));
    expect(ok(await s.viewer.get(url)).enabled).toBe(false);
    expect(ok(await s.admin.get(url)).text).toBe('Maintenance on Saturday');
  });
});

describe('large uploads', () => {
  /** Sends only the headers of a request promising a body far beyond any limit, and returns the status it is answered with. */
  const answerToHeaders = async (url: string, token?: string) => {
    const address = t.app.server.address() as AddressInfo;
    return new Promise<number>((resolve, reject) => {
      const socket = connect(address.port, '127.0.0.1', () => {
        socket.write([
          `POST ${url} HTTP/1.1`, 'Host: localhost', 'Content-Type: text/plain', `Content-Length: ${1024 ** 3}`,
          ...(token ? [`Authorization: Bearer ${token}`] : []), '', '',
        ].join('\r\n'));
      });
      socket.setEncoding('utf8');
      socket.once('data', (d) => { socket.destroy(); resolve(Number(String(d).split(' ')[1])); });
      socket.once('error', reject);
    });
  };

  it('refuses a caller without import rights before reading the body', async () => {
    const s = await setup('upload-');
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const none = '00000000-0000-4000-8000-000000000000';
    for (const path of [`${s.W}/imports?format=csv`, `${s.W}/imports/${none}/run`]) {
      expect(await answerToHeaders(path)).toBe(401);
      expect(await answerToHeaders(path, 'bad')).toBe(401);
      expect(await answerToHeaders(path, 'upload-stranger')).toBe(404);
      expect(await answerToHeaders(path, 'upload-viewer')).toBe(403);
      // Allowed through to the body limit, which a body of this size cannot pass either.
      expect(await answerToHeaders(path, 'upload-admin')).toBe(413);
    }
  });
});

describe('tenant isolation', () => {
  it('hides one organisation from another across every kind of request', async () => {
    const a = await setup('iso-a-');
    const b = await setup('iso-b-');
    const obj = ok(await a.admin.post(`${a.W}/objects`, { objectTypeId: a.app.id, name: 'Secret' }), 201);

    expect((await b.admin.get(`/api/orgs/${a.org}`)).status).toBe(404);
    expect((await b.admin.get(a.M)).status).toBe(404);
    expect((await b.admin.get(`${a.W}/objects`)).status).toBe(404);
    // Their own org in the URL, with the other tenant's ids in the path or body.
    expect((await b.admin.get(`${b.W}/objects/${obj.id}`)).status).toBe(404);
    expect((await b.admin.post(`/api/orgs/${b.org}/workspaces/${a.ws}/objects`, { objectTypeId: b.app.id, name: 'x' })).status).toBe(404);
    expect((await b.admin.post(`${b.W}/objects`, { objectTypeId: a.app.id, name: 'x' })).status).toBe(422);
    expect((await b.admin.patch(`${b.M}/object-types/${a.app.id}`, { name: 'Stolen' })).status).toBe(404);
    expect((await b.admin.post(`${b.M}/relationship-types`, {
      name: 'r', inverseName: 'r', sourceTypeId: a.app.id, targetTypeId: b.cap.id,
    })).status).toBe(422);
  });

  it('row-level security holds even if a query forgets its filter', async () => {
    const a = await setup('rls-a-');
    ok(await a.admin.post(`${a.W}/objects`, { objectTypeId: a.app.id, name: 'Secret' }), 201);
    const c = await t.pool.connect();
    try {
      expect((await c.query('SELECT * FROM app.objects')).rows).toHaveLength(0);
      expect((await c.query('SELECT * FROM app.change_log')).rows).toHaveLength(0);
      expect((await c.query('SELECT * FROM app.events')).rows).toHaveLength(0);
      await expect(c.query(`INSERT INTO app.workspaces (org_id, name) VALUES ($1, 'x')`, [a.org])).rejects.toThrow(/row-level security/);
    } finally { c.release(); }
  });

  it('N15: the application role cannot rewrite history or events', async () => {
    const c = await t.pool.connect();
    try {
      await expect(c.query('DELETE FROM app.change_log')).rejects.toThrow(/permission denied/);
      await expect(c.query(`UPDATE app.change_log SET route = 'x'`)).rejects.toThrow(/permission denied/);
      await expect(c.query('DELETE FROM app.events')).rejects.toThrow(/permission denied/);
    } finally { c.release(); }
  });

  it('the worker role can reach only the events table', async () => {
    const c = await t.workerPool.connect();
    try {
      await expect(c.query('SELECT * FROM app.objects')).rejects.toThrow(/permission denied/);
      await expect(c.query('DELETE FROM app.events')).rejects.toThrow(/permission denied/);
    } finally { c.release(); }
  });
});

describe('metamodel', () => {
  it('1.1 to 1.5, 1.8, 1.9: defines every kind of item', async () => {
    const s = await setup('def-');
    for (const a of [
      { name: 'Title', type: 'text', required: true },
      { name: 'Notes', type: 'long_text' },
      { name: 'Cost', type: 'number' },
      { name: 'Go live', type: 'date' },
      { name: 'Active', type: 'boolean' },
      { name: 'Tier', type: 'single_select', options: ['Gold', 'Silver'], defaultValue: 'Silver' },
      { name: 'Regions', type: 'multi_select', options: ['EU', 'US'] },
      { name: 'Docs', type: 'url' },
      { name: 'Owner', type: 'user' },
      { name: 'Serial', type: 'text', unique: true },
      { name: 'Parent capability', type: 'reference', targetObjectTypeId: s.cap.id },
    ]) ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, a), 201);
    ok(await s.admin.post(`${s.M}/relationship-types/${s.supports.id}/attributes`, { name: 'Criticality', type: 'text' }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/statuses`, { name: 'Live', colour: '#00ff00' }), 201);
    // 1.5: a second meaning between the same two types.
    ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'realises', inverseName: 'is realised by', sourceTypeId: s.app.id, targetTypeId: s.cap.id }), 201);
    const dt = ok(await s.admin.post(`${s.M}/diagram-types`, {
      name: 'Landscape', renderer: 'graph', defaultLayout: 'layered', showLegend: true,
      objectTypeIds: [s.app.id, s.cap.id],
    }), 201);

    const m = ok(await s.viewer.get(s.M));
    const app = m.objectTypes.find((x: any) => x.id === s.app.id);
    expect(app.attributes).toHaveLength(11);
    expect(app.statuses[0].name).toBe('Live');
    expect(m.relationshipTypes).toHaveLength(2);
    expect(m.relationshipTypes.find((r: any) => r.id === s.supports.id).attributes[0].key).toBe('criticality');
    expect(m.diagramTypes.find((d: any) => d.id === dt.id).objectTypeIds.sort()).toEqual([s.app.id, s.cap.id].sort());
  });

  it('refuses invalid definitions with a reason', async () => {
    const s = await setup('bad-');
    expect((await s.admin.post(`${s.M}/object-types`, { name: '', pluralName: 'x' })).status).toBe(400);
    expect((await s.admin.post(`${s.M}/object-types`, { name: 'Application', pluralName: 'Dupes' })).status).toBe(409);
    expect((await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'S', type: 'single_select' })).status).toBe(400);
    expect((await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'N', type: 'number', defaultValue: 'abc' })).status).toBe(400);
  });

  it('keeps attribute keys when an attribute is renamed, so stored values survive', async () => {
    const s = await setup('rename-');
    const a = ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Owner team', type: 'text' }), 201);
    const o = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM', attributes: { owner_team: 'Sales' } }), 201);
    const renamed = ok(await s.admin.patch(`${s.M}/attributes/${a.id}`, { name: 'Team' }));
    expect(renamed.key).toBe('owner_team');
    expect(ok(await s.viewer.get(`${s.W}/objects/${o.id}`)).attributes.owner_team).toBe('Sales');
  });

  describe('interim guard on items in use', () => {
    it('refuses to delete an object type, relationship type or status in use, and says why', async () => {
      const s = await setup('guard-');
      const st = ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/statuses`, { name: 'Live' }), 201);
      const a = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }), 201);
      const c = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'Sell' }), 201);
      ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: a.id, targetId: c.id }), 201);

      const delType = await s.admin.del(`${s.M}/object-types/${s.app.id}`);
      expect(delType.status).toBe(409);
      expect(delType.body.message).toContain('1 object(s)');
      expect((await s.admin.del(`${s.M}/relationship-types/${s.supports.id}`)).status).toBe(409);
      expect((await s.admin.del(`${s.M}/statuses/${st.id}`)).status).toBe(409);
      expect((await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { cardinality: 'one_to_one' })).status).toBe(409);
      expect((await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { targetTypeId: s.app.id })).status).toBe(409);
      expect((await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { name: 'underpins' })).status).toBe(200);
    });

    it('allows deleting items that are not in use', async () => {
      const s = await setup('free-');
      const spare = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Spare', pluralName: 'Spares' }), 201);
      ok(await s.admin.post(`${s.M}/object-types/${spare.id}/attributes`, { name: 'Self', type: 'reference', targetObjectTypeId: spare.id }), 201);
      ok(await s.admin.post(`${s.M}/object-types/${spare.id}/statuses`, { name: 'Live' }), 201);
      expect((await s.admin.del(`${s.M}/object-types/${spare.id}`)).status).toBe(204);
    });

    it('protects attributes that hold values', async () => {
      const s = await setup('attr-');
      const text = ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Code', type: 'text' }), 201);
      const sel = ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Tier', type: 'single_select', options: ['A', 'B'] }), 201);
      const multi = ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Tags', type: 'multi_select', options: ['X', 'Y'] }), 201);
      ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM', attributes: { code: 'c1', tier: 'A', tags: ['X'] } }), 201);

      expect((await s.admin.del(`${s.M}/attributes/${text.id}`)).status).toBe(409);
      expect((await s.admin.patch(`${s.M}/attributes/${text.id}`, { type: 'number' })).status).toBe(409);
      expect((await s.admin.patch(`${s.M}/attributes/${text.id}`, { unique: true })).status).toBe(409);
      expect((await s.admin.patch(`${s.M}/attributes/${sel.id}`, { options: ['B'] })).status).toBe(409);
      expect((await s.admin.patch(`${s.M}/attributes/${sel.id}`, { options: ['A', 'C'] })).status).toBe(200);
      expect((await s.admin.patch(`${s.M}/attributes/${multi.id}`, { options: ['Y'] })).status).toBe(409);
      // A second object lacking the value blocks marking it required.
      ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'ERP' }), 201);
      expect((await s.admin.patch(`${s.M}/attributes/${text.id}`, { required: true })).status).toBe(409);
      // A new required attribute would break the existing objects.
      expect((await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Must', type: 'text', required: true })).status).toBe(409);
    });
  });

  describe('resetting an organisation (15.5)', () => {
    const rowsLeft = (s: { org: string }, userId: string) => withTx(t.pool, { orgId: s.org, userId }, (tx) => withArchived(tx, async () => {
      const { rows: tables } = await tx.query(`SELECT table_name FROM information_schema.columns WHERE table_schema = 'app' AND column_name = 'org_id'`);
      const counts: Record<string, number> = {};
      for (const { table_name: table } of tables) {
        const { rows: [{ count }] } = await tx.query(`SELECT count(*)::int AS count FROM app.${table}`);
        if (count > 0) counts[table] = count;
      }
      return counts;
    }));

    it('needs an Administrator, a recent password and the name typed, and leaves only the organisation, members and one record', async () => {
      const s = await seedOrg(t, 'rst-');
      const other = await seedOrg(t, 'rst-other-');
      ok(await s.admin.post(`${s.M}/templates/enterprise-basics`), 201);
      ok(await other.admin.post(`${other.M}/templates/enterprise-basics`), 201);
      process.env.CONNECTOR_SECRET_KEY = 'test-connector-key';
      // As if the LeanIX template had been applied too, which a reset forgets.
      const adminUser = ok(await s.admin.get('/api/me')).user.id;
      await withTx(t.pool, { orgId: s.org, userId: adminUser }, (tx) => tx.query(`UPDATE app.organisations SET templates = '{leanix-v4}' WHERE id = app.current_org()`));
      ok(await s.admin.send('PUT', `/api/orgs/${s.org}/connectors/leanix`, { url: 'https://acme.leanix.net', workspace: 'acme', token: 'secret' }));
      const m = ok(await s.admin.get(s.M));
      const type = (name: string) => m.objectTypes.find((x: any) => x.name === name).id;
      const app = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: type('Application'), name: 'CRM' }), 201);
      const tech = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: type('Technology'), name: 'Postgres' }), 201);
      const gone = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: type('Technology'), name: 'Archived' }), 201);
      ok(await s.architect.del(`${s.W}/objects/${gone.id}`), 204);
      const runsOn = m.relationshipTypes.find((x: any) => x.name === 'runs on').id;
      ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: runsOn, sourceId: app.id, targetId: tech.id }), 201);
      const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: m.diagramTypes[0].id }), 201);
      ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: app.id, x: 0, y: 0 }] }));
      ok(await s.architect.post(`${s.W}/domains`, { name: 'Dom' }), 201);
      const reset = `/api/orgs/${s.org}/reset`;
      const body = { confirmName: 'rst-Org' };

      expect((await s.architect.post(reset, body)).status).toBe(403);
      expect((await s.viewer.post(reset, body)).status).toBe(403);
      expect((await other.admin.post(reset, body)).status).toBe(404);
      const stale = await t.as('rst-admin|stale').post(reset, body);
      expect(stale.status).toBe(403);
      expect(stale.body.error).toBe('reauthentication_required');
      expect((await s.admin.post(reset, { confirmName: 'rst-org' })).status).toBe(422);
      expect((await s.admin.post(reset, {})).status).toBe(400);
      expect(ok(await s.admin.get(`${s.W}/objects/${app.id}`)).name).toBe('CRM');

      ok(await s.admin.post(reset, body), 204);

      const me = ok(await s.admin.get('/api/me'));
      expect(me.organisations.find((o: any) => o.id === s.org)).toMatchObject({ name: 'rst-Org', roles: ['admin'] });
      expect(ok(await s.admin.get(`/api/orgs/${s.org}/workspaces`))).toEqual([]);
      // The root type stays, emptied (1.23).
      expect(ok(await s.admin.get(s.M))).toMatchObject({ objectTypes: [], relationshipTypes: [], diagramTypes: [], templates: [], root: { name: 'Object', attributes: [], statuses: [] } });
      expect(ok(await s.admin.get(`/api/orgs/${s.org}/members`))).toHaveLength(4);
      const left = await rowsLeft(s, me.user.id);
      expect(left).toEqual({ org_members: 4, change_log: 1, object_types: 1 });
      const [record] = (await withTx(t.pool, { orgId: s.org, userId: me.user.id }, (tx) => tx.query('SELECT * FROM app.change_log'))).rows;
      expect(record).toMatchObject({ entity_kind: 'organisation', action: 'reset' });
      expect(record.before_state).toMatchObject({ workspaces: 1, objects: 3, relationships: 1, diagrams: 1, object_types: 3 });

      // Another organisation is untouched, and this one can start again.
      expect(ok(await other.admin.get(other.M)).objectTypes).toHaveLength(3);
      ok(await s.admin.post(`${s.M}/templates/enterprise-basics`), 201);
      ok(await s.admin.post(`/api/orgs/${s.org}/workspaces`, { name: 'Main' }), 201);
    });

    it('the history can only be purged for the organisation the transaction belongs to', async () => {
      const s = await seedOrg(t, 'rst2-');
      const other = await seedOrg(t, 'rst2-other-');
      ok(await other.admin.post(`${other.M}/templates/enterprise-basics`), 201);
      await expect(withTx(t.pool, { orgId: s.org, userId: null }, (tx) => tx.query('SELECT app.purge_history($1)', [other.org]))).rejects.toThrow();
      expect((await withTx(t.pool, { orgId: other.org, userId: null }, (tx) => tx.query('SELECT count(*)::int AS c FROM app.change_log'))).rows[0].c).toBeGreaterThan(0);
      await expect(withTx(t.pool, { orgId: s.org, userId: null }, (tx) => tx.query('DELETE FROM app.change_log'))).rejects.toThrow();
    });
  });

  describe('templates, export and import', () => {
    it('1.15 and 1.16: a template round-trips through JSON and YAML', async () => {
      const a = await seedOrg(t, 'tpl-a-');
      const r = ok(await a.admin.post(`${a.M}/templates/enterprise-basics`), 201);
      expect(r.created.objectTypes).toBe(3);

      const json = ok(await a.admin.get(`${a.M}/export?format=json`));
      const yamlText = ok(await a.viewer.get(`${a.M}/export?format=yaml`));
      expect(parseYaml(yamlText)).toEqual(json);

      const b = await seedOrg(t, 'tpl-b-');
      ok(await b.admin.post(`${b.M}/import`, { format: 'yaml', content: yamlText }), 201);
      expect(ok(await b.admin.get(`${b.M}/export?format=json`))).toEqual(json);

      const c = await seedOrg(t, 'tpl-c-');
      ok(await c.admin.post(`${c.M}/import`, { format: 'json', content: JSON.stringify(json) }), 201);
      expect(ok(await c.admin.get(`${c.M}/export?format=json`))).toEqual(json);
    });

    it('round-trips relationship types that share a name across type pairs', async () => {
      const s = await setup('same-');
      ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'supports', inverseName: 'x', sourceTypeId: s.cap.id, targetTypeId: s.app.id }), 201);
      const doc = ok(await s.admin.get(`${s.M}/export`));
      const b = await seedOrg(t, 'same-b-');
      ok(await b.admin.post(`${b.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
      expect(ok(await b.admin.get(`${b.M}/export`)).relationshipTypes.filter((r: any) => r.name === 'supports')).toHaveLength(2);
    });

    it('1.9, 1.16: a file from when diagram types listed relationship types still imports, ignoring the list', async () => {
      const s = await seedOrg(t, 'old-doc-');
      const doc = {
        schemaVersion: 1,
        objectTypes: [{ name: 'A', pluralName: 'As' }, { name: 'B', pluralName: 'Bs' }],
        relationshipTypes: [{ name: 'links', inverseName: 'linked by', source: 'A', target: 'B' }],
        diagramTypes: [{ name: 'D', objectTypes: ['A', 'B'], relationshipTypes: [{ name: 'links', source: 'A', target: 'B' }] }],
      };
      ok(await s.admin.post(`${s.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
      const out = ok(await s.admin.get(`${s.M}/export`));
      expect(out.diagramTypes[0].objectTypes.sort()).toEqual(['A', 'B']);
      expect(out.diagramTypes[0]).not.toHaveProperty('relationshipTypes');
    });

    it('rejects a bad import and leaves nothing behind', async () => {
      const s = await setup('imp-');
      const before = (await events(s)).length;
      const bad = { schemaVersion: 1, objectTypes: [{ name: 'New', pluralName: 'News' }], relationshipTypes: [{ name: 'r', inverseName: 'i', source: 'New', target: 'Missing' }] };
      const r = await s.admin.post(`${s.M}/import`, { format: 'json', content: JSON.stringify(bad) });
      expect(r.status).toBe(400);
      expect(r.body.message).toContain('Missing');
      expect((await s.admin.post(`${s.M}/import`, { format: 'yaml', content: 'a: [' })).status).toBe(422);

      // A change the metamodel refuses part way through leaves nothing behind either.
      ok(await s.admin.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'In use' }), 201);
      const afterObject = (await events(s)).length;
      const refused = { schemaVersion: 1, objectTypes: [{ name: 'Fresh', pluralName: 'F' }, { name: 'Capability', pluralName: 'Capabilities' }, { name: 'application', pluralName: 'Applications', parent: 'Capability' }] };
      const c = await s.admin.post(`${s.M}/import`, { format: 'json', content: JSON.stringify(refused) });
      expect(c.status).toBe(409);
      expect(ok(await s.admin.get(s.M)).objectTypes).toHaveLength(2);
      expect((await events(s)).length).toBe(afterObject);
      expect(afterObject).toBe(before + 1);
    });

    it('1.16: a file merges by name, changing and adding what it says and deleting nothing', async () => {
      const s = await setup('merge-');
      ok(await s.admin.post(`${s.M}/object-types`, { name: 'Kept', pluralName: 'Kept' }), 201);
      ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Tier', type: 'single_select', options: ['Gold', 'Silver'] }), 201);
      ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/statuses`, { name: 'Live', colour: '#00aa00' }), 201);
      const before = ok(await s.admin.get(`${s.M}/export`));
      const file = {
        schemaVersion: 1,
        objectTypes: [
          { name: 'application', pluralName: 'Applications', colour: '#ff0000',
            attributes: [{ name: 'Tier', type: 'single_select', options: ['Bronze'] }, { name: 'Cost', type: 'number' }],
            statuses: [{ name: 'live', colour: '#00aa00' }, { name: 'Retired', colour: '#999999' }] },
          { name: 'Capability', pluralName: 'Capabilities' },
          { name: 'Team', pluralName: 'Teams' },
        ],
        relationshipTypes: [
          { name: 'Supports', inverseName: 'is supported by', source: 'application', target: 'Capability', cardinality: 'one_to_many' },
          { name: 'owns', inverseName: 'is owned by', source: 'Team', target: 'application' },
        ],
        diagramTypes: [{ name: 'Landscape', objectTypes: ['application', 'Team'] }],
      };
      const content = JSON.stringify(file);
      const eventsBefore = (await events(s)).length;

      const preview = ok(await s.admin.post(`${s.M}/import/preview`, { format: 'json', content }));
      expect(preview.problem).toBeNull();
      const brief = preview.changes.map((c: any) => `${c.action} ${c.kind} ${c.owner ? `${c.owner}.` : ''}${c.name}${c.fields.length ? ` [${c.fields.join(',')}]` : ''}`);
      expect(brief).toEqual([
        'update objectType Application [colour]',
        'update attribute Application.Tier [options]',
        'add attribute Application.Cost',
        'add status Application.Retired',
        'add objectType Team',
        'update relationshipType supports [cardinality]',
        'add relationshipType owns',
        'add diagramType Landscape',
      ]);
      expect(preview.unchanged).toBe(2);
      // A preview changes nothing.
      expect(ok(await s.admin.get(`${s.M}/export`))).toEqual(before);
      expect((await events(s)).length).toBe(eventsBefore);
      ok(await s.architect.post(`${s.M}/import/preview`, { format: 'json', content }), 403);

      const r = ok(await s.admin.post(`${s.M}/import`, { format: 'json', content }), 201);
      expect(r.created).toEqual({ objectTypes: 1, relationshipTypes: 1, diagramTypes: 1 });
      expect(r.changes).toEqual(preview.changes);
      const m = ok(await s.admin.get(s.M));
      const app = m.objectTypes.find((x: any) => x.id === s.app.id);
      expect(app.name).toBe('Application');
      expect(app.colour).toBe('#ff0000');
      expect(app.attributes.find((a: any) => a.name === 'Tier').options).toEqual(['Gold', 'Silver', 'Bronze']);
      expect(app.attributes.map((a: any) => a.name)).toContain('Cost');
      expect(app.statuses.map((x: any) => x.name)).toEqual(['Live', 'Retired']);
      expect(m.objectTypes.map((x: any) => x.name).sort()).toEqual(['Application', 'Capability', 'Kept', 'Team']);
      expect(m.relationshipTypes.find((x: any) => x.id === s.supports.id).cardinality).toBe('one_to_many');
      expect(m.relationshipTypes).toHaveLength(2);

      // The same file again changes nothing.
      const again = ok(await s.admin.post(`${s.M}/import/preview`, { format: 'json', content }));
      expect(again.changes).toEqual([]);
    });

    it('1.16: a preview gives the reason a file would be refused, as the import does', async () => {
      const s = await setup('merge-refused-');
      ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Code', type: 'text' }), 201);
      ok(await s.admin.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'Coded', attributes: { code: 'A1' } }), 201);
      const file = { schemaVersion: 1, objectTypes: [{ name: 'Application', pluralName: 'Applications', attributes: [{ name: 'Code', type: 'number' }] }] };
      const content = JSON.stringify(file);
      const preview = ok(await s.admin.post(`${s.M}/import/preview`, { format: 'json', content }));
      expect(preview.changes).toEqual([{ kind: 'attribute', action: 'update', name: 'Code', owner: 'Application', fields: ['type'] }]);
      expect(preview.problem.message).toContain('its type cannot change');
      const r = await s.admin.post(`${s.M}/import`, { format: 'json', content });
      expect(r.status).toBe(409);
      expect(r.body.message).toBe(preview.problem.message);
    });

    it('1.15: LeanIX v4 is a template of its own, and cannot be applied over Enterprise basics', async () => {
      const s = await seedOrg(t, 'lx-');
      const r = ok(await s.admin.post(`${s.M}/templates/leanix-v4`), 201);
      expect(r.created).toMatchObject({ objectTypes: 12 + 23, relationshipTypes: 33 + 12, diagramTypes: 5 });
      const m = ok(await s.admin.get(s.M));
      const named = (name: string) => m.objectTypes.find((x: any) => x.name === name);
      expect(named('SaaS').parentTypeId).toBe(named('IT Component').id);
      expect(named('Microservice').parentTypeId).toBe(named('Application').id);
      for (const left of ['AI Agent', 'AI Model', 'MCP Server']) expect(named(left)).toBeUndefined();
      expect(m.relationshipTypes.find((x: any) => x.name === 'provides').cardinality).toBe('one_to_many');
      // Only each fact sheet type's own hierarchy nests.
      expect(m.relationshipTypes.filter((x: any) => x.containment).map((x: any) => x.name)).toEqual(Array(12).fill('is parent of'));

      const other = await seedOrg(t, 'lx2-');
      ok(await other.admin.post(`${other.M}/templates/enterprise-basics`), 201);
      const clash = await other.admin.post(`${other.M}/templates/leanix-v4`);
      expect(clash.status).toBe(409);
      expect(ok(await other.admin.get(other.M)).objectTypes).toHaveLength(3);
    });

    it('does not treat inherited property names as templates', async () => {
      const s = await seedOrg(t, 'proto-');
      expect((await s.admin.post(`${s.M}/templates/constructor`)).status).toBe(404);
      expect(Object.keys(TEMPLATES)).toContain('enterprise-basics');
    });
  });
});

describe('data model ends (1.19)', () => {
  const ends = ['Zero or one', 'Exactly one', 'Zero or many', 'One or many'];

  it('1.19: turning the flag on adds the source and target cardinality attributes, which then stay', async () => {
    const s = await setup('dm-flag-');
    const plain = ok(await s.admin.get(s.M)).relationshipTypes.find((r: any) => r.id === s.supports.id);
    expect(plain).toMatchObject({ dataModel: false, attributes: [] });

    ok(await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { dataModel: true }));
    const on = ok(await s.admin.get(s.M)).relationshipTypes.find((r: any) => r.id === s.supports.id);
    expect(on.dataModel).toBe(true);
    expect(on.attributes.map((a: any) => [a.key, a.name, a.type, a.options])).toEqual([
      ['source_cardinality', 'Source cardinality', 'single_select', ends],
      ['target_cardinality', 'Target cardinality', 'single_select', ends],
    ]);
    const source = on.attributes[0];
    expect((await s.admin.del(`${s.M}/attributes/${source.id}`)).status).toBe(409);
    expect((await s.admin.patch(`${s.M}/attributes/${source.id}`, { type: 'text', options: [] })).status).toBe(409);
    ok(await s.admin.patch(`${s.M}/attributes/${source.id}`, { name: 'From end' }));

    // Turning it off and on again neither loses nor repeats them.
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { dataModel: false }));
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { dataModel: true }));
    const again = ok(await s.admin.get(s.M)).relationshipTypes.find((r: any) => r.id === s.supports.id);
    expect(again.attributes.map((a: any) => a.key)).toEqual(['source_cardinality', 'target_cardinality']);

    // Off, they are ordinary attributes and can go.
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { dataModel: false }));
    ok(await s.admin.del(`${s.M}/attributes/${source.id}`), 204);
  });

  it('1.19: a relationship keeps a cardinality at each end, set outside any diagram', async () => {
    const s = await setup('dm-rel-');
    const created = ok(await s.admin.post(`${s.M}/relationship-types`, {
      name: 'feeds', inverseName: 'is fed by', sourceTypeId: s.app.id, targetTypeId: s.cap.id, dataModel: true, containment: false,
    }), 201);
    expect(created.dataModel).toBe(true);
    const a = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'Orders' }), 201);
    const c = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'Billing' }), 201);
    const r = ok(await s.architect.post(`${s.W}/relationships`, {
      relationshipTypeId: created.id, sourceId: a.id, targetId: c.id,
      attributes: { source_cardinality: 'Exactly one', target_cardinality: 'Zero or many' },
    }), 201);
    expect(r.attributes).toEqual({ source_cardinality: 'Exactly one', target_cardinality: 'Zero or many' });
    const bad = await s.architect.patch(`${s.W}/relationships/${r.id}`, { version: r.version, attributes: { source_cardinality: 'Lots' } });
    expect(bad.status).toBe(422);
  });

  it('1.16: data model ends survive export and import without repeating their attributes', async () => {
    const s = await setup('dm-doc-');
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.supports.id}`, { dataModel: true }));
    const doc = ok(await s.admin.get(`${s.M}/export?format=json`));
    expect(doc.relationshipTypes.find((r: any) => r.name === 'supports')).toMatchObject({ dataModel: true });
    const other = await seedOrg(t, 'dm-doc2-');
    ok(await other.admin.post(`${other.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
    const rel = ok(await other.admin.get(other.M)).relationshipTypes.find((r: any) => r.name === 'supports');
    expect(rel.dataModel).toBe(true);
    expect(rel.attributes.map((a: any) => a.key)).toEqual(['source_cardinality', 'target_cardinality']);
  });
});

describe('objects', () => {
  it('2.1 and 2.2: validates attributes and names the failing field', async () => {
    const s = await setup('obj-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Serial', type: 'text', required: true, unique: true }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Cost', type: 'number' }), 201);

    const missing = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A' });
    expect(missing.status).toBe(422);
    expect(missing.body.fields).toEqual([{ field: 'serial', message: 'Serial is required' }]);

    const wrong = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A', attributes: { serial: 's1', cost: 'much' } });
    expect(wrong.body.fields[0]).toEqual({ field: 'cost', message: 'Cost must be a number' });

    const first = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A', attributes: { serial: 'S1' } }), 201);
    const dupe = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'B', attributes: { serial: 's1' } });
    expect(dupe.status).toBe(409);
    expect(dupe.body.fields[0].field).toBe('serial');

    // Saving an object keeps its own value, and freeing a value lets another object take it.
    const same = ok(await s.architect.patch(`${s.W}/objects/${first.id}`, { version: 1, attributes: { serial: 'S1', cost: 5 } }));
    ok(await s.architect.patch(`${s.W}/objects/${first.id}`, { version: same.version, attributes: { serial: 'S2' } }));
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'B', attributes: { serial: 'S1' } }), 201);
  });

  it('enforces uniqueness when two saves race', async () => {
    const s = await setup('race-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Serial', type: 'text', unique: true }), 201);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: `O${i}`, attributes: { serial: 'same' } })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
  });

  it('checks references and users against real data', async () => {
    const s = await setup('refs-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Capability', type: 'reference', targetObjectTypeId: s.cap.id }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Owner', type: 'user' }), 201);
    const cap = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'Sell' }), 201);
    const app = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }), 201);
    const member = ok(await s.architect.get('/api/me')).user.id;
    const outsider = ok(await t.as('refs-outsider').get('/api/me')).user.id;

    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'X', attributes: { capability: app.id } })).status).toBe(422);
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'X', attributes: { owner: outsider } })).status).toBe(422);
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'X', attributes: { capability: cap.id, owner: member } }), 201);
  });

  it('2.4: one edit shows everywhere, and a stale save is refused', async () => {
    const s = await setup('edit-');
    const o = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }), 201);
    ok(await s.admin.patch(`${s.W}/objects/${o.id}`, { version: 1, name: 'CRM 2' }));
    expect(ok(await s.viewer.get(`${s.W}/objects/${o.id}`)).name).toBe('CRM 2');
    expect(ok(await s.viewer.get(`${s.W}/objects?q=crm`))[0].name).toBe('CRM 2');
    const stale = await s.architect.patch(`${s.W}/objects/${o.id}`, { version: 1, name: 'Lost' });
    expect(stale.status).toBe(409);
  });

  it('search treats wildcard characters literally', async () => {
    const s = await setup('q-');
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'abc' }), 201);
    expect(ok(await s.viewer.get(`${s.W}/objects?q=%25`))).toHaveLength(0);
    expect(ok(await s.viewer.get(`${s.W}/objects?q=a_c`))).toHaveLength(0);
  });

  it('2.7: statuses default to the first and must belong to the type', async () => {
    const s = await setup('st-');
    const proposed = ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/statuses`, { name: 'Proposed' }), 201);
    const live = ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/statuses`, { name: 'Live' }), 201);
    const foreign = ok(await s.admin.post(`${s.M}/object-types/${s.cap.id}/statuses`, { name: 'Other' }), 201);
    const o = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }), 201);
    expect(o.statusId).toBe(proposed.id);
    const u = ok(await s.architect.patch(`${s.W}/objects/${o.id}`, { version: 1, statusId: live.id }));
    expect(u.statusId).toBe(live.id);
    expect((await s.architect.patch(`${s.W}/objects/${o.id}`, { version: 2, statusId: foreign.id })).status).toBe(422);
  });

  it('2.14: history records who changed what and when', async () => {
    const s = await setup('hist-');
    const o = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }), 201);
    ok(await s.admin.patch(`${s.W}/objects/${o.id}`, { version: 1, name: 'CRM 2' }));
    const h = ok(await s.viewer.get(`${s.W}/objects/${o.id}/history`));
    expect(h.map((x: any) => x.action)).toEqual(['updated', 'created']);
    expect(h[0].actor.name).toBe('hist-admin');
    expect(h[0].before.name).toBe('CRM');
    expect(h[0].after.name).toBe('CRM 2');
    expect(h[1].actor.name).toBe('hist-architect');
    expect(h[1].before).toBeNull();
    expect(h[0].occurredAt).toBeTruthy();
  });
});

describe('relationships', () => {
  async function two(prefix: string) {
    const s = await setup(prefix);
    const a = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }), 201);
    const c = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'Sell' }), 201);
    return { ...s, a, c };
  }

  it('2.3: offers only allowed types, readable from either end', async () => {
    const s = await two('opt-');
    const other = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'ERP' }), 201);
    const forward = ok(await s.viewer.get(`${s.W}/relationship-options?sourceId=${s.a.id}&targetId=${s.c.id}`));
    expect(forward).toEqual([{ relationshipTypeId: s.supports.id, label: 'supports', sourceId: s.a.id, targetId: s.c.id }]);
    const back = ok(await s.viewer.get(`${s.W}/relationship-options?sourceId=${s.c.id}&targetId=${s.a.id}`));
    expect(back).toEqual([{ relationshipTypeId: s.supports.id, label: 'is supported by', sourceId: s.a.id, targetId: s.c.id }]);
    expect(ok(await s.viewer.get(`${s.W}/relationship-options?sourceId=${s.a.id}&targetId=${other.id}`))).toEqual([]);
  });

  it('2.3: refuses invalid pairs with the reason', async () => {
    const s = await two('pair-');
    const r = await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: s.c.id, targetId: s.a.id });
    expect(r.status).toBe(422);
    expect(r.body.message).toBe('"supports" goes from Application to Capability, so it cannot go from Capability to Application');
    expect((await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: s.a.id, targetId: s.a.id })).status).toBe(422);
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: s.a.id, targetId: s.c.id }), 201);
    expect((await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: s.a.id, targetId: s.c.id })).status).toBe(409);
  });

  it.each([
    ['one_to_one', { sameSource: 409, sameTarget: 409 }],
    ['one_to_many', { sameSource: 201, sameTarget: 409 }],
    ['many_to_one', { sameSource: 409, sameTarget: 201 }],
    ['many_to_many', { sameSource: 201, sameTarget: 201 }],
  ])('1.3: enforces %s', async (cardinality, expected) => {
    const s = await two(`card-${cardinality}-`);
    const type = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'links', inverseName: 'linked', sourceTypeId: s.app.id, targetTypeId: s.cap.id, cardinality }), 201);
    const a2 = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A2' }), 201);
    const c2 = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'C2' }), 201);
    const rel = (sourceId: string, targetId: string) => s.architect.post(`${s.W}/relationships`, { relationshipTypeId: type.id, sourceId, targetId });
    ok(await rel(s.a.id, s.c.id), 201);
    expect((await rel(s.a.id, c2.id)).status).toBe(expected.sameSource);
    const a3 = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A3' }), 201);
    const c3 = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'C3' }), 201);
    ok(await rel(a3.id, c3.id), 201);
    expect((await rel(a2.id, c3.id)).status).toBe(expected.sameTarget);
  });

  it('enforces cardinality when two saves race', async () => {
    const s = await two('card-race-');
    const type = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'one', inverseName: 'one', sourceTypeId: s.app.id, targetTypeId: s.cap.id, cardinality: 'many_to_one' }), 201);
    const targets = [];
    for (let i = 0; i < 5; i++) targets.push(ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: `C${i}` }), 201));
    const results = await Promise.all(targets.map((c) =>
      s.architect.post(`${s.W}/relationships`, { relationshipTypeId: type.id, sourceId: s.a.id, targetId: c.id })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it('1.4: relationships carry validated attributes, with history', async () => {
    const s = await two('rattr-');
    ok(await s.admin.post(`${s.M}/relationship-types/${s.supports.id}/attributes`, { name: 'Criticality', type: 'single_select', options: ['Low', 'High'], required: true }), 201);
    const body = { relationshipTypeId: s.supports.id, sourceId: s.a.id, targetId: s.c.id };
    const bad = await s.architect.post(`${s.W}/relationships`, body);
    expect(bad.body.fields[0].field).toBe('criticality');
    const r = ok(await s.architect.post(`${s.W}/relationships`, { ...body, attributes: { criticality: 'Low' } }), 201);
    ok(await s.architect.patch(`${s.W}/relationships/${r.id}`, { version: 1, attributes: { criticality: 'High' } }));
    const h = ok(await s.viewer.get(`${s.W}/relationships/${r.id}/history`));
    expect(h[0].after.attributes.criticality).toBe('High');
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${s.c.id}`))).toHaveLength(1);
  });

  it('3.37: a relationship has its own label, up to 50 characters, that never changes its type, with history', async () => {
    const s = await two('rlabel-');
    ok(await s.admin.post(`${s.M}/relationship-types/${s.supports.id}/attributes`, { name: 'Criticality', type: 'single_select', options: ['Low', 'High'] }), 201);
    const r = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: s.a.id, targetId: s.c.id, attributes: { criticality: 'Low' } }), 201);
    expect(r.label).toBeNull();

    // A label alone keeps the attributes, and is trimmed.
    const named = ok(await s.architect.patch(`${s.W}/relationships/${r.id}`, { version: r.version, label: '  feeds orders  ' }));
    expect(named).toMatchObject({ label: 'feeds orders', relationshipTypeId: s.supports.id, attributes: { criticality: 'Low' } });
    // Not unique: another relationship can say the same.
    const other = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'Other' }), 201);
    const r2 = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: s.a.id, targetId: other.id }), 201);
    ok(await s.architect.patch(`${s.W}/relationships/${r2.id}`, { version: r2.version, label: 'feeds orders' }));

    const long = await s.architect.patch(`${s.W}/relationships/${r.id}`, { version: named.version, label: 'x'.repeat(51) });
    expect(long.status).toBe(400);
    expect(long.body.fields[0].field).toBe('label');
    expect((await s.viewer.patch(`${s.W}/relationships/${r.id}`, { version: named.version, label: 'mine' })).status).toBe(403);

    // Attributes alone keep the label, and empty clears it so the type's name shows again.
    const attributed = ok(await s.architect.patch(`${s.W}/relationships/${r.id}`, { version: named.version, attributes: { criticality: 'High' } }));
    expect(attributed.label).toBe('feeds orders');
    const cleared = ok(await s.architect.patch(`${s.W}/relationships/${r.id}`, { version: attributed.version, label: '   ' }));
    expect(cleared.label).toBeNull();

    const h = ok(await s.viewer.get(`${s.W}/relationships/${r.id}/history`));
    expect(h.map((e: { after: { label: string | null } }) => e.after.label)).toEqual([null, 'feeds orders', 'feeds orders', null]);
  });
});

describe('events (section 18)', () => {
  it('18.1 to 18.3: emits one creation event per item, with full content (18.9)', async () => {
    const s = await setup('ev-');
    const dt = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'D' }), 201);
    const a = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }, { 'x-flow-ea-route': 'ui' }), 201);
    const c = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'Sell' }), 201);
    const r = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: a.id, targetId: c.id }), 201);

    const all = await events(s);
    const of = (type: string) => all.filter((e) => e.type === type);
    expect(of('object_type.created').map((e) => e.item.id).sort()).toEqual([s.app.id, s.cap.id].sort());
    expect(of('relationship_type.created').map((e) => e.item.id)).toEqual([s.supports.id]);
    expect(of('diagram_type.created').map((e) => e.item.id)).toEqual([dt.id]);
    expect(of('object.created').map((e) => e.item.id).sort()).toEqual([a.id, c.id].sort());
    expect(of('relationship.created').map((e) => e.item.id)).toEqual([r.id]);

    const e = of('object.created').find((x) => x.item.id === a.id);
    const architect = ok(await s.architect.get('/api/me')).user.id;
    expect(e).toMatchObject({
      type: 'object.created',
      actor: { type: 'user', id: architect },
      organisationId: s.org,
      workspaceId: s.ws,
      route: 'ui',
      item: { id: a.id, state: { name: 'CRM', objectTypeId: s.app.id } },
    });
    expect(e.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(e.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(e.time).getTime()).toBeGreaterThan(0);
    expect(typeof e.metamodelVersion).toBe('number');
    expect(of('object.created').find((x) => x.item.id === c.id).route).toBe('api');
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
  });

  it('18.11: emits updates, archives, restores and purges, with the state before and after', async () => {
    const s = await setup('ev-life-');
    const a = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'CRM' }), 201);
    const c = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.cap.id, name: 'Sell' }), 201);
    const r = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.supports.id, sourceId: a.id, targetId: c.id }), 201);
    ok(await s.architect.patch(`${s.W}/objects/${a.id}`, { version: 1, name: 'CRM 2' }));
    ok(await s.admin.patch(`${s.M}/object-types/${s.app.id}`, { description: 'Software' }));
    const dt = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'D', objectTypeIds: [s.app.id] }), 201);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Dia', diagramTypeId: dt.id }), 201);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: a.id, x: 0, y: 0 }] }));
    ok(await s.architect.del(`${s.W}/diagrams/${d.id}`), 204);
    ok(await s.admin.del(`${s.M}/diagram-types/${dt.id}`), 204);

    ok(await s.architect.del(`${s.W}/objects/${c.id}`), 204);
    const archive = ok(await s.admin.get(`${s.W}/archive`));
    ok(await s.admin.post(`${s.W}/archive/${archive.items.find((x: any) => x.label === 'Sell').id}/restore`), 204);
    ok(await s.architect.del(`${s.W}/objects/${c.id}`), 204);
    ok(await s.admin.del(`${s.W}/archive/${ok(await s.admin.get(`${s.W}/archive`)).items.find((x: any) => x.label === 'Sell').id}`), 204);

    const all = await events(s);
    const of = (type: string) => all.filter((e) => e.type === type);
    const updated = of('object.updated').find((e) => e.item.id === a.id);
    expect(updated.item).toMatchObject({ state: { name: 'CRM 2' }, previousState: { name: 'CRM' } });
    expect(of('object_type.updated').map((e) => e.item.id)).toEqual([s.app.id]);
    // Layout changes are history only, so the diagram's ops emit nothing.
    expect(of('diagram.updated')).toHaveLength(0);
    expect(of('diagram.deleted').map((e) => e.item.id)).toEqual([d.id]);
    expect(of('diagram_type.deleted').map((e) => e.item.id)).toEqual([dt.id]);

    expect(of('object.archived').map((e) => e.item.id)).toEqual([c.id, c.id]);
    expect(of('object.archived')[0].item).toMatchObject({ state: null, previousState: { name: 'Sell' } });
    expect(of('object.restored').map((e) => e.item.id)).toEqual([c.id]);
    expect(of('object.restored')[0].item.state).toMatchObject({ name: 'Sell' });
    expect(of('relationship.archived').map((e) => e.item.id)).toEqual([r.id, r.id]);
    expect(of('relationship.restored').map((e) => e.item.id)).toEqual([r.id]);
    expect(of('object.deleted').map((e) => e.item.id)).toEqual([c.id]);
    expect(of('object.deleted')[0].item).toMatchObject({ state: null, previousState: { name: 'Sell' } });
    expect(of('relationship.deleted').map((e) => e.item.id)).toEqual([r.id]);
  });

  it('reports the metamodel version the item was created under', async () => {
    const s = await setup('ver-');
    const m1 = ok(await s.admin.get(s.M)).revision;
    const a = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A' }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/statuses`, { name: 'Live' }), 201);
    const b = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'B' }), 201);
    const all = await events(s, 'object.created');
    expect(all.find((e) => e.item.id === a.id).metamodelVersion).toBe(m1);
    expect(all.find((e) => e.item.id === b.id).metamodelVersion).toBe(m1 + 1);
  });

  it('18.5 and 18.6: templates and imports emit per item and share a correlation ID', async () => {
    const s = await seedOrg(t, 'ev-bulk-');
    const r = ok(await s.admin.post(`${s.M}/templates/enterprise-basics`), 201);
    const all = (await events(s)).filter((e) => e.correlationId === r.correlationId);
    expect(all).toHaveLength(3 + 4 + 2);
    expect(new Set(all.map((e) => e.route))).toEqual(new Set(['template']));

    const doc = { schemaVersion: 1, objectTypes: [{ name: 'A', pluralName: 'As' }, { name: 'B', pluralName: 'Bs' }] };
    const i = ok(await s.admin.post(`${s.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
    const imported = (await events(s)).filter((e) => e.correlationId === i.correlationId);
    expect(imported.map((e) => e.route)).toEqual(['import', 'import']);
  });

  it('18.7: emits nothing for blocked or refused creations', async () => {
    const s = await setup('ev-none-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Serial', type: 'text', required: true, unique: true }), 201);
    const before = (await events(s)).length;
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A' })).status).toBe(422);
    expect((await s.viewer.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A', attributes: { serial: '1' } })).status).toBe(403);
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A', attributes: { serial: '1' } }), 201);
    // Fails only at the unique check, after the object row was inserted, so this one must roll back.
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'B', attributes: { serial: '1' } })).status).toBe(409);
    expect((await events(s)).length).toBe(before + 1);
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toHaveLength(1);
  });

  it('emits an update, not a creation, when an object changes, and nothing for attributes or statuses', async () => {
    const s = await setup('ev-upd-');
    const o = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A' }), 201);
    const before = (await events(s)).length;
    ok(await s.architect.patch(`${s.W}/objects/${o.id}`, { version: 1, name: 'B' }));
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/attributes`, { name: 'Note', type: 'text' }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.app.id}/statuses`, { name: 'Live' }), 201);
    const all = await events(s);
    expect(all.length).toBe(before + 1);
    expect(all[0]).toMatchObject({ type: 'object.updated', item: { id: o.id } });
  });

  it('the worker publishes each committed event, and retries after a failure', async () => {
    const s = await setup('ev-pub-');
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app.id, name: 'A' }), 201);
    const expected = (await events(s)).map((e) => e.id);
    expect(expected.length).toBeGreaterThan(0);

    const seen: string[] = [];
    let failed = false;
    const flaky = async (e: { id: string }) => {
      if (!failed && e.id === expected[0]) { failed = true; throw new Error('sink down'); }
      seen.push(e.id);
    };
    await expect((async () => { while ((await publishBatch(t.workerPool, flaky)) > 0); })()).rejects.toThrow('sink down');
    while ((await publishBatch(t.workerPool, flaky)) > 0);
    for (const id of expected) expect(seen.filter((x) => x === id)).toHaveLength(1);
    const after = await events(s);
    expect(after.every((e) => e.publishedAt)).toBe(true);
  });
});

it('exit test: from a template, an Administrator adds a type and an Architect builds a valid model', async () => {
  const s = await seedOrg(t, 'exit-');
  ok(await s.admin.post(`${s.M}/templates/enterprise-basics`), 201);
  const db = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Database', pluralName: 'Databases' }), 201);
  const m = ok(await s.architect.get(s.M));
  const appType = m.objectTypes.find((x: any) => x.name === 'Application');
  const capType = m.objectTypes.find((x: any) => x.name === 'Business Capability');
  const crm = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: appType.id, name: 'CRM', attributes: { documentation: 'https://example.com' } }), 201);
  expect(crm.attributes.criticality).toBe('Medium');
  const sell = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: capType.id, name: 'Sell' }), 201);
  const dbo = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: db.id, name: 'Postgres' }), 201);
  const [opt] = ok(await s.architect.get(`${s.W}/relationship-options?sourceId=${crm.id}&targetId=${sell.id}`));
  ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: opt.relationshipTypeId, sourceId: opt.sourceId, targetId: opt.targetId }), 201);
  expect(ok(await s.architect.get(`${s.W}/relationship-options?sourceId=${crm.id}&targetId=${dbo.id}`))).toEqual([]);
  expect(ok(await s.viewer.get(`${s.W}/objects/${crm.id}/history`))).toHaveLength(1);
  const types = (await events(s)).map((e) => e.type);
  expect(types.filter((x) => x === 'object.created')).toHaveLength(3);
  expect(types.filter((x) => x === 'relationship.created')).toHaveLength(1);
});
