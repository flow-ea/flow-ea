---
title: "Key ideas"
sidebar:
  order: 1
---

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

## What each role can do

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
