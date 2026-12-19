import { expect, test } from '@playwright/test';
import { addExisting, card, dragBy, saved, seed, signIn, WEB, type Seed } from './helpers';

let s: Seed;
test.beforeAll(async () => { s = await seed(); });

const newDiagram = async (name: string, body: object = {}) =>
  (await s.architect.post(`${s.W}/diagrams`, { name, diagramTypeId: s.landscape, ...body })).id as string;
const object = async (objectTypeId: string, name: string) =>
  (await s.architect.post(`${s.W}/objects`, { objectTypeId, name })).id as string;
const positions = async (id: string) => {
  const full = await s.viewer.get(`${s.W}/diagrams/${id}`);
  return Object.fromEntries(full.elements.map((e: any) => [full.objects.find((o: any) => o.id === e.objectId).name, e])) as Record<string, any>;
};

test('exit scenario: an Architect draws a valid diagram, and it survives a reload', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  await object(s.types.technology, 'Postgres');

  // 3.1: create from the list, with no subject.
  await page.getByRole('button', { name: 'New diagram' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Estate');
  await page.getByRole('button', { name: 'Create diagram' }).click();
  await expect(page).toHaveURL(/diagrams\/[0-9a-f-]{36}/);
  const id = page.url().split('/').pop()!;

  // 17.1: the canvas fills the whole window.
  const canvas = (await page.locator('.react-flow').boundingBox())!;
  expect(canvas).toMatchObject({ x: 0, y: 0, width: 1440, height: 900 });
  await expect(page.locator('.topbar')).toHaveCount(0);

  // 3.3: a new object, with the form generated from its type.
  await page.getByRole('button', { name: 'Application', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Criticality')).toHaveValue('Low');
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(dialog.getByRole('alert').first()).toContainText('Enter a name');
  await dialog.getByLabel('Name (required)').fill('CRM');
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, 'CRM')).toBeVisible();
  await expect(card(page, 'CRM')).toContainText('Application');
  await expect(card(page, 'CRM')).toContainText('Proposed');
  await expect(card(page, 'CRM')).toContainText('Criticality: Low');

  // 3.4: an existing object added through the palette stays one object in the model.
  await addExisting(page, 'Postgres');
  await expect(card(page, 'Postgres')).toBeVisible();
  await saved(page);
  await dragBy(page, 'Postgres', 320, 160);
  await saved(page);

  // 3.5: only one relationship type is valid here, so dragging between the cards just connects them.
  await card(page, 'CRM').hover();
  const handle = card(page, 'CRM').locator('.react-flow__handle-right');
  const from = (await handle.boundingBox())!;
  const to = (await card(page, 'Postgres').boundingBox())!;
  await page.mouse.move(from.x + 4, from.y + 4);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 3.6: the line shows the relationship's name, dash and arrowhead.
  await expect(page.locator('.react-flow__edge').filter({ hasText: 'runs on' })).toBeVisible();
  const path = page.locator('.react-flow__edge-path');
  await expect(path).toHaveAttribute('marker-end', /url/);
  expect(await path.evaluate((p) => (p as SVGPathElement).style.strokeDasharray)).toContain('7');
  await saved(page);

  // 3.12: positions persist, and are on the diagram.
  const before = await positions(id);
  await page.reload();
  await expect(card(page, 'CRM')).toBeVisible();
  await expect(card(page, 'Postgres')).toBeVisible();
  await expect(page.locator('.react-flow__edge').filter({ hasText: 'runs on' })).toBeVisible();
  expect(await positions(id)).toEqual(before);
  expect(before.Postgres.x % 20).toBe(0); // 17.8: snapped to the grid.

  await page.context().close();
});

test('2.4: an edit in the details panel shows on every diagram holding the object', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Shared App');
  const a = await newDiagram('First');
  const b = await newDiagram('Second');
  for (const d of [a, b]) await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 100, y: 100 }] });

  await page.goto(`${WEB}/diagrams/${a}`);
  await card(page, 'Shared App').click();
  const details = page.getByRole('complementary', { name: 'Details' });
  await details.getByLabel('Name (required)').fill('Renamed App');
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(card(page, 'Renamed App')).toBeVisible();

  await page.goto(`${WEB}/diagrams/${b}`);
  await expect(card(page, 'Renamed App')).toBeVisible();
  await page.context().close();
});

test('16.2 and 17.10: undo and redo cover moves and alignment, with alignment as one step', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const ids = [await object(s.types.application, 'One'), await object(s.types.application, 'Two'), await object(s.types.application, 'Three')];
  const d = await newDiagram('Undo');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: ids.map((objectId, i) => ({ op: 'place_object', objectId, x: i * 300, y: i * 140 })) });
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Three')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();

  const start = await positions(d);
  await dragBy(page, 'One', 100, 200);
  await expect.poll(async () => (await positions(d)).One.x).not.toBe(start.One.x);
  const moved = await positions(d);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await positions(d)).One).toEqual(start.One);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await positions(d)).One).toEqual(moved.One);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await positions(d)).One).toEqual(start.One);
  await saved(page);

  // Shift+click selects several, and aligning them is a single undo step.
  await card(page, 'One').click();
  await card(page, 'Two').click({ modifiers: ['Shift'] });
  await card(page, 'Three').click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Align left' }).click();
  await expect.poll(async () => new Set(Object.values(await positions(d)).map((e) => e.x)).size).toBe(1);
  await saved(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => positions(d)).toEqual(start);
  await page.context().close();
});

test('2.12 and 2.13: removing keeps the model, and deleting shows the impact first', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Doomed');
  const tech = await object(s.types.technology, 'Stays');
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.runsOn, sourceId: app, targetId: tech });
  const d = await newDiagram('Removal');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }, { op: 'place_object', objectId: tech, x: 400, y: 0 }] });
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  // Removing with the Delete key leaves the object in the model, and undo brings back the line too.
  await card(page, 'Stays').click();
  await page.keyboard.press('Delete');
  await expect(card(page, 'Stays')).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await saved(page);
  expect((await s.viewer.get(`${s.W}/objects/${tech}`)).name).toBe('Stays');
  await page.keyboard.press('Control+z');
  await expect(card(page, 'Stays')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await saved(page);

  await card(page, 'Doomed').click();
  await page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: 'Delete from model' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Doomed runs on Stays');
  await expect(dialog).toContainText('Removal: loses this object');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(card(page, 'Doomed')).toBeVisible();

  await page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: 'Delete from model' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete from model' }).click();
  await expect(card(page, 'Doomed')).toHaveCount(0);
  await expect(card(page, 'Stays')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await expect(s.viewer.get(`${s.W}/objects/${app}`)).rejects.toThrow('404');
  await page.context().close();
});

test('3.19: a subject limits the palette, which opens up as connected objects arrive', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const subject = await object(s.types.organisation, 'B&Q');
  const d = await newDiagram('B&Q estate', { subjectObjectId: subject });
  await page.goto(`${WEB}/diagrams/${d}`);
  const palette = page.getByRole('complementary', { name: 'Palette' });
  await expect(palette.getByRole('button', { name: 'Application', exact: true })).toBeVisible();
  await expect(palette.getByRole('button', { name: 'Technology', exact: true })).toHaveCount(0);
  // It says which types are waiting, and why.
  await expect(palette).toContainText('Available once something connected is on the diagram: Organisation, Technology');

  await palette.getByRole('button', { name: 'Application', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Name (required)').fill('Till system');
  await page.getByRole('dialog').getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, 'Till system')).toBeVisible();
  await expect(palette.getByRole('button', { name: 'Technology', exact: true })).toBeVisible();
  await expect(palette).not.toContainText('Organisation, Technology');
  await page.context().close();
});

test('17.2 to 17.5: overlays float, hide and come back, and the toolbar follows the selection', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Floaty');
  const d = await newDiagram('Overlays');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 200, y: 200 }] });
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Floaty')).toBeVisible();

  const palette = page.getByRole('complementary', { name: 'Palette' });
  const fixed = await palette.boundingBox();
  const cardBefore = (await card(page, 'Floaty').boundingBox())!;
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.mouse.move(700, 700);
  await page.mouse.down();
  await page.mouse.move(800, 760, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await card(page, 'Floaty').boundingBox())!.x).not.toBe(cardBefore.x);
  expect(await palette.boundingBox()).toEqual(fixed); // The overlay stays put while the canvas pans.
  await expect(page.locator('.react-flow__minimap')).toBeVisible();

  // 17.4: the contextual toolbar suits the type.
  await card(page, 'Floaty').click();
  const toolbar = page.getByLabel('Actions for Floaty');
  await expect(toolbar.getByRole('button', { name: 'Connect' })).toBeVisible();
  await toolbar.getByLabel('Status of Floaty').selectOption({ label: 'Live' });
  await expect(card(page, 'Floaty')).toContainText('Live');

  // 17.3: hide with a hotkey, and remember it across a reload.
  await page.locator('.react-flow__pane').click({ position: { x: 700, y: 750 } });
  await page.keyboard.press('\\');
  await expect(palette).toHaveCount(0);
  const canvas = await page.locator('.react-flow').boundingBox();
  expect(canvas).toMatchObject({ width: 1440, height: 900 });
  await page.reload();
  await expect(card(page, 'Floaty')).toBeVisible();
  await expect(palette).toHaveCount(0);
  await page.getByRole('button', { name: 'Show controls' }).click();
  await expect(palette).toBeVisible();
  await page.context().close();
});

