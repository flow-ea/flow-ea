import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

interface MigrationRunner {
  query(sql: string, params?: unknown[]): Promise<{ rows: { name?: string }[] }>;
  /** Runs a script of several statements. */
  exec(sql: string): Promise<void>;
}

/**
 * Applies pending SQL migrations in filename order, each in its own transaction. `until` stops after
 * the named file, so a test can put data in place as an older version had it before migrating on.
 */
export async function applyMigrations(db: MigrationRunner, log: (m: string) => void = console.log, until?: string): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS app.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query('SELECT name FROM app.schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql') && (!until || f <= until)).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    log(`Applying ${file}`);
    await db.query('BEGIN');
    try {
      await db.exec(await readFile(join(MIGRATIONS_DIR, file), 'utf8'));
      await db.query('INSERT INTO app.schema_migrations (name) VALUES ($1)', [file]);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  }
}

export async function migrate(connectionString: string, log: (m: string) => void = console.log): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await applyMigrations({ query: (sql, params) => client.query(sql, params), exec: async (sql) => { await client.query(sql); } }, log);
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error('Missing environment variable DATABASE_OWNER_URL');
  await migrate(url);
}
