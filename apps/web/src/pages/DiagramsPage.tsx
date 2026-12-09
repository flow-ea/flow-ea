import { DIAGRAM_EDITED, DIAGRAM_SORTS, isKindOf, type DiagramEdited, type DiagramSort, type Metamodel } from '@flow-ea/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { DomainField, useDomains } from '../components/ObjectFields';
import { ErrorMessage, Field, Panel, useAction } from '../components/ui';
import { useSession, type ModelObject } from '../session';
import { NewHierarchyDiagram } from './NewHierarchyDiagram';
import { SubjectTypesPicker, useSubjectPreview } from '../components/SubjectTypes';
import { formatDateTime, formatNumber, pageStatus, tr } from '../i18n';
import { Trans } from 'react-i18next';
import { CatalogueTree } from './CatalogueTree';
import { fromParams, toFilter, toParams, type TypeChoice } from './catalogueTypes';

interface DiagramRow {
  id: string; name: string; description: string; pinned: boolean; typeName: string; subjectName: string | null; domainId: string | null;
  contributors: string[]; updatedAt: string; views: number; edits: number;
}

const columns = (): { key: DiagramSort; label: string }[] => [
  { key: 'name', label: tr('Name') }, { key: 'type', label: tr('Type') }, { key: 'subject', label: tr('Subject') },
  { key: 'contributors', label: tr('Contributors') }, { key: 'lastEdit', label: tr('Last edit') }, { key: 'views', label: tr('Views') }, { key: 'edits', label: tr('Edits') },
];

