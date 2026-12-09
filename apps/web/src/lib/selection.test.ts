import { describe, expect, it } from 'vitest';
import { clickSelect, EMPTY_SELECTION } from './selection';

const plain = { shiftKey: false, metaKey: false, ctrlKey: false };
const order = ['a', 'b', 'c', 'd', 'e'];

describe('16.4: selecting in lists', () => {
  it('a plain click replaces the selection', () => {
    const s = clickSelect({ ids: new Set(['a', 'b']), anchor: 'a' }, order, 'c', plain);
    expect([...s.ids]).toEqual(['c']);
  });
  it('Cmd or Ctrl+click toggles one item', () => {
    let s = clickSelect(EMPTY_SELECTION, order, 'a', { ...plain, metaKey: true });
    s = clickSelect(s, order, 'c', { ...plain, ctrlKey: true });
    expect([...s.ids]).toEqual(['a', 'c']);
    s = clickSelect(s, order, 'a', { ...plain, metaKey: true });
    expect([...s.ids]).toEqual(['c']);
  });
  it('Shift+click adds the range from the last click, in either direction', () => {
    const down = clickSelect(clickSelect(EMPTY_SELECTION, order, 'b', plain), order, 'd', { ...plain, shiftKey: true });
    expect([...down.ids].sort()).toEqual(['b', 'c', 'd']);
    const up = clickSelect(clickSelect(EMPTY_SELECTION, order, 'd', plain), order, 'b', { ...plain, shiftKey: true });
    expect([...up.ids].sort()).toEqual(['b', 'c', 'd']);
  });
  it('Shift+click with nothing clicked yet just selects that item', () => {
    expect([...clickSelect(EMPTY_SELECTION, order, 'c', { ...plain, shiftKey: true }).ids]).toEqual(['c']);
  });
});
