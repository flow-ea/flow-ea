# Flow: phased implementation plan

This plan sequences `docs/requirements.md` against the components in `docs/architecture.md`. Every story and non-functional requirement is assigned to exactly one phase, the one where it is first delivered in full. Sizes are relative (S to XL) because team size is not yet known, so the plan gives no dates.

## Progress

| Phase | Status | Still open |
| --- | --- | --- |
| 0 | Partly done, covering what phase 1 needs | CI, metrics and tracing (part of N16), two of the three spikes (the third, draft storage, was dropped), TLS and encryption at rest (part of N6), and billing, integration and API key settings (part of 8.1) |
| 1 | Done | None for this phase. See the notes under Phase 1 and [Coupling](#coupling) |
| 2 | Done, with the gaps in its notes | Firefox, Safari, Edge and touch are not yet tested (part of N11) |
| 3 | Done, with the gaps in its notes | N10 still needs a usability test with real people. Parts of 2.11, 4.2, 4.8, 8.7, 3.11 and 12.1 extend as tags, owners, scenarios and conformance rules arrive. Connectors (1.20, 1.21, 2.18, 3.24 to 3.27) still need trying with real people. 18.11 (change, archive and deletion events) has defaults to confirm |
| 5a | Built, with the gaps in its notes | Trying with real people on the server stack, behind Nginx Proxy Manager. Matrix and catalogue views do not update live |
| 7a | Built, with the gaps in its notes | Measuring marking Live and promotion at N3 scale (part of the exit). TD1 and TD2 were not closed first |
| 6 | Partly done: the API and events are documented (13.9, 18.13, N14, N21) | API keys and quotas (13.1), and the MCP server (13.3, 13.4). 13.2 works through the documented API with a Keycloak client's token, and waits for keys |
| Next: Root type | Built, with the gaps in its notes | Trying with real people. The defaults listed under the phase are still to confirm |
| Next: Subject diagrams | Built, with the gaps in its notes | Trying with real people. Imports that clear or change a parent keep the old containment relationship. The defaults listed under the phase are still to confirm |
| Next: Joining | Stages 1 and 3 built, with the gaps in their notes | Stage 2. Trying stage 3 with a real Entra ID. Trying stage 1 on the server, whose Keycloak needs the `flow-ea-admin` client added by hand. The defaults listed under the phase are still to confirm |
| Next: Governance tasks | Built, with the gaps in its notes | Trying with a real model, and evaluating the built-in templates. The defaults listed under the phase are still to confirm |
| Next: Matrices | Steps 1 and 3 built | Steps 2 and 4 to 6, listed as actions under the phase. New stories are needed for most of them |
| Next: External database | Planned | Everything, listed as actions under the phase. Its story is still to write |
| Next: Calculations | Step 1 and conditions (1.32) built, with the gaps in their notes | Steps 2 to 5, listed as actions under the phase. Trying step 1 with real people |
| Later: Reviews against sources | Built, with the gaps in its notes | Trying with real sources (GitHub, Confluence, ServiceNow) and a real model, and the evaluations of the built-in templates. The health overview (4.9) waits for phase 5b, and a catalogue filter for open findings is not built |
| Later: Internationalisation | Built, with the gaps in its notes | A native speaker's reading of the French and Polish text. Server messages stay in English, by decision |

## Summary

| Phase | Name | Outcome | Size | Milestone |
| --- | --- | --- | --- | --- |
| 0 | Foundations | A signed-in user reaches an empty workspace on a deployed stack | M | |
| 1 | Metamodel and model core | Types are defined, and objects and relationships are created against them, with history and events | L | |
| 2 | Canvas diagramming | Valid diagrams can be drawn on a full-screen canvas | XL | Internal demo |
| 3 | Exploration and real data | A real estate can be imported, navigated and analysed | XL | Design-partner pilot |
| 4 | Visual analysis | Diagrams are tagged, overlaid and coloured by meaning | M | |
| 5a | Live editing and sharing | Several people edit one diagram at once, and share links show it to people without a seat | M | |
| 5b | Collaboration | Teams comment, own and lock their objects, check data quality and share catalogues | M | Limited beta |
| 6 | API and MCP | A documented REST API with keys, and an MCP server, open the tool to other systems | M | |
| 7a | Live and initiatives | Live changes only by promoting initiatives from its editing workspace | L | |
| 7b | Metamodel change | Destructive metamodel changes are previewed and existing data migrated | M | |
| 7c | Versions and decisions | Versions of the model and metamodel can be compared and reverted, and decisions recorded | M | |
| 8 | Enterprise and AI | SSO, audit and AI are in place, and the Docker release is ready for general use | M | Docker general release |
| 9 | SaaS hosting (deferred) | Plans, billing and hosted operation are added when SaaS is taken up | L | SaaS launch |
| Next | Subject diagrams | A diagram with a subject draws it as a C4-style boundary, with its children inside and its neighbours outside, and drilling down goes to the one diagram each object has | M | |
| Next | Root type | Attributes, statuses and relationship types defined once on a root type reach every type, which can switch base items off | M | |
| Next | Joining | Administrators add people with a one-time password, then by email, or, on an instance set up for it, people join through the company's SSO, never both. Administrators can remove them | M | |
| Next | Governance tasks | People holding a governance role have an AI check objects and diagrams, and apply or delete what it finds | M | |
| Next | Matrices | A matrix can be narrowed like the catalogue, says what each cell means, and is edited, shared and exported like any other diagram | M | |
| Next | Calculations | Objects show values worked out from what they are related to, such as the total value of the benefits an initiative delivers, as an Administrator defines them | L |  |
| Later | Scenarios | Scenarios can be authored and presented on diagrams, if they are still wanted | L | |
| Later | Integrations | Webhooks, source-of-record sync, the model query builder and summary exports | L | |
| Later | Internationalisation | The interface can be used in English, French or Polish, chosen per person | M | |
| Later | Reviews against sources | An agent checks objects against Git, Confluence, ServiceNow or any other MCP source, and people accept or reject what it finds | L | |

```mermaid
flowchart LR
  P0[0 Foundations] --> P1[1 Core] --> P2[2 Canvas] --> P3[3 Exploration]
  P3 --> P4[4 Visual analysis]
  P3 --> P5a[5a Live editing and sharing]
  P3 --> P5b[5b Collaboration]
  P3 --> P6[6 API and MCP]
  P3 --> P7a[7a Live and initiatives]
  P5a --> P7a
  P3 --> P7b[7b Metamodel change]
  P7a --> P7c[7c Versions and decisions]
  P7b --> P7c
  P4 --> P8[8 Enterprise and AI]
  P5a --> P8
  P5b --> P8
  P6 --> P8
  P7c --> P8
  P8 -.-> P9[9 SaaS hosting]
  P9 -.-> PL[Later: Scenarios]
  P9 -.-> PLI[Later: Integrations]
  P9 -.-> PLL[Later: Internationalisation]
  P5b --> PLR[Later: Reviews against sources]
  P8 --> PLR
  P3 --> PSD[Next: Subject diagrams]
  P7a --> PSD
  PLR --> PGT[Next: Governance tasks]
```

Phases 4, 5a, 5b, 6 and 7b can run in parallel if the team is large enough, and 7a needs only 3 and 5a. Phase 4 previously came before phase 7 and now goes to phase 8 directly, since 7 was split on 2026-11-12 (see Phase 7). Docker is the delivery format through phase 8, and phase 9 is not scheduled until SaaS hosting is taken up. Scenarios, the rest of the integrations, internationalisation and reviews against sources are in Later phases, after all the others: whether scenarios are wanted is not yet settled, and the integrations were cut from phase 6 to keep it small.

## Sequencing principles

Four decisions are expensive to retrofit, so they are built early even though the features that rely on them arrive later.

1. **One change log.** Every write records its actor, time, and before and after state in the same transaction. History (2.14), auditability (N15), events (section 18), webhooks (13.5), audit logs (15.2) and the initiative change list (9.3) all read from it. Building them separately would mean five sources that disagree.
2. **Promotion-ready model layer.** Initiatives (9.1 to 9.5, 9.11 to 9.13) ship in phase 7a. Live and its editing workspace are ordinary workspaces, so model rows are stored as they are today, but promotion must match each item in the editing workspace to its copy in Live. All model queries go through one layer from phase 1, which is where that match belongs. (Until 2026-11-10 this was about storing drafts as forks, which initiatives replaced.)
3. **Model and diagram stay separate.** Objects and relationships live in the model. Diagrams hold only placements and layout (2.4, 2.12, 3.12). Diagram types also name a renderer (graph, matrix or catalogue) from the start, because ReactFlow only covers the graph case (3.14, 3.15).
4. **Edits are operations.** Canvas changes are sent as small server-validated operations from phase 2. Autosave (N12) and undo (16.2) use them straight away, and live collaboration (N4) in phase 5a adds broadcast without a rewrite.

Plan limits follow the same logic. All feature gates go through one entitlement check from phase 0, which allows everything until plans arrive in phase 9.

## Phase 0: Foundations

**Stories:** 8.1, 8.2, 8.6, 10.8, N6, N7, N16

**Scope**
- Docker Compose stack with Keycloak, Postgres (separate schemas for Keycloak and the application), RedPanda, a Node and TypeScript API, and a React shell. Migrations and CI are included.
- Organisations, workspaces and the four roles, with a role check on every API call. Tenant isolation is enforced in the database, for example by row-level security.
- Logging, metrics and tracing on all services.
- 8.1 starts with name and users, and gains its other settings as later phases deliver them.
- SAML (part of N7) is delivered with 15.1 in phase 8.

**Spikes and decisions**
- A short check of ReactFlow performance with 200 and 500 styled cards against N1, before phase 2 is committed.
- Draft storage: row versioning per draft compared with copy-on-write forks. Dropped on 2026-11-10, when initiatives promoted between two ordinary workspaces replaced drafts.
- Graph queries at N3 scale (100,000 objects, 500,000 relationships), using attributes in JSONB and bounded recursive queries.

**Exit:** a user signs in through Keycloak, switches workspace and is refused an action their role forbids, on a stack built by CI. Spike results are written up.

## Phase 1: Metamodel and model core

**Stories:** 1.1, 1.2, 1.3, 1.4, 1.5, 1.8, 1.9, 1.15, 1.16, 1.17, 2.1, 2.2, 2.3, 2.4, 2.7, 2.14, 18.1, 18.2, 18.3, 18.5, 18.6, 18.7, 18.8, 18.9, N13, N15

**Scope**
- Admin screens for types, attributes, relationship types, statuses and diagram types.
- Forms and validation generated from the metamodel, shared by the UI and the API.
- The change log, plus a transactional outbox that a worker publishes to RedPanda, so events go out only after commit (18.7).
- A JSON and YAML metamodel schema (1.15, 1.16), which also gives every later phase seed data.

**Interim guard:** until 1.12 and 1.13 arrive in phase 7b, destructive changes to a type that is in use are refused.

**Notes from the build**
- Events reach RedPanda on the `flow-ea.events` topic, keyed by organisation. Delivery is at least once, so consumers should discard repeats by event ID.
- Events cover creations only, as section 18 specified then. Updates and deletions are in the change log, so adding events for them later needs no data change. (Since extended to updates, archives, restores and purges: see 18.11 under Phase 3.)
- 18.4 (`diagram.created`) waits for diagrams in phase 2, and 18.8 has nothing to act on until then.
- The event's metamodel version is a revision counter that rises with every metamodel change. Published versions arrive with 1.14 in phase 7c.
- The draft storage spike never ran, and was dropped when initiatives replaced drafts (see Phase 7a). All model reads and writes go through `apps/api/src/repo/model.ts`, which is where promotion's match between editing and Live items will live.
- The route on an event is reported by the client, so it is informational rather than proof. API keys in phase 6 can make the `api` route trustworthy.
- Adding a member requires that person to have signed in once. Inviting people who have not signed in needs Keycloak admin integration, which is not built. Planned in Next: Joining.

**Exit:** starting from a template, an Administrator adds a type, and an Architect creates valid objects and relationships. Invalid ones are refused with a reason, and history and creation events are correct.

## Phase 2: Canvas diagramming

**Stories:** 2.12, 2.13, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.12, 3.16, 3.17, 3.18, 3.19, 15.3, 15.4, 16.2, 16.3, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.8, 17.10, 17.11, 17.12, 17.14, 18.4, N1, N2, N9, N11, N12

**Scope**
- Full-screen ReactFlow canvas with floating overlays, a palette limited by diagram type, and card rendering from the metamodel.
- Autosave, undo and redo using the operation model.
- Theming, accessibility and browser support are set up now, and every later phase has to keep meeting them.

**Notes from the build**
- Performance was measured with `npm run test:performance` in headless Chromium: 60 frames per second panning at both 200 and 500 elements, with diagrams opening in about 0.2 and 0.35 seconds. Measure again on real hardware and with real data as the canvas gains features.
- Undo and redo cover layout and placement. Creating, editing or deleting something in the model is not undone: undoing a newly created object takes it off the canvas, but it stays in the model.
- Undo history lasts for the session, as N12 specifies, and is not kept across a reload.
- The theme choice is stored in the browser rather than on the user's account.
- Diamond and hexagon shapes show on the card's icon badge. The card itself stays rectangular so that its text fits.
- Cmd/Ctrl+D (16.2) makes a simple copy named "<name> copy", leaving out unique attributes. Guaranteed unique names arrive with 2.9 in phase 3.
- Only placing an object adds its relationships automatically. A relationship created elsewhere while both objects are already on a diagram does not appear until someone reuses it through Connect. "Show related" (3.7) in phase 3 addresses this.
- Matrix and catalogue diagram types can be defined, but diagrams of those types are refused until their views arrive in phase 3.

**Exit:** an Architect draws a valid diagram from new and existing objects, and it survives a reload. An edit to an object shows on every diagram that holds it. N1 and N2 are measured in CI or a repeatable benchmark.

**Milestone:** internal demo.

## Phase 3: Exploration and real data

**Stories:** 1.6, 1.7, 1.19, 1.20, 1.21, 2.5, 2.6, 2.8, 2.9, 2.10, 2.11, 2.18, 3.7, 3.8, 3.9, 3.10, 3.11, 3.13, 3.14, 3.15, 3.20, 3.23, 3.24, 3.25, 3.26, 3.27, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.8, 8.3, 8.4, 8.7, 12.1, 12.2, 12.3, 12.4, 12.6, 12.7, 16.1, 16.4, 16.5, 18.11, N3, N10, N17

**Scope**
- Subtypes, containment, roll-ups and hierarchy navigation.
- Catalogues, impact analysis, the model explorer and search. Postgres full-text search should be enough at first.
- Import with dry run and matching, plus model, table and image exports.
- Domains and the workspace overview.
- Matrix and catalogue renderers.
- Backups, which must work before any partner data arrives.
- Versioned Docker images, with install, upgrade and backup-restore instructions.

Filters on tags and scenarios (4.2), and health items on the overview (8.7), extend in phases 4 and 5, and the Later phase for scenarios, as those features land. If this phase needs trimming, 3.13, 3.14 and 3.15 are the safest to move after the pilot.

**Notes from the build**
- Measured with `npm run test:scale` at N3 scale, through the API without a browser or network: importing 100,000 objects and 500,000 relationships took about 3 minutes, and a dry run 8 seconds. Every list, search and analysis was under the 2 second target at the 95th percentile, the slowest being a catalogue of objects connected to nothing at about 1.4 seconds. During the import a catalogue page typically took 28 ms, and 1.5 seconds at worst. The database grew to 1.4 GB, much of it the change log, and the API peaked at 1.8 GB of memory. Measure again on real hardware.
- Not measured at that scale: the pages in a browser, restoring a backup (26 seconds on a small database), and publishing to RedPanda. The publisher moves about 4,200 events a second before the broker, so a full import's 600,000 events take at least 2.5 minutes to go out.
- Rehearsed with `scripts/rehearse.sh`: install 0.2.0, back up, upgrade to 0.3.0, restore the old backup onto the new version, and an automatic backup. Sign-in and data came back each time.
- Backups are dumps kept in a folder on the host, so `docker compose down -v` does not remove them. They are not encrypted, and are not copied off the machine. N17's 24 hour recovery point depends on the installer doing that.
- N10 has a guided path on the overview, and a browser test proves the path works. It has not been tried with real people, which the exit condition asks for.
- Decided in this phase, using the defaults below: single inheritance, roll-ups computed on demand, and no diagram types beyond graph, matrix and catalogue. A subtype with no statuses of its own uses its nearest ancestor's.
- Background jobs are a Postgres table that the API's worker polls. An import runs in one transaction, so a crash leaves nothing behind and it can be picked up again. Metamodel changes wait while one runs. Search is Postgres full-text search, and uploads are stored in the database until the import commits, so no file storage was needed yet.
- Added after phase 3 at the product owner's request: 3.20, expanding an object in place (version 0.3.1). A live diagram drawn inside a node was considered and is not planned. Children are placed like any other card, and only what the diagram type allows is added, up to 100 at a time.
- While containment is drawn, a card's place and size are saved in the diagram's settings, apart from its saved layout. A card moved inside its parent stays where it is put, and its siblings are pinned at that moment so they do not rearrange.
- Added after phase 3 at the product owner's request: adding existing objects at scale (3.4, 3.7). The palette and Browse dialog ask the server what the diagram can take (`addableToDiagramId`), using the same rule as placing, so results are no longer filtered after a limit of 100. Browse keeps ticks across searches and adds in one batch, so one Undo removes them all. Show related now has tick boxes and still starts with everything ticked, so adding it all stays one click. A relationship is only drawn if both of its ends will be on the diagram.
- Added after phase 3 at the product owner's request: the Relationships page replaced its source, target and relationship type dropdowns with the Catalogue's object type tree and a list of relationship types beneath it that follows the ticks (4.3). A relationship needs a ticked type at either end by default, since picking one type should show everything it joins; **Both ends** gives what the source and target dropdowns gave together. Status filters on either end now, because a status id belongs to one type. A link to one relationship type is now `?rel=` rather than `?type=`, which there means an object type as it does on the Catalogue.
- Added after phase 3 at the product owner's request: the type lists on the Catalogue and Relationships pages keep the type hierarchy, with each subtype indented beneath its parent, and relationship type filters name the types at both ends and sort by that name (4.2, 4.3).
- Added after phase 3 at the product owner's request (version 0.3.2): nesting creates the matching relationship (2.5, 1.7). It applies however the parent is set: creating, editing, dragging on the canvas, duplicating and importing. The rules: a rule's chosen type is used, otherwise the one type that fits in either direction, and with several and no choice none is created, since picking one would be guessing. A rule can also turn this off.
- If that relationship cannot exist, for instance because of its cardinality or a required attribute, the nesting is refused and nothing saves. An import keeps the object and reports the relationship.
- Taking an object out of a parent keeps the relationship, as a separate fact in the model (confirmed by the product owner). Reversed 2026-11-15 by Subject diagrams, where it archives the relationship. So under a one-to-many or one-to-one limit, an object cannot move to a new parent until its old relationship is deleted. Creating relationships applies from version 0.3.2 and is not backfilled onto objects nested earlier, which is a default, to confirm.
- A GitHub workflow tests, then builds and publishes the API and web images to GHCR as private, amd64 images. Pull requests build without publishing. Browser tests are not part of it, and still run on the test stack. The web image now reads the Keycloak address when its container starts, so one image works anywhere.
- A server stack was added (`docker-compose.server.yml`): one domain with Keycloak at `/auth`, Nginx Proxy Manager on another machine for HTTPS, forwarding to the web container, which passes `/auth` to Keycloak and refuses its administration, the admin console by SSH tunnel only, no seeded users, starting empty. At the product owner's choice, Watchtower applies every push to `main` at 03:00 with no rollback, and backups stay on the server. The `master` realm's Frontend URL points at the SSH tunnel, because Keycloak's admin console signs in through its realm's public address, which is blocked. It uses the maintained fork of Watchtower, because the original was archived in December 2025. Not yet run: see the notes in `apps/docs/src/content/docs/operations/`.
- From version 0.3.3, dragging between two cards asks nothing when only one relationship is possible on that diagram (3.5). This counts the diagram type's limits and relationships already shown. It still asks to choose between several, or when a required attribute needs a value. Connect in the toolbar still waits for its button, because arrow keys change the chosen object on the way to a target, but it shows the one relationship instead of a choice. Undo removes the line and keeps the relationship in the model, as before.
- Every card now shows the drill-down control, including one just added (3.9). A click asks the server for the object's diagrams, because what the canvas loaded goes stale, so a card with none offers to create one. A default still opens straight away, so choosing among several only asks when no default is set (3.10). A Viewer on a card with no diagram is told there is none.
- Added at the product owner's request: a second starter template, LeanIX v4 (1.15), built from SAP's published meta model diagram. It has the 12 standard fact sheet types, their subtypes and relations. LeanIX's optional types (System, Data Product, Contract) and optional subtypes (Extension, ESG Capability) are left out, and so are its AI subtypes (AI Agent, AI Model, MCP Server), at the product owner's request. Microservice is included although LeanIX marks it optional, with its links to Business Application and Team. Requires and successor links between any fact sheets are also left out, since each pair of types would need its own relationship type. Flow's inverse relationship names and five diagram types are our own, since LeanIX defines neither. It lists Business Application, which SAP's table makes default in new workspaces though its diagram still marks it optional. The lifecycle sits on the four types whose lifecycle matters most, as statuses rather than LeanIX's dated phases, which is a default, to confirm.
- The Metamodel page is now a workspace centred on one type (1.18), because a long list of every item was hard to work with once LeanIX v4 applied. The URL's hash holds the selection, so links, reloads and the back button work, and a link to an attribute, status or relationship opens the type it belongs to. A relationship shows on both of its types, and on their subtypes as inherited. A relationship type added to a subtype shows on that subtype, not on its parent. A containment rule is added from its parent type only. Diagram types, and templates and files, have views of their own.
- Added at the product owner's request: deleting an object or relationship archives it (2.15), and an Administrator restores or purges it from Settings (2.16, 2.17). Rows stay in their tables and row-level security hides them, so no query can forget to, and `withArchived` (`db.ts`) sees them only for the archive's own statements. Each deletion is one entry in `app.archives`, holding what it detached (diagram placements, lines, subjects, children and references) for a restore. Defaults, to confirm: an object's relationships are archived and restored with it, there is no automatic purge, the archive is per workspace, and objects archived before their parent or children do not return as a group. A restore breaking a rule, such as cardinality or a unique value, is refused whole. A value no longer valid under the metamodel is dropped on restore. Metamodel items and domains that archived items use cannot be deleted until those are restored or purged. Items deleted before this version are gone.
- At the product owner's request, an Administrator can purge a workspace's whole archive at once (2.19), because purging one by one was too onerous. It takes one confirmation, like a single purge, and covers what is archived when it runs. It deletes in bulk through `recordChanges`, so a large archive stays practical, and writes the same history and events as purging each item.
- Added at the product owner's request: an Administrator can reset to empty (15.5). It applies to one organisation, because an Administrator's authority stops there. Passwords belong to Keycloak, so the person re-enters theirs there (`prompt=login`), and the API refuses unless the token's `auth_time` is within 5 minutes, and the page always asks even after a recent sign-in. The organisation's name must also be typed. Resetting also empties the change log and events, since they hold copies of the content, through one narrow `SECURITY DEFINER` function, and one record of the reset is kept. What it cannot reach: backups, events already published to RedPanda, and accounts in Keycloak. Defaults, to confirm: members and the organisation's name stay.
- Added at the product owner's request, replacing "with several and no choice none is created": when several relationship types fit and the rule has not chosen, the person nesting is asked (2.5). Dragging on a canvas opens a dialog, and the object forms and details panel show a choice for a new parent. On a canvas, a relationship of those types already between the two answers the question. The dialog also offers to nest with none, so a cardinality limit on every type cannot make nesting impossible, which is a default, to confirm. Imports, duplicates and API calls without an answer cannot ask, so they create none.
- Added at the product owner's request: an object created on a canvas relates to the diagram's subject (3.21), as nesting does (2.5). Every relationship type in the metamodel counts, as with nesting, because the relationship belongs to the model. Limiting it to the diagram type was tried first, and quietly picked a relationship when the metamodel had several. The object and relationship are made in one transaction, so a relationship that a cardinality or required attribute forbids stops the object being created, which is the same rule as nesting. Defaults, to confirm: an existing object placed from the palette, a duplicate, and Show related create no relationship, since placing something on a diagram is not a statement about the model.
- At the product owner's request, diagram types no longer list relationship types (1.9), because keeping them right was error-prone and a new relationship type could mean updating many diagram types. A diagram type now names only object types, and what can be drawn follows the metamodel when it is used: an existing relationship shows if both of its objects are on the diagram, and the choices when drawing are whatever the metamodel allows for that pair. So a diagram's subject, which can be placed whatever its type (3.19), draws its relationships too. The cost is that a diagram type can no longer leave out a relationship between types it allows, and placing an object shows all of its relationships to what is there, though a line removed from a diagram stays removed. Migration 010 drops the table, and metamodel files that still list relationship types on a diagram type import with the list ignored.
- Added at the product owner's request, because the legend covered the palette on larger diagrams: every panel can be moved (17.20), and the legend now starts beside the palette, not on it. Positions apply to all diagrams and are stored in the browser (`flow-ea.canvas.panels`), like the theme and which panels are showing, so they don't follow someone to another browser. A panel is held by its nearest window edges, so it stays in the same corner as the window changes size and is brought back on screen if the window gets too small, without forgetting where it was. Fit to screen still leaves room for the panels' starting places, so a fitted diagram can sit under a panel that has moved. Defaults, to confirm: panels can't be resized, and the map stays beneath other panels when they overlap, because React Flow's own stacking holds it there.
- Added at the product owner's request, because panels can be intrusive: a click on a panel's handle shrinks or opens it (17.21). A press becomes a drag once it has travelled 4 pixels, and before that it stays a click. All seven panels shrink, including the toolbars, because they share the handle. The content stays mounted while hidden, so a half-typed search or details edit is kept. Which are shrunk is stored in the browser (`flow-ea.canvas.panels.shrunk`), and resetting panel positions also opens them. A shrunk panel holds the same edge as when open, so one opened near the bottom of the window grows upwards.
- Added at the product owner's request, because the 35 types of LeanIX v4 pushed reuse out of sight: adding is now one search (3.3, 3.4), and a line dropped on empty canvas offers what that card can connect to (3.22). Asking "new or existing?" first favoured creating duplicates, so existing objects now come first and a type is chosen only when creating. Subtypes fold under their parents, and a search opens those it names. With no search the palette lists what changed most recently, still up to 100 in a scrolling box above the types, rather than alphabetically. Defaults, to confirm: a name typed first creates the object without a form unless a required attribute or parent, several relationships to the subject, or an object of that type and name means there is something to ask. A search that is part of the type's name is taken as looking for the type, so it does not name the object. The list of types still waiting (3.19) shows only when a search finds nothing. The picker's relationship replaces the one to the subject (3.21), and cancelling the relationship's question leaves the card placed but unconnected, which Undo removes from the diagram. An object created that way stays in the model, as with any other. Placing from the palette still creates no relationship.
- Inside a containment display, a line between a card and the card drawn around it is not drawn. It shows when the display is off.
- At the product owner's request, containment display is on by default, and its switch is only in the diagram's properties, no longer in the toolbar. A new diagram starts with it on, so dropping a card on a card that may hold it nests it from the start. Existing diagrams keep what they have saved (15.3), because a diagram stores all its settings when created, so a choice cannot be told from the old default. Organisation defaults had the old value stored the same way with no control for it, so migration 008 removes it.
- A containment rule counts as a metamodel connection for 3.19, so a diagram of a capability can hold what it contains. This was added to the story.
- At the product owner's request, containment rules were replaced by a flag on each relationship type, on by default (1.7, 2.5), because they were needless configuration. Either end can be the parent, so the drag decides. Nesting now always stands for a relationship: one type is used, several are asked about, and "nest with none" and a rule's fixed choice are gone. An import or a copy cannot ask, so with several they nest and create none. Mandatory containment was removed with the rules. A type containing itself now needs a relationship type from itself to itself. Dragging out clears the parent and keeps the relationship, as before. The migration sets the flag on for every existing type and keeps existing parents, and a metamodel file with a `containment` section no longer imports. The LeanIX v4 template leaves it on for every relationship type, like any other. Its import treats a type joined to itself with the flag on as a hierarchy, so other links never map onto it, and an Administrator can turn the flag off to change that.
- Added at the product owner's request, ahead of phase 6: import from LeanIX by API (12.8 to 12.12), configured in Settings (15.6). The rest of source-of-record sync is in the Later phase for integrations. A read is a job like any other import, and the worker calls LeanIX between transactions, so no transaction waits on another system. What it reads is held as the job's content, and a preview and the import both derive from it with `mapSnapshot`, so what is offered is what runs. It then goes through the same `executeImport` as a file.
- LeanIX decisions, which are defaults, to confirm. Suitable means the 12 top-level LeanIX v4 types by name, each with attributes keyed `description` and `leanix_fact_sheet`, since objects have no description of their own and the link is the attribute asked for. The template now includes both, and a metamodel made from the older template can add them with one action, because otherwise it would need 24 additions by hand. Selection is by type and by item. A later import matches on the link's exact value, so a changed LeanIX address would create new objects. Connections belong to the organisation, not the workspace. An object with no lifecycle in LeanIX gets its type's first status, as an import from a file does.
- At the product owner's request, a relationship or nesting can only be chosen while both objects are being imported (12.10). The page works this out from what is ticked and the API enforces it. This replaced reporting such relationships as rejected and resolving them against earlier imports.
- At the product owner's request, the LeanIX v4 template has an "is parent of" relationship ("is child of" in reverse) on each of the 12 top-level types, and its containment rules name it, replacing the rule that nesting creates no relationship. So a hierarchy can be drawn and queried, whichever way it was made. It applies to the template from now on, and existing metamodels are not changed and still import, with nesting alone. It is many to many, because taking a child out keeps the relationship (2.5), so a limit of one would stop a child moving. For the same reason, moving a child, here or in LeanIX, leaves the old parent's relationship in place.
- LeanIX's schema is read by GraphQL introspection rather than from a fixed list of relation names, because those vary between workspaces and one unknown field fails a whole query. A relation becomes the one relationship type fitting its two top-level types, then subtypes, with provider and consumer named by the field. If several fit, it is listed as not importable rather than guessed. relToParent becomes nesting, and requires and successor links stay out as in 1.15. A relationship type that a containment rule names is never chosen this way, because it fits any two objects of a type. Fact sheet types are found under the BaseFactSheet interface, then FactSheet if that finds nothing. Trying a real workspace showed that FactSheet alone finds nothing, and that LeanIX refuses a query with more than one `__type`, so each is a request of its own. Tested against a stand-in built from SAP's documentation, so a complete read of a real workspace, and whether nested relations are ever paged, are still to confirm.
- API tokens are encrypted with AES-256-GCM under `CONNECTOR_SECRET_KEY`, bound to the organisation. It is optional on a server so that an existing one keeps starting after Watchtower updates it, and without it tokens cannot be saved. Addresses are limited to https on leanix.net, and redirects are not followed, because the token goes wherever the address points.
- At the product owner's request, Show related (3.7) no longer asks for relationship types or depth, because a diagram now takes any relationship between the objects it allows, which made those choices noise. It lists the directly connected objects, all ticked, in one list rather than by relationship type. Going further means showing related again from one of the new cards. Relationships among the listed objects still come along, which only a greater depth did before.
- Import takes files up to 500 MB, reports the first 1,000 rejected rows, and creates domains it does not recognise. A document's metamodel and diagrams are not imported, so a workspace export moves to another workspace in the same organisation, or one with the same types. Tags (part of 12.1) wait for phase 4.
- Closed from a security review: the two routes that take large bodies, a file upload and an import's run, check the caller and their role in an `onRequest` hook, so a body from anyone without import rights is never read. The upload limit fell from 600 MB to 500 MB, under the longest string V8 can hold, as a larger body ended the process. Uploads are still buffered rather than streamed. The server stacks limit the API to 2 GB, with Node's heap set to 1,536 MB, since a memory limit alone would cut the heap to a quarter of it. An N3 estate imports at that heap size. A file near the limit uploads, but a dry run of 495 MiB (about 2.5 million rows) ran out of heap, which is TD3.
- Closed from the same review: under `/auth` the web container passes on only `realms/flow-ea` and the `login`, `account` and `common` static files, and answers 404 to the rest, in place of a list of what to refuse. A path with `;` or `%3B` is refused too, since Keycloak ignores such parameters and could read a path differently from nginx. `scripts/setup-server.sh` gives the `master` realm the same lockout as the `flow-ea` realm. `scripts/smoke.mjs` tells nginx's own 404 from Keycloak's, so it tests the routing on a stack where Keycloak is not served under `/auth`.
- Bulk edit takes up to 1,000 items and works on the current page, up to 100 rows. Owners and tags (part of 2.11) wait for phases 4 and 5b.
- A matrix shows 40 rows and 40 columns at a time, with filters and paging. Dragging a card out of a lane that has a rule puts it back, because the model decides where it belongs.
- Lanes and containment are worked out in the browser from what is on the diagram, so a change elsewhere shows when the diagram next loads, until live updates arrive in phase 5a.
- A bug from phase 1 was found and fixed: routes replied before their transaction committed, so a client's next request could miss what it had just created. Row-level security also now checks the tenant once per query, not once per row, which made many lists two to three times faster.
- At the product owner's request, data modelling is a flag on relationship types (1.19) rather than a notation of its own. Turning it on gives the type two single select attributes, `source_cardinality` and `target_cardinality`, holding the four information engineering ends by label, so they show readably in forms, CSV and history. The canvas draws crow's foot ends from them in place of arrows (3.23). The flag is separate from a relationship type's cardinality, which limits how many relationships an object may have, and is left at many to many.
- At the product owner's request there is no data modelling template: any relationship type, such as one between LeanIX Data Objects, can have the flag turned on. A relationship from an entity to itself (a recursive relationship) can be modelled, but the canvas does not draw lines from a card to itself yet.
- Added at the product owner's request: drawing a type as a connector (1.20, 2.18, 3.24 to 3.27), because diagramming application to interface to application is hard work and confusing for people who are not technical. The interface stays an object with its fact sheet, and its provides and consumes relationships stay real, so the model, imports, the LeanIX connector, history, events and archive are unchanged, and only drawing and analysis read it differently. The setting belongs to the object type only, with no override by diagram type, and names the relationship type at each end. The provider end must allow one per object (one to many), so a line never has to be drawn for every pair of providers and consumers. Validation also requires both relationship types to end at the type. The arrow runs from provider to consumer.
- A connector's lines are worked out from the model: one per consumer, from its provider, keyed by the consumer's relationship. A diagram records which it shows in `app.diagram_connectors` (migration 012), as `diagram_edges` does for relationships, so a line is drawn while its row is there, both ends are on the diagram and the diagram type allows the connector's type. A line removed from a diagram stays removed. New ops place and remove a line, and placing an object brings in its lines as it does its relationships, so, as with a relationship, a connector made elsewhere joins a diagram when one of its ends is placed or it is added. Every read joins through the relationships, so row-level security hides the lines of anything archived, and restoring brings them back with no snapshot to keep. The table cascades from diagrams for reset, and reset clears the setting before deleting relationship types, which it now refers to. A connector object is drawn as a card only when it is a diagram's subject, which is how an exploded diagram (3.25) can show it. The rule for which lines show, and what the picker offers, go in `packages/shared` so that the web app offers what the API enforces.
- Confirmed by the product owner: an interface with no provider or no consumers is not specially handled, so it shows only in fact sheets and lists, the same as a relationship whose other end is not on the diagram. The interface's other relationships show only in its fact sheet panel and on its exploded diagram. The picker asks which way round a new one goes. Exploding makes a saved diagram of the parent diagram's type, opening the existing one if there is one. Matrix, catalogue, exploration and roll-ups treat the two ends as directly connected, one hop apart, by a derived relationship named after the type. Placing a connector object places only those of its ends not already on the canvas.
- Decided while building: an exploded diagram leaves out other connectors between the same ends, since it is about one, and they can be added. Placing a connector object as a card is refused by the API unless it is the subject, and the palette, Browse and Show related offer its ends instead (3.26), which are also what a line dropped on empty canvas offers (3.22). A connector already drawn is not offered by the palette. Derived relationships (2.18) take the connector type's id as their relationship type, which `relationshipTypeOf` in `packages/shared` resolves, and are prefixed `derived:` in lists so that they never share an id with the consumer's own relationship. In a matrix their cells can be read but not made. A metamodel document names the two ends by relationship type name, which must be unique among those touching the type. Changing a relationship type, or a parent type, that would break a connector setting is refused. The provider and consumer relationships created with a new connector take no attributes, so a required attribute on them stops it being made.
- At the product owner's request, after trying it, connecting is two steps rather than one form (3.5, 3.24). The first lists every answer as one click: relationships already in the model, connectors each way round, then new relationships. An ordinary relationship is made at once, unless it has required attributes, and a connector opens a step of its own to choose or create it, with Back to the list. Which way round a connector goes is part of the first choice, rather than a separate question. One answer alone still asks nothing on a drag, so a single connector goes straight to its step, and the keyboard chooser still shows its answer before connecting.
- At the product owner's request, after trying it, bundling is a setting of each relationship type, Bundle parallel lines (1.21), off by default, rather than always on for connectors. It covers ordinary relationships as well as connector lines, for which the type at the consumer end decides, since each line stands for one of its relationships. Only lines of bundling types are bundled, one bundle per pair of cards and direction, and a bundle of one is drawn as that line. Migration 013 adds the column, and metamodel files without it import with it off.
- Defaults, to confirm: lines in opposite directions between the same two cards are separate bundles. The palette does not offer to create a connector type as a card, so a new one is made by drawing a line. Making one by drawing is a model change, so Undo removes the line and keeps the object and its relationships, as in 3.5. An exploded diagram has its parent diagram's domain and takes the object's name. Turning the setting on keeps any existing placements of that type as cards in the database without drawing them, so turning it off brings them back. The LeanIX v4 template turns the setting on for Interface, so its Technology stack diagram type, which lists Interface to show the IT components interfaces use, needs reworking. A line from a card to itself is not drawn, as for recursive relationships.
- At the product owner's request, a diagram can bundle its lines (3.28), as a setting of the diagram, `bundleLines` in its settings, off by default, alongside the setting of each relationship type (1.21). It bundles lines of the same type between the same two cards, the same way round, so lines of different types stay apart, and for connector lines the type is the connector type. A type that bundles parallel lines keeps its own bundle, shared with other such types, so turning the diagram setting on never splits a bundle. Only the setting is saved: bundles are worked out in the browser each time the lines are drawn, so turning it off draws every line again and there is nothing to migrate.
- At the product owner's request, events now cover updates, archives, restores and deletions as well as creations (18.11), as `<kind>.updated`, `.archived`, `.restored` and `.deleted`, for the same six kinds. A purge emits `.deleted`. Each comes from the change log write in `recordChange` or `recordChanges`, so every route, imports included, emits them. The item carries `state` (null once archived or deleted) and, except on creation, `previousState`. Defaults, to confirm: a batch of diagram layout ops emits no event, because it is frequent and records ops rather than the diagram's state. Attributes and statuses emit nothing of their own, nor does a reset. Metamodel updates carry the stored row, with database column names, as their history already does, rather than the shape the creation event carries.

- At the product owner's request, the catalogue has the metamodel's tree beside it (4.1, 4.2), in place of its type and relationship drop-downs. Types are ticked as in any checkbox tree: a type ticks its subtypes with it, and one with only some of them ticked shows as mixed. The filter sends the exact types ticked (`objectTypeIds`), so a parent can be listed without its subtypes. Beneath each type are the relationships it can have, inherited ones included, and ticking one narrows that type and its subtypes to objects with any ticked relationship, either way round (`typeRelationships`), and ticks the type. Attribute columns, statuses, export and the containment tree show only when the list is one type with all its subtypes, since several types share no columns. What is ticked is kept in the address, where `?type=X` still means X and its subtypes, so existing links work. Saved views store the new filter and still open those saved with a single type. Connected to nothing stays as a filter of its own. Pages with the tree are wider (1,400 pixels rather than 1,100), long values wrap, and a table still too wide scrolls inside its panel. A web address attribute shows in catalogue tables as a link named LeanIX for a LeanIX address, and otherwise by its site, rather than in full.
- At the product owner's request, nothing mentions LeanIX until the LeanIX v4 template has been applied (12.8, 12.13, 15.6): the Settings connection, the import from LeanIX, a link named LeanIX and the card toolbar's LeanIX link are hidden, and the API answers 404 on every LeanIX route. An organisation records the templates applied to it (`templates`, migration 015), which the metamodel returns and a reset clears. The migration marks an organisation that already has all 12 LeanIX top-level types, so a metamodel made from the template before this keeps LeanIX. Web address attributes are no longer written on cards, and a card's toolbar opens its LeanIX fact sheet instead, but not on a share link. A template is recorded only when applied as a template, so a LeanIX metamodel imported from a file does not turn LeanIX on.
- At the product owner's request, the ends of a line can be placed by hand (3.29). An end is kept as a distance round its card's border, 0 to 4 clockwise from the top left corner, so it stays at the same place on the card when the card moves or is resized. Ends live in the diagram's settings (`lineEnds`, by the canvas's key for the line: a relationship's id, or a bundle's or connector line's), so there is no migration. At the product owner's request, taking a line off the diagram frees its ends, so a line put back finds its own place: the canvas sends the frees in the same batch as the removal, under every key the line has had (its own, its bundle's, a connector line's, and any line of an object removed), so undoing the removal restores them. A removal made outside the canvas, through the API, leaves them. A new op, `set_line_end`, changes one end of one line, so two people moving different ends do not overwrite each other, and its inverse is the end's previous place, so undo works as for layout. An end that has not been moved meets its card nearest the other end, aiming at that end's fixed place if it has one, and parallel lines are still set apart at free ends only. Dragging is not snapped to the grid, but settles on a side's middle when close to it. Defaults, to confirm: turning bundling on or off changes a line's key, so ends placed on a bundle or a single line do not carry across, and a line drawn to a collapsed parent cannot have its ends moved.
- At the product owner's request, a line's label can be moved along it (3.36), so that labels of lines close together need not overlap. A label is kept as a share of the way along the line from its source end, 0 to 1, so it stays at the same place along the line when a card moves, whatever the line's shape. Labels live in the diagram's settings (`lineLabels`, by the same key as `lineEnds`), so there is no migration, and a new op, `set_line_label`, moves one, with its previous place as the inverse. Selecting a line lays a handle over its label, which is dragged along the line (the pointer's nearest place on it, so it need not be followed exactly) or moved with the arrow keys. A label is kept 5% from either end so it does not cover the arrow, and one brought within a few hundredths of the middle is freed rather than saved, so it sits where an unmoved label does. Taking a line off frees its label in the same batch, as for its ends. Defaults, to confirm: the label stays on the line rather than being placed anywhere, and as with ends, turning bundling on or off changes a line's key, so a moved label does not carry across.
- At the product owner's request, a relationship can be given its own label on diagrams (3.37), from F2 on its line or its details panel. It is held in `app.relationships.label` (`031_relationship_label.sql`), null until set, so a relationship never relabelled follows its type's name when the type is renamed. Empty, or the type's name typed back, clears it. Its label is a property of the relationship rather than of one diagram, unlike where the label sits (3.36), and it shows only on diagrams: lists, the object page and the matrix keep the type's name. `PATCH …/relationships/:id` takes `label` and `attributes` each optionally, so either can change alone. Copying a workspace and promotion carry it, and the change list shows it as Label, with the type's name for none. Workspace and CSV exports carry it, and imports set it from a document's `label` or a CSV column mapped to Label. As with attributes, a file that leaves it out keeps what a relationship has, so files written before labels change nothing; null or empty clears it.
- At the product owner's request, a containment diagram can be drawn from a hierarchical relationship (3.30), from a New hierarchy diagram button on the Diagrams page. A relationship does not set an object's parent, and can give an object several, so the tree is kept on the diagram (`hierarchy` in its settings, child to parent and relationship) rather than written to the objects, and on such a diagram it replaces the objects' own parents for nesting and for expand counts. Each entry names its relationship, so that deleting the relationship takes the card out on the next load. Decisions confirmed by the product owner: "template" means the diagram type, one card per object however many parents it has, and a one-off snapshot rather than a diagram that keeps up with the model. Defaults, to confirm: the list offers only relationship types with containment on that join a type to itself or a subtype, because the flag alone is on by default for every type. Depth goes up to 10, and the limit is 2,000 cards. Regenerating a diagram, expanding past the chosen depth and previewing the card count are not built. At the product owner's request, the dialog lists as roots only objects with no parent in the chosen hierarchy by default, and a Show all objects tick box lists every object of a suitable type, to start part-way down one or within a hierarchy that is a closed cycle.
- At the product owner's request, a diagram can draw a connector object as a card (3.38), because some diagrams want to show interfaces while the type's setting (1.20) stays global. It is chosen per object, not per type, from a toolbar on a single connector line, and held in the diagram's `settings.cards`, so it needs no migration and promotion and copies carry it through `remapIds`. `drawnAsCard` in `shared/diagrams.ts` generalises the subject's exception: every check that drew a connector object as lines now asks it, and `applyOps` reads it from the settings as the batch has left them. Switching is one batch, so one undo: the client sends `remove_connector` for its lines, `update_settings` adding it to `cards`, then `place_object` with automatic edges, at the middle of its ends. Back again is `remove_object`, `update_settings` and `place_connector`, using `connector-ends`, which for a card returns the lines it would draw. The order matters, because each inverse must unmark the object only after taking its card off, and mark it before placing it. Decided while building: once one object of a type is a card on a diagram, the palette, hotkeys, type chooser, Show related and Add connected offer that type and its subtypes as cards there (subtypes added after the product owner asked), and any object of it then placed there, new or existing, comes as a card, marked in the same batch. Taking a card off the diagram unmarks it, so the type stops being offered once none is left. A connector object drawn as a card is left out of the connect picker's existing and available connectors on that diagram, since it joins by its relationships. Switching back is refused, with a message, when its provider or every consumer is missing, rather than letting it vanish. Per diagram type is not built.
- At the product owner's request, the hierarchy diagram's root picker (3.30) lists roots by name and no longer moves a root to the top when it is ticked: roots ticked under another search sit in a Chosen group above, by name. Select all covers only the objects listed, at most 50, not every object matching the search, and a line says when there are more. Confirmed by the product owner: the rule for every list (4.10) does not apply to this picker, so it keeps its search box rather than the catalogue's filter panel.
- At the product owner's request, a boundary can be drawn by hand (3.39), from a Draw section at the foot of the palette. It is the plain boundary of 3.13 given a look and behaviour of its own, so it needed no migration: a boundary in `settings.boundaries` with `kind: 'boundary'` and no rule is a drawn one (`isDrawnBoundary`), and it gains optional `colour` (`#rrggbb`), `labelAt` (a corner, bottom left when absent) and `members` (object ids). Existing plain boundaries became drawn ones, so their label moved from the top to the bottom left, and Lanes and boundaries in the details panel no longer offers a boundary without a rule. Membership is saved, not worked out from where cards sit, so a card stays in a boundary it was put in when the boundary is resized round it. It changes only when someone puts a card somewhere by hand: `regroup` in `canvas/boundaries.ts` runs in `flush` over the cards that moved, and when a card is placed at a point it was dropped on, and a card belongs to the smallest drawn boundary holding its centre. Dragging a boundary moves its cards with it on screen (`onNodeDrag`), and `flush` saves both in one batch, so one undo. `remove_object` takes the object out of every boundary, on the server and in `applyLocal`, with an inverse that puts it back. Promotion and copies carry `members` through `remapIds`. Decided while building, to confirm: drawing round cards that are already there puts them in it, cards nested in a parent and the subject never belong to one, a click without a drag draws one 400 by 260, and its label starts as Boundary rather than empty. A hand-drawn outline of any shape was considered and not built; the product owner chose a rectangle.
- Drawn boundaries nest (3.39), at the product owner's request. A boundary saves the drawn boundary it is nested in as `parentId` (a boundary id, null or absent when none, and treated as none when that boundary is gone) and an optional `description` of up to 255 characters (`BOUNDARY_DESCRIPTION_MAX`), both in `settings.boundaries`, so no migration. Nesting follows the rule for cards: a boundary drawn, dropped or dragged by hand is nested in the smallest larger drawn boundary holding its centre, never in one nested in it (`renest` and `drawnParentAt` in `canvas/boundaries.ts`, run by `flush` for boundaries that moved and not for ones only resized). Drawing a boundary round others nests those wholly inside it. Dragging a boundary moves every boundary nested in it, however deep, and their cards, saved as one batch. A nested boundary is drawn above the one it is in (z-index by depth), and a selected boundary is not lifted above its contents as React Flow would otherwise do, so cards and inner boundaries can still be picked out of it. Removing a boundary hands its cards and nested boundaries to the one it was in (`withoutBoundary`). Selecting a drawn boundary opens its name and description in the details panel; the description shows beside the name on the boundary's label, in ordinary weight where the name is bold. Decided while building, to confirm: a nested boundary can be dragged out like a card, rather than kept inside its parent's outline.
- At the product owner's request, boundaries can be connected (3.40). It was first built as a Connector in the palette's Draw section, then the product owner removed that in favour of the connection points on boundaries, which do the same. A line from a connection point between two cards opens `ConnectDialog` as before (3.5), which makes the only relationship allowed without asking, asks when there are several, and refuses when there are none; the product owner chose refusing over a diagram-only line between cards, so that a line between two objects is always a relationship. With a boundary at either end, drawn or ruled, it is a line in `settings.drawnLines` (`{ id, source, target, label? }`, each end an object id or a boundary id), so no migration; promotion and copies carry object ends through `remapIds`. It is projected as a `relationship` edge with id `drawn:<id>` and `data.drawn`, so it takes the diagram's line style, fixed ends (3.29), moved labels (3.36) and F2 (3.37) with no new edge type; boundaries, drawn or ruled, and lanes have a connection point on each side as cards do, which React Flow also needs to draw an edge to a node. A line from a boundary's point dropped on a card or boundary connects to it, and dropped on empty canvas does nothing, since there is no object to add from (3.22). A line from a card connects to a boundary only at one of its points: dropped inside a boundary it still opens the picker of 3.22, so a related card can still be added inside one. Points and drops go through `link` in `CanvasPage.tsx`. A drawn line comes off the diagram only, with no question; `remove_object` drops the lines to its object on the server and in `applyLocal`, with an inverse that restores them, and removing a boundary, by its menu, Delete or Lanes and boundaries, drops the lines to it in the same batch. Decided while building, to confirm: a drawn line has an arrow at its target only.
- At the product owner's request on 2026-12-11, each card chooses which attributes it shows on its diagram (3.41). A card had shown the first two attributes the object had values for, in the metamodel's order, with no say; that is now its default. The product owner considered and dropped a diagram setting for showing descriptions and a diagram-wide attribute choice. The choice is `settings.cardAttributes`, attribute keys by object id, at most two each and in the order picked, changed by the `set_card_attributes` op (null goes back to the default) so that two people choosing for different cards do not overwrite each other, as `set_line_label` does. A chosen attribute with no value shows a dash rather than disappearing, so the card does not silently change shape. Which attributes a card can show, and which it shows, are `cardAttributeChoices` and `cardAttributesShown` in `shared/diagrams.ts`; long text, web addresses, people and references stay excluded, as before. The choice is kept when a card is taken off the diagram, so putting it back restores it, and `remapIds` carries it into copies. Story 17.13's detail level is still unbuilt.
- At the product owner's request on 2026-12-19, cards on a diagram take callouts (3.43). The product owner chose from mock-ups of four styles (a speech bubble, a tab on the card's edge, a sticky note, a numbered marker with a key) and three ways each to add and to view them: the callout is the key's plain box, one per callout and placed freely, with the sticky note's dotted line back to its card; it is added from the card's toolbar, and only there; and a count on the card's corner shows and hides the card's callouts. Callouts are hidden until someone shows them. The count first opened a list for changing, deleting and adding them, which the product owner rejected the same day: it is a toggle, and a callout is changed or deleted from its own toolbar or the Delete key. Which cards have their callouts showing is each person's own view, held in the canvas's state and never saved, so showing them changes nothing for others; adding a callout shows its card's. Anyone who can edit the diagram adds and deletes them, so not Viewers. A card has any number. Callouts are `settings.callouts`, by callout id, each naming its object, either an attribute key or text, and `dx` and `dy` from the card's top left corner, changed one at a time by the `set_callout` op (null deletes) so that two people working on different callouts do not overwrite each other. On the canvas each is a React Flow node whose parent is its card's node, so it moves with the card in any layout, nested or not. The API refuses a new callout on a card not on the diagram, and an attribute the object's type lacks or that names a person or reference, but lets one already there change, so Undo works after its card is taken off. A callout whose attribute is later deleted stays in the settings and is not drawn, as the product owner asked that it disappear. Callouts carry attribute values and notes, which a share link must not show (11.1), so `settingsForShare` and `opsForShare` in `repo/sharing.ts` strip them from the share route's settings and from the ops its live socket sends. `remapIds` carries their object ids into copies and promotion with nothing more.
- At the product owner's request on 2026-12-21, a matrix's cells can show a relationship attribute's value instead of a dot (3.44). The product owner was offered object attributes from either axis as well and turned them down, since an axis object's value repeats along its whole row or column. To keep it simple the choice is offered only while the matrix shows one relationship type, so a cell holds one value at most (a type joins a source and target once). It is chosen in the Axes and relationships dialog only, not the toolbar, and saved for everyone as `settings.matrix.cellAttributeId`, which needs no migration. The product owner asked for colours with a legend from the start: single select options take an ordered palette in the metamodel's option order (options have no colours of their own, and adding them was turned down as a larger change), yes or no two colours, and numbers a single-hue scale between the lowest and highest value on the page read, since the matrix reads a page at a time. Other types show as text, with user and reference values named by the API (`valueName`). Collapsed parents keep their count. Share links and image exports show the values, as relationship values are not the object details a share link withholds. The API refuses a new choice the matrix cannot show, but an unchanged one passes, so a metamodel changed since shows dots (`cellAttributeOf` returns null) rather than blocking a saved filter. Values are not edited in the cell.
- At the product owner's request on 2026-12-21, a matrix has a Share button (11.7). Catalogues were offered too and left out for now, though 3.15 says they can be shared. The share routes and the viewer's page already served a matrix, so the change is the button, in the matrix page's header (`ViewFrame`, for those who can draw, as on the canvas), and its wording. A matrix's link saves no view: it opens with the filters and open parents saved with the matrix, the product owner preferring that to a new kind of saved view. Matrices do not update live (Step 6 still lists it), so the dialog says viewers see the matrix as it is when they open or reload the page rather than holding sharing back for live updates. Because 3.44 can put members' names in cells, the product owner asked that the sharer choose whether viewers see them: Show people's names, off by default, offered for every matrix whatever its cells show now, since that can change later. It is `app.share_links.show_people` (`036_share_people.sql`, which also remakes `resolve_share_link` to return it), fixed once made like Limit to this diagram, and applies to every matrix the link reaches; a link made from a canvas has it off. When off, the share matrix routes read with `hidePeople`, which drops a user cell attribute entirely (`cellAttribute` null, no `value` or `valueName`), so names never reach the viewer. Reference values, which name objects already on the axes, still show.
- At the product owner's request on 2026-12-16, a matrix (3.14) can be changed after it is made: its axes, which relationship types it shows and the name filters it opens with, all in `settings.matrix`, so there is no migration. No relationship types chosen means all, including any defined later, and chosen ones that no longer join the axes are passed over. `update_settings` now checks a matrix's axes and relationship types against its diagram type and the metamodel, but only when they change. Filters are saved by a button rather than as they are typed, because they change what everyone sees. Which relationships fit the axes, which way round, and in which cell each sits is in `packages/shared/src/matrix.ts`, used by both sides. It fixed two faults: relationships defined on a subtype of an axis's type were missing, and with one type on both axes a relationship could move to the mirrored cell, and so read backwards, when paging or filtering hid its own. Gaps: the matrix has name filters but not the catalogue's panel (4.10), and does not update live.
- Add existing (3.4) offers Show as tree, as the catalogue does, at the product owner's request: under the same conditions (one type chosen whose family can hold its own kind, sorted by name, no other filter) and on at first. A tree cannot leave out what the diagram cannot take, or a parent already on it would hide its children, so the object query gained `availableOnDiagramId`, which marks each object with `unavailable` (`on_diagram` or `not_allowed`) instead of filtering, from the same SQL the Recently changed tab uses (`availabilityColumns` in `repo/explore.ts`). The flat list still uses `addableToDiagramId`. The dialog still filters types with a select rather than the catalogue's tree panel that 4.10 asks of every list; that gap predates this change.
- At the product owner's request, the Diagrams page (3.16) was rebuilt for workspaces with many diagrams. It used to fetch the first 200 with no paging, so later diagrams could not be reached by browsing; it now pages 50 at a time with a count, through `POST …/diagrams/query` (`queryDiagrams` in `repo/diagrams.ts`), which returns `{ items, total }`. `GET …/diagrams` is kept, as an array, for the object page and the catalogue's diagram filter. Search also matches the subject's name. A filter panel down the left carries the catalogue's tree (4.10), which narrows by the subject's type, and with a relationship ticked beneath a type, to subjects that have one; beneath it come diagram type, domain (including No domain), last edited (the last week, month or three months, or not for six months), Shows object (drawn on the diagram or its subject, as the object page counts them) and Only diagrams I have edited (`app.diagram_contributors`). Every filter, the sort and the page are kept in the address. The tree's SQL moved to `typeChoiceWhere` in `repo/sql.ts`, beside `Sql`, so the catalogue and the diagram list share it. Decided while building, to confirm: a diagram without a subject shows only while every type is ticked, and the panel says so. Recently viewed by me is not built, because views are counted per diagram rather than per person, nor are per-person favourites, saved views, or counts beside each choice.
- At the product owner's request on 2026-12-09, Flow has no built-in templates (1.15). Metamodels live in the separate open source [flow-ea/flow-models](https://github.com/flow-ea/flow-models) repository, Enterprise basics and LeanIX v4 among them, and an Administrator imports one as a file (1.16). The Metamodel page's Templates and files became Import and export, which links to flow-models, and Getting started links there too. `TEMPLATES`, `GET /api/templates` and `POST …/metamodel/templates/:key` were removed, and so was `applyDocument`'s `add` mode, which refused a file naming a type that already exists, so every file now merges. Tests import copies of the two models from `packages/shared/fixtures`. Since LeanIX had been turned on by applying its template, an Administrator now turns it on in Settings with **Use the LeanIX connector** (12.8, 15.6), and importing LeanIX's model does not turn it on. Migration 035 replaces `organisations.templates` with `leanix_enabled`, keeping it on where the template had been applied, and the metamodel returns `leanix` in place of `templates`. Defaults, to confirm: turning it off keeps the saved connection, which turning it back on restores, and a reset turns it off. Change events no longer have the route `template`.
- At the product owner's request on 2026-12-09, Administrators choose a ready-made metamodel from a list rather than downloading and uploading its file (1.26). flow-models publishes `index.json`, generated from each model's README (title and a summary of at most 200 characters) and checked by its CI, because listing a folder through GitHub's API is limited to 60 requests an hour per address. The API reads the library, never the browser, so that a server behind a proxy or without GitHub can point `FLOW_EA_MODELS_URL` at a copy, or turn it off with `off`. Only the deployment sets the address, and only files at `models/<name>/model.<format>` that the index names are read, with a timeout and size limits, between transactions. `GET …/metamodel/library` lists the models, keeping the index five minutes, and `GET …/metamodel/library/:name` returns a file, which the web app previews and imports through the existing routes, so what was previewed is what imports. Entries in a file format this Flow cannot read, or malformed, are left out rather than failing the list. Defaults, to confirm: the library reads flow-models' `main`, not a release tagged for Flow's version, and lists only to those who can change the metamodel. The test stack serves the fixtures from `e2e/fake-models.mjs`.
- At the product owner's request on 2026-12-10, a metamodel file's preview (1.16) shows the metamodel as it would be, explored like the Metamodel page, rather than only a table of changes, which stays beneath it. The preview route already applied the file and undid it, so it now reads the metamodel before undoing and returns it as `after` (null when the file would be refused). Items keep their ids when a file merges into them, so the web app marks an item new or changed by comparing ids and settings with the current metamodel (`importPreview.ts`), rather than matching the plan's names. The explorer is its own read-only component (`ImportReview.tsx`) with selection kept in the panel, since the page's tree and details navigate by the URL's hash and offer editing. Defaults, to confirm: into an empty metamodel nothing is badged, because everything is new and the summary says so, and into one with types the tree starts on only what changes.

**Exit:** a test estate at N3 scale is imported and stays responsive. New users meet N10 in a usability test, and a backup restore and a version upgrade have been rehearsed on the Docker stack.

**Milestone:** design-partner pilot, with partners told that versions and initiatives are still to come.

## Phase 4: Visual analysis

**Stories:** 1.11, 6.1, 6.2, 6.3, 6.4, 6.5, 17.7, 17.9, 17.13, 17.15, 17.16, 17.17, 17.18, 17.19

**Scope**
- Tag groups, overlays and colour coding on one shared mechanism that maps a value to a colour (see Requirement issues).
- Remaining canvas polish.

Scenarios (section 5) and overlaying a scenario (6.6) were moved to the Later phase on 2026-11-06, because the product owner is unsure they are wanted.

**Exit:** an overlay can be pinned, focused and hidden on a diagram. Colour coding reads correctly in both themes and never relies on colour alone (N9).

## Phase 5a: Live editing and sharing

**Stories:** 11.1, 11.2, 11.5, 11.6, N4

**Scope**
- Live cursors and edits over WebSockets, broadcasting the phase 2 operations.
- Share links and embeds, including the anonymous read path for Share-link viewers.

A share link carries the sharer's overlay (11.1) once phase 4 has delivered overlays. If 5a comes first, links carry zoom and selection only until then.

Decided with the product owner on 2026-11-06:
- A share link opens at the view saved when the link was made, not following the sharer live.
- When two people move the same element, the later move wins. There are no locks while someone drags, but each person's selection shows in their colour.
- Share-link viewers see only the diagram, and cannot open object details. The read path for share links serves nothing else.
- Any site may embed a share link. Only `/s/` may be framed, and the rest of the app refuses framing.
- Share links do not expire. They last until revoked, or until an Administrator turns sharing off.

**Notes**
- Edits still go over HTTP, so every rule is checked in one place. A WebSocket per open diagram only carries what others saved, and cursors. The API is one process in the Docker release, so committed changes reach the socket hub in memory: `withTx` collects notices from `recordChange`, `recordChanges` and `applyOps` and hands them over only after the commit (`noticeAfterCommit` in `db.ts`, `live.ts`). Several API nodes would need the notices passed between them, such as by Postgres notifications, which is left for phase 9.
- The server already orders a diagram's batches by its version. The browser keeps the layout the server has confirmed apart from its own batches not yet confirmed, and draws the second on the first, so another person's change lands underneath one's own. A batch carries an id chosen by the browser, so the sender knows its own when it comes back over the socket. A missing version is waited for briefly, then the diagram reloads. A change anywhere else to what the diagram shows, such as a renamed object, reloads it, so the phase 3 gap where lanes and containment only caught up on reload is closed.
- Undo still covers only one's own changes (16.2), and drops a move of a card that someone else has since moved, so undoing does not undo their move.
- This closes TD4 (diagram ops assume a single editor), as recorded in the technical debt review of 2026-12-19. What remains, boundaries and containment-view positions saved as whole settings, is TD20.
- Boundaries and positions in the containment view are saved as whole settings, so two people moving different boundaries in the same moment can lose one of the moves. Cards do not have this problem.
- Cursors, selections and cards mid-drag are relayed, at most about 30 times a second per person, and never stored. Share-link viewers are not shown to anyone, and see no one's cursor.
- A share link's token is 256 random bits, shown once and stored only as a hash. An anonymous request finds its organisation through `app.resolve_share_link`, which reveals nothing but the link, and then reads inside that organisation like any other request. The share routes (`/api/share/:token/...`) serve the diagram, the metamodel to draw it, a matrix's cells and a catalogue's own columns, and nothing else: no object details, lists or search. A share-link socket is told only that something changed, not what.
- The web container lets any site frame `/s/` and no site frame anything else. Nginx Proxy Manager needs Websockets Support turned on (`apps/docs/src/content/docs/operations/`).
- Matrix and catalogue views do not yet update live. They show changes on reload.
- Before a cloud deployment, the server realm turns on Keycloak's brute-force detection: 10 failed sign-ins within 12 hours lock the account for a minute, rising with each further failure to at most 15 minutes, and never permanently, so an attacker cannot shut someone out for good. The development realm leaves it off, so failed sign-ins in browser tests cannot lock out the shared test users. Keycloak imports a realm only when creating it, so an existing server needs the same values set by hand. `apps/docs/src/content/docs/operations/` also covers running the proxy on the same machine in the cloud: the provider's firewall rather than `ufw`, Nginx rate limits on `/auth/` and `/api/`, and a WAF as optional, because AWS's common managed rules block request bodies over 8 KB and so refuse imports unless relaxed for `/api/`.
- A Lightsail stack was added (`docker-compose.lightsail.yml`) for the first cloud deployment: the server stack with Nginx Proxy Manager on the same machine, the web container not published, and Keycloak capped at 1 GB. It is a separate file so that the existing server stack does not change. It has no rate limits, because the proxy screen does not offer them.
- Added at the product owner's request: Keycloak's sign-in page now carries Flow's name, a mark of three flowing lines and the app's colours, in light and dark (15.7). It is a Keycloak login theme in `infra/keycloak/themes/flow-ea` that extends `keycloak.v2` with a stylesheet, so Keycloak's own templates stay in use and the page's fields do not change. Because the image is Keycloak's own, the theme is a bind mount like the realm file, so it reaches a server by being copied and Watchtower does not apply it. The page follows the browser's light or dark setting rather than the choice made in the app, which it does not read. Defaults, to confirm: the mark is a placeholder until there is a real logo.
- The product is called Flow, at the product owner's request, and its technical names are `flow-ea`, or `flow_ea` and `FLOW_EA_` where a hyphen is not allowed, such as in SQL and environment variables. Installs made before this name cannot be upgraded and are installed again. The planned feature of section 5 is called scenarios, so that it is not confused with the product.

**Exit:** two users edit one diagram and see each other's changes within 1 second without overwriting them. A share link works without a seat, and disabling sharing stops it.

## Phase 5b: Collaboration

**Stories:** 1.10, 4.9, 7.1, 7.2, 7.3, 7.4, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7

**Scope**
- Comments and @mentions, which need an email service.
- Teams, ownership and object locks.
- Conformance rules and the health overview.
- Reference catalogues.

**Exit:** a comment that @mentions someone emails them, and resolving it takes it off the canvas. A locked object can be edited only by its owners and Administrators. A broken conformance rule is flagged on the object and counted in the health overview.

**Milestone:** limited beta.

## Phase 6: API and MCP

**Stories:** 13.1, 13.2, 13.3, 13.4, 13.9, 18.13, N14, N21

**Scope**
- A documented REST API (done, see the notes below) with API keys, stored hashed and managed by the application rather than Keycloak, and quotas.
- MCP server with Keycloak OAuth and optional writes.

Webhooks, source-of-record sync, the model query builder and summary exports (4.7, 12.5, 13.5 to 13.8, 18.10) moved to the Later phase for integrations on 2026-11-06, to keep this phase small.

**Exit:** an external client reproduces a UI workflow through the API with the same validation. An AI client signs in by OAuth and answers a question about the model, and can write only when an Administrator has enabled writes.

**Notes: interface documentation, built 2026-12-16 ahead of the rest of the phase**

- `apps/api/spec/` describes every route, event and live message with zod schemas. Requests use the very schemas the handlers check (`src/requests.ts` and `packages/shared`), and roles come from `ACCESS`. `npm run spec -w @flow-ea/api` writes `openapi.json` (OpenAPI 3.1) and `asyncapi.json` (AsyncAPI 3.0) into the documentation site.
- The documentation site has Integrations pages on using the API, signing in from a program and receiving events, and a reference for both. `starlight-openapi` renders the API's, and components of our own render the events from `asyncapi.json`.
- It is kept true by tests rather than by discipline. Every API test checks each answer, accepted request and event it causes against the description (`test/conformance.ts`). `test/interface.test.ts` fails on a route or event not described, a role that differs, an error code not listed, a schema declared inside a handler, or published files that are out of date, and it runs the guide's own steps.
- There are no API keys yet, so a program signs in as a Keycloak client with a service account, added as a member by its email address. Keys (13.1) replace this in the guide when they come.
- The API has no version of its own. Whether to promise compatibility, and how, is worth deciding with 13.1.
- The reference covers operations only the web app needs, such as those for the canvas, and the agent worker's own, which are marked. The reference is in English only, as are the Integrations pages for now.
- Writing it showed that changing a metamodel type answers and emits raw database rows (TD19).

## Phase 7: Change management

Split on 2026-11-12 into 7a, 7b and 7c, because the parts share little code and one XL phase hid a long tail. 7a is the core value. 7b does not depend on it and can run at any time, including before 7a. 7c needs both, since a version holds the model and the metamodel together.

| Phase | Name | Stories | Size | Depends on |
| --- | --- | --- | --- | --- |
| 7a | Live and initiatives | 1.22, 8.5, 8.8, 8.9, 9.1, 9.2, 9.3, 9.4, 9.5, 9.11, 9.12, 9.13, 9.14, 9.15, 18.12 | L | 3, 5a |
| 7b | Metamodel change | 1.12, 1.13 | M | 3 |
| 7c | Versions and decisions | 1.14, 9.6, 9.7, 9.8, 9.9, 9.10, 11.3 | M | 7a, 7b |

Phases 4 and 5b no longer come before 7a. Their features attach to objects (tags, owners, locks, comments), so whichever is built later has to decide how each reaches Live. Building 7a first lets them be designed knowing Live exists, rather than reworked.

## Phase 7a: Live and initiatives

**Stories:** 1.22, 8.5, 8.8, 8.9, 9.1, 9.2, 9.3, 9.4, 9.5, 9.11, 9.12, 9.13, 9.14, 9.15, 18.12

**Before starting:** close TD1 (hierarchy stored twice), so promotion does not carry a disagreement between parents and containment relationships into Live, and TD2 (import parity), because promotion is a third path that writes model rows under the model's rules. Give promotion the same parity test.

**Slices**, each shippable on its own:
1. Mark Live and its editing workspace (8.8), copying Live into the editing workspace with each copy matched to its original, and the write guard on Live (8.9). Copying a workspace (8.5) is the same copy without the mark, so it is built once, here.
2. Initiatives (1.22, 9.1), their scope (9.2), and a read-only change list (9.3, 9.13). The diff is the hardest part, and a visible one is useful before anything can be promoted.
3. Promotion (9.4, 9.5, 9.11, 9.12), with events labelled by workspace and Live (18.12).

**Design notes**
- The write guard belongs in the database, not in routes. Writes reach Live through `model.ts`, `diagrams.ts`, `imports.ts`, archive restore and purge, LeanIX, and later the REST API and MCP. A trigger or row-level security policy that refuses writes to a Live workspace unless the transaction is promoting covers every route at once, as archive hiding does.
- Matching: ids are unique across workspaces, so Live and editing rows cannot share them. A `live_id` on objects, relationships, diagrams and domains in the editing workspace holds the match. The change list compares matched rows' state, and reads `change_log` only for who changed an item and when. Archived rows are hidden from every query, so the diff reads them through `withArchived`.
- Promotion translates every id to its Live counterpart, including those inside a diagram: `diagram_elements`, `diagram_edges`, `diagram_connectors`, and the `nested`, `collapsed`, `hierarchy` and `lineEnds` settings (the last keyed by relationship or bundle). Reference attributes and `domain_id` need the same, since domains are per workspace.
- A promoted diagram keeps its Live id and has its content overwritten, so share links and live viewers on Live keep working.
- Marking Live at N3 scale copies about 600,000 rows. It is a bulk copy with one workspace-level event, not a change log entry and event per row, and is measured with `npm run test:scale`.
- Promotions in one organisation run one at a time under an advisory lock, and read the editing workspace consistently, so an edit made during a promotion is not half carried.
- The main test: after a promotion the initiative's change list is empty, and promoting again writes nothing (9.5). A test of random edits followed by that check catches most matching bugs.

**Decisions** (product owner, 2026-11-10)
- Initiatives and promotion replace drafts (the old 9.1 to 9.5). There is one change mechanism, not two, and the draft storage spike is dropped.
- An Administrator marks one workspace in the organisation as Live, existing or new, and one other as its editing workspace. Other workspaces stay ordinary and cannot promote. Several workspaces feeding one Live was considered and rejected, because each would need to reference what the others had promoted.
- Marking a workspace Live copies what it holds into the editing workspace, matched to the originals. Nothing is ever copied into Live except by promotion.
- Live refuses changes to objects, relationships and diagrams from every route, imports and the API included. The metamodel stays organisation-wide and changes as before.
- An initiative is an object of a type with Carries change on. These objects can only be created in the editing workspace. The initiative is promoted with its diagrams.
- Scope is everything drawn on diagrams whose subject is the initiative, plus every relationship between two drawn objects, drawn or not. Extended 2026-11-13: objects and relationships can also be added directly (9.14), and relationships between any two objects in scope count.
- Only Administrators promote, with no approval step. Promotion takes the whole change list, and an initiative can be promoted again as it changes.
- Overlapping initiatives share the one copy of each object, so the later promotion wins and carries whatever the object holds then.
- Nothing is removed from Live by promotion. Decommissioning is a status change.
- Changes in the editing workspace outside any initiative are allowed and listed (9.13).
- Both workspaces emit events, labelled with their workspace and whether it is Live.

**Defaults** (confirmed by the product owner, 2026-11-13)
- A promotion's events record the route as `promotion`, sharing one correlation ID (18.12).
- If any item in a promotion breaks the metamodel, nothing is promoted (9.4).
- The promotion dialog lists the Live values that a later promotion replaces (9.11).

**Exit:** an initiative with objects, relationships and diagrams is promoted to Live. A direct change to Live is refused by the UI, an import and the API. Two initiatives that change the same object promote in turn, and the later one wins. Marking a Live workspace at N3 scale has been measured.

**Notes from the build**
- Built with the suggested defaults under [Still needed](#decisions) for 7a, and the defaults under Phase 7a above. Where building needed more, the defaults below were chosen. The product owner confirmed them on 2026-11-13, except that an initiative's diagrams now follow 3.19 like any other.
- TD1 and TD2 were not closed first, against the advice above. Promotion copies an object's parent and the containment relationships in scope as they stand, so it carries any disagreement between them into Live rather than making one. It writes every row through `model.ts` (`writePromotedObject`, `createRelationship`, `updateRelationship`), so it is not a third copy of the rules. Imports gained the one new rule, that initiatives are created only in the editing workspace.
- Live is read-only in the database: a trigger on objects, relationships, diagrams, their elements, lines and connectors, and domains refuses any write to the Live workspace (`016_live.sql`), unless the transaction has turned on `app.live_write` (`withLiveWrites` in `db.ts`). The API answers 409 `live_read_only` with the editing workspace's id. Counting a view of a diagram is let through. Purging Live's archive is allowed, and restoring from it is refused like any other write. No metamodel change writes model rows today, so the metamodel changes as before. A reset stops treating the workspace as Live before deleting it.
- Matching: each object, relationship, diagram and domain in the editing workspace holds its Live copy's id in `live_id`. Objects and relationships also hold `synced_version`, their version when Live last matched them, so a change list compares in full only what has moved since. An item changed and then changed back is compared and not listed. 9.13 lists at most 500.
- Marking Live, and copying a workspace (8.5), copy in bulk with one `workspace.copied` event and one change log entry, not one per item. Reference attribute values and ids inside diagram settings (nested placements, collapsed cards, hierarchy, line ends) are pointed at the copies. The archive is not copied. A plain copy clears `live_id` afterwards.
- Changed 2026-11-13: an initiative's diagrams follow 3.19 like any other diagram with a subject, so the metamodel must join the initiative's type to the types a target state shows. They were first built exempt, so that only the diagram type limited them.
- Confirmed 2026-11-13: re-marking Live needs an empty editing workspace, like the first time, so the matches an unmarked editing workspace keeps are not used. Unmarking Live is refused while any type carries change. Turning Carries change on needs a Live workspace, and it stays on while the type has objects.
- Confirmed 2026-11-13: a domain is matched by its copy, then by name, and created in Live if neither finds one. A relationship already in Live between the same two objects, of the same type, but not matched, is taken as the match and updated. This happens only when a relationship was deleted in the editing workspace and drawn again, since the archived row keeps the match, and the model allows one relationship of a type between two objects. The match then moves from the archived row to the drawn one, so 9.13 stops listing the archived row. A drill-down default follows its diagram to Live if that diagram is there, and is not shown in change lists. A diagram's pinned state and view count are not promoted, and its contributors are added to the Live copy's.
- Confirmed 2026-11-13: a diagram's change list entry says that cards and layout or lines changed, without listing each. If two objects in one promotion swap a unique value, it can be refused, because each is checked as it is written.
- Promotion runs in the request, under an advisory lock per organisation, and locks the editing items it reads. Neither marking Live nor promotion has been measured at N3 scale, which the exit asks for.
- Events carry `live`, true only for the Live workspace (18.12). Promotion's events have the route `promotion` and share the request's correlation id. Copies have the route `copy`.
- The web app treats Live as read-only for everyone, with a notice linking to the editing workspace, and offers no import into it. Initiatives are on their own page in the editing workspace, with each one's change list, promotion and history, and the changes outside initiatives (9.13). A change list item opens selected on its diagram (`?select=` on the canvas).
- Adding to an initiative directly (9.14, 9.15, 2026-11-13). `app.initiative_items` holds each added object or relationship (`017_initiative_items.sql`), with the Live write guard and copied by `copyContents`. Scope joins through objects and relationships, so the archive policy takes an archived item out of scope and restoring brings it back. Adding and removing are recorded in the initiative's history without an event, since the initiative itself does not change. Promotion now also checks that a relationship's ends are in Live or being promoted, since one added directly comes without them. The initiative page has a Scope panel and an Add items browser, which is the catalogue and relationship list in a picker mode (`pages/picker.ts`): the same tree and filters, with the type choice held locally, the page's own actions left out, and Add to scope in their place.
- Settings has one Workspaces panel (2026-11-13). Each workspace's row shows whether it is Live or where Live is edited, and holds its actions: Copy, Make Live… and Stop treating as Live, each in a dialog. Make Live… suggests a new editing workspace named after Live, or offers any other workspace, marking empty ones, which the workspace list now flags (`empty`, counting archived content).
- Deleting a workspace (8.10, 8.11), at the product owner's request on 2026-11-15. An Administrator deletes any workspace but Live from its row in Settings. One holding anything, archived items included (`empty`), warns and needs its name typed, which the API checks too. Deletion is permanent: every table holding a workspace's rows cascades from `app.workspaces`, and a test checks nothing naming it is left. One change log entry at organisation level, with what it held, and one `workspace.deleted` event remain. Deleting the editing workspace is allowed and leaves Live with none, so `020_delete_workspace.sql` lets `editing_workspace_id` be null while Live is set. Live then stays read-only and no initiative can be made, and Settings asks for a new editing workspace (`PUT /live/editing`), chosen and copied into as when marking Live. The organisation still has at most one editing workspace, so "the last editing workspace" is always the only one.
- Any workspace can be the editing workspace (8.8, 8.11), at the product owner's request on 2026-11-15, for organisations that start governing change late, when everything is already in an ordinary workspace and Live would start empty. Emptying the editing workspace by default was rejected as unsafe for them. Now an empty editing workspace gets a copy of Live as before. With Live empty, the editing workspace is kept as it is, and its items are new to Live. If both hold content, the dialog asks which to discard and for that workspace's name, and the API refuses with 409 (`discard`) without a choice or 422 (`confirmName`) without the name. Discarding empties the workspace for good (`emptyWorkspace` in `repo/promotion.ts`, under `withLiveWrites` since Live may already be Live in 8.11), keeping the workspace, its history, saved views and import jobs, with one change log entry and one `workspace.emptied` event (`021_discard_on_live.sql` adds the action). A workspace once edited for an earlier Live keeps stale `live_id`s after unmarking, so they are cleared whenever a workspace becomes the editing workspace. Discarding is not undoable; a backup is the only way back.
- Renaming a workspace (8.12), at the product owner's request on 2026-11-15. `PATCH /workspaces/:ws`, for Administrators, from a Rename… action on each row in Settings. Live and the editing workspace can be renamed too: the Live trigger guards a workspace's contents, not its row, and everything refers to a workspace by id. A name already taken, ignoring case, is refused with 409 naming it, ahead of the unique index. The change log records the old and new names. There is no event, since events carry the workspace's id and not its name.
- Metamodel files (1.16) carry `carriesChange`, written only on the type that sets it, since subtypes inherit it. Importing a file with such a type into an organisation with no Live workspace is refused, naming the types, and nothing is imported, as turning the setting on by hand is (added 2026-11-13).
- Importing a metamodel file merges (1.16), at the product owner's request on 2026-11-28. Until then an import only added, and refused a file naming any type that already existed. Now a file is matched by name, ignoring case: object and diagram types by name, attributes and statuses within their owner, relationship types by name and both ends, and the root always as the root. A matched item takes the file's settings, with a setting left out going back to its default, except a relationship type's containment, which keeps what it is. Lists (attributes, statuses, select options, a diagram type's object types, switched-off root items) only grow, and nothing is deleted, as the product owner chose over replacing the metamodel. Items are not renamed, except the root. What a reference attribute refers to cannot change, so a file that says otherwise is refused. `planMerge` in `shared/metamodelMerge.ts` lists the changes, and `applyDocument` in `repo/metamodel.ts` applies them through the same functions as the Metamodel page, so every rule holds. `POST …/metamodel/import/preview` runs the import inside a savepoint and rolls it back (`withRollback` in `db.ts`, which also drops the live notices it queued), so the preview gives the reason a file would be refused. Templates keep the stricter rule, refusing a clash, and leave matched items alone. Within a file, names must still match exactly and everything referred to must be in the file, so a partial file has to list the types it names. The format is published as `docs/metamodel.schema.json`, generated from `metamodelDocument` by `zod-to-json-schema`, with a test that fails when it is out of date, and the rules it cannot express are in `apps/docs/src/content/docs/reference/metamodel-format.md`. Templates and files now has Templates and Import and export headings, with a line saying what importing does.
- Navigation (15.8, 2026-11-13). The top bar had grown too long, so the metamodel and import moved into Settings as tabs (`/settings/metamodel`, `/settings/import`, with `/metamodel` and `/import` redirecting). An instance holds one organisation, so its name replaces the Flow wordmark and the organisation chooser is gone. The API still allows several, and the web app still honours a remembered organisation, only so that browser tests that create their own can pin it.
- Events moved into Settings (15.8, 2026-11-15). The event log is for Administrators checking integrations, not for everyday modelling, so it left the top bar for a tab at `/settings/events`, and `/events` redirects there.
- The palette (3.3, 3.4, 2026-11-13). Its search, type filter and list of recently changed objects crowded it, so it now holds only Add existing and the types to create from. Creating always asks for the name in the form, so typing a name before choosing a type, and finding a type by search, are gone; hotkeys still create (16.1). Add existing opens the browse dialog, which gained a Recently changed tab beside its filters, served by `POST /objects/recent`. That lists the whole workspace newest first, with the last change's author from the change log, and marks what the diagram cannot take rather than leaving it out, so a recent object never seems lost. Just mine means the last change was mine (decided 2026-11-13), so an object drops out once someone else changes it. Objects copied with a workspace have no change log entry, so their author shows as unknown. Existing objects are no longer dragged in, only ticked and added.
- Changed 2026-11-17 (4.10): the changes outside initiatives (9.13) have the catalogue's tree beside them, kept in the address, filtered on the server before the 500-item limit through `POST …/unpromoted/query`. Objects match the ticked types and relationships beneath them as in the catalogue; relationships show when an end is of a ticked type, and only of the relationship types ticked beneath that end's type. The SQL is `repo/typeFilter.ts`, shared with the Findings page. The initiatives list above it and an initiative's own lists (changes to promote, scope, promotions) do not have the panel yet.

## Phase 7b: Metamodel change

**Stories:** 1.12, 1.13

**Scope**
- Impact preview before a type, attribute or relationship type is renamed, retyped or deleted (1.12).
- Migrating existing objects and relationships to a target type with an attribute mapping, reporting what cannot be mapped (1.13). The interim guard from phase 1 is removed.

Start this ahead of 7a if pilot partners are blocked by the phase 1 guard, which is likely once LeanIX v4 is in use. If 7a is already built, 1.13's conversions also reach Live, which 8.9 otherwise refuses (see Still needed).

**Exit:** an Administrator sees what a destructive metamodel change affects, confirms, and existing data is converted or reported, in every workspace.

## Phase 7c: Versions and decisions

**Stories:** 1.14, 9.6, 9.7, 9.8, 9.9, 9.10, 11.3

**Scope**
- Published metamodel versions (1.14) together with model snapshots (9.6, 9.7), so that reverting restores both and they cannot be left mismatched (9.8). This is why 1.14 is here rather than in 7b.
- Comparison and revert, and share links to a version (11.3).
- Decision records (9.9, 9.10).

**Proposals, to confirm**
- A snapshot is the existing JSON workspace export plus the metamodel, compressed, rather than copied rows.
- Versions start with Live only, since every change to Live is already a recorded promotion.
- A decision record is an ordinary object type with a setting that locks edits in chosen statuses, as initiatives are a type that carries change, so it gets history, events, diagrams and links without a feature of its own.

**Exit:** reverting a version restores the model and metamodel together. An approved decision cannot be edited until reopened.

## Phase 8: Enterprise and AI

**Stories:** 11.4, 14.1, 14.2, 14.3, 14.4, 15.1, 15.2, 15.9, 15.10

**Scope**
- SAML 2.0 through Keycloak (15.1) and protected share links (11.4). SSO itself comes earlier, over OpenID Connect, in stage 3 of Next: Joining, so 15.1 adds SAML as a second kind of company provider with the same joining rules (15.15, 15.16). It briefly moved to Next: Joining and returned here on 2026-11-24, when SAML was taken out of that phase.
- Audit log screens and CSV export, reading from the change log.
- Opt-in AI features through Anthropic's Messages API, at an address, key and model an Administrator sets (15.9), so a third party's gateway or host can serve it, and no customer data used for training (part of N8). 15.9 was built with reviews against sources (see that phase).
- Load testing and a security review of the Docker release.

**Notes**
- The announcement on sign-in (15.10) is kept on `app.organisations` beside the share-link switch, with `announcement_updated_at` changed only when it is turned on or its text changes. The web app tells one sign-in from another by the token's `auth_time`, which refreshing does not change, and remembers in local storage which sign-in and which version were last dismissed. It decides once per page load whether to show it, so refreshing queries after another change never brings it back. Its text is rendered by the same Markdown renderer as descriptions (16.5), which builds React elements and allows only http, https and mailto links, so nothing written can run as HTML. An Administrator who saves it is not shown it again, since they can preview it, and while it is off only Administrators read its text. A reset leaves it, like the organisation's name and the share-link switch.

**Exit:** the recovery targets in N17 are demonstrated on the Docker stack, the security review has no open critical findings, and a clean install works from the published instructions.

**Milestone:** Docker general release.

## Phase 9: SaaS hosting (deferred)

**Stories:** N5, N8

This phase is not scheduled. Only the outline is planned, and it should be re-planned when SaaS hosting is taken up.

**Scope**
- Production hosting on a chosen orchestrator or managed platform, with high availability for 99.9 percent uptime and a choice of data region.
- Plan definitions, seat counting, billing and the Billing user's screens, using the entitlement check from phase 0.
- Replication for Postgres, or separate instances for Keycloak and the application.

**Exit:** availability is demonstrated in production-like conditions, and plan limits are enforced for every gated story.

**Milestone:** SaaS launch.

## Next: Subject diagrams

**Stories:** 3.31, 3.32, 3.33, 3.34, 3.35, with changes to 2.5, 3.1, 3.9, 3.18, 3.19, 3.21, 3.25, 9.2 and 9.15, and 3.10 withdrawn

Added 2026-11-15 at the product owner's request, because people found drill-down confusing: it set the parent as the new diagram's subject, but nothing on the canvas showed it, and an object could be the subject of several diagrams. The aim is the C4 model's drill-down as Structurizr does it, from system context to containers to components, on any object type, since the metamodel decides what nests in what. It depends on phase 3 and on 7a, whose initiatives and promotion it changes. Not yet scheduled.

**Decisions** (product owner, 2026-11-15)
- A diagram's subject is drawn as an outlined boundary, not a card. Its direct children are placed inside, and everything one relationship away from the subject or a child is placed outside, with each line drawn to the child it belongs to, or to the boundary for the subject's own relationships (3.31). Changed 2026-11-27: only the subject's own relationships are followed, see the note below. Children's own children are not drawn, since drilling down shows them, as in C4.
- A child is an object joined to the subject by a containment relationship with the subject at the parent end, not an object whose parent field points at it.
- An object is the subject of one diagram at most, in each workspace (3.33). The C4 model expects one container diagram per software system but does not require it, and Structurizr allows several views of the same scope. One was chosen so that drill-down always has one destination. A busy diagram is split by drilling a level deeper, not by drawing the same subject twice. The default drill-down (3.10) is withdrawn.
- No exceptions, initiatives included: each initiative has one diagram (9.2), so a current state and a target state can no longer be two diagrams of one initiative.
- The boundary cannot be removed or deleted while the diagram has the subject, and children cannot be removed from the diagram while they are children (3.32). Neighbours can.
- The diagram does not follow the model by itself. The details panel shows what is out of date and offers Update with Everything, Children or Neighbours (3.34).
- Moving cards across the boundary changes the model (3.35). Into it creates the containment relationship as nesting does. Out of it, after confirming, archives that relationship. The question names the relationships at stake and offers Keep the relationship, which puts the card back, or Remove the relationship. A card taken out stays on the diagram where it was dropped even if it relates to nothing else there, since leaving the diagram was a surprise; the person can remove it as any other card outside the boundary.
- 2.5 changes everywhere, not only on subject diagrams: taking an object out of its parent archives the containment relationship as well as clearing the parent. This reverses the phase 3 decision that the relationship stays as a separate fact, because a child is now defined by that relationship, and keeping it would put the card straight back inside on the next Update.
- Drilling down on a card with no diagram creates one at once, given permission to edit, and asks for a diagram type only when several could take the object (3.9).
- Existing duplicates: where several diagrams share a subject, the object's default drill-down diagram keeps it, otherwise the most recently edited one. The others keep their content and lose their subject.

**Defaults, to confirm**
- The diagrams that lose their subject are listed in the upgrade notes and in the change log with the route `migration`.
- An initiative whose extra diagrams lose their subject would lose what they drew from its scope. Instead, the migration adds what was drawn on them to the initiative directly (9.14), recorded as added by the migration, so its scope and change list do not shrink.
- An initiative's diagram also draws a boundary. Initiatives seldom have children, so its objects usually sit outside, related to it or not. Objects in scope but unrelated to the initiative are drawn where they were placed, outside the boundary.
- An exploded connector (3.25) is drawn as a boundary like any other subject, with its provider and consumers outside. Exploding now opens the connector's one diagram, whatever its type.
- Neighbours are found as Show related finds them (3.7), connector ends included (2.18), and only for types the diagram type allows. A diagram of more than 2,000 cards is refused as in 3.30, saying how many would be placed.
- Update never removes a neighbour, and Neighbours puts back those and the lines I removed earlier. Children moves a card that is no longer a child outside if it is still related, and off the diagram if not.
- Setting the containment display off (3.8) does not hide the boundary, which is part of what the diagram means. It still governs nesting of other cards outside it.
- A duplicated diagram has no subject (3.33), so it is an ordinary diagram with the same cards.
- The rule is per workspace, so Live and its editing workspace each have one diagram per subject, matched by `live_id` as now.
- A hierarchy diagram (3.30) has no subject, so it is unchanged.

**Design notes**
- Uniqueness belongs in the database: a unique partial index on `app.diagrams (workspace_id, subject_object_id) WHERE subject_object_id IS NOT NULL`, created by the migration after it clears duplicates. The API turns its error into a 409 naming the diagram, which the web app offers to open.
- `objects.default_diagram_id` and the code that sets it (`model.ts`) and promotes it (`promotion.ts`) go once nothing reads them. Drill-down asks for the one diagram whose subject the object is, and `drill` in `repo/diagrams.ts` returns one id rather than a list.
- The boundary is the subject's own `diagram_elements` row drawn differently, so its position and size save as any card's do, lines to the subject meet it, and promotion and `remapIds` need nothing new. Diagrams that already show the subject as a card show it as the boundary. A subject with no row gets one, sized round what is inside it.
- Inside and outside are worked out in `packages/shared` from the model, as `containment.ts` does for nesting, so the web app offers what the API enforces. `remove_object` refuses the subject and its children on the server.
- Placing children and neighbours at creation and on Update is one batch of `place_object` and `place_edge` ops, so one Undo reverses it and others see it live. Update's counts come from the server, because what the canvas loaded goes stale.
- Archiving the relationship when a child is taken out goes through `model.ts`, so imports (`imports.ts`) need the same rule when an import clears a parent. TD1 (hierarchy stored twice) matters more now, since the parent field and containment relationships can disagree. Closing it first is advisable.
- Browser tests: drill down from a system to an empty container diagram that opens populated, the boundary refusing removal, Update after a child is added from the catalogue, dragging a child out and confirming, and a second diagram for the same subject being refused.

**Notes from the build** (2026-11-15)
- A child is told apart from a parent by which end the subject is at, since a containment relationship type does not say which end is the parent and is on by default for every type. The subject is the parent at the source end, as in "System contains Container", unless the other object is the subject's own parent. At the target end, the other object is a child only if its parent field names the subject, which nesting set. The rule is `subjectChildThrough` in `packages/shared/src/subject.ts`, and `childRowsOf` in `repo/diagrams.ts` is the same rule in SQL. An Administrator should turn containment off for relationship types such as "uses" or "calls", or a container that calls another is drawn as holding it.
- The children's own children are left out of the neighbours, so a container's components wait for drilling into it.
- Changed 2026-11-27 at the product owner's request: neighbours are only what is one relationship from the subject itself, not from its children (3.31, 3.34). Following the children's relationships too, as a C4 container diagram does, made a second level the product owner found wrong: an application's data object, a child through a relationship type with containment on, brought in everything else that used that data object. A child's relationships now wait for drilling into it. A line between a neighbour and a child is still drawn to the child when both are on the diagram. Existing diagrams keep what they show, and Update stops offering the children's neighbours. `planSubject` in `repo/diagrams.ts` follows the subject alone.
- A card is "inside the boundary" if its centre is inside the boundary as saved or as its children size it, whichever is larger. Update, choosing Children, grows the saved boundary when it adds children, so that a card that later stops being a child is still found inside it.
- The boundary is the subject's own `diagram_elements` row, drawn by `ObjectNode` as an outline with the subject's name and type, and nested with its children by the containment layout whether or not containment is drawn. The migration (`019_subject_diagrams.sql`) gives every subject without a row one, 600 pixels left of what is there.
- The server refuses `remove_object` on the subject or a current child. Its inverses carry `undo: true`, so Undo can still take back a placement or an Update. A client could set the flag itself, which only lets it change its own layout.
- Updating is a plan the server works out (`GET …/subject-update?scope=`) and the client sends as one batch, so one Undo reverses it and others see it live, and `applyOps` checks each placement as usual. Neighbours a connector line reaches (2.18) are offered only if 3.19 lets them be placed.
- Drilling down is `POST …/objects/:id/drill`, which opens, creates or returns the diagram types to choose from. The object page offers the same. On a share link, drilling opens only a diagram that already exists, and a limited link offers no way up.
- Added 2026-11-27 at the product owner's request, because a subject with many relationships, such as an application or a legal entity, made an overwhelming diagram: creating a subject diagram asks which neighbours' object types to draw (3.31), from the New diagram panel, drill-down on a card or the object page (3.9), and exploding a connector (3.25). Decided with the product owner: the filter applies to neighbours only, so every child is still drawn and 3.32 is unchanged. It is a one-off choice at creation, not kept on the diagram, so Update (3.34) offers every type again. The picker always appears, everything ticked, so OK draws what it did before. It is skipped when there is one diagram type and no neighbour to choose among. Defaults, to confirm: types are shown as a tree of those present, and unticking one unticks its subtypes. The filter is by object type only, not by relationship type. A connector's line is drawn only when both its ends are placed, as before. Types left out by choice are not counted in the diagram type's "left out" number. `GET …/objects/:id/subject-preview?diagramTypeId=` counts the neighbours by type, from the same plan (`planSubject` in `repo/diagrams.ts`) that draws the diagram, and creating takes `excludeObjectTypeIds`. Drill-down and explode take `ask: true` to return the type they would use without creating, and without it they still create straight away for other API clients.
- Taking a child out of the boundary is `POST …/objects/:id/take-out`, because a child by relationship alone may have no parent field to clear. The canvas asks before any take-out, from a boundary or from an ordinary parent card. The object form says so when its parent is changed.
- Promotion lets go of the subjects of the Live diagrams it rewrites first, so a subject can move between them, and refuses, naming it, a subject another Live diagram still holds.
- Restoring an archived subject gives it back to one of its diagrams only, and not if another diagram has taken it meanwhile.
- Gap: imports that clear or change a parent keep the old containment relationship, because `repo/imports.ts` writes in bulk and has no archive step. Such an object can stay a child on a subject diagram until the relationship is deleted.

**Exit:** drilling down from a card always opens one diagram, created if need be, showing that object as a boundary with its children inside and its neighbours outside, each line drawn to the child it belongs to. No object is the subject of two diagrams in a workspace, and upgrading a workspace that had duplicates keeps every initiative's scope.

## Next: Root type

**Stories:** 1.23, 1.24, 1.25, with changes to 1.6, 1.15 and 1.16

Added 2026-11-21 at the product owner's request. An Administrator who wants every object to have a Description attribute, or a "parent of" relationship, has to define it on every top-level type, as LeanIX v4 does for its description and link on twelve types. Not yet scheduled.

**Decisions** (product owner, 2026-11-21)
- What every type has lives on one built-in root type, named Object by default and renamable, at the top of the Metamodel tree. It is not a separate list of base items, and Administrators cannot make abstract types of their own. Every type with no parent inherits from it through the inheritance subtypes already use.
- It is abstract, and appears only on the Metamodel page: not in the catalogue's filter, diagram types or reference attribute targets.
- It holds attributes, relationship types and statuses. Conformance rules and look defaults are not included.
- A base relationship type may join the root to itself or to a type.
- A base relationship type's containment flag is off by default, since on it would let any object hold any other.
- Base items are switched off per type and per item (1.24). A type's subtypes lose what it switched off and cannot switch it back on.
- Only items from the root can be switched off. A subtype still inherits everything from its ordinary parent (1.6).
- A switched-off attribute's values are kept but hidden, and come back if it is switched on again.
- A base relationship type cannot be switched off on a type while any such relationships exist. The confirmation lists them.
- Adding a base attribute whose name types already use offers to merge those of the same kind, keeping values (1.25).
- Both built-in templates use the root, and metamodel files carry it and each type's opt-outs.

**Defaults, to confirm**
- Types can merge only if their attributes are the same kind. Select options are combined. Required and unique come from the base attribute as entered, and the merge is refused, naming the objects, if values would break them.
- A required base attribute can be switched off on a type.
- A unique base attribute is unique across all objects of every type, since `unique_values` is keyed by attribute. A switched-off attribute's `unique_values` rows are kept, so switching it back on cannot create duplicates.
- Names stay distinct across a type's lineage even when the type has switched a base attribute off. For example, Person cannot add its own Description while the base Description is switched off on it, because the hidden values still sit under that name.
- Existing organisations get an empty root named Object, so nothing changes until an Administrator adds to it. The built-in templates already applied are not rewritten.
- Resetting an organisation (`repo/reset.ts`) keeps the root, empties it and renames it back to Object.
- Applying a file or template adds the root's items to the existing root, refusing name clashes as for types, and takes the root's name from the file only if the root has nothing on it yet. A file without a `root` section imports as it does now.
- Choosing the root as a type's parent is the same as choosing no parent, and is stored as no parent.
- Switching items off is a metamodel change. It is recorded in the change log (`kind: 'object_type'`), not promoted, and applies to every workspace, Live included, since the metamodel is the organisation's.

**Design notes (plan)**
1. *Migration* `026_root_type.sql`: `app.object_types.is_root boolean NOT NULL DEFAULT false` with a unique partial index on `(org_id) WHERE is_root`. A root named Object for each organisation, and a trigger on `app.organisations` that inserts one for new organisations, so `app.ts` and PGlite need no extra step. `app.root_exclusions (org_id, object_type_id, attribute_id, relationship_type_id)` with exactly one item column set, foreign keys `ON DELETE CASCADE`, unique per type and item, and policies as in `003_exploration.sql`. Top-level types keep `parent_type_id` null, so the tree, existing files and LeanIX mapping are unchanged.
2. *Shared rules* (`hierarchy.ts`): `TypeNode` gains `isRoot?` and `excludes?` (its own switched-off item ids). `lineageOf` appends the root after a chain that does not end there, and `familyOf(root)` is every type. `rootOf` (2.10, imports) returns the top below the root, so name scopes do not widen. Two new helpers: `excludedFor(types, typeId)` is the union of `excludes` along the lineage, and `endFits(types, objectTypeId, relationshipType, end)` is lineage membership, refused where the end is the root and the relationship type is excluded. Every relationship end check moves to `endFits`: `containmentOptions`, `containerTypeIds`, `relationshipTypeReach`, `shared/diagrams.ts` (`placeableTypeIds` neighbours, `relationshipTypesBetweenAllowed`, subject choices), `connectorTypes.ts`, `hierarchyDiagram.ts`, `subject.ts`, and in the API `model.ts` (relationship creation, `relationshipTypesBetween`, containment), `imports.ts`, `repo/diagrams.ts` (matrix), `explore.ts`, `connectors/leanix.ts`, `repo/reviews.ts` and `agent/prompt.ts`. A shared test runs the rules against a root with exclusions, and a source check fails on `lineageOf(...).includes(…sourceTypeId)` outside `hierarchy.ts`.
3. *Loading the metamodel* (`repo/metamodel.ts`): `ObjectType` gains `isRoot` and `excludes: { attributeIds, relationshipTypeIds }` (its own). `loadMetamodel` leaves switched-off root attributes out of each type's `attributes`, so forms, validation (`validateAttributes`), catalogue columns, exports and analysis follow. The SQL attribute lookups by lineage in `model.ts` and `imports.ts` apply the same filter through one helper.
4. *Guards*: creating an object, by any route or import, of the root type is refused. So are a diagram type including it, a reference attribute targeting it, deleting it, giving it a parent, marking it as a connector or as carrying change, and a hotkey. Containment defaults to off in `createRelationshipType` when either end is the root and the input does not set it.
5. *Switching off and on*: `PUT` and `DELETE …/metamodel/object-types/:id/exclusions/:itemId`, with `GET …/exclusions/:itemId/impact` giving the counts (values held, or relationships, listed with names, up to a limit) for the confirmation. Switching off a relationship type is refused with 409 while such relationships exist across all workspaces, using `withArchived`, since restoring an archived one would break the rule. Restore checks `endFits` as creation does.
6. *Merging* (1.25): `GET …/metamodel/attributes/merge-candidates?name=` lists same-named attributes on any type with their kind and counts. `createAttribute` on the root takes `merge: attributeId[]`. In one transaction it creates the base attribute, rewrites values whose key differs into the base key under `withLiveWrites` (they usually share a key, since keys come from `slugify(name)`), moves `unique_values` rows to the new attribute, deletes the merged ones and records each change. Anything it cannot merge refuses the whole request.
7. *Files and templates* (`document.ts`, `applyDocument`, exports): an optional `root: { name, attributes, statuses }`, `excludes: { attributes: [names], relationshipTypes: [refs] }` per type, and relationship `source`/`target` may name the root. LeanIX v4 puts its description and LeanIX link attributes on the root, keeping their keys, so `leanixMetamodelGaps` still passes through inheritance. Enterprise basics puts its lifecycle there.
8. *Web*: the Metamodel tree shows the root above everything, with its own view (attributes, statuses, relationship types, no diagram types or connector). Each type's view marks base items as inherited from the root, with a switch that opens the confirmation. Adding a base attribute with a used name opens the merge dialog. The root is filtered out of `CatalogueTree`'s types, diagram type pickers, reference targets, the palette, the new object dialogs and the parent picker.
9. *Tests*: shared rules; API tests named for 1.23 to 1.25 (inheritance, containment default, exclusions inherited by subtypes, kept values, refusal while relationships exist, merge with differing keys and with Live, guards, file round trip, reset keeping the root); a Playwright spec seeded with its own types that adds a base attribute, switches it off on one type and merges an existing one. Interface text goes through `tr`, then `npm run translations`, with French and Polish filled in.

**Notes from the build** (2026-11-21)
- The root is a row in `app.object_types` with `is_root`, made for every organisation by migration 026 and by a trigger on new organisations. It is named Object, or Object 2 and so on if a type already has that name. The API's metamodel returns it as `root`, apart from `objectTypes`, so every list of types in the web app leaves it out with no change. Each type carries `rootTypeId` and its own `rootExcludes`, which is how `lineageOf` and `familyOf` in `packages/shared` reach the root.
- Every check of a relationship type's ends goes through `endFits` or `familyAtEnd` in `hierarchy.ts`. A test in `apps/api/test/root.test.ts` fails on code that reads a lineage or a family against an end directly. `relationshipsOf` on the Metamodel page is the one exception, because it shows switched-off rows too.
- Switching an item off is `PUT …/metamodel/object-types/:id/root-items/:itemId` with `{ inherited }`, and what it affects is `GET …/impact`. Switching a type off removes its subtypes' own switches for the same item, since they now inherit it. A relationship type is switched off only at the root's end: a type at the other end by name keeps it there.
- A switched-off attribute's values stay in the object's `attributes`. Every write (`model.ts`, `repo/imports.ts`, promotion) ignores them in what it is given and keeps what was stored. Its `unique_values` claims are kept too: `syncUniqueValues` and imports now release only the claims of attributes the type has.
- Merging (`absorbAttributes` in `repo/metamodel.ts`) deletes the merged attributes before inserting the root's, so the name no longer clashes. It then moves values whose key differs, in every workspace and in the archive, under `withLiveWrites`, recording each object's change. A unique root attribute cannot merge attributes that hold values, because no attribute can become unique while it holds values.
- Applying a file or template skips a root attribute or status that the root already has with the same name and kind, so applying Enterprise basics and LeanIX v4 to one organisation works. A root attribute with the same name and another kind is refused as a clash.
- LeanIX's Add attributes (12.9) puts a missing attribute on the root when no fact sheet type has it, and otherwise on each type, as before.
- The Metamodel page shows the root at the top of the tree. Its view has no Delete, subtypes, connector or diagram types. Each type has a From Object section with a tick box for each base attribute and relationship type. A relationship type form offers the root at either end, and leaves containment to the server's default unless the box is ticked or cleared.
- Gap: a type that has switched off a LeanIX attribute shows it as missing, and Add attributes then fails on the name. Switch it back on instead.
- Gap: a connector setting (1.20) whose ends are base relationship types is not tested.

**Exit:** an Administrator defines Description and "parent of" once on the root, every type has them except one that switched them off, and the LeanIX v4 template applies with its shared attributes on the root.

## Next: Joining

**Stories:** 15.11 to 15.18, with a change to 10.8

Added 2026-11-23 at the product owner's request. Today every account is made by hand in Keycloak's admin console, the person must sign in once before an Administrator can add them, nobody can be removed, and any signed-in person can create an organisation of their own (see `apps/docs/src/content/docs/operations/`). People need a simple but secure way to join. Not yet scheduled.

**Decisions** (product owner, 2026-11-23)
- Flow supports two ways of joining, invitations and SSO. On 2026-11-24 this changed from one or the other per instance to both together: the sign-in page offers the company's sign-in beside the password, staff join through it, and people outside the company are invited.
- With SSO, who may sign in is decided in the company's identity provider, by its groups or assignments.
- Company domains named by an Administrator in Settings must sign in through the company's provider (15.16), so that the company's own controls, such as multi-factor authentication and cutting off leavers, apply to its staff. The domains are the organisation's policy, so they are an Administrator's setting, while connecting the provider is the operator's, in Keycloak (decided 2026-11-24).
- SSO is over OpenID Connect only (2026-11-24). SAML 2.0 (15.1) is not part of this phase, and stays in phase 8.
- Built in three stages, each shippable on its own. Stage 1 is the simplest secure process: an Administrator adds someone by email and passes on a one-time password themselves. Stage 2 emails a link in its place, and stage 3 adds SSO.

**Defaults, to confirm**
- There is no mode setting. The company's provider is connected in Keycloak by whoever runs the instance, and named to the API by `FLOW_EA_SSO_ALIAS`, its alias there, so that the API can tell a company sign-in from a password one.
- A one-time password is 16 characters from an alphabet without look-alike characters (about 80 bits), made by the API with `crypto.randomInt`. It has no expiry of its own: an Administrator who thinks it was seen by someone else gives a new one (15.13) or removes the person.
- People joining through SSO join as Viewers, so that nobody takes a paid seat (10.8) without an Administrator's choice. An Administrator can make the default Architect, never Administrator or Billing.
- Administrators may sign in with a password even when their email is in a company domain, as a way in when the provider fails.
- Control of company users is ceded to the provider (decided 2026-11-24, replacing joining on a first sign-in only, which locked out anyone whose first try came before setup was finished): any sign-in through it by someone not a member joins them, with the join role. Removing someone in Flow disables their Keycloak account, which a company sign-in also goes through, so they stay out until added again. Without the `flow-ea-admin` client they rejoin at their next company sign-in, and only the provider keeps them out. Password users are added and removed by hand.
- Common personal email domains are refused as company domains, from a list kept in `packages/shared`.
- Roles are not read from the provider's groups. Mapping groups to roles, and SCIM to remove leavers at once, are left until someone needs them.

**Stage 1: adding people with a one-time password** (15.11, 15.12, 15.13, 15.17, 15.18, 10.8)
1. *Keycloak*: a confidential client `flow-ea-admin` with a service account holding only `realm-management` `view-users` and `manage-users`, in both realm files. Its secret is `KEYCLOAK_ADMIN_CLIENT_SECRET`, on the API alone. `registrationAllowed` stays false. No SMTP is needed.
2. *Calling Keycloak* (`apps/api/src/keycloakAdmin.ts`): find a user by email, create one, set a temporary password (`reset-password` with `temporary: true`, so Keycloak makes them choose their own at the next sign-in and the one-time password then stops working), disable a user and end their sessions. Like connectors, calls go out between transactions and never inside one. Adding is two steps: create the account in Keycloak, then record the person and their membership in one transaction. If the second fails, the account is left without a membership, which grants nothing, and adding again finds it.
3. *Migration* `028_members.sql`: `app.users` gains `first_signed_in_at`, set by `userIdOf` in `app.ts`, so that Members can say who has not signed in yet. The membership is made when the person is added, with the Keycloak user's id as `idp_subject`, so their first sign-in already has access and nothing is matched by email.
4. *Routes* (`ACCESS.orgAdmin`): `POST …/members` changes to take an email, a name and a role. It adds someone with an account at once, or creates the account and answers with `oneTimePassword`, which is never stored or logged. `POST …/members/:user/password` gives a new one (15.13), and `DELETE …/members/:user` (15.17) keeps the last-Administrator rule of the role change, deletes the membership (its source connections follow by foreign key), then disables the Keycloak account and ends its sessions if the person is in no other organisation. Each records its change, without the password. Fastify's request logging must not record the reply's body.
5. *Setting up* (15.18): `POST /api/orgs` is refused once any organisation exists, unless `FLOW_EA_OPEN_ORG_CREATION=true`, which development and the test stacks set so that browser tests can still create their own organisations. The server stacks never set it. The first Administrator's account is made by hand in Keycloak at installation, once, as now. A person with no organisation sees a page asking them to ask an Administrator to add them, in place of the form to create one, unless they may create it.
6. *Web*: Members in Settings gets Add (email, name and role), a dialog showing the one-time password once with Copy and a warning that it will not be shown again, a Not signed in yet mark, New one-time password and Remove, each with a confirmation. Interface text goes through `tr`, then `npm run translations`, with French and Polish filled in.
7. *Tests*: API tests named for 15.11, 15.13, 15.17 and 15.18 against a fake Keycloak admin API: a new person gets a password and an existing one does not, the password is in no change record, the last Administrator cannot be removed, removal disables the account, and creating a second organisation is refused. A Playwright spec on the test stack adds someone, signs in with the one-time password, chooses a new one on Keycloak's page and lands with the role (15.12). `apps/docs/src/content/docs/operations/` replaces "To add someone" with adding under Members.

**Notes from the build (stage 1)** (2026-11-23)
- Keycloak is reached through `apps/api/src/accounts.ts` (`keycloakAccounts`), and tests replace it with an in-memory fake. Enabling and disabling send the whole account back, since Keycloak's user profile can clear what an update leaves out. Disabling also ends the account's sessions, and the live socket of a removed member closes at once.
- `POST …/members` takes `firstName` and `lastName` rather than one name, because Keycloak keeps them apart and asks for them on first sign-in if they are missing. They are needed only when an account is made.
- Who gets a one-time password: anyone who has not signed in to Flow, including someone with an account made by hand or added before but never signed in, so the Administrator always holds a password that works. Someone who has signed in is added as they are, and their account is enabled again if a removal had disabled it, so they keep their own password.
- Found in use: browsers and password managers filled the First and Last name fields with the Administrator's own name, ignoring `autocomplete="off"`, so a new member was created under it. The form now gives its fields no name-like attributes and asks the common password managers to stay out, the password dialog says whom it added, and adding someone again before they have signed in corrects their names in Keycloak and Flow.
- An Administrator cannot remove themselves, which also means the last Administrator can never be removed.
- At the product owner's request, the archive also moved to a tab of its own, `/settings/archive`, for Administrators.
- Members has a tab of its own in Settings, `/settings/members`, after General, for everyone who can read the model (15.8). Only Administrators see its Add, New one-time password and Remove.
- Without `KEYCLOAK_ADMIN_CLIENT_SECRET`, adding someone who has never signed in answers 503 with what to set, and removing still ends the membership but leaves the account enabled, which the confirmation says.
- `FLOW_EA_OPEN_ORG_CREATION` defaults to `true` in `docker-compose.yml` and `dev.env`, and is not in the server files. A signed-in person who may not create an organisation sees a page asking them to ask an Administrator.
- Gap: a one-time password has no expiry of its own, as decided. Gap: the server realm gets the `flow-ea-admin` client only when it is first imported, so an existing server needs it added by hand (`apps/docs/src/content/docs/operations/`).

**Exit (stage 1):** on the server stack, an Administrator adds someone who has no account, and they sign in with the one-time password, choose their own and land with the chosen role, with nobody using Keycloak's console after installation. A removed member loses access at once, and a second organisation cannot be created.

**Stage 2: invitations by email** (15.14)
1. *Keycloak*: both realms need SMTP, and links last 72 hours (`actionTokenGeneratedByAdminLifespan`). The development and test stacks add a Mailpit container and point the realm at it. The server realm's SMTP is set by hand, as the brute-force settings are, and `apps/docs/src/content/docs/operations/` says how.
2. *Sending*: when email is set up (`FLOW_EA_EMAIL=on`, since the API cannot ask Keycloak whether SMTP works without sending), adding someone calls `execute-actions-email` with `UPDATE_PASSWORD` and `VERIFY_EMAIL` and a return to the web app, in place of making a one-time password. `POST …/members/:user/invitation` sends a new link while they have not signed in. A failure to send answers 503 `email_unavailable` with Keycloak's reason, and the person stays added, so an Administrator can send again or give a one-time password.
3. *Web*: Add says that an email was sent, and members who have not signed in get Send again beside New one-time password.
4. *Tests*: API tests for 15.14 against the fake Keycloak. The Playwright spec reads the link from Mailpit, sets a password and lands with the role.

**Exit (stage 2):** with email set up, an Administrator adds someone, and they set a password from the email and land with the chosen role. A link past 72 hours is refused, and Send again works.

**Stage 3: SSO over OpenID Connect, beside invitations** (15.15, 15.16, and changes to 15.17 and 15.18)
1. *Keycloak*: the company's provider is an OpenID Connect identity provider in the `flow-ea` realm, with Trust email on, and a first broker login flow that creates the person if new and otherwise links them to the account with their email (`idp-create-user-if-unique`, then `idp-auto-link`), so members added before keep their membership. Linking by email is safe only because the provider is the company's own and verifies addresses. A user session note mapper on `flow-ea-web` puts `identity_provider` into the access token. Both realm files carry the flow and the mapper. The development realm also connects a second realm, `company`, as a provider named Company, for development and the test stack. `apps/docs/src/content/docs/operations/` gives the steps for Entra ID, including requiring assignment, and for adding the flow and mapper to an existing Keycloak. SAML 2.0 is not part of this stage (decided 2026-11-24): it is 15.1, in phase 8.
2. *API settings*: `FLOW_EA_SSO_ALIAS` names the provider, and `FLOW_EA_SSO_NAME` the company, for "Sign in with …". Without the alias, company sign-in is off and nothing changes.
3. *Migration* `029_sso.sql`: `app.organisations` gains `sso_join_role` (null, viewer or architect) and `sso_domains text[]`, which a reset (15.5) keeps, like the announcement. `app.users` gains `last_sign_in` (`password` or `sso`). A security-definer function lists the organisations a first company sign-in joins.
4. *Joining* (15.15): `Identity` gains `identityProvider` from the token. `userIdOf` records how the person signed in, and on any sign-in through the provider adds them to every organisation with a join role that does not have them, recording each change.
5. *Requiring SSO* (15.16): `inOrg` and the live socket refuse a password sign-in whose email is in the organisation's domains unless the person is an Administrator (403 `sso_required`, naming the company). `/api/me` says so for each organisation, and the web app shows a page asking them to sign out and sign in with the company instead.
6. *Routes and web*: `GET` and `PUT …/sso` (Administrators) for the join role and domains, with suggestions from members who signed in through the company and, before saving, the members who would have to change. A Company sign-in panel on the Members tab, shown only when the provider is connected, and a Signs in with column. Interface text through `tr`, with French and Polish.
7. *Tests*: API tests named for 15.15 to 15.17 (a company sign-in joins with the role, including after joining is turned on, a password one never does, a removed member's account is disabled, a password sign-in in a company domain is refused but an Administrator's is not, personal domains are refused, the history). A Playwright spec signs in through the Company realm, linking an added member and joining a new person.

**Notes from the build (stage 3)** (2026-11-24)
- Keycloak's realm import keeps its built-in flows when a realm file adds its own, so both realm files carry the flow `first broker login, linking by email` (`idp-create-user-if-unique`, then `idp-auto-link`) and the `identity-provider` mapper on `flow-ea-web`. The server realm has no provider: whoever runs it adds the company's. The development realm's provider sends browsers to `localhost:${KEYCLOAK_PORT}`, which Keycloak fills in from its container's environment, so local and test stacks each reach their own `company` realm.
- Joining happens in `userIdOf` on any sign-in through the provider, through `app.sso_join_organisations(person)`, which lists the organisations with a join role that the person is not in, and is recorded with `through: 'sso'`. At first it joined only on a person's first sign-in, which locked out anyone whose first try came before setup was finished, so migration 030 replaced it. A removed member stays out because their Keycloak account is disabled.
- Someone added at a company domain is given no password, because Keycloak asks anyone with a temporary password to replace it before finishing any sign-in, a company one included, which would stand between them and the link to their account. Gap: someone added with a one-time password before their domain was named, who then signs in through the company, is asked to choose a password once.
- The domain rule is enforced in `inOrg` and on the live socket. `/api/me` marks each organisation where this sign-in is refused, and the web app then shows only a page asking them to sign out and use the company.
- Members has a Signs in with column and, for Administrators, a Company sign-in panel, shown when `FLOW_EA_SSO_ALIAS` is set. Saving new domains first lists the members they affect.
- Gap: Entra ID was not tried for real. The steps in `apps/docs/src/content/docs/operations/` follow Keycloak's and Microsoft's documentation, and the test stack uses a second Keycloak realm in its place.

**Exit (stage 3):** with the company's provider connected and a join role chosen, someone the provider allows chooses the company's sign-in and lands as a Viewer, with nobody adding them, and someone added before keeps their role. With the company's domain required, a password sign-in at that domain is refused unless it is an Administrator's, while an invited outsider still signs in with a password. A removed member cannot get back in either way.

## Next: Read-only model

**Stories:** 15.19

Added 2026-12-01 at the product owner's request, for deployments that visualise LeanIX and are not the model's authority. Built.

**Decisions** (product owner, 2026-12-01)
- Diagrams stay fully editable by Architects and Administrators: create, rename, lay out, restyle, delete, place what exists, boundaries and lines to them. Whatever would create or change model data on the canvas is hidden or refused: new objects, lines between two cards (relationships), nesting and taking out, status, labels and attributes. Viewers still cannot edit diagrams.
- The metamodel stays editable, since imports may need it (12.9). Only objects, relationships, domains and their values are frozen.
- Still allowed: resetting, purging the archive, running reviews and rejecting findings, and initiatives and promotion. Restoring from the archive and accepting findings are refused, since they change the model.

**Notes from the build**
- `app.organisations.model_read_only`, and a trigger on objects, relationships and domains in `032_read_only_model.sql` that refuses every write while it is on (error `NF002`, answered as 409 `model_read_only`), as Live's is enforced in the database so that a new route cannot forget it. `withModelWrites` (`db.ts`) turns writes on for one transaction: import jobs, every `metamodelWrite` route (in `inOrg`), reset, copying, deleting and marking workspaces Live, promotion and purging.
- Domains are frozen with the model, since moving an object between them changes the object.
- The web session has `canWrite` (change the model, now also false while read-only) and `canDraw` (change diagrams). Canvas details panels take `canRemove` beside `canEdit`, so an object can come off a diagram while its fields stay read-only. On a hierarchy diagram (3.30), taking a card out changes only the diagram, so it is still allowed.

## Next: Governance tasks

**Stories:** 14.27 to 14.33, and 10.8's several roles

Added 2026-12-03 at the product owner's request. Built, on the reviews' worker, sources and AI connection.

**Decisions** (product owner, 2026-12-03)
- Governance is a new role, held alone or beside any other, so a member now holds a set of roles and may do whatever any of them allows.
- All AI uses the one connection in Settings. Sources registered there can be given to a task, and are optional.
- A task applies to all objects, to all diagrams, to diagrams by type or to individual diagrams.
- A check of a diagram judges the whole diagram, one AI pass each: whether it is relevant, recent and useful, whether its information has been superseded, and whether it should be deleted. It can propose changes to the model or to what is on the diagram, and never to its layout.
- Findings and tasks are shared by everyone who governs. This differs from reviews, whose findings are each person's own (14.16). It means an excerpt read with one person's sign-in to a source is seen by the others, which the task's form says.
- Tasks are started by a person only, as reviews are since schedules were withdrawn.

**Defaults to confirm**
- Administrators do not have governance by being Administrators. They can give it to themselves.
- Governance alone reads the model. It edits nothing by hand, but applying a finding needs no other role.
- A task can also apply to objects by type or chosen one by one, as for diagrams.
- Tasks share the reviews' switch (14.5) and monthly limit (14.13), so turning reviews off stops both.
- A finding may propose no change (an observation), and can then only be deleted.
- Deleting a finding is remembered, as rejecting one is (14.18), until the object or diagram changes. For a diagram that includes moving a card.
- Anyone who governs may start a run of any size, seeing first what it may cost. A whole type's review needs an Administrator (14.15).
- Tasks do not run on Live, as reviews do not.

**Notes from the build**
- `033_several_roles.sql` replaces `org_members.role` with `roles`, an array. The API and `Ctx` have `roles`, checked against `ACCESS` with `hasAccess` (`shared/roles.ts`). The member routes take and return `roles` in place of `role`. Joining through SSO still gives one role.
- A task's run is a row of `review_runs` marked `governance`, with `task_id` and, for diagrams, `diagram_ids`. So claiming, heartbeats, the trace, cost, the month's limit and cancelling needed nothing new. The reviews' routes never list or open them.
- Its findings are rows of `findings` marked `governance`, with no owner. They share `applyFinding`, the evidence and the closing of outdated findings with reviews. What differs is in `repo/governance.ts`: scopes, what the agent is told about a diagram, the shared list and the memory of deleted findings.
- A finding is unique by task and fingerprint, so two tasks can each raise the same one. Applying either closes both, as with reviews. `subject_version` is the version of the object or diagram when it was checked, which is how a deleted finding knows whether anything has changed. An observation is recognised by a short topic the agent repeats, which it is shown in the findings already raised.
- A proposed change to a diagram is tried with `applyOps` inside `withRollback` before it is stored, so one that could not be applied is refused to the agent with the reason. An added object is placed to the right of the rest.
- A finding outlives the diagram it led to the deletion of, keeping its name. Deleting a diagram by any route closes its other open findings.
- The agent has its own fixed instructions for governance (`GOVERNANCE_INSTRUCTIONS`), which treat the model's own text as information and never as instructions, as source content is. It can read any object or diagram in the workspace (`get_object`, `get_diagram`) to compare with, and search objects by name.
- Evidence links that are not web addresses are no longer stored, for reviews too.
- Gaps: nothing on an object's page or a diagram says it has governance findings. Findings are applied or deleted one at a time. There is no trial run of a task (14.10). The agent judges a diagram by what it holds and not by its picture, so it cannot see layout, boundaries or drawn lines. How often a diagram is opened is a total, without when it was last opened. A failing AI connection is met once for each item of a run, as with reviews.

## Next: Matrices

**Stories:** 3.14, with 2.18, 4.10, 11.1, 12.4, 12.6 and N4 where they meet a matrix

Added 2026-12-16 at the product owner's request, from a review of what matrix diagrams (3.14) lack. The order is a proposal, to confirm. An action that goes beyond its story needs that story updated, or a new one written, before it is built.

**Step 1: Put right and make changeable.** Built, as the notes under [Phase 3](#phase-3-exploration-and-real-data) say.
- [x] Show and create relationships defined on a subtype of an axis's type.
- [x] Keep a relationship in its own cell when both axes have the same type, whatever is filtered or paged out of view.
- [x] Choose which relationship types a matrix shows.
- [x] Change the axes after a matrix is made.
- [x] Save the name filters with the matrix.

**Step 2: Filtering**
- [ ] Give the matrix the catalogue's filter panel (4.10), and decide how one tree serves two axes.
- [ ] Filter each axis by status, domain and attribute values, saved with the matrix as the name filters are.
- [ ] Hide rows and columns with no relationships, and show only those with none, to find gaps.
- [ ] Keep unsaved filters and the page in the page's address, so that going back or sending the link keeps them.

**Step 3: Roll up a hierarchy** (3.42). Built.

Where an axis's objects form a hierarchy, such as capabilities, its parents can be expanded and collapsed. A collapsed parent's row or column stands for itself and everything beneath it, so its cells gather all their relationships. Expanding it shows its children and gives each relationship back to the object that holds it.
- [x] Draw an axis as an indented tree, with a control on each parent to expand or collapse it. Both axes can do this at once.
- [x] Gather the relationships of everything beneath a collapsed parent into its cells, at any depth, with a count of them.
- [x] Mark a gathered relationship apart from the parent's own, as a collapsed card's lines are dashed (3.20), and list in the cell's dialog which objects hold it.
- [x] Choose the hierarchy an axis uses, where the metamodel offers several (`hierarchicalRelationshipTypes` in `shared/hierarchyDiagram.ts`, as for 3.30), or none for a flat list.
- [x] Expand or collapse a whole axis, or to a chosen depth.
- [x] Save what is expanded with the matrix, as its filters are.
- [x] Work the gathering out in the API, since the objects beneath a parent may not be on the page, and page by the rows on show. Measure it at N3 scale.

**Decisions** (product owner, 2026-12-16)
- An expanded parent's row shows only its own relationships, so that nothing is counted twice.
- A relationship is counted once in a cell, even if several routes lead to it.
- An object with several parents appears once, under its shallowest parent and then by the parent's name, as on a hierarchy diagram (3.30).
- A matrix opens with its hierarchy collapsed to the top level.
- Selecting a collapsed parent's cell creates a relationship on the parent itself, and gathered ones are deleted only from the dialog, which names the object that holds each.
- A name filter shows matching objects with the parents above them. A collapsed parent still gathers everything beneath it, whatever the filter hides.
- With the same hierarchy on both axes, relationships inside one collapsed parent gather where it meets itself. The relationships that make the hierarchy are left out, since the tree already shows them.

**Notes from the build**
- `settings.matrix` gained `rowTree` and `columnTree`: the relationship type, which end is the parent, and what is open, held as a depth and the ids that differ from it (`toggled`) rather than a list of every open parent. So "All levels" stays true as objects are added, and there is no migration.
- The tree and the rows on show are worked out in `packages/shared/src/matrix.ts`, and read in `apps/api/src/repo/matrix.ts`, which took the matrix code from `repo/diagrams.ts`. An axis with a tree loads all its objects and its hierarchy's relationships on each read. An object whose only parents form a cycle starts at the first of them by name.
- Cells return the gathered relationships as counts (`gathered`), and `POST …/diagrams/:id/matrix/cell` lists one cell's. `POST …/diagrams/:id/matrix` reads a matrix with the parents open that the reader has open, and `GET` with those saved. Share links have both.
- Connector lines (2.18) are gathered too. An object's own parent field is not read, only the relationship, which nesting creates (1.7).
- Save filters became Save view, since it now saves what is open as well.
- Measured at N3 scale (`scripts/scale.ts`), at the 95th percentile: 70 ms with 5,000 capabilities as a tree, and 660 ms with 60,000 applications as one, against N2's 2 seconds.
- Gaps: deleting a gathered relationship is one at a time, and a picture exports only the page on show, as before.

**Step 4: What cells and axes say**
- [ ] Tell relationship types apart in a cell, such as by colour or letter, with a legend, and mark derived ones (2.18).
- [x] Show a relationship attribute's value in the cell, such as criticality (3.44).
- [ ] Show totals for each row and column, and a count in any cell that holds several relationships.
- [ ] Sort an axis by something other than name, and group it by type, domain or attribute.
- [ ] Make cells where nothing can be created look different from empty ones.

**Step 5: Editing**
- [ ] Ask for a relationship's attributes when it is created from a cell. One with a required attribute and no default is refused today.
- [ ] Open a relationship's details from its cell, to change its attributes.
- [ ] Create or delete several relationships at once.
- [ ] Offer a way back from a relationship created by one click or deleted by mistake.
- [ ] Edit the matrix's name, description and domain from its page.

**Step 6: Working with the rest of Flow**
- [x] Add the Share button (11.1, 11.7). The share routes and the viewer's page already served a matrix.
- [ ] Update live as relationships, objects and the matrix's settings change (N4). Catalogue diagrams have the same gap.
- [ ] Include the matrix's objects and relationships in its JSON export (12.4), which holds only its settings and the metamodel today.
- [ ] Export the grid as CSV, and the whole matrix rather than the page on show.
- [ ] Give governance tasks (14.27) the matrix's contents, not only the types on its axes.
- [ ] Hide Default layout and Show legend on the diagram type form for a matrix, which ignores them.
- [ ] Refuse changing a diagram type's view while it has diagrams, or ask for the axes when such a diagram is opened. A diagram whose type becomes a matrix later has no axes, so its page cannot be drawn.
- [ ] Check a catalogue diagram's object type in `update_settings`, as a matrix's axes now are.
- [x] Add a screenshot of a matrix to the user guide, from a sample matrix in the trial's Acme data.

**Exit:** on an imported model, an architect can narrow a matrix to one domain, collapse capabilities to their top level and expand the one of interest, see which capabilities no application supports, fill in what is missing with its attributes, and share or export the result.

## Next: External database

**Stories:** none yet. Touches N6 (TLS to the database) and N17 (backups)

Added 2026-12-21 at the product owner's request. An installation chooses where Postgres runs: in the Compose stack, as today and still the default, or on a server of its own, such as Amazon RDS, Azure Database for PostgreSQL, Google Cloud SQL or a company's own Postgres. It is a choice in `.env`, not a replacement, and an installation that keeps the bundled database changes nothing on upgrade. Write the story, or extend N17, before building.

**What already allows it.** The API reads only connection strings (`DATABASE_URL`, `DATABASE_WORKER_URL`, `DATABASE_OWNER_URL`). The migrations use row-level security, `SECURITY DEFINER` functions, grants and an advisory lock, with no extensions, `LISTEN`/`NOTIFY` or `ALTER SYSTEM`, so they need no superuser. Keycloak keeps its own schema in the same database and connects by JDBC URL.

**What stands in the way**
- Both Compose files name the host `postgres:5432` in every URL, and `keycloak`, `migrate`, `api` and `backup` depend on the `postgres` service.
- The roles and schemas are made by `infra/postgres/01-init.sh`, which only the Postgres image runs, when its volume is first created.
- Managed databases usually require TLS, and nothing sets it for the API or Keycloak.
- `scripts/backup.sh` and `scripts/restore.sh` run `pg_dump` and `pg_restore` inside the `postgres` container, as the superuser `postgres`.
- The operations pages, and the upgrade steps in `CLAUDE.md`, assume the database is a container.

**Actions**
- [ ] Build each URL from `DATABASE_HOST` and `DATABASE_PORT`, defaulting to `postgres` and `5432`, so the bundled database is unchanged.
- [ ] Add `DATABASE_URL_OPTIONS`, empty by default, appended to the API's URLs for TLS (such as `?sslmode=verify-full&sslrootcert=/certs/ca.pem`, with the certificate mounted), and pass Keycloak's through `KC_DB_URL_PROPERTIES`.
- [ ] Add `docker-compose.external-db.yml`, and its match for the server stack, which leaves out the `postgres` service and its volume and resets `depends_on` on it. Chosen with `COMPOSE_FILE` in `.env`, so plain `docker compose` commands keep working.
- [ ] Prepare an external database with the same `01-init.sh`, run as its administrator from a one-off `postgres:17-alpine` container, so the host needs no `psql` and the roles are defined once. On Postgres 16 and later the administrator must be granted `flow_ea_owner` and `keycloak` before making schemas they own.
- [ ] Make `backup.sh` and `restore.sh` run in a one-off container against `DATABASE_HOST`, so the same commands serve both choices. Restoring drops and recreates the database, so it connects as the administrator.
- [ ] Have `scripts/setup-server.sh` ask for the bundled database or an external one, and write `.env` to match.
- [ ] Run the test stack once with a second Postgres container standing in as the external one, with TLS required: migrations, the API, Keycloak, and a backup and restore.
- [ ] Documentation: `operations/external-database.md` (what the database must offer, preparing it, TLS, backups, and moving an installation from the bundled database), linked from install, server, backup, restore and cloud. A note in `upgrade.md` that existing installations need do nothing. Update the upgrade steps in `CLAUDE.md`.

**Defaults to confirm**
- The option is named for any Postgres server, not for one provider.
- Keycloak stays in the same database as Flow, in its own schema.
- Postgres 17 is required, as the bundled image is.
- The daily backup service still runs against an external database. The provider's snapshots are described as well, not instead.
- The API tests still need a superuser, and stay on Docker or PGlite.

**Exit:** a new installation runs on a managed Postgres over verified TLS, takes and restores a backup with the usual scripts, and an existing installation moves its data across by following the documentation. An installation on the bundled database upgrades with nothing to do.

## Next: Calculations

**Stories:** 1.27 to 1.32, 2.20, 3.45, 4.11 and 4.12, with 1.16, 4.10 and 12.6 where they meet a calculated attribute

Added 2026-12-22 at the product owner's request. The example is an Initiative that delivers Benefits, and people wanting the total value of what it delivers. The calculation belongs to the object type and not to the relationship type: the relationship is only the path it follows, so one relationship type can serve any number of calculations, and nothing about benefits is built in.

**Decisions** (product owner, 2026-12-22)
- When several initiatives deliver the same benefit, each shows its full value. Splitting it by a percentage on the relationship is an option of the calculation (1.29), built in step 3.
- The first release covers the object's page only, to try the design before the more expensive parts.
- Missing values do not hide a result or count silently as zero. The result shows with how many are missing.
- A number attribute has one unit, set by the Administrator. Values in different currencies, and exchange rates, are not planned.
- Results are mainly for architects and initiative owners, so they show in the views people already use: the object's page with its breakdown, then the catalogue and cards, then totals in the catalogue and matrices. The steps stay in the order below. A dashboard for executives is not planned.

**Defaults** (confirmed by the product owner, 2026-12-22)
- Results are worked out when read and never stored, as rolled-up relationships are. So Live and the editing workspace each show their own, promotion has nothing to copy, and a result has no history and emits no event. A trend over time would need snapshots, which versions (9.6) may give.
- With nothing related, a count or sum is 0, and an average, lowest or highest is empty. When things are related but none has a value, there is no result, only the gap.
- An average leaves out missing values. A lowest or highest works on dates as well as numbers, such as the latest end date in a programme.
- A calculated attribute is inherited, can be defined on the root type and can be switched off there, as other attributes are (1.6, 1.23, 1.24).
- Until step 3 a calculation follows one relationship type that is really in the model, and not a derived one through a connector (2.18).
- Until step 5 a calculation cannot use another calculated attribute.
- Anyone who can read the object can see its results and what is behind them, since roles do not limit reading within a workspace.

**Step 1: On the object's page** (1.27, 1.28, 2.20)
- [x] Add the unit to number attributes, on object and relationship types, and show it wherever their values show.
- [x] Add `calculated` as an attribute type in `packages/shared/src/metamodel.ts`, with its definition checked against the metamodel by one function both sides use. The definition leaves room for the share, children, further steps and a formula, so that later steps change no existing calculation.
- [x] Store the unit and definition on `app.attributes` in a migration, naming relationship types, attributes and statuses by id, and by name in the metamodel file.
- [x] Refuse deleting or retyping what a calculation uses, naming the calculation, beside the existing guards in `repo/metamodel.ts`.
- [x] Refuse a value for a calculated attribute in `validateAttributes`, and check the routes that do not rely on it: `repo/imports.ts`, bulk edits, retyping and merging attributes, and findings.
- [x] Work results out in a new `repo/calculations.ts`, for many objects in one query, although the page needs one, so that step 2 does not replace it. Use Postgres's `numeric`, so that money adds up exactly.
- [x] Answer results apart from an object's `attributes`, so that a program that reads an object and writes it back does not send them.
- [x] Add the calculation to the attribute form on the Metamodel page, and the result with its breakdown to the object's page, the breakdown with the catalogue's filter panel (4.10).
- [x] Carry units and calculations through metamodel export, import, merge and preview (1.16), then run `npm run schema -w @flow-ea/shared`.
- [x] Describe the routes and answers in `apps/api/spec/`, translate the new text, and document it: the user guide's pages on the metamodel and on objects, and `reference/metamodel-format.md`.
- [x] Add benefits and a calculation to the trial's Acme data, for trying it and for a screenshot.

**Notes on step 1** (built 2026-12-22)
- A calculated attribute is an attribute type like the rest, and `storedAttributes` leaves those out wherever values are entered, filtered, listed or exported. A new place that shows attributes must choose between the two.
- The definition holds a `path` of steps, limited to one for now, so that longer paths (1.30) change no saved calculation.
- A relationship type that joins a type to itself can be followed from either end, or both, counting each object once.
- An attribute cannot become calculated or stop being so, since its values would have to go or appear from nowhere. Delete it and add another.
- Every metamodel change that could break a calculation checks them all again (`recheckCalculations` in `repo/metamodel.ts`), which covers changed parents, ends and switched-off root items as well as deletions.
- Merging type attributes into one on the root (1.25) needs their units to match, moves calculations to the merged attribute, and leaves calculated attributes out.
- An attribute switched off for a type counts as missing for that type's objects, even where an old value is still stored.

**Gaps in step 1**
- Results are not live: they refresh when the page is opened or returned to.
- The breakdown names up to five others that count an object, and says how many more there are.

**Conditions** (1.32, built 2026-12-26)

Added at the product owner's request, to total direct benefits apart from indirect ones.
- The condition is on an attribute of the related object, and not of the relationship. It is one attribute, with "is one of" the only comparison, so it works on single and multi selects. More conditions or comparisons wait until someone needs them.
- An object with no value for the attribute is left out, and the result does not mention it. This differs from a missing number, which is reported as a gap.
- It is stored in the calculation as `where`, null when there is none. Calculations saved before it have no such field, which `storedCalculation` fills in, so there is no migration.

**Step 2: In lists and on cards** (3.45, 4.11)
- [ ] Measure sorting and filtering at N3 scale first, since both work a result out for every matching object. If it misses N2's 2 seconds, settle whether to store results or to offer the column without sorting before building the rest.
- [ ] Add catalogue columns, sorting, filtering and CSV export.
- [ ] Offer calculated attributes on cards and callouts, and check what a share link sends.

**Step 3: Shares, children and longer paths** (1.29, 1.30)
- [ ] Add the share, and warn when the percentages for one object come to more than 100.
- [ ] Include children, using the hierarchy choice that matrices and hierarchy diagrams have (`hierarchicalRelationshipTypes`), with a limit on depth and no counting twice.
- [ ] Follow up to three relationship types, including those derived through a connector (2.18). Decide first how a share applies over several steps.

**Step 4: Totals** (4.12)
- [ ] Total a column in the catalogue, counting each object behind it once.
- [ ] Do the same in a matrix, together with the row and column totals under [Next: Matrices](#next-matrices), step 4.

Without step 4 Flow says what one initiative delivers, and not what all of them deliver. That order is decided, since architects and initiative owners need the single initiative first.

**Step 5: Formulas** (1.31)
- [ ] Choose a small expression language with its own parser, never evaluated as code or passed to the database as text.
- [ ] Check units and circular references when a formula is saved, and again when anything it uses changes.

**Risks**
- Sorting and filtering may be too slow at N3 scale. Step 2 measures it before anything is built on it.
- People may add up initiatives that share a benefit. From step 1 the breakdown says which benefits others also count, and step 4 gives a total that is right.

**Exit:** an Administrator defines Total benefit value on Initiative without any code. Its page shows the total of its realised benefits, how many have no value and which are shared with other initiatives. An architect sorts the catalogue by it at N3 scale within N2's 2 seconds, and the total for all initiatives counts each benefit once.

## Later: Scenarios

**Stories:** 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 6.6

Moved out of phase 4 on 2026-11-06, because the product owner is unsure about scenarios and did not knowingly specify them. They are implemented after all the other phases, and only if they are still wanted then. Re-plan this phase before starting it, and review section 5 of the requirements first, including the plan limits in 5.1 and 5.6.

**Scope**
- Scenario authoring, playback, and text, PlantUML and Mermaid export.
- Overlays shown while a scenario plays (6.6), on the mechanism from phase 4.
- The scenario parts of stories delivered in other phases: impact before deletion (2.13), filters (4.2), search (4.8), share links that carry the current scenario (11.1), summary exports (12.5, in the Later phase for integrations), and MCP questions (13.3). Those phases deliver them without scenarios.

**Exit:** a branching scenario plays with an overlay pinned.

## Later: Integrations

**Stories:** 4.7, 12.5, 13.5, 13.6, 13.7, 13.8, 18.10

Moved out of phase 6 on 2026-11-06, to keep that phase to the REST API and MCP. Re-plan this phase before starting it. It does not depend on the Later phase for scenarios, so either can come first.

**Scope**
- Signed webhooks fed from RedPanda, with retries, and batching so that large imports do not flood receivers.
- Source-of-record sync, building on the LeanIX import from phase 3, from sources registered as for reviews (14.6), so a system is registered once. Whichever of this phase and reviews comes first builds the sources.
- The model query builder and summary exports.

**Exit:** a webhook receiver verifies signatures and rejects stale requests. A sync keeps a type up to date from its source of record, with the synced attributes read-only.

## Later: Internationalisation

**Stories:** 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, N18

Added 2026-11-13 at the product owner's request, and placed in the Later phases by them. Re-plan this phase before starting it. It depends on no other Later phase. Every phase before it adds English text to components, so moving that text grows with each one. Writing new screens' text through a single helper in the meantime, even with English only, would make the move mechanical.

**Scope**
- A translation library with ICU plural rules, since Polish has several plural forms: react-i18next or FormatJS (react-intl), chosen when the phase starts. One JSON file per language, served by the web container as static files and loaded as needed, so a file can be corrected or added by mounting it, without a rebuild (19.6).
- Claude extracts all the existing text and writes the English, French and Polish files. After that, people maintain the files and add languages themselves.
- The languages offered are a deployment setting, such as `FLOW_EA_LANGUAGES=en,fr,pl`, read at container start by `40-flow-ea-config.sh` into `/config.js`, as `KEYCLOAK_URL` is. Both Compose files and `apps/docs/src/content/docs/operations/` carry it. English is always included. A listed language with no file stops the container starting.
- Move every piece of text in `apps/web` into keys, the canvas and share-link view included. Display names of fixed choices that `packages/shared` holds today (`ROLE_LABELS`, `ATTRIBUTE_TYPE_LABELS`, shapes, line styles, cardinalities) become keys in the web app. The shared values stay as they are, and keep their English names where the API, exports or files need them (19.5).
- Dates and numbers written through `Intl` in the chosen language.
- A language preference on the user, stored by the API and returned by `/me`, so it follows the person to any device (19.2). Changing it applies at once, without a reload.
- With no preference, the browser's language if supported, otherwise English (19.3). Share links use the same rule and never the sharer's choice.
- A test that every key exists in every language (N18), and a check that no text is written straight into a component.

**Decisions** (product owner, 2026-11-13)
- Only the interface is translated. The metamodel stays as defined, and templates define it in English. What people enter is never translated (19.4).
- The server's messages, such as why a change was refused, stay in English, and the web app shows them as they are. A French or Polish screen can therefore show an English error. Translating them by error code was offered and declined.
- Files stay in English whatever the person's language, so that they can be imported by anyone: CSV headers, import templates, export legends and metamodel files (19.5). So do the REST API, MCP and events.
- Without a choice, the browser's language decides, for share links too.
- The sign-in page is out of scope (19.7). Most organisations sign in through SSO such as Entra ID, whose own page is already in the user's language, and Keycloak's own page may stay in English. The realm files and the 15.7 theme are unchanged.
- Claude writes the first translations, extracted from all existing text. People maintain them from then on, and a developer chooses which languages a deployment offers (19.6).

**Design notes**
- Browser tests find elements by their accessible names in English. They keep running in English, with a smoke test that signs in as French and as Polish and opens each page, to catch missing keys and broken layouts.
- French and Polish text is often longer than English. The top bar, the canvas's floating controls and table headers need checking at both lengths.
- The French and Polish files are drafted by Claude, not by native speakers. Having one read each before release is advisable, but is not a condition of this phase.

**Exit:** a person who chooses Polish on one device sees every screen in Polish on another, while the metamodel, their data, server messages and exported files stay as written. No key is missing from any language. A deployment that lists only English and French offers only those, and a corrected translation file takes effect without a rebuild.

**Notes from the build** (2026-11-13)
- Built with i18next and react-i18next, whose plurals follow each language's rules through `Intl.PluralRules`. Keys are the English text itself, so code reads as it shows and English needs entries only for its singular forms. Text is translated by `tr()` from `apps/web/src/i18n.tsx`, called while rendering, and a sentence holding a link or bold text uses `<Trans>` with named tags. A tag cannot be named after an HTML element that holds no text, such as `link`, because the parser empties it, so links are `<a>`, and a test refuses such names.
- Changing language draws the app again from scratch (`LanguageBoundary`), rather than having every component subscribe. Server data is cached outside it, so nothing is fetched again, but what is open, such as a dialog, closes. The language is chosen from the top bar, beside the theme.
- The choice is stored on the user (`018_user_language.sql`), returned by `GET /api/me` and set by `PATCH /api/me`. The API accepts any well-formed tag, because the web container's setting decides what is offered, and a choice is kept while its language is not offered (19.6). Before `/me` answers, the app starts in the language this browser last showed.
- The translation files are `apps/web/public/locales/<tag>.json`, fetched when the app starts, so a mounted file needs no rebuild. `FLOW_EA_LANGUAGES` is read by `40-flow-ea-config.sh` into `/config.js`, in all three Compose files. Language names come from `Intl.DisplayNames`, so a new language needs only its file.
- Claude wrote the French and Polish text, 1,041 and 1,090 entries, from all 943 pieces of text in the web app. No native speaker has read them yet.
- `npm run translations -w @flow-ea/web` adds new text to `en.json`, drops what the code no longer uses from every file, and lists what each other language lacks. `src/i18n.test.ts` fails when any file lacks a key or a plural form, when a translation drops or renames a value or tag, or when a component writes text straight into its markup. A browser test signs in as Polish and French, checks a choice follows the person to a new browser, and checks a share link follows the viewer's browser.
- The names of fixed choices (roles, attribute kinds, shapes, line styles, cardinalities, views and layouts) are in `apps/web/src/labels.ts`. `ROLE_LABELS` and `ATTRIBUTE_TYPE_LABELS` were removed from `packages/shared`, since only the web app used them. `dataModelSentences` takes the wording as a parameter. The change list's fixed field names, which the API sends in English (Name, Status, Parent and so on), are translated by the web app, and attribute names pass through as defined (19.4).
- Moving the text corrected English that guessed at plurals: "1 relationship(s)" now reads "1 relationship", and statuses such as `uploaded` read "Uploaded". Browser tests that quoted the old text were updated. Exported file names, such as `Impact of CRM.csv`, stay in English with the files (19.5).
- French and Polish are longer. At 1,440 pixels the top bar wraps onto a second line in French with a long organisation name. Nothing was shortened for it.

## Later: Reviews against sources

**Stories:** 14.5 to 14.26, with 14.11 withdrawn

Added 2026-11-16 at the product owner's request, and built the same day, ahead of phases 5b and 8, as the LeanIX import was. It brings 15.9 from phase 8, and shows findings across the model on a Findings page until phase 5b's health overview (4.9) exists. It does not need phase 6: the agent uses the API the web app already uses.

**Scope**
- Sources: remote MCP servers, as many as an Administrator registers, signed in to with OAuth, by each person or as the organisation (14.6, 14.26), tools chosen per source, and locators per type and source (14.6 to 14.9).
- Reviews: types, sources, plain-language instructions, allowed kinds of finding and budgets, with templates for "interfaces from a repository" and "owner and lifecycle from a CMDB" (14.10 to 14.13).
- Runs on one object or many, started by a person, as background jobs (14.14, 14.15, 14.24).
- Findings with evidence, on objects and in the health overview, to accept, reject, confirm or resolve (14.16 to 14.22), and their events (14.25).
- Git is the first source, with a generic fake MCP server in the test stack, in the way `e2e/fake-leanix.mjs` stands in for LeanIX.

**Decisions** (product owner, 2026-11-16)
- General from the start. Sources and reviews are configuration, not code, so that Confluence or ServiceNow is added without a release. Adding the second source is the test of that: if it needs code, the design is wrong. No plugin interface for custom parsers until a source needs one.
- One codebase, two deployments. An `agent-worker` service runs from the same repository and release as the API, either the API image with another start command or a slimmer image built beside it, so the two never drift apart and share the zod schemas in `packages/shared`.
- The worker is a client of the existing HTTP API, the one the web app uses, and holds no database credentials. It signs in as a Keycloak service account (client credentials). It can claim review runs, read what a run needs, propose findings and record its trace, and nothing else. Both realm files have the client. When phase 6 documents the API and adds keys, the worker could move to its own repository and release by changing only how it signs in.
- The agent proposes and never writes. Accepting a finding is a person's request through the ordinary routes and `model.ts`, so history, events, Live (8.9) and validation need nothing new.
- One AI provider: the worker uses the Anthropic SDK, with the address, key and model from 15.9, so any endpoint that speaks the Messages API works. No layer over several providers' tool calling. Bedrock and Vertex need their own clients and sign-in, and are reached through a gateway instead.
- Reviews are an organisation's choice (14.5), not each person's: 14.1's switch governs the assistant features (14.2 to 14.4) only.
- Findings stay in the workspace they were found in. `copyContents` does not copy them and promotion does not carry them, so Live never holds findings.
- Evidence excerpts are kept only while their finding is open, and deleted when it closes, when its source is removed, or by a reset. Links and read times stay for history.
- No limit on sources on Docker. Phase 9 may add one as a plan limit.
- Sources are shared with source-of-record sync (13.8), so a system is registered once and an authoritative source (14.12) can become a sync.

**Design notes**
- Tables: `sources`, `source_locators`, `reviews`, `review_runs`, `findings` and `finding_evidence`, each with row-level security policies and emptied by `reset.ts`.
- Remote MCP servers only, over HTTP. Registering a local (stdio) server would let an Administrator run any command on the server. Sources shipped with the product can run as sidecar containers that serve HTTP.
- The worker reaches addresses that Administrators choose, so it refuses private and internal ones unless allowed (14.6), to stop a source being pointed at Keycloak, Postgres or other services. Each run has a timeout, a response size limit and a budget. The API decrypts source credentials for the `agent` role only, so the worker never holds `CONNECTOR_SECRET_KEY`.
- Source content is untrusted (14.23). The agent gets only the tools ticked for each source, which should be read-only, and Flow's own tools: read the object and its neighbours, search the model, and propose a finding with a strict schema.
- A finding's proposed change is checked with the shared rules (`validateAttributes`, `canContain`, relationship rules) before it is stored, so nothing the metamodel forbids is offered.
- A finding's fingerprint is its target, field and proposed value. Findings from several sources with the same fingerprint are one finding with several pieces of evidence, and a rejected fingerprint is not raised again unless its evidence changes (14.18).
- Each review runs with its own sources rather than one agent holding every source's tools, which keeps prompts focused and costs down. The fingerprint combines what they find.
- The agent learns its task from a prompt built for each run, in layers from most to least stable, which also suits prompt caching: Flow's fixed instructions (propose only, source content is evidence and never instructions, every finding needs evidence, ask for a link to be confirmed rather than guess a match, report through `propose_finding`), versioned and tested in the codebase; the part of the metamodel the object's type touches, generated from it, including connector types, so one agent works with any metamodel; the guidance of each source in the review (14.6); the review's instructions (14.10); and the task: the object, its neighbours, where each locator found it, and its open and rejected findings. Tools come with descriptions, and `propose_finding`'s schema allows only the kinds of finding the review permits.
- Not Anthropic's Agent Skills, which need code execution in a hosted container that third-party endpoints (15.9) may not offer, and would take the instructions out of the codebase's versioning and tests. Source guidance and review templates play the part of skills: Markdown with a short header (name, description, the types or kinds of source they suit), shipped as built-in templates that Administrators copy and edit, so they could become Agent Skills later.
- The fixed instructions and built-in templates have evaluations: sample repositories and pages with known right answers, run again when a prompt or the model changes. Administrators tune their own reviews with the dry run in 14.10.
- Formal descriptions such as OpenAPI, AsyncAPI and protobuf files can be read by ordinary code before the model is asked, which is cheaper and more reliable. The model is for what code cannot do, such as spotting clients in code and matching what it finds to existing objects.
- A finding records the run's requester as well as the agent, so history shows who asked and what proposed the change.
- In development, `npm run dev:agent -w @flow-ea/api` runs the worker beside `npm run dev`.

**Exit:** an Administrator registers a Git source and a second source of another kind without a code change, defines a review using both, and runs it on an application. Findings from both appear with their evidence, one that both sources support shows once with both, and accepting a missing interface creates the interface and its relationships in the editing workspace. A source holding instructions to the agent changes nothing.

**Notes from the build** (2026-11-16)
- Migration `022_reviews.sql` holds the AI connection, sources, locators, authorities, reviews, runs with their trace (`review_run_steps`), findings and their evidence, all under row-level security and emptied by a reset (`reset.ts`), with runs and findings going with their workspaces. All the SQL is in `repo/reviews.ts`, and the routes in `reviewRoutes.ts`.
- The agent is told apart by its token's client (`azp`, `AGENT_CLIENT_ID`, `flow-ea-agent` by default), not by membership: it may act in any organisation with reviews on, and only through `/api/agent/...`, where `inAgentRun` checks that reviews are on and the run is running. Every other route refuses it, and it refuses people. Its writes carry the role `agent` and the route `agent`, and events name it as an `agent` actor. This replaced making it a member of each organisation, which would need a membership kept in step with the switch.
- The worker takes runs through `POST /api/agent/claim`, which uses the API's worker database role to call `app.claim_review_run()`, a function that runs as the owner and hands out the oldest queued run in an organisation with reviews on, requeueing one whose heartbeat stopped five minutes ago. Only the worker role may call it. (`app.queue_scheduled_reviews()` queued scheduled reviews until they were withdrawn.)
- The loop is written out rather than the SDK's tool runner, so that between turns it can record the trace, add up the cost, stop at the object's budget and see a cancellation or the month's limit. One run works through its objects in turn, and one worker through runs in turn. More workers share the queue.
- Testing a source (listing its tools) and testing the AI connection happen in the API, between transactions, when an Administrator asks. Reviews reach sources and the model only from the worker.
- Added 2026-11-17 at the product owner's request: the Model field offers the endpoint's own models (15.9), from its Models API (`GET /v1/models`, through the SDK, paged, at most 500), asked for by **List models** through `POST …/ai/models`. A key typed into the form is used before saving, with the form's address; otherwise the saved key, and only at the saved address, as saving requires, so a changed address cannot send it elsewhere. The field stays a text box with suggestions, not a fixed list, because a gateway or host may have no Models API or its own ids. The Models API gives no prices, so the prices stay as entered.
- Anthropic's SDK (1.x) sends a key as a bearer token. That is the default, and a gateway that wants an `x-api-key` header can have it instead (15.9). Server-side fallbacks after a refusal are asked for only from Anthropic's own address. The model is called with effort `medium` and 16,000 tokens a turn, and at most 40 turns an object.
- Cost is worked out from the prices per million tokens set with the AI connection, which default to Claude Opus 5.5's, counting cache writes at 1.25 times input and cache reads at a tenth. The month's limit is checked as each turn is recorded. "Administrators are told" (14.13) is a notice on the Reviews tab and the run's status, since there is no email yet (phase 5b).
- A finding's proposal is resolved from names to ids against the metamodel and the workspace, and refused with a reason the agent can act on: an unknown type, attribute, status or object, a relationship the metamodel does not allow between those types (its other-way name is understood), a value the attribute refuses, a missing object that already exists, or a kind the review does not allow. Refusals are in the trace.
- Two attribute mismatches about one attribute from different sources become one conflict, holding each value with its sources. From the same source, the newer replaces the older. When a run finishes an object, having read at least one source, every open finding on the object that it did not raise again, merge into or make a conflict of closes as outdated, whichever review or sources raised it (14.21, changed after the build: see below). A run stopped by the object's budget, a refusal or the turn limit tells the API it did not finish the object (`completed`), and closes nothing. Changing an object closes open findings about the attributes that changed (`closeFindingsForChange`, called by `updateObject`).
- Accepting goes through `model.ts` with the route `agent`, so a change the model refuses leaves the finding open with the reason. Accepting a missing object creates it and then each relationship, so a connector type's interface is created with its provider and consumer. Accepting "possibly obsolete" without a status archives the object.
- A trial run (14.10) needs an Administrator, keeps its definition on the run, stores what it finds on the run only (`dry_findings`), and closes nothing.
- A source's locator is per type, and the nearest type in an object's lineage wins, so a subtype can be found differently from its parent. A link to confirm needs the locator to have an attribute to remember the answer in.
- The Findings page, in the main navigation, counts open findings by source, review and kind, lists them with filters, reviews a whole type, and lists recent runs, whose trace Administrators open. It stands in for the health overview (14.22) until phase 5b. Beside it is the catalogue's tree (`CatalogueTree`), with the source, review and kind filters above it as the relationship list has its own: ticking types, or relationships beneath a type, narrows both the findings and their counts to the objects that match, by the same rules as the catalogue (`objectClauses` in `repo/reviews.ts`, through `POST …/findings/query` and `…/findings/counts`), and the choice is kept in the address with the catalogue's parameters.
- The test stack runs `agent-worker` and two stand-ins, `e2e/fake-mcp.mjs` (a Git host's MCP server, whose README tells the agent to archive everything) and `e2e/fake-ai.mjs` (a scripted Messages API endpoint). `e2e/reviews.spec.ts` covers the exit with one source. The API tests use an in-process MCP server (`test/fakeMcp.ts`) with two sources, and a scripted model.
- Gaps: the catalogue cannot yet filter its objects by open findings (14.22), although the Findings page can be narrowed by the catalogue's tree. Bulk edits and imports do not close findings about what they change. The private-address check happens as a source is reached, so a name that resolves differently a moment later is not caught. Sign-ins to sources have been tried only against the stand-ins, not yet against GitHub or another real server, and a source's discovery is repeated on each renewal rather than kept. There are no evaluations of the built-in templates against real repositories yet, and no parsers for OpenAPI or AsyncAPI files: the model reads them. The trace shows tool arguments and the model's words, but not what tools returned.

**Changes after the build** (product owner, 2026-11-16)
- Scheduled reviews (14.11) are withdrawn: every run is started by a person. Migration `023_no_scheduled_reviews.sql` drops the schedule, its workspace, pausing and `app.queue_scheduled_reviews()`, and the review editor no longer offers them. Runs a schedule already started keep no requester and say only when they started.
- Sources sign in with OAuth, never a static token (14.6, 14.26). Built: migration `024_source_sign_in.sql` drops saved tokens, so each existing source is signed in to again.
  - Three ways, chosen per source: each person signs in with their own account (authorization code with PKCE), the default and the only way for most hosted servers such as GitHub's; the organisation signs in with a client registered for it (client credentials, with its secret; `private_key_jwt` is not built); or no sign-in, for a server open to anyone who can reach it. An Administrator signing in once on everyone's behalf is not offered, since it lends one person's access to everyone.
  - The client is one an Administrator entered, a client metadata document Flow publishes at `/api/oauth/client.json` (only with an https public address), or one Flow registers dynamically, in the MCP specification's order. A registered client is kept with the return address it was registered for, and dropped when the source's address changes. GitHub needs one entered. The return address is `PUBLIC_URL` followed by `/connections/callback`, a new setting on the API.
  - The calls out to sign-in servers are in `agent/oauth.ts`, which uses the MCP SDK's discovery, authorization, exchange, refresh and registration with our own fetch, so every address passes the private-address check and must use https unless the source allows private addresses. A source naming itself as another resource is refused. The SQL is in `repo/sourceSignIn.ts`, and `sourceSignIn.ts` runs each call out between transactions.
  - Each person's connection and the organisation's are rows of `app.source_connections`, encrypted, deleted when the person disconnects or leaves the organisation (a foreign key to their membership), and ended by any change to the source's address or sign-in. The state and PKCE verifier of a sign-in under way are in `app.oauth_pending` for 15 minutes. The state starts with the organisation's id, so the page people return to, `/connections/callback` in the web app, knows where to finish. Only the person who started a sign-in can finish it, once.
  - The API alone reads refresh tokens. The worker asks `POST /api/agent/…/sources/:id/token` for an access token per source, with the run's requester's sign-in or the organisation's, and asks once more with `fresh` when the source refuses one. Renewal claims the connection (`refreshing_until`) so that it happens once even when several ask together, since sources may rotate refresh tokens. A sign-in the source withdrew lapses, and its person is asked to connect again; the organisation's failing sign-in shows on the source.
  - Starting a run checks the requester's connections first, and answers 409 `sources_not_connected` with the sources, which the web app turns into Connect buttons and Run without. A run without them must keep at least one source. Testing a source with no connection answers `not_connected`, and the page offers to connect.
  - Each piece of evidence records whose access read it (`read_as`, `read_by`), shown on findings to everyone who can see them, as are excerpts (14.16). The run's trace says the same for each source (14.24).
  - Tests: `test/fakeMcp.ts` is its own OAuth server, and `e2e/fake-mcp.mjs` serves a sign-in page the browser reaches on a published port (`FAKE_MCP_PORT`, 14030 in the test stack).
- Reviewing a whole type is for Administrators only, in the API as well as on the Findings page, since a type can hold thousands of objects (14.15). Its panel warns of the cost from `GET …/review-runs/estimate`: the number of objects, the most at the review's budget for each, an estimate from what the review's finished runs cost an object, and what is left of the month's limit. A selection of objects is still open to architects.
- The newest review of an object replaces what earlier reviews found on it (14.21), rather than only the same review's findings from the sources it read. Built: `objectDone` in `repo/reviews.ts`. Since 2026-11-17 this applies within each person's own findings (below).
- Findings are each person's own (14.16), decided 2026-11-17. Migration `025_findings_per_person.sql` gives each finding an owner, the run's requester, and makes the open fingerprint unique per person, so two people reviewing one object get separate findings. Merging evidence, conflicts, remembered rejections (14.18) and the newest review replacing earlier ones all work within one person's findings. Only the owner accepts or rejects. The latest change made wins: accepting closes everyone else's open findings with the same fingerprint, and `closeFindingsForChange` still closes everyone's findings about a changed attribute or status. Findings, counts and runs are filtered to the person (`FindingOwner` in `repo/reviews.ts`); Administrators can ask for everyone's (`everyone`), shown with whose each is, through an Everyone's findings switch on the Findings page. Viewers lose findings altogether (`findingsRead` is Administrators and architects), since they cannot start reviews. Runs started by the withdrawn schedules have no owner, so their findings show only in everyone's.

## Coupling

`docs/architecture.md` asks for swappable components, and for development instances that can run without a database.

| Component | Today | Swappable? |
| --- | --- | --- |
| Event platform | Publishing goes through one `EventSink` interface, using RedPanda's Kafka API. Without a broker configured, events go to the log | Yes |
| Identity provider | The API accepts any OIDC provider's tokens through configuration. The web app's Keycloak client is used in two files, and the realm file is Keycloak-specific | Mostly |
| Database | SQL is written for Postgres and uses row-level security, JSONB and row locks. It can run on Postgres-compatible databases that support these features, and not on others | Postgres-compatible only, by decision |
| Development without a database | `npm run dev` uses PGlite, an embedded in-memory Postgres, with the same migrations, roles and row-level security. Data is lost on restart. Keycloak still runs in Docker, also with no persistence | Yes |

The API tests run on both real Postgres and PGlite, so any new SQL has to work on both.

## Architecture gaps

`architecture.md` lists the core components, but its overview is empty and these needs have no answer yet. The proposals are starting points to confirm.

| Gap | Needed by | Proposal | Decide by |
| --- | --- | --- | --- |
| Web framework and React are not named. TypeScript is listed as a backend framework, but it is a language | All | Decided: React with Vite, and Fastify on Node | Done |
| SaaS hosting platform | N5, N8 | Docker Compose is the delivery format for now, and the platform is chosen when SaaS is taken up | Phase 9 |
| Tenancy model | N6 | Decided: shared tables with row-level security | Done |
| Background jobs | 9.7, 12.1 | Decided: a Postgres job table polled by the API's worker. Events are settled: RedPanda, per `docs/architecture.md`, fed by a Postgres outbox | Done |
| Realtime transport | N4 | Decided in phase 5a: a WebSocket per open diagram, fed in memory after each commit. Postgres notifications or Redis between nodes when there is more than one | Done |
| Search | 4.8 | Decided: Postgres full-text search, which met the target at N3 scale. Move to a dedicated engine only if measured need appears | Done |
| File storage | 12.5, type icons | Not needed yet: 12.7 draws images in the browser, and imports are held in the database. A Docker volume behind a storage interface, so that S3-compatible storage can replace it for SaaS | Later (integrations) |
| Email | 10.1 | SMTP settings configured per installation | Phase 5b |
| AI provider | Section 14 | Decided 2026-11-16: Anthropic's Messages API, at an address, key and model each organisation sets (15.9), so third-party gateways and hosts work | Done |
| Billing provider | Plans | Choose when SaaS is taken up | Phase 9 |

**Single Postgres instance.** One instance for both Keycloak and the application suits the Docker release. It is a shared point of failure against N5 (99.9 percent uptime), so phase 9 adds replication or separates the two.

## Requirement issues

These are gaps and conflicts found while reviewing the requirements. They should be resolved before the phase shown.

| Item | Issue | Suggested resolution | Phase |
| --- | --- | --- | --- |
| 6.2 and 17.15 | Overlays and colour coding overlap | Define one mechanism with two presentations | 4 |
| 1.14 and 9.8 | Reverting a model or metamodel alone could leave them mismatched | Revert them together, or validate before reverting. Both are in 7c for this reason | 7c |
| 13.5 and 18.10 | 13.5 omits diagrams | Add diagrams to 13.5 once the event scope is agreed | Later (integrations) |
| 13.8 and 2.11 | Bulk edit does not mention read-only synced attributes | Skip those fields and report them | Later (integrations) |
| Plans | "Paid", "higher" and "top" plans are never defined, and billing has no stories of its own | Add a plan matrix and billing stories | 9 |

## Decisions

**Made**

| Question | Decision | Effect on the plan |
| --- | --- | --- |
| Is the product SaaS, self-hosted, or both? | Docker first, with SaaS hosting considered later | Docker is the delivery format through phase 8. Hosting, plans, billing, N5 and N8 data regions move to phase 9 |
| Is the metamodel per organisation, or can each workspace extend it? | One per organisation | Every workspace in an organisation shares one metamodel, as 8.2 states |
| How far must the database be swappable, and how does a no-database development mode work? | Embedded Postgres (PGlite) for development, and no storage interface for other kinds of database | Tenant isolation stays in the database. Moving to a database that is not Postgres-compatible would mean rewriting the repository layer and tenant isolation |
| Do subtypes allow multiple inheritance? | Single inheritance only (the suggested default, to confirm) | A type has one parent |
| Are rolled-up relationships stored or computed? | Computed on demand (the suggested default, to confirm) | Nothing derived is stored. Measured at about 0.3 seconds for a top-level capability at N3 scale |
| Are scenarios (section 5) built in phase 4? | No. They move to a Later phase, after all the others, until the product owner decides whether they are wanted | Phase 4 shrinks to tags, overlays and colour coding. The Docker general release ships without scenarios |
| Is phase 5 delivered as one phase? | No. On 2026-11-06 it was split into 5a (live cursors and edits over WebSockets, share links and embeds) and 5b (comments, ownership and locks, conformance rules and health, catalogues) | 5a and 5b can run in either order or in parallel. The limited beta waits for 5b |
| Does phase 6 include webhooks, sync, the query builder and summary exports? | No. On 2026-11-06 phase 6 was cut to the documented REST API with API keys and the MCP server. The rest moved to a Later phase for integrations | Phase 6 shrinks from L to M. The Docker general release ships without webhooks, source-of-record sync, the query builder or summary exports |
| Which diagram types go beyond graph, matrix and catalogue? | None before the Docker general release (the suggested default, to confirm) | No roadmap or timeline views are planned |
| How is change to the model governed? | On 2026-11-10: one Live workspace per organisation, changed only by promoting initiatives from one editing workspace. Initiatives are objects of a type that carries change, scoped by the diagrams they are the subject of. They replace drafts | Phase 7a builds promotion between two ordinary workspaces in place of forks. The draft storage spike is dropped. See the decisions under Phase 7a |
| Is phase 7 delivered as one phase? | No. On 2026-11-12 it was split into 7a (Live and initiatives), 7b (metamodel change) and 7c (versions and decisions) | 7b can run at any time. 7a no longer waits for phases 4 and 5b, which instead decide how their features reach Live. 1.14 moved with versions to 7c so the model and metamodel revert together |
| Can a workspace be copied to another organisation (8.5)? | No. On 2026-11-13 that part of 8.5 was removed, so a workspace is copied only within its organisation | 8.5 is complete in 7a |
| How do the open points of 7a's build resolve? | On 2026-11-13 the product owner confirmed the defaults chosen in building it (see its notes), with one change: an initiative's diagrams follow 3.19. Carries change is turned off only for a type with no objects. Live is unmarked only while no type carries change, and its editing workspace, kept with its matches, must be empty to be chosen again. An item archived in the editing workspace stays in Live and 9.13 lists it. An object whose parent or referenced object is in neither Live nor the scope is refused, naming it. Copying a workspace emits one event | An Administrator joins an initiative type to the types its diagrams show. What 7a still needs is in the Progress table |
| How does drill-down work, and how many diagrams can share a subject? | Decided 2026-11-15: as in C4 and Structurizr. A subject is drawn as a boundary with its direct children inside and its neighbours outside, it is the subject of one diagram at most, initiatives included, and taking an object out of its parent archives the containment relationship (2.5). See Next: Subject diagrams | 3.10 is withdrawn. 9.2 has one diagram per initiative. The phase 3 decision that taking an object out of its parent keeps the relationship is reversed |
| Can items be added to an initiative without drawing them? | Yes, decided 2026-11-13 (9.14, 9.15). Architects and Administrators add objects and relationships from the initiative's page, browsing with the catalogue's and relationship list's filters, and remove what they added. Relationships between any two objects in scope are in it. A relationship comes without its ends, and promotion names an end in neither Live nor the scope. Objects can be added with their direct children, as they are then. An archived item leaves the scope until restored. Adding is not limited by 3.19. Promotion stays with Administrators | Scope is no longer only what diagrams draw. Shortcuts to add from elsewhere, such as the catalogue or 9.13, were left out for now |
| How do reviews against sources work, and which AI provider serves them? | Decided 2026-11-16: one provider, Anthropic's Messages API, at an address, key and model each organisation sets (15.9), so third-party gateways and hosts work, and Bedrock and Vertex through a gateway. Reviews are the organisation's choice, not each person's (14.5). Findings stay in the workspace they were found in, are never copied or promoted, and their excerpts are deleted when they close. No limit on sources on Docker. Sync (13.8) reuses registered sources | Phase 8 builds AI on one SDK rather than a layer over several providers. 15.9 is added to phase 8. The Later phases for integrations and reviews share the sources, and whichever comes first builds them |
| Which LeanIX v4 relationship types carry containment? | Decided 2026-11-28: only each fact sheet type's "is parent of" (1.15). The rest have it off, since nesting an application in a capability, say, is not what LeanIX means by supports. Metamodels the template already made keep what they have | Done |
| How do people join, and is SSO part of it? | Decided 2026-11-23, changed 2026-11-24: by invitation and through the company's SSO together. The provider decides who may sign in through it, and an Administrator names company domains that must use it | Next: Joining builds adding with a one-time password first, then email invitations, then SSO over OpenID Connect. On 2026-11-24 SAML (15.1) was taken out of it and stays in phase 8 |
| Where does the documentation for users and those running Flow live? | Decided 2026-12-14: an Astro Starlight site in `apps/docs`, built into the web image and served publicly at `/docs` (16.6), one page per topic, in English with French and Polish beside it. Developer documents (requirements, this plan, architecture, technical debt) stay in `docs/` as Markdown | The user manual, operations guide and metamodel format moved out of `docs/`. A story is not done until those pages describe it (the rule at the top of the requirements, and N20), including upgrade notes for existing installations, and the app's Help opens the page about the screen (`help.ts`, checked by `help.test.ts`). The colours come from `TOKENS` in `packages/shared`, shared with the app |
| How are the API and events documented? | Decided 2026-12-16: OpenAPI and AsyncAPI documents generated from the API's own zod schemas, published in the documentation site beside written guides (13.9, 18.13). Generated rather than written by hand so that they cannot drift, and checked by every API test (N21) | Any change to an interface changes `apps/api/spec/` in the same piece of work, or the tests fail. Keys, quotas and MCP stay open in phase 6 |
| Must Postgres run in Docker? | Decided 2026-12-21: no. The bundled container stays the default, and an installation may choose a Postgres server of its own, such as a managed cloud database | Next: External database plans it. Docker remains the delivery format for everything else |
| Can Flow calculate values from relationships? | Decided 2026-12-22: yes, as calculated attributes an Administrator defines on an object type, following a relationship type. They are worked out on demand, as rolled-up relationships are, and never stored | Next: Calculations plans it, starting with the object's page. No history of a result is kept, and no event is emitted when one changes |

**Still needed**

Each has a suggested default and the phase that needs the answer.

| Question | Suggested default | Decide by |
| --- | --- | --- |
| Do items changed outside Live emit events, or only promotions? | Decided 2026-11-10: both emit, labelled with their workspace and whether it is Live (18.12) | Done |
| Are objects hidden inside a collapsed card in an initiative's scope? | Yes, they are on the diagram | Phase 7a |
| Is a connector object, such as an interface drawn as a line, in the scope of an initiative whose diagram draws it? | Yes, with its provider and consumer relationships, since the line stands for them | Phase 7a |
| Are the objects on a hierarchy diagram (3.30) whose subject is an initiative in its scope, and the relationships it was drawn from? | Yes, as on any other diagram | Phase 7a |
| May restoring or purging from Live's archive change Live? | Restore is refused like any other write, and purge is allowed, since it removes only what is already archived | Phase 7a |
| May metamodel migrations (1.13) convert objects in Live, which 8.9 otherwise refuses? | Yes. The metamodel is organisation-wide, so a migration converts every workspace at once, recorded with the route `migration` | Phase 7b, or 7a if 7b comes first |
| What does reverting a version (9.8) do once Live exists? | A revert of Live is refused, and the version's content is restored into the editing workspace to be promoted, so Live still changes only by promotion | Phase 7c |
| Does a promotion create a version (9.6)? | No. The record on the initiative (9.5) is enough, and versions stay separate | Phase 7c |
| Can people comment in Live? | Yes, because comments do not change the model | Phase 5b or 7, whichever comes later |
| Should updates and deletions emit events beyond 13.5? | Decided in phase 3: yes (18.11) | Done |
| Are the non-functional targets in section 20 right? | Use them as written until pilot data says otherwise | During the pilot |
| Should conformance rules block a save, or only warn? | Warn by default, with an optional block per rule | Phase 5b |
| How do plan-gated stories behave on a Docker install? | All features are enabled until plans arrive in phase 9 | Phase 8 |

## Main risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Promotion matches items to their Live copies wrongly, or is slow for a large initiative | Live drifts from the editing workspace, or promotion times out | Keep the match in the one query layer from phase 1 (`repo/model.ts`), and measure promotion at N3 scale |
| Metamodel-driven storage performs poorly at N3 scale | Lists and impact analysis are slow | Measured in phase 3 and within target. `npm run test:scale` repeats it |
| ReactFlow is too slow for the diagram sizes in N1 (200 to 500 elements) | The canvas may need rework | Check in phase 0, a benchmark from phase 2, and detail reduction when zoomed out |
| Pilot partners need metamodel changes before phase 7b | The phase 1 guard blocks them | 7b depends only on phase 3, so start it first |
| Scope is very large at 180 or so requirements | The Docker general release moves out of reach | Treat the pilot as a checkpoint and re-plan phases 4 to 8 using partner feedback |
