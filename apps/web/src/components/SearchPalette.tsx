import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useSession } from '../session';
import { Modal } from './Modal';
import { tr } from '../i18n';

interface Results {
  objects: { id: string; name: string; typeName: string }[];
  relationships: { id: string; sourceId: string; name: string }[];
  diagrams: { id: string; name: string }[];
  metamodel: { id: string; kind: string; name: string }[];
}
interface Hit { key: string; group: string; label: string; detail?: string; to: string }

/** Finds anything in the workspace from anywhere (4.8). Each result opens in its natural view. */
export function SearchPalette() {
  const { W } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(q.trim()); setActive(0); }, 150);
    return () => clearTimeout(t);
  }, [q]);

  const results = useQuery({
    queryKey: ['search', W, debounced],
    queryFn: () => api.get<Results>(`${W}/search?q=${encodeURIComponent(debounced)}`),
    enabled: open && !!W && debounced.length > 0,
    placeholderData: (previous) => previous,
  });
  const hits = useMemo((): Hit[] => {
    const r = results.data;
    if (!r || !debounced) return [];
    return [
      ...r.objects.map((o) => ({ key: `o${o.id}`, group: tr('Objects'), label: o.name, detail: o.typeName, to: `/objects/${o.id}` })),
      ...r.diagrams.map((d) => ({ key: `d${d.id}`, group: tr('Diagrams'), label: d.name, to: `/diagrams/${d.id}` })),
      ...r.relationships.map((x) => ({ key: `r${x.id}`, group: tr('Relationships'), label: x.name, to: `/objects/${x.sourceId}#relationship-${x.id}` })),
      ...r.metamodel.map((m) => ({ key: `m${m.id}`, group: tr('Metamodel'), label: m.name, detail: m.kind, to: `/settings/metamodel#${m.id}` })),
    ];
  }, [results.data, debounced]);

  if (!open) return null;
  const close = () => { setOpen(false); setQ(''); setDebounced(''); };
  const go = (h: Hit) => { close(); navigate(h.to); };

  return (
    <Modal title={tr('Search everything')} onClose={close}>
      <input
        type="search" autoFocus placeholder={tr('Objects, relationships, diagrams, metamodel…')} aria-label={tr('Search everything')} value={q}
        role="combobox" aria-expanded={hits.length > 0} aria-controls="search-results" aria-activedescendant={hits[active]?.key}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === 'Enter' && hits[active]) { e.preventDefault(); go(hits[active]!); }
        }}
      />
      <ul id="search-results" role="listbox" aria-label={tr('Results')} className="search-results">
        {hits.map((h, i) => (
          <li key={h.key}>
            {(i === 0 || hits[i - 1]!.group !== h.group) && <div className="search-group" aria-hidden>{h.group}</div>}
            <button id={h.key} role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseEnter={() => setActive(i)} onClick={() => go(h)}>
              <span>{h.label}</span>{h.detail && <span className="muted">{h.detail}</span>}
            </button>
          </li>
        ))}
        {debounced && results.isSuccess && hits.length === 0 && <li className="muted">{tr('Nothing found for “{{query}}”.', { query: debounced })}</li>}
      </ul>
      <p className="hint">{tr('Scenarios and decision records will appear here once they exist. Up and down move through the results, and Enter opens one.')}</p>
    </Modal>
  );
}
