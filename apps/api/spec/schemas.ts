import {
  AI_AUTH_STYLES, ATTRIBUTE_TYPES, CALCULATION_FUNCTIONS, calculationInput, CARDINALITIES, diagramOp, diagramSettings, DIRECTIONS, FINDING_KINDS, FINDING_STATUSES, LAYOUTS, LINE_STYLES, metamodelDocument,
  objectLink, proposal, RENDERERS, reviewDefinition, ROLES, RUN_STATUSES, RUN_STEP_KINDS, shareView, SHAPES, SIGN_INS, SOURCE_STATUSES, taskScope,
} from '@flow-ea/shared';
import { z, type ZodTypeAny } from 'zod';

/**
 * What the API answers and what events carry (13.9, 18.13). Requests are the schemas the API checks them against, in
 * src/requests.ts and packages/shared, but nothing in the API checks its answers, so they are described here, and
 * every API test checks what it receives against them (conformance.ts).
 */

export const id = z.string().uuid();
export const time = z.string().datetime({ offset: true });
const count = z.number().int();
const o = z.object;
const list = z.array;
const role = z.enum(ROLES);
const attributes = z.record(z.unknown()).describe('Values by attribute key, for the attributes the type defines');

export const NamedItem = o({ id, name: z.string() });

export const ERROR_CODES = {
  invalid_request: 'The request itself is wrong: a missing or unknown field, a wrong type, or a body too large. `fields` names what',
  unauthenticated: 'There is no access token, or it is not valid or has expired',
  forbidden: 'Your roles do not allow this',
  sso_required: 'Your organisation requires people with your email address to sign in through the company',
  reauthentication_required: 'Your password must have been entered within the last five minutes',
  organisation_exists: 'This instance already has its one organisation',
  not_found: 'The item does not exist, or you are not a member of the organisation it is in',
  conflict: 'The change conflicts with what is there: a name already used, an item in use, or a `version` that is out of date',
  validation_failed: 'The request is well formed but breaks a rule, usually one your metamodel sets. `fields` names each problem',
  live_read_only: 'The workspace is Live, which changes only by promotion. `editingWorkspaceId` is where to make the change',
  model_read_only: 'An Administrator has made the model read-only',
  subject_taken: 'The object is already the subject of another diagram, named by `diagramId`',
  sharing_disabled: 'An Administrator has turned share links off',
  sso_unavailable: 'No company sign-in is connected to this instance',
  not_connected: 'Nobody has signed in to the source yet',
  sign_in_lapsed: 'The sign-in to the source has ended, and someone must connect again',
  sign_in_unknown: 'That sign-in to a source was not started here, or took too long',
  sources_not_connected: 'You have not connected to some of the sources this needs, listed in `sources`',
  finding_refused: 'The finding cannot be applied as it stands',
  run_not_running: 'The run the agent worker is acting for has ended',
  accounts_failed: 'The sign-in service refused to make or change an account',
  accounts_unavailable: 'This instance cannot make accounts',
  model_library_unreachable: 'The library of ready-made metamodels could not be read',
  unavailable: 'This server cannot do that',
  internal_error: 'Something went wrong in Flow',
} as const;

export const FieldError = o({ field: z.string(), message: z.string() });
export const Problem = o({
  error: z.enum(Object.keys(ERROR_CODES) as [keyof typeof ERROR_CODES]).describe('A code for programs to act on'),
  message: z.string().describe('The reason, in English, for people'),
  fields: list(FieldError).optional().describe('What is wrong with each field'),
  editingWorkspaceId: id.nullable().optional().describe('With `live_read_only`'),
  diagramId: id.optional().describe('With `subject_taken`'),
  sources: list(NamedItem).optional().describe('With `sources_not_connected`'),
});

// ---- People and organisations

export const Health = o({ status: z.literal('ok'), version: z.string(), embedded: z.boolean().optional().describe('Set on a trial, which runs on a database kept in memory') });
export const User = o({ id, email: z.string(), name: z.string(), language: z.string().nullable() });
export const Me = o({
  user: User,
  organisations: list(o({ id, name: z.string(), roles: list(role), modelReadOnly: z.boolean(), companySignInRequired: z.boolean() })),
  canCreateOrganisation: z.boolean(),
  companySignIn: o({ name: z.string() }).nullable(),
});
export const Organisation = o({ id, name: z.string(), roles: list(role).describe('Your roles') });
export const Member = o({
  id, email: z.string(), name: z.string(), roles: list(role), signedIn: z.boolean(),
  lastSignIn: z.enum(['password', 'sso']).nullable(), companyOnly: z.boolean().describe('Whether they can sign in only through the company'),
});
export const MemberAdded = Member.extend({ oneTimePassword: z.string().optional().describe('Shown this once and never stored') });
export const SsoSettings = o({
  connected: z.boolean(), name: z.string().nullable(), joinRole: z.enum(['viewer', 'architect']).nullable(), domains: list(z.string()), suggestions: list(z.string()),
});
export const SsoImpact = list(o({ id, email: z.string(), name: z.string(), roles: list(role), lastSignIn: z.enum(['password', 'sso']).nullable() }));
export const Announcement = o({ enabled: z.boolean(), text: z.string(), updatedAt: time.nullable() });
export const Enabled = o({ enabled: z.boolean() });
export const ReadOnly = o({ readOnly: z.boolean() });

