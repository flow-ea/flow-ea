import { connectableTypeIds, connectorReachableTypeIds, isConnectorType, type DiagramType, type Metamodel, type ObjectType } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorMessage } from '../components/ui';
import { useDebounced } from '../lib/debounce';
import { useSession, type ModelObject } from '../session';
import { nameFromSearch } from './quickCreate';
import { TypeTree } from './TypeTree';
import { tr } from '../i18n';

const WIDTH = 280;
const HEIGHT = 440;
const RESULTS = 30;

/**
 * Opens where a line from a card was dropped on empty canvas (3.22), offering what that card can
 * connect to: what the model already relates to it, then other existing objects, then something new.
 */
export function AddConnected({ source, screen, metamodel, diagramId, diagramType, placed, colourOf, cardTypes, onRelated, onExisting, onNew, onClose }: {
  source: ModelObject;
  screen: { x: number; y: number };
  metamodel: Metamodel;
  diagramId: string;
  diagramType: DiagramType;
  placed: ReadonlyMap<string, unknown>;
  colourOf: (t: ObjectType) => string;
  /** Connector types this diagram draws as cards (3.38). */
  cardTypes: ReadonlySet<string>;
  /** Already related, so placing it draws the line. */
  onRelated: (o: ModelObject) => void;
  onExisting: (o: ModelObject) => void;
  onNew: (t: ObjectType, name?: string) => void;
  onClose: () => void;
}) {
  const { W } = useSession();
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const debouncedQ = useDebounced(q);
  // A connector type is drawn as a line, so what it connects is offered in its place (3.24), unless this diagram draws it as cards (3.38).
  const typeIds = useMemo(() => new Set([
    ...[...connectableTypeIds(metamodel, diagramType, source.objectTypeId)].filter((t) => !isConnectorType(metamodel, t) || cardTypes.has(t)),
    ...connectorReachableTypeIds(metamodel, diagramType, source.objectTypeId),
  ]), [metamodel, diagramType, source.objectTypeId, cardTypes]);
  const types = useMemo(() => metamodel.objectTypes.filter((t) => typeIds.has(t.id)), [metamodel, typeIds]);
  const related = useQuery({
    queryKey: ['related', W, diagramId, source.id],
    queryFn: () => api.get<{ objects: ModelObject[] }>(`${W}/diagrams/${diagramId}/related?objectId=${source.id}`),
    enabled: types.length > 0, gcTime: 0,
  });
  const others = useQuery({
    queryKey: ['objects', W, 'connectable', diagramId, source.id, placed.size, debouncedQ],
    queryFn: () => api.post<{ total: number; items: ModelObject[] }>(`${W}/objects/query`, {
      addableToDiagramId: diagramId, objectTypeIds: [...typeIds], sort: 'name', limit: RESULTS, ...(debouncedQ ? { q: debouncedQ } : {}),
    }),
    enabled: types.length > 0, placeholderData: (previous) => previous,
  });
  const search = q.trim().toLowerCase();
  const relatedHere = (related.data?.objects ?? []).filter((o) => !placed.has(o.id));
  const relatedIds = new Set(relatedHere.map((o) => o.id));
  const shownRelated = relatedHere.filter((o) => o.name.toLowerCase().includes(search));
  const shownOthers = (others.data?.items ?? []).filter((o) => !placed.has(o.id) && !relatedIds.has(o.id));
  const more = (others.data?.total ?? 0) > (others.data?.items.length ?? 0);
  const typeOf = (o: ModelObject) => metamodel.objectTypes.find((t) => t.id === o.objectTypeId)?.name;
  const list = (objects: ModelObject[], pick: (o: ModelObject) => void) => (
    <ul className="palette-results">
      {objects.map((o) => (
        <li key={o.id}>
          <button type="button" onClick={() => pick(o)}>
            <span className="palette-name">{o.name}</span> <span className="muted add-connected-type">{typeOf(o)}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);

  return (
    <div
      ref={ref} role="dialog" aria-label={tr('Connect {{name}} to', { name: source.name })} className="overlay add-connected palette"
      style={{ left: Math.max(8, Math.min(screen.x, window.innerWidth - WIDTH - 8)), top: Math.max(8, Math.min(screen.y, window.innerHeight - HEIGHT - 8)), width: WIDTH, maxHeight: HEIGHT }}
      // The canvas's own shortcuts listen on the window, and shouldn't act on keys pressed in here.
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }}
    >
      <h3>{tr('Connect {{name}} to', { name: source.name })}</h3>
      {types.length === 0 ? (
        <p className="muted">{tr('This diagram has no relationship that {{type}} objects can start or end, so there is nothing to offer.', { type: typeOf(source) })}</p>
      ) : (
        <>
          <label className="palette-search">
            <Search size={14} aria-hidden />
            <span className="sr-only">{tr('Find or create by name')}</span>
            <input type="search" placeholder={tr('Find or create by name')} autoFocus value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <ErrorMessage error={related.error ?? others.error} />
          {shownRelated.length > 0 && (
            <section aria-label={tr('Already related')}>
              <h4 className="palette-group">{tr('Already related')}</h4>
              {list(shownRelated, onRelated)}
            </section>
          )}
          {shownOthers.length > 0 && (
            <section aria-label={tr('Existing objects')}>
              <h4 className="palette-group">{tr('Existing objects')}</h4>
              {list(shownOthers, onExisting)}
              {more && <p className="muted hint">{tr('Search to see more.')}</p>}
            </section>
          )}
          <h4 className="palette-group">{q.trim() ? tr('Create “{{name}}” as', { name: q.trim() }) : tr('Create new')}</h4>
          <TypeTree
            types={types} query={q} colourOf={colourOf} name={(t) => nameFromSearch(q, t)}
            onChoose={(t) => onNew(t, nameFromSearch(q, t))}
          />
        </>
      )}
    </div>
  );
}
