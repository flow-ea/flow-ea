#!/bin/sh
# First-time setup on a server. Run it from the folder holding docker-compose.server.yml.
# It writes .env with new passwords, logs in to GHCR, and starts the stack. Running it again keeps .env.
# Usage: scripts/setup-server.sh https://flow-ea.example.com
set -eu
cd "$(dirname "$0")/.."
URL="${1:-}"
for f in docker-compose.server.yml infra/postgres/01-init.sh infra/keycloak/flow-ea-realm.server.json infra/keycloak/themes/flow-ea/login/theme.properties infra/backup/backup-loop.sh; do
  [ -f "$f" ] || { echo "$f is missing or is not a file. Copy it from the repository, and see \"Run it on a server\" in the documentation, at /docs/operations/server/ on any Flow." >&2; exit 1; }
done
if [ ! -f .env ]; then
  case "$URL" in
    https://*) ;;
    *) echo "Usage: $0 https://your-domain" >&2; exit 1 ;;
  esac
  printf 'Address of this server that Nginx Proxy Manager can reach: '; read -r PROXY_BIND
  printf 'GitHub username: '; read -r GHCR_USER
  printf 'GitHub token with read:packages (not shown): '; stty -echo; read -r GHCR_TOKEN; stty echo; echo
  secret() { openssl rand -hex 24; }
  umask 077
  cat > .env <<EOF
COMPOSE_FILE=docker-compose.server.yml
FLOW_EA_URL=$URL
PROXY_BIND=$PROXY_BIND
WEB_PROXY_PORT=8080
FLOW_EA_VERSION=main
TZ=UTC
GHCR_USER=$GHCR_USER
GHCR_TOKEN=$GHCR_TOKEN
POSTGRES_PASSWORD=$(secret)
KEYCLOAK_DB_PASSWORD=$(secret)
FLOW_EA_OWNER_PASSWORD=$(secret)
FLOW_EA_APP_PASSWORD=$(secret)
FLOW_EA_WORKER_PASSWORD=$(secret)
KEYCLOAK_ADMIN_PASSWORD=$(secret)
CONNECTOR_SECRET_KEY=$(secret)
AGENT_CLIENT_SECRET=$(secret)
KEYCLOAK_ADMIN_CLIENT_SECRET=$(secret)
BACKUP_DIR=./backups
BACKUP_KEEP_DAYS=14
EOF
  echo "Wrote .env. Keep it safe: it holds every password."
fi
set -a; . ./.env; set +a
mkdir -p "${BACKUP_DIR:-./backups}"
# A login of its own, because a server's Docker often has no keyring to store one in.
export DOCKER_CONFIG="$PWD/.docker"
mkdir -p .docker; chmod 700 .docker
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
docker compose pull
docker compose up -d
echo "Waiting for the stack. The first start takes a few minutes."
i=0
# Checked from inside, because the address only answers once Nginx Proxy Manager is set up.
until docker compose exec -T web wget -qO- http://127.0.0.1/api/health 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 90 ]; then
    echo "It has not started yet. See: docker compose logs api keycloak" >&2
    exit 1
  fi
  sleep 5
done
echo
# The admin console signs in through its realm's public address, which is blocked. This points the
# master realm alone at the SSH tunnel, so its console and sign-in both work there and nowhere else.
# It also gets the lockout the flow-ea realm's file sets, since nothing imports this realm.
docker compose exec -T keycloak sh -c '
  /opt/keycloak/bin/kcadm.sh config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user admin --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" &&
  /opt/keycloak/bin/kcadm.sh update realms/master --config /tmp/kc.cfg -s attributes.frontendUrl=http://localhost:8180/auth \
    -s bruteForceProtected=true -s permanentLockout=false -s failureFactor=10 -s waitIncrementSeconds=60 -s maxFailureWaitSeconds=900 -s maxDeltaTimeSeconds=43200'
echo "Running. Now set up Nginx Proxy Manager for $FLOW_EA_URL: see \"Run it on a server\" in the documentation, at /docs/operations/server/ on any Flow."
echo
echo "Then, to create the first user:"
echo "  1. From your own machine: ssh -L 8180:localhost:8180 <this server>"
echo "  2. Open http://localhost:8180/auth/admin, and sign in as admin with KEYCLOAK_ADMIN_PASSWORD from .env"
echo "  3. Switch to the flow-ea realm, add a user with an email address, and set a password"
echo "  4. Sign in at $FLOW_EA_URL as that user, and create your organisation"
