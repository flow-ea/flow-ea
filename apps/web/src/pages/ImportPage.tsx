import { isAdministrator, storedAttributes, usesLeanix, type ImportOptions, type ImportReport, type Metamodel, objectTypeOf } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ErrorMessage, Field, Panel, useAction } from '../components/ui';
import { useSession } from '../session';
import { ImportOutcome } from './ImportOutcome';
import { LeanixImport } from './LeanixImport';
import { formatDateTime, tr } from '../i18n';
import { Trans } from 'react-i18next';

interface Job {
  id: string; filename: string; format: 'csv' | 'json' | 'yaml' | 'leanix'; status: 'uploaded' | 'queued' | 'running' | 'done' | 'failed';
  dryRun: boolean; report: ImportReport | null; error: string | null; createdAt: string; hasFile: boolean;
  columns?: string[]; preview?: string[][]; rowCount?: number; objects?: number; relationships?: number;
}

const formatOf = (name: string): 'csv' | 'json' | 'yaml' => (name.toLowerCase().endsWith('.csv') ? 'csv' : name.toLowerCase().endsWith('.json') ? 'json' : 'yaml');

/** Upload, map, try it, then commit (12.1, 12.2, 12.3). A dry run takes the same path as the real thing. */
const jobStatus = (status: Job['status']): string => ({
  uploaded: tr('Uploaded'), queued: tr('Queued'), running: tr('Running'), done: tr('Done'), failed: tr('Failed'),
})[status];

const counts = (r: ImportReport) => ({ created: r.objects.created + r.relationships.created, updated: r.objects.updated + r.relationships.updated, rejected: r.rejectionsTotal });

