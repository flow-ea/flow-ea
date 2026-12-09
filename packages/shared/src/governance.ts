import { z } from 'zod';
import { catalogueTypeFilter } from './query.js';
import {
  agentEvidence, parsePlaybook, DIAGRAM_FINDING_KINDS, FINDING_STATUSES, PROPOSABLE_KINDS,
  type Finding, type FindingKind, type Playbook, type ReviewRun,
} from './reviews.js';

/**
 * Governance tasks (14.27 to 14.33): checks that people holding the governance role write in plain words,
 * and an agent carries out on objects or diagrams, with the AI connection (15.9), the agent worker and, if
 * wanted, the sources that reviews use. What it finds belongs to everyone who governs, not to whoever ran it.
 */

const uuid = z.string().uuid();

/** The most objects or diagrams one run checks. A task covering more starts with those it checked longest ago. */
export const MAX_ITEMS_PER_TASK_RUN = 5000;
/** The most objects or diagrams a task can name one by one. */
export const MAX_CHOSEN_ITEMS = 1000;

// ---- What a task applies to (14.28)

const chosen = (what: string) => z.array(uuid).min(1, `Choose at least one ${what}`);
export const taskScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all_objects') }).strict(),
  /** Objects of these types and their subtypes. */
  z.object({ kind: z.literal('object_types'), ids: chosen('type').max(500) }).strict(),
  z.object({ kind: z.literal('objects'), ids: chosen('object').max(MAX_CHOSEN_ITEMS) }).strict(),
  z.object({ kind: z.literal('all_diagrams') }).strict(),
  z.object({ kind: z.literal('diagram_types'), ids: chosen('diagram type').max(500) }).strict(),
  z.object({ kind: z.literal('diagrams'), ids: chosen('diagram').max(MAX_CHOSEN_ITEMS) }).strict(),
]);
export type TaskScope = z.infer<typeof taskScope>;
export type TaskScopeKind = TaskScope['kind'];
export const TASK_SCOPE_KINDS = ['all_objects', 'object_types', 'objects', 'all_diagrams', 'diagram_types', 'diagrams'] as const satisfies readonly TaskScopeKind[];

/** Whether a task checks objects one by one, or diagrams one by one. */
export type TaskTarget = 'object' | 'diagram';
export const targetOf = (kind: TaskScopeKind): TaskTarget => (kind === 'all_objects' || kind === 'object_types' || kind === 'objects' ? 'object' : 'diagram');

/** The kinds of finding a task may raise (14.31). Only a check of a diagram can propose changes to diagrams. */
export const governanceKinds = (target: TaskTarget): FindingKind[] =>
  [...PROPOSABLE_KINDS, ...(target === 'diagram' ? DIAGRAM_FINDING_KINDS : []), 'observation'];
export const GOVERNANCE_FINDING_KINDS = governanceKinds('diagram');

// ---- Tasks (14.28)

export const governanceTaskInput = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100),
  instructions: z.string().trim().min(1, 'Say what to check').max(20_000),
  scope: taskScope,
  /** Sources the agent may read while checking (14.29). Without any, it has the model alone. */
  sourceIds: z.array(uuid).max(20).default([]).transform((ids) => [...new Set(ids)]),
  /** The most that checking one object or diagram may cost, in US dollars. */
  budget: z.number().min(0.01).max(100).default(0.5),
}).strict();
export type GovernanceTaskInput = z.input<typeof governanceTaskInput>;

export interface GovernanceTask {
  id: string; name: string; instructions: string; scope: TaskScope; sourceIds: string[]; budget: number;
  /** For chosen objects or diagrams, the names of those still there. */
  chosen: { id: string; name: string }[];
  createdBy: string | null; updatedAt: string;
  lastRun: { id: string; status: ReviewRun['status']; createdAt: string } | null;
  openFindings: number;
}

// ---- Runs (14.30)

export const governanceRunCreate = z.object({
  /** Runs without the sources I have not connected to, rather than being asked to connect first (14.14). */
  withoutUnconnected: z.boolean().optional(),
}).strict();

/** What running a task may cost, in US dollars, shown before it starts. */
export interface GovernanceEstimate {
  /** How many objects or diagrams the task covers now, and how many of them one run checks. */
  covered: number; items: number; budget: number; maxCost: number;
  averagePerItem: number | null; estimatedCost: number | null;
  monthlyLimit: number | null; spentThisMonth: number;
}

