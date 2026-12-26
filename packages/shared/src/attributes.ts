import type { AttributeDef } from './metamodel.js';

export interface FieldError { field: string; message: string }

/** Treats the ways a form can say "nothing here" as the same thing. */
export function isUnset(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

function isValidDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Checks the shape of one value against its definition. Null means it is fine. */
export function attributeValueError(def: Pick<AttributeDef, 'name' | 'type' | 'options'>, v: unknown): string | null {
  const n = def.name;
  switch (def.type) {
    case 'text':
    case 'long_text':
      return typeof v === 'string' ? null : `${n} must be text`;
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? null : `${n} must be a number`;
    case 'date':
      return typeof v === 'string' && isValidDate(v) ? null : `${n} must be a date in the form YYYY-MM-DD`;
    case 'boolean':
      return typeof v === 'boolean' ? null : `${n} must be yes or no`;
    case 'url':
      return typeof v === 'string' && isHttpUrl(v) ? null : `${n} must be an http or https URL`;
    case 'single_select':
      return typeof v === 'string' && def.options.includes(v) ? null : `${n} must be one of: ${def.options.join(', ')}`;
    case 'multi_select':
      return Array.isArray(v) && v.every((x) => typeof x === 'string' && def.options.includes(x))
        ? null
        : `${n} must only contain: ${def.options.join(', ')}`;
    case 'user':
    case 'reference':
      return typeof v === 'string' && UUID.test(v) ? null : `${n} must be chosen from the list`;
    case 'calculated':
      return `${n} is calculated, so it cannot be given a value`;
  }
}

/**
 * The one set of attribute rules, used by both the generated forms and the API.
 * Returns the values to store: defaults filled in, unset values dropped.
 * Existence and uniqueness need the database, so the API checks those separately.
 */
export function validateAttributes(
  defs: AttributeDef[],
  input: Record<string, unknown>,
): { values: Record<string, unknown>; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const values: Record<string, unknown> = {};
  const known = new Set(defs.map((d) => d.key));
  for (const key of Object.keys(input)) {
    if (!known.has(key)) errors.push({ field: key, message: `${key} is not an attribute of this type` });
  }
  for (const def of defs) {
    let v = input[def.key];
    if (isUnset(v) && !Object.hasOwn(input, def.key) && !isUnset(def.defaultValue)) v = def.defaultValue;
    if (isUnset(v)) {
      if (def.required) errors.push({ field: def.key, message: `${def.name} is required` });
      continue;
    }
    const err = attributeValueError(def, v);
    if (err) errors.push({ field: def.key, message: err });
    else values[def.key] = v;
  }
  return { values, errors };
}

/** Normal form used to compare values of unique attributes. */
export function uniqueKey(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : JSON.stringify(v);
}
