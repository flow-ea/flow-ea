import { hasAccess, ACCESS, familyOf, lineageOf, type Evidence, type Finding, type GovernanceFinding, type Metamodel, type ObjectType, type Proposal, type Review, type ReviewRun, type ReviewSettings, type RunStep } from '@flow-ea/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { formatDateTime, formatDollars, formatNumber, tr } from '../i18n';
import { findingKindLabel, findingStatusLabel, runStatusLabel } from '../labels';
import { useSession, type ModelObject } from '../session';
import { ConnectedNotice, useReviewStart } from './Connections';
import { Modal } from './Modal';
import { ErrorMessage, Field, Panel, useAction } from './ui';

/*
 * Findings from reviews against sources (14.16 to 14.21): what a review proposes, with the evidence
 * for it, for a person to accept, change and accept, or reject. Nothing changes until they do.
 */

/** A review's finding, or a governance task's, which may be about a diagram and is everyone's who governs (14.31). */
export type AnyFinding = Finding | GovernanceFinding;
const isGovernance = (f: AnyFinding): f is GovernanceFinding => 'taskId' in f;
/** Where a finding is acted on. Governance findings have routes of their own. */
const findingPath = (W: string, f: AnyFinding) => `${W}/${isGovernance(f) ? 'governance/findings' : 'findings'}/${f.id}`;

/** The diagram a finding names, such as the one that replaces another, as a link where it still exists. */
function DiagramLink({ id }: { id: string }) {
  const { W } = useSession();
  const { data, isError } = useQuery({ queryKey: ['diagram-info', W, id], queryFn: () => api.get<{ name: string }>(`${W}/diagrams/${id}/info`), retry: false });
  if (isError) return <>{tr('a diagram since deleted')}</>;
  return <Link to={`/diagrams/${id}`}>{data?.name ?? tr('Loading')}</Link>;
}

const typeOf = (m: Metamodel, id: string | null) => m.objectTypes.find((t) => t.id === id);

/** Whose access read a piece of evidence (14.16): shown to everyone who sees findings. */
const readAccess = (e: Evidence): string | null => (e.readAs === 'person' && e.readBy ? tr('read with {{who}}\'s access', { who: e.readBy.name })
  : e.readAs === 'organisation' ? tr('read as the organisation') : null);

/** A value as a person reads it: a status by its name, a list joined, nothing as a dash. */
function showValue(type: ObjectType | undefined, key: string | null, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === null) return type?.statuses.find((s) => s.id === value)?.name ?? String(value);
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? tr('Yes') : tr('No');
  return String(value);
}

const attributeName = (type: ObjectType | undefined, key: string | null) =>
  key === null ? tr('Status') : type?.attributes.find((a) => a.key === key)?.name ?? key;

