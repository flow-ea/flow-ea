import { DIAGRAM_SORTS, excludedObjectTypes, memberRoles, objectLink, relationshipLabel, RUN_STEP_KINDS, agentProposal, governanceProposal } from '@flow-ea/shared';
import { z } from 'zod';

/**
 * What routes accept in their query and body, where packages/shared does not already define it. Routes check requests
 * against these, and the OpenAPI document is generated from them (13.9), so a route must never declare its own inline:
 * a test in interface.test.ts fails if one does.
 */

export const uuid = z.string().uuid();
const attrs = z.record(z.unknown()).default({});
const links = z.array(objectLink).max(100);
const named = (max: number) => z.string().trim().min(1, 'Enter a name').max(max);
const queryPaging = { limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) };
/** A flag in an address, where everything is text. */
const everyone = z.enum(['true', 'false']).optional().transform((v) => v === 'true');

export const pagingQuery = z.object(queryPaging);

// ---- Organisations, members and workspaces

export const organisationInput = z.object({ name: named(200) }).strict();
export const resetInput = z.object({ confirmName: z.string().max(500) }).strict();
export const memberCreate = z.object({
  email: z.string().trim().toLowerCase().email('Enter an email address').max(254),
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  roles: memberRoles,
}).strict();
export const memberUpdate = z.object({ roles: memberRoles }).strict();
export const workspaceCreate = z.object({ name: named(200) }).strict();
export const readOnlyInput = z.object({ readOnly: z.boolean() }).strict();
/** Turns something on or off: sharing, or the LeanIX connector. */
export const enabledInput = z.object({ enabled: z.boolean() }).strict();

// ---- Metamodel

export const mergeCandidatesQuery = z.object({ name: z.string().trim().min(1).max(200) });
export const metamodelExportQuery = z.object({ format: z.enum(['json', 'yaml']).default('json') });
export const metamodelFileInput = z.object({ format: z.enum(['json', 'yaml']), content: z.string().min(1) }).strict();

// ---- Model

export const objectListQuery = z.object({
  objectTypeId: uuid.optional(), q: z.string().max(200).optional(),
  includeAttributes: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), ...queryPaging,
});
export const objectCreate = z.object({
  objectTypeId: uuid, name: named(500), statusId: uuid.nullish(), attributes: attrs,
  parentId: uuid.nullish(), containmentRelationshipTypeId: uuid.nullish(), domainId: uuid.nullish(), links: links.optional(),
  relateTo: z.object({ objectId: uuid, relationshipTypeId: uuid }).strict().optional(),
}).strict();
export const objectUpdate = z.object({
  version: z.number().int(), name: named(500).optional(), statusId: uuid.nullish(), attributes: z.record(z.unknown()).optional(),
  parentId: uuid.nullable().optional(), domainId: uuid.nullable().optional(), links: links.optional(), containmentRelationshipTypeId: uuid.nullish(),
}).strict();
export const duplicatesQuery = z.object({ objectTypeId: uuid, name: z.string().max(500), excludeId: uuid.optional() });
export const objectsCsvQuery = z.object({ objectTypeId: uuid });
export const domainImpactQuery = z.object({ domainId: uuid.optional() });
export const drillInput = z.object({
  fromDiagramId: uuid.optional(), diagramTypeId: uuid.optional(), ask: z.boolean().optional(), excludeObjectTypeIds: excludedObjectTypes.optional(),
}).strict();
export const subjectPreviewQuery = z.object({ diagramTypeId: uuid });
export const takeOutInput = z.object({ parentId: uuid }).strict();
/** A connector object made by drawing a line (3.24), with its provider and consumer. */
export const connectorCreate = z.object({
  objectTypeId: uuid, name: named(500), statusId: uuid.nullish(), attributes: attrs, domainId: uuid.nullish(),
  providerId: uuid, consumerId: uuid,
}).strict();
/** The two objects a relationship or connector would join. */
export const endsQuery = z.object({ sourceId: uuid, targetId: uuid });
export const relationshipListQuery = z.object({ objectId: uuid.optional(), relationshipTypeId: uuid.optional(), ...queryPaging });
export const relationshipCreate = z.object({ relationshipTypeId: uuid, sourceId: uuid, targetId: uuid, attributes: attrs }).strict();
export const relationshipUpdate = z.object({ version: z.number().int(), attributes: z.record(z.unknown()).optional(), label: relationshipLabel.optional() }).strict();
export const relationshipsCsvQuery = z.object({ relationshipTypeId: uuid.optional() });
export const domainInput = z.object({ name: named(200) }).strict();
export const searchQuery = z.object({ q: z.string().trim().min(1).max(200) });
export const overviewQuery = z.object({ domainId: uuid.optional() });
export const viewsQuery = z.object({ kind: z.enum(['objects', 'relationships']) });
export const importUploadQuery = z.object({ format: z.enum(['csv', 'json', 'yaml']), filename: z.string().max(300).default('import') });

