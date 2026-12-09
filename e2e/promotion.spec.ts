import { expect, test } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

/**
 * Live and its editing workspace (8.8, 8.9), and an initiative promoted to Live (9.3, 9.4). This
 * spec seeds its own organisation and Initiative type, so other specs are unaffected.
 */

let s: Seed;
let editing = '';
let E = '';
let crm = '';
let initiativeId = '';

test.beforeAll(async () => {
  s = await seed();
  crm = (await s.architect.post(`${s.W}/objects`, { objectTypeId: s.types.application, name: 'CRM' })).id;
  const O = `/orgs/${s.org}`;
  editing = (await s.admin.put(`${O}/live`, { liveWorkspaceId: s.ws, editing: { name: 'Changes' } })).editingWorkspaceId;
  E = `${O}/workspaces/${editing}`;
  const initiative = (await s.admin.post(`${s.M}/object-types`, { name: 'Initiative', pluralName: 'Initiatives', carriesChange: true })).id;
  await s.admin.patch(`${s.M}/diagram-types/${s.landscape}`, { objectTypeIds: [s.types.organisation, s.types.application, s.types.technology, initiative] });
  // 3.19 applies to an initiative's diagrams too, so the metamodel joins Initiative to what it changes.
  await s.admin.post(`${s.M}/relationship-types`, { name: 'changes', inverseName: 'is changed by', sourceTypeId: initiative, targetTypeId: s.types.application });

  // In the editing workspace: an initiative that renames CRM, drawn on its own diagram.
  const copy = (await s.architect.get(`${E}/objects?q=CRM`))[0];
  await s.architect.patch(`${E}/objects/${copy.id}`, { version: copy.version, name: 'CRM Cloud' });
  initiativeId = (await s.architect.post(`${E}/objects`, { objectTypeId: initiative, name: 'Move CRM to the cloud' })).id;
  const d = (await s.architect.post(`${E}/diagrams`, { name: 'CRM target', diagramTypeId: s.landscape, subjectObjectId: initiativeId })).id;
  await s.architect.post(`${E}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: copy.id, x: 0, y: 0 }] });
});

test('8.9: Live is read-only in the app, and points to where changes are made', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/objects?type=${s.types.application}`);
  const notice = page.getByRole('status').filter({ hasText: 'Live.' });
  await expect(notice).toContainText('changes only when an initiative is promoted');
  await expect(page.getByRole('link', { name: 'CRM' })).toBeVisible();
  await notice.getByRole('button', { name: 'Changes' }).click();
  await expect(page.getByLabel('Workspace')).toHaveValue(editing);
  await expect(page.getByRole('link', { name: 'CRM Cloud' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Initiatives' })).toBeVisible();
});

test('9.3, 9.4: an Administrator reviews an initiative\'s changes and promotes it to Live', async ({ browser }) => {
  const page = await signIn(browser, 'admin', { ...s, ws: editing });
  await page.getByRole('link', { name: 'Initiatives' }).click();
  await page.getByRole('link', { name: 'Move CRM to the cloud' }).click();
  const changes = page.locator('table.changes').first();
  const renamed = changes.getByRole('row').filter({ hasText: 'CRM Cloud' });
  await expect(renamed).toContainText('Changed');
  await expect(renamed.locator('del')).toHaveText('CRM');
  await expect(renamed.locator('ins')).toHaveText('CRM Cloud');
  await expect(changes.getByRole('row').filter({ hasText: 'CRM target' })).toContainText('New');

  await page.getByRole('button', { name: 'Promote to Live' }).click();
  const dialog = page.getByRole('dialog', { name: /Promote Move CRM to the cloud/ });
  await expect(dialog).toContainText('Nothing is removed from Live');
  await dialog.getByRole('button', { name: /^Promote \d+ items$/ }).click();
  await expect(page.getByRole('status')).toContainText('Promoted');
  await expect(page.locator('table.changes').first()).toContainText('Nothing in this initiative differs from Live');
  await expect(page.getByText(/by .+: 3 items/)).toBeVisible();
  expect((await s.viewer.get(`${s.W}/objects/${crm}`)).name).toBe('CRM Cloud');
});

test('8.8: an Administrator makes a workspace Live from its row, choosing what to discard when both it and the editing workspace hold content', async ({ browser }) => {
  // An organisation of its own, since this spec's one is already Live.
  const org = (await s.admin.post('/orgs', { name: `Govern ${Date.now()}` })).id as string;
  const main = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' })).id as string;
  await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Blank' });
  const used = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Used' })).id as string;
  await s.admin.post(`/orgs/${org}/metamodel/templates/enterprise-basics`);
  const type = (await s.admin.get(`/orgs/${org}/metamodel`)).objectTypes[0].id;
  await s.admin.post(`/orgs/${org}/workspaces/${main}/objects`, { objectTypeId: type, name: 'Keep' });
  await s.admin.post(`/orgs/${org}/workspaces/${used}/objects`, { objectTypeId: type, name: 'Busy' });

  const page = await signIn(browser, 'admin', s);
  await page.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, main]);
  await page.goto(`${WEB}/settings`);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Workspaces' }) });
  await panel.getByRole('button', { name: 'Make Main Live' }).click();
  const dialog = page.getByRole('dialog', { name: 'Make Main Live' });
  await expect(dialog.getByLabel('Named')).toHaveValue('Main changes');
  await dialog.getByLabel('An existing workspace').check();
  await expect(dialog.getByRole('combobox').locator('option')).toHaveText(['Blank (empty)', 'Used']);
  await dialog.getByRole('combobox').selectOption({ label: 'Used' });
  await expect(dialog.getByRole('alert')).toContainText('Main and Used both hold content');
  const make = dialog.getByRole('button', { name: 'Make Live' });
  await expect(make).toBeDisabled();
  await dialog.getByRole('radio', { name: /^What Used holds, replacing it with a copy of Main/ }).check();
  await dialog.getByLabel('Type Used to confirm').fill('Used');
  await make.click();
  await expect(dialog).toHaveCount(0);

  await expect(panel).toContainText('Main is Live, edited in Used');
  await expect(panel.getByRole('row').filter({ hasText: 'Used' })).toContainText('Where Live is edited');
  await expect(panel.getByRole('row').filter({ hasText: /^Main\s*Live/ })).toBeVisible();
  const kept = await s.admin.get(`/orgs/${org}/workspaces/${used}/objects`);
  expect(kept.map((o: { name: string }) => o.name)).toEqual(['Keep']);
  await expect(panel.getByRole('button', { name: /^Make .* Live$/ })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Stop treating as Live' }).click();
  await page.getByRole('dialog', { name: 'Stop treating Main as Live?' }).getByRole('button', { name: 'Unmark Live' }).click();
  await expect(panel.getByRole('button', { name: 'Make Main Live' })).toBeVisible();
  await page.context().close();
});

test('9.14, 9.15: an Architect adds an object to an initiative from its page, without drawing it, and can take it out again', async ({ browser }) => {
  const initiativeType = (await s.admin.get(s.M)).objectTypes.find((t: { name: string }) => t.name === 'Initiative').id;
  await s.architect.post(`${E}/objects`, { objectTypeId: initiativeType, name: 'Tidy up' });
  await s.architect.post(`${E}/objects`, { objectTypeId: s.types.application, name: 'Billing' });

  const page = await signIn(browser, 'architect', { ...s, ws: editing });
  await page.getByRole('link', { name: 'Initiatives' }).click();
  await page.getByRole('link', { name: 'Tidy up' }).click();
  const scope = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Scope' }) });
  await expect(scope.getByRole('row').filter({ hasText: 'Tidy up' })).toContainText('The initiative');
  await scope.getByRole('button', { name: 'Add items' }).click();

  const browserPanel = page.getByRole('region', { name: 'Add items to Tidy up' });
  await browserPanel.getByPlaceholder('Search').fill('Billing');
  await browserPanel.getByRole('checkbox', { name: 'Select Billing' }).check();
  await browserPanel.getByRole('button', { name: 'Add to scope' }).click();
  await expect(browserPanel.getByRole('status').filter({ hasText: 'Added 1 item to scope.' })).toBeVisible();
  await expect(browserPanel.getByRole('row').filter({ hasText: 'Billing' })).toContainText('In scope');
  await browserPanel.getByRole('button', { name: 'Done' }).click();

  const billing = scope.getByRole('row').filter({ hasText: 'Billing' });
  await expect(billing).toContainText('Added by');
  // Billing is new, so it is a change to promote, though it is on no diagram.
  await expect(page.locator('table.changes').first().getByRole('row').filter({ hasText: 'Billing' })).toContainText('New');
  await scope.getByRole('button', { name: 'Remove Billing from scope' }).click();
  await expect(billing).toHaveCount(0);
  await page.context().close();
});

test('8.10, 8.11: an Administrator deletes workspaces, typing the name of one that holds anything, and chooses a new editing workspace for Live', async ({ browser }) => {
  // An organisation of its own, Live with an editing workspace, plus an empty workspace.
  const org = (await s.admin.post('/orgs', { name: `Delete ${Date.now()}` })).id as string;
  const main = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' })).id as string;
  await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Blank' });
  await s.admin.post(`/orgs/${org}/metamodel/templates/enterprise-basics`);
  const type = (await s.admin.get(`/orgs/${org}/metamodel`)).objectTypes[0].id;
  await s.admin.post(`/orgs/${org}/workspaces/${main}/objects`, { objectTypeId: type, name: 'Keep' });
  await s.admin.put(`/orgs/${org}/live`, { liveWorkspaceId: main, editing: { name: 'Changes' } });

  const page = await signIn(browser, 'admin', s);
  await page.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, main]);
  await page.goto(`${WEB}/settings`);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Workspaces' }) });
  await expect(panel.getByRole('button', { name: 'Delete Main' })).toHaveCount(0);

  // An empty workspace goes with one confirmation.
  await panel.getByRole('button', { name: 'Delete Blank' }).click();
  let dialog = page.getByRole('dialog', { name: 'Delete Blank?' });
  await expect(dialog).toContainText('Blank is empty');
  await dialog.getByRole('button', { name: 'Delete workspace' }).click();
  await expect(panel.getByRole('row').filter({ hasText: 'Blank' })).toHaveCount(0);

  // The editing workspace holds Live's copy, so its name must be typed, and Live is left without one.
  await panel.getByRole('button', { name: 'Delete Changes' }).click();
  dialog = page.getByRole('dialog', { name: 'Delete Changes?' });
  await expect(dialog).toContainText('cannot be undone');
  await expect(dialog).toContainText('nobody can change Live until you choose another workspace');
  const confirm = dialog.getByRole('button', { name: 'Delete workspace' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Type Changes to confirm').fill('changes');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Type Changes to confirm').fill('Changes');
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(panel).toContainText('Main is Live but has no workspace to edit it in');

  await panel.getByRole('button', { name: 'Choose where it is edited…' }).click();
  dialog = page.getByRole('dialog', { name: 'Choose where Main is edited' });
  await dialog.getByLabel('Named').fill('Next');
  await dialog.getByRole('button', { name: 'Choose' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel).toContainText('Main is Live, edited in Next');
  await expect(panel.getByRole('row').filter({ hasText: 'Next' })).toContainText('Where Live is edited');
  await page.context().close();
});

test('8.12: an Administrator renames a workspace from its row, and the new name shows everywhere, Live included', async ({ browser }) => {
  const org = (await s.admin.post('/orgs', { name: `Rename ${Date.now()}` })).id as string;
  const main = (await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Main' })).id as string;
  await s.admin.post(`/orgs/${org}/workspaces`, { name: 'Other' });
  await s.admin.put(`/orgs/${org}/live`, { liveWorkspaceId: main, editing: { name: 'Changes' } });

  const page = await signIn(browser, 'admin', s);
  await page.addInitScript(([o, w]) => { localStorage.setItem('flow-ea.org', o!); localStorage.setItem('flow-ea.workspace', w!); }, [org, main]);
  await page.goto(`${WEB}/settings`);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Workspaces' }) });

  await panel.getByRole('button', { name: 'Rename Changes' }).click();
  let dialog = page.getByRole('dialog', { name: 'Rename Changes' });
  await expect(dialog.getByLabel('Name')).toHaveValue('Changes');
  // A name another workspace has is refused, ignoring case.
  await dialog.getByLabel('Name').fill('other');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(dialog).toContainText('A workspace named other already exists');
  await dialog.getByLabel('Name').fill('Next release');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel).toContainText('Main is Live, edited in Next release');

  await panel.getByRole('button', { name: 'Rename Main' }).click();
  dialog = page.getByRole('dialog', { name: 'Rename Main' });
  await dialog.getByLabel('Name').fill('Production');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(panel).toContainText('Production is Live, edited in Next release');
  await expect(page.getByRole('combobox', { name: 'Workspace' }).locator('option')).toContainText([/Next release/, /Other/, /Production/]);
  await page.context().close();
});

test('4.10, 9.13: the changes outside initiatives are filtered by the catalogue\'s tree, kept in the address', async ({ browser }) => {
  await s.architect.post(`${E}/objects`, { objectTypeId: s.types.application, name: 'Loose app' });
  await s.architect.post(`${E}/objects`, { objectTypeId: s.types.technology, name: 'Loose database' });
  const page = await signIn(browser, 'architect', { ...s, ws: editing });
  await page.goto(`${WEB}/initiatives`);
  const outside = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Changes outside initiatives' }) });
  await expect(outside).toContainText('Loose app');
  await expect(outside).toContainText('Loose database');
  const tree = page.getByRole('navigation', { name: 'Object types' });
  await tree.getByRole('button', { name: 'Technology', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`type=${s.types.technology}`));
  await expect(outside).toContainText('Loose database');
  await expect(outside).not.toContainText('Loose app');
  // The choice is kept in the address, so reloading keeps it.
  await page.reload();
  await expect(outside).toContainText('Loose database');
  await expect(outside).not.toContainText('Loose app');
  await tree.getByRole('button', { name: 'All types' }).click();
  await expect(outside).toContainText('Loose app');
  await tree.getByLabel('Show all types').click();
  await expect(outside).toContainText('Tick one or more types to list the changes to their objects and relationships.');
});
