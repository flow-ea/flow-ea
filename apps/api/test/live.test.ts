import type { LiveServerMessage } from '@flow-ea/shared';
import type { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIVE_SERVER } from '../spec/events.js';
import { differences } from './conformance.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
/** How messages differed from those the AsyncAPI document describes (18.13). */
const undocumented = new Set<string>();
afterAll(async () => {
  await t.stop();
  expect([...undocumented], 'Change LIVE_SERVER in apps/api/spec/events.ts, then run npm run spec -w @flow-ea/api').toEqual([]);
});

async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const type = async (name: string) => ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s` }), 201).id as string;
  const app = await type('Application');
  const tech = await type('Technology');
  const dt = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Landscape', objectTypeIds: [app, tech] }), 201).id as string;
  const object = async (name: string, objectTypeId = app) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name }), 201).id as string;
  const diagram = async (name = 'D') => ok(await s.architect.post(`${s.W}/diagrams`, { name, diagramTypeId: dt }), 201).id as string;
  return { ...s, app, tech, dt, object, diagram };
}

/** A socket with its messages queued, so a test can wait for the next one of a kind. */
interface Live {
  socket: WebSocket;
  next: <K extends LiveServerMessage['type']>(type: K, ms?: number) => Promise<Extract<LiveServerMessage, { type: K }>>;
  closed: Promise<{ code: number; reason: string }>;
  received: LiveServerMessage[];
  send: (m: object) => void;
}

async function open(path: string): Promise<Live> {
  const received: LiveServerMessage[] = [];
  const waiting: { type: string; resolve: (m: LiveServerMessage) => void }[] = [];
  let closed!: Promise<{ code: number; reason: string }>;
  // Listening from the start, as a browser does, since the server may speak before the socket resolves.
  const socket = await t.app.injectWS(path, {}, {
    onInit: (ws) => {
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as LiveServerMessage;
        for (const d of LIVE_SERVER[m.type] ? differences(LIVE_SERVER[m.type].payload, m) : ['not documented']) undocumented.add(`${m.type}: ${d}`);
        const i = waiting.findIndex((w) => w.type === m.type);
        if (i >= 0) waiting.splice(i, 1)[0]!.resolve(m);
        else received.push(m);
      });
      closed = new Promise((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
    },
  });
  const next = (<K extends LiveServerMessage['type']>(type: K, ms = 2000) => {
    const i = received.findIndex((m) => m.type === type);
    if (i >= 0) return Promise.resolve(received.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No ${type} message within ${ms} ms`)), ms);
      waiting.push({ type, resolve: (m) => { clearTimeout(timer); resolve(m as never); } });
    });
  }) as Live['next'];
  return { socket, next, closed, received, send: (m) => socket.send(JSON.stringify(m)) };
}

/** A member's socket, signed in by its first message as the test tokens allow. */
async function member(path: string, user: string) {
  const live = await open(path);
  live.send({ type: 'auth', token: user });
  return live;
}

const quiet = (ms = 150) => new Promise((r) => setTimeout(r, ms));

