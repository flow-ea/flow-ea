import type { LiveClientMessage, LivePerson, LiveServerMessage, PresenceState } from '@flow-ea/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { currentToken } from '../api';
import { shareMode } from '../shareMode';
import { tr } from '../i18n';

export type LiveHandlers = {
  ready: (m: Extract<LiveServerMessage, { type: 'ready' }>) => void;
  ops: (m: Extract<LiveServerMessage, { type: 'ops' }>) => void;
  changed: (m: Extract<LiveServerMessage, { type: 'changed' }>) => void;
};

export interface LiveOther { person: LivePerson; state: PresenceState | null }

/** Codes from the server that mean reconnecting will not help (live.ts). */
const FINAL = new Set([4403, 4404]);
const PRESENCE_MS = 60;
const TOKEN_REFRESH_MS = 60_000;

/**
 * One socket for the open diagram (N4). It tells the diagram what others saved and carries cursors.
 * It signs in with the same token as requests, sends a fresh one as it refreshes, and reconnects
 * after a drop, after which the diagram catches up from the version the server reports.
 */
export function useLive(path: string, handlers: LiveHandlers) {
  const [others, setOthers] = useState<ReadonlyMap<string, LiveOther>>(new Map());
  const [connected, setConnected] = useState(false);
  /** Set when the server closed the socket for good, such as a revoked share link. */
  const [ended, setEnded] = useState<string | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const socketRef = useRef<WebSocket | null>(null);
  const pendingPresence = useRef<PresenceState | null>(null);
  const presenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPresence = useRef<PresenceState | null>(null);

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let refresh: ReturnType<typeof setInterval> | undefined;
    const share = !!shareMode.token;

    const connect = () => {
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api${path}/live`;
      const socket = new WebSocket(url);
      socketRef.current = socket;
      const sendRaw = (m: LiveClientMessage) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(m)); };

      socket.onopen = async () => {
        if (share) return;
        const token = await currentToken();
        if (token) sendRaw({ type: 'auth', token });
        let last = token;
        refresh = setInterval(() => {
          void currentToken().then((t) => { if (t && t !== last) { last = t; sendRaw({ type: 'auth', token: t }); } });
        }, TOKEN_REFRESH_MS);
      };

      socket.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as LiveServerMessage;
        switch (m.type) {
          case 'ready':
            attempt = 0;
            setConnected(true);
            setOthers(new Map(m.people.map((p) => [p.clientId, { person: p, state: p.state }])));
            handlersRef.current.ready(m);
            // Others learn where this person is straight away, rather than at their next move.
            if (lastPresence.current) sendRaw({ type: 'presence', state: lastPresence.current });
            break;
          case 'ops': handlersRef.current.ops(m); break;
          case 'changed': handlersRef.current.changed(m); break;
          case 'presence':
            setOthers((prev) => new Map(prev).set(m.person.clientId, { person: m.person, state: m.state }));
            break;
          case 'left':
            setOthers((prev) => { const next = new Map(prev); next.delete(m.clientId); return next; });
            break;
          case 'closed':
            setEnded(m.reason);
            break;
        }
      };

      socket.onclose = (e) => {
        clearInterval(refresh);
        setConnected(false);
        setOthers(new Map());
        if (stopped) return;
        if (FINAL.has(e.code)) {
          setEnded((r) => r ?? (e.reason || tr('This diagram is no longer available')));
          return;
        }
        // Back off, so a server that is down is not hammered, but come back quickly after a blip.
        const delay = Math.min(1000 * 2 ** attempt, 15_000);
        attempt++;
        retry = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(refresh);
      socketRef.current?.close(1000, 'Closed');
      socketRef.current = null;
    };
  }, [path]);

  /** Shares where this person is. Sent at a bounded rate, always ending with the latest. */
  const sendPresence = useCallback((state: PresenceState) => {
    if (shareMode.token) return;
    lastPresence.current = state;
    pendingPresence.current = state;
    if (presenceTimer.current) return;
    const flush = () => {
      presenceTimer.current = null;
      const s = pendingPresence.current;
      pendingPresence.current = null;
      const socket = socketRef.current;
      if (s && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'presence', state: s } satisfies LiveClientMessage));
    };
    flush();
    presenceTimer.current = setTimeout(() => { presenceTimer.current = null; if (pendingPresence.current) sendPresence(pendingPresence.current); }, PRESENCE_MS);
  }, []);

  return { others, connected, ended, sendPresence };
}
