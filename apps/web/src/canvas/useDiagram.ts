import { DEFAULT_DIAGRAM_SETTINGS, type ConnectorLine, type DiagramOpInput, type DiagramSettings } from '@flow-ea/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { ModelObject, ModelRelationship } from '../session';
import { applyLocal, type CanvasLayout, type Placement } from './ops';
import { useLive } from './useLive';

export interface DiagramInfo {
  id: string; diagramTypeId: string; subjectObjectId: string | null; name: string; description: string;
  settings: DiagramSettings; pinned: boolean; version: number; domainId: string | null;
}
export interface DrillTarget { objectId: string; children: number; diagramId: string | null }
/** The diagram one level up from this one's subject (3.9). */
export interface ParentDiagram { id: string; name: string; subjectName: string }
interface FullDiagram {
  diagram: DiagramInfo;
  subject: ModelObject | null;
  /** The subject's children, drawn inside its boundary (3.31). */
  subjectChildren: string[];
  parentDiagram: ParentDiagram | null;
  elements: (Placement & { objectId: string })[];
  objects: ModelObject[];
  relationships: ModelRelationship[];
  drill: DrillTarget[];
  boundaryMembers: Record<string, string[]>;
  connectors: ConnectorLine[];
  connectorObjects: ModelObject[];
}
interface OpsResult { version: number; inverse: DiagramOpInput[]; addedRelationships: ModelRelationship[]; addedConnectors: ConnectorLine[]; connectorObjects: ModelObject[] }

export type SaveState = 'saved' | 'saving' | 'retrying';

/** A batch the server has accepted, at the version it made. From this browser's request, or another's over the socket. */
interface Confirmed {
  version: number; ops: DiagramOpInput[]; batchId: string | null; mine: boolean;
  addedRelationships: ModelRelationship[]; addedConnectors: ConnectorLine[]; connectorObjects: ModelObject[];
}
interface Unconfirmed { batchId: string; ops: DiagramOpInput[] }

/** How long a missing version may stay missing before the diagram reloads instead of waiting. */
const GAP_MS = 1500;
/** Changes elsewhere often come in bursts, such as several fields saved, so the diagram reloads once. */
const CHANGED_MS = 400;
const METAMODEL_KINDS = new Set(['object_type', 'relationship_type', 'diagram_type', 'attribute', 'status']);

/**
 * Holds one diagram and saves every change as it happens (N12). Changes show immediately and are
 * sent to the server in order. A network failure keeps retrying, so nothing is lost, and a refusal
 * reloads the true state and reports why. Undo covers this session's own changes (16.2).
 *
 * Several people can edit at once (N4). The server puts batches in order by version. This keeps the
 * layout the server has confirmed apart from this browser's batches not yet confirmed, and shows the
 * second replayed on the first, so another's change lands under one's own. When two people move the
 * same card, the later move wins.
 */
