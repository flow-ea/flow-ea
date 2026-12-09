import { expect, test } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

let s: Seed;
test.beforeAll(async () => { s = await seed(); });

test('12.8 to 12.11 and 15.6: set up in Settings once the template is applied, refused without a suitable metamodel, then choose and import with a link back', async ({ browser }) => {
  const name = `Lxi${Date.now()}`;
  const org = (await s.admin.post('/orgs', { name })).id as string;
  const ws = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' })).id as string;
  const page = await signIn(browser, 'admin', s);
  await page.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, ws]);
  await page.reload();

  // Until the LeanIX template is applied, nothing mentions LeanIX.
  await s.admin.post(`/orgs/${org}/metamodel/object-types`, { name: 'Thing', pluralName: 'Things' });
  await page.goto(`${WEB}/settings`);
  await expect(page.getByRole('heading', { name: 'Organisation' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'LeanIX connection' })).toHaveCount(0);
  await page.goto(`${WEB}/settings/import`);
  await expect(page.getByRole('heading', { name: 'Import model data' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Import from LeanIX' })).toHaveCount(0);
  await s.admin.del(`/orgs/${org}/metamodel/object-types/${(await s.admin.get(`/orgs/${org}/metamodel`)).objectTypes[0].id}`);
  await s.admin.post(`/orgs/${org}/metamodel/templates/leanix-v4`);

  // The connection lives in Settings, and a wrong token is reported there.
  await page.goto(`${WEB}/settings`);
  const panel = page.locator('section, div').filter({ has: page.getByRole('heading', { name: 'LeanIX connection' }) }).last();
  await panel.getByLabel('LeanIX URL').fill('http://fake-leanix:4010');
  await panel.getByLabel('Workspace').fill('acme');
  await panel.getByLabel('API token').fill('wrong-token');
  await panel.getByRole('button', { name: 'Save connection' }).click();
  await expect(panel.getByRole('status')).toHaveText('Saved.');
  await expect(panel.getByLabel('API token')).toHaveValue('');
  await panel.getByRole('button', { name: 'Test connection' }).click();
  await expect(panel.getByRole('alert')).toContainText('refused the API token');
  await panel.getByLabel('API token').fill('good-token');
  await panel.getByRole('button', { name: 'Save connection' }).click();
  await expect(panel.getByRole('status')).toHaveText('Saved.');
  await panel.getByRole('button', { name: 'Test connection' }).click();
  await expect(panel.getByRole('status')).toContainText('3 fact sheets');

  // A metamodel changed so that it no longer fits turns the import off and says what to do.
  const application = (await s.admin.get(`/orgs/${org}/metamodel`)).objectTypes.find((t: { name: string }) => t.name === 'Application').id as string;
  await s.admin.patch(`/orgs/${org}/metamodel/object-types/${application}`, { name: 'System' });
  await page.goto(`${WEB}/settings/import`);
  const lx = page.locator('section, div').filter({ has: page.getByRole('heading', { name: 'Import from LeanIX' }) }).last();
  await expect(lx.getByRole('alert')).toContainText('not suitable');
  await expect(lx.getByRole('link', { name: 'Set up a suitable metamodel' })).toBeVisible();
  await expect(lx.getByRole('button', { name: 'Read from LeanIX' })).toHaveCount(0);

  await s.admin.patch(`/orgs/${org}/metamodel/object-types/${application}`, { name: 'Application' });
  await page.reload();
  await lx.getByRole('button', { name: 'Read from LeanIX' }).click();
  await expect(lx.getByText('Business Application', { exact: false }).first()).toBeVisible();
  // The finished read shows in the history straight away, rather than still looking queued.
  await expect(page.getByRole('row', { name: /LeanIX: acme/ })).toContainText('Uploaded');

  // Types are shown with their subtypes beneath them, and fact sheets wait until a type is opened.
  await expect(lx.getByLabel('Objects').getByText('Lx ERP')).toHaveCount(0);
  await lx.getByRole('button', { name: 'Expand Application with no subtype' }).click();
  await expect(lx.getByLabel('Objects').getByText('Lx ERP')).toBeVisible();
  await lx.getByRole('searchbox', { name: 'Find objects' }).fill('crm');
  await expect(lx.getByLabel('Objects').getByText('Lx CRM')).toBeVisible();
  await expect(lx.getByLabel('Objects').getByText('Lx ERP')).toHaveCount(0);
  await lx.getByRole('searchbox', { name: 'Find objects' }).fill('');

  // Unticking a type takes away the relationships that rely on it, and ticking it restores them.
  const relationships = lx.getByRole('checkbox', { name: 'Import all of Application supports Business Capability' });
  await expect(relationships).toBeChecked();
  await lx.getByRole('checkbox', { name: 'Import all of Business Capability', exact: true }).uncheck();
  await expect(relationships).toBeDisabled();
  await expect(relationships).not.toBeChecked();
  await expect(lx.getByText('Unavailable: 2, which rely on unticked Business Capability objects.')).toBeVisible();
  await lx.getByRole('checkbox', { name: 'Import all of Business Capability', exact: true }).check();
  await expect(relationships).toBeEnabled();
  await expect(relationships).toBeChecked();

  // Without ERP, only CRM's relationship is left to choose, and nothing is rejected.
  await expect(lx.getByRole('checkbox', { name: 'Import all of Business Application', exact: true })).toBeChecked();
  await lx.getByRole('checkbox', { name: 'Import all of Application with no subtype', exact: true }).uncheck();
  await expect(lx.getByRole('checkbox', { name: 'Import all of Application', exact: true })).not.toBeChecked();
  await expect(lx.getByText('Unavailable: 1, which relies on unticked Application objects.')).toBeVisible();
  await lx.getByRole('button', { name: 'Run a dry run' }).click();
  const dryRun = lx.getByRole('status').filter({ hasText: 'Dry run' });
  await expect(dryRun).toContainText('Objects: 2 to create');
  await expect(dryRun).toContainText('Relationships: 1 to create');
  await expect(dryRun).toContainText('0 rejected');
  await lx.getByRole('button', { name: 'Import for real' }).click();
  await expect(lx.getByRole('status').filter({ hasText: 'Import finished' })).toContainText('Relationships: 1 created');

  // Name, description and a link back all arrive.
  const objects = (await s.admin.post(`/orgs/${org}/workspaces/${ws}/objects/query`, { limit: 10 })).items as { id: string; name: string }[];
  expect(objects.map((o) => o.name).sort()).toEqual(['Lx CRM', 'Lx Sales']);
  const crm = objects.find((o) => o.name === 'Lx CRM')!;
  await page.goto(`${WEB}/objects/${crm.id}`);
  const sheet = 'http://fake-leanix:4010/acme/factsheet/Application/00000000-0000-4000-8000-000000000001';
  const link = page.getByRole('link', { name: 'Open LeanIX fact sheet' });
  await expect(link).toHaveAttribute('href', sheet);

  // On a diagram the fact sheet opens from the card's toolbar, and its address is not on the card.
  const m = await s.admin.get(`/orgs/${org}/metamodel`);
  const overview = m.diagramTypes.find((d: { name: string }) => d.name === 'Enterprise overview').id as string;
  const diagram = (await s.admin.post(`/orgs/${org}/workspaces/${ws}/diagrams`, { name: 'Lx map', diagramTypeId: overview })).id as string;
  await s.admin.post(`/orgs/${org}/workspaces/${ws}/diagrams/${diagram}/ops`, { ops: [{ op: 'place_object', objectId: crm.id, x: 100, y: 100 }] });
  await page.goto(`${WEB}/diagrams/${diagram}`);
  const card = page.locator('.react-flow__node', { hasText: 'Lx CRM' });
  await expect(card).toBeVisible();
  await expect(card).not.toContainText('fake-leanix');
  await card.click();
  await expect(page.locator('.context-toolbar').getByRole('link', { name: 'LeanIX' })).toHaveAttribute('href', sheet);
  await page.close();
});
