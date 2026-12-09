import { canContain, containmentChoices, familyOf, type Metamodel, type ObjectType, objectTypeOf } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { typesInHierarchy } from '../pages/metamodelNavigation';
import { useSession, type Domain, type ModelObject } from '../session';
import { Field } from './ui';
import { tr } from '../i18n';

export function useDomains() {
  const { W } = useSession();
  return useQuery({ queryKey: ['domains', W], queryFn: () => api.get<Domain[]>(`${W}/domains`), enabled: !!W });
}

/** A select's options for choosing a type, with subtypes indented beneath their parents. */
export function TypeOptions({ types, label }: { types: readonly ObjectType[]; label: (t: ObjectType) => string }) {
  // Browsers collapse ordinary spaces in an option, so the indent has to be non-breaking.
  return <>{typesInHierarchy(types).map(({ type, depth }) => <option key={type.id} value={type.id}>{'\u00A0\u00A0\u00A0'.repeat(depth)}{label(type)}</option>)}</>;
}

export function DomainField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const { data = [] } = useDomains();
  if (data.length === 0 && !value) return null;
  return (
    <Field label={tr('Domain')}>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{tr('No domain')}</option>
        {data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
    </Field>
  );
}

/** Lets an object sit inside another, offering only what the metamodel allows (2.5). */
export function ParentField({ metamodel, typeId, value, onChange, error, excludeId, disabled, savedParentId, relationship, onRelationship }: {
  metamodel: Metamodel; typeId: string; value: string; onChange: (v: string) => void; error?: string | undefined; excludeId?: string; disabled?: boolean;
  /** Keeping the parent it already has creates nothing, so there is nothing to ask. */
  savedParentId?: string | null;
  /** Which relationship to create, when several fit and only this person can say (2.5). */
  relationship: string; onRelationship: (relationshipTypeId: string) => void;
}) {
  const { W } = useSession();
  const [q, setQ] = useState('');
  const parentTypes = useMemo(() => {
    return metamodel.objectTypes.filter((t) => canContain(metamodel, t.id, typeId)).map((t) => t.id);
  }, [metamodel, typeId]);
  const results = useQuery({
    queryKey: ['objects', W, 'parents', typeId, q],
    queryFn: () => api.post<{ items: ModelObject[] }>(`${W}/objects/query`, { q: q || undefined, limit: 50, ...(parentTypes.length === 1 ? { objectTypeId: parentTypes[0] } : {}) }),
    enabled: parentTypes.length > 0,
  });
  const current = useQuery({
    queryKey: ['object', W, value],
    queryFn: () => api.get<ModelObject>(`${W}/objects/${value}`),
    enabled: !!value,
  });
  if (parentTypes.length === 0) return null;
  const allowed = new Set(parentTypes);
  const options = (results.data?.items ?? []).filter((o) => allowed.has(o.objectTypeId) && o.id !== excludeId && o.id !== value);
  const parentType = value && value !== savedParentId ? current.data?.objectTypeId : undefined;
  const choices = parentType ? containmentChoices(metamodel, parentType, typeId) : [];
  const typeName = (id: string) => objectTypeOf(metamodel, id)?.name ?? '';
  return (
    <>
      <Field label={tr('Find a parent')}><input type="search" disabled={disabled} value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      <Field label={tr('Inside')} error={error}>
        <select value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value); onRelationship(''); }}>
          <option value="">{tr('Nothing: top level')}</option>
          {value && current.data && <option value={value}>{current.data.name}</option>}
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </Field>
      {/* Leaving a parent deletes the relationship that made it one, as dragging out does (2.5). */}
      {savedParentId && value !== savedParentId && <p className="hint">{tr('Saving takes it out of its current parent, and deletes the relationship between them. An Administrator can restore it from the archive in Settings.')}</p>}
      {choices.length > 0 && (
        <Field label={tr('Relationship to create')} hint={tr('Several fit, so choose which this nesting means. If one already connects them, you can leave this.')}>
          <select value={relationship} disabled={disabled} onChange={(e) => onRelationship(e.target.value)}>
            <option value="">{tr('Choose…')}</option>
            {choices.map((c) => {
              const t = metamodel.relationshipTypes.find((x) => x.id === c.relationshipTypeId);
              return <option key={c.relationshipTypeId} value={c.relationshipTypeId}>{typeName(t?.sourceTypeId ?? '')} {t?.name} {typeName(t?.targetTypeId ?? '')}</option>;
            })}
          </select>
        </Field>
      )}
    </>
  );
}

/** Warns about a name already used in the same hierarchy of types, and offers the existing object (2.10). */
export function DuplicateWarning({ typeId, name, excludeId, onUseExisting }: { typeId: string; name: string; excludeId?: string; onUseExisting?: (id: string) => void }) {
  const { W, M } = useSession();
  const [debounced, setDebounced] = useState(name);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(name), 300);
    return () => clearTimeout(t);
  }, [name]);
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const params = new URLSearchParams({ objectTypeId: typeId, name: debounced.trim(), ...(excludeId ? { excludeId } : {}) });
  const found = useQuery({
    queryKey: ['duplicates', W, typeId, debounced, excludeId],
    queryFn: () => api.get<{ id: string; name: string; objectTypeId: string }[]>(`${W}/objects/duplicates?${params}`),
    enabled: debounced.trim().length > 0,
  });
  if (!found.data?.length) return null;
  const first = found.data[0]!;
  const typeName = mm.data?.objectTypes.find((t) => t.id === first.objectTypeId)?.name ?? tr('object');
  return (
    <p className="notice" role="status">
      {found.data.length > 1
        ? tr('A {{type}} called “{{name}}” already exists, along with {{count, number}} more.', { type: typeName, name: first.name, count: found.data.length - 1 })
        : tr('A {{type}} called “{{name}}” already exists.', { type: typeName, name: first.name })}{' '}
      {onUseExisting
        ? <button type="button" className="link" onClick={() => onUseExisting(first.id)}>{tr('Use that one instead')}</button>
        : <Link to={`/objects/${first.id}`}>{tr('Open it instead')}</Link>}
    </p>
  );
}

export function LinksField({ value, onChange, disabled }: { value: { label: string; url: string }[]; onChange: (v: { label: string; url: string }[]) => void; disabled?: boolean }) {
  const set = (i: number, patch: Partial<{ label: string; url: string }>) => onChange(value.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  return (
    <div className="links-field">
      <h4>{tr('Links')}</h4>
      {value.map((l, i) => (
        <div className="row" key={i}>
          <label><span className="sr-only">{tr('Link {{number}} label', { number: i + 1 })}</span><input placeholder={tr('Label')} disabled={disabled} value={l.label} onChange={(e) => set(i, { label: e.target.value })} /></label>
          <label><span className="sr-only">{tr('Link {{number}} URL', { number: i + 1 })}</span><input type="url" placeholder="https://" disabled={disabled} value={l.url} onChange={(e) => set(i, { url: e.target.value })} /></label>
          {/^https?:\/\//i.test(l.url) && <a href={l.url} target="_blank" rel="noreferrer noopener">{tr('Open')}</a>}
          {!disabled && <button type="button" onClick={() => onChange(value.filter((_, n) => n !== i))}>{tr('Remove')}</button>}
        </div>
      ))}
      {value.length === 0 && disabled && <p className="muted">{tr('No links.')}</p>}
      {!disabled && <button type="button" onClick={() => onChange([...value, { label: '', url: '' }])}>{tr('Add link')}</button>}
    </div>
  );
}

export const typeFamily = (m: Metamodel, typeId: string) => familyOf(m.objectTypes, typeId);
