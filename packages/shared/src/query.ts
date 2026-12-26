import { z } from 'zod';
import type { AttributeDef } from './metamodel.js';

const uuid = z.string().uuid();
const paging = { limit: z.number().int().min(1).max(500).default(100), offset: z.number().int().min(0).default(0) };
const dir = z.enum(['asc', 'desc']).default('asc');

export const ATTRIBUTE_OPS = ['eq', 'contains', 'gt', 'lt', 'set', 'not_set'] as const;
export const attributeFilter = z.object({
  key: z.string().min(1).max(100),
  op: z.enum(ATTRIBUTE_OPS),
  value: z.union([z.string().max(500), z.number(), z.boolean()]).optional(),
}).strict();
export type AttributeFilter = z.infer<typeof attributeFilter>;

/** Filters a catalogue (4.1, 4.2). Tags, owners and scenarios join this when those features arrive. */
export const objectFilter = z.object({
  objectTypeId: uuid.optional(),
  q: z.string().max(200).optional(),
  statusIds: z.array(uuid).max(100).optional(),
  domainId: z.union([uuid, z.literal('none')]).optional(),
  attributes: z.array(attributeFilter).max(20).optional(),
  related: z.object({
    relationshipTypeId: uuid.optional(),
    direction: z.enum(['any', 'outgoing', 'incoming']).default('any'),
    objectId: uuid.optional(),
    none: z.boolean().default(false),
  }).strict().optional(),
  diagramId: uuid.optional(),
  parentId: z.union([uuid, z.literal('root')]).optional(),
  /** Exactly these types, not their subtypes: what is ticked in the catalogue's tree (4.1), or a list worked out from the metamodel (3.22). */
  objectTypeIds: z.array(uuid).max(500).optional(),
  /**
   * Narrows a type and its subtypes to the objects with at least one of these relationships, in
   * either direction (4.2). Objects of other types are not affected, and each entry narrows on its own.
   */
  typeRelationships: z.array(z.object({ objectTypeId: uuid, relationshipTypeIds: z.array(uuid).min(1).max(200) }).strict()).max(200).optional(),
}).strict();
export type ObjectFilter = z.infer<typeof objectFilter>;

/**
 * The catalogue's tree of types and relationships alone (4.1, 4.2), which every list of objects or
 * relationships is filtered by (4.10).
 */
export const catalogueTypeFilter = objectFilter.pick({ objectTypeIds: true, typeRelationships: true }).strict();
export type CatalogueTypeFilter = z.infer<typeof catalogueTypeFilter>;

export const objectQuery = objectFilter.extend({
  /** Only what could be added to this diagram right now, which is not part of a saved view (3.4). */
  addableToDiagramId: uuid.optional(),
  /**
   * Marks each object with whether this diagram can take it (`unavailable`), rather than leaving out
   * those it cannot, so a tree of objects can show a parent already on it and still open to its children (3.4).
   */
  availableOnDiagramId: uuid.optional(),
  /** name, type, status, updated, domain or attr:<key>. */
  sort: z.string().max(110).default('name'),
  dir,
  ...paging,
}).strict();
export type ObjectQuery = z.infer<typeof objectQuery>;

/**
 * Objects most recently changed, by anyone or only where the last change was mine, each marked with whether
 * this diagram can take it (3.4). Unlike a search, it lists what a diagram cannot take too, so that nothing
 * recent seems to be missing.
 */
export const recentObjectsQuery = z.object({
  diagramId: uuid,
  mine: z.boolean().default(false),
  ...paging,
}).strict();
export type RecentObjectsQuery = z.infer<typeof recentObjectsQuery>;
/** The objects behind a calculated value, narrowed by the catalogue's tree (2.20, 4.10). */
export const calculationBreakdownQuery = catalogueTypeFilter.extend(paging).strict();
export type CalculationBreakdownQuery = z.infer<typeof calculationBreakdownQuery>;
/** What the recent list adds to each object, whose `updatedAt` is when it last changed. */
export interface RecentObjectExtras {
  /** Who made the last change, if the history records one. A copied workspace's objects have none. */
  changedBy: { id: string; name: string } | null;
  /** Why the diagram cannot take it, if it cannot. */
  unavailable: 'on_diagram' | 'not_allowed' | null;
}

export const relationshipFilter = z.object({
  relationshipTypeId: uuid.optional(),
  sourceTypeId: uuid.optional(),
  targetTypeId: uuid.optional(),
  sourceStatusIds: z.array(uuid).max(100).optional(),
  targetStatusIds: z.array(uuid).max(100).optional(),
  /** Either end has one of these statuses. Status ids belong to a type, so this is the end of that type. */
  endStatusIds: z.array(uuid).max(100).optional(),
  /** Only these relationship types: what is ticked in the relationship list's panel (4.3). */
  relationshipTypeIds: z.array(uuid).max(2000).optional(),
  /** Exactly these object types, not their subtypes, at one end or both as `endMatch` says (4.3). */
  objectTypeIds: z.array(uuid).max(500).optional(),
  endMatch: z.enum(['either', 'both']).optional(),
  attributes: z.array(attributeFilter).max(20).optional(),
  objectId: uuid.optional(),
  q: z.string().max(200).optional(),
}).strict();
export type RelationshipFilter = z.infer<typeof relationshipFilter>;
export const relationshipQuery = relationshipFilter.extend({ sort: z.enum(['created', 'type', 'source', 'target']).default('created'), dir, ...paging }).strict();
export type RelationshipQuery = z.infer<typeof relationshipQuery>;

