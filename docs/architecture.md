#Flow - Architecture

## Overview

Flow is a graphical systems for managing an enterprise architecture model.

It allows users to create diagrams for ANY component of an enterprise architecture, providing drill through functionality.

### Typical Example

A user will want to model a complex organisation, like B&Q. They will create a new diagram for this object.

The user will be able to add any valid component to that diagram. For example, if there are relationships for organisations to applications in the metamodel, these can be included on the diagram.

The user will not be able to add any invalid component, if there's no relationship from organisations to technology components then the user can not place technology components on the diagram.

If the user wants to see or model the technology components of an application they can expand the application on the same canvas OR drill into a diagram that is specifically of that applications architecture.

## Components

| Component  | Purpose                                                                  |
| ---------- | ------------------------------------------------------------------------ |
| Docker     | Runtime environment for all components                                   |
| KeyCloak   | IDP / Authorisation Server                                               |
| Postgres   | Database server for API backend AND Keycloak (one instance, two schemas) |
| ReactFlow  | Frontend framework providing the canvas functionality                    |
| NodeJS     | Backend server for all components                                        |
| Typescript | Backend Framework for all components (backend and frontend)              |
| RedPanda   | Eventing Platform providing Kafka compatbility                           |
| Agent worker | Runs reviews against sources and governance tasks (see below)          |
| MCP servers | Sources a review reads, such as Git, Confluence or ServiceNow           |
| AI provider | The model the agent worker calls                                        |

## Coupling

All components should be modular and loosely coupled. Implementations should be able swap components (eg the database or Kafka provider).

Development instances, running on local machines, should have looser requirements - eg no database but equally, no persistence as a result.

## Stored credentials

Flow keeps credentials for other systems: the LeanIX token (15.6), the AI key (15.9), sources' client secrets (14.6) and sign-ins to sources (14.26). The API encrypts each one with AES-256-GCM before storing it, and decrypts it only when it is needed, in `apps/api/src/connectors/secrets.ts` (`encryptToken`, `decryptToken`).

- The key is the SHA-256 hash of the `CONNECTOR_SECRET_KEY` environment variable. It is never stored in the database or in backups.
- Each value has its own random IV, and the organisation's id is authenticated with it, so a value cannot be decrypted after being copied into another organisation's row.
- A value is stored as `v1:<iv>:<tag>:<ciphertext>`. The prefix is meant for key rotation, which is not built yet.
- Only the API holds the key. The agent worker gets the credentials a run needs from the API, through its own routes.
- A value that does not decrypt, because the key changed or the value was altered, gives a 409 asking for it to be entered again.
- A new credential column is named `…_encrypted` and written only through `encryptToken`.

How to set and keep the key is in `apps/docs/src/content/docs/operations/install.md`.

## Reviews against sources

Built as `docs/phased-plan.md` describes under "Later: Reviews against sources", with stories 14.5 to 14.25 in `docs/requirements.md`, and run as `apps/docs/src/content/docs/operations/reviews-against-sources.md` describes.

An agent compares objects in the model with what other systems say about them, and proposes findings that people accept or reject. An Administrator registers sources (remote MCP servers) and defines reviews (which types, which sources, what to check). Sources and reviews are configuration, so adding Confluence or ServiceNow beside Git needs no code.

```mermaid
flowchart LR
  Web[Web app] -->|HTTP, user token| API
  Worker[Agent worker] -->|HTTP, service account token| API
  API --> PG[(Postgres)]
  Worker -->|tool calls| MCP1[Git MCP server]
  Worker -->|tool calls| MCP2[Confluence MCP server]
  Worker -->|tool calls| MCP3[ServiceNow MCP server]
  Worker -->|messages| AI[AI provider]
```

**Deployment.** One codebase, two deployments. The agent worker is built from the same repository and release as the API, either the API image with another start command or a slimmer image built beside it, and runs as its own container (`agent-worker`). Keeping it apart from the API means a slow or failing review cannot hold up requests, imports or live editing, it can be scaled or switched off alone, and it alone needs to reach the internet. An installation without AI does not run it.

