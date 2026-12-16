---
title: "Receiving events"
description: How another system hears about changes in Flow as they happen.
sidebar:
  order: 3
---

Flow publishes an event whenever an object, relationship, diagram, type, workspace or finding changes, however it was changed. Use them to keep another system in step, to notify people, or to build up a history elsewhere. The [event reference](/docs/reference/events/) lists every event and what it carries, and [`asyncapi.json`](/docs/asyncapi.json) describes them for code generators.

There are three ways to read them:

| Way | Good for | Needs |
|---|---|---|
| [The broker](#read-from-the-broker) | Reacting within a second or two, at any volume | A program running beside Flow |
| [The API](#read-through-the-api) | A scheduled job, or a program elsewhere | An account with the Administrator role |
| [The live socket](#follow-a-diagram-live) | Following one open diagram, layout included | An account that can read the model |

Flow does not call webhooks yet. They are planned (story 13.5).

## An event

```json
{
  "id": "0b0f3f0c-3f0e-4c9a-9d0e-5b1f0f6f4a11",
  "type": "object.updated",
  "time": "2026-12-16T10:15:00.000Z",
  "actor": { "type": "user", "id": "7d4a…" },
  "organisationId": "51c2…",
  "workspaceId": "e0b7…",
  "live": false,
  "metamodelVersion": 42,
  "route": "ui",
  "correlationId": "c3a9…",
  "item": {
    "id": "9f1e…",
    "state": { "name": "Payroll and expenses", "version": 2, "…": "…" },
    "previousState": { "name": "Payroll", "version": 1, "…": "…" }
  }
}
```

The whole item is there before and after, so you seldom need to call the API as well. Ids of types and statuses are explained by the [metamodel](/docs/reference/api/operations/getmetamodel/). Read it again when `metamodelVersion` goes up.

## Read from the broker

The broker is [Redpanda](https://www.redpanda.com/), which any Kafka client can read. Everything is on one topic, `flow-ea.events`.

**It has no sign-in and no encryption, and holds every organisation's events.** On a server it is therefore published nowhere, and your program must join Flow's Compose network. Never open its port to a network.

| Your Flow | Broker address |
|---|---|
| A local stack, from the same machine | `localhost:19092` |
| Any stack, from a container on its network | `redpanda:9092` |

To look at what is there:

```sh
docker compose exec redpanda rpk topic consume flow-ea.events --num 1
```

A consumer in Node.js, with [`kafkajs`](https://kafka.js.org/):

```js
import { Kafka } from 'kafkajs';

const kafka = new Kafka({ clientId: 'cmdb-sync', brokers: [process.env.KAFKA_BROKERS ?? 'localhost:19092'] });
// Your own group id. Flow's broker remembers how far each group has read.
const consumer = kafka.consumer({ groupId: 'cmdb-sync' });
const seen = new Set(); // in practice, a table in your own database

await consumer.connect();
await consumer.subscribe({ topic: 'flow-ea.events', fromBeginning: true });
await consumer.run({
  eachMessage: async ({ message }) => {
    const event = JSON.parse(message.value.toString());
    if (seen.has(event.id)) return;
    if (event.type.startsWith('object.')) {
      console.log(event.type, event.item.id, event.item.state?.name ?? '(gone)');
    }
    seen.add(event.id);
  },
});
```

To run it on a server, add a service to a `docker-compose.override.yml` beside Flow's file. Compose joins it to Flow's network:

```yaml
services:
  cmdb-sync:
    image: your/cmdb-sync
    restart: unless-stopped
    environment:
      KAFKA_BROKERS: redpanda:9092
```

If you start Flow with `-f`, name this file with a second `-f`, since Compose then reads no override by itself.

## What delivery promises

- **Only what happened.** An event is published after its change is saved, usually within a second. A refused change or a dry run publishes nothing.
- **At least once.** After a fault an event may arrive twice, so keep the `id` of those you have handled.
- **Nearly in order.** One organisation's events share a partition and normally arrive in the order they happened. Changes made at the same moment, or a Flow running several API containers, can swap. An object or relationship's `version` settles it: ignore a state whose `version` is below the one you hold.
- **For a limited time.** The broker discards old events, by default after seven days. Catch up on anything older [through the API](#read-through-the-api).
- **If the broker is down,** Flow keeps working and publishes what is waiting once it is back.

## Choose what to act on

- **`live`** is true for changes to the Live workspace. If your organisation uses one, act on these alone and ignore work in progress. They arrive when an initiative is promoted.
- **`correlationId`** is the same for everything one action did. An import of 5,000 objects gives 5,000 events with one `correlationId`, so wait for them to stop before doing anything slow.
- **`route`** says how it was done: `ui`, `canvas`, `api`, `import`, `duplicate`, `promotion`, `copy` or `agent`. If your program also writes to Flow, do not use `route` to ignore your own changes, since other programs share `api`. Compare `actor.id` with the `user.id` that `GET /api/me` gives your program.
- **Deleting** an object in Flow archives it, so expect `object.archived`. `object.deleted` comes only if an Administrator purges it, and `object.restored` if they bring it back.
- **Whole workspaces** are one event. Copying, emptying or deleting a workspace sends `workspace.copied`, `workspace.emptied` or `workspace.deleted` and nothing for the items in it, so read the workspace again through the API.

## Read through the API

`GET /api/orgs/{org}/events` lists the same events, newest first, and can be limited to one type. It needs no broker, and works from anywhere that can reach Flow. The account must be an Administrator. With `api`, `FLOW` and `ORG` from [Using the API](/docs/integrations/api/):

```sh
api "$FLOW/api/orgs/$ORG/events?type=object.created&limit=20" | jq '.[] | {time, name: .item.state.name}'
```

To catch up, page back with `offset` until you meet an `id` you have already handled. New events push older ones along while you page, so expect to see some twice. Events are kept until the organisation is reset.

## Follow a diagram live

Moving things on a diagram publishes no event. Anyone with the diagram open hears about it over a WebSocket instead, which your program can use too. This suits a wallboard or a tool beside the canvas. Send your token as the first message, within ten seconds of connecting:

```js
const socket = new WebSocket(`${FLOW.replace(/^http/, 'ws')}/api/orgs/${ORG}/workspaces/${WS}/diagrams/${DIAGRAM}/live`);
socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token: TOKEN }));
socket.onmessage = ({ data }) => console.log(JSON.parse(data));
socket.onclose = ({ code, reason }) => console.log('closed', code, reason);
```

You first receive `ready` with the diagram's `version`. Get the diagram through the API, then apply each `ops` message as it comes. If a `version` is skipped, or you receive `changed`, get the diagram again.

Send `auth` again with each new token before the old one expires, or the socket closes with code 4401. After any other close, wait a moment and connect again, unless the code is 4403 or 4404: you may not see the diagram, or it is gone.

It only tells you what others did. To change a diagram, use [Change what a diagram shows](/docs/reference/api/operations/applydiagramops/).
