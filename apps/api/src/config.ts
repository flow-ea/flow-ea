import { DEFAULT_MODEL_LIBRARY_URL } from '@flow-ea/shared';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

function database() {
  const mode = process.env.DATABASE_MODE ?? 'postgres';
  if (mode === 'embedded') {
    // Embedded data is lost on restart, so it has to be asked for and can never be a fallback.
    if (process.env.NODE_ENV === 'production') throw new Error('DATABASE_MODE=embedded is for development only');
    return { mode: 'embedded' as const };
  }
  if (mode !== 'postgres') throw new Error(`Unknown DATABASE_MODE ${mode}`);
  return {
    mode: 'postgres' as const,
    url: required('DATABASE_URL'),
    workerUrl: required('DATABASE_WORKER_URL'),
  };
}

/**
 * Keycloak's own address and realm, as the API reaches it. They default to those of OIDC_JWKS_URL,
 * which is already Keycloak's address inside the network, such as http://keycloak:8080/auth/realms/flow-ea/….
 */
function keycloakFromJwks() {
  const jwks = required('OIDC_JWKS_URL');
  const m = jwks.match(/^(.*)\/realms\/([^/]+)\//);
  const url = process.env.KEYCLOAK_INTERNAL_URL || m?.[1];
  const realm = process.env.KEYCLOAK_REALM || (m ? decodeURIComponent(m[2]!) : 'flow-ea');
  if (!url) throw new Error('Set KEYCLOAK_INTERNAL_URL: OIDC_JWKS_URL does not show where Keycloak is');
  return { url, realm };
}

function modelLibraryUrl(): string | null {
  const v = process.env.FLOW_EA_MODELS_URL;
  if (v === undefined) return DEFAULT_MODEL_LIBRARY_URL;
  return v.trim() === '' || v.trim() === 'off' ? null : v.trim();
}

export function loadConfig() {
  return {
    port: Number(process.env.PORT ?? 3000),
    database: database(),
    oidcIssuer: required('OIDC_ISSUER'),
    oidcJwksUrl: required('OIDC_JWKS_URL'),
    oidcAudience: required('OIDC_AUDIENCE'),
    // Optional, so a development instance can run without a broker.
    kafkaBrokers: process.env.KAFKA_BROKERS?.split(',') ?? null,
    eventsTopic: process.env.EVENTS_TOPIC ?? 'flow-ea.events',
    // The Keycloak client of the agent worker's service account (14.23).
    agentClientId: process.env.AGENT_CLIENT_ID ?? 'flow-ea-agent',
    // Where people reach Flow, which sources send them back to after signing in (14.26).
    publicUrl: process.env.PUBLIC_URL || null,
    // Keycloak as the API reaches it, and the service account that makes and disables accounts (15.11).
    // Without the secret, Administrators can add only people who have already signed in.
    accounts: process.env.KEYCLOAK_ADMIN_CLIENT_SECRET
      ? {
          ...keycloakFromJwks(),
          clientId: process.env.KEYCLOAK_ADMIN_CLIENT_ID || 'flow-ea-admin',
          clientSecret: process.env.KEYCLOAK_ADMIN_CLIENT_SECRET,
        }
      : null,
    // The company's identity provider, by its alias in Keycloak, if one is connected (15.15).
    sso: process.env.FLOW_EA_SSO_ALIAS
      ? { alias: process.env.FLOW_EA_SSO_ALIAS, name: process.env.FLOW_EA_SSO_NAME || 'your company' }
      : null,
    // Development and test stacks only: lets anyone signed in create an organisation (15.18).
    openOrgCreation: process.env.FLOW_EA_OPEN_ORG_CREATION === 'true',
    // Where ready-made metamodels are read from (1.26): flow-models on GitHub unless set. Empty or "off" turns it off.
    modelLibraryUrl: modelLibraryUrl(),
  };
}
