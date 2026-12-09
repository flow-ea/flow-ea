import type Anthropic from '@anthropic-ai/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GOVERNANCE_INSTRUCTIONS } from '../src/agent/prompt.js';
import { processRun, type AgentApi } from '../src/agent/worker.js';
import { startFakeMcp } from './fakeMcp.js';
import { ok, seedOrg, startTestApp, type TestApp, importModel } from './helpers.js';

let t: TestApp;
let wiki: Awaited<ReturnType<typeof startFakeMcp>>;
let git: Awaited<ReturnType<typeof startFakeMcp>>;
beforeAll(async () => {
  process.env.CONNECTOR_SECRET_KEY = 'test-connector-key';
  t = await startTestApp();
  wiki = await startFakeMcp('fake-wiki', { open: true });
  git = await startFakeMcp('fake-git');
});
afterAll(async () => { await t.stop(); await wiki.stop(); await git.stop(); });

const agent = () => t.as('agent');

/** An organisation with AI connected, a little model, two diagrams, and two people who govern: one a Viewer too, one nothing else. */
async function setup(prefix: string, o: { aiOn?: boolean } = {}) {
  const s = await seedOrg(t, prefix);
  const O = `/api/orgs/${s.org}`;
  const gov = t.as(`${prefix}gov`);
  const gov2 = t.as(`${prefix}gov2`);
  for (const [who, client, roles] of [['gov', gov, ['viewer', 'governance']], ['gov2', gov2, ['governance']]] as const) {
    await client.get('/api/me');
    ok(await s.admin.post(`${O}/members`, { email: `${prefix}${who}@example.com`, roles }), 201);
  }
  ok(await importModel(s.admin, s.M, 'enterprise-basics'), 201);
  const m = ok(await s.admin.get(s.M));
  const typeId = (n: string) => m.objectTypes.find((x: any) => x.name === n).id as string;
  const app = typeId('Application');
  const tech = typeId('Technology');
  const runsOn = m.relationshipTypes.find((x: any) => x.name === 'runs on').id as string;
  const retired = m.objectTypes.find((x: any) => x.id === app).statuses.find((x: any) => x.name === 'Retired').id as string;
  const landscape = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Check landscape', objectTypeIds: [app, tech] }), 201).id as string;
  const roadmap = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Roadmap', objectTypeIds: [app, tech] }), 201).id as string;
  ok(await s.admin.send('PUT', `${O}/ai`, { url: 'https://ai.example.com/', model: 'claude-opus-5-5', token: 'ai-secret' }));
  if (o.aiOn !== false) ok(await s.admin.send('PUT', `${O}/review-settings`, { enabled: true, monthlyLimit: null }));
  const object = async (objectTypeId: string, name: string) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name }), 201).id as string;
  const orders = await object(app, 'Orders');
  const billing = await object(app, 'Billing');
  const postgres = await object(tech, 'Postgres');
  ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: runsOn, sourceId: orders, targetId: postgres }), 201);
  const diagram = async (name: string, diagramTypeId: string, objectIds: string[]) => {
    const id = ok(await s.architect.post(`${s.W}/diagrams`, { name, diagramTypeId }), 201).id as string;
    if (objectIds.length) ok(await s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: objectIds.map((objectId, i) => ({ op: 'place_object', objectId, x: i * 300, y: 0 })) }));
    return id;
  };
  const old = await diagram('Landscape 2019', landscape, [orders, postgres]);
  const current = await diagram('Landscape', landscape, [orders, postgres]);
  const G = `${s.W}/governance`;
  const task = async (scope: object, more: object = {}) => ok(await gov.post(`${G}/tasks`, { name: `Task ${Math.random()}`, instructions: 'Check it.', scope, ...more }), 201).id as string;
  return { ...s, O, G, gov, gov2, app, tech, runsOn, retired, landscape, roadmap, orders, billing, postgres, old, current, object, diagram, task };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function claim(runId: string) {
  for (let i = 0; i < 50; i++) {
    const r = await agent().post('/api/agent/claim', {});
    if (r.status === 204) throw new Error('The run was never claimed');
    if (r.body.runId === runId) return;
  }
  throw new Error('Too many runs');
}
const runPath = (s: Setup, runId: string) => `/api/agent/orgs/${s.org}/runs/${runId}`;
/** Starts a task as the Viewer who governs, and claims its run as the worker would. */
async function start(s: Setup, taskId: string, who = s.gov) {
  const run = ok(await who.post(`${s.G}/tasks/${taskId}/run`), 201);
  await claim(run.id);
  return run.id as string;
}
const propose = async (s: Setup, runId: string, item: { objectId: string } | { diagramId: string }, proposal: object) =>
  ok(await agent().post(`${runPath(s, runId)}/findings`, { ...item, proposal }));
const done = async (s: Setup, runId: string, on: 'objects' | 'diagrams', id: string, completed = true) =>
  ok(await agent().post(`${runPath(s, runId)}/${on}/${id}/done`, { located: false, consultedSourceIds: [], completed }));
const finish = async (s: Setup, runId: string) => ok(await agent().post(`${runPath(s, runId)}/finish`, { status: 'done' }));
const findings = async (s: Setup, query: object = {}, who = s.gov) => ok(await who.post(`${s.G}/findings/query`, query)) as { items: any[]; total: number };

