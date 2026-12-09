import type Anthropic from '@anthropic-ai/sdk';
import { costOf, type Metamodel, type ReviewDefinition, type SignIn } from '@flow-ea/shared';
import { aiErrorMessage, messageClient, type AiAccess, type CreateMessage } from './ai.js';
import { connectSource as defaultConnect, type ConnectSource, type McpTool, type SourceSession } from './mcp.js';
import {
  governancePrompt, governanceTools, governedDiagramMessage, governedObjectMessage, MODEL_TOOLS, systemPrompt, taskMessage,
  type DiagramContext, type GovernedObjectContext, type ObjectContext,
} from './prompt.js';

/**
 * The agent worker (14.13 to 14.15, 14.23). It runs as its own container from the API's image, and is
 * a client of the API like the web app: it signs in as a service account, holds no database
 * credentials, and can only claim runs, read what they need, propose findings and record a trace.
 * Sources and the model are reached from here, between calls to the API, never inside a transaction.
 */

export interface AgentApi {
  request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: T }>;
}

/** Signs in with the client credentials grant, and keeps the token until shortly before it expires. */
export function agentApi(o: { apiUrl: string; tokenUrl: string; clientId: string; clientSecret: string; fetch?: typeof fetch }): AgentApi {
  const f = o.fetch ?? fetch;
  let token: { value: string; until: number } | null = null;
  const bearer = async () => {
    if (token && token.until > Date.now()) return token.value;
    const res = await f(o.tokenUrl, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: o.clientId, client_secret: o.clientSecret }),
    });
    if (!res.ok) throw new Error(`Signing in as ${o.clientId} failed with ${res.status}`);
    const t = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: t.access_token, until: Date.now() + Math.max(10, t.expires_in - 30) * 1000 };
    return token.value;
  };
  return {
    async request(method, path, body) {
      const res = await f(`${o.apiUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${await bearer()}`, 'x-flow-ea-route': 'agent', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : undefined) as never };
    },
  };
}

interface RunContext {
  run: { id: string; workspaceId: string; reviewName: string; dryRun: boolean; definition: ReviewDefinition; objectIds: string[]; governance: boolean; diagramIds: string[] };
  ai: AiAccess;
  sources: { id: string; name: string; url: string; signIn: SignIn; allowPrivate: boolean; guidance: string; allowedTools: string[]; paused: boolean }[];
  metamodel: Metamodel;
}

export interface WorkerDeps {
  api: AgentApi;
  connect?: ConnectSource;
  createMessage?: (ai: AiAccess) => CreateMessage;
  log?: (message: string, extra?: unknown) => void;
}

/** The most turns one object's review may take, whatever its budget, so a confused model cannot loop for ever. */
const MAX_TURNS = 40;
const MAX_TOKENS = 16000;

class Stop extends Error {}

/** The API's answer once a run is cancelled, stopped or finished: the worker stops quietly. */
const stopped = (r: { status: number; body: unknown }) => r.status === 409 && (r.body as { error?: string } | undefined)?.error === 'run_not_running';

const ok = <T>(r: { status: number; body: T }, what: string): T => {
  if (stopped(r)) throw new Stop('The run is no longer running');
  if (r.status >= 400) throw new Error(`${what}: ${(r.body as { message?: string } | undefined)?.message ?? `failed with ${r.status}`}`);
  return r.body;
};

/** Claims and works through runs until there are none. Returns how many it worked on. */
export async function workQueue(deps: WorkerDeps): Promise<number> {
  let done = 0;
  for (;;) {
    const claimed = await deps.api.request<{ runId: string; orgId: string } | undefined>('POST', '/api/agent/claim', {});
    if (claimed.status === 204 || !claimed.body) return done;
    ok(claimed, 'Claiming a run');
    await processRun(deps, claimed.body.orgId, claimed.body.runId);
    done++;
  }
}

/** A source's tool, under a name the model can use: its prefix, then the tool's own name. */
interface ToolRoute { sourceId: string; sourceName: string; tool: string; session: SourceSession }

