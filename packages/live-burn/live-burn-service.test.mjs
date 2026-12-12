import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs, {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHookBus } from '../core/hook-bus.mjs';
import { LIVE_BURN_DEFAULTS, LIVE_BURN_KEYS } from './settings.mjs';
import { registerModule } from './service.mjs';

const PKG_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(PKG_DIR, '..', '..');

const varint = value => {
  const out = [];
  let n = BigInt(value);
  do {
    let b = Number(n & 127n);
    n >>= 7n;
    if (n) b |= 128;
    out.push(b);
  } while (n);
  return Buffer.from(out);
};
const protoInt = (field, value) => Buffer.concat([varint(field * 8), varint(value)]);
const protoBytes = (field, value) => {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([varint(field * 8 + 2), varint(buf.length), buf]);
};

function makeDurationBlob(ms) {
  const sec = Math.floor(ms / 1000);
  const nanos = Math.round((ms % 1000) * 1e6);
  const parts = [];
  if (sec > 0) parts.push(protoInt(1, sec));
  if (nanos > 0) parts.push(protoInt(2, nanos));
  return Buffer.concat(parts);
}

function makeGenBlob({
  requestId,
  modelName = 'Gemini 4 Neon (High)',
  inputTokens = 1000,
  cacheReadTokens = 2000,
  outputTokens = 500,
  stepIndex = 1,
  ttftMs = null,
  streamingMs = null
}) {
  const usage = Buffer.concat([
    protoInt(2, inputTokens),
    protoInt(3, outputTokens),
    protoInt(5, cacheReadTokens)
  ]);
  const chatParts = [
    protoBytes(4, usage),
    protoBytes(19, modelName),
    protoBytes(20, Buffer.concat([protoBytes(1, 'request_id'), protoBytes(2, requestId)]))
  ];
  if (Number.isFinite(ttftMs) && ttftMs >= 0) chatParts.push(protoBytes(11, makeDurationBlob(ttftMs)));
  if (Number.isFinite(streamingMs) && streamingMs >= 0) chatParts.push(protoBytes(12, makeDurationBlob(streamingMs)));
  const chat = Buffer.concat(chatParts);
  return Buffer.concat([protoBytes(1, chat), protoInt(2, stepIndex)]);
}

function makeStepMetaBlob(timestampSec) {
  return protoBytes(1, protoInt(1, timestampSec));
}

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), 'agy-live-burn-svc-'));
  const appDir = join(root, 'antigravity');
  const convDir = join(appDir, 'conversations');
  const dataDir = join(root, 'data');
  mkdirSync(convDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  return {
    root,
    appDir,
    convDir,
    dataDir,
    clean: () => rmSync(root, { recursive: true, force: true })
  };
}

function writeConversationDb(convDir, cid, entries, { parentRef = null } = {}) {
  const dbPath = join(convDir, `${cid}.db`);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('CREATE TABLE IF NOT EXISTS gen_metadata(idx INTEGER PRIMARY KEY, data BLOB);');
    db.exec('CREATE TABLE IF NOT EXISTS steps(idx INTEGER PRIMARY KEY, metadata BLOB);');
    if (parentRef) {
      db.exec('CREATE TABLE IF NOT EXISTS parent_references(idx INTEGER PRIMARY KEY, data BLOB);');
      const refBlob = Buffer.concat([
        protoInt(2, parentRef.forkedAfterStepIndex),
        protoBytes(6, parentRef.parentCid)
      ]);
      db.prepare('INSERT OR REPLACE INTO parent_references VALUES (?, ?)').run(0, refBlob);
    }
    const insertGen = db.prepare('INSERT OR REPLACE INTO gen_metadata VALUES (?, ?)');
    const insertStep = db.prepare('INSERT OR REPLACE INTO steps VALUES (?, ?)');
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const stepIndex = Number.isInteger(e.stepIndex) ? e.stepIndex : i + 1;
      insertGen.run(i, makeGenBlob({ ...e, stepIndex }));
      if (Number.isFinite(e.timestampSec)) {
        insertStep.run(stepIndex, makeStepMetaBlob(e.timestampSec));
      }
    }
  } finally {
    db.close();
  }
  return dbPath;
}

