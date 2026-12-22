import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { apiFor, card, dragBy, saved, seed, signIn, token, WEB, type Seed, importModel, modelFile } from './helpers';

let s: Seed;
const extra = { capability: '', saas: '', lifecycle: { live: '', retired: '' } };

test.beforeAll(async () => {
  s = await seed();
  const type = async (name: string, more = {}) => (await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, ...more })).id as string;
  extra.capability = await type('Capability', { colour: '#b45309', hotkey: 'k' });
  extra.saas = await type('SaaS', { parentTypeId: s.types.application, colour: '#0369a1' });
  await s.admin.post(`${s.M}/object-types/${extra.saas}/attributes`, { name: 'Vendor', type: 'text' });
  await s.admin.post(`${s.M}/object-types/${s.types.application}/attributes`, { name: 'Cost', type: 'number' });
  await s.admin.post(`${s.M}/object-types/${s.types.application}/attributes`, { name: 'Notes', type: 'long_text' });
  await s.admin.post(`${s.M}/object-types/${s.types.application}/attributes`, { name: 'Code', type: 'text', unique: true });
  await s.admin.post(`${s.M}/relationship-types`, { name: 'is broader than', inverseName: 'is narrower than', sourceTypeId: extra.capability, targetTypeId: extra.capability });
  const m = await s.admin.get(s.M);
  const app = m.objectTypes.find((t: any) => t.id === s.types.application);
  extra.lifecycle.live = app.statuses.find((x: any) => x.name === 'Live').id;
  extra.lifecycle.retired = app.statuses.find((x: any) => x.name === 'Proposed').id;
  const realises = (await s.admin.post(`${s.M}/relationship-types`, { name: 'realises', inverseName: 'is realised by', sourceTypeId: s.types.application, targetTypeId: extra.capability })).id;
  rels.realises = realises;
  await s.admin.patch(`${s.M}/diagram-types/${s.landscape}`, { objectTypeIds: [s.types.organisation, s.types.application, s.types.technology, extra.capability] });
  await s.admin.patch(`${s.M}/object-types/${s.types.application}`, { hotkey: 'a' });
});
const rels = { realises: '' };

const object = async (objectTypeId: string, name: string, body: object = {}) => (await s.architect.post(`${s.W}/objects`, { objectTypeId, name, ...body })).id as string;
const relate = async (relationshipTypeId: string, sourceId: string, targetId: string) => (await s.architect.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId })).id as string;
const diagram = async (name: string, body: object = {}) => (await s.architect.post(`${s.W}/diagrams`, { name, diagramTypeId: s.landscape, ...body })).id as string;
const place = (id: string, list: { objectId: string; x: number; y: number }[]) => s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: list.map((p) => ({ op: 'place_object', ...p })) });
const openCanvas = async (page: Page, id: string) => { await page.goto(`${WEB}/diagrams/${id}`); await expect(page.locator('.react-flow')).toBeVisible(); };
/** The switch is in the diagram's properties, which show when nothing is selected (3.8). */
const containmentSwitch = async (page: Page) => {
  await page.locator('.react-flow__pane').click({ position: { x: 720, y: 500 } });
  return page.getByRole('complementary', { name: 'Details' }).getByLabel('Draw children inside their parents');
};

test('4.1, 4.2, 16.4, 2.11, 12.6: a catalogue filters, sorts, saves views, selects by keyboard, bulk edits and exports', async ({ browser }) => {
  const tag = `Cat${Date.now()}`;
  for (let i = 1; i <= 5; i++) await object(s.types.application, `${tag} App ${i}`, { attributes: { cost: i * 10, criticality: i % 2 ? 'High' : 'Low' } });
  await object(extra.saas, `${tag} Cloud`, { attributes: { cost: 99, vendor: 'Acme' } });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/objects?type=${s.types.application}`);
  await expect(page.getByRole('heading', { name: 'Applications' })).toBeVisible();

  // The tree has a subtype beneath its parent, and beneath a type the relationships it can have.
  const tree = page.getByRole('navigation', { name: 'Object types' });
  await tree.getByRole('button', { name: 'Expand Application' }).click();
  await expect(tree.getByLabel('Show SaaSs')).toBeChecked();
  await expect(tree.getByLabel('Application realises Capability')).not.toBeChecked();

  // The type's attributes are columns, and subtypes appear in their parent's list.
  await expect(page.getByRole('columnheader', { name: 'Criticality' })).toBeVisible();
  await page.getByLabel('Search by name or attribute').fill(tag);
  await expect(page.locator('table.catalogue tbody tr')).toHaveCount(6);
  await expect(page.getByRole('link', { name: `${tag} Cloud` })).toBeVisible();

  // Sorting on an attribute is numeric, so 99 is first and not "99" after "50".
  await page.getByRole('columnheader', { name: 'Cost' }).getByRole('button').click();
  await page.getByRole('columnheader', { name: 'Cost' }).getByRole('button').click();
  await expect(page.locator('table.catalogue tbody tr').first()).toContainText(`${tag} Cloud`);

  // A filter on an attribute, saved as a named view and opened again.
  await page.getByRole('button', { name: 'Filter by attribute' }).click();
  await page.getByLabel('Value').selectOption('High');
  await expect(page.locator('table.catalogue tbody tr')).toHaveCount(3);
  await page.getByRole('button', { name: 'Save this view' }).click();
  await page.getByLabel('View name').fill(`${tag} high`);
  await page.getByRole('button', { name: 'Save view' }).click();
  await page.getByRole('button', { name: 'Remove this filter' }).click();
  await expect(page.locator('table.catalogue tbody tr')).toHaveCount(6);
  await page.getByLabel('Saved views').selectOption({ label: `${tag} high` });
  await expect(page.locator('table.catalogue tbody tr')).toHaveCount(3);
  await page.getByRole('button', { name: 'Remove this filter' }).click();
  await expect(page.locator('table.catalogue tbody tr')).toHaveCount(6);

  // 16.4: select all, clear, range and toggle.
  await page.locator('h2').first().click();
  await page.keyboard.press('Control+a');
  await expect(page.getByText('6 selected')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('6 selected')).toHaveCount(0);
  const rows = page.locator('table.catalogue tbody tr');
  await rows.nth(0).locator('td').last().click();
  await rows.nth(2).locator('td').last().click({ modifiers: ['Shift'] });
  await expect(page.getByText('3 selected')).toBeVisible();
  await rows.nth(1).locator('td').last().click({ modifiers: ['Control'] });
  await expect(page.getByText('2 selected')).toBeVisible();

  // 2.11: set a status on what is selected, leaving other values alone.
  await page.getByRole('button', { name: 'Edit selected' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Status').selectOption('Live');
  await dialog.getByRole('button', { name: 'Update 2 objects' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('table.catalogue tbody tr', { hasText: 'Live' })).toHaveCount(2);

  // 12.6: the download really is a CSV of this type.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv.split('\r\n')[0]).toContain('Criticality');
  expect(csv).toContain(`${tag} Cloud`);
  await page.context().close();
});

test('4.3: the relationship list filters by object types, and its relationship types follow them', async ({ browser }) => {
  const tag = `RelBrowse${Date.now()}`;
  const app = await object(s.types.application, `${tag} App`);
  const tech = await object(s.types.technology, `${tag} Tech`);
  const cap = await object(extra.capability, `${tag} Cap`);
  await relate(s.rels.runsOn, app, tech);
  await relate(rels.realises, app, cap);
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/relationships`);
  const rows = page.locator('table.catalogue tbody tr');
  const objectTypes = page.getByRole('navigation', { name: 'Object types' });
  const relationshipTypes = page.getByRole('navigation', { name: 'Relationship types' });
  const runsOn = relationshipTypes.getByLabel('Application runs on Technology');
  const realises = relationshipTypes.getByLabel('Application realises Capability');
  await page.getByLabel('Search by object name').fill(tag);
  await expect(rows).toHaveCount(2);

  // The relationship types on offer follow the object types.
  await objectTypes.getByRole('button', { name: 'Technology', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(runsOn).toBeVisible();
  await expect(realises).toHaveCount(0);
  await objectTypes.getByLabel('Show Applications').click();
  await expect(realises).toBeVisible();
  await expect(rows).toHaveCount(2);

  // A relationship type can be left out, and that is kept in the address.
  await realises.click();
  await expect(realises).not.toBeChecked();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('runs on');
  await page.reload();
  await page.getByLabel('Search by object name').fill(tag);
  await expect(rows).toHaveCount(1);
  await expect(realises).not.toBeChecked();

  // Both ends: Applications and Technologies, without the relationship to a Capability.
  await page.getByLabel('Which ends must be a ticked type').selectOption('both');
  await expect(realises).toHaveCount(0);
  await expect(rows).toHaveCount(1);

  // The name of a relationship type shows only it, as the links from an object page do.
  await page.getByLabel('Which ends must be a ticked type').selectOption('either');
  await relationshipTypes.getByRole('button', { name: 'Application realises Capability' }).click();
  await expect(realises).toBeChecked();
  await expect(runsOn).not.toBeChecked();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('realises');
  await page.context().close();
});

test('4.1, 4.2: the tree lists several types at once, and narrows a type by its relationships', async ({ browser }) => {
  const tag = `Many${Date.now()}`;
  const app = await object(s.types.application, `${tag} App realising`);
  await object(s.types.application, `${tag} App alone`);
  const cap = await object(extra.capability, `${tag} Cap realised`);
  await object(extra.capability, `${tag} Cap alone`);
  await relate(rels.realises, app, cap);
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/objects?type=${s.types.application}`);
  const rows = page.locator('table.catalogue tbody tr');
  const tree = page.getByRole('navigation', { name: 'Object types' });
  await page.getByLabel('Search by name or attribute').fill(tag);
  await expect(rows).toHaveCount(2);

  // A second type joins the list, which then names each row's type.
  // The address changes first, so the box is ticked a moment after the click.
  await tree.getByLabel('Show Capabilitys').click();
  await expect(tree.getByLabel('Show Capabilitys')).toBeChecked();
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole('columnheader', { name: 'Type', exact: true })).toBeVisible();

  // A relationship narrows only its own type.
  await tree.getByRole('button', { name: 'Expand Application' }).click();
  await tree.getByLabel('Application realises Capability').click();
  await expect(tree.getByLabel('Application realises Capability')).toBeChecked();
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('link', { name: `${tag} App alone` })).toHaveCount(0);

  // The choice is kept in the address, and the name of a type shows only that type.
  await page.reload();
  await page.getByLabel('Search by name or attribute').fill(tag);
  await expect(rows).toHaveCount(3);
  await tree.getByRole('button', { name: 'Capability', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Capabilitys' })).toBeVisible();
  await expect(rows).toHaveCount(2);
  // Only some types are ticked, so the first click ticks them all and the second none.
  await tree.getByLabel('Show all types').click();
  await expect(rows).toHaveCount(4);
  await tree.getByLabel('Show all types').click();
  await expect(page.getByText('Tick one or more types to list their objects.')).toBeVisible();
  await page.context().close();
});

test('4.1, 2.5: containment shows as a tree in the catalogue, and in breadcrumbs', async ({ browser }) => {
  const tag = `Tree${Date.now()}`;
  const top = await object(extra.capability, `${tag} Top`);
  const mid = await object(extra.capability, `${tag} Mid`, { parentId: top });
  await object(extra.capability, `${tag} Low`, { parentId: mid });
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/objects?type=${extra.capability}`);
  await expect(page.getByRole('link', { name: `${tag} Top` })).toBeVisible();
  await expect(page.getByRole('link', { name: `${tag} Mid` })).toHaveCount(0);
  await page.getByRole('button', { name: `Expand ${tag} Top` }).click();
  await page.getByRole('button', { name: `Expand ${tag} Mid` }).click();
  await page.getByRole('link', { name: `${tag} Low` }).click();
  await expect(page.getByRole('link', { name: `${tag} Top` })).toBeVisible();
  await expect(page.getByRole('link', { name: `${tag} Mid` })).toBeVisible();
  // A Viewer can read all of it, and is offered no way to change it.
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Duplicate' })).toHaveCount(0);
  await page.context().close();
});

