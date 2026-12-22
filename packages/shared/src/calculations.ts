import { z } from 'zod';
import type { AttributeDef, AttributeType, RelationshipType, Status } from './metamodel.js';
import { endFits, familyAtEnd, type TypeNode } from './hierarchy.js';

/**
 * Calculated attributes (1.28). A type's calculated attribute follows a relationship type from each of its
 * objects and works a value out from the objects it reaches, such as the total value of the benefits an
 * initiative delivers. Results are worked out when read and never stored, so a calculated attribute has no
 * value among an object's attributes, and nothing may write one.
 */

export const CALCULATION_FUNCTIONS = ['count', 'sum', 'average', 'lowest', 'highest'] as const;
export type CalculationFunction = (typeof CALCULATION_FUNCTIONS)[number];

/** Which way a relationship type is followed: from its source, from its target, or from whichever end the object is at. */
export const CALCULATION_DIRECTIONS = ['outgoing', 'incoming', 'either'] as const;
export type CalculationDirection = (typeof CALCULATION_DIRECTIONS)[number];

/** A list of steps, so that longer paths (1.30) need no other shape. Only one step is allowed until then. */
const path = <T extends z.ZodTypeAny>(step: T) => z.array(step).length(1, 'Follow one relationship type');

export const calculationStep = z.object({
  relationshipTypeId: z.string().uuid(),
  direction: z.enum(CALCULATION_DIRECTIONS),
}).strict();
export type CalculationStep = z.infer<typeof calculationStep>;

export const calculationInput = z.object({
  path: path(calculationStep),
  function: z.enum(CALCULATION_FUNCTIONS),
  /** The attribute of the objects reached that is used. None for a count. */
  attributeId: z.string().uuid().nullable().default(null),
  /** Only objects with one of these statuses count. Empty means all of them. */
  statusIds: z.array(z.string().uuid()).max(500).default([]),
}).strict();
export type Calculation = z.infer<typeof calculationInput>;

/** The same in a metamodel file, where everything is named. */
export const calculationDocument = z.object({
  path: path(z.object({
    relationship: z.string().trim().min(1).max(200),
    source: z.string().trim().min(1).max(200),
    target: z.string().trim().min(1).max(200),
    direction: z.enum(CALCULATION_DIRECTIONS).describe('outgoing when the object is at the source, incoming when it is at the target, either for both'),
  }).strict()).describe('The relationship type followed, named with the types at its ends. One step'),
  function: z.enum(CALCULATION_FUNCTIONS),
  attribute: z.string().trim().min(1).max(200).optional().describe('The attribute of the objects reached to use. Left out for a count'),
  statuses: z.array(z.string().trim().min(1).max(200)).default([]).describe('Only objects with one of these statuses count. Left out, all do'),
}).strict().describe('What a calculated attribute works out (1.28)');
export type CalculationDocument = z.infer<typeof calculationDocument>;

/** As much of a metamodel as calculations need, so that a file can be checked by the same rules. */
export interface CalculationModel {
  root?: CalculationType | undefined;
  objectTypes: readonly CalculationType[];
  relationshipTypes: readonly Pick<RelationshipType, 'id' | 'name' | 'sourceTypeId' | 'targetTypeId'>[];
}
type CalculationType = TypeNode & {
  name: string;
  attributes: readonly Pick<AttributeDef, 'id' | 'name' | 'type'>[];
  statuses: readonly Pick<Status, 'id' | 'name'>[];
};

/** Attributes that hold a value of their own, which are the only ones a form, a filter or an import can use. */
export const storedAttributes = <A extends { type: AttributeType }>(attributes: readonly A[]): A[] => attributes.filter((a) => a.type !== 'calculated');

const typeOf = (m: CalculationModel, id: string) => (m.root?.id === id ? m.root : m.objectTypes.find((t) => t.id === id));

