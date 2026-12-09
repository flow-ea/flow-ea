import { expect, test } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

let s: Seed;
let orders = '';
test.beforeAll(async () => {
  s = await seed();
  const O = `/orgs/${s.org}`;
  await s.admin.put(`${O}/ai`, { url: 'http://fake-ai:4020', model: 'claude-opus-5-5', token: 'test-key' });
  await s.admin.put(`${O}/review-settings`, { enabled: true, monthlyLimit: null });
  orders = (await s.architect.post(`${s.W}/objects`, { objectTypeId: s.types.application, name: 'Orders' })).id;
  await s.architect.post(`${s.W}/objects`, { objectTypeId: s.types.technology, name: 'Mainframe' });
  for (const name of ['Old landscape', 'New landscape']) {
    const d = await s.architect.post(`${s.W}/diagrams`, { name, diagramTypeId: s.landscape });
    await s.architect.post(`${s.W}/diagrams/${d.id}/ops`, { ops: [{ op: 'place_object', objectId: orders, x: 0, y: 0 }] });
  }
});

/** Against the stand-in for an AI endpoint (e2e/fake-ai.mjs), with the agent worker carrying out the tasks. */
test('10.8 and 14.27 to 14.33: a Viewer is given governance, defines a task on diagrams, runs it, and deletes the diagram it finds obsolete', async ({ browser }) => {
  test.setTimeout(120_000);
  // Only those holding the role see Governance, and an Administrator does not by being one.
  const admin = await signIn(browser, 'admin', s);
  const viewer = await signIn(browser, 'viewer', s);
  const nav = (p: typeof viewer) => p.getByRole('navigation', { name: 'Main' });
  await expect(nav(viewer).getByRole('link', { name: 'Governance' })).toHaveCount(0);
  await expect(nav(admin).getByRole('link', { name: 'Governance' })).toHaveCount(0);

  // 10.8: an Administrator adds it beside Viewer, which cannot be unticked alone.
  await admin.goto(`${WEB}/settings/members`);
  const row = admin.getByRole('row', { name: /viewer@example\.com/ });
  await expect(row.getByLabel('Viewer')).toBeDisabled();
  await row.getByLabel('Governance').click();
  await expect(row.getByLabel('Governance')).toBeChecked();
  await expect(row.getByLabel('Viewer')).toBeEnabled();
  await admin.screenshot({ path: 'e2e/.results/governance-members.png' });

  await viewer.reload();
  await expect(viewer.locator('.who')).toContainText('Viewer, Governance');
  await nav(viewer).getByRole('link', { name: 'Governance' }).click();
  await expect(viewer.getByText('No open findings.')).toBeVisible();
  await viewer.getByRole('link', { name: 'Define the first task' }).click();

  // 14.28: a task on every diagram, from a template.
  const panel = (heading: string | RegExp) => viewer.locator('section.panel').filter({ has: viewer.getByRole('heading', { name: heading }) });
  const form = panel('New governance task');
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(form.getByText('Enter a name').first()).toBeVisible();
  await form.getByLabel('What it applies to').selectOption({ label: 'All diagrams' });
  await form.getByRole('button', { name: 'Diagrams that have had their day' }).click();
  await expect(form.getByLabel('What to check')).toHaveValue(/relevant, current and useful/);
  await viewer.screenshot({ path: 'e2e/.results/governance-task.png', fullPage: true });
  await form.getByRole('button', { name: 'Create task' }).click();
  const tasks = panel('Governance tasks');
  const task = tasks.getByRole('row', { name: /Diagrams that have had their day/ });
  await expect(task).toContainText('All diagrams');
  await expect(task).toContainText('The model alone');

  // 14.30: what it may cost, then the run.
  await task.getByRole('button', { name: 'Run…' }).click();
  const dialog = viewer.getByRole('dialog', { name: 'Run Diagrams that have had their day' });
  await expect(dialog).toContainText('It checks 2 diagrams. Each may use up to $0.50 of AI, so the run may cost up to $1.00.');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(tasks.getByRole('status').filter({ hasText: '2 of 2 reviewed, 1 findings' })).toBeVisible({ timeout: 60_000 });
  await expect(task).toContainText('Done');
  await panel('Recent governance runs').getByRole('row').nth(1).getByRole('button').click();
  const trace = viewer.getByRole('dialog', { name: 'Governance run' });
  await expect(trace).toContainText('Old landscape');
  await trace.getByRole('button', { name: 'Close' }).last().click();

  // 14.31 and 14.32: the finding names what replaces the diagram, and applying it deletes the diagram alone.
  await task.getByRole('link', { name: '1', exact: true }).click();
  const card = viewer.locator('article.finding');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Obsolete diagram');
  await expect(card.getByRole('link', { name: 'Old landscape' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'New landscape' })).toBeVisible();
  await viewer.screenshot({ path: 'e2e/.results/governance-findings.png', fullPage: true });
  await card.getByRole('button', { name: 'Apply…' }).click();
  await expect(card).toContainText('The diagram is deleted for good');
  await card.getByRole('button', { name: 'Delete the diagram' }).click();
  await expect(viewer.getByText('No open findings.')).toBeVisible();
  await viewer.getByLabel('Status').selectOption({ label: 'Applied' });
  await expect(card).toContainText('Old landscape (deleted)');
  expect((await s.viewer.get(`${s.W}/diagrams`)).map((d: { name: string }) => d.name)).toEqual(['New landscape']);
  expect((await s.viewer.get(`${s.W}/objects/${orders}`)).name).toBe('Orders');

  // Nobody else sees any of it, not even an Administrator by the address.
  await admin.goto(`${WEB}/governance`);
  await expect(admin.getByText('That page does not exist.')).toBeVisible();
});

