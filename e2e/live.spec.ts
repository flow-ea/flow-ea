import { expect, test, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { card, dragBy, saved, seed, signIn, WEB, type Seed } from './helpers';

let s: Seed;
test.beforeAll(async () => { s = await seed(); });

const newDiagram = async (name: string) => (await s.architect.post(`${s.W}/diagrams`, { name, diagramTypeId: s.landscape })).id as string;
const object = async (objectTypeId: string, name: string) => (await s.architect.post(`${s.W}/objects`, { objectTypeId, name })).id as string;
const place = (d: string, objectId: string, x: number, y: number) => s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId, x, y }] });
const positions = async (id: string) => {
  const full = await s.viewer.get(`${s.W}/diagrams/${id}`);
  return Object.fromEntries(full.elements.map((e: any) => [full.objects.find((o: any) => o.id === e.objectId).name, e])) as Record<string, any>;
};
/** Waits for the server to hold a card where the test expects. A move is saved shortly after the drag ends. */
const savedAt = (d: string, name: string, check: (e: { x: number; y: number }) => boolean) =>
  expect.poll(async () => check((await positions(d))[name]), { timeout: 3000 }).toBe(true);
const open = async (page: Page, d: string) => {
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow')).toBeVisible();
};

test('N4 exit: two people edit one diagram and see each other within a second, without overwriting', async ({ browser }) => {
  const d = await newDiagram('Together');
  const a = await object(s.types.application, 'Billing');
  const b = await object(s.types.application, 'Payroll');
  await place(d, a, 0, 0);
  await place(d, b, 400, 0);
  const architect = await signIn(browser, 'architect', s);
  const admin = await signIn(browser, 'admin', s);
  await open(architect, d);
  await open(admin, d);

  // Each sees the other is here.
  await expect(architect.locator('.live-person')).toHaveCount(1);
  await expect(admin.locator('.live-person')).toHaveCount(1);

  // Each moves a different card at the same time. Both moves land, and each sees the other's.
  await Promise.all([dragBy(architect, 'Billing', 0, 150), dragBy(admin, 'Payroll', 0, -150)]);
  await savedAt(d, 'Billing', (e) => e.y > 100);
  await savedAt(d, 'Payroll', (e) => e.y < -100);
  await saved(architect);
  await saved(admin);
  const shownAt = async (page: Page, name: string) => (await card(page, name).boundingBox())!.y;
  await expect.poll(async () => (await shownAt(admin, 'Billing')) - (await shownAt(admin, 'Payroll')), { timeout: 1000 }).toBeGreaterThan(250);
  await expect.poll(async () => (await shownAt(architect, 'Billing')) - (await shownAt(architect, 'Payroll')), { timeout: 1000 }).toBeGreaterThan(250);

  // A card placed by one appears for the other within a second.
  const c = await object(s.types.technology, 'Kafka');
  const started = Date.now();
  await place(d, c, 200, 300);
  await expect(card(admin, 'Kafka')).toBeVisible({ timeout: 1000 });
  expect(Date.now() - started).toBeLessThan(1000);

  // A cursor shows where the other person is pointing, with their name.
  const box = (await architect.locator('.react-flow__pane').boundingBox())!;
  await architect.mouse.move(box.x + 700, box.y + 500);
  await architect.mouse.move(box.x + 720, box.y + 520);
  await expect(admin.locator('.live-cursor')).toContainText('Archie', { timeout: 1000 });
  // And what they select is outlined in their colour.
  await card(architect, 'Kafka').click();
  await expect(admin.locator('.live-selection')).toHaveCount(1, { timeout: 1000 });

  // A rename elsewhere shows on the open diagram.
  await s.architect.patch(`${s.W}/objects/${c}`, { version: 1, name: 'Kafka cluster' });
  await expect(card(admin, 'Kafka cluster')).toBeVisible({ timeout: 2000 });
});

test('N4: the same card moved by two people ends where the later move put it, on both screens', async ({ browser }) => {
  const d = await newDiagram('Same card');
  const a = await object(s.types.application, 'Ledger');
  await place(d, a, 0, 0);
  const architect = await signIn(browser, 'architect', s);
  const admin = await signIn(browser, 'admin', s);
  await open(architect, d);
  await open(admin, d);
  await dragBy(architect, 'Ledger', 200, 0);
  await savedAt(d, 'Ledger', (e) => e.x > 100 && e.y === 0);
  // The admin's screen has caught up, so their drag starts from where the architect left the card.
  const xOn = async (page: Page) => (await card(page, 'Ledger').boundingBox())!.x;
  await expect.poll(async () => Math.abs((await xOn(architect)) - (await xOn(admin))), { timeout: 1000 }).toBeLessThan(2);
  await dragBy(admin, 'Ledger', 0, 200);
  // The later move wins, and it kept the earlier move's x because it started from it.
  await savedAt(d, 'Ledger', (e) => e.x > 100 && e.y > 100);
  const yOn = async (page: Page) => (await card(page, 'Ledger').boundingBox())!.y;
  await expect.poll(async () => Math.abs((await yOn(architect)) - (await yOn(admin))), { timeout: 1000 }).toBeLessThan(2);
});

