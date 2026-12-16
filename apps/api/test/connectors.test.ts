import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

/** Applications exchange data through interfaces, which are drawn as connectors (1.20). */
async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const type = async (name: string, more: object = {}) => ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...more }), 201).id as string;
  const app = await type('Application');
  const iface = await type('Interface');
  const api = await type('API', { parentTypeId: iface });
  const data = await type('Data Object');
  const rel = async (name: string, a: string, b: string, more: object = {}) =>
    ok(await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} inverse`, sourceTypeId: a, targetTypeId: b, ...more }), 201).id as string;
  const provides = await rel('provides', app, iface, { cardinality: 'one_to_many' });
  const consumes = await rel('consumes', app, iface);
  const transfers = await rel('transfers', iface, data);
  ok(await s.admin.patch(`${s.M}/object-types/${iface}`, { connector: { providerRelationshipTypeId: provides, consumerRelationshipTypeId: consumes } }));
  const flow = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Data flow', objectTypeIds: [app, iface, data] }), 201).id as string;
  const appsOnly = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Apps only', objectTypeIds: [app] }), 201).id as string;
  const object = async (objectTypeId: string, name: string) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name }), 201).id as string;
  const relate = async (relationshipTypeId: string, sourceId: string, targetId: string) => ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId }), 201).id as string;
  const diagram = async (diagramTypeId = flow, body: object = {}) => ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId, ...body }), 201).id as string;
  const ops = (id: string, list: object[]) => s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: list });
  const load = async (id: string) => ok(await s.viewer.get(`${s.W}/diagrams/${id}`));
  const connector = async (name: string, providerId: string, consumerId: string, objectTypeId = iface) =>
    ok(await s.architect.post(`${s.W}/connectors`, { objectTypeId, name, providerId, consumerId }), 201);
  return { ...s, app, iface, api, data, provides, consumes, transfers, flow, appsOnly, object, relate, diagram, ops, load, connector };
}
const place = (objectId: string, x = 0, y = 0) => ({ op: 'place_object', objectId, x, y });

describe('1.20: drawing a type as a connector', () => {
  it('needs two different relationship types joining it to another type, the provider allowing one per connector', async () => {
    const s = await setup('k1-');
    const patch = (id: string, connector: object | null) => s.admin.patch(`${s.M}/object-types/${id}`, { connector });
    const same = await patch(s.data, { providerRelationshipTypeId: s.transfers, consumerRelationshipTypeId: s.transfers });
    expect(same.status).toBe(422);
    // provides does not touch Data Object at all.
    expect((await patch(s.data, { providerRelationshipTypeId: s.provides, consumerRelationshipTypeId: s.transfers })).body.message).toContain('must join Data Object');
    // consumes allows many applications per interface, so it cannot be the provider end.
    const two = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Contract', pluralName: 'Contracts' }), 201).id;
    const a = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'signs', inverseName: 'is signed by', sourceTypeId: s.app, targetTypeId: two }), 201).id;
    const b = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'benefits', inverseName: 'benefits from', sourceTypeId: s.app, targetTypeId: two }), 201).id;
    expect((await patch(two, { providerRelationshipTypeId: a, consumerRelationshipTypeId: b })).body.message).toContain('only one provider');
    expect((await s.architect.patch(`${s.M}/object-types/${s.iface}`, { connector: null })).status).toBe(403);
  });

  it('is inherited by subtypes, keeps the relationship types it names, and survives export and import', async () => {
    const s = await setup('k2-');
    const m = ok(await s.viewer.get(s.M));
    expect(m.objectTypes.find((x: any) => x.id === s.iface).connector).toEqual({ providerRelationshipTypeId: s.provides, consumerRelationshipTypeId: s.consumes });
    // The subtype has none of its own, and cannot set one while its parent has one.
    expect(m.objectTypes.find((x: any) => x.id === s.api).connector).toBeNull();
    expect((await s.admin.patch(`${s.M}/object-types/${s.api}`, { connector: { providerRelationshipTypeId: s.provides, consumerRelationshipTypeId: s.consumes } })).body.message).toContain('inherited from Interface');
    expect((await s.admin.del(`${s.M}/relationship-types/${s.consumes}`)).body.message).toContain('draws as a connector');
    expect((await s.admin.patch(`${s.M}/relationship-types/${s.provides}`, { cardinality: 'many_to_many' })).status).toBe(409);

    // Bundling parallel lines is a setting of the relationship type, off unless turned on.
    expect(ok(await s.viewer.get(s.M)).relationshipTypes.find((r: any) => r.id === s.consumes).bundle).toBe(false);
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.consumes}`, { bundle: true }));
    const doc = ok(await s.admin.get(`${s.M}/export?format=json`));
    expect(doc.relationshipTypes.find((r: any) => r.name === 'consumes').bundle).toBe(true);
    expect(doc.objectTypes.find((x: any) => x.name === 'Interface').connector).toEqual({ provider: 'provides', consumer: 'consumes' });
    const fresh = await seedOrg(t, 'k2b-');
    ok(await fresh.admin.post(`${fresh.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
    const imported = ok(await fresh.viewer.get(fresh.M));
    const iface = imported.objectTypes.find((x: any) => x.name === 'Interface');
    expect(imported.relationshipTypes.find((r: any) => r.id === iface.connector.providerRelationshipTypeId).name).toBe('provides');
    expect(imported.relationshipTypes.find((r: any) => r.id === iface.connector.consumerRelationshipTypeId).bundle).toBe(true);
  });
});

describe('3.24: connecting through a connector', () => {
  it('creates the object with both relationships, and draws it as a line once both ends are placed', async () => {
    const s = await setup('k3-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const made = await s.connector('Orders API', crm, erp);
    expect(made.relationships).toHaveLength(2);
    expect(made.line).toMatchObject({ objectId: made.object.id, sourceId: crm, targetId: erp });

    const d = await s.diagram();
    ok(await s.ops(d, [place(crm)]));
    const second = ok(await s.ops(d, [place(erp, 400)]));
    expect(second.addedConnectors).toEqual([made.line]);
    expect(second.connectorObjects.map((o: any) => o.name)).toEqual(['Orders API']);
    const full = await s.load(d);
    expect(full.connectors).toEqual([made.line]);
    expect(full.elements.map((e: any) => e.objectId).sort()).toEqual([crm, erp].sort());

    // Once drawn, it is no longer offered as something to add.
    const addable = ok(await s.viewer.post(`${s.W}/objects/query`, { addableToDiagramId: d, limit: 100 }));
    expect(addable.items.map((o: any) => o.name)).not.toContain('Orders API');

    // The interface itself cannot be placed as a card.
    const card = await s.ops(d, [place(made.object.id)]);
    expect(card.status).toBe(422);
    expect(card.body.message).toContain('drawn as lines');
  });

  it('removing a line or an end is undone by its inverse, and a diagram type without the connector type draws none', async () => {
    const s = await setup('k4-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const { line } = await s.connector('Orders API', crm, erp);
    const d = await s.diagram();
    ok(await s.ops(d, [place(crm), place(erp, 400)]));

    const removed = ok(await s.ops(d, [{ op: 'remove_connector', relationshipId: line.id }]));
    expect((await s.load(d)).connectors).toEqual([]);
    ok(await s.ops(d, removed.inverse));
    expect((await s.load(d)).connectors).toEqual([line]);

    const gone = ok(await s.ops(d, [{ op: 'remove_object', objectId: erp }]));
    expect((await s.load(d)).connectors).toEqual([]);
    ok(await s.ops(d, gone.inverse));
    expect((await s.load(d)).connectors).toEqual([line]);

    const plain = await s.diagram(s.appsOnly);
    const placed = ok(await s.ops(plain, [place(crm), place(erp, 400)]));
    expect(placed.addedConnectors).toEqual([]);
    expect((await s.ops(plain, [{ op: 'place_connector', relationshipId: line.id }])).status).toBe(422);
  });

  it('offers, each way round, what already joins the two, what the provider has that the other does not use, and new ones', async () => {
    const s = await setup('k5-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const joined = await s.connector('Orders API', crm, erp);
    const other = await s.object(s.app, 'Billing');
    const spare = await s.connector('Customer feed', crm, other);
    const d = await s.diagram();
    ok(await s.ops(d, [place(crm), place(erp, 400)]));

    const options = ok(await s.viewer.get(`${s.W}/diagrams/${d}/connector-options?sourceId=${crm}&targetId=${erp}`));
    expect(options.directions.map((x: any) => [x.providerId, x.consumerId])).toEqual([[crm, erp], [erp, crm]]);
    const [forward, backward] = options.directions;
    expect(forward.existing).toEqual([{ line: joined.line, object: expect.objectContaining({ name: 'Orders API' }), shown: true }]);
    expect(forward.available.map((o: any) => o.name)).toEqual(['Customer feed']);
    // A new one can be an Interface or an API, its subtype.
    expect(forward.choices[0].creatableTypeIds.sort()).toEqual([s.iface, s.api].sort());
    expect(backward.existing).toEqual([]);

    // Reusing one adds the consumer, and its line is placed like any other.
    const r = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.consumes, sourceId: erp, targetId: spare.object.id }), 201);
    ok(await s.ops(d, [{ op: 'place_connector', relationshipId: r.id }]));
    expect((await s.load(d)).connectors.map((l: any) => l.objectId).sort()).toEqual([joined.object.id, spare.object.id].sort());
  });

  it('3.27: stopping a consumer or deleting the connector removes its lines, and restoring brings them back', async () => {
    const s = await setup('k6-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const billing = await s.object(s.app, 'Billing');
    const { object, line } = await s.connector('Orders API', crm, erp);
    const second = await s.relate(s.consumes, billing, object.id);
    const d = await s.diagram();
    ok(await s.ops(d, [place(crm), place(erp, 400), place(billing, 400, 300)]));
    expect((await s.load(d)).connectors).toHaveLength(2);

    ok(await s.architect.del(`${s.W}/relationships/${second}`), 204);
    expect((await s.load(d)).connectors).toEqual([line]);
    ok(await s.architect.del(`${s.W}/objects/${object.id}`), 204);
    expect((await s.load(d)).connectors).toEqual([]);
    const archive = ok(await s.admin.get(`${s.W}/archive`));
    ok(await s.admin.post(`${s.W}/archive/${archive.items.find((x: any) => x.label === 'Orders API').id}/restore`), 204);
    expect((await s.load(d)).connectors).toEqual([line]);
  });
});

describe('3.25 and 3.26: exploding and placing a connector', () => {
  it('explodes into a diagram of the same type with the connector as a card, and opens that one afterwards', async () => {
    const s = await setup('k7-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const { object } = await s.connector('Orders API', crm, erp);
    await s.connector('Stock feed', crm, erp);
    const orders = await s.object(s.data, 'Orders');
    await s.relate(s.transfers, object.id, orders);
    const d = await s.diagram();
    expect((await s.viewer.post(`${s.W}/diagrams/${d}/explode`, { objectId: object.id })).status).toBe(403);

    // Asked first, it names the type it would create and creates nothing, so types can be left out (3.31).
    expect(ok(await s.architect.post(`${s.W}/diagrams/${d}/explode`, { objectId: object.id, ask: true }))).toEqual({ id: null, created: false, diagramTypeId: s.flow });
    const made = ok(await s.architect.post(`${s.W}/diagrams/${d}/explode`, { objectId: object.id }), 201);
    const full = await s.load(made.id);
    expect(full.diagram).toMatchObject({ name: 'Orders API', diagramTypeId: s.flow, subjectObjectId: object.id });
    expect(full.elements.map((e: any) => e.objectId).sort()).toEqual([object.id, crm, erp, orders].sort());
    // The provider sits left of the connector, and the consumer right of it.
    const x = Object.fromEntries(full.elements.map((e: any) => [e.objectId, e.x]));
    expect(x[crm]).toBeLessThan(x[object.id]);
    expect(x[erp]).toBeGreaterThan(x[object.id]);
    // As the subject it is a card with ordinary relationships, not a line, and other connectors between its ends are left out.
    expect(full.connectors).toEqual([]);
    expect(full.relationships).toHaveLength(3);

    const again = ok(await s.architect.post(`${s.W}/diagrams/${d}/explode`, { objectId: object.id }));
    expect(again).toEqual({ id: made.id, created: false });
  });

  it('3.25, 3.31: explodes leaving out the object types chosen, though never its children', async () => {
    const s = await setup('k7b-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const { object } = await s.connector('Orders API', crm, erp);
    const orders = await s.object(s.data, 'Orders');
    await s.relate(s.transfers, object.id, orders);
    const d = await s.diagram();
    // Orders is a child, through a relationship type with containment on, so it is placed whatever is left out.
    const made = ok(await s.architect.post(`${s.W}/diagrams/${d}/explode`, { objectId: object.id, excludeObjectTypeIds: [s.app, s.data] }), 201);
    expect((await s.load(made.id)).elements.map((e: any) => e.objectId).sort()).toEqual([object.id, orders].sort());
  });

  it('gives the ends to place for a connector added from search', async () => {
    const s = await setup('k8-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const { object, line } = await s.connector('Orders API', crm, erp);
    const d = await s.diagram();
    const ends = ok(await s.viewer.get(`${s.W}/diagrams/${d}/connector-ends?objectId=${object.id}`));
    expect(ends.lines).toEqual([line]);
    expect(ends.objects.map((o: any) => o.name)).toEqual(['CRM', 'ERP']);
    const plain = await s.diagram(s.appsOnly);
    expect((await s.viewer.get(`${s.W}/diagrams/${plain}/connector-ends?objectId=${object.id}`)).status).toBe(422);
  });
});

describe('3.38: drawing a connector as a card on one diagram', () => {
  it('switches its lines for one card with its relationships to what is there, undone and redone as one step, and back again', async () => {
    const s = await setup('k38a-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const billing = await s.object(s.app, 'Billing');
    const order = await s.object(s.data, 'Order');
    const { object, line } = await s.connector('Orders API', crm, erp);
    const toBilling = await s.relate(s.consumes, billing, object.id);
    const transfers = await s.relate(s.transfers, object.id, order);
    const d = await s.diagram();
    const other = await s.diagram();
    ok(await s.ops(d, [place(crm), place(erp, 400), place(order, 200, 300)]));
    ok(await s.ops(other, [place(crm), place(erp, 400)]));

    const switched = ok(await s.ops(d, [
      { op: 'remove_connector', relationshipId: line.id },
      { op: 'update_settings', settings: { cards: [object.id] } },
      place(object.id, 200, 0),
    ]));
    const asCard = await s.load(d);
    expect(asCard.connectors).toEqual([]);
    expect(asCard.objects.map((o: any) => o.name).sort()).toEqual(['CRM', 'ERP', 'Order', 'Orders API']);
    expect(asCard.diagram.settings.cards).toEqual([object.id]);
    // Its provider, its consumer here and what it transfers are joined to it, and a consumer not on the diagram is not added.
    const drawn = asCard.relationships.map((r: any) => r.id);
    expect(drawn).toContain(transfers);
    expect(drawn).not.toContain(toBilling);
    expect(asCard.relationships.filter((r: any) => r.sourceId === crm || r.sourceId === erp)).toHaveLength(2);
    expect(asCard.elements.map((e: any) => e.objectId)).not.toContain(billing);
    // Only on this diagram.
    expect((await s.load(other)).connectors).toEqual([line]);
    // A line is not drawn for it while it is a card here.
    const refused = await s.ops(d, [{ op: 'place_connector', relationshipId: line.id }]);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('drawn as a card');

    const undone = ok(await s.ops(d, switched.inverse));
    const back = await s.load(d);
    expect(back.connectors).toEqual([line]);
    expect(back.elements.map((e: any) => e.objectId)).not.toContain(object.id);
    expect(back.diagram.settings.cards).toEqual([]);
    ok(await s.ops(d, undone.inverse));
    expect((await s.load(d)).diagram.settings.cards).toEqual([object.id]);

    // Drawn as a connector again: the lines it would draw, to the objects here.
    const ends = ok(await s.viewer.get(`${s.W}/diagrams/${d}/connector-ends?objectId=${object.id}`));
    expect(ends.lines.map((l: any) => l.id).sort()).toEqual([line.id, toBilling].sort());
    ok(await s.ops(d, [
      { op: 'remove_object', objectId: object.id },
      { op: 'update_settings', settings: { cards: [] } },
      { op: 'place_connector', relationshipId: line.id },
    ]));
    const lines = await s.load(d);
    expect(lines.connectors).toEqual([line]);
    expect(lines.objects.map((o: any) => o.name).sort()).toEqual(['CRM', 'ERP', 'Order']);
    expect(lines.relationships).toEqual([]);
  });

  it('lets more of that type be added as cards, offered by Show related, but only once marked', async () => {
    const s = await setup('k38b-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const orders = (await s.connector('Orders API', crm, erp)).object.id as string;
    const stock = (await s.connector('Stock API', crm, erp)).object.id as string;
    const d = await s.diagram();
    ok(await s.ops(d, [place(crm), place(erp, 400)]));
    const before = ok(await s.viewer.get(`${s.W}/diagrams/${d}/related?objectId=${crm}`));
    expect(before.objects.map((o: any) => o.name)).toEqual(['ERP']);

    ok(await s.ops(d, [{ op: 'update_settings', settings: { cards: [orders] } }, place(orders, 200)]));
    const after = ok(await s.viewer.get(`${s.W}/diagrams/${d}/related?objectId=${crm}`));
    expect(after.objects.map((o: any) => o.name).sort()).toEqual(['ERP', 'Orders API', 'Stock API']);
    // Its lines are still lines until it is placed as a card, which the batch marks.
    expect((await s.ops(d, [place(stock, 200, 200)])).status).toBe(422);
    ok(await s.ops(d, [{ op: 'update_settings', settings: { cards: [orders, stock] } }, place(stock, 200, 200)]));
    const full = await s.load(d);
    expect(full.connectors).toEqual([]);
    expect(full.objects.map((o: any) => o.name).sort()).toEqual(['CRM', 'ERP', 'Orders API', 'Stock API']);
    // Joining CRM to ERP through a connector offers none drawn as cards here.
    const options = ok(await s.viewer.get(`${s.W}/diagrams/${d}/connector-options?sourceId=${crm}&targetId=${erp}`));
    for (const dir of options.directions) {
      expect(dir.existing).toEqual([]);
      expect(dir.available).toEqual([]);
    }
  });
});

describe('2.18: connections through a connector', () => {
  it('count as one hop in dependencies, impact analysis, the explorer, Show related and matrices', async () => {
    const s = await setup('k9-');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const { object, line } = await s.connector('Orders API', crm, erp);

    const deps = ok(await s.viewer.get(`${s.W}/objects/${crm}/dependencies`));
    const derived = deps.find((g: any) => g.derived);
    expect(derived).toMatchObject({ relationshipTypeId: s.iface, direction: 'outgoing', count: 1 });
    expect(derived.items[0]).toMatchObject({ object: { id: erp, name: 'ERP' }, via: { id: object.id, name: 'Orders API' } });

    const reach = ok(await s.viewer.post(`${s.W}/objects/${crm}/reach`, { hops: 1, direction: 'outgoing' }));
    const found = reach.groups.flatMap((g: any) => g.items).find((i: any) => i.id === erp);
    expect(found.hops).toBe(1);
    const onlyOthers = ok(await s.viewer.post(`${s.W}/objects/${crm}/reach`, { hops: 1, direction: 'outgoing', relationshipTypeIds: [s.transfers] }));
    expect(onlyOthers.total).toBe(0);

    const around = ok(await s.viewer.get(`${s.W}/objects/${erp}/neighbours`));
    expect(around.relationships.find((r: any) => r.derived)).toMatchObject({ id: `derived:${line.id}`, relationshipTypeId: s.iface, sourceId: crm, targetId: erp, viaObjectId: object.id });

    const d = await s.diagram();
    ok(await s.ops(d, [place(crm)]));
    const related = ok(await s.viewer.get(`${s.W}/diagrams/${d}/related?objectId=${crm}`));
    expect(related.objects.map((o: any) => o.name)).toEqual(['ERP']);
    expect(related.connectors).toEqual([line]);

    const matrixType = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Apps matrix', renderer: 'matrix', objectTypeIds: [s.app] }), 201).id;
    const matrix = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'M', diagramTypeId: matrixType, matrix: { rowTypeId: s.app, columnTypeId: s.app } }), 201);
    const cells = ok(await s.viewer.get(`${s.W}/diagrams/${matrix.id}/matrix`));
    expect(cells.options.find((o: any) => o.derived)).toMatchObject({ relationshipTypeId: s.iface, label: 'connects via Interface to' });
    expect(cells.cells).toEqual([{ relationshipId: `derived:${line.id}`, relationshipTypeId: s.iface, rowId: crm, columnId: erp, from: 'row', viaObjectId: object.id, viaName: 'Orders API' }]);

    // Beneath a collapsed parent, it is gathered with the rest (3.42).
    const partOf = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'is made of', inverseName: 'is part of', sourceTypeId: s.app, targetTypeId: s.app }), 201).id;
    const suite = await s.object(s.app, 'Suite');
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: partOf, sourceId: suite, targetId: crm }), 201);
    const rolled = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'R', diagramTypeId: matrixType, matrix: { rowTypeId: s.app, columnTypeId: s.app, relationshipTypeIds: [s.iface], rowTree: { relationshipTypeId: partOf, parentIsSource: true } } }), 201);
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${rolled.id}/matrix`)).gathered).toEqual([{ rowId: suite, columnId: erp, relationshipTypeId: s.iface, from: 'row', count: 1 }]);
    const held = ok(await s.viewer.post(`${s.W}/diagrams/${rolled.id}/matrix/cell`, { rowId: suite, columnId: erp, rowCollapsed: true, columnCollapsed: false }));
    expect(held).toMatchObject({ total: 1, items: [{ row: { name: 'CRM' }, column: { name: 'ERP' }, viaName: 'Orders API' }] });
  });

  it('roll up from children, traced to the child', async () => {
    const s = await setup('k10-');
    const container = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Platform', pluralName: 'Platforms' }), 201).id;
    const hosts = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'hosts', inverseName: 'runs on', sourceTypeId: container, targetTypeId: s.app }), 201).id;
    expect(hosts).toBeTruthy();
    const platform = await s.object(container, 'Core');
    const crm = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'CRM', parentId: platform }), 201).id;
    const erp = await s.object(s.app, 'ERP');
    await s.connector('Orders API', crm, erp);
    const up = ok(await s.viewer.get(`${s.W}/objects/${platform}/rollup`));
    const row = up.find((r: any) => r.relationshipTypeId === s.iface);
    expect(row).toMatchObject({ direction: 'outgoing', count: 1, other: { id: erp }, originals: [{ childId: crm, childName: 'CRM' }] });
  });
});