// ---- Findings (14.31 to 14.33)

/** A finding of a governance task. It is about an object, a diagram, or an object as a diagram shows it. */
export interface GovernanceFinding extends Omit<Finding, 'objectId' | 'objectName' | 'objectTypeId' | 'reviewId' | 'reviewName'> {
  objectId: string | null; objectName: string | null; objectTypeId: string | null;
  /** The diagram checked. The id is null once it has been deleted, and the name is kept. */
  diagramId: string | null; diagramName: string | null;
  taskId: string | null; taskName: string | null;
}

export const governanceFindingFilter = catalogueTypeFilter.extend({
  taskId: uuid.optional(),
  kind: z.string().max(40).optional(),
  status: z.enum(FINDING_STATUSES).default('open'),
}).strict();
export const governanceFindingQuery = governanceFindingFilter.extend({
  limit: z.number().int().min(1).max(500).default(50),
  offset: z.number().int().min(0).default(0),
}).strict();
export type GovernanceFindingQuery = z.infer<typeof governanceFindingQuery>;
export interface GovernanceFindings { items: GovernanceFinding[]; total: number }

// ---- What the agent sends while carrying out a task

const ref = z.string().max(200);
export const governanceProposal = z.object({
  kind: z.enum([...PROPOSABLE_KINDS, ...DIAGRAM_FINDING_KINDS, 'observation']),
  summary: z.string().trim().min(1).max(1000),
  confidence: z.number().min(0).max(1).optional(),
  evidence: z.array(agentEvidence).max(10).default([]),
  /** When a diagram is checked, which object on it this is about, by id or exact name. */
  object: ref.optional(),
  objectType: ref.optional(),
  name: z.string().max(500).optional(),
  attributes: z.record(z.unknown()).optional(),
  relationships: z.array(z.object({ relationshipType: ref, from: ref, to: ref }).strict()).max(20).optional(),
  relationshipType: ref.optional(),
  from: ref.optional(),
  to: ref.optional(),
  attribute: ref.optional(),
  value: z.unknown().optional(),
  status: ref.nullable().optional(),
  /** For a diagram that should go, the id of the one that replaces it. */
  supersededBy: ref.nullable().optional(),
  topic: ref.optional(),
}).strict();
export type GovernanceProposal = z.infer<typeof governanceProposal>;

// ---- Built-in templates (14.28)

const TASK_TEMPLATE_TEXT = {
  staleDiagrams: `---
name: Diagrams that have had their day
description: Looks for diagrams that are out of date, superseded or no longer useful
applies_to: diagram
---
Decide whether this diagram is still relevant, current and useful, or should be deleted.

1. Look at when it was last edited and how often it is opened. Age alone is not a reason to delete a diagram: one that still matches the model can be old and right.
2. Look at what it shows. Objects that have been archived or retired since, or a plan whose dates have passed, mean its information may have been superseded.
3. Look at the other diagrams that show much of the same. If one is newer and covers what this one says, name it as what replaces this one.
4. If nothing on it is current, or another diagram replaces it, propose that it is obsolete, saying why in a sentence someone who has not opened it can judge.
5. If it is worth keeping but shows something out of date, propose taking that object off it, or adding the object that replaced it.
6. If you cannot tell, report an observation rather than proposing that it be deleted.`,
  completeness: `---
name: Complete and clear descriptions
description: Checks that objects are described well enough to be understood
applies_to: object
---
Check that this object is described well enough for someone new to understand what it is and why it exists.

1. Report an observation if an attribute that describes it, or names its owner, is empty or only repeats its name.
2. Report an observation if its name is an abbreviation that nothing explains.
3. Do not propose values you have no evidence for.`,
  connected: `---
name: Objects joined to nothing
description: Finds objects with no relationships, and on no diagram
applies_to: object
---
Check whether this object is part of the architecture or has been left behind.

1. If it has relationships, finish without raising anything.
2. If it has none, search the model for objects its name or attributes mention, and propose a missing relationship where the evidence is clear.
3. If it has no relationships, is on no diagram and nothing in the model mentions it, propose that it is possibly obsolete.`,
} as const;
export const TASK_TEMPLATES: Playbook[] = Object.entries(TASK_TEMPLATE_TEXT).map(([k, t]) => parsePlaybook(k, t));
