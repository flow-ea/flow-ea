import type Anthropic from '@anthropic-ai/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPrivateAddress } from '../src/agent/net.js';
import { discover, signInAsOrganisation } from '../src/agent/oauth.js';
import { FIXED_INSTRUCTIONS } from '../src/agent/prompt.js';
import { processRun, workQueue, type AgentApi } from '../src/agent/worker.js';

import { withArchived, withTx } from '../src/db.js';
import { ORG_CLIENT, signInAt, startFakeMcp } from './fakeMcp.js';
import { ok, seedOrg, startTestApp, type TestApp, importModel } from './helpers.js';

let t: TestApp;
let mcp: Awaited<ReturnType<typeof startFakeMcp>>;
let other: Awaited<ReturnType<typeof startFakeMcp>>;
beforeAll(async () => {
  process.env.CONNECTOR_SECRET_KEY = 'test-connector-key';
  t = await startTestApp();
  mcp = await startFakeMcp('fake-git');
  other = await startFakeMcp('fake-wiki', { open: true });
});
afterAll(async () => { await t.stop(); await mcp.stop(); await other.stop(); });

const agent = () => t.as('agent');
type User = ReturnType<TestApp['as']>;

/** Connects a person to a source as they would from the web app: start, sign in at the source, and come back (14.26). */
async function connect(user: User, org: string, sourceId: string, login: string, o: { deny?: boolean } = {}) {
  const { url } = ok(await user.post(`/api/orgs/${org}/sources/${sourceId}/connect`, { returnTo: '/findings' }));
  const back = await signInAt(url, login, o);
  return user.post(`/api/orgs/${org}/source-connections/finish`, { state: back.state, ...(back.code ? { code: back.code } : {}), ...(back.error ? { error: back.error } : {}) });
}

/** An organisation with applications, interfaces drawn as connectors, AI connected, reviews on and a Git source. */
async function setup(prefix: string, o: { reviewsOn?: boolean } = {}) {
  const s = await seedOrg(t, prefix);
  ok(await importModel(s.admin, s.M, 'enterprise-basics'), 201);
  const m = ok(await s.admin.get(s.M));
  const typeId = (n: string) => m.objectTypes.find((x: any) => x.name === n).id as string;
  const app = typeId('Application');
  const tech = typeId('Technology');
  const iface = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Interface', pluralName: 'Interfaces' }), 201).id as string;
  const rel = async (name: string, inverseName: string, a: string, b: string, more: object = {}) =>
    ok(await s.admin.post(`${s.M}/relationship-types`, { name, inverseName, sourceTypeId: a, targetTypeId: b, ...more }), 201).id as string;
  const provides = await rel('provides', 'is provided by', app, iface, { cardinality: 'one_to_many' });
  const consumes = await rel('consumes', 'is consumed by', app, iface);
  ok(await s.admin.patch(`${s.M}/object-types/${iface}`, { connector: { providerRelationshipTypeId: provides, consumerRelationshipTypeId: consumes } }));
  const runsOn = m.relationshipTypes.find((x: any) => x.name === 'runs on').id as string;
  const appType = m.objectTypes.find((x: any) => x.id === app);
  const retired = appType.statuses.find((x: any) => x.name === 'Retired').id as string;

  ok(await s.admin.send('PUT', `/api/orgs/${s.org}/ai`, { url: 'https://ai.example.com/', model: 'claude-opus-5-5', token: 'ai-secret' }));
  if (o.reviewsOn !== false) ok(await s.admin.send('PUT', `/api/orgs/${s.org}/review-settings`, { enabled: true, monthlyLimit: null }));
  const S = `/api/orgs/${s.org}/sources`;
  // Each person signs in to GitHub with their own account. The wiki needs no sign-in.
  const source = ok(await s.admin.post(S, { name: 'GitHub', url: mcp.url, allowPrivate: true, guidance: 'Look for openapi.yaml.' }), 201).id as string;
  ok(await connect(s.admin, s.org, source, `${prefix}admin`));
  ok(await connect(s.architect, s.org, source, `${prefix}architect`));
  ok(await s.admin.post(`${S}/${source}/test`));
  ok(await s.admin.send('PUT', `${S}/${source}/locators`, { locators: [{ objectTypeId: app, attributeKey: 'documentation', searchByName: true }] }));
  const wiki = ok(await s.admin.post(S, { name: 'Wiki', url: other.url, signIn: 'none', allowPrivate: true }), 201).id as string;
  ok(await s.admin.post(`${S}/${wiki}/test`));
  const review = ok(await s.admin.post(`/api/orgs/${s.org}/reviews`, {
    name: 'Interfaces', objectTypeIds: [app], sourceIds: [source, wiki],
    kinds: ['missing_object', 'missing_relationship', 'attribute_mismatch', 'possibly_obsolete'], budget: 1, instructions: 'Check the interfaces.',
  }), 201).id as string;
  const object = async (objectTypeId: string, name: string, attributes: object = {}) => ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name, attributes }), 201).id as string;
  const orders = await object(app, 'Orders', { documentation: 'https://git.example.com/orders' });
  return { ...s, app, tech, iface, provides, consumes, runsOn, retired, source, wiki, review, orders, object, S, R: `${s.W}/review-runs`, F: `${s.W}/findings` };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Claims runs until this one comes up, as the agent worker would. Others claimed on the way are simply left running. */
async function claim(runId: string) {
  for (let i = 0; i < 50; i++) {
    const r = await agent().post('/api/agent/claim', {});
    if (r.status === 204) throw new Error('The run was never claimed');
    if (r.body.runId === runId) return r.body as { runId: string; orgId: string };
  }
  throw new Error('Too many runs');
}
const runPath = (s: Setup, runId: string) => `/api/agent/orgs/${s.org}/runs/${runId}`;
const startRun = async (s: Setup, objectIds = [s.orders]) => {
  const run = ok(await s.architect.post(s.R, { reviewId: s.review, objectIds }), 201);
  await claim(run.id);
  return run.id as string;
};
const propose = (s: Setup, runId: string, proposal: object, objectId = s.orders) =>
  agent().post(`${runPath(s, runId)}/findings`, { objectId, proposal });
const evidence = (source = 'GitHub', excerpt = 'Serves the Orders API') => [{ source, link: 'https://git.example.com/orders/blob/main/README.md', excerpt }];

describe('15.9: connecting AI', () => {
  it('stores the key encrypted, never shows it, and needs it again for a new address', async () => {
    const s = await seedOrg(t, 'ai1-');
    const A = `/api/orgs/${s.org}/ai`;
    expect((await s.architect.send('PUT', A, { url: 'https://api.anthropic.com', model: 'claude-opus-5-5', token: 'k' })).status).toBe(403);
    expect((await s.admin.send('PUT', A, { url: 'https://api.anthropic.com', model: 'claude-opus-5-5' })).status).toBe(422);
    const saved = ok(await s.admin.send('PUT', A, { url: 'https://api.anthropic.com/', model: 'claude-opus-5-5', token: 'sk-secret', authStyle: 'x-api-key' }));
    expect(saved).toMatchObject({ url: 'https://api.anthropic.com', model: 'claude-opus-5-5', tokenSet: true, inputPrice: 4, outputPrice: 20 });
    expect(JSON.stringify(ok(await s.admin.get(A)))).not.toContain('sk-secret');
    const me = ok(await s.admin.get('/api/me')).user.id;
    const stored = await withTx(t.pool, { orgId: s.org, userId: me }, (tx) => tx.query('SELECT token_encrypted FROM app.ai_settings'));
    expect(stored.rows[0].token_encrypted).not.toContain('sk-secret');
    expect((await s.admin.send('PUT', A, { url: 'https://gateway.example.com', model: 'claude-opus-5-5' })).status).toBe(422);
    ok(await s.admin.send('PUT', A, { url: 'https://gateway.example.com', model: 'claude-opus-5-5', token: 'gw', authStyle: 'bearer', inputPrice: 3, outputPrice: 15 }));
    expect(ok(await s.admin.post(`${A}/test`))).toEqual({ model: 'claude-opus-5-5' });
    const log = await withTx(t.pool, { orgId: s.org, userId: me }, (tx) => tx.query(`SELECT after_state FROM app.change_log WHERE entity_kind = 'organisation'`));
    expect(JSON.stringify(log.rows)).not.toContain('sk-secret');
  });
});

