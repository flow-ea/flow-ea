import { hasAccess, ACCESS, csvRow, derivedRelationshipTypes, relationshipTypeOf, validateAttributes, type Metamodel, type RelationshipType, objectTypeOf } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, saveBlob } from '../api';
import { AttributeForm, defaultValues } from '../components/AttributeForm';
import { DeleteObjectDialog } from '../components/DeleteObjectDialog';
import { ObjectFindings } from '../components/Findings';
import { Modal } from '../components/Modal';
import { DomainField, DuplicateWarning, LinksField, ParentField, useDomains } from '../components/ObjectFields';
import { ErrorMessage, Field, Panel, Swatch, useAction } from '../components/ui';
import { SubjectDiagramDialog } from '../components/SubjectTypes';
import { useSession, type ModelObject } from '../session';
import { CalculatedValues } from '../components/CalculatedValues';
import { withUnit } from '../units';
import { formatDateTime, formatNumber, tr } from '../i18n';
import { Trans } from 'react-i18next';

interface HistoryEntry {
  id: string; action: string; route: string; occurredAt: string;
  actor: { name: string | null };
  before: Record<string, unknown> | null; after: Record<string, unknown> | null;
}
interface RelationshipOption { relationshipTypeId: string; label: string; sourceId: string; targetId: string }

/** Lists what changed between two states, naming each field. */
function describeChange(h: HistoryEntry, labels: Record<string, string>): string {
  const actions: Record<string, string> = { created: tr('Created'), updated: tr('Updated'), deleted: tr('Deleted'), archived: tr('Archived'), restored: tr('Restored'), copied: tr('Copied') };
  const action = actions[h.action] ?? h.action[0]!.toUpperCase() + h.action.slice(1);
  if (h.action === 'created' || !h.before || !h.after) return action;
  // An initiative's scope, changed from its page (9.14, 9.15).
  if (Array.isArray(h.after.scopeAdded)) return tr('Added to scope: {{names}}', { names: (h.after.scopeAdded as string[]).join(', ') });
  if (Array.isArray(h.before.scopeRemoved)) return tr('Removed from scope: {{names}}', { names: (h.before.scopeRemoved as string[]).join(', ') });
  const show = (v: unknown) => (v === undefined || v === null || v === '' ? tr('not set') : Array.isArray(v) ? v.join(', ') : String(v));
  const changes: string[] = [];
  if (h.before.name !== h.after.name) changes.push(tr('Name: {{before}} → {{after}}', { before: show(h.before.name), after: show(h.after.name) }));
  if (h.before.statusId !== h.after.statusId) changes.push(tr('Status changed'));
  if ((h.before.parentId ?? null) !== (h.after.parentId ?? null)) changes.push(tr('Moved to another parent'));
  if ((h.before.domainId ?? null) !== (h.after.domainId ?? null)) changes.push(tr('Moved to another domain'));
  if (JSON.stringify(h.before.links ?? []) !== JSON.stringify(h.after.links ?? [])) changes.push(tr('Links changed'));
  const b = (h.before.attributes ?? {}) as Record<string, unknown>;
  const a = (h.after.attributes ?? {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) changes.push(`${labels[key] ?? key}: ${show(b[key])} → ${show(a[key])}`);
  }
  return changes.join('; ') || tr('No visible change');
}