test('2.8, 2.9, 2.10, 16.5, 1.6: an object has inherited fields, links, Markdown, duplicates and a warning', async ({ browser }) => {
  const tag = `Obj${Date.now()}`;
  const id = await object(extra.saas, `${tag} CRM`, { attributes: { code: `${tag}-1` } });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/objects/${id}`);

  // 1.6: the form has the parent's attributes and the subtype's own.
  await expect(page.getByLabel('Cost')).toBeVisible();
  await expect(page.getByLabel('Vendor')).toBeVisible();

  // 16.5: write Markdown, see it styled with the shortcut, save with the other.
  const notes = page.getByLabel('Notes');
  await notes.fill('**Bold** idea');
  await notes.press('Control+Shift+M');
  await expect(page.locator('.markdown strong')).toHaveText('Bold');
  await page.locator('.markdown').press('Control+Shift+M');
  await page.getByLabel('Notes').press('Control+s');
  await expect(page.getByText('**Bold** idea')).toHaveCount(1);
  await expect.poll(async () => (await s.viewer.get(`${s.W}/objects/${id}`)).attributes.notes).toBe('**Bold** idea');

  // 2.8: a link that is not a web address is refused, and a good one is kept.
  await page.getByRole('button', { name: 'Add link' }).click();
  await page.getByLabel('Link 1 label').fill('Repo');
  await page.getByLabel('Link 1 URL').fill('ftp://nope');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await page.getByLabel('Link 1 URL').fill('https://example.com/repo');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute('href', 'https://example.com/repo');
  await expect.poll(async () => (await s.viewer.get(`${s.W}/objects/${id}`)).links[0]?.label).toBe('Repo');

  // 2.9: a duplicate has a unique name and loses the unique attribute.
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(page.getByRole('heading', { name: `SaaS: ${tag} CRM copy` })).toBeVisible();
  await expect(page.getByLabel('Code')).toHaveValue('');
  await expect(page.getByLabel('Notes')).toHaveValue('**Bold** idea');

  // 2.10: naming something the same as another brings a warning that opens it.
  await page.getByLabel('Name (required)').fill(`${tag} crm`);
  await page.getByRole('link', { name: 'Open it instead' }).click();
  await expect(page.getByRole('heading', { name: `SaaS: ${tag} CRM`, exact: true })).toBeVisible();
  await page.context().close();
});

test('4.4, 4.5, 2.6: an object shows its dependencies, impact and what its children roll up to', async ({ browser }) => {
  const tag = `Imp${Date.now()}`;
  const parent = await object(extra.capability, `${tag} Sales`);
  const child = await object(extra.capability, `${tag} Quotes`, { parentId: parent });
  const app = await object(s.types.application, `${tag} CRM`);
  const tech = await object(s.types.technology, `${tag} Linux`);
  await relate(rels.realises, app, child);
  await relate(s.rels.runsOn, app, tech);
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/objects/${app}`);
  await expect(page.getByRole('heading', { name: /Outgoing: runs on/ })).toContainText('(1)');
  await expect(page.getByRole('link', { name: `${tag} Linux` })).toBeVisible();

  await page.goto(`${WEB}/objects/${parent}`);
  await expect(page.getByRole('heading', { name: 'Rolled up from children' })).toBeVisible();
  await expect(page.getByText('Derived', { exact: true })).toBeVisible();
  await page.getByText('1 relationship', { exact: true }).click();
  await expect(page.getByRole('link', { name: `${tag} Quotes` }).last()).toBeVisible();

  await page.goto(`${WEB}/objects/${tech}`);
  await page.getByLabel('Hops').selectOption('3');
  await page.getByRole('button', { name: 'Analyse impact' }).click();
  // The application, the child it realises, and the parent that nesting related to that child.
  await expect(page.getByText('reachable')).toContainText('3');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  expect(await readFile(await download.path(), 'utf8')).toContain(`${tag} Quotes`);
  await page.context().close();
});

test('8.3, 8.4, 8.7, 3.17: domains partition the model, a move shows its effect, and the overview filters by them', async ({ browser }) => {
  const tag = `Dom${Date.now()}`;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/settings`);
  await page.getByLabel('New domain').fill(`${tag} Retail`);
  await page.getByRole('button', { name: 'Add domain' }).click();
  await expect(page.getByRole('cell', { name: `${tag} Retail` })).toBeVisible();
  await page.getByLabel('New domain').fill(`${tag} Trade`);
  await page.getByRole('button', { name: 'Add domain' }).click();
  await expect(page.getByRole('cell', { name: `${tag} Trade` })).toBeVisible();
  const domains = await s.viewer.get(`${s.W}/domains`);
  const retail = domains.find((d: any) => d.name === `${tag} Retail`).id;
  const app = await object(s.types.application, `${tag} App`, { domainId: retail });
  const tech = await object(s.types.technology, `${tag} Tech`, { domainId: retail });
  await relate(s.rels.runsOn, app, tech);

  await page.goto(`${WEB}/objects/${app}`);
  await page.getByLabel('Domain').selectOption({ label: `${tag} Trade` });
  await page.getByRole('button', { name: 'Save changes' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1 of 1 relationship will cross domains');
  await expect(dialog).toContainText(`other end in ${tag} Retail`);
  await dialog.getByRole('button', { name: 'Move and save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await s.viewer.get(`${s.W}/objects/${app}`)).domainId).not.toBe(retail);

  const d = await diagram(`${tag} Map`);
  await page.goto(`${WEB}/diagrams`);
  await page.getByLabel(`Move ${tag} Map to a domain`).selectOption({ label: `${tag} Retail` });
  await expect.poll(async () => (await s.viewer.get(`${s.W}/diagrams/${d}/info`)).domainId).toBe(retail);
  await page.getByRole('button', { name: 'Pin' }).first().isVisible();
  await s.architect.patch(`${s.W}/diagrams/${d}`, { pinned: true });

  await page.goto(`${WEB}/overview`);
  await expect(page.getByRole('heading', { name: 'Pinned diagrams' })).toBeVisible();
  await page.getByLabel('Filter by domain').selectOption({ label: `${tag} Retail` });
  await expect(page.locator('.stat').first()).toContainText('1');
  await expect(page.getByRole('link', { name: `${tag} Map` }).first()).toBeVisible();
  await page.context().close();
});

test('4.8: Ctrl+K finds things from anywhere, including from the canvas', async ({ browser }) => {
  const tag = `Zzq${Date.now()}`;
  const id = await object(s.types.application, `${tag} Ledger`, { attributes: { cost: 5 } });
  const tech = await object(s.types.technology, `${tag} Box`);
  await relate(s.rels.runsOn, id, tech);
  const d = await diagram(`${tag} Map`);
  const page = await signIn(browser, 'viewer', s);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search everything' });
  await search.fill(tag);
  const results = page.getByRole('listbox', { name: 'Results' });
  await expect(results.getByRole('option', { name: new RegExp(`${tag} Ledger`) }).first()).toBeVisible();
  await expect(results.getByRole('option', { name: `${tag} Ledger runs on ${tag} Box` })).toBeVisible();
  await expect(results.getByRole('option', { name: `${tag} Map` })).toBeVisible();
  // The keyboard alone reaches a result, and it opens in its natural view.
  await search.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/objects/`));
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search everything' }).fill('Criticality');
  await page.getByRole('option', { name: /Criticality/ }).first().click();
  await expect(page).toHaveURL(/\/metamodel#/);
  await page.context().close();
});