**Access.** The worker is a client of the API the web app uses, and holds no database credentials. It signs in to Keycloak as the `flow-ea-agent` service account, which the API recognises by its token's client. It may act in any organisation with reviews on, and only through routes of its own under `/api/agent`, which let it claim runs, read what a run needs, propose findings and record its trace, and nothing else. Every request goes through the same tenancy and row-level security as a person's. The API decrypts a source's credentials for the worker only.

**Flow of a review.**
1. A person creates a review job.
2. The worker claims it and reads, through the API, the object, its neighbours, the relevant part of the metamodel and the review's sources.
3. It finds the object in each source with that source's locator, then runs the agent: the model calls the source's allowed tools and Flow's own (read the model, search it, propose a finding).
4. Each proposed finding is checked against the metamodel, matched to existing findings by fingerprint (target, field and proposed value) so that sources agreeing add evidence to one finding, and stored.
5. A person accepts, rejects or edits it in the web app. Accepting is an ordinary edit through the API, so history, events and Live's read-only rule apply as usual.

**Security.**
- Source content is untrusted and may try to instruct the agent. The agent has no tool that writes to a source or to the model: only people change the model, by accepting findings.
- Only remote MCP servers are allowed. A local (stdio) server would let an Administrator run any command on the server.
- The worker refuses private and internal addresses unless an Administrator allows them, so a source cannot be pointed at Keycloak, Postgres or other internal services.
- Each run has a timeout, a limit on response size and a budget, and each organisation has a monthly limit.

**Coupling.** The AI provider and the MCP servers sit behind the worker. The provider is fixed, Anthropic's Messages API through its SDK, but its address, key and model are set per organisation (15.9), so a third party's gateway or host can serve it. Registered sources are to be shared with source-of-record sync (13.8). In development, `npm run dev:agent -w @flow-ea/api` runs the worker beside the API.

## Roles

A member of an organisation holds one or more roles: Administrator, Architect, Viewer, Billing and Governance (10.8). They are the `roles` array of `app.org_members`. Every organisation route names the roles it allows, from `ACCESS` in `packages/shared/src/roles.ts`, and a person passes if any of theirs is among them. The web app uses the same table to decide what to show.

## Governance tasks

Stories 14.27 to 14.33 in `docs/requirements.md`, and "Next: Governance tasks" in `docs/phased-plan.md`.

People holding the governance role define tasks: what to check, in plain words, and on which objects or diagrams. The same agent worker carries them out, through the same routes and with the same AI connection, sources and monthly limit as reviews.

```mermaid
flowchart LR
  G[Governance user] -->|defines and runs a task| API
  API -->|run, marked as governance| Q[(review_runs)]
  Worker[Agent worker] -->|claims the run, reads each object or diagram| API
  Worker -->|messages| AI[AI provider]
  Worker -.->|only if the task has sources| MCP[MCP servers]
  Worker -->|proposes findings| API
  G -->|applies or deletes findings| API
```

| | Reviews | Governance tasks |
| --- | --- | --- |
| Defined by | Administrators | Anyone holding governance |
| Checked | Objects of the review's types | Objects or whole diagrams, all, by type or chosen |
| Compared with | One source or more | The model, and sources if given any |
| Findings belong to | The person who ran the review | Everyone who governs |
| Can change when applied | Objects and relationships | Also what is on a diagram, or the diagram's existence |
| To apply one | A role that can edit the model | Governance alone |

**Access.** The worker may read diagrams only during a governance run, and proposes findings only about the objects or diagrams in its run. Applying a finding is the one way that someone who governs and cannot otherwise edit changes the model. It makes only the change proposed, though a name or text value can be corrected first, and it goes through `model.ts` or `applyOps`, so the metamodel's rules, Live (8.9), a read-only model (15.19), history and events all apply. The history names the person.

**Security.** What is said under reviews applies here too. In addition, a run without sources sends nothing but the model to the AI provider and to nobody else. Text in the model itself, such as a description, could also try to instruct the agent, which is told to treat it as information, and whose only power is to propose. Excerpts from sources are shown to everyone who governs, even those that one person's sign-in read.
