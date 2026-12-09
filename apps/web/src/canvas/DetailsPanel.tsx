import {
  BOUNDARY_DESCRIPTION_MAX, type Boundary, withoutLinesTo, dataModelEnds, dataModelSentences, LINE_SHAPES, RELATIONSHIP_LABEL_MAX, validateAttributes, type DiagramOpInput, type DiagramSettings, type DiagramType, type Metamodel, type ObjectType, type RelationshipType,
} from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { AttributeForm } from '../components/AttributeForm';
import { MarkdownField } from '../components/MarkdownField';
import { DomainField, ParentField } from '../components/ObjectFields';
import { ErrorMessage, Field, useAction } from '../components/ui';
import { useSession, type ModelObject, type ModelRelationship } from '../session';
import { Boundaries } from './Boundaries';
import type { DiagramInfo } from './useDiagram';
import { tr } from '../i18n';
import { lineShapeLabel } from '../labels';

export function ObjectDetails({ object, type, metamodel, canEdit, canRemove = canEdit, onSaved, onRemove, onDelete, actions }: {
  object: ModelObject; type: ObjectType; metamodel: Metamodel;
  /** Whether the object itself can change. A read-only model still lets it come off the diagram (canRemove, 15.19). */
  canEdit: boolean; canRemove?: boolean;
  onSaved: (o: ModelObject) => void; onRemove: () => void; onDelete: () => void;
  /** More for this object, such as what a connector offers (3.25, 3.27). */
  actions?: ReactNode;
}) {
  const { W } = useSession();
  const [name, setName] = useState(object.name);
  const [statusId, setStatusId] = useState(object.statusId ?? '');
  const [parentId, setParentId] = useState(object.parentId ?? '');
  const [parentRelationship, setParentRelationship] = useState('');
  const [values, setValues] = useState(object.attributes);
  const a = useAction();
  useEffect(() => { setName(object.name); setStatusId(object.statusId ?? ''); setParentId(object.parentId ?? ''); setParentRelationship(''); setValues(object.attributes); a.clear(); }, [object]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => {
    const attributes = Object.fromEntries(type.attributes.map((d) => [d.key, values[d.key] ?? null]));
    const { errors } = validateAttributes(type.attributes, attributes);
    if (!name.trim()) errors.unshift({ field: 'name', message: tr('Enter a name') });
    if (errors.length) { a.fail(errors[0]!.message, errors); return; }
    void a.run(async () => {
      onSaved(await api.patch<ModelObject>(`${W}/objects/${object.id}`, { version: object.version, name: name.trim(), statusId: statusId || null, attributes, parentId: parentId || null, containmentRelationshipTypeId: parentRelationship || null }, { route: 'canvas' }));
    });
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
      <h3>{type.name}</h3>
      <fieldset className="stack" disabled={!canEdit}>
        <Field label={tr('Name (required)')} error={a.fields.find((f) => f.field === 'name')?.message}>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {type.statuses.length > 0 && (
          <Field label={tr('Status')}>
            <select value={statusId} onChange={(e) => setStatusId(e.target.value)}>
              {type.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        )}
        <ParentField metamodel={metamodel} typeId={type.id} value={parentId} onChange={setParentId} excludeId={object.id} savedParentId={object.parentId} relationship={parentRelationship} onRelationship={setParentRelationship} disabled={!canEdit} error={a.fields.find((f) => f.field === 'parentId')?.message} />
      </fieldset>
      <AttributeForm defs={type.attributes} values={values} onChange={setValues} errors={a.fields} disabled={!canEdit} />
      <ErrorMessage error={a.error} />
      <div className="row">
        {canEdit && <button className="primary" disabled={a.busy}>{tr('Save')}</button>}
        <Link className="button" to={`/objects/${object.id}`}>{tr('Open')}</Link>
      </div>
      {actions}
      {canRemove && (
        <div className="row">
          <button type="button" onClick={onRemove}>{tr('Remove from diagram')}</button>
          {canEdit && <button type="button" className="danger" onClick={onDelete}>{tr('Delete from model')}</button>}
        </div>
      )}
    </form>
  );
}

/** Several relationships drawn as one line, because their type bundles parallel lines. Each opens on its own. */
export function RelationshipBundleDetails({ relationships, metamodel, canEdit, canRemove = canEdit, name, onSaved, onRemove, onDelete }: {
  relationships: ModelRelationship[]; metamodel: Metamodel; canEdit: boolean; canRemove?: boolean; name: (id: string) => string;
  onSaved: (r: ModelRelationship) => void; onRemove: (ids: string[]) => void; onDelete: (id: string) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const r = relationships.find((x) => x.id === chosen);
  const typeOf = (x: ModelRelationship) => metamodel.relationshipTypes.find((t) => t.id === x.relationshipTypeId);
  const t = r && typeOf(r);
  if (r && t) {
    return (
      <div className="stack">
        <button type="button" className="link" onClick={() => setChosen(null)}>{tr('Back to all {{total, number}}', { total: relationships.length })}</button>
        <RelationshipDetails
          key={r.id} relationship={r} type={t} canEdit={canEdit} canRemove={canRemove} onSaved={onSaved} sourceName={name(r.sourceId)} targetName={name(r.targetId)}
          onRemove={() => onRemove([r.id])} onDelete={() => onDelete(r.id)}
        />
      </div>
    );
  }
  const first = relationships[0]!;
  return (
    <div className="stack">
      <h3>{tr('{{count, number}} relationships', { count: relationships.length })}</h3>
      <p className="muted">{tr('From {{source}} to {{target}}.', { source: name(first.sourceId), target: name(first.targetId) })}</p>
      <ul className="plain connector-list">
        {relationships.map((x) => (
          <li key={x.id}>
            <button type="button" className="link" onClick={() => setChosen(x.id)}>{typeOf(x)?.name ?? tr('Relationship')}</button>
            {canRemove && <span className="row"><button type="button" onClick={() => onRemove([x.id])}>{tr('Remove from diagram')}</button></span>}
          </li>
        ))}
      </ul>
      {canRemove && <div className="row"><button type="button" onClick={() => onRemove(relationships.map((x) => x.id))}>{tr('Remove all from diagram')}</button></div>}
    </div>
  );
}

export function RelationshipDetails({ relationship, type, sourceName, targetName, canEdit, canRemove = canEdit, onSaved, onRemove, onDelete }: {
  relationship: ModelRelationship; type: RelationshipType; sourceName: string; targetName: string; canEdit: boolean; canRemove?: boolean;
  onSaved: (r: ModelRelationship) => void; onRemove: () => void; onDelete: () => void;
}) {
  const { W } = useSession();
  const [values, setValues] = useState(relationship.attributes);
  const [label, setLabel] = useState(relationship.label ?? '');
  const a = useAction();
  useEffect(() => { setValues(relationship.attributes); setLabel(relationship.label ?? ''); a.clear(); }, [relationship]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => {
    const attributes = Object.fromEntries(type.attributes.map((d) => [d.key, values[d.key] ?? null]));
    const { errors } = validateAttributes(type.attributes, attributes);
    if (errors.length) { a.fail(errors[0]!.message, errors); return; }
    // Its type's name typed back is no label of its own, so the line follows the type again (3.37).
    const own = label.trim() === type.name ? '' : label.trim();
    void a.run(async () => {
      onSaved(await api.patch<ModelRelationship>(`${W}/relationships/${relationship.id}`, { version: relationship.version, attributes, label: own }, { route: 'canvas' }));
    });
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
      <h3>{tr('Relationship')}</h3>
      <p>{sourceName} <strong>{type.name}</strong> {targetName}</p>
      <p className="muted">{targetName} {type.inverseName} {sourceName}</p>
      <Field label={tr('Label')} hint={tr('Shown on diagrams. Leave it empty to show {{type}}.', { type: type.name })} error={a.fields.find((f) => f.field === 'label')?.message}>
        <input value={label} placeholder={type.name} maxLength={RELATIONSHIP_LABEL_MAX} onChange={(e) => setLabel(e.target.value)} disabled={!canEdit} />
      </Field>
      {type.dataModel && <p className="muted">{tr('Source cardinality is drawn at {{source}}, and target cardinality at {{target}}.', { source: sourceName, target: targetName })}</p>}
      <AttributeForm defs={type.attributes} values={values} onChange={setValues} errors={a.fields} disabled={!canEdit} />
      {type.dataModel && dataModelSentences(type, sourceName, targetName, dataModelEnds(values), (p) => tr('Each {{from}} {{verb}} {{end}} {{to}}', p)).map((line) => <p key={line} className="data-model-reading">{line}</p>)}
      <ErrorMessage error={a.error} />
      {canEdit && <button className="primary" disabled={a.busy}>{tr('Save')}</button>}
      {canRemove && (
        <div className="row">
          <button type="button" onClick={onRemove}>{tr('Remove from diagram')}</button>
          {canEdit && <button type="button" className="danger" onClick={onDelete}>{tr('Delete from model')}</button>}
        </div>
      )}
    </form>
  );
}

/** Shown when nothing is selected: the diagram's own details (3.18) and settings. */
/** Updating a subject diagram from the model (3.34): `key` changes whenever the diagram does, so the counts are asked for again. */
export interface SubjectUpdate { key: string; apply: (ops: DiagramOpInput[], objects: ModelObject[]) => Promise<unknown> }
type SubjectScope = 'everything' | 'children' | 'neighbours';
/** A line drawn by hand to or from a boundary (3.40). It is in no model, so it can only come off this diagram. */
export function DrawnLineDetails({ label: saved, ends, canEdit, onSave, onRemove }: {
  label: string; ends: [string, string]; canEdit: boolean; onSave: (label: string) => void; onRemove: () => void;
}) {
  const [label, setLabel] = useState(saved);
  useEffect(() => setLabel(saved), [saved]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (label.trim() !== saved) onSave(label); }} noValidate>
      <h3>{tr('Line')}</h3>
      <p>{tr('From {{source}} to {{target}}', { source: ends[0], target: ends[1] })}</p>
      <p className="muted">{tr('Drawn on this diagram only. It is not in the model.')}</p>
      <fieldset className="stack" disabled={!canEdit}>
        <Field label={tr('Label')}><input value={label} maxLength={RELATIONSHIP_LABEL_MAX} onChange={(e) => setLabel(e.target.value)} /></Field>
      </fieldset>
      {canEdit && (
        <div className="row">
          <button className="primary" disabled={label.trim() === saved}>{tr('Save')}</button>
          <button type="button" onClick={onRemove}>{tr('Remove from diagram')}</button>
        </div>
      )}
    </form>
  );
}

/** A boundary drawn by hand (3.39): its name and an optional short description, saved with this diagram only. */
export function BoundaryDetails({ boundary, parentName, canEdit, onSave, onRemove }: {
  boundary: Boundary; parentName: string | null; canEdit: boolean;
  onSave: (patch: Pick<Boundary, 'label' | 'description'>) => void; onRemove: () => void;
}) {
  const [label, setLabel] = useState(boundary.label);
  const [description, setDescription] = useState(boundary.description ?? '');
  useEffect(() => { setLabel(boundary.label); setDescription(boundary.description ?? ''); }, [boundary.label, boundary.description]);
  const changed = label.trim() !== boundary.label || description.trim() !== (boundary.description ?? '');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (changed) onSave({ label: label.trim(), description: description.trim() }); }} noValidate>
      <h3>{tr('Boundary')}</h3>
      {parentName !== null && <p className="muted">{tr('Inside {{name}}', { name: parentName || tr('Boundary') })}</p>}
      <fieldset className="stack" disabled={!canEdit}>
        <Field label={tr('Name')}><input value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} /></Field>
        <Field label={tr('Description')} hint={tr('{{used, number}} of {{max, number}} characters', { used: description.length, max: BOUNDARY_DESCRIPTION_MAX })}>
          <textarea value={description} rows={4} maxLength={BOUNDARY_DESCRIPTION_MAX} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </fieldset>
      {canEdit && (
        <div className="row">
          <button className="primary" disabled={!changed}>{tr('Save')}</button>
          <button type="button" onClick={onRemove}>{tr('Remove boundary')}</button>
        </div>
      )}
    </form>
  );
}

