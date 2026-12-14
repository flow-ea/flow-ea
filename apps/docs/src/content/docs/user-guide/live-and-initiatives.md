---
title: "Live and initiatives"
sidebar:
  order: 9
---

An organisation can govern change to one workspace, its **Live** workspace. Nobody changes Live directly, whatever their role. Instead, changes are made in its **editing workspace**, grouped into **initiatives**, and an Administrator promotes each initiative to Live when it's ready.

## Set it up (Administrators)

1. In **Settings**, under **Live workspace**, choose the workspace to make Live and where to edit it: a new workspace, or an empty one. Everything in Live is copied there, and each copy remembers its original.
2. In **Metamodel**, open the type your initiatives will be, such as Initiative or Project, choose **Edit**, and tick **Carries change**. Its subtypes carry change too.

To stop, choose **Stop treating it as Live** in Settings, after turning **Carries change** off. Nothing is deleted, and Live becomes an ordinary workspace.

## In Live

Live shows a notice at the top, and nothing in it can be edited, imported or deleted. Reading, exporting, share links and drill-down work as usual. The notice links to the editing workspace, which the workspace switcher marks **(editing Live)**.

## Work on an initiative

1. In the editing workspace, create an object of a type that carries change, such as "Move CRM to the cloud". Initiatives can only be created there.
2. Create diagrams with the initiative as their **subject**, and draw what it changes. Any type the diagram type allows can go on them.
3. Change the objects and relationships on those diagrams as you would anywhere.

The initiative's **scope** is the initiative itself, its diagrams, every object drawn on them and every relationship between two of those objects, whether drawn as a line or not. An interface drawn as a line counts as drawn.

The same object can be in several initiatives. There is only one copy of it in the editing workspace, so each initiative sees the others' changes to it.

## Review and promote

**Initiatives**, in the editing workspace's menu, lists them. Open one to see its **Changes to promote**: everything in its scope that is new, or differs from Live, with the Live value struck through beside the new one, and who changed it last. A name opens the item selected on the initiative's diagram. Something changed and then changed back isn't listed.

An Administrator chooses **Promote to Live**, checks the list and confirms. Everything listed is written to Live in one step:

- New items are created in Live, and items already there take the values shown, even if another initiative set them.
- A diagram replaces its copy in Live.
- Nothing is ever removed from Live. To retire something, change its status, such as to Retired, and promote that.
- If anything breaks the metamodel, nothing is promoted, and the reasons are listed. So is anything the initiative depends on that isn't in Live, such as a parent: draw it on one of the initiative's diagrams.

An initiative stays open after it's promoted, and can be promoted again as it changes. Each promotion is listed under **Promotions**, with who made it and what it wrote.

**Changes outside initiatives**, on the Initiatives page, lists what differs from Live in the editing workspace but is on no initiative's diagrams, including anything deleted there that Live still has. These never reach Live on their own.
