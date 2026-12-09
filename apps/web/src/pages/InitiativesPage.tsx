import { isAdministrator, carriesChange, type ChangeItem, type ChangeList, type Initiative, type Metamodel, type Promotion, type ScopeItem } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { ErrorMessage, Panel, useAction } from '../components/ui';
import { useSession } from '../session';
import { CatalogueTree } from './CatalogueTree';
import { fromParams, toFilter, toParams, type TypeChoice } from './catalogueTypes';
import { ObjectsPage } from './ObjectsPage';
import { RelationshipsPage } from './RelationshipsPage';
import { formatDate, formatDateTime, tr } from '../i18n';
import { Trans } from 'react-i18next';

/**
 * Initiatives in the editing workspace (9.1), what each would change in Live (9.3), promoting it
 * (9.4, 9.5), and the changes that belong to no initiative (9.13).
 */

const changeLabel = (change: ChangeItem['change']): string => ({ new: tr('New'), changed: tr('Changed'), archived: tr('Archived here, still in Live') })[change];
const kindLabel = (kind: ChangeItem['kind']): string => ({ object: tr('Object'), relationship: tr('Relationship'), diagram: tr('Diagram') })[kind];
/** The API names the fields every item has in English, and attributes by their names in the metamodel, which stay as they are (19.4). */
const fieldLabel = (label: string): string => ({
  Name: tr('Name'), Status: tr('Status'), Parent: tr('Parent'), Domain: tr('Domain'), Links: tr('Links'), Description: tr('Description'),
  'Diagram type': tr('Diagram type'), Subject: tr('Subject'), 'Cards and layout': tr('Cards and layout'), Lines: tr('Lines'),
} as Record<string, string>)[label] ?? label;

/** Where to see an item: selected on a diagram of the initiative, or its own page. */
function itemLink(i: ChangeItem): string | null {
  if (i.kind === 'diagram') return `/diagrams/${i.id}`;
  if (i.diagramId) return `/diagrams/${i.diagramId}?select=${i.id}`;
  return i.kind === 'object' && i.change !== 'archived' ? `/objects/${i.id}` : null;
}

function ChangeTable({ items, empty, showWho = true }: { items: ChangeItem[]; empty: string; showWho?: boolean }) {
  return (
    <table className="changes">
      <thead>
        <tr><th>{tr('Item')}</th><th>{tr('Change')}</th><th>{tr('What differs from Live')}</th>{showWho && <th>{tr('Last changed')}</th>}</tr>
      </thead>
      <tbody>
        {items.map((i) => {
          const to = itemLink(i);
          return (
            <tr key={`${i.kind}:${i.id}`}>
              <td>
                {to ? <Link to={to}>{i.label}</Link> : i.label}
                <div className="muted">{kindLabel(i.kind)}{i.typeName ? ` · ${i.typeName}` : ''}</div>
              </td>
              <td>{changeLabel(i.change)}</td>
              <td>
                {i.fields.length === 0 ? <span className="muted">{i.change === 'new' ? tr('Not in Live yet') : ''}</span> : (
                  <ul className="plain">
                    {i.fields.map((f) => (
                      <li key={f.label}>
                        <strong>{fieldLabel(f.label)}</strong>{f.live === null && f.editing === null ? ` ${tr('changed')}` : <>: <del title={tr('In Live')}>{f.live ?? tr('none')}</del> → <ins title={tr('Here')}>{f.editing ?? tr('none')}</ins></>}
                      </li>
                    ))}
                  </ul>
                )}
              </td>
              {showWho && <td>{i.changedBy ?? ''}{i.changedAt && <div className="muted">{formatDateTime(i.changedAt)}</div>}</td>}
            </tr>
          );
        })}
        {items.length === 0 && <tr><td colSpan={showWho ? 4 : 3} className="muted">{empty}</td></tr>}
      </tbody>
    </table>
  );
}

/** How an item came to be in an initiative's scope (9.15). */
function scopeReason(i: ScopeItem): string {
  if (i.initiative) return tr('The initiative');
  if (i.kind === 'diagram') return tr('Its diagram');
  const reasons: string[] = [];
  if (i.added) reasons.push(i.added.by ? tr('Added by {{name}}, {{date}}', { name: i.added.by, date: formatDate(i.added.at) }) : tr('Added, {{date}}', { date: formatDate(i.added.at) }));
  if (i.drawnOn.length) reasons.push(tr('Drawn on {{names}}', { names: i.drawnOn.map((d) => d.name).join(', ') }));
  if (i.between) reasons.push(tr('Between two objects in scope'));
  return reasons.join('. ');
}

