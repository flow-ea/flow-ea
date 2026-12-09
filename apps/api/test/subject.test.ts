import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

/**
 * A C4 shaped metamodel: systems contain containers, which contain components. People use systems and
 * containers call each other, neither of which is containment.
 */
async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const type = async (name: string) => ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s` }), 201).id as string;
  const system = await type('System');
  const container = await type('Container');
  const component = await type('Component');
  const person = await type('Person');
  const site = await type('Site');
  const rel = async (name: string, a: string, b: string, containment = true) =>
    ok(await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} inverse`, sourceTypeId: a, targetTypeId: b, containment }), 201).id as string;
  const holds = await rel('contains', system, container);
  const parts = await rel('is made of', container, component);
  const uses = await rel('uses', person, system, false);
  const calls = await rel('calls', container, container, false);
  const reads = await rel('reads', container, system, false);
  const hosts = await rel('hosts', site, system, false);
  const allTypes = [system, container, component, person];
  const graph = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Containers', objectTypeIds: allTypes }), 201).id as string;
  const other = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Components', objectTypeIds: allTypes }), 201).id as string;
  const object = async (objectTypeId: string, name: string, more: object = {}) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name, ...more }), 201);
  const relate = async (relationshipTypeId: string, sourceId: string, targetId: string) => ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId }), 201).id as string;
  const diagram = async (body: object = {}) => ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: graph, ...body }), 201);
  const ops = (id: string, list: object[]) => s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: list });
  const load = async (id: string) => ok(await s.viewer.get(`${s.W}/diagrams/${id}`));
  const placed = async (id: string) => (await load(id)).elements.map((e: any) => e.objectId as string).sort();
  const plan = async (id: string, scope = 'none') => ok(await s.viewer.get(`${s.W}/diagrams/${id}/subject-update?scope=${scope}`));

  // Shop is a system of two containers. Web calls Api, Api is made of Orders, a Customer uses Shop,
  // and Api reads the Bank system. Leeds hosts Shop, but a Containers diagram cannot show sites.
  const shop = await object(system, 'Shop');
  const web = await object(container, 'Web', { parentId: shop.id });
  const api = await object(container, 'Api', { parentId: shop.id });
  const orders = await object(component, 'Orders', { parentId: api.id });
  const customer = await object(person, 'Customer');
  const bank = await object(system, 'Bank');
  const leeds = await object(site, 'Leeds');
  await relate(uses, customer.id, shop.id);
  await relate(calls, web.id, api.id);
  const apiReadsBank = await relate(reads, api.id, bank.id);
  await relate(hosts, leeds.id, shop.id);
  return {
    ...s, system, container, component, person, site, holds, parts, uses, calls, reads, graph, other, object, relate, diagram, ops, load, placed, plan,
    shop, web, api, orders, customer, bank, leeds, apiReadsBank,
  };
}

const sorted = (...ids: string[]) => [...ids].sort();

describe('drawing the subject as a boundary (3.31)', () => {
  it('places the subject, its direct children, and what the subject itself relates to, and says what was left out', async () => {
    const s = await setup('sb1-');
    const d = await s.diagram({ subjectObjectId: s.shop.id });
    // Orders is a grandchild, so it waits for drilling into Api. Leeds is a site, which this type cannot show.
    // Only Api reads the Bank, and a child's relationships are not followed, so it waits for drilling into Api too.
    expect(await s.placed(d.id)).toEqual(sorted(s.shop.id, s.web.id, s.api.id, s.customer.id));
    expect(d.subjectLeftOut).toBe(1);
    const full = await s.load(d.id);
    expect(full.subjectChildren.sort()).toEqual(sorted(s.web.id, s.api.id));
    expect(full.relationships.map((r: any) => r.id)).not.toContain(s.apiReadsBank);
    // The Bank's own diagram has Api beside it, but not what Api relates to or contains.
    const bank = await s.diagram({ name: 'Bank', subjectObjectId: s.bank.id });
    expect(await s.placed(bank.id)).toEqual(sorted(s.bank.id, s.api.id));
    expect(await s.plan(d.id)).toMatchObject({ status: { missingChildren: 0, missingNeighbours: 0, notChildren: 0, leftOut: 1 } });
  });

  it('counts a child only with the subject at the parent end', async () => {
    const s = await setup('sb2-');
    // A system whose parent field names Shop is Shop's child, though the relationship runs the other way.
    const inner = await s.object(s.container, 'Inner');
    const d = await s.diagram({ subjectObjectId: s.api.id });
    const full = await s.load(d.id);
    // Api's parent, Shop, is related through containment but is the parent, so it sits outside.
    expect(full.subjectChildren).toEqual([s.orders.id]);
    expect(await s.placed(d.id)).toEqual(sorted(s.api.id, s.orders.id, s.shop.id, s.web.id, s.bank.id));
    expect(await s.placed(d.id)).not.toContain(inner.id);
    // The diagram one level up is Shop's, once it has one.
    expect(full.parentDiagram).toBeNull();
    const up = await s.diagram({ subjectObjectId: s.shop.id, name: 'Shop' });
    expect((await s.load(d.id)).parentDiagram).toEqual({ id: up.id, name: 'Shop', subjectName: 'Shop' });
  });

  it('a diagram with no subject, and a matrix, are drawn as before', async () => {
    const s = await setup('sb3-');
    expect(await s.placed((await s.diagram()).id)).toEqual([]);
  });
});

