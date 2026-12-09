import { randomUUID } from 'node:crypto';
import { setImmediate as breathe } from 'node:timers/promises';
import {
  carriesChange, coerceAttributeValue, canContain, containerTypeIds, containmentRelationship, endFits, familyOf, importRun, isKindOf, modelDocument, objectLink, parseCsv, parseLinksCell, relationshipLabel, rootOf,
  uniqueKey, validateAttributes, LEANIX_LINK_ATTRIBUTE, leanixMetamodelGaps, type AttributeDef, type ImportOptions, type ImportReport, type Metamodel, type ModelDocument, type ObjectType, type RelationshipType,
} from '@flow-ea/shared';
import { parse as parseYaml } from 'yaml';
import { recordChanges, type BulkChange } from '../changes.js';
import type { Ctx } from '../context.js';
import { withModelWrites, withTx, type Db, type Tx } from '../db.js';
import { leanixAttributes, leanixPreview, mapSnapshot, readLeanix, type Fetch, type LeanixSnapshot } from '../connectors/leanix.js';
import { conflict, invalid, notFound } from '../errors.js';
import { leanixAccess, leanixImportStatus, unsuitableMessage } from './connectors.js';
import { loadMetamodel } from './metamodel.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const CHUNK = 1000;
const MAX_REPORTED = 1000;

interface ObjectRow {
  row: string; ref?: string | undefined; type: ObjectType | null; typeLabel: string; id?: string | undefined; name: string;
  status?: string | null | undefined; domain?: string | null | undefined; parent?: string | null | undefined;
  attributes: Record<string, unknown>; links?: { label: string; url: string }[] | undefined; matchValue?: string | undefined;
}
interface RelationshipRow {
  row: string; typeName?: string | undefined; relationshipType?: RelationshipType | undefined;
  source: string; target: string; attributes: Record<string, unknown>;
  /** Its own label on diagrams (3.37). Undefined keeps what it has, and null or empty clears it. */
  label?: string | null | undefined;
}
interface Rows { objects: ObjectRow[]; relationships: RelationshipRow[]; endKey: string; matchKey: string | null }

const blankCell = (s: unknown) => s === undefined || s === null || (typeof s === 'string' && s.trim() === '');

// ---- Reading files

export function readHeader(format: string, content: string) {
  if (format === 'csv') {
    const rows = parseCsv(content.slice(0, 2_000_000));
    if (rows.length === 0) throw invalid('That file is empty');
    return { columns: rows[0]!.map((c) => c.trim()), preview: rows.slice(1, 6), rowCount: countLines(content) };
  }
  const doc = readDocument(format, content);
  return { columns: [] as string[], preview: [] as string[][], rowCount: doc.objects.length + doc.relationships.length, objects: doc.objects.length, relationships: doc.relationships.length };
}

const countLines = (content: string) => {
  let n = 0;
  for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) n++;
  return Math.max(0, content.endsWith('\n') ? n - 1 : n);
};

function readDocument(format: string, content: string): ModelDocument {
  let raw: unknown;
  try {
    raw = format === 'yaml' ? parseYaml(content, { maxAliasCount: 100 }) : JSON.parse(content);
  } catch {
    throw invalid(`That file is not valid ${format.toUpperCase()}`);
  }
  const parsed = modelDocument.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0]!;
    throw invalid(`That file does not match the import format, at ${i.path.join('.')}: ${i.message}`);
  }
  return parsed.data;
}

function rowsFromCsv(m: Metamodel, content: string, o: Extract<ImportOptions, { target: 'objects' | 'relationships' }>): Rows {
  const [header, ...data] = parseCsv(content);
  if (!header) throw invalid('That file is empty');
  const at = new Map(header.map((c, i) => [c.trim(), i]));
  const cell = (r: string[], column: string) => r[at.get(column) ?? -1];
  if (o.target === 'objects') {
    const type = m.objectTypes.find((t) => t.id === o.objectTypeId);
    if (!type) throw invalid('That object type does not exist');
    const fields = Object.entries(o.columns).filter(([c]) => { if (!at.has(c)) throw invalid(`The file has no column called ${c}`); return true; });
    if (!fields.some(([, f]) => f === 'name')) throw invalid('Choose which column holds the name');
    const rows = data.map((r, i): ObjectRow => {
      const out: ObjectRow = { row: `Line ${i + 2}`, type, typeLabel: type.name, name: '', attributes: {} };
      for (const [column, field] of fields) {
        const v = cell(r, column) ?? '';
        if (field === 'name') out.name = v.trim();
        else if (field === 'id') out.ref = v.trim() || undefined;
        else if (field === 'status') out.status = v.trim() || null;
        else if (field === 'domain') out.domain = v.trim() || null;
        else if (field === 'parent') out.parent = v.trim() || null;
        else if (field === 'links') { if (v.trim()) out.links = parseLinksCell(v); }
        else if (field.startsWith('attr:')) out.attributes[field.slice(5)] = v;
      }
      return out;
    });
    return { objects: rows, relationships: [], endKey: 'name', matchKey: o.matchKey };
  }
  const type = m.relationshipTypes.find((t) => t.id === o.relationshipTypeId);
  if (!type) throw invalid('That relationship type does not exist');
  for (const c of [o.sourceColumn, o.targetColumn, ...Object.keys(o.columns)]) if (!at.has(c)) throw invalid(`The file has no column called ${c}`);
  const rows = data.map((r, i): RelationshipRow => {
    const attributes: Record<string, unknown> = {};
    let label: string | undefined;
    for (const [column, field] of Object.entries(o.columns)) {
      if (field.startsWith('attr:')) attributes[field.slice(5)] = cell(r, column) ?? '';
      else if (field === 'label') label = cell(r, column) ?? '';
    }
    return { row: `Line ${i + 2}`, relationshipType: type, source: (cell(r, o.sourceColumn) ?? '').trim(), target: (cell(r, o.targetColumn) ?? '').trim(), attributes, label };
  });
  return { objects: [], relationships: rows, endKey: o.endKey, matchKey: null };
}

