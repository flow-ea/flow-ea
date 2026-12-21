import { describe, expect, it } from 'vitest';
import { withoutLinesTo } from '@flow-ea/shared';
import { depthOf, drawnBoundaryAt, drawnParentAt, isMember, lanesFor, nestedIn, reconcileBoundaries, regroup, renest, withoutBoundary } from './boundaries';
import { hiddenWithin, nestedLayout } from '@flow-ea/shared';
import { calloutAttributeChoices, cardAttributesShown, DEFAULT_DIAGRAM_SETTINGS } from '@flow-ea/shared';
import { align, distribute, gridBelow, gridLayout, layeredLayout, type Positioned } from './layout';
import { applyLocal, type CanvasLayout } from './ops';
import { endGlyph } from './RelationshipEdge';
import { nameFromSearch, quickCreateBody } from './quickCreate';
import { anchorFor, fitAnchor, isDrag, keepOnScreen, PANEL_MARGIN, readPositions, readShrunk } from './panels';

const item = (id: string, x: number, y: number, width = 100, height = 50): Positioned => ({ id, x, y, width, height });

describe('align (17.10)', () => {
  const items = [item('a', 0, 0, 100), item('b', 50, 100, 200), item('c', 300, 200, 100)];
  const at = (moves: { objectId: string; x: number; y: number }[], id: string) => moves.find((m) => m.objectId === id)!;
  it('aligns edges', () => {
    expect(at(align(items, 'left'), 'c').x).toBe(0);
    expect(at(align(items, 'right'), 'a').x).toBe(300);
    expect(at(align(items, 'top'), 'c').y).toBe(0);
    expect(at(align(items, 'bottom'), 'a').y).toBe(200);
  });
  it('aligns centres', () => {
    expect(at(align(items, 'centre'), 'b').x).toBe(100);
    expect(at(align(items, 'middle'), 'a').y).toBe(100);
  });
});

describe('distribute (17.10)', () => {
  it('evens out gaps and keeps the outer elements still', () => {
    const moves = distribute([item('a', 0, 0), item('b', 110, 0), item('c', 600, 0)], 'horizontal');
    const x = Object.fromEntries(moves.map((m) => [m.objectId, m.x]));
    expect(x).toEqual({ a: 0, b: 300, c: 600 });
  });
  it('handles different sizes vertically', () => {
    const moves = distribute([item('a', 0, 0, 100, 100), item('b', 0, 10, 100, 20), item('c', 0, 300, 100, 100)], 'vertical');
    expect(moves.find((m) => m.objectId === 'b')!.y).toBe(190);
  });
});

describe('3.4: adding many objects at once', () => {
  const size = { width: 200, height: 100 };
  it('starts from the given point on an empty diagram', () => {
    expect(gridBelow([], 5, { x: 10, y: 20 }, size, 4, 40)).toEqual([
      { x: 10, y: 20 }, { x: 250, y: 20 }, { x: 490, y: 20 }, { x: 730, y: 20 }, { x: 10, y: 160 },
    ]);
  });
  it('covers nothing already on the diagram', () => {
    const cards = [{ x: 100, y: 0, width: 200, height: 100 }, { x: 0, y: 300, width: 200, height: 150 }];
    expect(gridBelow(cards, 1, { x: 999, y: 999 }, size, 4, 40)).toEqual([{ x: 0, y: 530 }]);
  });
});

describe('auto layout (3.12)', () => {
  const items = [item('a', 0, 0), item('b', 0, 0), item('c', 0, 0), item('d', 0, 0)];
  const overlaps = (moves: { x: number; y: number }[]) => moves.some((p, i) => moves.some((q, j) =>
    i < j && Math.abs(p.x - q.x) < 100 && Math.abs(p.y - q.y) < 50));
  it('grid separates elements', () => {
    expect(overlaps(gridLayout(items))).toBe(false);
  });
  it('layered separates elements and places sources before targets', () => {
    const moves = layeredLayout(items, [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }]);
    expect(overlaps(moves)).toBe(false);
    const x = Object.fromEntries(moves.map((m) => [m.objectId, m.x]));
    expect(x.a!).toBeLessThan(x.b!);
    expect(x.b!).toBeLessThan(x.c!);
  });
});

