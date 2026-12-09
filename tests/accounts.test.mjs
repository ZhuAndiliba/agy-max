import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import {
  quotaGroupMeta,
  resolveModelQuotaGroup,
  accountBucketStatus,
  summarizeAccountQuota,
  formatRelativeTime,
  formatResetCountdown,
  formatCompactCountdown,
  accountInitials,
  lowQuotaAlerts
} from '../lib/account-helpers.mjs';
import { createAccountsStore } from '../lib/accounts.mjs';
import { createQuotaTracker } from '../lib/quota.mjs';

function createFakeVault(initial = {}) {
  const slots = new Map(Object.entries(initial));
  const hashOf = v => `H_${String(v)}`;
  return {
    supported: true,
    slots,
    has(target) { return slots.has(target); },
    inspect(target) {
      return slots.has(target) ? { exists: true, hash: hashOf(slots.get(target)) } : { exists: false, hash: '' };
    },
    copy(from, to) {
      if (!slots.has(from)) return { ok: false, error: 'missing source' };
      const val = slots.get(from);
      slots.set(to, val);
      return { ok: true, bytes: 128, hash: hashOf(val) };
    },
    remove(target) { slots.delete(target); return { ok: true }; },
    saveActiveTo(id) { return this.copy('gemini:antigravity', `agy-powertools:account:${id}`); },
    restoreToActive(id) { return this.copy(`agy-powertools:account:${id}`, 'gemini:antigravity'); },
    hasSaved(id) { return this.has(`agy-powertools:account:${id}`); },
    inspectSaved(id) { return this.inspect(`agy-powertools:account:${id}`); },
    inspectActive() { return this.inspect('gemini:antigravity'); },
    removeSaved(id) { return this.remove(`agy-powertools:account:${id}`); }
  };
}

test('accountBucketStatus and countdowns work accurately without middle dots', () => {
  const now = 1_700_000_000_000;
  const rawOk = { bucketId: 'g-5h', window: '5h', remainingFraction: 0.72, resetTimeMs: now + 3600_000 };
  const rawWarn = { bucketId: 'g-5h', window: '5h', remainingFraction: 0.18, resetTimeMs: now + 3600_000 };
  const rawCrit = { bucketId: 'c-5h', window: '5h', remainingFraction: 0.05, resetTimeMs: now + 3600_000 };
  const rawReset = { bucketId: 'c-5h', window: '5h', remainingFraction: 0.12, resetTimeMs: now - 60_000 };

  assert.equal(accountBucketStatus(rawOk, now).tone, 'ok');
  assert.equal(accountBucketStatus(rawWarn, now).tone, 'warning');
  assert.equal(accountBucketStatus(rawCrit, now).tone, 'critical');
  const reset = accountBucketStatus(rawReset, now);
  assert.equal(reset.isReset, true);
  assert.equal(reset.effectiveFraction, 1);
  assert.equal(reset.tone, 'ok');

  const summary = summarizeAccountQuota({
    groups: [
      { displayName: 'Gemini Models', buckets: [rawOk] },
      { displayName: 'Claude and GPT models', buckets: [rawCrit, rawReset] },
      { displayName: 'Gemini 4 Argon', buckets: [{ bucketId: 'gemini-argon-wtu-weekly', window: 'weekly', remainingFraction: 1, resetTimeMs: now + 6 * 86400_000 }] }
    ]
  }, now);
  assert.equal(summary.overallTone, 'critical');
  assert.equal(summary.hasResetBucket, true);
  assert.deepEqual(summary.groups.map(g => g.key), ['gemini', 'claude', 'argon']);
  assert.deepEqual(summary.groups.map(g => g.shortName), ['Gemini', 'Claude / GPT', 'Argon']);
  assert.deepEqual(quotaGroupMeta({ displayName: 'Gemini 4 Argon', buckets: [{ bucketId: 'gemini-argon-wtu-weekly' }] }), { key: 'argon', shortName: 'Argon', compactName: 'Argon' });

  assert.equal(formatResetCountdown(now - 1000, now, 'zh-CN'), '');
  assert.equal(formatCompactCountdown(now - 1000, now), '');
  assert.equal(formatCompactCountdown(now + 4 * 3600_000 + 56 * 60_000, now), '4h 56m');
  assert.equal(formatCompactCountdown(now + 3 * 86400_000 + 2 * 3600_000, now), '3d 2h');
  for (const s of [
    formatRelativeTime(now - 20_000, now, 'zh-CN'),
    formatRelativeTime(now - 5 * 60_000, now, 'en'),
    formatResetCountdown(now + 2 * 3600_000 + 15 * 60_000, now, 'zh-CN')
  ]) {
    assert.equal(s.includes('\u00b7'), false);
  }
  assert.equal(accountInitials({ name: 'Alice Chen', alias: '主力', email: 'alice@example.com' }), 'A');
});

