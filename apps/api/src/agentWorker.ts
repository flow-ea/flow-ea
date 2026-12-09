import { agentApi, startAgentWorker } from './agent/worker.js';

/**
 * The agent-worker container's entry point (14.23): the API's image with another start command. It
 * holds no database credentials, only its own service account's, and reaches the API, the AI endpoint
 * and the sources an Administrator registered.
 */
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const api = agentApi({
  apiUrl: required('API_URL').replace(/\/+$/, ''),
  tokenUrl: required('AGENT_TOKEN_URL'),
  clientId: process.env.AGENT_CLIENT_ID ?? 'flow-ea-agent',
  clientSecret: required('AGENT_CLIENT_SECRET'),
});

const log = (message: string, extra?: unknown) => {
  const detail = extra instanceof Error ? extra.message : extra === undefined ? '' : JSON.stringify(extra);
  console.log(JSON.stringify({ time: new Date().toISOString(), message, ...(detail ? { detail } : {}) }));
};

const stop = startAgentWorker({ api, log }, Number(process.env.AGENT_POLL_MS ?? 5000));
log('agent worker started');
const shutdown = () => { stop(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
