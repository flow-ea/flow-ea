import { useCallback, useEffect, useState } from 'react';

export interface ClickModifiers { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }

export interface Selection { ids: ReadonlySet<string>; anchor: string | null }
export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null };

/** What a click does to a list's selection (16.4): replaces it, toggles one, or extends a range from the last click. */
export function clickSelect(s: Selection, order: readonly string[], id: string, m: ClickModifiers): Selection {
  if (m.shiftKey && s.anchor !== null) {
    const from = order.indexOf(s.anchor);
    const to = order.indexOf(id);
    if (from !== -1 && to !== -1) {
      const [a, b] = from < to ? [from, to] : [to, from];
      return { ids: new Set([...s.ids, ...order.slice(a, b + 1)]), anchor: s.anchor };
    }
  }
  if (m.metaKey || m.ctrlKey) {
    const ids = new Set(s.ids);
    if (ids.has(id)) ids.delete(id); else ids.add(id);
    return { ids, anchor: id };
  }
  return { ids: new Set([id]), anchor: id };
}

const typingIn = (t: EventTarget | null) => {
  const e = t as HTMLElement | null;
  return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable || !!e.closest('dialog'));
};

/** Selection for a list, with Cmd/Ctrl+A and Escape. It clears when the rows on screen change. */
export function useListSelection(order: readonly string[]) {
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const signature = order.join('|');
  useEffect(() => { setSelection(EMPTY_SELECTION); }, [signature]);
  const click = useCallback((id: string, m: ClickModifiers) => setSelection((s) => clickSelect(s, order, id, m)), [signature]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = useCallback((id: string) => setSelection((s) => clickSelect(s, order, id, { shiftKey: false, metaKey: true, ctrlKey: false })), [signature]); // eslint-disable-line react-hooks/exhaustive-deps
  const clear = useCallback(() => setSelection(EMPTY_SELECTION), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingIn(e.target)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelection({ ids: new Set(order), anchor: order[0] ?? null }); }
      else if (e.key === 'Escape') setSelection(EMPTY_SELECTION);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps
  return { selected: selection.ids, click, toggle, clear, selectAll: () => setSelection({ ids: new Set(order), anchor: order[0] ?? null }) };
}
