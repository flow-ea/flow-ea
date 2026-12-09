import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';

const OIDC = { OIDC_ISSUER: 'i', OIDC_JWKS_URL: 'j', OIDC_AUDIENCE: 'a' };
const withEnv = (env: Record<string, string>) => {
  for (const k of ['DATABASE_MODE', 'DATABASE_URL', 'DATABASE_WORKER_URL', 'NODE_ENV', 'KEYCLOAK_ADMIN_CLIENT_SECRET', 'KEYCLOAK_INTERNAL_URL', 'KEYCLOAK_REALM']) vi.stubEnv(k, '');
  for (const [k, v] of Object.entries({ ...OIDC, ...env })) vi.stubEnv(k, v);
  if (!env.DATABASE_MODE) delete process.env.DATABASE_MODE;
};

describe('database mode', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('never falls back to the embedded database when the database URL is missing', () => {
    withEnv({});
    expect(() => loadConfig()).toThrow('DATABASE_URL');
  });
  it('refuses the embedded database in production', () => {
    withEnv({ DATABASE_MODE: 'embedded', NODE_ENV: 'production' });
    expect(() => loadConfig()).toThrow('development only');
  });
  it('uses the embedded database only when asked', () => {
    withEnv({ DATABASE_MODE: 'embedded' });
    expect(loadConfig().database.mode).toBe('embedded');
  });
  it('rejects an unknown mode', () => {
    withEnv({ DATABASE_MODE: 'sqlite' });
    expect(() => loadConfig()).toThrow('Unknown');
  });
});

describe('accounts (15.11)', () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const base = { DATABASE_MODE: 'embedded' };

  it('is off without a secret', () => {
    withEnv(base);
    expect(loadConfig().accounts).toBeNull();
  });
  it('finds Keycloak and its realm from the JWKS address when not given', () => {
    withEnv({ ...base, KEYCLOAK_ADMIN_CLIENT_SECRET: 's', OIDC_JWKS_URL: 'http://keycloak:8080/auth/realms/flow-ea/protocol/openid-connect/certs' });
    expect(loadConfig().accounts).toMatchObject({ url: 'http://keycloak:8080/auth', realm: 'flow-ea', clientId: 'flow-ea-admin', clientSecret: 's' });
  });
  it('takes the address and realm when given', () => {
    withEnv({ ...base, KEYCLOAK_ADMIN_CLIENT_SECRET: 's', KEYCLOAK_INTERNAL_URL: 'http://kc:9000', KEYCLOAK_REALM: 'other' });
    expect(loadConfig().accounts).toMatchObject({ url: 'http://kc:9000', realm: 'other' });
  });
  it('says what to set when the JWKS address shows no realm', () => {
    withEnv({ ...base, KEYCLOAK_ADMIN_CLIENT_SECRET: 's', OIDC_JWKS_URL: 'http://idp.example.com/keys' });
    expect(() => loadConfig()).toThrow('KEYCLOAK_INTERNAL_URL');
  });
});
