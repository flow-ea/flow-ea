import { matrixCellAttributeType, matrixCellOf, matrixForest, matrixMembers, matrixTreeItems, matrixOptionFits, matrixOptions, shownMatrixOptions } from './matrix.js';
import { leanixMetamodelGaps, normaliseLeanixUrl } from './connectors.js';
import { aroundBox, planMerge, boundarySize, centreWithin, diagramSettings, drawnBoundary, drawnParentId, hierarchicalRelationshipTypes, hierarchyPositions, hierarchyRootTypeIds, insideBox, subjectChildIds, walkHierarchy, type HierarchyChild } from './index.js';
import { describe, expect, it } from 'vitest';
import { model, MODEL_NAMES } from '../fixtures/models.js';
import { attributeInput, calculationAttributes, calculationIssues, calculationStatuses, calculationSteps, storedAttributes, carriesChange, coerceAttributeValue, connectorChoices, connectorIssues, connectorOf, connectorReachableTypeIds, relationshipTypeOf, connectableTypeIds, relationshipTypesBetweenAllowed, canContain, endFits, familyAtEnd, isKindOf, rootExclusionsOf, containerTypeIds, containmentChoices, containmentRelationship, dataModelEnds, dataModelSentences, subjectRelationshipChoices, csvCell, csvRow, familyOf, lineageOf, linksCell, metamodelDocument, objectLink, parseCsv, parseLinksCell, placeableTypeIds, relationshipTypeReach, rootOf, slugify, validateAttributes, type AttributeDef } from './index.js';

const def = (o: Partial<AttributeDef>): AttributeDef => ({
  id: 'x', key: 'k', name: 'Field', type: 'text', required: false, unique: false,
  defaultValue: null, options: [], targetObjectTypeId: null, unit: null, calculation: null, position: 0, ...o,
});

describe('validateAttributes', () => {
  it('names the field when a required value is missing', () => {
    const { errors } = validateAttributes([def({ name: 'Owner', required: true })], {});
    expect(errors).toEqual([{ field: 'k', message: 'Owner is required' }]);
  });
  it('rejects unknown attributes', () => {
    expect(validateAttributes([], { nope: 1 }).errors[0]?.field).toBe('nope');
  });
  it('applies a default only when the attribute was omitted', () => {
    const d = [def({ defaultValue: 'x' })];
    expect(validateAttributes(d, {}).values).toEqual({ k: 'x' });
    expect(validateAttributes(d, { k: '' }).values).toEqual({});
  });
  it.each([
    ['number', 'abc'], ['number', Number.NaN], ['date', '2026-02-30'], ['date', '01/02/2026'], ['boolean', 'yes'],
    ['url', 'javascript:alert(1)'], ['url', 'not a url'], ['user', 'bob'], ['reference', 'bob'],
  ] as const)('rejects %s value %s', (type, v) => {
    expect(validateAttributes([def({ type })], { k: v }).errors).toHaveLength(1);
  });
  it.each([
    ['number', 0], ['date', '2026-02-28'], ['boolean', false], ['url', 'https://example.com'],
    ['user', '3f2b1c9e-0000-4000-8000-000000000001'],
  ] as const)('accepts %s value %s', (type, v) => {
    expect(validateAttributes([def({ type })], { k: v }).values).toEqual({ k: v });
  });
  it('checks select options', () => {
    const single = def({ type: 'single_select', options: ['a', 'b'] });
    expect(validateAttributes([single], { k: 'c' }).errors).toHaveLength(1);
    const multi = def({ type: 'multi_select', options: ['a', 'b'] });
    expect(validateAttributes([multi], { k: ['a', 'b'] }).errors).toHaveLength(0);
    expect(validateAttributes([multi], { k: ['a', 'c'] }).errors).toHaveLength(1);
  });
});

describe('attribute definitions', () => {
  it('requires options on selects and a target on references', () => {
    expect(attributeInput.safeParse({ name: 'S', type: 'single_select' }).success).toBe(false);
    expect(attributeInput.safeParse({ name: 'R', type: 'reference' }).success).toBe(false);
  });
  it('refuses a default on a unique attribute', () => {
    expect(attributeInput.safeParse({ name: 'U', type: 'text', unique: true, defaultValue: 'x' }).success).toBe(false);
  });
});

describe('metamodel document', () => {
  it('accepts the models from flow-models', () => {
    for (const name of MODEL_NAMES) expect(metamodelDocument.safeParse(model(name)).success).toBe(true);
  });
  it('reports references to unknown types', () => {
    const r = metamodelDocument.safeParse({
      schemaVersion: 1,
      relationshipTypes: [{ name: 'a', inverseName: 'b', source: 'X', target: 'Y' }],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message).join()).toContain('unknown object type "X"');
  });
  it('rejects a default that breaks the attribute rules', () => {
    const r = metamodelDocument.safeParse({
      schemaVersion: 1,
      objectTypes: [{ name: 'T', pluralName: 'Ts', attributes: [{ name: 'N', type: 'number', defaultValue: 'abc' }] }],
    });
    expect(r.success).toBe(false);
  });
});

it('slugify produces stable keys', () => {
  expect(slugify('End of support!')).toBe('end_of_support');
  expect(slugify('***')).toBe('attribute');
});

describe('subjectRelationshipChoices (3.21)', () => {
  const objectTypes = [{ id: 'org', parentTypeId: null }, { id: 'app', parentTypeId: null }, { id: 'saas', parentTypeId: 'app' }, { id: 'tech', parentTypeId: null }];
  const uses = { id: 'uses', sourceTypeId: 'org', targetTypeId: 'app' };
  const hosted = { id: 'hosted', sourceTypeId: 'app', targetTypeId: 'org' };
  const runs = { id: 'runs', sourceTypeId: 'app', targetTypeId: 'tech' };
  const calls = { id: 'calls', sourceTypeId: 'app', targetTypeId: 'app' };
  const choices = (relationshipTypes: typeof uses[], subject: string, object: string) => subjectRelationshipChoices({ objectTypes, relationshipTypes }, subject, object);
  it('finds both directions, and through subtypes at either end', () => {
    expect(choices([uses, hosted], 'org', 'app')).toEqual([{ relationshipTypeId: 'uses', subjectIsSource: true }, { relationshipTypeId: 'hosted', subjectIsSource: false }]);
    expect(choices([uses], 'org', 'saas')).toEqual([{ relationshipTypeId: 'uses', subjectIsSource: true }]);
    expect(choices([runs], 'tech', 'saas')).toEqual([{ relationshipTypeId: 'runs', subjectIsSource: false }]);
  });
  it('finds nothing for types the metamodel does not connect', () => {
    expect(choices([uses, hosted, runs], 'org', 'tech')).toEqual([]);
  });
  it('treats the subject as the source when a type joins objects of the same kind', () => {
    expect(choices([calls], 'app', 'saas')).toEqual([{ relationshipTypeId: 'calls', subjectIsSource: true }]);
  });
});