test('11.1, 11.2 and 11.5: a share link opens read-only without signing in, stays live, and stops when sharing is off', async ({ browser }) => {
  const d = await newDiagram('Shared estate');
  const a = await object(s.types.application, 'Website');
  await place(d, a, 0, 0);
  const architect = await signIn(browser, 'architect', s);
  await open(architect, d);
  await card(architect, 'Website').click();

  await architect.getByRole('button', { name: 'Share' }).click();
  const dialog = architect.getByRole('dialog', { name: 'Share this diagram' });
  await expect(dialog.getByLabel('Limit to this diagram')).toBeChecked();
  await dialog.getByRole('button', { name: 'Create link' }).click();
  const link = await dialog.getByLabel('Share link').inputValue();
  expect(link).toMatch(new RegExp(`^${WEB}/s/[A-Za-z0-9_-]{43}$`));
  await expect(dialog.getByLabel('Embed code')).toHaveValue(new RegExp(`<iframe src="${link}\\?embed=1"`));
  await expect(dialog.getByText(/Made by/)).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // Someone with no account opens it: no sign-in page, the diagram, no editing or details.
  const visitor = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await visitor.goto(link);
  await expect(card(visitor, 'Website')).toBeVisible();
  await expect(visitor).toHaveURL(/\/s\/[A-Za-z0-9_-]+\/diagrams\//);
  await expect(visitor.locator('input[name="password"]')).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: 'Share' })).toHaveCount(0);
  // It opens with the sharer's selection.
  await expect(card(visitor, 'Website')).toHaveClass(/selected/);
  await card(visitor, 'Website').click();
  await expect(visitor.getByRole('button', { name: /details/i })).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await expect(visitor.getByLabel('Palette')).toHaveCount(0);

  // It stays live.
  const b = await object(s.types.technology, 'CDN');
  await place(d, b, 300, 0);
  await expect(card(visitor, 'CDN')).toBeVisible({ timeout: 1000 });

  // Embedding is allowed for share links, and nothing else.
  const shareHeaders = (await fetch(link)).headers.get('content-security-policy');
  expect(shareHeaders).toBe('frame-ancestors *');
  expect((await fetch(`${WEB}/diagrams`)).headers.get('content-security-policy')).toBe("frame-ancestors 'self'");

  // 11.5: an Administrator turns sharing off, and the open view says so; the link no longer opens.
  await s.admin.put(`/orgs/${s.org}/sharing`, { enabled: false });
  await expect(visitor.getByRole('alert')).toContainText('Sharing has been turned off');
  await visitor.reload();
  await expect(visitor.getByRole('heading', { name: 'This link does not work' })).toBeVisible();
  await s.admin.put(`/orgs/${s.org}/sharing`, { enabled: true });
  await visitor.reload();
  await expect(card(visitor, 'CDN')).toBeVisible();
});

test('11.6: a share link embeds in another site\'s page, and revoking it closes the view', async ({ browser }) => {
  const d = await newDiagram('Embedded');
  const a = await object(s.types.application, 'Intranet');
  await place(d, a, 0, 0);
  const made = await s.architect.post(`${s.W}/diagrams/${d}/share-links`, {});
  // A page on another origin, as Confluence or Notion would be. It is a real local server, because
  // browsers keep pages that are not local from framing local ones.
  const wiki = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><h1>Wiki</h1><iframe src="${WEB}/s/${made.token}?embed=1" width="900" height="600" style="border:0"></iframe>`);
  });
  await new Promise<void>((resolve) => wiki.listen(0, '127.0.0.1', resolve));
  const page = await (await browser.newContext()).newPage();
  await page.goto(`http://127.0.0.1:${(wiki.address() as AddressInfo).port}/`);
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('.react-flow__node').filter({ hasText: 'Intranet' })).toBeVisible();
  await s.architect.del(`${s.W}/share-links/${made.id}`);
  await expect(frame.getByRole('alert')).toContainText('revoked');
  wiki.close();
});
