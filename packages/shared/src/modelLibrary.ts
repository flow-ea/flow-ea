import { z } from 'zod';

/**
 * The library of ready-made metamodels (1.26): by default the open source flow-ea/flow-models repository,
 * whose index.json lists them. A deployment points FLOW_EA_MODELS_URL at a copy, or turns it off.
 */
export const DEFAULT_MODEL_LIBRARY_URL = 'https://raw.githubusercontent.com/flow-ea/flow-models/main/';
export const MODEL_LIBRARY_HOME = 'https://github.com/flow-ea/flow-models';

/** The versions of the metamodel file format this Flow can import (metamodelDocument's schemaVersion). */
export const SUPPORTED_SCHEMA_VERSIONS = [1];

const modelName = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(100);

/** One entry of index.json. Its file must sit in the model's own folder, so that the index cannot point elsewhere. */
export const libraryIndexEntry = z.object({
  name: modelName,
  title: z.string().min(1).max(200),
  summary: z.string().max(500),
  file: z.string(),
  format: z.enum(['json', 'yaml']),
  schemaVersion: z.number().int(),
  objectTypes: z.number().int().min(0),
  relationshipTypes: z.number().int().min(0),
  diagramTypes: z.number().int().min(0),
}).refine((e) => e.file === `models/${e.name}/model.${e.format}`, { message: 'file must be models/<name>/model.<format>', path: ['file'] });
export type LibraryIndexEntry = z.infer<typeof libraryIndexEntry>;

/** What the API offers for each model it can import. */
export type LibraryModel = Pick<LibraryIndexEntry, 'name' | 'title' | 'summary' | 'objectTypes' | 'relationshipTypes' | 'diagramTypes'>;

/** The list, or `enabled: false` when the deployment has turned the library off. */
export interface ModelLibraryList { enabled: boolean; models: LibraryModel[] }

/** A model's file, to preview and import like an uploaded one. */
export interface LibraryFile { name: string; title: string; format: 'json' | 'yaml'; content: string }

/**
 * The models an index offers this Flow, in its order. Entries that are malformed or written in a format
 * version this Flow cannot read are left out rather than failing the whole list, as is a repeated name.
 */
export function readLibraryIndex(raw: unknown): LibraryIndexEntry[] {
  const index = z.object({ indexVersion: z.literal(1), models: z.array(z.unknown()) }).safeParse(raw);
  if (!index.success) throw new Error('index.json is not a model index this version of Flow can read');
  const seen = new Set<string>();
  const entries: LibraryIndexEntry[] = [];
  for (const item of index.data.models) {
    const e = libraryIndexEntry.safeParse(item);
    if (!e.success || !SUPPORTED_SCHEMA_VERSIONS.includes(e.data.schemaVersion) || seen.has(e.data.name)) continue;
    seen.add(e.data.name);
    entries.push(e.data);
  }
  return entries;
}
