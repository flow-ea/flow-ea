import {
  attributeChanges, attributeDefinitionIssues, calculationFromDocument, calculationIssues, calculationToDocument, connectorIssues, connectorRelationshipsNamed, diagramTypeChanges, mergedOptions, mergeKey, objectTypeChanges, objectTypeOf, planMerge,
  relationshipTypeChanges, rootChanges, sameCalculation, sameName, statusChanges, type ConnectorSetting, DATA_MODEL_ATTRIBUTE_KEYS, DATA_MODEL_ATTRIBUTES, DATA_MODEL_ENDS, familyOf, lineageOf, rootExclusionsOf, slugify, storedAttributes, storedCalculation, type TypeNode, type AttributeDef, type AttributeType, type Calculation, type Metamodel,
  type MetamodelDocument, type ObjectType, type DiagramType, type RelationshipType, type Status,
} from '@flow-ea/shared';
import { recordChange, recordChanges } from '../changes.js';
import type { Ctx } from '../context.js';
import { refuseIfArchived, withArchived, withLiveWrites, type Tx } from '../db.js';
import { toObject } from './model.js';
import { conflict, invalid, notFound } from '../errors.js';
import { loadTypeNodes, rootTypeId, typeNodesFrom } from './typeNodes.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const toAttribute = (r: any): AttributeDef => ({
  id: r.id, key: r.key, name: r.name, type: r.type, required: r.required, unique: r.is_unique,
  defaultValue: r.default_value, options: r.options, targetObjectTypeId: r.target_object_type_id, unit: r.unit, calculation: storedCalculation(r.calculation), position: r.position,
});
const toStatus = (r: any): Status => ({ id: r.id, name: r.name, colour: r.colour, position: r.position });

const toConnector = (t: any): ConnectorSetting | null => (t.connector_provider_type_id
  ? { providerRelationshipTypeId: t.connector_provider_type_id, consumerRelationshipTypeId: t.connector_consumer_type_id }
  : null);

type Owner = { kind: 'object_type' | 'relationship_type'; id: string };
const ownerColumn = (o: Owner) => (o.kind === 'object_type' ? 'object_type_id' : 'relationship_type_id');

export async function loadMetamodel(tx: Tx): Promise<Metamodel> {
  const org = await tx.query('SELECT metamodel_revision, leanix_enabled FROM app.organisations WHERE id = app.current_org()');
  const types = await tx.query('SELECT * FROM app.object_types ORDER BY lower(name)');
  const exclusions = await tx.query('SELECT object_type_id, attribute_id, relationship_type_id FROM app.root_exclusions');
  const rels = await tx.query('SELECT * FROM app.relationship_types ORDER BY lower(name)');
  const diagrams = await tx.query('SELECT * FROM app.diagram_types ORDER BY lower(name)');
  const attrs = await tx.query('SELECT * FROM app.attributes ORDER BY position, created_at');
  const statuses = await tx.query('SELECT * FROM app.statuses ORDER BY position');
  const dto = await tx.query('SELECT * FROM app.diagram_type_object_types');
  const { rootId, nodes } = typeNodesFrom(types.rows, exclusions.rows);
  const toType = (t: any, node: TypeNode | null): ObjectType => {
    // Ancestors first, so inherited attributes lead the form. A subtype with no statuses of its own uses the nearest ancestor's, the root's last.
    const lineage = node ? lineageOf(nodes, t.id) : [t.id];
    const switchedOff = node ? rootExclusionsOf(nodes, t.id) : new Set<string>();
    const inherited = (owner: string) => (owner === t.id ? null : owner);
    const statusOwner = lineage.find((id) => statuses.rows.some((s) => s.object_type_id === id));
    return {
      id: t.id, name: t.name, pluralName: t.plural_name, description: t.description,
      icon: t.icon, colour: t.colour, shape: t.shape, parentTypeId: t.parent_type_id, hotkey: t.hotkey,
      connector: toConnector(t),
      carriesChange: t.carries_change,
      rootTypeId: node ? rootId : null,
      rootExcludes: [...(node?.rootExcludes ?? [])],
      attributes: [...lineage].reverse().flatMap((owner) => attrs.rows
        .filter((a) => a.object_type_id === owner && !switchedOff.has(a.id)).map((a) => ({ ...toAttribute(a), inheritedFrom: inherited(owner) }))),
      statuses: statusOwner
        ? statuses.rows.filter((s) => s.object_type_id === statusOwner).map((s) => ({ ...toStatus(s), inheritedFrom: inherited(statusOwner) }))
        : [],
    };
  };
  return {
    revision: org.rows[0].metamodel_revision,
    leanix: org.rows[0].leanix_enabled,
    root: toType(types.rows.find((t) => t.is_root), null),
    objectTypes: nodes.map((n) => toType(n.row, n)),
    relationshipTypes: rels.rows.map((r): RelationshipType => ({
      id: r.id, name: r.name, inverseName: r.inverse_name, description: r.description,
      sourceTypeId: r.source_type_id, targetTypeId: r.target_type_id, direction: r.direction, cardinality: r.cardinality, lineStyle: r.line_style, containment: r.containment,
      dataModel: r.data_model, bundle: r.bundle,
      attributes: attrs.rows.filter((a) => a.relationship_type_id === r.id).map(toAttribute),
    })),
    diagramTypes: diagrams.rows.map((d): DiagramType => ({
      id: d.id, name: d.name, description: d.description, renderer: d.renderer,
      defaultLayout: d.default_layout, showLegend: d.show_legend,
      objectTypeIds: dto.rows.filter((x) => x.diagram_type_id === d.id).map((x) => x.object_type_id),
    })),
  };
}

/** Takes a row lock so a concurrent model write or metamodel edit cannot interleave with this one. */
async function lockRow(tx: Tx, table: string, id: string, what: string, mode: 'UPDATE' | 'SHARE' = 'UPDATE') {
  const { rows } = await tx.query(`SELECT * FROM app.${table} WHERE id = $1 FOR ${mode}`, [id]);
  if (!rows[0]) throw notFound(what);
  return rows[0];
}

async function ensureExists(tx: Tx, table: string, ids: string[], what: string) {
  if (ids.length === 0) return;
  const unique = [...new Set(ids)];
  const { rows } = await tx.query(`SELECT id FROM app.${table} WHERE id = ANY($1::uuid[])`, [unique]);
  if (rows.length !== unique.length) throw invalid(`${what} was not found`);
}

// ---- Object types

/** A type can carry change only once there is a Live workspace for its initiatives to change (1.22). */
async function requireLive(tx: Tx) {
  const { rows: [org] } = await tx.query('SELECT live_workspace_id FROM app.organisations WHERE id = app.current_org()');
  if (!org.live_workspace_id) throw invalid('Mark a Live workspace in Settings first. Initiatives carry change to it', [{ field: 'carriesChange', message: 'There is no Live workspace yet' }]);
}

async function typeNodes(tx: Tx) {
  return (await loadTypeNodes(tx)).nodes;
}

/** Attributes must stay distinct across a subtype and its ancestors, because it inherits them all. */
async function relatedAttributes(tx: Tx, typeId: string) {
  const nodes = await typeNodes(tx);
  const ids = [...new Set([...lineageOf(nodes, typeId), ...familyOf(nodes, typeId)])];
  return (await tx.query('SELECT key, name, position, object_type_id FROM app.attributes WHERE object_type_id = ANY($1::uuid[])', [ids])).rows;
}

/** Choosing the root as a parent is the same as choosing none, since every type without one inherits from it (1.23). */
async function parentOrNone(tx: Tx, parentTypeId: string | null | undefined): Promise<string | null> {
  if (!parentTypeId) return null;
  const { rows: [t] } = await tx.query('SELECT is_root FROM app.object_types WHERE id = $1', [parentTypeId]);
  return t?.is_root ? null : parentTypeId;
}

/** The root type is abstract and only ever an ancestor (1.23), so what makes a type usable does not apply to it. */
function refuseOnRoot(row: any, i: { parentTypeId?: unknown; hotkey?: unknown; connector?: unknown; carriesChange?: unknown }) {
  if (!row.is_root) return;
  const field = (['parentTypeId', 'hotkey', 'connector', 'carriesChange'] as const).find((f) => i[f] !== undefined && i[f] !== null && i[f] !== false);
  if (field) throw invalid(`${row.name} is the root type, which every type inherits from, so it cannot have this`, [{ field, message: 'Not available on the root type' }]);
}

/** Refuses the root type where only a type that objects can have makes sense (1.23). */
async function refuseRoot(tx: Tx, ids: string[], what: string, field: string) {
  if (ids.length === 0) return;
  const { rows: [r] } = await tx.query('SELECT name FROM app.object_types WHERE is_root AND id = ANY($1::uuid[])', [ids]);
  if (r) throw invalid(`${r.name} is the root type, which ${what}`, [{ field, message: 'Choose another type' }]);
}

