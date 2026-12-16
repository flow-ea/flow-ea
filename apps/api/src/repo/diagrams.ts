import {
  CARD_HEIGHT, CARD_WIDTH, DEFAULT_DIAGRAM_SETTINGS, derivedRelationshipTypes, diagramSettings, drawnAsCard, drawsConnector, familyOf, isConnectorType, isKindOf, matrixCellOf, matrixOptions, shownMatrixOptions, type MatrixAxes, placeableTypeIds, type ConnectorLine, type ConnectorModel, type DiagramOp, type DiagramOpInput, type DiagramSettings,
  type DiagramEdited, type DiagramQuery, type DiagramSort, type DiagramType, diagramOp, connectorChoices, type ResolvedConnector, withLineEnd, withLineLabel, withCardAttributes, withoutMember, withoutLinesTo,
  HIERARCHY_MAX_CARDS, hierarchicalRelationshipTypes, hierarchyPositions, hierarchyRootTypeIds, walkHierarchy, type HierarchyEnds, type HierarchyLinks, type HierarchyRequest,
  ACCESS, hasAccess, SUBJECT_MAX_CARDS, aroundBox, type NestedPlacement, boundarySize, centreWithin, drawnBoundary, insideBox,
} from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import { noticeAfterCommit, type Tx } from '../db.js';
import { AppError, conflict, invalid, notFound } from '../errors.js';
import { connectorModel, connectorObjectTypes, findLines } from './connectorLines.js';
import { assertWorkspace, getObject, hierarchyChildren, toObject, toRelationship, typeNodes } from './model.js';
import { closeFindingsForDiagram } from './reviews.js';
import { like, Sql, typeChoiceWhere } from './sql.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const toDiagram = (r: any) => ({
  id: r.id, workspaceId: r.workspace_id, diagramTypeId: r.diagram_type_id, subjectObjectId: r.subject_object_id, domainId: r.domain_id ?? null,
  name: r.name, description: r.description, settings: withDefaults(r.settings), pinned: r.pinned, version: r.version,
  views: r.view_count, edits: r.edit_count, createdAt: r.created_at, updatedAt: r.updated_at,
});
const withDefaults = (s: unknown): DiagramSettings => diagramSettings.parse({ ...DEFAULT_DIAGRAM_SETTINGS, ...(s as object) });

async function checkDomain(tx: Tx, workspaceId: string, domainId: string | null | undefined) {
  if (!domainId) return;
  const { rows } = await tx.query('SELECT 1 FROM app.domains WHERE id = $1 AND workspace_id = $2', [domainId, workspaceId]);
  if (!rows[0]) throw invalid('That domain does not exist in this workspace', [{ field: 'domainId', message: 'Choose a domain from this workspace' }]);
}

/** Every relationship type that can join a matrix's axes, by name, with those read through a connector type last (2.18). */
async function matrixModel(tx: Tx, axes: MatrixAxes) {
  const cm = await connectorModel(tx);
  const { rows } = await tx.query('SELECT id, name, inverse_name, source_type_id, target_type_id FROM app.relationship_types ORDER BY lower(name), id');
  const stored = rows.map((r) => ({
    id: r.id as string, name: r.name as string, inverseName: r.inverse_name as string,
    sourceTypeId: r.source_type_id as string, targetTypeId: r.target_type_id as string, derived: false,
  }));
  const derived = derivedRelationshipTypes(cm).map(({ id, name, inverseName, sourceTypeId, targetTypeId }) => ({ id, name, inverseName, sourceTypeId, targetTypeId, derived: true }));
  return { cm, options: matrixOptions(cm.objectTypes, [...stored, ...derived], axes) };
}

/** A matrix needs a type for each axis, and a catalogue one type, all within what the diagram type allows (3.14, 3.15). */
async function viewSettings(tx: Tx, type: DiagramType & { name: string }, i: { matrix?: DiagramSettings['matrix']; catalogue?: DiagramSettings['catalogue'] | undefined }) {
  const nodes = await typeNodes(tx);
  const permitted = (typeId: string) => type.objectTypeIds.some((t) => isKindOf(nodes, typeId, t));
  const refuse = (field: string, message: string) => invalid(message, [{ field, message }]);
  if (type.renderer === 'matrix') {
    if (!i.matrix) throw refuse('matrix', 'Choose a type for each axis of the matrix');
    if (!permitted(i.matrix.rowTypeId) || !permitted(i.matrix.columnTypeId)) throw refuse('matrix', `${type.name} diagrams cannot show that object type`);
    const joining = new Set((await matrixModel(tx, i.matrix)).options.map((o) => o.type.id));
    if (i.matrix.relationshipTypeIds.some((id) => !joining.has(id))) throw refuse('matrix', 'Choose relationships that join the two axes');
    return { matrix: i.matrix };
  }
  if (type.renderer === 'catalogue') {
    if (!i.catalogue) throw refuse('catalogue', 'Choose the object type for this catalogue');
    if (!permitted(i.catalogue.objectTypeId)) throw refuse('catalogue', `${type.name} diagrams cannot show that object type`);
    return { catalogue: i.catalogue };
  }
  return {};
}

export async function loadDefaults(tx: Tx): Promise<DiagramSettings> {
  const { rows } = await tx.query('SELECT diagram_defaults FROM app.organisations WHERE id = app.current_org()');
  return withDefaults(rows[0].diagram_defaults);
}

export async function saveDefaults(tx: Tx, ctx: Ctx, input: Partial<DiagramSettings>): Promise<DiagramSettings> {
  const next = { ...(await loadDefaults(tx)), ...input };
  await tx.query('UPDATE app.organisations SET diagram_defaults = $2 WHERE id = $1', [ctx.orgId, JSON.stringify(next)]);
  return next;
}

/**
 * Whether a diagram draws this connector line (3.24): its type allows the connector's type, and the
 * connector object is not drawn as a card here, as the diagram's subject (3.25) or by choice (3.38).
 */
const drawsLine = (m: ConnectorModel, type: Pick<DiagramType, 'objectTypeIds'>, isCard: (objectId: string) => boolean, l: { objectId: string; objectTypeId: string }) =>
  !isCard(l.objectId) && drawsConnector(m, type, l.objectTypeId);

/** Which objects a diagram row draws as cards though their type is drawn as a connector (3.25, 3.38). */
const cardsOf = (d: { subject_object_id: string | null; settings: unknown }) => {
  const settings = withDefaults(d.settings);
  return (objectId: string) => drawnAsCard(settings, d.subject_object_id, objectId);
};
/** Only the subject: the lines a connector object switched to a card would draw as a connector again (3.38). */
const subjectOnly = (d: { subject_object_id: string | null }) => (objectId: string) => objectId === d.subject_object_id;

/** The connector types this diagram draws as cards, because one of their objects on it was switched to a card (3.38). */
async function cardTypesOf(tx: Tx, diagramId: string, settings: Pick<DiagramSettings, 'cards'>): Promise<Set<string>> {
  if (settings.cards.length === 0) return new Set();
  const { rows } = await tx.query(
    `SELECT DISTINCT o.object_type_id AS v FROM app.objects o JOIN app.diagram_elements e ON e.object_id = o.id
     WHERE e.diagram_id = $1 AND o.id = ANY($2::uuid[])`, [diagramId, settings.cards],
  );
  return new Set(rows.map((r) => r.v as string));
}

const lineOf = (l: ConnectorLine): ConnectorLine => ({ id: l.id, objectId: l.objectId, sourceId: l.sourceId, targetId: l.targetId });

async function loadDiagramType(tx: Tx, id: string): Promise<(DiagramType & { name: string }) | null> {
  const { rows: [d] } = await tx.query('SELECT * FROM app.diagram_types WHERE id = $1', [id]);
  if (!d) return null;
  const objects = await tx.query('SELECT object_type_id AS v FROM app.diagram_type_object_types WHERE diagram_type_id = $1', [id]);
  return {
    id: d.id, name: d.name, description: d.description, renderer: d.renderer, defaultLayout: d.default_layout, showLegend: d.show_legend,
    objectTypeIds: objects.rows.map((r) => r.v),
  };
}

