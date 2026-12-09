import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { DEFAULT_SETTINGS } from '../lib/settings.mjs';
import { evaluateCacheKeepAliveState } from '../lib/cache.mjs';
import { modelIdentity } from '../lib/dashboard.mjs';

const panelsSource = readFileSync(new URL('../lib/native-panels.js', import.meta.url), 'utf8');
const prismPanelsSource = readFileSync(new URL('../lib/prism-panels.js', import.meta.url), 'utf8');
const nativeUiSource = readFileSync(new URL('../lib/native-ui.js', import.meta.url), 'utf8');

test('Settings & Page persist tab memory in localStorage, drop the retired AI Assist tab, render zero middle dots, and native-ui pins Overview & renders Md3WavyBar', async () => {
  const storage = new Map();
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k)
  };

  // State-capable mini React harness for panels testing
  let states = [];
  let cursor = 0;
  const h = (type, props, ...children) => ({
    type,
    props: props || {},
    children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false)
  });
  const R = {
    Fragment: Symbol('Fragment'),
    createElement: h,
    useState(init) {
      const idx = cursor++;
      if (!(idx in states)) states[idx] = typeof init === 'function' ? init() : init;
      const set = next => { states[idx] = typeof next === 'function' ? next(states[idx]) : next; };
      return [states[idx], set];
    },
    useEffect() {},
    useRef: v => ({ current: v }),
    useMemo: fn => fn(),
    useId: () => 'id-1',
    useSyncExternalStore: (_sub, get) => get()
  };
  const renderTree = (Comp, props = {}) => {
    cursor = 0;
    const node = Comp(props);
    return expand(node);
  };
  const expand = node => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') {
      return expand(node.type({ ...(node.props || {}), children: node.children }));
    }
    return { ...node, children: (node.children || []).map(expand) };
  };
  const collectText = node => {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join(' ');
    return (node.children || []).map(collectText).join(' ');
  };
  const findByTestId = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) { const f = findByTestId(item, id); if (f) return f; }
      return null;
    }
    if (node.props?.['data-testid'] === id) return node;
    for (const ch of node.children || []) {
      const f = findByTestId(ch, id);
      if (f) return f;
    }
    return null;
  };

  const SimpleWrap = ({ children, ...rest }) => h('div', rest, ...(Array.isArray(children) ? children : [children]));
  const panelCtx = vm.createContext({
    React: R,
    localStorage,
    document: { head: { append() {} }, createElement: () => ({ dataset: {}, style: {}, setAttribute() {}, remove() {} }) },
    HC: SimpleWrap, IC: SimpleWrap, JC: SimpleWrap, KC: SimpleWrap, GC: SimpleWrap,
    Uy: ({ children, ...p }) => h('button', p, ...(Array.isArray(children) ? children : [children])),
    XP: p => h('input', { type: 'checkbox', ...p }),
    UP: ({ label, description, rightElement, ...p }) => h('div', p, label, description, rightElement),
    TP: SimpleWrap, VP: SimpleWrap,
    dq: ({ name }) => h('span', null, name),
    k0: SimpleWrap, Sy: SimpleWrap,
    kT: SimpleWrap, lT: SimpleWrap, mT: SimpleWrap, nT: SimpleWrap
  });
  vm.runInContext(prismPanelsSource, panelCtx);
  vm.runInContext(panelsSource, panelCtx);

  let curOpts = {
    enabled: true,
    language: 'zh-CN',
    sessionSearch: true,
    composerQuota: true,
    composerQuotaWindow: 'auto',
    composerIndicatorTone: 'muted',
    composerIndicatorCompact: true,
    pinOverview: true,
    betaComposerPredict: true
  };
  const changes = [];
  const makePanels = () => panelCtx.__agyPanels({
    t: s => s,
    version: '1.4.3',
    defaults: curOpts,
    hasModuleCenter: true,
    hasModule: () => true,
    activeModuleCount: () => 8,
    modules: () => [],
    options: () => curOpts,
    state: () => ({ contextWindow: { maxTokens: 200000 } }),
    dashboard: () => null,
    account: () => null,
    estimates: () => [],
    settingsError: () => '',
    change: patch => { changes.push(patch); curOpts = { ...curOpts, ...patch }; },
    loadDashboard: async () => {},
    subscribe: () => () => {},
    revision: () => 1
  });

  // Tiers billed at their own price (Flash Low) get their own price row instead of the High price
  panelCtx.__agyDashboard = { modelIdentity };
  const pricingPanels = panelCtx.__agyPanels({
    t: s => s, version: '1.4.3', defaults: curOpts, hasModule: () => true, options: () => curOpts,
    capabilities: () => ({ models: [{ modelId: 'Gemini 3.8 Flash (High)' }] }), dashboard: () => null, subscribe: () => () => {}, revision: () => 1
  });
  const priceText = collectText(renderTree(pricingPanels.Pricing, { dashboard: {
    requests: [{ model: 'Gemini 3.8 Flash (Low)' }, { model: 'Gemini 3.8 Flash (High)' }],
    pricing: { rates: [{ model: 'gemini-3.8-flash-low', input: 0.3, output: 2.5 }, { model: 'gemini-3.8-flash', input: 0.75, output: 4.5 }] }
  } }));
  assert.match(priceText, /gemini-3\.8-flash-low[^$]*\$0\.3 /);
  assert.match(priceText, /gemini-3\.8-flash\b(?!-low)[^$]*\$0\.75 /);
  delete panelCtx.__agyDashboard;

  // 1. Page & Settings remember last active tab across fresh instances via localStorage
  storage.set('agy-max:page-tab', 'settings');
  storage.set('agy-max:settings-cat', 'thought');
  states = [];
  const p1 = makePanels();
  const pageTree = renderTree(p1.Page);
  assert.ok(findByTestId(pageTree, 'agy-settings-search'), 'restored the settings page; the retired AI Assist category falls back');
  assert.equal(findByTestId(pageTree, 'agy-beta-ai-settings'), null, 'AI Assist settings are gone');
  assert.equal(findByTestId(pageTree, 'agy-ai-providers-list'), null, 'custom provider list is gone');
  assert.equal(collectText(pageTree).includes('\u00b7'), false, 'must never contain middle dot separator');

  // Telemetry category exposes quiet/compact composer controls & quota window selector (cache moved to 'context')
  storage.set('agy-max:settings-cat', 'telemetry');
  states = [];
  const p2 = makePanels();
  const telTree = renderTree(p2.Settings);
  assert.ok(findByTestId(telTree, 'agy-setting-row-composerIndicatorTone'));
  assert.ok(findByTestId(telTree, 'agy-setting-row-composerIndicatorCompact'));
  assert.ok(findByTestId(telTree, 'agy-setting-row-composerQuota'));
  assert.ok(findByTestId(telTree, 'agy-setting-row-composerQuotaWindow'));
  assert.equal(findByTestId(telTree, 'agy-setting-row-composerCachePill'), null);

  // Telemetry cache sub-tab ('telemetry:cache' / legacy 'context') collapses 6 keep-alive sub-rows when cacheKeepAlive is OFF, and omits chat-flow keys
  storage.set('agy-max:settings-cat', 'context');
  states = [];
  const pCtxCollapsed = makePanels();
  const ctxCollapsedTree = renderTree(pCtxCollapsed.Settings);
  assert.ok(findByTestId(ctxCollapsedTree, 'agy-setting-row-composerCachePill'));
  assert.ok(findByTestId(ctxCollapsedTree, 'agy-setting-row-cacheKeepAlive'));
  assert.equal(findByTestId(ctxCollapsedTree, 'agy-setting-row-prefixLock'), null, 'chat-flow keys stay strictly inside chat-flow drawer');
  assert.equal(findByTestId(ctxCollapsedTree, 'agy-setting-row-cacheKeepAliveMinTokens'), null, 'keep-alive sub-rows collapse when cacheKeepAlive is off');

  // Modified filter pill reflects modified keys compared against defaults
  assert.ok(findByTestId(ctxCollapsedTree, 'agy-settings-modified-filter'));

  // Chat-flow efficiency sub-tab owns prefixLock, contextLimit, and actualMaxTokens
  storage.set('agy-max:settings-cat', 'chat-flow:efficiency');
  states = [];
  const pChatEff = makePanels();
  const chatEffTree = renderTree(pChatEff.Settings);
  assert.ok(findByTestId(chatEffTree, 'agy-setting-row-prefixLock'));
  assert.ok(findByTestId(chatEffTree, 'agy-setting-row-contextLimit'));
  assert.ok(findByTestId(chatEffTree, 'agy-setting-row-actualMaxTokens'));
  assert.equal(collectText(chatEffTree).includes('\u00b7'), false);

  storage.set('agy-max:settings-cat', 'telemetry:cache');
  curOpts = { ...curOpts, cacheKeepAlive: true };
  states = [];
  const pCtx = makePanels();
  const ctxCatTree = renderTree(pCtx.Settings);
  assert.ok(findByTestId(ctxCatTree, 'agy-setting-row-cacheKeepAliveMinTokens'));
  assert.ok(findByTestId(ctxCatTree, 'agy-setting-row-cacheKeepAliveMaxPings'));
  assert.ok(findByTestId(ctxCatTree, 'agy-setting-row-cacheKeepAliveMaxSessions'));
  assert.ok(findByTestId(ctxCatTree, 'agy-setting-row-cacheHotCompactMinTokens'));
  assert.ok(findByTestId(ctxCatTree, 'agy-setting-row-cacheHotCompactMaxSessions'));
  assert.equal(collectText(ctxCatTree).includes('\u00b7'), false);

  // Numeric inputs pre-fill defaults and commit custom values (including 0 for off).
  const quotaInput = findByTestId(ctxCatTree, 'agy-cache-keepalive-min-quota-percent');
  assert.equal(quotaInput.props.defaultValue, '15');
  quotaInput.props.onBlur({ target: { value: '0' } });
  assert.equal(curOpts.cacheKeepAliveMinQuotaPercent, 0);
  const minInput = findByTestId(ctxCatTree, 'agy-cache-keepalive-min-tokens');
  const pingsInput = findByTestId(ctxCatTree, 'agy-cache-keepalive-max-pings');
  const maxSessInput = findByTestId(ctxCatTree, 'agy-cache-keepalive-max-sessions');
  const compactInput = findByTestId(ctxCatTree, 'agy-cache-hot-compact-min-tokens');
  const compactSessInput = findByTestId(ctxCatTree, 'agy-cache-hot-compact-max-sessions');
  assert.equal(minInput.props.defaultValue, '150');
  assert.equal(pingsInput.props.defaultValue, '3');
  assert.equal(maxSessInput.props.defaultValue, '5');
  assert.equal(compactInput.props.defaultValue, '280');
  assert.equal(compactSessInput.props.defaultValue, '5');
  minInput.props.onBlur({ target: { value: '185' } });
  assert.equal(curOpts.cacheKeepAliveMinTokens, 185000);
  pingsInput.props.onBlur({ target: { value: '4' } });
  assert.equal(curOpts.cacheKeepAliveMaxPings, 4);
  maxSessInput.props.onBlur({ target: { value: '8' } });
  assert.equal(curOpts.cacheKeepAliveMaxSessions, 8);
  compactInput.props.onBlur({ target: { value: '0' } });
  assert.equal(curOpts.cacheHotCompactMinTokens, 0);
  compactSessInput.props.onBlur({ target: { value: '60' } });
  assert.equal(curOpts.cacheHotCompactMaxSessions, 60);
  compactSessInput.props.onBlur({ target: { value: '0' } });
  assert.equal(curOpts.cacheHotCompactMaxSessions, 0);

  // Renamed 'beta' category ('数据') no longer holds contextLimit
  storage.set('agy-max:settings-cat', 'beta');
  states = [];
  const pBeta = makePanels();
  const betaCatTree = renderTree(pBeta.Settings);
  assert.equal(findByTestId(betaCatTree, 'agy-setting-row-contextLimit'), null);

  // 2. Verify native-ui.js pinOverview narrow-window breakpoint override & Md3WavyBar quota trigger
  let overviewBp = 'small';
  const callbacks = new Map();
  const mounted = [];
  const customizeTrigger = { isConnected: true, parentElement: { insertBefore(m) { m.isConnected = true; } } };
  const overviewPanel = {
    isConnected: true,
    insertBefore() {},
    querySelector: s => (s === '[data-testid="overview-panel-customize-trigger"]' ? customizeTrigger : null)
  };
  const composerCard = { isConnected: true, parentElement: { insertBefore(m) { m.isConnected = true; } }, nextSibling: null, querySelector: () => null };
  const modelTrigger = { isConnected: true, textContent: 'Gemini 4 Carbon', closest: s => (s === '.surface-composer-card' ? composerCard : null) };
  const uiDoc = {
    readyState: 'complete',
    title: 'Antigravity',
    head: { append() {} },
    body: {},
    documentElement: {
      style: { setProperty() {}, removeProperty() {} },
      toggleAttribute() {},
      removeAttribute() {}
    },
    createElement: () => ({ dataset: {}, style: {}, remove() {} }),
    addEventListener(type, fn) {
      if (!callbacks.has(type)) callbacks.set(type, []);
      callbacks.get(type).push(fn);
    },
    querySelector(sel) {
      if (sel === '[data-testid="overview-panel"]') return overviewPanel;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-testid="model-selector-trigger"]') return [modelTrigger];
      return [];
    }
  };
  const uiCtx = vm.createContext({
    document: uiDoc,
    window: { addEventListener() {} },
    location: { pathname: '/c/conv-pin', search: '' },
    navigator: { userAgent: 'Antigravity/2.35.2' },
    MutationObserver: class { observe() {} disconnect() {} },
    AbortController, URL, URLSearchParams, queueMicrotask, console,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    React: { createElement: h, Fragment: R.Fragment, useState: v => [typeof v === 'function' ? v() : v, () => {}], useEffect() {}, useId: () => 'id-1', useSyncExternalStore: (_s, g) => g() },
    __agyDashboard: {
      cacheObservation: () => ({
        model: 'Gemini 4 Carbon',
        lastRequestAtMs: Date.now() - 40_000,
        ageMs: 40_000,
        totalInputTokens: 90_000,
        hitPercent: 96.5,
        assumedWindowMs: 900_000,
        remainingMs: 860_000,
        ttlSource: 'learned',
        ttlSamples: 4,
        dropAttribution: {
          cause: 'prefix_changed',
          gapMs: 45_000,
          prevHit: 95,
          curHit: 0,
          prevModel: 'Gemini 4 Carbon',
          curModel: 'Gemini 4 Carbon'
        },
        estimated: true
      }),
      evaluateCacheKeepAliveState: () => ({
        stage: 'warm',
        windowMs: 900_000,
        ttlSource: 'learned',
        dropAttribution: {
          cause: 'prefix_changed',
          gapMs: 45_000,
          prevHit: 95,
          curHit: 0,
          prevModel: 'Gemini 4 Carbon',
          curModel: 'Gemini 4 Carbon'
        },
        remainingMs: 860_000,
        percent: 95.6,
        hitPercent: 96.5,
        pingCount: 2,
        maxPings: 5,
        compactedDone: false,
        pausedForTurn: false,
        tripReason: '',
        eligible: true,
        action: 'none'
      }),
      verifyKeepAlivePingResult: () => ({ ok: true, tripReason: '', hitPercent: 96.5 })
    },
    ReactDOM: {
      createRoot(mount) {
        const rec = { mount, tree: null };
        mounted.push(rec);
        return { render(el) { rec.tree = el; }, unmount() {} };
      }
    },
    HC: SimpleWrap, IC: SimpleWrap, JC: SimpleWrap, KC: SimpleWrap, GC: SimpleWrap,
    Uy: ({ children, ...p }) => h('button', p, ...(Array.isArray(children) ? children : [children])),
    dq: ({ name }) => h('span', null, name),
    k0: SimpleWrap, Sy: SimpleWrap,
    __agyNativeDefaults: DEFAULT_SETTINGS,
    __agyInitialSettings: {
      enabled: true,
      pinOverview: true,
      composerQuota: true,
      composerQuotaWindow: 'auto',
      composerIndicatorTone: 'muted',
      composerIndicatorCompact: true
    },
    __agyNativeAdapter: {
      wrap: el => el,
      installPage: () => true,
      composerCascadeId: () => 'conv-pin',
      overview: () => ({
        cascadeId: 'conv-pin',
        hostMounted: true,
        presentation: 'docked',
        breakpoint: overviewBp,
        isPanelVisible: false,
        setBreakpoint(nextBp) { overviewBp = nextBp; }
      }),
      service: () => ({
        retrieveUserQuotaSummary: async () => ({
          response: {
            groups: [{
              displayName: 'Gemini Models',
              buckets: [
                { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.72 } },
                { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.18 } }
              ]
            }]
          }
        })
      })
    },
    __agyPowertoolsHost(raw) {
      const req = JSON.parse(raw);
      queueMicrotask(() => uiCtx.__agyPowertoolsReceive(req.id, req.method === 'settings.get'
        ? uiCtx.__agyInitialSettings
        : { conversationId: 'conv-pin', contextWindow: { usedPercent: 91, categories: [], usedTokens: 185000 }, telemetry: { latestTps: 88, tps: 60, totalTokens: 123456 }, costUsd: 1, turns: [],
            requests: [{ tps: 40, model: 'Gemini 4 Carbon', timestampMs: 1 }, { tps: null }, { tps: 52 }, { tps: 88 }] }));
    }
  });
  vm.runInContext(nativeUiSource, uiCtx);
  await new Promise(r => setTimeout(r, 30));

  // pinOverview promoted narrow 'small' breakpoint to 'medium' and mounted OverviewPinButton
  assert.equal(overviewBp, 'medium');
  const pinMount = mounted.find(m => m.mount.dataset.agyPowertoolsRoot === 'overview-pin');
  assert.ok(pinMount, 'expected overview-pin button root');
  const pinRendered = expand(pinMount.tree);
  assert.equal(findByTestId(pinRendered, 'agy-overview-pin-btn')?.props['aria-pressed'], true);

  // Composer strip rendered muted + compact indicators AND auto-selected lower weekly quota (18%) with Md3WavyBar
  const ringMount = mounted.find(m => m.mount.dataset.agyPowertoolsRoot === 'ring');
  assert.ok(ringMount, 'expected composer under-strip root');
  const stripTree = expand(ringMount.tree);
  assert.ok(findByTestId(stripTree, 'agy-cache-pill-trigger'), 'rendered composer thermal cache pill');
  assert.ok(findByTestId(stripTree, 'agy-cache-popover'), 'rendered cache warmth popover');
  assert.ok(findByTestId(stripTree, 'agy-cache-pop-desc'), 'rendered plain-language implicit cache explanation');
  const ttlMeta = findByTestId(stripTree, 'agy-cache-ttl-meta');
  assert.ok(ttlMeta, 'rendered calibrated TTL metadata row');
  assert.equal(ttlMeta.props['data-ttl-source'], 'learned');
  const dropCard = findByTestId(stripTree, 'agy-cache-drop-attribution');
  assert.ok(dropCard, 'rendered cache-drop attribution notice');
  assert.equal(dropCard.props['data-drop-cause'], 'prefix_changed');
  assert.equal(findByTestId(stripTree, 'agy-cache-keepalive-status'), null, 'no keep-alive status when cacheKeepAlive is disabled');
  assert.equal(findByTestId(stripTree, 'agy-cache-keepalive-toggle'), null, 'no settings toggle inside status popover');
  assert.equal(findByTestId(stripTree, 'agy-cache-pop-config'), null, 'no settings selects inside status popover');
  const ctxTrigger = findByTestId(stripTree, 'agy-context-ring-trigger');
  assert.equal(ctxTrigger.props['data-indicator-tone'], 'muted');
  assert.equal(ctxTrigger.props['data-indicator-compact'], 'true');
  assert.equal(ctxTrigger.props.style.color, undefined, 'muted mode suppresses red/yellow warning color');

  const quotaTrigger = findByTestId(stripTree, 'agy-composer-quota-trigger');
  assert.ok(quotaTrigger, 'expected composer quota trigger');
  assert.equal(quotaTrigger.props['data-window'], 'weekly');
  assert.equal(quotaTrigger.props['data-percent'], '18');
  assert.ok(findByTestId(stripTree, 'agy-md3-wavy-bar'), 'expected Material 3 wavy quota bar inside popover');
  assert.ok(findByTestId(stripTree, 'agy-composer-quota-win-picker'), 'expected independent window picker inside popover');
  assert.ok(findByTestId(stripTree, 'agy-throughput-sparkline'), 'expected recent speed sparkline in session stats');
  assert.ok(findByTestId(stripTree, 'agy-spark-avg-line'), 'expected dashed average line');

  uiCtx.__agyPowertools.dispose();

  // Dual-ring window: one trigger shows 5h (outer) and weekly (inner) with both percentages.
  delete uiCtx.__agyPowertools;
  mounted.length = 0;
  uiCtx.__agyDashboard.evaluateCacheKeepAliveState = evaluateCacheKeepAliveState;
  const manualCompacts = [];
  uiCtx.__agyNativeAdapter.isConversationIdleForKeepAlive = () => true;
  uiCtx.__agyNativeAdapter.sendBackgroundCompact = async cid => { manualCompacts.push(cid); return { ok: true }; };
  uiCtx.__agyInitialSettings = { ...uiCtx.__agyInitialSettings, cacheKeepAlive: true, cacheKeepAliveMinQuotaPercent: 25, composerQuotaWindow: 'both', composerIndicatorTone: 'semantic', composerIndicatorCompact: false, tokenUnit: 'zh', currency: 'CNY' };
  vm.runInContext(nativeUiSource, uiCtx);
  await new Promise(r => setTimeout(r, 30));
  const dualStrip = expand(mounted.find(m => m.mount.dataset.agyPowertoolsRoot === 'ring').tree);
  assert.ok(findByTestId(dualStrip, 'agy-cache-keepalive-status'), 'rendered foreground keep-alive status when cacheKeepAlive is enabled');
  assert.equal(findByTestId(dualStrip, 'agy-cache-relay-relaunch-btn'), null, 'no relay relaunch button: keep-alive never reroutes the client');
  const dualTrigger = findByTestId(dualStrip, 'agy-composer-quota-trigger');
  assert.equal(dualTrigger.props['data-window'], 'both');
  assert.equal(dualTrigger.props['data-percent'], '18', 'percent stays the lower window for compatibility');
  assert.match(dualTrigger.props['aria-label'], /72% \/ 18%/);
  assert.ok(findByTestId(dualStrip, 'agy-dual-quota-ring'), 'expected concentric dual ring');
  const allText = node => node == null || node === false ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(allText).join(' ') : allText(node.children);
  const statsText = allText(dualStrip);
  assert.equal(findByTestId(dualStrip, 'agy-cache-pill-trigger').props['data-cache-stage'], 'warm');
  assert.match(findByTestId(dualStrip, 'agy-cache-pill-trigger').props.style.color, /--success/);
  assert.match(allText(findByTestId(dualStrip, 'agy-cache-status-banner')), /25%/);
  const manual = findByTestId(dualStrip, 'agy-cache-compact-now-btn');
  assert.equal(manual.props.disabled, false);
  manual.props.onClick();
  assert.deepEqual(manualCompacts, ['conv-pin']);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(statsText, /12\.3万/, 'Chinese token unit');
  assert.match(statsText, /¥6\.70/, 'CNY at the fallback rate until the live rate arrives');
  uiCtx.__agyPowertools.dispose();

});