test('12.1, 12.2, 12.3: an Administrator imports a CSV through a dry run, and only then for real', async ({ browser }) => {
  const tag = `Imp${Date.now()}`;
  const existing = await object(s.types.application, `${tag} Old`, { attributes: { cost: 1 } });
  const file = `Name,Criticality,Cost,Status\n${tag} Old,High,2,Live\n${tag} New,Low,3,Live\n${tag} Bad,Wrong,4,Live\n`;
  const page = await signIn(browser, 'admin', s);
  await page.goto(`${WEB}/settings/import`);
  await page.locator('input[type=file]').setInputFiles({ name: 'apps.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(page.getByRole('heading', { name: 'apps.csv' })).toBeVisible();
  await page.getByLabel('Object type').selectOption({ label: 'Application' });
  await expect(page.getByLabel('Where Criticality goes')).toHaveValue('attr:criticality');
  await expect(page.getByLabel('Where Name goes')).toHaveValue('name');
  await page.getByLabel('Match existing objects by').selectOption('name');
  await page.getByRole('button', { name: 'Run a dry run' }).click();
  await expect(page.getByText('Dry run: nothing has changed')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Objects: 1 to create, 1 to update, 0 unchanged, 1 rejected')).toBeVisible();
  await expect(page.getByRole('cell', { name: /Criticality must be one of/ })).toBeVisible();
  // Nothing changed yet.
  expect((await s.viewer.get(`${s.W}/objects/${existing}`)).attributes.cost).toBe(1);

  await page.getByRole('button', { name: 'Import for real' }).click();
  await expect(page.getByText('Import finished')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Objects: 1 created, 1 updated, 0 unchanged, 1 rejected')).toBeVisible();
  expect((await s.viewer.get(`${s.W}/objects/${existing}`)).attributes).toMatchObject({ cost: 2, criticality: 'High' });
  await page.context().close();

  const viewer = await signIn(browser, 'viewer', s);
  await viewer.goto(`${WEB}/settings`);
  await expect(viewer.getByRole('link', { name: 'Metamodel' })).toBeVisible();
  await expect(viewer.getByRole('link', { name: 'Import' })).toHaveCount(0);
  await viewer.context().close();
});

test('3.7, 3.11: show related adds directly connected objects as one undo step, and the legend lists what is there', async ({ browser }) => {
  const tag = `Rel${Date.now()}`;
  const app = await object(s.types.application, `${tag} App`);
  const tech = await object(s.types.technology, `${tag} Tech`);
  const other = await object(s.types.application, `${tag} Other`);
  await relate(s.rels.runsOn, app, tech);
  await relate(s.rels.runsOn, other, tech);
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: app, x: 0, y: 0 }]);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  await card(page, `${tag} App`).click();
  await page.getByRole('button', { name: 'Show related' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1 object and 1 relationship to add');
  await expect(dialog.getByRole('checkbox', { name: `${tag} Tech` })).toBeChecked();
  await expect(dialog).not.toContainText(`${tag} Other`);
  await dialog.getByRole('button', { name: 'Add to diagram' }).click();
  await expect(card(page, `${tag} Tech`)).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await saved(page);

  await expect(page.getByRole('complementary', { name: 'Legend' })).toContainText('Technology');
  await expect(page.getByRole('complementary', { name: 'Legend' })).toContainText('runs on');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, `${tag} Tech`)).toHaveCount(0);
  await saved(page);
  await page.context().close();
});

test('3.9, 3.33: the drill-down control opens an object\'s one diagram, creating it drawn round what it holds', async ({ browser }) => {
  const tag = `Dr${Date.now()}`;
  const app = await object(s.types.application, `${tag} App`);
  const parent = await object(extra.capability, `${tag} Cap`);
  await object(extra.capability, `${tag} Kid`, { parentId: parent });
  const plain = await object(s.types.technology, `${tag} Plain`);
  const top = await diagram(`${tag} Top`);
  const one = await diagram(`${tag} One`, { subjectObjectId: app });
  // A second diagram of the same object is refused (3.33).
  await expect(s.architect.post(`${s.W}/diagrams`, { name: `${tag} Two`, diagramTypeId: s.landscape, subjectObjectId: app })).rejects.toThrow('409');
  await place(top, [{ objectId: app, x: 0, y: 0 }, { objectId: parent, x: 300, y: 0 }, { objectId: plain, x: 600, y: 0 }]);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, top);

  // Nothing to drill into yet, so it is made at once, of this diagram's type, and then opens straight away.
  await page.getByRole('button', { name: `Drill into ${tag} Plain` }).click();
  await expect(page).not.toHaveURL(new RegExp(top));
  await expect(page.getByTestId('subject-boundary')).toContainText(`${tag} Plain`);
  const plainDiagram = page.url();
  await page.getByRole('link', { name: 'Back to the previous diagram' }).click();
  await expect(page).toHaveURL(new RegExp(top));
  await page.getByRole('button', { name: `Drill into ${tag} Plain` }).click();
  await expect(page).toHaveURL(plainDiagram);
  await page.getByRole('link', { name: 'Back to the previous diagram' }).click();
  await expect(page).toHaveURL(new RegExp(top));

  // One diagram already, so it opens without asking.
  await page.getByRole('button', { name: `Drill into ${tag} App` }).click();
  await expect(page).toHaveURL(new RegExp(one));
  await page.getByRole('link', { name: 'Back to the previous diagram' }).click();

  // Contained objects but no diagram: it is made holding them, inside the boundary.
  await page.getByRole('button', { name: `Drill into ${tag} Cap` }).click();
  await expect(page.getByTestId('subject-boundary')).toContainText(`${tag} Cap`);
  await expect(card(page, `${tag} Kid`)).toBeVisible();
  await page.context().close();
});

test('3.9: a card created on the canvas has the drill-down control straight away, and a Viewer is told when there is no diagram', async ({ browser }) => {
  const tag = `DrNew${Date.now()}`;
  const d = await diagram(`${tag} D`);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  for (const name of ['New', 'Other']) {
    await page.getByRole('complementary', { name: 'Palette' }).getByRole('button', { name: 'Application', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name (required)').fill(`${tag} ${name}`);
    await dialog.getByRole('button', { name: 'Create and place' }).click();
    await expect(card(page, `${tag} ${name}`)).toBeVisible();
  }
  await saved(page);
  await page.getByRole('button', { name: `Drill into ${tag} New` }).click();
  await expect(page).not.toHaveURL(new RegExp(d));
  await expect(page.getByTestId('subject-boundary')).toContainText(`${tag} New`);
  await page.context().close();

  const viewer = await signIn(browser, 'viewer', s);
  await openCanvas(viewer, d);
  await viewer.getByRole('button', { name: `Drill into ${tag} Other` }).click();
  await expect(viewer.getByRole('alert')).toContainText(`${tag} Other has no diagram yet`);
  await expect(viewer).toHaveURL(new RegExp(d));
  await viewer.context().close();
});

test('3.8: with containment on, every card can be moved and resized, and stays there', async ({ browser }) => {
  const tag = `Free${Date.now()}`;
  const parent = await object(extra.capability, `${tag} Parent`);
  const kidA = await object(extra.capability, `${tag} KidA`, { parentId: parent });
  const kidB = await object(extra.capability, `${tag} KidB`, { parentId: parent });
  const loose = await object(extra.capability, `${tag} Loose`);
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: parent, x: 0, y: 0 }, { objectId: kidA, x: 900, y: 600 }, { objectId: kidB, x: 900, y: 800 }, { objectId: loose, x: 900, y: 0 }]);
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'update_settings', settings: { showContainment: true, snapToGrid: false } }] });
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  const box = async (name: string) => (await card(page, name).boundingBox())!;
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(3);
  const movedBy = async (name: string, dx = 150, dy = 90) => {
    const before = await box(name);
    const zoom = await page.locator('.react-flow__viewport').evaluate((e) => new DOMMatrix((e as HTMLElement).style.transform).a);
    await dragBy(page, name, dx * zoom, dy * zoom);
    await saved(page);
    await page.waitForTimeout(400);
    const after = await box(name);
    near(after.x - before.x, dx * zoom);
    near(after.y - before.y, dy * zoom);
    return after;
  };
  const resize = async (name: string) => {
    const before = await box(name);
    await card(page, name).click({ position: { x: 12, y: 12 } });
    const handle = page.locator('.react-flow__node.selected .react-flow__resize-control.handle.bottom.right');
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 2, h.y + h.height / 2);
    await page.mouse.move(h.x + h.width / 2 + 60, h.y + h.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    await saved(page);
    await page.waitForTimeout(400);
    const after = await box(name);
    expect(after.width).toBeGreaterThan(before.width + 20);
    expect(after.height).toBeGreaterThan(before.height + 10);
    return after;
  };

  // Each kind of card moves and keeps its place: a card on its own, a parent, and a child within its parent.
  await movedBy(`${tag} Loose`);
  await movedBy(`${tag} Parent`);
  // And each resizes, which gives the child room to move within its parent.
  await resize(`${tag} Parent`);
  await resize(`${tag} KidB`);
  await resize(`${tag} Loose`);
  await movedBy(`${tag} KidA`, 30, 30);

  // Moving a child did not change its place in the model, and it survives a reload.
  expect((await s.viewer.get(`${s.W}/objects/${kidA}`)).parentId).toBe(parent);
  const before = { a: await box(`${tag} KidA`), b: await box(`${tag} KidB`), p: await box(`${tag} Parent`) };
  await page.reload();
  await expect(card(page, `${tag} KidA`)).toBeVisible();
  await page.waitForTimeout(500);
  const scale = (await box(`${tag} Parent`)).width / before.p.width;
  near((await box(`${tag} KidA`)).x - (await box(`${tag} Parent`)).x, (before.a.x - before.p.x) * scale);
  near((await box(`${tag} KidB`)).width, before.b.width * scale);

  // None of it touched the layout used when the display is off.
  const stored = await s.viewer.get(`${s.W}/diagrams/${d}`);
  expect(stored.elements.find((e: any) => e.objectId === kidA)).toMatchObject({ x: 900, y: 600 });

  // Dragged clear of its parent, a child leaves it once that is confirmed, and that does change the model (2.5).
  await dragBy(page, `${tag} KidA`, 0, 420);
  await page.getByRole('dialog').getByRole('button', { name: 'Remove the relationship' }).click();
  await expect.poll(async () => (await s.viewer.get(`${s.W}/objects/${kidA}`)).parentId).toBeNull();
  await page.context().close();
});

test('3.20: expanding shows children in place, and collapsing rolls their relationships up', async ({ browser }) => {
  const tag = `Expand${Date.now()}`;
  const parent = await object(extra.capability, `${tag} Parent`);
  const kid = await object(extra.capability, `${tag} Kid`, { parentId: parent });
  await object(extra.capability, `${tag} Second`, { parentId: parent });
  const app = await object(s.types.application, `${tag} App`);
  await relate(rels.realises, app, kid);
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: parent, x: 0, y: 0 }, { objectId: app, x: 800, y: 0 }]);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  await expect(card(page, `${tag} Kid`)).toHaveCount(0);

  await page.getByRole('button', { name: `Expand ${tag} Parent` }).click();
  await expect(card(page, `${tag} Kid`)).toBeVisible();
  await expect(card(page, `${tag} Second`)).toBeVisible();
  await saved(page);
  const box = async (name: string) => (await card(page, name).boundingBox())!;
  await expect(async () => {
    const p = await box(`${tag} Parent`);
    const c = await box(`${tag} Kid`);
    expect(c.x).toBeGreaterThanOrEqual(p.x);
    expect(c.x + c.width).toBeLessThanOrEqual(p.x + p.width + 1);
  }).toPass();
  // The relationship already in the model comes with it.
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  // Collapsed, the child goes and its relationship draws to the parent. The diagram remembers.
  await page.getByRole('button', { name: `Collapse ${tag} Parent` }).click();
  await expect(card(page, `${tag} Kid`)).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(card(page, `${tag} Parent`)).toBeVisible();
  await expect(card(page, `${tag} Kid`)).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  // A viewer can open it too, and that changes nothing for anyone else.
  const viewer = await signIn(browser, 'viewer', s);
  await openCanvas(viewer, d);
  await viewer.getByRole('button', { name: `Expand ${tag} Parent` }).click();
  await expect(card(viewer, `${tag} Kid`)).toBeVisible();
  const stored = await s.viewer.get(`${s.W}/diagrams/${d}`);
  expect(stored.diagram.settings.collapsed).toEqual([parent]);
  await viewer.context().close();

  await page.getByRole('button', { name: `Expand ${tag} Parent` }).click();
  await expect(card(page, `${tag} Kid`)).toBeVisible();
  await page.context().close();
});

