import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import {
  canContain, endFits, familyOf, LEANIX_DESCRIPTION_ATTRIBUTE, LEANIX_LINK_ATTRIBUTE, normaliseLeanixUrl, rootOf,
  type LeanixPreview, type Metamodel, type ObjectType, type RelationshipType,
} from '@flow-ea/shared';
import { conflict, invalid } from '../errors.js';

export type Fetch = typeof fetch;
export interface LeanixAccess { url: string; workspace: string; token: string }

export interface LeanixFactSheet { id: string; type: string; category: string | null; name: string; description: string | null; lifecycle: string | null; url: string }
export interface LeanixRelation { from: string; field: string; to: string; toType: string }
export interface LeanixSnapshot { system: 'leanix'; url: string; workspace: string; readAt: string; factSheets: LeanixFactSheet[]; relations: LeanixRelation[]; skippedTypes: string[] }

/** LeanIX's type keys, including older names for the same thing, and the metamodel type each becomes. */
const TYPE_NAMES: Record<string, string> = {
  Application: 'Application', BusinessCapability: 'Business Capability', BusinessContext: 'Business Context', Process: 'Business Context',
  DataObject: 'Data Object', Initiative: 'Initiative', Project: 'Initiative', Interface: 'Interface', ITComponent: 'IT Component',
  Microservice: 'Microservice', Objective: 'Objective', Organization: 'Organization', UserGroup: 'Organization', Platform: 'Platform',
  Provider: 'Provider', TechCategory: 'Tech Category', TechnicalStack: 'Tech Category', TechnologyStack: 'Tech Category',
};
const PARENT_FIELD = 'relToParent';
/** The other side of relToParent, or links between any two fact sheets, which the metamodel leaves out. */
const LEFT_OUT = new Set(['relToChild', 'relToRequires', 'relToRequiredBy', 'relToSuccessor', 'relToPredecessor']);
const PAGE = 500;
const MAX_FACT_SHEETS = 500_000;
const TIMEOUT_MS = 60_000;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The token goes wherever this address points, so only LeanIX's own hosts are allowed.
 * LEANIX_ALLOWED_ORIGINS adds exact origins, for the fake LeanIX in the test stack.
 */
export function allowedLeanixUrl(value: string): string {
  const refused = invalid('Enter the address of your LeanIX instance', [{ field: 'url', message: 'Enter an address such as https://acme.leanix.net' }]);
  const origin = normaliseLeanixUrl(value);
  if (!origin) throw refused;
  if ((process.env.LEANIX_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).includes(origin)) return origin;
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.port !== '' || !u.hostname.endsWith('.leanix.net')) {
    throw invalid('Only https addresses on leanix.net are allowed', [{ field: 'url', message: 'Enter an address such as https://acme.leanix.net' }]);
  }
  return origin;
}

class LeanixClient {
  private bearer: string | null = null;
  constructor(private readonly access: LeanixAccess, private readonly fetchFn: Fetch) {}

  private async send(path: string, init: RequestInit): Promise<Response> {
    const url = allowedLeanixUrl(this.access.url);
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        // Following a redirect could hand the token to another host.
        res = await this.fetchFn(`${url}${path}`, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch {
        throw conflict(`Could not reach LeanIX at ${url}. Check the URL in Settings`);
      }
      if (res.status !== 429 || attempt >= 4) return res;
      const asked = Number(res.headers.get('retry-after'));
      await wait(Math.min(asked > 0 ? asked * 1000 : 2 ** attempt * 1000, 30_000));
    }
  }

