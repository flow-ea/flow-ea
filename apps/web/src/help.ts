import { currentLanguage } from './i18n';

/**
 * The documentation site's pages that the app links to (16.6), as `<page>` or `<page>#<heading>`, under
 * apps/docs/src/content/docs. help.test.ts checks that each exists, so moving a page there fails a test here.
 */
export const HELP_TOPICS = [
  '',
  'user-guide/finding-your-way',
  'user-guide/diagrams',
  'user-guide/objects',
  'user-guide/objects#the-object-page',
  'user-guide/objects#the-catalogue',
  'user-guide/relationships#the-relationships-page',
  'user-guide/exploring',
  'user-guide/governance',
  'user-guide/governance#act-on-findings',
  'user-guide/live-and-initiatives',
  'user-guide/live-and-initiatives#work-on-an-initiative',
  'user-guide/import-export',
  'user-guide/metamodel',
  'user-guide/settings',
] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

/** Languages the documentation is written in besides English, each under its own path. */
const DOCS_LANGUAGES = ['fr', 'pl'];

/** The page that explains what is on screen at `path`, most specific first, or the documentation's home. */
const ROUTES: [RegExp, HelpTopic][] = [
  [/^\/overview/, 'user-guide/finding-your-way'],
  [/^\/diagrams/, 'user-guide/diagrams'],
  [/^\/objects\/[^/]+/, 'user-guide/objects#the-object-page'],
  [/^\/objects/, 'user-guide/objects#the-catalogue'],
  [/^\/relationships/, 'user-guide/relationships#the-relationships-page'],
  [/^\/explore/, 'user-guide/exploring'],
  [/^\/findings/, 'user-guide/governance#act-on-findings'],
  [/^\/governance/, 'user-guide/governance'],
  [/^\/initiatives\/[^/]+/, 'user-guide/live-and-initiatives#work-on-an-initiative'],
  [/^\/initiatives/, 'user-guide/live-and-initiatives'],
  [/^\/settings\/metamodel/, 'user-guide/metamodel'],
  [/^\/settings\/import/, 'user-guide/import-export'],
  [/^\/settings/, 'user-guide/settings'],
];

export const helpTopicFor = (path: string): HelpTopic => ROUTES.find(([route]) => route.test(path))?.[1] ?? '';

/** The documentation's address for a topic, in the language the app is shown in when the documentation has it. */
export function helpUrl(topic: HelpTopic, language = currentLanguage()): string {
  const [page, heading] = topic.split('#');
  const prefix = DOCS_LANGUAGES.includes(language) ? `${language}/` : '';
  return `/docs/${prefix}${page ? `${page}/` : ''}${heading ? `#${heading}` : ''}`;
}