export const Workspace = o({
  id, name: z.string(), live: z.boolean().describe('Whether it is Live, which is read-only'), editing: z.boolean().describe('Whether it is the editing workspace, whose initiatives are promoted to Live'), empty: z.boolean(),
});
export const ContentCounts = o({ objects: count, relationships: count, diagrams: count, domains: count });
export const WorkspaceCopy = NamedItem.extend({ copied: ContentCounts });
export const LiveSettings = o({ liveWorkspaceId: id.nullable(), editingWorkspaceId: id.nullable() });
export const LiveMarked = o({ liveWorkspaceId: id, editingWorkspaceId: id, editingWorkspaceName: z.string(), copied: ContentCounts.nullable() });

// ---- Metamodel

const ownAttribute = {
  id, key: z.string().describe('What an object\'s `attributes` holds its value under'), name: z.string(), type: z.enum(ATTRIBUTE_TYPES), required: z.boolean(), unique: z.boolean(),
  defaultValue: z.unknown(), options: list(z.string()), targetObjectTypeId: id.nullable(), position: count,
  unit: z.string().nullable().describe('What a number is counted in, such as £. A label only'),
  calculation: calculationInput.nullable().describe('What a `calculated` attribute works out, following a relationship type from each object. Such an attribute never appears in an object\'s `attributes`, and cannot be written'),
};
export const Attribute = o({ ...ownAttribute, inheritedFrom: id.nullable().optional().describe('The ancestor that defines it, if the type does not itself') });
export const Status = o({ id, name: z.string(), colour: z.string(), position: count, inheritedFrom: id.nullable().optional() });
export const ConnectorSetting = o({ providerRelationshipTypeId: id, consumerRelationshipTypeId: id });
const objectTypeOwn = {
  id, name: z.string(), pluralName: z.string(), description: z.string(), icon: z.string(), colour: z.string(), shape: z.enum(SHAPES),
  parentTypeId: id.nullable(), hotkey: z.string().nullable(), connector: ConnectorSetting.nullable(), carriesChange: z.boolean(),
};
export const ObjectTypeCreated = o(objectTypeOwn);
export const ObjectType = o({
  ...objectTypeOwn, rootTypeId: id.nullable(), rootExcludes: list(id).describe('The root\'s attributes and relationship types it has switched off'),
  attributes: list(Attribute).describe('Its own and those it inherits'), statuses: list(Status).describe('Its own, or those it inherits'),
});
const relationshipTypeOwn = {
  id, name: z.string(), inverseName: z.string(), description: z.string(), sourceTypeId: id, targetTypeId: id,
  direction: z.enum(DIRECTIONS), cardinality: z.enum(CARDINALITIES), lineStyle: z.enum(LINE_STYLES),
  containment: z.boolean(), dataModel: z.boolean(), bundle: z.boolean(),
};
export const RelationshipTypeCreated = o(relationshipTypeOwn);
export const RelationshipType = o({ ...relationshipTypeOwn, attributes: list(Attribute) });
export const DiagramType = o({
  id, name: z.string(), description: z.string(), renderer: z.enum(RENDERERS), defaultLayout: z.enum(LAYOUTS), showLegend: z.boolean(), objectTypeIds: list(id),
});
export const Metamodel = o({
  revision: count.describe('Goes up by one with each change to the metamodel'), leanix: z.boolean(),
  root: ObjectType, objectTypes: list(ObjectType), relationshipTypes: list(RelationshipType), diagramTypes: list(DiagramType),
});
// Changing a type answers with its database row, named differently from the metamodel above (TD19 in docs/tech-debt.md).
export const ObjectTypeRow = o({
  id, org_id: id, name: z.string(), plural_name: z.string(), description: z.string(), icon: z.string(), colour: z.string(), shape: z.enum(SHAPES),
  parent_type_id: id.nullable(), hotkey: z.string().nullable(), connector_provider_type_id: id.nullable(), connector_consumer_type_id: id.nullable(),
  carries_change: z.boolean(), is_root: z.boolean(), created_at: time,
});
export const ObjectTypeUpdated = ObjectTypeRow.extend({ connector: ConnectorSetting.nullable() });
export const RelationshipTypeRow = o({
  id, org_id: id, name: z.string(), inverse_name: z.string(), description: z.string(), source_type_id: id, target_type_id: id,
  direction: z.enum(DIRECTIONS), cardinality: z.enum(CARDINALITIES), line_style: z.enum(LINE_STYLES),
  containment: z.boolean(), data_model: z.boolean(), bundle: z.boolean(), created_at: time,
});
export const DiagramTypeRow = o({
  id, org_id: id, name: z.string(), description: z.string(), renderer: z.enum(RENDERERS), default_layout: z.enum(LAYOUTS), show_legend: z.boolean(), created_at: time,
  objectTypeIds: list(id).optional(),
});
export const MergeCandidates = list(o({
  id, name: z.string(), type: z.enum(ATTRIBUTE_TYPES), options: list(z.string()), targetObjectTypeId: id.nullable(), unique: z.boolean(), unit: z.string().nullable(),
  objectTypeId: id, objectTypeName: z.string(), values: count.describe('How many objects hold a value for it'),
}));
export const RootItemImpact = o({
  kind: z.enum(['attribute', 'relationship_type']), values: count, relationships: list(o({ id, label: z.string(), workspaceName: z.string() })), relationshipCount: count,
});
const metamodelChanges = {
  changes: list(o({
    kind: z.enum(['root', 'objectType', 'attribute', 'status', 'relationshipType', 'diagramType']), action: z.enum(['add', 'update']), name: z.string(),
    owner: z.string().optional(), source: z.string().optional(), target: z.string().optional(), fields: list(z.string()).describe('The settings an update changes'),
  })),
  unchanged: count,
};
export const MetamodelImportPreview = o({
  ...metamodelChanges, problem: o({ message: z.string(), fields: list(FieldError) }).nullable().describe('Why importing it would be refused'),
  after: Metamodel.nullable().describe('The metamodel as it would be'),
});
export const MetamodelImported = o({
  created: o({ objectTypes: count, relationshipTypes: count, diagramTypes: count }), ...metamodelChanges, correlationId: id.describe('Shared by every event of this import'),
});
export const ModelLibrary = o({
  enabled: z.boolean(),
  models: list(o({ name: z.string(), title: z.string(), summary: z.string(), objectTypes: count, relationshipTypes: count, diagramTypes: count })),
});
export const ModelLibraryFile = o({ name: z.string(), title: z.string(), format: z.enum(['json', 'yaml']), content: z.string() });

