import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { runNextImport } from '../src/repo/imports.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

/** Capabilities nest. Applications specialise into SaaS, realise capabilities, and run on technology. */
async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const type = async (name: string, extra: object = {}) => ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...extra }), 201).id as string;
  const capability = await type('Capability');
  const application = await type('Application');
  const saas = await type('SaaS', { parentTypeId: application });
  const technology = await type('Technology');
  const site = await type('Site');
  const attr = async (typeId: string, body: object) => ok(await s.admin.post(`${s.M}/object-types/${typeId}/attributes`, body), 201);
  const criticality = await attr(application, { name: 'Criticality', type: 'single_select', options: ['Low', 'High'] });
  const cost = await attr(application, { name: 'Cost', type: 'number' });
  const code = await attr(application, { name: 'Code', type: 'text', unique: true });
  const vendor = await attr(saas, { name: 'Vendor', type: 'text' });
  const live = ok(await s.admin.post(`${s.M}/object-types/${application}/statuses`, { name: 'Live', colour: '#00aa00' }), 201);
  const retired = ok(await s.admin.post(`${s.M}/object-types/${application}/statuses`, { name: 'Retired', colour: '#aa0000' }), 201);
  const rel = async (name: string, inverseName: string, a: string, b: string, extra: object = {}) => ok(await s.admin.post(`${s.M}/relationship-types`, { name, inverseName, sourceTypeId: a, targetTypeId: b, ...extra }), 201).id as string;
  const realises = await rel('realises', 'is realised by', application, capability);
  const runsOn = await rel('runs on', 'hosts', application, technology);
  const broader = await rel('is broader than', 'is narrower than', capability, capability);
  const landscape = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Landscape', objectTypeIds: [capability, application, technology] }), 201).id as string;
  const matrix = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Grid', renderer: 'matrix', objectTypeIds: [application, capability] }), 201).id as string;
  const catalogue = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'List', renderer: 'catalogue', objectTypeIds: [application] }), 201).id as string;
  const object = async (objectTypeId: string, name: string, extra: object = {}) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name, ...extra }), 201);
  const relate = async (relationshipTypeId: string, sourceId: string, targetId: string) => ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId }), 201).id as string;
  const query = async (body: object) => ok(await s.viewer.post(`${s.W}/objects/query`, body));
  const importing = async (format: string, content: string, options: object, dryRun: boolean) => {
    const up = await t.app.inject({ method: 'POST', url: `${s.W}/imports?format=${format}&filename=f`, headers: { authorization: `Bearer ${prefix}admin`, 'content-type': 'text/plain' }, payload: content });
    if (up.statusCode !== 201) throw new Error(up.body);
    return runJob(JSON.parse(up.body).id, options, dryRun);
  };
  const runJob = async (id: string, options: object, dryRun: boolean) => {
    ok(await s.admin.post(`${s.W}/imports/${id}/run`, { dryRun, options }));
    await runNextImport(t.workerPool, t.pool);
    return { id, ...ok(await s.admin.get(`${s.W}/imports/${id}`)) };
  };
  return { ...s, capability, application, saas, technology, site, criticality, cost, code, vendor, live, retired, realises, runsOn, broader, landscape, matrix, catalogue, object, relate, query, importing, runJob, attr };
}

describe('saving', () => {
  it('answers only after the transaction has committed, so the next request can see the result', async () => {
    const order: string[] = [];
    const pool = {
      ...t.pool,
      query: t.pool.query.bind(t.pool),
      end: t.pool.end.bind(t.pool),
      connect: async () => {
        const c = await t.pool.connect();
        return { query: (sql: string, params?: unknown[]) => { if (sql === 'COMMIT') order.push('commit'); return c.query(sql, params); }, release: () => c.release() };
      },
    };
    const app = buildApp({ pool, verifyToken: async (sub) => ({ sub, email: `${sub}@example.com`, name: sub }) });
    app.addHook('onSend', async (_req, _reply, payload) => { order.push('answer'); return payload; });
    const auth = { authorization: 'Bearer order-admin' };
    const org = await app.inject({ method: 'POST', url: '/api/orgs', headers: auth, payload: { name: 'Order' } });
    order.length = 0;
    const made = await app.inject({ method: 'POST', url: `/api/orgs/${JSON.parse(org.body).id}/workspaces`, headers: auth, payload: { name: 'W' } });
    expect(made.statusCode).toBe(201);
    expect(order).toEqual(['commit', 'answer']);
    order.length = 0;
    const type = await app.inject({ method: 'POST', url: `/api/orgs/${JSON.parse(org.body).id}/metamodel/object-types`, headers: auth, payload: { name: 'T', pluralName: 'Ts' } });
    const removed = await app.inject({ method: 'DELETE', url: `/api/orgs/${JSON.parse(org.body).id}/metamodel/object-types/${JSON.parse(type.body).id}`, headers: auth });
    expect(removed.statusCode).toBe(204);
    expect(removed.body).toBe('');
    expect(order).toEqual(['commit', 'answer', 'commit', 'answer']);
    await app.close();
  });
});

describe('subtypes (1.6)', () => {
  it('inherits attributes and statuses, and adds its own', async () => {
    const s = await setup('st-');
    const m = ok(await s.viewer.get(s.M));
    const saas = m.objectTypes.find((x: any) => x.id === s.saas);
    expect(saas.attributes.map((a: any) => a.name)).toEqual(['Criticality', 'Cost', 'Code', 'Vendor']);
    expect(saas.attributes.find((a: any) => a.name === 'Cost').inheritedFrom).toBe(s.application);
    expect(saas.attributes.find((a: any) => a.name === 'Vendor').inheritedFrom).toBeNull();
    expect(saas.statuses.map((x: any) => x.name)).toEqual(['Live', 'Retired']);
    const o = await s.object(s.saas, 'Salesforce', { attributes: { criticality: 'High', vendor: 'SF' }, statusId: s.retired.id });
    expect(o.attributes).toEqual({ criticality: 'High', vendor: 'SF' });
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.saas, name: 'X', attributes: { criticality: 'Nope' } })).status).toBe(422);
  });

  it('18.1: a subtype emits object_type.created like any type', async () => {
    const s = await setup('st2-');
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=object_type.created`));
    expect(events.find((e: any) => e.item.id === s.saas).item.state.parentTypeId).toBe(s.application);
  });

  it('inherits allowed relationships, and appears wherever its parent is allowed', async () => {
    const s = await setup('st3-');
    const cap = await s.object(s.capability, 'Sell');
    const sf = await s.object(s.saas, 'Salesforce');
    await s.relate(s.realises, sf.id, cap.id);
    const options = ok(await s.viewer.get(`${s.W}/relationship-options?sourceId=${sf.id}&targetId=${cap.id}`));
    expect(options.map((o: any) => o.label)).toEqual(['realises']);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: sf.id, x: 0, y: 0 }] }));
    const listed = await s.query({ objectTypeId: s.application });
    expect(listed.items.map((o: any) => o.name)).toEqual(['Salesforce']);
  });

  it('refuses a loop, a repeated attribute, and a parent change once objects exist', async () => {
    const s = await setup('st4-');
    expect((await s.admin.patch(`${s.M}/object-types/${s.application}`, { parentTypeId: s.saas })).status).toBe(422);
    expect((await s.admin.post(`${s.M}/object-types/${s.saas}/attributes`, { name: 'Cost', type: 'number' })).status).toBe(409);
    expect((await s.admin.post(`${s.M}/object-types/${s.application}/attributes`, { name: 'Vendor', type: 'text' })).status).toBe(409);
    await s.object(s.saas, 'One');
    expect((await s.admin.patch(`${s.M}/object-types/${s.saas}`, { parentTypeId: null })).status).toBe(409);
    expect((await s.admin.del(`${s.M}/object-types/${s.application}`)).status).toBe(409);
    expect((await s.admin.post(`${s.M}/object-types/${s.application}/attributes`, { name: 'Must', type: 'text', required: true })).status).toBe(409);
  });

  it('1.15, 1.16: a document carries subtypes, hotkeys and the containment flag, in any order', async () => {
    const s = await seedOrg(t, 'doc-');
    const doc = {
      schemaVersion: 1,
      objectTypes: [
        { name: 'Child', pluralName: 'Children', parent: 'Base', hotkey: 'c' },
        { name: 'Base', pluralName: 'Bases', attributes: [{ name: 'Shared', type: 'text' }] },
      ],
      relationshipTypes: [
        { name: 'holds', inverseName: 'is held by', source: 'Base', target: 'Child' },
        { name: 'cites', inverseName: 'is cited by', source: 'Base', target: 'Child', containment: false },
      ],
    };
    ok(await s.admin.post(`${s.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
    const exported = ok(await s.viewer.get(`${s.M}/export?format=json`));
    const child = exported.objectTypes.find((x: any) => x.name === 'Child');
    expect(child).toMatchObject({ parent: 'Base', hotkey: 'c', attributes: [] });
    expect(exported.relationshipTypes.map((r: any) => [r.name, r.containment])).toEqual([['cites', false], ['holds', true]]);
    const loop = { schemaVersion: 1, objectTypes: [{ name: 'A', pluralName: 'As', parent: 'B' }, { name: 'B', pluralName: 'Bs', parent: 'A' }] };
    expect((await s.admin.post(`${s.M}/import`, { format: 'json', content: JSON.stringify(loop) })).status).toBe(400);
  });
});

