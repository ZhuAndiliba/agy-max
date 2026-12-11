import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { activateAntigravityApp, createBridgeServer, sendSystemNotification } from './bridge-server.mjs';

const MODULE_ID = 'pet-bot';
const DEFAULT_PET_NAME = '旺财';
const POLL_INTERVAL_MS = 5000;
const SHELL_AUTO_LAUNCH_DELAY_MS = 1800;
const SHELL_LAUNCH_COOLDOWN_MS = 10000;
const MAX_NOTIFICATIONS = 30;
const VALID_MOODS = new Set(['idle', 'working', 'thinking', 'waiting', 'alert', 'happy']);
const VALID_SEVERITIES = new Set(['info', 'success', 'warn', 'waiting', 'alert', 'error']);
const VALID_CASCADE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const WINDOWS_REPLACE_ERRORS = new Set(['EPERM', 'EACCES', 'EBUSY']);
const OFFICIAL_MODEL_ALIASES = new Set(['flash_lite', 'flash', 'pro']);
const REPLY_SUGGESTION_RE = /[ \t]*\[next-button:[^\]\r\n]*\]?/gi;

export function normalizeModelCatalog(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of rawList) {
    if (!entry) continue;
    const label = typeof entry === 'string'
      ? entry.trim()
      : String(entry.label || entry.displayName || entry.modelId || entry.id || '').trim();
    const modelId = typeof entry === 'string'
      ? entry.trim()
      : String(entry.modelId || entry.id || entry.label || entry.displayName || '').trim();
    const id = modelId || label;
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id, modelId: id, label: label || id });
  }
  return out;
}