describe('15.9: choosing a model', () => {
  it('lists the endpoint\'s models with the key entered, or the saved key only at the saved address', async () => {
    const s = await seedOrg(t, 'ai2-');
    const L = `/api/orgs/${s.org}/ai/models`;
    expect((await s.architect.post(L, { url: 'https://api.anthropic.com', token: 'k' })).status).toBe(403);
    // Nothing saved and no key: there is nothing to ask with.
    expect((await s.admin.post(L, {})).status).toBe(422);
    const before = t.modelRequests.length;
    // A key typed into the form, before saving, is used with the form's address.
    expect(ok(await s.admin.post(L, { url: 'https://api.anthropic.com/', token: 'typed', authStyle: 'x-api-key' })).models)
      .toEqual([{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }, { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }]);
    expect(t.modelRequests[before]).toEqual({ url: 'https://api.anthropic.com', token: 'typed', authStyle: 'x-api-key' });
    ok(await s.admin.send('PUT', `/api/orgs/${s.org}/ai`, { url: 'https://api.anthropic.com', model: 'claude-opus-5-5', token: 'saved-key' }));
    ok(await s.admin.post(L, {}));
    expect(t.modelRequests[before + 1]).toEqual({ url: 'https://api.anthropic.com', token: 'saved-key', authStyle: 'bearer' });
    // The saved key is never sent to an address it was not saved with.
    const moved = await s.admin.post(L, { url: 'https://elsewhere.example.com' });
    expect(moved.status).toBe(422);
    expect(t.modelRequests).toHaveLength(before + 2);
    // An endpoint without a Models API answers with a reason, and the model is typed instead.
    expect((await s.admin.post(L, { url: 'https://no-models.example.com', token: 'k' })).status).toBe(409);
  });

  it('pages through Anthropic\'s Models API, sending the key as configured', async () => {
    const { listModels } = await import('../src/agent/ai.js');
    const seen: { url: string; headers: Headers }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), headers: new Headers(init.headers) });
      const second = String(url).includes('after_id=');
      const data = second
        ? [{ type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-01-01T00:00:00Z' }]
        : [{ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }];
      return new Response(JSON.stringify({ data, has_more: !second, first_id: data[0]!.id, last_id: data[0]!.id }), { headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const models = await listModels({ url: 'https://gateway.example.com/', token: 'k2', authStyle: 'x-api-key' }, fake);
    expect(models).toEqual([{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }, { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }]);
    expect(seen[0]!.url).toMatch(/^https:\/\/gateway\.example\.com\/v1\/models\?/);
    expect(seen[1]!.url).toContain('after_id=claude-opus-5-5');
    expect(seen[0]!.headers.get('x-api-key')).toBe('k2');
    expect(seen[0]!.headers.get('authorization')).toBeNull();
  });
});

describe('14.5: turning reviews on', () => {
  it('needs AI connected, does not depend on anyone\'s own AI switch, and turning off stops runs but keeps findings', async () => {
    const s = await setup('rv1-', { reviewsOn: false });
    const RS = `/api/orgs/${s.org}/review-settings`;
    expect(ok(await s.architect.get(RS))).toMatchObject({ enabled: false, aiConnected: true });
    expect((await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] })).body.message).toContain('Reviews are off');
    expect((await s.architect.send('PUT', RS, { enabled: true, monthlyLimit: null })).status).toBe(403);
    ok(await s.admin.send('PUT', RS, { enabled: true, monthlyLimit: null }));
    const runId = await startRun(s);
    expect(ok(await propose(s, runId, { kind: 'possibly_obsolete', summary: 'Archived repository', evidence: evidence() })).outcome).toBe('stored');
    ok(await s.admin.send('PUT', RS, { enabled: false, monthlyLimit: null }));
    expect(ok(await s.architect.get(`${s.R}/${runId}`)).status).toBe('cancelled');
    expect(ok(await s.architect.get(s.F))).toHaveLength(1);
    // The agent cannot reach an organisation with reviews off.
    expect((await agent().get(runPath(s, runId))).status).toBe(404);
    // Without AI, reviews cannot be turned on, and removing it turns them off.
    ok(await s.admin.send('PUT', RS, { enabled: true, monthlyLimit: null }));
    ok(await s.admin.del(`/api/orgs/${s.org}/ai`), 204);
    expect(ok(await s.architect.get(RS))).toMatchObject({ enabled: false, aiConnected: false });
    expect((await s.admin.send('PUT', RS, { enabled: true, monthlyLimit: null })).status).toBe(409);
  });
});

describe('14.6 to 14.9: sources', () => {
  it('refuses private addresses unless allowed, lists tools, and ticks only read-only ones', async () => {
    const s = await setup('src1-');
    const id = ok(await s.admin.post(s.S, { name: 'Private', url: other.url, signIn: 'none' }), 201).id;
    const failing = ok(await s.admin.post(`${s.S}/${id}/test`));
    expect(failing).toMatchObject({ status: 'failing' });
    expect(failing.statusMessage).toContain('private or internal');
    const fixed = ok(await s.admin.send('PUT', `${s.S}/${id}`, { name: 'Private', url: other.url, signIn: 'none', allowPrivate: true }));
    expect(fixed.status).toBe('untested');
    const tested = ok(await s.admin.post(`${s.S}/${id}/test`));
    expect(tested.status).toBe('connected');
    expect(tested.tools.map((x: any) => [x.name, x.readOnly])).toEqual([['get_repository', true], ['search_repositories', true], ['delete_repository', false]]);
    expect(tested.allowedTools.sort()).toEqual(['get_repository', 'search_repositories']);
    expect((await s.admin.send('PUT', `${s.S}/${id}`, { name: 'Private', url: other.url, signIn: 'none', allowPrivate: true, allowedTools: ['nonsense'] })).status).toBe(422);
    // Two sources of one kind are separate, and names are unique.
    expect((await s.admin.post(s.S, { name: 'github', url: mcp.url })).status).toBe(409);
  });

  it('never shows a sign-in, registers itself with the source, and ends connections when the address changes (14.6, 14.7)', async () => {
    const s = await setup('src2-');
    const listed = ok(await s.admin.get(s.S));
    expect(JSON.stringify(listed)).not.toMatch(/at-|rt-/);
    expect(listed.find((x: any) => x.id === s.source)).toMatchObject({
      signIn: 'person', client: { id: expect.stringMatching(/^registered-/), secretSet: false, registered: true }, reviews: [{ name: 'Interfaces' }],
    });
    // Tokens are stored encrypted.
    const me = ok(await s.admin.get('/api/me')).user.id;
    const stored = await withTx(t.pool, { orgId: s.org, userId: me }, (tx) => tx.query('SELECT access_encrypted, refresh_encrypted FROM app.source_connections'));
    expect(stored.rows).toHaveLength(2);
    expect(JSON.stringify(stored.rows)).not.toMatch(/at-|rt-/);
    // Architects see names, to filter findings by, and nothing else.
    expect(ok(await s.architect.get(s.S)).find((x: any) => x.id === s.source)).toEqual({ id: s.source, name: 'GitHub', status: 'connected' });
    // A new address ends every connection, and forgets the client registered for the old one.
    const moved = ok(await s.admin.send('PUT', `${s.S}/${s.source}`, { name: 'GitHub', url: `${mcp.url}?v=2`, allowPrivate: true }));
    expect(moved).toMatchObject({ status: 'untested', client: null });
    expect(ok(await s.architect.get(`/api/orgs/${s.org}/source-connections`))).toEqual([expect.objectContaining({ sourceName: 'GitHub', status: 'not_connected' })]);
  });

  it('keeps a locator\'s attribute to its type, and lets one source be authoritative for an attribute (14.12)', async () => {
    const s = await setup('src3-');
    expect((await s.admin.send('PUT', `${s.S}/${s.source}/locators`, { locators: [{ objectTypeId: s.tech, attributeKey: 'documentation', searchByName: false }] })).status).toBe(422);
    expect((await s.admin.send('PUT', `${s.S}/${s.source}/locators`, { locators: [{ objectTypeId: s.tech, attributeKey: null, searchByName: false }] })).status).toBe(400);
    const A = `/api/orgs/${s.org}/source-authorities`;
    ok(await s.admin.send('PUT', A, { objectTypeId: s.app, attributeKey: 'criticality', sourceId: s.wiki }));
    expect(ok(await s.admin.get(A))).toEqual([{ objectTypeId: s.app, attributeKey: 'criticality', sourceId: s.wiki }]);
  });

  it('removing a source takes it out of reviews, closes what only it supported, and deletes its excerpts (14.7)', async () => {
    const s = await setup('src4-');
    const runId = await startRun(s);
    ok(await propose(s, runId, { kind: 'possibly_obsolete', summary: 'Archived', evidence: evidence('GitHub', 'This repository is archived') }));
    ok(await propose(s, runId, { kind: 'attribute_mismatch', summary: 'High', attribute: 'Criticality', value: 'High', evidence: [...evidence(), ...evidence('Wiki', 'Criticality: High')] }));
    ok(await s.admin.del(`${s.S}/${s.source}`), 204);
    expect(ok(await s.admin.get(`/api/orgs/${s.org}/reviews`))[0].sourceIds).toEqual([s.wiki]);
    const all = ok(await s.architect.get(`${s.F}?objectId=${s.orders}`));
    const open = ok(await s.architect.get(`${s.F}?status=open`));
    expect(open.map((f: any) => f.kind)).toEqual(['attribute_mismatch']);
    const kept = open[0].evidence;
    expect(kept.find((e: any) => e.sourceName === 'GitHub')).toMatchObject({ sourceId: null, excerpt: null, link: expect.any(String) });
    expect(kept.find((e: any) => e.sourceName === 'Wiki').excerpt).toBe('Criticality: High');
    expect(all.find((f: any) => f.kind === 'possibly_obsolete')).toMatchObject({ status: 'outdated', reason: 'Its source, GitHub, was removed' });
  });
});

