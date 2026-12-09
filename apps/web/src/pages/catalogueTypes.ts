import { familyOf, type ObjectFilter, type ObjectType } from '@flow-ea/shared';

/**
 * What the catalogue's tree has ticked (4.1, 4.2). `types` is null when every type is shown, and
 * otherwise the exact types, so that a parent can be shown without its subtypes. `relationships`
 * narrows a type, and its subtypes, to the objects with one of those relationships.
 */
export interface TypeChoice {
  types: ReadonlySet<string> | null;
  relationships: ReadonlyMap<string, ReadonlySet<string>>;
}

export const ALL_TYPES: TypeChoice = { types: null, relationships: new Map() };

const isAll = (types: readonly ObjectType[], ids: ReadonlySet<string>) => types.every((t) => ids.has(t.id));

/** Every type ticked is the same as no choice, so that a type added later shows too. */
function settle(types: readonly ObjectType[], ids: ReadonlySet<string>): ReadonlySet<string> | null {
  return isAll(types, ids) ? null : ids;
}

export const isTicked = (c: TypeChoice, id: string) => !c.types || c.types.has(id);

/** Ticks or unticks a type and every subtype beneath it. Unticking a type drops its relationships. */
export function toggleType(types: readonly ObjectType[], c: TypeChoice, id: string): TypeChoice {
  const family = familyOf(types, id);
  const on = !family.every((x) => isTicked(c, x));
  const next = new Set(c.types ?? types.map((t) => t.id));
  for (const x of family) { if (on) next.add(x); else next.delete(x); }
  const relationships = new Map(c.relationships);
  if (!on) for (const x of family) relationships.delete(x);
  return { types: settle(types, next), relationships };
}

/** Shows only this type and its subtypes, keeping their relationships. */
export function onlyType(types: readonly ObjectType[], c: TypeChoice, id: string): TypeChoice {
  const family = familyOf(types, id);
  return { types: settle(types, new Set(family)), relationships: new Map([...c.relationships].filter(([t]) => family.includes(t))) };
}

/** Ticking a relationship ticks its type, since it narrows what that type shows. */
export function toggleRelationship(types: readonly ObjectType[], c: TypeChoice, typeId: string, relationshipTypeId: string): TypeChoice {
  const relationships = new Map(c.relationships);
  const mine = new Set(relationships.get(typeId));
  if (!mine.delete(relationshipTypeId)) mine.add(relationshipTypeId);
  if (mine.size) relationships.set(typeId, mine); else relationships.delete(typeId);
  const ticked = c.types && !c.types.has(typeId) ? settle(types, new Set([...c.types, typeId])) : c.types;
  return { types: ticked, relationships };
}

/** The one type whose list this is, with its subtypes, if there is one: it gives the columns and statuses. */
export function soleType(types: readonly ObjectType[], c: TypeChoice): ObjectType | undefined {
  if (!c.types || c.types.size === 0) return undefined;
  const ids = c.types;
  const tops = types.filter((t) => ids.has(t.id) && !(t.parentTypeId && ids.has(t.parentTypeId)));
  if (tops.length !== 1) return undefined;
  const family = familyOf(types, tops[0]!.id);
  return family.length === ids.size && family.every((x) => ids.has(x)) ? tops[0] : undefined;
}

export function toFilter(c: TypeChoice): Pick<ObjectFilter, 'objectTypeIds' | 'typeRelationships'> {
  const typeRelationships = [...c.relationships]
    .filter(([typeId]) => isTicked(c, typeId))
    .map(([objectTypeId, ids]) => ({ objectTypeId, relationshipTypeIds: [...ids] }));
  return { ...(c.types ? { objectTypeIds: [...c.types] } : {}), ...(typeRelationships.length ? { typeRelationships } : {}) };
}

/** A saved view's types, including one saved as a single type and its subtypes before the tree. */
export function fromFilter(types: readonly ObjectType[], f: ObjectFilter): TypeChoice {
  const ids = f.objectTypeIds ?? (f.objectTypeId ? familyOf(types, f.objectTypeId) : null);
  return {
    types: ids ? settle(types, new Set(ids.filter((id) => types.some((t) => t.id === id)))) : null,
    relationships: new Map((f.typeRelationships ?? []).map((r) => [r.objectTypeId, new Set(r.relationshipTypeIds)])),
  };
}

/**
 * The choice as the page's address: `type` for a type with all its subtypes, `only` for a type
 * without some of them, and `rel` for a type's relationship. `?type=X` is what other pages link
 * to, and `?type=` with nothing chosen means no types.
 */
export function toParams(types: readonly ObjectType[], c: TypeChoice): [string, string][] {
  const out: [string, string][] = [];
  if (c.types) {
    const ids = c.types;
    const walk = (parentId: string | null) => {
      for (const t of types.filter((x) => (x.parentTypeId ?? null) === parentId)) {
        if (familyOf(types, t.id).every((x) => ids.has(x))) out.push(['type', t.id]);
        else { if (ids.has(t.id)) out.push(['only', t.id]); walk(t.id); }
      }
    };
    walk(null);
    if (!out.length) out.push(['type', '']);
  }
  for (const [typeId, ids] of c.relationships) for (const r of ids) out.push(['rel', `${typeId}.${r}`]);
  return out;
}

export function fromParams(types: readonly ObjectType[], params: URLSearchParams): TypeChoice {
  const known = (id: string) => types.some((t) => t.id === id);
  const relationships = new Map<string, Set<string>>();
  for (const v of params.getAll('rel')) {
    const [typeId, r] = v.split('.');
    if (typeId && r && known(typeId)) relationships.set(typeId, new Set([...relationships.get(typeId) ?? [], r]));
  }
  if (!params.has('type') && !params.has('only')) return { types: null, relationships };
  const ids = new Set([
    ...params.getAll('type').filter(known).flatMap((id) => familyOf(types, id)),
    ...params.getAll('only').filter(known),
  ]);
  return { types: types.length ? settle(types, ids) : ids, relationships };
}
