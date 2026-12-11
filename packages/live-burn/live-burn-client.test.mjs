import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { pricingKey as serverPricingKey, estimateCost as serverEstimateCost } from '../../lib/pricing.mjs';
import { requestQuotaPoolKey } from '../../lib/dashboard.mjs';

const CLIENT_SRC = readFileSync(new URL('./live-burn.js', import.meta.url), 'utf8');
const TEST_SRC = readFileSync(new URL('./live-burn-client.test.mjs', import.meta.url), 'utf8');

function loadFactoryInVm(extraGlobals = {}) {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    RegExp,
    Error,
    Promise,
    JSON,
    Infinity,
    NaN,
    isFinite,
    ...extraGlobals
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(CLIENT_SRC, sandbox, { filename: 'packages/live-burn/live-burn.js' });
  return { createLiveBurn: sandbox.__agyCreateLiveBurn, sandbox };
}

function createFakeDom({ reducedMotion = false, visibilityState = 'visible' } = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const headChildren = [];
  const docElAttrs = new Map();
  const mqlListeners = new Set();
  const observedResizes = [];
  const observedMutations = [];
  let rafSeq = 0;
  const rafQueue = new Map();

  function addListener(map, type, fn) {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  }
  function removeListener(map, type, fn) {
    map.get(type)?.delete(fn);
  }
  function makeClassList() {
    const set = new Set();
    return {
      add: (...cls) => cls.forEach(c => set.add(c)),
      remove: (...cls) => cls.forEach(c => set.delete(c)),
      contains: c => set.has(c),
      size: () => set.size
    };
  }
  function makeElement(tag) {
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      dataset: {},
      className: '',
      classList: makeClassList(),
      textContent: '',
      children,
      style: {
        _vars: {},
        setProperty(k, v) { this._vars[k] = v; }
      },
      offsetWidth: 120,
      width: 0,
      height: 0,
      appendChild(child) {
        child.parentElement = el;
        children.push(child);
        return child;
      },
      remove() {
        const idx = headChildren.indexOf(el);
        if (idx >= 0) headChildren.splice(idx, 1);
        if (el.parentElement?.children) {
          const ci = el.parentElement.children.indexOf(el);
          if (ci >= 0) el.parentElement.children.splice(ci, 1);
        }
      },
      setAttribute(k, v) { docElAttrs.set(k, v); },
      getAttribute(k) { return docElAttrs.get(k) || ''; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { left: 10, top: 10, width: 320, height: 180 }; },
      addEventListener() {},
      removeEventListener() {},
      getContext() {
        return {
          setTransform() {},
          clearRect() {},
          save() {},
          restore() {},
          beginPath() {},
          arc() {},
          stroke() {},
          fill() {},
          moveTo() {},
          lineTo() {},
          closePath() {},
          translate() {},
          rotate() {}
        };
      }
    };
    return el;
  }

  const head = {
    children: headChildren,
    appendChild(el) {
      el.parentElement = head;
      headChildren.push(el);
      return el;
    }
  };

  const doc = {
    visibilityState,
    head,
    documentElement: makeElement('html'),
    createElement: tag => makeElement(tag),
    addEventListener: (t, fn) => addListener(docListeners, t, fn),
    removeEventListener: (t, fn) => removeListener(docListeners, t, fn),
    _dispatch(type) {
      for (const fn of [...(docListeners.get(type) || [])]) fn({ type });
    }
  };

  const mql = {
    matches: reducedMotion,
    addEventListener: (_t, fn) => mqlListeners.add(fn),
    removeEventListener: (_t, fn) => mqlListeners.delete(fn),
    _setMatches(val) {
      mql.matches = Boolean(val);
      for (const fn of [...mqlListeners]) fn({ matches: mql.matches });
    }
  };

  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observedResizes.push(this);
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observedMutations.push(this);
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }

  const win = {
    devicePixelRatio: 3,
    matchMedia: q => (q.includes('prefers-reduced-motion') ? mql : { matches: false }),
    getComputedStyle: () => ({
      getPropertyValue: name => ({
        '--primary': '#2563eb',
        '--warning': '#d97706',
        '--error': '#dc2626',
        '--success': '#059669'
      })[name] || ''
    }),
    requestAnimationFrame: cb => {
      const id = ++rafSeq;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: id => {
      rafQueue.delete(id);
    },
    addEventListener: (t, fn) => addListener(winListeners, t, fn),
    removeEventListener: (t, fn) => removeListener(winListeners, t, fn),
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    _dispatch(type) {
      for (const fn of [...(winListeners.get(type) || [])]) fn({ type });
    },
    _flushRafFrame(ts) {
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb(ts);
    },
    _rafCount: () => rafQueue.size
  };

  return {
    doc,
    win,
    mql,
    headChildren,
    docListeners,
    winListeners,
    mqlListeners,
    observedResizes,
    observedMutations,
    makeElement
  };
}

function createFakeReduxStore(initialSummaries = {}, initialExternalSummaries = undefined) {
  let state = {
    trajectorySummaries: initialExternalSummaries !== undefined
      ? { summaries: initialSummaries, externalSummaries: initialExternalSummaries }
      : { summaries: initialSummaries }
  };
  const subs = new Set();
  return {
    getState: () => state,
    subscribe: fn => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    _setSummaries(nextSummaries) {
      state = {
        trajectorySummaries: {
          ...state.trajectorySummaries,
          summaries: nextSummaries
        }
      };
      for (const fn of [...subs]) fn();
    },
    _setExternalSummaries(nextExternalSummaries) {
      state = {
        trajectorySummaries: {
          ...state.trajectorySummaries,
          externalSummaries: nextExternalSummaries
        }
      };
      for (const fn of [...subs]) fn();
    },
    _dispatchNoop() {
      // Unrelated action: summaries & externalSummaries references unchanged.
      state = { ...state, unrelatedTick: (state.unrelatedTick || 0) + 1 };
      for (const fn of [...subs]) fn();
    },
    _subCount: () => subs.size
  };
}

function createFakeProvider(cid, initialState) {
  let current = initialState;
  const subs = new Set();
  return {
    conversationId: cid,
    provider: {
      getState: () => current,
      onDidChange: fn => {
        subs.add(fn);
        return () => subs.delete(fn);
      }
    },
    _update(nextState) {
      current = nextState;
      for (const fn of [...subs]) fn();
    },
    _subCount: () => subs.size
  };
}

function createMiniReact() {
  const Fragment = Symbol('Fragment');
  const cleanups = [];
  const pendingEffects = [];
  const storeSubs = [];
  let mountedRefs = new Map();

  function h(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity).filter(c => c !== false && c !== null && c !== undefined) };
  }

  function renderNode(node, refTargets) {
    if (!node || typeof node !== 'object') return node;
    const withChildren = node.children?.length
      ? { ...node.props, children: node.children.length === 1 ? node.children[0] : node.children }
      : node.props;
    if (typeof node.type === 'function') {
      return renderNode(node.type(withChildren), refTargets);
    }
    if (node.type?.$$memo && typeof node.type.render === 'function') {
      return renderNode(node.type.render(withChildren), refTargets);
    }
    if (node.props?.ref && typeof node.props.ref === 'object') {
      const target = refTargets[node.props['data-testid']] || refTargets[node.type] || null;
      if (target) node.props.ref.current = target;
    }
    return {
      ...node,
      children: (node.children || []).map(c => renderNode(c, refTargets))
    };
  }

  function renderTree(node, refTargets = {}) {
    const out = renderNode(node, refTargets);
    while (pendingEffects.length) {
      const fn = pendingEffects.shift();
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    }
    return out;
  }

  function findByTestId(tree, testId) {
    if (!tree || typeof tree !== 'object') return null;
    if (tree.props?.['data-testid'] === testId) return tree;
    for (const c of tree.children || []) {
      const hit = findByTestId(c, testId);
      if (hit) return hit;
    }
    return null;
  }

  function collectText(tree) {
    if (tree == null || typeof tree === 'boolean') return '';
    if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
    if (Array.isArray(tree)) return tree.map(collectText).join('');
    return (tree.children || []).map(collectText).join('');
  }

  const R = {
    Fragment,
    createElement: h,
    memo(fn) {
      return { $$memo: true, render: fn };
    },
    useSyncExternalStore(sub, getSnap) {
      const unsub = sub(() => {});
      storeSubs.push(unsub);
      return getSnap();
    },
    useRef(init) {
      const ref = { current: init };
      mountedRefs.set(ref, true);
      return ref;
    },
    useEffect(fn) {
      pendingEffects.push(fn);
    },
    _unmountAll() {
      pendingEffects.length = 0;
      while (cleanups.length) {
        const fn = cleanups.pop();
        try { fn(); } catch {}
      }
      while (storeSubs.length) {
        const fn = storeSubs.pop();
        try { fn(); } catch {}
      }
      mountedRefs.clear();
    }
  };

  return { R, h, renderTree, findByTestId, collectText };
}

const SAMPLE_RATES = [
  { model: 'gemini-4-carbon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 } },
  { model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15 },
  { model: 'gemini-4-hydrogen', input: 1.5, cache: 0.075, output: 7.5 },
  { model: 'claude-opus-5-5', input: 4, cache: 0.2, output: 20 },
  { model: 'gemini-nano-banana-3', input: 1.5, cache: 0.15, output: 7.5, imageOutput: 30, imageResolutions: { '1k': 0.0336, '2k': 0.0504 } }
];

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// 1. Static guardrails: zero U+00B7, Scheme 3 only (no liveBurnStyle bloat), bare Node VM
// ---------------------------------------------------------------------------

test('live-burn client source and test contain zero U+00B7 middle dots and stay Scheme-3 KISS', () => {
  assert.equal(CLIENT_SRC.includes('\u00b7'), false, 'live-burn.js must not contain U+00B7');
  assert.equal(TEST_SRC.includes('\u00b7'), false, 'live-burn-client.test.mjs must not contain U+00B7');
  assert.equal(CLIENT_SRC.includes('liveBurnStyle'), false, 'liveBurnStyle must not be present');
  assert.equal(CLIENT_SRC.includes('odometer'), false, 'scheme 1 odometer code must not be present');
  assert.equal(CLIENT_SRC.includes('mode-thermal'), false, 'scheme 2 thermal code must not be present');
  assert.equal(CLIENT_SRC.includes('mode-terminal'), false, 'scheme 4 terminal code must not be present');
});

test('loads cleanly in minimal Node VM without window, matchMedia, ResizeObserver, or rAF', () => {
  const { createLiveBurn } = loadFactoryInVm();
  assert.equal(typeof createLiveBurn, 'function');
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });
  assert.equal(engine.getDebugState().active, true);
  assert.equal(engine.getDebugState().motionProfile.tier, 'full');
  engine.dispose();
  assert.equal(engine.getDebugState().disposed, true);
});

// ---------------------------------------------------------------------------
// 2. Client pricing mirror (pricingKey, estimateCost, until/next)
// ---------------------------------------------------------------------------

test('client pricing mirror matches lib/pricing.mjs including aliases and until/next transitions', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const engine = createLiveBurn({ options: () => ({ enabled: true }) });
  const { pricingKey, estimateCostClient } = engine.getDebugState()._helpers;

  const aliasCases = [
    { model: 'Orchestrator (Neon)' },
    { model: 'Orchestrator', role: 'execution' },
    { model: 'Claude Opus 5.5 (High)' },
    { model: 'Nano Banana 3 (2k)' },
    { model: 'gemini-3.8-flash (low)' },
    { model: 'gemini-flash-worker-agy' },
    { model: 'gemini-4-carbon (Medium)' }
  ];
  for (const req of aliasCases) {
    assert.equal(pricingKey(req), serverPricingKey(req), `pricingKey mismatch for ${JSON.stringify(req)}`);
  }

  const beforeUntil = {
    model: 'Gemini 4 Carbon (High)',
    timestampMs: Date.parse('2026-11-30T23:59:00Z'),
    inputTokens: 100000,
    cacheReadTokens: 200000,
    outputTokens: 50000
  };
  const afterUntil = {
    ...beforeUntil,
    timestampMs: Date.parse('2026-12-01T00:00:00Z')
  };

  const clientBefore = estimateCostClient(beforeUntil, SAMPLE_RATES);
  const serverBefore = serverEstimateCost(beforeUntil, SAMPLE_RATES);
  assert.equal(clientBefore, serverBefore);
  assert.ok(Math.abs(clientBefore - (0.2 + 0.02 + 0.5)) < 1e-9);

  const clientAfter = estimateCostClient(afterUntil, SAMPLE_RATES);
  const serverAfter = serverEstimateCost(afterUntil, SAMPLE_RATES);
  assert.equal(clientAfter, serverAfter);
  assert.ok(Math.abs(clientAfter - (0.4 + 0.04 + 1.0)) < 1e-9);

  const imageReq = {
    model: 'Nano Banana 3',
    imageResolution: '2k',
    imageCount: 2,
    inputTokens: 1000,
    cacheReadTokens: 0,
    outputTokens: 0,
    timestampMs: Date.parse('2026-12-05T00:00:00Z')
  };
  assert.equal(estimateCostClient(imageReq, SAMPLE_RATES), serverEstimateCost(imageReq, SAMPLE_RATES));

  engine.dispose();
});

// ---------------------------------------------------------------------------
// 3. Layer 1 conservative O(delta) estimation, monotonicity, model fallback, freeze & reconciliation
// ---------------------------------------------------------------------------

test('layer 1 estimates conservatively (x0.92), stays monotonic, resolves fallback models, and freezes 8s against flash-back', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const prov = createFakeProvider('chat-1', {
    conversationId: 'chat-1',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [],
      generatorMetadatasInSlice: []
    }
  });

  let opts = { enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling' };
  const engine = createLiveBurn({
    options: () => opts,
    hasModule: () => true,
    currentId: () => 'chat-1',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'chat-1', provider: prov.provider, selectedModel: { label: 'Claude Opus 5.5 (High)' } }],
      capabilities: () => ({ model: 'gemini-4-neon' })
    }
  });

  engine.ingestDashboard({
    updatedAtMs: Date.now(),
    requests: [],
    pricing: { rates: SAMPLE_RATES }
  });

  // Tick 1: streaming CJK + ASCII + thinking + toolCall, model via chatModel.modelName
  const text1 = '你好世界'.repeat(25) + 'const total = 42;\n'.repeat(10); // 100 CJK (62) + ASCII
  prov._update({
    conversationId: 'chat-1',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 2,
        step: {
          case: 'plannerResponse',
          value: {
            response: text1,
            thinking: 'plan step one',
            toolCalls: [{ name: 'read_file', argumentsJson: '{"path":"a.js"}' }]
          }
        }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  const s1 = engine.getDebugState().streams['chat-1'];
  assert.ok(s1, 'stream slot should exist');
  assert.equal(s1.model, 'Claude Opus 5.5 (High)');
  assert.ok(s1.estOutputTokens > 50, 'should estimate output tokens');
  assert.ok(s1.estCostUsd > 0, 'should estimate output cost');
  // Conservative check: 100 CJK chars * 0.62 * 0.92 ~ 57; ensure strictly conservative compared to raw 1 tok/char.
  assert.ok(s1.estOutputTokens < text1.length);

  // Tick 2: text grows incrementally -> tokens & cost strictly increase
  prov._update({
    conversationId: 'chat-1',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 2,
        step: {
          case: 'plannerResponse',
          value: {
            response: text1 + '继续输出更多中文内容和代码片段'.repeat(10),
            thinking: 'plan step one and step two',
            toolCalls: [{ name: 'read_file', argumentsJson: '{"path":"a.js","start":1,"end":100}' }]
          }
        }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  const s2 = engine.getDebugState().streams['chat-1'];
  assert.ok(s2.estOutputTokens > s1.estOutputTokens);
  assert.ok(s2.estCostUsd > s1.estCostUsd);

  // Tick 3: shorter modifiedResponse replaces response -> monotonic non-decreasing guarantee
  prov._update({
    conversationId: 'chat-1',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 2,
        step: {
          case: 'plannerResponse',
          value: {
            response: text1,
            modifiedResponse: 'short',
            thinking: 'plan'
          }
        }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  const s3 = engine.getDebugState().streams['chat-1'];
  assert.ok(s3.estOutputTokens >= s2.estOutputTokens, 'must stay monotonic when text shrinks');

  // Tick 4: stream ends (status 3 / provider IDLE=1) -> enters 8s frozenUntilReconciled, NOT zeroed!
  prov._update({
    conversationId: 'chat-1',
    status: 1,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 3,
        step: { case: 'plannerResponse', value: { response: text1 } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  const sFrozen = engine.getDebugState().streams['chat-1'];
  assert.ok(sFrozen, 'slot must remain frozen rather than dropping to 0');
  assert.equal(sFrozen.frozenUntilReconciled, true);
  assert.equal(sFrozen.estOutputTokens, s3.estOutputTokens);

  // Layer 2A exact settlement lands -> atomically removes frozen slot and jumps upward to real billed tokens/cost
  engine.ingestState('chat-1', {
    conversationId: 'chat-1',
    modelName: 'Claude Opus 5.5 (High)',
    requests: [{
      id: 'req-live-1',
      conversationId: 'chat-1',
      model: 'Claude Opus 5.5 (High)',
      status: 'success',
      timestampMs: Date.now(),
      inputTokens: 2000,
      cacheReadTokens: 20000,
      outputTokens: sFrozen.estOutputTokens + 80
    }]
  });
  assert.equal(engine.getDebugState().streamCount, 0, 'stream slot must be atomically cleared on settlement');
  assert.equal(engine.getDebugState().settledCount, 1);

  // Switching to settled mode clears streams and unsubscribes providers
  opts = { enabled: true, liveBurnEnabled: true, liveBurnMode: 'settled' };
  engine.syncOptions();
  assert.equal(engine.getDebugState().providerSubCount, 0);
  assert.equal(prov._subCount(), 0);

  engine.dispose();
});

test('layer 1 model fallback uses lastModelByCid (LRU 32) when generator metadata and selectedModel are absent', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const prov = createFakeProvider('chat-fallback', { conversationId: 'chat-fallback', status: 2 });
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling' }),
    hasModule: () => true,
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'chat-fallback', provider: prov.provider, selectedModel: null }],
      capabilities: () => ({ model: 'gemini-4-hydrogen' })
    }
  });
  engine.ingestDashboard({ updatedAtMs: Date.now(), requests: [], pricing: { rates: SAMPLE_RATES } });

  // Populate 35 cids to verify LRU 32 eviction while keeping chat-fallback fresh
  for (let i = 0; i < 34; i++) {
    engine.ingestState(`old-${i}`, { modelName: 'gemini-4-neon', requests: [] });
  }
  engine.ingestState('chat-fallback', { modelName: 'Claude Opus 5.5 (High)', requests: [] });
  assert.equal(Object.keys(engine.getDebugState().lastModelByCid).length, 32);
  assert.equal(engine.getDebugState().lastModelByCid['chat-fallback'], 'Claude Opus 5.5 (High)');

  prov._update({
    conversationId: 'chat-fallback',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{ status: 2, step: { case: 'notifyUser', value: { message: '完成所有步骤并输出报告。'.repeat(10) } } }],
      generatorMetadatasInSlice: []
    }
  });
  assert.equal(engine.getDebugState().streams['chat-fallback'].model, 'Claude Opus 5.5 (High)');
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 4. 1 + 2 + 4 dedup, degraded protection, stale cleanup & cache-drop crit + combo
// ---------------------------------------------------------------------------

test('1+2+4 deduplicates on dashboard reconciliation, ignores _degraded snapshots, and detects cache-drop crits + combo', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const now = Date.now();
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });

  engine.ingestDashboard({
    updatedAtMs: now - 5000,
    requests: [{ id: 'base-1', timestampMs: now - 10000 }],
    pricing: { rates: SAMPLE_RATES }
  });

  // Base request must not enter settled overlay
  engine.ingestState('c1', {
    requests: [
      { id: 'base-1', model: 'gemini-4-neon', status: 'success', timestampMs: now - 10000, inputTokens: 100, cacheReadTokens: 0, outputTokens: 50 },
      { id: 'normal-1', model: 'gemini-4-neon', status: 'success', timestampMs: now - 1000, inputTokens: 2000, cacheReadTokens: 20000, outputTokens: 500 }
    ]
  });
  assert.deepEqual([...engine.getDebugState().settledIds], ['normal-1']);
  assert.equal(engine.getDebugState().lastPulse.kind, 'settle');
  assert.equal(engine.getDebugState().lastPulse.isCrit, false);
  assert.equal(engine.getDebugState().combo.count, 1);

  // Cache-drop crit: cacheHitPercent < 20 && inputTokens >= 16000
  engine.ingestState('c1', {
    requests: [
      { id: 'drop-1', model: 'claude-opus-5-5', status: 'success', timestampMs: now, inputTokens: 32000, cacheReadTokens: 2000, outputTokens: 600 }
    ]
  });
  assert.equal(engine.getDebugState().lastPulse.kind, 'cache-drop');
  assert.equal(engine.getDebugState().lastPulse.isCrit, true);
  assert.equal(engine.getDebugState().combo.count, 2);

  // Degraded dashboard must NOT wipe baseRequestIds or settledById
  engine.ingestDashboard({ _degraded: true, updatedAtMs: now + 1000, requests: [] });
  assert.equal(engine.getDebugState().baseRequestCount, 1);
  assert.equal(engine.getDebugState().settledCount, 2);

  // Healthy dashboard reconciles normal-1 and drops stale entries older than 120s
  engine.ingestDashboard({
    updatedAtMs: now + 1000,
    requests: [{ id: 'base-1' }, { id: 'normal-1' }],
    pricing: { rates: SAMPLE_RATES }
  });
  assert.deepEqual([...engine.getDebugState().settledIds], ['drop-1']);

  // Stale cleanup (> 120s old settled item)
  engine.ingestDashboard({
    updatedAtMs: now + 200000,
    requests: [{ id: 'base-1' }, { id: 'normal-1' }],
    pricing: { rates: SAMPLE_RATES }
  });
  assert.equal(engine.getDebugState().settledCount, 0);

  engine.dispose();
});

// ---------------------------------------------------------------------------
// 5. Layer 2B Redux debounce, background batch RPC, locked backoff retry, SSH skip
// ---------------------------------------------------------------------------

test('layer 2B ignores baseline & noop actions, batches background deltas, and retries locked DB up to 2 times', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const { R, h, renderTree } = createMiniReact();
  const store = createFakeReduxStore({
    'fg-1': { stepCount: 5, status: 1, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } },
    'bg-1': { stepCount: 3, status: 2, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } },
    'bg-locked': { stepCount: 2, status: 2, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } }
  });

  const rpcCalls = [];
  let lockedCalls = 0;
  const request = async (method, payload) => {
    rpcCalls.push({ method, payload });
    if (payload.conversationIds.includes('bg-locked')) {
      lockedCalls++;
      return {
        ok: true,
        items: payload.conversationIds.includes('bg-1')
          ? {
              'bg-1': {
                stamp: 'st-bg1-v2',
                requests: [{
                  id: 'bg-req-1',
                  conversationId: 'bg-1',
                  model: 'gemini-4-hydrogen',
                  status: 'success',
                  timestampMs: Date.now(),
                  inputTokens: 1000,
                  cacheReadTokens: 10000,
                  outputTokens: 400,
                  costUsd: 0.00525
                }]
              }
            }
          : {},
        locked: ['bg-locked']
      };
    }
    return { ok: true, items: {}, locked: [] };
  };

  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-1',
    isSsh: () => false,
    adapter: { store: () => store },
    request
  });

  // Mount Overview so overviewVisible becomes true
  const node = engine.renderOverviewMetrics({
    R, h, t: s => s, text: s => s,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  });
  renderTree(node);

  // Baseline + unrelated dispatch must NOT trigger any RPC
  store._dispatchNoop();
  await wait(450);
  assert.equal(rpcCalls.length, 0, 'baseline and noop actions must not fire RPC');

  // Foreground fg-1 changes (must be excluded from L2B), bg-1 & bg-locked advance
  const nowSec = Math.floor(Date.now() / 1000);
  store._setSummaries({
    'fg-1': { stepCount: 6, status: 1, lastModifiedTime: { seconds: nowSec } },
    'bg-1': { stepCount: 4, status: 1, lastModifiedTime: { seconds: nowSec } },
    'bg-locked': { stepCount: 3, status: 1, lastModifiedTime: { seconds: nowSec } }
  });

  // Wait for 300ms debounce + 800ms batch = 1100ms
  await wait(1250);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].method, 'liveBurn.sessionDelta');
  assert.deepEqual([...rpcCalls[0].payload.conversationIds].sort(), ['bg-1', 'bg-locked']);
  assert.equal(engine.getDebugState().settledIds.includes('bg-req-1'), true);
  assert.equal(engine.getDebugState().dbStampsCount, 1);

  // Wait for 2 locked retries (1500ms each) + margin to confirm capped at max 2 retries (3 calls total)
  await wait(3500);
  assert.equal(lockedCalls, 3, 'initial call + 2 retries = 3 total attempts for locked cid');
  await wait(1700);
  assert.equal(lockedCalls, 3, 'must stop retrying after 2 locked retries');

  R._unmountAll();
  engine.dispose();
});

