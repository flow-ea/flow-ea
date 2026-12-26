import {
  ACCESS, aiModelsInput, aiSettingsInput, announcementInput, attributeInput, attributeUpdate, authorityInput, bulkObjectUpdate, bulkRelationshipUpdate, calculationBreakdownQuery, catalogueTypeFilter, connectFinish, connectStart,
  diagramCreate, diagramOpBatch, diagramQuery, diagramSettings, diagramTypeInput, diagramUpdate, editingMarkInput, findingAccept, findingCountsQuery, findingQuery, findingReject,
  governanceFindingQuery, governanceRunCreate, governanceTaskInput, importRun, initiativeItemsInput, leanixSettingsInput, liveMarkInput, locatorsInput, matrixCellQuery, matrixRead, myPreferences, objectQuery, objectTypeInput,
  reachQuery, recentObjectsQuery, relationshipQuery, relationshipTypeCreate, relationshipTypeInput, reviewInput, reviewSettingsInput, rootItemInput, runCreate, savedViewInput, shareLinkCreate,
  sourceInput, ssoSettingsInput, statusInput, workspaceCopyInput, workspaceDeleteInput, workspaceRenameInput,
} from '@flow-ea/shared';
import { z, type ZodTypeAny } from 'zod';
import * as r from '../src/requests.js';
import { ListedEvent } from './events.js';
import * as s from './schemas.js';

/**
 * Every route of the API (13.9). openapi.ts turns this into the OpenAPI document, and interface.test.ts fails if a
 * route is missing here, is described here but gone, or lets in other roles than it says.
 */

export type Access = keyof typeof ACCESS;
/** Who may call it: the roles of ACCESS, anyone signed in, the agent worker's service account, or anyone at all. */
export type Who = Access | 'signedIn' | 'agent' | 'public';

export const TAGS = {
  'You and your organisations': 'Start here: who the token belongs to, and the ids of the organisations they can use.',
  Workspaces: 'An organisation\'s workspaces, and which is Live.',
  Metamodel: 'The object, relationship and diagram types, which decide what the model can hold.',
  Objects: 'The objects of a workspace\'s model.',
  Relationships: 'How objects relate to each other.',
  'Search and views': 'Searching everything, the overview, domains and saved views.',
  Archive: 'What has been deleted, until an Administrator purges it.',
  Initiatives: 'Changes made in the editing workspace, and promoting them to Live.',
  Diagrams: 'Diagrams and what they show.',
  'Import and export': 'Moving a model in and out in files.',
  Events: 'The events Flow has emitted, as also published to its broker.',
  'Members and settings': 'For Administrators: people, sign-in and what the organisation allows.',
  'Share links': 'Links that show a diagram to people without an account.',
  LeanIX: 'Importing from LeanIX. Every route but turning it on answers 404 until an Administrator has turned it on.',
  'AI and sources': 'The AI connection, and the systems an agent may read.',
  Reviews: 'Reviews of objects against sources, and their findings.',
  Governance: 'Governance tasks, for people holding the governance role.',
  'Agent worker': 'Used only by Flow\'s own agent worker, with its service account. No other account can call these, and they may change without notice.',
  System: 'The server itself.',
} as const;
export type Tag = keyof typeof TAGS;

export interface Operation {
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** As Fastify registers it, such as /api/orgs/:org. */
  path: string;
  tag: Tag;
  who: Who;
  summary: string;
  description?: string;
  query?: ZodTypeAny;
  body?: ZodTypeAny;
  /** A request without a body is taken as an empty one. */
  bodyOptional?: boolean;
  /** A body that is a file's text rather than JSON. */
  bodyText?: string;
  /** By status. Null for no content, and a string for a file of that type. */
  responses: Record<number, ZodTypeAny | null | string | { json: ZodTypeAny; other: string }>;
  /** Refusals beyond those every route of its kind can give. */
  errors?: number[];
  /** A valid body for the test of who may call it, where the API reads the body before checking. */
  sample?: unknown;
  /** The same for its query. */
  sampleQuery?: string;
}

const operations: Operation[] = [];
type Rest = Omit<Operation, 'id' | 'method' | 'path' | 'tag' | 'who' | 'summary' | 'responses'> & { status?: number };
let tag: Tag;
const op = (method: Operation['method'], path: string, id: string, who: Who, summary: string, response: Operation['responses'][number], { status, ...rest }: Rest = {}) => {
  operations.push({ id, method, path, tag, who, summary, responses: { [status ?? (response === null ? 204 : 200)]: response }, ...rest });
};
const created = 201;

const O = '/api/orgs/:org';
const W = `${O}/workspaces/:ws`;
const M = `${O}/metamodel`;

// ----------------------------------------------------------------
tag = 'You and your organisations';
op('GET', '/api/me', 'getMe', 'signedIn', 'Get yourself and your organisations', s.Me,
  { description: 'The first call to make: every other address needs an organisation\'s id. It also records you in Flow the first time you call it, which is what lets an Administrator add you as a member.' });
op('PATCH', '/api/me', 'updateMe', 'signedIn', 'Change your own preferences', s.User, { body: myPreferences, sample: { language: null } });
op('POST', '/api/orgs', 'createOrganisation', 'signedIn', 'Create the organisation', s.Organisation,
  { status: created, body: r.organisationInput, sample: { name: 'Another' }, errors: [403], description: 'An instance holds one organisation, so this works only until it has one, unless it was set up to allow more. You become its Administrator.' });
op('GET', O, 'getOrganisation', 'orgRead', 'Get an organisation', s.Organisation);

// ----------------------------------------------------------------
tag = 'Workspaces';
op('GET', `${O}/workspaces`, 'listWorkspaces', 'modelRead', 'List workspaces', z.array(s.Workspace));
op('POST', `${O}/workspaces`, 'createWorkspace', 'orgAdmin', 'Create an empty workspace', s.NamedItem, { status: created, body: r.workspaceCreate });
op('PATCH', W, 'renameWorkspace', 'orgAdmin', 'Rename a workspace', s.NamedItem, { body: workspaceRenameInput });
op('DELETE', W, 'deleteWorkspace', 'orgAdmin', 'Delete a workspace and everything in it', null,
  { body: workspaceDeleteInput, bodyOptional: true, description: 'This cannot be undone. A workspace that holds anything needs its name in `confirmName`. Live cannot be deleted.' });