/** The types named at the ends a step leads to: one, or both when it goes either way. */
export function stepEnds(m: CalculationModel, step: CalculationStep): string[] {
  const r = m.relationshipTypes.find((x) => x.id === step.relationshipTypeId);
  if (!r) return [];
  if (step.direction === 'outgoing') return [r.targetTypeId];
  if (step.direction === 'incoming') return [r.sourceTypeId];
  return [...new Set([r.sourceTypeId, r.targetTypeId])];
}

/** The steps a type's objects can take. A relationship type that joins the type to itself can be followed each way, or either. */
export function calculationSteps(m: CalculationModel, ownerTypeId: string): CalculationStep[] {
  return m.relationshipTypes.flatMap((r) => {
    const out = endFits(m.objectTypes, ownerTypeId, r.sourceTypeId, r.id);
    const inward = endFits(m.objectTypes, ownerTypeId, r.targetTypeId, r.id);
    return CALCULATION_DIRECTIONS
      .filter((d) => (d === 'outgoing' ? out : d === 'incoming' ? inward : out && inward))
      .map((direction) => ({ relationshipTypeId: r.id, direction }));
  });
}

const FITTING: Record<CalculationFunction, readonly AttributeType[]> = {
  count: [], sum: ['number'], average: ['number'], lowest: ['number', 'date'], highest: ['number', 'date'],
};

/** The attributes of the objects reached that a function can use. Each must be one that every object reached has. */
export function calculationAttributes(m: CalculationModel, step: CalculationStep, fn: CalculationFunction) {
  const [first, ...others] = stepEnds(m, step).map((id) => typeOf(m, id)?.attributes ?? []);
  return (first ?? []).filter((a) => FITTING[fn].includes(a.type) && others.every((list) => list.some((x) => x.id === a.id)));
}

/** The statuses the objects reached can have, including those only a subtype has. */
export function calculationStatuses(m: CalculationModel, step: CalculationStep): { id: string; name: string }[] {
  const found = new Map<string, { id: string; name: string }>();
  for (const end of stepEnds(m, step)) {
    for (const typeId of familyAtEnd(m.objectTypes, end, step.relationshipTypeId)) {
      for (const s of typeOf(m, typeId)?.statuses ?? []) found.set(s.id, { id: s.id, name: s.name });
    }
  }
  return [...found.values()];
}

/** Why a calculation does not fit a type, or nothing if it does. */
export function calculationIssues(m: CalculationModel, ownerTypeId: string, c: Calculation): { field: string; message: string }[] {
  const issue = (message: string) => [{ field: 'calculation', message }];
  const owner = typeOf(m, ownerTypeId)?.name ?? 'This type';
  const step = c.path[0]!;
  const r = m.relationshipTypes.find((x) => x.id === step.relationshipTypeId);
  if (!r) return issue('Choose a relationship type to follow');
  if (!calculationSteps(m, ownerTypeId).some((s) => s.relationshipTypeId === r.id && s.direction === step.direction)) {
    return issue(`${owner} is not at that end of ${r.name}`);
  }
  if (c.function === 'count') {
    if (c.attributeId) return issue('A count uses no attribute');
  } else if (!c.attributeId) {
    return issue('Choose the attribute to use');
  } else if (!calculationAttributes(m, step, c.function).some((a) => a.id === c.attributeId)) {
    const kinds = FITTING[c.function].join(' or ');
    return issue(`The attribute must be a ${kinds} attribute of ${stepEnds(m, step).map((id) => typeOf(m, id)?.name).join(' and ')}`);
  }
  const statuses = calculationStatuses(m, step);
  if (c.statusIds.some((id) => !statuses.some((s) => s.id === id))) return issue('A status is not one the objects it reaches can have');
  return [];
}

/** What a result is: a number, with the unit of what it was worked out from, or a date. A count has no unit. */
export function calculationResult(m: { root?: { attributes: readonly AttributeDef[] } | undefined; objectTypes: readonly { attributes: readonly AttributeDef[] }[] }, c: Calculation): { type: 'number' | 'date'; unit: string | null } {
  const used = c.attributeId ? [...(m.root ? [m.root] : []), ...m.objectTypes].flatMap((t) => t.attributes).find((a) => a.id === c.attributeId) : undefined;
  return { type: used?.type === 'date' ? 'date' : 'number', unit: used?.unit ?? null };
}