test('manifest, settings schema, zero middle-dot, zero parent-relative imports, and readonly boundaries', () => {
  const manifest = JSON.parse(readFileSync(join(PKG_DIR, 'module.json'), 'utf8'));
  assert.equal(manifest.id, 'live-burn');
  assert.equal(manifest.version, '1.5.1');
  assert.equal(manifest.coreRange, '>=1.5.1');
  assert.equal(manifest.defaultInstalled, false);
  assert.equal(manifest.category, 'optional-pack');
  assert.equal(manifest.serverEntry, './service.mjs');
  assert.equal(manifest.settingsSchema, './settings.mjs');
  assert.deepEqual(manifest.clientScripts, ['live-burn.js']);
  assert.deepEqual(manifest.dataFiles, []);
  for (const lang of ['zh-CN', 'zh-TW', 'en']) {
    assert.equal(typeof manifest.displayName?.[lang], 'string');
    assert.ok(manifest.displayName[lang].trim().length > 0);
    assert.equal(typeof manifest.description?.[lang], 'string');
    assert.ok(manifest.description[lang].trim().length > 0);
  }

  assert.equal(Object.isFrozen(LIVE_BURN_DEFAULTS), true);
  assert.equal(Object.isFrozen(LIVE_BURN_KEYS), true);
  assert.deepEqual(LIVE_BURN_DEFAULTS, {
    liveBurnEnabled: true,
    liveBurnMode: 'rolling',
    liveBurnMicroDecimals: true,
    liveBurnBackgroundSync: true
  });
  assert.deepEqual(LIVE_BURN_KEYS, [
    'liveBurnEnabled',
    'liveBurnMode',
    'liveBurnMicroDecimals',
    'liveBurnBackgroundSync'
  ]);
  assert.equal('liveBurnStyle' in LIVE_BURN_DEFAULTS, false);

  for (const name of ['module.json', 'settings.mjs', 'service.mjs', 'live-burn-service.test.mjs']) {
    const content = readFileSync(join(PKG_DIR, name), 'utf8');
    assert.equal(content.includes('\u00b7'), false, `Unexpected U+00B7 middle dot in ${name}`);
  }
  for (const name of ['settings.mjs', 'service.mjs']) {
    const src = readFileSync(join(PKG_DIR, name), 'utf8');
    assert.equal(/(?:from|import)\s*\(?['"]\.\.\//.test(src), false, `Parent-relative import forbidden in ${name}`);
  }
  const serviceSrc = readFileSync(join(PKG_DIR, 'service.mjs'), 'utf8');
  for (const forbidden of ['usageDashboard', 'readdirSync', 'createQuotaTracker', 'writeFileSync', 'renameSync', 'mkdirSync']) {
    assert.equal(serviceSrc.includes(forbidden), false, `service.mjs must not reference ${forbidden}`);
  }
});

test('liveBurn.sessionDelta reads single DB, prices requests, caps to latest 32, respects sinceMs, and never writes dataDir', async () => {
  const s = makeSandbox();
  try {
    const baseSec = 1765370000;
    const entries = [];
    for (let i = 0; i < 40; i++) {
      entries.push({
        requestId: `req-${String(i).padStart(2, '0')}`,
        modelName: 'Gemini 4 Neon (High)',
        inputTokens: 100_000,
        cacheReadTokens: 200_000,
        outputTokens: 10_000,
        stepIndex: i + 1,
        timestampSec: baseSec + i * 10
      });
    }
    entries.push({
      requestId: 'req-undated',
      modelName: 'Gemini 4 Neon (High)',
      inputTokens: 100_000,
      cacheReadTokens: 0,
      outputTokens: 10_000,
      stepIndex: 99,
      timestampSec: null
    });
    writeConversationDb(s.convDir, 'conv-main', entries);

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    // Full read caps to latest 32 events (31 newest dated + 1 undated)
    const full = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-main'] }, {});
    assert.equal(full.handled, true);
    assert.equal(full.reply.ok, true);
    assert.deepEqual(full.reply.locked, []);
    const item = full.reply.items['conv-main'];
    assert.ok(item && typeof item.stamp === 'string' && item.stamp.length > 0);
    assert.equal(item.unchanged, undefined);
    assert.equal(item.requests.length, 32);
    assert.equal(item.requests[0].id, 'req-09');
    assert.equal(item.requests[30].id, 'req-39');
    assert.equal(item.requests[31].id, 'req-undated');

    // Gemini 4 Neon: input $3/M, cache $0.15/M, output $15/M
    // 100k*3 + 200k*0.15 + 10k*15 = 0.3 + 0.03 + 0.15 = 0.48
    assert.ok(Math.abs(item.requests[0].costUsd - 0.48) < 1e-9);
    assert.equal(item.requests[0].accountEmail, '');

    // sinceMs keeps events >= sinceMs plus undated events
    const cutoffMs = (baseSec + 38 * 10) * 1000;
    const sliced = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-main'],
      sinceMs: cutoffMs
    }, {});
    assert.deepEqual(
      sliced.reply.items['conv-main'].requests.map(r => r.id),
      ['req-38', 'req-39', 'req-undated']
    );

    // Must not create any files in dataDir
    assert.deepEqual(readdirSync(s.dataDir), []);
  } finally {
    s.clean();
  }
});

test('liveBurn.sessionDelta filters inherited fork steps via ownMinStepIndex', async () => {
  const s = makeSandbox();
  try {
    writeConversationDb(s.convDir, 'conv-fork', [
      { requestId: 'inherited-1', stepIndex: 1, timestampSec: 1765370000, outputTokens: 100 },
      { requestId: 'inherited-2', stepIndex: 2, timestampSec: 1765370010, outputTokens: 200 },
      { requestId: 'own-3', stepIndex: 3, timestampSec: 1765370020, outputTokens: 300 }
    ], { parentRef: { parentCid: 'conv-parent', forkedAfterStepIndex: 2 } });

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    const res = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-fork'] }, {});
    assert.equal(res.reply.ok, true);
    assert.deepEqual(res.reply.items['conv-fork'].requests.map(r => r.id), ['own-3']);
  } finally {
    s.clean();
  }
});

test('liveBurn.sessionDelta short-circuits matching stamps without opening SQLite and reports missing DBs cleanly', async () => {
  const s = makeSandbox();
  try {
    const dbPath = writeConversationDb(s.convDir, 'conv-cached', [
      { requestId: 'req-1', stepIndex: 1, timestampSec: 1765370100, outputTokens: 250 }
    ]);

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    const first = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-cached', 'conv-nonexistent']
    }, {});
    assert.equal(first.reply.items['conv-cached'].requests.length, 1);
    assert.deepEqual(first.reply.items['conv-nonexistent'], { unchanged: true, stamp: '' });
    const stamp = first.reply.items['conv-cached'].stamp;

    // Matching stamp returns unchanged without touching SQLite
    const hit = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-cached'],
      stamps: { 'conv-cached': stamp }
    }, {});
    assert.deepEqual(hit.reply.items['conv-cached'], { unchanged: true, stamp });
    assert.deepEqual(hit.reply.locked, []);

    // Prove zero SQLite open: create an invalid (non-SQLite) file, compute its stamp, pass it back -> unchanged, not locked!
    const badPath = join(s.convDir, 'conv-unopened.db');
    writeFileSync(badPath, 'not-a-sqlite-header');
    const st = fs.statSync(badPath);
    const badStamp = `${st.mtimeMs}:${st.size}:${st.ctimeMs}:${st.ino || 0}|`;
    const skippedBad = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-unopened'],
      stamps: { 'conv-unopened': badStamp }
    }, {});
    assert.deepEqual(skippedBad.reply.items['conv-unopened'], { unchanged: true, stamp: badStamp });
    assert.deepEqual(skippedBad.reply.locked, []);

    // Modifying the real DB changes stamp and fetches new events
    writeConversationDb(s.convDir, 'conv-cached', [
      { requestId: 'req-1', stepIndex: 1, timestampSec: 1765370100, outputTokens: 250 },
      { requestId: 'req-2', stepIndex: 2, timestampSec: 1765370200, outputTokens: 400 }
    ]);
    const future = new Date(Date.now() + 5000);
    utimesSync(dbPath, future, future);

    const updated = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-cached'],
      stamps: { 'conv-cached': stamp }
    }, {});
    assert.notEqual(updated.reply.items['conv-cached'].stamp, stamp);
    assert.deepEqual(updated.reply.items['conv-cached'].requests.map(r => r.id), ['req-1', 'req-2']);
  } finally {
    s.clean();
  }
});