function NewDiagram({ metamodel, onClose }: { metamodel: Metamodel; onClose: () => void }) {
  const { W } = useSession();
  const navigate = useNavigate();
  const types = metamodel.diagramTypes;
  const [name, setName] = useState('');
  const [diagramTypeId, setDiagramTypeId] = useState(types.find((t) => t.renderer === 'graph')?.id ?? types[0]?.id ?? '');
  const [domainId, setDomainId] = useState('');
  const [rowTypeId, setRowTypeId] = useState('');
  const [columnTypeId, setColumnTypeId] = useState('');
  const [objectTypeId, setObjectTypeId] = useState('');
  const [attributeKeys, setAttributeKeys] = useState<string[]>([]);
  const chosen = types.find((t) => t.id === diagramTypeId);
  const axisTypes = metamodel.objectTypes.filter((t) => chosen?.objectTypeIds.some((id) => isKindOf(metamodel.objectTypes, t.id, id)));
  const catalogueType = metamodel.objectTypes.find((t) => t.id === objectTypeId);
  const [q, setQ] = useState('');
  const [subjectObjectId, setSubject] = useState('');
  // A subject is drawn with its neighbours round it, less the types unticked here (3.31).
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const subjectGraph = chosen?.renderer === 'graph' && !!subjectObjectId;
  const preview = useSubjectPreview(subjectGraph ? subjectObjectId : '', diagramTypeId);
  const a = useAction();
  const subjects = useQuery({ queryKey: ['objects', W, 'new-diagram', q], queryFn: () => api.get<ModelObject[]>(`${W}/objects?limit=50&q=${encodeURIComponent(q)}`) });
  const typeName = (id: string) => metamodel.objectTypes.find((t) => t.id === id)?.name;
  return (
    <Modal title={tr('New diagram')} onClose={onClose}>
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          const view = chosen?.renderer === 'matrix' ? { matrix: { rowTypeId, columnTypeId } } : chosen?.renderer === 'catalogue' ? { catalogue: { objectTypeId, attributeKeys } } : {};
          const d = await api.post<{ id: string }>(`${W}/diagrams`, {
            name, diagramTypeId, subjectObjectId: chosen?.renderer === 'graph' ? subjectObjectId || null : null, domainId: domainId || null, ...view,
            ...(subjectGraph && excluded.size ? { excludeObjectTypeIds: [...excluded] } : {}),
          });
          navigate(`/diagrams/${d.id}`);
        });
      }}>
        <Field label={tr('Name')} error={a.fields.find((f) => f.field === 'name')?.message}><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label={tr('Diagram type')} error={a.fields.find((f) => f.field === 'diagramTypeId')?.message}>
          <select value={diagramTypeId} onChange={(e) => { setDiagramTypeId(e.target.value); setExcluded(new Set()); }}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.renderer === 'graph' ? '' : ` (${t.renderer})`}</option>)}
          </select>
        </Field>
        {chosen?.renderer === 'graph' && (
          <>
            <Field label={tr('Find a subject object (optional)')} hint={tr('A diagram can be about an object of any type. Leave this empty for a general diagram.')}>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} />
            </Field>
            <Field label={tr('Subject')}>
              <select value={subjectObjectId} onChange={(e) => { setSubject(e.target.value); setExcluded(new Set()); }}>
                <option value="">{tr('None')}</option>
                {subjects.data?.map((o) => <option key={o.id} value={o.id}>{o.name} ({typeName(o.objectTypeId)})</option>)}
              </select>
            </Field>
            {subjectGraph && preview.data && <SubjectTypesPicker preview={preview.data} excluded={excluded} onChange={setExcluded} />}
            {subjectGraph && <ErrorMessage error={preview.error} />}
          </>
        )}
        {chosen?.renderer === 'matrix' && (
          <>
            <Field label={tr('Rows')} error={a.fields.find((f) => f.field === 'matrix')?.message}>
              <select value={rowTypeId} onChange={(e) => setRowTypeId(e.target.value)}><option value="">{tr('Choose…')}</option>{axisTypes.map((t) => <option key={t.id} value={t.id}>{t.pluralName}</option>)}</select>
            </Field>
            <Field label={tr('Columns')}>
              <select value={columnTypeId} onChange={(e) => setColumnTypeId(e.target.value)}><option value="">{tr('Choose…')}</option>{axisTypes.map((t) => <option key={t.id} value={t.id}>{t.pluralName}</option>)}</select>
            </Field>
          </>
        )}
        {chosen?.renderer === 'catalogue' && (
          <>
            <Field label={tr('Object type')} error={a.fields.find((f) => f.field === 'catalogue')?.message}>
              <select value={objectTypeId} onChange={(e) => { setObjectTypeId(e.target.value); setAttributeKeys([]); }}><option value="">{tr('Choose…')}</option>{axisTypes.map((t) => <option key={t.id} value={t.id}>{t.pluralName}</option>)}</select>
            </Field>
            {catalogueType && (
              <div className="checks">
                {catalogueType.attributes.map((d) => (
                  <label key={d.key} className="check">
                    <input type="checkbox" checked={attributeKeys.includes(d.key)} onChange={(e) => setAttributeKeys(e.target.checked ? [...attributeKeys, d.key] : attributeKeys.filter((k) => k !== d.key))} /> {d.name}
                  </label>
                ))}
              </div>
            )}
          </>
        )}
        <DomainField value={domainId} onChange={setDomainId} />
        <ErrorMessage error={a.error} />
        <div className="row">
          <button
            className="primary"
            disabled={a.busy || !diagramTypeId || (subjectGraph && !preview.data) || (chosen?.renderer === 'matrix' && !(rowTypeId && columnTypeId)) || (chosen?.renderer === 'catalogue' && !objectTypeId)}
          >{tr('Create diagram')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

const PAGE_SIZE = 50;
/** What the page keeps in its address besides the tree's `type`, `only` and `rel` (catalogueTypes.ts). */
const FILTER_KEYS = ['q', 'dtype', 'domain', 'shows', 'mine', 'edited'] as const;
const TREE_KEYS = ['type', 'only', 'rel'];

const editedLabels = (): Record<DiagramEdited, string> => ({
  week: tr('In the last week'), month: tr('In the last month'), quarter: tr('In the last three months'), stale: tr('Not for six months or more'),
});

/** Narrows the list to diagrams that draw an object, or whose subject it is (3.16). */
function ShowsObject({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { W } = useSession();
  const [q, setQ] = useState('');
  const chosen = useQuery({ queryKey: ['objects', W, value], queryFn: () => api.get<ModelObject>(`${W}/objects/${value}`), enabled: !!value });
  const found = useQuery({
    queryKey: ['objects', W, 'diagram-filter', q],
    queryFn: () => api.get<ModelObject[]>(`${W}/objects?limit=8&q=${encodeURIComponent(q.trim())}`),
    enabled: !value && !!q.trim(),
  });
  if (value) {
    return (
      <div className="row">
        <span>{chosen.data?.name ?? (chosen.isError ? tr('An object that no longer exists') : tr('Loading'))}</span>
        <button className="link" onClick={() => { setQ(''); onChange(''); }}>{tr('Clear')}</button>
      </div>
    );
  }
  return (
    <>
      <input type="search" aria-label={tr('Find an object')} placeholder={tr('Find an object')} value={q} onChange={(e) => setQ(e.target.value)} />
      {!!q.trim() && (
        <ul className="plain-list">
          {found.data?.map((o) => <li key={o.id}><button className="link" onClick={() => onChange(o.id)}>{o.name}</button></li>)}
          {found.data?.length === 0 && <li className="muted">{tr('No objects found.')}</li>}
        </ul>
      )}
    </>
  );
}

export function DiagramsPage() {
  const { W, M, workspace, canDraw: canWrite } = useSession();
  const [creating, setCreating] = useState(false);
  const [creatingHierarchy, setCreatingHierarchy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<DiagramRow | null>(null);
  const domains = useDomains();
  const a = useAction();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const types = useMemo(() => mm.data?.objectTypes ?? [], [mm.data]);

  // Every filter, the sort and the page live in the address, so Back and a shared link keep them (3.16).
  const [params, setParams] = useSearchParams();
  const address = params.toString();
  const choice = useMemo(() => fromParams(types, new URLSearchParams(address)), [types, address]);
  const noTypes = !!choice.types && choice.types.size === 0;
  const get = (key: string) => params.get(key) ?? '';
  const q = get('q');
  const sort = (DIAGRAM_SORTS as readonly string[]).includes(get('sort')) ? get('sort') as DiagramSort : 'name';
  const dir = get('dir') === 'desc' ? 'desc' : 'asc';
  const diagramTypeId = get('dtype');
  const domainId = get('domain');
  const showsObjectId = get('shows');
  const mine = get('mine') === '1';
  const edited = (DIAGRAM_EDITED as readonly string[]).includes(get('edited')) ? get('edited') as DiagramEdited : '';
  const page = Math.max(1, Number(get('page')) || 1);
  const offset = (page - 1) * PAGE_SIZE;
  const filtered = FILTER_KEYS.some((k) => params.has(k)) || TREE_KEYS.some((k) => params.has(k));

  /** Changes some of the address, going back to the first page unless the page is what changes. */
  const update = (changes: Record<string, string>, replace = false) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    if (!('page' in changes)) next.delete('page');
    return next;
  }, { replace });
  const choose = (c: TypeChoice) => setParams((prev) => {
    const next = new URLSearchParams([...prev].filter(([k]) => !TREE_KEYS.includes(k) && k !== 'page'));
    for (const [k, v] of toParams(types, c)) next.append(k, v);
    return next;
  });
  const clearFilters = () => setParams((prev) => new URLSearchParams([...prev].filter(([k]) => k === 'sort' || k === 'dir')));

  const body = {
    ...toFilter(choice), sort, dir, limit: PAGE_SIZE, offset,
    ...(q && { q }), ...(diagramTypeId && { diagramTypeId }), ...(domainId && { domainId }), ...(showsObjectId && { showsObjectId }),
    ...(mine && { mine }), ...(edited && { edited }),
  };
  const diagrams = useQuery({
    queryKey: ['diagrams', W, body],
    queryFn: () => api.post<{ items: DiagramRow[]; total: number }>(`${W}/diagrams/query`, body),
    enabled: !!W && mm.isSuccess && !noTypes,
    placeholderData: keepPreviousData,
  });
  const total = noTypes ? 0 : diagrams.data?.total ?? 0;
  const rows = noTypes ? [] : diagrams.data?.items;

  if (!workspace) return <p>{tr('There are no workspaces yet. An Administrator can create one in Settings.')}</p>;
  const hasGraphType = !!mm.data?.diagramTypes.length;
  const toggleSort = (key: DiagramSort) => update(sort === key ? { dir: dir === 'asc' ? 'desc' : '' } : { sort: key === 'name' ? '' : key, dir: '' });
  const pager = (
    <div className="row pager">
      <span className="muted" role="status">{pageStatus(offset, PAGE_SIZE, total)}</span>
      <button disabled={offset === 0} onClick={() => update({ page: page > 2 ? String(page - 1) : '' })}>{tr('Previous')}</button>
      <button disabled={offset + PAGE_SIZE >= total} onClick={() => update({ page: String(page + 1) })}>{tr('Next')}</button>
    </div>
  );

  return (
    <div className="mm-workspace">
      <div className="filter-column">
        {mm.data && (
          <CatalogueTree m={mm.data} choice={choice} onChange={choose}>
            <p className="muted">{tr('Ticking types shows only the diagrams whose subject is of one of them.')}</p>
            <Field label={tr('Diagram type')}>
              <select value={diagramTypeId} onChange={(e) => update({ dtype: e.target.value })}>
                <option value="">{tr('Any')}</option>
                {mm.data.diagramTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            {!!domains.data?.length && (
              <Field label={tr('Domain')}>
                <select value={domainId} onChange={(e) => update({ domain: e.target.value })}>
                  <option value="">{tr('Any domain')}</option>
                  <option value="none">{tr('No domain')}</option>
                  {domains.data.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </Field>
            )}
            <Field label={tr('Last edited')}>
              <select value={edited} onChange={(e) => update({ edited: e.target.value })}>
                <option value="">{tr('Any time')}</option>
                {DIAGRAM_EDITED.map((k) => <option key={k} value={k}>{editedLabels()[k]}</option>)}
              </select>
            </Field>
            {/* Not a Field: its buttons must not sit inside a label, which would press the first of them on any click. */}
            <div className="field" role="group" aria-label={tr('Shows object')}>
              <span className="field-label">{tr('Shows object')}</span>
              <ShowsObject value={showsObjectId} onChange={(id) => update({ shows: id })} />
            </div>
            <label className="check"><input type="checkbox" checked={mine} onChange={(e) => update({ mine: e.target.checked ? '1' : '' })} /> {tr('Only diagrams I have edited')}</label>
            {filtered && <button onClick={clearFilters}>{tr('Clear filters')}</button>}
          </CatalogueTree>
        )}
      </div>
      <div className="mm-detail">
        <Panel
          title={tr('Diagrams')}
          actions={canWrite && (
            <>
              <button disabled={!hasGraphType} onClick={() => setCreatingHierarchy(true)}>{tr('New hierarchy diagram')}</button>
              <button className="primary" disabled={!hasGraphType} onClick={() => setCreating(true)}>{tr('New diagram')}</button>
            </>
          )}
        >
          {mm.isSuccess && !hasGraphType && <p className="notice"><Trans i18nKey="The metamodel has no diagram types yet. An Administrator can add them in <a>Metamodel</a>." components={{ a: <Link to="/settings/metamodel" /> }} /></p>}
          <div className="row filters">
            <label><span className="sr-only">{tr('Search diagrams')}</span><input type="search" placeholder={tr('Search diagrams')} value={q} onChange={(e) => update({ q: e.target.value }, true)} /></label>
          </div>
          <ErrorMessage error={diagrams.error ?? a.error} />
          <table>
            <thead>
              <tr>
                {columns().map((c) => (
                  <th key={c.key} className="sortable" aria-sort={sort === c.key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button onClick={() => toggleSort(c.key)}>{c.label}{sort === c.key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button>
                  </th>
                ))}
                {canWrite && <th><span className="sr-only">{tr('Actions')}</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows?.map((d) => (
                <tr key={d.id}>
                  <td>{d.pinned && <span className="pin">{tr('Pinned ·')} </span>}<Link to={`/diagrams/${d.id}`}>{d.name}</Link></td>
                  <td>{d.typeName}</td>
                  <td>{d.subjectName}</td>
                  <td>{d.contributors.join(', ')}</td>
                  <td>{formatDateTime(d.updatedAt)}</td>
                  <td>{formatNumber(d.views)}</td>
                  <td>{formatNumber(d.edits)}</td>
                  {canWrite && (
                    <td className="row">
                      <button onClick={() => void a.run(() => api.patch(`${W}/diagrams/${d.id}`, { pinned: !d.pinned }))}>{d.pinned ? tr('Unpin') : tr('Pin')}</button>
                      <button onClick={() => void a.run(() => api.post(`${W}/diagrams/${d.id}/duplicate`))}>{tr('Duplicate')}</button>
                      {!!domains.data?.length && (
                        <label><span className="sr-only">{tr('Move {{name}} to a domain', { name: d.name })}</span>
                          <select value={d.domainId ?? ''} onChange={(e) => void a.run(() => api.patch(`${W}/diagrams/${d.id}`, { domainId: e.target.value || null }))}>
                            <option value="">{tr('No domain')}</option>
                            {domains.data.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        </label>
                      )}
                      <button className="danger" onClick={() => setConfirmDelete(d)}>{tr('Delete')}</button>
                    </td>
                  )}
                </tr>
              ))}
              {noTypes && <tr><td colSpan={8} className="muted">{tr('Tick one or more types to list the diagrams about their objects.')}</td></tr>}
              {!noTypes && rows?.length === 0 && <tr><td colSpan={8} className="muted">{tr('No diagrams found.')}</td></tr>}
            </tbody>
          </table>
          {pager}
          {creating && mm.data && <NewDiagram metamodel={mm.data} onClose={() => setCreating(false)} />}
          {creatingHierarchy && mm.data && <NewHierarchyDiagram metamodel={mm.data} onClose={() => setCreatingHierarchy(false)} />}
          {confirmDelete && (
            <Modal title={tr('Delete {{name}}?', { name: confirmDelete.name })} onClose={() => setConfirmDelete(null)}>
              <p>{tr('This deletes the diagram and its layout. Its objects and relationships stay in the model.')}</p>
              <div className="row">
                <button className="danger" onClick={async () => {
                  const id = confirmDelete.id;
                  setConfirmDelete(null);
                  await a.run(() => api.del(`${W}/diagrams/${id}`));
                }}>{tr('Delete diagram')}</button>
                <button onClick={() => setConfirmDelete(null)}>{tr('Cancel')}</button>
              </div>
            </Modal>
          )}
        </Panel>
      </div>
    </div>
  );
}
