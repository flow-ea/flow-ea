/* eslint-disable @typescript-eslint/no-explicit-any */
import { AppError } from './errors.js';
import type { LiveNotice } from './live.js';

/** The small part of a database connection the application uses. Postgres and PGlite both provide it. */
export interface Tx {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}
export interface Connection extends Tx {
  release(): void;
}
export interface Db extends Tx {
  connect(): Promise<Connection>;
  end(): Promise<void>;
}

const noticesByTx = new WeakMap<object, LiveNotice[]>();
const committedListeners = new Set<(notices: LiveNotice[]) => void>();

/**
 * Queues a notice for live collaboration (N4), sent only if the transaction commits, so no one
 * hears of a change that did not happen. Outside withTx, such as in migrations, it is dropped.
 */
export function noticeAfterCommit(tx: Tx, notice: LiveNotice): void {
  noticesByTx.get(tx)?.push(notice);
}

/** Hears every committed transaction's notices, in this process. Returns a function that stops it. */
export function onCommitted(listener: (notices: LiveNotice[]) => void): () => void {
  committedListeners.add(listener);
  return () => committedListeners.delete(listener);
}

/** Runs fn in a transaction with the tenant context set, so row-level security applies. */
export async function withTx<T>(
  db: Db,
  context: { orgId?: string | null; userId?: string | null },
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const conn = await db.connect();
  // A wrapper per transaction, because PGlite hands every caller the same connection object.
  const tx: Tx = { query: (sql, params) => conn.query(sql, params) };
  const notices: LiveNotice[] = [];
  noticesByTx.set(tx, notices);
  try {
    await tx.query('BEGIN');
    await tx.query(`SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)`, [
      context.orgId ?? '',
      context.userId ?? '',
    ]);
    const result = await fn(tx);
    await tx.query('COMMIT');
    if (notices.length) {
      for (const listener of committedListeners) {
        try { listener(notices); } catch { /* A listener's failure must not fail a write that has committed. */ }
      }
    }
    return result;
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * Runs fn able to see archived rows, which row-level security otherwise hides (005_archive.sql).
 * Keep it around only the statements that need them, because every query inside sees them too.
 */
export async function withArchived<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.query(`SELECT set_config('app.show_archived', 'on', true)`);
  try {
    return await fn();
  } finally {
    // After a failed statement the transaction refuses this too, and rolling back resets the setting anyway.
    await tx.query(`SELECT set_config('app.show_archived', '', true)`).catch(() => undefined);
  }
}

/**
 * Runs fn able to write to the Live workspace, which 016_live.sql otherwise refuses (8.9). Only
 * promotion, and the few things that are not model changes, such as purging Live's archive, use it.
 */
export async function withLiveWrites<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.query(`SELECT set_config('app.live_write', 'on', true)`);
  try {
    return await fn();
  } finally {
    await tx.query(`SELECT set_config('app.live_write', '', true)`).catch(() => undefined);
  }
}

/**
 * Runs fn able to change the model while an Administrator has made it read-only, which
 * 032_read_only_model.sql otherwise refuses (15.19). Only what the model's authority brings in
 * (imports), the metamodel, promotion, purging the archive, deleting a workspace and resetting use it.
 */
export async function withModelWrites<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.query(`SELECT set_config('app.model_write', 'on', true)`);
  try {
    return await fn();
  } finally {
    await tx.query(`SELECT set_config('app.model_write', '', true)`).catch(() => undefined);
  }
}

/**
 * Runs fn and then undoes everything it wrote, with the notices it queued, so a preview can try a change
 * with every rule the real one meets. Returns fn's result, or the error that stopped it.
 */
export async function withRollback<T>(tx: Tx, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  const notices = noticesByTx.get(tx);
  const queued = notices?.length ?? 0;
  await tx.query('SAVEPOINT trial');
  let out: { ok: true; value: T } | { ok: false; error: unknown };
  try {
    out = { ok: true, value: await fn() };
  } catch (error) {
    out = { ok: false, error };
  }
  await tx.query('ROLLBACK TO SAVEPOINT trial');
  await tx.query('RELEASE SAVEPOINT trial');
  notices?.splice(queued);
  return out;
}

/** The error the database raises for a write to Live (016_live.sql). */
export const LIVE_READ_ONLY = 'NF001';
/** The error the database raises for a change to a read-only model (032_read_only_model.sql). */
export const MODEL_READ_ONLY = 'NF002';

/** Refuses a metamodel change that archived items still depend on, since restoring them would break. */
export async function refuseIfArchived(tx: Tx, table: 'objects' | 'relationships', column: string, ids: string | string[], what: string): Promise<void> {
  const { rows: [{ count }] } = await withArchived(tx, () => tx.query(
    `SELECT count(*)::int AS count FROM app.${table} WHERE archive_id IS NOT NULL AND ${column} = ANY($1::uuid[])`,
    [Array.isArray(ids) ? ids : [ids]],
  ));
  if (count > 0) throw new AppError(409, 'conflict', `${count} archived ${table === 'objects' ? 'object' : 'relationship'}(s) still use ${what}. Restore or purge them in Settings first`);
}

/**
 * A transaction the caller finishes itself, for long reads such as a streamed download. A read-only
 * snapshot sees one consistent state of the data however long it stays open.
 */
export async function connectTx(db: Db, context: { orgId: string; userId: string }, options: { readOnlySnapshot: boolean }) {
  const tx = await db.connect();
  try {
    await tx.query(options.readOnlySnapshot ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    await tx.query(`SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)`, [context.orgId, context.userId]);
  } catch (e) {
    tx.release();
    throw e;
  }
  return {
    tx: tx as Tx,
    done: async () => {
      await tx.query('COMMIT').catch(() => undefined);
      tx.release();
    },
  };
}
