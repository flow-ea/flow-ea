import { expect, test, type Page } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

/**
 * The root type (1.23 to 1.25), with types of its own so that the shared seed's types are untouched.
 */

let s: Seed;
const types = { system: '', service: '', team: '' };

test.beforeAll(async () => {
  s = await seed();
  const type = async (name: string, more = {}) => (await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...more })).id as string;
  types.system = await type('System');
  types.service = await type('Service', { parentTypeId: types.system });
  types.team = await type('Team');
  await s.admin.post(`${s.M}/object-types/${types.system}/attributes`, { name: 'Notes', type: 'text' });
  await s.architect.post(`${s.W}/objects`, { objectTypeId: types.service, name: 'Billing', attributes: { notes: 'Sends invoices' } });
});

const nav = (page: Page) => page.getByRole('navigation', { name: 'Metamodel' });
const fromRoot = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });

test('1.23 to 1.25: what every type has is defined once on the root, merged from the types, and switched off where it does not belong', async ({ browser }) => {
  const page = await signIn(browser, 'admin', s);
  await page.goto(`${WEB}/settings/metamodel#${types.team}`);
  await expect(page.getByRole('heading', { name: 'Team', exact: true })).toBeVisible();

  // The root sits above every type, and adding an attribute another type has offers to merge it.
  await nav(page).getByRole('link', { name: /^Object every type/ }).click();
  await expect(page.getByRole('heading', { name: 'Object', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add attribute' }).click();
  await page.getByLabel('Attribute name').fill('Notes');
  await page.getByRole('button', { name: 'Add attribute' }).click();
  const merge = page.getByRole('status').filter({ hasText: 'already have an attribute called Notes' });
  await expect(merge).toContainText('System: Text, with 1 value');
  await page.getByRole('button', { name: 'Merge and add' }).click();
  await expect(page.getByRole('cell', { name: 'Notes', exact: true })).toBeVisible();

  // Every type now inherits it, the subtype's object keeping its value.
  await nav(page).getByRole('link', { name: 'Team' }).click();
  await expect(page.getByRole('cell', { name: 'Notes · from Object' })).toBeVisible();
  await expect(fromRoot(page, 'Notes')).toBeChecked();

  // Switching it off says what it affects first.
  await fromRoot(page, 'Notes').click();
  await expect(page.getByRole('alertdialog')).toContainText('No object of Team or its subtypes holds a value for Notes.');
  await page.getByRole('button', { name: 'Switch off', exact: true }).click();
  await expect(fromRoot(page, 'Notes')).not.toBeChecked();
  await expect(page.getByText('No attributes yet.')).toBeVisible();

  await page.goto(`${WEB}/settings/metamodel#${types.system}`);
  await fromRoot(page, 'Notes').click();
  await expect(page.getByRole('alertdialog')).toContainText('1 object of System and its subtypes holds a value for Notes. The value stays stored but is hidden');
  await page.getByRole('button', { name: 'Switch off', exact: true }).click();
  await expect(fromRoot(page, 'Notes')).not.toBeChecked();

  // A subtype follows its parent and cannot have it back.
  await nav(page).getByRole('button', { name: 'Expand System' }).click();
  await nav(page).getByRole('link', { name: 'Service' }).click();
  await expect(fromRoot(page, 'Notes')).toBeDisabled();
  await expect(page.getByText('Switched off on System')).toBeVisible();

  // Switching it back on brings the value back.
  await page.goto(`${WEB}/settings/metamodel#${types.system}`);
  await fromRoot(page, 'Notes').click();
  await expect(fromRoot(page, 'Notes')).toBeChecked();
  const billing = (await s.architect.get(`${s.W}/objects?q=Billing`));
  const id = (billing.items ?? billing).find((o: { name: string }) => o.name === 'Billing').id;
  expect((await s.architect.get(`${s.W}/objects/${id}`)).attributes).toEqual({ notes: 'Sends invoices' });
  await page.context().close();
});
