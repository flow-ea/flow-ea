import { z } from 'zod';
import { catalogueTypeFilter } from './query.js';

/**
 * Reviews against sources (14.5 to 14.25, 15.9): an agent compares objects with what other systems
 * say about them, through MCP servers an Administrator registers, and proposes findings that people
 * accept or reject. Nothing here changes the model by itself.
 */

// ---- AI connection (15.9)

/** Anthropic's own endpoint. Server-side fallbacks are asked for only here, since a gateway may refuse them. */
export const ANTHROPIC_URL = 'https://api.anthropic.com';
export const DEFAULT_AI_MODEL = 'claude-opus-5-5';
/** Prices per million tokens of the default model, in US dollars, used until an Administrator sets others. */
export const DEFAULT_AI_PRICES = { input: 4, output: 20 } as const;
/** A bearer token is how Anthropic's API and SDK send a key. Some gateways want an x-api-key header instead. */
export const AI_AUTH_STYLES = ['bearer', 'x-api-key'] as const;
export type AiAuthStyle = (typeof AI_AUTH_STYLES)[number];

const httpUrl = z.string().trim().max(500).url('Enter a web address').refine((v) => /^https?:\/\//i.test(v), 'Enter an http or https address');
const price = z.number().min(0).max(10_000);

export const aiSettingsInput = z.object({
  url: httpUrl,
  model: z.string().trim().min(1, 'Enter a model').max(200),
  token: z.string().trim().max(5000).optional(),
  authStyle: z.enum(AI_AUTH_STYLES).default('bearer'),
  inputPrice: price.default(DEFAULT_AI_PRICES.input),
  outputPrice: price.default(DEFAULT_AI_PRICES.output),
}).strict();

/**
 * Asks the endpoint for its models (15.9). With a key, the address and key are the form's, saved or not.
 * Without one, the saved key is used, and only at the saved address, so it is never sent anywhere new.
 */
export const aiModelsInput = z.object({
  url: httpUrl.optional(),
  token: z.string().trim().max(5000).optional(),
  authStyle: z.enum(AI_AUTH_STYLES).optional(),
}).strict();

/** A model the endpoint offers: its id, which is what is saved, and the name it gives it. */
export interface AiModel { id: string; name: string }

export interface AiSettings {
  url: string; model: string; authStyle: AiAuthStyle; inputPrice: number; outputPrice: number;
  tokenSet: boolean; updatedAt: string;
}

/** The cost of a model call in US dollars, from the prices per million tokens. */
export const costOf = (usage: { input: number; output: number }, prices: { inputPrice: number; outputPrice: number }): number =>
  (usage.input * prices.inputPrice + usage.output * prices.outputPrice) / 1_000_000;

// ---- Reviews on or off, and the monthly limit (14.5, 14.13)

export const reviewSettingsInput = z.object({
  enabled: z.boolean(),
  monthlyLimit: z.number().min(0).max(1_000_000).nullable(),
}).strict();

export interface ReviewSettings {
  enabled: boolean;
  monthlyLimit: number | null;
  /** Spent on review runs since the start of this calendar month, in US dollars. */
  spentThisMonth: number;
  aiConnected: boolean;
  limitReached: boolean;
}

// ---- Sources (14.6 to 14.9, 14.12)

export const SOURCE_STATUSES = ['untested', 'connected', 'failing', 'paused'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

/**
 * How a source is signed in to (14.6, 14.26): each person with their own account, the organisation with a
 * client registered for it (client credentials), or not at all, for a server that needs no sign-in.
 */
export const SIGN_INS = ['person', 'organisation', 'none'] as const;
export type SignIn = (typeof SIGN_INS)[number];

export const sourceInput = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100),
  url: httpUrl,
  signIn: z.enum(SIGN_INS).default('person'),
  /** The client registered with the source for Flow. Without one, Flow registers itself where the source allows. */
  clientId: z.string().trim().max(500).optional(),
  clientSecret: z.string().trim().max(5000).optional(),
  /** Removes the entered client, so that Flow registers itself. */
  clearClient: z.boolean().optional(),
  /** What to ask for when signing in, separated by spaces. Empty asks for what the source offers. */
  scope: z.string().trim().max(1000).default(''),
  allowPrivate: z.boolean().default(false),
  guidance: z.string().max(20_000).default(''),
  allowedTools: z.array(z.string().max(200)).max(500).default([]),
  paused: z.boolean().default(false),
}).strict();
export type SourceInput = z.input<typeof sourceInput>;