  async signIn() {
    const basic = Buffer.from(`apitoken:${this.access.token}`).toString('base64');
    const res = await this.send('/services/mtm/v1/oauth2/token', {
      method: 'POST', headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials',
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) throw conflict('LeanIX refused the API token. Check the token, and that the URL is the one for its region');
    if (!res.ok) throw conflict(`LeanIX could not sign in: it answered ${res.status}`);
    const body = await res.json().catch(() => null) as { access_token?: unknown } | null;
    if (typeof body?.access_token !== 'string') throw conflict('LeanIX did not return an access token. Check the URL in Settings');
    this.bearer = body.access_token;
    // A token only reaches its own workspace, so a different name here would build wrong links.
    const tokenWorkspace = workspaceInToken(body.access_token);
    if (tokenWorkspace && tokenWorkspace.toLowerCase() !== this.access.workspace.toLowerCase()) {
      throw conflict(`This API token belongs to the LeanIX workspace "${tokenWorkspace}", not "${this.access.workspace}"`);
    }
  }

  async graphql<T>(query: string): Promise<T> {
    if (!this.bearer) await this.signIn();
    const post = () => this.send('/services/pathfinder/v1/graphql', {
      method: 'POST', headers: { authorization: `Bearer ${this.bearer}`, 'content-type': 'application/json' }, body: JSON.stringify({ query }),
    });
    let res = await post();
    // Access tokens last about an hour, which a very large read could outlast.
    if (res.status === 401) { await this.signIn(); res = await post(); }
    if (!res.ok) throw conflict(`LeanIX answered ${res.status} when asked for its data`);
    const body = await res.json().catch(() => null) as { data?: T; errors?: { message?: string }[] } | null;
    // A failed query comes back as 200 with a list of errors.
    if (body?.errors?.length) throw conflict(`LeanIX refused the query: ${String(body.errors[0]?.message ?? 'no reason given').slice(0, 300)}`);
    if (!body?.data) throw conflict('LeanIX returned something other than data. Check the URL in Settings');
    return body.data;
  }
}

function workspaceInToken(token: string): string | null {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    const name = claims?.principal?.permission?.workspaceName;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

export async function testLeanixConnection(access: LeanixAccess, fetchFn: Fetch = fetch) {
  const data = await new LeanixClient(access, fetchFn).graphql<{ allFactSheets: { totalCount: number } }>('{ allFactSheets(first: 1) { totalCount } }');
  return { factSheets: data.allFactSheets.totalCount };
}

/**
 * Reads the fact sheets and relations of every type the metamodel could hold. Relation names vary
 * between LeanIX workspaces, and one unknown field fails a whole query, so the workspace's own
 * schema decides which fields to ask for.
 */
export async function readLeanix(access: LeanixAccess, fetchFn: Fetch = fetch): Promise<LeanixSnapshot> {
  const client = new LeanixClient(access, fetchFn);
  // All fact sheet types implement BaseFactSheet, and FactSheet is the older name. They are separate
  // requests because LeanIX refuses a query that looks up more than one type.
  const possibleTypes = async (name: string) => (await client.graphql<{ __type: { possibleTypes: { name: string; fields: { name: string }[] | null }[] | null } | null }>(
    `{ __type(name: "${name}") { possibleTypes { name fields { name } } } }`,
  )).__type?.possibleTypes ?? [];
  let types = await possibleTypes('BaseFactSheet');
  if (types.length === 0) types = await possibleTypes('FactSheet');
  if (types.length === 0) throw conflict('LeanIX\'s schema lists no types under BaseFactSheet or FactSheet, so nothing could be read. This may be a limit on what the API token can see');

  const snapshot: LeanixSnapshot = { system: 'leanix', url: access.url, workspace: access.workspace, readAt: new Date().toISOString(), factSheets: [], relations: [], skippedTypes: [] };
  for (const type of types) {
    if (!TYPE_NAMES[type.name]) { snapshot.skippedTypes.push(type.name); continue; }
    if (!/^[A-Za-z0-9_]+$/.test(type.name)) continue;
    const has = new Set((type.fields ?? []).map((f) => f.name));
    const relationFields = [...has].filter((f) => /^rel[A-Z][A-Za-z0-9_]*$/.test(f) && !LEFT_OUT.has(f));
    const selection = [
      'id type name',
      ...['description', 'status', 'category'].filter((f) => has.has(f)),
      ...(has.has('lifecycle') ? ['lifecycle { asString }'] : []),
      ...relationFields.map((f) => `${f} { edges { node { factSheet { id type } } } }`),
    ].join(' ');
    for (let after: string | null = null; ;) {
      const cursor: string = after ? `, after: ${JSON.stringify(after)}` : '';
      const page: { allFactSheets: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: Record<string, any> }[] } } = await client.graphql( // eslint-disable-line @typescript-eslint/no-explicit-any
        `{ allFactSheets(first: ${PAGE}${cursor}, filter: { facetFilters: [{ facetKey: "FactSheetTypes", keys: [${JSON.stringify(type.name)}] }] }) { pageInfo { hasNextPage endCursor } edges { node { ... on ${type.name} { ${selection} } } } } }`,
      );
      for (const { node } of page.allFactSheets.edges) {
        // Fact sheets archived in LeanIX are not part of its live model.
        if (node.status && node.status !== 'ACTIVE') continue;
        snapshot.factSheets.push({
          id: node.id, type: type.name, category: node.category ?? null, name: node.name ?? '', description: node.description ?? null,
          lifecycle: node.lifecycle?.asString ?? null,
          url: `${access.url}/${encodeURIComponent(access.workspace)}/factsheet/${type.name}/${node.id}`,
        });
        for (const field of relationFields) {
          for (const edge of node[field]?.edges ?? []) {
            const other = edge?.node?.factSheet;
            if (other?.id) snapshot.relations.push({ from: node.id, field, to: other.id, toType: other.type ?? '' });
          }
        }
      }
      if (snapshot.factSheets.length > MAX_FACT_SHEETS) throw conflict(`This workspace has more than ${MAX_FACT_SHEETS.toLocaleString()} fact sheets, which is more than one import can hold`);
      if (!page.allFactSheets.pageInfo.hasNextPage) break;
      after = page.allFactSheets.pageInfo.endCursor;
    }
  }
  return snapshot;
}

