import { z } from 'zod';
import { endFits, familyAtEnd, familyOf, type TypeNode } from './hierarchy.js';
import type { DiagramType, Metamodel, RelationshipType } from './metamodel.js';
import { RELATIONSHIP_LABEL_MAX } from './relationshipLabel.js';

export const LINE_SHAPES = ['curved', 'straight', 'orthogonal'] as const;
export type LineShape = (typeof LINE_SHAPES)[number];

const uuid = z.string().uuid();

/** What decides membership of a boundary or lane (3.13). It reads the model, so membership follows the model. */
export const boundaryRule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('attribute'), key: z.string().min(1).max(100), value: z.string().max(500) }).strict(),
  z.object({ kind: z.literal('status'), name: z.string().min(1).max(200) }).strict(),
  z.object({ kind: z.literal('relationship'), relationshipTypeId: uuid, objectId: uuid }).strict(),
]);
export type BoundaryRule = z.infer<typeof boundaryRule>;
/** Where a drawn boundary's label sits (3.39). */
export const BOUNDARY_LABEL_CORNERS = ['bottom-left', 'bottom-right', 'top-left', 'top-right'] as const;
export type BoundaryLabelCorner = (typeof BOUNDARY_LABEL_CORNERS)[number];
/** The most a drawn boundary's description may hold (3.39). */
export const BOUNDARY_DESCRIPTION_MAX = 255;
/**
 * A lane or boundary on one diagram, never in the model. A boundary with no rule is drawn by hand
 * (3.39): it has a colour, a label corner, a description, the cards placed in it and the drawn
 * boundary it is nested in, and moves with that one.
 */
export const boundary = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(['boundary', 'lane']),
  label: z.string().max(200),
  x: z.number().finite(), y: z.number().finite(),
  width: z.number().finite().min(80).max(40000), height: z.number().finite().min(60).max(40000),
  rule: boundaryRule.nullable().default(null),
  /** A drawn boundary's outline colour, as #rrggbb. Without one it takes the canvas's own. */
  colour: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  labelAt: z.enum(BOUNDARY_LABEL_CORNERS).optional(),
  /** The objects placed in a drawn boundary, which move with it on this diagram only (3.39). */
  members: z.array(uuid).max(5000).optional(),
  /** The drawn boundary this one is nested in, which it moves with (3.39). One no longer there means none. */
  parentId: z.string().min(1).max(64).nullable().optional(),
  description: z.string().max(BOUNDARY_DESCRIPTION_MAX).optional(),
}).strict();
export type Boundary = z.infer<typeof boundary>;

/** Whether a boundary is drawn by hand (3.39), rather than a lane or a boundary whose rule reads the model (3.13). */
export const isDrawnBoundary = (b: Pick<Boundary, 'kind' | 'rule'>): boolean => b.kind === 'boundary' && !b.rule;

/** The boundaries once an object leaves the diagram, holding it no more. The same array if none did. */
export function withoutMember(boundaries: Boundary[], objectId: string): Boundary[] {
  if (!boundaries.some((b) => b.members?.includes(objectId))) return boundaries;
  return boundaries.map((b) => (b.members?.includes(objectId) ? { ...b, members: b.members.filter((m) => m !== objectId) } : b));
}

/**
 * A line drawn by hand on one diagram (3.40), with a boundary at one end or both, so no relationship
 * can stand for it. Each end is a card's object id or a boundary's id. A line between two cards is a
 * relationship instead, and is never one of these.
 */
export const drawnLine = z.object({
  id: z.string().min(1).max(64),
  source: z.string().min(1).max(64),
  target: z.string().min(1).max(64),
  label: z.string().max(RELATIONSHIP_LABEL_MAX).optional(),
}).strict();
export type DrawnLine = z.infer<typeof drawnLine>;

/** The drawn lines once a card or boundary is gone, keeping none to it. The same array if none went. */
export function withoutLinesTo(lines: DrawnLine[], ends: ReadonlySet<string>): DrawnLine[] {
  return lines.some((l) => ends.has(l.source) || ends.has(l.target)) ? lines.filter((l) => !ends.has(l.source) && !ends.has(l.target)) : lines;
}

