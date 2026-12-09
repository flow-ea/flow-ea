import { expect, test, type Page } from '@playwright/test';
import { addExisting, card, saved, seed, signIn, WEB, type Seed } from './helpers';

let s: Seed;
/** Interfaces of their own, drawn as connectors between applications (1.20), so other specs are unaffected. */
let t: { iface: string; provides: string; consumes: string; flow: string };
test.beforeAll(async () => {
  s = await seed();
  const iface = (await s.admin.post(`${s.M}/object-types`, { name: 'Interface', pluralName: 'Interfaces', colour: '#02afa4' })).id as string;
  const rel = async (name: string, more = {}) =>
    (await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} by`, sourceTypeId: s.types.application, targetTypeId: iface, ...more })).id as string;
  const provides = await rel('provides', { cardinality: 'one_to_many' });
  const consumes = await rel('consumes');
  await s.admin.patch(`${s.M}/object-types/${iface}`, { connector: { providerRelationshipTypeId: provides, consumerRelationshipTypeId: consumes } });
  const flow = (await s.admin.post(`${s.M}/diagram-types`, { name: 'Data flow', objectTypeIds: [s.types.application, iface] })).id as string;
  t = { iface, provides, consumes, flow };
});

const object = async (objectTypeId: string, name: string) => (await s.architect.post(`${s.W}/objects`, { objectTypeId, name })).id as string;
const edge = (page: Page, text: string | RegExp) => page.locator('.react-flow__edge').filter({ hasText: text });

async function draw(page: Page, fromName: string, toName: string) {
  await card(page, fromName).hover();
  const from = (await card(page, fromName).locator('.react-flow__handle-right').boundingBox())!;
  const end = (await card(page, toName).boundingBox())!;
  await page.mouse.move(from.x + 4, from.y + 4);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
}

test('3.24 to 3.27: an interface is drawn, chosen, bundled, exploded and removed as a line between applications', async ({ browser }) => {
  const crm = await object(s.types.application, 'CRM');
  const erp = await object(s.types.application, 'ERP');
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: 'Flows', diagramTypeId: t.flow })).id as string;
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: crm, x: 0, y: 300 }, { op: 'place_object', objectId: erp, x: 600, y: 300 }] });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await page.waitForTimeout(350);

  // The palette does not offer to create an interface as a card.
  await expect(page.getByRole('complementary', { name: 'Palette' }).getByRole('button', { name: 'Interface', exact: true })).toHaveCount(0);

  // 3.24: the first step is only which relationship, each one click. A plain one is made at once.
  await draw(page, 'CRM', 'ERP');
  const dialog = page.getByRole('dialog');
  const choices = dialog.getByRole('group', { name: 'Choose a relationship' });
  await expect(choices.getByRole('button')).toHaveCount(3);
  await choices.getByRole('button', { name: 'CRM integrates with ERP' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(edge(page, 'integrates with')).toHaveCount(1);
  await saved(page);

  // Going through an interface asks which way round by the choice itself, then configures it.
  await draw(page, 'CRM', 'ERP');
  await expect(choices.getByRole('button', { name: /ERP provides an Interface to CRM/ })).toBeVisible();
  await choices.getByRole('button', { name: /CRM provides an Interface to ERP/ }).click();
  await expect(dialog.getByRole('status')).toHaveText('CRM provides an Interface to ERP');
  await dialog.getByRole('button', { name: 'Create and connect' }).click();
  await expect(dialog.getByRole('alert').first()).toContainText('Enter a name');
  await dialog.getByLabel('Name (required)').fill('Orders API');
  await dialog.getByRole('button', { name: 'Create and connect' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(edge(page, 'Orders API')).toHaveCount(1);
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await saved(page);

  // Next time, the one already connecting them is offered first.
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'remove_connector', relationshipId: (await s.viewer.get(`${s.W}/diagrams/${d}`)).connectors[0].id }] });
  await page.reload();
  await expect(edge(page, 'Orders API')).toHaveCount(0);
  await draw(page, 'CRM', 'ERP');
  await choices.getByRole('button', { name: /CRM provides an Interface to ERP/ }).click();
  await dialog.getByRole('region', { name: 'Already connecting them' }).getByRole('button', { name: 'Orders API' }).click();
  await expect(edge(page, 'Orders API')).toHaveCount(1);
  await saved(page);
  const found = await s.viewer.post(`${s.W}/objects/query`, { q: 'Orders API', limit: 10 });
  const orders = found.items.find((o: { name: string }) => o.name === 'Orders API')!;
  expect((await s.viewer.get(`${s.W}/relationships?objectId=${orders.id}`)).map((r: any) => r.relationshipTypeId).sort()).toEqual([t.provides, t.consumes].sort());

  // As with relationships, one made elsewhere joins this diagram when it is placed here.
  const stock = await s.architect.post(`${s.W}/connectors`, { objectTypeId: t.iface, name: 'Stock feed', providerId: crm, consumerId: erp });
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_connector', relationshipId: stock.line.id }] });
  await page.reload();
  // A second the same way round is a line of its own, until the consumer end's relationship type bundles parallel lines.
  await expect(edge(page, 'Orders API')).toHaveCount(1);
  await expect(edge(page, 'Stock feed')).toHaveCount(1);
  await s.admin.patch(`${s.M}/relationship-types/${t.consumes}`, { bundle: true });
  await page.reload();
  await expect(edge(page, '2 interfaces')).toHaveCount(1);
  await expect(edge(page, 'Stock feed')).toHaveCount(0);

  // Selecting the bundle lists both, and one opens its fact sheet.
  await edge(page, '2 interfaces').locator('.react-flow__edge-textbg').click();
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details.getByRole('heading', { name: '2 connectors' })).toBeVisible();
  await details.getByRole('button', { name: 'Stock feed' }).click();
  await expect(details).toContainText('CRM provides it to ERP');
  await expect(details.getByLabel('Name (required)')).toHaveValue('Stock feed');

  // 3.27: removing it from the diagram leaves one line, and undo brings it back.
  await details.getByRole('button', { name: 'Remove from diagram' }).click();
  await expect(edge(page, 'Orders API')).toHaveCount(1);
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(edge(page, '2 interfaces')).toHaveCount(1);
  await saved(page);

  // 3.25: exploding opens a diagram of the same type with the interface as a card between its applications.
  // Still selected after undo, its label would be under the handle that moves it (3.36), so it is selected afresh.
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
  await edge(page, '2 interfaces').locator('.react-flow__edge-textbg').click();
  await details.getByRole('button', { name: 'Explode' }).first().click();
  // It asks which of what is around the interface to draw (3.31), with everything ticked.
  const ask = page.getByRole('dialog', { name: 'Diagram of Orders API' });
  await expect(ask.getByRole('checkbox', { name: /Application/ })).toBeChecked();
  await ask.getByRole('button', { name: 'Create and open' }).click();
  await expect(page).not.toHaveURL(new RegExp(d));
  await expect(card(page, 'Orders API')).toBeVisible();
  await expect(card(page, 'CRM')).toBeVisible();
  await expect(card(page, 'ERP')).toBeVisible();
  // Provides, consumes, and the ordinary relationship drawn between the two applications earlier.
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await page.getByRole('link', { name: 'Back to the previous diagram' }).click();
  await expect(page).toHaveURL(new RegExp(d));

  // 3.26: adding an interface through the palette adds the application it reaches, and its line.
  const billing = await object(s.types.application, 'Billing');
  await s.architect.post(`${s.W}/connectors`, { objectTypeId: t.iface, name: 'Invoice feed', providerId: erp, consumerId: billing });
  await page.reload();
  await addExisting(page, 'Invoice feed');
  await expect(card(page, 'Billing')).toBeVisible();
  await expect(edge(page, 'Invoice feed')).toHaveCount(1);
  await saved(page);

  // Ordinary relationships bundle the same way, by their type's setting, and the bundle lists them.
  const feeds = (await s.admin.post(`${s.M}/relationship-types`, { name: 'feeds', inverseName: 'is fed by', sourceTypeId: s.types.application, targetTypeId: s.types.application, bundle: true })).id as string;
  await s.admin.patch(`${s.M}/relationship-types/${s.rels.integrates}`, { bundle: true });
  const fed = await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: feeds, sourceId: crm, targetId: erp });
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_edge', relationshipId: fed.id }] });
  await page.reload();
  await expect(edge(page, '2 relationships')).toHaveCount(1);
  await expect(edge(page, 'integrates with')).toHaveCount(0);
  await edge(page, '2 relationships').locator('.react-flow__edge-textbg').click();
  await expect(details.getByRole('heading', { name: '2 relationships' })).toBeVisible();
  await details.getByRole('button', { name: 'feeds' }).click();
  await details.getByRole('button', { name: 'Remove from diagram' }).click();
  await expect(edge(page, 'integrates with')).toHaveCount(1);
  await saved(page);
  await page.context().close();
});

test('3.28: a diagram bundles lines of the same type into one with a count, and unbundling draws each again', async ({ browser }) => {
  const tag = `Bun${Date.now()}`;
  const relType = async (name: string, more = {}) => (await s.admin.post(`${s.M}/relationship-types`, { name: `${tag} ${name}`, inverseName: `${tag} ${name} by`, sourceTypeId: s.types.application, targetTypeId: s.types.application, ...more })).id as string;
  const contains = await relType('contains', { containment: true, cardinality: 'one_to_many' });
  const calls = await relType('calls');
  const reads = await relType('reads');
  // A connector type of its own, so that bundling by the type at the consumer end (1.21) plays no part.
  const feed = (await s.admin.post(`${s.M}/object-types`, { name: `${tag} Feed`, pluralName: `${tag} Feeds` })).id as string;
  const end = async (name: string, more = {}) => (await s.admin.post(`${s.M}/relationship-types`, { name: `${tag} ${name}`, inverseName: `${tag} ${name} by`, sourceTypeId: s.types.application, targetTypeId: feed, ...more })).id as string;
  await s.admin.patch(`${s.M}/object-types/${feed}`, { connector: { providerRelationshipTypeId: await end('sends', { cardinality: 'one_to_many' }), consumerRelationshipTypeId: await end('takes') } });
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} View`, objectTypeIds: [s.types.application, feed] })).id as string;

  // Two children of a collapsed parent each call and read the same application, so their lines roll up to the parent.
  const app = async (name: string, more = {}) => (await s.architect.post(`${s.W}/objects`, { objectTypeId: s.types.application, name: `${tag} ${name}`, ...more })).id as string;
  const parent = await app('Parent');
  const [one, two, target, x, y] = [await app('One', { parentId: parent, containmentRelationshipTypeId: contains }), await app('Two', { parentId: parent, containmentRelationshipTypeId: contains }), await app('Target'), await app('X'), await app('Y')];
  const relate = async (relationshipTypeId: string, sourceId: string, targetId: string) => (await s.architect.post(`${s.W}/relationships`, { relationshipTypeId, sourceId, targetId })).id as string;
  // Placing the objects draws these lines, as a diagram takes any relationship between what it shows.
  await relate(calls, one, target);
  await relate(calls, two, target);
  await relate(reads, one, target);
  for (const name of ['Orders', 'Stock']) await s.architect.post(`${s.W}/connectors`, { objectTypeId: feed, name: `${tag} ${name}`, providerId: x, consumerId: y });
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} D`, diagramTypeId: dt })).id as string;
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [
    ...[[parent, 0, 0], [one, 40, 60], [two, 40, 200], [target, 700, 0], [x, 0, 600], [y, 700, 600]].map(([objectId, px, py]) => ({ op: 'place_object', objectId, x: px, y: py })),
    { op: 'update_settings', settings: { showContainment: true, collapsed: [parent] } },
  ] });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, `${tag} One`)).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(5);

  // Off by default. Turning it on draws each type's lines between the same two cards as one, and leaves other types apart.
  await page.locator('.react-flow__pane').click({ position: { x: 720, y: 400 } });
  const details = page.getByRole('complementary', { name: 'Details' });
  const bundle = details.getByLabel('Bundle lines of the same type');
  await expect(bundle).not.toBeChecked();
  await bundle.check();
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await expect(edge(page, `${tag} calls (2)`)).toHaveCount(1);
  await expect(edge(page, `${tag} reads`)).toHaveCount(1);
  await expect(edge(page, `2 ${tag} Feeds`.toLowerCase())).toHaveCount(1);
  await saved(page);

  // It is saved with the diagram, and selecting a bundle lists what it holds.
  await page.reload();
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await edge(page, `${tag} calls (2)`).locator('.react-flow__edge-textbg').click();
  await expect(details.getByRole('heading', { name: '2 relationships' })).toBeVisible();
  await expect(details.getByRole('button', { name: `${tag} calls`, exact: true })).toHaveCount(2);

  // Turning it off draws each line from the model again.
  await page.locator('.react-flow__pane').click({ position: { x: 720, y: 400 } });
  await bundle.uncheck();
  await expect(page.locator('.react-flow__edge')).toHaveCount(5);
  await saved(page);
  expect((await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings.bundleLines).toBe(false);
  await page.context().close();
});

test('3.38: a connector is drawn as a card on one diagram, more of its type and its subtypes are added as cards, and it goes back to a line', async ({ browser }) => {
  const tag = `Card${Date.now()}`;
  // A connector type of its own, so that the cards made here change nothing other tests rely on.
  const iface = (await s.admin.post(`${s.M}/object-types`, { name: `${tag} Interface`, pluralName: `${tag} Interfaces` })).id as string;
  const end = async (name: string, more = {}) => (await s.admin.post(`${s.M}/relationship-types`, { name: `${tag} ${name}`, inverseName: `${tag} ${name} by`, sourceTypeId: s.types.application, targetTypeId: iface, ...more })).id as string;
  await s.admin.patch(`${s.M}/object-types/${iface}`, { connector: { providerRelationshipTypeId: await end('provides', { cardinality: 'one_to_many' }), consumerRelationshipTypeId: await end('consumes') } });
  await s.admin.post(`${s.M}/object-types`, { name: `${tag} API`, pluralName: `${tag} APIs`, parentTypeId: iface });
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} Flow`, objectTypeIds: [s.types.application, iface] })).id as string;
  const crm = await object(s.types.application, `${tag} CRM`);
  const erp = await object(s.types.application, `${tag} ERP`);
  await s.architect.post(`${s.W}/connectors`, { objectTypeId: iface, name: `${tag} Orders`, providerId: crm, consumerId: erp });
  const diagram = async () => {
    const id = (await s.architect.post(`${s.W}/diagrams`, { name: `${tag} D`, diagramTypeId: dt })).id as string;
    await s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: [{ op: 'place_object', objectId: crm, x: 0, y: 300 }, { op: 'place_object', objectId: erp, x: 600, y: 300 }] });
    return id;
  };
  const d = await diagram();
  const other = await diagram();
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(edge(page, `${tag} Orders`)).toHaveCount(1);
  await page.waitForTimeout(350);
  const palette = page.getByRole('complementary', { name: 'Palette' });
  await expect(palette.getByRole('button', { name: `${tag} Interface`, exact: true })).toHaveCount(0);
  await expect(palette.getByRole('button', { name: `${tag} API`, exact: true })).toHaveCount(0);

  // Selecting the line offers to draw it as a card, which takes the line's place between its ends.
  await edge(page, `${tag} Orders`).locator('.react-flow__edge-textbg').click();
  await page.getByRole('toolbar', { name: `Actions for ${tag} Orders` }).getByRole('button', { name: 'Draw as card' }).click();
  await expect(card(page, `${tag} Orders`)).toHaveCount(1);
  await expect(edge(page, `${tag} provides`)).toHaveCount(1);
  await expect(edge(page, `${tag} consumes`)).toHaveCount(1);
  const box = (await card(page, `${tag} Orders`).boundingBox())!;
  const left = (await card(page, `${tag} CRM`).boundingBox())!;
  const right = (await card(page, `${tag} ERP`).boundingBox())!;
  expect(box.x).toBeGreaterThan(left.x + left.width / 2);
  expect(box.x + box.width).toBeLessThan(right.x + right.width / 2);
  await saved(page);

  // Undo puts the line back in one step, and redo the card.
  await page.keyboard.press('Control+z');
  await expect(card(page, `${tag} Orders`)).toHaveCount(0);
  await expect(edge(page, `${tag} Orders`)).toHaveCount(1);
  await saved(page);
  await page.keyboard.press('Control+Shift+z');
  await expect(card(page, `${tag} Orders`)).toHaveCount(1);
  await saved(page);

  // Only on this diagram, and kept after a reload. Its type and its subtype are now offered as cards here.
  expect((await s.viewer.get(`${s.W}/diagrams/${other}`)).connectors).toHaveLength(1);
  await page.reload();
  await expect(card(page, `${tag} Orders`)).toHaveCount(1);
  await expect(palette.getByRole('button', { name: `${tag} Interface`, exact: true })).toHaveCount(1);
  await palette.getByRole('button', { name: `Show subtypes of ${tag} Interface` }).click();
  await expect(palette.getByRole('button', { name: `${tag} API`, exact: true })).toHaveCount(1);

  // Back to a line from the card's toolbar.
  await card(page, `${tag} Orders`).click();
  await page.getByRole('button', { name: 'Draw as connector' }).click();
  await expect(card(page, `${tag} Orders`)).toHaveCount(0);
  await expect(edge(page, `${tag} Orders`)).toHaveCount(1);
  await expect(edge(page, `${tag} provides`)).toHaveCount(0);
  await saved(page);
  await expect(palette.getByRole('button', { name: `${tag} Interface`, exact: true })).toHaveCount(0);
  await expect(palette.getByRole('button', { name: `${tag} API`, exact: true })).toHaveCount(0);
});
