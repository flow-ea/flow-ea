import {
  derivedRelationshipTypes, familyOf, matrixCellAttributeType, matrixCellOf, matrixForest, matrixHierarchies, matrixMembers, matrixOptions, matrixTreeItems, shownMatrixOptions,
  type AttributeType, type MatrixAxes, type MatrixCellQuery, type MatrixExpansion, type MatrixForest, type MatrixMember, type MatrixRead, type MatrixSettings, type MatrixTree, type MatrixTreeItem,
} from '@flow-ea/shared';
import type { Tx } from '../db.js';
import { invalid } from '../errors.js';
import { connectorModel, findLines } from './connectorLines.js';

/** Reading a matrix (3.14) and its rolled-up hierarchies (3.42). Nothing here is stored but the diagram's settings. */

type Model = Awaited<ReturnType<typeof matrixModel>>;
export interface AxisObject { id: string; name: string; objectTypeId: string }

/** Every relationship type that can join a matrix's axes, by name, with those read through a connector type last (2.18). */
export async function matrixModel(tx: Tx, axes: MatrixAxes) {
  const cm = await connectorModel(tx);
  const { rows } = await tx.query('SELECT id, name, inverse_name, source_type_id, target_type_id, containment FROM app.relationship_types ORDER BY lower(name), id');
  const stored = rows.map((r) => ({
    id: r.id as string, name: r.name as string, inverseName: r.inverse_name as string,
    sourceTypeId: r.source_type_id as string, targetTypeId: r.target_type_id as string, containment: r.containment as boolean, derived: false,
  }));
  const derived = derivedRelationshipTypes(cm).map(({ id, name, inverseName, sourceTypeId, targetTypeId }) => ({ id, name, inverseName, sourceTypeId, targetTypeId, containment: false, derived: true }));
  return {
    cm,
    options: matrixOptions(cm.objectTypes, [...stored, ...derived], axes),
    /** The relationship types that can make an axis of this type a tree. */
    hierarchies: (typeId: string) => new Set(matrixHierarchies({ objectTypes: cm.objectTypes, relationshipTypes: stored }, typeId).map((r) => r.id)),
  };
}

/** The axis's tree, unless the metamodel has changed so that its relationship no longer makes one, when it is listed flat. */
const usableTree = (model: Model, typeId: string, tree: MatrixTree | null) => (tree && model.hierarchies(typeId).has(tree.relationshipTypeId) ? tree : null);

/** What the cells show. With one hierarchy on both axes, its own relationships are left out unless chosen, since the trees show them. */
function optionsFor(model: Model, view: MatrixSettings, rowTree: MatrixTree | null, columnTree: MatrixTree | null) {
  const shown = shownMatrixOptions(model.options, view.relationshipTypeIds);
  if (!rowTree || rowTree.relationshipTypeId !== columnTree?.relationshipTypeId || view.relationshipTypeIds.includes(rowTree.relationshipTypeId)) return shown;
  const rest = shown.filter((o) => o.type.id !== rowTree.relationshipTypeId);
  return rest.length ? rest : shown;
}

/** The attribute a matrix's cells show (3.44), as far as the client needs it to draw them. */
export interface CellAttribute { id: string; key: string; name: string; type: AttributeType; options: string[]; unit: string | null }

/**
 * The attribute chosen for the cells, if the matrix still shows only the relationship type holding it.
 * Otherwise null, so a metamodel changed since shows dots rather than failing.
 */
export async function cellAttributeOf(tx: Tx, model: Model, view: MatrixSettings): Promise<CellAttribute | null> {
  if (!view.cellAttributeId) return null;
  const typeId = matrixCellAttributeType(optionsFor(model, view, usableTree(model, view.rowTypeId, view.rowTree), usableTree(model, view.columnTypeId, view.columnTree)));
  if (!typeId) return null;
  const { rows: [a] } = await tx.query('SELECT id, key, name, type, options, unit FROM app.attributes WHERE id = $1 AND relationship_type_id = $2', [view.cellAttributeId, typeId]);
  return a ? { id: a.id, key: a.key, name: a.name, type: a.type, options: a.options ?? [], unit: a.unit } : null;
}

