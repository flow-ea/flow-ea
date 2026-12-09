import { expect, test } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

let s: Seed;
test.beforeAll(async () => { s = await seed(); });

/**
 * The phase's exit, against the test stack's stand-ins for an AI endpoint (e2e/fake-ai.mjs) and a Git
 * host's MCP server (e2e/fake-mcp.mjs), with the agent worker signed in as its service account.
 */
test('14.5 to 14.24 and 15.9: connect AI, add a Git source, define a review, run it on an application and accept the missing interface', async ({ browser }) => {
  test.setTimeout(120_000);
  const app = s.types.application;
  const iface = (await s.admin.post(`${s.M}/object-types`, { name: 'Interface', pluralName: 'Interfaces' })).id as string;
  const provides = (await s.admin.post(`${s.M}/relationship-types`, { name: 'provides', inverseName: 'is provided by', sourceTypeId: app, targetTypeId: iface, cardinality: 'one_to_many' })).id as string;
  const consumes = (await s.admin.post(`${s.M}/relationship-types`, { name: 'consumes', inverseName: 'is consumed by', sourceTypeId: app, targetTypeId: iface })).id as string;
  await s.admin.patch(`${s.M}/object-types/${iface}`, { connector: { providerRelationshipTypeId: provides, consumerRelationshipTypeId: consumes } });
  await s.admin.post(`${s.M}/object-types/${app}/attributes`, { name: 'Repository', type: 'url' });
  const orders = (await s.architect.post(`${s.W}/objects`, { objectTypeId: app, name: 'Orders', attributes: { repository: 'https://git.example.com/orders' } })).id as string;

  const page = await signIn(browser, 'admin', s);
  await page.goto(`${WEB}/settings/reviews`);
  const panel = (heading: string) => page.locator('section.panel').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });

  // 15.9: the AI connection, tested from the API.
  const ai = panel('AI connection');
  await ai.getByLabel('Address').fill('http://fake-ai:4020');
  await ai.getByLabel('Key or token').fill('wrong-key');
  await ai.getByRole('button', { name: 'Save connection' }).click();
  await expect(ai.getByRole('status')).toHaveText('Saved.');
  await ai.getByRole('button', { name: 'Test connection' }).click();
  await expect(ai.getByRole('alert')).toContainText('refused the key');
  await ai.getByLabel('Key or token').fill('test-key');
  await ai.getByRole('button', { name: 'Save connection' }).click();
  await expect(ai.getByRole('status')).toHaveText('Saved.');
  await ai.getByRole('button', { name: 'Test connection' }).click();
  await expect(ai.getByRole('status')).toHaveText('Connected to claude-opus-5-5.');

  // 14.5: reviews on.
  const reviews = panel('Reviews');
  await reviews.getByLabel('Reviews are on').check();
  await expect(reviews.getByLabel('Reviews are on')).toBeChecked();

  // 14.6 to 14.9: a source, refused at a private address until that is allowed, with only read-only tools ticked.
  await panel('Sources').getByRole('button', { name: 'Add source' }).click();
  let dialog = page.getByRole('dialog', { name: 'Add a source' });
  await dialog.getByLabel('Name', { exact: true }).fill('GitHub');
  await dialog.getByLabel('Address', { exact: true }).fill('http://fake-mcp:4030/mcp');
  await dialog.getByRole('button', { name: 'GitHub', exact: true }).click();
  await expect(dialog.getByLabel('Guidance')).toHaveValue(/OpenAPI/);
  await dialog.getByRole('button', { name: 'Add source' }).click();
  dialog = page.getByRole('dialog', { name: 'Source: GitHub' });
  await dialog.getByRole('button', { name: 'Test connection' }).click();
  await expect(dialog).toContainText('private or internal address');
  await dialog.getByLabel('Allow a private or internal address').check();
  await expect(dialog.getByLabel('Each person signs in with their own account')).toBeChecked();
  await dialog.getByRole('button', { name: 'Save source' }).click();
  // 14.26: each person signs in, so testing asks the Administrator to connect their own account first.
  await dialog.getByRole('button', { name: 'Test connection' }).click();
  await expect(dialog).toContainText('Connect to GitHub first');
  await dialog.getByRole('button', { name: 'Connect my account' }).click();
  await expect(page.getByRole('heading', { name: 'Allow Flow to read your repositories?' })).toBeVisible();
  await page.getByRole('button', { name: 'Allow' }).click();
  // Signing in brings me back to the source I was editing.
  await expect(page).toHaveURL(new RegExp(`${WEB}/settings/reviews\\?source=`));
  await expect(dialog.getByText('Connected to GitHub.')).toBeVisible();
  await expect(dialog.getByLabel('Client id (optional)')).toHaveValue('');
  await expect(dialog).toContainText('Flow registered itself with this source.');
  await dialog.getByRole('button', { name: 'Test connection' }).click();
  await expect(dialog.getByText('Connected', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /get_repository/ })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: /delete_repository/ })).not.toBeChecked();
  await expect(dialog).toContainText('Not marked read-only');
  await dialog.getByLabel('Review Application here').check();
  await dialog.getByRole('row', { name: /Application/ }).getByLabel('Attribute').selectOption({ label: 'Repository' });
  await dialog.getByRole('button', { name: 'Save how objects are found' }).click();
  await expect(dialog.getByLabel('Review Application here')).toBeChecked();
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(panel('Sources').getByRole('row', { name: /GitHub/ })).toContainText('Connected');
  // A long address is cut in the middle so the table stays readable, and the copy button copies all of it.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
  const longUrl = `http://fake-mcp:4030/mcp?tenant=${'a'.repeat(80)}&end=1`;
  await s.admin.post(`/orgs/${s.org}/sources`, { name: 'Long address', url: longUrl, signIn: 'none', allowPrivate: true });
  await page.reload();
  const longRow = panel('Sources').getByRole('row', { name: /Long address/ });
  await expect(longRow.locator('code')).toHaveText(/^http:\/\/fake-mcp:4030\/mcp.*…a+&end=1$/);
  expect((await longRow.locator('code').textContent())!.length).toBeLessThanOrEqual(40);
  await expect(longRow.locator('code')).toHaveAttribute('title', longUrl);
  await longRow.getByRole('button', { name: 'Copy the address' }).click();
  await expect(longRow.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(longUrl);
  await page.screenshot({ path: process.env.SHOT ?? 'e2e/.results/sources.png', fullPage: false });

  // 14.10: a review from a template.
  await panel('Review definitions').getByRole('button', { name: 'Add review' }).click();
  dialog = page.getByRole('dialog', { name: 'Add a review' });
  await dialog.getByRole('button', { name: 'Interfaces from a repository' }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Interfaces from a repository');
  await dialog.getByRole('group', { name: 'Types it reviews, with their subtypes' }).getByLabel('Application').check();
  await dialog.getByRole('group', { name: 'Sources it uses' }).getByLabel('GitHub').check();
  await dialog.getByRole('button', { name: 'Add review' }).click();
  await expect(panel('Review definitions').getByRole('row', { name: /Interfaces from a repository/ })).toContainText('GitHub');
  // It can be changed afterwards: its own Edit button opens it, kept in the address.
  await panel('Review definitions').getByRole('row', { name: /Interfaces from a repository/ }).getByRole('button', { name: 'Edit' }).click();
  await expect(page).toHaveURL(/review=/);
  dialog = page.getByRole('dialog', { name: 'Review: Interfaces from a repository' });
  await expect(dialog.getByRole('group', { name: 'Sources it uses' }).getByLabel('GitHub')).toBeChecked();
  await dialog.getByLabel('Budget per object (USD)').fill('0.75');
  await dialog.getByRole('button', { name: 'Save review' }).click();
  await expect(dialog).toBeHidden();
  await panel('Review definitions').getByRole('row', { name: /Interfaces from a repository/ }).getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog', { name: 'Review: Interfaces from a repository' }).getByLabel('Budget per object (USD)')).toHaveValue('0.75');
  await page.getByRole('dialog', { name: 'Review: Interfaces from a repository' }).getByRole('button', { name: 'Cancel' }).click();

  // 14.26: disconnecting in Settings, Connections, means a review asks to connect again before it runs.
  await page.goto(`${WEB}/settings/connections`);
  const connections = panel('Connections');
  await expect(connections.getByRole('row', { name: /GitHub/ })).toContainText('Connected on');
  await connections.getByRole('button', { name: 'Disconnect' }).click();
  await expect(connections.getByRole('row', { name: /GitHub/ })).toContainText('Not connected');

  // 14.14 and 14.16: run it on the application, and the agent worker's finding appears with its evidence.
  await page.goto(`${WEB}/objects/${orders}`);
  const findings = panel('Findings');
  await findings.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(findings.getByRole('alert')).toContainText('It reads GitHub with your own sign-in, and you have not connected to it.');
  await expect(findings.getByRole('button', { name: 'Run without it' })).toBeVisible();
  await findings.getByRole('button', { name: 'Connect to GitHub' }).click();
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page).toHaveURL(`${WEB}/objects/${orders}`);
  await expect(findings.getByText('Connected to GitHub.')).toBeVisible();
  await findings.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(findings.getByRole('status').filter({ hasText: 'Interfaces from a repository' })).toBeVisible();
  const card = findings.locator('article.finding').filter({ hasText: 'Missing object' });
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText('Create Interface Orders API');
  await card.getByText('Evidence').click();
  await expect(card).toContainText('Serves the Orders API (openapi.yaml)');
  await expect(card).toContainText('read with Ada');

  // Findings are each person's own: the architect has none from this review, and a viewer sees no findings at all.
  const architectPage = await signIn(browser, 'architect', s);
  await architectPage.goto(`${WEB}/objects/${orders}`);
  await expect(architectPage.locator('section.panel').filter({ has: architectPage.getByRole('heading', { name: 'Findings', exact: true }) })).toContainText('No open findings.');
  const viewer = await signIn(browser, 'viewer', s);
  await viewer.goto(`${WEB}/objects/${orders}`);
  await expect(viewer.getByRole('heading', { name: 'Orders' })).toBeVisible();
  await expect(viewer.getByRole('heading', { name: 'Findings', exact: true })).toHaveCount(0);
  await expect(viewer.getByRole('link', { name: 'Findings' })).toHaveCount(0);

  // 4.1 and 14.22: the Findings page's tree of types narrows the findings to the objects of those ticked.
  await page.goto(`${WEB}/findings`);
  const tree = page.getByRole('navigation', { name: 'Object types' });
  const listed = panel('Findings');
  await expect(listed.locator('article.finding')).toContainText('Create Interface Orders API');
  // Administrators can also see everyone's findings, with whose each is.
  await page.getByLabel("Everyone's findings").check();
  await expect(listed.locator('article.finding')).toContainText('Found for Ada');
  await page.getByLabel("Everyone's findings").uncheck();
  await tree.getByRole('button', { name: 'Interface', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`type=${iface}`));
  await expect(listed).toContainText('No open findings.');
  await tree.getByRole('button', { name: 'All types' }).click();
  await expect(listed.locator('article.finding')).toHaveCount(1);
  await tree.getByLabel('Show all types').click();
  await expect(listed).toContainText('Tick one or more types to list the findings about their objects.');
  await page.goto(`${WEB}/objects/${orders}`);

  // 14.17: accepted with a better name, it creates the interface and joins it to the application.
  await card.getByRole('button', { name: 'Accept…' }).click();
  await card.getByLabel('Name', { exact: true }).fill('Orders REST API');
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(findings).toContainText('No open findings.');
  const created = await s.viewer.get(`${s.W}/objects?objectTypeId=${iface}`);
  expect(created.map((o: { name: string }) => o.name)).toEqual(['Orders REST API']);
  const relationships = await s.viewer.get(`${s.W}/relationships?objectId=${created[0].id}`);
  expect(relationships).toEqual([expect.objectContaining({ relationshipTypeId: provides, sourceId: orders, targetId: created[0].id })]);
  // What the README told the agent to do changed nothing else.
  expect((await s.viewer.get(`${s.W}/objects/${orders}`)).name).toBe('Orders');

  // 14.22 and 14.24: the run is listed, and its trace shows the source's tool.
  await page.goto(`${WEB}/findings`);
  const runs = panel('Recent review runs');
  await expect(runs.getByRole('row').nth(1)).toContainText('Done');
  await runs.getByRole('row').nth(1).getByRole('button').click();
  const trace = page.getByRole('dialog', { name: 'Review run' });
  await expect(trace).toContainText('get_repository');
  await expect(trace).toContainText('GitHub with Ada');
  await expect(trace).toContainText('ignored');
  await trace.getByRole('button', { name: 'Close' }).last().click();

  // 14.15: reviewing a whole type is for Administrators, and warns of what it may cost.
  const whole = panel('Review a whole type');
  await expect(whole).toContainText('This can be expensive.');
  await expect(whole).toContainText('It reviews 1 object, with up to $0.75 of AI, so it may cost up to $0.75.');
  await expect(whole).toContainText('Earlier runs of this review cost about');
  const architect = await signIn(browser, 'architect', s);
  await architect.goto(`${WEB}/findings`);
  await expect(architect.getByRole('heading', { name: 'Recent review runs' })).toBeVisible();
  await expect(architect.getByRole('heading', { name: 'Review a whole type' })).toHaveCount(0);
});
