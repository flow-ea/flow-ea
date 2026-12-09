import { useState } from 'react';
import { Check } from './CatalogueTree';
import { tr } from '../i18n';

/**
 * The relationship types the ticked object types can have (4.3), to include or exclude. Unticking
 * one leaves it out and it stays out if it drops off this list and comes back. Clicking a name
 * shows only that one.
 */
export function RelationshipTypeList({ listed, allIds, excluded, onChange }: {
  listed: { id: string; label: string }[];
  allIds: readonly string[];
  excluded: ReadonlySet<string>;
  onChange: (excluded: ReadonlySet<string>) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = q ? listed.filter((r) => r.label.toLowerCase().includes(q)) : listed;
  const tickedCount = shown.filter((r) => !excluded.has(r.id)).length;
  const toggle = (id: string) => { const next = new Set(excluded); if (!next.delete(id)) next.add(id); onChange(next); };
  const setShown = (on: boolean) => {
    const next = new Set(excluded);
    for (const r of shown) { if (on) next.delete(r.id); else next.add(r.id); }
    onChange(next);
  };
  return (
    <nav className="panel mm-tree catalogue-tree" aria-label={tr('Relationship types')}>
      <header className="panel-header"><h2>{tr('Relationship types')}</h2></header>
      <input type="search" placeholder={tr('Find a relationship type')} aria-label={tr('Find a relationship type')} value={query} onChange={(e) => setQuery(e.target.value)} />
      {listed.length === 0
        ? <p className="muted">{tr('No relationship type joins the ticked object types.')}</p>
        : (
          <>
            <ul className="mm-branches">
              <li className="mm-node">
                <Check checked={tickedCount === shown.length} mixed={tickedCount > 0 && tickedCount < shown.length} label={q ? tr('Show every relationship type found') : tr('Show every relationship type listed')} onChange={() => setShown(tickedCount !== shown.length)} />
                <span className="mm-node-name">{tr('{{shown, number}} of {{total, number}}', { shown: tickedCount, total: shown.length })}</span>
              </li>
            </ul>
            <ul className="mm-branches">
              {shown.map((r) => (
                <li key={r.id} className="mm-node">
                  <Check checked={!excluded.has(r.id)} label={r.label} onChange={() => toggle(r.id)} />
                  <button className="link mm-node-name" title={tr('Show only {{name}}', { name: r.label })} onClick={() => onChange(new Set(allIds.filter((id) => id !== r.id)))}>{r.label}</button>
                </li>
              ))}
            </ul>
            {shown.length === 0 && <p className="muted">{tr('No relationship type has that name.')}</p>}
          </>
        )}
    </nav>
  );
}