function rowsFromDocument(m: Metamodel, doc: ModelDocument, matchKey: string | null): Rows {
  const byName = new Map(m.objectTypes.map((t) => [t.name.toLowerCase(), t]));
  return {
    objects: doc.objects.map((o, i): ObjectRow => ({
      row: `Object ${i + 1}`, ref: o.ref ?? o.id, type: byName.get(o.type.toLowerCase()) ?? null, typeLabel: o.type, name: o.name.trim(),
      status: o.status, domain: o.domain, parent: o.parent, attributes: o.attributes, links: o.links,
    })),
    relationships: doc.relationships.map((r, i): RelationshipRow => ({ row: `Relationship ${i + 1}`, typeName: r.type, source: r.source, target: r.target, attributes: r.attributes, label: r.label })),
    endKey: 'name',
    matchKey,
  };
}

/**
 * Rows from a LeanIX reading, less what was unticked. A relationship or parent counts only while
 * both of its objects are being imported, whatever was sent (12.10). Without its parent an object
 * still imports, and keeps any parent it already has, because someone may have nested it here.
 */
function rowsFromLeanix(m: Metamodel, snapshot: LeanixSnapshot, o: Extract<ImportOptions, { target: 'leanix' }>): Rows {
  const mapped = mapSnapshot(m, snapshot);
  const excludedObjects = new Set(o.excludeObjects);
  const excludedRelationships = new Set(o.excludeRelationships);
  const chosen = mapped.objects.filter((x) => !excludedObjects.has(x.id));
  const chosenIds = new Set(chosen.map((x) => x.id));
  const nameOf = new Map(mapped.objects.map((x) => [x.id, x.name]));
  const parents = new Map(mapped.hierarchy.filter((h) => !excludedRelationships.has(h.key) && chosenIds.has(h.parentId)).map((h) => [h.childId, h.parentId]));
  return {
    objects: chosen.map((x): ObjectRow => ({
      row: `${x.type.name} "${x.name}"`, ref: x.id, type: x.type, typeLabel: x.type.name, name: x.name.trim(), status: x.status,
      parent: parents.get(x.id), attributes: leanixAttributes(x),
    })),
    relationships: mapped.relationships
      .filter((r) => !excludedRelationships.has(r.key) && chosenIds.has(r.sourceId) && chosenIds.has(r.targetId))
      .map((r): RelationshipRow => ({ row: `${nameOf.get(r.sourceId)} ${r.type.name} ${nameOf.get(r.targetId)}`, relationshipType: r.type, source: r.sourceId, target: r.targetId, attributes: {} })),
    endKey: 'id', matchKey: `attr:${LEANIX_LINK_ATTRIBUTE.key}`,
  };
}

// ---- The import itself

interface Known { id: string; typeId: string; name: string; statusId: string | null; parentId: string | null; domainId: string | null; attributes: Record<string, unknown>; links: unknown[]; version: number; isNew: boolean }

const counts = () => ({ created: 0, updated: 0, unchanged: 0, rejected: 0 });
const same = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const sortKeys = (v: unknown): unknown => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => a.localeCompare(b))) : v);

/**
 * Runs an import from rows to report. A dry run takes exactly the same path and stops before
 * writing, so what it predicts is what a real run does (12.2). Rows that break the metamodel are
 * skipped and reported (12.1), and everything else commits together.
 */