test('layer 2B skips RPC completely on SSH windows and when liveBurnBackgroundSync is disabled', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const { R, h, renderTree } = createMiniReact();
  const store = createFakeReduxStore({
    'bg-ssh': { stepCount: 1, status: 2, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } }
  });

  let rpcCount = 0;
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-1',
    isSsh: () => true,
    adapter: { store: () => store },
    request: async () => { rpcCount++; return { ok: true, items: {}, locked: [] }; }
  });

  renderTree(engine.renderOverviewMetrics({
    R, h, t: s => s, text: s => s,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }));

  store._setSummaries({
    'bg-ssh': { stepCount: 2, status: 1, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } }
  });
  await wait(1200);
  assert.equal(rpcCount, 0, 'SSH windows must never call liveBurn.sessionDelta');

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 6. Single-account filter, time ranges & weeklyQuota full status matrix
// ---------------------------------------------------------------------------

test('account filtering, non-live ranges, new-request upper-bound allowance, and weeklyQuota pool states', () => {
  const { createLiveBurn, sandbox } = loadFactoryInVm();
  sandbox.__agyDashboard = { requestQuotaPoolKey };

  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });
  const { matchAccountItem, isRangeLiveEligible, matchesLiveRange, computeMergedView } = engine.getDebugState()._helpers;
  const now = Date.now();

  // Single-account & multi-account matching
  assert.equal(matchAccountItem({ accountEmail: 'b@x.com' }, '', ['a@x.com', 'b@x.com'], true), true);
  assert.equal(matchAccountItem({ accountEmail: 'b@x.com' }, 'a@x.com', ['a@x.com', 'b@x.com'], false), true);
  assert.equal(matchAccountItem({ accountEmail: '' }, 'a@x.com', ['a@x.com'], true), true);
  assert.equal(matchAccountItem({ accountEmail: '' }, 'a@x.com', ['a@x.com', 'b@x.com'], true), false);
  assert.equal(matchAccountItem({ accountEmail: 'A@x.com' }, 'a@x.com', ['a@x.com', 'b@x.com'], true), true);
  assert.equal(matchAccountItem({ accountEmail: 'b@x.com' }, 'a@x.com', ['a@x.com', 'b@x.com'], true), false);

  // Range eligibility
  assert.equal(isRangeLiveEligible('yesterday', { start: now - 172800000, end: now - 86400000 }, now), false);
  assert.equal(isRangeLiveEligible('custom', { start: now - 172800000, end: now - 1000 }, now), false);
  assert.equal(isRangeLiveEligible('custom', { start: now - 86400000, end: now + 3600000 }, now), true);
  assert.equal(isRangeLiveEligible('weeklyQuota', { start: now - 86400000, end: now - 45000 }, now), true);

  // Upper-bound fix: new request arriving 45s after stale range.end (60s timeBucket) MUST be included!
  const staleRange = { start: now - 3600000, end: now - 45000 };
  const freshReq = { id: 'fresh-1', timestampMs: now, durationMs: 500, model: 'claude-opus-5-5', accountEmail: 'a@x.com' };
  assert.equal(matchesLiveRange(freshReq, { preset: 'today', range: staleRange }, now), true);

  // weeklyQuota: active / expired / unstarted / unknown / unmatched pool / empty pools
  const wqRange = {
    start: now - 600000,
    end: now - 30000,
    status: 'active',
    pools: [
      { key: 'claude', state: 'active', startMs: now - 100000, resetTimeMs: now + 500000 },
      { key: 'gemini', state: 'expired', startMs: now - 600000, resetTimeMs: now - 10000 },
      { key: 'carbon', state: 'unstarted', startMs: now - 50000, resetTimeMs: null },
      { key: 'argon', state: 'unknown', startMs: now - 200000, resetTimeMs: null }
    ]
  };
  // active pool
  assert.equal(matchesLiveRange({ model: 'Claude Opus 5.5', timestampMs: now - 50000 }, { preset: 'weeklyQuota', range: wqRange }, now), true);
  assert.equal(matchesLiveRange({ model: 'Claude Opus 5.5', timestampMs: now - 150000 }, { preset: 'weeklyQuota', range: wqRange }, now), false);
  // expired pool uses resetTimeMs
  assert.equal(matchesLiveRange({ model: 'Gemini 4 Neon', timestampMs: now - 5000 }, { preset: 'weeklyQuota', range: wqRange }, now), true);
  assert.equal(matchesLiveRange({ model: 'Gemini 4 Neon', timestampMs: now - 20000 }, { preset: 'weeklyQuota', range: wqRange }, now), false);
  // unstarted pool uses accountFetchedAt (or accounts.syncedAtMs fallback)
  assert.equal(matchesLiveRange({ model: 'Gemini 4 Carbon', timestampMs: now - 2000 }, { preset: 'weeklyQuota', range: wqRange, accountFetchedAt: now - 5000 }, now), true);
  assert.equal(matchesLiveRange({ model: 'Gemini 4 Carbon', timestampMs: now - 8000 }, { preset: 'weeklyQuota', range: wqRange, accountFetchedAt: now - 5000 }, now), false);
  assert.equal(matchesLiveRange({ model: 'Gemini 4 Carbon', timestampMs: now - 2000 }, { preset: 'weeklyQuota', range: wqRange, accountFetchedAt: null }, now), false);
  // accounts.syncedAtMs fallback when accountFetchedAt is null
  assert.equal(matchesLiveRange(
    { model: 'Gemini 4 Carbon', timestampMs: now - 2000 },
    { preset: 'weeklyQuota', range: wqRange, accountFetchedAt: null, activeEmail: 'a@x.com', accounts: { accounts: [{ email: 'a@x.com', syncedAtMs: now - 4000 }] } },
    now
  ), true);
  // unknown pool uses pool.startMs
  assert.equal(matchesLiveRange({ model: 'Gemini 4 Argon', timestampMs: now - 100000 }, { preset: 'weeklyQuota', range: wqRange }, now), true);
  assert.equal(matchesLiveRange({ model: 'Gemini 4 Argon', timestampMs: now - 250000 }, { preset: 'weeklyQuota', range: wqRange }, now), false);
  // unmatched pool when range.status === 'unstarted'
  const unstartedRange = { start: now - 10000, end: now - 5000, status: 'unstarted', pools: [{ key: 'claude', state: 'unstarted', startMs: now - 10000 }] };
  assert.equal(matchesLiveRange({ model: 'custom-local-llm', timestampMs: now - 1000 }, { preset: 'weeklyQuota', range: unstartedRange, accountFetchedAt: now - 3000 }, now), true);
  assert.equal(matchesLiveRange({ model: 'custom-local-llm', timestampMs: now - 1000 }, { preset: 'weeklyQuota', range: unstartedRange, accountFetchedAt: null }, now), false);
  // empty pools falls back to range.start
  assert.equal(matchesLiveRange({ model: 'Claude Opus 5.5', timestampMs: now - 1000 }, { preset: 'weeklyQuota', range: { start: now - 5000, end: now - 2000, pools: [] } }, now), true);

  // Missing globalThis.__agyDashboard.requestQuotaPoolKey falls back safely to billedAt >= range.start
  delete sandbox.__agyDashboard;
  assert.equal(matchesLiveRange({ model: 'Claude Opus 5.5', timestampMs: now - 50000 }, { preset: 'weeklyQuota', range: wqRange }, now), true);
  assert.equal(matchesLiveRange({ model: 'Claude Opus 5.5', timestampMs: now - 900000 }, { preset: 'weeklyQuota', range: wqRange }, now), false);

  // Yesterday must NOT overlay settled requests
  engine.ingestState('c-yest', {
    requests: [{ id: 'r-now', model: 'gemini-4-neon', status: 'success', timestampMs: now, inputTokens: 1000, cacheReadTokens: 0, outputTokens: 500, costUsd: 0.01 }]
  });
  const yestView = computeMergedView({
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: Array.from({ length: 32 }, () => ({ tokens: 0, requests: 0, cost: 0 })) },
    preset: 'yesterday',
    range: { start: now - 172800000, end: now - 86400000 }
  });
  assert.equal(yestView.reqCount, 0);
  assert.equal(yestView.totalTokens, 0);

  engine.dispose();
});

// ---------------------------------------------------------------------------
// 7. Eco / prefers-reduced-motion / optics.motionLevel convergence matrix (P0-P3)
// ---------------------------------------------------------------------------

test('motion convergence matrix strictly enforces P0 reduced-motion > P1 memoryEcoCss > P2 subtle > P3 optics off/uninstalled full', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom({ reducedMotion: true });
  let opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: false, motionLevel: 'rich' };
  let mods = new Set(['live-burn', 'telemetry', 'optics']);

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: id => mods.has(id)
  });

  // P0: prefers-reduced-motion: reduce
  let mp = engine.getDebugState().motionProfile;
  assert.equal(mp.tier, 'reduced');
  assert.equal(mp.particles, false);
  assert.equal(mp.pop, false);
  assert.equal(mp.shake, false);
  assert.equal(mp.tickMs, 500);

  // Turn off reduced-motion -> P1: memoryEcoCss === true
  dom.mql._setMatches(false);
  opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: true, motionLevel: 'rich' };
  engine.syncOptions();
  mp = engine.getDebugState().motionProfile;
  assert.equal(mp.tier, 'eco');
  assert.equal(mp.particles, false);
  assert.equal(mp.tickMs, 500);

  // Turn off memoryEcoCss -> P2: optics installed + motionLevel === 'subtle'
  opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: false, motionLevel: 'subtle' };
  engine.syncOptions();
  mp = engine.getDebugState().motionProfile;
  assert.equal(mp.tier, 'subtle');
  assert.equal(mp.particles, true);
  assert.equal(mp.maxParticles, 200);
  assert.equal(mp.fpsLimit, 60);
  assert.equal(mp.glow, 'soft');

  // P3a: optics installed + motionLevel === 'off' -> MUST stay full cyber particles!
  opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: false, motionLevel: 'off' };
  engine.syncOptions();
  mp = engine.getDebugState().motionProfile;
  assert.equal(mp.tier, 'full');
  assert.equal(mp.particles, true);
  assert.equal(mp.maxParticles, 300);
  assert.equal(mp.fpsLimit, 60);

  // P3b: optics NOT installed + motionLevel === 'subtle' -> MUST stay full cyber particles!
  mods = new Set(['live-burn', 'telemetry']);
  opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: false, motionLevel: 'subtle' };
  engine.syncOptions();
  mp = engine.getDebugState().motionProfile;
  assert.equal(mp.tier, 'full');
  assert.equal(mp.particles, true);
  assert.equal(mp.maxParticles, 300);

  engine.dispose();
});

// ---------------------------------------------------------------------------
// 8. Isolated liveStore (zero emit()), Overview DOM fidelity, USD/CNY micro-decimals, weeklyUsd & Settings 4 controls
// ---------------------------------------------------------------------------

test('liveStore never invokes native-ui emit(), preserves Overview testids & weeklyUsd, formats USD/CNY micro-decimals, lifts Spark tail, and renders 4 settings', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId, collectText } = createMiniReact();

  let emitCalls = 0;
  let opts = {
    enabled: true,
    liveBurnEnabled: true,
    liveBurnMode: 'rolling',
    liveBurnMicroDecimals: true,
    liveBurnBackgroundSync: true,
    currency: 'USD'
  };
  let cnyRateVal = 7.2;

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true,
    cnyRate: () => cnyRateVal,
    emit: () => { emitCalls++; }
  });

  const now = Date.now();
  engine.ingestDashboard({ updatedAtMs: now - 2000, requests: [], pricing: { rates: SAMPLE_RATES } });
  engine.ingestState('c-ui', {
    requests: [
      { id: 'ui-1', model: 'claude-opus-5-5', status: 'success', timestampMs: now, inputTokens: 1000, cacheReadTokens: 10000, outputTokens: 500, costUsd: 0.016 },
      { id: 'ui-2', model: 'claude-opus-5-5', status: 'success', timestampMs: now + 1, inputTokens: 20000, cacheReadTokens: 1000, outputTokens: 500, costUsd: 0.0902 }
    ]
  });

  // Independent liveStore must NEVER call native-ui emit()
  assert.equal(emitCalls, 0, 'live-burn must never call native-ui emit()');

  let drilled = null;
  const sparkCalls = [];
  const baseSummary = {
    requests: [{ id: 'base-ui-0' }],
    tokens: 5000,
    inputTokens: 1000,
    cacheReadTokens: 3500,
    outputTokens: 500,
    cacheHitPercent: 77.8,
    cost: 1.23,
    priced: 1,
    success: 1,
    errors: 0,
    points: Array.from({ length: 32 }, (_, i) => ({ requests: i === 31 ? 1 : 0, tokens: i === 31 ? 5000 : 0, cost: i === 31 ? 1.23 : 0 }))
  };
  const weeklyUsd = {
    calibratedCount: 1,
    tipText: 'Weekly tip',
    calibratedPools: [{ shortName: 'Claude', remUsd: 18.5, fullUsd: 25.0, isPrior: false }]
  };

  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    icon: name => h('i', { 'data-icon': name }),
    n: v => String(v),
    money: v => (v == null ? '-' : opts.currency === 'CNY' ? `¥${(v * cnyRateVal).toFixed(2)}` : `$${Number(v).toFixed(2)}`),
    Tip: ({ children }) => h('span', null, children),
    Spark: ({ values }) => { sparkCalls.push(values); return h('svg', { 'data-spark-tail': values[values.length - 1] }); },
    Metric: () => null,
    cacheTone: (pct, anom) => (anom ? 'drop' : pct >= 75 ? 'high' : 'low'),
    baseSummary,
    range: { start: now - 3600000, end: now - 1000 },
    preset: 'today',
    activeEmail: '',
    accountEmails: [],
    hasAnyAttr: false,
    accountFetchedAt: null,
    accounts: null,
    isPendingEmpty: false,
    isUnavailableEmpty: false,
    loadingHint: null,
    weeklyUsd,
    anomalyCount: 0,
    failedTurnCount: 1,
    retryErrCount: 2,
    totalEventErrBadge: 3,
    triggerDrill: (sec, filter) => { drilled = [sec, filter]; },
    active: true
  });

  const el = engine.renderOverviewMetrics(makeApi());
  assert.equal(el.type.$$memo, true, 'Overview leaf component must be wrapped in R.memo');

  const tree = renderTree(el, {
    'agy-live-burn-metrics': dom.makeElement('div'),
    'agy-live-burn-canvas': dom.makeElement('canvas')
  });

  // Verify required classNames and all preserved data-testids
  assert.equal(tree.props.className, 'pt-metrics agy-lb-metrics');
  assert.ok(findByTestId(tree, 'agy-overview-drill-errors'));
  assert.ok(findByTestId(tree, 'agy-overview-cache-hit'));
  assert.ok(findByTestId(tree, 'agy-overview-drill-cache-drop'));
  assert.ok(findByTestId(tree, 'agy-overview-drill-pricing'));
  assert.ok(findByTestId(tree, 'agy-overview-kpi-weekly-usd'));
  assert.ok(findByTestId(tree, 'agy-live-burn-combo'));
  assert.equal(collectText(findByTestId(tree, 'agy-live-burn-combo')), 'COMBO x2');

  // Verify weeklyUsd untouched (still 18.50 / 25.00 despite +0.1062 live overlay)
  assert.equal(collectText(findByTestId(tree, 'agy-overview-kpi-weekly-usd')), 'Claude 周剩 $18.50 / 满 $25.00');

  // Verify drill callback still wired
  findByTestId(tree, 'agy-overview-drill-pricing').props.onClick();
  assert.deepEqual(drilled, ['models', 'pricing']);

  // Verify Spark tail bucket lifted for requests, tokens, cost
  assert.equal(sparkCalls.length, 3);
  assert.equal(sparkCalls[0][31], 3); // 1 base + 2 settled
  assert.equal(sparkCalls[1][31], 5000 + 11500 + 21500);
  assert.ok(Math.abs(sparkCalls[2][31] - (1.23 + 0.016 + 0.0902)) < 1e-6);

  // Verify USD micro-decimals (1.33620 -> main $1.33 + micro 620)
  const microUsd = findByTestId(tree, 'agy-live-burn-micro-decimals');
  assert.ok(microUsd);
  assert.equal(collectText(microUsd), '620');

  // Verify CNY micro-decimals (1.3362 * 7.2 = 9.62064 -> main ¥9.62 + micro 064)
  opts = { ...opts, currency: 'CNY' };
  const treeCny = renderTree(engine.renderOverviewMetrics(makeApi()));
  assert.equal(collectText(findByTestId(treeCny, 'agy-live-burn-micro-decimals')), '064');

  // Also verify numeric cnyRate (non-function) works seamlessly
  const engineNumRate = createLiveBurn({ options: () => ({ enabled: true, currency: 'CNY' }), cnyRate: 7.0 });
  const parts = engineNumRate.getDebugState()._helpers.splitMoneyWithMicro(1.00015);
  assert.equal(parts.mainStr, '¥7.00');
  assert.equal(parts.microStr, '105');
  engineNumRate.dispose();

  // Disable micro-decimals -> no micro span
  opts = { ...opts, liveBurnMicroDecimals: false };
  const treeNoMicro = renderTree(engine.renderOverviewMetrics(makeApi()));
  assert.equal(findByTestId(treeNoMicro, 'agy-live-burn-micro-decimals'), null);

  // Verify settings section renders exactly 4 controls + telemetry soft-dependency notice when !hasTelemetry
  const UP = props => h('div', { 'data-testid': props['data-testid'], 'data-label': props.label }, props.rightElement);
  const TP = ({ children }) => h('div', null, children);
  const Select = props => h('select', { 'data-testid': props.testId, value: props.value });
  const toggle = (key, label) => h(UP, { key, label, 'data-testid': `agy-setting-row-${key}` });
  const settingsTree = renderTree(engine.renderSettingsSection({
    R,
    h,
    t: s => s,
    text: zh => zh,
    settingsSection: (_title, body) => h('section', null, body),
    toggle,
    Select,
    UP,
    TP,
    hasTelemetry: false,
    options: opts
  }));
  assert.ok(findByTestId(settingsTree, 'agy-live-burn-telemetry-notice'));
  assert.ok(findByTestId(settingsTree, 'agy-setting-row-liveBurnEnabled'));
  assert.ok(findByTestId(settingsTree, 'agy-setting-row-liveBurnMode'));
  assert.ok(findByTestId(settingsTree, 'agy-setting-row-liveBurnMicroDecimals'));
  assert.ok(findByTestId(settingsTree, 'agy-setting-row-liveBurnBackgroundSync'));
  assert.equal(findByTestId(settingsTree, 'agy-setting-row-liveBurnStyle'), null);

  // Idle rAF check: flush frames until particles expire -> rAF stops at 0% CPU
  for (let t = 16; t < 2000; t += 100) {
    dom.win._flushRafFrame(t);
  }
  assert.equal(engine.getDebugState().rafActive, false, 'rAF must hibernate when idle');
  assert.equal(engine.getDebugState().activeParticleCount, 0);

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 9. dispose() zero-residue cleanup
// ---------------------------------------------------------------------------

test('dispose() tears down all subscriptions, observers, style tag, rAF, timers, and internal maps with zero residue', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const store = createFakeReduxStore({ 'c-bg': { stepCount: 1, status: 2 } });
  const prov = createFakeProvider('c-fg', { conversationId: 'c-fg', status: 2 });
  const { R, h, renderTree } = createMiniReact();

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', liveBurnBackgroundSync: true }),
    hasModule: () => true,
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'c-fg', provider: prov.provider }],
      store: () => store
    }
  });

  renderTree(engine.renderOverviewMetrics({
    R, h, t: s => s, text: s => s,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 1000, end: Date.now() },
    active: true
  }), {
    'agy-live-burn-metrics': dom.makeElement('div'),
    'agy-live-burn-canvas': dom.makeElement('canvas')
  });

  assert.equal(dom.headChildren.length, 1, 'style element should be mounted');
  assert.equal(prov._subCount(), 1);
  assert.equal(store._subCount(), 1);
  assert.equal(dom.mqlListeners.size, 1);
  assert.equal(dom.observedResizes.length, 1);
  assert.equal(dom.observedMutations.length, 1);

  engine.dispose();

  const dbg = engine.getDebugState();
  assert.equal(dbg.disposed, true);
  assert.equal(dbg.providerSubCount, 0);
  assert.equal(dbg.hasStoreSub, false);
  assert.equal(dbg.hasStyleEl, false);
  assert.equal(dbg.rafActive, false);
  assert.equal(dbg.listenerCount, 0);
  assert.equal(dbg.settledCount, 0);
  assert.equal(dbg.streamCount, 0);
  assert.equal(dbg.baseRequestCount, 0);
  assert.equal(dbg.summaryBaselineCount, 0);
  assert.equal(dbg.dirtyCids.length, 0);

  assert.equal(dom.headChildren.length, 0, '<style data-agy-live-burn-style> must be removed');
  assert.equal(prov._subCount(), 0, 'provider listener must be unsubscribed');
  assert.equal(store._subCount(), 0, 'redux store listener must be unsubscribed');
  assert.equal(dom.mqlListeners.size, 0, 'matchMedia listener must be removed');
  assert.equal(dom.docListeners.get('visibilitychange')?.size || 0, 0);
  assert.equal(dom.winListeners.get('themechange')?.size || 0, 0);
  assert.equal(dom.observedResizes.every(o => o.disconnected), true);
  assert.equal(dom.observedMutations.every(o => o.disconnected), true);
  assert.equal(dom.win._rafCount(), 0);

  // Post-dispose calls are safe no-ops
  engine.ingestDashboard({ updatedAtMs: Date.now(), requests: [{ id: 'after' }] });
  engine.ingestState('c-fg', { requests: [{ id: 'after-2' }] });
  assert.equal(engine.renderOverviewMetrics({ R, h }), null);
  assert.equal(engine.renderSettingsSection({ R, h }), null);
  assert.equal(engine.getDebugState().settledCount, 0);
});

// ---------------------------------------------------------------------------
// 10. Visibility hibernation + catch-up flush & useState/useEffect fallback
// ---------------------------------------------------------------------------

