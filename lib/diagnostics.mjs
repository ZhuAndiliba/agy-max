import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readDatabase } from './database.mjs';
import { isValidConversationId } from './transcript-search.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const SNAPSHOT_KEEP = 3;
// Tool caches written before the language server started belong to an earlier run.
const MCP_STALE_SLACK_MS = 60 * 1000;

const listDbIds = appDir => {
  try { return readdirSync(join(appDir, 'conversations')).filter(f => /^[\w-]+\.db$/.test(f)).map(f => f.slice(0, -3)); }
  catch { return []; }
};

function withReadOnlyDb(path, fn, fallback) {
  if (!existsSync(path)) return fallback;
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    return fn(db);
  } catch {
    return fallback;
  } finally {
    try { db?.close(); } catch {}
  }
}

function readSummaryIndex(path) {
  return withReadOnlyDb(path, db => {
    const titles = new Map(db.prepare('SELECT conversation_id AS id, title FROM conversation_summaries').all().map(r => [r.id, r.title || '']));
    let parents = new Set();
    try { parents = new Set(db.prepare('SELECT conversation_id AS id FROM conversation_parents').all().map(r => r.id)); } catch {}
    return { titles, parents };
  }, { titles: new Map(), parents: new Set() });
}

function firstPrompt(appDir, id) {
  let fd;
  try {
    fd = openSync(join(appDir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'), 'r');
    const buf = Buffer.alloc(256 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    for (const line of buf.subarray(0, n).toString('utf8').split('\n')) {
      if (!line.includes('"USER_INPUT"')) continue;
      try {
        const step = JSON.parse(line);
        const raw = typeof step?.content === 'string' ? step.content : '';
        const text = (raw.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)?.[1] || raw).trim();
        if (text) return text.split('\n')[0].slice(0, 80);
      } catch { /* A line cut by the read window. */ }
    }
  } catch { /* No transcript. */ }
  finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
  return '';
}

/** Conversations stored on this computer that the sidebar does not know about. */
export function listHiddenConversations(appDir, knownIds = []) {
  const known = new Set((Array.isArray(knownIds) ? knownIds : []).filter(isValidConversationId));
  const { titles, parents } = readSummaryIndex(join(appDir, 'conversation_summaries.db'));
  const hidden = [];
  for (const id of listDbIds(appDir)) {
    if (known.has(id) || parents.has(id) || !isValidConversationId(id)) continue;
    let st;
    try { st = statSync(join(appDir, 'conversations', `${id}.db`)); } catch { continue; }
    // Subagent and branch conversations are never listed in the sidebar on their own.
    let db = null;
    try { db = readDatabase(appDir, id); } catch {}
    if (db?.hasExternalParent) continue;
    hidden.push({ id, title: titles.get(id) || firstPrompt(appDir, id), updatedAtMs: Math.round(st.mtimeMs), bytes: st.size });
  }
  return hidden.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

function jsonErrorLine(error, raw) {
  const message = String(error?.message || error);
  const line = Number(message.match(/line (\d+)/)?.[1]);
  if (Number.isInteger(line)) return { message, line };
  const pos = Number(message.match(/position (\d+)/)?.[1]);
  return { message, line: Number.isInteger(pos) ? raw.slice(0, pos).split('\n').length : null };
}

function readToolCache(dir) {
  const out = new Map();
  let dirs = [];
  try { dirs = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return out; }
  for (const d of dirs) {
    let toolCount = 0, loadedAtMs = 0;
    try {
      for (const f of readdirSync(join(dir, d.name))) {
        loadedAtMs = Math.max(loadedAtMs, statSync(join(dir, d.name, f)).mtimeMs);
        if (f.endsWith('.json')) toolCount++;
      }
      if (!loadedAtMs) loadedAtMs = statSync(join(dir, d.name)).mtimeMs;
    } catch {}
    out.set(d.name, { toolCount, loadedAtMs: Math.round(loadedAtMs) });
  }
  return out;
}

export function findCommand(command, { env = process.env, cwd = '', platform = process.platform } = {}) {
  const cmd = typeof command === 'string' ? command.trim() : '';
  if (!cmd) return false;
  if (isAbsolute(cmd)) return existsSync(cmd);
  if (/[\\/]/.test(cmd)) return existsSync(join(cwd || process.cwd(), cmd));
  const exts = platform === 'win32' ? ['', ...String(env.PATHEXT || '.EXE;.CMD;.BAT').split(';')] : [''];
  for (const dir of String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : delimiter)) {
    if (dir && exts.some(ext => existsSync(join(dir, cmd + ext)))) return true;
  }
  return false;
}

// Only processes started by the language server count, so the user's own copies of a tool are not reported.
function matchServerProcesses(cfg, processes) {
  const args = Array.isArray(cfg.args) ? cfg.args.filter(a => typeof a === 'string' && a && !a.startsWith('-') && !a.includes('${')) : [];
  const needles = args.length ? args : [basename(String(cfg.command || ''))].filter(Boolean);
  if (!needles.length) return [];
  const byPid = new Map(processes.map(p => [p.pid, p]));
  const underLanguageServer = p => {
    for (let cur = byPid.get(p.ppid), depth = 0; cur && depth < 8; cur = byPid.get(cur.ppid), depth++) {
      if (/language_server/i.test(cur.cmd || '')) return true;
    }
    return false;
  };
  return processes.filter(p => needles.every(n => String(p.cmd || '').includes(n)) && underLanguageServer(p)).map(p => p.pid);
}

// ps etime is [[dd-]hh:]mm:ss.
export function etimeSeconds(etime) {
  const m = String(etime || '').trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  return m ? ((Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3])) * 60 + Number(m[4]) : null;
}

function serverStatus({ kind, disabled, cfg, commandFound, pids, cache, sessionStartMs, live }) {
  if (disabled) return pids.length ? 'disabled-running' : 'disabled';
  if (kind === 'stdio' && !cfg.command) return 'bad-config';
  if (commandFound === false) return 'command-missing';
  if (live?.ready) return (live.toolCount ?? cache?.toolCount ?? 0) > 0 ? 'loaded' : 'no-tools';
  if (live?.failed) return cache ? 'stale' : 'never-loaded';
  if (!cache) return 'never-loaded';
  if (sessionStartMs && cache.loadedAtMs < sessionStartMs - MCP_STALE_SLACK_MS) return 'stale';
  return cache.toolCount ? 'loaded' : 'no-tools';
}

const VALID_PLUGIN_ID_RE = /^[A-Za-z0-9._-]+$/;
const FORBIDDEN_SERVER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// `linkedDir` may itself be a symlink: a plugin folder linked to a dev checkout (agy-fast symlink mode) is what Antigravity loads.
function assertNoSymlinkChain(root, target, linkedDir = '') {
  const base = resolve(root);
  const full = resolve(target);
  const rel = relative(base, full);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
    throw new Error('MCP 配置路径越界');
  }
  if (lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('MCP 配置根目录不能是符号链接');
  let cur = base;
  for (const part of rel.split(/[\\/]/)) {
    cur = join(cur, part);
    if (cur !== linkedDir && lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('MCP 配置路径包含符号链接');
  }
  return full;
}

/** Enable or disable a configured MCP server in its owning global or plugin mcp_config.json. */
export function setMcpServerEnabled({ configDir, appDir, plugin = '', name, scope = '', enabled }) {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName || FORBIDDEN_SERVER_KEYS.has(cleanName)) throw new Error('MCP 服务名称无效');
  if (typeof plugin !== 'string') throw new Error('插件名称无效');
  const cleanPlugin = plugin.trim();
  if (cleanPlugin && (!VALID_PLUGIN_ID_RE.test(cleanPlugin) || cleanPlugin === '.' || cleanPlugin === '..')) {
    throw new Error('插件名称无效');
  }
  if (typeof enabled !== 'boolean') throw new Error('缺少目标开关状态');

  const candidates = cleanPlugin
    ? [[configDir, join(configDir, 'plugins', cleanPlugin, 'mcp_config.json')]]
    : scope === 'config'
      ? [[configDir, join(configDir, 'mcp_config.json')]]
      : scope === 'app'
        ? [[appDir, join(appDir, 'mcp_config.json')]]
        : [
          [configDir, join(configDir, 'mcp_config.json')],
          ...(appDir && resolve(appDir) !== resolve(configDir) ? [[appDir, join(appDir, 'mcp_config.json')]] : [])
        ];

  let updated = 0;
  for (const [root, rawPath] of candidates) {
    if (!root) continue;
    const filePath = assertNoSymlinkChain(root, rawPath, cleanPlugin ? join(resolve(configDir), 'plugins', cleanPlugin) : '');
    if (!existsSync(filePath)) continue;
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    let json;
    try { json = JSON.parse(raw); } catch {
      throw new Error(`配置文件格式错误，无法修改：${filePath}`);
    }
    const servers = json && typeof json === 'object' && !Array.isArray(json) ? json.mcpServers : null;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers) || !Object.hasOwn(servers, cleanName)) continue;
    const entry = servers[cleanName];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`MCP 服务「${cleanName}」的配置项格式无效`);
    }
    if (enabled) delete entry.disabled;
    else entry.disabled = true;

    const mode = statSync(filePath).mode & 0o777;
    const tmp = join(dirname(filePath), `.mcp_config.${process.pid}.${Date.now()}.tmp`);
    try {
      writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode: mode || 0o644 });
      if (process.platform !== 'win32' && mode) {
        try { chmodSync(tmp, mode); } catch {}
      }
      renameSync(tmp, filePath);
    } finally {
      try { unlinkSync(tmp); } catch {}
    }
    updated++;
  }
  if (!updated) throw new Error(`未找到 MCP 服务配置：${cleanName}`);
  return { ok: true, plugin: cleanPlugin, name: cleanName, enabled };
}

