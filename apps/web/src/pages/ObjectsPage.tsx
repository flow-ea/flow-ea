import { canContain, familyOf, storedAttributes, usesLeanix, validateAttributes, type AttributeDef, type AttributeFilter, type Metamodel, type ObjectFilter, type ObjectType } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { AttributeForm, AttributeInput, defaultValues } from '../components/AttributeForm';
import { Modal } from '../components/Modal';
import { DomainField, DuplicateWarning, ParentField, TypeOptions, useDomains } from '../components/ObjectFields';
import { ErrorMessage, Field, Panel, Swatch, useAction } from '../components/ui';
import { linkLabel, safeUrl } from '../lib/links';
import { useListSelection } from '../lib/selection';
import { useSession, type ModelObject } from '../session';
import { CatalogueTree } from './CatalogueTree';
import { useListParams, type Picker } from './picker';
import { fromFilter, fromParams, soleType, toFilter, toParams, type TypeChoice } from './catalogueTypes';
import { pageStatus, tr } from '../i18n';
import { withUnit } from '../units';
import { Trans } from 'react-i18next';

export const PAGE_SIZE = 100;
interface Page { total: number; items: ModelObject[] }
interface SavedView { id: string; name: string; filter: Record<string, unknown> }

export function showValue(def: AttributeDef, v: unknown): string {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? tr('Yes') : tr('No');
  if (def.type === 'user' || def.type === 'reference') return tr('Set');
  if (def.type === 'url' && typeof v === 'string') return linkLabel(v);
  return def.type === 'number' ? withUnit(String(v), def.unit) : String(v);
}

/** A value in a table cell, with a web address as a short link rather than in full. */
export function AttributeValue({ def, value, leanix }: { def: AttributeDef; value: unknown; leanix: boolean }) {
  const url = def.type === 'url' ? safeUrl(value) : null;
  if (url) return <a href={url} target="_blank" rel="noopener noreferrer" title={url}>{linkLabel(url, leanix)}</a>;
  return <>{showValue(def, value)}</>;
}

function NewObject({ type, metamodel, onDone }: { type: ObjectType; metamodel: Metamodel; onDone: () => void }) {
  const { W } = useSession();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [statusId, setStatusId] = useState(type.statuses[0]?.id ?? '');
  const [parentId, setParentId] = useState('');
  const [parentRelationship, setParentRelationship] = useState('');
  const [domainId, setDomainId] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>(defaultValues(type.attributes));
  const a = useAction();

  const submit = () => {
    // Explicitly unset values are sent as empty, so that a cleared default stays cleared.
    const attributes = Object.fromEntries(type.attributes.map((d) => [d.key, values[d.key] ?? null]));
    const { errors } = validateAttributes(type.attributes, attributes);
    if (!name.trim()) errors.unshift({ field: 'name', message: tr('Enter a name') });
    if (errors.length) { a.fail(errors[0]!.message, errors); return; }
    void a.run(async () => {
      const o = await api.post<ModelObject>(`${W}/objects`, {
        objectTypeId: type.id, name: name.trim(), statusId: statusId || null, attributes, parentId: parentId || null, containmentRelationshipTypeId: parentRelationship || null, domainId: domainId || null,
      });
      onDone();
      navigate(`/objects/${o.id}`);
    });
  };

  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      <h3>{tr('New {{type}}', { type: type.name })}</h3>
      <Field label={tr('Name (required)')} error={a.fields.find((f) => f.field === 'name')?.message}>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <DuplicateWarning typeId={type.id} name={name} />
      {type.statuses.length > 0 && (
        <Field label={tr('Status')}>
          <select value={statusId} onChange={(e) => setStatusId(e.target.value)}>
            {type.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
      )}
      <ParentField metamodel={metamodel} typeId={type.id} value={parentId} onChange={setParentId} relationship={parentRelationship} onRelationship={setParentRelationship} error={a.fields.find((f) => f.field === 'parentId')?.message} />
      <DomainField value={domainId} onChange={setDomainId} />
      <AttributeForm defs={type.attributes} values={values} onChange={setValues} errors={a.fields} />
      <ErrorMessage error={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy}>{tr('Create {{type}}', { type: type.name })}</button>
        <button type="button" onClick={onDone}>{tr('Cancel')}</button>
      </div>
    </form>
  );
}

