---
title: "Metamodel files"
---

An Administrator can export an organisation's metamodel to a file and import one (stories 1.15 and 1.16), from **Settings** > **Metamodel** > **Import and export**. Files are JSON or YAML and have the same content either way. Their fixed text is in English whatever language the app is shown in (19.5).

Flow has no built-in metamodels. Ready-made ones, contributed by Flow's users, are in [flow-ea/flow-models](https://github.com/flow-ea/flow-models), along with a copy of the schema below and a check to run on a new model.

[`metamodel.schema.json`](/docs/metamodel.schema.json) is a JSON Schema (draft 07) for the file. It is generated from `metamodelDocument` in `packages/shared/src/document.ts`, which is what the API checks a file against, so the two cannot drift: a test in `packages/shared` fails if the file is out of date. After changing the format, run `npm run schema -w @flow-ea/shared` to write it again.

## What a file holds

```yaml
schemaVersion: 1
root:                       # optional: what every type has (1.23)
  name: Object
  attributes: [{ name: Description, type: long_text }]
  statuses: [{ name: Live, colour: "#2e7d32" }]
objectTypes:
  - name: Application
    pluralName: Applications
    icon: app-window
    colour: "#3366cc"
    shape: rounded
    attributes:
      - { name: Tier, type: single_select, options: [Gold, Silver] }
      - { name: Owner team, type: reference, targetType: Team }
      - { name: Yearly cost, type: number, unit: £ }      # a unit is a label (1.27)
  - name: Microservice
    pluralName: Microservices
    parent: Application      # a subtype (1.6)
  - name: Team
    pluralName: Teams
    excludes: { attributes: [Description] }   # switches a root item off (1.24)
    attributes:
      - name: Total yearly cost                 # worked out from related objects (1.28)
        type: calculated
        calculation:
          path: [{ relationship: owns, source: Team, target: Application, direction: outgoing }]
          function: sum                         # or count, average, lowest, highest
          attribute: Yearly cost                # left out for a count
          statuses: [Live]                      # optional: only objects with one of these
          where: { attribute: Tier, values: [Gold] }   # optional: only objects with one of these values (1.32)
relationshipTypes:
  - { name: owns, inverseName: is owned by, source: Team, target: Application, cardinality: one_to_many }
diagramTypes:
  - { name: Landscape, objectTypes: [Application, Team], defaultLayout: layered }
```

Items refer to each other by name, never by id, so a file moves between organisations and instances. An exported file lists everything, with every setting written out. A hand-written one can leave out any setting that has a default; the schema gives each default.

## Rules the schema cannot express

The API checks these too, and refuses the whole file, naming each problem, if any fails:

- Every name a file refers to is defined in the same file: a type's `parent`, a reference attribute's `targetType`, a relationship type's `source` and `target` (an object type or the root), a diagram type's `objectTypes`, a connector's `provider` and `consumer`, and a type's `excludes`. Within a file, names must match exactly.
- No two object types or diagram types share a name, and no two relationship types share a name between the same source and target. The root's name is not also an object type's.
- Parent types do not form a loop.
- A reference attribute names its `targetType`. Select attributes have at least one option, and only select attributes have options. Options differ from each other. Boolean, long text and multi-select attributes cannot be unique. A unique, user or reference attribute has no default, and any other default must be a valid value.
- Only a number attribute has a `unit`.
- A `calculated` attribute has a `calculation`, belongs to an object type or the root, and is not required, unique or given a default. Its `path` has one step, naming a relationship type in the file by its name and both ends, with the attribute's own type at the end the `direction` starts from (`outgoing` from the source, `incoming` from the target, or `either` when it fits both). Its `attribute` and `statuses` are ones the objects at the other end have. A sum or average needs a number attribute, a lowest or highest a number or date, and none may itself be calculated. A `where` names a single or multi select attribute that those objects have, and options of it.
- A connector's `provider` and `consumer` each name exactly one relationship type that has the type, or one of its parents, at one end.
- `excludes` needs a `root` in the file, and names root attributes and relationship types with the root at an end.
- A type with `carriesChange` needs the organisation to have a Live workspace (1.22).

## How importing merges

Importing never deletes anything. The file is matched by name against the organisation's metamodel, ignoring case and spaces at either end:

| Item | Matched by |
|---|---|
| The root | Always the organisation's root, whatever the file calls it |
| Object type, diagram type | Name |
| Attribute, status | Name, within its type or relationship type |
| Relationship type | Name, with the types at both ends |

Something the file names but the organisation lacks is added. Something both have takes the file's settings, such as its colour, cardinality or whether an attribute is required, and a setting the file leaves out goes back to its default. The exception is a relationship type's `containment`: left out, it keeps what it is. Lists only grow: an item keeps the attributes, statuses, select options, diagram type object types and switched-off root items that the file leaves out, and gains those it adds. Names are kept as the organisation has them, so a file cannot rename an item, except the root.

Before anything changes, the app shows what would be added and updated, and which settings change. The preview tries the import with every rule the real one meets, then undoes it, so it also gives the reason a file would be refused. That reason may come from the model rather than the file, such as an attribute that holds values not being able to change type, or a type with objects not being able to change parent. All of a file applies in one transaction, or none of it does.

## The API

| Request | Who | What |
|---|---|---|
| `GET /api/orgs/:org/metamodel/export?format=json\|yaml` | Anyone who can read the metamodel | The file |
| `POST /api/orgs/:org/metamodel/import/preview` | Administrators | `{ changes, unchanged, problem }`, changing nothing |
| `POST /api/orgs/:org/metamodel/import` | Administrators | Applies it: `{ created, changes, unchanged, correlationId }` |

Both `POST` requests take `{ "format": "json" | "yaml", "content": "<the file's text>" }`. Each change is `{ kind, action, name, owner?, source?, target?, fields }`, where `kind` is `root`, `objectType`, `attribute`, `status`, `relationshipType` or `diagramType`, `action` is `add` or `update`, and `fields` lists the settings an update changes.
