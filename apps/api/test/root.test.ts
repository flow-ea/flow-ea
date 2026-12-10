/* eslint-disable @typescript-eslint/no-explicit-any */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withArchived, withTx } from '../src/db.js';
import { ok, seedOrg, startTestApp, type TestApp, importModel } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const root = ok(await s.admin.get(s.M)).root;
  const type = async (name: string, more: Record<string, unknown> = {}) =>
    ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...more }), 201).id as string;
  const app = await type('Application');
  const saas = await type('SaaS', { parentTypeId: app });
  const person = await type('Person');
  const object = async (objectTypeId: string, name: string, attributes: Record<string, unknown> = {}, W = s.W) =>
    ok(await s.architect.post(`${W}/objects`, { objectTypeId, name, attributes }), 201);
  const metamodel = async () => ok(await s.admin.get(s.M));
  const typeOf = async (id: string) => (await metamodel()).objectTypes.find((x: any) => x.id === id);
  const inherited = (id: string, itemId: string, value: boolean) => s.admin.send('PUT', `${s.M}/object-types/${id}/root-items/${itemId}`, { inherited: value });
  return { ...s, root, type, app, saas, person, object, metamodel, typeOf, inherited };
}

describe('the root type (1.23)', () => {
  it('exists in every organisation, apart from the types, and every type inherits its attributes and statuses', async () => {
    const s = await setup('rt1-');
    expect(s.root).toMatchObject({ name: 'Object', rootTypeId: null, attributes: [], statuses: [] });
    const m = await s.metamodel();
    expect(m.objectTypes.map((x: any) => x.id)).not.toContain(s.root.id);
    expect(m.objectTypes.every((x: any) => x.rootTypeId === s.root.id)).toBe(true);

    const description = ok(await s.admin.post(`${s.M}/object-types/${s.root.id}/attributes`, { name: 'Description', type: 'long_text' }), 201);
    const live = ok(await s.admin.post(`${s.M}/object-types/${s.root.id}/statuses`, { name: 'Live' }), 201);
    ok(await s.admin.post(`${s.M}/object-types/${s.person}/statuses`, { name: 'Employed' }), 201);
    const saas = await s.typeOf(s.saas);
    expect(saas.attributes).toEqual([expect.objectContaining({ id: description.id, inheritedFrom: s.root.id })]);
    expect(saas.statuses).toEqual([expect.objectContaining({ id: live.id, inheritedFrom: s.root.id })]);
    expect((await s.typeOf(s.person)).statuses.map((x: any) => x.name)).toEqual(['Employed']);

    const crm = await s.object(s.saas, 'CRM', { description: 'Sells things' });
    expect(crm).toMatchObject({ attributes: { description: 'Sells things' }, statusId: live.id });
    // A type's own attribute cannot take a name the root already uses.
    expect((await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'description', type: 'text' })).status).toBe(409);
  });

  it('is abstract, and cannot be used where only a type objects have makes sense', async () => {
    const s = await setup('rt2-');
    const refused = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.root.id, name: 'X', attributes: {} });
    expect(refused.status).toBe(422);
    expect((await s.admin.post(`${s.M}/diagram-types`, { name: 'D', objectTypeIds: [s.root.id] })).status).toBe(422);
    expect((await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Anything', type: 'reference', targetObjectTypeId: s.root.id })).status).toBe(422);
    expect((await s.admin.del(`${s.M}/object-types/${s.root.id}`)).status).toBe(409);
    expect((await s.admin.patch(`${s.M}/object-types/${s.root.id}`, { parentTypeId: s.app })).status).toBe(422);
    expect((await s.admin.patch(`${s.M}/object-types/${s.root.id}`, { hotkey: 'o' })).status).toBe(422);
    // Renaming is allowed.
    expect(ok(await s.admin.patch(`${s.M}/object-types/${s.root.id}`, { name: 'Element', pluralName: 'Elements' }))).toMatchObject({ name: 'Element' });
    // Choosing it as a parent means having none.
    const top = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Top', pluralName: 'Tops', parentTypeId: s.root.id }), 201);
    expect(top.parentTypeId).toBeNull();
  });

  it('can be at either end of a relationship type, whose containment is off by default', async () => {
    const s = await setup('rt3-');
    const related = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'relates to', inverseName: 'is related to', sourceTypeId: s.root.id, targetTypeId: s.root.id }), 201);
    const owned = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'is owned by', inverseName: 'owns', sourceTypeId: s.root.id, targetTypeId: s.person }), 201);
    const plain = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'uses', inverseName: 'is used by', sourceTypeId: s.app, targetTypeId: s.app }), 201);
    expect([related.containment, owned.containment, plain.containment]).toEqual([false, false, true]);
    const parentOf = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'is parent of', inverseName: 'is child of', sourceTypeId: s.root.id, targetTypeId: s.root.id, containment: true }), 201);
    expect(parentOf.containment).toBe(true);

    const crm = await s.object(s.saas, 'CRM');
    const ann = await s.object(s.person, 'Ann');
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: related.id, sourceId: ann.id, targetId: crm.id }), 201);
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: owned.id, sourceId: crm.id, targetId: ann.id }), 201);
    expect((await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: owned.id, sourceId: ann.id, targetId: crm.id })).status).toBe(422);
    const options = ok(await s.architect.get(`${s.W}/relationship-options?sourceId=${crm.id}&targetId=${ann.id}`));
    expect(options.map((o: any) => o.label).sort()).toEqual(['is owned by', 'is parent of', 'relates to']);
    // Nesting goes through the base containment relationship.
    const erp = await s.object(s.app, 'ERP');
    ok(await s.architect.patch(`${s.W}/objects/${crm.id}`, { version: 1, parentId: erp.id, containmentRelationshipTypeId: parentOf.id }));
    const rels = ok(await s.architect.get(`${s.W}/relationships?objectId=${crm.id}`));
    expect((rels.items ?? rels).some((r: any) => r.relationshipTypeId === parentOf.id && r.sourceId === erp.id)).toBe(true);
  });
});

