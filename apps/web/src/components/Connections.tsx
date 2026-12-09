import type { MyConnection, ReviewRun, UnconnectedSource } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { formatDateTime, tr } from '../i18n';
import { useSession } from '../session';
import { ErrorMessage, Panel, useAction } from './ui';

/**
 * Connecting my own account to the sources each person signs in to (14.26). Reviews I start read those
 * sources with my access. Connecting sends me to the source's sign-in page, which sends me back to
 * /connections/callback, where the sign-in is finished.
 */

/** Starts my sign-in to a source and goes to its sign-in page, to come back here afterwards. */
async function goConnect(O: string, sourceId: string, returnTo: string) {
  const { url } = await api.post<{ url: string }>(`${O}/sources/${sourceId}/connect`, { returnTo });
  window.location.assign(url);
}

function ConnectButton({ sourceId, children, primary }: { sourceId: string; children: ReactNode; primary?: boolean }) {
  const { O } = useSession();
  const { pathname, search } = useLocation();
  const a = useAction();
  return (
    <>
      <button type="button" className={primary ? 'primary' : undefined} disabled={a.busy} onClick={() => void a.run(() => goConnect(O, sourceId, `${pathname}${search}`))}>{children}</button>
      <ErrorMessage error={a.error} />
    </>
  );
}

/** Settings, Connections: the sources each person signs in to, and whether I have. */
export function ConnectionsPage() {
  const { O } = useSession();
  const { state } = useLocation() as { state: { connected?: string } | null };
  const { data, error } = useQuery({ queryKey: ['source-connections', O], queryFn: () => api.get<MyConnection[]>(`${O}/source-connections`) });
  const a = useAction();
  const status = (c: MyConnection) => (c.status === 'connected'
    ? tr('Connected on {{when}}', { when: formatDateTime(c.connectedAt!) })
    : c.status === 'lapsed' ? tr('Lapsed: connect again') : tr('Not connected'));
  return (
    <Panel title={tr('Connections')}>
      <p className="muted">{tr('Reviews and governance tasks you start read these sources with your own sign-in, so they see only what you may see, and the source records that it was you.')}</p>
      {state?.connected && <p className="notice" role="status">{tr('Connected to {{name}}.', { name: state.connected })}</p>}
      <ErrorMessage error={error ?? a.error} />
      {data?.length === 0 && <p className="muted">{tr('No source asks each person to sign in.')}</p>}
      {!!data?.length && (
        <table>
          <thead><tr><th>{tr('Source')}</th><th>{tr('Status')}</th><th /></tr></thead>
          <tbody>
            {data.map((c) => (
              <tr key={c.sourceId}>
                <td>{c.sourceName}{c.paused && <span className="muted"> · {tr('Paused')}</span>}</td>
                <td>{status(c)}{c.status === 'lapsed' && c.message ? <span className="muted"> · {c.message}</span> : null}</td>
                <td className="row">
                  {c.status !== 'connected' && <ConnectButton sourceId={c.sourceId} primary>{c.status === 'lapsed' ? tr('Connect again') : tr('Connect')}</ConnectButton>}
                  {c.status !== 'not_connected' && <button type="button" disabled={a.busy} onClick={() => void a.run(() => api.del(`${O}/sources/${c.sourceId}/connection`))}>{tr('Disconnect')}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

/** Where sources send me back after signing in. The state names the organisation it was started in. */
export function ConnectCallback() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const state = params.get('state') ?? '';
    const org = state.split('.')[0] ?? '';
    const code = params.get('code');
    const failure = params.get('error');
    const description = params.get('error_description');
    api.post<{ sourceName: string; returnTo: string | null }>(`/orgs/${org}/source-connections/finish`, {
      state, ...(code ? { code } : {}), ...(failure ? { error: failure } : {}), ...(description ? { errorDescription: description } : {}),
    })
      .then((r) => navigate(r.returnTo ?? '/settings/connections', { replace: true, state: { connected: r.sourceName } }))
      .catch(setError);
  }, [params, navigate]);
  return (
    <Panel title={tr('Connecting')}>
      {error
        ? <><ErrorMessage error={error} /><Link to="/settings/connections">{tr('Back to connections')}</Link></>
        : <p className="muted">{tr('Finishing the sign-in…')}</p>}
    </Panel>
  );
}

/** The notice shown once on returning from a source's sign-in page to the page that sent me. */
export function ConnectedNotice() {
  const { state } = useLocation() as { state: { connected?: string } | null };
  return state?.connected ? <p className="notice" role="status">{tr('Connected to {{name}}.', { name: state.connected })}</p> : null;
}

/**
 * Starting a review run: if it reads a source I have not connected to, I am asked to connect first, or
 * to run without it (14.14). send is given whether to run without them.
 */
export function useReviewStart() {
  const [ask, setAsk] = useState<{ sources: UnconnectedSource[]; retry: () => void } | null>(null);
  const start = (run: (fn: () => Promise<unknown>) => Promise<boolean>, send: (withoutUnconnected: boolean) => Promise<ReviewRun>, onStarted: (r: ReviewRun) => void) =>
    void run(async () => {
      try {
        onStarted(await send(false));
        setAsk(null);
      } catch (e) {
        if (!(e instanceof ApiError && e.code === 'sources_not_connected')) throw e;
        setAsk({ sources: e.sources ?? [], retry: () => { setAsk(null); void run(async () => onStarted(await send(true))); } });
      }
    });
  const notice = ask && (
    <div className="notice" role="alert">
      <p>{ask.sources.length === 1
        ? tr('It reads {{source}} with your own sign-in, and you have not connected to it.', { source: ask.sources[0]!.name })
        : tr('It reads {{sources}} with your own sign-in, and you have not connected to them.', { sources: ask.sources.map((s) => s.name).join(', ') })}</p>
      <div className="row">
        {ask.sources.map((s) => <ConnectButton key={s.id} sourceId={s.id} primary>{tr('Connect to {{name}}', { name: s.name })}</ConnectButton>)}
        <button type="button" onClick={ask.retry}>{ask.sources.length === 1 ? tr('Run without it') : tr('Run without them')}</button>
      </div>
    </div>
  );
  return { start, notice };
}

/** Testing a source I have not connected to offers to connect (14.6). */
export function ConnectToTest({ error, sourceId }: { error: unknown; sourceId: string }) {
  if (!(error instanceof ApiError && error.code === 'not_connected')) return null;
  return <div className="row"><ConnectButton sourceId={sourceId} primary>{tr('Connect my account')}</ConnectButton></div>;
}
