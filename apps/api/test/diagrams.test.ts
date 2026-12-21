import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/db.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

/** An organisation that relates to applications, which run on technologies. Sites are unconnected. */
async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const type = async (name: string) => ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s` }), 201).id as string;
  const orgType = await type('Organisation');
  const app = await type('Application');
  const tech = await type('Technology');
  const site = await type('Site');
  const rel = async (name: string, a: string, b: string) => ok(await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} inverse`, sourceTypeId: a, targetTypeId: b }), 201).id as string;
  const uses = await rel('uses', orgType, app);
  const runsOn = await rel('runs on', app, tech);
  const other = await rel('other', app, tech);
  const dt = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Landscape', objectTypeIds: [orgType, app, tech] }), 201).id as string;
  const object = async (objectTypeId: string, name: string) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name }), 201).id as string;
  const relate = async (relationshipTypeId: string, sourceId: string, targetId: string) => ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId }), 201).id as string;
  const diagram = async (body: object = {}) => ok(await s.architect.post(`${s.W}/diagrams`, { name: 'D', diagramTypeId: dt, ...body }), 201);
  const ops = (id: string, list: object[]) => s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: list });
  const load = async (id: string) => ok(await s.viewer.get(`${s.W}/diagrams/${id}`));
  return { ...s, orgType, app, tech, site, uses, runsOn, other, dt, object, relate, diagram, ops, load };
}
const place = (objectId: string, x = 0, y = 0) => ({ op: 'place_object', objectId, x, y });

