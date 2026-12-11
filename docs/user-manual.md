# Flow user manual

Flow is for modelling how an organisation fits together: its applications, capabilities, technologies, or anything else you choose to describe. Your organisation decides what can be modelled, and everyone then builds one shared model and draws diagrams from it.

This manual covers version 0.3. To install or run Flow, see `operations.md`.

## Contents

1. [Key ideas](#1-key-ideas)
2. [Getting started](#2-getting-started)
3. [Finding your way around](#3-finding-your-way-around)
4. [Objects](#4-objects)
5. [Relationships](#5-relationships)
6. [Diagrams](#6-diagrams)
7. [Exploring and analysing](#7-exploring-and-analysing)
8. [Importing and exporting](#8-importing-and-exporting)
9. [Live and initiatives](#9-live-and-initiatives)
10. [The metamodel (Administrators)](#10-the-metamodel-administrators)
11. [Settings (Administrators)](#11-settings-administrators)
12. [Keyboard shortcuts](#12-keyboard-shortcuts)
13. [Troubleshooting](#13-troubleshooting)
14. [Governance](#14-governance)

## 1. Key ideas

| Term | Meaning |
| --- | --- |
| **Organisation** | The top level. It has its members and one metamodel. |
| **Workspace** | One shared model and its diagrams. An organisation can have several. |
| **Metamodel** | The rules: which types of object and relationship exist, and which types of diagram. |
| **Object** | One thing in the model, such as the application "Billing". |
| **Relationship** | A connection between two objects, such as "Billing runs on Postgres". |
| **Containment** | One object sitting inside another, such as a capability within a larger capability. |
| **Domain** | A label that splits a large workspace into areas, for filtering. |
| **Diagram** | A view of part of the model. |
| **Live** | A workspace that changes only when an initiative is promoted to it. An organisation can have one. |
| **Initiative** | An object of a type that carries change, such as a project. What its diagrams show is what it changes in Live. |

**The model and its diagrams are separate.** An object exists once, however many diagrams show it. Change its name anywhere and every diagram shows the new name. Removing it from a diagram leaves it in the model. Deleting it from the model removes it everywhere.

### What each role can do

| | Administrator | Architect | Viewer | Billing | Governance |
| --- | --- | --- | --- | --- | --- |
| See the model and diagrams | Yes | Yes | Yes | No | Yes |
| Export | Yes | Yes | Yes | No | Yes |
| Create and change objects, relationships and diagrams | Yes | Yes | No | No | Only by applying a governance finding |
| Manage domains | Yes | Yes | No | No | No |
| Change the metamodel | Yes | No | No | No | No |
| Import | Yes | No | No | No | No |
| See events | Yes | No | No | No | No |
| Manage members, workspaces and defaults | Yes | No | No | No | No |
| Define and run governance tasks, and act on what they find | No | No | No | No | Yes |

You can hold several roles at once, and may do whatever any of them allows. Your roles are shown beside your name at the top of the page. They belong to the organisation, so you can have different roles in different organisations.

## 2. Getting started

### If you are setting up a new organisation

1. Sign in and create your organisation. This makes you its Administrator.
2. In **Settings**, create a workspace.
3. In **Metamodel**, choose a ready-made metamodel from [flow-ea/flow-models](https://github.com/flow-ea/flow-models) under **Import and export**, such as **Enterprise basics** or **LeanIX v4**, or define your own types. See [The metamodel](#10-the-metamodel-administrators).
4. Ask each colleague to sign in once. Then add them by email under **Settings** > **Members**.

### Your first diagram

The **Overview** page has a **Getting started** checklist that links to each step.

1. Go to **Diagrams** and choose **New diagram**.
2. Give it a name and choose a **Diagram type**, then choose **Create diagram**.
3. Drag a type from **Create new** in the palette onto the canvas, name the object, and choose **Create and place**.
4. Add a second object the same way.
5. Hover over the first card and drag from one of its dots to the second card.

Everything saves as you go, and the top bar shows **All changes saved**.

## 3. Finding your way around

| Page | What it is for |
| --- | --- |
| **Overview** | Counts, pinned and recent diagrams, and recently changed objects |
| **Diagrams** | Find, create and manage diagrams |
| **Catalogue** | Browse and edit objects as a table |
| **Relationships** | Browse and edit relationships as a table |
| **Explore** | Walk through the model as a map, one step at a time |
| **Governance** | Have an AI check objects or diagrams, and act on what it finds (those holding the [governance](#14-governance) role) |
| **Import** | Bring in data from a file (Administrators) |
| **Metamodel** | See the rules, and change them (Administrators) |
| **Events** | See the record of what was created (Administrators) |
| **Settings** | Organisation, workspaces, members, domains and defaults |

Use the selectors at the top of the page to switch organisation or workspace, and the theme selector to choose light, dark or your system's setting.

**Search:** press **Ctrl+K** (**Cmd+K** on a Mac) on any page to search objects, relationships, diagrams and the metamodel.

## 4. Objects

### Create an object

- **From the Catalogue:** choose the type under **New object…**.
- **On a diagram:** drag a type from the palette, or press **Shift+N**.

An object has a name, and may also have a status, a parent, a domain, attributes and links, depending on its type. Long text attributes accept Markdown, and **Ctrl+Shift+M** switches between editing and the styled view.

If an object of the same kind already has that name, you get a warning, but you can carry on.

### The object page

Select an object's name to open its page. It shows:

- Its details, with **Save changes**
- Its relationships, with **Add a relationship**
- **Rolled up from children**: relationships of the objects inside it, marked **Derived**
- **Impact analysis**
- **Diagrams of this object**, and which one is the default for drill-down
- **History**: who changed what, and when

**Duplicate** makes a copy with a new unique name. **Explore from here** opens it in the map.

### Delete an object

**Delete from model** removes it for everyone, and it can't be undone. It first shows what will be affected: the relationships that will be deleted, the diagrams that will change, and the objects inside it, which move to the top level.

### Put one object inside another

This is called containment, and it works only where a relationship type between the two allows it. Set the parent in the object's details, or by dragging on a diagram.

**Placing an object inside a parent also creates a relationship**, unless it already exists. If several relationship types allow it, you're asked which one you mean. For example, an application placed inside an organisation that uses applications gets the relationship "uses".

- If that relationship isn't allowed, for instance because the application may only have one such relationship and already has it, the move is refused and the message says why.
- Taking the object out again **keeps** the relationship. Delete it yourself if it no longer applies.

### Move an object to another domain

Change its domain on the object page. If that means relationships will cross domains, you see them first and can confirm with **Move and save**. Nothing is removed by moving it.

### The Catalogue

Choose a type to see its objects, with its attributes as columns.

- **Filter** by type, status, domain, relationship, diagram or attribute. **Connected to nothing** finds objects with no relationships. Subtypes are listed beneath their parent type, and choosing a parent includes its subtypes. Relationships are named with the types at both ends, such as *Application uses Technology*.
- **Sort** by selecting a column heading.
- **Save view** keeps the current filters under a name.
- **Export CSV** appears once you've chosen a type, and downloads all objects of that type, whatever filters are set.
- Types that can contain their own kind show as a tree, until you filter or sort differently.

**To edit many at once**, tick the rows and choose **Edit selected**. Only what you set changes. You can edit up to 100 rows at a time, the most a page shows.

## 5. Relationships

A relationship has a source, a target and a type. The type sets how it reads in each direction ("runs on" and "hosts"), how its line looks, and how many are allowed.

### Create a relationship

- **On a diagram:** drag from one card to another. See [Draw a relationship](#draw-a-relationship).
- **On an object page:** use **Add a relationship**.

### The Relationships page

The two panels on the left choose what is listed:

- **Object types** works like the Catalogue's tree: tick the types, or click a name to show only that type and its subtypes. A relationship shows if **either end** is a ticked type. Choose **Match both ends** to see only the relationships between the types you ticked.
- **Relationship types** lists those the ticked object types can have, and changes as you tick. Untick one to leave it out, or click its name to show only it.

With only one object type and its subtypes ticked you can also filter by status, and with only one relationship type ticked, by attribute. You can search by object name at any time. **Export CSV** downloads all relationships, or all of one relationship type when only that one is ticked, whatever other filters are set.

To edit many at once, narrow the list to one relationship type, tick the rows, and choose **Edit selected**. Fields you leave empty keep their values.

## 6. Diagrams

### Create a diagram

In **Diagrams**, choose **New diagram**, a name and a **Diagram type**. The type decides which objects the diagram can show, and which of these views it is. Any relationship the metamodel defines between objects on the diagram can be drawn:

| View | What it shows |
| --- | --- |
| **Graph** | The canvas: cards and lines you arrange |
| **Matrix** | One type as rows and another as columns, with a mark where they are related |
| **Catalogue** | A table of one type |

You can also give a diagram a **Subject**, the object it is about. The palette then offers only the subject and types the metamodel connects to it or to something already on the diagram. A type that isn't available yet appears once something connected to it is on the diagram, and the palette names those types when a search finds nothing. An object you create on that diagram is related to the subject: if the metamodel has one relationship type between them it is used, and if it has several you choose one, or None. Adding an existing object leaves its relationships as they are.

From the list, you can pin, duplicate, move to a domain, or delete a diagram. Deleting one leaves its objects and relationships in the model.

### Draw a hierarchy diagram

If a relationship type joins an object type to itself, such as Application **is parent of** Application, Flow can draw the hierarchy for you as cards inside cards.

1. On **Diagrams**, choose **New hierarchy diagram**.
2. Enter a name and choose a **Diagram type**.
3. Under **Hierarchy**, choose the relationship. It's listed both ways round, so pick the one that reads as the outer card, the relationship, then the card inside it.
4. Choose a **Depth**. A depth of 1 draws each root and its direct children.
5. Find and tick one or more root objects, then choose **Create diagram**. Only objects with no parent in that hierarchy are listed. To start part-way down, tick **Show all objects**. Changing the hierarchy clears your ticks.

The relationship type needs containment on. Only graph diagram types can be used, and only relationship types that join a type to itself or one of its subtypes are listed.

An object appears once, under its closest parent, and any other parents it has are joined to it by lines. The diagram doesn't change the objects in your model, and it doesn't pick up new children later. You can arrange it like any other diagram:

- Dragging a card out of its parent changes only this diagram.
- Dragging a card into another card nests it there, which also creates the relationship.
- If a relationship is deleted, its card moves to the top level.

### Add objects

- **Search in the palette:** type a name to find what's already in the model, then drag or click to place it. Results are grouped by type. With nothing typed, it lists what changed most recently.
- **Create in the palette:** beneath the results, drag or click a type to create an object. Subtypes are folded under their parents: use the arrow beside a type, or type a subtype's name. If you typed a name first, the object takes it, and the form only opens if there's something it has to ask, or an object of that type and name already exists.
- **From a card:** drag a line from a card's edge and let go on empty canvas. Pick from what the model already relates to it, other objects it can connect to, or a type to create. The new card arrives where you let go, connected to the first. If several relationships fit, you're asked which. Press **Esc** to change nothing.
- **Browse…** in the palette: filter a full table of what can be added, tick as many as you like across searches and pages, and add them together. They arrive in rows beneath what's on the diagram, and one Undo removes them all.
- **Show related**: select a card and choose this from its toolbar to bring in the objects directly connected to it. Untick anything you don't want, one at a time or all at once.

Types with a key assigned can be created by pressing that key. **Shift+N** asks which type.

### Arrange the canvas

- **Move** a card by dragging it, and **resize** it by selecting it and dragging a corner or edge.
- **Select several** with **Shift** and a drag, then use the toolbar to align or distribute them.
- **Auto layout** arranges everything. **Undo** covers it as one step.
- **Pan** by holding **Space** and dragging. **Zoom** by scrolling or with the controls at the bottom left. **Map** shows an overview.

### Choose what a card shows

A card always shows the object's name, its type and, if it has one, its status. Below those it shows up to two attributes, such as **Lifecycle: Active**.

Until you choose, a card shows the first two attributes, in the order the metamodel lists them, that the object has a value for. So two cards of the same type can show different attributes.

To choose, select the card and choose **Attributes** from its toolbar:

- Tick up to two attributes. They show in the order you tick them. Untick both to show none.
- A ticked attribute shows even when the object has no value for it, as a dash.
- **Back to default** returns the card to its first two attributes with values.

Some attributes are never offered and never shown on a card: **long text**, **web address**, **person** and **reference** attributes. Long text doesn't fit on a card, and the others are links rather than text. Open the object's details to see them.

The choice belongs to that card on that diagram only. Other diagrams showing the same object, and other cards of the same type, are unchanged. It is kept if you take the card off and put it back, others see it straight away, share links show it, and **Undo** reverses it. A card holding other cards, and a subject's boundary, show no attributes, so they have no **Attributes** choice. You need to be able to edit the diagram to choose.

### Draw a relationship

Hover over a card and drag from one of its dots to another card. Dropping anywhere on the card works.

- **If only one relationship is possible on this diagram,** it is drawn straight away with no question. If it already exists in the model, that one is reused.
- **If several are possible,** you choose one with a single click, and it's drawn straight away.
- **If it has required attributes,** you are asked for them.

Or select a card, choose **Connect** from its toolbar, and pick the target.

**Be careful with stray drags.** A drag can create a real relationship in the model without asking, and undo only removes the line. To delete the relationship itself, select the line and choose **Delete from model** in the details panel.

### Connect through an interface

Some types, such as Interface in the LeanIX v4 model, are drawn as lines rather than cards. An interface is still a full object with its own fact sheet, but on a diagram it's a line from the application that provides it to each application that consumes it.

Drag from one application to another to connect them. The dialog lists every way they can be connected, one click each: the ordinary relationships, which are drawn straight away, and the interface each way round, such as **CRM provides an Interface to ERP**. Choosing an interface takes you to a second step, which offers:

- **An interface that already connects them,** which just draws its line
- **An interface the provider already has,** which the other application starts to use
- **A new interface,** which you name, and which is created with both of its relationships

**Back** returns to the list.

Several interfaces between the same two applications each have a line of their own, unless an Administrator has turned on **Bundle parallel lines** for the relationship type at the consumer end, such as "consumes". Then those going the same way round are drawn as one line with a count, such as **3 interfaces**. Select a line to see the interface's fact sheet in the details panel, or the list of interfaces in a bundle. From there you can:

- **Explode** it, which opens a diagram of the same type about that interface, with the interface as a card between its applications and whatever else it relates to. It's created the first time and reopened after that. Other interfaces between the same applications are left off it.
- **Remove from diagram**, which leaves the model alone and can be undone
- **Stop** an application **using it**, which deletes that relationship from the model
- **Delete from model**, which deletes the interface and all of its lines

Adding an interface from the palette or Browse adds whichever of its applications aren't on the diagram yet, with its lines. The palette doesn't offer to create an interface as a card, because you create one by drawing a line.

### Remove or delete

Removing and deleting are different:

| Action | What happens |
| --- | --- |
| **Remove from diagram**, or the **Delete** key | It leaves this diagram only, and stays in the model |
| **Delete from model** | It's removed everywhere, after showing the impact, and can't be undone |

### Bundle lines

When several lines of the same relationship type join the same two cards, such as the relationships of children drawn to a collapsed parent, they can be drawn as one. Select nothing on the canvas and turn on **Bundle lines of the same type** under **Canvas** in the details panel. Each bundle shows the type's name and how many lines it holds, such as **depends on (3)**, and selecting it lists them, each opening on its own. Lines of different types, and lines going opposite ways, stay apart. It is off for a new diagram, the choice is saved with that diagram only, and turning it off draws every line separately again.

### Show objects inside their parents

A new diagram draws children inside their parents. To change this, select nothing on the canvas and use **Draw children inside their parents** under **Canvas** in the details panel. Only someone who can edit the diagram can change it, and the choice is saved with the diagram.

- **Expand:** the arrow and number on a parent card places its children inside it, up to 100 at a time, as far as the diagram type allows.
- **Collapse:** the arrow hides the children. Their relationships are drawn to the parent as dotted lines.
- **Move and resize:** every card can be moved and resized. A parent can't be made smaller than what it holds, and it grows if a child is dragged towards its edge.
- **Nest:** drop a card on another that may hold it to put it inside. This changes the model, and undo doesn't reverse it.
- **Lift out:** drag a child clear of its parent to remove it from that parent. This also changes the model.

A line between a card and the parent drawn around it isn't shown, since the nesting already says they're connected. Switching containment off brings back your earlier layout.

Some things to know:

- Auto layout and the align buttons work on the diagram's normal layout, so they don't move cards drawn inside a parent.
- An expanded parent can overlap its neighbours, because they don't move out of the way.
- Expanding brings back any children you removed from the diagram earlier.

### Drill down

A card with something inside it or its own diagrams shows a drill-down arrow.

- With one diagram, it opens that diagram.
- With several, you choose, and **Always open this one** sets the default.
- With none, it offers to create one holding the object's children.

### Lanes and boundaries

In the diagram's details panel, open **Lanes and boundaries**.

- **Add a lane for each** creates a lane per status, or per value of a select attribute, and each object sits in the lane the model says it belongs to.
- **Add boundary** draws a labelled box. A plain one is only a drawing, and you place objects in it yourself. If it's set to **Hold objects related by** a relationship and an object, the objects related to that object sit inside it.

Dragging a card out of a lane or boundary with a rule puts it back, because the model decides where it belongs. To move it, change the model.

### Diagram settings

With nothing selected, the details panel shows the diagram's name, description (which accepts Markdown), subject, line style, grid and legend.

### Undo

**Ctrl+Z** and **Ctrl+Y** cover changes to the diagram's layout during your session. They **don't** undo changes to the model, such as creating an object, creating a relationship or nesting.

### Move the panels

If a panel is in your way, drag it by its handle, the dotted grip on its edge. You can also focus the handle and press the arrow keys, holding **Shift** for bigger steps. This works for the toolbars, palette, details panel, legend, zoom controls and map.

Panels stay where you put them on every diagram, and the next time you visit in this browser. **Reset panel positions**, at the end of the toolbar, puts them all back.

### Export a diagram

**Export** in the toolbar downloads a PNG or SVG in either theme, or the diagram's data as JSON. The legend isn't included in pictures.

## 7. Exploring and analysing

**Explore** is a map of the model that isn't tied to any diagram. Find an object to start from, then choose **Expand neighbours** or double-click a card to step outwards. Hover over a card to light up its connections.

**Impact analysis** is on each object's page. Choose how many **Hops** to follow and the **Direction**, then **Analyse impact** to see what's reachable. The page shows the nearest 200, and **Export CSV** includes all of them.

**Connections through an interface count as direct.** Where one application provides an interface that another consumes, the object page, impact analysis, Explore, Show related, roll-ups and matrices treat the two as one hop apart, through a derived relationship such as "connects via Interface to". It's marked **Derived** and names the interface it goes through. A matrix shows these cells but can't create them, because you create interfaces by drawing them.

**The Overview page** shows counts, pinned and recent diagrams, the most viewed and most edited, and objects connected to nothing. It can be filtered by domain.

## 8. Importing and exporting

### Import (Administrators)

Go to **Import** and choose a file. The types it refers to must already exist in the metamodel.

- **CSV:** one type per file. Choose whether its rows are **Objects** or **Relationships**, then say where each column goes. For objects, choose how to **Match existing objects**, by name or identifier, or create them all. For relationships, choose the source and target columns.
- **JSON or YAML:** a document holding objects and relationships.

**Always start with the dry run.** It reports what would be created, updated, left unchanged or rejected, with the reason for each rejected row, and changes nothing. When you are happy, choose **Import for real**.

Limits and behaviour:

- Files can be up to 500 MB, and the first 1,000 rejections are listed.
- Rejected rows are left out, and the rest are imported.
- Changes to the metamodel wait while an import runs.
- A domain the file names that doesn't exist yet is created.
- An imported object placed inside a parent also gets the relationship described in [Put one object inside another](#put-one-object-inside-another). If that can't be created, the object still imports and the relationship is listed as rejected.
- Diagrams and the metamodel in a document aren't imported, so an export moves only to a workspace with the same types.

### Import from LeanIX (Administrators)

First turn on **Use the LeanIX connector** and connect LeanIX in [Settings](#11-settings-administrators). The metamodel must also suit LeanIX: if it doesn't, **Import** says so and what is missing, and importing stays off. The **LeanIX v4** model from [flow-models](https://github.com/flow-ea/flow-models) has everything needed. A metamodel without the two attributes below can gain them with **Add the missing attributes**.

1. Go to **Import**, and under **Import from LeanIX** choose **Read from LeanIX**. Nothing changes yet.
2. Untick what you don't want. Objects are listed by type with subtypes beneath them, and relationships by the type they start from. Unticking a type includes its subtypes, and opening a row lets you choose individual items. **Find** searches a column. Anything the metamodel can't hold is listed at the bottom.
3. Choose **Run a dry run**, read the report, then choose **Import for real**. Changing what is ticked means running the dry run again.

Each object gets its name, its **Description**, and its status from the fact sheet's current lifecycle phase. Its subtype comes from the fact sheet's category. Its **LeanIX fact sheet** attribute links to the source, and **Open** beside it takes you there. No other attributes are imported, and neither are fact sheets archived in LeanIX.

A relationship can only be chosen while both of its objects are being imported. Unticking an object or a whole type removes the relationships that rely on it, and ticking it again brings them back. An object whose parent isn't being imported still imports, without that parent. With the **LeanIX v4** model, a parent also creates an **is parent of** relationship.

Importing again updates objects it recognises by that link, and never deletes anything. To add a relationship between objects you imported earlier, tick both of them again.

### Export

| What | Where |
| --- | --- |
| Objects or relationships as CSV | **Export CSV** on the Catalogue or Relationships page |
| Impact analysis as CSV | **Export CSV** on the object page |
| A diagram as a picture or JSON | **Export** on the diagram |
| The metamodel as JSON or YAML | **Metamodel** > **Import and export** |

## 9. Live and initiatives

An organisation can govern change to one workspace, its **Live** workspace. Nobody changes Live directly, whatever their role. Instead, changes are made in its **editing workspace**, grouped into **initiatives**, and an Administrator promotes each initiative to Live when it's ready.

### Set it up (Administrators)

1. In **Settings**, under **Live workspace**, choose the workspace to make Live and where to edit it: a new workspace, or an empty one. Everything in Live is copied there, and each copy remembers its original.
2. In **Metamodel**, open the type your initiatives will be, such as Initiative or Project, choose **Edit**, and tick **Carries change**. Its subtypes carry change too.

To stop, choose **Stop treating it as Live** in Settings, after turning **Carries change** off. Nothing is deleted, and Live becomes an ordinary workspace.

### In Live

Live shows a notice at the top, and nothing in it can be edited, imported or deleted. Reading, exporting, share links and drill-down work as usual. The notice links to the editing workspace, which the workspace switcher marks **(editing Live)**.

### Work on an initiative

1. In the editing workspace, create an object of a type that carries change, such as "Move CRM to the cloud". Initiatives can only be created there.
2. Create diagrams with the initiative as their **subject**, and draw what it changes. Any type the diagram type allows can go on them.
3. Change the objects and relationships on those diagrams as you would anywhere.

The initiative's **scope** is the initiative itself, its diagrams, every object drawn on them and every relationship between two of those objects, whether drawn as a line or not. An interface drawn as a line counts as drawn.

The same object can be in several initiatives. There is only one copy of it in the editing workspace, so each initiative sees the others' changes to it.

### Review and promote

**Initiatives**, in the editing workspace's menu, lists them. Open one to see its **Changes to promote**: everything in its scope that is new, or differs from Live, with the Live value struck through beside the new one, and who changed it last. A name opens the item selected on the initiative's diagram. Something changed and then changed back isn't listed.

An Administrator chooses **Promote to Live**, checks the list and confirms. Everything listed is written to Live in one step:

- New items are created in Live, and items already there take the values shown, even if another initiative set them.
- A diagram replaces its copy in Live.
- Nothing is ever removed from Live. To retire something, change its status, such as to Retired, and promote that.
- If anything breaks the metamodel, nothing is promoted, and the reasons are listed. So is anything the initiative depends on that isn't in Live, such as a parent: draw it on one of the initiative's diagrams.

An initiative stays open after it's promoted, and can be promoted again as it changes. Each promotion is listed under **Promotions**, with who made it and what it wrote.

**Changes outside initiatives**, on the Initiatives page, lists what differs from Live in the editing workspace but is on no initiative's diagrams, including anything deleted there that Live still has. These never reach Live on their own.

## 10. The metamodel (Administrators)

Everyone can read the metamodel, and only Administrators can change it. Go to **Metamodel**.

The left side lists your object types, with subtypes folded beneath their parents. Use **Find a type** to narrow the list, and choose a type to see everything about it on the right: its attributes, statuses, relationships and the diagram types that can show it. Select a relationship to see its details and change it. **Diagram types** and **Templates and files** are at the bottom of the list.

**Import and export** exports or imports the metamodel. Importing a JSON or YAML file merges it into your metamodel by name: types, attributes, statuses, relationship types and diagram types the file names take its settings, new ones are added, and nothing is deleted. Before anything changes, you see the metamodel as it would be, laid out like this page: choose a type on the left to see its attributes, statuses, relationships and diagram types, or **Diagram types**. Items the file adds are marked **New**, and those it changes **Changed**, with the settings that change. When your metamodel already has types, **Only what changes** keeps the list to those the file touches. **Every change, item by item** lists them all, and if the file cannot be imported you are told why. Choose **Import these changes** to apply them. The file's format is described in `docs/metamodel-format.md`. Flow has no built-in metamodels. Ready-made ones come from the open source [flow-ea/flow-models](https://github.com/flow-ea/flow-models) repository, and are listed under **From flow-models** with what each holds: choose **Preview** beside one to see the same review as for a file, then **Import these changes**. Your organisation may list its own copy instead, or show only a link to the repository, from which you can download a model's file. Among them, **Enterprise basics** gives you applications, business capabilities and technologies, with a lifecycle and two diagram types, and **LeanIX v4** follows the SAP LeanIX meta model v4: 12 fact sheet types such as Application, Interface and IT Component, with subtypes, plus five diagram types, where putting an object inside another of its type also creates an **is parent of** relationship.

### Object types

Each has a name, plural name, icon, colour and shape, plus an optional **Canvas key** for creating objects by key press. Within a type, you can add:

- **Attributes:** text, long text, number, date, yes or no, single select, multi select, URL, user or a reference to an object. They can be required or unique.
- **Statuses:** such as Proposed, Live, Deprecated and Retired.

**Specialises** makes one type a subtype of another. A subtype inherits its parent's attributes and relationships, and appears wherever its parent is allowed. A type has one parent at most.

**Draw as a connector** turns a type's objects into lines on diagrams, as described in [Connect through an interface](#connect-through-an-interface). Choose two of its relationship types:

- **Provider end:** where each line starts. It must allow only one provider for each object of this type, so set its cardinality to one to many.
- **Consumer end:** a line goes to each object here.

Subtypes inherit the setting. Turning it off draws the type's objects as cards again, and any placed as cards before it was turned on come back. A diagram type must include the type for its lines to show.

**Carries change** makes a type's objects initiatives, as described in [Live and initiatives](#9-live-and-initiatives). It's offered once there is a Live workspace, and subtypes inherit it. It can't be turned off while the type has objects.

### Relationship types

Each joins a source type to a target type, and has:

- A name and an **Inverse name**, such as "runs on" and "hosts"
- A **Direction**: directed or bidirectional
- A **Line style**: solid, dashed or dotted
- A **Cardinality**: one to one, one to many, many to one or many to many
- Its own attributes, if needed
- **Bundle parallel lines**, off by default: several of its lines between the same two objects, the same way round, are drawn as one line with a count, which lists them when selected. For a type drawn as a connector, the relationship type at its consumer end decides.

You can define several relationship types between the same two types.

### Containment

Each relationship type has an **Allow containment** setting, on by default. While it's on, either of its two types can hold the other, and placing an object inside a parent creates that relationship. Turn it off for relationships that shouldn't nest. Objects already nested stay where they are.

### Diagram types

Each has a name, a view (graph, matrix or catalogue), a default layout, and the object and relationship types it may show.

## 11. Settings (Administrators)

| Section | What you can do |
| --- | --- |
| **Organisation** | Rename it |
| **Workspaces** | See them, create new ones, and **Copy** one, with its objects, relationships, diagrams and domains but not its archive |
| **Live workspace** | Mark one workspace as Live and choose where it's edited, or stop treating it as Live. See [Live and initiatives](#9-live-and-initiatives) |
| **Members** | Add people by email and set their roles, one or several |
| **Diagram defaults** | Set the line style and grid for new diagrams |
| **LeanIX connection** | Turn on **Use the LeanIX connector** to import from LeanIX and show links to its fact sheets. Until then nothing else mentions LeanIX, and turning it off again keeps the connection. Once it is on, enter the LeanIX URL, workspace and API token, used by [Import from LeanIX](#import-from-leanix-administrators), and test them. The token is stored encrypted and is never shown again |
| **Domains in** *your workspace* | Add and remove them. Architects can do this too |
| **Archive of** *your workspace* | See objects and relationships deleted from the model, **Restore** them with their relationships, diagrams and parent, or **Purge** them for good, one at a time or with **Purge all** |
| **Reset** *your organisation* | Permanently delete everything in it, including the metamodel and history, leaving only the organisation and its members. You must enter your password again and type its name. Make a backup first if you might want anything back |

## 12. Keyboard shortcuts

On a Mac, use **Cmd** in place of **Ctrl**.

### Anywhere

| Keys | Action |
| --- | --- |
| **Ctrl+K** | Search everything |
| **Ctrl+Shift+M** | In long text, switch between editing and the styled view |

### On a diagram

| Keys | Action |
| --- | --- |
| **Shift+N** | New object, choosing the type |
| A type's key | New object of that type |
| **Ctrl+Z** | Undo a layout change |
| **Ctrl+Y** or **Ctrl+Shift+Z** | Redo |
| **Ctrl+D** | Duplicate the selection |
| **Delete** or **Backspace** | Remove the selection from this diagram |
| **Shift+C** | Frame the selection |
| **Ctrl+Shift+C** | Frame everything |
| **\\** | Hide or show the panels |
| **Space** and drag | Pan |
| **Shift** and drag | Select several |

## 13. Troubleshooting

| What you see | What to do |
| --- | --- |
| A page or menu item is missing | Your roles may not include it. See [What each role can do](#what-each-role-can-do). |
| A type isn't in the palette | The diagram type doesn't allow it. Or, with a subject, nothing on the diagram connects to it yet. An initiative's diagrams are limited only by their diagram type. |
| "This is the Live workspace" | Live changes only by promotion. Make the change in the editing workspace, on one of an initiative's diagrams. |
| Dragging between cards creates nothing and says nothing is allowed | The metamodel has no relationship type for that pair. An Administrator can add one. |
| An object can't be nested, or won't drop into a parent | No relationship type between those types allows containment, or the relationship it would create isn't allowed. The message says which. |
| A card goes back when dragged out of a lane | The lane has a rule and the model decides where the card belongs. Change the object, such as its status. |
| A card stays out of a parent when containment is on | Its parent isn't on this diagram. Expand the parent to place its children, or add the parent. |
| "Someone else changed this object" | Reload the page and make your change again. |
| "Not saved yet. Retrying…" | The connection dropped. Keep the page open: it saves when the connection returns. |
| Changes made elsewhere don't appear on your open diagram | Reload the page. Live updates aren't available yet. |
| Sign-in fails, or shows "invalid redirect URI" | Ask whoever runs your installation. See `operations.md`. |

### Not available yet

Exporting a whole workspace from these screens isn't available yet. Nor are tags, scenarios, overlays, comments, ownership, versions, share links and embeds, or the API with its keys, which are planned for later versions, as described in `phased-plan.md`.

## 14. Governance

If you hold the **Governance** role, the main navigation has a **Governance** page with two tabs: **Findings** and **Tasks**. Everyone who governs shares both. An Administrator gives the role, on the **Members** tab in **Settings**, and needs it themselves to see these pages.

A **task** is a check that you write in plain words and an AI carries out. It never changes anything. It lists **findings**, and you decide what to do with each.

### Define a task

1. Open **Governance**, then **Tasks**, and choose **New task**.
2. Choose **What it applies to**:
   - all objects, objects of chosen types, or chosen objects
   - all diagrams, diagrams of chosen types, or chosen diagrams
3. Under **What to check**, write what the AI should look for. **Start from** fills in a ready-made check. **Diagrams that have had their day**, for example, looks for diagrams that are out of date, superseded or no longer useful.
4. Tick any **sources** the AI may read, such as GitHub or Confluence. This is optional. An Administrator sets them up in **Settings**, under **AI Reviews**.
5. Set the **budget**, the most that checking one object or diagram may cost, and choose **Create task**.

Objects are checked one by one. A diagram is checked as a whole: what it shows, when it was last edited, how often it is opened, and which other diagrams show much of the same.

### Run a task

Choose **Run…** beside the task. You first see how many objects or diagrams it checks and the most it can cost. Choose **Start**, and it runs in the background, so you can leave the page. **Recent governance runs** shows its progress and cost. Choose a run's start time to see what the AI read and did.

A run checks 5,000 objects or diagrams at most. If the task covers more, run it again to carry on where it left off.

### Act on findings

| To | Do this |
| --- | --- |
| Make the change a finding proposes | Choose **Apply…**, check what it will do, and confirm. You can correct a name or a text value first |
| Dismiss a finding | Choose **Delete…** and give a reason if you like. The task won't raise it again until the object or diagram changes |
| See what was done before | Set **Status** to Applied, Deleted or Outdated |

An **Observation** proposes no change. Deal with it yourself, then delete it.

Applying an **Obsolete diagram** finding deletes the diagram for good, with its layout and share links. The objects on it stay in the model.
