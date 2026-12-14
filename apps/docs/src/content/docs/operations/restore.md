---
title: "Restore"
sidebar:
  order: 10
---

Restoring replaces **all** data in the stack with the backup, including users. Everything since that backup is lost.

```sh
scripts/restore.sh backups/flow-ea-20261101-020000.dump
```

It reports what the stack holds now, asks you to type the project name, and takes a safety backup before it changes anything (`backups/before-restore-*.dump`). A backup from an older version can be restored onto a newer one, because migrations run when the stack starts. A backup from a newer version cannot be restored onto an older one.

**The project name.** The script works on the Compose project named `flow-ea` unless you give another as its second argument. A server set up with `scripts/setup-server.sh` takes its project name from its folder, so pass that name there: `scripts/restore.sh backups/flow-ea-20261101-020000.dump "$(basename "$PWD")"`. With the wrong name the script finds no running database and reports that the file "is not a readable backup". That message is then wrong: the file is fine, and nothing was changed. `docker compose ls` lists the projects running.

## Onto a new server

A backup restores onto another machine. It holds the whole database, Keycloak's users and realm settings included. It does not hold `.env`, and the restored data expects the `.env` of the server it came from. A new server set up from scratch gets new secrets from `setup-server.sh`, and after the restore these no longer match:

| What | In the backup | Effect of a new `.env` |
| --- | --- | --- |
| `AGENT_CLIENT_SECRET`, `KEYCLOAK_ADMIN_CLIENT_SECRET` | The old secrets, in Keycloak's clients | Reviews and governance tasks stop, because the agent worker cannot sign in. Adding a member fails with "could not sign in to Keycloak" |
| `KEYCLOAK_ADMIN_PASSWORD` | The old admin password | The new password does not open Keycloak's admin console. Keycloak reads it only when it first creates the admin account |
| `CONNECTOR_SECRET_KEY` | Credentials encrypted with the old key | The LeanIX token, AI key and client secrets must be entered again, and everyone connects to sources again |
| `FLOW_EA_URL` | The old address, in the realm's redirect addresses | If the address changed, nobody can sign in |

The database passwords are not affected: they belong to roles that the new server creates from its own `.env`, and a backup does not include roles.

So move the `.env` along with the backup:

1. On the old server, take a fresh backup with `scripts/backup.sh <project>`, and stop the stack with `docker compose stop` so that nothing changes after it.
2. Copy the old server's `.env` and the backup file to the new server. Put `.env` in the folder holding `docker-compose.server.yml` before running anything there.
3. Run `scripts/setup-server.sh`. It keeps an `.env` it finds, so the stack starts with the old secrets. Leave out the steps for creating the first user, which the restore brings back.
4. Restore: `scripts/restore.sh <backup file> "$(basename "$PWD")"`. Copy it into `backups/` first, or give its full path.
5. If the address changed, change `FLOW_EA_URL` in `.env` before step 3, and after the restore correct the `flow-ea` client's redirect addresses, web origins and post-logout redirect addresses in the `flow-ea` realm, through the admin tunnel.
6. Sign in, add and remove a test member, and start a review, to check that the secrets match.

**If the old `.env` is lost,** restore anyway, then set Keycloak's two client secrets to the new `.env`'s values. Signing in to Keycloak needs the old server's admin password. Without it, first make a second admin with the new `KEYCLOAK_ADMIN_PASSWORD`, while Keycloak is stopped:

```sh
docker compose stop keycloak
docker compose run --rm --no-deps keycloak bootstrap-admin user --username restore-admin --password:env KC_BOOTSTRAP_ADMIN_PASSWORD
docker compose up -d keycloak
```

Then, with `KC_USER` set to `restore-admin` (or `admin`, with the old password):

```sh
set -a; . ./.env; set +a
KC_USER=restore-admin
printf 'Password for %s: ' "$KC_USER"; stty -echo; read -r KC_PASSWORD; stty echo; echo
docker compose exec -T -e AGENT="$AGENT_CLIENT_SECRET" -e ADMIN="$KEYCLOAK_ADMIN_CLIENT_SECRET" -e KC_USER="$KC_USER" -e KC_PASSWORD="$KC_PASSWORD" keycloak sh -c '
  K=/opt/keycloak/bin/kcadm.sh
  $K config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user "$KC_USER" --password "$KC_PASSWORD" &&
  id() { $K get clients --config /tmp/kc.cfg -r flow-ea -q clientId="$1" --fields id --format csv --noquotes; } &&
  $K update clients/$(id flow-ea-agent) --config /tmp/kc.cfg -r flow-ea -s secret="$AGENT" &&
  $K update clients/$(id flow-ea-admin) --config /tmp/kc.cfg -r flow-ea -s secret="$ADMIN"'
docker compose up -d api agent-worker
```

Afterwards, in the admin console, give `admin` a password you know and delete `restore-admin`. Then enter the connector credentials again in **Settings**.