describe('switching off what a type inherits from the root (1.24)', () => {
  it('hides an attribute from the type and its subtypes, keeping the values for when it is switched back on', async () => {
    const s = await setup('rt4-');
    const description = ok(await s.admin.post(`${s.M}/object-types/${s.root.id}/attributes`, { name: 'Description', type: 'text' }), 201);
    const crm = await s.object(s.saas, 'CRM', { description: 'Sells things' });

    expect(ok(await s.admin.get(`${s.M}/object-types/${s.app}/root-items/${description.id}/impact`))).toMatchObject({ kind: 'attribute', values: 1 });
    expect((await s.architect.send('PUT', `${s.M}/object-types/${s.app}/root-items/${description.id}`, { inherited: false })).status).toBe(403);
    const m = ok(await s.inherited(s.app, description.id, false));
    const app = m.objectTypes.find((x: any) => x.id === s.app);
    const saas = m.objectTypes.find((x: any) => x.id === s.saas);
    expect(app.rootExcludes).toEqual([description.id]);
    expect(app.attributes).toEqual([]);
    expect(saas.attributes).toEqual([]);
    expect(m.objectTypes.find((x: any) => x.id === s.person).attributes).toHaveLength(1);
    // A subtype cannot have back what its parent switched off.
    expect((await s.inherited(s.saas, description.id, true)).status).toBe(409);
    expect((await s.inherited(s.saas, description.id, false)).status).toBe(409);

    // A form sends back what it read, and a save keeps the hidden value without checking it.
    const read = ok(await s.architect.get(`${s.W}/objects/${crm.id}`));
    const saved = ok(await s.architect.patch(`${s.W}/objects/${crm.id}`, { version: read.version, name: 'CRM 2', attributes: read.attributes }));
    expect(saved.attributes).toEqual({ description: 'Sells things' });
    const other = await s.object(s.saas, 'Other', { description: 'ignored' });
    expect(other.attributes).toEqual({});

    ok(await s.inherited(s.app, description.id, true));
    expect((await s.typeOf(s.saas)).attributes.map((a: any) => a.id)).toEqual([description.id]);
    expect(ok(await s.architect.get(`${s.W}/objects/${crm.id}`)).attributes).toEqual({ description: 'Sells things' });
  });

  it('switches a relationship type off only while no such relationships exist, archived ones included', async () => {
    const s = await setup('rt5-');
    const owned = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'is owned by', inverseName: 'owns', sourceTypeId: s.root.id, targetTypeId: s.person }), 201);
    const crm = await s.object(s.saas, 'CRM');
    const ann = await s.object(s.person, 'Ann');
    const rel = ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: owned.id, sourceId: crm.id, targetId: ann.id }), 201);

    const impact = ok(await s.admin.get(`${s.M}/object-types/${s.app}/root-items/${owned.id}/impact`));
    expect(impact).toMatchObject({ kind: 'relationship_type', relationshipCount: 1, relationships: [{ label: 'CRM is owned by Ann', workspaceName: 'Main' }] });
    const refused = await s.inherited(s.app, owned.id, false);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('CRM is owned by Ann');
    ok(await s.architect.del(`${s.W}/relationships/${rel.id}`), 204);
    expect((await s.inherited(s.app, owned.id, false)).status).toBe(409);

    // Person is at the type's end, not the root's, so it has nothing of this to switch off.
    ok(await s.inherited(s.person, owned.id, false));
    expect((await s.metamodel()).objectTypes.find((x: any) => x.id === s.person).rootExcludes).toEqual([owned.id]);
    const bob = await s.object(s.person, 'Bob');
    expect((await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: owned.id, sourceId: bob.id, targetId: ann.id })).status).toBe(422);
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: owned.id, sourceId: (await s.object(s.app, 'ERP')).id, targetId: ann.id }), 201);

    // Only root items can be switched off.
    const plain = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'uses', inverseName: 'is used by', sourceTypeId: s.app, targetTypeId: s.app }), 201);
    expect((await s.inherited(s.saas, plain.id, false)).status).toBe(404);
    expect((await s.inherited(s.root.id, owned.id, false)).status).toBe(422);
  });
});

