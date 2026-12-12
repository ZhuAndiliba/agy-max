import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  buildSystemNotificationCommand,
  createBridgeServer,
  resolveSafeAssetPath,
  sanitizeNotificationText,
  sendSystemNotification,
  timingSafeTokenEqual
} from './bridge-server.mjs';
import { createPetBotController, readLiveShellPid, registerModule, resolveDesktopShellBinary, stripReplySuggestions } from './service.mjs';
import { MODULE_BY_ID, OPTIONAL_MODULE_IDS } from '../core/catalog.mjs';
import { createHookBus } from '../core/hook-bus.mjs';
import { PACKAGE_ITEMS, safePackagePath } from '../../lib/package.mjs';
import { createSettingsStore, DEFAULT_SETTINGS, normalizeSettings, PET_NOTIFY_MODE_OPTIONS } from '../../lib/settings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');

function makeTempDir(prefix = 'agy-pet-bridge-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return {
    dir,
    clean() {
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  };
}

function makeMockCoreDeps() {
  const memState = {
    name: 'Mochi',
    bot: '# Mochi\nCompanion bot',
    style: 'Warm and concise',
    memory: '# Memory\n- Prefers TypeScript',
    later: '',
    watch: 'waiting -> notify\nfailed -> notify\ndone -> tell',
    laterItems: [],
    chat: [],
    timeline: [],
    initCalls: []
  };

  const workspaceInit = {
    resolvePetWorkspaceDir(dataDir, customDir) {
      return customDir ? resolve(customDir) : resolve(dataDir, 'pet-workspace');
    },
    ensurePetWorkspace(opts) {
      memState.initCalls.push(opts);
      mkdirSync(opts.workspaceDir, { recursive: true });
      return {
        workspaceDir: opts.workspaceDir,
        bridgeInfoPath: opts.bridgeInfoPath || '',
        createdFiles: ['BOT.md'],
        refreshedFiles: ['.agents/hooks.json', '.agents/plugins/pet/mcp_config.json']
      };
    },
    readPetProfile(workspaceDir) {
      return {
        workspaceDir,
        name: memState.name,
        bot: memState.bot,
        style: memState.style,
        memory: memState.memory,
        later: memState.later,
        watch: memState.watch,
        laterItems: [...memState.laterItems]
      };
    },
    updatePetMemory(_workspaceDir, { action = 'append', text = '', section = 'Notes' } = {}) {
      if (action === 'replace') memState.memory = text;
      else if (action === 'remove') memState.memory = memState.memory.replace(text, '').trim();
      else memState.memory = `${memState.memory}\n- ${text}`.trim();
      return { ok: true, action, section, changed: true, memory: memState.memory, path: 'MEMORY.md' };
    },
    appendTimeline(_workspaceDir, entry) {
      memState.timeline.push(entry);
      return { ok: true, entry };
    },
    readPetChat(_workspaceDir, limit = 50) {
      return memState.chat.slice(-limit);
    },
    appendPetChat(_workspaceDir, msg) {
      const saved = { id: `msg-${memState.chat.length + 1}`, ...msg };
      memState.chat.push(saved);
      return saved;
    },
    addLaterItem(_workspaceDir, item) {
      const obj = typeof item === 'string' ? { text: item } : item;
      const saved = {
        id: `later-${memState.laterItems.length + 1}`,
        done: false,
        text: obj.text || obj.title || '',
        due: obj.due || '',
        host: obj.host || '',
        cascadeId: obj.cascadeId || '',
        note: obj.note || '',
        createdAt: new Date().toISOString()
      };
      memState.laterItems.push(saved);
      return saved;
    },
    listLaterItems() {
      return [...memState.laterItems];
    },
    markLaterDone(_workspaceDir, id) {
      const item = memState.laterItems.find(x => x.id === id);
      if (!item) return { ok: true, found: false };
      item.done = true;
      return { ok: true, found: true, item };
    }
  };

  const pacerMod = {
    parseWatchRules(markdown) {
      return String(markdown || '')
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
        .map((raw, idx) => {
          const [typePart, actionPart] = raw.split('->').map(s => s.trim());
          return { type: typePart, filters: {}, action: actionPart || 'tell', raw, line: idx + 1 };
        });
    },
    matchWatchRule(rules, event) {
      const t = event?.type || event?.status;
      return rules.find(r => r.type === t || r.type === 'any') || null;
    },
    createBotPacer({ maxPerDay = 8 } = {}) {
      let queue = [];
      let sentToday = 0;
      let limit = maxPerDay;
      return {
        push(ev) { queue.push(ev); },
        flushDue() {
          const out = queue;
          queue = [];
          return out;
        },
        clear() { queue = []; },
        canProactive() { return sentToday < limit; },
        recordProactive() { sentToday++; },
        snapshot() { return { queued: queue.length, sentToday, maxPerDay: limit }; },
        updateConfig(patch) {
          if (Number.isInteger(patch?.maxPerDay)) limit = patch.maxPerDay;
        }
      };
    }
  };

  const petSettings = {
    PET_BOT_DEFAULTS: {
      petBotEnabled: false,
      petVisible: true,
      petScale: 1,
      petWorkspaceDir: '',
      petModel: 'flash',
      petNotifyMode: 'card',
      petQuietFrom: '23:00',
      petQuietTo: '08:00',
      petMaxProactivePerDay: 8,
      petAllowAllOps: true
    },
    PET_BOT_KEYS: [
      'petBotEnabled', 'petVisible', 'petScale', 'petWorkspaceDir', 'petModel',
      'petNotifyMode', 'petQuietFrom', 'petQuietTo',
      'petMaxProactivePerDay', 'petAllowAllOps'
    ]
  };

  return { memState, workspaceInit, pacerMod, petSettings };
}

function rawHttpGet(urlStr, headers = {}) {
  const parsed = new URL(urlStr);
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({
      hostname: parsed.hostname,
      port: parsed.port,
      path: `${parsed.pathname}${parsed.search}`,
      method: 'GET',
      headers
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolvePromise({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', rejectPromise);
    req.end();
  });
}

function openSseStream(urlStr, headers = {}) {
  const parsed = new URL(urlStr);
  return new Promise((resolvePromise, rejectPromise) => {
    const events = [];
    let buffer = '';
    const waiters = [];
    const req = httpRequest({
      hostname: parsed.hostname,
      port: parsed.port,
      path: `${parsed.pathname}${parsed.search}`,
      method: 'GET',
      headers
    }, res => {
      res.setEncoding('utf8');
      let closed = false;
      res.on('data', chunk => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (!block.trim()) continue;
          if (block.startsWith(':')) {
            events.push({ comment: block.slice(1).trim() });
          } else {
            let eventName = 'message';
            const dataLines = [];
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            let data = dataLines.join('\n');
            try { data = JSON.parse(data); } catch {}
            events.push({ event: eventName, data });
          }
          for (let i = waiters.length - 1; i >= 0; i--) {
            const w = waiters[i];
            const found = events.find(w.pred);
            if (found) {
              waiters.splice(i, 1);
              clearTimeout(w.timer);
              w.resolve(found);
            }
          }
        }
      });
      res.on('end', () => { closed = true; });
      resolvePromise({
        status: res.statusCode,
        headers: res.headers,
        events,
        isClosed: () => closed,
        waitFor(pred, timeoutMs = 2000) {
          const hit = events.find(pred);
          if (hit) return Promise.resolve(hit);
          return new Promise((resP, rejP) => {
            const timer = setTimeout(() => rejP(new Error('SSE wait timed out')), timeoutMs);
            waiters.push({ pred, resolve: resP, timer });
          });
        },
        close() {
          try { req.destroy(); } catch {}
        }
      });
    });
    req.on('error', rejectPromise);
    req.end();
  });
}

