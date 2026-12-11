import pg from 'pg';
import { buildApp } from './app.js';
import type { Db } from './db.js';
import { keycloakAccounts } from './accounts.js';
import { keycloakVerifier } from './auth.js';
import { loadConfig } from './config.js';
import { redpandaSink } from './redpanda.js';
import { startImportWorker } from './repo/imports.js';
import { startWorker, type EventSink } from './worker.js';
import { modelLibrary } from './modelLibrary.js';

const config = loadConfig();

async function openDatabase(): Promise<{ pool: Db; workerPool: Db; stopDatabase: () => Promise<void> }> {
  if (config.database.mode === 'embedded') {
    // Loaded only here: PGlite is a development dependency and is not in the production image.
    const { startEmbedded } = await import('./embedded.js');
    const embedded = await startEmbedded();
    return { pool: embedded.pool, workerPool: embedded.workerPool, stopDatabase: embedded.stop };
  }
  const main = new pg.Pool({ connectionString: config.database.url });
  const worker = new pg.Pool({ connectionString: config.database.workerUrl, max: 2 });
  return { pool: main, workerPool: worker, stopDatabase: async () => { await Promise.all([main.end(), worker.end()]); } };
}
const { pool, workerPool, stopDatabase } = await openDatabase();

const app = buildApp({
  pool,
  logger: true,
  version: process.env.APP_VERSION ?? 'dev',
  embedded: config.database.mode === 'embedded',
  verifyToken: keycloakVerifier({ issuer: config.oidcIssuer, jwksUrl: config.oidcJwksUrl, audience: config.oidcAudience }),
  workerPool,
  agentClientId: config.agentClientId,
  publicUrl: config.publicUrl,
  accounts: config.accounts ? keycloakAccounts(config.accounts) : null,
  openOrgCreation: config.openOrgCreation,
  sso: config.sso,
  modelLibrary: config.modelLibraryUrl ? modelLibrary(config.modelLibraryUrl) : null,
});

if (!config.accounts) app.log.warn('KEYCLOAK_ADMIN_CLIENT_SECRET is not set, so Administrators can add only people who have already signed in');

if (config.database.mode === 'embedded') {
  app.log.warn('Running on the embedded database. All data is lost when the API restarts');
}

const sink: { send: EventSink; close: () => Promise<void> } = config.kafkaBrokers
  ? redpandaSink({ brokers: config.kafkaBrokers, topic: config.eventsTopic })
  : {
      send: async (e) => app.log.info({ eventId: e.id, eventType: e.type }, 'event published to the log, because no broker is configured'),
      close: async () => undefined,
    };
const stopWorker = startWorker(
  workerPool,
  sink.send,
  (e) => app.log.error(e, 'event publishing failed, and will retry'),
);

const stopImports = startImportWorker(workerPool, pool, (e) => app.log.error(e, 'an import failed'));

const shutdown = async () => {
  stopWorker();
  stopImports();
  await app.close();
  await sink.close();
  await stopDatabase();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: '0.0.0.0', port: config.port });
