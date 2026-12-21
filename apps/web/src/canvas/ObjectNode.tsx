import { CARD_ATTRIBUTES_MAX, cardAttributeChoices, cardAttributesShown, type Boundary, type LineEnd, type ObjectType, type Status } from '@flow-ea/shared';
import { Handle, NodeResizer, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, CornerLeftUp, CornerRightDown, ExternalLink, Link2, ListChecks, MessageSquare, MessageSquarePlus, Network, PanelRight, Spline, X } from 'lucide-react';
import { createContext, memo, useContext, useEffect, useState } from 'react';
import type { ModelObject } from '../session';
import { CalloutForm, type CalloutChoice, type CalloutContent, type CalloutView } from './CalloutNode';
import { iconFor } from './icons';
import { tr } from '../i18n';

export interface ObjectNodeData extends Record<string, unknown> {
  object: ModelObject;
  type: ObjectType;
  status: Status | null;
  colour: string;
  statusColour: string | null;
  /** The attribute lines the card shows (3.41). */
  details: string[];
  /** Attributes chosen for this card on this diagram, in the order picked, or null for its first two (3.41). */
  chosenAttributes: string[] | null;
  /** The object's LeanIX fact sheet, offered only once LeanIX is turned on, and never on a share link. */
  leanixUrl: string | null;
  /** Drawn around its children while containment is on (3.8). */
  container: boolean;
  nested: boolean;
  /** The smallest this card can be and still hold its children. */
  minWidth: number;
  minHeight: number;
  /** Whether the control to show or hide its children appears (3.20). */
  expand: { expanded: boolean; count: number } | null;
  /** Set on the diagram's subject, drawn as the boundary (3.31), with the diagram one level up if there is one (3.9). */
  boundary: { up: { id: string; name: string } | null } | null;
  /** The subject and its children cannot be taken off the diagram (3.32). */
  locked: boolean;
  /** A connector object drawn as a card on this diagram by choice, which can be drawn as lines again (3.38). */
  asConnector?: boolean;
  /** Its callouts on this diagram (3.43). */
  callouts: CalloutView[];
  /** The attributes a callout on it can show, with their values (3.43). */
  calloutChoices: CalloutChoice[];
  /** Whether this person has its callouts showing (3.43). */
  calloutsShown: boolean;
}
export type ObjectFlowNode = Node<ObjectNodeData, 'object'>;

/** What the small toolbar beside a selected object can do. Stable, so cards do not re-render when it changes. */
export interface CanvasActions {
  /** Whether this diagram can change. */
  canEdit: boolean;
  /** Whether the model can change too, which a read-only model refuses while its diagrams still change (15.19). */
  canModel: boolean;
  connect: (objectId: string) => void;
  remove: (objectId: string) => void;
  setStatus: (objectId: string, statusId: string) => void;
  /** Null on a share link, whose viewers see the diagram and not object details (11.1). */
  openDetails: (() => void) | null;
  drillDown: (objectId: string) => void;
  toggleExpand: (objectId: string) => void;
  showRelated: (objectId: string) => void;
  /** Draws the connector object behind a line as a card, on this diagram only (3.38). */
  drawAsCard: (lineId: string) => void;
  /** Draws a connector object shown as a card as lines again (3.38). */
  drawAsConnector: (objectId: string) => void;
  /** Fixes where one end of a line meets its card, or frees it with null (3.29). */
  setLineEnd: (line: string, end: LineEnd, position: number | null) => void;
  /** Moves a line's label along it, as a share of the way from its start, or with null back to the middle (3.36). */
  setLineLabel: (line: string, position: number | null) => void;
  /** Gives a relationship its own label, typed over the line's after F2, or with null leaves it as it was (3.37). Empty shows its type's name again. */
  renameLine: (line: string, text: string | null) => void;
  /** Chooses the attributes one card shows on this diagram, or with null goes back to its first two (3.41). */
  setCardAttributes: (objectId: string, keys: string[] | null) => void;
  /** Adds a callout to a card on this diagram, beside the card (3.43). */
  addCallout: (objectId: string, content: CalloutContent) => void;
  /** Changes what a callout shows, keeping its place (3.43). */
  updateCallout: (id: string, content: CalloutContent) => void;
  removeCallout: (id: string) => void;
  /** Shows a card's callouts, or hides them, for this person only (3.43). */
  toggleCallouts: (objectId: string) => void;
  /** Opens another diagram, remembering this one for the way back. */
  openDiagram: (diagramId: string) => void;
  /** Changes a boundary on this diagram, such as a drawn one's label, label corner or colour (3.39). */
  updateBoundary: (id: string, patch: Partial<Boundary>) => void;
  /** Takes a boundary off this diagram. The cards in it stay. */
  removeBoundary: (id: string) => void;
}
export const CanvasActionsContext = createContext<CanvasActions | null>(null);

