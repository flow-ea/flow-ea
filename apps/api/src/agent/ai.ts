import Anthropic from '@anthropic-ai/sdk';
import { ANTHROPIC_URL, type AiAuthStyle, type AiModel } from '@flow-ea/shared';

/** The AI connection an organisation set (15.9), with its key. Only the API and the agent worker hold it. */
export interface AiAccess { url: string; model: string; token: string; authStyle: AiAuthStyle; inputPrice: number; outputPrice: number }

/** The one call the agent makes. Tests replace it with a script, so no test reaches a model. */
export type CreateMessage = (params: Anthropic.Beta.MessageCreateParamsNonStreaming) => Promise<Anthropic.Beta.BetaMessage>;

const isAnthropic = (url: string) => url.replace(/\/+$/, '') === ANTHROPIC_URL;

/**
 * One provider, Anthropic's Messages API, at whatever address the organisation set, so a gateway or a
 * third party's host works too. The SDK sends a key as a bearer token, as Anthropic now expects; for a
 * gateway that still wants an x-api-key header, that header is sent instead.
 * Server-side fallbacks after a refusal are asked for only from Anthropic itself, since a gateway may
 * reject the beta.
 */
export function messageClient(ai: AiAccess, fetchImpl?: typeof fetch): CreateMessage {
  const client = clientFor(ai, fetchImpl);
  const fallbacks = isAnthropic(ai.url);
  return (params) => client.beta.messages.create({
    ...params,
    ...(fallbacks ? { betas: [...(params.betas ?? []), 'server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
  });
}

/** What the API needs to reach the endpoint, without the model or prices. */
export type AiEndpoint = Pick<AiAccess, 'url' | 'token' | 'authStyle'>;

function clientFor(ai: AiEndpoint, fetchImpl?: typeof fetch) {
  return new Anthropic({
    baseURL: ai.url.replace(/\/+$/, ''),
    apiKey: ai.authStyle === 'bearer' ? ai.token : null,
    authToken: null,
    ...(ai.authStyle === 'x-api-key' ? { defaultHeaders: { 'x-api-key': ai.token } } : {}),
    maxRetries: 2,
    timeout: 10 * 60 * 1000,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

/** Enough for a long list from a gateway, and no more. */
const MAX_MODELS = 500;

/**
 * The models the endpoint offers, through its Models API, so an Administrator can choose one (15.9).
 * Anthropic's API offers it; a gateway or host may not, and then the model is typed instead.
 */
export async function listModels(ai: AiEndpoint, fetchImpl?: typeof fetch): Promise<AiModel[]> {
  const client = clientFor(ai, fetchImpl);
  const models: AiModel[] = [];
  for await (const m of client.models.list({ limit: 100 }, { timeout: 30_000 })) {
    models.push({ id: m.id, name: m.display_name || m.id });
    if (models.length >= MAX_MODELS) break;
  }
  return models;
}

/** Sends one short message, so an Administrator knows the address, key and model work (15.9). */
export async function testAi(create: CreateMessage, model: string): Promise<{ model: string }> {
  const r = await create({
    model, max_tokens: 2048, output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'Reply with the single word: connected' }],
  });
  return { model: r.model };
}

/** A readable reason for a failed call, without echoing the key. */
export function aiErrorMessage(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'The AI endpoint refused the key or token';
  if (e instanceof Anthropic.PermissionDeniedError) return 'The key or token is not allowed to use this model';
  if (e instanceof Anthropic.NotFoundError) return 'The AI endpoint does not know this model, or the address is wrong';
  if (e instanceof Anthropic.RateLimitError) return 'The AI endpoint is limiting requests. Try again later';
  if (e instanceof Anthropic.BadRequestError) return `The AI endpoint refused the request: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return 'The AI endpoint could not be reached';
  if (e instanceof Anthropic.APIError) return `The AI endpoint answered with an error (${e.status ?? 'no status'})`;
  return e instanceof Error ? e.message : 'The AI endpoint could not be used';
}