/** What accepting a finding would do, in words. */
function ProposedChange({ finding, metamodel, names }: { finding: AnyFinding; metamodel: Metamodel; names: Map<string, string> }) {
  const type = typeOf(metamodel, finding.objectTypeId);
  const p = finding.proposal as Record<string, unknown>;
  const relName = (id: string) => metamodel.relationshipTypes.find((r) => r.id === id)?.name ?? '';
  const end = (id: string, made: string) => (id === 'subject' ? finding.objectName ?? '' : id === 'new' ? made : names.get(id) ?? id);
  switch (finding.kind) {
    case 'missing_object': {
      const q = p as Proposal<'missing_object'>;
      const made = q.name;
      return (
        <div>
          <p>{tr('Create {{type}} {{name}}', { type: typeOf(metamodel, q.objectTypeId)?.name ?? '', name: made })}</p>
          <ul>{q.relationships.map((r, i) => <li key={i}>{`${end(r.sourceId, made)} ${relName(r.relationshipTypeId)} ${end(r.targetId, made)}`}</li>)}</ul>
        </div>
      );
    }
    case 'missing_relationship': {
      const q = p as Proposal<'missing_relationship'>;
      return <p>{tr('Relate: {{relationship}}', { relationship: `${end(q.sourceId, '')} ${relName(q.relationshipTypeId)} ${end(q.targetId, '')}` })}</p>;
    }
    case 'attribute_mismatch': {
      const q = p as Proposal<'attribute_mismatch'>;
      return <p>{tr('Change {{attribute}} from {{current}} to {{value}}', { attribute: attributeName(type, q.attributeKey), current: showValue(type, q.attributeKey, q.current), value: showValue(type, q.attributeKey, q.value) })}</p>;
    }
    case 'possibly_obsolete': {
      const q = p as Proposal<'possibly_obsolete'>;
      return <p>{q.statusId ? tr('Set its status to {{status}}', { status: showValue(type, null, q.statusId) }) : tr('Archive it')}</p>;
    }
    case 'link_to_confirm':
      return <p>{tr('Choose which record in the source is this object')}</p>;
    case 'conflict': {
      const q = p as Proposal<'conflict'>;
      return <p>{tr('Sources disagree about {{attribute}}', { attribute: attributeName(type, q.attributeKey) })}</p>;
    }
    case 'diagram_obsolete': {
      const q = p as Proposal<'diagram_obsolete'>;
      return <p>{tr('Delete this diagram')}{q.supersededById && <> · {tr('Replaced by:')} <DiagramLink id={q.supersededById} /></>}</p>;
    }
    case 'diagram_add_object':
      return <p>{tr('Add {{object}} to the diagram', { object: finding.objectName ?? '' })}</p>;
    case 'diagram_remove_object':
      return <p>{tr('Take {{object}} off the diagram. It stays in the model', { object: finding.objectName ?? '' })}</p>;
    case 'observation':
      return <p className="muted">{tr('There is no change to apply. Delete it once it has been dealt with.')}</p>;
  }
}

/** Accepting, changing first where the kind allows it, confirming a link or resolving a conflict (14.17, 14.19, 14.20). */
function AcceptForm({ finding, metamodel, onDone }: { finding: AnyFinding; metamodel: Metamodel; onDone: () => void }) {
  const { W } = useSession();
  const a = useAction();
  const type = typeOf(metamodel, finding.objectTypeId);
  const p = finding.proposal as Record<string, unknown>;
  const [name, setName] = useState(String(p.name ?? ''));
  const [value, setValue] = useState<string>(typeof p.value === 'string' ? p.value : p.value === undefined || p.value === null ? '' : JSON.stringify(p.value));
  const [choice, setChoice] = useState<string>('');
  const submit = (body: object) => void a.run(async () => { await api.post(`${findingPath(W, finding)}/accept`, body); onDone(); });
  const key = p.attributeKey as string | null | undefined;
  const def = key ? type?.attributes.find((x) => x.key === key) : undefined;
  return (
    <form className="row" onSubmit={(e) => {
      e.preventDefault();
      if (finding.kind === 'missing_object') submit({ name });
      else if (finding.kind === 'attribute_mismatch' && def && (def.type === 'text' || def.type === 'long_text' || def.type === 'url')) submit({ value });
      else if (finding.kind === 'link_to_confirm') submit({ candidate: Number(choice) });
      else if (finding.kind === 'conflict') submit({ choice: choice === 'keep' ? 'keep' : Number(choice) });
      else submit({});
    }}>
      {finding.kind === 'missing_object' && <Field label={tr('Name')}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>}
      {finding.kind === 'attribute_mismatch' && def && (def.type === 'text' || def.type === 'long_text' || def.type === 'url') && (
        <Field label={def.name} error={a.fields.find((f) => f.field === def.key)?.message}><input value={value} onChange={(e) => setValue(e.target.value)} /></Field>
      )}
      {finding.kind === 'link_to_confirm' && (
        <fieldset className="choices">
          <legend>{tr('Which is it?')}</legend>
          {(p as Proposal<'link_to_confirm'>).candidates.map((c, i) => (
            <label key={i}><input type="radio" name={`c-${finding.id}`} checked={choice === String(i)} onChange={() => setChoice(String(i))} /> {c.label} {c.link && <a href={c.link} target="_blank" rel="noreferrer">{c.value}</a>}</label>
          ))}
        </fieldset>
      )}
      {finding.kind === 'conflict' && (
        <fieldset className="choices">
          <legend>{tr('Which value is right?')}</legend>
          {(p as Proposal<'conflict'>).values.map((v, i) => (
            <label key={i}><input type="radio" name={`c-${finding.id}`} checked={choice === String(i)} onChange={() => setChoice(String(i))} /> {showValue(type, key ?? null, v.value)}</label>
          ))}
          <label><input type="radio" name={`c-${finding.id}`} checked={choice === 'keep'} onChange={() => setChoice('keep')} /> {tr('Keep {{value}}, which it has now', { value: showValue(type, key ?? null, (p as Proposal<'conflict'>).current) })}</label>
        </fieldset>
      )}
      {finding.kind === 'diagram_obsolete' && <p className="notice" role="note">{tr('The diagram is deleted for good, with its layout and its share links. What it shows stays in the model.')}</p>}
      <button className={finding.kind === 'diagram_obsolete' ? 'danger' : 'primary'} disabled={a.busy || ((finding.kind === 'link_to_confirm' || finding.kind === 'conflict') && choice === '')}>
        {finding.kind === 'link_to_confirm' ? tr('Confirm') : finding.kind === 'conflict' ? tr('Resolve') : finding.kind === 'diagram_obsolete' ? tr('Delete the diagram') : isGovernance(finding) ? tr('Apply') : tr('Accept')}
      </button>
      <ErrorMessage error={a.error} />
    </form>
  );
}

