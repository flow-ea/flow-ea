import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import i18next from 'i18next';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectKeys, LOCALES, pluralForms, requiredEntries } from '../i18n-keys.mjs';
import { browserLanguage, languageFor, tr } from './i18n';

const files = readdirSync(LOCALES).filter((f) => f.endsWith('.json'));
const load = (language: string): Record<string, string> => JSON.parse(readFileSync(join(LOCALES, `${language}.json`), 'utf8'));
const { keys, problems } = collectKeys();

describe('N18: every piece of interface text can be translated', () => {
  it('names every key in the code, so that it can be checked', () => {
    expect(problems).toEqual([]);
    expect(keys.size).toBeGreaterThan(500);
  });

  it.each(files)('%s holds every key in each plural form the language has, and nothing unused', (file) => {
    const language = file.slice(0, -5);
    const entries = load(language);
    const required = requiredEntries(keys, language);
    expect(required.filter((k) => !(k in entries)), 'missing: run npm run translations -w @flow-ea/web').toEqual([]);
    expect(Object.keys(entries).filter((k) => !required.includes(k)), 'unused: run npm run translations -w @flow-ea/web').toEqual([]);
    expect(Object.entries(entries).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => k)).toEqual([]);
  });

  // A translation that drops or renames a value or a tag would show the wrong thing, or lose a link.
  it.each(files)('%s keeps the values and tags of each key', (file) => {
    const entries = load(file.slice(0, -5));
    const marks = (s: string) => [...new Set(s.match(/\{\{[^}]+\}\}|<\/?[a-z]+>/g) ?? [])].sort();
    const wrong = Object.entries(entries).flatMap(([entry, text]) => {
      const key = entry.replace(/_(zero|one|two|few|many|other)$/, '');
      const counted = key !== entry && keys.get(key);
      const expected = marks(keys.has(entry) ? entry : key);
      // A singular form may say "one" in words rather than show the number.
      const optional = counted && entry.endsWith('_one') ? expected.filter((m) => /count|left/.test(m)) : [];
      const got = marks(text);
      const ok = got.every((m) => expected.includes(m)) && expected.every((m) => got.includes(m) || optional.includes(m));
      return ok ? [] : [`${entry} → ${text}`];
    });
    expect(wrong).toEqual([]);
  });

  // The parser that fills tags treats these as empty, so a link written as <link> would lose its text.
  it('names no tag in a key after an HTML element that cannot hold text', () => {
    const empty = /<\/?(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)>/;
    expect([...keys.keys()].filter((k) => empty.test(k))).toEqual([]);
  });

  it('writes no text straight into a component', () => {
    const src = new URL('./', import.meta.url).pathname;
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []));
    // Names and symbols that read the same in every language.
    const allowed = new Set(['LeanIX', 'PNG', 'SVG', 'JSON', 'CSV', 'YAML', 'Flow']);
    const props = new Set(['label', 'aria-label', 'title', 'placeholder', 'hint', 'empty', 'description', 'alt']);
    const found: string[] = [];
    for (const file of walk(src)) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const at = (n: ts.Node) => `${file.slice(src.length)}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      const visit = (n: ts.Node) => {
        if (ts.isJsxText(n) && /[A-Za-z]{2}/.test(n.text) && !allowed.has(n.text.trim())) found.push(`${at(n)} ${n.text.trim()}`);
        if (ts.isJsxAttribute(n) && props.has(n.name.getText()) && n.initializer && ts.isStringLiteral(n.initializer) && /[A-Za-z]{2}/.test(n.initializer.text) && !/^https?:\/\//.test(n.initializer.text)) found.push(`${at(n)} ${n.initializer.text}`);
        ts.forEachChild(n, visit);
      };
      visit(source);
    }
    expect(found).toEqual([]);
  });
});

describe('19.1: the interface reads in each language', () => {
  it('chooses plural forms as each language does, and writes numbers its way', async () => {
    for (const l of ['en', 'fr', 'pl']) i18next.addResourceBundle(l, 'translation', load(l), true, true);
    const objects = (count: number) => tr('{{count, number}} objects', { count });
    await i18next.changeLanguage('en');
    expect([objects(1), objects(2), objects(1200)]).toEqual(['1 object', '2 objects', '1,200 objects']);
    await i18next.changeLanguage('fr');
    expect([objects(1), objects(2)]).toEqual(['1 objet', '2 objets']);
    await i18next.changeLanguage('pl');
    expect([objects(1), objects(3), objects(5), objects(22), objects(25)]).toEqual(['1 obiekt', '3 obiekty', '5 obiektów', '22 obiekty', '25 obiektów']);
    expect(pluralForms('pl')).toEqual(expect.arrayContaining(['one', 'few', 'many', 'other']));
    await i18next.changeLanguage('en');
  });
});

describe('19.2, 19.3 and 19.6: which language is shown', () => {
  const offered = ['en', 'fr', 'pl'];
  it('19.3: follows the browser when nothing is chosen, matching a regional language, and falls back to English', () => {
    expect(browserLanguage(offered, ['pl-PL', 'en'])).toBe('pl');
    expect(browserLanguage(offered, ['de-DE', 'fr-CA'])).toBe('fr');
    expect(browserLanguage(offered, ['de', 'ja'])).toBe('en');
    expect(browserLanguage(['en', 'pt-BR'], ['pt'])).toBe('pt-BR');
  });

  it('19.2 and 19.6: uses a person\'s choice while it is offered, and otherwise what the browser would give them', () => {
    expect(languageFor('pl', offered)).toBe('pl');
    expect(languageFor('de', offered)).toBe(browserLanguage(offered));
    expect(languageFor(null, offered)).toBe(browserLanguage(offered));
  });
});

describe('19.6: a deployment chooses the languages it offers', () => {
  const script = new URL('../40-flow-ea-config.sh', import.meta.url).pathname;
  const root = () => {
    const dir = mkdtempSync(join(tmpdir(), 'flow-ea-config-'));
    mkdirSync(join(dir, 'locales'));
    for (const l of ['en', 'fr', 'pl']) writeFileSync(join(dir, 'locales', `${l}.json`), '{}');
    return dir;
  };
  const run = (dir: string, env: Record<string, string>) => execFileSync('sh', [script], { env: { PATH: process.env.PATH, HTML_ROOT: dir, ...env }, stdio: 'pipe' });
  const config = (dir: string) => readFileSync(join(dir, 'config.js'), 'utf8');

  it('offers what is listed, always with English, once each', () => {
    const dir = root();
    run(dir, { FLOW_EA_LANGUAGES: 'fr,pl,fr', KEYCLOAK_URL: 'https://example.com/auth' });
    expect(config(dir)).toBe('window.FLOW_EA_CONFIG = { keycloakUrl: "https://example.com/auth", languages: ["en", "fr", "pl"] };\n');
    run(dir, { FLOW_EA_LANGUAGES: 'en,fr' });
    expect(config(dir)).toBe('window.FLOW_EA_CONFIG = { languages: ["en", "fr"] };\n');
    run(dir, {});
    expect(config(dir)).toContain('languages: ["en", "fr", "pl"]');
  });

  it('refuses to start with a language that has no file, naming it, or with something that is not a tag', () => {
    const dir = root();
    expect(() => run(dir, { FLOW_EA_LANGUAGES: 'en,de' })).toThrow(/lists de, but there is no .*de\.json/);
    expect(() => run(dir, { FLOW_EA_LANGUAGES: 'en,"x' })).toThrow(/not a language tag/);
  });

  it('accepts a language added by mounting its file, without a rebuild', () => {
    const dir = root();
    writeFileSync(join(dir, 'locales', 'de.json'), '{}');
    run(dir, { FLOW_EA_LANGUAGES: 'en,de' });
    expect(config(dir)).toContain('languages: ["en", "de"]');
  });
});