export const savedViewInput = z.object({
  kind: z.enum(['objects', 'relationships']),
  name: z.string().trim().min(1, 'Enter a name').max(200),
  filter: z.record(z.unknown()),
}).strict();

const ids = z.array(uuid).min(1).max(1000);
/** Sets the same values on many items (2.11). Status is by name because each type has its own list. */
export const bulkObjectUpdate = z.object({
  ids,
  statusName: z.string().max(200).optional(),
  domainId: uuid.nullable().optional(),
  attributes: z.record(z.unknown()).optional(),
}).strict();
export const bulkRelationshipUpdate = z.object({ ids, attributes: z.record(z.unknown()) }).strict();

export const objectLink = z.object({
  label: z.string().trim().max(200).default(''),
  url: z.string().trim().max(2000).refine((v) => { try { return ['http:', 'https:'].includes(new URL(v).protocol); } catch { return false; } }, 'Links must be http or https URLs'),
}).strict();
export type ObjectLink = z.infer<typeof objectLink>;

export const reachQuery = z.object({
  relationshipTypeIds: z.array(uuid).max(200).optional(),
  hops: z.number().int().min(1).max(6).default(2),
  direction: z.enum(['outgoing', 'incoming', 'both']).default('both'),
}).strict();

// ---- Import (12.1 to 12.3)

/** What a CSV column feeds: a field of the object, or an attribute. Anything else is ignored. */
export const IMPORT_FIELDS = ['ignore', 'id', 'name', 'status', 'domain', 'parent', 'links'] as const;
const columnMap = z.record(z.string().regex(/^(ignore|id|name|status|domain|parent|links|attr:.+)$/));
const matchKey = z.string().regex(/^(id|name|attr:.+)$/).nullable().default(null);

export const importOptions = z.discriminatedUnion('target', [
  z.object({ target: z.literal('objects'), objectTypeId: uuid, columns: columnMap, matchKey }).strict(),
  z.object({
    target: z.literal('relationships'), relationshipTypeId: uuid, sourceColumn: z.string().min(1), targetColumn: z.string().min(1),
    /** How the two end columns identify objects. */
    endKey: z.string().regex(/^(id|name|attr:.+)$/).default('name'),
    /** A column can hold attributes, or the relationship's own label on diagrams (3.37). */
    columns: z.record(z.string().regex(/^(ignore|label|attr:.+)$/)).default({}),
  }).strict(),
  z.object({ target: z.literal('document'), matchKey }).strict(),
  /** What was read from LeanIX, less what the Administrator unticked (12.10). Ids come from its preview. */
  z.object({
    target: z.literal('leanix'),
    excludeObjects: z.array(z.string().max(100)).default([]),
    excludeRelationships: z.array(z.string().max(100)).default([]),
  }).strict(),
]);
export type ImportOptions = z.infer<typeof importOptions>;
export const importRun = z.object({ dryRun: z.boolean().default(true), options: importOptions }).strict();

const looseRecord = z.record(z.unknown());
/** The importable part of a document. A full workspace export is accepted as it stands. */
export const modelDocument = z.object({
  objects: z.array(z.object({
    ref: z.string().optional(), id: z.string().optional(), type: z.string().min(1), name: z.string(),
    status: z.string().nullish(), domain: z.string().nullish(), parent: z.string().nullish(),
    attributes: looseRecord.default({}), links: z.array(z.object({ label: z.string().default(''), url: z.string() })).default([]),
  }).passthrough()).default([]),
  relationships: z.array(z.object({
    type: z.string().min(1), source: z.string().min(1), target: z.string().min(1), attributes: looseRecord.default({}),
    /** Its own label on diagrams (3.37). Absent keeps what it has, and null or empty clears it. Checked per row, so one too long is rejected alone. */
    label: z.string().nullish(),
  }).passthrough()).default([]),
}).passthrough();
export type ModelDocument = z.infer<typeof modelDocument>;

export interface ImportCounts { created: number; updated: number; unchanged: number; rejected: number }
export interface ImportRejection { row: string; reason: string }
export interface ImportReport {
  dryRun: boolean;
  objects: ImportCounts;
  relationships: ImportCounts;
  domainsCreated: string[];
  rejections: ImportRejection[];
  rejectionsTotal: number;
  correlationId: string;
  seconds: number;
}

/** Turns a cell or document value into what the attribute stores. Unknown shapes pass through, and validation names the field. */
export function coerceAttributeValue(def: Pick<AttributeDef, 'type'>, raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const s = raw.trim();
  if (s === '') return null;
  switch (def.type) {
    case 'number': { const n = Number(s); return Number.isNaN(n) ? raw : n; }
    case 'boolean': {
      const v = s.toLowerCase();
      if (['true', 'yes', 'y', '1'].includes(v)) return true;
      if (['false', 'no', 'n', '0'].includes(v)) return false;
      return raw;
    }
    case 'multi_select': return s.split(';').map((x) => x.trim()).filter(Boolean);
    default: return def.type === 'long_text' ? raw : s;
  }
}

/** "Label|https://…; https://…", the form links take in a CSV cell. */
export function parseLinksCell(cell: string): { label: string; url: string }[] {
  return cell.split(';').map((x) => x.trim()).filter(Boolean).map((part) => {
    const at = part.lastIndexOf('|');
    return at === -1 ? { label: '', url: part } : { label: part.slice(0, at).trim(), url: part.slice(at + 1).trim() };
  });
}
export const linksCell = (links: { label: string; url: string }[]): string =>
  links.map((l) => (l.label ? `${l.label}|${l.url}` : l.url)).join('; ');