test('switching checks who is really signed in before skipping the write or overwriting a backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-accounts-identity-'));
  const vault = createFakeVault({ 'gemini:antigravity': 'alpha@example.com|t1' });
  const inspectSlot = vault.inspect.bind(vault);
  // Tokens written as "email|secret" reveal their owner; anything else is opaque.
  vault.inspect = target => {
    const info = inspectSlot(target);
    const value = String(vault.slots.get(target) || '');
    return info.exists && value.includes('|') ? { ...info, email: value.split('|')[0] } : info;
  };
  try {
    const store = createAccountsStore(dir, { now: () => 1_700_000_000_000, vault, relaunch: () => {} });
    const alphaId = store.syncActive({ email: 'alpha@example.com' }).activeId;
    store.prepareAdd({});
    vault.slots.set('gemini:antigravity', 'beta@example.com|t1');
    const betaId = store.syncActive({ email: 'beta@example.com' }).activeId;
    store.switchAccount(alphaId);
    store.syncActive({ email: 'alpha@example.com' });

    // Beta signs in outside Max while Max still records alpha as active.
    vault.slots.set('gemini:antigravity', 'beta@example.com|t2');
    const res = store.switchAccount(alphaId);
    assert.notEqual(res.unchanged, true);
    assert.equal(vault.slots.get('gemini:antigravity'), 'alpha@example.com|t1');
    assert.equal(vault.slots.get(`agy-powertools:account:${betaId}`), 'beta@example.com|t2', 'the outside sign-in is kept for its owner');
    store.syncActive({ email: 'alpha@example.com' });
    assert.equal(store.switchAccount(alphaId).unchanged, true);

    // A sign-in that names nobody must not replace alpha's named backup.
    vault.slots.set('gemini:antigravity', 'opaque-token');
    assert.throws(() => store.switchAccount(betaId), /无法确认当前登录/);
    assert.equal(vault.slots.get(`agy-powertools:account:${alphaId}`), 'alpha@example.com|t1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createAccountsStore strips legacy preview seeds, syncs real avatars/profiles, backs up credentials, and switches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-accounts-v2-'));
  let clock = 1_700_000_000_000;
  let relaunches = 0;
  const vault = createFakeVault({ 'gemini:antigravity': 'token-A' });
  try {
    // Seed legacy preview state and confirm migration discards preview entries cleanly
    writeFileSync(join(dir, 'accounts.json'), JSON.stringify({
      version: 1,
      mode: 'preview',
      activeId: 'preview-ultra-main',
      accounts: [{ id: 'preview-ultra-main', email: 'fake@example.com', source: 'preview' }]
    }));

    const store = createAccountsStore(dir, { now: () => clock, vault, relaunch: () => { relaunches++; } });
    assert.deepEqual(store.list().accounts, []);

    const avatar = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const first = store.syncActive({
      email: 'alpha@example.com',
      name: 'Alice Chen',
      avatarUrl: avatar,
      tier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' },
      groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'g-5h', window: '5h', remainingFraction: 0.85, resetTimeMs: clock + 3600_000 }] }]
    });
    assert.equal(first.accounts.length, 1);
    assert.equal(first.accounts[0].name, 'Alice Chen');
    assert.equal(first.accounts[0].avatarUrl, avatar);
    assert.equal(first.accounts[0].hasCredential, true);
    assert.equal(vault.slots.get(`agy-powertools:account:${first.activeId}`), 'token-A');

    // Reject unsafe avatar URLs
    const unsafe = store.syncActive({ email: 'alpha@example.com', avatarUrl: 'javascript:alert(1)' });
    assert.equal(unsafe.accounts[0].avatarUrl, avatar);

    // Prepare add backs up current active account and stores pendingAlias
    const prep = store.prepareAdd({ pendingAlias: '公司备用' });
    assert.equal(prep.backedUpId, first.activeId);

    // Simulate logging into second Google account
    vault.slots.set('gemini:antigravity', 'token-B');
    clock += 10_000;
    const second = store.syncActive({
      email: 'beta@example.com',
      name: 'Beta User',
      tier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
      groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'g-5h', window: '5h', remainingFraction: 0.95, resetTimeMs: clock + 3600_000 }] }]
    });
    assert.equal(second.accounts.length, 2);
    const betaAcct = second.accounts.find(a => a.email === 'beta@example.com');
    const alphaAcct = second.accounts.find(a => a.email === 'alpha@example.com');
    assert.equal(betaAcct.alias, '公司备用');
    assert.equal(vault.slots.get(`agy-powertools:account:${betaAcct.id}`), 'token-B');

    // Switch back to alpha -> saves active beta slot, restores alpha slot, sets pendingSwitch lock, triggers relaunch
    const sw = store.switchAccount(alphaAcct.id);
    assert.equal(sw.ok, true);
    assert.equal(sw.relaunching, true);
    assert.equal(relaunches, 1);
    assert.equal(vault.slots.get('gemini:antigravity'), 'token-A');

    // Anti-clobber guard: stale syncActive from the closing old beta UI MUST NOT overwrite beta's vault slot with token-A
    const ignored = store.syncActive({ email: 'beta@example.com', name: 'Beta User' });
    assert.equal(ignored.activeId, alphaAcct.id);
    assert.equal(vault.slots.get(`agy-powertools:account:${betaAcct.id}`), 'token-B');

    // Once relaunched Antigravity boots as alpha, syncActive clears pendingSwitch cleanly
    const confirmed = store.syncActive({ email: 'alpha@example.com', name: 'Alice Chen' });
    assert.equal(confirmed.activeId, alphaAcct.id);

    // Custom account ordering persists across store reloads
    const reordered = store.reorderAccounts([betaAcct.id, alphaAcct.id]);
    assert.deepEqual(reordered.accounts.map(a => a.id), [betaAcct.id, alphaAcct.id]);
    assert.deepEqual(createAccountsStore(dir, { now: () => clock, vault }).list().accounts.map(a => a.id), [betaAcct.id, alphaAcct.id]);

    // Disable beta -> blocks switching
    store.setDisabled(betaAcct.id, true);
    assert.throws(() => store.switchAccount(betaAcct.id), /禁用/);

    // refreshLocalQuotas updates expired reset windows on inactive accounts without dropping active data
    clock += 4_000_000;
    const localRefreshed = store.refreshLocalQuotas({ accountId: betaAcct.id });
    assert.equal(localRefreshed.ok, true);
    assert.equal(localRefreshed.accounts.find(a => a.id === betaAcct.id).groups[0].buckets[0].remainingFraction, 1);

    // refreshCredentials validates OS keyring slots globally and per-account
    const credAll = store.refreshCredentials();
    assert.equal(credAll.ok, true);
    assert.equal(credAll.checked, 2);
    assert.equal(credAll.valid, 2);
    assert.equal(credAll.invalid, 0);
    const credOne = store.refreshCredentials({ accountId: betaAcct.id });
    assert.equal(credOne.ok, true);
    assert.equal(credOne.account.hasCredential, true);

    // Re-enable beta -> switching works again
    store.setDisabled(betaAcct.id, false);
    store.switchAccount(betaAcct.id);

    // Duplicate credential hash detection rejects switching into a clobbered slot and marks hasCredential false
    vault.slots.set(`agy-powertools:account:${alphaAcct.id}`, 'token-B');
    store.syncActive({ email: 'beta@example.com', name: 'Beta User' });
    assert.throws(() => store.switchAccount(alphaAcct.id), /重新登录/);
    assert.equal(store.list().accounts.find(a => a.id === alphaAcct.id).hasCredential, false);

    // Migrated account without stored credHash whose vault slot matches active hash is flagged immediately on syncActive
    const rawJson = JSON.parse(readFileSync(join(dir, 'accounts.json'), 'utf8'));
    const rawAlpha = rawJson.accounts.find(a => a.id === alphaAcct.id);
    rawAlpha.hasCredential = true;
    rawAlpha.credHash = '';
    writeFileSync(join(dir, 'accounts.json'), JSON.stringify(rawJson, null, 2));
    store.syncActive({ email: 'beta@example.com', name: 'Beta User' });
    assert.equal(store.list().accounts.find(a => a.id === alphaAcct.id).hasCredential, false);

    // Cannot remove active account; removing inactive cleans vault slot too
    assert.throws(() => store.removeAccount(betaAcct.id), /切换/);
    store.removeAccount(alphaAcct.id);
    assert.equal(vault.hasSaved(alphaAcct.id), false);
    assert.equal(store.list().accounts.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('quota tracker isolates cycle samples by accountKey without cross-account bleed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-iso-'));
  try {
    const tracker = createQuotaTracker(dir);
    const now = 1_700_000_000_000;
    const reqs = [{ model: 'gemini-4-neon', timestampMs: now - 600_000, inputTokens: 1000, cacheReadTokens: 0, outputTokens: 500 }];
    const rates = [{ model: 'gemini-4-neon', input: 3, output: 15, cache: 0.15 }];
    tracker.observe([{ buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.8, resetTimeMs: now + 3600_000 }] }], reqs, rates, now, 'alpha@example.com');
    tracker.observe([{ buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5, resetTimeMs: now + 7200_000 }] }], reqs, rates, now + 1000, 'beta@example.com');

    const saved = JSON.parse(readFileSync(join(dir, 'quota-samples.json'), 'utf8'));
    assert.equal(saved.some(s => s.id === 'alpha@example.com::gemini-5h'), true);
    assert.equal(saved.some(s => s.id === 'beta@example.com::gemini-5h'), true);
    assert.deepEqual(tracker.samples('alpha@example.com', now).map(s => s.resetTimeMs), [now + 3600_000]);
    assert.deepEqual(tracker.samples('beta@example.com', now).map(s => s.resetTimeMs), [now + 7200_000]);
    assert.deepEqual(tracker.samples('charlie@example.com', now), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createPanelHarness(accountsData, opts = {}, hooks = {}) {
  const componentStates = new Map();
  let activeComponent = 'default';
  let hookIdx = 0;
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'fragment',
    useId: () => 'tip-1',
    useState: init => {
      if (!componentStates.has(activeComponent)) componentStates.set(activeComponent, []);
      const states = componentStates.get(activeComponent);
      const i = hookIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], val => { states[i] = typeof val === 'function' ? val(states[i]) : val; }];
    },
    useEffect: () => {},
    useSyncExternalStore: (_, getSnap) => getSnap()
  };
  const dashboardCode = readFileSync(new URL('../lib/dashboard.mjs', import.meta.url), 'utf8').replaceAll('export function', 'function');
  const helperCode = readFileSync(new URL('../lib/account-helpers.mjs', import.meta.url), 'utf8').replaceAll('export function', 'function');
  const panelsCode = readFileSync(new URL('../lib/native-panels.js', import.meta.url), 'utf8');
  const context = vm.createContext({
    React,
    Intl,
    URL,
    window: { addEventListener() {}, removeEventListener() {} },
    document: { createElement: () => ({ dataset: {}, remove() {} }), head: { append() {} } },
    setInterval: () => 1,
    clearInterval() {},
    UP: 'row',
    TP: 'card',
    VP: 'section',
    Uy: 'button',
    XP: 'switch',
    k0: 'disclosure',
    dq: ({ name }) => ({ type: 'icon', props: { name }, children: [] }),
    Sy: 'tooltip',
    HC: 'popover',
    IC: 'popover-trigger',
    JC: 'popover-content',
    kT: 'select',
    lT: 'select-trigger',
    mT: 'select-menu',
    nT: 'select-item'
  });
  vm.runInContext(`(() => { ${dashboardCode}\n${helperCode}\nglobalThis.__agyDashboard = { modelIdentity, timestampToMs, resolveWeeklyQuotaWindow, dateRange, summarizeRequests, subscriptionIdentity, distributionModels }; globalThis.__agyAccounts = { quotaGroupMeta, accountBucketStatus, summarizeAccountQuota, formatRelativeTime, formatResetCountdown, formatCompactCountdown, accountInitials }; })();`, context);
  vm.runInContext(readFileSync(new URL('../lib/prism-panels.js', import.meta.url), 'utf8'), context);
  vm.runInContext(panelsCode, context);
  const currentOpts = { enabled: true, language: 'zh-CN', overviewRange: 'weeklyQuota', multiAccount: true, accountSwitcher: true, accountViewMode: 'list', accountQuotaWindow: '5h', ...opts };
  const panels = context.__agyPanels({
    version: '2.13.2',
    t: v => v,
    defaults: currentOpts,
    options: () => currentOpts,
    settingsError: () => '',
    state: () => ({ contextWindow: { maxTokens: 200000 } }),
    accounts: () => accountsData,
    account: () => hooks.account ?? null,
    accountFetchedAt: () => hooks.accountFetchedAt ?? null,
    capabilities: () => ({ plan: 'Google AI Ultra', planId: 'g1-ultra-tier', email: 'alice@example.com', name: 'Alice Chen' }),
    estimates: () => hooks.estimates ?? [],
    subscribe: () => () => {},
    revision: () => 0,
    change: patch => { Object.assign(currentOpts, patch); hooks.onChange?.(patch); return Promise.resolve(); },
    openNativeSettings: () => hooks.onOpenSettings?.(),
    refreshAccountQuotas: id => { hooks.onRefreshQuotas?.(id); return Promise.resolve({ ok: true }); },
    refreshAccountCredentials: id => { hooks.onRefreshCredentials?.(id); return Promise.resolve({ ok: true }); }
  });
  function collectText(node) {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join(' ');
    if (typeof node === 'object') {
      if (typeof node.type === 'function') return collectText(node.type({ ...node.props, children: node.children }));
      const children = Array.isArray(node.children) ? node.children : [node.children];
      return [collectText(children), collectText(node.props?.label), collectText(node.props?.rightElement), collectText(node.props?.extraContent)].filter(Boolean).join(' ');
    }
    return '';
  }
  function find(node, id) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const item of node) { const r = find(item, id); if (r) return r; } return null; }
    if (node.props?.['data-testid'] === id) return node;
    if (typeof node.type === 'function') return find(node.type({ ...node.props, children: node.children }), id);
    for (const value of [...(Array.isArray(node.children) ? node.children : [node.children]), node.props?.label, node.props?.rightElement, node.props?.extraContent]) {
      const r = find(value, id);
      if (r) return r;
    }
    return null;
  }
  function findAll(node, pred, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const item of node) findAll(item, pred, out); return out; }
    if (pred(node)) out.push(node);
    if (typeof node.type === 'function') return findAll(node.type({ ...node.props, children: node.children }), pred, out);
    for (const value of [...(Array.isArray(node.children) ? node.children : [node.children]), node.props?.label, node.props?.rightElement, node.props?.extraContent]) {
      findAll(value, pred, out);
    }
    return out;
  }
  return {
    renderOverview: dashboard => { activeComponent = 'overview'; hookIdx = 0; return panels.Overview({ dashboard }); },
    renderEventTable: (dashboard, errors = false) => { activeComponent = errors ? 'errors' : 'requests'; hookIdx = 0; return panels.EventTable({ dashboard, errors }); },
    renderSwitcher: () => { activeComponent = 'switcher'; hookIdx = 0; return panels.AccountSwitcher(); },
    renderOverviewQuota: () => { activeComponent = 'overview-quota'; hookIdx = 0; return panels.OverviewQuota(); },
    renderQuotas: () => { activeComponent = 'quotas'; hookIdx = 0; return panels.Quotas(); },
    renderSettings: () => { activeComponent = 'settings'; hookIdx = 0; return panels.Settings(); },
    collectText,
    find,
    findAll
  };
}