describe('live editing (N4)', () => {
  it('N4: a saved batch reaches everyone with the diagram open, with its version and batch id', async () => {
    const s = await setup('l1-');
    const d = await s.diagram();
    const o = await s.object('CRM');
    const path = `${s.W}/diagrams/${d}/live`;
    const editor = await member(path, 'l1-architect');
    const watcher = await member(path, 'l1-viewer');
    const ready = await watcher.next('ready');
    expect(ready.version).toBe(0);
    await editor.next('ready');
    // The editor sees the watcher arrive once the watcher moves, and the watcher sees the editor already there.
    expect(ready.people.map((p) => p.name)).toEqual(['l1-architect']);

    const batchId = crypto.randomUUID();
    ok(await s.architect.post(`${s.W}/diagrams/${d}/ops`, { batchId, ops: [{ op: 'place_object', objectId: o, x: 10, y: 20 }] }));
    const seen = await watcher.next('ops');
    expect(seen).toMatchObject({ version: 1, batchId, ops: [{ op: 'place_object', objectId: o, x: 10, y: 20 }] });
    // The sender hears its own batch too, and knows it by the batch id.
    expect((await editor.next('ops')).batchId).toBe(batchId);
    editor.socket.close();
    watcher.socket.close();
  });

  it('N4: a refused batch sends nothing, since nothing committed', async () => {
    const s = await setup('l2-');
    const d = await s.diagram();
    const watcher = await member(`${s.W}/diagrams/${d}/live`, 'l2-viewer');
    await watcher.next('ready');
    const r = await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_edge', relationshipId: crypto.randomUUID() }] });
    expect(r.status).toBe(422);
    await quiet();
    expect(watcher.received.filter((m) => m.type === 'ops')).toEqual([]);
    watcher.socket.close();
  });

  it('N4: a change elsewhere to the model reaches open diagrams in that workspace', async () => {
    const s = await setup('l3-');
    const d = await s.diagram();
    const o = await s.object('CRM');
    const watcher = await member(`${s.W}/diagrams/${d}/live`, 'l3-viewer');
    await watcher.next('ready');
    ok(await s.architect.patch(`${s.W}/objects/${o}`, { version: 1, name: 'CRM 2' }));
    expect(await watcher.next('changed')).toMatchObject({ kind: 'object', id: o, action: 'updated' });
    watcher.socket.close();
  });

  it('N4: cursors are relayed to the others in the room, and leaving is announced', async () => {
    const s = await setup('l4-');
    const d = await s.diagram();
    const path = `${s.W}/diagrams/${d}/live`;
    const a = await member(path, 'l4-architect');
    await a.next('ready');
    const b = await member(path, 'l4-viewer');
    await b.next('ready');
    a.send({ type: 'presence', state: { cursor: { x: 5, y: 6 }, selection: [], dragging: [] } });
    const p = await b.next('presence');
    expect(p.person.name).toBe('l4-architect');
    expect(p.state.cursor).toEqual({ x: 5, y: 6 });
    a.socket.terminate();
    expect((await b.next('left')).clientId).toBe(p.person.clientId);
    b.socket.close();
  });

  it('refuses a socket without sign-in, from outside the organisation, or for a diagram elsewhere', async () => {
    const s = await setup('l5-');
    const other = await setup('l6-');
    const d = await s.diagram();
    const theirs = await other.diagram();
    expect((await (await member(`${s.W}/diagrams/${d}/live`, 'bad')).closed).code).toBe(4401);
    expect((await (await member(`${s.W}/diagrams/${d}/live`, 'l6-viewer')).closed).code).toBe(4403);
    // Billing cannot read the model.
    expect((await (await member(`${s.W}/diagrams/${d}/live`, 'l5-billing')).closed).code).toBe(4403);
    expect((await (await member(`${s.W}/diagrams/${theirs}/live`, 'l5-viewer')).closed).code).toBe(4404);
  });

  it('15.16: refuses a password sign-in from a company domain, and admits the same person through the company', async () => {
    const s = await setup('l15-');
    const d = await s.diagram();
    ok(await s.admin.send('PUT', `/api/orgs/${s.org}/sso`, { joinRole: null, domains: ['example.com'] }));
    expect((await (await member(`${s.W}/diagrams/${d}/live`, 'l15-viewer')).closed).code).toBe(4403);
    const through = await member(`${s.W}/diagrams/${d}/live`, 'l15-viewer|sso');
    await through.next('ready');
    through.socket.close();
  });

  it('closes the socket of someone who can no longer read the model when their token is next refreshed', async () => {
    const s = await setup('l7-');
    const d = await s.diagram();
    const live = await member(`${s.W}/diagrams/${d}/live`, 'l7-viewer');
    await live.next('ready');
    const members = ok(await s.admin.get(`/api/orgs/${s.org}/members`)) as { id: string; email: string }[];
    const viewer = members.find((m) => m.email === 'l7-viewer@example.com')!;
    ok(await s.admin.patch(`/api/orgs/${s.org}/members/${viewer.id}`, { roles: ['billing'] }));
    live.send({ type: 'auth', token: 'l7-viewer' });
    expect((await live.closed).code).toBe(4403);
  });

  it('closes open views of a deleted diagram', async () => {
    const s = await setup('l8-');
    const d = await s.diagram();
    const live = await member(`${s.W}/diagrams/${d}/live`, 'l8-viewer');
    await live.next('ready');
    ok(await s.architect.del(`${s.W}/diagrams/${d}`), 204);
    expect((await live.closed).code).toBe(4404);
  });
});

