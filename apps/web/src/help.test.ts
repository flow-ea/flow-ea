import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import GithubSlugger from 'github-slugger';
import { describe, expect, it } from 'vitest';
import { HELP_TOPICS, helpTopicFor, helpUrl } from './help';

const docs = fileURLToPath(new URL('../../docs/src/content/docs/', import.meta.url));
const pageFile = (page: string) => [`${docs}${page || 'index'}.md`, `${docs}${page || 'index'}.mdx`].find(existsSync);

/** Each heading's anchor as Starlight makes it. */
const anchorsOf = (file: string) => {
  const slugger = new GithubSlugger();
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => /^#{2,6} (.+)$/.exec(line)?.[1] ?? []).map((h) => slugger.slug(h));
};

describe('help links into the documentation (16.6)', () => {
  it.each(HELP_TOPICS)('"%s" is a page, and a heading on it, of the documentation site', (topic) => {
    const [page, heading] = topic.split('#') as [string, string | undefined];
    const file = pageFile(page);
    expect(file, `no page ${page} in apps/docs`).toBeTruthy();
    if (heading) expect(anchorsOf(file!)).toContain(heading);
  });

  it('chooses the page about what is on screen', () => {
    expect(helpTopicFor('/diagrams/abc')).toBe('user-guide/diagrams');
    expect(helpTopicFor('/objects/abc')).toBe('user-guide/objects#the-object-page');
    expect(helpTopicFor('/objects')).toBe('user-guide/objects#the-catalogue');
    expect(helpTopicFor('/settings/metamodel')).toBe('user-guide/metamodel');
    expect(helpTopicFor('/settings/members')).toBe('user-guide/settings');
    expect(helpTopicFor('/nowhere')).toBe('');
  });

  it('links to the language the app is shown in, when the documentation has it', () => {
    expect(helpUrl('user-guide/objects#the-catalogue', 'en')).toBe('/docs/user-guide/objects/#the-catalogue');
    expect(helpUrl('user-guide/diagrams', 'fr')).toBe('/docs/fr/user-guide/diagrams/');
    expect(helpUrl('', 'pl')).toBe('/docs/pl/');
    expect(helpUrl('user-guide/diagrams', 'de')).toBe('/docs/user-guide/diagrams/');
  });
});
