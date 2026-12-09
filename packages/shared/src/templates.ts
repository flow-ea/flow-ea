import { LEANIX_ATTRIBUTES } from './connectors.js';
import { metamodelDocument, type MetamodelDocument } from './document.js';
import { z } from 'zod';

const lifecycle = [
  { name: 'Proposed', colour: '#6b7280' },
  { name: 'Live', colour: '#16a34a' },
  { name: 'Deprecated', colour: '#d97706' },
  { name: 'Retired', colour: '#dc2626' },
];

const enterprise: z.input<typeof metamodelDocument> = {
  schemaVersion: 1,
  // Every type shares the lifecycle, so it is the root type's (1.23).
  root: { name: 'Object', pluralName: 'Objects', statuses: lifecycle },
  objectTypes: [
    {
      name: 'Application', pluralName: 'Applications', icon: 'app', colour: '#2563eb', shape: 'rounded',
      description: 'A software system that the organisation runs or buys.',
      attributes: [
        { name: 'Owner', type: 'user' },
        { name: 'Criticality', type: 'single_select', options: ['Low', 'Medium', 'High'], defaultValue: 'Medium' },
        { name: 'Documentation', type: 'url' },
      ],
    },
    {
      name: 'Business Capability', pluralName: 'Business Capabilities', icon: 'layers', colour: '#7c3aed', shape: 'rectangle',
      description: 'Something the business is able to do.',
      attributes: [{ name: 'Strategic importance', type: 'single_select', options: ['Commodity', 'Enabling', 'Differentiating'] }],
    },
    {
      name: 'Technology', pluralName: 'Technologies', icon: 'cpu', colour: '#0d9488', shape: 'hexagon',
      description: 'A product, platform or framework that applications are built on.',
      attributes: [{ name: 'End of support', type: 'date' }],
    },
  ],
  relationshipTypes: [
    { name: 'supports', inverseName: 'is supported by', source: 'Application', target: 'Business Capability' },
    { name: 'realises', inverseName: 'is realised by', source: 'Application', target: 'Business Capability' },
    { name: 'runs on', inverseName: 'hosts', source: 'Application', target: 'Technology' },
    {
      name: 'integrates with', inverseName: 'integrates with', source: 'Application', target: 'Application', direction: 'bidirectional',
      attributes: [{ name: 'Protocol', type: 'text' }],
    },
  ],
  diagramTypes: [
    {
      name: 'Application landscape', renderer: 'graph', defaultLayout: 'layered',
      description: 'How applications connect and what they run on.',
      objectTypes: ['Application', 'Technology'],
    },
    {
      name: 'Capability map', renderer: 'graph', defaultLayout: 'grid',
      description: 'Which applications support each capability.',
      objectTypes: ['Application', 'Business Capability'],
    },
  ],
};

// From SAP LeanIX's published meta model v4 diagram. Its pages name each relationship in one direction
// only, so inverse names are ours. It defines no diagram types, which Flow needs in order to draw.
const leanixLifecycle = [
  { name: 'Plan', colour: '#6b7280' },
  { name: 'Phase In', colour: '#2563eb' },
  { name: 'Active', colour: '#16a34a' },
  { name: 'Phase Out', colour: '#d97706' },
  { name: 'End of Life', colour: '#dc2626' },
];

type LeanixType = z.input<typeof metamodelDocument>['objectTypes'] extends (infer T)[] | undefined ? T : never;
const factSheet = (name: string, pluralName: string, colour: string, icon: string, description: string, subtypes: [string, string][], more: Partial<LeanixType> = {}): LeanixType[] => [
  { name, pluralName, colour, icon, description, ...more },
  ...subtypes.map(([sub, subPlural]) => ({ name: sub, pluralName: subPlural, colour, icon, parent: name })),
];

