import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { SourceTool } from '@flow-ea/shared';
import { assertReachable, guardedFetch } from './net.js';

/**
 * What it takes to reach a source: its address, whether a private address is allowed (14.6), and where
 * to get an access token for it (14.26), asked for afresh when the source refuses the one it was given.
 * A source that needs no sign-in has none.
 */
export interface SourceAccess { url: string; allowPrivate: boolean; token?: AccessToken | undefined }
export type AccessToken = (fresh: boolean) => Promise<string>;

/** A tool as a source lists it, with what the model needs to call it. */
export interface McpTool extends SourceTool { inputSchema: Record<string, unknown> }

export interface SourceSession {
  tools(): Promise<McpTool[]>;
  /** Calls a tool and returns its text, cut to a size the model can take (14.23). */
  call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
  close(): Promise<void>;
}
export type ConnectSource = (access: SourceAccess) => Promise<SourceSession>;

/** The most of one tool result passed on, so that a large or hostile response cannot flood a run. */
export const MAX_TOOL_RESULT = 20_000;
const TOOL_TIMEOUT_MS = 60_000;

/** Only remote servers, over HTTP: a local (stdio) server would let an Administrator run commands here. */
export const connectSource: ConnectSource = async (access) => {
  const url = await assertReachable(access.url, access.allowPrivate);
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: withAccessToken(guardedFetch(access.allowPrivate), access.token),
    requestInit: { redirect: 'error' },
  });
  const client = new Client({ name: 'flow-ea-reviews', version: '1.0.0' });
  await client.connect(transport, { timeout: TOOL_TIMEOUT_MS });
  return {
    async tools() {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: TOOL_TIMEOUT_MS });
        for (const t of page.tools) {
          tools.push({
            name: t.name, description: (t.description ?? t.title ?? '').slice(0, 2000),
            readOnly: t.annotations?.readOnlyHint === true, inputSchema: t.inputSchema as Record<string, unknown>,
          });
        }
        cursor = page.nextCursor;
      } while (cursor && tools.length < 500);
      return tools;
    },
    async call(name, args) {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout: TOOL_TIMEOUT_MS });
      const parts = Array.isArray(r.content) ? r.content : [];
      const text = parts.map((p: { type: string; text?: string; resource?: { uri?: string; text?: string } }) =>
        p.type === 'text' ? p.text ?? '' : p.type === 'resource' ? `${p.resource?.uri ?? ''}\n${p.resource?.text ?? ''}` : `[${p.type} content omitted]`).join('\n');
      const structured = parts.length === 0 && 'structuredContent' in r && r.structuredContent ? JSON.stringify(r.structuredContent) : '';
      const all = text || structured;
      return { text: all.length > MAX_TOOL_RESULT ? `${all.slice(0, MAX_TOOL_RESULT)}\n[cut at ${MAX_TOOL_RESULT} characters]` : all, isError: r.isError === true };
    },
    close: () => client.close(),
  };
};

/** Sends the access token with every request, and on a refusal asks once for a fresh one and tries again. */
export function withAccessToken(base: typeof fetch, token: AccessToken | undefined): typeof fetch {
  if (!token) return base;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const send = async (fresh: boolean) => {
      const headers = new Headers(init?.headers);
      headers.set('authorization', `Bearer ${await token(fresh)}`);
      return base(input, { ...init, headers });
    };
    const first = await send(false);
    if (first.status !== 401) return first;
    await first.body?.cancel();
    return send(true);
  }) as typeof fetch;
}

/** Connects, lists the tools and disconnects: what testing a source does (14.6, 14.8). */
export async function listSourceTools(connect: ConnectSource, access: SourceAccess): Promise<McpTool[]> {
  const session = await connect(access);
  try {
    return await session.tools();
  } finally {
    await session.close().catch(() => undefined);
  }
}