/** What each configured MCP server is doing, read from config files, Antigravity's tool cache and the process list. */
export function inspectMcp({ configDir, appDir, env = process.env, processes = [], liveStates = null, platform = process.platform, now = Date.now() }) {
  const files = [
    { path: join(configDir, 'mcp_config.json'), plugin: '', scope: 'config' },
    { path: join(appDir, 'mcp_config.json'), plugin: '', scope: 'app' }
  ];
  try {
    for (const d of readdirSync(join(configDir, 'plugins'), { withFileTypes: true })) {
      if (d.isDirectory()) files.push({ path: join(configDir, 'plugins', d.name, 'mcp_config.json'), plugin: d.name, scope: 'plugin' });
    }
  } catch {}
  const cache = readToolCache(join(appDir, 'mcp'));
  const liveByKey = new Map(
    Array.isArray(liveStates)
      ? liveStates.filter(s => s && typeof s.serverName === 'string' && s.serverName).map(s => [s.serverName, s])
      : []
  );
  // The earliest running language server, so a server loaded by any live one is not called stale. Unknown on Windows (no etime).
  const lsStarts = processes
    .filter(p => /language_server/i.test(p.cmd || '') && !/\bmulticall\b/.test(p.cmd || ''))
    .map(p => etimeSeconds(p.etime)).filter(Number.isFinite).map(sec => now - sec * 1000);
  const sessionStartMs = lsStarts.length ? Math.min(...lsStarts) : null;
  const configs = [], servers = [];
  for (const file of files) {
    let raw;
    try { raw = readFileSync(file.path, 'utf8'); } catch { continue; }
    let json;
    try { json = JSON.parse(raw); } catch (error) {
      configs.push({ path: file.path, plugin: file.plugin, error: jsonErrorLine(error, raw) });
      continue;
    }
    const entries = Object.entries(json?.mcpServers && typeof json.mcpServers === 'object' ? json.mcpServers : {});
    configs.push({ path: file.path, plugin: file.plugin, count: entries.length });
    const pluginRoot = file.plugin ? join(configDir, 'plugins', file.plugin) : '';
    const expand = v => (typeof v === 'string' && pluginRoot ? v.replaceAll('${PLUGIN_ROOT}', pluginRoot) : v);
    for (const [name, rawCfg] of entries) {
      const given = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
      const cfg = { ...given, command: expand(given.command), args: Array.isArray(given.args) ? given.args.map(expand) : given.args };
      const kind = cfg.serverUrl || cfg.url || cfg.httpUrl ? 'remote' : 'stdio';
      const disabled = cfg.disabled === true;
      const commandFound = kind === 'stdio' && cfg.command ? findCommand(cfg.command, { env, cwd: cfg.cwd, platform }) : null;
      const pids = kind === 'stdio' ? matchServerProcesses(cfg, processes) : [];
      const cacheKey = file.plugin ? `${file.plugin}_${name}` : name;
      const hit = cache.get(cacheKey) || null;
      const live = liveByKey.get(cacheKey) || null;
      const cacheFresh = Boolean(hit?.loadedAtMs && (!sessionStartMs || hit.loadedAtMs >= sessionStartMs - MCP_STALE_SLACK_MS));
      const toolCount = live?.ready ? (live.toolCount ?? hit?.toolCount ?? 0) : (hit?.toolCount ?? null);
      const loadedAtMs = live?.ready ? (cacheFresh ? hit.loadedAtMs : now) : (hit?.loadedAtMs ?? null);
      servers.push({
        name, plugin: file.plugin, scope: file.scope, kind, disabled,
        command: kind === 'stdio' ? String(cfg.command || '') : '',
        commandFound, pids,
        toolCount,
        loadedAtMs,
        ...(live?.failed && live.error ? { error: live.error } : {}),
        status: serverStatus({ kind, disabled, cfg, commandFound, pids, cache: hit, sessionStartMs, live })
      });
    }
  }
  return { configs, servers, sessionStartMs };
}

