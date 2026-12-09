import type { Role, ShareView } from '@flow-ea/shared';
import { createContext, useContext } from 'react';

export interface Org {
  id: string; name: string;
  /** Every role this person holds, which together decide what they may do (10.8). */
  roles: Role[];
  /** This person signed in with a password, but their email is in one of the organisation's company domains (15.16). */
  companySignInRequired?: boolean;
  /** An Administrator has made the model read-only, because another system is its authority (15.19). */
  modelReadOnly?: boolean;
}
export interface Workspace {
  id: string; name: string;
  /** The organisation's Live workspace, which changes only by promotion (8.8, 8.9). */
  live?: boolean;
  /** Where Live's changes are made, and where initiatives live (8.8, 9.1). */
  editing?: boolean;
  /** Holds no objects, diagrams or domains, archived or not, so it can become Live's editing workspace (8.8). */
  empty?: boolean;
}
export interface Session {
  org: Org;
  /** The company's identity provider, if one is connected (15.15). */
  companySignIn?: { name: string } | null;
  /** The person signed in, whose own findings they act on (14.16). Empty on a share link. */
  userId: string;
  workspace: Workspace | null;
  workspaces: Workspace[];
  /** API path prefixes for the current organisation and workspace. */
  O: string;
  M: string;
  W: string;
  /**
   * Whether this person can change the model here: their role allows it, this is not Live (8.9), and
   * the model is not read-only (15.19).
   */
  canWrite: boolean;
  /** Whether this person can create and change diagrams here, which a read-only model still allows (15.19). */
  canDraw: boolean;
  /** The workspace where Live's changes are made, if the organisation has a Live workspace (8.8). */
  editingWorkspace: Workspace | null;
  switchWorkspace: (id: string) => void;
  /** Set on a share link (11.1): read-only, the diagram alone, opening at the sharer's view. */
  shared?: { token: string; diagramId: string; limitToDiagram: boolean; view: ShareView | null; embed: boolean } | undefined;
}

const SessionContext = createContext<Session | null>(null);
export const SessionProvider = SessionContext.Provider;
export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('No session');
  return s;
}

export interface ModelObject {
  id: string; objectTypeId: string; statusId: string | null; name: string;
  attributes: Record<string, unknown>; version: number; updatedAt: string;
  parentId: string | null; domainId: string | null; links: { label: string; url: string }[];
  childCount?: number;
  /** Present when this save also created a relationship, because of containment (2.5). */
  createdRelationship?: ModelRelationship;
}
export interface Domain { id: string; name: string; objects: number; diagrams: number }
export interface ModelRelationship {
  id: string; relationshipTypeId: string; sourceId: string; targetId: string;
  /** Its own label on diagrams, or null to show its type's name (3.37). */
  label?: string | null;
  attributes: Record<string, unknown>; version: number;
}
export interface Member {
  id: string; email: string; name: string; roles: Role[]; signedIn: boolean; lastSignIn?: 'password' | 'sso' | null;
  /** They sign in only through the company, so they have no password to give (15.16). */
  companyOnly?: boolean;
}
