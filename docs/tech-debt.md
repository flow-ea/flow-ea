# Technical debt register

This register lists known weaknesses in the code and its operation that are not bugs in a story, but will cost more the longer they stay. It came from a review of the code base on 2026-11-05, at commit `956d6f3`. `docs/phased-plan.md` keeps product gaps, requirement issues and delivery risks; this file keeps engineering ones.

Each item has a severity (how bad it is when it bites), a likelihood (how soon it will) and a rough size (S to L, as in the phased plan). Close an item by deleting its row and recording the decision under the phase's notes in `docs/phased-plan.md`.

## Summary

| ID | Item | Area | Severity | Likelihood | Size |
| --- | --- | --- | --- | --- | --- |
| TD1 | Hierarchy is stored twice | Model | High | High | M |
| TD2 | Imports re-implement the model's rules | Imports | High | High | M |
| TD3 | A failing import is retried for ever | Imports | High | Medium | S |
| TD4 | Diagram ops assume a single editor | Canvas, API | High | Medium | L |
| TD5 | The canvas save queue can block for ever | Canvas | Medium | Medium | S |
| TD6 | Undo history survives a reload | Canvas | Medium | Medium | S |
| TD7 | The canvas writes to the server from an effect | Canvas | Medium | Medium | M |
| TD8 | `CanvasPage.tsx` is too large | Canvas | Medium | High | M |
| TD9 | Unattended deploys with no rollback | Operations | High | Medium | S |
| TD10 | `withArchived` does not nest | API | Medium | Low | S |
| TD11 | Archived rows still count in constraints | API | Low | Medium | S |
| TD12 | Database rows are untyped | API | Medium | High | M |
| TD13 | No lint | Tooling | Low | High | S |
| TD14 | Every request writes to `app.users` | API | Low | High | S |
| TD15 | Event order is not kept across instances | Events | Low | Low | S |
| TD16 | `applyOps` runs a query per check | API | Low | Medium | M |
| TD17 | Connector types reuse an id across kinds | Model | Medium | Low | M |
| TD18 | Rules held only by convention | API | Medium | Medium | S |
| TD19 | Changing a metamodel type answers raw database rows | API | Medium | Low | S |

## Items

### TD1. Hierarchy is stored twice

**Where:** `app.objects.parent_id`, and containment relationships made by `ensureContainmentRelationship` in `apps/api/src/repo/model.ts`.

**Problem:** Nesting an object sets its parent and also creates a containment relationship. Taking it out of its parent keeps the relationship, by design. So the two records of "what contains what" can disagree, and every feature that reads hierarchy (canvas containment, drill-down, roll-ups, exports, LeanIX `relToParent`) has to choose one. There are about 60 uses of the parent across `repo/` alone. The model has changed three times in four days (migrations 004, 008 and 009), which shows the concept is still settling.

**Effect:** Slow drift between the two, which shows up as views that disagree about the same object.

**Proposal:** Decide which is the truth. Derive the other, or check after each write that the two agree. Do it before promotion to Live (phase 7a) has to carry hierarchy from the editing workspace.

### TD2. Imports re-implement the model's rules

**Where:** `apps/api/src/repo/imports.ts` (`executeImport`, `writeImport`) against `apps/api/src/repo/model.ts`.

**Problem:** To be fast, an import plans everything in memory and writes in bulk, so it repeats the checks `model.ts` makes: attributes, unique values, statuses, parents, containment and cardinality. `CLAUDE.md` says that a rule added to the model "usually needs adding there too", and nothing checks that the two agree.

**Effect:** The first forgotten rule lets imports create data that the interface and API would refuse.

**Proposal:** A parity test that runs the same table of valid and invalid inputs through both the API and an import, and expects the same outcome. Move rules that need no database into `packages/shared` so both paths call one function.

### TD3. A failing import is retried for ever

**Where:** `runNextImport` in `apps/api/src/repo/imports.ts`.

**Problem:** A job marked running whose heartbeat is older than 5 minutes is queued again, and nothing counts the attempts. An upload can be up to 500 MB (`MAX_UPLOAD` in `app.ts`). It is held as text in Postgres, parsed whole in memory, and written in one transaction. An import that runs the process out of memory is queued again and brings it down again after every restart. A dry run of a 495 MiB CSV (about 2.5 million rows) did this at the server stacks' 1,536 MB heap, measured on 2026-11-08. A long synchronous stretch while planning could also hold up the heartbeat timer, so that a second worker starts the same job.