describe('applyLocal', () => {
  const start: CanvasLayout = {
    elements: new Map([['a', { x: 1, y: 2, width: 3, height: 4 }], ['b', { x: 5, y: 6, width: 7, height: 8 }]]),
    edges: new Set(['r1', 'r2']),
    connectors: new Set(['k1', 'k2']),
    settings: DEFAULT_DIAGRAM_SETTINGS,
  };
  const lines = new Map([['k1', { id: 'k1', objectId: 'i', sourceId: 'a', targetId: 'b' }], ['k2', { id: 'k2', objectId: 'j', sourceId: 'b', targetId: 'c' }]]);
  const rels = new Map([['r1', { sourceId: 'a', targetId: 'b' }], ['r2', { sourceId: 'b', targetId: 'c' }]]) as never;

  it('does not change the state it was given', () => {
    applyLocal(start, [{ op: 'remove_object', objectId: 'a' }], rels);
    expect(start.elements.size).toBe(2);
    expect(start.edges.size).toBe(2);
  });
  it('removing an object removes only its edges', () => {
    const s = applyLocal(start, [{ op: 'remove_object', objectId: 'a' }], rels);
    expect([...s.elements.keys()]).toEqual(['b']);
    expect([...s.edges]).toEqual(['r2']);
  });
  it('3.24: removing an object removes the connector lines that end at it, and lines can be added and removed', () => {
    const s = applyLocal(start, [{ op: 'remove_object', objectId: 'a' }], rels, lines);
    expect([...s.connectors]).toEqual(['k2']);
    const t = applyLocal(s, [{ op: 'place_connector', relationshipId: 'k1' }, { op: 'remove_connector', relationshipId: 'k2' }], rels, lines);
    expect([...t.connectors]).toEqual(['k1']);
  });
  it('a move keeps any size it does not mention', () => {
    const s = applyLocal(start, [{ op: 'move_elements', moves: [{ objectId: 'a', x: 9, y: 9 }] }], rels);
    expect(s.elements.get('a')).toEqual({ x: 9, y: 9, width: 3, height: 4 });
  });
  it('updates settings', () => {
    expect(applyLocal(start, [{ op: 'update_settings', settings: { gridSize: 40 } }], rels).settings.gridSize).toBe(40);
  });
  it('3.41: a card shows its first two attributes with values until some are chosen, then those in the order picked', () => {
    const attributes = [
      { key: 'notes', type: 'long_text' }, { key: 'owner', type: 'user' }, { key: 'site', type: 'url' }, { key: 'uses', type: 'reference' },
      { key: 'tier', type: 'select' }, { key: 'cost', type: 'number' }, { key: 'live', type: 'boolean' }, { key: 'since', type: 'date' },
    ];
    const values = { notes: 'x', owner: 'u', site: 'https://a', uses: 'r', cost: 3, live: true };
    const keys = (chosen?: string[]) => cardAttributesShown(attributes, values, chosen).map((a) => a.key);
    expect(keys()).toEqual(['cost', 'live']);
    expect(keys(['since', 'tier'])).toEqual(['since', 'tier']);
    expect(keys([])).toEqual([]);
    expect(keys(['notes', 'gone', 'cost'])).toEqual(['cost']);
    const local = applyLocal(start, [{ op: 'set_card_attributes', objectId: 'a', keys: ['tier'] }], rels);
    expect(local.settings.cardAttributes).toEqual({ a: ['tier'] });
    expect(applyLocal(local, [{ op: 'set_card_attributes', objectId: 'a', keys: null }], rels).settings.cardAttributes).toEqual({});
  });

  it('3.43: a callout is added, moved and deleted locally, and shows any attribute but a person or a reference', () => {
    const attributes = [{ key: 'notes', type: 'long_text' }, { key: 'owner', type: 'user' }, { key: 'site', type: 'url' }, { key: 'uses', type: 'reference' }, { key: 'cost', type: 'number' }];
    expect(calloutAttributeChoices(attributes).map((a) => a.key)).toEqual(['notes', 'site', 'cost']);
    const callout = { objectId: 'a', attribute: 'cost', dx: 280, dy: 0 };
    const added = applyLocal(start, [{ op: 'set_callout', id: 'c', callout }], rels);
    expect(added.settings.callouts).toEqual({ c: callout });
    const moved = applyLocal(added, [{ op: 'set_callout', id: 'c', callout: { ...callout, dx: 300 } }], rels);
    expect(moved.settings.callouts.c?.dx).toBe(300);
    expect(applyLocal(moved, [{ op: 'set_callout', id: 'c', callout: null }], rels).settings.callouts).toEqual({});
  });

  it('3.39: removing an object takes it out of a drawn boundary, and leaves the settings alone if it was in none', () => {
    const drawn = { id: 'd', kind: 'boundary' as const, label: '', x: 0, y: 0, width: 100, height: 100, rule: null, members: ['a', 'b'] };
    const s = applyLocal({ ...start, settings: { ...DEFAULT_DIAGRAM_SETTINGS, boundaries: [drawn] } }, [{ op: 'remove_object', objectId: 'a' }], rels);
    expect(s.settings.boundaries[0]!.members).toEqual(['b']);
    expect(applyLocal(s, [{ op: 'remove_object', objectId: 'a' }], rels).settings).toBe(s.settings);
  });
});