test('layer 2B hibernates while Overview is hidden and catches up queued dirtyCids on return when dashboard is fresh (<15s)', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const { R, h, renderTree } = createMiniReact();
  const store = createFakeReduxStore({
    'bg-catchup': { stepCount: 1, status: 2, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } }
  });

  const rpcCalls = [];
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-main',
    isSsh: () => false,
    adapter: { store: () => store },
    request: async (method, payload) => {
      rpcCalls.push({ method, payload });
      return { ok: true, items: { 'bg-catchup': { stamp: 's2', requests: [] } }, locked: [] };
    }
  });

  engine.ingestDashboard({ updatedAtMs: Date.now(), requests: [], pricing: { rates: SAMPLE_RATES } });

  // While Overview is NOT mounted, background step queues dirtyCid but fires 0 RPCs
  store._setSummaries({
    'bg-catchup': { stepCount: 2, status: 1, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } }
  });
  await wait(1200);
  assert.equal(rpcCalls.length, 0, 'must not call RPC while Overview is hidden');
  assert.equal(engine.getDebugState().dirtyCids.includes('bg-catchup'), true);

  // Mount Overview (active: true) -> catches up queued dirtyCids immediately since dashboard age < 15s
  renderTree(engine.renderOverviewMetrics({
    R, h, t: s => s, text: s => s,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }));
  await wait(80);
  assert.equal(rpcCalls.length, 1);
  assert.deepEqual([...rpcCalls[0].payload.conversationIds], ['bg-catchup']);

  R._unmountAll();
  engine.dispose();
});

test('falls back cleanly to useState+useEffect when useSyncExternalStore is absent and returns null without telemetry module', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const { R: baseR, h, renderTree } = createMiniReact();
  let stateSetterCalls = 0;
  const legacyR = {
    Fragment: baseR.Fragment,
    createElement: h,
    memo: baseR.memo,
    useRef: baseR.useRef,
    useEffect: baseR.useEffect,
    useState: init => [init, () => { stateSetterCalls++; }]
  };

  let hasTelemetry = true;
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: id => (id === 'telemetry' ? hasTelemetry : true)
  });

  renderTree(engine.renderOverviewMetrics({
    R: legacyR, h, t: s => s, text: s => s,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }));
  assert.equal(engine.getDebugState().listenerCount, 1);

  engine.ingestState('c-legacy', {
    requests: [{ id: 'leg-1', model: 'gemini-4-neon', status: 'success', timestampMs: Date.now(), inputTokens: 100, cacheReadTokens: 0, outputTokens: 50, costUsd: 0.001 }]
  });
  assert.ok(stateSetterCalls >= 1, 'fallback useState setter must fire on liveStore updates');

  // Without telemetry module, live-burn safely sleeps and returns null
  hasTelemetry = false;
  assert.equal(engine.renderOverviewMetrics({ R: legacyR, h }), null);

  baseR._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 11. Verifier regression coverage (P1 multi-step 2s poll, P1 Protobuf-ES/enum model, P2 Eco detach, P2 15-30s catchup)
// ---------------------------------------------------------------------------

test('regression P1: 2s ingestState poll with unchanged prior request does not wipe active step-2 stream slot', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const prov = createFakeProvider('chat-multi', { conversationId: 'chat-multi', status: 2 });
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling' }),
    hasModule: () => true,
    currentId: () => 'chat-multi',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'chat-multi', provider: prov.provider, selectedModel: { label: 'Claude Opus 5.5 (High)' } }]
    }
  });

  const now = Date.now();
  engine.ingestDashboard({ updatedAtMs: now - 5000, requests: [], pricing: { rates: SAMPLE_RATES } });

  // Step 1 already settled in settledById (not yet reconciled by 60s dashboard)
  const step1Req = {
    id: 'req-step-1',
    conversationId: 'chat-multi',
    model: 'Claude Opus 5.5 (High)',
    status: 'success',
    timestampMs: now - 1000,
    inputTokens: 1500,
    cacheReadTokens: 15000,
    outputTokens: 300
  };
  engine.ingestState('chat-multi', { conversationId: 'chat-multi', modelName: 'Claude Opus 5.5 (High)', requests: [step1Req] });
  assert.equal(engine.getDebugState().settledCount, 1);

  // Within 5s, Step 2 starts streaming
  prov._update({
    conversationId: 'chat-multi',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 2,
        step: { case: 'plannerResponse', value: { response: '第二步正在流式输出详细实现方案。'.repeat(12) } }
      }],
      generatorMetadatasInSlice: [{ metadata: { case: 'chatModel', value: { modelName: 'Claude Opus 5.5 (High)' } } }]
    }
  });
  const beforePoll = engine.getDebugState().streams['chat-multi'];
  assert.ok(beforePoll && beforePoll.estOutputTokens > 80);

  // Routine 2s poll returns unchanged step-1 request -> MUST NOT wipe active Step 2 stream slot!
  engine.ingestState('chat-multi', { conversationId: 'chat-multi', modelName: 'Claude Opus 5.5 (High)', requests: [step1Req] });
  const afterPoll = engine.getDebugState().streams['chat-multi'];
  assert.ok(afterPoll, 'active Step 2 stream slot must survive unchanged 2s poll');
  assert.equal(afterPoll.estOutputTokens, beforePoll.estOutputTokens);

  // When Step 2 genuinely settles with a new request id, slot clears atomically
  engine.ingestState('chat-multi', {
    conversationId: 'chat-multi',
    modelName: 'Claude Opus 5.5 (High)',
    requests: [
      step1Req,
      { id: 'req-step-2', conversationId: 'chat-multi', model: 'Claude Opus 5.5 (High)', status: 'success', timestampMs: Date.now(), inputTokens: 1600, cacheReadTokens: 18000, outputTokens: 320 }
    ]
  });
  assert.equal(engine.getDebugState().streamCount, 0);
  assert.equal(engine.getDebugState().settledCount, 2);

  engine.dispose();
});

test('regression P1: resolveStreamModelInfo reads Protobuf-ES metadata.case chatModel and ignores numeric model enums like 1402', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const provProto = createFakeProvider('chat-proto', { conversationId: 'chat-proto', status: 2 });
  const provEnum = createFakeProvider('chat-enum', { conversationId: 'chat-enum', status: 2 });
  const provEnumLru = createFakeProvider('chat-enum-lru', { conversationId: 'chat-enum-lru', status: 2 });

  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling' }),
    hasModule: () => true,
    adapter: {
      mountedAgentProviders: () => [
        { conversationId: 'chat-proto', provider: provProto.provider, selectedModel: null },
        { conversationId: 'chat-enum', provider: provEnum.provider, selectedModel: { label: 'Claude Opus 5.5 (High)' } },
        { conversationId: 'chat-enum-lru', provider: provEnumLru.provider, selectedModel: null }
      ],
      capabilities: () => ({ model: 'gemini-4-hydrogen' })
    }
  });

  engine.ingestDashboard({ updatedAtMs: Date.now(), requests: [], pricing: { rates: SAMPLE_RATES } });
  engine.ingestState('chat-enum-lru', { modelName: 'Gemini 4 Neon', requests: [] });

  // Case A: Protobuf-ES oneof { metadata: { case: 'chatModel', value: { modelName: ... } } }
  provProto._update({
    conversationId: 'chat-proto',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{ status: 2, step: { case: 'plannerResponse', value: { response: '解析真实 Protobuf 结构并实时估算费用。'.repeat(10) } } }],
      generatorMetadatasInSlice: [{ metadata: { case: 'chatModel', value: { modelName: 'Claude Opus 5.5 (High)' } } }]
    }
  });
  const sProto = engine.getDebugState().streams['chat-proto'];
  assert.equal(sProto.model, 'Claude Opus 5.5 (High)');
  assert.ok(sProto.estCostUsd > 0, 'Protobuf-ES chatModel modelName must produce non-zero cost estimate');

  // Case B: numeric model enum 1402 inside chatModel -> skips 1402 and falls back to selectedModel.label
  provEnum._update({
    conversationId: 'chat-enum',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{ status: 2, step: { case: 'plannerResponse', value: { response: '遇到数字模型枚举必须回退到有效模型名。'.repeat(10) } } }],
      generatorMetadatasInSlice: [{ chatModel: { model: 1402 } }]
    }
  });
  const sEnum = engine.getDebugState().streams['chat-enum'];
  assert.equal(sEnum.model, 'Claude Opus 5.5 (High)');
  assert.ok(sEnum.estCostUsd > 0, 'numeric enum 1402 must fall back to selectedModel for non-zero cost');

  // Case C: numeric model enum inside Protobuf-ES value without selectedModel -> falls back to lastModelByCid
  provEnumLru._update({
    conversationId: 'chat-enum-lru',
    status: 2,
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{ status: 2, step: { case: 'plannerResponse', value: { response: '回退到会话缓存模型名同样需要正常计价。'.repeat(10) } } }],
      generatorMetadatasInSlice: [{ metadata: { case: 'chatModel', value: { model: 1402 } } }]
    }
  });
  const sEnumLru = engine.getDebugState().streams['chat-enum-lru'];
  assert.equal(sEnumLru.model, 'Gemini 4 Neon');
  assert.ok(sEnumLru.estCostUsd > 0, 'numeric enum must fall back to lastModelByCid');

  engine.dispose();
});

test('regression P2: toggling Eco / reduced-motion detaches Canvas stage, disconnects ResizeObserver, and clears domAnchors', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom({ reducedMotion: false });
  const { R, h, renderTree } = createMiniReact();

  let opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: false };
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true
  });

  const makeApi = () => ({
    R, h, t: s => s, text: s => s,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 1000, end: Date.now() },
    active: true
  });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const valEl = dom.makeElement('div');

  // Initial full motion mount attaches ResizeObserver and populates domAnchors
  renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl,
    div: valEl
  });
  assert.equal(dom.observedResizes.length, 1);
  assert.equal(dom.observedResizes[0].disconnected, false);
  assert.equal(engine.getDebugState().hasResizeObserver, true);
  assert.equal(engine.getDebugState().hasDomAnchors, true);

  // Switch to Eco mode -> syncOptions + re-render without canvas must disconnect ResizeObserver & clear domAnchors
  opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: true };
  engine.syncOptions();
  renderTree(engine.renderOverviewMetrics(makeApi()), { 'agy-live-burn-metrics': stageEl });

  assert.equal(dom.observedResizes[0].disconnected, true, 'old ResizeObserver must be disconnected in Eco mode');
  assert.equal(engine.getDebugState().hasResizeObserver, false);
  assert.equal(engine.getDebugState().hasDomAnchors, false, 'domAnchors must be cleared when Canvas is hidden');

  // Re-enable full motion -> re-attaches a fresh ResizeObserver cleanly
  opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: false };
  engine.syncOptions();
  renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl,
    div: valEl
  });
  assert.equal(dom.observedResizes.length, 2);
  assert.equal(dom.observedResizes[1].disconnected, false);
  assert.equal(engine.getDebugState().hasResizeObserver, true);

  // Trigger prefers-reduced-motion -> also disconnects observer and clears domAnchors
  dom.mql._setMatches(true);
  assert.equal(dom.observedResizes[1].disconnected, true);
  assert.equal(engine.getDebugState().hasResizeObserver, false);
  assert.equal(engine.getDebugState().hasDomAnchors, false);

  R._unmountAll();
  engine.dispose();
});

test('regression P2: returning to Overview after 15s-30s (within backend 30s cache window) still catches up queued layer 2B dirtyCids', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const { R, h, renderTree } = createMiniReact();
  const store = createFakeReduxStore({
    'bg-mid-window': { stepCount: 1, status: 2, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } }
  });

  const rpcCalls = [];
  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-main',
    isSsh: () => false,
    adapter: { store: () => store },
    request: async (method, payload) => {
      rpcCalls.push({ method, payload });
      return { ok: true, items: { 'bg-mid-window': { stamp: 's-mid', requests: [] } }, locked: [] };
    }
  });

  // Dashboard snapshot is 22s old (within backend 30s cache window, previously missed by 15s cap)
  engine.ingestDashboard({ updatedAtMs: Date.now() - 22000, requests: [], pricing: { rates: SAMPLE_RATES } });

  // Background session advances while Overview is hidden
  store._setSummaries({
    'bg-mid-window': { stepCount: 2, status: 1, lastModifiedTime: { seconds: Math.floor(Date.now() / 1000) } }
  });
  await wait(420);
  assert.equal(rpcCalls.length, 0);
  assert.equal(engine.getDebugState().dirtyCids.includes('bg-mid-window'), true);

  // User switches back to Overview at 22s -> catch-up MUST fire immediately
  renderTree(engine.renderOverviewMetrics({
    R, h, t: s => s, text: s => s,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }));
  await wait(80);
  assert.equal(rpcCalls.length, 1);
  assert.deepEqual([...rpcCalls[0].payload.conversationIds], ['bg-mid-window']);

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 12. 60fps direct-DOM rolling engine, anti-fake-roll guard, +xxx delta badge & Eco stop
// ---------------------------------------------------------------------------

test('60fps rAF rolling engine updates leaf DOM textContent with 0 React re-renders, snaps on context change or Eco, and hibernates at 0% CPU', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId, collectText } = createMiniReact();

  let opts = {
    enabled: true,
    liveBurnEnabled: true,
    liveBurnMode: 'rolling',
    liveBurnMicroDecimals: true,
    currency: 'USD',
    tokenUnit: 'compact',
    memoryEcoCss: false
  };
  let preset = 'today';
  const now = Date.now();
  let range = { start: now - 3600000, end: now };

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true
  });
  engine.ingestDashboard({ updatedAtMs: now - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const reqMainEl = dom.makeElement('span');
  const tokMainEl = dom.makeElement('span');
  const tokDeltaEl = dom.makeElement('span');
  const costMainEl = dom.makeElement('span');
  const costMicroEl = dom.makeElement('span');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl,
    'agy-live-burn-req-main': reqMainEl,
    'agy-live-burn-tok-main': tokMainEl,
    'agy-live-burn-tok-delta': tokDeltaEl,
    'agy-live-burn-cost-main': costMainEl,
    'agy-live-burn-micro-decimals': costMicroEl
  };

  const baseSummary = {
    requests: [{ id: 'base-roll-0' }],
    tokens: 18300000,
    inputTokens: 10000000,
    cacheReadTokens: 8000000,
    outputTokens: 300000,
    cacheHitPercent: 44.4,
    cost: 1.2,
    priced: 1,
    success: 1,
    errors: 0,
    points: Array.from({ length: 32 }, () => ({ requests: 0, tokens: 0, cost: 0 }))
  };

  const fmtCompact = v => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : String(v));
  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    icon: name => h('i', { 'data-icon': name }),
    n: fmtCompact,
    money: v => (v == null ? '-' : `$${Number(v).toFixed(2)}`),
    Tip: ({ children }) => h('span', null, children),
    Spark: () => null,
    baseSummary,
    preset,
    range,
    activeEmail: 'dev@test.com',
    accountEmails: ['dev@test.com'],
    hasAnyAttr: false,
    isPendingEmpty: false,
    isUnavailableEmpty: false,
    active: true
  });

  // Initial mount snaps immediately (no fake roll from 0 -> 18.3M).
  const initialTree = renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(collectText(findByTestId(initialTree, 'agy-live-burn-tok-main')), '18.3M');
  assert.equal(findByTestId(initialTree, 'agy-live-burn-tok-delta'), null);
  assert.equal(engine.getDebugState().roll.curTok, 18300000);
  assert.equal(engine.getDebugState().roll.targetTok, 18300000);
  assert.equal(engine.getDebugState().rafActive, false);

  // Settle a new request (+2,400 tokens, +$0.036): compact main stays 18.3M, but +xxx delta & 60fps roll activate!
  engine.ingestState('c-roll', {
    requests: [{
      id: 'roll-req-1',
      conversationId: 'c-roll',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: now,
      inputTokens: 1000,
      cacheReadTokens: 1000,
      outputTokens: 400,
      costUsd: 0.036
    }]
  });

  // One React render updates target*, keeping cur* smooth and mounting tokDeltaRef.
  const revBeforeRoll = engine.getDebugState().liveRev;
  const settleTree = renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.ok(findByTestId(settleTree, 'agy-live-burn-tok-delta'), 'settlement catch-up window must render +xxx token delta badge');
  assert.equal(engine.getDebugState().roll.targetTok, 18302400);
  assert.equal(engine.getDebugState().roll.curTok, 18300000);
  assert.ok(engine.getDebugState().roll.turboRemainMs >= 550);
  assert.equal(engine.getDebugState().rafActive, true);
  assert.ok(engine.getDebugState().activeFloatBadgeCount >= 1, 'settlement must spawn floating delta badges');

  // Step 2 frames (0 React re-renders): direct DOM writes interpolate smoothly between start and target!
  dom.win._flushRafFrame(16);
  dom.win._flushRafFrame(100);
  const midRoll = engine.getDebugState().roll;
  assert.equal(engine.getDebugState().liveRev, revBeforeRoll, '60fps roll must cause 0 liveStore/React re-renders');
  assert.ok(midRoll.curTok > 18300000 && midRoll.curTok < 18302400, 'curTok should interpolate midway');
  assert.ok(midRoll.curStreamTok > 0 && midRoll.curStreamTok < 2400, 'curStreamTok should interpolate midway');
  assert.ok(/^\+\d/.test(tokDeltaEl.textContent), `tokDelta leaf DOM should be written directly, got "${tokDeltaEl.textContent}"`);
  assert.equal(costMicroEl.textContent.length, 3, 'micro decimals leaf DOM should update directly');

  // Flush remaining frames -> exact convergence, +xxx badge hides, rAF hibernates to 0% CPU.
  for (let ts = 200; ts <= 2600; ts += 80) {
    dom.win._flushRafFrame(ts);
  }
  const doneRoll = engine.getDebugState().roll;
  assert.equal(doneRoll.curReq, 2);
  assert.equal(doneRoll.curTok, 18302400);
  assert.equal(doneRoll.curCost, 1.236);
  assert.equal(reqMainEl.textContent, '2');
  assert.equal(costMainEl.textContent, '$1.23');
  assert.equal(costMicroEl.textContent, '600');
  assert.equal(tokDeltaEl.style.display, 'none', 'tokDelta should hide once settled roll converges');
  assert.equal(engine.getDebugState().rafActive, false, 'rAF must stop after convergence and particle expiry');
  assert.equal(engine.getDebugState().liveRev, revBeforeRoll, 'entire roll-to-convergence must trigger 0 React re-renders');

  // Anti-fake-roll guard: switching preset / currency / tokenUnit / range.start snaps immediately without rolling!
  engine.ingestState('c-roll', {
    requests: [{
      id: 'roll-req-2',
      conversationId: 'c-roll',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: now + 10,
      inputTokens: 1000,
      cacheReadTokens: 0,
      outputTokens: 500,
      costUsd: 0.05
    }]
  });
  preset = '7d';
  range = { start: now - 7 * 86400000, end: now };
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  const snappedRoll = engine.getDebugState().roll;
  assert.equal(snappedRoll.curTok, snappedRoll.targetTok, 'context change must snap curTok immediately');
  assert.equal(snappedRoll.curCost, snappedRoll.targetCost, 'context change must snap curCost immediately');
  assert.equal(snappedRoll.turboRemainMs, 0, 'context change must clear turbo window');

  // Eco mode snaps rolling immediately, clears float badges, hides canvas and stops rAF.
  opts = { ...opts, memoryEcoCss: true };
  engine.syncOptions();
  const ecoTree = renderTree(engine.renderOverviewMetrics(makeApi()), { 'agy-live-burn-metrics': stageEl });
  assert.equal(findByTestId(ecoTree, 'agy-live-burn-canvas'), null);
  assert.equal(engine.getDebugState().rafActive, false);
  assert.equal(engine.getDebugState().activeFloatBadgeCount, 0);

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 13. Full-lifecycle thinking phase, string in-flight statuses, first-frame scan & +xxx token delta
// ---------------------------------------------------------------------------

