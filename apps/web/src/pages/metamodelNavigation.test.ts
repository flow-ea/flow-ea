import type { Metamodel } from '@flow-ea/shared';
import { describe, expect, it } from 'vitest';
import { diagramTypesOf, DIAGRAM_TYPES, FILES, relationshipChoices, relationshipsOf, resolveSelection, treeHas, typesInHierarchy, typesLeadingToMatches, typeTree } from './metamodelNavigation';

const type = (id: string, parentTypeId: string | null = null, more = {}) => ({ id, name: id, parentTypeId, attributes: [], statuses: [], ...more });
const rel = (id: string, sourceTypeId: string, targetTypeId: string, cardinality = 'many_to_many') => ({ id, name: `${id} verb`, inverseName: `${id} inverse`, sourceTypeId, targetTypeId, cardinality, attributes: [{ id: `${id}-attr` }] });
const m = {
  objectTypes: [
    type('Zebra'),
    type('App', null, { attributes: [{ id: 'own-attr', inheritedFrom: null }], statuses: [{ id: 'own-status', inheritedFrom: null }] }),
    type('Micro', 'App', { attributes: [{ id: 'own-attr', inheritedFrom: 'App' }], statuses: [{ id: 'own-status', inheritedFrom: 'App' }] }),
    type('Edge', 'Micro'),
    type('Tech'),
  ],
  relationshipTypes: [rel('runs', 'App', 'Tech', 'one_to_many'), rel('owns', 'Zebra', 'Micro'), rel('calls', 'Micro', 'Micro')],
  diagramTypes: [{ id: 'landscape', name: 'Landscape', objectTypeIds: ['App'] }, { id: 'other', name: 'Other', objectTypeIds: ['Tech'] }],
} as unknown as Metamodel;

describe('1.18: where a link into the metamodel lands', () => {
  const on = (typeId: string, focusId: string | null = null, relationshipId: string | null = null) => ({ view: 'type', typeId, focusId, relationshipId });
  it('opens the type that an item belongs to', () => {
    expect(resolveSelection(m, '#Micro')).toEqual(on('Micro'));
    expect(resolveSelection(m, '#own-attr')).toEqual(on('App', 'own-attr'));
    expect(resolveSelection(m, '#own-status')).toEqual(on('App', 'own-status'));
    expect(resolveSelection(m, '#runs')).toEqual(on('App', 'runs', 'runs'));
    expect(resolveSelection(m, '#runs-attr')).toEqual(on('App', 'runs-attr', 'runs'));
  });
  it('opens the views that are not a type', () => {
    expect(resolveSelection(m, '#landscape')).toEqual({ view: 'diagrams', focusId: 'landscape' });
    expect(resolveSelection(m, `#${DIAGRAM_TYPES}`)).toEqual({ view: 'diagrams', focusId: null });
    expect(resolveSelection(m, `#${FILES}`)).toEqual({ view: 'files' });
  });
  it('falls back to the first top-level type, or to import and export when there are none', () => {
    expect(resolveSelection(m, '')).toEqual(on('App'));
    expect(resolveSelection(m, '#gone')).toEqual(on('App'));
    expect(resolveSelection({ ...m, objectTypes: [] }, '')).toEqual({ view: 'files' });
  });
});

describe('1.18: the tree of types', () => {
  const names = (nodes: ReturnType<typeof typeTree>): unknown[] => nodes.map((n) => (n.children.length ? [n.type.name, names(n.children)] : n.type.name));
  it('nests subtypes at any depth, in name order', () => {
    expect(names(typeTree(m.objectTypes))).toEqual([['App', [['Micro', ['Edge']]]], 'Tech', 'Zebra']);
  });
  it('keeps the parents leading to a match, whatever its case', () => {
    expect(names(typeTree(m.objectTypes, ' eDGe '))).toEqual([['App', [['Micro', ['Edge']]]]]);
    expect(names(typeTree(m.objectTypes, 'tech'))).toEqual(['Tech']);
    expect(typeTree(m.objectTypes, 'nothing')).toEqual([]);
  });
  it('can tell whether a type is showing, at any depth', () => {
    expect(treeHas(typeTree(m.objectTypes, 'edge'), 'Micro')).toBe(true);
    expect(treeHas(typeTree(m.objectTypes, 'edge'), 'Tech')).toBe(false);
  });
});

