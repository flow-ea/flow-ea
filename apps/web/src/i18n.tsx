import i18next, { type TOptions } from 'i18next';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { initReactI18next } from 'react-i18next';
import './config';

/*
 * The interface's text (19.1). Keys are the English text itself, so code reads as it shows, and English needs a
 * file only for plurals and the odd context. Translations are JSON files in `public/locales`, fetched at start
 * rather than built in, so a deployment can correct one or add a language by mounting a file (19.6).
 */

const STORED = 'flow-ea.language';

void i18next.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {},
  initAsync: false,
  keySeparator: false,
  nsSeparator: false,
  returnEmptyString: false,
  // React escapes what it renders, so escaping here would show entities.
  interpolation: { escapeValue: false },
  saveMissing: true,
  // English text that is not in the files yet still shows, so only a warning marks it, for the browser tests to catch.
  missingKeyHandler: (_lngs, _ns, key) => { if (i18next.hasResourceBundle('en', 'translation')) console.warn(`Missing translation: ${key}`); },
});

/** Translates a key, which is its English text. Called while rendering, so it follows the chosen language. */
export function tr(key: string, options?: TOptions): string {
  return (i18next.t as unknown as (k: string, o?: TOptions) => string)(key, options);
}

/** The languages this deployment offers, English always among them (19.6). */
export function offeredLanguages(): string[] {
  return [...new Set(['en', ...(window.FLOW_EA_CONFIG?.languages ?? ['en', 'fr', 'pl'])])];
}

/** The first of the browser's languages that is offered, matching a regional one to its language, or English (19.3). */
export function browserLanguage(offered = offeredLanguages(), preferred: readonly string[] = navigator.languages ?? [navigator.language]): string {
  const base = (tag: string) => tag.toLowerCase().split('-')[0];
  for (const want of preferred) {
    const exact = offered.find((o) => o.toLowerCase() === want.toLowerCase());
    if (exact) return exact;
    const near = offered.find((o) => base(o) === base(want));
    if (near) return near;
  }
  return 'en';
}

/** A person's choice if it is still offered, and otherwise what 19.3 gives them. The choice itself is kept (19.6). */
export function languageFor(chosen: string | null | undefined, offered = offeredLanguages()): string {
  return chosen && offered.includes(chosen) ? chosen : browserLanguage(offered);
}

/** The language a page starts in before the server says what this person chose, as last seen in this browser. */
export const startingLanguage = (): string => languageFor(localStorage.getItem(STORED));

/** Each language's name in that language, so that someone can find their own. */
export function languageName(tag: string): string {
  const name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
}

async function fetchTranslations(tag: string): Promise<Record<string, string>> {
  try {
    const res = await fetch(`/locales/${encodeURIComponent(tag)}.json`, { cache: 'no-cache' });
    return res.ok ? await res.json() as Record<string, string> : {};
  } catch {
    return {}; // Everything then shows in English, which is better than no interface at all.
  }
}

/** Shows the interface in a language, fetching its file the first time. `remember` keeps it as this browser's start. */
export async function showLanguage(tag: string, { remember = true } = {}): Promise<void> {
  const needed = [...new Set(['en', tag])].filter((l) => !i18next.hasResourceBundle(l, 'translation'));
  const files = await Promise.all(needed.map(fetchTranslations));
  needed.forEach((l, i) => i18next.addResourceBundle(l, 'translation', files[i], true, true));
  if (remember) localStorage.setItem(STORED, tag);
  document.documentElement.lang = tag;
  if (i18next.language !== tag) await i18next.changeLanguage(tag);
}

export const currentLanguage = (): string => i18next.language;

/**
 * Draws its children again from scratch when the language changes, so that text read by `tr` while rendering
 * follows it at once (19.1). Server data is cached outside, so nothing is fetched again.
 */
export function LanguageBoundary({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(i18next.language);
  useEffect(() => {
    const changed = (l: string) => setLanguage(l);
    i18next.on('languageChanged', changed);
    return () => i18next.off('languageChanged', changed);
  }, []);
  return <Fragment key={language}>{children}</Fragment>;
}

export const formatNumber = (n: number): string => new Intl.NumberFormat(i18next.language).format(n);
export const formatDate = (iso: string | number | Date): string => new Intl.DateTimeFormat(i18next.language, { dateStyle: 'medium' }).format(new Date(iso));
export const formatDateTime = (iso: string | number | Date): string => new Intl.DateTimeFormat(i18next.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** A pager's position, such as "51 to 100 of 230", or None when there is nothing to page through. */
export const pageStatus = (offset: number, pageSize: number, total: number): string => (total === 0
  ? tr('None')
  : tr('{{from, number}} to {{to, number}} of {{total, number}}', { from: offset + 1, to: Math.min(offset + pageSize, total), total }));
/** Joins names as the language does, such as "a, b and c". */
/** Spending on reviews, in US dollars whatever the language (14.13). */
export const formatDollars = (n: number): string => new Intl.NumberFormat(i18next.language, { style: 'currency', currency: 'USD', maximumFractionDigits: n < 1 ? 4 : 2 }).format(n);
export const formatList = (items: string[]): string => new Intl.ListFormat(i18next.language, { type: 'conjunction' }).format(items);