/** Everything in an initiative's scope, changed or not, and taking out what was added directly (9.15). */
function ScopePanel({ id, items, canWrite, onAdd }: { id: string; items: ScopeItem[] | undefined; canWrite: boolean; onAdd: () => void }) {
  const { W } = useSession();
  const a = useAction();
  const link = (i: ScopeItem) => (i.kind === 'diagram' ? `/diagrams/${i.id}` : i.kind === 'object' ? `/objects/${i.id}` : null);
  return (
    <Panel title={tr('Scope')} actions={canWrite && <button onClick={onAdd}>{tr('Add items')}</button>}>
      <p className="muted">
        {tr('Everything here is promoted with the initiative when it differs from Live: what is drawn on its diagrams, what was added directly, and the relationships between them. Take a drawn item out of scope by removing it from its diagram.')}
      </p>
      <ErrorMessage error={a.error} />
      <table className="changes">
        <thead><tr><th>{tr('Item')}</th><th>{tr('In scope because')}</th>{canWrite && <th><span className="sr-only">{tr('Actions')}</span></th>}</tr></thead>
        <tbody>
          {items?.map((i) => {
            const to = link(i);
            return (
              <tr key={`${i.kind}:${i.id}`}>
                <td>
                  {to ? <Link to={to}>{i.label}</Link> : i.label}
                  <div className="muted">{kindLabel(i.kind)}{i.typeName && i.kind !== 'diagram' ? ` · ${i.typeName}` : ''}</div>
                </td>
                <td>{scopeReason(i)}</td>
                {canWrite && (
                  <td>
                    {i.added && (
                      <button aria-label={tr('Remove {{name}} from scope', { name: i.label })} disabled={a.busy}
                        onClick={() => void a.run(() => api.del(`${W}/initiatives/${id}/items/${i.added!.itemId}`))}>{tr('Remove')}</button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

/**
 * Browses the editing workspace with the catalogue's and relationship list's own filters, and adds
 * what is ticked to the initiative's scope (9.14). Relationships come without their ends.
 */
function AddItems({ id, name, inScope, onClose }: { id: string; name: string; inScope: ReadonlySet<string>; onClose: () => void }) {
  const { W } = useSession();
  const [tab, setTab] = useState<'objects' | 'relationships'>('objects');
  const [withChildren, setWithChildren] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const a = useAction();
  const add = (body: object, clear: () => void) => void a.run(async () => {
    const r = await api.post<{ added: number }>(`${W}/initiatives/${id}/items`, body);
    setAdded(r.added);
    clear();
  });
  return (
    <section className="add-items" aria-label={tr('Add items to {{name}}', { name })}>
      <div className="row">
        <h2>{tr('Add to {{name}}', { name })}</h2>
        <div className="row" role="tablist">
          <button role="tab" aria-selected={tab === 'objects'} className={tab === 'objects' ? 'primary' : ''} onClick={() => setTab('objects')}>{tr('Objects')}</button>
          <button role="tab" aria-selected={tab === 'relationships'} className={tab === 'relationships' ? 'primary' : ''} onClick={() => setTab('relationships')}>{tr('Relationships')}</button>
        </div>
        <span className="spacer" />
        {added !== null && <span role="status">{added === 0 ? tr('Those were already in scope.') : tr('Added {{count, number}} items to scope.', { count: added })}</span>}
        <button onClick={onClose}>{tr('Done')}</button>
      </div>
      {tab === 'relationships' && <p className="muted">{tr('A relationship is added without the objects at its ends. If either is not in Live, add it too, or promotion will name it.')}</p>}
      <ErrorMessage error={a.error} />
      {tab === 'objects' ? (
        <ObjectsPage picker={{
          marked: inScope,
          actions: (ids, clear) => (
            <>
              <label className="check"><input type="checkbox" checked={withChildren} onChange={(e) => setWithChildren(e.target.checked)} /> {tr('With their direct children')}</label>
              <button className="primary" disabled={a.busy} onClick={() => add({ objectIds: ids, withChildren }, clear)}>{tr('Add to scope')}</button>
            </>
          ),
        }} />
      ) : (
        <RelationshipsPage picker={{
          marked: inScope,
          actions: (ids, clear) => <button className="primary" disabled={a.busy} onClick={() => add({ relationshipIds: ids }, clear)}>{tr('Add to scope')}</button>,
        }} />
      )}
    </section>
  );
}

/** Initiatives belong to the editing workspace, so elsewhere this offers to go there. */
function NotEditing() {
  const { editingWorkspace, switchWorkspace, org } = useSession();
  if (!editingWorkspace) {
    return <p>{tr('There is no Live workspace yet.')} {isAdministrator(org.roles) ? <Trans i18nKey="Mark one in <a>Settings</a>." components={{ a: <Link to="/settings" /> }} /> : tr('An Administrator can mark one in Settings.')}</p>;
  }
  return <p>{tr('Initiatives belong to the editing workspace.')} <button className="link" onClick={() => switchWorkspace(editingWorkspace.id)}>{tr('Open {{name}}', { name: editingWorkspace.name })}</button></p>;
}

export function InitiativesPage() {
  const { W, M, workspace } = useSession();
  const editing = !!workspace?.editing;
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const list = useQuery({ queryKey: ['initiatives', W], queryFn: () => api.get<Initiative[]>(`${W}/initiatives`), enabled: editing });
  // The changes outside initiatives are filtered by the catalogue's tree, kept in the address (4.10).
  const types = mm.data?.objectTypes ?? [];
  const [params, setParams] = useSearchParams();
  const address = params.toString();
  const choice = useMemo(() => fromParams(types, new URLSearchParams(address)), [types, address]);
  const noTypes = !!choice.types && choice.types.size === 0;
  const byType = useMemo(() => toFilter(choice), [choice]);
  const outside = useQuery({
    queryKey: ['unpromoted', W, byType],
    queryFn: () => api.post<ChangeList>(`${W}/unpromoted/query`, byType),
    enabled: editing && mm.isSuccess && !noTypes,
  });
  if (!editing) return <Panel title={tr('Initiatives')}><NotEditing /></Panel>;
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const anyType = types.some((t) => carriesChange(types, t.id));
  return (
    <>
      <Panel title={tr('Initiatives')}>
        <p className="muted">
          {tr('An initiative changes Live. Draw what it changes on diagrams whose subject is the initiative: everything on them, and the relationships between those objects, is its scope. An Administrator promotes it to Live when it is ready.')}
        </p>
        {mm.data && !anyType && <p>{tr('No object type carries change yet, so there are no initiatives. An Administrator can turn on Carries change for a type, such as Initiative or Project, in Metamodel.')}</p>}
        <ErrorMessage error={list.error} />
        <table>
          <thead><tr><th>{tr('Initiative')}</th><th>{tr('Type')}</th><th>{tr('Diagrams')}</th><th>{tr('Last promoted')}</th></tr></thead>
          <tbody>
            {list.data?.map((i) => (
              <tr key={i.id}>
                <td><Link to={`/initiatives/${i.id}`}>{i.name}</Link></td>
                <td>{typeName.get(i.objectTypeId) ?? ''}</td>
                <td>{i.diagrams.length === 0 ? <span className="muted">{tr('None yet')}</span> : i.diagrams.map((d, n) => <span key={d.id}>{n > 0 && ', '}<Link to={`/diagrams/${d.id}`}>{d.name}</Link></span>)}</td>
                <td>{i.lastPromotedAt ? formatDateTime(i.lastPromotedAt) : <span className="muted">{tr('Never')}</span>}</td>
              </tr>
            ))}
            {list.data?.length === 0 && anyType && <tr><td colSpan={4} className="muted">{tr('No initiatives yet. Create an object of a type that carries change, in the Catalogue or on a diagram.')}</td></tr>}
          </tbody>
        </table>
      </Panel>
      {mm.data && (
        <div className="mm-workspace">
          <div className="filter-column">
            <CatalogueTree m={mm.data} choice={choice} onChange={(c: TypeChoice) => setParams(toParams(types, c))} />
          </div>
          <div className="mm-detail">
            <Panel title={tr('Changes outside initiatives')}>
              <p className="muted">{tr('These differ from Live but are on no initiative\'s diagrams, so they never reach Live on their own. Draw one on an initiative\'s diagram to include it.')}</p>
              <ErrorMessage error={outside.error} />
              {noTypes && <p className="muted">{tr('Tick one or more types to list the changes to their objects and relationships.')}</p>}
              {!noTypes && outside.data && (
                <ChangeTable items={outside.data.items} empty={byType.objectTypeIds || byType.typeRelationships ? tr('Nothing of the types ticked differs from Live outside initiatives.') : tr('Everything outside initiatives matches Live.')} />
              )}
              {!noTypes && outside.data?.truncated && <p className="muted">{tr('Only the first {{count, number}} are listed.', { count: outside.data.items.length })}</p>}
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}

export function InitiativePage() {
  const { id } = useParams();
  // An initiative's scope is not the model, so it can still change while the model is read-only (15.19).
  const { W, org, workspace, canDraw: canWrite } = useSession();
  const editing = !!workspace?.editing;
  const list = useQuery({ queryKey: ['initiatives', W], queryFn: () => api.get<Initiative[]>(`${W}/initiatives`), enabled: editing });
  const changes = useQuery({ queryKey: ['initiative-changes', W, id], queryFn: () => api.get<ChangeList>(`${W}/initiatives/${id}/changes`), enabled: editing });
  const history = useQuery({ queryKey: ['promotions', W, id], queryFn: () => api.get<Promotion[]>(`${W}/initiatives/${id}/promotions`), enabled: editing });
  const scope = useQuery({ queryKey: ['initiative-scope', W, id], queryFn: () => api.get<ScopeItem[]>(`${W}/initiatives/${id}/scope`), enabled: editing });
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [promoted, setPromoted] = useState<Promotion | null>(null);
  const a = useAction();
  if (!editing) return <Panel title={tr('Initiative')}><NotEditing /></Panel>;
  const initiative = list.data?.find((i) => i.id === id);
  const items = changes.data?.items ?? [];
  const replacing = items.filter((i) => i.change === 'changed').length;

  const promote = async () => {
    const ok = await a.run(async () => setPromoted(await api.post<Promotion>(`${W}/initiatives/${id}/promote`)));
    if (ok) setConfirming(false);
  };

  return (
    <>
      <Panel
        title={initiative?.name ?? tr('Initiative')}
        actions={isAdministrator(org.roles) && <button className="primary" disabled={!changes.data || items.length === 0} onClick={() => { a.clear(); setPromoted(null); setConfirming(true); }}>{tr('Promote to Live')}</button>}
      >
        <p><Link to="/initiatives">{tr('All initiatives')}</Link> · <Link to={`/objects/${id}`}>{tr('Open its details')}</Link></p>
        {initiative && (
          <p>
            {initiative.diagrams.length === 0
              ? tr('It has no diagrams yet. Create one with this initiative as its subject and draw what it changes, or add items to its scope below.')
              : <>{tr('Its scope is drawn on:')} {initiative.diagrams.map((d, n) => <span key={d.id}>{n > 0 && ', '}<Link to={`/diagrams/${d.id}`}>{d.name}</Link></span>)}</>}
          </p>
        )}
        {promoted && <p className="notice" role="status">{tr('Promoted {{count, number}} items to Live.', { count: promoted.items.length })}</p>}
        <ErrorMessage error={changes.error ?? list.error} />
        <h3>{tr('Changes to promote')}</h3>
        {changes.data && <ChangeTable items={items} empty={tr('Nothing in this initiative differs from Live.')} />}
      </Panel>
      {adding && id && (
        <AddItems id={id} name={initiative?.name ?? tr('this initiative')} onClose={() => setAdding(false)}
          inScope={new Set((scope.data ?? []).filter((i) => i.kind !== 'diagram').map((i) => i.id))} />
      )}
      {id && <ScopePanel id={id} items={scope.data} canWrite={canWrite} onAdd={() => setAdding(true)} />}
      <Panel title={tr('Promotions')}>
        {history.data?.length === 0 && <p className="muted">{tr('Not promoted yet.')}</p>}
        {history.data?.map((p) => (
          <details key={p.id}>
            <summary>{tr('{{date}} by {{name}}: {{items}}', { date: formatDateTime(p.promotedAt), name: p.promotedBy ?? tr('someone'), items: tr('{{count, number}} items', { count: p.items.length }) })}</summary>
            <ChangeTable items={p.items} empty="" showWho={false} />
          </details>
        ))}
      </Panel>
      {confirming && (
        <Modal title={tr('Promote {{name}} to Live', { name: initiative?.name ?? tr('this initiative') })} wide onClose={() => setConfirming(false)}>
          <p>
            {replacing > 0
              ? tr('Everything below is written to Live in one step. New items are created there, and {{count, number}} items already in Live take the values shown, replacing those struck through, whichever initiative set them.', { count: replacing })
              : tr('Everything below is written to Live in one step. New items are created there.')}{' '}
            {tr('Nothing is removed from Live. If anything breaks the metamodel, nothing is promoted.')}
          </p>
          <div className="modal-scroll"><ChangeTable items={items} empty={tr('Nothing to promote.')} showWho={false} /></div>
          <ErrorMessage error={a.error} />
          {a.fields.length > 1 && <ul>{a.fields.map((f, n) => <li key={n}>{f.message}</li>)}</ul>}
          <div className="row">
            <button className="primary" disabled={a.busy || items.length === 0} onClick={() => void promote()}>{tr('Promote {{count, number}} items', { count: items.length })}</button>
            <button onClick={() => setConfirming(false)}>{tr('Cancel')}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
