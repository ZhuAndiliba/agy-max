import test, { mock } from 'node:test';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { createHookBus } from '../packages/core/hook-bus.mjs';
import { nativeSource } from '../lib/native-host.mjs';
import { createSettingsStore, DEFAULT_SETTINGS } from '../lib/settings.mjs';
import { ALL_MODULE_IDS, DEFAULT_MODULE_IDS } from '../packages/core/catalog.mjs';
import { collectModuleBundle, encodeModuleBundle, moduleReleaseName, sha256Hex } from '../packages/core/module-bundle.mjs';
import { createModuleRegistry } from '../packages/core/module-registry.mjs';
import { buildAllModuleSeeds } from '../scripts/build-seeds.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG_VERSION = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version;

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), 'agy-mod-arch-'));
  const home = join(root, 'home');
  const dataDir = join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-max');
  mkdirSync(join(home, '.gemini', 'config', 'plugins'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  return { root, home, dataDir, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test('fresh install pre-installs only the 4 core modules and excludes optional module bytes from nativeSource', () => {
  buildAllModuleSeeds(REPO_ROOT);
  const s = makeSandbox();
  try {
    const settingsStore = createSettingsStore(s.dataDir);
    const registry = createModuleRegistry({
      home: s.home,
      pluginRoot: REPO_ROOT,
      dataDir: s.dataDir,
      settingsStore,
      defaultSettings: DEFAULT_SETTINGS,
      version: PKG_VERSION
    });

    assert.deepEqual(registry.activeIds(), DEFAULT_MODULE_IDS);
    for (const optId of ['optics', 'live-burn', 'pet-bot', 'mobile-link', 'proxy']) {
      assert.equal(registry.isActive(optId), false);
      assert.equal(existsSync(join(s.dataDir, 'modules', optId)), false);
    }

    const leanSrc = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: registry.activeIds(),
      modulesCatalog: registry.listModules(),
      resolveModuleDir: id => registry.moduleDir(id)
    });
    assert.equal(leanSrc.includes('function createOptics'), false);
    assert.equal(leanSrc.includes('client script live-burn.js failed'), false);
    assert.equal(leanSrc.includes('client script pet-bot.js failed'), false);
    assert.equal(leanSrc.includes('client script mobile-link.js failed'), false);
    assert.equal(leanSrc.includes('globalThis.__agyCreateSshProjects ='), true);
    assert.equal(leanSrc.includes('function installSshCommandPaste'), true);
    assert.equal(leanSrc.includes('__agyInlineImages'), true);
    assert.equal(leanSrc.includes('__agyCreateAuxFileTree'), true);

    const leanHash = leanSrc.match(/__agyNativeBuildHash="([0-9a-f]+)"/)?.[1];
    const withOpticsSrc = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: [...registry.activeIds(), 'optics'],
      resolveModuleDir: id => registry.moduleDir(id)
    });
    const opticsHash = withOpticsSrc.match(/__agyNativeBuildHash="([0-9a-f]+)"/)?.[1];
    assert.notEqual(leanHash, opticsHash);
    assert.equal(withOpticsSrc.includes('function createOptics'), true);
  } finally {
    s.clean();
  }
});

test('online SHA-256 verified module download, offline seed fallback, and data-preserving vs purge uninstall', async () => {
  const s = makeSandbox();
  try {
    const settingsStore = createSettingsStore(s.dataDir);
    const opticsBundle = collectModuleBundle(join(REPO_ROOT, 'packages', 'optics'), PKG_VERSION, { repoRoot: REPO_ROOT });
    const opticsGz = encodeModuleBundle(opticsBundle);
    const opticsAsset = moduleReleaseName('optics', PKG_VERSION);
    const opticsSha = sha256Hex(opticsGz);

    let networkMode = 'ok';
    const fetcher = async url => {
      if (networkMode === 'offline') throw new Error('connect ETIMEDOUT');
      if (String(url).endsWith('.sha256')) {
        return { ok: true, text: async () => `${networkMode === 'tampered' ? '0'.repeat(64) : opticsSha}  ${opticsAsset}\n` };
      }
      return {
        ok: true,
        url: 'https://objects.githubusercontent.com/release-asset',
        arrayBuffer: async () => opticsGz
      };
    };

    const changes = [];
    const registry = createModuleRegistry({
      home: s.home,
      pluginRoot: REPO_ROOT,
      dataDir: s.dataDir,
      settingsStore,
      defaultSettings: DEFAULT_SETTINGS,
      version: PKG_VERSION,
      githubUrl: 'https://github.com/wangbingnan136/agy-max',
      fetcher,
      onModulesChanged: evt => { changes.push(`${evt.action}:${evt.id}`); }
    });

    // 1. Online verified install
    const resOnline = await registry.installModule('optics');
    assert.equal(resOnline.delivery, 'online');
    assert.equal(registry.isActive('optics'), true);
    assert.equal(existsSync(join(s.dataDir, 'modules', 'optics', 'prism-optics.js')), true);

    // 2. Offline resilient fallback to local dormant seed (solves no-network proxy bootstrap)
    networkMode = 'offline';
    const resSeed = await registry.installModule('proxy');
    assert.equal(resSeed.delivery, 'seed');
    assert.equal(registry.isActive('proxy'), true);

    // 3. Tampered online checksum is rejected and safely falls back to verified local seed
    await registry.uninstallModule('proxy', { purgeData: true });
    networkMode = 'tampered';
    const resTamperFallback = await registry.installModule('proxy');
    assert.equal(resTamperFallback.delivery, 'seed');
    assert.equal(registry.isActive('proxy'), true);

    // 4. Customize optics settings, then uninstall WITHOUT purge -> settings snapshot preserved & restored on reinstall
    settingsStore.set({ themePalette: 'aurora', userBubbleTint: true, userBubbleColor: '#336699' });
    await registry.uninstallModule('optics', { purgeData: false });
    assert.equal(registry.isActive('optics'), false);
    assert.equal(registry.listModules().find(m => m.id === 'optics').hasSavedData, true);

    settingsStore.set({ themePalette: 'native', userBubbleTint: false });
    await registry.installModule('optics', { preferSeed: true });
    assert.equal(settingsStore.get().themePalette, 'aurora');
    assert.equal(settingsStore.get().userBubbleTint, true);
    assert.equal(settingsStore.get().userBubbleColor, '#336699');

    // 5. Uninstall WITH purgeData: true -> snapshot wiped & settings reset to defaults
    await registry.uninstallModule('optics', { purgeData: true });
    assert.equal(registry.isActive('optics'), false);
    assert.equal(registry.listModules().find(m => m.id === 'optics').hasSavedData, false);
    assert.equal(settingsStore.get().themePalette, 'native');
    assert.equal(settingsStore.get().userBubbleTint, false);
    assert.ok(changes.includes('install:optics'));
    assert.ok(changes.includes('uninstall:optics'));
  } finally {
    s.clean();
  }
});

test('chat-flow reinstall migrates legacy long-paste settings snapshots before validation', async () => {
  const s = makeSandbox();
  try {
    buildAllModuleSeeds(REPO_ROOT);
    const settingsStore = createSettingsStore(s.dataDir);
    const registry = createModuleRegistry({ home: s.home, pluginRoot: REPO_ROOT, dataDir: s.dataDir, settingsStore, defaultSettings: DEFAULT_SETTINGS, version: PKG_VERSION });
    await registry.uninstallModule('chat-flow', { purgeData: false });
    const snapshot = join(s.dataDir, 'module_data', 'chat-flow', 'settings.snapshot.json');
    mkdirSync(join(s.dataDir, 'module_data', 'chat-flow'), { recursive: true });
    writeFileSync(snapshot, JSON.stringify({ longPasteAttach: true, longPasteThreshold: 8000 }));
    await registry.installModule('chat-flow', { preferSeed: true });
    assert.equal(settingsStore.get().longPasteMode, 'attachment');
    assert.equal(settingsStore.get().longPasteThreshold, 4000);
  } finally { s.clean(); }
});

