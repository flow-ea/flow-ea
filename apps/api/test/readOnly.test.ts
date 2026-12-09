import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runNextImport } from '../src/repo/imports.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

/** An organisation with a little model and a diagram of it, made read-only unless asked not to. */
async function setup(prefix: string, opts: { readOnly?: boolean } = {}) {
  const s = await seedOrg(t, prefix);
  const O = `/api/orgs/${s.org}`;
  const app = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Application', pluralName: 'Applications' }), 201).id as string;
  const cap = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Capability', pluralName: 'Capabilities' }), 201).id as string;
  const supports = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'supports', inverseName: 'is supported by', sourceTypeId: app, targetTypeId: cap, containment: false }), 201).id as string;
  const vendor = ok(await s.admin.post(`${s.M}/object-types/${app}/attributes`, { name: 'Vendor', type: 'text' }), 201).key as string;
  const dt = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Landscape', objectTypeIds: [app, cap] }), 201).id as string;
  const crm = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: app, name: 'CRM' }), 201);
  const sales = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: cap, name: 'Sales' }), 201);
  const rel = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: supports, sourceId: crm.id, targetId: sales.id }), 201);
  // Something already in the archive, to restore or purge.
  const gone = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: app, name: 'Old' }), 201).id as string;
  ok(await s.architect.del(`${s.W}/objects/${gone}`), 204);
  const archived = ok(await s.admin.get(`${s.W}/archive`)).items[0].id as string;
  if (opts.readOnly !== false) ok(await s.admin.send('PUT', `${O}/read-only`, { readOnly: true }));
  return { ...s, O, app, cap, supports, vendor, dt, crm, sales, rel, archived };
}

/** Uploads a JSON document and imports it, as an Administrator, returning the finished job. */
async function importDocument(s: Awaited<ReturnType<typeof setup>>, prefix: string, content: object) {
  const upload = await t.app.inject({ method: 'POST', url: `${s.W}/imports?format=json`, headers: { authorization: `Bearer ${prefix}admin`, 'content-type': 'text/plain' }, payload: JSON.stringify(content) });
  const job = JSON.parse(upload.body);
  ok(await s.admin.post(`${s.W}/imports/${job.id}/run`, { dryRun: false, options: { target: 'document', matchKey: 'name' } }));
  await runNextImport(t.workerPool, t.pool);
  return ok(await s.admin.get(`${s.W}/imports/${job.id}`));
}

