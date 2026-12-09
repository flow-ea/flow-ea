import { validateAttributes, type AttributeFilter, type EndMatch, type Metamodel, type RelationshipType } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { AttributeForm } from '../components/AttributeForm';
import { Modal } from '../components/Modal';
import { ErrorMessage, Panel, useAction } from '../components/ui';
import { useListSelection } from '../lib/selection';
import { useSession } from '../session';
import { CatalogueTree } from './CatalogueTree';
import { fromParams, soleType, toParams, type TypeChoice } from './catalogueTypes';
import { PAGE_SIZE, showValue } from './ObjectsPage';
import { excludedFromParams, listedRelationships, relationshipParams } from './relationshipFilter';
import { RelationshipTypeList } from './RelationshipTypeList';
import { useListParams, type Picker } from './picker';
import { pageStatus, tr } from '../i18n';

interface Row { id: string; relationshipTypeId: string; sourceId: string; targetId: string; sourceName: string; targetName: string; sourceTypeId: string; targetTypeId: string; attributes: Record<string, unknown> }
interface Page { total: number; items: Row[] }

function BatchEdit({ ids, type, onClose }: { ids: string[]; type: RelationshipType; onClose: () => void }) {
  const { W } = useSession();
  const a = useAction();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const shown = type.attributes.filter((d) => !d.unique);
  return (
    <Modal title={tr('Edit {{count, number}} relationships', { count: ids.length })} onClose={onClose}>
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        const chosen = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== ''));
        const defs = shown.filter((d) => Object.hasOwn(chosen, d.key));
        const { errors } = validateAttributes(defs, chosen);
        if (errors.length) { a.fail(errors[0]!.message, errors); return; }
        if (Object.keys(chosen).length === 0) { a.fail(tr('Set at least one value')); return; }
        void a.run(async () => { await api.post(`${W}/relationships/bulk`, { ids, attributes: chosen }); onClose(); });
      }}>
        <p className="muted">{tr('Fields you leave empty keep their current values.')}</p>
        <AttributeForm defs={shown.map((d) => ({ ...d, required: false }))} values={values} onChange={setValues} errors={a.fields} />
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy}>{tr('Update {{count, number}} relationships', { count: ids.length })}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Every relationship in the workspace, to inspect and batch edit (4.3). */
/** The relationship list (4.3). With a picker it chooses relationships for something else instead (9.14). */
export function RelationshipsPage({ picker }: { picker?: Picker } = {}) {
  const { M, W, org, workspace , canWrite: canWriteHere } = useSession();
  const canWrite = canWriteHere && !picker;
  const [params, setParams] = useListParams(picker);
  const [statusId, setStatusId] = useState('');
  const [q, setQ] = useState('');
  const [attr, setAttr] = useState<AttributeFilter | null>(null);
  const [sort, setSort] = useState<'created' | 'type' | 'source' | 'target'>('created');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState(false);
  const a = useAction();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const m = mm.data;
  const types = useMemo(() => m?.objectTypes ?? [], [m]);
  const allIds = useMemo(() => (m?.relationshipTypes ?? []).map((r) => r.id), [m]);
  const address = params.toString();
  const choice = useMemo(() => fromParams(types, new URLSearchParams(address)), [types, address]);
  const excluded = useMemo(() => excludedFromParams(allIds, new URLSearchParams(address)), [allIds, address]);
  const endMatch: EndMatch = params.get('end') === 'both' ? 'both' : 'either';
  const listed = useMemo(() => (m ? listedRelationships(m, choice, endMatch) : []), [m, choice, endMatch]);
  const write = (c: TypeChoice, x: ReadonlySet<string>, end: EndMatch) => setParams([...toParams(types, c), ...relationshipParams(allIds, x), ...(end === 'both' ? [['end', 'both'] as [string, string]] : [])]);
  const ticked = useMemo(() => listed.filter((r) => !excluded.has(r.id)).map((r) => r.id), [listed, excluded]);
  const nothing = !!m && ticked.length === 0;
  const objectTypeId = soleType(types, choice)?.id ?? '';
  const relationshipTypeId = ticked.length === 1 ? ticked[0]! : '';
  // Statuses belong to an object type and attributes to a relationship type, so they go when it does.
  useEffect(() => { setStatusId(''); }, [objectTypeId]);
  useEffect(() => { setAttr(null); }, [relationshipTypeId]);
  const body = useMemo(() => ({
    ...(choice.types ? { objectTypeIds: [...choice.types], endMatch } : {}),
    ...(ticked.length < listed.length ? { relationshipTypeIds: ticked } : {}),
    ...(statusId ? { endStatusIds: [statusId] } : {}),
    ...(q ? { q } : {}),
    ...(attr && (attr.op === 'set' || attr.op === 'not_set' || attr.value) ? { attributes: [attr] } : {}),
    sort, dir,
  }), [choice, endMatch, ticked, listed, statusId, q, attr, sort, dir]);
  useEffect(() => { setOffset(0); }, [body]);
  const rows = useQuery({
    queryKey: ['relationships', W, 'list', body, offset],
    queryFn: () => api.post<Page>(`${W}/relationships/query`, { ...body, limit: PAGE_SIZE, offset }),
    enabled: !!W && mm.isSuccess && !nothing,
    placeholderData: (previous) => previous,
  });
  const items = useMemo(() => (nothing ? [] : rows.data?.items ?? []), [nothing, rows.data]);
  const selection = useListSelection(useMemo(() => items.map((r) => r.id), [items]));
  if (!workspace) return <p>{tr('There are no workspaces yet. An Administrator can create one in Settings.')}</p>;
  const rel = (id: string) => m?.relationshipTypes.find((t) => t.id === id);
  const type = rel(relationshipTypeId);
  const typeName = (id: string) => m?.objectTypes.find((t) => t.id === id)?.name ?? '';
  const statuses = types.find((t) => t.id === objectTypeId)?.statuses ?? [];
  const selectedTypes = new Set(items.filter((r) => selection.selected.has(r.id)).map((r) => r.relationshipTypeId));
  const onlyType = selectedTypes.size === 1 ? rel([...selectedTypes][0]!) : undefined;
  const header = (key: typeof sort, label: string) => (
    <th className="sortable" aria-sort={sort === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => { if (sort === key) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(key); setDir('asc'); } }}>{label}{sort === key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button>
    </th>
  );
  const total = nothing ? 0 : rows.data?.total ?? 0;
  return (
    <div className="mm-workspace">
      {m && (
        <div className="filter-column">
          <CatalogueTree m={m} choice={choice} onChange={(c) => write(c, excluded, endMatch)} typesOnly>
            <label><span className="sr-only">{tr('Which ends must be a ticked type')}</span>
              <select value={endMatch} onChange={(e) => write(choice, excluded, e.target.value as EndMatch)}>
                <option value="either">{tr('Match either end')}</option>
                <option value="both">{tr('Match both ends')}</option>
              </select>
            </label>
          </CatalogueTree>
          <RelationshipTypeList listed={listed} allIds={allIds} excluded={excluded} onChange={(x) => write(choice, x, endMatch)} />
        </div>
      )}
      <div className="mm-detail">
    <Panel title={tr('Relationships')} actions={!picker && (
      <button onClick={() => void a.run(() => api.download(`${W}/relationships/export.csv${relationshipTypeId ? `?relationshipTypeId=${relationshipTypeId}` : ''}`, `${type?.name ?? 'relationships'}.csv`))}>{tr('Export CSV')}</button>
    )}>
      <div className="row filters">
        {statuses.length > 0 && (
          <label><span className="sr-only">{tr('Status')}</span>
            <select value={statusId} onChange={(e) => setStatusId(e.target.value)}>
              <option value="">{tr('Any status')}</option>
              {statuses.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <label><span className="sr-only">{tr('Search by object name')}</span><input type="search" placeholder={tr('Search by object name')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {type && type.attributes.length > 0 && (
          <span className="row">
            <label><span className="sr-only">{tr('Attribute')}</span>
              <select value={attr?.key ?? ''} onChange={(e) => setAttr(e.target.value ? { key: e.target.value, op: 'contains' } : null)}>
                <option value="">{tr('Any attributes')}</option>
                {type.attributes.map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}
              </select>
            </label>
            {attr && <label><span className="sr-only">{tr('Attribute value')}</span><input placeholder={tr('contains')} value={String(attr.value ?? '')} onChange={(e) => setAttr({ ...attr, value: e.target.value })} /></label>}
          </span>
        )}
      </div>
      {picker && selection.selected.size > 0 && (
        <div className="row" role="status">
          {tr('{{count, number}} selected', { count: selection.selected.size })}
          {picker.actions([...selection.selected], selection.clear)}
          <button onClick={selection.clear}>{tr('Clear')}</button>
        </div>
      )}
      {canWrite && selection.selected.size > 0 && (
        <div className="row" role="status">
          {tr('{{count, number}} selected', { count: selection.selected.size })}
          {onlyType && onlyType.attributes.length > 0 && <button className="primary" onClick={() => setEditing(true)}>{tr('Edit selected')}</button>}
          {selectedTypes.size > 1 && <span className="muted">{tr('Choose one relationship type to edit them together.')}</span>}
          {onlyType && onlyType.attributes.length === 0 && <span className="muted">{tr('This relationship type has no attributes to edit.')}</span>}
          <button onClick={selection.clear}>{tr('Clear')}</button>
        </div>
      )}
      <ErrorMessage error={rows.error ?? a.error} />
      <table className="catalogue">
        <thead>
          <tr>
            <th className="tight"><input type="checkbox" aria-label={tr('Select all on this page')} checked={items.length > 0 && selection.selected.size === items.length} onChange={(e) => (e.target.checked ? selection.selectAll() : selection.clear())} /></th>
            {header('source', tr('Source'))}{header('type', tr('Relationship'))}{header('target', tr('Target'))}<th>{tr('Attributes')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => {
            const t = rel(r.relationshipTypeId);
            return (
              <tr key={r.id} className={selection.selected.has(r.id) ? 'selected' : ''} onClick={(e) => { if (!(e.target as HTMLElement).closest('a, input')) selection.click(r.id, e); }}>
                <td className="tight"><input type="checkbox" aria-label={tr('Select {{source}} {{relationship}} {{target}}', { source: r.sourceName, relationship: t?.name, target: r.targetName })} checked={selection.selected.has(r.id)} onChange={() => selection.toggle(r.id)} /></td>
                <td><Link to={`/objects/${r.sourceId}`}>{r.sourceName}</Link> <span className="muted">{typeName(r.sourceTypeId)}</span></td>
                <td>{t?.name}{picker?.marked.has(r.id) && <> <span className="badge">{tr('In scope')}</span></>}</td>
                <td><Link to={`/objects/${r.targetId}`}>{r.targetName}</Link> <span className="muted">{typeName(r.targetTypeId)}</span></td>
                <td>{t?.attributes.filter((d) => r.attributes[d.key] !== undefined).map((d) => `${d.name}: ${showValue(d, r.attributes[d.key])}`).join(', ')}</td>
              </tr>
            );
          })}
          {(nothing || rows.data?.items.length === 0) && <tr><td colSpan={5} className="muted">{tr('No relationships found.')}</td></tr>}
        </tbody>
      </table>
      <div className="row pager">
        <span className="muted" role="status">{pageStatus(offset, PAGE_SIZE, total)}</span>
        <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>{tr('Previous')}</button>
        <button disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr('Next')}</button>
      </div>
      {editing && onlyType && <BatchEdit ids={[...selection.selected]} type={onlyType} onClose={() => { setEditing(false); selection.clear(); }} />}
    </Panel>
      </div>
    </div>
  );
}