test('full-lifecycle thinking phase: first-frame scan, pre-first-token charge, silent >2.5s persistence, string statuses, and card phase badges', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId, collectText } = createMiniReact();

  // Provider is ALREADY running with string status 'RUNNING' and empty stepsInSlice (waiting for first token)
  const prov = createFakeProvider('chat-think', {
    conversationId: 'chat-think',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [],
      generatorMetadatasInSlice: []
    }
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', liveBurnMicroDecimals: true }),
    hasModule: () => true,
    currentId: () => 'chat-think',
    adapter: {
      mountedAgentProviders: () => [{
        conversationId: 'chat-think',
        provider: prov.provider,
        selectedModel: { label: 'Claude Opus 5.5 (High)' }
      }]
    }
  });

  const { isStepInFlight, isProviderRunning, computeMergedView } = engine.getDebugState()._helpers;

  // Verify numeric + string status helpers match native-client.js
  for (const s of [1, 2, 8, 9, 11, 'PENDING', 'RUNNING', 'GENERATING', 'WAITING', 'QUEUED']) {
    assert.equal(isStepInFlight(s), true, `step status ${s} must be in-flight`);
  }
  for (const s of [0, 3, 6, 7, 'DONE', 'IDLE', 'ERROR']) {
    assert.equal(isStepInFlight(s), false, `step status ${s} must not be in-flight`);
  }
  for (const s of [2, 3, 4, 'RUNNING', 'WORKING', 'BUSY', 'CANCELING', 'WAITING']) {
    assert.equal(isProviderRunning(s), true, `provider status ${s} must be running`);
  }
  for (const s of [0, 1, 'IDLE', 'DONE']) {
    assert.equal(isProviderRunning(s), false, `provider status ${s} must not be running`);
  }

  engine.ingestDashboard({ updatedAtMs: Date.now(), requests: [], pricing: { rates: SAMPLE_RATES } });

  // First-frame immediate scan on construction ALREADY detected 'thinking' before any onDidChange event!
  assert.equal(engine.getDebugState().activePhases['chat-think']?.phase, 'thinking');

  const now = Date.now();
  const baseSummary = {
    requests: [],
    tokens: 18300000,
    inputTokens: 10000000,
    cacheReadTokens: 8000000,
    outputTokens: 300000,
    cost: 2.5,
    priced: 1,
    success: 1,
    errors: 0,
    points: Array.from({ length: 32 }, () => ({ requests: 0, tokens: 0, cost: 0 }))
  };
  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    icon: () => null,
    n: v => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : String(v)),
    money: v => `$${Number(v).toFixed(2)}`,
    Tip: ({ children }) => h('span', null, children),
    Spark: () => null,
    baseSummary,
    preset: 'today',
    range: { start: now - 3600000, end: now },
    active: true
  });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');

  // Render while pre-first-token thinking -> cards have data-phase="thinking", data-streaming="false", badges rendered, rAF charging!
  const treeThink0 = renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });
  const reqCard0 = treeThink0.children.find(c => c?.props?.['data-card'] === 'requests');
  assert.equal(reqCard0.props['data-phase'], 'thinking');
  assert.equal(reqCard0.props['data-streaming'], 'false');
  assert.equal(collectText(findByTestId(treeThink0, 'agy-live-burn-req-phase')), '+1 思考');
  assert.equal(collectText(findByTestId(treeThink0, 'agy-live-burn-phase-badge')), '思考中');
  assert.equal(engine.getDebugState().rafActive, true, 'thinking charge must keep rAF running for purple-indigo stardust');

  // Emit thinking particles over ~130ms
  dom.win._flushRafFrame(16);
  dom.win._flushRafFrame(150);
  assert.ok(engine.getDebugState().activeParticleCount > 0, 'thinking phase must emit upward charging particles');

  // Visible val.thinking grows with string step status 'GENERATING' -> stays 'thinking', estimates tokens/cost & renders +xxx delta!
  prov._update({
    conversationId: 'chat-think',
    status: 'WORKING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'GENERATING',
        step: {
          case: 'plannerResponse',
          value: {
            response: '',
            thinking: '正在深度推演系统架构和边界条件以保证一次做对。'.repeat(20)
          }
        }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  assert.equal(engine.getDebugState().activePhases['chat-think']?.phase, 'thinking');
  assert.ok(engine.getDebugState().streams['chat-think'].estOutputTokens > 150);
  assert.ok(engine.getDebugState().streams['chat-think'].estCostUsd > 0);
  const treeThink1 = renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });
  assert.ok(findByTestId(treeThink1, 'agy-live-burn-tok-delta'), 'thinking token growth must show +xxx delta badge');
  assert.equal(findByTestId(treeThink1, 'agy-live-burn-micro-decimals').props['data-live'], 'true');
  assert.equal(findByTestId(treeThink1, 'agy-live-burn-micro-decimals').props['data-phase'], 'thinking');

  // Response text grows -> transitions to 'streaming', cards get data-phase="streaming" & data-streaming="true"
  prov._update({
    conversationId: 'chat-think',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: {
          case: 'plannerResponse',
          value: {
            response: '现在开始正式输出高燃实现方案与核心代码。'.repeat(18),
            thinking: '正在深度推演系统架构和边界条件以保证一次做对。'.repeat(20)
          }
        }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  assert.equal(engine.getDebugState().activePhases['chat-think']?.phase, 'streaming');
  const treeStream = renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });
  const reqCardStream = treeStream.children.find(c => c?.props?.['data-card'] === 'requests');
  assert.equal(reqCardStream.props['data-phase'], 'streaming');
  assert.equal(reqCardStream.props['data-streaming'], 'true');
  assert.equal(collectText(findByTestId(treeStream, 'agy-live-burn-req-phase')), '+1 吐字');
  assert.ok(/^⚡ \d+\/s$/.test(collectText(findByTestId(treeStream, 'agy-live-burn-rate'))));

  // Silent pause > 2.5s while provider is STILL running -> NEVER extinguishes, smoothly returns to 'thinking' phase!
  const silentView = computeMergedView(makeApi(), Date.now() + 3000);
  assert.equal(silentView.phase, 'thinking');
  assert.equal(silentView.activeThinking, true);
  assert.equal(silentView.activeStreaming, false);

  // Provider transitions to IDLE -> clears activePhasesByCid immediately & freezes stream slot
  prov._update({
    conversationId: 'chat-think',
    status: 'IDLE',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'DONE',
        step: { case: 'plannerResponse', value: { response: 'done' } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  assert.equal(Object.keys(engine.getDebugState().activePhases).length, 0);
  assert.equal(engine.getDebugState().streams['chat-think']?.frozenUntilReconciled, true);

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 14. 12s combo window, cache-drop full-card shake & float badge cap (max 10)
// ---------------------------------------------------------------------------

test('12s combo window persists within 12s and expires at >=12s; cache-drop shakes all 3 cards and float badges cap at 10', () => {
  let fakeNow = Date.parse('2026-12-10T16:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  const { createLiveBurn } = loadFactoryInVm({ Date: MockDate });
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });
  engine.ingestDashboard({ updatedAtMs: fakeNow - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const cardEl = dom.makeElement('div');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl,
    div: cardEl
  };

  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: fakeNow - 3600000, end: fakeNow },
    active: true
  });

  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);

  // Hit 1 at t = 0
  engine.ingestState('c-combo', {
    requests: [{ id: 'cb-1', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1000, cacheReadTokens: 10000, outputTokens: 200, costUsd: 0.01 }]
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().combo.count, 1);

  // Hit 2 at t = +7s (within 12s window) -> COMBO x2!
  fakeNow += 7000;
  engine.ingestState('c-combo', {
    requests: [{ id: 'cb-2', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1000, cacheReadTokens: 10000, outputTokens: 200, costUsd: 0.01 }]
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().combo.count, 2);

  // Hit 3 (cache-drop crit) at +4s after Hit 2 (within 12s window) -> COMBO x3, full-card shake, crit banner & float badges!
  fakeNow += 4000;
  engine.ingestState('c-combo', {
    requests: [{ id: 'cb-crit', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 28000, cacheReadTokens: 1000, outputTokens: 500, costUsd: 0.122 }]
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().combo.count, 3);
  assert.equal(cardEl.classList.contains('agy-lb-card-shake'), true, 'cache-drop crit must trigger shake animation');

  // Fire 5 more settlements rapidly -> float badge count stays capped at <= 10
  for (let i = 0; i < 5; i++) {
    fakeNow += 200;
    engine.ingestState('c-combo', {
      requests: [{ id: `cb-burst-${i}`, model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1000, cacheReadTokens: 10000, outputTokens: 200, costUsd: 0.01 }]
    });
    renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  }
  assert.ok(engine.getDebugState().activeFloatBadgeCount <= 10, 'floating badges must be strictly capped at 10');
  assert.equal(engine.getDebugState().combo.count, 8);

  // Still within < 12000ms (+11999ms) -> active
  fakeNow += 11999;
  assert.equal(engine.getDebugState().combo.count, 8);

  // At >= 12000ms (+1ms -> +12000ms, and +13000ms) -> 12s combo expires to 0
  fakeNow += 1;
  assert.equal(engine.getDebugState().combo.count, 0);
  fakeNow += 1000;
  assert.equal(engine.getDebugState().combo.count, 0);

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 15. Layer 2B subagent & externalSummaries fixes, ISO timestamps, lazy attachReduxStore & activeBgCount
// ---------------------------------------------------------------------------

test('layer 2B tracks externalSummaries, parses ISO/ms timestamps, triggers on running lastModifiedSec growth, lazy-attaches store, and shows activeBgCount', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId, collectText } = createMiniReact();

  // Start cold with adapter.store() returning null (not ready at boot!)
  let readyStore = null;
  const rpcCalls = [];
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-main',
    isSsh: () => false,
    adapter: { store: () => readyStore },
    request: async (method, payload) => {
      rpcCalls.push({ method, payload });
      return {
        ok: true,
        items: {
          'sub-worker-1': {
            stamp: 'sub-st-1',
            requests: [{
              id: 'sub-req-1',
              conversationId: 'sub-worker-1',
              model: 'gemini-4-neon',
              status: 'success',
              timestampMs: Date.now(),
              inputTokens: 1200,
              cacheReadTokens: 9000,
              outputTokens: 350,
              costUsd: 0.0102
            }]
          }
        },
        locked: []
      };
    }
  });

  const { formatSummaryTimestamp } = engine.getDebugState()._helpers;
  // Verify timestamp parser supports seconds, ms (>1e11), { seconds }, and ISO strings
  assert.equal(formatSummaryTimestamp(1765380000), 1765380000);
  assert.equal(formatSummaryTimestamp(1765380000000), 1765380000);
  assert.equal(formatSummaryTimestamp({ seconds: 1765380000 }), 1765380000);
  assert.equal(formatSummaryTimestamp('2026-12-10T15:50:00Z'), Date.parse('2026-12-10T15:50:00Z') / 1000);

  assert.equal(engine.getDebugState().hasStoreSub, false, 'cold boot with null store has no sub yet');

  // Store becomes ready right before Overview mounts; Overview useEffect must lazy-attach attachReduxStore()!
  const t0Iso = new Date(Date.now() - 1000).toISOString();
  readyStore = createFakeReduxStore(
    {
      'fg-main': { stepCount: 2, status: 'RUNNING', lastModifiedTime: t0Iso },
      'bg-killed': { stepCount: 2, status: 'RUNNING', killed: true, lastModifiedTime: t0Iso }
    },
    {
      'sub-worker-1': { stepCount: 1, status: 'RUNNING', lastModifiedTime: t0Iso },
      'sub-worker-2': { stepCount: 1, status: 'WORKING', lastModifiedTime: t0Iso }
    }
  );

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  });

  renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });
  assert.equal(engine.getDebugState().hasStoreSub, true, 'Overview mount must lazily attach Redux store');
  // Excludes fg-main and bg-killed -> exactly 2 running subagents in externalSummaries!
  assert.equal(engine.getDebugState().activeBgCount, 2);
  assert.equal(engine.getDebugState().rafActive, true, 'active background subagents should maintain gentle charging rAF');
  // Re-render to observe badge text
  const tree2 = renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });
  assert.equal(collectText(findByTestId(tree2, 'agy-live-burn-bg-active')), '后台 2');

  // Noop dispatch must not fire RPC
  readyStore._dispatchNoop();
  await wait(430);
  assert.equal(rpcCalls.length, 0);

  // externalSummaries updates ONLY lastModifiedTime ISO string (same stepCount=1, still RUNNING) -> must enqueue & settle fast (~370ms)!
  const t1Iso = new Date(Date.now() + 2000).toISOString();
  readyStore._setExternalSummaries({
    'sub-worker-1': { stepCount: 1, status: 'RUNNING', lastModifiedTime: t1Iso },
    'sub-worker-2': { stepCount: 1, status: 'IDLE', lastModifiedTime: t0Iso }
  });

  // 120ms debounce + 250ms batch = 370ms; wait 520ms to confirm fast sub-second Layer 2B!
  await wait(520);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].method, 'liveBurn.sessionDelta');
  assert.equal(rpcCalls[0].payload.conversationIds.includes('sub-worker-1'), true);
  assert.equal(rpcCalls[0].payload.conversationIds.includes('sub-worker-2'), true);
  assert.equal(engine.getDebugState().settledIds.includes('sub-req-1'), true);
  assert.equal(engine.getDebugState().activeBgCount, 1, 'only sub-worker-1 remains running');

  // sub-worker-1 finishes -> activeBgCount drops to 0 and badge disappears
  readyStore._setExternalSummaries({
    'sub-worker-1': { stepCount: 2, status: 'IDLE', lastModifiedTime: new Date(Date.now() + 4000).toISOString() },
    'sub-worker-2': { stepCount: 1, status: 'IDLE', lastModifiedTime: t0Iso }
  });
  await wait(200);
  assert.equal(engine.getDebugState().activeBgCount, 0);
  const treeIdle = renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });
  assert.equal(findByTestId(treeIdle, 'agy-live-burn-bg-active'), null);

  R._unmountAll();
  engine.dispose();
});

test('layer 2B 2s poll timer lazily attaches Redux store when adapter.store() becomes available after Overview mount', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  let lateStore = null;
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-main',
    isSsh: () => false,
    adapter: { store: () => lateStore }
  });

  renderTree(engine.renderOverviewMetrics({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }), {
    'agy-live-burn-metrics': dom.makeElement('div'),
    'agy-live-burn-canvas': dom.makeElement('canvas')
  });
  assert.equal(engine.getDebugState().hasStoreSub, false);

  // Store arrives AFTER Overview mounted; 2s poll timer must attach it automatically!
  lateStore = createFakeReduxStore({}, {
    'late-sub-1': { stepCount: 1, status: 'RUNNING', lastModifiedTime: new Date().toISOString() }
  });
  await wait(2200);
  assert.equal(engine.getDebugState().hasStoreSub, true, '2s poll timer must lazily attach Redux store');
  assert.equal(engine.getDebugState().activeBgCount, 1);

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 16. Verifier P1 regressions (Fiber DOM reconciliation, non-live range FX guard, settleDeltaTok snowball, activeBgCount sync)
// ---------------------------------------------------------------------------

test('regression P1-1: reconciles direct-DOM leaf text against React Fiber after rAF writes, prevents stale +xxx flash, and flushes snap on Eco detach', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  let opts = {
    enabled: true,
    liveBurnEnabled: true,
    liveBurnMode: 'rolling',
    liveBurnMicroDecimals: true,
    currency: 'USD',
    memoryEcoCss: false
  };
  let preset = 'today';
  const now = Date.now();
  let range = { start: now - 3600000, end: now };
  let baseSummary = {
    requests: [{ id: 'p1-base-1' }],
    tokens: 10000,
    inputTokens: 6000,
    cacheReadTokens: 3500,
    outputTokens: 500,
    cost: 1.2,
    priced: 1,
    success: 1,
    errors: 0,
    points: Array.from({ length: 32 }, () => ({ requests: 0, tokens: 0, cost: 0 }))
  };

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true
  });
  engine.ingestDashboard({ updatedAtMs: now - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const reqMainEl = dom.makeElement('span');
  const tokMainEl = dom.makeElement('span');
  const tokDeltaEl = dom.makeElement('span');
  const costMainEl = dom.makeElement('span');
  const costMicroEl = dom.makeElement('span');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl,
    'agy-live-burn-req-main': reqMainEl,
    'agy-live-burn-tok-main': tokMainEl,
    'agy-live-burn-tok-delta': tokDeltaEl,
    'agy-live-burn-cost-main': costMainEl,
    'agy-live-burn-micro-decimals': costMicroEl
  };

  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    n: v => String(v),
    money: v => `$${Number(v).toFixed(2)}`,
    baseSummary,
    preset,
    range,
    active: true
  });

  // 1a) Initial today ($1.20000) -> settle +$0.036 -> rAF writes $1.23 + micro '600' directly to DOM
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(costMainEl.textContent, '$1.20');
  assert.equal(costMicroEl.textContent, '000');

  engine.ingestState('c-p1', {
    requests: [{
      id: 'p1-s1',
      conversationId: 'c-p1',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: now,
      inputTokens: 1000,
      cacheReadTokens: 1000,
      outputTokens: 400,
      costUsd: 0.036
    }]
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  for (let ts = 16; ts <= 2600; ts += 80) dom.win._flushRafFrame(ts);
  assert.equal(costMainEl.textContent, '$1.23');
  assert.equal(costMicroEl.textContent, '600');
  assert.equal(tokDeltaEl.textContent, '+2.4K', `expected compact short delta before hide, got "${tokDeltaEl.textContent}"`);
  assert.equal(tokDeltaEl.style.display, 'none');

  // Switch to yesterday ($0.00000): React Fiber would skip '000' -> '000' diff, so useEffect MUST reconcile real DOM!
  preset = 'yesterday';
  range = { start: now - 172800000, end: now - 86400000 };
  baseSummary = { ...baseSummary, requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0 };
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(costMainEl.textContent, '$0.00');
  assert.equal(costMicroEl.textContent, '000', 'costMicro DOM must not stay stuck on stale 600 after switching to yesterday');
  assert.equal(tokMainEl.textContent, '0');

  // 1b) Back to today: settle #2 arrives after settle #1 left stale '+2.4K' in hidden tokDeltaEl -> MUST write '+1' BEFORE unhiding!
  preset = 'today';
  range = { start: now - 3600000, end: now };
  baseSummary = { ...baseSummary, requests: [{ id: 'p1-base-1' }], tokens: 10000, cost: 1.2, priced: 1, success: 1 };
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  tokDeltaEl.textContent = '+2.4K';
  tokDeltaEl.style.display = 'none';
  engine.ingestState('c-p1', {
    requests: [{
      id: 'p1-s2',
      conversationId: 'c-p1',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: now + 10,
      inputTokens: 500,
      cacheReadTokens: 400,
      outputTokens: 100,
      costUsd: 0.015
    }]
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(tokDeltaEl.style.display, '', 'tokDeltaEl should become visible for settle #2');
  assert.equal(tokDeltaEl.textContent, '+1', 'reused tokDeltaEl must not flash previous settle +2,400 value');

  // 1c) Mid-roll switch to Eco -> detachCanvasStage() MUST snapRollToTarget() + flushRollDom() BEFORE clearing domAnchors!
  dom.win._flushRafFrame(16);
  dom.win._flushRafFrame(60);
  assert.ok(engine.getDebugState().roll.curTok < engine.getDebugState().roll.targetTok, 'should still be mid-roll');
  opts = { ...opts, memoryEcoCss: true };
  engine.syncOptions();
  assert.equal(tokMainEl.textContent, String(engine.getDebugState().roll.targetTok), 'Eco detach must flush snapped tokMain to DOM');
  assert.equal(costMainEl.textContent, '$1.25', 'Eco detach must flush snapped costMain to DOM');
  assert.equal(costMicroEl.textContent, '100', 'Eco detach must flush snapped costMicro to DOM');
  assert.equal(engine.getDebugState().hasDomAnchors, false);
  assert.equal(engine.getDebugState().rafActive, false);

  R._unmountAll();
  engine.dispose();
});

test('regression P1-2: non-live ranges (yesterday / ended custom) never emit particles, float badges, crit banners, or keep rAF running', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  const prov = createFakeProvider('chat-today-live', {
    conversationId: 'chat-today-live',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: { stepsSlice: { startIndex: 0 }, stepsInSlice: [], generatorMetadatasInSlice: [] }
  });
  const store = createFakeReduxStore({}, {
    'sub-today-bg': { stepCount: 1, status: 'RUNNING', lastModifiedTime: new Date().toISOString() }
  });

  const now = Date.now();
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'chat-today-live',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'chat-today-live', provider: prov.provider }],
      store: () => store
    }
  });
  engine.ingestDashboard({ updatedAtMs: now - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const cardEl = dom.makeElement('div');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl,
    div: cardEl
  };

  const makeYesterdayApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'yesterday',
    range: { start: now - 172800000, end: now - 86400000 },
    active: true
  });

  renderTree(engine.renderOverviewMetrics(makeYesterdayApi()), refTargets);
  assert.equal(engine.getDebugState().roll.eligible, false);
  assert.equal(engine.getDebugState().rafActive, false, 'yesterday view must NOT keep rAF running even when today sessions are active');
  assert.equal(engine.getDebugState().activeParticleCount, 0);

  // Trigger a today cache-drop crit settlement while user is viewing yesterday
  engine.ingestState('chat-today-live', {
    requests: [{
      id: 'today-crit-while-yesterday',
      conversationId: 'chat-today-live',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: now,
      inputTokens: 32000,
      cacheReadTokens: 1000,
      outputTokens: 600,
      costUsd: 0.14
    }]
  });
  renderTree(engine.renderOverviewMetrics(makeYesterdayApi()), refTargets);
  assert.equal(engine.getDebugState().rafActive, false, 'yesterday view must ignore today crit rAF');
  assert.equal(engine.getDebugState().activeParticleCount, 0, 'yesterday view must emit 0 particles');
  assert.equal(engine.getDebugState().activeFloatBadgeCount, 0, 'yesterday view must spawn 0 float badges');
  assert.equal(cardEl.classList.contains('agy-lb-card-shake'), false, 'yesterday view must not shake cards');
  assert.equal(cardEl.children.length, 0, 'yesterday view must not spawn crit banner');

  R._unmountAll();
  engine.dispose();
});

test('regression P1-3: settleDeltaTok checks wasInTurbo before overwriting, skips when hidden, and clears unconditionally after convergence during active streaming', () => {
  let fakeNow = Date.parse('2026-12-10T16:30:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  const { createLiveBurn } = loadFactoryInVm({ Date: MockDate });
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  const prov = createFakeProvider('fg-stream', {
    conversationId: 'fg-stream',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: '正在流式持续输出内容。'.repeat(12) } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling' }),
    hasModule: () => true,
    currentId: () => 'fg-stream',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'fg-stream', provider: prov.provider }]
    }
  });
  engine.ingestDashboard({ updatedAtMs: fakeNow - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  // While Overview is NOT mounted (hidden), settlements must NOT accumulate into settleDeltaTok or turbo!
  engine.ingestState('bg-hidden', {
    requests: [{ id: 'hid-1', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1500, cacheReadTokens: 0, outputTokens: 500, costUsd: 0.02 }]
  });
  assert.equal(engine.getDebugState().roll.settleDeltaTok, 0);
  assert.equal(engine.getDebugState().roll.turboRemainMs, 0);

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  };
  const todayStart = fakeNow - 3600000;
  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 10000, inputTokens: 5000, cacheReadTokens: 4500, outputTokens: 500, cost: 1, priced: 1, success: 1, errors: 0, points: [] },
    preset: 'today',
    range: { start: todayStart, end: fakeNow },
    active: true
  });

  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  const liveStreamOut = engine.getDebugState().streams['fg-stream'].estOutputTokens;
  assert.ok(liveStreamOut > 50, 'foreground stream should have positive live output tokens');

  // Background settlement #1 (+2000 tok) while foreground is streaming
  engine.ingestState('bg-1', {
    requests: [{ id: 'bg-snow-1', conversationId: 'bg-1', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1500, cacheReadTokens: 0, outputTokens: 500, costUsd: 0.02 }]
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().roll.settleDeltaTok, 2000);
  assert.equal(engine.getDebugState().roll.targetStreamTok, liveStreamOut + 2000);

  // Advance >700ms so turbo expires & roll converges while foreground stream is STILL active!
  fakeNow += 800;
  for (let ts = 16; ts <= 2400; ts += 80) dom.win._flushRafFrame(ts);
  assert.equal(engine.getDebugState().roll.settleDeltaTok, 0, 'settleDeltaTok must clear unconditionally after turbo + convergence even while streaming');
  assert.equal(engine.getDebugState().roll.targetStreamTok, liveStreamOut);

  // Background settlement #2 (+1000 tok) arrives AFTER turbo expired -> must be 1000, NOT snowballed to 3000!
  engine.ingestState('bg-2', {
    requests: [{ id: 'bg-snow-2', conversationId: 'bg-2', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 800, cacheReadTokens: 0, outputTokens: 200, costUsd: 0.01 }]
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().roll.settleDeltaTok, 1000, 'second settlement after turbo expiry must NOT snowball previous 2000');
  assert.equal(engine.getDebugState().roll.targetStreamTok, liveStreamOut + 1000);

  R._unmountAll();
  engine.dispose();
});