export interface SourceTool { name: string; description: string; readOnly: boolean }
export interface SourceLocator { objectTypeId: string; attributeKey: string | null; searchByName: boolean }
export interface Source {
  id: string; name: string; url: string; allowPrivate: boolean; guidance: string;
  signIn: SignIn; scope: string;
  /** The client Flow signs in as: entered by an Administrator, registered by Flow, or none yet. */
  client: { id: string; secretSet: boolean; registered: boolean } | null;
  /** The organisation's own sign-in, for a source signed in to as the organisation. */
  organisationConnection: { status: ConnectionStatus; message: string | null; refreshedAt: string | null } | null;
  tools: SourceTool[]; allowedTools: string[];
  status: SourceStatus; statusMessage: string | null; lastUsedAt: string | null; testedAt: string | null;
  locators: SourceLocator[];
  /** The reviews that use it, by name. */
  reviews: { id: string; name: string }[];
  /** The governance tasks that use it, by name (14.29). */
  tasks: { id: string; name: string }[];
}

// ---- Connections to sources (14.26)

export type ConnectionStatus = 'connected' | 'lapsed';
/** A source that each person signs in to, and whether I have. */
export interface MyConnection {
  sourceId: string; sourceName: string; paused: boolean;
  status: ConnectionStatus | 'not_connected'; message: string | null; connectedAt: string | null;
}
export const connectStart = z.object({
  /** Where in the web app to come back to once signed in. */
  returnTo: z.string().max(2000).regex(/^\/(?!\/)/, 'Return to a page of this site').optional(),
}).strict();
export const connectFinish = z.object({
  state: z.string().min(10).max(500),
  code: z.string().min(1).max(5000).optional(),
  error: z.string().max(200).optional(),
  errorDescription: z.string().max(2000).optional(),
}).strict();
/** The address people come back to after signing in to a source, under the deployment's public address. */
export const CONNECT_CALLBACK_PATH = '/connections/callback';
/** A source that a review needs and I have not connected to (14.14). */
export interface UnconnectedSource { id: string; name: string }

/** How a type's objects are found in a source (14.9): from an attribute, by searching for the name, or both. */
export const locatorInput = z.object({
  objectTypeId: z.string().uuid(),
  attributeKey: z.string().max(100).nullable(),
  searchByName: z.boolean(),
}).strict().refine((l) => l.attributeKey !== null || l.searchByName, { message: 'Choose an attribute, searching by name, or both' });
export const locatorsInput = z.object({ locators: z.array(locatorInput).max(500) }).strict();

/** Which source is authoritative for an attribute of a type (14.12). Null for status. */
export const authorityInput = z.object({
  objectTypeId: z.string().uuid(),
  attributeKey: z.string().max(100).nullable(),
  sourceId: z.string().uuid().nullable(),
}).strict();
export interface Authority { objectTypeId: string; attributeKey: string | null; sourceId: string }

// ---- Reviews (14.10, 14.11)

/** The kinds reviews against sources raise (14.16). */
export const REVIEW_FINDING_KINDS = ['missing_object', 'missing_relationship', 'attribute_mismatch', 'possibly_obsolete', 'link_to_confirm', 'conflict'] as const;
/** The kinds only governance tasks raise (14.31): about a diagram itself, or a problem with nothing to apply. */
export const DIAGRAM_FINDING_KINDS = ['diagram_obsolete', 'diagram_add_object', 'diagram_remove_object'] as const;
export const FINDING_KINDS = [...REVIEW_FINDING_KINDS, ...DIAGRAM_FINDING_KINDS, 'observation'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];
/** The kinds a review may be allowed to propose. Conflicts arise from findings that disagree, and links to confirm from any search. */
export const PROPOSABLE_KINDS = ['missing_object', 'missing_relationship', 'attribute_mismatch', 'possibly_obsolete'] as const;
export type ProposableKind = (typeof PROPOSABLE_KINDS)[number];
/** What a review is, apart from its name. A dry run (14.10) runs one of these without saving it. */
export const reviewDefinition = z.object({
  objectTypeIds: z.array(z.string().uuid()).min(1, 'Choose at least one type').max(100),
  sourceIds: z.array(z.string().uuid()).min(1, 'Choose at least one source').max(20),
  kinds: z.array(z.enum(PROPOSABLE_KINDS)).min(1, 'Choose at least one kind of finding'),
  /** The most one object's review may cost, in US dollars. */
  budget: z.number().min(0.01).max(100).default(0.5),
  instructions: z.string().trim().min(1, 'Say what to check').max(20_000),
}).strict();
export type ReviewDefinition = z.infer<typeof reviewDefinition>;

