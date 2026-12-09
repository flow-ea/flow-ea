import { containmentChoices, subjectRelationshipChoices, validateAttributes, type Metamodel, type ObjectType } from '@flow-ea/shared';

/**
 * The request that creates an object from its name alone, or null if there is something to ask
 * first: a required attribute with no default, or a choice of relationships to
 * the subject (3.21). Made inside the subject's boundary, it is a child of `inside` instead (3.35),
 * and asks only if several containment relationships fit.
 */
export function quickCreateBody(
  metamodel: Pick<Metamodel, 'objectTypes' | 'relationshipTypes'>, type: ObjectType, name: string, subject: { id: string; objectTypeId: string } | null,
  domainId: string | null, defaults: Record<string, unknown>, inside: { id: string; objectTypeId: string } | null = null,
) {
  const attributes = Object.fromEntries(type.attributes.map((d) => [d.key, defaults[d.key] ?? null]));
  if (validateAttributes(type.attributes, attributes).errors.length > 0) return null;
  if (inside && containmentChoices(metamodel, inside.objectTypeId, type.id).length > 0) return null;
  const choices = subject && !inside ? subjectRelationshipChoices(metamodel, subject.objectTypeId, type.id) : [];
  if (choices.length > 1) return null;
  return {
    objectTypeId: type.id, name, statusId: type.statuses[0]?.id ?? null, attributes, domainId,
    ...(inside ? { parentId: inside.id } : {}),
    ...(subject && !inside && choices[0] ? { relateTo: { objectId: subject.id, relationshipTypeId: choices[0].relationshipTypeId } } : {}),
  };
}

/** A search that names the type is looking for the type, so it doesn't also name the new object. */
export function nameFromSearch(search: string, type: Pick<ObjectType, 'name'>): string | undefined {
  const name = search.trim();
  return name && !type.name.toLowerCase().includes(name.toLowerCase()) ? name : undefined;
}