describe('containment creates relationships (2.5)', () => {
  /** An organisation uses applications, and may contain them. */
  async function org(prefix: string, more: object = {}) {
    const s = await setup(prefix);
    const organisation = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Organisation', pluralName: 'Organisations' }), 201).id as string;
    const uses = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'uses', inverseName: 'is used by', sourceTypeId: organisation, targetTypeId: s.application, ...more }), 201).id as string;
    const links = async (id: string) => ok(await s.viewer.get(`${s.W}/relationships?objectId=${id}&limit=50`)) as any[];
    return { ...s, organisation, uses, links };
  }

  it('creates it when an object is created inside a parent, once, with its event', async () => {
    const s = await org('cr1-');
    const acme = await s.object(s.organisation, 'Acme');
    const app = await s.object(s.application, 'Billing', { parentId: acme.id });
    expect(app.createdRelationship).toMatchObject({ relationshipTypeId: s.uses, sourceId: acme.id, targetId: app.id });
    expect(await s.links(app.id)).toHaveLength(1);
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=relationship.created`));
    expect(events.filter((e: any) => e.item.id === app.createdRelationship.id)).toHaveLength(1);
  });

  it('creates it when an object moves into a parent, and leaves it alone if it already exists or the object just changes', async () => {
    const s = await org('cr2-');
    const acme = await s.object(s.organisation, 'Acme');
    const app = await s.object(s.application, 'Billing');
    const nested = ok(await s.architect.patch(`${s.W}/objects/${app.id}`, { version: app.version, parentId: acme.id }));
    expect(nested.createdRelationship.sourceId).toBe(acme.id);
    const renamed = ok(await s.architect.patch(`${s.W}/objects/${app.id}`, { version: nested.version, name: 'Billing 2', parentId: acme.id }));
    expect(renamed.createdRelationship).toBeUndefined();
    expect(await s.links(app.id)).toHaveLength(1);

    const other = await s.object(s.application, 'Payroll');
    await s.relate(s.uses, acme.id, other.id);
    const already = ok(await s.architect.patch(`${s.W}/objects/${other.id}`, { version: other.version, parentId: acme.id }));
    expect(already.createdRelationship).toBeUndefined();
    expect(await s.links(other.id)).toHaveLength(1);

    // Leaving the parent archives the relationship that made it a child, so the model agrees (2.5).
    const out = ok(await s.architect.patch(`${s.W}/objects/${app.id}`, { version: renamed.version, parentId: null }));
    expect(out.parentId).toBeNull();
    expect(await s.links(app.id)).toHaveLength(0);
    const archive = ok(await s.admin.get(`${s.W}/archive?limit=50`));
    expect(archive.items.map((a: any) => a.label)).toContain('Acme uses Billing 2');
  });

  it('follows the type in whichever direction it runs, and for subtypes', async () => {
    const s = await setup('cr3-');
    const cap = await s.object(s.capability, 'Pay');
    // Applications realise capabilities, so here the child is the source.
    const saas = await s.object(s.saas, 'Cloud', { parentId: cap.id });
    expect(saas.createdRelationship).toMatchObject({ relationshipTypeId: s.realises, sourceId: saas.id, targetId: cap.id });
    // The same type can nest the other way round, because the drag says which is the parent.
    const host = await s.object(s.saas, 'Host');
    const inner = await s.object(s.capability, 'Inner', { parentId: host.id });
    expect(inner.createdRelationship).toMatchObject({ relationshipTypeId: s.realises, sourceId: host.id, targetId: inner.id });
  });

  it('1.7: a relationship type with containment off does not allow nesting, or count towards it', async () => {
    const s = await org('cr4-');
    const owns = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'owns', inverseName: 'is owned by', sourceTypeId: s.organisation, targetTypeId: s.application, containment: false }), 201);
    expect(owns.containment).toBe(false);
    const acme = await s.object(s.organisation, 'Acme');
    // Only "uses" counts, so nothing is asked.
    expect((await s.object(s.application, 'A', { parentId: acme.id })).createdRelationship.relationshipTypeId).toBe(s.uses);
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.application, name: 'Wrong', parentId: acme.id, containmentRelationshipTypeId: owns.id })).status).toBe(422);

    // Editing something else leaves the flag alone.
    expect(ok(await s.admin.patch(`${s.M}/relationship-types/${owns.id}`, { description: 'Owns it' })).containment).toBe(false);

    // Turning it off for the only type stops new nesting, and what is already nested stays.
    const nested = await s.object(s.application, 'B', { parentId: acme.id });
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.uses}`, { containment: false }));
    const refused = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.application, name: 'C', parentId: acme.id });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('does not let Organisation contain');
    expect(ok(await s.architect.patch(`${s.W}/objects/${nested.id}`, { version: nested.version, name: 'B2', parentId: acme.id })).parentId).toBe(acme.id);
  });

  it('2.5: when several fit, it creates the one the person chose, and refuses no answer or one that does not fit', async () => {
    const s = await org('cr7-');
    const owns = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'owns', inverseName: 'is owned by', sourceTypeId: s.organisation, targetTypeId: s.application }), 201).id;
    const acme = await s.object(s.organisation, 'Acme');
    const created = await s.object(s.application, 'A', { parentId: acme.id, containmentRelationshipTypeId: owns });
    expect(created.createdRelationship).toMatchObject({ relationshipTypeId: owns, sourceId: acme.id, targetId: created.id });

    const b = await s.object(s.application, 'B');
    const wrong = await s.architect.patch(`${s.W}/objects/${b.id}`, { version: b.version, parentId: acme.id, containmentRelationshipTypeId: s.runsOn });
    expect(wrong.status).toBe(422);
    const unanswered = await s.architect.patch(`${s.W}/objects/${b.id}`, { version: b.version, parentId: acme.id });
    expect(unanswered.status).toBe(422);
    expect(unanswered.body.message).toContain('Choose which relationship');
    expect(ok(await s.viewer.get(`${s.W}/objects/${b.id}`)).parentId).toBeNull();
    const moved = ok(await s.architect.patch(`${s.W}/objects/${b.id}`, { version: b.version, parentId: acme.id, containmentRelationshipTypeId: s.uses }));
    expect(moved.createdRelationship.relationshipTypeId).toBe(s.uses);

    // One already between them answers the question, and none is added.
    const c = await s.object(s.application, 'C');
    await s.relate(owns, acme.id, c.id);
    const linked = ok(await s.architect.patch(`${s.W}/objects/${c.id}`, { version: c.version, parentId: acme.id }));
    expect(linked.parentId).toBe(acme.id);
    expect(linked.createdRelationship).toBeUndefined();
    expect(await s.links(c.id)).toHaveLength(1);

    // A copy cannot ask, so it keeps the parent and adds no relationship.
    const copy = ok(await s.architect.post(`${s.W}/objects/${moved.id}/duplicate`, {}), 201);
    expect(copy.parentId).toBe(acme.id);
    expect(await s.links(copy.id)).toHaveLength(0);

    // An import cannot ask either.
    const imported = await s.importing('csv', 'Name,In\nFromFile,Acme\n', { target: 'objects', objectTypeId: s.application, columns: { Name: 'name', In: 'parent' }, matchKey: null }, false);
    expect(imported.report.objects).toMatchObject({ created: 1, rejected: 0 });
    expect(imported.report.relationships).toMatchObject({ created: 0, rejected: 0 });
    const found = (await s.query({ objectTypeId: s.application, q: 'FromFile' })).items[0];
    expect(found.parentId).toBe(acme.id);
  });

  it('3.21: an object made on a subject\'s diagram can be related to the subject in one step, or not made at all', async () => {
    const s = await org('sub-');
    const acme = await s.object(s.organisation, 'Acme');
    const made = await s.object(s.application, 'Tills', { relateTo: { objectId: acme.id, relationshipTypeId: s.uses } });
    const link = ok(await s.viewer.get(`${s.W}/relationships?objectId=${made.id}`));
    expect(link.map((r: any) => [r.relationshipTypeId, r.sourceId, r.targetId])).toEqual([[s.uses, acme.id, made.id]]);

    // Direction follows the relationship type, so the subject can be at either end.
    const tech = await s.object(s.technology, 'Linux');
    const app = await s.object(s.application, 'Web', { relateTo: { objectId: tech.id, relationshipTypeId: s.runsOn } });
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${app.id}`))[0]).toMatchObject({ sourceId: app.id, targetId: tech.id });

    // Nesting in the subject may have made it already, and it is not made twice.
    const both = await s.object(s.application, 'Both', { parentId: acme.id, relateTo: { objectId: acme.id, relationshipTypeId: s.uses } });
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${both.id}`))).toHaveLength(1);

    // A relationship that cannot exist means the object is not created either.
    const count = async () => ok(await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: s.technology, limit: 10 })).total;
    const before = await count();
    const refused = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.technology, name: 'Wrong', relateTo: { objectId: acme.id, relationshipTypeId: s.uses } });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('Wrong cannot be related to Acme');
    expect(await count()).toBe(before);
  });

  it('refuses the nesting, saving nothing, when the relationship cannot exist', async () => {
    const s = await org('cr5-', { cardinality: 'one_to_many' });
    const acme = await s.object(s.organisation, 'Acme');
    const zeta = await s.object(s.organisation, 'Zeta');
    const app = await s.object(s.application, 'Billing');
    await s.relate(s.uses, acme.id, app.id);
    const before = ok(await s.viewer.get(`${s.W}/objects/${app.id}`));
    const moved = await s.architect.patch(`${s.W}/objects/${app.id}`, { version: before.version, parentId: zeta.id });
    expect(moved.status).toBe(409);
    expect(moved.body.message).toContain('Billing cannot go inside Zeta');
    expect(moved.body.message).toContain('already has one');
    expect(ok(await s.viewer.get(`${s.W}/objects/${app.id}`))).toMatchObject({ parentId: null, version: before.version });

    // Moving from one parent to another archives the old relationship first, so a one-to-many limit allows it (2.5).
    const nested = await s.object(s.application, 'Payroll', { parentId: acme.id });
    const movedOn = ok(await s.architect.patch(`${s.W}/objects/${nested.id}`, { version: nested.version, parentId: zeta.id }));
    expect(movedOn.createdRelationship).toMatchObject({ sourceId: zeta.id, targetId: nested.id });
    expect((await s.links(nested.id)).map((r: any) => r.sourceId)).toEqual([zeta.id]);
    const fresh = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.application, name: 'Second' });
    expect(fresh.status).toBe(201);
  });

  it('applies to duplicates and imports, reports it in a dry run, and reports what it cannot create', async () => {
    const s = await org('cr6-', { cardinality: 'one_to_one' });
    const acme = await s.object(s.organisation, 'Acme');
    const options = { target: 'objects', objectTypeId: s.application, columns: { Name: 'name', In: 'parent' }, matchKey: null };
    const dry = await s.importing('csv', 'Name,In\nFirst,Acme\nSecond,Acme\n', options, true);
    expect(dry.report.relationships).toMatchObject({ created: 1, rejected: 1 });
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${acme.id}&limit=50`))).toHaveLength(0);
    const real = await s.importing('csv', 'Name,In\nFirst,Acme\nSecond,Acme\n', options, false);
    expect(real.report.objects).toMatchObject({ created: 2 });
    expect(real.report.relationships).toMatchObject({ created: 1, rejected: 1 });
    expect(real.report.rejections[0].reason).toContain('one to one');
    expect(await s.links(acme.id)).toHaveLength(1);
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=relationship.created`));
    expect(events[0].route).toBe('import');

    const m = await org('cr7-');
    const beta = await m.object(m.organisation, 'Beta');
    const kid = await m.object(m.application, 'Kid', { parentId: beta.id });
    const copy = ok(await m.architect.post(`${m.W}/objects/${kid.id}/duplicate`, {}), 201);
    expect(await m.links(copy.id)).toHaveLength(1);
  });
});

describe('containment (1.7, 2.5, 2.6)', () => {
  it('nests only as permitted, and never in a loop', async () => {
    const s = await setup('c-');
    const top = await s.object(s.capability, 'Top');
    const mid = await s.object(s.capability, 'Mid', { parentId: top.id });
    const low = await s.object(s.capability, 'Low', { parentId: mid.id });
    const app = await s.object(s.saas, 'App', { parentId: low.id });
    expect(app.parentId).toBe(low.id);
    const tech = await s.object(s.technology, 'Tech');
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.technology, name: 'No', parentId: low.id })).status).toBe(422);
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.capability, name: 'No', parentId: tech.id })).status).toBe(422);
    const looped = await s.architect.patch(`${s.W}/objects/${top.id}`, { version: top.version, parentId: low.id });
    expect(looped.status).toBe(422);
    expect(looped.body.message).toContain('itself');
    expect(ok(await s.viewer.get(`${s.W}/objects/${app.id}/ancestors`)).map((a: any) => a.name)).toEqual(['Top', 'Mid', 'Low']);
    const roots = await s.query({ objectTypeId: s.capability, parentId: 'root' });
    expect(roots.items.map((o: any) => [o.name, o.childCount])).toEqual([['Top', 1]]);
  });

  it('2.13: deleting a parent lists its children and moves them to the top level', async () => {
    const s = await setup('c3-');
    const parent = await s.object(s.capability, 'Parent');
    const child = await s.object(s.capability, 'Child', { parentId: parent.id });
    expect(ok(await s.viewer.get(`${s.W}/objects/${parent.id}/impact`)).children.map((c: any) => c.name)).toEqual(['Child']);
    expect((await s.architect.del(`${s.W}/objects/${parent.id}`)).status).toBe(204);
    const after = ok(await s.viewer.get(`${s.W}/objects/${child.id}`));
    expect(after.parentId).toBeNull();
    expect(ok(await s.viewer.get(`${s.W}/objects/${child.id}/history`))[0].action).toBe('updated');
  });

  it('2.6: rolls up relationships from below, marked derived and traceable to the originals', async () => {
    const s = await setup('r-');
    const parent = await s.object(s.capability, 'Sales');
    const child = await s.object(s.capability, 'Quotes', { parentId: parent.id });
    const grandchild = await s.object(s.capability, 'Pricing', { parentId: child.id });
    const crm = await s.object(s.application, 'CRM');
    const a = await s.relate(s.realises, crm.id, child.id);
    const b = await s.relate(s.realises, crm.id, grandchild.id);
    const rolled = ok(await s.viewer.get(`${s.W}/objects/${parent.id}/rollup`));
    expect(rolled).toHaveLength(1);
    expect(rolled[0]).toMatchObject({ derived: true, relationshipTypeId: s.realises, direction: 'incoming', count: 2, other: { name: 'CRM' } });
    expect(rolled[0].originals.map((o: any) => o.relationshipId).sort()).toEqual([a, b].sort());
    // Nothing was stored: the model has only the two real relationships, and the two that nesting made.
    expect(ok(await s.viewer.post(`${s.W}/relationships/query`, {})).total).toBe(4);
  });
});