/** How far an axis's tree is open (3.42): every parent above `depth`, where 0 is the top level, except that those in `toggled` are the other way. */
export const matrixExpansion = z.object({
  depth: z.number().int().min(0).max(100).default(0),
  toggled: z.array(uuid).max(5000).default([]),
}).strict();
/** The relationship that makes an axis a tree, and which of its ends is the parent. */
export const matrixTree = matrixExpansion.extend({ relationshipTypeId: uuid, parentIsSource: z.boolean() }).strict();
export type MatrixTree = z.infer<typeof matrixTree>;

export const matrixView = z.object({
  rowTypeId: uuid,
  columnTypeId: uuid,
  /** The relationship types its cells show, derived ones (2.18) by their connector type's id. Empty shows every one that joins the axes. */
  relationshipTypeIds: z.array(uuid).max(1000).default([]),
  /** The name filters it opens with. */
  rowQ: z.string().max(200).default(''),
  columnQ: z.string().max(200).default(''),
  /** Null lists the axis flat. */
  rowTree: matrixTree.nullable().default(null),
  columnTree: matrixTree.nullable().default(null),
  /**
   * The relationship attribute whose value the cells show, coloured where it can be. Null shows a dot. Only
   * allowed while the matrix shows a single relationship type, which holds the attribute (3.44).
   */
  cellAttributeId: uuid.nullable().default(null),
}).strict();
export type MatrixSettings = z.infer<typeof matrixView>;

/** A part of a matrix to read. An expansion left out is the one saved with the matrix. */
export const matrixRead = z.object({
  rowOffset: z.number().int().min(0).default(0),
  columnOffset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(40),
  rowQ: z.string().max(200).optional(),
  columnQ: z.string().max(200).optional(),
  rowExpansion: matrixExpansion.optional(),
  columnExpansion: matrixExpansion.optional(),
}).strict();
export type MatrixRead = z.infer<typeof matrixRead>;

/** A cell whose gathered relationships are wanted one by one (3.42), and which of its ends are collapsed parents. */
export const matrixCellQuery = z.object({ rowId: uuid, columnId: uuid, rowCollapsed: z.boolean(), columnCollapsed: z.boolean() }).strict();
export type MatrixCellQuery = z.infer<typeof matrixCellQuery>;
export const catalogueView = z.object({
  objectTypeId: uuid,
  attributeKeys: z.array(z.string().min(1).max(100)).max(50).default([]),
  sort: z.string().max(110).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
}).strict();

const nestedCoordinate = z.number().finite().min(-1e7).max(1e7);
const nestedSize = z.number().finite().min(40).max(4000);
/** Where a card sits while containment is drawn. Kept apart from its saved layout, which comes back when the display is off. x and y are relative to its parent. */
export const nestedPlacement = z.object({
  x: nestedCoordinate.optional(), y: nestedCoordinate.optional(), width: nestedSize.optional(), height: nestedSize.optional(),
}).strict();
export type NestedPlacement = z.infer<typeof nestedPlacement>;

/**
 * Where a line meets a card, as a distance around the card's border: 0 to 1 along the top from
 * the left, 1 to 2 down the right, 2 to 3 along the bottom from the right, 3 to 4 up the left.
 * Relative to the card, so it stays put when the card moves or is resized (3.29).
 */
export const lineEndPosition = z.number().finite().min(0).lt(4);
export const LINE_ENDS = ['source', 'target'] as const;
export type LineEnd = (typeof LINE_ENDS)[number];
const lineEndPair = z.object({ source: lineEndPosition.optional(), target: lineEndPosition.optional() }).strict();
/**
 * Where a line's label sits, as a share of the way along the line from its source end, 0 to 1.
 * Relative to the line, so it stays at the same place along it when either card moves (3.36).
 */
export const lineLabelPosition = z.number().finite().min(0).max(1);
/** A line on the canvas, as the canvas names it: a relationship's id, or a bundle's or connector line's key. */
const lineKey = z.string().min(1).max(300);

