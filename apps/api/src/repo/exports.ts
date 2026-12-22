import { csvRow, familyOf, linksCell, storedAttributes, type AttributeDef, type Metamodel } from '@flow-ea/shared';
import { connectTx, type Db, type Tx } from '../db.js';
import { loadMetamodel, toDocument } from './metamodel.js';
import { typeNodes } from './model.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const PAGE = 2000;

/** Reads one table a page at a time by id, so a large model never sits in memory as one result. */
async function* pages(tx: Tx, sql: (after: string) => string, params: unknown[]): AsyncGenerator<any[]> {
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const { rows } = await tx.query(sql(`$${params.length + 1}`), [...params, after]);
    if (rows.length === 0) return;
    yield rows;
    after = rows[rows.length - 1].id;
    if (rows.length < PAGE) return;
  }
}

interface Lookups { types: Map<string, string>; rels: Map<string, string>; statuses: Map<string, string>; domains: Map<string, string> }

async function lookups(tx: Tx, m: Metamodel, workspaceId: string): Promise<Lookups> {
  const { rows: domains } = await tx.query('SELECT id, name FROM app.domains WHERE workspace_id = $1', [workspaceId]);
  return {
    types: new Map(m.objectTypes.map((t) => [t.id, t.name])),
    rels: new Map(m.relationshipTypes.map((t) => [t.id, t.name])),
    statuses: new Map(m.objectTypes.flatMap((t) => t.statuses.map((s) => [s.id, s.name] as const))),
    domains: new Map(domains.map((d) => [d.id, d.name])),
  };
}

const objectOut = (o: any, l: Lookups) => ({
  ref: o.id, type: l.types.get(o.object_type_id), name: o.name, status: o.status_id ? l.statuses.get(o.status_id) ?? null : null,
  domain: o.domain_id ? l.domains.get(o.domain_id) ?? null : null, parent: o.parent_id, attributes: o.attributes, links: o.links,
  version: o.version, updatedAt: o.updated_at,
});
const relationshipOut = (r: any, l: Lookups) => ({ ref: r.id, type: l.rels.get(r.relationship_type_id), source: r.source_id, target: r.target_id, label: r.label ?? null, attributes: r.attributes, version: r.version });

const diagramOut = async (tx: Tx, d: any, l: Lookups) => {
  const { rows: elements } = await tx.query('SELECT object_id, x, y, width, height FROM app.diagram_elements WHERE diagram_id = $1', [d.id]);
  const { rows: edges } = await tx.query('SELECT relationship_id FROM app.diagram_edges WHERE diagram_id = $1', [d.id]);
  return {
    ref: d.id, name: d.name, description: d.description, diagramType: d.type_name, subject: d.subject_object_id, domain: d.domain_id ? l.domains.get(d.domain_id) ?? null : null,
    settings: d.settings, elements: elements.map((e) => ({ object: e.object_id, x: e.x, y: e.y, width: e.width, height: e.height })), relationships: edges.map((e) => e.relationship_id),
  };
};

/**
 * A full workspace export including the metamodel (12.4), written as it is read. One read-only
 * snapshot covers the whole file, so it stays consistent however long the download takes.
 */
export async function* exportWorkspace(db: Db, context: { orgId: string; userId: string }, workspaceId: string, name: string): AsyncGenerator<string> {
  const { tx, done } = await connectTx(db, context, { readOnlySnapshot: true });
  try {
    const m = await loadMetamodel(tx);
    const l = await lookups(tx, m, workspaceId);
    yield `{"schemaVersion":1,"kind":"flow-ea.workspace","workspace":${JSON.stringify(name)},"exportedAt":${JSON.stringify(new Date().toISOString())},`;
    yield `"metamodel":${JSON.stringify(toDocument(m))},"domains":${JSON.stringify([...l.domains.values()])},"objects":[`;
    let first = true;
    const list = (items: unknown[]) => {
      const text = items.map((x) => JSON.stringify(x)).join(',');
      const out = first ? text : `,${text}`;
      first = false;
      return out;
    };
    for await (const rows of pages(tx, (a) => `SELECT * FROM app.objects WHERE workspace_id = $1 AND id > ${a} ORDER BY id LIMIT ${PAGE}`, [workspaceId])) yield list(rows.map((o) => objectOut(o, l)));
    yield '],"relationships":[';
    first = true;
    for await (const rows of pages(tx, (a) => `SELECT * FROM app.relationships WHERE workspace_id = $1 AND id > ${a} ORDER BY id LIMIT ${PAGE}`, [workspaceId])) yield list(rows.map((r) => relationshipOut(r, l)));
    yield '],"diagrams":[';
    first = true;
    for await (const rows of pages(tx, (a) => `SELECT d.*, t.name AS type_name FROM app.diagrams d JOIN app.diagram_types t ON t.id = d.diagram_type_id WHERE d.workspace_id = $1 AND d.id > ${a} ORDER BY d.id LIMIT ${PAGE}`, [workspaceId])) {
      const out = [];
      for (const d of rows) out.push(await diagramOut(tx, d, l));
      yield list(out);
    }
    yield ']}';
  } finally {
    await done();
  }
}