describe('3.8: containment display', () => {
  const card = (id: string, parentId: string | null, x = 0, y = 0) => ({ id, parentId, x, y, width: 200, height: 100 });

  it('keeps top-level positions, and draws children relative to their parent inside its bounds', () => {
    const r = nestedLayout([card('p', null, 500, 300), card('a', 'p'), card('b', 'p'), card('c', 'p')]);
    expect(r.get('p')).toMatchObject({ parentId: null, x: 500, y: 300 });
    for (const id of ['a', 'b', 'c']) {
      const n = r.get(id)!;
      expect(n.parentId).toBe('p');
      expect(n.x + n.width).toBeLessThanOrEqual(r.get('p')!.width);
      expect(n.y + n.height).toBeLessThanOrEqual(r.get('p')!.height);
    }
    expect(r.get('a')!.x).not.toBe(r.get('b')!.x);
  });
  it('nests to any depth, parents first, and a parent grows to fit', () => {
    const r = nestedLayout([card('c', 'b'), card('b', 'a'), card('a', null)]);
    expect([...r.keys()]).toEqual(['a', 'b', 'c']);
    expect(r.get('a')!.width).toBeGreaterThan(r.get('b')!.width);
    expect(r.get('b')!.width).toBeGreaterThan(r.get('c')!.width);
  });
  it('keeps a child where it was put, and fills the gaps around it', () => {
    const r = nestedLayout([card('p', null), card('a', 'p'), card('b', 'p')], { a: { x: 14, y: 62 } });
    expect(r.get('a')).toMatchObject({ x: 14, y: 62 });
    const a = r.get('a')!; const b = r.get('b')!;
    expect(b.x >= a.x + a.width || b.y >= a.y + a.height).toBe(true);
  });
  it('honours a size chosen for a parent or child, but a parent never gets smaller than what it holds', () => {
    const big = nestedLayout([card('p', null), card('a', 'p')], { p: { width: 900, height: 700 }, a: { width: 300, height: 150 } });
    expect(big.get('p')).toMatchObject({ width: 900, height: 700 });
    expect(big.get('a')).toMatchObject({ width: 300, height: 150 });
    const small = nestedLayout([card('p', null), card('a', 'p')], { p: { width: 50, height: 50 }, a: { x: 400, y: 300 } });
    expect(small.get('p')!.width).toBeGreaterThanOrEqual(600);
    expect(small.get('p')!.height).toBeGreaterThanOrEqual(400);
    expect(small.get('p')!.minWidth).toBe(small.get('p')!.width);
  });
  it('uses the extra room in a widened parent, and a child dragged up goes back below the title', () => {
    const wide = nestedLayout([card('p', null), card('a', 'p'), card('b', 'p'), card('c', 'p'), card('d', 'p')], { p: { width: 1000 } });
    expect(new Set(['a', 'b', 'c', 'd'].map((k) => wide.get(k)!.y)).size).toBe(1);
    const up = nestedLayout([card('p', null), card('a', 'p')], { a: { x: -50, y: -50 } });
    expect(up.get('a')!.x).toBeGreaterThan(0);
    expect(up.get('a')!.y).toBeGreaterThan(40);
  });
  it('hides everything inside a collapsed card, pointing to the outermost card that is showing', () => {
    const items = [card('a', null), card('b', 'a'), card('c', 'b'), card('d', null)];
    expect(hiddenWithin(items, ['b'])).toEqual(new Map([['c', 'b']]));
    expect(hiddenWithin(items, ['a', 'b'])).toEqual(new Map([['b', 'a'], ['c', 'a']]));
    expect(hiddenWithin(items, ['x'])).toEqual(new Map());
    const r = nestedLayout(items.filter((i) => !hiddenWithin(items, ['b']).has(i.id)));
    expect(r.has('c')).toBe(false);
    expect(r.get('b')).toMatchObject({ width: 200, height: 100 });
  });
  it('treats a child whose parent is not on the diagram as top level', () => {
    const r = nestedLayout([card('kid', 'elsewhere', 40, 50)]);
    expect(r.get('kid')).toMatchObject({ parentId: null, x: 40, y: 50, width: 200 });
  });
});