interface SubjectPlan { ops: DiagramOpInput[]; objects: ModelObject[]; status: { missingChildren: number; missingNeighbours: number; notChildren: number; leftOut: number } }

export function DiagramDetails({ info, settings, diagramType, metamodel, canEdit, subjectName, placedTypeIds, placedObjects, extent, onSaved, send, subjectUpdate }: {
  info: DiagramInfo; settings: DiagramSettings; diagramType: DiagramType; metamodel: Metamodel; canEdit: boolean; subjectName: string | null;
  placedTypeIds: ReadonlySet<string>; placedObjects: { id: string; name: string; objectTypeId: string }[];
  extent: { x: number; y: number; width: number };
  onSaved: (d: DiagramInfo) => void; send: (ops: DiagramOpInput[]) => void;
  subjectUpdate: SubjectUpdate | null;
}) {
  const { W } = useSession();
  const [name, setName] = useState(info.name);
  const [description, setDescription] = useState(info.description);
  const [subjectId, setSubjectId] = useState(info.subjectObjectId ?? '');
  const [domainId, setDomainId] = useState(info.domainId ?? '');
  const [q, setQ] = useState('');
  const a = useAction();
  useEffect(() => { setName(info.name); setDescription(info.description); setSubjectId(info.subjectObjectId ?? ''); setDomainId(info.domainId ?? ''); }, [info]);
  const subjects = useQuery({
    queryKey: ['objects', W, 'subject', q],
    queryFn: () => api.get<ModelObject[]>(`${W}/objects?limit=50&q=${encodeURIComponent(q)}`),
    enabled: canEdit,
  });
  const setting = (s: Partial<DiagramSettings>) => send([{ op: 'update_settings', settings: s }]);
  return (
    <div>
      <form onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          onSaved(await api.patch<DiagramInfo>(`${W}/diagrams/${info.id}`, { name, description, subjectObjectId: subjectId || null, domainId: domainId || null }));
        });
      }} noValidate>
        <h3>{tr('{{type}} diagram', { type: diagramType.name })}</h3>
        <fieldset className="stack" disabled={!canEdit}>
          <Field label={tr('Name')} error={a.fields.find((f) => f.field === 'name')?.message}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={tr('Description')}><MarkdownField value={description} onChange={setDescription} label={tr('Description')} /></Field>
          <DomainField value={domainId} onChange={setDomainId} disabled={!canEdit} />
          {canEdit ? (
            <>
              <Field label={tr('Find a subject object')}><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
              <Field label={tr('Subject')}>
                <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                  <option value="">{tr('None')}</option>
                  {info.subjectObjectId && !subjects.data?.some((o) => o.id === info.subjectObjectId) && <option value={info.subjectObjectId}>{subjectName}</option>}
                  {subjects.data?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </Field>
            </>
          ) : <p>{tr('Subject: {{name}}', { name: subjectName ?? tr('None') })}</p>}
        </fieldset>
        <ErrorMessage error={a.error} />
        {canEdit && <button className="primary" disabled={a.busy}>{tr('Save details')}</button>}
      </form>
      {subjectUpdate && subjectName && <UpdateFromModel diagramId={info.id} subjectName={subjectName} update={subjectUpdate} />}
      {canEdit && (
        <div className="stack section">
          <h3>{tr('Canvas')}</h3>
          <Field label={tr('Line style')}>
            <select value={settings.lineShape} onChange={(e) => setting({ lineShape: e.target.value as DiagramSettings['lineShape'] })}>
              {LINE_SHAPES.map((s) => <option key={s} value={s}>{lineShapeLabel(s)}</option>)}
            </select>
          </Field>
          <label className="check"><input type="checkbox" checked={settings.snapToGrid} onChange={(e) => setting({ snapToGrid: e.target.checked })} /> {tr('Snap to grid')}</label>
          <label className="check"><input type="checkbox" checked={settings.legend} onChange={(e) => setting({ legend: e.target.checked })} /> {tr('Show legend')}</label>
          <label className="check"><input type="checkbox" checked={settings.showContainment} onChange={(e) => setting({ showContainment: e.target.checked })} /> {tr('Draw children inside their parents')}</label>
          <label className="check"><input type="checkbox" checked={settings.bundleLines} onChange={(e) => setting({ bundleLines: e.target.checked })} /> {tr('Bundle lines of the same type')}</label>
          <Field label={tr('Grid size')}>
            <input type="number" min={4} max={100} step={4} defaultValue={settings.gridSize} key={settings.gridSize} onBlur={(e) => {
              const v = Number(e.target.value);
              if (Number.isInteger(v) && v >= 4 && v <= 100 && v !== settings.gridSize) setting({ gridSize: v });
            }} />
          </Field>
          <Boundaries settings={settings} metamodel={metamodel} placedTypeIds={placedTypeIds} placedObjects={placedObjects} extent={extent} onChange={(boundaries) => {
            // The lines drawn to a boundary go with it (3.40).
            const gone = new Set(settings.boundaries.filter((b) => !boundaries.some((x) => x.id === b.id)).map((b) => b.id));
            setting({ boundaries, ...(gone.size ? { drawnLines: withoutLinesTo(settings.drawnLines ?? [], gone) } : {}) });
          }} />
        </div>
      )}
    </div>
  );
}