test('2.5: dropping an object into a parent creates the relationship, shown once the parent stops being drawn around it', async ({ browser }) => {
  const tag = `Rel${Date.now()}`;
  const parent = await object(extra.capability, `${tag} Parent`);
  const app = await object(s.types.application, `${tag} App`);
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: parent, x: 0, y: 0 }, { objectId: app, x: 700, y: 0 }]);
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'update_settings', settings: { showContainment: true } }] });
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  const a = (await card(page, `${tag} App`).boundingBox())!;
  const p = (await card(page, `${tag} Parent`).boundingBox())!;
  await dragBy(page, `${tag} App`, p.x + p.width / 2 - (a.x + a.width / 2), p.y + p.height / 2 - (a.y + a.height / 2));
  await expect.poll(async () => (await s.viewer.get(`${s.W}/objects/${app}`)).parentId).toBe(parent);
  await saved(page);
  const links = await s.viewer.get(`${s.W}/relationships?objectId=${app}&limit=10`);
  expect(links.map((r: any) => [r.relationshipTypeId, r.sourceId, r.targetId])).toEqual([[rels.realises, app, parent]]);
  // Inside its parent the line says nothing new, so it is drawn only when the display is off.
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await (await containmentSwitch(page)).uncheck();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.context().close();
});

test('2.5, 1.7: when several relationships fit, nesting on a diagram asks which one to apply', async ({ browser }) => {
  const tag = `Ask${Date.now()}`;
  const made = async (name: string) => (await s.admin.post(`${s.M}/object-types`, { name: `${tag} ${name}`, pluralName: `${tag} ${name}s` })).id as string;
  const unit = await made('Unit');
  const tool = await made('Tool');
  const relType = async (name: string, inverseName: string) => (await s.admin.post(`${s.M}/relationship-types`, { name, inverseName, sourceTypeId: unit, targetTypeId: tool })).id as string;
  const operates = await relType('operates', 'is operated by');
  const funds = await relType('funds', 'is funded by');
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} View`, renderer: 'graph', defaultLayout: 'manual', objectTypeIds: [unit, tool] })).id as string;
  const parent = await object(unit, `${tag} Sales`);
  const cancelled = await object(tool, `${tag} Cancelled`);
  const chosen = await object(tool, `${tag} Chosen`);
  const linked = await object(tool, `${tag} Linked`);
  const fromForm = await object(tool, `${tag} Form`);
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: funds, sourceId: parent, targetId: linked });
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} D`, diagramTypeId: dt })).id as string;
  await place(d, [parent, cancelled, chosen, linked, fromForm].map((objectId, i) => ({ objectId, x: i ? 900 : 0, y: (i - 1) * 140 })));
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'update_settings', settings: { showContainment: true } }] });

  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  const drop = async (name: string) => {
    const a = (await card(page, `${tag} ${name}`).boundingBox())!;
    const p = (await card(page, `${tag} Sales`).boundingBox())!;
    await dragBy(page, `${tag} ${name}`, p.x + p.width / 2 - (a.x + a.width / 2), p.y + p.height / 2 - (a.y + a.height / 2));
  };
  const parentOf = async (id: string) => (await s.viewer.get(`${s.W}/objects/${id}`)).parentId;
  const links = async (id: string) => (await s.viewer.get(`${s.W}/relationships?objectId=${id}&limit=10`)).map((r: any) => r.relationshipTypeId);
  const dialog = page.getByRole('dialog');

  // Cancelling leaves everything as it was.
  await drop('Cancelled');
  await expect(dialog).toContainText(`How is ${tag} Cancelled related to ${tag} Sales?`);
  await expect(dialog.getByRole('button', { name: `${tag} Sales operates ${tag} Cancelled` })).toBeVisible();
  // Nesting always stands for a relationship.
  await expect(dialog.getByRole('button', { name: /without/i })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await parentOf(cancelled)).toBeNull();
  expect(await links(cancelled)).toEqual([]);

  // The choice is the relationship created.
  await drop('Chosen');
  await dialog.getByRole('button', { name: `${tag} Sales funds ${tag} Chosen` }).click();
  await expect.poll(() => parentOf(chosen)).toBe(parent);
  expect(await links(chosen)).toEqual([funds]);
  await saved(page);

  // Taking it out asks first, and then archives the relationship that made it a child (2.5).
  const edges = page.locator('.react-flow__edge');
  const before = await edges.count();
  await dragBy(page, `${tag} Chosen`, 900, 0);
  await expect(dialog).toContainText(`Take ${tag} Chosen out of ${tag} Sales?`);
  await dialog.getByRole('button', { name: 'Remove the relationship' }).click();
  await expect.poll(() => parentOf(chosen)).toBeNull();
  expect(await links(chosen)).toEqual([]);
  await expect(edges).toHaveCount(before);
  await saved(page);

  // One already between them answers the question.
  await drop('Linked');
  await expect.poll(() => parentOf(linked)).toBe(parent);
  await expect(dialog).toHaveCount(0);
  expect(await links(linked)).toEqual([funds]);
  await saved(page);

  // The details panel asks too, for a new parent only.
  await card(page, `${tag} Form`).click();
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details.getByLabel(/^Relationship to create/)).toHaveCount(0);
  await details.getByLabel('Find a parent').fill(`${tag} Sales`);
  await details.getByLabel('Inside').selectOption({ label: `${tag} Sales` });
  await details.getByLabel(/^Relationship to create/).selectOption({ label: `${tag} Unit operates ${tag} Tool` });
  await details.getByRole('button', { name: /^Save/ }).click();
  await expect.poll(() => parentOf(fromForm)).toBe(parent);
  expect(await links(fromForm)).toEqual([operates]);
  await page.context().close();
});