describe('3.13: lanes and boundaries', () => {
  const object = (id: string, attributes: Record<string, unknown> = {}, statusId: string | null = null) => ({ id, objectTypeId: 't', statusId, name: id, attributes, version: 1, updatedAt: '', parentId: null, domainId: null, defaultDiagramId: null, links: [] });
  const type = { id: 't', statuses: [{ id: 's1', name: 'Live', colour: '#000000', position: 0 }] } as never;
  const lane = (id: string, y: number, rule: object | null) => ({ id, kind: 'lane' as const, label: id, x: 0, y, width: 1000, height: 200, rule: rule as never });
  const at = (x: number, y: number) => ({ x, y, width: 200, height: 100 });

  it('reads membership from the attribute, the status or the relationship', () => {
    expect(isMember({ kind: 'attribute', key: 'k', value: 'High' }, object('a', { k: 'High' }), type, undefined)).toBe(true);
    expect(isMember({ kind: 'attribute', key: 'k', value: 'High' }, object('a', { k: ['Low', 'High'] }), type, undefined)).toBe(true);
    expect(isMember({ kind: 'attribute', key: 'k', value: 'High' }, object('a'), type, undefined)).toBe(false);
    expect(isMember({ kind: 'status', name: 'Live' }, object('a', {}, 's1'), type, undefined)).toBe(true);
    expect(isMember({ kind: 'relationship', relationshipTypeId: 'r', objectId: 'x' }, object('a'), type, ['a'])).toBe(true);
  });

  it('moves an object into its lane without overlapping anything there, then settles', () => {
    const boundaries = [lane('high', 0, { kind: 'attribute', key: 'k', value: 'High' })];
    const objects = new Map([['a', object('a', { k: 'High' })], ['b', object('b', { k: 'High' })]]);
    const elements = new Map([['a', at(2000, 2000)], ['b', at(2300, 2000)]]);
    const moves = reconcileBoundaries(elements, boundaries, objects, () => type, {});
    expect(moves.map((m) => m.objectId)).toEqual(['a', 'b']);
    const next = new Map(elements);
    for (const m of moves) next.set(m.objectId, { ...next.get(m.objectId)!, x: m.x, y: m.y });
    expect(next.get('a')!.x).not.toBe(next.get('b')!.x);
    expect(reconcileBoundaries(next, boundaries, objects, () => type, {})).toEqual([]);
  });

  it('moves an object between lanes when the model changes, and out when it no longer belongs', () => {
    const boundaries = [lane('high', 0, { kind: 'attribute', key: 'k', value: 'High' }), lane('low', 300, { kind: 'attribute', key: 'k', value: 'Low' })];
    const inHigh = new Map([['a', at(30, 50)]]);
    const toLow = reconcileBoundaries(inHigh, boundaries, new Map([['a', object('a', { k: 'Low' })]]), () => type, {});
    expect(toLow[0]!.y).toBeGreaterThanOrEqual(300);
    const out = reconcileBoundaries(inHigh, boundaries, new Map([['a', object('a')]]), () => type, {});
    expect(out[0]!.x).toBeGreaterThan(1000);
  });

  it('leaves everything alone in a boundary with no rule', () => {
    expect(reconcileBoundaries(new Map([['a', at(5000, 5000)]]), [lane('free', 0, null)], new Map([['a', object('a')]]), () => type, {})).toEqual([]);
  });

  it('stacks one lane per value', () => {
    let n = 0;
    const lanes = lanesFor([{ label: 'A', rule: { kind: 'status', name: 'A' } }, { label: 'B', rule: { kind: 'status', name: 'B' } }], { x: 100, y: 100, width: 300 }, () => `l${n++}`);
    expect(lanes.map((l) => l.id)).toEqual(['l0', 'l1']);
    expect(lanes[1]!.y).toBeGreaterThan(lanes[0]!.y + lanes[0]!.height - 1);
  });
});