describe('14.27: who governs', () => {
  it('only people holding the governance role reach tasks, runs and findings, whatever else they hold', async () => {
    const s = await setup('gw1-');
    const id = await s.task({ kind: 'all_objects' });
    const runId = await start(s, id);
    await propose(s, runId, { objectId: s.orders }, { kind: 'observation', topic: 'no owner', summary: 'Nobody owns Orders' });
    for (const who of [s.admin, s.architect, s.viewer, t.as('gw1-billing')]) {
      for (const path of ['tasks', `tasks/${id}`, `tasks/${id}/estimate`, 'runs', `runs/${runId}`]) expect((await who.get(`${s.G}/${path}`)).status).toBe(403);
      expect((await who.post(`${s.G}/findings/query`)).status).toBe(403);
      expect((await who.post(`${s.G}/tasks/${id}/run`)).status).toBe(403);
      expect((await who.post(`${s.G}/tasks`, { name: 'X', instructions: 'x', scope: { kind: 'all_objects' } })).status).toBe(403);
    }
    // Holding governance alone is enough, and everyone who governs shares one list (14.31).
    expect(ok(await s.gov2.get(`${s.G}/tasks`))).toHaveLength(1);
    expect((await findings(s, {}, s.gov2)).items).toEqual([expect.objectContaining({ summary: 'Nobody owns Orders', objectName: 'Orders', owner: null })]);
    // The AI connection is the Administrators' to set, and whoever governs only sees whether it is on and the sources' names.
    expect((await s.gov2.get(`${s.O}/ai`)).status).toBe(403);
    expect(ok(await s.gov2.get(`${s.O}/review-settings`))).toMatchObject({ enabled: true });
    expect(ok(await s.gov2.get(`${s.O}/sources`))).toEqual([]);
    // Reviews, and people's own findings, know nothing of governance (14.16).
    expect(ok(await s.admin.get(`${s.W}/findings?everyone=true`))).toEqual([]);
    expect(ok(await s.admin.get(`${s.W}/findings/counts?everyone=true`)).total).toBe(0);
    expect(ok(await s.admin.get(`${s.W}/review-runs?everyone=true`))).toEqual([]);
    expect((await s.admin.get(`${s.W}/review-runs/${runId}`)).status).toBe(404);
    expect((await s.admin.post(`${s.W}/review-runs/${runId}/cancel`)).status).toBe(404);
    const [f] = (await findings(s)).items;
    expect((await s.admin.post(`${s.W}/findings/${f.id}/reject`)).status).toBe(404);
    // Another organisation's people do not see any of it.
    const other = await setup('gw1x-');
    expect((await other.gov.get(`${s.G}/tasks`)).status).toBe(404);
  });
});

