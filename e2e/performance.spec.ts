import { expect, test } from '@playwright/test';
import { seed, signIn, WEB } from './helpers';

/**
 * Measures N1 and N2 on the running stack. Elements count objects and lines together, so "200" is
 * 134 cards and 66 lines. Headless Chromium renders in software, so a real GPU can only do better.
 */
for (const { elements, minFps, label } of [
  { elements: 200, minFps: 30, label: 'N1 target' },
  { elements: 500, minFps: 15, label: 'N1 usable' },
]) {
  test(`${label}: panning and opening a diagram with ${elements} elements`, async ({ browser }) => {
    test.setTimeout(240_000);
    const s = await seed();
    const objects = Math.ceil((elements * 2) / 3);
    const lines = elements - objects;
    const ids: string[] = [];
    for (let i = 0; i < objects; i++) {
      ids.push((await s.architect.post(`${s.W}/objects`, { objectTypeId: s.types.application, name: `App ${i}`, attributes: { criticality: i % 2 ? 'High' : 'Low' } })).id);
    }
    for (let i = 0; i < lines; i++) {
      const [a, b] = [ids[i]!, ids[i + 1]!];
      await s.architect.post(`${s.W}/relationships`, { relationshipTypeId: s.rels.integrates, sourceId: a, targetId: b });
    }
    const d = (await s.architect.post(`${s.W}/diagrams`, { name: 'Big', diagramTypeId: s.landscape })).id;
    const columns = Math.ceil(Math.sqrt(objects));
    await s.architect.post(`${s.W}/diagrams/${d}/ops`, {
      ops: ids.map((objectId, i) => ({ op: 'place_object', objectId, x: (i % columns) * 280, y: Math.floor(i / columns) * 160 })),
    });
    const full = await s.viewer.get(`${s.W}/diagrams/${d}`);
    expect(full.elements).toHaveLength(objects);
    expect(full.relationships).toHaveLength(lines);

    const page = await signIn(browser, 'viewer', s);
    const opens: number[] = [];
    for (let i = 0; i < 5; i++) {
      await page.goto(`${WEB}/diagrams`);
      await page.getByRole('heading', { name: 'Diagrams' }).waitFor();
      const t0 = Date.now();
      await page.locator('tbody a').first().click();
      await expect(page.locator('.react-flow__node')).toHaveCount(objects);
      await expect(page.locator('.react-flow__edge')).toHaveCount(lines);
      opens.push(Date.now() - t0);
    }
    const open = [...opens].sort((a, b) => a - b).at(-1)!;

    await page.evaluate(() => {
      const w = window as unknown as { frames_: number[]; stop_: boolean; moves_: Set<string> };
      w.frames_ = [];
      w.moves_ = new Set();
      w.stop_ = false;
      const viewport = document.querySelector('.react-flow__viewport') as HTMLElement;
      const tick = (t: number) => {
        w.frames_.push(t);
        w.moves_.add(viewport.style.transform);
        if (!w.stop_) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.mouse.move(720, 450);
    await page.mouse.down();
    const started = Date.now();
    let dx = 0;
    while (Date.now() - started < 4000) {
      dx += 12;
      await page.mouse.move(720 + 250 * Math.sin(dx / 150), 450 + 120 * Math.cos(dx / 150));
    }
    await page.mouse.up();
    const { frames, distinctViews } = await page.evaluate(() => {
      const w = window as unknown as { frames_: number[]; stop_: boolean; moves_: Set<string> };
      w.stop_ = true;
      return { frames: w.frames_, distinctViews: w.moves_.size };
    });
    // Frames only count if the canvas was really moving during them.
    expect(distinctViews).toBeGreaterThan(frames.length / 4);
    const seconds = (frames.at(-1)! - frames[0]!) / 1000;
    const fps = (frames.length - 1) / seconds;
    const gaps = frames.slice(1).map((t, i) => t - frames[i]!).sort((a, b) => a - b);
    const p95 = gaps[Math.floor(gaps.length * 0.95)]!;
    console.log(`RESULT ${elements} elements (${objects} cards, ${lines} lines): ${fps.toFixed(1)} fps panning, 95th percentile frame ${p95.toFixed(0)} ms, ${distinctViews} distinct views, opens in ${opens.join('/')} ms`);
    expect(fps).toBeGreaterThanOrEqual(minFps);
    expect(open).toBeLessThan(2000);
    await page.context().close();
  });
}
