import type { FastifyInstance } from 'fastify';
import type { ZodTypeAny } from 'zod';
import { PAYLOADS } from '../spec/events.js';
import { errorsOf, operationFor } from '../spec/operations.js';
import { Problem } from '../spec/schemas.js';

/** Where a value differs from its schema: what zod refuses, and fields the schema does not mention. */
export function differences(schema: ZodTypeAny, value: unknown): string[] {
  const r = schema.safeParse(value);
  if (!r.success) return r.error.issues.map((i) => `${i.path.join('.') || 'it'}: ${i.message}${i.code === 'invalid_union' ? ` (${i.unionErrors.map((u) => u.issues[0]?.message).join(' / ')})` : ''}`);
  const extra: string[] = [];
  // Zod drops fields a schema does not mention, so whatever did not come through is undocumented.
  const compare = (given: unknown, kept: unknown, path: string) => {
    if (Array.isArray(given)) given.forEach((x, i) => compare(x, (kept as unknown[] | undefined)?.[i], `${path}[]`));
    else if (given && typeof given === 'object') {
      for (const [k, v] of Object.entries(given)) {
        if (!kept || typeof kept !== 'object' || !(k in kept)) extra.push(`${path}.${k}: not documented`);
        else compare(v, (kept as Record<string, unknown>)[k], `${path}.${k}`);
      }
    }
  };
  compare(value, r.data, '');
  return [...new Set(extra)];
}

/**
 * Compares everything an app answers with the documentation in spec/ (13.9, 18.13). Differences are kept until the
 * end rather than thrown, so that a test fails for its own reasons and the file then fails for these.
 */
export function conformance(app: FastifyInstance) {
  const found = new Set<string>();
  const note = (where: string, problems: string[]) => { for (const p of problems) found.add(`${where}: ${p}`); };

  app.addHook('onSend', async (req, reply, payload) => {
    const op = operationFor(req.method, req.routeOptions.url);
    const status = reply.statusCode;
    if (!op || status === 500) return payload;
    const where = `${op.method} ${op.path} ${status}`;
    const json = typeof payload === 'string' && String(reply.getHeader('content-type')).includes('json') ? JSON.parse(payload) : undefined;
    if (status >= 400) {
      if (!errorsOf(op).includes(status)) note(where, ['a status that is not documented']);
      note(where, differences(Problem, json));
      return payload;
    }
    const expected = op.responses[status];
    if (expected === undefined) { note(where, ['a status that is not documented']); return payload; }
    const schema = expected !== null && typeof expected !== 'string' ? ('json' in expected ? expected.json : expected as ZodTypeAny) : null;
    if (schema && json !== undefined) note(where, differences(schema, json));
    // What was accepted must be what is documented, or a program following the documentation could not send it.
    if (op.body) note(`${where} request body`, differences(op.body, req.body ?? {}));
    else if (!op.bodyText && req.body && Object.keys(req.body).length > 0) note(`${where} request body`, ['not documented']);
    if (op.query) note(`${where} query`, differences(op.query, req.query));
    else if (Object.keys(req.query as object).length > 0) note(`${where} query`, ['not documented']);
    return payload;
  });

  return {
    event: (payload: { type: string }) => {
      const schema = PAYLOADS.get(payload.type);
      note(`event ${payload.type}`, schema ? differences(schema, payload) : ['not documented']);
    },
    assert: () => {
      if (found.size) {
        throw new Error(`The API differs from its documentation. Change apps/api/spec, then run npm run spec -w @flow-ea/api:\n${[...found].sort().slice(0, 60).join('\n')}`);
      }
    },
  };
}