test('liveBurn.sessionDelta skips immediately on SSH remote contexts', async () => {
  const s = makeSandbox();
  try {
    writeConversationDb(s.convDir, 'conv-local', [
      { requestId: 'req-local', stepIndex: 1, timestampSec: 1765370100, outputTokens: 100 }
    ]);

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    let resolveCalled = false;
    const byKind = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-local']
    }, {
      sshKind: 'ssh',
      resolveHost: async () => {
        resolveCalled = true;
        return 'remote-box';
      }
    });
    assert.deepEqual(byKind.reply, { ok: true, remoteSkipped: true, items: {}, locked: [] });
    assert.equal(resolveCalled, false);

    const byHost = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-local']
    }, {
      sshKind: 'local',
      resolveHost: async () => 'gpu-host'
    });
    assert.deepEqual(byHost.reply, { ok: true, remoteSkipped: true, items: {}, locked: [] });

    const localOk = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-local']
    }, {
      sshKind: 'local',
      resolveHost: async () => ''
    });
    assert.equal(localOk.reply.remoteSkipped, undefined);
    assert.equal(localOk.reply.items['conv-local'].requests.length, 1);
  } finally {
    s.clean();
  }
});

test('liveBurn.sessionDelta validates conversationIds, deduplicates, and enforces max 8 limit', async () => {
  const s = makeSandbox();
  try {
    for (let i = 1; i <= 10; i++) {
      writeConversationDb(s.convDir, `conv_${i}`, [
        { requestId: `r-${i}`, stepIndex: 1, timestampSec: 1765370000 + i, outputTokens: 50 }
      ]);
    }

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    const rawIds = [
      '../etc/passwd',
      'sub/dir',
      '-starts-with-dash',
      '_starts-with-underscore',
      '',
      null,
      42,
      'a'.repeat(129),
      'conv_1',
      'conv_1',
      'conv_2',
      'conv_3',
      'conv_4',
      'conv_5',
      'conv_6',
      'conv_7',
      'conv_8',
      'conv_9',
      'conv_10'
    ];
    const res = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: rawIds }, {});
    assert.equal(res.reply.ok, true);
    assert.deepEqual(Object.keys(res.reply.items), [
      'conv_1', 'conv_2', 'conv_3', 'conv_4', 'conv_5', 'conv_6', 'conv_7', 'conv_8'
    ]);
    assert.equal('conv_9' in res.reply.items, false);
    assert.equal('conv_10' in res.reply.items, false);
  } finally {
    s.clean();
  }
});