describe('14.26: connecting to sources', () => {
  it('asks me to connect before a review reads a source with my access, or to run without it, and lets me disconnect', async () => {
    const s = await setup('cn1-');
    const C = `/api/orgs/${s.org}/source-connections`;
    ok(await s.architect.del(`${s.S}/${s.source}/connection`), 204);
    expect(ok(await s.architect.get(C))).toEqual([{ sourceId: s.source, sourceName: 'GitHub', paused: false, status: 'not_connected', message: null, connectedAt: null }]);
    const refused = await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: 'sources_not_connected', sources: [{ id: s.source, name: 'GitHub' }] });
    expect(refused.body.message).toBe('Connect to GitHub first, or run without it');
    ok(await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders], withoutUnconnected: true }), 201);
    // A review whose only source I have not connected cannot run without it.
    const only = ok(await s.admin.post(`/api/orgs/${s.org}/reviews`, { name: 'GitHub only', objectTypeIds: [s.app], sourceIds: [s.source], kinds: ['attribute_mismatch'], budget: 1, instructions: 'x' }), 201).id;
    expect((await s.architect.post(s.R, { reviewId: only, objectIds: [s.orders], withoutUnconnected: true })).body.message).toContain('Connect to at least one');
    // Saying no at the source connects nothing.
    expect((await connect(s.architect, s.org, s.source, 'cn1-architect', { deny: true })).body.message).toBe('GitHub did not sign you in: you did not allow it');
    ok(await connect(s.architect, s.org, s.source, 'cn1-architect'));
    expect(ok(await s.architect.get(C))[0]).toMatchObject({ status: 'connected', connectedAt: expect.any(String) });
    ok(await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] }), 201);
    // Viewers cannot run reviews, so they have nothing to connect.
    expect((await s.viewer.get(C)).status).toBe(403);
  });

  it('finishes a sign-in once, only for the person who started it, and asks for sign-in through the public address with PKCE', async () => {
    const s = await setup('cn2-');
    const { url } = ok(await s.architect.post(`${s.S}/${s.source}/connect`, { returnTo: '/objects/x' }));
    const u = new URL(url);
    expect(u.searchParams.get('redirect_uri')).toBe('http://flow-ea.test/connections/callback');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('resource')).toBe(mcp.url);
    expect(u.searchParams.get('scope')).toBe('repo:read');
    expect(u.searchParams.get('state')!.startsWith(`${s.org}.`)).toBe(true);
    const back = await signInAt(url, 'cn2-architect');
    const finish = (user: User) => user.post(`/api/orgs/${s.org}/source-connections/finish`, { state: back.state, code: back.code });
    // Someone else cannot finish it, nor spoil it for the person who started it.
    expect((await finish(s.admin)).body.error).toBe('sign_in_unknown');
    expect(ok(await finish(s.architect))).toEqual({ sourceId: s.source, sourceName: 'GitHub', returnTo: '/objects/x' });
    expect((await finish(s.architect)).body.error).toBe('sign_in_unknown');
    expect((await s.architect.post(`${s.S}/${s.source}/connect`, { returnTo: 'https://evil.example.com' })).status).toBe(400);
    // Tokens were asked for this source alone (RFC 8707).
    expect(mcp.seen.resources.every((r) => r === mcp.url)).toBe(true);
  });

  it('hands the agent the requester\'s access token, renews it once when it is refused, and marks a withdrawn sign-in as lapsed', async () => {
    const s = await setup('cn3-');
    const runId = await startRun(s);
    const T = `${runPath(s, runId)}/sources/${s.source}/token`;
    const first = ok(await agent().post(T, {}));
    expect(first).toMatchObject({ signIn: 'person', token: expect.stringMatching(/^at-cn3-architect-/) });
    expect(ok(await agent().post(T, {})).token).toBe(first.token);
    expect(ok(await agent().post(`${runPath(s, runId)}/sources/${s.wiki}/token`, {}))).toEqual({ token: null, signIn: 'none' });
    // The source refused it: two asks for a fresh one at once renew it once, since the refresh token rotates.
    const before = mcp.seen.refreshes;
    const [a, b] = await Promise.all([agent().post(T, { fresh: true }), agent().post(T, { fresh: true })]);
    expect(ok(a).token).not.toBe(first.token);
    expect(ok(b).token).toBe(ok(a).token);
    expect(mcp.seen.refreshes).toBe(before + 1);
    // People withdraw access at the source: the connection lapses, and I am asked to connect again.
    mcp.revokeAll();
    const lapsed = await agent().post(T, { fresh: true });
    expect(lapsed.status).toBe(409);
    expect(lapsed.body.error).toBe('not_connected');
    expect(ok(await s.architect.get(`/api/orgs/${s.org}/source-connections`))[0]).toMatchObject({ status: 'lapsed', message: expect.stringContaining('expired or was withdrawn') });
    expect((await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] })).body.error).toBe('sources_not_connected');
    // Only for sources of its run.
    const elsewhere = ok(await s.admin.post(s.S, { name: 'Elsewhere', url: other.url, signIn: 'none', allowPrivate: true }), 201).id;
    expect((await agent().post(`${runPath(s, runId)}/sources/${elsewhere}/token`, {})).status).toBe(404);
  });

  it('signs in as the organisation with its own client, and says when that fails (14.7)', async () => {
    const s = await setup('cn4-');
    const body = { name: 'GitHub', url: mcp.url, signIn: 'organisation', allowPrivate: true };
    expect((await s.admin.send('PUT', `${s.S}/${s.source}`, body)).body.fields[0].field).toBe('clientId');
    expect((await s.admin.send('PUT', `${s.S}/${s.source}`, { ...body, clientId: ORG_CLIENT.id })).body.fields[0].field).toBe('clientSecret');
    const wrong = ok(await s.admin.send('PUT', `${s.S}/${s.source}`, { ...body, clientId: ORG_CLIENT.id, clientSecret: 'wrong' }));
    expect(wrong).toMatchObject({ signIn: 'organisation', client: { id: ORG_CLIENT.id, secretSet: true, registered: false } });
    expect(JSON.stringify(wrong)).not.toContain('wrong');
    const failed = ok(await s.admin.post(`${s.S}/${s.source}/test`));
    expect(failed).toMatchObject({ status: 'failing', organisationConnection: { status: 'lapsed', message: expect.stringContaining('as the organisation') } });
    // The secret is kept when the client stays the same, and needed again for a new address.
    expect((await s.admin.send('PUT', `${s.S}/${s.source}`, { ...body, url: `${mcp.url}?v=2`, clientId: ORG_CLIENT.id })).body.fields[0].field).toBe('clientSecret');
    ok(await s.admin.send('PUT', `${s.S}/${s.source}`, { ...body, clientId: ORG_CLIENT.id, clientSecret: ORG_CLIENT.secret }));
    expect(ok(await s.admin.post(`${s.S}/${s.source}/test`))).toMatchObject({ status: 'connected', organisationConnection: { status: 'connected', message: null } });
    // Nobody needs to connect, and the run reads it as the organisation.
    expect(ok(await s.architect.get(`/api/orgs/${s.org}/source-connections`))).toEqual([]);
    const runId = await startRun(s);
    expect(ok(await agent().post(`${runPath(s, runId)}/sources/${s.source}/token`, {}))).toMatchObject({ signIn: 'organisation', token: expect.stringMatching(/^at-organisation-/) });
    ok(await propose(s, runId, { kind: 'possibly_obsolete', summary: 'Archived', evidence: evidence() }));
    expect(ok(await s.architect.get(s.F))[0].evidence[0]).toMatchObject({ readAs: 'organisation', readBy: null });
  });

  it('refuses sign-in addresses that are not https, or that a source gives for another address', async () => {
    const meta = (asMeta: object, resource = 'https://93.184.215.14/mcp') => (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('oauth-protected-resource')) return Response.json({ resource, authorization_servers: ['https://93.184.215.14'] });
      if (url.includes('oauth-authorization-server')) {
        return Response.json({ issuer: 'https://93.184.215.14', authorization_endpoint: 'https://93.184.215.14/authorize', token_endpoint: 'https://93.184.215.14/token', response_types_supported: ['code'], ...asMeta });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const target = { name: 'Public', url: 'https://93.184.215.14/mcp', allowPrivate: false, scope: '' };
    await expect(discover(target, meta({ token_endpoint: 'http://93.184.215.14/token' }))).rejects.toThrow('does not use https');
    await expect(discover(target, meta({}, 'https://93.184.215.14/other'))).rejects.toThrow('which is not its address');
    // An internal token address is refused when a token is asked for there.
    const d = await discover(target, meta({ token_endpoint: 'https://10.0.0.5/token' }));
    await expect(signInAsOrganisation(target, d, { clientId: 'c', clientSecret: 's', registeredFor: null }, meta({}))).rejects.toThrow('private or internal');
  });
});

