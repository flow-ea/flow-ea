#!/bin/sh
# Runs in the backup container. A dump is one consistent copy of the whole database,
# including Keycloak's schema. It is written beside its final name, so a failed dump never looks complete.
set -u
backup_once() {
  name="flow-ea-$(date +%Y%m%d-%H%M%S).dump"
  if pg_dump -Fc -f "/backups/.$name.partial"; then
    mv "/backups/.$name.partial" "/backups/$name"
    # The container runs as root, so the file is handed to whoever owns the folder on the host.
    chown "$(stat -c %u:%g /backups)" "/backups/$name"
    echo "Backup written: $name ($(du -h "/backups/$name" | cut -f1))"
    find /backups -maxdepth 1 -name 'flow-ea-*.dump' -mtime +"${BACKUP_KEEP_DAYS:-14}" -print -delete
  else
    rm -f "/backups/.$name.partial"
    echo "Backup FAILED" >&2
  fi
}
while :; do
  ls "/backups/flow-ea-$(date +%Y%m%d)-"*.dump >/dev/null 2>&1 || backup_once
  sleep 3600
done
