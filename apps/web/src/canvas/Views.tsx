import { matrixOptionFits, relationshipTypeOf, usesLeanix, type DiagramSettings, type MatrixSettings, type Metamodel } from '@flow-ea/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Settings2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { MatrixFields, matrixChoiceReady, matrixRelationships, type MatrixChoice } from '../components/MatrixFields';
import { ErrorMessage, useAction } from '../components/ui';
import { AttributeValue, PAGE_SIZE } from '../pages/ObjectsPage';
import { useSession, type ModelObject } from '../session';
import { ThemeSelect, useTheme, type Theme } from '../theme';
import './canvas.css';
import { exportElementImage } from './exportImage';
import { ExportMenu } from './ExportMenu';
import type { DiagramInfo } from './useDiagram';
import { pageStatus, tr } from '../i18n';
import { Trans } from 'react-i18next';

/** A link to an object's page, which a share-link viewer cannot open, so they see its name only (11.1). */
function ObjectLink({ id, children }: { id: string; children: React.ReactNode }) {
  const { shared } = useSession();
  return shared ? <>{children}</> : <Link to={`/objects/${id}`}>{children}</Link>;
}

function ViewFrame({ info, typeName, children, onImage }: { info: DiagramInfo; typeName: string; children: React.ReactNode; onImage: (format: 'png' | 'svg', theme: Theme) => Promise<void> }) {
  const { W, shared } = useSession();
  useEffect(() => { void api.post(`${W}/diagrams/${info.id}/view`).catch(() => undefined); }, [W, info.id]);
  return (
    <main className="view-page">
      <header className="view-header">
        {!shared && <Link to="/diagrams" aria-label={tr('Back to diagrams')} title={tr('Back to diagrams')}><ArrowLeft size={16} aria-hidden /></Link>}
        <div className="canvas-title"><strong>{info.name}</strong><span className="muted">{typeName}</span></div>
        <span className="spacer" />
        {!shared && <ExportMenu diagramId={info.id} name={info.name} onImage={onImage} />}
        <ThemeSelect />
      </header>
      {info.description && <p className="muted">{info.description}</p>}
      {children}
    </main>
  );
}

interface MatrixObject { id: string; name: string; objectTypeId: string }
interface MatrixData {
  rows: { items: MatrixObject[]; total: number };
  columns: { items: MatrixObject[]; total: number };
  /** A derived option comes through a connector type (2.18): it can be read here, and is made by drawing. */
  options: { relationshipTypeId: string; label: string; from: 'row' | 'column'; derived?: boolean }[];
  cells: { relationshipId: string; relationshipTypeId: string; rowId: string; columnId: string; from: 'row' | 'column'; viaObjectId?: string; viaName?: string }[];
}
const LIMIT = 40;

