// Stands in for flow-ea/flow-models in the test stack (1.26): an index.json and the files it names,
// built from the copies of the models in packages/shared/fixtures, mounted at /fixtures.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const models = [
  { name: 'enterprise-basics', title: 'Enterprise basics', summary: 'A small starting point for describing an organisation\'s applications and what they support.' },
  { name: 'leanix-v4', title: 'LeanIX v4', summary: 'The 12 fact sheet types of the SAP LeanIX meta model v4, with their subtypes and relations, plus five diagram types.' },
];
const files = Object.fromEntries(models.map((m) => [`/models/${m.name}/model.json`, readFileSync(`/fixtures/${m.name}.json`, 'utf8')]));
const index = {
  indexVersion: 1,
  models: models.map((m) => {
    const doc = JSON.parse(files[`/models/${m.name}/model.json`]);
    return {
      ...m, file: `models/${m.name}/model.json`, format: 'json', readme: `models/${m.name}/README.md`, schemaVersion: doc.schemaVersion,
      objectTypes: doc.objectTypes.length, relationshipTypes: doc.relationshipTypes.length, diagramTypes: doc.diagramTypes.length,
    };
  }),
};

createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/health') { res.end('ok'); return; }
  const body = path === '/index.json' ? JSON.stringify(index) : files[path];
  if (body === undefined) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(body);
}).listen(4040, () => console.log('fake flow-models on 4040'));
