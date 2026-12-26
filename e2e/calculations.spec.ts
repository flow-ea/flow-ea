import { expect, test } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

/** Calculated attributes and units (1.27, 1.28, 2.20), with types of its own so that the shared seed's types are untouched. */

let s: Seed;
const ids = { initiative: '', benefit: '', crm: '' };

test.beforeAll(async () => {
  s = await seed();
  const type = async (name: string) => (await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s` })).id as string;
  ids.initiative = await type('Initiative');
  ids.benefit = await type('Benefit');
  await s.admin.post(`${s.M}/object-types/${ids.benefit}/statuses`, { name: 'Planned' });
  const delivers = (await s.admin.post(`${s.M}/relationship-types`, { name: 'delivers', inverseName: 'is delivered by', sourceTypeId: ids.initiative, targetTypeId: ids.benefit, containment: false })).id;
  await s.admin.post(`${s.M}/object-types/${ids.benefit}/attributes`, { name: 'Value', type: 'number' });
  const object = async (objectTypeId: string, name: string, attributes = {}) => (await s.architect.post(`${s.W}/objects`, { objectTypeId, name, attributes })).id as string;
  ids.crm = await object(ids.initiative, 'CRM replacement');
  const cloud = await object(ids.initiative, 'Cloud migration');
  const shared = await object(ids.benefit, 'Lower costs', { value: 1000 });
  const blank = await object(ids.benefit, 'Fewer outages');
  const relate = (sourceId: string, targetId: string) => s.architect.post(`${s.W}/relationships`, { relationshipTypeId: delivers, sourceId, targetId, attributes: {} });
  await relate(ids.crm, shared);
  await relate(ids.crm, blank);
  await relate(cloud, shared);
});

test('1.27, 1.28, 2.20: an Administrator defines a total, and an architect sees it, what is behind it, and fills a gap', async ({ browser }) => {
  const admin = await signIn(browser, 'admin', s);
  await admin.goto(`${WEB}/settings/metamodel#${ids.benefit}`);
  await admin.getByRole('row', { name: /^Value/ }).getByRole('button', { name: 'Edit' }).click();
  await admin.getByLabel('Unit').fill('£');
  await admin.getByRole('button', { name: 'Save attribute' }).click();
  await expect(admin.getByRole('cell', { name: 'Number: £' })).toBeVisible();

  await admin.goto(`${WEB}/settings/metamodel#${ids.initiative}`);
  await admin.getByRole('button', { name: 'Add attribute' }).click();
  await admin.getByLabel('Attribute name').fill('Total value');
  await admin.getByRole('combobox', { name: 'Type', exact: true }).selectOption({ label: 'Calculated' });
  await expect(admin.getByRole('checkbox', { name: 'Required' })).toHaveCount(0);
  await admin.getByRole('combobox', { name: 'Follow' }).selectOption({ label: 'delivers Benefit' });
  await admin.getByRole('combobox', { name: 'Of attribute' }).selectOption({ label: 'Value' });
  await admin.getByRole('button', { name: 'Add attribute' }).click();
  await expect(admin.getByRole('cell', { name: 'Calculated: Sum of Value · delivers Benefit' })).toBeVisible();
  await admin.context().close();

  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/objects/${ids.crm}`);
  const result = page.getByRole('row', { name: /^Total value/ });
  await expect(result).toContainText('£1,000');
  await expect(result).toContainText('1 of 2 Benefits have no value');
  // It is not something to type in.
  await expect(page.getByLabel('Total value', { exact: true })).toHaveCount(0);

  await result.getByRole('button', { name: 'What is behind Total value' }).click();
  const behind = page.getByRole('region', { name: 'What is behind Total value' });
  await expect(behind.getByRole('row', { name: /Lower costs/ })).toContainText('Cloud migration');
  await expect(behind.getByRole('row', { name: /Fewer outages/ })).toContainText('No value');
  // The filter panel narrows the list and not the result (4.10), and the address keeps it.
  await behind.getByRole('checkbox', { name: 'Show Benefits' }).click();
  await expect(behind.getByText('Nothing behind it is of the types ticked.')).toBeVisible();
  await expect(result).toContainText('£1,000');
  await page.reload();
  await expect(behind.getByText('Nothing behind it is of the types ticked.')).toBeVisible();
  await behind.getByRole('checkbox', { name: 'Show Benefits' }).click();

  // Each object opens, so that a missing value can be filled in.
  await behind.getByRole('link', { name: 'Fewer outages' }).click();
  await page.getByLabel('Value (£)').fill('500');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.goBack();
  await expect(result).toContainText('£1,500');
  await expect(result).not.toContainText('have no value');
  await page.context().close();
});
