// Keeps the translation files in step with the code (19.6, N18). Adds new keys to en.json, with the English
// text as the key itself, drops keys the code no longer uses from every file, and lists what each other
// language still needs. A counted key gets each plural form its language has, and English's singular forms
// start as the plural, to be corrected by hand.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { collectKeys, LOCALES, requiredEntries } from '../i18n-keys.mjs';

const { keys, problems } = collectKeys();
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b, 'en')));
let incomplete = false;
for (const file of readdirSync(LOCALES).filter((f) => f.endsWith('.json')).sort()) {
  const language = file.slice(0, -5);
  const path = `${LOCALES}${file}`;
  const current = JSON.parse(readFileSync(path, 'utf8'));
  const required = requiredEntries(keys, language);
  const wanted = new Set(required);
  const stale = Object.keys(current).filter((k) => !wanted.has(k));
  const next = Object.fromEntries(Object.entries(current).filter(([k]) => wanted.has(k)));
  const missing = required.filter((k) => !(k in next));
  if (language === 'en') for (const k of missing) next[k] = k.replace(/_(zero|one|two|few|many|other)$/, '');
  writeFileSync(path, `${JSON.stringify(sorted(next), null, 2)}\n`);
  console.log(`${language}: ${Object.keys(next).length} entries${stale.length ? `, ${stale.length} unused removed` : ''}${language !== 'en' && missing.length ? `, ${missing.length} missing` : ''}`);
  if (language !== 'en' && missing.length) {
    incomplete = true;
    for (const k of missing) console.log(`  ${k}`);
  }
}
process.exit(incomplete ? 2 : 0);
