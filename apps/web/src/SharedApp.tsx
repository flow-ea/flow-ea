import type { ShareLanding } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { api } from './api';
import { CanvasPage } from './canvas/CanvasPage';
import { SessionProvider, type Session } from './session';
import { useTheme } from './theme';
import { tr } from './i18n';

function SharedDiagram() {
  const { id } = useParams();
  return <CanvasPage key={id} id={id!} />;
}

/**
 * A share link's page (11.1, 11.6): one diagram, read-only and live, with no sign-in and no seat.
 * It is served under /s/<token>, so the canvas's own links to other diagrams stay inside the link,
 * and the server decides which of those the link reaches (11.2).
 */
export function SharedApp({ token, embed }: { token: string; embed: boolean }) {
  useTheme();
  const landing = useQuery({ queryKey: ['share', token], queryFn: () => api.get<ShareLanding>(`/share/${token}`) });
  if (landing.isPending) return <p className="centred">{tr('Loading')}</p>;
  if (landing.isError) {
    return (
      <main className="centred">
        <h1>{tr('This link does not work')}</h1>
        <p>{tr('It may have been revoked, or sharing turned off. Ask whoever shared it for a new link.')}</p>
      </main>
    );
  }
  const l = landing.data;
  const session: Session = {
    org: { id: '', name: '', roles: ['viewer'] },
    workspace: { id: 'shared', name: l.workspaceName },
    userId: '', workspaces: [], canWrite: false, canDraw: false, editingWorkspace: null, switchWorkspace: () => undefined,
    O: '', M: `/share/${token}/metamodel`, W: `/share/${token}/w`,
    shared: { token, diagramId: l.diagramId, limitToDiagram: l.limitToDiagram, view: l.view, embed },
  };
  return (
    <SessionProvider value={session}>
      <div className={embed ? 'shared embedded' : 'shared'}>
        <Routes>
          <Route path="/" element={<Navigate to={`/diagrams/${l.diagramId}`} replace />} />
          <Route path="/diagrams/:id" element={<SharedDiagram />} />
          <Route path="*" element={<main className="centred"><p>{tr('That page is not part of this share link.')}</p></main>} />
        </Routes>
      </div>
    </SessionProvider>
  );
}