export async function createDiagram(tx: Tx, ctx: Ctx, workspaceId: string, i: {
  name: string; description: string; diagramTypeId: string; subjectObjectId?: string | null | undefined; domainId?: string | null | undefined;
  matrix?: DiagramSettings['matrix']; catalogue?: DiagramSettings['catalogue'] | undefined; hierarchy?: HierarchyRequest | undefined;
  /** Object types to leave out of the subject's neighbours (3.31). */
  excludeObjectTypeIds?: string[] | undefined;
}) {
  await assertWorkspace(tx, workspaceId);
  const type = await loadDiagramType(tx, i.diagramTypeId);
  if (!type) throw invalid('That diagram type does not exist', [{ field: 'diagramTypeId', message: 'Choose a diagram type' }]);
  const view = await viewSettings(tx, type, i);
  await checkDomain(tx, workspaceId, i.domainId);
  if (i.subjectObjectId) {
    await getObject(tx, workspaceId, i.subjectObjectId).catch(() => {
      throw invalid('That subject object does not exist in this workspace', [{ field: 'subjectObjectId', message: 'Choose an object from this workspace' }]);
    });
    await refuseSecondSubject(tx, workspaceId, i.subjectObjectId, null);
  }
  const hierarchy = i.hierarchy ? await planHierarchy(tx, workspaceId, type, i.hierarchy, i.subjectObjectId) : null;
  const { rows } = await tx.query(
    `INSERT INTO app.diagrams (org_id, workspace_id, diagram_type_id, subject_object_id, name, description, settings, domain_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [ctx.orgId, workspaceId, i.diagramTypeId, i.subjectObjectId ?? null, i.name, i.description,
      JSON.stringify({ ...(await loadDefaults(tx)), legend: type.showLegend, ...view, ...(hierarchy ? { showContainment: true, hierarchy: hierarchy.links } : {}) }), i.domainId ?? null],
  );
  const d = toDiagram(rows[0]);
  await tx.query('INSERT INTO app.diagram_contributors (org_id, diagram_id, user_id) VALUES ($1, $2, $3)', [ctx.orgId, d.id, ctx.userId]);
  await recordChange(tx, ctx, { kind: 'diagram', id: d.id, workspaceId, action: 'created', after: d });
  if (hierarchy) {
    await applyOps(tx, ctx, workspaceId, d.id, hierarchy.ops);
    return { ...d, hierarchyLeftOut: hierarchy.leftOut };
  }
  // A subject is drawn as its boundary, with its children inside and its neighbours outside, less any types left out (3.31).
  if (d.subjectObjectId && type.renderer === 'graph') {
    const plan = await subjectPlan(tx, workspaceId, d.id, 'everything', new Set(i.excludeObjectTypeIds ?? []));
    if (plan.ops.length) await applyOps(tx, ctx, workspaceId, d.id, plan.ops.map((op) => diagramOp.parse(op)));
    return { ...d, subjectLeftOut: plan.leftOut };
  }
  return d;
}

/** Works out a hierarchy diagram's cards and where they go (3.30), or refuses. Placing them is left to applyOps, whose rules still hold. */
async function planHierarchy(tx: Tx, workspaceId: string, type: DiagramType & { name: string }, h: HierarchyRequest, subjectObjectId: string | null | undefined) {
  const refuse = (message: string) => invalid(message, [{ field: 'hierarchy', message }]);
  if (type.renderer !== 'graph') throw refuse('Only a graph diagram can draw a hierarchy');
  if (subjectObjectId) throw refuse('A hierarchy diagram starts from its root objects, so it has no subject');
  const placing = await metamodelForPlacing(tx);
  const relationshipType = hierarchicalRelationshipTypes<HierarchyEnds>(placing, type).find((r) => r.id === h.relationshipTypeId);
  if (!relationshipType) throw refuse(`${type.name} diagrams cannot draw a hierarchy from that relationship type`);
  const cm = await connectorModel(tx);
  const allowed = new Set(type.objectTypeIds.flatMap((t) => familyOf(placing.objectTypes, t)));
  const rootTypes = hierarchyRootTypeIds(placing, type, relationshipType, h.parentIsSource);
  const { rows: roots } = await tx.query(
    'SELECT id, object_type_id FROM app.objects WHERE id = ANY($1::uuid[]) AND workspace_id = $2 ORDER BY lower(name), id', [h.rootObjectIds, workspaceId],
  );
  if (roots.length !== new Set(h.rootObjectIds).size) throw refuse('A root object does not exist in this workspace');
  if (roots.some((r) => !rootTypes.has(r.object_type_id) || isConnectorType(cm, r.object_type_id))) throw refuse('A root object cannot be the parent in that relationship on this diagram');
  const plan = await walkHierarchy(
    roots.map((r) => r.id as string), h.depth,
    (parentIds) => hierarchyChildren(tx, workspaceId, h.relationshipTypeId, h.parentIsSource, parentIds),
    (typeId) => allowed.has(typeId) && !isConnectorType(cm, typeId),
  );
  if (plan.tooLarge) throw refuse(`That would draw at least ${plan.cards.length.toLocaleString('en-GB')} cards, and a hierarchy diagram can have ${HIERARCHY_MAX_CARDS.toLocaleString('en-GB')}. Choose a smaller depth or fewer roots`);
  const at = hierarchyPositions(plan.cards, plan.links);
  const ops = plan.cards.map((objectId): DiagramOp => ({ op: 'place_object', objectId, ...at.get(objectId)!, width: CARD_WIDTH, height: CARD_HEIGHT, autoEdges: true }));
  return { ops, links: plan.links, leftOut: plan.leftOut };
}

/** Only entries whose relationship is still there and still joins those two objects, so a hierarchy diagram follows the model (3.30). */
async function currentHierarchy(tx: Tx, links: HierarchyLinks): Promise<HierarchyLinks> {
  const { rows } = await tx.query('SELECT id, source_id, target_id FROM app.relationships WHERE id = ANY($1::uuid[])', [Object.values(links).map((l) => l.relationshipId)]);
  const found = new Map(rows.map((r) => [r.id as string, r]));
  return Object.fromEntries(Object.entries(links).filter(([child, l]) => {
    const r = found.get(l.relationshipId);
    return r && ((r.source_id === l.parentId && r.target_id === child) || (r.target_id === l.parentId && r.source_id === child));
  }));
}

const SORT_SQL: Record<DiagramSort, string> = {
  name: 'lower(d.name)',
  type: 'lower(t.name)',
  subject: 'lower(s.name)',
  contributors: 'contributor_count',
  lastEdit: 'd.updated_at',
  views: 'd.view_count',
  edits: 'd.edit_count',
};

const EDITED_SQL: Record<DiagramEdited, string> = {
  week: `d.updated_at >= now() - interval '7 days'`,
  month: `d.updated_at >= now() - interval '30 days'`,
  quarter: `d.updated_at >= now() - interval '90 days'`,
  stale: `d.updated_at < now() - interval '180 days'`,
};

/** A page of diagrams and how many match in all (3.16). `userId` is whose diagrams `mine` means. */
export async function queryDiagrams(tx: Tx, workspaceId: string, userId: string, f: Omit<DiagramQuery, 'sort' | 'dir' | 'limit' | 'offset'> & {
  subjectObjectId?: string | undefined; sort: DiagramSort; dir: 'asc' | 'desc'; limit: number; offset: number;
}) {
  await assertWorkspace(tx, workspaceId);
  const sql = new Sql();
  sql.add(`d.workspace_id = ${sql.p(workspaceId)}`);
  if (f.q) {
    const q = sql.p(like(f.q));
    sql.add(`(d.name ILIKE ${q} OR d.description ILIKE ${q} OR s.name ILIKE ${q})`);
  }
  if (f.diagramTypeId) sql.add(`d.diagram_type_id = ${sql.p(f.diagramTypeId)}`);
  if (f.domainId === 'none') sql.add('d.domain_id IS NULL');
  else if (f.domainId) sql.add(`d.domain_id = ${sql.p(f.domainId)}`);
  if (f.subjectObjectId) sql.add(`d.subject_object_id = ${sql.p(f.subjectObjectId)}`);
  if (f.objectTypeIds || f.typeRelationships?.length) typeChoiceWhere(sql, 's', await typeNodes(tx), f);
  if (f.showsObjectId) {
    const o = sql.p(f.showsObjectId);
    sql.add(`(d.subject_object_id = ${o} OR EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = d.id AND e.object_id = ${o}))`);
  }
  if (f.mine) sql.add(`EXISTS (SELECT 1 FROM app.diagram_contributors c WHERE c.diagram_id = d.id AND c.user_id = ${sql.p(userId)})`);
  if (f.edited) sql.add(EDITED_SQL[f.edited]);
  const from = `FROM app.diagrams d
     JOIN app.diagram_types t ON t.id = d.diagram_type_id
     LEFT JOIN app.objects s ON s.id = d.subject_object_id
     WHERE ${sql.whereSql}`;
  const { rows: [{ total }] } = await tx.query(`SELECT count(*)::int AS total ${from}`, sql.params);
  // The sort and direction interpolated here come from the fixed lists above and in the route's schema.
  const { rows } = await tx.query(
    `SELECT d.*, t.name AS type_name, s.name AS subject_name,
       (SELECT count(*)::int FROM app.diagram_contributors c WHERE c.diagram_id = d.id) AS contributor_count,
       (SELECT coalesce(json_agg(u.display_name ORDER BY u.display_name), '[]'::json)
          FROM app.diagram_contributors c JOIN app.users u ON u.id = c.user_id WHERE c.diagram_id = d.id) AS contributors
     ${from}
     ORDER BY d.pinned DESC, ${SORT_SQL[f.sort]} ${f.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, d.id
     LIMIT ${sql.p(f.limit)} OFFSET ${sql.p(f.offset)}`,
    sql.params,
  );
  return {
    items: rows.map((r) => ({ ...toDiagram(r), typeName: r.type_name, subjectName: r.subject_name, contributors: r.contributors })),
    total: total as number,
  };
}

export async function listDiagrams(tx: Tx, workspaceId: string, userId: string, f: Parameters<typeof queryDiagrams>[3]) {
  return (await queryDiagrams(tx, workspaceId, userId, f)).items;
}

async function diagramRow(tx: Tx, workspaceId: string, id: string, lock = false) {
  const { rows: [d] } = await tx.query(`SELECT * FROM app.diagrams WHERE id = $1 AND workspace_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [id, workspaceId]);
  if (!d) throw notFound('Diagram');
  return d;
}

