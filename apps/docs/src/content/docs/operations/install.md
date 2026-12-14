---
title: "Install"
sidebar:
  order: 1
---

How to install, back up, restore and upgrade a Docker installation. `scripts/rehearse.sh` runs the backup, upgrade and restore from start to finish on a separate stack, so a change to any of them can be tested without risk.

You need Docker with Compose, and at least 4 GB of memory.

```sh
cp .env.example .env     # then create its secrets, as below
mkdir -p backups         # so that the backup folder belongs to you and not to Docker
docker compose up -d --build
```

## Secrets in `.env`

`.env.example` holds development values such as `postgres-dev`. Replace them before the first `docker compose up`, because the database and Keycloak take their passwords only when they are first created. On a server, `scripts/setup-server.sh` does this for you, so skip this section.

| Secret | What it is | Read |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | The `postgres` superuser | When the database volume is created |
| `KEYCLOAK_DB_PASSWORD` | Keycloak's database role, `keycloak` | When the database volume is created, and by Keycloak at each start |
| `FLOW_EA_OWNER_PASSWORD` | `flow_ea_owner`, which runs migrations | When the database volume is created, and by `migrate` at each start |
| `FLOW_EA_APP_PASSWORD` | `flow_ea_app`, which the API serves requests as | When the database volume is created, and by the API at each start |
| `FLOW_EA_WORKER_PASSWORD` | `flow_ea_worker`, which publishes events and claims review runs | When the database volume is created, and by the API at each start |
| `KEYCLOAK_ADMIN_PASSWORD` | Keycloak's `admin` account in the master realm | When Keycloak first starts |
| `CONNECTOR_SECRET_KEY` | Encrypts LeanIX tokens, the AI key, sources' client secrets and sign-ins to sources | By the API at each start |
| `AGENT_CLIENT_SECRET` | The agent worker's secret for the `flow-ea-agent` Keycloak client | By `agent-worker` at each start, and by Keycloak on a server when the realm is imported |
| `KEYCLOAK_ADMIN_CLIENT_SECRET` | The API's secret for the `flow-ea-admin` Keycloak client, which makes and disables people's accounts | By the API at each start, and by Keycloak on a server when the realm is imported |

Generate each one with `openssl rand -hex 24`. Hex values need no quoting in `.env` and are safe inside the database URLs Compose builds from them. To replace them all at once:

```sh
cp .env.example .env
for name in POSTGRES_PASSWORD KEYCLOAK_DB_PASSWORD FLOW_EA_OWNER_PASSWORD FLOW_EA_APP_PASSWORD \
    FLOW_EA_WORKER_PASSWORD KEYCLOAK_ADMIN_PASSWORD CONNECTOR_SECRET_KEY; do
  sed -i.bak "s/^$name=.*/$name=$(openssl rand -hex 24)/" .env
done
rm .env.bak
chmod 600 .env
grep -E 'PASSWORD|SECRET' .env   # check that nothing ends in -dev, apart from AGENT_CLIENT_SECRET and KEYCLOAK_ADMIN_CLIENT_SECRET
```

(`sed -i.bak` works with both GNU and macOS `sed`.)

**`AGENT_CLIENT_SECRET` on the local stack.** The development realm, `infra/keycloak/flow-ea-realm.json`, sets the client's secret to `agent-dev` itself, so the loop above leaves it alone. To change it, start the stack, open the Keycloak admin console at http://localhost:8180, sign in as `admin` with `KEYCLOAK_ADMIN_PASSWORD`, then open the `flow-ea` realm, **Clients**, `flow-ea-agent`, **Credentials**, and regenerate the secret. Put it in `.env` and run `docker compose up -d agent-worker`. The server realm reads the secret from `.env` when it is imported, so a server needs no extra step.

Keep a copy of `.env` somewhere safe and apart from the backups. A backup does not include `CONNECTOR_SECRET_KEY` (see [Back up](/docs/operations/backup/)), and a restore onto a new volume needs the same database passwords.

**Changing a secret later.** Editing `.env` alone is not enough for the values read only at creation. The containers would then sign in with a password the database does not have.

- A database password: change the role's password first, then `.env`, then restart what uses it. For example, for the API's role:

  ```sh
  docker compose exec -T postgres psql -U postgres -d flow_ea -c "ALTER ROLE flow_ea_app PASSWORD '<new>'"
  # set FLOW_EA_APP_PASSWORD=<new> in .env
  docker compose up -d
  ```

  The roles are `postgres`, `keycloak`, `flow_ea_owner`, `flow_ea_app` and `flow_ea_worker`.
- `KEYCLOAK_ADMIN_PASSWORD`: change it in the admin console (master realm, **Users**, `admin`, **Credentials**), and in `.env` so that the commands in this document still work.
- `CONNECTOR_SECRET_KEY`: changing it makes everything it encrypted unreadable. Administrators enter the tokens, AI key and client secrets again in **Settings**, and everyone connects to sources again.
- `AGENT_CLIENT_SECRET`: regenerate it in Keycloak as above, on a server through the admin tunnel, then update `.env` and run `docker compose up -d agent-worker`.

## How saved credentials are encrypted

