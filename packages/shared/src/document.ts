import { z } from 'zod';
import { calculationDocument, calculationFromDocument, calculationIssues, type CalculationModel } from './calculations.js';
import { lineageOf, type TypeNode } from './hierarchy.js';
import {
  attributeDefinitionIssues, attributeDocumentFields,
  CARDINALITIES, DIRECTIONS, LAYOUTS, LINE_STYLES, RENDERERS, SHAPES,
} from './metamodel.js';

/** A name. Names are compared ignoring case and surrounding spaces. Exported for the JSON Schema in docs. */
export const metamodelDocumentName = z.string().trim().min(1).max(200);
const name = metamodelDocumentName;

/** An attribute of a type or relationship type. Exported for the JSON Schema in docs. */
export const metamodelDocumentAttribute = z.object({
  ...attributeDocumentFields,
  key: z.string().regex(/^[a-z0-9_]+$/).optional().describe('The key its values are stored under. Made from the name when left out'),
  targetType: name.optional().describe('For a reference attribute, the object type it refers to'),
  calculation: calculationDocument.optional().describe('For a calculated attribute, what it works out (1.28)'),
}).strict().describe('An attribute. Select attributes need options; unique ones cannot have a default');

/** A status a type's objects can have. Exported for the JSON Schema in docs. */
export const metamodelDocumentStatus = z.object({
  name,
  colour: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#808080'),
}).strict().describe('A status, in the order the file lists them');

const attribute = metamodelDocumentAttribute;
const status = metamodelDocumentStatus;

/** Relationship type names repeat across type pairs, so a reference names both ends too. */
export const relationshipRefKey = (r: { name: string; source: string; target: string }) =>
  JSON.stringify([r.source.toLowerCase(), r.name.toLowerCase(), r.target.toLowerCase()]);

/**
 * The portable metamodel format. Items refer to each other by name, so a document can move
 * between organisations. Export produces it and import validates against this same schema.
 */
