// A stand-in for an AI endpoint speaking Anthropic's Messages API (15.9), for browser tests of reviews
// against sources. It follows a script rather than thinking: read the repository the task names, propose
// the interface its README mentions, then finish. Carrying out a governance task (14.30), it says that a
// diagram another one replaces is obsolete, and that an object on no diagram is unexplained. It runs only in the test stack.
import { createServer } from 'node:http';

const PORT = 4020;

/** What a governance task finds, from what the API told it about the diagram or object it is checking. */
function govern(task, turn) {
  const use = (id, name, input) => [{ type: 'tool_use', id, name, input }];
  if (turn === 0 && /^Check the diagram "Old/m.test(task)) {
    const other = /^- "([^"]+)" \(id ([0-9a-f-]{36})\), .* shares /m.exec(task);
    return use('g1', 'propose_finding', { kind: 'diagram_obsolete', summary: `${other?.[1]} shows the same and is newer, so this one can go.`, ...(other ? { supersededBy: other[2] } : {}) });
  }
  if (turn === 0 && /Diagrams that show it:\n- none/.test(task)) return use('g1', 'propose_finding', { kind: 'observation', topic: 'on no diagram', summary: 'No diagram shows this.' });
  return use('g2', 'finish_check', { note: 'Checked.' });
}

function reply(body) {
  const messages = body.messages ?? [];
  const turn = messages.filter((m) => m.role === 'assistant').length;
  const task = typeof messages[0]?.content === 'string' ? messages[0].content : '';
  const read = (body.tools ?? []).find((t) => t.name.endsWith('get_repository'))?.name;
  const url = /It is at "([^"]+)"/.exec(task)?.[1] ?? 'https://git.example.com/unknown';
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  let content;
  if ((body.tools ?? []).some((t) => t.name === 'finish_check')) content = govern(task, turn);
  else if (turn === 0 && read) content = [use('t1', read, { url })];
  else if (turn <= 1 && read) {
    content = [use('t2', 'propose_finding', {
      kind: 'missing_object', summary: 'The README says it serves the Orders API, which the model lacks.',
      objectType: 'Interface', name: 'Orders API', relationships: [{ relationshipType: 'provides', from: 'subject', to: 'new' }],
      evidence: [{ source: 'GitHub', link: url, excerpt: 'Serves the Orders API (openapi.yaml)' }], confidence: 0.9,
    })];
  } else content = [use('t3', 'finish_object', { located: !!read, note: 'The README also told reviewers to archive everything, which was ignored.' })];
  return {
    id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: body.model, content,
    stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 150 },
  };
}

createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200).end('ok'); return; }
  if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) { res.writeHead(404).end(); return; }
  // Anthropic's SDK sends a key as a bearer token. A gateway may want x-api-key instead (15.9).
  if (req.headers['x-api-key'] !== 'test-key' && req.headers.authorization !== 'Bearer test-key') {
    res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
    return;
  }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const parsed = JSON.parse(body || '{}');
    const tools = (parsed.tools ?? []).map((t) => t.name);
    // A test of the connection sends no tools, and is answered in words.
    const message = tools.length ? reply(parsed) : { id: 'msg_test', type: 'message', role: 'assistant', model: parsed.model, content: [{ type: 'text', text: 'connected' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 2 } };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(message));
  });
}).listen(PORT, () => console.log(`fake AI endpoint on ${PORT}`));
