import { expect, test, type Page } from '@playwright/test';
import { card, saved, seed, signIn, WEB, type Seed } from './helpers';

/**
 * Subject diagrams (3.31 to 3.35), on a C4 shaped metamodel of its own: systems contain containers,
 * which contain components, and people use systems. Only containment nests.
 */
let s: Seed;
const t = { system: '', container: '', component: '', person: '', contains: '', madeOf: '', uses: '', calls: '', dt: '' };
test.beforeAll(async () => {
  s = await seed();
  const type = async (name: string, colour: string) => (await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s`, colour })).id as string;
  t.system = await type('System', '#1d4ed8');
  t.container = await type('Container', '#0e7490');
  t.component = await type('Component', '#15803d');
  t.person = await type('Person', '#9333ea');
  const rel = async (name: string, sourceTypeId: string, targetTypeId: string, containment: boolean) =>
    (await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} (inverse)`, sourceTypeId, targetTypeId, containment })).id as string;
  t.contains = await rel('contains', t.system, t.container, true);
  t.madeOf = await rel('is made of', t.container, t.component, true);
  t.uses = await rel('uses', t.person, t.system, false);
  t.calls = await rel('calls', t.container, t.container, false);
  t.dt = (await s.admin.post(`${s.M}/diagram-types`, { name: 'C4', renderer: 'graph', defaultLayout: 'manual', objectTypeIds: [t.system, t.container, t.component, t.person] })).id as string;
});

const object = async (objectTypeId: string, name: string, body: object = {}) => (await s.architect.post(`${s.W}/objects`, { objectTypeId, name, ...body })).id as string;
const boundary = (page: Page) => page.getByTestId('subject-boundary');

/** A system of two containers, one made of a component, used by a person. */
async function shop(tag: string) {
  const system = await object(t.system, `${tag} Shop`);
  const web = await object(t.container, `${tag} Web`, { parentId: system });
  const api = await object(t.container, `${tag} Api`, { parentId: system });
  await object(t.component, `${tag} Orders`, { parentId: api });
  const customer = await object(t.person, `${tag} Customer`);
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: t.uses, sourceId: customer, targetId: system });
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: t.calls, sourceId: web, targetId: api });
  return { system, web, api, customer };
}

test('3.31, 3.9: a system\'s diagram draws it as a boundary round its containers, with its users outside, and drills down and up', async ({ browser }) => {
  const tag = `Sb${Date.now()}`;
  const o = await shop(tag);
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Containers`, diagramTypeId: t.dt, subjectObjectId: o.system })).id as string;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(boundary(page)).toContainText(`${tag} Shop`);
  await expect(boundary(page)).toContainText('[System]');
  for (const name of ['Web', 'Api', 'Customer']) await expect(card(page, `${tag} ${name}`)).toBeVisible();
  // A component waits for drilling into its container.
  await expect(card(page, `${tag} Orders`)).toHaveCount(0);

  // The containers are drawn inside the boundary, and the person outside it.
  const outer = (await boundary(page).boundingBox())!;
  const inside = async (name: string) => {
    const b = (await card(page, `${tag} ${name}`).boundingBox())!;
    return b.x >= outer.x && b.y >= outer.y && b.x + b.width <= outer.x + outer.width && b.y + b.height <= outer.y + outer.height;
  };
  expect(await inside('Web')).toBe(true);
  expect(await inside('Api')).toBe(true);
  expect(await inside('Customer')).toBe(false);

  // Drilling into a container makes its diagram, after asking what to draw round it (3.31), and the way up comes back to the system's.
  await page.getByRole('button', { name: `Drill into ${tag} Api` }).click();
  await page.getByRole('dialog', { name: `Diagram of ${tag} Api` }).getByRole('button', { name: 'Create and open' }).click();
  await expect(boundary(page)).toContainText(`${tag} Api`);
  await expect(card(page, `${tag} Orders`)).toBeVisible();
  await page.getByRole('button', { name: `Up to ${tag} Shop` }).click();
  await expect(page).toHaveURL(new RegExp(d));
  await page.context().close();
});

test('3.31, 3.9: a new subject diagram asks which neighbours\' types to draw, from the New diagram panel and from drill-down', async ({ browser }) => {
  const tag = `Lo${Date.now()}`;
  await shop(tag);
  const page = await signIn(browser, 'architect', s);
  await page.getByRole('button', { name: 'New diagram' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(`${tag} Containers`);
  await dialog.getByLabel('Diagram type').selectOption(t.dt);
  await dialog.getByLabel('Find a subject object (optional)').fill(`${tag} Shop`);
  await dialog.getByRole('combobox', { name: /^Subject/ }).selectOption({ label: `${tag} Shop (System)` });
  // Everything is ticked at first, and the children are only counted, since they are always drawn.
  const picker = dialog.getByRole('group', { name: 'What to draw round it' });
  await expect(picker).toContainText('Inside: 2. Around it: 1.');
  await picker.getByLabel('Person').uncheck();
  await expect(picker).toContainText('Inside: 2. Around it: 0.');
  await dialog.getByRole('button', { name: 'Create diagram' }).click();
  await expect(boundary(page)).toContainText(`${tag} Shop`);
  await expect(card(page, `${tag} Web`)).toBeVisible();
  await expect(card(page, `${tag} Customer`)).toHaveCount(0);

  // Drilling into Api asks the same. Leaving systems out leaves its parent Shop off, but not Web, which it calls.
  await page.getByRole('button', { name: `Drill into ${tag} Api` }).click();
  const ask = page.getByRole('dialog', { name: `Diagram of ${tag} Api` });
  await ask.getByLabel('System').uncheck();
  await ask.getByRole('button', { name: 'Create and open' }).click();
  await expect(boundary(page)).toContainText(`${tag} Api`);
  await expect(card(page, `${tag} Orders`)).toBeVisible();
  await expect(card(page, `${tag} Web`)).toBeVisible();
  await expect(card(page, `${tag} Shop`)).toHaveCount(0);
  await page.context().close();
});

test('3.32, 3.34: the boundary and its children stay, and Update brings in what the model gained', async ({ browser }) => {
  const tag = `Up${Date.now()}`;
  const o = await shop(tag);
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Containers`, diagramTypeId: t.dt, subjectObjectId: o.system })).id as string;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, `${tag} Web`)).toBeVisible();

  // A child offers no Remove, and Delete explains why it stays.
  await card(page, `${tag} Web`).click();
  await expect(page.getByRole('toolbar', { name: `Actions for ${tag} Web` }).getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(page.getByRole('alert')).toContainText(`${tag} Web is a child of ${tag} Shop, so it stays inside the boundary`);
  await expect(card(page, `${tag} Web`)).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).click();

  // A container added in the model elsewhere waits for Update.
  await object(t.container, `${tag} Cart`, { parentId: o.system });
  await page.reload();
  await expect(card(page, `${tag} Web`)).toBeVisible();
  await expect(card(page, `${tag} Cart`)).toHaveCount(0);
  await page.locator('.react-flow__pane').click({ position: { x: 700, y: 120 } });
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details).toContainText(`Children of ${tag} Shop not shown: 1`);
  await details.getByRole('combobox', { name: 'Update', exact: true }).selectOption('children');
  await details.getByRole('button', { name: 'Update diagram' }).click();
  await expect(card(page, `${tag} Cart`)).toBeVisible();
  await saved(page);
  await expect(details.getByRole('button', { name: 'Up to date' })).toBeVisible();

  // One Undo takes the update back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, `${tag} Cart`)).toHaveCount(0);
  await saved(page);
  await page.context().close();
});