/**
 * What the model holds that this subject diagram does not show, and an Update that brings it in (3.34).
 * Nothing changes by itself: the diagram stays as drawn until someone chooses to update it.
 */
function UpdateFromModel({ diagramId, subjectName, update }: { diagramId: string; subjectName: string; update: SubjectUpdate }) {
  const { W } = useSession();
  const [scope, setScope] = useState<SubjectScope>('everything');
  const a = useAction();
  const status = useQuery({
    queryKey: ['subject-update', W, diagramId, update.key],
    queryFn: () => api.get<SubjectPlan>(`${W}/diagrams/${diagramId}/subject-update`),
  });
  const s = status.data?.status;
  const pending = s ? s.missingChildren + s.missingNeighbours + s.notChildren : 0;
  const run = () => a.run(async () => {
    const plan = await api.get<SubjectPlan>(`${W}/diagrams/${diagramId}/subject-update?scope=${scope}`);
    if (plan.ops.length) await update.apply(plan.ops, plan.objects);
    await status.refetch();
  });
  return (
    <div className="stack section" aria-label={tr('Update from the model')}>
      <h3>{tr('Update from the model')}</h3>
      {s && (
        <ul className="plain muted" role="status">
          <li>{tr('Children of {{name}} not shown: {{n, number}}', { name: subjectName, n: s.missingChildren })}</li>
          <li>{tr('Related objects not shown: {{n, number}}', { n: s.missingNeighbours })}</li>
          <li>{tr('Cards inside the boundary that are no longer children: {{n, number}}', { n: s.notChildren })}</li>
          {s.leftOut > 0 && <li>{tr('Left out, because this diagram’s type cannot show them: {{n, number}}', { n: s.leftOut })}</li>}
        </ul>
      )}
      <ErrorMessage error={status.error ?? a.error} />
      <Field label={tr('Update')}>
        <select value={scope} onChange={(e) => setScope(e.target.value as SubjectScope)}>
          <option value="everything">{tr('Everything')}</option>
          <option value="children">{tr('Children')}</option>
          <option value="neighbours">{tr('Related objects')}</option>
        </select>
      </Field>
      <button disabled={a.busy || !s || pending === 0} onClick={() => void run()}>{pending === 0 && s ? tr('Up to date') : tr('Update diagram')}</button>
    </div>
  );
}
