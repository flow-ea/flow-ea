import {
  ACCESS, FINDING_STATUSES, GOVERNANCE_FINDING_KINDS, hasAccess, isAdministrator, targetOf, TASK_SCOPE_KINDS, TASK_TEMPLATES,
  type FindingKind, type FindingStatus, type GovernanceEstimate, type GovernanceFindings, type GovernanceTask, type Metamodel, type ReviewRun, type ReviewSettings, type TaskScope, type TaskScopeKind,
} from '@flow-ea/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { ConnectedNotice, useReviewStart } from '../components/Connections';
import { FindingCard, RunProgress, RunTrace, useObjectNames } from '../components/Findings';
import { Modal } from '../components/Modal';
import { ErrorMessage, Field, Panel, useAction } from '../components/ui';
import { formatDateTime, formatDollars, formatNumber, pageStatus, tr } from '../i18n';
import { findingKindLabel, findingStatusLabel, runStatusLabel, taskScopeLabel } from '../labels';
import { useSession } from '../session';
import { CatalogueTree } from './CatalogueTree';
import { fromParams, toFilter, toParams, type TypeChoice } from './catalogueTypes';
import { ObjectsPage } from './ObjectsPage';

/**
 * Governance (14.27 to 14.33), for people holding the governance role alone: what tasks have found, to
 * apply or delete, and the tasks themselves, which an agent carries out on objects or diagrams. Everyone
 * who governs shares both.
 */
export function GovernanceSection() {
  const { org, workspace } = useSession();
  if (!hasAccess(org.roles, ACCESS.governance)) return <p>{tr('That page does not exist.')}</p>;
  if (!workspace) return <p>{tr('There are no workspaces yet. An Administrator can create one in Settings.')}</p>;
  return (
    <>
      <nav className="subnav" aria-label={tr('Governance')}>
        <NavLink to="/governance" end>{tr('Findings')}</NavLink>
        <NavLink to="/governance/tasks">{tr('Tasks')}</NavLink>
      </nav>
      <Routes>
        <Route index element={<GovernanceFindingsPage />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="tasks/:id" element={<TaskPage />} />
        <Route path="*" element={<p>{tr('That page does not exist.')}</p>} />
      </Routes>
    </>
  );
}

const useMetamodel = () => {
  const { M } = useSession();
  return useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) }).data;
};
const useTasks = () => {
  const { W } = useSession();
  return useQuery({
    queryKey: ['governance', W, 'tasks'], queryFn: () => api.get<GovernanceTask[]>(`${W}/governance/tasks`),
    refetchInterval: (q) => (q.state.data?.some((t) => isActive(t.lastRun)) ? 3000 : false),
  });
};
const isActive = (run: { status: ReviewRun['status'] } | null) => run?.status === 'queued' || run?.status === 'running';

// ---- Findings (14.31 to 14.33)

const PAGE_SIZE = 50;
const statusFilterLabel = (s: FindingStatus) => (s === 'accepted' ? tr('Applied') : s === 'rejected' ? tr('Deleted') : findingStatusLabel(s));