test('1.7: an administrator turns containment on or off for a relationship type, and it starts on', async ({ browser }) => {
  const tag = `Flag${Date.now()}`;
  const made = async (name: string) => (await s.admin.post(`${s.M}/object-types`, { name: `${tag} ${name}`, pluralName: `${tag} ${name}s` })).id as string;
  const box = await made('Box');
  const item = await made('Item');
  const parent = await object(box, `${tag} Parent`);
  const page = await signIn(browser, 'admin', s);
  await page.goto(`${WEB}/settings/metamodel#${box}`);
  await expect(page.getByRole('button', { name: 'Add containment rule' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add relationship type' }).click();
  await page.getByLabel(/^Name/).last().fill('holds');
  await page.getByLabel(/^Inverse name/).fill('is held by');
  await page.getByLabel('Target type').selectOption({ label: `${tag} Item` });
  const flag = page.getByRole('checkbox', { name: /^Allow containment/ });
  await expect(flag).toBeChecked();
  await page.getByRole('button', { name: 'Create relationship type' }).click();
  const type = () => s.viewer.get(s.M).then((m: any) => m.relationshipTypes.find((r: any) => r.sourceTypeId === box));
  await expect.poll(async () => (await type())?.containment).toBe(true);

  await page.getByRole('button', { name: `holds ${tag} Item` }).click();
  await expect(page.getByText('allows containment')).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).last().click();
  await flag.uncheck();
  await page.getByRole('button', { name: 'Save relationship type' }).click();
  await expect.poll(async () => (await type()).containment).toBe(false);
  await expect(page.getByText('no containment')).toBeVisible();
  await page.context().close();

  await expect(object(item, `${tag} Refused`, { parentId: parent })).rejects.toThrow(/does not let/);
});

test('3.30: a hierarchy diagram is drawn from a relationship, to a depth, and can be rearranged', async ({ browser }) => {
  const tag = `Tree${Date.now()}`;
  const broader = (await s.admin.get(s.M)).relationshipTypes.find((t: any) => t.name === 'is broader than').id as string;
  const [rootA, rootB, kid, grandkid, beyond] = await Promise.all(['Alpha', 'Bravo', 'Kid', 'Grandkid', 'Beyond'].map((n) => object(extra.capability, `${tag} ${n}`))) as [string, string, string, string, string];
  await relate(broader, rootA, kid);
  await relate(broader, kid, grandkid);
  await relate(broader, grandkid, beyond);

  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams`);
  await page.getByRole('button', { name: 'New hierarchy diagram' }).click();
  const dialog = page.getByRole('dialog', { name: 'New hierarchy diagram' });
  await dialog.getByLabel('Name').fill(`${tag} diagram`);
  await dialog.getByLabel('Diagram type').selectOption(s.landscape);
  await dialog.getByLabel(/^Hierarchy/).selectOption({ label: 'Capability is broader than Capability' });
  await dialog.getByLabel('Depth').fill('2');
  await dialog.getByLabel('Find root objects').fill(tag);
  // Only the tops of the hierarchy are offered, and which those are follows the direction chosen.
  await expect(dialog.getByRole('checkbox', { name: `${tag} Alpha` })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: new RegExp(`${tag} (Kid|Grandkid|Beyond)`) })).toHaveCount(0);
  // A diagram can still start part-way down, and what is ticked stays ticked when the list narrows again.
  await dialog.getByRole('checkbox', { name: 'Show all objects' }).check();
  await dialog.getByRole('checkbox', { name: `${tag} Kid` }).check();
  await dialog.getByRole('checkbox', { name: 'Show all objects' }).uncheck();
  await expect(dialog.getByRole('checkbox', { name: `${tag} Grandkid` })).toHaveCount(0);
  await expect(dialog.getByRole('checkbox', { name: `${tag} Kid` })).toBeChecked();
  // Unticked, it leaves the list at once, so this is a click: uncheck() would look for it afterwards.
  await dialog.getByRole('checkbox', { name: `${tag} Kid` }).click();
  await expect(dialog.getByRole('checkbox', { name: `${tag} Kid` })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: `${tag} Alpha` }).check();
  await dialog.getByLabel(/^Hierarchy/).selectOption({ label: 'Capability is narrower than Capability' });
  await expect(dialog.getByRole('checkbox', { name: `${tag} Beyond` })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: new RegExp(`${tag} (Alpha|Kid|Grandkid)`) })).toHaveCount(0);
  await dialog.getByLabel(/^Hierarchy/).selectOption({ label: 'Capability is broader than Capability' });
  // A tick does not carry over, as a root of one hierarchy may be a child in another.
  await expect(dialog.getByRole('checkbox', { name: `${tag} Alpha` })).not.toBeChecked();
  // Listed by name, and ticking one moves nothing.
  const roots = dialog.getByRole('group', { name: 'Root objects' }).getByRole('checkbox');
  const names = async () => roots.evaluateAll((boxes) => boxes.map((b) => b.parentElement!.textContent!.trim()));
  expect(await names()).toEqual([`${tag} Alpha`, `${tag} Bravo`]);
  await dialog.getByRole('checkbox', { name: `${tag} Bravo` }).check();
  expect(await names()).toEqual([`${tag} Alpha`, `${tag} Bravo`]);
  // Select all ticks everything listed, partly ticked until then, and unticks it all again.
  const all = dialog.getByRole('checkbox', { name: 'Select all' });
  expect(await all.evaluate((b: HTMLInputElement) => b.indeterminate)).toBe(true);
  await all.check();
  await expect(dialog.getByRole('checkbox', { name: `${tag} Alpha` })).toBeChecked();
  await all.uncheck();
  await expect(dialog.getByRole('checkbox', { name: `${tag} Bravo` })).not.toBeChecked();
  await all.check();
  await dialog.getByRole('button', { name: 'Create diagram' }).click();
  await expect(page).toHaveURL(/\/diagrams\/[0-9a-f-]{36}$/);
  await expect(page.locator('.react-flow')).toBeVisible();
  const diagramId = page.url().split('/').pop()!;

  // Two levels are drawn, one inside the other, and the level past the depth is not.
  await expect(card(page, `${tag} Grandkid`)).toBeVisible();
  await expect(card(page, `${tag} Beyond`)).toHaveCount(0);
  const box = async (name: string) => (await card(page, name).boundingBox())!;
  const isInside = async (inner: string, outer: string) => {
    const i = await box(inner);
    const o = await box(outer);
    return i.x >= o.x && i.y >= o.y && i.x + i.width <= o.x + o.width + 1 && i.y + i.height <= o.y + o.height + 1;
  };
  await expect.poll(() => isInside(`${tag} Kid`, `${tag} Alpha`)).toBe(true);
  expect(await isInside(`${tag} Grandkid`, `${tag} Kid`)).toBe(true);
  expect(await isInside(`${tag} Bravo`, `${tag} Alpha`)).toBe(false);

  // Collapsing and expanding go by what the diagram nests.
  await page.getByRole('button', { name: `Collapse ${tag} Kid` }).click();
  await expect(card(page, `${tag} Grandkid`)).toHaveCount(0);
  await page.getByRole('button', { name: `Expand ${tag} Kid` }).click();
  await expect(card(page, `${tag} Grandkid`)).toBeVisible();
  await saved(page);

  // A card holding another is picked up by its header, as its middle is the card inside it, and at the left, clear of the details panel.
  const dragHeader = async (name: string, dx: number, dy: number) => {
    const b = await box(name);
    await page.mouse.move(b.x + 20, b.y + 16);
    await page.mouse.down();
    await page.mouse.move(b.x + 22, b.y + 16);
    await page.mouse.move(b.x + 20 + dx, b.y + 16 + dy, { steps: 10 });
    await page.mouse.up();
  };

  // Dropped on the other root, it moves there, and the model gains the relationship.
  const kidBox = await box(`${tag} Kid`);
  const bravoBox = await box(`${tag} Bravo`);
  await dragHeader(`${tag} Kid`, bravoBox.x + bravoBox.width / 2 - (kidBox.x + kidBox.width / 2), bravoBox.y + bravoBox.height / 2 - (kidBox.y + kidBox.height / 2));
  await expect.poll(() => isInside(`${tag} Kid`, `${tag} Bravo`)).toBe(true);
  await saved(page);
  const links = async () => (await s.viewer.get(`${s.W}/diagrams/${diagramId}`)).diagram.settings.hierarchy;
  expect((await links())[kid].parentId).toBe(rootB);
  const fromKid = await s.viewer.get(`${s.W}/relationships?objectId=${kid}&limit=50`);
  expect(fromKid.some((r: any) => r.sourceId === rootB && r.targetId === kid)).toBe(true);

  // Dropped clear, only this diagram changes.
  const before = (await s.viewer.get(`${s.W}/objects/${kid}`)).parentId;
  await saved(page);
  await dragHeader(`${tag} Kid`, 0, 320);
  await expect.poll(async () => (await links())[kid]).toBeUndefined();
  expect((await s.viewer.get(`${s.W}/objects/${kid}`)).parentId).toBe(before);
  await page.reload();
  await expect(card(page, `${tag} Kid`)).toBeVisible();
  await expect.poll(() => isInside(`${tag} Kid`, `${tag} Bravo`)).toBe(false);
  expect(await isInside(`${tag} Grandkid`, `${tag} Kid`)).toBe(true);
});

test('3.8, 2.5: children draw inside their parent, and dragging in and out changes the hierarchy', async ({ browser }) => {
  const tag = `Nest${Date.now()}`;
  const parent = await object(extra.capability, `${tag} Parent`);
  const inside = await object(extra.capability, `${tag} Inside`, { parentId: parent });
  const loose = await object(extra.capability, `${tag} Loose`);
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: parent, x: 0, y: 0 }, { objectId: inside, x: 800, y: 500 }, { objectId: loose, x: 800, y: 0 }]);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  const box = async (name: string) => (await card(page, name).boundingBox())!;
  await expect(card(page, `${tag} Inside`)).toBeVisible();
  const drawnInside = () => expect(async () => {
    const p = await box(`${tag} Parent`);
    const c = await box(`${tag} Inside`);
    expect(c.x).toBeGreaterThanOrEqual(p.x);
    expect(c.x + c.width).toBeLessThanOrEqual(p.x + p.width + 1);
    expect(c.y + c.height).toBeLessThanOrEqual(p.y + p.height + 1);
  }).toPass();

  // A new diagram draws containment, and the toolbar has no switch for it.
  await drawnInside();
  await expect(page.getByRole('button', { name: 'Containment' })).toHaveCount(0);

  // Switched off in the diagram's properties, the saved layout comes back, and on again it is drawn.
  await (await containmentSwitch(page)).uncheck();
  await saved(page);
  await expect(async () => {
    const c = await box(`${tag} Inside`);
    const q = await box(`${tag} Parent`);
    expect(c.x).toBeGreaterThan(q.x + q.width);
  }).toPass();
  await (await containmentSwitch(page)).check();
  await saved(page);
  await drawnInside();

  // Dropping a card on another nests it, in the model and not only on the screen.
  const l = await box(`${tag} Loose`);
  const p = await box(`${tag} Parent`);
  await dragBy(page, `${tag} Loose`, p.x + p.width / 2 - (l.x + l.width / 2), p.y + 30 - (l.y + l.height / 2));
  await expect.poll(async () => (await s.viewer.get(`${s.W}/objects/${loose}`)).parentId).toBe(parent);

  // Switching the display off brings back the saved positions, because nesting never overwrote them.
  await (await containmentSwitch(page)).uncheck();
  await saved(page);
  await expect(async () => {
    const c = await box(`${tag} Inside`);
    const q = await box(`${tag} Parent`);
    expect(c.x).toBeGreaterThan(q.x + q.width);
  }).toPass();
  const saved2 = await s.viewer.get(`${s.W}/diagrams/${d}`);
  expect(saved2.elements.find((e: any) => e.objectId === inside)).toMatchObject({ x: 800, y: 500 });
  await page.context().close();
});

test('3.13: objects sit in their lanes, and move when the model changes', async ({ browser }) => {
  const tag = `Lane${Date.now()}`;
  const high = await object(s.types.application, `${tag} Hi`, { attributes: { criticality: 'High' } });
  const low = await object(s.types.application, `${tag} Lo`, { attributes: { criticality: 'Low' } });
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: high, x: 3000, y: 3000 }, { objectId: low, x: 3300, y: 3000 }]);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  await page.getByText('Lanes and boundaries').click();
  await page.getByLabel('Add a lane for each').selectOption({ label: 'Criticality' });
  await expect(page.locator('.boundary-label', { hasText: 'High' })).toBeVisible();
  await expect(page.locator('.boundary-label', { hasText: 'Low' })).toBeVisible();
  await saved(page);
  const laneOf = async (objectId: string) => {
    const full = await s.viewer.get(`${s.W}/diagrams/${d}`);
    const e = full.elements.find((x: any) => x.objectId === objectId);
    return full.diagram.settings.boundaries.find((b: any) => e.x >= b.x && e.y >= b.y && e.x + e.width <= b.x + b.width && e.y + e.height <= b.y + b.height)?.label;
  };
  await expect.poll(() => laneOf(high)).toBe('High');
  await expect.poll(() => laneOf(low)).toBe('Low');

  // The model decides: changing the attribute moves the card.
  const current = await s.viewer.get(`${s.W}/objects/${low}`);
  await s.architect.patch(`${s.W}/objects/${low}`, { version: current.version, attributes: { criticality: 'High' } });
  await page.reload();
  await expect(card(page, `${tag} Lo`)).toBeVisible();
  await expect.poll(() => laneOf(low)).toBe('High');
  await page.context().close();
});

test('16.1, 2.9: hotkeys create objects of a type, and Ctrl+D makes a uniquely named copy', async ({ browser }) => {
  const tag = `Key${Date.now()}`;
  const d = await diagram(`${tag} D`);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  await page.keyboard.press('a');
  let dialog = page.getByRole('dialog', { name: 'New Application' });
  await dialog.getByLabel('Name (required)').fill(`${tag} One`);
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, `${tag} One`)).toBeVisible();
  await saved(page);

  await page.keyboard.press('Shift+N');
  await page.getByRole('dialog').getByRole('button', { name: /^Capability/ }).click();
  dialog = page.getByRole('dialog', { name: 'New Capability' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');

  await card(page, `${tag} One`).click();
  await page.keyboard.press('Control+d');
  await expect(card(page, `${tag} One copy`)).toBeVisible();
  await saved(page);
  await page.mouse.click(720, 820);
  await card(page, `${tag} One copy`).click();
  await page.keyboard.press('Control+d');
  await expect(card(page, `${tag} One copy copy`)).toBeVisible();
  await page.context().close();
});

test('12.7, 12.4: a diagram downloads as a real PNG or SVG in either theme, and as data', async ({ browser }) => {
  const tag = `Img${Date.now()}`;
  const a = await object(s.types.application, `${tag} App`);
  const b = await object(s.types.technology, `${tag} Tech`);
  await relate(s.rels.runsOn, a, b);
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: a, x: 0, y: 0 }, { objectId: b, x: 400, y: 200 }]);
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  await expect(card(page, `${tag} Tech`)).toBeVisible();
  const exportAs = async (format: 'png' | 'svg', theme: 'Light' | 'Dark') => {
    await page.getByRole('button', { name: 'Export' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Format').selectOption(format);
    await dialog.getByLabel('Theme').selectOption({ label: theme });
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download picture' }).click()]);
    expect(download.suggestedFilename()).toBe(`${tag} D.${format}`);
    return readFile(await download.path());
  };
  const light = await exportAs('png', 'Light');
  const dark = await exportAs('png', 'Dark');
  expect(light.subarray(1, 4).toString()).toBe('PNG');
  expect(dark.subarray(1, 4).toString()).toBe('PNG');
  expect(light.length).toBeGreaterThan(5000);
  expect(light.equals(dark)).toBe(false);
  const svg = (await exportAs('svg', 'Dark')).toString();
  expect(svg).toContain('<svg');
  expect(svg).toContain(`${tag} Tech`);

  // The user's own theme comes back afterwards.
  await page.locator('.canvas-toolbar select').selectOption('light');
  await exportAs('png', 'Dark');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

  await page.getByRole('button', { name: 'Export' }).click();
  const [json] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: 'Download data as JSON' }).click()]);
  const data = JSON.parse(await readFile(await json.path(), 'utf8'));
  expect(data.objects).toHaveLength(2);
  await page.context().close();
});

test('12.7, 3.43: a callout\'s line to its card is drawn in an exported picture, in either theme', async ({ browser }) => {
  const tag = `ImgCallout${Date.now()}`;
  const a = await object(s.types.application, `${tag} App`);
  const d = await diagram(`${tag} D`);
  await place(d, [{ objectId: a, x: 0, y: 0 }]);
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'set_callout', id: crypto.randomUUID(), callout: { objectId: a, text: 'Retire in Q3', dx: 320, dy: 0 } }] });
  const page = await signIn(browser, 'architect', s);
  await openCanvas(page, d);
  await page.getByRole('button', { name: new RegExp(`callouts? on ${tag} App`) }).click();
  await expect(page.locator('.callout-line line')).toHaveCount(1);
  for (const theme of ['Light', 'Dark'] as const) {
    await page.getByRole('button', { name: 'Export' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Format').selectOption('svg');
    await dialog.getByLabel('Theme').selectOption({ label: theme });
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download picture' }).click()]);
    const svg = await readFile(await download.path(), 'utf8');
    expect(svg).toContain('Retire in Q3');
    // The export copies an svg's own style and not its children's, so the line takes its paint from there.
    const line = svg.match(/<svg[^>]*class="callout-line"[^>]*>/)?.[0] ?? '';
    expect(line, theme).toMatch(/[";\s]stroke: rgb\(/);
  }
  await page.context().close();
});

test('3.14: a matrix shows relationships, and they are made and removed from the cell', async ({ browser }) => {
  const tag = `Mx${Date.now()}`;
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} grid`, renderer: 'matrix', objectTypeIds: [s.types.application, extra.capability] })).id;
  const a1 = await object(s.types.application, `${tag} App 1`);
  await object(s.types.application, `${tag} App 2`);
  const c1 = await object(extra.capability, `${tag} Cap 1`);
  await relate(rels.realises, a1, c1);
  const page = await signIn(browser, 'architect', s);
  await page.getByRole('button', { name: 'New diagram' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(`${tag} Map`);
  await dialog.getByLabel('Diagram type').selectOption(dt);
  await expect(dialog.getByRole('button', { name: 'Create diagram' })).toBeDisabled();
  await dialog.getByLabel('Rows').selectOption({ label: 'Applications' });
  await dialog.getByLabel('Columns').selectOption({ label: 'Capabilitys' });
  await dialog.getByRole('button', { name: 'Create diagram' }).click();
  await expect(page.locator('.view-header')).toContainText(`${tag} Map`);

  await page.getByLabel('Filter rows').fill(tag);
  await page.getByLabel('Filter columns').fill(tag);
  const filled = page.getByRole('button', { name: `${tag} App 1 and ${tag} Cap 1: realises` });
  await expect(filled).toBeVisible();
  // An empty cell creates the only relationship the diagram type allows.
  await page.getByRole('button', { name: `${tag} App 2 and ${tag} Cap 1: not related` }).click();
  await expect(page.getByRole('button', { name: `${tag} App 2 and ${tag} Cap 1: realises` })).toBeVisible();
  // A filled cell asks first, because removing it changes the model.
  await filled.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete from the model' }).click();
  await expect(page.getByRole('button', { name: `${tag} App 1 and ${tag} Cap 1: not related` })).toBeVisible();
  expect((await s.viewer.post(`${s.W}/relationships/query`, { objectId: a1 })).total).toBe(0);
  await page.context().close();
});

test('3.14: the axes, relationships and filters of a matrix change after it is made', async ({ browser }) => {
  const tag = `Mc${Date.now()}`;
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} grid`, renderer: 'matrix', objectTypeIds: [s.types.application, extra.capability] })).id;
  const provides = (await s.admin.post(`${s.M}/relationship-types`, { name: `${tag} provides`, inverseName: `${tag} is provided by`, sourceTypeId: extra.saas, targetTypeId: extra.capability })).id;
  const plain = await object(s.types.application, `${tag} App`);
  const cloud = await object(extra.saas, `${tag} Cloud`);
  const cap = await object(extra.capability, `${tag} Cap`);
  await relate(rels.realises, plain, cap);
  await relate(provides, cloud, cap);
  const id = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Map`, diagramTypeId: dt, matrix: { rowTypeId: s.types.application, columnTypeId: extra.capability } })).id;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  const cell = (row: string, column: string) => page.locator('table.matrix').getByLabel(new RegExp(`^${row} and ${column}:`));

  // Filters are this person's own until saved, and then open with the diagram.
  await page.getByLabel('Filter rows').fill(tag);
  await page.getByLabel('Filter columns').fill(tag);
  await expect(page.getByRole('button', { name: 'Reset view' })).toBeVisible();
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Filter rows')).toHaveValue(tag);

  // A relationship defined on the subtype shows.
  await expect(cell(`${tag} Cloud`, `${tag} Cap`)).toHaveText('●');
  await expect(cell(`${tag} App`, `${tag} Cap`)).toHaveText('●');

  // Showing only that one leaves nothing to make in the plain application's cell.
  await page.getByRole('button', { name: 'Axes and relationships' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('All relationships between them').uncheck();
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByLabel(`SaaS ${tag} provides Capability`).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(cell(`${tag} App`, `${tag} Cap`)).toHaveText('');
  await expect(page.getByRole('button', { name: new RegExp(`^${tag} App and`) })).toHaveCount(0);
  await expect(cell(`${tag} Cloud`, `${tag} Cap`)).toHaveText('●');

  // Other axes bring back every relationship and clear the filters typed for the old ones.
  await page.getByRole('button', { name: 'Axes and relationships' }).click();
  await dialog.getByLabel('Rows').selectOption({ label: 'Capabilitys' });
  await dialog.getByLabel('Columns').selectOption({ label: 'Applications' });
  await expect(dialog.getByLabel('All relationships between them')).toBeChecked();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Filter rows')).toHaveValue('');
  await page.getByLabel('Filter rows').fill(tag);
  await page.getByLabel('Filter columns').fill(tag);
  await expect(cell(`${tag} Cap`, `${tag} App`)).toHaveText('●');
  await page.context().close();
});

