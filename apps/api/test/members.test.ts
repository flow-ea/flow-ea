import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/db.js';
import { ok, seedOrg, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.stop(); });

const ONE_TIME = /^[A-HJ-NP-Za-hj-np-z2-9]{4}(-[A-HJ-NP-Za-hj-np-z2-9]{4}){3}$/;

const history = async (org: string, userId: string) =>
  (await withTx(t.pool, { orgId: org, userId }, (tx) => tx.query(`SELECT action, before_state, after_state FROM app.change_log WHERE entity_kind = 'member' ORDER BY id`))).rows;

describe('adding people (15.11, 15.12)', () => {
  it('15.11: makes an account with a one-time password, shown once and never recorded, and the person can sign in at once', async () => {
    const s = await seedOrg(t, 'add-');
    const O = `/api/orgs/${s.org}`;
    const added = ok(await s.admin.post(`${O}/members`, { email: 'Add-Newbie@Example.com', firstName: 'New', lastName: 'Person', roles: ['architect'] }), 201);
    expect(added).toMatchObject({ id: expect.any(String), email: 'add-newbie@example.com', name: 'New Person', roles: ['architect'], signedIn: false });
    expect(added.oneTimePassword).toMatch(ONE_TIME);

    const account = t.accounts.get('add-newbie')!;
    expect(account).toMatchObject({ email: 'add-newbie@example.com', firstName: 'New', lastName: 'Person', enabled: true, password: added.oneTimePassword, temporary: true });

    const list = ok(await s.admin.get(`${O}/members`)) as any[];
    expect(list.find((m) => m.email === 'add-newbie@example.com')).toMatchObject({ signedIn: false, roles: ['architect'] });
    expect(list.every((m) => !('oneTimePassword' in m))).toBe(true);

    // 15.12: their first sign-in already has the role, and marks them as signed in.
    const me = ok(await t.as('add-newbie').get('/api/me'));
    expect(me.organisations).toEqual([expect.objectContaining({ id: s.org, roles: ['architect'] })]);
    expect((ok(await s.admin.get(`${O}/members`)) as any[]).find((m) => m.email === 'add-newbie@example.com').signedIn).toBe(true);
    expect((await t.as('add-newbie').get(`${O}/workspaces`)).status).toBe(200);

    const adminId = ok(await s.admin.get('/api/me')).user.id;
    const records = await history(s.org, adminId);
    expect(records.at(-1)).toMatchObject({ action: 'created', after_state: { email: 'add-newbie@example.com', roles: ['architect'] } });
    expect(JSON.stringify(records)).not.toContain(added.oneTimePassword);
  });

  it('15.11: adds someone who has signed in before as they are, with no password', async () => {
    const s = await seedOrg(t, 'known-');
    ok(await t.as('known-person').get('/api/me'));
    const added = ok(await s.admin.post(`/api/orgs/${s.org}/members`, { email: 'known-person@example.com', roles: ['viewer'] }), 201);
    expect(added).toMatchObject({ roles: ['viewer'], signedIn: true });
    expect(added.oneTimePassword).toBeUndefined();
    expect(t.accounts.has('known-person')).toBe(false);
  });

  it('15.11: needs names for a new account, refuses someone already a member, and only Administrators add', async () => {
    const s = await seedOrg(t, 'refuse-');
    const O = `/api/orgs/${s.org}`;
    const noNames = await s.admin.post(`${O}/members`, { email: 'refuse-nameless@example.com', roles: ['viewer'] });
    expect(noNames.status).toBe(422);
    expect(noNames.body.fields.map((f: { field: string }) => f.field)).toEqual(['firstName', 'lastName']);
    expect(t.accounts.has('refuse-nameless')).toBe(false);

    const again = await s.admin.post(`${O}/members`, { email: 'refuse-architect@example.com', roles: ['viewer'] });
    expect(again.status).toBe(409);
    expect(again.body.message).toContain('already a member');

    for (const who of [s.architect, s.viewer, s.billing]) {
      expect((await who.post(`${O}/members`, { email: 'refuse-x@example.com', firstName: 'X', lastName: 'Y', roles: ['viewer'] })).status).toBe(403);
    }
    expect(t.accounts.has('refuse-x')).toBe(false);
  });

  it('15.11: gives an existing account that has never signed in a new one-time password', async () => {
    const s = await seedOrg(t, 'twice-');
    const O = `/api/orgs/${s.org}`;
    const first = ok(await s.admin.post(`${O}/members`, { email: 'twice-person@example.com', firstName: 'T', lastName: 'P', roles: ['viewer'] }), 201);
    // Added to a second organisation before signing in, they still need a password that works.
    const other = await seedOrg(t, 'twice-other-');
    const second = ok(await other.admin.post(`/api/orgs/${other.org}/members`, { email: 'twice-person@example.com', roles: ['viewer'] }), 201);
    expect(second.oneTimePassword).toMatch(ONE_TIME);
    expect(second.oneTimePassword).not.toBe(first.oneTimePassword);
    expect(second.id).toBe(first.id);
    expect(t.accounts.get('twice-person')!.password).toBe(second.oneTimePassword);
  });

  it('15.11: corrects the names of someone added again before they have signed in', async () => {
    const s = await seedOrg(t, 'rename-');
    const O = `/api/orgs/${s.org}`;
    const wrong = ok(await s.admin.post(`${O}/members`, { email: 'rename-person@example.com', firstName: 'Ada', lastName: 'Demo', roles: ['viewer'] }), 201);
    ok(await s.admin.del(`${O}/members/${wrong.id}`));
    const right = ok(await s.admin.post(`${O}/members`, { email: 'rename-person@example.com', firstName: 'Jo', lastName: 'Bloggs', roles: ['viewer'] }), 201);
    expect(right).toMatchObject({ id: wrong.id, name: 'Jo Bloggs' });
    expect(right.idpSubject).toBeUndefined();
    expect(t.accounts.get('rename-person')).toMatchObject({ firstName: 'Jo', lastName: 'Bloggs', enabled: true });
    expect((ok(await s.admin.get(`${O}/members`)) as any[]).find((m) => m.id === wrong.id).name).toBe('Jo Bloggs');
  });
});

