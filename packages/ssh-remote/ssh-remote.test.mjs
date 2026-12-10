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

test('native-ssh-tabs distinguishes Max-only, server-only, both, and up-to-date states in badge and upgrade card', async () => {
  const vm = await import('node:vm');
  const source = readFileSync(join(import.meta.dirname, 'native-ssh-tabs.js'), 'utf8');

  function mountWithTab(tab) {
    let rendered = null;
    const requests = [];
    const notices = [];
    const effects = [];
    const hookState = new Map();
    const R = {
      Fragment: Symbol.for('react.fragment'),
      createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat() }; },
      useState(init) {
        const key = hookState.get('__cur__') + ':' + hookState.get('__idx__');
        hookState.set('__idx__', hookState.get('__idx__') + 1);
        if (!hookState.has(key)) hookState.set(key, typeof init === 'function' ? init() : init);
        return [hookState.get(key), next => hookState.set(key, typeof next === 'function' ? next(hookState.get(key)) : next)];
      },
      useEffect(fn) { effects.push(fn); },
      useRef: v => ({ current: v }),
      useMemo: fn => fn(),
      useCallback: fn => fn
    };
    const renderNode = (node, path = 'r') => {
      if (node == null || typeof node === 'boolean') return null;
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map((c, i) => renderNode(c, `${path}.${i}`)).filter(x => x !== null);
      if (typeof node.type === 'function') {
        hookState.set('__cur__', `${path}:${node.type.name}`);
        hookState.set('__idx__', 0);
        return renderNode(node.type({ ...(node.props || {}), children: node.children }), `${path}>${node.type.name}`);
      }
      return { tag: node.type, props: node.props || {}, children: renderNode(node.children, path) };
    };
    const findAll = (tree, pred, out = []) => {
      if (!tree || typeof tree === 'string') return out;
      if (Array.isArray(tree)) { for (const c of tree) findAll(c, pred, out); return out; }
      if (pred(tree)) out.push(tree);
      findAll(tree.children, pred, out);
      return out;
    };
    const textOf = tree => {
      if (!tree) return '';
      if (typeof tree === 'string') return tree;
      if (Array.isArray(tree)) return tree.map(textOf).join('');
      return textOf(tree.children);
    };

    const listeners = new Map();
    const doc = {
      title: 'Antigravity',
      head: { appendChild() {} },
      body: { appendChild() {} },
      documentElement: { attrs: new Set(), hasAttribute(k) { return this.attrs.has(k); }, setAttribute(k) { this.attrs.add(k); }, removeAttribute(k) { this.attrs.delete(k); } },
      createElement: () => ({ isConnected: true, setAttribute() {}, remove() {} }),
      querySelector: () => null
    };
    let rootElement = null;
    const ctx = vm.createContext({
      React: R,
      ReactDOM: {
        createRoot: () => ({ render(el) { rootElement = el; rendered = renderNode(el); }, unmount() {} }),
        createPortal: el => el
      },
      document: doc,
      window: { innerWidth: 1280, innerHeight: 800, addEventListener(k, fn) { listeners.set(k, fn); }, removeEventListener() {} },
      navigator: { userAgent: 'Antigravity/2.39.0' },
      __agyNativeAdapter: { version: '1.4.10' },
      setTimeout, clearTimeout, Promise, Map, Set, Object, Array, Number, String, Boolean, Math, Date, Error, JSON
    });
    vm.runInContext(source, ctx);

    const mod = ctx.__agyCreateSshProjects({
      isMac: true,
      uiText: zh => zh,
      options: () => ({ sshServerTabs: true }),
      notify: msg => notices.push(msg),
      request: async (method, params) => {
        requests.push({ method, params });
        if (method === 'sshTabs.list') return { ok: true, currentHost: '', localOpen: true, localEmail: '', tabs: [tab], availableHosts: [] };
        if (method === 'sshTabs.checkVersion') return { ok: true, host: tab.host, serverVersion: tab.serverVersion, maxVersion: tab.maxVersion, maxEnabled: tab.maxEnabled !== false };
        if (method === 'sshTabs.upgrade') return { ok: true, scope: params.scope, version: '1.4.10' };
        return { ok: true };
      }
    });
    const rerender = () => { rendered = renderNode(rootElement); return rendered; };
    return { mod, rerender, findAll, textOf, requests, notices, effects };
  }

  // 1. Max-only outdated (server 2.39.0 == 2.39.0, Max 1.4.7 -> 1.4.10)
  {
    const m = mountWithTab({ host: 'tencent-vps', open: true, serverVersion: '2.39.0', maxVersion: '1.4.7', maxEnabled: true });
    m.mod.sync({ enabled: true });
    await m.mod.refresh();
    const tree = m.rerender();
    const badge = m.findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-tab-badge')[0];
    assert.ok(badge);
    assert.equal(m.textOf(badge), 'Max 可升级');
    assert.equal(badge.props['data-scope'], 'max');

    const clickEv = () => ({ preventDefault() {}, stopPropagation() {}, currentTarget: { closest: () => null, getBoundingClientRect: () => ({ left: 100, bottom: 36 }) } });
    // Open card by clicking badge
    badge.props.onClick(clickEv());
    const cardTree = m.rerender();
    const card = m.findAll(cardTree, n => n.props?.['data-testid'] === 'agy-ssh-host-card')[0];
    assert.ok(card);
    const cardText = m.textOf(card);
    assert.match(cardText, /tencent-vps 的 Antigravity Max 可升级/);
    assert.match(cardText, /2\.39\.0（已一致）/);
    assert.match(cardText, /1\.4\.7 → 1\.4\.10/);
    assert.match(cardText, /不会重启远端服务/);
    assert.doesNotMatch(cardText, /升级到 2\.39\.0/);
    const primaryBtn = m.findAll(card, n => n.tag === 'button' && n.props?.className === 'agy-ssh-pop-btn')[0];
    assert.equal(m.textOf(primaryBtn), '升级 Max 到 1.4.10');

    // Run effect -> triggers live sshTabs.checkVersion({ host, force: true })
    for (const fn of m.effects.splice(0)) fn();
    await new Promise(r => setTimeout(r, 0));
    assert.ok(m.requests.some(r => r.method === 'sshTabs.checkVersion' && r.params.host === 'tencent-vps' && r.params.force === true));

    // Clicking primary sends scope: 'max' and emits a Max-specific success toast
    primaryBtn.props.onClick();
    await new Promise(r => setTimeout(r, 0));
    assert.ok(m.requests.some(r => r.method === 'sshTabs.upgrade' && r.params.scope === 'max'));
    assert.ok(m.notices.some(n => n.title.includes('Antigravity Max') && n.message.includes('未重启')));
    m.mod.dispose();
  }

  // 2. Server-only outdated (server 2.38.0 -> 2.39.0, Max 1.4.10 == 1.4.10)
  {
    const m = mountWithTab({ host: 'gpu-box', open: true, serverVersion: '2.38.0', maxVersion: '1.4.10', maxEnabled: true });
    m.mod.sync({ enabled: true });
    await m.mod.refresh();
    const tree = m.rerender();
    const badge = m.findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-tab-badge')[0];
    assert.equal(m.textOf(badge), '服务可升级');
    badge.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: { closest: () => null, getBoundingClientRect: () => ({ left: 100, bottom: 36 }) } });
    const card = m.findAll(m.rerender(), n => n.props?.['data-testid'] === 'agy-ssh-host-card')[0];
    assert.match(m.textOf(card), /gpu-box 的 Antigravity 服务可升级/);
    assert.match(m.textOf(card), /1\.4\.10（已一致）/);
    const primaryBtn = m.findAll(card, n => n.tag === 'button' && n.props?.className === 'agy-ssh-pop-btn')[0];
    assert.equal(m.textOf(primaryBtn), '升级 Antigravity 到 2.39.0');
    primaryBtn.props.onClick();
    await new Promise(r => setTimeout(r, 0));
    assert.ok(m.requests.some(r => r.method === 'sshTabs.upgrade' && r.params.scope === 'server'));
    m.mod.dispose();
  }

  // 3. Both outdated -> offers both "仅升级 Max" and "全部升级"
  {
    const m = mountWithTab({ host: 'old-box', open: true, serverVersion: '2.38.0', maxVersion: '1.4.7', maxEnabled: true });
    m.mod.sync({ enabled: true });
    await m.mod.refresh();
    const tree = m.rerender();
    const badge = m.findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-tab-badge')[0];
    assert.equal(m.textOf(badge), '可升级');
    badge.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: { closest: () => null, getBoundingClientRect: () => ({ left: 100, bottom: 36 }) } });
    const card = m.findAll(m.rerender(), n => n.props?.['data-testid'] === 'agy-ssh-host-card')[0];
    const buttons = m.findAll(card, n => n.tag === 'button').map(b => m.textOf(b));
    assert.deepEqual(buttons, ['稍后', '仅升级 Max', '全部升级']);
    m.mod.dispose();
  }

  // 4. Both up to date -> no badge shown
  {
    const m = mountWithTab({ host: 'fresh-box', open: true, serverVersion: '2.39.0', maxVersion: '1.4.10', maxEnabled: true });
    m.mod.sync({ enabled: true });
    await m.mod.refresh();
    const tree = m.rerender();
    assert.equal(m.findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-tab-badge').length, 0);
    m.mod.dispose();
  }
});
