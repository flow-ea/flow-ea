#!/bin/sh
# Runs once, when the data volume is first created.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v kc_pw="$KEYCLOAK_DB_PASSWORD" -v owner_pw="$FLOW_EA_OWNER_PASSWORD" \
  -v app_pw="$FLOW_EA_APP_PASSWORD" -v worker_pw="$FLOW_EA_WORKER_PASSWORD" <<'SQL'
CREATE ROLE keycloak LOGIN PASSWORD :'kc_pw';
CREATE SCHEMA keycloak AUTHORIZATION keycloak;

-- owner runs migrations; app serves requests under row-level security;
-- worker only publishes the event outbox across tenants.
CREATE ROLE flow_ea_owner LOGIN PASSWORD :'owner_pw' CREATEDB;
CREATE ROLE flow_ea_app LOGIN PASSWORD :'app_pw' NOBYPASSRLS;
CREATE ROLE flow_ea_worker LOGIN PASSWORD :'worker_pw' NOBYPASSRLS;
CREATE SCHEMA app AUTHORIZATION flow_ea_owner;
SQL