describe('containment through relationship types', () => {
  const objectTypes = [{ id: 'org', parentTypeId: null }, { id: 'app', parentTypeId: null }, { id: 'saas', parentTypeId: 'app' }];
  const uses = { id: 'uses', sourceTypeId: 'org', targetTypeId: 'app', containment: true };
  const owns = { id: 'owns', sourceTypeId: 'org', targetTypeId: 'app', containment: true };
  const inverse = { id: 'in', sourceTypeId: 'app', targetTypeId: 'org', containment: true };
  const off = { id: 'off', sourceTypeId: 'org', targetTypeId: 'app', containment: false };
  const model = (relationshipTypes: typeof uses[]) => ({ objectTypes, relationshipTypes });
  const of = (relationshipTypes: typeof uses[], child = 'app') => containmentRelationship(model(relationshipTypes), 'org', child);
  it('uses the one type that fits, in either direction and for subtypes', () => {
    expect(of([uses])).toEqual({ relationshipTypeId: 'uses', parentIsSource: true });
    expect(of([inverse])).toEqual({ relationshipTypeId: 'in', parentIsSource: false });
    expect(of([uses], 'saas')).toEqual({ relationshipTypeId: 'uses', parentIsSource: true });
  });
  it('1.7: either end can be the parent, and the flag being off means no containment', () => {
    expect(canContain(model([uses]), 'org', 'app')).toBe(true);
    expect(canContain(model([uses]), 'app', 'org')).toBe(true);
    expect(containmentRelationship(model([uses]), 'app', 'org')).toEqual({ relationshipTypeId: 'uses', parentIsSource: false });
    expect(canContain(model([off]), 'org', 'app')).toBe(false);
    expect(canContain(model([]), 'org', 'app')).toBe(false);
    expect(of([off])).toBeNull();
    expect(of([uses, off])).toEqual({ relationshipTypeId: 'uses', parentIsSource: true });
  });
  it('lists the types that may hold a type, through its ancestors too', () => {
    expect(containerTypeIds(model([uses]), 'saas')).toEqual(['org']);
    expect(containerTypeIds(model([uses]), 'org')).toEqual(['app']);
    expect(containerTypeIds(model([off]), 'app')).toEqual([]);
  });
  it('asks only when several fit, and takes the answer', () => {
    const choices = (relationshipTypes: typeof uses[], child = 'app') => containmentChoices(model(relationshipTypes), 'org', child).map((c) => c.relationshipTypeId);
    expect(choices([uses, owns, inverse])).toEqual(['uses', 'owns', 'in']);
    expect(choices([uses, owns], 'saas')).toEqual(['uses', 'owns']);
    expect(choices([uses])).toEqual([]);
    expect(choices([uses, off])).toEqual([]);
    expect(of([uses, owns])).toBeNull();
    const answered = (answer: string | null) => containmentRelationship(model([uses, inverse]), 'org', 'app', answer);
    expect(answered('in')).toEqual({ relationshipTypeId: 'in', parentIsSource: false });
    expect(answered('other')).toBeNull();
    expect(answered(null)).toBeNull();
  });
});

describe('carriesChange', () => {
  it('1.22: a subtype of a type that carries change carries it too', () => {
    const types = [{ id: 'a', parentTypeId: null, carriesChange: true }, { id: 'b', parentTypeId: 'a', carriesChange: false }, { id: 'c', parentTypeId: null, carriesChange: false }];
    expect(carriesChange(types, 'b')).toBe(true);
    expect(carriesChange(types, 'c')).toBe(false);
  });
});

describe('placeableTypeIds', () => {
  const rel = (id: string, sourceTypeId: string, targetTypeId: string) => ({ id, sourceTypeId, targetTypeId }) as never;
  const node = (id: string, parentTypeId: string | null = null) => ({ id, parentTypeId });
  const m = { objectTypes: ['org', 'app', 'tech', 'site'].map((x) => node(x)), relationshipTypes: [rel('r1', 'org', 'app'), rel('r2', 'app', 'tech'), rel('r3', 'org', 'site')] };
  const dt = { objectTypeIds: ['app', 'tech', 'org'] };

  it('without a subject, offers everything the diagram type allows', () => {
    expect(placeableTypeIds(m, dt, null, [])).toEqual(new Set(['app', 'tech', 'org']));
  });
  it('with a subject, offers only types the metamodel connects to it', () => {
    expect(placeableTypeIds(m, dt, 'org', [])).toEqual(new Set(['app']));
  });
  it('opens up further types once something related is on the canvas', () => {
    expect(placeableTypeIds(m, dt, 'org', ['app'])).toEqual(new Set(['app', 'org', 'tech']));
  });
  it('3.19, 9.2: an initiative\'s diagram is limited like any other, by the relationships the metamodel joins to it', () => {
    const withInitiatives = { objectTypes: [...m.objectTypes, { ...node('change'), carriesChange: true }, node('project', 'change')], relationshipTypes: [...m.relationshipTypes, rel('r4', 'change', 'app')] };
    expect(placeableTypeIds(withInitiatives, dt, 'project', [])).toEqual(new Set(['app']));
    expect(placeableTypeIds(withInitiatives, dt, 'project', ['app'])).toEqual(new Set(['app', 'org', 'tech']));
  });
  it('1.9: any relationship type counts, with nothing to configure, but only for types the diagram type allows', () => {
    expect(placeableTypeIds(m, { objectTypeIds: ['site'] }, 'org', [])).toEqual(new Set(['site']));
    expect(placeableTypeIds(m, { objectTypeIds: ['site'] }, 'tech', [])).toEqual(new Set());
  });
  it('works in either direction of the relationship', () => {
    expect(placeableTypeIds(m, dt, 'tech', [])).toEqual(new Set(['app']));
  });
  it('3.8: treats a relationship type with containment on as a connection, so a diagram of a parent can hold its children', () => {
    const contained = { ...m, relationshipTypes: [...m.relationshipTypes, { id: 'holds', sourceTypeId: 'org', targetTypeId: 'tech', containment: true }] };
    expect(placeableTypeIds(contained, dt, 'org', []).has('tech')).toBe(true);
    expect(placeableTypeIds(contained, dt, 'tech', []).has('org')).toBe(true);
  });
  it('1.6: lets subtypes in wherever their parent is allowed, and connects them through it', () => {
    const withSaas = { ...m, objectTypes: [...m.objectTypes, node('saas', 'app')] };
    expect(placeableTypeIds(withSaas, dt, null, []).has('saas')).toBe(true);
    expect(placeableTypeIds(withSaas, dt, 'org', [])).toEqual(new Set(['app', 'saas']));
    expect(placeableTypeIds(withSaas, dt, 'org', ['saas']).has('tech')).toBe(true);
  });
});

