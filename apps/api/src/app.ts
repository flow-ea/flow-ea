import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { ACCESS, emailDomain, hasAccess, isAdministrator, memberRoles, mustUseCompanySignIn, ssoSettingsInput, announcementInput, catalogueTypeFilter, editingMarkInput, initiativeItemsInput, liveMarkInput, myPreferences, RESET_SIGN_IN_SECONDS, workspaceCopyInput, workspaceDeleteInput, workspaceRenameInput, shareLinkCreate, type ShareLanding, bulkObjectUpdate, bulkRelationshipUpdate, DIAGRAM_SORTS, diagramCreate, diagramQuery, excludedObjectTypes, diagramOpBatch, diagramSettings, diagramUpdate, attributeCreate, attributeInput, attributeUpdate, diagramTypeInput, matrixCellQuery, matrixQuery, metamodelDocument, objectLink, objectQuery, recentObjectsQuery, objectTypeInput, reachQuery, relationshipLabel, relationshipQuery, relationshipTypeCreate, relationshipTypeInput, rootItemInput, savedViewInput, statusInput, type AiModel, type ModelLibraryList, type Role } from '@flow-ea/shared';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { parse as parseYaml, stringify as toYaml } from 'yaml';
import { z, ZodError } from 'zod';
import type { Ctx, Route } from './context.js';
import { recordChange } from './changes.js';
import { LIVE_READ_ONLY, MODEL_READ_ONLY, withLiveWrites, withModelWrites, withRollback, withTx, type Db, type Tx } from './db.js';
import { AppError, conflict, forbidden, invalid, notFound } from './errors.js';
import { testLeanixConnection, type Fetch } from './connectors/leanix.js';
import type { ModelLibrary } from './modelLibrary.js';
import * as connectors from './repo/connectors.js';
import * as diagrams from './repo/diagrams.js';
import { resetOrganisation } from './repo/reset.js';
import * as explore from './repo/explore.js';
import * as exportsRepo from './repo/exports.js';
import * as imports from './repo/imports.js';
import * as mm from './repo/metamodel.js';
import * as model from './repo/model.js';
import * as organise from './repo/organise.js';
import * as promotion from './repo/promotion.js';
import * as sharing from './repo/sharing.js';
import * as readOnly from './repo/readOnly.js';
import * as announcement from './repo/announcement.js';
import * as members from './repo/members.js';
import * as sso from './repo/sso.js';
import { AccountsError, oneTimePassword, type Accounts } from './accounts.js';
import { registerLive } from './live.js';
import { connectSource, type ConnectSource } from './agent/mcp.js';
import type { AiAccess, AiEndpoint, CreateMessage } from './agent/ai.js';
import { defaultCreateMessage, defaultListModels, registerReviewRoutes } from './reviewRoutes.js';

export interface Identity {
  sub: string; email: string; name: string;
  /** When the person last proved who they are, in seconds. Refreshing a token does not change it. */
  authTime?: number;
  /** When the token stops working, in seconds. A live socket closes then unless a fresh token arrives. */
  expiresAt?: number;
  /** The client the token was issued to (azp). The agent worker's service account is told apart by it (14.23). */
  clientId?: string;
  /** The identity provider the person signed in through, such as the company's, or none for a password (15.15). */
  identityProvider?: string;
}
export type VerifyToken = (token: string) => Promise<Identity>;

const uuid = z.string().uuid();
const attrs = z.record(z.unknown()).default({});
const links = z.array(objectLink).max(100);
const objectCreate = z.object({
  objectTypeId: uuid, name: z.string().trim().min(1, 'Enter a name').max(500), statusId: uuid.nullish(), attributes: attrs,
  parentId: uuid.nullish(), containmentRelationshipTypeId: uuid.nullish(), domainId: uuid.nullish(), links: links.optional(),
  relateTo: z.object({ objectId: uuid, relationshipTypeId: uuid }).strict().optional(),
}).strict();
const objectUpdate = z.object({
  version: z.number().int(), name: z.string().trim().min(1, 'Enter a name').max(500).optional(), statusId: uuid.nullish(), attributes: z.record(z.unknown()).optional(),
  parentId: uuid.nullable().optional(), domainId: uuid.nullable().optional(), links: links.optional(), containmentRelationshipTypeId: uuid.nullish(),
}).strict();
const domainName = z.object({ name: z.string().trim().min(1, 'Enter a name').max(200) }).strict();
/** Kept under the longest string V8 can hold (about 512 MiB): turning a longer body into one ends the process. */
const MAX_UPLOAD = 500 * 1024 * 1024;
/** A connector object made by drawing a line (3.24), with its provider and consumer. */
const connectorCreate = z.object({
  objectTypeId: uuid, name: z.string().trim().min(1, 'Enter a name').max(500), statusId: uuid.nullish(), attributes: attrs, domainId: uuid.nullish(),
  providerId: uuid, consumerId: uuid,
}).strict();
const relationshipCreate = z.object({ relationshipTypeId: uuid, sourceId: uuid, targetId: uuid, attributes: attrs }).strict();
const relationshipUpdate = z.object({ version: z.number().int(), attributes: z.record(z.unknown()).optional(), label: relationshipLabel.optional() }).strict();
/** A matrix read by its address, with the parents open that were saved with it. */
const matrixParams = matrixQuery.pick({ rowQ: true, columnQ: true }).extend({
  rowOffset: z.coerce.number().int().min(0).default(0), columnOffset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(40),
});
const paging = { limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) };

/**
 * A route returns its body, and Fastify sends it once the handler's promise settles, which is after
 * the transaction has committed. Calling reply.send inside a transaction would tell the client it
 * worked before it had, and its next request could fail to find what it just created.
 */
const answerCreated = <T>(reply: FastifyReply, body: T): T => { reply.status(201); return body; };
const noContent = (reply: FastifyReply): null => { reply.status(204); return null; };

