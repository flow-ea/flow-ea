---
title: "Signing in from a program"
description: How a script or another system gets an access token for Flow's API.
sidebar:
  order: 2
---

Flow's API takes an **access token** from your Flow's Keycloak, sent with every request:

```http
Authorization: Bearer <token>
```

A token is for a person or for an integration with an account of its own. Either way, it can do what the roles that account holds in your organisation allow, and no more. Tokens last five minutes unless your Keycloak says otherwise, so a program asks for a new one as it goes.

Flow has no API keys yet. They are planned (story 13.1). Until then, give each integration its own Keycloak client as below.

## Where Keycloak is

| Your Flow | The realm's address |
|---|---|
| A local stack | `http://localhost:8180/realms/flow-ea` |
| A server at `https://flow.example.com` | `https://flow.example.com/auth/realms/flow-ea` |

Tokens come from `/protocol/openid-connect/token` under it. Every other address a library may want is in the document at `/.well-known/openid-configuration`.

## Give an integration its own account

Each integration gets a client in Keycloak with a secret. What it changes is then recorded under its own name, and it can be turned off alone. You need access to Keycloak's administration, which on a server means the SSH tunnel under [Run it on a server](/docs/operations/server/).

**1. Create the client.** Run this where the stack runs, in its folder. Change the first three lines: the client's name, the name people will see, and an email address for it, which needs no mailbox but must not be anyone else's. On a local stack, the administrator is `admin` with the password `admin-dev`.

```sh
CLIENT=flow-nightly
NAME="Nightly import"
EMAIL=flow-nightly@example.com
KC=http://localhost:8080/auth   # on a local stack, http://localhost:8080
KC_USER=admin                   # or your own administrator in the master realm
printf 'Password for %s: ' "$KC_USER"; stty -echo; read -r KC_PASSWORD; stty echo; echo
docker compose exec -T -e CLIENT="$CLIENT" -e NAME="$NAME" -e EMAIL="$EMAIL" -e KC="$KC" -e KC_USER="$KC_USER" -e KC_PASSWORD="$KC_PASSWORD" keycloak sh -c '
  kc() { c=$1; shift; /opt/keycloak/bin/kcadm.sh "$c" "$@" --config /tmp/kc.cfg; }
  kc config credentials --server "$KC" --realm master --user "$KC_USER" --password "$KC_PASSWORD" &&
  ID=$(kc create clients -r flow-ea -i -s clientId="$CLIENT" -s publicClient=false -s serviceAccountsEnabled=true \
    -s standardFlowEnabled=false -s directAccessGrantsEnabled=false) &&
  kc create "clients/$ID/protocol-mappers/models" -r flow-ea -s name=api-audience -s protocol=openid-connect \
    -s protocolMapper=oidc-audience-mapper -s "config.\"included.custom.audience\"=flow-ea-api" -s "config.\"access.token.claim\"=true" &&
  USER_ID=$(kc get "clients/$ID/service-account-user" -r flow-ea --fields id --format csv --noquotes) &&
  kc update "users/$USER_ID" -r flow-ea -s email="$EMAIL" -s emailVerified=true -s firstName="$NAME" &&
  kc get "clients/$ID/client-secret" -r flow-ea --fields value --format csv --noquotes'
```

The last line it prints is the client's secret. Keep it as you would a password.

**2. Sign in once,** so that Flow knows the account. The answer lists no organisations yet.

```sh
FLOW=https://flow.example.com           # a local stack: http://localhost:8080
REALM=$FLOW/auth/realms/flow-ea         # a local stack: http://localhost:8180/realms/flow-ea
CLIENT=flow-nightly
CLIENT_SECRET=...                       # from step 1

TOKEN=$(curl -sf "$REALM/protocol/openid-connect/token" \
  -d grant_type=client_credentials -d client_id="$CLIENT" -d client_secret="$CLIENT_SECRET" | jq -r .access_token)
curl -s "$FLOW/api/me" -H "Authorization: Bearer $TOKEN"
```

**3. Make it a member.** An Administrator opens the **Members** tab in **Settings**, enters the email address from step 1 and ticks the roles it needs: Viewer to read, Architect to change the model, Administrator to import, change the metamodel or list events. Give it no more than it needs. Because it has signed in before, Flow adds it without making a password. If you are shown a one-time password, step 2 was missed: remove the member, do step 2 and add it again.

`GET /api/me` now lists the organisation, with its id and the account's roles.

If your organisation uses [company sign-in](/docs/operations/company-sign-in/), give the account an email address outside the company's domains. Flow refuses any other way of signing in with an address inside them, with the error `sso_required`.

**To turn it off,** remove it from the **Members** tab, and delete its client in Keycloak.

## Keep the token fresh

The answer to a token request has `expires_in`, in seconds. Ask for a new token shortly before then, or when the API answers 401. There is no refresh token for an integration: it asks again with its secret.

```js
let token;
async function accessToken() {
  if (token && Date.now() < token.until) return token.value;
  const res = await fetch(`${process.env.REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.CLIENT, client_secret: process.env.CLIENT_SECRET }),
  });
  if (!res.ok) throw new Error(`Keycloak answered ${res.status}`);
  const t = await res.json();
  token = { value: t.access_token, until: Date.now() + (t.expires_in - 30) * 1000 };
  return token.value;
}
```

## Try it as yourself on a local stack

The development realm gives tokens for a user's password, which is the quickest way to try the API. Its users are `admin`, `architect` and `viewer`, each with its name as its password. A server's realm refuses this, so do not build on it.

```sh
FLOW=http://localhost:8080
TOKEN=$(curl -sf http://localhost:8180/realms/flow-ea/protocol/openid-connect/token \
  -d grant_type=password -d client_id=flow-ea-web -d username=admin -d password=admin | jq -r .access_token)
curl -s "$FLOW/api/me" -H "Authorization: Bearer $TOKEN"
```

## Sign in each person

An app that acts for whoever is using it signs them in through Keycloak with the OpenID Connect authorization code flow and PKCE, as Flow's own web app does. Give it a client of its own in the `flow-ea` realm: public, with the standard flow on, its own redirect addresses, and the `api-audience` mapper from step 1. Its users then use the API with their own roles.

## What Flow checks

The token must be signed by the realm (RS256), not expired, issued by the address in the API's `OIDC_ISSUER`, and have `flow-ea-api` in its audience. If any is wrong, the answer is 401 with the error `unauthenticated`.

- **401 with a fresh token:** usually the `api-audience` mapper is missing, or the token was asked for at a different address from the one people sign in at. Keycloak writes the address you used into the token as its issuer.
- **403 `forbidden`:** the token is good, but the account's roles do not allow the operation. The [API reference](/docs/reference/api/) lists the roles for each.
- **404 for an organisation that exists:** the account is not a member of it.
