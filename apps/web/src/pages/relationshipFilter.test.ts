import type { Metamodel, ObjectType, RelationshipType } from '@flow-ea/shared';
import { describe, expect, it } from 'vitest';
import { ALL_TYPES, onlyType } from './catalogueTypes';
import { excludedFromParams, listedRelationships, relationshipParams } from './relationshipFilter';

const type = (id: string, parentTypeId: string | null = null) => ({ id, name: id, parentTypeId }) as ObjectType;
const rel = (id: string, sourceTypeId: string, targetTypeId: string) => ({ id, name: id, sourceTypeId, targetTypeId }) as RelationshipType;
const objectTypes = [type('App'), type('Saas', 'App'), type('Tech'), type('Cap')];
const m: Pick<Metamodel, 'objectTypes' | 'relationshipTypes'> = { objectTypes, relationshipTypes: [rel('runs', 'App', 'Tech'), rel('realises', 'App', 'Cap'), rel('broader', 'Cap', 'Cap')] };
const ids = ['runs', 'realises', 'broader'];
const listed = (c = ALL_TYPES, match: 'either' | 'both' = 'either') => listedRelationships(m, c, match).map((r) => r.id).sort();
const address = (x: string[]) => new URLSearchParams(relationshipParams(ids, new Set(x))).toString();

describe('4.3: the relationship types listed beside the relationship list', () => {
  it('follows the ticked object types', () => {
    expect(listed()).toEqual(['broader', 'realises', 'runs']);
    expect(listed(onlyType(objectTypes, ALL_TYPES, 'Tech'))).toEqual(['runs']);
    expect(listed(onlyType(objectTypes, ALL_TYPES, 'Saas'))).toEqual(['realises', 'runs']);
    expect(listed(onlyType(objectTypes, ALL_TYPES, 'Cap'), 'both')).toEqual(['broader']);
    expect(listed({ types: new Set(), relationships: new Map() })).toEqual([]);
  });

  it('keeps what is left out in the address, by the shorter list, and reads it back', () => {
    expect(address([])).toBe('');
    expect(address(['runs'])).toBe('not=runs');
    expect(address(['runs', 'realises'])).toBe('rel=broader');
    expect(address(ids)).toBe('rel=');
    for (const x of [[], ['runs'], ['runs', 'realises'], ids]) {
      expect([...excludedFromParams(ids, new URLSearchParams(address(x)))].sort()).toEqual([...x].sort());
    }
  });

  it('opens on one relationship type from a link', () => {
    expect([...excludedFromParams(ids, new URLSearchParams('rel=runs'))].sort()).toEqual(['broader', 'realises']);
  });
});