const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left];

function ObjectNodeView({ id, data, selected }: NodeProps<ObjectFlowNode>) {
  const actions = useContext(CanvasActionsContext)!;
  const { object, type, status, colour, statusColour, details, chosenAttributes, container, expand, minWidth, minHeight, leanixUrl, boundary, locked, asConnector } = data;
  const Icon = iconFor(type.icon);
  if (boundary) return <SubjectBoundary id={id} data={data} selected={!!selected} />;
  return (
    <>
      {actions.canEdit && <NodeResizer isVisible={selected} minWidth={minWidth} minHeight={minHeight} color="var(--accent)" />}
      <NodeToolbar position={Position.Top} isVisible={selected} className="context-toolbar" aria-label={tr('Actions for {{name}}', { name: object.name })}>
        {actions.canModel && (
          <button onClick={() => actions.connect(id)} title={tr('Connect to another object')}><Link2 size={15} aria-hidden /> {tr('Connect')}</button>
        )}
        {actions.canModel && type.statuses.length > 0 && (
          <label>
            <span className="sr-only">{tr('Status of {{name}}', { name: object.name })}</span>
            <select value={object.statusId ?? ''} onChange={(e) => actions.setStatus(id, e.target.value)}>
              {type.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        {actions.canEdit && (
          <button onClick={() => actions.showRelated(id)} title={tr('Add connected objects to this diagram')}><Network size={15} aria-hidden /> {tr('Show related')}</button>
        )}
        {actions.openDetails && <button onClick={actions.openDetails} title={tr('Show details')}><PanelRight size={15} aria-hidden /> {tr('Details')}</button>}
        {actions.canEdit && asConnector && !locked && (
          <button onClick={() => actions.drawAsConnector(id)} title={tr('Draw as lines between the objects it connects, on this diagram only')}><Spline size={15} aria-hidden /> {tr('Draw as connector')}</button>
        )}
        {actions.canEdit && !container && cardAttributeChoices(type.attributes).length > 0 && (
          <CardAttributesMenu objectId={id} object={object} type={type} chosen={chosenAttributes} open={selected ? undefined : false} />
        )}
        {actions.canEdit && <AddCalloutMenu objectId={id} data={data} open={selected ? undefined : false} />}
        {leanixUrl && <a className="button" href={leanixUrl} target="_blank" rel="noopener noreferrer" title={tr('Open this fact sheet in LeanIX')}><ExternalLink size={15} aria-hidden /> LeanIX</a>}
        {actions.canEdit && !locked && (
          <button onClick={() => actions.remove(id)} title={tr('Remove from this diagram. It stays in the model')}><X size={15} aria-hidden /> {tr('Remove')}</button>
        )}
      </NodeToolbar>
      <div className={`object-card${container ? ' is-container' : ''}`} data-shape={type.shape} style={{ '--type-colour': colour } as React.CSSProperties}>
        <div className="object-card-head">
          <span className="object-badge" data-shape={type.shape}><Icon size={16} aria-hidden /></span>
          <span className="object-name" title={object.name}>{object.name}</span>
          {expand && (
            <button
              className="drill expand nodrag" onClick={(e) => { e.stopPropagation(); actions.toggleExpand(id); }} aria-expanded={expand.expanded}
              aria-label={expand.expanded ? tr('Collapse {{name}}', { name: object.name }) : tr('Expand {{name}}', { name: object.name })} title={expand.expanded ? tr('Hide what is inside') : tr('Show the {{total, number}} inside', { total: expand.count })}
            >
              {expand.expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              {!expand.expanded && <span>{expand.count}</span>}
            </button>
          )}
          <button
            className="drill nodrag" onClick={(e) => { e.stopPropagation(); actions.drillDown(id); }}
            aria-label={tr('Drill into {{name}}', { name: object.name })} title={tr('Open or create a diagram of {{name}}', { name: object.name })}
          >
            <CornerRightDown size={14} aria-hidden />
          </button>
        </div>
        <div className="object-type">
          {type.name}
          {status && (
            <span className="object-status">
              <span className="swatch" style={{ background: statusColour ?? status.colour }} aria-hidden /> {status.name}
            </span>
          )}
        </div>
        {!container && details.map((d) => <div className="object-detail" key={d} title={d}>{d}</div>)}
      </div>
      {data.callouts.length > 0 && <CalloutToggle objectId={id} data={data} />}
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} isConnectable={actions.canEdit} />
      ))}
    </>
  );
}

