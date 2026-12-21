import { randomUUID } from 'node:crypto';
// Fills a trial instance with the Acme organisation from trial/acme.json, through the API as people
// would, so every rule, the history and the events apply. Run by `npm run trial` once the API is up.
// It refuses an API that is not on the in-memory database, so it can never write into a real stack.
import { readFileSync } from 'node:fs';

const API = process.env.API_URL ?? 'http://localhost:3000';
const KC = process.env.KEYCLOAK_URL ?? 'http://localhost:8180';
const WAIT_MS = 180_000;

const root = new URL('..', import.meta.url);
const data = JSON.parse(readFileSync(new URL('trial/acme.json', root), 'utf8'));
const model = JSON.parse(readFileSync(new URL(`packages/shared/fixtures/${data.metamodel}.json`, root), 'utf8'));
// What Acme adds to the ready-made metamodel, in the same file format.
for (const [list, items] of Object.entries(data.metamodelAdditions ?? {})) model[list] = [...(model[list] ?? []), ...items];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, probe) {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const result = await probe().catch(() => null);
    if (result) return result;
    if (Date.now() > until) throw new Error(`Gave up waiting for ${what}`);
    await pause(1000);
  }
}

async function tokenFor(username) {
  const res = await fetch(`${KC}/realms/flow-ea/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'flow-ea-web', username, password: `${username}-dev`, scope: 'openid' }),
  });
  if (!res.ok) throw new Error(`Keycloak refused ${username}: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function call(token, method, path, body) {
  const res = await fetch(`${API}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const health = await waitFor('the API', async () => {
  const res = await fetch(`${API}/api/health`);
  return res.ok ? res.json() : null;
});
if (!health.embedded) {
  throw new Error(`The API at ${API} is not running on the in-memory database, so the trial data was not added. Stop the full stack (docker compose stop) and start the trial again`);
}
await waitFor('Keycloak', async () => (await fetch(`${KC}/realms/flow-ea/.well-known/openid-configuration`)).ok);

// Everyone signs in once, which is what lets an Administrator add them.
const tokens = {};
const userIds = {};
for (const username of ['admin', ...data.members.map((m) => m.username)]) {
  tokens[username] = await tokenFor(username);
  userIds[username] = (await call(tokens[username], 'GET', '/me')).user.id;
}
const admin = tokens.admin;

const me = await call(admin, 'GET', '/me');
if (me.organisations.some((o) => o.name === data.organisation)) {
  console.log(`${data.organisation} already exists, so nothing was added`);
  process.exit(0);
}

const org = (await call(admin, 'POST', '/orgs', { name: data.organisation })).id;
const O = `/orgs/${org}`;
for (const m of data.members) {
  await call(admin, 'POST', `${O}/members`, { email: `${m.username}@example.com`, roles: m.roles });
}

await call(admin, 'POST', `${O}/metamodel/import`, { format: 'json', content: JSON.stringify(model) });
const mm = await call(admin, 'GET', `${O}/metamodel`);
const byName = (list, name, what) => {
  const found = list.find((x) => x.name === name);
  if (!found) throw new Error(`${data.metamodel} has no ${what} named ${name}`);
  return found;
};
/** Attribute values keyed by name in the data file, by key for the API. "@username" is that person. */
const attributesOf = (defs, values = {}) => Object.fromEntries(Object.entries(values).map(([name, v]) => [
  byName(defs, name, 'attribute').key,
  typeof v === 'string' && v.startsWith('@') ? userIds[v.slice(1)] : v,
]));

const live = (await call(admin, 'POST', `${O}/workspaces`, { name: data.liveWorkspace })).id;
const W = `${O}/workspaces/${live}`;

const objects = {};
for (const o of data.objects) {
  const type = byName(mm.objectTypes, o.type, 'object type');
  const created = await call(admin, 'POST', `${W}/objects`, {
    objectTypeId: type.id,
    name: o.name,
    statusId: o.status ? byName(type.statuses, o.status, 'status').id : null,
    attributes: attributesOf(type.attributes, o.attributes),
  });
  objects[o.name] = created.id;
}
const objectId = (name) => objects[name] ?? (() => { throw new Error(`No object named ${name} in trial/acme.json`); })();

for (const r of data.relationships) {
  const sourceType = data.objects.find((o) => o.name === r.source)?.type;
  const type = mm.relationshipTypes.find((t) => t.name === r.type && t.sourceTypeId === byName(mm.objectTypes, sourceType, 'object type').id);
  if (!type) throw new Error(`${data.metamodel} has no relationship ${r.type} from ${sourceType}`);
  await call(admin, 'POST', `${W}/relationships`, {
    relationshipTypeId: type.id, sourceId: objectId(r.source), targetId: objectId(r.target), attributes: attributesOf(type.attributes, r.attributes),
  });
}

/**
 * A matrix's axes by type name, with its rows as a tree from the parent's end of a relationship, the
 * relationships it shows, and the attribute of the one relationship its cells show (3.44).
 */
const matrixOf = ({ rows, columns, rowHierarchy, expanded = [], relationships = [], cells }) => {
  const rowTypeId = byName(mm.objectTypes, rows, 'object type').id;
  const shown = relationships.map((name) => {
    const type = mm.relationshipTypes.find((t) => t.name === name && t.sourceTypeId === rowTypeId);
    if (!type) throw new Error(`${data.metamodel} has no relationship ${name} from ${rows}`);
    return type;
  });
  const tree = rowHierarchy && mm.relationshipTypes.find((t) => t.name === rowHierarchy && t.sourceTypeId === rowTypeId);
  if (rowHierarchy && !tree) throw new Error(`${data.metamodel} has no relationship ${rowHierarchy} from ${rows}`);
  return {
    rowTypeId, columnTypeId: byName(mm.objectTypes, columns, 'object type').id,
    rowTree: tree ? { relationshipTypeId: tree.id, parentIsSource: true, toggled: expanded.map(objectId) } : null,
    relationshipTypeIds: shown.map((t) => t.id),
    cellAttributeId: cells ? byName(shown[0]?.attributes ?? [], cells, 'attribute').id : null,
  };
};

for (const d of data.diagrams) {
  const diagram = await call(admin, 'POST', `${W}/diagrams`, {
    name: d.name, description: d.description ?? '', diagramTypeId: byName(mm.diagramTypes, d.type, 'diagram type').id,
    ...(d.matrix ? { matrix: matrixOf(d.matrix) } : {}),
  });
  // A matrix is drawn from the model, so only a canvas has cards to place.
  if (!d.rows) continue;
  // Rows of cards, each centred under the widest. Placing a card draws its relationships to those already placed.
  const widest = Math.max(...d.rows.map((row) => row.length));
  const ops = d.rows.flatMap((row, y) => row.map((name, x) => ({
    op: 'place_object', objectId: objectId(name), x: 40 + (x + (widest - row.length) / 2) * 280, y: 40 + y * 200,
  })));
  // Callouts (3.43) name their card's object, and either one of its attributes or a note.
  for (const c of d.callouts ?? []) {
    const type = byName(mm.objectTypes, data.objects.find((o) => o.name === c.object).type, 'object type');
    ops.push({
      op: 'set_callout', id: randomUUID(),
      callout: { objectId: objectId(c.object), ...(c.attribute ? { attribute: byName(type.attributes, c.attribute, 'attribute').key } : { text: c.note }), dx: c.dx, dy: c.dy },
    });
  }
  await call(admin, 'POST', `${W}/diagrams/${diagram.id}/ops`, { ops });
}

// Marking Live with a new editing workspace copies Live into it.
await call(admin, 'PUT', `${O}/live`, { liveWorkspaceId: live, editing: { name: data.editingWorkspace } });

console.log(`Added ${data.organisation}: ${data.objects.length} objects, ${data.relationships.length} relationships and ${data.diagrams.length} diagrams in ${data.liveWorkspace}, edited in ${data.editingWorkspace}`);