/** The names a cell shows for user and reference values: members by name, objects of this workspace by name. */
async function valueNames(tx: Tx, workspaceId: string, attribute: CellAttribute | null, values: unknown[]): Promise<Map<string, string>> {
  const ids = [...new Set(values.filter((v): v is string => typeof v === 'string'))];
  if (!attribute || ids.length === 0) return new Map();
  const { rows } = attribute.type === 'user'
    ? await tx.query('SELECT u.id, u.display_name AS name FROM app.users u JOIN app.org_members m ON m.user_id = u.id WHERE u.id = ANY($1::uuid[])', [ids])
    : attribute.type === 'reference'
      ? await tx.query('SELECT id, name FROM app.objects WHERE workspace_id = $1 AND id = ANY($2::uuid[])', [workspaceId, ids])
      : { rows: [] };
  return new Map(rows.map((r) => [r.id as string, r.name as string]));
}

const idsOf = (options: Model['options'], derived: boolean) => [...new Set(options.filter((o) => o.type.derived === derived).map((o) => o.type.id))];

export interface AxisPage {
  items: (AxisObject & Partial<Omit<MatrixTreeItem, 'id'>>)[];
  total: number;
  /** How many levels its tree has. Absent when the axis is flat. */
  levels?: number;
}
/** The objects on this page and, for a collapsed parent, those beneath it. Each object counts in one row or column. */
type Members = Map<string, MatrixMember>;

async function flatAxis(tx: Tx, workspaceId: string, family: string[], offset: number, limit: number, q?: string): Promise<{ page: AxisPage; members: Members }> {
  const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const { rows } = await tx.query(
    `SELECT id, name, object_type_id FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) AND ($5::text IS NULL OR name ILIKE $5)
     ORDER BY lower(name), id LIMIT $3 OFFSET $4`,
    [workspaceId, family, limit, offset, like],
  );
  const { rows: [{ count }] } = await tx.query(
    'SELECT count(*)::int AS count FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) AND ($3::text IS NULL OR name ILIKE $3)',
    [workspaceId, family, like],
  );
  const items = rows.map((r) => ({ id: r.id as string, name: r.name as string, objectTypeId: r.object_type_id as string }));
  return { page: { items, total: count }, members: new Map(items.map((o) => [o.id, { objectTypeId: o.objectTypeId, cell: o.id }])) };
}

async function loadForest(tx: Tx, workspaceId: string, family: string[], tree: MatrixTree): Promise<{ objects: Map<string, AxisObject>; forest: MatrixForest }> {
  const { rows } = await tx.query(
    'SELECT id, name, object_type_id FROM app.objects WHERE workspace_id = $1 AND object_type_id = ANY($2::uuid[]) ORDER BY lower(name), id', [workspaceId, family],
  );
  const objects = new Map(rows.map((r) => [r.id as string, { id: r.id as string, name: r.name as string, objectTypeId: r.object_type_id as string }]));
  const { rows: edges } = await tx.query('SELECT source_id, target_id FROM app.relationships WHERE relationship_type_id = $1 AND workspace_id = $2', [tree.relationshipTypeId, workspaceId]);
  const forest = matrixForest([...objects.keys()], edges.map((e) => (tree.parentIsSource ? { parentId: e.source_id, childId: e.target_id } : { parentId: e.target_id, childId: e.source_id })));
  return { objects, forest };
}

