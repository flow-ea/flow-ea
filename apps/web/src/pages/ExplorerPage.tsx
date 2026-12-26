import { withUnit } from '../units';
import { relationshipTypeOf, type Metamodel } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { Background, BackgroundVariant, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { layeredLayout } from '../canvas/layout';
import { ErrorMessage } from '../components/ui';
import { useSession, type ModelObject, type ModelRelationship } from '../session';
import { legibleColour, TOKENS, useTheme } from '../theme';
import { tr } from '../i18n';

const WIDTH = 180;
const HEIGHT = 58;
interface Neighbours { object: ModelObject; objects: ModelObject[]; relationships: ModelRelationship[]; total: number }
type ExplorerNodeData = { object: ModelObject; typeName: string; colour: string };
type ExplorerFlowNode = Node<ExplorerNodeData, 'explorer'>;

const FocusContext = createContext<{ lit: ReadonlySet<string> | null }>({ lit: null });

const ExplorerNode = memo(function ExplorerNode({ id, data }: NodeProps<ExplorerFlowNode>) {
  const { lit } = useContext(FocusContext);
  const state = lit ? (lit.has(id) ? 'lit' : 'dimmed') : '';
  return (
    <>
      <Handle type="target" position={Position.Left} className="explorer-handle" />
      <div className={`explorer-node ${state}`} style={{ '--type-colour': data.colour } as React.CSSProperties}>
        <strong title={data.object.name}>{data.object.name}</strong>
        <span>{data.typeName}</span>
      </div>
      <Handle type="source" position={Position.Right} className="explorer-handle" />
    </>
  );
});
const nodeTypes = { explorer: ExplorerNode };

/** A map of the model: click to see an object, expand its neighbours step by step, and hover to light up its connections (4.6). */
function Explorer({ metamodel }: { metamodel: Metamodel }) {
  const { W } = useSession();
  const { theme } = useTheme();
  const flow = useReactFlow();
  const [params] = useSearchParams();
  const [objects, setObjects] = useState<ReadonlyMap<string, ModelObject>>(new Map());
  const [relationships, setRelationships] = useState<ReadonlyMap<string, ModelRelationship>>(new Map());
  const [positions, setPositions] = useState<ReadonlyMap<string, { x: number; y: number }>>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [totals, setTotals] = useState<ReadonlyMap<string, number>>(new Map());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [q, setQ] = useState('');
  const [error, setError] = useState<unknown>(null);
  const results = useQuery({
    queryKey: ['objects', W, 'explorer', q],
    queryFn: () => api.post<{ items: ModelObject[] }>(`${W}/objects/query`, { q, limit: 20 }),
    enabled: !!q,
  });

  const expand = useCallback(async (id: string, startFresh = false) => {
    setError(null);
    try {
      const n = await api.get<Neighbours>(`${W}/objects/${id}/neighbours`);
      const nextObjects = new Map(startFresh ? [] : objects);
      nextObjects.set(n.object.id, n.object);
      for (const o of n.objects) nextObjects.set(o.id, o);
      const nextRelationships = new Map(startFresh ? [] : relationships);
      for (const r of n.relationships) nextRelationships.set(r.id, r);
      const laid = layeredLayout(
        [...nextObjects.keys()].map((x) => ({ id: x, x: 0, y: 0, width: WIDTH, height: HEIGHT })),
        [...nextRelationships.values()].map((r) => ({ source: r.sourceId, target: r.targetId })),
      );
      setObjects(nextObjects);
      setRelationships(nextRelationships);
      setPositions(new Map(laid.map((m) => [m.objectId, { x: m.x, y: m.y }])));
      setTotals((t) => new Map(startFresh ? [] : t).set(id, n.total));
      setExpanded((e) => new Set(startFresh ? [] : e).add(id));
      setSelected(id);
      requestAnimationFrame(() => void flow.fitView({ padding: 0.2, duration: 250, maxZoom: 1.2 }));
    } catch (e) {
      setError(e);
    }
  }, [W, objects, relationships, flow]);

  const initial = params.get('object');
  useEffect(() => {
    if (initial) void expand(initial, true);
  }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps

  const background = TOKENS[theme].panel;
  const nodes = useMemo((): ExplorerFlowNode[] => [...objects.values()].map((o) => {
    const t = metamodel.objectTypes.find((x) => x.id === o.objectTypeId);
    return {
      id: o.id, type: 'explorer', position: positions.get(o.id) ?? { x: 0, y: 0 }, selected: o.id === selected, width: WIDTH, height: HEIGHT, connectable: false,
      ariaLabel: `${t?.name}: ${o.name}`,
      data: { object: o, typeName: t?.name ?? '', colour: t ? legibleColour(t.colour, background) : '#888888' },
    };
  }), [objects, positions, selected, metamodel, background]);
  const focus = hovered ?? selected;
  const edges = useMemo((): Edge[] => [...relationships.values()].filter((r) => objects.has(r.sourceId) && objects.has(r.targetId)).map((r) => {
    const t = relationshipTypeOf(metamodel, r.relationshipTypeId);
    const isLit = !!focus && (r.sourceId === focus || r.targetId === focus);
    return {
      id: r.id, source: r.sourceId, target: r.targetId, ...(isLit && t ? { label: t.name } : {}),
      markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--edge)' },
      style: { stroke: isLit ? 'var(--accent)' : 'var(--edge)', strokeWidth: isLit ? 2.2 : 1.1, opacity: focus && !isLit ? 0.25 : 1 },
    };
  }), [relationships, objects, metamodel, focus]);
  const lit = useMemo(() => {
    if (!focus) return null;
    const out = new Set([focus]);
    for (const r of relationships.values()) {
      if (r.sourceId === focus) out.add(r.targetId);
      if (r.targetId === focus) out.add(r.sourceId);
    }
    return out;
  }, [focus, relationships]);

  const current = selected ? objects.get(selected) : undefined;
  const currentType = current && metamodel.objectTypes.find((t) => t.id === current.objectTypeId);
  const links = current ? [...relationships.values()].filter((r) => r.sourceId === current.id || r.targetId === current.id) : [];
  const total = selected ? totals.get(selected) : undefined;

  return (
    <div className="explorer">
      <div className="explorer-search">
        <label><span className="sr-only">{tr('Find an object to start from')}</span>
          <input type="search" placeholder={tr('Find an object to start from')} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {q && (
          <ul>
            {results.data?.items.map((o) => (
              <li key={o.id}><button onClick={() => { setQ(''); void expand(o.id, objects.size === 0); }}><span>{o.name}</span><span className="muted">{metamodel.objectTypes.find((t) => t.id === o.objectTypeId)?.name}</span></button></li>
            ))}
            {results.data?.items.length === 0 && <li className="muted">{tr('Nothing found.')}</li>}
          </ul>
        )}
        <ErrorMessage error={error} />
      </div>
      {current && (
        <aside className="explorer-side" aria-label={tr('Details')}>
          <h3>{current.name}</h3>
          <p className="muted">{currentType?.name}</p>
          {currentType?.attributes.filter((a) => current.attributes[a.key] !== undefined && a.type !== 'reference' && a.type !== 'user').slice(0, 6).map((a) => {
            const v = current.attributes[a.key];
            return <p key={a.key}><strong>{a.name}:</strong> {Array.isArray(v) ? v.join(', ') : withUnit(String(v), a.unit)}</p>;
          })}
          <div className="row">
            <button className="primary" onClick={() => void expand(current.id)} disabled={expanded.has(current.id)}>{tr('Expand neighbours')}</button>
            <Link className="button" to={`/objects/${current.id}`}>{tr('Open')}</Link>
          </div>
          {total !== undefined && total > links.length && <p className="muted">{tr('Showing {{shown, number}} of {{count, number}} relationships. Open the object to see them all.', { shown: links.length, count: total })}</p>}
          <h4>{tr('Relationships shown')}</h4>
          <ul className="plain">
            {links.map((r) => {
              const t = relationshipTypeOf(metamodel, r.relationshipTypeId);
              const out = r.sourceId === current.id;
              const other = objects.get(out ? r.targetId : r.sourceId);
              return <li key={r.id}>{out ? t?.name : t?.inverseName} <button className="link" onClick={() => setSelected(other?.id ?? null)}>{other?.name}</button></li>;
            })}
            {links.length === 0 && <li className="muted">{tr('None shown yet. Expand to see them.')}</li>}
          </ul>
        </aside>
      )}
      <FocusContext.Provider value={{ lit }}>
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} colorMode={theme} nodesConnectable={false} nodesDraggable={false} minZoom={0.05} maxZoom={2} deleteKeyCode={null}
          onNodeClick={(_, n) => setSelected(n.id)} onNodeDoubleClick={(_, n) => void expand(n.id)} onPaneClick={() => setSelected(null)}
          onNodeMouseEnter={(_, n) => setHovered(n.id)} onNodeMouseLeave={() => setHovered(null)}
        >
          <Background variant={BackgroundVariant.Dots} size={1.5} color="var(--grid)" bgColor="var(--canvas)" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </FocusContext.Provider>
      {objects.size === 0 && <div className="empty-canvas" role="status">{tr('Find an object to begin. Then select any object and expand its neighbours, one step at a time.')}</div>}
    </div>
  );
}

export function ExplorerPage() {
  const { M, workspace } = useSession();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  if (!workspace) return <p>{tr('There are no workspaces yet.')}</p>;
  if (mm.error) return <ErrorMessage error={mm.error} />;
  if (!mm.data) return <p>{tr('Loading')}</p>;
  return <ReactFlowProvider><Explorer metamodel={mm.data} /></ReactFlowProvider>;
}