export const HIERARCHY_MAX_DEPTH = 10;
export const HIERARCHY_MAX_ROOTS = 200;

/** Whether following parents from every card ends, so a card can never be drawn inside itself. */
function hasNoCycles(links: Readonly<Record<string, { parentId: string }>>): boolean {
  const ends = new Set<string>();
  for (const start of Object.keys(links)) {
    const path = new Set<string>();
    for (let at: string | undefined = start; at && !ends.has(at); at = links[at]?.parentId) {
      if (path.has(at)) return false;
      path.add(at);
    }
    for (const id of path) ends.add(id);
  }
  return true;
}

/**
 * Which card each card is drawn inside on a hierarchy diagram (3.30), by child, with the relationship
 * that puts it there. A relationship can give an object several parents and the diagram draws it
 * once, so this belongs to the diagram rather than to the object's own parent.
 */
export const hierarchyLinks = z.record(uuid, z.object({ parentId: uuid, relationshipId: uuid }).strict())
  .refine((r) => Object.keys(r).length <= 5000, 'Too many cards in the hierarchy')
  .refine(hasNoCycles, 'A card cannot be drawn inside itself');
export type HierarchyLinks = z.infer<typeof hierarchyLinks>;

/** The most attributes a card shows, chosen or not (3.41). */
export const CARD_ATTRIBUTES_MAX = 2;
const cardAttributeKeys = z.array(z.string().min(1).max(200)).max(CARD_ATTRIBUTES_MAX)
  .refine((keys) => new Set(keys).size === keys.length, 'An attribute can be chosen once');
/** Attributes chosen for cards on one diagram, by object, in the order they were picked (3.41). A card not listed shows its first two. */
export const cardAttributes = z.record(uuid, cardAttributeKeys)
  .refine((r) => Object.keys(r).length <= 5000, 'Too many cards with chosen attributes');

/** The most callouts one diagram holds, and the longest text one can be typed with (3.43). */
export const CALLOUTS_MAX = 2000;
export const CALLOUT_TEXT_MAX = 500;
const calloutOffset = z.number().finite().min(-1e6).max(1e6);
/**
 * A callout on one card on one diagram (3.43): one of the object's attributes, drawn with its current
 * value, or text typed in, which is kept with the diagram and is not part of the model. `dx` and `dy`
 * place it from the card's top left corner, so it moves with the card.
 */
export const callout = z.object({
  objectId: uuid,
  attribute: z.string().min(1).max(200).optional(),
  text: z.string().trim().min(1, 'Type the callout’s text').max(CALLOUT_TEXT_MAX).optional(),
  dx: calloutOffset,
  dy: calloutOffset,
}).strict().refine((c) => (c.attribute === undefined) !== (c.text === undefined), 'A callout shows either an attribute or text, not both');
export type Callout = z.infer<typeof callout>;
/** Callouts on a diagram's cards, by callout id (3.43). */
export const callouts = z.record(uuid, callout).refine((r) => Object.keys(r).length <= CALLOUTS_MAX, 'Too many callouts on this diagram');

export const diagramSettings = z.object({
  lineShape: z.enum(LINE_SHAPES).default('curved'),
  snapToGrid: z.boolean().default(true),
  gridSize: z.number().int().min(4).max(100).default(20),
  legend: z.boolean().default(false),
  showContainment: z.boolean().default(true),
  /** Lines of the same relationship type between the same two cards are drawn as one with a count, on this diagram only (3.28). */
  bundleLines: z.boolean().default(false),
  nested: z.record(z.string().uuid(), nestedPlacement).default({}),
  /** Objects whose children are hidden, with their relationships drawn to the object instead (3.20). */
  collapsed: z.array(z.string().uuid()).max(5000).default([]),
  /** Connector objects (1.20) drawn as cards on this diagram rather than as lines, on this diagram only (3.38). */
  cards: z.array(z.string().uuid()).max(5000).default([]),
  boundaries: z.array(boundary).max(100).default([]),
  /** Lines drawn by hand to or from a boundary, on this diagram only (3.40). */
  drawnLines: z.array(drawnLine).max(2000).default([]),
  /** Present on a hierarchy diagram (3.30), whose cards nest by this and not by their objects' parents. */
  hierarchy: hierarchyLinks.optional(),
  matrix: matrixView.optional(),
  catalogue: catalogueView.optional(),
  /** Ends of lines moved by hand, by line. An end not listed meets its card wherever is nearest the other end. */
  lineEnds: z.record(lineKey, lineEndPair).refine((r) => Object.keys(r).length <= 20000, 'Too many fixed line ends').default({}),
  /** Labels moved along their lines by hand, by line. A label not listed sits at its line's middle (3.36). */
  lineLabels: z.record(lineKey, lineLabelPosition).refine((r) => Object.keys(r).length <= 20000, 'Too many moved labels').default({}),
  cardAttributes: cardAttributes.default({}),
  callouts: callouts.default({}),
}).strict();
export type DiagramSettings = z.infer<typeof diagramSettings>;