export async function createObjectType(tx: Tx, ctx: Ctx, i: {
  name: string; pluralName: string; description: string; icon: string; colour: string; shape: string; parentTypeId?: string | null | undefined; hotkey?: string | null | undefined;
  connector?: ConnectorSetting | null | undefined; carriesChange?: boolean | undefined;
}) {
  const parentTypeId = await parentOrNone(tx, i.parentTypeId);
  if (parentTypeId) await ensureExists(tx, 'object_types', [parentTypeId], 'The parent type');
  if (i.carriesChange) await requireLive(tx);
  const { rows } = await tx.query(
    `INSERT INTO app.object_types (org_id, name, plural_name, description, icon, colour, shape, parent_type_id, hotkey, carries_change)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [ctx.orgId, i.name, i.pluralName, i.description, i.icon, i.colour, i.shape, parentTypeId, i.hotkey ?? null, i.carriesChange ?? false],
  );
  const t = rows[0];
  const state = { id: t.id, name: t.name, pluralName: t.plural_name, description: t.description, icon: t.icon, colour: t.colour, shape: t.shape, parentTypeId: t.parent_type_id, hotkey: t.hotkey, connector: null, carriesChange: t.carries_change };
  await recordChange(tx, ctx, { kind: 'object_type', id: t.id, action: 'created', after: state });
  // A new type may inherit relationship types that a connector setting names.
  if (i.connector) return { ...state, connector: (await setConnector(tx, ctx, t.id, i.connector)).connector };
  return state;
}

/**
 * Turns drawing as a connector on or off for a type (1.20). Placements of its objects as cards stay in
 * the database and are not drawn, so turning it off brings them back.
 */
async function setConnector(tx: Tx, ctx: Ctx, id: string, setting: ConnectorSetting | null) {
  const b = await lockRow(tx, 'object_types', id, 'Object type');
  if (setting) {
    await ensureExists(tx, 'relationship_types', [setting.providerRelationshipTypeId, setting.consumerRelationshipTypeId], 'A relationship type');
    const m = await loadMetamodel(tx);
    const issues = connectorIssues(m, id, setting);
    if (issues.length) throw invalid(issues[0]!, issues.map((message) => ({ field: 'connector', message })));
  }
  const { rows } = await tx.query(
    'UPDATE app.object_types SET connector_provider_type_id = $2, connector_consumer_type_id = $3 WHERE id = $1 RETURNING *',
    [id, setting?.providerRelationshipTypeId ?? null, setting?.consumerRelationshipTypeId ?? null],
  );
  await recordChange(tx, ctx, { kind: 'object_type', id, action: 'updated', before: { connector: toConnector(b) }, after: { connector: toConnector(rows[0]) } });
  return { ...rows[0], connector: toConnector(rows[0]) };
}

/** A relationship type that a connector names must keep fitting it, so a change to it is checked again (1.20). */
async function recheckConnectors(tx: Tx, relationshipTypeId: string) {
  const m = await loadMetamodel(tx);
  for (const t of m.objectTypes) {
    if (!t.connector || (t.connector.providerRelationshipTypeId !== relationshipTypeId && t.connector.consumerRelationshipTypeId !== relationshipTypeId)) continue;
    const issues = connectorIssues(m, t.id, t.connector);
    if (issues.length) throw conflict(`${t.name} draws as a connector through this relationship type, so this change cannot be made: ${issues[0]}`);
  }
}

/**
 * Every calculation must keep fitting the metamodel (1.28), so a change that could break one is followed by
 * this, which refuses the change and names the calculation.
 */
async function recheckCalculations(tx: Tx) {
  const { rows } = await tx.query("SELECT 1 FROM app.attributes WHERE type = 'calculated' LIMIT 1");
  if (rows.length === 0) return;
  const m = await loadMetamodel(tx);
  for (const t of [m.root, ...m.objectTypes]) {
    for (const a of t.attributes) {
      // An inherited one is checked where it is defined.
      if (!a.calculation || a.inheritedFrom) continue;
      const issue = calculationIssues(m, t.id, a.calculation)[0];
      if (issue) throw conflict(`${t.name}'s ${a.name} is calculated through this, so the change cannot be made until that calculation is changed: ${issue.message}`);
    }
  }
}

/** Refuses deleting a relationship type, attribute or status that a calculation uses, naming the calculation (1.28). */
async function refuseIfCalculatedFrom(tx: Tx, id: string, name: string) {
  const { rows: [use] } = await tx.query(
    `SELECT a.name, t.name AS type_name FROM app.attributes a JOIN app.object_types t ON t.id = a.object_type_id
     WHERE a.id <> $1::uuid AND (a.calculation->>'attributeId' = $1::text OR a.calculation->'statusIds' ? $1::text OR a.calculation->'where'->>'attributeId' = $1::text OR a.calculation->'path' @> jsonb_build_array(jsonb_build_object('relationshipTypeId', $1::text)))
     ORDER BY lower(t.name), lower(a.name) LIMIT 1`,
    [id],
  );
  if (use) throw conflict(`${use.type_name}'s ${use.name} is calculated from ${name}, so it cannot be deleted until that calculation is changed`);
}

/** Refuses a calculation that the metamodel does not allow on this type (1.28). */
async function checkCalculation(tx: Tx, owner: Owner, calculation: Calculation) {
  if (owner.kind !== 'object_type') throw invalid('Only object types have calculated attributes', [{ field: 'type', message: 'Not available on a relationship type' }]);
  const issues = calculationIssues(await loadMetamodel(tx), owner.id, calculation);
  if (issues.length) throw invalid(issues[0]!.message, issues);
}

export async function updateObjectType(tx: Tx, ctx: Ctx, id: string, i: Partial<{
  name: string; pluralName: string; description: string; icon: string; colour: string; shape: string; parentTypeId: string | null; hotkey: string | null;
  connector: ConnectorSetting | null; carriesChange: boolean;
}>) {
  const b = await lockRow(tx, 'object_types', id, 'Object type');
  refuseOnRoot(b, i);
  if (i.parentTypeId !== undefined) i = { ...i, parentTypeId: await parentOrNone(tx, i.parentTypeId) };
  const carries = i.carriesChange ?? b.carries_change;
  if (carries && !b.carries_change) await requireLive(tx);
  if (!carries && b.carries_change) {
    // Its objects would stop being initiatives, and their diagrams would stop scoping anything (1.22).
    const { rows: [{ count }] } = await tx.query('SELECT count(*)::int AS count FROM app.objects WHERE object_type_id = ANY($1::uuid[])', [familyOf(await typeNodes(tx), id)]);
    if (count > 0) throw conflict(`${b.name} has ${count} initiative(s), so it must keep carrying change`);
  }
  const parentTypeId = i.parentTypeId === undefined ? b.parent_type_id : i.parentTypeId;
  if (parentTypeId !== b.parent_type_id) {
    const nodes = await typeNodes(tx);
    if (parentTypeId) {
      await ensureExists(tx, 'object_types', [parentTypeId], 'The parent type');
      if (lineageOf(nodes, parentTypeId).includes(id)) throw invalid(`${b.name} cannot specialise itself or one of its own subtypes`, [{ field: 'parentTypeId', message: 'This would make a loop' }]);
    }
    const family = familyOf(nodes, id);
    const { rows: [{ count }] } = await tx.query('SELECT count(*)::int AS count FROM app.objects WHERE object_type_id = ANY($1::uuid[])', [family]);
    if (count > 0) throw conflict(`${b.name} has ${count} object(s), so its parent type cannot change yet`);
    await refuseIfArchived(tx, 'objects', 'object_type_id', family, b.name);
    if (parentTypeId) {
      const above = await tx.query('SELECT key, name FROM app.attributes WHERE object_type_id = ANY($1::uuid[])', [lineageOf(nodes, parentTypeId)]);
      const below = await tx.query('SELECT key, name FROM app.attributes WHERE object_type_id = ANY($1::uuid[])', [family]);
      const clash = below.rows.find((x) => above.rows.some((a) => a.key === x.key || a.name.toLowerCase() === x.name.toLowerCase()));
      if (clash) throw conflict(`${b.name} and the chosen parent type both define ${clash.name}`);
    }
  }
  const { rows } = await tx.query(
    `UPDATE app.object_types SET name = $2, plural_name = $3, description = $4, icon = $5, colour = $6, shape = $7, parent_type_id = $8, hotkey = $9, carries_change = $10
     WHERE id = $1 RETURNING *`,
    [id, i.name ?? b.name, i.pluralName ?? b.plural_name, i.description ?? b.description, i.icon ?? b.icon, i.colour ?? b.colour, i.shape ?? b.shape,
      parentTypeId, i.hotkey === undefined ? b.hotkey : i.hotkey, carries],
  );
  await recordChange(tx, ctx, { kind: 'object_type', id, action: 'updated', before: b, after: rows[0] });
  if (parentTypeId !== b.parent_type_id) {
    // A new parent can bring a connector setting, or change what the ends of this type's own one mean.
    const m = await loadMetamodel(tx);
    for (const t of m.objectTypes) {
      if (!t.connector || !lineageOf(m.objectTypes, t.id).concat(familyOf(m.objectTypes, t.id)).includes(id)) continue;
      const issues = connectorIssues(m, t.id, t.connector);
      if (issues.length) throw conflict(`The parent type cannot change, because ${issues[0]}`);
    }
    await recheckCalculations(tx);
  }
  if (i.connector !== undefined) return setConnector(tx, ctx, id, i.connector);
  return { ...rows[0], connector: toConnector(rows[0]) };
}

