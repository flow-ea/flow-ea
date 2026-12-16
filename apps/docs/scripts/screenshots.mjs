// Takes the documentation's screenshots (16.6) from a running trial (npm run trial), signed in as admin with the
// seeded Acme organisation, and writes them to src/assets/screenshots. Run it again after the interface changes:
//   npm run screenshots -w @flow-ea/docs [-- name ...]
// It only looks: it changes nothing, and it refuses an API that is not on the in-memory database, as the seed does.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const API = process.env.API_URL ?? 'http://localhost:3000';
const KC = process.env.KEYCLOAK_URL ?? 'http://localhost:8180';
const OUT = fileURLToPath(new URL('../src/assets/screenshots/', import.meta.url));
const only = process.argv.slice(2);

const health = await fetch(`${API}/api/health`).then((r) => r.json()).catch(() => null);
if (!health) throw new Error(`No API at ${API}. Start npm run trial first`);
if (!health.embedded) throw new Error(`The API at ${API} is not the trial's in-memory database, so no screenshots were taken`);

const token = await fetch(`${KC}/realms/flow-ea/protocol/openid-connect/token`, {
  method: 'POST',
  body: new URLSearchParams({ grant_type: 'password', client_id: 'flow-ea-web', username: 'admin', password: 'admin-dev', scope: 'openid' }),
}).then((r) => r.json()).then((j) => j.access_token);
const get = (path) => fetch(`${API}/api${path}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());

const org = (await get('/me')).organisations.find((o) => o.name === 'Acme');
if (!org) throw new Error('No Acme organisation. Start npm run trial, which adds it');
const O = `/orgs/${org.id}`;
const workspaces = await get(`${O}/workspaces`);
const editing = workspaces.find((w) => w.editing);
const W = `${O}/workspaces/${editing.id}`;
const diagrams = await get(`${W}/diagrams`);
const diagram = (name) => (diagrams.items ?? diagrams).find((d) => d.name === name).id;
const objects = await get(`${W}/objects?limit=100`);
const object = (name) => (objects.items ?? objects).find((o) => o.name === name).id;

/**
 * Each screenshot: the page it shows, what to wait for, and optionally what to do first, which part to keep and the window's size.
 * Names match the documentation page that uses them.
 */
const SHOTS = [
  { name: 'overview', path: '/overview' },
  { name: 'catalogue', path: '/objects' },
  { name: 'object-page', path: () => `/objects/${object('Customer Portal')}` },
  { name: 'relationships', path: '/relationships' },
  { name: 'diagrams', path: '/diagrams' },
  // With the details panel hidden, the diagram has the room to be read.
  { name: 'canvas', path: () => `/diagrams/${diagram('Acme application landscape')}`, wait: '.react-flow__node', prepare: hideDetails },
  { name: 'matrix', path: () => `/diagrams/${diagram('Acme application support')}`, wait: 'table.matrix td.gathered', viewport: { width: 1120, height: 540 } },
  {
    name: 'explore', path: '/explore', prepare: async (page) => {
      await page.getByPlaceholder('Find an object to start from').fill('Order Hub');
      await page.getByRole('button', { name: /^Order Hub/ }).click();
      await page.locator('.explorer-node', { hasText: 'Customer Portal' }).click();
      await page.getByRole('button', { name: 'Expand neighbours' }).click();
      await page.waitForLoadState('networkidle');
    },
  },
  { name: 'metamodel', path: '/settings/metamodel' },
  { name: 'settings', path: '/settings' },
];

async function hideDetails(page) {
  // The canvas remembers whether the panel is open, so it may already be hidden.
  const hide = page.getByRole('button', { name: 'Hide details' });
  if (await hide.count()) await hide.click();
  // Fits the view again to the room the panel leaves.
  await page.getByRole('button', { name: 'Fit to screen' }).click();
  await page.waitForTimeout(400);
}

const VIEWPORT = { width: 1440, height: 900 };
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, colorScheme: 'light', locale: 'en-GB' });
await context.addInitScript(([o, w]) => {
  localStorage.setItem('flow-ea.org', o);
  localStorage.setItem('flow-ea.workspace', w);
  localStorage.setItem('flow-ea.language', 'en');
  localStorage.setItem('flow-ea.theme', 'light');
}, [org.id, editing.id]);
const page = await context.newPage();

// Signs in once through Keycloak's page, as a person would.
await page.goto(`${WEB}/overview`);
await page.locator('input[name="username"]').fill('admin');
await page.locator('input[name="password"]').fill('admin-dev');
await page.locator('[type="submit"]').click();
await page.locator('header.topbar').waitFor();

for (const shot of SHOTS.filter((s) => !only.length || only.includes(s.name))) {
  await page.setViewportSize(shot.viewport ?? VIEWPORT);
  await page.goto(`${WEB}${typeof shot.path === 'function' ? shot.path() : shot.path}`);
  await page.waitForLoadState('networkidle');
  if (shot.wait) await page.locator(shot.wait).first().waitFor();
  if (shot.prepare) await shot.prepare(page);
  // Lets layout, fitting the view and fonts settle.
  await page.waitForTimeout(600);
  const target = shot.element ? page.locator(shot.element).first() : page;
  await target.screenshot({ path: `${OUT}${shot.name}.png`, animations: 'disabled', caret: 'hide' });
  console.log(`${shot.name}.png`);
}
await browser.close();
