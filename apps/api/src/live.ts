import { randomUUID } from 'node:crypto';
import { ACCESS, hasAccess, liveClientMessage, presenceColour, type LivePerson, type LiveServerMessage, type PresenceState, type Role } from '@flow-ea/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import type { ConnectorLine } from '@flow-ea/shared';
import { onCommitted, withTx, type Db } from './db.js';
import { resolveShare, assertReachable, opsForShare, type ResolvedShare } from './repo/sharing.js';

/**
 * Live collaboration (N4) and live share links (11.1). A browser opens one socket per diagram it
 * shows. Edits still go over HTTP, so validation lives in one place, and the socket only carries
 * what others did, after it commits, and people's cursors, which are relayed and never stored.
 *
 * This process is the only API node in the Docker release, so changes reach the hub in memory.
 * Several nodes would need the notices passed between them, such as by Postgres notifications.
 */

/** What a committed transaction tells the hub. Sent only after the commit (db.ts). */
export type LiveNotice =
  | { type: 'change'; orgId: string; workspaceId: string | null; kind: string; id: string; action: string }
  /** Many changes at once, such as an import, which open diagrams take as one. */
  | { type: 'bulk'; orgId: string; workspaceId: string }
  | {
    type: 'ops'; orgId: string; workspaceId: string; diagramId: string; version: number; batchId: string | null; userId: string;
    ops: unknown[]; addedRelationships: unknown[]; addedConnectors: ConnectorLine[]; connectorObjects: unknown[];
  };

export interface LiveIdentity {
  userId: string; name: string; expiresAt?: number | undefined;
  /** Whether how they signed in is allowed in an organisation with these company domains (15.16). */
  mayUse?: (domains: readonly string[], roles: readonly Role[]) => boolean;
}

interface Viewer {
  socket: WebSocket;
  clientId: string;
  orgId: string;
  workspaceId: string;
  diagramId: string;
  /** Null for a share-link viewer, who has no account, sends no cursor and sees no one's. */
  person: LivePerson | null;
  share: ResolvedShare | null;
  state: PresenceState | null;
  lastPresenceAt: number;
  expiry: NodeJS.Timeout | null;
  alive: boolean;
}

const AUTH_TIMEOUT_MS = 10_000;
const PING_MS = 30_000;
/** Cursors are relayed at most this often per person. The browser sends them less often anyway. */
const PRESENCE_MIN_MS = 30;
/** A socket this far behind is dropped, and the browser reconnects and reloads. */
const MAX_BUFFERED = 4 * 1024 * 1024;
/** Tokens expire. A socket stays open a little past expiry for the browser's refreshed token to arrive. */
const EXPIRY_GRACE_MS = 30_000;

/** Codes the browser reads: 4401 sign in again, 4403 access lost, 4404 not found or link revoked. */
export const CLOSE = { unauthenticated: 4401, forbidden: 4403, gone: 4404, slow: 4408 } as const;