/**
 * The diagram's subject, drawn as an outline round its children rather than as a card (3.31), as a
 * C4 diagram draws a software system's boundary. It cannot be removed while it is the subject (3.32).
 */
function SubjectBoundary({ id, data, selected }: { id: string; data: ObjectNodeData; selected: boolean }) {
  const actions = useContext(CanvasActionsContext)!;
  const { object, type, colour, minWidth, minHeight, boundary, status, statusColour } = data;
  const Icon = iconFor(type.icon);
  return (
    <>
      {actions.canEdit && <NodeResizer isVisible={selected} minWidth={minWidth} minHeight={minHeight} color="var(--accent)" />}
      <NodeToolbar position={Position.Top} isVisible={selected} className="context-toolbar" aria-label={tr('Actions for {{name}}', { name: object.name })}>
        {actions.canModel && (
          <button onClick={() => actions.connect(id)} title={tr('Connect to another object')}><Link2 size={15} aria-hidden /> {tr('Connect')}</button>
        )}
        {actions.canEdit && (
          <button onClick={() => actions.showRelated(id)} title={tr('Add connected objects to this diagram')}><Network size={15} aria-hidden /> {tr('Show related')}</button>
        )}
        {actions.openDetails && <button onClick={actions.openDetails} title={tr('Show details')}><PanelRight size={15} aria-hidden /> {tr('Details')}</button>}
      </NodeToolbar>
      <div className="subject-boundary" style={{ '--type-colour': colour } as React.CSSProperties} data-testid="subject-boundary">
        <div className="subject-boundary-head">
          <span className="object-badge" data-shape={type.shape}><Icon size={16} aria-hidden /></span>
          <span className="subject-boundary-name" title={object.name}>{object.name}</span>
          <span className="subject-boundary-type">
            [{type.name}]
            {status && <> · <span className="swatch" style={{ background: statusColour ?? status.colour }} aria-hidden /> {status.name}</>}
          </span>
          {boundary?.up && (
            <button
              className="drill nodrag" onClick={(e) => { e.stopPropagation(); actions.openDiagram(boundary.up!.id); }}
              aria-label={tr('Up to {{name}}', { name: boundary.up.name })} title={tr('Open the diagram one level up: {{name}}', { name: boundary.up.name })}
            >
              <CornerLeftUp size={14} aria-hidden />
            </button>
          )}
        </div>
      </div>
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} isConnectable={actions.canEdit} />
      ))}
    </>
  );
}

