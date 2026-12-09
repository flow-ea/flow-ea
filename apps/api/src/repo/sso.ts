import { emailDomain, PERSONAL_EMAIL_DOMAINS, type Role, type SsoSettingsInput } from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import type { Tx } from '../db.js';

/** Who joins through the company's provider, and which email domains must use it (15.15, 15.16). */
export async function ssoSettings(tx: Tx, orgId: string) {
  const { rows: [o] } = await tx.query('SELECT sso_join_role AS "joinRole", sso_domains AS domains FROM app.organisations WHERE id = $1', [orgId]);
  // The domains of members who have signed in through the company, offered so that nobody has to type them.
  const { rows } = await tx.query(
    `SELECT DISTINCT lower(split_part(u.email, '@', 2)) AS domain FROM app.org_members m JOIN app.users u ON u.id = m.user_id
     WHERE m.org_id = $1 AND u.last_sign_in = 'sso' AND u.email LIKE '%@%' ORDER BY 1`,
    [orgId],
  );
  const suggestions = rows.map((r) => r.domain as string)
    .filter((d) => d && !(o.domains as string[]).includes(d) && !(PERSONAL_EMAIL_DOMAINS as readonly string[]).includes(d));
  return { joinRole: o.joinRole as Role | null, domains: o.domains as string[], suggestions };
}

/**
 * The members these domains would make sign in through the company who did not last sign in that way,
 * shown before saving (15.16). Administrators are listed too, but may still use a password.
 */
export async function ssoImpact(tx: Tx, orgId: string, domains: string[]) {
  const { rows } = await tx.query(
    `SELECT u.id, u.email, u.display_name AS name, m.roles, u.last_sign_in AS "lastSignIn" FROM app.org_members m JOIN app.users u ON u.id = m.user_id
     WHERE m.org_id = $1 AND u.last_sign_in IS DISTINCT FROM 'sso' ORDER BY lower(u.display_name)`,
    [orgId],
  );
  return rows.filter((r) => domains.includes(emailDomain(r.email)));
}

export async function saveSsoSettings(tx: Tx, ctx: Ctx, input: SsoSettingsInput) {
  const before = await ssoSettings(tx, ctx.orgId);
  await tx.query('UPDATE app.organisations SET sso_join_role = $2, sso_domains = $3 WHERE id = $1', [ctx.orgId, input.joinRole, input.domains]);
  await recordChange(tx, ctx, {
    kind: 'organisation', id: ctx.orgId, action: 'updated',
    before: { sso: { joinRole: before.joinRole, domains: before.domains } }, after: { sso: input },
  });
  return ssoSettings(tx, ctx.orgId);
}