/** The line ends after one end is fixed or freed. Used by both the canvas and the API. */
export function withLineEnd(ends: DiagramSettings['lineEnds'], line: string, end: LineEnd, position: number | null): DiagramSettings['lineEnds'] {
  const pair = { ...ends[line] };
  if (position === null) delete pair[end]; else pair[end] = position;
  const next = { ...ends };
  if (pair.source === undefined && pair.target === undefined) delete next[line]; else next[line] = pair;
  return next;
}
/** The line labels after one is moved, or with null put back at its line's middle. Used by both the canvas and the API. */
export function withLineLabel(labels: DiagramSettings['lineLabels'], line: string, position: number | null): DiagramSettings['lineLabels'] {
  const next = { ...labels };
  if (position === null) delete next[line]; else next[line] = position;
  return next;
}
/** The chosen attributes after one card's choice, or with null back to its first two. Used by both the canvas and the API (3.41). */
export function withCardAttributes(chosen: DiagramSettings['cardAttributes'], objectId: string, keys: readonly string[] | null): DiagramSettings['cardAttributes'] {
  const next = { ...chosen };
  if (keys === null) delete next[objectId]; else next[objectId] = [...keys];
  return next;
}

/** The callouts after one is added, changed, or with null deleted. Used by both the canvas and the API (3.43). */
export function withCallout(all: DiagramSettings['callouts'], id: string, c: Callout | null): DiagramSettings['callouts'] {
  const next = { ...all };
  if (c === null) delete next[id]; else next[id] = c;
  return next;
}

/**
 * Attributes a callout can show (3.43): any but people and references, which are ids rather than
 * text. Long text and web addresses can, since a callout wraps.
 */
export function calloutAttributeChoices<A extends { key: string; type: string }>(attributes: readonly A[]): A[] {
  return attributes.filter((a) => a.type !== 'user' && a.type !== 'reference' && a.type !== 'calculated');
}

/**
 * Attributes a card can show (3.41). Long text, web addresses, people and references are never
 * shown on a card: long text does not fit, a LeanIX fact sheet opens from the card's toolbar instead,
 * and people and references are ids rather than text.
 */
export function cardAttributeChoices<A extends { key: string; type: string }>(attributes: readonly A[]): A[] {
  return attributes.filter((a) => a.type !== 'long_text' && a.type !== 'url' && a.type !== 'user' && a.type !== 'reference' && a.type !== 'calculated');
}

/**
 * The attributes a card shows, in order (3.41): those chosen for it on this diagram, even where the
 * object has no value, or with none chosen, the first two in the type's order that the object has a value for.
 * A chosen attribute no longer in the type, or no longer one a card can show, is left out.
 */
export function cardAttributesShown<A extends { key: string; type: string }>(
  attributes: readonly A[], values: Readonly<Record<string, unknown>>, chosen: readonly string[] | undefined,
): A[] {
  const choices = cardAttributeChoices(attributes);
  if (chosen) return chosen.flatMap((key) => choices.filter((a) => a.key === key)).slice(0, CARD_ATTRIBUTES_MAX);
  return choices.filter((a) => values[a.key] !== undefined).slice(0, CARD_ATTRIBUTES_MAX);
}