test('Settings enforces two-step confirmation on reset and supports cross-category keyword search', () => {
  const storage = new Map([['agy-max:settings-cat', 'telemetry']]);
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v))
  };
  let states = [];
  let cursor = 0;
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(c => c != null && c !== false) });
  const R = {
    createElement: h,
    Fragment: ({ children }) => children,
    useState(init) {
      const idx = cursor++;
      if (!(idx in states)) states[idx] = typeof init === 'function' ? init() : init;
      return [states[idx], v => { states[idx] = typeof v === 'function' ? v(states[idx]) : v; }];
    },
    useSyncExternalStore: (_s, g) => g(),
    useEffect() {},
    useRef: v => ({ current: v })
  };
  const expand = node => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
    return { ...node, children: (node.children || []).map(expand) };
  };
  const renderTree = (Comp, props = {}) => { cursor = 0; return expand(Comp(props)); };
  const findByTestId = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) { const f = findByTestId(item, id); if (f) return f; }
      return null;
    }
    if (node.props?.['data-testid'] === id) return node;
    for (const ch of node.children || []) { const f = findByTestId(ch, id); if (f) return f; }
    return null;
  };
  const SimpleWrap = ({ children, ...rest }) => h('div', rest, ...(Array.isArray(children) ? children : [children]));
  const panelCtx = vm.createContext({
    React: R,
    localStorage,
    setTimeout,
    clearTimeout,
    document: { head: { append() {} }, createElement: () => ({ dataset: {}, style: {}, setAttribute() {}, remove() {} }) },
    HC: SimpleWrap, IC: SimpleWrap, JC: SimpleWrap, KC: SimpleWrap, GC: SimpleWrap,
    Uy: ({ children, ...p }) => h('button', p, ...(Array.isArray(children) ? children : [children])),
    XP: p => h('input', { type: 'checkbox', ...p }),
    UP: ({ label, description, rightElement, ...p }) => h('div', p, label, description, rightElement),
    TP: SimpleWrap, VP: SimpleWrap,
    dq: ({ name }) => h('span', null, name),
    k0: SimpleWrap, Sy: SimpleWrap,
    kT: SimpleWrap, lT: SimpleWrap, mT: SimpleWrap, nT: SimpleWrap
  });
  vm.runInContext(prismPanelsSource, panelCtx);
  vm.runInContext(panelsSource, panelCtx);

  const defaults = { enabled: true, language: 'zh-CN', keepOverviewOpen: true, proxyEnabled: false, composerQuota: false };
  let curOpts = { ...defaults, composerQuota: true };
  const changes = [];
  const panels = panelCtx.__agyPanels({
    t: s => s,
    version: '1.4.3',
    defaults,
    hasModuleCenter: true,
    hasModule: () => true,
    activeModuleCount: () => 8,
    modules: () => [],
    options: () => curOpts,
    state: () => ({ contextWindow: { maxTokens: 200000 } }),
    dashboard: () => null,
    account: () => null,
    estimates: () => [],
    settingsError: () => '',
    change: patch => { changes.push(patch); curOpts = { ...curOpts, ...patch }; },
    loadDashboard: async () => {},
    betaProviders: () => [],
    subscribe: () => () => {},
    revision: () => 1
  });

  // 1. Two-step reset confirmation prevents accidental one-click wipe
  let tree = renderTree(panels.Settings);
  const resetBtn1 = findByTestId(tree, 'agy-settings-reset-btn');
  assert.ok(resetBtn1);
  assert.equal(resetBtn1.props['data-confirm'], undefined);
  resetBtn1.props.onClick();
  assert.equal(changes.length, 0, 'first click must only arm confirmation');

  tree = renderTree(panels.Settings);
  assert.equal(findByTestId(tree, 'agy-settings-reset-btn').props['data-confirm'], 'true');
  const cancelBtn = findByTestId(tree, 'agy-settings-reset-cancel');
  assert.ok(cancelBtn, 'armed state should show cancel button');
  cancelBtn.props.onClick();
  assert.equal(changes.length, 0, 'canceling reset must not apply defaults');

  tree = renderTree(panels.Settings);
  assert.equal(findByTestId(tree, 'agy-settings-reset-btn').props['data-confirm'], undefined);
  findByTestId(tree, 'agy-settings-reset-btn').props.onClick();
  tree = renderTree(panels.Settings);
  findByTestId(tree, 'agy-settings-reset-btn').props.onClick();
  assert.equal(changes.length, 1, 'second click confirms and restores defaults');
  assert.deepEqual(JSON.parse(JSON.stringify(changes[0])), defaults);

  // 2. Typing into settings search expands across categories (excluding About release notes)
  tree = renderTree(panels.Settings);
  const searchInput = findByTestId(tree, 'agy-settings-search');
  assert.ok(searchInput);
  searchInput.props.onChange({ target: { value: '代理' } });
  tree = renderTree(panels.Settings);
  assert.equal(findByTestId(tree, 'agy-settings-sections').props['data-searching'], 'true');
  assert.ok(findByTestId(tree, 'agy-setting-row-proxyEnabled'), 'cross-category search exposes proxy section');
  assert.ok(findByTestId(tree, 'agy-setting-row-keepOverviewOpen'), 'cross-category search exposes display section');
  assert.equal(findByTestId(tree, 'agy-setting-row-project'), null, 'search excludes About updates card');
  const findNode = (node, pred) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const item of node) { const f = findNode(item, pred); if (f) return f; } return null; }
    if (pred(node)) return node;
    for (const ch of node.children || []) { const f = findNode(ch, pred); if (f) return f; }
    return null;
  };
  assert.equal(findNode(tree, n => String(n.props?.['data-agy-settings-section'] || '').includes('自定义供应商')), null, 'custom provider settings are gone');
  assert.ok(findByTestId(tree, 'agy-settings-search-clear'));

  // Escape clears search back to Module Bento Grid + active companion drawer
  findByTestId(tree, 'agy-settings-search').props.onKeyDown({ key: 'Escape', stopPropagation() {} });
  tree = renderTree(panels.Settings);
  assert.equal(findByTestId(tree, 'agy-settings-sections'), null);
  assert.ok(findByTestId(tree, 'agy-modules-center'));
  assert.equal(findByTestId(tree, 'agy-module-drawer')?.props?.['data-module-id'], 'telemetry');
  assert.equal(findByTestId(tree, 'agy-setting-row-proxyEnabled'), null);

  // 3. DOM search filter accurately matches multi-token queries, hides non-matching rows/sections/mod-groups, and resets cleanly
  const makeEl = (attrs = {}, textContent = '', children = []) => {
    const map = new Map(Object.entries(attrs));
    return {
      children,
      textContent,
      getAttribute: k => map.get(k) ?? null,
      setAttribute: (k, v) => map.set(k, String(v)),
      removeAttribute: k => map.delete(k),
      querySelector: sel => {
        if (sel === '.agy-card') return children.find(c => c.getAttribute('class') === 'agy-card') || null;
        if (sel === '[data-testid^="agy-setting-row-"]') return children.find(c => String(c.getAttribute('data-testid') || '').startsWith('agy-setting-row-')) || null;
        return null;
      },
      querySelectorAll: sel => {
        if (sel === '[data-agy-settings-section]') return children.filter(c => c.getAttribute('data-agy-settings-section') != null);
        return [];
      }
    };
  };
  const rowBell = makeEl({ 'data-testid': 'agy-setting-row-sidebarFocusBell' }, '侧栏运行中会话铃铛 展开优先事项');
  const rowTint = makeEl({ 'data-testid': 'agy-setting-row-userBubbleTint' }, '用户消息气泡着色 气泡底色');
  const cardDisplay = makeEl({ class: 'agy-card' }, '', [rowBell, rowTint]);
  const secDisplay = makeEl({ 'data-agy-settings-section': '界面与显示' }, '', [cardDisplay]);
  const modNav = makeEl({ 'data-agy-mod-group': 'workspace-nav' }, '', [secDisplay]);

  const rowProxy = makeEl({ 'data-testid': 'agy-setting-row-proxyEnabled' }, '启用本地代理 HTTP SOCKS5');
  const cardProxy = makeEl({ class: 'agy-card' }, '', [rowProxy]);
  const secProxy = makeEl({ 'data-agy-settings-section': '网络代理' }, '', [cardProxy]);
  const modProxy = makeEl({ 'data-agy-mod-group': 'proxy' }, '', [secProxy]);

  const allNodes = [modNav, secDisplay, cardDisplay, rowBell, rowTint, modProxy, secProxy, cardProxy, rowProxy];
  const mockRoot = {
    querySelectorAll: sel => {
      if (sel === '[data-agy-search-hidden="1"]') return allNodes.filter(n => n.getAttribute('data-agy-search-hidden') === '1');
      if (sel === '[data-agy-settings-section]') return [secDisplay, secProxy];
      if (sel === '[data-agy-mod-group]') return [modNav, modProxy];
      return [];
    }
  };

  assert.equal(panels.applySettingsSearchDom(mockRoot, '侧栏 铃铛'), 1);
  assert.equal(rowBell.getAttribute('data-agy-search-hidden'), null);
  assert.equal(rowTint.getAttribute('data-agy-search-hidden'), '1');
  assert.equal(secDisplay.getAttribute('data-agy-search-hidden'), null);
  assert.equal(modNav.getAttribute('data-agy-search-hidden'), null);
  assert.equal(secProxy.getAttribute('data-agy-search-hidden'), '1');
  assert.equal(modProxy.getAttribute('data-agy-search-hidden'), '1');

  assert.equal(panels.applySettingsSearchDom(mockRoot, '不存在的关键词xyz'), 0);
  assert.equal(secDisplay.getAttribute('data-agy-search-hidden'), '1');
  assert.equal(modNav.getAttribute('data-agy-search-hidden'), '1');
  assert.equal(secProxy.getAttribute('data-agy-search-hidden'), '1');
  assert.equal(modProxy.getAttribute('data-agy-search-hidden'), '1');

  assert.equal(panels.applySettingsSearchDom(mockRoot, ''), null);
  assert.equal(allNodes.every(n => n.getAttribute('data-agy-search-hidden') == null), true);
});