export function ImportPage() {
  const { M, W, org, workspace, editingWorkspace } = useSession();
  const [job, setJob] = useState<Job | null>(null);
  const [target, setTarget] = useState<'objects' | 'relationships'>('objects');
  const [objectTypeId, setObjectTypeId] = useState('');
  const [relationshipTypeId, setRelationshipTypeId] = useState('');
  const [columns, setColumns] = useState<Record<string, string>>({});
  const [matchKey, setMatchKey] = useState('');
  const [sourceColumn, setSourceColumn] = useState('');
  const [targetColumn, setTargetColumn] = useState('');
  const [endKey, setEndKey] = useState('name');
  const a = useAction();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const history = useQuery({ queryKey: ['imports', W], queryFn: () => api.get<Job[]>(`${W}/imports`), enabled: !!W && isAdministrator(org.roles) });

  // Asks directly while a job runs, because a cached answer could be the result of its earlier dry run.
  const running = job?.status === 'queued' || job?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      void api.get<Job>(`${W}/imports/${job!.id}`).then((latest) => {
        setJob((current) => (current?.id === latest.id ? { ...current, ...latest } : current));
        if (latest.status === 'done' || latest.status === 'failed') void history.refetch();
      }).catch(() => undefined);
    }, 1000);
    return () => clearInterval(timer);
  }, [running, job?.id, W]); // eslint-disable-line react-hooks/exhaustive-deps

  const type = mm.data?.objectTypes.find((t) => t.id === objectTypeId);
  const relType = mm.data?.relationshipTypes.find((t) => t.id === relationshipTypeId);

  // Columns named like a field or attribute are mapped already, which is usually most of them.
  useEffect(() => {
    if (!job?.columns) return;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const guess: Record<string, string> = {};
    const defs = target === 'objects' ? storedAttributes(type?.attributes ?? []) : relType?.attributes ?? [];
    for (const c of job.columns) {
      const n = norm(c);
      const def = defs.find((d) => norm(d.name) === n || norm(d.key) === n);
      if (def) guess[c] = `attr:${def.key}`;
      else if (target === 'objects' && ['name', 'status', 'domain', 'parent', 'links', 'id'].includes(n)) guess[c] = n;
      else if (target === 'relationships' && n === 'label') guess[c] = 'label';
      else guess[c] = 'ignore';
    }
    setColumns(guess);
    if (target === 'relationships') {
      setSourceColumn(job.columns.find((c) => /^source( name)?$|^from$/i.test(c.trim())) ?? '');
      setTargetColumn(job.columns.find((c) => /^target( name)?$|^to$/i.test(c.trim())) ?? '');
    }
  }, [job?.id, target, objectTypeId, relationshipTypeId, type, relType]); // eslint-disable-line react-hooks/exhaustive-deps

  const fieldOptions = useMemo(() => {
    const defs = target === 'objects' ? storedAttributes(type?.attributes ?? []) : relType?.attributes ?? [];
    return [
      ...(target === 'objects' ? [['name', tr('Name')], ['status', tr('Status')], ['domain', tr('Domain')], ['parent', tr('Inside (parent)')], ['links', tr('Links')], ['id', tr('Identifier')]] : [['label', tr('Label')]]),
      ...defs.map((d) => [`attr:${d.key}`, d.name]),
    ] as [string, string][];
  }, [target, type, relType]);

  if (!isAdministrator(org.roles)) return <p>{tr('Only Administrators can import data. Everyone can export it from a catalogue or diagram.')}</p>;
  if (!workspace) return <p>{tr('There are no workspaces yet. Create one in Settings first.')}</p>;
  if (workspace.live) return <p>{tr('{{name}} is Live, which changes only when an initiative is promoted, so nothing can be imported into it. Import into {{editing}} instead.', { name: workspace.name, editing: editingWorkspace?.name ?? tr('its editing workspace') })}</p>;
  if (mm.isSuccess && mm.data.objectTypes.length === 0) return <p><Trans i18nKey="The metamodel has no object types to import into yet. <a>Set one up first</a>." components={{ a: <Link to="/settings/metamodel" /> }} /></p>;

  const options = (): ImportOptions | null => {
    if (!job) return null;
    const match = matchKey || null;
    if (job.format !== 'csv') return { target: 'document', matchKey: match };
    if (target === 'objects') {
      if (!objectTypeId) { a.fail(tr('Choose which type these rows are')); return null; }
      if (!Object.values(columns).includes('name')) { a.fail(tr('Choose which column holds the name')); return null; }
      return { target: 'objects', objectTypeId, columns, matchKey: match };
    }
    if (!relationshipTypeId) { a.fail(tr('Choose which relationship type these rows are')); return null; }
    if (!sourceColumn || !targetColumn) { a.fail(tr('Choose the columns that hold the two ends')); return null; }
    const kept = Object.entries(columns).filter(([c, f]) => c !== sourceColumn && c !== targetColumn && (f.startsWith('attr:') || f === 'label'));
    return { target: 'relationships', relationshipTypeId, sourceColumn, targetColumn, endKey, columns: Object.fromEntries(kept) };
  };
  const run = (dryRun: boolean) => {
    const o = options();
    if (!o) return;
    void a.run(async () => {
      const updated = await api.post<Job>(`${W}/imports/${job!.id}/run`, { dryRun, options: o });
      setJob({ ...job!, ...updated });
    });
  };
  const upload = (file: File) => {
    void a.run(async () => {
      setJob(null);
      const format = formatOf(file.name);
      setJob(await api.upload<Job>(`${W}/imports?format=${format}&filename=${encodeURIComponent(file.name)}`, file));
      setMatchKey('');
    });
  };
  const busy = job?.status === 'queued' || job?.status === 'running';
  const canCommit = job?.status === 'done' && job.dryRun && job.hasFile;
  const committed = job?.status === 'done' && !job.dryRun;
  const matchChoices = type ? type.attributes.filter((d) => d.type === 'text' || d.type === 'number' || d.type === 'url') : [];

  return (
    <>
      <Panel title={tr('Import model data')}>
        <p className="muted">{tr('Upload a CSV with one type per file, or a JSON or YAML document holding objects and relationships. A workspace export can be imported as it stands. Diagrams are not imported.')}</p>
        <label className="button">
          {tr('Choose a file')}
          <input type="file" className="sr-only" accept=".csv,.json,.yaml,.yml" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
        </label>
        <ErrorMessage error={a.error} />
        {a.busy && !job && <p role="status">{tr('Uploading…')}</p>}
      </Panel>

      {usesLeanix(mm.data) && <LeanixImport onFinished={() => void history.refetch()} />}

      {job && (
        <Panel title={job.filename}>
          {job.format === 'csv' && job.columns && (
            <>
              <p className="muted">{tr('About {{rows, number}} rows and {{columns, number}} columns.', { rows: job.rowCount ?? 0, columns: job.columns.length })}</p>
              <div className="row">
                <Field label={tr('These rows are')}>
                  <select value={target} disabled={busy} onChange={(e) => setTarget(e.target.value as typeof target)}><option value="objects">{tr('Objects')}</option><option value="relationships">{tr('Relationships')}</option></select>
                </Field>
                {target === 'objects' ? (
                  <>
                    <Field label={tr('Object type')}>
                      <select value={objectTypeId} disabled={busy} onChange={(e) => { setObjectTypeId(e.target.value); setMatchKey(''); }}>
                        <option value="">{tr('Choose…')}</option>
                        {mm.data?.objectTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </Field>
                    <Field label={tr('Match existing objects by')} hint={tr('Rows that match update that object. The rest are created.')}>
                      <select value={matchKey} disabled={busy} onChange={(e) => setMatchKey(e.target.value)}>
                        <option value="">{tr('Don\'t match: create all of them')}</option>
                        <option value="name">{tr('Name')}</option>
                        <option value="id">{tr('Identifier')}</option>
                        {matchChoices.map((d) => <option key={d.key} value={`attr:${d.key}`}>{d.name}</option>)}
                      </select>
                    </Field>
                  </>
                ) : (
                  <>
                    <Field label={tr('Relationship type')}>
                      <select value={relationshipTypeId} disabled={busy} onChange={(e) => setRelationshipTypeId(e.target.value)}>
                        <option value="">{tr('Choose…')}</option>
                        {mm.data?.relationshipTypes.map((t) => <option key={t.id} value={t.id}>{mm.data && objectTypeOf(mm.data, t.sourceTypeId)?.name} {t.name} {mm.data && objectTypeOf(mm.data, t.targetTypeId)?.name}</option>)}
                      </select>
                    </Field>
                    <Field label={tr('Source column')}><select value={sourceColumn} onChange={(e) => setSourceColumn(e.target.value)}><option value="">{tr('Choose…')}</option>{job.columns.map((c) => <option key={c}>{c}</option>)}</select></Field>
                    <Field label={tr('Target column')}><select value={targetColumn} onChange={(e) => setTargetColumn(e.target.value)}><option value="">{tr('Choose…')}</option>{job.columns.map((c) => <option key={c}>{c}</option>)}</select></Field>
                    <Field label={tr('Those columns hold')}><select value={endKey} onChange={(e) => setEndKey(e.target.value)}><option value="name">{tr('Object names')}</option><option value="id">{tr('Identifiers')}</option></select></Field>
                  </>
                )}
              </div>
              {(target === 'objects' ? !!type : !!relType) && (
                <>
                  <h4>{tr('Columns')}</h4>
                  <table>
                    <thead><tr><th>{tr('Column')}</th><th>{tr('First value')}</th><th>{tr('Goes to')}</th></tr></thead>
                    <tbody>
                      {job.columns.filter((c) => target === 'objects' || (c !== sourceColumn && c !== targetColumn)).map((c) => (
                        <tr key={c}>
                          <td>{c}</td>
                          <td className="muted">{job.preview?.[0]?.[job.columns!.indexOf(c)]}</td>
                          <td>
                            <label><span className="sr-only">{tr('Where {{column}} goes', { column: c })}</span>
                              <select value={columns[c] ?? 'ignore'} disabled={busy} onChange={(e) => setColumns({ ...columns, [c]: e.target.value })}>
                                <option value="ignore">{tr('Leave out')}</option>
                                {fieldOptions.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                              </select>
                            </label>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </>
          )}
          {job.format !== 'csv' && (
            <>
              <p className="muted">{tr('{{objects}} and {{relationships}}. Its metamodel is not imported, so the types it names must already exist.', { objects: tr('{{count, number}} objects', { count: job.objects ?? 0 }), relationships: tr('{{count, number}} relationships', { count: job.relationships ?? 0 }) })}</p>
              <Field label={tr('Match existing objects by')} hint={tr('Rows that match update that object. The rest are created.')}>
                <select value={matchKey} disabled={busy} onChange={(e) => setMatchKey(e.target.value)}>
                  <option value="">{tr('Don\'t match: create all of them')}</option><option value="name">{tr('Name')}</option><option value="id">{tr('Identifier (its ref)')}</option>
                </select>
              </Field>
            </>
          )}
          <div className="row">
            {!committed && <button className={canCommit ? '' : 'primary'} disabled={busy || a.busy} onClick={() => run(true)}>{job.status === 'uploaded' ? tr('Run a dry run') : tr('Run the dry run again')}</button>}
            {canCommit && <button className="primary" disabled={busy || a.busy} onClick={() => run(false)}>{tr('Import for real')}</button>}
            {busy && <span role="status">{job.dryRun ? tr('Checking every row…') : tr('Importing…')}</span>}
          </div>
          {job.status === 'failed' && <p className="error" role="alert">{job.error}</p>}
          {job.report && !busy && <ImportOutcome report={job.report} />}
          {committed && <p><Link to="/objects">{tr('See the catalogue')}</Link>.</p>}
        </Panel>
      )}

      <Panel title={tr('Recent imports')}>
        <table>
          <thead><tr><th>{tr('File')}</th><th>{tr('When')}</th><th>{tr('Outcome')}</th></tr></thead>
          <tbody>
            {history.data?.map((j) => (
              <tr key={j.id}>
                <td>{j.filename}</td>
                <td>{formatDateTime(j.createdAt)}</td>
                <td>
                  {j.status === 'failed' ? tr('Failed: {{reason}}', { reason: j.error }) : j.status !== 'done' || !j.report ? jobStatus(j.status) : (j.dryRun ? tr('Dry run: {{created, number}} new, {{updated, number}} updated, {{rejected, number}} rejected', counts(j.report)) : tr('Imported: {{created, number}} new, {{updated, number}} updated, {{rejected, number}} rejected', counts(j.report)))}
                </td>
              </tr>
            ))}
            {history.data?.length === 0 && <tr><td colSpan={3} className="muted">{tr('Nothing imported yet.')}</td></tr>}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