test('Scheme C dev-local directory takes priority and v1.4.x upgrade keeps the optional modules in use', async () => {
  const s = makeSandbox();
  try {
    // Simulate a v1.4.x user who had proxy, multi-account and SSH projects before upgrading
    writeFileSync(join(s.dataDir, 'settings.json'), JSON.stringify({
      enabled: true,
      proxyEnabled: true,
      proxyUrl: 'http://127.0.0.1:7897',
      multiAccount: true
    }));
    writeFileSync(join(s.dataDir, 'accounts.json'), JSON.stringify({
      activeId: 'acc-1',
      accounts: [{ id: 'acc-1', email: 'user@example.com' }]
    }));
    // ssh-projects stores hosts as an id-keyed object, not an array
    mkdirSync(join(s.dataDir, 'ssh-projects'), { recursive: true });
    writeFileSync(join(s.dataDir, 'ssh-projects', 'hosts.json'), JSON.stringify({ format: 1, hosts: { 'host-1': { id: 'host-1' } } }));

    // Place a standalone Dev-Local plugin at ~/.gemini/config/plugins/agy-optics
    const devOpticsDir = join(s.home, '.gemini', 'config', 'plugins', 'agy-optics');
    mkdirSync(devOpticsDir, { recursive: true });
    writeFileSync(join(devOpticsDir, 'module.json'), JSON.stringify({ id: 'optics', version: '1.4.1', clientScripts: ['prism-optics.js'] }));
    writeFileSync(join(devOpticsDir, 'prism-optics.js'), '/* custom-dev-optics-marker */');

    const settingsStore = createSettingsStore(s.dataDir);
    const registry = createModuleRegistry({
      home: s.home,
      pluginRoot: REPO_ROOT,
      dataDir: s.dataDir,
      settingsStore,
      defaultSettings: DEFAULT_SETTINGS,
      version: PKG_VERSION
    });

    const list = registry.listModules();
    const byId = new Map(list.map(m => [m.id, m]));
    assert.equal(byId.get('proxy').active, true);
    assert.equal(byId.has('accounts'), false);
    assert.equal(byId.get('ssh-remote').active, true);
    assert.equal(byId.get('ssh-remote').hasSavedData, true);
    assert.equal(registry.isActive('telemetry'), true);
    assert.equal(byId.get('optics').active, true);
    assert.equal(byId.get('optics').source, 'dev-local');
    assert.equal(byId.get('optics').installedVersion, '1.4.1');
    assert.equal(byId.get('optics').localPath, devOpticsDir);

    const devSrc = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: registry.activeIds(),
      resolveModuleDir: id => registry.moduleDir(id)
    });
    assert.ok(devSrc.includes('custom-dev-optics-marker'));

    // Dev-local directory cannot be deleted by store uninstall
    await assert.rejects(() => registry.uninstallModule('optics'), /本地开发目录挂载/);
    assert.equal(existsSync(join(devOpticsDir, 'prism-optics.js')), true);
  } finally {
    s.clean();
  }
});

test('ModulesCenter UI renders active/inactive cards, dev-local badges, and hides uninstalled settings sections', () => {
  const panelsSrc = readFileSync(join(REPO_ROOT, 'lib', 'native-panels.js'), 'utf8');
  const prismPanelsSrc = readFileSync(join(REPO_ROOT, 'lib', 'prism-panels.js'), 'utf8');
  let stateSlots = [];
  let hookIdx = 0;
  const R = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat() };
    },
    useState(init) {
      const i = hookIdx++;
      if (!(i in stateSlots)) stateSlots[i] = typeof init === 'function' ? init() : init;
      return [stateSlots[i], next => { stateSlots[i] = typeof next === 'function' ? next(stateSlots[i]) : next; }];
    },
    useEffect() {},
    useRef: v => ({ current: v }),
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useSyncExternalStore: (_, get) => get()
  };
  const h = R.createElement;
  const activeSet = new Set(['telemetry', 'chat-flow', 'workspace-nav', 'i18n']);
  const mockCatalog = [
    { id: 'telemetry', active: true, source: 'store', installedVersion: PKG_VERSION, bytes: 51000, displayName: { 'zh-CN': '统计与额度' }, description: { 'zh-CN': '统计说明' } },
    { id: 'optics', active: false, source: 'none', bytes: 0, hasSavedData: true, displayName: { 'zh-CN': '主题' }, description: { 'zh-CN': '主题说明' } },
    { id: 'ssh-remote', active: true, source: 'dev-local', localPath: '/dev/agy-ssh-remote', bytes: 32000, displayName: { 'zh-CN': 'SSH 远端工程' }, description: { 'zh-CN': 'SSH 说明' } }
  ];

  const ctx = vm.createContext({
    React: R,
    document: { head: { append() {} }, createElement: () => ({ dataset: {}, remove() {} }) },
    location: { pathname: '/' },
    Intl,
    __agyDashboard: { dateRange: () => ({ start: 0, end: 1 }), summarizeRequests: () => ({ requests: [], models: [], points: [] }), distributionModels: () => [], subscriptionIdentity: () => ({ family: 'pro', style: 'pro', label: 'Pro' }) },
    Uy: p => h('button', p, p.children),
    UP: p => h('div', { 'data-testid': p['data-testid'] }, p.label, p.rightElement),
    TP: p => h('div', null, p.children),
    VP: p => h('section', null, p.title, p.children),
    XP: p => h('input', p),
    dq: p => h('span', p),
    kT: p => h('div', null, p.children),
    lT: p => h('div', null, p.children),
    mT: p => h('div', null, p.children),
    nT: p => h('div', null, p.children),
    Wz: p => h('div', { 'data-testid': 'modal' }, p.children)
  });
  vm.runInContext(prismPanelsSrc, ctx);
  vm.runInContext(panelsSrc, ctx);

  const panels = ctx.__agyPanels({
    t: s => s,
    version: '1.4.1',
    defaults: DEFAULT_SETTINGS,
    options: () => ({ ...DEFAULT_SETTINGS, enabled: true }),
    hasModuleCenter: true,
    hasModule: id => activeSet.has(id),
    modules: () => mockCatalog,
    loadModules: async () => mockCatalog,
    settingsError: () => '',
    state: () => null,
    dashboard: () => null,
    capabilities: () => ({}),
    subscribe: () => () => {},
    revision: () => 1
  });

  function renderTree(node) {
    if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return String(node || '');
    if (Array.isArray(node)) return node.map(renderTree).join(' ');
    if (typeof node.type === 'function') return renderTree(node.type({ ...(node.props || {}), children: node.children }));
    return [node.props?.['data-testid'] || '', ...(node.children || []).map(renderTree)].join(' ');
  }

  hookIdx = 0; stateSlots = [];
  const modHtml = renderTree(h(panels.ModulesCenter));
  assert.ok(modHtml.includes(`telemetry v${PKG_VERSION}`));
  assert.ok(!modHtml.includes('optics v'));
  assert.ok(modHtml.includes('agy-module-card-optics'));
  assert.ok(modHtml.includes('agy-module-install-optics'));
  assert.ok(modHtml.includes('未加载 (已保留配置)'));
  assert.ok(modHtml.includes('agy-module-dev-ssh-remote'));

  // Default Settings renders full-width Module Bento Grid with zero mixed left-category sidebar and no open drawer
  hookIdx = 0; stateSlots = [];
  const settingsDefaultGrid = renderTree(h(panels.Settings));
  assert.equal(settingsDefaultGrid.includes('agy-settings-cat-optics'), false);
  assert.equal(settingsDefaultGrid.includes('agy-settings-cat-modules'), false);
  assert.equal(settingsDefaultGrid.includes('agy-modules-center'), true);
  assert.equal(settingsDefaultGrid.includes('agy-module-card-telemetry'), true);
  assert.equal(settingsDefaultGrid.includes('agy-module-card-__system__'), true);
  assert.equal(settingsDefaultGrid.includes('agy-module-drawer'), false);

  // Strict 1-to-1 per-module companion drawers (zero cross-module mixing)
  hookIdx = 0; stateSlots = [false, 'updates'];
  const settingsLegacyUpdates = renderTree(h(panels.Settings));
  assert.equal(settingsLegacyUpdates.includes('agy-module-drawer'), true);
  assert.equal(settingsLegacyUpdates.includes('agy-auto-update'), true);
  assert.equal(settingsLegacyUpdates.includes('agy-setting-row-coldStartReopen'), true);

  hookIdx = 0; stateSlots = [false, 'i18n'];
  const settingsI18n = renderTree(h(panels.Settings));
  assert.equal(settingsI18n.includes('agy-setting-row-language'), true);
  assert.equal(settingsI18n.includes('agy-setting-row-compact'), false);
  assert.equal(settingsI18n.includes('agy-setting-row-userBubbleTint'), false);

  hookIdx = 0; stateSlots = [false, 'sidebar'];
  const settingsSidebar = renderTree(h(panels.Settings));
  assert.equal(settingsSidebar.includes('agy-setting-row-sidebarProjectPin'), true);
  assert.equal(settingsSidebar.includes('agy-setting-row-btwSubtree'), false);
  assert.equal(settingsSidebar.includes('agy-setting-row-language'), false);

  hookIdx = 0; stateSlots = [false, 'workspace-nav:files'];
  const settingsWorkspaceFiles = renderTree(h(panels.Settings));
  assert.equal(settingsWorkspaceFiles.includes('agy-setting-row-auxFileTree'), true);
  assert.equal(settingsWorkspaceFiles.includes('agy-setting-row-gitStatusPill'), true);

  hookIdx = 0; stateSlots = [false, 'telemetry'];
  const settingsTelemetry = renderTree(h(panels.Settings));
  assert.equal(settingsTelemetry.includes('agy-setting-row-contextRing'), true);
  assert.equal(settingsTelemetry.includes('agy-auto-update'), false);

  activeSet.add('optics');
  hookIdx = 0; stateSlots = [false, 'optics'];
  const settingsWithOptics = renderTree(h(panels.Settings));
  assert.equal(settingsWithOptics.includes('agy-setting-row-userBubbleTint'), false);
  assert.equal(settingsWithOptics.includes('agy-setting-row-language'), false);
  assert.equal(settingsWithOptics.includes('agy-setting-row-compact'), false);

  assert.equal(settingsWithOptics.includes('agy-theme-aurora'), true);
  assert.equal(settingsWithOptics.includes('agy-theme-custom'), true);
  assert.equal(settingsWithOptics.includes('agy-custom-wallpaper-panel'), true);
  assert.equal(settingsWithOptics.includes('agy-scene-preset-bar'), false); // the drawer is theme cards only
  assert.equal(settingsWithOptics.includes('agy-module-drawer-tabs'), false);

  hookIdx = 0; stateSlots = [false, 'chat-flow'];
  const settingsChatComposer = renderTree(h(panels.Settings));
  assert.equal(settingsChatComposer.includes('agy-setting-row-compact'), true);
  assert.equal(settingsChatComposer.includes('agy-setting-row-queueReorder'), true);
  assert.equal(settingsChatComposer.includes('agy-setting-row-language'), false);

  hookIdx = 0; stateSlots = [false, 'chat-flow:efficiency'];
  const settingsChatEff = renderTree(h(panels.Settings));
  assert.equal(settingsChatEff.includes('agy-setting-row-btwSubtree'), true);
  assert.equal(settingsChatEff.includes('agy-setting-row-stageUpdates'), true);
  assert.equal(settingsChatEff.includes('agy-setting-row-sidebarProjectPin'), false);
});

