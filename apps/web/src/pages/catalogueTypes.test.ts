import type { ObjectType } from '@flow-ea/shared';
import { describe, expect, it } from 'vitest';
import { ALL_TYPES, fromFilter, fromParams, onlyType, soleType, toFilter, toggleRelationship, toggleType, toParams, type TypeChoice } from './catalogueTypes';

const type = (id: string, parentTypeId: string | null = null) => ({ id, name: id, parentTypeId }) as ObjectType;
const types = [type('App'), type('Micro', 'App'), type('Edge', 'Micro'), type('Tech')];
const ids = (c: TypeChoice) => (c.types ? [...c.types].sort() : null);
const params = (c: TypeChoice) => new URLSearchParams(toParams(types, c)).toString();

describe('4.1, 4.2: choosing types in the catalogue tree', () => {
  it('ticks and unticks a type with its subtypes, and every type is all of them', () => {
    const noApps = toggleType(types, ALL_TYPES, 'App');
    expect(ids(noApps)).toEqual(['Tech']);
    expect(ids(toggleType(types, noApps, 'Micro'))).toEqual(['Edge', 'Micro', 'Tech']);
    expect(toggleType(types, noApps, 'App').types).toBeNull();
    expect(ids(toggleType(types, toggleType(types, noApps, 'Tech'), 'Tech'))).toEqual(['Tech']);
  });

  it('shows only one type, and that type gives the columns when its subtypes are all there', () => {
    const apps = onlyType(types, ALL_TYPES, 'App');
    expect(ids(apps)).toEqual(['App', 'Edge', 'Micro']);
    expect(soleType(types, apps)?.id).toBe('App');
    expect(soleType(types, toggleType(types, apps, 'Edge'))).toBeUndefined();
    expect(soleType(types, onlyType(types, ALL_TYPES, 'Edge'))?.id).toBe('Edge');
    expect(soleType(types, ALL_TYPES)).toBeUndefined();
  });

  it('narrows a type by its relationships, ticking it, and drops them when it is unticked', () => {
    const tech = onlyType(types, ALL_TYPES, 'Tech');
    const runs = toggleRelationship(types, tech, 'Micro', 'runs');
    expect(ids(runs)).toEqual(['Micro', 'Tech']);
    expect(toFilter(runs)).toEqual({ objectTypeIds: expect.arrayContaining(['Micro', 'Tech']), typeRelationships: [{ objectTypeId: 'Micro', relationshipTypeIds: ['runs'] }] });
    expect(toggleRelationship(types, runs, 'Micro', 'runs').relationships.size).toBe(0);
    // Micro is ticked without Edge, so the first click ticks both and the second unticks them.
    expect(toggleType(types, toggleType(types, runs, 'Micro'), 'Micro').relationships.size).toBe(0);
    expect(toFilter(toggleRelationship(types, ALL_TYPES, 'App', 'runs'))).toEqual({ typeRelationships: [{ objectTypeId: 'App', relationshipTypeIds: ['runs'] }] });
  });

  it('keeps the choice in the address, read as other pages link to a type', () => {
    expect(params(ALL_TYPES)).toBe('');
    expect(params(onlyType(types, ALL_TYPES, 'App'))).toBe('type=App');
    const noEdge = toggleType(types, onlyType(types, ALL_TYPES, 'App'), 'Edge');
    expect(params(noEdge)).toBe('only=App&only=Micro');
    const none = toggleType(types, ALL_TYPES, 'App');
    expect(params(toggleType(types, none, 'Tech'))).toBe('type=');
    for (const c of [ALL_TYPES, noEdge, toggleType(types, none, 'Tech'), toggleRelationship(types, noEdge, 'Micro', 'runs')]) {
      const back = fromParams(types, new URLSearchParams(params(c)));
      expect(ids(back)).toEqual(ids(c));
      expect([...back.relationships]).toEqual([...c.relationships].map(([k, v]) => [k, new Set(v)]));
    }
    expect(ids(fromParams(types, new URLSearchParams('type=App&type=gone')))).toEqual(['App', 'Edge', 'Micro']);
  });

  it('opens a saved view, including one saved with a single type', () => {
    expect(ids(fromFilter(types, { objectTypeId: 'Micro' }))).toEqual(['Edge', 'Micro']);
    expect(ids(fromFilter(types, { objectTypeIds: ['Tech'] }))).toEqual(['Tech']);
    expect(fromFilter(types, {}).types).toBeNull();
  });
});