test('AccountSwitcher is disabled, Settings omits multi-account switching, and OverviewQuotaBanner shows only active account', () => {
  const refreshedQuotas = [];
  const now = Date.now();
  const ui = createPanelHarness(
    null,
    { multiAccount: true },
    {
      onRefreshQuotas: id => refreshedQuotas.push(id),
      account: {
        groups: [
          { displayName: 'Gemini Models', buckets: [{ bucketId: 'g-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.86 }, resetTime: null }] }
        ]
      },
      accountFetchedAt: now
    }
  );
  assert.equal(ui.renderSwitcher(), null);
  const settingsTree = ui.renderSettings();
  assert.equal(ui.find(settingsTree, 'agy-setting-multiAccount'), null);
  assert.equal(ui.find(settingsTree, 'agy-setting-accountSwitcher'), null);

  const ovTree = ui.renderOverview({ activeAccountEmail: 'alice@example.com', requests: [] });
  const quotaHub = ui.find(ovTree, 'agy-overview-quota-hub');
  assert.ok(quotaHub);
  assert.equal(ui.find(quotaHub, 'agy-overview-accounts-toggle'), null);
  const hubText = ui.collectText(quotaHub);
  assert.ok(hubText.includes('Alice Chen'));
  assert.ok(hubText.includes('alice@example.com'));
  ui.find(quotaHub, 'agy-overview-refresh-quota').props.onClick();
  assert.deepEqual(refreshedQuotas, ['']);
});


test('Overview defaults to Current weekly quota (本轮周限额内用量), displays exact reset timestamps without middle dots, and exposes Settings control', () => {
  const now = Date.now();
  const resetSec = Math.floor((now + 6 * 86400_000 + 15 * 3600_000) / 1000);
  const cycleStartMs = resetSec * 1000 - 7 * 86400_000;

  const ui = createPanelHarness(
    null,
    { multiAccount: false },
    {
      account: {
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.99 }, resetTime: { seconds: BigInt(resetSec), nanos: 0 } }
            ]
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [
              { bucketId: 'claude-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 1 }, resetTime: null }
            ]
          }
        ]
      },
      accountFetchedAt: now
    }
  );

  const overviewTree = ui.renderOverview({
    requests: [
      // Pre-cycle Gemini request -> excluded
      { id: 'pre', model: 'Gemini 4 Carbon (High)', timestampMs: cycleStartMs - 60_000, durationMs: 1000, inputTokens: 9_000_000, cacheReadTokens: 0, outputTokens: 1000, costUsd: 18, status: 'success' },
      // Cycle-triggering request starting 400ms before cycleStartMs -> included & safe in Health buckets
      { id: 'trig', model: 'Gemini 4 Carbon (High)', timestampMs: cycleStartMs - 400, durationMs: 1200, inputTokens: 100_000, cacheReadTokens: 50_000, outputTokens: 50_000, costUsd: 0.71, status: 'success' }
    ]
  });

  const rangeBtn = ui.find(overviewTree, 'agy-range');
  assert.ok(rangeBtn);
  assert.ok(ui.collectText(rangeBtn).includes('本轮周限额内用量'));
  assert.ok(ui.find(overviewTree, 'agy-range-weeklyQuota'));

  const summaryEl = ui.find(overviewTree, 'agy-range-summary');
  const summaryText = ui.collectText(summaryEl);
  assert.ok(summaryText.includes('重置'));
  assert.equal(summaryText.includes('\u00b7'), false);

  const tokenTotal = ui.collectText(ui.find(overviewTree, 'agy-distribution-tokens-total'));
  assert.equal(tokenTotal, '200K');

  let settingsTree = ui.renderSettings();
  assert.ok(ui.find(settingsTree, 'agy-modules-center'));
  assert.equal(ui.find(settingsTree, 'agy-module-drawer'), null);
  ui.find(settingsTree, 'agy-module-configure-telemetry').props.onClick();
  settingsTree = ui.renderSettings();
  assert.equal(ui.find(settingsTree, 'agy-module-drawer')?.props?.['data-module-id'], 'telemetry');
  const settingRow = ui.find(settingsTree, 'agy-setting-row-overviewRange');
  assert.ok(settingRow);
  assert.ok(ui.collectText(settingRow).includes('概览默认时间范围'));
  assert.ok(ui.collectText(settingRow).includes('本轮周限额内用量'));
  // Switch companion drawer in place to optics: theme cards only, no fine-tune rows
  ui.find(settingsTree, 'agy-module-configure-optics').props.onClick();
  settingsTree = ui.renderSettings();
  assert.equal(ui.find(settingsTree, 'agy-module-drawer')?.props?.['data-module-id'], 'optics');
  assert.ok(ui.find(settingsTree, 'agy-theme-aurora'));
  assert.ok(ui.find(settingsTree, 'agy-theme-custom'));
  assert.equal(ui.find(settingsTree, 'agy-setting-row-userBubbleTint'), null);

  // Untouched 100% weekly quota across all pools renders explicit 100% untouched label
  const untouchedUi = createPanelHarness(
    null,
    { multiAccount: false },
    {
      account: {
        groups: [
          { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 1 }, resetTime: null }] }
        ]
      },
      accountFetchedAt: now
    }
  );
  const untouchedTree = untouchedUi.renderOverview({ requests: [] });
  const untouchedText = untouchedUi.collectText(untouchedUi.find(untouchedTree, 'agy-range-summary'));
  assert.ok(untouchedText.includes('本轮周限额尚未开始消耗（剩余 100%）'));
  assert.equal(untouchedText.includes('\u00b7'), false);
});

test('quota tracker account timeline isolates multi-account quota estimates and guards pre-upgrade mixed history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-timeline-'));
  try {
    const tracker = createQuotaTracker(dir);
    const base = 1_795_000_000_000;
    const rates = [{ model: 'gemini-4-neon', input: 2, output: 12, cache: 0.2 }];
    const makeReq = (id, ts, inputTokens = 500_000) => ({
      id,
      model: 'Gemini 4 Neon (High)',
      timestampMs: ts,
      durationMs: 1000,
      inputTokens,
      cacheReadTokens: 0,
      outputTokens: 10_000
    });

    // Account A (Ultra) uses 4 large requests in the first hour
    const ultraReqs = [1, 2, 3, 4].map(i => makeReq(`u${i}`, base + i * 60_000, 1_000_000));
    const ultraRes = tracker.observe(
      [{ buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.9, resetTimeMs: base + 5 * 3600_000 }] }],
      ultraReqs,
      rates,
      base + 5 * 60_000,
      'ultra@example.com'
    );
    assert.equal(ultraRes.estimates[0].observedRequests, 4);
    assert.equal(tracker.emailAt(base + 60_000), 'ultra@example.com');

    // Switch to Account B (Plus) at base + 10 min; Plus makes 3 small requests
    const switchAt = base + 10 * 60_000;
    tracker.recordAccount('plus@example.com', switchAt);
    const plusReqs = [1, 2, 3].map(i => makeReq(`p${i}`, switchAt + i * 60_000, 100_000));
    const plusRes = tracker.observe(
      [{ buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.8, resetTimeMs: switchAt + 5 * 3600_000 }] }],
      [...ultraReqs, ...plusReqs],
      rates,
      switchAt + 5 * 60_000,
      'plus@example.com'
    );
    // Plus MUST count only its own 3 small requests, NOT Ultra's 4 large requests
    assert.equal(plusRes.estimates[0].observedRequests, 3);
    assert.ok(plusRes.estimates[0].estimateUsd < ultraRes.estimates[0].estimateUsd);
    assert.deepEqual(tracker.accounts(), ['plus@example.com', 'ultra@example.com']);

    // Reload from disk preserves timeline
    const reloaded = createQuotaTracker(dir);
    assert.equal(reloaded.emailAt(base + 60_000), 'ultra@example.com');
    assert.equal(reloaded.emailAt(switchAt + 60_000), 'plus@example.com');

    // Pre-upgrade existing multi-account user (knownAccountCount > 1 on empty timeline) keeps old requests unattributed
    const dirUpgrade = mkdtempSync(join(tmpdir(), 'agy-quota-upgrade-'));
    try {
      const upgraded = createQuotaTracker(dirUpgrade);
      const upgradeNow = base + 30 * 60_000;
      const upRes = upgraded.observe(
        [{ buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.9, resetTimeMs: upgradeNow + 5 * 3600_000 }] }],
        ultraReqs,
        rates,
        upgradeNow,
        'plus@example.com',
        { knownAccountCount: 2 }
      );
      assert.equal(upgraded.emailAt(base + 60_000), '');
      assert.equal(upRes.estimates[0].observedRequests, 0);
      assert.equal(upRes.estimates[0].estimateUsd, null);
    } finally {
      rmSync(dirUpgrade, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('EventTable and Overview automatically scope to the active logged-in account without account switcher dropdowns while preserving each account history', () => {
  const now = Date.now();
  const ui = createPanelHarness(null, { overviewRange: 'today' });
  const multiDash = {
    activeAccountEmail: 'alice@example.com',
    accountEmails: ['alice@example.com', 'bob@example.com'],
    requests: [
      { id: 'r1', model: 'Gemini 4 Neon', timestampMs: now - 20_000, status: 'success', inputTokens: 1000, cacheReadTokens: 0, outputTokens: 200, costUsd: 0.01, accountEmail: 'alice@example.com' },
      { id: 'r2', model: 'Claude Opus 5.5', timestampMs: now - 10_000, status: 'success', inputTokens: 2000, cacheReadTokens: 0, outputTokens: 300, costUsd: 0.02, accountEmail: 'bob@example.com' },
      { id: 'r-old', model: 'Gemini 4 Neon', timestampMs: now - 5 * 86400_000, status: 'error', error: 'old error', inputTokens: 500, cacheReadTokens: 0, outputTokens: 0, accountEmail: 'alice@example.com' }
    ],
    errors: [
      { id: 'r-old', model: 'Gemini 4 Neon', timestampMs: now - 5 * 86400_000, status: 'error', error: 'old error', accountEmail: 'alice@example.com' },
      { id: 'err-bob', model: 'Claude Opus 5.5', timestampMs: now - 5_000, status: 'error', error: 'bob error', accountEmail: 'bob@example.com' }
    ]
  };

  // No account switcher dropdowns rendered; active account pill shown and strictly scoped to alice@example.com + today
  const reqTree = ui.renderEventTable(multiDash, false);
  assert.equal(ui.find(reqTree, 'agy-account-filter'), null);
  assert.equal(ui.findAll(reqTree, n => n.type === 'tr' && typeof n.props?.key === 'string' && n.props.key.startsWith('req:')).length, 2);

  const ovAlice = ui.renderOverview(multiDash);
  assert.equal(ui.find(ovAlice, 'agy-overview-account-filter'), null);
  assert.equal(ui.collectText(ui.find(ovAlice, 'agy-overview-current-account')), 'alice@example.com');
  assert.equal(ui.collectText(ui.find(ovAlice, 'agy-distribution-tokens-total')), '1.2K');
  // Out-of-range r-old and other-account err-bob must NOT leak into today's error drill button!
  assert.equal(ui.find(ovAlice, 'agy-overview-drill-errors'), null);

  // When signed into bob@example.com, bob's preserved history (2.3K tokens) appears automatically
  const ovBob = ui.renderOverview({ ...multiDash, activeAccountEmail: 'bob@example.com' });
  assert.equal(ui.collectText(ui.find(ovBob, 'agy-overview-current-account')), 'bob@example.com');
  assert.equal(ui.collectText(ui.find(ovBob, 'agy-distribution-tokens-total')), '2.3K');
  assert.ok(ui.find(ovBob, 'agy-overview-drill-errors'));
});

test('Overview weekly view preserves SSH remote rows that carry no account email (#68)', () => {
  const now = Date.now();
  const resetSec = Math.floor((now + 3 * 86400_000) / 1000);
  const ui = createPanelHarness(
    null,
    { overviewRange: 'weeklyQuota' },
    {
      account: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.9 }, resetTime: { seconds: BigInt(resetSec), nanos: 0 } }] }] },
      accountFetchedAt: now
    }
  );
  const tree = ui.renderOverview({
    activeAccountEmail: 'alice@example.com',
    requests: [{ id: 'ssh-1', model: 'Gemini 4 Carbon (High)', timestampMs: now - 60_000, durationMs: 1000, inputTokens: 100_000, cacheReadTokens: 50_000, outputTokens: 50_000, costUsd: 0.5, status: 'success' }]
  });
  assert.equal(ui.find(tree, 'agy-overview-account-filter'), null);
  assert.equal(ui.collectText(ui.find(tree, 'agy-distribution-tokens-total')), '200K');
});