// ---- Model

const object = {
  id, workspaceId: id, objectTypeId: id, statusId: id.nullable(), name: z.string(), parentId: id.nullable(), domainId: id.nullable(),
  links: list(objectLink), attributes, version: count.describe('Send it back to change the object'), createdAt: time, updatedAt: time,
};
export const FlowObject = o(object);
const relationship = {
  id, workspaceId: id, relationshipTypeId: id, sourceId: id, targetId: id, label: z.string().nullable().describe('Its own label on diagrams, in place of its type\'s name'),
  attributes, version: count.describe('Send it back to change the relationship'), createdAt: time, updatedAt: time,
};
export const Relationship = o(relationship);
export const ObjectSaved = o({ ...object, createdRelationship: Relationship.optional().describe('The relationship made along with it, by nesting it or by `relateTo`') });
const unavailable = z.enum(['on_diagram', 'not_allowed']).nullable().describe('Why the diagram asked about cannot take it');
export const ObjectPage = o({ total: count, items: list(o({ ...object, childCount: count, unavailable: unavailable.optional() })) });
export const RecentObjects = o({ total: count, items: list(o({ ...object, changedBy: NamedItem.nullable(), unavailable })) });
export const RelationshipPage = o({ total: count, items: list(o({ ...relationship, sourceName: z.string(), targetName: z.string(), sourceTypeId: id, targetTypeId: id })) });
const typedItem = { id, name: z.string(), objectTypeId: id };
export const TypedObject = o(typedItem);
const direction = z.enum(['outgoing', 'incoming']);
/** A relationship's id, or for one derived through a connector object, a key made from several ids. */
const derivedId = z.string().describe('The relationship\'s id, or a key of Flow\'s own if it is derived through a connector object');
const derived = z.boolean().optional().describe('Set when it runs through a connector object, such as an interface');
export const CalculatedValues = list(o({
  attributeId: id, key: z.string(), name: z.string(), function: z.enum(CALCULATION_FUNCTIONS), type: z.enum(['number', 'date']), unit: z.string().nullable(),
  value: z.union([z.number(), z.string()]).nullable().describe('A number, or a date as YYYY-MM-DD. Null when there is nothing to work it out from'),
  objects: count.describe('How many related objects it was worked out from, including those with no value'),
  missing: count.describe('How many of them have no value. The result leaves them out'),
}));
export const CalculationBreakdown = o({
  total: count, items: list(o({
    id, name: z.string(), objectTypeId: id, statusId: id.nullable(), value: z.union([z.number(), z.string()]).nullable(),
    alsoCountedBy: list(NamedItem).describe('Other objects with this calculation that count this one too, the first five by name'),
    alsoCountedByTotal: count,
  })),
});
export const Dependencies = list(o({
  relationshipTypeId: id, direction, count, derived,
  items: list(o({ relationshipId: derivedId, attributes, version: count, object: TypedObject, via: TypedObject.optional() })),
}));
export const RollUp = list(o({
  derived: z.literal(true), relationshipTypeId: id, direction, count, other: TypedObject,
  originals: list(o({ relationshipId: derivedId, childId: id, childName: z.string() })),
}));
export const Neighbours = o({
  object: FlowObject, objects: list(FlowObject), total: count,
  relationships: list(Relationship.partial().extend({ id: derivedId, relationshipTypeId: id, sourceId: id, targetId: id, attributes, version: count, viaObjectId: id.optional(), derived })),
});
export const Reach = o({
  object: NamedItem, total: count, truncated: z.boolean(),
  groups: list(o({ objectTypeId: id, count, items: list(o({ id, name: z.string(), statusId: id.nullable(), hops: count, via: derivedId, from: id })) })),
});
export const DomainImpact = o({
  object: NamedItem,
  relationships: list(o({ id, label: z.string(), crossesDomains: z.boolean(), otherDomain: z.string().nullable() })),
  diagrams: list(o({ id, name: z.string(), domain: z.string().nullable() })),
});
export const ObjectImpact = o({
  object: NamedItem, children: list(NamedItem), relationships: list(o({ id, label: z.string() })),
  diagrams: list(o({ id, name: z.string(), placed: z.boolean(), subject: z.boolean() })),
  references: list(o({ id, kind: z.string(), attribute: z.string(), name: z.string() })),
});
export const ROUTES = ['ui', 'canvas', 'api', 'import', 'duplicate', 'promotion', 'copy', 'agent'] as const;
export const History = list(o({
  id: z.string(), action: z.enum(['created', 'updated', 'archived', 'restored', 'deleted']), route: z.enum(ROUTES), occurredAt: time, actor: NamedItem,
  before: z.record(z.unknown()).nullable(), after: z.record(z.unknown()).nullable(),
}));
export const DrillResult = o({
  id: id.nullable().describe('The diagram, or null when there is a choice to make first'), created: z.boolean(), choices: list(NamedItem), chosen: id.nullable(),
});
export const SubjectPreview = o({ children: count, neighbours: list(o({ objectTypeId: id, count })), leftOut: count });
export const TakenOut = o({ object: FlowObject, archivedRelationships: count });
export const Updated = o({ updated: count });
export const Added = o({ added: count });
export const RelationshipOptions = list(o({ relationshipTypeId: id, label: z.string(), sourceId: id, targetId: id }));
export const ConnectorLine = o({ id, objectId: id, sourceId: id, targetId: id });
export const ConnectorCreated = o({ object: FlowObject, relationships: list(Relationship), line: ConnectorLine });
export const ArchivePage = o({
  total: count,
  items: list(o({
    id, kind: z.enum(['object', 'relationship']), rootId: id, label: z.string(), typeName: z.string(), archivedAt: time, archivedBy: z.string().nullable(),
    relationships: count, diagrams: count,
  })),
});
export const SearchResults = o({
  objects: list(o({ id, name: z.string(), typeName: z.string() })), relationships: list(o({ id, sourceId: id, name: z.string() })),
  diagrams: list(NamedItem), metamodel: list(o({ id, kind: z.string(), name: z.string() })),
});
const diagramCard = o({ id, name: z.string(), pinned: z.boolean(), views: count, edits: count, updatedAt: time, typeName: z.string() });
const editedObject = o({ id, name: z.string(), objectTypeId: id, edits: count, updatedAt: time });
export const Overview = o({
  counts: o({ objects: count, relationships: count, diagrams: count }), byType: list(o({ objectTypeId: id, count })),
  pinned: list(diagramCard), recent: list(diagramCard), mostViewed: list(diagramCard), mostEdited: list(diagramCard),
  recentObjects: list(editedObject), mostEditedObjects: list(editedObject), health: o({ unconnected: count }),
});
export const DomainSummary = NamedItem.extend({ objects: count, diagrams: count });
export const SavedView = o({ id, kind: z.enum(['objects', 'relationships']), name: z.string(), filter: z.record(z.unknown()), createdBy: id.nullable() });

