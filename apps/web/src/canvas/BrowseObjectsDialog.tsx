import { canContain, familyOf, storedAttributes, type AttributeFilter, type Metamodel, type ObjectFilter, type ObjectType, type RecentObjectExtras } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { TypeOptions, useDomains } from '../components/ObjectFields';
import { ErrorMessage, Swatch } from '../components/ui';
import { useDebounced } from '../lib/debounce';
import { relationshipChoices } from '../pages/metamodelNavigation';
import { AttributeFilterRow } from '../pages/ObjectsPage';
import { useSession, type ModelObject } from '../session';
import { formatDateTime, pageStatus, tr } from '../i18n';

const PAGE_SIZE = 100;

type Picked = ReadonlyMap<string, ModelObject>;
type RecentObject = ModelObject & RecentObjectExtras;
/** An object in the tree, marked with whether this diagram can take it, so a parent already on it still opens. */
type TreeObject = ModelObject & Pick<RecentObjectExtras, 'unavailable'>;

const whyNot = (o: { unavailable?: RecentObjectExtras['unavailable'] }) => (o.unavailable === 'on_diagram' ? tr('Already on this diagram') : tr('This diagram cannot show it'));

/** The children of an object opened in the tree, each one marked as its parent was. */
function TreeChildren({ diagramId, placedCount, parent, depth, renderRow }: {
  diagramId: string; placedCount: number; parent: string; depth: number; renderRow: (o: TreeObject, depth: number) => ReactNode;
}) {
  const { W } = useSession();
  const children = useQuery({
    queryKey: ['objects', W, 'browse-children', diagramId, placedCount, parent],
    queryFn: () => api.post<{ items: TreeObject[] }>(`${W}/objects/query`, { parentId: parent, availableOnDiagramId: diagramId, sort: 'name', limit: 500 }),
  });
  if (children.isPending) return <tr><td colSpan={5} className="muted" style={{ paddingLeft: 24 * (depth + 1) }}>{tr('Loading')}</td></tr>;
  return <>{children.data?.items.map((o) => renderRow(o, depth))}</>;
}

/**
 * Adds existing objects to a diagram (3.4), from either of two tabs: one finds them with the catalogue's
 * filters, and the other lists what changed most recently, by anyone or only by me. What is ticked stays
 * ticked across both tabs, new searches and pages, so a selection can be built up from several.
 */