describe('3.39: drawn boundaries', () => {
  const drawn = (id: string, x: number, y: number, width: number, height: number, members: string[] = []) =>
    ({ id, kind: 'boundary' as const, label: id, x, y, width, height, rule: null, members });
  const card = (id: string, x: number, y: number) => ({ id, x, y, width: 200, height: 100 });

  it('a card belongs to the smallest drawn boundary holding its centre, and never to a ruled one', () => {
    const ruled = { ...drawn('ruled', 0, 0, 300, 300), rule: { kind: 'status' as const, name: 'Live' } };
    const all = [drawn('big', 0, 0, 2000, 2000), drawn('small', 100, 100, 400, 300), ruled];
    expect(drawnBoundaryAt(all, card('a', 150, 150))?.id).toBe('small');
    expect(drawnBoundaryAt(all, card('a', 1000, 1000))?.id).toBe('big');
    expect(drawnBoundaryAt([ruled], card('a', 10, 10))).toBeUndefined();
  });

  it('a card put in a boundary joins it, one moved to another changes over, and one taken out leaves', () => {
    const start = [drawn('one', 0, 0, 500, 500, ['a']), drawn('two', 1000, 0, 500, 500)];
    const moved = regroup(start, [card('a', 1100, 100), card('b', 100, 100)]);
    expect(moved.map((b) => b.members)).toEqual([['b'], ['a']]);
    expect(regroup(moved, [card('a', 3000, 3000)]).map((b) => b.members)).toEqual([['b'], []]);
  });

  it('changes nothing when every card stays where it belongs, so nothing is saved', () => {
    const start = [drawn('one', 0, 0, 500, 500, ['a'])];
    expect(regroup(start, [card('a', 50, 50)])).toBe(start);
    expect(regroup(start, [card('c', 3000, 3000)])).toBe(start);
  });

  it('a boundary put in a larger one is nested in it, and taken out is nested in none', () => {
    const start = [drawn('outer', 0, 0, 2000, 2000), drawn('middle', 100, 100, 800, 800), drawn('inner', 3000, 3000, 300, 200)];
    const moved = start.map((b) => (b.id === 'inner' ? { ...b, x: 200, y: 200 } : b));
    const nested = renest(renest(moved, ['middle']), ['inner']);
    expect(nested.map((b) => b.parentId ?? null)).toEqual([null, 'outer', 'middle']);
    expect(depthOf(nested, 'inner')).toBe(2);
    expect(nestedIn(nested, 'outer')).toEqual(new Set(['middle', 'inner']));
    expect(renest(nested, ['middle', 'inner'])).toBe(nested);
    const out = renest(nested.map((b) => (b.id === 'inner' ? { ...b, x: 5000 } : b)), ['inner']);
    expect(out.find((b) => b.id === 'inner')?.parentId).toBeNull();
  });

  it('a boundary is never nested in a smaller one, nor in one nested in it', () => {
    const all = [{ ...drawn('big', 0, 0, 1000, 1000), parentId: null }, { ...drawn('small', 400, 400, 200, 200), parentId: 'big' }];
    expect(drawnParentAt(all, all[0]!)).toBeUndefined();
    expect(drawnParentAt(all, all[1]!)?.id).toBe('big');
  });

  it('removing a boundary hands its cards and boundaries to the one it was in', () => {
    const all = [drawn('outer', 0, 0, 2000, 2000, ['a']), { ...drawn('middle', 100, 100, 800, 800, ['b']), parentId: 'outer' }, { ...drawn('inner', 200, 200, 300, 200), parentId: 'middle' }];
    const after = withoutBoundary(all, 'middle');
    expect(after.map((b) => [b.id, b.parentId ?? null, b.members])).toEqual([['outer', null, ['a', 'b']], ['inner', 'outer', []]]);
  });

  it('a loop in saved settings does not hang', () => {
    const loop = [{ ...drawn('a', 0, 0, 500, 500), parentId: 'b' }, { ...drawn('b', 0, 0, 500, 500), parentId: 'a' }];
    expect(depthOf(loop, 'a')).toBe(1);
    expect(nestedIn(loop, 'a')).toEqual(new Set(['b']));
  });
});

