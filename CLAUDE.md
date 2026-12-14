# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Flow is an enterprise architecture modelling tool with no built-in notation: an Administrator defines a metamodel (object, relationship and diagram types, containment rules), and users can only model and draw what it allows. Read `docs/requirements.md` (numbered stories such as 3.8, cited in code comments and test names), `docs/phased-plan.md` (what is built, decisions and known gaps) and the operations pages of the documentation site, `apps/docs/src/content/docs/operations/` (install, backup, restore, upgrade).

## Protecting the main stack

The main Docker stack (project `flow-ea`, http://localhost:8080) holds the user's data.

- Never run `docker compose down -v` on it, or anything else that removes its volumes, without asking. This has already destroyed data once.
- Do browser testing on the separate test stack (`scripts/test-stack.sh`), never on the main one. `npm run test:e2e` and bare `npx playwright test` default to `localhost:8080`, so they target the main stack unless the environment below is set.
- The API tests create and drop their own temporary databases, but by default on the main stack's Postgres server (`127.0.0.1:5433`). Set `TEST_DB_HOST=127.0.0.1:15433` to use the test stack instead.
- To upgrade the main stack: run `scripts/backup.sh`, then `docker compose build api web`, then `docker compose up -d --no-build`. Compare row counts before and after with `docker compose exec -T postgres psql -U postgres -d flow_ea`. The superuser is `postgres`.

## Commands

```sh
npm run dev                # PGlite in-memory database and hot reload at :5173. Keycloak still runs in Docker. Data is lost on every API restart
npm run trial              # the same without API reload, seeded with Acme from trial/acme.json by scripts/trial-seed.mjs
npm run build
npm run typecheck          # also builds @flow-ea/shared. There is no lint script
npm test                   # shared, API and web
npm run test:embedded      # API tests on PGlite, no Docker needed
npm run schema -w @flow-ea/shared  # rewrite apps/docs/public/metamodel.schema.json after changing the metamodel file format
npm run build -w @flow-ea/docs     # the documentation site, failing on a broken link between its pages. npm run dev serves it at :5173/docs/
npm run screenshots -w @flow-ea/docs [-- canvas ...]  # retake its screenshots from a running npm run trial (English, light theme)
npm run dev:agent -w @flow-ea/api  # the agent worker beside npm run dev (reviews against sources)

# A single test (build shared first: the apps import its dist)
npm run build -w @flow-ea/shared
npm test -w @flow-ea/api -- test/exploration.test.ts -t "part of the test name"
npm test -w @flow-ea/web -- src/canvas/canvas.test.ts

# Browser tests against the test stack. `up` rebuilds images, so re-run it after changing code
scripts/test-stack.sh up
export WEB_URL=http://localhost:18080 KEYCLOAK_URL=http://localhost:18180 KAFKA_BROKERS=localhost:29092
npx playwright test announcement canvas connectors docs exploration governance leanix live login members promotion reviews root sso subject -g "part of the test name"
npx playwright test performance
node scripts/smoke.mjs
scripts/test-stack.sh down

scripts/test-stack.sh run  # all of smoke, browser and performance tests from a rebuild
npm run test:scale         # N3 scale measurement (100,000 objects, 500,000 relationships). Needs the test stack
scripts/rehearse.sh [from] [to]  # upgrade, backup and restore rehearsal. Needs images of the older version
```

Development sign-ins are `admin`, `architect`, `viewer` and `outsider`, seeded by `infra/keycloak/flow-ea-realm.json`.

## Architecture

An npm workspace: `packages/shared` (zod schemas and rules, used by both sides), `apps/api` (Fastify and raw SQL through `pg`) and `apps/web` (React, TanStack Query, React Flow).

**Tenancy.** Every organisation route goes through `inOrg` in `apps/api/src/app.ts`, which authenticates, opens a transaction with `withTx` (`db.ts`), sets `app.org_id` and `app.user_id`, and checks the person's roles against `ACCESS` with `hasAccess` (`packages/shared/src/roles.ts`). A member holds one or more roles (10.8), and any one of them is enough. Isolation is enforced by Postgres row-level security, so new tables need policies. See how `003_exploration.sql` does this. The API connects as a restricted role; migrations run as the owner.

**Members and accounts.** Administrators add people from Flow (15.11 to 15.18): the API makes, enables and disables their Keycloak accounts through `accounts.ts`, signed in as the `flow-ea-admin` service account, between transactions and never inside one. A one-time password is shown once and never stored or recorded. Member SQL is in `repo/members.ts`. Only the first organisation can be created unless `FLOW_EA_OPEN_ORG_CREATION` is set, as local and test stacks do and tests do through `startTestApp`. Company sign-in (15.15, 15.16) is a Keycloak identity provider named to the API by `FLOW_EA_SSO_ALIAS`: the `identity_provider` claim tells it from a password, `userIdOf` joins a company sign-in by a non-member through `app.sso_join_organisations(person)`, and `inOrg` and the live socket refuse a password from an organisation's company domains (`mustUseCompanySignIn` in `shared/sso.ts`). Settings SQL is in `repo/sso.ts`. The development realm connects a second realm, `company`, as a stand-in provider, and test tokens ending `|sso` are company sign-ins.

**Archive.** Deleting an object or relationship archives it (`archive_id`, `app.archives`, `model.ts`). The same row-level security policy hides archived rows from every query, so queries need no filter. Only code that means to see them wraps its statements in `withArchived` (`db.ts`), and a metamodel guard against archived items uses `refuseIfArchived`.

**Reset.** An Administrator can empty an organisation (`repo/reset.ts`). A new table with an `org_id` must be emptied by it, either by a cascade from `app.workspaces` or in its list, and a test in `api.test.ts` fails otherwise.

**Writes, history and events.** Every write calls `recordChange` or `recordChanges` (`changes.ts`) in the same transaction, which writes `app.change_log` and, for creations, `app.events`. `worker.ts` publishes committed events to RedPanda from that outbox. The event's route comes from `routeOf(req)`, which reads the `x-flow-ea-route` header (the web client sets it with `{ route: 'canvas' }`). Create and delete routes must reply through `answerCreated` or `noContent`, so that the reply is not sent before the commit.

**Repositories.** All SQL lives in `apps/api/src/repo/`. Every read and write of objects and relationships goes through `repo/model.ts`, including promotion's writes to Live (`writePromotedObject`), so every route meets the same rules. The exception is `repo/imports.ts`, which plans a whole import in memory and writes in bulk within one transaction. It re-implements the model's rules, so a rule added to `model.ts` usually needs adding there too. Imports run as background jobs from a Postgres table.

**Live and promotion.** An organisation can mark one workspace Live and another as its editing workspace (`app.organisations.live_workspace_id`, `editing_workspace_id`). A trigger in `016_live.sql` refuses every write to Live's objects, relationships, diagrams, diagram rows and domains unless the transaction is in `withLiveWrites` (`db.ts`), and the API turns its error into 409 `live_read_only`. So a new route needs nothing to respect Live, and only promotion and purging Live's archive turn writes on. `repo/promotion.ts` marks Live, copies workspaces, works out an initiative's scope and what differs from Live, and promotes. Each editing item names its Live copy in `live_id`, and objects and relationships keep `synced_version`. A new table holding a workspace's content must be copied by `copyContents`, and considered for promotion and the trigger. Ids inside diagram settings are carried across by `remapIds`, so a new setting holding ids needs nothing more.

**Connectors.** `apps/api/src/connectors/` reads other systems, currently LeanIX, and the connection is in `app.connector_settings` with its token encrypted (`secrets.ts`, needing `CONNECTOR_SECRET_KEY`). A read is an import job whose worker calls out between transactions, and never inside one. `mapSnapshot` turns what was read into what the metamodel allows, for both the preview and the import. The test stack runs `e2e/fake-leanix.mjs` in place of LeanIX.

**Model library.** Flow has no built-in metamodels. Administrators pick ready-made ones from flow-ea/flow-models (1.26): `modelLibrary.ts` reads its `index.json` and the files it names from `FLOW_EA_MODELS_URL` (GitHub by default, `off` to turn it off), between transactions, and the web app previews and imports a file through the ordinary metamodel import routes. Tests use copies of two models in `packages/shared/fixtures` (`importModel` in the API and browser test helpers), and the test stack serves them from `e2e/fake-models.mjs`.

**Text and languages.** Everything the web app says goes through `tr('English text', { values })` or, for a sentence holding a link or bold text, `<Trans i18nKey="… <a>…</a> …" components={{ a: <Link /> }} />`, both from `apps/web/src/i18n.tsx`. The English text is the key. Name a value `count` only when the text changes with the number, since each language then needs every plural form. The translations are `apps/web/public/locales/<tag>.json`, fetched at start, and a deployment chooses which are offered with `FLOW_EA_LANGUAGES`. Names from the metamodel, what people enter and the API's messages are shown as they are, and files and exports stay in English. `src/i18n.test.ts` fails on text written straight into a component, or missing from a file.

**Rules shared by both sides.** Metamodel logic belongs in `packages/shared` when both sides need it: `placeableTypeIds` (`diagrams.ts`), `canContain` and `containmentRelationship` (`hierarchy.ts`), `validateAttributes` (`attributes.ts`). The web app uses them to offer choices, and the API enforces them. Subtypes inherit through `lineageOf` and `familyOf`.

**Diagrams.** A diagram changes through batches of ops (`diagramOp` in `shared/diagrams.ts`, applied in `repo/diagrams.ts`). Each batch returns its inverse, which is what undo replays, so undo covers layout and not model changes. `apps/web/src/canvas/useDiagram.ts` applies ops locally first (`ops.ts`), queues them to the server, and reloads if one is refused. In `CanvasPage.tsx`, diagram state is the source of truth and is projected into React Flow nodes by an effect; positions and sizes are saved by `flush` once a drag or resize settles.

**Live editing and share links.** Edits still go over HTTP. `live.ts` keeps a WebSocket per open diagram, and sends it what others saved and their cursors. `withTx` collects notices from `recordChange`, `recordChanges` and `applyOps` and hands them to the hub only after the commit (`noticeAfterCommit`), so a write that goes through those needs nothing more to show live. `useDiagram.ts` keeps the server's confirmed layout apart from its own unconfirmed batches, ordered by the diagram's version. Share links (`repo/sharing.ts`) are read by `inShare` in `app.ts`, which serves only the diagrams a link reaches, so a new share route must check `assertReachable` and must not serve object details. The web app serves them under `/s/<token>` without Keycloak (`SharedApp.tsx`, `shareMode.ts`).

**Containment on the canvas.** Layout while containment is drawn is computed by `containment.ts` in `packages/shared`. Positions and sizes chosen in that view live in `settings.nested`, apart from `diagram_elements`, so switching the display off restores the saved layout. Expanding a card places its children as ordinary elements, and collapsing (`settings.collapsed`) hides them and draws their relationships to the card. Whether one object may hold another comes from the `containment` flag on relationship types. Nesting an object also creates that relationship (`ensureContainmentRelationship` in `model.ts`), asking which if several fit, and taking it out archives it (`takeOutOfParent`). A hierarchy diagram (`hierarchyDiagram.ts`) is drawn from relationships instead: `settings.hierarchy` holds each card's parent on that diagram and replaces the objects' own parents there, so canvas code reads a card's parent through `drawnParentId`.

**Subject diagrams.** An object is the subject of one diagram at most per workspace (a unique index), and a graph diagram draws its subject as a boundary: the subject's own element, nested with its children whether or not containment is drawn. Its children are those joined to it by containment with the subject at the parent end (`subjectChildThrough` in `shared/subject.ts`, `childRowsOf` in `repo/diagrams.ts`). `subjectPlan` works out what to place inside and around it, both when the diagram is created and for Update, and the client sends that as one batch. `remove_object` refuses the subject and its children unless the op is an inverse (`undo: true`). Drilling down goes through `POST …/objects/:id/drill`, which creates the diagram if there is none.

**Connector types.** An object type can be drawn as a connector (`connector` on the type, rules in `shared/connectorTypes.ts`): its objects, such as interfaces, are lines from the object at the provider end to each at the consumer end, keyed by the consumer's relationship. `repo/connectorLines.ts` works the lines out from relationships, `app.diagram_connectors` records which a diagram shows, and the `place_connector` and `remove_connector` ops change them. Lists and analysis also treat the two ends as directly connected, through a derived relationship type whose id is the connector type's own (`relationshipTypeOf`).

**Reviews against sources.** An agent compares objects with other systems through MCP servers an Administrator registers, and proposes findings that people accept (14.5 to 14.25, 15.9). It runs in its own container, `agent-worker` (`agentWorker.ts`, `agent/`), from the API's image: a client of the API signed in as the `flow-ea-agent` Keycloak service account, recognised by its token's client (`isAgent` in `app.ts`), with routes of its own under `/api/agent` (`reviewRoutes.ts`) and no database credentials. Every other route refuses it. It claims runs through security-definer functions only the worker database role may call (`022_reviews.sql`). All SQL is in `repo/reviews.ts`, which resolves what the agent proposes against the metamodel, merges agreeing sources by fingerprint (`fingerprintOf` in `shared/reviews.ts`), and accepts findings through `model.ts` with the route `agent`. `updateObject` closes findings about what it changed. Sources are reached only through `agent/mcp.ts`, which refuses private addresses unless allowed (`agent/net.ts`), and the model only through `agent/ai.ts`. Sources sign in with OAuth (14.26): each person's connection or the organisation's, in `app.source_connections`, through `agent/oauth.ts` (calls out), `repo/sourceSignIn.ts` (SQL) and `sourceSignIn.ts` (between transactions). Only the API reads refresh tokens; the worker asks it for an access token per source. People return from a source's sign-in page to `/connections/callback` under `PUBLIC_URL`. The prompt is built in `agent/prompt.ts`. Tests use `test/fakeMcp.ts`, which is also an OAuth server, and a scripted model; the test stack runs `e2e/fake-mcp.mjs`, whose sign-in page is published on `FAKE_MCP_PORT`, and `e2e/fake-ai.mjs`.

**Governance tasks.** People holding the `governance` role, and nobody else, define tasks that the same worker carries out on objects or on whole diagrams, with sources only if given any (14.27 to 14.33). A run is a `review_runs` row and a finding a `findings` row, both marked `governance`, so a query for reviews must leave those out (`NOT governance`). Findings have no owner and are shared, and applying one needs no role that edits the model. SQL and checks are in `repo/governance.ts`, which shares `applyFinding`, evidence and the trace with `repo/reviews.ts`. Routes are under `…/governance` in `reviewRoutes.ts`, and the prompt is `governancePrompt` in `agent/prompt.ts`. `deleteDiagram` closes a diagram's open findings.

**Documentation.** `apps/docs` is an Astro Starlight site (16.6) for people using and running Flow: the user guide, running Flow and the metamodel file format, one page per topic, with French and Polish under `fr/` and `pl/` beside the English pages, which are the source. The web image builds it into `/docs`, which nginx serves publicly without the app's page as a fallback. Its colours are `TOKENS` from `packages/shared`, mapped onto Starlight's in `Head.astro`. The app's Help opens the page about the screen through `helpTopicFor` in `apps/web/src/help.ts`, and `help.test.ts` fails if a topic it names is not a page and heading there. Developer documents stay in `docs/`.

**Migrations.** Numbered SQL files in `apps/api/migrations`, applied in order by `migrate.ts`, and run by the `migrate` service in Compose. PGlite runs the same files, so they must work on both. `diagramSettings` is a strict zod object stored as JSON: a new setting needs a default rather than a migration.

## Conventions

- Every list of objects or relationships must have the catalogue's filter panel, the tree of object types with their relationship types beneath (`CatalogueTree`), as the rule at the top of `docs/requirements.md` and story 4.10 require. A new list is not done without it.
- When behaviour changes, update the story in `docs/requirements.md`, and record the decision under the phase's notes in `docs/phased-plan.md`. Browser and API test names cite story numbers.
- A change is not done until the documentation site says what it changes, as the rule at the top of `docs/requirements.md` and N20 require. Its pages are in `apps/docs/src/content/docs/`:
  - What people see or do (a screen, a control, a role, a rule they meet): the page about it under `user-guide/`. A new screen also gets a Help topic in `apps/web/src/help.ts`.
  - How Flow is installed, configured, run or recovered (an environment variable, a Compose service, a port, nginx, the Keycloak realms, backup and restore, a connector or the agent worker): the page under `operations/`. A change an existing installation must act on, such as a step by hand, a new secret or a migration that cannot be undone, also gets a note in `operations/upgrade.md`.
  - The metamodel file format: `reference/metamodel-format.md`, and `npm run schema -w @flow-ea/shared`.
  - French and Polish pages under `fr/` and `pl/`, where a page has them, change with the English, using the words of the interface's own translations in `apps/web/public/locales/`. A page without them falls back to English.
  - Link between pages with absolute paths under `/docs/`, which the build checks. Screenshots are English only, taken from the trial's Acme data by `apps/docs/scripts/screenshots.mjs` into `apps/docs/src/assets/screenshots/`: when a screen they show changes, retake them rather than editing images by hand, and add a new one to that script's list.
- After adding or changing interface text, run `npm run translations -w @flow-ea/web`, which adds it to `en.json` and lists what French and Polish lack, then translate those entries, and correct English's `_one` forms by hand.
- `.github/workflows/images.yml` runs typecheck and the shared, web and embedded API tests, then builds and publishes both images to GHCR (private, amd64). Pull requests publish nothing. The web image reads `KEYCLOAK_URL` at container start (`apps/web/40-flow-ea-config.sh` writes `/config.js`), with no address built in.
- `docker-compose.server.yml` is the server stack: no TLS of its own (Nginx Proxy Manager on another machine forwards everything to the web container, whose `nginx.conf` passes `/auth` to Keycloak and refuses its administration), Keycloak in production mode at `/auth`, Watchtower applying `main` nightly. There is no `migrate` service there, because Watchtower replaces single containers, so the API migrates as it starts. Its realm is `infra/keycloak/flow-ea-realm.server.json`, separate from the development one, so a change to one may need making in the other.
- Releases bump `FLOW_EA_VERSION` in `docker-compose.yml` (its default, repeated across services) and in `.env.example`, and the version the documentation's home page (`apps/docs/src/content/docs/index.mdx`) says it covers. Test stacks use `FLOW_EA_TAG_SUFFIX` so that they do not overwrite real image tags.
- In the test stack, `up` rebuilds only `api` and `web`. A new test seeded with its own types avoids changing what other tests rely on, since the Playwright specs share one seeded organisation per file.