describe('14.28 and 14.29: defining tasks', () => {
  it('covers objects or diagrams: all, by type, or chosen, and a chosen one belongs to its workspace', async () => {
    const s = await setup('gt1-');
    const covered = async (scope: object) => ok(await s.gov.get(`${s.G}/tasks/${await s.task(scope)}/estimate`)).covered;
    expect(await covered({ kind: 'all_objects' })).toBe(3);
    expect(await covered({ kind: 'object_types', ids: [s.app] })).toBe(2);
    expect(await covered({ kind: 'objects', ids: [s.orders] })).toBe(1);
    expect(await covered({ kind: 'all_diagrams' })).toBe(2);
    expect(await covered({ kind: 'diagram_types', ids: [s.roadmap] })).toBe(0);
    expect(await covered({ kind: 'diagram_types', ids: [s.landscape, s.roadmap] })).toBe(2);
    expect(await covered({ kind: 'diagrams', ids: [s.old] })).toBe(1);
    // A type covers its subtypes.
    const sub = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Mobile app', pluralName: 'Mobile apps', parentTypeId: s.app }), 201).id;
    await s.object(sub, 'Orders on the go');
    expect(await covered({ kind: 'object_types', ids: [s.app] })).toBe(3);
    const all = ok(await s.gov2.get(`${s.G}/tasks`)) as any[];
    expect(all.find((x) => x.scope.kind === 'diagrams').chosen).toEqual([{ id: s.old, name: 'Landscape 2019' }]);
    // In another workspace, only the tasks that do not name things one by one.
    const ws2 = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Second' }), 201).id;
    const there = ok(await s.gov.get(`${s.O}/workspaces/${ws2}/governance/tasks`)) as any[];
    expect(there.map((x) => x.scope.kind).sort()).toEqual(['all_diagrams', 'all_objects', 'diagram_types', 'diagram_types', 'object_types', 'object_types']);
    expect((await s.gov.post(`${s.O}/workspaces/${ws2}/governance/tasks`, { name: 'X', instructions: 'x', scope: { kind: 'diagrams', ids: [s.old] } })).body.message).toContain('does not exist in this workspace');
  });

  it('refuses what makes no sense, can be changed by anyone who governs, and is in the history', async () => {
    const s = await setup('gt2-');
    const bad = async (body: object) => (await s.gov.post(`${s.G}/tasks`, { name: 'X', instructions: 'x', scope: { kind: 'all_objects' }, ...body })).status;
    expect(await bad({ name: ' ' })).toBe(400);
    expect(await bad({ instructions: '' })).toBe(400);
    expect(await bad({ budget: 0 })).toBe(400);
    expect(await bad({ scope: { kind: 'object_types', ids: [] } })).toBe(400);
    expect(await bad({ scope: { kind: 'object_types', ids: [s.orders] } })).toBe(422);
    expect(await bad({ sourceIds: [s.orders] })).toBe(422);
    const id = await s.task({ kind: 'all_diagrams' }, { name: 'Stale diagrams' });
    expect(await bad({ name: 'stale DIAGRAMS' })).toBe(409);
    const source = ok(await s.admin.post(`${s.O}/sources`, { name: 'Wiki', url: wiki.url, signIn: 'none', allowPrivate: true }), 201).id;
    const changed = ok(await s.gov2.send('PUT', `${s.G}/tasks/${id}`, { name: 'Old diagrams', instructions: 'Look.', scope: { kind: 'diagram_types', ids: [s.landscape] }, sourceIds: [source, source], budget: 0.2 }));
    expect(changed).toMatchObject({ name: 'Old diagrams', scope: { kind: 'diagram_types', ids: [s.landscape] }, sourceIds: [source], budget: 0.2, createdBy: 'gt2-gov', lastRun: null, openFindings: 0 });
    // The source says which tasks use it, and removing it takes it out of them.
    expect(ok(await s.admin.get(`${s.O}/sources`))[0].tasks).toEqual([{ id, name: 'Old diagrams' }]);
    ok(await s.admin.del(`${s.O}/sources/${source}`), 204);
    expect(ok(await s.gov.get(`${s.G}/tasks/${id}`)).sourceIds).toEqual([]);
  });

  it('deleting a task stops its run and keeps what it found', async () => {
    const s = await setup('gt3-');
    const id = await s.task({ kind: 'objects', ids: [s.orders] });
    const runId = await start(s, id);
    await propose(s, runId, { objectId: s.orders }, { kind: 'observation', topic: 'no owner', summary: 'Nobody owns Orders' });
    ok(await s.gov2.del(`${s.G}/tasks/${id}`), 204);
    expect(ok(await s.gov.get(`${s.G}/runs/${runId}`))).toMatchObject({ status: 'cancelled', error: 'The task was deleted' });
    const [f] = (await findings(s)).items;
    expect(f).toMatchObject({ taskId: null, taskName: null });
    expect(ok(await s.gov.post(`${s.G}/findings/${f.id}/reject`))).toMatchObject({ status: 'rejected' });
  });
});

describe('14.30: running tasks', () => {
  it('uses the reviews\' switch and monthly limit, says what it may cost, and runs once at a time', async () => {
    const s = await setup('gr1-', { aiOn: false });
    const id = await s.task({ kind: 'all_objects' }, { budget: 0.25 });
    expect((await s.gov.post(`${s.G}/tasks/${id}/run`)).status).toBe(409);
    ok(await s.admin.send('PUT', `${s.O}/review-settings`, { enabled: true, monthlyLimit: 0.01 }));
    expect(ok(await s.gov.get(`${s.G}/tasks/${id}/estimate`))).toEqual({
      covered: 3, items: 3, budget: 0.25, maxCost: 0.75, averagePerItem: null, estimatedCost: null, monthlyLimit: 0.01, spentThisMonth: 0,
    });
    const runId = await start(s, id);
    expect((await s.gov2.post(`${s.G}/tasks/${id}/run`)).body.message).toContain('already running');
    // Its cost counts towards the month's limit, which stops it and everything else.
    const r = ok(await agent().post(`${runPath(s, runId)}/steps`, { steps: [], usage: { input: 10_000, output: 1000 } }));
    expect(r).toEqual({ stop: true, reason: 'This month\'s limit for reviews was reached' });
    expect(ok(await s.gov.get(`${s.G}/runs`))[0]).toMatchObject({ id: runId, status: 'stopped', governance: true, requestedBy: { name: 'gr1-gov' } });
    expect((await s.gov.post(`${s.G}/tasks/${id}/run`)).body.message).toContain('limit');
  });

  it('checks what it has not checked, or checked longest ago, first, and refuses a task that covers nothing', async () => {
    const s = await setup('gr2-');
    const id = await s.task({ kind: 'object_types', ids: [s.app] });
    const first = await start(s, id);
    // Alphabetical at first: Billing, then Orders.
    expect(ok(await agent().get(runPath(s, first))).run.objectIds).toEqual([s.billing, s.orders]);
    await done(s, first, 'objects', s.billing);
    expect(ok(await s.gov2.post(`${s.G}/runs/${first}/cancel`)).status).toBe('cancelled');
    const second = await start(s, id);
    expect(ok(await agent().get(runPath(s, second))).run.objectIds).toEqual([s.orders, s.billing]);
    const none = await s.task({ kind: 'diagram_types', ids: [s.roadmap] });
    expect((await s.gov.post(`${s.G}/tasks/${none}/run`)).body.message).toBe('This task covers no diagrams in this workspace');
  });

  it('asks me to connect to a source I have not, or runs without it, since sources are optional (14.29)', async () => {
    const s = await setup('gr3-');
    const source = ok(await s.admin.post(`${s.O}/sources`, { name: 'GitHub', url: git.url, allowPrivate: true }), 201).id;
    const id = await s.task({ kind: 'all_objects' }, { sourceIds: [source] });
    const refused = await s.gov.post(`${s.G}/tasks/${id}/run`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: 'sources_not_connected', sources: [{ id: source, name: 'GitHub' }] });
    expect(ok(await s.gov.get(`${s.O}/source-connections`))).toEqual([expect.objectContaining({ sourceName: 'GitHub', status: 'not_connected' })]);
    const run = ok(await s.gov.post(`${s.G}/tasks/${id}/run`, { withoutUnconnected: true }), 201);
    await claim(run.id);
    expect(ok(await agent().get(runPath(s, run.id))).sources).toEqual([]);
  });

  it('the agent reaches only what its run checks, and only a governance run reads diagrams', async () => {
    const s = await setup('gr4-');
    const runId = await start(s, await s.task({ kind: 'diagrams', ids: [s.old] }));
    const A = runPath(s, runId);
    expect((await agent().get(`${A}/diagrams/${s.current}`)).status).toBe(404);
    expect((await agent().get(`${A}/objects/${s.orders}`)).status).toBe(404);
    expect((await agent().post(`${A}/findings`, { diagramId: s.current, proposal: { kind: 'diagram_obsolete', summary: 'x' } })).status).toBe(404);
    expect((await s.gov.get(`${A}/diagrams/${s.old}`)).status).toBe(403);
    // Other diagrams in the workspace can be read to compare with, and none elsewhere.
    expect(ok(await agent().get(`${A}/other-diagrams/${s.current}`))).toMatchObject({ name: 'Landscape', objectCount: 2 });
    const other = await setup('gr4x-');
    expect((await agent().get(`${A}/other-diagrams/${other.current}`)).status).toBe(404);
  });
});