function RejectForm({ finding, onDone }: { finding: AnyFinding; onDone: () => void }) {
  const { W } = useSession();
  const a = useAction();
  const [reason, setReason] = useState('');
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api.post(`${findingPath(W, finding)}/reject`, { reason }); onDone(); }); }}>
      <Field label={tr('Reason (optional)')}><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <button disabled={a.busy}>{finding.kind === 'link_to_confirm' ? tr('None of these') : isGovernance(finding) ? tr('Delete the finding') : tr('Reject')}</button>
      <ErrorMessage error={a.error} />
    </form>
  );
}

export function FindingCard({ finding, metamodel, names, canAct, canAccept = canAct, showObject = false, showOwner = false }: {
  finding: AnyFinding; metamodel: Metamodel; names: Map<string, string>; canAct: boolean; showObject?: boolean;
  /** Accepting changes the model, which a read-only model refuses, though findings can still be rejected (15.19). */
  canAccept?: boolean;
  /** In everyone's findings, whose review found it (14.16). */
  showOwner?: boolean;
}) {
  const [acting, setActing] = useState<'accept' | 'reject' | null>(null);
  const governance = isGovernance(finding);
  const origin = governance ? finding.taskName : finding.reviewName;
  const authority = finding.authoritativeSourceId ? finding.evidence.find((e) => e.sourceId === finding.authoritativeSourceId)?.sourceName : undefined;
  return (
    <article className="card finding">
      <header className="row">
        <span className="badge">{findingKindLabel(finding.kind)}</span>
        {showObject && finding.objectId && <Link to={`/objects/${finding.objectId}`}>{finding.objectName}</Link>}
        {governance && finding.diagramName && (
          <span>{tr('Diagram:')} {finding.diagramId ? <Link to={`/diagrams/${finding.diagramId}`}>{finding.diagramName}</Link> : tr('{{name}} (deleted)', { name: finding.diagramName })}</span>
        )}
        {showOwner && <span className="muted">{finding.owner ? tr('Found for {{name}}', { name: finding.owner.name }) : tr('Found for nobody in particular')}</span>}
        <span className="muted">
          {[
            finding.sourceCount > 1 ? tr('{{count, number}} sources agree', { count: finding.sourceCount }) : finding.evidence[0]?.sourceName,
            authority && tr('{{source}} is authoritative', { source: authority }),
            finding.confidence !== null && tr('Confidence {{percent}}%', { percent: Math.round(finding.confidence * 100) }),
            origin,
            governance && formatDateTime(finding.createdAt),
          ].filter(Boolean).join(' · ')}
        </span>
        {finding.status !== 'open' && <span className="badge">{governance && finding.status === 'accepted' ? tr('Applied') : governance && finding.status === 'rejected' ? tr('Deleted') : findingStatusLabel(finding.status)}</span>}
      </header>
      <p>{finding.summary}</p>
      <ProposedChange finding={finding} metamodel={metamodel} names={names} />
      {finding.evidence.length > 0 && <details>
        <summary>{tr('Evidence')}</summary>
        <ul>
          {finding.evidence.map((e) => (
            <li key={e.id}>
              <strong>{e.sourceName}</strong>{' '}
              {e.link && <a href={e.link} target="_blank" rel="noreferrer">{e.link}</a>}{' '}
              <span className="muted">{formatDateTime(e.readAt)}{readAccess(e) && ` · ${readAccess(e)}`}</span>
              {e.excerpt && <blockquote>{e.excerpt}</blockquote>}
            </li>
          ))}
        </ul>
      </details>}
      {finding.status !== 'open' && (finding.reason || finding.closedBy) && (
        <p className="muted">{[finding.closedBy, finding.reason].filter(Boolean).join(': ')}</p>
      )}
      {canAct && finding.status === 'open' && (
        <>
          <div className="row">
            {canAccept && finding.kind !== 'observation' && (
              <button onClick={() => setActing(acting === 'accept' ? null : 'accept')}>
                {finding.kind === 'link_to_confirm' ? tr('Confirm the link') : finding.kind === 'conflict' ? tr('Resolve the conflict') : governance ? tr('Apply…') : tr('Accept…')}
              </button>
            )}
            <button onClick={() => setActing(acting === 'reject' ? null : 'reject')}>{governance ? tr('Delete…') : tr('Reject…')}</button>
          </div>
          {acting === 'accept' && canAccept && <AcceptForm finding={finding} metamodel={metamodel} onDone={() => setActing(null)} />}
          {acting === 'reject' && <RejectForm finding={finding} onDone={() => setActing(null)} />}
        </>
      )}
    </article>
  );
}

