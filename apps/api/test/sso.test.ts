import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/db.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

const orgsOf = async (token: string) => (ok(await t.as(token).get('/api/me')).organisations as { id: string; roles: string[]; companySignInRequired: boolean }[]);

describe('joining through the company (15.15)', () => {
  it('joins a company sign-in by a non-member to each organisation with a join role, recorded, and a password one never', async () => {
    const s = await seedOrg(t, 'ssoj-');
    const off = await seedOrg(t, 'ssoj-off-');
    const O = `/api/orgs/${s.org}`;
    ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: 'viewer', domains: [] }));

    const orgs = await orgsOf('ssoj-new|sso');
    expect(orgs).toContainEqual(expect.objectContaining({ id: s.org, roles: ['viewer'], companySignInRequired: false }));
    expect(orgs.some((o) => o.id === off.org)).toBe(false);
    const member = (ok(await s.admin.get(`${O}/members`)) as any[]).find((m) => m.email === 'ssoj-new@example.com');
    expect(member).toMatchObject({ roles: ['viewer'], signedIn: true, lastSignIn: 'sso' });

    const adminId = ok(await s.admin.get('/api/me')).user.id;
    const { rows } = await withTx(t.pool, { orgId: s.org, userId: adminId }, (tx) =>
      tx.query(`SELECT after_state FROM app.change_log WHERE entity_kind = 'member' AND entity_id = $1`, [member.id]));
    expect(rows).toEqual([{ after_state: { email: 'ssoj-new@example.com', roles: ['viewer'], through: 'sso' } }]);

    // Signing in again changes nothing: they are a member already.
    await orgsOf('ssoj-new|sso');
    expect((ok(await s.admin.get(`${O}/members`)) as any[]).filter((m) => m.email === 'ssoj-new@example.com')).toHaveLength(1);

    // A sign-in with a password joins nothing.
    expect((await orgsOf('ssoj-password')).some((o) => o.id === s.org)).toBe(false);
  });

  it('joins someone who signed in through the company before joining was turned on, once it is', async () => {
    const s = await seedOrg(t, 'ssolate-');
    const O = `/api/orgs/${s.org}`;
    expect((await orgsOf('ssolate-early|sso')).some((o) => o.id === s.org)).toBe(false);
    ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: 'architect', domains: [] }));
    expect((await orgsOf('ssolate-early|sso')).find((o) => o.id === s.org)).toMatchObject({ roles: ['architect'] });
  });

  it('keeps the membership and role of someone added before who then signs in through the company', async () => {
    const s = await seedOrg(t, 'ssol-');
    const O = `/api/orgs/${s.org}`;
    ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: 'viewer', domains: [] }));
    const added = ok(await s.admin.post(`${O}/members`, { email: 'ssol-pat@example.com', firstName: 'Pat', lastName: 'Lee', roles: ['architect'] }), 201);
    expect((await orgsOf('ssol-pat|sso')).find((o) => o.id === s.org)).toMatchObject({ roles: ['architect'] });
    const list = ok(await s.admin.get(`${O}/members`)) as any[];
    expect(list.filter((m) => m.email === 'ssol-pat@example.com')).toEqual([expect.objectContaining({ id: added.id, roles: ['architect'], lastSignIn: 'sso' })]);
  });
});

describe('removing someone who joined through the company', () => {
  // An instance of its own, so that signing in joins no other test's organisation.
  let w: TestApp;
  beforeAll(async () => { w = await startTestApp(); });
  afterAll(async () => { await w.stop(); });
  const joined = async (token: string) => (ok(await w.as(token).get('/api/me')).organisations as { id: string; roles: string[] }[]);

  it('15.17: removing someone who joined through the company disables their account, which keeps them out until added again', async () => {
    const s = await seedOrg(w, 'ssorm-');
    const O = `/api/orgs/${s.org}`;
    ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: 'viewer', domains: ['staff.test'] }));
    const added = ok(await s.admin.post(`${O}/members`, { email: 'ssorm-ash@staff.test', firstName: 'Ash', lastName: 'Staff', roles: ['architect'] }), 201);
    await joined('ssorm-ash@staff.test|sso');
    expect(ok(await s.admin.del(`${O}/members/${added.id}`))).toEqual({ accountDisabled: true });
    // Keycloak refuses a disabled account however it signs in, the company's way included.
    expect(w.accounts.get('ssorm-ash@staff.test')).toMatchObject({ enabled: false, loggedOut: 1 });
    // Were the account enabled again, as without the admin client, the provider alone would decide.
    expect((await joined('ssorm-ash@staff.test|sso')).find((o) => o.id === s.org)).toMatchObject({ roles: ['viewer'] });
  });
});