/** Interim guard until 1.12 and 1.13: anything in use cannot be deleted. The reason names what uses it. */
export async function deleteObjectType(tx: Tx, ctx: Ctx, id: string) {
  const b = await lockRow(tx, 'object_types', id, 'Object type');
  if (b.is_root) throw conflict(`${b.name} is the root type, which every type inherits from, so it cannot be deleted`);
  const { rows: [u] } = await tx.query(
    `SELECT
       (SELECT count(*)::int FROM app.objects WHERE object_type_id = $1) AS objects,
       (SELECT count(*)::int FROM app.relationship_types WHERE source_type_id = $1 OR target_type_id = $1) AS rel_types,
       (SELECT count(*)::int FROM app.diagram_type_object_types WHERE object_type_id = $1) AS diagram_types,
       (SELECT count(*)::int FROM app.attributes WHERE target_object_type_id = $1 AND object_type_id IS DISTINCT FROM $1) AS references,
       (SELECT count(*)::int FROM app.object_types WHERE parent_type_id = $1) AS subtypes`,
    [id],
  );
  const uses = [
    u.objects && `${u.objects} object(s)`,
    u.rel_types && `${u.rel_types} relationship type(s)`,
    u.diagram_types && `${u.diagram_types} diagram type(s)`,
    u.references && `${u.references} reference attribute(s)`,
    u.subtypes && `${u.subtypes} subtype(s)`,
  ].filter(Boolean);
  if (uses.length) throw conflict(`${b.name} is in use by ${uses.join(', ')}, so it cannot be deleted yet`);
  await refuseIfArchived(tx, 'objects', 'object_type_id', id, b.name);
  await tx.query('DELETE FROM app.attributes WHERE target_object_type_id = $1', [id]);
  await tx.query('DELETE FROM app.object_types WHERE id = $1', [id]);
  await recheckCalculations(tx);
  await recordChange(tx, ctx, { kind: 'object_type', id, action: 'deleted', before: b });
}

// ---- Relationship types

export async function createRelationshipType(tx: Tx, ctx: Ctx, i: {
  name: string; inverseName: string; description: string; sourceTypeId: string; targetTypeId: string;
  direction: string; cardinality: string; lineStyle: string; containment?: boolean | undefined; dataModel?: boolean | undefined; bundle?: boolean | undefined;
}) {
  await ensureExists(tx, 'object_types', [i.sourceTypeId, i.targetTypeId], 'A source or target object type');
  // Containment on a base relationship type would let any object hold any other, so it starts off (1.23).
  const root = await rootTypeId(tx);
  const containment = i.containment ?? !(i.sourceTypeId === root || i.targetTypeId === root);
  const { rows } = await tx.query(
    `INSERT INTO app.relationship_types (org_id, name, inverse_name, description, source_type_id, target_type_id, direction, cardinality, line_style, containment, data_model, bundle)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
    [ctx.orgId, i.name, i.inverseName, i.description, i.sourceTypeId, i.targetTypeId, i.direction, i.cardinality, i.lineStyle, containment, i.dataModel ?? false, i.bundle ?? false],
  );
  const r = rows[0];
  const state = {
    id: r.id, name: r.name, inverseName: r.inverse_name, description: r.description, sourceTypeId: r.source_type_id,
    targetTypeId: r.target_type_id, direction: r.direction, cardinality: r.cardinality, lineStyle: r.line_style, containment: r.containment,
    dataModel: r.data_model, bundle: r.bundle,
  };
  await recordChange(tx, ctx, { kind: 'relationship_type', id: r.id, action: 'created', after: state });
  if (r.data_model) await ensureDataModelAttributes(tx, ctx, r.id);
  return state;
}

/** Gives a relationship type with data model ends the two attributes that hold them, unless it has them already (1.19). */
async function ensureDataModelAttributes(tx: Tx, ctx: Ctx, id: string) {
  const { rows } = await tx.query('SELECT key FROM app.attributes WHERE relationship_type_id = $1', [id]);
  for (const a of [DATA_MODEL_ATTRIBUTES.source, DATA_MODEL_ATTRIBUTES.target]) {
    if (rows.some((r) => r.key === a.key)) continue;
    await createAttribute(tx, ctx, { kind: 'relationship_type', id }, {
      key: a.key, name: a.name, type: 'single_select', required: false, unique: false, options: [...DATA_MODEL_ENDS],
    });
  }
}

/** While a relationship type draws data model ends, the attributes holding them stay. */
function refuseIfDataModelEnd(owner: { kind: string; id: string }, ownerRow: any, key: string, what: string) {
  if (owner.kind === 'relationship_type' && ownerRow.data_model && DATA_MODEL_ATTRIBUTE_KEYS.includes(key)) {
    throw conflict(`${ownerRow.name} draws data model ends from this attribute, so it cannot be ${what} while that is on`);
  }
}

export async function updateRelationshipType(tx: Tx, ctx: Ctx, id: string, i: Partial<{
  name: string; inverseName: string; description: string; sourceTypeId: string; targetTypeId: string;
  direction: string; cardinality: string; lineStyle: string; containment: boolean; dataModel: boolean; bundle: boolean;
}>) {
  const b = await lockRow(tx, 'relationship_types', id, 'Relationship type');
  const { rows: [{ count }] } = await tx.query('SELECT count(*)::int AS count FROM app.relationships WHERE relationship_type_id = $1', [id]);
  const changesEnds = (i.sourceTypeId && i.sourceTypeId !== b.source_type_id) || (i.targetTypeId && i.targetTypeId !== b.target_type_id);
  if (count > 0 && changesEnds) throw conflict(`${b.name} has ${count} relationship(s), so its source and target types cannot change yet`);
  if (changesEnds) await refuseIfArchived(tx, 'relationships', 'relationship_type_id', id, b.name);
  if (count > 0 && i.cardinality && i.cardinality !== b.cardinality && i.cardinality !== 'many_to_many') {
    throw conflict(`${b.name} has ${count} relationship(s), so its cardinality can only be widened to many to many`);
  }
  await ensureExists(tx, 'object_types', [i.sourceTypeId, i.targetTypeId].filter((x): x is string => !!x), 'A source or target object type');
  const { rows } = await tx.query(
    `UPDATE app.relationship_types SET name = $2, inverse_name = $3, description = $4, source_type_id = $5,
       target_type_id = $6, direction = $7, cardinality = $8, line_style = $9, containment = $10, data_model = $11, bundle = $12 WHERE id = $1 RETURNING *`,
    [id, i.name ?? b.name, i.inverseName ?? b.inverse_name, i.description ?? b.description, i.sourceTypeId ?? b.source_type_id,
      i.targetTypeId ?? b.target_type_id, i.direction ?? b.direction, i.cardinality ?? b.cardinality, i.lineStyle ?? b.line_style, i.containment ?? b.containment,
      i.dataModel ?? b.data_model, i.bundle ?? b.bundle],
  );
  await recordChange(tx, ctx, { kind: 'relationship_type', id, action: 'updated', before: b, after: rows[0] });
  if (changesEnds) {
    // Switching off applies only to a root end (1.24), so it goes with the root end.
    const root = await rootTypeId(tx);
    if (rows[0].source_type_id !== root && rows[0].target_type_id !== root) await tx.query('DELETE FROM app.root_exclusions WHERE relationship_type_id = $1', [id]);
  }
  await recheckConnectors(tx, id);
  await recheckCalculations(tx);
  // Turning the ends off keeps the attributes and their values, so turning them back on restores the drawing.
  if (rows[0].data_model) await ensureDataModelAttributes(tx, ctx, id);
  return rows[0];
}

export async function deleteRelationshipType(tx: Tx, ctx: Ctx, id: string) {
  const b = await lockRow(tx, 'relationship_types', id, 'Relationship type');
  const { rows: [{ count }] } = await tx.query('SELECT count(*)::int AS count FROM app.relationships WHERE relationship_type_id = $1', [id]);
  if (count > 0) throw conflict(`${b.name} is in use by ${count} relationship(s), so it cannot be deleted yet`);
  const { rows: [uses] } = await tx.query('SELECT name FROM app.object_types WHERE connector_provider_type_id = $1 OR connector_consumer_type_id = $1 LIMIT 1', [id]);
  if (uses) throw conflict(`${uses.name} draws as a connector through ${b.name}, so it cannot be deleted yet`);
  await refuseIfCalculatedFrom(tx, id, b.name);
  await refuseIfArchived(tx, 'relationships', 'relationship_type_id', id, b.name);
  await tx.query('DELETE FROM app.relationship_types WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'relationship_type', id, action: 'deleted', before: b });
}

// ---- Attributes

const entityTable = (o: Owner) => (o.kind === 'object_type' ? 'objects' : 'relationships');
const entityTypeColumn = (o: Owner) => (o.kind === 'object_type' ? 'object_type_id' : 'relationship_type_id');
const ownerTable = (o: Owner) => (o.kind === 'object_type' ? 'object_types' : 'relationship_types');

/** Counts items of the owning type, including its subtypes, which inherit its attributes. */
async function countEntities(tx: Tx, o: Owner, where = 'true', params: unknown[] = []): Promise<number> {
  const ids = o.kind === 'object_type' ? familyOf(await typeNodes(tx), o.id) : [o.id];
  const { rows } = await tx.query(
    `SELECT count(*)::int AS count FROM app.${entityTable(o)} WHERE ${entityTypeColumn(o)} = ANY($1::uuid[]) AND (${where})`,
    [ids, ...params],
  );
  return rows[0].count;
}

export async function createAttribute(tx: Tx, ctx: Ctx, owner: Owner, i: {
  name: string; type: AttributeType; required: boolean; unique: boolean; defaultValue?: unknown; options: string[];
  targetObjectTypeId?: string | null; key?: string; unit?: string | null | undefined; calculation?: Calculation | null | undefined;
  /** Same-named attributes of other types that a root attribute takes over, keeping their values (1.25). */
  merge?: string[] | undefined;
}) {
  const ownerRow = await lockRow(tx, ownerTable(owner), owner.id, 'The owning type');
  if (i.merge?.length && !(owner.kind === 'object_type' && ownerRow.is_root)) throw invalid('Only an attribute of the root type can merge others', [{ field: 'merge', message: 'Not available here' }]);
  const absorbed = i.merge?.length ? await absorbAttributes(tx, ctx, i, i.merge) : null;
  if (absorbed) i = { ...i, options: absorbed.options };
  if (i.required && (await countEntities(tx, owner)) > 0) {
    throw conflict(`${i.name} cannot be required yet because items of this type already exist. Add it as optional, fill it in, then mark it required`);
  }
  if (i.targetObjectTypeId) {
    await ensureExists(tx, 'object_types', [i.targetObjectTypeId], 'The referenced object type');
    await refuseRoot(tx, [i.targetObjectTypeId], 'no object has as its type, so nothing could be referred to', 'targetObjectTypeId');
  }

  if (i.calculation) await checkCalculation(tx, owner, i.calculation);

  const { rows: existing } = await tx.query(
    `SELECT key, position FROM app.attributes WHERE ${ownerColumn(owner)} = $1`, [owner.id],
  );
  // A subtype shows its ancestors' attributes as its own, so a name cannot repeat anywhere in the hierarchy.
  const related = owner.kind === 'object_type' ? (await relatedAttributes(tx, owner.id)).filter((a) => a.object_type_id !== owner.id) : [];
  const clash = related.find((a) => a.name.toLowerCase() === i.name.toLowerCase());
  if (clash && ownerRow.is_root) {
    const { rows: [t] } = await tx.query('SELECT name FROM app.object_types WHERE id = $1', [clash.object_type_id]);
    throw conflict(`${t.name} already has an attribute called ${i.name}. Merge it into this one, or rename it first`, [{ field: 'name', message: 'Another type has this attribute' }]);
  }
  if (clash) throw conflict(`${i.name} is already defined by a parent type or subtype`, [{ field: 'name', message: 'A parent type or subtype already has this attribute' }]);
  const taken = [...existing, ...related];
  const base = i.key ?? slugify(i.name);
  let key = base;
  for (let n = 2; taken.some((e) => e.key === key); n++) key = `${base}_${n}`;
  const position = existing.reduce((m, e) => Math.max(m, e.position + 1), 0);

  const { rows } = await tx.query(
    `INSERT INTO app.attributes (org_id, ${ownerColumn(owner)}, key, name, type, required, is_unique, default_value, options, target_object_type_id, position, unit, calculation)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
    [ctx.orgId, owner.id, key, i.name, i.type, i.required, i.unique,
      i.defaultValue === undefined || i.defaultValue === null ? null : JSON.stringify(i.defaultValue),
      JSON.stringify(i.options), i.targetObjectTypeId ?? null, position, i.unit ?? null, i.calculation ? JSON.stringify(i.calculation) : null],
  );
  const state = toAttribute(rows[0]);
  await recordChange(tx, ctx, { kind: 'attribute', id: state.id, action: 'created', after: { ...state, owner } });
  if (absorbed) await absorbed.moveTo(state);
  return state;
}

