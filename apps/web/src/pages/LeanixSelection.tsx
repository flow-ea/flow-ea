import { useMemo, useState } from 'react';
import { Disclosure, Swatch } from '../components/ui';
import { allItems, allOf, filterTree, type SelectionNode } from './leanixTree';
import { formatList, tr } from '../i18n';

const SHOWN = 200;

function TriState({ label, total, chosen, disabled, onChange }: { label: string; total: number; chosen: number; disabled: boolean; onChange: (checked: boolean) => void }) {
  return (
    <input
      type="checkbox" aria-label={label} disabled={disabled || total === 0} checked={total > 0 && chosen === total}
      ref={(el) => { if (el) el.indeterminate = chosen > 0 && chosen < total; }}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

interface Shared {
  excluded: ReadonlySet<string>;
  /** Cannot be chosen for now, with what each is waiting for. Their own tick is kept, so they return as they were. */
  unavailable: ReadonlyMap<string, string[]>;
  onChange: (ids: string[], include: boolean) => void;
  disabled: boolean;
  searching: boolean;
  toggled: ReadonlySet<string>;
  onToggle: (id: string) => void;
}

function Branch({ node, ...s }: { node: SelectionNode } & Shared) {
  const items = allItems(node);
  const available = items.filter((i) => !s.unavailable.has(i.id));
  const chosen = available.filter((i) => !s.excluded.has(i.id)).length;
  const ownAvailable = node.items.filter((i) => !s.unavailable.has(i.id));
  const expandable = node.children.length > 0 || ownAvailable.length > 0;
  // Types stay open so the hierarchy shows, and long lists of fact sheets stay folded until asked for.
  const open = expandable && (s.searching || (node.children.length > 0 ? !s.toggled.has(node.id) : s.toggled.has(node.id)));
  const waiting = node.items.filter((i) => s.unavailable.has(i.id));
  const needs = [...new Set(waiting.flatMap((i) => s.unavailable.get(i.id) ?? []))];
  return (
    <li>
      <div className={`mm-node selection-node${available.length === 0 ? ' is-unavailable' : ''}`}>
        {expandable
          ? <button type="button" className="link mm-toggle" aria-expanded={open} aria-label={open ? tr('Collapse {{name}}', { name: node.fullLabel }) : tr('Expand {{name}}', { name: node.fullLabel })} onClick={() => s.onToggle(node.id)}><Disclosure open={open} /></button>
          : <span className="mm-toggle" />}
        <label className="check selection-label">
          <TriState label={tr('Import all of {{name}}', { name: node.fullLabel })} total={available.length} chosen={chosen} disabled={s.disabled} onChange={(on) => s.onChange(available.map((i) => i.id), on)} />
          {node.colour && <Swatch colour={node.colour} />}
          <span>{node.label}</span>
        </label>
        <span className="muted selection-count">{available.length > 0 ? tr('{{shown, number}} of {{total, number}}', { shown: chosen, total: available.length }) : tr('Unavailable')}</span>
      </div>
      {waiting.length > 0 && <p className="muted selection-note">{tr('Unavailable: {{count, number}}, which rely on unticked {{types}} objects.', { count: waiting.length, types: formatList(needs) })}</p>}
      {open && (
        <ul className="selection-tree">
          {node.children.map((c) => <Branch key={c.id} node={c} {...s} />)}
          {ownAvailable.slice(0, SHOWN).map((i) => (
            <li key={i.id}>
              <label className="check selection-item">
                <input type="checkbox" disabled={s.disabled} checked={!s.excluded.has(i.id)} onChange={(e) => s.onChange([i.id], e.target.checked)} /> <span>{i.label}</span>
              </label>
            </li>
          ))}
          {ownAvailable.length > SHOWN && <li className="muted selection-note">{tr('Showing the first {{shown, number}} of {{count, number}}. Search to find others.', { shown: SHOWN, count: ownAvailable.length })}</li>}
        </ul>
      )}
    </li>
  );
}

/** One column of the choice: a tree to tick whole branches of, or to open and choose among (12.10). */
export function SelectionTree({ title, description, empty, nodes, excluded, unavailable, onChange, disabled }: {
  title: string; description?: string; empty: string; nodes: SelectionNode[]; excluded: ReadonlySet<string>;
  unavailable: ReadonlyMap<string, string[]>; onChange: (ids: string[], include: boolean) => void; disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const shown = useMemo(() => filterTree(nodes, query), [nodes, query]);
  const available = allOf(nodes).filter((i) => !unavailable.has(i.id));
  const chosen = available.filter((i) => !excluded.has(i.id)).length;
  const onToggle = (id: string) => setToggled((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const lower = title.toLowerCase();
  return (
    <section className="selection-column" aria-label={title}>
      <div className="selection-head">
        <label className="check">
          <TriState label={tr('Import all {{items}}', { items: lower })} total={available.length} chosen={chosen} disabled={disabled} onChange={(on) => onChange(available.map((i) => i.id), on)} />
          <strong>{title}</strong>
        </label>
        <span className="muted selection-count">{tr('{{shown, number}} of {{total, number}}', { shown: chosen, total: available.length })}</span>
      </div>
      {description && <p className="muted selection-note">{description}</p>}
      {nodes.length === 0 ? <p className="muted">{empty}</p> : (
        <>
          <input type="search" className="selection-search" placeholder={tr('Find {{items}}', { items: lower })} aria-label={tr('Find {{items}}', { items: lower })} value={query} onChange={(e) => setQuery(e.target.value)} />
          <ul className="selection-tree selection-root">
            {shown.map((n) => <Branch key={n.id} node={n} excluded={excluded} unavailable={unavailable} onChange={onChange} disabled={disabled} searching={query.trim() !== ''} toggled={toggled} onToggle={onToggle} />)}
            {shown.length === 0 && <li className="muted">{tr('Nothing matches.')}</li>}
          </ul>
        </>
      )}
    </section>
  );
}