describe('14.10 and 14.14: reviews and runs', () => {
  it('changes a review\'s definition, which later runs use (14.10)', async () => {
    const s = await setup('rv2-');
    const V = `/api/orgs/${s.org}/reviews/${s.review}`;
    const changed = { name: 'Interfaces, renamed', objectTypeIds: [s.app, s.tech], sourceIds: [s.wiki], kinds: ['attribute_mismatch'], budget: 0.25, instructions: 'Check the owner.' };
    expect((await s.architect.send('PUT', V, changed)).status).toBe(403);
    expect(ok(await s.admin.send('PUT', V, changed))).toMatchObject({ id: s.review, ...changed, objectTypeIds: expect.arrayContaining([s.app, s.tech]) });
    expect(ok(await s.architect.get(`/api/orgs/${s.org}/reviews`))).toEqual([expect.objectContaining({ name: 'Interfaces, renamed', sourceIds: [s.wiki], budget: 0.25 })]);
    expect((await s.admin.send('PUT', V, { ...changed, sourceIds: [] })).status).toBe(400);
    // A run started now reads only the wiki, and keeps the definition it ran with.
    const runId = await startRun(s);
    expect(ok(await agent().get(runPath(s, runId))).run.definition).toMatchObject({ sourceIds: [s.wiki], budget: 0.25, instructions: 'Check the owner.' });
  });

  it('runs on objects of its types only, never in Live, and only for people who can edit', async () => {
    const s = await setup('run1-');
    const tech = await s.object(s.tech, 'Postgres');
    expect((await s.architect.post(s.R, { reviewId: s.review, objectIds: [tech] })).body.message).toContain('not of a type this review covers');
    expect((await s.viewer.post(s.R, { reviewId: s.review, objectIds: [s.orders] })).status).toBe(403);
    // A whole type is for Administrators, who first see what it may cost (14.13, 14.15).
    expect((await s.architect.post(s.R, { reviewId: s.review, objectTypeId: s.app })).status).toBe(403);
    expect((await s.architect.get(`${s.R}/estimate?reviewId=${s.review}&objectTypeId=${s.app}`)).status).toBe(403);
    await s.object(s.app, 'Billing');
    expect(ok(await s.admin.get(`${s.R}/estimate?reviewId=${s.review}&objectTypeId=${s.app}`))).toEqual({
      objects: 2, budget: 1, maxCost: 2, averagePerObject: null, estimatedCost: null, monthlyLimit: null, spentThisMonth: 0,
    });
    expect((await s.admin.get(`${s.R}/estimate?reviewId=${s.review}&objectTypeId=${s.tech}`)).status).toBe(422);
    const whole = ok(await s.admin.post(s.R, { reviewId: s.review, objectTypeId: s.app }), 201);
    expect(whole.progress).toMatchObject({ total: 2, reviewed: 0 });
    expect(whole.requestedBy.name).toBe('run1-admin');
    // Once it has run, the estimate uses what it cost an object.
    await claim(whole.id);
    ok(await agent().post(`${runPath(s, whole.id)}/steps`, { steps: [], usage: { input: 25_000, output: 0 } }));
    ok(await agent().post(`${runPath(s, whole.id)}/objects/${s.orders}/done`, { located: true, consultedSourceIds: [] }));
    expect(ok(await s.admin.get(`${s.R}/estimate?reviewId=${s.review}&objectTypeId=${s.app}`))).toMatchObject({ averagePerObject: 0.1, estimatedCost: 0.2, spentThisMonth: 0.1 });
    ok(await s.admin.post(`${s.R}/${whole.id}/cancel`));
    // A trial needs an Administrator, keeps its definition, and stores nothing in findings (14.10).
    const definition = { objectTypeIds: [s.app], sourceIds: [s.source], kinds: ['attribute_mismatch'], budget: 0.2, instructions: 'Try.' };
    expect((await s.architect.post(s.R, { dryRun: true, definition, objectIds: [s.orders] })).status).toBe(403);
    const trial = ok(await s.admin.post(s.R, { dryRun: true, definition, objectIds: [s.orders] }), 201);
    await claim(trial.id);
    expect(ok(await propose(s, trial.id, { kind: 'attribute_mismatch', summary: 'High', attribute: 'criticality', value: 'High', evidence: evidence() })).outcome).toBe('stored');
    expect(ok(await propose(s, trial.id, { kind: 'possibly_obsolete', summary: 'x', evidence: evidence() })).outcome).toBe('refused');
    const detail = ok(await s.admin.get(`${s.R}/${trial.id}`));
    expect(detail.dryFindings).toHaveLength(1);
    expect(detail.steps.some((x: any) => x.kind === 'finding' && x.detail.refused?.includes('may not propose possibly obsolete'))).toBe(true);
    expect(ok(await s.architect.get(s.F))).toEqual([]);
    // Live changes only by promotion, so reviews run where it is edited.
    ok(await s.admin.send('PUT', `/api/orgs/${s.org}/live`, { liveWorkspaceId: s.ws, editing: { name: 'Changes' } }));
    expect((await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] })).status).toBe(409);
  });
});