// ---- Metamodel files

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A file's calculation with ids in place of names, or what it names that is not there. A status name stands for every status with it. */
export function calculationFromDocument(m: CalculationModel, d: CalculationDocument): { calculation: Calculation } | { problem: string } {
  const step = d.path[0]!;
  const nameOf = (id: string) => typeOf(m, id)?.name ?? '';
  const r = m.relationshipTypes.find((x) => same(x.name, step.relationship) && same(nameOf(x.sourceTypeId), step.source) && same(nameOf(x.targetTypeId), step.target));
  if (!r) return { problem: `there is no relationship type "${step.source} ${step.relationship} ${step.target}"` };
  const at: CalculationStep = { relationshipTypeId: r.id, direction: step.direction };
  let attributeId: string | null = null;
  if (d.attribute) {
    const name = d.attribute;
    const found = stepEnds(m, at).flatMap((id) => typeOf(m, id)?.attributes ?? []).find((a) => same(a.name, name));
    if (!found) return { problem: `${stepEnds(m, at).map(nameOf).join(' and ')} has no attribute "${name}"` };
    attributeId = found.id;
  }
  const statuses = calculationStatuses(m, at);
  const missing = d.statuses.find((n) => !statuses.some((s) => same(s.name, n)));
  if (missing) return { problem: `${stepEnds(m, at).map(nameOf).join(' and ')} has no status "${missing}"` };
  return { calculation: { path: [at], function: d.function, attributeId, statusIds: statuses.filter((s) => d.statuses.some((n) => same(n, s.name))).map((s) => s.id) } };
}

export function calculationToDocument(m: CalculationModel, c: Calculation): CalculationDocument {
  const step = c.path[0]!;
  const r = m.relationshipTypes.find((x) => x.id === step.relationshipTypeId)!;
  const attribute = c.attributeId ? stepEnds(m, step).flatMap((id) => typeOf(m, id)?.attributes ?? []).find((a) => a.id === c.attributeId)?.name : undefined;
  const statuses = calculationStatuses(m, step).filter((s) => c.statusIds.includes(s.id)).map((s) => s.name);
  return {
    path: [{ relationship: r.name, source: typeOf(m, r.sourceTypeId)!.name, target: typeOf(m, r.targetTypeId)!.name, direction: step.direction }],
    function: c.function,
    ...(attribute ? { attribute } : {}),
    statuses: [...new Set(statuses)],
  };
}

/** Whether two files' calculations are the same, with names matched as importing matches them. */
export function sameCalculation(a: CalculationDocument | undefined, b: CalculationDocument | undefined): boolean {
  const key = (c: CalculationDocument | undefined) => (c ? JSON.stringify([
    c.path.map((s) => [s.relationship, s.source, s.target, s.direction].map((x) => x.trim().toLowerCase())),
    c.function, (c.attribute ?? '').trim().toLowerCase(), [...new Set(c.statuses.map((s) => s.trim().toLowerCase()))].sort(),
  ]) : null);
  return key(a) === key(b);
}

// ---- What the API answers

/** One calculated attribute's result for an object (2.20). */
export interface CalculatedValue {
  attributeId: string; key: string; name: string; function: CalculationFunction;
  type: 'number' | 'date'; unit: string | null;
  /** Null when there is nothing to work it out from. */
  value: number | string | null;
  /** How many objects it was worked out from, including those with no value. */
  objects: number;
  /** How many of them have no value. */
  missing: number;
}
export interface CalculationItem {
  id: string; name: string; objectTypeId: string; statusId: string | null; value: number | string | null;
  /** Other objects with this calculation that count this one too, the first few by name. */
  alsoCountedBy: { id: string; name: string }[];
  alsoCountedByTotal: number;
}
export interface CalculationBreakdown { total: number; items: CalculationItem[] }
