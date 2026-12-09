import { Kafka, logLevel, Partitioners, type Producer } from 'kafkajs';
import type { EventSink } from './worker.js';

/**
 * Publishes events to RedPanda through its Kafka API. Events are keyed by organisation, so each
 * organisation's events stay in order. Connecting is lazy and retried, so the API keeps working
 * while RedPanda is down, and events wait in the outbox until it returns.
 */
export function redpandaSink(o: { brokers: string[]; topic: string }): { send: EventSink; close: () => Promise<void> } {
  const kafka = new Kafka({ clientId: 'flow-ea-api', brokers: o.brokers, logLevel: logLevel.NOTHING });
  let producer: Promise<Producer> | null = null;

  const connect = async (): Promise<Producer> => {
    const admin = kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({ topics: [{ topic: o.topic, numPartitions: 3 }], waitForLeaders: true });
    } finally {
      await admin.disconnect();
    }
    const p = kafka.producer({ idempotent: true, maxInFlightRequests: 1, createPartitioner: Partitioners.DefaultPartitioner });
    await p.connect();
    return p;
  };

  return {
    send: async (event) => {
      producer ??= connect();
      try {
        const p = await producer;
        await p.send({
          topic: o.topic,
          messages: [{
            key: event.org_id,
            value: JSON.stringify(event.payload),
            headers: { 'event-id': event.id, 'event-type': event.type },
          }],
        });
      } catch (e) {
        const stale = producer;
        producer = null;
        await stale?.then((p) => p.disconnect()).catch(() => undefined);
        throw e;
      }
    },
    close: async () => {
      await producer?.then((p) => p.disconnect()).catch(() => undefined);
    },
  };
}
