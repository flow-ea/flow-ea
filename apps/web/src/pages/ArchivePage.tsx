import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { ErrorMessage, Panel, useAction } from '../components/ui';
import { formatDateTime, pageStatus, tr } from '../i18n';
import { useSession } from '../session';

interface ArchivedItem {
  id: string; kind: 'object' | 'relationship'; label: string; typeName: string; archivedAt: string; archivedBy: string | null; relationships: number; diagrams: number;
}
const ARCHIVE_PAGE = 50;

/** What has been deleted from the model. Only Administrators see it, and can restore or purge it (2.15 to 2.17, 2.19). */
export function ArchivePage() {
  const { W, workspace, org } = useSession();
  const [offset, setOffset] = useState(0);
  const [purging, setPurging] = useState<ArchivedItem | null>(null);
  const [purgingAll, setPurgingAll] = useState(false);
  const a = useAction();
  const purge = useAction();
  const purgeAll = useAction();
  const { data } = useQuery({
    queryKey: ['archive', W, offset], enabled: !!workspace,
    queryFn: () => api.get<{ total: number; items: ArchivedItem[] }>(`${W}/archive?limit=${ARCHIVE_PAGE}&offset=${offset}`),
  });
  if (!workspace) return null;
  const total = data?.total ?? 0;
  const includes = (i: ArchivedItem) => [
    i.relationships > 0 && tr('{{count, number}} relationships', { count: i.relationships }),
    i.diagrams > 0 && tr('{{count, number}} diagrams', { count: i.diagrams }),
  ].filter(Boolean).join(', ');
  return (
    <Panel title={tr('Archive of {{name}}', { name: workspace.name })}>
      <p className="muted">{tr('Objects and relationships deleted from the model. Only Administrators can see them here.')}</p>
      {total > 0 && <p><button className="danger" onClick={() => { purgeAll.clear(); setPurgingAll(true); }}>{tr('Purge all')}</button></p>}
      <ErrorMessage error={a.error} />
      <table>
        <thead><tr><th>{tr('Item')}</th><th>{tr('Type')}</th><th>{tr('Archived')}</th><th>{tr('By')}</th><th>{tr('Comes back with')}</th><th><span className="sr-only">{tr('Actions')}</span></th></tr></thead>
        <tbody>
          {data?.items.map((i) => (
            <tr key={i.id}>
              <td>{i.label}</td>
              <td>{i.typeName}</td>
              <td>{formatDateTime(i.archivedAt)}</td>
              <td>{i.archivedBy}</td>
              <td>{includes(i)}</td>
              <td className="row">
                {/* Restoring changes the model, which a read-only model refuses, while purging is housekeeping (15.19). */}
                {!org.modelReadOnly && <button disabled={a.busy} aria-label={tr('Restore {{name}}', { name: i.label })} onClick={() => void a.run(() => api.post(`${W}/archive/${i.id}/restore`))}>{tr('Restore')}</button>}
                <button className="danger" aria-label={tr('Purge {{name}}', { name: i.label })} onClick={() => setPurging(i)}>{tr('Purge')}</button>
              </td>
            </tr>
          ))}
          {data?.items.length === 0 && <tr><td colSpan={6} className="muted">{tr('Nothing is archived.')}</td></tr>}
        </tbody>
      </table>
      {total > ARCHIVE_PAGE && (
        <div className="row pager">
          <span className="muted" role="status">{pageStatus(offset, ARCHIVE_PAGE, total)}</span>
          <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - ARCHIVE_PAGE))}>{tr('Previous')}</button>
          <button disabled={offset + ARCHIVE_PAGE >= total} onClick={() => setOffset(offset + ARCHIVE_PAGE)}>{tr('Next')}</button>
        </div>
      )}
      {purgingAll && (
        <Modal title={tr('Purge all {{count, number}} archived items?', { count: total })} onClose={() => setPurgingAll(false)}>
          <p>{tr('This deletes everything in the archive of {{name}} for good, on every page of this list, and none of it can be restored afterwards.', { name: workspace.name })}</p>
          <ErrorMessage error={purgeAll.error} />
          <div className="row">
            <button className="danger" disabled={purgeAll.busy} onClick={async () => { if (await purgeAll.run(() => api.del(`${W}/archive`))) { setOffset(0); setPurgingAll(false); } }}>{tr('Purge all for good')}</button>
            <button onClick={() => setPurgingAll(false)}>{tr('Cancel')}</button>
          </div>
        </Modal>
      )}
      {purging && (
        <Modal title={tr('Purge {{name}}?', { name: purging.label })} onClose={() => setPurging(null)}>
          <p>{tr('This deletes it for good, and it cannot be restored afterwards.')}{purging.kind === 'object' && ` ${tr('Its archived relationships are deleted with it.')}`}</p>
          <ErrorMessage error={purge.error} />
          <div className="row">
            <button className="danger" disabled={purge.busy} onClick={async () => { if (await purge.run(() => api.del(`${W}/archive/${purging.id}`))) setPurging(null); }}>{tr('Purge for good')}</button>
            <button onClick={() => setPurging(null)}>{tr('Cancel')}</button>
          </div>
        </Modal>
      )}
    </Panel>
  );
}
