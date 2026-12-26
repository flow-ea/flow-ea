---
title: "Objects"
sidebar:
  order: 4
---

## Create an object

- **From the Catalogue:** choose the type under **New object…**.
- **On a diagram:** drag a type from the palette, or press **Shift+N**.

An object has a name, and may also have a status, a parent, a domain, attributes and links, depending on its type. Long text attributes accept Markdown, and **Ctrl+Shift+M** switches between editing and the styled view.

If an object of the same kind already has that name, you get a warning, but you can carry on.

## The object page

Select an object's name to open its page. It shows:

![An application's page, with its attributes and its relationships](../../../assets/screenshots/object-page.png)

- Its details, with **Save changes**
- **Calculated**, if its type has [calculated values](#calculated-values)
- Its relationships, with **Add a relationship**
- **Rolled up from children**: relationships of the objects inside it, marked **Derived**
- **Impact analysis**
- **Diagrams of this object**, and which one is the default for drill-down
- **History**: who changed what, and when

**Duplicate** makes a copy with a new unique name. **Explore from here** opens it in the map.

### Calculated values

An Administrator can give a type [calculated attributes](/docs/user-guide/metamodel/#calculated-attributes), such as the total value of the benefits a project delivers. Objects of that type have a **Calculated** panel with each result and how it is worked out. Results come from the model as it is now in this workspace, and nobody can type over them.

![A project's calculated values, with the benefits behind its total](../../../assets/screenshots/calculated.png)

If some of the related objects have no value, the result says so, such as "1 of 3 Benefits have no value", and leaves them out. When none of them has a value, there is no result. With nothing related at all, a count or sum is 0.

Choose **What is behind it** to list the objects a result comes from:

- Those with no value come first. Open one to fill its value in.
- **Also counted by** names other objects whose own result includes the same one. Each shows its full value, so adding their results together would count it more than once.
- The filter panel narrows the list, and not the result.

A calculation can use only some of the related objects, such as those with a certain status or value. **How** says which, and the list holds only those.

An object related twice by the same relationship type counts once, and archived objects do not count.

## Delete an object

**Delete from model** removes it for everyone, and it can't be undone. It first shows what will be affected: the relationships that will be deleted, the diagrams that will change, and the objects inside it, which move to the top level.

## Put one object inside another

This is called containment, and it works only where a relationship type between the two allows it. Set the parent in the object's details, or by dragging on a diagram.

**Placing an object inside a parent also creates a relationship**, unless it already exists. If several relationship types allow it, you're asked which one you mean. For example, an application placed inside an organisation that uses applications gets the relationship "uses".

- If that relationship isn't allowed, for instance because the application may only have one such relationship and already has it, the move is refused and the message says why.
- Taking the object out again **keeps** the relationship. Delete it yourself if it no longer applies.

## Move an object to another domain

Change its domain on the object page. If that means relationships will cross domains, you see them first and can confirm with **Move and save**. Nothing is removed by moving it.

## The Catalogue

Choose a type to see its objects, with its attributes as columns.

![The Catalogue, with the tree of object types on the left and the list of objects](../../../assets/screenshots/catalogue.png)

- **Filter** by type, status, domain, relationship, diagram or attribute. **Connected to nothing** finds objects with no relationships. Subtypes are listed beneath their parent type, and choosing a parent includes its subtypes. Relationships are named with the types at both ends, such as *Application uses Technology*.
- **Sort** by selecting a column heading.
- **Save view** keeps the current filters under a name.
- **Export CSV** appears once you've chosen a type, and downloads all objects of that type, whatever filters are set.
- Types that can contain their own kind show as a tree, until you filter or sort differently.

**To edit many at once**, tick the rows and choose **Edit selected**. Only what you set changes. You can edit up to 100 rows at a time, the most a page shows.