op('POST', `${W}/copy`, 'copyWorkspace', 'orgAdmin', 'Copy a workspace', s.WorkspaceCopy, { status: created, body: workspaceCopyInput });
op('GET', `${O}/live`, 'getLive', 'modelRead', 'Get which workspaces are Live and editing', s.LiveSettings);
op('PUT', `${O}/live`, 'markLive', 'orgAdmin', 'Mark a workspace as Live', s.LiveMarked,
  { body: liveMarkInput, description: 'Live is read-only from then on, and changes only when an initiative is promoted from the editing workspace.' });
op('DELETE', `${O}/live`, 'unmarkLive', 'orgAdmin', 'Stop having a Live workspace', null);
op('PUT', `${O}/live/editing`, 'setEditingWorkspace', 'orgAdmin', 'Choose the editing workspace', s.LiveMarked, { body: editingMarkInput });

// ----------------------------------------------------------------
tag = 'Metamodel';
op('GET', M, 'getMetamodel', 'metamodelRead', 'Get the metamodel', s.Metamodel,
  { description: 'Every type with its attributes and statuses, including those it inherits. Read it before writing objects: their types, statuses and attribute keys all come from here.' });
op('POST', `${M}/object-types`, 'createObjectType', 'metamodelWrite', 'Create an object type', s.ObjectTypeCreated, { status: created, body: objectTypeInput });
op('PATCH', `${M}/object-types/:id`, 'updateObjectType', 'metamodelWrite', 'Change an object type', s.ObjectTypeUpdated,
  { body: objectTypeInput.partial(), description: 'The answer names its fields differently from the metamodel (`plural_name`, not `pluralName`).' });
op('DELETE', `${M}/object-types/:id`, 'deleteObjectType', 'metamodelWrite', 'Delete an object type', null, { description: 'Refused while anything uses it: an object, a subtype, a relationship or diagram type, or a reference attribute.' });
op('POST', `${M}/object-types/:id/attributes`, 'createObjectTypeAttribute', 'metamodelWrite', 'Add an attribute to an object type', s.Attribute, {
  status: created, description: 'On the root type, `merge` lists the attributes of other types with the same name to merge into this one.',
  body: attributeInput.innerType().extend({ merge: z.array(r.uuid).max(500).optional() }),
});
op('POST', `${M}/object-types/:id/statuses`, 'createStatus', 'metamodelWrite', 'Add a status to an object type', s.Status, { status: created, body: statusInput });
op('GET', `${M}/object-types/:id/root-items/:itemId/impact`, 'getRootItemImpact', 'metamodelRead', 'See what switching off a root item would affect', s.RootItemImpact, { errors: [422] });
op('PUT', `${M}/object-types/:id/root-items/:itemId`, 'setRootItemInherited', 'metamodelWrite', 'Switch a root item on or off for a type', s.Metamodel,
  { body: rootItemInput, description: 'A root item is an attribute or relationship type of the root type, which every type inherits. The answer is the whole metamodel.' });
op('POST', `${M}/relationship-types`, 'createRelationshipType', 'metamodelWrite', 'Create a relationship type', s.RelationshipTypeCreated, { status: created, body: relationshipTypeCreate });
op('PATCH', `${M}/relationship-types/:id`, 'updateRelationshipType', 'metamodelWrite', 'Change a relationship type', s.RelationshipTypeRow,
  { body: relationshipTypeInput.partial(), description: 'The answer names its fields differently from the metamodel (`inverse_name`, not `inverseName`).' });
op('DELETE', `${M}/relationship-types/:id`, 'deleteRelationshipType', 'metamodelWrite', 'Delete a relationship type', null, { description: 'Refused while any relationship or calculated attribute uses it.' });
op('POST', `${M}/relationship-types/:id/attributes`, 'createRelationshipTypeAttribute', 'metamodelWrite', 'Add an attribute to a relationship type', s.Attribute, {
  status: created, body: attributeInput.innerType().extend({ merge: z.array(r.uuid).max(500).optional() }),
});
op('PATCH', `${M}/attributes/:id`, 'updateAttribute', 'metamodelWrite', 'Change an attribute', s.Attribute, { body: attributeUpdate });
op('DELETE', `${M}/attributes/:id`, 'deleteAttribute', 'metamodelWrite', 'Delete an attribute', null, { description: 'Refused while any item holds a value for it, or a calculated attribute uses it.' });
op('GET', `${M}/attributes/merge-candidates`, 'listMergeCandidates', 'metamodelRead', 'Find attributes that could move to the root type', s.MergeCandidates, { query: r.mergeCandidatesQuery });
op('PATCH', `${M}/statuses/:id`, 'updateStatus', 'metamodelWrite', 'Change a status', s.Status, { body: statusInput.partial() });
op('DELETE', `${M}/statuses/:id`, 'deleteStatus', 'metamodelWrite', 'Delete a status', null, { description: 'Refused while any object has it, or a calculated attribute uses it.' });
op('POST', `${M}/diagram-types`, 'createDiagramType', 'metamodelWrite', 'Create a diagram type', s.DiagramType, { status: created, body: diagramTypeInput });
op('PATCH', `${M}/diagram-types/:id`, 'updateDiagramType', 'metamodelWrite', 'Change a diagram type', s.DiagramTypeRow,
  { body: diagramTypeInput.partial(), description: 'The answer names its fields differently from the metamodel (`default_layout`, not `defaultLayout`).' });
op('DELETE', `${M}/diagram-types/:id`, 'deleteDiagramType', 'metamodelWrite', 'Delete a diagram type', null, { description: 'Refused while any diagram is of it.' });
op('GET', `${M}/export`, 'exportMetamodel', 'metamodelRead', 'Export the metamodel as a file', { json: s.MetamodelDocument, other: 'application/yaml' },
  { query: r.metamodelExportQuery, description: 'The format is described under [Metamodel files](/docs/reference/metamodel-format/).' });
op('POST', `${M}/import/preview`, 'previewMetamodelImport', 'metamodelWrite', 'See what importing a metamodel file would change', s.MetamodelImportPreview,
  { body: r.metamodelFileInput, description: 'Changes nothing.' });
op('POST', `${M}/import`, 'importMetamodel', 'metamodelWrite', 'Import a metamodel file', s.MetamodelImported,
  { status: created, body: r.metamodelFileInput, description: 'Adds and updates by name, and deletes nothing. See [Metamodel files](/docs/reference/metamodel-format/).' });
