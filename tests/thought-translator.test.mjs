import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createThoughtTranslator,
  fetchViaProxy,
  isPrimarilyCjk,
  MAX_PROXY_RESPONSE_BYTES,
  validateUpstreamUrl
} from '../lib/thought-translator.mjs';
import { mapTargetLang, maskTechnicalMarkdown, unmaskTechnicalMarkdown } from '../lib/translator.mjs';
import { createHookBus } from '../packages/core/hook-bus.mjs';
import { registerModule as registerI18n } from '../packages/i18n/service.mjs';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'agy-thought-test-'));
}

function jsonResponse(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    async text() { return text; },
    async json() { return JSON.parse(text); }
  };
}

test('machine mode translates short text via GET, long text via POST, joins segments, and disables redirects', async () => {
  const dir = makeTempDir();
  try {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      if (init.method === 'POST') {
        return jsonResponse([[['长文本译文第一段', 'orig1'], ['，第二段。', 'orig2']], null, 'en']);
      }
      return jsonResponse([[['你好，', 'Hello, '], ['世界！', 'world!']], null, 'en']);
    };

    const translator = createThoughtTranslator(dir, {
      fetchImpl,
      machineEndpoint: 'https://translate.example.test/translate_a/single'
    });

    const shortRes = await translator.translateBatch({ texts: [ 'Hello, world!'], targetLang: 'zh-CN' });
    assert.equal(shortRes.ok, true);
    assert.equal(shortRes.translations['Hello, world!'], '你好，世界！');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.method, 'GET');
    assert.equal(calls[0].init.redirect, 'error');
    assert.match(calls[0].url, /client=gtx/);
    assert.match(calls[0].url, /sl=auto/);
    assert.match(calls[0].url, /tl=zh-CN/);
    assert.match(calls[0].url, /dt=t/);

    const longText = 'A'.repeat(1550);
    const longRes = await translator.translateBatch({ texts: [longText], targetLang: 'zh-CN' });
    assert.equal(longRes.translations[longText], '长文本译文第一段，第二段。');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].init.method, 'POST');
    assert.equal(calls[1].init.redirect, 'error');
    assert.match(calls[1].init.body, /^q=/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SSRF guard blocks metadata hosts, non-http schemes and embedded credentials before machine requests', async () => {
  const dir = makeTempDir();
  try {
    let fetchCalled = false;
    const fetchImpl = async () => { fetchCalled = true; };
    const blockedUrls = [
      'file:///etc/passwd',
      'ftp://example.com/v1',
      'gopher://127.0.0.1:6379/',
      'http://169.254.169.254/latest/meta-data',
      'http://169.254.170.2/v2/credentials',
      'http://metadata.google.internal/computeMetadata/v1',
      'https://sub.metadata.google.internal/v1',
      'http://100.100.100.200/latest/meta-data',
      'http://[::ffff:169.254.169.254]/latest',
      'http://[fe80::1]/v1',
      'http://0.0.0.0:11434/v1',
      'https://user:pass@api.openai.com/v1'
    ];
    for (const machineEndpoint of blockedUrls) {
      assert.throws(() => validateUpstreamUrl(machineEndpoint));
      const translator = createThoughtTranslator(dir, { fetchImpl, machineEndpoint });
      await assert.rejects(() => translator.translateBatch({ texts: ['Try machine translation'] }));
    }
    assert.equal(fetchCalled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('concurrency limiter caps at 3 in FIFO order, deduplicates identical in-flight keys, and persists bounded LRU cache', async () => {
  const dir = makeTempDir();
  try {
    let inFlightNow = 0;
    let maxObserved = 0;
    const startOrder = [];
    let totalCalls = 0;

    const fetchImpl = async url => {
      totalCalls++;
      const parsed = new URL(url);
      const q = parsed.searchParams.get('q') || '';
      startOrder.push(q);
      inFlightNow++;
      if (inFlightNow > maxObserved) maxObserved = inFlightNow;
      await new Promise(r => setTimeout(r, 25));
      inFlightNow--;
      return jsonResponse([[[`ZH:${q}`, q]], null, 'en']);
    };

    const translator = createThoughtTranslator(dir, {
      fetchImpl,
      machineEndpoint: 'https://translate.example.test/translate_a/single',
      maxConcurrent: 3,
      maxCacheEntries: 4
    });

    // Launch 6 distinct texts concurrently -> max 3 at once, FIFO order
    const distinctInputs = ['t1', 't2', 't3', 't4', 't5', 't6'];
    const results = await Promise.all(
      distinctInputs.map(text => translator.translateBatch({ texts: [text] }))
    );
    assert.equal(maxObserved, 3);
    assert.deepEqual(startOrder, distinctInputs);
    assert.deepEqual(results.map((r, i) => r.translations[distinctInputs[i]]), distinctInputs.map(t => `ZH:${t}`));
    assert.equal(totalCalls, 6);

    // LRU cap = 4 -> t1 was evicted; t6 is still cached.
    assert.equal((await translator.translateBatch({ texts: ['t6'] })).translations.t6, 'ZH:t6');
    assert.equal(totalCalls, 6);
    await translator.translateBatch({ texts: ['t1'] });
    assert.equal(totalCalls, 7);

    // In-flight deduplication: 5 simultaneous calls for identical new key -> only 1 fetch
    const dedupResults = await Promise.all(
      Array.from({ length: 5 }, () => translator.translateBatch({ texts: ['same-key'] }))
    );
    assert.equal(totalCalls, 8);
    assert.ok(dedupResults.every(r => r.translations['same-key'] === 'ZH:same-key'));

    // Cache persists across new instances
    const translator2 = createThoughtTranslator(dir, {
      fetchImpl,
      machineEndpoint: 'https://translate.example.test/translate_a/single',
      maxCacheEntries: 4
    });
    const persistedHit = await translator2.translateBatch({ texts: ['same-key'] });
    assert.equal(persistedHit.translations['same-key'], 'ZH:same-key');
    assert.equal(totalCalls, 8);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('translateTitles skips CJK titles for zh targets, preserves Japanese translation, and caps at 24 items', async () => {
  const dir = makeTempDir();
  try {
    const seen = [];
    const fetchImpl = async url => {
      const q = new URL(url).searchParams.get('q') || '';
      seen.push(q);
      return jsonResponse([[[`译:${q}`, q]], null, 'auto']);
    };

    const translator = createThoughtTranslator(dir, {
      fetchImpl,
      machineEndpoint: 'https://translate.example.test/translate_a/single'
    });

    assert.equal(isPrimarilyCjk('修复 CDP 端口监听异常'), true);
    assert.equal(isPrimarilyCjk('Fix CDP port listener error'), false);
    assert.equal(isPrimarilyCjk('日本語のテストを実行する'), false);

    const items = [
      { id: 'cjk-1', title: '排查 Antigravity 代理隧道超时问题' },
      { id: 'ja-1', title: 'テストを実行して結果を確認する' },
      ...Array.from({ length: 28 }, (_, i) => ({ id: `en-${i + 1}`, title: `Refactor module ${i + 1}` }))
    ];

    const res = await translator.translateTitles({ items, targetLang: 'zh-CN' });
    assert.equal(res.ok, true);
    assert.equal(res.translations['cjk-1'], undefined);
    assert.equal(res.translations['ja-1'], '译:テストを実行して結果を確認する');
    assert.equal(Object.keys(res.translations).length, 24);
    assert.equal(seen.length, 24);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fetchViaProxy handles pre-aborted/mid-tunnel abort without uncaught errors, rejects truncated streams, and enforces body cap', async () => {
  assert.equal(MAX_PROXY_RESPONSE_BYTES, 8 * 1024 * 1024);

  const uncaught = [];
  const onUncaught = err => uncaught.push(err);
  process.on('uncaughtException', onUncaught);

  // Local HTTP proxy server supporting normal, truncated, and oversized responses
  const proxyServer = http.createServer((req, res) => {
    if (req.url.includes('/ok')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, via: 'proxy' }));
      return;
    }
    if (req.url.includes('/truncate')) {
      res.writeHead(200, { 'Content-Length': '4096', 'Content-Type': 'text/plain' });
      res.write('partial-chunk');
      setTimeout(() => res.socket?.destroy(), 15);
      return;
    }
    if (req.url.includes('/oversize')) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('X'.repeat(4096));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  // Local raw TCP server simulating a slow HTTP CONNECT proxy to test abort during tunnel setup
  const connectSockets = new Set();
  const connectProxy = net.createServer(socket => {
    connectSockets.add(socket);
    socket.on('close', () => connectSockets.delete(socket));
    socket.once('data', () => {
      // Intentionally stall before replying 200 Connection Established
    });
  });

  await new Promise(resolve => proxyServer.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => connectProxy.listen(0, '127.0.0.1', resolve));
  const proxyPort = proxyServer.address().port;
  const connectPort = connectProxy.address().port;
  const proxyUrl = `http://127.0.0.1:${proxyPort}`;
  const connectProxyUrl = `http://127.0.0.1:${connectPort}`;

  try {
    // 1. Pre-aborted signal rejects cleanly with zero uncaught errors
    const preAborted = new AbortController();
    preAborted.abort(new Error('already aborted'));
    await assert.rejects(
      () => fetchViaProxy('http://example.test/ok', { method: 'GET', signal: preAborted.signal }, proxyUrl, 2000),
      /取消/
    );

    // 2. Abort while waiting for HTTP CONNECT tunnel rejects cleanly and tears down socket
    const tunnelAbort = new AbortController();
    setTimeout(() => tunnelAbort.abort(), 30);
    await assert.rejects(
      () => fetchViaProxy('https://example.test/ok', { method: 'GET', signal: tunnelAbort.signal }, connectProxyUrl, 2000),
      /取消/
    );

    // 3. Normal proxied request succeeds
    const okRes = await fetchViaProxy('http://example.test/ok', { method: 'GET' }, proxyUrl, 2000);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true, via: 'proxy' });

    // 4. Truncated response stream (socket destroyed before end) rejects instead of hanging forever
    await assert.rejects(
      () => fetchViaProxy('http://example.test/truncate', { method: 'GET' }, proxyUrl, 2000),
      /中断|关闭|aborted|closed|socket/i
    );

    // 5. Response exceeding maxResponseBytes rejects instead of buffering unboundedly
    await assert.rejects(
      () => fetchViaProxy('http://example.test/oversize', { method: 'GET', maxResponseBytes: 1024 }, proxyUrl, 2000),
      /超过上限/
    );

    await new Promise(r => setTimeout(r, 30));
    assert.equal(uncaught.length, 0, `Unexpected uncaughtException: ${uncaught[0]?.message}`);
  } finally {
    process.off('uncaughtException', onUncaught);
    for (const s of connectSockets) s.destroy();
    await new Promise(resolve => proxyServer.close(resolve));
    await new Promise(resolve => connectProxy.close(resolve));
  }
});

test('thought-translator source and test contain no middle-dot character (U+00B7)', () => {
  const src = readFileSync(new URL('../lib/thought-translator.mjs', import.meta.url), 'utf8');
  const tst = readFileSync(new URL('./thought-translator.test.mjs', import.meta.url), 'utf8');
  assert.equal(src.includes('\u00b7'), false);
  assert.equal(tst.includes('\u00b7'), false);
});

test('fetchViaProxy sends HTTP request bytes through its SOCKS5 tunnel with zero direct connections', async () => {
  let directConnections = 0;
  const target = net.createServer(socket => { directConnections++; socket.destroy(); });
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  const targetPort = target.address().port;
  let requestBytes = '';
  let connectPacket;
  const sockets = new Set();
  const proxy = net.createServer(socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    let stage = 0;
    let pending = Buffer.alloc(0);
    socket.on('data', chunk => {
      pending = Buffer.concat([pending, chunk]);
      if (stage === 0 && pending.length >= 3) {
        pending = pending.subarray(3);
        stage = 1;
        socket.write(Buffer.from([5, 0]));
      } else if (stage === 1 && pending.length >= 5 && pending.length >= 7 + pending[4]) {
        connectPacket = pending.subarray(0, 7 + pending[4]);
        pending = pending.subarray(connectPacket.length);
        stage = 2;
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
      } else if (stage === 2) {
        requestBytes = pending.toString('utf8');
        if (requestBytes.endsWith('\r\n\r\nhello')) {
          stage = 3;
          socket.end('HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\ntunneled');
        }
      }
    });
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetchViaProxy(
      'http://127.0.0.1:' + targetPort + '/translate?q=one',
      { method: 'POST', headers: { 'Content-Length': '5' }, body: 'hello' },
      'socks5://127.0.0.1:' + proxy.address().port, 2000
    );
    assert.equal(await response.text(), 'tunneled');
    assert.match(requestBytes, /^POST \/translate\?q=one HTTP\/1\.1\r\n/);
    assert.equal(connectPacket.subarray(5, -2).toString('ascii'), '127.0.0.1');
    assert.equal(connectPacket.readUInt16BE(connectPacket.length - 2), targetPort);
    assert.equal(directConnections, 0);
  } finally {
    for (const socket of sockets) socket.destroy();
    await Promise.all([proxy, target].map(server => new Promise(resolve => server.close(resolve))));
  }
});

test('translateBatch packs single-line items into one request, falls back on line mismatch or multiline, and isolates custom cacheFile', async () => {
  const dir = makeTempDir();
  try {
    const queries = [];
    const fetchImpl = async url => {
      const q = new URL(url).searchParams.get('q') || '';
      queries.push(q);
      if (q.includes('MERGE_BUG')) {
        return jsonResponse([[['合并成了一行', q]], null, 'en']);
      }
      const lines = q.split('\n');
      return jsonResponse([lines.map((line, idx) => [`译:${line}${idx < lines.length - 1 ? '\n' : ''}`, line]), null, 'en']);
    };

    const mpTranslator = createThoughtTranslator(dir, {
      fetchImpl,
      machineEndpoint: 'https://translate.example.test/translate_a/single',
      cacheFile: 'marketplace-i18n-cache.json'
    });

    // 1. Packs 3 single-line English strings into 1 HTTP request & skips Chinese string
    const res1 = await mpTranslator.translateBatch({
      texts: [
        'Read, draft, and edit docs.',
        'Deploy and host your apps.',
        '已经是中文的技能介绍',
        'Read, draft, and edit docs.'
      ],
      mode: 'machine',
      targetLang: 'zh-CN'
    });
    assert.equal(queries.length, 1);
    assert.equal(queries[0], 'Read, draft, and edit docs.\nDeploy and host your apps.');
    assert.deepEqual(res1.translations, {
      'Read, draft, and edit docs.': '译:Read, draft, and edit docs.',
      'Deploy and host your apps.': '译:Deploy and host your apps.'
    });

    // 2. Second call hits persistent cache with 0 HTTP requests + custom cache file exists on disk
    const res2 = await mpTranslator.translateBatch({
      texts: ['Read, draft, and edit docs.'],
      mode: 'machine',
      targetLang: 'zh-CN'
    });
    assert.equal(queries.length, 1);
    assert.equal(res2.translations['Read, draft, and edit docs.'], '译:Read, draft, and edit docs.');
    const savedRaw = readFileSync(join(dir, 'marketplace-i18n-cache.json'), 'utf8');
    assert.ok(savedRaw.includes('译:Read, draft, and edit docs.'));

    // 3. Mismatched line count automatically falls back to per-item translation without misaligning
    const res3 = await mpTranslator.translateBatch({
      texts: ['First item MERGE_BUG', 'Second clean item.'],
      mode: 'machine',
      targetLang: 'zh-CN'
    });
    assert.equal(res3.translations['First item MERGE_BUG'], '合并成了一行');
    assert.equal(res3.translations['Second clean item.'], '译:Second clean item.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('marketplace RPC still uses the default machine fallback and restores technical text', async t => {
  const dir = makeTempDir();
  try {
    const hosts = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const host = new URL(url).hostname;
      hosts.push(host);
      if (host !== 'edge.microsoft.com') return jsonResponse('', 503);
      const [input] = JSON.parse(init.body);
      return jsonResponse([{ translations: [{ text: input.replace('Edit', '编辑') }] }]);
    });
    const bus = createHookBus();
    await registerI18n(bus, {
      dataDir: dir,
      pluginRoot: fileURLToPath(new URL('../', import.meta.url)),
      settings: { get: () => ({ marketplaceTranslate: true, proxyEnabled: true, proxyUrl: 'http://127.0.0.1:1', proxyBypass: '*' }) }
    });
    const text = 'Edit `docs/index.md`';
    const res = await bus.dispatchRpc('marketplace.translate', { texts: [text] });
    assert.deepEqual(res.reply, { ok: true, translations: { [text]: '编辑 `docs/index.md`' } });
    assert.deepEqual(hosts, ['translate-pa.googleapis.com', 'translate.googleapis.com', 'edge.microsoft.com']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('translation proxy reports credential errors before opening a connection', async () => {
  for (const target of ['http://example.test/', 'https://example.test/']) {
    for (const scheme of ['http', 'socks5']) {
      await assert.rejects(() => fetchViaProxy(target, {}, `${scheme}://user%ZZ:fixture@127.0.0.1:9`), /凭据编码无效/);
    }
    await assert.rejects(() => fetchViaProxy(target, {}, `socks5://user:${'中'.repeat(86)}@127.0.0.1:9`), /用户名或密码过长/);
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