// ---- Initiatives and promotion

const modelKind = z.enum(['object', 'relationship', 'diagram']);
export const Initiative = o({ id, name: z.string(), objectTypeId: id, statusId: id.nullable(), diagrams: list(NamedItem), lastPromotedAt: time.nullable() });
export const ChangeItem = o({
  kind: modelKind, id, liveId: id.nullable(), label: z.string(), typeName: z.string(), change: z.enum(['new', 'changed', 'archived']),
  fields: list(o({ label: z.string(), live: z.string().nullable(), editing: z.string().nullable() })), changedBy: z.string().nullable(), changedAt: time.nullable(), diagramId: id.nullable(),
});
export const ChangeList = o({ items: list(ChangeItem), truncated: z.boolean().describe('More differ than are listed') });
export const Promotion = o({ id, promotedAt: time, promotedBy: z.string().nullable(), correlationId: id.describe('Shared by every event of this promotion'), items: list(ChangeItem) });
export const ScopeItems = list(o({
  kind: modelKind, id, label: z.string(), typeName: z.string(), initiative: z.boolean(), drawnOn: list(NamedItem),
  added: o({ itemId: id, by: z.string().nullable(), at: time }).nullable(), between: z.boolean(),
}));

// ---- Diagrams

export const DiagramSettings = diagramSettings;
export const DiagramOp = diagramOp;
const diagram = {
  id, workspaceId: id, diagramTypeId: id, subjectObjectId: id.nullable(), domainId: id.nullable(), name: z.string(), description: z.string(), settings: DiagramSettings,
  pinned: z.boolean(), version: count, views: count, edits: count, createdAt: time, updatedAt: time,
};
export const Diagram = o(diagram);
export const DiagramCreated = o({
  ...diagram, subjectLeftOut: count.optional().describe('How many of the subject\'s neighbours did not fit'), hierarchyLeftOut: count.optional().describe('How many objects of the hierarchy did not fit'),
});
export const DiagramListItem = o({ ...diagram, typeName: z.string(), subjectName: z.string().nullable(), contributors: list(z.string()) });
export const DiagramPage = o({ items: list(DiagramListItem), total: count });
export const DiagramContent = o({
  diagram: Diagram, subject: FlowObject.nullable(), subjectChildren: list(id), parentDiagram: o({ id, name: z.string(), subjectName: z.string() }).nullable(),
  boundaryMembers: z.record(list(id)).describe('For each boundary with a rule, the objects it holds'),
  drill: list(o({ objectId: id, children: count, diagramId: id.nullable() })),
  elements: list(o({ objectId: id, x: z.number(), y: z.number(), width: z.number(), height: z.number() })).describe('Where each object is drawn'),
  objects: list(FlowObject), relationships: list(Relationship), connectors: list(ConnectorLine), connectorObjects: list(FlowObject),
});
export const OpsApplied = o({
  version: count.describe('The diagram\'s version after the batch'), inverse: list(DiagramOp).describe('The operations that undo it'),
  addedRelationships: list(Relationship), addedConnectors: list(ConnectorLine), connectorObjects: list(FlowObject),
});
export const SubjectUpdate = o({
  ops: list(DiagramOp), objects: list(FlowObject),
  status: o({ missingChildren: count, missingNeighbours: count, notChildren: count, leftOut: count }), leftOut: count,
});
export const DiagramRelated = o({
  objects: list(FlowObject), relationships: list(Relationship), truncated: z.boolean(), connectors: list(ConnectorLine), connectorObjects: list(FlowObject),
});
export const ConnectorOptions = o({
  directions: list(o({
    providerId: id, consumerId: id,
    choices: list(o({ ownerTypeId: id, creatableTypeIds: list(id), consumerRelationshipTypeId: id, consumerConnectorIsSource: z.boolean() })),
    existing: list(o({ line: ConnectorLine, object: FlowObject, shown: z.boolean() })), available: list(FlowObject),
  })),
});
export const ConnectorEnds = o({ object: FlowObject, lines: list(ConnectorLine), objects: list(FlowObject) });
export const ExplodeResult = o({ id: id.nullable(), created: z.boolean(), diagramTypeId: id.optional() });
const matrixAxis = o({
  items: list(TypedObject.extend({
    depth: count.optional().describe('Its level in the axis\'s hierarchy, 0 at the top. This and the next three are absent when the axis is a flat list'),
    children: count.optional(),
    expanded: z.boolean().optional().describe('Whether its children follow it. If it has children and is not expanded, its cells also count what is beneath it'),
    locked: z.boolean().optional().describe('Held open because the name filter found something beneath it'),
  })),
  total: count,
  levels: count.optional().describe('How many levels the hierarchy has'),
});
const matrixEnd = z.enum(['row', 'column']).describe('Which of the two is the relationship\'s source');
export const Matrix = o({
  rows: matrixAxis, columns: matrixAxis,
  cellAttribute: o({ id, key: z.string(), name: z.string(), type: z.enum(ATTRIBUTE_TYPES), options: list(z.string()), unit: z.string().nullable() }).nullable()
    .describe('The relationship attribute whose value the cells show (3.44), chosen in the diagram\'s `matrix.cellAttributeId`. Null shows a dot, as does a chosen attribute while the matrix shows more than one relationship type'),
  options: list(o({ relationshipTypeId: id, label: z.string(), from: z.enum(['row', 'column']), derived })),
  cells: list(o({
    relationshipId: derivedId, relationshipTypeId: id, rowId: id, columnId: id, from: matrixEnd, viaObjectId: id.optional(), viaName: z.string().optional(),
    value: z.unknown().optional().describe('The relationship\'s value of `cellAttribute`, as stored. Absent when there is no cell attribute or the relationship has no value'),
    valueName: z.string().optional().describe('For a user or reference attribute, the name of the member or object the value names, if there still is one'),
  })),
  gathered: list(o({ relationshipTypeId: id, rowId: id, columnId: id, from: matrixEnd, count })).describe('Relationships held beneath a collapsed parent, counted by type. They are not in `cells`'),
});
export const MatrixCell = o({
  total: count,
  items: list(o({
    relationshipId: derivedId, relationshipTypeId: id, from: matrixEnd, row: o({ id, name: z.string() }), column: o({ id, name: z.string() }), viaObjectId: id.optional(), viaName: z.string().optional(),
  })),
});
const shareLink = {
  id, diagramId: id, limitToDiagram: z.boolean(), view: shareView.nullable(),
  showPeople: z.boolean().describe('Whether a matrix\'s cells show people\'s names to viewers (11.7). When false, a cell whose `cellAttribute` is a user attribute shows no value'),
  createdBy: id.nullable(), createdByName: z.string().nullable(), createdAt: time };