test('3.44: a matrix showing one relationship type shows its values in the cells, coloured with a legend', async ({ browser }) => {
  const tag = `Mv${Date.now()}`;
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} grid`, renderer: 'matrix', objectTypeIds: [s.types.application, extra.capability] })).id;
  const supports = (await s.admin.post(`${s.M}/relationship-types`, { name: `${tag} supports`, inverseName: `${tag} is supported by`, sourceTypeId: s.types.application, targetTypeId: extra.capability })).id;
  await s.admin.post(`${s.M}/relationship-types/${supports}/attributes`, { name: 'Fit', type: 'single_select', options: ['Poor', 'Good'] });
  const [app1, app2, app3] = [await object(s.types.application, `${tag} App 1`), await object(s.types.application, `${tag} App 2`), await object(s.types.application, `${tag} App 3`)];
  const cap = await object(extra.capability, `${tag} Cap`);
  const valued = (sourceId: string, fit?: string) => s.architect.post(`${s.W}/relationships`, { relationshipTypeId: supports, sourceId, targetId: cap, attributes: fit ? { fit } : {} });
  await valued(app1, 'Good');
  await valued(app2, 'Poor');
  await valued(app3);
  const id = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Map`, diagramTypeId: dt, matrix: { rowTypeId: s.types.application, columnTypeId: extra.capability, rowQ: tag, columnQ: tag } })).id;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  const cell = (row: string) => page.locator('table.matrix').getByLabel(new RegExp(`^${tag} ${row} and ${tag} Cap:`));
  await expect(cell('App 1')).toHaveText('●');

  // With every relationship between the axes on show, the cells have no single attribute to show.
  await page.getByRole('button', { name: 'Axes and relationships' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Cells show')).toHaveCount(0);
  await dialog.getByLabel('All relationships between them').uncheck();
  await dialog.getByLabel(`Application ${tag} supports Capability`).check();
  await dialog.getByLabel('Cells show').selectOption({ label: 'Fit' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(cell('App 1')).toHaveText('Good');
  await expect(cell('App 2')).toHaveText('Poor');
  // A relationship without a value is still marked.
  await expect(cell('App 3')).toHaveText('●');
  await expect(cell('App 1')).toHaveAttribute('title', new RegExp(`${tag} supports \\(Fit: Good\\)`));
  const legend = page.getByLabel('Legend');
  await expect(legend).toContainText('Fit');
  await expect(legend).toContainText('Poor');
  await expect(legend).toContainText('Good');
  const background = (row: string) => cell(row).locator('xpath=ancestor::td').evaluate((td) => getComputedStyle(td).backgroundColor);
  expect(await background('App 1')).not.toBe(await background('App 2'));

  // Everyone opens it that way, and A dot goes back.
  await page.reload();
  await expect(cell('App 1')).toHaveText('Good');
  await page.getByRole('button', { name: 'Axes and relationships' }).click();
  await dialog.getByLabel('Cells show').selectOption({ label: 'A dot' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(cell('App 1')).toHaveText('●');
  await expect(page.getByLabel('Legend')).toHaveCount(0);
  await page.context().close();
});

test('11.7: a matrix is shared from its page, and its maker chooses whether viewers see people\'s names', async ({ browser }) => {
  const tag = `Ms${Date.now()}`;
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} grid`, renderer: 'matrix', objectTypeIds: [s.types.application, extra.capability] })).id;
  const owns = (await s.admin.post(`${s.M}/relationship-types`, { name: `${tag} owned for`, inverseName: `${tag} owns`, sourceTypeId: s.types.application, targetTypeId: extra.capability })).id;
  await s.admin.post(`${s.M}/relationship-types/${owns}/attributes`, { name: 'Owner', type: 'user' });
  const member = (await s.admin.get(`/orgs/${s.org}/members`))[0] as { id: string; name: string };
  const app = await object(s.types.application, `${tag} App`);
  const cap = await object(extra.capability, `${tag} Cap`);
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: owns, sourceId: app, targetId: cap, attributes: { owner: member.id } });
  const ownerAttr = (await s.admin.get(s.M)).relationshipTypes.find((r: any) => r.id === owns).attributes[0].id;
  const id = (await s.architect.post(`${s.W}/diagrams`, {
    name: `${tag} Map`, diagramTypeId: dt, matrix: { rowTypeId: s.types.application, columnTypeId: extra.capability, relationshipTypeIds: [owns], cellAttributeId: ownerAttr, rowQ: tag, columnQ: tag },
  })).id;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  const cell = (p: Page) => p.locator('table.matrix').getByLabel(new RegExp(`^${tag} App and ${tag} Cap:`));
  await expect(cell(page)).toHaveText(member.name);

  const makeLink = async (showPeople: boolean) => {
    await page.getByRole('button', { name: 'Share' }).click();
    const dialog = page.getByRole('dialog', { name: 'Share this diagram' });
    await expect(dialog).toContainText('as it is when they open or reload the page');
    await expect(dialog.getByLabel("Show people's names")).not.toBeChecked();
    if (showPeople) await dialog.getByLabel("Show people's names").check();
    await dialog.getByRole('button', { name: 'Create link' }).click();
    const link = await dialog.getByLabel('Share link').inputValue();
    await dialog.getByRole('button', { name: 'Done' }).click();
    return link;
  };
  const hidden = await makeLink(false);
  const shown = await makeLink(true);
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByRole('dialog').getByText("hides people's names")).toHaveCount(1);
  await expect(page.getByRole('dialog').getByText("shows people's names")).toHaveCount(1);
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();

  // Someone with no account opens each: the saved view, no Share or Export, and names only if allowed.
  const visitor = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await visitor.goto(hidden);
  await expect(cell(visitor)).toHaveText('●');
  await expect(visitor.getByLabel('Filter rows')).toHaveValue(tag);
  await expect(visitor.getByRole('button', { name: 'Share' })).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: 'Export' })).toHaveCount(0);
  await visitor.goto(shown);
  await expect(cell(visitor)).toHaveText(member.name);
  await visitor.context().close();
  await page.context().close();
});

test('3.42: a matrix rolls its relationships up to a collapsed parent', async ({ browser }) => {
  const tag = `Mr${Date.now()}`;
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} grid`, renderer: 'matrix', objectTypeIds: [s.types.application, extra.capability] })).id;
  const broader = (await s.admin.get(s.M)).relationshipTypes.find((r: any) => r.name === 'is broader than').id;
  const [parent, one, two] = [await object(extra.capability, `${tag} Finance`), await object(extra.capability, `${tag} Ledger`), await object(extra.capability, `${tag} Payroll`)];
  await relate(broader, parent, one);
  await relate(broader, parent, two);
  const erp = await object(s.types.application, `${tag} ERP`);
  await relate(rels.realises, erp, one);
  await relate(rels.realises, erp, two);
  const id = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Map`, diagramTypeId: dt, matrix: { rowTypeId: extra.capability, columnTypeId: s.types.application, rowQ: `${tag} Fin`, columnQ: tag } })).id;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  const cell = (row: string) => page.locator('table.matrix').getByLabel(new RegExp(`^${tag} ${row} and ${tag} ERP:`));
  await expect(cell('Finance')).toHaveText('');

  await page.getByRole('button', { name: 'Axes and relationships' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Row hierarchy').selectOption({ label: 'Capability is broader than Capability' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  // Collapsed, the parent gathers both, and its cell says which objects hold them.
  await expect(cell('Finance')).toHaveText('2');
  await expect(cell('Ledger')).toHaveCount(0);
  await cell('Finance').click();
  await expect(dialog.getByRole('region', { name: 'Held beneath' }).getByRole('listitem')).toHaveCount(2);
  await expect(dialog).toContainText(`${tag} Ledger is realised by ${tag} ERP`);
  await dialog.getByRole('listitem').filter({ hasText: 'Payroll' }).getByRole('button', { name: 'Delete from the model' }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(cell('Finance')).toHaveText('1');

  // Expanded, each object has its own, and the parent none. Saving keeps it open.
  await page.getByRole('button', { name: `Expand ${tag} Finance` }).click();
  await expect(cell('Finance')).toHaveText('');
  await expect(cell('Ledger')).toHaveText('●');
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
  await page.reload();
  await expect(cell('Ledger')).toHaveText('●');
  await page.getByLabel('Open rows').selectOption({ label: 'Top level only' });
  await expect(cell('Ledger')).toHaveCount(0);
  await expect(cell('Finance')).toHaveText('1');
  await page.context().close();
});

test('3.15: a catalogue diagram is a sortable table that keeps its columns', async ({ browser }) => {
  const tag = `Cd${Date.now()}`;
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} list`, renderer: 'catalogue', objectTypeIds: [s.types.technology] })).id;
  await s.admin.post(`${s.M}/object-types/${s.types.technology}/attributes`, { name: `Rank ${tag}`, type: 'number' }).catch(() => undefined);
  const m = await s.viewer.get(s.M);
  const key = m.objectTypes.find((t: any) => t.id === s.types.technology).attributes.find((a: any) => a.name === `Rank ${tag}`).key;
  const id = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Table`, diagramTypeId: dt, catalogue: { objectTypeId: s.types.technology, attributeKeys: [key] } })).id;
  await object(s.types.technology, `${tag} Alpha`, { attributes: { [key]: 1 } });
  await object(s.types.technology, `${tag} Beta`, { attributes: { [key]: 2 } });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  const header = page.getByRole('columnheader', { name: `Rank ${tag}` });
  await expect(header).toBeVisible();
  await header.getByRole('button').click();
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(page.locator('table.catalogue tbody tr').first()).toContainText(`${tag} Beta`);
  await expect.poll(async () => (await s.viewer.get(`${s.W}/diagrams/${id}/info`)).settings.catalogue.dir).toBe('desc');
  await page.reload();
  await expect(page.locator('table.catalogue tbody tr').first()).toContainText(`${tag} Beta`);
  await page.context().close();
});

test('4.6: the explorer starts from a search and expands step by step', async ({ browser }) => {
  const tag = `Ex${Date.now()}`;
  const a = await object(s.types.application, `${tag} Start`);
  const b = await object(s.types.technology, `${tag} Next`);
  const c = await object(s.types.application, `${tag} Further`);
  await relate(s.rels.runsOn, a, b);
  await relate(s.rels.runsOn, c, b);
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/explore`);
  await page.getByLabel('Find an object to start from').fill(`${tag} Start`);
  await page.getByRole('button', { name: new RegExp(`${tag} Start`) }).click();
  const node = (name: string) => page.locator('.explorer-node', { hasText: name });
  await expect(node(`${tag} Next`)).toBeVisible();
  await expect(node(`${tag} Further`)).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Details' })).toContainText(`${tag} Start`);

  await node(`${tag} Next`).click();
  await expect(page.getByRole('complementary', { name: 'Details' })).toContainText(`${tag} Next`);
  await page.getByRole('button', { name: 'Expand neighbours' }).click();
  await expect(node(`${tag} Further`)).toBeVisible();

  // Hovering lights up an object's connections and dims the rest.
  await node(`${tag} Start`).hover();
  await expect(node(`${tag} Further`)).toHaveClass(/dimmed/);
  await expect(node(`${tag} Next`)).toHaveClass(/lit/);
  await page.context().close();
});