describe('a read-only model (15.19)', () => {
  it('15.19: only an Administrator turns it on, and everyone can see it is on', async () => {
    const s = await setup('ro1-', { readOnly: false });
    expect(ok(await s.viewer.get(`${s.O}/read-only`))).toEqual({ readOnly: false });
    expect((await s.architect.send('PUT', `${s.O}/read-only`, { readOnly: true })).status).toBe(403);
    expect(ok(await s.admin.send('PUT', `${s.O}/read-only`, { readOnly: true }))).toEqual({ readOnly: true });
    expect(ok(await s.viewer.get(`${s.O}/read-only`))).toEqual({ readOnly: true });
    const me = ok(await s.architect.get('/api/me'));
    expect(me.organisations.find((o: { id: string }) => o.id === s.org)).toMatchObject({ modelReadOnly: true });
  });

  it('15.19: nobody, Administrators included, can create, change or delete objects, relationships or domains', async () => {
    const s = await setup('ro2-');
    for (const who of [s.admin, s.architect]) {
      const created = await who.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Nope' });
      expect(created.status).toBe(409);
      expect(created.body).toMatchObject({ error: 'model_read_only' });
      expect((await who.patch(`${s.W}/objects/${s.crm.id}`, { version: s.crm.version, name: 'Renamed' })).status).toBe(409);
      expect((await who.patch(`${s.W}/objects/${s.crm.id}`, { version: s.crm.version, attributes: { [s.vendor]: 'Acme' } })).status).toBe(409);
      expect((await who.del(`${s.W}/objects/${s.crm.id}`)).status).toBe(409);
      expect((await who.post(`${s.W}/objects/${s.crm.id}/duplicate`)).status).toBe(409);
      expect((await who.post(`${s.W}/relationships`, { relationshipTypeId: s.supports, sourceId: s.crm.id, targetId: s.sales.id })).status).toBe(409);
      expect((await who.patch(`${s.W}/relationships/${s.rel.id}`, { version: s.rel.version, label: 'runs' })).status).toBe(409);
      expect((await who.del(`${s.W}/relationships/${s.rel.id}`)).status).toBe(409);
      expect((await who.post(`${s.W}/domains`, { name: 'Finance' })).status).toBe(409);
    }
    // Restoring from the archive would change the model too.
    expect((await s.admin.post(`${s.W}/archive/${s.archived}/restore`)).status).toBe(409);
    expect(ok(await s.viewer.get(`${s.W}/objects/${s.crm.id}`))).toMatchObject({ name: 'CRM', version: s.crm.version });
  });

  it('15.19: diagrams can still be created, drawn, renamed and deleted from what is in the model', async () => {
    const s = await setup('ro3-');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Landscape', diagramTypeId: s.dt }), 201).id as string;
    ok(await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: s.crm.id, x: 0, y: 0, autoEdges: true }, { op: 'place_object', objectId: s.sales.id, x: 300, y: 0, autoEdges: true }] }));
    ok(await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'move_elements', moves: [{ objectId: s.crm.id, x: 50, y: 50 }] }] }));
    const drawn = ok(await s.viewer.get(`${s.W}/diagrams/${d}`));
    expect(drawn.elements).toHaveLength(2);
    expect(drawn.relationships).toHaveLength(1);
    ok(await s.architect.patch(`${s.W}/diagrams/${d}`, { name: 'Renamed' }));
    ok(await s.architect.del(`${s.W}/diagrams/${d}`), 204);
    // Viewers still cannot.
    expect((await s.viewer.post(`${s.W}/diagrams`, { name: 'Mine', diagramTypeId: s.dt })).status).toBe(403);
  });

  it('15.19: an Administrator can still import, which creates and updates objects, and change the metamodel', async () => {
    const s = await setup('ro4-');
    const done = await importDocument(s, 'ro4-', { objects: [{ type: 'Application', name: 'CRM', attributes: {} }, { type: 'Application', name: 'ERP' }], relationships: [] });
    expect(done.status).toBe('done');
    expect(done.report.objects.created).toBe(1);
    const names = ok(await s.viewer.get(`${s.W}/objects`)).map((o: { name: string }) => o.name).sort();
    expect(names).toEqual(['CRM', 'ERP', 'Sales']);
    ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Owner', type: 'text' }), 201);
    // And it is still read-only afterwards.
    expect((await s.admin.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Nope' })).status).toBe(409);
  });

  it('15.19: an Administrator can still purge the archive', async () => {
    const s = await setup('ro5-');
    ok(await s.admin.del(`${s.W}/archive/${s.archived}`), 204);
    expect(ok(await s.admin.get(`${s.W}/archive`)).items).toHaveLength(0);
  });

  it('15.19: an Administrator can still mark Live, which copies the model into an editing workspace', async () => {
    const s = await setup('ro9-');
    const marked = ok(await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { name: 'Changes' } }));
    const E = `${s.O}/workspaces/${marked.editingWorkspaceId}`;
    expect(ok(await s.viewer.get(`${E}/objects`))).toHaveLength(2);
    expect((await s.architect.post(`${E}/objects`, { objectTypeId: s.app, name: 'Nope' })).status).toBe(409);
  });

  it('15.19: turning it off lets people change the model again', async () => {
    const s = await setup('ro6-');
    ok(await s.admin.send('PUT', `${s.O}/read-only`, { readOnly: false }));
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Now allowed' }), 201);
  });

  it('15.19: one organisation being read-only leaves others editable', async () => {
    await setup('ro7-');
    const other = await setup('ro8-', { readOnly: false });
    ok(await other.architect.post(`${other.W}/objects`, { objectTypeId: other.app, name: 'Fine' }), 201);
  });
});