async function loadAttribute(tx: Tx, id: string) {
  const row = await lockRow(tx, 'attributes', id, 'Attribute');
  const owner: Owner = row.object_type_id
    ? { kind: 'object_type', id: row.object_type_id }
    : { kind: 'relationship_type', id: row.relationship_type_id };
  const ownerRow = await lockRow(tx, ownerTable(owner), owner.id, 'The owning type');
  return { row, owner, ownerRow };
}

export async function updateAttribute(tx: Tx, ctx: Ctx, id: string, i: {
  name?: string; required?: boolean; unique?: boolean; type?: AttributeType; defaultValue?: unknown; options?: string[];
  unit?: string | null; calculation?: Calculation;
}) {
  const { row: b, owner, ownerRow } = await loadAttribute(tx, id);
  if (i.type && i.type !== b.type) refuseIfDataModelEnd(owner, ownerRow, b.key, 'retyped');
  const inUse = await countEntities(tx, owner, 'attributes ? ($2::text)', [b.key]);
  const next = {
    name: i.name ?? b.name,
    type: i.type ?? (b.type as AttributeType),
    required: i.required ?? b.required,
    unique: i.unique ?? b.is_unique,
    defaultValue: i.defaultValue === undefined ? b.default_value : i.defaultValue,
    options: i.options ?? (b.options as string[]),
    // A unit goes with the numbers it describes, so giving the attribute another type drops it.
    unit: (i.type ?? b.type) !== 'number' && i.unit === undefined ? null : i.unit === undefined ? b.unit as string | null : i.unit,
    calculation: i.calculation ?? storedCalculation(b.calculation),
  };
  if (next.type !== b.type && (next.type === 'calculated' || b.type === 'calculated')) {
    throw conflict(`${b.name} cannot ${b.type === 'calculated' ? 'stop being calculated' : 'become calculated'}. Add another attribute instead`, [{ field: 'type', message: 'Add another attribute instead' }]);
  }
  const issues = attributeDefinitionIssues(next);
  if (issues.length) throw invalid(issues[0]!.message, issues);
  if (i.calculation) await checkCalculation(tx, owner, i.calculation);

  if (next.type !== b.type && inUse > 0) {
    throw conflict(`${b.name} holds values on ${inUse} item(s), so its type cannot change yet`);
  }
  if (next.required && !b.required) {
    const missing = await countEntities(tx, owner, 'NOT (attributes ? ($2::text))', [b.key]);
    if (missing > 0) throw conflict(`${missing} item(s) have no value for ${b.name}, so it cannot be required yet`);
  }
  if (next.unique && !b.is_unique && inUse > 0) {
    throw conflict(`${b.name} already holds values on ${inUse} item(s), so it cannot be made unique yet`);
  }
  if (!next.unique && b.is_unique) {
    await tx.query('DELETE FROM app.unique_values WHERE attribute_id = $1', [id]);
  }
  const removed = (b.options as string[]).filter((o) => !next.options.includes(o));
  if (removed.length) {
    const used = await countEntities(
      tx, owner,
      'attributes->($2::text) ?| $3::text[]',
      [b.key, removed],
    );
    if (used > 0) throw conflict(`${used} item(s) use the option(s) ${removed.join(', ')}, so they cannot be removed yet`);
  }
  const { rows } = await tx.query(
    `UPDATE app.attributes SET name = $2, type = $3, required = $4, is_unique = $5, default_value = $6, options = $7, unit = $8, calculation = $9 WHERE id = $1 RETURNING *`,
    [id, next.name, next.type, next.required, next.unique,
      next.defaultValue === undefined || next.defaultValue === null ? null : JSON.stringify(next.defaultValue),
      JSON.stringify(next.options), next.unit, next.calculation ? JSON.stringify(next.calculation) : null],
  );
  const state = toAttribute(rows[0]);
  await recordChange(tx, ctx, { kind: 'attribute', id, action: 'updated', before: toAttribute(b), after: state });
  // An option taken away may be one a calculation counts by (1.32).
  if (next.type !== b.type || removed.length) await recheckCalculations(tx);
  return state;
}