test('liveBurn.sessionDelta maps account-timeline.json and pricing.json read-only with mtime caching', async () => {
  const s = makeSandbox();
  try {
    const timelinePath = join(s.dataDir, 'account-timeline.json');
    const pricingPath = join(s.dataDir, 'pricing.json');

    writeFileSync(timelinePath, JSON.stringify([
      { email: 'Bob@Example.COM', sinceMs: 2000_000 },
      { email: 'alice@example.com', sinceMs: 1000_000 },
      { email: 'alice@example.com', sinceMs: 1500_000 },
      { email: '   ', sinceMs: 1800_000 }
    ]));
    writeFileSync(pricingPath, JSON.stringify({
      rates: [{ model: 'custom-cyber-model', input: 10, cache: 1, output: 20 }]
    }));

    writeConversationDb(s.convDir, 'conv-acct', [
      { requestId: 'before-tl', modelName: 'custom-cyber-model', inputTokens: 100_000, cacheReadTokens: 0, outputTokens: 50_000, stepIndex: 1, timestampSec: 500 },
      { requestId: 'in-alice', modelName: 'custom-cyber-model', inputTokens: 100_000, cacheReadTokens: 0, outputTokens: 50_000, stepIndex: 2, timestampSec: 1200 },
      { requestId: 'at-bob', modelName: 'custom-cyber-model', inputTokens: 100_000, cacheReadTokens: 0, outputTokens: 50_000, stepIndex: 3, timestampSec: 2000 },
      { requestId: 'after-bob', modelName: 'custom-cyber-model', inputTokens: 100_000, cacheReadTokens: 0, outputTokens: 50_000, stepIndex: 4, timestampSec: 3000 }
    ]);

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    const realReadFileSync = fs.readFileSync;
    let pricingReads = 0;
    let timelineReads = 0;
    mock.method(fs, 'readFileSync', (filePath, ...rest) => {
      if (filePath === pricingPath) pricingReads++;
      if (filePath === timelinePath) timelineReads++;
      return realReadFileSync(filePath, ...rest);
    });
    syncBuiltinESMExports();
    try {
      const first = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-acct'] }, {});
      const reqs = first.reply.items['conv-acct'].requests;
      assert.deepEqual(reqs.map(r => r.accountEmail), ['', 'alice@example.com', 'bob@example.com', 'bob@example.com']);
      // 100k * 10 / 1e6 + 50k * 20 / 1e6 = 1 + 1 = 2
      assert.ok(Math.abs(reqs[0].costUsd - 2) < 1e-9);
      assert.equal(pricingReads, 1);
      assert.equal(timelineReads, 1);

      // Second read (without stamps) hits both pricing and timeline mtime caches
      await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-acct'] }, {});
      assert.equal(pricingReads, 1);
      assert.equal(timelineReads, 1);

      // Updating pricing.json and account-timeline.json invalidates caches automatically
      writeFileSync(timelinePath, JSON.stringify([
        { email: 'carol@example.com', sinceMs: 0 }
      ]));
      writeFileSync(pricingPath, JSON.stringify({
        rates: [{ model: 'custom-cyber-model', input: 30, cache: 1, output: 40 }]
      }));
      const future = new Date(Date.now() + 8000);
      utimesSync(timelinePath, future, future);
      utimesSync(pricingPath, future, future);

      const second = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-acct'] }, {});
      const reqs2 = second.reply.items['conv-acct'].requests;
      assert.deepEqual(reqs2.map(r => r.accountEmail), ['carol@example.com', 'carol@example.com', 'carol@example.com', 'carol@example.com']);
      // 100k * 30 / 1e6 + 50k * 40 / 1e6 = 3 + 2 = 5
      assert.ok(Math.abs(reqs2[0].costUsd - 5) < 1e-9);
      assert.equal(pricingReads, 2);
      assert.equal(timelineReads, 2);

      // Corrupted timeline JSON falls back safely without throwing or rewriting disk
      writeFileSync(timelinePath, '{broken json');
      const future2 = new Date(Date.now() + 12000);
      utimesSync(timelinePath, future2, future2);
      const third = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-acct'] }, {});
      assert.deepEqual(third.reply.items['conv-acct'].requests.map(r => r.accountEmail), ['', '', '', '']);
      assert.equal(realReadFileSync(timelinePath, 'utf8'), '{broken json');
    } finally {
      mock.restoreAll();
      syncBuiltinESMExports();
    }
  } finally {
    s.clean();
  }
});

