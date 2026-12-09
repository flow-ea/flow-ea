import { expect, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

export const WEB = process.env.WEB_URL ?? 'http://localhost:8080';
const KC = process.env.KEYCLOAK_URL ?? 'http://localhost:8180';

export async function token(username: string): Promise<string> {
  const res = await fetch(`${KC}/realms/flow-ea/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'password', client_id: 'flow-ea-web', username, password: `${username}-dev`, scope: 'openid' }),
  });
  if (!res.ok) throw new Error(`Login failed for ${username}: ${res.status}`);
  return (await res.json()).access_token;
}

export function apiFor(bearer: string) {
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(`${WEB}/api${url}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    const parsed = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text}`);
    return parsed;
  };
  return {
    get: (url: string) => call('GET', url),
    post: (url: string, body: unknown = {}) => call('POST', url, body),
    patch: (url: string, body: unknown) => call('PATCH', url, body),
    put: (url: string, body: unknown) => call('PUT', url, body),
    del: (url: string) => call('DELETE', url),
  };
}

/** A copy of a model from flow-ea/flow-models (packages/shared/fixtures), as a file to import. */
export const modelFile = (name: 'enterprise-basics' | 'leanix-v4') => readFileSync(new URL(`../packages/shared/fixtures/${name}.json`, import.meta.url), 'utf8');

/** Imports a model from flow-models into an organisation, as an Administrator would. */
export const importModel = (client: ReturnType<typeof apiFor>, org: string, name: 'enterprise-basics' | 'leanix-v4') =>
  client.post(`/orgs/${org}/metamodel/import`, { format: 'json', content: modelFile(name) });

/** A new organisation on the running stack, with a metamodel and all three roles. */
export async function seed() {
  const admin = apiFor(await token('admin'));
  const architect = apiFor(await token('architect'));
  const viewer = apiFor(await token('viewer'));
  await architect.get('/me');
  await viewer.get('/me');
  const org = (await admin.post('/orgs', { name: `E2E ${Date.now()}` })).id as string;
  const O = `/orgs/${org}`;
  await admin.post(`${O}/members`, { email: 'architect@example.com', roles: ['architect'] });
  await admin.post(`${O}/members`, { email: 'viewer@example.com', roles: ['viewer'] });
  const ws = (await admin.post(`${O}/workspaces`, { name: 'Main' })).id as string;
  const M = `${O}/metamodel`;
  const W = `${O}/workspaces/${ws}`;
  const type = async (name: string, colour: string, extra = {}) =>
    (await admin.post(`${M}/object-types`, { name, pluralName: `${name}s`, colour, ...extra })).id as string;
  const organisation = await type('Organisation', '#7c3aed', { icon: 'building' });
  const application = await type('Application', '#2563eb', { icon: 'app' });
  const technology = await type('Technology', '#0d9488', { icon: 'cpu', shape: 'hexagon' });
  const rel = async (name: string, inverseName: string, sourceTypeId: string, targetTypeId: string, extra = {}) =>
    (await admin.post(`${M}/relationship-types`, { name, inverseName, sourceTypeId, targetTypeId, ...extra })).id as string;
  const uses = await rel('uses', 'is used by', organisation, application);
  const runsOn = await rel('runs on', 'hosts', application, technology, { lineStyle: 'dashed' });
  const integrates = await rel('integrates with', 'integrates with', application, application, { direction: 'bidirectional' });
  await admin.post(`${M}/object-types/${application}/statuses`, { name: 'Proposed', colour: '#6b7280' });
  await admin.post(`${M}/object-types/${application}/statuses`, { name: 'Live', colour: '#16a34a' });
  await admin.post(`${M}/object-types/${application}/attributes`, { name: 'Criticality', type: 'single_select', options: ['Low', 'High'], defaultValue: 'Low' });
  const landscape = (await admin.post(`${M}/diagram-types`, {
    name: 'Landscape', defaultLayout: 'layered', objectTypeIds: [organisation, application, technology],
  })).id as string;
  return { admin, architect, viewer, org, ws, M, W, types: { organisation, application, technology }, rels: { uses, runsOn, integrates }, landscape };
}
export type Seed = Awaited<ReturnType<typeof seed>>;

/** A signed-in page in a clean browser profile, with this test's organisation selected. */
export async function signIn(browser: Browser, username: string, s: Seed): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(([org, ws]) => {
    localStorage.setItem('flow-ea.org', org!);
    localStorage.setItem('flow-ea.workspace', ws!);
  }, [s.org, s.ws]);
  const page = await context.newPage();
  await page.goto(`${WEB}/diagrams`);
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(`${username}-dev`);
  await page.locator('[type="submit"]').click();
  await expect(page.getByRole('heading', { name: 'Diagrams' })).toBeVisible();
  return page;
}

/** Adds existing objects through the palette's Add existing dialog, finding each by its name (3.4). */
export async function addExisting(page: Page, ...names: string[]) {
  await page.getByRole('complementary', { name: 'Palette' }).getByRole('button', { name: 'Add existing…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add existing objects' });
  for (const name of names) {
    await dialog.getByRole('searchbox').fill(name);
    await dialog.getByLabel(`Select ${name}`, { exact: true }).check();
  }
  await dialog.getByRole('button', { name: `Add ${names.length} to diagram` }).click();
  await expect(dialog).toHaveCount(0);
}

export const card = (page: Page, name: string) => page.locator('.react-flow__node').filter({ hasText: name });

export async function saved(page: Page) {
  await expect(page.locator('.save-state')).toHaveText('All changes saved');
}

/** Drags a card by its centre using a real mouse. */
export async function dragBy(page: Page, name: string, dx: number, dy: number) {
  const box = (await card(page, name).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // A drag starts from where the pointer is once it has begun to move, so begin with a small step, as a hand does.
  await page.mouse.move(x + 2, y);
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}