test('bridge-server enforces loopback binding, 32-byte token, 0o600 bridge file, timingSafeEqual auth, and clean teardown', async () => {
  const tmp = makeTempDir();
  try {
    const uiDir = join(tmp.dir, 'ui');
    mkdirSync(uiDir, { recursive: true });
    writeFileSync(join(uiDir, 'pet-3d.html'), '<!doctype html><h1>Pet</h1>', 'utf8');
    writeFileSync(join(uiDir, 'chat.html'), '<!doctype html><h1>Chat</h1>', 'utf8');
    writeFileSync(join(uiDir, 'notify.html'), '<!doctype html><h1>Notify</h1>', 'utf8');
    writeFileSync(join(uiDir, 'shared.css'), 'body{margin:0}', 'utf8');
    writeFileSync(join(uiDir, 'pet-3d.js'), 'console.log("pet");', 'utf8');
    writeFileSync(join(tmp.dir, 'secret.txt'), 'TOP_SECRET', 'utf8');

    const bridge = await createBridgeServer({
      dataDir: tmp.dir,
      uiDir,
      heartbeatMs: 60,
      handlers: {
        getState: () => ({ ok: true, pet: { visible: true, mood: 'idle' }, windows: [], notifications: [], chat: [] })
      }
    });

    try {
      assert.equal(bridge.server.address().address, '127.0.0.1');
      assert.ok(bridge.port > 0);
      assert.match(bridge.token, /^[0-9a-f]{64}$/);
      assert.equal(bridge.url, `http://127.0.0.1:${bridge.port}`);

      const infoPath = join(tmp.dir, 'pet-bridge.json');
      assert.equal(existsSync(infoPath), true);
      const info = JSON.parse(readFileSync(infoPath, 'utf8'));
      assert.equal(info.port, bridge.port);
      assert.equal(info.url, bridge.url);
      assert.equal(info.token, bridge.token);
      assert.equal(info.pid, process.pid);
      assert.ok(info.startedAt);
      if (process.platform !== 'win32') {
        assert.equal(statSync(infoPath).mode & 0o777, 0o600);
      }

      // timingSafeTokenEqual checks
      assert.equal(timingSafeTokenEqual(bridge.token, bridge.token), true);
      assert.equal(timingSafeTokenEqual('short', bridge.token), false);
      assert.equal(timingSafeTokenEqual('0'.repeat(64), bridge.token), false);
      assert.equal(timingSafeTokenEqual('', bridge.token), false);

      // Auth rejections
      assert.equal((await fetch(`${bridge.url}/api/state`)).status, 401);
      assert.equal((await fetch(`${bridge.url}/api/state?token=wrong`)).status, 401);
      assert.equal((await fetch(`${bridge.url}/api/state`, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
      assert.equal((await fetch(`${bridge.url}/api/events`)).status, 401);

      // Auth via Authorization: Bearer header
      const bearerRes = await fetch(`${bridge.url}/api/state`, {
        headers: { Authorization: `Bearer ${bridge.token}` }
      });
      assert.equal(bearerRes.status, 200);
      const bearerJson = await bearerRes.json();
      assert.equal(bearerJson.pet.mood, 'idle');

      // Auth via ?token= query param
      const queryRes = await fetch(`${bridge.url}/api/state?token=${bridge.token}`);
      assert.equal(queryRes.status, 200);

      // Static HTML routes (CSP allows Tauri v2 IPC and disallows inline scripts)
      for (const route of ['/pet', '/chat', '/notify']) {
        const res = await fetch(`${bridge.url}${route}`);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('content-type') || '', /text\/html/);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        const csp = res.headers.get('content-security-policy') || '';
        assert.match(csp, /script-src 'self'(?:;|$)/);
        assert.equal(csp.includes("script-src 'self' 'unsafe-inline'"), false);
        assert.match(csp, /connect-src 'self' ipc: http:\/\/ipc\.localhost/);
      }

      // Static valid assets
      const cssRes = await fetch(`${bridge.url}/assets/shared.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') || '', /text\/css/);
      const jsRes = await fetch(`${bridge.url}/assets/pet-3d.js`);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') || '', /text\/javascript/);

      // Path traversal and forbidden extension attacks on /assets/
      assert.equal(resolveSafeAssetPath(uiDir, '../secret.txt'), null);
      assert.equal(resolveSafeAssetPath(uiDir, '%2e%2e%2fsecret.txt'), null);
      assert.equal(resolveSafeAssetPath(uiDir, 'sub/pet-3d.js'), null);
      assert.equal(resolveSafeAssetPath(uiDir, 'pet-3d.html'), null);
      assert.equal(resolveSafeAssetPath(uiDir, 'bad\0.js'), null);

      const traversalPaths = [
        '/assets/%2e%2e%2fsecret.txt',
        '/assets/..%5csecret.txt',
        '/assets/sub/pet-3d.js',
        '/assets/pet-3d.html',
        '/assets/bad%00.js'
      ];
      for (const badPath of traversalPaths) {
        const raw = await rawHttpGet(`${bridge.url}${badPath}`);
        assert.ok(raw.status === 400 || raw.status === 404, `Expected 400/404 for ${badPath}, got ${raw.status}`);
        assert.equal(raw.body.includes('TOP_SECRET'), false);
      }

      // Symlink inside uiDir must be refused
      const linkPath = join(uiDir, 'linked.js');
      try {
        symlinkSync(join(tmp.dir, 'secret.txt'), linkPath);
        const symRes = await fetch(`${bridge.url}/assets/linked.js`);
        assert.equal(symRes.status, 404);
      } catch {
        // Windows without Developer Mode may disallow symlink creation; skip only symlink assertion.
      }

      // SSE streaming + initial state + broadcast + heartbeat
      const sse = await openSseStream(`${bridge.url}/api/events?token=${bridge.token}`);
      assert.equal(sse.status, 200);
      assert.match(String(sse.headers['content-type'] || ''), /text\/event-stream/);
      const initEv = await sse.waitFor(e => e.event === 'state');
      assert.equal(initEv.data.pet.visible, true);

      bridge.broadcast('emote', { mood: 'happy', anim: 'happy', bubble: 'Yay!' });
      const emoteEv = await sse.waitFor(e => e.event === 'emote');
      assert.equal(emoteEv.data.bubble, 'Yay!');

      const hbEv = await sse.waitFor(e => e.comment === 'heartbeat', 1500);
      assert.equal(hbEv.comment, 'heartbeat');

      // Teardown closes SSE client and cleans up pet-bridge.json
      await bridge.close();
      await new Promise(r => setTimeout(r, 30));
      assert.equal(existsSync(infoPath), false);
      assert.equal(bridge.clientCount(), 0);
      assert.equal(sse.isClosed(), true);
      sse.close();
    } finally {
      await bridge.close();
    }
  } finally {
    tmp.clean();
  }
});

test('pet-bot service wires all HTTP endpoints, multi-window orchestration, WATCH/Pacer alerts, pet chat lifecycle, and bus unload', async () => {
  const tmp = makeTempDir();
  try {
    const settingsStore = createSettingsStore(tmp.dir);
    settingsStore.set({ petBotEnabled: true, petVisible: true, petNotifyMode: 'card', petAllowAllOps: true });
    const bus = createHookBus();
    const { memState, workspaceInit, pacerMod, petSettings } = makeMockCoreDeps();

    const sysNotifies = [];
    const activatedApps = [];
    const revealedPaths = [];
    const cdpCalls = [];
    const evalLog = [];
    const switchedHosts = [];

    let openWindows = [
      { targetId: 'win-local', sshHost: '', sshKind: '', origin: 'https://127.0.0.1:4000' },
      { targetId: 'win-ssh-1', sshHost: 'gpu-box', sshKind: 'ssh', origin: 'https://127.0.0.1:4001' }
    ];
    let localConvStatus = 'running';
    let createdCounter = 0;

    // Register mock sshTabs.* RPCs on the hook bus
    bus.registerRpc('ssh-remote', 'sshTabs.', async request => {
      if (request.method === 'sshTabs.list') {
        return {
          ok: true,
          tabs: [{ host: 'gpu-box', open: true, pinned: true }],
          availableHosts: [
            { host: 'gpu-box', detail: 'root@10.0.0.5', source: 'config', open: true },
            { host: 'ubuntu-wsl', detail: 'WSL 2 (Ubuntu)', source: 'wsl', wsl: { distro: 'Ubuntu', version: 2 }, open: false },
            { host: 'colab-t4', detail: 'Colab T4', source: 'colab', colab: { gpu: 'T4', running: false }, open: false }
          ]
        };
      }
      if (request.method === 'sshTabs.switch') {
        switchedHosts.push(request.host);
        if (request.host === 'ubuntu-wsl' && !openWindows.some(w => w.sshHost === 'ubuntu-wsl')) {
          openWindows.push({ targetId: 'win-wsl-1', sshHost: 'ubuntu-wsl', sshKind: 'ssh', origin: 'https://127.0.0.1:4002' });
        }
        return { ok: true, host: request.host };
      }
      return { ok: false };
    });

    const hubWindows = {
      list: () => openWindows.map(w => ({ ...w })),
      cdpSend: async (targetId, method, params) => {
        cdpCalls.push({ targetId, method, params });
        return { ok: true };
      },
      evalIn: async (targetId, expression) => {
        evalLog.push({ targetId, expression });
        if (expression.includes('petListConversations')) {
          if (targetId === 'win-local') {
            return {
              ok: true,
              activeCascadeId: 'conv-1',
              email: 'dev@example.com',
              models: [
                { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high' },
                { label: 'Claude Sonnet 5.5', modelId: 'claude-sonnet-5-5' }
              ],
              projects: [{ id: 'proj-a', name: 'AgyMax', folderUri: 'file:///repo', kind: 'folder' }],
              conversations: [
                {
                  id: 'conv-1',
                  cascadeId: 'conv-1',
                  title: 'Build feature',
                  projectId: 'proj-a',
                  projectName: 'AgyMax',
                  status: localConvStatus,
                  running: localConvStatus === 'running',
                  waiting: localConvStatus === 'waiting',
                  unread: localConvStatus === 'unread',
                  failed: localConvStatus === 'failed',
                  idle: localConvStatus === 'idle',
                  updatedAtMs: Date.now()
                }
              ]
            };
          }
          return {
            ok: true,
            activeCascadeId: 'remote-c1',
            email: 'dev@example.com',
            projects: [],
            conversations: [
              { id: 'remote-c1', cascadeId: 'remote-c1', title: 'Train model', projectName: 'ML', status: 'idle', running: false, waiting: false, unread: false, failed: false, idle: true, updatedAtMs: Date.now() }
            ]
          };
        }
        if (expression.includes('petCreateProject')) {
          return { ok: true, projectId: `proj-${++createdCounter}`, reused: false };
        }
        if (expression.includes('petCreateConversation')) {
          return { ok: true, cascadeId: `pet-cid-${++createdCounter}`, sent: true };
        }
        if (expression.includes('petSendMessage')) {
          return { ok: true, cascadeId: 'conv-1' };
        }
        if (expression.includes('petCancelConversation')) {
          return { ok: true, cascadeId: 'conv-1' };
        }
        if (expression.includes('petReadTrajectory')) {
          return {
            ok: true,
            cascadeId: 'pet-cid-2',
            totalSteps: 2,
            running: false,
            waiting: false,
            finalReply: 'Hello from Mochi!',
            messages: [
              { role: 'user', stepIndex: 0, text: 'Hi Mochi' },
              { role: 'assistant', stepIndex: 1, text: 'Hello from Mochi!' }
            ]
          };
        }
        if (expression.includes('activateConversationPane')) {
          return true;
        }
        return null;
      }
    };

    mkdirSync(join(tmp.dir, '.gemini', 'config'), { recursive: true });
    writeFileSync(join(tmp.dir, '.gemini', 'config', 'config.json'), JSON.stringify({
      plugins: { 'agy-max': { enabled: true } },
      userSettings: { themeMode: 'THEME_MODE_INHERIT' }
    }, null, 2), 'utf8');

    const controller = await createPetBotController({
      bus,
      ctx: {
        home: tmp.dir,
        dataDir: tmp.dir,
        pluginRoot: REPO_ROOT,
        platform: 'darwin',
        settings: settingsStore,
        hubWindows
      },
      pollIntervalMs: 0,
      deps: {
        workspaceInit,
        pacerMod,
        petSettings,
        createBridgeServer,
        sendSystemNotification: async payload => {
          sysNotifies.push(payload);
          return { ok: true };
        },
        activateAntigravityApp: async opts => {
          activatedApps.push(opts);
          return { ok: true };
        },
        openLocalFile: async (p, opts) => {
          revealedPaths.push({ p, opts });
          return { ok: true, path: p };
        }
      }
    });

    const { url, token } = controller.bridge;
    const api = async (path, { method = 'GET', body } = {}) => {
      const res = await fetch(`${url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
      return { status: res.status, json: await res.json() };
    };

    try {
      // 1. GET /api/windows returns ONLY connected windows (omitting closed WSL/Colab remote hosts)
      const winRes = await api('/api/windows');
      assert.equal(winRes.status, 200);
      assert.equal(winRes.json.ok, true);
      assert.equal(winRes.json.windows.length, 2);
      assert.equal(winRes.json.summary.totalWindows, 2);
      assert.equal(winRes.json.summary.openWindows, 2);
      assert.equal(winRes.json.availableHosts.length, 1);
      assert.equal(winRes.json.availableHosts[0].host, 'gpu-box');
      assert.equal(winRes.json.availableHosts[0].connected, true);
      const byHost = new Map(winRes.json.windows.map(w => [w.host || 'local', w]));
      assert.equal(byHost.get('local').kind, 'local');
      assert.equal(byHost.get('local').connected, true);
      assert.equal(byHost.get('local').title, '本机');
      assert.equal(byHost.get('gpu-box').kind, 'ssh');
      assert.equal(byHost.get('gpu-box').connected, true);
      assert.equal(byHost.get('gpu-box').title, 'gpu-box');
      assert.equal(byHost.has('ubuntu-wsl'), false);
      assert.equal(byHost.has('colab-t4'), false);

      // 2. Plain browser SSE stream keeps shellConnected=false; shell SSE (?client=shell / X-Pet-Shell: 1) sets shellConnected=true
      const sse = await openSseStream(`${url}/api/events?token=${token}`);
      const initSse = await sse.waitFor(e => e.event === 'state');
      assert.equal(initSse.data.pet.shellConnected, false);
      assert.equal(controller.getStatus().shellConnected, false);
      assert.equal(controller.bridge.shellClientCount(), 0);

      const shellSse = await openSseStream(`${url}/api/events?token=${token}&client=shell`, { 'X-Pet-Shell': '1' });
      await shellSse.waitFor(e => e.event === 'state');
      assert.equal(controller.bridge.shellClientCount(), 1);
      assert.equal(controller.getStatus().shellConnected, true);
      const shellCmdCheck = await api('/api/shell/command', { method: 'POST', body: { action: 'open_chat' } });
      assert.equal(shellCmdCheck.json.shellConnected, true);
      shellSse.close();
      await new Promise(r => setTimeout(r, 40));
      assert.equal(controller.bridge.shellClientCount(), 0);
      assert.equal(controller.getStatus().shellConnected, false);

      // 3. POST /api/pet/chat creates project & pet conversation on first chat, persists pet-state.json
      const chat1 = await api('/api/pet/chat', { method: 'POST', body: { text: 'Hi Mochi' } });
      assert.equal(chat1.status, 200);
      assert.equal(chat1.json.ok, true);
      assert.ok(chat1.json.cascadeId);
      const firstCascadeId = chat1.json.cascadeId;
      const savedState = JSON.parse(readFileSync(join(tmp.dir, 'pet-state.json'), 'utf8'));
      assert.equal(savedState.petCascadeId, firstCascadeId);

      // 4. POST /api/pet/hook/stop extracts reply, appends to chat, emits SSE chat & happy emote
      const stopRes = await api('/api/pet/hook/stop', {
        method: 'POST',
        body: { conversationId: firstCascadeId, terminationReason: 'completed', transcriptPath: '', error: '' }
      });
      assert.equal(stopRes.status, 200);
      assert.equal(stopRes.json.replied, true);
      assert.equal(memState.chat.at(-1).role, 'assistant');
      assert.equal(memState.chat.at(-1).text, 'Hello from Mochi!');
      const sseAssistant = await sse.waitFor(e => e.event === 'chat' && e.data?.role === 'assistant');
      assert.equal(sseAssistant.data.text, 'Hello from Mochi!');

      // 5. Second chat reuses persisted petCascadeId via petSendMessage; switching petModel starts a new pet conversation on the new model
      const chat2 = await api('/api/pet/chat', { method: 'POST', body: { text: 'Follow up' } });
      assert.equal(chat2.status, 200);
      assert.equal(chat2.json.cascadeId, firstCascadeId);

      const modelsRpc = await bus.dispatchRpc('petBot.models', { method: 'petBot.models' });
      assert.equal(modelsRpc.handled, true);
      assert.equal(modelsRpc.reply.models.length, 2);
      assert.equal(modelsRpc.reply.models[0].modelId, 'gemini-4-carbon-high');

      const switchModelRes = await api('/api/pet/settings', { method: 'POST', body: { petModel: 'claude-sonnet-5-5' } });
      assert.equal(switchModelRes.status, 200);
      assert.equal(switchModelRes.json.model, 'claude-sonnet-5-5');
      assert.equal(controller.getStatus().petCascadeId, '');

      const scaleRes = await api('/api/pet/settings', { method: 'POST', body: { petScale: 1.25 } });
      assert.equal(scaleRes.status, 200);
      assert.equal(scaleRes.json.scale, 1.25);
      assert.equal(settingsStore.get().petScale, 1.25);
      const scaleEv = await sse.waitFor(e => e.event === 'command' && e.data?.action === 'set_scale' && e.data?.scale === 1.25);
      assert.equal(scaleEv.data.scale, 1.25);

      const scaleDeltaRes = await api('/api/shell/command', { method: 'POST', body: { action: 'set_scale', delta: -0.1 } });
      assert.equal(scaleDeltaRes.status, 200);
      assert.equal(scaleDeltaRes.json.scale, 1.15);
      assert.equal(settingsStore.get().petScale, 1.15);

      const chat3 = await api('/api/pet/chat', { method: 'POST', body: { text: 'Use Claude now' } });
      assert.equal(chat3.status, 200);
      assert.notEqual(chat3.json.cascadeId, firstCascadeId);
      assert.ok(evalLog.some(e => e.expression.includes('petCreateConversation') && e.expression.includes('claude-sonnet-5-5')));

      const chat4 = await api('/api/pet/chat', { method: 'POST', body: { text: 'Stay on Claude' } });
      assert.equal(chat4.status, 200);
      assert.equal(chat4.json.cascadeId, chat3.json.cascadeId);

      // 6. Emote, visibility, memory, later (add & mark done)
      const visRes = await api('/api/pet/visibility', { method: 'POST', body: { visible: false } });
      assert.equal(visRes.json.visible, false);
      assert.equal(settingsStore.get().petVisible, false);
      const cmdEv = await sse.waitFor(e => e.event === 'command' && e.data?.action === 'hide_pet');
      assert.equal(cmdEv.data.visible, false);

      const emoteRes = await api('/api/pet/emote', { method: 'POST', body: { mood: 'waiting', anim: 'waiting', bubble: 'Need input!' } });
      assert.equal(emoteRes.json.mood, 'waiting');

      const memRes = await api('/api/pet/memory', { method: 'POST', body: { action: 'append', text: 'Uses dark mode' } });
      assert.equal(memRes.json.ok, true);
      assert.ok(memRes.json.memory.includes('Uses dark mode'));

      const laterAdd = await api('/api/pet/later', { method: 'POST', body: { text: 'Review PR #140', due: '18:00' } });
      assert.equal(laterAdd.json.ok, true);
      assert.ok(laterAdd.json.id);
      const laterDone = await api('/api/pet/later', { method: 'POST', body: { action: 'done', id: laterAdd.json.id } });
      assert.equal(laterDone.json.found, true);

      // 7. Notification modes + severity ('waiting'/'alert') + pause/resume/toggle_notify_mute + dismiss_notify/clear_notify
      const notifyCard = await api('/api/pet/notify', { method: 'POST', body: { title: 'Card alert', body: 'Ready', severity: 'waiting' } });
      assert.equal(notifyCard.json.ok, true);
      assert.equal(notifyCard.json.notification.severity, 'waiting');
      assert.equal(notifyCard.json.notification.mood, 'waiting');
      assert.equal(sysNotifies.length, 0);

      const notifyAlert = await api('/api/pet/notify', { method: 'POST', body: { title: 'Alert card', body: 'Oops', severity: 'alert' } });
      assert.equal(notifyAlert.json.notification.severity, 'alert');
      assert.equal(notifyAlert.json.notification.mood, 'alert');

      // Dismiss single notification -> excluded from subsequent GET /api/state (no zombie resurrection)
      const dismissOne = await api('/api/shell/command', {
        method: 'POST',
        body: { action: 'dismiss_notify', id: notifyCard.json.notification.id, remaining: 1 }
      });
      assert.equal(dismissOne.status, 200);
      assert.equal(dismissOne.json.dismissedCount, 1);
      assert.equal(dismissOne.json.remaining, 1);
      const stateAfterDismiss = await api('/api/state');
      assert.equal(stateAfterDismiss.json.notifications.some(n => n.id === notifyCard.json.notification.id), false);
      assert.equal(stateAfterDismiss.json.notifications.some(n => n.id === notifyAlert.json.notification.id), true);

      // clear_notify dismisses all remaining active notifications
      const clearRes = await api('/api/shell/command', { method: 'POST', body: { action: 'clear_notify' } });
      assert.equal(clearRes.json.remaining, 0);
      assert.equal((await api('/api/state')).json.notifications.length, 0);

      // pause_notify & resume_notify & explicit muted on toggle_notify_mute
      const pauseRes = await api('/api/shell/command', { method: 'POST', body: { action: 'pause_notify' } });
      assert.equal(pauseRes.json.muted, true);
      assert.equal(settingsStore.get().petNotifyMode, 'off');
      const whilePaused = await api('/api/pet/notify', { method: 'POST', body: { title: 'Paused', body: 'Skip' } });
      assert.equal(whilePaused.json.muted, true);

      // Explicit muted:true stays muted (no accidental unmute flip)
      const explicitMute = await api('/api/shell/command', { method: 'POST', body: { action: 'toggle_notify_mute', muted: true } });
      assert.equal(explicitMute.json.muted, true);
      assert.equal(settingsStore.get().petNotifyMode, 'off');

      const resumeRes = await api('/api/shell/command', { method: 'POST', body: { action: 'resume_notify' } });
      assert.equal(resumeRes.json.muted, false);
      assert.equal(settingsStore.get().petNotifyMode, 'card');

      const explicitUnmute = await api('/api/shell/command', { method: 'POST', body: { action: 'toggle_notify_mute', muted: false } });
      assert.equal(explicitUnmute.json.muted, false);
      assert.equal(settingsStore.get().petNotifyMode, 'card');

      settingsStore.set({ petNotifyMode: 'system' });
      const notifySys = await api('/api/pet/notify', { method: 'POST', body: { title: 'Sys alert', body: 'Done' } });
      assert.equal(notifySys.json.ok, true);
      assert.equal(sysNotifies.length, 1);
      assert.equal(sysNotifies[0].title, 'Sys alert');

      settingsStore.set({ petNotifyMode: 'off' });
      const notifyMuted = await api('/api/pet/notify', { method: 'POST', body: { title: 'Muted', body: 'Skip' } });
      assert.equal(notifyMuted.json.muted, true);
      settingsStore.set({ petNotifyMode: 'card' });

      // 8. Focus existing window (macOS activates app + brings to front + activates cascade)
      const focusLocal = await api('/api/windows/focus', { method: 'POST', body: { host: '', cascadeId: 'conv-1' } });
      assert.equal(focusLocal.status, 200);
      assert.equal(focusLocal.json.activatedCascade, true);
      assert.ok(cdpCalls.some(c => c.targetId === 'win-local' && c.method === 'Page.bringToFront'));
      assert.equal(activatedApps.length, 1);

      // Disconnected remote hosts are NOT managed or auto-opened via sshTabs.switch
      const focusDisconnectedWsl = await api('/api/windows/focus', { method: 'POST', body: { host: 'ubuntu-wsl' } });
      assert.equal(focusDisconnectedWsl.status, 503);
      assert.match(focusDisconnectedWsl.json.error, /未连接/);
      assert.deepEqual(switchedHosts, []);

      const createDisconnectedProj = await api('/api/projects/create', {
        method: 'POST',
        body: { name: 'ClosedHostProj', folderPath: join(tmp.dir, 'closed-proj'), host: 'ubuntu-wsl' }
      });
      assert.equal(createDisconnectedProj.status, 503);
      assert.deepEqual(switchedHosts, []);

      // Once a WSL window actually connects, it appears in /api/windows and can be focused
      openWindows.push({ targetId: 'win-wsl-1', sshHost: 'ubuntu-wsl', sshKind: 'ssh', origin: 'https://127.0.0.1:4002' });
      const winAfterConnect = await api('/api/windows');
      assert.equal(winAfterConnect.json.windows.length, 3);
      const connectedWsl = winAfterConnect.json.windows.find(w => w.host === 'ubuntu-wsl');
      assert.equal(connectedWsl?.kind, 'wsl');
      assert.equal(connectedWsl?.connected, true);
      const focusWsl = await api('/api/windows/focus', { method: 'POST', body: { host: 'ubuntu-wsl' } });
      assert.equal(focusWsl.status, 200);
      assert.equal(focusWsl.json.targetId, 'win-wsl-1');
      assert.deepEqual(switchedHosts, []);

      // 9. Cross-window workspace ops + petAllowAllOps guard
      const projRes = await api('/api/projects/create', { method: 'POST', body: { name: 'Demo', folderPath: join(tmp.dir, 'demo-proj') } });
      assert.equal(projRes.status, 200);
      assert.equal(projRes.json.ok, true);

      const convCreate = await api('/api/conversations/create', { method: 'POST', body: { projectId: projRes.json.projectId, title: 'Init', prompt: 'Hello' } });
      assert.equal(convCreate.status, 200);
      assert.equal(convCreate.json.ok, true);

      const convSend = await api('/api/conversations/send', { method: 'POST', body: { cascadeId: 'conv-1', text: 'Continue' } });
      assert.equal(convSend.status, 200);
      assert.equal(convSend.json.ok, true);

      const convCancel = await api('/api/conversations/cancel', { method: 'POST', body: { cascadeId: 'conv-1' } });
      assert.equal(convCancel.status, 200);
      assert.equal(convCancel.json.ok, true);

      const convRead = await api('/api/conversations/read?cascadeId=conv-1&limit=10');
      assert.equal(convRead.status, 200);
      assert.equal(convRead.json.finalReply, 'Hello from Mochi!');

      // Disable petAllowAllOps -> cross-window mutations return 403
      settingsStore.set({ petAllowAllOps: false });
      const blockedSend = await api('/api/conversations/send', { method: 'POST', body: { cascadeId: 'conv-1', text: 'Blocked' } });
      assert.equal(blockedSend.status, 403);
      const blockedProj = await api('/api/projects/create', { method: 'POST', body: { name: 'Nope', folderPath: join(tmp.dir, 'nope') } });
      assert.equal(blockedProj.status, 403);
      settingsStore.set({ petAllowAllOps: true });

      // 10. Shell commands + bus RPCs + Antigravity native notification sync (config.json)
      const shellWs = await api('/api/shell/command', { method: 'POST', body: { action: 'open_workspace' } });
      assert.equal(shellWs.status, 200);
      assert.equal(revealedPaths.length, 1);

      const rpcStatus = await bus.dispatchRpc('petBot.status', { method: 'petBot.status' });
      assert.equal(rpcStatus.handled, true);
      assert.equal(rpcStatus.reply.running, true);
      assert.equal(rpcStatus.reply.nativeAgentNotifyAvailable, true);
      assert.equal(rpcStatus.reply.nativeAgentNotifyEnabled, true);
      assert.ok(rpcStatus.reply.chatUrl.includes('/chat?token='));

      const nativeOff = await bus.dispatchRpc('petBot.setNativeNotify', { method: 'petBot.setNativeNotify', enabled: false });
      assert.equal(nativeOff.handled, true);
      assert.equal(nativeOff.reply.ok, true);
      assert.equal(nativeOff.reply.nativeAgentNotifyEnabled, false);
      const savedHostCfg = JSON.parse(readFileSync(join(tmp.dir, '.gemini', 'config', 'config.json'), 'utf8'));
      assert.equal(savedHostCfg.plugins['agy-max'].enabled, true);
      assert.equal(savedHostCfg.userSettings.themeMode, 'THEME_MODE_INHERIT');
      assert.equal(savedHostCfg.userSettings.enableNotificationsForSpecialEvents, false);
      assert.equal(controller.getStatus().nativeAgentNotifyEnabled, false);

      const nativeOn = await bus.dispatchRpc('petBot.setNativeNotify', { method: 'petBot.setNativeNotify', enabled: true });
      assert.equal(nativeOn.reply.nativeAgentNotifyEnabled, true);
      const savedHostCfgOn = JSON.parse(readFileSync(join(tmp.dir, '.gemini', 'config', 'config.json'), 'utf8'));
      assert.equal(savedHostCfgOn.userSettings.enableNotificationsForSpecialEvents, true);

      // 11. Multi-window transition detection -> waiting triggers WATCH.md notify & mood update
      await controller.refreshWindows({ emitChanges: true });
      localConvStatus = 'waiting';
      await controller.refreshWindows({ emitChanges: true });
      const stateAfter = await api('/api/state');
      assert.ok(stateAfter.json.notifications.some(n => n.title.includes('等待确认')));

      sse.close();

      // 12. bus.unload('pet-bot') tears down HTTP server & deletes pet-bridge.json
      await bus.unload('pet-bot');
      assert.equal(controller.bridge, null);
      assert.equal(existsSync(join(tmp.dir, 'pet-bridge.json')), false);
    } finally {
      await controller.dispose();
    }
  } finally {
    tmp.clean();
  }
});

test('registerModule stays idle when petBotEnabled is false and starts/stops cleanly on settings.changed', async () => {
  const tmp = makeTempDir();
  try {
    const settingsStore = createSettingsStore(tmp.dir);
    const bus = createHookBus();
    const { workspaceInit, pacerMod, petSettings } = makeMockCoreDeps();

    const ctrl = await registerModule(bus, {
      dataDir: tmp.dir,
      pluginRoot: REPO_ROOT,
      settings: settingsStore,
      petBotDeps: { workspaceInit, pacerMod, petSettings, createBridgeServer }
    });
    try {
      assert.equal(ctrl.bridge, null);
      assert.equal(existsSync(join(tmp.dir, 'pet-bridge.json')), false);

      const nextOn = settingsStore.set({ petBotEnabled: true });
      bus.runSync('settings.changed', nextOn, {});
      const statusOn = await bus.dispatchRpc('petBot.status', { method: 'petBot.status' });
      assert.equal(statusOn.reply.running, true);
      assert.equal(existsSync(join(tmp.dir, 'pet-bridge.json')), true);

      const nextOff = settingsStore.set({ petBotEnabled: false });
      bus.runSync('settings.changed', nextOff, {});
      await new Promise(r => setTimeout(r, 40));
      const statusOff = await bus.dispatchRpc('petBot.status', { method: 'petBot.status' });
      assert.equal(statusOff.reply.running, false);
      assert.equal(existsSync(join(tmp.dir, 'pet-bridge.json')), false);
    } finally {
      await bus.unload('pet-bot');
    }
  } finally {
    tmp.clean();
  }
});

test('sendSystemNotification prevents command and script injection across Windows, macOS, and Linux', async () => {
  const hostile = {
    title: '"; rm -rf /; $(whoami) `id` -u critical\n<script>alert(1)</script>\x00',
    body: "O'Brien & \"quoted\" $(calc.exe) ]]><toast/>"
  };

  // Sanitization strips NUL/control chars and flattens newlines
  assert.equal(sanitizeNotificationText('a\x00b\nc\rd'), 'ab c d');

  // macOS: untrusted text is passed strictly via argv after --, never interpolated into AppleScript
  const macCmd = buildSystemNotificationCommand(hostile, 'darwin');
  assert.equal(macCmd.file, 'osascript');
  const sepIdx = macCmd.args.indexOf('--');
  assert.ok(sepIdx > 0);
  const scriptArgs = macCmd.args.slice(0, sepIdx).join(' ');
  assert.equal(scriptArgs.includes('rm -rf'), false);
  assert.equal(scriptArgs.includes('whoami'), false);
  assert.equal(scriptArgs.includes("O'Brien"), false);
  assert.equal(macCmd.args[sepIdx + 1].includes('rm -rf'), true);

  // Windows: untrusted text is passed strictly via env vars, never interpolated into PowerShell command
  const winCmd = buildSystemNotificationCommand(hostile, 'win32');
  assert.equal(winCmd.file, 'powershell.exe');
  const psCommand = winCmd.args[winCmd.args.length - 1];
  assert.equal(psCommand.includes('rm -rf'), false);
  assert.equal(psCommand.includes('calc.exe'), false);
  assert.equal(psCommand.includes('<script>'), false);
  assert.ok(psCommand.includes('[System.Security.SecurityElement]::Escape'));
  assert.ok(winCmd.env.AGY_PET_NOTIFY_TITLE);
  assert.ok(winCmd.env.AGY_PET_NOTIFY_BODY);

  // Linux: notify-send uses -- option terminator so leading dashes cannot inject flags
  const linuxCmd = buildSystemNotificationCommand({ title: '--urgency=critical', body: 'hello' }, 'linux');
  assert.equal(linuxCmd.file, 'notify-send');
  assert.deepEqual(linuxCmd.args, ['--', '--urgency=critical', 'hello']);

  // sendSystemNotification uses execFile (not exec/shell)
  const calls = [];
  const res = await sendSystemNotification(hostile, {
    platform: 'darwin',
    execFileImpl(file, args, opts, cb) {
      calls.push({ file, args, opts });
      cb(null);
    }
  });
  assert.equal(res.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'osascript');
});

test('host catalog, settings validation, and package exclusion of extras/ match contract', () => {
  const entry = MODULE_BY_ID.get('pet-bot');
  assert.ok(entry);
  assert.equal(entry.order, 58);
  assert.equal(entry.defaultInstalled, false);
  assert.equal(entry.category, 'optional-pack');
  assert.deepEqual(entry.clientScripts, ['pet-bot.js']);
  assert.equal(OPTIONAL_MODULE_IDS.includes('pet-bot'), true);

  // Settings defaults & sanitization
  assert.equal(DEFAULT_SETTINGS.petBotEnabled, false);
  assert.equal(DEFAULT_SETTINGS.petVisible, true);
  assert.equal(DEFAULT_SETTINGS.petScale, 1);
  assert.equal(DEFAULT_SETTINGS.petModel, 'flash');
  assert.equal(DEFAULT_SETTINGS.petNotifyMode, 'card');
  assert.equal(DEFAULT_SETTINGS.petQuietFrom, '23:00');
  assert.equal(DEFAULT_SETTINGS.petQuietTo, '08:00');
  assert.equal(DEFAULT_SETTINGS.petMaxProactivePerDay, 8);
  assert.equal(DEFAULT_SETTINGS.petAllowAllOps, true);
  assert.deepEqual(PET_NOTIFY_MODE_OPTIONS, ['card', 'system', 'off']);

  const norm = normalizeSettings({
    petBotEnabled: true,
    petScale: 1.256,
    petNotifyMode: 'invalid-mode',
    petQuietFrom: '99:99',
    petQuietTo: '07:30',
    petMaxProactivePerDay: -5,
    petWorkspaceDir: '  /tmp/my-pet  ',
    petModel: '  Gemini 2.5 Flash (Preview)  '
  });
  assert.equal(norm.petBotEnabled, true);
  assert.equal(norm.petScale, 1.26);
  assert.equal(normalizeSettings({ petScale: 0.2 }).petScale, 1);
  assert.equal(normalizeSettings({ petScale: 3.0 }).petScale, 1);
  assert.equal(norm.petNotifyMode, 'card');
  assert.equal(norm.petQuietFrom, '23:00');
  assert.equal(norm.petQuietTo, '07:30');
  assert.equal(norm.petMaxProactivePerDay, 8);
  assert.equal(norm.petWorkspaceDir, '/tmp/my-pet');
  assert.equal(norm.petModel, 'Gemini 2.5 Flash (Preview)');

  // Packaging strictly excludes extras/ (desktop shell sources)
  assert.equal(PACKAGE_ITEMS.includes('extras'), false);
  assert.equal(safePackagePath('extras/pet-shell/src-tauri/Cargo.toml'), false);
  assert.equal(safePackagePath('packages/pet-bot/bridge-server.mjs'), true);
});

test('native-client exposes pet* adapter helpers without hijacking active route', async () => {
  const src = readFileSync(join(REPO_ROOT, 'lib', 'native-client.js'), 'utf8');
  const createdProjects = [];
  const startedCascades = [];
  const sentMessages = [];
  const cancelledIds = [];
  const navigatedRoutes = [];

  const mockSvc = {
    forkConversation() {},
    async startCascade(req) {
      startedCascades.push(req);
      return { cascadeId: req.cascadeId || 'new-cid-1' };
    },
    async sendUserCascadeMessage(req) {
      sentMessages.push(req);
      return { ok: true };
    },
    async cancelCascadeInvocation(req) {
      cancelledIds.push(req.cascadeId);
      return { ok: true };
    },
    async updateConversationAnnotations() {
      return { ok: true };
    },
    async getCascadeTrajectory({ cascadeId }) {
      return {
        trajectory: {
          steps: [
            { metadata: { index: 0 }, step: { case: 'userInput', value: { items: [{ chunk: { case: 'text', value: 'Check status' } }] } } },
            { metadata: { index: 1 }, step: { case: 'plannerResponse', value: { response: 'All green!' } } }
          ]
        },
        cascadeId
      };
    }
  };

  const mockStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: {
          'cid-run': {
            summary: 'Running Task',
            notFullyIdle: true,
            status: 2,
            lastModifiedTime: { seconds: 1700000100 },
            trajectoryMetadata: { projectId: 'proj-1', workspaces: [{ workspaceFolderAbsoluteUri: 'file:///proj1' }] }
          },
          'cid-wait': {
            summary: 'Waiting Task',
            waitingSteps: [{}],
            status: 2,
            lastModifiedTime: { seconds: 1700000200 },
            trajectoryMetadata: { projectId: 'proj-1' }
          }
        }
      },
      sidebarProjects: {
        projects: [{ id: 'proj-1', name: 'ProjOne', folderUris: ['file:///proj1'] }]
      },
      userStatus: {
        email: 'user@example.com',
        cascadeModelConfigData: {
          clientModelConfigs: [{ label: 'Gemini 2.5 Flash', modelId: 'gemini-2.5-flash' }]
        }
      },
      conversation: { localLastViewedTimes: {} }
    }),
    dispatch() {}
  };

  const mockRouter = {
    buildRouteTree() {},
    async navigate(args) { navigatedRoutes.push(args); }
  };

  const mockPms = {
    projectsStateProvider: { getState: () => [] },
    async createProject(proto) { createdProjects.push(proto); }
  };

  // Build React fiber provider chain on a mock DOM node
  const providerChain = [
    { value: mockSvc },
    { value: { store: mockStore } },
    { value: mockRouter },
    { value: { core: { projectManagementService: mockPms } } }
  ];
  let fiberHead = null;
  for (let i = providerChain.length - 1; i >= 0; i--) {
    fiberHead = { tag: 10, type: `P${i}`, memoizedProps: providerChain[i], return: fiberHead };
  }
  const rootChild = { __reactFiber$test: fiberHead };
  const mockDoc = {
    querySelector: sel => (sel === '#root' ? { firstElementChild: rootChild } : null),
    querySelectorAll: () => [],
    body: { children: [], firstElementChild: rootChild },
    hasFocus: () => true
  };

  const ctx = vm.createContext({
    document: mockDoc,
    location: { pathname: '/c/cid-run', search: '' },
    crypto: { randomUUID: () => 'uuid-pet-1234' },
    setTimeout,
    clearTimeout,
    console,
    I: { TextOrScopeItemSchema: {}, CascadeConfigSchema: {} },
    Wb: (_schema, v) => v,
    tc: (_schema, v) => structuredClone(v),
    HU: m => m?.index ?? 0
  });
  ctx.globalThis = ctx;

  vm.runInContext(src, ctx);
  const adapter = ctx.__agyNativeAdapter;
  assert.ok(adapter);

  const list = adapter.petListConversations();
  assert.equal(list.ok, true);
  assert.equal(list.counts.total, 2);
  assert.equal(list.counts.waiting, 1);
  assert.equal(list.counts.running, 2);

  // petCreateProject does NOT navigate by default
  const createdProj = await adapter.petCreateProject({ name: 'PetWS', folderUri: 'file:///pet-ws' });
  assert.equal(createdProj.ok, true);
  assert.equal(createdProjects.length, 1);
  assert.equal(navigatedRoutes.length, 0);

  // petCreateProject reuses existing project by folderUri
  const reusedProj = await adapter.petCreateProject({ name: 'ProjOne', folderUri: 'file:///proj1' });
  assert.equal(reusedProj.reused, true);
  assert.equal(reusedProj.projectId, 'proj-1');

  // petCreateConversation starts cascade + sends initial prompt
  const createdConv = await adapter.petCreateConversation({
    projectId: 'proj-1',
    title: 'Pet Chat',
    model: 'flash',
    prompt: 'Hello pet'
  });
  assert.equal(createdConv.ok, true);
  assert.equal(createdConv.cascadeId, 'uuid-pet-1234');
  assert.equal(createdConv.model, 'gemini-2.5-flash');
  assert.equal(startedCascades.length, 1);
  assert.equal(sentMessages.length, 1);

  // petSendMessage + petCancelConversation + petReadTrajectory
  const sendRes = await adapter.petSendMessage('cid-run', 'Ping');
  assert.equal(sendRes.ok, true);
  const cancelRes = await adapter.petCancelConversation('cid-run');
  assert.equal(cancelRes.ok, true);
  assert.deepEqual(cancelledIds, ['cid-run']);

  const traj = await adapter.petReadTrajectory('cid-run', 10);
  assert.equal(traj.ok, true);
  assert.equal(traj.finalReply, 'All green!');
  assert.equal(traj.messages.length, 2);

  adapter.dispose();
});