const leanixTypes: LeanixType[] = [
  ...factSheet('Objective', 'Objectives', '#c7527d', 'file', 'A goal the organisation aims to achieve, which drives initiatives to improve business capabilities and transform the IT landscape.', []),
  ...factSheet('Platform', 'Platforms', '#027446', 'layers', 'A grouping of business capabilities, applications and technologies that provide common functionality.', []),
  ...factSheet('Initiative', 'Initiatives', '#33cc58', 'workflow', 'A planned project or programme that affects the enterprise architecture and aims at specific goals.', [
    ['Idea', 'Ideas'], ['Program', 'Programs'], ['Project', 'Projects'], ['Epic', 'Epics'],
  ], { statuses: leanixLifecycle }),
  ...factSheet('Organization', 'Organizations', '#2889ff', 'users', 'The hierarchical business architecture: departments and teams.', [
    ['Business Unit', 'Business Units'], ['Region', 'Regions'], ['Legal Entity', 'Legal Entities'], ['Team', 'Teams'], ['Customer', 'Customers'],
  ]),
  ...factSheet('Business Capability', 'Business Capabilities', '#003399', 'layers', 'What applications do to support business goals. Also called a domain.', []),
  ...factSheet('Business Context', 'Business Contexts', '#fe6690', 'workflow', 'A specific activity the organisation performs to achieve its business goals.', [
    ['Value Stream', 'Value Streams'], ['Customer Journey', 'Customer Journeys'], ['Process', 'Processes'], ['Business Product', 'Business Products'],
  ]),
  ...factSheet('Data Object', 'Data Objects', '#774fcc', 'database', 'General data that specific applications process and exchange.', []),
  ...factSheet('Application', 'Applications', '#0f7eb5', 'app', 'A software system that processes or analyses business data. The central entity, linking business and IT.', [
    ['Business Application', 'Business Applications'], ['Microservice', 'Microservices'],
  ], { statuses: leanixLifecycle }),
  // Drawn as a line from the application that provides it to each that consumes it (1.20).
  ...factSheet('Interface', 'Interfaces', '#02afa4', 'network', 'A connection between applications, showing how data is exchanged.', [
    ['Logical Interface', 'Logical Interfaces'], ['API', 'APIs'],
  ], { statuses: leanixLifecycle, connector: { provider: 'provides', consumer: 'consumes' } }),
  ...factSheet('Provider', 'Providers', '#ffa31f', 'building', 'A company or entity that supplies IT solutions, services or technologies.', []),
  ...factSheet('IT Component', 'IT Components', '#d29270', 'server', 'Technology or a service that applications depend on, used to model operating costs and technological risk.', [
    ['SaaS', 'SaaS'], ['PaaS', 'PaaS'], ['IaaS', 'IaaS'], ['Software', 'Software'], ['Hardware', 'Hardware'], ['Service', 'Services'],
  ], { statuses: leanixLifecycle }),
  ...factSheet('Tech Category', 'Tech Categories', '#a6566d', 'cpu', 'A category of technology that groups IT components.', []),
];

type LeanixRelationship = z.input<typeof metamodelDocument>['relationshipTypes'] extends (infer T)[] | undefined ? T : never;
/** Containment is off unless asked for: only a fact sheet's own hierarchy nests one object in another. */
const relate = (source: string, name: string, inverseName: string, target: string, more: Partial<LeanixRelationship> = {}): LeanixRelationship => ({ source, name, inverseName, target, containment: false, ...more });

/**
 * Every fact sheet type forms a hierarchy of its own. Nesting creates this relationship, so a hierarchy
 * can also be drawn and queried. It stays many to many because taking a child out of a parent keeps
 * the relationship (2.5), and a limit of one would then stop that child moving to a new parent.
 */
const LEANIX_PARENT = { name: 'is parent of', inverseName: 'is child of', containment: true };

