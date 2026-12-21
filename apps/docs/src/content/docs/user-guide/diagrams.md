---
title: "Diagrams"
sidebar:
  order: 6
---

## Create a diagram

In **Diagrams**, choose **New diagram**, a name and a **Diagram type**. The type decides which objects the diagram can show, and which of these views it is. Any relationship the metamodel defines between objects on the diagram can be drawn:

![The Diagrams page, listing each diagram with its type, contributors and last edit](../../../assets/screenshots/diagrams.png)

| View | What it shows |
| --- | --- |
| **Graph** | The canvas: cards and lines you arrange |
| **Matrix** | One type as rows and another as columns, with a mark or a relationship's value where they are related |
| **Catalogue** | A table of one type |

You can also give a diagram a **Subject**, the object it is about. The palette then offers only the subject and types the metamodel connects to it or to something already on the diagram. A type that isn't available yet appears once something connected to it is on the diagram, and the palette names those types when a search finds nothing. An object you create on that diagram is related to the subject: if the metamodel has one relationship type between them it is used, and if it has several you choose one, or None. Adding an existing object leaves its relationships as they are.

From the list, you can pin, duplicate, move to a domain, or delete a diagram. Deleting one leaves its objects and relationships in the model.

## Use a matrix

A matrix diagram needs a diagram type whose view is **Matrix**, which an Administrator adds to the metamodel. When you create one, choose the type for its **Rows** and the type for its **Columns**. Each axis lists the objects of its type and its subtypes, by name.

A dot marks two objects that are related. Hover over it to see how.

- Select an empty cell to relate the two objects. If several relationships fit, you choose one. A cell you can't select has no relationship that fits its two objects.
- Select a dot to see its relationships, add another, or delete one from the model.
- When both axes have the same type, each relationship shows once, read from the row to the column.

**Choose what it shows.** **Axes and relationships** changes the rows, the columns and which relationships count. It starts with **All relationships between them**, which includes any the metamodel gains later. Untick that to pick particular ones. Changing an axis goes back to all relationships and clears that axis's filter.

**Save the view.** Typing in a filter box narrows the rows or columns by name, for you only, and so does expanding or collapsing a parent. **Save view** keeps both with the diagram, so everyone opens it that way. **Reset view** goes back to what was saved.

### Show a value in the cells

When a matrix shows only one relationship type, its cells can show one of that relationship's attributes in place of the dot, such as how critical each application is to each capability.

1. Choose **Axes and relationships**, or do this while creating the matrix.
2. Under **Relationships to show**, untick **All relationships between them** and tick one, unless only one joins the two axes.
3. Under **Cells show**, choose the attribute. **A dot** goes back to dots.