test('Inline Codex-style quota ring mounts beside model-selector-trigger with pure SVG ring, portal tooltip, and no duplicate under-strip trigger', async () => {
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(c => c != null && c !== false) });
  const R = { createElement: h, Fragment: ({ children }) => children };
  const SimpleWrap = ({ children, ...p }) => h('div', p, ...(Array.isArray(children) ? children : [children]));
  const expand = node => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
    return { ...node, children: (node.children || []).map(expand) };
  };
  const findByTestId = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) { const f = findByTestId(item, id); if (f) return f; }
      return null;
    }
    if (node.props?.['data-testid'] === id) return node;
    return findByTestId(node.children || [], id);
  };
  const collectNodes = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const item of node) collectNodes(item, pred, out); return out; }
    if (pred(node)) out.push(node);
    for (const c of node.children || []) collectNodes(c, pred, out);
    return out;
  };
  const collectText = node => {
    if (node == null || node === false) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join(' ');
    return collectText(node.children || []);
  };

  const mounted = [];
  const leftControls = {
    isConnected: true,
    children: [],
    insertBefore(m) { m.isConnected = true; this.children.push(m); },
    contains: el => el === modelTrigger
  };
  const composerCard = {
    isConnected: true,
    parentElement: { insertBefore(m) { m.isConnected = true; } },
    nextSibling: null,
    querySelector: () => null
  };
  leftControls.parentElement = composerCard;
  const modelTrigger = {
    isConnected: true,
    textContent: 'Gemini 4 Neon Extra High',
    parentElement: leftControls,
    nextSibling: null,
    closest: s => (s === '.surface-composer-card' ? composerCard : null)
  };
  const uiDoc = {
    readyState: 'complete',
    title: 'Antigravity',
    head: { append() {} },
    body: {},
    documentElement: {
      style: { setProperty() {}, removeProperty() {} },
      toggleAttribute() {},
      removeAttribute() {}
    },
    createElement: () => ({ dataset: {}, style: {}, remove() {} }),
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: sel => (sel === '[data-testid="model-selector-trigger"]' ? [modelTrigger] : [])
  };
  const resetFutureSec = Math.floor((Date.now() + 2 * 3600 * 1000) / 1000);
  const uiCtx = vm.createContext({
    document: uiDoc,
    window: { addEventListener() {} },
    getComputedStyle: el => (el === leftControls ? { display: 'flex', flexDirection: 'row' } : { display: 'block', flexDirection: 'column' }),
    location: { pathname: '/c/conv-inline-quota', search: '' },
    navigator: { userAgent: 'Antigravity/2.36.0' },
    MutationObserver: class { observe() {} disconnect() {} },
    AbortController, URL, URLSearchParams, queueMicrotask, console,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    React: { createElement: h, Fragment: R.Fragment, useState: v => [typeof v === 'function' ? v() : v, () => {}], useEffect() {}, useId: () => 'q1', useSyncExternalStore: (_s, g) => g() },
    __agyDashboard: { cacheObservation: () => null },
    ReactDOM: {
      createRoot(mount) {
        const rec = { mount, tree: null };
        mounted.push(rec);
        return { render(el) { rec.tree = el; }, unmount() {} };
      }
    },
    HC: SimpleWrap, IC: SimpleWrap, JC: SimpleWrap, KC: SimpleWrap, GC: SimpleWrap,
    Uy: ({ children, ...p }) => h('button', p, ...(Array.isArray(children) ? children : [children])),
    dq: ({ name }) => h('span', null, name),
    k0: SimpleWrap, Sy: SimpleWrap,
    __agyNativeDefaults: DEFAULT_SETTINGS,
    __agyInitialSettings: {
      enabled: true,
      composerQuota: true,
      composerQuotaWindow: 'auto',
      composerIndicatorTone: 'semantic'
    },
    __agyNativeAdapter: {
      wrap: el => el,
      installPage: () => true,
      composerCascadeId: () => 'conv-inline-quota',
      service: () => ({
        retrieveUserQuotaSummary: async () => ({
          response: {
            groups: [{
              // A dedicated Carbon pool listed first must not be shown for plain Gemini models.
              displayName: 'Gemini 4 Carbon',
              buckets: [
                { bucketId: 'carbon-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.05 } },
                { bucketId: 'carbon-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.5 } }
              ]
            }, {
              displayName: 'Gemini Models',
              buckets: [
                { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.78 }, resetTime: { seconds: resetFutureSec, nanos: 0 } },
                { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.92 } }
              ]
            }, {
              displayName: 'Claude/GPT Models',
              buckets: [
                { bucketId: 'claude-5h', window: '5h', remaining: { case: 'remainingFraction', value: 1 } },
                { bucketId: 'claude-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.95 } }
              ]
            }]
          }
        })
      })
    },
    __agyPowertoolsHost(raw) {
      const req = JSON.parse(raw);
      queueMicrotask(() => uiCtx.__agyPowertoolsReceive?.(req.id, req.method === 'settings.get'
        ? uiCtx.__agyInitialSettings
        : { conversationId: 'conv-inline-quota', contextWindow: { usedPercent: 35, categories: [] }, telemetry: { latestTps: 65 }, turns: [] }));
    }
  });
  vm.runInContext(nativeUiSource, uiCtx);
  await new Promise(r => setTimeout(r, 30));

  const inlineMount = mounted.find(m => m.mount.dataset.agyPowertoolsRoot === 'composer-quota');
  assert.ok(inlineMount, 'expected inline composer-quota root beside model-selector-trigger');
  assert.ok(leftControls.children.includes(inlineMount.mount), 'inline quota mount must insert into left flex controls');

  const inlineTree = expand(inlineMount.tree);
  const trigger = findByTestId(inlineTree, 'agy-composer-quota-trigger');
  assert.ok(trigger, 'expected inline quota trigger button');
  assert.equal(trigger.props['data-placement'], 'composer-inline');
  assert.equal(trigger.props['data-percent'], '78');
  assert.equal(trigger.props['data-window'], '5h');
  assert.equal(trigger.props['data-tone-level'], 'normal');
  assert.equal(trigger.props['data-tooltip-id'], 'agy-quota-tip-q1');
  assert.ok(String(trigger.props['data-tip'] || '').includes('78%'), 'tooltip data-tip should include remaining %');

  // Verify pure Codex Kc0j SVG ring geometry (2 circles with pathLength=100, no inner lightning path)
  const svgs = collectNodes(trigger, n => n.type === 'svg');
  assert.equal(svgs.length, 1);
  const circles = collectNodes(svgs[0], n => n.type === 'circle');
  const paths = collectNodes(svgs[0], n => n.type === 'path');
  assert.equal(circles.length, 2, 'Codex ring uses exactly track + progress circles');
  assert.equal(paths.length, 0, 'Codex ring omits inner lightning path');
  assert.equal(circles[1].props.pathLength, 100);
  assert.equal(circles[1].props.strokeDashoffset, 22);

  // Portal tooltip & animated Bezier wavy bar popover are rendered cleanly
  const tipNode = findByTestId(inlineTree, 'agy-composer-quota-tooltip');
  assert.ok(tipNode, 'expected portal tooltip content');
  assert.ok(collectText(tipNode).includes('78%'));

  const activeGroup = findByTestId(inlineTree, 'agy-composer-quota-group-1');
  const inactiveGroup = findByTestId(inlineTree, 'agy-composer-quota-group-2');
  assert.equal(findByTestId(inlineTree, 'agy-composer-quota-group-0')?.props['data-active'], 'false', 'Carbon pool is not the Gemini pool');
  assert.equal(activeGroup?.props['data-active'], 'true');
  assert.equal(inactiveGroup?.props['data-active'], 'false');

  const trackedBucket = findByTestId(inlineTree, 'agy-composer-quota-bucket-1-5h');
  const secondaryBucket = findByTestId(inlineTree, 'agy-composer-quota-bucket-1-weekly');
  assert.equal(trackedBucket?.props['data-tracked'], 'true', 'auto mode should mark the tracked lower bucket');
  assert.equal(secondaryBucket?.props['data-tracked'], undefined);

  const trackedBar = findByTestId(trackedBucket, 'agy-md3-wavy-bar');
  assert.equal(trackedBar?.props['data-percent'], '78');
  assert.equal(trackedBar?.props['data-active'], 'true');
  assert.equal(trackedBar?.props['data-animated'], 'true');
  assert.equal(trackedBar?.props['data-tracked'], 'true');
  const trackedSvg = collectNodes(trackedBar, n => n.type === 'svg')[0];
  assert.equal(trackedSvg?.props.preserveAspectRatio, 'xMinYMid meet', 'wave SVG must preserve exact aspect ratio');
  const trackedPath = collectNodes(trackedSvg, n => n.type === 'path')[0];
  assert.ok(String(trackedPath?.props.d || '').includes(' Q ') && String(trackedPath?.props.d || '').includes(' T '), 'wave should use smooth periodic Bezier curves');
  assert.equal(collectNodes(trackedBar, n => n.type === 'circle').length, 0, 'must not render colliding end stop-dot');
  assert.equal(collectNodes(trackedBar, n => n.props?.className === 'agy-wavy-rest').length, 1);

  const fullInactiveBar = findByTestId(findByTestId(inlineTree, 'agy-composer-quota-bucket-2-5h'), 'agy-md3-wavy-bar');
  assert.equal(fullInactiveBar?.props['data-percent'], '100');
  assert.equal(fullInactiveBar?.props['data-active'], 'false');
  assert.equal(fullInactiveBar?.props['data-animated'], 'false');
  assert.equal(collectNodes(fullInactiveBar, n => n.props?.className === 'agy-wavy-rest').length, 0, '100% bar should omit remainder track');

  const highInactiveBar = findByTestId(findByTestId(inlineTree, 'agy-composer-quota-bucket-2-weekly'), 'agy-md3-wavy-bar');
  assert.equal(highInactiveBar?.props['data-percent'], '95');
  assert.equal(collectNodes(highInactiveBar, n => n.props?.className === 'agy-wavy-rest').length, 1);
  assert.equal(collectNodes(highInactiveBar, n => n.type === 'circle').length, 0);

  // Bottom action row removes accidental underline and uses full-row pill styling
  const openBtn = findByTestId(inlineTree, 'agy-composer-quota-open-tab');
  assert.ok(String(openBtn?.props.className || '').includes('agy-qpop-footer-btn'));
  assert.equal(openBtn?.props.style?.textDecoration, 'none');

  // Under-strip must NOT render a duplicate quota trigger when inline ring is mounted
  const underMount = mounted.find(m => m.mount.dataset.agyPowertoolsRoot === 'ring');
  assert.ok(underMount);
  const underTree = expand(underMount.tree);
  assert.equal(findByTestId(underTree, 'agy-composer-quota-trigger'), null, 'must not duplicate quota trigger in under-strip');

  uiCtx.__agyPowertools.dispose();

  // Dual-ring window also applies to the inline ring.
  delete uiCtx.__agyPowertools;
  mounted.length = 0;
  uiCtx.__agyInitialSettings = { ...uiCtx.__agyInitialSettings, composerQuotaWindow: 'both' };
  vm.runInContext(nativeUiSource, uiCtx);
  await new Promise(r => setTimeout(r, 30));
  const dualInline = expand(mounted.find(m => m.mount.dataset.agyPowertoolsRoot === 'composer-quota').tree);
  const dualInlineTrigger = findByTestId(dualInline, 'agy-composer-quota-trigger');
  assert.equal(dualInlineTrigger.props['data-window'], 'both');
  assert.ok(findByTestId(dualInline, 'agy-dual-quota-ring'), 'inline dual ring');
  assert.match(String(dualInlineTrigger.props['data-tip']), /5h 78% · /);
  uiCtx.__agyPowertools.dispose();
});

