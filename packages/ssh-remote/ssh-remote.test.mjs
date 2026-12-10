import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SSH_REMOTE_DEFAULTS, SSH_REMOTE_KEYS } from './settings.mjs';

test('ssh-remote package is installed by default and owns native-ssh-tabs.js', () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, 'module.json'), 'utf8'));
  assert.equal(manifest.id, 'ssh-remote');
  assert.equal(manifest.defaultInstalled, true);
  assert.equal(existsSync(join(import.meta.dirname, 'native-ssh-tabs.js')), true);
  assert.equal(existsSync(join(import.meta.dirname, 'window-relay.mjs')), true);
  assert.equal(SSH_REMOTE_DEFAULTS.sshServerTabs, true);
  assert.equal(SSH_REMOTE_DEFAULTS.sshCommandPaste, true);
  assert.deepEqual(SSH_REMOTE_KEYS, ['sshServerTabs', 'sshCommandPaste']);
});

test('server strip ends before the Windows caption buttons instead of padding over them (#98)', () => {
  const source = readFileSync(join(import.meta.dirname, 'native-ssh-tabs.js'), 'utf8');
  assert.match(source, /\.agy-ssh-strip:not\(\[data-mac="true"\]\) \{ right: max\(138px,/);
  assert.doesNotMatch(source, /padding: 0 calc\(100vw - env\(titlebar-area/);
});

test('add-server form requests skip the paste switch, and an unsafe jump host is refused before ssh runs', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { registerModule } = await import('./service.mjs');
  const handlers = new Map();
  const bus = { registerRpc: (_module, names, handler) => { for (const name of names instanceof Set ? names : [names]) handlers.set(name, handler); }, on() {}, onUnload() {} };
  const dataDir = mkdtempSync(join(tmpdir(), 'agy-ssh-service-'));
  try {
    await registerModule(bus, {
      pluginRoot: join(import.meta.dirname, '..', '..'),
      dataDir,
      home: dataDir,
      settings: { get: () => ({ sshCommandPaste: false }) },
      hubWindows: { list: () => [] }
    });
    const rpcCtx = { sshKind: 'local', resolveHost: async () => '' };
    const key = { alias: 'gpu', host: '10.0.0.9', user: 'root', port: 22, password: 'pw' };
    // Pasted commands stay switched off; the explicit form does not depend on that setting.
    await assert.rejects(() => handlers.get('ssh.installKey')(key, rpcCtx), /SSH 命令识别已关闭/);
    await assert.rejects(() => handlers.get('ssh.saveConfigHost')({ alias: 'gpu', host: '10.0.0.9' }, rpcCtx), /SSH 命令识别已关闭/);
    // A server window cannot rewrite where this computer's ssh connections go.
    await assert.rejects(() => handlers.get('ssh.saveConfigHost')({ alias: 'gpu', host: '10.0.0.9', source: 'form' }, { sshKind: 'ssh', resolveHost: async () => 'other' }), /只能在本机窗口/);
    // The jump host goes into ssh's arguments, so it is validated first; nothing is run or saved here.
    await assert.rejects(() => handlers.get('ssh.installKey')({ ...key, source: 'form', proxyJump: 'jump -oProxyCommand=evil' }, rpcCtx), /无效的 ProxyJump/);
    assert.equal(existsSync(join(dataDir, '.ssh')), false);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('sshSkills.sync starts in the background immediately, exposes active job in sshTabs.list, and broadcasts single-toast completion and errors', async () => {
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { registerModule } = await import('./service.mjs');
  const handlers = new Map();
  const bus = {
    registerRpc: (_module, names, handler) => {
      for (const name of names instanceof Set ? names : [names]) handlers.set(name, handler);
    },
    on() {},
    onUnload() {}
  };
  const root = mkdtempSync(join(tmpdir(), 'agy-bg-skill-sync-'));
  try {
    mkdirSync(join(root, '.ssh'), { recursive: true });
    writeFileSync(join(root, '.ssh', 'config'), 'Host slow-vps\n  HostName 10.0.0.8\n  User root\n');

    let activeTransfer = null;
    const mockSkillSync = {
      status: async () => ({ skills: [{ name: 'demo-skill', state: 'missing', sizeBytes: 4096 }], remoteCount: 0 }),
      start(_host, names, { onProgress } = {}) {
        if (!names.length) throw new Error('没有可同步的 skill');
        activeTransfer = { ...Promise.withResolvers(), onProgress };
        return { chosen: names, totalBytes: 4096, totalCount: names.length, promise: activeTransfer.promise };
      }
    };

    const evals = [];
    await registerModule(bus, {
      pluginRoot: join(import.meta.dirname, '..', '..'),
      dataDir: root,
      home: root,
      skillSync: mockSkillSync,
      settings: { get: () => ({ sshCommandPaste: true, sshServerTabs: true }) },
      hubWindows: {
        list: () => [
          { targetId: 'win-local', sshHost: '', sshKind: 'local' },
          { targetId: 'win-remote', sshHost: 'slow-vps', sshKind: 'ssh' }
        ],
        evalIn: async (targetId, expr) => { evals.push({ targetId, expr }); }
      }
    });

    const rpcCtx = { sshKind: 'local', resolveHost: async () => '', clientId: 'win-local' };
    const started = await handlers.get('sshSkills.')({ method: 'sshSkills.sync', host: 'slow-vps', names: ['demo-skill'] }, rpcCtx);
    assert.equal(started.ok, true);
    assert.equal(started.background, true);
    assert.equal(started.job.host, 'slow-vps');
    assert.equal(started.job.totalCount, 1);
    assert.equal(started.job.totalBytes, 4096);

    // Duplicate click while running returns the active job instead of spawning a second conflicting sync.
    const dup = await handlers.get('sshSkills.')({ method: 'sshSkills.sync', host: 'slow-vps', names: ['demo-skill'] }, rpcCtx);
    assert.equal(dup.alreadyRunning, true);

    // Progress ticks update the active job returned by sshTabs.list and sshSkills.status.
    activeTransfer.onProgress({ phase: 'uploading', uploadedBytes: 2048 });
    const tabList = await handlers.get('sshTabs.')({ method: 'sshTabs.list' }, rpcCtx);
    assert.equal(tabList.skillSyncs.length, 1);
    assert.equal(tabList.skillSyncs[0].phase, 'uploading');
    assert.equal(tabList.skillSyncs[0].uploadedBytes, 2048);
    const st = await handlers.get('sshSkills.')({ method: 'sshSkills.status', host: 'slow-vps' }, rpcCtx);
    assert.equal(st.syncing?.uploadedBytes, 2048);

    // Finish successfully: both windows receive done, only the local window shows the toast.
    activeTransfer.resolve({ synced: ['demo-skill'], totalBytes: 4096 });
    await new Promise(r => setImmediate(r));
    assert.equal((await handlers.get('sshTabs.')({ method: 'sshTabs.list' }, rpcCtx)).skillSyncs.length, 0);
    const doneBroadcasts = evals.filter(e => e.expr.includes('__agySkillSyncProgress') && e.expr.includes('"phase":"done"'));
    assert.equal(doneBroadcasts.length, 2);
    assert.deepEqual(doneBroadcasts.filter(e => e.expr.includes('"notify":true')).map(e => e.targetId), ['win-local']);

    // Error path: cleans up job and raises a single error toast.
    evals.length = 0;
    await handlers.get('sshSkills.')({ method: 'sshSkills.sync', host: 'slow-vps', names: ['demo-skill'] }, rpcCtx);
    activeTransfer.reject(new Error('SSH 连接超时'));
    await new Promise(r => setImmediate(r));
    const errBroadcasts = evals.filter(e => e.expr.includes('__agySkillSyncProgress') && e.expr.includes('"phase":"error"'));
    assert.equal(errBroadcasts.length, 2);
    assert.equal(errBroadcasts.filter(e => e.expr.includes('"notify":true')).length, 1);
    assert.ok(errBroadcasts[0].expr.includes('SSH 连接超时'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