test('all package manifests, module sources, and build scripts contain zero middle-dot characters (U+00B7)', () => {
  const filesToCheck = [join(REPO_ROOT, 'scripts', 'build-seeds.mjs'), join(REPO_ROOT, 'tests', 'modular-architecture.test.mjs')];
  for (const dirName of ['core', ...ALL_MODULE_IDS]) {
    const pkgDir = join(REPO_ROOT, 'packages', dirName);
    for (const entry of readdirSync(pkgDir)) {
      if (/\.(?:m?js|json)$/.test(entry)) filesToCheck.push(join(pkgDir, entry));
    }
  }
  for (const file of filesToCheck) {
    const content = readFileSync(file, 'utf8');
    assert.equal(content.includes('\u00b7'), false, `Unexpected middle dot in ${file}`);
  }
});

test('all unpacked module bundles load service.mjs cleanly outside repo tree with zero parent-relative imports', async () => {
  buildAllModuleSeeds(REPO_ROOT);
  for (const modId of ALL_MODULE_IDS) {
    const pkgDir = join(REPO_ROOT, 'packages', modId);
    for (const entry of readdirSync(pkgDir)) {
      if (!/\.(?:m?js)$/.test(entry) || /\.test\.m?js$/.test(entry)) continue;
      const src = readFileSync(join(pkgDir, entry), 'utf8');
      assert.equal(/(?:from|import)\s*\(?['"]\.\.\//.test(src), false, `Parent-relative import forbidden in ${modId}/${entry}`);
    }
  }

  const s = makeSandbox();
  try {
    const settingsStore = createSettingsStore(s.dataDir);
    const registry = createModuleRegistry({
      home: s.home,
      pluginRoot: REPO_ROOT,
      dataDir: s.dataDir,
      settingsStore,
      defaultSettings: DEFAULT_SETTINGS,
      version: PKG_VERSION
    });
    for (const optId of ['optics', 'live-burn', 'pet-bot', 'mobile-link', 'proxy']) {
      await registry.installModule(optId, { preferSeed: true });
    }
    const bus = createHookBus();
    const coreCtx = {
      pluginRoot: REPO_ROOT,
      dataDir: s.dataDir,
      appDir: join(s.home, '.gemini', 'antigravity'),
      settings: settingsStore,
      remote: {},
      parseSessionData: () => ({ turns: [], requests: [], executions: [] }),
      marketplaceTranslator: { translate: async items => items },
      triggerRelaunch: () => ({ scheduled: false }),
      isRelaunchPending: () => false
    };
    for (const modId of ALL_MODULE_IDS) {
      const modDir = registry.moduleDir(modId);
      assert.ok(modDir && modDir.startsWith(s.dataDir), `Expected ${modId} unpacked under dataDir, got ${modDir}`);
      const entryPath = join(modDir, 'service.mjs');
      if (existsSync(entryPath)) {
        const mod = await import(pathToFileURL(entryPath).href);
        if (typeof mod.registerModule === 'function') {
          await mod.registerModule(bus, coreCtx);
        }
      }
    }
  } finally {
    s.clean();
  }
});

test('syncIntegrations: true initializes without recursion and toggles SSH MCP + boundary hook cleanly', async () => {
  const s = makeSandbox();
  try {
    const installedDir = join(s.home, '.gemini', 'config', 'plugins', 'agy-max');
    mkdirSync(installedDir, { recursive: true });
    writeFileSync(join(installedDir, 'plugin.json'), JSON.stringify({ id: 'agy-max', version: '1.4.1' }));
    writeFileSync(join(installedDir, 'mcp_config.json'), JSON.stringify({ mcpServers: { stale: { command: 'node' } } }));
    writeFileSync(join(installedDir, 'hooks.json'), JSON.stringify({
      'agy-max-telemetry': { enabled: false },
      'agy-max-ssh-boundary': { enabled: true },
      'agy-max/image-compact': { enabled: true }
    }));

    const settingsStore = createSettingsStore(s.dataDir);
    settingsStore.set({ imageCompactDedupRead: false });
    const registry = createModuleRegistry({
      home: s.home,
      pluginRoot: REPO_ROOT,
      installedPluginDir: installedDir,
      dataDir: s.dataDir,
      settingsStore,
      defaultSettings: DEFAULT_SETTINGS,
      version: PKG_VERSION,
      syncIntegrations: true
    });

    assert.deepEqual(registry.activeIds(), DEFAULT_MODULE_IDS);
    assert.equal(registry.isActive('i18n'), true);
    assert.equal(registry.isActive('ssh-remote'), true);

    const mcpInitial = JSON.parse(readFileSync(join(installedDir, 'mcp_config.json'), 'utf8'));
    const hooksInitial = JSON.parse(readFileSync(join(installedDir, 'hooks.json'), 'utf8'));
    assert.deepEqual(mcpInitial, { mcpServers: {} });
    assert.equal('agy-max-ssh-boundary' in hooksInitial, false);
    assert.equal(hooksInitial['agy-max/image-compact'].enabled, false);
    settingsStore.set({ imageCompact: false, imageCompactDedupRead: true });
    registry.syncIntegrations();
    assert.equal(JSON.parse(readFileSync(join(installedDir, 'hooks.json'), 'utf8'))['agy-max/image-compact'].enabled, true);

    await registry.uninstallModule('ssh-remote');
    assert.equal(registry.isActive('ssh-remote'), false);
    await registry.installModule('ssh-remote', { preferSeed: true });
    assert.equal(registry.isActive('ssh-remote'), true);
    assert.deepEqual(JSON.parse(readFileSync(join(installedDir, 'mcp_config.json'), 'utf8')), { mcpServers: {} });
  } finally {
    s.clean();
  }
});

test('concurrent installs keep both modules, online modules refresh on core upgrade, purge clears keychain secrets, saved SSH data keeps the boundary on', async () => {
  const s = makeSandbox();
  try {
    const installedDir = join(s.home, '.gemini', 'config', 'plugins', 'agy-max');
    mkdirSync(installedDir, { recursive: true });
    writeFileSync(join(installedDir, 'plugin.json'), '{}');
    writeFileSync(join(installedDir, 'mcp_config.json'), JSON.stringify({ mcpServers: {} }));
    writeFileSync(join(installedDir, 'hooks.json'), JSON.stringify({ 'agy-max-ssh-boundary': { enabled: false } }));
    const assets = Object.fromEntries(['proxy', 'optics'].map(id => {
      // Stand-in for the module as published for core 1.4.0, before its coreRange was raised.
      const srcDir = join(s.root, 'published', id);
      fs.cpSync(join(REPO_ROOT, 'packages', id), srcDir, { recursive: true });
      const manifest = JSON.parse(readFileSync(join(srcDir, 'module.json'), 'utf8'));
      writeFileSync(join(srcDir, 'module.json'), JSON.stringify({ ...manifest, coreRange: '>=1.4.0' }));
      return [moduleReleaseName(id, '1.4.0'), encodeModuleBundle(collectModuleBundle(srcDir, '1.4.0', { repoRoot: REPO_ROOT }))];
    }));
    let releaseOptics;
    const opticsGate = new Promise(resolve => { releaseOptics = resolve; });
    const fetcher = async url => {
      const name = String(url).split('/').pop();
      if (name.endsWith('.sha256')) return { ok: true, text: async () => `${sha256Hex(assets[name.slice(0, -7)])}  ${name.slice(0, -7)}\n` };
      if (name.includes('optics')) await opticsGate;
      return { ok: true, url: 'https://objects.githubusercontent.com/asset', arrayBuffer: async () => assets[name] };
    };
    const removed = { providers: [], ssh: [] };
    const vaults = { secrets: { deleteSecret: key => (removed.providers.push(key), { ok: true }) }, ssh: { removePassword: id => (removed.ssh.push(id), { ok: true, status: 'missing' }) } };
    const make = version => createModuleRegistry({
      home: s.home, pluginRoot: REPO_ROOT, installedPluginDir: installedDir, dataDir: s.dataDir,
      settingsStore: createSettingsStore(s.dataDir), defaultSettings: DEFAULT_SETTINGS,
      version, githubUrl: 'https://github.com/owner/repo', fetcher, syncIntegrations: true, vaults
    });

    const old = make('1.4.0');
    const slowInstall = old.installModule('optics');
    await old.installModule('proxy');
    releaseOptics();
    assert.equal((await slowInstall).delivery, 'online');
    assert.equal(old.isActive('proxy'), true);
    assert.equal(old.isActive('optics'), true);

    const upgraded = make(PKG_VERSION);
    upgraded.ensureInitialized();
    const receipt = JSON.parse(readFileSync(join(s.dataDir, 'modules', 'proxy', '.agy-module-receipt.json'), 'utf8'));
    assert.notEqual(receipt.onlineInstalled, true);
    assert.ok(receipt.seedSha256);

    writeFileSync(join(s.dataDir, 'ai-providers.json'), JSON.stringify({ providers: [{ id: 'p1', keyInVault: true }, { id: 'p2', keyInVault: true }] }));
    await upgraded.uninstallModule('chat-flow', { purgeData: true });
    assert.deepEqual(removed.providers, ['ai-provider:p1', 'ai-provider:p2']);

    mkdirSync(join(s.dataDir, 'ssh-projects'), { recursive: true });
    writeFileSync(join(s.dataDir, 'ssh-projects', 'hosts.json'), JSON.stringify({ format: 1, hosts: { 'host-1': { id: 'host-1' } } }));
    writeFileSync(join(s.dataDir, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'gpu-a', gpu: 'A100', keepSignIn: true }] }));
    make(PKG_VERSION).ensureInitialized();
    const hooksWithData = JSON.parse(readFileSync(join(installedDir, 'hooks.json'), 'utf8'));
    assert.equal('agy-max-ssh-boundary' in hooksWithData, false);
    assert.deepEqual(JSON.parse(readFileSync(join(installedDir, 'mcp_config.json'), 'utf8')), { mcpServers: {} });
    await make(PKG_VERSION).uninstallModule('ssh-remote', { purgeData: true });
    assert.deepEqual(removed.ssh, ['host-1']);
    assert.deepEqual(removed.providers.slice(2), ['colab-signin:gpu-a'], 'saved Colab remote sign-ins leave with the module');
    assert.equal(existsSync(join(s.dataDir, 'colab-hosts.json')), false);
  } finally {
    s.clean();
  }
});

