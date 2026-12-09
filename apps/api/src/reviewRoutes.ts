import { ACCESS, agentProposal, governanceFindingQuery, governanceProposal, governanceRunCreate, type AiModel, connectFinish, connectStart, findingAccept, findingCountsQuery, findingQuery, findingReject, isAdministrator, RUN_STEP_KINDS, type Role } from '@flow-ea/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { aiErrorMessage, listModels, messageClient, testAi, type AiEndpoint, type CreateMessage, type AiAccess } from './agent/ai.js';
import { listSourceTools, type ConnectSource, type SourceAccess } from './agent/mcp.js';
import { CLIENT_METADATA_PATH, clientMetadata } from './agent/oauth.js';
import type { Ctx } from './context.js';
import { withTx, type Db, type Tx } from './db.js';
import { AppError, conflict, notFound } from './errors.js';
import * as governance from './repo/governance.js';
import * as reviews from './repo/reviews.js';
import * as signIns from './repo/sourceSignIn.js';
import { accessToken, callbackUrl, finishConnect, startConnect, type InTx, type SignInDeps } from './sourceSignIn.js';
import type { Identity } from './app.js';

/**
 * Routes for reviews against sources (14.5 to 14.25) and the AI connection (15.9). People reach them
 * through inOrg like any other route. The agent worker has routes of its own under /api/agent, signed
 * in as a service account: it can claim runs, read what a run needs, propose findings and record its
 * trace, and nothing else (14.23).
 */
export interface ReviewRouteDeps {
  pool: Db;
  workerPool?: Db | undefined;
  inOrg: <T>(req: FastifyRequest, allowed: readonly Role[], fn: (tx: Tx, ctx: Ctx) => Promise<T>) => Promise<T>;
  identify: (req: FastifyRequest) => Promise<{ identity: Identity; userId: string }>;
  isAgent: (identity: Identity) => boolean;
  param: (req: FastifyRequest, name: string, what: string) => string;
  answerCreated: <T>(reply: FastifyReply, body: T) => T;
  noContent: (reply: FastifyReply) => null;
  connectSource: ConnectSource;
  createMessage: (ai: AiAccess) => CreateMessage;
  listModels: (ai: AiEndpoint) => Promise<AiModel[]>;
  signIn: SignInDeps;
}

const uuid = z.string().uuid();
const paging = { limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) };

