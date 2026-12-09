// Stands in for LeanIX in the test stack: its token exchange and just enough of its GraphQL API.
import { createServer } from 'node:http';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rel = (...ids) => ({ edges: ids.map((x) => ({ node: { factSheet: { id: x, type: 'Any' } } })) });
const SHEETS = {
  Application: [
    { id: id(1), type: 'Application', name: 'Lx CRM', description: 'Customer records', status: 'ACTIVE', category: 'businessApplication', lifecycle: { asString: 'active' }, relApplicationToBusinessCapability: rel(id(3)) },
    { id: id(2), type: 'Application', name: 'Lx ERP', description: '', status: 'ACTIVE', category: null, lifecycle: null, relApplicationToBusinessCapability: rel(id(3)) },
  ],
  BusinessCapability: [{ id: id(3), type: 'BusinessCapability', name: 'Lx Sales', description: 'Selling', status: 'ACTIVE' }],
};
const fieldsOf = (type) => [...new Set(['id', 'type', 'name', 'description', 'status', ...SHEETS[type].flatMap((s) => Object.keys(s))])];

function answer(query) {
  if (query.includes('__type')) {
    // LeanIX refuses a query that looks up more than one type.
    if (query.split('__type').length > 2) throw new Error('This request is not asking for introspection in good faith - Query.__type is present too often!');
    return { __type: query.includes('"BaseFactSheet"') ? { possibleTypes: Object.keys(SHEETS).map((name) => ({ name, fields: fieldsOf(name).map((f) => ({ name: f })) })) } : null };
  }
  if (query.includes('first: 1)')) return { allFactSheets: { totalCount: 3 } };
  const type = /keys: \["(\w+)"\]/.exec(query)[1];
  return { allFactSheets: { pageInfo: { hasNextPage: false, endCursor: null }, edges: SHEETS[type].map((node) => ({ node })) } };
}

createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.url === '/health') return send(200, { ok: true });
    if (req.url === '/services/mtm/v1/oauth2/token') {
      const expected = `Basic ${Buffer.from('apitoken:good-token').toString('base64')}`;
      return req.headers.authorization === expected ? send(200, { access_token: 'bearer' }) : send(401, {});
    }
    if (req.url === '/services/pathfinder/v1/graphql') {
      try {
        return send(200, { data: answer(JSON.parse(body).query) });
      } catch (e) {
        return send(200, { errors: [{ message: e.message }] });
      }
    }
    return send(404, {});
  });
}).listen(4010);