function History({ url, labels }: { url: string; labels: Record<string, string> }) {
  const { data, error } = useQuery({ queryKey: ['history', url], queryFn: () => api.get<HistoryEntry[]>(url) });
  return (
    <>
      <ErrorMessage error={error} />
      <table>
        <thead><tr><th>{tr('When')}</th><th>{tr('Who')}</th><th>{tr('What')}</th></tr></thead>
        <tbody>
          {data?.map((h) => (
            <tr key={h.id}>
              <td>{formatDateTime(h.occurredAt)}</td>
              <td>{h.actor.name ?? tr('Unknown')}</td>
              <td>{describeChange(h, labels)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function AddRelationship({ object, metamodel }: { object: ModelObject; metamodel: Metamodel }) {
  const { W } = useSession();
  const [q, setQ] = useState('');
  const [otherId, setOtherId] = useState('');
  const [optionKey, setOptionKey] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const a = useAction();
  const candidates = useQuery({
    queryKey: ['objects', W, 'relate', q],
    queryFn: () => api.get<ModelObject[]>(`${W}/objects?limit=50${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  });
  const options = useQuery({
    queryKey: ['relationship-options', W, object.id, otherId],
    queryFn: () => api.get<RelationshipOption[]>(`${W}/relationship-options?sourceId=${object.id}&targetId=${otherId}`),
    enabled: !!otherId,
  });
  const chosen = options.data?.find((o) => o.relationshipTypeId === optionKey) ?? options.data?.[0];
  const type = metamodel.relationshipTypes.find((t) => t.id === chosen?.relationshipTypeId);

  useEffect(() => { setValues(type ? defaultValues(type.attributes) : {}); }, [type]);

  const submit = () => {
    if (!chosen || !type) return;
    const attributes = Object.fromEntries(type.attributes.map((d) => [d.key, values[d.key] ?? null]));
    const { errors } = validateAttributes(type.attributes, attributes);
    if (errors.length) { a.fail(errors[0]!.message, errors); return; }
    void a.run(async () => {
      await api.post(`${W}/relationships`, {
        relationshipTypeId: chosen.relationshipTypeId, sourceId: chosen.sourceId, targetId: chosen.targetId, attributes,
      });
      setOtherId('');
      setOptionKey('');
    });
  };

  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      <h3>{tr('Add a relationship')}</h3>
      <div className="row">
        <Field label={tr('Search for an object')}>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
        <Field label={tr('Related object')}>
          <select value={otherId} onChange={(e) => { setOtherId(e.target.value); setOptionKey(''); a.clear(); }}>
            <option value="">{tr('Choose…')}</option>
            {candidates.data?.filter((o) => o.id !== object.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        {!!options.data?.length && (
          <Field label={tr('Relationship')}>
            <select value={chosen?.relationshipTypeId ?? ''} onChange={(e) => setOptionKey(e.target.value)}>
              {options.data.map((o) => <option key={o.relationshipTypeId} value={o.relationshipTypeId}>{o.label}</option>)}
            </select>
          </Field>
        )}
      </div>
      {otherId && options.data?.length === 0 && <p className="muted" role="status">{tr('The metamodel allows no relationship between these two objects.')}</p>}
      {type && <AttributeForm defs={type.attributes} values={values} onChange={setValues} errors={a.fields} />}
      <ErrorMessage error={a.error ?? options.error} />
      {chosen && <button className="primary" disabled={a.busy}>{tr('Add relationship')}</button>}
    </form>
  );
}

interface DependencyGroup {
  relationshipTypeId: string; direction: 'outgoing' | 'incoming'; count: number;
  /** Through connector objects (2.18), each item naming the one it goes through. */
  derived?: boolean;
  items: { relationshipId: string; attributes: Record<string, unknown>; object: { id: string; name: string; objectTypeId: string }; via?: { id: string; name: string } | null }[];
}

/** Incoming and outgoing relationships by type, with counts and the objects at the other end (4.5). */
function Dependencies({ objectId, metamodel }: { objectId: string; metamodel: Metamodel }) {
  const { W } = useSession();
  const { hash } = useLocation();
  const { data, error } = useQuery({ queryKey: ['relationships', W, objectId, 'dependencies'], queryFn: () => api.get<DependencyGroup[]>(`${W}/objects/${objectId}/dependencies`) });
  useEffect(() => {
    if (data && hash.startsWith('#relationship-')) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' });
  }, [data, hash]);
  const rel = (id: string) => relationshipTypeOf(metamodel, id);
  const groups = [...(data ?? [])].sort((a, b) => a.direction.localeCompare(b.direction));
  return (
    <>
      <ErrorMessage error={error} />
      {groups.map((g) => {
        const t = rel(g.relationshipTypeId);
        const label = g.direction === 'outgoing' ? t?.name : t?.inverseName;
        return (
          <section key={`${g.relationshipTypeId}${g.direction}`} className="dependency-group">
            <h4>{g.derived && <span className="badge">{tr('Derived')}</span>} {g.direction === 'outgoing' ? tr('Outgoing: {{relationship}}', { relationship: label }) : tr('Incoming: {{relationship}}', { relationship: label })} <span className="muted">({formatNumber(g.count)})</span></h4>
            <ul className="plain">
              {g.items.map((i) => (
                <li key={i.relationshipId} id={`relationship-${i.relationshipId}`} className={hash === `#relationship-${i.relationshipId}` ? 'highlight' : ''}>
                  <Link to={`/objects/${i.object.id}`}>{i.object.name}</Link> <span className="muted">{metamodel.objectTypes.find((x) => x.id === i.object.objectTypeId)?.name}</span>
                  {i.via && <span className="muted"> <Trans i18nKey="through <a>{{name}}</a>" values={{ name: i.via.name }} components={{ a: <Link to={`/objects/${i.via.id}`} /> }} /></span>}
                  {t?.attributes.filter((d) => i.attributes[d.key] !== undefined).map((d) => <span key={d.key} className="muted"> · {d.name}: {withUnit(String(i.attributes[d.key]), d.unit)}</span>)}
                </li>
              ))}
            </ul>
            {g.count > g.items.length && !g.derived && <p className="muted"><Trans i18nKey="Showing the first {{shown, number}}. <a>See them all</a>." values={{ shown: g.items.length }} components={{ a: <Link to={`/relationships?rel=${g.relationshipTypeId}`} /> }} /></p>}
          </section>
        );
      })}
      {data?.length === 0 && <p className="muted">{tr('No relationships yet.')}</p>}
    </>
  );
}

interface RolledUp {
  relationshipTypeId: string; direction: string; count: number; other: { id: string; name: string; objectTypeId: string };
  originals: { relationshipId: string; childId: string; childName: string }[];
}

/** What this object's children connect to, marked as derived and traceable to the originals (2.6). */
function RollUp({ objectId, metamodel }: { objectId: string; metamodel: Metamodel }) {
  const { W } = useSession();
  const { data, error } = useQuery({ queryKey: ['relationships', W, objectId, 'rollup'], queryFn: () => api.get<RolledUp[]>(`${W}/objects/${objectId}/rollup`) });
  return (
    <Panel title={tr('Rolled up from children')}>
      <p className="muted">{tr('Derived from the relationships of everything inside this object. These are not stored, and they change as the children change.')}</p>
      <ErrorMessage error={error} />
      <table>
        <thead><tr><th>{tr('Relationship')}</th><th>{tr('Object')}</th><th>{tr('Comes from')}</th></tr></thead>
        <tbody>
          {data?.map((r) => {
            const t = relationshipTypeOf(metamodel, r.relationshipTypeId);
            return (
              <tr key={`${r.relationshipTypeId}${r.direction}${r.other.id}`}>
                <td><span className="badge">{tr('Derived')}</span> {r.direction === 'outgoing' ? t?.name : t?.inverseName}</td>
                <td><Link to={`/objects/${r.other.id}`}>{r.other.name}</Link></td>
                <td>
                  <details>
                    <summary>{tr('{{count, number}} relationships', { count: r.count })}</summary>
                    <ul className="plain">
                      {r.originals.map((o) => <li key={o.relationshipId}><Link to={`/objects/${o.childId}#relationship-${o.relationshipId}`}>{o.childName}</Link></li>)}
                    </ul>
                  </details>
                </td>
              </tr>
            );
          })}
          {data?.length === 0 && <tr><td colSpan={3} className="muted">{tr('Its children have no relationships to anything outside it.')}</td></tr>}
        </tbody>
      </table>
    </Panel>
  );
}

interface Reach {
  total: number; truncated: boolean;
  groups: { objectTypeId: string; count: number; items: { id: string; name: string; hops: number }[] }[];
}

/** Everything reachable from this object, by type, for chosen relationships, hops and direction (4.4). */
function ImpactAnalysis({ object, metamodel }: { object: ModelObject; metamodel: Metamodel }) {
  const { W } = useSession();
  const [hops, setHops] = useState(2);
  const [direction, setDirection] = useState<'both' | 'outgoing' | 'incoming'>('both');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [run, setRun] = useState(false);
  const body = { hops, direction, ...(chosen.size ? { relationshipTypeIds: [...chosen] } : {}) };
  const { data, error, isFetching } = useQuery({
    queryKey: ['reach', W, object.id, body],
    queryFn: () => api.post<Reach>(`${W}/objects/${object.id}/reach`, body),
    enabled: run,
  });
  const typeName = (id: string) => objectTypeOf(metamodel, id)?.name ?? '';
  const exportCsv = () => {
    const rows = [csvRow(['type', 'name', 'id', 'hops'])];
    for (const g of data?.groups ?? []) for (const i of g.items) rows.push(csvRow([typeName(g.objectTypeId), i.name, i.id, i.hops]));
    void saveBlob(new Blob(rows, { type: 'text/csv' }), `Impact of ${object.name}.csv`);
  };
  return (
    <Panel title={tr('Impact analysis')}>
      <div className="row">
        <Field label={tr('Hops')}>
          <select value={hops} onChange={(e) => setHops(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</select>
        </Field>
        <Field label={tr('Direction')}>
          <select value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)}>
            <option value="both">{tr('Both ways')}</option><option value="outgoing">{tr('Outgoing')}</option><option value="incoming">{tr('Incoming')}</option>
          </select>
        </Field>
        <button className="primary" onClick={() => setRun(true)}>{tr('Analyse impact')}</button>
        {data && <button onClick={exportCsv}>{tr('Export CSV')}</button>}
      </div>
      <details>
        <summary>{chosen.size ? tr('Relationship types ({{count, number}} chosen)', { count: chosen.size }) : tr('Relationship types (all)')}</summary>
        <div className="checks">
          {[...metamodel.relationshipTypes, ...derivedRelationshipTypes(metamodel)].map((t) => (
            <label key={t.id} className="check">
              <input type="checkbox" checked={chosen.has(t.id)} onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(t.id); else next.delete(t.id);
                setChosen(next);
              }} />
              {typeName(t.sourceTypeId)} {t.name} {typeName(t.targetTypeId)}
            </label>
          ))}
        </div>
      </details>
      <ErrorMessage error={error} />
      {isFetching && <p className="muted" role="status">{tr('Working it out…')}</p>}
      {data && !isFetching && (
        <>
          <p role="status"><Trans i18nKey="<strong>{{count, number}}</strong> objects reachable." count={data.total} components={{ strong: <strong /> }} />{data.truncated ? ` ${tr('That is as many as can be shown at once, so there may be more.')}` : ''}</p>
          {data.groups.map((g) => (
            <details key={g.objectTypeId} open={data.groups.length <= 3}>
              <summary>{typeName(g.objectTypeId)} ({formatNumber(g.count)})</summary>
              <ul className="plain">
                {g.items.slice(0, 200).map((i) => <li key={i.id}><Link to={`/objects/${i.id}`}>{i.name}</Link> <span className="muted">{tr('{{count, number}} hops', { count: i.hops })}</span></li>)}
              </ul>
              {g.count > 200 && <p className="muted">{tr('Showing the nearest 200. The export has all of them.')}</p>}
            </details>
          ))}
        </>
      )}
    </Panel>
  );
}

