---
title: "Back up"
sidebar:
  order: 9
---

**Automatic:** the `backup` service takes a backup when it starts if there is none for today, and then once a day. Each one is a dump of the whole database, which includes Keycloak's users.

| Setting in `.env` | Default | Meaning |
| --- | --- | --- |
| `BACKUP_DIR` | `./backups` | Where the files go |
| `BACKUP_KEEP_DAYS` | `14` | Older files are deleted |

The files are on the host, so they survive `docker compose down -v`. They do not survive the loss of that disk, so copy them somewhere else as well. To meet the 24 hour recovery point in N17, that copy should run daily. Backups hold all of your data and are not encrypted, so store them accordingly.

**On demand:**

```sh
scripts/backup.sh
```

Check that backups are arriving with `ls -lh backups` and `docker compose logs backup`. A backup you take yourself counts as that day's, so the service does not take another until the next day.

**The connector key:** `CONNECTOR_SECRET_KEY` in `.env` encrypts the credentials Flow keeps for other systems (see [How saved credentials are encrypted](/docs/operations/install/#how-saved-credentials-are-encrypted)), and a backup does not include it. Keep it somewhere safe and apart from the backups, so that a stolen backup does not reveal them. If it is lost or changed, nothing else is affected: an Administrator enters the LeanIX token, AI key and client secrets again in **Settings**, and everyone connects to sources again.
