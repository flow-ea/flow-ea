import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withArchived, withTx } from '../src/db.js';
import { runNextImport } from '../src/repo/imports.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

/**
 * An organisation whose Main workspace holds a little model, marked Live with a new editing
 * workspace, and an Initiative type that carries change.
 */
async function setup(prefix: string, opts: { mark?: boolean } = {}) {
  const s = await seedOrg(t, prefix);
  const O = `/api/orgs/${s.org}`;
  const type = async (name: string, extra: object = {}) => ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...extra }), 201).id as string;
  const app = await type('Application');
  const cap = await type('Capability');
  const uses = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'supports', inverseName: 'is supported by', sourceTypeId: app, targetTypeId: cap, containment: false }), 201).id as string;
  const contains = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'contains', inverseName: 'is part of', sourceTypeId: cap, targetTypeId: cap }), 201).id as string;
  const retired = ok(await s.admin.post(`${s.M}/object-types/${app}/statuses`, { name: 'Live' }), 201).id as string;
  const retiredStatus = ok(await s.admin.post(`${s.M}/object-types/${app}/statuses`, { name: 'Retired' }), 201).id as string;
  const dt = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Landscape', objectTypeIds: [app, cap] }), 201).id as string;

  // What Live holds before it is marked.
  const crm = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: app, name: 'CRM' }), 201).id as string;
  const sales = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: cap, name: 'Sales' }), 201).id as string;
  ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: uses, sourceId: crm, targetId: sales }), 201);
  const landscape = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Landscape', diagramTypeId: dt }), 201).id as string;
  ok(await s.architect.post(`${s.W}/diagrams/${landscape}/ops`, { ops: [{ op: 'place_object', objectId: crm, x: 0, y: 0, autoEdges: true }, { op: 'place_object', objectId: sales, x: 300, y: 0, autoEdges: true }] }));

  const base = { ...s, O, app, cap, uses, contains, live: retired, retired: retiredStatus, dt, crm, sales, landscape };
  if (opts.mark === false) return { ...base, E: '', editing: '', initiativeType: '' };
  const marked = ok(await s.admin.send('PUT', `${O}/live`, { liveWorkspaceId: s.ws, editing: { name: 'Changes' } }));
  const E = `${O}/workspaces/${marked.editingWorkspaceId}`;
  const initiativeType = await type('Initiative', { carriesChange: true });
  ok(await s.admin.patch(`${s.M}/diagram-types/${dt}`, { objectTypeIds: [app, cap, initiativeType] }));
  // 3.19 applies to an initiative's diagrams too, so the metamodel joins Initiative to what it changes.
  for (const [name, target] of [['changes', app], ['reshapes', cap]] as const) {
    ok(await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `is changed by (${name})`, sourceTypeId: initiativeType, targetTypeId: target }), 201);
  }
  return { ...base, E, editing: marked.editingWorkspaceId as string, initiativeType };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** The editing copy of a Live object, by name. */
async function editingObject(s: Setup, name: string) {
  const list = ok(await s.architect.get(`${s.E}/objects?q=${encodeURIComponent(name)}`));
  return list.find((o: { name: string }) => o.name === name);
}

/** An initiative with a diagram about it, holding these objects. */
async function initiative(s: Setup, name: string, objectIds: string[]) {
  const id = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.initiativeType, name }), 201).id as string;
  const d = ok(await s.architect.post(`${s.E}/diagrams`, { name: `${name} target`, diagramTypeId: s.dt, subjectObjectId: id }), 201).id as string;
  if (objectIds.length) {
    ok(await s.architect.post(`${s.E}/diagrams/${d}/ops`, { ops: objectIds.map((objectId, i) => ({ op: 'place_object', objectId, x: i * 300, y: 200, autoEdges: true })) }));
  }
  return { id, diagram: d };
}