test('liveBurn.sessionDelta reports locked DBs in locked[] without overwriting items and recovers once unlocked', async () => {
  const s = makeSandbox();
  try {
    const lockedPath = writeConversationDb(s.convDir, 'conv-locked', [
      { requestId: 'req-ok', stepIndex: 1, timestampSec: 1765370300, outputTokens: 120 }
    ]);
    // Also place a half-written / unreadable DB file
    writeFileSync(join(s.convDir, 'conv-corrupt.db'), 'partial-write');

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    const locker = new DatabaseSync(lockedPath);
    try {
      locker.exec('BEGIN EXCLUSIVE;');
      const res = await bus.dispatchRpc('liveBurn.sessionDelta', {
        conversationIds: ['conv-locked', 'conv-corrupt']
      }, {});
      assert.equal(res.reply.ok, true);
      assert.deepEqual(res.reply.locked, ['conv-locked', 'conv-corrupt']);
      assert.equal('conv-locked' in res.reply.items, false);
      assert.equal('conv-corrupt' in res.reply.items, false);
    } finally {
      try { locker.exec('ROLLBACK;'); } catch {}
      locker.close();
    }

    // Once released, conv-locked reads normally
    const recovered = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-locked']
    }, {});
    assert.deepEqual(recovered.reply.locked, []);
    assert.deepEqual(recovered.reply.items['conv-locked'].requests.map(r => r.id), ['req-ok']);
  } finally {
    s.clean();
  }
});