export function BrowseObjectsDialog({ metamodel, diagramId, types, placedCount, onAdd, onClose }: {
  metamodel: Metamodel; diagramId: string; types: ObjectType[];
  /** Changes when the diagram does, as what can be added depends on what is on it. */
  placedCount: number;
  onAdd: (objects: ModelObject[]) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<'existing' | 'recent'>('existing');
  const [picked, setPicked] = useState<Picked>(new Map());
  const set = (objects: ModelObject[], on: boolean) => {
    const next = new Map(picked);
    for (const o of objects) { if (on) next.set(o.id, o); else next.delete(o.id); }
    setPicked(next);
  };
  const tabButton = (id: typeof tab, label: string) => (
    <button type="button" role="tab" id={`browse-tab-${id}`} aria-selected={tab === id} aria-controls="browse-panel" className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>
  );
  return (
    <Modal title={tr('Add existing objects')} wide onClose={onClose}>
      <div className="tabs" role="tablist" aria-label={tr('Add existing objects')}>
        {tabButton('existing', tr('Add existing'))}
        {tabButton('recent', tr('Recently changed'))}
      </div>
      <div role="tabpanel" id="browse-panel" aria-labelledby={`browse-tab-${tab}`}>
        {tab === 'existing'
          ? <FindTab metamodel={metamodel} diagramId={diagramId} types={types} placedCount={placedCount} picked={picked} set={set} />
          : <RecentTab metamodel={metamodel} diagramId={diagramId} placedCount={placedCount} picked={picked} set={set} />}
      </div>
      <div className="row">
        <button className="primary" disabled={picked.size === 0} onClick={() => onAdd([...picked.values()])}>{tr('Add {{count, number}} to diagram', { count: picked.size })}</button>
        {picked.size > 0 && <button type="button" onClick={() => setPicked(new Map())}>{tr('Clear selection')}</button>}
        <button type="button" onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}

/** Objects the diagram can take, found with the catalogue's filters. */
function FindTab({ metamodel, diagramId, types, placedCount, picked, set }: {
  metamodel: Metamodel; diagramId: string; types: ObjectType[]; placedCount: number; picked: Picked; set: (objects: ModelObject[], on: boolean) => void;
}) {
  const { W } = useSession();
  const domains = useDomains();
  const [q, setQ] = useState('');
  const debouncedQ = useDebounced(q);
  const [typeId, setTypeId] = useState('');
  const [statusId, setStatusId] = useState('');
  const [domainId, setDomainId] = useState('');
  const [relatedType, setRelatedType] = useState('');
  const [attributes, setAttributes] = useState<AttributeFilter[]>([]);
  const [offset, setOffset] = useState(0);
  // Shown as a tree, as the catalogue shows one, when the type holds its own kind (4.1).
  const [flat, setFlat] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const type = types.find((t) => t.id === typeId);
  const family = typeId ? familyOf(metamodel.objectTypes, typeId) : [];
  const hasTree = family.some((id) => family.some((p) => canContain(metamodel, p, id)));
  const filterable = storedAttributes(type?.attributes ?? [...new Map(types.flatMap((t) => t.attributes).map((d) => [d.key, d])).values()]);
  const typeOf = (id: string) => metamodel.objectTypes.find((t) => t.id === id);
  const filter: ObjectFilter = useMemo(() => ({
    ...(typeId ? { objectTypeId: typeId } : {}),
    ...(debouncedQ ? { q: debouncedQ } : {}),
    ...(statusId ? { statusIds: [statusId] } : {}),
    ...(domainId ? { domainId } : {}),
    ...(relatedType === 'none'
      ? { related: { direction: 'any' as const, none: true } }
      : relatedType ? { related: { direction: 'any' as const, none: false, relationshipTypeId: relatedType } } : {}),
    ...(attributes.length ? { attributes: attributes.filter((f) => f.op === 'set' || f.op === 'not_set' || (f.value !== undefined && f.value !== '')) } : {}),
  }), [typeId, debouncedQ, statusId, domainId, relatedType, attributes]);
  // Any other filter lists matches wherever they sit, as the catalogue does.
  const asTree = hasTree && !flat && Object.keys(filter).every((k) => k === 'objectTypeId');
  useEffect(() => { setOffset(0); }, [filter, asTree]);
  const results = useQuery({
    queryKey: ['objects', W, 'browse', diagramId, placedCount, filter, asTree, offset],
    queryFn: () => api.post<{ total: number; items: TreeObject[] }>(`${W}/objects/query`, {
      ...filter, ...(asTree ? { parentId: 'root', availableOnDiagramId: diagramId } : { addableToDiagramId: diagramId }), sort: 'name', limit: PAGE_SIZE, offset,
    }),
    placeholderData: (previous) => previous,
  });
  const items = results.data?.items ?? [];
  const total = results.data?.total ?? 0;
  const addable = items.filter((o) => !o.unavailable);
  const allOnPage = addable.length > 0 && addable.every((o) => picked.has(o.id));
  const toggle = (id: string) => setExpanded((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const row = (o: TreeObject, depth: number): ReactNode => {
    const t = typeOf(o.objectTypeId);
    const status = t?.statuses.find((s) => s.id === o.statusId);
    const open = expanded.has(o.id);
    const children = o.childCount ?? 0;
    return (
      <Fragment key={o.id}>
        <tr
          className={`${picked.has(o.id) ? 'selected' : ''}${o.unavailable ? ' unavailable' : ''}`}
          onClick={(e) => { if (!o.unavailable && !(e.target as HTMLElement).closest('input, button')) set([o], !picked.has(o.id)); }}
        >
          <td className="tight"><input type="checkbox" aria-label={tr('Select {{name}}', { name: o.name })} disabled={!!o.unavailable} checked={picked.has(o.id)} onChange={(e) => set([o], e.target.checked)} /></td>
          <td className="browse-name" style={depth ? { paddingLeft: 8 + 22 * depth } : undefined}>
            {asTree && children > 0 ? (
              <button type="button" className="link tree-toggle" aria-expanded={open} aria-label={open ? tr('Collapse {{name}}', { name: o.name }) : tr('Expand {{name}}', { name: o.name })} onClick={() => toggle(o.id)}>
                {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              </button>
            ) : asTree ? <span className="tree-toggle" /> : null}
            {o.name}
            {children > 0 && <span className="muted"> · {children}</span>}
            {o.unavailable && <span className="muted"> · {whyNot(o)}</span>}
          </td>
          <td>{t && <><Swatch colour={t.colour} /> {t.name}</>}</td>
          <td>{status && <><Swatch colour={status.colour} /> {status.name}</>}</td>
          <td>{domains.data?.find((d) => d.id === o.domainId)?.name}</td>
        </tr>
        {asTree && open && <TreeChildren diagramId={diagramId} placedCount={placedCount} parent={o.id} depth={depth + 1} renderRow={row} />}
      </Fragment>
    );
  };
  return (
    <>
      <div className="row filters">
        <label><span className="sr-only">{tr('Search by name or attribute')}</span><input type="search" placeholder={tr('Search')} autoFocus value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label>
          <span className="sr-only">{tr('Filter by type')}</span>
          <select value={typeId} onChange={(e) => { setTypeId(e.target.value); setStatusId(''); setAttributes([]); }}>
            <option value="">{tr('All permitted types')}</option>
            <TypeOptions types={types} label={(t) => t.pluralName} />
          </select>
        </label>
        {!!type?.statuses.length && (
          <label>
            <span className="sr-only">{tr('Filter by status')}</span>
            <select value={statusId} onChange={(e) => setStatusId(e.target.value)}>
              <option value="">{tr('Any status')}</option>
              {type.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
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
        <label>
          <span className="sr-only">{tr('Filter by relationship')}</span>
          <select value={relatedType} onChange={(e) => setRelatedType(e.target.value)}>
            <option value="">{tr('Any relationships')}</option>
            <option value="none">{tr('Connected to nothing')}</option>
            {relationshipChoices(metamodel).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        {filterable.length > 0 && <button type="button" onClick={() => setAttributes([...attributes, { key: filterable[0]!.key, op: 'eq' }])}>{tr('Filter by attribute')}</button>}
        {hasTree && <label className="check"><input type="checkbox" checked={!flat} onChange={(e) => setFlat(!e.target.checked)} /> {tr('Show as tree')}</label>}
      </div>
      {attributes.map((f, i) => (
        <AttributeFilterRow key={i} defs={filterable} value={f} onChange={(next) => setAttributes(attributes.map((x, n) => (n === i ? next : x)))} onRemove={() => setAttributes(attributes.filter((_, n) => n !== i))} />
      ))}
      <ErrorMessage error={results.error} />
      <div className="browse-results">
        <table className="catalogue">
          <thead>
            <tr>
              <th className="tight"><input type="checkbox" aria-label={tr('Select all on this page')} checked={allOnPage} disabled={addable.length === 0} onChange={(e) => set(addable, e.target.checked)} /></th>
              <th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Status')}</th><th>{tr('Domain')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => row(o, 0))}
            {results.isSuccess && items.length === 0 && <tr><td colSpan={5} className="muted">{tr('No objects to add.')}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="row pager">
        <span className="muted" role="status">{total > 0 && asTree ? tr('{{position}} at the top level', { position: pageStatus(offset, PAGE_SIZE, total) }) : pageStatus(offset, PAGE_SIZE, total)}</span>
        <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>{tr('Previous')}</button>
        <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr('Next')}</button>
      </div>
    </>
  );
}

/**
 * Everything most recently changed, newest first, with who changed it last, or only what I changed last.
 * What the diagram cannot take is listed too, so nothing recent seems lost, but cannot be ticked.
 */
function RecentTab({ metamodel, diagramId, placedCount, picked, set }: {
  metamodel: Metamodel; diagramId: string; placedCount: number; picked: Picked; set: (objects: ModelObject[], on: boolean) => void;
}) {
  const { W } = useSession();
  const [mine, setMine] = useState(false);
  const [offset, setOffset] = useState(0);
  useEffect(() => { setOffset(0); }, [mine]);
  const results = useQuery({
    queryKey: ['objects', W, 'recent', diagramId, placedCount, mine, offset],
    queryFn: () => api.post<{ total: number; items: RecentObject[] }>(`${W}/objects/recent`, { diagramId, mine, limit: PAGE_SIZE, offset }),
    placeholderData: (previous) => previous,
  });
  const items = results.data?.items ?? [];
  const total = results.data?.total ?? 0;
  const addable = items.filter((o) => !o.unavailable);
  const allOnPage = addable.length > 0 && addable.every((o) => picked.has(o.id));
  const typeOf = (id: string) => metamodel.objectTypes.find((t) => t.id === id);
  return (
    <>
      <div className="row filters">
        <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> {tr('Just mine')}</label>
        <span className="muted hint">{mine ? tr('Objects whose last change was yours.') : tr('Objects changed by anyone, newest first.')}</span>
      </div>
      <ErrorMessage error={results.error} />
      <div className="browse-results">
        <table className="catalogue">
          <thead>
            <tr>
              <th className="tight"><input type="checkbox" aria-label={tr('Select all on this page')} checked={allOnPage} disabled={addable.length === 0} onChange={(e) => set(addable, e.target.checked)} /></th>
              <th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Changed by')}</th><th>{tr('Changed')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => {
              const t = typeOf(o.objectTypeId);
              return (
                <tr
                  key={o.id} className={`${picked.has(o.id) ? 'selected' : ''}${o.unavailable ? ' unavailable' : ''}`}
                  onClick={(e) => { if (!o.unavailable && !(e.target as HTMLElement).closest('input')) set([o], !picked.has(o.id)); }}
                >
                  <td className="tight"><input type="checkbox" aria-label={tr('Select {{name}}', { name: o.name })} disabled={!!o.unavailable} checked={picked.has(o.id)} onChange={(e) => set([o], e.target.checked)} /></td>
                  <td className="browse-name">{o.name}{o.unavailable && <span className="muted"> · {whyNot(o)}</span>}</td>
                  <td>{t && <><Swatch colour={t.colour} /> {t.name}</>}</td>
                  <td>{o.changedBy?.name ?? <span className="muted">{tr('Unknown')}</span>}</td>
                  <td>{formatDateTime(o.updatedAt)}</td>
                </tr>
              );
            })}
            {results.isSuccess && items.length === 0 && <tr><td colSpan={5} className="muted">{mine ? tr('Nothing you changed last.') : tr('No objects yet.')}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="row pager">
        <span className="muted" role="status">{pageStatus(offset, PAGE_SIZE, total)}</span>
        <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>{tr('Previous')}</button>
        <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr('Next')}</button>
      </div>
    </>
  );
}
