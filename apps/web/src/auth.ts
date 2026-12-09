import Keycloak from 'keycloak-js';

import './config';
export const keycloak = new Keycloak({
  // Set when the web container starts, so that one image works anywhere.
  url: window.FLOW_EA_CONFIG?.keycloakUrl ?? import.meta.env.VITE_KEYCLOAK_URL ?? 'http://localhost:8180',
  realm: 'flow-ea',
  clientId: 'flow-ea-web',
});