export const metamodelDocument = z.object({
  schemaVersion: z.literal(1).describe('The version of this format'),
  /**
   * The root type (1.23): what every type has. Relationship types may name it at either end. Applying
   * a file adds these to the organisation's root, and renames the root only if nothing is on it yet.
   */
  root: z.object({
    name,
    pluralName: name.optional(),
    description: z.string().max(5000).default(''),
    attributes: z.array(attribute).default([]),
    statuses: z.array(status).default([]),
  }).strict().optional().describe('The root type, which every type inherits from (1.23). Relationship types may name it at either end'),
  objectTypes: z.array(z.object({
    name,
    pluralName: name,
    description: z.string().max(5000).default(''),
    icon: z.string().trim().min(1).max(64).default('box'),
    colour: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3366cc'),
    shape: z.enum(SHAPES).default('rounded'),
    parent: name.optional().describe('The type it is a subtype of. Left out, it inherits only from the root'),
    hotkey: z.string().regex(/^[a-z0-9]$/).optional().describe('The key that creates one of its objects on the canvas'),
    /** Drawn as a connector (1.20). Each names a relationship type with this type, or one it inherits from, at one end. */
    connector: z.object({ provider: name, consumer: name }).strict().optional().describe('Draws its objects as lines (1.20). Each end names a relationship type in the file with this type, or a parent, at one end'),
    /** Its objects are initiatives (1.22). Only the type's own setting is written; subtypes inherit it. */
    carriesChange: z.boolean().optional().describe('Its objects are initiatives (1.22). Needs a Live workspace'),
    attributes: z.array(attribute).default([]),
    statuses: z.array(status).default([]),
    /** The root's attributes and relationship types this type has switched off (1.24), by name. Its subtypes lose them too. */
    excludes: z.object({ attributes: z.array(name).default([]), relationshipTypes: z.array(name).default([]) }).strict().optional()
      .describe("The root's attributes and relationship types it switches off, by name (1.24)"),
  }).strict()).default([]).describe('Object types, each with a name no other type in the file shares'),
  relationshipTypes: z.array(z.object({
    name,
    inverseName: name,
    description: z.string().max(5000).default(''),
    source: name.describe('The object type, or the root, at the source end'),
    target: name.describe('The object type, or the root, at the target end'),
    direction: z.enum(DIRECTIONS).default('directed'),
    cardinality: z.enum(CARDINALITIES).default('many_to_many'),
    lineStyle: z.enum(LINE_STYLES).default('solid'),
    /** Left out, it is on, unless the root is at either end (1.7, 1.23). */
    containment: z.boolean().optional().describe('Whether one object can sit inside another through it (1.7). Left out, it is on unless the root is at an end'),
    dataModel: z.boolean().default(false).describe('Its relationships carry a cardinality at each end (1.19)'),
    bundle: z.boolean().default(false).describe('Draws several of its lines between the same two cards as one'),
    attributes: z.array(attribute).default([]),
  }).strict()).default([]).describe('Relationship types, each named uniquely for its pair of types'),
  diagramTypes: z.array(z.object({
    name,
    description: z.string().max(5000).default(''),
    renderer: z.enum(RENDERERS).default('graph'),
    defaultLayout: z.enum(LAYOUTS).default('manual'),
    showLegend: z.boolean().default(true),
    objectTypes: z.array(name).default([]).describe('The object types its diagrams may show'),
    /** Files exported before diagram types stopped listing relationship types still name them. They are ignored. */
    relationshipTypes: z.unknown().optional().transform(() => undefined).describe('No longer used, and ignored'),
  }).strict()).default([]).describe('Diagram types (viewpoints)'),
}).strict().superRefine((doc, ctx) => {
  const types = new Set(doc.objectTypes.map((t) => t.name));
  // The root can be at either end of a relationship type, but cannot be a parent, a reference's target or on a diagram type.
  const ends = new Set([...types, ...(doc.root ? [doc.root.name] : [])]);
  const dupes = (names: string[]) => names.filter((n, i) => names.indexOf(n) !== i);
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });

  for (const d of dupes(doc.objectTypes.map((t) => t.name))) issue(['objectTypes'], `Object type "${d}" appears more than once`);
  for (const d of dupes(doc.relationshipTypes.map(relationshipRefKey))) issue(['relationshipTypes'], `Relationship type ${d} appears more than once`);
  for (const d of dupes(doc.diagramTypes.map((t) => t.name))) issue(['diagramTypes'], `Diagram type "${d}" appears more than once`);

  const checkAttributes = (attrs: z.infer<typeof attribute>[], path: (string | number)[], owner?: string) => {
    attrs.forEach((a, i) => {
      if (a.type === 'calculated') {
        if (owner === undefined) issue([...path, 'attributes', i, 'type'], `${a.name}: only object types have calculated attributes`);
        else if (a.calculation) {
          const model = calculationModel(doc);
          const found = calculationFromDocument(model, a.calculation);
          const problem = 'problem' in found ? found.problem : calculationIssues(model, owner, found.calculation)[0]?.message;
          if (problem) issue([...path, 'attributes', i, 'calculation'], `${a.name}: ${problem}`);
        }
      }
      for (const p of attributeDefinitionIssues(a)) issue([...path, 'attributes', i, p.field], `${a.name}: ${p.message}`);
      if (a.type === 'reference') {
        if (!a.targetType) issue([...path, 'attributes', i, 'targetType'], `${a.name}: choose the object type this attribute refers to`);
        else if (!types.has(a.targetType)) issue([...path, 'attributes', i, 'targetType'], `${a.name}: unknown object type "${a.targetType}"`);
      }
    });
  };
  doc.objectTypes.forEach((t, i) => {
    checkAttributes(t.attributes, ['objectTypes', i], t.name);
    if (t.parent && !types.has(t.parent)) issue(['objectTypes', i, 'parent'], `${t.name}: unknown parent type "${t.parent}"`);
    const parents = new Map(doc.objectTypes.map((x) => [x.name, x.parent]));
    const seen = new Set([t.name]);
    for (let at = t.parent; at; at = parents.get(at)) {
      if (seen.has(at)) { issue(['objectTypes', i, 'parent'], `${t.name}: its parent types form a loop`); break; }
      seen.add(at);
    }
  });
  doc.objectTypes.forEach((t, i) => {
    if (!t.connector) return;
    for (const end of ['provider', 'consumer'] as const) {
      const found = connectorRelationshipsNamed(doc, t.name, t.connector[end]);
      if (found.length !== 1) {
        issue(['objectTypes', i, 'connector', end], found.length === 0
          ? `${t.name}: no relationship type "${t.connector[end]}" joins it to another type`
          : `${t.name}: several relationship types are called "${t.connector[end]}", so the connector's ${end} end is unclear`);
      }
    }
  });
  doc.relationshipTypes.forEach((r, i) => {
    checkAttributes(r.attributes, ['relationshipTypes', i]);
    if (!ends.has(r.source)) issue(['relationshipTypes', i, 'source'], `${r.name}: unknown object type "${r.source}"`);
    if (!ends.has(r.target)) issue(['relationshipTypes', i, 'target'], `${r.name}: unknown object type "${r.target}"`);
  });
  if (doc.root) {
    const root = doc.root;
    if (types.has(root.name)) issue(['root', 'name'], `The root type and an object type are both called "${root.name}"`);
    checkAttributes(root.attributes, ['root'], root.name);
    for (const d of dupes(root.attributes.map((a) => a.name.toLowerCase()))) issue(['root', 'attributes'], `Root attribute "${d}" appears more than once`);
    const rootRelationships = doc.relationshipTypes.filter((r) => r.source === root.name || r.target === root.name);
    doc.objectTypes.forEach((t, i) => {
      for (const a of t.excludes?.attributes ?? []) {
        if (!root.attributes.some((x) => x.name.toLowerCase() === a.toLowerCase())) issue(['objectTypes', i, 'excludes', 'attributes'], `${t.name}: the root has no attribute "${a}"`);
      }
      for (const r of t.excludes?.relationshipTypes ?? []) {
        const found = rootRelationships.filter((x) => x.name.toLowerCase() === r.toLowerCase()).length;
        if (found !== 1) issue(['objectTypes', i, 'excludes', 'relationshipTypes'], found ? `${t.name}: several relationship types with the root at an end are called "${r}"` : `${t.name}: no relationship type with the root at an end is called "${r}"`);
      }
    });
  } else {
    doc.objectTypes.forEach((t, i) => {
      if (t.excludes?.attributes.length || t.excludes?.relationshipTypes.length) issue(['objectTypes', i, 'excludes'], `${t.name}: switches off root items, but the file has no root`);
    });
  }
  doc.diagramTypes.forEach((d, i) => {
    d.objectTypes.forEach((n) => { if (!types.has(n)) issue(['diagramTypes', i, 'objectTypes'], `${d.name}: unknown object type "${n}"`); });
  });
});
export type MetamodelDocument = z.infer<typeof metamodelDocument>;