test('17.21: a click shrinks or opens a panel, and a drag moves it either way', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Shrunk around');
  const first = await newDiagram('Shrink one');
  const second = await newDiagram('Shrink two');
  for (const d of [first, second]) await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 200, y: 200 }] });
  await page.goto(`${WEB}/diagrams/${first}`);
  await expect(card(page, 'Shrunk around')).toBeVisible();

  const palette = page.getByRole('complementary', { name: 'Palette' });
  const browse = palette.getByRole('button', { name: 'Add existing…' });
  const handle = palette.getByRole('button', { name: 'Move or shrink palette' });
  const reset = page.getByRole('button', { name: 'Reset panel positions' });
  const drag = async (dx: number, dy: number) => {
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2 + dy, { steps: 4 });
    await page.mouse.up();
  };

  // A click shrinks to a labelled handle, without moving the corner it is held by.
  const open = (await palette.boundingBox())!;
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await expect(browse).toBeHidden();
  await expect(handle).toContainText('Palette');
  const shrunk = (await palette.boundingBox())!;
  expect(shrunk.x).toBe(open.x);
  expect(shrunk.y).toBe(open.y);
  expect(shrunk.width).toBeLessThan(open.width);
  expect(shrunk.height).toBeLessThan(40);
  await expect(reset).toBeEnabled();

  // A click opens it again.
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  await expect(browse).toBeVisible();
  await handle.click();

  // A drag moves it and leaves it shrunk.
  await drag(120, 80);
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  const moved = (await palette.boundingBox())!;
  expect(Math.abs(moved.x - (shrunk.x + 120))).toBeLessThan(2);
  expect(Math.abs(moved.y - (shrunk.y + 80))).toBeLessThan(2);

  // It stays shrunk on another diagram, and a click opens it where it now is.
  await page.goto(`${WEB}/diagrams/${second}`);
  await expect(card(page, 'Shrunk around')).toBeVisible();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  const reopened = (await palette.boundingBox())!;
  expect(Math.abs(reopened.x - moved.x)).toBeLessThan(2);

  // A drag moves an open panel and leaves it open.
  await drag(-40, 30);
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  expect(Math.abs((await palette.boundingBox())!.x - (reopened.x - 40))).toBeLessThan(2);

  // The keyboard reaches both, and a press that barely moves is still a click.
  await handle.focus();
  await page.keyboard.press('Enter');
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await drag(2, 1);
  await expect(handle).toHaveAttribute('aria-expanded', 'true');

  // Bars shrink as well.
  const zoomHandle = page.getByRole('button', { name: 'Move or shrink zoom controls' });
  await zoomHandle.click();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeHidden();
  await zoomHandle.click();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();

  // Reset puts everything back, open.
  await handle.click();
  await reset.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  expect(await palette.boundingBox()).toEqual(open);
  await expect(reset).toBeDisabled();
});

test('17.20: panels move, and stay where they were put on every diagram', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Moved around');
  const first = await newDiagram('Panels one');
  const second = await newDiagram('Panels two');
  for (const d of [first, second]) await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 200, y: 200 }] });
  await page.goto(`${WEB}/diagrams/${first}`);
  await expect(card(page, 'Moved around')).toBeVisible();

  const palette = page.getByRole('complementary', { name: 'Palette' });
  const legend = page.getByRole('complementary', { name: 'Legend' });
  const zoom = page.getByRole('group', { name: 'Zoom' });
  const toolbar = page.locator('.canvas-toolbar');
  const map = page.locator('.minimap-panel');
  const reset = page.getByRole('button', { name: 'Reset panel positions' });
  const overlaps = async (a: typeof palette, b: typeof palette) => {
    const [p, q] = [(await a.boundingBox())!, (await b.boundingBox())!];
    return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
  };

  // The starting places no longer stack the legend or the zoom controls on the palette.
  await page.getByRole('complementary', { name: 'Details' }).getByLabel('Show legend').check();
  await expect(legend).toBeVisible();
  expect(await overlaps(legend, palette)).toBe(false);
  expect(await overlaps(zoom, palette)).toBe(false);
  await expect(reset).toBeDisabled();

  const start = (await palette.boundingBox())!;

  // Each kind of panel moves by its handle, including the ones that centre themselves.
  const drag = async (name: string, dx: number, dy: number) => {
    const h = (await page.getByRole('button', { name: `Move or shrink ${name}`, exact: true }).boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2 + dy, { steps: 4 });
    await page.mouse.up();
  };
  const toolbarStart = (await toolbar.boundingBox())!;
  await drag('toolbar', -100, 40);
  const movedToolbar = (await toolbar.boundingBox())!;
  expect(Math.abs(movedToolbar.x - (toolbarStart.x - 100))).toBeLessThan(2);
  expect(Math.abs(movedToolbar.y - (toolbarStart.y + 40))).toBeLessThan(2);

  await drag('palette', 60, 100);
  const movedPalette = (await palette.boundingBox())!;
  expect(Math.abs(movedPalette.x - (start.x + 60))).toBeLessThan(2);
  await drag('legend', 100, -200);
  await drag('zoom controls', 400, 0);
  await drag('map', -300, -100);
  await drag('details', -200, 40);
  const movedLegend = (await legend.boundingBox())!;
  const movedMap = (await map.boundingBox())!;

  // A panel can't be lost off the window.
  await drag('legend', 5000, 5000);
  const cornered = (await legend.boundingBox())!;
  expect(cornered.x + cornered.width).toBeLessThanOrEqual(1440);
  expect(cornered.y + cornered.height).toBeLessThanOrEqual(900);
  await drag('legend', movedLegend.x - cornered.x, movedLegend.y - cornered.y);

  // The arrow keys move it too, and leave the selected card alone (N9).
  await card(page, 'Moved around').click();
  const cardAt = (await card(page, 'Moved around').boundingBox())!;
  await palette.getByRole('button', { name: 'Move or shrink palette' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => Math.round((await palette.boundingBox())!.y)).toBe(Math.round(movedPalette.y + 16));
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => Math.round((await palette.boundingBox())!.y)).toBe(Math.round(movedPalette.y));
  expect((await card(page, 'Moved around').boundingBox())!.y).toBe(cardAt.y);

  // Another diagram, and a reload, open with the panels in the same places.
  const isAt = async (a: typeof palette, at: { x: number; y: number }) => {
    await expect.poll(async () => Math.round((await a.boundingBox())!.x)).toBe(Math.round(at.x));
    await expect.poll(async () => Math.round((await a.boundingBox())!.y)).toBe(Math.round(at.y));
  };
  await page.goto(`${WEB}/diagrams/${second}`);
  await expect(card(page, 'Moved around')).toBeVisible();
  await isAt(palette, movedPalette);
  await isAt(map, movedMap);
  await isAt(toolbar, movedToolbar);
  await page.reload();
  await expect(card(page, 'Moved around')).toBeVisible();
  await isAt(palette, movedPalette);

  // A remembered place comes back on screen in a smaller window, and returns when there is room.
  await page.setViewportSize({ width: 800, height: 500 });
  await expect.poll(async () => { const b = (await map.boundingBox())!; return b.x + b.width <= 800 && b.y + b.height <= 500; }).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await isAt(map, movedMap);

  // Reset puts everything back.
  await reset.click();
  await isAt(palette, start);
  await isAt(toolbar, toolbarStart);
  await expect(reset).toBeDisabled();
  await page.context().close();
});

test('17.6: dark mode changes the interface and canvas, and the choice persists', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Themed');
  const d = await newDiagram('Theme');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 200, y: 200 }] });
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Themed')).toBeVisible();
  const background = () => card(page, 'Themed').locator('.object-card').evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.locator('label.switcher select').selectOption('light');
  const light = await background();
  await page.locator('label.switcher select').selectOption('dark');
  await expect.poll(background).not.toBe(light);
  await expect(page.locator('.react-flow.dark')).toBeVisible();
  await page.reload();
  await expect(card(page, 'Themed')).toBeVisible();
  expect(await background()).not.toBe(light);
  await page.screenshot({ path: 'e2e/.results/dark.png' });
  await page.context().close();
});

test('N9: a canvas can be built with the keyboard alone', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  await object(s.types.technology, 'Keyboard tech');
  const app = await object(s.types.application, 'Keyboard app');
  const d = await newDiagram('Keyboard');
  await page.goto(`${WEB}/diagrams/${d}`);
  const palette = page.getByRole('complementary', { name: 'Palette' });

  // Adding existing objects works by keyboard too: the dialog opens on its search.
  await palette.getByRole('button', { name: 'Add existing…' }).focus();
  await page.keyboard.press('Enter');
  const browse = page.getByRole('dialog', { name: 'Add existing objects' });
  await page.keyboard.type('Keyboard');
  for (const name of ['Keyboard app', 'Keyboard tech']) {
    await browse.getByLabel(`Select ${name}`, { exact: true }).focus();
    await page.keyboard.press('Space');
  }
  await browse.getByRole('button', { name: 'Add 2 to diagram' }).focus();
  await page.keyboard.press('Enter');
  await saved(page);
  await expect(page.locator('.react-flow__node')).toHaveCount(2);

  // Tab to a card, select it, and nudge it with the arrow keys.
  const node = card(page, 'Keyboard app');
  await node.focus();
  await page.keyboard.press('Enter');
  await expect(node).toHaveClass(/selected/);
  const before = (await positions(d))['Keyboard app'];
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await positions(d))['Keyboard app'].x).toBeGreaterThan(before.x);
  await saved(page);

  // Connect without dragging, through the contextual toolbar.
  await page.getByLabel('Actions for Keyboard app').getByRole('button', { name: 'Connect' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('To object').selectOption({ label: 'Keyboard tech' });
  // The chooser shows its one answer rather than connecting by itself, since arrow keys pass through other targets.
  const only = dialog.getByRole('group', { name: 'Choose a relationship' }).getByRole('button');
  await expect(only).toHaveCount(1);
  await expect(only).toHaveText('Keyboard app runs on Keyboard tech');
  await only.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  expect((await s.viewer.get(`${s.W}/relationships?objectId=${app}`))).toHaveLength(1);
  await page.context().close();
});

