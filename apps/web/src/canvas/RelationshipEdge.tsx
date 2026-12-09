import { RELATIONSHIP_LABEL_MAX, type DataModelEnd, type LineEnd, type LineShape } from '@flow-ea/shared';
import {
  BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, getStraightPath, Position, useInternalNode, useReactFlow, type Edge, type EdgeProps, type InternalNode,
} from '@xyflow/react';
import { RectangleHorizontal, PanelRight } from 'lucide-react';
import { memo, useContext, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { nearestOnBorder, pointOnBorder, wrap, type Box } from './lineEnds';
import { clampShare, LABEL_BIG_STEP, LABEL_STEP, labelSize, nearestShare, pointAlongPath, samplePath, type Point } from './lineLabels';
import { CanvasActionsContext } from './ObjectNode';
import { tr } from '../i18n';

export interface RelationshipEdgeData extends Record<string, unknown> {
  label: string;
  dash: string | undefined;
  shape: LineShape;
  /** Separates several relationships between the same two objects, so none hides another. */
  offset: number;
  /** Crow's foot ends, for a relationship type with data model ends (3.23). Null draws its usual arrows. */
  ends: { source: DataModelEnd | null; target: DataModelEnd | null } | null;
  /** The relationships bundled into this edge, when their type bundles parallel lines. */
  bundle?: string[];
  /** The connector lines this edge draws, by consumer relationship (3.24). Absent for an ordinary relationship. */
  connector?: string[];
  /** A connector is drawn in its type's colour. */
  colour?: string;
  /** Ends moved by hand, as places round the card's border (3.29). An end not given meets the card nearest the other end. */
  fixed?: { source?: number; target?: number };
  /** Where its label has been moved to, as a share of the way along it from the start (3.36). Absent puts it at the middle. */
  labelAt?: number;
  /** Whether its ends and label can be moved: not on a read-only diagram, nor on a line drawn to a collapsed parent instead of its own card. */
  movable?: boolean;
  /** Its label is being typed over in place, after F2 (3.37). */
  renaming?: boolean;
  /** Drawn by hand to or from a boundary, on this diagram only (3.40). */
  drawn?: boolean;
}
export type RelationshipFlowEdge = Edge<RelationshipEdgeData, 'relationship'>;

function centre(node: InternalNode) {
  const w = node.measured.width ?? 0;
  const h = node.measured.height ?? 0;
  return { x: node.internals.positionAbsolute.x + w / 2, y: node.internals.positionAbsolute.y + h / 2, w, h };
}

const boxOf = (node: InternalNode): Box => ({
  x: node.internals.positionAbsolute.x, y: node.internals.positionAbsolute.y, w: node.measured.width ?? 0, h: node.measured.height ?? 0,
});

/** How far one arrow key press moves an end round the border, and with Shift, a whole side. */
const STEP = 0.05;

/** Where the line from this card's centre towards the other card crosses the card's edge. */
function borderPoint(from: ReturnType<typeof centre>, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return { x: from.x, y: from.y, side: Position.Top };
  const scale = Math.min(Math.abs(from.w / 2 / (dx || 1e-6)), Math.abs(from.h / 2 / (dy || 1e-6)));
  const x = from.x + dx * scale;
  const y = from.y + dy * scale;
  const horizontal = Math.abs(dx) * from.h > Math.abs(dy) * from.w;
  const side = horizontal ? (dx > 0 ? Position.Right : Position.Left) : (dy > 0 ? Position.Bottom : Position.Top);
  return { x, y, side };
}

const SIDE_NORMAL: Record<Position, { x: number; y: number }> = {
  [Position.Top]: { x: 0, y: -1 }, [Position.Bottom]: { x: 0, y: 1 }, [Position.Left]: { x: -1, y: 0 }, [Position.Right]: { x: 1, y: 0 },
};

/**
 * The information engineering glyph for one end, drawn at point p with u pointing away from the card.
 * Nearest the card is the maximum (a bar for one, a crow's foot for many), and beyond it the minimum
 * (a ring for zero, a bar for one).
 */
export function endGlyph(end: DataModelEnd, p: { x: number; y: number }, u: { x: number; y: number }) {
  const v = { x: -u.y, y: u.x };
  const at = (along: number, across = 0) => `${p.x + u.x * along + v.x * across} ${p.y + u.y * along + v.y * across}`;
  const bar = (d: number) => `M ${at(d, 7)} L ${at(d, -7)}`;
  const foot = `M ${at(0, 7)} L ${at(12)} M ${at(0)} L ${at(12)} M ${at(0, -7)} L ${at(12)}`;
  const many = end === 'Zero or many' || end === 'One or many';
  const zero = end === 'Zero or one' || end === 'Zero or many';
  const lines = [many ? foot : bar(8), ...(zero ? [] : [bar(many ? 17 : 14)])].join(' ');
  const ringAlong = many ? 19 : 18;
  const ring = zero ? { cx: p.x + u.x * ringAlong, cy: p.y + u.y * ringAlong, r: 4.5 } : null;
  return { lines, ring };
}

function EndGlyph({ end, p, u, stroke, width }: { end: DataModelEnd; p: { x: number; y: number }; u: { x: number; y: number }; stroke: string; width: number }) {
  const g = endGlyph(end, p, u);
  return (
    <g className="data-model-end" data-end={end}>
      <path d={g.lines} fill="none" stroke={stroke} strokeWidth={width} />
      {g.ring && <circle cx={g.ring.cx} cy={g.ring.cy} r={g.ring.r} fill="var(--canvas)" stroke={stroke} strokeWidth={width} />}
    </g>
  );
}

function RelationshipEdgeView({ id, source, target, data, selected, markerStart, markerEnd, style }: EdgeProps<RelationshipFlowEdge>) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const actions = useContext(CanvasActionsContext);
  const flow = useReactFlow();
  // While an end is dragged it follows the pointer here, and is saved once, when it is let go.
  const [drag, setDrag] = useState<{ end: LineEnd; position: number; moved: boolean } | null>(null);
  // A label being dragged follows the pointer along the line likewise, over points sampled when it was picked up.
  const [labelDrag, setLabelDrag] = useState<{ share: number; moved: boolean } | null>(null);
  const samples = useRef<Point[] | null>(null);
  const labelWidth = useMemo(() => (data?.label ? labelSize(data.label).w : 0), [data?.label]);
  if (!sourceNode || !targetNode || !data) return null;

  const a = centre(sourceNode);
  const b = centre(targetNode);
  const boxes = { source: boxOf(sourceNode), target: boxOf(targetNode) };
  const fixedAt = (end: LineEnd) => (drag?.end === end ? drag.position : data.fixed?.[end]);
  const sourceAt = fixedAt('source');
  const targetAt = fixedAt('target');
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = (-(b.y - a.y) / length) * data.offset;
  const ny = ((b.x - a.x) / length) * data.offset;
  // A fixed end stays where it was put. A free one meets its card nearest the other end, set apart from parallel lines.
  const sFixed = sourceAt === undefined ? null : pointOnBorder(boxes.source, sourceAt);
  const tFixed = targetAt === undefined ? null : pointOnBorder(boxes.target, targetAt);
  const free = (from: ReturnType<typeof centre>, towards: { x: number; y: number }) => {
    const p = borderPoint(from, towards);
    return { x: p.x + nx, y: p.y + ny, side: p.side };
  };
  const s = sFixed ?? free(a, tFixed ?? b);
  const t = tFixed ?? free(b, sFixed ?? a);
  const args = {
    sourceX: s.x, sourceY: s.y, sourcePosition: s.side,
    targetX: t.x, targetY: t.y, targetPosition: t.side,
  };
  const [path, labelX, labelY] = data.shape === 'straight'
    ? getStraightPath(args)
    : data.shape === 'orthogonal'
      ? getSmoothStepPath({ ...args, borderRadius: 10 })
      : getBezierPath(args);
  // A label not moved sits where React Flow puts it, at the middle.
  const labelShare = labelDrag?.share ?? data.labelAt;
  const labelPoint = (labelShare === undefined ? null : pointAlongPath(path, labelShare)) ?? { x: labelX, y: labelY };

  const stroke = selected ? 'var(--accent)' : data.colour ?? 'var(--edge)';
  const width = selected ? 2.5 : data.connector ? 2 : 1.5;
  // Straight lines leave along themselves, and curved or orthogonal ones square to the card's side.
  const span = Math.hypot(t.x - s.x, t.y - s.y) || 1;
  const dx = (t.x - s.x) / span;
  const dy = (t.y - s.y) / span;
  const movable = !!(selected && data.movable && actions?.canEdit);
  // One connector line, not a bundle, offers to draw its object as a card on this diagram (3.38).
  const switchable = !!(selected && actions?.canEdit && data.connector?.length === 1);
  const save = (end: LineEnd, position: number | null) => actions?.setLineEnd(id, end, position);
  const handle = (end: LineEnd, p: { x: number; y: number }) => {
    const at = fixedAt(end);
    const box = boxes[end];
    const name = end === 'source' ? 'start' : 'end';
    const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ end, position: at ?? nearestOnBorder(box, p), moved: false });
    };
    // Not snapped to the grid, which is for cards: an end goes wherever on the border it is put.
    const under = (e: PointerEvent<HTMLButtonElement>) => nearestOnBorder(box, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }));
    const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
      if (drag?.end !== end) return;
      setDrag({ end, position: under(e), moved: true });
    };
    const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
      // Saved from where it was let go, which the last move may not have drawn yet. A click that does not move it leaves a free end free.
      if (drag?.end === end && drag.moved) save(end, under(e));
      setDrag(null);
    };
    const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (step) save(end, wrap(Math.round(((at ?? nearestOnBorder(box, p)) + step * (e.shiftKey ? 0.25 : STEP)) * 100) / 100));
      else if (e.key === 'Delete' || e.key === 'Backspace') save(end, null);
      else return;
      // The canvas would otherwise move or remove what is selected.
      e.preventDefault();
      e.stopPropagation();
    };
    return (
      <button
        key={end} type="button" className={`line-end-handle nodrag nopan${at === undefined ? '' : ' is-fixed'}`}
        style={{ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` }}
        aria-label={name === 'start' ? tr('Move the start of {{line}}', { line: data.label || tr('this line') }) : tr('Move the end of {{line}}', { line: data.label || tr('this line') })}
        title={at === undefined
          ? tr('Drag round the card to fix where the line meets it, or use the arrow keys')
          : tr('Drag round the card, or use the arrow keys. Double-click or press Delete to let it find its own place again')}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => setDrag(null)}
        onDoubleClick={(e) => { e.stopPropagation(); if (at !== undefined) save(end, null); }}
        onKeyDown={onKeyDown}
      />
    );
  };
  const labelHandle = () => {
    const saveLabel = (position: number | null) => actions?.setLineLabel(id, position);
    const current = labelShare ?? 0.5;
    const under = (e: PointerEvent<HTMLButtonElement>) => nearestShare(samples.current ?? [], flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }));
    const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      samples.current = samplePath(path);
      if (!samples.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setLabelDrag({ share: current, moved: false });
    };
    const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
      if (!labelDrag) return;
      setLabelDrag({ share: under(e), moved: true });
    };
    const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
      // Brought back to the middle, it is no longer moved, so it stays at the middle whatever the line's shape.
      if (labelDrag?.moved) { const share = under(e); saveLabel(share === 0.5 ? null : share); }
      setLabelDrag(null);
      samples.current = null;
    };
    const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (step) { const share = clampShare(current + step * (e.shiftKey ? LABEL_BIG_STEP : LABEL_STEP)); saveLabel(share === 0.5 ? null : share); }
      else if (e.key === 'Delete' || e.key === 'Backspace') saveLabel(null);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    return (
      <button
        key="label" type="button" className={`line-label-handle nodrag nopan${data.labelAt === undefined ? '' : ' is-moved'}`}
        style={{ width: labelWidth, transform: `translate(-50%, -50%) translate(${labelPoint.x}px, ${labelPoint.y}px)` }}
        aria-label={tr('Move the label of {{line}} along it', { line: data.label })}
        title={data.labelAt === undefined
          ? tr('Drag along the line to move its label, or use the arrow keys')
          : tr('Drag along the line, or use the arrow keys. Double-click or press Delete to put the label back in the middle')}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={() => { setLabelDrag(null); samples.current = null; }}
        onDoubleClick={(e) => { e.stopPropagation(); if (data.labelAt !== undefined) saveLabel(null); }}
        onKeyDown={onKeyDown}
      />
    );
  };
  // Typed over in place (3.37): Enter or leaving the box saves, Escape leaves the label as it was.
  const renameBox = () => {
    let done = false;
    const finish = (text: string | null) => { if (!done) { done = true; actions?.renameLine(id, text); } };
    return (
      <input
        key="rename" className="line-label-input nodrag nopan" autoFocus maxLength={RELATIONSHIP_LABEL_MAX} defaultValue={data.label}
        aria-label={tr('Label of {{line}}', { line: data.label })}
        title={data.drawn ? tr('Enter to save, Escape to cancel') : tr('Enter to save, Escape to cancel. Leave it empty to show the relationship type\'s name')}
        style={{ transform: `translate(-50%, -50%) translate(${labelPoint.x}px, ${labelPoint.y}px)` }}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value); }
          else if (e.key === 'Escape') { e.preventDefault(); finish(null); }
        }}
        onBlur={(e) => finish(e.currentTarget.value)}
      />
    );
  };
  const outOfSource = data.shape === 'straight' ? { x: dx, y: dy } : SIDE_NORMAL[s.side];
  const outOfTarget = data.shape === 'straight' ? { x: -dx, y: -dy } : SIDE_NORMAL[t.side];

  return (
    <>
    <BaseEdge
      id={id}
      path={path}
      {...(markerStart ? { markerStart } : {})}
      {...(markerEnd ? { markerEnd } : {})}
      interactionWidth={18}
      style={{ ...style, stroke, strokeWidth: width, strokeDasharray: data.dash }}
      label={data.renaming ? undefined : data.label}
      labelX={labelPoint.x}
      labelY={labelPoint.y}
      labelShowBg
      labelBgPadding={[5, 3]}
      labelBgBorderRadius={4}
      labelStyle={{ fill: 'var(--text)', fontSize: 11 }}
      labelBgStyle={{ fill: 'var(--canvas)', fillOpacity: 0.92 }}
    />
    {data.ends?.source && <EndGlyph end={data.ends.source} p={{ x: args.sourceX, y: args.sourceY }} u={outOfSource} stroke={stroke} width={width} />}
    {data.ends?.target && <EndGlyph end={data.ends.target} p={{ x: args.targetX, y: args.targetY }} u={outOfTarget} stroke={stroke} width={width} />}
    {(movable || data.renaming || switchable) && (
      <EdgeLabelRenderer>
        {data.renaming ? renameBox() : movable && data.label && labelHandle()}
        {movable && handle('source', s)}{movable && handle('target', t)}
        {switchable && (
          <div
            className="context-toolbar edge-toolbar nodrag nopan" role="toolbar" aria-label={tr('Actions for {{line}}', { line: data.label || tr('this line') })}
            style={{ transform: `translate(-50%, -100%) translate(${labelPoint.x}px, ${labelPoint.y - 16}px)` }}
          >
            <button type="button" onClick={() => actions!.drawAsCard(data.connector![0]!)} title={tr('Draw as a card, on this diagram only')}>
              <RectangleHorizontal size={15} aria-hidden /> {tr('Draw as card')}
            </button>
            {actions!.openDetails && <button type="button" onClick={actions!.openDetails} title={tr('Show details')}><PanelRight size={15} aria-hidden /> {tr('Details')}</button>}
          </div>
        )}
      </EdgeLabelRenderer>
    )}
    </>
  );
}

export const RelationshipEdge = memo(RelationshipEdgeView);