describe('a new one-time password (15.13)', () => {
  it('replaces the old one, is recorded without the password, and only Administrators give one', async () => {
    const s = await seedOrg(t, 'pw-');
    const O = `/api/orgs/${s.org}`;
    const added = ok(await s.admin.post(`${O}/members`, { email: 'pw-person@example.com', firstName: 'P', lastName: 'W', roles: ['viewer'] }), 201);
    for (const who of [s.architect, s.viewer]) expect((await who.post(`${O}/members/${added.id}/password`)).status).toBe(403);
    const { oneTimePassword } = ok(await s.admin.post(`${O}/members/${added.id}/password`));
    expect(oneTimePassword).toMatch(ONE_TIME);
    expect(oneTimePassword).not.toBe(added.oneTimePassword);
    expect(t.accounts.get('pw-person')).toMatchObject({ password: oneTimePassword, temporary: true });

    const adminId = ok(await s.admin.get('/api/me')).user.id;
    const records = await history(s.org, adminId);
    expect(records.at(-1)).toMatchObject({ action: 'updated', after_state: { email: 'pw-person@example.com', oneTimePassword: 'given' } });
    expect(JSON.stringify(records)).not.toContain(oneTimePassword);
    expect((await s.admin.post(`${O}/members/00000000-0000-0000-0000-000000000000/password`)).status).toBe(404);
  });
});

describe('removing a member (15.17)', () => {
  it('ends their access, disables their account and ends its sessions, and adding them again restores it', async () => {
    const s = await seedOrg(t, 'rm-');
    const O = `/api/orgs/${s.org}`;
    const added = ok(await s.admin.post(`${O}/members`, { email: 'rm-person@example.com', firstName: 'R', lastName: 'M', roles: ['architect'] }), 201);
    ok(await t.as('rm-person').get(`${O}/workspaces`));

    expect((await s.architect.del(`${O}/members/${added.id}`)).status).toBe(403);
    expect(ok(await s.admin.del(`${O}/members/${added.id}`))).toEqual({ accountDisabled: true });
    expect((await t.as('rm-person').get(`${O}/workspaces`)).status).toBe(404);
    expect(t.accounts.get('rm-person')).toMatchObject({ enabled: false, loggedOut: 1 });
    expect((ok(await s.admin.get(`${O}/members`)) as any[]).some((m) => m.id === added.id)).toBe(false);

    const adminId = ok(await s.admin.get('/api/me')).user.id;
    expect((await history(s.org, adminId)).at(-1)).toMatchObject({ action: 'deleted', before_state: { email: 'rm-person@example.com', roles: ['architect'] } });

    // They had signed in, so they keep their own password and only need their account back.
    const back = ok(await s.admin.post(`${O}/members`, { email: 'rm-person@example.com', roles: ['viewer'] }), 201);
    expect(back.oneTimePassword).toBeUndefined();
    expect(t.accounts.get('rm-person')!.enabled).toBe(true);
  });

  it('keeps the account of someone another organisation still has, and refuses removing yourself', async () => {
    const s = await seedOrg(t, 'keep-');
    const other = await seedOrg(t, 'keep-other-');
    const added = ok(await s.admin.post(`/api/orgs/${s.org}/members`, { email: 'keep-person@example.com', firstName: 'K', lastName: 'P', roles: ['viewer'] }), 201);
    ok(await other.admin.post(`/api/orgs/${other.org}/members`, { email: 'keep-person@example.com', roles: ['viewer'] }), 201);
    expect(ok(await s.admin.del(`/api/orgs/${s.org}/members/${added.id}`))).toEqual({ accountDisabled: false });
    expect(t.accounts.get('keep-person')!.enabled).toBe(true);

    const adminId = ok(await s.admin.get('/api/me')).user.id;
    const self = await s.admin.del(`/api/orgs/${s.org}/members/${adminId}`);
    expect(self.status).toBe(409);
  });
});

describe('without accounts, and with one organisation only (15.18)', () => {
  let u: TestApp;
  beforeAll(async () => { u = await startTestApp({ openOrgCreation: false, accounts: false }); });
  afterAll(async () => { await u.stop(); });

  it('lets the first person create the organisation and nobody create another', async () => {
    const first = u.as('setup-admin');
    expect(ok(await first.get('/api/me')).canCreateOrganisation).toBe(true);
    const org = ok(await first.post('/api/orgs', { name: 'Only' }), 201);
    expect(ok(await first.get('/api/me')).canCreateOrganisation).toBe(false);

    const second = u.as('setup-stranger');
    expect(ok(await second.get('/api/me'))).toMatchObject({ organisations: [], canCreateOrganisation: false });
    const refused = await second.post('/api/orgs', { name: 'Mine' });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('organisation_exists');

    // Without a way to make accounts, only people who have signed in can be added (15.11).
    const unknown = await first.post(`/api/orgs/${org.id}/members`, { email: 'setup-nobody@example.com', firstName: 'N', lastName: 'B', roles: ['viewer'] });
    expect(unknown.status).toBe(503);
    expect(unknown.body.error).toBe('accounts_unavailable');
    ok(await first.post(`/api/orgs/${org.id}/members`, { email: 'setup-stranger@example.com', roles: ['viewer'] }), 201);
    expect(ok(await second.get('/api/me')).organisations).toHaveLength(1);
  });
});
