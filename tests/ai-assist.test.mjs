import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ReadableStream } from 'node:stream/web';
import {
  AI_PROTOCOLS,
  completeText,
  listModels,
  streamText,
  testConnection,
  validateAiEndpoint
} from '../lib/ai-provider.mjs';
import { createAiProvidersStore, formatModelRef, parseModelRef } from '../lib/ai-providers-store.mjs';
import { mapTargetLang, maskTechnicalMarkdown, unmaskTechnicalMarkdown } from '../lib/translator.mjs';
import {
  buildMinimalContextSummary,
  createIntentPredictor,
  parsePredictedIntent
} from '../lib/intent-predictor.mjs';
import { createSettingsStore } from '../lib/settings.mjs';
import { createHookBus } from '../packages/core/hook-bus.mjs';
import { createModuleRegistry } from '../packages/core/module-registry.mjs';
import { registerModule as registerChatFlow } from '../packages/chat-flow/service.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function sseResponse(lines) {
  const payload = lines.join('\n') + '\n';
  const body = new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(new TextEncoder().encode(payload));
      ctrl.close();
    }
  });
  return {
    ok: true,
    status: 200,
    headers: new Map([['content-type', 'text/event-stream']]),
    body
  };
}

test('validateAiEndpoint enforces HTTPS for remote hosts, blocks cloud metadata IPs, and supports all 4 protocols', async () => {
  assert.deepEqual(AI_PROTOCOLS, ['openai', 'openai-responses', 'anthropic', 'gemini']);

  assert.equal(validateAiEndpoint({ protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '' }).ok, true);
  assert.equal(validateAiEndpoint({ protocol: 'openai', baseUrl: 'http://api.openai.com/v1', apiKey: 'sk-1234' }).code, 'remote-http-disallowed');
  assert.equal(validateAiEndpoint({ protocol: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '' }).code, 'api-key-required');
  assert.equal(validateAiEndpoint({ protocol: 'openai', baseUrl: 'https://169.254.169.254/v1', apiKey: 'sk-1234' }).code, 'metadata-host-disallowed');
  assert.equal(validateAiEndpoint({ protocol: 'openai', baseUrl: 'https://metadata.google.internal/v1', apiKey: 'sk-1234' }).code, 'metadata-host-disallowed');
  assert.equal(validateAiEndpoint({ protocol: 'openai', baseUrl: 'https://user:pass@api.openai.com/v1', apiKey: 'sk-1234' }).code, 'credentials-in-url-disallowed');

  // Stream SSE across OpenAI, OpenAI Responses, Anthropic, and Gemini + key redaction on HTTP error
  const deltas = [];
  const oaText = await streamText({
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-secret-key-999',
    prompt: 'Hello',
    onDelta: (_c, acc) => deltas.push(acc),
    fetcher: async () => sseResponse([
      'data: {"choices":[{"delta":{"content":"你"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"好"}}]}',
      '',
      'data: [DONE]'
    ])
  });
  assert.equal(oaText, '你好');
  assert.deepEqual(deltas, ['你', '你好']);

  const respText = await streamText({
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    apiKey: 'sk-secret-key-999',
    prompt: 'Hello',
    fetcher: async () => sseResponse([
      'data: {"type":"response.output_text.delta","delta":"Resp "}',
      '',
      'data: {"type":"response.output_text.delta","delta":"OK"}',
      '',
      'data: {"type":"response.completed"}'
    ])
  });
  assert.equal(respText, 'Resp OK');

  const anthText = await streamText({
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-3-5-haiku',
    apiKey: 'sk-ant-secret',
    prompt: 'Hello',
    fetcher: async (url, init) => {
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(init.headers['x-api-key'], 'sk-ant-secret');
      return sseResponse([
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude OK"}}',
        '',
        'data: {"type":"message_stop"}'
      ]);
    }
  });
  assert.equal(anthText, 'Claude OK');

  const gemModels = await listModels({
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'AIzaSecretKey',
    fetcher: async url => {
      assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          models: [
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] }
          ]
        })
      };
    }
  });
  assert.deepEqual(gemModels, { ok: true, models: ['gemini-2.5-flash'] });

  const redacted = await testConnection({
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-super-sensitive-12345',
    fetcher: async () => ({
      ok: false,
      status: 401,
      text: async () => '{"error":{"message":"Invalid key sk-super-sensitive-12345"}}'
    })
  });
  assert.equal(redacted.ok, false);
  assert.equal(redacted.error.includes('sk-super-sensitive-12345'), false);
  assert.ok(redacted.error.includes('[REDACTED]'));
});