describe('marking Live (8.8)', () => {
  it('8.8: marking Live copies what it holds into a new editing workspace, matched, and nothing into Live', async () => {
    const s = await setup('m1-');
    const workspaces = ok(await s.viewer.get(`${s.O}/workspaces`));
    expect(workspaces.find((w: { id: string }) => w.id === s.ws)).toMatchObject({ live: true, editing: false });
    expect(workspaces.find((w: { id: string }) => w.id === s.editing)).toMatchObject({ name: 'Changes', live: false, editing: true });
    const crm = await editingObject(s, 'CRM');
    expect(crm.id).not.toBe(s.crm);
    const rels = ok(await s.architect.get(`${s.E}/relationships`));
    expect(rels).toHaveLength(1);
    expect(rels[0].sourceId).toBe(crm.id);
    const diagrams = ok(await s.architect.get(`${s.E}/diagrams`));
    const copy = ok(await s.architect.get(`${s.E}/diagrams/${diagrams[0].id}`));
    expect(copy.elements.map((e: { objectId: string }) => e.objectId)).toContain(crm.id);
    expect(copy.relationships).toHaveLength(1);
    // Live is unchanged, and an initiative's change list starts empty because the copy matches.
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toHaveLength(2);
    expect(ok(await s.viewer.get(`${s.E}/unpromoted`)).items).toEqual([]);
  });

  it('8.8: the copy is one workspace event, not one per item', async () => {
    const s = await setup('m2-');
    const events = ok(await s.admin.get(`${s.O}/events?limit=500`));
    const copied = events.filter((e: { type: string }) => e.type === 'workspace.copied');
    expect(copied).toHaveLength(1);
    expect(copied[0].item.state).toMatchObject({ sourceWorkspaceId: s.ws, objects: 2, relationships: 1, diagrams: 1 });
    expect(events.filter((e: { type: string; workspaceId: string }) => e.type === 'object.created' && e.workspaceId === s.editing)).toHaveLength(0);
  });

  it('8.8: an editing workspace holding content needs a choice of what to discard, there is one Live at a time, and only an Administrator marks it', async () => {
    const s = await setup('m3-', { mark: false });
    const O = s.O;
    const other = ok(await s.admin.post(`${O}/workspaces`, { name: 'Other' }), 201).id as string;
    ok(await s.architect.post(`${O}/workspaces/${other}/objects`, { objectTypeId: s.app, name: 'Something' }), 201);
    expect((await s.architect.send('PUT', `${O}/live`, { liveWorkspaceId: s.ws, editing: { name: 'X' } })).status).toBe(403);
    const refused = await s.admin.send('PUT', `${O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: other } });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('both hold content');
    const empty = ok(await s.admin.post(`${O}/workspaces`, { name: 'Empty' }), 201).id as string;
    ok(await s.admin.send('PUT', `${O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: empty } }));
    expect((await s.admin.send('PUT', `${O}/live`, { liveWorkspaceId: other, editing: { name: 'Y' } })).status).toBe(409);
    ok(await s.admin.del(`${O}/live`), 204);
    expect(ok(await s.viewer.get(`${O}/live`))).toEqual({ liveWorkspaceId: null, editingWorkspaceId: null });
    // Live is an ordinary workspace again.
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Allowed again' }), 201);
  });
  it('8.8: the workspace list says which are empty, counting what is archived, so the dialog knows when to ask what to discard', async () => {
    const s = await setup('m4-', { mark: false });
    const blank = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Blank' }), 201).id as string;
    const used = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Used' }), 201).id as string;
    const gone = ok(await s.architect.post(`${s.O}/workspaces/${used}/objects`, { objectTypeId: s.app, name: 'Gone' }), 201).id as string;
    ok(await s.architect.del(`${s.O}/workspaces/${used}/objects/${gone}`), 204);
    const list = ok(await s.viewer.get(`${s.O}/workspaces`)) as { id: string; empty: boolean }[];
    expect(list.find((w) => w.id === s.ws)!.empty).toBe(false);
    expect(list.find((w) => w.id === blank)!.empty).toBe(true);
    expect(list.find((w) => w.id === used)!.empty).toBe(false);
    expect((await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: used } })).status).toBe(409);
    ok(await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: blank } }));
  });

  it('8.8: with Live empty, any workspace can be its editing workspace, kept as it is, and all it holds is new to Live', async () => {
    const s = await setup('m5-', { mark: false });
    // Main was edited for another Live once, so it still names copies from then, which are cleared.
    const earlier = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Earlier' }), 201).id as string;
    ok(await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: earlier, editing: { name: 'Scratch' } }));
    ok(await s.admin.del(`${s.O}/live`), 204);
    const fresh = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Fresh' }), 201).id as string;
    const marked = ok(await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: fresh, editing: { workspaceId: s.ws } }));
    expect(marked).toMatchObject({ liveWorkspaceId: fresh, editingWorkspaceId: s.ws, copied: { objects: 0, relationships: 0, diagrams: 0 } });
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toHaveLength(2);
    expect(ok(await s.viewer.get(`${s.O}/workspaces/${fresh}/objects`))).toHaveLength(0);
    const unpromoted = ok(await s.viewer.get(`${s.W}/unpromoted`)).items as { change: string; liveId: string | null }[];
    expect(unpromoted.length).toBeGreaterThanOrEqual(3);
    expect(unpromoted.every((i) => i.change === 'new' && i.liveId === null)).toBe(true);
    // Nothing was emptied or copied.
    const events = ok(await s.admin.get(`${s.O}/events?limit=500`)) as { type: string }[];
    expect(events.filter((e) => e.type === 'workspace.emptied')).toHaveLength(0);
  });

  it('8.8: when both hold content, the Administrator discards the editing workspace\'s, which is replaced by a copy of Live', async () => {
    const s = await setup('m6-', { mark: false });
    const other = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Other' }), 201).id as string;
    const OW = `${s.O}/workspaces/${other}`;
    ok(await s.architect.post(`${OW}/objects`, { objectTypeId: s.app, name: 'Draft' }), 201);
    const refused = await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: other } });
    expect(refused.status).toBe(409);
    expect(refused.body.fields).toEqual([expect.objectContaining({ field: 'discard' })]);
    // The name typed is the discarded workspace's.
    expect((await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: other }, discard: 'editing', confirmName: 'Main' })).status).toBe(422);
    expect(ok(await s.viewer.get(`${OW}/objects`)).map((o: { name: string }) => o.name)).toEqual(['Draft']);
    const marked = ok(await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: other }, discard: 'editing', confirmName: 'Other' }));
    expect(marked.copied).toMatchObject({ objects: 2, relationships: 1, diagrams: 1 });
    expect(ok(await s.viewer.get(`${OW}/objects`)).map((o: { name: string }) => o.name).sort()).toEqual(['CRM', 'Sales']);
    expect(ok(await s.viewer.get(`${OW}/unpromoted`)).items).toEqual([]);
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toHaveLength(2);
    const events = ok(await s.admin.get(`${s.O}/events?limit=500`)) as { type: string; item: { id: string; previousState: object } }[];
    const emptied = events.filter((e) => e.type === 'workspace.emptied');
    expect(emptied).toHaveLength(1);
    expect(emptied[0]!.item).toMatchObject({ id: other, previousState: { name: 'Other', objects: 1 } });
  });

  it('8.8: when both hold content, the Administrator discards Live\'s, and the editing workspace keeps all it holds, new to Live', async () => {
    const s = await setup('m7-', { mark: false });
    const other = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Other' }), 201).id as string;
    const OW = `${s.O}/workspaces/${other}`;
    ok(await s.architect.post(`${OW}/objects`, { objectTypeId: s.app, name: 'Draft' }), 201);
    ok(await s.architect.post(`${s.W}/diagrams/${s.landscape}/share-links`, {}), 201);
    const marked = ok(await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { workspaceId: other }, discard: 'live', confirmName: 'Main' }));
    expect(marked).toMatchObject({ liveWorkspaceId: s.ws, editingWorkspaceId: other, copied: { objects: 0 } });
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toEqual([]);
    expect(ok(await s.viewer.get(`${s.W}/diagrams`))).toEqual([]);
    expect(ok(await s.viewer.get(`${OW}/objects`)).map((o: { name: string }) => o.name)).toEqual(['Draft']);
    expect(ok(await s.viewer.get(`${OW}/unpromoted`)).items.map((i: { label: string; change: string }) => [i.label, i.change])).toEqual([['Draft', 'new']]);
    // Live is still read-only.
    expect((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Nope' })).status).toBe(409);
  });
});