describe('type hierarchy', () => {
  const types = [{ id: 'a', parentTypeId: null }, { id: 'b', parentTypeId: 'a' }, { id: 'c', parentTypeId: 'b' }, { id: 'z', parentTypeId: null }];
  it('walks up and down', () => {
    expect(lineageOf(types, 'c')).toEqual(['c', 'b', 'a']);
    expect(familyOf(types, 'a')).toEqual(['a', 'b', 'c']);
    expect(rootOf(types, 'c')).toBe('a');
  });
  it('ends every lineage with the root type, whose family is every type (1.23)', () => {
    const rooted = types.map((t) => ({ ...t, rootTypeId: 'R' }));
    expect(lineageOf(rooted, 'c')).toEqual(['c', 'b', 'a', 'R']);
    expect(lineageOf(rooted, 'z')).toEqual(['z', 'R']);
    expect(lineageOf(rooted, 'R')).toEqual(['R']);
    expect(familyOf(rooted, 'R')).toEqual(['R', 'a', 'z', 'b', 'c']);
    expect(rootOf(rooted, 'c')).toBe('a');
    expect(isKindOf(rooted, 'c', 'R')).toBe(true);
  });
  it('lets a type and its subtypes switch off a base relationship type, and only at its root end (1.24)', () => {
    const rooted = [
      { id: 'a', parentTypeId: null, rootTypeId: 'R', rootExcludes: ['rel'] },
      { id: 'b', parentTypeId: 'a', rootTypeId: 'R' },
      { id: 'z', parentTypeId: null, rootTypeId: 'R' },
    ];
    expect(rootExclusionsOf(rooted, 'b')).toEqual(new Set(['rel']));
    expect(endFits(rooted, 'b', 'R', 'rel')).toBe(false);
    expect(endFits(rooted, 'b', 'R', 'other')).toBe(true);
    expect(endFits(rooted, 'b', 'a', 'rel')).toBe(true);
    expect(endFits(rooted, 'z', 'R', 'rel')).toBe(true);
    expect(endFits(rooted, 'z', 'a', 'rel')).toBe(false);
    expect(familyAtEnd(rooted, 'R', 'rel')).toEqual(['R', 'z']);
    const m = { objectTypes: rooted, relationshipTypes: [{ id: 'rel', sourceTypeId: 'R', targetTypeId: 'R', containment: true }] };
    expect(canContain(m, 'z', 'z')).toBe(true);
    expect(canContain(m, 'z', 'b')).toBe(false);
    expect(canContain(m, 'a', 'z')).toBe(false);
  });
  it('survives a broken chain and a loop', () => {
    expect(lineageOf([{ id: 'x', parentTypeId: 'gone' }], 'x')).toEqual(['x', 'gone']);
    expect(lineageOf([{ id: 'x', parentTypeId: 'y' }, { id: 'y', parentTypeId: 'x' }], 'x')).toEqual(['x', 'y']);
  });
});

describe('relationshipTypeReach (4.3)', () => {
  const types = [{ id: 'App', parentTypeId: null }, { id: 'Saas', parentTypeId: 'App' }, { id: 'Tech', parentTypeId: null }, { id: 'Cap', parentTypeId: null }];
  const runsOn = { sourceTypeId: 'App', targetTypeId: 'Tech' };
  const reach = (ticked: string[], match: 'either' | 'both') => relationshipTypeReach(types, runsOn, new Set(ticked), match);

  it('needs one ticked end by default', () => {
    expect(reach(['Tech'], 'either')).toBe('all');
    expect(reach(['App', 'Saas'], 'either')).toBe('all');
    expect(reach(['Saas'], 'either')).toBe('some');
    expect(reach(['Cap'], 'either')).toBe('none');
  });

  it('needs both ends when asked', () => {
    expect(reach(['Tech'], 'both')).toBe('none');
    expect(reach(['App', 'Saas', 'Tech'], 'both')).toBe('all');
    expect(reach(['App', 'Tech'], 'both')).toBe('some');
  });
});

describe('CSV', () => {
  it('reads quotes, commas, line breaks and a byte order mark', () => {
    expect(parseCsv('\ufeffa,b\r\n"x,1","say ""hi""\nthere"\n\n3,\n')).toEqual([['a', 'b'], ['x,1', 'say "hi"\nthere'], ['3', '']]);
  });
  it('round-trips through the writer', () => {
    const row = ['plain', 'a,b', 'q"q', 'two\nlines', 5, null];
    expect(parseCsv(csvRow(row))).toEqual([['plain', 'a,b', 'q"q', 'two\nlines', '5', '']]);
  });
  it.each(['=1+1', '+1', '-1', '@x'])('stops %s running as a formula in a spreadsheet', (v) => {
    expect(csvCell(v)).toBe(`'${v}`);
  });
  it('leaves real negative numbers alone', () => {
    expect(csvCell(-5)).toBe('-5');
  });
});

