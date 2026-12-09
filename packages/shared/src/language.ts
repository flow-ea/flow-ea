import { z } from 'zod';

/**
 * A language tag such as `fr` or `pt-BR` (19.1). The API stores whichever a person chooses, and does not check
 * it against the languages a deployment offers, because the web app's configuration decides those (19.6), and a
 * choice is kept in case a language that stops being offered returns.
 */
export const languageTag = z.string().trim().max(35).regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'Use a language tag such as fr or pt-BR');

/** What a person can change about themselves, wherever they sign in (19.2). */
export const myPreferences = z.object({ language: languageTag.nullable() }).strict();
export type MyPreferences = z.infer<typeof myPreferences>;
