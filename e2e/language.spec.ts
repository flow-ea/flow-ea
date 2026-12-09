import { expect, test, type Browser, type Page } from '@playwright/test';
import { seed, WEB, type Seed } from './helpers';

/**
 * The interface in each language (19.1 to 19.5). The Viewer's language is changed here, so it is set back
 * to none before and after, and the spec seeds its own organisation.
 */

let s: Seed;
let diagram = '';

test.beforeAll(async () => {
  s = await seed();
  await s.viewer.patch('/me', { language: null });
  const crm = (await s.admin.post(`${s.W}/objects`, { objectTypeId: s.types.application, name: 'CRM' })).id;
  diagram = (await s.admin.post(`${s.W}/diagrams`, { name: 'Estate', diagramTypeId: s.landscape })).id;
  await s.admin.post(`${s.W}/diagrams/${diagram}/ops`, { ops: [{ op: 'place_object', objectId: crm, x: 0, y: 0 }] });
});

test.afterAll(async () => {
  await s.viewer.patch('/me', { language: null });
});

/** Signs in on a new device, whatever language it then opens in, and records any text missing from the files. */
async function signInAs(browser: Browser, username: string, locale = 'en-GB'): Promise<{ page: Page; missing: string[] }> {
  const context = await browser.newContext({ locale, viewport: { width: 1440, height: 900 } });
  await context.addInitScript(([org, ws]) => {
    localStorage.setItem('flow-ea.org', org!);
    localStorage.setItem('flow-ea.workspace', ws!);
  }, [s.org, s.ws]);
  const page = await context.newPage();
  const missing: string[] = [];
  page.on('console', (m) => { if (m.text().startsWith('Missing translation')) missing.push(m.text()); });
  await page.goto(`${WEB}/overview`);
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(`${username}-dev`);
  await page.locator('[type="submit"]').click();
  await expect(page.locator('header.topbar')).toBeVisible();
  return { page, missing };
}

test('19.1, 19.2: a chosen language applies at once and follows the person to another device', async ({ browser }) => {
  const first = await signInAs(browser, 'viewer');
  const nav = first.page.getByRole('navigation').first();
  await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible();
  await first.page.getByLabel('Language').selectOption('pl');
  await expect(nav.getByRole('link', { name: 'Ustawienia' })).toBeVisible();
  await expect(first.page.locator('html')).toHaveAttribute('lang', 'pl');
  // The language list names each language in itself.
  await expect(first.page.getByLabel('Język').locator('option')).toHaveText(['English', 'Français', 'Polski']);

  // Another device, whose browser prefers English, opens in Polish without choosing.
  const second = await signInAs(browser, 'viewer', 'en-US');
  await expect(second.page.getByRole('navigation').first().getByRole('link', { name: 'Ustawienia' })).toBeVisible();
  await second.page.getByRole('navigation').first().getByRole('link', { name: 'Diagramy', exact: true }).click();
  await expect(second.page.getByRole('heading', { name: 'Diagramy', exact: true })).toBeVisible();

  // Changing it back is kept too.
  await second.page.getByLabel('Język').selectOption('en');
  await expect(second.page.getByRole('navigation').first().getByRole('link', { name: 'Settings' })).toBeVisible();
  expect((await s.viewer.get('/me')).user.language).toBe('en');
  expect([...first.missing, ...second.missing]).toEqual([]);
  await first.page.context().close();
  await second.page.context().close();
});

test('19.3, 19.4: with no choice the browser decides, and the metamodel and names stay as written', async ({ browser }) => {
  await s.viewer.patch('/me', { language: null });
  const { page, missing } = await signInAs(browser, 'viewer', 'fr-FR');
  await expect(page.getByRole('navigation').first().getByRole('link', { name: 'Paramètres' })).toBeVisible();
  await page.getByRole('navigation').first().getByRole('link', { name: 'Catalogue' }).click();
  // The type and the object are named as the Administrator and the modeller wrote them.
  await expect(page.getByRole('link', { name: 'CRM' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Types d’objets' }).getByText('Application', { exact: true })).toBeVisible();
  // Every main page opens without text missing from the files.
  for (const path of ['/overview', '/diagrams', '/relationships', '/explore', '/settings', '/settings/metamodel', `/diagrams/${diagram}`]) {
    await page.goto(`${WEB}${path}`);
    await expect(page.locator('#root')).not.toBeEmpty();
  }
  await expect(page.getByRole('button', { name: 'Ajuster à l’écran' })).toBeVisible();
  expect(missing).toEqual([]);
  await page.context().close();
});

test('19.3: a share link follows the viewer\'s browser, not the sharer\'s language', async ({ browser }) => {
  await s.architect.patch('/me', { language: 'fr' });
  try {
    const { token } = await s.architect.post(`${s.W}/diagrams/${diagram}/share-links`, { limitToDiagram: true });
    for (const [locale, fit] of [['pl-PL', 'Dopasuj do ekranu'], ['de-DE', 'Fit to screen']] as const) {
      const visitor = await (await browser.newContext({ locale })).newPage();
      await visitor.goto(`${WEB}/s/${token}`);
      await expect(visitor.getByRole('button', { name: fit })).toBeVisible();
      await visitor.context().close();
    }
  } finally {
    await s.architect.patch('/me', { language: null });
  }
});