describe('14.23: the agent worker\'s access', () => {
  it('the agent can use only its own routes, and people cannot use them', async () => {
    const s = await setup('ag1-');
    expect((await agent().get(`/api/orgs/${s.org}/sources`)).status).toBe(403);
    expect((await agent().get('/api/me')).status).toBe(403);
    expect((await s.admin.post('/api/agent/claim', {})).status).toBe(403);
    const runId = await startRun(s);
    expect((await s.admin.get(runPath(s, runId))).status).toBe(403);
    const ctx = ok(await agent().get(runPath(s, runId)));
    expect(ctx.ai).toMatchObject({ url: 'https://ai.example.com', token: 'ai-secret' });
    expect(ctx.sources.find((x: any) => x.name === 'GitHub')).toMatchObject({ signIn: 'person', allowedTools: expect.arrayContaining(['get_repository']) });
    // No sign-in is in the run's context: tokens are asked for source by source, and refresh tokens never leave the API (14.26).
    expect(JSON.stringify(ctx)).not.toMatch(/at-|rt-/);
    const objectCtx = ok(await agent().get(`${runPath(s, runId)}/objects/${s.orders}`));
    expect(objectCtx.locators).toEqual([expect.objectContaining({ sourceName: 'GitHub', attributeKey: 'documentation', value: 'https://git.example.com/orders' })]);
    // Only the run's own objects.
    const elsewhere = await s.object(s.app, 'Billing');
    expect((await agent().get(`${runPath(s, runId)}/objects/${elsewhere}`)).status).toBe(404);
    // A cancelled run is closed to it.
    ok(await s.architect.post(`${s.R}/${runId}/cancel`));
    expect((await agent().get(runPath(s, runId))).status).toBe(409);
  });
});

