import type { ShareLink, ShareView } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { Share2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { CopyButton, ErrorMessage, useAction } from '../components/ui';
import { useSession } from '../session';
import { formatDateTime, tr } from '../i18n';

const linkFor = (token: string) => `${location.origin}/s/${token}`;
/** For Confluence, Notion, Miro, SharePoint and anything else that takes an iframe (11.6). */
const embedFor = (token: string) => `<iframe src="${linkFor(token)}?embed=1" width="100%" height="600" style="border:0" allowfullscreen></iframe>`;

/**
 * Makes and revokes share links (11.1, 11.2, 11.6). Only a hash of a link is kept, so its address
 * is shown once, when it is made, and a lost one is replaced with a new link. A canvas passes where
 * it is looking. A matrix passes nothing, since it opens with its saved view, and offers to show
 * people's names in its cells (11.7).
 */
export function ShareButton({ diagramId, view, matrix = false }: { diagramId: string; view?: () => ShareView; matrix?: boolean }) {
  const { W } = useSession();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(true);
  const [showPeople, setShowPeople] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const a = useAction();
  const links = useQuery({
    queryKey: ['share-links', W, diagramId],
    queryFn: () => api.get<ShareLink[]>(`${W}/diagrams/${diagramId}/share-links`),
    enabled: open,
  });
  const close = () => { setOpen(false); setMade(null); setShowPeople(false); a.clear(); };

  return (
    <>
      <button title={tr('Share a read-only live view of this diagram')} onClick={() => setOpen(true)}><Share2 size={16} aria-hidden /> {tr('Share')}</button>
      {open && (
        <Modal title={tr('Share this diagram')} wide onClose={close}>
          <p>{matrix
            ? tr('Anyone with the link sees this matrix without signing in, as it is when they open or reload the page. They cannot edit it or open object details. It opens with the filters and open parents saved with the matrix.')
            : tr('Anyone with the link sees this diagram as it changes, without signing in. They cannot edit it or open object details. It opens where you are looking now.')}</p>
          {made ? (
            <div className="share-made">
              <label>
                {tr('Link')}
                <span className="row">
                  <input readOnly value={linkFor(made)} onFocus={(e) => e.target.select()} aria-label={tr('Share link')} />
                  <CopyButton label={tr('Copy link')} text={linkFor(made)} />
                </span>
              </label>
              <label>
                {tr('Embed code')}
                <span className="row">
                  <input readOnly value={embedFor(made)} onFocus={(e) => e.target.select()} aria-label={tr('Embed code')} />
                  <CopyButton label={tr('Copy embed code')} text={embedFor(made)} />
                </span>
              </label>
              <p className="muted">{tr('Copy it now. The link is not shown again. If it is lost, make another and revoke this one.')}</p>
            </div>
          ) : (
            <form onSubmit={(e) => {
              e.preventDefault();
              void a.run(async () => {
                const link = await api.post<ShareLink & { token: string }>(`${W}/diagrams/${diagramId}/share-links`, { limitToDiagram: limit, view: view?.() ?? null, showPeople });
                setMade(link.token);
              });
            }}>
              <label className="check">
                <input type="checkbox" checked={limit} onChange={(e) => setLimit(e.target.checked)} />
                {tr('Limit to this diagram')}
              </label>
              <p className="muted hint">{limit ? tr('Viewers stay on this diagram.') : tr('Viewers can also open other diagrams in this workspace from this one.')}</p>
              {matrix && (
                <>
                  <label className="check">
                    <input type="checkbox" checked={showPeople} onChange={(e) => setShowPeople(e.target.checked)} />
                    {tr("Show people's names")}
                  </label>
                  <p className="muted hint">{showPeople
                    ? tr('Cells showing a person show their name to viewers.')
                    : tr('Cells showing a person show a dot to viewers. This cannot be changed once the link is made.')}</p>
                </>
              )}
              <ErrorMessage error={a.error} />
              <div className="row"><button className="primary" disabled={a.busy}>{tr('Create link')}</button></div>
            </form>
          )}

          <h3>{tr('Links to this diagram')}</h3>
          {links.data?.length ? (
            <ul className="share-links">
              {links.data.map((l) => (
                <li key={l.id}>
                  <span>
                    {tr('Made by {{name}} on {{date}}', { name: l.createdByName ?? tr('someone'), date: formatDateTime(l.createdAt) })}
                    <span className="muted"> · {l.limitToDiagram ? tr('this diagram only') : tr('can open other diagrams')}</span>
                    {matrix && <span className="muted"> · {l.showPeople ? tr("shows people's names") : tr("hides people's names")}</span>}
                  </span>
                  <button className="danger" onClick={() => void a.run(() => api.del(`${W}/share-links/${l.id}`))}>{tr('Revoke')}</button>
                </li>
              ))}
            </ul>
          ) : <p className="muted">{links.isPending ? tr('Loading…') : tr('None yet.')}</p>}
          <div className="row"><button type="button" onClick={close}>{tr('Done')}</button></div>
        </Modal>
      )}
    </>
  );
}
