---
title: "Upgrade"
sidebar:
  order: 11
---

1. Read the release notes for the version.
2. Take a backup with `scripts/backup.sh`.
3. Set `FLOW_EA_VERSION` in `.env` to the new version.
4. Run `docker compose up -d --build`, or use the published images as above.

Migrations run on their own before the API starts. If one fails, the API does not start, and the migration's transaction leaves that step unapplied.

**Live editing on an existing server:** from the version with live editing and share links (phase 5a), turn on **Websockets Support** on the Nginx Proxy Manager proxy host, as under [Run it on a server](/docs/operations/server/). Nothing else changes, and share links are allowed until an Administrator turns them off in **Settings**.

**Connecting to LeanIX on an existing server:** `scripts/setup-server.sh` only sets `CONNECTOR_SECRET_KEY` on a new server. On an existing one, add a line such as `CONNECTOR_SECRET_KEY=` followed by the output of `openssl rand -hex 24` to `.env`, and run `docker compose up -d api`. Until then the server runs normally, but **Settings** cannot save a token. The server must also be able to reach your LeanIX host over https.

**Hardening on an existing server:** the import limit is now 500 MB, and the web container sends on only the `flow-ea` realm under `/auth`, both of which arrive with the new images. `scripts/setup-server.sh` only sets up what follows on a new server, so on an existing one:

- Copy over the new `docker-compose.server.yml` or `docker-compose.lightsail.yml`, which limits the API to 2 GB of memory, and run `docker compose up -d api`.
- Lower `client_max_body_size` to `500m` on the Nginx Proxy Manager proxy host. If it stays higher, nothing breaks, because the web container still refuses a larger body.
- Turn on the lockout for the `master` realm, through the admin tunnel, under its Realm settings, Security defenses, Brute force detection, with the values given under [Brute-force protection](/docs/operations/cloud/) for the `flow-ea` realm.

**The Flow sign-in page on an existing installation:** the theme arrives as files rather than in an image, and Keycloak reads a realm's file only when creating the realm. On a server, unpack `infra/keycloak/themes` and the new `docker-compose.server.yml` or `docker-compose.lightsail.yml` next to the old ones. Then, on a server or the local stack, restart Keycloak with the theme and select it. The URL below is for a server; on the local stack, leave out `/auth`:

```sh
docker compose up -d keycloak
docker compose exec -T keycloak sh -c '
  /opt/keycloak/bin/kcadm.sh config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user admin --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" &&
  /opt/keycloak/bin/kcadm.sh update realms/flow-ea --config /tmp/kc.cfg -s loginTheme=flow-ea -s displayName=Flow'
```

Keycloak caches themes in production mode, so a later change to the theme's files also needs `docker compose restart keycloak`. Watchtower does not apply them.

**Subject diagrams:** from the version that draws a diagram's subject as a boundary (3.31 to 3.35), an object is the subject of one diagram at most. Where several diagrams shared a subject, the migration keeps it on the object's default drill-down diagram, otherwise on the one edited most recently, and takes it off the others, which keep their content. What an initiative's other diagrams drew is added to the initiative directly, so its scope stays the same. To list the diagrams that lost their subject:

```sh
docker compose exec -T postgres psql -U postgres -d flow_ea -c "SELECT d.name, c.before_state->>'subjectObjectId' AS was_subject FROM app.change_log c JOIN app.diagrams d ON d.id = c.entity_id WHERE c.route = 'migration' AND c.entity_kind = 'diagram'"
```

**Governance tasks on an existing installation** (14.27 to 14.33): they use the agent worker, AI connection, switch and monthly limit described in [Reviews against sources](/docs/operations/reviews-against-sources/), so an installation that runs reviews needs nothing more than giving someone the Governance role. Upgrading turns each member's role into the one role they hold (`033_several_roles.sql`), and a version from before it cannot use the database afterwards, so going back means restoring the backup.

**Reviews against sources on an existing installation:** see [Reviews against sources](/docs/operations/reviews-against-sources/). Nothing runs until an Administrator connects AI and turns reviews on, so an upgrade without the worker changes nothing. Migration `024_source_sign_in.sql` drops sources' saved tokens: after it, an Administrator chooses how each source is signed in to, and each person connects, as described there.

**Calculated attributes and units, for programs that use the API:** attributes in the metamodel now have `unit` and `calculation`, and a new `type`, `calculated`. A program that handles each attribute type should expect it. An object's `attributes` never hold a calculated value, and writing one is refused; read results from `GET …/objects/{id}/calculations`. A `calculation` always has `where`, null unless it counts only objects with certain values. Nothing changes until an Administrator adds a calculated attribute, and nothing needs doing by hand.

**To go back:** set the old version in `.env` and restore the backup you took in step 2. Migrations only go forward, so an older version cannot run on a database that a newer one has changed.
