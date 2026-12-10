# Flow

An enterprise architecture modelling tool with no built-in notation. See `docs/requirements.md`, `docs/architecture.md` and `docs/phased-plan.md`. To install, back up, restore or upgrade it, see `docs/operations.md`. To use it, see `docs/user-manual.md`. Ready-made metamodels to import are in [flow-ea/flow-models](https://github.com/flow-ea/flow-models).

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

To start again from an empty database, see `docs/operations.md`. Take a backup first, because `docker compose down -v` deletes all data in the stack.

## Layout

| Path | Purpose |
| --- | --- |
| `packages/shared` | Metamodel schemas, attribute validation and roles, used by both the API and the web app |
| `apps/api` | Fastify API, SQL migrations, and the publisher that sends outbox events to RedPanda |
| `apps/web` | React web app |
| `infra` | Postgres roles and the Keycloak realm |
| `docker-compose.server.yml`, `scripts/setup-server.sh` | Running on a server. See `docs/operations.md` |
| `docker-compose.lightsail.yml` | The same on one AWS Lightsail instance, with Nginx Proxy Manager included. See `docs/operations.md` |
| `.github/workflows/images.yml` | Tests, then builds and publishes the images to GHCR. See `docs/operations.md` |
| `scripts/smoke.mjs` | Checks against a running stack |
| `scripts/test-stack.sh` | A separate stack for browser tests |
| `scripts/backup.sh`, `scripts/restore.sh` | See `docs/operations.md` |
| `scripts/rehearse.sh` | Rehearses an upgrade, backup and restore |
| `scripts/scale.ts` | Measures the N3 scale target |

## Licence

Flow is licensed under the [Apache License 2.0](LICENSE). To report a security problem, see [SECURITY.md](SECURITY.md).