describe('objects: links, duplicates and bulk edits', () => {
  it('2.8: keeps links, and refuses anything but http and https', async () => {
    const s = await setup('l-');
    const o = await s.object(s.application, 'L', { links: [{ label: 'Repo', url: 'https://example.com/r' }] });
    expect(o.links).toEqual([{ label: 'Repo', url: 'https://example.com/r' }]);
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.application, name: 'B', links: [{ url: 'javascript:alert(1)' }] })).status).toBe(400);
  });

  it('2.9: duplicates with a unique name, the same attributes, and no unique values', async () => {
    const s = await setup('d-');
    const o = await s.object(s.application, 'CRM', { attributes: { criticality: 'High', code: 'C1' }, links: [{ label: '', url: 'https://x.test' }] });
    await s.relate(s.runsOn, o.id, (await s.object(s.technology, 'T')).id);
    const one = ok(await s.architect.post(`${s.W}/objects/${o.id}/duplicate`), 201);
    const two = ok(await s.architect.post(`${s.W}/objects/${o.id}/duplicate`), 201);
    expect([one.name, two.name]).toEqual(['CRM copy', 'CRM copy 2']);
    expect(one.attributes).toEqual({ criticality: 'High' });
    expect(one.links).toEqual(o.links);
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=object.created`));
    expect(events.find((e: any) => e.item.id === one.id).route).toBe('duplicate');
    expect(ok(await s.viewer.get(`${s.W}/objects/${one.id}/dependencies`))).toEqual([]);
  });

  it('2.10: finds the same name in the same hierarchy, ignoring case', async () => {
    const s = await setup('d2-');
    const o = await s.object(s.application, 'Billing');
    await s.object(s.capability, 'Billing');
    const q = (typeId: string, extra = '') => s.viewer.get(`${s.W}/objects/duplicates?objectTypeId=${typeId}&name=${encodeURIComponent(' billing ')}${extra}`);
    expect(ok(await q(s.saas)).map((x: any) => x.id)).toEqual([o.id]);
    expect(ok(await q(s.application, `&excludeId=${o.id}`))).toEqual([]);
  });

  it('2.11: updates everything selected, or nothing if one cannot take the change', async () => {
    const s = await setup('b-');
    const a = await s.object(s.application, 'A', { attributes: { cost: 5 } });
    const b = await s.object(s.saas, 'B');
    const tech = await s.object(s.technology, 'T');
    ok(await s.architect.post(`${s.W}/objects/bulk`, { ids: [a.id, b.id], statusName: 'Retired', attributes: { criticality: 'High' } }));
    const after = ok(await s.viewer.get(`${s.W}/objects/${a.id}`));
    expect(after).toMatchObject({ statusId: s.retired.id, attributes: { cost: 5, criticality: 'High' } });
    const refused = await s.architect.post(`${s.W}/objects/bulk`, { ids: [a.id, tech.id], attributes: { criticality: 'Low' } });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('T:');
    expect(ok(await s.viewer.get(`${s.W}/objects/${a.id}`)).attributes.criticality).toBe('High');
    expect((await s.viewer.post(`${s.W}/objects/bulk`, { ids: [a.id], statusName: 'Live' })).status).toBe(403);
  });
});

describe('catalogues (4.1, 4.2, 4.3)', () => {
  it('filters by status, attribute, relationship, diagram and domain, and sorts by attribute', async () => {
    const s = await setup('q-');
    const domain = ok(await s.architect.post(`${s.W}/domains`, { name: 'Retail' }), 201);
    const a = await s.object(s.application, 'Alpha', { attributes: { cost: 100, criticality: 'High' }, statusId: s.live.id, domainId: domain.id });
    const b = await s.object(s.application, 'Beta', { attributes: { cost: 20, criticality: 'Low' }, statusId: s.retired.id });
    const c = await s.object(s.saas, 'Gamma', { attributes: { cost: 300 }, statusId: s.live.id });
    const tech = await s.object(s.technology, 'Linux');
    await s.relate(s.runsOn, a.id, tech.id);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: b.id, x: 0, y: 0 }] }));
    const names = async (f: object) => (await s.query({ objectTypeId: s.application, ...f })).items.map((o: any) => o.name);
    expect(await names({ statusIds: [s.live.id] })).toEqual(['Alpha', 'Gamma']);
    expect(await names({ attributes: [{ key: 'criticality', op: 'eq', value: 'High' }] })).toEqual(['Alpha']);
    expect(await names({ attributes: [{ key: 'cost', op: 'gt', value: 50 }] })).toEqual(['Alpha', 'Gamma']);
    expect(await names({ attributes: [{ key: 'criticality', op: 'not_set' }] })).toEqual(['Gamma']);
    expect(await names({ related: { relationshipTypeId: s.runsOn, direction: 'outgoing', objectId: tech.id } })).toEqual(['Alpha']);
    expect(await names({ related: { direction: 'any', none: true } })).toEqual(['Beta', 'Gamma']);
    expect(await names({ diagramId: d.id })).toEqual(['Beta']);
    expect(await names({ domainId: domain.id })).toEqual(['Alpha']);
    expect(await names({ domainId: 'none' })).toEqual(['Beta', 'Gamma']);
    expect(await names({ sort: 'attr:cost', dir: 'desc' })).toEqual(['Gamma', 'Alpha', 'Beta']);
    expect(await names({ q: 'alp' })).toEqual(['Alpha']);
    const page = await s.query({ objectTypeId: s.application, limit: 1, offset: 1 });
    expect([page.total, page.items[0].name]).toEqual([3, 'Beta']);
    void c;
  });

  it('4.1, 4.2: lists several types at once, each narrowed by its own relationships', async () => {
    const s = await setup('q3-');
    const a = await s.object(s.application, 'Alpha');
    await s.object(s.application, 'Beta');
    const g = await s.object(s.saas, 'Gamma');
    const tech = await s.object(s.technology, 'Linux');
    await s.object(s.technology, 'Unused');
    await s.relate(s.runsOn, a.id, tech.id);
    await s.relate(s.runsOn, g.id, tech.id);
    const names = async (f: object) => (await s.query(f)).items.map((o: any) => o.name);
    // Exactly the types ticked, so a parent can be listed without its subtypes.
    expect(await names({ objectTypeIds: [s.application, s.technology] })).toEqual(['Alpha', 'Beta', 'Linux', 'Unused']);
    expect(await names({ objectTypeIds: [] })).toEqual([]);
    // A relationship narrows its type and the subtypes beneath it, from either end, and leaves other types alone.
    const runsOn = (objectTypeId: string) => ({ objectTypeId, relationshipTypeIds: [s.runsOn] });
    expect(await names({ objectTypeIds: [s.application, s.saas, s.technology], typeRelationships: [runsOn(s.application)] })).toEqual(['Alpha', 'Gamma', 'Linux', 'Unused']);
    expect(await names({ objectTypeIds: [s.application, s.saas, s.technology], typeRelationships: [runsOn(s.application), runsOn(s.technology)] })).toEqual(['Alpha', 'Gamma', 'Linux']);
  });

  it('refuses a bad comparison or sort, and is not open to injection through keys', async () => {
    const s = await setup('q2-');
    await s.object(s.application, 'A', { attributes: { cost: 1 } });
    expect((await s.viewer.post(`${s.W}/objects/query`, { attributes: [{ key: 'cost', op: 'gt', value: 'abc' }] })).status).toBe(422);
    expect((await s.viewer.post(`${s.W}/objects/query`, { sort: 'attr:nope' })).status).toBe(422);
    expect((await s.viewer.post(`${s.W}/objects/query`, { sort: "name; DROP TABLE app.objects" })).status).toBe(422);
    const evil = await s.query({ attributes: [{ key: "x') OR 1=1 --", op: 'set' }] });
    expect(evil.total).toBe(0);
    expect((await s.query({})).total).toBe(1);
  });

  it('saves filters as named views, which only their author or an Administrator can delete', async () => {
    const s = await setup('v-');
    const v = ok(await s.viewer.post(`${s.W}/views`, { kind: 'objects', name: 'Live apps', filter: { statusIds: [s.live.id] } }), 201);
    expect(ok(await s.architect.get(`${s.W}/views?kind=objects`)).map((x: any) => x.name)).toEqual(['Live apps']);
    expect((await s.viewer.post(`${s.W}/views`, { kind: 'objects', name: 'LIVE APPS', filter: {} })).status).toBe(409);
    expect((await s.architect.del(`${s.W}/views/${v.id}`)).status).toBe(403);
    expect((await s.admin.del(`${s.W}/views/${v.id}`)).status).toBe(204);
  });

  it('4.3: lists relationships with their ends, filters them and batch edits them', async () => {
    const s = await setup('rq-');
    const type = ok(await s.admin.post(`${s.M}/relationship-types/${s.runsOn}/attributes`, { name: 'Protocol', type: 'text' }), 201);
    const a = await s.object(s.saas, 'A', { statusId: s.live.id });
    const b = await s.object(s.application, 'B', { statusId: s.retired.id });
    const t1 = await s.object(s.technology, 'T1');
    const c = await s.object(s.capability, 'Cap');
    const r1 = await s.relate(s.runsOn, a.id, t1.id);
    const r2 = await s.relate(s.runsOn, b.id, t1.id);
    await s.relate(s.realises, a.id, c.id);
    const q = async (f: object) => ok(await s.viewer.post(`${s.W}/relationships/query`, f));
    expect((await q({})).total).toBe(3);
    expect((await q({ relationshipTypeId: s.runsOn })).total).toBe(2);
    expect((await q({ sourceTypeId: s.saas })).total).toBe(2);
    expect((await q({ targetTypeId: s.capability })).items[0]).toMatchObject({ sourceName: 'A', targetName: 'Cap' });
    expect((await q({ sourceStatusIds: [s.retired.id] })).total).toBe(1);
    ok(await s.architect.post(`${s.W}/relationships/bulk`, { ids: [r1, r2], attributes: { [type.key]: 'HTTPS' } }));
    expect((await q({ attributes: [{ key: type.key, op: 'eq', value: 'HTTPS' }] })).total).toBe(2);
    expect((await s.architect.post(`${s.W}/relationships/bulk`, { ids: [r1], attributes: { nope: 1 } })).status).toBe(422);
  });

  it('4.3: filters by ticked object types at either end or both, and by chosen relationship types', async () => {
    const s = await setup('rt-');
    const saas = await s.object(s.saas, 'SaaS', { statusId: s.live.id });
    const plain = await s.object(s.application, 'Plain', { statusId: s.retired.id });
    const tech = await s.object(s.technology, 'Tech');
    const cap = await s.object(s.capability, 'Cap');
    await s.relate(s.runsOn, saas.id, tech.id);
    await s.relate(s.runsOn, plain.id, tech.id);
    await s.relate(s.realises, plain.id, cap.id);
    const q = async (f: object) => ok(await s.viewer.post(`${s.W}/relationships/query`, f));
    const names = async (f: object) => (await q(f)).items.map((r: any) => `${r.sourceName} ${r.targetName}`).sort();

    // A ticked type at either end is enough, and a parent ticked without its subtype means exactly it.
    expect((await q({ objectTypeIds: [s.technology] })).total).toBe(2);
    expect(await names({ objectTypeIds: [s.application] })).toEqual(['Plain Cap', 'Plain Tech']);
    expect(await names({ objectTypeIds: [s.saas] })).toEqual(['SaaS Tech']);
    // Both ends must be ticked when asked for, so a pair of types means the relationships between them.
    expect(await names({ objectTypeIds: [s.application, s.saas, s.technology], endMatch: 'both' })).toEqual(['Plain Tech', 'SaaS Tech']);
    expect((await q({ objectTypeIds: [s.technology], endMatch: 'both' })).total).toBe(0);
    expect((await q({ objectTypeIds: [] })).total).toBe(0);

    expect(await names({ relationshipTypeIds: [s.realises] })).toEqual(['Plain Cap']);
    expect((await q({ relationshipTypeIds: [] })).total).toBe(0);
    expect(await names({ objectTypeIds: [s.application], relationshipTypeIds: [s.runsOn] })).toEqual(['Plain Tech']);
    // A status belongs to one type, so it finds the end of that type, whichever end that is.
    expect(await names({ endStatusIds: [s.retired.id] })).toEqual(['Plain Cap', 'Plain Tech']);
  });
});

describe('analysis (4.4, 4.5, 4.6, 4.8)', () => {
  it('4.4: walks hops in a direction, along chosen types, grouped by type', async () => {
    const s = await setup('i-');
    const cap = await s.object(s.capability, 'Cap');
    const app = await s.object(s.application, 'App');
    const tech = await s.object(s.technology, 'Tech');
    const other = await s.object(s.application, 'Other');
    await s.relate(s.realises, app.id, cap.id);
    await s.relate(s.runsOn, app.id, tech.id);
    await s.relate(s.runsOn, other.id, tech.id);
    const reach = async (body: object) => ok(await s.viewer.post(`${s.W}/objects/${cap.id}/reach`, body));
    expect((await reach({ hops: 1, direction: 'outgoing' })).total).toBe(0);
    const one = await reach({ hops: 1, direction: 'incoming' });
    expect(one.groups).toEqual([expect.objectContaining({ objectTypeId: s.application, count: 1 })]);
    const all = await reach({ hops: 3, direction: 'both' });
    expect(all.total).toBe(3);
    expect(all.groups.find((g: any) => g.objectTypeId === s.application).items.map((x: any) => [x.name, x.hops])).toEqual([['App', 1], ['Other', 3]]);
    expect((await reach({ hops: 3, relationshipTypeIds: [s.realises] })).total).toBe(1);
    expect((await s.viewer.post(`${s.W}/objects/${cap.id}/reach`, { hops: 99 })).status).toBe(400);
  });

  it('4.5: groups dependencies by type and direction, with counts', async () => {
    const s = await setup('dep-');
    const app = await s.object(s.application, 'App');
    const t1 = await s.object(s.technology, 'T1');
    const t2 = await s.object(s.technology, 'T2');
    const c = await s.object(s.capability, 'C');
    await s.relate(s.runsOn, app.id, t1.id);
    await s.relate(s.runsOn, app.id, t2.id);
    await s.relate(s.realises, app.id, c.id);
    const fromTech = ok(await s.viewer.get(`${s.W}/objects/${t1.id}/dependencies`));
    expect(fromTech).toEqual([expect.objectContaining({ relationshipTypeId: s.runsOn, direction: 'incoming', count: 1 })]);
    const groups = ok(await s.viewer.get(`${s.W}/objects/${app.id}/dependencies`));
    expect(groups.find((g: any) => g.relationshipTypeId === s.runsOn)).toMatchObject({ direction: 'outgoing', count: 2 });
    expect(groups.find((g: any) => g.relationshipTypeId === s.runsOn).items.map((i: any) => i.object.name)).toEqual(['T1', 'T2']);
  });

  it('4.6: returns neighbours for the explorer, and reports the true total past the cap', async () => {
    const s = await setup('n-');
    const hub = await s.object(s.technology, 'Hub');
    for (const n of ['A', 'B']) await s.relate(s.runsOn, (await s.object(s.application, n)).id, hub.id);
    const near = ok(await s.viewer.get(`${s.W}/objects/${hub.id}/neighbours`));
    expect(near.total).toBe(2);
    expect(near.objects.map((o: any) => o.name).sort()).toEqual(['A', 'B']);
  });

  it('4.8: searches objects by name and attribute, relationships, diagrams and the metamodel', async () => {
    const s = await setup('sr-');
    const app = await s.object(s.saas, 'Zebra Ledger', { attributes: { vendor: 'Quokka Systems' } });
    const tech = await s.object(s.technology, 'Linux');
    await s.relate(s.runsOn, app.id, tech.id);
    ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Zebra map', diagramTypeId: s.landscape }), 201);
    const find = async (q: string) => ok(await s.viewer.get(`${s.W}/search?q=${encodeURIComponent(q)}`));
    const r = await find('zeb');
    expect(r.objects.map((o: any) => o.name)).toEqual(['Zebra Ledger']);
    expect(r.objects[0].typeName).toBe('SaaS');
    expect(r.relationships[0].name).toBe('Zebra Ledger runs on Linux');
    expect(r.diagrams.map((d: any) => d.name)).toEqual(['Zebra map']);
    expect((await find('quokka')).objects.map((o: any) => o.name)).toEqual(['Zebra Ledger']);
    expect((await find('realis')).metamodel[0]).toMatchObject({ kind: 'Relationship type', name: 'Application realises Capability' });
    expect((await find('criticality')).metamodel[0].kind).toBe('Attribute');
    expect((await find("'&|!():*")).objects).toEqual([]);
    expect((await s.viewer.get(`${s.W}/search?q=`)).status).toBe(400);
  });

  it('keeps searches and catalogues inside the tenant', async () => {
    const mine = await setup('t1-');
    const theirs = await setup('t2-');
    await theirs.object(theirs.application, 'Secret Thing');
    expect(ok(await mine.viewer.get(`${mine.W}/search?q=secret`)).objects).toEqual([]);
    expect((await mine.viewer.post(`${theirs.W}/objects/query`, {})).status).toBe(404);
    expect((await theirs.viewer.get(`${mine.W}/overview`)).status).toBe(404);
  });
});

describe('domains and overview (8.3, 8.4, 8.7, 3.17)', () => {
  it('8.4: previews the effect of a move, then moves', async () => {
    const s = await setup('dm-');
    const retail = ok(await s.architect.post(`${s.W}/domains`, { name: 'Retail' }), 201);
    const trade = ok(await s.architect.post(`${s.W}/domains`, { name: 'Trade' }), 201);
    const app = await s.object(s.application, 'App', { domainId: retail.id });
    const tech = await s.object(s.technology, 'Tech', { domainId: retail.id });
    await s.relate(s.runsOn, app.id, tech.id);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Map', diagramTypeId: s.landscape, domainId: retail.id }), 201);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: app.id, x: 0, y: 0 }] }));
    const impact = ok(await s.viewer.get(`${s.W}/objects/${app.id}/domain-impact?domainId=${trade.id}`));
    expect(impact.relationships).toEqual([expect.objectContaining({ label: 'App runs on Tech', crossesDomains: true, otherDomain: 'Retail' })]);
    expect(impact.diagrams).toEqual([{ id: d.id, name: 'Map', domain: 'Retail' }]);
    const moved = ok(await s.architect.patch(`${s.W}/objects/${app.id}`, { version: app.version, domainId: trade.id }));
    expect(moved.domainId).toBe(trade.id);
    expect(ok(await s.viewer.get(`${s.W}/objects/${app.id}/history`))[0].after.domainId).toBe(trade.id);
  });

  it('3.17: moves a diagram between domains and filters the list by domain', async () => {
    const s = await setup('dm2-');
    const retail = ok(await s.architect.post(`${s.W}/domains`, { name: 'Retail' }), 201);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Map', diagramTypeId: s.landscape }), 201);
    expect(ok(await s.viewer.get(`${s.W}/diagrams?domainId=${retail.id}`))).toEqual([]);
    ok(await s.architect.patch(`${s.W}/diagrams/${d.id}`, { domainId: retail.id }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams?domainId=${retail.id}`)).map((x: any) => x.name)).toEqual(['Map']);
    expect((await s.architect.del(`${s.W}/domains/${retail.id}`)).status).toBe(409);
    ok(await s.architect.patch(`${s.W}/diagrams/${d.id}`, { domainId: null }));
    expect((await s.architect.del(`${s.W}/domains/${retail.id}`)).status).toBe(204);
    expect((await s.viewer.post(`${s.W}/domains`, { name: 'No' })).status).toBe(403);
  });

  it('8.7: shows pinned, recent, most viewed and edited, and health, filtered by domain', async () => {
    const s = await setup('o-');
    const retail = ok(await s.architect.post(`${s.W}/domains`, { name: 'Retail' }), 201);
    const app = await s.object(s.application, 'App', { domainId: retail.id });
    await s.object(s.technology, 'Lonely');
    ok(await s.architect.patch(`${s.W}/objects/${app.id}`, { version: app.version, name: 'App 2' }));
    const a = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'In', diagramTypeId: s.landscape, domainId: retail.id }), 201);
    const b = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Out', diagramTypeId: s.landscape }), 201);
    ok(await s.architect.patch(`${s.W}/diagrams/${a.id}`, { pinned: true }));
    ok(await s.viewer.post(`${s.W}/diagrams/${b.id}/view`), 204);
    const all = ok(await s.viewer.get(`${s.W}/overview`));
    expect(all.counts).toEqual({ objects: 2, relationships: 0, diagrams: 2 });
    expect(all.pinned.map((d: any) => d.name)).toEqual(['In']);
    expect(all.mostViewed.map((d: any) => d.name)).toEqual(['Out']);
    expect(all.mostEditedObjects.map((o: any) => o.name)).toEqual(['App 2']);
    expect(all.health.unconnected).toBe(2);
    const scoped = ok(await s.viewer.get(`${s.W}/overview?domainId=${retail.id}`));
    expect(scoped.counts.objects).toBe(1);
    expect(scoped.recent.map((d: any) => d.name)).toEqual(['In']);
  });
});