export async function processRun(deps: WorkerDeps, orgId: string, runId: string): Promise<void> {
  const base = `/api/agent/orgs/${orgId}/runs/${runId}`;
  const api = deps.api;
  const log = deps.log ?? (() => undefined);
  const sessions: SourceSession[] = [];
  const unreachable: string[] = [];
  try {
    const ctx = ok(await api.request<RunContext>('GET', base), 'Reading the run');
    const create = (deps.createMessage ?? ((ai: AiAccess) => messageClient(ai)))(ctx.ai);
    const connect = deps.connect ?? defaultConnect;

    // Each source still there and not paused is connected once for the whole run.
    const tools: Anthropic.Beta.BetaTool[] = [];
    const routes = new Map<string, ToolRoute>();
    const live: { id: string; name: string; guidance: string; toolPrefix: string }[] = [];
    const statuses: { id: string; ok: boolean; message?: string }[] = [];
    for (const [i, s] of ctx.sources.entries()) {
      if (s.paused) continue;
      try {
        // The API hands out access tokens, renewing them as needed, and never the refresh token (14.26).
        const token = s.signIn === 'none' ? undefined : async (fresh: boolean) => {
          const r = await api.request<{ token: string; message?: string }>('POST', `${base}/sources/${s.id}/token`, { fresh });
          return ok(r, `Signing in to ${s.name}`).token;
        };
        const session = await connect({ url: s.url, allowPrivate: s.allowPrivate, token });
        sessions.push(session);
        const prefix = `s${i + 1}_`;
        const listed: McpTool[] = await session.tools();
        for (const t of listed.filter((x) => s.allowedTools.includes(x.name))) {
          let name = `${prefix}${t.name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
          while (routes.has(name)) name = `${name.slice(0, 60)}_${routes.size}`;
          routes.set(name, { sourceId: s.id, sourceName: s.name, tool: t.name, session });
          tools.push({ name, description: `[${s.name}] ${t.description}`.slice(0, 4000), input_schema: { type: 'object', ...t.inputSchema } as Anthropic.Beta.BetaTool.InputSchema });
        }
        live.push({ id: s.id, name: s.name, guidance: s.guidance, toolPrefix: prefix });
        statuses.push({ id: s.id, ok: true });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        unreachable.push(s.name);
        statuses.push({ id: s.id, ok: false, message: message.slice(0, 1000) });
        log(`source ${s.name} could not be reached`, message);
      }
    }
    await api.request('POST', `${base}/steps`, {
      steps: [{ kind: 'note', detail: {
        sources: live.map((s) => s.name), unreachable, tools: [...routes.keys()],
        // Whose access read each source (14.24): the run's requester, or the organisation.
        access: Object.fromEntries(ctx.sources.filter((s) => live.some((l) => l.id === s.id)).map((s) => [s.name, s.signIn])),
      } }],
      sources: statuses,
    });
    // A review is nothing without a source. A governance task given none works from the model alone (14.29).
    if (live.length === 0 && (!ctx.run.governance || ctx.sources.some((s) => !s.paused))) {
      await api.request('POST', `${base}/finish`, { status: 'failed', error: 'No source could be reached', unreachableSources: unreachable });
      return;
    }

    const items: Item[] = [...ctx.run.objectIds.map((id) => ({ on: 'object' as const, id })), ...ctx.run.diagramIds.map((id) => ({ on: 'diagram' as const, id }))];
    for (const item of items) {
      const outcome = await reviewItem({ api, base, ctx, create, item, tools, routes, live, log });
      const r = await api.request('POST', `${base}/${item.on}s/${item.id}/done`, { located: outcome.located, consultedSourceIds: [...outcome.consulted], completed: outcome.completed });
      if (stopped(r)) return;
      ok(r, `Finishing ${item.on === 'object' ? 'an object' : 'a diagram'}`);
      if (outcome.stop) return;
    }
    await api.request('POST', `${base}/finish`, { status: 'done', unreachableSources: unreachable });
  } catch (e) {
    if (e instanceof Stop) return;
    log('review run failed', e);
    await api.request('POST', `${base}/finish`, { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 2000), unreachableSources: unreachable }).catch(() => undefined);
  } finally {
    await Promise.all(sessions.map((s) => s.close().catch(() => undefined)));
  }
}

/** Cache reads cost a tenth of input, and writes a quarter more, which the cost of a run reflects. */
const inputTokensOf = (u: Anthropic.Beta.BetaUsage) =>
  Math.round(u.input_tokens + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1);

/** What a run works through: objects, or the diagrams a governance task checks. */
interface Item { on: 'object' | 'diagram'; id: string }

interface Task { name: string; system: string; message: string; tools: Anthropic.Beta.BetaTool[] }

/**
 * What the model is told about one item, and the tools it has besides the sources'. Null for an item a long
 * governance run reaches after someone has deleted it.
 */
async function taskFor(a: { api: AgentApi; base: string; ctx: RunContext; item: Item; live: { id: string; name: string; guidance: string; toolPrefix: string }[] }): Promise<Task | null> {
  const { ctx, item } = a;
  const { definition, governance } = ctx.run;
  const sources = a.live.map((s) => ({ ...s, located: '' }));
  const answer = await a.api.request<unknown>('GET', `${a.base}/${item.on}s/${item.id}`);
  if (governance && answer.status === 404) return null;
  const body = ok(answer, `Reading the ${item.on}`);
  if (item.on === 'diagram') {
    const c = body as DiagramContext;
    return { name: c.diagram.name, system: governancePrompt(ctx.metamodel, 'diagram', null, sources, definition), message: governedDiagramMessage(c), tools: governanceTools('diagram', sources.length > 0) as Anthropic.Beta.BetaTool[] };
  }
  const c = body as ObjectContext & { object: { typeId: string } };
  if (!governance) return { name: c.object.name, system: systemPrompt(ctx.metamodel, c.object.typeId, sources, definition), message: taskMessage(c, a.live), tools: MODEL_TOOLS };
  return {
    name: c.object.name, system: governancePrompt(ctx.metamodel, 'object', c.object.typeId, sources, definition),
    message: governedObjectMessage(c as GovernedObjectContext & typeof c, a.live), tools: governanceTools('object', sources.length > 0) as Anthropic.Beta.BetaTool[],
  };
}

async function reviewItem(a: {
  api: AgentApi; base: string; ctx: RunContext; create: CreateMessage; item: Item;
  tools: Anthropic.Beta.BetaTool[]; routes: Map<string, ToolRoute>; live: { id: string; name: string; guidance: string; toolPrefix: string }[];
  log: (m: string, e?: unknown) => void;
}): Promise<{ located: boolean; consulted: Set<string>; completed: boolean; stop: boolean }> {
  const { api, base, ctx, item } = a;
  const about = item.on === 'object' ? { objectId: item.id } : { diagramId: item.id };
  const consulted = new Set<string>();
  const task = await taskFor(a);
  if (!task) return { located: false, consulted, completed: false, stop: false };
  const { system } = task;
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: task.message }];
  const tools = [...a.tools, ...task.tools];
  let spent = 0;
  let located: boolean | null = null;
  // Whether the model finished the object itself, rather than being stopped by its budget, a refusal or the turn limit.
  let completed = false;
  const step = (kind: string, detail: Record<string, unknown>, sourceName?: string) => ({ kind, ...about, sourceName: sourceName ?? null, detail });
  const post = async (steps: ReturnType<typeof step>[], usage?: { input: number; output: number }) => {
    const r = ok(await api.request<{ stop: boolean; reason: string | null }>('POST', `${base}/steps`, { steps, ...(usage ? { usage } : {}) }), 'Recording the trace');
    return r;
  };
  await post([step('object', { name: task.name, started: true })]);

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await a.create({
        model: ctx.ai.model, max_tokens: MAX_TOKENS, output_config: { effort: 'medium' },
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools, messages,
      });
    } catch (e) {
      await post([step('error', { message: aiErrorMessage(e) })]);
      return { located: located ?? consulted.size > 0, consulted, completed, stop: false };
    }
    const usage = { input: inputTokensOf(response.usage), output: response.usage.output_tokens };
    spent += costOf(usage, ctx.ai);
    const said = response.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n').slice(0, 2000);
    const flags = await post([step('model', { turn, stopReason: response.stop_reason, ...(said ? { text: said } : {}), tokens: usage })], usage);
    if (flags.stop) return { located: located ?? consulted.size > 0, consulted, completed, stop: true };
    messages.push({ role: 'assistant', content: response.content });

    if (response.stop_reason === 'refusal') {
      await post([step('error', { message: `The model declined to review this ${item.on}` })]);
      break;
    }
    if (response.stop_reason === 'pause_turn') continue;
    if (response.stop_reason !== 'tool_use') break;

    const calls = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    let finished = false;
    const results = await Promise.all(calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
      const input = (call.input ?? {}) as Record<string, unknown>;
      const answer = (content: string, isError = false): Anthropic.Beta.BetaToolResultBlockParam => ({ type: 'tool_result', tool_use_id: call.id, content, ...(isError ? { is_error: true } : {}) });
      const route = a.routes.get(call.name);
      if (route) {
        try {
          const r = await route.session.call(route.tool, input);
          if (!r.isError) consulted.add(route.sourceId);
          await post([step('tool', { tool: route.tool, arguments: JSON.stringify(input).slice(0, 1000), isError: r.isError, characters: r.text.length }, route.sourceName)]);
          return answer(r.text || '(no content)', r.isError);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          await post([step('error', { tool: route.tool, message: message.slice(0, 1000) }, route.sourceName)]);
          return answer(`The tool failed: ${message}`, true);
        }
      }
      switch (call.name) {
        case 'search_model': {
          const r = await api.request<unknown>('GET', `${base}/search?q=${encodeURIComponent(String(input.text ?? '').slice(0, 200))}`);
          return r.status === 200 ? answer(JSON.stringify(r.body)) : answer('The search failed. Give a word or two of the name', true);
        }
        case 'get_object': {
          const r = await api.request<unknown>('GET', `${base}/other-objects/${encodeURIComponent(String(input.id ?? ''))}`);
          return r.status === 200 ? answer(JSON.stringify(r.body)) : answer('There is no object with that id in this workspace', true);
        }
        case 'propose_finding': {
          const r = await api.request<{ outcome?: string; message?: string; fields?: { field: string; message: string }[] }>('POST', `${base}/findings`, { ...about, proposal: input });
          if (r.status === 200) return answer(`${r.body.outcome}: ${r.body.message}`, r.body.outcome === 'refused');
          if (stopped(r)) throw new Stop('The run is no longer running');
          return answer(`Refused: ${r.body?.fields?.map((f) => `${f.field} ${f.message}`).join('; ') || r.body?.message || 'not a valid finding'}`, true);
        }
        case 'get_diagram': {
          const r = await api.request<unknown>('GET', `${base}/other-diagrams/${encodeURIComponent(String(input.id ?? ''))}`);
          return r.status === 200 ? answer(JSON.stringify(r.body)) : answer('There is no diagram with that id in this workspace', true);
        }
        case 'finish_check':
        case 'finish_object':
          finished = true;
          completed = true;
          located = input.located === true;
          if (typeof input.note === 'string' && input.note) await post([step('note', { note: input.note.slice(0, 2000) })]);
          return answer('Finished.');
        default:
          return answer(`There is no tool ${call.name}`, true);
      }
    }));
    messages.push({ role: 'user', content: results });
    if (finished) break;
    if (spent >= ctx.run.definition.budget) {
      await post([step('note', { note: `Stopped at this ${item.on}'s budget of $${ctx.run.definition.budget.toFixed(2)}` })]);
      break;
    }
  }
  return { located: located ?? consulted.size > 0, consulted, completed, stop: false };
}

/** Polls for runs, as the agent-worker container's main loop. */
export function startAgentWorker(deps: WorkerDeps, intervalMs = 5000) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const tick = async () => {
    try {
      await workQueue(deps);
    } catch (e) {
      deps.log?.('claiming a review run failed, and will retry', e);
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