export const reviewInput = reviewDefinition.extend({
  name: z.string().trim().min(1, 'Enter a name').max(100),
}).strict();
export type ReviewInput = z.input<typeof reviewInput>;

export interface Review extends ReviewDefinition {
  id: string; name: string;
}

// ---- Runs (14.14, 14.15, 14.24)

export const MAX_OBJECTS_PER_RUN = 5000;
export const MAX_DRY_RUN_OBJECTS = 5;

/** Start a review: of chosen objects, or of a whole type. A dry run carries the definition instead of a saved review. */
export const runCreate = z.union([
  z.object({
    reviewId: z.string().uuid(),
    objectIds: z.array(z.string().uuid()).min(1).max(MAX_OBJECTS_PER_RUN).optional(),
    objectTypeId: z.string().uuid().optional(),
    /** Runs without the sources I have not connected to, rather than being asked to connect first (14.14). */
    withoutUnconnected: z.boolean().optional(),
  }).strict().refine((r) => !!r.objectIds !== !!r.objectTypeId, { message: 'Choose objects or a type' }),
  z.object({
    dryRun: z.literal(true),
    definition: reviewDefinition,
    objectIds: z.array(z.string().uuid()).min(1, 'Choose sample objects').max(MAX_DRY_RUN_OBJECTS),
    withoutUnconnected: z.boolean().optional(),
  }).strict(),
]);

/** What reviewing a whole type may cost, in US dollars (14.13, 14.15). */
export interface RunEstimate {
  objects: number; budget: number;
  /** Every object reviewed to its budget. */
  maxCost: number;
  /** From what the review's finished runs cost an object, when it has run before. */
  averagePerObject: number | null; estimatedCost: number | null;
  monthlyLimit: number | null; spentThisMonth: number;
}

export const RUN_STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled', 'stopped'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export interface RunProgress { total: number; reviewed: number; findings: number; unlocated: number }
export interface ReviewRun {
  id: string; workspaceId: string; reviewId: string | null; reviewName: string;
  /** Null only for runs that the withdrawn schedules (14.11) started. */
  requestedBy: { id: string; name: string } | null;
  /** A governance task's run (14.30), which reviews never list. Its review name is the task's. */
  governance: boolean;
  dryRun: boolean; status: RunStatus; progress: RunProgress;
  cost: number; inputTokens: number; outputTokens: number;
  error: string | null; unreachableSources: string[];
  createdAt: string; startedAt: string | null; finishedAt: string | null;
}
export const RUN_STEP_KINDS = ['object', 'model', 'tool', 'finding', 'note', 'error'] as const;
export interface RunStep { seq: number; at: string; kind: (typeof RUN_STEP_KINDS)[number]; objectId: string | null; diagramId: string | null; sourceName: string | null; detail: Record<string, unknown> }

// ---- Findings (14.16 to 14.22)

const uuid = z.string().uuid();
/** One end of a proposed relationship: the reviewed object, the object a finding proposes, or another existing object. */
const endRef = z.union([z.literal('subject'), z.literal('new'), uuid]);