export const ShareLink = o(shareLink);
export const ShareLinkCreated = o({ ...shareLink, token: z.string().describe('The link is `/s/<token>`. Shown this once, and stored only as a hash') });
export const ShareLanding = o({ diagramId: id, limitToDiagram: z.boolean(), view: shareView.nullable(), workspaceName: z.string() });

// ---- Files

export const MetamodelDocument = metamodelDocument;
const exported = {
  schemaVersion: z.literal(1), exportedAt: time, metamodel: MetamodelDocument,
  objects: list(o({
    ref: id, type: z.string(), name: z.string(), status: z.string().nullable(), domain: z.string().nullable(), parent: id.nullable(), attributes, links: list(objectLink), version: count, updatedAt: time,
  })),
  relationships: list(o({
    ref: id, type: z.string(), source: id, target: id, label: z.string().nullable(), attributes, version: count,
  })),
  diagrams: list(o({
    ref: id, name: z.string(), description: z.string(), diagramType: z.string(), subject: id.nullable(), domain: z.string().nullable(), settings: DiagramSettings,
    elements: list(o({ object: id, x: z.number(), y: z.number(), width: z.number(), height: z.number() })), relationships: list(id),
  })),
};
export const DiagramExport = o({ kind: z.literal('flow-ea.diagram'), ...exported });
export const WorkspaceExport = o({ kind: z.literal('flow-ea.workspace'), workspace: z.string(), domains: list(z.string()), ...exported });