op('GET', `${M}/library`, 'listModelLibrary', 'metamodelWrite', 'List ready-made metamodels', s.ModelLibrary, { errors: [502] });
op('GET', `${M}/library/:name`, 'getModelLibraryFile', 'metamodelWrite', 'Get a ready-made metamodel\'s file', s.ModelLibraryFile, { errors: [502] });

// ----------------------------------------------------------------
tag = 'Objects';
op('GET', `${W}/objects`, 'listObjects', 'modelRead', 'List objects', z.array(s.FlowObject),
  { query: r.objectListQuery, description: 'A plain list, by name. `q` looks in names, and in attribute values too with `includeAttributes=true`. For more filters, sorting or a total, use the query below.' });
op('POST', `${W}/objects`, 'createObject', 'modelWrite', 'Create an object', s.ObjectSaved, {
  status: created, body: r.objectCreate,
  description: '`attributes` is keyed by each attribute\'s `key` in the metamodel. `parentId` nests it in another object, and creates the containment relationship too: if several types would fit, name one in `containmentRelationshipTypeId`. `relateTo` relates it to another object in the same request.',
});
op('POST', `${W}/objects/query`, 'queryObjects', 'modelRead', 'Find objects', s.ObjectPage,
  { body: objectQuery, errors: [422], description: 'Filters by type, status, domain, attribute values and relationships, with sorting, paging and a total. It changes nothing: it is a `POST` only because a filter can be too long for an address.' });
op('POST', `${W}/objects/recent`, 'listRecentObjects', 'modelRead', 'List recently changed objects for a diagram', s.RecentObjects, { body: recentObjectsQuery });
op('POST', `${W}/objects/bulk`, 'updateObjects', 'modelWrite', 'Change many objects at once', s.Updated, { body: bulkObjectUpdate, description: 'Sets the same status, domain or attribute values on up to 1,000 objects. All of them change or none do.' });
op('GET', `${W}/objects/duplicates`, 'findDuplicateObjects', 'modelRead', 'Find objects with the same name', z.array(s.TypedObject), { query: r.duplicatesQuery });
op('GET', `${W}/objects/:id`, 'getObject', 'modelRead', 'Get an object', s.FlowObject);
op('PATCH', `${W}/objects/:id`, 'updateObject', 'modelWrite', 'Change an object', s.ObjectSaved, {
  body: r.objectUpdate,
  description: 'Send the `version` you last read. If someone has changed the object since, the answer is 409 and nothing changes: read it again and retry. Fields left out keep what they have, but `attributes` replaces all of the object\'s values: send every attribute it should keep, since one left out is cleared. To set one attribute and leave the rest, use the bulk change with a single id.',
});
op('DELETE', `${W}/objects/:id`, 'deleteObject', 'modelWrite', 'Delete an object', null, { description: 'Archives it with its relationships, and takes it off every diagram. An Administrator can restore it from the archive.' });
op('GET', `${W}/objects/:id/impact`, 'getObjectImpact', 'modelRead', 'See what deleting an object would affect', s.ObjectImpact);
op('GET', `${W}/objects/:id/history`, 'getObjectHistory', 'modelRead', 'Get an object\'s history', s.History);
op('POST', `${W}/objects/:id/duplicate`, 'duplicateObject', 'modelWrite', 'Duplicate an object', s.ObjectSaved, { status: created });
op('GET', `${W}/objects/:id/dependencies`, 'getObjectDependencies', 'modelRead', 'Get an object\'s relationships, by type', s.Dependencies);
op('GET', `${W}/objects/:id/calculations`, 'getObjectCalculations', 'modelRead', 'Get an object\'s calculated values', s.CalculatedValues,
  { description: 'One for each `calculated` attribute of its type, worked out from the model as it is now. They are not stored, are not among the object\'s `attributes`, and emit no event when they change.' });
op('POST', `${W}/objects/:id/calculations/:attributeId`, 'getCalculationBreakdown', 'modelRead', 'See what a calculated value was worked out from', s.CalculationBreakdown,
  { body: calculationBreakdownQuery, errors: [422], description: 'The related objects behind one calculated attribute, those with no value first, and which other objects count each one too. The type filters narrow this list and not the value. It changes nothing.' });
op('GET', `${W}/objects/:id/neighbours`, 'getObjectNeighbours', 'modelRead', 'Get the objects directly related to an object', s.Neighbours);
op('POST', `${W}/objects/:id/reach`, 'getObjectReach', 'modelRead', 'Find what an object reaches, hop by hop', s.Reach, { body: reachQuery });
op('GET', `${W}/objects/:id/ancestors`, 'getObjectAncestors', 'modelRead', 'Get the objects an object sits inside', z.array(s.NamedItem));
op('GET', `${W}/objects/:id/rollup`, 'getObjectRollUp', 'modelRead', 'Get the relationships of the objects inside an object', s.RollUp);
op('GET', `${W}/objects/:id/domain-impact`, 'getDomainImpact', 'modelRead', 'See what moving an object to a domain would affect', s.DomainImpact, { query: r.domainImpactQuery });
op('POST', `${W}/objects/:id/take-out`, 'takeObjectOut', 'modelWrite', 'Take an object out of its parent', s.TakenOut, { body: r.takeOutInput, description: 'Also archives the containment relationships between the two.' });
op('GET', `${W}/objects/:id/subject-preview`, 'previewSubjectDiagram', 'modelRead', 'See what a diagram of an object would show', s.SubjectPreview, { query: r.subjectPreviewQuery, errors: [422] });
op('POST', `${W}/objects/:id/drill`, 'drillIntoObject', 'modelRead', 'Open an object\'s diagram, or create it', s.DrillResult,
  { body: r.drillInput, bodyOptional: true, errors: [403, 409, 422], description: 'Anyone who can read the model can open a diagram that exists. Creating one needs a role that edits the model.' });
op('POST', `${W}/connectors`, 'createConnector', 'modelWrite', 'Create a connector object between two objects', s.ConnectorCreated,
  { status: created, body: r.connectorCreate, description: 'For a type drawn as a connector, such as an interface: creates the object and its relationships to the provider and the consumer.' });