/** A finding's proposed change, as stored once names are resolved to ids. The kind comes from the finding. */
export const proposal = {
  missing_object: z.object({
    objectTypeId: uuid, name: z.string().trim().min(1).max(500), attributes: z.record(z.unknown()).default({}),
    relationships: z.array(z.object({ relationshipTypeId: uuid, sourceId: endRef, targetId: endRef }).strict()).max(20).default([]),
  }).strict(),
  missing_relationship: z.object({ relationshipTypeId: uuid, sourceId: uuid, targetId: uuid }).strict(),
  /** attributeKey null means the status, whose value is a status id. */
  attribute_mismatch: z.object({ attributeKey: z.string().max(100).nullable(), value: z.unknown(), current: z.unknown().optional() }).strict(),
  /** A status to set, such as Retired. Without one, accepting archives the object. */
  possibly_obsolete: z.object({ statusId: uuid.nullable() }).strict(),
  link_to_confirm: z.object({
    sourceId: uuid, attributeKey: z.string().max(100),
    candidates: z.array(z.object({ label: z.string().max(500), value: z.string().max(2000), link: z.string().max(2000).nullable() }).strict()).min(2).max(10),
  }).strict(),
  conflict: z.object({
    attributeKey: z.string().max(100).nullable(),
    values: z.array(z.object({ value: z.unknown(), sourceIds: z.array(uuid) }).strict()).min(2),
    current: z.unknown().optional(),
  }).strict(),
  /** Delete the diagram, and what replaces it, if anything does (14.31). */
  diagram_obsolete: z.object({ supersededById: uuid.nullable() }).strict(),
  diagram_add_object: z.object({ objectId: uuid }).strict(),
  diagram_remove_object: z.object({ objectId: uuid }).strict(),
  /** A problem reported with nothing to apply. The topic names it in the same words each time, so that it is recognised. */
  observation: z.object({ topic: z.string().trim().min(1).max(200) }).strict(),
} satisfies Record<FindingKind, z.ZodTypeAny>;
export type Proposal<K extends FindingKind = FindingKind> = z.infer<(typeof proposal)[K]>;

/** What makes two findings about one object or diagram the same, so that sources agreeing add evidence to one (14.16) and a rejection is remembered (14.18). */
export function fingerprintOf(kind: FindingKind, objectId: string, p: Proposal): string {
  const stable = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
  switch (kind) {
    case 'missing_object': { const q = p as Proposal<'missing_object'>; return `${objectId}:object:${q.objectTypeId}:${q.name.trim().toLowerCase()}`; }
    case 'missing_relationship': { const q = p as Proposal<'missing_relationship'>; return `${objectId}:relationship:${q.relationshipTypeId}:${q.sourceId}:${q.targetId}`; }
    case 'attribute_mismatch': { const q = p as Proposal<'attribute_mismatch'>; return `${objectId}:attribute:${q.attributeKey ?? '$status'}:${stable(q.value)}`; }
    case 'possibly_obsolete': return `${objectId}:obsolete`;
    case 'link_to_confirm': { const q = p as Proposal<'link_to_confirm'>; return `${objectId}:link:${q.sourceId}`; }
    case 'conflict': { const q = p as Proposal<'conflict'>; return `${objectId}:conflict:${q.attributeKey ?? '$status'}`; }
    case 'diagram_obsolete': return `${objectId}:diagram-obsolete`;
    case 'diagram_add_object': return `${objectId}:diagram-add:${(p as Proposal<'diagram_add_object'>).objectId}`;
    case 'diagram_remove_object': return `${objectId}:diagram-remove:${(p as Proposal<'diagram_remove_object'>).objectId}`;
    case 'observation': return `${objectId}:observation:${(p as Proposal<'observation'>).topic.trim().toLowerCase()}`;
  }
}

