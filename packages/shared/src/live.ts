import { z } from 'zod';
import type { DiagramOpInput } from './diagrams.js';
import type { ConnectorLine } from './connectorTypes.js';

/**
 * Live collaboration (N4). Edits still go to the server over HTTP. A socket per open diagram only
 * tells the browser what others did, and carries cursors, which are relayed and never stored.
 */

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

/** Where someone is and what they hold, in diagram coordinates. */
export const presenceState = z.object({
  cursor: point.nullable(),
  selection: z.array(z.string().uuid()).max(500),
  /** Cards being dragged, before the move is saved, so others see them move. */
  dragging: z.array(z.object({ objectId: z.string().uuid(), x: z.number().finite(), y: z.number().finite() }).strict()).max(500),
}).strict();
export type PresenceState = z.infer<typeof presenceState>;

export const liveClientMessage = z.discriminatedUnion('type', [
  /** The first message, and again whenever the token is refreshed. A share link's socket needs none. */
  z.object({ type: z.literal('auth'), token: z.string().min(1).max(20000) }).strict(),
  z.object({ type: z.literal('presence'), state: presenceState }).strict(),
]);
export type LiveClientMessage = z.infer<typeof liveClientMessage>;

export interface LivePerson { clientId: string; userId: string; name: string; colour: string }

/** Rows as the API returns them. Kept loose here, because the web app has its own types for them. */
type Row = Record<string, unknown>;

export type LiveServerMessage =
  | { type: 'ready'; clientId: string; version: number; people: (LivePerson & { state: PresenceState | null })[] }
  /** A batch of ops someone saved, in version order. `batchId` lets the sender recognise its own. */
  | {
    type: 'ops'; version: number; batchId: string | null; userId: string; ops: DiagramOpInput[];
    addedRelationships: Row[]; addedConnectors: ConnectorLine[]; connectorObjects: Row[];
  }
  /** Something the diagram shows changed elsewhere, such as an object renamed, so the diagram reloads. */
  | { type: 'changed'; kind: string; id: string; action: string }
  | { type: 'presence'; person: LivePerson; state: PresenceState }
  | { type: 'left'; clientId: string }
  /** The server is closing the socket, such as when a share link is revoked or access is lost. */
  | { type: 'closed'; reason: string };

/** Colours for other people's cursors, readable on both themes. */
export const PRESENCE_COLOURS = ['#d9480f', '#2b8a3e', '#1971c2', '#ae3ec9', '#e67700', '#0c8599', '#c2255c', '#5f3dc4'] as const;

/** A stable colour for one person, so they keep it across reloads. */
export function presenceColour(userId: string): string {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return PRESENCE_COLOURS[Math.abs(h) % PRESENCE_COLOURS.length]!;
}

/** The sharer's view when a link is made, which is where viewers open (11.1). */
export const shareView = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  zoom: z.number().finite().min(0.01).max(10),
  selection: z.array(z.string().uuid()).max(500).default([]),
}).strict();
export type ShareView = z.infer<typeof shareView>;

export const shareLinkCreate = z.object({
  /** Viewers cannot reach other diagrams (11.2). On unless the sharer turns it off. */
  limitToDiagram: z.boolean().default(true),
  view: shareView.nullable().default(null),
  /** A matrix's cells show people's names to viewers (11.7). Off unless the sharer turns it on, and fixed once made. */
  showPeople: z.boolean().default(false),
}).strict();

export interface ShareLink { id: string; diagramId: string; limitToDiagram: boolean; view: ShareView | null; showPeople: boolean; createdBy: string | null; createdByName: string | null; createdAt: string }

/** What a share link's page needs first: where it opens, and whether it may go anywhere else. */
export interface ShareLanding { diagramId: string; limitToDiagram: boolean; view: ShareView | null; workspaceName: string }