test('regression P1-4: activeBgCount refreshes on foreground cid switch in settled mode (no stuck rAF) and resets to 0 when store clears summaries', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  let currentCid = 'fg-idle';
  const store = createFakeReduxStore({
    'bg-1': { stepCount: 2, status: 'RUNNING', lastModifiedTime: new Date().toISOString() }
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'settled', liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => currentCid,
    isSsh: () => false,
    adapter: { store: () => store }
  });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  renderTree(engine.renderOverviewMetrics({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });

  assert.equal(engine.getDebugState().activeBgCount, 1);
  assert.equal(engine.getDebugState().rafActive, true);

  // Switch foreground cid to 'bg-1' WITHOUT mutating Redux summaries ref -> 2s poll in settled mode MUST refresh activeBgCount to 0!
  currentCid = 'bg-1';
  await wait(2200);
  assert.equal(engine.getDebugState().activeBgCount, 0, 'settled mode 2s refresh must drop activeBgCount to 0 when foreground switches to bg-1');
  for (let ts = 16; ts <= 2400; ts += 80) dom.win._flushRafFrame(ts);
  assert.equal(engine.getDebugState().rafActive, false, 'rAF must hibernate once activeBgCount drops to 0');

  // Switch foreground back to 'fg-idle' -> 2s poll MUST detect activeBgCount rising from 0 -> 1!
  currentCid = 'fg-idle';
  await wait(2200);
  assert.equal(engine.getDebugState().activeBgCount, 1, '2s refresh must detect activeBgCount 0 -> 1 on foreground switch');

  // Store clears both summaries & externalSummaries -> activeBgCount MUST reset to 0 immediately!
  store._setSummaries(null);
  assert.equal(engine.getDebugState().activeBgCount, 0, 'clearing summaries in store must reset activeBgCount to 0');

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 17. Firework anti-wipeout fixes & Scheme A thinking charge / light-theme high contrast
// ---------------------------------------------------------------------------

test('regression FX-1: pendingFxQueue prevents streaming tick from swallowing settle firework, staggers burst, preserves crits on overflow, and clears on non-live range', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  const prov = createFakeProvider('fg-live', {
    conversationId: 'fg-live',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: '第一段输出文本' } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling' }),
    hasModule: () => true,
    currentId: () => 'fg-live',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'fg-live', provider: prov.provider }]
    }
  });

  const now = Date.now();
  engine.ingestDashboard({ updatedAtMs: now - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  };

  let preset = 'today';
  let range = { start: now - 3600000, end: now };
  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 1000, inputTokens: 500, cacheReadTokens: 400, outputTokens: 100, cost: 0.1, priced: 1, success: 1, errors: 0, points: [] },
    preset,
    range,
    active: true
  });

  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);

  // 1) Settlement arrives, IMMEDIATELY followed by a streaming tick that overwrites state.lastPulse BEFORE React useEffect runs!
  engine.ingestState('bg-1', {
    requests: [{
      id: 'fx-settle-1',
      conversationId: 'bg-1',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: now,
      inputTokens: 1200,
      cacheReadTokens: 8000,
      outputTokens: 300,
      costUsd: 0.015
    }]
  });
  prov._update({
    conversationId: 'fg-live',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: '第一段输出文本紧接着又吐出大量新字符覆盖lastPulse。'.repeat(6) } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  assert.equal(engine.getDebugState().lastPulse.kind, 'tick', 'streaming tick overwrote state.lastPulse');
  assert.equal(engine.getDebugState().pendingFxQueueLength, 1, 'pendingFxQueue must preserve settle pulse untouched by tick');

  // React renders and runs useEffect -> firework MUST still explode into protected zone with 0 rings!
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().pendingFxQueueLength, 0);
  assert.ok(engine.getDebugState().protectedParticleCount > 50, 'settle firework must not be swallowed by trailing tick');

  // Flush existing particles before testing multi-settlement stagger
  for (let ts = 16; ts <= 2000; ts += 80) dom.win._flushRafFrame(ts);
  assert.equal(engine.getDebugState().protectedParticleCount, 0);

  // 2) Two settlements arrive in one render batch -> first plays immediately, second staggers ~90ms later!
  engine.ingestState('bg-2', {
    requests: [{ id: 'fx-burst-1', model: 'claude-opus-5-5', status: 'success', timestampMs: now + 10, inputTokens: 1000, cacheReadTokens: 5000, outputTokens: 200, costUsd: 0.01 }]
  });
  engine.ingestState('bg-3', {
    requests: [{ id: 'fx-burst-2', model: 'claude-opus-5-5', status: 'success', timestampMs: now + 20, inputTokens: 1000, cacheReadTokens: 5000, outputTokens: 200, costUsd: 0.01 }]
  });
  assert.equal(engine.getDebugState().pendingFxQueueLength, 2);

  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  const afterFirstProtected = engine.getDebugState().protectedParticleCount;
  assert.ok(afterFirstProtected > 50 && afterFirstProtected < 100, `only first burst should fire synchronously, got ${afterFirstProtected}`);

  await wait(130);
  const afterSecondProtected = engine.getDebugState().protectedParticleCount;
  assert.ok(afterSecondProtected > afterFirstProtected + 40, `second burst should stagger ~90ms later, got ${afterFirstProtected} -> ${afterSecondProtected}`);

  // 3) Queue overflow (> 12): evicts oldest normal settle while keeping cache-drop crit intact!
  for (let ts = 16; ts <= 2000; ts += 80) dom.win._flushRafFrame(ts);
  engine.ingestState('bg-ov', {
    requests: [{ id: 'fx-ov-crit', model: 'claude-opus-5-5', status: 'success', timestampMs: now + 30, inputTokens: 32000, cacheReadTokens: 500, outputTokens: 400, costUsd: 0.14 }]
  });
  for (let i = 0; i < 14; i++) {
    engine.ingestState('bg-ov', {
      requests: [{ id: `fx-ov-norm-${i}`, model: 'claude-opus-5-5', status: 'success', timestampMs: now + 40 + i, inputTokens: 800, cacheReadTokens: 8000, outputTokens: 150, costUsd: 0.008 }]
    });
  }
  assert.equal(engine.getDebugState().pendingFxQueueLength, 12, 'pendingFxQueue must be capped at 12');

  // Switch to non-live range (yesterday) -> clears queued items immediately; switching back to today MUST NOT replay!
  preset = 'yesterday';
  range = { start: now - 172800000, end: now - 86400000 };
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().pendingFxQueueLength, 0, 'non-live range must clear pendingFxQueue');
  assert.equal(engine.getDebugState().protectedParticleCount, 0);

  preset = 'today';
  range = { start: now - 3600000, end: now };
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().protectedParticleCount, 0, 'returning to today must not replay cleared non-live queue');

  R._unmountAll();
  engine.dispose();
});

test('regression FX-2: dual-zone 300-slot pool isolates protected fireworks from massive stream/think floods with zero concentric rings', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  let opts = { enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', motionLevel: 'rich' };
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true
  });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const anchorEl = dom.makeElement('div');
  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  });

  renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });

  const { emitParticles } = engine.getDebugState()._helpers;

  // Emit a settle firework into protected zone [0..179] with 0 rings
  emitParticles(anchorEl, 26, 'settle');
  const beforeFlood = engine.getDebugState();
  assert.equal(beforeFlood.protectedParticleCount, 26, '26 settle sparks and 0 rings');
  assert.equal(beforeFlood.ambientParticleCount, 0);

  // Flood ambient zone with 240+ stream + 240 think particles -> ambient caps at 120, protected 100% untouched!
  for (let i = 0; i < 40; i++) {
    emitParticles(anchorEl, 6, 'stream');
    emitParticles(anchorEl, 6, 'think');
  }
  const afterFlood = engine.getDebugState();
  assert.equal(afterFlood.protectedParticleCount, 26, 'protected firework sparks must survive 100% intact');
  assert.equal(afterFlood.ambientParticleCount, 120, 'ambient zone must cap strictly at 120 slots');
  assert.equal(afterFlood.activeParticleCount, 146);

  // Saturate protected zone with extreme concurrent crits (> 180) -> caps at 180 with 0 rings
  dom.win._flushRafFrame(16);
  dom.win._flushRafFrame(120);
  for (let i = 0; i < 6; i++) {
    emitParticles(anchorEl, 50, 'crit');
  }
  const saturated = engine.getDebugState();
  assert.equal(saturated.protectedParticleCount, 180, 'protected zone must cap at 180 slots');

  // Switch to subtle tier mid-flight -> all previously allocated particles still decay to 0 and rAF hibernates cleanly!
  opts = { ...opts, motionLevel: 'subtle' };
  engine.syncOptions();
  for (let ts = 200; ts <= 2600; ts += 80) {
    dom.win._flushRafFrame(ts);
  }
  const idle = engine.getDebugState();
  assert.equal(idle.activeParticleCount, 0);
  assert.equal(idle.protectedParticleCount, 0);
  assert.equal(idle.ambientParticleCount, 0);
  assert.equal(idle.rafActive, false, 'rAF must hibernate at 0% CPU after dual-zone pool drains');

  // Verify subtle tier zone bounds (120 protected / 80 ambient = 200 total)
  for (let i = 0; i < 30; i++) emitParticles(anchorEl, 10, 'stream');
  for (let i = 0; i < 10; i++) emitParticles(anchorEl, 30, 'settle');
  const subtleFull = engine.getDebugState();
  assert.equal(subtleFull.ambientParticleCount, 80, 'subtle ambient zone must cap at 80 slots');
  assert.equal(subtleFull.protectedParticleCount, 120, 'subtle protected zone must cap at 120 slots');
  assert.equal(subtleFull.activeParticleCount, 200);

  R._unmountAll();
  engine.dispose();
});

test('regression FX-3: resizeCanvas skips unchanged size without wiping bitmap, redraws active frame immediately on real resize, and applies +16px canvas bleed', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  assert.equal(
    CLIENT_SRC.includes('.agy-lb-canvas{position:absolute;inset:-16px;width:calc(100% + 32px);height:calc(100% + 32px);'),
    true,
    'canvas CSS must bleed 16px outward to prevent top-edge firework clipping'
  );

  let stageW = 320;
  let stageH = 180;
  const stageEl = dom.makeElement('div');
  stageEl.getBoundingClientRect = () => ({ left: 20, top: 30, width: stageW, height: stageH });

  const anchorEl = dom.makeElement('div');
  anchorEl.getBoundingClientRect = () => ({ left: 100, top: 80, width: 100, height: 40 });

  let widthWrites = 0;
  let clearCalls = 0;
  let drawCalls = 0;
  const canvasEl = dom.makeElement('canvas');
  let rawWidth = 0;
  let rawHeight = 0;
  Object.defineProperty(canvasEl, 'width', {
    get: () => rawWidth,
    set: v => { widthWrites++; rawWidth = v; },
    configurable: true
  });
  Object.defineProperty(canvasEl, 'height', {
    get: () => rawHeight,
    set: v => { rawHeight = v; },
    configurable: true
  });
  const trackedCtx = {
    setTransform() {},
    clearRect() { clearCalls++; },
    save() {},
    restore() {},
    beginPath() {},
    arc() {},
    stroke() { drawCalls++; },
    fill() { drawCalls++; },
    moveTo() {},
    lineTo() {},
    closePath() {},
    translate() {},
    rotate() {}
  };
  canvasEl.getContext = () => trackedCtx;

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });

  renderTree(engine.renderOverviewMetrics({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });

  // Initial mount sets canvas size with +32px bleed (352 x 212) at capped dpr=2
  assert.equal(widthWrites, 1);
  assert.equal(engine.getDebugState().canvasWidth, 352);
  assert.equal(engine.getDebugState().canvasHeight, 212);
  assert.equal(canvasEl.width, 704);
  assert.equal(canvasEl.height, 424);

  // getAnchorPoint positions at balanced right-center of value wrap + 16px canvas bleed: (100 - 20 + 62) + 16 = 158, (80 - 30 + 20) + 16 = 86
  const pt = engine.getDebugState()._helpers.getAnchorPoint(anchorEl);
  assert.equal(pt.x, 158);
  assert.equal(pt.y, 86);

  // Emit active firework particles (0 rings)
  engine.getDebugState()._helpers.emitParticles(anchorEl, 18, 'settle');
  const activeBefore = engine.getDebugState().activeParticleCount;
  assert.equal(activeBefore, 18);

  // No-op ResizeObserver notification (unchanged dimensions) MUST skip setting canvas.width completely!
  clearCalls = 0;
  drawCalls = 0;
  dom.observedResizes[0].cb();
  assert.equal(widthWrites, 1, 'unchanged resizeCanvas must NOT rewrite canvas.width or clear bitmap');
  assert.equal(clearCalls, 0);
  assert.equal(drawCalls, 0);

  // Genuine stage resize -> updates canvas dimensions AND immediately redraws active particles on the same frame!
  stageW = 420;
  stageH = 200;
  dom.observedResizes[0].cb();
  assert.equal(widthWrites, 2, 'real resize must update canvas.width');
  assert.equal(engine.getDebugState().canvasWidth, 452);
  assert.equal(engine.getDebugState().canvasHeight, 232);
  assert.equal(canvasEl.width, 904);
  assert.equal(clearCalls, 1, 'real resize must redraw canvas immediately');
  assert.ok(drawCalls > 0, 'real resize must immediately redraw active particles with zero blank frame');
  assert.equal(engine.getDebugState().activeParticleCount, activeBefore, 'immediate redraw must not advance particle dt/life');

  R._unmountAll();
  engine.dispose();
});

test('regression FX-4: zero .agy-lb-sweep nodes, settle triggers .agy-lb-card-flash, settleFxGuardUntilMs blocks weak stream pulses, and float badges deduplicate per card', () => {
  let fakeNow = Date.parse('2026-12-10T17:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  const { createLiveBurn } = loadFactoryInVm({ Date: MockDate });
  const dom = createFakeDom();

  const prov = createFakeProvider('fg-guard', {
    conversationId: 'fg-guard',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: '正在流式持续输出代码片段。'.repeat(10) } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling' }),
    hasModule: () => true,
    currentId: () => 'fg-guard',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'fg-guard', provider: prov.provider }]
    }
  });
  engine.ingestDashboard({ updatedAtMs: fakeNow - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const cardEls = [];
  const valEls = [];
  let sweepNodeCount = 0;
  const baseRender = createMiniReact();
  const origCreateEl = baseRender.R.createElement;
  const customR = {
    ...baseRender.R,
    createElement: origCreateEl
  };

  function bindAllRefs(tree) {
    if (!tree || typeof tree !== 'object') return;
    if (String(tree.props?.className || '').includes('agy-lb-sweep')) {
      sweepNodeCount++;
    }
    if (tree.props?.ref && typeof tree.props.ref === 'object') {
      if (tree.props['data-testid'] === 'agy-live-burn-metrics') tree.props.ref.current = stageEl;
      else if (tree.props['data-testid'] === 'agy-live-burn-canvas') tree.props.ref.current = canvasEl;
      else if (String(tree.props.className || '').includes('agy-lb-card')) {
        const el = dom.makeElement('div');
        cardEls.push(el);
        tree.props.ref.current = el;
      } else if (String(tree.props.className || '').includes('agy-lb-value-wrap')) {
        const el = dom.makeElement('div');
        valEls.push(el);
        tree.props.ref.current = el;
      }
    }
    for (const c of tree.children || []) bindAllRefs(c);
  }

  const makeApi = () => ({
    R: customR,
    h: origCreateEl,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 5000, inputTokens: 2000, cacheReadTokens: 2500, outputTokens: 500, cost: 0.5, priced: 1, success: 1, errors: 0, points: [] },
    preset: 'today',
    range: { start: fakeNow - 3600000, end: fakeNow },
    active: true
  });

  function renderWithDomRefs() {
    sweepNodeCount = 0;
    cardEls.length = 0;
    valEls.length = 0;
    const rawTree = engine.renderOverviewMetrics(makeApi());
    return baseRender.renderTree({
      ...rawTree,
      type: props => {
        const out = rawTree.type.render(props);
        bindAllRefs(out);
        return out;
      }
    });
  }

  renderWithDomRefs();
  assert.equal(sweepNodeCount, 0, 'rendered tree must contain zero .agy-lb-sweep nodes');
  assert.equal(cardEls.length, 3);
  assert.equal(valEls.length, 3);

  // Trigger settlement -> sets settleFxGuardUntilMs (+780ms), inner edge .agy-lb-card-flash + strong .agy-lb-pop!
  engine.ingestState('bg-guard', {
    requests: [{
      id: 'guard-settle-1',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: fakeNow,
      inputTokens: 1000,
      cacheReadTokens: 8000,
      outputTokens: 300,
      costUsd: 0.015
    }]
  });
  renderWithDomRefs();
  const [cardReq, cardTok, cardCost] = cardEls;
  const [, valTok, valCost] = valEls;

  assert.equal(engine.getDebugState().settleFxGuardUntilMs, fakeNow + 780);
  assert.equal(cardReq.classList.contains('agy-lb-card-flash'), true);
  assert.equal(cardTok.classList.contains('agy-lb-card-flash'), true);
  assert.equal(cardCost.classList.contains('agy-lb-card-flash'), true);
  assert.equal(cardReq.style._vars['--agy-lb-flash-color'], 'var(--agy-lb-cyan)');
  assert.equal(cardTok.style._vars['--agy-lb-flash-color'], 'var(--agy-lb-cyan)');
  assert.equal(cardCost.style._vars['--agy-lb-flash-color'], 'var(--agy-lb-gold)');
  assert.equal(valTok.classList.contains('agy-lb-pop'), true);

  // Advance rAF dt by 950ms (> 860ms stream pulse interval) while wall-clock fakeNow stays inside guard window (+300ms < +780ms)!
  fakeNow += 300;
  let rafTs = 16;
  for (let i = 0; i < 10; i++) {
    rafTs += 95;
    dom.win._flushRafFrame(rafTs);
  }
  assert.equal(valTok.classList.contains('agy-lb-pop'), true, 'weak stream pulse must NOT interrupt strong settle pop inside guard window');
  assert.equal(valTok.classList.contains('agy-lb-pulse'), false);

  // Advance wall-clock past guard window (+520ms -> total +820ms > 780ms) and keep streaming -> weak pulse resumes & 0 stream float badges!
  fakeNow += 520;
  for (let i = 0; i < 15; i++) {
    rafTs += 95;
    dom.win._flushRafFrame(rafTs);
  }
  assert.equal(valTok.classList.contains('agy-lb-pulse'), true, 'weak stream pulse resumes after guard window expires');
  assert.equal(valCost.classList.contains('agy-lb-pulse'), true);
  assert.equal(engine.getDebugState().activeFloatBadgeTones.includes('stream'), false, 'streaming must spawn 0 float badges');

  // Single-badge deduplication per card: consecutive settlements on same card replace old badge immediately!
  const { spawnFloatBadge } = engine.getDebugState()._helpers;
  for (let i = 0; i < 6; i++) {
    spawnFloatBadge(cardTok, `+${i + 1}K`, 'settle', 'tok');
    spawnFloatBadge(cardCost, `+$0.0${i + 1}`, 'cost', 'cost');
  }
  assert.equal(cardTok.children.filter(c => c.className === 'agy-lb-float').length, 1, 'cardTok must hold at most 1 float badge');
  assert.equal(cardCost.children.filter(c => c.className === 'agy-lb-float').length, 1, 'cardCost must hold at most 1 float badge');
  assert.equal(cardTok.children[0].textContent, '+6K');
  assert.equal(cardCost.children[0].textContent, '+$0.06');
  assert.equal(engine.getDebugState().activeFloatBadgeCount, 2);

  baseRender.R._unmountAll();
  engine.dispose();
});

test('regression Scheme-A: thinking stopwatch writes compact thinkClock directly with 0 React re-renders, light/dark palettes use cohesive ionized hues, and never fakes numbers', () => {
  let fakeNow = Date.parse('2026-12-10T18:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  const { createLiveBurn } = loadFactoryInVm({ Date: MockDate });
  const dom = createFakeDom();
  const baseRender = createMiniReact();

  const prov = createFakeProvider('chat-charge', {
    conversationId: 'chat-charge',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: { stepsSlice: { startIndex: 0 }, stepsInSlice: [], generatorMetadatasInSlice: [] }
  });

  let opts = { enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', memoryEcoCss: false };
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true,
    currentId: () => 'chat-charge',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'chat-charge', provider: prov.provider }]
    }
  });
  engine.ingestDashboard({ updatedAtMs: fakeNow - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const thinkClockEl = dom.makeElement('span');
  const capturedFillStyles = [];
  const capturedFillAlphas = [];
  let strokeCount = 0;

  const ctx = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    arc() {},
    stroke() { strokeCount++; },
    fill() {
      capturedFillStyles.push(this.fillStyle);
      capturedFillAlphas.push(this.globalAlpha);
    },
    moveTo() {},
    lineTo() {},
    closePath() {},
    translate() {},
    rotate() {}
  };
  canvasEl.getContext = () => ctx;

  function bindRefs(tree) {
    if (!tree || typeof tree !== 'object') return;
    if (tree.props?.ref && typeof tree.props.ref === 'object') {
      if (tree.props['data-testid'] === 'agy-live-burn-metrics') tree.props.ref.current = stageEl;
      else if (tree.props['data-testid'] === 'agy-live-burn-canvas') tree.props.ref.current = canvasEl;
      else if (tree.props['data-testid'] === 'agy-live-burn-think-clock') tree.props.ref.current = thinkClockEl;
    }
    for (const c of tree.children || []) bindRefs(c);
  }

  const baseSummary = {
    requests: [{ id: 'base-t0' }],
    tokens: 50000,
    inputTokens: 20000,
    cacheReadTokens: 25000,
    outputTokens: 5000,
    cost: 0.75,
    priced: 1,
    success: 1,
    errors: 0,
    points: []
  };

  const makeApi = () => ({
    R: baseRender.R,
    h: baseRender.h,
    t: s => s,
    text: zh => zh,
    baseSummary,
    preset: 'today',
    range: { start: fakeNow - 3600000, end: fakeNow },
    active: true
  });

  function renderWithRefs() {
    const rawTree = engine.renderOverviewMetrics(makeApi());
    return baseRender.renderTree({
      ...rawTree,
      type: props => {
        const out = rawTree.type.render(props);
        bindRefs(out);
        return out;
      }
    });
  }

  renderWithRefs();
  const revBefore = engine.getDebugState().liveRev;

  // 1) Advance 10.4s into silent thinking -> compact thinkClock updates directly via rAF with 0 React re-renders AND zero fake tokens/cost!
  fakeNow += 10400;
  dom.win._flushRafFrame(16);
  dom.win._flushRafFrame(130);
  assert.equal(thinkClockEl.textContent, '思考 10.4s', 'thinkClock must render compact elapsed seconds directly via rAF');
  assert.equal(engine.getDebugState().liveRev, revBefore, 'thinkClock ticks must cause 0 liveStore/React re-renders');
  assert.equal(engine.getDebugState().roll.targetTok, 50000, 'silent thinking must NEVER fabricate fake tokens');
  assert.equal(engine.getDebugState().roll.targetCost, 0.75, 'silent thinking must NEVER fabricate fake cost');
  assert.equal(engine.getDebugState().protectedParticleCount, 0, 'thinking particles must never enter protected firework zone');
  assert.ok(engine.getDebugState().ambientParticleCount > 0, 'thinking phase must emit ambient stardust particles');

  // 2) Ensure emitParticles inside rafLoop never spawns duplicate rAF loops
  let rafTs = 130;
  for (let i = 0; i < 6; i++) {
    rafTs += 95;
    fakeNow += 95;
    dom.win._flushRafFrame(rafTs);
  }
  assert.equal(dom.win._rafCount(), 1, 'emitParticles inside rafLoop must never spawn duplicate rAF loops');

  // 3) Light theme cohesive ionized palette + tapered wedge fill passes (0 pill-line strokes!)
  dom.doc.documentElement.classList.add('light');
  dom.win._dispatch('themechange');
  const lightPalette = engine.getDebugState().palette;
  assert.equal(lightPalette.tone, 'light');
  assert.deepEqual([...lightPalette.streamColors], ['#0284C7', '#0EA5E9', '#0369A1']);
  assert.deepEqual([...lightPalette.thinkColors], ['#7C3AED', '#6366F1']);
  assert.deepEqual([...lightPalette.settleColors], ['#D97706', '#F59E0B', '#0284C7']);
  assert.deepEqual([...lightPalette.critColors], ['#E11D48', '#F43F5E', '#D97706']);
  assert.equal(lightPalette.haloAlpha, 0.36);

  capturedFillStyles.length = 0;
  capturedFillAlphas.length = 0;
  strokeCount = 0;
  engine.getDebugState()._helpers.emitParticles(stageEl, 12, 'settle');
  rafTs += 30;
  dom.win._flushRafFrame(rafTs);
  assert.equal(strokeCount, 0, 'tapered comet sparks and stars must draw cleanly via fill() with 0 thick line strokes');
  assert.equal(capturedFillStyles.includes(lightPalette.coreByMode.settle), true, 'light theme settle sparks must use same-hue deep focal core');
  assert.ok(capturedFillAlphas.some(a => a >= 0.16 && a <= 0.25), 'outer halo pass must use subtle ~0.22 alpha');

  // Switch back to dark theme -> restores #FFFFFF core and dark ionized palette
  dom.doc.documentElement.classList.remove('light');
  dom.doc.documentElement.classList.add('dark');
  dom.win._dispatch('themechange');
  const darkPalette = engine.getDebugState().palette;
  assert.equal(darkPalette.tone, 'dark');
  assert.equal(darkPalette.core, '#FFFFFF');
  assert.deepEqual([...darkPalette.streamColors], ['#22D3EE', '#38BDF8', '#7DD3FC']);

  // 4) Eco mode stops rAF and falls back to compact static '思考中' label
  opts = { ...opts, memoryEcoCss: true };
  engine.syncOptions();
  renderWithRefs();
  assert.equal(thinkClockEl.textContent, '思考中', 'Eco mode must revert thinkClock to compact static label');
  assert.equal(engine.getDebugState().rafActive, false, 'Eco mode must not keep rAF running');

  baseRender.R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 18. Blue streaming salvo firework anti-reset, first-frame burst + ambient ring, and syncOptions idempotency
// ---------------------------------------------------------------------------

test('regression Blue-FX-a: ambient pool never kills mid-air particles (<90% maxLife), lets sparks bloom >55px to natural decay, and recycles only dying (>=90%) slots', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  let opts = { enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', motionLevel: 'rich' };
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true
  });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const anchorEl = dom.makeElement('div');
  anchorEl.getBoundingClientRect = () => ({ left: 120, top: 80, width: 100, height: 36 });

  renderTree(engine.renderOverviewMetrics({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });

  const { emitParticles, getAnchorPoint } = engine.getDebugState()._helpers;
  const origin = getAnchorPoint(anchorEl);

  // Fill all 120 ambient slots completely
  for (let i = 0; i < 20; i++) {
    emitParticles(anchorEl, 11, 'stream');
  }
  assert.equal(engine.getDebugState().ambientParticleCount, 120);
  assert.equal(engine.getDebugState().protectedParticleCount, 0);

  // Advance to mid-flight (~0.25s, well below 0.90 * minMaxLife = 0.90 * 0.52 = 0.468s)
  let rafTs = 16;
  dom.win._flushRafFrame(rafTs); // initial frame dt = 0.016s
  for (const stepMs of [80, 80, 74]) {
    rafTs += stepMs;
    dom.win._flushRafFrame(rafTs);
  }

  const midAirBefore = engine.getDebugState().ambientParticles.filter(p => p.active);
  assert.equal(midAirBefore.length, 120, 'all 120 ambient particles must still be mid-flight at ~0.25s');
  for (const p of midAirBefore) {
    assert.ok(p.life >= 0.24 && p.life < p.maxLife * 0.9, `expected mid-air life ~0.25s, got ${p.life}/${p.maxLife}`);
  }

  // Repeatedly emit new streaming salvos while ambient pool is full of mid-air particles -> ZERO mid-air resets!
  for (let i = 0; i < 15; i++) {
    emitParticles(anchorEl, 11, 'stream');
  }
  const midAirAfter = engine.getDebugState().ambientParticles.filter(p => p.active);
  assert.equal(midAirAfter.length, 120);
  for (let i = 0; i < 120; i++) {
    assert.equal(midAirAfter[i].slot, midAirBefore[i].slot);
    assert.equal(midAirAfter[i].life, midAirBefore[i].life, `slot ${midAirBefore[i].slot} life must never be reset mid-air`);
    assert.equal(midAirAfter[i].x, midAirBefore[i].x, `slot ${midAirBefore[i].slot} x must never be yanked back to origin`);
    assert.equal(midAirAfter[i].y, midAirBefore[i].y, `slot ${midAirBefore[i].slot} y must never be yanked back to origin`);
    assert.ok(midAirAfter[i].y, `slot ${midAirAfter[i].slot} y must stay valid`);
  }
  const upwardOrRight = midAirAfter.filter(p => p.vx > 0 || p.vy < 0).length;
  assert.ok(upwardOrRight >= midAirAfter.length * 0.9, 'stream comet sparks must fan gracefully upward and outward to the right');

  // Step frames at 60fps until natural decay, measuring maximum outward bloom radius from origin
  let maxSparkRadius = 0;
  let sawDyingRecycle = false;
  for (let step = 0; step < 75; step++) {
    rafTs += 17;
    dom.win._flushRafFrame(rafTs);
    const snap = engine.getDebugState();
    for (const p of snap.ambientParticles) {
      if (!p.active) continue;
      const dist = Math.hypot(p.x - origin.x, p.y - origin.y);
      if (dist > maxSparkRadius) maxSparkRadius = dist;
    }
    // Verify that when all slots are still active AND at least one reaches >= 90% maxLife, dying slot recycling works cleanly
    if (!sawDyingRecycle && snap.ambientParticleCount === 120 && snap.ambientParticles.some(p => p.active && p.life >= p.maxLife * 0.90)) {
      emitParticles(anchorEl, 1, 'stream');
      const postRecycle = engine.getDebugState();
      assert.equal(postRecycle.ambientParticleCount, 120, 'recycling a dying active slot must not double-increment activeParticleCount');
      assert.equal(postRecycle.activeParticleCount, 120);
      assert.equal(postRecycle.ambientParticles.some(p => p.active && p.life === 0), true, 'dying (>=90%) slot can be recycled cleanly');
      sawDyingRecycle = true;
    }
  }

  assert.ok(maxSparkRadius > 55, `blue streaming comet sparks must bloom outward > 55px, got ${maxSparkRadius.toFixed(1)}px`);
  assert.equal(engine.getDebugState().ambientParticleCount, 0, 'all ambient particles must naturally decay to 0');
  assert.equal(engine.getDebugState().activeParticleCount, 0);
  assert.equal(engine.getDebugState().rafActive, false);

  R._unmountAll();
  engine.dispose();
});