export function registerReviewRoutes(app: FastifyInstance, d: ReviewRouteDeps) {
  const { inOrg, param, answerCreated, noContent } = d;
  const O = '/api/orgs/:org';
  const W = `${O}/workspaces/:ws`;
  const ws = (req: FastifyRequest) => param(req, 'ws', 'Workspace');
  const admin = ACCESS.reviewsAdmin;
  /** My own findings and runs, or everyone's, which only Administrators may ask for (14.16). */
  const whose = (ctx: Ctx, everyone: boolean | undefined): reviews.FindingOwner => {
    if (!everyone) return { ownerId: ctx.userId };
    if (!isAdministrator(ctx.roles)) throw new AppError(403, 'forbidden', 'Only an Administrator can see everyone\'s findings');
    return { everyone: true };
  };
  const everyoneParam = z.enum(['true', 'false']).optional().transform((v) => v === 'true');

  // ---- AI connection (15.9). The transaction ends before the call out, so a slow endpoint holds no connection.
  app.get(`${O}/ai`, (req) => inOrg(req, admin, async (tx) => ({ settings: await reviews.getAiSettings(tx) })));
  app.put(`${O}/ai`, (req) => inOrg(req, admin, (tx, ctx) => reviews.saveAiSettings(tx, ctx, req.body)));
  app.delete(`${O}/ai`, (req, reply) => inOrg(req, admin, async (tx, ctx) => { await reviews.removeAiSettings(tx, ctx); return noContent(reply); }));
  app.post(`${O}/ai/test`, async (req) => {
    const ai = await inOrg(req, admin, (tx, ctx) => reviews.aiAccess(tx, ctx.orgId));
    try {
      return await testAi(d.createMessage(ai), ai.model);
    } catch (e) {
      throw conflict(aiErrorMessage(e));
    }
  });
  // The models the endpoint offers, to choose from. An endpoint without a Models API leaves the model typed.
  app.post(`${O}/ai/models`, async (req) => {
    const endpoint = await inOrg(req, admin, (tx, ctx) => reviews.aiEndpointFor(tx, ctx.orgId, req.body));
    try {
      return { models: await d.listModels(endpoint) };
    } catch (e) {
      throw conflict(aiErrorMessage(e));
    }
  });

  // ---- Reviews on or off, and the monthly limit (14.5, 14.13). Everyone who can start a run sees whether reviews are on.
  app.get(`${O}/review-settings`, (req) => inOrg(req, ACCESS.aiRun, (tx) => reviews.getReviewSettings(tx)));
  app.put(`${O}/review-settings`, (req) => inOrg(req, admin, (tx, ctx) => reviews.saveReviewSettings(tx, ctx, req.body)));

  // ---- Sources (14.6 to 14.9, 14.12). Others who start runs see their names, to choose and filter by.
  app.get(`${O}/sources`, (req) => inOrg(req, ACCESS.aiRun, async (tx, ctx) => {
    const all = await reviews.listSources(tx);
    return isAdministrator(ctx.roles) ? all : all.map((s) => ({ id: s.id, name: s.name, status: s.status }));
  }));
  app.post(`${O}/sources`, (req, reply) => inOrg(req, admin, async (tx, ctx) => answerCreated(reply, await reviews.createSource(tx, ctx, req.body))));
  app.put(`${O}/sources/:id`, (req) => inOrg(req, admin, (tx, ctx) => reviews.updateSource(tx, ctx, param(req, 'id', 'Source'), req.body)));
  app.delete(`${O}/sources/:id`, (req, reply) => inOrg(req, admin, async (tx, ctx) => { await reviews.deleteSource(tx, ctx, param(req, 'id', 'Source')); return noContent(reply); }));
  app.put(`${O}/sources/:id/locators`, (req) => inOrg(req, admin, (tx, ctx) => reviews.saveLocators(tx, ctx, param(req, 'id', 'Source'), req.body)));
  // Testing connects from the API, only when an Administrator asks. Reviews connect from the agent worker.
  // It connects with the Administrator's own sign-in, or the organisation's (14.6). Not having connected is
  // answered as such, so that the page can offer to connect, and is not recorded as the source failing.
  app.post(`${O}/sources/:id/test`, async (req) => {
    const id = param(req, 'id', 'Source');
    const inTx: InTx = (fn) => inOrg(req, admin, fn);
    const { source, userId } = await inTx(async (tx, ctx) => ({ source: await signIns.signInSource(tx, ctx.orgId, id), userId: ctx.userId }));
    const access: SourceAccess = {
      url: source.url, allowPrivate: source.allowPrivate,
      token: source.signIn === 'none' ? undefined : async (fresh) => (await accessToken(inTx, d.signIn, id, userId, fresh)).token!,
    };
    let result: Parameters<typeof reviews.recordSourceTest>[2];
    try {
      result = { ok: true, tools: await listSourceTools(d.connectSource, access) };
    } catch (e) {
      const cause = notConnected(e);
      if (cause) throw cause;
      result = { ok: false, message: e instanceof AppError ? e.message : `${source.name} could not be reached: ${e instanceof Error ? e.message : 'unknown error'}` };
    }
    return inOrg(req, admin, (tx) => reviews.recordSourceTest(tx, id, result));
  });

  // ---- Connections (14.26): each person's own sign-in to the sources each person signs in to.
  app.get(`${O}/source-connections`, (req) => inOrg(req, ACCESS.aiRun, (tx, ctx) => signIns.myConnections(tx, ctx.userId)));
  app.post(`${O}/sources/:id/connect`, (req) => {
    const { returnTo } = connectStart.parse(req.body ?? {});
    return startConnect((fn) => inOrg(req, ACCESS.aiRun, fn), d.signIn, param(req, 'id', 'Source'), returnTo ?? null);
  });
  // The page sources send people back to posts here, with the state naming the organisation.
  app.post(`${O}/source-connections/finish`, (req) =>
    finishConnect((fn) => inOrg(req, ACCESS.aiRun, fn), d.signIn, connectFinish.parse(req.body ?? {})));
  app.delete(`${O}/sources/:id/connection`, (req, reply) => inOrg(req, ACCESS.aiRun, async (tx, ctx) => {
    await signIns.disconnect(tx, ctx, param(req, 'id', 'Source'));
    return noContent(reply);
  }));
  // The client metadata document, for sources that accept one in place of registering (14.6).
  app.get(CLIENT_METADATA_PATH, async () => {
    if (!d.signIn.publicUrl?.startsWith('https://')) throw notFound('Client metadata');
    return clientMetadata(callbackUrl(d.signIn.publicUrl), `${d.signIn.publicUrl}${CLIENT_METADATA_PATH}`);
  });
  app.get(`${O}/source-authorities`, (req) => inOrg(req, admin, (tx) => reviews.listAuthorities(tx)));
  app.put(`${O}/source-authorities`, (req) => inOrg(req, admin, (tx, ctx) => reviews.saveAuthority(tx, ctx, req.body)));

  // ---- Reviews (14.10, 14.11). Architects see them, to choose one to run.
  app.get(`${O}/reviews`, (req) => inOrg(req, ACCESS.findingsRead, (tx) => reviews.listReviews(tx)));
  app.post(`${O}/reviews`, (req, reply) => inOrg(req, admin, async (tx, ctx) => answerCreated(reply, await reviews.createReview(tx, ctx, req.body))));
  app.put(`${O}/reviews/:id`, (req) => inOrg(req, admin, (tx, ctx) => reviews.updateReview(tx, ctx, param(req, 'id', 'Review'), req.body)));
  app.delete(`${O}/reviews/:id`, (req, reply) => inOrg(req, admin, async (tx, ctx) => { await reviews.deleteReview(tx, ctx, param(req, 'id', 'Review')); return noContent(reply); }));

  // ---- Runs (14.10, 14.14, 14.15, 14.24). Only Administrators see a run's trace.
  app.post(`${W}/review-runs`, (req, reply) => inOrg(req, ACCESS.reviewsRun, async (tx, ctx) => answerCreated(reply, await reviews.createRun(tx, ctx, ws(req), req.body))));
  app.get(`${W}/review-runs/estimate`, (req) => inOrg(req, admin, (tx) => {
    const q = z.object({ reviewId: uuid, objectTypeId: uuid }).parse(req.query);
    return reviews.estimateRun(tx, ws(req), q.reviewId, q.objectTypeId);
  }));
  app.get(`${W}/review-runs`, (req) => inOrg(req, ACCESS.findingsRead, (tx, ctx) => {
    const q = z.object({ ...paging, everyone: everyoneParam }).parse(req.query);
    return reviews.listRuns(tx, ws(req), whose(ctx, q.everyone), q);
  }));
  /** A run in this workspace that is mine, or any run for an Administrator. */
  const runOf = async (tx: Tx, ctx: Ctx, req: FastifyRequest) => {
    const run = await reviews.getRun(tx, param(req, 'id', 'Review run'));
    if (run.governance || run.workspaceId !== ws(req) || (!isAdministrator(ctx.roles) && run.requestedBy?.id !== ctx.userId)) throw notFound('Review run');
    return run;
  };
  app.get(`${W}/review-runs/:id`, (req) => inOrg(req, ACCESS.findingsRead, async (tx, ctx) => {
    const run = await runOf(tx, ctx, req);
    if (!isAdministrator(ctx.roles) && !run.dryRun) return run;
    return reviews.runDetail(tx, run.id);
  }));
  app.post(`${W}/review-runs/:id/cancel`, (req) => inOrg(req, ACCESS.reviewsRun, async (tx, ctx) => {
    const run = await runOf(tx, ctx, req);
    return reviews.cancelRun(tx, run.id);
  }));

  // ---- Findings (14.16 to 14.22). Never on share links.
  app.get(`${W}/findings`, (req) => inOrg(req, ACCESS.findingsRead, (tx, ctx) => {
    const f = z.object({
      objectId: uuid.optional(), status: z.enum(['open', 'accepted', 'rejected', 'outdated', 'resolved']).optional(), sourceId: uuid.optional(),
      reviewId: uuid.optional(), kind: z.string().max(40).optional(), everyone: everyoneParam, ...paging,
    }).parse(req.query);
    return reviews.listFindings(tx, ws(req), whose(ctx, f.everyone), f);
  }));
  // With the catalogue's tree of types and relationships (4.1, 4.2), whose choice is too long for an address.
  app.post(`${W}/findings/query`, (req) => inOrg(req, ACCESS.findingsRead, (tx, ctx) => {
    const f = findingQuery.parse(req.body ?? {});
    return reviews.listFindings(tx, ws(req), whose(ctx, f.everyone), f);
  }));
  app.get(`${W}/findings/counts`, (req) => inOrg(req, ACCESS.findingsRead, (tx, ctx) =>
    reviews.findingCounts(tx, ws(req), whose(ctx, z.object({ everyone: everyoneParam }).parse(req.query).everyone))));
  app.post(`${W}/findings/counts`, (req) => inOrg(req, ACCESS.findingsRead, (tx, ctx) => {
    const { everyone, ...byObject } = findingCountsQuery.parse(req.body ?? {});
    return reviews.findingCounts(tx, ws(req), whose(ctx, everyone), byObject);
  }));
  app.post(`${W}/findings/:id/accept`, (req) => inOrg(req, ACCESS.reviewsRun, (tx, ctx) =>
    reviews.acceptFinding(tx, ctx, ws(req), param(req, 'id', 'Finding'), findingAccept.parse(req.body ?? {}))));
  app.post(`${W}/findings/:id/reject`, (req) => inOrg(req, ACCESS.reviewsRun, (tx, ctx) =>
    reviews.rejectFinding(tx, ctx, ws(req), param(req, 'id', 'Finding'), findingReject.parse(req.body ?? {}).reason)));

  // ---- Governance tasks (14.27 to 14.33), for people holding the governance role alone. Tasks, runs and findings are shared among them.
  const G = `${W}/governance`;
  const governs = ACCESS.governance;
  const taskId = (req: FastifyRequest) => param(req, 'id', 'Governance task');
  app.get(`${G}/tasks`, (req) => inOrg(req, governs, (tx) => governance.listTasks(tx, ws(req))));
  app.post(`${G}/tasks`, (req, reply) => inOrg(req, governs, async (tx, ctx) => answerCreated(reply, await governance.createTask(tx, ctx, ws(req), req.body))));
  app.get(`${G}/tasks/:id`, (req) => inOrg(req, governs, (tx) => governance.getTask(tx, ws(req), taskId(req))));
  app.put(`${G}/tasks/:id`, (req) => inOrg(req, governs, (tx, ctx) => governance.updateTask(tx, ctx, ws(req), taskId(req), req.body)));
  app.delete(`${G}/tasks/:id`, (req, reply) => inOrg(req, governs, async (tx, ctx) => { await governance.deleteTask(tx, ctx, ws(req), taskId(req)); return noContent(reply); }));
  app.get(`${G}/tasks/:id/estimate`, (req) => inOrg(req, governs, (tx) => governance.estimateTask(tx, ws(req), taskId(req))));
  app.post(`${G}/tasks/:id/run`, (req, reply) => inOrg(req, governs, async (tx, ctx) =>
    answerCreated(reply, await governance.runTask(tx, ctx, ws(req), taskId(req), governanceRunCreate.parse(req.body ?? {})))));
  app.get(`${G}/runs`, (req) => inOrg(req, governs, (tx) => governance.listRuns(tx, ws(req), z.object(paging).parse(req.query))));
  // With its trace, which whoever governs may see, since the findings it explains are theirs to decide.
  app.get(`${G}/runs/:id`, (req) => inOrg(req, governs, async (tx) => {
    const id = param(req, 'id', 'Governance run');
    await governance.assertRun(tx, ws(req), id);
    return reviews.runDetail(tx, id);
  }));
  app.post(`${G}/runs/:id/cancel`, (req) => inOrg(req, governs, async (tx) => {
    const id = param(req, 'id', 'Governance run');
    await governance.assertRun(tx, ws(req), id);
    return reviews.cancelRun(tx, id);
  }));
  app.post(`${G}/findings/query`, (req) => inOrg(req, governs, (tx) => governance.listFindings(tx, ws(req), governanceFindingQuery.parse(req.body ?? {}))));
  app.post(`${G}/findings/:id/accept`, (req) => inOrg(req, governs, (tx, ctx) =>
    governance.applyFinding(tx, ctx, ws(req), param(req, 'id', 'Finding'), findingAccept.parse(req.body ?? {}))));
  app.post(`${G}/findings/:id/reject`, (req) => inOrg(req, governs, (tx, ctx) =>
    governance.deleteFinding(tx, ctx, ws(req), param(req, 'id', 'Finding'), findingReject.parse(req.body ?? {}).reason)));

  // ---- The agent worker (14.23)

  /** Only the agent's service account, and only in an organisation with reviews on. Its runs must be running. */
  async function inAgentRun<T>(req: FastifyRequest, fn: (tx: Tx, ctx: Ctx, run: reviews.AgentRun) => Promise<T>): Promise<T> {
    const { identity, userId } = await d.identify(req);
    if (!d.isAgent(identity)) throw new AppError(403, 'forbidden', 'Only the agent worker can do this');
    const orgId = uuid.safeParse((req.params as { org?: string }).org);
    const runId = uuid.safeParse((req.params as { run?: string }).run);
    if (!orgId.success || !runId.success) throw notFound('Review run');
    return withTx(d.pool, { orgId: orgId.data, userId }, async (tx) => {
      const { rows: [o] } = await tx.query('SELECT reviews_enabled FROM app.organisations WHERE id = $1', [orgId.data]);
      if (!o?.reviews_enabled) throw notFound('Review run');
      const run = await reviews.agentRun(tx, runId.data);
      if (run.status !== 'running') throw new AppError(409, 'run_not_running', 'This run is no longer running');
      return fn(tx, { orgId: orgId.data, userId, roles: ['agent'], route: 'agent', correlationId: run.id }, run);
    });
  }
  const A = '/api/agent/orgs/:org/runs/:run';

  // Hands out the next queued run in any organisation.
  app.post('/api/agent/claim', async (req, reply) => {
    const { identity } = await d.identify(req);
    if (!d.isAgent(identity)) throw new AppError(403, 'forbidden', 'Only the agent worker can do this');
    if (!d.workerPool) throw new AppError(503, 'unavailable', 'This server cannot hand out review runs');
    const { rows: [r] } = await d.workerPool.query('SELECT run_id, run_org_id FROM app.claim_review_run()');
    return r?.run_id ? { runId: r.run_id, orgId: r.run_org_id } : noContent(reply);
  });
  app.get(A, (req) => inAgentRun(req, (tx, _ctx, run) => reviews.agentRunContext(tx, run)));
  app.get(`${A}/objects/:obj`, (req) => inAgentRun(req, (tx, _ctx, run) =>
    (run.governance ? governance : reviews).agentObjectContext(tx, run, param(req, 'obj', 'Object'))));
  app.get(`${A}/diagrams/:diagram`, (req) => inAgentRun(req, (tx, _ctx, run) => governance.agentDiagramContext(tx, run, param(req, 'diagram', 'Diagram'))));
  app.get(`${A}/other-diagrams/:diagram`, (req) => inAgentRun(req, (tx, _ctx, run) => governance.agentOtherDiagram(tx, run, param(req, 'diagram', 'Diagram'))));
  app.get(`${A}/other-objects/:obj`, (req) => inAgentRun(req, (tx, _ctx, run) => reviews.agentOtherObject(tx, run, param(req, 'obj', 'Object'))));
  app.get(`${A}/search`, (req) => inAgentRun(req, async (tx, _ctx, run) => {
    const q = z.object({ q: z.string().trim().min(1).max(200) }).parse(req.query).q;
    const { rows } = await tx.query(
      `SELECT o.id, o.name, t.name AS type FROM app.objects o JOIN app.object_types t ON t.id = o.object_type_id
       WHERE o.workspace_id = $1 AND o.name ILIKE '%' || replace(replace(replace($2, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'
       ORDER BY lower(o.name) = lower($2) DESC, lower(o.name) LIMIT 20`,
      [run.workspaceId, q],
    );
    return rows;
  }));
  // An access token for one of the run's sources: its requester's own, or the organisation's (14.14, 14.26).
  app.post(`${A}/sources/:source/token`, async (req) => {
    const sourceId = param(req, 'source', 'Source');
    const { fresh } = z.object({ fresh: z.boolean().default(false) }).strict().parse(req.body ?? {});
    const { run, ctx } = await inAgentRun(req, async (_tx, ctx, run) => ({ run, ctx }));
    if (!run.definition.sourceIds.includes(sourceId)) throw notFound('Source');
    const inTx: InTx = (fn) => withTx(d.pool, { orgId: ctx.orgId, userId: ctx.userId }, (tx) => fn(tx, ctx));
    return accessToken(inTx, d.signIn, sourceId, run.requestedBy, fresh);
  });
  app.post(`${A}/findings`, (req) => inAgentRun(req, (tx, ctx, run) => {
    if (run.governance) {
      const { proposal, ...item } = z.object({ objectId: uuid.optional(), diagramId: uuid.optional(), proposal: governanceProposal }).strict().parse(req.body);
      return governance.proposeFinding(tx, ctx, run, item, proposal);
    }
    const body = z.object({ objectId: uuid, proposal: agentProposal }).strict().parse(req.body);
    return reviews.proposeFinding(tx, ctx, run, body.objectId, body.proposal);
  }));
  app.post(`${A}/steps`, (req) => inAgentRun(req, (tx, _ctx, run) => reviews.recordSteps(tx, run, z.object({
    steps: z.array(z.object({
      kind: z.enum(RUN_STEP_KINDS), objectId: uuid.nullish(), diagramId: uuid.nullish(), sourceName: z.string().max(200).nullish(), detail: z.record(z.unknown()).optional(),
    }).strict()).max(200),
    usage: z.object({ input: z.number().int().min(0), output: z.number().int().min(0) }).strict().optional(),
    sources: z.array(z.object({ id: uuid, ok: z.boolean(), message: z.string().max(1000).optional() }).strict()).max(50).optional(),
  }).strict().parse(req.body))));
  const doneBody = z.object({ located: z.boolean(), consultedSourceIds: z.array(uuid).max(50), completed: z.boolean().default(false) }).strict();
  app.post(`${A}/objects/:obj/done`, (req) => inAgentRun(req, async (tx, ctx, run) => {
    const objectId = param(req, 'obj', 'Object');
    const body = doneBody.parse(req.body);
    if (run.governance) await governance.itemDone(tx, ctx, run, { objectId }, body);
    else await reviews.objectDone(tx, ctx, run, objectId, body);
    return { ok: true };
  }));
  app.post(`${A}/diagrams/:diagram/done`, (req) => inAgentRun(req, async (tx, ctx, run) => {
    await governance.itemDone(tx, ctx, run, { diagramId: param(req, 'diagram', 'Diagram') }, doneBody.parse(req.body));
    return { ok: true };
  }));
  app.post(`${A}/finish`, (req) => inAgentRun(req, async (tx, _ctx, run) => {
    await reviews.finishRun(tx, run, z.object({
      status: z.enum(['done', 'failed']), error: z.string().max(2000).nullish(), unreachableSources: z.array(z.string().max(200)).max(50).optional(),
    }).strict().parse(req.body));
    return { ok: true };
  }));
}

export const defaultCreateMessage = (ai: AiAccess) => messageClient(ai);
export const defaultListModels = (ai: AiEndpoint) => listModels(ai);

/** A refusal for want of a connection, however the MCP client wrapped it. */
function notConnected(e: unknown): AppError | null {
  for (let x: unknown = e, i = 0; x && i < 5; x = (x as { cause?: unknown }).cause, i++) {
    if (x instanceof AppError && x.code === 'not_connected') return x;
  }
  return null;
}