describe('import values', () => {
  it('turns cells into what each attribute type stores', () => {
    expect(coerceAttributeValue({ type: 'number' }, ' 12 ')).toBe(12);
    expect(coerceAttributeValue({ type: 'number' }, 'x')).toBe('x');
    expect(coerceAttributeValue({ type: 'boolean' }, 'Yes')).toBe(true);
    expect(coerceAttributeValue({ type: 'multi_select' }, 'a; b;')).toEqual(['a', 'b']);
    expect(coerceAttributeValue({ type: 'text' }, '   ')).toBeNull();
    expect(coerceAttributeValue({ type: 'number' }, 7)).toBe(7);
  });
  it('2.8: links round-trip through a cell, and only http and https are links', () => {
    const links = [{ label: 'Repo', url: 'https://x.test/a' }, { label: '', url: 'https://y.test' }];
    expect(parseLinksCell(linksCell(links))).toEqual(links);
    expect(objectLink.safeParse({ url: 'javascript:alert(1)' }).success).toBe(false);
    expect(objectLink.safeParse({ url: 'https://x.test' }).success).toBe(true);
  });
});

describe('LeanIX rules (12.9, 15.6)', () => {
  it('keeps only the scheme and host of an address, however it was copied', () => {
    expect(normaliseLeanixUrl('acme.leanix.net')).toBe('https://acme.leanix.net');
    expect(normaliseLeanixUrl(' https://acme.leanix.net/acme/dashboard?x=1 ')).toBe('https://acme.leanix.net');
    expect(normaliseLeanixUrl('ftp://acme.leanix.net')).toBeNull();
    expect(normaliseLeanixUrl('')).toBeNull();
  });
  it('finds the LeanIX v4 model suitable, and says what any other metamodel lacks', () => {
    const named = (t: { name: string; attributes?: { key?: string | undefined; type: string }[] | undefined }) => ({ name: t.name, attributes: (t.attributes ?? []).map((a) => ({ key: a.key!, type: a.type })) });
    // The model puts both attributes on the root type (1.23), which every fact sheet type inherits.
    const doc = model('leanix-v4');
    const rootAttributes = named({ name: 'root', attributes: doc.root!.attributes }).attributes;
    const leanix = doc.objectTypes.map(named).map((t) => ({ ...t, attributes: [...rootAttributes, ...t.attributes] }));
    expect(leanixMetamodelGaps({ objectTypes: leanix as never })).toEqual({ missingTypes: [], missingAttributes: [] });
    expect(doc.objectTypes.every((t) => t.attributes.length === 0)).toBe(true);
    const basics = model('enterprise-basics').objectTypes.map(named);
    expect(leanixMetamodelGaps({ objectTypes: basics as never }).missingTypes).toContain('IT Component');
  });
});

describe('connectableTypeIds (3.22)', () => {
  const types = [
    { id: 'app', parentTypeId: null }, { id: 'saas', parentTypeId: 'app' },
    { id: 'tech', parentTypeId: null }, { id: 'db', parentTypeId: 'tech' },
    { id: 'org', parentTypeId: null }, { id: 'site', parentTypeId: null },
  ];
  const m = {
    objectTypes: types,
    relationshipTypes: [
      { id: 'runs', sourceTypeId: 'app', targetTypeId: 'tech' },
      { id: 'uses', sourceTypeId: 'org', targetTypeId: 'app' },
      { id: 'at', sourceTypeId: 'app', targetTypeId: 'site' },
    ],
  };
  const diagram = { objectTypeIds: ['app', 'tech', 'org'] };
  it('follows relationships in either direction, with subtypes at both ends', () => {
    expect([...connectableTypeIds(m, diagram, 'app')].sort()).toEqual(['db', 'org', 'tech']);
    expect([...connectableTypeIds(m, diagram, 'saas')].sort()).toEqual(['db', 'org', 'tech']);
    expect([...connectableTypeIds(m, diagram, 'db')].sort()).toEqual(['app', 'saas']);
  });
  it("leaves out types the diagram doesn't have", () => {
    expect(connectableTypeIds(m, diagram, 'app').has('site')).toBe(false);
    expect([...connectableTypeIds(m, { objectTypeIds: ['app', 'site'] }, 'tech')]).toEqual(['app', 'saas']);
  });
  it('1.9: counts relationships only between types the diagram allows, with subtypes at either end', () => {
    const ids = (objectTypeIds: string[]) => relationshipTypesBetweenAllowed(m, { objectTypeIds }).map((r) => r.id).sort();
    expect(ids(['app', 'tech', 'org'])).toEqual(['runs', 'uses']);
    expect(ids(['app', 'tech'])).toEqual(['runs']);
    expect(ids(['saas', 'db'])).toEqual(['runs']);
    expect(ids(['site'])).toEqual([]);
  });
});

describe('data model ends (1.19)', () => {
  it('reads each end, ignoring values that are not cardinalities', () => {
    expect(dataModelEnds({ source_cardinality: 'Exactly one', target_cardinality: 'One or many' })).toEqual({ source: 'Exactly one', target: 'One or many' });
    expect(dataModelEnds({ source_cardinality: 'Lots' })).toEqual({ source: null, target: null });
  });

  it('reads a relationship as a sentence from each end that is set', () => {
    const r = { name: 'places', inverseName: 'is placed by' };
    expect(dataModelSentences(r, 'Customer', 'Order', { source: 'Exactly one', target: 'Zero or many' })).toEqual([
      'Each Customer places zero or many Order',
      'Each Order is placed by exactly one Customer',
    ]);
    expect(dataModelSentences(r, 'Customer', 'Order', { source: null, target: null })).toEqual([]);
  });

});