export function stripReplySuggestions(raw) {
  const text = String(raw ?? '');
  if (!text) return '';
  return text
    .replace(/\r\n?/g, '\n')
    .replace(REPLY_SUGGESTION_RE, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTurnOutcomeFromTrajectory(traj, preStepCount = 0, { requireAdvance = false } = {}) {
  const msgs = Array.isArray(traj?.messages) ? traj.messages : [];
  const hasAnyAssistant = msgs.some(m => m?.role === 'assistant' && m?.text);
  const totalSteps = Number(traj?.totalSteps || 0);
  const advanced = totalSteps > preStepCount;
  const after = msgs.filter(m => Number(m?.stepIndex ?? -1) >= preStepCount);
  if (requireAdvance && !advanced && after.length === 0) {
    return {
      hasAnyAssistant,
      terminalReply: '',
      fallbackReply: '',
      lastError: '',
      latestAssistantHadToolCalls: false
    };
  }
  let lastUserIdx = -1;
  for (let i = after.length - 1; i >= 0; i--) {
    if (after[i]?.role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  const turnMsgs = lastUserIdx >= 0 ? after.slice(lastUserIdx + 1) : after;
  let trailing = [];
  let fallbackAssistant = '';
  let lastError = '';
  let latestAssistantHadToolCalls = false;
  for (const m of turnMsgs) {
    if (!m || !m.text) continue;
    const clean = String(m.text).trim();
    if (!clean) continue;
    if (m.role === 'assistant') {
      fallbackAssistant = clean;
      if (Number(m.toolCalls) > 0 && !m.notifyUser) {
        trailing = [];
        latestAssistantHadToolCalls = true;
      } else {
        trailing.push(clean);
        latestAssistantHadToolCalls = false;
      }
    } else if (m.role === 'error') {
      lastError = clean;
    }
  }
  const explicitTerminal = typeof traj?.terminalReply === 'string' ? traj.terminalReply.trim() : '';
  const explicitFinal = typeof traj?.finalReply === 'string' ? traj.finalReply.trim() : '';
  const terminalFromMsgs = trailing.join('\n\n').trim();
  const canUseExplicit = !requireAdvance || (advanced && (turnMsgs.length > 0 || msgs.length === 0));
  const terminalReply = (canUseExplicit ? explicitTerminal : '')
    || terminalFromMsgs
    || (canUseExplicit && !latestAssistantHadToolCalls && !turnMsgs.length ? explicitFinal : '');
  const fallbackReply = terminalReply || (canUseExplicit ? explicitFinal : '') || fallbackAssistant;
  return {
    hasAnyAssistant,
    terminalReply,
    fallbackReply,
    lastError,
    latestAssistantHadToolCalls
  };
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!filePath || !existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  if (!filePath) return;
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const text = `${JSON.stringify(data, null, 2)}\n`;
  try {
    writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    for (const delay of [0, 10, 25, 50]) {
      if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
      try {
        renameSync(tmp, filePath);
        return;
      } catch (err) {
        if (process.platform !== 'win32' || !WINDOWS_REPLACE_ERRORS.has(err?.code) || delay === 50) throw err;
      }
    }
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

function normalizeMood(value, fallback = 'idle') {
  const clean = String(value || '').trim().toLowerCase();
  return VALID_MOODS.has(clean) ? clean : fallback;
}

function toFolderUri(folderPath, { isRemote = false } = {}) {
  const raw = String(folderPath || '').trim();
  if (!raw) return '';
  if (/^file:\/\//i.test(raw)) return raw;
  if (isRemote) {
    const clean = raw.replace(/\\/g, '/');
    return `file://${clean.startsWith('/') ? clean : `/${clean}`}`;
  }
  return pathToFileURL(resolve(raw)).href;
}

function httpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function resolveDesktopShellBinary({ dataDir = '', platform = process.platform, envBin = process.env.AGY_PET_SHELL_BIN } = {}) {
  const custom = String(envBin || '').trim();
  if (custom && existsSync(custom)) return custom;
  if (!dataDir) return '';
  const candidates = platform === 'win32'
    ? [join(dataDir, 'bin', 'agy-pet-shell.exe')]
    : platform === 'darwin'
      ? [
          join(dataDir, 'bin', 'AgyPetShell.app', 'Contents', 'MacOS', 'agy-pet-shell'),
          join(dataDir, 'bin', 'agy-pet-shell')
        ]
      : [join(dataDir, 'bin', 'agy-pet-shell')];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return '';
}

function isPidAliveNode(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function readLiveShellPid(dataDir = '') {
  if (!dataDir) return 0;
  const pidPath = join(dataDir, 'pet-shell.pid');
  try {
    if (!existsSync(pidPath)) return 0;
    const raw = readFileSync(pidPath, 'utf8').trim();
    const pid = Number.parseInt(raw, 10);
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return 0;
    return isPidAliveNode(pid) ? pid : 0;
  } catch {
    return 0;
  }
}

function defaultLaunchDesktopShell({ binPath, bridgeInfoPath = '', parentPid = process.pid } = {}) {
  if (!binPath || !existsSync(binPath)) {
    return { ok: false, launched: false, reason: 'not_found' };
  }
  const args = [];
  if (bridgeInfoPath) args.push('--bridge-file', bridgeInfoPath);
  if (Number.isInteger(parentPid) && parentPid > 0) args.push('--parent-pid', String(parentPid));
  const child = spawn(binPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.on('error', () => {});
  child.unref();
  return { ok: true, launched: true, pid: child.pid || 0, binPath };
}

async function loadDefaultCoreDeps(ctx) {
  const [workspaceInit, pacerMod, petSettings] = await Promise.all([
    import('./workspace-init.mjs'),
    import('./pacer.mjs'),
    import('./settings.mjs')
  ]);
  let openLocalFile = null;
  if (ctx?.pluginRoot) {
    try {
      const launcher = await import(pathToFileURL(join(ctx.pluginRoot, 'lib', 'launcher.mjs')).href);
      if (typeof launcher.openLocalFile === 'function') openLocalFile = launcher.openLocalFile;
    } catch {}
  }
  return {
    workspaceInit,
    pacerMod,
    petSettings,
    createBridgeServer,
    sendSystemNotification,
    activateAntigravityApp,
    openLocalFile
  };
}

export async function createPetBotController({ bus, ctx = {}, deps = null, pollIntervalMs = POLL_INTERVAL_MS } = {}) {
  const resolvedDeps = deps || await loadDefaultCoreDeps(ctx);
  const {
    workspaceInit,
    pacerMod,
    petSettings,
    createBridgeServer: startBridgeFn = createBridgeServer,
    sendSystemNotification: sendSysNotifyFn = sendSystemNotification,
    activateAntigravityApp: activateAppFn = activateAntigravityApp,
    openLocalFile: openLocalFileFn = null,
    launchDesktopShell: launchDesktopShellFn = defaultLaunchDesktopShell
  } = resolvedDeps;

  const PET_DEFAULTS = petSettings?.PET_BOT_DEFAULTS || {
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
  };
  const PET_KEYS = new Set(
    Array.isArray(petSettings?.PET_BOT_KEYS) ? petSettings.PET_BOT_KEYS : Object.keys(PET_DEFAULTS)
  );

  const dataDir = typeof ctx.dataDir === 'string' && ctx.dataDir ? ctx.dataDir : '';
  const bridgeInfoPath = dataDir ? join(dataDir, 'pet-bridge.json') : '';
  const stateFilePath = dataDir ? join(dataDir, 'pet-state.json') : '';
  const uiDir = ctx.petUiDir || '';
  const platform = ctx.platform || process.platform;

  function resolveHostConfigPath() {
    if (typeof ctx.hostConfigPath === 'string' && ctx.hostConfigPath.trim()) {
      return resolve(ctx.hostConfigPath.trim());
    }
    const homeDir = typeof ctx.home === 'string' && ctx.home.trim() ? resolve(ctx.home.trim()) : '';
    if (!homeDir) return '';
    return join(homeDir, '.gemini', 'config', 'config.json');
  }

  function assertSafeHostConfigTarget(configPath) {
    const configDir = dirname(configPath);
    const geminiDir = dirname(configDir);
    for (const p of [geminiDir, configDir, configPath]) {
      const st = lstatSync(p, { throwIfNoEntry: false });
      if (st?.isSymbolicLink()) {
        throw httpError('拒绝通过符号链接访问 Antigravity 配置文件', 400);
      }
    }
  }

  function readNativeAgentNotifyState() {
    const configPath = resolveHostConfigPath();
    if (!configPath) return { available: false, enabled: true, configPath: '' };
    try {
      assertSafeHostConfigTarget(configPath);
      if (!existsSync(configPath)) return { available: true, enabled: true, configPath };
      const raw = JSON.parse(readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { available: false, enabled: true, configPath };
      }
      const userSettings = raw.userSettings && typeof raw.userSettings === 'object' && !Array.isArray(raw.userSettings)
        ? raw.userSettings
        : {};
      return {
        available: true,
        enabled: userSettings.enableNotificationsForSpecialEvents !== false,
        configPath
      };
    } catch {
      return { available: false, enabled: true, configPath };
    }
  }

  function setNativeAgentNotifyEnabled(enabled) {
    const configPath = resolveHostConfigPath();
    if (!configPath) throw httpError('未找到 Antigravity 配置文件路径', 503);
    assertSafeHostConfigTarget(configPath);
    let config = {};
    if (existsSync(configPath)) {
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
      } catch {
        throw httpError('Antigravity 配置文件 JSON 解析失败', 500);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw httpError('Antigravity 配置文件格式无效', 500);
      }
      config = parsed;
    }
    const prevUserSettings = config.userSettings && typeof config.userSettings === 'object' && !Array.isArray(config.userSettings)
      ? config.userSettings
      : {};
    const nextEnabled = Boolean(enabled);
    const nextConfig = {
      ...config,
      userSettings: {
        ...prevUserSettings,
        enableNotificationsForSpecialEvents: nextEnabled
      }
    };
    writeJsonAtomic(configPath, nextConfig);
    broadcast('state', buildStatePayload());
    return {
      ok: true,
      available: true,
      enabled: nextEnabled,
      nativeAgentNotifyEnabled: nextEnabled,
      nativeAgentNotifyAvailable: true,
      configPath
    };
  }

  let bridge = null;
  let startingPromise = null;
  let pollTimer = null;
  let emoteResetTimer = null;
  let shellLaunchTimer = null;
  let lastShellLaunchAt = 0;
  let polling = false;
  let disposed = false;
  const shellLaunchDelayMs = Number.isFinite(ctx.shellLaunchDelayMs) ? Math.max(0, Number(ctx.shellLaunchDelayMs)) : SHELL_AUTO_LAUNCH_DELAY_MS;

  const persisted = readJsonSafe(stateFilePath, {});
  const petState = {
    name: DEFAULT_PET_NAME,
    visible: true,
    mood: 'idle',
    anim: 'idle',
    bubble: '',
    busy: false,
    workspaceDir: '',
    petCascadeId: typeof persisted?.petCascadeId === 'string' ? persisted.petCascadeId : '',
    petProjectId: typeof persisted?.petProjectId === 'string' ? persisted.petProjectId : '',
    petCascadeModel: typeof persisted?.petCascadeModel === 'string' ? persisted.petCascadeModel : '',
    petActiveModel: typeof persisted?.petActiveModel === 'string' ? persisted.petActiveModel : '',
    persistedWorkspaceDir: typeof persisted?.workspaceDir === 'string' ? persisted.workspaceDir : '',
    emoteUntilMs: 0,
    recentHappyUntilMs: 0,
    lastReplySig: ''
  };

  let watchRules = [];
  let lastNotifyModeBeforeMute = 'card';
  let availableModels = [];
  const notifications = [];
  const prevConvStatus = new Map();
  let lastWindowsSnapshot = {
    ok: true,
    updatedAt: 0,
    windows: [],
    availableHosts: [],
    summary: { totalWindows: 0, openWindows: 0, running: 0, waiting: 0, unread: 0, failed: 0 }
  };
  let lastWindowsSig = '';

  function getSettings() {
    const raw = ctx.settings?.get?.() || {};
    const out = {};
    for (const key of PET_KEYS) {
      out[key] = Object.hasOwn(raw, key) ? raw[key] : PET_DEFAULTS[key];
    }
    return out;
  }

  function persistPetState() {
    if (!stateFilePath) return;
    try {
      writeJsonAtomic(stateFilePath, {
        petCascadeId: petState.petCascadeId || '',
        petProjectId: petState.petProjectId || '',
        petCascadeModel: petState.petCascadeModel || '',
        petActiveModel: petState.petActiveModel || '',
        workspaceDir: petState.workspaceDir || '',
        updatedAt: new Date().toISOString()
      });
    } catch {}
  }

  function normalizePetScale(value, fallback = 1) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.max(0.6, Math.min(1.4, n)) * 100) / 100;
  }

  const initialSettings = getSettings();
  let lastConfiguredModel = String(initialSettings.petModel || 'flash').trim();
  let lastConfiguredScale = normalizePetScale(initialSettings.petScale, 1);
  petState.visible = initialSettings.petVisible !== false;
  if (initialSettings.petNotifyMode && initialSettings.petNotifyMode !== 'off') {
    lastNotifyModeBeforeMute = initialSettings.petNotifyMode;
  }

  function resolveModelForApi(rawModel) {
    const clean = String(rawModel || '').trim();
    if (!clean || clean.toLowerCase() === 'auto') return '';
    const lower = clean.toLowerCase();
    if (OFFICIAL_MODEL_ALIASES.has(lower)) return lower;
    const exact = availableModels.find(m =>
      m.modelId.toLowerCase() === lower || m.label.toLowerCase() === lower
    );
    if (exact) return exact.modelId || exact.label;
    return clean;
  }

  async function refreshAvailableModels({ force = false } = {}) {
    if (!force && availableModels.length > 0) return availableModels;
    const localWin = findOpenWindow({ host: '' });
    if (!localWin || typeof ctx.hubWindows?.evalIn !== 'function') return availableModels;
    try {
      const capModels = await ctx.hubWindows.evalIn(
        localWin.targetId,
        'globalThis.__agyNativeAdapter?.capabilities?.()?.models || globalThis.__agyNativeAdapter?.petListConversations?.()?.models || []',
        { timeout: 1200 }
      ).catch(() => null);
      const normalized = normalizeModelCatalog(capModels);
      if (normalized.length > 0) availableModels = normalized;
    } catch {}
    return availableModels;
  }

  const pacer = pacerMod.createBotPacer({
    gatherMs: 90000,
    maxPerDay: Number(initialSettings.petMaxProactivePerDay ?? 8),
    quietFrom: initialSettings.petQuietFrom || '23:00',
    quietTo: initialSettings.petQuietTo || '08:00',
    ...(ctx.clock ? { clock: ctx.clock } : {})
  });

  function resolveWorkspaceDir() {
    const settings = getSettings();
    const dir = workspaceInit.resolvePetWorkspaceDir(dataDir, settings.petWorkspaceDir || '');
    petState.workspaceDir = dir;
    if (petState.persistedWorkspaceDir && petState.persistedWorkspaceDir !== dir) {
      petState.petCascadeId = '';
      petState.petProjectId = '';
      petState.petCascadeModel = '';
      petState.petActiveModel = '';
      petState.persistedWorkspaceDir = dir;
      persistPetState();
    }
    return dir;
  }

  function syncWorkspace() {
    const workspaceDir = resolveWorkspaceDir();
    const initRes = workspaceInit.ensurePetWorkspace({
      workspaceDir,
      pluginRoot: ctx.pluginRoot || '',
      dataDir,
      bridgeInfoPath,
      petName: petState.name
    });
    const profile = workspaceInit.readPetProfile(workspaceDir) || {};
    if (typeof profile.name === 'string' && profile.name.trim()) {
      petState.name = profile.name.trim();
    }
    watchRules = pacerMod.parseWatchRules(profile.watch || '');
    const s = getSettings();
    pacer.updateConfig?.({
      maxPerDay: Number(s.petMaxProactivePerDay ?? 8),
      quietFrom: s.petQuietFrom || '23:00',
      quietTo: s.petQuietTo || '08:00'
    });
    return { ...initRes, workspaceDir, profile };
  }

  function broadcast(eventName, data) {
    bridge?.broadcast?.(eventName, data);
  }

  function readProfileSafe() {
    const dir = resolveWorkspaceDir();
    try {
      return workspaceInit.readPetProfile(dir) || {};
    } catch {
      return {};
    }
  }

  function readChatSafe(limit = 50) {
    const dir = resolveWorkspaceDir();
    try {
      const list = workspaceInit.readPetChat(dir, limit);
      if (!Array.isArray(list)) return [];
      return list.map(entry => {
        if (!entry || typeof entry !== 'object' || entry.role === 'user') return entry;
        return { ...entry, text: stripReplySuggestions(entry.text ?? entry.content ?? '') };
      }).filter(entry => entry && String(entry.text ?? '').trim());
    } catch {
      return [];
    }
  }

  function buildStatePayload() {
    const settings = getSettings();
    const workspaceDir = resolveWorkspaceDir();
    const profile = readProfileSafe();
    const nativeNotify = readNativeAgentNotifyState();
    const laterItems = Array.isArray(profile.laterItems)
      ? profile.laterItems
      : (typeof workspaceInit.listLaterItems === 'function' ? (() => { try { return workspaceInit.listLaterItems(workspaceDir); } catch { return []; } })() : []);
    return {
      ok: true,
      pet: {
        name: profile.name || petState.name,
        visible: Boolean(petState.visible),
        scale: normalizePetScale(settings.petScale, 1),
        mood: petState.mood,
        anim: petState.anim,
        bubble: petState.bubble,
        busy: Boolean(petState.busy),
        shellConnected: Boolean(bridge?.isShellConnected?.()),
        nativeAgentNotifyEnabled: nativeNotify.enabled,
        nativeAgentNotifyAvailable: nativeNotify.available,
        model: settings.petModel || 'flash',
        activeModel: petState.petActiveModel || petState.petCascadeModel || '',
        models: availableModels,
        workspaceDir,
        petCascadeId: petState.petCascadeId || '',
        petProjectId: petState.petProjectId || '',
        settings,
        memory: typeof profile.memory === 'string' ? profile.memory : '',
        later: typeof profile.later === 'string' ? profile.later : '',
        laterItems,
        profile
      },
      windows: lastWindowsSnapshot.windows,
      availableHosts: lastWindowsSnapshot.availableHosts,
      windowSummary: lastWindowsSnapshot.summary,
      notifications: notifications.filter(entry => !entry.dismissed),
      chat: readChatSafe(50)
    };
  }

  function setEmote({ mood, anim, bubble = '', durationMs = 0 } = {}, { broadcastState = true } = {}) {
    const nextMood = normalizeMood(mood || anim, petState.mood);
    const nextAnim = normalizeMood(anim || mood, nextMood);
    const nextBubble = typeof bubble === 'string' ? bubble.trim().slice(0, 240) : '';
    petState.mood = nextMood;
    petState.anim = nextAnim;
    petState.bubble = nextBubble;
    if (emoteResetTimer) {
      clearTimeout(emoteResetTimer);
      emoteResetTimer = null;
    }
    const dur = Math.max(0, Math.min(60000, Number(durationMs) || 0));
    petState.emoteUntilMs = dur > 0 ? Date.now() + dur : 0;
    const payload = {
      ok: true,
      mood: petState.mood,
      anim: petState.anim,
      bubble: petState.bubble,
      durationMs: dur,
      ts: Date.now()
    };
    broadcast('emote', payload);
    if (broadcastState) broadcast('state', buildStatePayload());
    if (dur > 0) {
      emoteResetTimer = setTimeout(() => {
        emoteResetTimer = null;
        petState.emoteUntilMs = 0;
        petState.bubble = '';
        recomputeAutoMood();
      }, dur);
      emoteResetTimer.unref?.();
    }
    return payload;
  }

  function recomputeAutoMood() {
    const now = Date.now();
    if (petState.emoteUntilMs > now) return;
    let nextMood = 'idle';
    if (petState.busy) nextMood = 'thinking';
    else if (lastWindowsSnapshot.summary.failed > 0) nextMood = 'alert';
    else if (lastWindowsSnapshot.summary.waiting > 0) nextMood = 'waiting';
    else if (lastWindowsSnapshot.summary.running > 0) nextMood = 'working';
    else if (petState.recentHappyUntilMs > now) nextMood = 'happy';
    if (petState.mood !== nextMood || petState.anim !== nextMood) {
      petState.mood = nextMood;
      petState.anim = nextMood;
      broadcast('emote', { mood: nextMood, anim: nextMood, bubble: petState.bubble, ts: now });
      broadcast('state', buildStatePayload());
    }
  }

  async function pushNotification(payload = {}) {
    const settings = getSettings();
    const mode = settings.petNotifyMode || 'card';
    const force = payload.force === true;
    const title = String(payload.title || petState.name || DEFAULT_PET_NAME).trim().slice(0, 120);
    const body = String(payload.body || '').trim().slice(0, 500);
    if (!title && !body) throw httpError('通知内容不能为空', 400);

    const rawSev = String(payload.severity || '').trim().toLowerCase();
    const severity = rawSev === 'warning' ? 'warn' : (VALID_SEVERITIES.has(rawSev) ? rawSev : 'info');
    const defaultMood = (severity === 'error' || severity === 'alert')
      ? 'alert'
      : (severity === 'warn' || severity === 'waiting')
        ? 'waiting'
        : 'happy';

    const entry = {
      id: randomUUID(),
      title,
      body,
      host: typeof payload.host === 'string' ? payload.host.trim() : '',
      targetId: typeof payload.targetId === 'string' ? payload.targetId.trim() : '',
      cascadeId: typeof payload.cascadeId === 'string' ? payload.cascadeId.trim() : '',
      severity,
      actions: Array.isArray(payload.actions) ? payload.actions.slice(0, 4) : [],
      mood: normalizeMood(payload.mood || defaultMood, petState.mood),
      dismissed: false,
      ts: Date.now()
    };

    if (mode === 'off' && !force) {
      return { ok: true, muted: true, notification: entry };
    }

    notifications.unshift(entry);
    if (notifications.length > MAX_NOTIFICATIONS) notifications.length = MAX_NOTIFICATIONS;

    let systemResult = null;
    if (mode === 'system') {
      systemResult = await sendSysNotifyFn({ title: entry.title, body: entry.body }, { platform });
    }
    broadcast('notify', entry);
    broadcast('state', buildStatePayload());
    return {
      ok: true,
      mode,
      notification: entry,
      ...(systemResult ? { system: systemResult } : {})
    };
  }

  function updateVisibility(visible) {
    const next = Boolean(visible);
    petState.visible = next;
    try {
      if (ctx.settings?.set) ctx.settings.set({ petVisible: next });
    } catch {}
    broadcast('command', { action: next ? 'show_pet' : 'hide_pet', visible: next, ts: Date.now() });
    broadcast('state', buildStatePayload());
    return { ok: true, visible: next };
  }

  function requireAllOps(actionName) {
    const settings = getSettings();
    if (settings.petAllowAllOps === false) {
      throw httpError(`跨窗口操作 (${actionName}) 已关闭，请在设置中开启「允许宠物执行跨窗口操作」`, 403);
    }
  }

  async function fetchSshTabsSnapshot() {
    if (!bus?.canHandleRpc?.('sshTabs.list')) return null;
    try {
      const res = await bus.dispatchRpc('sshTabs.list', { method: 'sshTabs.list' }, {
        resolveHost: async () => '',
        sshKind: '',
        clientId: ''
      });
      return res?.handled ? res.reply : null;
    } catch {
      return null;
    }
  }

  async function fetchLocalPriorityFallback(sshHost = '') {
    if (!bus?.canHandleRpc?.('priority.get')) return null;
    try {
      const res = await bus.dispatchRpc('priority.get', { method: 'priority.get' }, {
        resolveHost: async () => sshHost,
        sshKind: sshHost ? 'ssh' : ''
      });
      return res?.handled ? res.reply : null;
    } catch {
      return null;
    }
  }

  function classifyHostKind(host, sshKind, metaMap) {
    if (!host && sshKind !== 'ssh') return 'local';
    const meta = metaMap.get(host);
    if (meta?.colab || meta?.source === 'colab') return 'colab';
    if (meta?.wsl || meta?.source === 'wsl') return 'wsl';
    return 'ssh';
  }

  async function refreshWindows({ emitChanges = true } = {}) {
    const rawLiveWins = typeof ctx.hubWindows?.list === 'function' ? ctx.hubWindows.list() : [];
    const liveWins = rawLiveWins.filter(w => w && w.targetId && w.open !== false && w.connected !== false);
    const sshSnap = await fetchSshTabsSnapshot();
    const metaByHost = new Map();
    for (const item of Array.isArray(sshSnap?.availableHosts) ? sshSnap.availableHosts : []) {
      if (item?.host) metaByHost.set(item.host, item);
    }
    for (const tab of Array.isArray(sshSnap?.tabs) ? sshSnap.tabs : []) {
      if (tab?.host) metaByHost.set(tab.host, { ...(metaByHost.get(tab.host) || {}), ...tab });
    }

    const queried = await Promise.all(liveWins.map(async win => {
      const host = typeof win.sshHost === 'string' ? win.sshHost.trim() : '';
      const kind = classifyHostKind(host, win.sshKind || '', metaByHost);
      let convData = null;
      if (typeof ctx.hubWindows?.evalIn === 'function') {
        convData = await ctx.hubWindows.evalIn(
          win.targetId,
          'globalThis.__agyNativeAdapter?.petListConversations?.()',
          { timeout: 1200 }
        ).catch(() => null);
      }
      if (!convData || !Array.isArray(convData.conversations)) {
        const prio = await fetchLocalPriorityFallback(host);
        const entries = Array.isArray(prio?.entries) ? prio.entries : [];
        convData = {
          activeCascadeId: '',
          conversations: entries.map(e => ({
            id: e.id || e.cascadeId || '',
            cascadeId: e.id || e.cascadeId || '',
            title: e.title || '',
            projectId: e.projectId || '',
            projectName: e.projectName || '',
            workspaceUri: '',
            status: e.running ? 'running' : e.unread ? 'unread' : 'idle',
            running: Boolean(e.running),
            waiting: false,
            unread: Boolean(e.unread),
            failed: false,
            idle: !e.running,
            updatedAtMs: Number(e.updatedAtMs) || 0
          })).filter(c => c.id),
          projects: [],
          counts: null,
          email: ''
        };
      }
      const normalizedModels = normalizeModelCatalog(convData?.models);
      if (normalizedModels.length > 0 && (!host || availableModels.length === 0)) {
        availableModels = normalizedModels;
      }
      const conversations = convData.conversations.map(c => ({
        ...c,
        id: c.id || c.cascadeId,
        cascadeId: c.cascadeId || c.id,
        host,
        targetId: win.targetId
      }));
      const counts = convData.counts || {
        total: conversations.length,
        running: conversations.filter(c => c.running).length,
        waiting: conversations.filter(c => c.waiting).length,
        unread: conversations.filter(c => c.unread).length,
        failed: conversations.filter(c => c.failed).length,
        idle: conversations.filter(c => c.idle).length
      };
      return {
        targetId: win.targetId,
        host,
        title: host || '本机',
        label: host || '本机',
        kind,
        open: true,
        connected: true,
        email: convData.email || metaByHost.get(host)?.email || '',
        activeCascadeId: convData.activeCascadeId || '',
        counts,
        projects: Array.isArray(convData.projects) ? convData.projects : [],
        conversations
      };
    }));

    const availableHosts = [];
    const seenHosts = new Set();
    for (const win of queried) {
      if (!win.host || seenHosts.has(win.host)) continue;
      seenHosts.add(win.host);
      const meta = metaByHost.get(win.host) || {};
      availableHosts.push({
        host: win.host,
        title: win.host,
        label: win.host,
        kind: win.kind,
        detail: meta.detail || '',
        open: true,
        connected: true,
        pinned: Boolean(meta.pinned),
        ...(meta.colab ? { colab: meta.colab } : {}),
        ...(meta.wsl ? { wsl: meta.wsl } : {})
      });
    }

    const summary = {
      totalWindows: queried.length,
      openWindows: queried.length,
      running: 0,
      waiting: 0,
      unread: 0,
      failed: 0
    };
    for (const w of queried) {
      summary.running += Number(w.counts?.running) || 0;
      summary.waiting += Number(w.counts?.waiting) || 0;
      summary.unread += Number(w.counts?.unread) || 0;
      summary.failed += Number(w.counts?.failed) || 0;
    }

    const snapshot = {
      ok: true,
      updatedAt: Date.now(),
      windows: queried,
      availableHosts,
      summary
    };

    const sig = JSON.stringify({
      summary,
      windows: queried.map(w => ({
        targetId: w.targetId,
        host: w.host,
        open: w.open,
        c: w.conversations.map(c => [c.id, c.status, c.title])
      }))
    });

    lastWindowsSnapshot = snapshot;
    if (emitChanges) {
      await processWindowTransitions(queried);
      recomputeAutoMood();
      if (sig !== lastWindowsSig) {
        lastWindowsSig = sig;
        broadcast('windows', snapshot);
      }
    }
    return snapshot;
  }

  async function processWindowTransitions(windows) {
    const now = Date.now();
    const seenKeys = new Set();
    let hadCompletion = false;

    for (const win of windows) {
      if (!win.open) continue;
      for (const conv of win.conversations || []) {
        const cid = conv.cascadeId || conv.id;
        if (!cid || cid === petState.petCascadeId) continue;
        const key = `${win.host || 'local'}:${cid}`;
        seenKeys.add(key);
        const prev = prevConvStatus.get(key);
        const curStatus = conv.status || 'idle';
        prevConvStatus.set(key, {
          status: curStatus,
          title: conv.title || '',
          projectName: conv.projectName || '',
          host: win.host || '',
          targetId: win.targetId,
          cascadeId: cid
        });
        if (!prev || prev.status === curStatus) continue;

        let eventType = '';
        const benignCancel = /context canceled by user|USER_CANCELED|cancel(?:ed|led) by user/i.test(String(conv.error || ''));
        if (curStatus === 'waiting') eventType = 'waiting';
        else if (curStatus === 'failed' && !benignCancel) eventType = 'failed';
        else if (curStatus === 'running') eventType = 'running';
        else if ((prev.status === 'running' || prev.status === 'waiting') && (curStatus === 'unread' || curStatus === 'idle')) {
          eventType = 'done';
          hadCompletion = true;
        }
        if (!eventType) continue;

        const event = {
          type: eventType,
          status: eventType,
          host: win.host || 'local',
          rawHost: win.host || '',
          targetId: win.targetId,
          project: conv.projectName || '',
          chat: cid,
          cascadeId: cid,
          title: conv.title || cid.slice(0, 8),
          error: conv.error || '',
          ts: now
        };

        const matched = watchRules.length ? pacerMod.matchWatchRule(watchRules, event) : null;
        const action = matched?.action || (eventType === 'waiting' || eventType === 'failed' ? 'notify' : 'ignore');
        if (action === 'ignore') continue;

        if (action === 'notify') {
          if (pacer.canProactive(now)) {
            pacer.recordProactive(now);
            const hostLabel = event.rawHost || '本机';
            const severity = eventType === 'failed' ? 'error' : eventType === 'waiting' ? 'warn' : 'success';
            const titleText = eventType === 'waiting'
              ? `[${hostLabel}] 等待确认: ${event.title}`
              : eventType === 'failed'
                ? `[${hostLabel}] 跑出错啦: ${event.title}`
                : `[${hostLabel}] 做好啦: ${event.title}`;
            const statusHint = eventType === 'waiting'
              ? '卡在等你拍板了，快瞅一眼'
              : eventType === 'failed'
                ? '运行出错了，需要看看'
                : '刚有新进展';
            const bodyText = event.error || (event.project ? `项目 ${event.project} 这边${statusHint}` : `这个会话${statusHint}`);
            await pushNotification({
              title: titleText,
              body: bodyText,
              host: event.rawHost,
              targetId: event.targetId,
              cascadeId: event.cascadeId,
              severity
            }).catch(() => {});
          }
        } else if (action === 'tell') {
          pacer.push(event);
        }
      }
    }

    for (const key of [...prevConvStatus.keys()]) {
      if (!seenKeys.has(key)) prevConvStatus.delete(key);
    }

    if (hadCompletion) {
      petState.recentHappyUntilMs = now + 15000;
    }

    const dueEvents = pacer.flushDue(now);
    if (Array.isArray(dueEvents) && dueEvents.length > 0 && pacer.canProactive(now)) {
      pacer.recordProactive(now);
      const summaryLines = dueEvents.slice(0, 4).map(ev => `[${ev.rawHost || ev.host || '本机'}] ${ev.title || ev.cascadeId}: ${ev.type}`);
      const first = dueEvents[0];
      await pushNotification({
        title: dueEvents.length === 1 ? `会话动态: ${first.title || first.cascadeId}` : `${dueEvents.length} 条会话动态汇总`,
        body: summaryLines.join(' | '),
        host: first.rawHost || '',
        targetId: first.targetId || '',
        cascadeId: first.cascadeId || '',
        severity: dueEvents.some(e => e.type === 'failed') ? 'error' : dueEvents.some(e => e.type === 'waiting') ? 'warn' : 'info'
      }).catch(() => {});
    }
  }

  function findOpenWindow({ host = '', targetId = '', cascadeId = '' } = {}) {
    const rawLiveWins = typeof ctx.hubWindows?.list === 'function' ? ctx.hubWindows.list() : [];
    const liveWins = rawLiveWins.filter(w => w && w.targetId && w.open !== false && w.connected !== false);
    if (targetId) {
      const exact = liveWins.find(w => w.targetId === targetId);
      if (exact) return exact;
      if (!host && !cascadeId) return null;
    }
    const cleanHost = typeof host === 'string' ? host.trim() : '';
    if (cleanHost && cleanHost !== 'local') {
      const byHost = liveWins.find(w => w.sshHost === cleanHost);
      if (byHost) return byHost;
      return null;
    }
    if (cascadeId && !cleanHost) {
      const ownerWin = lastWindowsSnapshot.windows.find(w =>
        w.open && Array.isArray(w.conversations) && w.conversations.some(c => (c.cascadeId || c.id) === cascadeId)
      );
      if (ownerWin) {
        const liveMatch = liveWins.find(w => w.targetId === ownerWin.targetId);
        if (liveMatch) return liveMatch;
      }
    }
    if (cleanHost === 'local') {
      return liveWins.find(w => !w.sshHost && w.sshKind !== 'ssh') || null;
    }
    return liveWins.find(w => !w.sshHost && w.sshKind !== 'ssh') || liveWins[0] || null;
  }

  async function ensureTargetWindow({ host = '', targetId = '', cascadeId = '' } = {}) {
    const win = findOpenWindow({ host, targetId, cascadeId });
    const cleanHost = typeof host === 'string' ? host.trim() : '';
    if (!win) {
      throw httpError(cleanHost && cleanHost !== 'local' ? `目标窗口 ${cleanHost} 未连接` : '未找到已连接的 Antigravity 窗口', 503);
    }
    return win;
  }

  async function focusWindow({ host = '', targetId = '', cascadeId = '' } = {}) {
    const cleanHost = typeof host === 'string' ? host.trim() : '';
    const win = await ensureTargetWindow({ host: cleanHost, targetId, cascadeId });
    if (typeof ctx.hubWindows?.cdpSend === 'function') {
      await ctx.hubWindows.cdpSend(win.targetId, 'Page.bringToFront').catch(() => {});
    }
    if (platform === 'darwin') {
      await activateAppFn({ platform }).catch(() => {});
    }
    let activatedCascade = false;
    const cleanCid = typeof cascadeId === 'string' ? cascadeId.trim() : '';
    if (cleanCid && VALID_CASCADE_RE.test(cleanCid) && typeof ctx.hubWindows?.evalIn === 'function') {
      activatedCascade = Boolean(await ctx.hubWindows.evalIn(
        win.targetId,
        `Boolean(globalThis.__agyNativeAdapter?.activateConversationPane?.(${JSON.stringify(cleanCid)}))`,
        { timeout: 3000 }
      ).catch(() => false));
    }
    return {
      ok: true,
      targetId: win.targetId,
      host: win.sshHost || '',
      cascadeId: cleanCid,
      activatedCascade
    };
  }

  async function createProject({ id = '', name = '', folderPath = '', folderUri = '', host = '', targetId = '', internal = false } = {}) {
    if (!internal) requireAllOps('projects.create');
    const cleanHost = typeof host === 'string' ? host.trim() : '';
    const win = await ensureTargetWindow({ host: cleanHost, targetId });
    const isRemote = Boolean(win.sshHost || win.sshKind === 'ssh');
    const cleanPath = String(folderPath || '').trim();
    if (cleanPath.includes('\0')) throw httpError('项目路径无效', 400);
    if (!isRemote && cleanPath && !/^file:\/\//i.test(cleanPath) && isAbsolute(cleanPath)) {
      try { mkdirSync(cleanPath, { recursive: true }); } catch {}
    }
    const uri = String(folderUri || '').trim() || toFolderUri(cleanPath, { isRemote });
    if (!uri) throw httpError('缺少 folderPath 或 folderUri', 400);
    const cleanId = String(id || '').trim();
    const payload = { ...(cleanId ? { id: cleanId } : {}), name: String(name || '').trim(), folderUri: uri, navigate: false };
    const result = await ctx.hubWindows.evalIn(
      win.targetId,
      `globalThis.__agyNativeAdapter?.petCreateProject?.(${JSON.stringify(payload)})`,
      { timeout: 10000 }
    );
    if (!result?.ok) throw httpError(result?.error || '创建项目失败', 500);
    return { ...result, host: win.sshHost || '', targetId: win.targetId };
  }

  async function createConversation({ projectId = '', folderPath = '', folderUri = '', host = '', targetId = '', title = '', model = '', prompt = '', tags = [], internal = false } = {}) {
    if (!internal) requireAllOps('conversations.create');
    const cleanHost = typeof host === 'string' ? host.trim() : '';
    const win = await ensureTargetWindow({ host: cleanHost, targetId });
    const isRemote = Boolean(win.sshHost || win.sshKind === 'ssh');
    const uri = String(folderUri || '').trim() || (folderPath ? toFolderUri(folderPath, { isRemote }) : '');
    let cleanProjectId = String(projectId || '').trim();
    const cleanTitle = String(title || '').trim();
    const cleanModel = String(model || '').trim();
    const cleanPrompt = String(prompt || '').trim();
    const cleanTags = Array.isArray(tags) ? tags.map(t => String(t || '').trim()).filter(Boolean) : [];

    if (!cleanProjectId && (folderPath || uri)) {
      try {
        const ensured = await createProject({
          folderPath,
          folderUri: uri,
          host: cleanHost,
          targetId: win.targetId,
          internal: true
        });
        if (ensured?.projectId) cleanProjectId = String(ensured.projectId).trim();
      } catch {}
    }

    if (!isRemote && typeof ctx.conversationService?.call === 'function' && ctx.conversationService.available?.() !== false) {
      try {
        const reqBody = {};
        if (cleanProjectId) reqBody.projectId = cleanProjectId;
        if (cleanTitle) reqBody.title = cleanTitle;
        const resolvedApiModel = resolveModelForApi(cleanModel);
        if (resolvedApiModel) reqBody.model = resolvedApiModel;
        if (cleanTags.length) reqBody.tags = cleanTags;
        if (cleanPrompt) reqBody.prompt = [{ text: cleanPrompt }];
        const res = await ctx.conversationService.call('CreateConversation', reqBody);
        const conv = res?.conversation || res || {};
        const cid = String(conv.id || res?.cascadeId || res?.conversationId || '').trim();
        if (VALID_CASCADE_RE.test(cid)) {
          const boundProjectId = String(conv.metadata?.projectId || cleanProjectId || '').trim();
          return {
            ok: true,
            cascadeId: cid,
            projectId: boundProjectId,
            folderUri: uri,
            title: cleanTitle,
            model: resolvedApiModel || cleanModel,
            sent: Boolean(cleanPrompt),
            via: 'conversationService',
            host: win.sshHost || '',
            targetId: win.targetId
          };
        }
      } catch {}
    }

    const payload = {
      projectId: cleanProjectId,
      folderUri: uri,
      title: cleanTitle,
      model: cleanModel,
      prompt: cleanPrompt
    };
    const result = await ctx.hubWindows.evalIn(
      win.targetId,
      `globalThis.__agyNativeAdapter?.petCreateConversation?.(${JSON.stringify(payload)})`,
      { timeout: 15000 }
    );
    if (!result?.ok) throw httpError(result?.error || '创建会话失败', 500);
    return { ...result, host: win.sshHost || '', targetId: win.targetId };
  }

  async function sendConversation({ cascadeId = '', text = '', host = '', targetId = '', internal = false } = {}) {
    const cleanCid = String(cascadeId || '').trim();
    const cleanText = String(text || '').trim();
    if (!VALID_CASCADE_RE.test(cleanCid)) throw httpError('会话 ID 无效', 400);
    if (!cleanText) throw httpError('消息内容不能为空', 400);
    if (!internal && cleanCid !== petState.petCascadeId) requireAllOps('conversations.send');
    const win = await ensureTargetWindow({ host, targetId, cascadeId: cleanCid });
    const result = await ctx.hubWindows.evalIn(
      win.targetId,
      `globalThis.__agyNativeAdapter?.petSendMessage?.(${JSON.stringify(cleanCid)}, ${JSON.stringify(cleanText)})`,
      { timeout: 10000 }
    );
    if (!result?.ok) throw httpError(result?.error || '发送消息失败', 500);
    return { ...result, host: win.sshHost || '', targetId: win.targetId };
  }

  async function cancelConversation({ cascadeId = '', host = '', targetId = '' } = {}) {
    const cleanCid = String(cascadeId || '').trim();
    if (!VALID_CASCADE_RE.test(cleanCid)) throw httpError('会话 ID 无效', 400);
    if (cleanCid !== petState.petCascadeId) requireAllOps('conversations.cancel');
    const win = await ensureTargetWindow({ host, targetId, cascadeId: cleanCid });
    const result = await ctx.hubWindows.evalIn(
      win.targetId,
      `globalThis.__agyNativeAdapter?.petCancelConversation?.(${JSON.stringify(cleanCid)})`,
      { timeout: 10000 }
    );
    if (!result?.ok) throw httpError(result?.error || '取消会话失败', 500);
    return { ...result, host: win.sshHost || '', targetId: win.targetId };
  }

  async function readConversation({ cascadeId = '', limit = 20, host = '', targetId = '' } = {}) {
    const cleanCid = String(cascadeId || '').trim();
    if (!VALID_CASCADE_RE.test(cleanCid)) throw httpError('会话 ID 无效', 400);
    const maxItems = Math.max(1, Math.min(200, Number(limit) || 20));
    const win = await ensureTargetWindow({ host, targetId, cascadeId: cleanCid });
    const result = await ctx.hubWindows.evalIn(
      win.targetId,
      `globalThis.__agyNativeAdapter?.petReadTrajectory?.(${JSON.stringify(cleanCid)}, ${maxItems})`,
      { timeout: 10000 }
    );
    if (!result?.ok) throw httpError(result?.error || '读取会话轨迹失败', 500);
    return { ...result, host: win.sshHost || '', targetId: win.targetId };
  }

  let replyPollTimer = null;
  let replyPollNonce = 0;

  function clearReplyPoll() {
    replyPollNonce++;
    if (replyPollTimer) {
      clearTimeout(replyPollTimer);
      replyPollTimer = null;
    }
  }

  function deliverPetTurnOutcome({ cascadeId = '', replyText = '', errorText = '', terminationReason = '', transcriptPath = '', resetCascadeOnError = false } = {}) {
    clearReplyPoll();
    petState.busy = false;
    const workspaceDir = resolveWorkspaceDir();
    const cleanReply = stripReplySuggestions(replyText);
    const cleanErr = String(errorText || '').trim();
    const finalText = cleanReply || (cleanErr ? `执行出错: ${cleanErr}` : '');
    const replySig = `${cascadeId}:${finalText.slice(0, 120)}:${finalText.length}`;
    let emitted = false;
    if (finalText && replySig !== petState.lastReplySig) {
      petState.lastReplySig = replySig;
      const ts = Date.now();
      const assistantMessage = workspaceInit.appendPetChat(workspaceDir, {
        role: 'assistant',
        text: finalText,
        ts,
        cascadeId,
        mood: cleanErr && !cleanReply ? 'alert' : 'happy',
        meta: { terminationReason: String(terminationReason || ''), transcriptPath: String(transcriptPath || '') }
      });
      try {
        workspaceInit.appendTimeline(workspaceDir, { who: 'pet', text: finalText.slice(0, 200), place: 'pet-chat', ts });
      } catch {}
      broadcast('chat', assistantMessage);
      emitted = true;
    }
    if (resetCascadeOnError && cleanErr && !cleanReply && cascadeId && petState.petCascadeId === cascadeId) {
      petState.petCascadeId = '';
      persistPetState();
    }
    setEmote({
      mood: cleanErr && !cleanReply ? 'alert' : 'happy',
      anim: cleanErr && !cleanReply ? 'alert' : 'happy',
      bubble: finalText ? finalText.slice(0, 100) : '',
      durationMs: 5000
    });
    broadcast('state', buildStatePayload());
    return { emitted, finalText };
  }

  function startPetReplyPoller({ cascadeId, preStepCount = 0, targetId = '' } = {}) {
    clearReplyPoll();
    if (!VALID_CASCADE_RE.test(cascadeId || '') || disposed) return;
    const myNonce = replyPollNonce;
    const deadline = Date.now() + 90000;
    let stableToolIdleTicks = 0;
    let lastObservedSteps = preStepCount;
    const tick = async () => {
      if (disposed || myNonce !== replyPollNonce || !petState.busy) return;
      try {
        const traj = await readConversation({ cascadeId, limit: 12, targetId });
        if (disposed || myNonce !== replyPollNonce || !petState.busy) return;
        const totalSteps = Number(traj?.totalSteps || 0);
        const advanced = totalSteps > preStepCount;
        const extracted = extractTurnOutcomeFromTrajectory(traj, preStepCount, { requireAdvance: true });
        if (traj?.running || totalSteps !== lastObservedSteps) {
          stableToolIdleTicks = 0;
          lastObservedSteps = totalSteps;
        }
        const canSettleTerminal = !traj?.running && (
          Boolean(extracted.terminalReply)
          || Boolean(extracted.lastError)
        );
        if (canSettleTerminal) {
          const replyText = extracted.terminalReply;
          const errorText = replyText ? '' : extracted.lastError;
          deliverPetTurnOutcome({
            cascadeId,
            replyText,
            errorText,
            terminationReason: errorText ? 'ERROR' : 'POLL_SETTLED',
            resetCascadeOnError: Boolean(errorText && !extracted.hasAnyAssistant)
          });
          return;
        }
        if (!traj?.running && advanced && extracted.latestAssistantHadToolCalls && extracted.fallbackReply) {
          // Wait through brief running=false flickers while tools execute; only fall back if truly stalled.
          stableToolIdleTicks++;
          if (stableToolIdleTicks >= 6) {
            deliverPetTurnOutcome({
              cascadeId,
              replyText: extracted.fallbackReply,
              terminationReason: 'POLL_SETTLED'
            });
            return;
          }
        }
        if (!traj?.running && Date.now() >= deadline - 75000 && !advanced) {
          // Conversation never advanced after 15s and is already idle: release busy state cleanly.
          deliverPetTurnOutcome({
            cascadeId,
            errorText: '伴侣会话未能启动响应，请重试一次',
            terminationReason: 'IDLE_NO_ADVANCE',
            resetCascadeOnError: preStepCount === 0
          });
          return;
        }
      } catch {}
      if (Date.now() >= deadline) {
        petState.busy = false;
        setEmote({ mood: 'idle', anim: 'idle', bubble: '' });
        broadcast('state', buildStatePayload());
        return;
      }
      replyPollTimer = setTimeout(tick, 1200);
      replyPollTimer.unref?.();
    };
    replyPollTimer = setTimeout(tick, 1200);
    replyPollTimer.unref?.();
  }

  async function handlePetChat({ text = '', model = '' } = {}) {
    const cleanText = String(text || '').trim();
    if (!cleanText) throw httpError('请输入消息内容', 400);
    const { workspaceDir, profile } = syncWorkspace();
    const settings = getSettings();
    const chosenModel = String(model || settings.petModel || 'flash').trim();
    const resolvedChosenModel = resolveModelForApi(chosenModel);
    const effectiveModelKey = (resolvedChosenModel || chosenModel || 'auto').toLowerCase();
    const ts = Date.now();

    const userMessage = workspaceInit.appendPetChat(workspaceDir, {
      role: 'user',
      text: cleanText,
      ts
    });
    try {
      workspaceInit.appendTimeline(workspaceDir, { who: 'user', text: cleanText, place: 'pet-chat', ts });
    } catch {}
    broadcast('chat', userMessage);

    petState.busy = true;
    setEmote({ mood: 'thinking', anim: 'thinking', bubble: '' });

    let cascadeId = petState.petCascadeId;
    let preStepCount = 0;
    try {
      const localWin = findOpenWindow({ host: '' });
      if (!localWin || typeof ctx.hubWindows?.evalIn !== 'function') {
        throw httpError('未检测到已连接的本地 Antigravity 窗口', 503);
      }
      const folderUri = pathToFileURL(workspaceDir).href;

      let projectId = petState.petProjectId;
      if (!projectId) {
        try {
          const proj = await createProject({
            name: profile?.name || petState.name || DEFAULT_PET_NAME,
            folderUri,
            targetId: localWin.targetId,
            internal: true
          });
          if (proj?.projectId) {
            projectId = proj.projectId;
            petState.petProjectId = projectId;
            persistPetState();
          }
        } catch {}
      }

      let dispatched = false;
      if (cascadeId && VALID_CASCADE_RE.test(cascadeId)) {
        if (petState.petCascadeModel && petState.petCascadeModel.toLowerCase() !== effectiveModelKey) {
          cascadeId = '';
          petState.petCascadeId = '';
          petState.petCascadeModel = '';
          petState.petActiveModel = '';
          persistPetState();
        }
      }
      if (cascadeId && VALID_CASCADE_RE.test(cascadeId)) {
        let detachedFromProject = false;
        if (projectId && typeof ctx.conversationService?.call === 'function' && ctx.conversationService.available?.() !== false) {
          try {
            const convInfo = await ctx.conversationService.call('GetConversation', { conversationId: cascadeId }, { timeoutMs: 5000 });
            const convObj = convInfo?.conversation || convInfo || {};
            const boundPid = String(convObj?.metadata?.projectId || '').trim();
            if (!boundPid || boundPid === 'outside-of-project' || boundPid !== projectId) {
              detachedFromProject = true;
            }
          } catch {}
        }
        if (detachedFromProject) {
          cascadeId = '';
          petState.petCascadeId = '';
          petState.petCascadeModel = '';
          persistPetState();
        }
      }
      if (cascadeId && VALID_CASCADE_RE.test(cascadeId)) {
        try {
          const prevTraj = await readConversation({ cascadeId, limit: 8, targetId: localWin.targetId }).catch(() => null);
          const prevMsgs = Array.isArray(prevTraj?.messages) ? prevTraj.messages : [];
          const hasOnlyErrors = prevMsgs.length > 0 && !prevMsgs.some(m => m.role === 'assistant') && prevMsgs.some(m => m.role === 'error');
          if (hasOnlyErrors) {
            cascadeId = '';
            petState.petCascadeId = '';
            petState.petCascadeModel = '';
            persistPetState();
          } else {
            preStepCount = Number(prevTraj?.totalSteps) || 0;
            await sendConversation({ cascadeId, text: cleanText, targetId: localWin.targetId, internal: true });
            if (!petState.petCascadeModel) {
              petState.petCascadeModel = resolvedChosenModel || chosenModel;
              persistPetState();
            }
            dispatched = true;
          }
        } catch {
          cascadeId = '';
        }
      }

      if (!dispatched) {
        try {
          const proj = await createProject({
            id: projectId || undefined,
            name: profile?.name || petState.name || DEFAULT_PET_NAME,
            folderUri,
            targetId: localWin.targetId,
            internal: true
          });
          if (proj?.projectId) projectId = proj.projectId;
        } catch {}

        preStepCount = 0;
        const created = await createConversation({
          projectId,
          folderUri,
          title: profile?.name || petState.name || DEFAULT_PET_NAME,
          model: chosenModel,
          prompt: cleanText,
          tags: ['pet-bot'],
          targetId: localWin.targetId,
          internal: true
        });
        cascadeId = created.cascadeId;
        petState.petCascadeId = cascadeId;
        petState.petProjectId = projectId || created.projectId || '';
        petState.petCascadeModel = resolvedChosenModel || chosenModel;
        petState.petActiveModel = created.model || resolvedChosenModel || chosenModel;
        petState.persistedWorkspaceDir = workspaceDir;
        persistPetState();
      }

      startPetReplyPoller({ cascadeId, preStepCount, targetId: localWin.targetId });
      broadcast('state', buildStatePayload());
      return {
        ok: true,
        cascadeId,
        userMessage,
        busy: true
      };
    } catch (err) {
      clearReplyPoll();
      petState.busy = false;
      const errText = String(err?.message || err || '发送失败');
      setEmote({ mood: 'alert', anim: 'alert', bubble: errText.slice(0, 120), durationMs: 6000 });
      throw err;
    }
  }

  async function handlePetHookStop({ conversationId = '', terminationReason = '', transcriptPath = '', error = '' } = {}) {
    const cleanCid = String(conversationId || '').trim();
    const isPetConv = Boolean(cleanCid && cleanCid === petState.petCascadeId);
    const errText = String(error || '').trim();

    if (isPetConv || (petState.busy && !cleanCid)) {
      let replyText = '';
      let trajErr = errText;
      let hadAnyAssistant = false;
      if (cleanCid) {
        const traj = await readConversation({ cascadeId: cleanCid, limit: 12 }).catch(() => null);
        if (traj) {
          const extracted = extractTurnOutcomeFromTrajectory(traj, 0);
          hadAnyAssistant = extracted.hasAnyAssistant;
          replyText = extracted.terminalReply || extracted.fallbackReply || '';
          if (!replyText && !trajErr) {
            trajErr = extracted.lastError || '';
          }
        }
      }
      const outcome = deliverPetTurnOutcome({
        cascadeId: cleanCid,
        replyText,
        errorText: trajErr,
        terminationReason,
        transcriptPath,
        resetCascadeOnError: Boolean(trajErr && !hadAnyAssistant)
      });
      return { ok: true, handled: true, isPetConversation: true, replied: Boolean(outcome.finalText) };
    }

    void refreshWindows({ emitChanges: true }).catch(() => {});
    return { ok: true, handled: true, isPetConversation: false };
  }

  function handlePetMemory(body = {}) {
    const workspaceDir = resolveWorkspaceDir();
    syncWorkspace();
    const res = workspaceInit.updatePetMemory(workspaceDir, {
      action: body.action || 'append',
      text: body.text || '',
      section: body.section || 'Notes'
    });
    broadcast('state', buildStatePayload());
    return res;
  }

  function handlePetLater(body = {}) {
    const workspaceDir = resolveWorkspaceDir();
    syncWorkspace();
    let res;
    if ((body.action === 'done' || body.done === true) && body.id) {
      res = workspaceInit.markLaterDone(workspaceDir, String(body.id));
    } else {
      const item = workspaceInit.addLaterItem(workspaceDir, body);
      res = { ok: true, ...(item && typeof item === 'object' ? item : {}), item };
    }
    broadcast('state', buildStatePayload());
    return res;
  }

  function handlePetSettingsUpdate(patch = {}) {
    const safePatch = {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (!PET_KEYS.has(k)) continue;
      safePatch[k] = k === 'petScale' ? normalizePetScale(v, 1) : v;
    }
    if (!Object.keys(safePatch).length) throw httpError('没有可更新的宠物设置项', 400);
    const updated = ctx.settings?.set ? ctx.settings.set(safePatch) : { ...getSettings(), ...safePatch };
    applySettings(updated);
    const current = getSettings();
    return {
      ok: true,
      settings: current,
      scale: normalizePetScale(current.petScale, 1),
      model: current.petModel || 'flash',
      activeModel: petState.petActiveModel || petState.petCascadeModel || '',
      models: availableModels
    };
  }

  async function revealWorkspaceFolder() {
    const { workspaceDir } = syncWorkspace();
    if (typeof openLocalFileFn === 'function') {
      return await openLocalFileFn(workspaceDir, { action: 'reveal' });
    }
    return { ok: true, path: workspaceDir, skipped: true };
  }

  async function handleShellCommand(body = {}) {
    const action = String(body.action || '').trim();
    if (!action) throw httpError('缺少命令 action', 400);
    const ts = Date.now();
    const payload = { ...body, action, ts };
    const shellConnected = Boolean(bridge?.isShellConnected?.());

    if (action === 'show_pet') {
      updateVisibility(true);
      return { ok: true, action, visible: true, shellConnected };
    }
    if (action === 'hide_pet') {
      updateVisibility(false);
      return { ok: true, action, visible: false, shellConnected };
    }
    if (action === 'toggle_pet') {
      const next = !petState.visible;
      updateVisibility(next);
      return { ok: true, action, visible: next, shellConnected };
    }
    if (action === 'set_scale') {
      const curScale = normalizePetScale(getSettings().petScale, 1);
      const rawNext = body.delta !== undefined
        ? curScale + Number(body.delta || 0)
        : (body.scale !== undefined ? Number(body.scale) : curScale);
      const nextScale = normalizePetScale(rawNext, curScale);
      lastConfiguredScale = nextScale;
      if (ctx.settings?.set) ctx.settings.set({ petScale: nextScale });
      broadcast('command', { action: 'set_scale', scale: nextScale, ts });
      broadcast('state', buildStatePayload());
      return { ok: true, action, scale: nextScale, shellConnected };
    }
    if (action === 'pause_notify' || action === 'resume_notify' || action === 'toggle_notify_mute') {
      const cur = getSettings().petNotifyMode || 'card';
      let wantMuted;
      if (action === 'pause_notify') wantMuted = true;
      else if (action === 'resume_notify') wantMuted = false;
      else if (typeof body.muted === 'boolean') wantMuted = body.muted;
      else wantMuted = cur !== 'off';
      if (cur !== 'off') lastNotifyModeBeforeMute = cur;
      const nextMode = wantMuted ? 'off' : (lastNotifyModeBeforeMute || 'card');
      if (ctx.settings?.set) ctx.settings.set({ petNotifyMode: nextMode });
      broadcast('command', { action, petNotifyMode: nextMode, muted: nextMode === 'off', ts });
      broadcast('state', buildStatePayload());
      return { ok: true, action, petNotifyMode: nextMode, muted: nextMode === 'off', shellConnected };
    }
    if (action === 'dismiss_notify' || action === 'clear_notify') {
      const targetId = typeof body.id === 'string' ? body.id.trim() : '';
      const dismissAll = action === 'clear_notify' || !targetId || Number(body.remaining) === 0;
      let dismissedCount = 0;
      for (const entry of notifications) {
        if (entry.dismissed) continue;
        if (dismissAll || entry.id === targetId) {
          entry.dismissed = true;
          dismissedCount++;
        }
      }
      const remaining = notifications.filter(entry => !entry.dismissed).length;
      broadcast('command', { ...payload, dismissedCount, remaining });
      broadcast('state', buildStatePayload());
      return { ok: true, action, dismissedCount, remaining, shellConnected };
    }
    if (action === 'open_workspace') {
      const revealed = await revealWorkspaceFolder();
      return { ok: true, action, workspaceDir: petState.workspaceDir, revealed, shellConnected };
    }
    if (action === 'activate_app') {
      const activated = await activateAppFn({ platform });
      return { ok: true, action, activated, shellConnected };
    }

    broadcast('command', payload);
    return { ok: true, action, deliveredTo: bridge?.clientCount?.() || 0, shellConnected };
  }

  function applySettings(nextSettings) {
    const s = nextSettings || getSettings();
    if (typeof s.petVisible === 'boolean' && s.petVisible !== petState.visible) {
      petState.visible = s.petVisible;
      broadcast('command', { action: petState.visible ? 'show_pet' : 'hide_pet', visible: petState.visible, ts: Date.now() });
    }
    const nextScale = normalizePetScale(s.petScale, lastConfiguredScale);
    if (nextScale !== lastConfiguredScale) {
      lastConfiguredScale = nextScale;
      broadcast('command', { action: 'set_scale', scale: nextScale, ts: Date.now() });
    }
    if (s.petNotifyMode && s.petNotifyMode !== 'off') {
      lastNotifyModeBeforeMute = s.petNotifyMode;
    }
    const nextModel = String(s.petModel || 'flash').trim();
    if (nextModel && nextModel !== lastConfiguredModel) {
      lastConfiguredModel = nextModel;
      if (petState.petCascadeId) {
        petState.petCascadeId = '';
        petState.petCascadeModel = '';
        petState.petActiveModel = '';
        persistPetState();
      }
    }
    pacer.updateConfig?.({
      maxPerDay: Number(s.petMaxProactivePerDay ?? 8),
      quietFrom: s.petQuietFrom || '23:00',
      quietTo: s.petQuietTo || '08:00'
    });
    if (bridge) {
      try { syncWorkspace(); } catch {}
      broadcast('state', buildStatePayload());
    }
  }

  function getDesktopShellBinaryPath() {
    return resolveDesktopShellBinary({
      dataDir,
      platform,
      envBin: ctx.shellBinaryPath !== undefined ? ctx.shellBinaryPath : process.env.AGY_PET_SHELL_BIN
    });
  }

  function clearShellLaunchTimer() {
    if (shellLaunchTimer) {
      clearTimeout(shellLaunchTimer);
      shellLaunchTimer = null;
    }
  }

  async function ensureDesktopShell({ force = false } = {}) {
    if (disposed || !bridge) return { ok: false, launched: false, skipped: 'not_running' };
    if (!force && ctx.autoLaunchShell === false) return { ok: true, launched: false, skipped: 'disabled' };
    if (bridge.isShellConnected?.()) return { ok: true, launched: false, alreadyConnected: true };
    const binPath = getDesktopShellBinaryPath();
    if (!binPath) return { ok: true, launched: false, skipped: 'not_installed' };
    const livePid = readLiveShellPid(dataDir);
    if (livePid > 0) return { ok: true, launched: false, alreadyRunning: true, pid: livePid };
    const now = Date.now();
    if (!force && lastShellLaunchAt > 0 && (now - lastShellLaunchAt) < SHELL_LAUNCH_COOLDOWN_MS) {
      return { ok: true, launched: false, skipped: 'cooldown' };
    }
    lastShellLaunchAt = now;
    try {
      return await launchDesktopShellFn({
        binPath,
        bridgeInfoPath,
        parentPid: process.pid,
        platform
      });
    } catch (err) {
      return { ok: false, launched: false, error: String(err?.message || err) };
    }
  }

  function scheduleDesktopShellLaunch() {
    clearShellLaunchTimer();
    if (disposed || !bridge || ctx.autoLaunchShell === false) return;
    if (bridge.isShellConnected?.()) return;
    if (!getDesktopShellBinaryPath()) return;
    shellLaunchTimer = setTimeout(() => {
      shellLaunchTimer = null;
      if (disposed || !bridge) return;
      void ensureDesktopShell().catch(() => {});
    }, shellLaunchDelayMs);
    shellLaunchTimer.unref?.();
  }

  async function start() {
    if (disposed) return null;
    if (bridge) return bridge;
    if (startingPromise) return startingPromise;
    startingPromise = (async () => {
      syncWorkspace();
      const created = await startBridgeFn({
        dataDir,
        bridgeInfoPath,
        ...(uiDir ? { uiDir } : {}),
        handlers: {
          getState: () => buildStatePayload(),
          listWindows: () => refreshWindows({ emitChanges: false }),
          getProfile: () => ({ ok: true, profile: readProfileSafe() }),
          getMemory: () => ({ ok: true, memory: readProfileSafe().memory || '' }),
          listLater: () => {
            const dir = resolveWorkspaceDir();
            return { ok: true, items: workspaceInit.listLaterItems(dir) };
          },
          petChat: body => handlePetChat(body),
          petVisibility: body => updateVisibility(body.visible !== false),
          petEmote: body => setEmote(body),
          petNotify: body => pushNotification(body),
          petMemory: body => handlePetMemory(body),
          petLater: body => handlePetLater(body),
          petSettings: body => handlePetSettingsUpdate(body),
          petHookStop: body => handlePetHookStop(body),
          focusWindow: body => focusWindow(body),
          createProject: body => createProject(body),
          createConversation: body => createConversation(body),
          sendConversation: body => sendConversation(body),
          cancelConversation: body => cancelConversation(body),
          readConversation: query => readConversation(query),
          shellCommand: body => handleShellCommand(body)
        }
      });
      if (disposed) {
        await created.close();
        return null;
      }
      bridge = created;
      if (pollIntervalMs > 0) {
        pollTimer = setInterval(() => {
          if (polling || disposed) return;
          polling = true;
          void refreshWindows({ emitChanges: true }).catch(() => {}).finally(() => { polling = false; });
        }, pollIntervalMs);
        pollTimer.unref?.();
      }
      void refreshWindows({ emitChanges: false }).catch(() => {});
      scheduleDesktopShellLaunch();
      return bridge;
    })().finally(() => {
      startingPromise = null;
    });
    return startingPromise;
  }

  async function stop() {
    clearReplyPoll();
    clearShellLaunchTimer();
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (emoteResetTimer) {
      clearTimeout(emoteResetTimer);
      emoteResetTimer = null;
    }
    const current = bridge;
    bridge = null;
    if (current) {
      await current.close();
    }
  }

  async function dispose() {
    disposed = true;
    await stop();
  }

  function getStatus() {
    const s = getSettings();
    const workspaceDir = resolveWorkspaceDir();
    const tokenParam = bridge ? `?token=${encodeURIComponent(bridge.token)}` : '';
    const shellBinaryPath = getDesktopShellBinaryPath();
    const nativeNotify = readNativeAgentNotifyState();
    return {
      ok: true,
      enabled: Boolean(s.petBotEnabled),
      running: Boolean(bridge),
      port: bridge?.port || 0,
      url: bridge?.url || '',
      token: bridge?.token || '',
      petUrl: bridge ? `${bridge.url}/pet${tokenParam}` : '',
      chatUrl: bridge ? `${bridge.url}/chat${tokenParam}` : '',
      notifyUrl: bridge ? `${bridge.url}/notify${tokenParam}` : '',
      bridgeInfoPath,
      workspaceDir,
      visible: Boolean(petState.visible),
      scale: normalizePetScale(s.petScale, 1),
      mood: petState.mood,
      anim: petState.anim,
      busy: Boolean(petState.busy),
      notifyMode: s.petNotifyMode || 'card',
      model: s.petModel || 'flash',
      activeModel: petState.petActiveModel || petState.petCascadeModel || '',
      models: availableModels,
      nativeAgentNotifyEnabled: nativeNotify.enabled,
      nativeAgentNotifyAvailable: nativeNotify.available,
      petCascadeId: petState.petCascadeId || '',
      sseClients: bridge?.clientCount?.() || 0,
      shellConnected: Boolean(bridge?.isShellConnected?.()),
      shellInstalled: Boolean(shellBinaryPath),
      shellBinaryPath
    };
  }

  async function handleSettingsChanged(nextSettings) {
    if (disposed) return;
    const enabled = Boolean(nextSettings?.petBotEnabled);
    if (enabled && !bridge) {
      await start();
    } else if (!enabled && bridge) {
      await stop();
    }
    applySettings(nextSettings);
  }

  if (bus) {
    bus.on('settings.changed', MODULE_ID, nextSettings => {
      void handleSettingsChanged(nextSettings).catch(() => {});
    });

    bus.on('hubWindows.changed', MODULE_ID, () => {
      if (bridge && !polling && !disposed) {
        polling = true;
        void refreshWindows({ emitChanges: true }).catch(() => {}).finally(() => { polling = false; });
      }
    });

    bus.registerRpc(MODULE_ID, 'petBot.', async request => {
      const method = String(request?.method || '');
      if (startingPromise) await startingPromise.catch(() => {});
      if (method === 'petBot.status') return getStatus();
      if (method === 'petBot.start') {
        await start();
        return getStatus();
      }
      if (method === 'petBot.stop') {
        await stop();
        return getStatus();
      }
      if (method === 'petBot.toggleVisibility') {
        const nextVisible = typeof request.visible === 'boolean' ? request.visible : !petState.visible;
        const visRes = updateVisibility(nextVisible);
        if (nextVisible && bridge && !bridge.isShellConnected?.()) {
          void ensureDesktopShell({ force: true }).catch(() => {});
        }
        return { ...visRes, ...getStatus() };
      }
      if (method === 'petBot.openChat') {
        if (!bridge) {
          if (getSettings().petBotEnabled) await start();
          else throw httpError('请先开启「启用 3D 桌面伴侣 Bot」开关', 400);
        }
        if (!bridge.isShellConnected?.()) {
          void ensureDesktopShell({ force: true }).catch(() => {});
        }
        const cmdRes = await handleShellCommand({ action: 'open_chat' });
        return { ...cmdRes, ...getStatus() };
      }
      if (method === 'petBot.openPet') {
        if (!bridge) {
          if (getSettings().petBotEnabled) await start();
          else throw httpError('请先开启「启用 3D 桌面伴侣 Bot」开关', 400);
        }
        updateVisibility(true);
        if (!bridge.isShellConnected?.()) {
          void ensureDesktopShell({ force: true }).catch(() => {});
        }
        return getStatus();
      }
      if (method === 'petBot.launchShell') {
        if (!bridge) {
          if (getSettings().petBotEnabled) await start();
          else throw httpError('请先开启「启用 3D 桌面伴侣 Bot」开关', 400);
        }
        const launchRes = await ensureDesktopShell({ force: true });
        return { ...launchRes, ...getStatus() };
      }
      if (method === 'petBot.syncWorkspace') {
        const synced = syncWorkspace();
        return { ok: true, workspaceDir: synced.workspaceDir, createdFiles: synced.createdFiles || [], refreshedFiles: synced.refreshedFiles || [] };
      }
      if (method === 'petBot.revealWorkspace') {
        const revealed = await revealWorkspaceFolder();
        return { ok: true, workspaceDir: petState.workspaceDir, revealed };
      }
      if (method === 'petBot.testNotify') {
        return await pushNotification({
          title: request.title || petState.name || DEFAULT_PET_NAME,
          body: request.body || '汪！旺财已蹲好，通知通道一切正常，窗口有动静我第一时间喊你。',
          severity: 'info',
          force: true
        });
      }
      if (method === 'petBot.state') {
        if (!bridge && getSettings().petBotEnabled) await start().catch(() => {});
        return buildStatePayload();
      }
      if (method === 'petBot.chat') {
        if (!bridge) {
          if (getSettings().petBotEnabled) await start();
          else throw httpError('请先开启「启用 3D 桌面伴侣 Bot」开关', 400);
        }
        return await handlePetChat(request);
      }
      if (method === 'petBot.windows') {
        return await refreshWindows({ emitChanges: false });
      }
      if (method === 'petBot.focusWindow') {
        return await focusWindow(request);
      }
      if (method === 'petBot.createProject') {
        return await createProject(request);
      }
      if (method === 'petBot.createConversation') {
        return await createConversation(request);
      }
      if (method === 'petBot.sendConversation') {
        return await sendConversation(request);
      }
      if (method === 'petBot.cancelConversation') {
        return await cancelConversation(request);
      }
      if (method === 'petBot.dismissNotify') {
        return await handleShellCommand({ action: 'dismiss_notify', id: request.id || '', remaining: request.remaining });
      }
      if (method === 'petBot.getNativeNotify') {
        const state = readNativeAgentNotifyState();
        return { ok: true, ...state, nativeAgentNotifyEnabled: state.enabled, nativeAgentNotifyAvailable: state.available };
      }
      if (method === 'petBot.setNativeNotify') {
        if (typeof request.enabled !== 'boolean') throw httpError('缺少 enabled 布尔值参数', 400);
        return setNativeAgentNotifyEnabled(request.enabled);
      }
      if (method === 'petBot.models') {
        const models = await refreshAvailableModels({ force: request.force === true });
        return {
          ok: true,
          model: getSettings().petModel || 'flash',
          activeModel: petState.petActiveModel || petState.petCascadeModel || '',
          models
        };
      }
      throw httpError(`不支持的宠物伴侣操作: ${method}`, 400);
    });

    bus.onUnload(MODULE_ID, () => dispose());
  }

  if (initialSettings.petBotEnabled) {
    await start();
  }

  return {
    start,
    stop,
    dispose,
    getStatus,
    syncWorkspace,
    refreshWindows,
    buildStatePayload,
    handlePetChat,
    handlePetHookStop,
    pushNotification,
    setEmote,
    updateVisibility,
    focusWindow,
    createProject,
    createConversation,
    sendConversation,
    cancelConversation,
    readConversation,
    handleShellCommand,
    ensureDesktopShell,
    getNativeAgentNotify: readNativeAgentNotifyState,
    setNativeAgentNotify: setNativeAgentNotifyEnabled,
    get bridge() { return bridge; }
  };
}

export async function registerModule(bus, ctx = {}) {
  return createPetBotController({
    bus,
    ctx,
    deps: ctx.petBotDeps || null
  });
}