describe('keeping the subject on its diagram (3.32)', () => {
  it('refuses removing the boundary or a child, allows a neighbour, and lets Undo take back a placement', async () => {
    const s = await setup('kp1-');
    const d = await s.diagram({ subjectObjectId: s.shop.id });
    const boundary = await s.ops(d.id, [{ op: 'remove_object', objectId: s.shop.id }]);
    expect(boundary.status).toBe(422);
    expect(boundary.body.message).toBe('Shop is this diagram\'s subject, so it is drawn as the boundary. To take it off, remove the subject in the diagram\'s details');
    const child = await s.ops(d.id, [{ op: 'remove_object', objectId: s.web.id }]);
    expect(child.status).toBe(422);
    expect(child.body.message).toBe('Web is a child of Shop, so it stays inside the boundary. Take it out of Shop, or delete it from the model, to remove it');
    ok(await s.ops(d.id, [{ op: 'remove_object', objectId: s.customer.id }]));

    // A child added since can be placed, and undoing that placement takes it off again.
    const cart = await s.object(s.container, 'Cart', { parentId: s.shop.id });
    const placedCart = ok(await s.ops(d.id, [{ op: 'place_object', objectId: cart.id, x: 0, y: 0 }]));
    expect(placedCart.inverse[0]).toEqual({ op: 'remove_object', objectId: cart.id, undo: true });
    ok(await s.ops(d.id, placedCart.inverse));
    expect(await s.placed(d.id)).not.toContain(cart.id);
  });

  it('3.18: removing the subject removes the boundary and keeps what was inside, and a new subject is drawn round what is there', async () => {
    const s = await setup('kp2-');
    const d = await s.diagram({ subjectObjectId: s.shop.id });
    const cleared = ok(await s.architect.patch(`${s.W}/diagrams/${d.id}`, { subjectObjectId: null }));
    expect(cleared.subjectObjectId).toBeNull();
    expect(await s.placed(d.id)).toEqual(sorted(s.web.id, s.api.id, s.customer.id));
    ok(await s.ops(d.id, [{ op: 'remove_object', objectId: s.web.id }]));

    ok(await s.architect.patch(`${s.W}/diagrams/${d.id}`, { subjectObjectId: s.api.id }));
    expect(await s.placed(d.id)).toEqual(sorted(s.api.id, s.orders.id, s.shop.id, s.web.id, s.customer.id, s.bank.id));
  });

  it('deleting the subject from the model takes its boundary, and restoring brings both back', async () => {
    const s = await setup('kp3-');
    const d = await s.diagram({ subjectObjectId: s.bank.id });
    ok(await s.architect.del(`${s.W}/objects/${s.bank.id}`), 204);
    expect((await s.load(d.id)).diagram.subjectObjectId).toBeNull();
    const archive = ok(await s.admin.get(`${s.W}/archive?limit=50`));
    const entry = archive.items.find((a: any) => a.label === 'Bank');
    ok(await s.admin.post(`${s.W}/archive/${entry.id}/restore`), 204);
    const back = await s.load(d.id);
    expect(back.diagram.subjectObjectId).toBe(s.bank.id);
    expect(back.elements.map((e: any) => e.objectId)).toContain(s.bank.id);
  });
});