describe('import (12.1, 12.2, 12.3)', () => {
  const csv = (rows: string[]) => `Name,Crit,Cost,State,Area\n${rows.join('\n')}\n`;
  const columns = { Name: 'name', Crit: 'attr:criticality', Cost: 'attr:cost', State: 'status', Area: 'domain' };

  it('12.2: a dry run reports the outcome and changes nothing, then the real run matches it', async () => {
    const s = await setup('im-');
    const file = csv(['CRM,High,10,Live,Retail', 'ERP,Bad,5,Live,', 'HR,,x,Live,', 'Web,Low,1,Gone,']);
    const options = { target: 'objects', objectTypeId: s.application, columns, matchKey: 'name' };
    const dry = await s.importing('csv', file, options, true);
    expect(dry.status).toBe('done');
    expect(dry.report.objects).toEqual({ created: 1, updated: 0, unchanged: 0, rejected: 3 });
    expect(dry.report.domainsCreated).toEqual(['Retail']);
    expect(dry.report.rejections.map((r: any) => r.row)).toEqual(['Line 3', 'Line 4', 'Line 5']);
    expect(dry.report.rejections[0].reason).toContain('Criticality');
    expect(dry.report.rejections[2].reason).toContain('Gone');
    // 18.7: a dry run creates nothing and emits nothing.
    expect((await s.query({})).total).toBe(0);
    expect(ok(await s.architect.get(`${s.W}/domains`))).toEqual([]);
    expect(ok(await s.admin.get(`/api/orgs/${s.org}/events?type=object.created`))).toEqual([]);

    const real = await s.runJob(dry.id, options, false);
    expect(real.report.objects).toEqual(dry.report.objects);
    const [crm] = (await s.query({})).items;
    expect(crm).toMatchObject({ name: 'CRM', statusId: s.live.id, attributes: { criticality: 'High', cost: 10 } });
    expect(crm.domainId).toBeTruthy();
    // 18.5, 18.6: one event per item, with the import route and a shared correlation ID.
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=object.created`));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ route: 'import', correlationId: real.report.correlationId, item: { id: crm.id } });
    expect(ok(await s.viewer.get(`${s.W}/objects/${crm.id}/history`))[0]).toMatchObject({ action: 'created', route: 'import' });
    // The committed file is not kept, and cannot be run twice by accident.
    expect(real.hasFile).toBe(false);
    expect((await s.admin.post(`${s.W}/imports/${dry.id}/run`, { dryRun: false, options })).status).toBe(409);
  });

  it('12.3: updates matches, creates the rest, and leaves unchanged rows alone', async () => {
    const s = await setup('im2-');
    const existing = await s.object(s.application, 'CRM', { attributes: { cost: 1, code: 'A1' } });
    const same = await s.object(s.application, 'Same', { attributes: { cost: 7 } });
    const file = csv(['crm,High,2,,', 'Same,,7,,', 'New,Low,3,,']);
    const r = await s.importing('csv', file, { target: 'objects', objectTypeId: s.application, columns: { Name: 'name', Cost: 'attr:cost', Crit: 'attr:criticality' }, matchKey: 'name' }, false);
    expect(r.report.objects).toEqual({ created: 1, updated: 1, unchanged: 1, rejected: 0 });
    const after = ok(await s.viewer.get(`${s.W}/objects/${existing.id}`));
    expect(after).toMatchObject({ name: 'crm', version: 2, attributes: { cost: 2, code: 'A1', criticality: 'High' } });
    expect(ok(await s.viewer.get(`${s.W}/objects/${same.id}`)).version).toBe(1);
    expect(ok(await s.admin.get(`/api/orgs/${s.org}/events?type=object.created`)).filter((e: any) => e.route === 'import')).toHaveLength(1);
  });

  it('matches on an attribute, and refuses an ambiguous match', async () => {
    const s = await setup('im3-');
    const a = await s.object(s.application, 'Old name', { attributes: { code: 'X9' } });
    const r = await s.importing('csv', 'Code,Name\nx9,Renamed\nZ1,Fresh\n', { target: 'objects', objectTypeId: s.application, columns: { Code: 'attr:code', Name: 'name' }, matchKey: 'attr:code' }, false);
    expect(r.report.objects).toMatchObject({ created: 1, updated: 1 });
    expect(ok(await s.viewer.get(`${s.W}/objects/${a.id}`)).name).toBe('Renamed');
    await s.object(s.application, 'Twin');
    await s.object(s.application, 'Twin');
    const twin = await s.importing('csv', 'Name\nTwin\n', { target: 'objects', objectTypeId: s.application, columns: { Name: 'name' }, matchKey: 'name' }, true);
    expect(twin.report.rejections[0].reason).toContain('matches 2');
  });

  it('holds the same rules as the UI: unique values, required fields and containment', async () => {
    const s = await setup('im4-');
    await s.object(s.application, 'Held', { attributes: { code: 'TAKEN' } });
    await s.attr(s.technology, { name: 'Owner', type: 'text', required: true });
    const apps = await s.importing('csv', 'Name,Code\nA,TAKEN\nB,DUP\nC,dup\n', { target: 'objects', objectTypeId: s.application, columns: { Name: 'name', Code: 'attr:code' }, matchKey: null }, false);
    expect(apps.report.objects).toMatchObject({ created: 1, rejected: 2 });
    expect(apps.report.rejections.every((x: any) => x.reason.includes('unique'))).toBe(true);
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.application, name: 'After', attributes: { code: 'DUP' } })).status).toBe(409);
    const techs = await s.importing('csv', 'Name,Owner\nNoOwner,\nOk,Me\n', { target: 'objects', objectTypeId: s.technology, columns: { Name: 'name', Owner: 'attr:owner' }, matchKey: null }, true);
    expect(techs.report.rejections[0].reason).toContain('Owner is required');
    const nested = await s.importing('csv', 'Name,In\nKid,Dad\nDad,\nOrphan,Nobody\n', { target: 'objects', objectTypeId: s.capability, columns: { Name: 'name', In: 'parent' }, matchKey: null }, false);
    expect(nested.report.objects).toMatchObject({ created: 2, rejected: 1 });
    const { items } = await s.query({ objectTypeId: s.capability, parentId: 'root' });
    expect(items.map((o: any) => [o.name, o.childCount])).toEqual([['Dad', 1]]);
  });

  it('12.1: imports relationships from CSV, with cardinality and invalid pairs reported', async () => {
    const s = await setup('im5-');
    const one = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'hosted at', inverseName: 'hosts', sourceTypeId: s.application, targetTypeId: s.site, cardinality: 'many_to_one' }), 201).id;
    await s.object(s.application, 'App');
    await s.object(s.site, 'Leeds');
    await s.object(s.site, 'York');
    const r = await s.importing('csv', 'From,To\nApp,Leeds\nApp,York\nNobody,Leeds\n', { target: 'relationships', relationshipTypeId: one, sourceColumn: 'From', targetColumn: 'To', endKey: 'name', columns: {} }, false);
    expect(r.report.relationships).toMatchObject({ created: 1, rejected: 2 });
    expect(r.report.rejections.map((x: any) => x.reason).join()).toContain('many to one');
    expect(r.report.rejections.map((x: any) => x.reason).join()).toContain('Nobody');
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=relationship.created`));
    expect(events).toHaveLength(1);
    expect(events[0].route).toBe('import');
  });

  it('12.1: imports a YAML or JSON document, with references in any order', async () => {
    const s = await setup('im6-');
    const yaml = `
objects:
  - { ref: a, type: Application, name: CRM, attributes: { criticality: High }, parent: c, links: [{ label: Repo, url: "https://x.test" }] }
  - { ref: c, type: Capability, name: Selling }
  - { ref: t, type: Technology, name: Linux }
  - { type: Nonsense, name: Skipped, ref: bad }
relationships:
  - { type: runs on, source: a, target: t }
  - { type: realises, source: a, target: Selling }
  - { type: runs on, source: bad, target: t }
  - { type: invented, source: a, target: t }
`;
    const r = await s.importing('yaml', yaml, { target: 'document', matchKey: null }, false);
    expect(r.report.objects).toMatchObject({ created: 3, rejected: 1 });
    expect(r.report.relationships).toMatchObject({ created: 2, rejected: 2 });
    const crm = (await s.query({ q: 'CRM' })).items[0];
    expect(crm.links).toEqual([{ label: 'Repo', url: 'https://x.test' }]);
    expect(ok(await s.viewer.get(`${s.W}/objects/${crm.id}/ancestors`)).map((x: any) => x.name)).toEqual(['Selling']);
  });

  it('refuses malformed files, wrong options and people who may not import', async () => {
    const s = await setup('im7-');
    const send = (who: string, payload: string, format = 'json') => t.app.inject({ method: 'POST', url: `${s.W}/imports?format=${format}`, headers: { authorization: `Bearer ${who}`, 'content-type': 'text/plain' }, payload });
    expect((await send('im7-admin', '{not json')).statusCode).toBe(422);
    expect((await send('im7-admin', '{"objects":[{"type":"x"}]}')).statusCode).toBe(422);
    expect((await send('im7-architect', '{"objects":[]}')).statusCode).toBe(403);
    const up = JSON.parse((await send('im7-admin', '{"objects":[]}')).body);
    expect((await s.admin.post(`${s.W}/imports/${up.id}/run`, { dryRun: true, options: { target: 'objects', objectTypeId: s.application, columns: {} } })).status).toBe(422);
    expect((await s.architect.get(`${s.W}/imports`)).status).toBe(403);
    const missing = await s.importing('csv', 'A\nx\n', { target: 'objects', objectTypeId: s.application, columns: { A: 'attr:cost' } }, true);
    expect(missing.status).toBe('failed');
    expect(missing.error).toContain('name');
  });
});