// ---- Diagrams

export const diagramListQuery = z.object({
  q: z.string().max(200).optional(), diagramTypeId: uuid.optional(), domainId: uuid.optional(), subjectObjectId: uuid.optional(), sort: z.enum(DIAGRAM_SORTS).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'), ...queryPaging,
});
export const subjectUpdateQuery = z.object({ scope: z.enum(['none', 'children', 'neighbours', 'everything']).default('none') });
/** An object on the diagram. */
export const onDiagramQuery = z.object({ objectId: uuid });
export const explodeInput = z.object({ objectId: uuid, ask: z.boolean().optional(), excludeObjectTypeIds: excludedObjectTypes.optional() }).strict();
export const matrixQuery = z.object({
  rowOffset: z.coerce.number().int().min(0).default(0), columnOffset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(40), rowQ: z.string().max(200).optional(), columnQ: z.string().max(200).optional(),
});
/** A catalogue diagram's rows on a share link (3.15). Unlike other queries' paging, it has always accepted numbers as text. */
export const sharedCatalogueQuery = z.object({
  objectTypeId: uuid, sort: z.string().max(110).default('name'), dir: z.enum(['asc', 'desc']).default('asc'), ...queryPaging,
}).strict();

// ---- Events

export const eventListQuery = z.object({ type: z.string().max(100).optional(), ...queryPaging });

// ---- Reviews against sources

export const estimateQuery = z.object({ reviewId: uuid, objectTypeId: uuid });
export const runListQuery = z.object({ ...queryPaging, everyone });
export const everyoneQuery = z.object({ everyone });
export const findingListQuery = z.object({
  objectId: uuid.optional(), status: z.enum(['open', 'accepted', 'rejected', 'outdated', 'resolved']).optional(), sourceId: uuid.optional(),
  reviewId: uuid.optional(), kind: z.string().max(40).optional(), everyone, ...queryPaging,
});

// ---- The agent worker (14.23)

export const agentTokenInput = z.object({ fresh: z.boolean().default(false) }).strict();
export const agentReviewFinding = z.object({ objectId: uuid, proposal: agentProposal }).strict();
export const agentGovernanceFinding = z.object({ objectId: uuid.optional(), diagramId: uuid.optional(), proposal: governanceProposal }).strict();
export const agentSteps = z.object({
  steps: z.array(z.object({
    kind: z.enum(RUN_STEP_KINDS), objectId: uuid.nullish(), diagramId: uuid.nullish(), sourceName: z.string().max(200).nullish(), detail: z.record(z.unknown()).optional(),
  }).strict()).max(200),
  usage: z.object({ input: z.number().int().min(0), output: z.number().int().min(0) }).strict().optional(),
  sources: z.array(z.object({ id: uuid, ok: z.boolean(), message: z.string().max(1000).optional() }).strict()).max(50).optional(),
}).strict();
export const agentItemDone = z.object({ located: z.boolean(), consultedSourceIds: z.array(uuid).max(50), completed: z.boolean().default(false) }).strict();
export const agentFinish = z.object({
  status: z.enum(['done', 'failed']), error: z.string().max(2000).nullish(), unreachableSources: z.array(z.string().max(200)).max(50).optional(),
}).strict();
