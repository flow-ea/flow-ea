# Technical debt register

This register lists known weaknesses in the code and its operation that are not bugs in a story, but will cost more the longer they stay. It came from a review of the code base on 2026-11-05, at commit `956d6f3`, and was reviewed again on 2026-12-19 at version 0.3.3, commit `2294f89`. `docs/phased-plan.md` keeps product gaps, requirement issues and delivery risks; this file keeps engineering ones.

Each item has a severity (how bad it is when it bites), a likelihood (how soon it will) and a rough size (S to L, as in the phased plan). Close an item by deleting its row and recording the decision under the phase's notes in `docs/phased-plan.md`. Numbers are not reused.

## Summary

| ID | Item | Area | Severity | Likelihood | Size |
| --- | --- | --- | --- | --- | --- |
| TD1 | Hierarchy is stored twice, and read three ways | Model | High | High | M |
| TD2 | Imports re-implement the model's rules | Imports | High | High | M |
| TD3 | A failing import is retried for ever | Imports | High | Medium | S |
| TD5 | The canvas save queue can block for ever | Canvas | Medium | Medium | S |
| TD6 | Undo history survives a reload | Canvas | Medium | Medium | S |
| TD7 | The canvas writes to the server from an effect | Canvas | Medium | High | M |
| TD8 | `CanvasPage.tsx` is too large | Canvas | Medium | High | M |
| TD9 | Unattended deploys with no rollback | Operations | High | Medium | S |
| TD10 | Transaction settings such as `withArchived` do not nest | API | Medium | Low | S |
| TD11 | Archived rows still count in constraints | API | Low | Medium | S |
| TD12 | Database rows are untyped | API | Medium | High | M |
| TD13 | No lint | Tooling | Low | High | S |
| TD14 | Every request writes to `app.users` | API | Low | High | S |
| TD15 | Event order is not kept across instances | Events | Low | Low | S |
| TD16 | `applyOps` runs a query per check | API | Low | Medium | M |
| TD17 | Connector types reuse an id across kinds | Model | Medium | Low | M |
| TD18 | Rules held only by convention | API | Medium | Medium | S |
| TD19 | Changing a metamodel type answers raw database rows | API | Medium | Low | S |
| TD20 | Containment-view layout is saved as whole settings | Canvas, API | Medium | Medium | M |
| TD21 | Live editing assumes one API process | Live, Operations | Medium | Low | M |
| TD22 | Repositories past 1,000 lines | API | Low | Medium | M |

## Changes in the review of 2026-12-19

**Resolved**

- TD4 (diagram ops assume a single editor). Live editing (phase 5a) made the server the order of record: every batch raises the diagram's version, the browser keeps the confirmed layout apart from its own unconfirmed batches and draws one on the other, and a gap in versions waits briefly and then reloads. Undo covers only one's own changes and drops a move of a card someone else has since moved. That the later of two moves wins was decided with the product owner on 2026-11-06, and is recorded in the phase 5a notes. What remains, boundaries and nested positions being saved as whole settings, is TD20.

**New**

- TD20, TD21 and TD22, below.
- Widened: TD1 now has a third reader, matrices (3.42), and promotion carries any disagreement into Live. TD10's pattern was copied into `withLiveWrites` and `withModelWrites`. TD11 has two new unique indexes to check. TD14 now also looks up company sign-in organisations on every request. TD18 has more unchecked conventions.

**Still open, and worse**

- TD7 went from Medium to High likelihood, since live editing means two editors on one diagram is now normal.
- TD8 grew from 1,146 to 1,668 lines.
- TD13: `eslint-disable` comments are in 28 files, 24 of them in `CanvasPage.tsx`.

**Still open, unchanged:** TD2, TD3, TD5, TD6, TD9, TD12, TD15, TD16, TD17 and TD19. None has been started.

## Items

### TD1. Hierarchy is stored twice, and read three ways

**Where:** `app.objects.parent_id`, and containment relationships made by `ensureContainmentRelationship` in `apps/api/src/repo/model.ts`.