// ---- From what LeanIX holds to what the metamodel allows

export interface MappedObject { id: string; type: ObjectType; name: string; description: string | null; status: string | null; url: string }
export interface MappedRelationship { key: string; type: RelationshipType; sourceId: string; targetId: string }
export interface MappedHierarchy { key: string; childId: string; parentId: string }
export interface MappedSnapshot { objects: MappedObject[]; relationships: MappedRelationship[]; hierarchy: MappedHierarchy[]; unmapped: { label: string; count: number }[] }

const relationshipKey = (typeId: string, sourceId: string, targetId: string) => createHash('sha256').update(`${typeId}|${sourceId}|${targetId}`).digest('hex').slice(0, 24);
const hierarchyKey = (childId: string) => `parent:${childId}`;
export const HIERARCHY_GROUP = 'hierarchy';

/** The same reading gives the same result, so what the preview offers is what the import runs. */
export function mapSnapshot(m: Metamodel, snapshot: LeanixSnapshot): MappedSnapshot {
  const nodes = m.objectTypes;
  const named = (name: string) => m.objectTypes.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const unmapped = new Map<string, number>();
  const note = (label: string) => unmapped.set(label, (unmapped.get(label) ?? 0) + 1);

  const typeOf = (f: LeanixFactSheet): ObjectType | undefined => {
    const root = TYPE_NAMES[f.type] ? named(TYPE_NAMES[f.type]!) : undefined;
    if (!root || !f.category) return root;
    // LeanIX's category names a subtype: businessUnit becomes Business Unit. One we do not have stays at the type itself.
    const family = new Set(familyOf(nodes, rootOf(nodes, root.id)));
    return m.objectTypes.find((t) => family.has(t.id) && norm(t.name) === norm(f.category!)) ?? root;
  };

  const objects = new Map<string, MappedObject>();
  for (const f of snapshot.factSheets) {
    const type = typeOf(f);
    if (!type) { note(`${f.type} fact sheets: the metamodel has no matching type`); continue; }
    const status = f.lifecycle ? type.statuses.find((s) => norm(s.name) === norm(f.lifecycle!))?.name ?? null : null;
    objects.set(f.id, { id: f.id, type, name: f.name, description: f.description, status, url: f.url });
  }

  const choices = new Map<string, RelationshipType | null>();
  /** The relation names LeanIX types, so those decide first. Subtypes only help if the types themselves have nothing. */
  const choose = (field: string, a: ObjectType, b: ObjectType) => {
    const cacheKey = `${field}|${a.id}|${b.id}`;
    if (choices.has(cacheKey)) return choices.get(cacheKey)!;
    // A type that nests a type in itself fits any two of its objects, and relToParent is what reaches it, not this.
    const forNesting = new Set(m.relationshipTypes.filter((t) => t.containment && t.sourceTypeId === t.targetTypeId).map((t) => t.id));
    const fits = (x: string, y: string) => m.relationshipTypes.filter((t) => !forNesting.has(t.id)).filter((t) => (endFits(nodes, x, t.sourceTypeId, t.id) && endFits(nodes, y, t.targetTypeId, t.id)) || (endFits(nodes, y, t.sourceTypeId, t.id) && endFits(nodes, x, t.targetTypeId, t.id)));
    let found = fits(rootOf(nodes, a.id), rootOf(nodes, b.id));
    if (found.length === 0) found = fits(a.id, b.id);
    if (found.length > 1) {
      const hint = /provider/i.test(field) ? 'provides' : /consumer/i.test(field) ? 'consumes' : null;
      found = found.filter((t) => t.name.toLowerCase() === hint);
    }
    const choice = found.length === 1 ? found[0]! : null;
    choices.set(cacheKey, choice);
    return choice;
  };

  const relationships = new Map<string, MappedRelationship>();
  const hierarchy = new Map<string, MappedHierarchy>();
  for (const r of snapshot.relations) {
    const from = objects.get(r.from);
    const to = objects.get(r.to);
    if (!from || !to) { if (from) note(`Links to ${r.toType || 'other'} fact sheets: that type is not being read`); continue; }
    if (r.field === PARENT_FIELD) {
      if (canContain(m, to.type.id, from.type.id)) hierarchy.set(hierarchyKey(from.id), { key: hierarchyKey(from.id), childId: from.id, parentId: to.id });
      else note(`${from.type.name} inside ${to.type.name}: the metamodel does not allow it`);
      continue;
    }
    const type = choose(r.field, from.type, to.type);
    if (!type) { note(`${r.field} between ${from.type.name} and ${to.type.name}: no single relationship type fits`); continue; }
    const forward = endFits(nodes, from.type.id, type.sourceTypeId, type.id) && endFits(nodes, to.type.id, type.targetTypeId, type.id);
    const [sourceId, targetId] = forward ? [from.id, to.id] : [to.id, from.id];
    const key = relationshipKey(type.id, sourceId, targetId);
    // LeanIX lists most relations from both ends.
    relationships.set(key, { key, type, sourceId, targetId });
  }
  return {
    objects: [...objects.values()], relationships: [...relationships.values()], hierarchy: [...hierarchy.values()],
    unmapped: [...unmapped].map(([label, count]) => ({ label, count })).sort((x, y) => x.label.localeCompare(y.label)),
  };
}

