#!/usr/bin/env node
// Runs the phase 1 exit scenario against the running Docker stack, with real Keycloak tokens.
// It creates a new organisation on every run. Usage: docker compose up -d && node scripts/smoke.mjs
import { Kafka, logLevel } from 'kafkajs';
import { readFileSync } from 'node:fs';

const WEB = process.env.WEB_URL ?? 'http://localhost:8080';
const KC = process.env.KEYCLOAK_URL ?? 'http://localhost:8180';

async function login(username) {
  const res = await fetch(`${KC}/realms/flow-ea/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'password', client_id: 'flow-ea-web', username, password: `${username}-dev`, scope: 'openid' }),
  });
  if (!res.ok) throw new Error(`Login failed for ${username}: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function call(token, method, url, body) {
  const res = await fetch(`${WEB}/api${url}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}

let failures = 0;
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failures++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${label}${pass ? '' : ` (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
}

const [admin, architect, viewer, outsider] = await Promise.all(['admin', 'architect', 'viewer', 'outsider'].map(login));

check('no token is refused', (await call(null, 'GET', '/me')).status, 401);
check('a forged token is refused', (await call('abc.def.ghi', 'GET', '/me')).status, 401);
const parts = admin.split('.');
const claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
const tampered = [parts[0], Buffer.from(JSON.stringify({ ...claims, sub: 'someone-else' })).toString('base64url'), parts[2]].join('.');
check('a tampered token is refused', (await call(tampered, 'GET', '/me')).status, 401);

// Refused by the web container's own nginx page, so these hold even where Keycloak is not served under /auth, as on this stack.
const refusedByWeb = async (path) => {
  const res = await fetch(`${WEB}${path}`);
  return res.status === 404 && /<center>nginx/.test(await res.text());
};
for (const path of [
  '/auth/', '/auth/admin/', '/auth/admin;x/master/console/', '/auth/admin;x=1/realms', '/auth/realms/master/.well-known/openid-configuration',
  '/auth/realms/master;x/.well-known/openid-configuration', '/auth/realms;x/master/.well-known/openid-configuration',
  '/auth/realms/flow-ea;x/.well-known/openid-configuration', '/auth/realms/flow-ea%3Bx/.well-known/openid-configuration',
]) check(`${path} stops at the web container`, await refusedByWeb(path), true);
check('the flow-ea realm is passed on to Keycloak', await refusedByWeb('/auth/realms/flow-ea/.well-known/openid-configuration'), false);

const me = await call(admin, 'GET', '/me');
check('a real token signs in', [me.status, me.body.user?.email], [200, 'admin@example.com']);
await call(architect, 'GET', '/me');
await call(viewer, 'GET', '/me');
await call(outsider, 'GET', '/me');

const org = (await call(admin, 'POST', '/orgs', { name: `Smoke ${Date.now()}` })).body.id;
const O = `/orgs/${org}`;
const M = `${O}/metamodel`;
check('add architect', (await call(admin, 'POST', `${O}/members`, { email: 'architect@example.com', roles: ['architect'] })).status, 201);
check('add viewer', (await call(admin, 'POST', `${O}/members`, { email: 'viewer@example.com', roles: ['viewer'] })).status, 201);
const ws = (await call(admin, 'POST', `${O}/workspaces`, { name: 'Main' })).body.id;
const W = `${O}/workspaces/${ws}`;

const basics = readFileSync(new URL('../packages/shared/fixtures/enterprise-basics.json', import.meta.url), 'utf8');
check('import a model', (await call(admin, 'POST', `${M}/import`, { format: 'json', content: basics })).status, 201);
const added = await call(admin, 'POST', `${M}/object-types`, { name: 'Database', pluralName: 'Databases' });
check('admin adds a type', added.status, 201);
check('architect cannot change the metamodel', (await call(architect, 'POST', `${M}/object-types`, { name: 'X', pluralName: 'Xs' })).status, 403);
check('outsider cannot see the organisation', (await call(outsider, 'GET', M)).status, 404);

const mm = (await call(architect, 'GET', M)).body;
const type = (n) => mm.objectTypes.find((t) => t.name === n).id;
const crm = await call(architect, 'POST', `${W}/objects`, { objectTypeId: type('Application'), name: 'CRM' });
check('architect creates an object', [crm.status, crm.body.attributes?.criticality], [201, 'Medium']);
const sell = await call(architect, 'POST', `${W}/objects`, { objectTypeId: type('Business Capability'), name: 'Sell' });
const dbo = await call(architect, 'POST', `${W}/objects`, { objectTypeId: added.body.id, name: 'Postgres' });
const badDoc = await call(architect, 'POST', `${W}/objects`, { objectTypeId: type('Application'), name: 'Bad', attributes: { documentation: 'not a url' } });
check('an invalid object is refused and names the field', [badDoc.status, badDoc.body.fields?.[0]?.field], [422, 'documentation']);
check('viewer cannot create', (await call(viewer, 'POST', `${W}/objects`, { objectTypeId: type('Application'), name: 'V' })).status, 403);

const options = (await call(architect, 'GET', `${W}/relationship-options?sourceId=${crm.body.id}&targetId=${sell.body.id}`)).body;
check('allowed relationship types are offered', options.map((o) => o.label).sort(), ['realises', 'supports']);
const relBody = { relationshipTypeId: options[0].relationshipTypeId, sourceId: options[0].sourceId, targetId: options[0].targetId };
check('a valid relationship is created', (await call(architect, 'POST', `${W}/relationships`, relBody)).status, 201);
const refused = await call(architect, 'POST', `${W}/relationships`, { ...relBody, targetId: dbo.body.id });
check('an invalid relationship is refused with a reason', [refused.status, /goes from Application to Business Capability/.test(refused.body.message)], [422, true]);

check('edit an object', (await call(admin, 'PATCH', `${W}/objects/${crm.body.id}`, { version: 1, name: 'CRM 2' })).status, 200);
const history = (await call(viewer, 'GET', `${W}/objects/${crm.body.id}/history`)).body;
check('history shows who changed what', history.map((h) => [h.action, h.actor.name]), [['updated', 'Ada Demo'], ['created', 'Archie Demo']]);

const yaml = await call(admin, 'GET', `${M}/export?format=yaml`);
check('export YAML', [yaml.status, yaml.body.includes('schemaVersion: 1')], [200, true]);

const count = async () => {
  const events = (await call(admin, 'GET', `${O}/events?limit=500`)).body;
  return { events, by: Object.fromEntries(['object_type', 'relationship_type', 'diagram_type', 'object', 'relationship'].map((k) => [k, events.filter((e) => e.type === `${k}.created`).length])) };
};
const { by } = await count();
check('one event per creation', by, { object_type: 4, relationship_type: 4, diagram_type: 2, object: 3, relationship: 1 });

let published = false;
for (let i = 0; i < 20 && !published; i++) {
  published = (await count()).events.every((e) => e.publishedAt);
  if (!published) await new Promise((r) => setTimeout(r, 500));
}
check('the worker publishes every event', published, true);

if (process.env.NO_BROKER) {
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed, with no broker to check');
  process.exit(failures ? 1 : 0);
}

const expectedIds = new Set((await count()).events.map((e) => e.id));
const kafka = new Kafka({ clientId: 'smoke', brokers: [process.env.KAFKA_BROKERS ?? 'localhost:19092'], logLevel: logLevel.NOTHING });
const consumer = kafka.consumer({ groupId: `smoke-${Date.now()}` });
const received = [];
await consumer.connect();
await consumer.subscribe({ topic: process.env.EVENTS_TOPIC ?? 'flow-ea.events', fromBeginning: true });
await consumer.run({
  eachMessage: async ({ message }) => {
    if (message.key?.toString() === org) received.push(JSON.parse(message.value.toString()));
  },
});
for (let i = 0; i < 60 && received.length < expectedIds.size; i++) await new Promise((r) => setTimeout(r, 500));
await consumer.disconnect();
check('RedPanda receives every event exactly once', [received.length, new Set(received.map((e) => e.id)).size], [expectedIds.size, expectedIds.size]);
check('RedPanda carries the same events', received.every((e) => expectedIds.has(e.id) && e.organisationId === org && e.item?.id), true);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
