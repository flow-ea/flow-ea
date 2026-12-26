/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/db.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

/** Initiatives that deliver benefits, each with a value in pounds and a due date. */
async function setup(prefix: string) {
  const s = await seedOrg(t, prefix);
  const type = async (name: string, more: Record<string, unknown> = {}) =>
    ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...more }), 201).id as string;
  const initiative = await type('Initiative');
  const programme = await type('Programme', { parentTypeId: initiative });
  const benefit = await type('Benefit');
  const attribute = (typeId: string, body: Record<string, unknown>) => s.admin.post(`${s.M}/object-types/${typeId}/attributes`, body);
  const value = ok(await attribute(benefit, { name: 'Value', type: 'number', unit: '£' }), 201);
  const due = ok(await attribute(benefit, { name: 'Due', type: 'date' }), 201);
  const planned = ok(await s.admin.post(`${s.M}/object-types/${benefit}/statuses`, { name: 'Planned' }), 201).id as string;
  const realised = ok(await s.admin.post(`${s.M}/object-types/${benefit}/statuses`, { name: 'Realised' }), 201).id as string;
  const delivers = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'delivers', inverseName: 'is delivered by', sourceTypeId: initiative, targetTypeId: benefit, containment: false }), 201).id as string;
  const calculation = (more: Record<string, unknown> = {}) => ({ path: [{ relationshipTypeId: delivers, direction: 'outgoing' }], function: 'sum', attributeId: value.id, statusIds: [], ...more });
  const calculated = (name: string, more: Record<string, unknown> = {}, typeId = initiative) => attribute(typeId, { name, type: 'calculated', calculation: calculation(more) });
  const object = async (objectTypeId: string, name: string, attributes: Record<string, unknown> = {}, statusId?: string) =>
    ok(await s.architect.post(`${s.W}/objects`, { objectTypeId, name, attributes, ...(statusId ? { statusId } : {}) }), 201);
  const relate = async (sourceId: string, targetId: string, relationshipTypeId = delivers) =>
    ok(await s.architect.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId, attributes: {} }), 201);
  const values = async (id: string) => Object.fromEntries((ok(await s.viewer.get(`${s.W}/objects/${id}/calculations`)) as any[]).map((v) => [v.name, v]));
  return { ...s, initiative, programme, benefit, value, due, planned, realised, delivers, attribute, calculation, calculated, object, relate, values };
}

describe('units (1.27)', () => {
  it('1.27: a number attribute has a unit, which can change, and no other kind does', async () => {
    const s = await setup('unit');
    expect(s.value.unit).toBe('£');
    expect(ok(await s.admin.patch(`${s.M}/attributes/${s.value.id}`, { unit: '€' })).unit).toBe('€');
    expect(ok(await s.admin.patch(`${s.M}/attributes/${s.value.id}`, { name: 'Worth' })).unit).toBe('€');
    expect(ok(await s.admin.patch(`${s.M}/attributes/${s.value.id}`, { unit: null })).unit).toBeNull();
    expect((await s.attribute(s.benefit, { name: 'Owner', type: 'text', unit: '£' })).status).toBe(400);
    const cost = ok(await s.admin.post(`${s.M}/relationship-types/${s.delivers}/attributes`, { name: 'Share', type: 'number', unit: '%' }), 201);
    expect(cost.unit).toBe('%');
    // Given another type, it is no longer a number, so its unit goes.
    expect(ok(await s.admin.patch(`${s.M}/attributes/${cost.id}`, { type: 'text' })).unit).toBeNull();
  });
});

