import { expect, test } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

/** Adding people with a one-time password, and removing them (15.11, 15.12, 15.17). The spec seeds its own organisation. */

let s: Seed;
test.beforeAll(async () => { s = await seed(); });

test('15.11, 15.12 and 15.17: an Administrator adds someone, who signs in with a one-time password, chooses their own, and is removed', async ({ browser }) => {
  const email = `member-${Date.now()}@example.com`;
  const admin = await signIn(browser, 'admin', s);
  await admin.goto(`${WEB}/settings/members`);
  const panel = admin.locator('section.panel').filter({ has: admin.getByRole('heading', { name: 'Members' }) });
  await panel.getByLabel('Email').fill(email);
  await panel.getByLabel('First name').fill('Morgan');
  await panel.getByLabel('Last name').fill('Lee');
  // 10.8: someone can hold several roles, and always holds one.
  const roles = panel.locator('form').getByRole('group', { name: 'Roles' });
  await roles.getByLabel('Viewer').check();
  await roles.getByLabel('Architect').uncheck();
  await panel.getByRole('button', { name: 'Add member' }).click();

  const shown = admin.getByRole('dialog', { name: `One-time password for ${email}` });
  await expect(shown).toContainText('Added as Morgan Lee.');
  const password = (await shown.getByTestId('one-time-password').textContent())!;
  expect(password).toMatch(/^[\w]{4}(-[\w]{4}){3}$/);
  await shown.getByRole('button', { name: 'Done' }).click();
  await expect(shown).toHaveCount(0);
  const row = panel.getByRole('row').filter({ hasText: email });
  await expect(row).toContainText('Morgan Lee (not signed in yet)');

  // 15.12: the one-time password works once, and they choose their own before going further.
  const context = await browser.newContext();
  await context.addInitScript(([org, ws]) => {
    localStorage.setItem('flow-ea.org', org!);
    localStorage.setItem('flow-ea.workspace', ws!);
  }, [s.org, s.ws]);
  const person = await context.newPage();
  await person.goto(`${WEB}/diagrams`);
  await person.locator('input[name="username"]').fill(email);
  await person.locator('input[name="password"]').fill(password);
  await person.locator('[type="submit"]').click();
  await person.locator('input[name="password-new"]').fill('Morgan-own-password-1');
  await person.locator('input[name="password-confirm"]').fill('Morgan-own-password-1');
  await person.locator('[type="submit"]').click();
  await expect(person.getByRole('heading', { name: 'Diagrams' })).toBeVisible();
  await expect(person.locator('.who')).toHaveText('Morgan Lee · Viewer');

  await admin.reload();
  await expect(row).toContainText('Morgan Lee');
  await expect(row).not.toContainText('not signed in yet');

  // 15.17: removing them disables their account, so they cannot sign in again.
  await row.getByRole('button', { name: 'Remove' }).click();
  const confirm = admin.getByRole('dialog', { name: 'Remove Morgan Lee?' });
  await confirm.getByRole('button', { name: 'Remove member' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(row).toHaveCount(0);

  const again = await (await browser.newContext()).newPage();
  await again.goto(`${WEB}/diagrams`);
  await again.locator('input[name="username"]').fill(email);
  await again.locator('input[name="password"]').fill('Morgan-own-password-1');
  await again.locator('[type="submit"]').click();
  await expect(again.getByText(/disabled/i)).toBeVisible();
});
