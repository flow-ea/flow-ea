import type { AttributeType, CalculationFunction, Cardinality, FindingKind, FindingStatus, Role, RunStatus, SourceStatus, TaskScopeKind } from '@flow-ea/shared';
import { tr } from './i18n';

/*
 * The names of the fixed choices the product itself defines, in the interface's language (19.1). Their stored
 * values stay as they are. Each is a function, so that it is read in the language shown when it is called.
 */

export const roleLabel = (role: Role): string => ({
  admin: tr('Administrator'), architect: tr('Architect'), viewer: tr('Viewer'), billing: tr('Billing'), governance: tr('Governance'),
})[role];
export const rolesLabel = (roles: readonly Role[]): string => roles.map(roleLabel).join(', ');

export const attributeTypeLabel = (type: AttributeType): string => ({
  text: tr('Text'), long_text: tr('Long text'), number: tr('Number'), date: tr('Date'), boolean: tr('Yes or no'),
  single_select: tr('Single select'), multi_select: tr('Multi select'), url: tr('URL'), user: tr('User'),
  reference: tr('Reference to an object'), calculated: tr('Calculated'),
})[type];

export const calculationFunctionLabel = (fn: CalculationFunction): string => ({
  count: tr('Count'), sum: tr('Sum'), average: tr('Average'), lowest: tr('Lowest'), highest: tr('Highest'),
})[fn];

export const shapeLabel = (shape: string): string => ({
  rectangle: tr('Rectangle'), rounded: tr('Rounded'), circle: tr('Circle'), diamond: tr('Diamond'), hexagon: tr('Hexagon'), cylinder: tr('Cylinder'),
} as Record<string, string>)[shape] ?? shape;

export const lineShapeLabel = (shape: string): string => ({
  curved: tr('Curved'), straight: tr('Straight'), orthogonal: tr('Orthogonal'),
} as Record<string, string>)[shape] ?? shape;

export const directionLabel = (direction: string): string => ({
  directed: tr('Directed'), bidirectional: tr('Bidirectional'),
} as Record<string, string>)[direction] ?? direction;

export const lineStyleLabel = (style: string): string => ({
  solid: tr('Solid'), dashed: tr('Dashed'), dotted: tr('Dotted'),
} as Record<string, string>)[style] ?? style;

export const cardinalityLabel = (cardinality: Cardinality): string => ({
  one_to_one: tr('One to one'), one_to_many: tr('One to many'), many_to_one: tr('Many to one'), many_to_many: tr('Many to many'),
})[cardinality];

export const rendererLabel = (renderer: string): string => ({
  graph: tr('Graph'), matrix: tr('Matrix'), catalogue: tr('Catalogue'),
} as Record<string, string>)[renderer] ?? renderer;

export const layoutLabel = (layout: string): string => ({
  manual: tr('Manual'), layered: tr('Layered'), grid: tr('Grid'),
} as Record<string, string>)[layout] ?? layout;

/** Reviews against sources (14.16) and governance tasks (14.31). */
export const findingKindLabel = (kind: FindingKind): string => ({
  missing_object: tr('Missing object'), missing_relationship: tr('Missing relationship'), attribute_mismatch: tr('Attribute mismatch'),
  possibly_obsolete: tr('Possibly obsolete'), link_to_confirm: tr('Link to confirm'), conflict: tr('Conflict'),
  diagram_obsolete: tr('Obsolete diagram'), diagram_add_object: tr('Missing from a diagram'), diagram_remove_object: tr('Does not belong on a diagram'), observation: tr('Observation'),
})[kind];

export const findingStatusLabel = (status: FindingStatus): string => ({
  open: tr('Open'), accepted: tr('Accepted'), rejected: tr('Rejected'), outdated: tr('Outdated'), resolved: tr('Resolved'),
})[status];

export const runStatusLabel = (status: RunStatus): string => ({
  queued: tr('Queued'), running: tr('Running'), done: tr('Done'), failed: tr('Failed'), cancelled: tr('Cancelled'), stopped: tr('Stopped'),
})[status];

export const sourceStatusLabel = (status: SourceStatus): string => ({
  untested: tr('Not tested yet'), connected: tr('Connected'), failing: tr('Failing'), paused: tr('Paused'),
})[status];


/** What a governance task applies to (14.28). */
export const taskScopeLabel = (kind: TaskScopeKind): string => ({
  all_objects: tr('All objects'), object_types: tr('Objects of chosen types'), objects: tr('Chosen objects'),
  all_diagrams: tr('All diagrams'), diagram_types: tr('Diagrams of chosen types'), diagrams: tr('Chosen diagrams'),
})[kind];