describe('14.31: what a check of a diagram is told and may find', () => {
  it('describes its age, use, contents, what was archived since and the diagrams like it', async () => {
    const s = await setup('gd1-');
    const gone = await s.object(s.app, 'Old billing');
    ok(await s.architect.post(`${s.W}/diagrams/${s.old}/ops`, { ops: [{ op: 'place_object', objectId: gone, x: 900, y: 0 }] }));
    ok(await s.architect.del(`${s.W}/objects/${gone}`), 204);
    ok(await s.viewer.post(`${s.W}/diagrams/${s.old}/view`), 204);
    const runId = await start(s, await s.task({ kind: 'diagrams', ids: [s.old] }));
    const { diagram, findings: raised } = ok(await agent().get(`${runPath(s, runId)}/diagrams/${s.old}`));
    expect(diagram).toMatchObject({
      name: 'Landscape 2019', type: 'Check landscape', drawnAs: 'graph', subject: null, views: 1, contributors: ['gd1-architect'],
      objectCount: 2, archivedSince: ['Old billing'], relationships: [{ from: 'Orders', relationship: 'runs on', to: 'Postgres' }],
      similar: [{ id: s.current, name: 'Landscape', type: 'Check landscape', sharedObjects: 2, objects: 2 }],
    });
    expect(diagram.objects.map((o: any) => [o.type, o.name]).sort()).toEqual([['Application', 'Orders'], ['Technology', 'Postgres']]);
    expect(raised).toEqual([]);
  });

  it('refuses what could not be applied, and what an object\'s check may not propose', async () => {
    const s = await setup('gd2-');
    const onObject = await start(s, await s.task({ kind: 'objects', ids: [s.orders] }));
    const why = async (runId: string, item: { objectId: string } | { diagramId: string }, p: object) => {
      const r = await propose(s, runId, item, { summary: 'x', ...p });
      expect(r.outcome).toBe('refused');
      return r.message as string;
    };
    expect(await why(onObject, { objectId: s.orders }, { kind: 'diagram_obsolete' })).toContain('may not propose');
    expect(await why(onObject, { objectId: s.orders }, { kind: 'observation' })).toContain('topic');
    expect(await why(onObject, { objectId: s.orders }, { kind: 'attribute_mismatch', attribute: 'Nope', value: 1 })).toContain('has no attribute');
    const onDiagram = await start(s, await s.task({ kind: 'diagrams', ids: [s.old] }));
    const d = { diagramId: s.old };
    expect(await why(onDiagram, d, { kind: 'diagram_obsolete', supersededBy: 'the new one' })).toContain('no diagram with the id');
    expect(await why(onDiagram, d, { kind: 'diagram_obsolete', supersededBy: s.old })).toContain('cannot replace itself');
    expect(await why(onDiagram, d, { kind: 'diagram_remove_object', object: 'Billing' })).toContain('no object Billing on this diagram');
    expect(await why(onDiagram, d, { kind: 'diagram_add_object', object: s.orders })).toContain('already on this diagram');
    expect(await why(onDiagram, d, { kind: 'diagram_add_object', object: 'Nothing' })).toContain('no object Nothing in the model');
    expect(await why(onDiagram, d, { kind: 'possibly_obsolete' })).toContain('Say which object');
    expect((await findings(s)).total).toBe(0);
    // Trying a change out left the diagram as it was.
    expect(ok(await s.viewer.get(`${s.W}/diagrams/${s.old}`)).elements).toHaveLength(2);
  });
});