const leanixRelationships: LeanixRelationship[] = [
  relate('Objective', 'improves', 'is improved by', 'Business Capability'),
  relate('Platform', 'supports', 'is supported by', 'Objective'),
  relate('Platform', 'runs', 'runs on', 'Application'),
  relate('Initiative', 'supports', 'is supported by', 'Objective'),
  relate('Initiative', 'improves', 'is improved by', 'Business Capability'),
  ...['Platform', 'Business Context', 'Application', 'Interface', 'Data Object', 'IT Component', 'Tech Category'].map((target) => relate('Initiative', 'affects', 'is affected by', target)),
  relate('Organization', 'owns', 'is owned by', 'Objective'),
  relate('Organization', 'owns', 'is owned by', 'Initiative'),
  relate('Organization', 'owns', 'is owned by', 'Business Context'),
  relate('Organization', 'owns', 'is owned by', 'IT Component'),
  relate('Organization', 'uses', 'is used by', 'Application'),
  relate('Business Capability', 'supports', 'is supported by', 'Platform'),
  relate('Business Context', 'is associated with', 'is associated with', 'Business Capability'),
  relate('Application', 'supports', 'is supported by', 'Business Capability'),
  relate('Application', 'supports', 'is supported by', 'Business Context'),
  // An interface has one provider and any number of consumers.
  relate('Application', 'provides', 'is provided by', 'Interface', { cardinality: 'one_to_many' }),
  relate('Application', 'consumes', 'is consumed by', 'Interface'),
  relate('Application', 'CRUD', 'is handled by', 'Data Object', { attributes: [{ name: 'Usage', type: 'multi_select', options: ['Create', 'Read', 'Update', 'Delete'] }] }),
  relate('Application', 'uses', 'is used by', 'IT Component', { attributes: [{ name: 'Total annual cost', type: 'number' }] }),
  relate('Microservice', 'supports', 'is supported by', 'Business Application'),
  relate('Team', 'owns', 'is owned by', 'Microservice'),
  relate('Interface', 'transfers', 'is transferred by', 'Data Object'),
  relate('Interface', 'uses', 'is used by', 'IT Component'),
  relate('IT Component', 'belongs to', 'groups', 'Tech Category'),
  relate('IT Component', 'implements', 'is implemented by', 'Platform'),
  relate('Provider', 'supports', 'is supported by', 'Initiative'),
  relate('Provider', 'offers', 'is offered by', 'IT Component'),
  ...leanixTypes.filter((t) => !t.parent).map((t) => relate(t.name, LEANIX_PARENT.name, LEANIX_PARENT.inverseName, t.name, { containment: LEANIX_PARENT.containment })),
];

const LEANIX_TOP_LEVEL = leanixTypes.filter((t) => !t.parent).map((t) => t.name);
/** A diagram type allowing these types. Subtypes inherit from their parents, and every relationship between them can be drawn. */
const leanixDiagram = (name: string, defaultLayout: 'layered' | 'grid', description: string, objectTypes: string[]) => (
  { name, renderer: 'graph' as const, defaultLayout, description, objectTypes }
);

const leanix: z.input<typeof metamodelDocument> = {
  schemaVersion: 1,
  // Description and the link back to LeanIX are what an import fills in (12.11). Every fact sheet type has them, so they are the root type's (1.23).
  root: { name: 'Object', pluralName: 'Objects', attributes: LEANIX_ATTRIBUTES.map((a) => ({ ...a })) },
  objectTypes: leanixTypes,
  relationshipTypes: leanixRelationships,
  diagramTypes: [
    leanixDiagram('Enterprise overview', 'layered', 'Every fact sheet type and how they connect, across all four layers.', LEANIX_TOP_LEVEL),
    leanixDiagram('Business capability map', 'grid', 'Which applications support each capability and business context, and who uses them.', ['Organization', 'Business Capability', 'Business Context', 'Application']),
    leanixDiagram('Application and data flow', 'layered', 'How applications exchange data through interfaces.', ['Application', 'Interface', 'Data Object']),
    leanixDiagram('Technology stack', 'layered', 'What applications and interfaces depend on, how it is categorised, and who provides it.', ['Application', 'Interface', 'IT Component', 'Tech Category', 'Provider']),
    leanixDiagram('Transformation roadmap', 'layered', 'Which objectives and initiatives change which parts of the architecture.', ['Objective', 'Initiative', 'Platform', 'Organization', 'Provider', 'Business Capability', 'Business Context', 'Application']),
  ],
};

export const TEMPLATES: Record<string, { name: string; description: string; document: MetamodelDocument }> = {
  'enterprise-basics': {
    name: 'Enterprise basics',
    description: 'Applications, business capabilities and technologies, with a lifecycle and two diagram types.',
    document: metamodelDocument.parse(enterprise),
  },
  'leanix-v4': {
    name: 'LeanIX v4',
    description: 'The 12 fact sheet types of the SAP LeanIX meta model v4, with their subtypes and relations, plus five diagram types.',
    document: metamodelDocument.parse(leanix),
  },
};
