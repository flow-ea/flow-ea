#!/usr/bin/env node
// Used by rehearse.sh. Puts known data in a stack, and later checks that it is exactly as it was.
import { readFile, writeFile } from 'node:fs/promises';

const [, , mode, stateFile] = process.argv;
const API = process.env.API_URL;
const KC = process.env.KEYCLOAK_URL;

async function login(username) {
  const res = await fetch(`${KC}/realms/flow-ea/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'password', client_id: 'flow-ea-web', username, password: `${username}-dev`, scope: 'openid' }),
  });
  if (!res.ok) throw new Error(`Login failed for ${username}: ${res.status}`);
  return (await res.json()).access_token;
}
const token = await login('admin');
async function call(method, url, body) {
  const res = await fetch(`${API}/api${url}`, {
    method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

if (mode === 'seed') {
  const org = (await call('POST', '/orgs', { name: 'Rehearsal org' })).id;
  const O = `/orgs/${org}`;
  const ws = (await call('POST', `${O}/workspaces`, { name: 'Main' })).id;
  const W = `${O}/workspaces/${ws}`;
  const app = (await call('POST', `${O}/metamodel/object-types`, { name: 'Application', pluralName: 'Applications' })).id;
  const tech = (await call('POST', `${O}/metamodel/object-types`, { name: 'Technology', pluralName: 'Technologies' })).id;
  const rel = (await call('POST', `${O}/metamodel/relationship-types`, { name: 'runs on', inverseName: 'hosts', sourceTypeId: app, targetTypeId: tech })).id;
  const dt = (await call('POST', `${O}/metamodel/diagram-types`, { name: 'Landscape', objectTypeIds: [app, tech] })).id;
  const ids = [];
  for (let i = 0; i < 25; i++) ids.push((await call('POST', `${W}/objects`, { objectTypeId: app, name: `App ${i}` })).id);
  const t = (await call('POST', `${W}/objects`, { objectTypeId: tech, name: 'Linux' })).id;
  for (const id of ids) await call('POST', `${W}/relationships`, { relationshipTypeId: rel, sourceId: id, targetId: t });
  const d = (await call('POST', `${W}/diagrams`, { name: 'Estate', diagramTypeId: dt })).id;
  await call('POST', `${W}/diagrams/${d}/ops`, { ops: ids.slice(0, 5).map((objectId, i) => ({ op: 'place_object', objectId, x: i * 300, y: 40 })) });
  await writeFile(stateFile, JSON.stringify({ O, W, d, app, tech }));
  console.log('Seeded 26 objects, 25 relationships and a diagram');
} else {
  const { O, W, d, app } = JSON.parse(await readFile(stateFile, 'utf8'));
  const objects = [];
  for (let offset = 0; ; offset += 100) {
    const page = await call('GET', `${W}/objects?limit=100&offset=${offset}`);
    objects.push(...page);
    if (page.length < 100) break;
  }
  const rels = await call('GET', `${W}/relationships?limit=500`);
  const diagram = await call('GET', `${W}/diagrams/${d}`);
  const names = objects.map((o) => o.name);
  const expect = (label, actual, wanted) => {
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) throw new Error(`${label}: expected ${JSON.stringify(wanted)}, got ${JSON.stringify(actual)}`);
    console.log(`  ok: ${label}`);
  };
  if (mode === 'add-after-backup') {
    await call('POST', `${W}/objects`, { objectTypeId: app, name: 'Added after the backup' });
    console.log('Added an object after the backup');
  } else if (mode === 'verify-old') {
    expect('all objects are there', objects.length, 26);
    expect('all relationships are there', rels.length, 25);
    expect('the diagram layout is there', diagram.elements.length, 5);
    expect('the diagram relationships are there', diagram.relationships.length, 0);
    expect('the object added after the backup is gone', names.includes('Added after the backup'), false);
  } else if (mode === 'verify-upgraded') {
    expect('all objects are there', objects.filter((o) => o.name !== 'Added after the backup').length, 26);
    expect('all relationships are there', rels.length, 25);
    expect('the diagram layout is there', diagram.elements.length, 5);
    expect('old objects have the new fields', objects[0].links, []);
    const overview = await call('GET', `${W}/overview`);
    expect('a phase 3 route works on old data', overview.counts.relationships, 25);
    const found = await call('GET', `${W}/search?q=Linux`);
    expect('old objects are searchable', found.objects.map((o) => o.name), ['Linux']);
    const m = await call('GET', `${O}/metamodel`);
    expect('old relationship types allow containment', m.relationshipTypes.every((r) => r.containment), true);
    expect('new work can be saved', !!(await call('POST', `${W}/domains`, { name: `Domain ${Date.now()}` })).id, true);
  } else {
    throw new Error(`Unknown mode ${mode}`);
  }
}