describe('3.40: lines drawn to boundaries', () => {
  it('a card taken off the diagram takes the lines drawn to it, and nothing else', () => {
    const lines = [{ id: '1', source: 'card', target: 'area' }, { id: '2', source: 'area', target: 'zone' }];
    expect(withoutLinesTo(lines, new Set(['card']))).toEqual([lines[1]]);
    expect(withoutLinesTo(lines, new Set(['elsewhere']))).toBe(lines);
  });
});

describe('moving panels (17.20)', () => {
  const view = { width: 1000, height: 800 };
  const size = { width: 200, height: 100 };

  it('keeps a dragged panel inside the window', () => {
    expect(keepOnScreen({ ...size, left: -50, top: 5000 }, view)).toMatchObject({ left: PANEL_MARGIN, top: 800 - 100 - PANEL_MARGIN });
  });

  it('keeps the handle reachable when a panel is taller than the window', () => {
    expect(keepOnScreen({ width: 200, height: 2000, left: 100, top: 300 }, view).top).toBe(PANEL_MARGIN);
  });

  it('holds a panel by the window edges nearest to it', () => {
    expect(anchorFor({ ...size, left: 20, top: 30 }, view)).toEqual({ h: 'left', x: 20, v: 'top', y: 30 });
    expect(anchorFor({ ...size, left: 780, top: 680 }, view)).toEqual({ h: 'right', x: 20, v: 'bottom', y: 20 });
  });

  it('brings a remembered position back on screen in a smaller window', () => {
    const anchor = { h: 'left', x: 700, v: 'top', y: 600 } as const;
    expect(fitAnchor(anchor, size, { width: 500, height: 400 })).toEqual({ h: 'left', x: 292, v: 'top', y: 292 });
    expect(fitAnchor(anchor, size, view)).toEqual(anchor);
  });

  it('ignores stored positions it cannot use', () => {
    const good = { h: 'right', x: 4, v: 'bottom', y: 5 };
    expect(readPositions(JSON.stringify({ legend: good, palette: { h: 'middle', x: 1, v: 'top', y: 1 }, zoom: { h: 'left', x: 'a', v: 'top', y: 1 }, gone: good }))).toEqual({ legend: good });
    expect(readPositions('not json')).toEqual({});
    expect(readPositions('null')).toEqual({});
    expect(readPositions(null)).toEqual({});
  });
});