describe('moving a shared attribute to the root (1.25)', () => {
  it('merges same-named attributes of the same kind, keeping their values in every workspace, Live included', async () => {
    const s = await setup('rt6-');
    const onApp = ok(await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Description', type: 'text' }), 201);
    // Made under another name, so its key differs.
    const onPerson = ok(await s.admin.post(`${s.M}/object-types/${s.person}/attributes`, { name: 'Notes', type: 'text' }), 201);
    ok(await s.admin.patch(`${s.M}/attributes/${onPerson.id}`, { name: 'Description' }));
    const crm = await s.object(s.saas, 'CRM', { description: 'Sells things' });
    const ann = await s.object(s.person, 'Ann', { notes: 'Architect' });
    const O = `/api/orgs/${s.org}`;
    const marked = ok(await s.admin.send('PUT', `${O}/live`, { liveWorkspaceId: s.ws, editing: { name: 'Changes' } }));
    const E = `${O}/workspaces/${marked.editingWorkspaceId}`;
    const copies = ok(await s.architect.get(`${E}/objects?limit=50`));
    const annCopy = (copies.items ?? copies).find((o: any) => o.name === 'Ann');

    const candidates = ok(await s.admin.get(`${s.M}/attributes/merge-candidates?name=description`));
    // Values are counted in every workspace, so each copy in the editing workspace counts too.
    expect(candidates.map((c: any) => [c.objectTypeName, c.values])).toEqual([['Application', 2], ['Person', 2]]);
    const clash = await s.admin.post(`${s.M}/object-types/${s.root.id}/attributes`, { name: 'Description', type: 'text' });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toContain('Merge it');
    const wrongKind = await s.admin.post(`${s.M}/object-types/${s.root.id}/attributes`, { name: 'Description', type: 'long_text', merge: [onApp.id, onPerson.id] });
    expect(wrongKind.status).toBe(409);
    expect((await s.admin.post(`${s.M}/object-types/${s.app}/attributes`, { name: 'Description', type: 'text', merge: [onPerson.id] })).status).toBe(422);

    const base = ok(await s.admin.post(`${s.M}/object-types/${s.root.id}/attributes`, { name: 'Description', type: 'text', merge: [onApp.id, onPerson.id] }), 201);
    expect(base.key).toBe('description');
    const m = await s.metamodel();
    expect(m.root.attributes.map((a: any) => a.id)).toEqual([base.id]);
    for (const x of m.objectTypes) expect(x.attributes.map((a: any) => a.id)).toEqual([base.id]);
    expect(ok(await s.architect.get(`${s.W}/objects/${crm.id}`)).attributes).toEqual({ description: 'Sells things' });
    const liveAnn = ok(await s.architect.get(`${s.W}/objects/${ann.id}`));
    expect(liveAnn).toMatchObject({ attributes: { description: 'Architect' }, version: 2 });
    expect(ok(await s.architect.get(`${E}/objects/${annCopy.id}`)).attributes).toEqual({ description: 'Architect' });
  });
});

describe('metamodel files carry the root (1.16)', () => {
  it('exports the root and what types switch off, and imports them into another organisation', async () => {
    const s = await setup('rt7-');
    ok(await s.admin.patch(`${s.M}/object-types/${s.root.id}`, { name: 'Element', pluralName: 'Elements' }));
    const description = ok(await s.admin.post(`${s.M}/object-types/${s.root.id}/attributes`, { name: 'Description', type: 'text' }), 201);
    const owned = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'is owned by', inverseName: 'owns', sourceTypeId: s.root.id, targetTypeId: s.person }), 201);
    ok(await s.inherited(s.person, description.id, false));
    ok(await s.inherited(s.person, owned.id, false));
    const doc = ok(await s.admin.get(`${s.M}/export`));
    expect(doc.root).toMatchObject({ name: 'Element', attributes: [{ name: 'Description' }] });
    expect(doc.objectTypes.find((x: any) => x.name === 'Person').excludes).toEqual({ attributes: ['Description'], relationshipTypes: ['is owned by'] });
    expect(doc.relationshipTypes.find((x: any) => x.name === 'is owned by')).toMatchObject({ source: 'Element', containment: false });

    const other = await seedOrg(t, 'rt7b-');
    ok(await other.admin.post(`${other.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
    const m = ok(await other.admin.get(other.M));
    expect(m.root).toMatchObject({ name: 'Element', attributes: [expect.objectContaining({ name: 'Description' })] });
    const person = m.objectTypes.find((x: any) => x.name === 'Person');
    expect(person.attributes).toEqual([]);
    expect(person.rootExcludes).toHaveLength(2);
    expect(m.relationshipTypes.find((x: any) => x.name === 'is owned by').sourceTypeId).toBe(m.root.id);
    // Applying it again merges into what is there, which already matches it.
    const again = ok(await other.admin.post(`${other.M}/import`, { format: 'json', content: JSON.stringify(doc) }), 201);
    expect(again.changes).toEqual([]);
    expect(ok(await other.admin.get(`${other.M}/export`))).toEqual(doc);
  });

  it('imports both models from flow-models with their shared items on the root', async () => {
    const basics = await seedOrg(t, 'rt8-');
    ok(await importModel(basics.admin, basics.M, 'enterprise-basics'), 201);
    expect(ok(await basics.admin.get(basics.M)).root.statuses.map((x: any) => x.name)).toEqual(['Proposed', 'Live', 'Deprecated', 'Retired']);
    const s = await seedOrg(t, 'rt8b-');
    ok(await importModel(s.admin, s.M, 'leanix-v4'), 201);
    const m = ok(await s.admin.get(s.M));
    expect(m.root.attributes.map((x: any) => x.key)).toEqual(['description', 'leanix_fact_sheet']);
    const app = m.objectTypes.find((x: any) => x.name === 'Application');
    expect(app.attributes.filter((a: any) => a.inheritedFrom === m.root.id)).toHaveLength(2);
  });

  it('keeps the root through migration and reset, and switches go with what they name', async () => {
    const s = await setup('rt9-');
    const description = ok(await s.admin.post(`${s.M}/object-types/${s.root.id}/attributes`, { name: 'Description', type: 'text' }), 201);
    ok(await s.inherited(s.person, description.id, false));
    ok(await s.admin.del(`${s.M}/attributes/${description.id}`), 204);
    expect((await s.typeOf(s.person)).rootExcludes).toEqual([]);
    const userId = ok(await s.admin.get('/api/me')).user.id;
    const roots = await withTx(t.pool, { orgId: s.org, userId }, (tx) => withArchived(tx, () => tx.query('SELECT count(*)::int AS n FROM app.object_types WHERE is_root')));
    expect(roots.rows[0].n).toBe(1);
  });
});

describe('every check of a relationship end respects what types switch off (1.24)', () => {
  it('goes through endFits or familyAtEnd, not a lineage or family on its own', () => {
    const repo = fileURLToPath(new URL('../../../', import.meta.url));
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
      const path = join(dir, f);
      if (statSync(path).isDirectory()) return f === 'node_modules' || f === 'dist' ? [] : files(path);
      return /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [path] : [];
    });
    const direct = /(lineageOf|isKindOf|familyOf)\([^;\n]*(sourceTypeId|targetTypeId|source_type_id|target_type_id)|(lineage|Kinds)\w*\.(includes|has)\([^)]*(sourceTypeId|targetTypeId|source_type_id|target_type_id)/;
    const offenders = ['packages/shared/src', 'apps/api/src', 'apps/web/src'].flatMap((d) => files(join(repo, d)))
      .filter((f) => !f.endsWith('hierarchy.ts'))
      .flatMap((f) => readFileSync(f, 'utf8').split('\n').map((line, i) => [f, i + 1, line] as const))
      .filter(([, , line]) => direct.test(line) && !line.includes('endFits: handled here'))
      .map(([f, n]) => `${f.slice(repo.length)}:${n}`);
    expect(offenders).toEqual([]);
  });
});
