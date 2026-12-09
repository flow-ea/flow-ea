import { BOUNDARY_LABEL_CORNERS, isDrawnBoundary, type Boundary, type BoundaryLabelCorner } from '@flow-ea/shared';
import { Handle, NodeResizer, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import { ArrowDownLeft, ArrowDownRight, ArrowUpLeft, ArrowUpRight, Pencil, X } from 'lucide-react';
import { memo, useContext, useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { CanvasActionsContext } from './ObjectNode';

export interface BoundaryNodeData extends Record<string, unknown> { boundary: Boundary; canEdit: boolean; ruleLabel: string | null }
export type BoundaryFlowNode = Node<BoundaryNodeData, 'boundary'>;

/** The outline colour a drawn boundary has until someone picks one (3.39). */
export const DRAWN_BOUNDARY_COLOUR = '#64748b';

const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left];

/** A connection point on each side, as a card has, to draw a line to or from the boundary (3.40). */
const points = (canEdit: boolean) => SIDES.map((side) => <Handle key={side} id={side} type="source" position={side} isConnectable={canEdit} />);

function BoundaryNodeView({ data, selected }: NodeProps<BoundaryFlowNode>) {
  const { boundary, canEdit, ruleLabel } = data;
  if (isDrawnBoundary(boundary)) return <><DrawnBoundary boundary={boundary} canEdit={canEdit} selected={!!selected} />{points(canEdit)}</>;
  return (
    <>
      {canEdit && <NodeResizer isVisible={selected} minWidth={80} minHeight={60} color="var(--accent)" />}
      <div className="boundary" data-kind={boundary.kind}>
        <div className="boundary-label">{boundary.label}{ruleLabel && <span className="muted"> · {ruleLabel}</span>}</div>
      </div>
      {points(canEdit)}
    </>
  );
}

const CORNERS: Record<BoundaryLabelCorner, { icon: typeof ArrowDownLeft; name: () => string }> = {
  'bottom-left': { icon: ArrowDownLeft, name: () => tr('Label bottom left') },
  'bottom-right': { icon: ArrowDownRight, name: () => tr('Label bottom right') },
  'top-left': { icon: ArrowUpLeft, name: () => tr('Label top left') },
  'top-right': { icon: ArrowUpRight, name: () => tr('Label top right') },
};

/**
 * A boundary drawn by hand on this diagram only (3.39). It looks like the subject's boundary (3.31),
 * holds the cards put in it, and is never in the model. Its menu, shown on hover, moves its label to
 * another corner and changes its colour.
 */
function DrawnBoundary({ boundary, canEdit, selected }: { boundary: Boundary; canEdit: boolean; selected: boolean }) {
  const actions = useContext(CanvasActionsContext)!;
  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  // The menu sits outside the outline, so it waits a moment for the pointer to reach it.
  const show = () => { clearTimeout(hideTimer.current); setHovered(true); };
  const hide = () => { clearTimeout(hideTimer.current); hideTimer.current = setTimeout(() => setHovered(false), 250); };
  const corner = boundary.labelAt ?? 'bottom-left';
  const colour = boundary.colour ?? DRAWN_BOUNDARY_COLOUR;
  const update = (patch: Partial<Boundary>) => actions.updateBoundary(boundary.id, patch);
  const finish = (text: string | null) => {
    setEditing(false);
    if (text !== null && text.trim() !== boundary.label) update({ label: text.trim() });
  };
  return (
    <>
      {canEdit && <NodeResizer isVisible={selected} minWidth={80} minHeight={60} color="var(--accent)" />}
      {canEdit && (
        <NodeToolbar
          // A boundary sits beneath the cards, so its menu would sit beneath the canvas too without a place of its own.
          position={Position.Top} isVisible={hovered || selected} className="context-toolbar boundary-menu" style={{ zIndex: 1000 }}
          aria-label={tr('Actions for boundary {{name}}', { name: boundary.label })} onMouseEnter={show} onMouseLeave={hide}
        >
          {BOUNDARY_LABEL_CORNERS.map((c) => {
            const { icon: Icon, name } = CORNERS[c];
            return (
              <button key={c} className="icon-button" aria-pressed={corner === c} aria-label={name()} title={name()} onClick={() => update({ labelAt: c })}>
                <Icon size={15} aria-hidden />
              </button>
            );
          })}
          <label className="boundary-colour" title={tr('Colour')}>
            <span className="sr-only">{tr('Colour of boundary {{name}}', { name: boundary.label })}</span>
            <input type="color" value={colour} onChange={(e) => update({ colour: e.target.value })} />
          </label>
          <button onClick={() => setEditing(true)} title={tr('Rename this boundary')}><Pencil size={15} aria-hidden /> {tr('Rename')}</button>
          <button onClick={() => actions.removeBoundary(boundary.id)} title={tr('Remove this boundary. The cards in it stay')}><X size={15} aria-hidden /> {tr('Remove')}</button>
        </NodeToolbar>
      )}
      <div
        className="drawn-boundary" data-testid="drawn-boundary" style={{ '--boundary-colour': colour } as React.CSSProperties}
        onMouseEnter={show} onMouseLeave={hide}
      >
        <div className="drawn-boundary-label" data-corner={corner} title={boundary.description || undefined} onDoubleClick={canEdit ? (e) => { e.stopPropagation(); setEditing(true); } : undefined}>
          {editing ? (
            <input
              className="nodrag" autoFocus defaultValue={boundary.label} maxLength={200} aria-label={tr('Boundary name')}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') finish(e.currentTarget.value);
                if (e.key === 'Escape') finish(null);
              }}
              onBlur={(e) => finish(e.currentTarget.value)}
            />
          ) : (
            <>
              {boundary.label || <span className="muted">{canEdit ? tr('Double-click to name') : ''}</span>}
              {boundary.description && <span className="drawn-boundary-description">{boundary.description}</span>}
            </>
          )}
        </div>
      </div>
    </>
  );
}

export const BoundaryNode = memo(BoundaryNodeView);