export const ObjectNode = memo(ObjectNodeView);

/**
 * Chooses which attributes a card shows on this diagram, up to two, in the order ticked (3.41).
 * Long text, web address, person and reference attributes are never offered.
 */
function CardAttributesMenu({ objectId, object, type, chosen, open: forced }: {
  objectId: string; object: ModelObject; type: ObjectType; chosen: string[] | null; open: false | undefined;
}) {
  const actions = useContext(CanvasActionsContext)!;
  const [open, setOpen] = useState(false);
  useEffect(() => { if (forced === false) setOpen(false); }, [forced]);
  const choices = cardAttributeChoices(type.attributes);
  const shown = cardAttributesShown(type.attributes, object.attributes, chosen ?? undefined).map((a) => a.key);
  const toggle = (key: string) => {
    const next = shown.includes(key) ? shown.filter((k) => k !== key) : [...shown, key];
    if (next.length <= CARD_ATTRIBUTES_MAX) actions.setCardAttributes(objectId, next);
  };
  return (
    <div className="card-attributes">
      <button onClick={() => setOpen(!open)} aria-expanded={open} title={tr('Choose the attributes this card shows on this diagram')}>
        <ListChecks size={15} aria-hidden /> {tr('Attributes')}
      </button>
      {open && (
        <div className="card-attributes-menu nodrag nowheel" role="group" aria-label={tr('Attributes shown on {{name}}', { name: object.name })}>
          <p className="muted">{tr('Choose up to two, shown in the order you tick them.')}</p>
          {choices.map((a) => {
            const on = shown.includes(a.key);
            return (
              <label key={a.key}>
                <input type="checkbox" checked={on} disabled={!on && shown.length >= CARD_ATTRIBUTES_MAX} onChange={() => toggle(a.key)} /> {a.name}
              </label>
            );
          })}
          <button onClick={() => actions.setCardAttributes(objectId, null)} disabled={chosen === null} title={tr('Show the first two attributes that have a value, as a card does until you choose')}>
            {tr('Back to default')}
          </button>
        </div>
      )}
    </div>
  );
}

/** The Callout button in a card's toolbar, which opens the form to add one (3.43). */
function AddCalloutMenu({ objectId, data, open: forced }: { objectId: string; data: ObjectNodeData; open: false | undefined }) {
  const actions = useContext(CanvasActionsContext)!;
  const [open, setOpen] = useState(false);
  useEffect(() => { if (forced === false) setOpen(false); }, [forced]);
  return (
    <div className="card-attributes">
      <button onClick={() => setOpen(!open)} aria-expanded={open} title={tr('Add a callout to this card, on this diagram only')}>
        <MessageSquarePlus size={15} aria-hidden /> {tr('Callout')}
      </button>
      {open && (
        <div className="card-attributes-menu callout-menu nodrag nowheel">
          <CalloutForm
            objectName={data.object.name} choices={data.calloutChoices}
            onSave={(content) => { actions.addCallout(objectId, content); setOpen(false); }} onCancel={() => setOpen(false)}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The count of a card's callouts, on its corner (3.43). Callouts are hidden until someone wants them:
 * choosing the count shows this card's, and choosing it again hides them, for this person only.
 */
function CalloutToggle({ objectId, data }: { objectId: string; data: ObjectNodeData }) {
  const actions = useContext(CanvasActionsContext)!;
  const { callouts, calloutsShown, object } = data;
  const count = callouts.length;
  return (
    <button
      className="callout-count nodrag" onClick={() => actions.toggleCallouts(objectId)} aria-pressed={calloutsShown}
      aria-label={tr('{{count}} callouts on {{name}}', { count, name: object.name })}
      title={calloutsShown ? tr('Hide this card’s callouts') : tr('Show this card’s callouts')}
    >
      <MessageSquare size={11} aria-hidden /> {count}
    </button>
  );
}
