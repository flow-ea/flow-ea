import { z } from 'zod';
import { isAdministrator, type Role } from './roles.js';

/**
 * Signing in through the company's identity provider (15.15, 15.16). Staff join through it, people
 * outside the company are added and sign in with a password, and the company's own email domains
 * must use it, so that the company's controls, such as multi-factor sign-in and cutting off leavers, apply.
 */

/** The roles someone can join with through the company's provider. Paid seats beyond Architect need an Administrator's choice (10.8). */
export const SSO_JOIN_ROLES = ['viewer', 'architect'] as const satisfies readonly Role[];

/** Domains anyone can have an address at, which can never be a company's, so requiring SSO for them would shut out everyone invited with one. */
export const PERSONAL_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.co.uk', 'msn.com',
  'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com',
  'gmx.com', 'gmx.de', 'gmx.net', 'web.de', 'mail.com', 'zoho.com', 'yandex.com', 'yandex.ru', 'mail.ru', 'fastmail.com',
  'hey.com', 'tutanota.com', 'qq.com', '163.com', 'wp.pl', 'o2.pl', 'onet.pl', 'interia.pl', 'orange.fr', 'free.fr',
  'laposte.net', 'sfr.fr', 'btinternet.com', 'sky.com', 'virginmedia.com',
] as const;

/** The part of an email address after its @, in lower case, or '' for an address without one. */
export const emailDomain = (email: string): string => {
  const at = email.lastIndexOf('@');
  return at < 0 ? '' : email.slice(at + 1).trim().toLowerCase();
};

const domain = z.string().trim().toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'Enter a domain such as example.com, without @')
  .refine((d) => !(PERSONAL_EMAIL_DOMAINS as readonly string[]).includes(d), 'Anyone can have an address at this domain, so it cannot be a company domain');

export const ssoSettingsInput = z.object({
  /** The role people get when they first sign in through the company's provider, or null for nobody to join that way. */
  joinRole: z.enum(SSO_JOIN_ROLES).nullable(),
  domains: z.array(domain).max(50).transform((ds) => [...new Set(ds)]),
}).strict();
export type SsoSettingsInput = z.infer<typeof ssoSettingsInput>;

/**
 * Whether someone must sign in through the company's provider here and has not (15.16). Administrators
 * may use a password, so that a fault in the provider cannot lock everyone out.
 */
export function mustUseCompanySignIn(p: { email: string; roles: readonly Role[]; throughCompany: boolean; domains: readonly string[] }): boolean {
  if (p.throughCompany || isAdministrator(p.roles)) return false;
  return p.domains.includes(emailDomain(p.email));
}
