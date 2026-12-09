import { relationshipTypeReach, type EndMatch, type Metamodel } from '@flow-ea/shared';
import type { TypeChoice } from './catalogueTypes';
import { relationshipChoices } from './metamodelNavigation';

type Model = Pick<Metamodel, 'objectTypes' | 'relationshipTypes'>;

/** The relationship types the ticked object types can have, which is what the panel beneath them lists (4.3). */
export function listedRelationships(m: Model, choice: TypeChoice, match: EndMatch): { id: string; label: string }[] {
  const ticked = choice.types;
  const choices = relationshipChoices(m);
  if (!ticked) return choices;
  const reachable = new Set(m.relationshipTypes.filter((r) => relationshipTypeReach(m.objectTypes, r, ticked, match) !== 'none').map((r) => r.id));
  return choices.filter((c) => reachable.has(c.id));
}

/**
 * The unticked relationship types as the page's address, by whichever list is shorter: `rel` for
 * the only ones shown, which is also what other pages link to, or `not` for those left out.
 */
export function relationshipParams(allIds: readonly string[], excluded: ReadonlySet<string>): [string, string][] {
  const kept = allIds.filter((id) => !excluded.has(id));
  const left = allIds.filter((id) => excluded.has(id));
  if (left.length === 0) return [];
  if (kept.length >= left.length) return left.map((id) => ['not', id]);
  return kept.length ? kept.map((id) => ['rel', id]) : [['rel', '']];
}

export function excludedFromParams(allIds: readonly string[], params: URLSearchParams): ReadonlySet<string> {
  if (params.has('rel')) {
    const kept = new Set(params.getAll('rel'));
    return new Set(allIds.filter((id) => !kept.has(id)));
  }
  return new Set(params.getAll('not').filter((id) => allIds.includes(id)));
}