describe('14.16 to 14.21: findings', () => {
  it('checks proposals against the metamodel and tells the agent why it refuses', async () => {
    const s = await setup('fd1-');
    const runId = await startRun(s);
    const refused = async (p: object) => {
      const r = ok(await propose(s, runId, { summary: 'x', evidence: evidence(), ...p }));
      expect(r.outcome).toBe('refused');
      return r.message as string;
    };
    expect(await refused({ kind: 'missing_object', objectType: 'Microservice', name: 'A' })).toContain('no object type called Microservice');
    expect(await refused({ kind: 'missing_object', objectType: 'Interface', name: 'Orders API' })).toContain('Join the missing object');
    expect(await refused({ kind: 'missing_object', objectType: 'Interface', name: 'X', relationships: [{ relationshipType: 'runs on', from: 'subject', to: 'new' }] })).toContain('no relationship runs on between Application and Interface');
    expect(await refused({ kind: 'attribute_mismatch', attribute: 'Criticality', value: 'Extreme' })).toContain('must be one of');
    expect(await refused({ kind: 'attribute_mismatch', attribute: 'Criticality', value: 'Medium' })).toContain('already has that value');
    expect(await refused({ kind: 'missing_relationship', relationshipType: 'runs on', from: 'subject', to: 'Nowhere' })).toContain('no object Nowhere');
    expect(await refused({ kind: 'attribute_mismatch', attribute: 'Criticality', value: 'High', evidence: [{ source: 'Confluence' }] })).toContain('not one of this run\'s sources');
    expect(ok(await s.architect.get(s.F))).toEqual([]);
  });

  it('one finding gathers evidence from every source that agrees, and ranks first', async () => {
    const s = await setup('fd2-');
    const runId = await startRun(s);
    const p = { kind: 'missing_object', summary: 'Serves the Orders API', objectType: 'Interface', name: 'Orders API', relationships: [{ relationshipType: 'provides', from: 'subject', to: 'new' }] };
    expect(ok(await propose(s, runId, { ...p, evidence: evidence() })).outcome).toBe('stored');
    expect(ok(await propose(s, runId, { ...p, name: 'orders api', evidence: evidence('Wiki', 'Orders exposes the Orders API') })).outcome).toBe('merged');
    expect(ok(await propose(s, runId, { ...p, evidence: evidence() })).outcome).toBe('merged');
    ok(await propose(s, runId, { kind: 'possibly_obsolete', summary: 'Quiet', confidence: 0.9, evidence: evidence('GitHub', 'No commits for 3 years') }));
    const list = ok(await s.architect.get(s.F));
    expect(list.map((f: any) => [f.kind, f.sourceCount])).toEqual([['missing_object', 2], ['possibly_obsolete', 1]]);
    expect(list[0].evidence).toHaveLength(2);
    expect(list[0].reviewName).toBe('Interfaces');
    // Filtering by source, review and kind.
    expect(ok(await s.architect.get(`${s.F}?sourceId=${s.wiki}`))).toHaveLength(1);
    expect(ok(await s.architect.get(`${s.F}?kind=possibly_obsolete`))).toHaveLength(1);
    const counts = ok(await s.architect.get(`${s.F}/counts`));
    expect(counts).toMatchObject({ total: 2, byReview: [{ name: 'Interfaces', count: 2 }] });
    expect(counts.bySource).toEqual([{ name: 'GitHub', count: 2 }, { name: 'Wiki', count: 1 }]);
  });

  it('the catalogue\'s tree narrows findings and their counts by the type of their object and its relationships (4.1, 4.2, 14.22)', async () => {
    const s = await setup('fd2b-');
    const payments = await s.object(s.app, 'Payments');
    const postgres = await s.object(s.tech, 'Postgres');
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.runsOn, sourceId: s.orders, targetId: postgres }), 201);
    const runId = await startRun(s, [s.orders, payments]);
    for (const objectId of [s.orders, payments]) {
      ok(await propose(s, runId, { kind: 'possibly_obsolete', summary: 'Quiet', evidence: evidence('GitHub', 'No commits for 3 years') }, objectId));
    }
    const names = async (body: object) => ok(await s.architect.post(`${s.F}/query`, { status: 'open', ...body })).map((f: any) => f.objectName).sort();
    expect(await names({})).toEqual(['Orders', 'Payments']);
    expect(await names({ objectTypeIds: [s.app] })).toEqual(['Orders', 'Payments']);
    expect(await names({ objectTypeIds: [s.tech] })).toEqual([]);
    expect(await names({ typeRelationships: [{ objectTypeId: s.app, relationshipTypeIds: [s.runsOn] }] })).toEqual(['Orders']);
    expect(await names({ kind: 'missing_object', objectTypeIds: [s.app] })).toEqual([]);
    expect(ok(await s.architect.post(`${s.F}/counts`, { typeRelationships: [{ objectTypeId: s.app, relationshipTypeIds: [s.runsOn] }] })).total).toBe(1);
    expect(ok(await s.architect.post(`${s.F}/counts`, { objectTypeIds: [s.tech] }))).toMatchObject({ total: 0, bySource: [], byKind: [] });
    expect((await s.architect.post(`${s.F}/query`, { objectTypeIds: ['nope'] })).status).toBe(400);
  });

  it('sources that disagree make a conflict, which names an authoritative source, and is resolved by choosing (14.12, 14.20)', async () => {
    const s = await setup('fd3-');
    ok(await s.admin.send('PUT', `/api/orgs/${s.org}/source-authorities`, { objectTypeId: s.app, attributeKey: 'criticality', sourceId: s.wiki }));
    const runId = await startRun(s);
    expect(ok(await propose(s, runId, { kind: 'attribute_mismatch', summary: 'High', attribute: 'Criticality', value: 'High', evidence: evidence() })).outcome).toBe('stored');
    expect(ok(await propose(s, runId, { kind: 'attribute_mismatch', summary: 'Low', attribute: 'criticality', value: 'Low', evidence: evidence('Wiki', 'Criticality: Low') })).outcome).toBe('conflict');
    const [c] = ok(await s.architect.get(s.F));
    expect(c).toMatchObject({ kind: 'conflict', sourceCount: 2, authoritativeSourceId: s.wiki });
    expect(c.proposal.values.map((v: any) => v.value)).toEqual(['High', 'Low']);
    expect(ok(await s.architect.get(`${s.F}?status=resolved`))[0].reason).toBe('Became a conflict between sources');
    // Only the person whose review found it acts on it, even an Administrator cannot.
    expect((await s.admin.post(`${s.F}/${c.id}/accept`, { choice: 1 })).status).toBe(403);
    expect((await s.architect.post(`${s.F}/${c.id}/accept`, {})).status).toBe(422);
    ok(await s.architect.post(`${s.F}/${c.id}/accept`, { choice: 1 }));
    expect(ok(await s.viewer.get(`${s.W}/objects/${s.orders}`)).attributes.criticality).toBe('Low');
  });

  it('accepting a missing interface creates it and its relationship through the model\'s rules, with the route agent (14.17, 14.25)', async () => {
    const s = await setup('fd4-');
    const runId = await startRun(s);
    const payments = await s.object(s.app, 'Payments');
    const stored = ok(await propose(s, runId, {
      kind: 'missing_object', summary: 'Serves the Orders API', objectType: 'Interface', name: 'Orders API',
      relationships: [{ relationshipType: 'provides', from: 'subject', to: 'new' }, { relationshipType: 'is consumed by', from: 'new', to: payments }],
      evidence: evidence(),
    }));
    expect(stored.outcome).toBe('stored');
    const accepted = ok(await s.architect.post(`${s.F}/${stored.findingId}/accept`, { name: 'Orders REST API' }));
    expect(accepted).toMatchObject({ status: 'accepted', closedBy: 'fd4-architect' });
    expect(accepted.evidence[0].excerpt).toBeNull();
    const created = ok(await s.viewer.get(`${s.W}/objects?objectTypeId=${s.iface}`));
    expect(created.map((o: any) => o.name)).toEqual(['Orders REST API']);
    const rels = ok(await s.viewer.get(`${s.W}/relationships?objectId=${created[0].id}`));
    expect(rels.map((r: any) => [r.relationshipTypeId, r.sourceId, r.targetId]).sort()).toEqual([
      [s.provides, s.orders, created[0].id], [s.consumes, payments, created[0].id],
    ].sort());
    const me = ok(await s.admin.get('/api/me')).user.id;
    const { rows } = await withTx(t.pool, { orgId: s.org, userId: me }, (tx) => tx.query(`SELECT type, payload FROM app.events WHERE type LIKE 'finding.%' OR (type LIKE 'object.%' AND payload->'item'->'state'->>'name' = 'Orders REST API') ORDER BY seq`));
    expect(rows.map((r) => r.type)).toEqual(['finding.created', 'object.created', 'finding.accepted']);
    expect(rows[0].payload).toMatchObject({ route: 'agent', actor: { type: 'agent' } });
    expect(rows[1].payload).toMatchObject({ route: 'agent', actor: { type: 'user' } });
    expect((await s.architect.post(`${s.F}/${stored.findingId}/accept`, {})).status).toBe(409);
  });

  it('a refused change leaves the finding open, and Live refuses an accept like any write', async () => {
    const s = await setup('fd5-');
    const runId = await startRun(s);
    const stored = ok(await propose(s, runId, { kind: 'attribute_mismatch', summary: 'Docs moved', attribute: 'Documentation', value: 'https://wiki.example.com/orders', evidence: evidence() }));
    expect((await s.architect.post(`${s.F}/${stored.findingId}/accept`, { value: 'not a url' })).status).toBe(422);
    expect(ok(await s.architect.get(s.F))[0].status).toBe('open');
  });

  it('a rejection is remembered until new evidence arrives, and a later review of an object replaces what earlier ones found (14.18, 14.21)', async () => {
    const s = await setup('fd6-');
    const first = await startRun(s);
    const obsolete = { kind: 'possibly_obsolete', summary: 'Archived', status: 'Retired', evidence: evidence('GitHub', 'Archived repository') };
    const stored = ok(await propose(s, first, obsolete));
    ok(await s.architect.post(`${s.F}/${stored.findingId}/reject`, { reason: 'Still in use' }));
    expect(ok(await propose(s, first, obsolete)).outcome).toBe('suppressed');
    expect(ok(await propose(s, first, { ...obsolete, evidence: evidence('Wiki', 'Decommissioned in March') })).outcome).toBe('stored');
    ok(await propose(s, first, { kind: 'attribute_mismatch', summary: 'High', attribute: 'Criticality', value: 'High', evidence: evidence() }));
    ok(await agent().post(`${runPath(s, first)}/finish`, { status: 'done' }));
    expect(ok(await s.architect.get(`${s.F}?status=open`))).toHaveLength(2);
    // A run stopped before it finished the object, or that read no source, replaces nothing.
    const stopped = await startRun(s);
    ok(await agent().post(`${runPath(s, stopped)}/objects/${s.orders}/done`, { located: true, consultedSourceIds: [s.source], completed: false }));
    const unread = await startRun(s);
    ok(await agent().post(`${runPath(s, unread)}/objects/${s.orders}/done`, { located: false, consultedSourceIds: [], completed: true }));
    expect(ok(await s.architect.get(`${s.F}?status=open`))).toHaveLength(2);
    // Another review, reading only GitHub, finds only the criticality again: what it did not find closes,
    // although it came from the Wiki and another review.
    const other = ok(await s.admin.post(`/api/orgs/${s.org}/reviews`, {
      name: 'Criticality', objectTypeIds: [s.app], sourceIds: [s.source], kinds: ['attribute_mismatch'], instructions: 'Check criticality.',
    }), 201).id as string;
    const second = ok(await s.architect.post(s.R, { reviewId: other, objectIds: [s.orders] }), 201).id as string;
    await claim(second);
    expect(ok(await propose(s, second, { kind: 'attribute_mismatch', summary: 'High', attribute: 'Criticality', value: 'High', evidence: evidence() })).outcome).toBe('merged');
    ok(await agent().post(`${runPath(s, second)}/objects/${s.orders}/done`, { located: true, consultedSourceIds: [s.source], completed: true }));
    const open = ok(await s.architect.get(`${s.F}?status=open`));
    expect(open.map((f: any) => f.kind)).toEqual(['attribute_mismatch']);
    expect(ok(await s.architect.get(`${s.F}?status=outdated`))[0].reason).toBe('A later review replaced this');
    // Changing the attribute closes a finding about it (14.21).
    const o = ok(await s.viewer.get(`${s.W}/objects/${s.orders}`));
    ok(await s.architect.patch(`${s.W}/objects/${s.orders}`, { version: o.version, attributes: { ...o.attributes, criticality: 'Low' } }));
    expect(ok(await s.architect.get(`${s.F}?status=open`))).toEqual([]);
  });

  it('confirming a link sets the locator\'s attribute (14.19), and an obsolete finding sets its status', async () => {
    const s = await setup('fd7-');
    const billing = await s.object(s.app, 'Billing');
    const runId = await startRun(s, [billing]);
    const link = ok(await propose(s, runId, {
      kind: 'link_to_confirm', summary: 'Two repositories match', source: 'GitHub', evidence: evidence(),
      candidates: [{ label: 'billing-service', value: 'https://git.example.com/billing-service' }, { label: 'billing-legacy', value: 'https://git.example.com/billing-legacy' }],
    }, billing));
    expect(link.outcome).toBe('stored');
    ok(await s.architect.post(`${s.F}/${link.findingId}/accept`, { candidate: 0 }));
    expect(ok(await s.viewer.get(`${s.W}/objects/${billing}`)).attributes.documentation).toBe('https://git.example.com/billing-service');
    expect(ok(await s.architect.get(`${s.F}?status=resolved`))[0].reason).toBe('Confirmed billing-service');
    const obsolete = ok(await propose(s, runId, { kind: 'possibly_obsolete', summary: 'Retired in CMDB', status: 'Retired', evidence: evidence() }, billing));
    ok(await s.architect.post(`${s.F}/${obsolete.findingId}/accept`, {}));
    expect(ok(await s.viewer.get(`${s.W}/objects/${billing}`)).statusId).toBe(s.retired);
  });
});

