import { FINDING_KINDS, FINDING_STATUSES, liveClientMessage, presenceState } from '@flow-ea/shared';
import { z, type ZodTypeAny } from 'zod';
import * as s from './schemas.js';

/**
 * Every event Flow emits (section 18) and every message of the live editing socket (N4). asyncapi.ts turns this into
 * the AsyncAPI document, and every API test checks the events it caused against it (conformance.ts).
 */

const { id, time } = s;
const o = z.object;

/** An import writes its events from what it planned, before the database sets these. */
const unlessBulk = time.optional().describe('Left out by an import');
export const ObjectState = s.FlowObject.extend({ createdAt: unlessBulk, updatedAt: unlessBulk });
export const RelationshipState = s.Relationship.extend({ createdAt: unlessBulk, updatedAt: unlessBulk });
export const DiagramState = s.Diagram;
export const DiagramTypeState = s.DiagramType.extend({ objectTypes: z.array(z.string()).optional().describe('Their names, when an import created it') });
const rootItem = o({ rootItem: o({ id, name: z.string(), inherited: z.boolean() }).describe('What it inherits from the root type was switched on or off') });
const connector = o({ connector: s.ConnectorSetting.nullable() }).describe('An import changed how it is drawn as a connector');
export const ObjectTypeChange = z.union([s.ObjectTypeRow, rootItem, connector]).describe('The type, or only the setting that changed');
const about = {
  kind: z.enum(FINDING_KINDS), summary: z.string(), runId: id.nullable(), objectId: id.nullable(),
  diagramId: id.nullable().optional(), taskId: id.nullable().optional().describe('The governance task that raised it'),
};
export const FindingRaised = o({ ...about, reviewId: id.nullable().optional().describe('The review that raised it'), proposal: s.Proposal });
export const FindingDecided = o({ ...about, status: z.enum(FINDING_STATUSES), reason: z.string().nullable() });
export const WorkspaceCopied = s.ContentCounts.extend({ sourceWorkspaceId: id });
export const WorkspaceGone = s.ContentCounts.extend({ name: z.string(), editing: z.boolean().optional() });

export interface EventType {
  type: string;
  summary: string;
  /** The item after the change. Null once it is gone. */
  state: ZodTypeAny | null;
  /** The item before it. Null where there was none, and left out when the event has no `previousState` at all. */
  previousState?: ZodTypeAny | null;
  /** Whether it belongs to a workspace. Metamodel events do not. */
  inWorkspace: boolean;
}

const item = (kind: string, name: string, states: { created: ZodTypeAny; updated: ZodTypeAny; gone: ZodTypeAny }, inWorkspace: boolean, deleted: string): EventType[] => [
  { type: `${kind}.created`, summary: `${name} was created.`, state: states.created, inWorkspace },
  { type: `${kind}.updated`, summary: `${name} was changed.`, state: states.updated, previousState: states.updated, inWorkspace },
  { type: `${kind}.deleted`, summary: deleted, state: null, previousState: states.gone, inWorkspace },
];
const archivable = (kind: string, name: string, state: ZodTypeAny): EventType[] => [
  ...item(kind, name, { created: state, updated: state, gone: state }, true, `An Administrator purged ${name.toLowerCase()} from the archive, so it is gone for good. Deleting one in the app archives it instead.`),
  { type: `${kind}.archived`, summary: `${name} was deleted, which archives it. An Administrator can restore it.`, state: null, previousState: state, inWorkspace: true },
  { type: `${kind}.restored`, summary: `An Administrator restored ${name.toLowerCase()} from the archive.`, state, previousState: null, inWorkspace: true },
];

