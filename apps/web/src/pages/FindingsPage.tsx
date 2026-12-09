import { hasAccess, isAdministrator, ACCESS, REVIEW_FINDING_KINDS, type Finding, type FindingCounts, type FindingKind, type Metamodel, type ReviewRun, type RunEstimate } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { ConnectedNotice, useReviewStart } from '../components/Connections';
import { FindingCard, RunProgress, RunTrace, useObjectNames, useReviewsFor } from '../components/Findings';
import { ErrorMessage, Field, Panel, useAction } from '../components/ui';
import { formatDateTime, formatDollars, formatNumber, tr } from '../i18n';
import { findingKindLabel, runStatusLabel } from '../labels';
import { useSession } from '../session';
import { CatalogueTree } from './CatalogueTree';
import { fromParams, toFilter, toParams, type TypeChoice } from './catalogueTypes';

/**
 * Findings across the workspace (14.22): how many are open by source, review and kind, the findings
 * themselves to act on, reviewing a whole type at once (14.15), and recent runs (14.14, 14.24). The
 * catalogue's tree narrows the findings and their counts to the objects of the types ticked, and to
 * those with the relationships ticked beneath a type (4.1, 4.2), and is kept in the address like the catalogue's.
 */
export function FindingsPage() {
  const { org } = useSession();
  // Findings are each person's own, from reviews they start, so viewers have none (14.16).
  if (!hasAccess(org.roles, ACCESS.findingsRead)) return <p>{tr('That page does not exist.')}</p>;
  return <Findings />;
}