test('3.35: dragging a child out of the boundary names the relationship at stake, and keeps the card on the diagram either way', async ({ browser }) => {
  const tag = `Out${Date.now()}`;
  const o = await shop(tag);
  // A container related to nothing but the system.
  const lone = await object(t.container, `${tag} Lone`, { parentId: o.system });
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Containers`, diagramTypeId: t.dt, subjectObjectId: o.system })).id as string;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, `${tag} Web`)).toBeVisible();
  const outer = (await boundary(page).boundingBox())!;
  const drag = async (name: string) => {
    const b = (await card(page, `${tag} ${name}`).boundingBox())!;
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 2, y);
    await page.mouse.move(outer.x + outer.width + 300, y, { steps: 10 });
    await page.mouse.up();
  };
  const outside = async (name: string) => {
    const c = (await card(page, `${tag} ${name}`).boundingBox())!;
    const box = (await boundary(page).boundingBox())!;
    return c.x >= box.x + box.width || c.x + c.width <= box.x;
  };

  // Keeping the relationship puts it back, and changes nothing.
  await drag('Web');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`Take ${tag} Web out of ${tag} Shop?`);
  await expect(dialog).toContainText(`${tag} Shop contains ${tag} Web`);
  await dialog.getByRole('button', { name: 'Keep the relationship' }).click();
  // It goes back inside, and nothing is saved for it, even once the pause before saving a move has passed.
  await page.waitForTimeout(500);
  const back = (await card(page, `${tag} Web`).boundingBox())!;
  const held = (await boundary(page).boundingBox())!;
  expect(back.x >= held.x && back.x + back.width <= held.x + held.width).toBe(true);
  expect(held.width).toBeLessThan(outer.width + 50);
  await expect.poll(async () => (await s.viewer.get(`${s.W}/relationships?objectId=${o.web}`)).length).toBe(2);

  // Removing it archives the relationship, and the card stays where it was dropped.
  await drag('Web');
  await dialog.getByRole('button', { name: 'Remove the relationship' }).click();
  await saved(page);
  await expect.poll(async () => (await s.viewer.get(`${s.W}/relationships?objectId=${o.web}`)).map((r: { relationshipTypeId: string }) => r.relationshipTypeId)).toEqual([t.calls]);
  await expect(card(page, `${tag} Web`)).toBeVisible();
  expect(await outside('Web')).toBe(true);

  // So does one that relates to nothing else on the diagram.
  await drag('Lone');
  await dialog.getByRole('button', { name: 'Remove the relationship' }).click();
  await saved(page);
  await expect.poll(async () => (await s.viewer.get(`${s.W}/relationships?objectId=${lone}`)).length).toBe(0);
  await expect(card(page, `${tag} Lone`)).toBeVisible();
  expect(await outside('Lone')).toBe(true);
  await page.reload();
  await expect(card(page, `${tag} Lone`)).toBeVisible();
  await page.context().close();
});

test('3.33: a second diagram of the same subject is refused, with the first offered', async ({ browser }) => {
  const tag = `One${Date.now()}`;
  const system = await object(t.system, `${tag} Shop`);
  const first = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} First`, diagramTypeId: t.dt, subjectObjectId: system })).id as string;
  const other = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} Other`, diagramTypeId: t.dt })).id as string;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${other}`);
  const details = page.getByRole('complementary', { name: 'Details' });
  await details.getByLabel('Find a subject object').fill(`${tag} Shop`);
  await details.getByRole('combobox', { name: 'Subject', exact: true }).selectOption({ label: `${tag} Shop` });
  await details.getByRole('button', { name: 'Save details' }).click();
  await expect(details.getByRole('alert')).toContainText(`${tag} Shop is already the subject of ${tag} First`);
  await details.getByRole('link', { name: 'Open that diagram' }).click();
  await expect(page).toHaveURL(new RegExp(first));
  await page.context().close();
});