describe('Live is read-only (8.9)', () => {
  it('8.9: objects, relationships, diagrams, domains and imports are refused in Live, with the editing workspace named', async () => {
    const s = await setup('r1-');
    const created = await s.admin.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Nope' });
    expect(created.status).toBe(409);
    expect(created.body).toMatchObject({ error: 'live_read_only', editingWorkspaceId: s.editing });
    const crm = ok(await s.viewer.get(`${s.W}/objects/${s.crm}`));
    expect((await s.architect.patch(`${s.W}/objects/${s.crm}`, { version: crm.version, name: 'Renamed' })).status).toBe(409);
    expect((await s.architect.del(`${s.W}/objects/${s.crm}`)).status).toBe(409);
    expect((await s.architect.post(`${s.W}/objects/${s.crm}/duplicate`)).status).toBe(409);
    const rel = ok(await s.viewer.get(`${s.W}/relationships`))[0];
    expect((await s.architect.patch(`${s.W}/relationships/${rel.id}`, { version: rel.version, attributes: {} })).status).toBe(409);
    expect((await s.architect.del(`${s.W}/relationships/${rel.id}`)).status).toBe(409);
    expect((await s.architect.post(`${s.W}/diagrams`, { name: 'New', diagramTypeId: s.dt })).status).toBe(409);
    expect((await s.architect.post(`${s.W}/diagrams/${s.landscape}/ops`, { ops: [{ op: 'move_elements', moves: [{ objectId: s.crm, x: 50, y: 50 }] }] })).status).toBe(409);
    expect((await s.architect.patch(`${s.W}/diagrams/${s.landscape}`, { name: 'Renamed' })).status).toBe(409);
    expect((await s.architect.del(`${s.W}/diagrams/${s.landscape}`)).status).toBe(409);
    expect((await s.architect.post(`${s.W}/domains`, { name: 'Finance' })).status).toBe(409);
    const upload = await t.app.inject({ method: 'POST', url: `${s.W}/imports?format=csv`, headers: { authorization: 'Bearer r1-admin', 'content-type': 'text/plain' }, payload: 'type,name\nApplication,X\n' });
    expect(upload.statusCode).toBe(409);
    expect(JSON.parse(upload.body)).toMatchObject({ error: 'live_read_only', editingWorkspaceId: s.editing });
    // Reading still works, and opening a diagram still counts as a view.
    ok(await s.viewer.get(`${s.W}/diagrams/${s.landscape}`));
    ok(await s.viewer.post(`${s.W}/diagrams/${s.landscape}/view`), 204);
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${s.landscape}/info`)).views).toBe(1);
  });

  it('8.9: the metamodel still changes while Live exists', async () => {
    const s = await setup('r2-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Owner', type: 'text' }), 201);
  });
});

describe('initiatives (1.22, 9.1)', () => {
  it('1.22: carrying change needs a Live workspace, and its objects are made only in the editing workspace', async () => {
    const s = await setup('i1-', { mark: false });
    const refused = await s.admin.post(`${s.M}/object-types`, { name: 'Project', pluralName: 'Projects', carriesChange: true });
    expect(refused.status).toBe(422);
    ok(await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { name: 'Changes' } }));
    const project = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Project', pluralName: 'Projects', carriesChange: true }), 201).id as string;
    const sub = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Big project', pluralName: 'Big projects', parentTypeId: project }), 201).id as string;
    const other = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Sandbox' }), 201).id as string;
    const inOther = await s.architect.post(`${s.O}/workspaces/${other}/objects`, { objectTypeId: sub, name: 'P1' });
    expect(inOther.status).toBe(422);
    expect(inOther.body.message).toContain('initiatives');
    const live = ok(await s.viewer.get(`${s.O}/live`));
    const E = `${s.O}/workspaces/${live.editingWorkspaceId}`;
    const made = ok(await s.architect.post(`${E}/objects`, { objectTypeId: sub, name: 'P1' }), 201);
    // While it has initiatives, the type keeps carrying change.
    expect((await s.admin.patch(`${s.M}/object-types/${project}`, { carriesChange: false })).status).toBe(409);
    expect(ok(await s.viewer.get(`${E}/initiatives`)).map((i: { id: string }) => i.id)).toEqual([made.id]);
  });

  it('1.22: an import outside the editing workspace rejects initiatives', async () => {
    const s = await setup('i2-');
    const other = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Sandbox' }), 201).id as string;
    const W2 = `${s.O}/workspaces/${other}`;
    const content = JSON.stringify({ objects: [{ type: 'Initiative', name: 'Move to cloud' }, { type: 'Application', name: 'ERP' }], relationships: [] });
    const upload = await t.app.inject({ method: 'POST', url: `${W2}/imports?format=json`, headers: { authorization: 'Bearer i2-admin', 'content-type': 'text/plain' }, payload: content });
    const job = JSON.parse(upload.body);
    ok(await s.admin.post(`${W2}/imports/${job.id}/run`, { dryRun: false, options: { target: 'document', matchKey: null } }));
    await runNextImport(t.workerPool, t.pool);
    const done = ok(await s.admin.get(`${W2}/imports/${job.id}`));
    expect(done.status).toBe('done');
    expect(done.report.objects.created).toBe(1);
    expect(done.report.rejections[0].reason).toContain('initiatives');
  });
});

describe('scope and change lists (9.2, 9.3, 9.13)', () => {
  it('9.2, 9.3: the change list holds what is new or differs in the scope, and not what matches Live', async () => {
    const s = await setup('c1-');
    const crm = await editingObject(s, 'CRM');
    const sales = await editingObject(s, 'Sales');
    const erp = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.app, name: 'ERP' }), 201).id as string;
    const init = await initiative(s, 'Replace CRM', [crm.id, sales.id]);
    // ERP is related to a drawn object but not drawn, so it is out of scope.
    ok(await s.architect.post(`${s.E}/relationships`, { relationshipTypeId: s.uses, sourceId: erp, targetId: sales.id }), 201);
    let list = ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`));
    expect(list.items.map((i: { label: string; change: string }) => `${i.label}: ${i.change}`).sort()).toEqual(['Replace CRM target: new', 'Replace CRM: new'].sort());

    ok(await s.architect.patch(`${s.E}/objects/${crm.id}`, { version: crm.version, statusId: s.retired }));
    list = ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`));
    const changed = list.items.find((i: { id: string }) => i.id === crm.id);
    expect(changed).toMatchObject({ change: 'changed', liveId: s.crm, changedBy: 'c1-architect', diagramId: init.diagram });
    expect(changed.fields).toEqual([{ label: 'Status', live: 'Live', editing: 'Retired' }]);

    // Changing it back means it matches Live again, so it is not listed.
    const now = ok(await s.architect.get(`${s.E}/objects/${crm.id}`));
    ok(await s.architect.patch(`${s.E}/objects/${crm.id}`, { version: now.version, statusId: s.live }));
    list = ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`));
    expect(list.items.find((i: { id: string }) => i.id === crm.id)).toBeUndefined();
  });

  it('9.2: a relationship between two drawn objects is in scope even when it is not drawn', async () => {
    const s = await setup('c2-');
    const a = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.app, name: 'A' }), 201).id as string;
    const c = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.cap, name: 'C' }), 201).id as string;
    const init = await initiative(s, 'Init', [a, c]);
    const r = ok(await s.architect.post(`${s.E}/relationships`, { relationshipTypeId: s.uses, sourceId: a, targetId: c }), 201).id as string;
    const list = ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`));
    expect(list.items.find((i: { id: string }) => i.id === r)).toMatchObject({ kind: 'relationship', change: 'new', label: 'A supports C' });
  });

  it('9.13: changes outside every initiative are listed, including what was archived here and Live still holds', async () => {
    const s = await setup('c3-');
    const sales = await editingObject(s, 'Sales');
    ok(await s.architect.patch(`${s.E}/objects/${sales.id}`, { version: sales.version, name: 'Selling' }));
    const loose = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.app, name: 'Loose' }), 201).id as string;
    const crm = await editingObject(s, 'CRM');
    ok(await s.architect.del(`${s.E}/objects/${crm.id}`), 204);
    const inScope = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.app, name: 'Drawn' }), 201).id as string;
    await initiative(s, 'Init', [inScope]);
    const items = ok(await s.viewer.get(`${s.E}/unpromoted`)).items as { id: string; change: string; label: string }[];
    expect(items.find((i) => i.id === sales.id)).toMatchObject({ change: 'changed' });
    expect(items.find((i) => i.id === loose)).toMatchObject({ change: 'new' });
    expect(items.find((i) => i.id === crm.id)).toMatchObject({ change: 'archived', label: 'CRM' });
    expect(items.find((i) => i.id === inScope)).toBeUndefined();
    expect(items.some((i) => i.label === 'Init')).toBe(false);
  });
  it('4.10, 9.13: the catalogue\'s tree narrows the changes outside initiatives, objects by type and relationships by their ends', async () => {
    const s = await setup('c4-');
    const sales = await editingObject(s, 'Sales');
    ok(await s.architect.patch(`${s.E}/objects/${sales.id}`, { version: sales.version, name: 'Selling' }));
    const loose = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.app, name: 'Loose' }), 201).id as string;
    const crm = await editingObject(s, 'CRM');
    // Archiving CRM archives its relationship to Sales too, which Live still holds.
    ok(await s.architect.del(`${s.E}/objects/${crm.id}`), 204);
    const Q = `${s.E}/unpromoted/query`;
    const labels = async (body: object) => (ok(await s.viewer.post(Q, body)).items as { label: string }[]).map((i) => i.label).sort();
    expect(await labels({})).toEqual(['CRM', 'CRM supports Selling', 'Loose', 'Selling']);
    // Capabilities: the renamed one, and the relationship with a capability at one end.
    expect(await labels({ objectTypeIds: [s.cap] })).toEqual(['CRM supports Selling', 'Selling']);
    expect(await labels({ objectTypeIds: [s.app] })).toEqual(['CRM', 'CRM supports Selling', 'Loose']);
    // Ticking supports beneath Application keeps applications with that relationship, and relationships of that type.
    expect(await labels({ objectTypeIds: [s.app], typeRelationships: [{ objectTypeId: s.app, relationshipTypeIds: [s.uses] }] })).toEqual(['CRM', 'CRM supports Selling']);
    expect(await labels({ objectTypeIds: [s.app], typeRelationships: [{ objectTypeId: s.app, relationshipTypeIds: [s.contains] }] })).toEqual([]);
    expect(await labels({ objectTypeIds: [] })).toEqual([]);
    expect((await s.viewer.post(Q, { objectTypeIds: ['nope'] })).status).toBe(400);
    expect(loose).toBeTruthy();
  });

  it('3.19, 9.2: an initiative\'s diagram holds only what the metamodel joins to Initiative, or to what is drawn', async () => {
    const s = await setup('c4-');
    const site = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Site', pluralName: 'Sites' }), 201).id as string;
    ok(await s.admin.patch(`${s.M}/diagram-types/${s.dt}`, { objectTypeIds: [s.app, s.cap, s.initiativeType, site] }));
    const leeds = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: site, name: 'Leeds' }), 201).id as string;
    const init = await initiative(s, 'Init', []);
    const refused = await s.architect.post(`${s.E}/diagrams/${init.diagram}/ops`, { ops: [{ op: 'place_object', objectId: leeds, x: 0, y: 0 }] });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('Nothing here connects to them');
    const crm = await editingObject(s, 'CRM');
    ok(await s.architect.post(`${s.E}/diagrams/${init.diagram}/ops`, { ops: [{ op: 'place_object', objectId: crm.id, x: 0, y: 0 }] }));
  });
});

describe('promotion (9.4, 9.5, 9.11, 9.12, 18.12)', () => {
  it('9.4, 9.12, 18.12: promoting writes the initiative, its objects, relationships and diagrams to Live in one step', async () => {
    const s = await setup('p1-');
    const crm = await editingObject(s, 'CRM');
    const sales = await editingObject(s, 'Sales');
    ok(await s.architect.patch(`${s.E}/objects/${crm.id}`, { version: crm.version, statusId: s.retired }));
    const erp = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.app, name: 'ERP' }), 201).id as string;
    ok(await s.architect.post(`${s.E}/relationships`, { relationshipTypeId: s.uses, sourceId: erp, targetId: sales.id }), 201);
    const init = await initiative(s, 'Replace CRM', [crm.id, sales.id, erp]);
    ok(await s.architect.post(`${s.E}/diagrams/${init.diagram}/ops`, { ops: [{ op: 'update_settings', settings: { nested: { [erp]: { x: 10, y: 10 } } } }] }));

    expect((await s.architect.post(`${s.E}/initiatives/${init.id}/promote`)).status).toBe(403);
    const p = ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    expect(p.items.length).toBeGreaterThanOrEqual(5);

    const liveObjects = ok(await s.viewer.get(`${s.W}/objects`));
    const liveErp = liveObjects.find((o: { name: string }) => o.name === 'ERP');
    expect(liveObjects.map((o: { name: string }) => o.name).sort()).toEqual(['CRM', 'ERP', 'Replace CRM', 'Sales']);
    expect(liveObjects.find((o: { id: string }) => o.id === s.crm).statusId).toBe(s.retired);
    const liveRels = ok(await s.viewer.get(`${s.W}/relationships?objectId=${liveErp.id}`));
    expect(liveRels).toHaveLength(1);
    const liveDiagrams = ok(await s.viewer.get(`${s.W}/diagrams`));
    const target = liveDiagrams.find((d: { name: string }) => d.name === 'Replace CRM target');
    const liveInit = liveObjects.find((o: { name: string }) => o.name === 'Replace CRM');
    expect(target.subjectObjectId).toBe(liveInit.id);
    const drawn = ok(await s.viewer.get(`${s.W}/diagrams/${target.id}`));
    // The initiative is drawn on its own diagram as the boundary (3.31).
    expect(drawn.elements.map((e: { objectId: string }) => e.objectId).sort()).toEqual([s.crm, s.sales, liveErp.id, liveInit.id].sort());
    // Ids inside the diagram's settings now name the Live objects.
    expect(Object.keys(drawn.diagram.settings.nested)).toEqual([liveErp.id]);

    // The change list is empty now, and every promotion event is in Live, by route promotion, sharing one correlation id.
    expect(ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`)).items).toEqual([]);
    const events = ok(await s.admin.get(`${s.O}/events?limit=500`)).filter((e: { correlationId: string }) => e.correlationId === p.correlationId);
    expect(events.length).toBeGreaterThanOrEqual(5);
    expect(events.every((e: { route: string; live: boolean; workspaceId: string }) => e.route === 'promotion' && e.live && e.workspaceId === s.ws)).toBe(true);
    const editingEvent = ok(await s.admin.get(`${s.O}/events?type=object.created&limit=500`)).find((e: { item: { id: string } }) => e.item.id === erp);
    expect(editingEvent.live).toBe(false);
  });

  it('9.5: promoting again writes only what differs, keeps the Live diagram, and records each promotion', async () => {
    const s = await setup('p2-');
    const crm = await editingObject(s, 'CRM');
    const init = await initiative(s, 'Init', [crm.id]);
    ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    const liveDiagram = ok(await s.viewer.get(`${s.W}/diagrams`)).find((d: { name: string }) => d.name === 'Init target');
    expect((await s.admin.post(`${s.E}/initiatives/${init.id}/promote`)).status).toBe(409);

    const now = ok(await s.architect.get(`${s.E}/objects/${crm.id}`));
    ok(await s.architect.patch(`${s.E}/objects/${crm.id}`, { version: now.version, name: 'CRM 2' }));
    ok(await s.architect.post(`${s.E}/diagrams/${init.diagram}/ops`, { ops: [{ op: 'move_elements', moves: [{ objectId: crm.id, x: 500, y: 500 }] }] }));
    const second = ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    expect(second.items.map((i: { kind: string; change: string }) => `${i.kind} ${i.change}`).sort()).toEqual(['diagram changed', 'object changed']);
    expect(ok(await s.viewer.get(`${s.W}/objects/${s.crm}`)).name).toBe('CRM 2');
    const after = ok(await s.viewer.get(`${s.W}/diagrams/${liveDiagram.id}`));
    expect(after.elements.find((e: { objectId: string }) => e.objectId === s.crm)).toMatchObject({ x: 500, y: 500 });
    const history = ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/promotions`));
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ promotedBy: 'p2-admin' });
  });

  it('3.37, 9.5: a relationship relabelled is listed as changed, shows the type\'s name for no label, and its label is promoted', async () => {
    const s = await setup('plabel-');
    const [crm, sales] = [await editingObject(s, 'CRM'), await editingObject(s, 'Sales')];
    const init = await initiative(s, 'Init', [crm.id, sales.id]);
    const rel = ok(await s.architect.get(`${s.E}/relationships?objectId=${crm.id}`))[0];
    ok(await s.architect.patch(`${s.E}/relationships/${rel.id}`, { version: rel.version, label: 'feeds' }));
    const list = ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`));
    expect(list.items.find((i: { id: string }) => i.id === rel.id)).toMatchObject({ kind: 'relationship', change: 'changed', fields: [{ label: 'Label', live: 'supports', editing: 'feeds' }] });
    ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    const live = ok(await s.viewer.get(`${s.W}/relationships?objectId=${s.crm}`))[0];
    expect(live).toMatchObject({ label: 'feeds', relationshipTypeId: s.uses });

    // Cleared again, Live's line goes back to the type's name.
    const now = ok(await s.architect.get(`${s.E}/relationships?objectId=${crm.id}`))[0];
    ok(await s.architect.patch(`${s.E}/relationships/${rel.id}`, { version: now.version, label: '' }));
    ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${s.crm}`))[0].label).toBeNull();
  });

  it('9.11: two initiatives that change one object promote in turn, the later wins, and its list shows the Live value it replaces', async () => {
    const s = await setup('p3-');
    const crm = await editingObject(s, 'CRM');
    const a = await initiative(s, 'A', [crm.id]);
    const b = await initiative(s, 'B', [crm.id]);
    ok(await s.architect.patch(`${s.E}/objects/${crm.id}`, { version: crm.version, name: 'CRM by A' }));
    ok(await s.admin.post(`${s.E}/initiatives/${a.id}/promote`), 201);
    const now = ok(await s.architect.get(`${s.E}/objects/${crm.id}`));
    ok(await s.architect.patch(`${s.E}/objects/${crm.id}`, { version: now.version, name: 'CRM by B' }));
    const listA = ok(await s.viewer.get(`${s.E}/initiatives/${a.id}/changes`));
    expect(listA.items.find((i: { id: string }) => i.id === crm.id).fields).toEqual([{ label: 'Name', live: 'CRM by A', editing: 'CRM by B' }]);
    ok(await s.admin.post(`${s.E}/initiatives/${b.id}/promote`), 201);
    expect(ok(await s.viewer.get(`${s.W}/objects/${s.crm}`)).name).toBe('CRM by B');
  });

  it('9.4: if anything breaks the metamodel, nothing is promoted and the reasons are given', async () => {
    const s = await setup('p4-');
    const group = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.cap, name: 'Group' }), 201).id as string;
    const child = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.cap, name: 'Child', parentId: group }), 201).id as string;
    const init = await initiative(s, 'Init', [group, child]);
    // Nesting a capability in a capability is no longer allowed, though what is nested stays (1.7).
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.contains}`, { containment: false }));
    const refused = await s.admin.post(`${s.E}/initiatives/${init.id}/promote`);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('Nothing was promoted');
    expect(refused.body.fields[0].message).toContain('Child: The metamodel does not let Capability contain Capability');
    expect(ok(await s.viewer.get(`${s.W}/objects`)).map((o: { name: string }) => o.name).sort()).toEqual(['CRM', 'Sales']);
    expect(ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/promotions`))).toEqual([]);
  });

  it('9.4: an object whose parent is in neither Live nor the scope is refused, naming the parent', async () => {
    const s = await setup('p5-');
    const group = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.cap, name: 'Group' }), 201).id as string;
    const child = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.cap, name: 'Child', parentId: group }), 201).id as string;
    const init = await initiative(s, 'Init', [child]);
    const refused = await s.admin.post(`${s.E}/initiatives/${init.id}/promote`);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('Child sits inside Group, which is not in Live');
    // Drawing the parent too brings it into scope, with the containment relationship between them.
    ok(await s.architect.post(`${s.E}/diagrams/${init.diagram}/ops`, { ops: [{ op: 'place_object', objectId: group, x: 0, y: 600, autoEdges: true }] }));
    ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    const liveChild = ok(await s.viewer.get(`${s.W}/objects?q=Child`))[0];
    const liveGroup = ok(await s.viewer.get(`${s.W}/objects?q=Group`))[0];
    expect(liveChild.parentId).toBe(liveGroup.id);
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${liveChild.id}`))).toHaveLength(1);
  });

  it('9.5, 9.13: a relationship deleted and drawn again is promoted onto the one Live holds, and nothing is left listed', async () => {
    const s = await setup('p6-');
    const crm = await editingObject(s, 'CRM');
    const sales = await editingObject(s, 'Sales');
    const [old] = ok(await s.architect.get(`${s.E}/relationships`));
    ok(await s.architect.del(`${s.E}/relationships/${old.id}`), 204);
    const redrawn = ok(await s.architect.post(`${s.E}/relationships`, { relationshipTypeId: s.uses, sourceId: crm.id, targetId: sales.id }), 201).id as string;
    const init = await initiative(s, 'Init', [crm.id, sales.id]);
    const before = ok(await s.viewer.get(`${s.E}/unpromoted`)).items as { id: string; change: string }[];
    expect(before.find((i) => i.id === old.id)).toMatchObject({ change: 'archived' });

    ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    const live = ok(await s.viewer.get(`${s.W}/relationships`));
    expect(live).toHaveLength(1);
    expect(ok(await s.viewer.get(`${s.E}/unpromoted`)).items).toEqual([]);
    expect(ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`)).items).toEqual([]);
  });
});

describe('adding to an initiative directly (9.14, 9.15)', () => {
  type Scoped = { kind: string; id: string; label: string; initiative: boolean; drawnOn: { name: string }[]; added: { itemId: string; by: string | null } | null; between: boolean };
  const scopeOf = async (s: Setup, id: string) => ok(await s.viewer.get(`${s.E}/initiatives/${id}/scope`)) as Scoped[];

  it('9.14, 9.15: an Architect adds objects without drawing them, they are listed with who added them, and promote with the initiative', async () => {
    const s = await setup('a1-');
    const crm = await editingObject(s, 'CRM');
    const sales = await editingObject(s, 'Sales');
    const init = await initiative(s, 'Init', []);
    expect((await s.viewer.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [crm.id] })).status).toBe(403);
    ok(await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [crm.id, sales.id] }), 201);
    // Adding again changes nothing.
    expect(ok(await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [crm.id] }), 201)).toEqual({ added: 0 });

    const scope = await scopeOf(s, init.id);
    expect(scope[0]).toMatchObject({ id: init.id, initiative: true });
    expect(scope.find((x) => x.id === crm.id)).toMatchObject({ added: { by: expect.stringContaining('a1-architect') }, drawnOn: [] });
    // The relationship between two objects in scope is in it too, though nobody added it.
    expect(scope.find((x) => x.kind === 'relationship')).toMatchObject({ label: 'CRM supports Sales', between: true, added: null });

    ok(await s.architect.patch(`${s.E}/objects/${crm.id}`, { version: crm.version, name: 'CRM 2' }));
    expect(ok(await s.viewer.get(`${s.E}/unpromoted`)).items.find((i: { id: string }) => i.id === crm.id)).toBeUndefined();
    const changes = ok(await s.viewer.get(`${s.E}/initiatives/${init.id}/changes`));
    expect(changes.items.find((i: { id: string }) => i.id === crm.id)).toMatchObject({ change: 'changed', diagramId: null });
    ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    expect(ok(await s.viewer.get(`${s.W}/objects/${s.crm}`)).name).toBe('CRM 2');

    const history = ok(await s.viewer.get(`${s.E}/objects/${init.id}/history`));
    expect(history.some((h: { after: { scopeAdded?: string[] } | null }) => JSON.stringify(h.after?.scopeAdded) === JSON.stringify(['CRM', 'Sales']))).toBe(true);
  });

  it('9.14: with their direct children adds one level down, as it is now', async () => {
    const s = await setup('a2-');
    const make = async (name: string, parentId?: string) => ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.cap, name, ...(parentId ? { parentId } : {}) }), 201).id as string;
    const group = await make('Group');
    const child = await make('Child', group);
    await make('Grandchild', child);
    const init = await initiative(s, 'Init', []);
    ok(await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [group], withChildren: true }), 201);
    await make('Later', group);
    const labels = (await scopeOf(s, init.id)).filter((x) => x.kind === 'object' && !x.initiative).map((x) => x.label);
    expect(labels).toEqual(['Child', 'Group']);
  });

  it('9.14, 9.4: a relationship is added without its ends, so promotion names an end that is not in Live', async () => {
    const s = await setup('a3-');
    const erp = ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.app, name: 'ERP' }), 201).id as string;
    const sales = await editingObject(s, 'Sales');
    const rel = ok(await s.architect.post(`${s.E}/relationships`, { relationshipTypeId: s.uses, sourceId: erp, targetId: sales.id }), 201).id as string;
    const init = await initiative(s, 'Init', []);
    ok(await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { relationshipIds: [rel] }), 201);
    expect((await scopeOf(s, init.id)).find((x) => x.id === rel)).toMatchObject({ between: false, added: expect.anything() });
    expect((await scopeOf(s, init.id)).some((x) => x.id === erp)).toBe(false);

    const refused = await s.admin.post(`${s.E}/initiatives/${init.id}/promote`);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('ERP supports Sales joins ERP, which is not in Live. Add it to this initiative');
    ok(await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [erp] }), 201);
    ok(await s.admin.post(`${s.E}/initiatives/${init.id}/promote`), 201);
    const liveErp = ok(await s.viewer.get(`${s.W}/objects?q=ERP`))[0];
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${liveErp.id}`))).toHaveLength(1);
  });

  it('9.15: what was added can be removed, what is drawn cannot, and an archived item leaves the scope until restored', async () => {
    const s = await setup('a4-');
    const crm = await editingObject(s, 'CRM');
    const sales = await editingObject(s, 'Sales');
    const init = await initiative(s, 'Init', [sales.id]);
    ok(await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [crm.id] }), 201);
    let scope = await scopeOf(s, init.id);
    expect(scope.find((x) => x.id === sales.id)).toMatchObject({ added: null, drawnOn: [{ name: 'Init target' }] });

    ok(await s.architect.del(`${s.E}/objects/${crm.id}`), 204);
    expect((await scopeOf(s, init.id)).some((x) => x.id === crm.id)).toBe(false);
    const archive = ok(await s.admin.get(`${s.E}/archive`));
    ok(await s.admin.post(`${s.E}/archive/${archive.items.find((x: { label: string }) => x.label === 'CRM').id}/restore`), 204);
    scope = await scopeOf(s, init.id);
    const item = scope.find((x) => x.id === crm.id)!;
    expect(item.added).not.toBeNull();

    expect((await s.viewer.del(`${s.E}/initiatives/${init.id}/items/${item.added!.itemId}`)).status).toBe(403);
    ok(await s.architect.del(`${s.E}/initiatives/${init.id}/items/${item.added!.itemId}`), 204);
    expect((await scopeOf(s, init.id)).some((x) => x.id === crm.id)).toBe(false);
    expect((await s.architect.del(`${s.E}/initiatives/${init.id}/items/${item.added!.itemId}`)).status).toBe(404);
    const history = ok(await s.viewer.get(`${s.E}/objects/${init.id}/history`));
    expect(history[0].before).toEqual({ scopeRemoved: ['CRM'] });
  });

  it('9.14: items are added only in the editing workspace, and a copy of it keeps what its initiatives hold', async () => {
    const s = await setup('a5-');
    const crm = await editingObject(s, 'CRM');
    const init = await initiative(s, 'Init', []);
    expect((await s.architect.post(`${s.W}/initiatives/${init.id}/items`, { objectIds: [s.crm] })).status).toBe(409);
    expect((await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [s.crm] })).status).toBe(422);
    ok(await s.architect.post(`${s.E}/initiatives/${init.id}/items`, { objectIds: [crm.id] }), 201);
    const copy = ok(await s.admin.post(`${s.E}/copy`, { name: 'Copy' }), 201);
    // The copy is an ordinary workspace, so its initiatives' scope is read from the database.
    const { rows } = await withTx(t.pool, { orgId: s.org, userId: null }, (tx) => tx.query(
      `SELECT i.name AS initiative, o.name AS object FROM app.initiative_items a JOIN app.objects i ON i.id = a.initiative_id
       JOIN app.objects o ON o.id = a.object_id WHERE a.workspace_id = $1 AND i.workspace_id = $1 AND o.workspace_id = $1`, [copy.id]));
    expect(rows).toEqual([{ initiative: 'Init', object: 'CRM' }]);
  });
});