/** One diagram with what it shows, plus the metamodel, in the same format as a workspace export. */
export async function exportDiagram(tx: Tx, workspaceId: string, id: string, d: any) {
  const m = await loadMetamodel(tx);
  const l = await lookups(tx, m, workspaceId);
  const { rows: objects } = await tx.query('SELECT o.* FROM app.objects o JOIN app.diagram_elements e ON e.object_id = o.id WHERE e.diagram_id = $1', [id]);
  const { rows: relationships } = await tx.query('SELECT r.* FROM app.relationships r JOIN app.diagram_edges e ON e.relationship_id = r.id WHERE e.diagram_id = $1', [id]);
  return {
    schemaVersion: 1, kind: 'flow-ea.diagram', exportedAt: new Date().toISOString(), metamodel: toDocument(m),
    objects: objects.map((o) => objectOut(o, l)), relationships: relationships.map((r) => relationshipOut(r, l)), diagrams: [await diagramOut(tx, d, l)],
  };
}

const showValue = (d: AttributeDef, v: unknown, names: Map<string, string>, emails: Map<string, string>) => {
  if (v === undefined || v === null) return '';
  if (d.type === 'reference') return names.get(String(v)) ?? v;
  if (d.type === 'user') return emails.get(String(v)) ?? v;
  if (d.type === 'multi_select' && Array.isArray(v)) return v.join('; ');
  if (d.type === 'boolean') return v ? 'yes' : 'no';
  return v;
};

async function memberEmails(tx: Tx) {
  const { rows } = await tx.query('SELECT u.id, u.email FROM app.org_members m JOIN app.users u ON u.id = m.user_id WHERE m.org_id = app.current_org()');
  return new Map(rows.map((r) => [r.id as string, r.email as string]));
}

async function referenceNames(tx: Tx, defs: AttributeDef[], rows: any[]) {
  const ids = [...new Set(defs.filter((d) => d.type === 'reference').flatMap((d) => rows.map((r) => r.attributes[d.key]).filter(Boolean)))];
  if (ids.length === 0) return new Map<string, string>();
  const { rows: found } = await tx.query('SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[])', [ids]);
  return new Map(found.map((r) => [r.id as string, r.name as string]));
}

/** One type's objects as a spreadsheet (12.6), with attributes as columns. The result imports back. */
export async function* exportObjectsCsv(db: Db, context: { orgId: string; userId: string }, workspaceId: string, objectTypeId: string): AsyncGenerator<string> {
  const { tx, done } = await connectTx(db, context, { readOnlySnapshot: true });
  try {
    const m = await loadMetamodel(tx);
    const l = await lookups(tx, m, workspaceId);
    const type = m.objectTypes.find((t) => t.id === objectTypeId);
    if (!type) return;
    const family = familyOf(await typeNodes(tx), objectTypeId);
    // Attributes that only subtypes have still get a column.
    const defs = m.objectTypes.filter((t) => family.includes(t.id)).flatMap((t) => storedAttributes(t.attributes)).filter((d, i, all) => all.findIndex((x) => x.id === d.id) === i);
    const emails = await memberEmails(tx);
    yield csvRow(['id', 'name', 'type', 'status', 'domain', 'parent', ...defs.map((d) => d.name), 'links']);
    for await (const rows of pages(tx, (a) => `SELECT * FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) AND id > ${a} ORDER BY id LIMIT ${PAGE}`, [workspaceId, family])) {
      const names = await referenceNames(tx, defs, rows);
      const parents = [...new Set(rows.map((r) => r.parent_id).filter(Boolean))];
      const parentNames = parents.length ? new Map((await tx.query('SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[])', [parents])).rows.map((r) => [r.id, r.name])) : new Map();
      yield rows.map((o) => csvRow([
        o.id, o.name, l.types.get(o.object_type_id), o.status_id ? l.statuses.get(o.status_id) : '', o.domain_id ? l.domains.get(o.domain_id) : '',
        o.parent_id ? parentNames.get(o.parent_id) : '', ...defs.map((d) => showValue(d, o.attributes[d.key], names, emails)), linksCell(o.links),
      ])).join('');
    }
  } finally {
    await done();
  }
}

/** Relationships as a spreadsheet (12.6), for one type or all of them. */
export async function* exportRelationshipsCsv(db: Db, context: { orgId: string; userId: string }, workspaceId: string, relationshipTypeId?: string): AsyncGenerator<string> {
  const { tx, done } = await connectTx(db, context, { readOnlySnapshot: true });
  try {
    const m = await loadMetamodel(tx);
    const l = await lookups(tx, m, workspaceId);
    const defs = relationshipTypeId ? m.relationshipTypes.find((t) => t.id === relationshipTypeId)?.attributes ?? [] : [];
    const emails = await memberEmails(tx);
    yield csvRow(['id', 'type', 'source id', 'source', 'target id', 'target', 'label', ...defs.map((d) => d.name)]);
    for await (const rows of pages(
      tx,
      (a) => `SELECT r.*, s.name AS source_name, g.name AS target_name FROM app.relationships r JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id
              WHERE r.workspace_id = $1 AND ($2::uuid IS NULL OR r.relationship_type_id = $2) AND r.id > ${a} ORDER BY r.id LIMIT ${PAGE}`,
      [workspaceId, relationshipTypeId ?? null],
    )) {
      const names = await referenceNames(tx, defs, rows);
      yield rows.map((r) => csvRow([
        r.id, l.rels.get(r.relationship_type_id), r.source_id, r.source_name, r.target_id, r.target_name, r.label ?? '', ...defs.map((d) => showValue(d, r.attributes[d.key], names, emails)),
      ])).join('');
    }
  } finally {
    await done();
  }
}
