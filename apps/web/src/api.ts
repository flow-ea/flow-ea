import type { FieldError, UnconnectedSource } from '@flow-ea/shared';
import { keycloak } from './auth';
import { shareMode } from './shareMode';
import { tr } from './i18n';

export class ApiError extends Error {
  /** The diagram a refusal names, such as the one that already has a subject (3.33), so the page can offer to open it. */
  diagramId?: string;
  /** The API's own name for the refusal, such as not_connected. */
  code?: string;
  /** The sources a review needs that I have not connected to (14.14). */
  sources?: UnconnectedSource[];
  constructor(readonly status: number, message: string, readonly fields: FieldError[] = []) {
    super(message);
  }
}

type Options = { route?: 'ui' | 'canvas' };

/** A fresh token, or none on a share link, whose requests need no sign-in. */
export async function currentToken(): Promise<string | null> {
  if (shareMode.token) return null;
  await keycloak.updateToken(30).catch(() => keycloak.login());
  return keycloak.token ?? null;
}

async function request(method: string, url: string, body?: unknown, options: Options = {}): Promise<Response> {
  const token = await currentToken();
  const res = await fetch(`/api${url}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'x-flow-ea-route': options.route ?? 'ui',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({ message: tr('Something went wrong') }));
    throw Object.assign(
      new ApiError(res.status, e.message ?? tr('Something went wrong'), e.fields ?? []),
      typeof e.diagramId === 'string' ? { diagramId: e.diagramId } : {},
      typeof e.error === 'string' ? { code: e.error } : {},
      Array.isArray(e.sources) ? { sources: e.sources } : {},
    );
  }
  return res;
}

/** Saves a response as a file. Requests carry a token, so a plain link cannot do this. */
async function saveResponse(res: Response, filename: string) {
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export const saveBlob = (blob: Blob, filename: string) => saveResponse(new Response(blob), filename);

export const api = {
  get: async <T,>(url: string): Promise<T> => (await request('GET', url)).json(),
  text: async (url: string): Promise<string> => (await request('GET', url)).text(),
  post: async <T,>(url: string, body: unknown = {}, options?: Options): Promise<T> => {
    const res = await request('POST', url, body, options);
    return (res.status === 204 ? undefined : await res.json()) as T;
  },
  patch: async <T,>(url: string, body: unknown, options?: Options): Promise<T> => (await request('PATCH', url, body, options)).json(),
  put: async <T,>(url: string, body: unknown): Promise<T> => (await request('PUT', url, body)).json(),
  del: async <T = void,>(url: string, body?: unknown): Promise<T> => {
    const res = await request('DELETE', url, body);
    return (res.status === 204 ? undefined : await res.json()) as T;
  },
  download: async (url: string, filename: string): Promise<void> => saveResponse(await request('GET', url), filename),
  /** Sends a file as it stands, so that a large import is not turned into JSON first. */
  upload: async <T,>(url: string, file: Blob): Promise<T> => {
    await keycloak.updateToken(30).catch(() => keycloak.login());
    const res = await fetch(`/api${url}`, { method: 'POST', headers: { authorization: `Bearer ${keycloak.token}`, 'content-type': 'text/plain' }, body: file });
    if (!res.ok) {
      const e = await res.json().catch(() => ({ message: tr('That file could not be uploaded') }));
      throw new ApiError(res.status, e.message ?? tr('That file could not be uploaded'), e.fields ?? []);
    }
    return res.json();
  },
};