describe('metamodel files (1.16, 1.22)', () => {
  it('1.16, 1.22: Carries change survives export and import, and needs a Live workspace to import', async () => {
    const s = await setup('f1-');
    ok(await s.admin.post(`${s.M}/object-types`, { name: 'Project', pluralName: 'Projects', parentTypeId: s.initiativeType }), 201);
    const doc = ok(await s.admin.get(`${s.M}/export?format=json`));
    expect(doc.objectTypes.find((t: any) => t.name === 'Initiative')).toMatchObject({ carriesChange: true });
    // A subtype inherits the setting, so the file holds only the type's own.
    expect(doc.objectTypes.find((t: any) => t.name === 'Project').carriesChange).toBeUndefined();
    expect(doc.objectTypes.find((t: any) => t.name === 'Application').carriesChange).toBeUndefined();

    const without = await seedOrg(t, 'f1-none-');
    const refused = await without.admin.post(`${without.M}/import`, { format: 'json', content: JSON.stringify(doc) });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('Initiative carries change, which needs a Live workspace');
    expect(ok(await without.admin.get(without.M)).objectTypes).toEqual([]);

    const marked = await seedOrg(t, 'f1-live-');
    ok(await marked.admin.send('PUT', `/api/orgs/${marked.org}/live`, { liveWorkspaceId: marked.ws, editing: { name: 'Changes' } }));
    ok(await marked.admin.post(`${marked.M}/import`, { format: 'yaml', content: ok(await s.admin.get(`${s.M}/export?format=yaml`)) }), 201);
    const types = ok(await marked.admin.get(marked.M)).objectTypes as { name: string; carriesChange: boolean }[];
    expect(types.find((x) => x.name === 'Initiative')!.carriesChange).toBe(true);
    expect(types.find((x) => x.name === 'Project')!.carriesChange).toBe(false);
    expect(types.find((x) => x.name === 'Application')!.carriesChange).toBe(false);
  });
});

