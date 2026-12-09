// Finds every piece of interface text in the web app's source, for the translation files (19.1, N18).
// Used by src/i18n.test.ts, which fails when a file lacks a key, and by `npm run translations -w @flow-ea/web`,
// which adds new keys to en.json and lists what each other language still needs.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const SRC = new URL('./src/', import.meta.url).pathname;

function sourceFiles(dir = SRC) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const hasCount = (options) => !!options && ts.isObjectLiteralExpression(options)
  && options.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === 'count');

/**
 * Every key, with whether it is counted (so needs each plural form), and every place where a key is not
 * written out, which the test refuses, since a key built at run time cannot be checked.
 */
export function collectKeys() {
  const keys = new Map();
  const problems = [];
  const add = (key, plural) => keys.set(key, (keys.get(key) ?? false) || plural);
  for (const file of sourceFiles()) {
    const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const where = (n) => `${file.slice(SRC.length)}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'tr' && !ts.isFunctionDeclaration(n.parent)) {
        const [key, options] = n.arguments;
        if (key && ts.isStringLiteralLike(key)) add(key.text, hasCount(options));
        else problems.push(`${where(n)}: tr() needs its key written out`);
      }
      if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
        if (n.tagName.getText() === 'Trans') {
          const attr = (name) => n.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
          const key = attr('i18nKey');
          if (key?.initializer && ts.isStringLiteral(key.initializer)) add(key.initializer.text, !!attr('count'));
          else problems.push(`${where(n)}: <Trans> needs an i18nKey written out`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }
  return { keys, problems };
}

/** The plural forms a language needs, such as one, few, many and other for Polish. */
export const pluralForms = (language) => new Intl.PluralRules(language).resolvedOptions().pluralCategories;

/** The entries a language's file must hold: each key, and each counted key in every plural form of that language. */
export function requiredEntries(keys, language) {
  return [...keys].flatMap(([key, plural]) => (plural ? pluralForms(language).map((f) => `${key}_${f}`) : [key]));
}

export const LOCALES = new URL('./public/locales/', import.meta.url).pathname;
