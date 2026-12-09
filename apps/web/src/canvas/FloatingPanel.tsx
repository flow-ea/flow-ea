import { GripHorizontal, GripVertical } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { anchorFor, fitAnchor, isDrag, keepOnScreen, PANEL_MARGIN, readPositions, readShrunk, type PanelAnchor, type PanelId, type PanelPositions, type Size } from './panels';
import { tr } from '../i18n';

const KEY = 'flow-ea.canvas.panels';
const SHRUNK_KEY = 'flow-ea.canvas.panels.shrunk';
const NUDGES: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const NUDGE = 16;
const BIG_NUDGE = 64;

const windowSize = (): Size => ({ width: window.innerWidth, height: window.innerHeight });

export interface PanelLayout {
  positions: PanelPositions;
  shrunk: readonly PanelId[];
  /** Whether anything has been moved or shrunk, so that there is something to put back. */
  changed: boolean;
  move: (id: PanelId, anchor: PanelAnchor) => void;
  toggleShrunk: (id: PanelId) => void;
  reset: () => void;
}

/** Stored in the browser and not per diagram, so a panel stays as it was left on every diagram (17.20, 17.21). */
export function usePanelLayout(): PanelLayout {
  const [positions, setPositions] = useState<PanelPositions>(() => readPositions(localStorage.getItem(KEY)));
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(positions)); }, [positions]);
  const move = useCallback((id: PanelId, anchor: PanelAnchor) => setPositions((p) => ({ ...p, [id]: anchor })), []);
  const [shrunk, setShrunk] = useState<PanelId[]>(() => readShrunk(localStorage.getItem(SHRUNK_KEY)));
  useEffect(() => { localStorage.setItem(SHRUNK_KEY, JSON.stringify(shrunk)); }, [shrunk]);
  const toggleShrunk = useCallback((id: PanelId) => setShrunk((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])), []);
  const reset = useCallback(() => { setPositions({}); setShrunk([]); }, []);
  return { positions, shrunk, changed: Object.keys(positions).length > 0 || shrunk.length > 0, move, toggleShrunk, reset };
}

type Measured = { size: Size; view: Size };

/** Reports the panel's size and the window's, which is all it takes to keep a moved panel on screen. */
function useMeasured(ref: React.RefObject<HTMLElement | null>, active: boolean) {
  const [measured, setMeasured] = useState<Measured | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const measure = () => {
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      const view = windowSize();
      setMeasured((m) => (m && m.size.width === size.width && m.size.height === size.height && m.view.width === view.width && m.view.height === view.height ? m : { size, view }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [ref, active]);
  return measured;
}

/**
 * An overlay the user can move and shrink (17.2, 17.20, 17.21). A bar keeps its handle in line, and a panel has a strip
 * above its scrolling content. Shrinking hides the content rather than unmounting it, so a half-typed search or edit survives.
 */
export function FloatingPanel({ id, name, layout, as = 'aside', bar = false, className, children, ...rest }: {
  id: PanelId;
  /** Completes "Move or shrink ...", which is how a screen reader announces the handle, and labels the panel when shrunk. */
  name: string;
  layout: PanelLayout;
  as?: 'aside' | 'header' | 'div';
  bar?: boolean;
  className: string;
  children: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, 'className' | 'children' | 'style'>) {
  const ref = useRef<HTMLDivElement>(null);
  const grab = useRef<{ x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const [dragging, setDragging] = useState<{ left: number; top: number } | null>(null);
  const saved = layout.positions[id];
  const shrunk = layout.shrunk.includes(id);
  const measured = useMeasured(ref, !!saved);

  const box = () => {
    const r = ref.current!.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const b = box();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = false;
    grab.current = { x: e.clientX, y: e.clientY, dx: e.clientX - b.left, dy: e.clientY - b.top, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = grab.current;
    if (!g || (!g.moved && !isDrag(e.clientX - g.x, e.clientY - g.y))) return;
    g.moved = true;
    const { width, height } = box();
    const { left, top } = keepOnScreen({ left: e.clientX - g.dx, top: e.clientY - g.dy, width, height }, windowSize());
    setDragging({ left, top });
  };
  const onPointerUp = () => {
    const moved = grab.current?.moved;
    grab.current = null;
    // A click on the handle is not a move, so it must not pin a panel that was never moved.
    if (moved) layout.move(id, anchorFor(box(), windowSize()));
    dragged.current = !!moved;
    setDragging(null);
  };
  // The browser also sends a click when a drag ends. A click from the keyboard has a detail of 0, and is never the end of a drag.
  const onClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (e.detail > 0 && dragged.current) return;
    layout.toggleShrunk(id);
  };
  const onPointerCancel = () => { grab.current = null; setDragging(null); };
  // Stopped here so that the arrows do not also nudge the selected cards (N9).
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const nudge = NUDGES[e.key];
    if (!nudge) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? BIG_NUDGE : NUDGE;
    const b = box();
    const view = windowSize();
    layout.move(id, anchorFor(keepOnScreen({ ...b, left: b.left + nudge[0] * step, top: b.top + nudge[1] * step }, view), view));
  };

  const placed = saved && measured ? fitAnchor(saved, measured.size, measured.view) : saved;
  let style: React.CSSProperties | undefined;
  if (dragging) {
    style = { left: dragging.left, top: dragging.top, right: 'auto', bottom: 'auto', margin: 0, transform: 'none', '--panel-room': `calc(100vh - ${dragging.top + PANEL_MARGIN}px)` } as React.CSSProperties;
  } else if (placed) {
    style = {
      left: placed.h === 'left' ? placed.x : 'auto', right: placed.h === 'right' ? placed.x : 'auto',
      top: placed.v === 'top' ? placed.y : 'auto', bottom: placed.v === 'bottom' ? placed.y : 'auto',
      margin: 0, transform: 'none', '--panel-room': `calc(100vh - ${placed.y + PANEL_MARGIN}px)`,
    } as React.CSSProperties;
  }

  const Tag = as as 'div';
  const Grip = bar ? GripVertical : GripHorizontal;
  const handle = (
    <button
      type="button" className="panel-grip" aria-label={tr('Move or shrink {{name}}', { name })} aria-expanded={!shrunk}
      title={shrunk ? tr('Click to open. Drag or use the arrow keys to move') : tr('Click to shrink. Drag or use the arrow keys to move')}
      onClick={onClick} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onKeyDown={onKeyDown}
    >
      <Grip size={14} aria-hidden />
      {shrunk && <span className="panel-name">{name[0]!.toUpperCase() + name.slice(1)}</span>}
    </button>
  );
  return (
    <Tag {...rest} ref={ref} className={`overlay ${bar ? '' : 'floating-panel '}${className}`} data-dragging={dragging ? 'true' : undefined} data-shrunk={shrunk ? 'true' : undefined} style={style}>
      {handle}
      {bar ? children : <div className="floating-body">{children}</div>}
    </Tag>
  );
}
