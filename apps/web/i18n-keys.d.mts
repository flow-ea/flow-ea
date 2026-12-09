/** Types for i18n-keys.mjs, which the tests and scripts/translations.mjs share. */
export function collectKeys(): { keys: Map<string, boolean>; problems: string[] };
export function pluralForms(language: string): string[];
export function requiredEntries(keys: Map<string, boolean>, language: string): string[];
export const LOCALES: string;
