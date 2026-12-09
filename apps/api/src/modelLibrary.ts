import { readLibraryIndex, type LibraryFile, type LibraryIndexEntry, type LibraryModel } from '@flow-ea/shared';
import { AppError, notFound } from './errors.js';

/**
 * Reads ready-made metamodels from a library such as flow-ea/flow-models (1.26). Its address is the
 * deployment's FLOW_EA_MODELS_URL, never one a person gives, and only files that the library's index
 * names are read. Routes call it between transactions, never inside one.
 */
export interface ModelLibrary {
  list(): Promise<LibraryModel[]>;
  file(name: string): Promise<LibraryFile>;
}

const INDEX_LIMIT = 1024 * 1024;
const FILE_LIMIT = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
/** How long a read index is kept, so that a page of Administrators does not ask GitHub on every load. */
export const INDEX_CACHE_MS = 5 * 60 * 1000;

const unreachable = (detail: string) => new AppError(502, 'model_library_unreachable', `The model library could not be read: ${detail}. You can still import a file`);

export function modelLibrary(baseUrl: string, fetchFn: typeof fetch = fetch, now: () => number = Date.now): ModelLibrary {
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  if (base.protocol !== 'https:' && base.protocol !== 'http:') throw new Error('FLOW_EA_MODELS_URL must be an http or https address');
  let cached: { at: number; entries: LibraryIndexEntry[] } | null = null;

  const read = async (path: string, limit: number): Promise<string> => {
    const url = new URL(path, base);
    if (!url.href.startsWith(base.href)) throw unreachable(`${path} is outside the library`);
    let res: Response;
    try {
      res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json, application/yaml, text/plain' } });
    } catch (e) {
      throw unreachable((e as Error).name === 'TimeoutError' ? 'it took too long to answer' : 'it could not be reached');
    }
    if (!res.ok) throw unreachable(`it answered ${res.status} for ${path}`);
    if (Number(res.headers.get('content-length') ?? 0) > limit) throw unreachable(`${path} is too large`);
    // Read with a limit, since a server may leave out or misstate the length.
    const reader = res.body?.getReader();
    if (!reader) return '';
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw unreachable(`${path} is too large`); }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  };

  const entries = async (): Promise<LibraryIndexEntry[]> => {
    if (cached && now() - cached.at < INDEX_CACHE_MS) return cached.entries;
    let raw: unknown;
    try {
      raw = JSON.parse(await read('index.json', INDEX_LIMIT));
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw unreachable('its index.json is not valid JSON');
    }
    let list: LibraryIndexEntry[];
    try { list = readLibraryIndex(raw); } catch (e) { throw unreachable((e as Error).message); }
    cached = { at: now(), entries: list };
    return list;
  };

  return {
    async list() {
      return (await entries()).map(({ name, title, summary, objectTypes, relationshipTypes, diagramTypes }) => ({ name, title, summary, objectTypes, relationshipTypes, diagramTypes }));
    },
    async file(name) {
      const entry = (await entries()).find((e) => e.name === name);
      if (!entry) throw notFound('Model');
      return { name: entry.name, title: entry.title, format: entry.format, content: await read(entry.file, FILE_LIMIT) };
    },
  };
}
