/**
 * Measures N3: imports an estate of 100,000 objects and 500,000 relationships through the real
 * import path, then times what people do with it. It works in its own temporary database on the
 * test stack's Postgres, and drops it afterwards. Nothing touches real data.
 *
 *   scripts/test-stack.sh up && npm run test:scale
 */
import { randomUUID } from 'node:crypto';
process.env.TEST_DB_HOST ??= '127.0.0.1:15433';

const OBJECTS = Number(process.env.SCALE_OBJECTS ?? 100_000);
const RELATIONSHIPS = Number(process.env.SCALE_RELATIONSHIPS ?? 500_000);
const BUDGET_MS = 2000; // N2: lists and diagrams open in under 2 seconds at the 95th percentile.

const { ok, seedOrg, startTestApp } = await import('../apps/api/test/helpers.js');
const { runNextImport } = await import('../apps/api/src/repo/imports.js');
const { publishBatch } = await import('../apps/api/src/worker.js');

const t = await startTestApp();
const failures: string[] = [];

function pick<T>(list: readonly T[], i: number): T { return list[i % list.length]!; }
const random = (n: number) => Math.floor(Math.random() * n);

try {
  const s = await seedOrg(t, 'scale-');
  const type = async (name: string, more: object = {}) => ok(await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...more }), 201).id as string;
  const capability = await type('Capability');
  const application = await type('Application');
  const technology = await type('Technology');
  const server = await type('Server');
  for (const name of ['Proposed', 'Live', 'Retired']) ok(await s.admin.post(`${s.M}/object-types/${application}/statuses`, { name, colour: '#336699' }), 201);
  ok(await s.admin.post(`${s.M}/object-types/${application}/attributes`, { name: 'Criticality', type: 'single_select', options: ['Low', 'Medium', 'High'] }), 201);
  ok(await s.admin.post(`${s.M}/object-types/${application}/attributes`, { name: 'Cost', type: 'number' }), 201);
  ok(await s.admin.post(`${s.M}/object-types/${application}/attributes`, { name: 'Vendor', type: 'text' }), 201);
  ok(await s.admin.post(`${s.M}/object-types/${application}/attributes`, { name: 'Code', type: 'text', unique: true }), 201);
  const rel = async (name: string, a: string, b: string) => ok(await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} (inverse)`, sourceTypeId: a, targetTypeId: b }), 201).id as string;
  const realises = await rel('realises', application, capability);
  const runsOn = await rel('runs on', application, technology);
  const broader = await rel('is broader than', capability, capability);
  const integrates = await rel('integrates with', application, application);
  const deployedOn = await rel('deployed on', application, server);
  const dt = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Landscape', objectTypeIds: [application, technology, capability, server] }), 201).id as string;
  const matrixType = ok(await s.admin.post(`${s.M}/diagram-types`, { name: 'Grid', renderer: 'matrix', objectTypeIds: [application, capability] }), 201).id as string;

  // ---- The estate
  console.log(`Generating ${OBJECTS.toLocaleString()} objects and ${RELATIONSHIPS.toLocaleString()} relationships`);
  const capabilities = Math.floor(OBJECTS * 0.05);
  const applications = Math.floor(OBJECTS * 0.6);
  const technologies = Math.floor(OBJECTS * 0.15);
  const servers = OBJECTS - capabilities - applications - technologies;
  const words = ['Billing', 'Ledger', 'Customer', 'Order', 'Stock', 'Payroll', 'Pricing', 'Delivery', 'Returns', 'Loyalty'];
  const objects: object[] = [];
  const refs = { cap: [] as string[], app: [] as string[], tech: [] as string[], srv: [] as string[] };
  for (let i = 0; i < capabilities; i++) {
    const ref = `c${i}`;
    refs.cap.push(ref);
    objects.push({ ref, type: 'Capability', name: `Capability ${i}`, ...(i >= 50 ? { parent: `c${random(Math.min(i, i < 500 ? 50 : 500))}` } : {}) });
  }
  for (let i = 0; i < applications; i++) {
    const ref = `a${i}`;
    refs.app.push(ref);
    objects.push({
      ref, type: 'Application', name: `${pick(words, i)} system ${i}`, status: pick(['Proposed', 'Live', 'Retired'], i),
      attributes: { criticality: pick(['Low', 'Medium', 'High'], i), cost: i % 1000, vendor: `Vendor ${i % 200}`, code: `APP-${i}` },
    });
  }
  for (let i = 0; i < technologies; i++) { const ref = `t${i}`; refs.tech.push(ref); objects.push({ ref, type: 'Technology', name: `Technology ${i}` }); }
  for (let i = 0; i < servers; i++) { const ref = `s${i}`; refs.srv.push(ref); objects.push({ ref, type: 'Server', name: `Server ${i}` }); }

  const seen = new Set<string>();
  const relationships: object[] = [];
  const hub = 'a0'; // One object with far more connections than the rest, as real estates have.
  const add = (kind: string, source: string, target: string) => {
    const key = `${kind}|${source}|${target}`;
    if (source === target || seen.has(key)) return;
    seen.add(key);
    relationships.push({ type: kind, source, target });
  };
  for (let i = 0; i < Math.min(5000, refs.tech.length); i++) add('runs on', hub, refs.tech[i]!);
  while (relationships.length < RELATIONSHIPS) {
    const a = refs.app[random(refs.app.length)]!;
    const roll = random(100);
    if (roll < 25) add('realises', a, refs.cap[random(refs.cap.length)]!);
    else if (roll < 50) add('runs on', a, refs.tech[random(refs.tech.length)]!);
    else if (roll < 75) add('integrates with', a, refs.app[random(refs.app.length)]!);
    else add('deployed on', a, refs.srv[random(refs.srv.length)]!);
  }
  const file = JSON.stringify({ objects, relationships });
  console.log(`File is ${(file.length / 1024 / 1024).toFixed(0)} MB`);

  // ---- The import
  const upload = async (content: string) => {
    const up = await t.app.inject({ method: 'POST', url: `${s.W}/imports?format=json&filename=estate.json`, headers: { authorization: 'Bearer scale-admin', 'content-type': 'text/plain' }, payload: content });
    if (up.statusCode !== 201) throw new Error(up.body);
    return JSON.parse(up.body).id as string;
  };
  const clock = () => { const at = Date.now(); return () => (Date.now() - at) / 1000; };
  let elapsed = clock();
  const job = await upload(file);
  console.log(`Upload and parse: ${elapsed().toFixed(1)} s`);
  const run = async (dryRun: boolean, matchKey: string | null = null, id = job) => {
    ok(await s.admin.post(`${s.W}/imports/${id}/run`, { dryRun, options: { target: 'document', matchKey } }));
    const started = clock();
    let peak = 0;
    const probe = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 500);
    // Someone keeps using the workspace throughout, so this shows whether an import gets in their way.
    const waits: number[] = [];
    let importing = true;
    const user = (async () => {
      while (importing) {
        const at = performance.now();
        const r = await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: application, limit: 100 });
        if (r.status !== 200) throw new Error(`While importing: ${r.status}`);
        waits.push(performance.now() - at);
        await new Promise((done) => setTimeout(done, 250));
      }
    })();
    await runNextImport(t.workerPool, t.pool, (e: unknown) => console.error(e));
    importing = false;
    await user;
    clearInterval(probe);
    waits.sort((a, b) => a - b);
    console.log(`  A catalogue page during this: median ${Math.round(waits[Math.floor(waits.length / 2)] ?? 0)} ms, slowest ${Math.round(waits.at(-1) ?? 0)} ms, over ${waits.length} requests`);
    const r = ok(await s.admin.get(`${s.W}/imports/${id}`));
    if (r.status !== 'done') throw new Error(`Import ${r.status}: ${r.error}`);
    return { report: r.report, seconds: started(), peakMb: Math.round(peak / 1024 / 1024) };
  };
  const dry = await run(true);
  console.log(`Dry run: ${dry.seconds.toFixed(1)} s, ${dry.peakMb} MB`, dry.report.objects, dry.report.relationships);
  const real = await run(false);
  console.log(`Import: ${real.seconds.toFixed(1)} s, ${real.peakMb} MB`, real.report.objects, real.report.relationships);
  if (real.report.objects.created !== OBJECTS) failures.push(`Expected ${OBJECTS} objects, created ${real.report.objects.created}`);
  if (real.report.relationships.created !== RELATIONSHIPS) failures.push(`Expected ${RELATIONSHIPS} relationships, created ${real.report.relationships.created}`);
  for (const [a, b] of [[dry.report.objects, real.report.objects], [dry.report.relationships, real.report.relationships]]) {
    if (JSON.stringify(a) !== JSON.stringify(b)) failures.push(`Dry run predicted ${JSON.stringify(a)} but the import did ${JSON.stringify(b)}`);
  }

  // ---- Using it
  const find = async (q: string) => ok(await s.viewer.post(`${s.W}/objects/query`, { q, limit: 1 })).items[0].id as string;
  const hubId = await find('Billing system 0');
  const ordinary = ok(await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: application, offset: 30000, limit: 1 })).items[0].id as string;
  const topCap = ok(await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: capability, parentId: 'root', limit: 1 })).items[0].id as string;
  const m = ok(await s.viewer.get(s.M));
  const live = m.objectTypes.find((x: any) => x.id === application).statuses.find((x: any) => x.name === 'Live').id;

  // A big diagram and a matrix, from the real estate.
  const diagram = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Big', diagramTypeId: dt }), 201).id as string;
  const placed = ok(await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: application, limit: 500 })).items;
  ok(await s.architect.post(`${s.W}/diagrams/${diagram}/ops`, { ops: placed.map((o: any, i: number) => ({ op: 'place_object', objectId: o.id, x: (i % 25) * 280, y: Math.floor(i / 25) * 160 })) }));
  const matrix = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Grid', diagramTypeId: matrixType, matrix: { rowTypeId: application, columnTypeId: capability } }), 201).id as string;

  // The same with capabilities as a tree, closed, so that each cell gathers everything beneath a top capability (3.42).
  const rolledUp = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Rolled up', diagramTypeId: matrixType, matrix: { rowTypeId: capability, columnTypeId: application, rowTree: { relationshipTypeId: broader, parentIsSource: true } } }), 201).id as string;
  // The heaviest case: every application in a tree, by a relationship dense enough to put most of them beneath a few.
  const largeTree = { relationshipTypeId: integrates, parentIsSource: true };
  const large = ok(await s.architect.post(`${s.W}/diagrams`, { name: 'Large tree', diagramTypeId: matrixType, matrix: { rowTypeId: application, columnTypeId: capability, rowTree: largeTree } }), 201).id as string;
  const largeRead = ok(await s.viewer.get(`${s.W}/diagrams/${large}/matrix`));
  console.log(`Large tree: ${largeRead.rows.total} top rows of ${largeRead.rows.levels} levels, ${largeRead.gathered.reduce((n: number, g: any) => n + g.count, 0)} relationships gathered on its first page`);
  const rolled = ok(await s.viewer.get(`${s.W}/diagrams/${rolledUp}/matrix`));
  console.log(`Rolled-up matrix: ${rolled.rows.total} rows of ${rolled.rows.levels} levels, ${rolled.gathered.reduce((n: number, g: any) => n + g.count, 0)} relationships gathered on its first page`);

  const q = (body: object) => s.viewer.post(`${s.W}/objects/query`, body);
  const checks: [string, () => Promise<{ status: number }>][] = [
    ['Catalogue: first page of a type', () => q({ objectTypeId: application, limit: 100 })],
    ['Catalogue: page 500', () => q({ objectTypeId: application, limit: 100, offset: 50000 })],
    ['Catalogue: filter by status', () => q({ objectTypeId: application, statusIds: [live], limit: 100 })],
    ['Catalogue: filter by attribute', () => q({ objectTypeId: application, attributes: [{ key: 'criticality', op: 'eq', value: 'High' }], limit: 100 })],
    ['Catalogue: number above a value', () => q({ objectTypeId: application, attributes: [{ key: 'cost', op: 'gt', value: 900 }], limit: 100 })],
    ['Catalogue: sort by attribute', () => q({ objectTypeId: application, sort: 'attr:cost', dir: 'desc', limit: 100 })],
    ['Catalogue: sort by status', () => q({ objectTypeId: application, sort: 'status', limit: 100 })],
    ['Catalogue: has a relationship', () => q({ objectTypeId: application, related: { relationshipTypeId: runsOn, direction: 'any' }, limit: 100 })],
    ['Catalogue: connected to nothing', () => q({ related: { direction: 'any', none: true }, limit: 100 })],
    ['Catalogue: all types, by name', () => q({ limit: 100 })],
    ['Catalogue: search', () => q({ q: 'ledger', limit: 100 })],
    ['Catalogue: tree top level', () => q({ objectTypeId: capability, parentId: 'root', limit: 100 })],
    ['Relationships: first page', () => s.viewer.post(`${s.W}/relationships/query`, { limit: 100 })],
    ['Relationships: one type', () => s.viewer.post(`${s.W}/relationships/query`, { relationshipTypeId: runsOn, limit: 100 })],
    ['Relationships: from a type', () => s.viewer.post(`${s.W}/relationships/query`, { sourceTypeId: application, targetTypeId: technology, limit: 100 })],
    ['Relationships: by object name', () => s.viewer.post(`${s.W}/relationships/query`, { q: 'Technology 77', limit: 100 })],
    ['Search: common word', () => s.viewer.get(`${s.W}/search?q=system`)],
    ['Search: rare word', () => s.viewer.get(`${s.W}/search?q=APP-4242`)],
    ['Overview', () => s.viewer.get(`${s.W}/overview`)],
    ['Object page: ordinary object', () => s.viewer.get(`${s.W}/objects/${ordinary}`)],
    ['Dependencies: ordinary object', () => s.viewer.get(`${s.W}/objects/${ordinary}/dependencies`)],
    ['Dependencies: hub of 5,000', () => s.viewer.get(`${s.W}/objects/${hubId}/dependencies`)],
    ['Impact: 2 hops', () => s.viewer.post(`${s.W}/objects/${ordinary}/reach`, { hops: 2 })],
    ['Impact: 6 hops, stops at 5,000', () => s.viewer.post(`${s.W}/objects/${hubId}/reach`, { hops: 6 })],
    ['Roll-up: top capability', () => s.viewer.get(`${s.W}/objects/${topCap}/rollup`)],
    ['Explorer: neighbours of the hub', () => s.viewer.get(`${s.W}/objects/${hubId}/neighbours`)],
    ['Diagram: open with 500 objects', () => s.viewer.get(`${s.W}/diagrams/${diagram}`)],
    ['Matrix: first page', () => s.viewer.get(`${s.W}/diagrams/${matrix}/matrix`)],
    ['Matrix: hierarchy, closed', () => s.viewer.get(`${s.W}/diagrams/${rolledUp}/matrix`)],
    ['Matrix: hierarchy, all open', () => s.viewer.post(`${s.W}/diagrams/${rolledUp}/matrix`, { rowExpansion: { depth: 100 } })],
    ['Matrix: 60,000 objects in a tree', () => s.viewer.get(`${s.W}/diagrams/${large}/matrix`)],
    ['Matrix: one gathered cell', () => s.viewer.post(`${s.W}/diagrams/${rolledUp}/matrix/cell`, { rowId: rolled.rows.items[0].id, columnId: rolled.columns.items[0].id, rowCollapsed: true, columnCollapsed: false })],
    ['Duplicate check while typing', () => s.viewer.get(`${s.W}/objects/duplicates?objectTypeId=${application}&name=Billing%20system%200`)],
    ['Create one object', () => s.architect.post(`${s.W}/objects`, { objectTypeId: technology, name: `New ${randomUUID()}` })],
    ['Create one relationship', async () => s.architect.post(`${s.W}/relationships`, { relationshipTypeId: runsOn, sourceId: ordinary, targetId: ok(await s.architect.post(`${s.W}/objects`, { objectTypeId: technology, name: `New ${randomUUID()}` }), 201).id })],
  ];
  console.log(`\n| What | Median | 95th percentile |\n| --- | --- | --- |`);
  for (const [label, call] of checks) {
    const times: number[] = [];
    for (let i = 0; i < 12; i++) {
      const at = performance.now();
      const r = await call();
      if (r.status >= 300) throw new Error(`${label}: ${r.status} ${JSON.stringify((r as { body?: unknown }).body)}`);
      times.push(performance.now() - at);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
    const median = times[Math.floor(times.length / 2)]!;
    console.log(`| ${label} | ${Math.round(median)} ms | ${Math.round(p95)} ms${p95 > BUDGET_MS ? ' over budget' : ''} |`);
    if (p95 > BUDGET_MS) failures.push(`${label}: ${Math.round(p95)} ms at the 95th percentile`);
  }

  // ---- Bulk work on the estate
  const timed = async (label: string, call: () => Promise<unknown>) => {
    const done = clock();
    await call();
    console.log(`${label}: ${done().toFixed(1)} s`);
  };
  console.log('');
  const read = async (url: string) => {
    const res = await t.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer scale-viewer' } });
    if (res.statusCode !== 200) throw new Error(`${url}: ${res.statusCode}`);
    return res;
  };
  let exported = '';
  await timed('Export the whole workspace as JSON', async () => { exported = (await read(`${s.W}/export`)).body; });
  console.log(`  ${(exported.length / 1024 / 1024).toFixed(0)} MB`);
  await timed('Export applications as CSV', () => read(`${s.W}/objects/export.csv?objectTypeId=${application}`));
  await timed('Export relationships as CSV', () => read(`${s.W}/relationships/export.csv`));
  await timed('Bulk edit 1,000 objects', async () => {
    const ids = ok(await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: application, limit: 500 })).items.map((o: any) => o.id);
    const more = ok(await s.viewer.post(`${s.W}/objects/query`, { objectTypeId: application, limit: 500, offset: 500 })).items.map((o: any) => o.id);
    ok(await s.architect.post(`${s.W}/objects/bulk`, { ids: [...ids, ...more], statusName: 'Retired' }));
  });
  const job2 = await upload(exported);
  const second = await run(false, 'id', job2);
  console.log(`Re-import its own export by id: ${second.seconds.toFixed(1)} s`, second.report.objects, second.report.relationships);
  if (second.report.objects.created !== 0 || second.report.relationships.created !== 0 || second.report.objects.rejected !== 0) failures.push('Re-importing an export created or rejected something');

  const { rows: [sizes] } = await t.pool.query(
    `SELECT pg_size_pretty(pg_database_size(current_database())) AS database`,
  );
  console.log(`Database size: ${sizes.database}`);
  const delivered = clock();
  let sent = 0;
  while (sent < 5000) sent += await publishBatch(t.workerPool, async () => undefined);
  console.log(`Event outbox: ${Math.round(sent / delivered())} events a second through the publisher, not counting the broker`);
  const resetting = clock();
  ok(await s.admin.post(`/api/orgs/${s.org}/reset`, { confirmName: 'scale-Org' }), 204);
  console.log(`Reset the organisation to empty: ${resetting().toFixed(1)} s`);
} finally {
  await t.stop();
}

if (failures.length) {
  console.error(`\nFAILED:\n${failures.map((f) => `- ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('\nAll within budget.');