describe('1.20: connector types', () => {
  const m = {
    objectTypes: [
      { id: 'app', parentTypeId: null, name: 'Application', connector: null },
      { id: 'if', parentTypeId: null, name: 'Interface', connector: { providerRelationshipTypeId: 'provides', consumerRelationshipTypeId: 'consumes' } },
      { id: 'api', parentTypeId: 'if', name: 'API', connector: null },
      { id: 'data', parentTypeId: null, name: 'Data Object', connector: null },
    ],
    relationshipTypes: [
      { id: 'provides', sourceTypeId: 'app', targetTypeId: 'if', cardinality: 'one_to_many' as const },
      { id: 'consumes', sourceTypeId: 'app', targetTypeId: 'if', cardinality: 'many_to_many' as const },
      { id: 'transfers', sourceTypeId: 'if', targetTypeId: 'data', cardinality: 'many_to_many' as const },
    ],
  };

  it('resolves each end, and subtypes inherit it', () => {
    const c = connectorOf(m, 'api')!;
    expect(c.ownerTypeId).toBe('if');
    expect(c.provider).toEqual({ relationshipTypeId: 'provides', connectorIsSource: false, endTypeId: 'app' });
    expect(connectorOf(m, 'app')).toBeNull();
  });

  it('refuses a provider end that allows several providers, and a subtype setting its own under its parent', () => {
    expect(connectorIssues(m, 'if', { providerRelationshipTypeId: 'consumes', consumerRelationshipTypeId: 'provides' })[0]).toContain('only one provider');
    expect(connectorIssues(m, 'if', { providerRelationshipTypeId: 'provides', consumerRelationshipTypeId: 'consumes' })).toEqual([]);
    expect(connectorIssues(m, 'api', { providerRelationshipTypeId: 'provides', consumerRelationshipTypeId: 'consumes' })[0]).toContain('inherited from Interface');
  });

  it('2.18: stands for a derived relationship between its two ends, found by its type id', () => {
    expect(relationshipTypeOf(m, 'if')).toMatchObject({ name: 'connects via Interface to', sourceTypeId: 'app', targetTypeId: 'app', derived: true });
    expect(relationshipTypeOf(m, 'transfers')).toMatchObject({ id: 'transfers' });
  });

  it('3.24: is offered between two applications only where the diagram type allows it', () => {
    expect(connectorChoices(m, { objectTypeIds: ['app', 'if'] }, 'app', 'app').map((c) => c.creatableTypeIds)).toEqual([['if', 'api']]);
    expect(connectorChoices(m, { objectTypeIds: ['app'] }, 'app', 'app')).toEqual([]);
    expect([...connectorReachableTypeIds(m, { objectTypeIds: ['app', 'if'] }, 'app')]).toEqual(['app']);
  });

  it('is named in a metamodel document, and the LeanIX v4 model draws Interface this way', () => {
    const doc = model('leanix-v4');
    expect(doc.objectTypes.find((t) => t.name === 'Interface')?.connector).toEqual({ provider: 'provides', consumer: 'consumes' });
    const broken = metamodelDocument.safeParse({ ...doc, objectTypes: doc.objectTypes.map((t) => (t.name === 'Interface' ? { ...t, connector: { provider: 'nothing', consumer: 'consumes' } } : t)) });
    expect(broken.success).toBe(false);
  });
});

describe('3.30: hierarchy diagrams', () => {
  const types = [{ id: 'app', parentTypeId: null }, { id: 'saas', parentTypeId: 'app' }, { id: 'tech', parentTypeId: null }];
  const m = {
    objectTypes: types,
    relationshipTypes: [
      { id: 'parent', sourceTypeId: 'app', targetTypeId: 'app', containment: true },
      { id: 'sub', sourceTypeId: 'app', targetTypeId: 'saas', containment: true },
      { id: 'off', sourceTypeId: 'app', targetTypeId: 'app', containment: false },
      { id: 'runs', sourceTypeId: 'app', targetTypeId: 'tech', containment: true },
    ],
  };

  it('offers only containment types that join a type to itself or its subtypes, within the diagram type', () => {
    expect(hierarchicalRelationshipTypes(m, { objectTypeIds: ['app', 'tech'] }).map((r) => r.id)).toEqual(['parent', 'sub']);
    expect(hierarchicalRelationshipTypes(m, { objectTypeIds: ['tech'] })).toEqual([]);
  });

  it('a root can be anything at the parent end that the diagram type allows', () => {
    const sub = m.relationshipTypes[1]!;
    expect([...hierarchyRootTypeIds(m, { objectTypeIds: ['app'] }, sub, true)]).toEqual(['app', 'saas']);
    expect([...hierarchyRootTypeIds(m, { objectTypeIds: ['app'] }, sub, false)]).toEqual(['saas']);
  });

  /** Relationships as parent>child pairs, in the order given. */
  const tree = (pairs: string[], types: Record<string, string> = {}) => async (parents: string[]): Promise<HierarchyChild[]> =>
    pairs.map((p) => p.split('>') as [string, string])
      .filter(([a]) => parents.includes(a))
      .map(([parentId, childId]) => ({ relationshipId: `${parentId}-${childId}`, parentId, childId, childTypeId: types[childId] ?? 'app' }));
  const any = () => true;

  it('goes as deep as asked and no further', async () => {
    const pairs = ['a>b', 'b>c', 'c>d'];
    expect((await walkHierarchy(['a'], 1, tree(pairs), any)).cards).toEqual(['a', 'b']);
    const deeper = await walkHierarchy(['a'], 2, tree(pairs), any);
    expect(deeper.cards).toEqual(['a', 'b', 'c']);
    expect(deeper.links).toEqual({ b: { parentId: 'a', relationshipId: 'a-b' }, c: { parentId: 'b', relationshipId: 'b-c' } });
  });

  it('ends a cycle, and an object related to itself', async () => {
    const plan = await walkHierarchy(['a'], 10, tree(['a>a', 'a>b', 'b>c', 'c>a']), any);
    expect(plan.cards).toEqual(['a', 'b', 'c']);
    expect(plan.links.a).toBeUndefined();
  });

  it('draws an object with several parents once, under the shallowest', async () => {
    const plan = await walkHierarchy(['a'], 3, tree(['a>b', 'b>x', 'a>x']), any);
    expect(plan.cards).toEqual(['a', 'b', 'x']);
    expect(plan.links.x!.parentId).toBe('a');
  });

  it('breaks a tie between parents at the same depth by the order given', async () => {
    const plan = await walkHierarchy(['a', 'b'], 1, tree(['a>x', 'b>x']), any);
    expect(plan.links.x!.parentId).toBe('a');
  });

  it('keeps a root at the top level even beneath another root', async () => {
    const plan = await walkHierarchy(['a', 'b'], 2, tree(['a>b', 'b>c']), any);
    expect(plan.links.b).toBeUndefined();
    expect(plan.links.c!.parentId).toBe('b');
  });

  it('leaves out a type that cannot be drawn, and what lies beneath it', async () => {
    const plan = await walkHierarchy(['a'], 3, tree(['a>t', 't>b', 'a>c'], { t: 'tech' }), (t) => t === 'app');
    expect(plan.cards).toEqual(['a', 'c']);
    expect(plan.leftOut).toBe(1);
  });

  it('says when there are too many, and stops looking', async () => {
    let calls = 0;
    const wide = async (parents: string[]) => {
      calls += 1;
      return parents.flatMap((p) => ['1', '2', '3'].map((n) => ({ relationshipId: p + n, parentId: p, childId: p + n, childTypeId: 'app' })));
    };
    const plan = await walkHierarchy(['r'], 10, wide, any, 5);
    expect(plan.tooLarge).toBe(true);
    expect(calls).toBe(2);
  });

  it('places cards so that none overlap when containment is off (3.8)', () => {
    const links = Object.fromEntries(['b', 'c', 'd', 'e'].map((k) => [k, { parentId: k < 'd' ? 'a' : 'b', relationshipId: k }]));
    const at = hierarchyPositions(['a', 'z', 'b', 'c', 'd', 'e'], links);
    const cards = [...at.values()];
    expect(cards).toHaveLength(6);
    cards.forEach((p, i) => cards.slice(i + 1).forEach((q) => {
      expect(Math.abs(p.x - q.x) >= 220 || Math.abs(p.y - q.y) >= 100).toBe(true);
    }));
  });

  it('nests by the diagram on a hierarchy diagram, and by the object elsewhere', () => {
    const object = { id: 'c', parentId: 'model' };
    expect(drawnParentId({}, object)).toBe('model');
    expect(drawnParentId({ hierarchy: {} }, object)).toBeNull();
    expect(drawnParentId({ hierarchy: { c: { parentId: 'drawn', relationshipId: 'r' } } }, object)).toBe('drawn');
  });

  it('refuses settings that would draw a card inside itself', () => {
    const a = '00000000-0000-4000-8000-00000000000a';
    const b = '00000000-0000-4000-8000-00000000000b';
    const r = '00000000-0000-4000-8000-00000000000c';
    expect(diagramSettings.safeParse({ hierarchy: { [a]: { parentId: b, relationshipId: r } } }).success).toBe(true);
    expect(diagramSettings.safeParse({ hierarchy: { [a]: { parentId: b, relationshipId: r }, [b]: { parentId: a, relationshipId: r } } }).success).toBe(false);
    expect(diagramSettings.safeParse({ hierarchy: { [a]: { parentId: a, relationshipId: r } } }).success).toBe(false);
  });
});

