/** Where the floating panels sit, and which are shrunk (17.20, 17.21). This is the arithmetic, kept apart from React so it can be tested. */

export const PANEL_IDS = ['toolbar', 'align', 'palette', 'details', 'legend', 'zoom', 'minimap'] as const;
export type PanelId = (typeof PANEL_IDS)[number];

/**
 * A moved panel is held by the window edges nearest to it, so one on the right stays on the right when
 * the window widens, and one near the bottom grows upwards as its content does.
 */
export interface PanelAnchor { h: 'left' | 'right'; x: number; v: 'top' | 'bottom'; y: number }
export type PanelPositions = Partial<Record<PanelId, PanelAnchor>>;

export interface Size { width: number; height: number }
export interface Box extends Size { left: number; top: number }

export const PANEL_MARGIN = 8;
/** How far a press on a handle must travel to be a drag, so that a click with an unsteady hand still shrinks (17.21). */
export const DRAG_THRESHOLD = 4;

export const isDrag = (dx: number, dy: number) => Math.hypot(dx, dy) >= DRAG_THRESHOLD;

const within = (value: number, max: number) => Math.max(PANEL_MARGIN, Math.min(value, Math.max(PANEL_MARGIN, max)));

/** Stops a drag taking a panel, and so its handle, out of the window. */
export function keepOnScreen(box: Box, view: Size): Box {
  return {
    ...box,
    left: within(box.left, view.width - box.width - PANEL_MARGIN),
    top: within(box.top, view.height - box.height - PANEL_MARGIN),
  };
}

export function anchorFor(box: Box, view: Size): PanelAnchor {
  const right = box.left + box.width / 2 > view.width / 2;
  const bottom = box.top + box.height / 2 > view.height / 2;
  return {
    h: right ? 'right' : 'left',
    x: Math.round(right ? view.width - box.left - box.width : box.left),
    v: bottom ? 'bottom' : 'top',
    y: Math.round(bottom ? view.height - box.top - box.height : box.top),
  };
}

/** Brings a remembered position back on screen in a smaller window, without forgetting it. */
export function fitAnchor(anchor: PanelAnchor, size: Size, view: Size): PanelAnchor {
  return {
    ...anchor,
    x: within(anchor.x, view.width - size.width - PANEL_MARGIN),
    y: within(anchor.y, view.height - size.height - PANEL_MARGIN),
  };
}

const isAnchor = (a: unknown): a is PanelAnchor => {
  const p = a as PanelAnchor | null;
  return !!p && (p.h === 'left' || p.h === 'right') && (p.v === 'top' || p.v === 'bottom') && Number.isFinite(p.x) && Number.isFinite(p.y);
};

/** Reads what the browser stored, ignoring anything it cannot use rather than failing the canvas. */
export function readPositions(stored: string | null): PanelPositions {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored ?? '{}');
  } catch {
    return {};
  }
  const saved = (parsed ?? {}) as Record<string, unknown>;
  return Object.fromEntries(PANEL_IDS.flatMap((id) => (isAnchor(saved[id]) ? [[id, saved[id]]] : [])));
}

export function readShrunk(stored: string | null): PanelId[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored ?? '[]');
  } catch {
    return [];
  }
  return Array.isArray(parsed) ? PANEL_IDS.filter((id) => (parsed as unknown[]).includes(id)) : [];
}