describe('14.32: applying findings', () => {
  it('someone who governs and is otherwise a Viewer applies changes to the model, which they could not make by hand', async () => {
    const s = await setup('ga1-');
    const runId = await start(s, await s.task({ kind: 'objects', ids: [s.orders, s.billing] }));
    await propose(s, runId, { objectId: s.orders }, { kind: 'attribute_mismatch', attribute: 'status', value: 'Retired', summary: 'Orders was retired' });
    await propose(s, runId, { objectId: s.billing }, { kind: 'missing_relationship', relationshipType: 'runs on', from: 'subject', to: 'Postgres', summary: 'Billing runs on Postgres' });
    await propose(s, runId, { objectId: s.billing }, { kind: 'observation', topic: 'no owner', summary: 'Nobody owns Billing' });
    expect((await s.gov.patch(`${s.W}/objects/${s.orders}`, { version: 1, statusId: s.retired })).status).toBe(403);
    const all = (await findings(s)).items;
    const of = (kind: string) => all.find((f) => f.kind === kind).id as string;
    expect(ok(await s.gov.post(`${s.G}/findings/${of('attribute_mismatch')}/accept`))).toMatchObject({ status: 'accepted', closedBy: 'ga1-gov' });
    // Anyone who governs acts on it, whoever ran the task.
    expect(ok(await s.gov2.post(`${s.G}/findings/${of('missing_relationship')}/accept`))).toMatchObject({ status: 'accepted', closedBy: 'ga1-gov2' });
    expect(ok(await s.viewer.get(`${s.W}/objects/${s.orders}`)).statusId).toBe(s.retired);
    expect(ok(await s.viewer.get(`${s.W}/relationships?objectId=${s.billing}`))).toEqual([expect.objectContaining({ relationshipTypeId: s.runsOn, targetId: s.postgres })]);
    // One that proposes nothing can only be deleted.
    expect((await s.gov.post(`${s.G}/findings/${of('observation')}/accept`)).body.message).toContain('nothing to apply');
    expect(ok(await s.gov.post(`${s.G}/findings/${of('observation')}/reject`))).toMatchObject({ status: 'rejected' });
    expect((await findings(s)).total).toBe(0);
    expect((await s.gov.post(`${s.G}/findings/${of('attribute_mismatch')}/accept`)).status).toBe(409);
    // The change is the person's, by the agent's route, as with reviews (14.17, 14.25).
    const events = ok(await s.admin.get(`${s.O}/events?type=object.updated`)) as any[];
    expect(events.some((e) => (e.payload ?? e).route === 'agent' && (e.payload ?? e).actor.type === 'user')).toBe(true);
  });

  it('takes an object off a diagram, adds one beside the rest with its relationships, and deletes a diagram, keeping the model', async () => {
    const s = await setup('ga2-');
    const runId = await start(s, await s.task({ kind: 'all_diagrams' }));
    const solo = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Solo', diagramTypeId: s.landscape }), 201).id as string;
    await propose(s, runId, { diagramId: s.current }, { kind: 'diagram_remove_object', object: 'Orders', summary: 'Orders moved elsewhere' });
    await propose(s, runId, { diagramId: s.current }, { kind: 'diagram_add_object', object: 'Billing', summary: 'Billing belongs here' });
    await propose(s, runId, { diagramId: s.current }, { kind: 'attribute_mismatch', object: 'Orders', attribute: 'status', value: 'Retired', summary: 'Orders was retired' });
    await propose(s, runId, { diagramId: s.old }, { kind: 'diagram_obsolete', supersededBy: s.current, summary: 'Landscape replaces it' });
    await propose(s, runId, { diagramId: s.old }, { kind: 'observation', topic: 'no description', summary: 'It has no description' });
    const all = (await findings(s)).items;
    const apply = async (kind: string) => ok(await s.gov2.post(`${s.G}/findings/${all.find((f) => f.kind === kind).id}/accept`));
    expect(all.find((f) => f.kind === 'attribute_mismatch')).toMatchObject({ objectName: 'Orders', diagramName: 'Landscape', diagramId: s.current });

    await apply('diagram_remove_object');
    await apply('diagram_add_object');
    const after = ok(await s.viewer.get(`${s.W}/diagrams/${s.current}`));
    expect(after.objects.map((o: any) => o.name).sort()).toEqual(['Billing', 'Postgres']);
    const at = new Map<string, any>(after.elements.map((e: any) => [e.objectId, e]));
    expect(at.get(s.billing).x).toBeGreaterThanOrEqual(at.get(s.postgres).x + at.get(s.postgres).width);
    expect(ok(await s.viewer.get(`${s.W}/objects/${s.orders}`)).name).toBe('Orders');

    // Deleting the diagram closes what else was open about it, and the finding says what it was.
    expect(await apply('diagram_obsolete')).toMatchObject({ status: 'accepted', diagramId: null, diagramName: 'Landscape 2019' });
    expect((await s.viewer.get(`${s.W}/diagrams/${s.old}`)).status).toBe(404);
    expect((await findings(s, { status: 'outdated' })).items).toEqual([expect.objectContaining({ kind: 'observation', reason: 'The diagram was deleted', diagramName: 'Landscape 2019' })]);
    expect((await s.viewer.get(`${s.W}/diagrams/${solo}`)).status).toBe(200);
  });

  it('leaves a finding open when the change is refused: on a read-only model, where diagrams can still be changed (15.19)', async () => {
    const s = await setup('ga3-');
    const runId = await start(s, await s.task({ kind: 'diagrams', ids: [s.old] }));
    await propose(s, runId, { diagramId: s.old }, { kind: 'possibly_obsolete', object: 'Orders', summary: 'Gone' });
    await propose(s, runId, { diagramId: s.old }, { kind: 'diagram_obsolete', summary: 'Nobody uses it' });
    ok(await s.admin.send('PUT', `${s.O}/read-only`, { readOnly: true }));
    const all = (await findings(s)).items;
    const id = (kind: string) => all.find((f) => f.kind === kind).id;
    expect((await s.gov.post(`${s.G}/findings/${id('possibly_obsolete')}/accept`)).status).toBe(409);
    expect((await findings(s)).total).toBe(2);
    ok(await s.gov.post(`${s.G}/findings/${id('diagram_obsolete')}/accept`));
    expect(ok(await s.viewer.get(`${s.W}/diagrams`)).map((d: any) => d.name)).toEqual(['Landscape']);
  });

  it('does not run on Live, which changes only by promotion (8.9)', async () => {
    const s = await setup('ga4-');
    const id = await s.task({ kind: 'all_diagrams' });
    const live = await s.admin.send('PUT', `${s.O}/live`, { liveWorkspaceId: s.ws, editing: { name: 'Changes' } });
    expect(live.status).toBe(200);
    expect((await s.gov.post(`${s.G}/tasks/${id}/run`)).body.error).toBe('live_read_only');
  });
});