test('regression Blue-FX-b: entering streaming from thinking bursts immediately on frame 1 with tapered sparks (0 rings, 0 protected pollution) and single-line header CSS', () => {
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-card>.pt-row{flex-wrap:nowrap;gap:8px;min-width:0}'),
    true,
    'STYLE_TEXT must lock card header row to nowrap to prevent height jitter'
  );
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-card>.pt-row>:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}'),
    true,
    'STYLE_TEXT must prevent card title text wrapping'
  );
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-rate{display:inline-flex;align-items:center;padding:1px 7px;border-radius:9999px;') && !CLIENT_SRC.includes('min-width:72px'),
    true,
    'STYLE_TEXT must style rate badge as a compact pill without min-width:72px bloat'
  );
  assert.equal(
    CLIENT_SRC.includes('@keyframes agy-lb-stream-subtle') && CLIENT_SRC.includes('@keyframes agy-lb-stream-bar'),
    true,
    'STYLE_TEXT must include top cyan stream bar and subtle breathing border for streaming phase'
  );

  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  dom.doc.documentElement.classList.add('light');
  const baseRender = createMiniReact();

  // Start in 'thinking' phase with user's exact subtle + light optics profile
  const prov = createFakeProvider('chat-blue-salvo', {
    conversationId: 'chat-blue-salvo',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'GENERATING',
        step: { case: 'plannerResponse', value: { response: '', thinking: '思考阶段推演中...' } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', motionLevel: 'subtle' }),
    hasModule: id => ['live-burn', 'telemetry', 'optics'].includes(id),
    currentId: () => 'chat-blue-salvo',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'chat-blue-salvo', provider: prov.provider }]
    }
  });
  engine.ingestDashboard({ updatedAtMs: Date.now() - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  assert.equal(engine.getDebugState().motionProfile.tier, 'subtle');
  assert.equal(engine.getDebugState().motionProfile.fpsLimit, 60);
  assert.equal(engine.getDebugState().motionProfile.maxParticles, 200);

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const valEls = [];
  function bindRefs(tree) {
    if (!tree || typeof tree !== 'object') return;
    if (tree.props?.ref && typeof tree.props.ref === 'object') {
      if (tree.props['data-testid'] === 'agy-live-burn-metrics') tree.props.ref.current = stageEl;
      else if (tree.props['data-testid'] === 'agy-live-burn-canvas') tree.props.ref.current = canvasEl;
      else if (String(tree.props.className || '').includes('agy-lb-value-wrap')) {
        const el = dom.makeElement('div');
        valEls.push(el);
        tree.props.ref.current = el;
      }
    }
    for (const c of tree.children || []) bindRefs(c);
  }

  const makeApi = () => ({
    R: baseRender.R,
    h: baseRender.h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 5000, inputTokens: 2000, cacheReadTokens: 2500, outputTokens: 500, cost: 0.5, priced: 1, success: 1, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  });

  function renderWithRefs() {
    valEls.length = 0;
    const rawTree = engine.renderOverviewMetrics(makeApi());
    return baseRender.renderTree({
      ...rawTree,
      type: props => {
        const out = rawTree.type.render(props);
        bindRefs(out);
        return out;
      }
    });
  }

  renderWithRefs();
  assert.equal(engine.getDebugState().activePhases['chat-blue-salvo']?.phase, 'thinking');

  // Frame 1 at t=16ms while in 'thinking' (dt=16ms < 165ms thinkEveryMs, so 0 particles emitted yet, lastObservedRafPhase='thinking')
  dom.win._flushRafFrame(16);
  assert.equal(engine.getDebugState().ambientParticleCount, 0);
  assert.equal(engine.getDebugState().protectedParticleCount, 0);

  // Transition from 'thinking' -> 'streaming'
  prov._update({
    conversationId: 'chat-blue-salvo',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: {
          case: 'plannerResponse',
          value: {
            response: '切入蓝色流式阶段，第一帧必须立刻炸出成团蓝色烟花与扩散波纹环！'.repeat(6),
            thinking: '思考阶段推演中...'
          }
        }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  renderWithRefs();
  assert.equal(engine.getDebugState().activePhases['chat-blue-salvo']?.phase, 'streaming');

  // Flush JUST ONE 60fps frame (t=34ms, dt=18ms << 360ms sparkEveryMs) -> MUST burst immediately on frame 1!
  dom.win._flushRafFrame(34);
  const frame1 = engine.getDebugState();
  const streamSparks = frame1.ambientParticles.filter(p => p.active && p.mode === 'stream' && p.kind !== 'ring');
  const streamRings = frame1.ambientParticles.filter(p => p.active && p.mode === 'stream' && p.kind === 'ring');

  assert.ok(streamSparks.length >= 10, `expected immediate salvo burst of >=10 subtle sparks across Tok & Cost cards, got ${streamSparks.length}`);
  assert.equal(streamRings.length, 0, 'ambient stream must emit 0 concentric rings');
  assert.equal(frame1.protectedParticleCount, 0, 'ambient stream sparks must NEVER pollute protected zone [0..179]');

  // Next 60fps frame (t=52ms, dt=18ms) advances particles smoothly at 60fps without re-emitting prematurely
  const countAfterBurst = frame1.ambientParticleCount;
  dom.win._flushRafFrame(52);
  const frame2 = engine.getDebugState();
  assert.equal(frame2.ambientParticleCount, countAfterBurst, 'salvo cadence must hold steady between bursts without per-frame dribble');
  assert.ok(frame2.ambientParticles.filter(p => p.active).every(p => p.life > 0.03), '60fps frame at +18ms must advance subtle particles without 30fps frame-skipping');

  baseRender.R._unmountAll();
  engine.dispose();
});

test('regression Blue-FX-c: syncOptions() short-circuits idempotently when signature is unchanged without bumping liveRev or scanning DOM/Redux', () => {
  const { createLiveBurn } = loadFactoryInVm();
  let opts = {
    enabled: true,
    liveBurnEnabled: true,
    liveBurnMode: 'rolling',
    liveBurnMicroDecimals: true,
    liveBurnBackgroundSync: true,
    currency: 'USD',
    tokenUnit: 'compact',
    language: 'zh-CN',
    motionLevel: 'subtle'
  };
  let mods = new Set(['live-burn', 'telemetry', 'optics']);
  let ssh = false;
  let providerScans = 0;
  let storeReads = 0;

  const prov = createFakeProvider('chat-idem', { conversationId: 'chat-idem', status: 2 });
  const baseStore = createFakeReduxStore({ 'bg-idem': { stepCount: 1, status: 2 } });
  const trackedStore = {
    getState: () => {
      storeReads++;
      return baseStore.getState();
    },
    subscribe: baseStore.subscribe
  };

  const engine = createLiveBurn({
    options: () => opts,
    hasModule: id => mods.has(id),
    isSsh: () => ssh,
    currentId: () => 'chat-idem',
    adapter: {
      mountedAgentProviders: () => {
        providerScans++;
        return [{ conversationId: 'chat-idem', provider: prov.provider }];
      },
      store: () => trackedStore
    }
  });

  const rev0 = engine.getDebugState().liveRev;
  const scans0 = providerScans;
  const reads0 = storeReads;

  // Simulate high-frequency streaming refresh() -> applyOptions() -> syncOptions() with unchanged config
  for (let i = 0; i < 15; i++) {
    engine.syncOptions();
  }
  assert.equal(engine.getDebugState().liveRev, rev0, 'unchanged syncOptions() must NOT increment liveRev');
  assert.equal(providerScans, scans0, 'unchanged syncOptions() must NOT rescan mountedAgentProviders');
  assert.equal(storeReads, reads0, 'unchanged syncOptions() must NOT rescan Redux store');

  // Genuine option change (currency USD -> CNY) updates signature and notifies once
  opts = { ...opts, currency: 'CNY' };
  engine.syncOptions();
  assert.equal(engine.getDebugState().liveRev, rev0 + 1);

  // Subsequent unchanged calls short-circuit again
  engine.syncOptions();
  engine.syncOptions();
  assert.equal(engine.getDebugState().liveRev, rev0 + 1);

  // Genuine module/motion change (uninstall optics -> subtle becomes full) updates signature and notifies once
  mods.delete('optics');
  engine.syncOptions();
  assert.equal(engine.getDebugState().motionProfile.tier, 'full');
  assert.equal(engine.getDebugState().liveRev, rev0 + 2);

  // Genuine SSH state change updates signature
  ssh = true;
  engine.syncOptions();
  assert.equal(engine.getDebugState().liveRev, rev0 + 3);
  engine.syncOptions();
  assert.equal(engine.getDebugState().liveRev, rev0 + 3);

  engine.dispose();
});

// ---------------------------------------------------------------------------
// 19. COMBO 4-bug root-cause regressions (cold-start/prefetch historical guard, view scope filter & reset, early-timer self-healing, single badge layout)
// ---------------------------------------------------------------------------

test('regression COMBO-a: intercepts cold-start (baseUpdatedAtMs===0) and prefetched historical sessions via seenHistoricalIds (LRU 1024) and narrows sessionDelta sinceMs', async () => {
  let fakeNow = Date.parse('2026-12-11T08:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  const { createLiveBurn } = loadFactoryInVm({ Date: MockDate });
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();
  const store = createFakeReduxStore({
    'bg-cold': { stepCount: 1, status: 'RUNNING', lastModifiedTime: new MockDate(fakeNow).toISOString() }
  });

  const rpcCalls = [];
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-cold',
    isSsh: () => false,
    adapter: { store: () => store },
    request: async (method, payload) => {
      rpcCalls.push({ method, payload });
      return {
        ok: true,
        items: {
          'bg-cold': {
            stamp: 'st-cold-1',
            requests: [{
              id: 'bg-hist-old',
              conversationId: 'bg-cold',
              model: 'claude-opus-5-5',
              status: 'success',
              timestampMs: fakeNow - 15000,
              durationMs: 500,
              inputTokens: 4000,
              cacheReadTokens: 20000,
              outputTokens: 600,
              costUsd: 0.03
            }]
          }
        },
        locked: []
      };
    }
  });

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: fakeNow - 3600000, end: fakeNow + 60000 },
    active: true
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });

  // 1) Cold-start (baseUpdatedAtMs === 0): 50 historical requests from engineStartedAtMs - 10000 flood ingestState
  assert.equal(engine.getDebugState().baseUpdatedAtMs, 0);
  const coldHistoricalBatch = Array.from({ length: 50 }, (_, i) => ({
    id: `cold-hist-${i}`,
    conversationId: 'fg-cold',
    model: 'claude-opus-5-5',
    status: 'success',
    timestampMs: fakeNow - 10000,
    durationMs: 500,
    inputTokens: 25000,
    cacheReadTokens: 1000,
    outputTokens: 800,
    costUsd: 0.12
  }));
  engine.ingestState('fg-cold', { requests: coldHistoricalBatch });
  renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });

  assert.equal(engine.getDebugState().settledCount, 0, 'cold-start historical requests must never enter settledById');
  assert.equal(engine.getDebugState().combo.count, 0, 'cold-start historical requests must never bump COMBO');
  assert.equal(engine.getDebugState().pendingFxQueueLength, 0, 'cold-start historical requests must enqueue 0 fireworks');
  assert.equal(engine.getDebugState().protectedParticleCount, 0, 'cold-start historical requests must emit 0 fireworks');
  assert.equal(engine.getDebugState().seenHistoricalCount, 50);

  // Also verify cold-start Layer 2B sessionDelta uses engineStartedAtMs - 3000 (NOT -60000) and blocks historical responses
  store._setSummaries({
    'bg-cold': { stepCount: 2, status: 'IDLE', lastModifiedTime: new MockDate(fakeNow + 1000).toISOString() }
  });
  await wait(450);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].payload.sinceMs, fakeNow - 3000, 'cold-start sessionDelta sinceMs must be engineStartedAtMs - 3000');
  assert.equal(engine.getDebugState().settledCount, 0);
  assert.equal(engine.getDebugState().combo.count, 0);

  // 2) Immediately arriving fresh request at fakeNow settles normally and bumps combo.count === 1
  engine.ingestState('fg-cold', {
    requests: [
      ...coldHistoricalBatch,
      {
        id: 'fresh-live-1',
        conversationId: 'fg-cold',
        model: 'claude-opus-5-5',
        status: 'success',
        timestampMs: fakeNow,
        durationMs: 400,
        inputTokens: 1200,
        cacheReadTokens: 10000,
        outputTokens: 300,
        costUsd: 0.0128
      }
    ]
  });
  assert.equal(engine.getDebugState().settledCount, 1);
  assert.equal(engine.getDebugState().combo.count, 1);

  // 3) Dashboard loads (baseUpdatedAtMs > 0); hovering/prefetching an old session with 30 requests from 1h ago must NOT inflate settledCount or COMBO
  fakeNow += 1000;
  engine.ingestDashboard({
    updatedAtMs: fakeNow,
    requests: [{ id: 'dash-base-0', timestampMs: fakeNow - 30000 }],
    pricing: { rates: SAMPLE_RATES }
  });
  const prefetchedOldSession = Array.from({ length: 30 }, (_, i) => ({
    id: `prefetch-1h-${i}`,
    conversationId: 'old-session-hover',
    model: 'gemini-4-neon',
    status: 'success',
    timestampMs: fakeNow - 3600000 + i * 1000,
    durationMs: 800,
    inputTokens: 3000,
    cacheReadTokens: 15000,
    outputTokens: 500,
    costUsd: 0.02
  }));
  engine.ingestState('old-session-hover', { requests: prefetchedOldSession });
  assert.equal(engine.getDebugState().settledCount, 1, 'prefetched 1h-old session must not enter settledById');
  assert.equal(engine.getDebugState().combo.count, 1, 'prefetched 1h-old session must not bump COMBO');

  // 4) Undated live request (timestampMs: null, as emitted by service.mjs for undated steps) is NOT misclassified as 1970 historical
  engine.ingestState('fg-cold', {
    requests: [{
      id: 'fresh-undated-1',
      conversationId: 'fg-cold',
      model: 'gemini-4-neon',
      status: 'success',
      timestampMs: null,
      inputTokens: 1000,
      cacheReadTokens: 5000,
      outputTokens: 200,
      costUsd: 0.00675
    }]
  });
  assert.equal(engine.getDebugState().settledCount, 2);
  assert.equal(engine.getDebugState().combo.count, 2);

  // 5) Verify seenHistoricalIds LRU cap at 1024 and cleanup on dispose()
  const massiveOld = Array.from({ length: 1100 }, (_, i) => ({
    id: `lru-hist-${i}`,
    timestampMs: fakeNow - 7200000,
    inputTokens: 100,
    outputTokens: 50
  }));
  engine.ingestState('old-lru', { requests: massiveOld });
  assert.equal(engine.getDebugState().seenHistoricalCount, 1024, 'seenHistoricalIds must cap strictly at 1024');
  assert.equal(engine.getDebugState().settledCount, 2);

  R._unmountAll();
  engine.dispose();
  assert.equal(engine.getDebugState().seenHistoricalCount, 0, 'dispose() must clear seenHistoricalIds');
});

test('regression COMBO-b: filters pulse/COMBO by activeEmail & view range and resets active COMBO immediately on account or non-live range switch', () => {
  let fakeNow = Date.parse('2026-12-11T09:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  const { createLiveBurn } = loadFactoryInVm({ Date: MockDate });
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId, collectText } = createMiniReact();

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });
  // Dashboard updatedAtMs is fakeNow - 2000 so recent requests within [fakeNow - 6000 .. fakeNow] are NOT historical
  engine.ingestDashboard({ updatedAtMs: fakeNow - 2000, requests: [], pricing: { rates: SAMPLE_RATES } });

  let preset = 'custom';
  // Live-eligible custom range starting at fakeNow - 1000 and ending in the future
  let range = { start: fakeNow - 1000, end: fakeNow + 3600000 };
  let activeEmail = 'alice@example.com';
  const accountEmails = ['alice@example.com', 'bob@example.com'];

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  };

  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    n: v => String(v),
    money: v => `$${Number(v).toFixed(2)}`,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset,
    range,
    activeEmail,
    accountEmails,
    hasAnyAttr: true,
    active: true
  });

  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);

  // 1) Request for bob@example.com (non-matching account) + request for alice@example.com outside range.start (fakeNow - 4000 < range.start, >= baseUpdatedAtMs - 5000)
  engine.ingestState('c-scope', {
    requests: [
      {
        id: 'req-bob-1',
        accountEmail: 'bob@example.com',
        model: 'claude-opus-5-5',
        status: 'success',
        timestampMs: fakeNow,
        inputTokens: 2000,
        cacheReadTokens: 10000,
        outputTokens: 400,
        costUsd: 0.018
      },
      {
        id: 'req-alice-out-of-range',
        accountEmail: 'alice@example.com',
        model: 'claude-opus-5-5',
        status: 'success',
        timestampMs: fakeNow - 4000,
        inputTokens: 2000,
        cacheReadTokens: 10000,
        outputTokens: 400,
        costUsd: 0.018
      }
    ]
  });
  assert.equal(engine.getDebugState().settledCount, 2, 'out-of-scope live requests must still be stored in settledById for data integrity');
  assert.equal(engine.getDebugState().combo.count, 0, 'other account or out-of-range requests must NOT increment COMBO');
  assert.equal(engine.getDebugState().pendingFxQueueLength, 0, 'out-of-scope requests must NOT enqueue settle fireworks');
  assert.equal(engine.getDebugState().roll.turboRemainMs, 0, 'out-of-scope requests must NOT trigger turbo roller');

  // 2) Two matching requests for alice@example.com inside active range -> COMBO x2 & targetReq === 2
  engine.ingestState('c-scope', {
    requests: [
      { id: 'req-alice-1', accountEmail: 'alice@example.com', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 250, costUsd: 0.01 },
      { id: 'req-alice-2', accountEmail: 'alice@example.com', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow + 10, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 250, costUsd: 0.01 }
    ]
  });
  assert.equal(engine.getDebugState().combo.count, 2);
  const aliceTree = renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(collectText(findByTestId(aliceTree, 'agy-live-burn-combo')), 'COMBO x2');
  assert.equal(engine.getDebugState().roll.targetReq, 2);
  assert.ok(engine.getDebugState().roll.turboRemainMs >= 550);

  // 3) Switch activeEmail to bob@example.com -> active COMBO resets to 0 immediately on the same render, while bob's settled data is preserved!
  activeEmail = 'bob@example.com';
  const bobTree = renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().combo.count, 0, 'switching activeEmail must immediately reset COMBO to 0');
  assert.equal(findByTestId(bobTree, 'agy-live-burn-combo'), null, 'switched account view must not render residual COMBO badge');
  assert.equal(collectText(findByTestId(bobTree, 'agy-live-burn-req-main')), '1', 'bob previously settled request must appear accurately');

  // 4) Build COMBO x2 under bob@example.com, then switch preset to 'yesterday' -> resets COMBO to 0 immediately
  preset = 'today';
  range = { start: fakeNow - 3600000, end: fakeNow + 60000 };
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  engine.ingestState('c-scope', {
    requests: [
      { id: 'req-bob-2', accountEmail: 'bob@example.com', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow + 50, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 250, costUsd: 0.01 },
      { id: 'req-bob-3', accountEmail: 'bob@example.com', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow + 60, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 250, costUsd: 0.01 }
    ]
  });
  assert.equal(engine.getDebugState().combo.count, 2);

  preset = 'yesterday';
  range = { start: fakeNow - 172800000, end: fakeNow - 86400000 };
  const yestTree = renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(engine.getDebugState().combo.count, 0, 'switching to yesterday must reset COMBO immediately');
  assert.equal(findByTestId(yestTree, 'agy-live-burn-combo'), null);

  // Incoming today request while staying on yesterday must NOT bump COMBO
  engine.ingestState('c-scope', {
    requests: [
      { id: 'req-bob-while-yest', accountEmail: 'bob@example.com', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow + 100, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 250, costUsd: 0.01 }
    ]
  });
  assert.equal(engine.getDebugState().combo.count, 0);

  R._unmountAll();
  engine.dispose();
});

