import { isAdministrator, ATTRIBUTE_TYPES, CARDINALITIES, carriesChange, connectorOf, lineageOf, objectTypeOf, rootExclusionsOf, DIRECTIONS, LAYOUTS, LINE_STYLES, relationshipTypesBetweenAllowed, RENDERERS, SHAPES, type AttributeDef, type AttributeType, type DiagramType, type LibraryFile, type LibraryModel, type MergeChange, type Metamodel, MODEL_LIBRARY_HOME, type ModelLibraryList, type ObjectType, type RelationshipType } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { ErrorMessage, Field, Panel, Swatch, useAction, Disclosure } from '../components/ui';
import { useSession } from '../session';
import { DIAGRAM_TYPES, diagramTypesOf, FILES, relationshipsOf, resolveSelection, treeHas, typeTree, type RelationshipRow, type Selection, type TreeNode } from './metamodelNavigation';
import { formatNumber, tr } from '../i18n';
import { Trans } from 'react-i18next';
import { attributeTypeLabel, cardinalityLabel, directionLabel, layoutLabel, lineStyleLabel, rendererLabel, shapeLabel } from '../labels';

const fieldError = (a: { fields: { field: string; message: string }[] }, f: string) => a.fields.find((x) => x.field === f)?.message;

function ObjectTypeForm({ initial, parentTypeId, types, isRoot = false, onDone }: { initial?: ObjectType; parentTypeId?: string; types: ObjectType[]; isRoot?: boolean; onDone: (createdId?: string) => void }) {
  const { M, editingWorkspace } = useSession();
  const [carries, setCarries] = useState(initial?.carriesChange ?? false);
  const [v, setV] = useState({
    name: initial?.name ?? '', pluralName: initial?.pluralName ?? '', description: initial?.description ?? '',
    icon: initial?.icon ?? 'box', colour: initial?.colour ?? '#3366cc', shape: initial?.shape ?? 'rounded',
    parentTypeId: initial?.parentTypeId ?? parentTypeId ?? '', hotkey: initial?.hotkey ?? '',
  });
  const a = useAction();
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const inheritedCarrier = v.parentTypeId ? types.find((t) => t.id !== initial?.id && t.carriesChange && lineageOf(types, v.parentTypeId).includes(t.id)) : undefined;
  const submit = async () => {
    const { parentTypeId: _parent, hotkey: _hotkey, ...common } = v;
    const body = isRoot ? common : { ...v, parentTypeId: v.parentTypeId || null, hotkey: v.hotkey.trim().toLowerCase() || null, ...(carries !== (initial?.carriesChange ?? false) ? { carriesChange: carries } : {}) };
    let createdId: string | undefined;
    const saved = await a.run(async () => {
      if (initial) await api.patch(`${M}/object-types/${initial.id}`, body);
      else createdId = (await api.post<{ id: string }>(`${M}/object-types`, body)).id;
    });
    if (saved) onDone(createdId);
  };
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <div className="row">
        <Field label={tr('Name')} error={fieldError(a, 'name')}><input value={v.name} onChange={set('name')} autoFocus /></Field>
        <Field label={tr('Plural name')} error={fieldError(a, 'pluralName')}><input value={v.pluralName} onChange={set('pluralName')} /></Field>
        <Field label={tr('Icon')}><input value={v.icon} onChange={set('icon')} /></Field>
        <Field label={tr('Colour')}><input type="color" value={v.colour} onChange={set('colour')} /></Field>
        <Field label={tr('Shape')}>
          <select value={v.shape} onChange={set('shape')}>{SHAPES.map((s) => <option key={s} value={s}>{shapeLabel(s)}</option>)}</select>
        </Field>
        {!isRoot && <Field label={tr('Specialises')} error={fieldError(a, 'parentTypeId')} hint={tr('A subtype inherits attributes and relationships')}>
          <select value={v.parentTypeId} onChange={set('parentTypeId')}>
            <option value="">{tr('Nothing')}</option>
            {types.filter((t) => t.id !== initial?.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>}
        {!isRoot && <Field label={tr('Canvas key')} error={fieldError(a, 'hotkey')} hint={tr('One letter or digit')}><input value={v.hotkey} maxLength={1} size={3} onChange={set('hotkey')} /></Field>}
      </div>
      <Field label={tr('Description')}><textarea rows={2} value={v.description} onChange={set('description')} /></Field>
      {isRoot ? null : inheritedCarrier ? (
        <p className="muted">{tr('Its objects are initiatives, because it specialises {{name}}, which carries change.', { name: inheritedCarrier.name })}</p>
      ) : (editingWorkspace || carries) && (
        <Field label={tr('Carries change')} error={fieldError(a, 'carriesChange')} hint={tr('Its objects are initiatives, made in the editing workspace and promoted to Live. Subtypes inherit this')}>
          <label className="check"><input type="checkbox" checked={carries} onChange={(e) => setCarries(e.target.checked)} /> {tr('Its objects are initiatives')}</label>
        </Field>
      )}
      <ErrorMessage error={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy}>{initial ? tr('Save object type') : tr('Create object type')}</button>
        <button type="button" onClick={() => onDone()}>{tr('Cancel')}</button>
      </div>
    </form>
  );
}

interface MergeCandidate { id: string; name: string; type: AttributeType; objectTypeName: string; values: number }

function AttributeEditor({ url, initial, objectTypes, mergeable = false, onDone }: { url: string; initial?: AttributeDef; objectTypes: ObjectType[]; mergeable?: boolean; onDone: () => void }) {
  const { M } = useSession();
  const [name, setName] = useState(initial?.name ?? '');
  const [type, setType] = useState<AttributeType>(initial?.type ?? 'text');
  const [required, setRequired] = useState(initial?.required ?? false);
  const [unique, setUnique] = useState(initial?.unique ?? false);
  const [options, setOptions] = useState(initial?.options.join(', ') ?? '');
  const [defaultText, setDefaultText] = useState(initial?.defaultValue === null || initial?.defaultValue === undefined ? '' : JSON.stringify(initial.defaultValue).replace(/^"|"$/g, ''));
  const [target, setTarget] = useState(initial?.targetObjectTypeId ?? '');
  const a = useAction();
  const isSelect = type === 'single_select' || type === 'multi_select';
  // Adding to the root type first offers to merge the same-named attributes types already have (1.25).
  const [candidates, setCandidates] = useState<MergeCandidate[] | null>(null);

  const parseDefault = (): unknown => {
    if (defaultText === '') return null;
    if (type === 'number') return Number(defaultText);
    if (type === 'boolean') return defaultText === 'true';
    if (type === 'multi_select') return defaultText.split(',').map((s) => s.trim()).filter(Boolean);
    return defaultText;
  };
  const submit = async (merge?: string[]) => {
    const list = isSelect ? options.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (mergeable && !initial && !merge) {
      let found: MergeCandidate[] = [];
      if (!await a.run(async () => { found = await api.get<MergeCandidate[]>(`${M}/attributes/merge-candidates?name=${encodeURIComponent(name.trim())}`); })) return;
      if (found.length > 0) { setCandidates(found); return; }
    }
    const done = await a.run(() => (initial
      ? api.patch(`${M}/attributes/${initial.id}`, { name, required, unique, type, options: list, defaultValue: parseDefault() })
      : api.post(url, { name, type, required, unique, options: list, defaultValue: parseDefault(), ...(type === 'reference' ? { targetObjectTypeId: target || null } : {}), ...(merge ? { merge } : {}) })));
    if (done) onDone();
  };
  const blocking = candidates?.filter((c) => c.type !== type) ?? [];
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); if (!candidates) void submit(); }} noValidate>
      <div className="row">
        <Field label={tr('Attribute name')} error={fieldError(a, 'name')}><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label={tr('Type')}>
          <select value={type} onChange={(e) => setType(e.target.value as AttributeType)}>
            {ATTRIBUTE_TYPES.map((t) => <option key={t} value={t}>{attributeTypeLabel(t)}</option>)}
          </select>
        </Field>
        {isSelect && <Field label={tr('Options, separated by commas')} error={fieldError(a, 'options')}><input value={options} onChange={(e) => setOptions(e.target.value)} /></Field>}
        {type === 'reference' && !initial && (
          <Field label={tr('Refers to')} error={fieldError(a, 'targetObjectTypeId')}>
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{tr('Choose…')}</option>
              {objectTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        )}
        {type !== 'user' && type !== 'reference' && (
          <Field label={tr('Default')} error={fieldError(a, 'defaultValue')} {...(type === 'boolean' ? { hint: tr('true or false') } : {})}>
            <input value={defaultText} onChange={(e) => setDefaultText(e.target.value)} />
          </Field>
        )}
        <label className="check"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> {tr('Required')}</label>
        <label className="check"><input type="checkbox" checked={unique} onChange={(e) => setUnique(e.target.checked)} /> {tr('Unique')}</label>
      </div>
      {candidates && (
        <div className="notice" role="status">
          <p>{tr('These types already have an attribute called {{name}}:', { name: name.trim() })}</p>
          <ul>
            {candidates.map((c) => (
              <li key={c.id}>
                {tr('{{type}}: {{kind}}, with {{count, number}} values', { type: c.objectTypeName, kind: attributeTypeLabel(c.type), count: c.values })}
                {c.type !== type && <strong> · {tr('a different kind, so it cannot be merged')}</strong>}
              </li>
            ))}
          </ul>
          {blocking.length > 0
            ? <p>{tr('Rename or delete the attributes of a different kind first, or choose their kind here.')}</p>
            : <p>{tr('Merging makes them this one attribute, which every type inherits, and keeps their values.')}</p>}
          <div className="row">
            <button type="button" className="primary" disabled={a.busy || blocking.length > 0} onClick={() => void submit(candidates.map((c) => c.id))}>{tr('Merge and add')}</button>
            <button type="button" onClick={() => setCandidates(null)}>{tr('Back')}</button>
          </div>
        </div>
      )}
      <ErrorMessage error={a.error} />
      {!candidates && (
        <div className="row">
          <button className="primary" disabled={a.busy}>{initial ? tr('Save attribute') : tr('Add attribute')}</button>
          <button type="button" onClick={onDone}>{tr('Cancel')}</button>
        </div>
      )}
    </form>
  );
}