test('composer quota popover automatically force-refreshes each time it opens and deduplicates in-flight refreshes', async () => {
  const h = (type, props, ...children) => {
    const flat = children.flat(Infinity).filter(x => x !== false && x !== null && x !== undefined);
    return { type, props: { ...(props || {}), children: flat }, children: flat };
  };
  const Fragment = Symbol('Fragment');
  const SimpleWrap = ({ children }) => children;
  const hookStore = new Map();
  let curHooks = [];
  let hookIdx = 0;
  let capturedHcProps = [];
  const expandStateful = (node, pathKey = 'root') => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((c, idx) => expandStateful(c, `${pathKey}[${idx}]`));
    if (typeof node.type === 'function') {
      const key = `${pathKey}:${node.type.name || 'anon'}`;
      if (!hookStore.has(key)) hookStore.set(key, []);
      curHooks = hookStore.get(key);
      hookIdx = 0;
      return expandStateful(node.type(node.props || {}), key);
    }
    return { ...node, children: (node.children || []).map((c, idx) => expandStateful(c, `${pathKey}.${idx}`)) };
  };
  const findByTestId = (n, id) => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) return n.map(c => findByTestId(c, id)).find(Boolean) || null;
    if (n.props?.['data-testid'] === id) return n;
    return (n.children || []).map(c => findByTestId(c, id)).find(Boolean) || null;
  };

  const quotaCalls = [];
  let quotaFraction = 0.86;
  let holdNext = false;
  let releasePending = null;
  const mounted = [];
  const leftControls = {
    isConnected: true,
    children: [],
    insertBefore(m) { m.isConnected = true; this.children.push(m); },
    contains: el => el === modelTrigger
  };
  const composerCard = {
    isConnected: true,
    parentElement: { insertBefore(m) { m.isConnected = true; } },
    nextSibling: null,
    querySelector: () => null
  };
  leftControls.parentElement = composerCard;
  const modelTrigger = {
    isConnected: true,
    textContent: 'Gemini 4 Neon',
    parentElement: leftControls,
    nextSibling: null,
    closest: s => (s === '.surface-composer-card' ? composerCard : null)
  };
  const uiDoc = {
    readyState: 'complete',
    title: 'Antigravity',
    head: { append() {} },
    body: {},
    documentElement: {
      style: { setProperty() {}, removeProperty() {} },
      toggleAttribute() {},
      removeAttribute() {}
    },
    createElement: () => ({ dataset: {}, style: {}, remove() {} }),
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: sel => (sel === '[data-testid="model-selector-trigger"]' ? [modelTrigger] : [])
  };
  const uiCtx = vm.createContext({
    document: uiDoc,
    window: { addEventListener() {}, removeEventListener() {} },
    getComputedStyle: el => (el === leftControls ? { display: 'flex', flexDirection: 'row' } : { display: 'block', flexDirection: 'column' }),
    location: { pathname: '/c/conv-quota-auto', search: '' },
    navigator: { userAgent: 'Antigravity/2.36.0' },
    MutationObserver: class { observe() {} disconnect() {} },
    AbortController, URL, URLSearchParams, queueMicrotask, console,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    React: {
      createElement: h,
      Fragment,
      useState(init) {
        const i = hookIdx++;
        if (!(i in curHooks)) curHooks[i] = typeof init === 'function' ? init() : init;
        const hooks = curHooks;
        return [hooks[i], v => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v; }];
      },
      useRef(init) {
        const i = hookIdx++;
        if (!(i in curHooks)) curHooks[i] = { current: init };
        return curHooks[i];
      },
      useEffect(fn) {
        const i = hookIdx++;
        if (!(i in curHooks)) { curHooks[i] = true; fn(); }
      },
      useId: () => 'qauto',
      useSyncExternalStore: (_s, g) => g()
    },
    __agyDashboard: { cacheObservation: () => null },
    ReactDOM: {
      createRoot(mount) {
        const rec = { mount, tree: null };
        mounted.push(rec);
        return { render(el) { rec.tree = el; }, unmount() {} };
      }
    },
    HC: props => { capturedHcProps.push(props); return props.children; },
    IC: SimpleWrap, JC: SimpleWrap, KC: SimpleWrap, GC: SimpleWrap,
    Uy: ({ children, ...p }) => h('button', p, ...(Array.isArray(children) ? children : [children])),
    dq: ({ name, className }) => h('span', { className }, name),
    k0: SimpleWrap, Sy: SimpleWrap,
    __agyNativeDefaults: DEFAULT_SETTINGS,
    __agyInitialSettings: { enabled: true, composerQuota: true, composerQuotaWindow: 'auto', composerIndicatorTone: 'semantic' },
    __agyNativeAdapter: {
      wrap: el => el,
      installPage: () => true,
      composerCascadeId: () => 'conv-quota-auto',
      service: () => ({
        retrieveUserQuotaSummary: arg => {
          quotaCalls.push({ forceRefresh: Boolean(arg?.forceRefresh) });
          const buildReply = () => ({
            response: {
              groups: [{
                displayName: 'Gemini Models',
                buckets: [{ bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: quotaFraction } }]
              }]
            }
          });
          if (holdNext) {
            holdNext = false;
            return new Promise(resolve => { releasePending = () => resolve(buildReply()); });
          }
          return Promise.resolve(buildReply());
        }
      })
    },
    __agyPowertoolsHost(raw) {
      const req = JSON.parse(raw);
      queueMicrotask(() => uiCtx.__agyPowertoolsReceive?.(req.id, req.method === 'settings.get'
        ? uiCtx.__agyInitialSettings
        : { conversationId: 'conv-quota-auto', contextWindow: { usedPercent: 20, categories: [] }, telemetry: {}, turns: [] }));
    }
  });

  vm.runInContext(nativeUiSource, uiCtx);
  await new Promise(r => setTimeout(r, 30));
  const inlineMount = mounted.find(m => m.mount.dataset.agyPowertoolsRoot === 'composer-quota');
  assert.ok(inlineMount);

  capturedHcProps = [];
  let tree = expandStateful(inlineMount.tree);
  const baseCalls = quotaCalls.length;
  assert.equal(quotaCalls.filter(c => c.forceRefresh).length, 0, 'closed popover must not force-refresh');
  assert.equal(capturedHcProps[0].open, false);

  // Opening the popover immediately force-refreshes, spins icon, and deduplicates overlapping opens
  quotaFraction = 0.72;
  holdNext = true;
  capturedHcProps[0].onOpenChange(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(quotaCalls.length, baseCalls + 1);
  assert.equal(quotaCalls.at(-1).forceRefresh, true);

  capturedHcProps = [];
  tree = expandStateful(inlineMount.tree);
  const busyBtn = findByTestId(tree, 'agy-composer-quota-refresh');
  assert.equal(busyBtn.props.disabled, true);
  assert.equal(busyBtn.children[0].props.className, 'animate-spin');
  capturedHcProps[0].onOpenChange(true);
  await Promise.resolve();
  assert.equal(quotaCalls.length, baseCalls + 1, 'in-flight refresh must deduplicate');

  releasePending();
  await new Promise(r => setTimeout(r, 30));
  capturedHcProps = [];
  tree = expandStateful(inlineMount.tree);
  assert.equal(findByTestId(tree, 'agy-composer-quota-refresh').props.disabled, false);
  assert.equal(findByTestId(tree, 'agy-composer-quota-trigger').props['data-percent'], '72');

  // Closing does not refresh; reopening triggers another fresh forceRefresh
  capturedHcProps[0].onOpenChange(false);
  await Promise.resolve();
  assert.equal(quotaCalls.length, baseCalls + 1);

  quotaFraction = 0.64;
  capturedHcProps = [];
  expandStateful(inlineMount.tree);
  capturedHcProps[0].onOpenChange(true);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(quotaCalls.length, baseCalls + 2);
  assert.equal(quotaCalls.at(-1).forceRefresh, true);
  tree = expandStateful(inlineMount.tree);
  assert.equal(findByTestId(tree, 'agy-composer-quota-trigger').props['data-percent'], '64');

  uiCtx.__agyPowertools.dispose();
});