describe('subject diagrams (3.31)', () => {
  const containment = (id: string) => id !== 'uses';
  const parents: Record<string, string | null> = { web: 'shop', back: 'shop', owner: null, shop: 'group', group: null };
  const parentOf = (id: string) => parents[id] ?? null;
  const shop = { id: 'shop', parentId: 'group' };

  it('takes the subject as the parent at the source end, unless the other is its own parent, and at the target end only if nesting said so', () => {
    const rels = [
      { relationshipTypeId: 'contains', sourceId: 'shop', targetId: 'web' },
      // Written child first, but nesting set its parent to the subject, so it is a child.
      { relationshipTypeId: 'is part of', sourceId: 'back', targetId: 'shop' },
      // The subject's own parent, joined by containment from either end, is not a child.
      { relationshipTypeId: 'contains', sourceId: 'group', targetId: 'shop' },
      { relationshipTypeId: 'contains', sourceId: 'shop', targetId: 'group' },
      // Not containment, so a neighbour, not a child.
      { relationshipTypeId: 'uses', sourceId: 'shop', targetId: 'owner' },
      // Containment ending at the subject from something it does not hold.
      { relationshipTypeId: 'is part of', sourceId: 'owner', targetId: 'shop' },
    ];
    expect([...subjectChildIds(shop, rels, parentOf, containment)].sort()).toEqual(['back', 'web']);
  });

  it('draws the subject at the top level and its children inside it, whatever their parent field says', () => {
    const subject = { id: 'shop', children: new Set(['web']) };
    expect(drawnParentId({}, { id: 'shop', parentId: 'group' }, subject)).toBeNull();
    expect(drawnParentId({}, { id: 'web', parentId: null }, subject)).toBe('shop');
    // Its parent field names the subject, but no relationship makes it a child, so it stays outside.
    expect(drawnParentId({}, { id: 'stray', parentId: 'shop' }, subject)).toBeNull();
    expect(drawnParentId({}, { id: 'deep', parentId: 'web' }, subject)).toBe('web');
  });

  it('sizes a boundary for its children, lays them inside, and places neighbours round it without overlapping', () => {
    const size = boundarySize(4);
    const box = { x: 100, y: 100, ...size };
    const inside = insideBox(box, 4);
    for (const p of inside) expect(centreWithin({ ...p, width: 220, height: 100 }, box)).toBe(true);
    expect(drawnBoundary({ id: 's', ...box }, inside.map((p, i) => ({ id: `c${i}`, ...p, width: 220, height: 100 })), {}).height).toBeGreaterThanOrEqual(size.height);

    const taken = [{ x: box.x - 340, y: box.y, width: 220, height: 100 }];
    const around = aroundBox(box, 12, taken);
    expect(around).toHaveLength(12);
    const cards = [...around.map((p) => ({ ...p, width: 220, height: 100 })), ...taken];
    for (const p of around) expect(centreWithin({ ...p, width: 220, height: 100 }, box)).toBe(false);
    cards.forEach((p, i) => cards.slice(i + 1).forEach((q) => {
      expect(p.x < q.x + q.width && p.x + p.width > q.x && p.y < q.y + q.height && p.y + p.height > q.y).toBe(false);
    }));
  });
});

