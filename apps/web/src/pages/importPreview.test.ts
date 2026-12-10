import type { Metamodel } from '@flow-ea/shared';
import { describe, expect, it } from 'vitest';
import { markOf, previewCounts, previewMarks, touchedTypes } from './importPreview';

const type = (id: string, more = {}) => ({
  id, name: id, pluralName: `${id}s`, description: '', icon: 'box', colour: '#000000', shape: 'rounded', parentTypeId: null, hotkey: null,
  connector: null, carriesChange: false, rootTypeId: 'root', rootExcludes: [], attributes: [], statuses: [], ...more,
});
const attr = (id: string, more = {}) => ({ id, key: id, name: id, type: 'text', required: false, unique: false, defaultValue: null, options: [], targetObjectTypeId: null, position: 0, inheritedFrom: null, ...more });
const rel = (id: string, sourceTypeId: string, targetTypeId: string, more = {}) => ({
  id, name: id, inverseName: '', description: '', sourceTypeId, targetTypeId, direction: 'directed', cardinality: 'many_to_many', lineStyle: 'solid',
  containment: true, dataModel: false, bundle: false, attributes: [], ...more,
});
const model = (m: Partial<Record<keyof Metamodel, unknown>>) => ({ revision: 1, leanix: false, root: type('root', { rootTypeId: null }), objectTypes: [], relationshipTypes: [], diagramTypes: [], ...m }) as unknown as Metamodel;

const before = model({
  objectTypes: [type('App', { attributes: [attr('code')] }), type('Kept'), type('Micro', { parentTypeId: 'App', attributes: [attr('code', { inheritedFrom: 'App' })] })],
  relationshipTypes: [rel('runs', 'App', 'Kept')],
  diagramTypes: [{ id: 'land', name: 'Landscape', description: '', renderer: 'graph', defaultLayout: 'manual', showLegend: true, objectTypeIds: ['App', 'Kept'] }],
});
const after = model({
  objectTypes: [
    type('App', { colour: '#ff0000', attributes: [attr('code', { required: true }), attr('cost')] }),
    type('Kept'),
    type('Micro', { parentTypeId: 'App', attributes: [attr('code', { inheritedFrom: 'App', required: true })] }),
    type('Team', { attributes: [attr('size')] }),
  ],
  relationshipTypes: [rel('runs', 'App', 'Kept'), rel('owns', 'Team', 'App')],
  // The same object types in another order are no change.
  diagramTypes: [{ id: 'land', name: 'Landscape', description: '', renderer: 'graph', defaultLayout: 'manual', showLegend: true, objectTypeIds: ['Kept', 'App'] }],
});

describe('1.16: what a preview shows as new and changed', () => {
  const marks = previewMarks(before, after);
  it('marks new items by their ids, and changed ones with the settings that change', () => {
    expect([...marks.added].sort()).toEqual(['cost', 'owns', 'size', 'Team'].sort());
    expect(Object.fromEntries(marks.changed)).toEqual({ App: ['colour'], code: ['required'] });
    expect(markOf(marks, 'Team')).toBe('new');
    expect(markOf(marks, 'App')).toBe('changed');
    expect(markOf(marks, 'Kept')).toBeNull();
    expect(markOf(marks, 'land')).toBeNull();
  });
  it('lists the types the import touches, with the parents leading to them', () => {
    // owns joins Team and App, so Kept and Micro are untouched.
    expect(touchedTypes(after, marks).map((t) => t.id)).toEqual(['App', 'Team']);
    // A status new on a subtype brings in its parent, to show where it sits.
    const live = { id: 'live', name: 'Live', colour: '#00ff00', position: 0, inheritedFrom: null };
    const withStatus = model({ ...before, objectTypes: before.objectTypes.map((t) => (t.id === 'Micro' ? { ...t, statuses: [live] } : t)) });
    expect(touchedTypes(withStatus, previewMarks(before, withStatus)).map((t) => t.id)).toEqual(['App', 'Micro']);
  });
  it('counts new types, and other additions and changes, for the summary', () => {
    expect(previewCounts(after, marks)).toEqual({ objectTypes: 1, relationshipTypes: 1, diagramTypes: 0, other: 3 });
  });
});
