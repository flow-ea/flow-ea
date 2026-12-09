import { expect, test } from '@playwright/test';
import { WEB } from './helpers';

for (const [colorScheme, button, buttonText] of [
  ['light', 'rgb(36, 86, 201)', 'rgb(255, 255, 255)'],
  ['dark', 'rgb(126, 166, 255)', 'rgb(14, 20, 32)'],
] as const) {
  test(`15.7 the sign-in page is Flow's in ${colorScheme}`, async ({ browser }) => {
    const context = await browser.newContext({ colorScheme });
    const page = await context.newPage();
    await page.goto(`${WEB}/diagrams`);
    const wordmark = page.locator('.kc-logo-text span');
    await expect(wordmark).toHaveText('Flow');
    await expect(wordmark).toBeVisible();
    await expect(wordmark).toHaveCSS('text-transform', 'none');
    await expect(page).toHaveTitle('Sign in to Flow');
    await expect(page.locator('[type="submit"]')).toHaveCSS('background-color', button);
    await expect(page.locator('[type="submit"]')).toHaveCSS('color', buttonText);
    await page.locator('[type="submit"]').hover();
    await expect(page.locator('[type="submit"]')).toHaveCSS('color', buttonText);

    const mark = await wordmark.evaluate((e) => getComputedStyle(e.parentElement!, '::before').backgroundImage);
    expect(mark).toContain('/login/flow-ea/img/logo.svg');
    for (const url of [mark.match(/url\("(.+)"\)/)![1], await page.locator('link[rel="icon"]').evaluate((e) => (e as HTMLLinkElement).href)]) {
      expect(url).toContain('/login/flow-ea/');
      expect((await context.request.get(url)).ok(), url).toBe(true);
    }
    await context.close();
  });
}
