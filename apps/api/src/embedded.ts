import { PGlite } from '@electric-sql/pglite';
import type { Connection, Db } from './db.js';
import { applyMigrations } from './migrate.js';

/** Mirrors the roles in infra/postgres/01-init.sh, so tenant isolation works the same way here. */
export const BOOTSTRAP = `
  CREATE ROLE flow_ea_owner NOLOGIN;
  CREATE ROLE flow_ea_app NOLOGIN NOBYPASSRLS;
  CREATE ROLE flow_ea_worker NOLOGIN NOBYPASSRLS;
  CREATE SCHEMA app AUTHORIZATION flow_ea_owner;
`;

/**
 * An in-process, in-memory Postgres for development and tests. Nothing survives a restart.
 * PGlite has one connection, so a lock gives each caller exclusive use of it, and each caller
 * switches to its own role because the default superuser would bypass row-level security.
 */
export async function startEmbedded(): Promise<{ pool: Db; workerPool: Db; stop: () => Promise<void> }> {
  const pg = new PGlite();
  await pg.waitReady;

  let tail: Promise<unknown> = Promise.resolve();
  const acquire = (): Promise<() => void> =>
    new Promise((resolve) => {
      const previous = tail;
      tail = new Promise<void>((done) => {
        void previous.then(() => resolve(done));
      });
    });

  const query = async (sql: string, params?: unknown[]) => {
    const r = await pg.query<Record<string, unknown>>(sql, params as unknown[] | undefined);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  };

  const dbForRole = (role: string): Db => {
    const connect = async (): Promise<Connection> => {
      const release = await acquire();
      await pg.exec(`SET ROLE ${role}`);
      return { query, release };
    };
    return {
      connect,
      query: async (sql, params) => {
        const c = await connect();
        try {
          return await c.query(sql, params);
        } finally {
          c.release();
        }
      },
      end: async () => undefined,
    };
  };

  await pg.exec(BOOTSTRAP);
  await pg.exec('SET ROLE flow_ea_owner');
  await applyMigrations({ query, exec: async (sql) => { await pg.exec(sql); } }, () => undefined);

  return {
    pool: dbForRole('flow_ea_app'),
    workerPool: dbForRole('flow_ea_worker'),
    stop: () => pg.close(),
  };
}