type DocumentAttribute = z.infer<typeof metamodelDocumentAttribute>;
interface CalculationSource {
  root?: { name: string; attributes: DocumentAttribute[]; statuses: { name: string }[] } | undefined;
  objectTypes: { name: string; parent?: string | undefined; attributes: DocumentAttribute[]; statuses: { name: string }[]; excludes?: { attributes: string[]; relationshipTypes: string[] } | undefined }[];
  relationshipTypes: { name: string; source: string; target: string }[];
}

/** A file as a metamodel whose ids are its names, so that calculations in it meet the same rules as in the app (1.28). */
function calculationModel(doc: CalculationSource): CalculationModel {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const attributeId = (owner: string, name: string) => JSON.stringify([owner, name.toLowerCase()]);
  const root = doc.root;
  const nodes: TypeNode[] = doc.objectTypes.map((t) => ({
    id: t.name, parentTypeId: t.parent ?? null, rootTypeId: root?.name ?? null,
    rootExcludes: root ? [
      ...(t.excludes?.attributes ?? []).map((a) => attributeId(root.name, a)),
      ...doc.relationshipTypes.filter((r) => (r.source === root.name || r.target === root.name) && t.excludes?.relationshipTypes.some((x) => same(x, r.name))).map(relationshipRefKey),
    ] : [],
  }));
  const ownAttributes = (id: string) => (id === root?.name ? root.attributes : doc.objectTypes.find((t) => t.name === id)?.attributes ?? [])
    .map((a) => ({ id: attributeId(id, a.name), name: a.name, type: a.type, options: a.options }));
  const ownStatuses = (id: string) => (id === root?.name ? root.statuses : doc.objectTypes.find((t) => t.name === id)?.statuses ?? [])
    .map((s) => ({ id: JSON.stringify([id, s.name.toLowerCase()]), name: s.name }));
  return {
    ...(root ? { root: { id: root.name, name: root.name, parentTypeId: null, attributes: ownAttributes(root.name), statuses: ownStatuses(root.name) } } : {}),
    objectTypes: nodes.map((n) => {
      const lineage = lineageOf(nodes, n.id);
      const off = new Set(lineage.flatMap((id) => nodes.find((x) => x.id === id)?.rootExcludes ?? []));
      return {
        ...n, name: n.id,
        attributes: lineage.flatMap(ownAttributes).filter((a) => !off.has(a.id)),
        statuses: ownStatuses(lineage.find((id) => ownStatuses(id).length > 0) ?? n.id),
      };
    }),
    relationshipTypes: doc.relationshipTypes.map((r) => ({ id: relationshipRefKey(r), name: r.name, sourceTypeId: r.source, targetTypeId: r.target })),
  };
}

type DocumentShape = { objectTypes: { name: string; parent?: string | undefined }[]; relationshipTypes: { name: string; source: string; target: string }[] };

/** The relationship types a connector end can mean: named so, with the type or one of its ancestors at exactly one end. */
export function connectorRelationshipsNamed<D extends DocumentShape>(doc: D, typeName: string, relationshipName: string): D['relationshipTypes'] {
  const parents = new Map(doc.objectTypes.map((t) => [t.name, t.parent]));
  const lineage: string[] = [];
  for (let at: string | undefined = typeName; at && !lineage.includes(at); at = parents.get(at)) lineage.push(at);
  return doc.relationshipTypes.filter((r) => r.name.toLowerCase() === relationshipName.toLowerCase()
    && lineage.includes(r.source) !== lineage.includes(r.target)) as D['relationshipTypes'];
}