describe('14.33: deleting findings and keeping them current', () => {
  it('does not raise a deleted finding again until what was checked changes', async () => {
    const s = await setup('gk1-');
    const id = await s.task({ kind: 'objects', ids: [s.orders] });
    const observe = { kind: 'observation', topic: 'No owner', summary: 'Nobody owns Orders' };
    const first = await start(s, id);
    expect((await propose(s, first, { objectId: s.orders }, observe)).outcome).toBe('stored');
    expect((await propose(s, first, { objectId: s.orders }, { ...observe, topic: 'no owner ', summary: 'Said another way' })).outcome).toBe('merged');
    await done(s, first, 'objects', s.orders);
    await finish(s, first);
    const [f] = (await findings(s)).items;
    ok(await s.gov2.post(`${s.G}/findings/${f.id}/reject`, { reason: 'Known, and fine' }));
    const second = await start(s, id);
    // The agent is told it was deleted, and raising it anyway stores nothing.
    expect(ok(await agent().get(`${runPath(s, second)}/objects/${s.orders}`)).findings).toEqual([expect.objectContaining({ status: 'rejected', reason: 'Known, and fine' })]);
    expect((await propose(s, second, { objectId: s.orders }, observe)).outcome).toBe('suppressed');
    await done(s, second, 'objects', s.orders);
    await finish(s, second);
    expect((await findings(s)).total).toBe(0);
    const o = ok(await s.architect.get(`${s.W}/objects/${s.orders}`));
    ok(await s.architect.patch(`${s.W}/objects/${s.orders}`, { version: o.version, name: 'Order management' }));
    const third = await start(s, id);
    expect((await propose(s, third, { objectId: s.orders }, observe)).outcome).toBe('stored');
    // Another task has its own memory.
    const fourth = await start(s, await s.task({ kind: 'all_objects' }));
    expect((await propose(s, fourth, { objectId: s.orders }, observe)).outcome).toBe('stored');
  });

  it('closes what a later run of the same task no longer finds, and leaves other tasks\' findings and unfinished checks alone', async () => {
    const s = await setup('gk2-');
    const a = await s.task({ kind: 'diagrams', ids: [s.old] });
    const b = await s.task({ kind: 'all_diagrams' });
    const p = (topic: string) => ({ kind: 'observation', topic, summary: topic });
    const r1 = await start(s, a);
    await propose(s, r1, { diagramId: s.old }, p('one'));
    await propose(s, r1, { diagramId: s.old }, p('two'));
    await finish(s, r1);
    const r2 = await start(s, b);
    await propose(s, r2, { diagramId: s.old }, p('three'));
    await finish(s, r2);
    const topics = async () => (await findings(s)).items.map((f) => f.summary).sort();
    const r3 = await start(s, a);
    await propose(s, r3, { diagramId: s.old }, p('two'));
    await done(s, r3, 'diagrams', s.old, false);
    expect(await topics()).toEqual(['one', 'three', 'two']);
    await done(s, r3, 'diagrams', s.old);
    expect(await topics()).toEqual(['three', 'two']);
    expect((await findings(s, { status: 'outdated' })).items[0]).toMatchObject({ summary: 'one', reason: 'A later run of the task no longer found this' });
  });

  it('filters by task, kind and the catalogue\'s tree, which takes a diagram by its subject (4.10)', async () => {
    const s = await setup('gk3-');
    const about = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'About Orders', diagramTypeId: s.landscape, subjectObjectId: s.orders }), 201).id as string;
    const onObjects = await s.task({ kind: 'all_objects' }, { name: 'Objects' });
    const onDiagrams = await s.task({ kind: 'all_diagrams' }, { name: 'Diagrams' });
    const r1 = await start(s, onObjects);
    const r2 = await start(s, onDiagrams);
    const p = (summary: string) => ({ kind: 'observation', topic: summary, summary });
    await propose(s, r1, { objectId: s.postgres }, p('tech'));
    await propose(s, r1, { objectId: s.billing }, p('app'));
    await propose(s, r2, { diagramId: about }, p('about orders'));
    await propose(s, r2, { diagramId: s.old }, p('no subject'));
    await propose(s, r2, { diagramId: s.old }, { kind: 'diagram_obsolete', summary: 'stale' });
    const found = async (q: object) => { const r = await findings(s, q); expect(r.total).toBe(r.items.length); return r.items.map((f) => f.summary).sort(); };
    expect(await found({})).toEqual(['about orders', 'app', 'no subject', 'stale', 'tech']);
    expect(await found({ taskId: onObjects })).toEqual(['app', 'tech']);
    expect(await found({ kind: 'diagram_obsolete' })).toEqual(['stale']);
    expect(await found({ objectTypeIds: [s.app] })).toEqual(['about orders', 'app']);
    expect(await found({ objectTypeIds: [s.app], typeRelationships: [{ objectTypeId: s.app, relationshipTypeIds: [s.runsOn] }] })).toEqual(['about orders']);
    const page = await findings(s, { limit: 2, offset: 4 });
    expect([page.items.length, page.total]).toEqual([1, 5]);
    expect((ok(await s.gov.get(`${s.G}/tasks`)) as any[]).map((x) => [x.name, x.openFindings])).toEqual([['Diagrams', 3], ['Objects', 2]]);
    // An archived object takes its findings out of sight.
    ok(await s.architect.del(`${s.W}/objects/${s.billing}`), 204);
    expect(await found({ taskId: onObjects })).toEqual(['tech']);
  });
});

