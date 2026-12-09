import { describe, expect, it } from 'vitest';
import { freeEndsOps } from './lineEnds';
import { clampShare, nearestShare } from './lineLabels';

// An L-shaped line, 100 along and 100 down, as an orthogonal line would be.
const line = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 100, y: 100 }];

describe('3.36: where a label sits along its line', () => {
  it('is the share of the way along the line nearest the pointer', () => {
    expect(nearestShare(line, { x: 25, y: -10 })).toBe(0.13);
    expect(nearestShare(line, { x: 130, y: 75 })).toBe(0.88);
  });

  it('settles on the middle when close to it', () => {
    expect(nearestShare(line, { x: 97, y: 2 })).toBe(0.5);
  });

  it('keeps away from either end', () => {
    expect(nearestShare(line, { x: -50, y: 0 })).toBe(0.05);
    expect(nearestShare(line, { x: 100, y: 200 })).toBe(0.95);
    expect(clampShare(1.2)).toBe(0.95);
    expect(clampShare(0.333)).toBe(0.33);
  });

  it('is the middle for a line with no length', () => {
    expect(nearestShare([{ x: 5, y: 5 }, { x: 5, y: 5 }], { x: 0, y: 0 })).toBe(0.5);
  });

  it('is put back at the middle when its line is taken off the diagram', () => {
    expect(freeEndsOps({ lineEnds: { r1: { source: 1 } }, lineLabels: { r1: 0.2, r2: 0.8 } }, ['r1', 'r2', 'r3'])).toEqual([
      { op: 'set_line_end', line: 'r1', end: 'source', position: null },
      { op: 'set_line_label', line: 'r1', position: null },
      { op: 'set_line_label', line: 'r2', position: null },
    ]);
  });
});