describe('copying a workspace (8.5)', () => {
  it('8.5: a copy holds the same model and diagrams, unlinked from the original', async () => {
    const s = await setup('w1-', { mark: false });
    expect((await s.architect.post(`${s.W}/copy`, { name: 'Copy' })).status).toBe(403);
    const copy = ok(await s.admin.post(`${s.W}/copy`, { name: 'Copy' }), 201);
    expect(copy.copied).toMatchObject({ objects: 2, relationships: 1, diagrams: 1 });
    const C = `${s.O}/workspaces/${copy.id}`;
    const objects = ok(await s.viewer.get(`${C}/objects`));
    expect(objects.map((o: { name: string }) => o.name).sort()).toEqual(['CRM', 'Sales']);
    const d = ok(await s.viewer.get(`${C}/diagrams`))[0];
    const drawn = ok(await s.viewer.get(`${C}/diagrams/${d.id}`));
    expect(drawn.elements.map((e: { objectId: string }) => e.objectId).sort()).toEqual(objects.map((o: { id: string }) => o.id).sort());
    // Changing the copy leaves the original alone.
    ok(await s.architect.patch(`${C}/objects/${objects[0].id}`, { version: objects[0].version, name: 'Changed' }));
    expect(ok(await s.viewer.get(`${s.W}/objects`)).map((o: { name: string }) => o.name).sort()).toEqual(['CRM', 'Sales']);
  });
});