export function buildApp(deps: {
  pool: Db; verifyToken: VerifyToken; logger?: boolean; version?: string; fetch?: Fetch;
  /** Running on the in-memory database, which health reports so that the trial's seed never writes elsewhere. */
  embedded?: boolean;
  /** Hands out review runs across organisations (14.14). Without it, the agent worker gets none. */
  workerPool?: Db;
  /** The Keycloak client of the agent worker's service account. */
  agentClientId?: string;
  connectSource?: ConnectSource;
  createMessage?: (ai: AiAccess) => CreateMessage;
  /** Lists the AI endpoint's models (15.9). Tests replace it. */
  listModels?: (ai: AiEndpoint) => Promise<AiModel[]>;
  /** The address people reach Flow at, which sources send them back to after signing in (14.26). */
  publicUrl?: string | null;
  /** How sign-ins to sources are reached. Tests replace it. */
  signInFetch?: typeof fetch;
  /** Makes and disables accounts in the identity provider (15.11). Without it, only people who have signed in can be added. */
  accounts?: Accounts | null;
  /** Lets anyone signed in create an organisation, as development and tests need. Otherwise only the first can be made (15.18). */
  openOrgCreation?: boolean;
  /** The company's identity provider, by its alias in Keycloak and the company's name, if one is connected (15.15). */
  sso?: { alias: string; name: string } | null;
  /** Where ready-made metamodels are listed and read from (1.26). Without it, only files can be imported. */
  modelLibrary?: ModelLibrary | null;
}) {
  const { pool, verifyToken } = deps;
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 5 * 1024 * 1024 });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof AppError) {
      const { editingWorkspaceId, diagramId, sources } = err as AppError & { editingWorkspaceId?: string | null; diagramId?: string; sources?: unknown };
      return reply.status(err.status).send({
        error: err.code, message: err.message, fields: err.fields,
        ...(editingWorkspaceId !== undefined ? { editingWorkspaceId } : {}), ...(diagramId !== undefined ? { diagramId } : {}),
        ...(sources !== undefined ? { sources } : {}),
      });
    }
    if (err instanceof ZodError) {
      const fields = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      return reply.status(400).send({ error: 'invalid_request', message: fields[0]?.message ?? 'Invalid request', fields });
    }
    const e = err as { code?: string; statusCode?: number; message?: string; detail?: string };
    // The database refuses every write to Live but promotion (8.9), and names the editing workspace.
    if (e.code === LIVE_READ_ONLY) {
      return reply.status(409).send({
        error: 'live_read_only',
        message: 'This is the Live workspace, which changes only when an initiative is promoted. Make the change in the editing workspace',
        editingWorkspaceId: e.detail || null,
      });
    }
    // The database refuses every change to the model while an Administrator has made it read-only (15.19).
    if (e.code === MODEL_READ_ONLY) {
      return reply.status(409).send({
        error: 'model_read_only',
        message: 'The model is read-only, so objects, relationships and domains cannot be changed here. An Administrator can import changes, or turn read-only off in Settings',
      });
    }
    if (e.code === '23505') return reply.status(409).send({ error: 'conflict', message: 'An item with that name already exists' });
    if (e.code === '23503') return reply.status(409).send({ error: 'conflict', message: 'That item is in use, or refers to something that no longer exists' });
    if (typeof e.statusCode === 'number' && e.statusCode < 500) {
      return reply.status(e.statusCode).send({ error: 'invalid_request', message: e.message });
    }
    req.log.error(err);
    return reply.status(500).send({ error: 'internal_error', message: 'Something went wrong' });
  });

  const agentClientId = deps.agentClientId ?? 'flow-ea-agent';
  const isAgent = (identity: Identity) => identity.clientId === agentClientId;

  async function identify(req: FastifyRequest): Promise<{ identity: Identity; userId: string }> {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new AppError(401, 'unauthenticated', 'Sign in to continue');
    let identity: Identity;
    try {
      identity = await verifyToken(header.slice(7));
    } catch {
      throw new AppError(401, 'unauthenticated', 'Sign in to continue');
    }
    return { identity, userId: await userIdOf(identity) };
  }

  /** A person. The agent worker's service account has routes of its own and can use no other (14.23). */
  async function authenticate(req: FastifyRequest): Promise<string> {
    return (await authenticatePerson(req)).userId;
  }
  async function authenticatePerson(req: FastifyRequest): Promise<{ identity: Identity; userId: string }> {
    const who = await identify(req);
    if (isAgent(who.identity)) throw new AppError(403, 'forbidden', 'The agent worker cannot use this route');
    return who;
  }

  /** Refuses a password sign-in from one of the organisation's company domains, unless an Administrator's (15.16). */
  const refuseUnlessCompanySignIn = async (tx: Tx, orgId: string, identity: Identity, roles: readonly Role[]) => {
    if (!deps.sso) return;
    const { rows: [o] } = await tx.query('SELECT sso_domains FROM app.organisations WHERE id = $1', [orgId]);
    if (mustUseCompanySignIn({ email: identity.email, roles, throughCompany: throughCompany(identity), domains: o?.sso_domains ?? [] })) {
      throw new AppError(403, 'sso_required', `Sign in with ${deps.sso.name}. People with your email address must use it`);
    }
  };

  /** Whether the person signed in through the company's identity provider rather than with a password (15.15). */
  const throughCompany = (identity: Identity) => !!deps.sso && identity.identityProvider === deps.sso.alias;

  /**
   * The person's id here, recording them on first sight and keeping their name, email and how they
   * signed in current. Someone an Administrator added is already recorded, and this marks their first
   * sign-in (15.12). A sign-in through the company's provider joins them to every organisation that lets
   * people join that way and does not have them (15.15): the provider decides who may come in, and
   * someone removed stays out because their account is disabled (15.17).
   */
  async function userIdOf(identity: Identity): Promise<string> {
    const { rows: [u] } = await pool.query(
      `INSERT INTO app.users (idp_subject, email, display_name, first_signed_in_at, last_sign_in) VALUES ($1, $2, $3, now(), $4)
       ON CONFLICT (idp_subject) DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name,
         first_signed_in_at = COALESCE(app.users.first_signed_in_at, now()), last_sign_in = EXCLUDED.last_sign_in
       RETURNING id`,
      [identity.sub, identity.email, identity.name, isAgent(identity) ? null : throughCompany(identity) ? 'sso' : 'password'],
    );
    if (throughCompany(identity)) await joinThroughCompany(u.id as string, identity);
    return u.id;
  }

  async function joinThroughCompany(userId: string, identity: Identity) {
    const { rows: orgs } = await pool.query('SELECT org_id, role FROM app.sso_join_organisations($1)', [userId]);
    for (const { org_id: orgId, role } of orgs as { org_id: string; role: Role }[]) {
      await withTx(pool, { orgId, userId }, async (tx) => {
        const res = await tx.query('INSERT INTO app.org_members (org_id, user_id, roles) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [orgId, userId, [role]]);
        if (res.rowCount === 0) return;
        const ctx: Ctx = { orgId, userId, roles: [role], route: 'ui', correlationId: randomUUID() };
        await recordChange(tx, ctx, { kind: 'member', id: userId, action: 'created', after: { email: identity.email, roles: [role], through: 'sso' } });
      });
    }
  }

  /** The API never sees a password, so it asks the identity provider's token how recently one was entered (15.5). */
  async function requireRecentSignIn(req: FastifyRequest) {
    const identity = await verifyToken((req.headers.authorization ?? '').slice(7));
    const age = identity.authTime === undefined ? Infinity : Date.now() / 1000 - identity.authTime;
    if (age > RESET_SIGN_IN_SECONDS) throw new AppError(403, 'reauthentication_required', 'Enter your password again before resetting');
  }

  /** The route is reported by the client. Only the web app claims "ui", and everything else is "api". */
  const routeOf = (req: FastifyRequest): Route => {
    const claimed = req.headers['x-flow-ea-route'];
    return claimed === 'ui' || claimed === 'canvas' ? claimed : 'api';
  };

  /** Authenticates, opens a tenant transaction and checks the person's roles. Every organisation route goes through this. */
  async function inOrg<T>(
    req: FastifyRequest,
    allowed: readonly Role[],
    fn: (tx: Tx, ctx: Ctx) => Promise<T>,
    route?: Route,
  ): Promise<T> {
    const { identity, userId } = await authenticatePerson(req);
    const orgId = uuid.safeParse((req.params as { org?: string }).org);
    if (!orgId.success) throw notFound('Organisation');
    return withTx(pool, { orgId: orgId.data, userId }, async (tx) => {
      const { rows } = await tx.query('SELECT roles FROM app.org_members WHERE org_id = $1 AND user_id = $2', [orgId.data, userId]);
      if (!rows[0]) throw notFound('Organisation'); // Other tenants' organisations do not appear to exist.
      const roles = rows[0].roles as Role[];
      await refuseUnlessCompanySignIn(tx, orgId.data, identity, roles);
      if (!hasAccess(roles, allowed)) throw forbidden();
      const ctx: Ctx = { orgId: orgId.data, userId, roles, route: route ?? routeOf(req), correlationId: randomUUID() };
      // Changing the metamodel may change the model to match, which a read-only model still allows (15.19).
      if (allowed === ACCESS.metamodelWrite) return withModelWrites(tx, () => fn(tx, ctx));
      return fn(tx, ctx);
    });
  }

  /** Fastify reads a whole body before the handler runs, so a route that accepts a large one checks its caller first. */
  const importersOnly = async (req: FastifyRequest) => { await inOrg(req, ACCESS.importWrite, async () => undefined); };

  const param = (req: FastifyRequest, name: string, what: string): string => {
    const r = uuid.safeParse((req.params as Record<string, string>)[name]);
    if (!r.success) throw notFound(what);
    return r.data;
  };

  /** Sends a generated file piece by piece. A closed connection stops the generator and frees its database connection. */
  const sendFile = (reply: FastifyReply, type: string, filename: string, body: AsyncGenerator<string>) =>
    reply.type(type).header('content-disposition', `attachment; filename="${filename}"`).send(Readable.from(body));

  app.get('/api/health', async () => ({ status: 'ok', version: deps.version ?? 'dev', ...(deps.embedded ? { embedded: true } : {}) }));

  // ---- Identity, organisations, members, workspaces

  app.get('/api/me', async (req) => {
    const { identity, userId } = await authenticatePerson(req);
    return withTx(pool, { userId }, async (tx) => {
      const { rows: [user] } = await tx.query('SELECT id, email, display_name AS name, language FROM app.users WHERE id = $1', [userId]);
      const { rows } = await tx.query(
        `SELECT o.id, o.name, m.roles, o.sso_domains, o.model_read_only AS "modelReadOnly" FROM app.org_members m JOIN app.organisations o ON o.id = m.org_id
         WHERE m.user_id = $1 ORDER BY lower(o.name)`,
        [userId],
      );
      // An organisation whose company domains this password sign-in falls in, which it will refuse (15.16).
      const organisations = rows.map(({ sso_domains: domains, ...o }) => ({
        ...o, companySignInRequired: !!deps.sso && mustUseCompanySignIn({ email: identity.email, roles: o.roles, throughCompany: throughCompany(identity), domains }),
      }));
      // Only the first organisation can be created, unless creation is open (15.18).
      const canCreateOrganisation = !!deps.openOrgCreation || !(await tx.query('SELECT app.organisation_exists() AS e')).rows[0].e;
      return { user, organisations, canCreateOrganisation, companySignIn: deps.sso ? { name: deps.sso.name } : null };
    });
  });

  // A person's own preferences, kept with them so they follow them to any device (19.2).
  app.patch('/api/me', async (req) => {
    const body = myPreferences.parse(req.body);
    const userId = await authenticate(req);
    return withTx(pool, { userId }, async (tx) => {
      const { rows: [user] } = await tx.query(
        'UPDATE app.users SET language = $2 WHERE id = $1 RETURNING id, email, display_name AS name, language',
        [userId, body.language],
      );
      return user;
    });
  });

  app.post('/api/orgs', async (req, reply) => {
    const body = z.object({ name: z.string().trim().min(1, 'Enter a name').max(200) }).strict().parse(req.body);
    const userId = await authenticate(req);
    const orgId = randomUUID();
    const org = await withTx(pool, { orgId, userId }, async (tx) => {
      if (!deps.openOrgCreation) {
        // Two people setting up at once cannot both create one.
        await tx.query("SELECT pg_advisory_xact_lock(hashtext('app.organisations'))");
        if ((await tx.query('SELECT app.organisation_exists() AS e')).rows[0].e) {
          throw new AppError(403, 'organisation_exists', 'This instance already has an organisation. Ask one of its Administrators to add you');
        }
      }
      const { rows } = await tx.query('INSERT INTO app.organisations (id, name) VALUES ($1, $2) RETURNING id, name', [orgId, body.name]);
      await tx.query(`INSERT INTO app.org_members (org_id, user_id, roles) VALUES ($1, $2, '{admin}')`, [orgId, userId]);
      return { ...rows[0], roles: ['admin'] };
    });
    return answerCreated(reply, org);
  });

  app.get('/api/orgs/:org', (req) => inOrg(req, ACCESS.orgRead, async (tx, ctx) => {
    const { rows } = await tx.query('SELECT id, name FROM app.organisations WHERE id = $1', [ctx.orgId]);
    return { ...rows[0], roles: ctx.roles };
  }));

  app.patch('/api/orgs/:org', (req) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    const body = z.object({ name: z.string().trim().min(1, 'Enter a name').max(200) }).strict().parse(req.body);
    const { rows } = await tx.query('UPDATE app.organisations SET name = $2 WHERE id = $1 RETURNING id, name', [ctx.orgId, body.name]);
    return rows[0];
  }));

  app.post('/api/orgs/:org/reset', (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    await requireRecentSignIn(req);
    const body = z.object({ confirmName: z.string().max(500) }).strict().parse(req.body);
    await withModelWrites(tx, () => resetOrganisation(tx, ctx, body.confirmName));
    return noContent(reply);
  }));

  app.get('/api/orgs/:org/members', (req) => inOrg(req, ACCESS.modelRead, (tx, ctx) => members.listMembers(tx, ctx.orgId)));

  /** Calls the identity provider, between transactions, and turns its failures into a reason an Administrator can act on. */
  const withAccounts = async <T>(fn: (accounts: Accounts) => Promise<T>): Promise<T> => {
    if (!deps.accounts) {
      throw new AppError(503, 'accounts_unavailable', 'This instance cannot make accounts. Whoever runs it needs to set KEYCLOAK_ADMIN_CLIENT_SECRET');
    }
    try {
      return await fn(deps.accounts);
    } catch (e) {
      if (e instanceof AccountsError) throw new AppError(502, 'accounts_failed', `The sign-in service refused: ${e.message}`);
      throw e;
    }
  };

  // Adds someone (15.11). Someone who has signed in before is added as they are. Anyone else gets an
  // account if they have none, and a one-time password, shown once and never stored.
  app.post('/api/orgs/:org/members', async (req, reply) => {
    const body = z.object({
      email: z.string().trim().toLowerCase().email('Enter an email address').max(254),
      firstName: z.string().trim().max(100).optional(),
      lastName: z.string().trim().max(100).optional(),
      roles: memberRoles,
    }).strict().parse(req.body);
    const { known, companyOnly } = await inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
      const person = await members.personByEmail(tx, ctx.orgId, body.email);
      if (person?.member) throw conflict(`${body.email} is already a member`);
      return { known: person, companyOnly: await signsInOnlyWithCompany(tx, ctx.orgId, body.email, body.roles) };
    });
    if (known?.signedIn) {
      // They may have been removed before, which disabled their account (15.17).
      if (deps.accounts) await withAccounts((a) => a.enable(known.idpSubject));
      const added = await inOrg(req, ACCESS.orgAdmin, (tx, ctx) => members.addMember(tx, ctx, { userId: known.id, email: body.email, roles: body.roles }));
      return answerCreated(reply, added);
    }
    // Someone at a company domain gets no password: they must sign in through the company, and a
    // password Keycloak asks them to replace would stand in the way of that sign-in linking to their account.
    const password = companyOnly ? null : oneTimePassword();
    const idpSubject = await withAccounts(async (a) => {
      const account = await a.findByEmail(body.email);
      let id = account?.id;
      if (!id) {
        if (!body.firstName || !body.lastName) {
          throw invalid('Enter their first and last names', [
            ...(body.firstName ? [] : [{ field: 'firstName', message: 'Enter their first name' }]),
            ...(body.lastName ? [] : [{ field: 'lastName', message: 'Enter their last name' }]),
          ]);
        }
        id = await a.create({ email: body.email, firstName: body.firstName, lastName: body.lastName });
      } else if (body.firstName && body.lastName) {
        // They have never signed in, so the names given now replace any entered wrongly before.
        await a.setNames(id, { firstName: body.firstName, lastName: body.lastName });
      }
      if (password) await a.setTemporaryPassword(id, password);
      else await a.enable(id);
      return id;
    });
    const name = [body.firstName, body.lastName].filter(Boolean).join(' ');
    const added = await inOrg(req, ACCESS.orgAdmin, (tx, ctx) =>
      members.addMember(tx, ctx, { idpSubject, email: body.email, ...(name ? { name } : {}), roles: body.roles }));
    return answerCreated(reply, password ? { ...added, oneTimePassword: password } : added);
  });

  /** Whether someone with this address and these roles may sign in here only through the company (15.16). */
  async function signsInOnlyWithCompany(tx: Tx, orgId: string, email: string, roles: readonly Role[]) {
    if (!deps.sso || isAdministrator(roles)) return false;
    const { rows: [o] } = await tx.query('SELECT sso_domains FROM app.organisations WHERE id = $1', [orgId]);
    return (o.sso_domains as string[]).includes(emailDomain(email));
  }

  app.patch('/api/orgs/:org/members/:user', (req) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    const body = z.object({ roles: memberRoles }).strict().parse(req.body);
    return members.changeRoles(tx, ctx, param(req, 'user', 'Member'), body.roles);
  }));

  // Joining through the company's provider and the domains that must use it (15.15, 15.16).
  const ssoConnected = () => {
    if (!deps.sso) throw new AppError(409, 'sso_unavailable', 'No company sign-in is connected. Whoever runs Flow connects one in Keycloak and sets FLOW_EA_SSO_ALIAS');
  };
  app.get('/api/orgs/:org/sso', (req) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) =>
    ({ connected: !!deps.sso, name: deps.sso?.name ?? null, ...(await sso.ssoSettings(tx, ctx.orgId)) })));
  app.post('/api/orgs/:org/sso/impact', (req) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    const { domains } = ssoSettingsInput.pick({ domains: true }).parse(req.body);
    return sso.ssoImpact(tx, ctx.orgId, domains);
  }));
  app.put('/api/orgs/:org/sso', (req) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    const input = ssoSettingsInput.parse(req.body);
    ssoConnected();
    return { connected: true, name: deps.sso!.name, ...(await sso.saveSsoSettings(tx, ctx, input)) };
  }));

  // A new one-time password for a member who lost theirs or never used it (15.13). The old one stops working.
  app.post('/api/orgs/:org/members/:user/password', async (req) => {
    const target = param(req, 'user', 'Member');
    const member = await inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
      const m = await members.memberForPassword(tx, ctx.orgId, target);
      if (await signsInOnlyWithCompany(tx, ctx.orgId, m.email, m.roles)) {
        throw conflict(`${m.email} signs in through ${deps.sso!.name}, so needs no password`);
      }
      return m;
    });
    const password = oneTimePassword();
    await withAccounts((a) => a.setTemporaryPassword(member.idpSubject, password));
    await inOrg(req, ACCESS.orgAdmin, (tx, ctx) => members.recordPasswordGiven(tx, ctx, member));
    return { oneTimePassword: password };
  });

  // Removes a member (15.17): access ends with the membership, and their account is disabled unless
  // another organisation still has them. Says whether it was, so a failure to disable can be shown.
  app.delete('/api/orgs/:org/members/:user', async (req) => {
    const target = param(req, 'user', 'Member');
    const removed = await inOrg(req, ACCESS.orgAdmin, (tx, ctx) => {
      if (target === ctx.userId) throw conflict('You cannot remove yourself. Ask another Administrator');
      return members.removeMember(tx, ctx, target);
    });
    if (removed.elsewhere || !deps.accounts) return { accountDisabled: false };
    try {
      await deps.accounts.disable(removed.idpSubject);
      return { accountDisabled: true };
    } catch (e) {
      req.log.error(e, 'a removed member\'s account could not be disabled');
      return { accountDisabled: false };
    }
  });

  app.get('/api/orgs/:org/workspaces', (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.listWorkspaces(tx)));

  app.post('/api/orgs/:org/workspaces', (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    const body = z.object({ name: z.string().trim().min(1, 'Enter a name').max(200) }).strict().parse(req.body);
    const { rows } = await tx.query('INSERT INTO app.workspaces (org_id, name) VALUES ($1, $2) RETURNING id, name', [ctx.orgId, body.name]);
    return answerCreated(reply, rows[0]);
  }));

  app.post('/api/orgs/:org/workspaces/:ws/copy', (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) =>
    answerCreated(reply, await withModelWrites(tx, () => promotion.copyWorkspace(tx, ctx, param(req, 'ws', 'Workspace'), workspaceCopyInput.parse(req.body).name)))));

  app.patch('/api/orgs/:org/workspaces/:ws', (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) =>
    promotion.renameWorkspace(tx, ctx, param(req, 'ws', 'Workspace'), workspaceRenameInput.parse(req.body).name)));

  app.delete('/api/orgs/:org/workspaces/:ws', (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    await withModelWrites(tx, () => promotion.deleteWorkspace(tx, ctx, param(req, 'ws', 'Workspace'), workspaceDeleteInput.parse(req.body ?? {}).confirmName));
    return noContent(reply);
  }));

  // ---- Live and its editing workspace (8.8, 8.11)

  app.get('/api/orgs/:org/live', (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.getLiveSettings(tx)));
  app.put('/api/orgs/:org/live', (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) => withModelWrites(tx, () => promotion.markLive(tx, ctx, liveMarkInput.parse(req.body)))));
  app.delete('/api/orgs/:org/live', (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    await withModelWrites(tx, () => promotion.unmarkLive(tx, ctx));
    return noContent(reply);
  }));
  app.put('/api/orgs/:org/live/editing', (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) => withModelWrites(tx, () => promotion.markEditing(tx, ctx, editingMarkInput.parse(req.body)))));

  // ---- Metamodel

  const M = '/api/orgs/:org/metamodel';
  app.get(M, (req) => inOrg(req, ACCESS.metamodelRead, (tx) => mm.loadMetamodel(tx)));

  const write = ACCESS.metamodelWrite;
  app.post(`${M}/object-types`, (req, reply) => inOrg(req, write, async (tx, ctx) =>
    answerCreated(reply, await mm.createObjectType(tx, ctx, objectTypeInput.parse(req.body)))));
  app.patch(`${M}/object-types/:id`, (req) => inOrg(req, write, (tx, ctx) =>
    mm.updateObjectType(tx, ctx, param(req, 'id', 'Object type'), objectTypeInput.partial().parse(req.body))));
  app.delete(`${M}/object-types/:id`, (req, reply) => inOrg(req, write, async (tx, ctx) => {
    await mm.deleteObjectType(tx, ctx, param(req, 'id', 'Object type'));
    return noContent(reply);
  }));

  app.post(`${M}/relationship-types`, (req, reply) => inOrg(req, write, async (tx, ctx) =>
    answerCreated(reply, await mm.createRelationshipType(tx, ctx, relationshipTypeCreate.parse(req.body)))));
  app.patch(`${M}/relationship-types/:id`, (req) => inOrg(req, write, (tx, ctx) =>
    mm.updateRelationshipType(tx, ctx, param(req, 'id', 'Relationship type'), relationshipTypeInput.partial().parse(req.body))));
  app.delete(`${M}/relationship-types/:id`, (req, reply) => inOrg(req, write, async (tx, ctx) => {
    await mm.deleteRelationshipType(tx, ctx, param(req, 'id', 'Relationship type'));
    return noContent(reply);
  }));

  for (const [path, kind] of [['object-types', 'object_type'], ['relationship-types', 'relationship_type']] as const) {
    app.post(`${M}/${path}/:id/attributes`, (req, reply) => inOrg(req, write, async (tx, ctx) =>
      answerCreated(reply, await mm.createAttribute(tx, ctx, { kind, id: param(req, 'id', 'Type') }, attributeCreate(req.body)))));
  }
  // The root type's items (1.24, 1.25).
  app.get(`${M}/attributes/merge-candidates`, (req) => inOrg(req, ACCESS.metamodelRead, (tx) =>
    mm.mergeCandidates(tx, z.object({ name: z.string().trim().min(1).max(200) }).parse(req.query).name)));
  app.get(`${M}/object-types/:id/root-items/:itemId/impact`, (req) => inOrg(req, ACCESS.metamodelRead, (tx) =>
    mm.rootItemImpact(tx, param(req, 'id', 'Object type'), param(req, 'itemId', 'Root item'))));
  app.put(`${M}/object-types/:id/root-items/:itemId`, (req) => inOrg(req, write, (tx, ctx) =>
    mm.setRootItemInherited(tx, ctx, param(req, 'id', 'Object type'), param(req, 'itemId', 'Root item'), rootItemInput.parse(req.body).inherited)));
  app.patch(`${M}/attributes/:id`, (req) => inOrg(req, write, (tx, ctx) =>
    mm.updateAttribute(tx, ctx, param(req, 'id', 'Attribute'), attributeUpdate.parse(req.body))));
  app.delete(`${M}/attributes/:id`, (req, reply) => inOrg(req, write, async (tx, ctx) => {
    await mm.deleteAttribute(tx, ctx, param(req, 'id', 'Attribute'));
    return noContent(reply);
  }));

  app.post(`${M}/object-types/:id/statuses`, (req, reply) => inOrg(req, write, async (tx, ctx) =>
    answerCreated(reply, await mm.createStatus(tx, ctx, param(req, 'id', 'Object type'), statusInput.parse(req.body)))));
  app.patch(`${M}/statuses/:id`, (req) => inOrg(req, write, (tx, ctx) =>
    mm.updateStatus(tx, ctx, param(req, 'id', 'Status'), statusInput.partial().parse(req.body))));
  app.delete(`${M}/statuses/:id`, (req, reply) => inOrg(req, write, async (tx, ctx) => {
    await mm.deleteStatus(tx, ctx, param(req, 'id', 'Status'));
    return noContent(reply);
  }));



  app.post(`${M}/diagram-types`, (req, reply) => inOrg(req, write, async (tx, ctx) =>
    answerCreated(reply, await mm.createDiagramType(tx, ctx, diagramTypeInput.parse(req.body)))));
  app.patch(`${M}/diagram-types/:id`, (req) => inOrg(req, write, (tx, ctx) =>
    mm.updateDiagramType(tx, ctx, param(req, 'id', 'Diagram type'), diagramTypeInput.partial().parse(req.body))));
  app.delete(`${M}/diagram-types/:id`, (req, reply) => inOrg(req, write, async (tx, ctx) => {
    await mm.deleteDiagramType(tx, ctx, param(req, 'id', 'Diagram type'));
    return noContent(reply);
  }));

  app.get(`${M}/export`, (req, reply) => inOrg(req, ACCESS.metamodelRead, async (tx) => {
    const { format } = z.object({ format: z.enum(['json', 'yaml']).default('json') }).parse(req.query);
    const doc = mm.toDocument(await mm.loadMetamodel(tx));
    return format === 'yaml'
      ? reply.type('application/yaml').send(toYaml(doc))
      : reply.type('application/json').send(JSON.stringify(doc, null, 2));
  }));

  /** A metamodel file, read as JSON or YAML and checked against the document schema (1.15, 1.16). */
  const metamodelFile = (body: unknown) => {
    const file = z.object({ format: z.enum(['json', 'yaml']), content: z.string().min(1) }).strict().parse(body);
    let raw: unknown;
    try {
      raw = file.format === 'yaml' ? parseYaml(file.content) : JSON.parse(file.content);
    } catch {
      throw invalid(`That file is not valid ${file.format.toUpperCase()}`);
    }
    return metamodelDocument.parse(raw);
  };

  // What importing a file would change, tried with every rule and then undone, so the reason it would fail shows first.
  app.post(`${M}/import/preview`, (req) => inOrg(req, write, async (tx, ctx) => {
    const doc = metamodelFile(req.body);
    const plan = mm.planDocument(await mm.loadMetamodel(tx), doc);
    // The metamodel as it would be, read before the trial is undone, so the preview can be explored like the real one.
    const trial = await withRollback(tx, async () => { await mm.applyDocument(tx, ctx, doc); return mm.loadMetamodel(tx); });
    if (trial.ok) return { ...plan, problem: null, after: trial.value };
    const e = trial.error as { code?: string };
    const problem = trial.error instanceof AppError ? { message: trial.error.message, fields: trial.error.fields ?? [] }
      : e.code === '23505' ? { message: 'Something in the file would share a name, or a hotkey, with an item that already exists', fields: [] }
        : null;
    if (!problem) throw trial.error;
    return { ...plan, problem, after: null };
  }));

  app.post(`${M}/import`, (req, reply) => inOrg(req, write, async (tx, ctx) => {
    const { created, plan } = await mm.applyDocument(tx, ctx, metamodelFile(req.body));
    return answerCreated(reply, { created, ...plan, correlationId: ctx.correlationId });
  }, 'import'));

  // Ready-made metamodels from the library (1.26). Access is checked first, and the library is read after that
  // transaction, so a slow library holds no database connection. The file is then previewed and imported as an upload is.
  app.get(`${M}/library`, async (req): Promise<ModelLibraryList> => {
    await inOrg(req, write, async () => null);
    if (!deps.modelLibrary) return { enabled: false, models: [] };
    return { enabled: true, models: await deps.modelLibrary.list() };
  });
  app.get(`${M}/library/:name`, async (req) => {
    const name = (req.params as { name: string }).name;
    await inOrg(req, write, async () => null);
    if (!deps.modelLibrary) throw notFound('Model library');
    return deps.modelLibrary.file(name);
  });

  // ---- Model

  const W = '/api/orgs/:org/workspaces/:ws';
  const ws = (req: FastifyRequest) => param(req, 'ws', 'Workspace');

  app.get(`${W}/objects`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const f = z.object({ objectTypeId: uuid.optional(), q: z.string().max(200).optional(), includeAttributes: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), ...paging }).parse(req.query);
    return model.listObjects(tx, ws(req), f);
  }));
  app.post(`${W}/objects`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await model.createObject(tx, ctx, ws(req), objectCreate.parse(req.body)))));
  // Registered before :id, so these names are not read as object ids.
  app.post(`${W}/objects/query`, (req) => inOrg(req, ACCESS.modelRead, async (tx) =>
    explore.queryObjects(tx, await mm.loadMetamodel(tx), ws(req), objectQuery.parse(req.body))));
  app.post(`${W}/objects/recent`, (req) => inOrg(req, ACCESS.modelRead, (tx, ctx) =>
    explore.recentObjects(tx, ws(req), ctx.userId, recentObjectsQuery.parse(req.body))));
  app.post(`${W}/objects/bulk`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) =>
    model.bulkUpdateObjects(tx, ctx, ws(req), bulkObjectUpdate.parse(req.body))));
  app.get(`${W}/objects/duplicates`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ objectTypeId: uuid, name: z.string().max(500), excludeId: uuid.optional() }).parse(req.query);
    return model.findDuplicates(tx, ws(req), q.objectTypeId, q.name, q.excludeId);
  }));
  app.get(`${W}/objects/export.csv`, async (req, reply) => {
    const q = z.object({ objectTypeId: uuid }).parse(req.query);
    const ctx = await inOrg(req, ACCESS.modelRead, async (tx, c) => { await model.assertWorkspace(tx, ws(req)); return c; });
    return sendFile(reply, 'text/csv; charset=utf-8', 'objects.csv', exportsRepo.exportObjectsCsv(pool, ctx, ws(req), q.objectTypeId));
  });
  app.get(`${W}/objects/:id`, (req) => inOrg(req, ACCESS.modelRead, (tx) => model.getObject(tx, ws(req), param(req, 'id', 'Object'))));
  app.post(`${W}/objects/:id/duplicate`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await model.duplicateObject(tx, { ...ctx, route: 'duplicate' }, ws(req), param(req, 'id', 'Object')))));
  app.get(`${W}/objects/:id/dependencies`, (req) => inOrg(req, ACCESS.modelRead, (tx) => explore.dependencies(tx, ws(req), param(req, 'id', 'Object'))));
  app.get(`${W}/objects/:id/ancestors`, (req) => inOrg(req, ACCESS.modelRead, (tx) => explore.ancestors(tx, ws(req), param(req, 'id', 'Object'))));
  app.get(`${W}/objects/:id/rollup`, (req) => inOrg(req, ACCESS.modelRead, (tx) => explore.rollUp(tx, ws(req), param(req, 'id', 'Object'))));
  app.get(`${W}/objects/:id/neighbours`, (req) => inOrg(req, ACCESS.modelRead, (tx) => explore.neighbours(tx, ws(req), param(req, 'id', 'Object'))));
  app.post(`${W}/objects/:id/reach`, (req) => inOrg(req, ACCESS.modelRead, (tx) => explore.reach(tx, ws(req), param(req, 'id', 'Object'), reachQuery.parse(req.body))));
  app.get(`${W}/objects/:id/domain-impact`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ domainId: uuid.optional() }).parse(req.query);
    return organise.domainMoveImpact(tx, ws(req), param(req, 'id', 'Object'), q.domainId ?? null);
  }));
  app.patch(`${W}/objects/:id`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) =>
    model.updateObject(tx, ctx, ws(req), param(req, 'id', 'Object'), objectUpdate.parse(req.body))));
  // Drilling down opens the object's one diagram, or creates it (3.9, 3.33). Viewers may only open one.
  app.post(`${W}/objects/:id/drill`, (req) => inOrg(req, ACCESS.modelRead, (tx, ctx) =>
    diagrams.drillInto(tx, ctx, ws(req), param(req, 'id', 'Object'), z.object({
      fromDiagramId: uuid.optional(), diagramTypeId: uuid.optional(), ask: z.boolean().optional(), excludeObjectTypeIds: excludedObjectTypes.optional(),
    }).strict().parse(req.body ?? {}))));
  // What a new subject diagram of a type would place round the object, by object type, to choose from before creating it (3.31).
  app.get(`${W}/objects/:id/subject-preview`, (req) => inOrg(req, ACCESS.modelRead, (tx) =>
    diagrams.subjectPreview(tx, ws(req), param(req, 'id', 'Object'), z.object({ diagramTypeId: uuid }).parse(req.query).diagramTypeId)));
  // Taking a child out of its parent, or out of a subject's boundary, archives the relationship that made it one (2.5, 3.35).
  app.post(`${W}/objects/:id/take-out`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) =>
    model.takeOutOfParent(tx, ctx, ws(req), param(req, 'id', 'Object'), z.object({ parentId: uuid }).strict().parse(req.body).parentId)));
  app.get(`${W}/objects/:id/impact`, (req) => inOrg(req, ACCESS.modelRead, (tx) => model.objectImpact(tx, ws(req), param(req, 'id', 'Object'))));
  app.delete(`${W}/objects/:id`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) => {
    await model.deleteObject(tx, ctx, ws(req), param(req, 'id', 'Object'));
    return noContent(reply);
  }));
  app.get(`${W}/objects/:id/history`, (req) => inOrg(req, ACCESS.modelRead, async (tx) => {
    await model.getObject(tx, ws(req), param(req, 'id', 'Object'));
    return model.history(tx, ws(req), 'object', param(req, 'id', 'Object'));
  }));

  app.post(`${W}/connectors`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await model.createConnector(tx, ctx, ws(req), connectorCreate.parse(req.body)))));
  app.get(`${W}/relationship-options`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ sourceId: uuid, targetId: uuid }).parse(req.query);
    return model.relationshipOptions(tx, ws(req), q.sourceId, q.targetId);
  }));
  app.get(`${W}/relationships`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const f = z.object({ objectId: uuid.optional(), relationshipTypeId: uuid.optional(), ...paging }).parse(req.query);
    return model.listRelationships(tx, ws(req), f);
  }));
  app.post(`${W}/relationships`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await model.createRelationship(tx, ctx, ws(req), relationshipCreate.parse(req.body)))));
  app.post(`${W}/relationships/query`, (req) => inOrg(req, ACCESS.modelRead, async (tx) =>
    explore.queryRelationships(tx, await mm.loadMetamodel(tx), ws(req), relationshipQuery.parse(req.body))));
  app.post(`${W}/relationships/bulk`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) =>
    model.bulkUpdateRelationships(tx, ctx, ws(req), bulkRelationshipUpdate.parse(req.body))));
  app.get(`${W}/relationships/export.csv`, async (req, reply) => {
    const q = z.object({ relationshipTypeId: uuid.optional() }).parse(req.query);
    const ctx = await inOrg(req, ACCESS.modelRead, async (tx, c) => { await model.assertWorkspace(tx, ws(req)); return c; });
    return sendFile(reply, 'text/csv; charset=utf-8', 'relationships.csv', exportsRepo.exportRelationshipsCsv(pool, ctx, ws(req), q.relationshipTypeId));
  });
  app.get(`${W}/relationships/:id`, (req) => inOrg(req, ACCESS.modelRead, (tx) => model.getRelationship(tx, ws(req), param(req, 'id', 'Relationship'))));
  app.patch(`${W}/relationships/:id`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) =>
    model.updateRelationship(tx, ctx, ws(req), param(req, 'id', 'Relationship'), relationshipUpdate.parse(req.body))));
  app.delete(`${W}/relationships/:id`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) => {
    await model.deleteRelationship(tx, ctx, ws(req), param(req, 'id', 'Relationship'));
    return noContent(reply);
  }));
  // Archived objects and relationships: only Administrators see them, or can restore or purge them (2.15 to 2.17).
  app.get(`${W}/archive`, (req) => inOrg(req, ACCESS.orgAdmin, (tx) => {
    const f = z.object(paging).parse(req.query);
    return model.listArchive(tx, ws(req), f);
  }));
  app.post(`${W}/archive/:id/restore`, (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    await model.restoreArchive(tx, ctx, ws(req), param(req, 'id', 'Archived item'));
    return noContent(reply);
  }));
  app.delete(`${W}/archive`, (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    // Purging Live's archive changes nothing anyone can see there, so it is allowed (8.9).
    // So is purging an archive while the model is read-only (15.19).
    await withModelWrites(tx, () => withLiveWrites(tx, () => model.purgeWholeArchive(tx, ctx, ws(req))));
    return noContent(reply);
  }));
  app.delete(`${W}/archive/:id`, (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    await withModelWrites(tx, () => withLiveWrites(tx, () => model.purgeArchive(tx, ctx, ws(req), param(req, 'id', 'Archived item'))));
    return noContent(reply);
  }));
  app.get(`${W}/relationships/:id/history`, (req) => inOrg(req, ACCESS.modelRead, async (tx) => {
    await model.getRelationship(tx, ws(req), param(req, 'id', 'Relationship'));
    return model.history(tx, ws(req), 'relationship', param(req, 'id', 'Relationship'));
  }));

  // ---- Initiatives and promotion (9.1 to 9.5, 9.11 to 9.13)

  app.get(`${W}/initiatives`, (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.listInitiatives(tx, ws(req))));
  app.get(`${W}/initiatives/:id/changes`, (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.initiativeChanges(tx, ws(req), param(req, 'id', 'Initiative'))));
  app.get(`${W}/initiatives/:id/promotions`, (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.listPromotions(tx, ws(req), param(req, 'id', 'Initiative'))));
  app.post(`${W}/initiatives/:id/promote`, (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) =>
    answerCreated(reply, await withModelWrites(tx, () => promotion.promote(tx, ctx, ws(req), param(req, 'id', 'Initiative'))))));
  app.get(`${W}/initiatives/:id/scope`, (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.initiativeScope(tx, ws(req), param(req, 'id', 'Initiative'))));
  app.post(`${W}/initiatives/:id/items`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await promotion.addInitiativeItems(tx, ctx, ws(req), param(req, 'id', 'Initiative'), initiativeItemsInput.parse(req.body)))));
  app.delete(`${W}/initiatives/:id/items/:item`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) => {
    await promotion.removeInitiativeItem(tx, ctx, ws(req), param(req, 'id', 'Initiative'), param(req, 'item', 'Scope item'));
    return noContent(reply);
  }));
  app.get(`${W}/unpromoted`, (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.unpromotedChanges(tx, ws(req))));
  // Narrowed by the catalogue's tree of types and relationships (4.10), whose choice is too long for an address.
  app.post(`${W}/unpromoted/query`, (req) => inOrg(req, ACCESS.modelRead, (tx) => promotion.unpromotedChanges(tx, ws(req), catalogueTypeFilter.parse(req.body ?? {}))));

  // ---- Diagrams

  const dId = (req: FastifyRequest) => param(req, 'id', 'Diagram');
  app.get(`${W}/diagrams`, (req) => inOrg(req, ACCESS.modelRead, (tx, ctx) => {
    const f = z.object({
      q: z.string().max(200).optional(), diagramTypeId: uuid.optional(), domainId: uuid.optional(), subjectObjectId: uuid.optional(), sort: z.enum(DIAGRAM_SORTS).default('name'),
      dir: z.enum(['asc', 'desc']).default('asc'), ...paging,
    }).parse(req.query);
    return diagrams.listDiagrams(tx, ws(req), ctx.userId, f);
  }));
  // The Diagrams page (3.16): a page of diagrams with how many match, narrowed by the catalogue's tree, whose choice is too long for an address.
  app.post(`${W}/diagrams/query`, (req) => inOrg(req, ACCESS.modelRead, (tx, ctx) => diagrams.queryDiagrams(tx, ws(req), ctx.userId, diagramQuery.parse(req.body ?? {}))));
  app.post(`${W}/diagrams`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await diagrams.createDiagram(tx, ctx, ws(req), diagramCreate.parse(req.body)))));
  app.get(`${W}/diagrams/:id`, (req) => inOrg(req, ACCESS.modelRead, (tx) => diagrams.loadDiagram(tx, ws(req), dId(req))));
  app.patch(`${W}/diagrams/:id`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) =>
    diagrams.updateDiagram(tx, ctx, ws(req), dId(req), diagramUpdate.parse(req.body))));
  app.delete(`${W}/diagrams/:id`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) => {
    await diagrams.deleteDiagram(tx, ctx, ws(req), dId(req));
    return noContent(reply);
  }));
  app.post(`${W}/diagrams/:id/ops`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) => {
    const batch = diagramOpBatch.parse(req.body);
    return diagrams.applyOps(tx, ctx, ws(req), dId(req), batch.ops, batch.batchId);
  }));
  app.post(`${W}/diagrams/:id/view`, (req, reply) => inOrg(req, ACCESS.modelRead, async (tx) => {
    await diagrams.recordView(tx, ws(req), dId(req));
    return noContent(reply);
  }));
  // What a subject diagram lacks, and the operations that update it from the model, which the client sends as one batch (3.34).
  app.get(`${W}/diagrams/:id/subject-update`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ scope: z.enum(['none', 'children', 'neighbours', 'everything']).default('none') }).parse(req.query);
    return diagrams.subjectPlan(tx, ws(req), dId(req), q.scope);
  }));
  app.get(`${W}/diagrams/:id/info`, (req) => inOrg(req, ACCESS.modelRead, (tx) => diagrams.getDiagramInfo(tx, ws(req), dId(req))));
  app.get(`${W}/diagrams/:id/related`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ objectId: uuid }).parse(req.query);
    return diagrams.relatedForDiagram(tx, ws(req), dId(req), q.objectId);
  }));
  app.get(`${W}/diagrams/:id/connector-options`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ sourceId: uuid, targetId: uuid }).parse(req.query);
    return diagrams.connectorOptions(tx, ws(req), dId(req), q.sourceId, q.targetId);
  }));
  app.get(`${W}/diagrams/:id/connector-ends`, (req) => inOrg(req, ACCESS.modelRead, (tx) =>
    diagrams.connectorEnds(tx, ws(req), dId(req), z.object({ objectId: uuid }).parse(req.query).objectId)));
  // Opens a diagram that exists already, or creates one (3.25).
  app.post(`${W}/diagrams/:id/explode`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) => {
    const b = z.object({ objectId: uuid, ask: z.boolean().optional(), excludeObjectTypeIds: excludedObjectTypes.optional() }).strict().parse(req.body);
    const result = await diagrams.explodeConnector(tx, ctx, ws(req), dId(req), b.objectId, b);
    return result.created ? answerCreated(reply, result) : result;
  }));
  app.get(`${W}/diagrams/:id/matrix`, (req) => inOrg(req, ACCESS.modelRead, (tx) => diagrams.matrixForDiagram(tx, ws(req), dId(req), matrixParams.parse(req.query))));
  // The same, with which parents are open, which can be too much for an address (3.42).
  app.post(`${W}/diagrams/:id/matrix`, (req) => inOrg(req, ACCESS.modelRead, (tx) => diagrams.matrixForDiagram(tx, ws(req), dId(req), matrixQuery.parse(req.body))));
  app.post(`${W}/diagrams/:id/matrix/cell`, (req) => inOrg(req, ACCESS.modelRead, (tx) => diagrams.matrixCellForDiagram(tx, ws(req), dId(req), matrixCellQuery.parse(req.body))));
  app.get(`${W}/diagrams/:id/export`, (req, reply) => inOrg(req, ACCESS.modelRead, async (tx) => {
    const { rows: [d] } = await tx.query(
      `SELECT d.*, t.name AS type_name FROM app.diagrams d JOIN app.diagram_types t ON t.id = d.diagram_type_id WHERE d.id = $1 AND d.workspace_id = $2`, [dId(req), ws(req)],
    );
    if (!d) throw notFound('Diagram');
    return reply.header('content-disposition', 'attachment; filename="diagram.json"').send(await exportsRepo.exportDiagram(tx, ws(req), d.id, d));
  }));
  app.post(`${W}/diagrams/:id/duplicate`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await diagrams.duplicateDiagram(tx, { ...ctx, route: 'duplicate' }, ws(req), dId(req)))));

  app.get('/api/orgs/:org/diagram-defaults', (req) => inOrg(req, ACCESS.modelRead, (tx) => diagrams.loadDefaults(tx)));
  app.patch('/api/orgs/:org/diagram-defaults', (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) =>
    diagrams.saveDefaults(tx, ctx, diagramSettings.partial().parse(req.body))));

  // ---- Exploring, organising and moving data

  app.get(`${W}/search`, (req) => inOrg(req, ACCESS.modelRead, async (tx) => {
    const q = z.object({ q: z.string().trim().min(1).max(200) }).parse(req.query);
    return explore.search(tx, await mm.loadMetamodel(tx), ws(req), q.q);
  }));
  app.get(`${W}/overview`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ domainId: uuid.optional() }).parse(req.query);
    return explore.overview(tx, ws(req), q.domainId);
  }));

  app.get(`${W}/domains`, (req) => inOrg(req, ACCESS.modelRead, (tx) => organise.listDomains(tx, ws(req))));
  app.post(`${W}/domains`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) =>
    answerCreated(reply, await organise.createDomain(tx, ctx, ws(req), domainName.parse(req.body).name))));
  app.patch(`${W}/domains/:id`, (req) => inOrg(req, ACCESS.modelWrite, (tx, ctx) =>
    organise.renameDomain(tx, ctx, ws(req), param(req, 'id', 'Domain'), domainName.parse(req.body).name)));
  app.delete(`${W}/domains/:id`, (req, reply) => inOrg(req, ACCESS.modelWrite, async (tx, ctx) => {
    await organise.deleteDomain(tx, ctx, ws(req), param(req, 'id', 'Domain'));
    return noContent(reply);
  }));

  app.get(`${W}/views`, (req) => inOrg(req, ACCESS.modelRead, (tx) => {
    const q = z.object({ kind: z.enum(['objects', 'relationships']) }).parse(req.query);
    return organise.listViews(tx, ws(req), q.kind);
  }));
  app.post(`${W}/views`, (req, reply) => inOrg(req, ACCESS.modelRead, async (tx, ctx) =>
    answerCreated(reply, await organise.createView(tx, ctx, ws(req), savedViewInput.parse(req.body)))));
  app.delete(`${W}/views/:id`, (req, reply) => inOrg(req, ACCESS.modelRead, async (tx, ctx) => {
    await organise.deleteView(tx, ctx, ws(req), param(req, 'id', 'View'));
    return noContent(reply);
  }));

  app.get(`${W}/export`, async (req, reply) => {
    const { ctx, name } = await inOrg(req, ACCESS.modelRead, async (tx, c) => {
      const { rows } = await tx.query('SELECT name FROM app.workspaces WHERE id = $1', [ws(req)]);
      if (!rows[0]) throw notFound('Workspace');
      return { ctx: c, name: rows[0].name as string };
    });
    return sendFile(reply, 'application/json; charset=utf-8', 'workspace.json', exportsRepo.exportWorkspace(pool, ctx, ws(req), name));
  });

  app.post(`${W}/imports`, { bodyLimit: MAX_UPLOAD, onRequest: importersOnly }, (req, reply) => inOrg(req, ACCESS.importWrite, async (tx, ctx) => {
    const q = z.object({ format: z.enum(['csv', 'json', 'yaml']), filename: z.string().max(300).default('import') }).parse(req.query);
    if (typeof req.body !== 'string' || req.body.length === 0) throw invalid('That file is empty');
    await model.assertWorkspace(tx, ws(req));
    await promotion.refuseIfLive(tx, ws(req));
    return answerCreated(reply, await imports.createJob(tx, ctx, ws(req), { filename: q.filename, format: q.format, content: req.body }));
  }));
  app.get(`${W}/imports`, (req) => inOrg(req, ACCESS.importWrite, (tx) => imports.listJobs(tx, ws(req))));
  app.get(`${W}/imports/:id`, (req) => inOrg(req, ACCESS.importWrite, (tx) => imports.getJob(tx, ws(req), param(req, 'id', 'Import'))));
  // Excluded ids are sent in full, and someone can untick most of a large workspace.
  app.post(`${W}/imports/:id/run`, { bodyLimit: 64 * 1024 * 1024, onRequest: importersOnly }, (req) => inOrg(req, ACCESS.importWrite, (tx) => imports.queueJob(tx, ws(req), param(req, 'id', 'Import'), req.body)));

  // ---- Importing from other systems

  // LeanIX is not there at all until an Administrator turns it on (12.8, 15.6).
  const LEANIX = '/api/orgs/:org/connectors/leanix';
  const lx = connectors.assertLeanixOn;
  app.put(`${LEANIX}/enabled`, (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) =>
    connectors.setLeanixEnabled(tx, ctx, z.object({ enabled: z.boolean() }).strict().parse(req.body).enabled)));
  app.get(LEANIX, (req) => inOrg(req, ACCESS.orgAdmin, async (tx) => { await lx(tx); return { settings: await connectors.getLeanixSettings(tx) }; }));
  app.put(LEANIX, (req) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => { await lx(tx); return connectors.saveLeanixSettings(tx, ctx, req.body); }));
  app.delete(LEANIX, (req, reply) => inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => {
    await lx(tx);
    await connectors.removeLeanixSettings(tx, ctx);
    return noContent(reply);
  }));
  // The transaction ends before the call out, so a slow LeanIX holds no database connection.
  app.post(`${LEANIX}/test`, async (req) => {
    const access = await inOrg(req, ACCESS.orgAdmin, async (tx, ctx) => { await lx(tx); return connectors.leanixAccess(tx, ctx); });
    return testLeanixConnection(access, deps.fetch);
  });
  app.get(`${W}/imports/leanix`, (req) => inOrg(req, ACCESS.importWrite, async (tx) => { await lx(tx); return connectors.leanixImportStatus(tx); }));
  app.post(`${W}/imports/leanix`, (req, reply) => inOrg(req, ACCESS.importWrite, async (tx, ctx) => {
    await lx(tx);
    await model.assertWorkspace(tx, ws(req));
    await promotion.refuseIfLive(tx, ws(req));
    return answerCreated(reply, await imports.createLeanixJob(tx, ctx, ws(req)));
  }));
  app.post(`${W}/imports/leanix/add-attributes`, (req) => inOrg(req, ACCESS.metamodelWrite, async (tx, ctx) => { await lx(tx); return connectors.addLeanixAttributes(tx, ctx); }));
  app.get(`${W}/imports/:id/leanix`, (req) => inOrg(req, ACCESS.importWrite, (tx) => imports.getLeanixPreview(tx, ws(req), param(req, 'id', 'Import'))));

  // ---- The announcement shown on signing in (15.10)

  app.get('/api/orgs/:org/announcement', (req) => inOrg(req, ACCESS.orgRead, (tx, ctx) => announcement.getAnnouncement(tx, ctx)));
  app.put('/api/orgs/:org/announcement', (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) =>
    announcement.setAnnouncement(tx, ctx, announcementInput.parse(req.body))));

  // ---- Share links (11.1, 11.2, 11.5, 11.6)

  // ---- A read-only model, where another system is its authority (15.19)

  app.get('/api/orgs/:org/read-only', (req) => inOrg(req, ACCESS.orgRead, async (tx, ctx) => ({ readOnly: await readOnly.modelReadOnly(tx, ctx.orgId) })));
  app.put('/api/orgs/:org/read-only', (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) =>
    readOnly.setModelReadOnly(tx, ctx, z.object({ readOnly: z.boolean() }).strict().parse(req.body).readOnly)));

  app.get('/api/orgs/:org/sharing', (req) => inOrg(req, ACCESS.orgRead, async (tx, ctx) => ({ enabled: await sharing.sharingEnabled(tx, ctx.orgId) })));
  app.put('/api/orgs/:org/sharing', (req) => inOrg(req, ACCESS.orgAdmin, (tx, ctx) =>
    sharing.setSharingEnabled(tx, ctx, z.object({ enabled: z.boolean() }).strict().parse(req.body).enabled)));
  app.get(`${W}/diagrams/:id/share-links`, (req) => inOrg(req, ACCESS.shareWrite, (tx) => sharing.listShareLinks(tx, ws(req), dId(req))));
  app.post(`${W}/diagrams/:id/share-links`, (req, reply) => inOrg(req, ACCESS.shareWrite, async (tx, ctx) => {
    if (!(await sharing.sharingEnabled(tx, ctx.orgId))) throw new AppError(409, 'sharing_disabled', 'An Administrator has turned share links off');
    return answerCreated(reply, await sharing.createShareLink(tx, ctx, ws(req), dId(req), shareLinkCreate.parse(req.body)));
  }));
  app.delete(`${W}/share-links/:id`, (req, reply) => inOrg(req, ACCESS.shareWrite, async (tx, ctx) => {
    await sharing.deleteShareLink(tx, ctx, ws(req), param(req, 'id', 'Share link'));
    return noContent(reply);
  }));

  /**
   * The read path for share-link viewers, who have no account and use no seat. The token names one
   * link, and every route here serves only the diagrams that link reaches, and only what drawing
   * them needs: never object details, lists or search.
   */
  async function inShare<T>(req: FastifyRequest, fn: (tx: Tx, link: sharing.ResolvedShare) => Promise<T>): Promise<T> {
    const link = await sharing.resolveShare(pool, String((req.params as { token?: string }).token ?? ''));
    if (!link) throw new AppError(404, 'not_found', 'This share link does not work. It may have been revoked, or sharing turned off');
    return withTx(pool, { orgId: link.orgId }, (tx) => fn(tx, link));
  }
  const S = '/api/share/:token';
  app.get(S, (req) => inShare(req, async (tx, link): Promise<ShareLanding> => {
    const { rows: [w] } = await tx.query('SELECT name FROM app.workspaces WHERE id = $1', [link.workspaceId]);
    return { diagramId: link.diagramId, limitToDiagram: link.limitToDiagram, view: link.view, workspaceName: w.name };
  }));
  app.get(`${S}/metamodel`, (req) => inShare(req, (tx) => mm.loadMetamodel(tx)));
  app.get(`${S}/w/diagrams/:id`, (req) => inShare(req, async (tx, link) => {
    await sharing.assertReachable(tx, link, dId(req));
    const full = await diagrams.loadDiagram(tx, link.workspaceId, dId(req));
    // Drilling down opens other diagrams, which a limited link cannot reach (11.2).
    return link.limitToDiagram ? { ...full, drill: [], parentDiagram: null } : full;
  }));
  app.get(`${S}/w/diagrams/:id/info`, (req) => inShare(req, async (tx, link) => {
    await sharing.assertReachable(tx, link, dId(req));
    return diagrams.getDiagramInfo(tx, link.workspaceId, dId(req));
  }));
  app.get(`${S}/w/diagrams/:id/matrix`, (req) => inShare(req, async (tx, link) => {
    await sharing.assertReachable(tx, link, dId(req));
    return diagrams.matrixForDiagram(tx, link.workspaceId, dId(req), matrixParams.parse(req.query));
  }));
  app.post(`${S}/w/diagrams/:id/matrix`, (req) => inShare(req, async (tx, link) => {
    await sharing.assertReachable(tx, link, dId(req));
    return diagrams.matrixForDiagram(tx, link.workspaceId, dId(req), matrixQuery.parse(req.body));
  }));
  app.post(`${S}/w/diagrams/:id/matrix/cell`, (req) => inShare(req, async (tx, link) => {
    await sharing.assertReachable(tx, link, dId(req));
    return diagrams.matrixCellForDiagram(tx, link.workspaceId, dId(req), matrixCellQuery.parse(req.body));
  }));
  // A catalogue diagram's rows (3.15): only its type, and only the columns it shows.
  app.post(`${S}/w/objects/query`, (req) => inShare(req, async (tx, link) => {
    const q = z.object({ objectTypeId: uuid, sort: z.string().max(110).default('name'), dir: z.enum(['asc', 'desc']).default('asc'), ...paging }).strict().parse(req.body);
    const columns = await sharing.catalogueTypeColumns(tx, link, q.objectTypeId);
    if (!columns) throw notFound('Catalogue');
    const sortable = q.sort === 'name' || q.sort === 'status' || columns.some((c) => q.sort === `attr:${c}`);
    const result = await explore.queryObjects(tx, await mm.loadMetamodel(tx), link.workspaceId, objectQuery.parse({ ...q, sort: sortable ? q.sort : 'name' }));
    return {
      ...result,
      items: result.items.map((o: { attributes: Record<string, unknown> }) => ({
        ...o, links: [], attributes: Object.fromEntries(Object.entries(o.attributes).filter(([k]) => columns.includes(k))),
      })),
    };
  }));
  // The canvas reports a view on opening. A share-link view is not counted, since it has no viewer.
  app.post(`${S}/w/diagrams/:id/view`, (_req, reply) => noContent(reply));

  // ---- Reviews against sources (14.5 to 14.25) and the AI connection (15.9)

  registerReviewRoutes(app, {
    pool, workerPool: deps.workerPool, inOrg, identify, isAgent, param, answerCreated, noContent,
    connectSource: deps.connectSource ?? connectSource, createMessage: deps.createMessage ?? defaultCreateMessage, listModels: deps.listModels ?? defaultListModels,
    signIn: { publicUrl: deps.publicUrl?.replace(/\/+$/, '') ?? null, ...(deps.signInFetch ? { fetch: deps.signInFetch } : {}) },
  });

  // ---- Live collaboration (N4): one socket per open diagram, registered after the plugin loads

  app.register(websocket, { options: { maxPayload: 64 * 1024 } });
  app.register(async (instance) => registerLive(instance, {
    pool,
    identify: async (token) => {
      const identity = await verifyToken(token);
      return {
        userId: await userIdOf(identity), name: identity.name, expiresAt: identity.expiresAt,
        // The socket refuses a password sign-in from a company domain, as every other route does (15.16).
        mayUse: (domains: readonly string[], roles: readonly Role[]) =>
          !deps.sso || !mustUseCompanySignIn({ email: identity.email, roles, throughCompany: throughCompany(identity), domains }),
      };
    },
  }));

  // ---- Events

  app.get('/api/orgs/:org/events', (req) => inOrg(req, ACCESS.eventsRead, async (tx) => {
    const f = z.object({ type: z.string().max(100).optional(), ...paging }).parse(req.query);
    const { rows } = await tx.query(
      `SELECT payload, published_at FROM app.events WHERE ($1::text IS NULL OR type = $1) ORDER BY seq DESC LIMIT $2 OFFSET $3`,
      [f.type ?? null, f.limit, f.offset],
    );
    return rows.map((r) => ({ ...r.payload, publishedAt: r.published_at }));
  }));

  return app;
}