export const DEFAULT_DIAGRAM_SETTINGS: DiagramSettings = diagramSettings.parse({});

/**
 * Whether a diagram draws this connector object as a card rather than as lines: it is the diagram's
 * subject (3.25), or someone switched it to a card on this diagram (3.38).
 */
export const drawnAsCard = (settings: Pick<DiagramSettings, 'cards'>, subjectId: string | null | undefined, objectId: string): boolean =>
  objectId === subjectId || (settings.cards ?? []).includes(objectId);

/**
 * The card an object is drawn inside on this diagram, if its parent is on the diagram too. On a
 * diagram with a subject (3.31), the subject's children are drawn inside it, the subject itself is
 * drawn at the top level, and an object whose parent field names the subject but which is not one of
 * its children stays outside.
 */
export function drawnParentId(
  settings: Pick<DiagramSettings, 'hierarchy'>, object: { id: string; parentId: string | null },
  subject?: { id: string; children: ReadonlySet<string> } | null,
): string | null {
  if (settings.hierarchy) return settings.hierarchy[object.id]?.parentId ?? null;
  if (subject) {
    if (object.id === subject.id) return null;
    if (subject.children.has(object.id)) return subject.id;
    if (object.parentId === subject.id) return null;
  }
  return object.parentId;
}

export const CARD_WIDTH = 220;
export const CARD_HEIGHT = 100;

const coordinate = z.number().finite().min(-1e7).max(1e7);
const size = z.number().finite().min(40).max(4000);
const id = z.string().uuid();

/** One small change to a diagram's layout. A batch of these is applied together and undone together. */
export const diagramOp = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('place_object'), objectId: id, x: coordinate, y: coordinate,
    width: size.default(CARD_WIDTH), height: size.default(CARD_HEIGHT),
    /** Also shows existing relationships, and connector lines (3.24), to objects already on the diagram. Undo turns this off. */
    autoEdges: z.boolean().default(true),
  }).strict(),
  z.object({
    op: z.literal('move_elements'),
    moves: z.array(z.object({ objectId: id, x: coordinate, y: coordinate, width: size.optional(), height: size.optional() }).strict()).min(1).max(5000),
  }).strict(),
  /**
   * `undo` is set only on the inverses the server returns, so undoing a placement can take off the
   * subject or one of its children, which a person cannot (3.32).
   */
  z.object({ op: z.literal('remove_object'), objectId: id, undo: z.boolean().optional() }).strict(),
  z.object({ op: z.literal('place_edge'), relationshipId: id }).strict(),
  z.object({ op: z.literal('remove_edge'), relationshipId: id }).strict(),
  /** A connector object's line to one consumer, named by that consumer's relationship (3.24). */
  z.object({ op: z.literal('place_connector'), relationshipId: id }).strict(),
  z.object({ op: z.literal('remove_connector'), relationshipId: id }).strict(),
  z.object({ op: z.literal('update_settings'), settings: diagramSettings.partial() }).strict(),
  /** Fixes where one end of a line meets its card, or with null lets it find its own place again (3.29). */
  z.object({ op: z.literal('set_line_end'), line: lineKey, end: z.enum(LINE_ENDS), position: lineEndPosition.nullable() }).strict(),
  /** Moves a line's label along it, or with null puts it back at the middle (3.36). */
  z.object({ op: z.literal('set_line_label'), line: lineKey, position: lineLabelPosition.nullable() }).strict(),
  /** Chooses the attributes one card shows on this diagram, or with null goes back to its first two (3.41). */
  z.object({ op: z.literal('set_card_attributes'), objectId: id, keys: cardAttributeKeys.nullable() }).strict(),
  /** Adds a callout to a card on this diagram, changes or moves it, or with null deletes it (3.43). */
  z.object({ op: z.literal('set_callout'), id, callout: callout.nullable() }).strict(),
]);
export type DiagramOp = z.output<typeof diagramOp>;
export type DiagramOpInput = z.input<typeof diagramOp>;
/** `batchId`, chosen by the client, comes back on the live socket so the sender knows its own batch (N4). */
export const diagramOpBatch = z.object({ ops: z.array(diagramOp).min(1).max(5000), batchId: z.string().uuid().optional() }).strict();