describe('export (12.4, 12.6)', () => {
  it('3.37, 12.1, 12.4: a relationship\'s label is exported and imported, kept when a file leaves it out, and cleared by null', async () => {
    const s = await setup('xl-');
    const app = await s.object(s.application, 'App');
    const tech = await s.object(s.technology, 'Linux');
    const cap = await s.object(s.capability, 'Sell');
    const rel = await s.relate(s.runsOn, app.id, tech.id);
    await s.relate(s.realises, app.id, cap.id);
    ok(await s.architect.patch(`${s.W}/relationships/${rel}`, { version: 1, label: 'hosted on' }));
    const label = async (W: string, objectId: string, typeId: string) => ok(await s.viewer.get(`${W}/relationships?objectId=${objectId}&relationshipTypeId=${typeId}`))[0]?.label;

    // The workspace file and the CSV both carry it, and empty means the type's name.
    const res = await t.app.inject({ method: 'GET', url: `${s.W}/export`, headers: { authorization: 'Bearer xl-viewer' } });
    const file = JSON.parse(res.body);
    expect(file.relationships.find((r: any) => r.type === 'runs on').label).toBe('hosted on');
    expect(file.relationships.find((r: any) => r.type === 'realises').label).toBeNull();
    const csv = await t.app.inject({ method: 'GET', url: `${s.W}/relationships/export.csv?relationshipTypeId=${s.runsOn}`, headers: { authorization: 'Bearer xl-viewer' } });
    expect(csv.body.split('\r\n')[1]).toContain(',hosted on');

    // The file imports into another workspace with its labels.
    const other = ok(await s.admin.post(`/api/orgs/${s.org}/workspaces`, { name: 'Copy' }), 201);
    const W2 = `/api/orgs/${s.org}/workspaces/${other.id}`;
    const up = await t.app.inject({ method: 'POST', url: `${W2}/imports?format=json`, headers: { authorization: 'Bearer xl-admin', 'content-type': 'text/plain' }, payload: res.body });
    ok(await s.admin.post(`${W2}/imports/${JSON.parse(up.body).id}/run`, { dryRun: false, options: { target: 'document', matchKey: null } }));
    await runNextImport(t.workerPool, t.pool);
    const copiedApp = ok(await s.viewer.post(`${W2}/objects/query`, { q: 'App' })).items[0];
    expect(await label(W2, copiedApp.id, s.runsOn)).toBe('hosted on');
    expect(await label(W2, copiedApp.id, s.realises)).toBeNull();

    // A file without labels leaves them; a label changes, null clears, and one too long is rejected alone.
    const doc = (rels: object[]) => JSON.stringify({ objects: [{ ref: 'a', type: 'Application', name: 'App' }, { ref: 't', type: 'Technology', name: 'Linux' }, { ref: 'c', type: 'Capability', name: 'Sell' }], relationships: rels });
    const kept = await s.importing('json', doc([{ type: 'runs on', source: 'a', target: 't' }]), { target: 'document', matchKey: 'name' }, false);
    expect(kept.report.relationships).toMatchObject({ unchanged: 1, updated: 0 });
    expect(await label(s.W, app.id, s.runsOn)).toBe('hosted on');
    const changed = await s.importing('json', doc([
      { type: 'runs on', source: 'a', target: 't', label: null },
      { type: 'realises', source: 'a', target: 'c', label: 'x'.repeat(51) },
    ]), { target: 'document', matchKey: 'name' }, false);
    expect(changed.report.relationships).toMatchObject({ updated: 1, rejected: 1 });
    expect(changed.report.rejections[0].reason).toContain('50 characters');
    expect(await label(s.W, app.id, s.runsOn)).toBeNull();
    expect(await label(s.W, app.id, s.realises)).toBeNull();

    // A CSV column can hold it too, and the history records the change.
    const fromCsv = await s.importing('csv', 'From,To,Label\nApp,Sell,delivers\n', { target: 'relationships', relationshipTypeId: s.realises, sourceColumn: 'From', targetColumn: 'To', endKey: 'name', columns: { Label: 'label' } }, false);
    expect(fromCsv.report.relationships).toMatchObject({ updated: 1 });
    const realised = ok(await s.viewer.get(`${s.W}/relationships?objectId=${app.id}&relationshipTypeId=${s.realises}`))[0];
    expect(realised.label).toBe('delivers');
    const history = ok(await s.viewer.get(`${s.W}/relationships/${realised.id}/history`));
    expect(history[0]).toMatchObject({ route: 'import', before: { label: null }, after: { label: 'delivers' } });
  });

  it('12.4: exports a whole workspace, and that file imports into another workspace', async () => {
    const s = await setup('x-');
    const domain = ok(await s.architect.post(`${s.W}/domains`, { name: 'Retail' }), 201);
    const cap = await s.object(s.capability, 'Top');
    const child = await s.object(s.capability, 'Below', { parentId: cap.id, domainId: domain.id });
    const app = await s.object(s.application, 'App', { attributes: { criticality: 'High' }, links: [{ label: 'R', url: 'https://x.test' }] });
    await s.relate(s.realises, app.id, child.id);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Map', diagramTypeId: s.landscape }), 201);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: app.id, x: 5, y: 6 }] }));

    const res = await t.app.inject({ method: 'GET', url: `${s.W}/export`, headers: { authorization: 'Bearer x-viewer' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('workspace.json');
    const file = JSON.parse(res.body);
    expect(file.metamodel.objectTypes.map((x: any) => x.name)).toContain('Application');
    expect(file.objects).toHaveLength(3);
    expect(file.relationships.find((r: any) => r.type === 'realises')).toMatchObject({ source: app.id, target: child.id });
    expect(file.diagrams[0].elements[0]).toMatchObject({ object: app.id, x: 5, y: 6 });

    const other = ok(await s.admin.post(`/api/orgs/${s.org}/workspaces`, { name: 'Copy' }), 201);
    const W2 = `/api/orgs/${s.org}/workspaces/${other.id}`;
    const up = await t.app.inject({ method: 'POST', url: `${W2}/imports?format=json`, headers: { authorization: 'Bearer x-admin', 'content-type': 'text/plain' }, payload: res.body });
    const job = JSON.parse(up.body);
    ok(await s.admin.post(`${W2}/imports/${job.id}/run`, { dryRun: false, options: { target: 'document', matchKey: null } }));
    await runNextImport(t.workerPool, t.pool);
    const report = ok(await s.admin.get(`${W2}/imports/${job.id}`)).report;
    expect(report.objects).toMatchObject({ created: 3, rejected: 0 });
    expect(report.relationships).toMatchObject({ created: 2, rejected: 0 });
    const copied = ok(await s.viewer.post(`${W2}/objects/query`, { q: 'Below' })).items[0];
    expect(copied.parentId).toBeTruthy();
    expect(copied.id).not.toBe(child.id);
    expect(ok(await s.viewer.post(`${W2}/objects/query`, { q: 'App' })).items[0].links).toEqual([{ label: 'R', url: 'https://x.test' }]);
  });

  it('re-importing your own export by id changes nothing', async () => {
    const s = await setup('x2-');
    const a = await s.object(s.application, 'App', { attributes: { cost: 3 } });
    const b = await s.object(s.technology, 'Tech');
    await s.relate(s.runsOn, a.id, b.id);
    const file = (await t.app.inject({ method: 'GET', url: `${s.W}/export`, headers: { authorization: 'Bearer x2-viewer' } })).body;
    const r = await s.importing('json', file, { target: 'document', matchKey: 'id' }, false);
    expect(r.report.objects).toEqual({ created: 0, updated: 0, unchanged: 2, rejected: 0 });
    expect(r.report.relationships).toEqual({ created: 0, updated: 0, unchanged: 1, rejected: 0 });
  });

  it('12.4: exports one diagram with the metamodel', async () => {
    const s = await setup('x3-');
    const a = await s.object(s.application, 'App');
    await s.object(s.application, 'Not on it');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Map', diagramTypeId: s.landscape }), 201);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: a.id, x: 0, y: 0 }] }));
    const file = ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/export`));
    expect(file.objects.map((o: any) => o.name)).toEqual(['App']);
    expect(file.metamodel.diagramTypes.length).toBeGreaterThan(0);
  });

  it('12.6: exports a type or relationships to CSV, safe to open and able to import back', async () => {
    const s = await setup('x4-');
    const dangerous = '=HYPERLINK("http://evil")';
    await s.object(s.saas, dangerous, { attributes: { criticality: 'High', vendor: 'V, Ltd', cost: 12 }, links: [{ label: 'R', url: 'https://x.test' }] });
    const res = await t.app.inject({ method: 'GET', url: `${s.W}/objects/export.csv?objectTypeId=${s.application}`, headers: { authorization: 'Bearer x4-viewer' } });
    expect(res.headers['content-type']).toContain('text/csv');
    const [head, row] = res.body.trim().split('\r\n');
    expect(head).toBe('id,name,type,status,domain,parent,Criticality,Cost,Code,Vendor,links');
    expect(row).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(row).toContain('"V, Ltd"');
    expect(row).toContain('R|https://x.test');

    const tech = await s.object(s.technology, 'T');
    await s.relate(s.runsOn, (await s.query({})).items[0].id, tech.id);
    const rels = await t.app.inject({ method: 'GET', url: `${s.W}/relationships/export.csv?relationshipTypeId=${s.runsOn}`, headers: { authorization: 'Bearer x4-viewer' } });
    expect(rels.body.split('\r\n')[0]).toBe('id,type,source id,source,target id,target,label');
    expect(rels.body).toContain('runs on');
    expect((await t.app.inject({ method: 'GET', url: `${s.W}/export`, headers: { authorization: 'Bearer x4-billing' } })).statusCode).toBe(403);
  });
});

describe('diagrams: show related, drill-down and other views', () => {
  it('3.7: finds directly connected objects the diagram allows, and the relationships among them', async () => {
    const s = await setup('rel-');
    const hidden = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'hidden', inverseName: 'hidden by', sourceTypeId: s.application, targetTypeId: s.site }), 201).id;
    const app = await s.object(s.application, 'App');
    const cap = await s.object(s.capability, 'Cap');
    const tech = await s.object(s.technology, 'Tech');
    const secret = await s.object(s.site, 'Secret');
    const further = await s.object(s.application, 'Further');
    const realises = await s.relate(s.realises, app.id, cap.id);
    const runsOn = await s.relate(s.runsOn, app.id, tech.id);
    await s.relate(hidden, app.id, secret.id);
    await s.relate(s.runsOn, further.id, tech.id);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201);
    const related = async (id: string) => ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/related?objectId=${id}`));

    const fromApp = await related(app.id);
    expect(fromApp.objects.map((o: any) => o.name)).toEqual(['Cap', 'Tech']);
    expect(fromApp.relationships.map((r: any) => r.id).sort()).toEqual([realises, runsOn].sort());
    expect(fromApp.truncated).toBe(false);

    // A relationship between two related objects comes along, though neither end is the one asked about.
    const peers = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'peers with', inverseName: 'peer of', sourceTypeId: s.application, targetTypeId: s.application }), 201).id;
    const between = await s.relate(peers, app.id, further.id);
    const fromTech = await related(tech.id);
    expect(fromTech.objects.map((o: any) => o.name)).toEqual(['App', 'Further']);
    expect(fromTech.relationships.map((r: any) => r.id)).toContain(between);

    // An object's own card is not offered back to it.
    expect(fromTech.objects.map((o: any) => o.id)).not.toContain(tech.id);
  });

  it('3.9: reports what each card can drill into, which is one diagram at most (3.33)', async () => {
    const s = await setup('dr-');
    const parent = await s.object(s.capability, 'Parent');
    await s.object(s.capability, 'Kid', { parentId: parent.id });
    const app = await s.object(s.application, 'App');
    const plain = await s.object(s.technology, 'Plain');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Top', diagramTypeId: s.landscape }), 201);
    const one = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'One', diagramTypeId: s.landscape, subjectObjectId: app.id }), 201);
    const second = await s.architect.post(`${s.W}/diagrams`, { name: 'Two', diagramTypeId: s.landscape, subjectObjectId: app.id });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ error: 'subject_taken', diagramId: one.id });
    expect(second.body.message).toBe('App is already the subject of One, and an object can be the subject of one diagram');
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [parent, app, plain].map((o, i) => ({ op: 'place_object', objectId: o.id, x: i * 300, y: 0 })) }));
    const drill = async () => ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).drill;
    const first = await drill();
    expect(first.find((x: any) => x.objectId === parent.id)).toMatchObject({ children: 1, diagramId: null });
    expect(first.find((x: any) => x.objectId === app.id)).toMatchObject({ diagramId: one.id });
    expect(first.find((x: any) => x.objectId === plain.id)).toBeUndefined();
    ok(await s.architect.del(`${s.W}/diagrams/${one.id}`), 204);
    expect((await drill()).find((x: any) => x.objectId === app.id)).toBeUndefined();
  });

  it('3.13: boundaries save with undo, and a relationship rule follows the model', async () => {
    const s = await setup('la-');
    const app = await s.object(s.application, 'App');
    const tech = await s.object(s.technology, 'Linux');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201);
    const lane = { id: 'l1', kind: 'lane', label: 'On Linux', x: 0, y: 0, width: 500, height: 200, rule: { kind: 'relationship', relationshipTypeId: s.runsOn, objectId: tech.id } };
    const r = ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { boundaries: [lane] } }] }));
    expect(r.inverse[0].settings.boundaries).toEqual([]);
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).boundaryMembers).toEqual({ l1: [] });
    await s.relate(s.runsOn, app.id, tech.id);
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).boundaryMembers).toEqual({ l1: [app.id] });
    expect((await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { boundaries: [{ ...lane, width: 1 }] } }] })).status).toBe(400);
  });

  it('3.39: a drawn boundary keeps its colour, label corner and cards on this diagram, and loses a card taken off it', async () => {
    const s = await setup('db-');
    const app = await s.object(s.application, 'App');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201);
    const drawn = { id: 'b1', kind: 'boundary', label: 'Team', x: 0, y: 0, width: 500, height: 300, rule: null, colour: '#aa3300', labelAt: 'top-right', members: [app.id] };
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: app.id, x: 40, y: 40 }, { op: 'update_settings', settings: { boundaries: [drawn] } }] }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).diagram.settings.boundaries).toEqual([drawn]);
    const removed = ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'remove_object', objectId: app.id }] }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).diagram.settings.boundaries[0].members).toEqual([]);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: removed.inverse }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).diagram.settings.boundaries[0].members).toEqual([app.id]);
    for (const bad of [{ colour: 'red' }, { labelAt: 'middle' }, { members: ['not-an-id'] }]) {
      expect((await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { boundaries: [{ ...drawn, ...bad }] } }] })).status).toBe(400);
    }
  });

  it('3.39: a drawn boundary keeps the boundary it is nested in and a description of up to 255 characters', async () => {
    const s = await setup('dbn-');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201);
    const outer = { id: 'outer', kind: 'boundary', label: 'Region', x: 0, y: 0, width: 1000, height: 800, rule: null, description: 'Where it runs' };
    const inner = { id: 'inner', kind: 'boundary', label: 'Zone', x: 100, y: 100, width: 400, height: 300, rule: null, parentId: 'outer', description: 'x'.repeat(255) };
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { boundaries: [outer, inner] } }] }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).diagram.settings.boundaries).toEqual([outer, inner]);
    const tooLong = { ...inner, description: 'x'.repeat(256) };
    expect((await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { boundaries: [outer, tooLong] } }] })).status).toBe(400);
  });

  it('3.40: a line drawn to a boundary is kept on this diagram, goes with its card, and comes back with undo', async () => {
    const s = await setup('dl-');
    const app = await s.object(s.application, 'App');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201);
    const area = { id: 'area', kind: 'boundary', label: 'Area', x: 600, y: 0, width: 500, height: 300, rule: null };
    const line = { id: 'l1', source: app.id, target: 'area', label: 'hosted in' };
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: app.id, x: 0, y: 0 }, { op: 'update_settings', settings: { boundaries: [area], drawnLines: [line] } }] }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).diagram.settings.drawnLines).toEqual([line]);
    const removed = ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'remove_object', objectId: app.id }] }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).diagram.settings.drawnLines).toEqual([]);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: removed.inverse }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}`)).diagram.settings.drawnLines).toEqual([line]);
    expect((await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { drawnLines: [{ ...line, label: 'x'.repeat(51) }] } }] })).status).toBe(400);
  });

  it('3.14: a matrix shows relationships in cells, and its axes must be allowed', async () => {
    const s = await setup('m-');
    const noAxes = await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix });
    expect(noAxes.status).toBe(422);
    const bad = await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { rowTypeId: s.site, columnTypeId: s.capability } });
    expect(bad.status).toBe(422);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { rowTypeId: s.application, columnTypeId: s.capability } }), 201);
    const a = await s.object(s.saas, 'App A');
    const b = await s.object(s.application, 'App B');
    const c = await s.object(s.capability, 'Cap');
    const rel = await s.relate(s.realises, a.id, c.id);
    const m = ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix`));
    expect(m.rows.items.map((x: any) => x.name)).toEqual(['App A', 'App B']);
    expect(m.columns.items.map((x: any) => x.name)).toEqual(['Cap']);
    expect(m.options).toEqual([{ relationshipTypeId: s.realises, label: 'realises', from: 'row' }]);
    expect(m.cells).toEqual([{ relationshipId: rel, relationshipTypeId: s.realises, rowId: a.id, columnId: c.id, from: 'row' }]);
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix?rowQ=App%20B`)).cells).toEqual([]);
    void b;
    const flipped = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'F', diagramTypeId: s.matrix, matrix: { rowTypeId: s.capability, columnTypeId: s.application } }), 201);
    const f = ok(await s.viewer.get(`${s.W}/diagrams/${flipped.id}/matrix`));
    expect(f.options[0]).toMatchObject({ label: 'is realised by', from: 'column' });
    expect(f.cells[0]).toMatchObject({ rowId: c.id, columnId: a.id, from: 'column' });
  });

  it('3.14: a matrix shows relationships defined on a subtype of an axis', async () => {
    const s = await setup('ms-');
    const hosts = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'delivers', inverseName: 'is delivered by', sourceTypeId: s.saas, targetTypeId: s.capability }), 201).id;
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { rowTypeId: s.application, columnTypeId: s.capability } }), 201);
    const a = await s.object(s.saas, 'Cloud');
    const c = await s.object(s.capability, 'Cap');
    const rel = await s.relate(hosts, a.id, c.id);
    const m = ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix`));
    expect(m.options.map((o: any) => o.label)).toEqual(['delivers', 'realises']);
    expect(m.cells).toEqual([{ relationshipId: rel, relationshipTypeId: hosts, rowId: a.id, columnId: c.id, from: 'row' }]);
  });

  it('3.14: with one type on both axes, a relationship keeps its cell whatever the filters hide', async () => {
    const s = await setup('mo-');
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { rowTypeId: s.capability, columnTypeId: s.capability } }), 201);
    const wide = await s.object(s.capability, 'Wide');
    const narrow = await s.object(s.capability, 'Narrow');
    const rel = await s.relate(s.broader, wide.id, narrow.id);
    const cell = { relationshipId: rel, relationshipTypeId: s.broader, rowId: wide.id, columnId: narrow.id, from: 'row' };
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix`)).cells).toEqual([cell]);
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix?rowQ=Wide&columnQ=Narrow`)).cells).toEqual([cell]);
    // Only the mirrored cell is on show, which would read as Narrow being broader than Wide.
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix?rowQ=Narrow&columnQ=Wide`)).cells).toEqual([]);
  });

  it('3.14: the axes, relationships and filters of a matrix can change, within its diagram type', async () => {
    const s = await setup('me-');
    const supports = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'supports', inverseName: 'is supported by', sourceTypeId: s.application, targetTypeId: s.capability }), 201).id;
    const axes = { rowTypeId: s.application, columnTypeId: s.capability };
    const refused = await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { ...axes, relationshipTypeIds: [s.runsOn] } });
    expect(refused.status).toBe(422);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { ...axes, relationshipTypeIds: [supports] } }), 201);
    const a = await s.object(s.application, 'App');
    const c = await s.object(s.capability, 'Cap');
    await s.relate(s.realises, a.id, c.id);
    const read = async () => ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix`));
    const change = (matrix: object) => s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { matrix } }] });
    expect(await read()).toMatchObject({ options: [{ relationshipTypeId: supports }], cells: [] });

    const changed = ok(await change({ ...axes, relationshipTypeIds: [s.realises] }));
    expect((await read()).cells).toHaveLength(1);
    expect(changed.inverse[0].settings.matrix.relationshipTypeIds).toEqual([supports]);

    const swapped = { rowTypeId: s.capability, columnTypeId: s.application, relationshipTypeIds: [], rowQ: 'Ca', columnQ: '', rowTree: null, columnTree: null };
    ok(await change(swapped));
    expect((await read()).cells[0]).toMatchObject({ rowId: c.id, columnId: a.id });
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/info`)).settings.matrix).toEqual({ ...swapped, cellAttributeId: null });

    expect((await change({ ...axes, rowTypeId: s.site })).status).toBe(422);
    expect((await change({ ...axes, relationshipTypeIds: [s.broader] })).status).toBe(422);
    // A chosen relationship that is later deleted is passed over, and does not stop the filters being saved.
    ok(await change({ ...axes, relationshipTypeIds: [supports] }));
    expect((await s.admin.del(`${s.M}/relationship-types/${supports}`)).status).toBe(204);
    expect((await read()).options.map((o: any) => o.label)).toEqual(['realises']);
    ok(await change({ ...axes, relationshipTypeIds: [supports], rowQ: 'App' }));
  });

  it('3.44: a matrix showing one relationship type can show an attribute of it in its cells', async () => {
    const s = await setup('mv-');
    const attr = async (body: object) => ok(await s.admin.post(`${s.M}/relationship-types/${s.realises}/attributes`, body), 201).id as string;
    const level = await attr({ name: 'Level', type: 'single_select', options: ['Low', 'High'] });
    const owner = await attr({ name: 'Owner', type: 'user' });
    const via = await attr({ name: 'Via', type: 'reference', targetObjectTypeId: s.capability });
    const other = ok(await s.admin.post(`${s.M}/relationship-types/${s.runsOn}/attributes`, { name: 'Protocol', type: 'text' }), 201).id as string;
    const supports = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'supports', inverseName: 'is supported by', sourceTypeId: s.application, targetTypeId: s.capability }), 201).id;
    const axes = { rowTypeId: s.application, columnTypeId: s.capability };
    const member = (ok(await s.admin.get(`/api/orgs/${s.org}/members`)) as { id: string; name: string }[])[0]!;
    const a = await s.object(s.application, 'App A');
    const b = await s.object(s.application, 'App B');
    const c = await s.object(s.capability, 'Cap');
    const valued = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.realises, sourceId: a.id, targetId: c.id, attributes: { level: 'High', owner: member.id, via: c.id } }), 201).id;
    const bare = await s.relate(s.realises, b.id, c.id);

    // While the matrix could show two relationship types, it cannot show an attribute of either.
    expect((await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { ...axes, cellAttributeId: level } })).status).toBe(422);
    expect((await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { ...axes, relationshipTypeIds: [s.realises], cellAttributeId: other } })).status).toBe(422);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { ...axes, relationshipTypeIds: [s.realises], cellAttributeId: level } }), 201);
    const read = async () => ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix`));
    const m = await read();
    expect(m.cellAttribute).toEqual({ id: level, key: 'level', name: 'Level', type: 'single_select', options: ['Low', 'High'], unit: null });
    expect(m.cells).toEqual([
      { relationshipId: valued, relationshipTypeId: s.realises, rowId: a.id, columnId: c.id, from: 'row', value: 'High' },
      { relationshipId: bare, relationshipTypeId: s.realises, rowId: b.id, columnId: c.id, from: 'row' },
    ]);

    // A user or reference value comes with the name of whom or what it names.
    const change = (matrix: object) => s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { matrix: { ...axes, relationshipTypeIds: [s.realises], ...matrix } } }] });
    ok(await change({ cellAttributeId: owner }));
    expect((await read()).cells[0]).toMatchObject({ value: member.id, valueName: member.name });
    ok(await change({ cellAttributeId: via }));
    expect((await read()).cells[0]).toMatchObject({ value: c.id, valueName: 'Cap' });

    // Showing another relationship type as well leaves the attribute nowhere to come from.
    expect((await change({ relationshipTypeIds: [s.realises, supports], cellAttributeId: via })).status).toBe(422);
    ok(await change({ cellAttributeId: null }));
    expect((await read()).cellAttribute).toBeNull();
    expect((await read()).cells[0]).not.toHaveProperty('value');

    // An attribute chosen before the metamodel changed shows dots, and does not stop the filters being saved.
    const note = await attr({ name: 'Note', type: 'text' });
    ok(await change({ cellAttributeId: note }));
    expect((await s.admin.del(`${s.M}/attributes/${note}`)).status).toBe(204);
    expect((await read()).cellAttribute).toBeNull();
    ok(await change({ cellAttributeId: note, rowQ: 'App' }));
  });

  it('11.7: a share link to a matrix shows people\'s names only if its maker chose so, on every matrix it reaches', async () => {
    const s = await setup('mp-');
    const owner = ok(await s.admin.post(`${s.M}/relationship-types/${s.realises}/attributes`, { name: 'Owner', type: 'user' }), 201).id as string;
    const level = ok(await s.admin.post(`${s.M}/relationship-types/${s.realises}/attributes`, { name: 'Level', type: 'single_select', options: ['Low', 'High'] }), 201).id as string;
    const member = (ok(await s.admin.get(`/api/orgs/${s.org}/members`)) as { id: string; name: string }[])[0]!;
    const a = await s.object(s.application, 'App');
    const c = await s.object(s.capability, 'Cap');
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.realises, sourceId: a.id, targetId: c.id, attributes: { owner: member.id, level: 'High' } }), 201);
    const matrix = (cellAttributeId: string) => ({ rowTypeId: s.application, columnTypeId: s.capability, relationshipTypeIds: [s.realises], cellAttributeId });
    const people = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'People', diagramTypeId: s.matrix, matrix: matrix(owner) }), 201).id as string;
    const levels = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Levels', diagramTypeId: s.matrix, matrix: matrix(level) }), 201).id as string;
    const link = async (body: object) => ok(await s.architect.post(`${s.W}/diagrams/${people}/share-links`, body), 201);
    const read = async (token: string, id: string) => ok(await s.viewer.get(`/api/share/${token}/w/diagrams/${id}/matrix`));

    const hidden = await link({ limitToDiagram: false });
    expect(hidden.showPeople).toBe(false);
    const seen = await read(hidden.token, people);
    expect(seen.cellAttribute).toBeNull();
    expect(seen.cells[0]).not.toHaveProperty('value');
    expect(seen.cells[0]).not.toHaveProperty('valueName');
    // Other values still show.
    expect((await read(hidden.token, levels)).cells[0]).toMatchObject({ value: 'High' });

    const shown = await link({ limitToDiagram: false, showPeople: true });
    expect((await read(shown.token, people)).cells[0]).toMatchObject({ value: member.id, valueName: member.name });
    expect((await read(shown.token, levels)).cells[0]).toMatchObject({ value: 'High' });
    // Members see names whatever any link says, and the list says which links show them.
    expect((ok(await s.viewer.get(`${s.W}/diagrams/${people}/matrix`))).cells[0]).toMatchObject({ valueName: member.name });
    const listed = ok(await s.architect.get(`${s.W}/diagrams/${people}/share-links`)) as { id: string; showPeople: boolean }[];
    expect(Object.fromEntries(listed.map((l) => [l.id, l.showPeople]))).toEqual({ [hidden.id]: false, [shown.id]: true });
  });

  it('3.42: a collapsed parent gathers what is beneath it, and gives it back when expanded', async () => {
    const s = await setup('mh-');
    const tree = { relationshipTypeId: s.broader, parentIsSource: true };
    const body = (matrix: object) => ({ name: 'M', diagramTypeId: s.matrix, matrix: { rowTypeId: s.capability, columnTypeId: s.application, ...matrix } });
    // Realises does not join a capability to a capability, so it cannot make a tree.
    expect((await s.architect.post(`${s.W}/diagrams`, body({ rowTree: { ...tree, relationshipTypeId: s.realises } }))).status).toBe(422);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, body({ rowTree: tree })), 201);
    const cap = async (name: string) => (await s.object(s.capability, name)).id as string;
    const [finance, ledger, posting, sales] = [await cap('Finance'), await cap('Ledger'), await cap('Posting'), await cap('Sales')];
    await s.relate(s.broader, finance, ledger);
    await s.relate(s.broader, ledger, posting);
    const app = (await s.object(s.application, 'ERP')).id as string;
    const own = await s.relate(s.realises, app, finance);
    const deep = await s.relate(s.realises, app, posting);
    await s.relate(s.realises, app, ledger);
    const read = async (more: object = {}) => ok(await s.viewer.post(`${s.W}/diagrams/${d.id}/matrix`, more));
    const names = (m: any) => m.rows.items.map((r: any) => `${r.depth} ${r.name}`);

    const closed = await read();
    expect(names(closed)).toEqual(['0 Finance', '0 Sales']);
    expect(closed.rows).toMatchObject({ total: 2, levels: 3 });
    expect(closed.cells.map((c: any) => c.relationshipId)).toEqual([own]);
    expect(closed.gathered).toEqual([{ rowId: finance, columnId: app, relationshipTypeId: s.realises, from: 'column', count: 2 }]);

    const inside = ok(await s.viewer.post(`${s.W}/diagrams/${d.id}/matrix/cell`, { rowId: finance, columnId: app, rowCollapsed: true, columnCollapsed: false }));
    expect(inside.total).toBe(2);
    expect(inside.items.map((i: any) => i.row.name)).toEqual(['Ledger', 'Posting']);
    expect(inside.items[1]).toMatchObject({ relationshipId: deep, from: 'column', column: { name: 'ERP' } });

    // Open one level: Finance keeps only its own, and Ledger gathers Posting's.
    const open = await read({ rowExpansion: { depth: 1 } });
    expect(names(open)).toEqual(['0 Finance', '1 Ledger', '0 Sales']);
    expect(open.gathered).toEqual([{ rowId: ledger, columnId: app, relationshipTypeId: s.realises, from: 'column', count: 1 }]);
    const all = await read({ rowExpansion: { depth: 100 } });
    expect(all.cells).toHaveLength(3);
    expect(all.gathered).toEqual([]);
    // A filter opens the way to what it finds, and what it hides stays counted in a collapsed parent.
    expect(names(await read({ rowQ: 'posting' }))).toEqual(['0 Finance', '1 Ledger', '2 Posting']);
    expect((await read({ rowQ: 'fin' })).gathered[0].count).toBe(2);

    // What is open is saved, also on a read by address, and the tree outlives a change that stops the relationship making one.
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { matrix: { ...body({}).matrix, rowTree: { ...tree, depth: 0, toggled: [finance] } } } }] }));
    expect(names(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/matrix`)))).toEqual(['0 Finance', '1 Ledger', '0 Sales']);
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.broader}`, { containment: false }));
    expect((await read()).rows.items.map((r: any) => r.name)).toEqual(['Finance', 'Ledger', 'Posting', 'Sales']);
    void sales;
  });

  it('3.42: the same hierarchy on both axes gathers where a parent meets itself, without the hierarchy itself', async () => {
    const s = await setup('mi-');
    const feeds = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'feeds', inverseName: 'is fed by', sourceTypeId: s.capability, targetTypeId: s.capability }), 201).id;
    const tree = { relationshipTypeId: s.broader, parentIsSource: true };
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: s.matrix, matrix: { rowTypeId: s.capability, columnTypeId: s.capability, rowTree: tree, columnTree: tree } }), 201);
    const cap = async (name: string) => (await s.object(s.capability, name)).id as string;
    const [a, a1, a2, b] = [await cap('A'), await cap('A1'), await cap('A2'), await cap('B')];
    for (const child of [a1, a2]) await s.relate(s.broader, a, child);
    await s.relate(feeds, a1, a2);
    await s.relate(feeds, a2, b);
    const m = ok(await s.viewer.post(`${s.W}/diagrams/${d.id}/matrix`, {}));
    expect(m.options.map((o: any) => o.label)).toEqual(['feeds']);
    expect(m.cells).toEqual([]);
    const sorted = [...m.gathered].sort((x: any) => (x.columnId === a ? -1 : 1));
    expect(sorted).toEqual([
      { rowId: a, columnId: a, relationshipTypeId: feeds, from: 'row', count: 1 },
      { rowId: a, columnId: b, relationshipTypeId: feeds, from: 'row', count: 1 },
    ]);

    // A share link reads the same cells, and nothing it cannot reach.
    const link = ok(await s.architect.post(`${s.W}/diagrams/${d.id}/share-links`, { limitToDiagram: true, view: null }), 201);
    const share = async (path: string, payload: object) => { const r = await t.app.inject({ method: 'POST', url: `/api/share/${link.token}/w/diagrams/${path}`, payload }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
    expect((await share(`${d.id}/matrix`, {})).body.gathered).toHaveLength(2);
    expect((await share(`${d.id}/matrix/cell`, { rowId: a, columnId: b, rowCollapsed: true, columnCollapsed: false })).body.items[0]).toMatchObject({ row: { name: 'A2' }, column: { name: 'B' } });
    const other = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'N', diagramTypeId: s.matrix, matrix: { rowTypeId: s.capability, columnTypeId: s.capability } }), 201);
    expect((await share(`${other.id}/matrix`, {})).status).toBe(404);
  });

  it('3.15: a catalogue diagram keeps its type and columns, and is listed like any diagram', async () => {
    const s = await setup('ca-');
    const body = { name: 'Apps', diagramTypeId: s.catalogue };
    expect((await s.architect.post(`${s.W}/diagrams`, body)).status).toBe(422);
    expect((await s.architect.post(`${s.W}/diagrams`, { ...body, catalogue: { objectTypeId: s.technology } })).status).toBe(422);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { ...body, catalogue: { objectTypeId: s.saas, attributeKeys: ['cost'] } }), 201);
    expect(d.settings.catalogue).toMatchObject({ objectTypeId: s.saas, attributeKeys: ['cost'], sort: 'name' });
    expect(ok(await s.viewer.get(`${s.W}/diagrams`)).map((x: any) => x.name)).toEqual(['Apps']);
    const info = ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/info`));
    expect(info.settings.catalogue.objectTypeId).toBe(s.saas);
    ok(await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: { catalogue: { ...info.settings.catalogue, sort: 'attr:cost', dir: 'desc' } } }] }));
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${d.id}/info`)).settings.catalogue.dir).toBe('desc');
  });

  it('3.11: a new diagram takes its legend setting from the diagram type', async () => {
    const s = await setup('lg-');
    const off = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Quiet', showLegend: false, objectTypeIds: [s.application] }), 201);
    const a = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'A', diagramTypeId: s.landscape }), 201);
    const b = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'B', diagramTypeId: off.id }), 201);
    expect([a.settings.legend, b.settings.legend]).toEqual([true, false]);
  });

  it('16.1: hotkeys are one key per type within an organisation', async () => {
    const s = await setup('h-');
    ok(await s.admin.patch(`${s.M}/object-types/${s.application}`, { hotkey: 'a' }));
    expect((await s.admin.patch(`${s.M}/object-types/${s.technology}`, { hotkey: 'a' })).status).toBe(409);
    expect((await s.admin.patch(`${s.M}/object-types/${s.technology}`, { hotkey: 'AB' })).status).toBe(400);
    ok(await s.admin.patch(`${s.M}/object-types/${s.application}`, { hotkey: null }));
    ok(await s.admin.patch(`${s.M}/object-types/${s.technology}`, { hotkey: 'a' }));
  });
});