test('quota tracker backfills multi-account timeline from existing quota-samples.json and accounts.json without affecting single-account users', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-timeline-backfill-'));
  try {
    const tOther = 1_795_200_000_000;
    const tActiveFirst = tOther + 3600_000;
    const tColdStart = tActiveFirst + 24 * 3600_000;
    writeFileSync(join(dir, 'quota-samples.json'), JSON.stringify([
      { id: 'bob@example.com::gemini-5h', resetTimeMs: tOther + 18000_000, active: true, lastAt: tOther + 2000 },
      { id: 'alice@example.com::gemini-5h', resetTimeMs: tActiveFirst + 18000_000, active: true, lastAt: tActiveFirst },
      { id: 'alice@example.com::gemini-weekly', resetTimeMs: tColdStart + 5 * 86400_000, active: true, lastAt: tColdStart - 60_000 }
    ]));
    writeFileSync(join(dir, 'accounts.json'), JSON.stringify({
      activeId: 'a1',
      accounts: [
        { id: 'a1', email: 'alice@example.com', lastUsedAtMs: tColdStart },
        { id: 'a2', email: 'bob@example.com', lastUsedAtMs: tOther }
      ]
    }));
    // Simulate cold-start timeline that only had the post-upgrade timestamp
    writeFileSync(join(dir, 'account-timeline.json'), JSON.stringify([
      { email: 'alice@example.com', sinceMs: tColdStart }
    ]));

    const tracker = createQuotaTracker(dir);
    assert.deepEqual(tracker.timeline(), [
      { email: 'bob@example.com', sinceMs: tOther },
      { email: 'alice@example.com', sinceMs: tActiveFirst }
    ]);
    assert.equal(tracker.emailAt(tOther - 1000), '');
    assert.equal(tracker.emailAt(tOther + 10_000), 'bob@example.com');
    assert.equal(tracker.emailAt(tActiveFirst + 60_000), 'alice@example.com');
    assert.equal(tracker.emailAt(tColdStart - 10_000), 'alice@example.com');

    // Single-account user with quota-samples.json is NOT prematurely bounded
    const singleDir = mkdtempSync(join(tmpdir(), 'agy-timeline-single-'));
    try {
      writeFileSync(join(singleDir, 'quota-samples.json'), JSON.stringify([
        { id: 'solo@example.com::gemini-5h', resetTimeMs: tColdStart + 18000_000, active: true, lastAt: tActiveFirst }
      ]));
      const solo = createQuotaTracker(singleDir);
      assert.deepEqual(solo.timeline(), []);
      solo.recordAccount('solo@example.com', tColdStart, { knownAccountCount: 1 });
      assert.deepEqual(solo.timeline(), [{ email: 'solo@example.com', sinceMs: 0 }]);
      assert.equal(solo.emailAt(tOther - 86400_000), 'solo@example.com');
    } finally {
      rmSync(singleDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('quota tracker uses incremental checkpoint calibration when cross-device usage occurs and OverviewQuota renders compact 5h/weekly pills', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-multidev-'));
  try {
    const tracker = createQuotaTracker(dir);
    const base = 1_795_400_000_000;
    const weeklyReset = base + 6 * 86400_000;
    const rates = [{ model: 'gemini-4-neon', input: 2, output: 12, cache: 0.2 }];
    const mkReq = (id, ts, inputTokens = 1_000_000) => ({
      id, model: 'Gemini 4 Neon (High)', timestampMs: ts, durationMs: 1000,
      inputTokens, cacheReadTokens: 0, outputTokens: 50_000 // cost = $2 + $0.6 = $2.60
    });

    // Step 1: Another device (Mac) already spent 20% of the weekly quota before Windows starts (fraction = 0.80, 0 local requests)
    const first = tracker.observe(
      [{ buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.80, resetTimeMs: weeklyReset }] }],
      [],
      rates,
      base,
      'alice@example.com'
    );
    assert.equal(first.estimates[0].estimateUsd, null);

    // Step 2: Windows runs 4 local requests ($10.40 total) and weekly fraction drops 0.80 -> 0.72 (local delta = 0.08)
    // True 100% weekly budget = $10.40 / 0.08 = $130 (naive whole-cycle would wrongly give $10.40 / 0.28 = $37.14!)
    const winReqs = [1, 2, 3, 4].map(i => mkReq(`w${i}`, base + i * 60_000));
    const second = tracker.observe(
      [{ buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.72, resetTimeMs: weeklyReset }] }],
      winReqs,
      rates,
      base + 10 * 60_000,
      'alice@example.com'
    );
    assert.equal(second.estimates[0].observedRequests, 4);
    assert.ok(Math.abs(second.estimates[0].estimateUsd - 130) < 0.01, `Expected ~$130, got ${second.estimates[0].estimateUsd}`);

    // Step 3: Another device spends 10% more mid-week (0.72 -> 0.62) with ZERO new local requests -> ignored cleanly!
    const third = tracker.observe(
      [{ buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.62, resetTimeMs: weeklyReset }] }],
      winReqs,
      rates,
      base + 3600_000,
      'alice@example.com'
    );
    assert.ok(Math.abs(third.estimates[0].estimateUsd - 130) < 0.01);

    // Step 4: OverviewQuota renders compact 5h + weekly pills when enabled and stays hidden when disabled
    const accountMock = {
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.72 }, resetTime: { seconds: BigInt(Math.floor(weeklyReset / 1000)) } },
            { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.85 }, resetTime: { seconds: BigInt(Math.floor((base + 14400_000) / 1000)) } }
          ]
        }
      ]
    };
    const offUi = createPanelHarness(null, { multiAccount: false, overviewQuota: false }, { account: accountMock });
    assert.equal(offUi.renderOverviewQuota(), null);
    const onUi = createPanelHarness(null, { multiAccount: false, overviewQuota: true }, { account: accountMock });
    const qTree = onUi.renderOverviewQuota();
    assert.ok(qTree);
    const qText = onUi.collectText(qTree);
    assert.ok(qText.includes('Gemini'));
    assert.ok(qText.includes('85%'));
    assert.ok(qText.includes('72%'));
    assert.equal(qText.includes('\u00b7'), false);
    const qToggle = onUi.find(qTree, 'agy-overview-quota-toggle');
    assert.ok(qToggle);
    assert.equal(qToggle.props['aria-expanded'], true);
    qToggle.props.onClick();
    const collapsedTree = onUi.renderOverviewQuota();
    const collapsedToggle = onUi.find(collapsedTree, 'agy-overview-quota-toggle');
    assert.equal(collapsedToggle.props['aria-expanded'], false);
    const collapsedText = onUi.collectText(collapsedTree);
    assert.ok(collapsedText.includes('当前额度'));
    assert.ok(collapsedText.includes('72%'));
    assert.ok(!collapsedText.includes('Gemini'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createAccountsStore blocks cross-account credential clobbering on email mismatch and relaunches cleanly on completeAdd', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-accounts-mismatch-'));
  let clock = 1_795_400_000_000;
  let relaunches = 0;
  const makeToken = (email, rev) => JSON.stringify({
    token: { access_token: `acc-${email}-${rev}`, refresh_token: `rt-${email}` },
    auth_method: 'consumer',
    id_token_email: email
  });
  const emailOf = raw => {
    try { return JSON.parse(raw).id_token_email.toLowerCase(); } catch { return ''; }
  };
  const slots = new Map([['gemini:antigravity', makeToken('alpha@example.com', 1)]]);
  const hashOf = v => `H_${String(v)}`;
  const vault = {
    supported: true,
    slots,
    has: t => slots.has(t),
    inspect(t) {
      if (!slots.has(t)) return { exists: false, hash: '' };
      const raw = slots.get(t);
      const email = emailOf(raw);
      return { exists: true, hash: hashOf(raw), ...(email ? { email } : {}) };
    },
    copy(from, to, { expectedEmail = '' } = {}) {
      if (!slots.has(from)) return { ok: false, error: 'missing source' };
      const raw = slots.get(from);
      const actualEmail = emailOf(raw);
      const expected = String(expectedEmail || '').trim().toLowerCase();
      if (expected && actualEmail && actualEmail !== expected) {
        return { ok: false, mismatch: true, actualEmail, expectedEmail: expected, error: 'mismatch' };
      }
      slots.set(to, raw);
      return { ok: true, bytes: raw.length, hash: hashOf(raw), ...(actualEmail ? { email: actualEmail } : {}) };
    },
    remove: t => { slots.delete(t); return { ok: true }; },
    saveActiveTo(id, opts) { return this.copy('gemini:antigravity', `agy-powertools:account:${id}`, opts); },
    restoreToActive(id, opts) { return this.copy(`agy-powertools:account:${id}`, 'gemini:antigravity', opts); },
    hasSaved(id) { return this.has(`agy-powertools:account:${id}`); },
    inspectSaved(id) { return this.inspect(`agy-powertools:account:${id}`); },
    inspectActive() { return this.inspect('gemini:antigravity'); },
    removeSaved(id) { return this.remove(`agy-powertools:account:${id}`); }
  };

  try {
    const store = createAccountsStore(dir, {
      now: () => clock,
      vault,
      relaunch: () => { relaunches++; return { scheduled: true }; }
    });

    // 1. Initial sync of alpha
    const s1 = store.syncActive({
      email: 'alpha@example.com',
      name: 'Alpha',
      groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.14, resetTimeMs: clock + 86400_000 }] }]
    });
    const alphaId = s1.activeId;

    // 2. prepareAdd -> sign in as beta -> syncActive -> completeAdd triggers relaunch + pendingSwitch lock
    const prep = store.prepareAdd({ pendingAlias: 'Ultra 20X' });
    assert.equal(prep.backedUpId, alphaId);
    assert.ok(prep.prevCredHash);
    slots.set('gemini:antigravity', makeToken('beta@example.com', 1));
    clock += 5_000;
    const s2 = store.syncActive({
      email: 'beta@example.com',
      name: 'Beta',
      groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.95, resetTimeMs: clock + 7 * 86400_000 }] }]
    });
    const betaId = s2.activeId;
    assert.notEqual(betaId, alphaId);
    assert.equal(s2.accounts.find(a => a.id === betaId).alias, 'Ultra 20X');

    const completed = store.completeAdd({ email: 'beta@example.com', prevEmail: 'alpha@example.com', prevCredHash: prep.prevCredHash });
    assert.equal(completed.ok, true);
    assert.equal(completed.relaunching, true);
    assert.equal(completed.manualRestartRequired, false);
    assert.equal(relaunches, 1);

    // Stale alpha UI poll during shutdown is ignored by pendingSwitch
    const duringShutdown = store.syncActive({ email: 'alpha@example.com', name: 'Alpha' });
    assert.equal(duringShutdown.activeId, betaId);
    // Relaunched as beta clears pendingSwitch
    store.syncActive({ email: 'beta@example.com', name: 'Beta' });

    // 3. Simulate stale language_server refresh overwriting active keyring with a NEW alpha token (different hash!) while UI still displays beta
    slots.set('gemini:antigravity', makeToken('alpha@example.com', 2));
    clock += 3000_000;
    const drifted = store.syncActive({
      email: 'beta@example.com',
      name: 'Beta',
      groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.08, resetTimeMs: clock + 86400_000 }] }]
    });
    assert.deepEqual(drifted.credentialMismatch, { uiEmail: 'beta@example.com', credentialEmail: 'alpha@example.com' });
    // Beta's vault slot and saved 95% quota MUST remain intact!
    assert.equal(emailOf(slots.get(`agy-powertools:account:${betaId}`)), 'beta@example.com');
    assert.equal(drifted.accounts.find(a => a.id === betaId).groups[0].buckets[0].remainingFraction, 0.95);

    // When UI later catches up and flips to alpha, beta's vault slot stays valid (not wiped by duplicate hash!)
    const reverted = store.syncActive({ email: 'alpha@example.com', name: 'Alpha' });
    assert.equal(reverted.accounts.find(a => a.id === betaId).hasCredential, true);
    assert.equal(reverted.accounts.find(a => a.id === alphaId).hasCredential, true);

    // 4. Even if beta's slot was previously corrupted with an alpha token of a DIFFERENT hash, refreshCredentials & switchAccount catch it via id_token_email
    slots.set(`agy-powertools:account:${betaId}`, makeToken('alpha@example.com', 3));
    const check = store.refreshCredentials({ accountId: betaId });
    assert.equal(check.valid, 0);
    assert.equal(check.invalid, 1);
    assert.equal(check.account.hasCredential, false);
    assert.throws(() => store.switchAccount(betaId), /不一致|重新登录/);

    // 5. prepareAdd does not deadlock when active keyring already mismatches displayed account
    slots.set('gemini:antigravity', makeToken('alpha@example.com', 4));
    const prepMismatch = store.prepareAdd();
    assert.equal(prepMismatch.ok, true);

    // 6. completeAdd does NOT relaunch when nothing changed (cancelled login), and DOES relaunch on same-email token rotation
    const unchanged = store.completeAdd({
      email: 'alpha@example.com',
      prevEmail: 'alpha@example.com',
      prevCredHash: vault.inspectActive().hash
    });
    assert.equal(unchanged.relaunching, false);
    assert.equal(relaunches, 1);

    const prevHash = vault.inspectActive().hash;
    slots.set('gemini:antigravity', makeToken('alpha@example.com', 5));
    const rotated = store.completeAdd({
      email: 'alpha@example.com',
      prevEmail: 'alpha@example.com',
      prevCredHash: prevHash
    });
    assert.equal(rotated.relaunching, true);
    assert.equal(relaunches, 2);

    // Clear pendingSwitch from rotation before testing slow-Redux add
    store.syncActive({ email: 'alpha@example.com', name: 'Alpha' });

    // 7. Slow-Redux race: OAuth wrote gamma@example.com to OS keyring before UI capabilities().email left alpha@example.com.
    // completeAdd MUST adopt gamma instead of restoring alpha's backup over gamma's fresh credential.
    const prepSlow = store.prepareAdd({ pendingAlias: 'Slow UI' });
    slots.set('gemini:antigravity', makeToken('gamma@example.com', 1));
    clock += 6_000;
    const slowComplete = store.completeAdd({
      email: 'alpha@example.com',
      prevEmail: 'alpha@example.com',
      prevCredHash: prepSlow.prevCredHash
    });
    assert.equal(slowComplete.ok, true);
    assert.equal(slowComplete.accountChanged, true);
    assert.equal(slowComplete.relaunching, true);
    assert.equal(relaunches, 3);
    assert.equal(slowComplete.account.email, 'gamma@example.com');
    assert.equal(slowComplete.account.alias, 'Slow UI');
    assert.equal(emailOf(slots.get('gemini:antigravity')), 'gamma@example.com');
    assert.equal(emailOf(slots.get(`agy-powertools:account:${slowComplete.activeId}`)), 'gamma@example.com');
    // Relaunching into gamma clears pendingSwitch and hydrates name cleanly
    const gammaSynced = store.syncActive({ email: 'gamma@example.com', name: 'Gamma' });
    assert.equal(gammaSynced.activeId, slowComplete.activeId);

    // 8. Cancelled login while pre-drifted (UI=gamma, keyring=alpha, hash unchanged) MUST NOT throw or clobber keyring, and clears stale pendingAlias
    slots.set('gemini:antigravity', makeToken('alpha@example.com', 6));
    const prepCancel = store.prepareAdd({ pendingAlias: 'Cancelled Alias' });
    const cancelled = store.completeAdd({
      email: 'gamma@example.com',
      prevEmail: 'gamma@example.com',
      prevCredHash: prepCancel.prevCredHash
    });
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.relaunching, false);
    assert.equal(cancelled.manualRestartRequired, false);
    assert.equal(relaunches, 3);
    assert.equal(emailOf(slots.get('gemini:antigravity')), 'alpha@example.com');
    // Subsequent new account sync does not inherit the cancelled alias
    slots.set('gemini:antigravity', makeToken('delta@example.com', 1));
    const deltaSynced = store.syncActive({ email: 'delta@example.com', name: 'Delta' });
    assert.equal(deltaSynced.accounts.find(a => a.email === 'delta@example.com').alias, '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('switchAccount aborts before restoreToActive when backing up current active credentials fails without a matching verified backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-accounts-backup-guard-'));
  let clock = 1_796_000_000_000;
  let relaunches = 0;
  let restoreCalls = 0;
  let failSaveMode = '';
  let lockActiveRead = false;
  const makeToken = (email, rev) => JSON.stringify({
    token: { access_token: `acc-${email}-${rev}`, refresh_token: `rt-${email}` },
    id_token_email: email
  });
  const emailOf = raw => {
    try { return JSON.parse(raw).id_token_email.toLowerCase(); } catch { return ''; }
  };
  const hashOf = v => `H_${String(v)}`;
  const slots = new Map([['gemini:antigravity', makeToken('alpha@example.com', 1)]]);
  const vault = {
    supported: true,
    has: t => slots.has(t),
    inspect(t) {
      if (t === 'gemini:antigravity' && lockActiveRead) return { exists: false, hash: '' };
      if (!slots.has(t)) return { exists: false, hash: '' };
      const raw = slots.get(t);
      const email = emailOf(raw);
      return { exists: true, hash: hashOf(raw), ...(email ? { email } : {}) };
    },
    saveActiveTo(id, { expectedEmail = '' } = {}) {
      if (failSaveMode) return { ok: false, error: failSaveMode };
      if (!slots.has('gemini:antigravity')) return { ok: false, error: 'missing active' };
      const raw = slots.get('gemini:antigravity');
      const actualEmail = emailOf(raw);
      const expected = String(expectedEmail || '').trim().toLowerCase();
      if (expected && actualEmail && actualEmail !== expected) {
        return { ok: false, mismatch: true, actualEmail, expectedEmail: expected, error: 'mismatch' };
      }
      slots.set(`agy-powertools:account:${id}`, raw);
      return { ok: true, bytes: raw.length, hash: hashOf(raw), ...(actualEmail ? { email: actualEmail } : {}) };
    },
    restoreToActive(id, { expectedEmail = '' } = {}) {
      restoreCalls++;
      const key = `agy-powertools:account:${id}`;
      if (!slots.has(key)) return { ok: false, error: 'missing saved' };
      const raw = slots.get(key);
      const actualEmail = emailOf(raw);
      const expected = String(expectedEmail || '').trim().toLowerCase();
      if (expected && actualEmail && actualEmail !== expected) {
        return { ok: false, mismatch: true, actualEmail, expectedEmail: expected, error: 'mismatch' };
      }
      slots.set('gemini:antigravity', raw);
      return { ok: true, bytes: raw.length, hash: hashOf(raw), ...(actualEmail ? { email: actualEmail } : {}) };
    },
    hasSaved: id => slots.has(`agy-powertools:account:${id}`),
    inspectSaved(id) { return this.inspect(`agy-powertools:account:${id}`); },
    inspectActive() { return this.inspect('gemini:antigravity'); },
    removeSaved: id => { slots.delete(`agy-powertools:account:${id}`); return { ok: true }; }
  };

  try {
    const store = createAccountsStore(dir, {
      now: () => clock,
      vault,
      relaunch: () => { relaunches++; return { scheduled: true }; }
    });

    const s1 = store.syncActive({ email: 'alpha@example.com', name: 'Alpha' });
    const alphaId = s1.activeId;
    store.prepareAdd();
    slots.set('gemini:antigravity', makeToken('beta@example.com', 1));
    clock += 10_000;
    const s2 = store.syncActive({ email: 'beta@example.com', name: 'Beta' });
    const betaId = s2.activeId;

    // 1. Active beta token rotated (newer than saved backup) and saveActiveTo fails transiently -> MUST abort before restoreToActive
    const rotatedBeta = makeToken('beta@example.com', 2);
    slots.set('gemini:antigravity', rotatedBeta);
    failSaveMode = 'keychain write failed';
    assert.throws(() => store.switchAccount(alphaId), /无法保存当前账号凭证.*keychain write failed/);
    assert.equal(restoreCalls, 0);
    assert.equal(relaunches, 0);
    assert.equal(slots.get('gemini:antigravity'), rotatedBeta);
    assert.equal(store.list().activeId, betaId);

    // 2. Keychain completely locked (both saveActiveTo and inspectActive fail) -> MUST abort before restoreToActive
    lockActiveRead = true;
    failSaveMode = 'keychain locked';
    assert.throws(() => store.switchAccount(alphaId), /无法保存当前账号凭证.*keychain locked/);
    assert.equal(restoreCalls, 0);
    assert.equal(relaunches, 0);
    assert.equal(slots.get('gemini:antigravity'), rotatedBeta);
    assert.equal(store.list().activeId, betaId);

    // 3. Current account has no saved backup at all and saveActiveTo fails -> MUST abort
    lockActiveRead = false;
    slots.delete(`agy-powertools:account:${betaId}`);
    failSaveMode = 'transient I/O error';
    assert.throws(() => store.switchAccount(alphaId), /无法保存当前账号凭证.*transient I\/O error/);
    assert.equal(restoreCalls, 0);
    assert.equal(slots.get('gemini:antigravity'), rotatedBeta);

    // 4. When active credential ALREADY matches current's verified saved backup, a transient save write error still allows safe switch
    slots.set(`agy-powertools:account:${betaId}`, rotatedBeta);
    failSaveMode = 'readonly backup slot';
    const safeSwitch = store.switchAccount(alphaId);
    assert.equal(safeSwitch.ok, true);
    assert.equal(restoreCalls, 1);
    assert.equal(relaunches, 1);
    assert.equal(slots.get('gemini:antigravity'), makeToken('alpha@example.com', 1));
    assert.equal(safeSwitch.activeId, alphaId);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createAccountsStore passes per-account ToS state on switch, skips first-time accounts and tolerates bad app_storage.json (Issue #59)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-tos-59-'));
  const appStoragePath = join(dir, 'app_storage.json');
  try {
    const vault = createFakeVault({ 'gemini:antigravity': 'tok-alpha' });
    const relaunchCalls = [];
    const store = createAccountsStore(dir, {
      vault,
      appStoragePath,
      relaunch: options => { relaunchCalls.push(options || null); return { scheduled: true }; }
    });

    // Corrupt storage must not break syncActive or switch; no ToS state can be claimed.
    writeFileSync(appStoragePath, '{not json');
    const alpha = store.syncActive({ email: 'alpha@example.com', groups: [{ displayName: 'Gemini', buckets: [] }] });
    assert.equal(alpha.accounts[0].onboardingAccepted, true); // legacy quota data implies prior acceptance
    assert.equal(alpha.accounts[0].isGcpTos, null);
    writeFileSync(appStoragePath, JSON.stringify({ 'agy.onboarding.lastLoginUsername': 'alpha@example.com', 'agy.onboarding.lastLoginIsGcpTos': 'false' }));
    const alphaConfirmed = store.syncActive({ email: 'alpha@example.com' });
    assert.equal(alphaConfirmed.accounts[0].isGcpTos, false);

    // New beta account has no saved acceptance yet: adding it must NOT fake ToS state.
    const prep = store.prepareAdd();
    vault.slots.set('gemini:antigravity', 'tok-beta');
    const added = store.completeAdd({ email: 'beta@example.com', prevEmail: 'alpha@example.com', prevCredHash: prep.prevCredHash });
    assert.equal(added.accountChanged, true);
    assert.equal(relaunchCalls.at(-1), null);
    const beta = added.accounts.find(a => a.email === 'beta@example.com');
    assert.equal(beta.onboardingAccepted, false);

    // Beta accepts ToS (isGcpTos true) and its state is captured on the next sync.
    writeFileSync(appStoragePath, JSON.stringify({ 'agy.onboarding.lastLoginUsername': 'beta@example.com', 'agy.onboarding.lastLoginIsGcpTos': true, unrelated: 'keep-me' }));
    store.syncActive({ email: 'beta@example.com' });
    store.switchAccount(alpha.accounts[0].id);
    assert.deepEqual(relaunchCalls.at(-1), { onboardingSync: { email: 'alpha@example.com', isGcpTos: false } });

    // Relaunch as alpha, then switch back to beta: beta's captured true flag is passed along.
    writeFileSync(appStoragePath, JSON.stringify({ 'agy.onboarding.lastLoginUsername': 'alpha@example.com', 'agy.onboarding.lastLoginIsGcpTos': 'false' }));
    store.syncActive({ email: 'alpha@example.com' });
    store.switchAccount(beta.id);
    assert.deepEqual(relaunchCalls.at(-1), { onboardingSync: { email: 'beta@example.com', isGcpTos: true } });

    // Missing storage file keeps switching alive without any onboardingSync payload.
    rmSync(appStoragePath, { force: true });
    store.syncActive({ email: 'beta@example.com' });
    store.switchAccount(alpha.accounts[0].id);
    assert.deepEqual(relaunchCalls.at(-1), { onboardingSync: { email: 'alpha@example.com', isGcpTos: false } });
    const freshStore = createAccountsStore(dir, { vault, appStoragePath: join(dir, 'missing.json'), relaunch: o => { relaunchCalls.push(o || null); return { scheduled: true }; } });
    assert.doesNotThrow(() => freshStore.switchAccount(alpha.accounts[0].id), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AddAccountModal shows the pending https sign-in link, copies it, and cancels the login', async () => {
  const state = []; let idx = 0; const effects = [];
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }), Fragment: 'fragment', useId: () => 'id',
    useState: init => { const i = idx++; if (!(i in state)) state[i] = init; return [state[i], v => { state[i] = typeof v === 'function' ? v(state[i]) : v; }]; },
    useEffect: fn => { effects.push(fn); }, useSyncExternalStore: (_, get) => get()
  };
  const copied = []; let url = 'https://accounts.google.com/o/oauth2/auth?x=1'; let cancelled = 0; let closed = 0; let listener = null;
  const context = vm.createContext({
    React, Intl, URL, window: { addEventListener() {}, removeEventListener() {} }, document: { createElement: () => ({ dataset: {}, remove() {} }), head: { append() {} } },
    navigator: { clipboard: { writeText: async v => { copied.push(v); } } }, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1,
    Uy: 'button', dq: ({ name }) => ({ type: 'icon', props: { name }, children: [] }), UP: 'row', TP: 'card', VP: 'section', XP: 'switch', k0: 'disclosure', Sy: 'tooltip', HC: 'popover', IC: 'trigger', JC: 'content', kT: 'select', lT: 'st', mT: 'sm', nT: 'si'
  });
  vm.runInContext(readFileSync(new URL('../lib/native-panels.js', import.meta.url), 'utf8'), context);
  const panels = context.__agyPanels({ version: '1', t: v => v, defaults: {}, options: () => ({ language: 'en' }), subscribe: () => () => {}, revision: () => 0,
    loginUrl: () => url, onLoginUrlChange: cb => { listener = cb; return () => { listener = null; }; }, cancelAccountLogin: () => { cancelled++; } });
  const render = busy => { idx = 0; effects.length = 0; const tree = panels.AddAccountModal({ open: true, busy, onSubmit() {}, onClose: () => { closed++; } }); return tree; };
  const find = (node, id) => { if (!node || typeof node !== 'object') return null; if (Array.isArray(node)) { for (const n of node) { const r = find(n, id); if (r) return r; } return null; } if (node.props?.['data-testid'] === id) return node; if (typeof node.type === 'function') return find(node.type({ ...node.props, children: node.children }), id); return find(node.children, id); };
  render(true);
  for (const fn of effects) fn();
  const tree = render(true);
  assert.equal(find(tree, 'agy-add-account-oauth-url').children[0], url);
  await find(tree, 'agy-add-account-copy-url').props.onClick();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(copied, [url]);
  // A non-https link from the session is never shown.
  listener('');
  assert.equal(find(render(true), 'agy-add-account-oauth-box'), null);
  find(render(true), 'agy-add-account-cancel').props.onClick();
  assert.equal(cancelled, 1);
  assert.equal(closed, 1);
  // Before sign-in starts, cancel just closes without cancelling a login.
  find(render(false), 'agy-add-account-cancel').props.onClick();
  assert.equal(cancelled, 1);
});

