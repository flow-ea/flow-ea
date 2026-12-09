import type { Boundary, BoundaryRule, DiagramSettings, Metamodel } from '@flow-ea/shared';
import { useState } from 'react';
import { Field } from '../components/ui';
import { lanesFor } from './boundaries';
import { tr } from '../i18n';

const newId = () => crypto.randomUUID();

/** Adds lanes and ruled boundaries (3.13), in which objects sit where the model says. A boundary with no rule is drawn from the palette (3.39). */
export function Boundaries({ settings, metamodel, placedTypeIds, placedObjects, extent, onChange }: {
  settings: DiagramSettings; metamodel: Metamodel; placedTypeIds: ReadonlySet<string>; placedObjects: { id: string; name: string; objectTypeId: string }[];
  extent: { x: number; y: number; width: number }; onChange: (b: Boundary[]) => void;
}) {
  const [label, setLabel] = useState('');
  const [relationshipTypeId, setRelationshipTypeId] = useState('');
  const [anchorId, setAnchorId] = useState('');
  const placedTypes = metamodel.objectTypes.filter((t) => placedTypeIds.has(t.id));
  const statuses = [...new Set(placedTypes.flatMap((t) => t.statuses.map((s) => s.name)))];
  const selects = [...new Map(placedTypes.flatMap((t) => t.attributes.filter((a) => a.type === 'single_select' || a.type === 'multi_select')).map((a) => [a.key, a])).values()];
  const addLanes = (choice: string) => {
    let values: { label: string; rule: BoundaryRule }[] = [];
    if (choice === 'status') values = statuses.map((name) => ({ label: name, rule: { kind: 'status', name } }));
    else {
      const a = selects.find((x) => x.key === choice);
      if (a) values = a.options.map((value) => ({ label: value, rule: { kind: 'attribute', key: a.key, value } }));
    }
    if (values.length) onChange([...settings.boundaries, ...lanesFor(values, extent, newId)]);
  };
  const addBoundary = () => {
    const anchor = placedObjects.find((o) => o.id === anchorId);
    if (!relationshipTypeId || !anchor) return;
    const rule: BoundaryRule = { kind: 'relationship', relationshipTypeId, objectId: anchor.id };
    onChange([...settings.boundaries, {
      id: newId(), kind: 'boundary', label: label.trim() || anchor.name, rule,
      x: extent.x, y: extent.y - 340, width: 520, height: 300,
    }]);
    setLabel('');
  };
  return (
    <details className="section">
      <summary>{settings.boundaries.length ? tr('Lanes and boundaries ({{total, number}})', { total: settings.boundaries.length }) : tr('Lanes and boundaries')}</summary>
      <Field label={tr('Add a lane for each')}>
        <select value="" onChange={(e) => addLanes(e.target.value)} disabled={statuses.length === 0 && selects.length === 0}>
          <option value="">{statuses.length || selects.length ? tr('Choose…') : tr('Add objects with a status or select attribute first')}</option>
          {statuses.length > 0 && <option value="status">{tr('Status')}</option>}
          {selects.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
        </select>
      </Field>
      <Field label={tr('Boundary name')}><input value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      <Field label={tr('Hold objects related by')} hint={tr('To draw a boundary of your own, use Draw in the palette.')}>
        <select value={relationshipTypeId} onChange={(e) => setRelationshipTypeId(e.target.value)}>
          <option value="">{tr('Choose…')}</option>
          {metamodel.relationshipTypes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </Field>
      {relationshipTypeId && (
        <Field label={tr('To')}>
          <select value={anchorId} onChange={(e) => setAnchorId(e.target.value)}>
            <option value="">{tr('Choose…')}</option>
            {placedObjects.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
      )}
      <button type="button" disabled={!relationshipTypeId || !anchorId} onClick={addBoundary}>{tr('Add boundary')}</button>
      {settings.boundaries.length > 0 && <button type="button" onClick={() => onChange([])}>{tr('Remove all')}</button>}
    </details>
  );
}
