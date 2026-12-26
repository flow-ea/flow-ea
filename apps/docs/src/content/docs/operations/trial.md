---
title: "Try it locally"
description: Run a throwaway copy of Flow on your own machine, filled with sample data, that keeps nothing when it stops.
sidebar:
  order: 0
---

A trial runs Flow on your own machine from a clone of the repository, with a sample organisation already in it.

Nothing is kept: everything is held in memory and lost when it stops, so each trial starts again from the same data. Use it to look around, to show Flow to someone, or to try a metamodel before installing Flow for real. To keep data, [install Flow](/docs/operations/install/) instead.

## What you need

- **Node.js 24 and npm.** The images are built with Node.js 24.
- **Docker, running.** The trial uses it only for Keycloak, which signs people in, and starts it by itself. The database runs in memory inside the API, so it needs no Docker.
- **A clone of the repository**, [github.com/flow-ea/flow-ea](https://github.com/flow-ea/flow-ea).
- **Ports 3000, 5173 and 8180 free.** An installed stack uses 3000 and 8180, so stop it first with `docker compose stop`. This keeps its data.
- **Internet access**, to install packages, pull the Keycloak image the first time and read metamodels from the model library.

## Start it

```sh
npm install
npm run trial
```

Wait until the `seed` line reports that Acme was added, then open http://localhost:5173 and sign in with one of these:

| Username    | Password        | Role in Acme  |
| ----------- | --------------- | ------------- |
| `admin`     | `admin-dev`     | Administrator |
| `architect` | `architect-dev` | Architect     |
| `viewer`    | `viewer-dev`    | Viewer        |
| `outsider`  | `outsider-dev`  | None          |

This documentation is served beside it at http://localhost:5173/docs/.

## What is in it

The sample organisation, Acme, comes from `trial/acme.json`:

- the `enterprise-basics` metamodel, with four additions: projects that deliver benefits, with the [total value of those benefits](/docs/user-guide/objects/#calculated-values) worked out on each project, a **contains** relationship that groups capabilities, and the **Capability matrix** and **Integration matrix** diagram types
- 30 applications, capabilities, technologies, projects and benefits, 45 relationships between them, and four diagrams: two drawn on the canvas, a [matrix](/docs/user-guide/diagrams/#use-a-matrix) of which applications support each capability, whose capabilities expand and collapse, and a matrix of which applications integrate with which, [showing each integration's protocol](/docs/user-guide/diagrams/#show-a-value-in-the-cells)
- a workspace called `Live` marked Live, with `Acme editing` as its editing workspace

It is added through the API as people would add it, so every rule applies and its history is recorded. It refuses to write to anything but the in-memory database, so it can never add Acme to an installed stack.

You can try modelling, the catalogue and its lists, diagrams, exploration, the metamodel editor, workspaces and the archive, history, imports and exports, share links, live editing with several people signed in at once, adding members, and company sign-in through a stand-in provider.

**Not included:**

- **Reviews and governance tasks.** These need the agent worker, which the trial does not start. To try them, also run `npm run dev:agent -w @flow-ea/api`, then enter an AI endpoint and key under **Settings**. Reviews also need MCP servers registered as sources.
- **Promotion to Live.** `enterprise-basics` has no type that carries change, so there are no initiatives to promote. Import a metamodel that has one to try it.
- **LeanIX.** The connector is there, but needs a LeanIX workspace and token of your own.
- **Events.** They are written to the API's log, not published.

## Stop it

Press Ctrl+C, then stop Keycloak:

```sh
docker compose -f docker-compose.dev.yml down
```

Everything is gone, Keycloak's accounts included. The next `npm run trial` starts again from Acme.
