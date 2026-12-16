import { ACCESS, type Role } from '@flow-ea/shared';
import type { ZodTypeAny } from 'zod';
import { SchemaWriter, type Json } from './jsonSchema.js';
import { errorsOf, operations, TAGS, type Operation } from './operations.js';
import { ERROR_CODES, Problem } from './schemas.js';

/** Builds the OpenAPI document (13.9), which is published at /docs/openapi.json. */

const ROLE_NAMES: Record<Role, string> = { admin: 'Administrator', architect: 'Architect', viewer: 'Viewer', billing: 'Billing', governance: 'Governance' };
const ERROR_TEXT: Record<number, string> = {
  400: 'The request is not valid', 401: 'There is no valid access token', 403: 'You may not do this', 404: 'Not found, or not yours to see',
  409: 'It conflicts with how things are', 413: 'The body is too large', 415: 'The body is of the wrong type', 422: 'It breaks a rule', 502: 'Another system failed', 503: 'This server is not set up for it',
};
const PARAMETERS: Record<string, string> = {
  org: 'The organisation\'s id', ws: 'The workspace\'s id', token: 'The share link\'s token', user: 'The member\'s id', run: 'The run\'s id', obj: 'The object\'s id', diagram: 'The diagram\'s id',
  source: 'The source\'s id', item: 'The scope item\'s id', itemId: 'The root type\'s attribute or relationship type', name: 'The model\'s name',
};
const TEXT_PARAMETERS = new Set(['token', 'name']);
const ITEMS: Record<string, string> = {
  'object-types': 'object type', 'relationship-types': 'relationship type', 'diagram-types': 'diagram type', statuses: 'status', attributes: 'attribute', objects: 'object', relationships: 'relationship',
  diagrams: 'diagram', archive: 'archived item', initiatives: 'initiative', domains: 'domain', views: 'view', imports: 'import', 'share-links': 'share link', sources: 'source', reviews: 'review',
  'review-runs': 'run', runs: 'run', findings: 'finding', tasks: 'task',
};

const who = (x: Operation): string => {
  if (x.who === 'public') return 'Anyone, with no access token.';
  if (x.who === 'signedIn') return 'Anyone signed in.';
  if (x.who === 'agent') return 'Only Flow\'s own agent worker.';
  return `Members with any of these roles: ${ACCESS[x.who].map((r) => ROLE_NAMES[r]).join(', ')}.`;
};

function parameters(w: SchemaWriter, x: Operation): Json[] {
  const path = [...x.path.matchAll(/([^/]+)\/:(\w+)/g)].map(([, before, name]) => {
    const item = ITEMS[before!];
    if (name === 'id' && !item) throw new Error(`Say what :id is in ${x.path}`);
    return {
      name: name!, in: 'path', required: true, description: name === 'id' ? `The ${item}'s id` : PARAMETERS[name!],
      schema: TEXT_PARAMETERS.has(name!) ? { type: 'string' } : { type: 'string', format: 'uuid' },
    };
  });
  const q = x.query ? w.schema(x.query) : { properties: {} };
  const query = Object.entries(q.properties as Record<string, Json>).map(([name, { description, ...schema }]) => ({
    name, in: 'query', required: (q.required ?? []).includes(name), ...(description ? { description } : {}), schema,
  }));
  return [...path, ...query];
}

function response(w: SchemaWriter, status: number, body: Operation['responses'][number]): Json {
  const description = status === 201 ? 'Created' : status === 204 ? 'Done, with nothing to say' : 'OK';
  if (body === null) return { description };
  if (typeof body === 'string') return { description, content: { [body]: { schema: { type: 'string' } } } };
  if ('json' in body) return { description, content: { 'application/json': { schema: w.schema(body.json) }, [body.other]: { schema: { type: 'string' } } } };
  return { description, content: { 'application/json': { schema: w.schema(body as ZodTypeAny) } } };
}

const INTRODUCTION = `Flow's HTTP API, which is the one its own web app uses, so anything the app can do, a program can too, with the same checks.

Start with [Using the API](/docs/integrations/api/) for signing in, finding ids and worked examples. This reference lists every address.

- Every address is under your Flow address, such as \`https://flow.example.com/api/me\`.
- Requests and answers are JSON unless an operation says otherwise.
- Send an access token as \`Authorization: Bearer <token>\`. [Signing in from a program](/docs/integrations/authentication/) says how to get one.
- Every refusal is JSON holding an \`error\` code for programs and a \`message\` for people.
- Answers may gain fields in any release, so ignore those you do not know.`;

export function openApi(version: string): Json {
  const w = new SchemaWriter();
  const paths: Json = {};
  for (const x of operations) {
    const errors = errorsOf(x);
    const path = x.path.replace(/:(\w+)/g, '{$1}');
    const body = x.bodyText
      ? { required: true, description: x.bodyText, content: { 'text/plain': { schema: { type: 'string' } } } }
      : x.body ? { required: !x.bodyOptional, content: { 'application/json': { schema: w.schema(x.body) } } } : undefined;
    (paths[path] ??= {})[x.method.toLowerCase()] = {
      operationId: x.id, tags: [x.tag], summary: x.summary,
      description: [x.description, `**Who may call it:** ${who(x)}`].filter(Boolean).join('\n\n'),
      ...(x.who === 'public' ? { security: [] } : {}),
      ...(x.path.includes(':') || x.query ? { parameters: parameters(w, x) } : {}),
      ...(body ? { requestBody: body } : {}),
      responses: Object.fromEntries([
        ...Object.entries(x.responses).map(([status, b]) => [status, response(w, Number(status), b)]),
        ...errors.map((e) => [e, { $ref: `#/components/responses/Error${e}` }]),
      ]),
      ...(x.who in ACCESS ? { 'x-flow-roles': ACCESS[x.who as keyof typeof ACCESS] } : {}),
    };
  }
  const problem = w.schema(Problem);
  const used = new Set(operations.flatMap(errorsOf));
  return {
    openapi: '3.1.0',
    info: { title: 'Flow API', version, description: INTRODUCTION, license: { name: 'Apache 2.0', identifier: 'Apache-2.0' } },
    servers: [{ url: '{flow}', description: 'Your Flow', variables: { flow: { default: 'http://localhost:8080', description: 'The address you open Flow at' } } }],
    security: [{ accessToken: [] }],
    tags: Object.entries(TAGS).map(([name, description]) => ({ name, description })),
    paths,
    components: {
      securitySchemes: {
        accessToken: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'An access token from your Flow\'s Keycloak, in its `flow-ea` realm, with `flow-ea-api` in its audience.' },
      },
      responses: Object.fromEntries([...used].sort((a, b) => a - b).map((e) => [`Error${e}`, { description: ERROR_TEXT[e], content: { 'application/json': { schema: problem } } }])),
      schemas: Object.fromEntries(Object.entries(w.components).sort(([a], [b]) => (a < b ? -1 : 1))),
    },
    'x-flow-error-codes': ERROR_CODES,
  };
}