describe('creating diagrams', () => {
  it('3.1, 3.31 and 18.4: creates a scoped diagram holding only its subject\'s boundary, and emits diagram.created once', async () => {
    const s = await setup('c-');
    const subject = await s.object(s.orgType, 'B&Q');
    const d = await s.diagram({ subjectObjectId: subject });
    const full = await s.load(d.id);
    expect(full.elements.map((e: any) => e.objectId)).toEqual([subject]);
    expect(full.subject.name).toBe('B&Q');
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=diagram.created`));
    expect(events.map((e: any) => e.item.id)).toEqual([d.id]);
    expect(events[0].item.state.name).toBe('D');
    expect((await s.load((await s.diagram()).id)).elements).toEqual([]);
  });

  it('refuses unknown types, subjects from elsewhere, and matrices with no axes', async () => {
    const s = await setup('c2-');
    const other = await setup('c3-');
    const foreign = await other.object(other.orgType, 'Theirs');
    const body = { name: 'X', diagramTypeId: s.dt };
    expect((await s.architect.post(`${s.W}/diagrams`, { ...body, subjectObjectId: foreign })).status).toBe(422);
    expect((await s.architect.post(`${s.W}/diagrams`, { ...body, diagramTypeId: other.dt })).status).toBe(422);
    const matrix = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'M', renderer: 'matrix' }), 201);
    expect((await s.architect.post(`${s.W}/diagrams`, { ...body, diagramTypeId: matrix.id })).status).toBe(422);
    expect((await s.viewer.post(`${s.W}/diagrams`, body)).status).toBe(403);
  });
});

describe('what may be placed', () => {
  it('3.2: without a subject, the diagram type decides', async () => {
    const s = await setup('p-');
    const d = await s.diagram();
    const site = await s.object(s.site, 'Depot');
    const r = await s.ops(d.id, [place(site)]);
    expect(r.status).toBe(422);
    expect(r.body.message).toBe('Landscape diagrams cannot show Site objects');
    ok(await s.ops(d.id, [place(await s.object(s.tech, 'Postgres'))]));
  });

  it('3.19: with a subject, only what the metamodel connects can be placed', async () => {
    const s = await setup('p2-');
    const subject = await s.object(s.orgType, 'B&Q');
    const d = await s.diagram({ subjectObjectId: subject });
    const tech = await s.object(s.tech, 'Postgres');
    const app = await s.object(s.app, 'CRM');

    const refused = await s.ops(d.id, [place(tech)]);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain('Nothing here connects to them');
    ok(await s.ops(d.id, [place(app)]));
    // With the application on the canvas, its technology becomes valid, as in the architecture's example.
    ok(await s.ops(d.id, [place(tech, 300)]));
    // The subject is there already, as the boundary (3.31).
    expect((await s.load(d.id)).elements.map((e: any) => e.objectId)).toContain(subject);
  });

  it('refuses other tenants objects and duplicates', async () => {
    const s = await setup('p3-');
    const other = await setup('p4-');
    const d = await s.diagram();
    const app = await s.object(s.app, 'CRM');
    expect((await s.ops(d.id, [place(await other.object(other.app, 'X'))])).status).toBe(422);
    ok(await s.ops(d.id, [place(app)]));
    expect((await s.ops(d.id, [place(app)])).status).toBe(409);
  });

  it('applies a batch completely or not at all', async () => {
    const s = await setup('p5-');
    const d = await s.diagram();
    const app = await s.object(s.app, 'CRM');
    const site = await s.object(s.site, 'Depot');
    expect((await s.ops(d.id, [place(app), place(site)])).status).toBe(422);
    const full = await s.load(d.id);
    expect(full.elements).toEqual([]);
    expect(full.diagram.version).toBe(0);
  });

  it('rejects nonsense coordinates', async () => {
    const s = await setup('p6-');
    const d = await s.diagram();
    const app = await s.object(s.app, 'CRM');
    expect((await s.ops(d.id, [place(app, 1e12)])).status).toBe(400);
    expect((await s.ops(d.id, [{ ...place(app), width: 1 }])).status).toBe(400);
    expect((await s.ops(d.id, [{ op: 'nope' }])).status).toBe(400);
  });
});

describe('layout belongs to the diagram', () => {
  it('3.12 and 2.12: positions are per diagram, and removing leaves the model and other diagrams alone', async () => {
    const s = await setup('l-');
    const app = await s.object(s.app, 'CRM');
    const a = await s.diagram();
    const b = await s.diagram({ name: 'B' });
    ok(await s.ops(a.id, [place(app, 10, 20)]));
    ok(await s.ops(b.id, [place(app, 500, 600)]));
    ok(await s.ops(a.id, [{ op: 'move_elements', moves: [{ objectId: app, x: 40, y: 80, width: 300 }] }]));
    const fa = await s.load(a.id);
    expect(fa.elements[0]).toMatchObject({ x: 40, y: 80, width: 300 });
    expect((await s.load(b.id)).elements[0]).toMatchObject({ x: 500, y: 600 });

    ok(await s.ops(a.id, [{ op: 'remove_object', objectId: app }]));
    expect((await s.load(a.id)).elements).toEqual([]);
    expect((await s.load(b.id)).elements).toHaveLength(1);
    expect((await s.viewer.get(`${s.W}/objects/${app}`)).status).toBe(200);
  });

  it('2.4: an edit shows on every diagram that holds the object', async () => {
    const s = await setup('l2-');
    const app = await s.object(s.app, 'CRM');
    const a = await s.diagram();
    const b = await s.diagram({ name: 'B' });
    ok(await s.ops(a.id, [place(app)]));
    ok(await s.ops(b.id, [place(app)]));
    ok(await s.architect.patch(`${s.W}/objects/${app}`, { version: 1, name: 'CRM 2' }));
    expect((await s.load(a.id)).objects[0].name).toBe('CRM 2');
    expect((await s.load(b.id)).objects[0].name).toBe('CRM 2');
  });
});

describe('relationships on the canvas', () => {
  it('3.4: placing an object shows the relationships it has with what is on the diagram, and no creation events (18.8)', async () => {
    const s = await setup('e-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const shown = await s.relate(s.runsOn, app, tech);
    const second = await s.relate(s.other, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app)]));
    const before = ok(await s.admin.get(`/api/orgs/${s.org}/events`)).length;
    const r = ok(await s.ops(d.id, [place(tech, 300)]));
    expect(r.addedRelationships.map((x: any) => x.id).sort()).toEqual([shown, second].sort());
    expect((await s.load(d.id)).relationships.map((x: any) => x.id).sort()).toEqual([shown, second].sort());
    expect(ok(await s.admin.get(`/api/orgs/${s.org}/events`)).length).toBe(before);
  });

  it('1.9: a relationship type added later can be drawn with no change to the diagram type', async () => {
    const s = await setup('e3-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    const added = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'added', inverseName: 'added by', sourceTypeId: s.app, targetTypeId: s.tech }), 201).id as string;
    const real = await s.relate(added, app, tech);
    ok(await s.ops(d.id, [{ op: 'place_edge', relationshipId: real }]));
    expect((await s.load(d.id)).relationships.map((x: any) => x.id)).toEqual([real]);
  });

  it('1.9: the subject draws its relationships although the diagram type does not list its type', async () => {
    const s = await setup('e4-');
    const site = await s.object(s.site, 'Leeds');
    const app = await s.object(s.app, 'CRM');
    const at = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'hosts', inverseName: 'is at', sourceTypeId: s.site, targetTypeId: s.app }), 201).id as string;
    const real = await s.relate(at, site, app);
    // The subject and what it relates to are placed when the diagram is made (3.31).
    const d = await s.diagram({ subjectObjectId: site });
    const full = await s.load(d.id);
    expect(full.elements.map((e: any) => e.objectId).sort()).toEqual([site, app].sort());
    expect(full.relationships.map((x: any) => x.id)).toEqual([real]);
  });

  it('1.9: deleting a relationship type is not held up by diagram types', async () => {
    const s = await setup('e5-');
    await s.diagram();
    expect((await s.admin.del(`${s.M}/relationship-types/${s.other}`)).status).toBe(204);
  });

  it('3.5: reuses a model relationship, and refuses one whose objects are not on the diagram', async () => {
    const s = await setup('e2-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    const real = await s.relate(s.runsOn, app, tech);
    ok(await s.ops(d.id, [{ op: 'place_edge', relationshipId: real }]));
    expect((await s.ops(d.id, [{ op: 'place_edge', relationshipId: real }])).status).toBe(409);
    ok(await s.ops(d.id, [{ op: 'remove_edge', relationshipId: real }]));
    expect((await s.viewer.get(`${s.W}/relationships/${real}`)).status).toBe(200);
  });

  it('needs both objects on the diagram', async () => {
    const s = await setup('e3-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const real = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app)]));
    expect((await s.ops(d.id, [{ op: 'place_edge', relationshipId: real }])).status).toBe(422);
  });

  it('a removed relationship stays hidden on that diagram', async () => {
    const s = await setup('e4-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const real = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    ok(await s.ops(d.id, [{ op: 'remove_edge', relationshipId: real }]));
    ok(await s.ops(d.id, [{ op: 'move_elements', moves: [{ objectId: app, x: 5, y: 5 }] }]));
    expect((await s.load(d.id)).relationships).toEqual([]);
  });

  it('deleting a relationship removes it from the model and every diagram, with history', async () => {
    const s = await setup('e5-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const real = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    expect((await s.viewer.del(`${s.W}/relationships/${real}`)).status).toBe(403);
    expect((await s.architect.del(`${s.W}/relationships/${real}`)).status).toBe(204);
    expect((await s.load(d.id)).relationships).toEqual([]);
    expect((await s.viewer.get(`${s.W}/relationships/${real}`)).status).toBe(404);
  });
});

describe('undo', () => {
  it('N12: the returned inverse restores the exact previous state, and can be redone', async () => {
    const s = await setup('u-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const real = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app, 1, 2), place(tech, 300, 4)]));
    const snapshot = async () => {
      const f = await s.load(d.id);
      const sort = (a: any, b: any) => (a.objectId < b.objectId ? -1 : 1);
      return { elements: [...f.elements].sort(sort), edges: f.relationships.map((r: any) => r.id), settings: f.diagram.settings };
    };
    const start = await snapshot();
    expect(start.edges).toEqual([real]);

    for (const batch of [
      [{ op: 'move_elements', moves: [{ objectId: app, x: 99, y: 99, width: 400, height: 200 }, { objectId: tech, x: 7, y: 7 }] }],
      [{ op: 'remove_object', objectId: app }],
      [{ op: 'remove_edge', relationshipId: real }],
      [{ op: 'update_settings', settings: { lineShape: 'straight', gridSize: 40 } }],
      [{ op: 'set_line_end', line: real, end: 'source', position: 1.5 }, { op: 'set_line_end', line: real, end: 'target', position: 3.25 }],
      [{ op: 'set_line_label', line: real, position: 0.2 }],
      [{ op: 'move_elements', moves: [{ objectId: tech, x: 1, y: 1 }] }, { op: 'remove_object', objectId: tech }],
    ]) {
      const done = ok(await s.ops(d.id, batch));
      const changed = await snapshot();
      expect(changed).not.toEqual(start);
      const undone = ok(await s.ops(d.id, done.inverse));
      expect(await snapshot()).toEqual(start);
      ok(await s.ops(d.id, undone.inverse));
      expect(await snapshot()).toEqual(changed);
      ok(await s.ops(d.id, done.inverse));
      expect(await snapshot()).toEqual(start);
    }
  });

  it('3.29: fixes where each end of a line meets its card, one end at a time, and frees it again', async () => {
    const s = await setup('u3-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const real = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    const ends = async () => (await s.load(d.id)).diagram.settings.lineEnds;
    expect(await ends()).toEqual({});
    ok(await s.ops(d.id, [{ op: 'set_line_end', line: real, end: 'target', position: 0.5 }]));
    // Another person's change to the other end keeps this one, as each op changes only its own end.
    const other = ok(await s.ops(d.id, [{ op: 'set_line_end', line: real, end: 'source', position: 2 }]));
    expect(await ends()).toEqual({ [real]: { source: 2, target: 0.5 } });
    expect(other.inverse).toEqual([{ op: 'set_line_end', line: real, end: 'source', position: null }]);
    ok(await s.ops(d.id, [{ op: 'set_line_end', line: real, end: 'target', position: null }, { op: 'set_line_end', line: real, end: 'source', position: null }]));
    expect(await ends()).toEqual({});
    for (const position of [4, -0.1, 'top']) {
      expect((await s.admin.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'set_line_end', line: real, end: 'source', position }] })).status).toBe(400);
    }
    expect((await s.viewer.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'set_line_end', line: real, end: 'source', position: 1 }] })).status).toBe(403);
  });

  it('3.36: moves a line\'s label along it, keeps it apart from its ends, and puts it back at the middle', async () => {
    const s = await setup('u3l-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const real = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    const labels = async () => (await s.load(d.id)).diagram.settings.lineLabels;
    expect(await labels()).toEqual({});
    const moved = ok(await s.ops(d.id, [{ op: 'set_line_label', line: real, position: 0.2 }]));
    expect(moved.inverse).toEqual([{ op: 'set_line_label', line: real, position: null }]);
    ok(await s.ops(d.id, [{ op: 'set_line_end', line: real, end: 'source', position: 2 }]));
    expect(await labels()).toEqual({ [real]: 0.2 });
    expect((await s.load(d.id)).diagram.settings.lineEnds).toEqual({ [real]: { source: 2 } });
    const again = ok(await s.ops(d.id, [{ op: 'set_line_label', line: real, position: 0.7 }]));
    expect(again.inverse).toEqual([{ op: 'set_line_label', line: real, position: 0.2 }]);
    ok(await s.ops(d.id, [{ op: 'set_line_label', line: real, position: null }]));
    expect(await labels()).toEqual({});
    for (const position of [1.1, -0.1, 'middle']) {
      expect((await s.admin.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'set_line_label', line: real, position }] })).status).toBe(400);
    }
    expect((await s.viewer.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'set_line_label', line: real, position: 0.3 }] })).status).toBe(403);
  });

  it('3.41: chooses up to two attributes for one card on one diagram, undoes the choice, and goes back to the first two', async () => {
    const s = await setup('u341-');
    const app = await s.object(s.app, 'CRM');
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app)]));
    const chosen = async () => (await s.load(d.id)).diagram.settings.cardAttributes;
    expect(await chosen()).toEqual({});
    const set = ok(await s.ops(d.id, [{ op: 'set_card_attributes', objectId: app, keys: ['owner', 'tier'] }]));
    expect(set.inverse).toEqual([{ op: 'set_card_attributes', objectId: app, keys: null }]);
    expect(await chosen()).toEqual({ [app]: ['owner', 'tier'] });
    const again = ok(await s.ops(d.id, [{ op: 'set_card_attributes', objectId: app, keys: [] }]));
    expect(again.inverse).toEqual([{ op: 'set_card_attributes', objectId: app, keys: ['owner', 'tier'] }]);
    ok(await s.ops(d.id, [{ op: 'set_card_attributes', objectId: app, keys: null }]));
    expect(await chosen()).toEqual({});
    for (const keys of [['a', 'b', 'c'], ['a', 'a'], [''], 'owner']) {
      expect((await s.admin.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'set_card_attributes', objectId: app, keys }] })).status).toBe(400);
    }
    expect((await s.viewer.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'set_card_attributes', objectId: app, keys: ['owner'] }] })).status).toBe(403);
  });

  it('3.43: adds callouts to a card on one diagram, showing an attribute or a note, and moves, changes, undoes and deletes them', async () => {
    const s = await setup('u342-');
    const cost = ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Annual cost', type: 'number' }), 201);
    const steward = ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Steward', type: 'user' }), 201);
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app)]));
    const callouts = async () => (await s.load(d.id)).diagram.settings.callouts;
    expect(await callouts()).toEqual({});
    const a = randomUUID();
    const n = randomUUID();
    const attr = { objectId: app, attribute: cost.key, dx: 280, dy: 0 };
    const added = ok(await s.ops(d.id, [
      { op: 'set_callout', id: a, callout: attr },
      { op: 'set_callout', id: n, callout: { objectId: app, text: '  Retire in Q3 ', dx: 280, dy: 60 } },
    ]));
    expect(added.inverse).toEqual([{ op: 'set_callout', id: n, callout: null }, { op: 'set_callout', id: a, callout: null }]);
    const note = { objectId: app, text: 'Retire in Q3', dx: 280, dy: 60 };
    expect(await callouts()).toEqual({ [a]: attr, [n]: note });
    // A note is kept with the diagram, and is no part of the object.
    expect(JSON.stringify(ok(await s.viewer.get(`${s.W}/objects/${app}`)))).not.toContain('Retire');

    const moved = ok(await s.ops(d.id, [{ op: 'set_callout', id: a, callout: { ...attr, dx: 300, dy: -40 } }]));
    expect(moved.inverse).toEqual([{ op: 'set_callout', id: a, callout: attr }]);
    const changed = ok(await s.ops(d.id, [{ op: 'set_callout', id: n, callout: { objectId: app, text: 'Keep', dx: 280, dy: 60 } }]));
    expect(changed.inverse).toEqual([{ op: 'set_callout', id: n, callout: note }]);

    // Taking the card off keeps its callouts for when it comes back. None can be added meanwhile, but one there can change, as undo does.
    ok(await s.ops(d.id, [{ op: 'remove_object', objectId: app }]));
    expect(Object.keys(await callouts())).toHaveLength(2);
    expect((await s.ops(d.id, [{ op: 'set_callout', id: randomUUID(), callout: attr }])).status).toBe(422);
    ok(await s.ops(d.id, moved.inverse));
    ok(await s.ops(d.id, [place(app)]));

    const deleted = ok(await s.ops(d.id, [{ op: 'set_callout', id: a, callout: null }]));
    expect(deleted.inverse).toEqual([{ op: 'set_callout', id: a, callout: attr }]);
    expect(Object.keys(await callouts())).toEqual([n]);

    // Only an attribute the object has, and not a person or reference, on a card on the diagram, staying on its card.
    for (const callout of [
      { ...attr, attribute: steward.key }, { ...attr, attribute: 'nothing' }, { ...attr, objectId: tech }, { ...attr, objectId: randomUUID() },
    ]) {
      expect((await s.ops(d.id, [{ op: 'set_callout', id: randomUUID(), callout }])).status).toBe(422);
    }
    expect((await s.ops(d.id, [{ op: 'set_callout', id: n, callout: { ...note, objectId: tech } }])).status).toBe(422);
    for (const callout of [
      { ...attr, text: 'Both' }, { objectId: app, dx: 0, dy: 0 }, { ...note, text: '   ' }, { ...note, text: 'x'.repeat(501) }, { ...attr, dx: 'right' },
    ]) {
      expect((await s.ops(d.id, [{ op: 'set_callout', id: randomUUID(), callout }])).status).toBe(400);
    }
    expect((await s.viewer.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'set_callout', id: randomUUID(), callout: note }] })).status).toBe(403);
  });

    it('keeps a removed edge removed when an object is undone back', async () => {
    const s = await setup('u2-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const real = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    ok(await s.ops(d.id, [{ op: 'remove_edge', relationshipId: real }]));
    const removed = ok(await s.ops(d.id, [{ op: 'remove_object', objectId: app }]));
    ok(await s.ops(d.id, removed.inverse));
    expect((await s.load(d.id)).relationships).toEqual([]);
  });
});

describe('managing diagrams', () => {
  it('3.16: searches and sorts, with pinned diagrams first', async () => {
    const s = await setup('m-');
    const subject = await s.object(s.orgType, 'Zeta');
    const app = await s.object(s.app, 'CRM');
    const a = await s.diagram({ name: 'Alpha', description: 'first' });
    const b = await s.diagram({ name: 'Beta', subjectObjectId: subject });
    ok(await s.ops(a.id, [place(app)]));
    ok(await s.ops(a.id, [{ op: 'move_elements', moves: [{ objectId: app, x: 5, y: 5 }] }]));
    ok(await s.ops(a.id, [{ op: 'move_elements', moves: [{ objectId: app, x: 9, y: 9 }] }]));
    ok(await s.admin.post(`${s.W}/diagrams/${b.id}/ops`, { ops: [{ op: 'update_settings', settings: { gridSize: 10 } }] }));
    await s.viewer.post(`${s.W}/diagrams/${b.id}/view`);
    await s.viewer.post(`${s.W}/diagrams/${b.id}/view`);
    await s.viewer.post(`${s.W}/diagrams/${a.id}/view`);

    const names = async (q: string) => ok(await s.viewer.get(`${s.W}/diagrams?${q}`)).map((d: any) => d.name);
    expect(await names('sort=name')).toEqual(['Alpha', 'Beta']);
    expect(await names('sort=name&dir=desc')).toEqual(['Beta', 'Alpha']);
    expect(await names('sort=views&dir=desc')).toEqual(['Beta', 'Alpha']);
    expect(await names('sort=edits&dir=desc')).toEqual(['Alpha', 'Beta']);
    expect(await names('sort=contributors&dir=desc')).toEqual(['Beta', 'Alpha']);
    expect(await names('sort=subject')).toEqual(['Beta', 'Alpha']);
    expect(await names('sort=lastEdit&dir=desc')).toEqual(['Beta', 'Alpha']);
    expect(await names('q=first')).toEqual(['Alpha']);
    expect((await s.viewer.get(`${s.W}/diagrams?sort=evil`)).status).toBe(400);

    ok(await s.architect.patch(`${s.W}/diagrams/${a.id}`, { pinned: true }));
    expect(await names('sort=name&dir=desc')).toEqual(['Alpha', 'Beta']);
    const row = ok(await s.viewer.get(`${s.W}/diagrams?q=Beta`))[0];
    // Drawing the subject's boundary when it was made counts as an edit (3.31).
    expect(row).toMatchObject({ typeName: 'Landscape', subjectName: 'Zeta', views: 2, edits: 2 });
    expect(row.contributors).toEqual(['m-admin', 'm-architect']);
  });

  it('3.16: filters by subject type, object shown, domain, type, contributor and last edit, a page at a time', async () => {
    const s = await setup('mq-');
    const acme = await s.object(s.orgType, 'Acme');
    const crm = await s.object(s.app, 'CRM');
    const erp = await s.object(s.app, 'ERP');
    const postgres = await s.object(s.tech, 'Postgres');
    await s.relate(s.runsOn, crm, postgres);
    const domain = ok(await s.admin.post(`${s.W}/domains`, { name: 'Finance' }), 201).id as string;
    const general = await s.diagram({ name: 'General', domainId: domain });
    const aboutAcme = await s.diagram({ name: 'About Acme', subjectObjectId: acme });
    await s.diagram({ name: 'About CRM', subjectObjectId: crm });
    await s.diagram({ name: 'About ERP', subjectObjectId: erp });
    ok(await s.ops(general.id, [place(postgres)]));
    // Only the admin has edited this one.
    ok(await s.admin.post(`${s.W}/diagrams/${aboutAcme.id}/ops`, { ops: [{ op: 'update_settings', settings: { gridSize: 10 } }] }));
    ok(await s.admin.post(`${s.W}/diagrams`, { name: 'Admin only', diagramTypeId: s.dt }), 201);

    const query = async (body: object, who = s.viewer) => ok(await who.post(`${s.W}/diagrams/query`, body));
    const names = async (body: object, who = s.viewer) => (await query(body, who)).items.map((d: any) => d.name);
    expect(await query({})).toMatchObject({ total: 5 });
    // The tree narrows by the subject's type, and a relationship narrows that type to subjects that have one.
    expect(await names({ objectTypeIds: [s.app] })).toEqual(['About CRM', 'About ERP']);
    expect(await names({ objectTypeIds: [s.app], typeRelationships: [{ objectTypeId: s.app, relationshipTypeIds: [s.runsOn] }] })).toEqual(['About CRM']);
    expect(await names({ typeRelationships: [{ objectTypeId: s.app, relationshipTypeIds: [s.runsOn] }] })).toEqual(['About Acme', 'About CRM', 'Admin only', 'General']);
    expect(await names({ objectTypeIds: [] })).toEqual([]);
    // Search matches the subject's name too.
    expect(await names({ q: 'acm' })).toEqual(['About Acme']);
    // CRM's diagram draws what it runs on round its boundary (3.31).
    expect(await names({ showsObjectId: postgres })).toEqual(['About CRM', 'General']);
    expect(await names({ showsObjectId: crm })).toEqual(['About CRM']);
    expect(await names({ domainId: domain })).toEqual(['General']);
    expect(await names({ domainId: 'none' })).toEqual(['About Acme', 'About CRM', 'About ERP', 'Admin only']);
    expect(await names({ mine: true }, s.admin)).toEqual(['About Acme', 'Admin only']);
    expect(await names({ mine: true }, s.viewer)).toEqual([]);
    expect(await names({ edited: 'week' })).toHaveLength(5);
    expect(await names({ edited: 'stale' })).toEqual([]);
    const matrix = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Grid', renderer: 'matrix', objectTypeIds: [s.app] }), 201).id as string;
    ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Apps grid', diagramTypeId: matrix, matrix: { rowTypeId: s.app, columnTypeId: s.app } }), 201);
    expect(await names({ diagramTypeId: matrix })).toEqual(['Apps grid']);

    const first = await query({ limit: 2 });
    const second = await query({ limit: 2, offset: 2 });
    expect(first.total).toBe(6);
    expect([...first.items, ...second.items].map((d: any) => d.name)).toEqual(['About Acme', 'About CRM', 'About ERP', 'Admin only']);
    expect((await s.viewer.post(`${s.W}/diagrams/query`, { edited: 'yesterday' })).status).toBe(400);
    expect((await s.viewer.post(`${s.W}/diagrams/query`, { limit: 501 })).status).toBe(400);
  });

  it('3.17: duplicates with its layout, and deleting leaves objects in the model', async () => {
    const s = await setup('m2-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app, 11, 22), place(tech, 300, 0)]));
    const copy = ok(await s.architect.post(`${s.W}/diagrams/${d.id}/duplicate`), 201);
    expect(copy.name).toBe('D copy');
    const full = await s.load(copy.id);
    expect(full.elements).toHaveLength(2);
    expect(full.relationships).toHaveLength(1);
    const events = ok(await s.admin.get(`/api/orgs/${s.org}/events?type=diagram.created`));
    expect(events.find((e: any) => e.item.id === copy.id).route).toBe('duplicate');

    expect((await s.viewer.del(`${s.W}/diagrams/${d.id}`)).status).toBe(403);
    expect((await s.architect.del(`${s.W}/diagrams/${d.id}`)).status).toBe(204);
    expect((await s.viewer.get(`${s.W}/diagrams/${d.id}`)).status).toBe(404);
    expect((await s.viewer.get(`${s.W}/objects/${app}`)).status).toBe(200);
    expect((await s.load(copy.id)).elements).toHaveLength(2);
  });

  it('3.18: edits details, and a subject must be real', async () => {
    const s = await setup('m3-');
    const subject = await s.object(s.orgType, 'B&Q');
    const d = await s.diagram();
    const u = ok(await s.architect.patch(`${s.W}/diagrams/${d.id}`, { name: 'New', description: 'About', subjectObjectId: subject }));
    expect(u).toMatchObject({ name: 'New', description: 'About', subjectObjectId: subject });
    expect(ok(await s.viewer.get(`${s.W}/diagrams?q=About`))).toHaveLength(1);
    expect(ok(await s.architect.patch(`${s.W}/diagrams/${d.id}`, { subjectObjectId: null })).subjectObjectId).toBeNull();
    expect((await s.architect.patch(`${s.W}/diagrams/${d.id}`, { subjectObjectId: d.id })).status).toBe(422);
  });

  it('15.3: new diagrams use the organisation defaults, and existing ones keep theirs', async () => {
    const s = await setup('m4-');
    const old = await s.diagram();
    expect(old.settings.lineShape).toBe('curved');
    expect((await s.architect.patch(`/api/orgs/${s.org}/diagram-defaults`, { lineShape: 'straight' })).status).toBe(403);
    ok(await s.admin.patch(`/api/orgs/${s.org}/diagram-defaults`, { lineShape: 'straight', gridSize: 40 }));
    const fresh = await s.diagram({ name: 'New' });
    expect(fresh.settings).toMatchObject({ lineShape: 'straight', gridSize: 40 });
    expect((await s.load(old.id)).diagram.settings.lineShape).toBe('curved');
  });

  it('3.8: a new diagram draws containment, and saving other defaults does not change that', async () => {
    const s = await setup('m5-');
    expect((await s.diagram()).settings.showContainment).toBe(true);
    ok(await s.admin.patch(`/api/orgs/${s.org}/diagram-defaults`, { gridSize: 40 }));
    const fresh = await s.diagram({ name: 'New' });
    expect(fresh.settings).toMatchObject({ gridSize: 40, showContainment: true });
    ok(await s.ops(fresh.id, [{ op: 'update_settings', settings: { showContainment: false } }]));
    expect((await s.load(fresh.id)).diagram.settings.showContainment).toBe(false);
  });

  it('3.28: a diagram does not bundle lines until asked, and the choice is its own', async () => {
    const s = await setup('m5b-');
    const first = await s.diagram();
    const other = await s.diagram({ name: 'Other' });
    expect(first.settings.bundleLines).toBe(false);
    ok(await s.ops(first.id, [{ op: 'update_settings', settings: { bundleLines: true } }]));
    expect((await s.load(first.id)).diagram.settings.bundleLines).toBe(true);
    expect((await s.load(other.id)).diagram.settings.bundleLines).toBe(false);
    ok(await s.ops(first.id, [{ op: 'update_settings', settings: { bundleLines: false } }]));
    expect((await s.load(first.id)).diagram.settings.bundleLines).toBe(false);
  });

  it('keeps diagrams apart between organisations', async () => {
    const a = await setup('t-a-');
    const b = await setup('t-b-');
    const d = await a.diagram();
    expect((await b.admin.get(`${b.W}/diagrams/${d.id}`)).status).toBe(404);
    expect((await b.admin.get(`${a.W}/diagrams/${d.id}`)).status).toBe(404);
    expect((await b.admin.post(`${b.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'update_settings', settings: {} }] })).status).toBe(404);
    expect(ok(await b.admin.get(`${b.W}/diagrams`))).toEqual([]);
    const c = await t.pool.connect();
    try {
      for (const table of ['diagrams', 'diagram_elements', 'diagram_edges', 'diagram_contributors']) {
        expect((await c.query(`SELECT * FROM app.${table}`)).rows).toHaveLength(0);
      }
    } finally { c.release(); }
  });
});

