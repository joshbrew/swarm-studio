import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, providerProfiles } from '../src/index.mjs';
const body = {
  model: 'test',
  instructions: 'Review',
  input: '{}',
  max_output_tokens: 5,
  text: { format: { type: 'json_schema', schema: { type: 'object' }, name: 'test', strict: true } },
};
test('provider transports send only their own auth format, normalize usage and never follow redirects', async (t) => {
  const requests = [];
  const replies = [
    {
      status: 'completed',
      usage: { input_tokens: 10, output_tokens: 2 },
      output: [{ content: [{ type: 'output_text', text: '{}' }] }],
    },
    {
      stop_reason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 2 },
      content: [{ type: 'text', text: '{}' }],
    },
    {
      choices: [{ finish_reason: 'stop', message: { content: '{}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    },
  ];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push({ url, ...opts });
    return Response.json(replies.shift());
  });
  for (const type of ['openai', 'anthropic', 'compatible']) {
    const { primary } = providerProfiles(
      { providers: { default: { type, model: 'test', rates: [1, 2] } } },
      {},
    );
    const result = await generate(type + '-test-key', body, new AbortController().signal, primary);
    assert.deepEqual(result, { text: '{}', usage: { input_tokens: 10, output_tokens: 2 } });
  }
  const [a, b, c] = requests;
  assert.equal(a.url, 'https://api.openai.com/v1/responses');
  assert.equal(a.headers.authorization, 'Bearer openai-test-key');
  assert.equal(b.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(b.headers['x-api-key'], 'anthropic-test-key');
  assert.ok(!b.headers.authorization);
  assert.equal(c.headers.authorization, 'Bearer compatible-test-key');
  assert.equal(c.url, 'http://127.0.0.1:1337/v1/chat/completions');
  for (const req of requests) {
    assert.equal(req.redirect, 'error');
    assert.ok(!req.body.includes('test-key'));
  }
});

test('compatible HTTP path verifies structured and basic responses and rejects redirects and oversize streams', async (t) => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { diagnose } = await import('../src/providers.mjs');
  const received = [];
  let mode = 'ok';
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'fixture' }] }));
    if (req.url !== '/v1/chat/completions') {
      res.writeHead(404);
      return res.end();
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    received.push(JSON.parse(raw));
    if (mode === 'redirect') {
      res.writeHead(302, { location: '/v1/models' });
      return res.end();
    }
    if (mode === 'stream') {
      res.write('{"padding":"');
      res.write('x'.repeat(4 * 1024 * 1024));
      return res.end('"}');
    }
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const profile = (structured) =>
    providerProfiles(
      {
        providers: {
          default: {
            model: 'fixture',
            type: 'compatible',
            structured,
            baseEnv: 'SWARM_URL_TEST',
            keyEnv: null,
            rates: [0, 0],
          },
        },
      },
      { SWARM_URL_TEST: origin + '/v1', SWARM_ALLOWED_ORIGINS: origin },
    ).primary;
  const request = (structured) => generate('', body, AbortSignal.timeout(8000), profile(structured));
  for (const structured of [true, false]) {
    const r = await request(structured);
    assert.equal(r.text, '{}');
    assert.equal(r.usage.input_tokens, 0);
  }
  assert.equal(received[0].response_format.type, 'json_schema');
  assert.equal(received[1].response_format, undefined);
  assert.match(received[1].messages[0].content, /Return only JSON/);
  const results = await diagnose({
    profiles: [profile(true)],
    keys: new Map(),
    plugins: { provider: () => null },
  });
  assert.equal(results[0].status, 'Available');
  mode = 'redirect';
  await assert.rejects(request(false), /network/);
  mode = 'stream';
  await assert.rejects(request(false), /Invalid provider response/);
});
test('hosted adapter usage preserves cached input and rejects interrupted completions', async (t) => {
  const { normalizeResponse } = await import('../src/providers.mjs');
  const reply = normalizeResponse(
    { type: 'anthropic' },
    {
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '{}' }],
      usage: {
        input_tokens: 10,
        output_tokens: 2,
        cache_read_input_tokens: 7,
        cache_creation_input_tokens: 3,
      },
    },
  );
  assert.equal(reply.usage.input_tokens, 20);
  assert.deepEqual(reply.usage.input_tokens_details, { cached_tokens: 7, cache_write_tokens: 3 });
  assert.equal(
    normalizeResponse({ type: 'openai' }, { status: 'incomplete', usage: {}, output: [] }).text,
    null,
  );
  const fakeKey = 'test-only-credential';
  t.mock.method(globalThis, 'fetch', async () => new Response(fakeKey, { status: 401 }));
  await assert.rejects(
    generate(fakeKey, body, new AbortController().signal, {
      name: 'test',
      type: 'openai',
      model: 'fixture',
    }),
    (e) => e.rejected && e.status === 401 && !e.message.includes(fakeKey),
  );
});

test('charge refusals expose a safe reason without echoing provider text', async (t) => {
  let code = 'insufficient_quota';
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { code, message: 'private provider detail' } }, { status: 429 }),
  );
  for (const [c, expected] of [
    ['insufficient_quota', /quota exhausted/],
    ['rate_limit_exceeded', /Temporary rate limit/],
    ['unknown', /permissions/],
  ]) {
    code = c;
    await assert.rejects(
      generate('fixture', body, new AbortController().signal, {
        type: 'openai',
        name: 'test',
        model: 'fixture',
      }),
      (e) => e.rejected && expected.test(e.message) && !e.message.includes('private provider detail'),
    );
  }
});