test('1.16: an Administrator previews a metamodel file, sees what it adds and changes, and imports it', async ({ browser }) => {
  const name = `Mm${Date.now()}`;
  const org = (await s.admin.post('/orgs', { name })).id as string;
  const ws = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' })).id as string;
  const app = (await s.admin.post(`/orgs/${org}/metamodel/object-types`, { name: 'Application', pluralName: 'Applications' })).id as string;
  const page = await signIn(browser, 'admin', s);
  await page.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, ws]);
  await page.reload();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Metamodel' }).click();
  await page.getByRole('link', { name: 'Import and export' }).click();
  await expect(page.getByRole('heading', { name: 'Import and export' })).toBeVisible();

  const file = JSON.stringify({
    schemaVersion: 1,
    objectTypes: [{ name: 'Application', pluralName: 'Applications', colour: '#aa0000' }, { name: 'Team', pluralName: 'Teams' }],
  });
  await page.locator('input[type=file]').setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  const review = page.getByRole('region', { name: 'Changes from mine.json' });
  // The metamodel as it would be, explored as on this page, with what changes marked.
  const tree = review.getByRole('navigation', { name: 'The metamodel after importing' });
  await expect(review.getByText('1 new object type', { exact: true })).toBeVisible();
  await expect(review.getByText('1 other addition or change', { exact: true })).toBeVisible();
  await expect(tree.getByRole('button', { name: /Application.*Changed/ })).toBeVisible();
  await expect(tree.getByRole('button', { name: /Team.*New/ })).toBeVisible();
  await expect(review.getByRole('heading', { name: /Application/ })).toBeVisible();
  await expect(review.getByText('Changes: Colour')).toBeVisible();
  await tree.getByRole('button', { name: /Team/ }).click();
  await expect(review.getByRole('heading', { name: /Team/ })).toBeVisible();
  // Every change is also listed item by item.
  await review.getByText('Every change, item by item (2)').click();
  await expect(review.getByRole('row', { name: /Update Object type Application Colour/ })).toBeVisible();
  await expect(review.getByRole('row', { name: /Add Object type Team/ })).toBeVisible();
  // Nothing changes until it is confirmed.
  expect((await s.admin.get(`/orgs/${org}/metamodel`)).objectTypes).toHaveLength(1);
  await review.getByRole('button', { name: 'Import these changes' }).click();
  await expect(page.getByRole('status')).toContainText('Imported. 2 changes applied.');
  const m = await s.admin.get(`/orgs/${org}/metamodel`);
  expect(m.objectTypes.map((t: any) => t.name).sort()).toEqual(['Application', 'Team']);
  expect(m.objectTypes.find((t: any) => t.id === app).colour).toBe('#aa0000');
  await page.context().close();
});

test('1.15: an Administrator is pointed to flow-models, imports LeanIX v4 from it, and can draw straight away', async ({ browser }) => {
  const name = `Lx${Date.now()}`;
  const org = (await s.admin.post('/orgs', { name })).id as string;
  const ws = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' })).id as string;
  const page = await signIn(browser, 'admin', s);
  // Signing in pins the seeded organisation and workspace on every load, so these have to be pinned over them.
  await page.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, ws]);
  await page.reload();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Metamodel' }).click();
  // An empty metamodel opens on import and export, which has no templates and links to flow-models.
  await expect(page.getByRole('heading', { name: 'Import and export' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Use template/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'flow-ea/flow-models' })).toHaveAttribute('href', 'https://github.com/flow-ea/flow-models');
  // A file downloaded from it imports too.
  await page.locator('input[type=file]').setInputFiles({ name: 'leanix-v4.json', mimeType: 'application/json', buffer: Buffer.from(modelFile('leanix-v4')) });
  await page.getByRole('region', { name: 'Changes from leanix-v4.json' }).getByRole('button', { name: 'Import these changes' }).click();
  await expect(page.getByRole('link', { name: /IT Component/ }).first()).toBeVisible();

  const metamodel = await s.admin.get(`/orgs/${org}/metamodel`);
  const overview = metamodel.diagramTypes.find((t: any) => t.name === 'Enterprise overview').id as string;
  const d = (await s.admin.post(`/orgs/${org}/workspaces/${ws}/diagrams`, { name: 'Overview', diagramTypeId: overview })).id as string;
  await openCanvas(page, d);
  const palette = page.getByRole('complementary', { name: 'Palette' });
  // Subtypes stay folded away until asked for, so the list starts at 11 rather than 35. The twelfth
  // top-level type, Interface, is drawn as a line between applications, so it is not created as a card (1.20).
  await expect(palette.locator('.palette-type')).toHaveCount(11);
  await expect(palette.getByRole('button', { name: 'Interface', exact: true })).toHaveCount(0);
  await expect(palette.getByRole('button', { name: 'SaaS', exact: true })).toHaveCount(0);
  await palette.getByRole('button', { name: 'Show subtypes of IT Component' }).click();
  await palette.getByRole('button', { name: 'SaaS', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Name (required)').fill('Salesforce');
  await page.getByRole('dialog').getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, 'Salesforce')).toContainText('SaaS');
  await saved(page);
  await page.context().close();
});