const readJson = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
function writeJsonAtomic(path, value) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, path);
}

const conversationFiles = appDir => listDbIds(appDir).flatMap(id => {
  try { return [{ id, bytes: statSync(join(appDir, 'conversations', `${id}.db`)).size }]; } catch { return []; }
});
const summaryCount = path => withReadOnlyDb(path, db => db.prepare('SELECT COUNT(*) AS n FROM conversation_summaries').get().n, null);

function listSnapshots(root) {
  let names = [];
  try { names = readdirSync(root).filter(n => /^\d{8}-\d{9}-/.test(n)).sort().reverse(); } catch { return []; }
  return names.flatMap(name => {
    const manifest = readJson(join(root, name, 'manifest.json'));
    return manifest ? [{ ...manifest, path: join(root, name) }] : [];
  });
}

export function snapshotConversationIndex(appDir, root, version, now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '').slice(0, 18);
  const dir = join(root, `${stamp}-${String(version || 'unknown').replace(/[^\w.]/g, '')}`);
  mkdirSync(dir, { recursive: true });
  const src = join(appDir, 'conversation_summaries.db');
  let summaries = null;
  if (existsSync(src)) {
    const db = new DatabaseSync(src, { readOnly: true });
    try {
      // VACUUM INTO writes a consistent copy that includes pages still sitting in the WAL.
      db.exec(`VACUUM INTO '${join(dir, 'conversation_summaries.db').replaceAll("'", "''")}'`);
      summaries = db.prepare('SELECT COUNT(*) AS n FROM conversation_summaries').get().n;
    } finally { db.close(); }
  }
  const manifest = { version: String(version || ''), atMs: now, summaries, files: conversationFiles(appDir) };
  writeJsonAtomic(join(dir, 'manifest.json'), manifest);
  for (const old of listSnapshots(root).slice(SNAPSHOT_KEEP)) rmSync(old.path, { recursive: true, force: true });
  return { ...manifest, path: dir };
}