export function useDiagram(workspacePath: string, id: string) {
  const url = `${workspacePath}/diagrams/${id}`;
  const qc = useQueryClient();
  const [info, setInfo] = useState<DiagramInfo | null>(null);
  const [subject, setSubject] = useState<ModelObject | null>(null);
  const [subjectChildren, setSubjectChildren] = useState<ReadonlySet<string>>(new Set());
  const [parentDiagram, setParentDiagram] = useState<ParentDiagram | null>(null);
  const [layout, setLayout] = useState<CanvasLayout>({ elements: new Map(), edges: new Set(), connectors: new Set(), settings: DEFAULT_DIAGRAM_SETTINGS });
  // Every connector line this session knows of, shown or not, so undo can bring one back (3.24).
  const [lines, setLines] = useState<ReadonlyMap<string, ConnectorLine>>(new Map());
  const [objects, setObjects] = useState<ReadonlyMap<string, ModelObject>>(new Map());
  const [relationships, setRelationships] = useState<ReadonlyMap<string, ModelRelationship>>(new Map());
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [loadError, setLoadError] = useState<unknown>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const [drill, setDrill] = useState<ReadonlyMap<string, DrillTarget>>(new Map());
  const [boundaryMembers, setBoundaryMembers] = useState<Record<string, string[]>>({});

  // The queue runs after renders have moved on, so it reads current values from refs.
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const relationshipsRef = useRef(relationships);
  relationshipsRef.current = relationships;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  /** The layout as the server has it, at `version`. */
  const confirmed = useRef<CanvasLayout>(layout);
  const version = useRef(0);
  const unconfirmed = useRef<Unconfirmed[]>([]);
  /** Batches that arrived ahead of one still missing. */
  const ahead = useRef(new Map<number, Confirmed>());
  /** Changes a viewer makes only to their own view, such as collapsing a card. */
  const localOnly = useRef<DiagramOpInput[][]>([]);
  const gapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const changedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const undoStack = useRef<DiagramOpInput[][]>([]);
  const redoStack = useRef<DiagramOpInput[][]>([]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const mounted = useRef(true);
  /** Whether the live socket is up, so a missing version can be expected to arrive on it. */
  const liveUp = useRef(false);

  const syncHistory = () => setHistory({ undo: undoStack.current.length, redo: redoStack.current.length });

  /** Shows the confirmed layout with this browser's unconfirmed batches, and view-only changes, on top. */
  const recompute = useCallback(() => {
    let next = confirmed.current;
    for (const b of unconfirmed.current) next = applyLocal(next, b.ops, relationshipsRef.current, linesRef.current);
    for (const ops of localOnly.current) next = applyLocal(next, ops, relationshipsRef.current, linesRef.current);
    layoutRef.current = next;
    setLayout(next);
  }, []);

  const learn = useCallback((added: ModelRelationship[], addedLines: ConnectorLine[] = [], lineObjects: ModelObject[] = []) => {
    if (added.length) {
      const merged = new Map(relationshipsRef.current);
      for (const r of added) merged.set(r.id, r);
      relationshipsRef.current = merged;
      setRelationships(merged);
    }
    if (lineObjects.length) setObjects((prev) => new Map([...prev, ...lineObjects.map((o) => [o.id, o] as const)]));
    if (addedLines.length) {
      const mergedLines = new Map([...linesRef.current, ...addedLines.map((l) => [l.id, l] as const)]);
      linesRef.current = mergedLines;
      setLines(mergedLines);
    }
  }, []);

  /** Loads the true state. Only from inside the queue, or before anything is queued, so no request is in flight. */
  const load = useCallback(async () => {
    const full = await api.get<FullDiagram>(url);
    setInfo(full.diagram);
    setSubject(full.subject);
    setSubjectChildren((prev) => (sameSet(prev, full.subjectChildren) ? prev : new Set(full.subjectChildren)));
    setParentDiagram(full.parentDiagram);
    setDrill(new Map(full.drill.map((x) => [x.objectId, x])));
    setBoundaryMembers(full.boundaryMembers);
    // Fresh objects replace what was known, so a rename elsewhere shows. One that has not changed stays the
    // same object, so its card is not rebuilt, which a reload after every change elsewhere would otherwise do.
    setObjects((prev) => {
      const next = new Map(prev);
      for (const o of [...full.objects, ...full.connectorObjects]) if (prev.get(o.id)?.version !== o.version) next.set(o.id, o);
      return next;
    });
    const mergedRels = new Map(relationshipsRef.current);
    for (const r of full.relationships) if (mergedRels.get(r.id)?.version !== r.version) mergedRels.set(r.id, r);
    relationshipsRef.current = mergedRels;
    setRelationships(mergedRels);
    const mergedLines = new Map([...linesRef.current, ...full.connectors.map((l) => [l.id, l] as const)]);
    linesRef.current = mergedLines;
    setLines(mergedLines);
    confirmed.current = {
      elements: new Map(full.elements.map((e) => [e.objectId, { x: e.x, y: e.y, width: e.width, height: e.height }])),
      edges: new Set(full.relationships.map((r) => r.id)),
      connectors: new Set(full.connectors.map((l) => l.id)),
      settings: full.diagram.settings,
    };
    version.current = full.diagram.version;
    for (const v of [...ahead.current.keys()]) if (v <= version.current) ahead.current.delete(v);
    localOnly.current = [];
    clearTimeout(gapTimer.current);
    recompute();
  }, [url, recompute]);

  /** Runs tasks one at a time, in order. A quiet task, such as a reload, does not show as saving. */
  const enqueue = useCallback((task: () => Promise<void>, quiet = false) => {
    if (!quiet) {
      pending.current++;
      setSaveState('saving');
    }
    const run = queue.current.then(task).finally(() => {
      if (quiet) return;
      pending.current--;
      if (pending.current === 0) setSaveState((s) => (s === 'retrying' ? s : 'saved'));
    });
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  /** Reloads after whatever is being sent now, keeping batches not yet sent on top. */
  const reload = useCallback(() => enqueue(load, true).catch(setLoadError), [enqueue, load]);

  /** Takes in confirmed batches in version order. A gap waits briefly for the missing one, then reloads. */
  const confirm = useCallback((b: Confirmed) => {
    if (b.version <= version.current) return;
    ahead.current.set(b.version, b);
    let changed = false;
    for (let next = ahead.current.get(version.current + 1); next; next = ahead.current.get(version.current + 1)) {
      ahead.current.delete(next.version);
      learn(next.addedRelationships, next.addedConnectors, next.connectorObjects);
      let c = applyLocal(confirmed.current, next.ops, relationshipsRef.current, linesRef.current);
      if (next.addedRelationships.length || next.addedConnectors.length) {
        c = { ...c, edges: new Set([...c.edges, ...next.addedRelationships.map((r) => r.id)]), connectors: new Set([...c.connectors, ...next.addedConnectors.map((l) => l.id)]) };
      }
      confirmed.current = c;
      version.current = next.version;
      if (next.batchId) unconfirmed.current = unconfirmed.current.filter((u) => u.batchId !== next.batchId);
      // Undoing must not move back a card someone else has since moved.
      if (!next.mine) {
        const moved = movedObjects(next.ops);
        if (moved.size) {
          undoStack.current = undoStack.current.map((ops) => withoutMoves(ops, moved)).filter((ops) => ops.length);
          redoStack.current = redoStack.current.map((ops) => withoutMoves(ops, moved)).filter((ops) => ops.length);
          syncHistory();
        }
      }
      changed = true;
    }
    if (changed) recompute();
    clearTimeout(gapTimer.current);
    // Without the socket, nothing will fill the gap, so reload straight away.
    if (ahead.current.size) gapTimer.current = setTimeout(() => { void reload(); }, liveUp.current ? GAP_MS : 0);
  }, [learn, recompute, reload]);

  useEffect(() => {
    mounted.current = true;
    load().then(() => {
      loaded.current = true;
      if (readyVersion.current > version.current) void reload();
    }).catch(setLoadError);
    return () => {
      mounted.current = false;
      clearTimeout(gapTimer.current);
      clearTimeout(changedTimer.current);
    };
  }, [load]);

  // Changes still on their way would be lost if the tab closed now, so the browser asks first (N12).
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current > 0) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const batchIds = useRef(new Set<string>());
  const loaded = useRef(false);
  const readyVersion = useRef(0);
  const live = useLive(url, {
    // Before the first load is in, it will bring the diagram as it is, unless it was asked for before the version the socket reports.
    ready: (m) => { readyVersion.current = m.version; if (loaded.current && m.version !== version.current) void reload(); },
    ops: (m) => confirm({
      version: m.version, ops: m.ops, batchId: m.batchId, mine: !!m.batchId && batchIds.current.has(m.batchId),
      addedRelationships: m.addedRelationships as unknown as ModelRelationship[], addedConnectors: m.addedConnectors,
      connectorObjects: m.connectorObjects as unknown as ModelObject[],
    }),
    changed: (m) => {
      if (METAMODEL_KINDS.has(m.kind)) void qc.invalidateQueries({ queryKey: ['metamodel'] });
      clearTimeout(changedTimer.current);
      changedTimer.current = setTimeout(() => { void reload(); }, CHANGED_MS);
    },
  });

  liveUp.current = live.connected;

  /** Sends one batch, retrying while the network is down. Returns null if the server refused it. */
  const post = useCallback(async (batch: Unconfirmed): Promise<OpsResult | null> => {
    for (let attempt = 0; mounted.current; attempt++) {
      try {
        const result = await api.post<OpsResult>(`${url}/ops`, { ops: batch.ops, batchId: batch.batchId }, { route: 'canvas' });
        setSaveState(pending.current > 1 ? 'saving' : 'saved');
        return result;
      } catch (e) {
        if (e instanceof ApiError && e.status < 500) {
          setOpError(e.message);
          unconfirmed.current = unconfirmed.current.filter((u) => u !== batch);
          await load().catch(setLoadError);
          return null;
        }
        setSaveState('retrying');
        await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** attempt, 8000)));
      }
    }
    return null;
  }, [url, load]);

  /** Shows a batch at once, as one not yet confirmed. */
  const begin = useCallback((ops: DiagramOpInput[]): Unconfirmed => {
    const batch = { batchId: crypto.randomUUID(), ops };
    batchIds.current.add(batch.batchId);
    unconfirmed.current = [...unconfirmed.current, batch];
    recompute();
    return batch;
  }, [recompute]);

  const finish = useCallback((batch: Unconfirmed, result: OpsResult) => {
    confirm({ version: result.version, ops: batch.ops, batchId: batch.batchId, mine: true, addedRelationships: result.addedRelationships, addedConnectors: result.addedConnectors, connectorObjects: result.connectorObjects });
  }, [confirm]);

  /** A change to this viewer's own view only, which is never saved. */
  const showLocally = useCallback((ops: DiagramOpInput[]) => {
    localOnly.current = [...localOnly.current, ops];
    recompute();
  }, [recompute]);

  /**
   * Applies one user action. Everything in the batch is one undo step (17.10). A silent change is
   * one the model caused rather than the user, such as a lane's membership, so undo leaves it alone.
   */
  const send = useCallback((ops: DiagramOpInput[], options: { silent?: boolean } = {}) => {
    setOpError(null);
    const batch = begin(ops);
    return enqueue(async () => {
      const result = await post(batch);
      if (!result) return;
      finish(batch, result);
      if (options.silent) return;
      undoStack.current.push(result.inverse);
      redoStack.current = [];
      syncHistory();
    });
  }, [begin, enqueue, finish, post]);

  const replay = useCallback((from: typeof undoStack, to: typeof undoStack) => enqueue(async () => {
    const ops = from.current.pop();
    syncHistory();
    if (!ops) return;
    setOpError(null);
    const batch = begin(ops);
    const result = await post(batch);
    if (!result) return;
    finish(batch, result);
    to.current.push(result.inverse);
    syncHistory();
  }), [begin, enqueue, finish, post]);

  const undo = useCallback(() => replay(undoStack, redoStack), [replay]);
  const redo = useCallback(() => replay(redoStack, undoStack), [replay]);

  const rememberObject = useCallback((o: ModelObject) => setObjects((prev) => new Map(prev).set(o.id, o)), []);
  const rememberRelationship = useCallback((r: ModelRelationship) => {
    const merged = new Map(relationshipsRef.current).set(r.id, r);
    relationshipsRef.current = merged;
    setRelationships(merged);
  }, []);

  /** Learns of connector lines and their objects before they are shown, so showing them locally can draw them. */
  const rememberLines = useCallback((added: ConnectorLine[], lineObjects: ModelObject[] = []) => learn([], added, lineObjects), [learn]);

  return {
    lines, rememberLines,
    info, setInfo, subject, setSubject, subjectChildren, setSubjectChildren, parentDiagram, layout, objects, relationships, saveState, loadError, opError, setOpError, history,
    send, undo, redo, reload, rememberObject, rememberRelationship, showLocally, drill, boundaryMembers,
    live,
  };
}

const sameSet = (a: ReadonlySet<string>, b: readonly string[]) => a.size === b.length && b.every((x) => a.has(x));

/** The cards a batch moves. */
function movedObjects(ops: DiagramOpInput[]): Set<string> {
  const ids = new Set<string>();
  for (const op of ops) if (op.op === 'move_elements') for (const m of op.moves) ids.add(m.objectId);
  return ids;
}

/** A batch without its moves of these cards. */
function withoutMoves(ops: DiagramOpInput[], ids: ReadonlySet<string>): DiagramOpInput[] {
  return ops.flatMap((op): DiagramOpInput[] => {
    if (op.op !== 'move_elements') return [op];
    const moves = op.moves.filter((m) => !ids.has(m.objectId));
    return moves.length ? [{ op: 'move_elements', moves }] : [];
  });
}
