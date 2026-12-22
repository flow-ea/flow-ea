# Flow

An enterprise architecture modelling tool with no built-in notation. See `docs/requirements.md`, `docs/architecture.md` and `docs/phased-plan.md`. The documentation for using and running Flow is a site served at `/docs` by every installation, such as http://localhost:8080/docs/, written in `apps/docs`: to install, back up, restore or upgrade Flow, see its Running Flow pages (`apps/docs/src/content/docs/operations/`), and to use it, its user guide. Ready-made metamodels to import are in [flow-ea/flow-models](https://github.com/flow-ea/flow-models).

## Run it

```sh
docker compose up -d --build
```

| What | Where |
| --- | --- |
| Web app | http://localhost:8080 |
| API | http://localhost:3000/api/health |
| Keycloak | http://localhost:8180 |
| Postgres | localhost:5433 |
| RedPanda (Kafka API) | localhost:19092, topic `flow-ea.events` |

All ports are bound to localhost. Passwords default to the development values in `.env.example`, and copying that file to `.env` lets you change them.

## Develop without a database

```sh
npm install
npm run dev
```

The web app is at http://localhost:5173, with hot reload. The API runs an embedded, in-memory Postgres (PGlite) with the same migrations, roles and row-level security as the full stack. Events go to the API's log instead of RedPanda.

**Nothing is kept.** All data is lost whenever the API restarts, which includes every time you save a file in `apps/api`. Docker is still needed for Keycloak, which also keeps nothing here. To stop Keycloak, run `docker compose -f docker-compose.dev.yml down`.

Stop the full stack first with `docker compose stop`, because both use ports 3000 and 8180. If `npm run dev` was started while the full stack was running, Keycloak can then refuse connections. To fix that, run `docker compose -f docker-compose.dev.yml down` and start again. The embedded database is development-only: it has to be requested with `DATABASE_MODE=embedded`, and the API refuses it in production.

## Try it with sample data

**You need:**

- **Node.js and npm.** Use Node.js 24, the version the images are built with.
- **Docker, running.** The trial uses it for one thing, Keycloak, which handles sign-in. `npm run trial` starts Keycloak itself from `docker-compose.dev.yml`, so you don't need to set anything up in Docker. The trial can't run without it, because the API accepts only Keycloak's tokens and the web app signs people in through Keycloak's page. The database and events need no Docker: the database runs in memory inside the API, and events go to its log.
- **A clone of this repository.** The published images are private, so you can't try Flow from them alone.
- **Ports 3000, 5173 and 8180 free.** The full stack uses 3000 and 8180, so stop it first with `docker compose stop`. The test stack uses other ports and can stay running.
- **Internet access**, to install packages, pull the Keycloak image the first time, and read metamodels from the model library.

```sh
npm install
npm run trial
```

This runs the same in-memory setup as `npm run dev`, but without reloading the API on file changes, and fills it with a sample organisation, Acme, from `trial/acme.json`:

- the `enterprise-basics` metamodel, from the copy in `packages/shared/fixtures`, with projects and benefits, whose total value is calculated, a relationship that groups capabilities and two matrix diagram types added
- 30 applications, capabilities, technologies, projects and benefits, the relationships between them, two drawn diagrams and two matrices
- `Live` marked Live, with `Acme editing` as its editing workspace
- `admin` as Administrator, `architect` as Architect and `viewer` as Viewer

Open http://localhost:5173 once the `seed` line reports that Acme was added, and sign in with a development sign-in below. Stop it with Ctrl+C, and stop Keycloak with `docker compose -f docker-compose.dev.yml down`. Acme is added again on every start, so each trial starts from the same data.

The seed works through the API, as people would, and refuses an API that is not on the in-memory database, so it never writes into the full stack.

