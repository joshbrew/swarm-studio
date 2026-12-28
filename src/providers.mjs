import { imageId, checkDestination, isolatedWorker } from './isolation.mjs';
import { permissions } from './permissions.mjs';
import { MODEL, check, sensitive } from './guards.mjs';

import { fileRules } from './scope.mjs';
const defaults = {
  openai: { model: MODEL, key: 'OPENAI_API_KEY' },
  anthropic: { key: 'ANTHROPIC_API_KEY' },
  compatible: { key: 'SWARM_KEY_COMPATIBLE' },
};
export function providerProfiles(spec, env) {
  const definitions = spec.providers ?? { default: { type: 'openai' } };
  const profiles = new Map();
  for (const [name, entry] of Object.entries(definitions)) {
    const { type, model = defaults[type]?.model, keyEnv = defaults[type]?.key, baseEnv } = entry;
    check(
      /^[\w-]+$/.test(name) &&
        Object.hasOwn(defaults, type) &&
        typeof model === 'string' &&
        /^[\w./:@+-]{1,160}$/.test(model) &&
        !sensitive(model),
      'Invalid provider type, name or model.',
    );
    check(
      Object.keys(entry).every((k) =>
        [
          'type',
          'model',
          'rates',
          'cacheRates',
          'cacheInstructions',
          'keyEnv',
          'baseEnv',
          'structured',
          'parallel',
          'rpm',
          'files',
          'permissions',
          'fallbacks',
        ].includes(k),
      ),
      'Unknown provider option. Supply secrets and custom addresses via environment variables.',
    );
    let url,
      local = false;
    check(typeof keyEnv === 'string' || keyEnv === null, 'Invalid key alias.');
    if (type === 'compatible') {
      check(
        !baseEnv || (typeof baseEnv === 'string' && /^SWARM_URL_[A-Z0-9_]+$/.test(baseEnv)),
        'Use a SWARM_URL_ variable for custom API addresses.',
      );
      const base = baseEnv ? env[baseEnv] : 'http://127.0.0.1:1337/v1';
      let endpoint;
      try {
        endpoint = new URL(base);
      } catch {
        throw Error('Set a valid compatible API base URL in ' + baseEnv);
      }
      local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
      check(
        (endpoint.protocol === 'https:' || (local && endpoint.protocol === 'http:')) &&
          !endpoint.username &&
          !endpoint.password &&
          !endpoint.search &&
          !endpoint.hash &&
          !sensitive(endpoint.pathname),
        'Use HTTPS or a loopback server, without credentials or query parameters.',
      );
      url = endpoint.href.replace(/\/+$/, '') + '/chat/completions';
    } else check(!baseEnv, 'Hosted API addresses are fixed.');
    check(
      keyEnv === defaults[type].key ||
        (typeof keyEnv === 'string' && /^SWARM_KEY_[A-Z0-9_]+$/.test(keyEnv)) ||
        (local && keyEnv === null),
      'Use a dedicated provider key alias.',
    );
    const rates = entry.rates ?? (type === 'openai' && model === MODEL ? [10, 40] : undefined);
    check(
      Array.isArray(rates) &&
        rates.length === 2 &&
        rates.every((n) => Number.isFinite(n) && n >= 0 && n <= 100000) &&
        ((local && rates.every((n) => n === 0)) || rates.every((n) => n > 0)),
      'Set rates to [input, output] USD per million tokens. Only local servers may use [0, 0].',
    );
    const { cacheRates, cacheInstructions } = entry;
    check(
      cacheRates === undefined ||
        (Array.isArray(cacheRates) &&
          cacheRates.length === 2 &&
          cacheRates.every(
            (n) => Number.isFinite(n) && n >= 0 && n <= 100000 && (rates[0] ? n > 0 : n === 0),
          )),
      'Set cacheRates to [read, write] USD per million tokens.',
    );
    check(
      cacheInstructions === undefined ||
        (type === 'anthropic' &&
          typeof cacheInstructions === 'boolean' &&
          (!cacheInstructions || cacheRates)),
      'Instruction caching requires Anthropic cache rates.',
    );
    for (const limit of [entry.parallel, entry.rpm])
      check(
        limit === undefined || (Number.isSafeInteger(limit) && limit > 0),
        'Use positive provider limits.',
      );
    if (spec.offline || env.SWARM_OFFLINE === '1')
      check(
        type === 'compatible' &&
          ['127.0.0.1', '[::1]'].includes(new URL(url).hostname) &&
          rates.every((n) => n === 0),
        'Offline mode requires zero-rate numeric loopback endpoints for every profile.',
      );
    const image = env.SWARM_WORKER_IMAGE === undefined ? undefined : imageId(env.SWARM_WORKER_IMAGE);
    if (image)
      check(
        type === 'compatible' && local && !keyEnv && rates.every((n) => n === 0),
        'Isolated workers require keyless local profiles with zero rates.',
      );
    else checkDestination(env, type, url);
    profiles.set(name, {
      image,
      permissions: permissions(entry.permissions, type, url),
      placeholder: /^(?:replace-with-|YOUR_)/i.test(model) || undefined,
      ...(entry.files !== undefined ? { files: fileRules(entry.files) } : {}),
      parallel: entry.parallel,
      rpm: entry.rpm,
      name,
      type,
      model,
      keyEnv,
      rates,
      cacheRates,
      cacheInstructions,
      url,
      structured: entry.structured === true,
    });
  }
  for (const p of profiles.values()) {
    const names = definitions[p.name].fallbacks;
    if (names === undefined) continue;
    check(
      Array.isArray(names) &&
        names.length <= 5 &&
        names.every((n) => n !== p.name && profiles.has(n)) &&
        new Set(names).size === names.length,
      'Use up to five different fallback profiles.',
    );
    p.fallbacks = names;
    Object.defineProperty(p, 'chain', { value: names.map((n) => profiles.get(n)) });
  }
  const primary = profiles.get(spec.provider ?? 'default');
  check(primary, 'Select a configured worker provider.');
  for (const reviewer of spec.reviewers ?? [])
    check(!reviewer.provider || profiles.has(reviewer.provider), 'Unknown reviewer provider.');
  return { primary, profiles };
}