export const FINDING_STATUSES = ['open', 'accepted', 'rejected', 'outdated', 'resolved'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
export interface Evidence {
  id: string; sourceId: string | null; sourceName: string; link: string | null;
  /** Kept only while the finding is open (14.16). */
  excerpt: string | null; readAt: string; confidence: number | null;
  /** Whose access read it (14.16): the person who started the run, the organisation, or no sign-in. Null before sign-ins. */
  readAs: SignIn | null; readBy: { id: string; name: string } | null;
}
export interface Finding {
  id: string; workspaceId: string; objectId: string; objectName: string; objectTypeId: string;
  reviewId: string | null; reviewName: string | null; runId: string | null;
  kind: FindingKind; summary: string; proposal: Proposal; confidence: number | null;
  status: FindingStatus; reason: string | null;
  /** How many sources agree, and whether one of them is authoritative for the attribute (14.12). */
  sourceCount: number; authoritativeSourceId: string | null;
  /** The person whose review found it, who alone can accept or reject it. Null for runs nobody started. */
  owner: { id: string; name: string } | null;
  evidence: Evidence[];
  createdAt: string; closedAt: string | null; closedBy: string | null;
}
/**
 * Narrows findings by the object each is about, as the catalogue's tree does (4.1, 4.2, 14.22):
 * exactly these types, and a type with its subtypes to the objects with one of these relationships.
 */
export const findingObjectFilter = catalogueTypeFilter;
export type FindingObjectFilter = z.infer<typeof findingObjectFilter>;

export const findingQuery = findingObjectFilter.extend({
  objectId: uuid.optional(),
  status: z.enum(FINDING_STATUSES).optional(),
  sourceId: uuid.optional(),
  reviewId: uuid.optional(),
  kind: z.string().max(40).optional(),
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
  /** Everyone's findings rather than my own: for Administrators only. */
  everyone: z.boolean().optional(),
}).strict();
export const findingCountsQuery = findingObjectFilter.extend({ everyone: z.boolean().optional() }).strict();
export type FindingQuery = z.infer<typeof findingQuery>;

export interface FindingCounts { bySource: { name: string; count: number }[]; byReview: { name: string; count: number }[]; byKind: { kind: FindingKind; count: number }[] }

/** Accepting a finding, changing what it proposes first if wanted (14.17), confirming a link (14.19) or resolving a conflict (14.20). */
export const findingAccept = z.object({
  /** Replaces the proposal's values: a name and attributes for a new object, or the value of an attribute. */
  name: z.string().trim().min(1).max(500).optional(),
  attributes: z.record(z.unknown()).optional(),
  value: z.unknown().optional(),
  statusId: uuid.nullish(),
  /** For a link to confirm, the candidate chosen. */
  candidate: z.number().int().min(0).optional(),
  /** For a conflict, the value chosen by its position, or keep what the object has. */
  choice: z.union([z.number().int().min(0), z.literal('keep')]).optional(),
}).strict();
export const findingReject = z.object({ reason: z.string().trim().max(1000).optional() }).strict();

// ---- What the agent sends (14.23): names rather than ids where a model is more reliable with them

export const agentEvidence = z.object({
  source: z.string().max(200),
  link: z.string().max(2000).nullable().optional(),
  excerpt: z.string().max(4000).nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
}).strict();
const agentEnd = z.string().max(200);
export const agentProposal = z.object({
  kind: z.enum([...PROPOSABLE_KINDS, 'link_to_confirm']),
  summary: z.string().trim().min(1).max(1000),
  confidence: z.number().min(0).max(1).optional(),
  evidence: z.array(agentEvidence).min(1).max(10),
  objectType: z.string().max(200).optional(),
  name: z.string().max(500).optional(),
  attributes: z.record(z.unknown()).optional(),
  relationships: z.array(z.object({ relationshipType: z.string().max(200), from: agentEnd, to: agentEnd }).strict()).max(20).optional(),
  relationshipType: z.string().max(200).optional(),
  from: agentEnd.optional(),
  to: agentEnd.optional(),
  attribute: z.string().max(200).optional(),
  value: z.unknown().optional(),
  status: z.string().max(200).nullable().optional(),
  source: z.string().max(200).optional(),
  candidates: z.array(z.object({ label: z.string().max(500), value: z.string().max(2000), link: z.string().max(2000).nullable().optional() }).strict()).max(10).optional(),
}).strict();
export type AgentProposal = z.infer<typeof agentProposal>;

// ---- Built-in templates: source guidance and review instructions, in a skill-like form

/** Markdown with a short header, so that it reads as a document and could become an Agent Skill. */
export interface Playbook { key: string; name: string; description: string; appliesTo: string; body: string }

export function parsePlaybook(key: string, text: string): Playbook {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  const header: Record<string, string> = {};
  for (const line of (m?.[1] ?? '').split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) header[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { key, name: header.name ?? key, description: header.description ?? '', appliesTo: header.applies_to ?? '', body: (m?.[2] ?? text).trim() };
}

const SOURCE_GUIDANCE_TEXT = {
  github: `---
name: GitHub
description: Repositories on GitHub, read through GitHub's MCP server
applies_to: source
---
A source of truth for what software does, not for who owns it or whether it is in use.

- Find the repository from the object's link. If you only have a name, search repositories by name and propose a link to confirm when more than one fits.
- Read the README first, then look for formal descriptions: OpenAPI or Swagger files (openapi.yaml, swagger.json), AsyncAPI files, .proto files, GraphQL schemas, and Kafka or queue topic configuration.
- An API the repository serves is something it provides. A client of another service (HTTP clients, generated SDKs, topic consumers, base URLs in configuration) is something it consumes.
- Recent commits show whether the code is alive. No commits for a long time, or an archived repository, may mean the object is obsolete.
- Quote file paths and line numbers in evidence, with a link to the file on the default branch.`,
  gitlab: `---
name: GitLab
description: Projects on GitLab, read through a GitLab MCP server
applies_to: source
---
A source of truth for what software does, not for who owns it or whether it is in use.

- Find the project from the object's link. If you only have a name, search projects by name and propose a link to confirm when more than one fits.
- Read the README first, then look for OpenAPI, AsyncAPI, .proto and GraphQL files, and topic configuration.
- An API the project serves is something it provides. A client of another service is something it consumes.
- Recent commits and pipelines show whether the code is alive. An archived project may mean the object is obsolete.
- Quote file paths in evidence, with a link to the file on the default branch.`,
  confluence: `---
name: Confluence
description: Pages in Confluence, read through an Atlassian MCP server
applies_to: source
---
Documentation written by people. Useful for purpose, owners and context, and often out of date.

- Find the object's page from its link, or search for its name, preferring pages in architecture or product spaces.
- Prefer pages updated recently. Say when a page is old, and lower your confidence.
- Owners, teams, lifecycle and descriptions often sit in a table at the top of a page.
- Quote the sentence or table row you rely on, with a link to the page.`,
  servicenow: `---
name: ServiceNow
description: Configuration items in ServiceNow's CMDB, read through a ServiceNow MCP server
applies_to: source
---
The record of what is in operation, who supports it and its lifecycle. Usually authoritative for those.

- Find the configuration item from the object's id or link, or search by name within the right class (for example cmdb_ci_appl or cmdb_ci_service).
- Operational status, install status and lifecycle fields say whether something is in use. Retired or decommissioned items may be obsolete in the model.
- Support group, managed by and owned by fields say who is responsible.
- Relationships between configuration items (depends on, runs on) may show missing relationships.
- Quote the field and its value, with a link to the record.`,
} as const;
export const SOURCE_GUIDANCE_TEMPLATES: Playbook[] = Object.entries(SOURCE_GUIDANCE_TEXT).map(([k, t]) => parsePlaybook(k, t));

const REVIEW_TEMPLATE_TEXT = {
  interfaces: `---
name: Interfaces from a repository
description: Checks the interfaces an application provides and consumes against its code
applies_to: review
---
Check the interfaces this object provides and consumes against its repository.

1. List the APIs, events and topics the code serves. Each should be an interface the object provides. Propose a missing object for each that the model lacks, joined to this object, and a missing relationship when the interface exists in the model but is not joined.
2. List the services, APIs and topics the code calls or listens to. Each should be an interface the object consumes. Search the model for it by name before proposing anything, and join to the existing one when you find it.
3. Do not propose an interface for a library, a database or a test double.
4. If the repository shows no sign of an interface the model says exists, mention it in the summary of another finding rather than proposing that it be removed.`,
  ownerLifecycle: `---
name: Owner and lifecycle from a CMDB
description: Checks owner, support and lifecycle against the configuration item
applies_to: review
---
Check this object's owner, support team and lifecycle against its configuration item.

1. Compare each attribute that holds an owner, team or lifecycle with the configuration item's fields. Propose an attribute mismatch for each that differs, with the value written as the attribute expects.
2. If the configuration item is retired or decommissioned, propose that the object is possibly obsolete, with a retired status if the object's type has one.
3. If no configuration item can be found, say so in a note rather than proposing anything.`,
} as const;
export const REVIEW_TEMPLATES: Playbook[] = Object.entries(REVIEW_TEMPLATE_TEXT).map(([k, t]) => parsePlaybook(k, t));
