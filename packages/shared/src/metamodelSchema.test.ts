import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { metamodelDocument, metamodelDocumentAttribute, metamodelDocumentName, metamodelDocumentStatus } from './document.js';
import { model, MODEL_NAMES } from '../fixtures/models.js';

/**
 * apps/docs/public/metamodel.schema.json (served at /docs/metamodel.schema.json) is generated from metamodelDocument,
 * which is what the API checks a file
 * against (1.15, 1.16). `npm run schema -w @flow-ea/shared` writes it again after the format changes.
 */
const file = fileURLToPath(new URL('../../../apps/docs/public/metamodel.schema.json', import.meta.url));

function generate() {
  const body = zodToJsonSchema(metamodelDocument, {
    target: 'jsonSchema7',
    effectStrategy: 'input',
    definitions: { name: metamodelDocumentName, attribute: metamodelDocumentAttribute, status: metamodelDocumentStatus },
    definitionPath: 'definitions',
  }) as Record<string, unknown>;
  const { $schema: _, ...rest } = body;
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Flow metamodel',
    description: 'A metamodel file, as Flow exports and imports it (1.15, 1.16). Items refer to each other by name. '
      + 'See Metamodel files in Flow\'s documentation, at /docs/reference/metamodel-format/, for the rules this schema cannot express, such as every name a file refers to being defined in it.',
    ...rest,
  };
}

describe('the metamodel JSON Schema in docs', () => {
  it('1.16: is up to date with the format the API checks', () => {
    const text = `${JSON.stringify(generate(), null, 2)}\n`;
    if (process.env.UPDATE_SCHEMA) writeFileSync(file, text);
    expect(readFileSync(file, 'utf8'), 'Run npm run schema -w @flow-ea/shared').toBe(text);
  });

  it('1.15: describes the shape of the models from flow-models', async () => {
    // A small validator for the parts of JSON Schema the file uses, so no validator library is needed.
    const schema = generate() as any;
    const resolve = (s: any): any => (s.$ref ? resolve(s.$ref.split('/').slice(1).reduce((o: any, k: string) => o[k], schema)) : s);
    const check = (s: any, v: unknown, path: string): string[] => {
      s = resolve(s);
      if (s.anyOf) return s.anyOf.some((x: any) => check(x, v, path).length === 0) ? [] : [`${path}: matches none`];
      if (s.const !== undefined && v !== s.const) return [`${path}: not ${s.const}`];
      if (s.enum && !s.enum.includes(v)) return [`${path}: not one of ${s.enum.join(', ')}`];
      if (s.type === 'string') return typeof v === 'string' && (!s.pattern || new RegExp(s.pattern).test(v)) ? [] : [`${path}: not a matching string`];
      if (s.type === 'boolean') return typeof v === 'boolean' ? [] : [`${path}: not a boolean`];
      if (s.type === 'array') return Array.isArray(v) ? v.flatMap((x, i) => check(s.items ?? {}, x, `${path}[${i}]`)) : [`${path}: not an array`];
      if (s.type === 'object') {
        if (typeof v !== 'object' || v === null) return [`${path}: not an object`];
        const o = v as Record<string, unknown>;
        return [
          ...(s.required ?? []).filter((k: string) => !(k in o)).map((k: string) => `${path}.${k}: missing`),
          ...Object.entries(o).flatMap(([k, x]) => (s.properties?.[k] ? check(s.properties[k], x, `${path}.${k}`) : s.additionalProperties === false ? [`${path}.${k}: not allowed`] : [])),
        ];
      }
      return [];
    };
    for (const name of MODEL_NAMES) expect(check(schema, model(name), '$')).toEqual([]);
    expect(check(schema, { schemaVersion: 1, objectTypes: [{ name: 'A' }] }, '$')).toEqual(['$.objectTypes[0].pluralName: missing']);
    expect(check(schema, { schemaVersion: 1, colour: 'red' }, '$')).toEqual(['$.colour: not allowed']);
  });
});
