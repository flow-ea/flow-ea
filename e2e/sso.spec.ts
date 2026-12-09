import { expect, test, type Browser } from '@playwright/test';
import { seed, signIn, WEB, type Seed } from './helpers';

/**
 * Signing in through a company's identity provider beside invitations (15.15, 15.16). The development
 * realm connects a second realm, company, as the provider named Company. The spec seeds its own organisation.
 */

const KC = process.env.KEYCLOAK_URL ?? 'http://localhost:8180';
let s: Seed;
const run = Date.now();

/** Makes a person in the company realm, as the company's own directory would hold them. */
async function companyPerson(email: string, firstName: string, lastName: string) {
  const master = await (await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: process.env.KEYCLOAK_ADMIN_PASSWORD ?? 'admin-dev' }),
  })).json();
  const res = await fetch(`${KC}/admin/realms/company/users`, {
    method: 'POST',
    headers: { authorization: `Bearer ${master.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ username: email, email, emailVerified: true, enabled: true, firstName, lastName, credentials: [{ type: 'password', value: 'company-pass-1', temporary: false }] }),
  });
  if (res.status !== 201) throw new Error(`Could not make ${email} in the company realm: ${res.status}`);
}

/** Signs in through the Company button on Flow's sign-in page, in a clean browser with this spec's organisation chosen. */
async function signInThroughCompany(browser: Browser, email: string) {
  const context = await browser.newContext();
  await context.addInitScript(([org, ws]) => {
    localStorage.setItem('flow-ea.org', org!);
    localStorage.setItem('flow-ea.workspace', ws!);
  }, [s.org, s.ws]);
  const page = await context.newPage();
  await page.goto(`${WEB}/diagrams`);
  await page.getByRole('link', { name: 'Company' }).click();
  await page.locator('input[name="username"]').fill(email);
  await page.locator('input[name="password"]').fill('company-pass-1');
  await page.locator('[type="submit"]').click();
  return page;
}

test.beforeAll(async () => {
  s = await seed();
  await s.admin.put(`/orgs/${s.org}/sso`, { joinRole: 'viewer', domains: [] });
});

test('15.15: someone the company allows signs in through it for the first time and joins as a Viewer, with nobody adding them', async ({ browser }) => {
  const email = `new-${run}@company.test`;
  await companyPerson(email, 'Nia', 'New');
  const page = await signInThroughCompany(browser, email);
  await expect(page.getByRole('heading', { name: 'Diagrams' })).toBeVisible();
  await expect(page.locator('.who')).toHaveText('Nia New · Viewer');

  const admin = await signIn(browser, 'admin', s);
  await admin.goto(`${WEB}/settings/members`);
  const row = admin.locator('section.panel').filter({ has: admin.getByRole('heading', { name: 'Members' }) }).getByRole('row').filter({ hasText: email });
  await expect(row).toContainText('Nia New');
  await expect(row.getByRole('cell', { name: 'Company', exact: true })).toBeVisible();
});

test('15.15: someone added before keeps their role when they first sign in through the company', async ({ browser }) => {
  // At a company domain they are given no password, so their company sign-in links to the account made for them.
  const email = `pat-${run}@company.test`;
  await s.admin.put(`/orgs/${s.org}/sso`, { joinRole: 'viewer', domains: ['company.test'] });
  const added = await s.admin.post(`/orgs/${s.org}/members`, { email, firstName: 'Pat', lastName: 'Added', roles: ['architect'] });
  expect(added.oneTimePassword).toBeUndefined();
  await companyPerson(email, 'Pat', 'Added');
  const page = await signInThroughCompany(browser, email);
  await expect(page.getByRole('heading', { name: 'Diagrams' })).toBeVisible();
  await expect(page.locator('.who')).toHaveText('Pat Added · Architect');
});

test('15.16: a company domain must sign in through the company, while an Administrator may still use a password', async ({ browser }) => {
  const domain = `domain-${run}.test`;
  const email = `sam@${domain}`;
  const added = await s.admin.post(`/orgs/${s.org}/members`, { email, firstName: 'Sam', lastName: 'Domain', roles: ['viewer'] });
  await companyPerson(email, 'Sam', 'Domain');

  // The Administrator sees whom the domain affects before it applies.
  const admin = await signIn(browser, 'admin', s);
  await admin.goto(`${WEB}/settings/members`);
  const panel = admin.locator('section.panel').filter({ has: admin.getByRole('heading', { name: 'Company sign-in' }) });
  await panel.getByLabel('Company email domains').fill(domain);
  await panel.getByRole('button', { name: 'Save company sign-in' }).click();
  const confirm = admin.getByRole('dialog', { name: 'Require Company for these domains?' });
  await expect(confirm).toContainText(`Sam Domain (${email})`);
  await confirm.getByRole('button', { name: 'Require Company' }).click();
  await expect(panel.getByRole('status')).toHaveText('Saved.');

  // With a password, they are told to use the company's sign-in.
  const context = await browser.newContext();
  await context.addInitScript(([org]) => localStorage.setItem('flow-ea.org', org!), [s.org]);
  const page = await context.newPage();
  await page.goto(`${WEB}/diagrams`);
  await page.locator('input[name="username"]').fill(email);
  await page.locator('input[name="password"]').fill(added.oneTimePassword);
  await page.locator('[type="submit"]').click();
  await page.locator('input[name="password-new"]').fill('Sam-own-password-1');
  await page.locator('input[name="password-confirm"]').fill('Sam-own-password-1');
  await page.locator('[type="submit"]').click();
  await expect(page.getByRole('heading', { name: 'Sign in with Company' })).toBeVisible();
  await context.close();

  // Through the company, the same person gets in.
  const through = await signInThroughCompany(browser, email);
  await expect(through.getByRole('heading', { name: 'Diagrams' })).toBeVisible();
  await expect(through.locator('.who')).toHaveText('Sam Domain · Viewer');

  // The Administrator, whose own password sign-in continues, still works.
  await admin.reload();
  await expect(panel.getByLabel('Company email domains')).toHaveValue(domain);
});