function makeRegistry(s, extra = {}) {
  return createModuleRegistry({
    home: s.home,
    pluginRoot: REPO_ROOT,
    dataDir: s.dataDir,
    settingsStore: createSettingsStore(s.dataDir),
    defaultSettings: DEFAULT_SETTINGS,
    version: PKG_VERSION,
    ...extra
  });
}

test('each module client script is isolated: syntax errors are replaced by a logged stub and runtime throws are caught per module', () => {
  const s = makeSandbox();
  try {
    const devOptics = join(s.home, '.gemini', 'config', 'plugins', 'agy-optics');
    mkdirSync(devOptics, { recursive: true });
    writeFileSync(join(devOptics, 'module.json'), JSON.stringify({ id: 'optics', version: '1.4.1' }));
    writeFileSync(join(devOptics, 'prism-optics.js'), '(() => { const broken = ;');
    const devNav = join(s.home, '.gemini', 'config', 'plugins', 'agy-workspace-nav');
    mkdirSync(devNav, { recursive: true });
    writeFileSync(join(devNav, 'module.json'), JSON.stringify({ id: 'workspace-nav', version: '1.4.1' }));
    writeFileSync(join(devNav, 'aux-file-tree.js'), "throw new Error('boom-nav');");
    const registry = makeRegistry(s);
    const src = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: registry.activeIds(),
      resolveModuleDir: id => registry.moduleDir(id)
    });
    assert.doesNotThrow(() => new vm.Script(src));
    assert.ok(!src.includes('const broken = ;'));
    assert.ok(src.includes('console.error("[agy-max] module \\"optics\\" client script prism-optics.js failed"'));
    assert.ok(src.includes("try{\nthrow new Error('boom-nav');\n}catch(error){console.error(\"[agy-max] module \\\"workspace-nav\\\" client script aux-file-tree.js failed\",error);}"));
    // Sibling modules still ship their code.
    assert.ok(src.includes('__agyCreateWorkbench'));
  } finally {
    s.clean();
  }
});

test('an unreadable module manifest is not treated as first install and is left untouched', async () => {
  const s = makeSandbox();
  try {
    const registry = makeRegistry(s);
    registry.ensureInitialized();
    await registry.uninstallModule('i18n');
    const manifestPath = join(s.dataDir, 'modules-manifest.json');
    writeFileSync(manifestPath, '{"format":1,"installed":[');
    const again = makeRegistry(s);
    assert.equal(again.isActive('i18n'), false);
    assert.equal(again.isActive('telemetry'), true);
    assert.equal(readFileSync(manifestPath, 'utf8'), '{"format":1,"installed":[');
  } finally {
    s.clean();
  }
});

test('module replace keeps the old directory when the swap rename stays locked and retries transient locks', async () => {
  const s = makeSandbox();
  const realRename = fs.renameSync;
  try {
    const registry = makeRegistry(s);
    await registry.installModule('proxy', { preferSeed: true });
    const marker = join(s.dataDir, 'modules', 'proxy', 'old-marker.txt');
    writeFileSync(marker, 'old');
    const lockedError = code => Object.assign(new Error(`${code}: locked`), { code });

    mock.method(fs, 'renameSync', (from, to) => {
      if (/\.stage-proxy-[^/\\]+$/.test(String(from))) throw lockedError('EPERM');
      return realRename(from, to);
    });
    syncBuiltinESMExports();
    await assert.rejects(() => registry.installModule('proxy', { preferSeed: true }), /EPERM/);
    mock.restoreAll();
    syncBuiltinESMExports();
    assert.equal(readFileSync(marker, 'utf8'), 'old');
    assert.equal(registry.isActive('proxy'), true);
    assert.deepEqual(readdirSync(join(s.dataDir, 'modules')).filter(n => n.startsWith('.')), []);

    let failures = 1;
    mock.method(fs, 'renameSync', (from, to) => {
      if (/\.stage-proxy-[^/\\]+$/.test(String(from)) && failures-- > 0) throw lockedError('EBUSY');
      return realRename(from, to);
    });
    syncBuiltinESMExports();
    await registry.installModule('proxy', { preferSeed: true });
    mock.restoreAll();
    syncBuiltinESMExports();
    assert.equal(existsSync(marker), false);
    assert.equal(existsSync(join(s.dataDir, 'modules', 'proxy', 'module.json')), true);
    assert.deepEqual(readdirSync(join(s.dataDir, 'modules')).filter(n => n.startsWith('.')), []);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
    s.clean();
  }
});

