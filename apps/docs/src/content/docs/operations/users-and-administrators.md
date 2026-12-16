---
title: "Users and Administrators"
sidebar:
  order: 3
---

Keycloak decides who can sign in. Flow decides what they can do, with the roles held in each organisation. The realm has no self-registration: Administrators add people from Flow, which makes their Keycloak accounts through the `flow-ea-admin` client (15.11).

**The first Administrator.** Only one organisation can be created, and only while none exists (15.18). On a new server, create the first Administrator's account by hand, once, through the admin tunnel: in the `flow-ea` realm, with an email address, first and last names, and a temporary password. They sign in and create the organisation, which makes them its Administrator. Everyone after them is added from Flow. A local stack sets `FLOW_EA_OPEN_ORG_CREATION=true`, so that browser tests can create organisations of their own. Never set it on a server.

**To add someone:** an Administrator opens the **Members** tab in **Settings**, enters their email address, first and last names and one or more roles (Administrator, Architect, Viewer, Billing and Governance), and chooses **Add member**. Flow shows a one-time password once. Give it to them yourself, in a way only they will see. They sign in with their email address and it, and Keycloak makes them choose their own password straight away. Someone who has signed in before is added with no password. **New one-time password** replaces a lost or unused one. To change what an existing member may do, tick or untick the roles beside their name. Nobody holds Governance until an Administrator ticks it, Administrators included.

**To let a program in:** give it an account of its own, as under [Signing in from a program](/docs/integrations/authentication/), then add it here with the roles it needs.

**To remove someone:** **Remove** beside their name. They lose access at once, their Keycloak account is disabled and its sessions end. What they made stays. Adding them again enables the account, with their own password.

**The `flow-ea-admin` client** is a Keycloak service account holding only `view-users` and `manage-users` in the `flow-ea` realm. The API signs in as it with `KEYCLOAK_ADMIN_CLIENT_SECRET`, at the Keycloak address and realm in `OIDC_JWKS_URL` unless `KEYCLOAK_INTERNAL_URL` or `KEYCLOAK_REALM` say otherwise. Without the secret, the API starts and logs a warning, Administrators can add only people who have already signed in, and removing someone leaves their account enabled.

**Adding the client to an existing Keycloak:** Keycloak reads a realm's file only when it creates the realm, so a stack or server set up before this has no `flow-ea-admin` client, and adding someone new fails with "could not sign in to Keycloak". Add it through the admin tunnel as for the agent's client (on the local stack, http://localhost:8180, and leave out `/auth` below). On a server, first add `KEYCLOAK_ADMIN_CLIENT_SECRET=$(openssl rand -hex 24)` to `.env`:

```sh
KEYCLOAK_ADMIN_CLIENT_SECRET=$(grep '^KEYCLOAK_ADMIN_CLIENT_SECRET=' .env | cut -d= -f2-)
KC_USER=admin            # or your own administrator in the master realm
printf 'Password for %s: ' "$KC_USER"; stty -echo; read -r KC_PASSWORD; stty echo; echo
docker compose exec -T -e SECRET="$KEYCLOAK_ADMIN_CLIENT_SECRET" -e KC_USER="$KC_USER" -e KC_PASSWORD="$KC_PASSWORD" keycloak sh -c '
  K=/opt/keycloak/bin/kcadm.sh
  $K config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user "$KC_USER" --password "$KC_PASSWORD" &&
  $K create clients --config /tmp/kc.cfg -r flow-ea -s clientId=flow-ea-admin -s publicClient=false -s serviceAccountsEnabled=true \
    -s standardFlowEnabled=false -s directAccessGrantsEnabled=false -s secret="$SECRET" &&
  $K add-roles --config /tmp/kc.cfg -r flow-ea --uusername service-account-flow-ea-admin --cclientid realm-management \
    --rolename view-users --rolename manage-users'
docker compose up -d api
```

On the local stack, whose realm file sets the secret to `admin-client-dev`, use that value rather than one from `.env`.

**Limits:**

- An organisation must keep at least one Administrator, so the last one cannot be given another role, and no Administrator can remove themselves.
- A one-time password does not expire. If you think someone else saw it, give a new one or remove the person.
- There is no system-wide Administrator. Being one in an organisation gives no access to any other.
- Keycloak's `admin` account, with `KEYCLOAK_ADMIN_PASSWORD`, only signs in to the Keycloak admin console. It is not a Flow user and has no role in any organisation.