const importCounts = o({ created: count, updated: count, unchanged: count, rejected: count });
const importJob = {
  id, filename: z.string(), format: z.enum(['csv', 'json', 'yaml', 'leanix']), status: z.enum(['uploaded', 'queued', 'running', 'done', 'failed']), dryRun: z.boolean(),
  options: z.record(z.unknown()).describe('The options it was last run with'),
  report: o({
    dryRun: z.boolean(), objects: importCounts, relationships: importCounts, domainsCreated: list(z.string()), rejections: list(o({ row: z.string(), reason: z.string() })),
    rejectionsTotal: count, correlationId: id.describe('Shared by every event of this import'), seconds: z.number(),
  }).nullable(),
  error: z.string().nullable(), createdAt: time, finishedAt: time.nullable(), hasFile: z.boolean().describe('Whether the file is still held, so that the import can be run'),
};
export const ImportJob = o(importJob);
export const ImportUploaded = o({
  ...importJob, columns: list(z.string()).describe('A CSV file\'s headings'), preview: list(list(z.string())).describe('A CSV file\'s first rows'), rowCount: count,
  objects: count.optional(), relationships: count.optional(),
});
export const LeanixSettings = o({ url: z.string(), workspace: z.string(), tokenSet: z.boolean(), updatedAt: time });
export const LeanixConnection = o({ settings: LeanixSettings.nullable() });
export const LeanixTest = o({ factSheets: count });
export const LeanixImportStatus = o({
  missingTypes: list(z.string()), missingAttributes: list(o({ type: z.string(), attribute: z.string() })), configured: z.boolean(), canAddAttributes: z.boolean(),
  url: z.string().nullable(), workspace: z.string().nullable(),
});
const leanixGroup = o({ id: z.string(), label: z.string(), items: list(o({ id: z.string(), label: z.string(), ends: list(z.string()).optional() })) });
export const LeanixPreview = o({
  url: z.string(), workspace: z.string(), readAt: time, objectGroups: list(leanixGroup), relationshipGroups: list(leanixGroup), unmapped: list(o({ label: z.string(), count })),
});

// ---- AI, sources and reviews

