import { expect, test, type Page } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

/** The announcement shown on signing in (15.10). The spec seeds its own organisation, so no other spec sees it. */

let s: Seed;

/** Nothing is shown once the announcement has loaded, so absence is checked only after that. */
async function noDialog(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test.beforeAll(async () => { s = await seed(); });

test('15.10: an Administrator writes an announcement, and everyone sees it once each sign-in and again when it changes', async ({ browser }) => {
  const admin = await signIn(browser, 'admin', s);
  await noDialog(admin);
  await admin.goto(`${WEB}/settings`);
  const panel = admin.locator('section.panel').filter({ has: admin.getByRole('heading', { name: 'Announcement' }) });
  await panel.locator('textarea').fill('**Maintenance** on *Friday*. See [the plan](https://example.com/plan).');
  await panel.getByLabel('Show the announcement when people sign in').check();

  // The preview shows it styled, as people will see it.
  await panel.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = admin.getByRole('dialog', { name: 'Announcement' });
  await expect(preview.locator('strong')).toHaveText('Maintenance');
  await expect(preview.locator('em')).toHaveText('Friday');
  await preview.getByRole('button', { name: 'OK' }).click();
  await expect(preview).toHaveCount(0);

  await panel.getByRole('button', { name: 'Save announcement' }).click();
  await expect(panel.getByRole('status')).toHaveText('Saved. Everyone sees it when they next sign in.');
  // The Administrator who saved it has seen it already.
  await admin.reload();
  await expect(admin.getByRole('heading', { name: 'Announcement' })).toBeVisible();
  await noDialog(admin);

  const viewer = await signIn(browser, 'viewer', s);
  const shown = viewer.getByRole('dialog', { name: 'Announcement' });
  await expect(shown.locator('strong')).toHaveText('Maintenance');
  await expect(shown.getByRole('link', { name: 'the plan' })).toHaveAttribute('href', 'https://example.com/plan');
  await shown.getByRole('button', { name: 'OK' }).click();
  await expect(shown).toHaveCount(0);

  // Once dismissed, it stays away for the rest of this sign-in.
  await viewer.reload();
  await expect(viewer.getByRole('heading', { name: 'Diagrams' })).toBeVisible();
  await noDialog(viewer);

  // Changing it shows it again.
  await s.admin.put(`/orgs/${s.org}/announcement`, { enabled: true, text: 'Maintenance moved to Saturday.' });
  await viewer.reload();
  await expect(viewer.getByRole('dialog', { name: 'Announcement' })).toContainText('Maintenance moved to Saturday.');
  await viewer.keyboard.press('Escape');
  await expect(viewer.getByRole('dialog')).toHaveCount(0);

  // Turned off, nobody sees it on signing in.
  await s.admin.put(`/orgs/${s.org}/announcement`, { enabled: false, text: 'Maintenance moved to Saturday.' });
  const architect = await signIn(browser, 'architect', s);
  await expect(architect.getByRole('heading', { name: 'Diagrams' })).toBeVisible();
  await noDialog(architect);
});
