import { useReactFlow } from '@xyflow/react';
import { useEffect, useState } from 'react';
import { tr } from '../i18n';

export interface DrawnRect { x: number; y: number; width: number; height: number }

const MIN_DRAG = 8;
const DEFAULT_SIZE = { width: 400, height: 260 };

/**
 * Takes the pointer over the canvas while a boundary is drawn (3.39): dragging out a rectangle gives
 * its place and size, in canvas coordinates. A click without a drag gives one of a usual size there,
 * and Escape gives null.
 */
export function DrawBoundary({ onDone }: { onDone: (rect: DrawnRect | null) => void }) {
  const flow = useReactFlow();
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null);
  const [to, setTo] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onDone(null); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onDone]);
  const finish = (end: { x: number; y: number }) => {
    if (!from) return;
    const a = flow.screenToFlowPosition(from);
    if (Math.abs(end.x - from.x) < MIN_DRAG && Math.abs(end.y - from.y) < MIN_DRAG) {
      onDone({ x: a.x - DEFAULT_SIZE.width / 2, y: a.y - DEFAULT_SIZE.height / 2, ...DEFAULT_SIZE });
      return;
    }
    const b = flow.screenToFlowPosition(end);
    onDone({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) });
  };
  const box = from && to ? { left: Math.min(from.x, to.x), top: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) } : null;
  return (
    <div
      className="draw-overlay" data-testid="draw-overlay" role="application" aria-label={tr('Drag to draw a boundary. Escape stops')}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setFrom({ x: e.clientX, y: e.clientY }); setTo({ x: e.clientX, y: e.clientY }); }}
      onPointerMove={(e) => { if (from) setTo({ x: e.clientX, y: e.clientY }); }}
      onPointerUp={(e) => finish({ x: e.clientX, y: e.clientY })}
    >
      <div className="draw-hint">{tr('Drag to draw a boundary. Escape stops')}</div>
      {box && <div className="draw-overlay-rect" style={box} />}
    </div>
  );
}