// Provider adapter boundary. The scheduler passes a structured task and receives
// JSON text plus normalized counts, never raw HTTP errors or provider secrets.
export function wireRequest(profile, body) {
  const { type, model, url, structured } = profile;
  const {
    instructions,
    input,
    max_output_tokens: max_tokens,
    text: { format },
  } = body;
  if (type === 'openai')
    return { url: 'https://api.openai.com/v1/responses', payload: { ...body, model } };
  if (type === 'anthropic')
    return {
      url: 'https://api.anthropic.com/v1/messages',
      payload: {
        model,
        max_tokens,
        system: profile.cacheInstructions
          ? [{ type: 'text', text: instructions, cache_control: { type: 'ephemeral' } }]
          : instructions,
        messages: [{ role: 'user', content: input }],
        output_config: { format: { type: 'json_schema', schema: format.schema } },
      },
    };
  const { type: formatType, ...schema } = format;
  return {
    url,
    payload: {
      model,
      max_tokens,
      stream: false,
      messages: [
        {
          role: 'system',
          content:
            instructions +
            (structured
              ? ''
              : '\nReturn only JSON matching this schema, without markdown:\n' +
                JSON.stringify(format.schema)),
        },
        { role: 'user', content: input },
      ],
      ...(structured ? { response_format: { type: formatType, json_schema: schema } } : {}),
    },
  };
}
export function normalizeResponse({ type, rates }, data) {
  if (type === 'openai')
    return {
      usage: data.usage,
      text:
        data.status === 'completed'
          ? data.output?.flatMap((i) => i.content || []).find((c) => c.type === 'output_text')?.text
          : null,
    };
  if (type === 'anthropic') {
    const u = data.usage;
    return {
      usage: {
        input_tokens:
          u?.input_tokens + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0),
        output_tokens: u?.output_tokens,
        ...(u?.cache_read_input_tokens != null || u?.cache_creation_input_tokens != null
          ? {
              input_tokens_details: {
                cached_tokens: u.cache_read_input_tokens ?? 0,
                cache_write_tokens: u.cache_creation_input_tokens ?? 0,
              },
            }
          : {}),
      },
      text:
        data.stop_reason === 'end_turn'
          ? data.content
              ?.filter((c) => c.type === 'text')
              .map((c) => c.text)
              .join('')
          : null,
    };
  }
  const choice = data.choices?.[0],
    u = data.usage;
  return {
    usage:
      !u && rates.every((n) => !n)
        ? { input_tokens: 0, output_tokens: 0 }
        : {
            input_tokens: u?.prompt_tokens,
            output_tokens: u?.completion_tokens,
            ...(u?.prompt_tokens_details ? { input_tokens_details: u.prompt_tokens_details } : {}),
          },
    text: choice?.finish_reason === 'stop' ? choice.message?.content : null,
  };
}
function auth(key, profile) {
  const headers = { 'content-type': 'application/json' };
  if (profile.type === 'anthropic')
    Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
  else if (key) headers.authorization = 'Bearer ' + key;
  return headers;
}
// Bound decoded bytes too. A content length can be absent or refer to compressed data.
async function readProviderJson(response) {
  const limit = 4 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw Error('Provider reply too large.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw Error('Provider reply too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}
export async function generate(key, body, signal, profile) {
  if (profile.image) return isolatedWorker('', body, signal, profile);
  const { url, payload } = wireRequest(profile, body);
  const headers = auth(key, profile);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    throw Error('Request stopped or network unavailable. Check provider usage.');
  }
  if (!response.ok) {
    let guidance = 'Check permissions, model support, limits and usage.';
    if (response.status === 429) {
      try {
        const { error } = await readProviderJson(response);
        const codes = [error?.code, error?.type];
        if (codes.includes('insufficient_quota') || codes.includes('billing_hard_limit_reached'))
          guidance =
            'Provider quota exhausted. Check the API account billing and credits before retrying.';
        else if (codes.includes('rate_limit_exceeded') || codes.includes('rate_limit_error'))
          guidance = 'Temporary rate limit. Wait before retrying or reduce concurrency.';
      } catch {}
    } else await response.body?.cancel().catch(() => {});
    const error = Error(profile.name + ' returned HTTP ' + response.status + '. ' + guidance);
    error.status = response.status;
    error.rejected = [400, 401, 403, 404, 429].includes(response.status);
    throw error;
  }
  try {
    return normalizeResponse(profile, await readProviderJson(response));
  } catch {
    throw Error('Invalid provider response. Check usage.');
  }
}

// Operator-triggered metadata check only. No generation, project data or credential forwarding.
export async function diagnose(m) {
  const results = [];
  for (const p of m.profiles) {
    const key = m.keys.get(p.name);
    let status;
    if (p.placeholder) status = 'Set model';
    else if (p.keyEnv && !key) status = 'Missing key';
    else if (p.image) status = 'Isolated worker';
    else if (m.plugins.provider(p)) status = 'Host adapter';
    else
      try {
        const compatible = p.type === 'compatible';
        const url = compatible
          ? p.url.replace(/\/chat\/completions$/, '/models')
          : (p.type === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com') +
            '/v1/models/' +
            encodeURIComponent(p.model);
        const r = await fetch(url, {
          method: 'GET',
          headers: auth(key, p),
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        });
        if (!r.ok) {
          status = 'HTTP ' + r.status;
          await r.body?.cancel();
        } else {
          const data = await readProviderJson(r);
          status = (
            compatible
              ? data.data?.some((x) => x.id === p.model)
              : typeof data.id === 'string' && data.id.length > 0
          )
            ? 'Available'
            : 'Model unconfirmed';
        }
      } catch {
        status = 'Connection or metadata error';
      }
    results.push({ profile: p.name, model: p.model, status });
  }
  return results;
}