export const EVENTS: EventType[] = [
  ...archivable('object', 'An object', ObjectState),
  ...archivable('relationship', 'A relationship', RelationshipState),
  ...item('diagram', 'A diagram', { created: DiagramState, updated: DiagramState, gone: DiagramState }, true, 'A diagram was deleted. Diagrams are not archived.'),
  ...item('object_type', 'An object type', { created: s.ObjectTypeCreated, updated: ObjectTypeChange, gone: s.ObjectTypeRow }, false, 'An object type was deleted from the metamodel.'),
  ...item('relationship_type', 'A relationship type', { created: s.RelationshipTypeCreated, updated: s.RelationshipTypeRow, gone: s.RelationshipTypeRow }, false, 'A relationship type was deleted from the metamodel.'),
  ...item('diagram_type', 'A diagram type', { created: DiagramTypeState, updated: s.DiagramTypeRow, gone: s.DiagramTypeRow }, false, 'A diagram type was deleted from the metamodel.'),
  { type: 'workspace.copied', summary: 'A workspace was filled with a copy of another\'s contents. Its items emit no events of their own.', state: WorkspaceCopied, previousState: null, inWorkspace: true },
  { type: 'workspace.emptied', summary: 'A workspace\'s contents were discarded, to fill it with a copy. Its items emit no events of their own.', state: null, previousState: WorkspaceGone, inWorkspace: true },
  { type: 'workspace.deleted', summary: 'A workspace and everything in it was deleted. Its items emit no events of their own, and `workspaceId` is null: the workspace is `item.id`.', state: null, previousState: WorkspaceGone, inWorkspace: false },
  { type: 'finding.created', summary: 'A review or governance task raised a finding.', state: FindingRaised, inWorkspace: true },
  { type: 'finding.accepted', summary: 'A person accepted a finding. The changes it makes to the model emit their own events, with the route `agent`.', state: FindingDecided, previousState: null, inWorkspace: true },
  { type: 'finding.rejected', summary: 'A person rejected a finding.', state: FindingDecided, previousState: null, inWorkspace: true },
  { type: 'finding.closed', summary: 'A finding was closed because what it describes changed or was resolved.', state: FindingDecided, previousState: null, inWorkspace: true },
];

/** One event as it is published, with everything but its item the same for all. */
export const payloadOf = (e: EventType) => o({
  id: id.describe('The event\'s own id. Keep it to recognise an event delivered twice'),
  type: z.literal(e.type),
  time: time.describe('When the change was made'),
  actor: o({ type: z.enum(['user', 'agent']).describe('`agent` is Flow\'s own agent worker'), id }),
  organisationId: id,
  workspaceId: e.inWorkspace ? id : z.null(),
  live: z.boolean().describe('Whether the workspace is the organisation\'s Live one'),
  metamodelVersion: z.number().int().describe('The metamodel\'s `revision` when the change was made'),
  route: z.enum(s.ROUTES).describe('How the change was made. The API\'s client reports `ui` and `canvas` itself, so this informs rather than proves'),
  correlationId: id.describe('The same for every event of one action, such as an import or a promotion'),
  item: o({
    id: id.describe('The item\'s id'),
    state: e.state ?? z.null(),
    ...(e.previousState === undefined ? {} : { previousState: e.previousState ?? z.null() }),
  }),
});
/** Any event, as GET /api/orgs/:org/events lists them. */
export const ListedEvent = payloadOf(EVENTS[0]!).extend({
  type: z.enum(EVENTS.map((e) => e.type) as [string, ...string[]]),
  workspaceId: id.nullable(),
  item: o({ id, state: z.record(z.unknown()).nullable(), previousState: z.record(z.unknown()).nullable().optional() }),
  publishedAt: time.nullable().describe('When it was published to the broker, or null if it is still waiting'),
});
export const PAYLOADS = new Map(EVENTS.map((e) => [e.type, payloadOf(e)]));

// ---- The live editing socket

const person = { clientId: id, userId: id, name: z.string(), colour: z.string() };
export const PresenceState = presenceState;
export const LIVE_CLIENT = liveClientMessage;
export const LIVE_SERVER = {
  ready: { summary: 'You are signed in and watching the diagram. `people` are the others who are.', payload: o({ type: z.literal('ready'), clientId: id, version: z.number().int(), people: z.array(o({ ...person, state: PresenceState.nullable() })) }) },
  ops: {
    summary: 'Someone changed what the diagram shows. `version` goes up by one each time, so a gap means you missed one: get the diagram again.',
    payload: o({
      type: z.literal('ops'), version: z.number().int(), batchId: id.nullable().describe('The id its sender gave the batch, to recognise your own'), userId: id, ops: z.array(s.DiagramOp),
      addedRelationships: z.array(s.Relationship), addedConnectors: z.array(s.ConnectorLine), connectorObjects: z.array(s.FlowObject),
    }),
  },
  changed: { summary: 'Something the diagram may show changed elsewhere, such as an object being renamed. Get the diagram again.', payload: o({ type: z.literal('changed'), kind: z.string(), id: z.string().describe('Empty on a share link, which learns only that something changed'), action: z.string() }) },
  presence: { summary: 'Where someone\'s cursor is, what they have selected and what they are dragging.', payload: o({ type: z.literal('presence'), person: o(person), state: PresenceState }) },
  left: { summary: 'Someone closed the diagram.', payload: o({ type: z.literal('left'), clientId: id }) },
  closed: { summary: 'The server is about to close the socket, and why.', payload: o({ type: z.literal('closed'), reason: z.string() }) },
} as const;
