import { withUnit } from '../units';
import { CARD_HEIGHT, CARD_WIDTH, calloutAttributeChoices, cardAttributesShown, isUnset, LEANIX_LINK_ATTRIBUTE, usesLeanix, canContain, connectorOf, containmentChoices, dataModelEnds, drawnAsCard, drawnParentId, familyOf, hiddenWithin, isConnectorType, isDrawnBoundary, withoutLinesTo, type DrawnLine, lineLabelOf, nestedLayout, placeableTypeIds, type Boundary, type ConnectorLine, type ContainmentChoice, type DiagramOpInput, type RelationshipType, type NestedPlacement, type Metamodel, type ObjectType } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Background, BackgroundVariant, ConnectionMode, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, SelectionMode, useEdgesState, useKeyPress, useNodesState, useReactFlow,
  type Connection, type EdgeChange, type FinalConnectionState, type NodeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical,
  AlignVerticalDistributeCenter, ArrowLeft, LayoutGrid, Maximize, Minus, PanelLeft, PanelRight, PanelsTopLeft, Plus, Redo2, Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { DeleteObjectDialog } from '../components/DeleteObjectDialog';
import { Modal } from '../components/Modal';
import { ErrorMessage, useAction } from '../components/ui';
import { SubjectDiagramDialog } from '../components/SubjectTypes';
import { safeUrl } from '../lib/links';
import { useSession, type ModelObject, type ModelRelationship } from '../session';
import { legibleColour, ThemeSelect, TOKENS, useTheme } from '../theme';
import { HelpLink } from '../components/HelpLink';
import './canvas.css';
import { depthOf, nestedIn, reconcileBoundaries, regroup, renest, withoutBoundary } from './boundaries';
import { DrawBoundary, type DrawnRect } from './DrawBoundary';
import { BoundaryNode, type BoundaryFlowNode } from './BoundaryNode';
import { ChooseTypeDialog, NestingChoiceDialog, ShowRelatedDialog, TakeOutDialog, type NestingAnswer } from './CanvasDialogs';
import { ConnectDialog } from './ConnectDialog';
import { ConnectorDetails } from './ConnectorDetails';
import { exportDiagramImage } from './exportImage';
import { ExportMenu } from './ExportMenu';
import { FloatingPanel, usePanelLayout } from './FloatingPanel';
import { Legend } from './Legend';
import { CatalogueView, MatrixView } from './Views';
import { BoundaryDetails, DiagramDetails, DrawnLineDetails, ObjectDetails, RelationshipBundleDetails, RelationshipDetails } from './DetailsPanel';
import { BrowseObjectsDialog } from './BrowseObjectsDialog';
import { align, distribute, gridBelow, gridLayout, layeredLayout, type AlignMode, type Positioned } from './layout';
import { freeEndsOps } from './lineEnds';
import { CalloutNode, type CalloutChoice, type CalloutFlowNode, type CalloutView } from './CalloutNode';
import { CanvasActionsContext, ObjectNode, type CanvasActions, type ObjectFlowNode, type ObjectNodeData } from './ObjectNode';
import { DRAG_NAME, DRAG_OBJECT, DRAG_TYPE, Palette } from './Palette';
import { AddConnected } from './AddConnected';
import { quickCreateBody } from './quickCreate';
import { defaultValues } from '../components/AttributeForm';
import { RelationshipEdge, type RelationshipFlowEdge } from './RelationshipEdge';
import { NewObjectDialog } from './NewObjectDialog';
import { useDiagram, type DiagramInfo } from './useDiagram';
import { LivePeople, LivePresence } from './LivePresence';
import { ShareButton } from './ShareDialog';
import type { PresenceState } from '@flow-ea/shared';
import { tr } from '../i18n';

const nodeTypes = { object: ObjectNode, boundary: BoundaryNode, callout: CalloutNode };
type CanvasNode = ObjectFlowNode | BoundaryFlowNode | CalloutFlowNode;
/** Shared by every card without callouts, so that those cards do not re-render when another's change (3.43). */
const NO_CALLOUTS: CalloutView[] = [];
/** An attribute's value as a card or callout writes it, with a dash where there is none. */
const attributeText = (v: unknown, unit: string | null) => (isUnset(v) ? '–' : typeof v === 'number' ? withUnit(String(v), unit) : Array.isArray(v) ? v.join(', ') : v === true ? tr('Yes') : v === false ? tr('No') : String(v));
const isObjectNode = (n: CanvasNode): n is ObjectFlowNode => n.type === 'object';
const edgeTypes = { relationship: RelationshipEdge };
/** A connector's lines between two cards are drawn as one edge with this id prefix (3.24). */
const CONNECTOR_EDGE = 'connector:';
/** Relationships whose type bundles parallel lines, between the same two cards, are drawn as one edge with this id prefix. */
const BUNDLE_EDGE = 'bundle:';
/** A line drawn by hand to or from a boundary, on this diagram only (3.40), has this id prefix. */
const DRAWN_EDGE = 'drawn:';
const DASHES = { solid: undefined, dashed: '7 5', dotted: '2 4' } as const;
const PARALLEL_GAP = 16;
/** Keeps fitted content clear of the floating panels, so nothing lands underneath one. */
const FIT_PADDING = { top: '84px', left: '268px', right: '318px', bottom: '72px' } as const;

/** Remembered between visits (17.3). */
function useRemembered(key: string, initial: boolean) {
  const full = `flow-ea.canvas.${key}`;
  const [value, set] = useState(() => (localStorage.getItem(full) ?? String(initial)) === 'true');
  useEffect(() => { localStorage.setItem(full, String(value)); }, [full, value]);
  return [value, set] as const;
}

const isTyping = (t: EventTarget | null) => {
  const e = t as HTMLElement | null;
  return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable || !!e.closest('dialog'));
};