describe('renaming a workspace (8.12)', () => {
  it('8.12: an Administrator renames any workspace, Live included, to a name no other workspace has, and it is recorded', async () => {
    const s = await setup('ren1-');
    expect((await s.architect.patch(s.W, { name: 'Nope' })).status).toBe(403);
    expect((await s.admin.patch(s.W, { name: '  ' })).status).toBe(400);
    const taken = await s.admin.patch(s.W, { name: 'changes' });
    expect(taken.status).toBe(409);
    expect(taken.body.message).toContain('already exists');
    // Live can be renamed, though nothing in it can change, and only its case can change too.
    expect(ok(await s.admin.patch(s.W, { name: 'Production' }))).toEqual({ id: s.ws, name: 'Production' });
    ok(await s.admin.patch(s.E, { name: 'changes' }));
    const list = ok(await s.viewer.get(`${s.O}/workspaces`)) as { id: string; name: string; live: boolean; editing: boolean }[];
    expect(list.find((w) => w.id === s.ws)).toMatchObject({ name: 'Production', live: true });
    expect(list.find((w) => w.id === s.editing)).toMatchObject({ name: 'changes', editing: true });
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toHaveLength(2);
    const { rows } = await withTx(t.pool, { orgId: s.org, userId: null }, (tx) => tx.query(`SELECT action, before_state, after_state FROM app.change_log WHERE entity_kind = 'workspace' AND entity_id = $1 AND action = 'updated'`, [s.ws]));
    expect(rows).toEqual([{ action: 'updated', before_state: { name: 'Main' }, after_state: { name: 'Production' } }]);
  });
});