const snapshotView = s => ({ version: s.version, atMs: s.atMs, summaries: s.summaries, files: s.files?.length ?? 0, path: s.path });

function parseClientVersion(raw) {
  const m = String(raw || '').trim().match(/^v?(\d+(?:\.\d+){1,3})(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return { nums: m[1].split('.').map(Number), pre: m[2] ? m[2].split('.') : null };
}

export function isNewerClientVersion(next, prev) {
  const a = parseClientVersion(next), b = parseClientVersion(prev);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.nums.length, b.nums.length); i++) {
    const x = a.nums[i] ?? 0, y = b.nums[i] ?? 0;
    if (x !== y) return x > y;
  }
  if (!a.pre && !b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    if (a.pre[i] === undefined) return false;
    if (b.pre[i] === undefined) return true;
    if (a.pre[i] === b.pre[i]) continue;
    const an = /^\d+$/.test(a.pre[i]), bn = /^\d+$/.test(b.pre[i]);
    if (an && bn) return Number(a.pre[i]) > Number(b.pre[i]);
    if (an !== bn) return !an;
    return a.pre[i] > b.pre[i];
  }
  return false;
}

/**
 * Remembers the highest client version seen and keeps a daily copy of the conversation index. Only strictly higher
 * versions count as an upgrade, so switching between preview/test and stable client builds never triggers repeat toasts.
 */
export function checkClientVersion({ appDir, dataDir, version, now = Date.now() }) {
  const statePath = join(dataDir, 'client-version.json');
  const root = join(dataDir, 'index-snapshots');
  mkdirSync(root, { recursive: true });
  const state = readJson(statePath) || {};
  let snapshots = listSnapshots(root);
  let upgraded = null;
  const advanced = Boolean(state.version && version && isNewerClientVersion(version, state.version));
  if (advanced) {
    const before = snapshots.find(s => s.version === state.version) || null;
    const files = conversationFiles(appDir);
    const present = new Set(files.map(f => f.id));
    const missingIds = before ? (before.files || []).map(f => f.id).filter(id => !present.has(id)) : [];
    const oldTitles = missingIds.length ? readSummaryIndex(join(before.path, 'conversation_summaries.db')).titles : new Map();
    upgraded = {
      from: state.version, to: version, atMs: now,
      before: before ? snapshotView(before) : null,
      after: { summaries: summaryCount(join(appDir, 'conversation_summaries.db')), files: files.length },
      missing: missingIds.slice(0, 50).map(id => ({ id, title: oldTitles.get(id) || '' })),
      missingCount: missingIds.length
    };
    state.lastUpgrade = upgraded;
  }
  if (version && (upgraded || !snapshots.length || now - snapshots[0].atMs >= DAY_MS)) {
    try {
      snapshotConversationIndex(appDir, root, version, now);
      delete state.snapshotError;
    } catch (error) {
      state.snapshotError = String(error?.message || error).slice(0, 200);
    }
    snapshots = listSnapshots(root);
  }
  if (version) {
    if (!state.version || advanced) state.version = version;
    state.seenAtMs = now;
  }
  writeJsonAtomic(statePath, state);
  return {
    version: state.version || '',
    upgraded,
    lastUpgrade: state.lastUpgrade || null,
    snapshotError: state.snapshotError || '',
    snapshots: snapshots.map(snapshotView)
  };
}
