---
title: "Starting again"
sidebar:
  order: 12
---

```sh
scripts/backup.sh          # always first
docker compose down -v     # deletes all data in the stack, including users
docker compose up -d
```

:::caution
`down -v` cannot be undone except from a backup. Tests do not need it, because `scripts/test-stack.sh` runs them on a separate stack with its own data.
:::

## What is safe

| Command | Effect on your data |
| --- | --- |
| `docker compose up -d --build`, `stop`, `start`, `restart`, `down` | None |
| `scripts/backup.sh` | None |
| `scripts/test-stack.sh`, `scripts/rehearse.sh`, `npm run test:scale`, `npm test` | None. Each uses its own stack or temporary database, and cleans up only that |
| `scripts/restore.sh` | Replaces everything, after a safety backup and a confirmation |
| `docker compose down -v` | **Deletes everything** |

## Resetting an organisation

An Administrator can empty an organisation from **Settings** (story 15.5). It cannot be undone from the application, so run `scripts/backup.sh` first if anything might be wanted again. A reset does not remove earlier backups, events already published to RedPanda, or accounts in Keycloak, so deal with those separately if the data must be gone from everywhere.
