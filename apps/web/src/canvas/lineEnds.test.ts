import { Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { freeEndsOps, nearestOnBorder, pointOnBorder, wrap } from './lineEnds';

const box = { x: 100, y: 50, w: 200, h: 100 };

describe('3.29: where a line meets a card', () => {
  it('goes clockwise round the border from the top left corner', () => {
    expect(pointOnBorder(box, 0)).toEqual({ x: 100, y: 50, side: Position.Top });
    expect(pointOnBorder(box, 0.5)).toEqual({ x: 200, y: 50, side: Position.Top });
    expect(pointOnBorder(box, 1.5)).toEqual({ x: 300, y: 100, side: Position.Right });
    expect(pointOnBorder(box, 2.25)).toEqual({ x: 250, y: 150, side: Position.Bottom });
    expect(pointOnBorder(box, 3.5)).toEqual({ x: 100, y: 100, side: Position.Left });
    expect(pointOnBorder(box, 4.5)).toEqual(pointOnBorder(box, 0.5));
  });

  it('stays at the same place on the card when the card moves or grows', () => {
    const moved = pointOnBorder({ x: 0, y: 0, w: 400, h: 100 }, 2.25);
    expect(moved).toEqual({ x: 300, y: 100, side: Position.Bottom });
  });

  it('finds the nearest place on the border to a point, inside or outside the card', () => {
    expect(nearestOnBorder(box, { x: 150, y: 40 })).toBe(0.25);
    expect(nearestOnBorder(box, { x: 290, y: 130 })).toBe(1.8);
    expect(nearestOnBorder(box, { x: 400, y: 90 })).toBe(1.4);
    expect(nearestOnBorder(box, { x: 150, y: 400 })).toBe(2.75);
    expect(nearestOnBorder(box, { x: 104, y: 120 })).toBe(3.3);
    // Near a side's middle, it settles on the middle.
    expect(nearestOnBorder(box, { x: 205, y: 52 })).toBe(0.5);
    for (const p of [0.1, 1.7, 2.4, 3.9]) {
      const point = pointOnBorder(box, p);
      expect(nearestOnBorder(box, point)).toBeCloseTo(p, 5);
    }
  });

  it('wraps a position into one trip round the border', () => {
    expect(wrap(-0.25)).toBe(3.75);
    expect(wrap(4.1)).toBeCloseTo(0.1);
  });
});

describe('3.29: a line taken off the diagram', () => {
  it('frees each end that was moved, once, and nothing for a line with none', () => {
    const ends = { r1: { source: 1.5, target: 0.25 }, r2: { target: 3 } };
    expect(freeEndsOps({ lineEnds: ends }, ['r1', 'r2', 'r1', 'r3'])).toEqual([
      { op: 'set_line_end', line: 'r1', end: 'source', position: null },
      { op: 'set_line_end', line: 'r1', end: 'target', position: null },
      { op: 'set_line_end', line: 'r2', end: 'target', position: null },
    ]);
    expect(freeEndsOps({ lineEnds: ends }, ['r3'])).toEqual([]);
  });
});