export function registerLive(app: FastifyInstance, deps: { pool: Db; identify: (token: string) => Promise<LiveIdentity> }) {
  const { pool } = deps;
  const rooms = new Map<string, Set<Viewer>>();
  const viewers = new Set<Viewer>();

  const send = (v: Viewer, m: LiveServerMessage) => {
    if (v.socket.readyState !== v.socket.OPEN) return;
    if (v.socket.bufferedAmount > MAX_BUFFERED) {
      v.socket.close(CLOSE.slow, 'Too far behind');
      return;
    }
    v.socket.send(JSON.stringify(m));
  };

  const close = (v: Viewer, code: number, reason: string) => {
    send(v, { type: 'closed', reason });
    v.socket.close(code, reason);
  };

  const join = (v: Viewer) => {
    viewers.add(v);
    let room = rooms.get(v.diagramId);
    if (!room) rooms.set(v.diagramId, (room = new Set()));
    room.add(v);
  };

  const leave = (v: Viewer) => {
    if (v.expiry) clearTimeout(v.expiry);
    if (!viewers.delete(v)) return;
    const room = rooms.get(v.diagramId);
    room?.delete(v);
    if (room?.size === 0) rooms.delete(v.diagramId);
    if (v.person) for (const other of room ?? []) if (other.person) send(other, { type: 'left', clientId: v.clientId });
  };

  /** The people already in a room, for someone joining it. Share-link viewers are not shown. */
  const peopleIn = (v: Viewer) => [...(rooms.get(v.diagramId) ?? [])]
    .filter((o) => o !== v && o.person)
    .map((o) => ({ ...o.person!, state: o.state }));

  const currentVersion = async (orgId: string, workspaceId: string, diagramId: string) => withTx(pool, { orgId }, async (tx) => {
    const { rows: [d] } = await tx.query('SELECT version FROM app.diagrams WHERE id = $1 AND workspace_id = $2', [diagramId, workspaceId]);
    return d ? (d.version as number) : null;
  });

  // ---- Committed changes, fanned out to whoever has the diagram open

  const stopListening = onCommitted((notices) => {
    for (const n of notices) {
      if (n.type === 'ops') {
        for (const v of rooms.get(n.diagramId) ?? []) {
          if (v.orgId !== n.orgId) continue;
          send(v, {
            type: 'ops', version: n.version, batchId: n.batchId, userId: n.userId, ops: (v.share ? opsForShare(n.ops) : n.ops) as never,
            addedRelationships: n.addedRelationships as never, addedConnectors: n.addedConnectors, connectorObjects: n.connectorObjects as never,
          });
        }
        continue;
      }
      if (n.type === 'bulk') {
        for (const v of viewers) {
          if (v.orgId === n.orgId && v.workspaceId === n.workspaceId) send(v, { type: 'changed', kind: 'workspace', id: n.workspaceId, action: 'updated' });
        }
        continue;
      }
      if (n.kind === 'share_link' && n.action === 'deleted') {
        for (const v of viewers) if (v.share?.id === n.id) close(v, CLOSE.gone, 'This share link has been revoked');
        continue;
      }
      if (n.kind === 'member') {
        // A removed member loses what they have open at once (15.17). Other changes to members show on no diagram.
        if (n.action === 'deleted') for (const v of viewers) if (v.orgId === n.orgId && v.person?.userId === n.id) close(v, CLOSE.forbidden, 'You are no longer a member of this organisation');
        continue;
      }
      if (n.kind === 'organisation') {
        // Sharing may have been turned off (11.5), or the organisation reset.
        void closeLostShares(n.orgId);
        if (n.action === 'reset') for (const v of viewers) if (v.orgId === n.orgId) close(v, CLOSE.gone, 'The organisation has been reset');
        continue;
      }
      // Anything else the diagram may show: its own details, objects, relationships or the metamodel.
      for (const v of viewers) {
        if (v.orgId !== n.orgId || (n.workspaceId !== null && n.workspaceId !== v.workspaceId)) continue;
        if (n.kind === 'diagram' && n.id === v.diagramId && n.action === 'deleted') {
          close(v, CLOSE.gone, 'This diagram has been deleted');
          continue;
        }
        // A share-link viewer learns only that something changed, not what, since it sees nothing beyond the diagram.
        send(v, v.share && n.id !== v.diagramId ? { type: 'changed', kind: 'model', id: '', action: 'updated' } : { type: 'changed', kind: n.kind, id: n.id, action: n.action });
      }
    }
  });

  const closeLostShares = async (orgId: string) => {
    const enabled = await withTx(pool, { orgId }, async (tx) => (await tx.query('SELECT share_links_enabled FROM app.organisations WHERE id = $1', [orgId])).rows[0]?.share_links_enabled);
    if (enabled) return;
    for (const v of viewers) if (v.share && v.orgId === orgId) close(v, CLOSE.gone, 'Sharing has been turned off');
  };

  // Sockets that stop answering pings are dropped, so a closed laptop does not leave a cursor behind.
  const pinger = setInterval(() => {
    for (const v of viewers) {
      if (!v.alive) { v.socket.terminate(); leave(v); continue; }
      v.alive = false;
      v.socket.ping();
    }
  }, PING_MS);
  pinger.unref();

  app.addHook('onClose', async () => {
    clearInterval(pinger);
    stopListening();
    for (const v of viewers) v.socket.close(1001, 'Server stopping');
  });

  const wire = (v: Viewer) => {
    v.socket.on('pong', () => { v.alive = true; });
    v.socket.on('close', () => leave(v));
    v.socket.on('error', () => leave(v));
  };

  /** Relays a cursor to the others in the room, at a bounded rate. */
  const relayPresence = (v: Viewer, state: PresenceState) => {
    if (!v.person) return;
    const now = Date.now();
    if (now - v.lastPresenceAt < PRESENCE_MIN_MS) return;
    v.lastPresenceAt = now;
    v.state = state;
    for (const other of rooms.get(v.diagramId) ?? []) {
      if (other !== v && other.person) send(other, { type: 'presence', person: v.person, state });
    }
  };

  const parse = (raw: unknown) => {
    try {
      const r = liveClientMessage.safeParse(JSON.parse(String(raw)));
      return r.success ? r.data : null;
    } catch {
      return null;
    }
  };

  // ---- A member's socket: authenticated by its first message, and kept to the reader's role

  app.get('/api/orgs/:org/workspaces/:ws/diagrams/:id/live', { websocket: true }, (socket: WebSocket, req: FastifyRequest) => {
    const { org: orgId, ws: workspaceId, id: diagramId } = req.params as { org: string; ws: string; id: string };
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (![orgId, workspaceId, diagramId].every((x) => uuid.test(x))) {
      socket.close(CLOSE.gone, 'Not found');
      return;
    }
    let v: Viewer | null = null;
    let busy = Promise.resolve();
    const timeout = setTimeout(() => socket.close(CLOSE.unauthenticated, 'Sign in to continue'), AUTH_TIMEOUT_MS);

    /** Checks the token and the person's role, now and on every refresh, so lost access closes the socket. */
    const authenticate = async (token: string) => {
      let who: LiveIdentity;
      try {
        who = await deps.identify(token);
      } catch {
        socket.close(CLOSE.unauthenticated, 'Sign in to continue');
        return;
      }
      if (v && v.person?.userId !== who.userId) {
        socket.close(CLOSE.forbidden, 'A different person signed in');
        return;
      }
      const member = await withTx(pool, { orgId, userId: who.userId }, async (tx) =>
        (await tx.query(
          `SELECT m.roles, o.sso_domains FROM app.org_members m JOIN app.organisations o ON o.id = m.org_id WHERE m.org_id = $1 AND m.user_id = $2`,
          [orgId, who.userId],
        )).rows[0] as { roles: Role[]; sso_domains: string[] } | undefined);
      const roles = member && (!who.mayUse || who.mayUse(member.sso_domains, member.roles)) ? member.roles : undefined;
      if (!roles || !hasAccess(roles, ACCESS.modelRead)) {
        if (v) close(v, CLOSE.forbidden, 'You no longer have access to this diagram');
        else socket.close(CLOSE.forbidden, 'You do not have access to this diagram');
        return;
      }
      if (!v) {
        clearTimeout(timeout);
        const version = await currentVersion(orgId, workspaceId, diagramId);
        if (version === null) {
          socket.close(CLOSE.gone, 'Not found');
          return;
        }
        const clientId = randomUUID();
        v = {
          socket, clientId, orgId, workspaceId, diagramId, share: null, state: null, lastPresenceAt: 0, expiry: null, alive: true,
          person: { clientId, userId: who.userId, name: who.name, colour: presenceColour(who.userId) },
        };
        wire(v);
        join(v);
        send(v, { type: 'ready', clientId, version, people: peopleIn(v) });
      }
      if (v.expiry) clearTimeout(v.expiry);
      v.expiry = who.expiresAt ? setTimeout(() => close(v!, CLOSE.unauthenticated, 'Sign in to continue'), Math.max(0, who.expiresAt * 1000 - Date.now()) + EXPIRY_GRACE_MS) : null;
    };

    socket.on('message', (raw) => {
      const m = parse(raw);
      if (!m) return;
      if (m.type === 'auth') {
        // One at a time, so a refresh cannot race the first sign-in.
        busy = busy.then(() => authenticate(m.token)).catch((e) => {
          app.log.error(e, 'live socket sign-in failed');
          socket.close(1011, 'Something went wrong');
        });
      } else if (m.type === 'presence' && v) {
        relayPresence(v, m.state);
      }
    });
    socket.on('close', () => clearTimeout(timeout));
  });

  // ---- A share-link viewer's socket (11.1): the link is the credential, and it sees changes only

  app.get('/api/share/:token/w/diagrams/:id/live', { websocket: true }, (socket: WebSocket, req: FastifyRequest) => {
    const { token, id: diagramId } = req.params as { token: string; id: string };
    void (async () => {
      const link = await resolveShare(pool, token);
      if (!link) {
        socket.close(CLOSE.gone, 'This share link does not work');
        return;
      }
      const version = await withTx(pool, { orgId: link.orgId }, async (tx) => {
        try {
          await assertReachable(tx, link, diagramId);
        } catch {
          return null;
        }
        return (await tx.query('SELECT version FROM app.diagrams WHERE id = $1', [diagramId])).rows[0]?.version as number | undefined ?? null;
      });
      if (version === null || socket.readyState !== socket.OPEN) {
        socket.close(CLOSE.gone, 'Not found');
        return;
      }
      const v: Viewer = {
        socket, clientId: randomUUID(), orgId: link.orgId, workspaceId: link.workspaceId, diagramId, person: null, share: link,
        state: null, lastPresenceAt: 0, expiry: null, alive: true,
      };
      wire(v);
      join(v);
      send(v, { type: 'ready', clientId: v.clientId, version, people: [] });
    })().catch((e) => {
      app.log.error(e, 'share link socket failed');
      socket.close(1011, 'Something went wrong');
    });
  });
}
