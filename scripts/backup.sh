#!/bin/sh
# Takes a backup now, in addition to the daily one. Usage: scripts/backup.sh [compose project name]
set -eu
cd "$(dirname "$0")/.."
PROJECT="${1:-flow-ea}"
DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$DIR"
FILE="$DIR/flow-ea-$(date +%Y%m%d-%H%M%S).dump"
docker compose -p "$PROJECT" exec -T postgres pg_dump -U postgres -Fc flow_ea > "$FILE.partial"
mv "$FILE.partial" "$FILE"
echo "$FILE"
