import type { RelationshipType } from './metamodel.js';

/**
 * A type as inheritance sees it. A type with no parent inherits from the root type (1.23), named by
 * rootTypeId, which is not itself in the list. rootExcludes holds the root's attributes and
 * relationship types this type has switched off (1.24); its subtypes lose them too.
 */
export interface TypeNode { id: string; parentTypeId: string | null; rootTypeId?: string | null; rootExcludes?: readonly string[] }

/** The type and its ancestors through parents, nearest first, without the root. */
function chainOf(types: readonly TypeNode[], typeId: string, byId = new Map(types.map((t) => [t.id, t]))): string[] {
  const out: string[] = [];
  for (let at: string | null | undefined = typeId; at && !out.includes(at); at = byId.get(at)?.parentTypeId) out.push(at);
  return out;
}

/** The type followed by its ancestors, nearest first, ending with the root type. Tolerates a broken chain rather than looping. */
export function lineageOf(types: readonly TypeNode[], typeId: string): string[] {
  const byId = new Map(types.map((t) => [t.id, t]));
  const out = chainOf(types, typeId, byId);
  const top = byId.get(out.at(-1)!);
  if (top && !top.parentTypeId && top.rootTypeId && !out.includes(top.rootTypeId)) out.push(top.rootTypeId);
  return out;
}

/** The type and everything specialising it. The root's family is every type. */
export function familyOf(types: readonly TypeNode[], typeId: string): string[] {
  const out = [typeId];
  for (let i = 0; i < out.length; i++) {
    for (const t of types) {
      if ((t.parentTypeId === out[i] || (!t.parentTypeId && t.rootTypeId === out[i])) && !out.includes(t.id)) out.push(t.id);
    }
  }
  return out;
}

export const isKindOf = (types: readonly TypeNode[], typeId: string, ancestorId: string): boolean =>
  lineageOf(types, typeId).includes(ancestorId);

/** The top of a type's hierarchy below the root, which sets the scope for comparing names (2.10). */
export const rootOf = (types: readonly TypeNode[], typeId: string): string => chainOf(types, typeId).at(-1)!;

/** The root's attributes and relationship types that a type has switched off, or inherited switched off (1.24). */
export function rootExclusionsOf(types: readonly TypeNode[], typeId: string): Set<string> {
  const byId = new Map(types.map((t) => [t.id, t]));
  return new Set(chainOf(types, typeId, byId).flatMap((id) => byId.get(id)?.rootExcludes ?? []));
}

/**
 * Whether an object of this type can stand at a relationship type's end that names endTypeId: the end
 * is the type or one of its ancestors, and if the end is the root, the type has not switched the
 * relationship type off (1.24). Every check of a relationship's ends goes through this.
 */
export function endFits(types: readonly TypeNode[], objectTypeId: string, endTypeId: string, relationshipTypeId: string): boolean {
  const byId = new Map(types.map((t) => [t.id, t]));
  const chain = chainOf(types, objectTypeId, byId);
  if (chain.includes(endTypeId)) return true;
  if (!lineageOf(types, objectTypeId).includes(endTypeId)) return false;
  return !chain.some((id) => byId.get(id)?.rootExcludes?.includes(relationshipTypeId));
}

/** The types whose objects can stand at a relationship type's end that names endTypeId. */
export const familyAtEnd = (types: readonly TypeNode[], endTypeId: string, relationshipTypeId: string): string[] =>
  familyOf(types, endTypeId).filter((id) => endFits(types, id, endTypeId, relationshipTypeId));

/** Whether a relationship needs a ticked object type at one end or at both (4.3). */
export type EndMatch = 'either' | 'both';

/**
 * How a relationship type fares against exactly these object types (4.3): none of its relationships
 * can qualify, all of them do, or some, depending on the types of the objects at their ends.
 * Subtypes can stand at either end of a type defined on their parent.
 */
export function relationshipTypeReach(
  types: readonly TypeNode[],
  r: Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId'>,
  ticked: ReadonlySet<string>,
  match: EndMatch,
): 'none' | 'some' | 'all' {
  const end = (typeId: string) => {
    const family = familyAtEnd(types, typeId, r.id).filter((id) => types.some((t) => t.id === id));
    const n = family.filter((id) => ticked.has(id)).length;
    return n === 0 ? 'none' : n === family.length ? 'all' : 'some';
  };
  const source = end(r.sourceTypeId);
  const target = end(r.targetTypeId);
  if (match === 'both') return source === 'none' || target === 'none' ? 'none' : source === 'all' && target === 'all' ? 'all' : 'some';
  return source === 'all' || target === 'all' ? 'all' : source === 'none' && target === 'none' ? 'none' : 'some';
}

type Ends = Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId' | 'containment'>;
type ContainmentModel = { objectTypes: readonly TypeNode[]; relationshipTypes: readonly Ends[] };

export interface ContainmentChoice { relationshipTypeId: string; parentIsSource: boolean }

/**
 * The relationship types that let a parent type contain a child type (1.7): those with containment
 * on that join the two, in whichever direction they run, so the drag says which is the parent.
 * Subtypes inherit from both ends.
 */
export function containmentOptions(m: ContainmentModel, parentTypeId: string, childTypeId: string): ContainmentChoice[] {
  const fits = (typeId: string, end: string, t: Ends) => endFits(m.objectTypes, typeId, end, t.id);
  return m.relationshipTypes.flatMap((t): ContainmentChoice[] => {
    if (!t.containment) return [];
    if (fits(parentTypeId, t.sourceTypeId, t) && fits(childTypeId, t.targetTypeId, t)) return [{ relationshipTypeId: t.id, parentIsSource: true }];
    if (fits(childTypeId, t.sourceTypeId, t) && fits(parentTypeId, t.targetTypeId, t)) return [{ relationshipTypeId: t.id, parentIsSource: false }];
    return [];
  });
}

export const canContain = (m: ContainmentModel, parentTypeId: string, childTypeId: string): boolean =>
  containmentOptions(m, parentTypeId, childTypeId).length > 0;

/** The types whose objects may contain objects of this type. */
export function containerTypeIds(m: ContainmentModel, childTypeId: string): string[] {
  const fits = (end: string, t: Ends) => endFits(m.objectTypes, childTypeId, end, t.id);
  const found = m.relationshipTypes.flatMap((t) => {
    if (!t.containment) return [];
    return [...(fits(t.targetTypeId, t) ? [t.sourceTypeId] : []), ...(fits(t.sourceTypeId, t) ? [t.targetTypeId] : [])];
  });
  return [...new Set(found)];
}

/** The relationship types a person must choose between when nesting, or none if there is nothing to ask (2.5). */
export function containmentChoices(m: ContainmentModel, parentTypeId: string, childTypeId: string): ContainmentChoice[] {
  const options = containmentOptions(m, parentTypeId, childTypeId);
  return options.length > 1 ? options : [];
}

/**
 * The relationship that nesting a child in a parent creates (2.5), or null. The single type that
 * fits is used. With several, only the person nesting can say which they mean.
 */
export function containmentRelationship(m: ContainmentModel, parentTypeId: string, childTypeId: string, answer?: string | null): ContainmentChoice | null {
  const options = containmentOptions(m, parentTypeId, childTypeId);
  if (options.length === 1) return options[0]!;
  return options.find((o) => o.relationshipTypeId === answer) ?? null;
}
