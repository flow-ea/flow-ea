---
title: "Troubleshooting"
sidebar:
  order: 14
---

| What you see | What to do |
| --- | --- |
| A page or menu item is missing | Your roles may not include it. See [What each role can do](/docs/user-guide/key-ideas/#what-each-role-can-do). |
| A type isn't in the palette | The diagram type doesn't allow it. Or, with a subject, nothing on the diagram connects to it yet. An initiative's diagrams are limited only by their diagram type. |
| "This is the Live workspace" | Live changes only by promotion. Make the change in the editing workspace, on one of an initiative's diagrams. |
| Dragging between cards creates nothing and says nothing is allowed | The metamodel has no relationship type for that pair. An Administrator can add one. |
| An object can't be nested, or won't drop into a parent | No relationship type between those types allows containment, or the relationship it would create isn't allowed. The message says which. |
| A card goes back when dragged out of a lane | The lane has a rule and the model decides where the card belongs. Change the object, such as its status. |
| A card stays out of a parent when containment is on | Its parent isn't on this diagram. Expand the parent to place its children, or add the parent. |
| "Someone else changed this object" | Reload the page and make your change again. |
| "Not saved yet. Retrying…" | The connection dropped. Keep the page open: it saves when the connection returns. |
| Changes made elsewhere don't appear on your open diagram | Reload the page. Live updates aren't available yet. |
| Sign-in fails, or shows "invalid redirect URI" | Ask whoever runs your installation. See [Running Flow](/docs/operations/install/). |

## Not available yet

Exporting a whole workspace from these screens isn't available yet. Nor are tags, scenarios, overlays, comments, ownership, versions, share links and embeds, or the API with its keys, which are planned for later versions.