describe('shrinking panels (17.21)', () => {
  it('counts a press that barely moves as a click, and anything further as a drag', () => {
    expect(isDrag(0, 0)).toBe(false);
    expect(isDrag(2, -2)).toBe(false);
    expect(isDrag(0, 4)).toBe(true);
    expect(isDrag(-3, 3)).toBe(true);
  });

  it('ignores stored panels it cannot use', () => {
    expect(readShrunk(JSON.stringify(['legend', 'gone', 'palette', 7]))).toEqual(['palette', 'legend']);
    expect(readShrunk(JSON.stringify({ legend: true }))).toEqual([]);
    expect(readShrunk('not json')).toEqual([]);
    expect(readShrunk('null')).toEqual([]);
    expect(readShrunk(null)).toEqual([]);
  });
});

describe('creating from a name typed into a search (3.3)', () => {
  const type = (more = {}) => ({ id: 'app', name: 'Application', parentTypeId: null, attributes: [], statuses: [{ id: 'live' }], ...more }) as never;
  const rel = (id: string) => ({ id, sourceTypeId: 'org', targetTypeId: 'app' });
  const m = (relationshipTypes: unknown[] = []) => ({ objectTypes: [type(), { id: 'org', parentTypeId: null }], relationshipTypes }) as never;
  const subject = { id: 's', objectTypeId: 'org' };

  it('needs only the name when nothing else has to be asked', () => {
    expect(quickCreateBody(m(), type(), 'Pay', null, 'd', {})).toEqual({ objectTypeId: 'app', name: 'Pay', statusId: 'live', attributes: {}, domainId: 'd' });
  });
  it('relates to the subject when one relationship fits, and asks when several do (3.21)', () => {
    expect(quickCreateBody(m([rel('a')]), type(), 'Pay', subject, null, {})).toMatchObject({ relateTo: { objectId: 's', relationshipTypeId: 'a' } });
    expect(quickCreateBody(m([rel('a'), rel('b')]), type(), 'Pay', subject, null, {})).toBeNull();
    expect(quickCreateBody(m([rel('a'), rel('b')]), type(), 'Pay', null, null, {})).not.toBeNull();
  });
  it('asks when a required attribute has no value', () => {
    const attributes = [{ key: 'owner', name: 'Owner', type: 'text', required: true, options: [] }];
    expect(quickCreateBody(m(), type({ attributes }), 'Pay', null, null, {})).toBeNull();
    expect(quickCreateBody(m(), type({ attributes }), 'Pay', null, null, { owner: 'Sam' })).toMatchObject({ attributes: { owner: 'Sam' } });
  });
  it("doesn't take a search for the type as the object's name", () => {
    expect(nameFromSearch(' Pay ', { name: 'Application' })).toBe('Pay');
    expect(nameFromSearch('appl', { name: 'Application' })).toBeUndefined();
    expect(nameFromSearch('  ', { name: 'Application' })).toBeUndefined();
  });
});

describe('crow’s foot ends (3.23)', () => {
  const p = { x: 100, y: 50 };
  const right = { x: 1, y: 0 };
  const xs = (lines: string) => [...lines.matchAll(/[ML] (-?[\d.]+) /g)].map((m) => Number(m[1]));

  it('draws two bars for exactly one, and no ring', () => {
    const g = endGlyph('Exactly one', p, right);
    expect(g.ring).toBeNull();
    expect(new Set(xs(g.lines))).toEqual(new Set([108, 114]));
  });

  it('draws a ring beyond a bar for zero or one', () => {
    const g = endGlyph('Zero or one', p, right);
    expect(g.ring).toMatchObject({ cx: 118, cy: 50 });
    expect(new Set(xs(g.lines))).toEqual(new Set([108]));
  });

  it('draws a crow’s foot against the card for many, with a bar or ring beyond', () => {
    const one = endGlyph('One or many', p, right);
    expect(one.ring).toBeNull();
    expect(Math.min(...xs(one.lines))).toBe(100);
    expect(xs(one.lines)).toContain(117);
    const zero = endGlyph('Zero or many', p, right);
    expect(zero.ring).toMatchObject({ cx: 119 });
    expect(Math.max(...xs(zero.lines))).toBe(112);
  });

  it('turns with the line', () => {
    const g = endGlyph('Exactly one', p, { x: 0, y: -1 });
    expect(g.lines).toContain('M 107 42 L 93 42');
  });
});