**Effect:** The API restarts over and over until someone deletes the job by hand.

**Proposal:** Add an `attempts` column and fail the job after, say, three tries. Lower the upload limit to what has been measured to work, or stream the parse. Yield to the event loop while planning.

### TD4. Diagram ops assume a single editor

**Where:** `applyOps` in `apps/api/src/repo/diagrams.ts`, and `apps/web/src/canvas/useDiagram.ts`.

**Problem:** A batch of ops carries no diagram version, so when two people edit one diagram, whoever saves last wins. Each undo step is the inverse worked out when that batch was applied, so undoing after someone else has edited can reverse their work.

**Effect:** Lost layout work once teams share diagrams. Realtime editing (N4) will need this fixed first.

**Proposal:** Send the version the client last saw with each batch, and refuse or rebase one that is out of date. Decide this together with the realtime transport (see Architecture gaps in `docs/phased-plan.md`).

### TD5. The canvas save queue can block for ever

**Where:** `post` in `apps/web/src/canvas/useDiagram.ts`.

**Problem:** Every 5xx response is retried, with backoff of up to 8 seconds, for as long as the page is open. A batch that reliably hits a server bug is never given up, so every later change queues behind it. The page then warns before closing, because changes are still pending.

**Effect:** A single server bug makes a diagram impossible to edit until the page is reloaded, and anything changed after the bad batch is lost.

**Proposal:** Retry only network failures and 502, 503 and 504 for long. After a few 500s, treat the batch as refused, reload, and report it.

### TD6. Undo history survives a reload

**Where:** `useDiagram.ts`. A refused batch calls `reload`, but `undoStack` and `redoStack` are kept.

**Problem:** After a reload the inverses may no longer match the diagram, and batches already queued behind the refused one are still sent.

**Proposal:** Clear both stacks, and drop the queued batches, whenever a refusal forces a reload.

### TD7. The canvas writes to the server from an effect

**Where:** The effect that calls `reconcileBoundaries` in `apps/web/src/canvas/CanvasPage.tsx`, which sends silent `move_elements` ops.

**Problem:** A change in state causes a write, which changes state again. That is how render and save loops start, and the effect's dependency list is turned off with an eslint comment. With two editors open on one diagram, both send the same moves.

**Proposal:** Work out ruled membership on the server, when the change that causes it is applied, or at least guard the effect so that it cannot send the same moves twice.

### TD8. `CanvasPage.tsx` is too large

**Where:** `apps/web/src/canvas/CanvasPage.tsx`, 1,146 lines. The `Canvas` function is about 1,050 lines, with 15 `useState`, 8 `useEffect` and 28 `useCallback`. It is the code file changed most often (15 of 38 commits).

**Problem:** The effect that turns diagram state into React Flow nodes decides whether to reuse a node by comparing about a dozen fields by hand. Any new property on a card has to be added to that comparison, or the card will not update.

**Proposal:** Split it into hooks: node projection, edge projection, boundaries, keyboard handling and dialogs. Replace the hand comparison with a memoised node built from its inputs, or a single comparison of the `data` object.

### TD9. Unattended deploys with no rollback

**Where:** `docker-compose.server.yml`: Watchtower applies `main` at 03:00, and the API migrates as it starts.

**Problem:** Migrations only go forward, and pull requests merge to `main` several times a day. A bad merge becomes an outage overnight, and getting back means restoring a backup (`apps/docs/src/content/docs/operations/restore.md`).

**Proposal:** Have Watchtower follow a release tag rather than `main`, and make passing `scripts/rehearse.sh` a condition of tagging. Take a backup before migrating.

### TD10. `withArchived` does not nest

**Where:** `withArchived` in `apps/api/src/db.ts`.

**Problem:** It sets `app.show_archived` for the rest of the transaction, and afterwards clears it rather than restoring the previous value. A nested call hides archived rows again partway through the outer one. Every statement inside also sees archived rows, not just the one that needs to.

**Proposal:** Save the previous value and restore it, or count how deeply the calls nest. Add a test that nests two calls.

### TD11. Archived rows still count in constraints

**Where:** Unique indexes and foreign keys on `app.objects` and `app.relationships`.