test('pet-bot.js client script renders Settings card, wires actions, and disposes cleanly', async () => {
  const src = readFileSync(join(REPO_ROOT, 'packages', 'pet-bot', 'pet-bot.js'), 'utf8');
  const ctx = vm.createContext({ console });
  ctx.globalThis = ctx;
  vm.runInContext(src, ctx);

  assert.equal(typeof ctx.__agyCreatePetBot, 'function');
  const rpcCalls = [];
  const openedUrls = [];
  const changedPatches = [];
  let mockShellConnected = false;
  let mockNativeNotify = true;
  const inst = ctx.__agyCreatePetBot({
    window: { open: url => openedUrls.push(url) },
    request: async (method, payload) => {
      rpcCalls.push({ method, payload });
      if (method === 'petBot.openChat') {
        return { ok: true, chatUrl: 'http://127.0.0.1:9999/chat?token=abc', sseClients: 2, shellConnected: mockShellConnected };
      }
      if (method === 'petBot.toggleVisibility') return { ok: true, visible: false };
      if (method === 'petBot.setNativeNotify') {
        mockNativeNotify = Boolean(payload?.enabled);
        return { ok: true, nativeAgentNotifyEnabled: mockNativeNotify, nativeAgentNotifyAvailable: true };
      }
      return {
        ok: true,
        running: true,
        url: 'http://127.0.0.1:9999',
        chatUrl: 'http://127.0.0.1:9999/chat?token=abc',
        shellConnected: mockShellConnected,
        nativeAgentNotifyEnabled: mockNativeNotify,
        nativeAgentNotifyAvailable: true
      };
    },
    options: () => ({ ...DEFAULT_SETTINGS, petBotEnabled: true }),
    change: async patch => { changedPatches.push(patch); },
    hasModule: () => true,
    isSsh: () => false
  });

  const h = (type, props, ...children) => ({ type, props: props || {}, children });
  const tree = inst.renderSettingsSection({
    R: { Fragment: 'Fragment' },
    h,
    t: s => s,
    text: zh => zh,
    settingsSection: (title, body) => ({ title, body }),
    Select: 'Select',
    UP: 'UP',
    TP: 'TP',
    XP: 'XP',
    capabilities: () => ({
      models: [
        { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh' },
        { label: 'Claude Sonnet 5.5', modelId: 'claude-sonnet-5-5' }
      ]
    }),
    options: { ...DEFAULT_SETTINGS, petBotEnabled: true }
  });
  assert.ok(tree);
  assert.equal(tree.title, '桌面宠物');

  const findByTestId = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (node.props?.['data-testid'] === id || node.props?.testId === id) return node;
    const kids = [node.body, node.props?.rightElement, ...(Array.isArray(node.children) ? node.children : [])];
    for (const child of kids) {
      const hit = findByTestId(child, id);
      if (hit) return hit;
    }
    return null;
  };
  assert.equal(findByTestId(tree, 'agy-setting-row-petWorkspaceDir'), null, 'workspace directory row should be removed from settings UI');
  assert.equal(findByTestId(tree, 'agy-pet-reveal-workspace'), null, 'reveal workspace button should be removed');
  assert.equal(findByTestId(tree, 'agy-pet-sync-workspace'), null, 'sync workspace button should be removed');
  assert.equal(findByTestId(tree, 'agy-pet-copy-url'), null, 'copy bridge url button should be removed');
  const scaleSlider = findByTestId(tree, 'agy-pet-scale-slider');
  assert.ok(scaleSlider, 'Expected pet scale slider');
  assert.equal(scaleSlider.props.min, 0.6);
  assert.equal(scaleSlider.props.max, 1.4);
  scaleSlider.props.onChange({ target: { value: '1.2' } });
  assert.deepEqual({ ...changedPatches.at(-1) }, { petScale: 1.2 });
  assert.ok(findByTestId(tree, 'agy-pet-scale-down'), 'Expected pet scale down button');
  assert.ok(findByTestId(tree, 'agy-pet-scale-up'), 'Expected pet scale up button');
  assert.ok(findByTestId(tree, 'agy-pet-scale-value'), 'Expected pet scale value reset button');

  const modelSelect = findByTestId(tree, 'agy-pet-model');
  assert.ok(modelSelect, 'Expected pet model selector');
  assert.ok(modelSelect.props.items.some(([val]) => val === 'flash_lite'));
  assert.ok(modelSelect.props.items.some(([val, lbl]) => val === 'gemini-4-neon-xhigh' && lbl === 'Gemini 4 Neon (XHigh)'));
  assert.ok(modelSelect.props.items.some(([val, lbl]) => val === 'claude-sonnet-5-5' && lbl === 'Claude Sonnet 5.5'));
  modelSelect.props.onChange('gemini-4-neon-xhigh');
  assert.deepEqual({ ...changedPatches.at(-1) }, { petModel: 'gemini-4-neon-xhigh' });
  assert.ok(findByTestId(tree, 'agy-pet-model-input'), 'Expected custom pet model input');
  assert.ok(findByTestId(tree, 'agy-pet-save-model'), 'Expected custom pet model apply button');
  const petNotifySwitch = findByTestId(tree, 'agy-setting-petNotifyEnabled');
  const nativeNotifySwitch = findByTestId(tree, 'agy-setting-nativeAgentNotifyEnabled');
  assert.ok(petNotifySwitch, 'Expected pet notification toggle switch');
  assert.ok(nativeNotifySwitch, 'Expected native Antigravity notification toggle switch');
  assert.equal(petNotifySwitch.props.checked, true);
  assert.equal(nativeNotifySwitch.props.checked, true);

  petNotifySwitch.props.onCheckedChange(false);
  assert.deepEqual({ ...changedPatches.at(-1) }, { petNotifyMode: 'off' });

  const mutedTree = inst.renderSettingsSection({
    R: { Fragment: 'Fragment' },
    h,
    t: s => s,
    text: zh => zh,
    settingsSection: (title, body) => ({ title, body }),
    Select: 'Select',
    UP: 'UP',
    TP: 'TP',
    XP: 'XP',
    options: { ...DEFAULT_SETTINGS, petBotEnabled: true, petNotifyMode: 'off' }
  });
  const mutedPetSwitch = findByTestId(mutedTree, 'agy-setting-petNotifyEnabled');
  assert.equal(mutedPetSwitch.props.checked, false);
  assert.equal(findByTestId(mutedTree, 'agy-setting-row-petNotifyMode'), null);
  mutedPetSwitch.props.onCheckedChange(true);
  assert.deepEqual({ ...changedPatches.at(-1) }, { petNotifyMode: 'card' });

  const nativeToggleRes = await inst.setNativeNotify(false);
  assert.equal(nativeToggleRes.nativeAgentNotifyEnabled, false);
  assert.ok(rpcCalls.some(c => c.method === 'petBot.setNativeNotify' && c.payload.enabled === false));

  // Even when browser SSE clients exist (sseClients: 2), shellConnected=false falls back to window.open
  const chatResBrowser = await inst.openChat();
  assert.equal(chatResBrowser.ok, true);
  assert.equal(openedUrls.length, 1);
  assert.equal(openedUrls[0], 'http://127.0.0.1:9999/chat?token=abc');

  // When native desktop shell is connected (shellConnected: true), skip window.open
  mockShellConnected = true;
  const chatResShell = await inst.openChat();
  assert.equal(chatResShell.ok, true);
  assert.equal(openedUrls.length, 1);

  await inst.togglePetVisibility(false);
  assert.ok(rpcCalls.some(c => c.method === 'petBot.toggleVisibility' && c.payload.visible === false));

  inst.dispose();
  assert.equal(inst.renderSettingsSection({ h }), null);
});

