#!/bin/sh
# Rehearses a version upgrade, a backup and a restore on a separate stack, end to end, and times the
# restore against N17. Its project name is fixed here, so it cannot touch the real stack's data.
#
# Needs images of the older version already built, tagged ghcr.io/flow-ea/flow-ea-api:<from> and ghcr.io/flow-ea/flow-ea-web:<from>.
# Usage: scripts/rehearse.sh [from version] [to version]
set -eu
cd "$(dirname "$0")/.."
FROM="${1:-0.2.0}"
TO="${2:-0.3.0}"
PROJECT=flow-ea-rehearsal
export WEB_PORT=28080 API_PORT=23000 KEYCLOAK_PORT=28180 POSTGRES_PORT=25433 KAFKA_PORT=39092
export BACKUP_DIR=./.rehearsal-backups
export API_URL="http://localhost:$API_PORT" KEYCLOAK_URL="http://localhost:$KEYCLOAK_PORT"
STATE="$(mktemp)"
compose() { docker compose -p "$PROJECT" "$@"; }
# Waits for the API, whichever version is running.
wait_for_api() {
  i=0
  until curl -sf "$API_URL/api/health" >/dev/null; do
    i=$((i + 1)); [ "$i" -lt 180 ] || { echo "The API did not start" >&2; compose logs --tail 40 api migrate >&2; exit 1; }
    sleep 1
  done
}
cleanup() { rm -f "$STATE"; compose down -v >/dev/null 2>&1 || true; rm -rf "$BACKUP_DIR"; }
trap cleanup EXIT
cleanup_before() { compose down -v >/dev/null 2>&1 || true; rm -rf "$BACKUP_DIR"; mkdir -p "$BACKUP_DIR"; }
cleanup_before

echo "== 1. Install version $FROM"
FLOW_EA_VERSION="$FROM" compose up -d --no-build postgres redpanda keycloak migrate api
wait_for_api
curl -s "$API_URL/api/health"; echo
node scripts/rehearsal-data.mjs seed "$STATE"

echo "== 2. Back up version $FROM"
DUMP="$(scripts/backup.sh "$PROJECT")"
ls -lh "$DUMP"

echo "== 3. Upgrade to version $TO"
# Built from the working copy under a separate tag, so that it cannot replace a real image.
export FLOW_EA_VERSION="$TO" FLOW_EA_TAG_SUFFIX=-rehearsal
compose build --quiet api web
compose up -d --no-build
wait_for_api
VERSION="$(curl -s "$API_URL/api/health")"
echo "$VERSION"
case "$VERSION" in *"\"$TO\""*) ;; *) echo "Expected version $TO" >&2; exit 1 ;; esac
node scripts/rehearsal-data.mjs verify-upgraded "$STATE"

echo "== 4. Change something, so that a restore has something to undo"
node scripts/rehearsal-data.mjs add-after-backup "$STATE"

echo "== 5. Restore the $FROM backup onto version $TO"
STARTED="$(date +%s)"
scripts/restore.sh "$DUMP" "$PROJECT" --yes-replace-everything
wait_for_api
ELAPSED=$(( $(date +%s) - STARTED ))
node scripts/rehearsal-data.mjs verify-old "$STATE"
node scripts/rehearsal-data.mjs verify-upgraded "$STATE"
echo "Restore took $ELAPSED seconds, with sign-in working again. N17 allows 4 hours."

echo "== 6. A daily backup appears on its own"
# Today's manual backup counts as today's, so it moves aside to show the service taking one.
mkdir -p "$BACKUP_DIR/earlier"
mv "$BACKUP_DIR"/flow-ea-*.dump "$BACKUP_DIR/earlier/"
compose restart backup
i=0
until ls "$BACKUP_DIR"/flow-ea-*.dump >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -lt 60 ] || { echo "No automatic backup appeared" >&2; compose logs backup >&2; exit 1; }
  sleep 1
done
ls -lh "$BACKUP_DIR"/flow-ea-*.dump
compose exec -T postgres pg_restore --list < "$(ls "$BACKUP_DIR"/flow-ea-*.dump | head -1)" | grep -q 'TABLE DATA app objects' || { echo "The automatic backup is not readable" >&2; exit 1; }
echo "The automatic backup is readable and holds the objects table"
compose logs --tail 2 backup

echo "Rehearsal passed."