export const getDiagramInfo = async (tx: Tx, workspaceId: string, id: string) => toDiagram(await diagramRow(tx, workspaceId, id));

/** Everything the canvas needs in one request, so opening a diagram stays fast (N2). */
export async function loadDiagram(tx: Tx, workspaceId: string, id: string) {
  const d = await diagramRow(tx, workspaceId, id);
  const type = (await loadDiagramType(tx, d.diagram_type_id))!;
  const cm = await connectorModel(tx);
  const { rows: placedObjects } = await tx.query(
    'SELECT o.* FROM app.objects o JOIN app.diagram_elements e ON e.object_id = o.id WHERE e.diagram_id = $1', [id],
  );
  // A connector object is drawn as lines, so a card of one only shows as the subject or where switched to a card (3.38). Its placement is kept (1.20).
  const isCard = cardsOf(d);
  const objects = placedObjects.filter((o) => isCard(o.id) || !isConnectorType(cm, o.object_type_id));
  const shown = new Set(objects.map((o) => o.id as string));
  const { rows: elements } = (await tx.query(
    'SELECT object_id, x, y, width, height FROM app.diagram_elements WHERE diagram_id = $1', [id],
  ));
  const { rows: lineRows } = await tx.query('SELECT relationship_id FROM app.diagram_connectors WHERE diagram_id = $1', [id]);
  const lines = (await findLines(tx, cm, workspaceId, { consumerRelationshipIds: lineRows.map((r) => r.relationship_id) }))
    .filter((l) => shown.has(l.sourceId) && shown.has(l.targetId) && drawsLine(cm, type, isCard, l));
  const { rows: connectorObjects } = await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[])', [[...new Set(lines.map((l) => l.objectId))]]);
  const { rows: relationships } = await tx.query(
    'SELECT r.* FROM app.relationships r JOIN app.diagram_edges e ON e.relationship_id = r.id WHERE e.diagram_id = $1', [id],
  );
  const subject = d.subject_object_id ? await getObject(tx, workspaceId, d.subject_object_id) : null;
  // What each card can drill into (3.9), and who belongs to any lane decided by a relationship (3.13).
  const { rows: drill } = await tx.query(
    `SELECT e.object_id AS id,
       (SELECT count(*)::int FROM app.objects c WHERE c.parent_id = e.object_id) AS children,
       (SELECT x.id FROM app.diagrams x WHERE x.subject_object_id = e.object_id AND x.workspace_id = $2) AS diagram_id
     FROM app.diagram_elements e WHERE e.diagram_id = $1`,
    [id, workspaceId],
  );
  const subjectChildren = subject ? (await subjectChildRows(tx, workspaceId, subject.id)).map((c) => c.id as string) : [];
  const parentDiagram = subject ? await parentDiagramOf(tx, workspaceId, subject.id) : null;
  const settings = withDefaults(d.settings);
  const boundaryMembers: Record<string, string[]> = {};
  for (const b of settings.boundaries) {
    if (b.rule?.kind !== 'relationship') continue;
    const { rows } = await tx.query(
      `SELECT CASE WHEN r.source_id = $2 THEN r.target_id ELSE r.source_id END AS id FROM app.relationships r
       WHERE r.relationship_type_id = $1 AND (r.source_id = $2 OR r.target_id = $2)`,
      [b.rule.relationshipTypeId, b.rule.objectId],
    );
    boundaryMembers[b.id] = rows.map((r) => r.id);
  }
  const hierarchy = settings.hierarchy ? { hierarchy: await currentHierarchy(tx, settings.hierarchy) } : {};
  return {
    diagram: { ...toDiagram(d), settings: { ...settings, ...hierarchy } },
    subject,
    subjectChildren,
    parentDiagram,
    boundaryMembers,
    drill: drill.filter((x) => x.children > 0 || x.diagram_id).map((x) => ({ objectId: x.id, children: x.children, diagramId: x.diagram_id ?? null })),
    elements: elements.filter((e) => shown.has(e.object_id)).map((e) => ({ objectId: e.object_id, x: e.x, y: e.y, width: e.width, height: e.height })),
    objects: objects.map(toObject),
    relationships: relationships.map(toRelationship),
    connectors: lines.map(lineOf),
    connectorObjects: connectorObjects.map(toObject),
  };
}