// ----------------------------------------------------------------
tag = 'Relationships';
op('GET', `${W}/relationships`, 'listRelationships', 'modelRead', 'List relationships', z.array(s.Relationship), { query: r.relationshipListQuery });
op('POST', `${W}/relationships`, 'createRelationship', 'modelWrite', 'Create a relationship', s.Relationship,
  { status: created, body: r.relationshipCreate, description: 'Its type must allow the two objects\' types in that direction, which the relationship options below list.' });
op('POST', `${W}/relationships/query`, 'queryRelationships', 'modelRead', 'Find relationships', s.RelationshipPage, { body: relationshipQuery, errors: [422], description: 'With filters, sorting, paging and a total. It changes nothing.' });
op('POST', `${W}/relationships/bulk`, 'updateRelationships', 'modelWrite', 'Change many relationships at once', s.Updated, { body: bulkRelationshipUpdate });
op('GET', `${W}/relationship-options`, 'listRelationshipOptions', 'modelRead', 'List the relationships two objects could have', s.RelationshipOptions, { query: r.endsQuery });
op('GET', `${W}/relationships/:id`, 'getRelationship', 'modelRead', 'Get a relationship', s.Relationship);
op('PATCH', `${W}/relationships/:id`, 'updateRelationship', 'modelWrite', 'Change a relationship', s.Relationship, { body: r.relationshipUpdate, description: 'Send the `version` you last read, as for an object. `attributes` replaces all of its values, as an object\'s does. Its type and ends cannot change.' });
op('DELETE', `${W}/relationships/:id`, 'deleteRelationship', 'modelWrite', 'Delete a relationship', null, { description: 'Archives it. An Administrator can restore it.' });
op('GET', `${W}/relationships/:id/history`, 'getRelationshipHistory', 'modelRead', 'Get a relationship\'s history', s.History);

// ----------------------------------------------------------------
tag = 'Search and views';
op('GET', `${W}/search`, 'search', 'modelRead', 'Search objects, relationships, diagrams and types', s.SearchResults, { query: r.searchQuery });
op('GET', `${W}/overview`, 'getOverview', 'modelRead', 'Get a workspace\'s overview', s.Overview, { query: r.overviewQuery });
op('GET', `${W}/domains`, 'listDomains', 'modelRead', 'List domains', z.array(s.DomainSummary));
op('POST', `${W}/domains`, 'createDomain', 'modelWrite', 'Create a domain', s.NamedItem, { status: created, body: r.domainInput });
op('PATCH', `${W}/domains/:id`, 'renameDomain', 'modelWrite', 'Rename a domain', s.NamedItem, { body: r.domainInput });
op('DELETE', `${W}/domains/:id`, 'deleteDomain', 'modelWrite', 'Delete a domain', null, { description: 'Refused while it holds any object or diagram.' });
op('GET', `${W}/views`, 'listViews', 'modelRead', 'List saved views', z.array(s.SavedView), { query: r.viewsQuery });
op('POST', `${W}/views`, 'createView', 'modelRead', 'Save a view', s.SavedView, { status: created, body: savedViewInput });
op('DELETE', `${W}/views/:id`, 'deleteView', 'modelRead', 'Delete a saved view', null);

// ----------------------------------------------------------------
tag = 'Archive';
op('GET', `${W}/archive`, 'listArchive', 'orgAdmin', 'List what is archived', s.ArchivePage, { query: r.pagingQuery });
op('POST', `${W}/archive/:id/restore`, 'restoreArchived', 'orgAdmin', 'Restore an archived item', null);
op('DELETE', `${W}/archive/:id`, 'purgeArchived', 'orgAdmin', 'Delete an archived item for good', null);
op('DELETE', `${W}/archive`, 'purgeArchive', 'orgAdmin', 'Delete everything archived for good', null);

// ----------------------------------------------------------------
tag = 'Initiatives';
op('GET', `${W}/initiatives`, 'listInitiatives', 'modelRead', 'List initiatives', z.array(s.Initiative), { errors: [409] });
op('GET', `${W}/initiatives/:id/scope`, 'getInitiativeScope', 'modelRead', 'Get what is in an initiative\'s scope', s.ScopeItems, { errors: [409, 422] });
op('POST', `${W}/initiatives/:id/items`, 'addInitiativeItems', 'modelWrite', 'Add to an initiative\'s scope', s.Added, { status: created, body: initiativeItemsInput });
op('DELETE', `${W}/initiatives/:id/items/:item`, 'removeInitiativeItem', 'modelWrite', 'Remove from an initiative\'s scope', null);
op('GET', `${W}/initiatives/:id/changes`, 'getInitiativeChanges', 'modelRead', 'Get what promoting an initiative would change', s.ChangeList, { errors: [409, 422] });
op('POST', `${W}/initiatives/:id/promote`, 'promoteInitiative', 'orgAdmin', 'Promote an initiative to Live', s.Promotion, { status: created });
op('GET', `${W}/initiatives/:id/promotions`, 'listPromotions', 'modelRead', 'List an initiative\'s promotions', z.array(s.Promotion), { errors: [409, 422] });
op('GET', `${W}/unpromoted`, 'listUnpromoted', 'modelRead', 'List changes no initiative covers', s.ChangeList, { errors: [409, 422] });
op('POST', `${W}/unpromoted/query`, 'queryUnpromoted', 'modelRead', 'Find changes no initiative covers', s.ChangeList, { body: catalogueTypeFilter, bodyOptional: true, errors: [409, 422] });

