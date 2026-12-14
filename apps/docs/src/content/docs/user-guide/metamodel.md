---
title: "The metamodel (Administrators)"
sidebar:
  order: 11
---

Everyone can read the metamodel, and only Administrators can change it. Go to **Metamodel**.

![The Metamodel settings, showing the Application type's attributes and statuses](../../../assets/screenshots/metamodel.png)

The left side lists your object types, with subtypes folded beneath their parents. Use **Find a type** to narrow the list, and choose a type to see everything about it on the right: its attributes, statuses, relationships and the diagram types that can show it. Select a relationship to see its details and change it. **Diagram types** and **Templates and files** are at the bottom of the list.

**Import and export** exports or imports the metamodel. Importing a JSON or YAML file merges it into your metamodel by name: types, attributes, statuses, relationship types and diagram types the file names take its settings, new ones are added, and nothing is deleted. Before anything changes, you see the metamodel as it would be, laid out like this page: choose a type on the left to see its attributes, statuses, relationships and diagram types, or **Diagram types**. Items the file adds are marked **New**, and those it changes **Changed**, with the settings that change. When your metamodel already has types, **Only what changes** keeps the list to those the file touches. **Every change, item by item** lists them all, and if the file cannot be imported you are told why. Choose **Import these changes** to apply them. The file's format is described in [Metamodel files](/docs/reference/metamodel-format/). Flow has no built-in metamodels. Ready-made ones come from the open source [flow-ea/flow-models](https://github.com/flow-ea/flow-models) repository, and are listed under **From flow-models** with what each holds: choose **Preview** beside one to see the same review as for a file, then **Import these changes**. Your organisation may list its own copy instead, or show only a link to the repository, from which you can download a model's file. Among them, **Enterprise basics** gives you applications, business capabilities and technologies, with a lifecycle and two diagram types, and **LeanIX v4** follows the SAP LeanIX meta model v4: 12 fact sheet types such as Application, Interface and IT Component, with subtypes, plus five diagram types, where putting an object inside another of its type also creates an **is parent of** relationship.

## Object types

Each has a name, plural name, icon, colour and shape, plus an optional **Canvas key** for creating objects by key press. Within a type, you can add:

- **Attributes:** text, long text, number, date, yes or no, single select, multi select, URL, user or a reference to an object. They can be required or unique.
- **Statuses:** such as Proposed, Live, Deprecated and Retired.

**Specialises** makes one type a subtype of another. A subtype inherits its parent's attributes and relationships, and appears wherever its parent is allowed. A type has one parent at most.

**Draw as a connector** turns a type's objects into lines on diagrams, as described in [Connect through an interface](/docs/user-guide/diagrams/#connect-through-an-interface). Choose two of its relationship types:

- **Provider end:** where each line starts. It must allow only one provider for each object of this type, so set its cardinality to one to many.
- **Consumer end:** a line goes to each object here.

Subtypes inherit the setting. Turning it off draws the type's objects as cards again, and any placed as cards before it was turned on come back. A diagram type must include the type for its lines to show.

**Carries change** makes a type's objects initiatives, as described in [Live and initiatives](/docs/user-guide/live-and-initiatives/). It's offered once there is a Live workspace, and subtypes inherit it. It can't be turned off while the type has objects.

## Relationship types

Each joins a source type to a target type, and has:

- A name and an **Inverse name**, such as "runs on" and "hosts"
- A **Direction**: directed or bidirectional
- A **Line style**: solid, dashed or dotted
- A **Cardinality**: one to one, one to many, many to one or many to many
- Its own attributes, if needed
- **Bundle parallel lines**, off by default: several of its lines between the same two objects, the same way round, are drawn as one line with a count, which lists them when selected. For a type drawn as a connector, the relationship type at its consumer end decides.

You can define several relationship types between the same two types.

## Containment

Each relationship type has an **Allow containment** setting, on by default. While it's on, either of its two types can hold the other, and placing an object inside a parent creates that relationship. Turn it off for relationships that shouldn't nest. Objects already nested stay where they are.

## Diagram types

Each has a name, a view (graph, matrix or catalogue), a default layout, and the object and relationship types it may show.