test('3.5: connecting asks only when there is something to decide', async ({ browser }) => {
  const type = async (name: string) => (await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s` })).id as string;
  const [hub, spoke, form, single] = [await type('Hub'), await type('Spoke'), await type('Form'), await type('Single')];
  const rel = async (name: string, a: string, b: string) => (await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} by`, sourceTypeId: a, targetTypeId: b })).id as string;
  const feeds = await rel('feeds', hub, spoke);
  const drains = await rel('drains', hub, spoke);
  const fills = await rel('fills', hub, form);
  const links = await rel('links', hub, single);
  await s.admin.post(`${s.M}/relationship-types/${fills}/attributes`, { name: 'Reason', type: 'text', required: true });
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: 'Choices', objectTypeIds: [hub, spoke, form, single] })).id as string;
  const made = await Promise.all([[hub, 'The hub'], [spoke, 'A spoke'], [form, 'A form'], [single, 'A single'], [single, 'Already linked']].map(([t, n]) => object(t!, n!)));
  const [h, sp, fo, si, al] = made as [string, string, string, string, string];
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: 'Choices', diagramTypeId: dt })).id as string;
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [
    { op: 'place_object', objectId: h, x: 0, y: 300 }, { op: 'place_object', objectId: sp, x: 500, y: 0 }, { op: 'place_object', objectId: fo, x: 500, y: 200 },
    { op: 'place_object', objectId: si, x: 500, y: 400 }, { op: 'place_object', objectId: al, x: 500, y: 600 },
  ] });
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: links, sourceId: h, targetId: al });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(5);
  await page.waitForTimeout(350);
  const draw = async (to: string) => {
    await card(page, 'The hub').hover();
    const from = (await card(page, 'The hub').locator('.react-flow__handle-right').boundingBox())!;
    const end = (await card(page, to).boundingBox())!;
    await page.mouse.move(from.x + 4, from.y + 4);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  const related = async (id: string) => s.viewer.get(`${s.W}/relationships?objectId=${id}`);
  const dialog = page.getByRole('dialog');

  // One type that fits: no question, and it is real in the model.
  await draw('A single');
  await expect(page.locator('.react-flow__edge').filter({ hasText: 'links' })).toHaveCount(1);
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await related(si)).length).toBe(1);

  // Only one option because it already exists: that one is shown, and no second is made.
  await saved(page);
  await draw('Already linked');
  await expect(page.locator('.react-flow__edge').filter({ hasText: 'links' })).toHaveCount(2);
  await expect(dialog).toHaveCount(0);
  expect(await related(al)).toHaveLength(1);
  await saved(page);

  // Two types fit, so the choice is still the person's.
  await draw('A spoke');
  // Each answer is one click.
  const choices = dialog.getByRole('group', { name: 'Choose a relationship' }).getByRole('button');
  await expect(choices).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'The hub drains A spoke' })).toBeVisible();
  await dialog.getByRole('button', { name: 'The hub feeds A spoke' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await related(sp)).map((r: any) => r.relationshipTypeId)).toEqual([feeds]);
  await saved(page);

  // One type, but with a required value only a person can give.
  await draw('A form');
  await expect(dialog.getByLabel(/Reason/)).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'Choose a relationship' })).toHaveCount(0);
  await dialog.getByLabel(/Reason/).fill('Because');
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await related(fo))[0].attributes.reason).toBe('Because');
  await page.context().close();
});

test('3.21: an object created on a diagram relates to its subject, asking which when several fit', async ({ browser }) => {
  const tag = `Sub${Date.now()}`;
  const type = async (name: string) => (await s.admin.post(`${s.M}/object-types`, { name: `${tag} ${name}`, pluralName: `${tag} ${name}s` })).id as string;
  const unit = await type('Unit');
  const tool = await type('Tool');
  const site = await type('Site');
  // Not containment, so what is made here sits beside the subject rather than inside it (3.31).
  const rel = async (name: string, inverseName: string, sourceTypeId: string, targetTypeId: string) => (await s.admin.post(`${s.M}/relationship-types`, { name, inverseName, sourceTypeId, targetTypeId, containment: false })).id as string;
  const operates = await rel('operates', 'is operated by', unit, tool);
  const funds = await rel('funds', 'is funded by', unit, tool);
  const occupies = await rel('occupies', 'is occupied by', unit, site);
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: `${tag} View`, renderer: 'graph', defaultLayout: 'manual', objectTypeIds: [unit, tool, site] })).id as string;
  const subject = await object(unit, `${tag} Sales`);
  // The subject is placed as its boundary when the diagram is made (3.31).
  const d = await newDiagram(`${tag} D`, { diagramTypeId: dt, subjectObjectId: subject });
  const linksOf = async (name: string) => {
    const found = await s.viewer.post(`${s.W}/objects/query`, { q: `${tag} ${name}`, limit: 1 });
    return (await s.viewer.get(`${s.W}/relationships?objectId=${found.items[0].id}`)).map((r: any) => r.relationshipTypeId);
  };

  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  const palette = page.getByRole('complementary', { name: 'Palette' });
  const dialog = page.getByRole('dialog');

  // One fits, so it is used and said.
  await palette.getByRole('button', { name: `${tag} Site`, exact: true }).click();
  await expect(dialog).toContainText(`${tag} Sales occupies this ${tag} Site`);
  await expect(dialog.getByLabel(new RegExp(`^Relationship to`))).toHaveCount(0);
  await dialog.getByLabel('Name (required)').fill(`${tag} Leeds`);
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, `${tag} Leeds`)).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await saved(page);
  expect(await linksOf('Leeds')).toEqual([occupies]);

  // Several fit, so it will not go ahead until told which.
  await palette.getByRole('button', { name: `${tag} Tool`, exact: true }).click();
  await dialog.getByLabel('Name (required)').fill(`${tag} Hammer`);
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(dialog.getByRole('alert').first()).toContainText(`Choose how this relates to ${tag} Sales`);
  await dialog.getByLabel(new RegExp(`^Relationship to ${tag} Sales`)).selectOption({ label: `${tag} Sales operates this ${tag} Tool` });
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, `${tag} Hammer`)).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await saved(page);
  expect(await linksOf('Hammer')).toEqual([operates]);

  // The other choice draws its line too, with nothing to configure on the diagram type (1.9).
  await palette.getByRole('button', { name: `${tag} Tool`, exact: true }).click();
  await dialog.getByLabel('Name (required)').fill(`${tag} Wrench`);
  await dialog.getByLabel(new RegExp(`^Relationship to ${tag} Sales`)).selectOption({ label: `${tag} Sales funds this ${tag} Tool` });
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, `${tag} Wrench`)).toBeVisible();
  await saved(page);
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  expect(await linksOf('Wrench')).toEqual([funds]);

  // None is an answer too.
  await palette.getByRole('button', { name: `${tag} Tool`, exact: true }).click();
  await dialog.getByLabel('Name (required)').fill(`${tag} Spanner`);
  await dialog.getByLabel(new RegExp(`^Relationship to ${tag} Sales`)).selectOption({ label: 'None' });
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, `${tag} Spanner`)).toBeVisible();
  await saved(page);
  expect(await linksOf('Spanner')).toEqual([]);

  // An existing object added through the palette is left as it is.
  const existing = await object(tool, `${tag} Existing`);
  await addExisting(page, `${tag} Existing`);
  await expect(card(page, `${tag} Existing`)).toBeVisible();
  await saved(page);
  expect(await s.viewer.get(`${s.W}/relationships?objectId=${existing}`)).toEqual([]);
  await page.context().close();
});

test('2.15 to 2.17: a deleted object is archived, and an Administrator restores or purges it', async ({ browser }) => {
  const tag = `Arc${Date.now()}`;
  const app = await object(s.types.application, `${tag} App`);
  const tech = await object(s.types.technology, `${tag} Tech`);
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.runsOn, sourceId: app, targetId: tech });
  const d = await newDiagram(`${tag} D`);
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }, { op: 'place_object', objectId: tech, x: 400, y: 0 }] });

  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await card(page, `${tag} Tech`).click();
  await page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: 'Delete from model' }).click();
  await expect(page.getByRole('dialog')).toContainText('An Administrator can restore it');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete from model' }).click();
  await expect(card(page, `${tag} Tech`)).toHaveCount(0);

  // Architects cannot see the archive.
  await page.goto(`${WEB}/settings`);
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Members' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Archive' })).toHaveCount(0);
  await page.goto(`${WEB}/settings/archive`);
  await expect(page.getByText('That page does not exist.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Archive/ })).toHaveCount(0);
  await page.context().close();

  const admin = await signIn(browser, 'admin', s);
  await admin.goto(`${WEB}/settings/archive`);
  const row = admin.getByRole('row', { name: new RegExp(`${tag} Tech`) });
  await expect(row).toContainText('1 relationship, 1 diagram');
  await row.getByRole('button', { name: `Restore ${tag} Tech` }).click();
  await expect(row).toHaveCount(0);
  await admin.goto(`${WEB}/diagrams/${d}`);
  await expect(card(admin, `${tag} Tech`)).toBeVisible();
  await expect(admin.locator('.react-flow__edge')).toHaveCount(1);

  // Purging asks first, and then it is gone for good.
  await s.architect.del(`${s.W}/objects/${tech}`);
  await admin.goto(`${WEB}/settings/archive`);
  await row.getByRole('button', { name: `Purge ${tag} Tech` }).click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog).toContainText('cannot be restored');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: `Purge ${tag} Tech` }).click();
  await dialog.getByRole('button', { name: 'Purge for good' }).click();
  await expect(row).toHaveCount(0);
  await expect(s.admin.get(`${s.W}/objects/${tech}`)).rejects.toThrow('404');
  await admin.context().close();
});

test('2.19: an Administrator purges the whole archive at once, after confirming', async ({ browser }) => {
  const tag = `ArcAll${Date.now()}`;
  const first = await object(s.types.application, `${tag} One`);
  const second = await object(s.types.technology, `${tag} Two`);
  await s.architect.del(`${s.W}/objects/${first}`);
  await s.architect.del(`${s.W}/objects/${second}`);

  const admin = await signIn(browser, 'admin', s);
  await admin.goto(`${WEB}/settings/archive`);
  const rows = admin.getByRole('row', { name: new RegExp(tag) });
  await expect(rows).toHaveCount(2);
  await admin.getByRole('button', { name: 'Purge all', exact: true }).click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog).toContainText('none of it can be restored');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows).toHaveCount(2);

  await admin.getByRole('button', { name: 'Purge all', exact: true }).click();
  await dialog.getByRole('button', { name: 'Purge all for good' }).click();
  await expect(rows).toHaveCount(0);
  await expect(admin.getByText('Nothing is archived.')).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Purge all', exact: true })).toHaveCount(0);
  await admin.context().close();
});

test('N12: a failed save keeps retrying, shows it, and loses nothing', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Offline');
  const d = await newDiagram('Offline');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] });
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Offline')).toBeVisible();
  const start = (await positions(d)).Offline;

  await page.route('**/ops', (r) => r.abort());
  await dragBy(page, 'Offline', 200, 100);
  await expect(page.locator('.save-state')).toHaveText('Not saved yet. Retrying…');
  expect((await positions(d)).Offline).toEqual(start);
  await page.unroute('**/ops');
  await saved(page);
  await expect.poll(async () => (await positions(d)).Offline.x).toBeGreaterThan(start.x);
  await page.context().close();
});

test('a refused change is explained, and the canvas returns to the truth', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const app = await object(s.types.application, 'Refused');
  const d = await newDiagram('Refusal');
  await page.goto(`${WEB}/diagrams/${d}`);
  await page.getByRole('complementary', { name: 'Palette' }).getByRole('button', { name: 'Add existing…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add existing objects' });
  await dialog.getByRole('searchbox').fill('Refused');
  await dialog.getByLabel('Select Refused', { exact: true }).check();
  // Someone else places it first, so this client's choice is out of date.
  await s.admin.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] });
  await dialog.getByRole('button', { name: 'Add 1 to diagram' }).click();
  await expect(page.getByRole('alert')).toContainText('already on this diagram');
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
  await page.context().close();
});