![A matrix of applications against applications whose cells show each integration's protocol, such as REST, Events or File transfer](../../../assets/screenshots/matrix-values.png)

The choice is saved with the matrix, so everyone sees it, including people with a share link and image exports. Choosing other relationships, or changing an axis, goes back to dots. The choice appears only if the relationship type has attributes, and not for a relationship through a connector such as an interface.

- A **single select** colours each cell by its value. Its options take colours in the order the metamodel lists them.
- **Yes or no** colours yes and no apart.
- A **number** shades each cell from faint, for the lowest number on screen, to strong, for the highest. The shades compare only what's on screen, so paging or filtering can change them.
- Other attributes show their value as text. A person or an object shows by name, and a long value is cut short, in full when you hover.

Colours come with a legend below the grid. A relationship with no value still shows a dot, and the cell of a collapsed parent still counts its relationships.

### Roll up a hierarchy

If an axis's objects form a hierarchy, such as capabilities within capabilities, the matrix can draw it as a tree whose parents expand and collapse.

1. Choose **Axes and relationships**, or do this while creating the matrix.
2. Under **Row hierarchy** or **Column hierarchy**, choose the relationship. It's listed both ways round, so pick the one that reads from the parent to the child, such as Capability **is broader than** Capability. The choice appears only if the metamodel has a relationship, with containment on, that joins the type to itself.
3. Use the arrow beside a parent to expand or collapse it. **Open rows** and **Open columns** open a whole axis to a level.

![A matrix of capabilities and applications, with one capability expanded and two collapsed, whose cells count the relationships beneath them](../../../assets/screenshots/matrix.png)

A collapsed parent stands for itself and everything beneath it. A cell with a dashed outline and a number holds relationships from beneath the parent: the number counts them and any the parent has itself. Select the cell to see which objects hold them. When you expand the parent, its row shows only its own relationships, and each of the others moves to the object that holds it.

- Adding a relationship in a collapsed parent's cell relates the parent itself.
- An object with several parents appears once, under the one nearest the top, so only that parent's numbers include it.
- A name filter opens parents to show what it finds. A parent that stays collapsed still counts everything beneath it, including what the filter hides.
- With the same hierarchy on both axes, relationships inside a collapsed parent gather where its row and column meet. The relationships that make the hierarchy are left out, unless you pick them under **Relationships to show**.

You need to be able to edit diagrams to change the axes and relationships or save the view. While the model is read-only you can still do both, but you can't change relationships from the cells.

## Draw a hierarchy diagram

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

## Add objects

- **Search in the palette:** type a name to find what's already in the model, then drag or click to place it. Results are grouped by type. With nothing typed, it lists what changed most recently.
- **Create in the palette:** beneath the results, drag or click a type to create an object. Subtypes are folded under their parents: use the arrow beside a type, or type a subtype's name. If you typed a name first, the object takes it, and the form only opens if there's something it has to ask, or an object of that type and name already exists.
- **From a card:** drag a line from a card's edge and let go on empty canvas. Pick from what the model already relates to it, other objects it can connect to, or a type to create. The new card arrives where you let go, connected to the first. If several relationships fit, you're asked which. Press **Esc** to change nothing.
- **Browse…** in the palette: filter a full table of what can be added, tick as many as you like across searches and pages, and add them together. They arrive in rows beneath what's on the diagram, and one Undo removes them all.
- **Show related**: select a card and choose this from its toolbar to bring in the objects directly connected to it. Untick anything you don't want, one at a time or all at once.

Types with a key assigned can be created by pressing that key. **Shift+N** asks which type.

## Arrange the canvas

- **Move** a card by dragging it, and **resize** it by selecting it and dragging a corner or edge.
- **Select several** with **Shift** and a drag, then use the toolbar to align or distribute them.
- **Auto layout** arranges everything. **Undo** covers it as one step.
- **Pan** by holding **Space** and dragging. **Zoom** by scrolling or with the controls at the bottom left. **Map** shows an overview.

![A diagram on the canvas, with the palette, toolbar, legend and map](../../../assets/screenshots/canvas.png)

## Choose what a card shows

A card always shows the object's name, its type and, if it has one, its status. Below those it shows up to two attributes, such as **Lifecycle: Active**.

Until you choose, a card shows the first two attributes, in the order the metamodel lists them, that the object has a value for. So two cards of the same type can show different attributes.

To choose, select the card and choose **Attributes** from its toolbar:

- Tick up to two attributes. They show in the order you tick them. Untick both to show none.
- A ticked attribute shows even when the object has no value for it, as a dash.
- **Back to default** returns the card to its first two attributes with values.

Some attributes are never offered and never shown on a card: **long text**, **web address**, **person** and **reference** attributes. Long text doesn't fit on a card, and the others are links rather than text. Open the object's details to see them.

The choice belongs to that card on that diagram only. Other diagrams showing the same object, and other cards of the same type, are unchanged. It is kept if you take the card off and put it back, others see it straight away, share links show it, and **Undo** reverses it. A card holding other cards, and a subject's boundary, show no attributes, so they have no **Attributes** choice. You need to be able to edit the diagram to choose.

## Add callouts

A callout is a small note beside a card, joined to it by a dotted line. It shows either one of the object's attributes with its current value, such as **Annual cost** over **€120,000**, or a note you type.

To add one, select the card and choose **Callout** from its toolbar:

- **Attribute** lists the object's attributes with their values. Pick one and choose **Add callout**. The callout follows the value: when someone changes the object, the callout changes too. With no value it shows a dash. **Person** and **reference** attributes aren't offered.
- **Note** takes up to 500 characters of your own. A note belongs to this diagram only. It isn't part of the object, so it doesn't appear in the object's details, in other diagrams or in exports of the model.

A new callout appears to the right of the card. Drag it wherever it reads best: it keeps its place relative to the card, so it moves when the card does. A card can have as many callouts as you like. **Callout** in the card's toolbar is the only way to add one.

Callouts are hidden until you want them. A card with callouts shows how many on its top right corner: choose the count to show that card's callouts, and choose it again to hide them. Showing or hiding them is your own view. It isn't saved and doesn't change what others see. A callout you add shows straight away.

![Legacy ERP's card with two callouts showing: its Criticality, and a note about retiring it](../../../assets/screenshots/callouts.png)

To change what a callout shows, select it and choose **Edit** from its toolbar. To delete it, choose **Delete**, or press **Delete**.

Callouts belong to that card on that diagram only. Changes reach others straight away, wherever they have that card's callouts showing, and **Undo** reverses adding, moving, changing or deleting one. If the attribute a callout shows is removed from the metamodel, the callout disappears. If you take the card off the diagram, its callouts are kept for when you put it back. Share links never show callouts. You need to be able to edit the diagram to add, change or delete callouts. Viewers can show and hide them but can't change them.

## Draw a relationship

Hover over a card and drag from one of its dots to another card. Dropping anywhere on the card works.

- **If only one relationship is possible on this diagram,** it is drawn straight away with no question. If it already exists in the model, that one is reused.
- **If several are possible,** you choose one with a single click, and it's drawn straight away.
- **If it has required attributes,** you are asked for them.

Or select a card, choose **Connect** from its toolbar, and pick the target.

**Be careful with stray drags.** A drag can create a real relationship in the model without asking, and undo only removes the line. To delete the relationship itself, select the line and choose **Delete from model** in the details panel.

## Connect through an interface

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

## Remove or delete

Removing and deleting are different:

| Action | What happens |
| --- | --- |
| **Remove from diagram**, or the **Delete** key | It leaves this diagram only, and stays in the model |
| **Delete from model** | It's removed everywhere, after showing the impact, and can't be undone |

## Bundle lines

When several lines of the same relationship type join the same two cards, such as the relationships of children drawn to a collapsed parent, they can be drawn as one. Select nothing on the canvas and turn on **Bundle lines of the same type** under **Canvas** in the details panel. Each bundle shows the type's name and how many lines it holds, such as **depends on (3)**, and selecting it lists them, each opening on its own. Lines of different types, and lines going opposite ways, stay apart. It is off for a new diagram, the choice is saved with that diagram only, and turning it off draws every line separately again.

## Show objects inside their parents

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

## Drill down

A card with something inside it or its own diagrams shows a drill-down arrow.

- With one diagram, it opens that diagram.
- With several, you choose, and **Always open this one** sets the default.
- With none, it offers to create one holding the object's children.

## Lanes and boundaries

In the diagram's details panel, open **Lanes and boundaries**.

- **Add a lane for each** creates a lane per status, or per value of a select attribute, and each object sits in the lane the model says it belongs to.
- **Add boundary** draws a labelled box. A plain one is only a drawing, and you place objects in it yourself. If it's set to **Hold objects related by** a relationship and an object, the objects related to that object sit inside it.

Dragging a card out of a lane or boundary with a rule puts it back, because the model decides where it belongs. To move it, change the model.

## Diagram settings

With nothing selected, the details panel shows the diagram's name, description (which accepts Markdown), subject, line style, grid and legend.

## Undo

**Ctrl+Z** and **Ctrl+Y** cover changes to the diagram's layout during your session. They **don't** undo changes to the model, such as creating an object, creating a relationship or nesting.

## Move the panels

If a panel is in your way, drag it by its handle, the dotted grip on its edge. You can also focus the handle and press the arrow keys, holding **Shift** for bigger steps. This works for the toolbars, palette, details panel, legend, zoom controls and map.

Panels stay where you put them on every diagram, and the next time you visit in this browser. **Reset panel positions**, at the end of the toolbar, puts them all back.

## Share a diagram

Architects and Administrators can give anyone a link to a read-only view of a diagram or a matrix. Whoever opens it doesn't sign in or use a seat. They can't edit anything or open objects' details, and they don't see callouts.

1. Choose **Share** at the top of the diagram or matrix.
2. Leave **Limit to this diagram** ticked to keep viewers on it, or untick it to let them open the workspace's other diagrams from it.
3. For a matrix, tick **Show people's names** if its cells may show people's names to viewers. Otherwise a cell showing a person shows them a dot.
4. Choose **Create link**, and copy the link or the **Embed code**, which puts the diagram in a page of Confluence, Notion, Miro, SharePoint or any other site that takes an iframe.

Copy it straight away: Flow keeps only a fingerprint of the link, so it can't show it again. If it's lost, make another and revoke the old one. **Share** lists the links made to the diagram, who made each and what it allows, with **Revoke** to stop one working at once. An Administrator can turn every link off in **Settings**.

A link's choices can't be changed once it's made. A link that may open other diagrams applies its choice about people's names to every matrix it reaches, and a link made from a canvas diagram hides them.

**A diagram's link** updates live as the diagram changes, and opens where you were looking, with what you had selected.

**A matrix's link** shows the matrix as it is when the page is opened or reloaded. It opens with the filters and open parents saved with the matrix, so use **Save view** first to change them. Viewers can still filter and open parents themselves.

Catalogues can't be shared from their page yet.

## Export a diagram

**Export** in the toolbar downloads a PNG or SVG in either theme, or the diagram's data as JSON. The legend isn't included in pictures.
