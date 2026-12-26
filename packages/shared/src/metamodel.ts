import { z } from 'zod';
import { attributeValueError, isUnset } from './attributes.js';
import { calculationInput, type Calculation } from './calculations.js';

export const ATTRIBUTE_TYPES = [
  'text', 'long_text', 'number', 'date', 'boolean',
  'single_select', 'multi_select', 'url', 'user', 'reference', 'calculated',
] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

export const SHAPES = ['rectangle', 'rounded', 'circle', 'diamond', 'hexagon', 'cylinder'] as const;
export const DIRECTIONS = ['directed', 'bidirectional'] as const;
export const LINE_STYLES = ['solid', 'dashed', 'dotted'] as const;
export const CARDINALITIES = ['one_to_one', 'one_to_many', 'many_to_one', 'many_to_many'] as const;
export type Cardinality = (typeof CARDINALITIES)[number];
export const RENDERERS = ['graph', 'matrix', 'catalogue'] as const;
export const LAYOUTS = ['manual', 'layered', 'grid'] as const;

const name = z.string().trim().min(1, 'Enter a name').max(200);
const description = z.string().max(5000).default('');
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour such as #3366cc');

export const objectTypeInput = z.object({
  name,
  pluralName: name,
  description,
  icon: z.string().trim().min(1).max(64).default('box'),
  colour: colour.default('#3366cc'),
  shape: z.enum(SHAPES).default('rounded'),
  /** Single inheritance: a subtype has one parent type (1.6). */
  parentTypeId: z.string().uuid().nullish(),
  /** Creates an object of this type on the canvas (16.1). */
  hotkey: z.string().regex(/^[a-z0-9]$/, 'Use one lower case letter or digit').nullish(),
  /** Draws its objects as lines between the objects at the two ends named here (1.20). Null turns it off. */
  connector: z.object({ providerRelationshipTypeId: z.string().uuid(), consumerRelationshipTypeId: z.string().uuid() }).strict().nullish(),
  /** Its objects are initiatives, which carry change from the editing workspace to Live (1.22). Subtypes inherit it. */
  carriesChange: z.boolean().optional(),
}).strict();
export type ObjectTypeInput = z.input<typeof objectTypeInput>;

export const relationshipTypeInput = z.object({
  name,
  inverseName: name,
  description,
  sourceTypeId: z.string().uuid(),
  targetTypeId: z.string().uuid(),
  direction: z.enum(DIRECTIONS).default('directed'),
  cardinality: z.enum(CARDINALITIES).default('many_to_many'),
  lineStyle: z.enum(LINE_STYLES).default('solid'),
  /** Whether one object can sit inside another through this relationship (1.7). */
  containment: z.boolean().default(true),
  /** Whether its relationships carry a cardinality at each end, drawn as crow's foot ends (1.19). */
  dataModel: z.boolean().default(false),
  /** Draws several of its lines between the same two cards, the same way round, as one line with a count. */
  bundle: z.boolean().default(false),
}).strict();

/** Containment is off by default on a relationship type with the root at either end (1.23), and on otherwise (1.7). */
export const relationshipTypeCreate = relationshipTypeInput.extend({ containment: z.boolean().optional() });

export const diagramTypeInput = z.object({
  name,
  description,
  renderer: z.enum(RENDERERS).default('graph'),
  defaultLayout: z.enum(LAYOUTS).default('manual'),
  showLegend: z.boolean().default(true),
  objectTypeIds: z.array(z.string().uuid()).default([]),
}).strict();

export const statusInput = z.object({ name, colour: colour.default('#808080') }).strict();

export const attributeUnit = z.string().trim().min(1, 'Enter a unit').max(20);

const attributeFields = {
  name,
  type: z.enum(ATTRIBUTE_TYPES),
  required: z.boolean().default(false),
  unique: z.boolean().default(false),
  defaultValue: z.unknown().optional(),
  options: z.array(z.string().trim().min(1).max(200)).max(500).default([]),
  /** What a number is counted in, such as £ or days (1.27). A label, which converts nothing. */
  unit: attributeUnit.nullish(),
};

/** Rules that hold wherever an attribute is defined, by id (API) or by name (document). */
export function attributeDefinitionIssues(a: {
  name: string; type: AttributeType; unique: boolean; required: boolean; defaultValue?: unknown; options: string[];
  unit?: string | null | undefined; calculation?: unknown;
}): { field: string; message: string }[] {
  const issues: { field: string; message: string }[] = [];
  const isSelect = a.type === 'single_select' || a.type === 'multi_select';
  if (isSelect && a.options.length === 0) issues.push({ field: 'options', message: 'Add at least one option' });
  if (!isSelect && a.options.length > 0) issues.push({ field: 'options', message: 'Only select attributes have options' });
  if (a.unit && a.type !== 'number') issues.push({ field: 'unit', message: 'Only number attributes have a unit' });
  if (a.type === 'calculated') {
    if (!a.calculation) issues.push({ field: 'calculation', message: 'Choose what to calculate' });
    if (a.required || a.unique || !isUnset(a.defaultValue)) issues.push({ field: 'type', message: 'A calculated attribute cannot be required, unique or have a default' });
    return issues;
  }
  if (a.calculation) issues.push({ field: 'calculation', message: 'Only calculated attributes have a calculation' });
  if (new Set(a.options).size !== a.options.length) issues.push({ field: 'options', message: 'Options must be different from each other' });
  if (a.unique && (a.type === 'boolean' || a.type === 'multi_select' || a.type === 'long_text')) {
    issues.push({ field: 'unique', message: 'This attribute type cannot be unique' });
  }
  if (a.unique && a.defaultValue !== undefined && a.defaultValue !== null) {
    issues.push({ field: 'defaultValue', message: 'A unique attribute cannot have a default, because every object would share it' });
  }
  if ((a.type === 'user' || a.type === 'reference') && a.defaultValue !== undefined && a.defaultValue !== null) {
    issues.push({ field: 'defaultValue', message: 'User and reference attributes cannot have a default' });
  } else if (!isUnset(a.defaultValue)) {
    const err = attributeValueError(a, a.defaultValue);
    if (err) issues.push({ field: 'defaultValue', message: `Default: ${err}` });
  }
  return issues;
}