test('1.17 and 10.8: a Viewer can look but not change anything', async ({ browser }) => {
  const app = await object(s.types.application, 'Read only');
  const d = await newDiagram('Viewer');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 100, y: 100 }] });
  const page = await signIn(browser, 'viewer', s);
  await expect(page.getByRole('button', { name: 'New diagram' })).toHaveCount(0);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Read only')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Palette' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);

  const before = await positions(d);
  await dragBy(page, 'Read only', 200, 200);
  await card(page, 'Read only').click();
  await page.keyboard.press('Delete');
  await expect(card(page, 'Read only')).toBeVisible();
  await expect(page.getByLabel('Actions for Read only').getByRole('button', { name: 'Connect' })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Details' }).getByLabel('Name (required)')).toBeDisabled();
  expect(await positions(d)).toEqual(before);
  await page.context().close();
});

test('3.16 to 3.18: the list searches and sorts, and manages diagrams', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  await newDiagram('Zebra list test');
  await newDiagram('Aardvark list test');
  await page.reload();
  await page.getByPlaceholder('Search diagrams').fill('list test');
  const names = page.locator('tbody tr td:first-child a');
  await expect(names).toHaveText(['Aardvark list test', 'Zebra list test']);
  await page.getByRole('button', { name: /^Name/ }).click();
  await expect(names).toHaveText(['Zebra list test', 'Aardvark list test']);

  const row = page.locator('tbody tr').filter({ hasText: 'Aardvark' });
  await row.getByRole('button', { name: 'Pin' }).click();
  await expect(page.locator('tbody tr').first()).toContainText('Pinned');
  await row.getByRole('button', { name: 'Duplicate' }).click();
  await expect(page.locator('tbody tr').filter({ hasText: 'Aardvark list test copy' })).toBeVisible();
  const copy = page.locator('tbody tr').filter({ hasText: 'Aardvark list test copy' });
  await copy.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete diagram' }).click();
  await expect(copy).toHaveCount(0);

  await page.locator('tbody tr').filter({ hasText: 'Zebra' }).getByRole('link').click();
  const details = page.getByRole('complementary', { name: 'Details' });
  await details.getByLabel('Name', { exact: true }).fill('Zebra renamed');
  await details.getByLabel('Description').fill('Striped');
  await details.getByRole('button', { name: 'Save details' }).click();
  await expect(page.locator('.canvas-title')).toContainText('Zebra renamed');
  await page.getByRole('link', { name: 'Back to diagrams' }).click();
  await page.getByPlaceholder('Search diagrams').fill('Striped');
  await expect(names).toHaveText(['Zebra renamed']);
  await page.context().close();
});