test('end-to-end live integration: service + bridge-server + workspace-init + pacer + real UI assets + mcp-server + hook-runner', async () => {
  const tmp = makeTempDir('agy-pet-e2e-');
  try {
    const settingsStore = createSettingsStore(tmp.dir);
    settingsStore.set({ petBotEnabled: true, petVisible: true, petNotifyMode: 'card', petAllowAllOps: true });
    const bus = createHookBus();
    const sentMessages = [];

    const hubWindows = {
      list: () => [
        { targetId: 'win-e2e-local', sshHost: '', sshKind: '', origin: 'https://127.0.0.1:4100' }
      ],
      cdpSend: async () => ({ ok: true }),
      evalIn: async (_targetId, expression) => {
        if (expression.includes('petListConversations')) {
          return {
            ok: true,
            activeCascadeId: 'conv-e2e',
            email: 'e2e@example.com',
            projects: [{ id: 'proj-e2e', name: 'AgyMax', folderUri: 'file:///repo', kind: 'folder' }],
            conversations: [
              {
                id: 'conv-e2e',
                cascadeId: 'conv-e2e',
                title: 'Integrated Verification',
                projectId: 'proj-e2e',
                projectName: 'AgyMax',
                status: 'running',
                running: true,
                waiting: false,
                unread: false,
                failed: false,
                idle: false,
                updatedAtMs: Date.now()
              }
            ]
          };
        }
        if (expression.includes('petCreateProject')) return { ok: true, projectId: 'proj-pet-e2e', reused: false };
        if (expression.includes('petCreateConversation')) return { ok: true, cascadeId: 'pet-conv-e2e', sent: true };
        if (expression.includes('petSendMessage')) {
          sentMessages.push(expression);
          return { ok: true, cascadeId: 'conv-e2e' };
        }
        if (expression.includes('petReadTrajectory')) {
          return {
            ok: true,
            cascadeId: 'pet-conv-e2e',
            totalSteps: 2,
            running: false,
            waiting: false,
            finalReply: 'Real E2E reply from companion!',
            messages: [
              { role: 'user', stepIndex: 0, text: 'Hello real pet' },
              { role: 'assistant', stepIndex: 1, text: 'Real E2E reply from companion!' }
            ]
          };
        }
        if (expression.includes('activateConversationPane')) return true;
        return null;
      }
    };

    // Use REAL default deps (workspace-init.mjs, pacer.mjs, settings.mjs, bridge-server.mjs, packages/pet-bot/ui/)
    const controller = await registerModule(bus, {
      dataDir: tmp.dir,
      pluginRoot: REPO_ROOT,
      settings: settingsStore,
      hubWindows
    });

    try {
      const bridgeInfoPath = join(tmp.dir, 'pet-bridge.json');
      const workspaceDir = join(tmp.dir, 'pet-workspace');
      assert.equal(existsSync(bridgeInfoPath), true);
      assert.equal(existsSync(join(workspaceDir, 'BOT.md')), true);
      assert.equal(existsSync(join(workspaceDir, 'SOUL.md')), true);
      assert.equal(existsSync(join(workspaceDir, 'STYLE.md')), true);
      assert.equal(existsSync(join(workspaceDir, 'SELF.md')), true);
      assert.equal(existsSync(join(workspaceDir, 'MEMORY.md')), true);
      assert.equal(existsSync(join(workspaceDir, 'LATER.md')), true);
      assert.equal(existsSync(join(workspaceDir, 'WATCH.md')), true);
      assert.equal(existsSync(join(workspaceDir, '.git', 'HEAD')), true);

      const mcpCfg = JSON.parse(readFileSync(join(workspaceDir, '.agents', 'plugins', 'pet', 'mcp_config.json'), 'utf8'));
      const hooksCfg = JSON.parse(readFileSync(join(workspaceDir, '.agents', 'hooks.json'), 'utf8'));
      assert.equal(mcpCfg.mcpServers.bridge.command, 'node');
      assert.equal(hooksCfg['pet-bot'].enabled, true);

      const { url, token } = controller.bridge;

      // 1. Verify real packages/pet-bot/ui/* HTML routes and JS/CSS assets served live
      for (const [route, marker] of [['/pet', 'pet-canvas'], ['/chat', 'chat-shell'], ['/notify', 'notify-stack']]) {
        const res = await fetch(`${url}${route}`);
        assert.equal(res.status, 200, `Expected 200 for ${route}`);
        assert.match(res.headers.get('content-type') || '', /text\/html/);
        const html = await res.text();
        assert.ok(html.includes(marker), `${route} should include ${marker}`);
      }
      for (const [asset, mime] of [
        ['shared.css', /text\/css/],
        ['pet-3d.js', /text\/javascript/],
        ['chat.js', /text\/javascript/],
        ['notify.js', /text\/javascript/]
      ]) {
        const res = await fetch(`${url}/assets/${asset}`);
        assert.equal(res.status, 200, `Expected 200 for /assets/${asset}`);
        assert.match(res.headers.get('content-type') || '', mime);
        const text = await res.text();
        assert.ok(text.length > 500, `/assets/${asset} should serve real UI code`);
      }

      // 2. Open live SSE stream to verify broadcasts from real MCP and Hook processes
      const sse = await openSseStream(`${url}/api/events?token=${token}`);
      try {
        const initEv = await sse.waitFor(e => e.event === 'state');
        assert.equal(initEv.data.ok, true);

        // 3. Run REAL mcp-server.mjs child process using exact args generated by workspace-init.mjs
        const mcpRequests = [
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
          { jsonrpc: '2.0', method: 'notifications/initialized' },
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
          { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'windows_list', arguments: {} } },
          { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'pet_emote', arguments: { mood: 'working', bubble: 'Live E2E' } } },
          { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'pet_notify', arguments: { title: 'E2E Alert', body: 'All wired', host: 'local', severity: 'success' } } },
          { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'pet_memory_update', arguments: { action: 'append', section: 'Projects', text: 'Verified live pet-bot E2E' } } },
          { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'pet_later_add', arguments: { text: 'Ship pet-bot release', due: '2026-12-12', host: 'local' } } },
          { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'conversation_send', arguments: { cascadeId: 'conv-e2e', text: 'Continue E2E' } } }
        ];
        const mcpRun = await new Promise((resolveRun, rejectRun) => {
          const child = spawn(process.execPath, mcpCfg.mcpServers.bridge.args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true
          });
          let stdout = '';
          let stderr = '';
          child.stdout.setEncoding('utf8');
          child.stderr.setEncoding('utf8');
          child.stdout.on('data', d => { stdout += d; });
          child.stderr.on('data', d => { stderr += d; });
          child.on('error', rejectRun);
          child.on('close', code => resolveRun({ code, stdout, stderr }));
          child.stdin.end(`${mcpRequests.map(r => JSON.stringify(r)).join('\n')}\n`);
        });
        assert.equal(mcpRun.code, 0, `mcp-server exited ${mcpRun.code}: ${mcpRun.stderr}`);
        const mcpReplies = new Map(
          mcpRun.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
            const msg = JSON.parse(line);
            return [msg.id, msg];
          })
        );
        assert.equal(mcpReplies.get(1)?.result?.serverInfo?.name, 'pet-bridge');
        assert.equal(mcpReplies.get(2)?.result?.tools?.length, 11);
        const winListPayload = JSON.parse(mcpReplies.get(3).result.content[0].text);
        assert.equal(winListPayload.ok, true);
        assert.equal(winListPayload.windows[0].conversations[0].cascadeId, 'conv-e2e');
        assert.equal(mcpReplies.get(4).result.isError, false);
        assert.equal(mcpReplies.get(5).result.isError, false);
        assert.equal(mcpReplies.get(6).result.isError, false);
        assert.equal(mcpReplies.get(7).result.isError, false);
        assert.equal(mcpReplies.get(8).result.isError, false);
        assert.ok(sentMessages.some(expr => expr.includes('Continue E2E')));

        // Confirm real SSE & disk side effects from live MCP calls
        const emoteEv = await sse.waitFor(e => e.event === 'emote' && e.data?.bubble === 'Live E2E');
        assert.equal(emoteEv.data.mood, 'working');
        const notifyEv = await sse.waitFor(e => e.event === 'notify' && e.data?.title === 'E2E Alert');
        assert.equal(notifyEv.data.body, 'All wired');
        assert.ok(readFileSync(join(workspaceDir, 'MEMORY.md'), 'utf8').includes('Verified live pet-bot E2E'));
        assert.ok(readFileSync(join(workspaceDir, 'LATER.md'), 'utf8').includes('Ship pet-bot release'));

        // 4. Send real pet chat via bridge HTTP API -> writes chat.jsonl + persists pet-state.json
        const chatRes = await fetch(`${url}/api/pet/chat`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'Hello real pet' })
        });
        assert.equal(chatRes.status, 200);
        const chatJson = await chatRes.json();
        assert.equal(chatJson.ok, true);
        assert.equal(chatJson.cascadeId, 'pet-conv-e2e');

        // 5. Run REAL hook-runner.mjs child processes against live bridge-server.mjs
        const runLiveHook = payload => new Promise((resolveRun, rejectRun) => {
          const child = spawn(process.execPath, [join(HERE, 'hook-runner.mjs'), bridgeInfoPath, workspaceDir], {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true
          });
          let stdout = '';
          let stderr = '';
          child.stdout.setEncoding('utf8');
          child.stderr.setEncoding('utf8');
          child.stdout.on('data', d => { stdout += d; });
          child.stderr.on('data', d => { stderr += d; });
          child.on('error', rejectRun);
          child.on('close', code => resolveRun({ code, stdout, stderr, json: stdout.trim() ? JSON.parse(stdout.trim()) : {} }));
          child.stdin.end(JSON.stringify(payload));
        });

        const startHook = await runLiveHook({ hookEventName: 'SessionStart' });
        assert.equal(startHook.code, 0);
        assert.match(startHook.json.injectSteps[0].systemMessage.systemMessage, /Open LATER items: 1\./);

        const preInvHook = await runLiveHook({ hookEventName: 'PreInvocation', invocationNum: 0 });
        assert.equal(preInvHook.code, 0);
        assert.match(preInvHook.json.injectSteps[0].systemMessage.systemMessage, /Integrated Verification/);

        const allowMcpHook = await runLiveHook({ hookEventName: 'PreToolUse', toolCall: { name: 'mcp_pet_bridge_pet_emote', args: { mood: 'happy' } } });
        assert.equal(allowMcpHook.json.decision, 'allow');

        const blockProtectedWrite = await runLiveHook({
          hookEventName: 'PreToolUse',
          toolCall: { name: 'write_file', args: { Path: join(workspaceDir, '.agents', 'hooks.json') } }
        });
        assert.deepEqual(blockProtectedWrite.json, {});

        const stopHook = await runLiveHook({
          hookEventName: 'Stop',
          conversationId: 'pet-conv-e2e',
          terminationReason: 'completed',
          transcriptPath: '',
          error: ''
        });
        assert.equal(stopHook.code, 0);
        assert.deepEqual(stopHook.json, {});

        const replyEv = await sse.waitFor(e => e.event === 'chat' && e.data?.role === 'assistant');
        assert.equal(replyEv.data.text, 'Real E2E reply from companion!');

        // 6. Confirm final GET /api/state reflects everything persisted across real modules
        const finalState = await (await fetch(`${url}/api/state`, { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.equal(finalState.ok, true);
        assert.equal(finalState.pet.name, '旺财');
        assert.ok(finalState.pet.profile.soul.includes('不可动摇的底线'));
        assert.ok(finalState.pet.profile.self.includes('Now:'));
        assert.ok(finalState.pet.memory.includes('Verified live pet-bot E2E'));
        assert.equal(finalState.pet.laterItems.length, 1);
        assert.ok(finalState.notifications.some(n => n.title === 'E2E Alert'));
        assert.ok(finalState.chat.some(m => m.role === 'user' && m.text === 'Hello real pet'));
        assert.ok(finalState.chat.some(m => m.role === 'assistant' && m.text === 'Real E2E reply from companion!'));
      } finally {
        sse.close();
      }

      // 7. Unload cleans up live bridge and deletes pet-bridge.json
      await bus.unload('pet-bot');
      assert.equal(controller.bridge, null);
      assert.equal(existsSync(bridgeInfoPath), false);
    } finally {
      await controller.dispose();
    }
  } finally {
    tmp.clean();
  }
});

