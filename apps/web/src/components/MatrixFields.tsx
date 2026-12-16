import { derivedRelationshipTypes, isKindOf, matrixOptions, type MatrixAxes, type Metamodel } from '@flow-ea/shared';
import { Field } from './ui';
import { tr } from '../i18n';

/** What a matrix joins (3.14). `relationshipTypeIds` is null for every relationship between the axes, including ones defined later. */
export interface MatrixChoice extends MatrixAxes { relationshipTypeIds: string[] | null }

/** The relationship types that can join the axes, each once, worded as in the catalogue's tree. */
export function matrixRelationships(m: Metamodel, axes: MatrixAxes): { id: string; label: string; derived: boolean }[] {
  if (!axes.rowTypeId || !axes.columnTypeId) return [];
  const typeName = (id: string) => [...m.objectTypes, m.root].find((t) => t.id === id)?.name ?? '';
  const derived = derivedRelationshipTypes(m);
  const stored = [...m.relationshipTypes].sort((a, b) => a.name.localeCompare(b.name));
  const found = new Map(matrixOptions(m.objectTypes, [...stored, ...derived], axes).map((o) => [o.type.id, o.type]));
  return [...found.values()].map((r) => ({ id: r.id, label: `${typeName(r.sourceTypeId)} ${r.name} ${typeName(r.targetTypeId)}`, derived: derived.some((d) => d.id === r.id) }));
}

/** Whether the choice can be saved: both axes, and at least one relationship unless all of them are shown. */
export const matrixChoiceReady = (c: MatrixChoice) => !!c.rowTypeId && !!c.columnTypeId && (c.relationshipTypeIds === null || c.relationshipTypeIds.length > 0);

/** The axes of a matrix and the relationships its cells show, both when it is made and afterwards (3.14). */
export function MatrixFields({ metamodel, diagramTypeId, value, onChange, error }: {
  metamodel: Metamodel; diagramTypeId: string; value: MatrixChoice; onChange: (next: MatrixChoice) => void; error?: string | undefined;
}) {
  const allowed = metamodel.diagramTypes.find((t) => t.id === diagramTypeId)?.objectTypeIds ?? [];
  const axisTypes = metamodel.objectTypes.filter((t) => allowed.some((id) => isKindOf(metamodel.objectTypes, t.id, id)));
  const relationships = matrixRelationships(metamodel, value);
  const chosen = value.relationshipTypeIds;
  // Another type on an axis brings other relationships, so the choice starts again from all of them.
  const axis = (next: Partial<MatrixAxes>) => onChange({ ...value, ...next, relationshipTypeIds: null });
  const options = axisTypes.map((t) => <option key={t.id} value={t.id}>{t.pluralName}</option>);
  return (
    <>
      <Field label={tr('Rows')} error={error}>
        <select value={value.rowTypeId} onChange={(e) => axis({ rowTypeId: e.target.value })}><option value="">{tr('Choose…')}</option>{options}</select>
      </Field>
      <Field label={tr('Columns')}>
        <select value={value.columnTypeId} onChange={(e) => axis({ columnTypeId: e.target.value })}><option value="">{tr('Choose…')}</option>{options}</select>
      </Field>
      {value.rowTypeId && value.columnTypeId && relationships.length === 0 && <p className="muted">{tr('The metamodel has no relationship between these two types.')}</p>}
      {relationships.length > 0 && (
        <fieldset className="choices">
          <legend>{tr('Relationships to show')}</legend>
          <label className="check">
            <input type="checkbox" checked={chosen === null} onChange={(e) => onChange({ ...value, relationshipTypeIds: e.target.checked ? null : [] })} /> {tr('All relationships between them')}
          </label>
          {chosen !== null && relationships.map((r) => (
            <label className="check" key={r.id}>
              <input
                type="checkbox" checked={chosen.includes(r.id)}
                onChange={(e) => onChange({ ...value, relationshipTypeIds: e.target.checked ? [...chosen, r.id] : chosen.filter((id) => id !== r.id) })}
              /> {r.label} {r.derived && <span className="badge">{tr('Derived')}</span>}
            </label>
          ))}
          {chosen?.length === 0 && <span className="hint">{tr('Tick at least one relationship.')}</span>}
        </fieldset>
      )}
    </>
  );
}