describe('14.30: the worker carries out a task, with a model', () => {
  const inProcess: AgentApi = {
    async request(method, path, body) {
      const r = await t.app.inject({ method, url: path, headers: { authorization: 'Bearer agent' }, ...(body === undefined ? {} : { payload: body as object }) });
      return { status: r.statusCode, body: (r.body ? JSON.parse(r.body) : undefined) as never };
    },
  };
  type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
  const use = (id: string, name: string, input: object) => ({ type: 'tool_use' as const, id, name, input });
  const model = (requests: Params[], script: (turn: number, params: Params) => object[]) => () => async (params: Params) => {
    requests.push(structuredClone(params));
    const turn = params.messages.filter((m) => m.role === 'assistant').length;
    return {
      id: 'm', type: 'message', role: 'assistant', model: params.model, content: script(turn, params), stop_reason: 'tool_use', stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    } as unknown as Anthropic.Beta.BetaMessage;
  };

  it('checks each diagram from the model alone, compares it with another, and skips one deleted meanwhile', async () => {
    const s = await setup('gm1-');
    const doomed = await s.diagram('Doomed', s.landscape, []);
    const id = await s.task({ kind: 'all_diagrams' }, { instructions: 'Is this diagram still useful?' });
    const run = ok(await s.gov.post(`${s.G}/tasks/${id}/run`), 201);
    ok(await s.architect.del(`${s.W}/diagrams/${doomed}`), 204);
    await claim(run.id);
    const requests: Params[] = [];
    await processRun({
      api: inProcess,
      createMessage: model(requests, (turn, params) => {
        const isOld = String(params.messages[0]!.content).includes('Check the diagram "Landscape 2019"');
        if (!isOld) return [use('f', 'finish_check', { note: 'Still useful' })];
        if (turn === 0) return [use('a', 'get_diagram', { id: s.current }), use('b', 'get_object', { id: s.orders })];
        if (turn === 1) return [use('c', 'propose_finding', { kind: 'diagram_obsolete', supersededBy: s.current, summary: 'Landscape shows the same and is newer' })];
        return [use('d', 'finish_check', {})];
      }),
    }, s.org, run.id);
    const detail = ok(await s.gov2.get(`${s.G}/runs/${run.id}`));
    expect(detail).toMatchObject({ status: 'done', error: null, progress: { total: 3, reviewed: 3, findings: 1 } });
    expect(detail.diagrams.map((d: any) => d.name).sort()).toEqual(['Landscape', 'Landscape 2019']);
    expect(detail.steps.some((x: any) => x.kind === 'finding' && x.diagramId === s.old)).toBe(true);
    expect((await findings(s)).items).toEqual([expect.objectContaining({ kind: 'diagram_obsolete', diagramName: 'Landscape 2019', proposal: { supersededById: s.current }, evidence: [] })]);

    const system = (requests[0]!.system as { text: string }[])[0]!.text;
    expect(system.startsWith(GOVERNANCE_INSTRUCTIONS)).toBe(true);
    expect(system).toContain('You are checking one diagram as a whole');
    expect(system).toContain('There are none. Judge by the model alone');
    expect(system).toContain('Application "runs on" Technology');
    expect(system).toContain('Is this diagram still useful?');
    const task = requests.map((r) => String(r.messages[0]!.content)).find((c) => c.includes('Check the diagram "Landscape 2019"'))!;
    expect(task).toMatch(/^Today is \d{4}-\d\d-\d\d\./);
    expect(task).toContain('"Landscape" (id');
    const tools = requests[0]!.tools as any[];
    expect(tools.map((x) => x.name)).toEqual(['search_model', 'get_object', 'get_diagram', 'propose_finding', 'finish_check']);
    const proposing = tools.find((x) => x.name === 'propose_finding').input_schema.properties;
    expect(proposing.evidence).toBeUndefined();
    expect(proposing.kind.enum).toContain('diagram_obsolete');
    // Reading another object shows how it is joined to others.
    expect(JSON.stringify(requests)).toContain('\\"relationship\\":\\"runs on\\"');
  });

  it('checks objects with a source it was given, whose evidence the finding keeps', async () => {
    const s = await setup('gm2-');
    const source = ok(await s.admin.post(`${s.O}/sources`, { name: 'Wiki', url: wiki.url, signIn: 'none', allowPrivate: true }), 201).id;
    ok(await s.admin.post(`${s.O}/sources/${source}/test`));
    const id = await s.task({ kind: 'objects', ids: [s.orders] }, { sourceIds: [source] });
    const run = ok(await s.gov.post(`${s.G}/tasks/${id}/run`), 201);
    await claim(run.id);
    const requests: Params[] = [];
    await processRun({
      api: inProcess,
      createMessage: model(requests, (turn) => (turn === 0 ? [use('a', 's1_get_repository', { url: 'https://wiki/orders' })]
        : turn === 1 ? [use('b', 'propose_finding', { kind: 'observation', topic: 'undocumented', summary: 'The wiki says more than the model', evidence: [{ source: 'Wiki', link: 'https://wiki/orders', excerpt: 'Serves the Orders API' }] })]
          : [use('c', 'finish_check', {})])),
    }, s.org, run.id);
    const tools = (requests[0]!.tools as any[]);
    expect(tools.map((x) => x.name)).toContain('s1_get_repository');
    expect(tools.find((x) => x.name === 'propose_finding').input_schema.properties.kind.enum).not.toContain('diagram_obsolete');
    const [f] = (await findings(s)).items;
    expect(f).toMatchObject({ kind: 'observation', objectName: 'Orders', diagramId: null, sourceCount: 1, evidence: [{ sourceName: 'Wiki', excerpt: 'Serves the Orders API', readAs: 'none' }] });
    // Only a web address is kept as a link, since everyone who governs is shown it.
    const again = await start(s, await s.task({ kind: 'objects', ids: [s.orders] }, { sourceIds: [source] }));
    await propose(s, again, { objectId: s.orders }, { kind: 'observation', topic: 'odd link', summary: 'Odd', evidence: [{ source: 'Wiki', link: 'data:text/html,x', excerpt: 'y' }] });
    expect((await findings(s)).items.find((x) => x.summary === 'Odd').evidence[0]).toMatchObject({ link: null, excerpt: 'y' });
    // The source removed, its excerpt goes with it (14.7).
    ok(await s.admin.del(`${s.O}/sources/${source}`), 204);
    expect((await findings(s, { status: 'outdated' })).items[0].evidence[0]).toMatchObject({ sourceName: 'Wiki', excerpt: null });
  });

  it('fails a run whose every source is out of reach, as a review does', async () => {
    const s = await setup('gm3-');
    const source = ok(await s.admin.post(`${s.O}/sources`, { name: 'Gone', url: 'http://127.0.0.1:1/mcp', signIn: 'none', allowPrivate: true }), 201).id;
    const run = ok(await s.gov.post(`${s.G}/tasks/${await s.task({ kind: 'all_objects' }, { sourceIds: [source] })}/run`), 201);
    await claim(run.id);
    await processRun({ api: inProcess, createMessage: model([], () => []) }, s.org, run.id);
    expect(ok(await s.gov.get(`${s.G}/runs/${run.id}`))).toMatchObject({ status: 'failed', error: 'No source could be reached', unreachableSources: ['Gone'] });
  });
});

it('15.5: a reset removes governance tasks, their runs and findings', async () => {
  const s = await setup('gx1-');
  const runId = await start(s, await s.task({ kind: 'all_diagrams' }));
  await propose(s, runId, { diagramId: s.old }, { kind: 'diagram_obsolete', summary: 'x' });
  ok(await s.admin.post(`${s.O}/reset`, { confirmName: 'gx1-Org' }), 204);
  const ws = ok(await s.admin.post(`${s.O}/workspaces`, { name: 'Main' }), 201).id;
  expect(ok(await s.gov.get(`${s.O}/workspaces/${ws}/governance/tasks`))).toEqual([]);
  expect(ok(await s.gov.get(`${s.O}/workspaces/${ws}/governance/runs`))).toEqual([]);
});