export const AiSettings = o({
  url: z.string(), model: z.string(), authStyle: z.enum(AI_AUTH_STYLES), inputPrice: z.number(), outputPrice: z.number(), tokenSet: z.boolean(), updatedAt: time,
});
export const AiConnection = o({ settings: AiSettings.nullable() });
export const AiTest = o({ model: z.string() });
export const AiModels = o({ models: list(o({ id: z.string(), name: z.string() })) });
export const ReviewSettings = o({
  enabled: z.boolean(), monthlyLimit: z.number().nullable(), spentThisMonth: z.number().describe('In US dollars'), aiConnected: z.boolean(), limitReached: z.boolean(),
});
const connectionStatus = z.enum(['connected', 'lapsed']);
export const Source = o({
  id, name: z.string(), url: z.string(), allowPrivate: z.boolean(), guidance: z.string(), signIn: z.enum(SIGN_INS), scope: z.string(),
  client: o({ id: z.string(), secretSet: z.boolean(), registered: z.boolean() }).nullable(),
  organisationConnection: o({ status: connectionStatus, message: z.string().nullable(), refreshedAt: time.nullable() }).nullable(),
  tools: list(o({ name: z.string(), description: z.string(), readOnly: z.boolean() })), allowedTools: list(z.string()),
  status: z.enum(SOURCE_STATUSES), statusMessage: z.string().nullable(), lastUsedAt: time.nullable(), testedAt: time.nullable(),
  locators: list(o({ objectTypeId: id, attributeKey: z.string().nullable(), searchByName: z.boolean() })), reviews: list(NamedItem), tasks: list(NamedItem),
});
/** Everyone but an Administrator sees a source's name and status alone. */
export const SourceListItem = Source.partial().extend({ id, name: z.string(), status: z.enum(SOURCE_STATUSES) });
export const SourceConnection = o({
  sourceId: id, sourceName: z.string(), paused: z.boolean(), status: z.enum(['connected', 'lapsed', 'not_connected']), message: z.string().nullable(), connectedAt: time.nullable(),
});
export const SignInStarted = o({ url: z.string().describe('The source\'s sign-in page, to open in a browser') });
export const SignInFinished = o({ sourceId: id, sourceName: z.string(), returnTo: z.string().nullable() });
export const ClientMetadata = o({
  client_id: z.string(), client_name: z.string(), redirect_uris: list(z.string()), grant_types: list(z.string()), response_types: list(z.string()), token_endpoint_auth_method: z.string(),
});
export const Authorities = list(o({ objectTypeId: id, attributeKey: z.string().nullable().describe('Null for the status'), sourceId: id }));
export const Review = reviewDefinition.extend({ id, name: z.string() });
export const RunEstimate = o({
  objects: count, budget: z.number(), maxCost: z.number(), averagePerObject: z.number().nullable(), estimatedCost: z.number().nullable(), monthlyLimit: z.number().nullable(), spentThisMonth: z.number(),
});
const run = {
  id, workspaceId: id, reviewId: id.nullable(), reviewName: z.string(), requestedBy: NamedItem.nullable(), governance: z.boolean(), dryRun: z.boolean(), status: z.enum(RUN_STATUSES),
  progress: o({ total: count, reviewed: count, findings: count, unlocated: count }), cost: z.number().describe('In US dollars'), inputTokens: count, outputTokens: count,
  error: z.string().nullable(), unreachableSources: list(z.string()), createdAt: time, startedAt: time.nullable(), finishedAt: time.nullable(),
};
export const Run = o(run);
const runDefinition = o({
  id: id.optional(), name: z.string().optional(), kinds: list(z.enum(FINDING_KINDS)), budget: z.number(), sourceIds: list(id), instructions: z.string(), objectTypeIds: list(id),
});
/** The trace is left out for people who may see only their run's progress. */
export const RunDetail = o({
  ...run, definition: runDefinition.optional(), objects: list(NamedItem).optional(), diagrams: list(NamedItem).optional(),
  steps: list(o({ seq: count, at: time, kind: z.enum(RUN_STEP_KINDS), objectId: id.nullable(), diagramId: id.nullable(), sourceName: z.string().nullable(), detail: z.record(z.unknown()) })).optional(),
  dryFindings: list(z.record(z.unknown())).optional().describe('What a dry run would have raised'),
});
export const Proposal = z.union([
  proposal.missing_object, proposal.missing_relationship, proposal.possibly_obsolete, proposal.link_to_confirm, proposal.conflict,
  proposal.diagram_obsolete, proposal.diagram_add_object, proposal.observation, proposal.attribute_mismatch,
]).describe('The change proposed, whose shape depends on the finding\'s `kind`');
const finding = {
  id, workspaceId: id, runId: id.nullable(), kind: z.enum(FINDING_KINDS), summary: z.string(), proposal: Proposal, confidence: z.number().nullable(),
  status: z.enum(FINDING_STATUSES), reason: z.string().nullable(), sourceCount: count, authoritativeSourceId: id.nullable(), owner: NamedItem.nullable(),
  evidence: list(o({
    id, sourceId: id.nullable(), sourceName: z.string(), link: z.string().nullable(), excerpt: z.string().nullable(), readAt: time, confidence: z.number().nullable(),
    readAs: z.enum(SIGN_INS).nullable(), readBy: NamedItem.nullable(),
  })),
  createdAt: time, closedAt: time.nullable(), closedBy: z.string().nullable(),
};
export const Finding = o({ ...finding, objectId: id, objectName: z.string(), objectTypeId: id, reviewId: id.nullable(), reviewName: z.string().nullable() });
const named = list(o({ name: z.string(), count }));
export const FindingCounts = o({ total: count, bySource: named, byReview: named, byKind: list(o({ kind: z.enum(FINDING_KINDS), count })) });

