#!/bin/sh
# Replaces the whole database with a backup, including Keycloak's users. Everything since that backup is lost.
# It takes a safety backup first, and asks you to type the project name.
#
# Usage: scripts/restore.sh <backup file> [compose project name] [--yes-replace-everything]
set -eu
cd "$(dirname "$0")/.."
FILE="${1:-}"
PROJECT="${2:-flow-ea}"
CONFIRM="${3:-}"
[ -n "$FILE" ] && [ -s "$FILE" ] || { echo "Usage: scripts/restore.sh <backup file> [project]. That file is missing or empty." >&2; exit 1; }

compose() { docker compose -p "$PROJECT" "$@"; }
compose exec -T postgres pg_restore --list < "$FILE" >/dev/null || { echo "$FILE is not a readable backup. Nothing was changed." >&2; exit 1; }

echo "This replaces ALL data in the '$PROJECT' stack with $FILE."
compose exec -T postgres psql -U postgres -d flow_ea -tAc "SELECT 'It now holds ' || (SELECT count(*) FROM app.organisations) || ' organisation(s) and ' || (SELECT count(*) FROM app.objects) || ' object(s).'" 2>/dev/null || true
if [ "$CONFIRM" != "--yes-replace-everything" ]; then
  printf "Type the project name (%s) to go ahead: " "$PROJECT"
  read -r answer
  [ "$answer" = "$PROJECT" ] || { echo "Nothing was changed."; exit 1; }
fi

DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$DIR"
SAFETY="$DIR/before-restore-$(date +%Y%m%d-%H%M%S).dump"
compose exec -T postgres pg_dump -U postgres -Fc flow_ea > "$SAFETY"
echo "Safety backup of what is there now: $SAFETY"

compose stop api web keycloak backup
compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d postgres -c "DROP DATABASE flow_ea WITH (FORCE)" -c "CREATE DATABASE flow_ea"
compose exec -T postgres pg_restore -U postgres -d flow_ea --exit-on-error < "$FILE"
# Anything added by a version newer than the backup is applied when the stack starts.
compose up -d
echo "Restored from $FILE."