describe('reviews against sources (14.10, 14.13, 14.16, 14.18)', () => {
  const object = '00000000-0000-4000-8000-000000000001';
  const type = '00000000-0000-4000-8000-000000000002';
  it('a fingerprint ignores how a name is written and the order of a value\'s keys, so agreeing sources make one finding', async () => {
    const { fingerprintOf } = await import('./reviews.js');
    const a = fingerprintOf('missing_object', object, { objectTypeId: type, name: 'Orders API', attributes: {}, relationships: [] });
    const b = fingerprintOf('missing_object', object, { objectTypeId: type, name: ' orders api ', attributes: { x: 1 }, relationships: [] });
    expect(a).toBe(b);
    const v1 = fingerprintOf('attribute_mismatch', object, { attributeKey: 'owner', value: { a: 1, b: 2 } });
    const v2 = fingerprintOf('attribute_mismatch', object, { attributeKey: 'owner', value: { b: 2, a: 1 } });
    expect(v1).toBe(v2);
    expect(fingerprintOf('attribute_mismatch', object, { attributeKey: 'owner', value: 'x' })).not.toBe(v1);
    expect(fingerprintOf('attribute_mismatch', object, { attributeKey: null, value: 's' })).toContain('$status');
  });

  it('reads built-in guidance and review templates in their skill-like form', async () => {
    const { SOURCE_GUIDANCE_TEMPLATES, REVIEW_TEMPLATES, parsePlaybook } = await import('./reviews.js');
    expect(SOURCE_GUIDANCE_TEMPLATES.map((t) => t.name)).toEqual(['GitHub', 'GitLab', 'Confluence', 'ServiceNow']);
    expect(REVIEW_TEMPLATES.map((t) => t.name)).toEqual(['Interfaces from a repository', 'Owner and lifecycle from a CMDB']);
    for (const t of [...SOURCE_GUIDANCE_TEMPLATES, ...REVIEW_TEMPLATES]) {
      expect(t.body).not.toContain('---');
      expect(t.description.length).toBeGreaterThan(10);
    }
    expect(parsePlaybook('x', 'No header')).toMatchObject({ name: 'x', body: 'No header' });
  });

  it('costs a call from prices per million tokens, and a review needs types, sources and words', async () => {
    const { costOf, reviewInput, runCreate } = await import('./reviews.js');
    expect(costOf({ input: 1_000_000, output: 100_000 }, { inputPrice: 4, outputPrice: 20 })).toBe(6);
    expect(reviewInput.safeParse({ name: 'R', objectTypeIds: [], sourceIds: [type], kinds: ['missing_object'], instructions: 'x' }).success).toBe(false);
    expect(reviewInput.safeParse({ name: 'R', objectTypeIds: [type], sourceIds: [type], kinds: ['conflict'], instructions: 'x' }).success).toBe(false);
    expect(runCreate.safeParse({ reviewId: type, objectIds: [object], objectTypeId: type }).success).toBe(false);
    expect(runCreate.safeParse({ dryRun: true, definition: { objectTypeIds: [type], sourceIds: [type], kinds: ['missing_object'], instructions: 'x' }, objectIds: Array(6).fill(object) }).success).toBe(false);
  });
});

describe('planMerge (1.16)', () => {
  const current = metamodelDocument.parse({
    schemaVersion: 1,
    root: { name: 'Object', attributes: [{ name: 'Description', type: 'text' }] },
    objectTypes: [{ name: 'Person', pluralName: 'People' }],
    relationshipTypes: [{ name: 'is owned by', inverseName: 'owns', source: 'Object', target: 'Person', containment: false }],
  });
  it('matches the root whatever the file calls it, and what names it', () => {
    const file = metamodelDocument.parse({
      schemaVersion: 1,
      root: { name: 'Element', attributes: [{ name: 'description', type: 'text' }, { name: 'Link', type: 'url' }] },
      objectTypes: [{ name: 'person', pluralName: 'People', excludes: { attributes: ['description'] } }],
      relationshipTypes: [{ name: 'Is Owned By', inverseName: 'owns', source: 'Element', target: 'person' }],
    });
    const plan = planMerge(current as Parameters<typeof planMerge>[0], file);
    expect(plan.changes).toEqual([
      { kind: 'root', action: 'update', name: 'Object', fields: ['name'] },
      { kind: 'attribute', action: 'add', name: 'Link', owner: 'Object', fields: [] },
      { kind: 'objectType', action: 'update', name: 'Person', fields: ['excludes'] },
    ]);
    // The attribute and the relationship type match, and containment left out stays as it is.
    expect(plan.unchanged).toBe(2);
  });
  it('lists nothing for a file that matches', () => {
    expect(planMerge(current as Parameters<typeof planMerge>[0], current)).toEqual({ changes: [], unchanged: 4 });
  });
});

describe('matrices (3.14)', () => {
  const types = [{ id: 'app', parentTypeId: null }, { id: 'saas', parentTypeId: 'app' }, { id: 'cap', parentTypeId: null }];
  const rel = (id: string, sourceTypeId: string, targetTypeId: string) => ({ id, sourceTypeId, targetTypeId });
  const found = (axes: { rowTypeId: string; columnTypeId: string }, ...r: ReturnType<typeof rel>[]) => matrixOptions(types, r, axes).map((o) => `${o.type.id} ${o.from}`);
  it('finds relationships defined on an axis type, its subtypes and its ancestors', () => {
    expect(found({ rowTypeId: 'app', columnTypeId: 'cap' }, rel('a', 'app', 'cap'), rel('s', 'saas', 'cap'), rel('b', 'cap', 'saas'), rel('x', 'app', 'app'))).toEqual(['a row', 's row', 'b column']);
    expect(found({ rowTypeId: 'saas', columnTypeId: 'cap' }, rel('a', 'app', 'cap'))).toEqual(['a row']);
  });
  it('reads one way round where the axes are the same type, and both where they only overlap', () => {
    expect(found({ rowTypeId: 'app', columnTypeId: 'app' }, rel('x', 'app', 'app'))).toEqual(['x row']);
    expect(found({ rowTypeId: 'app', columnTypeId: 'saas' }, rel('x', 'app', 'app'))).toEqual(['x row', 'x column']);
  });
  it('offers a relationship only in the cells whose objects fit it', () => {
    const axes = { rowTypeId: 'app', columnTypeId: 'cap' };
    const option = { type: rel('s', 'saas', 'cap'), from: 'row' as const };
    expect(matrixOptionFits(types, axes, option, 'saas', 'cap')).toBe(true);
    expect(matrixOptionFits(types, axes, option, 'app', 'cap')).toBe(false);
    // From a SaaS column to a SaaS row reads from the row in the mirrored cell instead.
    const overlap = { rowTypeId: 'app', columnTypeId: 'saas' };
    const back = { type: rel('x', 'app', 'app'), from: 'column' as const };
    expect(matrixOptionFits(types, overlap, back, 'app', 'saas')).toBe(true);
    expect(matrixOptionFits(types, overlap, back, 'saas', 'saas')).toBe(false);
  });
  it('gives a relationship the same cell whatever else is on show', () => {
    const members = (ids: string[]) => new Map(ids.map((id) => [id, { objectTypeId: 'app', cell: id }]));
    const cellOf = (rows: string[], columns: string[]) => matrixCellOf(types, { rowTypeId: 'app', columnTypeId: 'app' }, members(rows), members(columns))('1', '2');
    expect(cellOf(['1', '2'], ['1', '2'])).toEqual({ rowId: '1', columnId: '2', from: 'row' });
    expect(cellOf(['2'], ['1'])).toBeNull();
  });
  it('shows every relationship when none of those chosen are left', () => {
    const options = matrixOptions(types, [rel('a', 'app', 'cap'), rel('s', 'saas', 'cap')], { rowTypeId: 'app', columnTypeId: 'cap' });
    expect(shownMatrixOptions(options, ['s']).map((o) => o.type.id)).toEqual(['s']);
    expect(shownMatrixOptions(options, ['gone'])).toHaveLength(2);
  });
  it('lets cells show an attribute only of the one relationship type on show, and not a derived one (3.44)', () => {
    const both = matrixOptions(types, [rel('a', 'app', 'cap'), rel('s', 'saas', 'cap')], { rowTypeId: 'app', columnTypeId: 'cap' });
    expect(matrixCellAttributeType(both)).toBeNull();
    expect(matrixCellAttributeType(shownMatrixOptions(both, ['s']))).toBe('s');
    // One type read both ways is still one type.
    expect(matrixCellAttributeType([{ type: { id: 'x' } }, { type: { id: 'x' } }])).toBe('x');
    expect(matrixCellAttributeType([{ type: { id: 'via', derived: true } }])).toBeNull();
    expect(matrixCellAttributeType([])).toBeNull();
  });
});

