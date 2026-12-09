import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Identity, VerifyToken } from './app.js';

/** Verifies Keycloak access tokens: signature, issuer, audience and expiry. */
export function keycloakVerifier(o: { issuer: string; jwksUrl: string; audience: string }): VerifyToken {
  const jwks = createRemoteJWKSet(new URL(o.jwksUrl));
  return async (token): Promise<Identity> => {
    const { payload } = await jwtVerify(token, jwks, { issuer: o.issuer, audience: o.audience, algorithms: ['RS256'] });
    if (!payload.sub) throw new Error('Token has no subject');
    const email = typeof payload.email === 'string' ? payload.email : '';
    const name = typeof payload.name === 'string' ? payload.name : email || payload.sub;
    return {
      sub: payload.sub, email, name,
      ...(typeof payload.auth_time === 'number' ? { authTime: payload.auth_time } : {}),
      ...(typeof payload.exp === 'number' ? { expiresAt: payload.exp } : {}),
      ...(typeof payload.azp === 'string' ? { clientId: payload.azp } : {}),
      // Set by a mapper on the web client when the person signed in through a company's provider (15.15).
      ...(typeof payload.identity_provider === 'string' ? { identityProvider: payload.identity_provider } : {}),
    };
  };
}