async function treeAxis(tx: Tx, workspaceId: string, family: string[], tree: MatrixTree, expansion: MatrixExpansion, offset: number, limit: number, q?: string): Promise<{ page: AxisPage; members: Members }> {
  const { objects, forest } = await loadForest(tx, workspaceId, family, tree);
  const wanted = q?.toLowerCase();
  const matches = wanted ? new Set([...objects.values()].filter((o) => o.name.toLowerCase().includes(wanted)).map((o) => o.id)) : null;
  const shown = matrixTreeItems(forest, expansion, matches);
  const items = shown.slice(offset, offset + limit).map((i) => ({ ...objects.get(i.id)!, ...i }));
  const members: Members = new Map();
  for (const item of items) {
    for (const id of item.expanded ? [item.id] : matrixMembers(forest, item.id)) members.set(id, { objectTypeId: objects.get(id)!.objectTypeId, cell: item.id });
  }
  return { page: { items, total: shown.length, levels: forest.levels }, members };
}

/**
 * Relationships between two sets of objects, each with the cell it counts in, as SQL: `r` and `c` are
 * the members of the rows and columns. The same rule as `matrixCellOf`, which places connector lines.
 */
const PLACED = `
  WITH r AS MATERIALIZED (SELECT * FROM unnest($2::uuid[], $3::uuid[], $4::boolean[]) AS m(id, cell, on_both)),
       c AS MATERIALIZED (SELECT * FROM unnest($5::uuid[], $6::uuid[], $7::boolean[]) AS m(id, cell, on_both)),
       placed AS (
         SELECT x.id, x.relationship_type_id, x.attributes, r.id AS row_end, r.cell AS row_id, c.id AS column_end, c.cell AS column_id, 'row' AS "from"
         FROM app.relationships x JOIN r ON r.id = x.source_id JOIN c ON c.id = x.target_id WHERE x.relationship_type_id = ANY($1::uuid[])
         UNION ALL
         SELECT x.id, x.relationship_type_id, x.attributes, r.id, r.cell, c.id, c.cell, 'column'
         FROM app.relationships x JOIN r ON r.id = x.target_id JOIN c ON c.id = x.source_id WHERE x.relationship_type_id = ANY($1::uuid[]) AND NOT (r.on_both AND c.on_both))`;
/** `on_both` marks an object whose type is on the other axis too, so a relationship between two of them reads only from the row. */
function placedParams(model: Model, view: MatrixAxes, typeIds: string[], rows: Members, columns: Members) {
  const side = (members: Members, otherTypeId: string) => {
    const other = new Set(familyOf(model.cm.objectTypes, otherTypeId));
    const list = [...members];
    return [list.map(([id]) => id), list.map(([, m]) => m.cell), list.map(([, m]) => other.has(m.objectTypeId))];
  };
  return [typeIds, ...side(rows, view.columnTypeId), ...side(columns, view.rowTypeId)];
}

/** Connector lines between the members (2.18), each in its cell. They are worked out here rather than in SQL, as everywhere. */
async function placedLines(tx: Tx, workspaceId: string, model: Model, view: MatrixAxes, options: Model['options'], rows: Members, columns: Members) {
  const wanted = new Set(idsOf(options, true));
  if (wanted.size === 0) return [];
  const cellOf = matrixCellOf(model.cm.objectTypes, view, rows, columns);
  return (await findLines(tx, model.cm, workspaceId, { endIds: [...rows.keys()] })).filter((l) => wanted.has(l.ownerTypeId)).flatMap((l) => {
    const cell = cellOf(l.sourceId, l.targetId);
    if (!cell) return [];
    const [rowEnd, columnEnd] = cell.from === 'row' ? [l.sourceId, l.targetId] : [l.targetId, l.sourceId];
    return [{ ...cell, rowEnd, columnEnd, relationshipId: `derived:${l.id}`, relationshipTypeId: l.ownerTypeId, viaObjectId: l.objectId }];
  });
}
async function namesOf(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  return new Map((await tx.query('SELECT id, name FROM app.objects WHERE id = ANY($1::uuid[])', [[...new Set(ids)]])).rows.map((r) => [r.id as string, r.name as string]));
}

