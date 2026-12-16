import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Reads public/asyncapi.json, which npm run spec -w @flow-ea/api writes, for the event reference (18.13). */

export type Json = Record<string, any>;
// From the site's folder, where Astro runs, since the built page no longer knows where its source was.
const doc = JSON.parse(readFileSync(resolve('public/asyncapi.json'), 'utf8')) as Json;
const at = (ref: string): Json => ref.slice(2).split('/').reduce<Json>((x, k) => x[k], doc);
const messages = Object.values(doc.components.messages) as Json[];

export const messagesNamed = (kind: string) => messages.filter((m) => m.name.includes('.') && (m.name === kind || m.name.startsWith(`${kind}.`)));
export const messagesOf = (operation: string): Json[] => doc.operations[operation].messages.map((m: Json) => at(at(m.$ref).$ref));

/** What a schema is once references, "or null" and lists are seen through, and the name it was referred to by. */
export function definition(schema: Json): { target: Json; ref?: string } {
  if (schema.$ref) return { ref: schema.$ref, target: definition(at(schema.$ref)).target };
  const options = (schema.anyOf as Json[] | undefined)?.filter((s) => s.type !== 'null');
  if (options?.length === 1) return definition(options[0]!);
  if (schema.type === 'array' && schema.items) return definition(schema.items);
  return { target: schema };
}

/** Name, schema and whether it is always there. Of a choice of shapes, the fields of each. */
export function fieldsOf(schema: Json): [string, Json, boolean][] {
  const { target } = definition(schema);
  if (target.anyOf) {
    const seen = new Map<string, [string, Json, boolean]>();
    for (const option of target.anyOf as Json[]) for (const f of fieldsOf(option)) if (!seen.has(f[0])) seen.set(f[0], [f[0], f[1], false]);
    return [...seen.values()];
  }
  return Object.entries((target.properties ?? {}) as Record<string, Json>).map(([name, s]) => [name, s, (target.required ?? []).includes(name)]);
}

/** A schema's type in a few words, such as "list of uuid" or "text or null". */
export function describe(schema: Json): string {
  if (schema.$ref) return describe(at(schema.$ref));
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return `one of ${schema.enum.map((v: unknown) => (v === null ? 'null' : String(v))).join(', ')}`;
  if (schema.anyOf) {
    const kinds = [...new Set((schema.anyOf as Json[]).map(describe))];
    return kinds.join(' or ');
  }
  if (schema.type === 'array') return schema.items ? `list of ${describe(schema.items)}` : 'list';
  if (Array.isArray(schema.type)) return schema.type.join(' or ');
  const names: Record<string, string> = { string: 'text', integer: 'whole number', number: 'number', boolean: 'true or false', object: 'object', null: 'null' };
  return schema.format === 'uuid' ? 'uuid' : schema.format === 'date-time' ? 'time' : names[schema.type] ?? 'any value';
}