/** The names of objects a set of findings mentions, so a proposed relationship reads as names rather than ids. */
export function useObjectNames(findings: AnyFinding[] | undefined): Map<string, string> {
  const { W } = useSession();
  const ids = [...new Set((findings ?? []).flatMap((f) => {
    const p = f.proposal as Record<string, unknown>;
    const rels = (p.relationships as { sourceId: string; targetId: string }[] | undefined) ?? [];
    return [...rels.flatMap((r) => [r.sourceId, r.targetId]), p.sourceId, p.targetId].filter((x): x is string => typeof x === 'string' && x.length === 36);
  }))].sort();
  const { data } = useQuery({
    queryKey: ['objects', W, 'names', ids],
    queryFn: async () => Promise.all(ids.map((id) => api.get<ModelObject>(`${W}/objects/${id}`).then((o) => [id, o.name] as const).catch(() => [id, '?'] as const))),
    enabled: ids.length > 0,
  });
  return new Map(data ?? []);
}

/** A review's run, or a governance task's, which everyone who governs may see (14.30). */
export type RunPath = 'review-runs' | 'governance/runs';

/** Polls a run until it finishes, showing its progress, then shows what it found (14.14). */
export function RunProgress({ runId, path = 'review-runs' }: { runId: string; path?: RunPath }) {
  const { W } = useSession();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['review-run', W, runId],
    queryFn: () => api.get<ReviewRun>(`${W}/${path}/${runId}`),
    refetchInterval: (q) => (q.state.data && q.state.data.status !== 'queued' && q.state.data.status !== 'running' ? false : 2000),
  });
  const a = useAction();
  const active = !data || data.status === 'queued' || data.status === 'running';
  useEffect(() => {
    if (!active) void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'findings' || q.queryKey[0] === 'review-runs' || q.queryKey[0] === 'governance' });
  }, [active, qc]);
  if (!data) return null;
  return (
    <p className="notice" role="status">
      {tr('{{review}}: {{status}}, {{reviewed}} of {{total}} reviewed, {{findings}} findings', {
        review: data.reviewName, status: runStatusLabel(data.status), reviewed: formatNumber(data.progress.reviewed), total: formatNumber(data.progress.total), findings: formatNumber(data.progress.findings),
      })}
      {data.progress.unlocated > 0 && ` · ${tr('{{count, number}} could not be located', { count: data.progress.unlocated })}`}
      {data.unreachableSources.length > 0 && ` · ${tr('Could not reach: {{sources}}', { sources: data.unreachableSources.join(', ') })}`}
      {data.error && ` · ${data.error}`}
      {active && <> <button className="link" disabled={a.busy} onClick={() => void a.run(() => api.post(`${W}/${path}/${runId}/cancel`))}>{tr('Cancel')}</button></>}
    </p>
  );
}