The API encrypts every credential it keeps for another system before writing it to the database, and decrypts it only when it is about to use it. That covers the LeanIX token, the AI key, sources' client secrets, people's and the organisation's sign-ins to sources (access and refresh tokens), and the PKCE verifier held while someone is signing in. The code is `apps/api/src/connectors/secrets.ts`.

- **Algorithm:** AES-256-GCM, which both encrypts a value and detects any change to it. Each value gets a new random 12-byte IV.
- **Key:** the SHA-256 hash of `CONNECTOR_SECRET_KEY`. Hashing it gives a 256-bit key whatever its length, but it is not a slow key-derivation function, so the value must itself be random: use `openssl rand -hex 24` as above, never a word or phrase.
- **Bound to the organisation:** the organisation's id is authenticated with each value, so a value copied into another organisation's row does not decrypt.
- **Stored as** `v1:<iv>:<tag>:<ciphertext>`, each part in base64, in columns ending `_encrypted`.
- **Who holds the key:** only the API. The agent worker does not have `CONNECTOR_SECRET_KEY`. It asks the API for the credentials a run needs.
- **What it protects against:** someone who has a backup or the database, but not `.env`, cannot read the credentials. Someone who has both can.
- **No rotation:** the `v1` prefix is written but not yet read, and there is no way to re-encrypt with a new key. Changing the key makes every saved value unreadable, as the list above says, and the API answers each use with a request to enter it again.

Share links are not encrypted, because nothing needs to read them back: they are stored as hashes. People's passwords are Keycloak's, not Flow's.

The web app is at http://localhost:8080. All ports are bound to localhost. To serve other people, put a reverse proxy with TLS in front of it, and replace the development realm as described in the README first.

Versions come from `FLOW_EA_VERSION` in `.env`, which sets the image tags (`ghcr.io/flow-ea/flow-ea-api:<version>` and `ghcr.io/flow-ea/flow-ea-web:<version>`). `curl localhost:3000/api/health` reports the version running.

## Published images

`docker compose up -d --build` builds from source. To run published images, log in and pull instead. They are private, so this needs a GitHub token with `read:packages`:

```sh
echo "$TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull migrate api web
docker compose up -d --no-build
```

| Tag | Published by |
| --- | --- |
| `1.2.3`, `latest` | Pushing the tag `v1.2.3` |
| `main`, `sha-<commit>` | Each push to `main` |

The workflow is `.github/workflows/images.yml`. Tests must pass before anything is published, and a pull request builds without publishing. A release needs `FLOW_EA_VERSION` in `docker-compose.yml` and `.env.example` to match its tag, or Compose will ask for a different version from the one you published.

The web container reads `KEYCLOAK_URL` when it starts, and Compose sets it from `KEYCLOAK_PORT`. A value that is not an http or https URL stops the container starting. The API's `OIDC_ISSUER` must name the same address.

## Languages

The interface can be shown in each language the deployment offers, and each person chooses theirs from the top bar. `FLOW_EA_LANGUAGES` lists them, separated by commas, and defaults to `en,fr,pl`. English is always offered, since text missing from another language falls back to it. The web container reads the setting when it starts, and each language needs a translation file at `/usr/share/nginx/html/locales/<tag>.json`. A listed language with no file stops the container starting, and names the file it looked for.

The image holds English, French and Polish. To correct one or add a language without a rebuild, mount a file over the image's own or beside it, and list the language:

```yaml
  web:
    environment:
      FLOW_EA_LANGUAGES: en,fr,pl,de
    volumes:
      - ./locales/de.json:/usr/share/nginx/html/locales/de.json:ro
```

A translation file maps each English text to its translation, as `apps/web/public/locales/fr.json` does, and a counted text has one entry for each plural form the language has, such as `_one`, `_few`, `_many` and `_other` for Polish. Browsers check for a newer file on each visit. The text a file lacks shows in English. A file mounted this way is not checked for missing text, so start from the English file of the same release, and see `npm run translations -w @flow-ea/web` in the repository. Sign-in pages are not translated: an identity provider such as Entra ID shows its own, and Keycloak's stays in English.

## Ready-made metamodels

Administrators see a list of ready-made metamodels under **Settings** > **Metamodel** > **Import and export**, and import one without downloading it (1.26). The API reads them from the open source [flow-ea/flow-models](https://github.com/flow-ea/flow-models) repository on GitHub, at `https://raw.githubusercontent.com/flow-ea/flow-models/main/`. It reads the repository's `index.json`, keeps it for five minutes, and reads a model's file when someone previews it. Only files the index names are read, nothing is sent but the requests themselves, and nothing is imported until an Administrator confirms.

`FLOW_EA_MODELS_URL` changes where they come from:

- A server that cannot reach GitHub, or should not, can serve a copy of the repository's files from anywhere the API can reach over http or https, and set `FLOW_EA_MODELS_URL` to the address of the copy's top folder, the one holding `index.json`. Copying the repository's files to any web server is enough. A copy of your own can hold models of your own, listed in its `index.json` (see the repository's README).
- `FLOW_EA_MODELS_URL=off`, or empty, turns the list off, and Administrators import files as before.

When the library cannot be read, Administrators are told why on the page, and can still import a file. A model written in a newer file format than this version of Flow reads is left out of the list.