test('ai-providers-store stores API keys in OS keychain when available, falls back to 0600 file, and purges on module uninstall', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-ai-store-'));
  try {
    const dataDir = join(root, 'data');
    const vaultMap = new Map();
    const mockVault = {
      writeSecret(scope, val) { vaultMap.set(scope, val); return { ok: true, available: true }; },
      readSecret(scope) {
        return vaultMap.has(scope)
          ? { ok: true, exists: true, value: vaultMap.get(scope), available: true }
          : { ok: true, exists: false, value: '', available: true };
      },
      deleteSecret(scope) { vaultMap.delete(scope); return { ok: true, available: true }; }
    };

    const store = createAiProvidersStore(dataDir, { vault: mockVault });
    const saved = store.upsert({
      name: 'Main Relay',
      protocol: 'openai-responses',
      baseUrl: 'https://relay.example.com/v1/',
      apiKey: 'sk-keychain-protected',
      models: 'gpt-4.1-mini, o4-mini'
    });
    assert.equal(saved.ok, true);
    const id = saved.provider.id;
    assert.equal(vaultMap.get(`ai-provider:${id}`), 'sk-keychain-protected');

    // Disk file must NOT contain plaintext API key when vault succeeded, and must be 0600 on POSIX
    const diskPath = join(dataDir, 'ai-providers.json');
    const rawDisk = readFileSync(diskPath, 'utf8');
    assert.equal(rawDisk.includes('sk-keychain-protected'), false);
    const parsedDisk = JSON.parse(rawDisk);
    assert.equal(parsedDisk.providers[0].keyInVault, true);
    assert.equal(parsedDisk.providers[0].apiKey, '');
    if (process.platform !== 'win32') {
      assert.equal(statSync(diskPath).mode & 0o777, 0o600);
    }

    // Hydrates secret transparently on read & resolveModel
    const ref = formatModelRef(id, 'gpt-4.1-mini');
    assert.deepEqual(parseModelRef(ref), { providerId: id, model: 'gpt-4.1-mini' });
    const resolved = store.resolveModel(ref);
    assert.equal(resolved.ok, true);
    assert.equal(resolved.apiKey, 'sk-keychain-protected');
    assert.deepEqual(resolved.provider.models, ['gpt-4.1-mini', 'o4-mini']);

    // Uninstalling chat-flow with purgeData: true cleans up keychain secrets and ai-providers.json
    const home = join(root, 'home');
    const regDataDir = join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-max');
    mkdirSync(regDataDir, { recursive: true });
    const regStore = createAiProvidersStore(regDataDir, { vault: mockVault });
    const p2 = regStore.upsert({ name: 'Purge Test', protocol: 'anthropic', apiKey: 'sk-ant-purge', models: ['claude-3-5-haiku'] });
    assert.equal(vaultMap.has(`ai-provider:${p2.provider.id}`), true);

    const registry = createModuleRegistry({
      home,
      pluginRoot: REPO_ROOT,
      installedPluginDir: REPO_ROOT,
      dataDir: regDataDir,
      settingsStore: createSettingsStore(regDataDir),
      version: '1.4.3',
      syncIntegrations: false,
      vaults: { secrets: mockVault }
    });
    registry.ensureInitialized();
    assert.equal(registry.resolveModuleState('chat-flow').hasSavedData, true);
    const uninstalled = await registry.uninstallModule('chat-flow', { purgeData: true });
    assert.equal(uninstalled.ok, true);
    assert.equal(vaultMap.has(`ai-provider:${p2.provider.id}`), false);
    assert.equal(existsSync(join(regDataDir, 'ai-providers.json')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('provider edits preserve keychain-backed API keys when the credential vault is unavailable', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-ai-vault-unavailable-'));
  let available = true;
  let secret = '';
  const vault = {
    writeSecret(_scope, value) { secret = value; return { ok: true }; },
    readSecret() {
      return available
        ? { ok: true, exists: true, value: secret, available: true }
        : { ok: false, exists: false, value: '', available: false, reason: 'vault-unavailable' };
    },
    deleteSecret() {
      if (!available) return { ok: false, error: 'keychain locked' };
      secret = '';
      return { ok: true };
    }
  };
  try {
    const store = createAiProvidersStore(root, { vault });
    const created = store.upsert({ name: 'Saved key', protocol: 'openai', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-preserve-me' });
    assert.equal(created.ok, true);
    const id = created.provider.id;
    const diskPath = join(root, 'ai-providers.json');
    const before = readFileSync(diskPath, 'utf8');

    available = false;
    assert.equal(store.get(id).apiKey, '');
    assert.equal(created.provider.hasApiKey, true);
    for (const view of [created.provider, ...created.providers, ...store.list()]) assert.equal(Object.hasOwn(view, 'apiKey'), false);
    assert.equal(store.remove(id).ok, false);
    assert.equal(store.purgeAll().ok, false);
    const renamed = store.upsert({ id, name: 'Renamed', protocol: 'openai', baseUrl: 'https://api.example.com/v1', apiKey: '' });
    assert.equal(renamed.ok, false);
    assert.match(renamed.error, /钥匙串|凭据库|keychain/i);
    assert.equal(readFileSync(diskPath, 'utf8'), before);
    assert.equal(secret, 'sk-preserve-me');

    available = true;
    assert.equal(store.get(id).apiKey, 'sk-preserve-me');
    const info = { id, name: 'Renamed', protocol: 'openai' };
    assert.equal(store.upsert(info).ok, true);
    assert.equal(store.get(id).apiKey, secret);
    assert.equal(store.upsert({ ...info, baseUrl: 'https://other.example/v1' }).ok, false);
    assert.equal(store.upsert({ ...info, apiKey: 'replacement' }).ok, true);
    assert.equal(secret, 'replacement');
    assert.equal(store.upsert({ ...info, apiKey: '' }).provider.hasApiKey, false);
    assert.equal(secret, '');
    assert.equal(store.remove(id).removed, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('shared translation helpers preserve code, paths and URLs, and map Cantonese', () => {
  assert.equal(mapTargetLang('yue').edge, 'zh-Hant');
  const sample = 'Check `npm run test` in /Users/dev/app.mjs and https://example.com/api:\n```js\nconst a = 1;\n```';
  const { masked, tokens } = maskTechnicalMarkdown(sample);
  for (const value of ['npm run test', '/Users/dev/app.mjs', 'https://example.com/api', 'const a = 1;']) {
    assert.equal(masked.includes(value), false);
  }
  const restored = unmaskTechnicalMarkdown(masked.replace('Check', '检查'), tokens);
  assert.equal(restored.ok, true);
  assert.equal(restored.text, sample.replace('Check', '检查'));
});

test('intent predictor strips noise and deduplicates concurrent calls', async () => {
  const summary = buildMinimalContextSummary({
    turns: [
      {
        user: 'Fix the failing test\n```sh\nnpm test\n```',
        assistant: '<tool_call>hidden</tool_call>\n$ git status\nAll unit tests now pass, ready to build release.'
      }
    ]
  });
  assert.ok(summary.includes('[code block]'));
  assert.equal(summary.includes('hidden'), false);
  assert.equal(parsePredictedIntent('Suggestion: "帮我打包发布版本并检查更新日志"'), '帮我打包发布版本并检查更新日志');
  assert.equal(parsePredictedIntent('As an AI, I cannot predict that.'), '');

  let llmCalls = 0;
  const predictor = createIntentPredictor();
  const fakeFetch = async () => {
    llmCalls++;
    await new Promise(r => setTimeout(r, 15));
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '"继续运行完整回归测试"' } }] })
    };
  };
  const aiConfig = { provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5', apiKey: '', fetcher: fakeFetch };
  const [r1, r2] = await Promise.all([
    predictor.predict({ conversationId: 'c1', turnId: 't1', turns: [{ user: '修好了吗', assistant: '已修好代码' }], language: 'zh-CN', aiConfig }),
    predictor.predict({ conversationId: 'c1', turnId: 't1', turns: [{ user: '修好了吗', assistant: '已修好代码' }], language: 'zh-CN', aiConfig })
  ]);
  assert.equal(llmCalls, 1);
  assert.equal(r1.suggestion, '继续运行完整回归测试');
  assert.equal(r2.suggestion, '继续运行完整回归测试');
});

test('chat-flow beta RPCs no longer register translation and still cancel predictions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-chatflow-beta-'));
  const dataDir = join(root, 'data');
  const settings = createSettingsStore(dataDir);
  const bus = createHookBus();
  const aiProvidersStore = createAiProvidersStore(dataDir, { vault: null });
  const { provider } = aiProvidersStore.upsert({ name: 'Local', protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', models: ['m'] });
  const signals = [];
  try {
    await registerChatFlow(bus, {
      home: root,
      pluginRoot: REPO_ROOT,
      dataDir,
      appDir: join(root, 'app'),
      settings,
      vault: null,
      aiProvidersStore,
      intentPredictor: {
        predict({ signal }) {
          signals.push(signal);
          return new Promise(resolve => {
            signal.addEventListener('abort', () => resolve({ ok: false, aborted: true }), { once: true });
          });
        }
      }
    });

    for (const method of ['beta.translateThinking', 'beta.translateBatch', 'beta.abortTranslate', 'beta.clearTranslateCache']) {
      assert.equal(bus.canHandleRpc(method), false, method);
      assert.equal((await bus.dispatchRpc(method, { method })).handled, false, method);
    }
    for (const method of ['beta.ensureLoaded', 'beta.providersList', 'beta.providerSave', 'beta.providerDelete', 'beta.aiListModels', 'beta.aiTest']) {
      assert.equal(bus.canHandleRpc(method), true, method);
    }

    const rpc = (method, payload = {}, clientId = 'first') => bus.dispatchRpc(method, { method, ...payload }, { clientId });
    const req = { reqId: 'same' };
    assert.equal((await rpc('beta.predictIntent', req)).reply.code, 'disabled');
    settings.set({ betaComposerPredict: true, betaAiPredictModel: formatModelRef(provider.id, 'm') });
    const first = rpc('beta.predictIntent', req);
    const second = rpc('beta.predictIntent', req, 'second');
    assert.equal(signals.length, 2);
    assert.equal((await rpc('beta.abortPredict', req)).reply.aborted, true);
    assert.equal((await first).reply.aborted, true);
    assert.equal(signals[1].aborted, false);
    const prev = settings.get();
    const patch = { betaComposerPredict: false };
    bus.runSync('settings.changed', settings.set(patch), { prev, patch });
    assert.equal(signals[1].aborted, true);
    assert.equal((await second).reply.aborted, true);
  } finally {
    await bus.unload('chat-flow');
    rmSync(root, { recursive: true, force: true });
  }
});

test('intent predictor strips reasoning tags, never caches empty results, and survives failed requests', async () => {
  assert.equal(parsePredictedIntent('<think>user wants tests</think>\n跑一下完整测试'), '跑一下完整测试');
  assert.equal(parsePredictedIntent('<thought>still thinking'), '');

  const unhandled = [];
  const onUnhandled = err => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  try {
    let calls = 0;
    const bodies = [];
    const replies = [
      async () => ({ ok: false, status: 500, text: async () => 'boom' }),
      async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '' } }] }) }),
      async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '再检查一遍日志' } }] }) })
    ];
    const fetcher = async (_url, init) => { bodies.push(JSON.parse(init.body)); return replies[calls++](); };
    const predictor = createIntentPredictor();
    const args = { conversationId: 'c', turnId: 't', turns: [{ user: 'fix it', assistant: 'done' }], aiConfig: { provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'm', fetcher } };
    assert.equal((await predictor.predict(args)).ok, false);
    assert.equal((await predictor.predict(args)).suggestion, '');
    assert.equal((await predictor.predict(args)).suggestion, '再检查一遍日志');
    assert.equal(calls, 3, 'empty result must not be cached');
    assert.equal(bodies[0].max_tokens, 256);
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('completion requests drop rejected temperature and switch to max_completion_tokens', async () => {
  const bodies = [];
  const fetcher = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if ('temperature' in body) {
      return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "Unsupported value: 'temperature' does not support 0.2" } }) };
    }
    if ('max_tokens' in body) {
      return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }) };
    }
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'OK' } }] }) };
  };
  const text = await completeText({ provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'o4-mini', prompt: 'hi', temperature: 0.2, fetcher });
  assert.equal(text, 'OK');
  assert.equal(bodies.length, 3);
  assert.equal(bodies[2].max_completion_tokens, 120);
  assert.equal('temperature' in bodies[2], false);

  const plain = [];
  await completeText({ provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'm', prompt: 'hi', fetcher: async (_u, init) => { plain.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'x' } }] }) }; } });
  assert.equal('temperature' in plain[0], false, 'temperature is omitted unless the caller sets it');

  const other = async () => ({ ok: false, status: 400, text: async () => '{"error":{"message":"bad model"}}' });
  await assert.rejects(completeText({ provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'm', prompt: 'hi', temperature: 0.2, fetcher: other }), /bad model/);
});

