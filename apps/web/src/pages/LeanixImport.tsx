import { isAdministrator } from '@flow-ea/shared';
import type { ImportReport, LeanixImportStatus, LeanixPreview, Metamodel } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ErrorMessage, Panel, useAction } from '../components/ui';
import { useSession } from '../session';
import { ImportOutcome } from './ImportOutcome';
import { SelectionTree } from './LeanixSelection';
import { previewTrees, unavailableItems } from './leanixTree';
import { formatList, formatNumber, tr } from '../i18n';
import { Trans } from 'react-i18next';

interface Job {
  id: string; filename: string; status: 'uploaded' | 'queued' | 'running' | 'done' | 'failed';
  dryRun: boolean; report: ImportReport | null; error: string | null; hasFile: boolean;
}

/** Read, choose, try it, then commit (12.8 to 12.12). */
export function LeanixImport({ onFinished }: { onFinished: () => void }) {
  const { M, W, org } = useSession();
  const [job, setJob] = useState<Job | null>(null);
  const [excludedObjects, setExcludedObjects] = useState<Set<string>>(new Set());
  const [excludedRelationships, setExcludedRelationships] = useState<Set<string>>(new Set());
  const [tried, setTried] = useState(false);
  const a = useAction();
  const status = useQuery({ queryKey: ['leanix-status', W], enabled: !!W && isAdministrator(org.roles), queryFn: () => api.get<LeanixImportStatus>(`${W}/imports/leanix`) });
  const metamodel = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const running = job?.status === 'queued' || job?.status === 'running';
  const preview = useQuery({
    queryKey: ['leanix-preview', W, job?.id], enabled: !!job && !running && job.hasFile, staleTime: Infinity,
    queryFn: () => api.get<LeanixPreview>(`${W}/imports/${job!.id}/leanix`),
  });

  const trees = useMemo(() => (metamodel.data && preview.data ? previewTrees(metamodel.data, preview.data) : null), [metamodel.data, preview.data]);
  const unavailable = useMemo(
    () => unavailableItems(preview.data?.relationshipGroups ?? [], preview.data?.objectGroups ?? [], excludedObjects),
    [preview.data, excludedObjects],
  );

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      void api.get<Job>(`${W}/imports/${job!.id}`).then((latest) => {
        setJob((current) => (current?.id === latest.id ? latest : current));
        if (latest.status !== 'queued' && latest.status !== 'running') onFinished();
      }).catch(() => undefined);
    }, 1000);
    return () => clearInterval(timer);
  }, [running, job?.id, W]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!status.data) return null;
  const s = status.data;
  const read = () => void a.run(async () => {
    setExcludedObjects(new Set());
    setExcludedRelationships(new Set());
    setTried(false);
    setJob(null);
    setJob(await api.post<Job>(`${W}/imports/leanix`));
  });
  const run = (dryRun: boolean) => void a.run(async () => {
    const updated = await api.post<Job>(`${W}/imports/${job!.id}/run`, {
      dryRun, options: { target: 'leanix', excludeObjects: [...excludedObjects], excludeRelationships: [...excludedRelationships] },
    });
    setJob(updated);
    setTried(dryRun);
  });
  const change = (set: Set<string>, apply: (next: Set<string>) => void) => (ids: string[], include: boolean) => {
    const next = new Set(set);
    for (const id of ids) { if (include) next.delete(id); else next.add(id); }
    apply(next);
    // A dry run only speaks for what was ticked when it ran.
    setTried(false);
  };
  const committed = job?.status === 'done' && !job.dryRun;
  const reading = running && !preview.data;
  const data = job && !committed && job.hasFile ? preview.data : undefined;
  const canCommit = job?.status === 'done' && job.dryRun && tried;
  const none: ReadonlyMap<string, string[]> = new Map();

  return (
    <Panel title={tr('Import from LeanIX')}>
      {s.missingTypes.length > 0 ? (
        <div role="alert">
          <p>{tr('This metamodel is not suitable for a LeanIX import, so importing is turned off. It has no types for: {{types}}.', { types: s.missingTypes.join(', ') })}</p>
          <p><Trans i18nKey="<a>Set up a suitable metamodel</a>. The LeanIX v4 model from <b>flow-models</b> has everything an import needs." components={{ a: <Link to="/settings/metamodel" />, b: <a href="https://github.com/flow-ea/flow-models" target="_blank" rel="noreferrer" /> }} /></p>
        </div>
      ) : s.missingAttributes.length > 0 ? (
        <div role="alert">
          <p>{tr('This metamodel is not suitable for a LeanIX import yet. Its fact sheet types need the attributes that hold a description and the link back to LeanIX: {{attributes}}.', { attributes: formatList([...new Set(s.missingAttributes.map((m) => m.attribute))]) })}</p>
          <button disabled={a.busy} onClick={() => void a.run(() => api.post(`${W}/imports/leanix/add-attributes`))}>{tr('Add the missing attributes')}</button>
        </div>
      ) : !s.configured ? (
        <p><Trans i18nKey="LeanIX is not connected yet. <a>Enter its URL, workspace and API token in Settings</a>." components={{ a: <Link to="/settings" /> }} /></p>
      ) : (
        <>
          <p className="muted">{tr('Reads fact sheets and their relations from {{workspace}} at {{url}}, then lets you choose what to bring in. Name, description and status are mapped, and each object links back to its fact sheet. Importing again updates what was brought in before.', { workspace: s.workspace, url: s.url })}</p>
          <button className={data ? '' : 'primary'} disabled={running || a.busy} onClick={read}>{job ? tr('Read from LeanIX again') : tr('Read from LeanIX')}</button>
          {reading && <p role="status">{tr('Reading from LeanIX…')}</p>}
        </>
      )}
      <ErrorMessage error={a.error} />
      <ErrorMessage error={preview.error} />
      {job?.status === 'failed' && <p className="error" role="alert">{job.error}</p>}
      {data && (
        <>
          {trees && (
            <div className="selection-columns">
              <SelectionTree
                title={tr('Objects')} empty={tr('LeanIX returned no fact sheets of a type this metamodel holds.')}
                nodes={trees.objects} excluded={excludedObjects} unavailable={none} disabled={running} onChange={change(excludedObjects, setExcludedObjects)}
              />
              <SelectionTree
                title={tr('Relationships')} description={tr('A relationship can only be chosen while both of its objects are being imported.')}
                empty={tr('LeanIX returned no relations this metamodel can hold.')}
                nodes={trees.relationships} excluded={excludedRelationships} unavailable={unavailable} disabled={running} onChange={change(excludedRelationships, setExcludedRelationships)}
              />
            </div>
          )}
          {data.unmapped.length > 0 && (
            <>
              <h4>{tr('Found in LeanIX, but cannot be imported')}</h4>
              <ul>{data.unmapped.map((u) => <li key={u.label}>{u.label} <span className="muted">({formatNumber(u.count)})</span></li>)}</ul>
            </>
          )}
          <div className="row">
            <button className={canCommit ? '' : 'primary'} disabled={running || a.busy} onClick={() => run(true)}>{tried ? tr('Run the dry run again') : tr('Run a dry run')}</button>
            {canCommit && <button className="primary" disabled={running || a.busy} onClick={() => run(false)}>{tr('Import for real')}</button>}
            {running && <span role="status">{job.dryRun ? tr('Checking every row…') : tr('Importing…')}</span>}
          </div>
        </>
      )}
      {job?.report && !running && <ImportOutcome report={job.report} />}
      {committed && <p><Link to="/objects">{tr('See the catalogue')}</Link>.</p>}
    </Panel>
  );
}