function GovernanceFindingsPage() {
  const { W, org, workspace } = useSession();
  const m = useMetamodel();
  const types = m?.objectTypes ?? [];
  const tasks = useTasks();
  // Every filter and the page live in the address, with the tree's own parameters, so Back and a link keep them.
  const [params, setParams] = useSearchParams();
  const address = params.toString();
  const choice = useMemo(() => fromParams(types, new URLSearchParams(address)), [types, address]);
  const noTypes = !!choice.types && choice.types.size === 0;
  const taskId = params.get('task') ?? '';
  const kind = params.get('kind') ?? '';
  const status = (FINDING_STATUSES as readonly string[]).includes(params.get('status') ?? '') ? params.get('status') as FindingStatus : 'open';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const offset = (page - 1) * PAGE_SIZE;
  const update = (key: string, value: string) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    return next;
  });
  const choose = (c: TypeChoice) => setParams((prev) => {
    const next = new URLSearchParams([...prev].filter(([k]) => !['type', 'only', 'rel', 'page'].includes(k)));
    for (const [k, v] of toParams(types, c)) next.append(k, v);
    return next;
  });
  const body = { ...toFilter(choice), status, ...(taskId ? { taskId } : {}), ...(kind ? { kind } : {}), limit: PAGE_SIZE, offset };
  const found = useQuery({
    queryKey: ['governance', W, 'findings', body], queryFn: () => api.post<GovernanceFindings>(`${W}/governance/findings/query`, body),
    enabled: !!m && !noTypes, placeholderData: keepPreviousData,
  });
  const names = useObjectNames(found.data?.items);
  if (!m) return <p>{tr('Loading')}</p>;
  const items = noTypes ? [] : found.data?.items;
  const total = noTypes ? 0 : found.data?.total ?? 0;
  // A read-only model still lets diagrams be changed (15.19). Live lets nothing be (8.9).
  const canApply = (k: FindingKind) => !workspace?.live && (!org.modelReadOnly || k === 'diagram_obsolete' || k === 'diagram_add_object' || k === 'diagram_remove_object');
  return (
    <div className="mm-workspace">
      <div className="filter-column">
        <CatalogueTree m={m} choice={choice} onChange={choose}>
          <p className="muted">{tr('A finding about a diagram is listed under its subject\'s type.')}</p>
          <Field label={tr('Task')}>
            <select value={taskId} onChange={(e) => update('task', e.target.value)}>
              <option value="">{tr('Any')}</option>
              {tasks.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <Field label={tr('Kind')}>
            <select value={kind} onChange={(e) => update('kind', e.target.value)}>
              <option value="">{tr('Any')}</option>
              {GOVERNANCE_FINDING_KINDS.map((k) => <option key={k} value={k}>{findingKindLabel(k)}</option>)}
            </select>
          </Field>
          <Field label={tr('Status')}>
            <select value={status} onChange={(e) => update('status', e.target.value === 'open' ? '' : e.target.value)}>
              {FINDING_STATUSES.filter((s) => s !== 'resolved').map((s) => <option key={s} value={s}>{statusFilterLabel(s)}</option>)}
            </select>
          </Field>
        </CatalogueTree>
      </div>
      <div className="mm-detail">
        <Panel title={tr('Governance findings')}>
          <p className="muted">{tr('What governance tasks have found. Everyone who governs sees the same list. Nothing changes until someone applies a finding, and a deleted one is not raised again until what it is about changes.')}</p>
          <ErrorMessage error={found.error} />
          {items?.map((f) => <FindingCard key={f.id} finding={f} metamodel={m} names={names} canAct canAccept={canApply(f.kind)} showObject />)}
          {noTypes && <p className="muted">{tr('Tick one or more types to list the findings about their objects.')}</p>}
          {!noTypes && items?.length === 0 && (
            <p className="muted">
              {status === 'open' ? tr('No open findings.') : tr('No findings like that.')}
              {tasks.data?.length === 0 && <> <Link to="/governance/tasks/new">{tr('Define the first task')}</Link></>}
            </p>
          )}
          {total > PAGE_SIZE && (
            <div className="row pager">
              <span className="muted" role="status">{pageStatus(offset, PAGE_SIZE, total)}</span>
              <button disabled={offset === 0} onClick={() => update('page', page > 2 ? String(page - 1) : '')}>{tr('Previous')}</button>
              <button disabled={offset + PAGE_SIZE >= total} onClick={() => update('page', String(page + 1))}>{tr('Next')}</button>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

// ---- Tasks and their runs (14.28 to 14.30)

/** What a task applies to, in words, naming the types or what was chosen. */
function scopeText(m: Metamodel, t: GovernanceTask): string {
  const { scope } = t;
  const shorten = (names: string[]) => (names.length > 3 ? tr('{{names}} and {{n, number}} more', { names: names.slice(0, 3).join(', '), n: names.length - 3 }) : names.join(', '));
  switch (scope.kind) {
    case 'all_objects':
    case 'all_diagrams': return taskScopeLabel(scope.kind);
    case 'object_types': return tr('Objects: {{names}}', { names: shorten(m.objectTypes.filter((x) => scope.ids.includes(x.id)).map((x) => x.pluralName)) || tr('no types left') });
    case 'diagram_types': return tr('Diagrams: {{names}}', { names: shorten(m.diagramTypes.filter((x) => scope.ids.includes(x.id)).map((x) => x.name)) || tr('no types left') });
    default: return `${taskScopeLabel(scope.kind)}: ${shorten(t.chosen.map((x) => x.name)) || tr('none left')}`;
  }
}

/** Why tasks cannot run here now, if they cannot: AI is off, the month's limit is spent, or this is Live. */
function useCannotRun(): ReactNode {
  const { O, org, workspace, editingWorkspace, switchWorkspace } = useSession();
  const { data } = useQuery({ queryKey: ['review-settings', O], queryFn: () => api.get<ReviewSettings>(`${O}/review-settings`) });
  if (workspace?.live) {
    return (
      <>
        {tr('Tasks do not run on Live, since nothing they find could be applied here.')}
        {editingWorkspace && <> <button className="link" onClick={() => switchWorkspace(editingWorkspace.id)}>{tr('Open {{name}}', { name: editingWorkspace.name })}</button></>}
      </>
    );
  }
  if (data && !data.enabled) return isAdministrator(org.roles) ? tr('AI is off. Connect it and turn on reviews in Settings, under AI Reviews, before running a task.') : tr('AI is off. An Administrator can connect it and turn on reviews in Settings.');
  if (data?.limitReached) return tr('This month\'s limit for AI has been reached, so no task runs until next month or until an Administrator raises it.');
  return null;
}

/** Says what a run covers and may cost, then starts it (14.30). */
function RunDialog({ task, onClose, onStarted }: { task: GovernanceTask; onClose: () => void; onStarted: (r: ReviewRun) => void }) {
  const { W } = useSession();
  const estimate = useQuery({ queryKey: ['governance', W, 'estimate', task.id], queryFn: () => api.get<GovernanceEstimate>(`${W}/governance/tasks/${task.id}/estimate`) });
  const a = useAction();
  const review = useReviewStart();
  const e = estimate.data;
  const diagrams = targetOf(task.scope.kind) === 'diagram';
  const left = e && e.monthlyLimit !== null ? Math.max(0, e.monthlyLimit - e.spentThisMonth) : null;
  return (
    <Modal title={tr('Run {{name}}', { name: task.name })} onClose={onClose}>
      {!e && !estimate.error && <p>{tr('Loading')}</p>}
      {e?.items === 0 && <p>{diagrams ? tr('This task covers no diagrams in this workspace.') : tr('This task covers no objects in this workspace.')}</p>}
      {e && e.items > 0 && (
        <>
          <p>
            {diagrams ? tr('It checks {{count, number}} diagrams.', { count: e.items }) : tr('It checks {{count, number}} objects.', { count: e.items })}{' '}
            {tr('Each may use up to {{budget}} of AI, so the run may cost up to {{max}}.', { budget: formatDollars(e.budget), max: formatDollars(e.maxCost) })}
          </p>
          {e.covered > e.items && <p>{tr('The task covers {{covered, number}} in all. A run takes those it has not checked, or checked longest ago, so run it again to carry on.', { covered: e.covered })}</p>}
          {e.estimatedCost !== null && e.averagePerItem !== null && <p>{tr('Earlier runs of this task cost about {{each}} for each, which would be about {{total}}.', { each: formatDollars(e.averagePerItem), total: formatDollars(e.estimatedCost) })}</p>}
          {left !== null && (
            <p>{left < (e.estimatedCost ?? e.maxCost)
              ? tr('Only {{left}} is left of this month\'s limit, so the run will stop when it is spent.', { left: formatDollars(left) })
              : tr('{{left}} is left of this month\'s limit.', { left: formatDollars(left) })}</p>
          )}
        </>
      )}
      <ConnectedNotice />
      {review.notice}
      <ErrorMessage error={estimate.error ?? a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy || !e || e.items === 0}
          onClick={() => review.start(a.run, (without) => api.post<ReviewRun>(`${W}/governance/tasks/${task.id}/run`, without ? { withoutUnconnected: true } : {}), onStarted)}>{tr('Start')}</button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}

function Tasks() {
  const { W, O } = useSession();
  const navigate = useNavigate();
  const m = useMetamodel();
  const tasks = useTasks();
  const sources = useQuery({ queryKey: ['sources', O], queryFn: () => api.get<{ id: string; name: string }[]>(`${O}/sources`) });
  const runs = useQuery({
    queryKey: ['governance', W, 'runs'], queryFn: () => api.get<ReviewRun[]>(`${W}/governance/runs?limit=20`),
    refetchInterval: (q) => (q.state.data?.some(isActive) ? 3000 : false),
  });
  const cannotRun = useCannotRun();
  // The task being run is in the address, so coming back from signing in to a source reopens its dialog (14.26).
  const [params, setParams] = useSearchParams();
  const running = tasks.data?.find((t) => t.id === params.get('run')) ?? null;
  const setRunning = (id: string | null) => setParams(id ? { run: id } : {});
  const [started, setStarted] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<GovernanceTask | null>(null);
  const [trace, setTrace] = useState<string | null>(null);
  const a = useAction();
  if (!m) return <p>{tr('Loading')}</p>;
  return (
    <>
      <Panel title={tr('Governance tasks')} actions={<button className="primary" onClick={() => navigate('/governance/tasks/new')}>{tr('New task')}</button>}>
        <p className="muted">{tr('A task is a check you write in plain words, which an AI carries out on objects or diagrams when someone runs it. It changes nothing: what it finds is listed under Findings, to apply or delete.')}</p>
        {cannotRun && <p className="notice" role="status">{cannotRun}</p>}
        <ErrorMessage error={tasks.error} />
        {started && <RunProgress runId={started} path="governance/runs" />}
        <table>
          <thead><tr><th>{tr('Task')}</th><th>{tr('Applies to')}</th><th>{tr('Sources')}</th><th>{tr('Last run')}</th><th>{tr('Open findings')}</th><th><span className="sr-only">{tr('Actions')}</span></th></tr></thead>
          <tbody>
            {tasks.data?.map((t) => (
              <tr key={t.id}>
                <td><Link to={`/governance/tasks/${t.id}`}>{t.name}</Link></td>
                <td>{scopeText(m, t)}</td>
                <td>{t.sourceIds.map((id) => sources.data?.find((s) => s.id === id)?.name ?? '').filter(Boolean).join(', ') || <span className="muted">{tr('The model alone')}</span>}</td>
                <td>{t.lastRun ? `${formatDateTime(t.lastRun.createdAt)} · ${runStatusLabel(t.lastRun.status)}` : <span className="muted">{tr('Never')}</span>}</td>
                <td>{t.openFindings > 0 ? <Link to={`/governance?task=${t.id}`}>{formatNumber(t.openFindings)}</Link> : formatNumber(0)}</td>
                <td className="actions">
                  <button disabled={!!cannotRun || isActive(t.lastRun)} onClick={() => setRunning(t.id)}>{tr('Run…')}</button>
                  <button onClick={() => navigate(`/governance/tasks/${t.id}`)}>{tr('Edit')}</button>
                  <button className="danger" onClick={() => { a.clear(); setDeleting(t); }}>{tr('Delete')}</button>
                </td>
              </tr>
            ))}
            {tasks.data?.length === 0 && <tr><td colSpan={6} className="muted">{tr('No tasks yet.')}</td></tr>}
          </tbody>
        </table>
      </Panel>
      <Panel title={tr('Recent governance runs')}>
        <ErrorMessage error={runs.error} />
        <table>
          <thead><tr><th>{tr('Started')}</th><th>{tr('Task')}</th><th>{tr('By')}</th><th>{tr('Status')}</th><th>{tr('Checked')}</th><th>{tr('Findings')}</th><th>{tr('Cost')}</th></tr></thead>
          <tbody>
            {runs.data?.map((r) => (
              <tr key={r.id}>
                <td><button className="link" onClick={() => setTrace(r.id)}>{formatDateTime(r.createdAt)}</button></td>
                <td>{r.reviewName}</td>
                <td>{r.requestedBy?.name ?? ''}</td>
                <td>
                  {runStatusLabel(r.status)}{r.error ? ` · ${r.error}` : ''}
                  {isActive(r) && <> <button className="link" disabled={a.busy} onClick={() => void a.run(() => api.post(`${W}/governance/runs/${r.id}/cancel`))}>{tr('Cancel')}</button></>}
                </td>
                <td>{tr('{{reviewed}} of {{total}}', { reviewed: formatNumber(r.progress.reviewed), total: formatNumber(r.progress.total) })}</td>
                <td>{formatNumber(r.progress.findings)}</td>
                <td>{formatDollars(r.cost)}</td>
              </tr>
            ))}
            {runs.data?.length === 0 && <tr><td colSpan={7} className="muted">{tr('No tasks have run here yet.')}</td></tr>}
          </tbody>
        </table>
        {!deleting && <ErrorMessage error={a.error} />}
      </Panel>
      {running && !cannotRun && <RunDialog task={running} onClose={() => setRunning(null)} onStarted={(r) => { setStarted(r.id); setRunning(null); }} />}
      {trace && <RunTrace runId={trace} path="governance/runs" onClose={() => setTrace(null)} />}
      {deleting && (
        <Modal title={tr('Delete {{name}}?', { name: deleting.name })} onClose={() => setDeleting(null)}>
          <p>{tr('It stops if it is running. What it has found stays under Findings, to apply or delete.')}</p>
          <ErrorMessage error={a.error} />
          <div className="row">
            <button className="danger" disabled={a.busy} onClick={() => void a.run(async () => { await api.del(`${W}/governance/tasks/${deleting.id}`); setDeleting(null); })}>{tr('Delete task')}</button>
            <button onClick={() => setDeleting(null)}>{tr('Cancel')}</button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---- Defining a task (14.28, 14.29)

interface Chosen { id: string; name: string }

/** Chooses diagrams one by one, by name and type. */
function DiagramChooser({ m, chosen, onChange }: { m: Metamodel; chosen: Chosen[]; onChange: (c: Chosen[]) => void }) {
  const { W } = useSession();
  const [q, setQ] = useState('');
  const [diagramTypeId, setType] = useState('');
  const [offset, setOffset] = useState(0);
  const body = { limit: PAGE_SIZE, offset, ...(q.trim() ? { q: q.trim() } : {}), ...(diagramTypeId ? { diagramTypeId } : {}) };
  const found = useQuery({
    queryKey: ['diagrams', W, body], queryFn: () => api.post<{ items: { id: string; name: string; typeName: string; updatedAt: string }[]; total: number }>(`${W}/diagrams/query`, body), placeholderData: keepPreviousData,
  });
  return (
    <>
      <div className="row">
        <Field label={tr('Search')}><input type="search" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} /></Field>
        <Field label={tr('Diagram type')}>
          <select value={diagramTypeId} onChange={(e) => { setType(e.target.value); setOffset(0); }}>
            <option value="">{tr('Any')}</option>
            {m.diagramTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
      </div>
      <ErrorMessage error={found.error} />
      <table>
        <thead><tr><th>{tr('Diagram')}</th><th>{tr('Type')}</th><th>{tr('Last edit')}</th></tr></thead>
        <tbody>
          {found.data?.items.map((d) => (
            <tr key={d.id}>
              <td><label className="check"><input type="checkbox" checked={chosen.some((c) => c.id === d.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, { id: d.id, name: d.name }] : chosen.filter((c) => c.id !== d.id))} /> {d.name}</label></td>
              <td>{d.typeName}</td>
              <td>{formatDateTime(d.updatedAt)}</td>
            </tr>
          ))}
          {found.data?.items.length === 0 && <tr><td colSpan={3} className="muted">{tr('No diagrams match.')}</td></tr>}
        </tbody>
      </table>
      {(found.data?.total ?? 0) > PAGE_SIZE && (
        <div className="row pager">
          <span className="muted" role="status">{pageStatus(offset, PAGE_SIZE, found.data!.total)}</span>
          <button type="button" disabled={offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>{tr('Previous')}</button>
          <button type="button" disabled={offset + PAGE_SIZE >= found.data!.total} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr('Next')}</button>
        </div>
      )}
    </>
  );
}

function TaskPage() {
  const { W, O } = useSession();
  const { id = 'new' } = useParams();
  const m = useMetamodel();
  const task = useQuery({ queryKey: ['governance', W, 'task', id], queryFn: () => api.get<GovernanceTask>(`${W}/governance/tasks/${id}`), enabled: id !== 'new', retry: false });
  const sources = useQuery({ queryKey: ['sources', O], queryFn: () => api.get<Chosen[]>(`${O}/sources`) });
  if (task.error) return <Panel title={tr('Governance task')}><ErrorMessage error={task.error} /><p><Link to="/governance/tasks">{tr('All tasks')}</Link></p></Panel>;
  if (!m || !sources.data || (id !== 'new' && !task.data)) return <p>{tr('Loading')}</p>;
  return <TaskForm key={id} task={task.data ?? null} m={m} sources={sources.data} />;
}

function TaskForm({ task, m, sources }: { task: GovernanceTask | null; m: Metamodel; sources: Chosen[] }) {
  const { W } = useSession();
  const navigate = useNavigate();
  const [name, setName] = useState(task?.name ?? '');
  const [instructions, setInstructions] = useState(task?.instructions ?? '');
  const [kind, setKind] = useState<TaskScopeKind>(task?.scope.kind ?? 'all_diagrams');
  const idsOf = (k: TaskScopeKind) => (task && task.scope.kind === k && 'ids' in task.scope ? task.scope.ids : []);
  // Each way of choosing keeps its own choice, so trying another does not lose it.
  const [objectTypeIds, setObjectTypes] = useState<string[]>(idsOf('object_types').filter((x) => m.objectTypes.some((t) => t.id === x)));
  const [diagramTypeIds, setDiagramTypes] = useState<string[]>(idsOf('diagram_types').filter((x) => m.diagramTypes.some((t) => t.id === x)));
  const [objects, setObjects] = useState<Chosen[]>(task?.scope.kind === 'objects' ? task.chosen : []);
  const [diagrams, setDiagrams] = useState<Chosen[]>(task?.scope.kind === 'diagrams' ? task.chosen : []);
  const [sourceIds, setSourceIds] = useState<string[]>(task?.sourceIds ?? []);
  const [budget, setBudget] = useState(String(task?.budget ?? 0.5));
  const [choosing, setChoosing] = useState(false);
  const a = useAction();
  const error = (f: string) => a.fields.find((x) => x.field === f || x.field.startsWith(`${f}.`))?.message;
  const toggle = (list: string[], v: string, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));
  const diagramTask = targetOf(kind) === 'diagram';
  const scope = (): TaskScope => {
    switch (kind) {
      case 'object_types': return { kind, ids: objectTypeIds };
      case 'diagram_types': return { kind, ids: diagramTypeIds };
      case 'objects': return { kind, ids: objects.map((o) => o.id) };
      case 'diagrams': return { kind, ids: diagrams.map((d) => d.id) };
      default: return { kind };
    }
  };
  const save = () => void a.run(async () => {
    const body = { name, instructions, scope: scope(), sourceIds, budget: Number(budget) };
    if (task) await api.put(`${W}/governance/tasks/${task.id}`, body); else await api.post(`${W}/governance/tasks`, body);
    navigate('/governance/tasks');
  });

  if (choosing && kind === 'objects') {
    return (
      <section className="add-items" aria-label={tr('Choose objects')}>
        <div className="row">
          <h2>{tr('Choose objects')}</h2>
          <span className="spacer" />
          <span role="status">{tr('{{count, number}} chosen', { count: objects.length })}</span>
          <button onClick={() => setChoosing(false)}>{tr('Done')}</button>
        </div>
        <ErrorMessage error={a.error} />
        <ObjectsPage picker={{
          marked: new Set(objects.map((o) => o.id)),
          actions: (ids, clear) => (
            <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => {
              const added = await Promise.all(ids.filter((x) => !objects.some((o) => o.id === x)).map((x) => api.get<Chosen>(`${W}/objects/${x}`)));
              setObjects([...objects, ...added.map((o) => ({ id: o.id, name: o.name }))]);
              clear();
            })}>{tr('Add to the task')}</button>
          ),
        }} />
      </section>
    );
  }

  const list = (items: Chosen[], onChange: (c: Chosen[]) => void) => items.length > 0 && (
    <ul className="plain-list">
      {items.map((o) => <li key={o.id}>{o.name} <button type="button" className="link" aria-label={tr('Remove {{name}}', { name: o.name })} onClick={() => onChange(items.filter((x) => x.id !== o.id))}>{tr('Remove')}</button></li>)}
    </ul>
  );
  return (
    <Panel title={task ? tr('Governance task: {{name}}', { name: task.name }) : tr('New governance task')}>
      <p><Link to="/governance/tasks">{tr('All tasks')}</Link></p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label={tr('Name')} error={error('name')}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={tr('What it applies to')}>
          <select value={kind} onChange={(e) => setKind(e.target.value as TaskScopeKind)}>
            {TASK_SCOPE_KINDS.map((k) => <option key={k} value={k}>{taskScopeLabel(k)}</option>)}
          </select>
        </Field>
        <p className="hint">{diagramTask
          ? tr('Each diagram is checked as a whole, with what it shows, when it was last edited, how often it is opened and the diagrams like it. Findings can propose deleting it, changing what is on it, or changing the model.')
          : tr('Each object is checked on its own, with its attributes, relationships and the diagrams that show it. Findings can propose changing the model.')}</p>
        {kind === 'object_types' && (
          <fieldset className="choices">
            <legend>{tr('Object types, with their subtypes')}</legend>
            <div className="checks">{m.objectTypes.map((t) => <label key={t.id} className="check"><input type="checkbox" checked={objectTypeIds.includes(t.id)} onChange={(e) => setObjectTypes(toggle(objectTypeIds, t.id, e.target.checked))} /> {t.name}</label>)}</div>
          </fieldset>
        )}
        {kind === 'diagram_types' && (
          <fieldset className="choices">
            <legend>{tr('Diagram types')}</legend>
            <div className="checks">{m.diagramTypes.map((t) => <label key={t.id} className="check"><input type="checkbox" checked={diagramTypeIds.includes(t.id)} onChange={(e) => setDiagramTypes(toggle(diagramTypeIds, t.id, e.target.checked))} /> {t.name}</label>)}</div>
          </fieldset>
        )}
        {kind === 'objects' && (
          <fieldset className="choices">
            <legend>{tr('Chosen objects')}</legend>
            {list(objects, setObjects)}
            <div><button type="button" onClick={() => { a.clear(); setChoosing(true); }}>{tr('Choose objects…')}</button></div>
          </fieldset>
        )}
        {kind === 'diagrams' && (
          <fieldset className="choices">
            <legend>{tr('Chosen diagrams')}</legend>
            {list(diagrams, setDiagrams)}
            <DiagramChooser m={m} chosen={diagrams} onChange={setDiagrams} />
          </fieldset>
        )}
        {error('scope') && <p className="error" role="alert">{error('scope')}</p>}
        <Field label={tr('What to check')} error={error('instructions')} hint={tr('In plain words. This is the prompt the AI follows for each object or diagram. It is also given the metamodel and today\'s date.')}>
          <textarea rows={10} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        </Field>
        <div className="row">
          <span className="muted">{tr('Start from:')}</span>
          {TASK_TEMPLATES.filter((t) => t.appliesTo === targetOf(kind)).map((t) => <button type="button" key={t.key} title={t.description} onClick={() => { setInstructions(t.body); if (!name) setName(t.name); }}>{t.name}</button>)}
        </div>
        <fieldset className="choices">
          <legend>{tr('Sources it may read (optional)')}</legend>
          <span className="hint">{tr('The sources set up for AI in Settings. Without any, the AI works from the model alone. Everyone who governs sees what a finding quotes from them, whoever\'s sign-in read it.')}</span>
          {sources.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={sourceIds.includes(s.id)} onChange={(e) => setSourceIds(toggle(sourceIds, s.id, e.target.checked))} /> {s.name}</label>)}
          {sources.length === 0 && <span className="muted">{tr('No sources have been set up. An Administrator adds them in Settings, under AI Reviews.')}</span>}
        </fieldset>
        <Field label={diagramTask ? tr('Budget per diagram (USD)') : tr('Budget per object (USD)')} error={error('budget')}><input type="number" min={0.01} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} /></Field>
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy}>{task ? tr('Save task') : tr('Create task')}</button>
          <button type="button" onClick={() => navigate('/governance/tasks')}>{tr('Cancel')}</button>
        </div>
      </form>
    </Panel>
  );
}