// ----------------------------------------------------------------
tag = 'Diagrams';
op('GET', `${W}/diagrams`, 'listDiagrams', 'modelRead', 'List diagrams', z.array(s.DiagramListItem), { query: r.diagramListQuery });
op('POST', `${W}/diagrams/query`, 'queryDiagrams', 'modelRead', 'Find diagrams', s.DiagramPage, { body: diagramQuery, bodyOptional: true, description: 'With filters, paging and a total. It changes nothing.' });
op('POST', `${W}/diagrams`, 'createDiagram', 'modelWrite', 'Create a diagram', s.DiagramCreated, { status: created, body: diagramCreate });
op('GET', `${W}/diagrams/:id`, 'getDiagram', 'modelRead', 'Get a diagram with everything it shows', s.DiagramContent);
op('GET', `${W}/diagrams/:id/info`, 'getDiagramInfo', 'modelRead', 'Get a diagram\'s details alone', s.Diagram);
op('PATCH', `${W}/diagrams/:id`, 'updateDiagram', 'modelWrite', 'Change a diagram\'s details', s.Diagram, { body: diagramUpdate });
op('DELETE', `${W}/diagrams/:id`, 'deleteDiagram', 'modelWrite', 'Delete a diagram', null, { description: 'For good: diagrams are not archived. The objects on it stay in the model.' });
op('POST', `${W}/diagrams/:id/ops`, 'applyDiagramOps', 'modelWrite', 'Change what a diagram shows', s.OpsApplied, {
  body: diagramOpBatch,
  description: 'Places, moves and removes objects and lines, and changes settings. A batch applies whole or not at all, and answers with the operations that undo it. Give a `batchId` of your own to recognise the batch on the live editing socket.',
});
op('POST', `${W}/diagrams/:id/view`, 'recordDiagramView', 'modelRead', 'Count a view of a diagram', null, { errors: [409] });
op('POST', `${W}/diagrams/:id/duplicate`, 'duplicateDiagram', 'modelWrite', 'Duplicate a diagram', s.Diagram, { status: created });
op('GET', `${W}/diagrams/:id/subject-update`, 'getSubjectUpdate', 'modelRead', 'Get what would bring a subject\'s diagram up to date', s.SubjectUpdate, { query: r.subjectUpdateQuery, errors: [422], description: 'Changes nothing. Send the operations it answers with to the diagram to apply them.' });
op('GET', `${W}/diagrams/:id/related`, 'listDiagramRelated', 'modelRead', 'List what could be added next to an object on a diagram', s.DiagramRelated, { query: r.onDiagramQuery, errors: [422] });
op('GET', `${W}/diagrams/:id/connector-options`, 'listConnectorOptions', 'modelRead', 'List the connectors two objects on a diagram could have', s.ConnectorOptions, { query: r.endsQuery, errors: [422] });
op('GET', `${W}/diagrams/:id/connector-ends`, 'listConnectorEnds', 'modelRead', 'List the lines a connector object would draw on a diagram', s.ConnectorEnds, { query: r.onDiagramQuery, errors: [422] });
op('POST', `${W}/diagrams/:id/explode`, 'explodeConnector', 'modelWrite', 'Open a connector object\'s diagram, or create it', s.ExplodeResult, { body: r.explodeInput });
op('GET', `${W}/diagrams/:id/matrix`, 'getMatrix', 'modelRead', 'Get part of a matrix diagram', s.Matrix, { query: r.matrixQuery, errors: [422], description: 'With the parents open that were saved with the diagram, if an axis is a hierarchy.' });
op('POST', `${W}/diagrams/:id/matrix`, 'readMatrix', 'modelRead', 'Get part of a matrix diagram with chosen parents open', s.Matrix, { body: matrixRead, errors: [422], description: 'Expands and collapses the hierarchy on an axis. An expansion left out is the one saved with the diagram. `depth` opens every parent above that level, where 0 is the top, and each id in `toggled` is the other way.' });
op('POST', `${W}/diagrams/:id/matrix/cell`, 'listMatrixCell', 'modelRead', 'List the relationships gathered in a matrix cell', s.MatrixCell, { body: matrixCellQuery, errors: [422], description: 'The relationships that objects beneath a collapsed row or column hold, by those objects\' names. Gives the first 100, and how many there are.' });
op('GET', `${O}/diagram-defaults`, 'getDiagramDefaults', 'modelRead', 'Get the settings new diagrams start with', s.DiagramSettings);
op('PATCH', `${O}/diagram-defaults`, 'updateDiagramDefaults', 'orgAdmin', 'Change the settings new diagrams start with', s.DiagramSettings, { body: diagramSettings.partial() });

// ----------------------------------------------------------------
tag = 'Import and export';
op('GET', `${W}/export`, 'exportWorkspace', 'modelRead', 'Export a workspace', s.WorkspaceExport, { description: 'The whole model, its metamodel and diagrams as one JSON file, sent as it is read. The result can be imported.' });
op('GET', `${W}/objects/export.csv`, 'exportObjectsCsv', 'modelRead', 'Export objects of a type as CSV', 'text/csv', { query: r.objectsCsvQuery, sampleQuery: 'objectTypeId=00000000-0000-4000-8000-000000000000' });
op('GET', `${W}/relationships/export.csv`, 'exportRelationshipsCsv', 'modelRead', 'Export relationships as CSV', 'text/csv', { query: r.relationshipsCsvQuery });
op('GET', `${W}/diagrams/:id/export`, 'exportDiagram', 'modelRead', 'Export a diagram', s.DiagramExport);
op('POST', `${W}/imports`, 'uploadImport', 'importWrite', 'Upload a file to import', s.ImportUploaded, {
  status: created, query: r.importUploadQuery, bodyText: 'The file\'s text, up to 500 MB, sent as `text/plain` whatever its format', errors: [400, 413, 415],
  description: 'Uploading changes nothing in the model. Run the import it creates, first as a dry run.', sample: 'name\nA',
});
op('GET', `${W}/imports`, 'listImports', 'importWrite', 'List imports', z.array(s.ImportJob));
op('GET', `${W}/imports/:id`, 'getImport', 'importWrite', 'Get an import', s.ImportJob, { description: 'An import runs in the background, so ask again until its `status` is `done` or `failed`. `report` then says what it did.' });
op('POST', `${W}/imports/:id/run`, 'runImport', 'importWrite', 'Run an import', s.ImportJob, {
  body: importRun, errors: [413], description: 'Queues it. `dryRun` is true unless you say otherwise: it reports what would change without changing it. With `dryRun: false`, it applies in one transaction, whole or not at all, leaving out the rows it rejects.',
});

// ----------------------------------------------------------------
tag = 'Events';
op('GET', `${O}/events`, 'listEvents', 'eventsRead', 'List events', z.array(ListedEvent), {
  query: r.eventListQuery, description: 'Newest first. The same events Flow publishes to its broker, for reading without one, or for catching up. They are described under [Event reference](/docs/reference/events/).',
});

// ----------------------------------------------------------------
tag = 'Members and settings';
op('PATCH', O, 'renameOrganisation', 'orgAdmin', 'Rename an organisation', s.NamedItem, { body: r.organisationInput });
op('POST', `${O}/reset`, 'resetOrganisation', 'orgAdmin', 'Empty an organisation', null,
  { body: r.resetInput, description: 'Deletes every workspace, the metamodel, the history and the events, for good. It needs the organisation\'s name, and a token from a password entered in the last five minutes.' });