interface DomainImpact {
  relationships: { id: string; label: string; crossesDomains: boolean; otherDomain: string | null }[];
  diagrams: { id: string; name: string; domain: string | null }[];
}

/** Shows what a move to another domain affects, and only then lets the user confirm (8.4). */
function DomainMoveDialog({ object, domainId, onClose, onConfirm }: { object: ModelObject; domainId: string; onClose: () => void; onConfirm: () => void }) {
  const { W } = useSession();
  const domains = useDomains();
  const target = domains.data?.find((d) => d.id === domainId)?.name ?? tr('no domain');
  const { data, error } = useQuery({
    queryKey: ['domain-impact', W, object.id, domainId],
    queryFn: () => api.get<DomainImpact>(`${W}/objects/${object.id}/domain-impact${domainId ? `?domainId=${domainId}` : ''}`),
    gcTime: 0,
  });
  const crossing = data?.relationships.filter((r) => r.crossesDomains) ?? [];
  return (
    <Modal title={tr('Move {{name}} to {{domain}}?', { name: object.name, domain: target })} onClose={onClose}>
      <ErrorMessage error={error} />
      {data && (
        <>
          <p>{tr('It can still be used across domains. Nothing is removed by moving it.')}</p>
          <h3>{tr('{{crossing, number}} of {{count, number}} relationships will cross domains', { crossing: crossing.length, count: data.relationships.length })}</h3>
          {crossing.length > 0 && <ul>{crossing.slice(0, 50).map((r) => <li key={r.id}>{tr('{{relationship}}: other end in {{domain}}', { relationship: r.label, domain: r.otherDomain ?? tr('no domain') })}</li>)}</ul>}
          <h3>{tr('{{count, number}} diagrams show it', { count: data.diagrams.length })}</h3>
          {data.diagrams.length > 0 && <ul>{data.diagrams.slice(0, 50).map((d) => <li key={d.id}>{d.name}{d.domain ? ` (${d.domain})` : ''}</li>)}</ul>}
        </>
      )}
      <div className="row">
        <button className="primary" disabled={!data} onClick={onConfirm}>{tr('Move and save')}</button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}

function ObjectDiagrams({ object, canWrite }: { object: ModelObject; canWrite: boolean }) {
  const { W } = useSession();
  const a = useAction();
  const navigate = useNavigate();
  // An object is the subject of one diagram at most (3.33), which drilling down opens or creates (3.9).
  const { data } = useQuery({ queryKey: ['diagrams', W, 'of', object.id], queryFn: () => api.get<{ id: string; name: string; typeName: string }[]>(`${W}/diagrams?subjectObjectId=${object.id}&limit=1`) });
  // Creating it asks which neighbours' types to draw, and which diagram type when several could show it (3.31).
  const [asking, setAsking] = useState<{ choices: { id: string; name: string }[]; chosen: string | null } | null>(null);
  const start = () => a.run(async () => {
    const found = await api.post<{ id: string | null; choices: { id: string; name: string }[]; chosen: string | null }>(`${W}/objects/${object.id}/drill`, { ask: true });
    if (found.id) navigate(`/diagrams/${found.id}`); else setAsking({ choices: found.choices, chosen: found.chosen });
  });
  const diagram = data?.[0];
  return (
    <Panel title={tr('Diagram of this object')}>
      <ErrorMessage error={a.error} />
      {diagram && <p className="row"><Link to={`/diagrams/${diagram.id}`}>{diagram.name}</Link> <span className="muted">{diagram.typeName}</span></p>}
      {data?.length === 0 && !canWrite && <p className="muted">{tr('None yet.')}</p>}
      {data?.length === 0 && canWrite && <button disabled={a.busy} onClick={() => void start()}>{tr('Create its diagram')}</button>}
      {asking && (
        <SubjectDiagramDialog
          objectId={object.id} name={object.name} choices={asking.choices} chosen={asking.chosen} onClose={() => setAsking(null)}
          onCreate={async (diagramTypeId, excludeObjectTypeIds) => {
            const made = await api.post<{ id: string }>(`${W}/objects/${object.id}/drill`, { diagramTypeId, excludeObjectTypeIds });
            setAsking(null);
            navigate(`/diagrams/${made.id}`);
          }}
        />
      )}
    </Panel>
  );
}

function Children({ objectId, metamodel }: { objectId: string; metamodel: Metamodel }) {
  const { W } = useSession();
  const { data } = useQuery({
    queryKey: ['objects', W, 'children', objectId],
    queryFn: () => api.post<{ total: number; items: ModelObject[] }>(`${W}/objects/query`, { parentId: objectId, limit: 200 }),
  });
  if (!data?.total) return null;
  return (
    <Panel title={tr('Contains ({{total, number}})', { total: data.total })}>
      <ul className="plain">
        {data.items.map((o) => (
          <li key={o.id}><Link to={`/objects/${o.id}`}>{o.name}</Link> <Swatch colour={metamodel.objectTypes.find((t) => t.id === o.objectTypeId)?.colour ?? '#888888'} /> <span className="muted">{metamodel.objectTypes.find((t) => t.id === o.objectTypeId)?.name}</span></li>
        ))}
      </ul>
    </Panel>
  );
}

export function ObjectPage() {
  const { id } = useParams();
  const { M, W, org , canWrite: canWriteHere, canDraw } = useSession();
  const canWrite = canWriteHere;
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const object = useQuery({ queryKey: ['object', W, id], queryFn: () => api.get<ModelObject>(`${W}/objects/${id}`), enabled: !!W });
  const path = useQuery({ queryKey: ['object', W, id, 'ancestors'], queryFn: () => api.get<{ id: string; name: string }[]>(`${W}/objects/${id}/ancestors`), enabled: !!W });

  const [name, setName] = useState('');
  const [statusId, setStatusId] = useState('');
  const [parentId, setParentId] = useState('');
  const [parentRelationship, setParentRelationship] = useState('');
  const [domainId, setDomainId] = useState('');
  const [links, setLinks] = useState<{ label: string; url: string }[]>([]);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [movingDomain, setMovingDomain] = useState(false);
  const a = useAction();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    if (object.data) {
      setName(object.data.name);
      setStatusId(object.data.statusId ?? '');
      setParentId(object.data.parentId ?? '');
      setParentRelationship('');
      setDomainId(object.data.domainId ?? '');
      setLinks(object.data.links);
      setValues(object.data.attributes);
    }
  }, [object.data]);

  if (object.error) return <ErrorMessage error={object.error} />;
  const o = object.data;
  const type = mm.data?.objectTypes.find((t) => t.id === o?.objectTypeId);
  if (!o || !type || !mm.data) return <p>{tr('Loading')}</p>;

  const check = () => {
    const attributes = Object.fromEntries(type.attributes.map((d) => [d.key, values[d.key] ?? null]));
    const { errors } = validateAttributes(type.attributes, attributes);
    if (!name.trim()) errors.unshift({ field: 'name', message: tr('Enter a name') });
    if (errors.length) { a.fail(errors[0]!.message, errors); return null; }
    return attributes;
  };
  const saveNow = () => {
    const attributes = check();
    if (!attributes) return;
    const filled = links.filter((l) => l.url.trim() || l.label.trim());
    void a.run(() => api.patch(`${W}/objects/${o.id}`, {
      version: o.version, name: name.trim(), statusId: statusId || null, attributes, parentId: parentId || null, containmentRelationshipTypeId: parentRelationship || null, domainId: domainId || null, links: filled,
    }));
  };
  const save = () => {
    if (!check()) return;
    if ((domainId || null) !== o.domainId) setMovingDomain(true); else saveNow();
  };
  const labels = Object.fromEntries(type.attributes.map((d) => [d.key, d.name]));

  return (
    <>
      <p>
        <Link to={`/objects?type=${type.id}`}>{type.pluralName}</Link>
        {path.data?.map((p) => <span key={p.id}> / <Link to={`/objects/${p.id}`}>{p.name}</Link></span>)} / {o.name}
      </p>
      <Panel title={`${type.name}: ${o.name}`} actions={(
        <>
          <Link className="button" to={`/explore?object=${o.id}`}>{tr('Explore from here')}</Link>
          {canWrite && <button onClick={() => void a.run(async () => { const copy = await api.post<ModelObject>(`${W}/objects/${o.id}/duplicate`); navigate(`/objects/${copy.id}`); })}>{tr('Duplicate')}</button>}
        </>
      )}>
        <form onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
          <fieldset className="attributes" disabled={!canWrite}>
            <Field label={tr('Name (required)')} error={a.fields.find((f) => f.field === 'name')?.message}>
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            {type.statuses.length > 0 && (
              <Field label={tr('Status')} error={a.fields.find((f) => f.field === 'statusId')?.message}>
                <select value={statusId} onChange={(e) => setStatusId(e.target.value)}>
                  {type.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
            )}
            <ParentField metamodel={mm.data} typeId={type.id} value={parentId} onChange={setParentId} excludeId={o.id} savedParentId={o.parentId} relationship={parentRelationship} onRelationship={setParentRelationship} disabled={!canWrite} error={a.fields.find((f) => f.field === 'parentId')?.message} />
            <DomainField value={domainId} onChange={setDomainId} disabled={!canWrite} />
          </fieldset>
          {name.trim().toLowerCase() !== o.name.toLowerCase() && <DuplicateWarning typeId={type.id} name={name} excludeId={o.id} />}
          <AttributeForm defs={type.attributes} values={values} onChange={setValues} errors={a.fields} disabled={!canWrite} />
          <LinksField value={links} onChange={setLinks} disabled={!canWrite} />
          <ErrorMessage error={a.error} />
          {canWrite && (
            <div className="row">
              <button className="primary" disabled={a.busy}>{tr('Save changes')}</button>
              <button type="button" className="danger" onClick={() => setConfirmDelete(true)}>{tr('Delete from model')}</button>
            </div>
          )}
        </form>
      </Panel>
      {confirmDelete && <DeleteObjectDialog objectId={o.id} onClose={() => setConfirmDelete(false)} onDeleted={() => navigate('/objects')} />}
      {movingDomain && <DomainMoveDialog object={o} domainId={domainId} onClose={() => setMovingDomain(false)} onConfirm={() => { setMovingDomain(false); saveNow(); }} />}
      <CalculatedValues objectId={o.id} type={type} metamodel={mm.data} />
      <Children objectId={o.id} metamodel={mm.data} />
      <Panel title={tr('Relationships')}>
        <Dependencies objectId={o.id} metamodel={mm.data} />
        {canWrite && <AddRelationship object={o} metamodel={mm.data} />}
      </Panel>
      {hasAccess(org.roles, ACCESS.findingsRead) && <ObjectFindings object={o} metamodel={mm.data} />}
      <RollUpIfParent object={o} metamodel={mm.data} />
      <ImpactAnalysis object={o} metamodel={mm.data} />
      <ObjectDiagrams object={o} canWrite={canDraw} />
      <Panel title={tr('History')}>
        <History url={`${W}/objects/${o.id}/history`} labels={labels} />
      </Panel>
    </>
  );
}

function RollUpIfParent({ object, metamodel }: { object: ModelObject; metamodel: Metamodel }) {
  const { W } = useSession();
  const { data } = useQuery({
    queryKey: ['objects', W, 'children', object.id, 'count'],
    queryFn: () => api.post<{ total: number }>(`${W}/objects/query`, { parentId: object.id, limit: 1 }),
  });
  return data?.total ? <RollUp objectId={object.id} metamodel={metamodel} /> : null;
}