/** Changes the axes of a matrix and the relationships it shows (3.14). */
function MatrixSettingsDialog({ info, metamodel, view, onSave, onClose }: {
  info: DiagramInfo; metamodel: Metamodel; view: MatrixSettings; onSave: (next: MatrixSettings) => Promise<void>; onClose: () => void;
}) {
  const a = useAction();
  const [value, setValue] = useState<MatrixChoice>(() => {
    // Types chosen earlier that no longer join the axes are dropped here, as the grid passes them over.
    const joining = matrixRelationships(metamodel, view).map((r) => r.id);
    const chosen = view.relationshipTypeIds.filter((id) => joining.includes(id));
    return { rowTypeId: view.rowTypeId, columnTypeId: view.columnTypeId, relationshipTypeIds: chosen.length ? chosen : null };
  });
  return (
    <Modal title={tr('Axes and relationships')} onClose={onClose}>
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        // A name filter was typed for the type its axis had, so it goes when that changes.
        void a.run(() => onSave({
          rowTypeId: value.rowTypeId, columnTypeId: value.columnTypeId, relationshipTypeIds: value.relationshipTypeIds ?? [],
          rowQ: value.rowTypeId === view.rowTypeId ? view.rowQ : '', columnQ: value.columnTypeId === view.columnTypeId ? view.columnQ : '',
        })).then((done) => { if (done) onClose(); });
      }}>
        <MatrixFields metamodel={metamodel} diagramTypeId={info.diagramTypeId} value={value} onChange={setValue} />
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy || !matrixChoiceReady(value)}>{tr('Save')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** One type on each axis, relationships in the cells, created or removed from the cell (3.14). */
export function MatrixView({ info, metamodel }: { info: DiagramInfo; metamodel: Metamodel }) {
  // Its axes and filters are the diagram's own, so a read-only model still lets them change (15.19).
  const { W, canWrite: canEdit, canDraw } = useSession();
  const { theme } = useTheme();
  const view = info.settings.matrix!;
  const [rowQ, setRowQ] = useState(view.rowQ);
  const [columnQ, setColumnQ] = useState(view.columnQ);
  const [choosing, setChoosing] = useState(false);
  const [rowOffset, setRowOffset] = useState(0);
  const [columnOffset, setColumnOffset] = useState(0);
  const [cell, setCell] = useState<{ row: MatrixObject; column: MatrixObject } | null>(null);
  const a = useAction();
  const qc = useQueryClient();
  const table = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams({ limit: String(LIMIT), rowOffset: String(rowOffset), columnOffset: String(columnOffset), ...(rowQ ? { rowQ } : {}), ...(columnQ ? { columnQ } : {}) });
  const m = useQuery({ queryKey: ['matrix', W, info.id, params.toString()], queryFn: () => api.get<MatrixData>(`${W}/diagrams/${info.id}/matrix?${params}`), placeholderData: (p) => p });
  const typeName = (id: string) => metamodel.objectTypes.find((t) => t.id === id)?.pluralName ?? '';
  const data = m.data;
  const at = (rowId: string, columnId: string) => data?.cells.filter((c) => c.rowId === rowId && c.columnId === columnId) ?? [];
  const label = (c: { relationshipTypeId: string; from: 'row' | 'column' }) => data?.options.find((o) => o.relationshipTypeId === c.relationshipTypeId && o.from === c.from)?.label ?? '';
  const save = async (next: MatrixSettings) => { await api.post(`${W}/diagrams/${info.id}/ops`, { ops: [{ op: 'update_settings', settings: { matrix: next } }] }, { route: 'canvas' }); };
  const showFilters = (f: { rowQ: string; columnQ: string }) => { setRowQ(f.rowQ); setColumnQ(f.columnQ); setRowOffset(0); setColumnOffset(0); };
  const filtersChanged = rowQ !== view.rowQ || columnQ !== view.columnQ;
  const refresh = () => qc.invalidateQueries({ queryKey: ['matrix', W, info.id] });
  const create = (rowId: string, columnId: string, o: MatrixData['options'][number]) => a.run(async () => {
    await api.post(`${W}/relationships`, { relationshipTypeId: o.relationshipTypeId, sourceId: o.from === 'row' ? rowId : columnId, targetId: o.from === 'row' ? columnId : rowId, attributes: {} }, { route: 'canvas' });
    await refresh();
  });
  const options = data?.options;
  // What can be made depends on the two objects' own types, since a relationship defined on a subtype fits only some cells.
  const creatableAt = useMemo(() => {
    const known = new Map<string, MatrixData['options']>();
    return (row: MatrixObject, column: MatrixObject) => {
      if (row.id === column.id) return [];
      const key = `${row.objectTypeId} ${column.objectTypeId}`;
      if (!known.has(key)) {
        known.set(key, (options ?? []).filter((o) => {
          const type = relationshipTypeOf(metamodel, o.relationshipTypeId);
          return !o.derived && type && matrixOptionFits(metamodel.objectTypes, view, { type, from: o.from }, row.objectTypeId, column.objectTypeId);
        }));
      }
      return known.get(key)!;
    };
  }, [options, metamodel, view]);
  const clickCell = (row: MatrixObject, column: MatrixObject) => {
    const existing = at(row.id, column.id);
    const creatable = creatableAt(row, column);
    if (existing.length === 0 && creatable.length === 1) void create(row.id, column.id, creatable[0]!);
    else setCell({ row, column });
  };
  const open = cell && data ? { ...cell, existing: at(cell.row.id, cell.column.id) } : null;
  const free = open ? creatableAt(open.row, open.column).filter((o) => !open.existing.some((e) => e.relationshipTypeId === o.relationshipTypeId && e.from === o.from)) : [];
  return (
    <ViewFrame
      info={info} typeName={tr('Matrix of {{rows}} and {{columns}}', { rows: typeName(view.rowTypeId), columns: typeName(view.columnTypeId) })}
      onImage={(format, t) => exportElementImage(table.current!, format, t, theme, info.name)}
    >
      <div className="row filters">
        <label><span className="sr-only">{tr('Filter rows')}</span><input type="search" maxLength={200} placeholder={tr('Filter {{name}}', { name: typeName(view.rowTypeId) })} value={rowQ} onChange={(e) => { setRowQ(e.target.value); setRowOffset(0); }} /></label>
        <label><span className="sr-only">{tr('Filter columns')}</span><input type="search" maxLength={200} placeholder={tr('Filter {{name}}', { name: typeName(view.columnTypeId) })} value={columnQ} onChange={(e) => { setColumnQ(e.target.value); setColumnOffset(0); }} /></label>
        {filtersChanged && canDraw && <button disabled={a.busy} onClick={() => void a.run(() => save({ ...view, rowQ, columnQ }))}>{tr('Save filters')}</button>}
        {filtersChanged && <button onClick={() => showFilters(view)}>{tr('Reset filters')}</button>}
        {canDraw && <button onClick={() => setChoosing(true)}><Settings2 size={14} aria-hidden /> {tr('Axes and relationships')}</button>}
        {data && (
          <span className="muted" role="status">
            {tr('{{rows, number}} rows and {{columns, number}} columns.', { rows: data.rows.total, columns: data.columns.total })} {canEdit && (data.options.length ? tr('Select a cell to connect or disconnect the two.') : tr('This diagram type allows no relationship between them.'))}
          </span>
        )}
      </div>
      <ErrorMessage error={m.error ?? a.error} />
      <div className="matrix-scroll">
        <div ref={table} className="matrix-capture">
          <table className="matrix">
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">{tr('Row')}</span></th>
                {data?.columns.items.map((c) => <th key={c.id} scope="col"><ObjectLink id={c.id}>{c.name}</ObjectLink></th>)}
              </tr>
            </thead>
            <tbody>
              {data?.rows.items.map((r) => (
                <tr key={r.id}>
                  <th scope="row"><ObjectLink id={r.id}>{r.name}</ObjectLink></th>
                  {data.columns.items.map((c) => {
                    const here = at(r.id, c.id);
                    const text = here.map(label).join(', ');
                    const name = tr('{{row}} and {{column}}: {{relationships}}', { row: r.name, column: c.name, relationships: text || tr('not related') });
                    return (
                      <td key={c.id} className={here.length ? 'filled' : ''}>
                        {(canEdit && (here.length > 0 || creatableAt(r, c).length > 0)) || here.some((x) => x.viaObjectId)
                          ? <button aria-label={name} title={name} onClick={() => clickCell(r, c)}>{here.length ? '●' : ''}</button>
                          : <span aria-label={name} title={name}>{here.length ? '●' : ''}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {data && (data.rows.total > LIMIT || data.columns.total > LIMIT) && (
        <div className="row pager">
          <button disabled={rowOffset === 0} onClick={() => setRowOffset(Math.max(0, rowOffset - LIMIT))}>{tr('Previous rows')}</button>
          <button disabled={rowOffset + LIMIT >= data.rows.total} onClick={() => setRowOffset(rowOffset + LIMIT)}>{tr('Next rows')}</button>
          <button disabled={columnOffset === 0} onClick={() => setColumnOffset(Math.max(0, columnOffset - LIMIT))}>{tr('Previous columns')}</button>
          <button disabled={columnOffset + LIMIT >= data.columns.total} onClick={() => setColumnOffset(columnOffset + LIMIT)}>{tr('Next columns')}</button>
        </div>
      )}
      {choosing && (
        <MatrixSettingsDialog
          info={info} metamodel={metamodel} view={view} onClose={() => setChoosing(false)}
          onSave={async (next) => {
            await save(next);
            // Filters typed but not saved stay, unless their axis now lists another type.
            showFilters({ rowQ: next.rowTypeId === view.rowTypeId ? rowQ : '', columnQ: next.columnTypeId === view.columnTypeId ? columnQ : '' });
          }}
        />
      )}
      {open && (
        <Modal title={`${open.row.name} and ${open.column.name}`} onClose={() => setCell(null)}>
          {open.existing.map((e) => e.viaObjectId ? (
            <div className="row" key={e.relationshipId}>
              <span><span className="badge">{tr('Derived')}</span> <Trans i18nKey="{{relationship}} through <a>{{name}}</a>" values={{ relationship: label(e), name: e.viaName }} components={{ a: <ObjectLink id={e.viaObjectId}>{e.viaName}</ObjectLink> }} /></span>
            </div>
          ) : (
            <div className="row" key={e.relationshipId}>
              <span>{label(e)}</span>
              {canEdit && <button className="danger" onClick={() => void a.run(async () => { await api.del(`${W}/relationships/${e.relationshipId}`); await refresh(); setCell(null); })}>{tr('Delete from the model')}</button>}
            </div>
          ))}
          {free.map((o) => (
            <div className="row" key={o.relationshipTypeId + o.from}>
              <button className="primary" onClick={() => { void create(open.row.id, open.column.id, o); setCell(null); }}>{tr('Add: {{row}} {{relationship}} {{column}}', { row: open.row.name, relationship: o.label, column: open.column.name })}</button>
            </div>
          ))}
          <ErrorMessage error={a.error} />
          <div className="row"><button onClick={() => setCell(null)}>{tr('Close')}</button></div>
        </Modal>
      )}
    </ViewFrame>
  );
}

/** A sortable table of one type's objects, kept and listed as a diagram (3.15). */
export function CatalogueView({ info, metamodel }: { info: DiagramInfo; metamodel: Metamodel }) {
  // Its columns and order are the diagram's own, so a read-only model still lets them change (15.19).
  const { W, org , canDraw: canWriteHere } = useSession();
  const { theme } = useTheme();
  const canEdit = canWriteHere;
  const [settings, setSettings] = useState<NonNullable<DiagramSettings['catalogue']>>(info.settings.catalogue!);
  const [offset, setOffset] = useState(0);
  const a = useAction();
  const table = useRef<HTMLTableElement>(null);
  const type = metamodel.objectTypes.find((t) => t.id === settings.objectTypeId);
  const body = { objectTypeId: settings.objectTypeId, sort: settings.sort, dir: settings.dir, limit: PAGE_SIZE, offset };
  const rows = useQuery({
    queryKey: ['objects', W, 'catalogue-view', info.id, body],
    queryFn: () => api.post<{ total: number; items: ModelObject[] }>(`${W}/objects/query`, body),
    placeholderData: (p) => p,
  });
  const save = (next: typeof settings) => {
    setSettings(next);
    if (canEdit) void a.run(() => api.post(`${W}/diagrams/${info.id}/ops`, { ops: [{ op: 'update_settings', settings: { catalogue: next } }] }, { route: 'canvas' }));
  };
  const columns = (type?.attributes ?? []).filter((d) => settings.attributeKeys.includes(d.key));
  const sortBy = (key: string) => {
    setOffset(0);
    save(settings.sort === key ? { ...settings, dir: settings.dir === 'asc' ? 'desc' : 'asc' } : { ...settings, sort: key, dir: 'asc' });
  };
  const header = (key: string, label: string) => (
    <th key={key} className="sortable" aria-sort={settings.sort === key ? (settings.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => sortBy(key)}>{label}{settings.sort === key ? (settings.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button>
    </th>
  );
  const total = rows.data?.total ?? 0;
  return (
    <ViewFrame info={info} typeName={tr('Catalogue of {{name}}', { name: type?.pluralName ?? '' })} onImage={(format, t) => exportElementImage(table.current!, format, t, theme, info.name)}>
      {canEdit && type && (
        <details className="filters">
          <summary>{tr('Columns')}</summary>
          <div className="checks">
            {type.attributes.map((d) => (
              <label className="check" key={d.key}>
                <input type="checkbox" checked={settings.attributeKeys.includes(d.key)} onChange={(e) => save({ ...settings, attributeKeys: e.target.checked ? [...settings.attributeKeys, d.key] : settings.attributeKeys.filter((k) => k !== d.key) })} />
                {d.name}
              </label>
            ))}
          </div>
        </details>
      )}
      <ErrorMessage error={rows.error ?? a.error} />
      <div className="table-scroll">
        <table className="catalogue" ref={table}>
          <thead><tr>{header('name', tr('Name'))}{header('status', tr('Status'))}{columns.map((d) => header(`attr:${d.key}`, d.name))}</tr></thead>
          <tbody>
            {rows.data?.items.map((o) => {
              const t = metamodel.objectTypes.find((x) => x.id === o.objectTypeId);
              return (
                <tr key={o.id}>
                  <td><ObjectLink id={o.id}>{o.name}</ObjectLink></td>
                  <td>{t?.statuses.find((s) => s.id === o.statusId)?.name}</td>
                  {columns.map((d) => <td key={d.key}><AttributeValue def={d} value={o.attributes[d.key]} leanix={usesLeanix(metamodel)} /></td>)}
                </tr>
              );
            })}
            {rows.data?.items.length === 0 && <tr><td colSpan={2 + columns.length} className="muted">{tr('No objects yet.')}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="row pager">
        <span className="muted" role="status">{pageStatus(offset, PAGE_SIZE, total)}</span>
        <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>{tr('Previous')}</button>
        <button disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr('Next')}</button>
      </div>
    </ViewFrame>
  );
}