/** `hidePeople` is for a share link that does not show people's names (11.7): their cells show a dot. */
export async function readMatrix(tx: Tx, workspaceId: string, view: MatrixSettings, f: MatrixRead, opts: { hidePeople?: boolean } = {}) {
  const model = await matrixModel(tx, view);
  const axis = (typeId: string, tree: MatrixTree | null, expansion: MatrixExpansion | undefined, offset: number, q?: string) => {
    const family = familyOf(model.cm.objectTypes, typeId);
    return tree ? treeAxis(tx, workspaceId, family, tree, expansion ?? tree, offset, f.limit, q) : flatAxis(tx, workspaceId, family, offset, f.limit, q);
  };
  const rowTree = usableTree(model, view.rowTypeId, view.rowTree);
  const columnTree = usableTree(model, view.columnTypeId, view.columnTree);
  const rows = await axis(view.rowTypeId, rowTree, f.rowExpansion, f.rowOffset, f.rowQ);
  const columns = await axis(view.columnTypeId, columnTree, f.columnExpansion, f.columnOffset, f.columnQ);
  const options = optionsFor(model, view, rowTree, columnTree);

  const own = (m: Members): Members => new Map([...m].filter(([id, x]) => id === x.cell));
  const { rows: cells } = await tx.query(`${PLACED} SELECT * FROM placed`, placedParams(model, view, idsOf(options, false), own(rows.members), own(columns.members)));
  const lines = await placedLines(tx, workspaceId, model, view, options, rows.members, columns.members);
  const isOwn = (l: (typeof lines)[number]) => l.rowEnd === l.rowId && l.columnEnd === l.columnId;
  const viaNames = await namesOf(tx, lines.filter(isOwn).map((l) => l.viaObjectId));
  const chosen = await cellAttributeOf(tx, model, view);
  const attribute = chosen && !(opts.hidePeople && chosen.type === 'user') ? chosen : null;
  const valueOf = (c: { attributes: Record<string, unknown> }) => (attribute ? c.attributes?.[attribute.key] : undefined);
  const named = await valueNames(tx, workspaceId, attribute, cells.map(valueOf));
  /** A cell's value, with the name of the member or object it refers to. Absent when the relationship has none. */
  const shownValue = (c: { attributes: Record<string, unknown> }) => {
    const value = valueOf(c);
    if (value === undefined || value === null) return {};
    const valueName = typeof value === 'string' ? named.get(value) : undefined;
    return { value, ...(valueName !== undefined ? { valueName } : {}) };
  };

  // Gathered relationships are only counted, since a collapsed parent can stand for thousands (3.42).
  const collapsed = rows.members.size > rows.page.items.length || columns.members.size > columns.page.items.length;
  const gathered = collapsed
    ? (await tx.query(
      `${PLACED} SELECT relationship_type_id, row_id, column_id, "from", count(*)::int AS count FROM placed WHERE row_end <> row_id OR column_end <> column_id GROUP BY 1, 2, 3, 4`,
      placedParams(model, view, idsOf(options, false), rows.members, columns.members),
    )).rows.map((g) => ({ rowId: g.row_id as string, columnId: g.column_id as string, relationshipTypeId: g.relationship_type_id as string, from: g.from as 'row' | 'column', count: g.count as number }))
    : [];
  const derived = new Map<string, (typeof gathered)[number]>();
  for (const { rowId, columnId, relationshipTypeId, from } of lines.filter((l) => !isOwn(l))) {
    const key = `${rowId} ${columnId} ${relationshipTypeId} ${from}`;
    const at = derived.get(key);
    if (at) at.count++; else derived.set(key, { rowId, columnId, relationshipTypeId, from, count: 1 });
  }
  return {
    rows: rows.page, columns: columns.page,
    cellAttribute: attribute,
    options: options.map(({ type: t, from }) => ({ relationshipTypeId: t.id, label: from === 'row' ? t.name : t.inverseName, from, ...(t.derived ? { derived: true } : {}) })),
    cells: [
      ...cells.map((c) => ({ relationshipId: c.id as string, relationshipTypeId: c.relationship_type_id as string, rowId: c.row_id as string, columnId: c.column_id as string, from: c.from as 'row' | 'column', ...shownValue(c) })),
      ...lines.filter(isOwn).map(({ relationshipId, relationshipTypeId, rowId, columnId, from, viaObjectId }) => ({ relationshipId, relationshipTypeId, rowId, columnId, from, viaObjectId, viaName: viaNames.get(viaObjectId) })),
    ],
    /** How many relationships objects beneath a collapsed parent hold in each cell, apart from the parent's own. */
    gathered: [...gathered, ...derived.values()],
  };
}