/** Children of a row in the tree, fetched only when someone opens it. */
function TreeChildren({ parent, depth, columns, renderRow }: {
  parent: string; depth: number; columns: number;
  renderRow: (o: ModelObject, depth: number) => React.ReactNode;
}) {
  const { W } = useSession();
  const children = useQuery({
    queryKey: ['objects', W, 'children', parent],
    queryFn: () => api.post<Page>(`${W}/objects/query`, { parentId: parent, limit: 500 }),
  });
  if (children.isPending) return <tr><td colSpan={columns} className="muted" style={{ paddingLeft: 24 * (depth + 1) }}>{tr('Loading')}</td></tr>;
  return <>{children.data?.items.map((o) => renderRow(o, depth))}</>;
}

function BulkEdit({ ids, types, onClose }: { ids: string[]; types: ObjectType[]; onClose: () => void }) {
  const { W } = useSession();
  const domains = useDomains();
  const a = useAction();
  const [status, setStatus] = useState('');
  const [domain, setDomain] = useState('keep');
  const [attrKey, setAttrKey] = useState('');
  const [attrValue, setAttrValue] = useState<unknown>('');
  const statuses = [...new Set(types.flatMap((t) => t.statuses.map((s) => s.name)))];
  // Only attributes every selected type has can be set on all of them.
  const shared = storedAttributes(types[0]?.attributes ?? []).filter((d) => !d.unique && types.every((t) => t.attributes.some((x) => x.key === d.key)));
  const def = shared.find((d) => d.key === attrKey);
  return (
    <Modal title={tr('Edit {{count, number}} objects', { count: ids.length })} onClose={onClose}>
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          await api.post(`${W}/objects/bulk`, {
            ids, ...(status ? { statusName: status } : {}), ...(domain === 'keep' ? {} : { domainId: domain || null }),
            ...(def ? { attributes: { [def.key]: attrValue === '' ? null : attrValue } } : {}),
          });
          onClose();
        });
      }}>
        <p className="muted">{tr('Only what you set here changes. Everything else on each object stays as it is.')}</p>
        {statuses.length > 0 && (
          <Field label={tr('Status')}>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{tr('Keep as it is')}</option>
              {statuses.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
        )}
        {!!domains.data?.length && (
          <Field label={tr('Domain')}>
            <select value={domain} onChange={(e) => setDomain(e.target.value)}>
              <option value="keep">{tr('Keep as it is')}</option>
              <option value="">{tr('No domain')}</option>
              {domains.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
        )}
        <Field label={tr('Attribute')} hint={shared.length === 0 ? tr('The selected types share no attribute that can be set together.') : undefined as never}>
          <select value={attrKey} onChange={(e) => { setAttrKey(e.target.value); setAttrValue(''); }} disabled={shared.length === 0}>
            <option value="">{tr('Keep as they are')}</option>
            {shared.map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}
          </select>
        </Field>
        {def && <Field label={tr('New value for {{name}}', { name: def.name })}><AttributeInput def={def} value={attrValue} onChange={setAttrValue} /></Field>}
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy}>{tr('Update {{count, number}} objects', { count: ids.length })}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** One filter row on an attribute, with the comparisons that suit its type. */
export function AttributeFilterRow({ defs, value, onChange, onRemove }: { defs: AttributeDef[]; value: AttributeFilter; onChange: (f: AttributeFilter) => void; onRemove: () => void }) {
  const def = defs.find((d) => d.key === value.key);
  const ops: [AttributeFilter['op'], string][] = def?.type === 'number' || def?.type === 'date'
    ? [['eq', tr('is')], ['gt', tr('above')], ['lt', tr('below')], ['set', tr('is set')], ['not_set', tr('is not set')]]
    : def?.type === 'text' || def?.type === 'long_text' || def?.type === 'url'
      ? [['contains', tr('contains')], ['eq', tr('is')], ['set', tr('is set')], ['not_set', tr('is not set')]]
      : [['eq', tr('is')], ['set', tr('is set')], ['not_set', tr('is not set')]];
  const hasOptions = def?.type === 'single_select' || def?.type === 'multi_select';
  return (
    <div className="row">
      <label><span className="sr-only">{tr('Attribute')}</span>
        <select value={value.key} onChange={(e) => onChange({ key: e.target.value, op: 'eq' })}>
          {defs.map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}
        </select>
      </label>
      <label><span className="sr-only">{tr('Comparison')}</span>
        <select value={value.op} onChange={(e) => onChange({ ...value, op: e.target.value as AttributeFilter['op'] })}>
          {ops.map(([op, label]) => <option key={op} value={op}>{label}</option>)}
        </select>
      </label>
      {value.op !== 'set' && value.op !== 'not_set' && (
        hasOptions ? (
          <label><span className="sr-only">{tr('Value')}</span>
            <select value={String(value.value ?? '')} onChange={(e) => onChange({ ...value, value: e.target.value })}>
              <option value="">{tr('Choose…')}</option>
              {def!.options.map((o) => <option key={o}>{o}</option>)}
            </select>
          </label>
        ) : def?.type === 'boolean' ? (
          <label><span className="sr-only">{tr('Value')}</span>
            <select value={String(value.value ?? '')} onChange={(e) => onChange({ ...value, value: e.target.value })}>
              <option value="">{tr('Choose…')}</option><option value="true">{tr('Yes')}</option><option value="false">{tr('No')}</option>
            </select>
          </label>
        ) : (
          <label><span className="sr-only">{tr('Value')}</span>
            <input type={def?.type === 'number' ? 'number' : def?.type === 'date' ? 'date' : 'text'} value={String(value.value ?? '')} onChange={(e) => onChange({ ...value, value: e.target.value })} />
          </label>
        )
      )}
      <button type="button" aria-label={tr('Remove this filter')} onClick={onRemove}>×</button>
    </div>
  );
}

/**
 * The catalogue (4.1, 4.2): the objects of the types ticked in the tree beside it. A single type,
 * with its subtypes, has its attributes as columns and containment as a tree. With a picker it
 * chooses objects for something else instead (9.14).
 */
export function ObjectsPage({ picker }: { picker?: Picker } = {}) {
  const { M, W, org, workspace , canWrite: canWriteHere } = useSession();
  const [params, setParams] = useListParams(picker);
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [statusIds, setStatusIds] = useState<string[]>([]);
  const [domainId, setDomainId] = useState('');
  const [attributes, setAttributes] = useState<AttributeFilter[]>([]);
  const [relatedNone, setRelatedNone] = useState(false);
  const [diagramId, setDiagramId] = useState('');
  const [sort, setSort] = useState('name');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [offset, setOffset] = useState(0);
  const [creating, setCreating] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [flat, setFlat] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [viewName, setViewName] = useState('');
  const [savingView, setSavingView] = useState(false);
  const canWrite = canWriteHere;
  const a = useAction();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const domains = useDomains();
  const diagrams = useQuery({ queryKey: ['diagrams', W, 'filter'], queryFn: () => api.get<{ id: string; name: string }[]>(`${W}/diagrams?limit=200`), enabled: !!W });
  const views = useQuery({ queryKey: ['views', W, 'objects'], queryFn: () => api.get<SavedView[]>(`${W}/views?kind=objects`), enabled: !!W });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 200);
    return () => clearTimeout(t);
  }, [q]);

  const types = useMemo(() => mm.data?.objectTypes ?? [], [mm.data]);
  const typeOf = (id: string) => types.find((t) => t.id === id);
  const address = params.toString();
  const choice = useMemo(() => fromParams(types, new URLSearchParams(address)), [types, address]);
  const type = soleType(types, choice);
  const typeId = type?.id ?? '';
  const noTypes = !!choice.types && choice.types.size === 0;
  const choose = (next: TypeChoice) => {
    // Statuses and attributes belong to a type, so they no longer apply once the list is of another.
    if (soleType(types, next)?.id !== typeId) { setStatusIds([]); setAttributes([]); if (sort.startsWith('attr:')) setSort('name'); }
    setParams(toParams(types, next));
  };
  const hasTree = !!mm.data && !!type && familyOf(types, typeId).some((id) => types.some((p) => familyOf(types, typeId).includes(p.id) && canContain(mm.data!, p.id, id)));
  const filter: ObjectFilter = useMemo(() => ({
    ...toFilter(choice),
    ...(debouncedQ ? { q: debouncedQ } : {}),
    ...(statusIds.length ? { statusIds } : {}),
    ...(domainId ? { domainId } : {}),
    ...(attributes.length ? { attributes: attributes.filter((f) => f.op === 'set' || f.op === 'not_set' || (f.value !== undefined && f.value !== '')) } : {}),
    ...(relatedNone ? { related: { direction: 'any' as const, none: true } } : {}),
    ...(diagramId ? { diagramId } : {}),
  }), [choice, debouncedQ, statusIds, domainId, attributes, relatedNone, diagramId]);
  const filtered = Object.keys(filter).some((k) => k !== 'objectTypeIds');
  const asTree = hasTree && !flat && !filtered && sort === 'name' && dir === 'asc';

  useEffect(() => { setOffset(0); }, [filter, sort, dir, asTree]);
  const query = { ...filter, ...(asTree ? { parentId: 'root' } : {}), sort, dir, limit: PAGE_SIZE, offset };
  const objects = useQuery({
    queryKey: ['objects', W, 'catalogue', query],
    queryFn: () => api.post<Page>(`${W}/objects/query`, query),
    enabled: !!W && mm.isSuccess && !noTypes,
    placeholderData: (previous) => previous,
  });
  const items = noTypes ? [] : objects.data?.items ?? [];
  const selection = useListSelection(useMemo(() => items.map((o) => o.id), [items]));

  if (!workspace) return <p>{tr('There are no workspaces yet. An Administrator can create one in Settings.')}</p>;
  const creatingType = creating ? typeOf(creating) : undefined;
  if (mm.isSuccess && types.length === 0) {
    return <p><Trans i18nKey="The metamodel has no object types yet. An Administrator can define them, or import them from a file, in <a>Metamodel</a>." components={{ a: <Link to="/settings/metamodel" /> }} /></p>;
  }
  const columns = storedAttributes(type?.attributes ?? []).filter((d) => d.type !== 'long_text').slice(0, 6);
  const listed = choice.types ? types.filter((t) => choice.types!.has(t.id)) : types;
  const filterable = storedAttributes(type?.attributes ?? [...new Map(listed.flatMap((t) => t.attributes).map((d) => [d.key, d])).values()]);
  const statuses = type?.statuses ?? [];
  const domainName = (id: string | null) => domains.data?.find((d) => d.id === id)?.name ?? '';
  const sortHeader = (key: string, label: string) => (
    <th key={key} className="sortable" aria-sort={sort === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => { if (sort === key) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(key); setDir('asc'); } }}>{label}{sort === key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button>
    </th>
  );
  const colSpan = 5 + (type ? columns.length : 1);
  const onRowClick = (e: MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest('a, button, input')) return;
    selection.click(id, e);
  };
  const row = (o: ModelObject, depth: number): React.ReactNode => {
    const t = typeOf(o.objectTypeId);
    const s = t?.statuses.find((x) => x.id === o.statusId);
    const open = expanded.has(o.id);
    return (
      <FragmentRow key={o.id}>
        <tr className={selection.selected.has(o.id) ? 'selected' : ''} onClick={(e) => onRowClick(e, o.id)}>
          <td className="tight"><input type="checkbox" aria-label={tr('Select {{name}}', { name: o.name })} checked={selection.selected.has(o.id)} onChange={() => selection.toggle(o.id)} /></td>
          <td style={depth ? { paddingLeft: 8 + 22 * depth } : undefined}>
            {asTree && (o.childCount ?? 0) > 0 ? (
              <button className="link tree-toggle" aria-expanded={open} aria-label={open ? tr('Collapse {{name}}', { name: o.name }) : tr('Expand {{name}}', { name: o.name })} onClick={() => setExpanded((prev) => {
                const next = new Set(prev);
                if (next.has(o.id)) next.delete(o.id); else next.add(o.id);
                return next;
              })}>{open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}</button>
            ) : asTree ? <span className="tree-toggle" /> : null}
            <Link to={`/objects/${o.id}`}>{o.name}</Link>
            {(o.childCount ?? 0) > 0 && <span className="muted"> · {o.childCount}</span>}
            {picker?.marked.has(o.id) && <> <span className="badge">{tr('In scope')}</span></>}
          </td>
          {!type && <td>{t && <><Swatch colour={t.colour} /> {t.name}</>}</td>}
          <td>{s && <><Swatch colour={s.colour} /> {s.name}</>}</td>
          <td>{domainName(o.domainId)}</td>
          {type && columns.map((d) => <td key={d.key}><AttributeValue def={d} value={o.attributes[d.key]} leanix={usesLeanix(mm.data)} /></td>)}
          <td className="muted">{type && o.objectTypeId !== type.id ? t?.name : ''}</td>
        </tr>
        {asTree && open && <TreeChildren parent={o.id} depth={depth + 1} columns={colSpan} renderRow={row} />}
      </FragmentRow>
    );
  };
  const applyView = (v: SavedView) => {
    const f = v.filter as ObjectFilter & { sort?: string; dir?: 'asc' | 'desc' };
    setParams(toParams(types, fromFilter(types, f)));
    setQ(f.q ?? '');
    setStatusIds(f.statusIds ?? []);
    setDomainId(f.domainId ?? '');
    setAttributes(f.attributes ?? []);
    setRelatedNone(f.related?.none ?? false);
    setDiagramId(f.diagramId ?? '');
    setSort(f.sort ?? 'name');
    setDir(f.dir ?? 'asc');
  };
  const total = noTypes ? 0 : objects.data?.total ?? 0;

  return (
    <div className="mm-workspace">
      {mm.data && <CatalogueTree m={mm.data} choice={choice} onChange={choose} />}
      <div className="mm-detail">
        <Panel
          title={type ? type.pluralName : choice.types ? tr('{{shown, number}} of {{count, number}} types', { shown: choice.types.size, count: types.length }) : tr('Catalogue')}
          actions={(
            <>
              {!picker && type && <button onClick={() => void a.run(() => api.download(`${W}/objects/export.csv?objectTypeId=${type.id}`, `${type.pluralName}.csv`))}>{tr('Export CSV')}</button>}
              {canWrite && !picker && (
                <label className="row">
                  <span className="sr-only">{tr('Create an object of type')}</span>
                  <select value="" onChange={(e) => setCreating(e.target.value || null)}>
                    <option value="">{tr('New object…')}</option>
                    <TypeOptions types={types} label={(t) => t.name} />
                  </select>
                </label>
              )}
            </>
          )}
        >
          {creatingType && mm.data && <NewObject key={creatingType.id} type={creatingType} metamodel={mm.data} onDone={() => setCreating(null)} />}
          <div className="row filters">
            <label>
              <span className="sr-only">{tr('Search by name or attribute')}</span>
              <input type="search" placeholder={tr('Search')} value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            {statuses.length > 0 && (
              <label>
                <span className="sr-only">{tr('Filter by status')}</span>
                <select value={statusIds[0] ?? ''} onChange={(e) => setStatusIds(e.target.value ? [e.target.value] : [])}>
                  <option value="">{tr('Any status')}</option>
                  {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            )}
            {!!domains.data?.length && (
              <label>
                <span className="sr-only">{tr('Filter by domain')}</span>
                <select value={domainId} onChange={(e) => setDomainId(e.target.value)}>
                  <option value="">{tr('Any domain')}</option>
                  <option value="none">{tr('No domain')}</option>
                  {domains.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
            )}
            <label className="check"><input type="checkbox" checked={relatedNone} onChange={(e) => setRelatedNone(e.target.checked)} /> {tr('Connected to nothing')}</label>
            <label>
              <span className="sr-only">{tr('Filter by diagram')}</span>
              <select value={diagramId} onChange={(e) => setDiagramId(e.target.value)}>
                <option value="">{tr('On any diagram or none')}</option>
                {diagrams.data?.map((d) => <option key={d.id} value={d.id}>{tr('On {{name}}', { name: d.name })}</option>)}
              </select>
            </label>
            {filterable.length > 0 && <button onClick={() => setAttributes([...attributes, { key: filterable[0]!.key, op: 'eq' }])}>{tr('Filter by attribute')}</button>}
            {hasTree && <label className="check"><input type="checkbox" checked={!flat} onChange={(e) => setFlat(!e.target.checked)} /> {tr('Show as tree')}</label>}
          </div>
          {attributes.map((f, i) => (
            <AttributeFilterRow key={i} defs={filterable} value={f} onChange={(next) => setAttributes(attributes.map((x, n) => (n === i ? next : x)))} onRemove={() => setAttributes(attributes.filter((_, n) => n !== i))} />
          ))}
          <div className="row filters">
            <label>
              <span className="sr-only">{tr('Saved views')}</span>
              <select value="" onChange={(e) => { const v = views.data?.find((x) => x.id === e.target.value); if (v) applyView(v); }} disabled={!views.data?.length}>
                <option value="">{views.data?.length ? tr('Open a saved view…') : tr('No saved views yet')}</option>
                {views.data?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            {picker ? null : savingView ? (
              <form className="row" onSubmit={(e) => {
                e.preventDefault();
                void a.run(async () => {
                  await api.post(`${W}/views`, { kind: 'objects', name: viewName, filter: { ...filter, sort, dir } });
                  setViewName('');
                  setSavingView(false);
                });
              }}>
                <label><span className="sr-only">{tr('View name')}</span><input placeholder={tr('View name')} autoFocus value={viewName} onChange={(e) => setViewName(e.target.value)} /></label>
                <button className="primary">{tr('Save view')}</button>
                <button type="button" onClick={() => setSavingView(false)}>{tr('Cancel')}</button>
              </form>
            ) : <button onClick={() => setSavingView(true)}>{tr('Save this view')}</button>}
            <span className="spacer" />
            {picker && selection.selected.size > 0 && (
              <span className="row" role="status">
                {tr('{{count, number}} selected', { count: selection.selected.size })}
                {picker.actions([...selection.selected], selection.clear)}
                <button onClick={selection.clear}>{tr('Clear')}</button>
              </span>
            )}
            {canWrite && !picker && selection.selected.size > 0 && (
              <span className="row" role="status">
                {tr('{{count, number}} selected', { count: selection.selected.size })}
                <button className="primary" onClick={() => setBulk(true)}>{tr('Edit selected')}</button>
                <button onClick={selection.clear}>{tr('Clear')}</button>
              </span>
            )}
          </div>
          <ErrorMessage error={objects.error ?? mm.error ?? a.error} />
          <div className="table-scroll">
            <table className="catalogue">
              <thead>
                <tr>
                  <th className="tight"><input type="checkbox" aria-label={tr('Select all on this page')} checked={items.length > 0 && selection.selected.size === items.length} onChange={(e) => (e.target.checked ? selection.selectAll() : selection.clear())} /></th>
                  {sortHeader('name', tr('Name'))}
                  {!type && sortHeader('type', tr('Type'))}
                  {sortHeader('status', tr('Status'))}
                  {sortHeader('domain', tr('Domain'))}
                  {type && columns.map((d) => sortHeader(`attr:${d.key}`, d.name))}
                  <th><span className="sr-only">{tr('Subtype')}</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((o) => row(o, 0))}
                {noTypes && <tr><td colSpan={colSpan} className="muted">{tr('Tick one or more types to list their objects.')}</td></tr>}
                {!noTypes && objects.data?.items.length === 0 && <tr><td colSpan={colSpan} className="muted">{tr('No objects found.')}</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="row pager">
            <span className="muted" role="status">
              {total > 0 && asTree ? tr('{{position}} at the top level', { position: pageStatus(offset, PAGE_SIZE, total) }) : pageStatus(offset, PAGE_SIZE, total)}
            </span>
            <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>{tr('Previous')}</button>
            <button disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr('Next')}</button>
          </div>
          {bulk && (
            <BulkEdit
              ids={[...selection.selected]}
              types={[...new Set(items.filter((o) => selection.selected.has(o.id)).map((o) => o.objectTypeId))].flatMap((id) => { const t = typeOf(id); return t ? [t] : []; })}
              onClose={() => { setBulk(false); selection.clear(); }}
            />
          )}
        </Panel>
      </div>
    </div>
  );
}

const FragmentRow = ({ children }: { children: React.ReactNode }) => <>{children}</>;