describe('rolling up a matrix axis (3.42)', () => {
  const e = (parentId: string, childId: string) => ({ parentId, childId });
  const show = (f: ReturnType<typeof matrixForest>, depth: number, toggled: string[] = [], matches: string[] | null = null) =>
    matrixTreeItems(f, { depth, toggled }, matches && new Set(matches)).map((i) => `${'.'.repeat(i.depth)}${i.id}${i.expanded ? '-' : i.children ? '+' : ''}`);
  const forest = matrixForest(['a', 'a1', 'a2', 'a2x', 'b', 'b1'], [e('a', 'a2'), e('a', 'a1'), e('a2', 'a2x'), e('b', 'b1')]);
  it('opens to a depth, less or more the parents toggled', () => {
    expect(show(forest, 0)).toEqual(['a+', 'b+']);
    expect(show(forest, 1)).toEqual(['a-', '.a1', '.a2+', 'b-', '.b1']);
    expect(show(forest, 1, ['b', 'a2'])).toEqual(['a-', '.a1', '.a2-', '..a2x', 'b+']);
    expect(forest.levels).toBe(3);
  });
  it('filters to matches, what holds them, and what is beneath them', () => {
    expect(show(forest, 0, [], ['a2x'])).toEqual(['a-', '.a2-', '..a2x']);
    expect(show(forest, 0, ['b'], ['b'])).toEqual(['b-', '.b1']);
  });
  it('places each object once, under its shallowest parent and then the first by name', () => {
    const f = matrixForest(['p', 'q', 'q1', 'x', 'y'], [e('q', 'q1'), e('q1', 'x'), e('p', 'x'), e('q', 'y'), e('p', 'y')]);
    expect(f.parentOf.get('x')).toBe('p');
    expect(f.parentOf.get('y')).toBe('p');
    expect(matrixMembers(f, 'q')).toEqual(['q', 'q1']);
  });
  it('keeps objects that only a cycle holds', () => {
    expect(show(matrixForest(['m', 'n', 'z'], [e('m', 'n'), e('n', 'm')]), 5)).toEqual(['m-', '.n', 'z']);
  });
});

describe('calculated attributes (1.28)', () => {
  const type = (id: string, parentTypeId: string | null, attributes: AttributeDef[] = [], statuses: { id: string; name: string }[] = []) => ({ id, name: id, parentTypeId, attributes, statuses });
  const amount = def({ id: 'value', name: 'Value', type: 'number', unit: '£' });
  const m = {
    objectTypes: [type('Initiative', null), type('Programme', 'Initiative'), type('Benefit', null, [amount, def({ id: 'due', type: 'date' }), def({ id: 'note' })], [{ id: 'live', name: 'Live' }])],
    relationshipTypes: [
      { id: 'delivers', name: 'delivers', sourceTypeId: 'Initiative', targetTypeId: 'Benefit' },
      { id: 'follows', name: 'follows', sourceTypeId: 'Initiative', targetTypeId: 'Initiative' },
    ],
  };
  const delivers = { relationshipTypeId: 'delivers', direction: 'outgoing' } as const;
  it('1.28: offers a type and its subtypes only the ways a relationship can be followed from them', () => {
    const ways = (id: string) => calculationSteps(m, id).map((s) => `${s.relationshipTypeId} ${s.direction}`);
    expect(ways('Initiative')).toEqual(['delivers outgoing', 'follows outgoing', 'follows incoming', 'follows either']);
    expect(ways('Programme')).toEqual(ways('Initiative'));
    expect(ways('Benefit')).toEqual(['delivers incoming']);
  });
  it('1.28: offers only the attributes a function can use, and the statuses of what is reached', () => {
    const ids = (fn: 'count' | 'sum' | 'highest') => calculationAttributes(m, delivers, fn).map((a) => a.id);
    expect([ids('count'), ids('sum'), ids('highest')]).toEqual([[], ['value'], ['value', 'due']]);
    expect(calculationStatuses(m, delivers)).toEqual([{ id: 'live', name: 'Live' }]);
    expect(calculationIssues(m, 'Initiative', { path: [delivers], function: 'sum', attributeId: 'value', statusIds: ['live'], where: null })).toEqual([]);
    expect(calculationIssues(m, 'Initiative', { path: [delivers], function: 'sum', attributeId: 'due', statusIds: [], where: null })).toHaveLength(1);
  });
  it('1.28: refuses a value for one, leaves it out of what is entered, and accepts a form that sends none', () => {
    const total = def({ key: 'total', name: 'Total', type: 'calculated', calculation: { path: [delivers], function: 'sum', attributeId: 'value', statusIds: [], where: null } });
    expect(validateAttributes([total], { total: 5 }).errors).toHaveLength(1);
    expect(validateAttributes([total], { total: null })).toMatchObject({ errors: [], values: {} });
    expect(storedAttributes([amount, total])).toEqual([amount]);
  });
});