export async function executeImport(tx: Tx, ctx: Ctx, workspaceId: string, rows: Rows, m: Metamodel, dryRun: boolean): Promise<ImportReport> {
  const started = Date.now();
  await tx.query('SELECT id FROM app.object_types FOR SHARE');
  await tx.query('SELECT id FROM app.relationship_types FOR SHARE');
  const report: ImportReport = { dryRun, objects: counts(), relationships: counts(), domainsCreated: [], rejections: [], rejectionsTotal: 0, correlationId: ctx.correlationId, seconds: 0 };
  const reject = (row: string, reason: string) => {
    report.rejectionsTotal++;
    if (report.rejections.length < MAX_REPORTED) report.rejections.push({ row, reason });
  };
  const nodes = m.objectTypes;
  const { rows: [org] } = await tx.query('SELECT editing_workspace_id FROM app.organisations WHERE id = app.current_org()');
  const isEditing = org.editing_workspace_id === workspaceId;

  // What is already there. Everything is compared in memory, so large files need no query per row.
  const { rows: existing } = await tx.query(
    'SELECT id, object_type_id, name, status_id, parent_id, domain_id, attributes, links, version FROM app.objects WHERE workspace_id = $1', [workspaceId],
  );
  const known = new Map<string, Known>();
  const byRoot = new Map<string, Known[]>();
  const nameKey = (typeId: string, name: string) => `${rootOf(nodes, typeId)}|${name.trim().toLowerCase()}`;
  const remember = (k: Known) => {
    known.set(k.id, k);
    const key = nameKey(k.typeId, k.name);
    const list = byRoot.get(key);
    if (list) list.push(k); else byRoot.set(key, [k]);
  };
  for (const o of existing) {
    remember({ id: o.id, typeId: o.object_type_id, name: o.name, statusId: o.status_id, parentId: o.parent_id, domainId: o.domain_id, attributes: o.attributes, links: o.links, version: o.version, isNew: false });
  }
  const { rows: uniques } = await tx.query('SELECT attribute_id, value, entity_id FROM app.unique_values WHERE workspace_id = $1', [workspaceId]);
  const taken = new Map(uniques.map((u) => [`${u.attribute_id}|${u.value}`, u.entity_id as string]));
  const { rows: domains } = await tx.query('SELECT id, name FROM app.domains WHERE workspace_id = $1', [workspaceId]);
  const domainIds = new Map(domains.map((d) => [d.name.toLowerCase(), d.id as string]));
  const newDomains: { id: string; name: string }[] = [];
  const { rows: members } = await tx.query('SELECT u.id, lower(u.email) AS email FROM app.org_members m JOIN app.users u ON u.id = m.user_id WHERE m.org_id = app.current_org()');
  const memberIds = new Set(members.map((x) => x.id));
  const memberByEmail = new Map(members.map((x) => [x.email, x.id as string]));

  const attributeIndex = new Map<string, Map<string, Known[]>>();
  const matchValue = (k: Known, matchKey: string): string | null => {
    if (matchKey === 'name') return k.name.trim().toLowerCase();
    const v = k.attributes[matchKey.slice(5)];
    return v === undefined || v === null ? null : uniqueKey(v);
  };
  const indexFor = (matchKey: string) => {
    let idx = attributeIndex.get(matchKey);
    if (!idx) {
      idx = new Map();
      for (const k of known.values()) {
        const v = matchValue(k, matchKey);
        if (v === null) continue;
        const key = `${rootOf(nodes, k.typeId)}|${v}`;
        const list = idx.get(key);
        if (list) list.push(k); else idx.set(key, [k]);
      }
      attributeIndex.set(matchKey, idx);
    }
    return idx;
  };

  // ---- Objects, first pass: give every row an identity, so later rows and references can point at it in any order.
  interface Pending { row: ObjectRow; target: Known; update: boolean; before?: Known; raw: Record<string, unknown>; defs: AttributeDef[]; parentRef?: string | null | undefined }
  const pending: Pending[] = [];
  const byRef = new Map<string, Known>();
  const dead = new Set<string>();
  const refused = new Set<string>();
  for (let i = 0; i < rows.objects.length; i++) {
    if (i % 5000 === 0) await breathe();
    const r = rows.objects[i]!;
    if (!r.type) { reject(r.row, `There is no object type called ${r.typeLabel}`); report.objects.rejected++; if (r.ref) refused.add(r.ref); continue; }
    if (!r.name) { reject(r.row, 'It has no name'); report.objects.rejected++; if (r.ref) refused.add(r.ref); continue; }
    if (r.name.length > 500) { reject(r.row, 'Its name is longer than 500 characters'); report.objects.rejected++; if (r.ref) refused.add(r.ref); continue; }
    let match: Known | undefined;
    if (rows.matchKey === 'id') {
      match = r.ref ? known.get(r.ref) : undefined;
      if (match && match.isNew) match = undefined;
      if (match && !isKindOf(nodes, match.typeId, rootOf(nodes, r.type.id))) { reject(r.row, `Its id belongs to an object of another type`); report.objects.rejected++; if (r.ref) refused.add(r.ref); continue; }
    } else if (rows.matchKey) {
      const value = rows.matchKey === 'name' ? r.name.toLowerCase() : (() => {
        const raw = r.attributes[rows.matchKey!.slice(5)];
        const def = r.type!.attributes.find((d) => d.key === rows.matchKey!.slice(5));
        const c = def ? coerceAttributeValue(def, raw) : raw;
        return blankCell(c) ? null : uniqueKey(c);
      })();
      if (value === null) { reject(r.row, 'It has no value for the match key'); report.objects.rejected++; if (r.ref) refused.add(r.ref); continue; }
      const found = (indexFor(rows.matchKey).get(`${rootOf(nodes, r.type.id)}|${value}`) ?? []).filter((k) => !k.isNew);
      if (found.length > 1) { reject(r.row, `It matches ${found.length} existing objects, so it is not clear which to update`); report.objects.rejected++; if (r.ref) refused.add(r.ref); continue; }
      match = found[0];
    }
    if (match) {
      const target: Known = { ...match };
      known.set(target.id, target);
      pending.push({ row: r, target, update: true, before: match, raw: r.attributes, defs: r.type.attributes, parentRef: r.parent });
      if (r.ref) byRef.set(r.ref, target);
    } else {
      // The same rule as model.ts: initiatives are created only in the editing workspace (1.22).
      if (!isEditing && carriesChange(nodes, r.type.id)) { reject(r.row, `${r.type.name} objects are initiatives, which can only be created in the editing workspace`); report.objects.rejected++; if (r.ref) refused.add(r.ref); continue; }
      const target: Known = { id: randomUUID(), typeId: r.type.id, name: r.name, statusId: null, parentId: null, domainId: null, attributes: {}, links: [], version: 1, isNew: true };
      remember(target);
      pending.push({ row: r, target, update: false, raw: r.attributes, defs: r.type.attributes, parentRef: r.parent });
      if (r.ref) byRef.set(r.ref, target);
    }
  }

  /** Finds an object by file reference, then id, then name within a family of types. */
  const resolve = (value: string, withinTypeId: string | null, key = 'name'): { found?: Known; reason?: string } => {
    const v = value.trim();
    if (refused.has(v)) return { reason: `${v} is on a row that was rejected` };
    const exact = byRef.get(v) ?? known.get(v);
    if (exact) {
      if (dead.has(exact.id)) return { reason: `${exact.name} is on a row that was rejected` };
      if (withinTypeId && !isKindOf(nodes, exact.typeId, withinTypeId)) return { reason: `${exact.name} is not the right type of object` };
      return { found: exact };
    }
    if (key === 'id') return { reason: `no object has the id ${v}` };
    const pool = withinTypeId ? familyOf(nodes, rootOf(nodes, withinTypeId)) : null;
    let candidates: Known[];
    if (key === 'name') {
      candidates = withinTypeId
        ? byRoot.get(nameKey(withinTypeId, v)) ?? []
        : [...new Set(nodes.map((t) => rootOf(nodes, t.id)))].flatMap((root) => byRoot.get(`${root}|${v.toLowerCase()}`) ?? []);
    } else {
      const idx = indexFor(key);
      candidates = pool ? idx.get(`${rootOf(nodes, withinTypeId!)}|${uniqueKey(v)}`) ?? [] : [];
    }
    if (withinTypeId) candidates = candidates.filter((c) => isKindOf(nodes, c.typeId, withinTypeId));
    candidates = candidates.filter((c) => !dead.has(c.id));
    if (candidates.length === 0) return { reason: `no object matches "${v}"` };
    if (candidates.length > 1) return { reason: `${candidates.length} objects match "${v}"` };
    return { found: candidates[0]! };
  };

  // ---- Objects, second pass: every value against the metamodel.
  const accepted: Pending[] = [];
  const claimed = new Map<string, string>();
  const objectUniques: { attributeId: string; value: string; entityId: string; update: boolean }[] = [];
  for (let i = 0; i < pending.length; i++) {
    if (i % 5000 === 0) await breathe();
    const p = pending[i]!;
    const { row: r, target, defs } = p;
    const fail = (reason: string) => { reject(r.row, reason); report.objects.rejected++; dead.add(target.id); if (p.before) known.set(target.id, p.before); };

    const raw: Record<string, unknown> = {};
    let bad: string | null = null;
    const unknownKey = Object.keys(p.raw).find((k) => !defs.some((d) => d.key === k));
    if (unknownKey) { fail(`${r.type!.name} has no attribute ${unknownKey}`); continue; }
    for (const def of defs) {
      if (!Object.hasOwn(p.raw, def.key)) continue;
      const c = coerceAttributeValue(def, p.raw[def.key]);
      if (blankCell(c)) { raw[def.key] = null; continue; }
      if (def.type === 'user') {
        const id = memberByEmail.get(String(c).toLowerCase()) ?? (memberIds.has(c) ? String(c) : null);
        if (!id) { bad = `${def.name}: no member has the email or id ${String(c)}`; break; }
        raw[def.key] = id;
      } else raw[def.key] = c;
    }
    if (bad) { fail(bad); continue; }
    // On an update, attributes not in the file keep their values.
    // Values of attributes the type has switched off (1.24) are kept as they are, and take no part.
    const own = (v: Record<string, unknown>, mine: boolean) => Object.fromEntries(Object.entries(v).filter(([k]) => defs.some((d) => d.key === k) === mine));
    const hidden = p.update ? own(p.before!.attributes, false) : {};
    const input = p.update ? { ...Object.fromEntries(defs.map((d) => [d.key, null])), ...own(p.before!.attributes, true), ...raw } : raw;
    const refs = defs.filter((d) => d.type === 'reference' && !blankCell((input as any)[d.key]));
    const placeholder = { ...input } as Record<string, unknown>;
    for (const d of refs) placeholder[d.key] = '00000000-0000-4000-8000-000000000000';
    const { values, errors } = validateAttributes(defs, placeholder);
    if (errors.length) { fail(errors[0]!.message); continue; }
    for (const d of refs) values[d.key] = (input as any)[d.key];
    target.attributes = { ...values, ...hidden };
    target.name = r.name;

    if (r.status !== undefined && r.status !== null && r.status !== '') {
      const s = r.type!.statuses.find((x) => x.name.toLowerCase() === String(r.status).toLowerCase());
      if (!s) { fail(`${r.type!.name} has no status called ${r.status}`); continue; }
      target.statusId = s.id;
    } else if (!p.update) target.statusId = r.type!.statuses[0]?.id ?? null;
    if (r.domain) {
      let id = domainIds.get(r.domain.toLowerCase());
      if (!id) {
        id = randomUUID();
        domainIds.set(r.domain.toLowerCase(), id);
        newDomains.push({ id, name: r.domain.trim() });
      }
      target.domainId = id;
    }
    if (r.links) {
      const links = r.links.map((l) => objectLink.safeParse(l));
      const invalidLink = links.find((l) => !l.success);
      if (invalidLink) { fail(`A link is not a valid http or https URL`); continue; }
      target.links = links.map((l) => l.data!);
    }
    let clash: string | null = null;
    for (const d of defs.filter((x) => x.unique)) {
      const v = values[d.key];
      if (v === undefined) continue;
      const key = `${d.id}|${uniqueKey(v)}`;
      const holder = claimed.get(key) ?? taken.get(key);
      if (holder && holder !== target.id) { clash = `${d.name} must be unique, and another item already has this value`; break; }
      claimed.set(key, target.id);
    }
    if (clash) { fail(clash); continue; }
    accepted.push(p);
  }

  // ---- Third pass: parents and references, which can only be judged once all rows have been checked.
  let live = accepted;
  for (let changed = true; changed;) {
    changed = false;
    const next: Pending[] = [];
    for (const p of live) {
      const { row: r, target, defs } = p;
      let reason: string | null = null;
      if (p.parentRef) {
        const within = containerTypeIds(m, target.typeId);
        if (within.length === 0) reason = `The metamodel does not let ${r.type!.name} sit inside anything`;
        else {
          const results = within.map((t) => resolve(p.parentRef!, t));
          const hit = results.find((x) => x.found);
          if (!hit?.found) reason = `Parent: ${results[0]!.reason}`;
          else if (!canContain(m, hit.found.typeId, target.typeId)) reason = 'The metamodel does not allow that parent';
          else target.parentId = hit.found.id;
        }
      } else if (p.parentRef === null && p.update) target.parentId = null;
      if (!reason) {
        for (const d of defs.filter((x) => x.type === 'reference')) {
          const v = target.attributes[d.key];
          if (blankCell(v)) continue;
          const hit = resolve(String(v), d.targetObjectTypeId);
          if (!hit.found) { reason = `${d.name}: ${hit.reason}`; break; }
          target.attributes[d.key] = hit.found.id;
        }
      }
      if (reason) {
        reject(r.row, reason);
        report.objects.rejected++;
        dead.add(target.id);
        if (p.before) known.set(target.id, p.before);
        changed = true;
      } else next.push(p);
    }
    live = next;
  }
  // Nesting must not loop, whichever order the file listed things in.
  for (const p of [...live]) {
    const seen = new Set([p.target.id]);
    for (let at = p.target.parentId; at; at = known.get(at)?.parentId ?? null) {
      if (seen.has(at)) {
        reject(p.row.row, 'Its parent chain loops back to itself');
        report.objects.rejected++;
        dead.add(p.target.id);
        live = live.filter((x) => x !== p);
        break;
      }
      seen.add(at);
    }
  }

  const toCreate = live.filter((p) => !p.update);
  const toUpdate = live.filter((p) => p.update && !(
    p.before!.name === p.target.name && p.before!.statusId === p.target.statusId && p.before!.parentId === p.target.parentId
    && p.before!.domainId === p.target.domainId && same(p.before!.attributes, p.target.attributes) && same(p.before!.links, p.target.links)));
  report.objects.created = toCreate.length;
  report.objects.updated = toUpdate.length;
  report.objects.unchanged = live.length - toCreate.length - toUpdate.length;

  // ---- Relationships
  interface RelPending { id: string; typeId: string; sourceId: string; targetId: string; attributes: Record<string, unknown>; label: string | null; before?: any; defs: AttributeDef[] }
  const creatingRels: RelPending[] = [];
  const updatingRels: RelPending[] = [];
  // Each object newly placed inside a parent also gets the relationship the metamodel has for them (2.5).
  const nesting = live.filter((p) => p.target.parentId && p.target.parentId !== (p.before?.parentId ?? null));
  if (rows.relationships.length || nesting.length) {
    const { rows: existingRels } = await tx.query('SELECT id, relationship_type_id, source_id, target_id, attributes, label, version FROM app.relationships WHERE workspace_id = $1', [workspaceId]);
    const byTriple = new Map(existingRels.map((r) => [`${r.relationship_type_id}|${r.source_id}|${r.target_id}`, r]));
    const usedSource = new Set(existingRels.map((r) => `${r.relationship_type_id}|${r.source_id}`));
    const usedTarget = new Set(existingRels.map((r) => `${r.relationship_type_id}|${r.target_id}`));
    const seenTriples = new Set<string>();
    const relTypesByName = new Map<string, RelationshipType[]>();
    for (const t of m.relationshipTypes) {
      const key = t.name.toLowerCase();
      relTypesByName.set(key, [...(relTypesByName.get(key) ?? []), t]);
    }
    for (let i = 0; i < rows.relationships.length; i++) {
      if (i % 5000 === 0) await breathe();
      const r = rows.relationships[i]!;
      const fail = (reason: string) => { reject(r.row, reason); report.relationships.rejected++; };
      let type = r.relationshipType;
      let source: Known | undefined;
      let target: Known | undefined;
      if (type) {
        const s = resolve(r.source, type.sourceTypeId, rows.endKey);
        if (!s.found) { fail(`Source: ${s.reason}`); continue; }
        const g = resolve(r.target, type.targetTypeId, rows.endKey);
        if (!g.found) { fail(`Target: ${g.reason}`); continue; }
        source = s.found; target = g.found;
      } else {
        // In a document a relationship names its type, and that name can repeat across pairs of types, so its ends decide which.
        const candidates = relTypesByName.get(r.typeName!.toLowerCase()) ?? [];
        if (candidates.length === 0) { fail(`There is no relationship type called ${r.typeName}`); continue; }
        let lastReason = '';
        for (const c of candidates) {
          const s = resolve(r.source, c.sourceTypeId);
          const g = resolve(r.target, c.targetTypeId);
          if (s.found && g.found) { type = c; source = s.found; target = g.found; break; }
          lastReason = !s.found ? `Source: ${s.reason}` : `Target: ${g.reason}`;
        }
        if (!type || !source || !target) { fail(lastReason); continue; }
      }
      if (source.id === target.id) { fail('An object cannot be related to itself'); continue; }
      if (!endFits(nodes, source.typeId, type.sourceTypeId, type.id) || !endFits(nodes, target.typeId, type.targetTypeId, type.id)) { fail(`"${type.name}" does not connect those object types`); continue; }
      const triple = `${type.id}|${source.id}|${target.id}`;
      if (seenTriples.has(triple)) { report.relationships.unchanged++; continue; }
      seenTriples.add(triple);

      const raw: Record<string, unknown> = {};
      const unknownKey = Object.keys(r.attributes).find((k) => !type!.attributes.some((d) => d.key === k));
      if (unknownKey) { fail(`"${type.name}" has no attribute ${unknownKey}`); continue; }
      for (const def of type.attributes) if (Object.hasOwn(r.attributes, def.key)) raw[def.key] = coerceAttributeValue(def, r.attributes[def.key]);

      const current = byTriple.get(triple);
      const { values, errors } = validateAttributes(type.attributes, current ? { ...Object.fromEntries(type.attributes.map((d) => [d.key, null])), ...current.attributes, ...raw } : raw);
      if (errors.length) { fail(errors[0]!.message); continue; }
      // A label not given keeps the one it has (3.37), as attributes not given do.
      const givenLabel = r.label === undefined ? undefined : relationshipLabel.safeParse(r.label);
      if (givenLabel && !givenLabel.success) { fail(`Label: ${givenLabel.error.issues[0]!.message}`); continue; }
      const label = givenLabel ? givenLabel.data : (current?.label ?? null);
      if (current) {
        if (same(current.attributes, values) && (current.label ?? null) === label) report.relationships.unchanged++;
        else updatingRels.push({ id: current.id, typeId: type.id, sourceId: source.id, targetId: target.id, attributes: values, label, before: current, defs: type.attributes });
        continue;
      }
      const card = type.cardinality;
      if ((card === 'one_to_one' || card === 'many_to_one') && usedSource.has(`${type.id}|${source.id}`)) { fail(`"${type.name}" is ${card.replaceAll('_', ' ')}, and ${source.name} already has one`); continue; }
      if ((card === 'one_to_one' || card === 'one_to_many') && usedTarget.has(`${type.id}|${target.id}`)) { fail(`"${type.name}" is ${card.replaceAll('_', ' ')}, and ${target.name} already has one`); continue; }
      usedSource.add(`${type.id}|${source.id}`);
      usedTarget.add(`${type.id}|${target.id}`);
      creatingRels.push({ id: randomUUID(), typeId: type.id, sourceId: source.id, targetId: target.id, attributes: values, label, defs: type.attributes });
    }
    // After the file's own relationships, so that one the file lists keeps its attributes.
    for (let i = 0; i < nesting.length; i++) {
      if (i % 5000 === 0) await breathe();
      const p = nesting[i]!;
      const parent = known.get(p.target.parentId!);
      const choice = parent && containmentRelationship(m, parent.typeId, p.target.typeId);
      const type = choice && m.relationshipTypes.find((t) => t.id === choice.relationshipTypeId);
      if (!parent || !choice || !type) continue;
      const source = choice.parentIsSource ? parent : p.target;
      const target = choice.parentIsSource ? p.target : parent;
      const triple = `${type.id}|${source.id}|${target.id}`;
      if (seenTriples.has(triple) || byTriple.has(triple)) continue;
      seenTriples.add(triple);
      // The object still imports. Its relationship is reported, so someone can add it.
      const fail = (reason: string) => { reject(p.row.row, `"${type.name}" was not created with ${parent.name}: ${reason}`); report.relationships.rejected++; };
      const { values, errors } = validateAttributes(type.attributes, {});
      if (errors.length) { fail(errors[0]!.message); continue; }
      const card = type.cardinality;
      if ((card === 'one_to_one' || card === 'many_to_one') && usedSource.has(`${type.id}|${source.id}`)) { fail(`it is ${card.replaceAll('_', ' ')}, and ${source.name} already has one`); continue; }
      if ((card === 'one_to_one' || card === 'one_to_many') && usedTarget.has(`${type.id}|${target.id}`)) { fail(`it is ${card.replaceAll('_', ' ')}, and ${target.name} already has one`); continue; }
      usedSource.add(`${type.id}|${source.id}`);
      usedTarget.add(`${type.id}|${target.id}`);
      creatingRels.push({ id: randomUUID(), typeId: type.id, sourceId: source.id, targetId: target.id, attributes: values, label: null, defs: type.attributes });
    }
  }
  report.relationships.created = creatingRels.length;
  report.relationships.updated = updatingRels.length;
  report.domainsCreated = newDomains.map((d) => d.name);

  if (!dryRun) {
    await writeImport(tx, ctx, workspaceId, { toCreate: toCreate.map((p) => p.target), toUpdate: toUpdate.map((p) => ({ next: p.target, before: p.before! })), creatingRels, updatingRels, newDomains, live });
  }
  report.seconds = Math.round((Date.now() - started) / 100) / 10;
  return report;
}

