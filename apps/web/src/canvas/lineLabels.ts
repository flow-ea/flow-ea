export interface Point { x: number; y: number }

/** How far one arrow key press moves a label along its line, as a share of the line, and with Shift. */
export const LABEL_STEP = 0.05;
export const LABEL_BIG_STEP = 0.2;
/** A label is kept this far from either end, so that it does not cover the arrow or the card. */
const MARGIN = 0.05;

const SVG = 'http://www.w3.org/2000/svg';

/** An SVG path of the line, measured by the browser, or null where it cannot be (as in unit tests). */
function measured(d: string): { path: SVGPathElement; length: number } | null {
  if (typeof document === 'undefined') return null;
  const path = document.createElementNS(SVG, 'path');
  if (typeof path.getTotalLength !== 'function') return null;
  path.setAttribute('d', d);
  try {
    return { path, length: path.getTotalLength() };
  } catch {
    return null;
  }
}

/** The point a share of the way along an SVG path (3.36), or null where it cannot be measured. */
export function pointAlongPath(d: string, share: number): Point | null {
  const m = measured(d);
  if (!m) return null;
  const p = m.path.getPointAtLength(share * m.length);
  return { x: p.x, y: p.y };
}

/** Points evenly spaced along an SVG path, from its start to its end. */
export function samplePath(d: string, count = 100): Point[] | null {
  const m = measured(d);
  if (!m) return null;
  return Array.from({ length: count + 1 }, (_, i) => { const p = m.path.getPointAtLength((i / count) * m.length); return { x: p.x, y: p.y }; });
}

/** Keeps a label's place within the line, away from its ends, rounded to a hundredth. */
export const clampShare = (share: number) => Math.min(1 - MARGIN, Math.max(MARGIN, Math.round(share * 100) / 100));

/**
 * The share of the way along a line, given as points along it, nearest a point such as where the
 * pointer is while a label is dragged (3.36). Drawn to the middle when close to it.
 */
export function nearestShare(points: readonly Point[], to: Point): number {
  if (points.length < 2) return 0.5;
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  const total = lengths[lengths.length - 1]!;
  if (total === 0) return 0.5;
  let best = { distance: Infinity, along: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const span = dx * dx + dy * dy;
    const t = span ? Math.min(1, Math.max(0, ((to.x - a.x) * dx + (to.y - a.y) * dy) / span)) : 0;
    const distance = Math.hypot(a.x + dx * t - to.x, a.y + dy * t - to.y);
    if (distance < best.distance) best = { distance, along: lengths[i - 1]! + t * Math.sqrt(span) };
  }
  const share = clampShare(best.along / total);
  return Math.abs(share - 0.5) < 0.04 ? 0.5 : share;
}

/** The size of a label as drawn on a line, 11px text with the padding round it, so it can be picked up. */
export function labelSize(text: string): { w: number; h: number } {
  let width = text.length * 6;
  if (typeof document !== 'undefined') {
    const context = labelCanvas()?.getContext('2d');
    if (context) {
      context.font = `11px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
      width = context.measureText(text).width;
    }
  }
  return { w: Math.ceil(width) + 12, h: 19 };
}

let canvas: HTMLCanvasElement | null = null;
function labelCanvas() {
  try {
    canvas ??= document.createElement('canvas');
    return canvas;
  } catch {
    return null;
  }
}