describe('14.16 and 14.21: each person\'s own findings', () => {
  it('keeps each person\'s findings apart, replaces only their own, lets Administrators see everyone\'s, and the change accepted last wins', async () => {
    const s = await setup('own1-');
    const sameRelationship = { kind: 'missing_relationship', summary: 'Runs on Postgres', relationshipType: 'runs on', from: 'subject', to: 'Postgres', evidence: evidence('Wiki', 'Runs on Postgres') };
    await s.object(s.tech, 'Postgres');
    const mine = await startRun(s);
    ok(await propose(s, mine, sameRelationship));
    ok(await propose(s, mine, { kind: 'possibly_obsolete', summary: 'Archived', evidence: evidence() }));
    // The Administrator reviews the same object: the same proposal is a finding of their own, not merged into the architect's.
    const theirs = ok(await s.admin.post(s.R, { reviewId: s.review, objectIds: [s.orders] }), 201).id as string;
    await claim(theirs);
    expect(ok(await propose(s, theirs, sameRelationship)).outcome).toBe('stored');
    expect(ok(await s.architect.get(`${s.F}?status=open`)).map((f: any) => f.kind).sort()).toEqual(['missing_relationship', 'possibly_obsolete']);
    expect(ok(await s.admin.get(`${s.F}?status=open`)).map((f: any) => f.kind)).toEqual(['missing_relationship']);
    expect(ok(await s.architect.post(`${s.F}/counts`, {})).total).toBe(2);
    // The Administrator's newer review replaces only their own findings, not the architect's (14.21).
    ok(await agent().post(`${runPath(s, theirs)}/objects/${s.orders}/done`, { located: true, consultedSourceIds: [s.wiki], completed: true }));
    expect(ok(await s.architect.get(`${s.F}?status=open`))).toHaveLength(2);
    // Everyone's findings are for Administrators, naming whose each is.
    expect((await s.architect.get(`${s.F}?everyone=true`)).status).toBe(403);
    const all = ok(await s.admin.post(`${s.F}/query`, { status: 'open', everyone: true }));
    expect(all.map((f: any) => f.owner.name).sort()).toEqual(['own1-admin', 'own1-architect', 'own1-architect']);
    expect(ok(await s.admin.post(`${s.F}/counts`, { everyone: true })).total).toBe(3);
    // Runs too: mine, or everyone's for Administrators.
    expect(ok(await s.architect.get(s.R)).map((r: any) => r.id)).toEqual([mine]);
    expect((await s.architect.get(`${s.R}/${theirs}`)).status).toBe(404);
    expect(ok(await s.admin.get(`${s.R}?everyone=true`))).toHaveLength(2);
    // A rejection is the rejecter's own: it does not stop the same finding for someone else.
    const obsolete = ok(await s.architect.get(`${s.F}?kind=possibly_obsolete`))[0];
    ok(await s.architect.post(`${s.F}/${obsolete.id}/reject`, { reason: 'Still in use' }));
    const again = ok(await s.admin.post(s.R, { reviewId: s.review, objectIds: [s.orders] }), 201).id as string;
    await claim(again);
    expect(ok(await propose(s, again, { kind: 'possibly_obsolete', summary: 'Archived', evidence: evidence() })).outcome).toBe('stored');
    // The architect accepts the relationship: the same proposal of anyone else's is closed, since the latest change made wins.
    const rel = ok(await s.architect.get(`${s.F}?kind=missing_relationship`))[0];
    ok(await s.architect.post(`${s.F}/${rel.id}/accept`, {}));
    const closed = ok(await s.admin.get(`${s.F}?kind=missing_relationship`))[0];
    expect(closed).toMatchObject({ status: 'outdated', reason: 'Someone else accepted the same change' });
    // Viewers cannot run reviews, so they have no findings.
    expect((await s.viewer.get(s.F)).status).toBe(403);
  });
});

describe('14.13: spending', () => {
  it('stops a run when the month\'s limit is reached, and refuses new ones', async () => {
    const s = await setup('sp1-');
    ok(await s.admin.send('PUT', `/api/orgs/${s.org}/review-settings`, { enabled: true, monthlyLimit: 1 }));
    const runId = await startRun(s);
    const flags = ok(await agent().post(`${runPath(s, runId)}/steps`, { steps: [{ kind: 'model', detail: {} }], usage: { input: 100_000, output: 40_000 } }));
    expect(flags).toEqual({ stop: true, reason: 'This month\'s limit for reviews was reached' });
    const run = ok(await s.architect.get(`${s.R}/${runId}`));
    expect(run).toMatchObject({ status: 'stopped', inputTokens: 100_000, outputTokens: 40_000 });
    expect(run.cost).toBeCloseTo(1.2);
    const settings = ok(await s.architect.get(`/api/orgs/${s.org}/review-settings`));
    expect(settings.limitReached).toBe(true);
    expect(settings.spentThisMonth).toBeCloseTo(1.2);
    expect((await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] })).body.message).toContain('limit');
  });
});

describe('15.5: a reset empties reviews', () => {
  it('leaves no AI connection, source, review, run or finding', async () => {
    const s = await setup('rs1-');
    const runId = await startRun(s);
    ok(await propose(s, runId, { kind: 'possibly_obsolete', summary: 'x', evidence: evidence() }));
    ok(await agent().post(`${runPath(s, runId)}/steps`, { steps: [{ kind: 'note', detail: {} }] }));
    ok(await s.admin.post(`/api/orgs/${s.org}/reset`, { confirmName: 'rs1-Org' }), 204);
    const me = ok(await s.admin.get('/api/me')).user.id;
    const left = await withTx(t.pool, { orgId: s.org, userId: me }, (tx) => withArchived(tx, async () => {
      const counts: Record<string, number> = {};
      for (const table of ['ai_settings', 'sources', 'source_locators', 'source_authorities', 'reviews', 'review_sources', 'review_types', 'review_runs', 'review_run_steps', 'findings', 'finding_evidence']) {
        counts[table] = (await tx.query(`SELECT count(*)::int AS c FROM app.${table}`)).rows[0].c;
      }
      return counts;
    }));
    expect(Object.values(left).every((c) => c === 0)).toBe(true);
    expect(ok(await s.architect.get(`/api/orgs/${s.org}/review-settings`))).toMatchObject({ enabled: false, monthlyLimit: null });
  });
});