/** What a hierarchy diagram is drawn from (3.30). Depth 1 is the roots and their direct children. */
export const hierarchyRequest = z.object({
  rootObjectIds: z.array(id).min(1, 'Choose at least one root object').max(HIERARCHY_MAX_ROOTS),
  relationshipTypeId: id,
  /** Which end of the relationship is the outer card. A type joined to itself cannot say. */
  parentIsSource: z.boolean(),
  depth: z.number().int().min(1).max(HIERARCHY_MAX_DEPTH),
}).strict();
export type HierarchyRequest = z.infer<typeof hierarchyRequest>;

/**
 * Object types to leave out of the neighbours drawn round a new subject diagram's boundary (3.31).
 * Children are drawn whatever their type. The client names every subtype it means, since none are implied.
 */
export const excludedObjectTypes = z.array(id).max(1000);

export const diagramCreate = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(300),
  description: z.string().max(5000).default(''),
  diagramTypeId: id,
  subjectObjectId: id.nullish(),
  domainId: id.nullish(),
  matrix: matrixView.optional(),
  catalogue: catalogueView.optional(),
  hierarchy: hierarchyRequest.optional(),
  excludeObjectTypeIds: excludedObjectTypes.optional(),
}).strict();
export const diagramUpdate = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(300).optional(),
  description: z.string().max(5000).optional(),
  subjectObjectId: id.nullable().optional(),
  domainId: id.nullable().optional(),
  pinned: z.boolean().optional(),
}).strict();

export const DIAGRAM_SORTS = ['name', 'type', 'subject', 'contributors', 'lastEdit', 'views', 'edits'] as const;
export type DiagramSort = (typeof DIAGRAM_SORTS)[number];

/** When a diagram was last edited: within the last week, month or quarter, or not for six months (3.16). */
export const DIAGRAM_EDITED = ['week', 'month', 'quarter', 'stale'] as const;
export type DiagramEdited = (typeof DIAGRAM_EDITED)[number];

/**
 * Finding a diagram among many (3.16). The catalogue's tree (`objectTypeIds`, `typeRelationships`)
 * narrows by the subject's type, so a diagram with no subject shows only while every type is ticked.
 * Sent as a body, since the tree's choice is too long for an address.
 */
export const diagramQuery = z.object({
  q: z.string().max(200).optional(),
  diagramTypeId: id.optional(),
  domainId: z.union([id, z.literal('none')]).optional(),
  objectTypeIds: z.array(id).max(500).optional(),
  typeRelationships: z.array(z.object({ objectTypeId: id, relationshipTypeIds: z.array(id).min(1).max(200) }).strict()).max(200).optional(),
  /** Diagrams on which this object is drawn, or whose subject it is. */
  showsObjectId: id.optional(),
  /** Only diagrams I have edited. */
  mine: z.boolean().optional(),
  edited: z.enum(DIAGRAM_EDITED).optional(),
  sort: z.enum(DIAGRAM_SORTS).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  limit: z.number().int().min(1).max(500).default(50),
  offset: z.number().int().min(0).default(0),
}).strict();
export type DiagramQuery = z.infer<typeof diagramQuery>;

/**
 * Which object types may be placed on a diagram right now. The diagram type always limits the
 * choice, and subtypes are allowed wherever their parent is (1.6). A diagram with a subject also
 * needs a route through the metamodel: a type may be placed if a relationship type connects it
 * to the subject's type, or to the type of something already on the canvas.
 * So a technology cannot go on an organisation's diagram until an application it runs on is
 * there. Used by the palette and enforced by the API.
 *
 * An initiative's diagram is no exception: the metamodel must join Initiative to the types a target
 * state shows (3.19, 9.2).
 */