describe('the archive (2.15 to 2.17)', () => {
  const list = async (s: any) => ok(await s.admin.get(`${s.W}/archive`));
  const entry = async (s: any, label: string) => (await list(s)).items.find((i: any) => i.label === label);
  const restore = (s: any, id: string) => s.admin.post(`${s.W}/archive/${id}/restore`);

  it('2.15: an archived object is gone for everyone, and only Administrators see the archive', async () => {
    const s = await setup('ar-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const rel = await s.relate(s.runsOn, app, tech);
    const d = await s.diagram({ name: 'D' });
    ok(await s.ops(d.id, [place(tech), place(app, 300)]));
    ok(await s.architect.del(`${s.W}/objects/${tech}`), 204);

    for (const who of [s.admin, s.architect, s.viewer]) {
      expect((await who.get(`${s.W}/objects/${tech}`)).status).toBe(404);
      expect((await who.get(`${s.W}/relationships/${rel}`)).status).toBe(404);
      const objects = ok(await who.post(`${s.W}/objects/query`, { objectTypeId: s.tech, limit: 10 }));
      expect(objects.total).toBe(0);
      const found = ok(await who.get(`${s.W}/search?q=Postgres`));
      expect(found.objects).toEqual([]);
      expect(ok(await who.get(`${s.W}/relationships?objectId=${app}`))).toEqual([]);
    }
    const shown = await s.load(d.id);
    expect(shown.elements.map((e: any) => e.objectId)).toEqual([app]);
    expect(shown.relationships).toEqual([]);
    expect(JSON.stringify(ok(await s.viewer.get(`${s.W}/export`)))).not.toContain('Postgres');

    expect((await s.architect.get(`${s.W}/archive`)).status).toBe(403);
    expect((await s.viewer.get(`${s.W}/archive`)).status).toBe(403);
    expect((await s.architect.post(`${s.W}/archive/${tech}/restore`)).status).toBe(403);
    const { total, items } = await list(s);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({ kind: 'object', label: 'Postgres', relationships: 1, diagrams: 1 });
    expect(items[0].archivedBy).toBeTruthy();

    const stranger = await setup('ar-other-');
    expect((await stranger.admin.get(`${s.W}/archive`)).status).toBe(404);
    expect((await stranger.admin.post(`${stranger.W}/archive/${items[0].id}/restore`)).status).toBe(404);
  });

  it('2.16: restoring brings back its relationships, placements, subject, children, references and unique values', async () => {
    const s = await setup('ar2-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Platform', type: 'reference', targetObjectTypeId: s.tech }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.tech}/attributes`, { name: 'Code', type: 'text', unique: true }), 201);
    ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'includes', inverseName: 'is part of', sourceTypeId: s.tech, targetTypeId: s.tech }), 201);
    const tech = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'A', attributes: { code: 'X1' } }), 201).id;
    const kid = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'Kid', parentId: tech }), 201).id;
    const app = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'CRM', attributes: { platform: tech } }), 201).id;
    const rel = await s.relate(s.runsOn, app, tech);
    const placed = await s.diagram({ name: 'Placed' });
    const about = await s.diagram({ name: 'About', subjectObjectId: tech });
    ok(await s.ops(placed.id, [{ op: 'place_object', objectId: tech, x: 123, y: 45 }, place(app, 300)]));
    const before = await s.load(placed.id);
    expect(before.relationships).toHaveLength(1);

    ok(await s.architect.del(`${s.W}/objects/${tech}`), 204);
    expect(ok(await s.viewer.get(`${s.W}/objects/${kid}`)).parentId).toBeNull();
    expect(ok(await s.viewer.get(`${s.W}/objects/${app}`)).attributes.platform).toBeUndefined();

    const e = await entry(s, 'A');
    ok(await restore(s, e.id), 204);
    expect((await list(s)).total).toBe(0);

    expect(ok(await s.viewer.get(`${s.W}/objects/${tech}`)).attributes.code).toBe('X1');
    expect(ok(await s.viewer.get(`${s.W}/relationships/${rel}`)).sourceId).toBe(app);
    expect(ok(await s.viewer.get(`${s.W}/objects/${kid}`)).parentId).toBe(tech);
    expect(ok(await s.viewer.get(`${s.W}/objects/${app}`)).attributes.platform).toBe(tech);
    const after = await s.load(placed.id);
    expect(after.elements.find((x: any) => x.objectId === tech)).toMatchObject({ x: 123, y: 45 });
    expect(after.relationships.map((r: any) => r.id)).toEqual([rel]);
    expect((await s.load(about.id)).diagram.subjectObjectId).toBe(tech);
    const actions = ok(await s.viewer.get(`${s.W}/objects/${tech}/history`)).map((h: any) => h.action);
    expect(actions.slice(0, 2)).toEqual(['restored', 'archived']);
    const taken = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'B', attributes: { code: 'X1' } });
    expect(taken.status).toBe(409);
  });

  it('2.16: a restore that would break a rule is refused with the reason, and changes nothing', async () => {
    const s = await setup('ar3-');
    ok(await s.admin.post(`${s.M}/object-types/${s.tech}/attributes`, { name: 'Code', type: 'text', unique: true }), 201);
    const a = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'A', attributes: { code: 'X1' } }), 201).id;
    ok(await s.architect.del(`${s.W}/objects/${a}`), 204);
    const b = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'B', attributes: { code: 'X1' } }), 201).id;
    const e = await entry(s, 'A');
    const refused = await restore(s, e.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('unique');
    expect((await s.viewer.get(`${s.W}/objects/${a}`)).status).toBe(404);
    expect((await list(s)).total).toBe(1);
    ok(await s.architect.del(`${s.W}/objects/${b}`), 204);
    ok(await restore(s, e.id), 204);

    // The same relationship can be made again, and then the archived one cannot return.
    const app = await s.object(s.app, 'CRM');
    const rel = await s.relate(s.runsOn, app, a);
    ok(await s.architect.del(`${s.W}/relationships/${rel}`), 204);
    const again = await s.relate(s.runsOn, app, a);
    const archived = await entry(s, 'CRM runs on A');
    expect(archived.kind).toBe('relationship');
    expect((await restore(s, archived.id)).status).toBe(409);
    ok(await s.architect.del(`${s.W}/relationships/${again}`), 204);
    ok(await s.admin.del(`${s.W}/archive/${(await list(s)).items.find((i: any) => i.label === 'CRM runs on A' && i.id !== archived.id).id}`), 204);
    ok(await restore(s, archived.id), 204);
    expect(ok(await s.viewer.get(`${s.W}/relationships/${rel}`)).id).toBe(rel);
  });

  it('2.16: a relationship waits for both of its ends', async () => {
    const s = await setup('ar4-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const alone = await s.object(s.tech, 'Redis');
    const between = await s.relate(s.runsOn, app, tech);
    const solo = await s.relate(s.runsOn, app, alone);

    // Archived on its own, it cannot return while an end is missing.
    ok(await s.architect.del(`${s.W}/relationships/${solo}`), 204);
    ok(await s.architect.del(`${s.W}/objects/${alone}`), 204);
    const refused = await restore(s, (await entry(s, 'CRM runs on Redis')).id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('Redis is archived too');

    // Archived with one end and then the other, it returns with whichever comes back last.
    const d = await s.diagram({ name: 'D' });
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    expect((await s.load(d.id)).relationships).toHaveLength(1);
    ok(await s.architect.del(`${s.W}/objects/${tech}`), 204);
    ok(await s.architect.del(`${s.W}/objects/${app}`), 204);
    expect((await entry(s, 'Postgres')).relationships).toBe(1);
    ok(await restore(s, (await entry(s, 'Postgres')).id), 204);
    expect((await s.viewer.get(`${s.W}/relationships/${between}`)).status).toBe(404);
    expect((await entry(s, 'CRM')).relationships).toBe(1);
    ok(await restore(s, (await entry(s, 'CRM')).id), 204);
    expect(ok(await s.viewer.get(`${s.W}/relationships/${between}`)).id).toBe(between);
    const shown = await s.load(d.id);
    expect(shown.elements).toHaveLength(2);
    expect(shown.relationships.map((r: any) => r.id)).toEqual([between]);
  });

  it('2.16: a value the metamodel no longer allows is dropped, and a missing parent leaves it at the top level', async () => {
    const s = await setup('ar5-');
    const attr = ok(await s.admin.post(`${s.M}/object-types/${s.tech}/attributes`, { name: 'Note', type: 'text' }), 201);
    ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'includes', inverseName: 'is part of', sourceTypeId: s.tech, targetTypeId: s.tech }), 201);
    const parent = await s.object(s.tech, 'Parent');
    const kid = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'Kid', parentId: parent, attributes: { note: 'hi' } }), 201).id;
    ok(await s.architect.del(`${s.W}/objects/${kid}`), 204);
    ok(await s.admin.del(`${s.M}/attributes/${attr.id}`), 204);
    ok(await s.architect.del(`${s.W}/objects/${parent}`), 204);
    ok(await restore(s, (await entry(s, 'Kid')).id), 204);
    const back = ok(await s.viewer.get(`${s.W}/objects/${kid}`));
    expect(back.attributes).toEqual({});
    expect(back.parentId).toBeNull();
  });

  it('2.17: purging deletes for good, with relationships archived on their own', async () => {
    const s = await setup('ar6-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const rel = await s.relate(s.runsOn, app, tech);
    ok(await s.architect.del(`${s.W}/relationships/${rel}`), 204);
    ok(await s.architect.del(`${s.W}/objects/${tech}`), 204);
    expect((await list(s)).total).toBe(2);

    const e = await entry(s, 'Postgres');
    expect((await s.architect.del(`${s.W}/archive/${e.id}`)).status).toBe(403);
    ok(await s.admin.del(`${s.W}/archive/${e.id}`), 204);
    expect((await list(s)).total).toBe(0);
    expect((await restore(s, e.id)).status).toBe(404);
    expect((await s.viewer.get(`${s.W}/objects/${app}`)).status).toBe(200);

    // Nothing is left holding on to it, so the type it used is free.
    const type = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Gadget', pluralName: 'Gadgets' }), 201);
    const gadget = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: type.id, name: 'G' }), 201).id;
    ok(await s.architect.del(`${s.W}/objects/${gadget}`), 204);
    ok(await s.admin.del(`${s.W}/archive/${(await entry(s, 'G')).id}`), 204);
    ok(await s.admin.del(`${s.M}/object-types/${type.id}`), 204);
  });

  it('2.19: purging the whole archive deletes it all for good, for this workspace only, and records each item', async () => {
    const s = await setup('ar-all-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const other = await s.object(s.tech, 'Redis');
    const withObject = await s.relate(s.runsOn, app, tech);
    const onItsOwn = await s.relate(s.runsOn, app, other);
    ok(await s.architect.del(`${s.W}/relationships/${onItsOwn}`), 204);
    ok(await s.architect.del(`${s.W}/objects/${tech}`), 204);
    ok(await s.architect.del(`${s.W}/objects/${other}`), 204);
    expect((await list(s)).total).toBe(3);

    const stranger = await setup('ar-all2-');
    const theirs = await stranger.object(stranger.tech, 'Theirs');
    ok(await stranger.architect.del(`${stranger.W}/objects/${theirs}`), 204);

    expect((await s.architect.del(`${s.W}/archive`)).status).toBe(403);
    expect((await s.viewer.del(`${s.W}/archive`)).status).toBe(403);
    expect((await stranger.admin.del(`${s.W}/archive`)).status).toBe(404);
    expect((await list(s)).total).toBe(3);

    ok(await s.admin.del(`${s.W}/archive`), 204);
    expect((await list(s)).total).toBe(0);
    expect((await stranger.admin.get(`${stranger.W}/archive`)).body.total).toBe(1);
    expect((await s.viewer.get(`${s.W}/objects/${app}`)).status).toBe(200);
    // An empty archive is nothing to refuse.
    ok(await s.admin.del(`${s.W}/archive`), 204);

    const { rows } = await withTx(t.pool, { orgId: s.org, userId: null }, (tx) => tx.query(`SELECT entity_id, before_state, after_state FROM app.change_log WHERE action = 'deleted'`));
    expect(rows.map((r: any) => r.entity_id).sort()).toEqual([tech, other, withObject, onItsOwn].sort());
    expect(rows.every((r: any) => r.before_state && r.after_state === null)).toBe(true);
  });

  it('metamodel items that archived items use cannot be deleted until those are dealt with', async () => {
    const s = await setup('ar7-');
    const type = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Gadget', pluralName: 'Gadgets' }), 201);
    const status = ok(await s.admin.post(`${s.M}/object-types/${type.id}/statuses`, { name: 'Live' }), 201);
    const domain = ok(await s.architect.post(`${s.W}/domains`, { name: 'Dom' }), 201);
    const gadget = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: type.id, name: 'G', statusId: status.id, domainId: domain.id }), 201).id;
    ok(await s.architect.del(`${s.W}/objects/${gadget}`), 204);

    for (const res of [await s.admin.del(`${s.M}/object-types/${type.id}`), await s.admin.del(`${s.M}/statuses/${status.id}`), await s.architect.del(`${s.W}/domains/${domain.id}`)]) {
      expect(res.status).toBe(409);
      expect(res.body.message).toContain('archived');
    }
    ok(await s.admin.del(`${s.W}/archive/${(await entry(s, 'G')).id}`), 204);
    ok(await s.architect.del(`${s.W}/domains/${domain.id}`), 204);
    ok(await s.admin.del(`${s.M}/statuses/${status.id}`), 204);
    ok(await s.admin.del(`${s.M}/object-types/${type.id}`), 204);
  });
});

describe('deleting from the model (2.13)', () => {
  it('shows the impact, then removes the object from the model and diagrams, keeping the diagrams', async () => {
    const s = await setup('d-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    const other = await s.object(s.tech, 'Redis');
    const rel = await s.relate(s.runsOn, app, tech);
    await s.relate(s.runsOn, app, other);
    const placed = await s.diagram({ name: 'Placed' });
    const about = await s.diagram({ name: 'About', subjectObjectId: tech });
    const untouched = await s.diagram({ name: 'Untouched' });
    ok(await s.ops(placed.id, [place(tech, 300), place(app)]));
    ok(await s.ops(untouched.id, [place(other)]));

    const impact = ok(await s.viewer.get(`${s.W}/objects/${tech}/impact`));
    expect(impact.relationships.map((r: any) => r.label)).toEqual(['CRM runs on Postgres']);
    // A subject is drawn on its diagram as the boundary (3.31), so it is placed there too.
    expect(impact.diagrams.map((d: any) => [d.name, d.placed, d.subject])).toEqual([['About', true, true], ['Placed', true, false]]);

    expect((await s.viewer.del(`${s.W}/objects/${tech}`)).status).toBe(403);
    expect((await s.architect.del(`${s.W}/objects/${tech}`)).status).toBe(204);

    expect((await s.viewer.get(`${s.W}/objects/${tech}`)).status).toBe(404);
    expect((await s.viewer.get(`${s.W}/relationships/${rel}`)).status).toBe(404);
    expect((await s.viewer.get(`${s.W}/objects/${app}`)).status).toBe(200);
    const after = await s.load(placed.id);
    expect(after.elements.map((e: any) => e.objectId)).toEqual([app]);
    expect(after.relationships).toEqual([]);
    expect((await s.load(about.id)).diagram.subjectObjectId).toBeNull();
    expect((await s.load(untouched.id)).elements).toHaveLength(1);
  });

  it('clears references to it, frees unique values and keeps the audit trail', async () => {
    const s = await setup('d2-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Platform', type: 'reference', targetObjectTypeId: s.tech }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.tech}/attributes`, { name: 'Code', type: 'text', unique: true }), 201);
    const tech = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'A', attributes: { code: 'X1' } }), 201).id;
    const app = ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'CRM', attributes: { platform: tech } }), 201).id;

    const impact = ok(await s.viewer.get(`${s.W}/objects/${tech}/impact`));
    expect(impact.references).toEqual([{ id: app, kind: 'object', attribute: 'Platform', name: 'CRM' }]);

    expect((await s.architect.del(`${s.W}/objects/${tech}`)).status).toBe(204);
    const crm = ok(await s.viewer.get(`${s.W}/objects/${app}`));
    expect(crm.attributes.platform).toBeUndefined();
    expect(crm.version).toBe(2);
    const h = ok(await s.viewer.get(`${s.W}/objects/${app}/history`));
    expect(h[0].before.attributes.platform).toBe(tech);
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: s.tech, name: 'B', attributes: { code: 'X1' } }), 201);
    expect((await s.architect.get(`${s.W}/objects/${app}/history`)).status).toBe(200);
  });

  it('the object type guard counts diagrams, and a diagram type in use cannot be deleted or narrowed', async () => {
    const s = await setup('d3-');
    const app = await s.object(s.app, 'CRM');
    const tech = await s.object(s.tech, 'Postgres');
    await s.relate(s.runsOn, app, tech);
    const d = await s.diagram();
    ok(await s.ops(d.id, [place(app), place(tech, 300)]));
    expect((await s.admin.del(`${s.M}/diagram-types/${s.dt}`)).status).toBe(409);
    expect((await s.admin.patch(`${s.M}/diagram-types/${s.dt}`, { objectTypeIds: [s.app] })).status).toBe(409);
    ok(await s.admin.patch(`${s.M}/diagram-types/${s.dt}`, { objectTypeIds: [s.app, s.tech] }));
    ok(await s.architect.del(`${s.W}/diagrams/${d.id}`), 204);
    expect((await s.admin.del(`${s.M}/diagram-types/${s.dt}`)).status).toBe(204);
  });
});