test('3.16: the filter panel narrows the list by subject type and object shown, and the address keeps it', async ({ browser }) => {
  const app = await object(s.types.application, 'Filterable app');
  const tech = await object(s.types.technology, 'Filterable tech');
  await newDiagram('Filter about app', { subjectObjectId: app });
  const general = await newDiagram('Filter general');
  await s.architect.post(`${s.W}/diagrams/${general}/ops`, { ops: [{ op: 'place_object', objectId: tech, x: 0, y: 0 }] });
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/diagrams?q=Filter`);
  const names = page.locator('tbody tr td:first-child a');
  await expect(names).toHaveText(['Filter about app', 'Filter general']);

  // Only Applications: a diagram without a subject drops out.
  await page.getByTitle('Show only Applications').click();
  await expect(names).toHaveText(['Filter about app']);
  await page.reload();
  await expect(names).toHaveText(['Filter about app']);
  await expect(page.getByPlaceholder('Search diagrams')).toHaveValue('Filter');

  await page.getByRole('button', { name: 'All types' }).click();
  await page.getByLabel('Find an object').fill('Filterable tech');
  await page.getByRole('button', { name: 'Filterable tech' }).click();
  await expect(names).toHaveText(['Filter general']);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByPlaceholder('Search diagrams')).toHaveValue('');
  await expect(page.getByRole('status').filter({ hasText: /of/ })).toBeVisible();
  await page.context().close();
});

test('auto layout separates a stacked diagram as one undo step', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const ids = await Promise.all(['A1', 'A2', 'A3'].map((n) => object(s.types.application, n)));
  const d = await newDiagram('Layout');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: ids.map((objectId) => ({ op: 'place_object', objectId, x: 0, y: 0 })) });
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  await page.getByRole('button', { name: 'Auto layout' }).click();
  await expect.poll(async () => new Set(Object.values(await positions(d)).map((e) => e.y)).size).toBe(3);
  await saved(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => new Set(Object.values(await positions(d)).map((e) => e.y)).size).toBe(1);
  await page.context().close();
});

test('a diagram that does not exist shows a way back', async ({ browser }) => {
  const page = await signIn(browser, 'viewer', s);
  await page.goto(`${WEB}/diagrams/00000000-0000-4000-8000-000000000000`);
  await expect(page.getByRole('alert')).toContainText('not found');
  await expect(page.getByRole('link', { name: 'Back to diagrams' })).toBeVisible();
  await page.context().close();
});

test('16.2, 16.3, 17.5 and 17.8: selecting, duplicating, framing, resizing and dropping', async ({ browser }) => {
  const page = await signIn(browser, 'architect', s);
  const ids = [await object(s.types.application, 'Near one'), await object(s.types.application, 'Near two'), await object(s.types.application, 'Far away')];
  const d = await newDiagram('Hotkeys');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, {
    ops: [{ op: 'place_object', objectId: ids[0], x: 0, y: 0 }, { op: 'place_object', objectId: ids[1], x: 0, y: 200 }, { op: 'place_object', objectId: ids[2], x: 900, y: 0 }],
  });
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  const transform = () => page.locator('.react-flow__viewport').evaluate((e) => (e as HTMLElement).style.transform);
  await expect.poll(transform).not.toContain('translate(0px, 0px) scale(1)');

  // Shift+drag box-selects the two cards inside the box.
  const one = (await card(page, 'Near one').boundingBox())!;
  const two = (await card(page, 'Near two').boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(one.x - 15, one.y - 15);
  await page.mouse.down();
  await page.mouse.move(two.x + two.width + 15, two.y + two.height + 15, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
  await expect(page.getByRole('toolbar', { name: 'Align and distribute' })).toContainText('2 selected');

  // Shift+C frames the selection, and Cmd/Ctrl+Shift+C frames everything.
  const whole = await transform();
  await page.keyboard.press('Shift+C');
  await expect.poll(transform).not.toBe(whole);
  const framed = await transform();
  await page.keyboard.press('Control+Shift+C');
  await expect.poll(transform).not.toBe(framed);

  // Hold Space to pan, even when starting on a card.
  await expect(card(page, 'Far away')).toBeVisible();
  await page.waitForTimeout(350);
  const beforePan = await transform();
  const far = (await card(page, 'Far away').boundingBox())!;
  await page.keyboard.down('Space');
  await page.mouse.move(far.x + 20, far.y + 20);
  await page.mouse.down();
  await page.mouse.move(far.x + 90, far.y + 60, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect.poll(transform).not.toBe(beforePan);

  // Cmd/Ctrl+D makes a real copy in the model and places it.
  await card(page, 'Far away').click();
  await page.keyboard.press('Control+d');
  await expect(card(page, 'Far away copy')).toBeVisible();
  await saved(page);
  expect((await s.viewer.get(`${s.W}/objects?q=Far away copy`))).toHaveLength(1);

  // Resizing is saved with the diagram.
  await card(page, 'Near one').click();
  const handle = page.locator('.react-flow__resize-control.handle.bottom.right').first();
  const corner = (await handle.boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + 80, corner.y + 50, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await positions(d))['Near one'].width).toBeGreaterThan(220);

  // Dragging a type from the palette creates it where the mouse lets go.
  await page.getByRole('complementary', { name: 'Palette' }).getByRole('button', { name: 'Application', exact: true })
    .dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 720, y: 760 } });
  await page.getByRole('dialog').getByLabel('Name (required)').fill('Dropped in');
  await page.getByRole('dialog').getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, 'Dropped in')).toBeVisible();
  const box = (await card(page, 'Dropped in').boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(60);
  expect(Math.abs(box.y + box.height / 2 - 760)).toBeLessThan(60);

  // The line style changes with the diagram's setting, and undo restores it.
  await page.locator('.react-flow__pane').click({ position: { x: 720, y: 500 } });
  await page.getByRole('complementary', { name: 'Details' }).getByLabel('Line style').selectOption('orthogonal');
  await expect.poll(async () => (await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings.lineShape).toBe('orthogonal');
  await page.context().close();
});

test('15.3: an Administrator sets defaults that new diagrams use', async ({ browser }) => {
  const page = await signIn(browser, 'admin', s);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Line style').selectOption('straight');
  await expect.poll(async () => (await s.admin.get(`/orgs/${s.org}/diagram-defaults`)).lineShape).toBe('straight');
  expect((await s.architect.post(`${s.W}/diagrams`, { name: 'After default', diagramTypeId: s.landscape })).settings.lineShape).toBe('straight');
  await s.admin.patch(`/orgs/${s.org}/diagram-defaults`, { lineShape: 'curved' });
  await page.context().close();
});

test('3.3, 3.4: the palette creates from a type, asking its name, and existing objects are added by browsing', async ({ browser }) => {
  const tag = `Fc${Date.now()}`;
  await object(s.types.application, `${tag} Ledger`);
  const id = await newDiagram(`${tag} Find`);
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  const palette = page.getByRole('complementary', { name: 'Palette' });

  // The palette holds the types and a way into what exists, and nothing else.
  await expect(palette.getByRole('searchbox')).toHaveCount(0);
  await expect(palette.getByRole('combobox')).toHaveCount(0);
  await addExisting(page, `${tag} Ledger`);
  await expect(card(page, `${tag} Ledger`)).toBeVisible();
  await saved(page);

  // Choosing a type asks for the name.
  await palette.getByRole('button', { name: 'Technology', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name (required)').fill(`${tag} Vault`);
  await dialog.getByRole('button', { name: 'Create and place' }).click();
  await expect(card(page, `${tag} Vault`)).toContainText('Technology');
  await saved(page);

  // A name already in the model is warned of.
  await palette.getByRole('button', { name: 'Application', exact: true }).click();
  await dialog.getByLabel('Name (required)').fill(`${tag} Ledger`);
  await expect(dialog).toContainText('already exists');
  await page.context().close();
});

test('3.4: recently changed lists everyone\'s changes newest first, Just mine keeps mine, and what cannot be added is shown but not ticked', async ({ browser }) => {
  const tag = `Rc${Date.now()}`;
  const placed = await object(s.types.application, `${tag} Placed`);
  await object(s.types.technology, `${tag} Mine`);
  await s.admin.post(`${s.W}/objects`, { objectTypeId: s.types.application, name: `${tag} Theirs` });
  const id = await newDiagram(`${tag} Recent`);
  await s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: [{ op: 'place_object', objectId: placed, x: 0, y: 0 }] });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  await page.getByRole('complementary', { name: 'Palette' }).getByRole('button', { name: 'Add existing…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add existing objects' });
  await dialog.getByRole('tab', { name: 'Recently changed' }).click();
  await expect(dialog.getByRole('tab', { name: 'Recently changed' })).toHaveAttribute('aria-selected', 'true');

  const rows = dialog.locator('tbody tr');
  await expect(rows.nth(0)).toContainText(`${tag} Theirs`);
  await expect(rows.nth(0)).toContainText('Ada Demo');
  await expect(rows.nth(1)).toContainText(`${tag} Mine`);
  const already = dialog.getByRole('row', { name: new RegExp(`${tag} Placed`) });
  await expect(already).toContainText('Already on this diagram');
  await expect(already.getByRole('checkbox')).toBeDisabled();

  await dialog.getByLabel('Just mine').check();
  await expect(dialog.getByRole('row', { name: new RegExp(`${tag} Theirs`) })).toHaveCount(0);
  await expect(rows.nth(0)).toContainText(`${tag} Mine`);

  // What is ticked here is added like anything found on the other tab.
  await dialog.getByLabel(`Select ${tag} Mine`, { exact: true }).check();
  await dialog.getByRole('tab', { name: 'Add existing' }).click();
  await dialog.getByRole('searchbox').fill(`${tag} Theirs`);
  await dialog.getByLabel(`Select ${tag} Theirs`, { exact: true }).check();
  await dialog.getByRole('button', { name: 'Add 2 to diagram' }).click();
  await expect(card(page, `${tag} Mine`)).toBeVisible();
  await expect(card(page, `${tag} Theirs`)).toBeVisible();
  await saved(page);
  await page.context().close();
});

test('3.22: a line dropped on empty canvas offers what that card can connect to', async ({ browser }) => {
  const tag = `Dg${Date.now()}`;
  const app = await object(s.types.application, `${tag} App`);
  const known = await object(s.types.technology, `${tag} Known`);
  await object(s.types.technology, `${tag} Other`);
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.runsOn, sourceId: app, targetId: known, attributes: {} });
  const id = await newDiagram(`${tag} Drag`);
  await s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  await expect(card(page, `${tag} App`)).toBeVisible();
  const edges = page.locator('.react-flow__edge');

  const dragOut = async () => {
    await card(page, `${tag} App`).hover();
    const from = (await card(page, `${tag} App`).locator('.react-flow__handle-right').boundingBox())!;
    await page.mouse.move(from.x + 4, from.y + 4);
    await page.mouse.down();
    await page.mouse.move(from.x + 260, from.y + 40 + (await edges.count()) * 130, { steps: 8 });
    await page.mouse.up();
    return page.getByRole('dialog', { name: `Connect ${tag} App to` });
  };

  // What the model already relates comes first, and placing it draws the line that is already there.
  let picker = await dragOut();
  await expect(picker.getByRole('region', { name: 'Already related' }).getByRole('button', { name: new RegExp(`${tag} Known`) })).toBeVisible();
  await expect(picker.getByRole('region', { name: 'Existing objects' }).getByRole('button', { name: new RegExp(`${tag} Other`) })).toBeVisible();
  await expect(picker.getByRole('region', { name: 'Existing objects' }).getByRole('button', { name: new RegExp(`${tag} Known`) })).toHaveCount(0);
  await picker.getByRole('button', { name: new RegExp(`${tag} Known`) }).click();
  await expect(picker).toHaveCount(0);
  await expect(card(page, `${tag} Known`)).toBeVisible();
  await expect(edges).toHaveCount(1);
  await saved(page);

  // Escape leaves everything as it was.
  picker = await dragOut();
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.locator('.react-flow__node')).toHaveCount(2);

  // Another existing object gets the only relationship that fits, without asking.
  picker = await dragOut();
  await picker.getByRole('searchbox').fill(`${tag} Other`);
  await picker.getByRole('button', { name: new RegExp(`${tag} Other`) }).click();
  await expect(card(page, `${tag} Other`)).toBeVisible();
  await expect(edges).toHaveCount(2);
  await saved(page);
  const other = (await s.viewer.post(`${s.W}/objects/query`, { q: `${tag} Other` })).items[0].id;
  expect((await s.viewer.get(`${s.W}/relationships?objectId=${other}`)).map((r: any) => r.relationshipTypeId)).toEqual([s.rels.runsOn]);

  // Something new is created from its name and connected the same way, with types the metamodel doesn't connect left out.
  picker = await dragOut();
  await picker.getByRole('searchbox').fill(`${tag} New`);
  await expect(picker.getByRole('button', { name: 'Organisation', exact: true })).toBeVisible();
  await picker.getByRole('button', { name: 'Technology', exact: true }).click();
  await expect(card(page, `${tag} New`)).toBeVisible();
  await expect(edges).toHaveCount(3);
  await saved(page);
  await page.context().close();
});

test('3.4: many existing objects are found, ticked across searches and added together, however long their names', async ({ browser }) => {
  const tag = `Br${Date.now()}`;
  const long = `${tag} ${'a very long application name that does not fit '.repeat(3)}end`;
  // More than a page of results, all sorted before the ones the test is looking for.
  for (let i = 0; i < 105; i++) await object(s.types.technology, `${tag} A tech ${String(i).padStart(3, '0')}`);
  await object(s.types.application, long);
  await object(s.types.application, `${tag} Z app`);
  await object(s.types.organisation, `${tag} Z org`);
  const id = await newDiagram(`${tag} Browse`);
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  const palette = page.getByRole('complementary', { name: 'Palette' });

  // Browse pages through what can be added, wraps long names, and keeps what is ticked through a new search and page.
  await palette.getByRole('button', { name: 'Add existing…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add existing objects' });
  await dialog.getByRole('searchbox').fill(`${tag} a very long`);
  const name = dialog.getByRole('cell', { name: long, exact: true });
  const box = (await name.boundingBox())!;
  expect(box.height).toBeGreaterThan(24);
  expect(box.x + box.width).toBeLessThanOrEqual((await dialog.boundingBox())!.x + (await dialog.boundingBox())!.width);
  await dialog.getByRole('searchbox').fill(tag);
  await expect(dialog.getByRole('status')).toContainText('1 to 100 of 108');
  await dialog.getByLabel(`Select ${tag} A tech 000`).check();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByRole('status')).toContainText('101 to 108 of 108');
  await dialog.getByRole('row', { name: new RegExp(`${tag} Z org`) }).click();
  await dialog.getByRole('searchbox').fill(`${tag} Z app`);
  await expect(dialog.getByRole('status')).toContainText('1 to 1 of 1');
  await dialog.getByLabel(`Select ${tag} Z app`).check();
  await dialog.getByRole('button', { name: 'Add 3 to diagram' }).click();
  await expect(dialog).toHaveCount(0);
  for (const added of [`${tag} A tech 000`, `${tag} Z org`, `${tag} Z app`]) await expect(card(page, added)).toBeVisible();
  await saved(page);

  // What was added is no longer offered, and one undo takes it all away.
  await palette.getByRole('button', { name: 'Add existing…' }).click();
  await dialog.getByRole('searchbox').fill(tag);
  await expect(dialog.getByRole('status')).toContainText('1 to 100 of 105');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, `${tag} Z app`)).toHaveCount(0);
  await expect(card(page, `${tag} A tech 000`)).toHaveCount(0);
  await saved(page);
  await page.context().close();
});

test('3.7: Show related adds only what stays ticked, and the relationships between them', async ({ browser }) => {
  const tag = `Rel${Date.now()}`;
  const app = await object(s.types.application, `${tag} App`);
  const kept = await object(s.types.technology, `${tag} Kept`);
  const dropped = await object(s.types.technology, `${tag} Dropped`);
  for (const target of [kept, dropped]) await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.runsOn, sourceId: app, targetId: target });
  const id = await newDiagram(`${tag} D`);
  await s.architect.post(`${s.W}/diagrams/${id}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${id}`);
  await card(page, `${tag} App`).click();
  await page.getByRole('button', { name: 'Show related' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('2 objects and 2 relationships to add');
  await dialog.getByRole('checkbox', { name: `${tag} Dropped` }).uncheck();
  await expect(dialog).toContainText('1 object and 1 relationship to add');

  // Everything can be turned on and off again at once.
  await dialog.getByRole('checkbox', { name: 'All' }).click();
  await expect(dialog).toContainText('2 objects and 2 relationships to add');
  await dialog.getByRole('checkbox', { name: `${tag} Dropped` }).uncheck();
  await dialog.getByRole('button', { name: 'Add to diagram' }).click();
  await expect(card(page, `${tag} Kept`)).toBeVisible();
  await expect(card(page, `${tag} Dropped`)).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await saved(page);
  await page.context().close();
});

test('1.19 and 3.23: data model ends are set in the details panel and drawn as crow’s feet in place of arrows', async ({ browser }) => {
  const entity = (await s.admin.post(`${s.M}/object-types`, { name: 'Entity', pluralName: 'Entities' })).id as string;
  const places = (await s.admin.post(`${s.M}/relationship-types`, {
    name: 'places', inverseName: 'is placed by', sourceTypeId: entity, targetTypeId: entity, dataModel: true, containment: false, direction: 'bidirectional',
  })).id as string;
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: 'Entities', objectTypeIds: [entity] })).id as string;
  const [customer, order] = [await object(entity, 'Customer'), await object(entity, 'Order')];
  const rel = await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: places, sourceId: customer, targetId: order });
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: 'Orders', diagramTypeId: dt })).id as string;
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [
    { op: 'place_object', objectId: customer, x: 0, y: 0 }, { op: 'place_object', objectId: order, x: 500, y: 0 },
  ] });

  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  const edge = page.locator('.react-flow__edge').filter({ hasText: 'places' });
  await expect(edge).toHaveCount(1);
  // No ends set yet: a plain line, with no arrows even though the type is bidirectional.
  await expect(edge.locator('.data-model-end')).toHaveCount(0);
  await expect(edge.locator('path[marker-end], path[marker-start]')).toHaveCount(0);

  const line = (await edge.locator('.react-flow__edge-path').boundingBox())!;
  await page.mouse.click(line.x + line.width / 4, line.y + line.height / 2);
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details).toContainText('Source cardinality is drawn at Customer');
  await details.getByLabel('Source cardinality').selectOption('Exactly one');
  await details.getByLabel('Target cardinality').selectOption('Zero or many');
  await expect(details).toContainText('Each Customer places zero or many Order');
  await expect(details).toContainText('Each Order is placed by exactly one Customer');
  await details.getByRole('button', { name: 'Save' }).click();

  await expect(edge.locator('.data-model-end[data-end="Exactly one"]')).toHaveCount(1);
  await expect(edge.locator('.data-model-end[data-end="Zero or many"] circle')).toHaveCount(1);
  await expect.poll(async () => (await s.viewer.get(`${s.W}/relationships/${rel.id}`)).attributes)
    .toEqual({ source_cardinality: 'Exactly one', target_cardinality: 'Zero or many' });

  // Set outside the diagram, it shows on the next load.
  const now = await s.viewer.get(`${s.W}/relationships/${rel.id}`);
  await s.architect.patch(`${s.W}/relationships/${rel.id}`, { version: now.version, attributes: { source_cardinality: 'One or many', target_cardinality: 'Zero or many' } });
  await page.reload();
  await expect(edge.locator('.data-model-end[data-end="One or many"]')).toHaveCount(1);
  await page.context().close();
});

test('3.29: an end of a line is dragged round its card, stays there, and can be let go again', async ({ browser }) => {
  const app = await object(s.types.application, 'Ends app');
  const tech = await object(s.types.technology, 'Ends tech');
  const rel = (await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.runsOn, sourceId: app, targetId: tech })).id as string;
  const d = await newDiagram('Line ends');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }, { op: 'place_object', objectId: tech, x: 500, y: 0 }] });
  const ends = async () => (await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings.lineEnds[rel];
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  const line = page.locator('.react-flow__edge');
  await expect(line).toHaveCount(1);
  const start = page.getByRole('button', { name: 'Move the start of runs on' });
  const end = page.getByRole('button', { name: 'Move the end of runs on' });
  await expect(end).toHaveCount(0);

  // Selecting the line shows its ends, and one dragged to the top of its card stays there.
  await line.click();
  await expect(end).toBeVisible();
  const target = (await card(page, 'Ends tech').boundingBox())!;
  const handle = (await end.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width * 0.4, target.y - 20, { steps: 8 });
  await page.mouse.move(target.x + target.width / 2, target.y - 10, { steps: 4 });
  await page.mouse.up();
  await saved(page);
  expect(await ends()).toEqual({ target: 0.5 });

  // It is still there after a reload.
  await page.reload();
  await line.click();
  const after = (await end.boundingBox())!;
  const tech2 = (await card(page, 'Ends tech').boundingBox())!;
  expect(Math.abs(after.x + after.width / 2 - (tech2.x + tech2.width / 2))).toBeLessThan(4);
  expect(Math.abs(after.y + after.height / 2 - tech2.y)).toBeLessThan(4);
  await expect(end).toHaveClass(/is-fixed/);

  // The keyboard moves the other end, and Delete lets an end find its own place again, which undo reverses.
  await start.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await saved(page);
  // It was on the right side, facing the other card, and a quarter of the way further round is still within reach of it.
  const source = (await ends()).source as number;
  expect(source).toBeGreaterThan(1.25);
  expect(source).toBeLessThan(2.25);
  await expect(line).toHaveCount(1);
  await end.dblclick();
  await saved(page);
  expect(await ends()).toEqual({ source });
  await page.keyboard.press('Control+z');
  await saved(page);
  expect(await ends()).toEqual({ source, target: 0.5 });

  // Taking the line off frees its ends, so it finds its own place when put back. Undoing the removal brings them back.
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
  await line.click();
  await page.keyboard.press('Delete');
  await expect(line).toHaveCount(0);
  await saved(page);
  expect(await ends()).toBeUndefined();
  await page.keyboard.press('Control+z');
  await expect(line).toHaveCount(1);
  await saved(page);
  expect(await ends()).toEqual({ source, target: 0.5 });
  await page.keyboard.press('Control+y');
  await expect(line).toHaveCount(0);
  await saved(page);
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_edge', relationshipId: rel }] });
  expect(await ends()).toBeUndefined();
  await page.reload();
  await line.click();
  await expect(end).not.toHaveClass(/is-fixed/);
  await page.context().close();
});

test('3.37: a relationship is relabelled with F2 or in its details, on every diagram, keeping its type', async ({ browser }) => {
  const app = await object(s.types.application, 'Relabel app');
  const tech = await object(s.types.technology, 'Relabel tech');
  await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.runsOn, sourceId: app, targetId: tech });
  const place = { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }, { op: 'place_object', objectId: tech, x: 600, y: 0 }] };
  const d = await newDiagram('Relabel one');
  const other = await newDiagram('Relabel two');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, place);
  await s.architect.post(`${s.W}/diagrams/${other}/ops`, place);
  const stored = async () => (await s.viewer.get(`${s.W}/relationships?objectId=${app}`))[0];
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  const text = page.locator('.react-flow__edge-text');
  await expect(text).toHaveText('runs on');

  // F2 on the selected line types over its label; Escape leaves it as it was.
  await page.locator('.react-flow__edge-textbg').click();
  await page.keyboard.press('F2');
  const box = page.getByRole('textbox', { name: 'Label of runs on' });
  await expect(box).toBeFocused();
  await box.fill('hosted by');
  await box.press('Escape');
  await expect(text).toHaveText('runs on');
  expect((await stored()).label).toBeNull();

  await page.keyboard.press('F2');
  await box.fill('hosted by');
  await box.press('Enter');
  await expect(text).toHaveText('hosted by');
  await expect.poll(async () => (await stored()).label).toBe('hosted by');
  expect((await stored()).relationshipTypeId).toBe(s.rels.runsOn);

  // The details panel shows the same label, and still reads by the type's name.
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details.getByLabel('Label')).toHaveValue('hosted by');
  await expect(details.getByText('runs on', { exact: true })).toBeVisible();

  // It shows on another diagram too, and emptying it there puts the type's name back.
  await page.goto(`${WEB}/diagrams/${other}`);
  await expect(text).toHaveText('hosted by');
  await page.locator('.react-flow__edge-textbg').click();
  await details.getByLabel('Label').fill('');
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(text).toHaveText('runs on');
  await expect.poll(async () => (await stored()).label).toBeNull();

  // More than 50 characters cannot be typed.
  await page.getByRole('button', { name: 'Move the label of runs on along it' }).focus();
  await page.keyboard.press('F2');
  await box.fill('x'.repeat(60));
  await expect(box).toHaveValue('x'.repeat(50));
  await box.press('Escape');

  // A viewer cannot relabel.
  const viewer = await signIn(browser, 'viewer', s);
  await viewer.goto(`${WEB}/diagrams/${d}`);
  await viewer.locator('.react-flow__edge-textbg').click();
  await viewer.keyboard.press('F2');
  await expect(viewer.getByRole('textbox', { name: 'Label of runs on' })).toHaveCount(0);
  await page.context().close();
  await viewer.context().close();
});

test('3.36: a line\'s label is dragged along it, stays there, and can be put back in the middle', async ({ browser }) => {
  const app = await object(s.types.application, 'Label app');
  const tech = await object(s.types.technology, 'Label tech');
  const rel = (await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.runsOn, sourceId: app, targetId: tech })).id as string;
  const d = await newDiagram('Line labels');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }, { op: 'place_object', objectId: tech, x: 600, y: 0 }] });
  const position = async () => (await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings.lineLabels[rel];
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  const line = page.locator('.react-flow__edge');
  const text = line.locator('.react-flow__edge-textbg');
  const label = page.getByRole('button', { name: 'Move the label of runs on along it' });
  await expect(line).toHaveCount(1);
  await expect(label).toHaveCount(0);
  const middle = (await text.boundingBox())!;

  // Selecting the line lets its label be dragged towards one end, along the line however far off it the pointer goes.
  await text.click();
  await expect(label).toBeVisible();
  const from = (await label.boundingBox())!;
  const source = (await card(page, 'Label app').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width + 60, from.y + 80, { steps: 8 });
  await page.mouse.up();
  await saved(page);
  const moved = (await position()) as number;
  expect(moved).toBeGreaterThan(0.05);
  expect(moved).toBeLessThan(0.3);
  const after = (await text.boundingBox())!;
  expect(after.x).toBeLessThan(middle.x - 100);
  expect(Math.abs(after.y - middle.y)).toBeLessThan(4);

  // It stays there after a reload, and when a card moves it keeps its share of the way along.
  await page.reload();
  await expect.poll(async () => (await text.boundingBox())!.x).toBeLessThan(middle.x - 100);
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'move_elements', moves: [{ objectId: tech, x: 900, y: 0 }] }] });
  expect(await position()).toBe(moved);

  // The keyboard moves it too, Delete puts it back in the middle, and undo reverses that.
  await page.reload();
  await text.click();
  await label.focus();
  await page.keyboard.press('ArrowRight');
  await saved(page);
  expect(await position()).toBeCloseTo(moved + 0.05);
  await label.press('Delete');
  await saved(page);
  expect(await position()).toBeUndefined();
  await expect(label).not.toHaveClass(/is-moved/);
  await page.keyboard.press('Control+z');
  await saved(page);
  expect(await position()).toBeCloseTo(moved + 0.05);
  await expect(label).toHaveClass(/is-moved/);

  // Taking the line off puts its label back in the middle.
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
  await text.click();
  await page.keyboard.press('Delete');
  await expect(line).toHaveCount(0);
  await saved(page);
  expect(await position()).toBeUndefined();

  // A viewer cannot move it.
  const viewer = await signIn(browser, 'viewer', s);
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_edge', relationshipId: rel }] });
  await viewer.goto(`${WEB}/diagrams/${d}`);
  await viewer.locator('.react-flow__edge-textbg').click();
  await expect(viewer.getByRole('button', { name: 'Move the label of runs on along it' })).toHaveCount(0);
  await page.context().close();
  await viewer.context().close();
});

test('3.39: a boundary drawn by hand is named, recoloured, holds its cards as it moves, and is never in the model', async ({ browser }) => {
  const inside = await object(s.types.application, 'Drawn inside');
  const outside = await object(s.types.application, 'Drawn outside');
  const d = await newDiagram('Drawn boundary');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: inside, x: 0, y: 0 }, { op: 'place_object', objectId: outside, x: 900, y: 0 }] });
  const settings = async () => (await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Drawn inside')).toBeVisible();

  // Draw → Boundary, then drag out a rectangle round one card.
  await page.getByRole('button', { name: 'Boundary', exact: true }).click();
  await expect(page.getByTestId('draw-overlay')).toBeVisible();
  const a = (await card(page, 'Drawn inside').boundingBox())!;
  // Starts just left of the card, clear of the palette beside it.
  await page.mouse.move(a.x - 12, a.y - 40);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width + 60, a.y + a.height + 100, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('draw-overlay')).toHaveCount(0);
  await saved(page);
  const drawn = page.getByTestId('drawn-boundary');
  await expect(drawn).toBeVisible();
  expect((await settings()).boundaries).toEqual([expect.objectContaining({ kind: 'boundary', label: 'Boundary', rule: null, members: [inside] })]);

  // Its label starts in the bottom left corner.
  const label = drawn.locator('.drawn-boundary-label');
  const outline = (await drawn.boundingBox())!;
  let at = (await label.boundingBox())!;
  expect(at.x - outline.x).toBeLessThan(4);
  expect(outline.y + outline.height - (at.y + at.height)).toBeLessThan(4);

  // Double-clicking the label renames it.
  await label.dblclick();
  await drawn.getByLabel('Boundary name').fill('Team');
  await page.keyboard.press('Enter');
  await saved(page);
  await expect(label).toHaveText('Team');

  // Its hover menu moves the label to another corner and changes the colour.
  await label.hover();
  await expect(page.locator('.boundary-menu')).toBeVisible();
  await page.getByRole('button', { name: 'Label top right' }).click();
  await saved(page);
  at = (await label.boundingBox())!;
  expect(outline.x + outline.width - (at.x + at.width)).toBeLessThan(4);
  expect(at.y - outline.y).toBeLessThan(4);
  await page.getByLabel('Colour of boundary Team').fill('#aa3300');
  await saved(page);
  expect(await settings()).toMatchObject({ boundaries: [{ label: 'Team', labelAt: 'top-right', colour: '#aa3300' }] });

  // Dragging the boundary takes its card with it, and leaves the other where it was.
  const before = await positions(d);
  const outline0 = (await settings()).boundaries[0];
  at = (await label.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 2, at.y + at.height / 2);
  await page.mouse.move(at.x + at.width / 2 + 200, at.y + at.height / 2 + 100, { steps: 6 });
  await page.mouse.up();
  // The move is saved once the drag has settled.
  await expect.poll(async () => (await positions(d))['Drawn inside'].x).toBeGreaterThan(before['Drawn inside'].x + 100);
  await saved(page);
  const after = await positions(d);
  const shifted = (await settings()).boundaries[0];
  expect(after['Drawn inside'].x - before['Drawn inside'].x).toBe(shifted.x - outline0.x);
  expect(after['Drawn outside']).toMatchObject({ x: before['Drawn outside'].x, y: before['Drawn outside'].y });

  // A card dragged in joins it, and one dragged out leaves it.
  const box = (await drawn.boundingBox())!;
  const o = (await card(page, 'Drawn outside').boundingBox())!;
  await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2);
  await page.mouse.down();
  await page.mouse.move(o.x + o.width / 2 + 2, o.y + o.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height - 30, { steps: 8 });
  await page.mouse.up();
  await saved(page);
  await expect.poll(async () => (await settings()).boundaries[0].members.sort()).toEqual([inside, outside].sort());
  await dragBy(page, 'Drawn inside', 0, 500);
  await saved(page);
  await expect.poll(async () => (await settings()).boundaries[0].members).toEqual([outside]);

  // Nothing of it is in the model, and removing it leaves its cards.
  expect((await s.viewer.get(`${s.W}/objects/${outside}`)).parentId).toBeNull();
  await label.hover();
  await page.locator('.boundary-menu').getByRole('button', { name: 'Remove' }).click();
  await saved(page);
  await expect(drawn).toHaveCount(0);
  expect((await settings()).boundaries).toEqual([]);
  await expect(card(page, 'Drawn outside')).toBeVisible();
  await page.context().close();
});

test('3.39: drawn boundaries nest, move with the one they are in, and have a description', async ({ browser }) => {
  const held = await object(s.types.application, 'Nested card');
  const d = await newDiagram('Nested boundaries');
  const outer = { id: 'outer', kind: 'boundary', label: 'Outer', x: 0, y: 0, width: 1400, height: 900, rule: null, labelAt: 'top-left', members: [] };
  const inner = { id: 'inner', kind: 'boundary', label: 'Inner', x: 100, y: 100, width: 600, height: 400, rule: null, labelAt: 'top-left', members: [held], parentId: 'outer' };
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: held, x: 200, y: 220 }, { op: 'update_settings', settings: { boundaries: [outer, inner] } }] });
  const settings = async () => (await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings;
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Nested card')).toBeVisible();
  const labelOf = (name: string) => page.getByTestId('drawn-boundary').locator('.drawn-boundary-label', { hasText: name });

  // Dragging the outer boundary takes the inner one and its card with it.
  const before = await positions(d);
  let at = (await labelOf('Outer').boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 2, at.y + at.height / 2);
  await page.mouse.move(at.x + at.width / 2 + 200, at.y + at.height / 2 + 100, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await positions(d))['Nested card'].x).toBeGreaterThan(before['Nested card'].x + 100);
  await saved(page);
  const moved = (await settings()).boundaries;
  const dx = moved[0].x - outer.x;
  expect(dx).toBeGreaterThan(100);
  expect(moved[1]).toMatchObject({ x: inner.x + dx, y: inner.y + (moved[0].y - outer.y), parentId: 'outer', members: [held] });
  expect((await positions(d))['Nested card'].x - before['Nested card'].x).toBe(dx);

  // The inner one can still be picked out of the outer, and its description edited in the details panel.
  await labelOf('Inner').click();
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details.getByText('Inside Outer')).toBeVisible();
  await details.getByLabel('Description').fill('Runs in the EU');
  await details.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect.poll(async () => (await settings()).boundaries[1].description).toBe('Runs in the EU');
  // It shows beside the name, in ordinary weight.
  const description = labelOf('Inner').locator('.drawn-boundary-description');
  await expect(description).toHaveText('Runs in the EU');
  expect(await description.evaluate((e) => getComputedStyle(e).fontWeight)).toBe('400');
  expect(await details.getByLabel('Description').getAttribute('maxlength')).toBe('255');

  // Dragged out of the outer one, it is nested no more.
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.waitForTimeout(300);
  const outerBox = (await page.getByTestId('drawn-boundary').first().boundingBox())!;
  const innerBox = (await page.getByTestId('drawn-boundary').nth(1).boundingBox())!;
  at = (await labelOf('Inner').boundingBox())!;
  const shift = outerBox.x + outerBox.width + 40 - innerBox.x;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 2, at.y + at.height / 2);
  await page.mouse.move(at.x + at.width / 2 + shift, at.y + at.height / 2, { steps: 8 });
  await page.mouse.up();
  await saved(page);
  await expect.poll(async () => (await settings()).boundaries[1].parentId ?? null).toBeNull();
  await page.context().close();
});

test('3.40: connection points draw a relationship between cards, and a line on this diagram only to or from a boundary', async ({ browser }) => {
  const type = async (name: string) => (await s.admin.post(`${s.M}/object-types`, { name, pluralName: `${name}s` })).id as string;
  const [hub, spoke, single, lonely] = [await type('Lhub'), await type('Lspoke'), await type('Lsingle'), await type('Llonely')];
  const rel = async (name: string, a: string, b: string) => (await s.admin.post(`${s.M}/relationship-types`, { name, inverseName: `${name} by`, sourceTypeId: a, targetTypeId: b })).id as string;
  await rel('lfeeds', hub, spoke);
  await rel('ldrains', hub, spoke);
  await rel('llinks', hub, single);
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: 'Lines', objectTypeIds: [hub, spoke, single, lonely] })).id as string;
  const [h, sp, si, lo] = await Promise.all([[hub, 'Line hub'], [spoke, 'Line spoke'], [single, 'Line single'], [lonely, 'Line lonely']].map(([t, n]) => object(t!, n!)));
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: 'Lines', diagramTypeId: dt })).id as string;
  const area = { id: 'area', kind: 'boundary', label: 'Area', x: 900, y: 0, width: 400, height: 260, rule: null };
  const zone = { id: 'zone', kind: 'boundary', label: 'Zone', x: 900, y: 500, width: 400, height: 260, rule: null };
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [
    { op: 'place_object', objectId: h, x: 0, y: 300 }, { op: 'place_object', objectId: sp, x: 450, y: 0 },
    { op: 'place_object', objectId: si, x: 450, y: 300 }, { op: 'place_object', objectId: lo, x: 450, y: 600 },
    { op: 'update_settings', settings: { boundaries: [area, zone] } },
  ] });
  const settings = async () => (await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings;
  const related = async (id: string) => s.viewer.get(`${s.W}/relationships?objectId=${id}`);
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await page.waitForTimeout(350);
  const boundary = (name: string) => page.locator('.react-flow__node-boundary').filter({ hasText: name });
  const centre = async (l: ReturnType<typeof card>) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  // From the connection point on the right of one to another: a card anywhere, a boundary at its point on the left.
  const connect = async (from: ReturnType<typeof card>, to: ReturnType<typeof card>) => {
    await from.hover();
    const a = await centre(from.locator('.react-flow__handle-right'));
    await to.hover();
    const b = await centre((await to.evaluate((n) => n.classList.contains('react-flow__node-boundary'))) ? to.locator('.react-flow__handle-left') : to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 10 });
    await page.mouse.up();
  };
  const dialog = page.getByRole('dialog');

  // Between two cards with one relationship type, it is made without asking, in the model.
  await connect(card(page, 'Line hub'), card(page, 'Line single'));
  await expect(page.locator('.react-flow__edge').filter({ hasText: 'llinks' })).toHaveCount(1);
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await related(si)).length).toBe(1);

  // With several, I choose.
  await connect(card(page, 'Line hub'), card(page, 'Line spoke'));
  await dialog.getByRole('button', { name: /lfeeds/ }).click();
  await expect(page.locator('.react-flow__edge').filter({ hasText: 'lfeeds' })).toHaveCount(1);
  await expect.poll(async () => (await related(sp)).length).toBe(1);

  // With none, it is refused.
  await connect(card(page, 'Line hub'), card(page, 'Line lonely'));
  await expect(dialog).toContainText('This diagram allows no new relationship');
  await page.keyboard.press('Escape');
  expect(await related(lo)).toHaveLength(0);

  // To a boundary, and between boundaries, it is a line on this diagram only.
  await connect(card(page, 'Line hub'), boundary('Area'));
  await saved(page);
  await connect(boundary('Area'), boundary('Zone'));
  await saved(page);
  await expect.poll(async () => (await settings()).drawnLines.map((l: { source: string; target: string }) => [l.source, l.target])).toEqual([[h, 'area'], ['area', 'zone']]);
  expect(await related(h)).toHaveLength(2);
  const drawnEdges = page.locator('.react-flow__edge[aria-label="Line drawn on this diagram"]');
  await expect(drawnEdges).toHaveCount(2);

  // Selected, it can only be removed from the diagram.
  await drawnEdges.first().focus();
  await page.keyboard.press('Enter');
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details).toContainText('Drawn on this diagram only');
  await expect(details.getByRole('button', { name: 'Delete from model' })).toHaveCount(0);
  await details.getByLabel('Label').fill('hosted in');
  await details.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.locator('.react-flow__edge').filter({ hasText: 'hosted in' })).toHaveCount(1);
  await details.getByRole('button', { name: 'Remove from diagram' }).click();
  await saved(page);
  await expect.poll(async () => (await settings()).drawnLines.map((l: { id: string; source: string }) => l.source)).toEqual(['area']);

  // A boundary has connection points like a card's: dragged from one onto a card, or from a card's onto one, it draws a line here only.
  const pointDrag = async (from: ReturnType<typeof card>, fromSide: string, to: { x: number; y: number }) => {
    await from.hover();
    const p = (await from.locator(`.react-flow__handle-${fromSide}`).first().boundingBox())!;
    await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  };
  const zoneNode = page.locator('.react-flow__node-boundary').filter({ hasText: 'Zone' });
  const areaNode = page.locator('.react-flow__node-boundary').filter({ hasText: 'Area' });
  await pointDrag(zoneNode, 'left', await centre(card(page, 'Line lonely')));
  await saved(page);
  await expect.poll(async () => (await settings()).drawnLines.map((l: { source: string; target: string }) => [l.source, l.target])).toEqual([['area', 'zone'], ['zone', lo]]);
  await zoneNode.hover();
  const bottom = (await areaNode.locator('.react-flow__handle-bottom').boundingBox())!;
  await pointDrag(card(page, 'Line spoke'), 'right', { x: bottom.x + bottom.width / 2, y: bottom.y + bottom.height / 2 });
  await saved(page);
  await expect.poll(async () => (await settings()).drawnLines.length).toBe(3);
  expect((await settings()).drawnLines[2]).toMatchObject({ source: sp, target: 'area' });
  await expect(dialog).toHaveCount(0);
  expect(await related(lo)).toHaveLength(0);

  // Removing a boundary takes the lines drawn to it.
  await boundary('Zone').locator('.drawn-boundary-label').hover();
  await page.getByLabel('Actions for boundary Zone').getByRole('button', { name: 'Remove' }).click();
  await saved(page);
  await expect.poll(async () => (await settings()).drawnLines.map((l: { source: string; target: string }) => [l.source, l.target])).toEqual([[sp, 'area']]);
  await page.context().close();
});

test('3.4: Add existing shows a type that holds its own kind as a tree, as the catalogue does, and opens below what is already placed', async ({ browser }) => {
  const area = (await s.admin.post(`${s.M}/object-types`, { name: 'Tarea', pluralName: 'Tareas' })).id as string;
  await s.admin.post(`${s.M}/relationship-types`, { name: 'tholds', inverseName: 'is held by', sourceTypeId: area, targetTypeId: area, containment: true });
  const dt = (await s.admin.post(`${s.M}/diagram-types`, { name: 'Tree', objectTypeIds: [area] })).id as string;
  const placed = await object(area, 'Tree placed root');
  const child = await object(area, 'Tree child');
  await s.architect.patch(`${s.W}/objects/${child}`, { version: (await s.viewer.get(`${s.W}/objects/${child}`)).version, parentId: placed });
  await object(area, 'Tree other root');
  const d = (await s.architect.post(`${s.W}/diagrams`, { name: 'Tree', diagramTypeId: dt })).id as string;
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: placed, x: 0, y: 0 }] });
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  await expect(card(page, 'Tree placed root')).toBeVisible();
  await page.getByRole('complementary', { name: 'Palette' }).getByRole('button', { name: 'Add existing…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add existing objects' });
  await dialog.getByLabel('Filter by type').selectOption(area);

  // As a tree, the placed root is listed but cannot be ticked, and opens to its child.
  const asTree = dialog.getByLabel('Show as tree');
  await expect(asTree).toBeChecked();
  await expect(dialog.getByRole('status')).toContainText('at the top level');
  await expect(dialog.getByLabel('Select Tree placed root')).toBeDisabled();
  await expect(dialog.getByRole('row', { name: /Tree placed root/ })).toContainText('Already on this diagram');
  await expect(dialog.getByRole('row', { name: /Tree child/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Expand Tree placed root' }).click();
  await dialog.getByLabel('Select Tree child').check();

  // Flat, it lists only what can be added, wherever it sits.
  await asTree.uncheck();
  await expect(dialog.getByRole('row', { name: /Tree placed root/ })).toHaveCount(0);
  await expect(dialog.getByLabel('Select Tree child')).toBeChecked();
  await expect(dialog.getByLabel('Select Tree other root')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add 1 to diagram' }).click();
  await expect(card(page, 'Tree child')).toBeVisible();
  await page.context().close();
});

test('3.43: callouts are added from a card\'s toolbar, shown and hidden by its count, moved with it, changed, deleted and never shared', async ({ browser }) => {
  const app = await object(s.types.application, 'Callout CRM');
  const d = await newDiagram('Callouts');
  await s.architect.post(`${s.W}/diagrams/${d}/ops`, { ops: [{ op: 'place_object', objectId: app, x: 0, y: 0 }] });
  const callouts = async () => Object.values((await s.viewer.get(`${s.W}/diagrams/${d}`)).diagram.settings.callouts) as any[];
  const page = await signIn(browser, 'architect', s);
  await page.goto(`${WEB}/diagrams/${d}`);
  const crm = card(page, 'Callout CRM');
  await expect(crm).toBeVisible();
  const shown = page.locator('.react-flow__node-callout');

  // An attribute, from Callout in the card's toolbar.
  await crm.click();
  await page.getByRole('button', { name: 'Callout', exact: true }).click();
  let form = page.getByRole('form', { name: 'Add a callout to Callout CRM' });
  await form.getByLabel('Criticality').check();
  await form.getByRole('button', { name: 'Add callout' }).click();
  await saved(page);
  await expect(shown).toHaveCount(1);
  await expect(shown.first()).toContainText('Criticality');

  // A note, kept on the diagram and not in the object.
  await crm.click();
  await page.getByRole('button', { name: 'Callout', exact: true }).click();
  form = page.getByRole('form', { name: 'Add a callout to Callout CRM' });
  await form.getByRole('button', { name: 'Note' }).click();
  await form.getByLabel('Note').fill('Retire in Q3');
  await form.getByRole('button', { name: 'Add callout' }).click();
  await saved(page);
  await expect(shown).toHaveCount(2);
  expect(await callouts()).toEqual(expect.arrayContaining([expect.objectContaining({ objectId: app, text: 'Retire in Q3' })]));
  expect(JSON.stringify(await s.viewer.get(`${s.W}/objects/${app}`))).not.toContain('Retire');

  // The count shows and hides them, and is the only other control: it adds nothing.
  const count = page.getByRole('button', { name: '2 callouts on Callout CRM' });
  await expect(count).toHaveAttribute('aria-pressed', 'true');
  await count.click();
  await expect(shown).toHaveCount(0);
  await expect(count).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Add callout' })).toHaveCount(0);
  await count.click();
  await expect(shown).toHaveCount(2);

  // Dragged, it keeps its place from the card, so it moves with the card.
  const note = shown.filter({ hasText: 'Retire in Q3' });
  const n = (await note.boundingBox())!;
  const dx0 = (await callouts()).find((c) => c.text)!.dx;
  await page.mouse.move(n.x + n.width / 2, n.y + n.height / 2);
  await page.mouse.down();
  await page.mouse.move(n.x + n.width / 2 + 2, n.y + n.height / 2);
  await page.mouse.move(n.x + n.width / 2 + 120, n.y + n.height / 2 + 80, { steps: 6 });
  await page.mouse.up();
  await saved(page);
  await expect.poll(async () => (await callouts()).find((c) => c.text)!.dx).toBeGreaterThan(dx0 + 60);
  const before = (await note.boundingBox())!;
  await dragBy(page, 'Callout CRM', 0, 200);
  await saved(page);
  await expect.poll(async () => (await note.boundingBox())!.y).toBeGreaterThan(before.y + 100);

  // Changed and deleted from its own toolbar and the Delete key, and Undo brings it back.
  await note.click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const change = page.getByRole('form', { name: 'Change a callout on Callout CRM' });
  await change.getByLabel('Note').fill('Keep for now');
  await change.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  const kept = shown.filter({ hasText: 'Keep for now' });
  await expect(kept).toHaveCount(1);
  await kept.click();
  await page.keyboard.press('Delete');
  await saved(page);
  await expect(shown).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await saved(page);
  await expect(shown).toHaveCount(2);
  expect(await callouts()).toHaveLength(2);

  // A Viewer shows and hides them, and cannot add or change any.
  const viewer = await signIn(browser, 'viewer', s);
  await viewer.goto(`${WEB}/diagrams/${d}`);
  await expect(card(viewer, 'Callout CRM')).toBeVisible();
  await expect(viewer.locator('.react-flow__node-callout')).toHaveCount(0);
  await viewer.getByRole('button', { name: '2 callouts on Callout CRM' }).click();
  await expect(viewer.locator('.react-flow__node-callout')).toHaveCount(2);
  await card(viewer, 'Callout CRM').click();
  await expect(viewer.getByRole('button', { name: 'Callout', exact: true })).toHaveCount(0);
  await viewer.locator('.react-flow__node-callout').first().click();
  await expect(viewer.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await viewer.context().close();

  // A share link shows neither callouts nor their count.
  const { token } = await s.architect.post(`${s.W}/diagrams/${d}/share-links`, { limitToDiagram: true });
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${WEB}/s/${token}`);
  await expect(card(visitor, 'Callout CRM')).toBeVisible();
  await expect(visitor.getByRole('button', { name: /callouts on/ })).toHaveCount(0);
  await expect(visitor.locator('.react-flow__node-callout')).toHaveCount(0);
  await visitor.context().close();
  await page.context().close();
});