test('createConversation prefers official ConversationService for project binding and repairs detached pet conversations', async () => {
  const tmp = makeTempDir('agy-pet-bind-');
  try {
    const bus = createHookBus();
    const settingsStore = {
      data: { petBotEnabled: true, petVisible: true, petAllowAllOps: true, petModel: 'flash' },
      get() { return { ...this.data }; },
      set(patch) { Object.assign(this.data, patch); return this.get(); }
    };
    // Seed a detached petCascadeId (simulating older startCascade conversation with empty metadata.projectId)
    writeFileSync(join(tmp.dir, 'pet-state.json'), JSON.stringify({
      petCascadeId: 'detached-old-cid',
      petProjectId: 'proj-pet-bound',
      workspaceDir: join(tmp.dir, 'pet-workspace')
    }), 'utf8');

    const csCalls = [];
    const evalCalls = [];
    const hubWindows = {
      list() {
        return [
          { targetId: 'win-local', sshHost: '', sshKind: '', origin: 'http://127.0.0.1:9222' },
          { targetId: 'win-ssh', sshHost: 'gpu-box', sshKind: 'ssh', origin: 'http://127.0.0.1:9222' }
        ];
      },
      async evalIn(targetId, expression) {
        evalCalls.push({ targetId, expression });
        if (expression.includes('petListConversations')) {
          return { ok: true, activeCascadeId: '', projects: [], conversations: [] };
        }
        if (expression.includes('petCreateProject')) {
          return { ok: true, projectId: 'proj-pet-bound', reused: true };
        }
        if (expression.includes('petCreateConversation')) {
          return { ok: true, cascadeId: 'ssh-conv-1', projectId: 'proj-remote', sent: true };
        }
        if (expression.includes('petReadTrajectory')) {
          return { ok: true, cascadeId: 'bound-new-cid', totalSteps: 2, running: false, waiting: false, finalReply: 'Bound reply!', messages: [] };
        }
        return { ok: true };
      }
    };

    const conversationService = {
      available: () => true,
      async call(method, body) {
        csCalls.push({ method, body });
        if (method === 'GetConversation') {
          return { conversation: { id: body.conversationId, metadata: { projectId: '' } } };
        }
        if (method === 'CreateConversation') {
          return {
            conversation: {
              id: 'bound-new-cid',
              metadata: { projectId: body.projectId || '', tags: body.tags || [] },
              annotations: { title: body.title || '' }
            }
          };
        }
        throw new Error(`unexpected method ${method}`);
      }
    };

    const controller = await registerModule(bus, {
      dataDir: tmp.dir,
      pluginRoot: REPO_ROOT,
      settings: settingsStore,
      hubWindows,
      conversationService
    });

    try {
      // 1. handlePetChat detects detached-old-cid has empty projectId and recreates via ConversationService with projectId bound
      const chatRes = await controller.handlePetChat({ text: 'Check project binding' });
      assert.equal(chatRes.ok, true);
      assert.equal(chatRes.cascadeId, 'bound-new-cid');

      const getCall = csCalls.find(c => c.method === 'GetConversation');
      assert.equal(getCall?.body?.conversationId, 'detached-old-cid');
      const createCall = csCalls.find(c => c.method === 'CreateConversation');
      assert.equal(createCall?.body?.projectId, 'proj-pet-bound');
      assert.deepEqual(createCall?.body?.tags, ['pet-bot']);
      assert.deepEqual(createCall?.body?.prompt, [{ text: 'Check project binding' }]);
      assert.equal(evalCalls.some(c => c.expression.includes('petSendMessage')), false);
      assert.equal(evalCalls.some(c => c.targetId === 'win-local' && c.expression.includes('petCreateConversation')), false);

      // 2. Remote SSH window still routes through hubWindows.evalIn (not local ConversationService)
      const beforeCsCount = csCalls.length;
      const sshRes = await controller.createConversation({
        host: 'gpu-box',
        projectId: 'proj-remote',
        title: 'Remote task',
        prompt: 'Run train'
      });
      assert.equal(sshRes.ok, true);
      assert.equal(sshRes.cascadeId, 'ssh-conv-1');
      assert.equal(csCalls.length, beforeCsCount);
      assert.ok(evalCalls.some(c => c.targetId === 'win-ssh' && c.expression.includes('petCreateConversation')));
    } finally {
      await controller.dispose();
    }
  } finally {
    tmp.clean();
  }
});

