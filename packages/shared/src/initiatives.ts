import { z } from 'zod';
import { lineageOf, type TypeNode } from './hierarchy.js';

/**
 * Live, its editing workspace and initiatives (8.8, 8.9, 1.22, 9.1 to 9.5, 9.11 to 9.13). Live
 * changes only when an initiative in the editing workspace is promoted.
 */

/** Whether objects of this type are initiatives: it, or a type it specialises, carries change (1.22). */
export function carriesChange(types: readonly (TypeNode & { carriesChange?: boolean })[], typeId: string): boolean {
  const byId = new Map(types.map((t) => [t.id, t]));
  return lineageOf(types, typeId).some((id) => byId.get(id)?.carriesChange);
}

/** Where Live is edited: an existing workspace, or a new one by name (8.8, 8.11). */
const editingChoice = z.union([
  z.object({ workspaceId: z.string().uuid() }).strict(),
  z.object({ name: z.string().trim().min(1, 'Enter a name').max(200) }).strict(),
]);
/**
 * When both Live and the chosen editing workspace hold content, which of the two is emptied, and
 * that workspace's name typed to confirm (8.8, 8.11). Live's is discarded, or the editing
 * workspace's is discarded and replaced by a copy of Live.
 */
const discardChoice = {
  discard: z.enum(['live', 'editing']).optional(),
  confirmName: z.string().max(500).optional(),
};
/** Marks a Live workspace, with an existing or new workspace to edit it in (8.8). */
export const liveMarkInput = z.object({ liveWorkspaceId: z.string().uuid(), editing: editingChoice, ...discardChoice }).strict();
/** Chooses a new editing workspace for Live, once its last one was deleted (8.11). */
export const editingMarkInput = z.object({ editing: editingChoice, ...discardChoice }).strict();
export type EditingMarkInput = z.infer<typeof editingMarkInput>;
/** A workspace holding anything is deleted only once its name is typed (8.10). */
export const workspaceDeleteInput = z.object({ confirmName: z.string().max(500).optional() }).strict();
export type LiveMarkInput = z.infer<typeof liveMarkInput>;

export const workspaceCopyInput = z.object({ name: z.string().trim().min(1, 'Enter a name').max(200) }).strict();
/** A workspace's new name, unique in the organisation ignoring case (8.12). */
export const workspaceRenameInput = workspaceCopyInput;

export interface LiveSettings { liveWorkspaceId: string | null; editingWorkspaceId: string | null }

/** One way an item in the editing workspace differs from Live, as text to show. Null is no value. */
export interface ChangedField { label: string; live: string | null; editing: string | null }

export type ChangeKind = 'new' | 'changed' | 'archived';

/** An item that is new in the editing workspace, or differs from its copy in Live (9.3, 9.13). */
export interface ChangeItem {
  kind: 'object' | 'relationship' | 'diagram';
  /** In the editing workspace. */
  id: string;
  /** Its copy in Live, if it has one. */
  liveId: string | null;
  label: string;
  typeName: string;
  change: ChangeKind;
  /** What differs. Empty for something new or archived. */
  fields: ChangedField[];
  changedBy: string | null;
  changedAt: string | null;
  /** A diagram of the initiative that shows it, to select it on (9.3). */
  diagramId: string | null;
}

export interface ChangeList {
  items: ChangeItem[];
  /** More differ than are listed. */
  truncated: boolean;
}

export interface Initiative {
  id: string; name: string; objectTypeId: string; statusId: string | null;
  diagrams: { id: string; name: string }[];
  lastPromotedAt: string | null;
}

export interface Promotion {
  id: string;
  promotedAt: string;
  promotedBy: string | null;
  correlationId: string;
  items: ChangeItem[];
}

/** Objects and relationships to add to an initiative's scope directly (9.14). */
export const initiativeItemsInput = z.object({
  objectIds: z.array(z.string().uuid()).max(1000).optional(),
  relationshipIds: z.array(z.string().uuid()).max(1000).optional(),
  /** Also add each object's direct children, as they are now. */
  withChildren: z.boolean().optional(),
}).strict().refine((i) => (i.objectIds?.length ?? 0) + (i.relationshipIds?.length ?? 0) > 0, { message: 'Choose something to add' });
export type InitiativeItemsInput = z.infer<typeof initiativeItemsInput>;

/** An item in an initiative's scope, changed or not, and how it came to be there (9.15). */
export interface ScopeItem {
  kind: 'object' | 'relationship' | 'diagram';
  id: string;
  label: string;
  typeName: string;
  /** The initiative itself. */
  initiative: boolean;
  /** The initiative's diagrams that draw it. */
  drawnOn: { id: string; name: string }[];
  /** Added directly, which is what can be removed. */
  added: { itemId: string; by: string | null; at: string } | null;
  /** A relationship between two objects in scope. */
  between: boolean;
}