test('credential refresh and account removal preserve the index on vault errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-accounts-vault-errors-'));
  try {
    const key = 'gemini:antigravity';
    const index = join(dir, 'accounts.json');
    const vault = createFakeVault({ [key]: 'alpha-secret' });
    const store = createAccountsStore(dir, { vault });
    const alpha = store.syncActive({ email: 'alpha@example.com' }).activeId;
    vault.slots.set(key, 'beta-secret');
    store.syncActive({ email: 'beta@example.com' });
    const originalIndex = readFileSync(index, 'utf8');
    const failure = { status: 'error', exists: false, error: 'Credential Manager is locked' };
    vault.inspectSaved = () => failure;
    vault.saveActiveTo = () => ({ ok: false, error: failure.error });
    vault.removeSaved = () => ({ ok: false, error: failure.error });
    assert.equal(store.refreshCredentials().valid, 2);
    assert.throws(() => store.removeAccount(alpha), /is locked/);
    assert.equal(readFileSync(index, 'utf8'), originalIndex);
    vault.removeSaved = () => ({ ok: false, status: 'missing' });
    assert.equal(store.removeAccount(alpha).accounts.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('switchAccount records hashes before restore and rolls back when the index cannot commit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-accounts-switch-rollback-'));
  try {
    const key = 'gemini:antigravity';
    const index = join(dir, 'accounts.json');
    const heldIndex = join(dir, 'held-index.json');
    const vault = createFakeVault({ [key]: 'alpha-secret' });
    const store = createAccountsStore(dir, { vault });
    const alpha = store.syncActive({ email: 'alpha@example.com' }).activeId;
    vault.slots.set(key, 'beta-secret');
    const beta = store.syncActive({ email: 'beta@example.com' }).activeId;
    const restore = vault.restoreToActive.bind(vault);
    const calls = [];
    vault.restoreToActive = (id, options) => {
      calls.push([id, options.expectedHash]);
      if (id === alpha) {
        const state = JSON.parse(readFileSync(index, 'utf8'));
        assert.equal(state.activeId, beta);
        assert.deepEqual(state.pendingSwitch, {
          targetId: alpha, targetEmail: 'alpha@example.com', atMs: state.pendingSwitch.atMs,
          targetHash: vault.inspectSaved(alpha).hash, previousHash: vault.inspectSaved(beta).hash
        });
        renameSync(index, heldIndex);
        mkdirSync(index);
      } else {
        rmdirSync(index);
        renameSync(heldIndex, index);
      }
      return restore(id);
    };
    assert.throws(() => store.switchAccount(alpha), /rename/);
    assert.equal(vault.slots.get(key), 'beta-secret');
    assert.deepEqual(calls, [[alpha, vault.inspectSaved(alpha).hash], [beta, vault.inspectSaved(beta).hash]]);
    assert.equal(store.list().activeId, beta);
    assert.equal(JSON.parse(readFileSync(index, 'utf8')).pendingSwitch, null);
    assert.deepEqual(readdirSync(dir), ['accounts.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveModelQuotaGroup maps models to pools and quota tracker ignores upward bounce double-counting and reset jitter', () => {
  const now = 1_796_000_000_000;
  assert.equal(resolveModelQuotaGroup('Claude Opus 5.5'), 'claude');
  assert.equal(resolveModelQuotaGroup('Orchestrator (Gemini 4 Argon)', [{ displayName: 'Gemini 4 Argon' }]), 'argon');
  assert.equal(resolveModelQuotaGroup('Gemini 4 Argon', [{ displayName: 'Gemini Models' }]), 'gemini');

  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-bounce-'));
  try {
    const tracker = createQuotaTracker(dir);
    const reset = now + 5 * 3600_000;
    const rates = [{ model: 'gemini-4-neon', input: 2, output: 10, cache: 0.2 }];
    const mkReq = (id, ts) => ({ id, model: 'Gemini 4 Neon', timestampMs: ts, durationMs: 500, inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 });

    // Initial remote gap (0.80 with 0 local requests)
    tracker.observe([{ buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.80, resetTimeMs: reset }] }], [], rates, now, 'a@example.com');
    // Upward bounce 0.80 -> 0.82 must NOT create a higher checkpoint that inflates the next drop
    tracker.observe([{ buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.82, resetTimeMs: reset }] }], [], rates, now + 30_000, 'a@example.com');
    const reqs = [1, 2, 3].map(i => mkReq(`r${i}`, now + i * 20_000));
    const after = tracker.observe([{ buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.70, resetTimeMs: reset }] }], reqs, rates, now + 90_000, 'a@example.com');
    // True local delta from 0.80 -> 0.70 is 0.10 ($6 / 0.10 = $60), NOT 0.12 ($50)
    assert.ok(Math.abs(after.estimates[0].estimateUsd - 60) < 0.01, `Expected ~$60, got ${after.estimates[0].estimateUsd}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('OverviewQuotaBanner and Cost KPI render weekly USD estimates (remaining and full cap) without mixed-model Token estimates or middle dots', () => {
  const now = Date.now();
  const resetSec = Math.floor((now + 6 * 86400_000) / 1000);
  const partialUi = createPanelHarness(
    null,
    { multiAccount: false },
    {
      account: {
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.764 }, resetTime: { seconds: BigInt(Math.floor((now + 3600_000) / 1000)), nanos: 0 } },
              { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.8146 }, resetTime: { seconds: BigInt(resetSec), nanos: 0 } }
            ]
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [
              { bucketId: 'claude-5h', window: '5h', remaining: { case: 'remainingFraction', value: 1 }, resetTime: null },
              { bucketId: 'claude-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 1 }, resetTime: null }
            ]
          }
        ]
      },
      estimates: [
        // Different 5h cap ($25) vs weekly cap ($107.40) proves pool footer binds strictly to weekly bucket
        { bucketId: 'gemini-5h', estimateUsd: 25, remainingUsd: 19.1, estimateTokens: 45_000_000, observedCostUsd: 5.9, observedRequests: 40 },
        { bucketId: 'gemini-weekly', estimateUsd: 107.4, remainingUsd: 87.49, estimateTokens: 191_200_000, observedCostUsd: 19.91, observedRequests: 151 },
        { bucketId: 'claude-weekly', estimateUsd: null, remainingUsd: null, estimateTokens: null, observedCostUsd: 0, observedRequests: 0 }
      ],
      accountFetchedAt: now
    }
  );

  const ovPartial = partialUi.renderOverview({
    activeAccountEmail: 'alice@example.com',
    requests: [
      { id: 'g1', model: 'Gemini 4 Carbon (High)', timestampMs: now - 30_000, durationMs: 1000, inputTokens: 10_000, cacheReadTokens: 400_000, outputTokens: 2000, costUsd: 19.91, status: 'success', accountEmail: 'alice@example.com' }
    ]
  });

  const quotaHub = partialUi.find(ovPartial, 'agy-overview-quota-hub');
  const hubText = partialUi.collectText(quotaHub);
  assert.ok(!hubText.includes('\u00B7'), 'must never render middle dot separator');
  assert.ok(!hubText.includes('191.2M') && !hubText.includes('45M') && !hubText.includes('Token /'), 'must never show mixed-model Token quota estimates');
  assert.ok(hubText.includes('剩余约 $87.49') && hubText.includes('满额 $107.40'), `pool footer must show weekly USD, got: ${hubText}`);
  assert.ok(hubText.includes('本轮已用 $19.91'), 'pool header shows settled weekly spend');
  assert.ok(hubText.includes('本轮未消耗（满 1% 后推算）'), 'untouched 100% pool shows clear pending guidance');

  const headerTotal = partialUi.collectText(partialUi.find(ovPartial, 'agy-overview-weekly-usd-total'));
  assert.ok(headerTotal.includes('Gemini 周剩 $87.49 / 满 $107.40'), `got: ${headerTotal}`);

  const kpiWeekly = partialUi.collectText(partialUi.find(ovPartial, 'agy-overview-kpi-weekly-usd'));
  assert.ok(kpiWeekly.includes('Gemini 周剩 $87.49 / 满 $107.40'), `Cost KPI must display calibrated weekly USD, got: ${kpiWeekly}`);

  // When both pools are calibrated, header and Cost KPI keep Gemini and Claude/GPT strictly separate (never summed across pools)
  const fullUi = createPanelHarness(
    null,
    { multiAccount: false },
    {
      account: {
        groups: [
          { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.8146, resetTimeMs: resetSec * 1000 }] },
          { displayName: 'Claude and GPT models', buckets: [{ bucketId: 'claude-weekly', window: 'weekly', remainingFraction: 0.90, resetTimeMs: resetSec * 1000 }] }
        ]
      },
      estimates: [
        { bucketId: 'gemini-weekly', estimateUsd: 107.4, remainingUsd: 87.49, observedCostUsd: 19.91, observedRequests: 151, reservedFraction: 0.006, safetyCostUsd: 0.35, modelCaps: [{ model: 'Carbon', estimateUsd: 105 }, { model: 'Hydrogen', estimateUsd: 210 }] },
        { bucketId: 'claude-weekly', estimateUsd: 85, remainingUsd: 76.5, observedCostUsd: 8.5, observedRequests: 12 }
      ],
      accountFetchedAt: now
    }
  );
  const ovFull = fullUi.renderOverview({ activeAccountEmail: 'alice@example.com', requests: [] });
  const fullHeaderText = fullUi.collectText(fullUi.find(ovFull, 'agy-overview-weekly-usd-total'));
  assert.ok(fullHeaderText.includes('Gemini 周剩 $87.49 / 满 $107.40') && fullHeaderText.includes('Claude/GPT 周剩 $76.50 / 满 $85.00'), `got: ${fullHeaderText}`);
  assert.ok(!fullHeaderText.includes('$163.99') && !fullHeaderText.includes('$192.40') && !fullHeaderText.includes('\u00B7'), `must never sum across pools or render middle dot, got: ${fullHeaderText}`);
  const fullKpiText = fullUi.collectText(fullUi.find(ovFull, 'agy-overview-kpi-weekly-usd'));
  assert.ok(fullKpiText.includes('Gemini 周剩 $87.49 / 满 $107.40') && fullKpiText.includes('Claude/GPT 周剩 $76.50 / 满 $85.00'), `got: ${fullKpiText}`);
  assert.ok(!fullKpiText.includes('$163.99') && !fullKpiText.includes('$192.40'), `KPI must keep pools separate, got: ${fullKpiText}`);
});

test('quota tracker heals SSH 60s ping-pong timeline bursts, preserves clean segments across >64 checkpoints & overnight mixed gaps, and supports same-plan prior-cycle fallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-grill-'));
  try {
    const day0 = Date.parse('2026-12-03T08:00:00Z');
    const midCycleStart = Date.parse('2026-12-03T16:34:25Z');
    const midCycleReset = midCycleStart + 5 * 3600_000;
    const pingStart = Date.parse('2026-12-03T19:10:00Z');
    const rawTimeline = [{ email: 'other@example.com', sinceMs: day0 }];
    for (let i = 0; i < 30; i++) {
      rawTimeline.push({
        email: i % 2 === 0 ? 'ssh@example.com' : 'main@example.com',
        sinceMs: pingStart + i * 60_000
      });
    }
    rawTimeline.push({ email: 'main@example.com', sinceMs: pingStart + 31 * 60_000 });
    writeFileSync(join(dir, 'account-timeline.json'), JSON.stringify(rawTimeline, null, 2));
    writeFileSync(join(dir, 'quota-samples.json'), JSON.stringify([
      {
        id: 'other@example.com::gemini-5h',
        resetTimeMs: midCycleStart - 600_000,
        active: true,
        lastAt: midCycleStart - 1200_000,
        checkpoints: [
          { atMs: midCycleStart - 2400_000, fraction: 0.90, observedCost: 1, observedTokens: 100_000, observedRequests: 2 },
          { atMs: midCycleStart - 1200_000, fraction: 0.85, observedCost: 2, observedTokens: 200_000, observedRequests: 4 }
        ]
      },
      {
        id: 'main@example.com::gemini-5h',
        resetTimeMs: midCycleReset,
        active: true,
        lastAt: midCycleStart + 3600_000,
        checkpoints: [
          { atMs: midCycleStart + 30_000, fraction: 1, observedCost: 0, observedTokens: 0, observedRequests: 0 },
          { atMs: midCycleStart + 600_000, fraction: 0.98, observedCost: 4, observedTokens: 500_000, observedRequests: 10 },
          { atMs: midCycleStart + 3600_000, fraction: 0.94, observedCost: 12, observedTokens: 1_500_000, observedRequests: 30 }
        ]
      }
    ], null, 2));

    const tracker = createQuotaTracker(dir);
    // Ping-pong stripped and midCycleStart (16:34:25Z) restored to main@example.com!
    assert.equal(tracker.emailAt(midCycleStart + 120_000), 'main@example.com');
    assert.equal(tracker.emailAt(day0 + 60_000), 'other@example.com');
    assert.ok(tracker.timeline().length <= 4, `ping-pong burst should collapse, got ${tracker.timeline().length}`);

    // Clean-segment accumulator survives >64 checkpoints, mid-cycle prefix distortion, and a 12h overnight mixed-device drop
    const wkReset = Date.parse('2026-12-11T00:00:00Z');
    const wkStart = wkReset - 7 * 86400_000;
    const rates = [{ model: 'gemini-4-carbon', input: 4, cache: 0.2, output: 20 }];
    const reqs = [];
    // Prefix: 1 local request ($4) at start while remote burned 20% before tracking began -> distorted prefix ($4 / 20% = $20/wk)
    reqs.push({ id: 'p0', model: 'Gemini 4 Carbon', timestampMs: wkStart + 10_000, durationMs: 500, inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0, accountEmail: 'main@example.com' });
    let frac = 0.80;
    let curTs = wkStart + 3600_000;
    tracker.observe([{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: frac, resetTimeMs: wkReset }] }], reqs, rates, curTs, 'main@example.com', { planKey: 'g1-ultra-tier' });

    // Push 70 clean local steps: each step spends $0.80 (200K input) and drops 0.001 (0.1%) -> true cap = $800/wk
    for (let step = 1; step <= 70; step++) {
      curTs += 120_000;
      frac = Number((frac - 0.001).toFixed(6));
      reqs.push({ id: `s${step}`, model: 'Gemini 4 Carbon', timestampMs: curTs - 5000, durationMs: 500, inputTokens: 200_000, cacheReadTokens: 0, outputTokens: 0, accountEmail: 'main@example.com' });
      tracker.observe([{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: frac, resetTimeMs: wkReset }] }], reqs, rates, curTs, 'main@example.com', { planKey: 'g1-ultra-tier' });
    }
    // Overnight 12h sleep gap: remote burns 2% while local only runs 1 tiny request ($0.20 => $10/wk outlier rate < 25% of $800)
    curTs += 12 * 3600_000;
    frac = Number((frac - 0.02).toFixed(6));
    reqs.push({ id: 'overnight-1', model: 'Gemini 4 Carbon', timestampMs: curTs - 2000, durationMs: 500, inputTokens: 50_000, cacheReadTokens: 0, outputTokens: 0, accountEmail: 'main@example.com' });
    const afterOvernight = tracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: frac, resetTimeMs: wkReset }] }],
      reqs,
      rates,
      curTs,
      'main@example.com',
      { planKey: 'g1-ultra-tier' }
    ).estimates[0];
    assert.ok(Math.abs(afterOvernight.estimateUsd - 800) < 5, `Expected ~$800 clean cap, got ${afterOvernight.estimateUsd}`);
    assert.equal(afterOvernight.hadGap, true);
    assert.deepEqual(afterOvernight.modelMix, [{ model: 'Carbon', pct: 100 }]);

    // Next week resets to 100%: same planKey falls back to priorEstimateUsd (~$800), while changed planKey invalidates it
    const nextWkReset = wkReset + 7 * 86400_000;
    const samePlanReset = tracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 1, resetTimeMs: nextWkReset }] }],
      [],
      rates,
      wkReset + 60_000,
      'main@example.com',
      { planKey: 'g1-ultra-tier' }
    ).estimates[0];
    assert.equal(samePlanReset.estimateUsd, null);
    assert.ok(Math.abs(samePlanReset.priorEstimateUsd - 800) < 5);
    assert.equal(samePlanReset.confidence, 'prior');
    assert.deepEqual(samePlanReset.priorModelMix, [{ model: 'Carbon', pct: 100 }]);

    const uiPrior = createPanelHarness(null, { multiAccount: false }, {
      account: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 1, resetTimeMs: nextWkReset }] }] },
      estimates: [samePlanReset],
      accountFetchedAt: wkReset + 60_000
    });
    const priorHubText = uiPrior.collectText(uiPrior.find(uiPrior.renderOverview({ activeAccountEmail: 'main@example.com', requests: [] }), 'agy-overview-quota-hub'));
    assert.ok(priorHubText.includes('上轮参考') && priorHubText.includes('$800.00'), `Expected prior reference in UI, got: ${priorHubText}`);

    const changedPlanReset = tracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 1, resetTimeMs: nextWkReset }] }],
      [],
      rates,
      wkReset + 120_000,
      'main@example.com',
      { planKey: 'g1-ultra-lite-tier' }
    ).estimates[0];
    assert.equal(changedPlanReset.priorEstimateUsd, null);

    // Tier clues (g1-ultra-lite-tier / upgradeSubscriptionUri) persist through createAccountsStore
    const tierDir = mkdtempSync(join(tmpdir(), 'agy-tier-lite-'));
    try {
      const store = createAccountsStore(tierDir, { vault: createFakeVault({ 'gemini:antigravity': 'tok-lite' }), appStoragePath: join(tierDir, 'missing.json') });
      store.syncActive({
        email: 'lite@example.com',
        name: 'Lite User',
        tier: { id: 'g1-ultra-lite-tier', name: 'Google AI Ultra', upgradeSubscriptionUri: 'https://one.google.com/upgrade', upgradeSubscriptionText: 'Upgrade to a higher Google AI Ultra plan' }
      });
      const reloaded = createAccountsStore(tierDir, { vault: createFakeVault({ 'gemini:antigravity': 'tok-lite' }), appStoragePath: join(tierDir, 'missing.json') }).list();
      assert.equal(reloaded.accounts[0].tier.id, 'g1-ultra-lite-tier');
      assert.equal(reloaded.accounts[0].tier.upgradeSubscriptionUri, 'https://one.google.com/upgrade');
    } finally {
      rmSync(tierDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('low quota alerts fire once per window and reset cycle, skipping disabled buckets', () => {
  const now = Date.UTC(2026, 11, 9, 8);
  const groups = [
    { displayName: 'Gemini 4 Carbon', buckets: [{ bucketId: 'carbon-5h', window: '5h', remainingFraction: 0.05, resetTimeMs: now + 3600e3 }] },
    { displayName: 'Gemini Models', buckets: [
      { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.8, resetTimeMs: now + 3600e3 },
      { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.15, resetTimeMs: now + 86400e3 },
      { bucketId: 'gemini-off', window: '5h', remainingFraction: 0, resetTimeMs: now + 3600e3, disabled: true }
    ] }
  ];
  const seen = new Set();
  assert.deepEqual(lowQuotaAlerts(groups, 20, seen, now).map(a => [a.name, a.window, a.percent]), [['Carbon', '5h', 5], ['Gemini', 'weekly', 15]]);
  assert.deepEqual(lowQuotaAlerts(groups, 20, seen, now), [], 'same cycle stays quiet');
  groups[0].buckets[0].resetTimeMs = now + 5 * 3600e3;
  assert.equal(lowQuotaAlerts(groups, 20, seen, now).length, 1, 'a new reset cycle alerts again');
  assert.deepEqual(lowQuotaAlerts(groups, 0, new Set(), now), [], '0 turns alerts off');
});
