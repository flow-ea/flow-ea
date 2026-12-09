import { useState, type ReactNode } from 'react';
import { createSearchParams, useSearchParams, type URLSearchParamsInit } from 'react-router-dom';

/**
 * The catalogue and relationship list can also pick items for something else, such as an
 * initiative's scope (9.14). They keep their filters, but hold the choice of types themselves rather
 * than in the address, leave out what only the page itself offers, and offer these actions instead.
 */
export interface Picker {
  /** Ids already chosen, which the list marks. */
  marked: ReadonlySet<string>;
  /** What to offer for the selected rows. */
  actions: (ids: string[], clear: () => void) => ReactNode;
}

/** The address's search parameters, or the picker's own, which leave the address alone. */
export function useListParams(picker: Picker | undefined): [URLSearchParams, (init: URLSearchParamsInit) => void] {
  const [url, setUrl] = useSearchParams();
  const [own, setOwn] = useState(() => new URLSearchParams());
  return picker ? [own, (init) => setOwn(createSearchParams(init))] : [url, setUrl];
}
