import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INDEX_CACHE_MS, modelLibrary } from '../src/modelLibrary.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

const BASE = 'https://models.example/flow-models/main/';
const fixture = (name: string) => readFileSync(new URL(`../../../packages/shared/fixtures/${name}.json`, import.meta.url), 'utf8');
const entry = (name: string, extra: Record<string, unknown> = {}) => ({
  name, title: name === 'leanix-v4' ? 'LeanIX v4' : 'Enterprise basics', summary: `About ${name}`, file: `models/${name}/model.json`, format: 'json',
  readme: `models/${name}/README.md`, schemaVersion: 1, objectTypes: 1, relationshipTypes: 2, diagramTypes: 3, ...extra,
});
const INDEX = {
  indexVersion: 1,
  models: [
    entry('enterprise-basics'),
    entry('leanix-v4'),
    // Left out: a format this Flow cannot read, a file outside the model's folder, a bad name and a repeat.
    entry('from-the-future', { schemaVersion: 2, file: 'models/from-the-future/model.json' }),
    { ...entry('elsewhere'), file: '../../secrets/model.json' },
    { ...entry('enterprise-basics'), name: 'Not A Name', file: 'models/Not A Name/model.json' },
    entry('enterprise-basics', { title: 'Again' }),
  ],
};

/** A stand-in for the library's host, which records what was asked for. */
function fakeHost(files: Record<string, string | (() => Response)>) {
  const asked: string[] = [];
  const fetchFn = (async (input: URL | string) => {
    const url = String(input);
    asked.push(url);
    const f = files[url.slice(BASE.length)];
    if (f === undefined) return new Response('Not found', { status: 404 });
    return typeof f === 'function' ? f() : new Response(f);
  }) as typeof fetch;
  return { fetchFn, asked };
}
const library = () => fakeHost({
  'index.json': JSON.stringify(INDEX),
  'models/enterprise-basics/model.json': fixture('enterprise-basics'),
  'models/leanix-v4/model.json': fixture('leanix-v4'),
});

describe('1.26: the model library', () => {
  it('lists what the index offers this Flow, and leaves out what it cannot use', async () => {
    const lib = modelLibrary(BASE, library().fetchFn);
    expect(await lib.list()).toEqual([
      { name: 'enterprise-basics', title: 'Enterprise basics', summary: 'About enterprise-basics', objectTypes: 1, relationshipTypes: 2, diagramTypes: 3 },
      { name: 'leanix-v4', title: 'LeanIX v4', summary: 'About leanix-v4', objectTypes: 1, relationshipTypes: 2, diagramTypes: 3 },
    ]);
  });

  it('reads only files the index names, and keeps the index for a while', async () => {
    let clock = 0;
    const host = library();
    const lib = modelLibrary(BASE, host.fetchFn, () => clock);
    expect(await lib.file('leanix-v4')).toEqual({ name: 'leanix-v4', title: 'LeanIX v4', format: 'json', content: fixture('leanix-v4') });
    await expect(lib.file('elsewhere')).rejects.toMatchObject({ status: 404 });
    await expect(lib.file('from-the-future')).rejects.toMatchObject({ status: 404 });
    await lib.list();
    expect(host.asked.filter((u) => u.endsWith('index.json'))).toHaveLength(1);
    clock += INDEX_CACHE_MS;
    await lib.list();
    expect(host.asked.filter((u) => u.endsWith('index.json'))).toHaveLength(2);
    expect(host.asked.every((u) => u.startsWith(BASE))).toBe(true);
  });

  it('says why it cannot be read', async () => {
    const down = modelLibrary(BASE, (async () => { throw new TypeError('fetch failed'); }) as typeof fetch);
    await expect(down.list()).rejects.toMatchObject({ status: 502, message: 'The model library could not be read: it could not be reached. You can still import a file' });
    await expect(modelLibrary(BASE, fakeHost({}).fetchFn).list()).rejects.toThrow('it answered 404 for index.json');
    await expect(modelLibrary(BASE, fakeHost({ 'index.json': 'not json' }).fetchFn).list()).rejects.toThrow('not valid JSON');
    await expect(modelLibrary(BASE, fakeHost({ 'index.json': '{"indexVersion":2,"models":[]}' }).fetchFn).list()).rejects.toThrow('not a model index');
    const huge = fakeHost({ 'index.json': () => new Response('x'.repeat(1024 * 1024 + 1)) });
    await expect(modelLibrary(BASE, huge.fetchFn).list()).rejects.toThrow('index.json is too large');
    expect(() => modelLibrary('file:///etc/')).toThrow('http or https');
  });
});

describe('1.26: importing from the model library', () => {
  let t: TestApp;
  let off: TestApp;
  beforeAll(async () => {
    t = await startTestApp({ modelLibrary: modelLibrary(BASE, library().fetchFn) });
    off = await startTestApp();
  });
  afterAll(async () => { await t.stop(); await off.stop(); });

  it('lists the models to an Administrator, whose file previews and imports as an upload does', async () => {
    const s = await seedOrg(t, 'lib-');
    const list = ok(await s.admin.get(`${s.M}/library`));
    expect(list.enabled).toBe(true);
    expect(list.models.map((m: { name: string }) => m.name)).toEqual(['enterprise-basics', 'leanix-v4']);
    expect((await s.architect.get(`${s.M}/library`)).status).toBe(403);
    expect((await s.architect.get(`${s.M}/library/leanix-v4`)).status).toBe(403);
    expect((await s.admin.get(`${s.M}/library/nothing-here`)).status).toBe(404);

    const file = ok(await s.admin.get(`${s.M}/library/enterprise-basics`));
    expect(file).toMatchObject({ name: 'enterprise-basics', title: 'Enterprise basics', format: 'json' });
    const preview = ok(await s.admin.post(`${s.M}/import/preview`, { format: file.format, content: file.content }));
    expect(preview.problem).toBeNull();
    expect(preview.changes.filter((c: { kind: string }) => c.kind === 'objectType')).toHaveLength(3);
    ok(await s.admin.post(`${s.M}/import`, { format: file.format, content: file.content }), 201);
    expect(ok(await s.admin.get(s.M)).objectTypes.map((x: { name: string }) => x.name)).toEqual(['Application', 'Business Capability', 'Technology']);
  });

  it('is turned off by the deployment, leaving the upload', async () => {
    const s = await seedOrg(off, 'liboff-');
    expect(ok(await s.admin.get(`${s.M}/library`))).toEqual({ enabled: false, models: [] });
    expect((await s.admin.get(`${s.M}/library/enterprise-basics`)).status).toBe(404);
  });
});