describe('1.18: what a type shows', () => {
  it('reads relationships from its own point of view, including inherited ones', () => {
    const rows = relationshipsOf(m, 'Micro').map((r) => [r.relationship.id, r.direction, r.verb, r.otherTypeId, r.cardinality, r.inheritedFrom]);
    expect(rows).toEqual([
      ['calls', 'out', 'calls verb', 'Micro', 'many_to_many', null],
      ['owns', 'in', 'owns inverse', 'Zebra', 'many_to_many', null],
      ['runs', 'out', 'runs verb', 'Tech', 'one_to_many', 'App'],
    ]);
  });
  it('includes base relationship types from the root, leaving out those switched off unless asked (1.23, 1.24)', () => {
    const rooted = {
      ...m,
      root: type('Root'),
      objectTypes: m.objectTypes.map((t) => ({ ...t, rootTypeId: 'Root', rootExcludes: t.id === 'App' ? ['related'] : [] })),
      relationshipTypes: [...m.relationshipTypes, rel('related', 'Root', 'Root'), rel('owned', 'Root', 'Zebra')],
    } as unknown as Metamodel;
    const ids = (typeId: string, opts = {}) => relationshipsOf(rooted, typeId, opts).map((r) => [r.relationship.id, r.inheritedFrom, r.switchedOff]);
    expect(ids('Tech')).toEqual([['owned', 'Root', false], ['related', 'Root', false], ['runs', null, false]]);
    // Micro inherits App's switch.
    expect(ids('Micro').map(([id]) => id)).not.toContain('related');
    expect(ids('Micro', { switchedOff: true })).toContainEqual(['related', 'Root', true]);
    // Zebra stands at the root's end and at its own.
    expect(ids('Zebra')).toContainEqual(['owned', 'Root', false]);
    expect(relationshipChoices(rooted).find((c) => c.id === 'owned')?.label).toBe('Root owned verb Zebra');
    expect(resolveSelection(rooted, '#Root')).toEqual({ view: 'type', typeId: 'Root', focusId: null, relationshipId: null });
  });
  it('turns the cardinality round for a relationship arriving at the type', () => {
    expect(relationshipsOf(m, 'Tech')[0]).toMatchObject({ direction: 'in', cardinality: 'many_to_one' });
  });
  it('counts a diagram type that allows an ancestor', () => {
    expect(diagramTypesOf(m, 'Edge').map((d) => d.id)).toEqual(['landscape']);
    expect(diagramTypesOf(m, 'Zebra')).toEqual([]);
  });
});

describe('4.2, 4.3: the choices in the catalogue filters', () => {
  it('lists types in hierarchy order, each subtype beneath its parent', () => {
    expect(typesInHierarchy(m.objectTypes).map(({ type, depth }) => [type.id, depth])).toEqual([
      ['App', 0], ['Micro', 1], ['Edge', 2], ['Tech', 0], ['Zebra', 0],
    ]);
  });
  it('keeps a subtype whose parent is not in the list', () => {
    const permitted = m.objectTypes.filter((t) => t.id === 'Micro' || t.id === 'Tech');
    expect(typesInHierarchy(permitted).map(({ type, depth }) => [type.id, depth])).toEqual([['Micro', 0], ['Tech', 0]]);
  });
  it('tells apart relationship types that share a name by the types at each end', () => {
    const shared = {
      objectTypes: m.objectTypes,
      relationshipTypes: [{ id: 'b', name: 'uses', sourceTypeId: 'Zebra', targetTypeId: 'Tech' }, { id: 'a', name: 'uses', sourceTypeId: 'App', targetTypeId: 'Tech' }],
    } as unknown as Metamodel;
    expect(relationshipChoices(shared)).toEqual([{ id: 'a', label: 'App uses Tech' }, { id: 'b', label: 'Zebra uses Tech' }]);
  });
});

describe('typesLeadingToMatches', () => {
  const tree = typeTree(m.objectTypes as never);
  it('opens the parents of a matching subtype, however deep', () => {
    expect([...typesLeadingToMatches(tree, 'edge')].sort()).toEqual(['App', 'Micro']);
  });
  it('opens nothing for a top-level match or an empty search', () => {
    expect(typesLeadingToMatches(tree, 'zebra').size).toBe(0);
    expect(typesLeadingToMatches(tree, ' ').size).toBe(0);
  });
});