test('module download enforces the 16MB cap while streaming and from Content-Length, then falls back to the seed', async () => {
  const s = makeSandbox();
  try {
    const asset = moduleReleaseName('optics', PKG_VERSION);
    let pulled = 0;
    let mode = 'stream';
    const fetcher = async url => {
      if (String(url).endsWith('.sha256')) return { ok: true, text: async () => `${'a'.repeat(64)}  ${asset}\n` };
      if (mode === 'header') {
        return {
          ok: true,
          headers: new Headers({ 'content-length': String(64 * 1024 * 1024) }),
          body: { async *[Symbol.asyncIterator]() { pulled++; yield new Uint8Array(1); } },
          arrayBuffer: async () => { throw new Error('body must not be read'); }
        };
      }
      return {
        ok: true,
        headers: new Headers(),
        body: { async *[Symbol.asyncIterator]() { for (let i = 0; i < 64; i++) { pulled++; yield new Uint8Array(1024 * 1024); } } },
        arrayBuffer: async () => { throw new Error('body must be streamed'); }
      };
    };
    const registry = makeRegistry(s, { githubUrl: 'https://github.com/owner/repo', fetcher });
    assert.equal((await registry.installModule('optics')).delivery, 'seed');
    assert.ok(pulled <= 17, `pulled ${pulled} chunks`);
    pulled = 0;
    mode = 'header';
    assert.equal((await registry.installModule('optics')).delivery, 'seed');
    assert.equal(pulled, 0);
  } finally {
    s.clean();
  }
});

test('coreRange is enforced at install and load time', async () => {
  const s = makeSandbox();
  try {
    const devProxy = join(s.home, '.gemini', 'config', 'plugins', 'agy-proxy');
    mkdirSync(devProxy, { recursive: true });
    writeFileSync(join(devProxy, 'module.json'), JSON.stringify({ id: 'proxy', version: '9.0.0', coreRange: '>=9.0.0' }));
    const registry = makeRegistry(s);
    const proxy = registry.listModules().find(m => m.id === 'proxy');
    assert.equal(proxy.installed, true);
    assert.equal(proxy.active, false);
    assert.match(proxy.error, /核心版本 >=9\.0\.0/);
    assert.equal(registry.activeIds().includes('proxy'), false);
    assert.equal(registry.isActive('telemetry'), true);

    const oldCore = makeRegistry(s, { version: '1.3.9' });
    await assert.rejects(() => oldCore.installModule('i18n', { preferSeed: true }), /核心版本 >=1\.4\.0/);

    const v145Core = makeRegistry(s, { version: '1.4.5' });
    await assert.rejects(() => v145Core.installModule('telemetry', { preferSeed: true }), /核心版本 >=1\.4\.10/);

    // These modules call core APIs first shipped in 1.4.7.
    const v146Core = makeRegistry(s, { version: '1.4.6' });
    for (const id of ['chat-flow', 'optics', 'ssh-remote']) {
      await assert.rejects(() => v146Core.installModule(id, { preferSeed: true }), /核心版本 >=1\.4\.7/);
    }
    assert.equal(existsSync(join(s.dataDir, 'modules', 'optics')), false);
    await v146Core.installModule('i18n', { preferSeed: true });

    // telemetry stores settings keys and workspace-nav imports lib/diagnostics.mjs, both requiring 1.4.10;
    // 1.4.9 must refuse them and 1.4.10 must accept them (numeric, not string, version compare).
    const v149Core = makeRegistry(s, { version: '1.4.9' });
    for (const id of ['telemetry', 'workspace-nav']) {
      await assert.rejects(() => v149Core.installModule(id, { preferSeed: true }), /核心版本 >=1\.4\.10/);
    }
    await makeRegistry(s, { version: '1.4.10' }).installModule('workspace-nav', { preferSeed: true });

    // memory-guard passes isBusy and onResourcesSampled to lib/memory-booster.mjs.
    const v1410Core = makeRegistry(s, { version: '1.4.10' });
    await assert.rejects(() => v1410Core.installModule('memory-guard', { preferSeed: true }), /核心版本 >=1\.5\.0/);
    await makeRegistry(s, { version: '1.5.0' }).installModule('memory-guard', { preferSeed: true });

    // live-burn, pet-bot and mobile-link require 1.5.1+ core catalog entries, settings keys and Overview/Settings slots.
    const v150Core = makeRegistry(s, { version: '1.5.0' });
    for (const id of ['live-burn', 'pet-bot', 'mobile-link']) {
      await assert.rejects(() => v150Core.installModule(id, { preferSeed: true }), /核心版本 >=1\.5\.1/);
    }
    await makeRegistry(s, { version: '1.5.1' }).installModule('live-burn', { preferSeed: true });
    await makeRegistry(s, { version: '1.5.1' }).installModule('pet-bot', { preferSeed: true });
    await makeRegistry(s, { version: '1.5.1' }).installModule('mobile-link', { preferSeed: true });
  } finally {
    s.clean();
  }
});

test('purge removes the module data files and v1.4.x optics users are detected from any non-default optics setting', async () => {
  const s = makeSandbox();
  try {
    writeFileSync(join(s.dataDir, 'settings.json'), JSON.stringify({ ...DEFAULT_SETTINGS, targetFps: 60, tokenUnit: 'zh', currency: 'CNY' }));
    const registry = makeRegistry(s);
    assert.equal(registry.isActive('optics'), true);

    for (const name of ['chat-flow-tree.json', 'goals.json', 'priority.json', 'fx-rate.json']) writeFileSync(join(s.dataDir, name), '{}');
    await registry.uninstallModule('workspace-nav');
    assert.equal(existsSync(join(s.dataDir, 'priority.json')), true);
    await registry.uninstallModule('chat-flow', { purgeData: true });
    assert.equal(existsSync(join(s.dataDir, 'chat-flow-tree.json')), false);
    assert.equal(existsSync(join(s.dataDir, 'goals.json')), false);
    await registry.uninstallModule('telemetry', { purgeData: true });
    assert.equal(existsSync(join(s.dataDir, 'fx-rate.json')), false);
    assert.equal(registry.isActive('telemetry'), false);
    assert.equal(existsSync(join(s.dataDir, 'settings.json')), true);
    const resetSettings = JSON.parse(readFileSync(join(s.dataDir, 'settings.json'), 'utf8'));
    assert.equal(resetSettings.tokenUnit, 'compact');
    assert.equal(resetSettings.currency, 'USD');
  } finally {
    s.clean();
  }
  const fresh = makeSandbox();
  try {
    writeFileSync(join(fresh.dataDir, 'settings.json'), JSON.stringify(DEFAULT_SETTINGS));
    assert.equal(makeRegistry(fresh).isActive('optics'), false);
  } finally {
    fresh.clean();
  }
});

test('purge keeps the credential index file and reports failures when keychain removal fails', async () => {
  const s = makeSandbox();
  try {
    writeFileSync(join(s.dataDir, 'ai-providers.json'), JSON.stringify({ providers: [{ id: 'p-1', keyInVault: true }, { id: 'p-2', keyInVault: true }] }));
    mkdirSync(join(s.dataDir, 'ssh-projects'), { recursive: true });
    writeFileSync(join(s.dataDir, 'ssh-projects', 'hosts.json'), JSON.stringify({ format: 1, hosts: { 'host-1': {} } }));
    writeFileSync(join(s.dataDir, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'gpu-a', gpu: 'A100' }] }));
    const vaults = {
      secrets: { deleteSecret: key => (key === 'ai-provider:p-2' || key === 'colab-signin:gpu-a' ? { ok: false, error: 'keychain locked' } : { ok: true }) },
      ssh: { removePassword: () => { throw new Error('secret-tool missing'); } }
    };
    const registry = makeRegistry(s, { vaults });
    await registry.installModule('chat-flow', { preferSeed: true });
    await registry.installModule('ssh-remote', { preferSeed: true });

    const cf = await registry.uninstallModule('chat-flow', { purgeData: true });
    assert.deepEqual(cf.credentialFailures, [{ id: 'p-2', error: 'keychain locked' }]);
    assert.equal(existsSync(join(s.dataDir, 'ai-providers.json')), true);
    assert.equal(registry.isActive('chat-flow'), false);

    const ssh = await registry.uninstallModule('ssh-remote', { purgeData: true });
    assert.deepEqual(ssh.credentialFailures, [{ id: 'host-1', error: 'secret-tool missing' }, { id: 'gpu-a', error: 'keychain locked' }]);
    assert.equal(existsSync(join(s.dataDir, 'ssh-projects', 'hosts.json')), true);
    assert.equal(existsSync(join(s.dataDir, 'colab-hosts.json')), true);
    assert.equal(registry.isActive('ssh-remote'), false);

    // Removal reported as "missing" counts as success and the data is purged.
    await registry.installModule('chat-flow', { preferSeed: true });
    const ok = await makeRegistry(s, { vaults: { secrets: { deleteSecret: () => ({ ok: true, status: 'missing' }) } } }).uninstallModule('chat-flow', { purgeData: true });
    assert.equal(ok.credentialFailures, undefined);
    assert.equal(existsSync(join(s.dataDir, 'ai-providers.json')), false);
  } finally {
    s.clean();
  }
});