test('provider thinking "off" sends reasoning_effort none only to OpenAI-compatible calls, including prediction', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-thinking-'));
  try {
    const dataDir = join(root, 'data');
    const store = createAiProvidersStore(dataDir, { vault: null });
    const local = store.upsert({ name: 'Ollama', protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', models: ['qwen3.5:4b'] });
    assert.equal(local.provider.thinking, 'default');
    assert.equal('thinking' in JSON.parse(readFileSync(join(dataDir, 'ai-providers.json'), 'utf8')).providers[0], false);
    assert.equal(store.upsert({ id: local.provider.id, name: 'Ollama', protocol: 'openai', thinking: 'low' }).code, 'invalid-thinking');
    const off = store.upsert({ id: local.provider.id, name: 'Ollama', protocol: 'openai', thinking: 'off' });
    assert.equal(off.provider.thinking, 'off');
    assert.equal(store.upsert({ id: local.provider.id, name: 'Ollama', protocol: 'openai' }).provider.thinking, 'off', 'edits without the field keep it');
    assert.equal(store.resolveModel(formatModelRef(local.provider.id, 'qwen3.5:4b')).thinking, 'off');

    const bodies = [];
    const fetcher = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => ({ choices: [{ message: { content: '继续' } }] }) };
    };
    const base = { provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:4b', prompt: 'hi', fetcher };
    await completeText(base);
    await completeText({ ...base, thinking: 'default' });
    await completeText({ ...base, thinking: 'off' });
    await streamText({ ...base, thinking: 'off' });
    await completeText({ ...base, provider: 'anthropic', baseUrl: 'http://127.0.0.1:8080', thinking: 'off' });
    assert.deepEqual(bodies.map(b => b.reasoning_effort), [undefined, undefined, 'none', 'none', undefined]);

    bodies.length = 0;
    const aiConfig = { provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:4b', apiKey: '', thinking: 'off', fetcher };
    await createIntentPredictor().predict({ conversationId: 'c', turnId: 't', turns: [{ user: '修好了吗', assistant: '已修好' }], language: 'zh-CN', aiConfig });
    assert.deepEqual(bodies.map(b => b.reasoning_effort), ['none']);

    // A server that rejects the parameter gets one retry without it.
    const retried = [];
    await completeText({ ...base, thinking: 'off', fetcher: async (_u, init) => {
      const body = JSON.parse(init.body);
      retried.push(body);
      if ('reasoning_effort' in body) return { ok: false, status: 400, text: async () => '{"error":{"message":"Unrecognized request argument supplied: reasoning_effort"}}' };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'ok' } }] }) };
    } });
    assert.equal(retried.length, 2);

    // testConnection also forwards thinking: 'off' on OpenAI-compatible endpoints.
    bodies.length = 0;
    const connRes = await testConnection({ provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:4b', thinking: 'off', fetcher });
    assert.equal(connRes.ok, true);
    assert.equal(bodies[0]?.reasoning_effort, 'none');

    // chat-flow forwards the provider's setting into prediction aiConfig, and purges the prediction cache on provider save.
    const settings = createSettingsStore(dataDir);
    const bus = createHookBus();
    const seen = [];
    let purgedPredict = 0;
    await registerChatFlow(bus, {
      home: root,
      pluginRoot: REPO_ROOT,
      dataDir,
      appDir: join(root, 'app'),
      settings,
      vault: null,
      intentPredictor: { async predict({ aiConfig: cfg }) { seen.push(cfg.thinking); return { ok: true, suggestion: 'x' }; }, purgeCache() { purgedPredict += 1; } }
    });
    const ref = formatModelRef(local.provider.id, 'qwen3.5:4b');
    settings.set({ betaComposerPredict: true, betaAiPredictModel: ref });
    const prediction = await bus.dispatchRpc('beta.predictIntent', { method: 'beta.predictIntent', reqId: 'pr-1', turns: [] });
    assert.equal(prediction.reply.suggestion, 'x');
    assert.deepEqual(seen, ['off']);
    const saveRes = await bus.dispatchRpc('beta.providerSave', {
      method: 'beta.providerSave',
      provider: { id: local.provider.id, name: 'Ollama', protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', models: ['qwen3.5:4b'], thinking: 'default' }
    });
    assert.equal(saveRes.reply.ok, true);
    assert.equal(purgedPredict, 1);

    settings.set({ betaAiModel: ref });
    const removed = await bus.dispatchRpc('beta.providerDelete', { method: 'beta.providerDelete', providerId: local.provider.id });
    assert.equal(removed.reply.removed, true);
    assert.equal(removed.reply.settings.betaAiPredictModel, '');
    assert.equal(removed.reply.settings.betaAiModel, '');
    assert.equal(purgedPredict, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('AI endpoints strip credentials across cross-origin redirects and reject HTTPS downgrade or metadata targets', async () => {
  const hops = [];
  const modelsRes = await listModels({
    protocol: 'openai',
    baseUrl: 'https://gateway.example.com/v1',
    apiKey: 'sk-top-secret',
    fetcher: async (url, init) => {
      hops.push({ url, auth: init.headers?.Authorization, redirect: init.redirect });
      if (hops.length === 1) {
        return { ok: false, status: 302, headers: new Map([['location', 'https://mirror.example.org/v1/models']]) };
      }
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-4.1' }] }) };
    }
  });
  assert.equal(modelsRes.ok, true);
  assert.deepEqual(modelsRes.models, ['gpt-4.1']);
  assert.equal(hops[0].redirect, 'manual');
  assert.equal(hops[0].auth, 'Bearer sk-top-secret');
  assert.equal(hops[1].auth, undefined);

  const downgradeRes = await listModels({
    protocol: 'openai',
    baseUrl: 'https://gateway.example.com/v1',
    apiKey: 'sk-top-secret',
    fetcher: async () => ({ ok: false, status: 302, headers: new Map([['location', 'http://mirror.example.org/v1/models']]) })
  });
  assert.equal(downgradeRes.ok, false);
  assert.equal(downgradeRes.code, 'redirect-downgrade');

  const metadataRes = await listModels({
    protocol: 'openai',
    baseUrl: 'https://gateway.example.com/v1',
    apiKey: 'sk-top-secret',
    fetcher: async () => ({ ok: false, status: 307, headers: new Map([['location', 'https://169.254.169.254/latest/meta-data']]) })
  });
  assert.equal(metadataRes.ok, false);
  assert.equal(metadataRes.code, 'metadata-host-disallowed');
});
