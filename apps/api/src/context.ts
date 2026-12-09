import type { Role } from '@flow-ea/shared';

export type Route = 'ui' | 'canvas' | 'api' | 'import' | 'template' | 'duplicate' | 'promotion' | 'copy' | 'agent';

/** Who is acting, for which tenant and by which route. Passed to every write. */
export interface Ctx {
  orgId: string;
  userId: string;
  /** Every role the member holds (10.8). The agent worker acts with its own role, never a member's (14.23). */
  roles: readonly (Role | 'agent')[];
  route: Route;
  correlationId: string;
}

/** Whether the agent worker is acting, rather than a person (14.23). */
export const isAgentCtx = (ctx: Ctx): boolean => ctx.roles.includes('agent');