export async function deleteAttribute(tx: Tx, ctx: Ctx, id: string) {
  const { row: b, owner, ownerRow } = await loadAttribute(tx, id);
  refuseIfDataModelEnd(owner, ownerRow, b.key, 'deleted');
  const inUse = await countEntities(tx, owner, 'attributes ? ($2::text)', [b.key]);
  if (inUse > 0) throw conflict(`${b.name} holds values on ${inUse} item(s), so it cannot be deleted yet`);
  await refuseIfCalculatedFrom(tx, id, b.name);
  await tx.query('DELETE FROM app.attributes WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'attribute', id, action: 'deleted', before: toAttribute(b) });
}

// ---- The root type's items (1.23, 1.24, 1.25)

/** A root attribute or a relationship type with the root at an end, which types can switch off. */
async function rootItem(tx: Tx, itemId: string) {
  const root = await rootTypeId(tx);
  const { rows: [a] } = await tx.query('SELECT id, key, name FROM app.attributes WHERE id = $1 AND object_type_id = $2', [itemId, root]);
  if (a) return { kind: 'attribute' as const, root, row: a };
  const { rows: [r] } = await tx.query('SELECT * FROM app.relationship_types WHERE id = $1 AND (source_type_id = $2 OR target_type_id = $2)', [itemId, root]);
  if (r) return { kind: 'relationship_type' as const, root, row: r };
  throw notFound('An attribute or relationship type of the root type');
}

/** The relationships that stand in the way of switching a base relationship type off on a type: its family's objects at a root end. */
async function relationshipsAtRootEnd(tx: Tx, rel: any, root: string, family: string[], limit: number | null) {
  const ends = [rel.source_type_id === root && 's.object_type_id = ANY($2::uuid[])', rel.target_type_id === root && 'g.object_type_id = ANY($2::uuid[])'].filter(Boolean);
  // Archived ones count, since restoring one would break the rule.
  return withArchived(tx, async () => (await tx.query(
    `SELECT r.id, s.name AS source_name, g.name AS target_name, w.name AS workspace_name, count(*) OVER ()::int AS total
     FROM app.relationships r JOIN app.objects s ON s.id = r.source_id JOIN app.objects g ON g.id = r.target_id JOIN app.workspaces w ON w.id = r.workspace_id
     WHERE r.relationship_type_id = $1 AND (${ends.join(' OR ')})
     ORDER BY lower(s.name), lower(g.name) LIMIT $3`,
    [rel.id, family, limit],
  )).rows);
}

/**
 * What switching a root item off on a type affects (1.24): for an attribute, how many objects hold a
 * value, which stays stored but hidden; for a relationship type, the relationships that must go first.
 */
export async function rootItemImpact(tx: Tx, typeId: string, itemId: string) {
  const t = await lockRow(tx, 'object_types', typeId, 'Object type', 'SHARE');
  if (t.is_root) throw invalid('The root type has its own items, which it cannot switch off');
  const item = await rootItem(tx, itemId);
  const family = familyOf(await typeNodes(tx), typeId);
  if (item.kind === 'attribute') {
    const { rows: [{ count }] } = await withArchived(tx, () => tx.query(
      'SELECT count(*)::int AS count FROM app.objects WHERE object_type_id = ANY($1::uuid[]) AND attributes ? ($2::text)', [family, item.row.key]));
    return { kind: item.kind, values: count as number, relationships: [], relationshipCount: 0 };
  }
  const rows = await relationshipsAtRootEnd(tx, item.row, item.root, family, 20);
  return {
    kind: item.kind, values: 0, relationshipCount: rows[0]?.total ?? 0,
    relationships: rows.map((r) => ({ id: r.id, label: `${r.source_name} ${item.row.name} ${r.target_name}`, workspaceName: r.workspace_name })),
  };
}

/**
 * Switches one of the root's attributes or relationship types off or on for a type and its subtypes (1.24).
 * A subtype cannot undo what an ancestor switched off. A relationship type cannot be switched off while
 * such relationships exist, so that nothing in the model breaks the metamodel.
 */
export async function setRootItemInherited(tx: Tx, ctx: Ctx, typeId: string, itemId: string, inherited: boolean) {
  const t = await lockRow(tx, 'object_types', typeId, 'Object type');
  if (t.is_root) throw invalid('The root type has its own items, which it cannot switch off');
  const item = await rootItem(tx, itemId);
  const nodes = await typeNodes(tx);
  const ancestor = lineageOf(nodes, typeId).slice(1).find((id) => nodes.find((n) => n.id === id)?.rootExcludes?.includes(itemId));
  if (ancestor) {
    const { rows: [a] } = await tx.query('SELECT name FROM app.object_types WHERE id = $1', [ancestor]);
    throw conflict(`${a.name} has switched ${item.row.name} off, so ${t.name} does not have it either. Switch it on for ${a.name} first`);
  }
  const own = nodes.find((n) => n.id === typeId)?.rootExcludes?.includes(itemId) ?? false;
  if (own === !inherited) return loadMetamodel(tx);
  const column = item.kind === 'attribute' ? 'attribute_id' : 'relationship_type_id';
  if (inherited) {
    await tx.query(`DELETE FROM app.root_exclusions WHERE object_type_id = $1 AND ${column} = $2`, [typeId, itemId]);
  } else {
    if (item.kind === 'relationship_type') {
      const rows = await relationshipsAtRootEnd(tx, item.row, item.root, familyOf(nodes, typeId), 5);
      if (rows.length) {
        throw conflict(`${t.name} objects have ${rows[0].total} "${item.row.name}" relationship(s), archived ones included, such as ${rows.map((r) => `${r.source_name} ${item.row.name} ${r.target_name}`).join(', ')}. Remove them first`);
      }
    }
    // Its subtypes' own switches are now inherited, so they go.
    await tx.query(`DELETE FROM app.root_exclusions WHERE object_type_id = ANY($1::uuid[]) AND ${column} = $2`, [familyOf(nodes, typeId), itemId]);
    await tx.query(`INSERT INTO app.root_exclusions (org_id, object_type_id, ${column}) VALUES ($1, $2, $3)`, [ctx.orgId, typeId, itemId]);
  }
  await recheckCalculations(tx);
  await recordChange(tx, ctx, {
    kind: 'object_type', id: typeId, action: 'updated',
    before: { rootItem: { id: itemId, name: item.row.name, inherited: !inherited } }, after: { rootItem: { id: itemId, name: item.row.name, inherited } },
  });
  return loadMetamodel(tx);
}

/** Same-named attributes on other types that a new root attribute could take over (1.25). */
export async function mergeCandidates(tx: Tx, name: string) {
  const { rows } = await tx.query(
    `SELECT a.id, a.key, a.name, a.type, a.options, a.target_object_type_id, a.is_unique, a.unit, t.id AS type_id, t.name AS type_name
     FROM app.attributes a JOIN app.object_types t ON t.id = a.object_type_id
     WHERE NOT t.is_root AND lower(a.name) = lower($1) ORDER BY lower(t.name)`,
    [name.trim()],
  );
  const nodes = await typeNodes(tx);
  const out = [];
  for (const r of rows) {
    const { rows: [{ count }] } = await withArchived(tx, () => tx.query(
      'SELECT count(*)::int AS count FROM app.objects WHERE object_type_id = ANY($1::uuid[]) AND attributes ? ($2::text)', [familyOf(nodes, r.type_id), r.key]));
    out.push({ id: r.id, name: r.name, type: r.type as AttributeType, options: r.options as string[], targetObjectTypeId: r.target_object_type_id, unique: r.is_unique, unit: r.unit as string | null, objectTypeId: r.type_id, objectTypeName: r.type_name, values: count as number });
  }
  return out;
}

/**
 * Folds same-named attributes of other types into a new root attribute (1.25), keeping their values.
 * Each must be of the same kind. Values under another key move to the root attribute's key, in every
 * workspace, Live included, since the metamodel is the organisation's. Called before the new attribute
 * is inserted, so that the names it takes over no longer clash.
 */
async function absorbAttributes(tx: Tx, ctx: Ctx, i: { name: string; type: AttributeType; unique: boolean; options: string[]; targetObjectTypeId?: string | null; unit?: string | null | undefined }, ids: string[]) {
  const candidates = await mergeCandidates(tx, i.name);
  const merging = candidates.filter((c) => ids.includes(c.id));
  if (merging.length !== new Set(ids).size) throw invalid(`Only attributes called ${i.name} on other types can be merged`, [{ field: 'merge', message: 'Choose attributes with the same name' }]);
  const wrongKind = merging.find((c) => c.type !== i.type || (i.type === 'reference' && c.targetObjectTypeId !== (i.targetObjectTypeId ?? null)));
  if (wrongKind) throw conflict(`${wrongKind.objectTypeName}'s ${wrongKind.name} is a different kind of attribute, so it cannot be merged. Rename or delete it first`, [{ field: 'merge', message: 'Different kind' }]);
  if (i.type === 'calculated' && merging.length) throw conflict(`Calculated attributes cannot be merged. Rename or delete ${merging[0]!.objectTypeName}'s ${merging[0]!.name} first`, [{ field: 'merge', message: 'Calculated' }]);
  const otherUnit = merging.find((c) => c.unit !== (i.unit ?? null));
  if (otherUnit) throw conflict(`${otherUnit.objectTypeName}'s ${otherUnit.name} is counted in ${otherUnit.unit ?? 'no unit'}, not ${i.unit ?? 'no unit'}, so it cannot be merged. Give both the same unit first`, [{ field: 'unit', message: 'Different units' }]);
  if (i.unique) {
    const held = merging.find((c) => c.values > 0);
    if (held) throw conflict(`${held.objectTypeName}'s ${held.name} holds values, so the merged attribute cannot be unique yet. Merge it, then make it unique`, [{ field: 'unique', message: 'Values exist' }]);
  }
  const options = [...new Set([...i.options, ...merging.flatMap((c) => c.options)])];
  const nodes = await typeNodes(tx);
  const rows = await Promise.all(merging.map((c) => lockRow(tx, 'attributes', c.id, 'Attribute')));
  for (const c of rows) {
    const owner: Owner = { kind: 'object_type', id: c.object_type_id };
    await tx.query('DELETE FROM app.attributes WHERE id = $1', [c.id]);
    await recordChange(tx, ctx, { kind: 'attribute', id: c.id, action: 'deleted', before: { ...toAttribute(c), owner, mergedInto: i.name } });
  }
  return {
    options,
    /** Moves the values, and what calculations use, once the new attribute exists. */
    moveTo: async ({ id, key }: { id: string; key: string }) => {
      const { rows: using } = await tx.query("SELECT * FROM app.attributes WHERE calculation->>'attributeId' = ANY($1::text[]) OR calculation->'where'->>'attributeId' = ANY($1::text[])", [rows.map((r) => r.id)]);
      for (const u of using) {
        const old = storedCalculation(u.calculation)!;
        const moved = (x: string) => (rows.some((r) => r.id === x) ? id : x);
        const calculation: Calculation = { ...old, attributeId: old.attributeId && moved(old.attributeId), where: old.where && { ...old.where, attributeId: moved(old.where.attributeId) } };
        const { rows: [next] } = await tx.query('UPDATE app.attributes SET calculation = $2 WHERE id = $1 RETURNING *', [u.id, JSON.stringify(calculation)]);
        await recordChange(tx, ctx, { kind: 'attribute', id: u.id, action: 'updated', before: toAttribute(u), after: toAttribute(next) });
      }
      for (const c of rows.filter((x) => x.key !== key)) {
        const updated = await withArchived(tx, () => withLiveWrites(tx, async () => (await tx.query(
          `UPDATE app.objects o SET attributes = (o.attributes - ($2::text)) || jsonb_build_object($3::text, o.attributes->($2::text)), version = o.version + 1, updated_at = now()
           FROM app.objects b WHERE b.id = o.id AND o.object_type_id = ANY($1::uuid[]) AND o.attributes ? ($2::text) RETURNING o.*, b.attributes AS before_attributes`,
          [familyOf(nodes, c.object_type_id), c.key, key],
        )).rows));
        const byWorkspace = new Map<string, any[]>();
        for (const r of updated) byWorkspace.set(r.workspace_id, [...(byWorkspace.get(r.workspace_id) ?? []), r]);
        for (const [workspaceId, list] of byWorkspace) {
          await recordChanges(tx, ctx, workspaceId, list.map((r) => ({
            kind: 'object' as const, id: r.id, action: 'updated' as const,
            before: { ...toObject(r), attributes: r.before_attributes, version: r.version - 1 }, after: toObject(r),
          })));
        }
      }
    },
  };
}

// ---- Statuses

export async function createStatus(tx: Tx, ctx: Ctx, objectTypeId: string, i: { name: string; colour: string }) {
  await lockRow(tx, 'object_types', objectTypeId, 'Object type');
  const { rows } = await tx.query(
    `INSERT INTO app.statuses (org_id, object_type_id, name, colour, position)
     VALUES ($1, $2, $3, $4, (SELECT coalesce(max(position) + 1, 0) FROM app.statuses WHERE object_type_id = $2)) RETURNING *`,
    [ctx.orgId, objectTypeId, i.name, i.colour],
  );
  const state = toStatus(rows[0]);
  await recordChange(tx, ctx, { kind: 'status', id: state.id, action: 'created', after: { ...state, objectTypeId } });
  // A subtype's first status replaces those it inherited, which a calculation may name.
  await recheckCalculations(tx);
  return state;
}

export async function updateStatus(tx: Tx, ctx: Ctx, id: string, i: { name?: string; colour?: string }) {
  const b = await lockRow(tx, 'statuses', id, 'Status');
  const { rows } = await tx.query('UPDATE app.statuses SET name = $2, colour = $3 WHERE id = $1 RETURNING *', [id, i.name ?? b.name, i.colour ?? b.colour]);
  const state = toStatus(rows[0]);
  await recordChange(tx, ctx, { kind: 'status', id, action: 'updated', before: toStatus(b), after: state });
  return state;
}

export async function deleteStatus(tx: Tx, ctx: Ctx, id: string) {
  const b = await lockRow(tx, 'statuses', id, 'Status');
  const { rows: [{ count }] } = await tx.query('SELECT count(*)::int AS count FROM app.objects WHERE status_id = $1', [id]);
  if (count > 0) throw conflict(`${count} object(s) have the status ${b.name}, so it cannot be deleted yet`);
  await refuseIfCalculatedFrom(tx, id, `the status ${b.name}`);
  await refuseIfArchived(tx, 'objects', 'status_id', id, `the status ${b.name}`);
  await tx.query('DELETE FROM app.statuses WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'status', id, action: 'deleted', before: toStatus(b) });
}

// ---- Diagram types

async function setDiagramTypeMembers(tx: Tx, ctx: Ctx, id: string, objectTypeIds: string[]) {
  await ensureExists(tx, 'object_types', objectTypeIds, 'An object type');
  await refuseRoot(tx, objectTypeIds, 'no object has as its type, so a diagram cannot show it', 'objectTypeIds');
  await tx.query('DELETE FROM app.diagram_type_object_types WHERE diagram_type_id = $1', [id]);
  for (const t of new Set(objectTypeIds)) {
    await tx.query('INSERT INTO app.diagram_type_object_types (org_id, diagram_type_id, object_type_id) VALUES ($1, $2, $3)', [ctx.orgId, id, t]);
  }
}

export async function createDiagramType(tx: Tx, ctx: Ctx, i: {
  name: string; description: string; renderer: string; defaultLayout: string; showLegend: boolean;
  objectTypeIds: string[];
}) {
  const { rows } = await tx.query(
    `INSERT INTO app.diagram_types (org_id, name, description, renderer, default_layout, show_legend)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [ctx.orgId, i.name, i.description, i.renderer, i.defaultLayout, i.showLegend],
  );
  const id: string = rows[0].id;
  await setDiagramTypeMembers(tx, ctx, id, i.objectTypeIds);
  const state = { id, ...i, objectTypeIds: [...new Set(i.objectTypeIds)] };
  await recordChange(tx, ctx, { kind: 'diagram_type', id, action: 'created', after: state });
  return state;
}

export async function updateDiagramType(tx: Tx, ctx: Ctx, id: string, i: Partial<{
  name: string; description: string; renderer: string; defaultLayout: string; showLegend: boolean;
  objectTypeIds: string[];
}>) {
  const b = await lockRow(tx, 'diagram_types', id, 'Diagram type');
  // Interim guard, as for other metamodel items: a narrower diagram type must not strand what is already drawn.
  if (i.objectTypeIds) {
    const { rows: [u] } = await tx.query(
      `SELECT count(*)::int AS count FROM app.diagram_elements e
       JOIN app.diagrams d ON d.id = e.diagram_id JOIN app.objects o ON o.id = e.object_id
       WHERE d.diagram_type_id = $1 AND NOT (o.object_type_id = ANY($2::uuid[]))`,
      [id, i.objectTypeIds],
    );
    if (u.count > 0) throw conflict(`${u.count} placed object(s) use an object type you are removing from ${b.name}, so it cannot be removed yet`);
  }
  const members = async () => ({
    objectTypeIds: (await tx.query('SELECT object_type_id AS v FROM app.diagram_type_object_types WHERE diagram_type_id = $1', [id])).rows.map((r) => r.v as string),
  });
  const beforeMembers = await members();
  const { rows } = await tx.query(
    `UPDATE app.diagram_types SET name = $2, description = $3, renderer = $4, default_layout = $5, show_legend = $6 WHERE id = $1 RETURNING *`,
    [id, i.name ?? b.name, i.description ?? b.description, i.renderer ?? b.renderer, i.defaultLayout ?? b.default_layout, i.showLegend ?? b.show_legend],
  );
  await setDiagramTypeMembers(tx, ctx, id, i.objectTypeIds ?? beforeMembers.objectTypeIds);
  const after = { ...rows[0], ...(await members()) };
  await recordChange(tx, ctx, { kind: 'diagram_type', id, action: 'updated', before: { ...b, ...beforeMembers }, after });
  return after;
}

export async function deleteDiagramType(tx: Tx, ctx: Ctx, id: string) {
  const b = await lockRow(tx, 'diagram_types', id, 'Diagram type');
  const { rows: [{ count }] } = await tx.query('SELECT count(*)::int AS count FROM app.diagrams WHERE diagram_type_id = $1', [id]);
  if (count > 0) throw conflict(`${b.name} is in use by ${count} diagram(s), so it cannot be deleted yet`);
  await tx.query('DELETE FROM app.diagram_types WHERE id = $1', [id]);
  await recordChange(tx, ctx, { kind: 'diagram_type', id, action: 'deleted', before: b });
}

// ---- Portable documents (1.15, 1.16)

/** `withRoot` includes the root even when nothing is on it, as merging needs to compare it. */
export function toDocument(m: Metamodel, options: { withRoot?: boolean } = {}): MetamodelDocument {
  const typeName = new Map([...m.objectTypes, m.root].map((t) => [t.id, t.name]));
  const rootAttributeName = new Map(m.root.attributes.map((a) => [a.id, a.name]));
  const relName = new Map(m.relationshipTypes.map((r) => [r.id, r.name]));
  const attribute = (a: AttributeDef) => ({
    name: a.name, key: a.key, type: a.type, required: a.required, unique: a.unique,
    ...(a.defaultValue === null ? {} : { defaultValue: a.defaultValue }),
    options: a.options,
    ...(a.targetObjectTypeId ? { targetType: typeName.get(a.targetObjectTypeId)! } : {}),
    ...(a.unit ? { unit: a.unit } : {}),
    ...(a.calculation ? { calculation: calculationToDocument(m, a.calculation) } : {}),
  });
  const root = m.root;
  const hasRoot = options.withRoot || root.attributes.length > 0 || root.statuses.length > 0 || root.name !== 'Object'
    || m.relationshipTypes.some((r) => r.sourceTypeId === root.id || r.targetTypeId === root.id);
  return {
    schemaVersion: 1,
    ...(hasRoot ? {
      root: {
        name: root.name, pluralName: root.pluralName, description: root.description,
        attributes: root.attributes.map(attribute), statuses: root.statuses.map((s) => ({ name: s.name, colour: s.colour })),
      },
    } : {}),
    objectTypes: m.objectTypes.map((t) => ({
      name: t.name, pluralName: t.pluralName, description: t.description, icon: t.icon, colour: t.colour, shape: t.shape,
      ...(t.parentTypeId ? { parent: typeName.get(t.parentTypeId)! } : {}),
      ...(t.hotkey ? { hotkey: t.hotkey } : {}),
      ...(t.connector ? { connector: { provider: relName.get(t.connector.providerRelationshipTypeId)!, consumer: relName.get(t.connector.consumerRelationshipTypeId)! } } : {}),
      ...(t.carriesChange ? { carriesChange: true } : {}),
      attributes: t.attributes.filter((a) => !a.inheritedFrom).map(attribute),
      statuses: t.statuses.filter((s) => !s.inheritedFrom).map((s) => ({ name: s.name, colour: s.colour })),
      ...(t.rootExcludes.length ? {
        excludes: {
          attributes: t.rootExcludes.flatMap((id) => rootAttributeName.get(id) ?? []),
          relationshipTypes: t.rootExcludes.flatMap((id) => m.relationshipTypes.find((r) => r.id === id)?.name ?? []),
        },
      } : {}),
    })),
    relationshipTypes: m.relationshipTypes.map((r) => ({
      name: r.name, inverseName: r.inverseName, description: r.description,
      source: typeName.get(r.sourceTypeId)!, target: typeName.get(r.targetTypeId)!,
      direction: r.direction, cardinality: r.cardinality, lineStyle: r.lineStyle, containment: r.containment,
      dataModel: r.dataModel, bundle: r.bundle, attributes: r.attributes.map(attribute),
    })),
    diagramTypes: m.diagramTypes.map((d) => ({
      name: d.name, description: d.description, renderer: d.renderer, defaultLayout: d.defaultLayout, showLegend: d.showLegend,
      objectTypes: d.objectTypeIds.map((id) => typeName.get(id)!),
    })),
  };
}


const currentDocument = (m: Metamodel) => toDocument(m, { withRoot: true }) as MetamodelDocument & { root: NonNullable<MetamodelDocument['root']> };

/** What merging a file into the metamodel would change (1.16). */
export const planDocument = (m: Metamodel, doc: MetamodelDocument) => planMerge(currentDocument(m), doc);

type DocAttribute = MetamodelDocument['objectTypes'][number]['attributes'][number];
type DocStatus = MetamodelDocument['objectTypes'][number]['statuses'][number];

/**
 * Applies a file in the caller's transaction, so a failure leaves nothing behind (1.15, 1.16). It matches
 * what the file names by name (planMerge in shared), gives it the file's settings, adds what it lacks to
 * its lists and adds what is new. Nothing is deleted.
 */
export async function applyDocument(tx: Tx, ctx: Ctx, doc: MetamodelDocument) {
  const m = await loadMetamodel(tx);
  const current = currentDocument(m);
  const plan = planMerge(current, doc);
  const root = m.root;
  const carrying = doc.objectTypes.filter((t) => t.carriesChange && !m.objectTypes.find((c) => sameName(c.name, t.name))?.carriesChange).map((t) => t.name);
  if (carrying.length) {
    const { rows: [org] } = await tx.query('SELECT live_workspace_id FROM app.organisations WHERE id = app.current_org()');
    if (!org.live_workspace_id) {
      throw invalid(`${carrying.join(', ')} carr${carrying.length === 1 ? 'ies' : 'y'} change, which needs a Live workspace. Mark one in Settings first, or turn Carries change off in the file. Nothing was imported`,
        carrying.map((n) => ({ field: 'carriesChange', message: `${n} carries change` })));
    }
  }

  // Ids by the name matched, with the root under both its own name and the file's.
  const typeIds = new Map<string, string>();
  const setId = (name: string, id: string) => typeIds.set(mergeKey(name), id);
  const idOf = (name: string) => typeIds.get(mergeKey(name))!;
  for (const t of m.objectTypes) setId(t.name, t.id);
  setId(root.name, root.id);
  if (doc.root) setId(doc.root.name, root.id);
  const typeName = (id: string | null) => (id ? objectTypeOf(m, id)?.name : undefined);

  const mergeStatuses = async (typeId: string, existing: Status[], incoming: DocStatus[]) => {
    for (const s of incoming) {
      const found = existing.find((x) => !x.inheritedFrom && sameName(x.name, s.name));
      if (!found) await createStatus(tx, ctx, typeId, s);
      else if (statusChanges(found, s).length) await updateStatus(tx, ctx, found.id, { colour: s.colour });
    }
  };

  if (doc.root) {
    const fields = rootChanges(current.root, doc.root);
    if (fields.length) {
      await updateObjectType(tx, ctx, root.id, {
        name: doc.root.name, pluralName: doc.root.pluralName ?? (fields.includes('name') ? doc.root.name : root.pluralName), description: doc.root.description,
      });
    }
    await mergeStatuses(root.id, root.statuses, doc.root.statuses);
  }
  // Parents first, so that each subtype can point at a type that already exists.
  const ordered: MetamodelDocument['objectTypes'] = [];
  const pending = [...doc.objectTypes];
  while (pending.length) {
    const next = pending.findIndex((t) => !t.parent || ordered.some((o) => o.name === t.parent));
    ordered.push(...pending.splice(next === -1 ? 0 : next, 1));
  }
  for (const t of ordered) {
    const found = m.objectTypes.find((c) => sameName(c.name, t.name));
    const parentTypeId = t.parent ? idOf(t.parent) : null;
    if (!found) {
      const { connector: _later, excludes: _later2, ...fields } = t;
      const created = await createObjectType(tx, ctx, { ...fields, parentTypeId, hotkey: t.hotkey ?? null });
      setId(t.name, created.id);
      for (const s of t.statuses) await createStatus(tx, ctx, created.id, s);
      continue;
    }
    const before = current.objectTypes.find((x) => sameName(x.name, found.name))!;
    // The connector and switches come once the relationship types they name exist.
    if (objectTypeChanges(before, t).some((f) => f !== 'connector' && f !== 'excludes')) {
      await updateObjectType(tx, ctx, found.id, {
        pluralName: t.pluralName, description: t.description, icon: t.icon, colour: t.colour, shape: t.shape,
        parentTypeId, hotkey: t.hotkey ?? null, carriesChange: t.carriesChange ?? false,
      });
    }
    await mergeStatuses(found.id, found.statuses, t.statuses);
  }

  const attributeInput = (a: DocAttribute) => ({ ...a, targetObjectTypeId: a.targetType ? idOf(a.targetType) : null, calculation: null });
  const mergeAttributes = async (owner: Owner, ownerName: string, incoming: DocAttribute[]) => {
    const { rows } = await tx.query(`SELECT * FROM app.attributes WHERE ${ownerColumn(owner)} = $1`, [owner.id]);
    // Calculated ones name relationship types and other types' attributes, so they come once those exist.
    for (const a of storedAttributes(incoming)) {
      // Creating a type with data model ends gave it these already.
      const row = rows.find((r) => sameName(r.name, a.name) || (owner.kind === 'relationship_type' && a.key && r.key === a.key && DATA_MODEL_ATTRIBUTE_KEYS.includes(a.key)));
      if (!row) { await createAttribute(tx, ctx, owner, attributeInput(a)); continue; }
      const before = toAttribute(row);
      const beforeDoc = { ...before, defaultValue: before.defaultValue ?? undefined, targetType: typeName(before.targetObjectTypeId), calculation: undefined };
      const fields = attributeChanges(beforeDoc, a);
      if (fields.length === 0) continue;
      if (fields.includes('targetType')) {
        throw conflict(`${ownerName}'s ${before.name} refers to ${beforeDoc.targetType ?? 'no type'}, and the file says ${a.targetType ?? 'no type'}. What a reference attribute refers to cannot change, so nothing was imported`);
      }
      await updateAttribute(tx, ctx, before.id, {
        type: a.type, required: a.required, unique: a.unique, defaultValue: a.defaultValue ?? null, options: mergedOptions(before.options, a.options), unit: a.unit ?? null,
      });
    }
  };
  // The root's first, so that a type's own attribute with the same name is refused as a clash.
  if (doc.root) await mergeAttributes({ kind: 'object_type', id: root.id }, root.name, doc.root.attributes);
  for (const t of ordered) await mergeAttributes({ kind: 'object_type', id: idOf(t.name) }, t.name, t.attributes);

  const relationshipIds = new Map<object, string>();
  for (const r of doc.relationshipTypes) {
    const sourceTypeId = idOf(r.source);
    const targetTypeId = idOf(r.target);
    const found = m.relationshipTypes.find((c) => c.sourceTypeId === sourceTypeId && c.targetTypeId === targetTypeId && sameName(c.name, r.name));
    let id: string;
    if (!found) {
      id = (await createRelationshipType(tx, ctx, { ...r, sourceTypeId, targetTypeId })).id;
    } else {
      id = found.id;
      if (relationshipTypeChanges(found, r).length) {
        await updateRelationshipType(tx, ctx, id, {
          inverseName: r.inverseName, description: r.description, direction: r.direction, cardinality: r.cardinality, lineStyle: r.lineStyle,
          dataModel: r.dataModel, bundle: r.bundle, ...(r.containment === undefined ? {} : { containment: r.containment }),
        });
      }
    }
    relationshipIds.set(r, id);
    await mergeAttributes({ kind: 'relationship_type', id }, `${r.source} ${r.name} ${r.target}`, r.attributes);
  }
  // Calculated attributes (1.28), once everything they name exists and before a type switches one of the root's off.
  const calculating = [...(doc.root ? [{ id: root.id, name: root.name, attributes: doc.root.attributes }] : []), ...ordered.map((t) => ({ id: idOf(t.name), name: t.name, attributes: t.attributes }))]
    .flatMap((t) => t.attributes.filter((a) => a.type === 'calculated').map((a) => ({ type: t, a })));
  if (calculating.length) {
    const fresh = await loadMetamodel(tx);
    // The root goes by the organisation's name for it, whatever the file calls it.
    const settled = (name: string) => objectTypeOf(fresh, idOf(name))!.name;
    for (const { type, a } of calculating) {
      const found = calculationFromDocument(fresh, { ...a.calculation!, path: a.calculation!.path.map((s) => ({ ...s, source: settled(s.source), target: settled(s.target) })) });
      if ('problem' in found) throw conflict(`${type.name}'s ${a.name} cannot be calculated, because ${found.problem}, so nothing was imported`);
      const existing = objectTypeOf(fresh, type.id)!.attributes.find((x) => !x.inheritedFrom && sameName(x.name, a.name));
      if (!existing) await createAttribute(tx, ctx, { kind: 'object_type', id: type.id }, { ...attributeInput(a), calculation: found.calculation });
      else if (existing.type !== 'calculated' || !sameCalculation(calculationToDocument(fresh, existing.calculation!), calculationToDocument(fresh, found.calculation))) {
        await updateAttribute(tx, ctx, existing.id, { type: 'calculated', calculation: found.calculation });
      }
    }
  }
  // Connector settings name relationship types, so they come once those exist (1.20). Parents first, as above.
  for (const t of ordered) {
    const id = idOf(t.name);
    const end = (name: string) => relationshipIds.get(connectorRelationshipsNamed(doc, t.name, name)[0]!)!;
    const want = t.connector ? { providerRelationshipTypeId: end(t.connector.provider), consumerRelationshipTypeId: end(t.connector.consumer) } : null;
    const existing = m.objectTypes.find((c) => c.id === id);
    if (!existing) { if (want) await setConnector(tx, ctx, id, want); continue; }
    const have = existing.connector;
    if ((have?.providerRelationshipTypeId ?? null) !== (want?.providerRelationshipTypeId ?? null) || (have?.consumerRelationshipTypeId ?? null) !== (want?.consumerRelationshipTypeId ?? null)) {
      await setConnector(tx, ctx, id, want);
    }
  }
  // What types switch off of the root's (1.24), once its relationship types exist. A switch already on stays.
  if (doc.root) {
    const fresh = await loadMetamodel(tx);
    for (const t of ordered) {
      const id = idOf(t.name);
      const own = fresh.objectTypes.find((x) => x.id === id)?.rootExcludes ?? [];
      for (const a of t.excludes?.attributes ?? []) {
        const attributeId = fresh.root.attributes.find((x) => sameName(x.name, a))!.id;
        if (!own.includes(attributeId)) await setRootItemInherited(tx, ctx, id, attributeId, false);
      }
      for (const r of t.excludes?.relationshipTypes ?? []) {
        const found = doc.relationshipTypes.find((x) => (sameName(x.source, doc.root!.name) || sameName(x.target, doc.root!.name)) && sameName(x.name, r))!;
        const relationshipId = relationshipIds.get(found)!;
        if (!own.includes(relationshipId)) await setRootItemInherited(tx, ctx, id, relationshipId, false);
      }
    }
  }
  for (const d of doc.diagramTypes) {
    const found = m.diagramTypes.find((c) => sameName(c.name, d.name));
    if (!found) {
      await createDiagramType(tx, ctx, { ...d, objectTypeIds: d.objectTypes.map(idOf) });
    } else if (diagramTypeChanges(current.diagramTypes.find((x) => sameName(x.name, found.name))!, d).length) {
      await updateDiagramType(tx, ctx, found.id, {
        description: d.description, renderer: d.renderer, defaultLayout: d.defaultLayout, showLegend: d.showLegend,
        objectTypeIds: [...new Set([...found.objectTypeIds, ...d.objectTypes.map(idOf)])],
      });
    }
  }
  const added = (kind: string) => plan.changes.filter((c) => c.kind === kind && c.action === 'add').length;
  return {
    created: { objectTypes: added('objectType'), relationshipTypes: added('relationshipType'), diagramTypes: added('diagramType') },
    plan,
  };
}
