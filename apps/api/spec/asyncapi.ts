import type { ZodTypeAny } from 'zod';
import { EVENTS, LIVE_CLIENT, LIVE_SERVER, payloadOf } from './events.js';
import { SchemaWriter, type Json } from './jsonSchema.js';

/** Builds the AsyncAPI document (18.13), which is published at /docs/asyncapi.json. */

const INTRODUCTION = `What Flow sends as things change: the events it publishes to its broker, for other systems, and the live editing socket, for programs that follow one open diagram.

Start with [Receiving events](/docs/integrations/events/) for connecting, a worked example and what delivery promises.`;

const messageName = (type: string) => type.replace(/(?:^|[._])(\w)/g, (_, c: string) => c.toUpperCase());

export function asyncApi(version: string): Json {
  const w = new SchemaWriter();
  const messages: Json = {};
  for (const e of EVENTS) {
    messages[messageName(e.type)] = {
      name: e.type, title: e.type, summary: e.summary, contentType: 'application/json', payload: w.schema(payloadOf(e)),
      headers: { type: 'object', required: ['event-id', 'event-type'], properties: { 'event-id': { type: 'string', format: 'uuid', description: 'The payload\'s `id`' }, 'event-type': { const: e.type } } },
      correlationId: { $ref: '#/components/correlationIds/action' },
      bindings: { kafka: { key: { type: 'string', format: 'uuid', description: 'The organisation\'s id, so that one organisation\'s events share a partition' } } },
    };
  }
  const events = Object.keys(messages);
  const live = (name: string, title: string, summary: string, payload: ZodTypeAny) => { messages[name] = { name: title, title, summary, contentType: 'application/json', payload: w.schema(payload) }; return name; };
  const client = Object.fromEntries(LIVE_CLIENT.options.map((x) => [x.shape.type.value, x as ZodTypeAny]));
  const signIn = live('LiveSendAuth', 'auth', 'Signs in. Send it within ten seconds of connecting, and again with each fresh token before the last expires.', client.auth!);
  const cursor = live('LiveSendPresence', 'presence', 'Says where your own cursor is. It is passed on to the others and never stored.', client.presence!);
  const received = Object.entries(LIVE_SERVER).map(([type, m]) => live(`Live${messageName(type)}`, type, m.summary, m.payload));
  const shared = received.filter((n) => n !== 'LivePresence' && n !== 'LiveLeft');

  const inChannel = (names: string[]) => Object.fromEntries(names.map((n) => [n, { $ref: `#/components/messages/${n}` }]));
  const refs = (channel: string, names: string[]) => names.map((n) => ({ $ref: `#/channels/${channel}/messages/${n}` }));
  const parameter = (description: string) => ({ description });
  return {
    asyncapi: '3.0.0',
    info: { title: 'Flow events', version, description: INTRODUCTION, license: { name: 'Apache 2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' } },
    defaultContentType: 'application/json',
    servers: {
      broker: { host: 'redpanda:9092', protocol: 'kafka', description: 'Flow\'s Redpanda broker, which speaks the Kafka protocol, on its Compose network. A local stack also publishes it at `localhost:19092`. It has no sign-in and no encryption, so it must never be reachable from outside.' },
      web: { host: 'flow.example.com', protocol: 'wss', description: 'The address you open Flow at. A local stack is `ws://localhost:8080`.' },
    },
    channels: {
      events: {
        address: 'flow-ea.events', title: 'Events', servers: [{ $ref: '#/servers/broker' }], messages: inChannel(events),
        description: 'Every event of every organisation, on one topic. `EVENTS_TOPIC` can rename it.', bindings: { kafka: { topic: 'flow-ea.events', partitions: 3 } },
      },
      live: {
        address: '/api/orgs/{org}/workspaces/{ws}/diagrams/{id}/live', title: 'Live editing', servers: [{ $ref: '#/servers/web' }], messages: inChannel([signIn, cursor, ...received]),
        description: 'One diagram, as people edit it. It sends only what others did: to change the diagram, use the API. Anyone who can read the model may connect. It closes with 4401 to sign in again, 4403 if you may not see the diagram, 4404 if it does not exist or is deleted, and 4408 if you fall too far behind.',
        parameters: { org: parameter('The organisation\'s id'), ws: parameter('The workspace\'s id'), id: parameter('The diagram\'s id') },
      },
      sharedLive: {
        address: '/api/share/{token}/w/diagrams/{id}/live', title: 'Live share link', servers: [{ $ref: '#/servers/web' }], messages: inChannel(shared),
        description: 'The same for a share link\'s viewers, who need not sign in and see nobody\'s cursor.',
        parameters: { token: parameter('The share link\'s token'), id: parameter('The diagram\'s id') },
      },
    },
    operations: {
      publishEvents: { action: 'send', channel: { $ref: '#/channels/events' }, title: 'Publish events', summary: 'Flow publishes each event once its change is committed.', messages: refs('events', events) },
      sendLiveChanges: { action: 'send', channel: { $ref: '#/channels/live' }, title: 'Send live changes', summary: 'What Flow sends to whoever has the diagram open.', messages: refs('live', received) },
      receiveLiveMessages: { action: 'receive', channel: { $ref: '#/channels/live' }, title: 'Receive live messages', summary: 'What you send to Flow.', messages: refs('live', [signIn, cursor]) },
      sendSharedLiveChanges: { action: 'send', channel: { $ref: '#/channels/sharedLive' }, title: 'Send live changes to a share link', summary: 'What Flow sends to a share link\'s viewers.', messages: refs('sharedLive', shared) },
    },
    components: {
      messages,
      correlationIds: { action: { location: '$message.payload#/correlationId', description: 'The same for every event of one action' } },
      schemas: Object.fromEntries(Object.entries(w.components).sort(([a], [b]) => (a < b ? -1 : 1))),
    },
  };
}
