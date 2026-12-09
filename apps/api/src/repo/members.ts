import { isAdministrator, type Role } from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import type { Tx } from '../db.js';
import { conflict, notFound } from '../errors.js';

export interface Member {
  id: string; email: string; name: string; roles: Role[]; signedIn: boolean; lastSignIn: 'password' | 'sso' | null;
  /** Their address is in one of the organisation's company domains and they are not an Administrator, so they sign in only through the company (15.16). */
  companyOnly: boolean;
}

const MEMBER_COLUMNS = `u.id, u.email, u.display_name AS name, m.roles, u.first_signed_in_at IS NOT NULL AS "signedIn", u.last_sign_in AS "lastSignIn",
  (NOT 'admin' = ANY (m.roles) AND lower(split_part(u.email, '@', 2)) = ANY (COALESCE((SELECT o.sso_domains FROM app.organisations o WHERE o.id = m.org_id), '{}'))) AS "companyOnly"`;

export async function listMembers(tx: Tx, orgId: string): Promise<Member[]> {
  const { rows } = await tx.query(
    `SELECT ${MEMBER_COLUMNS} FROM app.org_members m JOIN app.users u ON u.id = m.user_id
     WHERE m.org_id = $1 ORDER BY lower(u.display_name)`,
    [orgId],
  );
  return rows;
}

/** Someone Flow already knows by their email address, and whether they are a member here. */
export async function personByEmail(tx: Tx, orgId: string, email: string) {
  const { rows: [person] } = await tx.query(
    `SELECT u.id, u.idp_subject AS "idpSubject", u.first_signed_in_at IS NOT NULL AS "signedIn",
            EXISTS (SELECT 1 FROM app.org_members m WHERE m.org_id = $1 AND m.user_id = u.id) AS member
     FROM app.users u WHERE lower(u.email) = lower($2)
     ORDER BY u.first_signed_in_at IS NOT NULL DESC, u.created_at LIMIT 1`,
    [orgId, email],
  );
  return (person ?? null) as { id: string; idpSubject: string; signedIn: boolean; member: boolean } | null;
}

/**
 * Adds someone with the roles chosen for them (15.11). An account made for them just now is recorded here before they
 * sign in, under the identity provider's id for it, so their first sign-in already has access.
 */
export async function addMember(
  tx: Tx, ctx: Ctx,
  who: { userId?: string; idpSubject?: string; email: string; name?: string; roles: Role[] },
): Promise<Member> {
  let userId = who.userId;
  if (!userId) {
    const { rows: [u] } = await tx.query(
      `INSERT INTO app.users (idp_subject, email, display_name) VALUES ($1, $2, $3)
       ON CONFLICT (idp_subject) DO UPDATE SET email = EXCLUDED.email,
         display_name = CASE WHEN $4 THEN EXCLUDED.display_name ELSE app.users.display_name END
       RETURNING id`,
      [who.idpSubject, who.email, who.name || who.email, !!who.name],
    );
    userId = u.id as string;
  }
  const res = await tx.query('INSERT INTO app.org_members (org_id, user_id, roles) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [ctx.orgId, userId, who.roles]);
  if (res.rowCount === 0) throw conflict(`${who.email} is already a member`);
  const member = await memberOf(tx, ctx.orgId, userId);
  await recordChange(tx, ctx, { kind: 'member', id: userId, action: 'created', after: { email: member.email, roles: member.roles } });
  const { idpSubject: _, ...shown } = member;
  return shown;
}

async function memberOf(tx: Tx, orgId: string, userId: string): Promise<Member & { idpSubject: string }> {
  const { rows: [member] } = await tx.query(
    `SELECT ${MEMBER_COLUMNS}, u.idp_subject AS "idpSubject" FROM app.org_members m JOIN app.users u ON u.id = m.user_id
     WHERE m.org_id = $1 AND m.user_id = $2`,
    [orgId, userId],
  );
  if (!member) throw notFound('Member');
  return member;
}

/** Locks the Administrators' rows, so two Administrators cannot each demote or remove the other at once. */
async function refuseLastAdministrator(tx: Tx, orgId: string, member: Member) {
  await tx.query('SELECT user_id FROM app.org_members WHERE org_id = $1 AND $2 = ANY (roles) FOR UPDATE', [orgId, 'admin']);
  if (!isAdministrator(member.roles)) return;
  const { rows: [{ count }] } = await tx.query(`SELECT count(*)::int AS count FROM app.org_members WHERE org_id = $1 AND 'admin' = ANY (roles)`, [orgId]);
  if (count <= 1) throw conflict('An organisation needs at least one Administrator');
}

/** Replaces the roles a member holds (10.8). */
export async function changeRoles(tx: Tx, ctx: Ctx, userId: string, roles: Role[]) {
  const member = await memberOf(tx, ctx.orgId, userId);
  if (!isAdministrator(roles) && isAdministrator(member.roles)) await refuseLastAdministrator(tx, ctx.orgId, member);
  await tx.query('UPDATE app.org_members SET roles = $3 WHERE org_id = $1 AND user_id = $2', [ctx.orgId, userId, roles]);
  if (member.roles.join() !== roles.join()) {
    await recordChange(tx, ctx, { kind: 'member', id: userId, action: 'updated', before: { email: member.email, roles: member.roles }, after: { email: member.email, roles } });
  }
  return { id: userId, roles };
}

/** The member whose password an Administrator is about to replace (15.13), with their account's id. */
export async function memberForPassword(tx: Tx, orgId: string, userId: string) {
  return memberOf(tx, orgId, userId);
}

/** Records that a one-time password was given. The password itself is never recorded. */
export async function recordPasswordGiven(tx: Tx, ctx: Ctx, member: Member) {
  await recordChange(tx, ctx, { kind: 'member', id: member.id, action: 'updated', after: { email: member.email, oneTimePassword: 'given' } });
}

/**
 * Removes a member (15.17). Their source connections go with the membership, by its foreign key.
 * Answers with their account's id, and whether they still belong to another organisation, in which
 * case the account must stay enabled.
 */
export async function removeMember(tx: Tx, ctx: Ctx, userId: string): Promise<{ idpSubject: string; elsewhere: boolean }> {
  const member = await memberOf(tx, ctx.orgId, userId);
  await refuseLastAdministrator(tx, ctx.orgId, member);
  await tx.query('DELETE FROM app.org_members WHERE org_id = $1 AND user_id = $2', [ctx.orgId, userId]);
  await recordChange(tx, ctx, { kind: 'member', id: userId, action: 'deleted', before: { email: member.email, roles: member.roles } });
  const { rows: [{ elsewhere }] } = await tx.query('SELECT app.member_elsewhere($1) AS elsewhere', [userId]);
  return { idpSubject: member.idpSubject, elsewhere };
}
