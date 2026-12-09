import { z } from 'zod';

export const ROLES = ['admin', 'architect', 'viewer', 'billing', 'governance'] as const;
export type Role = (typeof ROLES)[number];

/** The roles a member holds: one or more, each once, in the order of ROLES (10.8). */
export const memberRoles = z.array(z.enum(ROLES)).min(1, 'Choose at least one role')
  .transform((chosen) => ROLES.filter((r) => chosen.includes(r)));

/** Who may do what. Routes must name one of these, so access is denied by default. */
export const ACCESS = {
  orgRead: ['admin', 'architect', 'viewer', 'billing', 'governance'],
  orgAdmin: ['admin'],
  metamodelRead: ['admin', 'architect', 'viewer', 'governance'],
  metamodelWrite: ['admin'],
  modelRead: ['admin', 'architect', 'viewer', 'governance'],
  modelWrite: ['admin', 'architect'],
  eventsRead: ['admin'],
  importWrite: ['admin'],
  /** Make and revoke share links (11.1). Turning sharing off for everyone is orgAdmin (11.5). */
  shareWrite: ['admin', 'architect'],
  /** The AI connection, sources and reviews (14.5 to 14.13, 15.9). */
  reviewsAdmin: ['admin'],
  /** Run reviews and act on findings (14.14 to 14.20). Reviews do not need anyone's own AI switch (14.5). */
  reviewsRun: ['admin', 'architect'],
  /** See findings and runs. Share links never reach them (14.16). */
  // Findings are each person's own, from reviews they started, so only those who can run reviews see them (14.16).
  findingsRead: ['admin', 'architect'],
  /** Whoever starts runs, of reviews or governance tasks: whether AI is on, the sources' names, and my own connections to them (14.26). */
  aiRun: ['admin', 'architect', 'governance'],
  /** Define and run governance tasks, and apply or delete what they find, even without a role that edits the model (14.27 to 14.33). */
  governance: ['governance'],
} as const satisfies Record<string, readonly Role[]>;

/** Whether any of the roles someone holds is among those allowed (10.8). */
export const hasAccess = (roles: readonly string[], allowed: readonly Role[]): boolean => allowed.some((r) => roles.includes(r));
export const isAdministrator = (roles: readonly string[]): boolean => roles.includes('admin');

/** How recently someone must have entered their password to reset an organisation (15.5). */
export const RESET_SIGN_IN_SECONDS = 300;