function Attributes({ url, attributes, objectTypes, root, mergeable = false, canEdit, onError }: {
  url: string; attributes: AttributeDef[]; objectTypes: ObjectType[]; root?: ObjectType; mergeable?: boolean; canEdit: boolean; onError: ReturnType<typeof useAction>;
}) {
  const { M } = useSession();
  const typeName = (id: string | null) => (id ? objectTypeOf({ root, objectTypes }, id)?.name : undefined);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const editingAttr = attributes.find((x) => x.id === editing);
  return (
    <>
      <h4>{tr('Attributes')}</h4>
      {attributes.length === 0 && <p className="muted">{tr('No attributes yet.')}</p>}
      {attributes.length > 0 && <table>
        <thead><tr><th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Rules')}</th>{canEdit && <th><span className="sr-only">{tr('Actions')}</span></th>}</tr></thead>
        <tbody>
          {attributes.map((x) => (
            <tr key={x.id} id={x.id}>
              <td>{x.name}{x.inheritedFrom && <span className="muted"> · {tr('from {{name}}', { name: typeName(x.inheritedFrom) })}</span>}</td>
              <td>{attributeTypeLabel(x.type)}{x.options.length > 0 && `: ${x.options.join(', ')}`}{x.targetObjectTypeId && `: ${objectTypes.find((t) => t.id === x.targetObjectTypeId)?.name ?? ''}`}</td>
              <td>{[x.required && tr('Required'), x.unique && tr('Unique'), x.defaultValue !== null && tr('Default {{value}}', { value: JSON.stringify(x.defaultValue) })].filter(Boolean).join(', ')}</td>
              {canEdit && (x.inheritedFrom ? <td className="muted">{tr('Edit it on {{name}}', { name: typeName(x.inheritedFrom) })}</td> : (
                <td className="row">
                  <button onClick={() => setEditing(x.id)}>{tr('Edit')}</button>
                  <button onClick={() => void onError.run(() => api.del(`${M}/attributes/${x.id}`))}>{tr('Delete')}</button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>}
      {editing === 'new' && <AttributeEditor url={url} objectTypes={objectTypes} mergeable={mergeable} onDone={() => setEditing(null)} />}
      {editingAttr && <AttributeEditor key={editingAttr.id} url={url} initial={editingAttr} objectTypes={objectTypes} onDone={() => setEditing(null)} />}
      {canEdit && editing === null && <button onClick={() => setEditing('new')}>{tr('Add attribute')}</button>}
    </>
  );
}

function RelationshipTypeForm({ m, initial, sourceTypeId, onDone }: { m: Metamodel; initial?: RelationshipType; sourceTypeId?: string; onDone: () => void }) {
  const { M } = useSession();
  const [v, setV] = useState({
    name: initial?.name ?? '', inverseName: initial?.inverseName ?? '', description: initial?.description ?? '',
    sourceTypeId: initial?.sourceTypeId ?? sourceTypeId ?? '', targetTypeId: initial?.targetTypeId ?? '',
    direction: initial?.direction ?? 'directed', cardinality: initial?.cardinality ?? 'many_to_many', lineStyle: initial?.lineStyle ?? 'solid', containment: initial?.containment ?? true,
    dataModel: initial?.dataModel ?? false, bundle: initial?.bundle ?? false,
  });
  const a = useAction();
  const [containmentChosen, setContainmentChosen] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const atRoot = v.sourceTypeId === m.root.id || v.targetTypeId === m.root.id;
  const containment = initial || containmentChosen ? v.containment : !atRoot;
  const submit = async () => {
    if (!v.sourceTypeId || !v.targetTypeId) { a.fail(tr('Choose a source and a target object type')); return; }
    // Unless chosen, a new one with the root at an end gets the server's default, which is no containment (1.23).
    const body = !initial && !containmentChosen ? (({ containment: _c, ...rest }) => rest)(v) : v;
    if (await a.run(() => (initial ? api.patch(`${M}/relationship-types/${initial.id}`, body) : api.post(`${M}/relationship-types`, body)))) onDone();
  };
  const typeSelect = (k: 'sourceTypeId' | 'targetTypeId') => (
    <select value={v[k]} onChange={set(k)}>
      <option value="">{tr('Choose…')}</option>
      <option value={m.root.id}>{tr('{{name}} (every type)', { name: m.root.name })}</option>
      {m.objectTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>
  );
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <div className="row">
        <Field label={tr('Source type')}>{typeSelect('sourceTypeId')}</Field>
        <Field label={tr('Name')} error={fieldError(a, 'name')} hint={tr('For example, supports')}><input value={v.name} onChange={set('name')} /></Field>
        <Field label={tr('Target type')}>{typeSelect('targetTypeId')}</Field>
        <Field label={tr('Inverse name')} error={fieldError(a, 'inverseName')} hint={tr('For example, is supported by')}><input value={v.inverseName} onChange={set('inverseName')} /></Field>
        <Field label={tr('Direction')}><select value={v.direction} onChange={set('direction')}>{DIRECTIONS.map((x) => <option key={x} value={x}>{directionLabel(x)}</option>)}</select></Field>
        <Field label={tr('Line style')}><select value={v.lineStyle} onChange={set('lineStyle')}>{LINE_STYLES.map((x) => <option key={x} value={x}>{lineStyleLabel(x)}</option>)}</select></Field>
        <Field label={tr('Cardinality')}><select value={v.cardinality} onChange={set('cardinality')}>{CARDINALITIES.map((x) => <option key={x} value={x}>{cardinalityLabel(x)}</option>)}</select></Field>
      </div>
      <label className="check"><input type="checkbox" checked={containment} onChange={(e) => { setContainmentChosen(true); setV({ ...v, containment: e.target.checked }); }} /> {tr('Allow containment: placing one of these objects inside the other creates this relationship')}</label>
      <label className="check"><input type="checkbox" checked={v.dataModel} onChange={(e) => setV({ ...v, dataModel: e.target.checked })} /> {tr('Data model ends: each relationship has a source and target cardinality, drawn as crow’s foot ends in place of arrows')}</label>
      <label className="check"><input type="checkbox" checked={v.bundle} onChange={(e) => setV({ ...v, bundle: e.target.checked })} /> {tr('Bundle parallel lines: several of these between the same two objects, the same way round, are drawn as one line with a count. For a type drawn as a connector, its consumer end decides')}</label>
      <ErrorMessage error={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy}>{initial ? tr('Save relationship type') : tr('Create relationship type')}</button>
        <button type="button" onClick={onDone}>{tr('Cancel')}</button>
      </div>
    </form>
  );
}

function DiagramTypeForm({ m, initial, onDone }: { m: Metamodel; initial?: DiagramType; onDone: () => void }) {
  const { M } = useSession();
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [renderer, setRenderer] = useState(initial?.renderer ?? 'graph');
  const [defaultLayout, setLayout] = useState(initial?.defaultLayout ?? 'manual');
  const [showLegend, setLegend] = useState(initial?.showLegend ?? true);
  const [objectTypeIds, setObjects] = useState(initial?.objectTypeIds ?? []);
  const a = useAction();
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  const submit = async () => {
    const body = { name, description, renderer, defaultLayout, showLegend, objectTypeIds };
    if (await a.run(() => (initial ? api.patch(`${M}/diagram-types/${initial.id}`, body) : api.post(`${M}/diagram-types`, body)))) onDone();
  };
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <div className="row">
        <Field label={tr('Name')} error={fieldError(a, 'name')}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={tr('View')}><select value={renderer} onChange={(e) => setRenderer(e.target.value as typeof renderer)}>{RENDERERS.map((x) => <option key={x} value={x}>{rendererLabel(x)}</option>)}</select></Field>
        <Field label={tr('Default layout')}><select value={defaultLayout} onChange={(e) => setLayout(e.target.value as typeof defaultLayout)}>{LAYOUTS.map((x) => <option key={x} value={x}>{layoutLabel(x)}</option>)}</select></Field>
        <label className="check"><input type="checkbox" checked={showLegend} onChange={(e) => setLegend(e.target.checked)} /> {tr('Show legend')}</label>
      </div>
      <Field label={tr('Description')}><textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <h4>{tr('Object types it may show')}</h4>
      <div className="checks">
        {m.objectTypes.map((t) => (
          <label key={t.id} className="check"><input type="checkbox" checked={objectTypeIds.includes(t.id)} onChange={(e) => setObjects(toggle(objectTypeIds, t.id, e.target.checked))} /> {t.name}</label>
        ))}
      </div>
      <p className="muted">{tr('Any relationship the metamodel defines between these types can be drawn.')}</p>
      <ErrorMessage error={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy}>{initial ? tr('Save diagram type') : tr('Create diagram type')}</button>
        <button type="button" onClick={onDone}>{tr('Cancel')}</button>
      </div>
    </form>
  );
}

function DiagramTypeCard({ d, m, canEdit }: { d: DiagramType; m: Metamodel; canEdit: boolean }) {
  const { M } = useSession();
  const [edit, setEdit] = useState(false);
  const a = useAction();
  return (
    <article className="item" id={d.id}>
      <header className="row">
        <strong>{d.name}</strong>
        <span className="muted">{tr('{{view}} · {{layout}} layout · {{types}} · {{relationships}} between them', { view: rendererLabel(d.renderer), layout: layoutLabel(d.defaultLayout), types: tr('{{count, number}} object types', { count: d.objectTypeIds.length }), relationships: tr('{{count, number}} relationship types', { count: relationshipTypesBetweenAllowed(m, d).length }) })}</span>
        <span className="spacer" />
        {canEdit && <button onClick={() => setEdit(!edit)}>{tr('Edit')}</button>}
        {canEdit && <button onClick={() => void a.run(() => api.del(`${M}/diagram-types/${d.id}`))}>{tr('Delete')}</button>}
      </header>
      <ErrorMessage error={a.error} />
      {edit && <DiagramTypeForm m={m} initial={d} onDone={() => setEdit(false)} />}
    </article>
  );
}

interface ImportPreview { changes: MergeChange[]; unchanged: number; problem: { message: string } | null }

function ImportAndExport({ canEdit }: { canEdit: boolean }) {
  const { M } = useSession();
  const a = useAction();
  const [pending, setPending] = useState<{ name: string; format: 'json' | 'yaml'; content: string; preview: ImportPreview } | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const download = (format: 'json' | 'yaml') => a.run(async () => {
    const text = await api.text(`${M}/export?format=${format}`);
    const url = URL.createObjectURL(new Blob([text], { type: format === 'json' ? 'application/json' : 'application/yaml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `metamodel.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  });
  // A file is previewed first, and imported only once confirmed (1.16).
  const choose = (file: File) => a.run(async () => {
    setDone(null);
    const format = file.name.endsWith('.json') ? 'json' : 'yaml';
    const content = await file.text();
    const preview = await api.post<ImportPreview>(`${M}/import/preview`, { format, content });
    setPending({ name: file.name, format, content, preview });
  });
  // A model from the library previews exactly as an uploaded file does, and what was previewed is what imports (1.26).
  const fromLibrary = (model: LibraryModel) => a.run(async () => {
    setDone(null);
    const file = await api.get<LibraryFile>(`${M}/library/${model.name}`);
    const preview = await api.post<ImportPreview>(`${M}/import/preview`, { format: file.format, content: file.content });
    setPending({ name: file.title, format: file.format, content: file.content, preview });
  });
  const confirm = () => pending && a.run(async () => {
    await api.post(`${M}/import`, { format: pending.format, content: pending.content });
    setDone(pending.preview.changes.length);
    setPending(null);
  });
  return (
    <Panel title={tr('Import and export')}>
      <section>
        <p className="muted">
          {canEdit
            ? tr('Export the metamodel as a JSON or YAML file to review or reuse it. Importing a file merges it into this metamodel by name: what it names takes its settings, what is new is added, and nothing is deleted. You see the changes before they apply.')
            : tr('Export the metamodel as a JSON or YAML file to review or reuse it.')}
        </p>
        {canEdit && <ModelLibraryPicker busy={a.busy} onPreview={(m) => void fromLibrary(m)} />}
        <div className="row">
          <button onClick={() => void download('json')}>{tr('Export JSON')}</button>
          <button onClick={() => void download('yaml')}>{tr('Export YAML')}</button>
          {canEdit && (
            <label className="button">
              {tr('Import JSON or YAML')}
              <input
                type="file" className="sr-only" accept=".json,.yaml,.yml"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f); }}
              />
            </label>
          )}
        </div>
        <ErrorMessage error={a.error} />
        {done !== null && <p role="status">{tr('Imported. {{count, number}} changes applied.', { count: done })}</p>}
        {pending && <ImportReview pending={pending} busy={a.busy} onConfirm={() => void confirm()} onCancel={() => setPending(null)} />}
      </section>
    </Panel>
  );
}

/**
 * Ready-made metamodels from flow-ea/flow-models, or the deployment's copy of it, to preview and import without
 * downloading a file (1.26). A deployment that turned the library off, or cannot reach it, still has the upload.
 */
function ModelLibraryPicker({ busy, onPreview }: { busy: boolean; onPreview: (model: LibraryModel) => void }) {
  const { M } = useSession();
  const library = useQuery({
    queryKey: ['model-library', M], queryFn: () => api.get<ModelLibraryList>(`${M}/library`), retry: false, staleTime: 5 * 60 * 1000,
  });
  const repository = <a href={MODEL_LIBRARY_HOME} target="_blank" rel="noreferrer" />;
  if (library.data && !library.data.enabled) {
    return <p><Trans i18nKey="Find more open source metamodels to import at <a>github.com/flow-ea/flow-models</a>." components={{ a: repository }} /></p>;
  }
  return (
    <section aria-labelledby="model-library">
      <h4 id="model-library">{tr('From flow-models')}</h4>
      <p className="muted"><Trans i18nKey="Ready-made metamodels from the open source <a>flow-ea/flow-models</a> repository, where you can also contribute your own." components={{ a: repository }} /></p>
      {library.isPending && <p className="muted">{tr('Loading')}</p>}
      <ErrorMessage error={library.error} />
      {library.data?.models.length === 0 && <p className="muted">{tr('The library has no models this version of Flow can import.')}</p>}
      {library.data && library.data.models.length > 0 && (
        <ul className="model-library">
          {library.data.models.map((m) => (
            <li key={m.name} className="row">
              <div>
                <strong>{m.title}</strong>
                <div className="muted">{m.summary}</div>
                <div className="muted">{tr('{{types}} · {{relationships}} · {{diagrams}}', {
                  types: tr('{{count, number}} object types', { count: m.objectTypes }),
                  relationships: tr('{{count, number}} relationship types', { count: m.relationshipTypes }),
                  diagrams: tr('{{count, number}} diagram types', { count: m.diagramTypes }),
                })}</div>
              </div>
              <span className="spacer" />
              <button disabled={busy} aria-label={tr('Preview {{model}}', { model: m.title })} onClick={() => onPreview(m)}>{tr('Preview')}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function kindLabel(kind: MergeChange['kind']) {
  switch (kind) {
    case 'root': return tr('Root type');
    case 'objectType': return tr('Object type');
    case 'attribute': return tr('Attribute');
    case 'status': return tr('Status');
    case 'relationshipType': return tr('Relationship type');
    case 'diagramType': return tr('Diagram type');
  }
}

function fieldLabel(field: string): string {
  const labels: Record<string, () => string> = {
    name: () => tr('Name'), pluralName: () => tr('Plural name'), description: () => tr('Description'), icon: () => tr('Icon'),
    colour: () => tr('Colour'), shape: () => tr('Shape'), parent: () => tr('Parent type'), hotkey: () => tr('Hotkey'),
    connector: () => tr('Drawn as a connector'), carriesChange: () => tr('Carries change'), excludes: () => tr('Switched off'),
    type: () => tr('Type'), required: () => tr('Required'), unique: () => tr('Unique'), defaultValue: () => tr('Default'),
    options: () => tr('Options'), targetType: () => tr('Refers to'), inverseName: () => tr('Inverse name'), direction: () => tr('Direction'),
    cardinality: () => tr('Cardinality'), lineStyle: () => tr('Line style'), containment: () => tr('Containment'),
    dataModel: () => tr('Data model ends'), bundle: () => tr('Bundle lines'), renderer: () => tr('View'),
    defaultLayout: () => tr('Default layout'), showLegend: () => tr('Legend'), objectTypes: () => tr('Object types'),
  };
  return labels[field]?.() ?? field;
}

/** What a file would change, to confirm before it applies (1.16). */
function ImportReview({ pending, busy, onConfirm, onCancel }: {
  pending: { name: string; preview: ImportPreview }; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const { changes, unchanged, problem } = pending.preview;
  return (
    <section className="item" aria-label={tr('Changes from {{file}}', { file: pending.name })}>
      <h4>{tr('Changes from {{file}}', { file: pending.name })}</h4>
      {problem && <p className="error" role="alert">{tr('This file cannot be imported: {{reason}}', { reason: problem.message })}</p>}
      {changes.length === 0
        ? <p>{tr('The metamodel already matches this file, so there is nothing to import.')}</p>
        : (
          <table>
            <thead><tr><th>{tr('Change')}</th><th>{tr('Item')}</th><th>{tr('Name')}</th><th>{tr('What changes')}</th></tr></thead>
            <tbody>
              {changes.map((c, i) => (
                <tr key={i}>
                  <td>{c.action === 'add' ? tr('Add') : tr('Update')}</td>
                  <td>{kindLabel(c.kind)}</td>
                  <td>
                    {c.owner && <span className="muted">{c.owner} › </span>}
                    {c.kind === 'relationshipType' ? `${c.source} ${c.name} ${c.target}` : c.name}
                  </td>
                  <td>{c.fields.map(fieldLabel).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      {unchanged > 0 && <p className="muted">{tr('{{count, number}} items in the file already match and stay as they are.', { count: unchanged })}</p>}
      <p className="muted">{tr('Nothing that the file leaves out is deleted.')}</p>
      <div className="row">
        <button className="primary" disabled={busy || !!problem || changes.length === 0} onClick={onConfirm}>{tr('Import these changes')}</button>
        <button onClick={onCancel}>{tr('Cancel')}</button>
      </div>
    </section>
  );
}

/** Statuses a type picks from (1.8). A subtype shows its parent's until it is given its own. */
function Statuses({ t, m, canEdit }: { t: ObjectType; m: Metamodel; canEdit: boolean }) {
  const { M } = useSession();
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState('');
  const [colour, setColour] = useState('#808080');
  const a = useAction();
  const from = t.statuses.find((s) => s.inheritedFrom)?.inheritedFrom;
  return (
    <>
      <h4>{tr('Statuses')}</h4>
      <ErrorMessage error={a.error} />
      <ul className="inline">
        {t.statuses.map((s) => (
          <li key={s.id} id={s.inheritedFrom ? undefined : s.id}>
            <Swatch colour={s.colour} /> {s.name}
            {canEdit && !s.inheritedFrom && <button className="link" aria-label={tr('Delete status {{name}}', { name: s.name })} onClick={() => void a.run(() => api.del(`${M}/statuses/${s.id}`))}>×</button>}
          </li>
        ))}
        {t.statuses.length === 0 && <li className="muted">{tr('No statuses yet.')}</li>}
      </ul>
      {from && <p className="muted">{tr('Inherited from {{parent}}. Adding a status here gives {{name}} its own list instead.', { parent: objectTypeOf(m, from)?.name, name: t.name })}</p>}
      {canEdit && !adding && <button onClick={() => setAdding(true)}>{tr('Add status')}</button>}
      {canEdit && adding && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api.post(`${M}/object-types/${t.id}/statuses`, { name: status, colour }); setStatus(''); }); }}>
          <Field label={tr('New status')}><input value={status} autoFocus onChange={(e) => setStatus(e.target.value)} /></Field>
          <Field label={tr('Colour')}><input type="color" value={colour} onChange={(e) => setColour(e.target.value)} /></Field>
          <button>{tr('Save status')}</button>
          <button type="button" onClick={() => setAdding(false)}>{tr('Done')}</button>
        </form>
      )}
    </>
  );
}

/**
 * Draws the type's objects as lines between the objects at two ends (1.20), such as an interface from
 * the application that provides it to each that consumes it. Subtypes inherit it.
 */
function ConnectorSettingEditor({ t, m, canEdit }: { t: ObjectType; m: Metamodel; canEdit: boolean }) {
  const { M } = useSession();
  const a = useAction();
  const [editing, setEditing] = useState(false);
  const own = t.connector;
  const resolved = connectorOf(m, t.id);
  const [provider, setProvider] = useState(own?.providerRelationshipTypeId ?? '');
  const [consumer, setConsumer] = useState(own?.consumerRelationshipTypeId ?? '');
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  const rel = (id: string) => m.relationshipTypes.find((r) => r.id === id);
  const options = relationshipsOf(m, t.id).map((row) => row.relationship).filter((r) => r.sourceTypeId !== r.targetTypeId);
  const describe = (id: string) => { const r = rel(id); return r ? `${name(r.sourceTypeId)} ${r.name} ${name(r.targetTypeId)}` : ''; };
  const save = (connector: { providerRelationshipTypeId: string; consumerRelationshipTypeId: string } | null) =>
    void a.run(async () => { await api.patch(`${M}/object-types/${t.id}`, { connector }); setEditing(false); });
  return (
    <>
      <h4>{tr('Draw as a connector')}</h4>
      <ErrorMessage error={a.error} />
      {resolved ? (
        <p>
          {tr('On diagrams, each {{type}} is drawn as a line from the {{provider}} at “{{providerRelationship}}” to each {{consumer}} at “{{consumerRelationship}}”, rather than as a card.', {
            type: t.name, provider: name(resolved.provider.endTypeId), providerRelationship: rel(resolved.provider.relationshipTypeId)?.name,
            consumer: name(resolved.consumer.endTypeId), consumerRelationship: rel(resolved.consumer.relationshipTypeId)?.name,
          })}
          {resolved.ownerTypeId !== t.id && <> <Trans i18nKey="Inherited from <a>{{name}}</a>." values={{ name: name(resolved.ownerTypeId) }} components={{ a: <Link to={`#${resolved.ownerTypeId}`} /> }} /></>}
        </p>
      ) : (
        <p className="muted">{tr('Off. Its objects are drawn as cards.')}</p>
      )}
      {canEdit && !editing && (!resolved || resolved.ownerTypeId === t.id) && (
        <div className="row">
          <button onClick={() => setEditing(true)}>{own ? tr('Change') : tr('Draw as a connector')}</button>
          {own && <button onClick={() => save(null)}>{tr('Turn off')}</button>}
        </div>
      )}
      {editing && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save({ providerRelationshipTypeId: provider, consumerRelationshipTypeId: consumer }); }}>
          <Field label={tr('Provider end')} hint={tr('The line starts here. It must allow one provider for each object of this type')}>
            <select value={provider} onChange={(e) => setProvider(e.target.value)} required>
              <option value="">{tr('Choose a relationship type…')}</option>
              {options.map((r) => <option key={r.id} value={r.id}>{describe(r.id)}</option>)}
            </select>
          </Field>
          <Field label={tr('Consumer end')} hint={tr('A line goes to each object at this end')}>
            <select value={consumer} onChange={(e) => setConsumer(e.target.value)} required>
              <option value="">{tr('Choose a relationship type…')}</option>
              {options.map((r) => <option key={r.id} value={r.id}>{describe(r.id)}</option>)}
            </select>
          </Field>
          <div className="row">
            <button className="primary" disabled={a.busy || !provider || !consumer}>{tr('Save')}</button>
            <button type="button" onClick={() => setEditing(false)}>{tr('Cancel')}</button>
          </div>
        </form>
      )}
    </>
  );
}

interface RootItemImpact { kind: 'attribute' | 'relationship_type'; values: number; relationshipCount: number; relationships: { id: string; label: string; workspaceName: string }[] }

/**
 * What a type inherits from the root type (1.23), each of which it can switch off for itself and its
 * subtypes (1.24). Switching off says first what it affects. A subtype shows what an ancestor switched off.
 */
function RootItems({ t, m, canEdit }: { t: ObjectType; m: Metamodel; canEdit: boolean }) {
  const { M } = useSession();
  const a = useAction();
  const [confirming, setConfirming] = useState<{ id: string; label: string; impact: RootItemImpact } | null>(null);
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  const off = rootExclusionsOf(m.objectTypes, t.id);
  const items = [
    ...m.root.attributes.map((x) => ({ id: x.id, label: x.name })),
    ...m.relationshipTypes.filter((r) => r.sourceTypeId === m.root.id || r.targetTypeId === m.root.id)
      .map((r) => ({ id: r.id, label: `${name(r.sourceTypeId)} ${r.name} ${name(r.targetTypeId)}` })),
  ];
  if (items.length === 0) return null;
  const offAbove = (id: string) => lineageOf(m.objectTypes, t.id).slice(1).find((x) => m.objectTypes.find((o) => o.id === x)?.rootExcludes.includes(id));
  const set = (id: string, inherited: boolean) => void a.run(async () => { await api.put(`${M}/object-types/${t.id}/root-items/${id}`, { inherited }); setConfirming(null); });
  const askToSwitchOff = (item: { id: string; label: string }) => void a.run(async () => {
    setConfirming({ ...item, impact: await api.get<RootItemImpact>(`${M}/object-types/${t.id}/root-items/${item.id}/impact`) });
  });
  const impact = confirming?.impact;
  return (
    <>
      <h4>{tr('From {{name}}', { name: m.root.name })}</h4>
      <p className="muted">{tr('Every type has these. Switching one off removes it from {{name}} and its subtypes.', { name: t.name })}</p>
      <ErrorMessage error={a.error} />
      <ul className="plain">
        {items.map((item) => {
          const above = off.has(item.id) ? offAbove(item.id) : undefined;
          return (
            <li key={item.id} className="row">
              <label className="check">
                <input
                  type="checkbox" checked={!off.has(item.id)} disabled={!canEdit || !!above || a.busy}
                  onChange={(e) => (e.target.checked ? set(item.id, true) : askToSwitchOff(item))}
                />
                {' '}{item.label}
              </label>
              {above && <span className="muted">{tr('Switched off on {{name}}', { name: name(above) })}</span>}
            </li>
          );
        })}
      </ul>
      {confirming && impact && (
        <div className="notice" role="alertdialog" aria-label={tr('Switch off {{name}}', { name: confirming.label })}>
          {impact.kind === 'attribute' && (
            <p>{impact.values > 0
              ? tr('{{count, number}} objects of {{type}} and its subtypes hold a value for {{name}}. The values stay stored but are hidden, and come back if you switch it on again.', { count: impact.values, type: t.name, name: confirming.label })
              : tr('No object of {{type}} or its subtypes holds a value for {{name}}.', { type: t.name, name: confirming.label })}</p>
          )}
          {impact.kind === 'relationship_type' && impact.relationshipCount > 0 && (
            <>
              <p>{tr('Objects of {{type}} and its subtypes have {{count, number}} of these relationships, archived ones included, so it cannot be switched off. Remove them first:', { type: t.name, count: impact.relationshipCount })}</p>
              <ul>{impact.relationships.map((r) => <li key={r.id}>{r.label} <span className="muted">· {r.workspaceName}</span></li>)}</ul>
            </>
          )}
          {impact.kind === 'relationship_type' && impact.relationshipCount === 0 && (
            <p>{tr('{{type}} and its subtypes will no longer have {{name}}.', { type: t.name, name: confirming.label })}</p>
          )}
          <div className="row">
            {!(impact.kind === 'relationship_type' && impact.relationshipCount > 0) && <button className="primary" disabled={a.busy} onClick={() => set(confirming.id, false)}>{tr('Switch off')}</button>}
            <button onClick={() => setConfirming(null)}>{tr('Cancel')}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** One relationship from this type's side. Its details and actions stay folded away until asked for. */
function RelationshipItem({ row, m, canEdit, startOpen }: { row: RelationshipRow; m: Metamodel; canEdit: boolean; startOpen: boolean }) {
  const { M } = useSession();
  const [open, setOpen] = useState(startOpen);
  const [edit, setEdit] = useState(false);
  const a = useAction();
  useEffect(() => { if (startOpen) setOpen(true); }, [startOpen]);
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  const r = row.relationship;
  const other = objectTypeOf(m, row.otherTypeId);
  return (
    <li id={r.id} className="mm-item">
      <div className="row">
        <button className="link" aria-expanded={open} aria-label={`${row.verb} ${name(row.otherTypeId)}`} onClick={() => setOpen(!open)}>
          <Disclosure open={open} /> <span aria-hidden>{row.direction === 'out' ? '→' : '←'}</span> <strong>{row.verb}</strong>
        </button>
        <Link to={`#${row.otherTypeId}`}>{other && <Swatch colour={other.colour} />} {name(row.otherTypeId)}</Link>
        {row.cardinality !== 'many_to_many' && <span className="badge">{cardinalityLabel(row.cardinality)}</span>}
        {row.inheritedFrom && <span className="muted">{tr('from {{name}}', { name: name(row.inheritedFrom) })}</span>}
      </div>
      {open && (
        <div className="item-body">
          <p className="muted">{tr('{{source}} {{name}} {{target}}, and reads back as “{{inverse}}”.', { source: name(r.sourceTypeId), name: r.name, target: name(r.targetTypeId), inverse: r.inverseName })} {[
            cardinalityLabel(r.cardinality), directionLabel(r.direction), tr('{{style}} line', { style: lineStyleLabel(r.lineStyle) }),
            r.containment ? tr('allows containment') : tr('no containment'), r.dataModel && tr('data model ends'), r.bundle && tr('bundles parallel lines'),
          ].filter(Boolean).join(' · ')}</p>
          <ErrorMessage error={a.error} />
          {canEdit && (
            <div className="row">
              <button onClick={() => setEdit(!edit)}>{tr('Edit')}</button>
              <button onClick={() => void a.run(() => api.del(`${M}/relationship-types/${r.id}`))}>{tr('Delete')}</button>
            </div>
          )}
          {edit && <RelationshipTypeForm m={m} initial={r} onDone={() => setEdit(false)} />}
          <Attributes url={`${M}/relationship-types/${r.id}/attributes`} attributes={r.attributes} objectTypes={m.objectTypes} root={m.root} canEdit={canEdit} onError={a} />
        </div>
      )}
    </li>
  );
}

/** Everything about one object type in one place (1.18). */
function TypeDetail({ t, m, canEdit, selection, onAddSubtype }: { t: ObjectType; m: Metamodel; canEdit: boolean; selection: Extract<Selection, { view: 'type' }>; onAddSubtype: () => void }) {
  const { M } = useSession();
  const navigate = useNavigate();
  const [edit, setEdit] = useState(false);
  const [addingRelationship, setAddingRelationship] = useState(false);
  const a = useAction();
  const isRoot = t.id === m.root.id;
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  const subtypes = m.objectTypes.filter((x) => (isRoot ? !x.parentTypeId : x.parentTypeId === t.id)).sort((x, y) => x.name.localeCompare(y.name));
  const relationships = relationshipsOf(m, t.id);
  const diagrams = diagramTypesOf(m, t.id);
  const remove = async () => {
    if (await a.run(() => api.del(`${M}/object-types/${t.id}`))) navigate(t.parentTypeId ? `#${t.parentTypeId}` : '/settings/metamodel');
  };
  return (
    <section className="panel" aria-labelledby="mm-title">
      <header className="panel-header">
        <h2 id="mm-title" tabIndex={-1}><Swatch colour={t.colour} /> {t.name}</h2>
        {canEdit && (
          <div className="row">
            <button onClick={() => setEdit(!edit)}>{tr('Edit')}</button>
            {!isRoot && <button onClick={() => void remove()}>{tr('Delete')}</button>}
          </div>
        )}
      </header>
      <ErrorMessage error={a.error} />
      {edit && <ObjectTypeForm initial={t} types={m.objectTypes} isRoot={isRoot} onDone={() => setEdit(false)} />}
      {isRoot && <p>{tr('The root type. Every type without a parent inherits what is defined here, and no object has it as its type. A type can switch off its attributes and relationship types.')}</p>}
      {t.parentTypeId && <p><Trans i18nKey="Specialises <a>{{name}}</a>" values={{ name: name(t.parentTypeId) }} components={{ a: <Link to={`#${t.parentTypeId}`} /> }} /></p>}
      {t.description && <p>{t.description}</p>}
      {!isRoot && <p className="muted">{[t.pluralName, shapeLabel(t.shape), t.hotkey && tr('canvas key {{key}}', { key: t.hotkey.toUpperCase() }), carriesChange(m.objectTypes, t.id) && tr('initiatives (carries change)')].filter(Boolean).join(' · ')}</p>}

      <h4>{isRoot ? tr('Types that inherit from it directly ({{total, number}})', { total: subtypes.length }) : tr('Subtypes ({{total, number}})', { total: subtypes.length })}</h4>
      {subtypes.length > 0 && <ul className="inline">{subtypes.map((x) => <li key={x.id}><Link to={`#${x.id}`}><Swatch colour={x.colour} /> {x.name}</Link></li>)}</ul>}
      {canEdit && !isRoot && <button onClick={onAddSubtype}>{tr('Add subtype')}</button>}

      <Attributes url={`${M}/object-types/${t.id}/attributes`} attributes={t.attributes} objectTypes={m.objectTypes} root={m.root} mergeable={isRoot} canEdit={canEdit} onError={a} />
      <Statuses t={t} m={m} canEdit={canEdit} />
      {!isRoot && <RootItems t={t} m={m} canEdit={canEdit} />}
      {!isRoot && <ConnectorSettingEditor t={t} m={m} canEdit={canEdit} />}

      <h4>{tr('Relationships ({{total, number}})', { total: relationships.length })}</h4>
      <ul className="plain">
        {relationships.map((row) => <RelationshipItem key={row.relationship.id} row={row} m={m} canEdit={canEdit} startOpen={selection.relationshipId === row.relationship.id} />)}
        {relationships.length === 0 && <li className="muted">{tr('No relationships yet.')}</li>}
      </ul>
      {canEdit && !addingRelationship && <button onClick={() => setAddingRelationship(true)}>{tr('Add relationship type')}</button>}
      {addingRelationship && <RelationshipTypeForm m={m} sourceTypeId={t.id} onDone={() => setAddingRelationship(false)} />}

      {!isRoot && <>
        <h4>{tr('Diagram types ({{total, number}})', { total: diagrams.length })}</h4>
        {diagrams.length > 0
          ? <ul className="inline">{diagrams.map((d) => <li key={d.id}><Link to={`#${d.id}`}>{d.name}</Link></li>)}</ul>
          : <p className="muted">{tr('No diagram type can show this yet.')}</p>}
      </>}
    </section>
  );
}

function TreeBranch({ node, selectedId, open, searching, onToggle, onPick }: { node: TreeNode; selectedId: string | null; open: ReadonlySet<string>; searching: boolean; onToggle: (id: string) => void; onPick: () => void }) {
  const { type: t, children } = node;
  const expanded = searching || open.has(t.id);
  return (
    <li>
      <div className={`mm-node${selectedId === t.id ? ' is-selected' : ''}`}>
        {children.length > 0
          ? <button className="link mm-toggle" aria-expanded={expanded} aria-label={expanded ? tr('Collapse {{name}}', { name: t.name }) : tr('Expand {{name}}', { name: t.name })} onClick={() => onToggle(t.id)}><Disclosure open={expanded} /></button>
          : <span className="mm-toggle" />}
        <Link to={`#${t.id}`} aria-current={selectedId === t.id ? 'true' : undefined} onClick={onPick}>
          <Swatch colour={t.colour} /> <span className="mm-node-name">{t.name}</span>
          {children.length > 0 && <span className="muted"> {children.length}</span>}
        </Link>
      </div>
      {expanded && children.length > 0 && (
        <ul>{children.map((c) => <TreeBranch key={c.type.id} node={c} selectedId={selectedId} open={open} searching={searching} onToggle={onToggle} onPick={onPick} />)}</ul>
      )}
    </li>
  );
}

/** Finding your way around: types with their subtypes folded beneath them, and the other views (1.18). */
function TypeTree({ m, selection, canEdit, onNewType, onPick }: { m: Metamodel; selection: Selection | null; canEdit: boolean; onNewType: () => void; onPick: () => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const selectedId = selection?.view === 'type' ? selection.typeId : null;
  const tree = typeTree(m.objectTypes, query);
  // A type chosen from elsewhere on the page must not stay hidden by an earlier search.
  useEffect(() => { if (selectedId && !treeHas(typeTree(m.objectTypes, query), selectedId)) setQuery(''); }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Opening a subtype from anywhere, such as a search, shows where it sits.
  useEffect(() => {
    if (!selectedId) return;
    const parents: string[] = [];
    for (let at = m.objectTypes.find((t) => t.id === selectedId)?.parentTypeId; at; at = m.objectTypes.find((t) => t.id === at)?.parentTypeId) parents.push(at);
    if (parents.length) setOpen((prev) => new Set([...prev, ...parents]));
  }, [selectedId, m.objectTypes]);
  const toggle = (id: string) => setOpen((prev) => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next; });
  return (
    <nav className="panel mm-tree" aria-label={tr('Metamodel')}>
      <header className="panel-header">
        <h2>{tr('Object types')} <span className="muted">{formatNumber(m.objectTypes.length)}</span></h2>
        {canEdit && <button onClick={onNewType}>{tr('New')}</button>}
      </header>
      <input type="search" placeholder={tr('Find a type')} aria-label={tr('Find a type')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="mm-branches">
        <li className={`mm-node${selectedId === m.root.id ? ' is-selected' : ''}`}>
          <span className="mm-toggle" />
          <Link to={`#${m.root.id}`} aria-current={selectedId === m.root.id ? 'true' : undefined} onClick={onPick}>
            <Swatch colour={m.root.colour} /> <span className="mm-node-name">{m.root.name}</span> <span className="muted">{tr('every type')}</span>
          </Link>
        </li>
      </ul>
      <ul className="mm-branches">
        {tree.map((n) => <TreeBranch key={n.type.id} node={n} selectedId={selectedId} open={open} searching={query.trim() !== ''} onToggle={toggle} onPick={onPick} />)}
      </ul>
      {tree.length === 0 && <p className="muted">{m.objectTypes.length ? tr('No type has that name.') : tr('No object types yet.')}</p>}
      <ul className="mm-branches mm-other">
        <li className={`mm-node${selection?.view === 'diagrams' ? ' is-selected' : ''}`}><span className="mm-toggle" /><Link to={`#${DIAGRAM_TYPES}`} aria-current={selection?.view === 'diagrams' ? 'true' : undefined} onClick={onPick}>{tr('Diagram types')} <span className="muted">{formatNumber(m.diagramTypes.length)}</span></Link></li>
        <li className={`mm-node${selection?.view === 'files' ? ' is-selected' : ''}`}><span className="mm-toggle" /><Link to={`#${FILES}`} aria-current={selection?.view === 'files' ? 'true' : undefined} onClick={onPick}>{tr('Import and export')}</Link></li>
      </ul>
    </nav>
  );
}

export function MetamodelPage() {
  const { M, org } = useSession();
  const canEdit = isAdministrator(org.roles);
  const { data: m, error } = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const [creating, setCreating] = useState<{ parentTypeId?: string } | null>(null);
  const [addingDiagram, setAddingDiagram] = useState(false);
  const { hash } = useLocation();
  const navigate = useNavigate();
  const selection = m ? resolveSelection(m, hash) : null;
  const shown = selection && (selection.view === 'type' ? selection.typeId : selection.view);
  const focusId = selection && selection.view !== 'files' ? selection.focusId : null;
  const detail = useRef<HTMLDivElement>(null);
  const settled = useRef(false);
  // Choosing something moves focus to it, so a keyboard user need not tab through the whole tree again.
  useEffect(() => {
    if (!shown) return;
    if (settled.current) detail.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: !!focusId });
    settled.current = true;
    if (focusId) document.getElementById(focusId)?.scrollIntoView({ block: 'center' });
  }, [shown, focusId]);
  if (error) return <ErrorMessage error={error} />;
  if (!m || !selection) return <p>{tr('Loading')}</p>;
  const selectedType = selection.view === 'type' ? objectTypeOf(m, selection.typeId) : undefined;
  const parentId = creating?.parentTypeId;
  return (
    <>
      {!canEdit && <p className="notice" role="status">{tr('You can read the metamodel, but only Administrators can change it.')}</p>}
      <div className="mm-workspace">
        <TypeTree m={m} selection={selection} canEdit={canEdit} onNewType={() => setCreating({})} onPick={() => setCreating(null)} />
        <div ref={detail} className="mm-detail">
          {creating && (
            <Panel title={parentId ? tr('New subtype of {{name}}', { name: m.objectTypes.find((t) => t.id === parentId)?.name }) : tr('New object type')}>
              <ObjectTypeForm types={m.objectTypes} {...(parentId ? { parentTypeId: parentId } : {})} onDone={(createdId) => { setCreating(null); if (createdId) navigate(`#${createdId}`); }} />
            </Panel>
          )}
          {!creating && selection.view === 'type' && selectedType && (
            <TypeDetail key={selectedType.id} t={selectedType} m={m} canEdit={canEdit} selection={selection} onAddSubtype={() => setCreating({ parentTypeId: selectedType.id })} />
          )}
          {!creating && selection.view === 'diagrams' && (
            <Panel title={tr('Diagram types')} actions={canEdit && <button onClick={() => setAddingDiagram(true)}>{tr('New diagram type')}</button>}>
              {addingDiagram && <DiagramTypeForm m={m} onDone={() => setAddingDiagram(false)} />}
              {m.diagramTypes.map((d) => <DiagramTypeCard key={d.id} d={d} m={m} canEdit={canEdit} />)}
              {m.diagramTypes.length === 0 && <p className="muted">{tr('No diagram types yet.')}</p>}
            </Panel>
          )}
          {!creating && selection.view === 'files' && <ImportAndExport canEdit={canEdit} />}
        </div>
      </div>
    </>
  );
}