test('14.28 and 14.33: a task on chosen objects, whose finding proposes no change and is deleted', async ({ browser }) => {
  test.setTimeout(120_000);
  const member = (await s.admin.get(`/orgs/${s.org}/members`)).find((m: { email: string }) => m.email === 'viewer@example.com');
  await s.admin.patch(`/orgs/${s.org}/members/${member.id}`, { roles: ['viewer', 'governance'] });
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/governance/tasks/new`);
  await page.getByLabel('Name', { exact: true }).fill('Left behind');
  await page.getByLabel('What it applies to').selectOption({ label: 'Chosen objects' });
  await page.getByRole('button', { name: 'Choose objects…' }).click();
  // The catalogue itself, with its tree of types, chooses them (4.10).
  const chooser = page.getByRole('region', { name: 'Choose objects' });
  await expect(chooser.getByRole('navigation', { name: 'Object types' })).toBeVisible();
  await chooser.getByLabel('Select Mainframe').check();
  await chooser.getByRole('button', { name: 'Add to the task' }).click();
  await expect(chooser.getByRole('status').filter({ hasText: '1 chosen' })).toBeVisible();
  await chooser.getByRole('button', { name: 'Done' }).click();
  // What was typed before choosing is still there.
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Left behind');
  await page.getByLabel('What to check').fill('Is it on any diagram?');
  await page.getByRole('button', { name: 'Create task' }).click();
  // The recent runs beneath name the task too.
  const tasks = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Governance tasks' }) });
  const task = tasks.getByRole('row', { name: /Left behind/ });
  await expect(task).toContainText('Chosen objects: Mainframe');
  await task.getByRole('button', { name: 'Run…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('status').filter({ hasText: '1 of 1 reviewed, 1 findings' })).toBeVisible({ timeout: 60_000 });

  await page.goto(`${WEB}/governance`);
  const card = page.locator('article.finding').filter({ hasText: 'No diagram shows this.' });
  await expect(card).toContainText('There is no change to apply');
  await expect(card.getByRole('button', { name: 'Apply…' })).toHaveCount(0);
  // The catalogue's tree narrows the findings to the types ticked.
  const tree = page.getByRole('navigation', { name: 'Object types' });
  await tree.getByRole('button', { name: 'Application', exact: true }).click();
  await expect(card).toHaveCount(0);
  await tree.getByRole('button', { name: 'All types' }).click();
  await card.getByRole('button', { name: 'Delete…' }).click();
  await card.getByLabel('Reason (optional)').fill('It is being switched off');
  await card.getByRole('button', { name: 'Delete the finding' }).click();
  await expect(card).toHaveCount(0);
  await page.getByLabel('Status').selectOption({ label: 'Deleted' });
  await expect(card).toContainText('It is being switched off');

  // Deleting the task keeps what it found.
  await page.goto(`${WEB}/governance/tasks`);
  await task.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete task' }).click();
  await expect(task).toHaveCount(0);
});