test('writeModuleBundle records decoded sizes regardless of optional metadata', async () => {
  const { writeModuleBundle } = await import('../packages/core/module-bundle.mjs');
  const s = makeSandbox();
  try {
    const dest = join(s.root, 'bundle-out');
    const manifestBytes = Buffer.from(JSON.stringify({ id: 'optics', version: PKG_VERSION }) + '\n', 'utf8');
    const payload = Buffer.from('console.log("hello");\n', 'utf8');
    const receipt = writeModuleBundle({
      format: 1,
      kind: 'agy-max-module',
      id: 'optics',
      version: PKG_VERSION,
      files: [
        { path: 'module.json', sha256: sha256Hex(manifestBytes), data: manifestBytes.toString('base64'), size: 0 },
        { path: 'index.js', sha256: sha256Hex(payload), data: payload.toString('base64') }
      ]
    }, dest);
    assert.equal(receipt.files.find(f => f.path === 'index.js').size, payload.length);
    assert.equal(receipt.files.find(f => f.path === 'module.json').size, manifestBytes.length);

  } finally {
    s.clean();
  }
});

test('native-panels decouples Accounts & Quota tab and gitStatusPill from telemetry and deduplicates Errors rows', () => {
  const panelsSrc = readFileSync(join(REPO_ROOT, 'lib', 'native-panels.js'), 'utf8');
  const prismPanelsSrc = readFileSync(join(REPO_ROOT, 'lib', 'prism-panels.js'), 'utf8');

  let stateSlots = [];
  let hookIdx = 0;
  const effects = [];
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(Boolean) });
  const React = {
    Fragment: Symbol.for('react.fragment'),
    createElement: h,
    useState: init => {
      const i = hookIdx++;
      if (!(i in stateSlots)) stateSlots[i] = typeof init === 'function' ? init() : init;
      return [stateSlots[i], v => { stateSlots[i] = typeof v === 'function' ? v(stateSlots[i]) : v; }];
    },
    useEffect: fn => { effects.push(fn); },
    useRef: v => ({ current: v }),
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useId: () => 'id-1',
    useSyncExternalStore: (_sub, get) => get()
  };

  const headStyles = [];
  const ctx = vm.createContext({
    React,
    document: {
      head: {
        append(...nodes) { headStyles.push(...nodes); },
        appendChild(node) { headStyles.push(node); }
      },
      createElement: () => ({ dataset: {}, textContent: '', remove() {} })
    },
    location: { pathname: '/powertools' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Intl,
    __agyDashboard: {
      dateRange: () => ({ start: 0, end: 1 }),
      summarizeRequests: () => ({ requests: [], models: [], points: [] }),
      distributionModels: () => [],
      subscriptionIdentity: () => ({ family: 'pro', style: 'pro', label: 'Pro' })
    },
    Uy: props => h('button', props, props.children),
    TP: props => h('div', props, props.children),
    VP: props => h('section', props, props.title, props.children),
    UP: props => h('div', { 'data-testid': props['data-testid'] }, props.label, props.rightElement),
    XP: props => h('input', { type: 'checkbox', checked: props.checked, 'data-testid': props['data-testid'] }),
    kT: props => h('div', props, props.children),
    lT: props => h('div', props, props.children),
    mT: props => h('div', props, props.children),
    nT: props => h('div', props, props.children),
    Wz: props => h('div', { 'data-testid': 'modal' }, props.children),
    dq: props => h('span', props),
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {}
  });
  vm.runInContext(prismPanelsSrc, ctx);
  vm.runInContext(panelsSrc, ctx);

  let loadAccountsCalls = 0;
  const activeSet = new Set(['accounts', 'workspace-nav']);
  const panels = ctx.__agyPanels({
    adapter: { capabilities: () => ({ email: 'me@example.com' }) },
    t: s => { if (typeof s !== 'string') throw new TypeError('t() requires string'); return s.match(/^Your Plan:\s*(.+)$/) ? s : s; },
    version: PKG_VERSION,
    defaults: DEFAULT_SETTINGS,
    options: () => ({ ...DEFAULT_SETTINGS, enabled: true, multiAccount: true }),
    hasModuleCenter: true,
    hasModule: id => activeSet.has(id),
    activeModuleCount: () => activeSet.size,
    modules: () => [{ id: 'telemetry', active: activeSet.has('telemetry'), category: 'core-pack', displayName: { 'zh-CN': '统计与额度' }, description: { 'zh-CN': '统计' }, bytes: 4096 }],
    consumeRequestedTab: () => 'quota',
    loadModules: async () => {},
    loadAccounts: async () => { loadAccountsCalls++; },
    accounts: () => null,
    account: () => null,
    dashboard: () => null,
    state: () => ({
      conversationId: 'conv-1',
      modelName: 'Gemini',
      errors: [
        { id: 'err-dup-id', timestampMs: 20000, message: 'Rate limit exceeded' },
        { id: 'state-only-id', timestampMs: 30005, message: 'Upstream   timeout' },
        { id: 'state-unique', timestampMs: 90000, message: 'Distinct failure' },
        { id: 'cross-conversation-id', timestampMs: 90005, message: 'Same text in a different chat' },
        { id: 'missing-time', message: 'Upstream timeout' }
      ]
    }),
    capabilities: () => ({ email: 'me@example.com' }),
    settingsError: () => '',
    change: async () => {},
    request: async () => ({}),
    subscribe: () => () => {},
    revision: () => 1
  });

  function expand(node) {
    if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
    return { ...node, children: (node.children || []).map(expand) };
  }
  function findNodes(node, pred, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const c of node) findNodes(c, pred, out); return out; }
    if (pred(node)) out.push(node);
    for (const c of node.children || []) findNodes(c, pred, out);
    return out;
  }

  // 1. Page omits multi-account quota tab even without telemetry (multi-account switching removed)
  hookIdx = 0; stateSlots = []; effects.length = 0;
  const pageTree = expand(h(panels.Page));
  for (const eff of effects) eff();
  assert.equal(loadAccountsCalls, 0);
  assert.equal(pageTree.props?.className, 'pt-page');
  const scrollWrap = pageTree.children?.[0];
  assert.equal(scrollWrap?.props?.className, 'pt-page-scroll', 'Page must isolate scrolling inside .pt-page-scroll so narrow overlays anchor to .pt-page');
  const panelCss = headStyles.find(el => el?.dataset && 'agyPanelStyle' in el.dataset)?.textContent || '';
  assert.match(panelCss, /\.pt-page\{position:relative;[^}]*overflow:hidden/, '.pt-page must be a non-scrolling positioning containing block');
  assert.match(panelCss, /\.pt-page-scroll\{[^}]*overflow:auto/, '.pt-page-scroll must handle vertical scrolling');
  const mediaRule = panelCss.match(/@media\(max-width:820px\)\{[\s\S]*?\}\}/)?.[0] || '';
  const containerRule = panelCss.match(/@container pt-page \(max-width:800px\)\{[\s\S]*?\}\}/)?.[0] || '';
  assert.ok(mediaRule && containerRule, 'narrow companion drawer rules must exist');
  for (const rule of [mediaRule, containerRule]) {
    assert.match(rule, /\.pt-companion-drawer\{position:absolute;top:0;right:0;bottom:0;width:min\(460px,94%\)/, 'narrow companion drawer must stay bounded to .pt-page instead of fixed to the window viewport');
    assert.doesNotMatch(rule, /position:fixed|94vw/, 'narrow companion drawer must not escape to viewport top:0 or viewport width');
  }
  assert.match(panelCss, /\.pt-page \.pt-acct-modal-backdrop\{position:absolute\}/, 'fallback modal backdrop inside .pt-page must also stay bounded to .pt-page');
  const tabsNode = findNodes(pageTree, n => n.props?.['data-testid'] === 'agy-page-tabs')[0];
  assert.ok(tabsNode, 'Page should render tab bar');
  assert.equal(findNodes(pageTree, n => n.props?.['data-testid'] === 'agy-tab-quota').length, 0);

  // 2. Settings workbench category renders gitStatusPill when workspace-nav is active without telemetry
  hookIdx = 0; stateSlots = [false, 'workbench']; effects.length = 0;
  const settingsTree = expand(h(panels.Settings));
  const gitRow = findNodes(settingsTree, n => n.props?.['data-testid'] === 'agy-setting-row-gitStatusPill');
  assert.equal(gitRow.length, 1, 'gitStatusPill must stay accessible under workbench without telemetry');

  // 3. EventTable errors mode deduplicates matching dashboard.errors and state.errors rows
  hookIdx = 0; stateSlots = []; effects.length = 0;
  const errTree = expand(h(panels.EventTable, {
    errors: true,
    dashboard: {
      activeAccountEmail: 'me@example.com',
      errors: [
        { id: 'err-dup-id', timestampMs: 20000, error: 'Rate limit exceeded', conversationId: 'conv-1', model: 'Gemini', accountEmail: 'me@example.com' },
        { id: 'dash-id-2', timestampMs: 30000, error: 'upstream timeout', conversationId: 'conv-1', model: 'Gemini', accountEmail: 'me@example.com' },
        { id: 'cross-conversation-id', timestampMs: 90000, error: 'Same text in a different chat', conversationId: 'conv-2', model: 'Gemini', accountEmail: 'me@example.com' }
      ]
    }
  }));
  const tbody = findNodes(errTree, n => n.type === 'tbody')[0];
  const rows = findNodes(tbody, n => n.type === 'tr');
  assert.equal(rows.length, 6);

  // 4. With telemetry active, Page consolidates requests/errors/quota/pricing into Overview and merges modules into Settings left rail (4 top tabs)
  activeSet.add('telemetry');
  activeSet.add('memory-guard');
  hookIdx = 0; stateSlots = []; effects.length = 0;
  const unifiedPage = expand(h(panels.Page));
  assert.ok(findNodes(unifiedPage, n => n.props?.['data-testid'] === 'agy-tab-overview').length === 1);
  for (const removedTab of ['requests', 'errors', 'quota', 'pricing', 'modules']) {
    assert.equal(findNodes(unifiedPage, n => n.props?.['data-testid'] === `agy-tab-${removedTab}`).length, 0, `${removedTab} should merge out of top bar`);
  }
  assert.equal(findNodes(unifiedPage, n => n.props?.['data-testid'] === 'agy-overview-quota-hub').length, 1);
  assert.equal(findNodes(unifiedPage, n => n.props?.['data-testid'] === 'agy-overview-subtabs').length, 1);

  hookIdx = 0; stateSlots = []; effects.length = 0;
  const settingsModulesView = expand(h(panels.Settings));
  assert.equal(findNodes(settingsModulesView, n => n.props?.['data-testid'] === 'agy-settings-category-filter').length, 0);
  assert.equal(findNodes(settingsModulesView, n => n.props?.['data-testid'] === 'agy-modules-center').length, 1);
  assert.equal(findNodes(settingsModulesView, n => n.props?.['data-testid'] === 'agy-module-drawer').length, 0);
  const cfgTelBtn = findNodes(settingsModulesView, n => n.props?.['data-testid'] === 'agy-module-configure-telemetry')[0];
  assert.ok(cfgTelBtn);
  cfgTelBtn.props.onClick({ stopPropagation() {} });
  hookIdx = 0; effects.length = 0;
  const settingsTelDrawer = expand(h(panels.Settings));
  assert.equal(findNodes(settingsTelDrawer, n => n.props?.['data-testid'] === 'agy-module-drawer')[0]?.props?.['data-module-id'], 'telemetry');
  // Clicking another module card switches the companion drawer in place without closing first
  findNodes(settingsTelDrawer, n => n.props?.['data-testid'] === 'agy-module-configure-__system__')[0].props.onClick({ stopPropagation() {} });
  hookIdx = 0; effects.length = 0;
  const settingsSysDrawer = expand(h(panels.Settings));
  assert.equal(findNodes(settingsSysDrawer, n => n.props?.['data-testid'] === 'agy-module-drawer')[0]?.props?.['data-module-id'], '__system__');
  // Close button collapses drawer back to full-width grid
  findNodes(settingsSysDrawer, n => n.props?.['data-testid'] === 'agy-module-drawer-close')[0].props.onClick();
  hookIdx = 0; effects.length = 0;
  const settingsClosedDrawer = expand(h(panels.Settings));
  assert.equal(findNodes(settingsClosedDrawer, n => n.props?.['data-testid'] === 'agy-module-drawer').length, 0);

  hookIdx = 0; stateSlots = []; effects.length = 0;
  const inRangeDash = {
    activeAccountEmail: 'me@example.com',
    requests: [{ id: 'req-e1', timestampMs: 0, status: 'error', error: 'Rate limit exceeded', model: 'Gemini', accountEmail: 'me@example.com' }],
    errors: [{ id: 'req-e1', timestampMs: 0, status: 'error', error: 'Rate limit exceeded', model: 'Gemini', accountEmail: 'me@example.com' }]
  };
  const ovBefore = expand(h(panels.Overview, { dashboard: inRangeDash }));
  const errDrill = findNodes(ovBefore, n => n.props?.['data-testid'] === 'agy-overview-drill-errors')[0];
  assert.ok(errDrill, 'Overview should expose error drill-down button when in-range errors exist');
  errDrill.props.onClick();
  hookIdx = 0; effects.length = 0;
  const ovDrilled = expand(h(panels.Overview, { dashboard: inRangeDash }));
  assert.equal(findNodes(ovDrilled, n => n.props?.['data-testid'] === 'agy-events-quick-tabs').length, 1);

  hookIdx = 0; stateSlots = []; effects.length = 0;
  const unifiedErrTable = expand(h(panels.EventTable, {
    unified: true,
    controlledStatus: 'error',
    dashboard: { activeAccountEmail: 'me@example.com', requests: [], errors: [] }
  }));
  assert.ok(findNodes(unifiedErrTable, n => n.props?.['data-testid'] === 'agy-copy-error').length >= 1);
});