function Findings() {
  const { M, O, W, org, userId, canWrite, canDraw } = useSession();
  // Reviews run, and findings are rejected, while the model is read-only. Only accepting waits (15.19).
  const canAct = canDraw && hasAccess(org.roles, ACCESS.reviewsRun);
  const isAdmin = isAdministrator(org.roles);
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const { settings, all: reviews, familyOf } = useReviewsFor(undefined, mm.data);
  const sources = useQuery({ queryKey: ['sources', O], queryFn: () => api.get<{ id: string; name: string }[]>(`${O}/sources`) });
  const [sourceId, setSourceId] = useState('');
  const [reviewId, setReviewId] = useState('');
  const [kind, setKind] = useState<FindingKind | ''>('');
  // Each person sees their own findings. Administrators can look at everyone's, but act only on their own (14.16).
  const [everyone, setEveryone] = useState(false);
  const seeAll = isAdmin && everyone;
  const types = mm.data?.objectTypes ?? [];
  const [params, setParams] = useSearchParams();
  const address = params.toString();
  const choice = useMemo(() => fromParams(types, new URLSearchParams(address)), [types, address]);
  const noTypes = !!choice.types && choice.types.size === 0;
  const byObject = useMemo(() => toFilter(choice), [choice]);
  const filter = { status: 'open', limit: 200, ...(sourceId ? { sourceId } : {}), ...(reviewId ? { reviewId } : {}), ...(kind ? { kind } : {}), ...(seeAll ? { everyone: true } : {}), ...byObject };
  const findings = useQuery({ queryKey: ['findings', W, filter], queryFn: () => api.post<Finding[]>(`${W}/findings/query`, filter), enabled: mm.isSuccess && !noTypes });
  const counts = useQuery({
    queryKey: ['findings', W, 'counts', byObject, seeAll],
    queryFn: () => api.post<FindingCounts & { total: number }>(`${W}/findings/counts`, { ...byObject, ...(seeAll ? { everyone: true } : {}) }),
    enabled: mm.isSuccess,
  });
  const runs = useQuery({
    queryKey: ['review-runs', W, seeAll], queryFn: () => api.get<ReviewRun[]>(`${W}/review-runs?limit=20${seeAll ? '&everyone=true' : ''}`),
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'queued' || r.status === 'running') ? 3000 : false),
  });
  const names = useObjectNames(findings.data);
  const [trace, setTrace] = useState<string | null>(null);

  // Reviewing a whole type (14.15).
  const [runReview, setRunReview] = useState('');
  const [runType, setRunType] = useState('');
  const [started, setStarted] = useState<string | null>(null);
  const a = useAction();
  const review = useReviewStart();
  const chosenReview = reviews.find((r) => r.id === (runReview || reviews[0]?.id));
  const reviewable = types.filter((t) => chosenReview?.objectTypeIds.some((r) => familyOf(r).includes(t.id)));
  const chosenType = runType && reviewable.some((t) => t.id === runType) ? runType : reviewable[0]?.id ?? '';
  // Only Administrators review a whole type, after seeing what it may cost (14.13, 14.15).
  const estimate = useQuery({
    queryKey: ['review-runs', W, 'estimate', chosenReview?.id, chosenType],
    queryFn: () => api.get<RunEstimate>(`${W}/review-runs/estimate?reviewId=${chosenReview!.id}&objectTypeId=${chosenType}`),
    enabled: isAdmin && canAct && !!chosenReview && !!chosenType && !!settings?.enabled,
  });
  const e = estimate.data;
  const left = e && e.monthlyLimit !== null ? Math.max(0, e.monthlyLimit - e.spentThisMonth) : null;

  if (!mm.data) return <p>{tr('Loading')}</p>;
  if (settings && !settings.enabled && !counts.data?.total) {
    return <Panel title={tr('Findings')}><p className="muted">{isAdmin ? tr('Reviews are off. Turn them on in Settings, under AI Reviews.') : tr('Reviews are off. An Administrator can turn them on in Settings.')}</p></Panel>;
  }
  return (
    <div className="mm-workspace">
      <div className="filter-column">
        <CatalogueTree m={mm.data} choice={choice} onChange={(c: TypeChoice) => setParams(toParams(types, c))}>
          {isAdmin && (
            <label className="check"><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> {tr("Everyone's findings")}</label>
          )}
          <Field label={tr('Source')}>
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              <option value="">{tr('Any')}</option>
              {sources.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label={tr('Review')}>
            <select value={reviewId} onChange={(e) => setReviewId(e.target.value)}>
              <option value="">{tr('Any')}</option>
              {reviews.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label={tr('Kind')}>
            <select value={kind} onChange={(e) => setKind(e.target.value as FindingKind | '')}>
              <option value="">{tr('Any')}</option>
              {REVIEW_FINDING_KINDS.map((k) => <option key={k} value={k}>{findingKindLabel(k)}</option>)}
            </select>
          </Field>
        </CatalogueTree>
      </div>
      <div className="mm-detail">
        <Panel title={tr('Findings')}>
          <ErrorMessage error={findings.error ?? counts.error} />
          {counts.data && (
            <div className="stats">
              <div className="stat"><strong>{formatNumber(counts.data.total)}</strong> {tr('open')}</div>
              {counts.data.bySource.map((s) => <div key={s.name} className="stat"><strong>{formatNumber(s.count)}</strong> {s.name}</div>)}
              {counts.data.byKind.map((k) => <div key={k.kind} className="stat"><strong>{formatNumber(k.count)}</strong> {findingKindLabel(k.kind)}</div>)}
            </div>
          )}
          {counts.data && counts.data.byReview.length > 0 && (
            <p className="muted">{counts.data.byReview.map((r) => tr('{{name}}: {{n, number}}', { name: r.name, n: r.count })).join(' · ')}</p>
          )}
          {findings.data?.map((f) => <FindingCard key={f.id} finding={f} metamodel={mm.data} names={names} canAct={canAct && f.owner?.id === userId} canAccept={canAct && canWrite && f.owner?.id === userId} showObject showOwner={seeAll} />)}
          {noTypes && <p className="muted">{tr('Tick one or more types to list the findings about their objects.')}</p>}
          {!noTypes && findings.data?.length === 0 && <p className="muted">{tr('No open findings.')}</p>}
        </Panel>

        {canAct && isAdmin && settings?.enabled && reviews.length > 0 && (
          <Panel title={tr('Review a whole type')}>
            <form className="row" onSubmit={(e) => {
              e.preventDefault();
              review.start(a.run, (without) => api.post<ReviewRun>(`${W}/review-runs`, { reviewId: chosenReview!.id, objectTypeId: chosenType, ...(without ? { withoutUnconnected: true } : {}) }), (r) => setStarted(r.id));
            }}>
              <Field label={tr('Review')}>
                <select value={chosenReview?.id ?? ''} onChange={(e) => setRunReview(e.target.value)}>
                  {reviews.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </Field>
              <Field label={tr('Every object of')}>
                <select value={chosenType} onChange={(e) => setRunType(e.target.value)}>
                  {reviewable.map((t) => <option key={t.id} value={t.id}>{t.pluralName}</option>)}
                </select>
              </Field>
              <button className="primary" disabled={a.busy || !chosenType || e?.objects === 0}>{tr('Start review')}</button>
            </form>
            {e && (
              <div className="notice" role="note">
                <p><strong>{tr('This can be expensive.')}</strong> {tr('It reviews {{count, number}} objects, each with up to {{budget}} of AI, so it may cost up to {{max}}.', { count: e.objects, budget: formatDollars(e.budget), max: formatDollars(e.maxCost) })}</p>
                {e.estimatedCost !== null && e.averagePerObject !== null && (
                  <p>{tr('Earlier runs of this review cost about {{each}} an object, which would be about {{total}}.', { each: formatDollars(e.averagePerObject), total: formatDollars(e.estimatedCost) })}</p>
                )}
                {left !== null && (
                  <p>{left < (e.estimatedCost ?? e.maxCost)
                    ? tr('Only {{left}} is left of this month\'s limit, so the run will stop when it is spent.', { left: formatDollars(left) })
                    : tr('{{left}} is left of this month\'s limit.', { left: formatDollars(left) })}</p>
                )}
                {left === null && <p>{tr('There is no monthly limit. You can set one in Settings, under AI Reviews, and cancel the run at any time.')}</p>}
              </div>
            )}
            {e?.objects === 0 && <p className="muted">{tr('There are no objects of that type to review.')}</p>}
            <ConnectedNotice />
            {review.notice}
            <ErrorMessage error={a.error} />
            {started && <RunProgress runId={started} />}
          </Panel>
        )}

        <Panel title={tr('Recent review runs')}>
          <table>
            <thead><tr><th>{tr('Started')}</th><th>{tr('Review')}</th><th>{tr('By')}</th><th>{tr('Status')}</th><th>{tr('Reviewed')}</th><th>{tr('Findings')}</th><th>{tr('Cost')}</th></tr></thead>
            <tbody>
              {runs.data?.map((r) => (
                <tr key={r.id}>
                  <td>{isAdmin ? <button className="link" onClick={() => setTrace(r.id)}>{formatDateTime(r.createdAt)}</button> : formatDateTime(r.createdAt)}</td>
                  <td>{r.dryRun ? tr('{{name}} (trial)', { name: r.reviewName }) : r.reviewName}</td>
                  <td>{r.requestedBy?.name ?? ''}</td>
                  <td>{runStatusLabel(r.status)}{r.error ? ` · ${r.error}` : ''}</td>
                  <td>{tr('{{reviewed}} of {{total}}', { reviewed: formatNumber(r.progress.reviewed), total: formatNumber(r.progress.total) })}</td>
                  <td>{formatNumber(r.progress.findings)}</td>
                  <td>{formatDollars(r.cost)}</td>
                </tr>
              ))}
              {runs.data?.length === 0 && <tr><td colSpan={7} className="muted">{tr('No reviews have run here yet.')}</td></tr>}
            </tbody>
          </table>
        </Panel>
        {trace && <RunTrace runId={trace} onClose={() => setTrace(null)} />}
      </div>
    </div>
  );
}