test('regression COMBO-c: early setTimeout wakeup (11985ms < 12000ms) self-heals by rescheduling remaining ms + 25ms and zeroes COMBO with liveRev refresh', () => {
  let fakeNow = Date.parse('2026-12-11T10:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  let timerSeq = 0;
  const timers = new Map();
  function fakeSetTimeout(fn, delay) {
    const rec = { id: ++timerSeq, fn, delay, cleared: false, unref() {} };
    timers.set(rec.id, rec);
    return rec;
  }
  function fakeClearTimeout(handle) {
    if (handle && timers.has(handle.id)) {
      timers.get(handle.id).cleared = true;
      timers.delete(handle.id);
    }
  }

  const { createLiveBurn } = loadFactoryInVm({
    Date: MockDate,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout
  });

  const engine = createLiveBurn({
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });
  engine.ingestDashboard({ updatedAtMs: fakeNow - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  // Settle 2 requests at t = fakeNow -> COMBO x2, schedules initial expiry timer (12000 + 25 = 12025ms)
  engine.ingestState('c-timer', {
    requests: [
      { id: 'tm-1', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 200, costUsd: 0.01 },
      { id: 'tm-2', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 200, costUsd: 0.01 }
    ]
  });
  assert.equal(engine.getDebugState().combo.count, 2);
  assert.equal(engine.getDebugState().combo.rawCount, 2);

  const initialTimer = [...timers.values()].find(t => t.delay === 12025);
  assert.ok(initialTimer, 'initial combo expiry timer should be scheduled for 12025ms');

  // Simulate OS timer waking up 15ms early: Date.now() - lastAtMs === 11985 < 12000
  fakeNow += 11985;
  const revBeforeEarly = engine.getDebugState().liveRev;
  timers.delete(initialTimer.id);
  initialTimer.fn();

  // Combo is still active at 11985ms, and timer MUST self-heal by rescheduling (12000 - 11985) + 25 = 40ms!
  assert.equal(engine.getDebugState().combo.count, 2);
  assert.equal(engine.getDebugState().combo.rawCount, 2);
  assert.equal(engine.getDebugState().liveRev, revBeforeEarly);
  const rescheduledTimer = [...timers.values()].find(t => t.delay === 40);
  assert.ok(rescheduledTimer, 'early wakeup must reschedule a second setTimeout for exact remaining 15ms + 25ms = 40ms');

  // Advance past 12000ms threshold (+40ms -> 12025ms >= 12000ms) and fire the rescheduled timer
  fakeNow += 40;
  timers.delete(rescheduledTimer.id);
  rescheduledTimer.fn();

  const afterExpiry = engine.getDebugState();
  assert.equal(afterExpiry.combo.count, 0, 'rescheduled timer must zero active combo count');
  assert.equal(afterExpiry.combo.rawCount, 0, 'rescheduled timer must zero state.combo.count');
  assert.equal(afterExpiry.combo.lastAtMs, 0, 'rescheduled timer must zero state.combo.lastAtMs');
  assert.equal(afterExpiry.liveRev, revBeforeEarly + 1, 'combo expiry must bump liveRev to refresh UI immediately');

  engine.dispose();
});

test('regression COMBO-d: renders strictly 1 .agy-lb-combo node beside Requests main number when comboCount===4 and 0 duplicate badges on Cost card', () => {
  assert.equal(
    CLIENT_SRC.includes('margin-left:8px;align-self:center;flex-shrink:0'),
    true,
    '.agy-lb-combo CSS must align vertically beside the main request count without shrinking'
  );

  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId, collectText } = createMiniReact();

  const now = Date.now();
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });
  engine.ingestDashboard({ updatedAtMs: now - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  // Settle 4 requests so comboCount === 4 (>= 3, previously duplicated onto Cost card header)
  engine.ingestState('c-layout', {
    requests: [1, 2, 3, 4].map(n => ({
      id: `lay-${n}`,
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: now + n,
      inputTokens: 1000,
      cacheReadTokens: 8000,
      outputTokens: 200,
      costUsd: 0.01
    }))
  });
  assert.equal(engine.getDebugState().combo.count, 4);

  function findAllNodes(node, predicate, acc = []) {
    if (!node || typeof node !== 'object') return acc;
    if (predicate(node)) acc.push(node);
    for (const c of node.children || []) findAllNodes(c, predicate, acc);
    return acc;
  }
  const hasClass = (node, cls) => String(node?.props?.className || '').split(/\s+/).includes(cls);

  const makeApi = (extra = {}) => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    icon: name => h('i', { 'data-icon': name }),
    n: v => String(v),
    money: v => `$${Number(v).toFixed(2)}`,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: now - 3600000, end: now + 60000 },
    isPendingEmpty: false,
    isUnavailableEmpty: false,
    active: true,
    ...extra
  });

  const tree = renderTree(engine.renderOverviewMetrics(makeApi()), {
    'agy-live-burn-metrics': dom.makeElement('div'),
    'agy-live-burn-canvas': dom.makeElement('canvas')
  });

  // 1) Total .agy-lb-combo nodes across the ENTIRE overview tree MUST be strictly 1
  const allComboNodes = findAllNodes(tree, n => hasClass(n, 'agy-lb-combo'));
  assert.equal(allComboNodes.length, 1, 'entire overview tree must render strictly 1 .agy-lb-combo badge');
  assert.equal(allComboNodes[0].props['data-testid'], 'agy-live-burn-combo');
  assert.equal(allComboNodes[0].props['data-tier'], 'super');
  assert.equal(collectText(allComboNodes[0]), 'COMBO x4');

  // 2) Card 1 header (.agy-lb-head-right) has 0 .agy-lb-combo; Card 1 value container (.agy-lb-value-wrap) holds reqMain + the single combo badge
  const reqCard = findAllNodes(tree, n => n.props?.['data-card'] === 'requests')[0];
  assert.ok(reqCard);
  const reqHeaderRight = findAllNodes(reqCard, n => hasClass(n, 'agy-lb-head-right'))[0];
  assert.equal(findAllNodes(reqHeaderRight, n => hasClass(n, 'agy-lb-combo')).length, 0, 'Requests card top-right header must have 0 COMBO badges');

  const reqValueWrap = findAllNodes(reqCard, n => hasClass(n, 'agy-lb-value-wrap'))[0];
  assert.equal(findAllNodes(reqValueWrap, n => hasClass(n, 'agy-lb-combo')).length, 1, 'Requests card main value container must hold the single COMBO badge');
  assert.equal(collectText(findByTestId(reqValueWrap, 'agy-live-burn-req-main')), '4');

  // 3) Card 3 (Cost) has 0 duplicate .agy-lb-combo badges
  const costCard = findAllNodes(tree, n => n.props?.['data-card'] === 'cost')[0];
  assert.ok(costCard);
  assert.equal(findAllNodes(costCard, n => hasClass(n, 'agy-lb-combo')).length, 0, 'Cost card must render 0 duplicate COMBO badges');

  // 4) When isPendingEmpty is true, COMBO badge is hidden cleanly alongside placeholder text
  const pendingTree = renderTree(engine.renderOverviewMetrics(makeApi({ isPendingEmpty: true })));
  assert.equal(findAllNodes(pendingTree, n => hasClass(n, 'agy-lb-combo')).length, 0);

  R._unmountAll();
  engine.dispose();
});

// ---------------------------------------------------------------------------
// 20. Visual overhaul & zero-squeeze multi-badge layout regressions (a, b, c)
// ---------------------------------------------------------------------------

test('regression Visual-a: expands tokMain to full comma precision (with data-expanded="long") during streaming/rolling and collapses back to 4.83M after 1600ms idle', () => {
  let fakeNow = Date.parse('2026-12-11T12:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  let timerSeq = 0;
  const timers = new Map();
  function fakeSetTimeout(fn, delay) {
    const rec = { id: ++timerSeq, fn, delay, at: fakeNow + delay, unref() {} };
    timers.set(rec.id, rec);
    return rec;
  }
  function fakeClearTimeout(handle) {
    if (handle && timers.has(handle.id)) timers.delete(handle.id);
  }
  function flushDueTimers() {
    for (const [id, rec] of [...timers.entries()]) {
      if (rec.at <= fakeNow) {
        timers.delete(id);
        rec.fn();
      }
    }
  }

  const { createLiveBurn } = loadFactoryInVm({
    Date: MockDate,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout
  });
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId, collectText } = createMiniReact();

  const prov = createFakeProvider('fg-expand', {
    conversationId: 'fg-expand',
    status: 'IDLE',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: { stepsSlice: { startIndex: 0 }, stepsInSlice: [], generatorMetadatasInSlice: [] }
  });

  let opts = {
    enabled: true,
    liveBurnEnabled: true,
    liveBurnMode: 'rolling',
    liveBurnMicroDecimals: true,
    tokenUnit: 'compact',
    memoryEcoCss: false
  };

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true,
    currentId: () => 'fg-expand',
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'fg-expand', provider: prov.provider }]
    }
  });
  engine.ingestDashboard({ updatedAtMs: fakeNow - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  const { formatShortDeltaNum } = engine.getDebugState()._helpers;
  assert.equal(formatShortDeltaNum(280), '+280');
  assert.equal(formatShortDeltaNum(1420), '+1.4K');
  assert.equal(formatShortDeltaNum(114117), '+114.1K');
  assert.equal(formatShortDeltaNum(1500000), '+1.5M');

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const tokMainEl = dom.makeElement('span');
  const tokDeltaEl = dom.makeElement('span');
  const refTargets = {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl,
    'agy-live-burn-tok-main': tokMainEl,
    'agy-live-burn-tok-delta': tokDeltaEl
  };

  const fmtCompact = v => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : String(v));
  const baseSummary = {
    requests: [{ id: 'base-v0' }],
    tokens: 4825942,
    inputTokens: 2000000,
    cacheReadTokens: 2800000,
    outputTokens: 25942,
    cost: 3.64,
    priced: 1,
    success: 1,
    errors: 0,
    points: []
  };

  const makeApi = () => ({
    R,
    h,
    t: s => s,
    text: zh => zh,
    n: fmtCompact,
    money: v => `$${Number(v).toFixed(2)}`,
    baseSummary,
    preset: 'today',
    range: { start: fakeNow - 3600000, end: fakeNow + 60000 },
    active: true
  });

  // 1) Static initial load (no streaming, no rolling): keeps concise fmtN '4.83M' with fullTokUntilMs === 0
  const initTree = renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(collectText(findByTestId(initTree, 'agy-live-burn-tok-main')), '4.83M');
  assert.equal(tokMainEl.dataset.expanded, undefined);
  assert.equal(engine.getDebugState().roll.fullTokUntilMs, 0);

  // 2) Settlement lands (+1,400 tokens -> 4,827,342): expands to full comma precision '4,827,342' during roll & sets data-expanded="long"
  engine.ingestState('fg-expand', {
    requests: [{
      id: 'settle-expand-1',
      conversationId: 'fg-expand',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: fakeNow,
      inputTokens: 500,
      cacheReadTokens: 500,
      outputTokens: 400,
      costUsd: 0.01
    }]
  });
  const rollTree = renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  assert.equal(findByTestId(rollTree, 'agy-live-burn-tok-main').props['data-expanded'], 'long');
  assert.equal(tokMainEl.dataset.expanded, 'long');
  assert.equal(tokMainEl.textContent, '4,825,942');

  // Advance 60fps rAF frames so curTok interpolates smoothly through comma-formatted integers to '4,827,342'
  let rafTs = 16;
  dom.win._flushRafFrame(rafTs);
  fakeNow += 120;
  rafTs += 120;
  dom.win._flushRafFrame(rafTs);
  assert.ok(/^4,82[67],\d{3}$/.test(tokMainEl.textContent), `expected live comma digits while rolling, got "${tokMainEl.textContent}"`);
  assert.ok(tokDeltaEl.textContent.startsWith('+'), 'short delta badge must update alongside full-precision main counter');

  for (let i = 0; i < 16; i++) {
    fakeNow += 80;
    rafTs += 80;
    dom.win._flushRafFrame(rafTs);
  }
  assert.equal(tokMainEl.textContent, '4,827,342', 'converged counter holds full comma precision during 1.6s afterglow');
  assert.equal(tokMainEl.dataset.expanded, 'long');
  assert.equal(tokDeltaEl.style.display, 'none');
  assert.equal(engine.getDebugState().rafActive, false, 'rAF hibernates immediately once interpolation & particles finish');

  // 3) Idle > 1600ms after last roll frame -> timer collapses tokMain smoothly back to '4.83M' and clears data-expanded (0 React re-renders!)
  const revBeforeCollapse = engine.getDebugState().liveRev;
  fakeNow += 1700;
  flushDueTimers();
  assert.equal(tokMainEl.textContent, '4.83M', 'after >1600ms idle, tokMain must collapse back to compact 4.83M');
  assert.equal(tokMainEl.dataset.expanded, undefined, 'collapsing back to 4.83M must clear data-expanded="long"');
  assert.equal(engine.getDebugState().liveRev, revBeforeCollapse, 'afterglow collapse must cause 0 React re-renders');

  // 4) Live foreground streaming also expands tokMain to comma precision and collapses 1.6s after stream stops
  prov._update({
    conversationId: 'fg-expand',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: '流式实时吐字驱动个十百千位高速翻滚。'.repeat(16) } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  flushDueTimers();
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  for (let i = 0; i < 8; i++) {
    fakeNow += 60;
    rafTs += 60;
    dom.win._flushRafFrame(rafTs);
  }
  assert.ok(/^4,827,\d{3}$/.test(tokMainEl.textContent), `streaming must expand tokMain to comma digits, got "${tokMainEl.textContent}"`);
  assert.equal(tokMainEl.dataset.expanded, 'long');

  // Stop streaming -> enters frozen slot, then after > 1600ms idle collapses back to '4.83M'
  prov._update({
    conversationId: 'fg-expand',
    status: 'IDLE',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{ status: 'DONE', step: { case: 'plannerResponse', value: { response: 'done' } } }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  renderTree(engine.renderOverviewMetrics(makeApi()), refTargets);
  for (let i = 0; i < 15; i++) {
    fakeNow += 60;
    rafTs += 60;
    dom.win._flushRafFrame(rafTs);
  }
  fakeNow += 1700;
  flushDueTimers();
  assert.equal(tokMainEl.textContent, '4.83M');
  assert.equal(tokMainEl.dataset.expanded, undefined);

  // 5) tokenUnit === 'zh' respects user unit format rather than forcing English comma digits
  opts = { ...opts, tokenUnit: 'zh' };
  engine.syncOptions();
  engine.ingestState('fg-expand', {
    requests: [{
      id: 'settle-zh-1',
      conversationId: 'fg-expand',
      model: 'claude-opus-5-5',
      status: 'success',
      timestampMs: fakeNow,
      inputTokens: 1000,
      cacheReadTokens: 0,
      outputTokens: 500,
      costUsd: 0.01
    }]
  });
  const zhTree = renderTree(engine.renderOverviewMetrics({ ...makeApi(), n: v => `${(v / 10000).toFixed(1)}万` }), refTargets);
  assert.ok(collectText(findByTestId(zhTree, 'agy-live-burn-tok-main')).endsWith('万'));

  R._unmountAll();
  engine.dispose();
});

test('regression Visual-b: single-slot header mutual exclusion, merged fg+bg pill, header crit badge (zero crit-banner), spark dots, zero stream float badges, and 1-per-card settle float', async () => {
  let fakeNow = Date.parse('2026-12-11T13:00:00Z');
  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }

  const { createLiveBurn } = loadFactoryInVm({ Date: MockDate });
  const dom = createFakeDom();
  const baseRender = createMiniReact();
  const { h, findByTestId, collectText } = baseRender;

  const prov = createFakeProvider('fg-slot', {
    conversationId: 'fg-slot',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: '第一帧启动流式输出文本。'.repeat(12) } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  const tIso = new MockDate(fakeNow).toISOString();
  const store = createFakeReduxStore({}, {
    'bg-sub-1': { stepCount: 1, status: 'RUNNING', lastModifiedTime: tIso },
    'bg-sub-2': { stepCount: 1, status: 'WORKING', lastModifiedTime: tIso }
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', liveBurnBackgroundSync: true }),
    hasModule: () => true,
    currentId: () => 'fg-slot',
    isSsh: () => false,
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'fg-slot', provider: prov.provider }],
      store: () => store
    }
  });
  engine.ingestDashboard({ updatedAtMs: fakeNow - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  function findAllNodes(node, predicate, acc = []) {
    if (!node || typeof node !== 'object') return acc;
    if (predicate(node)) acc.push(node);
    for (const c of node.children || []) findAllNodes(c, predicate, acc);
    return acc;
  }
  const hasClass = (node, cls) => String(node?.props?.className || '').split(/\s+/).includes(cls);

  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  const cardDomByName = {
    requests: dom.makeElement('div'),
    tokens: dom.makeElement('div'),
    cost: dom.makeElement('div')
  };

  function bindCardRefs(tree) {
    if (!tree || typeof tree !== 'object') return;
    if (tree.props?.ref && typeof tree.props.ref === 'object') {
      if (tree.props['data-testid'] === 'agy-live-burn-metrics') tree.props.ref.current = stageEl;
      else if (tree.props['data-testid'] === 'agy-live-burn-canvas') tree.props.ref.current = canvasEl;
      else if (tree.props['data-card'] && cardDomByName[tree.props['data-card']]) {
        tree.props.ref.current = cardDomByName[tree.props['data-card']];
      }
    }
    for (const c of tree.children || []) bindCardRefs(c);
  }

  let langEn = false;
  const makeApi = () => ({
    R: baseRender.R,
    h,
    t: s => s,
    text: (zh, en) => (langEn ? en : zh),
    icon: name => h('i', { 'data-icon': name }),
    n: v => String(v),
    money: v => `$${Number(v).toFixed(2)}`,
    Spark: ({ values }) => h('svg', { 'data-spark-len': values.length }),
    baseSummary: { requests: [], tokens: 10000, inputTokens: 4000, cacheReadTokens: 5000, outputTokens: 1000, cost: 1.0, priced: 1, success: 1, errors: 0, points: [] },
    preset: 'today',
    range: { start: fakeNow - 3600000, end: fakeNow + 60000 },
    active: true
  });

  function renderMounted() {
    const rawTree = engine.renderOverviewMetrics(makeApi());
    return baseRender.renderTree({
      ...rawTree,
      type: props => {
        const out = rawTree.type.render(props);
        bindCardRefs(out);
        return out;
      }
    });
  }

  renderMounted();

  // Advance second streaming tick so tokPerSec > 0, and settle 3 requests (including 1 cache-drop crit) -> streaming + activeBgCount=2 + combo=3 + isRecentCacheDrop=true!
  fakeNow += 200;
  prov._update({
    conversationId: 'fg-slot',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: '第一帧启动流式输出文本。'.repeat(12) + '第二帧高速吐字计算速率。'.repeat(16) } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });
  engine.ingestState('bg-sub-1', {
    requests: [
      { id: 'slot-s1', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 200, costUsd: 0.01 },
      { id: 'slot-s2', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow + 1, inputTokens: 1000, cacheReadTokens: 8000, outputTokens: 200, costUsd: 0.01 },
      { id: 'slot-crit-3', model: 'claude-opus-5-5', status: 'success', timestampMs: fakeNow + 2, inputTokens: 32000, cacheReadTokens: 1000, outputTokens: 500, costUsd: 0.14 }
    ]
  });

  const tree = renderMounted();
  assert.equal(engine.getDebugState().activeBgCount, 2);
  assert.equal(engine.getDebugState().combo.count, 3);

  const reqCard = findAllNodes(tree, n => n.props?.['data-card'] === 'requests')[0];
  const tokCard = findAllNodes(tree, n => n.props?.['data-card'] === 'tokens')[0];
  const costCard = findAllNodes(tree, n => n.props?.['data-card'] === 'cost')[0];

  // 1) Card 1 header: strictly 1 merged dual-segment pill (fg +1 | 后台 2) and 0 static decorative icons!
  const reqHeadRight = findAllNodes(reqCard, n => hasClass(n, 'agy-lb-head-right'))[0];
  assert.equal(findAllNodes(reqHeadRight, n => hasClass(n, 'agy-lb-phase-badge')).length, 1, 'Card 1 header must render strictly 1 merged phase badge');
  assert.equal(findAllNodes(reqHeadRight, n => Boolean(n.props?.['data-icon'])).length, 0, 'Card 1 header must hide static icon when active badge is shown');
  const mergedBadge = findByTestId(reqHeadRight, 'agy-live-burn-req-phase');
  assert.ok(mergedBadge);
  assert.equal(collectText(mergedBadge), '+1|后台 2');
  assert.equal(collectText(findByTestId(mergedBadge, 'agy-live-burn-bg-active')), '后台 2');

  // COMBO x3 sits uniquely beside main request number
  assert.equal(findAllNodes(tree, n => hasClass(n, 'agy-lb-combo')).length, 1);
  assert.equal(collectText(findByTestId(reqCard, 'agy-live-burn-combo')), 'COMBO x3');

  // 2) Card 2 header: strictly 1 compact rate pill ('⚡ XX/s') and 0 static icons!
  const tokHeadRight = findAllNodes(tokCard, n => hasClass(n, 'agy-lb-head-right'))[0];
  assert.equal(findAllNodes(tokHeadRight, n => Boolean(n.props?.['data-icon'])).length, 0, 'Card 2 header must hide static icon when rate badge is shown');
  const rateBadge = findByTestId(tokHeadRight, 'agy-live-burn-rate');
  assert.ok(rateBadge);
  assert.equal(collectText(rateBadge).includes('tok'), false, 'compact rate badge must omit verbose "tok" text');
  assert.ok(/^⚡ \d+\/s$/.test(collectText(rateBadge)));

  // 3) Card 3 header: strictly 1 compact crimson '暴击' badge, 0 static icons, and 0 legacy .agy-lb-crit-banner overlays!
  const costHeadRight = findAllNodes(costCard, n => hasClass(n, 'agy-lb-head-right'))[0];
  assert.equal(findAllNodes(costHeadRight, n => Boolean(n.props?.['data-icon'])).length, 0, 'Card 3 header must hide static icon when crit badge is shown');
  const critBadge = findByTestId(costHeadRight, 'agy-live-burn-crit-badge');
  assert.ok(critBadge);
  assert.equal(collectText(critBadge), '暴击');
  assert.equal(cardDomByName.cost.children.some(c => c.className === 'agy-lb-crit-banner'), false, 'must never spawn legacy .agy-lb-crit-banner');

  // English localization check on merged pill & crit badge
  langEn = true;
  const enTree = renderMounted();
  assert.equal(collectText(findByTestId(enTree, 'agy-live-burn-req-phase')), '+1|BG 2');
  assert.equal(collectText(findByTestId(enTree, 'agy-live-burn-crit-badge')), 'Crit');
  langEn = false;

  // 4) Sparkline wrap & live breathing end-dots on all 3 cards
  assert.equal(findAllNodes(tree, n => hasClass(n, 'agy-lb-spark-wrap')).length, 3);
  assert.equal(findAllNodes(tree, n => hasClass(n, 'agy-lb-spark-dot')).length, 3);

  // 5) Consecutive settlements mount at most 1 .agy-lb-float per card (bottom-right CSS anchor, no inline left/top)
  for (let i = 0; i < 4; i++) {
    fakeNow += 50;
    engine.ingestState('bg-sub-2', {
      requests: [{
        id: `multi-settle-${i}`,
        model: 'claude-opus-5-5',
        status: 'success',
        timestampMs: fakeNow,
        inputTokens: 1500,
        cacheReadTokens: 6000,
        outputTokens: 300,
        costUsd: 0.012
      }]
    });
    renderMounted();
  }
  const tokFloats = cardDomByName.tokens.children.filter(c => c.className === 'agy-lb-float');
  const costFloats = cardDomByName.cost.children.filter(c => c.className === 'agy-lb-float');
  assert.equal(tokFloats.length, 1, 'tokens card must never hold more than 1 .agy-lb-float');
  assert.equal(costFloats.length, 1, 'cost card must never hold more than 1 .agy-lb-float');
  assert.equal(tokFloats[0].style.left, undefined, 'float badge must not set inline random left coordinates');
  assert.equal(tokFloats[0].style.top, undefined, 'float badge must not set inline top coordinates');

  // Clear settlement float badges via animationend, then run 3.5s of continuous streaming -> 0 stream float badges ever spawned!
  for (const b of [...tokFloats, ...costFloats]) b.remove();
  // Drain existing float timers by toggling visibility or advancing frames while checking no 'stream' float spawns
  let rafTs = 16;
  for (let i = 0; i < 40; i++) {
    rafTs += 95;
    dom.win._flushRafFrame(rafTs);
  }
  assert.equal(engine.getDebugState().activeFloatBadgeTones.includes('stream'), false, 'streaming loop must produce 0 float badges');

  // 6) When all sessions go idle and cache-drop alert expires, static decorative icons reappear cleanly on all 3 cards
  fakeNow += 5000;
  prov._update({
    conversationId: 'fg-slot',
    status: 'IDLE',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: { stepsSlice: { startIndex: 0 }, stepsInSlice: [], generatorMetadatasInSlice: [] }
  });
  store._setExternalSummaries({});
  await wait(180);
  const idleTree = renderMounted();
  assert.equal(findAllNodes(idleTree, n => Boolean(n.props?.['data-icon'])).length, 3, 'all 3 static header icons reappear when headers have no active badges');
  assert.equal(findAllNodes(idleTree, n => hasClass(n, 'agy-lb-spark-dot')).length, 0, 'spark dots hide when idle');

  baseRender.R._unmountAll();
  engine.dispose();
});

