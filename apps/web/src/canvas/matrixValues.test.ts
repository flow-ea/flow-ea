import { describe, expect, it } from 'vitest';
import { paintValues, SCALE_COLOUR, tint, VALUE_COLOURS, type CellAttribute } from './matrixValues';

const attribute = (type: CellAttribute['type'], options: string[] = []): CellAttribute => ({ id: 'a', key: 'k', name: 'K', type, options, unit: null });
const words = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));

describe('a matrix cell attribute (3.44)', () => {
  it('colours a single select by the order of its options, whatever is on show', () => {
    const { paint, legend } = paintValues(attribute('single_select', ['Low', 'Medium', 'High']), ['High'], words);
    expect(paint('Low')).toEqual({ text: 'Low', background: tint(VALUE_COLOURS[0], 0.5) });
    expect(paint('High')).toEqual({ text: 'High', background: tint(VALUE_COLOURS[2], 0.5) });
    // An option removed from the metamodel since keeps its text, uncoloured.
    expect(paint('Gone')).toEqual({ text: 'Gone' });
    expect(legend).toEqual({ kind: 'options', entries: ['Low', 'Medium', 'High'].map((label, i) => ({ label, background: tint(VALUE_COLOURS[i]!, 0.5) })) });
  });

  it('colours yes and no apart', () => {
    const { paint, legend } = paintValues(attribute('boolean'), [true], words);
    expect(paint(true).text).toBe('Yes');
    expect(paint(true).background).not.toBe(paint(false).background);
    expect(legend).toMatchObject({ kind: 'options', entries: [{ label: 'Yes' }, { label: 'No' }] });
  });

  it('scales numbers between the lowest and highest on show', () => {
    const { paint, legend } = paintValues(attribute('number'), [10, 30, 20, 'not a number'], words);
    expect(legend).toEqual({ kind: 'scale', low: 10, high: 30, from: tint(SCALE_COLOUR, 0.12), to: tint(SCALE_COLOUR, 0.75) });
    expect(paint(10).background).toBe(tint(SCALE_COLOUR, 0.12));
    expect(paint(20).background).toBe(tint(SCALE_COLOUR, 0.44));
    expect(paint(30).background).toBe(tint(SCALE_COLOUR, 0.75));
    expect(paintValues(attribute('number'), [5], words).paint(5).background).toBe(tint(SCALE_COLOUR, 0.75));
    expect(paintValues(attribute('number'), [], words).legend).toBeNull();
  });

  it('shows other types as text, with no legend', () => {
    const { paint, legend } = paintValues(attribute('text'), ['Hello'], words);
    expect(paint('Hello')).toEqual({ text: 'Hello' });
    expect(legend).toBeNull();
  });

  it('writes a colour at part strength', () => {
    expect(tint('#4e79a7', 0.5)).toBe('rgba(78, 121, 167, 0.5)');
  });
});
