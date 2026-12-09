import type { LeanixPreviewGroup, Metamodel } from '@flow-ea/shared';
import { describe, expect, it } from 'vitest';
import { allItems, filterTree, objectTree, relationshipTree, unavailableItems } from './leanixTree';

const type = (id: string, parentTypeId: string | null = null) => ({ id, name: id, colour: '#000000', parentTypeId, attributes: [], statuses: [] });
const m = {
  objectTypes: [type('Application'), type('SaaS app', 'Application'), type('Microservice', 'Application'), type('Capability'), type('Unused')],
  relationshipTypes: [
    { id: 'supports', name: 'supports', sourceTypeId: 'Application', targetTypeId: 'Capability' },
    { id: 'hosted', name: 'hosted', sourceTypeId: 'Microservice', targetTypeId: 'Capability' },
  ],
} as unknown as Metamodel;
const group = (id: string, ...labels: string[]): LeanixPreviewGroup => ({ id, label: id, items: labels.map((l) => ({ id: l, label: l })) });

describe('12.10: the choice follows the type hierarchy', () => {
  it('puts subtypes under their type, gives its own fact sheets a row, and drops types with nothing', () => {
    const tree = objectTree(m, [group('Application', 'Plain'), group('SaaS app', 'Salesforce'), group('Capability', 'Sales')]);
    expect(tree.map((n) => n.label)).toEqual(['Application', 'Capability']);
    expect(tree[0]!.children.map((n) => n.label)).toEqual(['SaaS app', 'Application with no subtype']);
    expect(allItems(tree[0]!).map((i) => i.id)).toEqual(['Salesforce', 'Plain']);
  });

  it('needs no extra row for a type with no subtypes in use', () => {
    const tree = objectTree(m, [group('Application', 'Plain')]);
    expect(tree[0]).toMatchObject({ label: 'Application', children: [] });
    expect(tree[0]!.items.map((i) => i.id)).toEqual(['Plain']);
  });

  it('puts relationship types under the top-level type they start from, and nesting last', () => {
    const tree = relationshipTree(m, [
      { id: 'hierarchy', label: 'Inside a parent', items: [] },
      { id: 'hosted', label: 'Microservice hosted Capability', items: [] },
      { id: 'supports', label: 'Application supports Capability', items: [] },
    ]);
    expect(tree.map((n) => n.label)).toEqual(['Application', 'Inside a parent']);
    expect(tree[0]!.children.map((n) => [n.label, n.fullLabel])).toEqual([
      ['Microservice hosted Capability', 'Microservice hosted Capability'],
      ['supports Capability', 'Application supports Capability'],
    ]);
  });

  it('finds items, and keeps the way down to them', () => {
    const tree = objectTree(m, [group('Application', 'Plain'), group('SaaS app', 'Salesforce', 'Slack'), group('Capability', 'Sales')]);
    const found = filterTree(tree, 'slack');
    expect(found.map((n) => n.label)).toEqual(['Application']);
    expect(allItems(found[0]!).map((i) => i.id)).toEqual(['Slack']);
    expect(allItems(filterTree(tree, 'saas')[0]!).map((i) => i.id)).toEqual(['Salesforce', 'Slack']);
    expect(filterTree(tree, 'nothing')).toEqual([]);
  });

  it('says which object types a relationship is waiting for', () => {
    const objects = [group('Application', 'a'), group('Capability', 'c')];
    const relationships: LeanixPreviewGroup[] = [{ id: 'r', label: 'r', items: [{ id: 'r1', label: 'r1', ends: ['a', 'c'] }] }];
    expect(unavailableItems(relationships, objects, new Set()).size).toBe(0);
    expect(unavailableItems(relationships, objects, new Set(['c'])).get('r1')).toEqual(['Capability']);
  });
});