**Problem:** Nesting an object sets its parent and also creates a containment relationship. Since subject diagrams, taking it out of its parent archives the relationship (`takeOutOfParent`), but an import that clears a parent, a relationship created or archived directly, or older data can still leave the two disagreeing. Features that read hierarchy choose different sources: canvas containment and drill-down read the parent (about 50 uses of `parent_id` across `repo/`), while hierarchy diagrams (`hierarchyDiagram.ts`, with each card's parent kept per diagram in `settings.hierarchy`) and matrix roll-ups (`repo/matrix.ts`, `matrixForest` in `shared/matrix.ts`) read relationships. Promotion (phase 7a) copies the parent and the containment relationships in scope as they stand, so it carries any disagreement into Live. The phase 7a notes record that this was not closed first, against the plan's advice.

**Effect:** Slow drift between the two, which shows up as views that disagree about the same object, now including a matrix and a canvas of the same estate.

**Proposal:** Decide which is the truth. Derive the other, or check after each write that the two agree. A first step is a check, runnable by an Administrator or in a test, that lists objects whose parent has no matching containment relationship and the reverse.

### TD2. Imports re-implement the model's rules

**Where:** `apps/api/src/repo/imports.ts` (`executeImport`, `writeImport`) against `apps/api/src/repo/model.ts`.

**Problem:** To be fast, an import plans everything in memory and writes in bulk, so it repeats the checks `model.ts` makes: attributes, unique values, statuses, parents, containment and cardinality. `CLAUDE.md` says that a rule added to the model "usually needs adding there too", and nothing checks that the two agree. Since the first review the model gained rules that each had to be considered for imports by hand: initiatives only in the editing workspace, archiving containment when a parent is cleared, the root type and its switched-off ends (1.24), connector types and the read-only model (15.19, which imports deliberately bypass through `withModelWrites`). Promotion writes through `model.ts`, so it is not a third copy.

**Effect:** The first forgotten rule lets imports create data that the interface and API would refuse.

**Proposal:** A parity test that runs the same table of valid and invalid inputs through both the API and an import, and expects the same outcome. Move rules that need no database into `packages/shared` so both paths call one function.

### TD3. A failing import is retried for ever

**Where:** `runNextImport` in `apps/api/src/repo/imports.ts`.

**Problem:** A job marked running whose heartbeat is older than 5 minutes is queued again, and nothing counts the attempts. An upload can be up to 500 MB (`MAX_UPLOAD` in `app.ts`). It is held as text in Postgres, parsed whole in memory, and written in one transaction. An import that runs the process out of memory is queued again and brings it down again after every restart. A dry run of a 495 MiB CSV (about 2.5 million rows) did this at the server stacks' 1,536 MB heap, measured on 2026-11-08. A long synchronous stretch while planning could also hold up the heartbeat timer, so that a second worker starts the same job. LeanIX reads (`readLeanix`) run as the same kind of job and share the problem.

**Effect:** The API restarts over and over until someone deletes the job by hand.

**Proposal:** Add an `attempts` column and fail the job after, say, three tries. Lower the upload limit to what has been measured to work, or stream the parse. Yield to the event loop while planning.

### TD5. The canvas save queue can block for ever

**Where:** `post` in `apps/web/src/canvas/useDiagram.ts`.

**Problem:** Every 5xx response, and every network failure, is retried with backoff of up to 8 seconds for as long as the page is open. A batch that reliably hits a server bug is never given up, so every later change queues behind it. The page then warns before closing, because changes are still pending.

**Effect:** A single server bug makes a diagram impossible to edit until the page is reloaded, and anything changed after the bad batch is lost.

**Proposal:** Retry only network failures and 502, 503 and 504 for long. After a few 500s, treat the batch as refused, reload, and report it.

### TD6. Undo history survives a reload

**Where:** `useDiagram.ts`. A refused batch is dropped from the unconfirmed batches and `load` runs again, but `undoStack` and `redoStack` are kept. A reload after a version gap or a change elsewhere keeps them too.

**Problem:** After a reload the inverses may no longer match the diagram, and batches already queued behind the refused one are still sent. Live editing trims undo of moves someone else has since made, but not of anything else they changed.

**Proposal:** Clear both stacks, and drop the queued batches, whenever a refusal forces a reload.

### TD7. The canvas writes to the server from an effect

**Where:** The effect that calls `reconcileBoundaries` in `apps/web/src/canvas/CanvasPage.tsx`, which sends silent `move_elements` ops.

**Problem:** A change in state causes a write, which changes state again. That is how render and save loops start, and the effect's dependency list is turned off with an eslint comment. Every editor who has the diagram open runs the effect, so with live editing each of them sends the same moves whenever membership changes.

**Proposal:** Work out ruled membership on the server, when the change that causes it is applied, or at least guard the effect so that it cannot send the same moves twice.

### TD8. `CanvasPage.tsx` is too large

**Where:** `apps/web/src/canvas/CanvasPage.tsx`, 1,668 lines, up from 1,146. The `Canvas` function is about 1,570 lines, with 18 `useState`, 8 `useEffect` and 45 `useCallback`, and 24 `eslint-disable-line react-hooks/exhaustive-deps` comments. Some dialogs have moved out (`CanvasDialogs.tsx`, `Views.tsx`), but faster than it has grown.

**Problem:** The effect that turns diagram state into React Flow nodes decides whether to reuse a node by comparing fields by hand, and its dependency list now has 20 entries. Any new property on a card, such as the attributes a card shows (3.41), has to be added there, or the card will not update.

**Proposal:** Split it into hooks: node projection, edge projection, boundaries, keyboard handling and dialogs. Replace the hand comparison with a memoised node built from its inputs, or a single comparison of the `data` object.

### TD9. Unattended deploys with no rollback

**Where:** `docker-compose.server.yml`: Watchtower applies `FLOW_EA_VERSION`, which defaults to `main`, at 03:00, and the API migrates as it starts.

**Problem:** Migrations only go forward, and pull requests merge to `main` several times a day. A bad merge becomes an outage overnight. The server page (`operations/server.md`) now says how to go back, by setting `FLOW_EA_VERSION` to an earlier `sha-<commit>` tag and restoring a backup, but that is by hand, after the outage.

**Proposal:** Default the server stack to a release tag rather than `main`, and make passing `scripts/rehearse.sh` a condition of tagging. Take a backup before migrating.

### TD10. Transaction settings such as `withArchived` do not nest

**Where:** `withArchived`, `withLiveWrites` and `withModelWrites` in `apps/api/src/db.ts`.

**Problem:** Each sets a setting (`app.show_archived`, `app.live_write`, `app.model_write`) for the rest of the transaction, and afterwards clears it rather than restoring the previous value. A nested call turns the guard back on partway through the outer one. Promotion, purging, deleting a workspace and resetting use more than one of them, so nesting is likely as these grow. Every statement inside `withArchived` also sees archived rows, not just the one that needs to.

**Proposal:** One helper that saves the previous value and restores it, used by all three. Add a test that nests two calls.

### TD11. Archived rows still count in constraints

**Where:** Unique indexes and foreign keys on `app.objects` and `app.relationships`.

**Problem:** Row-level security hides archived rows from queries, but not from constraints. A write can be refused because of an item the person cannot see, with the message "An item with that name already exists". Relationships and unique values were handled (migration 005, `model.ts`). Migration 016 added `objects_live_idx` and `relationships_live_idx` on `(workspace_id, live_id)` without `archive_id IS NULL`; whether an archived editing copy can block a new one with the same Live id has not been checked.

**Proposal:** Check the two Live indexes. Add to the conventions in `CLAUDE.md` that new unique indexes on these tables must have `WHERE archive_id IS NULL`, or say why not.

### TD12. Database rows are untyped

**Where:** `Tx.query` in `apps/api/src/db.ts` returns `any[]`, and 13 of the 23 repositories turn off `no-explicit-any` for the whole file.

**Problem:** Renaming a column or changing its type in a migration produces no compile error. Mistakes show up only in tests. TD19 is one result.

**Proposal:** Give the row mappers (`toDiagram`, `toAttribute` and the like) typed row interfaces, and check rows with zod where they enter the code, starting with `model.ts`.

### TD13. No lint

**Where:** The root `package.json` has no lint script, yet 28 source files have `eslint-disable` comments.

**Problem:** The rules of hooks, including the 24 disabled exhaustive-deps checks in `CanvasPage.tsx`, are not checked. The comments cannot be checked either, so nothing shows one that is no longer needed.

**Proposal:** Add ESLint with `react-hooks` and `@typescript-eslint`, and run it in `.github/workflows/images.yml`.

### TD14. Every request writes to `app.users`

**Where:** `userIdOf` in `apps/api/src/app.ts`, called by `authenticate`.

**Problem:** Every authenticated request runs an upsert, outside its transaction, even reads. That adds a write and some WAL to every call, and row contention on busy users. A company sign-in (15.15) also calls `app.sso_join_organisations` on every request, and opens a transaction per organisation it may join.

**Proposal:** Write only when the email or display name has changed, or keep a short cache of known subjects. Join through company sign-in once per token rather than per request.

### TD15. Event order is not kept across instances

**Where:** `publishBatch` in `apps/api/src/worker.ts`.

**Problem:** Its comment says events are published in order. With several API instances, `FOR UPDATE SKIP LOCKED` lets batches overtake each other. `seq` is also assigned when an event is inserted, not when its transaction commits. The event reference (`reference/events.mdx`) says nothing about order either way.

**Proposal:** Say in the event reference that order is not guaranteed, or publish from one leader. This matters once phase 9 runs more than one API. See TD21.

### TD16. `applyOps` runs a query per check

**Where:** `applyOps` in `apps/api/src/repo/diagrams.ts`, for example `isPlaced` for each end of each connector line.

**Problem:** A large batch, such as adding many objects with their lines, or a subject diagram's Update (`subjectPlan`), makes many round trips while holding the diagram's lock.

**Proposal:** Load the diagram's placed objects once per batch and check them in memory. Measure it with `npx playwright test performance` first.

### TD17. Connector types reuse an id across kinds

**Where:** `relationshipTypeOf` in `packages/shared/src/connectorTypes.ts`.

**Problem:** The derived relationship type that joins a connector's two ends takes the id of the connector's object type. `relationshipTypeOf` resolves this correctly, but code that searches `relationshipTypes` directly, or a SQL join on `app.relationship_types`, finds nothing. Matrices (3.14) now list derived types beside stored ones (`derivedRelationshipTypes` in `repo/matrix.ts`), another place that has to know.

**Proposal:** Make it hard to bypass: a test that fails if a relationship type is looked up anywhere other than `relationshipTypeOf`, or a distinct kind of id for derived types.

### TD18. Rules held only by convention

**Where:** `apps/api/src/app.ts` and `apps/api/src/repo/`.

**Problem:** Several rules are written down in `CLAUDE.md` but not enforced:

- Create and delete routes must reply through `answerCreated` or `noContent`.
- Every write must call `recordChange` or `recordChanges`.
- Reads of archived rows must be inside `withArchived`.
- New tables need row-level security policies.
- Calls to other systems (Keycloak in `accounts.ts`, LeanIX, the model library, source sign-in) happen between transactions, never inside one.
- A query for reviews must leave out governance runs and findings (`NOT governance`).
- A new table holding a workspace's content must be copied by `copyContents`.

Two similar rules are tested: that a reset empties every table with an `org_id`, and that every route and event is described (`interface.test.ts`).

**Proposal:** Add catalogue tests like the reset one. For example, every table in schema `app` with an `org_id` has row-level security turned on and a `_tenant` policy, and every table with a `workspace_id` is named by `copyContents` or in a list of exceptions.

### TD19. Changing a metamodel type answers raw database rows

**Where:** `updateObjectType`, `updateRelationshipType` and `updateDiagramType` in `apps/api/src/repo/metamodel.ts`.

**Problem:** They answer, and record in the `.updated` and `.deleted` events, the row as Postgres holds it (`RETURNING *`): `plural_name` and `org_id`, where creating a type or reading the metamodel gives `pluralName`. A change to a column then changes the API and the events. The interface documentation (13.9, 18.13) describes it as it is.

**Proposal:** Map the rows as `getMetamodel` does. It breaks any program reading the old names, so do it before API keys (13.1) make the API something others build on, with a note on the Upgrade page.

### TD20. Containment-view layout is saved as whole settings

**Where:** `settings.boundaries` and `settings.nested` on a diagram, changed by ops in `apps/api/src/repo/diagrams.ts`.

**Problem:** Cards are stored per element, so two people moving different cards both keep their moves. Boundaries, and positions and sizes chosen while containment is drawn, are kept inside the diagram's settings and saved whole, so two people moving different boundaries or nested cards at the same moment can lose one of the moves. The phase 5a notes record this as a known gap.

**Effect:** Lost layout work in the views most often used for capability maps, now that several people edit at once.

**Proposal:** Ops that change one boundary or one nested element, merged into the settings on the server, as `move_elements` does for cards.

### TD21. Live editing assumes one API process

**Where:** `noticeAfterCommit` in `apps/api/src/db.ts` and the socket hub in `apps/api/src/live.ts`.

**Problem:** Committed changes reach the sockets in memory, so a person connected to one API process does not see changes saved through another. The Docker release runs one API, so this does not bite yet, but it joins TD15 and the import worker's heartbeat (TD3) as things that break when phase 9 runs more than one.

**Proposal:** Pass notices between processes, such as by Postgres `LISTEN`/`NOTIFY`, before running a second API. Until then, say in the operations pages that the API must not be scaled out.

### TD22. Repositories past 1,000 lines

**Where:** `apps/api/src/repo/reviews.ts` (1,252 lines), `diagrams.ts` (1,046), `model.ts` (1,034) and `promotion.ts` (1,025), with `app.ts` (980) and `metamodel.ts` (944) close behind.

**Problem:** These hold the rules everything else depends on, and each mixes several concerns: `model.ts` holds objects, relationships, containment and promotion's writes, and `reviews.ts` holds runs, findings, evidence and applying them, shared with governance. Large files make it harder to see that a rule is applied everywhere, which is how TD1 and TD2 arise.

**Proposal:** Split by concern when next changing one, for example containment out of `model.ts` and findings out of `reviews.ts`, without changing behaviour. Not worth a change of its own.