test('live-burn optional pack injects zero bytes when uninstalled, changes buildHash on install, cleans global factory on same-window uninstall, and restores/purges settings snapshots', async () => {
  buildAllModuleSeeds(REPO_ROOT);
  const s = makeSandbox();
  try {
    const settingsStore = createSettingsStore(s.dataDir);
    const registry = makeRegistry(s, { settingsStore });

    // 1. Uninstalled: 0 bytes injected for live-burn.js
    assert.equal(registry.isActive('live-burn'), false);
    assert.equal(existsSync(join(s.dataDir, 'modules', 'live-burn')), false);
    const leanSrc = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: registry.activeIds(),
      modulesCatalog: registry.listModules(),
      resolveModuleDir: id => registry.moduleDir(id)
    });
    assert.equal(leanSrc.includes('client script live-burn.js failed'), false);
    const leanHash = leanSrc.match(/__agyNativeBuildHash="([0-9a-f]+)"/)?.[1];
    assert.ok(leanHash);

    // 2. Installed: injects live-burn.js and changes buildHash
    const resInstall = await registry.installModule('live-burn', { preferSeed: true });
    assert.equal(resInstall.ok, true);
    assert.equal(registry.isActive('live-burn'), true);
    assert.equal(existsSync(join(s.dataDir, 'modules', 'live-burn', 'live-burn.js')), true);
    const installedSrc = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: registry.activeIds(),
      modulesCatalog: registry.listModules(),
      resolveModuleDir: id => registry.moduleDir(id)
    });
    const installedHash = installedSrc.match(/__agyNativeBuildHash="([0-9a-f]+)"/)?.[1];
    assert.ok(installedHash);
    assert.notEqual(installedHash, leanHash);
    assert.equal(installedSrc.includes('client script live-burn.js failed'), true);
    assert.ok(installedSrc.length > leanSrc.length);

    // 3. Same-window uninstall cleans globalThis.__agyCreateLiveBurn and keeps __agyDashboard.requestQuotaPoolKey exported
    let disposed = false;
    const winCtx = vm.createContext({
      location: { origin: 'https://127.0.0.1:5000', pathname: '/' },
      document: {
        head: {},
        body: {},
        getElementById: id => (id === 'root' ? { firstElementChild: {} } : null)
      },
      ReactDOM: { createRoot: () => ({}) },
      createFileRoute: () => {},
      console: { error() {}, warn() {}, log() {} },
      setTimeout: () => 0,
      clearTimeout: () => {},
      __agyPowertools: { version: 'old', buildHash: installedHash, dispose() { disposed = true; } },
      __agyCreateLiveBurn: () => ({ dispose() {} })
    });
    winCtx.window = winCtx;
    winCtx.top = winCtx;
    vm.runInContext(leanSrc, winCtx);
    assert.equal(disposed, true);
    assert.equal(winCtx.__agyModuleBus.isInstalled('live-burn'), false);
    assert.equal(Object.hasOwn(winCtx, '__agyCreateLiveBurn'), false);
    assert.equal(winCtx.__agyCreateLiveBurn, undefined);
    assert.equal(typeof winCtx.__agyDashboard?.requestQuotaPoolKey, 'function');
    assert.equal(winCtx.__agyDashboard.requestQuotaPoolKey('Claude Opus 4.5'), 'claude');
    assert.equal(winCtx.__agyDashboard.requestQuotaPoolKey('Gemini 2.5 Pro'), 'gemini');

    // 4. Settings snapshot preserve/restore on uninstall (purgeData: false) and reset on purge (purgeData: true)
    assert.equal(Object.hasOwn(DEFAULT_SETTINGS, 'liveBurnStyle'), false);
    assert.throws(() => settingsStore.set({ liveBurnStyle: 'cyber' }), /设置选项无效/);
    settingsStore.set({
      liveBurnEnabled: false,
      liveBurnMode: 'settled',
      liveBurnMicroDecimals: false,
      liveBurnBackgroundSync: false
    });
    await registry.uninstallModule('live-burn', { purgeData: false });
    assert.equal(registry.isActive('live-burn'), false);
    assert.equal(registry.listModules().find(m => m.id === 'live-burn').hasSavedData, true);

    settingsStore.set({
      liveBurnEnabled: true,
      liveBurnMode: 'rolling',
      liveBurnMicroDecimals: true,
      liveBurnBackgroundSync: true
    });
    await registry.installModule('live-burn', { preferSeed: true });
    assert.equal(settingsStore.get().liveBurnEnabled, false);
    assert.equal(settingsStore.get().liveBurnMode, 'settled');
    assert.equal(settingsStore.get().liveBurnMicroDecimals, false);
    assert.equal(settingsStore.get().liveBurnBackgroundSync, false);

    await registry.uninstallModule('live-burn', { purgeData: true });
    assert.equal(registry.isActive('live-burn'), false);
    assert.equal(registry.listModules().find(m => m.id === 'live-burn').hasSavedData, false);
    assert.equal(settingsStore.get().liveBurnEnabled, true);
    assert.equal(settingsStore.get().liveBurnMode, 'rolling');
    assert.equal(settingsStore.get().liveBurnMicroDecimals, true);
    assert.equal(settingsStore.get().liveBurnBackgroundSync, true);
  } finally {
    s.clean();
  }
});