describe('3.4: what can be added to a diagram', () => {
  it('offers what the diagram allows and does not yet hold, however many other objects there are', async () => {
    const s = await setup('addable-');
    const app = (await s.object(s.application, 'Addable app')).id as string;
    const saas = (await s.object(s.saas, 'Addable saas')).id as string;
    const tech = (await s.object(s.technology, 'Addable tech')).id as string;
    const cap = (await s.object(s.capability, 'Addable cap')).id as string;
    await s.object(s.site, 'Addable site');
    const diagram = async (body: object) => ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape, ...body }), 201).id as string;
    const addable = async (id: string, extra: object = {}) => {
      const { total, items } = await s.query({ addableToDiagramId: id, ...extra });
      return { total, ids: items.map((o: { id: string }) => o.id).sort() };
    };

    // The type the diagram doesn't allow is left out, and a placed object drops out of the total too.
    const open = await diagram({});
    expect((await addable(open)).ids).toEqual([app, saas, tech, cap].sort());
    ok(await s.architect.post(`${s.W}/diagrams/${open}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] }));
    expect(await addable(open)).toEqual({ total: 3, ids: [saas, tech, cap].sort() });
    expect((await addable(open, { objectTypeId: s.application })).ids).toEqual([saas]);
    // A list of types is exact, so it doesn't bring their subtypes along (3.22), and stays within what is addable.
    expect((await addable(open, { objectTypeIds: [s.application, s.site] })).ids).toEqual([]);
    expect((await addable(open, { objectTypeIds: [s.technology, s.saas] })).ids).toEqual([saas, tech].sort());

    // With a subject, only what connects to it is offered, along with the subject itself.
    const other = (await s.object(s.technology, 'Another tech')).id as string;
    const focused = await diagram({ subjectObjectId: tech });
    const first = await addable(focused);
    expect(first.ids).not.toContain(other);
    expect(first.ids).not.toContain(cap);
    expect(first.ids).toEqual(expect.arrayContaining([app, saas]));

    // Placing something opens up what connects to it.
    ok(await s.architect.post(`${s.W}/diagrams/${focused}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] }));
    expect((await addable(focused)).ids).toContain(cap);

    // Someone else's or a made-up diagram is refused rather than ignored.
    expect((await s.viewer.post(`${s.W}/objects/query`, { addableToDiagramId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
  });

  it('marks what the diagram cannot take rather than leaving it out, so a tree still opens below a placed parent', async () => {
    const s = await setup('tree-');
    const parent = (await s.object(s.capability, 'Tree parent')).id as string;
    const child = (await s.object(s.capability, 'Tree child', { parentId: parent })).id as string;
    const site = (await s.object(s.site, 'Tree site')).id as string;
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201).id as string;
    ok(await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: parent, x: 0, y: 0 }] }));
    const marks = async (body: object) => Object.fromEntries((await s.query({ availableOnDiagramId: d, limit: 100, ...body })).items.map((o: { id: string; unavailable: string | null; childCount: number }) => [o.id, [o.unavailable, o.childCount]]));
    const roots = await marks({ parentId: 'root' });
    expect(roots[parent]).toEqual(['on_diagram', 1]);
    expect(roots[site]).toEqual(['not_allowed', 0]);
    expect(roots[child]).toBeUndefined();
    expect(await marks({ parentId: parent })).toEqual({ [child]: [null, 0] });
    // Without it, a query leaves no mark.
    expect((await s.query({ parentId: parent })).items[0].unavailable).toBeUndefined();
  });

  it('lists everything recently changed, newest first, with who changed it last, and says what the diagram cannot take', async () => {
    const s = await setup('recent-');
    const app = (await s.object(s.application, 'Recent app')).id as string;
    const site = (await s.object(s.site, 'Recent site')).id as string;
    const tech = ok(await s.admin.post(`${s.W}/objects`, { objectTypeId: s.technology, name: 'Recent tech' }), 201);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: s.landscape }), 201).id as string;
    ok(await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] }));
    const recent = async (who: typeof s.architect, body: object = {}) => ok(await who.post(`${s.W}/objects/recent`, { diagramId: d, ...body }));

    const all = await recent(s.viewer);
    expect(all.total).toBe(3);
    expect(all.items.map((o: { name: string }) => o.name)).toEqual(['Recent tech', 'Recent site', 'Recent app']);
    const byName = Object.fromEntries(all.items.map((o: { name: string }) => [o.name, o]));
    expect(byName['Recent tech']).toMatchObject({ unavailable: null, changedBy: { name: expect.any(String) } });
    expect(byName['Recent site'].unavailable).toBe('not_allowed');
    expect(byName['Recent app'].unavailable).toBe('on_diagram');
    expect(byName['Recent tech'].changedBy.id).not.toBe(byName['Recent app'].changedBy.id);

    // Just mine keeps what I changed last, so an object drops out once someone else changes it after me.
    expect((await recent(s.architect, { mine: true })).items.map((o: { id: string }) => o.id).sort()).toEqual([app, site].sort());
    ok(await s.admin.patch(`${s.W}/objects/${site}`, { version: 1, name: 'Recent site renamed' }));
    const mine = await recent(s.architect, { mine: true });
    expect(mine).toMatchObject({ total: 1, items: [{ id: app }] });
    expect((await recent(s.admin, { mine: true })).items.map((o: { id: string }) => o.id)).toEqual([site, tech.id]);
    expect((await recent(s.viewer, { mine: true })).total).toBe(0);

    // Paging, and someone else's diagram is refused.
    expect((await recent(s.viewer, { limit: 1, offset: 1 })).items.map((o: { id: string }) => o.id)).toEqual([tech.id]);
    expect((await s.viewer.post(`${s.W}/objects/recent`, { diagramId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
  });
});
