import { connectorOf, connectorTypes, familyOf, type ConnectorLine, type ConnectorModel, type ResolvedConnector, type TypeNode } from '@flow-ea/shared';
import { loadTypeNodes } from './typeNodes.js';
import type { Tx } from '../db.js';

/**
 * Connector lines (1.20, 3.24) are worked out from the model, never stored as such: a connector object
 * and its consumer relationship make a line from the object at its provider end to that consumer. Every
 * read goes through the relationships, so row-level security drops lines whose parts are archived.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function connectorModel(tx: Tx): Promise<ConnectorModel & { objectTypes: (TypeNode & { name: string; connector: any })[] }> {
  const { nodes } = await loadTypeNodes(tx, 'id, name, connector_provider_type_id, connector_consumer_type_id');
  const { rows: rels } = await tx.query('SELECT id, source_type_id, target_type_id, cardinality FROM app.relationship_types');
  return {
    objectTypes: nodes.map(({ row: t, ...n }) => ({
      ...n, name: t.name,
      connector: t.connector_provider_type_id ? { providerRelationshipTypeId: t.connector_provider_type_id, consumerRelationshipTypeId: t.connector_consumer_type_id } : null,
    })),
    relationshipTypes: rels.map((r) => ({ id: r.id, sourceTypeId: r.source_type_id, targetTypeId: r.target_type_id, cardinality: r.cardinality })),
  };
}

/** The object types whose objects a connector setting draws: the owner and its subtypes that do not set their own. */
export const connectorObjectTypes = (m: ConnectorModel, c: ResolvedConnector) =>
  familyOf(m.objectTypes, c.ownerTypeId).filter((t) => connectorOf(m, t)?.ownerTypeId === c.ownerTypeId);

export type LineFilter =
  | { consumerRelationshipIds: string[] }
  | { objectIds: string[] }
  | { endIds: string[] };

/** The lines matching a filter, each with the connector type that draws it. */
export async function findLines(tx: Tx, m: ConnectorModel, workspaceId: string, filter: LineFilter): Promise<(ConnectorLine & { ownerTypeId: string; objectTypeId: string })[]> {
  const ids = 'consumerRelationshipIds' in filter ? filter.consumerRelationshipIds : 'objectIds' in filter ? filter.objectIds : filter.endIds;
  if (ids.length === 0) return [];
  const out = new Map<string, ConnectorLine & { ownerTypeId: string; objectTypeId: string }>();
  for (const c of connectorTypes(m)) {
    // Which column of each relationship holds the connector object, and which the object at the far end.
    const kc = c.consumer.connectorIsSource ? 'source_id' : 'target_id';
    const kf = c.consumer.connectorIsSource ? 'target_id' : 'source_id';
    const pc = c.provider.connectorIsSource ? 'source_id' : 'target_id';
    const pf = c.provider.connectorIsSource ? 'target_id' : 'source_id';
    const where = 'consumerRelationshipIds' in filter ? 'k.id = ANY($5::uuid[])'
      : 'objectIds' in filter ? `k.${kc} = ANY($5::uuid[])`
        : `(k.${kf} = ANY($5::uuid[]) OR p.${pf} = ANY($5::uuid[]))`;
    const { rows } = await tx.query(
      `SELECT k.id, k.${kc} AS object_id, p.${pf} AS source_id, k.${kf} AS target_id, o.object_type_id
       FROM app.relationships k
       JOIN app.objects o ON o.id = k.${kc}
       JOIN app.relationships p ON p.relationship_type_id = $2 AND p.${pc} = k.${kc}
       WHERE k.relationship_type_id = $1 AND k.workspace_id = $3 AND o.object_type_id = ANY($4::uuid[]) AND ${where}
       ORDER BY p.created_at`,
      [c.consumer.relationshipTypeId, c.provider.relationshipTypeId, workspaceId, connectorObjectTypes(m, c), ids],
    );
    for (const r of rows) {
      // A line from a card to itself is not drawn.
      if (r.source_id === r.target_id || out.has(r.id)) continue;
      out.set(r.id, { id: r.id, objectId: r.object_id, sourceId: r.source_id, targetId: r.target_id, ownerTypeId: c.ownerTypeId, objectTypeId: r.object_type_id });
    }
  }
  return [...out.values()];
}