const objectState = (k: Known, workspaceId: string, version = k.version) => ({
  id: k.id, workspaceId, objectTypeId: k.typeId, statusId: k.statusId, name: k.name, parentId: k.parentId, domainId: k.domainId,
  links: k.links, attributes: k.attributes, version,
});
const relationshipState = (r: { id: string; typeId: string; sourceId: string; targetId: string; attributes: unknown; label: string | null }, workspaceId: string, version = 1) => ({
  id: r.id, workspaceId, relationshipTypeId: r.typeId, sourceId: r.sourceId, targetId: r.targetId, label: r.label, attributes: r.attributes, version,
});

async function inChunks<T>(items: T[], fn: (chunk: T[]) => Promise<void>) {
  for (let i = 0; i < items.length; i += CHUNK) {
    await fn(items.slice(i, i + CHUNK));
    await breathe();
  }
}

async function writeImport(tx: Tx, ctx: Ctx, workspaceId: string, w: {
  toCreate: Known[]; toUpdate: { next: Known; before: Known }[]; live: { target: Known; defs: AttributeDef[]; update: boolean }[];
  creatingRels: { id: string; typeId: string; sourceId: string; targetId: string; attributes: Record<string, unknown>; label: string | null; defs: AttributeDef[] }[];
  updatingRels: { id: string; typeId: string; sourceId: string; targetId: string; attributes: Record<string, unknown>; label: string | null; before?: any; defs: AttributeDef[] }[];
  newDomains: { id: string; name: string }[];
}) {
  for (const d of w.newDomains) {
    await tx.query('INSERT INTO app.domains (id, org_id, workspace_id, name) VALUES ($1, $2, $3, $4)', [d.id, ctx.orgId, workspaceId, d.name]);
    await recordChanges(tx, ctx, workspaceId, [{ kind: 'domain', id: d.id, action: 'created', after: d }]);
  }
  // Parents are set afterwards, because a child can arrive in an earlier batch than its parent.
  await inChunks(w.toCreate, async (chunk) => {
    await tx.query(
      `INSERT INTO app.objects (id, org_id, workspace_id, object_type_id, status_id, name, attributes, domain_id, links)
       SELECT x.id, $1, $2, x.type, x.status, x.name, x.attributes, x.domain, x.links
       FROM jsonb_to_recordset($3::jsonb) AS x(id uuid, type uuid, status uuid, name text, attributes jsonb, domain uuid, links jsonb)`,
      [ctx.orgId, workspaceId, JSON.stringify(chunk.map((k) => ({ id: k.id, type: k.typeId, status: k.statusId, name: k.name, attributes: k.attributes, domain: k.domainId, links: k.links })))],
    );
    await recordChanges(tx, ctx, workspaceId, chunk.map((k): BulkChange => ({ kind: 'object', id: k.id, action: 'created', after: objectState(k, workspaceId) })));
  });
  await inChunks(w.toCreate.filter((k) => k.parentId), async (chunk) => {
    await tx.query(
      `UPDATE app.objects o SET parent_id = x.parent FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, parent uuid) WHERE o.id = x.id`,
      [JSON.stringify(chunk.map((k) => ({ id: k.id, parent: k.parentId })))],
    );
  });
  await inChunks(w.toUpdate, async (chunk) => {
    const res = await tx.query(
      `UPDATE app.objects o SET name = x.name, status_id = x.status, attributes = x.attributes, parent_id = x.parent, domain_id = x.domain, links = x.links,
         version = o.version + 1, updated_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, version int, name text, status uuid, attributes jsonb, parent uuid, domain uuid, links jsonb)
       WHERE o.id = x.id AND o.version = x.version`,
      [JSON.stringify(chunk.map(({ next: k, before }) => ({ id: k.id, version: before.version, name: k.name, status: k.statusId, attributes: k.attributes, parent: k.parentId, domain: k.domainId, links: k.links })))],
    );
    if (res.rowCount !== chunk.length) throw conflict('Some of these objects changed while the import ran. Nothing was imported, so please run it again');
    await recordChanges(tx, ctx, workspaceId, chunk.map(({ next, before }): BulkChange => ({
      kind: 'object', id: next.id, action: 'updated', before: objectState(before, workspaceId), after: objectState(next, workspaceId, before.version + 1),
    })));
  });
  const uniqueRows = (id: string, defs: AttributeDef[], values: Record<string, unknown>) => defs
    .filter((d) => d.unique && values[d.key] !== undefined)
    .map((d) => ({ attribute: d.id, value: uniqueKey(values[d.key]), entity: id }));
  const writeUniques = async (list: { attribute: string; value: string; entity: string }[]) => {
    await inChunks(list, async (chunk) => {
      await tx.query(
        `INSERT INTO app.unique_values (org_id, workspace_id, attribute_id, value, entity_id)
         SELECT $1, $2, x.attribute, x.value, x.entity FROM jsonb_to_recordset($3::jsonb) AS x(attribute uuid, value text, entity uuid)`,
        [ctx.orgId, workspaceId, JSON.stringify(chunk)],
      );
    });
  };
  const changedIds = w.toUpdate.filter((u) => u.next.attributes !== u.before.attributes).map((u) => u.next.id);
  const changed = new Set(changedIds);
  // Only the claims of attributes the type has: a switched-off attribute keeps its claim (1.24).
  const releasing = w.live.filter((p) => p.update && changed.has(p.target.id))
    .flatMap((p) => p.defs.filter((d) => d.unique).map((d) => ({ entity: p.target.id, attribute: d.id })));
  await inChunks(releasing, async (chunk) => {
    await tx.query(
      'DELETE FROM app.unique_values u USING jsonb_to_recordset($1::jsonb) AS x(entity uuid, attribute uuid) WHERE u.entity_id = x.entity AND u.attribute_id = x.attribute',
      [JSON.stringify(chunk)],
    );
  });
  await writeUniques(w.live.filter((p) => !p.update || changed.has(p.target.id)).flatMap((p) => uniqueRows(p.target.id, p.defs, p.target.attributes)));

  await inChunks(w.creatingRels, async (chunk) => {
    await tx.query(
      `INSERT INTO app.relationships (id, org_id, workspace_id, relationship_type_id, source_id, target_id, attributes, label)
       SELECT x.id, $1, $2, x.type, x.source, x.target, x.attributes, x.label
       FROM jsonb_to_recordset($3::jsonb) AS x(id uuid, type uuid, source uuid, target uuid, attributes jsonb, label text)`,
      [ctx.orgId, workspaceId, JSON.stringify(chunk.map((r) => ({ id: r.id, type: r.typeId, source: r.sourceId, target: r.targetId, attributes: r.attributes, label: r.label })))],
    );
    await recordChanges(tx, ctx, workspaceId, chunk.map((r): BulkChange => ({ kind: 'relationship', id: r.id, action: 'created', after: relationshipState(r, workspaceId) })));
  });
  await inChunks(w.updatingRels, async (chunk) => {
    const res = await tx.query(
      `UPDATE app.relationships r SET attributes = x.attributes, label = x.label, version = r.version + 1, updated_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, version int, attributes jsonb, label text) WHERE r.id = x.id AND r.version = x.version`,
      [JSON.stringify(chunk.map((r) => ({ id: r.id, version: r.before.version, attributes: r.attributes, label: r.label })))],
    );
    if (res.rowCount !== chunk.length) throw conflict('Some of these relationships changed while the import ran. Nothing was imported, so please run it again');
    await recordChanges(tx, ctx, workspaceId, chunk.map((r): BulkChange => ({
      kind: 'relationship', id: r.id, action: 'updated',
      before: relationshipState({ ...r, attributes: r.before.attributes, label: r.before.label ?? null }, workspaceId, r.before.version), after: relationshipState(r, workspaceId, r.before.version + 1),
    })));
  });
  await writeUniques([...w.creatingRels, ...w.updatingRels].flatMap((r) => uniqueRows(r.id, r.defs, r.attributes)));
}