export function leanixPreview(m: Metamodel, snapshot: LeanixSnapshot): LeanixPreview {
  const mapped = mapSnapshot(m, snapshot);
  const nameOf = new Map(mapped.objects.map((o) => [o.id, o.name]));
  const typeName = (id: string) => [...m.objectTypes, m.root].find((t) => t.id === id)?.name ?? '';
  const groups = new Map<string, LeanixPreview['objectGroups'][number]>();
  const group = (id: string, label: string) => { let g = groups.get(id); if (!g) { g = { id, label, items: [] }; groups.set(id, g); } return g; };
  for (const o of mapped.objects) group(o.type.id, o.type.name).items.push({ id: o.id, label: o.name });
  const objectGroups = [...groups.values()];
  groups.clear();
  for (const r of mapped.relationships) {
    group(r.type.id, `${typeName(r.type.sourceTypeId)} ${r.type.name} ${typeName(r.type.targetTypeId)}`).items.push({ id: r.key, label: `${nameOf.get(r.sourceId)} ${r.type.name} ${nameOf.get(r.targetId)}`, ends: [r.sourceId, r.targetId] });
  }
  for (const h of mapped.hierarchy) group(HIERARCHY_GROUP, 'Inside a parent').items.push({ id: h.key, label: `${nameOf.get(h.childId)} inside ${nameOf.get(h.parentId)}`, ends: [h.childId, h.parentId] });
  const sorted = (list: LeanixPreview['objectGroups']) => list
    .map((g) => ({ ...g, items: g.items.sort((a, b) => a.label.localeCompare(b.label)) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return {
    url: snapshot.url, workspace: snapshot.workspace, readAt: snapshot.readAt,
    objectGroups: sorted(objectGroups), relationshipGroups: sorted([...groups.values()]), unmapped: mapped.unmapped,
  };
}

export const leanixAttributes = (o: MappedObject) => ({
  [LEANIX_DESCRIPTION_ATTRIBUTE.key]: o.description?.trim() ? o.description : null,
  [LEANIX_LINK_ATTRIBUTE.key]: o.url,
});