function Canvas({ metamodel, diagramId }: { metamodel: Metamodel; diagramId: string }) {
  // canEdit changes this diagram. canModel changes the model as well, which a read-only model refuses (15.19).
  const { W, shared, workspace, canWrite: canModel, canDraw: canEdit } = useSession();
  const { theme } = useTheme();
  const d = useDiagram(W, diagramId);
  const flow = useReactFlow<CanvasNode, RelationshipFlowEdge>();
  const navigate = useNavigate();
  const location = useLocation();
  const [nodes, setNodes, onNodesChangeBase] = useNodesState<CanvasNode>([]);
  const [edges, setEdges, onEdgesChangeBase] = useEdgesState<RelationshipFlowEdge>([]);
  const [showPalette, setShowPalette] = useRemembered('palette', true);
  const [showDetails, setShowDetails] = useRemembered('details', true);
  const [showMinimap, setShowMinimap] = useRemembered('minimap', true);
  const [showAll, setShowAll] = useRemembered('overlays', true);
  const panels = usePanelLayout();
  // `from` is the card a line was dragged from, which the new object connects to once it is placed (3.22).
  // `inside` is set when it was dropped inside the subject's boundary, so it becomes a child (3.35).
  const [newType, setNewType] = useState<{ type: ObjectType; at: { x: number; y: number } | null; name?: string | undefined; from?: string | undefined; inside?: boolean } | null>(null);
  const [addingFrom, setAddingFrom] = useState<{ sourceId: string; screen: { x: number; y: number }; at: { x: number; y: number } } | null>(null);
  const closeAddingFrom = useCallback(() => setAddingFrom(null), []);
  const [connecting, setConnecting] = useState<{ sourceId: string; targetId: string | null } | null>(null);
  // The line whose label is being typed over in place, after F2 (3.37).
  const [renamingLine, setRenamingLine] = useState<string | null>(null);
  // A boundary is being dragged out from the palette's Draw section (3.39).
  const [drawing, setDrawing] = useState(false);
  const [deleteObject, setDeleteObject] = useState<string | null>(null);
  const [deleteRelationship, setDeleteRelationship] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [choosingType, setChoosingType] = useState(false);
  const [relatedFor, setRelatedFor] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [nestingChoice, setNestingChoice] = useState<{ child: ModelObject; parent: ModelObject; choices: ContainmentChoice[]; answer: (a: NestingAnswer) => void } | null>(null);
  // Creating an object's diagram asks which neighbours' types to draw (3.31): by drill-down (3.9) or exploding a connector (3.25).
  const [drillFor, setDrillFor] = useState<{ objectId: string; name: string; choices: { id: string; name: string }[]; chosen: string | null; explode?: boolean } | null>(null);
  const [takingOut, setTakingOut] = useState<{ child: ModelObject; parent: ModelObject; relationships: string[]; answer: (remove: boolean) => void } | null>(null);
  const [nestTick, setNestTick] = useState(0);
  const deleting = useAction();
  // While Space is held, cards must not catch the drag, so panning works from anywhere (16.3).
  const panning = useKeyPress('Space');
  const viewed = useRef(false);
  const fitted = useRef(false);

  const diagramType = metamodel.diagramTypes.find((t) => t.id === d.info?.diagramTypeId);
  const panelBackground = TOKENS[theme].panel;

  const colourOf = useCallback((t: ObjectType) => legibleColour(t.colour, panelBackground), [panelBackground]);

  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    void api.post(`${W}/diagrams/${diagramId}/view`).catch(() => undefined);
  }, [W, diagramId]);

  // Card contents, reused while nothing about the object changes, so unrelated cards do not re-render.
  const cardCache = useRef(new WeakMap<ModelObject, { theme: string; chosen: string; data: ObjectNodeData }>());
  const cardData = useCallback((o: ModelObject, chosen: readonly string[] | undefined): ObjectNodeData | null => {
    const type = metamodel.objectTypes.find((t) => t.id === o.objectTypeId);
    if (!type) return null;
    const chosenKey = chosen ? JSON.stringify(chosen) : '';
    const hit = cardCache.current.get(o);
    if (hit && hit.theme === theme && hit.chosen === chosenKey) return hit.data;
    const status = type.statuses.find((s) => s.id === o.statusId) ?? null;
    // The attributes chosen for this card on this diagram, or its first two (3.41). A chosen one with no value still shows.
    const details = cardAttributesShown(type.attributes, o.attributes, chosen).map((a) => `${a.name}: ${attributeText(o.attributes[a.key], a.unit)}`);
    const calloutChoices: CalloutChoice[] = calloutAttributeChoices(type.attributes).map((a) => ({ key: a.key, name: a.name, value: attributeText(o.attributes[a.key], a.unit) }));
    const data: ObjectNodeData = {
      object: o, type, status, details, chosenAttributes: chosen ? [...chosen] : null, colour: colourOf(type),
      leanixUrl: usesLeanix(metamodel) && !shared ? safeUrl(o.attributes[LEANIX_LINK_ATTRIBUTE.key]) : null,
      statusColour: status ? legibleColour(status.colour, panelBackground) : null,
      container: false, nested: false, minWidth: 120, minHeight: 60, expand: null, boundary: null, locked: false,
      callouts: NO_CALLOUTS, calloutChoices, calloutsShown: false,
    };
    cardCache.current.set(o, { theme, chosen: chosenKey, data });
    return data;
  }, [metamodel, theme, colourOf, panelBackground, shared]);

  const settings = d.layout.settings;
  // The subject is drawn as a boundary holding its children, whether or not other containment is drawn (3.31).
  const subjectId = d.info?.subjectObjectId ?? null;
  const subjectInfo = useMemo(
    () => (subjectId && d.layout.elements.has(subjectId) ? { id: subjectId, children: d.subjectChildren } : null),
    [subjectId, d.subjectChildren, d.layout.elements],
  );
  /** Connector objects drawn as cards on this diagram: its subject, and those switched to cards (3.38). */
  const isCardHere = useCallback((objectId: string) => drawnAsCard(settings, subjectId, objectId), [settings, subjectId]);
  /**
   * Connector types this diagram draws as cards, because one of their objects on it was switched to a card,
   * with their subtypes (3.38).
   */
  const cardTypes = useMemo(() => new Set((settings.cards ?? []).flatMap((id) => {
    const o = d.layout.elements.has(id) ? d.objects.get(id) : undefined;
    return o ? familyOf(metamodel.objectTypes, o.objectTypeId) : [];
  })), [settings.cards, d.layout.elements, d.objects, metamodel]);
  /** Whether adding this object here draws it as lines rather than as a card (1.20, 3.38). */
  const drawnAsLine = useCallback((o: ModelObject) => isConnectorType(metamodel, o.objectTypeId) && !isCardHere(o.id) && !cardTypes.has(o.objectTypeId),
    [metamodel, isCardHere, cardTypes]);
  /** Whether a type can be added here as cards: any but a connector type, unless this diagram draws that type as cards (3.38). */
  const addableAsCard = useCallback((typeId: string) => !isConnectorType(metamodel, typeId) || cardTypes.has(typeId), [metamodel, cardTypes]);
  const parentOf = useCallback((o: ModelObject) => (settings.showContainment
    ? drawnParentId(settings, o, subjectInfo)
    : subjectInfo?.children.has(o.id) ? subjectInfo.id : null), [settings, subjectInfo]);
  const { nesting, hiddenBy } = useMemo(() => {
    if (!settings.showContainment && !subjectInfo) return { nesting: null, hiddenBy: new Map<string, string>() };
    const items = [...d.layout.elements].flatMap(([id, e]) => {
      const o = d.objects.get(id);
      return o ? [{ id, parentId: parentOf(o), ...e }] : [];
    });
    const hidden = hiddenWithin(items, settings.showContainment ? settings.collapsed : []);
    return { nesting: nestedLayout(items.filter((i) => !hidden.has(i.id)), settings.nested), hiddenBy: hidden };
  }, [settings.showContainment, settings.nested, settings.collapsed, d.layout.elements, d.objects, parentOf, subjectInfo]);
  const placedChildren = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of d.layout.elements.keys()) {
      const o = d.objects.get(id);
      const parent = o && drawnParentId(settings, o, subjectInfo);
      if (parent && d.layout.elements.has(parent)) counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
    return counts;
  }, [d.layout.elements, d.objects, settings.hierarchy, subjectInfo]); // eslint-disable-line react-hooks/exhaustive-deps
  const boundaryData = useMemo(() => ({ up: d.parentDiagram ? { id: d.parentDiagram.id, name: d.parentDiagram.subjectName } : null }), [d.parentDiagram]);
  /** The subject and its children stay on the diagram while they are (3.32). */
  const isLocked = useCallback((id: string) => id === subjectInfo?.id || !!subjectInfo?.children.has(id), [subjectInfo]);

  /**
   * Each card's callouts, as they read now (3.43). One whose attribute has left the object's type, or
   * can no longer be shown, is left out, and so is every one on a share link, whose settings hold none.
   */
  const calloutsByObject = useMemo(() => {
    const by = new Map<string, CalloutView[]>();
    for (const [id, c] of Object.entries(settings.callouts ?? {})) {
      const o = d.objects.get(c.objectId);
      const type = o && metamodel.objectTypes.find((t) => t.id === o.objectTypeId);
      if (!o || !type) continue;
      let view: CalloutView;
      if (c.attribute !== undefined) {
        const a = calloutAttributeChoices(type.attributes).find((x) => x.key === c.attribute);
        if (!a) continue;
        view = { id, label: a.name, value: attributeText(o.attributes[a.key], a.unit), attribute: a.key };
      } else {
        view = { id, label: tr('Note'), value: c.text ?? '', text: c.text };
      }
      by.set(c.objectId, [...(by.get(c.objectId) ?? []), view]);
    }
    return by;
  }, [settings.callouts, d.objects, metamodel]);

  // Cards whose callouts this person has showing (3.43). Hidden until wanted, and never saved, so it changes nothing for others.
  const [shownCallouts, setShownCallouts] = useState<ReadonlySet<string>>(() => new Set());
  const showCallouts = useCallback((objectId: string, show: boolean) => setShownCallouts((now) => {
    if (now.has(objectId) === show) return now;
    const next = new Set(now);
    if (show) next.add(objectId); else next.delete(objectId);
    return next;
  }), []);

  // Cards dropped or resized whose new place is not saved yet. A reload meanwhile must not put them back.
  const settling = useRef(new Set<string>());

  // The diagram state is the source of truth for nodes, and React Flow keeps selection and live drags.
  useEffect(() => {
    setNodes((previous) => {
      const byId = new Map(previous.map((n) => [n.id, n]));
      const next: CanvasNode[] = [];
      for (const b of settings.boundaries) {
        const p = byId.get(b.id) as BoundaryFlowNode | undefined;
        // Lanes and ruled boundaries lie beneath drawn ones, and a drawn one nested in another lies above it, so it can be picked up (3.39).
        const zIndex = isDrawnBoundary(b) ? -100 + Math.min(depthOf(settings.boundaries, b.id), 90) : -200;
        if (p && p.data.boundary === b && p.data.canEdit === canEdit && p.zIndex === zIndex) { next.push(p); continue; }
        const rule = b.rule;
        const ruleLabel = rule?.kind === 'relationship' ? metamodel.relationshipTypes.find((t) => t.id === rule.relationshipTypeId)?.name ?? null : null;
        next.push({
          ...(p ?? { selected: false }), id: b.id, type: 'boundary', position: { x: b.x, y: b.y }, width: b.width, height: b.height,
          zIndex, draggable: canEdit, connectable: false, ariaLabel: b.kind === 'lane' ? tr('Lane: {{name}}', { name: b.label }) : tr('Boundary: {{name}}', { name: b.label }),
          data: { boundary: b, canEdit, ruleLabel },
        });
      }
      const cardSizes = new Map<string, { width: number; height: number; name: string; choices: CalloutChoice[] }>();
      const nestedIds = nesting ? new Set([...nesting.values()].flatMap((n) => (n.parentId ? [n.parentId] : []))) : new Set<string>();
      const entries = nesting ? [...nesting.keys()] : [...d.layout.elements.keys()];
      for (const id of entries) {
        const e = nesting?.get(id) ?? d.layout.elements.get(id);
        const o = d.objects.get(id);
        const base = o && cardData(o, settings.cardAttributes?.[id]);
        if (!base || !e) continue;
        const parentId = nesting?.get(id)?.parentId ?? null;
        const hasChildren = nestedIds.has(id);
        const target = d.drill.get(id);
        const placedKids = placedChildren.get(id) ?? 0;
        // On a hierarchy diagram (3.30) only what the diagram nests counts, not the object's own children.
        const children = settings.hierarchy ? placedKids : Math.max(target?.children ?? 0, placedKids);
        const isSubject = id === subjectInfo?.id;
        const boundary = isSubject ? boundaryData : null;
        const locked = isLocked(id);
        // A connector object drawn as a card by choice can go back to being drawn as lines (3.38).
        const asConnector = id !== subjectId && isConnectorType(metamodel, o.objectTypeId);
        // The boundary always shows what it holds, so it has nothing to expand.
        const expand = !isSubject && children > 0 && (canEdit || (settings.showContainment && placedKids > 0))
          ? { expanded: settings.showContainment && placedKids > 0 && !settings.collapsed.includes(id), count: children }
          : null;
        const shown = nesting?.get(id);
        const callouts = calloutsByObject.get(id) ?? NO_CALLOUTS;
        const calloutsShown = shownCallouts.has(id);
        cardSizes.set(id, { width: e.width, height: e.height, name: o.name, choices: base.calloutChoices });
        const minWidth = shown?.minWidth ?? 120;
        const minHeight = shown?.minHeight ?? 60;
        const p = byId.get(id) as ObjectFlowNode | undefined;
        // A card being dragged stays under the pointer, even if someone else's change arrives meanwhile (N4).
        if (p && (p.dragging || settling.current.has(id))) { next.push(p); continue; }
        const sameExpand = p?.data.expand?.expanded === expand?.expanded && p?.data.expand?.count === expand?.count;
        if (p && p.data.object === o && p.data.status === base.status && p.data.details === base.details && p.data.colour === base.colour && sameExpand && p.data.minWidth === minWidth && p.data.minHeight === minHeight && p.data.container === hasChildren && p.data.nested === !!parentId
          && p.data.boundary === boundary && p.data.locked === locked && p.data.asConnector === asConnector && p.data.callouts === callouts && p.data.calloutChoices === base.calloutChoices && p.data.calloutsShown === calloutsShown
          && p.parentId === (parentId ?? undefined) && p.position.x === e.x && p.position.y === e.y && p.width === e.width && p.height === e.height) {
          next.push(p);
        } else {
          const data: ObjectNodeData = { ...base, container: hasChildren, nested: !!parentId, minWidth, minHeight, expand, boundary, locked, asConnector, callouts, calloutsShown };
          const { parentId: _old, ...rest } = (p ?? { selected: false }) as Partial<ObjectFlowNode>;
          next.push({
            ...rest, id, type: 'object', data, position: { x: e.x, y: e.y }, width: e.width, height: e.height, ...(parentId ? { parentId } : {}),
            ariaLabel: boundary ? tr('Boundary of {{name}}, this diagram’s subject', { name: data.object.name }) : `${data.type.name}: ${data.object.name}`,
          } as ObjectFlowNode);
        }
      }
      // Callouts come after the cards, since React Flow needs a parent before its children (3.43).
      // A callout on a card that is not drawn, being hidden inside another or off the diagram, is not drawn either.
      for (const [objectId, views] of calloutsByObject) {
        const card = cardSizes.get(objectId);
        if (!card || !shownCallouts.has(objectId)) continue;
        for (const view of views) {
          const c = settings.callouts[view.id]!;
          const p = byId.get(view.id) as CalloutFlowNode | undefined;
          if (p && (p.dragging || settling.current.has(view.id))) { next.push(p); continue; }
          if (p && p.data.view === view && p.data.choices === card.choices && p.data.canEdit === canEdit && p.data.card.width === card.width && p.data.card.height === card.height
            && p.position.x === c.dx && p.position.y === c.dy && p.parentId === objectId) { next.push(p); continue; }
          next.push({
            ...(p ?? { selected: false }), id: view.id, type: 'callout', parentId: objectId, position: { x: c.dx, y: c.dy },
            draggable: canEdit, connectable: false, deletable: false,
            ariaLabel: tr('Callout on {{name}}: {{label}}, {{value}}', { name: card.name, label: view.label, value: view.value }),
            data: { view, choices: card.choices, objectName: card.name, card: { width: card.width, height: card.height }, canEdit },
          });
        }
      }
      return next;
    });
  }, [d.layout.elements, d.objects, d.drill, cardData, setNodes, nesting, settings.boundaries, settings.showContainment, settings.collapsed, settings.hierarchy, settings.cardAttributes, settings.callouts, calloutsByObject, shownCallouts, placedChildren, nestTick, canEdit, diagramId, metamodel, subjectInfo, subjectId, boundaryData, isLocked]);

  // Membership of a ruled lane or boundary comes from the model, so objects go where it says (3.13).
  const typeOfId = useCallback((id: string) => metamodel.objectTypes.find((t) => t.id === id), [metamodel]);
  useEffect(() => {
    if (!d.info) return;
    const nested = new Set([...(nesting ? [...nesting].filter(([, n]) => n.parentId).map(([id]) => id) : []), ...hiddenBy.keys()]);
    const moves = reconcileBoundaries(d.layout.elements, settings.boundaries, d.objects, typeOfId, d.boundaryMembers, nested);
    if (moves.length === 0) return;
    const ops: DiagramOpInput[] = [{ op: 'move_elements', moves }];
    if (canEdit) void d.send(ops, { silent: true }); else d.showLocally(ops);
  }, [d.info, d.layout.elements, settings.boundaries, d.objects, d.boundaryMembers, typeOfId, canEdit, nesting, hiddenBy]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const isDrawnInside = (inner: string, outer: string) => {
      for (let at = nesting?.get(inner)?.parentId; at; at = nesting?.get(at)?.parentId) if (at === outer) return true;
      return false;
    };
    // A line of a hidden child is drawn to the card that hides it (3.20), and one between a card and its own inside is not drawn.
    const ends = (sourceId: string, targetId: string) => {
      const source = hiddenBy.get(sourceId) ?? sourceId;
      const target = hiddenBy.get(targetId) ?? targetId;
      if (source === target || isDrawnInside(source, target) || isDrawnInside(target, source)) return null;
      return { source, target, rolledUp: source !== sourceId || target !== targetId };
    };
    const relType = (id: string) => metamodel.relationshipTypes.find((x) => x.id === id);

    /**
     * Every edge to draw. Lines between the same two cards, the same way round, are drawn as one with a
     * count only where their relationship type bundles parallel lines; for a connector line that is the
     * type of its consumer end. Everything else is a line of its own, set apart from its neighbours,
     * unless the diagram bundles lines (3.28), which draws those of the same type as one.
     */
    const bundleAll = d.layout.settings.bundleLines;
    type Item =
      | { kind: 'relationship'; id: string; source: string; target: string; rolledUp: boolean; relationship: ModelRelationship; type: RelationshipType }
      | { kind: 'relationships'; id: string; source: string; target: string; rolledUp: boolean; ids: string[]; type?: RelationshipType }
      | { kind: 'connector'; id: string; source: string; target: string; rolledUp: boolean; lines: ConnectorLine[]; ownerId: string | undefined }
      | { kind: 'drawn'; id: string; source: string; target: string; rolledUp: boolean; line: DrawnLine };
    const items = new Map<string, Item>();
    for (const id of d.layout.edges) {
      const r = d.relationships.get(id);
      const t = r && relType(r.relationshipTypeId);
      const e = r && ends(r.sourceId, r.targetId);
      if (!r || !t || !e) continue;
      if (!t.bundle && !bundleAll) { items.set(id, { kind: 'relationship', id, ...e, relationship: r, type: t }); continue; }
      // A type that bundles parallel lines shares a bundle with the other such types; the diagram's own bundling keeps each type apart.
      const key = t.bundle ? `${BUNDLE_EDGE}${e.source}:${e.target}` : `${BUNDLE_EDGE}${e.source}:${e.target}:${t.id}`;
      const b = items.get(key);
      if (b?.kind === 'relationships') { b.ids.push(id); b.rolledUp ||= e.rolledUp; }
      else items.set(key, { kind: 'relationships', id: key, ...e, ids: [id], ...(t.bundle ? {} : { type: t }) });
    }
    for (const id of d.layout.connectors) {
      const l = d.lines.get(id);
      const o = l && d.objects.get(l.objectId);
      const e = l && ends(l.sourceId, l.targetId);
      if (!l || !e) continue;
      const c = o ? connectorOf(metamodel, o.objectTypeId) : null;
      const bundles = !!c && (bundleAll || !!relType(c.consumer.relationshipTypeId)?.bundle);
      const key = bundles ? `${CONNECTOR_EDGE}${e.source}:${e.target}:${c!.ownerTypeId}` : `${CONNECTOR_EDGE}${l.id}`;
      const b = items.get(key);
      if (b?.kind === 'connector') { b.lines.push(l); b.rolledUp ||= e.rolledUp; } else items.set(key, { kind: 'connector', id: key, ...e, lines: [l], ownerId: c?.ownerTypeId });
    }
    // Lines drawn by hand to or from a boundary (3.40). A boundary is never hidden, and a card may be.
    const boundaryIds = new Set(d.layout.settings.boundaries.map((b) => b.id));
    const endOf = (id: string) => (boundaryIds.has(id) ? id : d.layout.elements.has(id) ? hiddenBy.get(id) ?? id : null);
    for (const l of d.layout.settings.drawnLines ?? []) {
      const source = endOf(l.source);
      const target = endOf(l.target);
      if (!source || !target || source === target) continue;
      items.set(`${DRAWN_EDGE}${l.id}`, { kind: 'drawn', id: `${DRAWN_EDGE}${l.id}`, source, target, rolledUp: source !== l.source || target !== l.target, line: l });
    }
    // A bundle of one is just that relationship.
    for (const [key, b] of items) {
      if (b.kind !== 'relationships' || b.ids.length > 1) continue;
      const r = d.relationships.get(b.ids[0]!)!;
      items.delete(key);
      items.set(r.id, { kind: 'relationship', id: r.id, source: b.source, target: b.target, rolledUp: b.rolledUp, relationship: r, type: relType(r.relationshipTypeId)! });
    }
    const groups = new Map<string, string[]>();
    for (const b of items.values()) {
      const key = [b.source, b.target].sort().join('|');
      groups.set(key, [...(groups.get(key) ?? []), b.id]);
    }
    const offsetOf = (b: Item) => {
      const group = groups.get([b.source, b.target].sort().join('|')) ?? [b.id];
      return (group.indexOf(b.id) - (group.length - 1) / 2) * PARALLEL_GAP * (b.source < b.target ? 1 : -1);
    };
    const shape = d.layout.settings.lineShape;
    // A line drawn to a collapsed parent stands in for its own, so its ends are not its own to fix (3.29).
    const lineEnds = d.layout.settings.lineEnds ?? {};
    const endsOf = (b: Item) => (b.rolledUp ? undefined : lineEnds[b.id]);
    // Its label, moved along it by hand, likewise (3.36).
    const lineLabels = d.layout.settings.lineLabels ?? {};
    const labelOf = (b: Item) => (b.rolledUp ? undefined : lineLabels[b.id]);
    const sameEnds = (p: RelationshipFlowEdge | undefined, b: Item) => {
      const e = endsOf(b);
      return p?.data?.fixed?.source === e?.source && p?.data?.fixed?.target === e?.target && p?.data?.movable === !b.rolledUp && p?.data?.labelAt === labelOf(b);
    };
    const endData = (b: Item) => { const e = endsOf(b); const l = labelOf(b); return { movable: !b.rolledUp, ...(e ? { fixed: e } : {}), ...(l === undefined ? {} : { labelAt: l }) }; };
    const arrow = (color = 'var(--edge)') => ({ type: MarkerType.ArrowClosed, width: 18, height: 18, color });

    setEdges((previous) => {
      const byId = new Map(previous.map((e) => [e.id, e]));
      const next: RelationshipFlowEdge[] = [];
      for (const b of items.values()) {
        const p = byId.get(b.id);
        const offset = offsetOf(b);
        if (b.kind === 'relationship') {
          const { relationship: r, type: t } = b;
          const dash = b.rolledUp ? '2 5' : DASHES[t.lineStyle];
          // Data model ends replace the arrows, and an end not set yet is a plain line (3.23).
          const cardinality = t.dataModel ? dataModelEnds(r.attributes) : null;
          const label = lineLabelOf(r, t);
          const renaming = renamingLine === b.id;
          if (p?.data && sameEnds(p, b) && p.data.offset === offset && p.data.shape === shape && p.data.label === label && !!p.data.renaming === renaming && p.data.dash === dash && p.source === b.source && p.target === b.target
            && p.data.ends?.source === cardinality?.source && p.data.ends?.target === cardinality?.target && !!p.data.ends === !!cardinality) {
            next.push(p);
            continue;
          }
          const { markerStart: _s, markerEnd: _e, ...rest } = p ?? { selected: false };
          next.push({
            ...rest, id: b.id, type: 'relationship', source: b.source, target: b.target,
            ariaLabel: `${label} relationship`,
            ...(cardinality ? {} : { markerEnd: arrow() }),
            ...(!cardinality && t.direction === 'bidirectional' ? { markerStart: arrow() } : {}),
            data: { label, dash, shape, offset, ends: cardinality, ...endData(b), ...(renaming ? { renaming } : {}) },
          });
        } else if (b.kind === 'relationships') {
          // A bundle of one type keeps that type's look, with the count in its label.
          const t = b.type;
          const label = t ? `${t.name} (${b.ids.length})` : `${b.ids.length} relationships`;
          const dash = b.rolledUp ? '2 5' : t ? DASHES[t.lineStyle] : undefined;
          if (p?.data && sameEnds(p, b) && p.data.offset === offset && p.data.shape === shape && p.data.label === label && p.data.dash === dash && p.data.bundle?.join() === b.ids.join()) { next.push(p); continue; }
          const { markerStart: _s, markerEnd: _e, ...rest } = p ?? { selected: false };
          next.push({
            ...rest, id: b.id, type: 'relationship', source: b.source, target: b.target,
            ariaLabel: tr('{{relationship}} between the same two objects', { relationship: label }), markerEnd: arrow(),
            ...(t?.direction === 'bidirectional' ? { markerStart: arrow() } : {}),
            data: { label, dash, shape, offset, ends: null, bundle: b.ids, ...endData(b) },
          });
        } else if (b.kind === 'drawn') {
          // Drawn like a relationship, in the diagram's own line style, and in no model (3.40).
          const label = b.line.label ?? '';
          const dash = b.rolledUp ? '2 5' : undefined;
          const renaming = renamingLine === b.id;
          if (p?.data && sameEnds(p, b) && p.data.offset === offset && p.data.shape === shape && p.data.label === label && p.data.dash === dash && !!p.data.renaming === renaming
            && p.source === b.source && p.target === b.target) { next.push(p); continue; }
          next.push({
            ...(p ?? { selected: false }), id: b.id, type: 'relationship', source: b.source, target: b.target,
            ariaLabel: label ? tr('Line drawn on this diagram: {{label}}', { label }) : tr('Line drawn on this diagram'), markerEnd: arrow(),
            data: { label, dash, shape, offset, ends: null, drawn: true, ...endData(b), ...(renaming ? { renaming } : {}) },
          });
        } else {
          const first = d.objects.get(b.lines[0]!.objectId);
          const owner = metamodel.objectTypes.find((t) => t.id === b.ownerId);
          const label = b.lines.length === 1 ? first?.name ?? '' : tr('{{count, number}} {{items}}', { count: b.lines.length, items: (owner?.pluralName ?? tr('connectors')).toLowerCase() });
          const colour = owner ? colourOf(owner) : undefined;
          const dash = b.rolledUp ? '2 5' : undefined;
          const lineIds = b.lines.map((l) => l.id);
          if (p?.data && sameEnds(p, b) && p.data.offset === offset && p.data.shape === shape && p.data.label === label && p.data.dash === dash && p.data.colour === colour
            && p.data.connector?.join() === lineIds.join()) { next.push(p); continue; }
          next.push({
            ...(p ?? { selected: false }), id: b.id, type: 'relationship', source: b.source, target: b.target,
            ariaLabel: b.lines.length === 1 ? `${owner?.name ?? tr('Connector')}: ${label}` : tr('{{relationship}} between the same two objects', { relationship: label }),
            markerEnd: arrow(colour),
            data: { label, dash, shape, offset, ends: null, connector: lineIds, ...(colour ? { colour } : {}), ...endData(b) },
          });
        }
      }
      return next;
    });
  }, [d.layout.edges, d.layout.connectors, d.lines, d.objects, d.relationships, d.layout.settings.lineShape, d.layout.settings.bundleLines, d.layout.settings.lineEnds, d.layout.settings.lineLabels, d.layout.settings.drawnLines, d.layout.settings.boundaries, metamodel, setEdges, hiddenBy, nesting, colourOf, renamingLine]);

  useEffect(() => {
    if (!fitted.current && nodes.length > 0) {
      fitted.current = true;
      // A share link opens where the sharer was looking, with what they had selected (11.1).
      const view = shared?.diagramId === diagramId ? shared.view : null;
      if (view) {
        void flow.setViewport({ x: view.x, y: view.y, zoom: view.zoom });
        if (view.selection.length) setNodes((ns) => ns.map((n) => (view.selection.includes(n.id) ? { ...n, selected: true } : n)));
      } else {
        // A change list links to an item on its diagram (9.3), which opens selected and in view.
        const select = new URLSearchParams(location.search).get('select');
        if (select && nodes.some((n) => n.id === select)) {
          setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === select })));
          requestAnimationFrame(() => void flow.fitView({ nodes: [{ id: select }], padding: FIT_PADDING, maxZoom: 1 }));
        } else {
          if (select) setEdges((es) => es.map((e) => ({ ...e, selected: e.id === select })));
          requestAnimationFrame(() => void flow.fitView({ padding: FIT_PADDING, maxZoom: 1 }));
        }
      }
    }
  }, [nodes.length, flow, shared, diagramId, setNodes, setEdges, location.search]);

  // Where this person is and what they hold, for the others here (N4). Never saved.
  const presence = useRef<PresenceState>({ cursor: null, selection: [], dragging: [] });
  const sharePresence = useCallback((change: Partial<PresenceState>) => {
    presence.current = { ...presence.current, ...change };
    d.live.sendPresence(presence.current);
  }, [d.live.sendPresence]); // eslint-disable-line react-hooks/exhaustive-deps
  const draggingNow = useCallback(() => nodes.filter((n) => n.dragging && isObjectNode(n)).flatMap((n) => {
    const p = flow.getInternalNode(n.id)?.internals.positionAbsolute;
    return p ? [{ objectId: n.id, x: p.x, y: p.y }] : [];
  }), [nodes, flow]);
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    sharePresence({ cursor: flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }), dragging: draggingNow() });
  }, [sharePresence, flow, draggingNow]);

  const selectedNodes = useMemo(() => nodes.filter((n): n is ObjectFlowNode => isObjectNode(n) && !!n.selected), [nodes]);
  const selectedKey = selectedNodes.map((n) => n.id).join();
  useEffect(() => { sharePresence({ selection: selectedKey ? selectedKey.split(',') : [] }); }, [selectedKey, sharePresence]);
  const selectedCallouts = useMemo(() => nodes.filter((n) => n.type === 'callout' && n.selected).map((n) => n.id), [nodes]);
  const selectedBoundary = useMemo(() => nodes.find((n): n is BoundaryFlowNode => n.type === 'boundary' && !!n.selected), [nodes]);
  const selectedEdges = useMemo(() => edges.filter((e) => e.selected), [edges]);
  // React Flow lifts a selected node above the rest. A selected boundary stays where it was, beneath
  // its cards and the boundaries nested in it, so they can still be picked out of it (3.39).
  const shownNodes = useMemo(() => nodes.map((n) => (n.type === 'boundary' && n.selected ? { ...n, zIndex: (n.zIndex ?? 0) - 1000 } : n)), [nodes]);

  // Saves positions and sizes once a drag, resize or arrow-key move has settled, as one undo step.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const layoutRef = useRef(d.layout);
  layoutRef.current = d.layout;
  const nestingRef = useRef(nesting);
  nestingRef.current = nesting;
  const subjectIdRef = useRef(subjectInfo?.id);
  subjectIdRef.current = subjectInfo?.id;
  // A card being dropped into or out of a parent. Its new place is saved once the model has changed.
  const renesting = useRef(new Set<string>());
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useCallback(() => {
    const moves = [];
    const shownNow = nestingRef.current;
    let nested: Record<string, NestedPlacement> = layoutRef.current.settings.nested;
    const place = (id: string, change: NestedPlacement) => { nested = { ...nested, [id]: { ...nested[id], ...change } }; };
    const movedWithin = new Set<string>();
    let boundaries = layoutRef.current.settings.boundaries;
    const movedBoundaries: string[] = [];
    // A callout keeps its place from its card's corner, so moving it is one op of its own (3.43).
    const calloutOps: DiagramOpInput[] = [];
    for (const n of nodesRef.current) {
      if (n.dragging) return; // Still moving, so the end of the drag will save it.
      if (n.type === 'callout') {
        const c = layoutRef.current.settings.callouts?.[n.id];
        if (c && (c.dx !== n.position.x || c.dy !== n.position.y)) calloutOps.push({ op: 'set_callout', id: n.id, callout: { ...c, dx: n.position.x, dy: n.position.y } });
        continue;
      }
      if (n.type === 'boundary') {
        const b = boundaries.find((x) => x.id === n.id);
        const w = n.width ?? b?.width ?? 0;
        const h = n.height ?? b?.height ?? 0;
        if (b && (b.x !== n.position.x || b.y !== n.position.y || b.width !== w || b.height !== h)) {
          if (b.x !== n.position.x || b.y !== n.position.y) movedBoundaries.push(b.id);
          boundaries = boundaries.map((x) => (x.id === n.id ? { ...x, x: n.position.x, y: n.position.y, width: Math.max(80, w), height: Math.max(60, h) } : x));
        }
        continue;
      }
      if (renesting.current.has(n.id)) continue;
      // While containment is drawn, children and their parents keep their place and size apart from the saved layout (3.8).
      const shown = shownNow?.get(n.id);
      if (shown && (n.data.nested || n.data.container)) {
        const moved = n.position.x !== shown.x || n.position.y !== shown.y;
        const w = n.width ?? shown.width;
        const h = n.height ?? shown.height;
        if (w !== shown.width || h !== shown.height) place(n.id, { width: w, height: h });
        if (moved && n.data.nested) {
          place(n.id, { x: n.position.x, y: n.position.y });
          if (shown.parentId) movedWithin.add(shown.parentId);
        } else if (moved) {
          moves.push({ objectId: n.id, x: n.position.x, y: n.position.y });
        }
        continue;
      }
      const e = layoutRef.current.elements.get(n.id);
      if (!e) continue;
      const width = n.width ?? e.width;
      const height = n.height ?? e.height;
      if (n.position.x !== e.x || n.position.y !== e.y || width !== e.width || height !== e.height) {
        moves.push({ objectId: n.id, x: n.position.x, y: n.position.y, width, height });
      }
    }
    // Moving one child pins its brothers and sisters where they are, so that they do not rearrange around it.
    if (shownNow) {
      for (const [id, s] of shownNow) {
        if (s.parentId && movedWithin.has(s.parentId) && nested[id]?.x === undefined) place(id, { x: s.x, y: s.y });
      }
    }
    // A drawn boundary put in another by hand is nested in it, and one taken out no longer is (3.39).
    boundaries = renest(boundaries, movedBoundaries);
    // A card put in a drawn boundary by hand belongs to it, and one taken out no longer does (3.39).
    // The subject is a boundary itself, so it is in no other.
    boundaries = regroup(boundaries, moves.flatMap((m) => {
      const e = layoutRef.current.elements.get(m.objectId);
      return e && m.objectId !== subjectIdRef.current ? [{ id: m.objectId, x: m.x, y: m.y, width: m.width ?? e.width, height: m.height ?? e.height }] : [];
    }));
    const ops: DiagramOpInput[] = [];
    if (moves.length) ops.push({ op: 'move_elements', moves });
    if (boundaries !== layoutRef.current.settings.boundaries || nested !== layoutRef.current.settings.nested) {
      ops.push({ op: 'update_settings', settings: { boundaries, nested } });
    }
    ops.push(...calloutOps);
    if (ops.length) void d.send(ops);
    settling.current.clear();
  }, [d.send]); // eslint-disable-line react-hooks/exhaustive-deps

  // The cards and boundaries in a drawn boundary move with it while it is dragged, however deeply
  // nested, and are saved with it as one step (3.39).
  const following = useRef<{ boundary: string; from: { x: number; y: number }; cards: Map<string, { x: number; y: number }> } | null>(null);
  const onNodeDragStart = useCallback((_: unknown, node: CanvasNode) => {
    following.current = null;
    if (node.type !== 'boundary' || !canEdit) return;
    const all = layoutRef.current.settings.boundaries;
    const inner = nestedIn(all, node.id);
    const members = new Set(all.filter((b) => b.id === node.id || inner.has(b.id)).flatMap((b) => b.members ?? []));
    // A card dragged along with it in the selection moves already, and a nested card moves with its parent.
    const cards = new Map(nodesRef.current.filter((n) => !n.selected && (
      n.type === 'object' ? members.has(n.id) && !n.parentId : inner.has(n.id)
    )).map((n) => [n.id, { ...n.position }]));
    if (cards.size === 0) return;
    for (const id of cards.keys()) settling.current.add(id);
    following.current = { boundary: node.id, from: { ...node.position }, cards };
  }, [canEdit]);
  const onNodeDrag = useCallback((_: unknown, node: CanvasNode) => {
    const f = following.current;
    if (!f || f.boundary !== node.id) return;
    const dx = node.position.x - f.from.x;
    const dy = node.position.y - f.from.y;
    setNodes((all) => all.map((n) => {
      const start = f.cards.get(n.id);
      return start ? { ...n, position: { x: start.x + dx, y: start.y + dy } } : n;
    }));
  }, [setNodes]);

  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    onNodesChangeBase(changes);
    const settled = changes.filter((c) => (c.type === 'position' && !c.dragging) || (c.type === 'dimensions' && c.resizing === false));
    if (settled.length && canEdit) {
      for (const c of settled) if ('id' in c) settling.current.add(c.id);
      clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(flush, 120);
    }
  }, [onNodesChangeBase, flush, canEdit]);
  const onEdgesChange = useCallback((changes: EdgeChange<RelationshipFlowEdge>[]) => onEdgesChangeBase(changes), [onEdgesChangeBase]);

  // A relationship created by nesting joins the diagram if the diagram holds both ends.
  const edgeForNewRelationship = useCallback((updated: ModelObject): DiagramOpInput[] => {
    const r = updated.createdRelationship;
    if (!r) return [];
    d.rememberRelationship(r);
    const elements = layoutRef.current.elements;
    return elements.has(r.sourceId) && elements.has(r.targetId)
      ? [{ op: 'place_edge', relationshipId: r.id }]
      : [];
  }, [d.rememberRelationship]); // eslint-disable-line react-hooks/exhaustive-deps

  const savedFromDetails = useCallback((updated: ModelObject) => {
    d.rememberObject(updated);
    const ops = edgeForNewRelationship(updated);
    if (ops.length) void d.send(ops);
  }, [d.rememberObject, d.send, edgeForNewRelationship]); // eslint-disable-line react-hooks/exhaustive-deps

  const positioned = useCallback((ids: string[]): Positioned[] => ids.flatMap((id) => {
    const e = d.layout.elements.get(id);
    return e ? [{ id, ...e }] : [];
  }), [d.layout.elements]);

  const viewportCentre = useCallback(() => {
    const offset = (d.layout.elements.size % 8) * 24;
    const p = flow.screenToFlowPosition({ x: window.innerWidth / 2 + offset, y: window.innerHeight / 2 + offset });
    return { x: p.x - CARD_WIDTH / 2, y: p.y - CARD_HEIGHT / 2 };
  }, [d.layout.elements.size, flow]);

  const snap = useCallback((p: { x: number; y: number }) => {
    const { snapToGrid, gridSize } = d.layout.settings;
    return snapToGrid ? { x: Math.round(p.x / gridSize) * gridSize, y: Math.round(p.y / gridSize) * gridSize } : p;
  }, [d.layout.settings]);

  /**
   * A connector object is drawn as lines, so adding one adds whichever of its ends are not here yet,
   * and its lines (3.26). Nothing already on the diagram is added again.
   */
  const placeConnector = useCallback(async (o: ModelObject, at?: { x: number; y: number }) => {
    try {
      const found = await api.get<{ lines: ConnectorLine[]; objects: ModelObject[] }>(`${W}/diagrams/${diagramId}/connector-ends?objectId=${o.id}`);
      d.rememberObject(o);
      d.rememberLines(found.lines, [o]);
      const here = layoutRef.current.elements;
      const missing = found.objects.filter((x) => !here.has(x.id));
      missing.forEach(d.rememberObject);
      const start = at ?? viewportCentre();
      const ops: DiagramOpInput[] = missing.map((x, i) => ({ op: 'place_object', objectId: x.id, ...snap({ x: start.x + (i % 4) * (CARD_WIDTH + 60), y: start.y + Math.floor(i / 4) * (CARD_HEIGHT + 60) }) }));
      // Lines between ends that were already here, which placing does not add.
      ops.push(...found.lines.filter((l) => here.has(l.sourceId) && here.has(l.targetId) && !layoutRef.current.connectors.has(l.id))
        .map((l): DiagramOpInput => ({ op: 'place_connector', relationshipId: l.id })));
      if (ops.length === 0) {
        d.setOpError(found.lines.length ? tr('{{name}} is already on this diagram.', { name: o.name }) : tr('{{name}} has no provider and consumer to draw it between yet.', { name: o.name }));
        return;
      }
      void d.send(ops);
    } catch (e) {
      d.setOpError(e instanceof Error ? e.message : tr('That could not be added'));
    }
  }, [W, diagramId, snap, viewportCentre]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Marks connector objects about to be placed as cards drawn as cards on this diagram (3.38). It goes
   * before their placements in the batch, so that undoing takes them off before unmarking them.
   */
  const markCards = useCallback((objects: ModelObject[]): DiagramOpInput[] => {
    const cards = layoutRef.current.settings.cards ?? [];
    const marked = objects.filter((o) => isConnectorType(metamodel, o.objectTypeId) && !drawnAsCard(layoutRef.current.settings, subjectId, o.id)).map((o) => o.id);
    return marked.length ? [{ op: 'update_settings', settings: { cards: [...cards, ...marked] } }] : [];
  }, [metamodel, subjectId]);

  /** A card dropped in a drawn boundary belongs to it from the start (3.39). Placed anywhere else, it adds nothing. */
  const joinDrawnBoundary = useCallback((objectId: string, at: { x: number; y: number } | undefined): DiagramOpInput[] => {
    if (!at) return [];
    const now = layoutRef.current.settings.boundaries;
    const boundaries = regroup(now, [{ id: objectId, ...at, width: CARD_WIDTH, height: CARD_HEIGHT }]);
    return boundaries === now ? [] : [{ op: 'update_settings', settings: { boundaries } }];
  }, []);

  const placeExisting = useCallback((o: ModelObject, at?: { x: number; y: number }) => {
    if (drawnAsLine(o)) { void placeConnector(o, at); return; }
    d.rememberObject(o);
    const spot = snap(at ?? viewportCentre());
    void d.send([...markCards([o]), { op: 'place_object', objectId: o.id, ...spot }, ...joinDrawnBoundary(o.id, at && spot)]);
  }, [d.rememberObject, d.send, drawnAsLine, markCards, placeConnector, snap, viewportCentre, joinDrawnBoundary]); // eslint-disable-line react-hooks/exhaustive-deps

  // Connects once it is saved, so a card the server refuses gets no line (3.22).
  const placeThenConnect = useCallback((o: ModelObject, at: { x: number; y: number } | undefined, sourceId: string) => {
    d.rememberObject(o);
    const spot = snap(at ?? viewportCentre());
    void d.send([...markCards([o]), { op: 'place_object', objectId: o.id, ...spot }, ...joinDrawnBoundary(o.id, at && spot)]).then(() => {
      if (layoutRef.current.elements.has(o.id)) setConnecting({ sourceId, targetId: o.id });
    });
  }, [d.rememberObject, d.send, markCards, snap, viewportCentre, joinDrawnBoundary]); // eslint-disable-line react-hooks/exhaustive-deps

  /** An object made inside the boundary is a child of the subject, with the relationship that made it one (3.35). */
  const madeInside = (o: ModelObject) => {
    d.setSubjectChildren((prev) => new Set([...prev, o.id]));
    if (o.createdRelationship) d.rememberRelationship(o.createdRelationship);
  };

  /** Whether a point on the canvas is inside the subject's boundary. */
  const insideBoundary = (p: { x: number; y: number }) => {
    const n = subjectInfo && flow.getInternalNode(subjectInfo.id);
    if (!n) return false;
    const at = n.internals.positionAbsolute;
    const w = n.measured.width ?? n.width ?? 0;
    const h = n.measured.height ?? n.height ?? 0;
    return p.x >= at.x && p.x <= at.x + w && p.y >= at.y && p.y <= at.y + h;
  };

  /** Creates from a name typed into a search, asking only if there is something it can't decide. */
  const createNamed = useCallback(async (type: ObjectType, name: string, at?: { x: number; y: number }, from?: string, inside = false) => {
    const ask = () => setNewType({ type, at: at ?? null, name, from, inside });
    // A line drawn from a card says what this relates to, so the subject doesn't come into it. Made inside the boundary, it is a child instead (3.35).
    const body = quickCreateBody(metamodel, type, name, from || inside ? null : d.subject, d.info?.domainId ?? null, defaultValues(type.attributes), inside ? d.subject : null);
    if (!body) { ask(); return; }
    try {
      // One already on this diagram isn't in the results, so this is the only warning of it.
      const params = new URLSearchParams({ objectTypeId: type.id, name });
      if ((await api.get<unknown[]>(`${W}/objects/duplicates?${params}`)).length > 0) { ask(); return; }
      const created = await api.post<ModelObject>(`${W}/objects`, body, { route: 'canvas' });
      if (inside) madeInside(created);
      if (from) placeThenConnect(created, at, from); else placeExisting(created, at);
    } catch (e) {
      d.setOpError(e instanceof Error ? e.message : tr('That object could not be created'));
    }
  }, [metamodel, d.subject, d.info?.domainId, W, placeThenConnect, placeExisting]); // eslint-disable-line react-hooks/exhaustive-deps

  const placeMany = (chosen: ModelObject[]) => {
    for (const o of chosen.filter(drawnAsLine)) void placeConnector(o);
    const objects = chosen.filter((o) => !drawnAsLine(o));
    if (objects.length === 0) return;
    objects.forEach(d.rememberObject);
    const spots = gridBelow([...d.layout.elements.values()], objects.length, viewportCentre(), { width: CARD_WIDTH, height: CARD_HEIGHT });
    void d.send([...markCards(objects), ...objects.map((o, i): DiagramOpInput => ({ op: 'place_object', objectId: o.id, ...snap(spots[i]!) }))]);
    // They can land out of view, beneath what is already there.
    setTimeout(() => void flow.fitView({ padding: FIT_PADDING, duration: 250 }), 50);
  };

  /** Removing a boundary hands on what it held (3.39), and the lines drawn to it go with it (3.40). */
  const removingBoundary = useCallback((id: string): DiagramOpInput => {
    const now = layoutRef.current.settings;
    return { op: 'update_settings', settings: { boundaries: withoutBoundary(now.boundaries, id), drawnLines: withoutLinesTo(now.drawnLines ?? [], new Set([id])) } };
  }, []);

  const removeSelected = useCallback((chosenIds: string[], edgeIds: string[]) => {
    // The subject's boundary and its children cannot be taken off (3.32); the rest of the selection still can.
    const kept = chosenIds.find(isLocked);
    if (kept && subjectInfo) {
      const name = d.objects.get(kept)?.name ?? '';
      const subjectName = d.objects.get(subjectInfo.id)?.name ?? '';
      d.setOpError(kept === subjectInfo.id
        ? tr('{{name}} is this diagram’s subject, so it is drawn as the boundary. To take it off, remove the subject in the diagram’s details.', { name })
        : tr('{{name}} is a child of {{subject}}, so it stays inside the boundary. Take it out of {{subject}}, or delete it from the model, to remove it.', { name, subject: subjectName }));
    }
    const objectIds = chosenIds.filter((id) => !isLocked(id));
    const inObjects = new Set(objectIds);
    // A connector edge stands for every line bundled in it (3.24).
    const lineIds = edgeIds.filter((id) => id.startsWith(CONNECTOR_EDGE)).flatMap((id) => edges.find((e) => e.id === id)?.data?.connector ?? []);
    // A line drawn to a boundary is in no model, so it only ever comes off this diagram (3.40).
    const drawnIds = new Set(edgeIds.filter((id) => id.startsWith(DRAWN_EDGE)).map((id) => id.slice(DRAWN_EDGE.length)));
    // A bundle stands for each relationship in it.
    const relationshipIds = edgeIds.filter((id) => !id.startsWith(CONNECTOR_EDGE) && !id.startsWith(DRAWN_EDGE))
      .flatMap((id) => (id.startsWith(BUNDLE_EDGE) ? edges.find((e) => e.id === id)?.data?.bundle ?? [] : [id]));
    // Every line going with them, under any name the canvas has given it: its own, its bundle's, or one drawn to an object removed.
    const touched = [...d.relationships.values()].filter((r) => inObjects.has(r.sourceId) || inObjects.has(r.targetId)).map((r) => r.id);
    const touchedLines = [...d.lines.values()].filter((l) => inObjects.has(l.sourceId) || inObjects.has(l.targetId)).map((l) => l.id);
    const freed = freeEndsOps(layoutRef.current.settings, [
      ...edgeIds, ...relationshipIds, ...touched,
      ...[...lineIds, ...touchedLines].map((id) => `${CONNECTOR_EDGE}${id}`),
      ...edges.filter((e) => inObjects.has(e.source) || inObjects.has(e.target)).map((e) => e.id),
    ]);
    const ops: DiagramOpInput[] = [
      ...freed,
      ...relationshipIds
        .filter((id) => { const r = d.relationships.get(id); return !(r && (inObjects.has(r.sourceId) || inObjects.has(r.targetId))); })
        .map((relationshipId): DiagramOpInput => ({ op: 'remove_edge', relationshipId })),
      ...lineIds
        .filter((id) => { const l = d.lines.get(id); return !(l && (inObjects.has(l.sourceId) || inObjects.has(l.targetId))); })
        .map((relationshipId): DiagramOpInput => ({ op: 'remove_connector', relationshipId })),
      ...objectIds.map((objectId): DiagramOpInput => ({ op: 'remove_object', objectId })),
    ];
    // A connector object taken off stops being drawn as a card here, after its card is gone, so that undoing marks it first (3.38).
    const cards = layoutRef.current.settings.cards ?? [];
    if (cards.some((id) => inObjects.has(id))) ops.push({ op: 'update_settings', settings: { cards: cards.filter((id) => !inObjects.has(id)) } });
    if (drawnIds.size) {
      const drawnNow = layoutRef.current.settings.drawnLines ?? [];
      ops.unshift({ op: 'update_settings', settings: { drawnLines: drawnNow.filter((l) => !drawnIds.has(l.id)) } });
    }
    if (ops.length > freed.length) void d.send(ops);
  }, [d.relationships, d.lines, d.send, edges, isLocked, subjectInfo, d.objects]); // eslint-disable-line react-hooks/exhaustive-deps

  const removeLines = useCallback((lineIds: string[]) => {
    const shown = lineIds.filter((id) => layoutRef.current.connectors.has(id));
    if (shown.length) {
      void d.send([
        ...freeEndsOps(layoutRef.current.settings, shown.map((id) => `${CONNECTOR_EDGE}${id}`)),
        ...shown.map((relationshipId): DiagramOpInput => ({ op: 'remove_connector', relationshipId })),
      ]);
    }
  }, [d.send]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Draws a connector object as a card on this diagram only (3.38): its lines go, and one card takes
   * their place, at the middle of its provider and consumers here, with its relationships to whatever
   * is already on the diagram. Nothing else is added, and it is one step to undo.
   */
  const drawAsCard = useCallback((lineId: string) => {
    const line = d.lines.get(lineId);
    const o = line && d.objects.get(line.objectId);
    if (!line || !o || !canEdit) return;
    const current = layoutRef.current;
    const lines = [...current.connectors].flatMap((id) => { const l = d.lines.get(id); return l && l.objectId === o.id ? [l] : []; });
    const centres = [...new Set(lines.flatMap((l) => [l.sourceId, l.targetId]))].flatMap((id) => {
      const n = flow.getInternalNode(id);
      if (!n) return [];
      const at = n.internals.positionAbsolute;
      return [{ x: at.x + (n.measured.width ?? n.width ?? CARD_WIDTH) / 2, y: at.y + (n.measured.height ?? n.height ?? CARD_HEIGHT) / 2 }];
    });
    const middle = centres.length
      ? { x: centres.reduce((t, c) => t + c.x, 0) / centres.length, y: centres.reduce((t, c) => t + c.y, 0) / centres.length }
      : { x: viewportCentre().x + CARD_WIDTH / 2, y: viewportCentre().y + CARD_HEIGHT / 2 };
    void d.send([
      ...freeEndsOps(current.settings, lines.map((l) => `${CONNECTOR_EDGE}${l.id}`)),
      ...lines.map((l): DiagramOpInput => ({ op: 'remove_connector', relationshipId: l.id })),
      ...markCards([o]),
      { op: 'place_object', objectId: o.id, ...snap({ x: middle.x - CARD_WIDTH / 2, y: middle.y - CARD_HEIGHT / 2 }) },
    ]);
  }, [d.lines, d.objects, canEdit, flow, viewportCentre, markCards, snap]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Draws a connector object switched to a card as lines again (3.38): its card goes, and its lines to the objects here return. */
  const drawAsConnector = useCallback(async (objectId: string) => {
    const o = d.objects.get(objectId);
    if (!o || !canEdit) return;
    try {
      const found = await api.get<{ lines: ConnectorLine[]; objects: ModelObject[] }>(`${W}/diagrams/${diagramId}/connector-ends?objectId=${o.id}`);
      const current = layoutRef.current;
      const drawable = found.lines.filter((l) => l.sourceId !== o.id && l.targetId !== o.id && current.elements.has(l.sourceId) && current.elements.has(l.targetId));
      if (drawable.length === 0) {
        d.setOpError(tr('{{name}} needs its provider and a consumer on this diagram to be drawn as a connector.', { name: o.name }));
        return;
      }
      d.rememberLines(found.lines, [o]);
      const touching = [...d.relationships.values()].filter((r) => r.sourceId === o.id || r.targetId === o.id).map((r) => r.id);
      void d.send([
        ...freeEndsOps(current.settings, [...touching, ...edges.filter((e) => e.source === o.id || e.target === o.id).map((e) => e.id)]),
        { op: 'remove_object', objectId: o.id },
        { op: 'update_settings', settings: { cards: (current.settings.cards ?? []).filter((id) => id !== o.id) } },
        ...drawable.map((l): DiagramOpInput => ({ op: 'place_connector', relationshipId: l.id })),
      ]);
    } catch (e) {
      d.setOpError(e instanceof Error ? e.message : tr('That could not be drawn as a connector'));
    }
  }, [W, diagramId, d.objects, d.relationships, canEdit, edges]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Opens the diagram of a connector object, making it if there is none (3.25). */
  const explode = useCallback(async (objectId: string) => {
    try {
      const made = await api.post<{ id: string | null; diagramTypeId?: string }>(`${W}/diagrams/${diagramId}/explode`, { objectId, ask: true }, { route: 'canvas' });
      if (made.id) { navigate(`/diagrams/${made.id}`, { state: { from: diagramId } }); return; }
      const typeId = made.diagramTypeId ?? '';
      const typeName = metamodel.diagramTypes.find((t) => t.id === typeId)?.name ?? '';
      setDrillFor({ objectId, name: d.objects.get(objectId)?.name ?? '', choices: [{ id: typeId, name: typeName }], chosen: typeId, explode: true });
    } catch (e) {
      d.setOpError(e instanceof Error ? e.message : tr('That could not be exploded'));
    }
  }, [W, diagramId, navigate, metamodel, d.objects]); // eslint-disable-line react-hooks/exhaustive-deps

  const [stopUsing, setStopUsing] = useState<ConnectorLine | null>(null);

  const duplicateSelected = useCallback(async () => {
    const ops: DiagramOpInput[] = [];
    for (const n of selectedNodes) {
      try {
        const copy = await api.post<ModelObject>(`${W}/objects/${n.data.object.id}/duplicate`, {}, { route: 'canvas' });
        d.rememberObject(copy);
        ops.push({ op: 'place_object', objectId: copy.id, ...snap({ x: n.position.x + 40, y: n.position.y + 40 }), autoEdges: false });
      } catch (e) {
        d.setOpError(e instanceof Error ? e.message : tr('That object could not be duplicated'));
      }
    }
    if (ops.length) void d.send(ops);
  }, [selectedNodes, W, snap]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyMoves = useCallback((moves: { objectId: string; x: number; y: number }[]) => {
    const changed = moves.filter((m) => { const e = d.layout.elements.get(m.objectId); return e && (e.x !== m.x || e.y !== m.y); });
    if (changed.length) void d.send([{ op: 'move_elements', moves: changed }]);
  }, [d.layout.elements, d.send]); // eslint-disable-line react-hooks/exhaustive-deps

  const autoLayout = useCallback(() => {
    const items = positioned([...d.layout.elements.keys()]);
    if (items.length === 0) return;
    const links = [...d.layout.edges].flatMap((id) => {
      const r = d.relationships.get(id);
      return r ? [{ source: r.sourceId, target: r.targetId }] : [];
    }).concat([...d.layout.connectors].flatMap((id) => {
      const l = d.lines.get(id);
      return l ? [{ source: l.sourceId, target: l.targetId }] : [];
    }));
    applyMoves(diagramType?.defaultLayout === 'grid' ? gridLayout(items) : layeredLayout(items, links));
    requestAnimationFrame(() => void flow.fitView({ padding: FIT_PADDING, duration: 250, maxZoom: 1 }));
  }, [positioned, d.layout, d.relationships, d.lines, diagramType, applyMoves, flow]);

  const hotkeyType = useCallback((key: string) => {
    if (!diagramType) return undefined;
    const placed = [...d.layout.elements.keys()].flatMap((id) => { const o = d.objects.get(id); return o ? [o.objectTypeId] : []; });
    const placeable = placeableTypeIds(metamodel, diagramType, d.subject?.objectTypeId ?? null, placed);
    return metamodel.objectTypes.find((t) => t.hotkey === key && placeable.has(t.id) && addableAsCard(t.id));
  }, [metamodel, diagramType, d.subject, d.layout.elements, d.objects, addableAsCard]);

  // Keyboard shortcuts (16.1, 16.2, 16.3, 17.3). Space to pan and Shift+drag to box select come from React Flow.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && canEdit) { e.preventDefault(); void (e.shiftKey ? d.redo() : d.undo()); return; }
      if (mod && key === 'y' && canEdit) { e.preventDefault(); void d.redo(); return; }
      if (mod && key === 'd' && canModel) { e.preventDefault(); void duplicateSelected(); return; }
      if (mod && e.shiftKey && key === 'c') { e.preventDefault(); void flow.fitView({ padding: FIT_PADDING, duration: 250 }); return; }
      if (mod) return;
      if (e.shiftKey && key === 'n' && canModel) { e.preventDefault(); setChoosingType(true); return; }
      if (e.shiftKey && key === 'c') {
        e.preventDefault();
        const target = selectedNodes.length ? selectedNodes.map((n) => ({ id: n.id })) : undefined;
        void flow.fitView({ padding: FIT_PADDING, duration: 250, maxZoom: 1.5, ...(target ? { nodes: target } : {}) });
        return;
      }
      if (key === '\\') { e.preventDefault(); setShowAll((v) => !v); return; }
      // F2 types over the label of one selected relationship (3.37), but not of a bundle or a connector.
      if (e.key === 'F2') {
        const line = selectedEdges.length === 1 && selectedNodes.length === 0 ? selectedEdges[0] : undefined;
        if (line && !line.data?.bundle && !line.data?.connector && ((canModel && d.relationships.has(line.id)) || (canEdit && line.id.startsWith(DRAWN_EDGE)))) { e.preventDefault(); setRenamingLine(line.id); }
        return;
      }
      if ((key === 'delete' || key === 'backspace') && canEdit) {
        e.preventDefault();
        if (selectedBoundary) void d.send([removingBoundary(selectedBoundary.id)]);
        if (selectedCallouts.length) void d.send(selectedCallouts.map((id) => ({ op: 'set_callout', id, callout: null })));
        removeSelected(selectedNodes.map((n) => n.id), selectedEdges.map((x) => x.id));
        return;
      }
      // Each object type can have its own key (16.1).
      if (canModel && !e.shiftKey && !e.altKey && /^[a-z0-9]$/.test(key)) {
        const t = hotkeyType(key);
        if (t) { e.preventDefault(); setNewType({ type: t, at: null }); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEdit, canModel, d.undo, d.redo, duplicateSelected, flow, selectedNodes, selectedEdges, selectedBoundary, selectedCallouts, removeSelected, setShowAll, hotkeyType, d.layout.settings.boundaries]); // eslint-disable-line react-hooks/exhaustive-deps

  const actions: CanvasActions = useMemo(() => ({
    canEdit,
    canModel,
    connect: (sourceId) => setConnecting({ sourceId, targetId: null }),
    remove: (id) => removeSelected([id], []),
    setStatus: (id, statusId) => {
      const o = d.objects.get(id);
      if (!o || !canModel) return;
      void api.patch<ModelObject>(`${W}/objects/${id}`, { version: o.version, statusId }, { route: 'canvas' })
        .then(d.rememberObject)
        .catch((e: Error) => d.setOpError(e.message));
    },
    openDetails: shared ? null : () => { setShowDetails(true); setShowAll(true); },
    showRelated: setRelatedFor,
    drawAsCard,
    drawAsConnector: (id) => void drawAsConnector(id),
    setLineEnd: (line, end, position) => { if (canEdit) void d.send([{ op: 'set_line_end', line, end, position }]); },
    updateBoundary: (id, patch) => {
      if (!canEdit) return;
      const now = layoutRef.current.settings.boundaries;
      void d.send([{ op: 'update_settings', settings: { boundaries: now.map((b) => (b.id === id ? { ...b, ...patch } : b)) } }]);
    },
    removeBoundary: (id) => {
      if (canEdit) void d.send([removingBoundary(id)]);
    },
    setLineLabel: (line, position) => { if (canEdit) void d.send([{ op: 'set_line_label', line, position }]); },
    setCardAttributes: (objectId, keys) => { if (canEdit) void d.send([{ op: 'set_card_attributes', objectId, keys }]); },
    // A new callout goes to the right of its card, below any others it has, and can be dragged from there (3.43).
    addCallout: (objectId, content) => {
      if (!canEdit) return;
      const card = flow.getNode(objectId);
      const width = card?.width ?? card?.measured?.width ?? CARD_WIDTH;
      const others = Object.values(layoutRef.current.settings.callouts ?? {}).filter((c) => c.objectId === objectId).length;
      // A card's callouts show once one is added, so the new one can be seen.
      showCallouts(objectId, true);
      void d.send([{ op: 'set_callout', id: crypto.randomUUID(), callout: { objectId, ...content, dx: width + 60, dy: others * 60 } }]);
    },
    toggleCallouts: (objectId) => setShownCallouts((now) => {
      const next = new Set(now);
      if (!next.delete(objectId)) next.add(objectId);
      return next;
    }),
    updateCallout: (id, content) => {
      const c = layoutRef.current.settings.callouts?.[id];
      if (!c || !canEdit) return;
      void d.send([{ op: 'set_callout', id, callout: { objectId: c.objectId, dx: c.dx, dy: c.dy, ...content } }]);
    },
    removeCallout: (id) => { if (canEdit) void d.send([{ op: 'set_callout', id, callout: null }]); },
    renameLine: (line, text) => {
      setRenamingLine(null);
      if (line.startsWith(DRAWN_EDGE)) {
        if (text !== null && canEdit) renameDrawnLine(line.slice(DRAWN_EDGE.length), text);
        return;
      }
      const r = d.relationships.get(line);
      const type = r && metamodel.relationshipTypes.find((t) => t.id === r.relationshipTypeId);
      if (text === null || !r || !type || !canModel) return;
      // Typing the type's name back is the same as clearing it, so the line follows the type again.
      const label = text.trim() === type.name ? '' : text.trim();
      if ((r.label ?? '') === label) return;
      void api.patch<ModelRelationship>(`${W}/relationships/${line}`, { version: r.version, label }, { route: 'canvas' })
        .then(d.rememberRelationship)
        .catch((e: Error) => d.setOpError(e.message));
    },
    toggleExpand: (id) => {
      const current = layoutRef.current;
      const hide = new Set(current.settings.collapsed);
      const placed = [...current.elements.keys()].filter((k) => { const o = d.objects.get(k); return o && drawnParentId(current.settings, o) === id; });
      if (current.settings.showContainment && placed.length > 0 && !hide.has(id)) {
        const ops: DiagramOpInput[] = [{ op: 'update_settings', settings: { collapsed: [...hide, id] } }];
        if (canEdit) void d.send(ops); else d.showLocally(ops);
        return;
      }
      hide.delete(id);
      const collapsed = [...hide];
      if (!canEdit) { d.showLocally([{ op: 'update_settings', settings: { collapsed } }]); return; }
      // A hierarchy diagram (3.30) already holds what it nests, and an object's own children have no place in it.
      if (current.settings.hierarchy) { void d.send([{ op: 'update_settings', settings: { showContainment: true, collapsed } }]); return; }
      void (async () => {
        try {
          // Children are placed like any other card, so they can be moved, connected and exported, and undo removes them.
          const found = await api.post<{ items: ModelObject[] }>(`${W}/objects/query`, { parentId: id, limit: 100 }, { route: 'canvas' });
          const here = new Set(current.elements.keys());
          const placedTypes = [...here].flatMap((k) => { const o = d.objects.get(k); return o ? [o.objectTypeId] : []; });
          const allowed = diagramType ? placeableTypeIds(metamodel, diagramType, d.subject?.objectTypeId ?? null, placedTypes) : new Set<string>();
          const missing = found.items.filter((o) => !here.has(o.id));
          const adding = missing.filter((o) => allowed.has(o.objectTypeId));
          const parent = current.elements.get(id);
          adding.forEach(d.rememberObject);
          const ops: DiagramOpInput[] = [
            { op: 'update_settings', settings: { showContainment: true, collapsed } },
            ...adding.map((o, i): DiagramOpInput => ({
              op: 'place_object', objectId: o.id,
              ...snap({ x: (parent?.x ?? 0) + (parent?.width ?? CARD_WIDTH) + 40 + (i % 4) * (CARD_WIDTH + 20), y: (parent?.y ?? 0) + Math.floor(i / 4) * (CARD_HEIGHT + 20) }),
            })),
          ];
          await d.send(ops);
          await d.reload();
          const total = d.drill.get(id)?.children ?? found.items.length;
          const left = total - placed.length - adding.length;
          if (left > 0) d.setOpError(tr('{{left, number}} of the {{count, number}} inside could not be shown: this diagram’s type doesn’t allow them, or there are more than 100.', { left, count: total }));
        } catch (e) {
          d.setOpError(e instanceof Error ? e.message : tr('What is inside could not be shown'));
        }
      })();
    },
    drillDown: (id) => {
      // Opens the object's one diagram, or creates it drawn round its children (3.9, 3.33), asking for a diagram type
      // when several could show the object, and which neighbours' types to draw (3.31). The server is asked each time,
      // as d.drill goes stale.
      if (shared) {
        // A share link can open only diagrams that already exist, and reach only what it allows (11.2).
        const target = d.drill.get(id)?.diagramId;
        if (target && target !== diagramId) navigate(`/diagrams/${target}`, { state: { from: diagramId } });
        else d.setOpError(tr('{{name}} has no diagram this link can open.', { name: d.objects.get(id)?.name ?? '' }));
        return;
      }
      void (async () => {
        try {
          const found = await api.post<{ id: string | null; choices: { id: string; name: string }[]; chosen: string | null }>(
            `${W}/objects/${id}/drill`, { fromDiagramId: diagramId, ask: true }, { route: 'canvas' });
          if (found.id) { if (found.id !== diagramId) navigate(`/diagrams/${found.id}`, { state: { from: diagramId } }); return; }
          setDrillFor({ objectId: id, name: d.objects.get(id)?.name ?? '', choices: found.choices, chosen: found.chosen });
        } catch (e) {
          d.setOpError(e instanceof Error ? e.message : tr('The diagram of that object could not be opened'));
        }
      })();
    },
    openDiagram: (id) => navigate(`/diagrams/${id}`, { state: { from: diagramId } }),
  }), [canEdit, canModel, removeSelected, d.objects, d.relationships, W, d.rememberObject, d.drill, diagramId, navigate, diagramType, metamodel, d.subject, snap, shared, drawAsCard, drawAsConnector, showCallouts]); // eslint-disable-line react-hooks/exhaustive-deps

  const placedTypes = useMemo(() => {
    const m = new Map<string, string>();
    for (const id of d.layout.elements.keys()) {
      const o = d.objects.get(id);
      if (o) m.set(id, o.objectTypeId);
    }
    return m;
  }, [d.layout.elements, d.objects]);

  const onDrop = useCallback((e: React.DragEvent) => {
    if (!canEdit) return;
    const typeId = e.dataTransfer.getData(DRAG_TYPE);
    const objectJson = e.dataTransfer.getData(DRAG_OBJECT);
    if (!typeId && !objectJson) return;
    e.preventDefault();
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const at = { x: p.x - CARD_WIDTH / 2, y: p.y - CARD_HEIGHT / 2 };
    if (objectJson) placeExisting(JSON.parse(objectJson) as ModelObject, at);
    if (!canModel) return;
    const type = metamodel.objectTypes.find((t) => t.id === typeId);
    const name = e.dataTransfer.getData(DRAG_NAME);
    // Dropped inside the subject's boundary, a new object becomes its child (3.35), if the metamodel lets it.
    const inside = !!type && !!d.subject && insideBoundary(p) && canContain(metamodel, d.subject.objectTypeId, type.id);
    if (type && name) void createNamed(type, name, at, undefined, inside);
    else if (type) setNewType({ type, at, inside });
  }, [canEdit, canModel, flow, metamodel, placeExisting, createNamed, d.subject, subjectInfo]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Labels a line drawn to a boundary (3.40), on this diagram only. */
  const renameDrawnLine = useCallback((id: string, text: string) => {
    const now = layoutRef.current.settings.drawnLines ?? [];
    const label = text.trim();
    const line = now.find((l) => l.id === id);
    if (!line || (line.label ?? '') === label) return;
    void d.send([{ op: 'update_settings', settings: { drawnLines: now.map((l) => (l.id === id ? { ...l, label } : l)) } }]);
  }, [d.send]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * A line drawn between connection points (3.40). Between two cards it is a relationship, chosen as a drag
   * between them chooses one (3.5), and refused if the metamodel allows none. To or from a boundary it
   * is a line on this diagram only.
   */
  const link = useCallback((ends: { source: string; target: string }) => {
    if (!canEdit || ends.source === ends.target) return;
    const isCard = (id: string) => layoutRef.current.elements.has(id);
    const isBoundary = (id: string) => layoutRef.current.settings.boundaries.some((b) => b.id === id);
    if (isCard(ends.source) && isCard(ends.target)) {
      // Between two cards a line is a relationship, which a read-only model cannot gain (15.19).
      if (canModel) setConnecting({ sourceId: ends.source, targetId: ends.target });
      else d.setOpError(tr('The model is read-only, so no relationship can be added. Lines to and from boundaries can still be drawn.'));
      return;
    }
    if (!(isCard(ends.source) || isBoundary(ends.source)) || !(isCard(ends.target) || isBoundary(ends.target))) return;
    const now = layoutRef.current.settings.drawnLines ?? [];
    void d.send([{ op: 'update_settings', settings: { drawnLines: [...now, { id: crypto.randomUUID(), source: ends.source, target: ends.target }] } }]);
  }, [canEdit, canModel, d.send]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A boundary dragged out on the canvas (3.39), holding the cards drawn round. Only this diagram changes. */
  const drewBoundary = useCallback((rect: DrawnRect | null) => {
    setDrawing(false);
    if (!rect || !canEdit) return;
    const at = snap({ x: rect.x, y: rect.y });
    const drawn: Boundary = {
      id: crypto.randomUUID(), kind: 'boundary', label: tr('Boundary'), rule: null, labelAt: 'bottom-left', members: [],
      x: at.x, y: at.y, width: Math.max(80, Math.round(rect.width)), height: Math.max(60, Math.round(rect.height)),
    };
    const nested = new Set(nestingRef.current ? [...nestingRef.current].filter(([, n]) => n.parentId).map(([id]) => id) : []);
    const cards = [...layoutRef.current.elements].filter(([id]) => !nested.has(id) && id !== subjectIdRef.current).map(([id, e]) => ({ id, ...e }));
    const inside = cards.filter((c) => c.x + c.width / 2 >= drawn.x && c.x + c.width / 2 <= drawn.x + drawn.width && c.y + c.height / 2 >= drawn.y && c.y + c.height / 2 <= drawn.y + drawn.height);
    // Drawn inside another, it is nested in it, and the drawn boundaries it was drawn round are nested in it (3.39).
    const now = layoutRef.current.settings.boundaries;
    const within = now.filter((b) => isDrawnBoundary(b) && b.x >= drawn.x && b.y >= drawn.y && b.x + b.width <= drawn.x + drawn.width && b.y + b.height <= drawn.y + drawn.height);
    const nestedNow = renest([...now, drawn], [drawn.id, ...within.map((b) => b.id)]);
    const boundaries = regroup(nestedNow, inside);
    void d.send([{ op: 'update_settings', settings: { boundaries } }]);
  }, [canEdit, snap, d.send]); // eslint-disable-line react-hooks/exhaustive-deps

  // From a connection point to another, on a card or a boundary (3.5, 3.40).
  const onConnect = useCallback((c: Connection) => {
    if (c.source && c.target) link({ source: c.source, target: c.target });
  }, [link]);

  // People aim for the card, not its small handle, so a drop anywhere on a card connects to it.
  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid || !state.fromNode) return;
    const point = 'changedTouches' in event ? event.changedTouches[0]! : event;
    const under = document.elementFromPoint(point.clientX, point.clientY);
    const fromBoundary = state.fromNode.type === 'boundary';
    // Let go on a card, it connects to the card. Inside a boundary, a line from a card still asks what to
    // add there (3.22), so it reaches the boundary at a connection point; one from a boundary has nothing to add (3.40).
    const target = (under?.closest('.react-flow__node-object') ?? (fromBoundary ? under?.closest('.react-flow__node-boundary') : null))?.getAttribute('data-id');
    if (target) {
      link({ source: state.fromNode.id, target });
      return;
    }
    // What it adds would be new to the model, or joined to the card by a new relationship (15.19).
    if (fromBoundary || !canModel) return;
    // Let go on empty canvas, rather than on a panel over it, the line asks what it should connect to (3.22).
    if (!under?.closest('.react-flow__pane, .react-flow__node-boundary')) return;
    const p = flow.screenToFlowPosition({ x: point.clientX, y: point.clientY });
    setAddingFrom({ sourceId: state.fromNode.id, screen: { x: point.clientX, y: point.clientY }, at: { x: p.x - CARD_WIDTH / 2, y: p.y - CARD_HEIGHT / 2 } });
  }, [flow, link, canModel]);

  // While children draw inside parents, dropping a card on another nests it, and dropping it clear lifts it out (2.5).
  // The subject's boundary works the same way whether or not other containment is drawn (3.35).
  const onNodeDragStop = useCallback((_: unknown, node: CanvasNode) => {
    following.current = null;
    if ((!settings.showContainment && !subjectInfo) || !canEdit || node.type !== 'object') return;
    // The boundary itself only moves.
    if (node.id === subjectInfo?.id) return;
    const self = flow.getInternalNode(node.id);
    if (!self) return;
    const at = self.internals.positionAbsolute;
    const cx = at.x + (self.measured.width ?? self.width ?? 0) / 2;
    const cy = at.y + (self.measured.height ?? self.height ?? 0) / 2;
    const descendants = new Set([node.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const n of nodesRef.current) if (n.parentId && descendants.has(n.parentId) && !descendants.has(n.id)) { descendants.add(n.id); grew = true; }
    }
    let target: string | null = null;
    let area = Infinity;
    for (const n of nodesRef.current) {
      if (n.type !== 'object' || descendants.has(n.id)) continue;
      // With containment otherwise off, only the boundary holds anything.
      if (!settings.showContainment && n.id !== subjectInfo?.id) continue;
      // A card that cannot hold this one is just something it was moved over.
      if (!canContain(metamodel, (n as ObjectFlowNode).data.object.objectTypeId, (node as ObjectFlowNode).data.object.objectTypeId)) continue;
      const i = flow.getInternalNode(n.id);
      if (!i) continue;
      const w = i.measured.width ?? i.width ?? 0;
      const h = i.measured.height ?? i.height ?? 0;
      const p = i.internals.positionAbsolute;
      if (cx >= p.x && cx <= p.x + w && cy >= p.y && cy <= p.y + h && w * h < area) { target = n.id; area = w * h; }
    }
    const original = (node as ObjectFlowNode).data.object;
    const current = nesting?.get(node.id)?.parentId ?? null;
    // It stays in the same parent, so this is only a move, which saves like any other.
    if (target === current) return;
    // Nesting or taking out changes the model, which a read-only model refuses, except on a hierarchy diagram where only the diagram changes (3.30, 15.19).
    if (!canModel && !(layoutRef.current.settings.hierarchy && !target)) {
      d.setOpError(tr('The model is read-only, so what holds this object cannot change here.'));
      settling.current.delete(node.id);
      setNestTick((t) => t + 1);
      return;
    }
    const inside = target ? flow.getInternalNode(target)?.internals.positionAbsolute : undefined;
    renesting.current.add(node.id);
    // Puts the card back where it was. It must stop settling first, or the save pending for the drop would keep it where it was let go.
    const putBack = () => { settling.current.delete(node.id); setNestTick((t) => t + 1); };
    // Several relationship types may fit, and then only this person can say which they mean (2.5). A
    // relationship already between the two answers that, and the card waits where it was dropped.
    const ask = async (object: ModelObject): Promise<NestingAnswer> => {
      const parent = target ? d.objects.get(target) : undefined;
      const choices = parent ? containmentChoices(metamodel, parent.objectTypeId, object.objectTypeId) : [];
      if (!parent || choices.length === 0) return { relationshipTypeId: null };
      const links = await api.get<ModelRelationship[]>(`${W}/relationships?objectId=${object.id}&limit=500`);
      const linked = links.some((r) => choices.some((c) => c.relationshipTypeId === r.relationshipTypeId && r.sourceId === (c.parentIsSource ? parent.id : object.id) && r.targetId === (c.parentIsSource ? object.id : parent.id)));
      if (linked) return { relationshipTypeId: null };
      return new Promise((answer) => setNestingChoice({ child: object, parent, choices, answer }));
    };
    /** The relationship that holds a card in its new parent on a hierarchy diagram: the one nesting made, or else one already there. */
    const relationshipTo = async (updated: ModelObject, parentId: string) => {
      if (updated.createdRelationship) return updated.createdRelationship.id;
      const links = await api.get<ModelRelationship[]>(`${W}/relationships?objectId=${original.id}&limit=500`);
      return links.find((r) => (r.sourceId === parentId || r.targetId === parentId) && metamodel.relationshipTypes.some((t) => t.id === r.relationshipTypeId && t.containment))?.id;
    };
    /** The containment relationships between a card and what holds it, which taking it out archives (2.5), as sentences. */
    const atRisk = async (child: ModelObject, holder: ModelObject) => {
      const links = await api.get<ModelRelationship[]>(`${W}/relationships?objectId=${child.id}&limit=500`);
      const name = (id: string) => (id === child.id ? child.name : holder.name);
      return links.flatMap((r) => {
        const type = metamodel.relationshipTypes.find((t) => t.id === r.relationshipTypeId);
        const joins = (r.sourceId === holder.id && r.targetId === child.id) || (r.sourceId === child.id && r.targetId === holder.id);
        return type?.containment && joins ? [`${name(r.sourceId)} ${type.name} ${name(r.targetId)}`] : [];
      });
    };
    void (async () => {
      try {
        const { hierarchy, nested } = layoutRef.current.settings;
        // Out of its parent on a hierarchy diagram: only this diagram changes (3.30).
        if (hierarchy && !target) {
          const { [node.id]: _nested, ...otherNested } = nested;
          const { [node.id]: _link, ...otherLinks } = hierarchy;
          await d.send([{ op: 'move_elements', moves: [{ objectId: original.id, x: at.x, y: at.y }] }, { op: 'update_settings', settings: { nested: otherNested, hierarchy: otherLinks } }]);
          return;
        }
        let object = original;
        // Taking a card out of what holds it changes the model, so it asks first (2.5, 3.35).
        const holder = current && !hierarchy ? d.objects.get(current) : undefined;
        if (holder) {
          const relationships = await atRisk(object, holder);
          const remove = await new Promise<boolean>((answer) => setTakingOut({ child: object, parent: holder, relationships, answer }));
          // Kept, the relationship still makes it a child, so the card goes back inside.
          if (!remove) { putBack(); return; }
          if (holder.id === subjectInfo?.id) {
            // A child of the subject may be one by relationship alone, so the server takes it out by that.
            object = (await api.post<{ object: ModelObject }>(`${W}/objects/${object.id}/take-out`, { parentId: holder.id }, { route: 'canvas' })).object;
            d.rememberObject(object);
            d.setSubjectChildren((prev) => new Set([...prev].filter((x) => x !== object.id)));
            if (!target) {
              const { [node.id]: _gone, ...others } = layoutRef.current.settings.nested;
              // It stays on the diagram where it was dropped, whatever else it relates to.
              await d.send([{ op: 'move_elements', moves: [{ objectId: object.id, x: at.x, y: at.y }] }, { op: 'update_settings', settings: { nested: others } }]);
              return;
            }
          }
        }
        const answer = await ask(object);
        if (answer === 'cancel') { putBack(); return; }
        const updated = await api.patch<ModelObject>(`${W}/objects/${object.id}`, { version: object.version, parentId: target, containmentRelationshipTypeId: answer.relationshipTypeId }, { route: 'canvas' });
        d.rememberObject(updated);
        if (target && target === subjectInfo?.id) d.setSubjectChildren((prev) => new Set([...prev, updated.id]));
        const { [node.id]: previous, ...others } = layoutRef.current.settings.nested;
        const edge = edgeForNewRelationship(updated);
        const sized = { ...(previous?.width !== undefined ? { width: previous.width } : {}), ...(previous?.height !== undefined ? { height: previous.height } : {}) };
        if (target && inside) {
          const links = layoutRef.current.settings.hierarchy;
          const relationshipId = links ? await relationshipTo(updated, target) : undefined;
          const { [node.id]: _replaced, ...otherLinks } = links ?? {};
          const drawn = links ? { hierarchy: relationshipId ? { ...otherLinks, [node.id]: { parentId: target, relationshipId } } : otherLinks } : {};
          void d.send([{ op: 'update_settings', settings: { nested: { ...others, [node.id]: { ...sized, x: at.x - inside.x, y: at.y - inside.y } }, ...drawn } }, ...edge]);
        } else {
          void d.send([{ op: 'move_elements', moves: [{ objectId: object.id, x: at.x, y: at.y }] }, { op: 'update_settings', settings: { nested: others } }, ...edge]);
        }
      } catch (e) {
        d.setOpError(e instanceof Error ? e.message : tr('That could not be nested'));
        putBack();
      } finally {
        renesting.current.delete(node.id);
      }
    })();
  }, [settings.showContainment, canEdit, canModel, flow, nesting, W, metamodel, d.rememberObject, d.send, d.setOpError, edgeForNewRelationship, subjectInfo]); // eslint-disable-line react-hooks/exhaustive-deps

  if (d.loadError) {
    return (
      <main className="centred">
        <ErrorMessage error={d.loadError} />
        <Link to="/diagrams">{tr('Back to diagrams')}</Link>
      </main>
    );
  }
  if (!d.info) return <main className="centred"><p>{tr('Opening diagram…')}</p></main>;
  if (!diagramType) return <main className="centred"><p>{tr('This diagram\'s type is not in the metamodel.')}</p><Link to="/diagrams">{tr('Back to diagrams')}</Link></main>;

  const subjectTypeId = d.subject?.objectTypeId ?? null;
  const onlyNode = selectedNodes.length === 1 && selectedEdges.length === 0 ? selectedNodes[0] : undefined;
  const onlyEdge = selectedEdges.length === 1 && selectedNodes.length === 0 ? selectedEdges[0] : undefined;
  const edgeRelationship = onlyEdge && d.relationships.get(onlyEdge.id);
  const drawnLine = onlyEdge?.id.startsWith(DRAWN_EDGE) ? d.layout.settings.drawnLines.find((l) => `${DRAWN_EDGE}${l.id}` === onlyEdge.id) : undefined;
  const edgeLines = onlyEdge?.data?.connector?.flatMap((id) => { const l = d.lines.get(id); return l ? [l] : []; });
  const edgeBundle = onlyEdge?.data?.bundle?.flatMap((id) => { const r = d.relationships.get(id); return r ? [r] : []; });
  const edgeType = edgeRelationship && metamodel.relationshipTypes.find((t) => t.id === edgeRelationship.relationshipTypeId);
  const multi = selectedNodes.length > 1;
  const alignButton = (mode: AlignMode, Icon: typeof AlignStartVertical, label: string) => (
    <button key={mode} aria-label={label} title={label} onClick={() => applyMoves(align(positioned(selectedNodes.map((n) => n.id)), mode))}><Icon size={16} aria-hidden /></button>
  );
  const saveLabel = { saved: tr('All changes saved'), saving: tr('Saving…'), retrying: tr('Not saved yet. Retrying…') }[d.saveState];
  const placeableNow = placeableTypeIds(metamodel, diagramType, subjectTypeId, new Set(placedTypes.values()));
  const placedTypeSet = new Set(placedTypes.values());
  // Connector types drawn as lines belong in the legend as much as the cards do.
  const legendTypes = new Set([...placedTypeSet, ...[...d.layout.connectors].flatMap((id) => {
    const o = d.objects.get(d.lines.get(id)?.objectId ?? '');
    return o ? [o.objectTypeId] : [];
  })]);
  const shownRelationshipTypes = new Set([...d.layout.edges].flatMap((id) => { const r = d.relationships.get(id); return r ? [r.relationshipTypeId] : []; }));
  const placements = [...d.layout.elements.values()];
  const extent = placements.length
    ? { x: Math.min(...placements.map((p) => p.x)), y: Math.min(...placements.map((p) => p.y)), width: Math.max(...placements.map((p) => p.x + p.width)) - Math.min(...placements.map((p) => p.x)) }
    : { x: 0, y: 0, width: 1000 };
  const relatedObject = relatedFor ? d.objects.get(relatedFor) : undefined;
  const cameFrom = (location.state as { from?: string } | null)?.from;

  return (
    <CanvasActionsContext.Provider value={actions}>
      <div
        className="canvas-root" onDragOver={(e) => { if (canEdit) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={onDrop}
        onPointerMove={onPointerMove} onPointerLeave={() => sharePresence({ cursor: null })} onPointerUp={() => sharePresence({ dragging: [] })}
      >
        {drawing && canEdit && <DrawBoundary onDone={drewBoundary} />}
        <ReactFlow<CanvasNode, RelationshipFlowEdge>
          nodes={shownNodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onConnectEnd={onConnectEnd} onNodeDragStart={onNodeDragStart} onNodeDrag={onNodeDrag} onNodeDragStop={onNodeDragStop}
          colorMode={theme} connectionMode={ConnectionMode.Loose}
          nodesDraggable={canEdit && !panning} nodesConnectable={canEdit && !panning} edgesReconnectable={false}
          snapToGrid={d.layout.settings.snapToGrid} snapGrid={[d.layout.settings.gridSize, d.layout.settings.gridSize]}
          minZoom={0.05} maxZoom={3} deleteKeyCode={null} disableKeyboardA11y={false}
          selectionKeyCode="Shift" multiSelectionKeyCode={['Shift', 'Meta', 'Control']} panActivationKeyCode="Space"
          selectionMode={SelectionMode.Partial} onMove={(_, v) => setZoom(v.zoom)}
          proOptions={{ hideAttribution: false }}
        >
          <Background variant={BackgroundVariant.Dots} gap={d.layout.settings.gridSize} size={1.5} color="var(--grid)" bgColor="var(--canvas)" />
          <LivePresence others={d.live.others} />
          {showAll && showMinimap && (
            <FloatingPanel id="minimap" name={tr('map')} layout={panels} as="div" className="minimap-panel">
              <MiniMap pannable zoomable className="minimap" ariaLabel={tr('Diagram overview')} nodeColor={(n) => (n.type === 'object' ? (n.data as ObjectNodeData).colour : 'transparent')} />
            </FloatingPanel>
          )}
        </ReactFlow>

        {showAll && (
          <>
            <FloatingPanel id="toolbar" name={tr('toolbar')} layout={panels} as="header" bar className="canvas-toolbar">
              {cameFrom
                ? <Link to={`/diagrams/${cameFrom}`} aria-label={tr('Back to the previous diagram')} title={tr('Back to the previous diagram')}><ArrowLeft size={16} aria-hidden /></Link>
                : !shared && <Link to="/diagrams" aria-label={tr('Back to diagrams')} title={tr('Back to diagrams')}><ArrowLeft size={16} aria-hidden /></Link>}
              <div className="canvas-title">
                <strong>{d.info.name}</strong>
                <span className="muted">{d.subject ? tr('{{type}} of {{name}}', { type: diagramType.name, name: d.subject.name }) : diagramType.name}{workspace?.live && !shared ? ` · ${tr('Live, read-only')}` : ''}</span>
              </div>
              {canEdit && (
                <>
                  <span className="divider" />
                  <button aria-label={tr('Undo')} title={tr('Undo')} disabled={d.history.undo === 0} onClick={() => void d.undo()}><Undo2 size={16} aria-hidden /></button>
                  <button aria-label={tr('Redo')} title={tr('Redo')} disabled={d.history.redo === 0} onClick={() => void d.redo()}><Redo2 size={16} aria-hidden /></button>
                  <button title={tr('Arrange everything automatically')} onClick={autoLayout}><LayoutGrid size={16} aria-hidden /> {tr('Auto layout')}</button>
                  <span className="save-state" role="status" data-state={d.saveState}>{saveLabel}</span>
                </>
              )}
              {!shared && <LivePeople others={d.live.others} connected={d.live.connected} />}
              <span className="divider" />
              {canEdit && !shared && <ShareButton diagramId={diagramId} view={() => ({ ...flow.getViewport(), selection: selectedNodes.map((n) => n.id) })} />}
              {!shared && <ExportMenu diagramId={diagramId} name={d.info.name} onImage={(format, t) => exportDiagramImage(flow.getNodes(), format, t, theme, d.info!.name)} />}
              {!shared && <HelpLink />}
              <ThemeSelect />
              {!shared && <button aria-label={showPalette ? tr('Hide palette') : tr('Show palette')} aria-pressed={showPalette} title={tr('Palette')} onClick={() => setShowPalette(!showPalette)}><PanelLeft size={16} aria-hidden /></button>}
              {!shared && <button aria-label={showDetails ? tr('Hide details') : tr('Show details')} aria-pressed={showDetails} title={tr('Details')} onClick={() => setShowDetails(!showDetails)}><PanelRight size={16} aria-hidden /></button>}
              <button aria-label={tr('Reset panel positions')} title={tr('Put every panel back where it started, and open it')} disabled={!panels.changed} onClick={panels.reset}><PanelsTopLeft size={16} aria-hidden /></button>
            </FloatingPanel>

            {multi && canEdit && (
              <FloatingPanel id="align" name={tr('alignment toolbar')} layout={panels} as="div" bar className="align-toolbar" role="toolbar" aria-label={tr('Align and distribute')}>
                <span className="muted">{tr('{{count, number}} selected', { count: selectedNodes.length })}</span>
                {alignButton('left', AlignStartVertical, tr('Align left'))}
                {alignButton('centre', AlignCenterVertical, tr('Align centre'))}
                {alignButton('right', AlignEndVertical, tr('Align right'))}
                {alignButton('top', AlignStartHorizontal, tr('Align top'))}
                {alignButton('middle', AlignCenterHorizontal, tr('Align middle'))}
                {alignButton('bottom', AlignEndHorizontal, tr('Align bottom'))}
                <button aria-label={tr('Distribute horizontally')} title={tr('Distribute horizontally')} onClick={() => applyMoves(distribute(positioned(selectedNodes.map((n) => n.id)), 'horizontal'))}><AlignHorizontalDistributeCenter size={16} aria-hidden /></button>
                <button aria-label={tr('Distribute vertically')} title={tr('Distribute vertically')} onClick={() => applyMoves(distribute(positioned(selectedNodes.map((n) => n.id)), 'vertical'))}><AlignVerticalDistributeCenter size={16} aria-hidden /></button>
              </FloatingPanel>
            )}

            {canEdit && showPalette && (
              <FloatingPanel id="palette" name={tr('palette')} layout={panels} className="palette-panel" aria-label={tr('Palette')}>
                <Palette
                  metamodel={metamodel} diagramType={diagramType} subjectTypeId={subjectTypeId} placed={placedTypes} colourOf={colourOf} cardTypes={cardTypes}
                  onNew={canModel ? (t) => setNewType({ type: t, at: null }) : null} onBrowse={() => setBrowsing(true)}
                  drawing={drawing} onDraw={setDrawing}
                />
              </FloatingPanel>
            )}

            {showDetails && !shared && (
              <FloatingPanel id="details" name={tr('details')} layout={panels} className="details-panel" aria-label={tr('Details')}>
                {onlyNode ? (
                  <ObjectDetails
                    key={onlyNode.id} object={onlyNode.data.object} type={onlyNode.data.type} metamodel={metamodel} canEdit={canModel} canRemove={canEdit} onSaved={savedFromDetails}
                    onRemove={() => removeSelected([onlyNode.id], [])} onDelete={() => setDeleteObject(onlyNode.id)}
                  />
                ) : onlyEdge?.id.startsWith(DRAWN_EDGE) && drawnLine ? (
                  <DrawnLineDetails
                    key={onlyEdge.id} label={drawnLine.label ?? ''} canEdit={canEdit}
                    ends={[drawnLine.source, drawnLine.target].map((id) => d.objects.get(id)?.name ?? d.layout.settings.boundaries.find((b) => b.id === id)?.label ?? '') as [string, string]}
                    onSave={(label) => renameDrawnLine(drawnLine.id, label)} onRemove={() => removeSelected([], [onlyEdge.id])}
                  />
                ) : onlyEdge && edgeLines?.length ? (
                  <ConnectorDetails
                    key={onlyEdge.id} lines={edgeLines} objects={d.objects} metamodel={metamodel} canEdit={canModel} canRemove={canEdit}
                    onSaved={d.rememberObject} onRemove={removeLines} onStopUsing={setStopUsing} onDelete={setDeleteObject} onExplode={(id) => void explode(id)}
                  />
                ) : onlyEdge && edgeBundle?.length ? (
                  <RelationshipBundleDetails
                    key={onlyEdge.id} relationships={edgeBundle} metamodel={metamodel} canEdit={canModel} canRemove={canEdit} name={(id) => d.objects.get(id)?.name ?? ''}
                    onSaved={d.rememberRelationship} onRemove={(ids) => removeSelected([], ids)} onDelete={setDeleteRelationship}
                  />
                ) : onlyEdge && edgeRelationship && edgeType ? (
                  <RelationshipDetails
                    key={onlyEdge.id} relationship={edgeRelationship} type={edgeType} canEdit={canModel} canRemove={canEdit} onSaved={d.rememberRelationship}
                    sourceName={d.objects.get(edgeRelationship.sourceId)?.name ?? ''} targetName={d.objects.get(edgeRelationship.targetId)?.name ?? ''}
                    onRemove={() => removeSelected([], [onlyEdge.id])} onDelete={() => setDeleteRelationship(onlyEdge.id)}
                  />
                ) : selectedNodes.length === 0 && selectedEdges.length === 0 && selectedBoundary && isDrawnBoundary(selectedBoundary.data.boundary) ? (
                  <BoundaryDetails
                    key={selectedBoundary.id} boundary={selectedBoundary.data.boundary} canEdit={canEdit}
                    parentName={d.layout.settings.boundaries.find((b) => b.id === selectedBoundary.data.boundary.parentId)?.label ?? null}
                    onSave={(patch) => actions.updateBoundary(selectedBoundary.id, patch)} onRemove={() => actions.removeBoundary(selectedBoundary.id)}
                  />
                ) : multi ? (
                  <p className="muted">{tr('{{count, number}} objects selected. Use the toolbar to align them, or press Delete to remove them from this diagram.', { count: selectedNodes.length })}</p>
                ) : (
                  <DiagramDetails
                    info={d.info} settings={d.layout.settings} diagramType={diagramType} metamodel={metamodel} canEdit={canEdit}
                    subjectName={d.subject?.name ?? null} placedTypeIds={placedTypeSet} extent={extent}
                    placedObjects={[...d.layout.elements.keys()].flatMap((id) => { const o = d.objects.get(id); return o ? [{ id, name: o.name, objectTypeId: o.objectTypeId }] : []; })}
                    onSaved={(i) => { d.setInfo(i); void d.reload(); }} send={(ops) => void d.send(ops)}
                    subjectUpdate={subjectInfo && canEdit ? {
                      key: `${d.layout.elements.size}:${d.subjectChildren.size}`,
                      apply: (ops, objects) => { objects.forEach(d.rememberObject); return d.send(ops); },
                    } : null}
                  />
                )}
              </FloatingPanel>
            )}

            {settings.legend && <Legend layout={panels} metamodel={metamodel} objectTypeIds={legendTypes} relationshipTypeIds={shownRelationshipTypes} colourOf={colourOf} />}

            <FloatingPanel id="zoom" name={tr('zoom controls')} layout={panels} as="div" bar className="zoom-controls" role="group" aria-label={tr('Zoom')}>
              <button aria-label={tr('Zoom out')} title={tr('Zoom out')} onClick={() => void flow.zoomOut({ duration: 120 })}><Minus size={16} aria-hidden /></button>
              <span className="zoom-level" aria-live="polite">{Math.round(zoom * 100)}%</span>
              <button aria-label={tr('Zoom in')} title={tr('Zoom in')} onClick={() => void flow.zoomIn({ duration: 120 })}><Plus size={16} aria-hidden /></button>
              <button aria-label={tr('Fit to screen')} title={tr('Fit to screen')} onClick={() => void flow.fitView({ padding: FIT_PADDING, duration: 250 })}><Maximize size={16} aria-hidden /></button>
              <button aria-pressed={showMinimap} onClick={() => setShowMinimap(!showMinimap)}>{tr('Map')}</button>
            </FloatingPanel>
          </>
        )}
        {!showAll && (
          <button className="overlay restore-overlays" onClick={() => setShowAll(true)}>{tr('Show controls')}</button>
        )}

        {d.live.ended && (
          <div className="overlay op-error" role="alert"><span>{tr('{{reason}}. What you see may be out of date.', { reason: d.live.ended })}</span></div>
        )}
        {d.opError && (
          <div className="overlay op-error" role="alert">
            <span>{d.opError}</span>
            <button aria-label={tr('Dismiss')} onClick={() => d.setOpError(null)}>×</button>
          </div>
        )}
        {nodes.length === 0 && d.layout.elements.size === 0 && (
          <div className="empty-canvas" role="status">
            {canEdit
              ? placeableNow.size > 0 ? tr('Add an object from the palette to start this diagram.') : tr('This diagram cannot show anything yet, because no object type here connects to its subject in the metamodel.')
              : tr('This diagram is empty.')}
          </div>
        )}

        {newType && (
          <NewObjectDialog
            type={newType.type} initialName={newType.name} metamodel={metamodel} subject={newType.from || newType.inside ? null : d.subject} defaultDomainId={d.info.domainId} onClose={() => setNewType(null)}
            inside={newType.inside ? d.subject : null}
            onCreated={(o) => {
              const { at, from, inside } = newType;
              setNewType(null);
              if (inside) madeInside(o);
              if (from) placeThenConnect(o, at ?? undefined, from); else placeExisting(o, at ?? undefined);
            }}
            onUseExisting={(id) => {
              const { at, from } = newType;
              setNewType(null);
              if (d.layout.elements.has(id)) {
                if (from && from !== id) setConnecting({ sourceId: from, targetId: id });
                return;
              }
              void api.get<ModelObject>(`${W}/objects/${id}`)
                .then((o) => { if (from) placeThenConnect(o, at ?? undefined, from); else placeExisting(o, at ?? undefined); })
                .catch((e: Error) => d.setOpError(e.message));
            }}
          />
        )}
        {addingFrom && d.objects.get(addingFrom.sourceId) && (
          <AddConnected
            source={d.objects.get(addingFrom.sourceId)!} screen={addingFrom.screen} metamodel={metamodel} diagramId={diagramId} diagramType={diagramType}
            placed={d.layout.elements} colourOf={colourOf} cardTypes={cardTypes} onClose={closeAddingFrom}
            onRelated={(o) => { setAddingFrom(null); placeExisting(o, addingFrom.at); }}
            onExisting={(o) => { setAddingFrom(null); placeThenConnect(o, addingFrom.at, addingFrom.sourceId); }}
            onNew={(t, name) => {
              setAddingFrom(null);
              if (name) void createNamed(t, name, addingFrom.at, addingFrom.sourceId);
              else setNewType({ type: t, at: addingFrom.at, from: addingFrom.sourceId });
            }}
          />
        )}
        {choosingType && (
          <ChooseTypeDialog
            types={metamodel.objectTypes.filter((t) => placeableNow.has(t.id) && addableAsCard(t.id))} onClose={() => setChoosingType(false)}
            onChoose={(t) => { setChoosingType(false); setNewType({ type: t, at: null }); }}
          />
        )}
        {browsing && (
          <BrowseObjectsDialog
            metamodel={metamodel} diagramId={diagramId} types={metamodel.objectTypes.filter((t) => placeableNow.has(t.id))}
            placedCount={d.layout.elements.size}
            onClose={() => setBrowsing(false)} onAdd={(objects) => { setBrowsing(false); placeMany(objects); }}
          />
        )}
        {relatedFor && relatedObject && (
          <ShowRelatedDialog
            objectId={relatedFor} objectName={relatedObject.name} diagramId={diagramId} metamodel={metamodel}
            placed={new Set(d.layout.elements.keys())} shownEdges={d.layout.edges} shownConnectors={d.layout.connectors} at={d.layout.elements.get(relatedFor) ?? { x: 0, y: 0 }}
            onClose={() => setRelatedFor(null)}
            onAdd={(ops, objects, relationships, lines, lineObjects) => {
              setRelatedFor(null);
              for (const o of objects) d.rememberObject(o);
              for (const r of relationships) d.rememberRelationship(r);
              d.rememberLines(lines, lineObjects);
              // Objects of a type this diagram draws as cards are offered, and come as cards (3.38).
              void d.send([...markCards(objects), ...ops]);
            }}
          />
        )}
        {drillFor && (
          <SubjectDiagramDialog
            objectId={drillFor.objectId} name={drillFor.name} choices={drillFor.choices} chosen={drillFor.chosen} onClose={() => setDrillFor(null)}
            onCreate={async (diagramTypeId, excludeObjectTypeIds) => {
              const made = drillFor.explode
                ? await api.post<{ id: string }>(`${W}/diagrams/${diagramId}/explode`, { objectId: drillFor.objectId, excludeObjectTypeIds }, { route: 'canvas' })
                : await api.post<{ id: string }>(`${W}/objects/${drillFor.objectId}/drill`, { fromDiagramId: diagramId, diagramTypeId, excludeObjectTypeIds }, { route: 'canvas' });
              setDrillFor(null);
              navigate(`/diagrams/${made.id}`, { state: { from: diagramId } });
            }}
          />
        )}
        {takingOut && (
          <TakeOutDialog
            child={takingOut.child} parent={takingOut.parent} relationships={takingOut.relationships}
            onAnswer={(remove) => { setTakingOut(null); takingOut.answer(remove); }}
          />
        )}
        {connecting && (
          <ConnectDialog
            diagramId={diagramId} sourceId={connecting.sourceId} targetId={connecting.targetId} placed={[...d.layout.elements.keys()]} shownEdges={d.layout.edges}
            shownConnectors={d.layout.connectors} defaultDomainId={d.info.domainId}
            objects={d.objects} metamodel={metamodel} onClose={() => setConnecting(null)}
            onConnector={(line, object) => {
              setConnecting(null);
              d.rememberLines([line], [object]);
              if (!d.layout.connectors.has(line.id)) void d.send([{ op: 'place_connector', relationshipId: line.id }]);
            }}
            onReuse={(r: ModelRelationship) => { d.rememberRelationship(r); setConnecting(null); void d.send([{ op: 'place_edge', relationshipId: r.id }]); }}
            onCreated={(r: ModelRelationship) => { d.rememberRelationship(r); setConnecting(null); void d.send([{ op: 'place_edge', relationshipId: r.id }]); }}
          />
        )}
        {nestingChoice && (
          <NestingChoiceDialog
            child={nestingChoice.child} parent={nestingChoice.parent} choices={nestingChoice.choices} metamodel={metamodel}
            onAnswer={(answer) => { setNestingChoice(null); nestingChoice.answer(answer); }}
          />
        )}
        {deleteObject && (
          <DeleteObjectDialog
            objectId={deleteObject} onClose={() => setDeleteObject(null)}
            onDeleted={() => { setDeleteObject(null); void d.reload(); }}
          />
        )}
        {stopUsing && (
          <Modal title={tr('Stop {{consumer}} using {{name}}?', { consumer: d.objects.get(stopUsing.targetId)?.name ?? tr('it'), name: d.objects.get(stopUsing.objectId)?.name ?? tr('this') })} onClose={() => setStopUsing(null)}>
            <p>{tr('The relationship between them is deleted from the model, so this line goes from every diagram, for everyone. {{name}} itself stays. An Administrator can restore the relationship from the archive in Settings.', { name: d.objects.get(stopUsing.objectId)?.name })}</p>
            <ErrorMessage error={deleting.error} />
            <div className="row">
              <button className="danger" disabled={deleting.busy} onClick={async () => {
                if (await deleting.run(() => api.del(`${W}/relationships/${stopUsing.id}`))) {
                  setStopUsing(null);
                  void d.reload();
                }
              }}>{tr('Stop using it')}</button>
              <button onClick={() => setStopUsing(null)}>{tr('Cancel')}</button>
            </div>
          </Modal>
        )}
        {deleteRelationship && (
          <Modal title={tr('Delete this relationship from the model?')} onClose={() => setDeleteRelationship(null)}>
            <p>{tr('It disappears from every diagram, for everyone. An Administrator can restore it from the archive in Settings.')}</p>
            <ErrorMessage error={deleting.error} />
            <div className="row">
              <button className="danger" disabled={deleting.busy} onClick={async () => {
                if (await deleting.run(() => api.del(`${W}/relationships/${deleteRelationship}`))) {
                  setDeleteRelationship(null);
                  void d.reload();
                }
              }}>{tr('Delete from model')}</button>
              <button onClick={() => setDeleteRelationship(null)}>{tr('Cancel')}</button>
            </div>
          </Modal>
        )}
      </div>
    </CanvasActionsContext.Provider>
  );
}

export function CanvasPage({ id }: { id: string }) {
  const { M, W, workspace } = useSession();
  const navigate = useNavigate();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const info = useQuery({ queryKey: ['diagram-info', W, id], queryFn: () => api.get<DiagramInfo>(`${W}/diagrams/${id}/info`), enabled: !!W, gcTime: 0 });
  if (mm.error) return <main className="centred"><ErrorMessage error={mm.error} /></main>;
  if (info.error) return <main className="centred"><ErrorMessage error={info.error} /><Link to="/diagrams">{tr('Back to diagrams')}</Link></main>;
  if (!workspace) {
    return <main className="centred"><p>{tr('Choose a workspace first.')}</p><button onClick={() => navigate('/diagrams')}>{tr('Diagrams')}</button></main>;
  }
  if (!mm.data || !info.data) return <main className="centred"><p>{tr('Opening diagram…')}</p></main>;
  // A diagram type names its renderer, and only graphs use the canvas (3.14, 3.15).
  const renderer = mm.data.diagramTypes.find((t) => t.id === info.data.diagramTypeId)?.renderer;
  if (renderer === 'matrix') return <MatrixView key={id} info={info.data} metamodel={mm.data} />;
  if (renderer === 'catalogue') return <CatalogueView key={id} info={info.data} metamodel={mm.data} />;
  return (
    <ReactFlowProvider>
      <Canvas key={id} metamodel={mm.data} diagramId={id} />
    </ReactFlowProvider>
  );
}