**Problem:** Row-level security hides archived rows from queries, but not from constraints. A write can be refused because of an item the person cannot see, with the message "An item with that name already exists". Relationships and unique values were handled (migration 005, `model.ts`). Any new constraint on these tables needs the same care.

**Proposal:** Add to the conventions in `CLAUDE.md` that new unique indexes on these tables must have `WHERE archive_id IS NULL`.

### TD12. Database rows are untyped

**Where:** `Tx.query` in `apps/api/src/db.ts` returns `any[]`, and most repositories turn off `no-explicit-any` for the whole file.

**Problem:** Renaming a column or changing its type in a migration produces no compile error. Mistakes show up only in tests.

**Proposal:** Give the row mappers (`toDiagram`, `toAttribute` and the like) typed row interfaces, and check rows with zod where they enter the code, starting with `model.ts`.

### TD13. No lint

**Where:** The root `package.json` has no lint script, yet the code has `eslint-disable` comments.

**Problem:** The rules of hooks, including the disabled exhaustive-deps checks in `ConnectDialog.tsx`, `LeanixImport.tsx` and `CanvasPage.tsx`, are not checked.

**Proposal:** Add ESLint with `react-hooks` and `@typescript-eslint`, and run it in `.github/workflows/images.yml`.

### TD14. Every request writes to `app.users`

**Where:** `authenticate` in `apps/api/src/app.ts`.

**Problem:** Every authenticated request runs an upsert, outside its transaction, even reads. That adds a write and some WAL to every call, and row contention on busy users.

**Proposal:** Write only when the email or display name has changed, or keep a short cache of known subjects.

### TD15. Event order is not kept across instances

**Where:** `publishBatch` in `apps/api/src/worker.ts`.

**Problem:** Its comment says events are published in order. With several API instances, `FOR UPDATE SKIP LOCKED` lets batches overtake each other. `seq` is also assigned when an event is inserted, not when its transaction commits.

**Proposal:** Say in the event documentation that order is not guaranteed, or publish from one leader. This matters once phase 9 runs more than one API.

### TD16. `applyOps` runs a query per check

**Where:** `applyOps` in `apps/api/src/repo/diagrams.ts`, for example `isPlaced` for each end of each connector line.

**Problem:** A large batch, such as adding many objects with their lines, makes many round trips while holding the diagram's lock.

**Proposal:** Load the diagram's placed objects once per batch and check them in memory. Measure it with `npx playwright test performance` first.

### TD17. Connector types reuse an id across kinds

**Where:** `relationshipTypeOf` in `packages/shared/src/connectorTypes.ts`.

**Problem:** The derived relationship type that joins a connector's two ends takes the id of the connector's object type. `relationshipTypeOf` resolves this correctly, but code that searches `relationshipTypes` directly, or a SQL join on `app.relationship_types`, finds nothing. The feature is one commit old and already reaches 16 files.

**Proposal:** Make it hard to bypass: a test that fails if a relationship type is looked up anywhere other than `relationshipTypeOf`, or a distinct kind of id for derived types.

### TD18. Rules held only by convention

**Where:** `apps/api/src/app.ts` and `apps/api/src/repo/`.

**Problem:** Several rules are written down but not enforced:

- Create and delete routes must reply through `answerCreated` or `noContent`.
- Every write must call `recordChange` or `recordChanges`.
- Reads of archived rows must be inside `withArchived`.
- New tables need row-level security policies.

Only one similar rule is tested: that a reset empties every table with an `org_id`.

**Proposal:** Add catalogue tests like the reset one. For example, every table in schema `app` with an `org_id` has row-level security turned on and a `_tenant` policy.

### TD19. Changing a metamodel type answers raw database rows

**Where:** `updateObjectType`, `updateRelationshipType` and `updateDiagramType` in `apps/api/src/repo/metamodel.ts`.

**Problem:** They answer, and record in the `.updated` and `.deleted` events, the row as Postgres holds it: `plural_name` and `org_id`, where creating a type or reading the metamodel gives `pluralName`. A change to a column then changes the API and the events. The interface documentation (13.9, 18.13) describes it as it is.

**Proposal:** Map the rows as `getMetamodel` does. It breaks any program reading the old names, so do it before API keys (13.1) make the API something others build on, with a note on the Upgrade page.
