---
title: "Using the API"
description: How to read and change your model from a program, with worked examples.
sidebar:
  order: 1
---

Flow's web app does everything through an HTTP API, and your programs can use the same one. It applies the same rules: your metamodel, people's roles, and Live being read-only. This page shows how to use it. The [API reference](/docs/reference/api/) has every operation, and [`openapi.json`](/docs/openapi.json) describes them all for Postman, code generators and the like.

The API changes with Flow. It has no version of its own, and the [upgrade notes](/docs/operations/upgrade/) say when a change would break a program. Answers may gain fields in any release, so ignore those you do not know.

## First steps

The examples use a shell with `curl` and [`jq`](https://jqlang.org/). Get `TOKEN` as described in [Signing in from a program](/docs/integrations/authentication/), then:

```sh
FLOW=http://localhost:8080            # the address you open Flow at
api() { curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' "$@"; }

api "$FLOW/api/me" | jq '.organisations'
```

Nearly everything is under an organisation, and the model is under a workspace in it. Find both ids once and keep them:

```sh
ORG=$(api "$FLOW/api/me" | jq -r '.organisations[0].id')
api "$FLOW/api/orgs/$ORG/workspaces" | jq '.[] | {id, name, live, editing}'
WS=$(api "$FLOW/api/orgs/$ORG/workspaces" | jq -r '(map(select(.editing)) + map(select(.live | not)))[0].id')
```

If the organisation has a [Live workspace](/docs/user-guide/live-and-initiatives/), read from Live and write to the editing workspace. Live refuses changes.

Objects refer to their type, status and domain by id. Those come from the metamodel, which is worth reading once when your program starts:

```sh
api "$FLOW/api/orgs/$ORG/metamodel" > metamodel.json
TYPE=$(jq -r '.objectTypes[] | select(.name == "Application") | .id' metamodel.json)
jq --arg t "$TYPE" '.objectTypes[] | select(.id == $t) | {statuses: [.statuses[] | {id, name}], attributes: [.attributes[] | {key, name, type}]}' metamodel.json
```

## Read objects

```sh
api "$FLOW/api/orgs/$ORG/workspaces/$WS/objects/query" -d "{
  \"objectTypeId\": \"$TYPE\", \"q\": \"crm\", \"sort\": \"updated\", \"dir\": \"desc\", \"limit\": 50
}" | jq '{total, names: [.items[].name]}'
```

`objectTypeId` takes in its subtypes. You can also filter by status, domain, attribute values and relationships: see [Find objects](/docs/reference/api/operations/queryobjects/). It is a `POST` because filters can be long, but it changes nothing.

## Create an object

```sh
OBJECT=$(api "$FLOW/api/orgs/$ORG/workspaces/$WS/objects" -d "{
  \"objectTypeId\": \"$TYPE\", \"name\": \"Payroll\"
}" | jq -r .id)
```

`attributes` takes values by the attribute's `key`. A required attribute left out is refused with a 422 that names it.

## Change an object

Every object has a `version`. Send back the one you read. If someone has changed the object since, you get a 409 rather than overwriting their work: read it again and retry.

```sh
VERSION=$(api "$FLOW/api/orgs/$ORG/workspaces/$WS/objects/$OBJECT" | jq .version)
api -X PATCH "$FLOW/api/orgs/$ORG/workspaces/$WS/objects/$OBJECT" -d "{
  \"version\": $VERSION, \"name\": \"Payroll and expenses\"
}" | jq '{name, version}'
```

Fields you leave out keep what they have, with one exception. **`attributes` replaces all of the object's values**, so one you leave out is cleared. To set one attribute and leave the rest, use the bulk change, which also takes a status by name and does not need a version:

```sh
api "$FLOW/api/orgs/$ORG/workspaces/$WS/objects/bulk" -d "{
  \"ids\": [\"$OBJECT\"], \"attributes\": { \"description\": \"Pays everyone\" }
}"
```

## Relate two objects

Ask which relationships the metamodel allows between two objects, then create one:

```sh
OTHER=$(api "$FLOW/api/orgs/$ORG/workspaces/$WS/objects" -d "{\"objectTypeId\": \"$TYPE\", \"name\": \"Ledger\"}" | jq -r .id)
api "$FLOW/api/orgs/$ORG/workspaces/$WS/relationship-options?sourceId=$OBJECT&targetId=$OTHER" | jq '.[0]'
api "$FLOW/api/orgs/$ORG/workspaces/$WS/relationship-options?sourceId=$OBJECT&targetId=$OTHER" \
  | jq '.[0] | {relationshipTypeId, sourceId, targetId}' \
  | api "$FLOW/api/orgs/$ORG/workspaces/$WS/relationships" -d @- | jq '{id, version}'
```

## Load many at once

To keep Flow in step with another system, import a file rather than making thousands of calls. It is one transaction, it matches what is already there, and it can report what it would do first. It needs the Administrator role.

```sh
printf 'name\nPayroll\nTimesheets\n' > apps.csv
IMPORTS="$FLOW/api/orgs/$ORG/workspaces/$WS/imports"

# 1. Upload it. The body is the file itself, whatever its format.
IMPORT=$(curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: text/plain' \
  "$IMPORTS?format=csv&filename=apps.csv" --data-binary @apps.csv | jq -r .id)

# 2. Say what it holds, and see what it would do.
run() { api "$IMPORTS/$IMPORT/run" -d "{
  \"dryRun\": $1, \"options\": { \"target\": \"objects\", \"objectTypeId\": \"$TYPE\", \"matchKey\": \"name\", \"columns\": { \"name\": \"name\" } }
}" > /dev/null; }
wait_for() { while S=$(api "$IMPORTS/$IMPORT" | jq -r .status); [ "$S" = queued ] || [ "$S" = running ]; do sleep 1; done; api "$IMPORTS/$IMPORT" | jq '{status, report}'; }
run true; wait_for

# 3. Apply it.
run false; wait_for
```

A JSON or YAML file can hold objects and relationships of many types. [Export a workspace](/docs/reference/api/operations/exportworkspace/) to see its format.

If another system is the authority, an Administrator can make the model read-only in Flow, and imports then are the only way to change it.

## Hear about changes

Rather than asking again and again, [receive events](/docs/integrations/events/).

## What to expect

**Paging.** Lists take `limit` (100 by default, 500 at most) and `offset`. The queries also answer with `total`.

**Deleting** an object or relationship archives it, and an Administrator can restore it. Deleting an object archives its relationships too.

**Refusals** are JSON with a code for your program and a message for people. Where fields are at fault, it names them:

```json
{ "error": "validation_failed", "message": "Owner is required", "fields": [{ "field": "owner", "message": "Owner is required" }] }
```

| Status | Means | What to do |
|---|---|---|
| 400 `invalid_request` | The request is malformed, or has a field the API does not know | Fix the program |
| 401 `unauthenticated` | No token, or one that has expired | Get a new token and retry |
| 403 `forbidden` | The account's roles do not allow it | Give it another role |
| 404 `not_found` | It does not exist, or you are not a member of its organisation | Check the ids |
| 409 `conflict` | Someone changed it first, the name is taken, or it is in use | Read it again and decide |
| 409 `live_read_only` | The workspace is Live | Write to the workspace in `editingWorkspaceId` |
| 422 `validation_failed` | Your metamodel does not allow it | Show `message` to someone who can fix the data |

Any other code is listed in `openapi.json`, under `x-flow-error-codes`. Retry a 5xx after a pause. Creating is not safe to repeat blindly: if the connection drops, look for the object before creating it again.

**Limits.** There is no rate limit yet. A request body may be up to 5 MB, and an import 500 MB.

**History.** Every change is recorded under the account that made it, and shows in the item's history like anyone's.