describe('deleting a workspace (8.10, 8.11)', () => {
  /** Rows in any table that still name this workspace, archived ones included. */
  const rowsNaming = (org: string, workspaceId: string) => withTx(t.pool, { orgId: org, userId: null }, (tx) => withArchived(tx, async () => {
    const { rows: tables } = await tx.query(`SELECT table_name FROM information_schema.columns WHERE table_schema = 'app' AND column_name = 'workspace_id'`);
    const counts: Record<string, number> = {};
    for (const { table_name: table } of tables) {
      const { rows: [{ count }] } = await tx.query(`SELECT count(*)::int AS count FROM app.${table} WHERE workspace_id = $1`, [workspaceId]);
      if (count > 0) counts[table] = count;
    }
    return counts;
  }));

  it('8.10: an Administrator deletes an empty workspace at once, and one holding anything only once its name is typed', async () => {
    const s = await setup('del1-', { mark: false });
    const blank = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Blank' }), 201).id as string;
    expect((await s.architect.del(`${s.O}/workspaces/${blank}`)).status).toBe(403);
    ok(await s.admin.del(`${s.O}/workspaces/${blank}`), 204);

    // Main holds a model, an archived object and a share link, so its name must be typed.
    const gone = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Old' }), 201).id as string;
    ok(await s.architect.del(`${s.W}/objects/${gone}`), 204);
    ok(await s.architect.post(`${s.W}/diagrams/${s.landscape}/share-links`, {}), 201);
    expect((await s.admin.del(`${s.W}`)).status).toBe(422);
    expect((await s.admin.send('DELETE', s.W, { confirmName: 'main' })).status).toBe(422);
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toHaveLength(2);
    ok(await s.admin.send('DELETE', s.W, { confirmName: 'Main' }), 204);

    expect(ok(await s.viewer.get(`${s.O}/workspaces`))).toEqual([]);
    expect((await s.viewer.get(`${s.W}/objects`)).status).toBe(404);
    expect(await rowsNaming(s.org, s.ws)).toEqual({});
    const { rows } = await withTx(t.pool, { orgId: s.org, userId: null }, (tx) => tx.query(`SELECT * FROM app.change_log WHERE entity_kind = 'workspace' AND entity_id = $1`, [s.ws]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'deleted', before_state: { name: 'Main', editing: false, objects: 3, relationships: 1, diagrams: 1 } });
    const events = await withTx(t.pool, { orgId: s.org, userId: null }, (tx) => tx.query(`SELECT payload FROM app.events WHERE type = 'workspace.deleted'`));
    expect(events.rows.map((r) => r.payload.item.id).sort()).toEqual([blank, s.ws].sort());
    // The metamodel belongs to the organisation and stays.
    expect(ok(await s.admin.get(s.M)).objectTypes.length).toBeGreaterThan(0);
  });

  it('8.10: Live cannot be deleted, and deleting its editing workspace leaves it without one until another is chosen (8.11)', async () => {
    const s = await setup('del2-');
    expect((await s.admin.send('DELETE', s.W, { confirmName: 'Main' })).status).toBe(409);
    ok(await s.architect.post(`${s.E}/objects`, { objectTypeId: s.initiativeType, name: 'Move to cloud' }), 201);
    expect((await s.admin.send('PUT', `${s.O}/live/editing`, { editing: { name: 'Again' } })).status).toBe(409);

    ok(await s.admin.send('DELETE', s.E, { confirmName: 'Changes' }), 204);
    expect(ok(await s.viewer.get(`${s.O}/live`))).toEqual({ liveWorkspaceId: s.ws, editingWorkspaceId: null });
    expect(await rowsNaming(s.org, s.editing)).toEqual({});
    // Live stays read-only, now naming no editing workspace, and initiatives can be made nowhere.
    const refused = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'Nope' });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: 'live_read_only', editingWorkspaceId: null });
    const other = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Other' }), 201).id as string;
    expect((await s.architect.post(`${s.O}/workspaces/${other}/objects`, { objectTypeId: s.initiativeType, name: 'X' })).status).toBeGreaterThanOrEqual(400);

    // A new editing workspace is chosen as when marking Live: empty, and Live is copied into it.
    expect((await s.architect.send('PUT', `${s.O}/live/editing`, { editing: { name: 'Next' } })).status).toBe(403);
    expect((await s.admin.send('PUT', `${s.O}/live/editing`, { editing: { workspaceId: s.ws } })).status).toBe(422);
    ok(await s.architect.post(`${s.O}/workspaces/${other}/domains`, { name: 'Busy' }), 201);
    expect((await s.admin.send('PUT', `${s.O}/live/editing`, { editing: { workspaceId: other } })).status).toBe(409);
    expect((await s.admin.send('PUT', `${s.O}/live/editing`, { editing: { workspaceId: other }, discard: 'live', confirmName: 'Other' })).status).toBe(422);
    const next = ok(await s.admin.send('PUT', `${s.O}/live/editing`, { editing: { name: 'Next' } }));
    expect(next).toMatchObject({ liveWorkspaceId: s.ws, editingWorkspaceName: 'Next', copied: { objects: 2, relationships: 1, diagrams: 1 } });
    const E = `${s.O}/workspaces/${next.editingWorkspaceId}`;
    ok(await s.architect.post(`${E}/objects`, { objectTypeId: s.initiativeType, name: 'Move to cloud' }), 201);
    expect((await s.admin.send('PUT', `${s.O}/live/editing`, { editing: { name: 'Third' } })).status).toBe(409);
  });

  it('8.11: choosing an editing workspace that holds content can discard what Live already holds', async () => {
    const s = await setup('del3-');
    ok(await s.admin.send('DELETE', s.E, { confirmName: 'Changes' }), 204);
    const other = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Other' }), 201).id as string;
    ok(await s.architect.post(`${s.O}/workspaces/${other}/objects`, { objectTypeId: s.app, name: 'Draft' }), 201);
    ok(await s.admin.send('PUT', `${s.O}/live/editing`, { editing: { workspaceId: other }, discard: 'live', confirmName: 'Main' }));
    expect(ok(await s.viewer.get(`${s.W}/objects`))).toEqual([]);
    expect(await rowsNaming(s.org, s.ws)).toEqual({ change_log: expect.any(Number) });
    expect(ok(await s.viewer.get(`${s.O}/live`))).toEqual({ liveWorkspaceId: s.ws, editingWorkspaceId: other });
  });
});