test('1.18: a large metamodel is worked through one type at a time', async ({ browser }) => {
  const name = `Mm${Date.now()}`;
  const org = (await s.admin.post('/orgs', { name })).id as string;
  const M = `/orgs/${org}/metamodel`;
  await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' });
  await importModel(s.admin, org, 'leanix-v4');
  const m = await s.admin.get(M);
  const nav = (p: Page) => p.getByRole('navigation', { name: 'Metamodel' });

  const page = await signIn(browser, 'admin', s);
  await page.addInitScript((id) => localStorage.setItem('flow-ea.org', id), org);
  await page.goto(`${WEB}/settings/metamodel`);

  // It opens on one type, with subtypes folded away and no list of everything else.
  await expect(page.getByRole('heading', { name: 'Application', exact: true })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'SaaS' })).toHaveCount(0);
  // Only the type itself: Description and LeanIX fact sheet come from the root type (1.23), and are edited there.
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(1);
  await expect(page.getByRole('cell', { name: 'Description · from Object' })).toBeVisible();
  await nav(page).getByRole('button', { name: 'Expand IT Component' }).click();
  await expect(nav(page).getByRole('link', { name: 'SaaS' })).toBeVisible();

  // Finding a type, and seeing a relationship from either end, inherited included.
  await nav(page).getByRole('searchbox', { name: 'Find a type' }).fill('team');
  await nav(page).getByRole('link', { name: 'Team' }).click();
  await expect(page.getByRole('heading', { name: 'Team', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'owns Microservice' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'owns Application' })).toHaveCount(0);
  await expect(page.locator('li', { has: page.getByRole('button', { name: 'owns Objective' }) })).toContainText('from Organization');
  await page.getByRole('link', { name: 'Microservice' }).click();
  await expect(page.getByRole('button', { name: 'is owned by Team' })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Microservice' })).toHaveAttribute('aria-current', 'true');

  // A cardinality reads from the side you are on, and details wait until asked for.
  await nav(page).getByRole('searchbox', { name: 'Find a type' }).fill('');
  await nav(page).getByRole('link', { name: /^Interface/ }).click();
  const provided = page.getByRole('button', { name: 'is provided by Application' });
  await expect(page.locator('li', { has: provided })).toContainText('Many to one');
  await expect(page.getByText('reads back as')).toHaveCount(0);
  await provided.click();
  await expect(page.getByText('reads back as “is provided by”')).toBeVisible();

  // New things are added where you are, and open once made.
  await page.getByRole('button', { name: 'Add subtype' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Webhook');
  await page.getByLabel('Plural name').fill('Webhooks');
  await expect(page.getByLabel(/^Specialises/)).toHaveValue(m.objectTypes.find((t: any) => t.name === 'Interface').id);
  await page.getByRole('button', { name: 'Create object type' }).click();
  await expect(page.getByRole('heading', { name: 'Webhook', exact: true })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Webhook' })).toHaveAttribute('aria-current', 'true');

  // Deleting it returns to its parent.
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Interface', exact: true })).toBeVisible();

  // A link to something inside a type opens that type with the thing showing, and the back button works.
  const uses = m.relationshipTypes.find((r: any) => r.name === 'uses' && r.attributes.length > 0);
  await page.goto(`${WEB}/settings/metamodel#${uses.attributes[0].id}`);
  await expect(page.getByRole('heading', { name: 'Application', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Total annual cost' })).toBeVisible();
  await nav(page).getByRole('link', { name: /Diagram types/ }).click();
  await expect(page.getByRole('heading', { name: 'Diagram types' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Application', exact: true })).toBeVisible();
  await page.context().close();

  // Reading stays open to everyone else, without the controls.
  await s.admin.post(`/orgs/${org}/members`, { email: 'viewer@example.com', roles: ['viewer'] });
  const viewer = await signIn(browser, 'viewer', s);
  await viewer.addInitScript((id) => localStorage.setItem('flow-ea.org', id), org);
  await viewer.goto(`${WEB}/settings/metamodel`);
  await expect(viewer.getByRole('heading', { name: 'Application', exact: true })).toBeVisible();
  await expect(viewer.getByRole('status')).toContainText('only Administrators can change it');
  await expect(viewer.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Add subtype' })).toHaveCount(0);
  await viewer.context().close();
});

test('15.5: an Administrator must enter their password and type the name to reset to empty', async ({ browser }) => {
  const name = `Reset${Date.now()}`;
  const org = (await s.admin.post('/orgs', { name })).id as string;
  const ws = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' })).id as string;
  await importModel(s.admin, org, 'enterprise-basics');
  await s.admin.post(`/orgs/${org}/members`, { email: 'architect@example.com', roles: ['architect'] });
  const m = await s.admin.get(`/orgs/${org}/metamodel`);
  await s.admin.post(`/orgs/${org}/workspaces/${ws}/objects`, { objectTypeId: m.objectTypes[0].id, name: 'Keep me?' });

  // Only Administrators are offered it.
  const architect = await signIn(browser, 'architect', s);
  await architect.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, ws]);
  await architect.goto(`${WEB}/settings`);
  await expect(architect.getByRole('heading', { name: 'Workspaces' })).toBeVisible();
  await expect(architect.getByRole('heading', { name: `Reset ${name}` })).toHaveCount(0);
  await architect.context().close();

  const page = await signIn(browser, 'admin', s);
  await page.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, ws]);
  await page.goto(`${WEB}/settings`);
  await expect(page.getByRole('heading', { name: `Reset ${name}` })).toBeVisible();

  // Having signed in a moment ago is not enough. The name box appears only after the password.
  await expect(page.getByLabel(`Type ${name} to confirm`)).toHaveCount(0);
  await page.getByRole('button', { name: 'Enter your password to continue' }).click();

  // A wrong password does not get through.
  await page.locator('input[name="password"]').fill('wrong-password');
  await page.locator('[type="submit"]').click();
  await expect(page.locator('input[name="password"]')).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(`^${WEB}`));
  await page.locator('input[name="password"]').fill('admin-dev');
  await page.locator('[type="submit"]').click();

  const box = page.getByLabel(`Type ${name} to confirm`);
  await expect(box).toBeVisible();
  const go = page.getByRole('button', { name: 'Delete everything' });
  await expect(go).toBeDisabled();
  await box.fill(name.toLowerCase());
  await expect(go).toBeDisabled();
  expect((await s.admin.get(`/orgs/${org}/workspaces`))).toHaveLength(1);
  await box.fill(name);
  await go.click();

  await expect(page.getByRole('status').filter({ hasText: 'has been reset to empty' })).toBeVisible();
  expect(await s.admin.get(`/orgs/${org}/workspaces`)).toEqual([]);
  expect((await s.admin.get(`/orgs/${org}/metamodel`)).objectTypes).toEqual([]);
  expect((await s.admin.get(`/orgs/${org}/members`)).length).toBe(2);
  expect((await s.admin.get(s.M)).objectTypes.length).toBeGreaterThan(0);

  // It asks again next time, and the organisation can start over.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Enter your password to continue' })).toBeVisible();
  await page.getByLabel('New workspace').fill('Again');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Domains in Again' })).toBeVisible();
  await page.context().close();
});

test('N10: a new user reaches a first object and relationship from the guided path, with no training', async ({ browser }) => {
  // This checks the path works and is signposted. It is not a usability test, which needs real people.
  const started = Date.now();
  const org = (await apiFor(await token('outsider')).post('/orgs', { name: `Newcomer ${started}` })).id as string;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((id) => localStorage.setItem('flow-ea.org', id), org);
  const page = await context.newPage();
  await page.goto(`${WEB}/settings`);
  await page.locator('input[name="username"]').fill('outsider');
  await page.locator('input[name="password"]').fill('outsider-dev');
  await page.locator('[type="submit"]').click();
  await page.getByLabel('New workspace').fill(`W${started}`);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  // 1.26: the ready-made metamodels are listed, and one imports without a file.
  await page.getByRole('link', { name: 'Import a metamodel' }).click();
  const library = page.getByRole('region', { name: 'From flow-models' });
  await expect(library.getByRole('listitem')).toHaveCount(2);
  await expect(library.getByRole('listitem').filter({ hasText: 'LeanIX v4' })).toContainText('35 object types · 45 relationship types · 5 diagram types');
  await library.getByRole('button', { name: 'Preview Enterprise basics' }).click();
  const review = page.getByRole('region', { name: 'Changes from Enterprise basics' });
  // In an empty metamodel everything is new, which the summary says, and the whole of it can be explored before importing.
  const tree = review.getByRole('navigation', { name: 'The metamodel after importing' });
  await expect(review.getByText('3 new object types', { exact: true })).toBeVisible();
  await expect(tree.getByRole('button', { name: 'Application', exact: true })).toBeVisible();
  await expect(review.getByRole('heading', { name: 'Application' })).toBeVisible();
  await expect(review.getByLabel('Only what changes')).toHaveCount(0);
  await tree.getByRole('button', { name: /Diagram types/ }).click();
  await expect(review.locator('.import-detail').getByText('Application landscape', { exact: true })).toBeVisible();
  await review.getByRole('button', { name: 'Import these changes' }).click();
  await expect(page.getByRole('link', { name: /Application/ }).first()).toBeVisible();
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('link', { name: 'Add your first object' }).click();
  const newObject = page.getByLabel('Create an object of type');
  await newObject.selectOption({ label: 'Application' });
  await page.getByLabel('Name (required)').fill('First app');
  await page.getByRole('button', { name: 'Create Application' }).click();
  await expect(page.getByRole('heading', { name: 'Application: First app' })).toBeVisible();
  await page.getByRole('link', { name: 'Catalogue' }).click();
  await newObject.selectOption({ label: 'Business Capability' });
  await page.getByLabel('Name (required)').fill('First capability');
  await page.getByRole('button', { name: 'Create Business Capability' }).click();
  await expect(page.getByRole('heading', { name: /First capability/ })).toBeVisible();
  await page.getByLabel('Search for an object').fill('First app');
  await page.getByLabel('Related object').selectOption({ label: 'First app' });
  await page.getByRole('button', { name: 'Add relationship' }).click();
  await expect(page.getByRole('link', { name: 'First app' })).toBeVisible();
  expect(Date.now() - started).toBeLessThan(5 * 60_000);
  await context.close();
});