const CELL_LIMIT = 100;

/** The relationships gathered in one cell, by the names of the objects that hold them. The first 100, with how many there are. */
export async function readMatrixCell(tx: Tx, workspaceId: string, view: MatrixSettings, q: MatrixCellQuery) {
  const model = await matrixModel(tx, view);
  const rowTree = usableTree(model, view.rowTypeId, view.rowTree);
  const columnTree = usableTree(model, view.columnTypeId, view.columnTree);
  const side = async (typeId: string, id: string, tree: MatrixTree | null, isCollapsed: boolean): Promise<Members> => {
    const family = familyOf(model.cm.objectTypes, typeId);
    if (tree && isCollapsed) {
      const { objects, forest } = await loadForest(tx, workspaceId, family, tree);
      if (!objects.has(id)) throw invalid('That object is not on this matrix');
      return new Map(matrixMembers(forest, id).map((m) => [m, { objectTypeId: objects.get(m)!.objectTypeId, cell: id }]));
    }
    const { rows: [o] } = await tx.query('SELECT object_type_id FROM app.objects WHERE id = $1 AND workspace_id = $2 AND object_type_id = ANY($3::uuid[])', [id, workspaceId, family]);
    if (!o) throw invalid('That object is not on this matrix');
    return new Map([[id, { objectTypeId: o.object_type_id as string, cell: id }]]);
  };
  const rows = await side(view.rowTypeId, q.rowId, rowTree, q.rowCollapsed);
  const columns = await side(view.columnTypeId, q.columnId, columnTree, q.columnCollapsed);
  const options = optionsFor(model, view, rowTree, columnTree);
  const { rows: found } = await tx.query(
    `${PLACED} SELECT p.*, ro.name AS row_name, co.name AS column_name, count(*) OVER ()::int AS total
     FROM placed p JOIN app.objects ro ON ro.id = p.row_end JOIN app.objects co ON co.id = p.column_end
     WHERE p.row_end <> p.row_id OR p.column_end <> p.column_id ORDER BY lower(ro.name), lower(co.name), p.id LIMIT ${CELL_LIMIT}`,
    placedParams(model, view, idsOf(options, false), rows, columns),
  );
  const lines = (await placedLines(tx, workspaceId, model, view, options, rows, columns)).filter((l) => l.rowEnd !== l.rowId || l.columnEnd !== l.columnId);
  const listed = lines.slice(0, Math.max(0, CELL_LIMIT - found.length));
  const names = await namesOf(tx, listed.flatMap((l) => [l.rowEnd, l.columnEnd, l.viaObjectId]));
  const named = (id: string) => ({ id, name: names.get(id) ?? '' });
  return {
    total: ((found[0]?.total as number | undefined) ?? 0) + lines.length,
    items: [
      ...found.map((x) => ({
        relationshipId: x.id as string, relationshipTypeId: x.relationship_type_id as string, from: x.from as 'row' | 'column',
        row: { id: x.row_end as string, name: x.row_name as string }, column: { id: x.column_end as string, name: x.column_name as string },
      })),
      ...listed.map((l) => ({ relationshipId: l.relationshipId, relationshipTypeId: l.relationshipTypeId, from: l.from, row: named(l.rowEnd), column: named(l.columnEnd), viaObjectId: l.viaObjectId, viaName: names.get(l.viaObjectId) })),
    ],
  };
}