// ---- Jobs

const jobSummary = (r: any) => ({
  id: r.id, filename: r.filename, format: r.format, status: r.status, dryRun: r.dry_run, options: r.options, report: r.report, error: r.error,
  createdAt: r.created_at, finishedAt: r.finished_at, hasFile: r.has_file,
});
const JOB_COLUMNS = `id, filename, format, status, dry_run, options, report, error, created_at, finished_at, content IS NOT NULL AS has_file`;

export async function createJob(tx: Tx, ctx: Ctx, workspaceId: string, i: { filename: string; format: 'csv' | 'json' | 'yaml'; content: string }) {
  const content = i.content.replaceAll('\u0000', '');
  const header = readHeader(i.format, content);
  const { rows } = await tx.query(
    `INSERT INTO app.import_jobs (org_id, workspace_id, created_by, filename, format, content) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${JOB_COLUMNS}`,
    [ctx.orgId, workspaceId, ctx.userId, i.filename, i.format, content],
  );
  return { ...jobSummary(rows[0]), ...header };
}

/** Starts a read from LeanIX. The worker does the reading, so no transaction waits on another system. */
export async function createLeanixJob(tx: Tx, ctx: Ctx, workspaceId: string) {
  const status = await leanixImportStatus(tx);
  const unsuitable = unsuitableMessage(status);
  if (unsuitable) throw conflict(unsuitable);
  if (!status.configured) throw conflict('LeanIX is not set up yet. An Administrator can do that in Settings');
  const { rows } = await tx.query(
    `INSERT INTO app.import_jobs (org_id, workspace_id, created_by, filename, format, status, options) VALUES ($1, $2, $3, $4, 'leanix', 'queued', '{"target":"leanix-read"}') RETURNING ${JOB_COLUMNS}`,
    [ctx.orgId, workspaceId, ctx.userId, `LeanIX: ${status.workspace}`],
  );
  return jobSummary(rows[0]);
}