test('bus.unload cleans up live-burn RPC route and caches, and service.mjs loads outside repo tree', async () => {
  const s = makeSandbox();
  try {
    writeConversationDb(s.convDir, 'conv-unload', [
      { requestId: 'req-u1', stepIndex: 1, timestampSec: 1765370400, outputTokens: 80 }
    ]);
    writeFileSync(join(s.dataDir, 'account-timeline.json'), JSON.stringify([
      { email: 'user@example.com', sinceMs: 0 }
    ]));

    // Copy service.mjs into an external unpacked module directory outside repo tree
    const unpackedDir = join(s.root, 'unpacked-live-burn');
    mkdirSync(unpackedDir, { recursive: true });
    copyFileSync(join(PKG_DIR, 'service.mjs'), join(unpackedDir, 'service.mjs'));
    const externalMod = await import(pathToFileURL(join(unpackedDir, 'service.mjs')).href);

    const bus = createHookBus();
    let unloadRegistered = 0;
    let unloadRan = 0;
    const wrappedBus = {
      ...bus,
      onUnload(moduleId, fn) {
        if (moduleId === 'live-burn') unloadRegistered++;
        return bus.onUnload(moduleId, () => {
          if (moduleId === 'live-burn') unloadRan++;
          return fn();
        });
      }
    };

    await externalMod.registerModule(wrappedBus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });
    assert.equal(bus.canHandleRpc('liveBurn.sessionDelta'), true);
    assert.equal(unloadRegistered, 1);

    const before = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-unload'] }, {});
    assert.equal(before.handled, true);
    assert.equal(before.reply.items['conv-unload'].requests[0].accountEmail, 'user@example.com');

    await bus.unload('live-burn');
    assert.equal(unloadRan, 1);
    assert.equal(bus.canHandleRpc('liveBurn.sessionDelta'), false);
    const after = await bus.dispatchRpc('liveBurn.sessionDelta', { conversationIds: ['conv-unload'] }, {});
    assert.deepEqual(after, { handled: false, reply: undefined });
    assert.equal(existsSync(join(s.dataDir, 'quota-samples.json')), false);
  } finally {
    s.clean();
  }
});

test('liveBurn.sessionDelta filters sinceMs by billedAt (timestampMs + durationMs) so long-running turns are not dropped', async () => {
  const s = makeSandbox();
  try {
    const baseSec = 1765380000;
    writeConversationDb(s.convDir, 'conv-long-turn', [
      {
        requestId: 'req-old-short',
        stepIndex: 1,
        timestampSec: baseSec,
        ttftMs: 1000,
        streamingMs: 1000,
        outputTokens: 100
      },
      {
        requestId: 'req-long-thinking',
        stepIndex: 2,
        timestampSec: baseSec,
        ttftMs: 25000,
        streamingMs: 10000,
        outputTokens: 900
      }
    ]);

    const bus = createHookBus();
    await registerModule(bus, { pluginRoot: REPO_ROOT, appDir: s.appDir, dataDir: s.dataDir });

    // Dashboard refreshed 20s after step start -> client passes sinceMs = baseSec + 15s
    const sinceMs = (baseSec + 15) * 1000;
    const res = await bus.dispatchRpc('liveBurn.sessionDelta', {
      conversationIds: ['conv-long-turn'],
      sinceMs
    }, {});
    assert.equal(res.reply.ok, true);
    assert.deepEqual(
      res.reply.items['conv-long-turn'].requests.map(r => r.id),
      ['req-long-thinking'],
      'long-running turn whose billedAt (start + 35s) >= sinceMs (+15s) must be kept while short old turn (+2s) is filtered out'
    );
  } finally {
    s.clean();
  }
});
