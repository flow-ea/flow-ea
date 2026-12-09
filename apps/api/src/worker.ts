import type { Db } from './db.js';

export interface PublishedEvent {
  id: string;
  org_id: string;
  type: string;
  payload: unknown;
}
export type EventSink = (event: PublishedEvent) => Promise<void>;

/**
 * Publishes committed events in order. SKIP LOCKED lets several API instances share the work.
 * A failed sink leaves the event unpublished, so delivery is at least once and consumers
 * should use the event ID to discard repeats.
 */
export async function publishBatch(pool: Db, sink: EventSink, limit = 100): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, org_id, type, payload FROM app.events WHERE published_at IS NULL
       ORDER BY seq LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    let published = 0;
    try {
      for (const row of rows) {
        await sink(row as PublishedEvent);
        await client.query('UPDATE app.events SET published_at = now() WHERE id = $1', [row.id]);
        published++;
      }
    } finally {
      // Keep what was delivered even if a later event in the batch fails.
      await client.query('COMMIT');
    }
    return published;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export function startWorker(pool: Db, sink: EventSink, onError: (e: unknown) => void, intervalMs = 1000) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const tick = async () => {
    try {
      while (!stopped && (await publishBatch(pool, sink)) > 0);
    } catch (e) {
      onError(e);
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