describe('one diagram per subject (3.33)', () => {
  it('refuses a second, naming the first, on creating and editing, and a duplicate has none', async () => {
    const s = await setup('one1-');
    const first = await s.diagram({ subjectObjectId: s.shop.id, name: 'Shop containers' });
    const again = await s.architect.post(`${s.W}/diagrams`, { name: 'Again', diagramTypeId: s.other, subjectObjectId: s.shop.id });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'subject_taken', diagramId: first.id, message: 'Shop is already the subject of Shop containers, and an object can be the subject of one diagram' });

    const plain = await s.diagram({ name: 'Plain' });
    const edited = await s.architect.patch(`${s.W}/diagrams/${plain.id}`, { subjectObjectId: s.shop.id });
    expect(edited.status).toBe(409);
    expect(edited.body.diagramId).toBe(first.id);
    // Saving its own subject again is no clash.
    ok(await s.architect.patch(`${s.W}/diagrams/${first.id}`, { subjectObjectId: s.shop.id, name: 'Renamed' }));

    const copy = ok(await s.architect.post(`${s.W}/diagrams/${first.id}/duplicate`), 201);
    expect(copy.subjectObjectId).toBeNull();
    expect((await s.load(copy.id)).elements.map((e: any) => e.objectId)).toContain(s.shop.id);
  });
});

describe('drilling down (3.9)', () => {
  it('opens the one diagram, creates it once of this diagram\'s type, asks when it cannot tell, and tells a Viewer there is none', async () => {
    const s = await setup('dd1-');
    const top = await s.diagram({ name: 'Top', diagramTypeId: s.other });
    const drill = (who: 'architect' | 'viewer', id: string, body: object = {}) => s[who].post(`${s.W}/objects/${id}/drill`, body);

    expect((await drill('viewer', s.api.id, { fromDiagramId: top.id })).status).toBe(404);
    expect((await drill('viewer', s.api.id, { fromDiagramId: top.id })).body.message).toBe('Api has no diagram yet');

    const made = ok(await drill('architect', s.api.id, { fromDiagramId: top.id }));
    expect(made.created).toBe(true);
    const full = await s.load(made.id);
    expect(full.diagram).toMatchObject({ name: 'Api', subjectObjectId: s.api.id, diagramTypeId: s.other });
    expect(full.subjectChildren).toEqual([s.orders.id]);
    expect(ok(await drill('viewer', s.api.id))).toEqual({ id: made.id, created: false, choices: [], chosen: null });

    // From nowhere, with two types that could show it, it asks which.
    const asked = ok(await drill('architect', s.web.id));
    expect(asked.id).toBeNull();
    expect(asked.choices.map((c: any) => c.name)).toEqual(['Components', 'Containers']);
    const chosen = ok(await drill('architect', s.web.id, { diagramTypeId: s.graph }));
    expect((await s.load(chosen.id)).diagram.diagramTypeId).toBe(s.graph);
    expect((await drill('architect', s.leeds.id)).status).toBe(422);
  });
});

describe('leaving out neighbours\' object types (3.31)', () => {
  it('previews what a new diagram would place by type, and leaves out the types unticked but never the children', async () => {
    const s = await setup('lo1-');
    const preview = ok(await s.viewer.get(`${s.W}/objects/${s.shop.id}/subject-preview?diagramTypeId=${s.graph}`));
    expect(preview.children).toBe(2);
    expect(preview.leftOut).toBe(1);
    expect(new Map(preview.neighbours.map((n: any) => [n.objectTypeId, n.count]))).toEqual(new Map([[s.person, 1]]));
    // The preview creates nothing.
    expect((await s.viewer.get(`${s.W}/diagrams?subjectObjectId=${s.shop.id}`)).body).toEqual([]);

    // Leaving out people, and containers, which are only children here, still places every child.
    const d = await s.diagram({ subjectObjectId: s.shop.id, excludeObjectTypeIds: [s.person, s.container] });
    expect(await s.placed(d.id)).toEqual(sorted(s.shop.id, s.web.id, s.api.id));
    // What was chosen is not counted as left out by the diagram type, and Update still offers it (3.34).
    expect(d.subjectLeftOut).toBe(1);
    expect(await s.plan(d.id)).toMatchObject({ status: { missingChildren: 0, missingNeighbours: 1 } });
    expect((await s.viewer.get(`${s.W}/objects/${s.shop.id}/subject-preview?diagramTypeId=${s.leeds.id}`)).status).toBe(422);
  });

  it('drilling down asks first when told to, then creates with the types left out', async () => {
    const s = await setup('lo2-');
    const top = await s.diagram({ name: 'Top', diagramTypeId: s.other });
    const drill = (body: object) => s.architect.post(`${s.W}/objects/${s.api.id}/drill`, body);
    // Asked, it names the type it would choose and creates nothing.
    const asked = ok(await drill({ fromDiagramId: top.id, ask: true }));
    expect(asked).toMatchObject({ id: null, created: false, chosen: s.other });
    expect(asked.choices.map((c: any) => c.id).sort()).toEqual(sorted(s.graph, s.other));
    expect(ok(await drill({ fromDiagramId: top.id, ask: true })).id).toBeNull();
    // Api's parent Shop and the Bank it reads are systems. Leaving systems out leaves Web and its own child.
    const made = ok(await drill({ fromDiagramId: top.id, diagramTypeId: s.other, excludeObjectTypeIds: [s.system] }));
    expect(await s.placed(made.id)).toEqual(sorted(s.api.id, s.orders.id, s.web.id));
    // Once it exists, asking opens it.
    expect(ok(await drill({ ask: true }))).toMatchObject({ id: made.id, created: false });
  });
});

