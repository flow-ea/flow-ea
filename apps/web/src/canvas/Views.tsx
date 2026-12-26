import { matrixOptionFits, relationshipTypeOf, storedAttributes, usesLeanix, type AttributeDef, type DiagramSettings, type MatrixExpansion, type MatrixSettings, type MatrixTree, type Metamodel } from '@flow-ea/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, ChevronRight, Settings2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { withUnit } from '../units';
import { cellAttributeTypeOf, MatrixFields, matrixChoiceReady, matrixRelationships, type MatrixChoice } from '../components/MatrixFields';
import { ErrorMessage, useAction } from '../components/ui';
import { AttributeValue, PAGE_SIZE, showValue } from '../pages/ObjectsPage';
import { useSession, type ModelObject } from '../session';
import { ThemeSelect, useTheme, type Theme } from '../theme';
import './canvas.css';
import { exportElementImage } from './exportImage';
import { ShareButton } from './ShareDialog';
import { paintValues, type CellAttribute, type Legend } from './matrixValues';
import { ExportMenu } from './ExportMenu';
import type { DiagramInfo } from './useDiagram';
import { formatNumber, pageStatus, tr } from '../i18n';
import { Trans } from 'react-i18next';

/** A link to an object's page, which a share-link viewer cannot open, so they see its name only (11.1). */
function ObjectLink({ id, children }: { id: string; children: React.ReactNode }) {
  const { shared } = useSession();
  return shared ? <>{children}</> : <Link to={`/objects/${id}`}>{children}</Link>;
}

function ViewFrame({ info, typeName, children, onImage, share = false }: {
  info: DiagramInfo; typeName: string; children: React.ReactNode; onImage: (format: 'png' | 'svg', theme: Theme) => Promise<void>;
  /** Offers a share link (11.7). Only a matrix does so far. */
  share?: boolean;
}) {
  const { W, shared, canDraw } = useSession();
  useEffect(() => { void api.post(`${W}/diagrams/${info.id}/view`).catch(() => undefined); }, [W, info.id]);
  return (
    <main className="view-page">
      <header className="view-header">
        {!shared && <Link to="/diagrams" aria-label={tr('Back to diagrams')} title={tr('Back to diagrams')}><ArrowLeft size={16} aria-hidden /></Link>}
        <div className="canvas-title"><strong>{info.name}</strong><span className="muted">{typeName}</span></div>
        <span className="spacer" />
        {share && canDraw && !shared && <ShareButton diagramId={info.id} matrix />}
        {!shared && <ExportMenu diagramId={info.id} name={info.name} onImage={onImage} />}
        <ThemeSelect />
      </header>
      {info.description && <p className="muted">{info.description}</p>}
      {children}
    </main>
  );
}

interface MatrixObject {
  id: string; name: string; objectTypeId: string;
  /** Its place in its axis's hierarchy (3.42), absent when the axis is flat. A locked parent is held open by the filter. */
  depth?: number; children?: number; expanded?: boolean; locked?: boolean;
}
const isCollapsed = (o: MatrixObject) => !!o.children && !o.expanded;
interface MatrixData {
  rows: { items: MatrixObject[]; total: number; levels?: number };
  columns: { items: MatrixObject[]; total: number; levels?: number };
  /** A derived option comes through a connector type (2.18): it can be read here, and is made by drawing. */
  options: { relationshipTypeId: string; label: string; from: 'row' | 'column'; derived?: boolean }[];
  /** The relationship attribute the cells show, or null for a dot (3.44). */
  cellAttribute: CellAttribute | null;
  cells: {
    relationshipId: string; relationshipTypeId: string; rowId: string; columnId: string; from: 'row' | 'column'; viaObjectId?: string; viaName?: string;
    /** Its value of the cell attribute, and the name of the member or object a user or reference value names. */
    value?: unknown; valueName?: string;
  }[];
  /** What objects beneath a collapsed parent hold, counted by relationship (3.42). */
  gathered: { relationshipTypeId: string; from: 'row' | 'column'; rowId: string; columnId: string; count: number }[];
}
interface GatheredCell {
  total: number;
  items: { relationshipId: string; relationshipTypeId: string; from: 'row' | 'column'; row: { id: string; name: string }; column: { id: string; name: string }; viaObjectId?: string; viaName?: string }[];
}
const LIMIT = 40;