op('GET', `${O}/members`, 'listMembers', 'modelRead', 'List members', z.array(s.Member));
op('POST', `${O}/members`, 'addMember', 'orgAdmin', 'Add a member', s.MemberAdded, {
  status: created, body: r.memberCreate, errors: [502, 503], sample: { email: 'new.person@example.com', firstName: 'New', lastName: 'Person', roles: ['viewer'] },
  description: 'Someone who has signed in before is added as they are. Anyone else needs a first and last name, and gets an account with a one-time password, unless they must sign in through the company.',
});
op('PATCH', `${O}/members/:user`, 'updateMember', 'orgAdmin', 'Change a member\'s roles', o2({ id: s.id, roles: s.Member.shape.roles }), { body: r.memberUpdate });
op('DELETE', `${O}/members/:user`, 'removeMember', 'orgAdmin', 'Remove a member', o2({ accountDisabled: z.boolean() }));
op('POST', `${O}/members/:user/password`, 'renewMemberPassword', 'orgAdmin', 'Give a member a new one-time password', o2({ oneTimePassword: z.string() }), { errors: [502, 503] });
op('GET', `${O}/sso`, 'getSso', 'orgAdmin', 'Get the company sign-in settings', s.SsoSettings);
op('PUT', `${O}/sso`, 'updateSso', 'orgAdmin', 'Change the company sign-in settings', s.SsoSettings, { body: ssoSettingsInput });
op('POST', `${O}/sso/impact`, 'getSsoImpact', 'orgAdmin', 'See who requiring company sign-in would affect', s.SsoImpact, { body: ssoSettingsInput.pick({ domains: true }) });
op('GET', `${O}/announcement`, 'getAnnouncement', 'orgRead', 'Get the announcement', s.Announcement);
op('PUT', `${O}/announcement`, 'updateAnnouncement', 'orgAdmin', 'Change the announcement', s.Announcement, { body: announcementInput });
op('GET', `${O}/read-only`, 'getReadOnly', 'orgRead', 'Get whether the model is read-only', s.ReadOnly);
op('PUT', `${O}/read-only`, 'setReadOnly', 'orgAdmin', 'Make the model read-only, or editable again', s.ReadOnly,
  { body: r.readOnlyInput, description: 'While it is read-only, imports still change the model, and nothing else does. Use it when another system is the authority and your integration imports from it.' });

// ----------------------------------------------------------------
tag = 'Share links';
op('GET', `${O}/sharing`, 'getSharing', 'orgRead', 'Get whether share links are on', s.Enabled);
op('PUT', `${O}/sharing`, 'setSharing', 'orgAdmin', 'Turn share links on or off', s.Enabled, { body: r.enabledInput });
op('GET', `${W}/diagrams/:id/share-links`, 'listShareLinks', 'shareWrite', 'List a diagram\'s share links', z.array(s.ShareLink));
op('POST', `${W}/diagrams/:id/share-links`, 'createShareLink', 'shareWrite', 'Create a share link', s.ShareLinkCreated, { status: created, body: shareLinkCreate, description: 'Makes a link to a read-only view of the diagram. `limitToDiagram` keeps viewers on it (11.2), `view` is where a canvas opens, and `showPeople` lets a matrix\'s cells show people\'s names (11.7). All three are fixed once the link is made.' });
op('DELETE', `${W}/share-links/:id`, 'deleteShareLink', 'shareWrite', 'Revoke a share link', null);
const S = '/api/share/:token';
const share = 'For whoever holds the link. It needs no access token, and reaches only what the link does.';
const sharedMatrix = `${share} The values of a user attribute in the cells are left out, and \`cellAttribute\` is null, unless the link was made with \`showPeople\` (11.7).`;
op('GET', S, 'getSharedLanding', 'public', 'Get what a share link opens', s.ShareLanding, { description: share });
op('GET', `${S}/metamodel`, 'getSharedMetamodel', 'public', 'Get the metamodel for a share link', s.Metamodel, { description: share });
op('GET', `${S}/w/diagrams/:id`, 'getSharedDiagram', 'public', 'Get a shared diagram', s.DiagramContent, { description: share });
op('GET', `${S}/w/diagrams/:id/info`, 'getSharedDiagramInfo', 'public', 'Get a shared diagram\'s details alone', s.Diagram, { description: share });
op('GET', `${S}/w/diagrams/:id/matrix`, 'getSharedMatrix', 'public', 'Get part of a shared matrix', s.Matrix, { description: sharedMatrix, query: r.matrixQuery, errors: [422] });
op('POST', `${S}/w/diagrams/:id/matrix`, 'readSharedMatrix', 'public', 'Get part of a shared matrix with chosen parents open', s.Matrix, { description: sharedMatrix, body: matrixRead, errors: [422] });
op('POST', `${S}/w/diagrams/:id/matrix/cell`, 'listSharedMatrixCell', 'public', 'List the relationships gathered in a shared matrix cell', s.MatrixCell, { description: share, body: matrixCellQuery, errors: [422] });
op('POST', `${S}/w/objects/query`, 'querySharedCatalogue', 'public', 'Get a shared catalogue\'s rows', s.ObjectPage, { description: share, body: r.sharedCatalogueQuery });
op('POST', `${S}/w/diagrams/:id/view`, 'recordSharedView', 'public', 'Report a view of a shared diagram', null, { description: 'Answers without counting it, since nobody is signed in.' });

// ----------------------------------------------------------------
tag = 'LeanIX';
const LX = `${O}/connectors/leanix`;
op('PUT', `${LX}/enabled`, 'setLeanixEnabled', 'orgAdmin', 'Turn the LeanIX connector on or off', s.Enabled, { body: r.enabledInput });
op('GET', LX, 'getLeanix', 'orgAdmin', 'Get the LeanIX connection', s.LeanixConnection, { description: 'Its token is never returned.' });
op('PUT', LX, 'updateLeanix', 'orgAdmin', 'Change the LeanIX connection', s.LeanixSettings, { body: leanixSettingsInput });
op('DELETE', LX, 'deleteLeanix', 'orgAdmin', 'Remove the LeanIX connection', null);
op('POST', `${LX}/test`, 'testLeanix', 'orgAdmin', 'Test the LeanIX connection', s.LeanixTest);
op('GET', `${W}/imports/leanix`, 'getLeanixImportStatus', 'importWrite', 'Get whether the metamodel is ready for LeanIX', s.LeanixImportStatus);
op('POST', `${W}/imports/leanix`, 'readLeanix', 'importWrite', 'Start reading from LeanIX', s.ImportJob, { status: created, description: 'Creates an import that can be previewed and run once its `status` is `uploaded`.' });
op('POST', `${W}/imports/leanix/add-attributes`, 'addLeanixAttributes', 'metamodelWrite', 'Add the attributes LeanIX needs to the metamodel', s.Added);
op('GET', `${W}/imports/:id/leanix`, 'previewLeanixImport', 'importWrite', 'See what was read from LeanIX', s.LeanixPreview, { errors: [409] });