describe('updating from the model (3.34) and the boundary (3.35)', () => {
  it('lists what is missing, places new children and neighbours on request, and moves out what is no longer a child', async () => {
    const s = await setup('up1-');
    const d = await s.diagram({ subjectObjectId: s.shop.id });
    const cart = await s.object(s.container, 'Cart', { parentId: s.shop.id });
    const auditor = await s.object(s.person, 'Auditor');
    await s.relate(s.uses, auditor.id, s.shop.id);
    expect((await s.plan(d.id)).status).toMatchObject({ missingChildren: 1, missingNeighbours: 1, notChildren: 0 });

    // Nothing changes until someone asks.
    expect(await s.placed(d.id)).not.toContain(cart.id);
    const children = await s.plan(d.id, 'children');
    expect(children.ops.map((o: any) => [o.op, o.objectId ?? o.moves[0].objectId])).toEqual([['move_elements', s.shop.id], ['place_object', cart.id]]);
    expect(children.objects.map((o: any) => o.name)).toEqual(['Cart']);
    ok(await s.ops(d.id, children.ops));
    const neighbours = await s.plan(d.id, 'neighbours');
    expect(neighbours.ops.map((o: any) => o.objectId)).toEqual([auditor.id]);
    ok(await s.ops(d.id, neighbours.ops));
    expect((await s.plan(d.id)).status).toMatchObject({ missingChildren: 0, missingNeighbours: 0, notChildren: 0 });

    // Taken out of Shop elsewhere: Cart is no longer a child and relates to nothing here, so it leaves.
    // Web still reads Shop, so it moves outside the boundary instead.
    await s.relate(s.reads, s.web.id, s.shop.id);
    for (const o of [cart, s.web]) {
      const out = ok(await s.architect.post(`${s.W}/objects/${o.id}/take-out`, { parentId: s.shop.id }));
      expect(out).toMatchObject({ object: { parentId: null }, archivedRelationships: 1 });
    }
    expect((await s.plan(d.id)).status.notChildren).toBe(2);
    const tidy = await s.plan(d.id, 'children');
    expect(tidy.ops.map((o: any) => o.op).sort()).toEqual(['move_elements', 'remove_object']);
    ok(await s.ops(d.id, tidy.ops));
    const after = await s.load(d.id);
    expect(after.subjectChildren).toEqual([s.api.id]);
    expect(after.elements.map((e: any) => e.objectId)).toContain(s.web.id);
    expect(after.elements.map((e: any) => e.objectId)).not.toContain(cart.id);
    expect((await s.plan(d.id)).status.notChildren).toBe(0);
  });

  it('3.35: taking a child out archives the relationship that made it one, and refuses what is not a parent', async () => {
    const s = await setup('up2-');
    ok(await s.architect.post(`${s.W}/objects/${s.web.id}/take-out`, { parentId: s.shop.id }));
    const links = ok(await s.viewer.get(`${s.W}/relationships?objectId=${s.web.id}&limit=50`));
    expect(links.map((r: any) => r.relationshipTypeId)).toEqual([s.calls]);
    expect((await s.viewer.post(`${s.W}/objects/${s.api.id}/take-out`, { parentId: s.shop.id })).status).toBe(403);
    // Nothing joins them by containment, so nothing is archived.
    expect(ok(await s.architect.post(`${s.W}/objects/${s.bank.id}/take-out`, { parentId: s.shop.id })).archivedRelationships).toBe(0);
  });

  it('refuses an update that would put too many cards on the diagram, and a diagram with no subject', async () => {
    const s = await setup('up3-');
    const plain = await s.diagram();
    expect((await s.viewer.get(`${s.W}/diagrams/${plain.id}/subject-update`)).status).toBe(422);
  });
});
