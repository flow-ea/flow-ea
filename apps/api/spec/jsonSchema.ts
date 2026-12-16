import { ZodType, type ZodTypeAny } from 'zod';
import { ignoreOverride, zodToJsonSchema } from 'zod-to-json-schema';
import * as events from './events.js';
import * as schemas from './schemas.js';

export type Json = Record<string, any>;

/** Schemas exported by name, which the documents define once and refer to: everything but the two small ones used everywhere. */
const NAMED = new Map<unknown, string>();
for (const [name, value] of [...Object.entries(schemas), ...Object.entries(events)]) {
  if (value instanceof ZodType && /^[A-Z][a-z]/.test(name) && !NAMED.has(value._def)) NAMED.set(value._def, name);
}

/** Turns zod schemas into JSON Schema, collecting the named ones they refer to. */
export class SchemaWriter {
  readonly components: Json = {};

  /** Only a strict schema, which a request body usually is, says that other fields are refused: answers may gain fields. */
  schema(type: ZodTypeAny): Json {
    const name = NAMED.get(type._def);
    return name ? this.named(name, type) : this.convert(type);
  }

  private named(name: string, type: ZodTypeAny): Json {
    if (!(name in this.components)) {
      this.components[name] = {}; // Claimed first, in case it refers to itself.
      this.components[name] = this.convert(type);
    }
    return { $ref: `#/components/schemas/${name}` };
  }

  private convert(type: ZodTypeAny): Json {
    const json = zodToJsonSchema(type, {
      target: 'jsonSchema7', effectStrategy: 'input', $refStrategy: 'none', removeAdditionalStrategy: 'strict',
      override: (def, refs) => {
        if (def === type._def && refs.currentPath.length === 1) return ignoreOverride;
        const name = NAMED.get(def);
        return name ? this.named(name, { _def: def } as ZodTypeAny) : ignoreOverride;
      },
    }) as Json;
    delete json.$schema;
    return tidy(json) as Json;
  }
}

/** Leaves out what says nothing: that more properties are allowed, and limits that only mean "a number a computer can hold". */
function tidy(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(tidy);
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).filter(([k, v]) => !(k === 'additionalProperties' && v === true)).map(([k, v]) => [k, tidy(v)]));
}
