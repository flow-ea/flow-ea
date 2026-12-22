#!/bin/sh
# A separate stack for browser and smoke tests, so that they never touch real data or clutter the
# organisation switcher. Its project name is fixed here, and "down" removes only its own volumes.
#
#   scripts/test-stack.sh up      starts it on its own ports, building if needed
#   scripts/test-stack.sh run     starts it and runs the smoke, browser and performance tests against it
#   scripts/test-stack.sh down    stops it and deletes its data
set -eu
cd "$(dirname "$0")/.."
PROJECT=flow-ea-test
export WEB_PORT=18080 API_PORT=13000 KEYCLOAK_PORT=18180 POSTGRES_PORT=15433 KAFKA_PORT=29092 FAKE_MCP_PORT=14030
export BACKUP_DIR=./.test-stack-backups
# Built from the working copy, so it must not take the real images' tags.
export FLOW_EA_TAG_SUFFIX=-test
# Lets the API talk to the stand-in for LeanIX, which only this stack runs.
export LEANIX_ALLOWED_ORIGINS=http://fake-leanix:4010
# Reads ready-made metamodels from a stand-in for flow-ea/flow-models rather than GitHub.
export FLOW_EA_MODELS_URL=http://fake-models:4040/
compose() { docker compose -p "$PROJECT" "$@"; }
case "${1:-run}" in
  up)
    compose --profile test up -d --build --wait --wait-timeout 300 postgres redpanda keycloak api web agent-worker fake-leanix fake-mcp fake-ai fake-models
    # The stand-ins read their mounted scripts once, so a changed script needs a restart to take effect.
    compose --profile test restart fake-leanix fake-mcp fake-ai fake-models
    ;;
  down) compose --profile test down -v ;;
  run)
    "$0" up
    export WEB_URL="http://localhost:$WEB_PORT" KEYCLOAK_URL="http://localhost:$KEYCLOAK_PORT" KAFKA_BROKERS="localhost:$KAFKA_PORT"
    node scripts/smoke.mjs
    npx playwright test announcement calculations canvas connectors exploration governance leanix live login members promotion reviews root sso subject
    npx playwright test performance
    ;;
  *) echo "Usage: $0 up|run|down" >&2; exit 1 ;;
esac