// ---- Governance

export const GovernanceTask = o({
  id, name: z.string(), instructions: z.string(), scope: taskScope, sourceIds: list(id), budget: z.number(), chosen: list(NamedItem), createdBy: z.string().nullable(), updatedAt: time,
  lastRun: o({ id, status: z.enum(RUN_STATUSES), createdAt: time }).nullable(), openFindings: count,
});
export const GovernanceEstimate = o({
  covered: count, items: count, budget: z.number(), maxCost: z.number(), averagePerItem: z.number().nullable(), estimatedCost: z.number().nullable(),
  monthlyLimit: z.number().nullable(), spentThisMonth: z.number(),
});
export const GovernanceFinding = o({
  ...finding, objectId: id.nullable(), objectName: z.string().nullable(), objectTypeId: id.nullable(), diagramId: id.nullable(), diagramName: z.string().nullable(),
  taskId: id.nullable(), taskName: z.string().nullable(),
});
export const GovernanceFindingPage = o({ items: list(GovernanceFinding), total: count });

// ---- The agent worker

export const AgentClaim = o({ runId: id, orgId: id });
const earlierFindings = list(o({ kind: z.string(), summary: z.string(), status: z.string(), reason: z.string().nullable(), topic: z.string().nullable().optional() }));
export const AgentRun = o({
  run: o({
    id, workspaceId: id, reviewName: z.string(), dryRun: z.boolean(), definition: runDefinition, objectIds: list(id), governance: z.boolean(), diagramIds: list(id),
  }),
  ai: o({ url: z.string(), model: z.string(), authStyle: z.enum(AI_AUTH_STYLES), token: z.string(), inputPrice: z.number(), outputPrice: z.number() }),
  sources: list(o({ id, name: z.string(), url: z.string(), signIn: z.enum(SIGN_INS), allowPrivate: z.boolean(), guidance: z.string(), allowedTools: list(z.string()), paused: z.boolean() })),
  metamodel: Metamodel,
});
export const AgentObject = o({
  object: o({
    id, name: z.string(), type: z.string(), typeId: id, status: z.string().nullable(), statuses: list(z.string()),
    attributes: list(o({ key: z.string(), name: z.string(), type: z.enum(ATTRIBUTE_TYPES), options: list(z.string()), value: z.unknown() })),
  }),
  relationships: list(o({ relationshipType: z.string(), otherId: id, otherName: z.string(), otherType: z.string(), derived: z.boolean() })),
  locators: list(o({ sourceId: id, sourceName: z.string(), attributeKey: z.string().nullable(), value: z.unknown(), searchByName: z.boolean() })),
  findings: earlierFindings, createdAt: time.optional(), updatedAt: time.optional(), diagrams: list(NamedItem).optional(),
});
export const AgentDiagramDescription = o({
  id, name: z.string(), description: z.string(), type: z.string(), drawnAs: z.string(), shows: z.unknown(), subject: z.unknown(), createdAt: time, updatedAt: time,
  views: count, edits: count, pinned: z.boolean(), contributors: list(z.string()), objectCount: count,
  objects: list(o({ id, name: z.string(), type: z.string(), status: z.string().nullable(), updatedAt: time })),
  relationships: list(o({ from: z.string(), relationship: z.string(), to: z.string() })), archivedSince: list(z.string()),
  similar: list(o({ id, name: z.string(), type: z.string(), updatedAt: time, views: count, sharedObjects: count, objects: count })),
});
export const AgentDiagram = o({ diagram: AgentDiagramDescription, findings: earlierFindings });
export const AgentOtherObject = o({
  id, name: z.string(), type: z.string(), attributes: z.record(z.unknown()), status: z.string().nullable(), updatedAt: time,
  relationships: list(o({ relationship: z.string(), to: z.string(), id })),
});
export const AgentSearch = list(o({ id, name: z.string(), type: z.string() }));
export const AgentToken = o({ token: z.string().nullable(), signIn: z.enum(SIGN_INS) });
export const AgentFindingResult = o({ outcome: z.enum(['stored', 'merged', 'suppressed', 'conflict', 'refused']), findingId: id.optional(), message: z.string() });
export const AgentStop = o({ stop: z.boolean(), reason: z.string().nullable() });
export const Ok = o({ ok: z.literal(true) });