it('the metamodel round-trips a relationship line style', async () => {
  const s = await seedOrg(t, 'ls-');
  const a = ok(await s.admin.post(`${s.M}/object-types`, { name: 'A', pluralName: 'As' }), 201);
  ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'r', inverseName: 'i', sourceTypeId: a.id, targetTypeId: a.id, lineStyle: 'dashed' }), 201);
  const doc = ok(await s.admin.get(`${s.M}/export`));
  expect(doc.relationshipTypes[0].lineStyle).toBe('dashed');
  const b = await seedOrg(t, 'ls2-');
  ok(await b.admin.post(`${b.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
  expect(ok(await b.admin.get(b.M)).relationshipTypes[0].lineStyle).toBe('dashed');
});

describe('hierarchy diagrams (3.30)', () => {
  async function hierarchy(prefix: string) {
    const s = await setup(prefix);
    const parentOf = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'is parent of', inverseName: 'is child of', sourceTypeId: s.app, targetTypeId: s.app }), 201).id as string;
    const objects = async (...names: string[]) => Promise.all(names.map((n) => s.object(s.app, n)));
    const draw = (rootObjectIds: string[], depth = 5, more: object = {}) => s.architect.post(`${s.W}/diagrams`, {
      name: 'Tree', diagramTypeId: s.dt, hierarchy: { rootObjectIds, relationshipTypeId: parentOf, parentIsSource: true, depth, ...more },
    });
    return { ...s, parentOf, objects, draw };
  }
  const placed = (full: any) => full.elements.map((e: any) => e.objectId).sort();

  it('nests descendants to the chosen depth, without changing the objects', async () => {
    const s = await hierarchy('h1-');
    const [root, kid, grandkid, deeper] = await s.objects('Root', 'Kid', 'Grandkid', 'Deeper') as [string, string, string, string];
    const kidLink = await s.relate(s.parentOf, root, kid);
    await s.relate(s.parentOf, kid, grandkid);
    await s.relate(s.parentOf, grandkid, deeper);
    const d = ok(await s.draw([root], 2), 201);
    expect(d.hierarchyLeftOut).toBe(0);
    const full = await s.load(d.id);
    expect(placed(full)).toEqual([root, kid, grandkid].sort());
    expect(full.diagram.settings.showContainment).toBe(true);
    expect(full.diagram.settings.hierarchy[kid]).toEqual({ parentId: root, relationshipId: kidLink });
    expect(full.diagram.settings.hierarchy[grandkid].parentId).toBe(kid);
    expect(full.objects.every((o: any) => o.parentId === null)).toBe(true);
    // The relationships themselves come too, for when containment is off.
    expect(full.relationships).toHaveLength(2);
  });

  it('takes several roots, and follows the relationship the other way when asked', async () => {
    const s = await hierarchy('h2-');
    const [a, b, c] = await s.objects('A', 'B', 'C') as [string, string, string];
    await s.relate(s.parentOf, b, a);
    await s.relate(s.parentOf, c, b);
    const d = ok(await s.draw([a, c], 1, { parentIsSource: false }), 201);
    const full = await s.load(d.id);
    expect(placed(full)).toEqual([a, b, c].sort());
    expect(full.diagram.settings.hierarchy).toEqual({ [b]: expect.objectContaining({ parentId: a }) });
  });

  it('survives a cycle, and draws a second parent as a line', async () => {
    const s = await hierarchy('h3-');
    const [a, b, c] = await s.objects('A', 'B', 'C') as [string, string, string];
    await s.relate(s.parentOf, a, b);
    await s.relate(s.parentOf, b, c);
    await s.relate(s.parentOf, c, a);
    await s.relate(s.parentOf, a, c);
    const full = await s.load(ok(await s.draw([a], 10), 201).id);
    expect(placed(full)).toEqual([a, b, c].sort());
    expect(full.diagram.settings.hierarchy[c].parentId).toBe(a);
    expect(full.relationships).toHaveLength(4);
  });

  it('leaves out archived objects, and un-nests when the relationship goes', async () => {
    const s = await hierarchy('h4-');
    const [root, kept, gone, loose] = await s.objects('Root', 'Kept', 'Gone', 'Loose') as [string, string, string, string];
    await s.relate(s.parentOf, root, kept);
    await s.relate(s.parentOf, root, gone);
    const link = await s.relate(s.parentOf, root, loose);
    ok(await s.architect.del(`${s.W}/objects/${gone}`), 204);
    const d = ok(await s.draw([root]), 201);
    expect(placed(await s.load(d.id))).toEqual([root, kept, loose].sort());
    ok(await s.architect.del(`${s.W}/relationships/${link}`), 204);
    const after = await s.load(d.id);
    expect(placed(after)).toContain(loose);
    expect(after.diagram.settings.hierarchy[loose]).toBeUndefined();
    expect(after.diagram.settings.hierarchy[kept].parentId).toBe(root);
  });

  it('reports what the diagram type cannot show, and leaves it out with what is beneath it', async () => {
    const s = await hierarchy('h5-');
    const saas = ok(await s.admin.post(`${s.M}/object-types`, { name: 'SaaS', pluralName: 'SaaS', parentTypeId: s.app }), 201).id as string;
    const onlySaas = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Cloud', objectTypeIds: [saas] }), 201).id as string;
    const root = await s.object(saas, 'Root');
    const plain = await s.object(s.app, 'Plain');
    const below = await s.object(saas, 'Below plain');
    const shown = await s.object(saas, 'Shown');
    await s.relate(s.parentOf, root, plain);
    await s.relate(s.parentOf, plain, below);
    await s.relate(s.parentOf, root, shown);
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'N', diagramTypeId: onlySaas, hierarchy: { rootObjectIds: [root], relationshipTypeId: s.parentOf, parentIsSource: true, depth: 5 } }), 201);
    expect(d.hierarchyLeftOut).toBe(1);
    expect(placed(await s.load(d.id))).toEqual([root, shown].sort());
  });

  it('refuses what cannot be drawn: wrong relationship, foreign root, a subject, a non-graph type, a viewer', async () => {
    const s = await hierarchy('h6-');
    const other = await hierarchy('h7-');
    const [root] = await s.objects('Root') as [string];
    const [foreign] = await other.objects('Theirs') as [string];
    const tech = await s.object(s.tech, 'T');
    const body = (hierarchyBody: object, more: object = {}) => ({ name: 'X', diagramTypeId: s.dt, hierarchy: { rootObjectIds: [root], relationshipTypeId: s.parentOf, parentIsSource: true, depth: 1, ...hierarchyBody }, ...more });
    const status = async (b: object) => (await s.architect.post(`${s.W}/diagrams`, b)).status;
    expect(await status(body({ relationshipTypeId: s.runsOn }))).toBe(422);
    expect(await status(body({ rootObjectIds: [foreign] }))).toBe(422);
    expect(await status(body({ rootObjectIds: [tech] }))).toBe(422);
    expect(await status(body({}, { subjectObjectId: root }))).toBe(422);
    expect(await status(body({ depth: 0 }))).toBeGreaterThanOrEqual(400);
    expect(await status(body({ depth: 11 }))).toBeGreaterThanOrEqual(400);
    expect(await status(body({ rootObjectIds: [] }))).toBeGreaterThanOrEqual(400);
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.parentOf}`, { containment: false }));
    expect(await status(body({}))).toBe(422);
    ok(await s.admin.patch(`${s.M}/relationship-types/${s.parentOf}`, { containment: true }));
    expect((await s.viewer.post(`${s.W}/diagrams`, body({}))).status).toBe(403);
  });

  it('an edit can take a card out, and a card cannot be nested inside itself', async () => {
    const s = await hierarchy('h8-');
    const [root, kid] = await s.objects('Root', 'Kid') as [string, string];
    const r = await s.relate(s.parentOf, root, kid);
    const d = ok(await s.draw([root]), 201);
    expect((await s.ops(d.id, [{ op: 'update_settings', settings: { hierarchy: { [root]: { parentId: kid, relationshipId: r }, [kid]: { parentId: root, relationshipId: r } } } }])).status).toBeGreaterThanOrEqual(400);
    const res = ok(await s.ops(d.id, [{ op: 'update_settings', settings: { hierarchy: {} } }]));
    expect((await s.load(d.id)).diagram.settings.hierarchy).toEqual({});
    ok(await s.ops(d.id, res.inverse));
    expect((await s.load(d.id)).diagram.settings.hierarchy[kid].parentId).toBe(root);
  });

  it('the objects offered as roots are those with no parent in that direction', async () => {
    const s = await hierarchy('h10-');
    const [top, middle, leaf] = await s.objects('Top', 'Middle', 'Leaf') as [string, string, string];
    await s.objects('Alone');
    await s.relate(s.parentOf, top, middle);
    await s.relate(s.parentOf, middle, leaf);
    const offered = async (direction: string) => ok(await s.viewer.post(`${s.W}/objects/query`, {
      objectTypeIds: [s.app], related: { relationshipTypeId: s.parentOf, direction, none: true }, sort: 'name',
    })).items.map((o: any) => o.name);
    expect(await offered('incoming')).toEqual(['Alone', 'Top']);
    expect(await offered('outgoing')).toEqual(['Alone', 'Leaf']);
  });

  it('can start part-way down a hierarchy', async () => {
    const s = await hierarchy('h11-');
    const [top, middle, leaf] = await s.objects('Top', 'Middle', 'Leaf') as [string, string, string];
    await s.relate(s.parentOf, top, middle);
    await s.relate(s.parentOf, middle, leaf);
    const full = await s.load(ok(await s.draw([middle]), 201).id);
    expect(placed(full)).toEqual([middle, leaf].sort());
    expect(full.diagram.settings.hierarchy[middle]).toBeUndefined();
    expect(full.diagram.settings.hierarchy[leaf].parentId).toBe(middle);
  });

  it('a duplicate keeps its hierarchy', async () => {
    const s = await hierarchy('h9-');
    const [root, kid] = await s.objects('Root', 'Kid') as [string, string];
    await s.relate(s.parentOf, root, kid);
    const d = ok(await s.draw([root]), 201);
    const copy = ok(await s.architect.post(`${s.W}/diagrams/${d.id}/duplicate`, {}), 201);
    expect((await s.load(copy.id)).diagram.settings.hierarchy[kid].parentId).toBe(root);
  });
});
