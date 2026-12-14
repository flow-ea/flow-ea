---
title: "Reviews against sources"
sidebar:
  order: 8
---

Reviews (14.5 to 14.25) compare objects with what other systems say about them, through MCP servers an Administrator registers in **Settings**, under **Reviews**, with the AI connection they use (15.9). They run in their own container, `agent-worker`: the API's image started with `node apps/api/dist/agentWorker.js`. It is a client of the API, signed in to Keycloak as the `flow-ea-agent` service account, and holds no database credentials.

- **The local stack** runs `agent-worker` with the rest. Its secret is `AGENT_CLIENT_SECRET`, `agent-dev` by default, matching the development realm.
- **A server** runs it only when asked: add `AGENT_CLIENT_SECRET` and `COMPOSE_PROFILES=reviews` to `.env`, then `docker compose up -d agent-worker`. `scripts/setup-server.sh` writes `AGENT_CLIENT_SECRET` on a new server, and the realm file gives Keycloak the client with that secret. Watchtower updates the worker with the API.
- **Development:** `npm run dev` does not start it. Run `npm run dev:agent -w @flow-ea/api` beside it, which reads `apps/api/agent.dev.env`.
- **Network:** the worker needs to reach the API, Keycloak, the AI endpoint and every source. The API also reaches each source's sign-in server, to connect people, renew their sign-ins and sign in as the organisation, and a source when an Administrator tests it. Both refuse private and internal addresses, and sign-in addresses that are not https, unless an Administrator allows a private address for the source.
- **Signing in to sources (14.26):** sources sign in with OAuth, never a saved token. Each person connects their own account under **Settings**, **Connections**, or the organisation signs in with a client registered for it. The source sends people back to `PUBLIC_URL` followed by `/connections/callback`, so the API needs `PUBLIC_URL`, the address people use for Flow. The server stack sets it from `FLOW_EA_URL`, the local stack uses `http://localhost:8080`, and `npm run dev` uses `http://localhost:5173`. Flow registers itself with a source where the source allows it. Where it does not, as with GitHub, register an OAuth app there with that return address, and enter its client id and secret on the source. With an https `PUBLIC_URL`, Flow also publishes a client metadata document at `/api/oauth/client.json` for sources that accept one.
- **Secrets:** `CONNECTOR_SECRET_KEY` also encrypts the AI key, sources' client secrets and everyone's sign-ins to sources. If it is lost, enter the AI key and client secrets again in **Settings**, and everyone connects again.

**Adding the client to an existing Keycloak:** Keycloak reads a realm's file only when it creates the realm, so a stack or server set up before reviews has no `flow-ea-agent` client, and the worker logs that it cannot sign in. Add it through the admin tunnel (on the local stack, http://localhost:8180, and leave out `/auth` below), with the secret from `.env`. It signs in to the master realm as `admin`, or as another administrator of that realm if you set `KC_USER`. The password is typed rather than written into the command, and passed in as a variable, because a `$` in a password written inside `sh -c '…'` is read by the container's shell as a variable, and the sign-in then fails with `Invalid user credentials`:

```sh
AGENT_CLIENT_SECRET=$(grep '^AGENT_CLIENT_SECRET=' .env | cut -d= -f2-)
KC_USER=admin            # or your own administrator in the master realm
printf 'Password for %s: ' "$KC_USER"; stty -echo; read -r KC_PASSWORD; stty echo; echo
docker compose exec -T -e AGENT_CLIENT_SECRET="$AGENT_CLIENT_SECRET" -e KC_USER="$KC_USER" -e KC_PASSWORD="$KC_PASSWORD" keycloak sh -c '
  K=/opt/keycloak/bin/kcadm.sh
  $K config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user "$KC_USER" --password "$KC_PASSWORD" &&
  $K create clients --config /tmp/kc.cfg -r flow-ea -s clientId=flow-ea-agent -s publicClient=false -s serviceAccountsEnabled=true \
    -s standardFlowEnabled=false -s directAccessGrantsEnabled=false -s secret="$AGENT_CLIENT_SECRET" \
    -s "protocolMappers=[{\"name\":\"api-audience\",\"protocol\":\"openid-connect\",\"protocolMapper\":\"oidc-audience-mapper\",\"config\":{\"included.custom.audience\":\"flow-ea-api\",\"access.token.claim\":\"true\",\"id.token.claim\":\"false\"}}]"'
```

Then `docker compose up -d agent-worker`, and `docker compose logs agent-worker` should say only that it started.

**Cost:** each organisation sets the prices per million tokens of its model with the AI connection, and an optional monthly limit. A review stops at its budget for each object, and runs stop when the month's limit is reached. What each run cost is on the **Findings** page.