test('pet-bot optional pack bundles ui/* and all runtime scripts (excluding *.test.mjs), injects zero bytes when uninstalled, cleans global factory on uninstall, and restores/purges data', async () => {
  buildAllModuleSeeds(REPO_ROOT);
  const s = makeSandbox();
  try {
    const settingsStore = createSettingsStore(s.dataDir);
    const registry = makeRegistry(s, { settingsStore });

    assert.equal(registry.isActive('pet-bot'), false);
    assert.equal(existsSync(join(s.dataDir, 'modules', 'pet-bot')), false);
    const leanSrc = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: registry.activeIds(),
      modulesCatalog: registry.listModules(),
      resolveModuleDir: id => registry.moduleDir(id)
    });
    assert.equal(leanSrc.includes('client script pet-bot.js failed'), false);
    const leanHash = leanSrc.match(/__agyNativeBuildHash="([0-9a-f]+)"/)?.[1];
    assert.ok(leanHash);

    const resInstall = await registry.installModule('pet-bot', { preferSeed: true });
    assert.equal(resInstall.ok, true);
    assert.equal(registry.isActive('pet-bot'), true);

    const unpackedDir = join(s.dataDir, 'modules', 'pet-bot');
    const expectedFiles = [
      'module.json',
      'pet-bot.js',
      'settings.mjs',
      'service.mjs',
      'bridge-server.mjs',
      'workspace-init.mjs',
      'pacer.mjs',
      'mcp-server.mjs',
      'hook-runner.mjs',
      'ui/pet-3d.html',
      'ui/pet-3d.js',
      'ui/chat.html',
      'ui/chat.js',
      'ui/notify.html',
      'ui/notify.js',
      'ui/shared.css'
    ];
    for (const rel of expectedFiles) {
      assert.equal(existsSync(join(unpackedDir, ...rel.split('/'))), true, `Expected unpacked pet-bot file: ${rel}`);
    }
    for (const testFile of ['pet-core.test.mjs', 'pet-bridge.test.mjs', 'pet-ui.test.mjs']) {
      assert.equal(existsSync(join(unpackedDir, testFile)), false, `Seed must exclude test file: ${testFile}`);
    }

    const installedSrc = nativeSource('https://127.0.0.1:5000', [], {
      activeModules: registry.activeIds(),
      modulesCatalog: registry.listModules(),
      resolveModuleDir: id => registry.moduleDir(id)
    });
    const installedHash = installedSrc.match(/__agyNativeBuildHash="([0-9a-f]+)"/)?.[1];
    assert.ok(installedHash);
    assert.notEqual(installedHash, leanHash);
    assert.equal(installedSrc.includes('client script pet-bot.js failed'), true);

    // Same-window uninstall cleans globalThis.__agyCreatePetBot
    let disposed = false;
    const winCtx = vm.createContext({
      location: { origin: 'https://127.0.0.1:5000', pathname: '/' },
      document: {
        head: {},
        body: {},
        getElementById: id => (id === 'root' ? { firstElementChild: {} } : null)
      },
      ReactDOM: { createRoot: () => ({}) },
      createFileRoute: () => {},
      console: { error() {}, warn() {}, log() {} },
      setTimeout: () => 0,
      clearTimeout: () => {},
      __agyPowertools: { version: 'old', buildHash: installedHash, dispose() { disposed = true; } },
      __agyCreatePetBot: () => ({ dispose() {} })
    });
    winCtx.window = winCtx;
    winCtx.top = winCtx;
    vm.runInContext(leanSrc, winCtx);
    assert.equal(disposed, true);
    assert.equal(winCtx.__agyModuleBus.isInstalled('pet-bot'), false);
    assert.equal(Object.hasOwn(winCtx, '__agyCreatePetBot'), false);

    // Settings snapshot preserve/restore on uninstall and full cleanup on purge
    settingsStore.set({
      petBotEnabled: true,
      petVisible: false,
      petNotifyMode: 'system',
      petMaxProactivePerDay: 12,
      petAllowAllOps: false
    });
    writeFileSync(join(s.dataDir, 'pet-bridge.json'), '{}');
    writeFileSync(join(s.dataDir, 'pet-state.json'), '{}');
    mkdirSync(join(s.dataDir, 'pet-workspace'), { recursive: true });
    writeFileSync(join(s.dataDir, 'pet-workspace', 'BOT.md'), '# Mochi\n');

    await registry.uninstallModule('pet-bot', { purgeData: false });
    assert.equal(registry.isActive('pet-bot'), false);
    assert.equal(registry.listModules().find(m => m.id === 'pet-bot').hasSavedData, true);
    assert.equal(existsSync(join(s.dataDir, 'pet-workspace', 'BOT.md')), true);

    settingsStore.set({ petBotEnabled: false, petVisible: true, petNotifyMode: 'card', petMaxProactivePerDay: 8, petAllowAllOps: true });
    await registry.installModule('pet-bot', { preferSeed: true });
    assert.equal(settingsStore.get().petBotEnabled, true);
    assert.equal(settingsStore.get().petVisible, false);
    assert.equal(settingsStore.get().petNotifyMode, 'system');
    assert.equal(settingsStore.get().petMaxProactivePerDay, 12);
    assert.equal(settingsStore.get().petAllowAllOps, false);

    await registry.uninstallModule('pet-bot', { purgeData: true });
    assert.equal(registry.isActive('pet-bot'), false);
    assert.equal(registry.listModules().find(m => m.id === 'pet-bot').hasSavedData, false);
    assert.equal(existsSync(join(s.dataDir, 'pet-bridge.json')), false);
    assert.equal(existsSync(join(s.dataDir, 'pet-state.json')), false);
    assert.equal(existsSync(join(s.dataDir, 'pet-workspace')), false);
    assert.equal(settingsStore.get().petBotEnabled, false);
    assert.equal(settingsStore.get().petVisible, true);
    assert.equal(settingsStore.get().petNotifyMode, 'card');
    assert.equal(settingsStore.get().petMaxProactivePerDay, 8);
    assert.equal(settingsStore.get().petAllowAllOps, true);
  } finally {
    s.clean();
  }
});