/** A run's trace, for Administrators (14.24), or for those who govern if a governance task's (14.30). */
export function RunTrace({ runId, path = 'review-runs', onClose }: { runId: string; path?: RunPath; onClose: () => void }) {
  const { W } = useSession();
  const { data, error } = useQuery({
    queryKey: ['review-run', W, runId, 'trace'],
    queryFn: () => api.get<ReviewRun & { steps: RunStep[]; objects: { id: string; name: string }[]; diagrams: { id: string; name: string }[] }>(`${W}/${path}/${runId}`),
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'queued' || q.state.data.status === 'running') ? 2000 : false),
  });
  const names = new Map([...data?.objects ?? [], ...data?.diagrams ?? []].map((o) => [o.id, o.name]));
  const governance = path === 'governance/runs';
  const describe = (s: RunStep) => {
    const d = s.detail as Record<string, unknown>;
    if (s.kind === 'tool') return `${String(d.tool)} ${String(d.arguments ?? '')}`;
    if (s.kind === 'model') return tr('Turn {{turn}}: {{input}} in, {{output}} out', { turn: Number(d.turn) + 1, input: formatNumber((d.tokens as { input: number }).input), output: formatNumber((d.tokens as { output: number }).output) }) + (d.text ? ` · ${String(d.text)}` : '');
    if (s.kind === 'finding') return `${String(d.outcome ?? tr('Refused'))}: ${String(d.summary ?? '')}${d.refused ? ` (${String(d.refused)})` : ''}`;
    if (s.kind === 'error') return String(d.message ?? '');
    if (s.kind === 'note') {
      if (d.note) return String(d.note);
      if (!Array.isArray(d.sources)) return '';
      if (d.sources.length === 0) return tr('No sources');
      // Whose access read each source (14.24).
      const access = (d.access ?? {}) as Record<string, string>;
      const who = (name: string) => (access[name] === 'person' ? tr('{{source}} with {{who}}\'s access', { source: name, who: data?.requestedBy?.name ?? '' })
        : access[name] === 'organisation' ? tr('{{source}} as the organisation', { source: name }) : name);
      return tr('Sources: {{sources}}', { sources: (d.sources as string[]).map(who).join(', ') });
    }
    return d.done ? tr('Finished') : tr('Started');
  };
  return (
    <Modal title={governance ? tr('Governance run') : tr('Review run')} wide onClose={onClose}>
      <ErrorMessage error={error} />
      {data && (
        <>
          <p>
            {data.requestedBy
              ? tr('{{review}}, started by {{who}} on {{when}}', { review: data.reviewName, who: data.requestedBy.name, when: formatDateTime(data.createdAt) })
              : tr('{{review}}, started on {{when}}', { review: data.reviewName, when: formatDateTime(data.createdAt) })}
            {' · '}{runStatusLabel(data.status)}{' · '}{formatDollars(data.cost)}
          </p>
          <div className="table-scroll modal-scroll">
            <table>
              <thead><tr><th>{tr('When')}</th><th>{governance ? tr('Object or diagram') : tr('Object')}</th><th>{tr('Source')}</th><th>{tr('Step')}</th><th>{tr('Detail')}</th></tr></thead>
              <tbody>
                {data.steps.map((s) => (
                  <tr key={s.seq}>
                    <td>{formatDateTime(s.at)}</td>
                    <td>{names.get(s.objectId ?? s.diagramId ?? '') ?? ''}</td>
                    <td>{s.sourceName ?? ''}</td>
                    <td>{s.kind === 'object' && s.diagramId ? 'diagram' : s.kind}</td>
                    <td>{describe(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="row"><button onClick={onClose}>{tr('Close')}</button></div>
    </Modal>
  );
}

/** Whether reviews are on, and which reviews cover a type, so the page can offer to run one. */
export function useReviewsFor(typeId: string | undefined, metamodel: Metamodel | undefined) {
  const { O } = useSession();
  const settings = useQuery({ queryKey: ['review-settings', O], queryFn: () => api.get<ReviewSettings>(`${O}/review-settings`) });
  const reviews = useQuery({ queryKey: ['reviews', O], queryFn: () => api.get<Review[]>(`${O}/reviews`), enabled: !!settings.data?.enabled });
  const covering = typeId && metamodel
    ? (reviews.data ?? []).filter((r) => r.objectTypeIds.some((t) => lineageOf(metamodel.objectTypes, typeId).includes(t)))
    : (reviews.data ?? []);
  return { settings: settings.data, reviews: covering, all: reviews.data ?? [], familyOf: (t: string) => (metamodel ? familyOf(metamodel.objectTypes, t) : [t]) };
}

/** The findings panel on an object's page: run a review on it, and act on what was found (14.14, 14.16). */
export function ObjectFindings({ object, metamodel }: { object: ModelObject; metamodel: Metamodel }) {
  const { W, org, canWrite, canDraw } = useSession();
  // Reviews run, and findings are rejected, while the model is read-only. Only accepting waits (15.19).
  const canAct = canDraw && hasAccess(org.roles, ACCESS.reviewsRun);
  const { settings, reviews } = useReviewsFor(object.objectTypeId, metamodel);
  const [showClosed, setShowClosed] = useState(false);
  const findings = useQuery({
    queryKey: ['findings', W, object.id, showClosed],
    queryFn: () => api.get<Finding[]>(`${W}/findings?objectId=${object.id}${showClosed ? '' : '&status=open'}`),
  });
  const names = useObjectNames(findings.data);
  const [reviewId, setReviewId] = useState('');
  const [runId, setRunId] = useState<string | null>(null);
  const a = useAction();
  const review = useReviewStart();
  if (!settings?.enabled && !findings.data?.length) return null;
  const chosen = reviewId || reviews[0]?.id || '';
  return (
    <Panel title={tr('Findings')} actions={canAct && settings?.enabled && reviews.length > 0 && (
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        review.start(a.run, (without) => api.post<ReviewRun>(`${W}/review-runs`, { reviewId: chosen, objectIds: [object.id], ...(without ? { withoutUnconnected: true } : {}) }), (r) => setRunId(r.id));
      }}>
        <select aria-label={tr('Review')} value={chosen} onChange={(e) => setReviewId(e.target.value)}>
          {reviews.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <button disabled={a.busy || !chosen}>{tr('Review')}</button>
      </form>
    )}>
      <ConnectedNotice />
      {review.notice}
      <ErrorMessage error={a.error ?? findings.error} />
      {runId && <RunProgress runId={runId} />}
      {findings.data?.map((f) => <FindingCard key={f.id} finding={f} metamodel={metamodel} names={names} canAct={canAct} canAccept={canAct && canWrite} />)}
      {findings.data?.length === 0 && <p className="muted">{showClosed ? tr('No findings yet.') : tr('No open findings.')}</p>}
      <label className="check"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> {tr('Show findings already dealt with')}</label>
    </Panel>
  );
}
