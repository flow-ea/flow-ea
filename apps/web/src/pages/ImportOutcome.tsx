import type { ImportReport } from '@flow-ea/shared';
import { tr } from '../i18n';

export function ImportOutcome({ report }: { report: ImportReport }) {
  const line = (label: string, c: ImportReport['objects']) => (report.dryRun
    ? tr('{{label}}: {{created, number}} to create, {{updated, number}} to update, {{unchanged, number}} unchanged, {{rejected, number}} rejected', { label, ...c })
    : tr('{{label}}: {{created, number}} created, {{updated, number}} updated, {{unchanged, number}} unchanged, {{rejected, number}} rejected', { label, ...c }));
  const any = (c: ImportReport['objects']) => c.created + c.updated + c.unchanged + c.rejected > 0;
  return (
    <section className="card" role="status">
      <h3>{report.dryRun ? tr('Dry run: nothing has changed') : tr('Import finished')} <span className="muted">{tr('in {{count, number}} seconds', { count: report.seconds })}</span></h3>
      {any(report.objects) && <p>{line(tr('Objects'), report.objects)}</p>}
      {any(report.relationships) && <p>{line(tr('Relationships'), report.relationships)}</p>}
      {report.domainsCreated.length > 0 && <p>{tr('New domains: {{names}}', { names: report.domainsCreated.join(', ') })}</p>}
      {report.rejectionsTotal > 0 && (
        <>
          <h4>{report.rejectionsTotal > report.rejections.length
            ? tr('{{count, number}} rejected rows, showing the first {{shown, number}}', { count: report.rejectionsTotal, shown: report.rejections.length })
            : tr('{{count, number}} rejected rows', { count: report.rejectionsTotal })}</h4>
          <div className="capped">
            <table>
              <thead><tr><th>{tr('Row')}</th><th>{tr('Why')}</th></tr></thead>
              <tbody>{report.rejections.map((r, i) => <tr key={i}><td>{r.row}</td><td>{r.reason}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