export function placeableTypeIds(
  m: Pick<Metamodel, 'relationshipTypes'> & { objectTypes: readonly TypeNode[] },
  diagramType: Pick<DiagramType, 'objectTypeIds'>,
  subjectTypeId: string | null,
  placedTypeIds: Iterable<string>,
): Set<string> {
  const allowed = new Set(diagramType.objectTypeIds.flatMap((t) => familyOf(m.objectTypes, t)));
  if (!subjectTypeId) return allowed;
  const anchors = [...new Set([subjectTypeId, ...placedTypeIds])];
  const reachable = new Set<string>();
  const consider = (r: RelationshipType, from: string, to: string) => {
    if (!anchors.some((a) => endFits(m.objectTypes, a, from, r.id))) return;
    for (const t of familyAtEnd(m.objectTypes, to, r.id)) if (allowed.has(t)) reachable.add(t);
  };
  for (const r of m.relationshipTypes as RelationshipType[]) {
    consider(r, r.sourceTypeId, r.targetTypeId);
    consider(r, r.targetTypeId, r.sourceTypeId);
  }
  return reachable;
}

/**
 * The relationship types that can join two object types this diagram type allows (1.9). Nobody
 * configures this: it follows the metamodel, so a new relationship type counts at once. Subtypes
 * count at either end, because they appear wherever their parent is allowed (1.6).
 */
export function relationshipTypesBetweenAllowed<R extends Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId'>>(
  m: { objectTypes: readonly TypeNode[]; relationshipTypes: readonly R[] },
  diagramType: Pick<DiagramType, 'objectTypeIds'>,
): R[] {
  const allowed = new Set(diagramType.objectTypeIds.flatMap((t) => familyOf(m.objectTypes, t)));
  const reaches = (end: string, r: R) => familyAtEnd(m.objectTypes, end, r.id).some((t) => allowed.has(t));
  return m.relationshipTypes.filter((r) => reaches(r.sourceTypeId, r) && reaches(r.targetTypeId, r));
}

export interface SubjectChoice { relationshipTypeId: string; subjectIsSource: boolean }

/**
 * What a relationship drawn from an object of this type could reach on this diagram (3.22).
 */
export function connectableTypeIds(
  m: { objectTypes: readonly TypeNode[]; relationshipTypes: readonly Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId'>[] },
  diagramType: Pick<DiagramType, 'objectTypeIds'>,
  sourceTypeId: string,
): Set<string> {
  const allowed = new Set(diagramType.objectTypeIds.flatMap((t) => familyOf(m.objectTypes, t)));
  const reachable = new Set<string>();
  const consider = (id: string, from: string, to: string) => {
    if (!endFits(m.objectTypes, sourceTypeId, from, id)) return;
    for (const t of familyAtEnd(m.objectTypes, to, id)) if (allowed.has(t)) reachable.add(t);
  };
  for (const r of m.relationshipTypes) {
    consider(r.id, r.sourceTypeId, r.targetTypeId);
    consider(r.id, r.targetTypeId, r.sourceTypeId);
  }
  return reachable;
}

/**
 * How an object made on a diagram can relate to the diagram's subject (3.21). As with nesting (2.5),
 * every relationship type in the metamodel counts. One choice is simply used, and with several the
 * person creating the object says which they mean.
 */
export function subjectRelationshipChoices(
  m: { objectTypes: readonly TypeNode[]; relationshipTypes: readonly Pick<RelationshipType, 'id' | 'sourceTypeId' | 'targetTypeId'>[] },
  subjectTypeId: string,
  objectTypeId: string,
): SubjectChoice[] {
  const fits = (typeId: string, end: string, id: string) => endFits(m.objectTypes, typeId, end, id);
  return m.relationshipTypes.flatMap((t): SubjectChoice[] => {
    if (fits(subjectTypeId, t.sourceTypeId, t.id) && fits(objectTypeId, t.targetTypeId, t.id)) return [{ relationshipTypeId: t.id, subjectIsSource: true }];
    if (fits(objectTypeId, t.sourceTypeId, t.id) && fits(subjectTypeId, t.targetTypeId, t.id)) return [{ relationshipTypeId: t.id, subjectIsSource: false }];
    return [];
  });
}
