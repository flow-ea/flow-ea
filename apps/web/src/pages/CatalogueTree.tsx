import { familyOf, type Metamodel, objectTypeOf } from '@flow-ea/shared';
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Swatch } from '../components/ui';
import { isTicked, onlyType, soleType, toggleRelationship, toggleType, ALL_TYPES, type TypeChoice } from './catalogueTypes';
import { relationshipsOf, typesLeadingToMatches, typeTree, type TreeNode } from './metamodelNavigation';
import { tr } from '../i18n';

/** A checkbox that can show that only some of what it stands for is ticked. */
export function Check({ checked, mixed, label, onChange }: { checked: boolean; mixed?: boolean; label: string; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!mixed; }, [mixed]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked && !mixed} aria-checked={mixed ? 'mixed' : checked} onChange={onChange} />;
}

/**
 * The metamodel as the catalogue's filter (4.1, 4.2): types with their subtypes beneath them, as on
 * the metamodel page, and beneath each type the relationships it can have. Ticking a type shows its
 * objects, clicking its name shows only it, and ticking a relationship narrows the type to the
 * objects that have one. The relationship list (4.3) has only the types, with its own controls as `children`.
 */
export function CatalogueTree({ m, choice, onChange, typesOnly, children }: { m: Metamodel; choice: TypeChoice; onChange: (c: TypeChoice) => void; typesOnly?: boolean; children?: ReactNode }) {
  const types = m.objectTypes;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const tree = useMemo(() => typeTree(types, query), [types, query]);
  const matched = useMemo(() => typesLeadingToMatches(typeTree(types), query), [types, query]);
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  // Open the way to anything ticked inside a folded type, such as a view saved with a subtype's relationship.
  const narrowed = [...choice.relationships.keys()].join();
  useEffect(() => {
    const shown = new Set<string>();
    for (const id of choice.relationships.keys()) {
      for (let at: string | null | undefined = id; at; at = types.find((t) => t.id === at)?.parentTypeId) shown.add(at);
    }
    if (shown.size) setOpen((prev) => new Set([...prev, ...shown]));
  }, [narrowed, types]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setOpen((prev) => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next; });
  const sole = soleType(types, choice);
  const allTicked = !choice.types;
  const noneTicked = !!choice.types && choice.types.size === 0;

  const branch = ({ type: t, children }: TreeNode) => {
    const family = familyOf(types, t.id);
    const ticked = family.filter((id) => isTicked(choice, id)).length;
    const relationships = typesOnly ? [] : relationshipsOf(m, t.id);
    const chosen = choice.relationships.get(t.id);
    const expanded = open.has(t.id) || matched.has(t.id);
    const expandable = children.length > 0 || relationships.length > 0;
    return (
      <li key={t.id}>
        <div className={`mm-node${sole?.id === t.id ? ' is-selected' : ''}`}>
          {expandable
            ? <button className="link mm-toggle" aria-expanded={expanded} aria-label={expanded ? tr('Collapse {{name}}', { name: t.name }) : tr('Expand {{name}}', { name: t.name })} onClick={() => toggle(t.id)}>
              {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
            </button>
            : <span className="mm-toggle" />}
          <Check checked={ticked === family.length} mixed={ticked > 0 && ticked < family.length} label={tr('Show {{name}}', { name: t.pluralName })} onChange={() => onChange(toggleType(types, choice, t.id))} />
          <button className="link mm-node-name" title={tr('Show only {{name}}', { name: t.pluralName })} onClick={() => onChange(onlyType(types, choice, t.id))}>
            <Swatch colour={t.colour} /> {t.name}
            {chosen && <span className="muted"> · {chosen.size}</span>}
          </button>
        </div>
        {expanded && expandable && (
          <ul>
            {children.map(branch)}
            {relationships.map((r) => {
              const Arrow = r.direction === 'out' ? ArrowRight : ArrowLeft;
              const label = `${t.name} ${r.verb} ${name(r.otherTypeId)}`;
              return (
                <li key={r.relationship.id} className="mm-node catalogue-relationship" title={r.inheritedFrom ? `${label}, from ${name(r.inheritedFrom)}` : label}>
                  <span className="mm-toggle" />
                  <label>
                    <input type="checkbox" checked={!!chosen?.has(r.relationship.id)} onChange={() => onChange(toggleRelationship(types, choice, t.id, r.relationship.id))} aria-label={label} />
                    <span><Arrow size={12} aria-hidden /> {r.verb} <span className="muted">{name(r.otherTypeId)}</span></span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };

  return (
    <nav className="panel mm-tree catalogue-tree" aria-label={tr('Object types')}>
      <header className="panel-header"><h2>{tr('Object types')}</h2></header>
      {children}
      <input type="search" placeholder={tr('Find a type')} aria-label={tr('Find a type')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="mm-branches">
        <li className="mm-node">
          <span className="mm-toggle" />
          <Check checked={allTicked} mixed={!allTicked && !noneTicked} label={tr('Show all types')} onChange={() => onChange(allTicked ? { types: new Set(), relationships: new Map() } : ALL_TYPES)} />
          <button className="link mm-node-name" onClick={() => onChange(ALL_TYPES)}>{tr('All types')}</button>
        </li>
      </ul>
      <ul className="mm-branches">{tree.map(branch)}</ul>
      {tree.length === 0 && <p className="muted">{tr('No type has that name.')}</p>}
    </nav>
  );
}