export const attributeInput = z.object({
  ...attributeFields,
  targetObjectTypeId: z.string().uuid().nullish(),
  /** For a calculated attribute, what it works out (1.28). */
  calculation: calculationInput.nullish(),
}).strict().superRefine((a, ctx) => {
  for (const i of attributeDefinitionIssues(a)) ctx.addIssue({ code: 'custom', path: [i.field], message: i.message });
  if (a.type === 'reference' && !a.targetObjectTypeId) {
    ctx.addIssue({ code: 'custom', path: ['targetObjectTypeId'], message: 'Choose the object type this attribute refers to' });
  }
});
export type AttributeInput = z.input<typeof attributeInput>;

/**
 * A new attribute. On the root type it may name same-named attributes of other types to merge into
 * it, keeping their values (1.25).
 */
export function attributeCreate(body: unknown) {
  const { merge, ...rest } = (body ?? {}) as Record<string, unknown>;
  return { ...attributeInput.parse(rest), merge: z.array(z.string().uuid()).max(500).optional().parse(merge) };
}

/** Whether a type inherits one of the root's attributes or relationship types (1.24). */
export const rootItemInput = z.object({ inherited: z.boolean() }).strict();

export const attributeDocumentFields = attributeFields;

export const attributeUpdate = z.object({
  name: name.optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  type: z.enum(ATTRIBUTE_TYPES).optional(),
  defaultValue: z.unknown().optional(),
  options: z.array(z.string().trim().min(1).max(200)).max(500).optional(),
  unit: attributeUnit.nullable().optional(),
  calculation: calculationInput.optional(),
}).strict();

// ---- API response shapes

export interface AttributeDef {
  id: string;
  key: string;
  name: string;
  type: AttributeType;
  required: boolean;
  unique: boolean;
  defaultValue: unknown;
  options: string[];
  targetObjectTypeId: string | null;
  /** What its numbers are counted in (1.27), or null. */
  unit: string | null;
  /** What a calculated attribute works out (1.28). Null on every other. */
  calculation: Calculation | null;
  position: number;
  /** Set on a subtype's copy when the attribute is defined on an ancestor. */
  inheritedFrom?: string | null;
}
/** The relationship types joining a connector type to the object at each end of its lines (1.20). */
export interface ConnectorSetting { providerRelationshipTypeId: string; consumerRelationshipTypeId: string }
export interface Status { id: string; name: string; colour: string; position: number; inheritedFrom?: string | null }
export interface ObjectType {
  id: string; name: string; pluralName: string; description: string;
  icon: string; colour: string; shape: (typeof SHAPES)[number];
  parentTypeId: string | null; hotkey: string | null;
  /** Its own connector setting (1.20). Subtypes inherit it, which connectorOf works out. */
  connector: ConnectorSetting | null;
  /** Its own setting. Subtypes inherit it, which carriesChange in initiatives.ts works out (1.22). */
  carriesChange: boolean;
  /** The root type it inherits from when it has no parent (1.23). Null on the root itself. */
  rootTypeId: string | null;
  /** The root's attributes and relationship types it has switched off itself (1.24). Its subtypes lose them too. */
  rootExcludes: string[];
  /** Includes those inherited from ancestors and the root, which carry inheritedFrom, without any switched off. */
  attributes: AttributeDef[]; statuses: Status[];
}
export interface RelationshipType {
  id: string; name: string; inverseName: string; description: string;
  sourceTypeId: string; targetTypeId: string;
  direction: (typeof DIRECTIONS)[number]; cardinality: Cardinality; lineStyle: (typeof LINE_STYLES)[number];
  containment: boolean;
  dataModel: boolean;
  bundle: boolean;
  attributes: AttributeDef[];
}
export interface DiagramType {
  id: string; name: string; description: string;
  renderer: (typeof RENDERERS)[number]; defaultLayout: (typeof LAYOUTS)[number]; showLegend: boolean;
  objectTypeIds: string[];
}
export interface Metamodel {
  revision: number;
  /** Whether an Administrator has turned the LeanIX connector on in Settings. Until then nothing else mentions LeanIX (12.8, 15.6). */
  leanix: boolean;
  /** The root type (1.23). Abstract, so it is not among objectTypes, and appears only on the Metamodel page. */
  root: ObjectType;
  objectTypes: ObjectType[];
  relationshipTypes: RelationshipType[];
  diagramTypes: DiagramType[];
}

/** A type by id, the root type included (1.23), which is not among objectTypes. */
export function objectTypeOf(m: { root?: ObjectType | undefined; objectTypes: readonly ObjectType[] }, id: string): ObjectType | undefined {
  return m.root?.id === id ? m.root : m.objectTypes.find((t) => t.id === id);
}

export function slugify(text: string): string {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return slug || 'attribute';
}
