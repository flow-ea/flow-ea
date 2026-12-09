import type { DiagramOpInput, DiagramSettings } from '@flow-ea/shared';
import { Position } from '@xyflow/react';

/** A card on the canvas, by its top left corner and size. */
export interface Box { x: number; y: number; w: number; h: number }

const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left] as const;

/** Keeps a position within one trip round the border, 0 up to but not including 4. */
export const wrap = (p: number) => { const r = p % 4; return r < 0 ? r + 4 : r; };

/**
 * The point on a card's border at a distance around it (3.29): 0 to 1 along the top from the left,
 * 1 to 2 down the right, 2 to 3 along the bottom from the right, and 3 to 4 up the left.
 * The side is where the line leaves the card, which curved and orthogonal lines square to.
 */
export function pointOnBorder(box: Box, position: number): { x: number; y: number; side: Position } {
  const p = wrap(position);
  const side = Math.min(3, Math.floor(p));
  const at = p - side;
  switch (side) {
    case 0: return { x: box.x + at * box.w, y: box.y, side: SIDES[0] };
    case 1: return { x: box.x + box.w, y: box.y + at * box.h, side: SIDES[1] };
    case 2: return { x: box.x + (1 - at) * box.w, y: box.y + box.h, side: SIDES[2] };
    default: return { x: box.x, y: box.y + (1 - at) * box.h, side: SIDES[3] };
  }
}

/**
 * The place on the border nearest a point, such as where the pointer is while an end is dragged.
 * Rounded to a hundredth of a side, and drawn to a side's middle when close to it, since that is
 * where a line most often belongs.
 */
export function nearestOnBorder(box: Box, point: { x: number; y: number }): number {
  const x = Math.min(Math.max(point.x, box.x), box.x + box.w);
  const y = Math.min(Math.max(point.y, box.y), box.y + box.h);
  const fx = box.w ? (x - box.x) / box.w : 0.5;
  const fy = box.h ? (y - box.y) / box.h : 0.5;
  // Which side is nearest, measured from the point itself so that one outside the card picks the side it faces.
  const distances = [
    Math.abs(point.y - box.y) + Math.max(0, box.x - point.x, point.x - box.x - box.w),
    Math.abs(point.x - box.x - box.w) + Math.max(0, box.y - point.y, point.y - box.y - box.h),
    Math.abs(point.y - box.y - box.h) + Math.max(0, box.x - point.x, point.x - box.x - box.w),
    Math.abs(point.x - box.x) + Math.max(0, box.y - point.y, point.y - box.y - box.h),
  ];
  const side = distances.indexOf(Math.min(...distances));
  let at = [fx, fy, 1 - fx, 1 - fy][side]!;
  if (Math.abs(at - 0.5) < 0.04) at = 0.5;
  return wrap(Math.round((side + at) * 100) / 100);
}

/**
 * Frees the moved ends and label of lines being taken off the diagram, so that a line put back later
 * meets its cards wherever is nearest and has its label at the middle again (3.29, 3.36). Sent in the
 * same batch as the removal, so undoing it brings them back too.
 */
export function freeEndsOps(settings: Partial<Pick<DiagramSettings, 'lineEnds' | 'lineLabels'>>, keys: Iterable<string>): DiagramOpInput[] {
  const ops: DiagramOpInput[] = [];
  for (const line of new Set(keys)) {
    const pair = settings.lineEnds?.[line];
    if (pair?.source !== undefined) ops.push({ op: 'set_line_end', line, end: 'source', position: null });
    if (pair?.target !== undefined) ops.push({ op: 'set_line_end', line, end: 'target', position: null });
    if (settings.lineLabels?.[line] !== undefined) ops.push({ op: 'set_line_label', line, position: null });
  }
  return ops;
}