**Included:** modelling, the catalogue and its lists, diagrams and their editing tools, exploration, the metamodel and its editor, workspaces and the archive, history, imports and exports, share links, live editing between people signed in at once, adding members (Keycloak's accounts are made, but kept only until it stops), and company sign-in through the development realm's stand-in provider. The model library needs internet access, as it reads from GitHub.

**Not included:**

- **The AI features.** Reviews against sources (14.5 to 14.26) and governance tasks (14.27 to 14.33) are carried out by the agent worker, which `npm run trial` does not start. Their pages are there, but no run can start until an AI endpoint is connected in **Settings**, and even then runs stay queued without the worker. To try them, run `npm run dev:agent -w @flow-ea/api` beside the trial, enter an AI endpoint and key in **Settings**, and register MCP servers as sources for reviews. Governance tasks need no sources. All of this is lost when the trial stops, like everything else.
- **Promotion to Live.** `enterprise-basics` has no type that carries change, so there are no initiatives, and changes in `Acme editing` cannot be promoted to Live. Import a metamodel with an initiative type to try it.
- **LeanIX.** The connector is there, but it needs a LeanIX workspace and token of your own.
- **Event publishing.** Events go to the API's log instead of RedPanda.
- **Anything kept.** Everything is held in memory and lost when the trial stops, Keycloak's accounts included. For a stack that keeps its data, see [Run it](#run-it).

## Development sign-ins

The realm in `infra/keycloak/flow-ea-realm.json` seeds `admin`, `architect`, `viewer` and `outsider`, each with the password `<username>-dev`. Roles belong to an organisation, not to these accounts:

1. Sign in as `admin` and create an organisation, which makes that user its Administrator.
2. Have the other users sign in once, then add them by email in Settings.
3. Create a workspace in Settings, and import a metamodel from [flow-ea/flow-models](https://github.com/flow-ea/flow-models) in Metamodel to get started.

This realm is for development only. Before any shared deployment, replace the seeded users and passwords, and turn off direct access grants on the `flow-ea-web` client.

## Test it

```sh
docker compose up -d postgres   # the API tests need a real database, and create and drop their own temporary one
npm install
npm run typecheck
npm test
npm run test:embedded           # the same API tests on the embedded database, with no Docker needed

scripts/test-stack.sh run       # smoke, browser and performance tests on a separate stack with its own ports and data
npm run test:scale              # N3: imports 100,000 objects and 500,000 relationships, then times everything. Needs the test stack
scripts/rehearse.sh             # installs the old version, backs up, upgrades and restores, all on another separate stack
scripts/test-stack.sh down      # removes the test stack and its data
```

None of these touch the data in the main stack, or add to its organisation switcher.

To start again from an empty database, see `apps/docs/src/content/docs/operations/starting-again.md`. Take a backup first, because `docker compose down -v` deletes all data in the stack.

## Layout

| Path | Purpose |
| --- | --- |
| `packages/shared` | Metamodel schemas, attribute validation and roles, used by both the API and the web app |
| `apps/api` | Fastify API, SQL migrations, and the publisher that sends outbox events to RedPanda. `apps/api/spec` describes the API and events, and generates the OpenAPI and AsyncAPI documents served at `/docs/openapi.json` and `/docs/asyncapi.json` |
| `apps/web` | React web app |
| `apps/docs` | The documentation site (Astro Starlight), served by the web container at `/docs`. `npm run dev` serves it at http://localhost:5173/docs/ |
| `infra` | Postgres roles and the Keycloak realm |
| `docker-compose.server.yml`, `scripts/setup-server.sh` | Running on a server. See `apps/docs/src/content/docs/operations/server.md` |
| `docker-compose.lightsail.yml` | The same on one AWS Lightsail instance, with Nginx Proxy Manager included. See `apps/docs/src/content/docs/operations/lightsail.md` |
| `.github/workflows/images.yml` | Tests, then builds and publishes the images to GHCR. See `apps/docs/src/content/docs/operations/install.md` |
| `scripts/smoke.mjs` | Checks against a running stack |
| `scripts/test-stack.sh` | A separate stack for browser tests |
| `scripts/backup.sh`, `scripts/restore.sh` | See `apps/docs/src/content/docs/operations/backup.md` and `restore.md` |
| `scripts/rehearse.sh` | Rehearses an upgrade, backup and restore |
| `scripts/scale.ts` | Measures the N3 scale target |

## Licence

Flow is licensed under the [Apache License 2.0](LICENSE). To report a security problem, see [SECURITY.md](SECURITY.md).