// ----------------------------------------------------------------
tag = 'AI and sources';
op('GET', `${O}/ai`, 'getAi', 'reviewsAdmin', 'Get the AI connection', s.AiConnection, { description: 'Its key is never returned.' });
op('PUT', `${O}/ai`, 'updateAi', 'reviewsAdmin', 'Change the AI connection', s.AiSettings, { body: aiSettingsInput });
op('DELETE', `${O}/ai`, 'deleteAi', 'reviewsAdmin', 'Remove the AI connection', null);
op('POST', `${O}/ai/test`, 'testAi', 'reviewsAdmin', 'Test the AI connection', s.AiTest);
op('POST', `${O}/ai/models`, 'listAiModels', 'reviewsAdmin', 'List the models an AI endpoint offers', s.AiModels, { body: aiModelsInput, bodyOptional: true });
op('GET', `${O}/sources`, 'listSources', 'aiRun', 'List sources', z.array(s.SourceListItem), { description: 'Administrators see everything about each. Others see its id, name and status.' });
op('POST', `${O}/sources`, 'createSource', 'reviewsAdmin', 'Add a source', s.Source, { status: created, body: sourceInput });
op('PUT', `${O}/sources/:id`, 'updateSource', 'reviewsAdmin', 'Change a source', s.Source, { body: sourceInput });
op('DELETE', `${O}/sources/:id`, 'deleteSource', 'reviewsAdmin', 'Delete a source', null);
op('PUT', `${O}/sources/:id/locators`, 'updateSourceLocators', 'reviewsAdmin', 'Change how objects are found in a source', s.Source, { body: locatorsInput });
op('POST', `${O}/sources/:id/test`, 'testSource', 'reviewsAdmin', 'Connect to a source and list its tools', s.Source);
op('GET', `${O}/source-connections`, 'listSourceConnections', 'aiRun', 'List your own connections to sources', z.array(s.SourceConnection));
op('POST', `${O}/sources/:id/connect`, 'connectSource', 'aiRun', 'Start signing in to a source', s.SignInStarted, { body: connectStart, bodyOptional: true });
op('POST', `${O}/source-connections/finish`, 'finishSourceConnection', 'aiRun', 'Finish signing in to a source', s.SignInFinished, { body: connectFinish, sample: { state: 'not-a-real-state', code: 'x' } });
op('DELETE', `${O}/sources/:id/connection`, 'disconnectSource', 'aiRun', 'Remove your connection to a source', null);
op('GET', `${O}/source-authorities`, 'listSourceAuthorities', 'reviewsAdmin', 'List which source is the authority for each attribute', s.Authorities);
op('PUT', `${O}/source-authorities`, 'updateSourceAuthority', 'reviewsAdmin', 'Choose the authority for an attribute', s.Authorities, { body: authorityInput });

// ----------------------------------------------------------------
tag = 'Reviews';
op('GET', `${O}/review-settings`, 'getReviewSettings', 'aiRun', 'Get whether reviews are on, and what they have cost', s.ReviewSettings);
op('PUT', `${O}/review-settings`, 'updateReviewSettings', 'reviewsAdmin', 'Turn reviews on or off, and limit their cost', s.ReviewSettings, { body: reviewSettingsInput });
op('GET', `${O}/reviews`, 'listReviews', 'findingsRead', 'List reviews', z.array(s.Review));
op('POST', `${O}/reviews`, 'createReview', 'reviewsAdmin', 'Create a review', s.Review, { status: created, body: reviewInput });
op('PUT', `${O}/reviews/:id`, 'updateReview', 'reviewsAdmin', 'Change a review', s.Review, { body: reviewInput });
op('DELETE', `${O}/reviews/:id`, 'deleteReview', 'reviewsAdmin', 'Delete a review', null);
op('POST', `${W}/review-runs`, 'startReview', 'reviewsRun', 'Start a review', s.Run, { status: created, body: runCreate, description: 'It costs money on your AI connection. It runs in the background: ask for the run until it has finished.' });
op('GET', `${W}/review-runs`, 'listReviewRuns', 'findingsRead', 'List review runs', z.array(s.Run), { query: r.runListQuery, errors: [403], description: 'Your own, or everyone\'s with `everyone=true`, for Administrators only.' });
op('GET', `${W}/review-runs/estimate`, 'estimateReview', 'reviewsAdmin', 'Estimate what reviewing a whole type would cost', s.RunEstimate, { query: r.estimateQuery, errors: [422] });
op('GET', `${W}/review-runs/:id`, 'getReviewRun', 'findingsRead', 'Get a review run', s.RunDetail, { description: 'Administrators also get its trace: what the agent did, step by step.' });
op('POST', `${W}/review-runs/:id/cancel`, 'cancelReviewRun', 'reviewsRun', 'Cancel a review run', s.Run);
op('GET', `${W}/findings`, 'listFindings', 'findingsRead', 'List findings', z.array(s.Finding), { query: r.findingListQuery, errors: [403], description: 'Your own, or everyone\'s with `everyone=true`, for Administrators only.' });
op('POST', `${W}/findings/query`, 'queryFindings', 'findingsRead', 'Find findings', z.array(s.Finding), { body: findingQuery, bodyOptional: true, errors: [403] });
op('GET', `${W}/findings/counts`, 'countFindings', 'findingsRead', 'Count open findings', s.FindingCounts, { query: r.everyoneQuery, errors: [403] });
op('POST', `${W}/findings/counts`, 'queryFindingCounts', 'findingsRead', 'Count open findings about some types', s.FindingCounts, { body: findingCountsQuery, bodyOptional: true, errors: [403] });
op('POST', `${W}/findings/:id/accept`, 'acceptFinding', 'reviewsRun', 'Accept a finding, which changes the model', s.Finding, { body: findingAccept, bodyOptional: true });
op('POST', `${W}/findings/:id/reject`, 'rejectFinding', 'reviewsRun', 'Reject a finding', s.Finding, { body: findingReject, bodyOptional: true });