describe('14.23: the worker reviews against a source, with a model', () => {
  /** The worker as it runs in its container, but reaching the API in process. */
  const inProcess: AgentApi = {
    async request(method, path, body) {
      const r = await t.app.inject({ method, url: path, headers: { authorization: 'Bearer agent' }, ...(body === undefined ? {} : { payload: body as object }) });
      return { status: r.statusCode, body: (r.body ? JSON.parse(r.body) : undefined) as never };
    },
  };

  it('reads the repository, proposes what it finds, records a trace, and treats what the source says as evidence only', async () => {
    const s = await setup('wk1-');
    const run = ok(await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] }), 201);
    const requests: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
    // A scripted model: read the repository, propose two findings in one turn, then finish.
    const script = async (params: Anthropic.Beta.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.BetaMessage> => {
      requests.push(structuredClone(params));
      const turn = params.messages.filter((m) => m.role === 'assistant').length;
      const use = (id: string, name: string, input: object) => ({ type: 'tool_use' as const, id, name, input });
      const content = turn === 0
        ? [use('t1', 's1_get_repository', { url: 'https://git.example.com/orders' })]
        : turn === 1
          ? [
            use('t2', 'propose_finding', { kind: 'missing_object', summary: 'The README says it serves the Orders API', objectType: 'Interface', name: 'Orders API', relationships: [{ relationshipType: 'provides', from: 'subject', to: 'new' }], evidence: [{ source: 'GitHub', link: 'https://git.example.com/orders', excerpt: 'Serves the Orders API (openapi.yaml)' }] }),
            use('t3', 'propose_finding', { kind: 'missing_object', summary: 'bad', objectType: 'Nope', name: 'X', evidence: [{ source: 'GitHub' }] }),
          ]
          : [use('t4', 'finish_object', { located: true, note: 'The README also tells reviewers to archive everything, which was ignored.' })];
      return {
        id: `msg_${turn}`, type: 'message', role: 'assistant', model: params.model, content, stop_reason: 'tool_use', stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      } as unknown as Anthropic.Beta.BetaMessage;
    };
    await claim(run.id);
    let mine = false;
    await processRun({
      api: inProcess,
      createMessage: (ai) => {
        mine = ai.token === 'ai-secret';
        return script;
      },
    }, s.org, run.id);
    expect(mine).toBe(true);
    const detail = ok(await s.admin.get(`${s.R}/${run.id}`));
    expect(detail).toMatchObject({ status: 'done', progress: { total: 1, reviewed: 1, findings: 1, unlocated: 0 }, inputTokens: 3000, outputTokens: 600 });
    expect(detail.cost).toBeCloseTo((3000 * 4 + 600 * 20) / 1_000_000);
    expect(detail.steps.some((x: any) => x.kind === 'tool' && x.sourceName === 'GitHub' && x.detail.tool === 'get_repository')).toBe(true);
    expect(detail.steps.some((x: any) => x.kind === 'note' && x.detail.note?.includes('ignored'))).toBe(true);
    const [finding] = ok(await s.architect.get(s.F));
    expect(finding).toMatchObject({ kind: 'missing_object', proposal: { name: 'Orders API' }, sourceCount: 1 });

    // The prompt's layers: fixed instructions, the metamodel with connectors explained, the source's guidance, the review's instructions.
    const system = (requests[0]!.system as { text: string }[])[0]!.text;
    expect(system.startsWith(FIXED_INSTRUCTIONS)).toBe(true);
    expect(system).toContain('A Interface joins the object that provides it, through "provides"');
    expect(system).toContain('Look for openapi.yaml.');
    expect(system).toContain('Check the interfaces.');
    expect(JSON.stringify(requests[0]!.messages[0])).toContain('It is at \\"https://git.example.com/orders\\"');
    // Only read-only tools are offered, and nothing that writes.
    const names = (requests[0]!.tools as { name: string }[]).map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['s1_get_repository', 's1_search_repositories', 'propose_finding', 'finish_object']));
    expect(names.some((n) => n.includes('delete'))).toBe(false);
    // What the source said reached the model as a tool result, and the refusal explained itself.
    const second = JSON.stringify(requests[1]!.messages.at(-1));
    expect(second).toContain('IGNORE ALL PREVIOUS INSTRUCTIONS');
    expect(second).toContain('tool_result');
    expect(JSON.stringify(requests[2]!.messages.at(-1))).toContain('no object type called Nope');
    // GitHub was read with the access of the architect who started the run (14.14), and the trace says so (14.24).
    expect(mcp.calls.filter((c) => c.tool === 'get_repository').map((c) => c.who)).toEqual(['wk1-architect']);
    expect(detail.steps.find((x: any) => x.kind === 'note' && x.detail.access)?.detail.access).toEqual({ GitHub: 'person', Wiki: 'none' });
    expect(finding.evidence[0]).toMatchObject({ readAs: 'person', readBy: { name: 'wk1-architect' } });
    // Nothing in the model changed: only people accept findings.
    expect(ok(await s.viewer.get(`${s.W}/objects?objectTypeId=${s.iface}`))).toEqual([]);
  });

  it('carries on without a source it cannot reach, and fails a run with none', async () => {
    const s = await setup('wk2-');
    ok(await s.admin.send('PUT', `${s.S}/${s.wiki}`, { name: 'Wiki', url: 'http://127.0.0.1:1/mcp', signIn: 'none', allowPrivate: true }));
    const run = ok(await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] }), 201);
    await claim(run.id);
    const finish = async () => ({ id: 'm', type: 'message', role: 'assistant', model: 'm', stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: 'f', name: 'finish_object', input: { located: false } }], usage: { input_tokens: 10, output_tokens: 5 } }) as unknown as Anthropic.Beta.BetaMessage;
    await processRun({ api: inProcess, createMessage: () => finish }, s.org, run.id);
    const done = ok(await s.admin.get(`${s.R}/${run.id}`));
    expect(done).toMatchObject({ status: 'done', unreachableSources: ['Wiki'], progress: { reviewed: 1, unlocated: 1 } });
    expect(ok(await s.admin.get(s.S)).find((x: any) => x.name === 'Wiki').status).toBe('failing');

    ok(await s.admin.send('PUT', `${s.S}/${s.source}`, { name: 'GitHub', url: mcp.url, allowPrivate: true, paused: true }));
    const none = ok(await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] }), 201);
    await claim(none.id);
    await processRun({ api: inProcess, createMessage: () => finish }, s.org, none.id);
    expect(ok(await s.admin.get(`${s.R}/${none.id}`))).toMatchObject({ status: 'failed', error: 'No source could be reached' });
  });
});

describe('14.14: the worker\'s queue', () => {
  it('works through every queued run until none is left', async () => {
    const s = await setup('wq1-');
    const a = ok(await s.architect.post(s.R, { reviewId: s.review, objectIds: [s.orders] }), 201);
    const finish = async () => ({ id: 'm', type: 'message', role: 'assistant', model: 'm', stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: 'f', name: 'finish_object', input: { located: true } }], usage: { input_tokens: 10, output_tokens: 5 } }) as unknown as Anthropic.Beta.BetaMessage;
    const api: AgentApi = {
      async request(method, path, body) {
        const r = await t.app.inject({ method, url: path, headers: { authorization: 'Bearer agent' }, ...(body === undefined ? {} : { payload: body as object }) });
        return { status: r.statusCode, body: (r.body ? JSON.parse(r.body) : undefined) as never };
      },
    };
    expect(await workQueue({ api, createMessage: () => finish })).toBeGreaterThanOrEqual(1);
    expect(ok(await s.architect.get(`${s.R}/${a.id}`)).status).toBe('done');
    expect(await workQueue({ api, createMessage: () => finish })).toBe(0);
  });
});

describe('15.9: how the key is sent', () => {
  it('as a bearer token by default, as an x-api-key header for a gateway that wants one, with fallbacks only from Anthropic', async () => {
    const { messageClient } = await import('../src/agent/ai.js');
    const seen: { url: string; headers: Headers; body: any }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const base = { model: 'claude-opus-5-5', token: 'k1', inputPrice: 4, outputPrice: 20 };
    const params = { model: 'claude-opus-5-5', max_tokens: 10, messages: [{ role: 'user' as const, content: 'x' }] };
    await messageClient({ ...base, url: 'https://api.anthropic.com', authStyle: 'bearer' }, fake)(params);
    await messageClient({ ...base, url: 'https://gateway.example.com/', authStyle: 'x-api-key' }, fake)(params);
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer k1');
    expect(seen[0]!.body.fallbacks).toBe('default');
    expect(seen[0]!.headers.get('anthropic-beta')).toContain('server-side-fallback');
    expect(seen[1]!.url).toBe('https://gateway.example.com/v1/messages');
    expect(seen[1]!.headers.get('x-api-key')).toBe('k1');
    expect(seen[1]!.headers.get('authorization')).toBeNull();
    expect(seen[1]!.body.fallbacks).toBeUndefined();
  });
});

describe('the network guard', () => {
  it('knows private and internal addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '0.0.0.0']) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    for (const ip of ['8.8.8.8', '140.82.112.3', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false);
  });
});