describe('calculated attributes (1.28, 2.20)', () => {
  it('2.20: totals what an initiative delivers, counting each benefit once and saying which have no value', async () => {
    const s = await setup('sum');
    ok(await s.calculated('Total'), 201);
    ok(await s.calculated('How many', { function: 'count', attributeId: null }), 201);
    ok(await s.calculated('Mean', { function: 'average' }), 201);
    ok(await s.calculated('Least', { function: 'lowest' }), 201);
    ok(await s.calculated('Last due', { function: 'highest', attributeId: s.due.id }), 201);
    ok(await s.calculated('Realised', { statusIds: [s.realised] }), 201);
    const crm = await s.object(s.initiative, 'CRM');
    const empty = await s.values(crm.id);
    expect(empty.Total).toMatchObject({ value: 0, objects: 0, missing: 0, unit: '£', type: 'number' });
    expect(empty['How many'].value).toBe(0);
    expect([empty.Mean.value, empty.Least.value, empty['Last due'].value]).toEqual([null, null, null]);

    const a = await s.object(s.benefit, 'Faster', { [s.value.key]: 0.1, [s.due.key]: '2027-03-01' }, s.realised);
    const b = await s.object(s.benefit, 'Cheaper', { [s.value.key]: 0.2, [s.due.key]: '2027-11-30' }, s.planned);
    const c = await s.object(s.benefit, 'Calmer', {}, s.realised);
    for (const x of [a, b, c]) await s.relate(crm.id, x.id);
    const v = await s.values(crm.id);
    // Added up as decimals, so 0.1 and 0.2 make exactly 0.3.
    expect(v.Total).toMatchObject({ value: 0.3, objects: 3, missing: 1 });
    expect(v['How many']).toMatchObject({ value: 3, missing: 0, unit: null });
    expect(v.Mean).toMatchObject({ value: 0.15, missing: 1 });
    expect(v.Least.value).toBe(0.1);
    expect(v['Last due']).toMatchObject({ value: '2027-11-30', type: 'date', unit: null });
    expect(v.Realised).toMatchObject({ value: 0.1, objects: 2, missing: 1 });
    // It is no part of the object itself.
    expect(ok(await s.viewer.get(`${s.W}/objects/${crm.id}`)).attributes).toEqual({});
  });

  it('2.20: with nothing but missing values there is no result, and what is archived does not count', async () => {
    const s = await setup('gap');
    ok(await s.calculated('Total'), 201);
    const crm = await s.object(s.initiative, 'CRM');
    const none = await s.object(s.benefit, 'Unknown');
    await s.relate(crm.id, none.id);
    expect((await s.values(crm.id)).Total).toMatchObject({ value: null, objects: 1, missing: 1 });
    const five = await s.object(s.benefit, 'Five', { [s.value.key]: 5 });
    const r = await s.relate(crm.id, five.id);
    expect((await s.values(crm.id)).Total).toMatchObject({ value: 5, objects: 2, missing: 1 });
    ok(await s.architect.del(`${s.W}/objects/${none.id}`), 204);
    expect((await s.values(crm.id)).Total).toMatchObject({ value: 5, objects: 1, missing: 0 });
    ok(await s.architect.del(`${s.W}/relationships/${r.id}`), 204);
    expect((await s.values(crm.id)).Total).toMatchObject({ value: 0, objects: 0, missing: 0 });
  });

  it('2.20, 4.10: the breakdown lists what is behind a result, with who else counts it, narrowed by type', async () => {
    const s = await setup('behind');
    const total = ok(await s.calculated('Total'), 201);
    const saving = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Saving', pluralName: 'Savings', parentTypeId: s.benefit }), 201).id;
    const crm = await s.object(s.initiative, 'CRM');
    const cloud = await s.object(s.programme, 'Cloud');
    const shared = await s.object(s.benefit, 'Shared', { [s.value.key]: 10 });
    const own = await s.object(saving, 'Own', { [s.value.key]: 4 });
    const blank = await s.object(s.benefit, 'Zero known');
    for (const x of [shared, own, blank]) await s.relate(crm.id, x.id);
    await s.relate(cloud.id, shared.id);
    const url = `${s.W}/objects/${crm.id}/calculations/${total.id}`;
    const all = ok(await s.viewer.post(url));
    // Those with no value come first, since they are what someone can fill in.
    expect(all.items.map((i: any) => [i.name, i.value])).toEqual([['Zero known', null], ['Own', 4], ['Shared', 10]]);
    expect(all.items[2]).toMatchObject({ alsoCountedBy: [{ id: cloud.id, name: 'Cloud' }], alsoCountedByTotal: 1 });
    expect(all.items[1]).toMatchObject({ alsoCountedBy: [], alsoCountedByTotal: 0 });
    expect(ok(await s.viewer.post(url, { objectTypeIds: [saving] }))).toMatchObject({ total: 1, items: [{ name: 'Own' }] });
    expect(ok(await s.viewer.post(url, { limit: 1, offset: 2 }))).toMatchObject({ total: 3, items: [{ name: 'Shared' }] });
    // The subtype inherits the calculation, and both initiatives show the full value.
    expect((await s.values(cloud.id)).Total.value).toBe(10);
    expect((await s.values(crm.id)).Total.value).toBe(14);
    expect((await s.viewer.post(`${s.W}/objects/${crm.id}/calculations/${s.value.id}`)).status).toBe(404);
  });

  it('1.28: follows a relationship type from either end, or both, counting an object once', async () => {
    const s = await setup('ways');
    ok(await s.attribute(s.benefit, { name: 'Initiatives', type: 'calculated', calculation: { path: [{ relationshipTypeId: s.delivers, direction: 'incoming' }], function: 'count' } }), 201);
    const links = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'links with', inverseName: 'links with', sourceTypeId: s.initiative, targetTypeId: s.initiative, direction: 'bidirectional', containment: false }), 201).id;
    for (const direction of ['outgoing', 'incoming', 'either']) {
      ok(await s.attribute(s.initiative, { name: `Linked ${direction}`, type: 'calculated', calculation: { path: [{ relationshipTypeId: links, direction }], function: 'count' } }), 201);
    }
    const [a, b, c] = [await s.object(s.initiative, 'A'), await s.object(s.initiative, 'B'), await s.object(s.initiative, 'C')];
    const good = await s.object(s.benefit, 'Good');
    await s.relate(a!.id, good.id);
    await s.relate(b!.id, good.id);
    await s.relate(a!.id, b!.id, links);
    await s.relate(b!.id, a!.id, links);
    await s.relate(c!.id, a!.id, links);
    expect((await s.values(good.id)).Initiatives.value).toBe(2);
    const v = await s.values(a!.id);
    expect([v['Linked outgoing'].value, v['Linked incoming'].value, v['Linked either'].value]).toEqual([1, 2, 2]);
  });

  it('1.28: refuses a calculation the metamodel does not allow, with the reason', async () => {
    const s = await setup('refuse');
    const refused = async (more: Record<string, unknown>, reason: RegExp, typeId = s.initiative) => {
      const r = await s.calculated('Bad', more, typeId);
      expect(r.status).toBe(422);
      expect(r.body.message).toMatch(reason);
    };
    await refused({}, /not at that end/, s.benefit);
    await refused({ path: [{ relationshipTypeId: s.delivers, direction: 'incoming' }] }, /not at that end/);
    await refused({ attributeId: null }, /Choose the attribute/);
    await refused({ attributeId: s.due.id }, /must be a number attribute of Benefit/);
    await refused({ function: 'count' }, /uses no attribute/);
    await refused({ statusIds: [s.value.id] }, /status is not one/);
    expect((await s.attribute(s.initiative, { name: 'Bad', type: 'calculated' })).status).toBe(400);
    expect((await s.attribute(s.initiative, { name: 'Bad', type: 'calculated', required: true, calculation: s.calculation() })).status).toBe(400);
    expect((await s.attribute(s.initiative, { name: 'Bad', type: 'number', calculation: s.calculation() })).status).toBe(400);
    expect((await s.admin.post(`${s.M}/relationship-types/${s.delivers}/attributes`, { name: 'Bad', type: 'calculated', calculation: s.calculation() })).status).toBe(422);
    // Nor can a calculation use another until formulas exist (1.31).
    const total = ok(await s.calculated('Total'), 201);
    expect((await s.attribute(s.benefit, { name: 'Bad', type: 'calculated', calculation: { path: [{ relationshipTypeId: s.delivers, direction: 'incoming' }], function: 'sum', attributeId: total.id } })).status).toBe(422);
    expect((await s.architect.post(`${s.M}/object-types/${s.initiative}/attributes`, { name: 'No', type: 'calculated', calculation: s.calculation() })).status).toBe(403);
  });

  it('1.28: what a calculation uses cannot go while it does, and the refusal names it', async () => {
    const s = await setup('guard');
    const total = ok(await s.calculated('Total', { statusIds: [s.realised] }), 201);
    const named = (r: { status: number; body: any }) => { expect(r.status).toBe(409); expect(r.body.message).toMatch(/Initiative's Total is calculated/); };
    named(await s.admin.del(`${s.M}/relationship-types/${s.delivers}`));
    named(await s.admin.del(`${s.M}/attributes/${s.value.id}`));
    named(await s.admin.del(`${s.M}/statuses/${s.realised}`));
    named(await s.admin.patch(`${s.M}/attributes/${s.value.id}`, { type: 'text' }));
    named(await s.admin.patch(`${s.M}/relationship-types/${s.delivers}`, { sourceTypeId: s.programme }));
    ok(await s.admin.del(`${s.M}/statuses/${s.planned}`), 204);
    // It cannot become an ordinary attribute, nor an ordinary one it.
    expect((await s.admin.patch(`${s.M}/attributes/${total.id}`, { type: 'number' })).status).toBe(409);
    expect((await s.admin.patch(`${s.M}/attributes/${s.due.id}`, { type: 'calculated', calculation: s.calculation() })).status).toBe(409);
    // Changed to use something else, it lets go of what it used.
    expect(ok(await s.admin.patch(`${s.M}/attributes/${total.id}`, { calculation: s.calculation({ function: 'count', attributeId: null }) })).calculation.function).toBe('count');
    ok(await s.admin.del(`${s.M}/attributes/${s.value.id}`), 204);
    ok(await s.admin.del(`${s.M}/attributes/${total.id}`), 204);
    ok(await s.admin.del(`${s.M}/relationship-types/${s.delivers}`), 204);
  });

  it('1.28: nobody can enter a calculated value, and saving an object leaves it alone', async () => {
    const s = await setup('write');
    const total = ok(await s.calculated('Total'), 201);
    const create = await s.architect.post(`${s.W}/objects`, { objectTypeId: s.initiative, name: 'CRM', attributes: { [total.key]: 5 } });
    expect(create.status).toBe(422);
    expect(create.body.message).toMatch(/calculated/);
    const crm = await s.object(s.initiative, 'CRM');
    expect((await s.architect.patch(`${s.W}/objects/${crm.id}`, { version: crm.version, attributes: { [total.key]: 5 } })).status).toBe(422);
    ok(await s.architect.patch(`${s.W}/objects/${crm.id}`, { version: crm.version, attributes: crm.attributes }));
    const bulk = await s.architect.post(`${s.W}/objects/bulk`, { ids: [crm.id], attributes: { [total.key]: 5 } });
    expect(JSON.stringify(bulk.body)).toMatch(/calculated/);
    expect(ok(await s.viewer.get(`${s.W}/objects/${crm.id}`)).attributes).toEqual({});
    // Lists neither show nor use it until step 2 (4.11).
    expect((await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: s.initiative, sort: `attr:${total.key}` })).status).toBe(422);
    expect((await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: s.initiative, attributes: [{ key: total.key, op: 'gt', value: 1 }] })).status).toBe(422);
    expect(String(ok(await s.viewer.get(`${s.W}/objects/export.csv?objectTypeId=${s.initiative}`)))).not.toMatch(/Total/);
  });

  it('1.28, 1.23 to 1.25: works on the root type, respects what types switch off, and follows a merged attribute', async () => {
    const s = await setup('root');
    const root = ok(await s.admin.get(s.M)).root.id as string;
    const total = ok(await s.calculated('Total'), 201);
    const crm = await s.object(s.initiative, 'CRM');
    const b = await s.object(s.benefit, 'B', { [s.value.key]: 3 });
    await s.relate(crm.id, b.id);
    // Merging needs the same unit, and the calculation then uses the merged attribute.
    expect((await s.attribute(root, { name: 'Value', type: 'number', merge: [s.value.id] })).status).toBe(409);
    const base = ok(await s.attribute(root, { name: 'Value', type: 'number', unit: '£', merge: [s.value.id] }), 201);
    expect(ok(await s.admin.get(s.M)).objectTypes.find((x: any) => x.id === s.initiative).attributes.find((a: any) => a.id === total.id).calculation.attributeId).toBe(base.id);
    expect((await s.values(crm.id)).Total.value).toBe(3);
    // The type it reaches cannot switch the attribute off while it is used.
    const off = await s.admin.send('PUT', `${s.M}/object-types/${s.benefit}/root-items/${base.id}`, { inherited: false });
    expect(off.status).toBe(409);
    // A calculation on the root reaches every type, and one that switches it off has none.
    const related = ok(await s.admin.post(`${s.M}/relationship-types`, { name: 'relates to', inverseName: 'relates to', sourceTypeId: root, targetTypeId: root }), 201).id;
    const count = ok(await s.attribute(root, { name: 'Related', type: 'calculated', calculation: { path: [{ relationshipTypeId: related, direction: 'either' }], function: 'count' } }), 201);
    await s.relate(crm.id, b.id, related);
    expect((await s.values(b.id)).Related.value).toBe(1);
    ok(await s.admin.send('PUT', `${s.M}/object-types/${s.benefit}/root-items/${count.id}`, { inherited: false }));
    expect(await s.values(b.id)).toEqual({});
    const crmBreakdown = ok(await s.viewer.post(`${s.W}/objects/${crm.id}/calculations/${count.id}`));
    expect(crmBreakdown.items).toMatchObject([{ name: 'B', alsoCountedByTotal: 0 }]);
  });

  it('1.28: values a type holds for a switched-off attribute do not count', async () => {
    const s = await setup('hidden');
    const root = ok(await s.admin.get(s.M)).root.id as string;
    const cost = ok(await s.attribute(root, { name: 'Cost', type: 'number' }), 201);
    const saving = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Saving', pluralName: 'Savings', parentTypeId: s.benefit }), 201).id;
    ok(await s.calculated('Costs', { attributeId: cost.id }), 201);
    const crm = await s.object(s.initiative, 'CRM');
    for (const [typeId, name] of [[s.benefit, 'Plain'], [saving, 'Saved']] as const) await s.relate(crm.id, (await s.object(typeId, name, { [cost.key]: 7 })).id);
    expect((await s.values(crm.id)).Costs).toMatchObject({ value: 14, missing: 0 });
    ok(await s.admin.send('PUT', `${s.M}/object-types/${saving}/root-items/${cost.id}`, { inherited: false }));
    expect((await s.values(crm.id)).Costs).toMatchObject({ value: 7, objects: 2, missing: 1 });
  });

  it('1.16: travels in a metamodel file, by name, and importing it again changes nothing', async () => {
    const s = await setup('file');
    ok(await s.calculated('Total', { statusIds: [s.realised] }), 201);
    const file = ok(await s.admin.get(`${s.M}/export?format=json`));
    const text = typeof file === 'string' ? file : JSON.stringify(file);
    expect(JSON.parse(text).objectTypes.find((x: any) => x.name === 'Initiative').attributes[0]).toMatchObject({
      name: 'Total', type: 'calculated',
      calculation: { path: [{ relationship: 'delivers', source: 'Initiative', target: 'Benefit', direction: 'outgoing' }], function: 'sum', attribute: 'Value', statuses: ['Realised'] },
    });
    const load = (client: typeof s.admin, M: string, content: unknown, path = 'import') => client.post(`${M}/${path}`, { format: 'json', content: typeof content === 'string' ? content : JSON.stringify(content) });
    expect(ok(await load(s.admin, s.M, text, 'import/preview')).changes).toEqual([]);

    const other = await seedOrg(t, 'filetwo');
    ok(await load(other.admin, other.M, text), 201);
    const made = ok(await other.admin.get(other.M));
    const total = made.objectTypes.find((x: any) => x.name === 'Initiative').attributes.find((a: any) => a.name === 'Total');
    const benefit = made.objectTypes.find((x: any) => x.name === 'Benefit');
    expect(total.calculation).toMatchObject({ function: 'sum', attributeId: benefit.attributes.find((a: any) => a.name === 'Value').id, statusIds: [benefit.statuses.find((x: any) => x.name === 'Realised').id] });
    expect(benefit.attributes.find((a: any) => a.name === 'Value').unit).toBe('£');

    // A change to the calculation is an update, and a calculation naming what the file lacks is refused.
    const doc = JSON.parse(text);
    const calc = doc.objectTypes.find((x: any) => x.name === 'Initiative').attributes[0].calculation;
    calc.function = 'highest';
    expect(ok(await load(other.admin, other.M, doc, 'import/preview')).changes).toMatchObject([{ kind: 'attribute', action: 'update', name: 'Total', fields: ['calculation'] }]);
    ok(await load(other.admin, other.M, doc), 201);
    calc.attribute = 'Worth';
    const bad = await load(other.admin, other.M, doc);
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/Benefit has no attribute \\?"Worth/);
  });

  it('1.32: counts only the objects whose attribute has a chosen value, leaving out those with none', async () => {
    const s = await setup('where');
    const kind = ok(await s.attribute(s.benefit, { name: 'Kind', type: 'single_select', options: ['Direct', 'Indirect', 'Unclear'] }), 201);
    const areas = ok(await s.attribute(s.benefit, { name: 'Areas', type: 'multi_select', options: ['Cost', 'Risk', 'Speed'] }), 201);
    const where = (a: { id: string }, ...values: string[]) => ({ where: { attributeId: a.id, values } });
    const direct = ok(await s.calculated('Direct', where(kind, 'Direct')), 201);
    ok(await s.calculated('Either', where(kind, 'Direct', 'Indirect')), 201);
    ok(await s.calculated('Areas', where(areas, 'Cost', 'Risk')), 201);
    ok(await s.calculated('Realised direct', { ...where(kind, 'Direct'), statusIds: [s.realised] }), 201);
    ok(await s.calculated('All'), 201);
    const crm = await s.object(s.initiative, 'CRM');
    const cloud = await s.object(s.initiative, 'Cloud');
    const benefits = [
      await s.object(s.benefit, 'A', { [s.value.key]: 1, [kind.key]: 'Direct', [areas.key]: ['Cost', 'Risk'] }, s.realised),
      await s.object(s.benefit, 'B', { [s.value.key]: 2, [kind.key]: 'Indirect', [areas.key]: ['Speed'] }, s.realised),
      await s.object(s.benefit, 'C', { [s.value.key]: 4 }, s.realised),
      await s.object(s.benefit, 'D', { [kind.key]: 'Direct' }, s.planned),
    ];
    for (const b of benefits) await s.relate(crm.id, b.id);
    for (const b of benefits.slice(1, 3)) await s.relate(cloud.id, b.id);
    const v = await s.values(crm.id);
    expect(v.Direct).toMatchObject({ value: 1, objects: 2, missing: 1 });
    expect(v.Either).toMatchObject({ value: 3, objects: 3, missing: 1 });
    expect(v.Areas).toMatchObject({ value: 1, objects: 1, missing: 0 });
    expect(v['Realised direct']).toMatchObject({ value: 1, objects: 1, missing: 0 });
    expect(v.All).toMatchObject({ value: 7, objects: 4, missing: 1 });
    // Everything Cloud delivers is left out, which is the same as delivering nothing.
    expect((await s.values(cloud.id)).Direct).toMatchObject({ value: 0, objects: 0, missing: 0 });
    const behind = ok(await s.viewer.post(`${s.W}/objects/${crm.id}/calculations/${direct.id}`));
    expect(behind).toMatchObject({ total: 2, items: [{ name: 'D', value: null }, { name: 'A', value: 1 }] });
  });

  it('1.32: refuses a condition that does not fit, and losing what one uses', async () => {
    const s = await setup('wherenot');
    const kind = ok(await s.attribute(s.benefit, { name: 'Kind', type: 'single_select', options: ['Direct', 'Indirect'] }), 201);
    const own = ok(await s.attribute(s.initiative, { name: 'Size', type: 'single_select', options: ['Big'] }), 201);
    const bad = async (where: unknown, status: number, reason?: RegExp) => {
      const r = await s.calculated('Bad', { where });
      expect(r.status).toBe(status);
      if (reason) expect(r.body.message).toMatch(reason);
    };
    await bad({ attributeId: kind.id, values: [] }, 400);
    await bad({ attributeId: kind.id, values: ['Sideways'] }, 422, /Kind has no option "Sideways"/);
    await bad({ attributeId: s.value.id, values: ['1'] }, 422, /single or multi select attribute of Benefit/);
    await bad({ attributeId: own.id, values: ['Big'] }, 422, /single or multi select attribute of Benefit/);
    const direct = ok(await s.calculated('Direct', { where: { attributeId: kind.id, values: ['Direct'] } }), 201);
    const named = (r: { status: number; body: any }) => { expect(r.status).toBe(409); expect(r.body.message).toMatch(/Initiative's Direct is calculated/); };
    named(await s.admin.del(`${s.M}/attributes/${kind.id}`));
    named(await s.admin.patch(`${s.M}/attributes/${kind.id}`, { type: 'text', options: [] }));
    named(await s.admin.patch(`${s.M}/attributes/${kind.id}`, { options: ['Indirect'] }));
    ok(await s.admin.patch(`${s.M}/attributes/${kind.id}`, { options: ['Direct', 'Other'] }));
    // Merged into the root, it is still what the calculation counts by.
    const root = ok(await s.admin.get(s.M)).root.id as string;
    const merged = ok(await s.attribute(root, { name: 'Kind', type: 'single_select', options: ['Direct', 'Other'], merge: [kind.id] }), 201);
    const now = ok(await s.admin.get(s.M)).objectTypes.find((x: any) => x.id === s.initiative).attributes.find((a: any) => a.id === direct.id);
    expect(now.calculation).toMatchObject({ attributeId: s.value.id, where: { attributeId: merged.id, values: ['Direct'] } });
    ok(await s.admin.patch(`${s.M}/attributes/${direct.id}`, { calculation: s.calculation() }));
    ok(await s.admin.del(`${s.M}/attributes/${merged.id}`), 204);
  });

  it('1.32, 1.24: an object whose type has switched the attribute off does not count, whatever it still holds', async () => {
    const s = await setup('whereoff');
    const root = ok(await s.admin.get(s.M)).root.id as string;
    const kind = ok(await s.attribute(root, { name: 'Kind', type: 'single_select', options: ['Direct'] }), 201);
    const saving = ok(await s.admin.post(`${s.M}/object-types`, { name: 'Saving', pluralName: 'Savings', parentTypeId: s.benefit }), 201).id;
    ok(await s.calculated('Direct', { where: { attributeId: kind.id, values: ['Direct'] } }), 201);
    const crm = await s.object(s.initiative, 'CRM');
    for (const [typeId, name] of [[s.benefit, 'Plain'], [saving, 'Saved']] as const) await s.relate(crm.id, (await s.object(typeId, name, { [s.value.key]: 5, [kind.key]: 'Direct' })).id);
    expect((await s.values(crm.id)).Direct.value).toBe(10);
    ok(await s.admin.send('PUT', `${s.M}/object-types/${saving}/root-items/${kind.id}`, { inherited: false }));
    expect((await s.values(crm.id)).Direct).toMatchObject({ value: 5, objects: 1 });
  });

  it('1.32, 1.16: a condition travels in a metamodel file, by name', async () => {
    const s = await setup('wherefile');
    const kind = ok(await s.attribute(s.benefit, { name: 'Kind', type: 'single_select', options: ['Direct', 'Indirect'] }), 201);
    ok(await s.calculated('Direct', { where: { attributeId: kind.id, values: ['Direct'] } }), 201);
    const file = ok(await s.admin.get(`${s.M}/export?format=json`));
    const doc = JSON.parse(typeof file === 'string' ? file : JSON.stringify(file));
    const calc = doc.objectTypes.find((x: any) => x.name === 'Initiative').attributes[0].calculation;
    expect(calc.where).toEqual({ attribute: 'Kind', values: ['Direct'] });
    const load = (client: typeof s.admin, M: string, path = 'import') => client.post(`${M}/${path}`, { format: 'json', content: JSON.stringify(doc) });
    expect(ok(await load(s.admin, s.M, 'import/preview')).changes).toEqual([]);
    const other = await seedOrg(t, 'wherefiletwo');
    ok(await load(other.admin, other.M), 201);
    const made = ok(await other.admin.get(other.M));
    const of = (type: string, name: string) => made.objectTypes.find((x: any) => x.name === type).attributes.find((a: any) => a.name === name);
    expect(of('Initiative', 'Direct').calculation.where).toEqual({ attributeId: of('Benefit', 'Kind').id, values: ['Direct'] });
    calc.where.values = ['Indirect'];
    expect(ok(await load(other.admin, other.M, 'import/preview')).changes).toMatchObject([{ kind: 'attribute', action: 'update', name: 'Direct', fields: ['calculation'] }]);
    calc.where.values = ['Sideways'];
    const bad = await load(other.admin, other.M);
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/Kind has no option/);
  });

  it('1.32: a calculation saved before conditions existed still works, and says it has none', async () => {
    const s = await setup('whereold');
    const total = ok(await s.calculated('Total'), 201);
    const { id: userId } = ok(await s.admin.get('/api/me')).user;
    const { rowCount } = await withTx(t.pool, { orgId: s.org, userId }, (tx) => tx.query("UPDATE app.attributes SET calculation = calculation - 'where' WHERE id = $1 AND calculation ? 'where' RETURNING id", [total.id]));
    expect(rowCount).toBe(1);
    expect(ok(await s.admin.get(s.M)).objectTypes.find((x: any) => x.id === s.initiative).attributes.find((a: any) => a.id === total.id).calculation.where).toBeNull();
    const crm = await s.object(s.initiative, 'CRM');
    await s.relate(crm.id, (await s.object(s.benefit, 'A', { [s.value.key]: 3 })).id);
    expect((await s.values(crm.id)).Total.value).toBe(3);
  });

  it('keeps one organisation from another\'s calculations', async () => {
    const s = await setup('mine');
    const total = ok(await s.calculated('Total'), 201);
    const crm = await s.object(s.initiative, 'CRM');
    const other = await seedOrg(t, 'theirs');
    expect((await other.admin.get(`${other.W}/objects/${crm.id}/calculations`)).status).toBe(404);
    expect((await other.admin.post(`${other.W}/objects/${crm.id}/calculations/${total.id}`)).status).toBe(404);
  });
});