export async function getLeanixPreview(tx: Tx, workspaceId: string, id: string) {
  const { rows: [r] } = await tx.query(`SELECT content FROM app.import_jobs WHERE id = $1 AND workspace_id = $2 AND format = 'leanix'`, [id, workspaceId]);
  if (!r) throw notFound('Import');
  if (!r.content) throw conflict('This reading from LeanIX is no longer held. Read from LeanIX again');
  return leanixPreview(await loadMetamodel(tx), JSON.parse(r.content) as LeanixSnapshot);
}

export async function getJob(tx: Tx, workspaceId: string, id: string) {
  const { rows: [r] } = await tx.query(`SELECT ${JOB_COLUMNS} FROM app.import_jobs WHERE id = $1 AND workspace_id = $2`, [id, workspaceId]);
  if (!r) throw notFound('Import');
  return jobSummary(r);
}

export async function listJobs(tx: Tx, workspaceId: string) {
  const { rows } = await tx.query(`SELECT ${JOB_COLUMNS} FROM app.import_jobs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 20`, [workspaceId]);
  return rows.map(jobSummary);
}

export async function queueJob(tx: Tx, workspaceId: string, id: string, input: unknown) {
  const run = importRun.parse(input);
  const { rows: [r] } = await tx.query('SELECT status, format, content IS NOT NULL AS has_file FROM app.import_jobs WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [id, workspaceId]);
  if (!r) throw notFound('Import');
  if (r.status === 'queued' || r.status === 'running') throw conflict('This import is already running');
  if (!r.has_file) throw conflict('This import has already been committed. Upload the file again to run it again');
  const suits = r.format === 'leanix' ? run.options.target === 'leanix' : r.format === 'csv' ? run.options.target === 'objects' || run.options.target === 'relationships' : run.options.target === 'document';
  if (!suits) throw invalid('Those options do not suit this kind of file');
  const { rows } = await tx.query(
    `UPDATE app.import_jobs SET status = 'queued', dry_run = $2, options = $3, report = NULL, error = NULL, finished_at = NULL WHERE id = $1 RETURNING ${JOB_COLUMNS}`,
    [id, run.dryRun, JSON.stringify(run.options)],
  );
  return jobSummary(rows[0]);
}

/**
 * Claims and runs one queued import. Claiming crosses tenants, so it uses the worker role, and the
 * import itself runs in one tenant transaction as the person who started it. A crash loses nothing,
 * because the transaction rolls back and the job can be picked up again.
 */
export async function runNextImport(workerPool: Db, pool: Db, log: (e: unknown) => void = () => undefined, connectors: { fetch?: Fetch } = {}): Promise<boolean> {
  const client = await workerPool.connect();
  let job: { id: string; org_id: string; workspace_id: string; created_by: string } | undefined;
  try {
    await client.query('BEGIN');
    // Anything still marked running after this long lost its process, and its transaction rolled back with it.
    await client.query(`UPDATE app.import_jobs SET status = 'queued' WHERE status = 'running' AND heartbeat_at < now() - interval '5 minutes'`);
    const { rows } = await client.query(
      `SELECT id, org_id, workspace_id, created_by FROM app.import_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
    );
    job = rows[0];
    if (job) await client.query(`UPDATE app.import_jobs SET status = 'running', heartbeat_at = now() WHERE id = $1`, [job.id]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
  if (!job) return false;
  const heartbeat = setInterval(() => {
    void workerPool.query(`UPDATE app.import_jobs SET heartbeat_at = now() WHERE id = $1`, [job.id]).catch(log);
  }, 30_000);
  const context = { orgId: job.org_id, userId: job.created_by };
  try {
    // Reading from another system can take minutes, so it happens between transactions.
    const access = await withTx(pool, context, async (tx) => {
      const { rows: [row] } = await tx.query('SELECT options FROM app.import_jobs WHERE id = $1', [job.id]);
      if ((row.options as { target?: string }).target !== 'leanix-read') return null;
      const { rows: [member] } = await tx.query('SELECT roles FROM app.org_members WHERE org_id = $1 AND user_id = $2', [job.org_id, job.created_by]);
      if (!member?.roles.includes('admin')) throw conflict('Only an Administrator can import, and the person who started this no longer is one');
      return leanixAccess(tx, { orgId: job.org_id });
    });
    if (access) {
      const snapshot = await readLeanix(access, connectors.fetch);
      await withTx(pool, context, (tx) => tx.query(
        `UPDATE app.import_jobs SET status = 'uploaded', content = $2, options = '{}', finished_at = now() WHERE id = $1`,
        [job.id, JSON.stringify(snapshot).replaceAll('\\u0000', '')],
      ));
      return true;
    }
    await withTx(pool, context, async (tx) => {
      const { rows: [row] } = await tx.query('SELECT format, content, dry_run, options FROM app.import_jobs WHERE id = $1', [job.id]);
      const { rows: [member] } = await tx.query('SELECT roles FROM app.org_members WHERE org_id = $1 AND user_id = $2', [job.org_id, job.created_by]);
      if (!member?.roles.includes('admin')) throw conflict('Only an Administrator can import, and the person who started this no longer is one');
      const options = row.options as ImportOptions;
      const m = await loadMetamodel(tx);
      let rows: Rows;
      if (options.target === 'leanix') {
        const unsuitable = unsuitableMessage(leanixMetamodelGaps(m));
        if (unsuitable) throw conflict(unsuitable);
        rows = rowsFromLeanix(m, JSON.parse(row.content) as LeanixSnapshot, options);
      } else rows = options.target === 'document'
        ? rowsFromDocument(m, readDocument(row.format, row.content), options.matchKey)
        : rowsFromCsv(m, row.content, options);
      const ctx: Ctx = { orgId: job.org_id, userId: job.created_by, roles: ['admin'], route: 'import', correlationId: randomUUID() };
      // An import brings in what the model's authority holds, so it runs even while the model is read-only (15.19).
      const report = await withModelWrites(tx, () => executeImport(tx, ctx, job.workspace_id, rows, m, row.dry_run));
      // A committed file has done its job, so it is not kept. A dry run keeps it for the real run.
      await tx.query(
        `UPDATE app.import_jobs SET status = 'done', report = $2, finished_at = now(), content = CASE WHEN dry_run THEN content ELSE NULL END WHERE id = $1`,
        [job.id, JSON.stringify(report)],
      );
    });
  } catch (e) {
    log(e);
    const message = e instanceof Error && 'status' in e ? e.message : 'The import failed unexpectedly, and nothing was imported';
    await withTx(pool, context, (tx) => tx.query(`UPDATE app.import_jobs SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`, [job.id, message]));
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

export function startImportWorker(workerPool: Db, pool: Db, onError: (e: unknown) => void, intervalMs = 1000) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const tick = async () => {
    try {
      while (!stopped && (await runNextImport(workerPool, pool, onError)));
      // Files left behind by a dry run nobody committed are not kept for ever.
      await workerPool.query(`UPDATE app.import_jobs SET content = NULL WHERE content IS NOT NULL AND status NOT IN ('queued', 'running') AND created_at < now() - interval '7 days'`);
    } catch (e) {
      onError(e);
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
