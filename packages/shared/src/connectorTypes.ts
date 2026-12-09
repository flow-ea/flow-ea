import { endFits, familyAtEnd, familyOf, lineageOf, type TypeNode } from './hierarchy.js';
import type { ConnectorSetting, DiagramType, RelationshipType } from './metamodel.js';

/**
 * Connector types (1.20). An object type such as Interface can be drawn as lines rather than cards: each
 * of its objects becomes a line from the object at its provider end to each object at its consumer end.
 * The objects, and the relationships to their ends, stay ordinary parts of the model.
 */

type Rel = Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId' | 'cardinality'>;
type Node = TypeNode & { name?: string; connector?: ConnectorSetting | null };
export interface ConnectorModel { objectTypes: readonly Node[]; relationshipTypes: readonly Rel[] }

/** One end: which relationship type joins it, whether the connector object is that relationship's source, and the type at the far end. */
export interface ConnectorEnd { relationshipTypeId: string; connectorIsSource: boolean; endTypeId: string }
export interface ResolvedConnector { ownerTypeId: string; provider: ConnectorEnd; consumer: ConnectorEnd }

function resolveEnd(m: ConnectorModel, ownerTypeId: string, relationshipTypeId: string): ConnectorEnd | null {
  const r = m.relationshipTypes.find((t) => t.id === relationshipTypeId);
  if (!r) return null;
  const atSource = endFits(m.objectTypes, ownerTypeId, r.sourceTypeId, r.id);
  const atTarget = endFits(m.objectTypes, ownerTypeId, r.targetTypeId, r.id);
  if (atSource === atTarget) return null;
  return { relationshipTypeId: r.id, connectorIsSource: atSource, endTypeId: atSource ? r.targetTypeId : r.sourceTypeId };
}

function resolve(m: ConnectorModel, ownerTypeId: string, s: ConnectorSetting): ResolvedConnector | null {
  const provider = resolveEnd(m, ownerTypeId, s.providerRelationshipTypeId);
  const consumer = resolveEnd(m, ownerTypeId, s.consumerRelationshipTypeId);
  return provider && consumer && provider.relationshipTypeId !== consumer.relationshipTypeId ? { ownerTypeId, provider, consumer } : null;
}

/** How objects of this type are drawn as connectors, inherited from the nearest type that sets it, or null if they are cards. */
export function connectorOf(m: ConnectorModel, typeId: string): ResolvedConnector | null {
  for (const id of lineageOf(m.objectTypes, typeId)) {
    const s = m.objectTypes.find((t) => t.id === id)?.connector;
    if (s) return resolve(m, id, s);
  }
  return null;
}

export const isConnectorType = (m: ConnectorModel, typeId: string): boolean => connectorOf(m, typeId) !== null;

/** Every type that sets a connector of its own, resolved. */
export function connectorTypes(m: ConnectorModel): ResolvedConnector[] {
  return m.objectTypes.flatMap((t) => (t.connector ? [resolve(m, t.id, t.connector)].filter((x): x is ResolvedConnector => !!x) : []));
}

/** Whether the provider end allows only one provider for each connector object, so that every line has a single start. */
function oneProvider(r: Rel, connectorIsSource: boolean): boolean {
  return r.cardinality === 'one_to_one' || r.cardinality === (connectorIsSource ? 'many_to_one' : 'one_to_many');
}

/** What stops this setting being saved on this type, if anything. */
export function connectorIssues(m: ConnectorModel, typeId: string, s: ConnectorSetting): string[] {
  const name = (id: string) => m.objectTypes.find((t) => t.id === id)?.name ?? 'this type';
  const self = name(typeId);
  const issues: string[] = [];
  if (s.providerRelationshipTypeId === s.consumerRelationshipTypeId) return ['Choose a different relationship type for each end'];
  for (const [label, id] of [['provider', s.providerRelationshipTypeId], ['consumer', s.consumerRelationshipTypeId]] as const) {
    const r = m.relationshipTypes.find((t) => t.id === id);
    if (!r) { issues.push(`The ${label} relationship type does not exist`); continue; }
    const end = resolveEnd(m, typeId, id);
    if (!end) { issues.push(`The ${label} relationship type must join ${self} to another type`); continue; }
    if (label === 'provider' && !oneProvider(r, end.connectorIsSource)) {
      issues.push(`The provider relationship type must allow only one provider for each ${self}. Set its cardinality to ${end.connectorIsSource ? 'many to one' : 'one to many'}`);
    }
  }
  const ancestor = lineageOf(m.objectTypes, typeId).slice(1).find((id) => m.objectTypes.find((t) => t.id === id)?.connector);
  if (ancestor) issues.push(`${self} already draws as a connector, inherited from ${name(ancestor)}`);
  const below = familyOf(m.objectTypes, typeId).slice(1).find((id) => m.objectTypes.find((t) => t.id === id)?.connector);
  if (below) issues.push(`${name(below)}, a subtype of ${self}, has a connector setting of its own. Turn that off first`);
  return issues;
}