test('service auto-launches installed desktop shell once, skips when shellConnected or pet-shell.pid is live', async () => {
  const tmp = makeTempDir('agy-pet-autolaunch-');
  try {
    const binDir = join(tmp.dir, 'bin');
    mkdirSync(binDir, { recursive: true });
    const fakeExe = join(binDir, process.platform === 'win32' ? 'agy-pet-shell.exe' : 'agy-pet-shell');
    writeFileSync(fakeExe, 'stub', 'utf8');

    assert.equal(resolveDesktopShellBinary({ dataDir: tmp.dir, platform: process.platform, envBin: '' }), fakeExe);
    const macAppBin = join(tmp.dir, 'bin', 'AgyPetShell.app', 'Contents', 'MacOS', 'agy-pet-shell');
    mkdirSync(dirname(macAppBin), { recursive: true });
    writeFileSync(macAppBin, 'stub', 'utf8');
    assert.equal(resolveDesktopShellBinary({ dataDir: tmp.dir, platform: 'darwin', envBin: '' }), macAppBin);

    const bus = createHookBus();
    const settingsStore = createSettingsStore(tmp.dir);
    settingsStore.set({ petBotEnabled: true, petVisible: true });
    const mocks = makeMockCoreDeps();
    const launched = [];

    const controller = await createPetBotController({
      bus,
      ctx: {
        dataDir: tmp.dir,
        pluginRoot: REPO_ROOT,
        settings: settingsStore,
        shellLaunchDelayMs: 40,
        shellBinaryPath: ''
      },
      deps: {
        ...mocks,
        launchDesktopShell: async (args) => {
          launched.push(args);
          return { ok: true, launched: true, pid: 43210, binPath: args.binPath };
        }
      },
      pollIntervalMs: 0
    });

    try {
      const expectedBin = process.platform === 'darwin' ? macAppBin : fakeExe;
      const status = controller.getStatus();
      assert.equal(status.shellInstalled, true);
      assert.equal(status.shellBinaryPath, expectedBin);

      // Wait past 40ms settle timer -> auto-launch fires once with --bridge-file & --parent-pid metadata
      await new Promise(r => setTimeout(r, 140));
      assert.equal(launched.length, 1);
      assert.equal(launched[0].binPath, expectedBin);
      assert.equal(launched[0].bridgeInfoPath, join(tmp.dir, 'pet-bridge.json'));
      assert.equal(launched[0].parentPid, process.pid);

      // Cooldown prevents duplicate automatic launch immediately after
      const second = await controller.ensureDesktopShell();
      assert.equal(second.skipped, 'cooldown');
      assert.equal(launched.length, 1);

      // When native shell connects over SSE, even force launch skips cleanly
      const shellSse = await openSseStream(`${status.url}/api/events?client=shell&token=${encodeURIComponent(status.token)}`, {
        'X-Pet-Shell': '1'
      });
      try {
        await shellSse.waitFor(ev => ev.event === 'state');
        const whileConnected = await controller.ensureDesktopShell({ force: true });
        assert.equal(whileConnected.alreadyConnected, true);
        assert.equal(launched.length, 1);
      } finally {
        shellSse.close();
      }
      for (let i = 0; i < 20 && controller.getStatus().shellConnected; i++) {
        await new Promise(r => setTimeout(r, 15));
      }
      assert.equal(controller.getStatus().shellConnected, false);

      // Live pet-shell.pid also blocks duplicate spawn
      const pidFile = join(tmp.dir, 'pet-shell.pid');
      // Spawn a tiny short-lived child process whose real PID != process.pid
      const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { stdio: 'ignore' });
      try {
        writeFileSync(pidFile, `${sleeper.pid}\n`, 'utf8');
        assert.equal(readLiveShellPid(tmp.dir), sleeper.pid);
        const whilePidAlive = await controller.ensureDesktopShell({ force: true });
        assert.equal(whilePidAlive.alreadyRunning, true);
        assert.equal(whilePidAlive.pid, sleeper.pid);
        assert.equal(launched.length, 1);
      } finally {
        try { sleeper.kill(); } catch {}
      }
    } finally {
      await controller.dispose();
    }
  } finally {
    tmp.clean();
  }
});

