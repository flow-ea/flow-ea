import { expect, test } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

/** The documentation site at /docs (16.6), served by the web container beside the app. */

let s: Seed;

test.beforeAll(async () => { s = await seed(); });

test('16.6: the documentation is public, searchable, and has its own 404 rather than the app', async ({ page }) => {
  await page.goto(`${WEB}/docs/`);
  await expect(page.getByRole('heading', { name: 'Flow documentation' })).toBeVisible();
  await page.getByRole('link', { name: 'Running Flow' }).first().click();
  await expect(page).toHaveURL(/\/docs\/operations\/install\/$/);
  await expect(page.getByRole('heading', { name: 'Install', level: 1 })).toBeVisible();

  // Search is built into the static site.
  await page.getByRole('button', { name: 'Search' }).first().click();
  await page.getByRole('dialog').getByPlaceholder('Search').fill('backup');
  await expect(page.getByRole('dialog').getByRole('link', { name: /Back up/ }).first()).toBeVisible();

  const missing = await page.goto(`${WEB}/docs/no-such-page/`);
  expect(missing?.status()).toBe(404);
  await expect(page.locator('#root')).toHaveCount(0);

  const schema = await page.request.get(`${WEB}/docs/metamodel.schema.json`);
  expect(schema.ok()).toBe(true);
  expect((await schema.json()).title).toBe('Flow metamodel');
});

test('16.6: the documentation follows the theme and offers French and Polish', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${WEB}/docs/user-guide/diagrams/`);
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sl-color-accent').trim());
  expect(await accent()).toBe('#7ea6ff');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  expect(await accent()).toBe('#2456c9');

  await page.goto(`${WEB}/docs/fr/user-guide/diagrams/`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.goto(`${WEB}/docs/pl/`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
});

test('16.6: Help opens the page about what is on screen, in a new tab', async ({ browser }) => {
  const viewer = await signIn(browser, 'viewer', s);
  await viewer.goto(`${WEB}/objects`);
  const [docs] = await Promise.all([
    viewer.context().waitForEvent('page'),
    viewer.getByRole('banner').getByRole('link', { name: 'Help' }).click(),
  ]);
  await expect(docs).toHaveURL(/\/docs\/user-guide\/objects\/#the-catalogue$/);
  await expect(docs.getByRole('heading', { name: 'The Catalogue' })).toBeVisible();
  // The app is still where it was.
  await expect(viewer).toHaveURL(/\/objects$/);
});