export async function updateDiagram(tx: Tx, ctx: Ctx, workspaceId: string, id: string, i: {
  name?: string | undefined; description?: string | undefined; subjectObjectId?: string | null | undefined; pinned?: boolean | undefined; domainId?: string | null | undefined;
}) {
  const b = await diagramRow(tx, workspaceId, id, true);
  await checkDomain(tx, workspaceId, i.domainId);
  if (i.subjectObjectId) {
    await getObject(tx, workspaceId, i.subjectObjectId).catch(() => {
      throw invalid('That subject object does not exist in this workspace', [{ field: 'subjectObjectId', message: 'Choose an object from this workspace' }]);
    });
    await refuseSecondSubject(tx, workspaceId, i.subjectObjectId, id);
  }
  const { rows } = await tx.query(
    `UPDATE app.diagrams SET name = $2, description = $3, subject_object_id = $4, pinned = $5, domain_id = $6, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, i.name ?? b.name, i.description ?? b.description, i.subjectObjectId === undefined ? b.subject_object_id : i.subjectObjectId, i.pinned ?? b.pinned,
      i.domainId === undefined ? b.domain_id : i.domainId],
  );
  const d = toDiagram(rows[0]);
  await recordChange(tx, ctx, { kind: 'diagram', id, workspaceId, action: 'updated', before: toDiagram(b), after: d });
  if (d.subjectObjectId === b.subject_object_id) return d;
  // The old subject's boundary goes, and what was inside it stays as ordinary cards (3.18). A new one is drawn round what is there.
  const ops: DiagramOp[] = [];
  if (b.subject_object_id) {
    const { rows: placed } = await tx.query('SELECT 1 FROM app.diagram_elements WHERE diagram_id = $1 AND object_id = $2', [id, b.subject_object_id]);
    if (placed[0]) ops.push({ op: 'remove_object', objectId: b.subject_object_id, undo: true });
  }
  if (ops.length) await applyOps(tx, ctx, workspaceId, id, ops);
  const type = (await loadDiagramType(tx, d.diagramTypeId))!;
  if (d.subjectObjectId && type.renderer === 'graph') {
    const plan = await subjectPlan(tx, workspaceId, id, 'everything');
    if (plan.ops.length) await applyOps(tx, ctx, workspaceId, id, plan.ops.map((op) => diagramOp.parse(op)));
  }
  return toDiagram(await diagramRow(tx, workspaceId, id));
}

/** Deletes the diagram only. Its objects and relationships stay in the model (3.17). */
export async function deleteDiagram(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const b = await diagramRow(tx, workspaceId, id, true);
  await closeFindingsForDiagram(tx, ctx, id);
  await tx.query('DELETE FROM app.diagrams WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'diagram', id, workspaceId, action: 'deleted', before: toDiagram(b) });
}

export async function duplicateDiagram(tx: Tx, ctx: Ctx, workspaceId: string, id: string) {
  const b = await diagramRow(tx, workspaceId, id);
  const { rows } = await tx.query(
    `INSERT INTO app.diagrams (org_id, workspace_id, diagram_type_id, subject_object_id, name, description, settings, domain_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    // An object is the subject of one diagram at most, so the copy has none (3.33), and its boundary becomes an ordinary card.
    [ctx.orgId, workspaceId, b.diagram_type_id, null, `${b.name} copy`, b.description, JSON.stringify(b.settings), b.domain_id],
  );
  const d = toDiagram(rows[0]);
  await tx.query(
    `INSERT INTO app.diagram_elements (org_id, diagram_id, object_id, x, y, width, height)
     SELECT org_id, $2, object_id, x, y, width, height FROM app.diagram_elements WHERE diagram_id = $1`, [id, d.id],
  );
  await tx.query(
    `INSERT INTO app.diagram_edges (org_id, diagram_id, relationship_id)
     SELECT org_id, $2, relationship_id FROM app.diagram_edges WHERE diagram_id = $1`, [id, d.id],
  );
  await tx.query(
    `INSERT INTO app.diagram_connectors (org_id, diagram_id, relationship_id)
     SELECT org_id, $2, relationship_id FROM app.diagram_connectors WHERE diagram_id = $1`, [id, d.id],
  );
  await tx.query('INSERT INTO app.diagram_contributors (org_id, diagram_id, user_id) VALUES ($1, $2, $3)', [ctx.orgId, d.id, ctx.userId]);
  await recordChange(tx, ctx, { kind: 'diagram', id: d.id, workspaceId, action: 'created', after: d });
  return d;
}

export async function recordView(tx: Tx, workspaceId: string, id: string) {
  const res = await tx.query('UPDATE app.diagrams SET view_count = view_count + 1 WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
  if (res.rowCount === 0) throw notFound('Diagram');
}

// ---- Operations

async function metamodelForPlacing(tx: Tx) {
  const { rows } = await tx.query('SELECT id, source_type_id, target_type_id, containment FROM app.relationship_types');
  return {
    objectTypes: await typeNodes(tx),
    relationshipTypes: rows.map((r) => ({ id: r.id, sourceTypeId: r.source_type_id, targetTypeId: r.target_type_id, containment: r.containment })) as never[],
  };
}

/** What a diagram could take right now, by the same rule that applyOps enforces (3.4). */
export async function addableToDiagram(tx: Tx, workspaceId: string, id: string) {
  const d = await diagramRow(tx, workspaceId, id);
  const type = (await loadDiagramType(tx, d.diagram_type_id))!;
  const subjectTypeId: string | null = d.subject_object_id
    ? (await tx.query('SELECT object_type_id FROM app.objects WHERE id = $1', [d.subject_object_id])).rows[0].object_type_id
    : null;
  const { rows } = await tx.query(
    'SELECT DISTINCT o.object_type_id AS v FROM app.diagram_elements e JOIN app.objects o ON o.id = e.object_id WHERE e.diagram_id = $1', [id],
  );
  const typeIds = [...placeableTypeIds(await metamodelForPlacing(tx), type, subjectTypeId, rows.map((r) => r.v as string))];
  return { typeIds, subjectId: d.subject_object_id as string | null };
}

/** Places an object to the right of everything on a diagram, with its relationships to what is there, where nobody has chosen a place (14.32). */
export async function placeBeside(tx: Tx, workspaceId: string, id: string, objectId: string): Promise<DiagramOp[]> {
  await diagramRow(tx, workspaceId, id);
  const { rows: [box] } = await tx.query(
    'SELECT max(e.x + e.width) AS right, min(e.y) AS top FROM app.diagram_elements e JOIN app.objects o ON o.id = e.object_id WHERE e.diagram_id = $1', [id]);
  return [diagramOp.parse({ op: 'place_object', objectId, x: box.right === null ? 0 : Number(box.right) + 60, y: Number(box.top ?? 0), width: CARD_WIDTH, height: CARD_HEIGHT, autoEdges: true })];
}

/**
 * Applies a batch of canvas changes as one step and returns the operations that undo it.
 * Each operation is checked against the metamodel here, so a client cannot draw anything invalid.
 */
export async function applyOps(tx: Tx, ctx: Ctx, workspaceId: string, id: string, ops: DiagramOp[], batchId?: string) {
  const d = await diagramRow(tx, workspaceId, id, true);
  const type = (await loadDiagramType(tx, d.diagram_type_id))!;
  const placing = await metamodelForPlacing(tx);
  const subjectTypeId: string | null = d.subject_object_id
    ? (await tx.query('SELECT object_type_id FROM app.objects WHERE id = $1', [d.subject_object_id])).rows[0].object_type_id
    : null;

  const placedTypes = async (): Promise<string[]> => (await tx.query(
    `SELECT DISTINCT o.object_type_id AS v FROM app.diagram_elements e JOIN app.objects o ON o.id = e.object_id WHERE e.diagram_id = $1`, [id],
  )).rows.map((r) => r.v);

  const inverse: DiagramOpInput[] = [];
  let settings = withDefaults(d.settings);
  // Read through the settings as the batch has left them, so a batch can switch a connector to a card and back (3.38).
  const isCard = (objectId: string) => drawnAsCard(settings, d.subject_object_id, objectId);
  const cardsAtStart = new Set(settings.cards);
  const added = { edges: [] as string[], connectors: [] as ConnectorLine[] };
  const cm = await connectorModel(tx);

  let children: Set<string> | null = null;
  const childrenNow = async () => {
    children ??= new Set((await subjectChildRows(tx, workspaceId, d.subject_object_id)).map((c) => c.id as string));
    return children;
  };

  const isPlaced = async (objectId: string) =>
    (await tx.query('SELECT 1 FROM app.diagram_elements WHERE diagram_id = $1 AND object_id = $2', [id, objectId])).rows.length > 0;

  /** Adds a connector line (3.24). Returns false if the diagram cannot draw it or already does. */
  const placeLine = async (l: ConnectorLine & { objectTypeId: string }) => {
    if (!drawsLine(cm, type, isCard, l) || !(await isPlaced(l.sourceId)) || !(await isPlaced(l.targetId))) return false;
    const res = await tx.query(
      'INSERT INTO app.diagram_connectors (org_id, diagram_id, relationship_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [ctx.orgId, id, l.id],
    );
    if (res.rowCount !== 0) added.connectors.push(lineOf(l));
    return res.rowCount !== 0;
  };

  const placeEdge = async (relationshipId: string) => {
    const { rows: [r] } = await tx.query(
      `SELECT r.id,
         EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = $2 AND e.object_id = r.source_id) AS has_source,
         EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = $2 AND e.object_id = r.target_id) AS has_target
       FROM app.relationships r
       WHERE r.id = $1 AND r.workspace_id = $3`,
      [relationshipId, id, workspaceId],
    );
    if (!r) throw invalid('That relationship does not exist in this workspace');
    if (!r.has_source || !r.has_target) throw invalid('Both of its objects must be on the diagram first');
    const res = await tx.query(
      'INSERT INTO app.diagram_edges (org_id, diagram_id, relationship_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [ctx.orgId, id, relationshipId],
    );
    if (res.rowCount !== 0) added.edges.push(relationshipId);
    return res.rowCount !== 0;
  };

  // Inverses are collected in reverse, so undoing replays them in the opposite order.
  for (const op of ops) {
    switch (op.op) {
      case 'place_object': {
        const { rows: [o] } = await tx.query(
          `SELECT o.id, o.name, o.object_type_id, t.name AS type_name FROM app.objects o JOIN app.object_types t ON t.id = o.object_type_id
           WHERE o.id = $1 AND o.workspace_id = $2 FOR SHARE OF o`,
          [op.objectId, workspaceId],
        );
        if (!o) throw invalid('That object does not exist in this workspace');
        const connectorCard = isConnectorType(cm, o.object_type_id);
        if (connectorCard && !isCard(op.objectId)) {
          throw invalid(`${o.type_name} objects are drawn as lines between the objects they connect, so add those instead`);
        }
        // A connector object keeps a placement it had before it was drawn as lines (1.20). Drawn as a card now, it starts afresh (3.38).
        if (connectorCard && op.objectId !== d.subject_object_id && !cardsAtStart.has(op.objectId)) {
          await tx.query('DELETE FROM app.diagram_elements WHERE diagram_id = $1 AND object_id = $2', [id, op.objectId]);
        }
        const placeable = placeableTypeIds(placing, type, subjectTypeId, await placedTypes());
        if (op.objectId !== d.subject_object_id && !placeable.has(o.object_type_id)) {
          throw invalid(type.objectTypeIds.includes(o.object_type_id)
            ? `${o.type_name} objects cannot go on this diagram yet. Nothing here connects to them in the metamodel`
            : `${type.name} diagrams cannot show ${o.type_name} objects`);
        }
        const res = await tx.query(
          `INSERT INTO app.diagram_elements (org_id, diagram_id, object_id, x, y, width, height)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
          [ctx.orgId, id, op.objectId, op.x, op.y, op.width, op.height],
        );
        if (res.rowCount === 0) throw conflict(`${o.name} is already on this diagram`);
        inverse.unshift({ op: 'remove_object', objectId: op.objectId, undo: true });
        if (op.autoEdges) {
          const { rows } = await tx.query(
            `SELECT r.id FROM app.relationships r
             WHERE (r.source_id = $1 AND r.target_id IN (SELECT object_id FROM app.diagram_elements WHERE diagram_id = $2))
                OR (r.target_id = $1 AND r.source_id IN (SELECT object_id FROM app.diagram_elements WHERE diagram_id = $2))`,
            [op.objectId, id],
          );
          for (const r of rows) await placeEdge(r.id);
          for (const l of await findLines(tx, cm, workspaceId, { endIds: [op.objectId] })) await placeLine(l);
        }
        break;
      }
      case 'move_elements': {
        const before: { objectId: string; x: number; y: number; width: number; height: number }[] = [];
        for (const m of op.moves) {
          const { rows: [e] } = await tx.query(
            `SELECT x, y, width, height FROM app.diagram_elements WHERE diagram_id = $1 AND object_id = $2 FOR UPDATE`, [id, m.objectId],
          );
          if (!e) throw invalid('That object is not on this diagram');
          before.push({ objectId: m.objectId, x: e.x, y: e.y, width: e.width, height: e.height });
          await tx.query(
            'UPDATE app.diagram_elements SET x = $3, y = $4, width = $5, height = $6 WHERE diagram_id = $1 AND object_id = $2',
            [id, m.objectId, m.x, m.y, m.width ?? e.width, m.height ?? e.height],
          );
        }
        inverse.unshift({ op: 'move_elements', moves: before });
        break;
      }
      case 'remove_object': {
        // The subject is drawn as the boundary, and its children inside it, for as long as they are (3.32).
        if (!op.undo && d.subject_object_id && (op.objectId === d.subject_object_id || (await childrenNow()).has(op.objectId))) {
          const { rows: [names] } = await tx.query('SELECT (SELECT name FROM app.objects WHERE id = $1) AS object, (SELECT name FROM app.objects WHERE id = $2) AS subject', [op.objectId, d.subject_object_id]);
          throw invalid(op.objectId === d.subject_object_id
            ? `${names.subject} is this diagram's subject, so it is drawn as the boundary. To take it off, remove the subject in the diagram's details`
            : `${names.object} is a child of ${names.subject}, so it stays inside the boundary. Take it out of ${names.subject}, or delete it from the model, to remove it`);
        }
        const { rows: [e] } = await tx.query(
          'DELETE FROM app.diagram_elements WHERE diagram_id = $1 AND object_id = $2 RETURNING x, y, width, height', [id, op.objectId],
        );
        if (!e) throw invalid('That object is not on this diagram');
        const { rows: edges } = await tx.query(
          `DELETE FROM app.diagram_edges de USING app.relationships r
           WHERE de.diagram_id = $1 AND de.relationship_id = r.id AND (r.source_id = $2 OR r.target_id = $2)
           RETURNING de.relationship_id`,
          [id, op.objectId],
        );
        const ending = (await findLines(tx, cm, workspaceId, { endIds: [op.objectId] })).map((l) => l.id);
        const { rows: lines } = await tx.query(
          'DELETE FROM app.diagram_connectors WHERE diagram_id = $1 AND relationship_id = ANY($2::uuid[]) RETURNING relationship_id', [id, ending],
        );
        // Off the diagram, it is in no drawn boundary any more (3.39), and the lines drawn to it go (3.40), until undo puts them back.
        const boundaries = withoutMember(settings.boundaries, op.objectId);
        const drawnLines = withoutLinesTo(settings.drawnLines ?? [], new Set([op.objectId]));
        const regrouped: DiagramOpInput[] = [];
        if (boundaries !== settings.boundaries) regrouped.push({ op: 'update_settings', settings: { boundaries: settings.boundaries } });
        if (drawnLines !== settings.drawnLines) regrouped.push({ op: 'update_settings', settings: { drawnLines: settings.drawnLines } });
        settings = { ...settings, boundaries, drawnLines };
        inverse.unshift(
          { op: 'place_object', objectId: op.objectId, x: e.x, y: e.y, width: e.width, height: e.height, autoEdges: false },
          ...edges.map((r): DiagramOpInput => ({ op: 'place_edge', relationshipId: r.relationship_id })),
          ...lines.map((r): DiagramOpInput => ({ op: 'place_connector', relationshipId: r.relationship_id })),
          ...regrouped,
        );
        break;
      }
      case 'place_connector': {
        const [l] = await findLines(tx, cm, workspaceId, { consumerRelationshipIds: [op.relationshipId] });
        if (!l) throw invalid('That connector does not exist in this workspace');
        if (l.objectId === d.subject_object_id) throw invalid('This diagram is about that object, so it is drawn as a card here');
        if (isCard(l.objectId)) throw invalid('That object is drawn as a card on this diagram. Draw it as a connector first');
        if (!drawsConnector(cm, type, l.objectTypeId)) throw invalid(`${type.name} diagrams cannot show that connector`);
        if (!(await isPlaced(l.sourceId)) || !(await isPlaced(l.targetId))) throw invalid('Both of the objects it connects must be on the diagram first');
        if (!(await placeLine(l))) throw conflict('That connector is already on this diagram');
        inverse.unshift({ op: 'remove_connector', relationshipId: op.relationshipId });
        break;
      }
      case 'remove_connector': {
        const res = await tx.query('DELETE FROM app.diagram_connectors WHERE diagram_id = $1 AND relationship_id = $2', [id, op.relationshipId]);
        if (res.rowCount === 0) throw invalid('That connector is not on this diagram');
        inverse.unshift({ op: 'place_connector', relationshipId: op.relationshipId });
        break;
      }
      case 'place_edge': {
        if (!(await placeEdge(op.relationshipId))) throw conflict('That relationship is already on this diagram');
        inverse.unshift({ op: 'remove_edge', relationshipId: op.relationshipId });
        break;
      }
      case 'remove_edge': {
        const res = await tx.query('DELETE FROM app.diagram_edges WHERE diagram_id = $1 AND relationship_id = $2', [id, op.relationshipId]);
        if (res.rowCount === 0) throw invalid('That relationship is not on this diagram');
        inverse.unshift({ op: 'place_edge', relationshipId: op.relationshipId });
        break;
      }
      case 'update_settings': {
        const previous = settings;
        // What a matrix shows can change (3.14), within the same rules as when it is made. Anything left
        // as it was is let through, so a metamodel changed since does not stop its filters being saved.
        const { matrix } = op.settings;
        const was = previous.matrix;
        if (matrix && !(was && matrix.rowTypeId === was.rowTypeId && matrix.columnTypeId === was.columnTypeId
          && JSON.stringify(matrix.relationshipTypeIds) === JSON.stringify(was.relationshipTypeIds))) {
          if (type.renderer !== 'matrix') throw invalid('This diagram is not a matrix');
          await viewSettings(tx, type, { matrix });
        }
        settings = diagramSettings.parse({ ...settings, ...op.settings });
        inverse.unshift({ op: 'update_settings', settings: previous });
        break;
      }
      case 'set_line_end': {
        const previous = settings.lineEnds[op.line]?.[op.end] ?? null;
        settings = diagramSettings.parse({ ...settings, lineEnds: withLineEnd(settings.lineEnds, op.line, op.end, op.position) });
        inverse.unshift({ op: 'set_line_end', line: op.line, end: op.end, position: previous });
        break;
      }
      case 'set_line_label': {
        const previous = settings.lineLabels[op.line] ?? null;
        settings = diagramSettings.parse({ ...settings, lineLabels: withLineLabel(settings.lineLabels, op.line, op.position) });
        inverse.unshift({ op: 'set_line_label', line: op.line, position: previous });
        break;
      }
      case 'set_card_attributes': {
        const previous = settings.cardAttributes[op.objectId] ?? null;
        settings = diagramSettings.parse({ ...settings, cardAttributes: withCardAttributes(settings.cardAttributes, op.objectId, op.keys) });
        inverse.unshift({ op: 'set_card_attributes', objectId: op.objectId, keys: previous });
        break;
      }
    }
  }

  const { rows: [after] } = await tx.query(
    `UPDATE app.diagrams SET version = version + 1, edit_count = edit_count + 1, settings = $2, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, JSON.stringify(settings)],
  );
  await tx.query(
    'INSERT INTO app.diagram_contributors (org_id, diagram_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [ctx.orgId, id, ctx.userId],
  );
  await recordChange(tx, ctx, { kind: 'diagram', id, workspaceId, action: 'updated', before: { version: d.version, ops: inverse }, after: { version: after.version, ops }, emit: false });

  // The edges an automatic placement added, so the client can show them without reloading.
  const addedRelationships = added.edges.length
    ? (await tx.query('SELECT * FROM app.relationships WHERE id = ANY($1::uuid[])', [added.edges])).rows.map(toRelationship)
    : [];
  const connectorObjects = added.connectors.length
    ? (await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[])', [[...new Set(added.connectors.map((l) => l.objectId))]])).rows.map(toObject)
    : [];
  noticeAfterCommit(tx, {
    type: 'ops', orgId: ctx.orgId, workspaceId, diagramId: id, version: after.version, batchId: batchId ?? null, userId: ctx.userId,
    ops, addedRelationships, addedConnectors: added.connectors, connectorObjects,
  });
  return { version: after.version as number, inverse, addedRelationships, addedConnectors: added.connectors, connectorObjects };
}

// ---- Show related (3.7)

/** The objects directly connected to an object that this diagram type allows, and the relationships among them. */
export async function relatedForDiagram(tx: Tx, workspaceId: string, id: string, objectId: string) {
  const d = await diagramRow(tx, workspaceId, id);
  const type = (await loadDiagramType(tx, d.diagram_type_id))!;
  await getObject(tx, workspaceId, objectId);
  const nodes = await typeNodes(tx);
  const cm = await connectorModel(tx);
  // Connector objects are drawn as lines, so they are not offered as cards (1.20), unless this diagram draws their type as cards (3.38).
  const isCard = cardsOf(d);
  const cardTypes = await cardTypesOf(tx, id, withDefaults(d.settings));
  const allowedTypes = type.objectTypeIds.flatMap((t) => familyOf(nodes, t)).filter((t) => !isConnectorType(cm, t) || cardTypes.has(t));
  // The objects at the far end of its connector lines count as directly connected (2.18).
  const viaLines = (await findLines(tx, cm, workspaceId, { endIds: [objectId] })).filter((l) => drawsLine(cm, type, isCard, l));
  const LIMIT = 200;
  // One more than the limit, to tell whether there are more.
  const { rows: found } = await tx.query(
    `SELECT o.* FROM app.objects o
     WHERE o.object_type_id = ANY($2::uuid[]) AND o.id <> $1
       AND (o.id IN (SELECT target_id FROM app.relationships WHERE source_id = $1 UNION SELECT source_id FROM app.relationships WHERE target_id = $1)
         OR o.id = ANY($4::uuid[]))
     ORDER BY lower(o.name), o.id LIMIT $3`,
    [objectId, allowedTypes, LIMIT + 1, viaLines.map((l) => (l.sourceId === objectId ? l.targetId : l.sourceId))],
  );
  const objects = found.slice(0, LIMIT);
  const ends = [objectId, ...objects.map((o) => o.id)];
  const { rows: relationships } = await tx.query('SELECT * FROM app.relationships WHERE source_id = ANY($1::uuid[]) AND target_id = ANY($1::uuid[])', [ends]);
  const within = new Set(ends);
  const lines = (await findLines(tx, cm, workspaceId, { endIds: ends }))
    .filter((l) => within.has(l.sourceId) && within.has(l.targetId) && drawsLine(cm, type, isCard, l));
  const { rows: connectorObjects } = await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[])', [[...new Set(lines.map((l) => l.objectId))]]);
  return {
    objects: objects.map(toObject), relationships: relationships.map(toRelationship), truncated: found.length > LIMIT,
    connectors: lines.map(lineOf), connectorObjects: connectorObjects.map(toObject),
  };
}

// ---- Connectors (3.24, 3.25)

/**
 * What a line drawn between two cards could be through a connector type (3.24), for each way round:
 * the connector types that could be created, those already joining the two, and those the provider
 * has that the consumer does not use yet.
 */
export async function connectorOptions(tx: Tx, workspaceId: string, id: string, aId: string, bId: string) {
  const d = await diagramRow(tx, workspaceId, id);
  const type = (await loadDiagramType(tx, d.diagram_type_id))!;
  const cm = await connectorModel(tx);
  const isCard = cardsOf(d);
  const a = await getObject(tx, workspaceId, aId);
  const b = await getObject(tx, workspaceId, bId);
  const shownRows = (await tx.query('SELECT relationship_id FROM app.diagram_connectors WHERE diagram_id = $1', [id])).rows;
  const shownIds = new Set(shownRows.map((r) => r.relationship_id as string));
  const directions = [];
  for (const [provider, consumer] of [[a, b], [b, a]] as const) {
    const choices = connectorChoices(cm, type, provider.objectTypeId, consumer.objectTypeId);
    if (choices.length === 0) continue;
    const owners = new Set(choices.map((c) => c.ownerTypeId));
    // Everything the provider provides, of these connector types, and whether the consumer already uses each.
    // One drawn as a card here is joined by its relationships, not by a line (3.38).
    const lines = (await findLines(tx, cm, workspaceId, { endIds: [provider.id] }))
      .filter((l) => owners.has(l.ownerTypeId) && l.sourceId === provider.id && !isCard(l.objectId));
    const joined = lines.filter((l) => l.targetId === consumer.id);
    const joinedObjects = new Set(joined.map((l) => l.objectId));
    const provided = (await providedBy(tx, cm, workspaceId, provider.id, choices.map((c) => c.connector))).filter((o) => !isCard(o));
    const objects = new Map((await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[])', [[...new Set([...joined.map((l) => l.objectId), ...provided])]])).rows
      .map((o) => [o.id as string, toObject(o)]));
    directions.push({
      providerId: provider.id, consumerId: consumer.id,
      choices: choices.map((c) => ({
        ownerTypeId: c.ownerTypeId, creatableTypeIds: c.creatableTypeIds,
        consumerRelationshipTypeId: c.connector.consumer.relationshipTypeId, consumerConnectorIsSource: c.connector.consumer.connectorIsSource,
      })),
      existing: joined.map((l) => ({ line: lineOf(l), object: objects.get(l.objectId)!, shown: shownIds.has(l.id) })),
      available: provided.filter((o) => !joinedObjects.has(o)).map((o) => objects.get(o)!).filter(Boolean)
        .sort((x, y) => x.name.localeCompare(y.name)),
    });
  }
  return { directions };
}

/**
 * A connector object's lines that this diagram can draw, with the objects at their ends (3.26). For one
 * drawn as a card here, these are the lines it would draw as a connector again (3.38).
 */
export async function connectorEnds(tx: Tx, workspaceId: string, id: string, objectId: string) {
  const d = await diagramRow(tx, workspaceId, id);
  const type = (await loadDiagramType(tx, d.diagram_type_id))!;
  const cm = await connectorModel(tx);
  const object = await getObject(tx, workspaceId, objectId);
  if (!isConnectorType(cm, object.objectTypeId)) throw invalid(`${object.name} is not drawn as a connector`);
  if (!drawsConnector(cm, type, object.objectTypeId)) throw invalid(`${type.name} diagrams do not show ${object.name}`);
  const lines = (await findLines(tx, cm, workspaceId, { objectIds: [objectId] })).filter((l) => drawsLine(cm, type, subjectOnly(d), l));
  const { rows: ends } = await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[]) ORDER BY lower(name)', [[...new Set(lines.flatMap((l) => [l.sourceId, l.targetId]))]]);
  return { object, lines: lines.map(lineOf), objects: ends.map(toObject) };
}

/** The connector objects an object provides, through these connector types. */
async function providedBy(tx: Tx, cm: ConnectorModel, workspaceId: string, providerId: string, connectors: ResolvedConnector[]) {
  const out: string[] = [];
  for (const c of connectors) {
    const pc = c.provider.connectorIsSource ? 'source_id' : 'target_id';
    const pf = c.provider.connectorIsSource ? 'target_id' : 'source_id';
    const { rows } = await tx.query(
      `SELECT p.${pc} AS id FROM app.relationships p JOIN app.objects o ON o.id = p.${pc}
       WHERE p.relationship_type_id = $1 AND p.${pf} = $2 AND p.workspace_id = $3 AND o.object_type_id = ANY($4::uuid[])`,
      [c.provider.relationshipTypeId, providerId, workspaceId, connectorObjectTypes(cm, c)],
    );
    out.push(...rows.map((r) => r.id as string));
  }
  return [...new Set(out)];
}

/**
 * Explodes a connector object (3.25): opens the diagram of the same type that has it as subject, or
 * creates one, with the object as a card among its provider, its consumers and whatever else it
 * relates to that the diagram type allows.
 */
export async function explodeConnector(tx: Tx, ctx: Ctx, workspaceId: string, id: string, objectId: string, o: { ask?: boolean | undefined; excludeObjectTypeIds?: string[] | undefined } = {}) {
  const parent = await diagramRow(tx, workspaceId, id);
  const object = await getObject(tx, workspaceId, objectId);
  const cm = await connectorModel(tx);
  if (!isConnectorType(cm, object.objectTypeId)) throw invalid(`${object.name} is not drawn as a connector`);
  // It has one diagram at most, whatever its type (3.33).
  const { rows: [existing] } = await tx.query('SELECT id FROM app.diagrams WHERE workspace_id = $1 AND subject_object_id = $2', [workspaceId, objectId]);
  if (existing) return { id: existing.id as string, created: false };
  // Asked first, it names the type it would be created with, so that types can be left out (3.31).
  if (o.ask) return { id: null, created: false, diagramTypeId: parent.diagram_type_id as string };
  // Creating it draws the connector as the boundary, with its provider, consumers and the rest around it (3.31).
  const created = await createDiagram(tx, ctx, workspaceId, {
    name: object.name, description: '', diagramTypeId: parent.diagram_type_id, subjectObjectId: objectId, domainId: parent.domain_id,
    excludeObjectTypeIds: o.excludeObjectTypeIds,
  });
  // It is about this one connector, so other connectors between its ends are left for someone to add.
  await tx.query('DELETE FROM app.diagram_connectors WHERE diagram_id = $1', [created.id]);
  return { id: created.id, created: true };
}

// ---- Matrix (3.14)

export async function matrixForDiagram(tx: Tx, workspaceId: string, id: string, f: { rowOffset: number; columnOffset: number; limit: number; rowQ?: string | undefined; columnQ?: string | undefined }) {
  const d = await diagramRow(tx, workspaceId, id);
  const view = withDefaults(d.settings).matrix;
  if (!view) throw invalid('This diagram is not a matrix');
  const nodes = await typeNodes(tx);
  const axis = async (typeId: string, offset: number, q?: string) => {
    const family = familyOf(nodes, typeId);
    const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const { rows } = await tx.query(
      `SELECT id, name, object_type_id FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) AND ($5::text IS NULL OR name ILIKE $5)
       ORDER BY lower(name), id LIMIT $3 OFFSET $4`,
      [workspaceId, family, f.limit, offset, like],
    );
    const { rows: [{ count }] } = await tx.query(
      'SELECT count(*)::int AS count FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) AND ($3::text IS NULL OR name ILIKE $3)',
      [workspaceId, family, like],
    );
    return { items: rows.map((r) => ({ id: r.id, name: r.name, objectTypeId: r.object_type_id })), total: count as number };
  };
  const rows = await axis(view.rowTypeId, f.rowOffset, f.rowQ);
  const columns = await axis(view.columnTypeId, f.columnOffset, f.columnQ);
  const { cm, options: joining } = await matrixModel(tx, view);
  const options = shownMatrixOptions(joining, view.relationshipTypeIds);
  const shown = (derived: boolean) => [...new Set(options.filter((o) => o.type.derived === derived).map((o) => o.type.id))];
  const rowIds = rows.items.map((x) => x.id);
  const columnIds = columns.items.map((x) => x.id);
  const { rows: cells } = await tx.query(
    `SELECT r.id, r.relationship_type_id, r.source_id, r.target_id FROM app.relationships r
     WHERE r.relationship_type_id = ANY($1::uuid[])
       AND ((r.source_id = ANY($2::uuid[]) AND r.target_id = ANY($3::uuid[])) OR (r.source_id = ANY($3::uuid[]) AND r.target_id = ANY($2::uuid[])))`,
    [shown(false), rowIds, columnIds],
  );
  // Connector types read as one relationship between their ends (2.18). Their cells can be read, not made here.
  const wanted = new Set(shown(true));
  const lines = wanted.size ? (await findLines(tx, cm, workspaceId, { endIds: rowIds })).filter((l) => wanted.has(l.ownerTypeId)) : [];
  const viaNames = new Map((await tx.query('SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[])', [[...new Set(lines.map((l) => l.objectId))]])).rows.map((r) => [r.id, r.name]));
  for (const l of lines) cells.push({ id: `derived:${l.id}`, relationship_type_id: l.ownerTypeId, source_id: l.sourceId, target_id: l.targetId, via_object_id: l.objectId, via_name: viaNames.get(l.objectId) });
  const typesOf = (items: { id: string; objectTypeId: string }[]) => new Map(items.map((x) => [x.id, x.objectTypeId]));
  const cellOf = matrixCellOf(nodes, view, typesOf(rows.items), typesOf(columns.items));
  return {
    rows, columns,
    options: options.map(({ type: t, from }) => ({ relationshipTypeId: t.id, label: from === 'row' ? t.name : t.inverseName, from, ...(t.derived ? { derived: true } : {}) })),
    cells: cells.flatMap((c) => {
      const cell = cellOf(c.source_id, c.target_id);
      const via = c.via_object_id ? { viaObjectId: c.via_object_id as string, viaName: c.via_name as string } : {};
      return cell ? [{ relationshipId: c.id as string, relationshipTypeId: c.relationship_type_id as string, ...cell, ...via }] : [];
    }),
  };
}

// ---- Subject diagrams (3.31 to 3.35)

/** An object is the subject of one diagram at most in a workspace (3.33). The refusal names the diagram, so the client can offer to open it. */
async function refuseSecondSubject(tx: Tx, workspaceId: string, objectId: string, exceptId: string | null) {
  const { rows: [holder] } = await tx.query(
    `SELECT d.id, d.name, o.name AS subject FROM app.diagrams d JOIN app.objects o ON o.id = d.subject_object_id
     WHERE d.workspace_id = $1 AND d.subject_object_id = $2 AND d.id IS DISTINCT FROM $3::uuid`,
    [workspaceId, objectId, exceptId],
  );
  if (!holder) return;
  const message = `${holder.subject} is already the subject of ${holder.name}, and an object can be the subject of one diagram`;
  throw Object.assign(new AppError(409, 'subject_taken', message, [{ field: 'subjectObjectId', message }]), { diagramId: holder.id as string });
}

/**
 * The subject's children (3.31): objects joined to it by a containment relationship with it at the
 * parent end. The same rule as `subjectChildThrough` in packages/shared, which the canvas uses.
 */
async function subjectChildRows(tx: Tx, workspaceId: string, subjectId: string | null): Promise<{ id: string; object_type_id: string }[]> {
  return subjectId ? childRowsOf(tx, workspaceId, [subjectId]) : [];
}

/** The children of any of these objects, by the rule above. */
async function childRowsOf(tx: Tx, workspaceId: string, parentIds: string[]): Promise<{ id: string; object_type_id: string }[]> {
  if (parentIds.length === 0) return [];
  const { rows } = await tx.query(
    `SELECT c.id, c.object_type_id, min(lower(c.name)) AS sort FROM app.relationships r
     JOIN app.relationship_types t ON t.id = r.relationship_type_id AND t.containment
     JOIN app.objects s ON s.id = ANY($1::uuid[]) AND (s.id = r.source_id OR s.id = r.target_id)
     JOIN app.objects c ON c.id = CASE WHEN r.source_id = s.id THEN r.target_id ELSE r.source_id END
     WHERE r.workspace_id = $2 AND r.source_id <> r.target_id
       AND ((r.source_id = s.id AND s.parent_id IS DISTINCT FROM r.target_id) OR (r.target_id = s.id AND c.parent_id = s.id))
     GROUP BY c.id, c.object_type_id ORDER BY sort, c.id`,
    [parentIds, workspaceId],
  );
  return rows;
}

/**
 * The diagram one level up from a subject (3.9): the one whose subject is the subject's parent, by its
 * parent field or, failing that, by a containment relationship with the other object at the parent end.
 */
async function parentDiagramOf(tx: Tx, workspaceId: string, subjectId: string) {
  const { rows: [up] } = await tx.query(
    `SELECT d.id, d.name, p.name AS subject_name FROM app.objects s
     JOIN app.objects p ON p.id = s.parent_id OR p.id IN (
       SELECT r.source_id FROM app.relationships r JOIN app.relationship_types t ON t.id = r.relationship_type_id AND t.containment
       WHERE r.target_id = s.id AND r.source_id <> s.id
     )
     JOIN app.diagrams d ON d.subject_object_id = p.id AND d.workspace_id = $2
     WHERE s.id = $1 AND p.parent_id IS DISTINCT FROM s.id
     ORDER BY (p.id = s.parent_id) DESC, lower(p.name), p.id LIMIT 1`,
    [subjectId, workspaceId],
  );
  return up ? { id: up.id as string, name: up.name as string, subjectName: up.subject_name as string } : null;
}

export type SubjectScope = 'none' | 'children' | 'neighbours' | 'everything';

/**
 * What a subject diagram lacks, and the operations that bring it up to date with the model (3.31,
 * 3.34). Children go inside the boundary, and objects one relationship away from the subject go
 * outside it. Nothing is followed from the children, so a child's own relationships do not bring in more. A card inside the boundary that is no longer a child moves outside if it is
 * still related, and leaves the diagram if not. Nothing is removed otherwise. The client sends these
 * as one batch, so one Undo reverses them and others see them live; `applyOps` checks each as usual.
 */
export async function subjectPlan(tx: Tx, workspaceId: string, id: string, scope: SubjectScope, exclude: ReadonlySet<string> = new Set()) {
  const d = await diagramRow(tx, workspaceId, id);
  if (!d.subject_object_id) throw invalid('This diagram has no subject');
  const type = (await loadDiagramType(tx, d.diagram_type_id))!;
  if (type.renderer !== 'graph') throw invalid('Only a graph diagram draws its subject as a boundary');
  const { rows: elementRows } = await tx.query('SELECT object_id, x, y, width, height FROM app.diagram_elements WHERE diagram_id = $1', [id]);
  const elements = new Map(elementRows.map((e) => [e.object_id as string, { x: e.x as number, y: e.y as number, width: e.width as number, height: e.height as number }]));
  const { neighbourTypes: _, ...plan } = await planSubject(tx, workspaceId, { id, subjectId: d.subject_object_id, type, elements, nested: withDefaults(d.settings).nested }, scope, exclude);
  return plan;
}

/**
 * What a new subject diagram of this type would place round the object (3.31): how many children go
 * inside, and how many neighbours of each object type go outside, so that types can be left out
 * before it is created. Children are placed whatever is left out.
 */
export async function subjectPreview(tx: Tx, workspaceId: string, objectId: string, diagramTypeId: string) {
  await getObject(tx, workspaceId, objectId);
  const type = await loadDiagramType(tx, diagramTypeId);
  if (!type) throw invalid('That diagram type does not exist', [{ field: 'diagramTypeId', message: 'Choose a diagram type' }]);
  if (type.renderer !== 'graph') throw invalid('Only a graph diagram draws its subject as a boundary');
  const plan = await planSubject(tx, workspaceId, { id: null, subjectId: objectId, type, elements: new Map(), nested: {} }, 'none');
  return { children: plan.status.missingChildren, neighbours: plan.neighbourTypes, leftOut: plan.leftOut };
}

interface SubjectDraft {
  /** The diagram, or null for one not yet created. */
  id: string | null;
  subjectId: string;
  type: DiagramType & { name: string };
  elements: Map<string, { x: number; y: number; width: number; height: number }>;
  nested: Readonly<Record<string, NestedPlacement>>;
}

async function planSubject(tx: Tx, workspaceId: string, draft: SubjectDraft, scope: SubjectScope, exclude: ReadonlySet<string> = new Set()) {
  const { id, subjectId, type, elements } = draft;
  const cm = await connectorModel(tx);
  const allowed = new Set(type.objectTypeIds.flatMap((t) => familyOf(cm.objectTypes, t)));
  const fits = (typeId: string) => allowed.has(typeId) && !isConnectorType(cm, typeId);

  const allChildren = await subjectChildRows(tx, workspaceId, subjectId);
  const childIds = new Set(allChildren.map((c) => c.id));
  const children = allChildren.filter((c) => fits(c.object_type_id));
  const missingChildren = children.filter((c) => !elements.has(c.id)).map((c) => c.id);
  const placedChildren = children.filter((c) => elements.has(c.id)).map((c) => c.id);

  // The boundary as it is drawn, or as it will be once its missing children are in it.
  const placedSubject = elements.get(subjectId);
  const size = boundarySize(children.length);
  const subjectAt = placedSubject ?? { x: 0, y: 0, ...size };
  const willHold = [...placedChildren.map((c) => ({ id: c, ...elements.get(c)! })), ...missingChildren.map((c) => ({ id: c, x: 0, y: 0, width: CARD_WIDTH, height: CARD_HEIGHT }))];
  const box = drawnBoundary({ id: subjectId, ...subjectAt }, willHold, draft.nested);

  /** Objects one relationship, or one connector line (2.18), away from these, other than themselves. */
  const relatedTo = async (core: string[]) => {
    const { rows } = await tx.query(
      `SELECT DISTINCT o.id, o.object_type_id, lower(o.name) AS sort FROM app.relationships r
       JOIN app.objects o ON o.id = CASE WHEN r.source_id = ANY($1::uuid[]) THEN r.target_id ELSE r.source_id END
       WHERE r.workspace_id = $2 AND (r.source_id = ANY($1::uuid[]) OR r.target_id = ANY($1::uuid[])) AND NOT (o.id = ANY($1::uuid[]))
       ORDER BY sort, o.id`,
      [core, workspaceId],
    );
    const inCore = new Set(core);
    const viaLines = (await findLines(tx, cm, workspaceId, { endIds: core })).flatMap((l) => [l.sourceId, l.targetId]).filter((x) => !inCore.has(x));
    const known = new Set(rows.map((r) => r.id as string));
    const extra = viaLines.filter((x) => !known.has(x));
    const { rows: more } = extra.length
      ? await tx.query('SELECT id, object_type_id FROM app.objects WHERE id = ANY($1::uuid[]) ORDER BY lower(name), id', [[...new Set(extra)]])
      : { rows: [] };
    return [...rows, ...more] as { id: string; object_type_id: string }[];
  };

  const takingChildren = scope === 'children' || scope === 'everything';
  // Only the subject's own relationships are followed (3.31): what a child relates to waits for drilling into it.
  const core = [subjectId];
  // The children's own children are left for drilling into them too, as in C4.
  const grandchildren = new Set((await childRowsOf(tx, workspaceId, allChildren.map((c) => c.id))).map((c) => c.id));
  const related = (await relatedTo(core)).filter((o) => !childIds.has(o.id) && o.id !== subjectId && !grandchildren.has(o.id));
  const relatedIds = new Set(related.map((o) => o.id));
  // What can go on beside them follows the metamodel from the subject and what will be there (3.19).
  const { rows: [subjectRow] } = await tx.query('SELECT object_type_id FROM app.objects WHERE id = $1', [subjectId]);
  const typeOf = new Map([...allChildren, ...related].map((o) => [o.id, o.object_type_id]));
  const { rows: placedTypeRows } = id
    ? await tx.query('SELECT DISTINCT o.object_type_id AS v FROM app.diagram_elements e JOIN app.objects o ON o.id = e.object_id WHERE e.diagram_id = $1', [id])
    : { rows: [] };
  const placeable = placeableTypeIds(await metamodelForPlacing(tx), type, subjectRow.object_type_id,
    [...placedTypeRows.map((r) => r.v as string), ...children.map((c) => typeOf.get(c.id)!)]);
  const offered = related.filter((o) => fits(o.object_type_id) && placeable.has(o.object_type_id));
  // Types chosen to be left out (3.31) are not counted as left out by the diagram type.
  const neighbours = offered.filter((o) => !exclude.has(o.object_type_id));
  const counts = new Map<string, number>();
  for (const o of offered) counts.set(o.object_type_id, (counts.get(o.object_type_id) ?? 0) + 1);
  const neighbourTypes = [...counts].map(([objectTypeId, count]) => ({ objectTypeId, count }));
  const missingNeighbours = neighbours.filter((o) => !elements.has(o.id)).map((o) => o.id);
  // Cards in the boundary that are not children: still related, they move outside it; otherwise they leave (3.34).
  const notChildren = [...elements].filter(([objectId, e]) => objectId !== subjectId && !childIds.has(objectId) && centreWithin(e, box)).map(([objectId]) => objectId);
  const leftOut = allChildren.length - children.length + (related.length - offered.length);

  const status = { missingChildren: missingChildren.length, missingNeighbours: missingNeighbours.length, notChildren: notChildren.length, leftOut };
  if (scope === 'none') return { ops: [] as DiagramOpInput[], objects: [], status, leftOut, neighbourTypes };

  const takingNeighbours = scope === 'neighbours' || scope === 'everything';
  const adding = (placedSubject ? 0 : 1) + (takingChildren ? missingChildren.length : 0) + (takingNeighbours ? missingNeighbours.length : 0);
  if (elements.size + adding > SUBJECT_MAX_CARDS) {
    throw invalid(`That would put ${(elements.size + adding).toLocaleString('en-GB')} cards on this diagram, and a subject diagram can have ${SUBJECT_MAX_CARDS.toLocaleString('en-GB')}. Leave out some object types, turn them off in its diagram type, or drill a level deeper`);
  }

  const ops: DiagramOpInput[] = [];
  if (!placedSubject) ops.push({ op: 'place_object', objectId: subjectId, ...subjectAt });
  if (takingChildren) {
    // The saved boundary grows to what it now holds, so that what was inside it can still be told apart later.
    if (placedSubject && missingChildren.length && (box.width > placedSubject.width || box.height > placedSubject.height)) {
      ops.push({ op: 'move_elements', moves: [{ objectId: subjectId, x: placedSubject.x, y: placedSubject.y, width: Math.min(4000, box.width), height: Math.min(4000, box.height) }] });
    }
    const spots = insideBox(box, placedChildren.length + missingChildren.length).slice(placedChildren.length);
    missingChildren.forEach((c, i) => ops.push({ op: 'place_object', objectId: c, ...spots[i]! }));
  }
  const outside = [...elements].filter(([objectId, e]) => objectId !== subjectId && !childIds.has(objectId) && !centreWithin(e, box)).map(([, e]) => e);
  const leaving = takingChildren ? notChildren : [];
  const moving = leaving.filter((o) => relatedIds.has(o));
  const adds = takingNeighbours ? missingNeighbours : [];
  const spots = aroundBox(box, moving.length + adds.length, outside);
  if (moving.length) ops.push({ op: 'move_elements', moves: moving.map((objectId, i) => ({ objectId, ...spots[i]! })) });
  for (const objectId of leaving.filter((o) => !relatedIds.has(o))) ops.push({ op: 'remove_object', objectId });
  adds.forEach((objectId, i) => ops.push({ op: 'place_object', objectId, ...spots[moving.length + i]! }));

  const placing = ops.flatMap((op) => (op.op === 'place_object' ? [op.objectId] : []));
  const { rows: objects } = placing.length ? await tx.query('SELECT * FROM app.objects WHERE id = ANY($1::uuid[])', [placing]) : { rows: [] };
  return { ops, objects: objects.map(toObject), status, leftOut, neighbourTypes };
}

/**
 * Drilling down on a card (3.9): the diagram whose subject it is, or a new one drawn as in 3.31, of
 * this diagram's type if that can show it, otherwise the only graph type that can. With several and
 * none chosen, the types are returned to choose from. A Viewer, who cannot create one, is told there is none.
 */
export async function drillInto(tx: Tx, ctx: Ctx, workspaceId: string, objectId: string, i: {
  fromDiagramId?: string | undefined; diagramTypeId?: string | undefined;
  /** Return the types and the one that would be chosen, without creating, so that types can be left out first (3.31). */
  ask?: boolean | undefined;
  excludeObjectTypeIds?: string[] | undefined;
}) {
  const object = await getObject(tx, workspaceId, objectId);
  const { rows: [existing] } = await tx.query('SELECT id FROM app.diagrams WHERE workspace_id = $1 AND subject_object_id = $2', [workspaceId, objectId]);
  if (existing) return { id: existing.id as string, created: false, choices: [], chosen: null };
  if (!hasAccess(ctx.roles, ACCESS.modelWrite)) throw new AppError(404, 'not_found', `${object.name} has no diagram yet`);
  const nodes = await typeNodes(tx);
  const { rows: graphTypes } = await tx.query(`SELECT id, name FROM app.diagram_types WHERE renderer = 'graph' ORDER BY lower(name), id`);
  const types: { id: string; name: string }[] = [];
  for (const t of graphTypes) {
    const full = (await loadDiagramType(tx, t.id))!;
    if (full.objectTypeIds.some((a) => familyOf(nodes, a).includes(object.objectTypeId))) types.push({ id: t.id, name: t.name });
  }
  if (types.length === 0) throw invalid(`No diagram type can show ${object.name} yet, so an Administrator needs to add its type to one first`);
  const from = i.fromDiagramId ? await diagramRow(tx, workspaceId, i.fromDiagramId).catch(() => null) : null;
  const chosen = i.diagramTypeId
    ? types.find((t) => t.id === i.diagramTypeId)?.id
    : types.find((t) => t.id === from?.diagram_type_id)?.id ?? (types.length === 1 ? types[0]!.id : undefined);
  if (i.diagramTypeId && !chosen) throw invalid('That diagram type cannot show this object', [{ field: 'diagramTypeId', message: 'Choose one of the types offered' }]);
  if (!chosen || i.ask) return { id: null, created: false, choices: types, chosen: chosen ?? null };
  const created = await createDiagram(tx, ctx, workspaceId, {
    name: object.name, description: '', diagramTypeId: chosen, subjectObjectId: objectId, domainId: from?.domain_id ?? object.domainId,
    excludeObjectTypeIds: i.excludeObjectTypeIds,
  });
  return { id: created.id, created: true, choices: [], chosen };
}