test('pet-bot strips [next-button:...] tags end-to-end and never prematurely settles on tool-call progress chatter', async () => {
  assert.equal(
    stripReplySuggestions('来啦来啦！蹲桌角帮你盯摊呢 🐶\n\n[next-button:巡检一下所有窗口] [next-button:帮我记个待办]'),
    '来啦来啦！蹲桌角帮你盯摊呢 🐶'
  );
  assert.equal(
    stripReplySuggestions('处理中 [next-button:半截未闭合'),
    '处理中'
  );

  const tmp = makeTempDir('agy-pet-regress-');
  try {
    const bus = createHookBus();
    const settingsStore = createSettingsStore(tmp.dir);
    settingsStore.set({ petBotEnabled: true, petVisible: true, petNotifyMode: 'card', petAllowAllOps: true });
    const mocks = makeMockCoreDeps();

    // Seed an existing conversation with 1 completed turn (2 steps) and legacy [next-button:...] in chat history.
    mocks.memState.chat.push({
      id: 'old-1',
      role: 'assistant',
      text: '旧消息正文\n\n[next-button:旧建议1] [next-button:旧建议2]',
      ts: 1000
    });
    writeFileSync(join(tmp.dir, 'pet-state.json'), JSON.stringify({
      petCascadeId: 'cid-multi',
      petProjectId: 'proj-multi',
      workspaceDir: join(tmp.dir, 'pet-workspace')
    }), 'utf8');

    let trajPhase = 'before_send';
    const hubWindows = {
      list: () => [{ targetId: 'win-local', sshHost: '', sshKind: '', origin: 'http://127.0.0.1:9222' }],
      evalIn: async (_targetId, expression) => {
        if (expression.includes('petListConversations')) {
          return { ok: true, activeCascadeId: '', projects: [], conversations: [] };
        }
        if (expression.includes('petSendMessage')) {
          trajPhase = 'tool_chatter_flicker';
          return { ok: true, cascadeId: 'cid-multi' };
        }
        if (expression.includes('petReadTrajectory')) {
          if (trajPhase === 'before_send') {
            return {
              ok: true,
              cascadeId: 'cid-multi',
              totalSteps: 2,
              running: false,
              finalReply: '上一轮旧回复',
              terminalReply: '上一轮旧回复',
              messages: [
                { role: 'user', stepIndex: 0, text: '上一轮提问' },
                { role: 'assistant', stepIndex: 1, text: '上一轮旧回复', toolCalls: 0 }
              ]
            };
          }
          if (trajPhase === 'tool_chatter_flicker') {
            // Simulates running=false flicker while an intermediate tool-calling plannerResponse exists.
            return {
              ok: true,
              cascadeId: 'cid-multi',
              totalSteps: 4,
              running: false,
              finalReply: '我先查看当前窗口状态。',
              terminalReply: '',
              messages: [
                { role: 'user', stepIndex: 0, text: '上一轮提问' },
                { role: 'assistant', stepIndex: 1, text: '上一轮旧回复', toolCalls: 0 },
                { role: 'user', stepIndex: 2, text: '帮我查查窗口' },
                { role: 'assistant', stepIndex: 3, text: '我先查看当前窗口状态。', toolCalls: 1 }
              ]
            };
          }
          return {
            ok: true,
            cascadeId: 'cid-multi',
            totalSteps: 6,
            running: false,
            finalReply: '查完啦，本机一切正常！\n\n[next-button:切到窗口] [next-button:记个提醒]',
            terminalReply: '查完啦，本机一切正常！\n\n[next-button:切到窗口] [next-button:记个提醒]',
            messages: [
              { role: 'user', stepIndex: 0, text: '上一轮提问' },
              { role: 'assistant', stepIndex: 1, text: '上一轮旧回复', toolCalls: 0 },
              { role: 'user', stepIndex: 2, text: '帮我查查窗口' },
              { role: 'assistant', stepIndex: 3, text: '我先查看当前窗口状态。', toolCalls: 1 },
              { role: 'assistant', stepIndex: 5, text: '查完啦，本机一切正常！\n\n[next-button:切到窗口] [next-button:记个提醒]', toolCalls: 0 }
            ]
          };
        }
        return { ok: true };
      }
    };

    const controller = await createPetBotController({
      bus,
      ctx: {
        dataDir: tmp.dir,
        pluginRoot: REPO_ROOT,
        settings: settingsStore,
        hubWindows,
        autoLaunchShell: false
      },
      deps: mocks,
      pollIntervalMs: 0
    });

    try {
      // Historical chat read strips legacy [next-button:...] markers automatically.
      const initState = controller.buildStatePayload();
      assert.equal(initState.chat[0].text, '旧消息正文');

      // Send Turn 2; poller sees toolCalls:1 with running=false flicker at 1.2s and MUST NOT settle prematurely.
      await controller.handlePetChat({ text: '帮我查查窗口' });
      await new Promise(r => setTimeout(r, 1450));
      assert.equal(controller.getStatus().busy, true, 'Poller must wait past tool-call progress chatter');
      assert.equal(mocks.memState.chat.some(m => m.text.includes('我先查看')), false);

      // Now turn finishes and Stop hook delivers clean final reply with [next-button:...] stripped.
      trajPhase = 'final_done';
      const stopRes = await controller.handlePetHookStop({
        conversationId: 'cid-multi',
        terminationReason: 'NO_TOOL_CALL'
      });
      assert.equal(stopRes.replied, true);
      assert.equal(controller.getStatus().busy, false);
      const latestBotMsg = mocks.memState.chat.at(-1);
      assert.equal(latestBotMsg.role, 'assistant');
      assert.equal(latestBotMsg.text, '查完啦，本机一切正常！');
      assert.equal(latestBotMsg.text.includes('[next-button:'), false);
      assert.equal(controller.buildStatePayload().pet.bubble.includes('[next-button:'), false);
    } finally {
      await controller.dispose();
    }
  } finally {
    tmp.clean();
  }
});