// ----------------------------------------------------------------
tag = 'Governance';
const G = `${W}/governance`;
op('GET', `${G}/tasks`, 'listGovernanceTasks', 'governance', 'List governance tasks', z.array(s.GovernanceTask));
op('POST', `${G}/tasks`, 'createGovernanceTask', 'governance', 'Create a governance task', s.GovernanceTask, { status: created, body: governanceTaskInput });
op('GET', `${G}/tasks/:id`, 'getGovernanceTask', 'governance', 'Get a governance task', s.GovernanceTask);
op('PUT', `${G}/tasks/:id`, 'updateGovernanceTask', 'governance', 'Change a governance task', s.GovernanceTask, { body: governanceTaskInput });
op('DELETE', `${G}/tasks/:id`, 'deleteGovernanceTask', 'governance', 'Delete a governance task', null);
op('GET', `${G}/tasks/:id/estimate`, 'estimateGovernanceTask', 'governance', 'Estimate what a governance task would cost', s.GovernanceEstimate, { errors: [409, 422] });
op('POST', `${G}/tasks/:id/run`, 'runGovernanceTask', 'governance', 'Run a governance task', s.Run, { status: created, body: governanceRunCreate, bodyOptional: true, description: 'It costs money on your AI connection.' });
op('GET', `${G}/runs`, 'listGovernanceRuns', 'governance', 'List governance runs', z.array(s.Run), { query: r.pagingQuery });
op('GET', `${G}/runs/:id`, 'getGovernanceRun', 'governance', 'Get a governance run and its trace', s.RunDetail);
op('POST', `${G}/runs/:id/cancel`, 'cancelGovernanceRun', 'governance', 'Cancel a governance run', s.Run);
op('POST', `${G}/findings/query`, 'queryGovernanceFindings', 'governance', 'Find governance findings', s.GovernanceFindingPage, { body: governanceFindingQuery, bodyOptional: true });
op('POST', `${G}/findings/:id/accept`, 'applyGovernanceFinding', 'governance', 'Apply a governance finding, which changes the model', s.GovernanceFinding, { body: findingAccept, bodyOptional: true });
op('POST', `${G}/findings/:id/reject`, 'deleteGovernanceFinding', 'governance', 'Delete a governance finding', s.GovernanceFinding, { body: findingReject, bodyOptional: true });

// ----------------------------------------------------------------
tag = 'Agent worker';
const A = '/api/agent/orgs/:org/runs/:run';
op('POST', '/api/agent/claim', 'claimRun', 'agent', 'Claim the next queued run', s.AgentClaim, { errors: [503] });
operations.at(-1)!.responses[204] = null;
op('GET', A, 'getClaimedRun', 'agent', 'Get everything a run needs', s.AgentRun, { errors: [409] });
op('GET', `${A}/objects/:obj`, 'getRunObject', 'agent', 'Get an object the run checks', s.AgentObject, { errors: [409] });
op('GET', `${A}/diagrams/:diagram`, 'getRunDiagram', 'agent', 'Get a diagram the run checks', s.AgentDiagram, { errors: [409] });
op('GET', `${A}/other-objects/:obj`, 'getRunOtherObject', 'agent', 'Get another object', s.AgentOtherObject, { errors: [409] });
op('GET', `${A}/other-diagrams/:diagram`, 'getRunOtherDiagram', 'agent', 'Get another diagram', s.AgentDiagramDescription, { errors: [409] });
op('GET', `${A}/search`, 'searchRunObjects', 'agent', 'Find objects by name', s.AgentSearch, { query: r.searchQuery, errors: [409] });
op('POST', `${A}/sources/:source/token`, 'getRunSourceToken', 'agent', 'Get an access token for a source', s.AgentToken, { body: r.agentTokenInput, bodyOptional: true });
op('POST', `${A}/findings`, 'proposeFinding', 'agent', 'Propose a finding', s.AgentFindingResult, { body: z.union([r.agentReviewFinding, r.agentGovernanceFinding]) });
op('POST', `${A}/steps`, 'recordRunSteps', 'agent', 'Record the run\'s trace and cost', s.AgentStop, { body: r.agentSteps });
op('POST', `${A}/objects/:obj/done`, 'finishRunObject', 'agent', 'Finish with an object', s.Ok, { body: r.agentItemDone });
op('POST', `${A}/diagrams/:diagram/done`, 'finishRunDiagram', 'agent', 'Finish with a diagram', s.Ok, { body: r.agentItemDone });
op('POST', `${A}/finish`, 'finishRun', 'agent', 'Finish the run', s.Ok, { body: r.agentFinish });

// ----------------------------------------------------------------
tag = 'System';
op('GET', '/api/health', 'getHealth', 'public', 'Check that the API is up', s.Health);
op('GET', '/api/oauth/client.json', 'getClientMetadata', 'public', 'Get what Flow tells sources about itself', s.ClientMetadata, { errors: [404], description: 'For the sign-in servers of sources that accept a client metadata document. It needs Flow to be reached over https.' });

function o2<T extends z.ZodRawShape>(shape: T) { return z.object(shape); }

// Opening a connector object's diagram answers 201 when it created one.
operations.find((x) => x.id === 'explodeConnector')!.responses[201] = s.ExplodeResult;

export { operations };

/** Every refusal an operation can give: those all of its kind share, and its own. */
export function errorsOf(x: Operation): number[] {
  const out = new Set(x.errors ?? []);
  const writes = x.method !== 'GET' && x.who !== 'public' && !/\/query$|\/counts$|\/recent$|\/reach$/.test(x.path);
  if (x.query || x.body) out.add(400);
  if (x.who !== 'public') out.add(401);
  // The agent worker's account is refused everywhere but on its own routes.
  if (x.who !== 'public') out.add(403);
  if (x.path.includes(':')) out.add(404);
  if (writes) for (const e of [409, 422]) out.add(e);
  return [...out].sort((a, b) => a - b);
}

export const operationFor = (method: string, path: string | undefined): Operation | undefined => operations.find((x) => x.method === method && x.path === path);