test('regression Visual-c: enforces zero sweep/ring/crit-banner, text-above-canvas z-index stacking CSS, micro-decimal instrument box, and tapered comet wedge geometry', () => {
  // 1) CSS stacking hierarchy & visual cleanliness guardrails
  assert.equal(CLIENT_SRC.includes('agy-lb-sweep'), false, 'live-burn.js must contain zero .agy-lb-sweep references');
  assert.equal(CLIENT_SRC.includes('agy-lb-crit-banner'), false, 'live-burn.js must contain zero .agy-lb-crit-banner references');
  assert.equal(CLIENT_SRC.includes('emitRing'), false, 'live-burn.js must contain zero emitRing references');
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-metrics{position:relative;isolation:isolate;'),
    true,
    '.agy-lb-metrics must establish root stacking context via isolation:isolate'
  );
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-canvas{position:absolute;inset:-16px;width:calc(100% + 32px);height:calc(100% + 32px);pointer-events:none;z-index:2}'),
    true,
    '.agy-lb-canvas must render at z-index:2 above card background and below card text'
  );
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-card{position:relative;isolation:isolate'),
    false,
    '.agy-lb-card must NOT set isolation:isolate so card text can stack above canvas'
  );
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-card>:not(.agy-lb-float){position:relative;z-index:4}'),
    true,
    'all card content children except absolute .agy-lb-float must stack at z-index:4 above canvas'
  );
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-float{position:absolute;right:12px;bottom:42px;left:auto;top:auto;transform:none;z-index:6;'),
    true,
    '.agy-lb-float must anchor safely at bottom-right above Sparkline at z-index:6'
  );
  assert.equal(
    CLIENT_SRC.includes('.agy-lb-micro{display:inline-flex;align-items:baseline;margin-left:3px;padding:1px 4px;border-radius:5px;'),
    true,
    '.agy-lb-micro must render with a 3px gap and 5px instrument pill frame'
  );

  // 2) Verify tapered comet spark geometry (arc head + lineTo 0px tail + closePath + fill, 0 rings across all 4 modes)
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();

  const ops = [];
  const canvasEl = dom.makeElement('canvas');
  canvasEl.getContext = () => ({
    globalAlpha: 1,
    fillStyle: '',
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() { ops.push('beginPath'); },
    arc(_x, _y, r) { ops.push(`arc:${r.toFixed(2)}`); },
    lineTo() { ops.push('lineTo'); },
    moveTo() { ops.push('moveTo'); },
    closePath() { ops.push('closePath'); },
    fill() { ops.push('fill'); },
    stroke() { ops.push('stroke'); },
    translate() {},
    rotate() {}
  });

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true }),
    hasModule: () => true
  });

  const stageEl = dom.makeElement('div');
  const anchorEl = dom.makeElement('div');
  renderTree(engine.renderOverviewMetrics({
    R,
    h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: Date.now() - 3600000, end: Date.now() },
    active: true
  }), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });

  const { emitParticles } = engine.getDebugState()._helpers;
  for (const mode of ['stream', 'think', 'settle', 'crit']) {
    emitParticles(anchorEl, 10, mode);
  }
  const dbg = engine.getDebugState();
  assert.ok(dbg.activeParticleCount >= 40);

  dom.win._flushRafFrame(16);
  assert.equal(ops.includes('stroke'), false, 'zero thick pill-line strokes allowed');
  assert.equal(ops.includes('lineTo') && ops.includes('closePath') && ops.includes('fill'), true, 'tapered comet wedges must draw via filled paths');

  R._unmountAll();
  engine.dispose();
});

test('regression Multi-Instance & Combo Key: inactive Overview (active=false) never wipes active canvas stage, pendingFxQueue, or combo state, and combo pill uses dynamic key', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const activeReact = createMiniReact();
  const hiddenReact = createMiniReact();
  const now = Date.now();

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, motionLevel: 'subtle' }),
    hasModule: () => true
  });

  const activeStage = dom.makeElement('div');
  const activeCanvas = dom.makeElement('canvas');
  const hiddenStage = dom.makeElement('div');
  const hiddenCanvas = dom.makeElement('canvas');
  const baseApi = {
    h: activeReact.h,
    t: s => s,
    text: zh => zh,
    baseSummary: { requests: [], tokens: 1000, inputTokens: 600, cacheReadTokens: 200, outputTokens: 200, cost: 0.01, priced: 1, success: 1, errors: 0, points: [] },
    range: { start: now - 3600000, end: now + 60000 }
  };

  activeReact.renderTree(engine.renderOverviewMetrics({ ...baseApi, R: activeReact.R, preset: 'today', active: true }), {
    'agy-live-burn-metrics': activeStage,
    'agy-live-burn-canvas': activeCanvas
  });

  hiddenReact.renderTree(engine.renderOverviewMetrics({ ...baseApi, R: hiddenReact.R, h: hiddenReact.h, preset: 'yesterday', active: false }), {
    'agy-live-burn-metrics': hiddenStage,
    'agy-live-burn-canvas': hiddenCanvas
  });

  assert.equal(engine.getDebugState().overviewVisible, true, 'inactive sibling must keep overviewVisible true');
  assert.equal(engine.getDebugState().listenerCount, 1, 'inactive sibling must not subscribe to liveStore');

  engine.ingestState('bg-a', {
    requests: [
      { id: 'mi-1', model: 'claude-opus-5-5', status: 'success', timestampMs: now, inputTokens: 1000, cacheReadTokens: 5000, outputTokens: 200, costUsd: 0.01 },
      { id: 'mi-2', model: 'claude-opus-5-5', status: 'success', timestampMs: now + 1, inputTokens: 1000, cacheReadTokens: 5000, outputTokens: 200, costUsd: 0.01 }
    ]
  });
  hiddenReact.renderTree(engine.renderOverviewMetrics({ ...baseApi, R: hiddenReact.R, h: hiddenReact.h, preset: 'yesterday', active: false }), {
    'agy-live-burn-metrics': hiddenStage,
    'agy-live-burn-canvas': hiddenCanvas
  });
  assert.equal(engine.getDebugState().pendingFxQueueLength, 1, 'inactive sibling must NOT clear shared pendingFxQueue');
  assert.equal(engine.getDebugState().combo.count, 2, 'inactive sibling on yesterday must NOT reset active combo');

  const tree2 = activeReact.renderTree(engine.renderOverviewMetrics({ ...baseApi, R: activeReact.R, preset: 'today', active: true }), {
    'agy-live-burn-metrics': activeStage,
    'agy-live-burn-canvas': activeCanvas
  });
  assert.ok(engine.getDebugState().protectedParticleCount >= 45, `expected rich subtle settle burst >=45 particles, got ${engine.getDebugState().protectedParticleCount}`);
  assert.equal(activeReact.findByTestId(tree2, 'agy-live-burn-combo').props.key, 'combo-2');

  engine.ingestState('bg-b', {
    requests: [
      { id: 'mi-3', model: 'claude-opus-5-5', status: 'success', timestampMs: now + 2, inputTokens: 1000, cacheReadTokens: 5000, outputTokens: 200, costUsd: 0.01 }
    ]
  });
  const tree3 = activeReact.renderTree(engine.renderOverviewMetrics({ ...baseApi, R: activeReact.R, preset: 'today', active: true }), {
    'agy-live-burn-metrics': activeStage,
    'agy-live-burn-canvas': activeCanvas
  });
  assert.equal(activeReact.findByTestId(tree3, 'agy-live-burn-combo').props.key, 'combo-3');

  hiddenReact.R._unmountAll();
  activeReact.R._unmountAll();
  engine.dispose();
});

test('regression review-1: closed Overview never queues stale fireworks, and pausing liveBurnEnabled ignores ingestState & clears combo/pending sync', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();
  const now = Date.now();
  let opts = { enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', liveBurnBackgroundSync: true };

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true
  });
  engine.ingestDashboard({ updatedAtMs: now - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });

  // 1) Overview is closed: settlements still update settled ledger, but MUST NOT pile up stale fireworks in pendingFxQueue
  for (let i = 0; i < 3; i++) {
    engine.ingestState('chat-hidden', {
      requests: [{
        id: `hidden-req-${i}`,
        conversationId: 'chat-hidden',
        model: 'claude-opus-5-5',
        status: 'success',
        timestampMs: now + i,
        inputTokens: 1000,
        cacheReadTokens: 4000,
        outputTokens: 200,
        costUsd: 0.01
      }]
    });
  }
  assert.equal(engine.getDebugState().settledCount, 3);
  assert.equal(engine.getDebugState().pendingFxQueueLength, 0, 'closed Overview must enqueue 0 stale fireworks');

  // Mounting Overview later emits 0 stale fireworks
  const stageEl = dom.makeElement('div');
  const canvasEl = dom.makeElement('canvas');
  renderTree(engine.renderOverviewMetrics({
    R, h, t: s => s, text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: now - 3600000, end: now + 60000 },
    active: true
  }), {
    'agy-live-burn-metrics': stageEl,
    'agy-live-burn-canvas': canvasEl
  });
  assert.equal(engine.getDebugState().protectedParticleCount, 0, 'opening Overview later must not replay stale fireworks');

  // 2) Pausing liveBurnEnabled resets combo and stops ingestState from mutating settled/combo/FX (still caches modelName)
  opts = { ...opts, liveBurnEnabled: false };
  engine.syncOptions();
  assert.equal(engine.getDebugState().combo.count, 0, 'disabling liveBurnEnabled must reset active combo');

  engine.ingestState('chat-paused', {
    modelName: 'Gemini 4 Neon (High)',
    requests: [{
      id: 'paused-req-1',
      conversationId: 'chat-paused',
      model: 'gemini-4-neon',
      status: 'success',
      timestampMs: now + 100,
      inputTokens: 2000,
      cacheReadTokens: 5000,
      outputTokens: 400,
      costUsd: 0.02
    }]
  });
  assert.equal(engine.getDebugState().settledCount, 3, 'ingestState must not mutate settledById while paused');
  assert.equal(engine.getDebugState().combo.count, 0, 'ingestState must not bump combo while paused');
  assert.equal(engine.getDebugState().pendingFxQueueLength, 0, 'ingestState must not enqueue FX while paused');
  assert.equal(engine.getDebugState().lastModelByCid['chat-paused'], 'Gemini 4 Neon (High)');

  R._unmountAll();
  engine.dispose();
});

test('regression review-2: dual simultaneous active Overview panes preserve primary stage/ResizeObserver/particles and hand off cleanly on primary unmount', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const primaryReact = createMiniReact();
  const secondaryReact = createMiniReact();
  const now = Date.now();

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => ({ enabled: true, liveBurnEnabled: true, motionLevel: 'subtle' }),
    hasModule: () => true
  });

  const stageA = dom.makeElement('div');
  const canvasA = dom.makeElement('canvas');
  const stageB = dom.makeElement('div');
  const canvasB = dom.makeElement('canvas');
  const baseSummary = { requests: [], tokens: 1000, inputTokens: 600, cacheReadTokens: 200, outputTokens: 200, cost: 0.01, priced: 1, success: 1, errors: 0, points: [] };

  // Mount primary Overview A (today)
  primaryReact.renderTree(engine.renderOverviewMetrics({
    R: primaryReact.R, h: primaryReact.h, t: s => s, text: zh => zh,
    baseSummary,
    preset: 'today',
    range: { start: now - 3600000, end: now + 60000 },
    active: true
  }), { 'agy-live-burn-metrics': stageA, 'agy-live-burn-canvas': canvasA });

  assert.equal(dom.observedResizes.length, 1);
  assert.equal(dom.observedResizes[0].target, stageA);

  // Fire settle firework on primary A
  engine.ingestState('bg-dual', {
    requests: [
      { id: 'dual-1', model: 'claude-opus-5-5', status: 'success', timestampMs: now, inputTokens: 1000, cacheReadTokens: 5000, outputTokens: 200, costUsd: 0.01 },
      { id: 'dual-2', model: 'claude-opus-5-5', status: 'success', timestampMs: now + 1, inputTokens: 1000, cacheReadTokens: 5000, outputTokens: 200, costUsd: 0.01 }
    ]
  });
  primaryReact.renderTree(engine.renderOverviewMetrics({
    R: primaryReact.R, h: primaryReact.h, t: s => s, text: zh => zh,
    baseSummary,
    preset: 'today',
    range: { start: now - 3600000, end: now + 60000 },
    active: true
  }), { 'agy-live-burn-metrics': stageA, 'agy-live-burn-canvas': canvasA });
  const primaryParticles = engine.getDebugState().protectedParticleCount;
  assert.ok(primaryParticles >= 45, `primary A should have active fireworks, got ${primaryParticles}`);

  // Mount secondary active Overview B (sidecar on yesterday): must NOT disconnect stageA ResizeObserver, wipe particles, or reset combo
  secondaryReact.renderTree(engine.renderOverviewMetrics({
    R: secondaryReact.R, h: secondaryReact.h, t: s => s, text: zh => zh,
    baseSummary,
    preset: 'yesterday',
    range: { start: now - 172800000, end: now - 86400000 },
    active: true
  }), { 'agy-live-burn-metrics': stageB, 'agy-live-burn-canvas': canvasB });

  assert.equal(dom.observedResizes.length, 1, 'secondary active Overview must not detach/recreate ResizeObserver');
  assert.equal(dom.observedResizes[0].disconnected, false, 'primary ResizeObserver must remain connected');
  assert.equal(engine.getDebugState().protectedParticleCount, primaryParticles, 'secondary active Overview must not wipe primary particles');
  assert.equal(engine.getDebugState().combo.count, 2, 'secondary active Overview on yesterday must not reset primary combo');

  // Unmount primary Overview A -> stageA detaches and secondary B promotes cleanly to primary on next render
  const revBeforeUnmount = engine.getDebugState().liveRev;
  primaryReact.R._unmountAll();
  assert.equal(dom.observedResizes[0].disconnected, true, 'unmounting primary A must disconnect its ResizeObserver');
  assert.ok(engine.getDebugState().liveRev > revBeforeUnmount, 'primary unmount with active secondary must notify for handoff');

  secondaryReact.renderTree(engine.renderOverviewMetrics({
    R: secondaryReact.R, h: secondaryReact.h, t: s => s, text: zh => zh,
    baseSummary,
    preset: 'today',
    range: { start: now - 3600000, end: now + 60000 },
    active: true
  }), { 'agy-live-burn-metrics': stageB, 'agy-live-burn-canvas': canvasB });
  assert.equal(dom.observedResizes.length, 2, 'promoted secondary B should attach its own ResizeObserver');
  assert.equal(dom.observedResizes[1].target, stageB);
  assert.equal(dom.observedResizes[1].disconnected, false);

  secondaryReact.R._unmountAll();
  engine.dispose();
});

test('regression review-3: empty or unchanged background sessionDelta preserves frozen split-pane stream slot while matching settlement clears it', async () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree } = createMiniReact();
  const now = Date.now();
  const store = createFakeReduxStore({ 'split-bg': { stepCount: 1, status: 'RUNNING', lastModifiedTime: new Date(now).toISOString() } });
  const splitProv = createFakeProvider('split-bg', {
    conversationId: 'split-bg',
    status: 'RUNNING',
    turns: [{ startStepIndex: 0 }],
    trajectorySlice: {
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [{
        status: 'RUNNING',
        step: { case: 'plannerResponse', value: { response: 'Split pane streaming output text...' } }
      }],
      generatorMetadatasInSlice: [{ chatModel: { modelName: 'Claude Opus 5.5 (High)' } }]
    }
  });

  let mountedList = [{ conversationId: 'split-bg', provider: splitProv.provider }];
  let rpcMode = 'empty';
  let rpcCount = 0;
  let opts = { enabled: true, liveBurnEnabled: true, liveBurnMode: 'rolling', liveBurnBackgroundSync: true };

  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    hasModule: () => true,
    currentId: () => 'main-fg',
    isSsh: () => false,
    adapter: {
      store: () => store,
      mountedAgentProviders: () => mountedList
    },
    request: async () => {
      rpcCount++;
      if (rpcMode === 'empty') {
        return { ok: true, items: { 'split-bg': { stamp: 'st-1', requests: [] } }, locked: [] };
      }
      return {
        ok: true,
        items: {
          'split-bg': {
            stamp: 'st-2',
            requests: [{
              id: 'split-settled-1',
              conversationId: 'split-bg',
              model: 'claude-opus-5-5',
              status: 'success',
              timestampMs: now,
              inputTokens: 1200,
              cacheReadTokens: 6000,
              outputTokens: 350,
              costUsd: 0.015
            }]
          }
        },
        locked: []
      };
    }
  });

  engine.ingestDashboard({ updatedAtMs: now - 1000, requests: [], pricing: { rates: SAMPLE_RATES } });
  renderTree(engine.renderOverviewMetrics({
    R, h, t: s => s, text: zh => zh,
    baseSummary: { requests: [], tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, cost: 0, priced: 0, success: 0, errors: 0, points: [] },
    preset: 'today',
    range: { start: now - 3600000, end: now + 60000 },
    active: true
  }), { 'agy-live-burn-metrics': dom.makeElement('div'), 'agy-live-burn-canvas': dom.makeElement('canvas') });

  assert.equal(engine.getDebugState().streamCount, 1);

  // Provider unmounts (e.g. user switched tab right as turn finished) -> slot freezes for 8s to avoid flash-back
  mountedList = [];
  opts = { ...opts, currency: 'CNY' };
  engine.syncOptions();
  assert.equal(engine.getDebugState().streamCount, 1);
  assert.equal(engine.getDebugState().streams['split-bg'].frozenUntilReconciled, true);

  // 1) Redux triggers sessionDelta returning empty requests: frozen slot MUST NOT be wiped prematurely
  store._setSummaries({ 'split-bg': { stepCount: 2, status: 'IDLE', lastModifiedTime: new Date(now + 1000).toISOString() } });
  await wait(450);
  assert.equal(rpcCount, 1);
  assert.equal(engine.getDebugState().streamCount, 1, 'empty background sessionDelta must preserve frozen stream slot');

  // 2) Next delta returns matching exact settlement: frozen slot clears atomically and settledCount becomes 1
  rpcMode = 'settled';
  store._setSummaries({ 'split-bg': { stepCount: 3, status: 'IDLE', lastModifiedTime: new Date(now + 2000).toISOString() } });
  await wait(450);
  assert.equal(rpcCount, 2);
  assert.equal(engine.getDebugState().streamCount, 0, 'matching background settlement must clear frozen stream slot');
  assert.equal(engine.getDebugState().settledCount, 1);

  R._unmountAll();
  engine.dispose();
});

test('renderSettingsSection warns when Eco mode or OS reduced-motion pauses animations and offers one-click Eco disable', () => {
  const { createLiveBurn } = loadFactoryInVm();
  const dom = createFakeDom();
  const { R, h, renderTree, findByTestId } = createMiniReact();

  let opts = { enabled: true, liveBurnEnabled: true, memoryEcoCss: false };
  const changes = [];
  const engine = createLiveBurn({
    document: dom.doc,
    window: dom.win,
    options: () => opts,
    change: patch => {
      changes.push({ ...patch });
      opts = { ...opts, ...patch };
    }
  });

  const UP = props => h('div', { 'data-testid': props['data-testid'], 'data-label': props.label }, props.rightElement);
  const TP = ({ children }) => h('div', null, children);
  const Select = props => h('select', { 'data-testid': props.testId, value: props.value });
  const toggle = (key, label) => h(UP, { key, label, 'data-testid': `agy-setting-row-${key}` });
  const renderSettings = () => renderTree(engine.renderSettingsSection({
    R,
    h,
    t: s => s,
    text: zh => zh,
    settingsSection: (_title, body) => h('section', null, body),
    toggle,
    Select,
    UP,
    TP,
    hasTelemetry: true,
    options: opts
  }));

  // 1) Normal mode: no motion notice
  const treeNormal = renderSettings();
  assert.equal(findByTestId(treeNormal, 'agy-live-burn-motion-notice'), null);

  // 2) Eco mode: shows eco notice + one-click button that clears memoryEcoCss
  opts = { ...opts, memoryEcoCss: true };
  const treeEco = renderSettings();
  const ecoNotice = findByTestId(treeEco, 'agy-live-burn-motion-notice');
  assert.ok(ecoNotice, 'eco mode should display motion pause notice');
  assert.equal(ecoNotice.props['data-reason'], 'eco');
  const disableBtn = findByTestId(treeEco, 'agy-live-burn-disable-eco');
  assert.ok(disableBtn, 'eco notice should render one-click disable button');
  disableBtn.props.onClick();
  assert.deepEqual(changes, [{ memoryEcoCss: false }]);
  assert.equal(opts.memoryEcoCss, false);
  assert.equal(findByTestId(renderSettings(), 'agy-live-burn-motion-notice'), null);

  // 3) OS prefers-reduced-motion: takes P0 priority over Eco mode and hides the Eco toggle button
  opts = { ...opts, memoryEcoCss: true };
  dom.mql._setMatches(true);
  const treeReduced = renderSettings();
  const reducedNotice = findByTestId(treeReduced, 'agy-live-burn-motion-notice');
  assert.ok(reducedNotice, 'OS reduced-motion should display motion pause notice');
  assert.equal(reducedNotice.props['data-reason'], 'reduced');
  assert.equal(findByTestId(treeReduced, 'agy-live-burn-disable-eco'), null);

  R._unmountAll();
  engine.dispose();
});