describe('share links (11.1, 11.2, 11.5, 11.6)', () => {
  async function shared(prefix: string, body: object = {}) {
    const s = await setup(prefix);
    const d = await s.diagram('Shared');
    const other = await s.diagram('Other');
    const o = await s.object('CRM');
    const hidden = await s.object('Not on the diagram');
    ok(await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: o, x: 0, y: 0 }] }));
    const link = ok(await s.architect.post(`${s.W}/diagrams/${d}/share-links`, body), 201);
    const S = `/api/share/${link.token}`;
    const anon = t.as('');
    // Share-link requests carry no token at all.
    const get = async (url: string) => {
      const r = await t.app.inject({ method: 'GET', url });
      return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
    };
    return { ...s, d, other, o, hidden, link, S, anon, get };
  }

  it('11.1: a link shows the diagram, read-only, at the view it was made with, without signing in', async () => {
    const view = { x: 10, y: 20, zoom: 1.5, selection: [] };
    const s = await shared('s1-', { view });
    expect(s.link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const landing = ok(await s.get(s.S));
    expect(landing).toEqual({ diagramId: s.d, limitToDiagram: true, view, workspaceName: 'Main' });
    const full = ok(await s.get(`${s.S}/w/diagrams/${s.d}`));
    expect(full.objects.map((o: { name: string }) => o.name)).toEqual(['CRM']);
    expect(ok(await s.get(`${s.S}/metamodel`)).objectTypes.length).toBe(2);
    // The token is never listed or kept.
    const listed = ok(await s.architect.get(`${s.W}/diagrams/${s.d}/share-links`));
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(s.link.token);
  });

  it('11.1: share-link viewers see only the diagram: no object details, lists, search or writes', async () => {
    const s = await shared('s2-');
    for (const url of [`/w/objects/${s.o}`, `/w/objects/${s.hidden}`, '/w/objects', `/w/relationships`, '/w/search?q=CRM', `/w/diagrams`]) {
      expect((await s.get(`${s.S}${url}`)).status, url).toBe(404);
    }
    const write = await t.app.inject({ method: 'POST', url: `${s.S}/w/diagrams/${s.d}/ops`, payload: { ops: [{ op: 'remove_object', objectId: s.o }] } });
    expect(write.statusCode).toBe(404);
    // The organisation's own routes still need a seat.
    expect((await t.app.inject({ method: 'GET', url: `${s.W}/diagrams/${s.d}` })).statusCode).toBe(401);
  });

  it('11.2: a limited link reaches no other diagram, and an unlimited one only those in its workspace', async () => {
    const s = await shared('s3-');
    expect((await s.get(`${s.S}/w/diagrams/${s.other}`)).status).toBe(404);
    const open = ok(await s.architect.post(`${s.W}/diagrams/${s.d}/share-links`, { limitToDiagram: false }), 201);
    expect((await s.get(`/api/share/${open.token}/w/diagrams/${s.other}`)).status).toBe(200);
    const elsewhere = await setup('s3x-');
    const theirs = await elsewhere.diagram();
    expect((await s.get(`/api/share/${open.token}/w/diagrams/${theirs}`)).status).toBe(404);
  });

  it('11.1: an unknown or malformed token works nowhere', async () => {
    const s = await shared('s4-');
    for (const token of ['x', 'A'.repeat(43), `${s.link.token}x`]) {
      expect((await s.get(`/api/share/${token}`)).status).toBe(404);
    }
  });

  it('11.1: only Architects and Administrators make or revoke links, and revoking stops the link and closes open views', async () => {
    const s = await shared('s5-');
    expect((await s.viewer.post(`${s.W}/diagrams/${s.d}/share-links`, {})).status).toBe(403);
    expect((await s.viewer.get(`${s.W}/diagrams/${s.d}/share-links`)).status).toBe(403);
    const live = await open(`${s.S}/w/diagrams/${s.d}/live`);
    expect((await live.next('ready')).people).toEqual([]);
    ok(await s.architect.del(`${s.W}/share-links/${s.link.id}`), 204);
    expect((await live.closed).code).toBe(4404);
    expect((await s.get(s.S)).status).toBe(404);
  });

  it('11.5: turning sharing off stops every link and closes open views, and turning it on brings them back', async () => {
    const s = await shared('s6-');
    const live = await open(`${s.S}/w/diagrams/${s.d}/live`);
    await live.next('ready');
    expect((await s.architect.send('PUT', `/api/orgs/${s.org}/sharing`, { enabled: false })).status).toBe(403);
    ok(await s.admin.send('PUT', `/api/orgs/${s.org}/sharing`, { enabled: false }));
    expect((await live.closed).code).toBe(4404);
    expect((await s.get(s.S)).status).toBe(404);
    expect((await s.architect.post(`${s.W}/diagrams/${s.d}/share-links`, {})).status).toBe(409);
    ok(await s.admin.send('PUT', `/api/orgs/${s.org}/sharing`, { enabled: true }));
    expect((await s.get(s.S)).status).toBe(200);
  });

  it('11.6: a share-link view stays current, and learns nothing of changes beyond that something changed', async () => {
    const s = await shared('s7-');
    const live = await open(`${s.S}/w/diagrams/${s.d}/live`);
    await live.next('ready');
    ok(await s.architect.post(`${s.W}/diagrams/${s.d}/ops`, { ops: [{ op: 'move_elements', moves: [{ objectId: s.o, x: 50, y: 60 }] }] }));
    expect((await live.next('ops')).version).toBe(2);
    ok(await s.architect.patch(`${s.W}/objects/${s.hidden}`, { version: 1, name: 'Renamed' }));
    expect(await live.next('changed')).toEqual({ type: 'changed', kind: 'model', id: '', action: 'updated' });
    // Cursors are not sent to share-link viewers.
    const m = await member(`${s.W}/diagrams/${s.d}/live`, 's7-architect');
    await m.next('ready');
    m.send({ type: 'presence', state: { cursor: { x: 1, y: 1 }, selection: [], dragging: [] } });
    await quiet();
    expect(live.received.filter((x) => x.type === 'presence')).toEqual([]);
    m.socket.close();
    live.socket.close();
  });

  it('3.43 and 11.1: a share link shows no callouts, as loaded or as they change', async () => {
    const s = await shared('s342-');
    const live = await open(`${s.S}/w/diagrams/${s.d}/live`);
    await live.next('ready');
    const callout = { objectId: s.o, text: 'Retire in Q3', dx: 280, dy: 0 };
    ok(await s.architect.post(`${s.W}/diagrams/${s.d}/ops`, { ops: [
      { op: 'set_callout', id: crypto.randomUUID(), callout },
      { op: 'update_settings', settings: { legend: true, callouts: { [crypto.randomUUID()]: callout } } },
    ] }));
    expect((await live.next('ops')).ops).toEqual([{ op: 'update_settings', settings: { legend: true } }]);
    expect(ok(await s.get(`${s.S}/w/diagrams/${s.d}`)).diagram.settings.callouts).toEqual({});
    // Settings given whole replace the callouts as well.
    expect(Object.keys(ok(await s.architect.get(`${s.W}/diagrams/${s.d}`)).diagram.settings.callouts)).toHaveLength(1);
    live.socket.close();
  });

  it('11.1: a catalogue diagram shares only its own type and columns', async () => {
    const s = await setup('s8-');
    ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Owner', type: 'text' }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Secret', type: 'text' }), 201);
    await s.architect.post(`${s.W}/objects`, { objectTypeId: s.app, name: 'CRM', attributes: { owner: 'Ann', secret: 'x' } });
    const cat = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Catalogue', renderer: 'catalogue', objectTypeIds: [s.app] }), 201).id;
    const d = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Apps', diagramTypeId: cat, catalogue: { objectTypeId: s.app, attributeKeys: ['owner'] } }), 201);
    const link = ok(await s.architect.post(`${s.W}/diagrams/${d.id}/share-links`, {}), 201);
    const rows = await t.app.inject({ method: 'POST', url: `/api/share/${link.token}/w/objects/query`, payload: { objectTypeId: s.app } });
    expect(rows.statusCode).toBe(200);
    expect(JSON.parse(rows.body).items[0].attributes).toEqual({ owner: 'Ann' });
    const otherType = await t.app.inject({ method: 'POST', url: `/api/share/${link.token}/w/objects/query`, payload: { objectTypeId: s.tech } });
    expect(otherType.statusCode).toBe(404);
  });
});
