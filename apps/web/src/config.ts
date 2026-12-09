/** Written by `40-flow-ea-config.sh` when the web container starts, so that one image works anywhere. */
declare global {
  interface Window { FLOW_EA_CONFIG?: { keycloakUrl?: string; languages?: string[] } }
}
export {};