describe('requiring the company sign-in for company domains (15.16)', () => {
  it('refuses a password sign-in from a company domain except an Administrator\'s, on every route', async () => {
    const s = await seedOrg(t, 'ssod-');
    const O = `/api/orgs/${s.org}`;
    const impact = ok(await s.admin.post(`${O}/sso/impact`, { domains: ['Example.com'] })) as any[];
    expect(impact.map((m) => m.email).sort()).toEqual(['ssod-admin@example.com', 'ssod-architect@example.com', 'ssod-billing@example.com', 'ssod-viewer@example.com']);
    ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: null, domains: ['Example.com'] }));

    const refused = await s.architect.get(`${O}/workspaces`);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ error: 'sso_required', message: expect.stringContaining('Sign in with Company') });
    expect((await orgsOf('ssod-architect')).find((o) => o.id === s.org)!.companySignInRequired).toBe(true);
    ok(await t.as('ssod-architect|sso').get(`${O}/workspaces`));
    expect((await orgsOf('ssod-architect|sso')).find((o) => o.id === s.org)!.companySignInRequired).toBe(false);
    // An Administrator keeps a way in when the provider fails.
    ok(await s.admin.get(`${O}/workspaces`));
    expect((await orgsOf('ssod-admin')).find((o) => o.id === s.org)!.companySignInRequired).toBe(false);

    // Someone outside the company's domains still signs in with a password.
    ok(await s.admin.post(`${O}/members`, { email: 'outsider@partner.test', firstName: 'Out', lastName: 'Sider', roles: ['viewer'] }), 201);
    ok(await t.as('outsider@partner.test').get(`${O}/workspaces`));
  });

  it('suggests the domains of company sign-ins, refuses personal and malformed domains, and is for Administrators only', async () => {
    const s = await seedOrg(t, 'ssos-');
    const O = `/api/orgs/${s.org}`;
    ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: 'architect', domains: [] }));
    await t.as('ssos-a@company.test|sso').get('/api/me');
    await t.as('ssos-b@gmail.com|sso').get('/api/me');
    expect(ok(await s.admin.get(`${O}/sso`))).toEqual({ connected: true, name: 'Company', joinRole: 'architect', domains: [], suggestions: ['company.test'] });

    for (const domains of [['gmail.com'], ['@company.test'], ['company']]) {
      expect((await s.admin.send('PUT', `${O}/sso`, { joinRole: null, domains })).status).toBe(400);
    }
    expect((await s.admin.send('PUT', `${O}/sso`, { joinRole: 'admin', domains: [] })).status).toBe(400);
    for (const who of [s.architect, s.viewer, s.billing]) {
      expect((await who.get(`${O}/sso`)).status).toBe(403);
      expect((await who.send('PUT', `${O}/sso`, { joinRole: null, domains: [] })).status).toBe(403);
    }

    const saved = ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: null, domains: ['company.test', 'company.test'] }));
    expect(saved).toMatchObject({ joinRole: null, domains: ['company.test'], suggestions: [] });
    const adminId = ok(await s.admin.get('/api/me')).user.id;
    const { rows } = await withTx(t.pool, { orgId: s.org, userId: adminId }, (tx) =>
      tx.query(`SELECT after_state FROM app.change_log WHERE entity_kind = 'organisation' ORDER BY id DESC LIMIT 1`));
    expect(rows[0].after_state).toEqual({ sso: { joinRole: null, domains: ['company.test'] } });
  });
});

describe('adding someone at a company domain (15.11, 15.16)', () => {
  it('gives them no password, since they sign in through the company, except an Administrator', async () => {
    const s = await seedOrg(t, 'ssoa-');
    const O = `/api/orgs/${s.org}`;
    ok(await s.admin.send('PUT', `${O}/sso`, { joinRole: null, domains: ['staff.test'] }));
    const added = ok(await s.admin.post(`${O}/members`, { email: 'ssoa-kim@staff.test', firstName: 'Kim', lastName: 'Staff', roles: ['architect'] }), 201);
    expect(added).toMatchObject({ name: 'Kim Staff', companyOnly: true });
    expect(added.oneTimePassword).toBeUndefined();
    expect(t.accounts.get('ssoa-kim@staff.test')).toMatchObject({ enabled: true, firstName: 'Kim' });
    expect(t.accounts.get('ssoa-kim@staff.test')!.password).toBeUndefined();
    const refused = await s.admin.post(`${O}/members/${added.id}/password`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('signs in through Company');
    // Their company sign-in reaches the membership they were given.
    expect((await orgsOf('ssoa-kim@staff.test|sso')).find((o) => o.id === s.org)).toMatchObject({ roles: ['architect'] });

    // An Administrator may use a password, so gets one.
    const admin = ok(await s.admin.post(`${O}/members`, { email: 'ssoa-lee@staff.test', firstName: 'Lee', lastName: 'Admin', roles: ['admin'] }), 201);
    expect(admin).toMatchObject({ companyOnly: false, oneTimePassword: expect.any(String) });
  });
});

describe('without a company provider', () => {
  let u: TestApp;
  beforeAll(async () => { u = await startTestApp({ sso: false }); });
  afterAll(async () => { await u.stop(); });

  it('offers no company sign-in, and a token naming a provider is treated as a password sign-in', async () => {
    const s = await seedOrg(u, 'nosso-');
    expect(ok(await s.admin.get('/api/me')).companySignIn).toBeNull();
    expect(ok(await s.admin.get(`/api/orgs/${s.org}/sso`))).toMatchObject({ connected: false, name: null });
    expect((await s.admin.send('PUT', `/api/orgs/${s.org}/sso`, { joinRole: 'viewer', domains: [] })).status).toBe(409);
    expect(ok(await u.as('nosso-x|sso').get('/api/me')).organisations).toEqual([]);
  });
});