const expansionOf = (tree: MatrixTree | null): MatrixExpansion => ({ depth: tree?.depth ?? 0, toggled: tree?.toggled ?? [] });
const sameExpansion = (a: MatrixExpansion, b: MatrixExpansion) => a.depth === b.depth && a.toggled.length === b.toggled.length && a.toggled.every((id) => b.toggled.includes(id));

/** Opens or closes one parent of an axis's hierarchy. */
function Expander({ o, onToggle }: { o: MatrixObject; onToggle: (id: string) => void }) {
  if (!o.children) return null;
  const name = o.locked ? tr('{{name}} is open to show what the filter found', { name: o.name }) : o.expanded ? tr('Collapse {{name}}', { name: o.name }) : tr('Expand {{name}}', { name: o.name });
  return (
    <button className="matrix-expander" aria-expanded={!!o.expanded} aria-label={name} title={name} disabled={!!o.locked} onClick={() => onToggle(o.id)}>
      {o.expanded ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
    </button>
  );
}

/** Opens an axis's whole hierarchy down to a level. */
function LevelSelect({ label, levels, value, onChange }: { label: string; levels: number; value: MatrixExpansion; onChange: (next: MatrixExpansion) => void }) {
  const all = levels - 1;
  const custom = value.toggled.length > 0;
  return (
    <label className="matrix-levels">
      {label}{' '}
      <select value={custom ? 'custom' : String(Math.min(value.depth, all) === all && all > 0 ? ALL_LEVELS : value.depth)} onChange={(e) => onChange({ depth: Number(e.target.value), toggled: [] })}>
        {custom && <option value="custom" disabled>{tr('Custom')}</option>}
        <option value="0">{tr('Top level only')}</option>
        {Array.from({ length: Math.max(0, all - 1) }, (_, i) => <option key={i} value={i + 1}>{tr('To level {{level, number}}', { level: i + 2 })}</option>)}
        {all > 0 && <option value={ALL_LEVELS}>{tr('All levels')}</option>}
      </select>
    </label>
  );
}
/** As deep as a saved expansion can say, so that levels added later open too. */
const ALL_LEVELS = 100;

/** The relationships that objects beneath a collapsed parent hold in a cell, and which objects those are (3.42). */
function GatheredList({ info, row, column, label, canEdit }: {
  info: DiagramInfo; row: MatrixObject; column: MatrixObject; label: (c: { relationshipTypeId: string; from: 'row' | 'column' }) => string; canEdit: boolean;
}) {
  const { W } = useSession();
  const a = useAction();
  const asked = { rowId: row.id, columnId: column.id, rowCollapsed: isCollapsed(row), columnCollapsed: isCollapsed(column) };
  const cell = useQuery({ queryKey: ['matrix', W, info.id, 'cell', asked], queryFn: () => api.post<GatheredCell>(`${W}/diagrams/${info.id}/matrix/cell`, asked), gcTime: 0 });
  const items = cell.data?.items ?? [];
  return (
    <section className="matrix-gathered" aria-label={tr('Held beneath')}>
      <h3>{tr('Held beneath')}</h3>
      <ErrorMessage error={cell.error ?? a.error} />
      <ul>
        {items.map((x) => (
          <li className="row" key={`${x.relationshipId} ${x.from}`}>
            <span>
              <ObjectLink id={x.row.id}>{x.row.name}</ObjectLink> {label(x)} <ObjectLink id={x.column.id}>{x.column.name}</ObjectLink>
              {x.viaObjectId && <> <span className="badge">{tr('Derived')}</span> <ObjectLink id={x.viaObjectId}>{x.viaName}</ObjectLink></>}
            </span>
            {canEdit && !x.viaObjectId && <button className="danger" disabled={a.busy} onClick={() => void a.run(() => api.del(`${W}/relationships/${x.relationshipId}`))}>{tr('Delete from the model')}</button>}
          </li>
        ))}
      </ul>
      {cell.data && cell.data.total > items.length && <p className="muted">{tr('Showing the first {{shown, number}} of {{total, number}}. Expand a parent to see fewer at a time.', { shown: items.length, total: cell.data.total })}</p>}
    </section>
  );
}

/** What the colours of a matrix's cells mean (3.44). It sits inside what an image export takes. */
function MatrixLegend({ name, legend }: { name: string; legend: Legend }) {
  return (
    <div className="matrix-legend" aria-label={tr('Legend')}>
      <strong>{name}</strong>
      {legend.kind === 'options'
        ? legend.entries.map((e) => <span key={e.label} className="matrix-legend-entry"><span className="matrix-swatch" style={{ background: e.background }} aria-hidden />{e.label}</span>)
        : (
          <span className="matrix-legend-entry">
            {formatNumber(legend.low)}
            <span className="matrix-scale" style={{ background: `linear-gradient(to right, ${legend.from}, ${legend.to})` }} aria-hidden />
            {formatNumber(legend.high)}
          </span>
        )}
    </div>
  );
}

/** Changes the axes of a matrix and the relationships it shows (3.14). */
function MatrixSettingsDialog({ info, metamodel, view, onSave, onClose }: {
  info: DiagramInfo; metamodel: Metamodel; view: MatrixSettings; onSave: (next: MatrixSettings) => Promise<void>; onClose: () => void;
}) {
  const a = useAction();
  const [value, setValue] = useState<MatrixChoice>(() => {
    // Types chosen earlier that no longer join the axes are dropped here, as the grid passes them over.
    const joining = matrixRelationships(metamodel, view).map((r) => r.id);
    const chosen = view.relationshipTypeIds.filter((id) => joining.includes(id));
    const choice = { rowTypeId: view.rowTypeId, columnTypeId: view.columnTypeId, relationshipTypeIds: chosen.length ? chosen : null, rowTree: view.rowTree, columnTree: view.columnTree, cellAttributeId: null };
    // So is an attribute the matrix can no longer show, which the grid shows as dots.
    const holder = cellAttributeTypeOf(metamodel, choice);
    return { ...choice, cellAttributeId: holder?.attributes.some((d) => d.id === view.cellAttributeId) ? view.cellAttributeId : null };
  });
  return (
    <Modal title={tr('Axes and relationships')} onClose={onClose}>
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        // A name filter was typed for the type its axis had, so it goes when that changes.
        void a.run(() => onSave({
          rowTypeId: value.rowTypeId, columnTypeId: value.columnTypeId, relationshipTypeIds: value.relationshipTypeIds ?? [],
          rowQ: value.rowTypeId === view.rowTypeId ? view.rowQ : '', columnQ: value.columnTypeId === view.columnTypeId ? view.columnQ : '',
          rowTree: value.rowTree, columnTree: value.columnTree, cellAttributeId: value.cellAttributeId,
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
  const [rowExpansion, setRowExpansion] = useState(() => expansionOf(view.rowTree));
  const [columnExpansion, setColumnExpansion] = useState(() => expansionOf(view.columnTree));
  const [choosing, setChoosing] = useState(false);
  const [rowOffset, setRowOffset] = useState(0);
  const [columnOffset, setColumnOffset] = useState(0);
  const [cell, setCell] = useState<{ row: MatrixObject; column: MatrixObject } | null>(null);
  const a = useAction();
  const qc = useQueryClient();
  const table = useRef<HTMLDivElement>(null);
  const asked = { limit: LIMIT, rowOffset, columnOffset, rowExpansion, columnExpansion, ...(rowQ ? { rowQ } : {}), ...(columnQ ? { columnQ } : {}) };
  const m = useQuery({ queryKey: ['matrix', W, info.id, asked], queryFn: () => api.post<MatrixData>(`${W}/diagrams/${info.id}/matrix`, asked), placeholderData: (p) => p });
  const typeName = (id: string) => metamodel.objectTypes.find((t) => t.id === id)?.pluralName ?? '';
  const data = m.data;
  const at = (rowId: string, columnId: string) => data?.cells.filter((c) => c.rowId === rowId && c.columnId === columnId) ?? [];
  const label = (c: { relationshipTypeId: string; from: 'row' | 'column' }) => data?.options.find((o) => o.relationshipTypeId === c.relationshipTypeId && o.from === c.from)?.label ?? '';
  const save = async (next: MatrixSettings) => { await api.post(`${W}/diagrams/${info.id}/ops`, { ops: [{ op: 'update_settings', settings: { matrix: next } }] }, { route: 'canvas' }); };
  /** Shows the filters and open parents of some settings, from the first page. */
  const show = (next: Pick<MatrixSettings, 'rowQ' | 'columnQ' | 'rowTree' | 'columnTree'>) => {
    setRowQ(next.rowQ); setColumnQ(next.columnQ);
    setRowExpansion(expansionOf(next.rowTree)); setColumnExpansion(expansionOf(next.columnTree));
    setRowOffset(0); setColumnOffset(0);
  };
  const onScreen: MatrixSettings = {
    ...view, rowQ, columnQ,
    rowTree: view.rowTree && { ...view.rowTree, ...rowExpansion, toggled: [...rowExpansion.toggled] }, columnTree: view.columnTree && { ...view.columnTree, ...columnExpansion, toggled: [...columnExpansion.toggled] },
  };
  const viewChanged = rowQ !== view.rowQ || columnQ !== view.columnQ || !sameExpansion(rowExpansion, expansionOf(view.rowTree)) || !sameExpansion(columnExpansion, expansionOf(view.columnTree));
  const toggle = (e: MatrixExpansion, id: string): MatrixExpansion => ({ ...e, toggled: e.toggled.includes(id) ? e.toggled.filter((x) => x !== id) : [...e.toggled, id] });
  // Closing a parent can leave fewer rows than the page starts at.
  const rowTotal = data?.rows.total ?? 0;
  const columnTotal = data?.columns.total ?? 0;
  useEffect(() => { if (rowTotal && rowOffset >= rowTotal) setRowOffset(Math.floor((rowTotal - 1) / LIMIT) * LIMIT); }, [rowTotal, rowOffset]);
  useEffect(() => { if (columnTotal && columnOffset >= columnTotal) setColumnOffset(Math.floor((columnTotal - 1) / LIMIT) * LIMIT); }, [columnTotal, columnOffset]);
  const beneath = (rowId: string, columnId: string) => data?.gathered.filter((g) => g.rowId === rowId && g.columnId === columnId) ?? [];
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
    if (existing.length === 0 && beneath(row.id, column.id).length === 0 && creatable.length === 1) void create(row.id, column.id, creatable[0]!);
    else setCell({ row, column });
  };
  const attribute = data?.cellAttribute ?? null;
  const painter = useMemo(() => {
    if (!data?.cellAttribute) return null;
    const names = new Map(data.cells.filter((c) => c.valueName !== undefined).map((c) => [String(c.value), c.valueName!]));
    const { type, unit } = data.cellAttribute;
    const words = (v: unknown) => (type === 'user' || type === 'reference' ? names.get(String(v)) ?? tr('Not found')
      : type === 'number' && typeof v === 'number' ? withUnit(formatNumber(v), unit) : showValue({ type } as AttributeDef, v));
    return paintValues(data.cellAttribute, data.cells.map((c) => c.value), words);
  }, [data]);
  const valued = (cells: MatrixData['cells']) => cells.find((c) => c.value !== undefined && c.value !== null);
  /** A relationship's name, with its value of the cell attribute after it. */
  const described = (c: MatrixData['cells'][number]) => (painter && c.value !== undefined && c.value !== null ? `${label(c)} (${attribute!.name}: ${painter.paint(c.value).text})` : label(c));
  const open = cell && data ? { ...cell, existing: at(cell.row.id, cell.column.id) } : null;
  const free = open ? creatableAt(open.row, open.column).filter((o) => !open.existing.some((e) => e.relationshipTypeId === o.relationshipTypeId && e.from === o.from)) : [];
  return (
    <ViewFrame
      info={info} typeName={tr('Matrix of {{rows}} and {{columns}}', { rows: typeName(view.rowTypeId), columns: typeName(view.columnTypeId) })}
      onImage={(format, t) => exportElementImage(table.current!, format, t, theme, info.name)} share
    >
      <div className="row filters">
        <label><span className="sr-only">{tr('Filter rows')}</span><input type="search" maxLength={200} placeholder={tr('Filter {{name}}', { name: typeName(view.rowTypeId) })} value={rowQ} onChange={(e) => { setRowQ(e.target.value); setRowOffset(0); }} /></label>
        <label><span className="sr-only">{tr('Filter columns')}</span><input type="search" maxLength={200} placeholder={tr('Filter {{name}}', { name: typeName(view.columnTypeId) })} value={columnQ} onChange={(e) => { setColumnQ(e.target.value); setColumnOffset(0); }} /></label>
        {data?.rows.levels !== undefined && <LevelSelect label={tr('Open rows')} levels={data.rows.levels} value={rowExpansion} onChange={setRowExpansion} />}
        {data?.columns.levels !== undefined && <LevelSelect label={tr('Open columns')} levels={data.columns.levels} value={columnExpansion} onChange={setColumnExpansion} />}
        {viewChanged && canDraw && <button disabled={a.busy} onClick={() => void a.run(() => save(onScreen))}>{tr('Save view')}</button>}
        {viewChanged && <button onClick={() => show(view)}>{tr('Reset view')}</button>}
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
          <table className={attribute ? 'matrix values' : 'matrix'}>
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">{tr('Row')}</span></th>
                {data?.columns.items.map((c) => (
                  <th key={c.id} scope="col">
                    <div className="matrix-head" style={{ paddingBottom: (c.depth ?? 0) * 10 }}><ObjectLink id={c.id}>{c.name}</ObjectLink><Expander o={c} onToggle={(id) => setColumnExpansion(toggle(columnExpansion, id))} /></div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data?.rows.items.map((r) => (
                <tr key={r.id}>
                  <th scope="row" style={r.depth === undefined ? undefined : { paddingLeft: 8 + r.depth * 16 + (r.children ? 0 : 20) }}>
                    <Expander o={r} onToggle={(id) => setRowExpansion(toggle(rowExpansion, id))} /><ObjectLink id={r.id}>{r.name}</ObjectLink>
                  </th>
                  {data.columns.items.map((c) => {
                    const here = at(r.id, c.id);
                    const gathered = beneath(r.id, c.id);
                    const count = gathered.reduce((n, g) => n + g.count, 0);
                    const text = [...here.map(described), ...gathered.map((g) => tr('{{relationship}} ({{number, number}} beneath)', { relationship: label(g), number: g.count }))].join(', ');
                    // A dot is the two objects' own relationship, and a number counts those held beneath a collapsed parent with it.
                    // With a cell attribute (3.44), a relationship holding a value shows it instead, coloured if it can be.
                    const shown = !count && painter ? valued(here) : undefined;
                    const paint = shown ? painter!.paint(shown.value) : null;
                    const mark = count ? formatNumber(count + here.length) : paint ? paint.text : here.length ? '●' : '';
                    const name = tr('{{row}} and {{column}}: {{relationships}}', { row: r.name, column: c.name, relationships: text || tr('not related') });
                    return (
                      <td key={c.id} className={`${here.length ? 'filled' : ''} ${count ? 'gathered' : ''} ${paint ? 'valued' : ''}`.replace(/\s+/g, ' ').trim()} style={paint?.background ? { background: paint.background } : undefined}>
                        {(canEdit && (here.length > 0 || creatableAt(r, c).length > 0)) || count > 0 || here.some((x) => x.viaObjectId)
                          ? <button aria-label={name} title={name} onClick={() => clickCell(r, c)}>{mark}</button>
                          : <span aria-label={name} title={name}>{mark}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {attribute && painter?.legend && <MatrixLegend name={attribute.name} legend={painter.legend} />}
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
            // The same goes for open parents and their hierarchy.
            const kept = (after: MatrixTree | null, before: MatrixTree | null, shown: MatrixTree | null) =>
              (after && before && after.relationshipTypeId === before.relationshipTypeId && after.parentIsSource === before.parentIsSource ? shown : after);
            show({
              rowQ: next.rowTypeId === view.rowTypeId ? rowQ : '', columnQ: next.columnTypeId === view.columnTypeId ? columnQ : '',
              rowTree: kept(next.rowTree, view.rowTree, onScreen.rowTree), columnTree: kept(next.columnTree, view.columnTree, onScreen.columnTree),
            });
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
              <span>{described(e)}</span>
              {canEdit && <button className="danger" onClick={() => void a.run(async () => { await api.del(`${W}/relationships/${e.relationshipId}`); await refresh(); setCell(null); })}>{tr('Delete from the model')}</button>}
            </div>
          ))}
          {beneath(open.row.id, open.column.id).length > 0 && <GatheredList info={info} row={open.row} column={open.column} label={label} canEdit={canEdit} />}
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
            {storedAttributes(type.attributes).map((d) => (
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