/**
 * The relationship that a connector type stands for between its two ends (2.18). It is never stored:
 * its id is the connector type's own, and lists, analysis and matrices read through it as one hop.
 */
export interface DerivedRelationshipType extends Omit<RelationshipType, 'attributes'> {
  derived: true;
  attributes: RelationshipType['attributes'];
}

export function derivedRelationshipTypes(m: ConnectorModel): DerivedRelationshipType[] {
  return connectorTypes(m).map((c) => {
    const name = m.objectTypes.find((t) => t.id === c.ownerTypeId)?.name ?? 'connector';
    return {
      id: c.ownerTypeId, name: `connects via ${name} to`, inverseName: `is connected via ${name} from`,
      description: `Derived from each ${name} and the objects at its two ends.`,
      sourceTypeId: c.provider.endTypeId, targetTypeId: c.consumer.endTypeId,
      direction: 'directed', cardinality: 'many_to_many', lineStyle: 'solid', containment: false, dataModel: false, bundle: false, attributes: [], derived: true,
    };
  });
}

/** A relationship type by id, including the derived ones (2.18). */
export function relationshipTypeOf<R extends Rel>(m: { objectTypes: readonly Node[]; relationshipTypes: readonly R[] }, id: string): R | DerivedRelationshipType | undefined {
  const found: R | undefined = m.relationshipTypes.find((t) => t.id === id);
  return found ?? derivedRelationshipTypes(m).find((t) => t.id === id);
}

export interface ConnectorChoice {
  /** The type that sets the connector. */
  ownerTypeId: string;
  connector: ResolvedConnector;
  /** The types a new one can be created as here: the owner and its subtypes that the diagram type allows. */
  creatableTypeIds: string[];
}

/**
 * The connector types that can join a provider of one type to a consumer of another on this diagram (3.24).
 * The diagram type must allow the connector type, because that is what decides whether its lines show.
 */
export function connectorChoices(
  m: ConnectorModel, diagramType: Pick<DiagramType, 'objectTypeIds'>, providerTypeId: string, consumerTypeId: string,
): ConnectorChoice[] {
  const allowed = new Set(diagramType.objectTypeIds.flatMap((t) => familyOf(m.objectTypes, t)));
  return connectorTypes(m).flatMap((c) => {
    if (!endFits(m.objectTypes, providerTypeId, c.provider.endTypeId, c.provider.relationshipTypeId)
      || !endFits(m.objectTypes, consumerTypeId, c.consumer.endTypeId, c.consumer.relationshipTypeId)) return [];
    // A subtype with a setting of its own is a different connector.
    const creatable = familyOf(m.objectTypes, c.ownerTypeId).filter((t) => allowed.has(t) && connectorOf(m, t)?.ownerTypeId === c.ownerTypeId);
    return creatable.length ? [{ ownerTypeId: c.ownerTypeId, connector: c, creatableTypeIds: creatable }] : [];
  });
}

/** Whether a diagram of this type draws the lines of a connector object of this type. */
export function drawsConnector(m: ConnectorModel, diagramType: Pick<DiagramType, 'objectTypeIds'>, typeId: string): boolean {
  if (!isConnectorType(m, typeId)) return false;
  return diagramType.objectTypeIds.some((t) => lineageOf(m.objectTypes, typeId).includes(t));
}

/** One line on a diagram: a connector object drawn from its provider to one consumer. Its id is the consumer's relationship. */
export interface ConnectorLine { id: string; objectId: string; sourceId: string; targetId: string }

/**
 * The types a line from a card of this type could reach through a connector the diagram draws (3.22),
 * in either direction, limited to what the diagram type allows.
 */
export function connectorReachableTypeIds(m: ConnectorModel, diagramType: Pick<DiagramType, 'objectTypeIds'>, typeId: string): Set<string> {
  const allowed = new Set(diagramType.objectTypeIds.flatMap((t) => familyOf(m.objectTypes, t)));
  const out = new Set<string>();
  for (const c of connectorTypes(m)) {
    if (!drawsConnector(m, diagramType, c.ownerTypeId)) continue;
    const add = (end: ConnectorEnd) => { for (const t of familyAtEnd(m.objectTypes, end.endTypeId, end.relationshipTypeId)) if (allowed.has(t) && !isConnectorType(m, t)) out.add(t); };
    if (endFits(m.objectTypes, typeId, c.provider.endTypeId, c.provider.relationshipTypeId)) add(c.consumer);
    if (endFits(m.objectTypes, typeId, c.consumer.endTypeId, c.consumer.relationshipTypeId)) add(c.provider);
  }
  return out;
}
