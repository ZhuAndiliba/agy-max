import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readJsonFile, writeAtomicFile } from './settings.mjs';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SCAN_INTERVAL_MS = 10_000;
const INITIAL_TAIL_BYTES = 8 * 1024 * 1024;
const MAX_SCAN_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 128 * 1024;
const CHARS_PER_TOKEN = 3.5;
const HEAVY_INPUT_RATE = 1.5; // gemini-4-hydrogen-sonar ($1.50 / 1M input)
const LIGHT_INPUT_RATE = 0.3; // sir_flash_lite ($0.30 / 1M input)
const MAX_HEAVY_CALL_USD = 0.65;
const MIN_LIGHT_CALL_USD = 0.0012;

const GLOG_RE = /^(?:ERROR:\s+logging before google\.Init:\s+)?[IWEF](\d{2})(\d{2})\s+(\d{2}):(\d{2}):(\d{2})\.(\d{3,6})\s+(\d+)\s+[A-Za-z0-9_.-]+:\d+\]\s*(.*)$/;
const TRAJ_LEN_RE = /^LLM Monitor ([^:]+):\s*Trajectory formatted,\s*length:\s*(\d+)/;
const CALLING_LLM_RE = /^LLM Monitor ([^:]+):\s*Calling LLM\s*\(model:\s*([^)]+)\)/;

function parseGlogMs(mm, dd, hh, mi, ss, frac, refMs) {
  const month = Number(mm), day = Number(dd);
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return 0;
  const ms = Number(String(frac || '0').padEnd(3, '0').slice(0, 3)) || 0;
  const year = new Date(refMs).getFullYear();
  let ts = new Date(year, month - 1, day, Number(hh), Number(mi), Number(ss), ms).getTime();
  if (ts > refMs + 2 * 86400_000) ts = new Date(year - 1, month - 1, day, Number(hh), Number(mi), Number(ss), ms).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

export function discoverSafetyLogFiles({ platform = process.platform, env = process.env, home = homedir(), nowMs = Date.now() } = {}) {
  const files = [];
  const pushIfExists = p => { try { if (p && existsSync(p) && !files.includes(p)) files.push(p); } catch {} };
  if (platform === 'darwin') {
    pushIfExists(join(home, 'Library', 'Logs', 'Antigravity', 'language_server.log'));
    pushIfExists(join(home, 'Library', 'Application Support', 'Antigravity', 'logs', 'language_server.log'));
  } else if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
    pushIfExists(join(appData, 'Antigravity', 'logs', 'language_server.log'));
  } else {
    const cfg = env.XDG_CONFIG_HOME || join(home, '.config');
    pushIfExists(join(cfg, 'Antigravity', 'logs', 'language_server.log'));
  }
  const cliDir = join(env.GEMINI_CONFIG_DIR || join(home, '.gemini'), 'antigravity-cli');
  const cliLogDir = join(cliDir, 'log');
  let hasRotated = false;
  try {
    if (existsSync(cliLogDir)) {
      const recent = readdirSync(cliLogDir)
        .filter(name => /^cli-.*\.log$/i.test(name))
        .map(name => {
          const full = join(cliLogDir, name);
          let mtimeMs = 0;
          try { mtimeMs = statSync(full).mtimeMs; } catch {}
          return { full, mtimeMs };
        })
        .filter(item => item.mtimeMs >= nowMs - SEVEN_DAYS_MS)
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, 8);
      for (const item of recent) { pushIfExists(item.full); hasRotated = true; }
    }
  } catch {}
  if (!hasRotated) pushIfExists(join(cliDir, 'cli.log'));
  return files;
}

export function createSafetyLogScanner(directory, { discover = discoverSafetyLogFiles } = {}) {
  const statePath = join(directory, 'safety-usage.json');
  // Offsets are keyed by file identity, so a log renamed by rotation is not read again from the start.
  let offsets = {};
  // Cost per second of the call, so a call is never moved past a quota checkpoint taken moments later.
  let secondUsd = {};
  let lastScanMs = 0;
  // A "Trajectory formatted" line and its "Calling LLM" line may land in different scans.
  const pendingByFile = new Map();
  try {
    const saved = readJsonFile(statePath);
    if (saved && typeof saved === 'object') {
      if (saved.offsets && typeof saved.offsets === 'object') offsets = { ...saved.offsets };
      if (saved.secondUsd && typeof saved.secondUsd === 'object') secondUsd = { ...saved.secondUsd };
      // Older versions kept minute buckets reported at their middle.
      if (saved.minuteUsd && typeof saved.minuteUsd === 'object') {
        for (const [minKey, usd] of Object.entries(saved.minuteUsd)) {
          const key = String(Number(minKey) + 30_000);
          secondUsd[key] = Number(((Number(secondUsd[key]) || 0) + (Number(usd) || 0)).toFixed(6));
        }
      }
    }
  } catch {}

  const fileIdOf = (filePath, st) => (Number(st?.ino) > 0 ? `${st.dev}:${st.ino}` : filePath);

  function scanFile(filePath, nowMs, activeIds) {
    let fd = null;
    let mutated = false;
    try {
      fd = openSync(filePath, 'r');
      const st = fstatSync(fd);
      const size = Number(st?.size) || 0;
      const refMs = Number(st?.mtimeMs) || nowMs;
      const fileId = fileIdOf(filePath, st);
      activeIds.add(fileId);
      let pos = Number(offsets[fileId] ?? offsets[filePath]) || 0;
      if (fileId !== filePath && Object.hasOwn(offsets, filePath)) {
        offsets[fileId] = pos;
        delete offsets[filePath];
        mutated = true;
      }
      if (size < pos) { pos = 0; pendingByFile.delete(fileId); }
      if (size === pos) return mutated;
      let skipFirstPartial = false;
      if (pos === 0 && size > INITIAL_TAIL_BYTES) {
        pos = size - INITIAL_TAIL_BYTES;
        skipFirstPartial = true;
      }
      const budget = Math.min(size - pos, MAX_SCAN_BYTES);
      const buf = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, budget));
      const decoder = new TextDecoder('utf-8');
      if (!pendingByFile.has(fileId)) pendingByFile.set(fileId, new Map());
      const pendingCharsByTid = pendingByFile.get(fileId);
      let carry = '';
      let readTotal = 0;
      let committedPos = pos;

      while (readTotal < budget) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, budget - readTotal), pos);
        if (!(n > 0)) break;
        const slice = buf.subarray(0, n);
        const lastNl = slice.lastIndexOf(10);
        if (lastNl >= 0) committedPos = pos + lastNl + 1;
        pos += n;
        readTotal += n;
        const text = carry + decoder.decode(slice, { stream: true });
        const lines = text.split('\n');
        carry = lines.pop() || '';
        for (let raw of lines) {
          if (skipFirstPartial) { skipFirstPartial = false; continue; }
          if (!raw.includes('LLM Monitor ')) continue;
          raw = raw.replace(/\r$/, '');
          const g = GLOG_RE.exec(raw);
          if (!g) continue;
          const tsMs = parseGlogMs(g[1], g[2], g[3], g[4], g[5], g[6], refMs);
          if (!(tsMs > 0)) continue;
          const tid = g[7], msg = g[8];
          const mLen = TRAJ_LEN_RE.exec(msg);
          if (mLen) {
            pendingCharsByTid.set(`${tid}:${mLen[1].trim()}`, Number(mLen[2]) || 0);
            continue;
          }
          const mCall = CALLING_LLM_RE.exec(msg);
          if (mCall) {
            const monName = mCall[1].trim(), model = mCall[2].trim();
            const key = `${tid}:${monName}`;
            const chars = pendingCharsByTid.get(key) || 0;
            pendingCharsByTid.delete(key);
            const isHeavy = /severe_internal_risks|sonar|hydrogen/i.test(`${monName} ${model}`);
            const tokens = Math.max(isHeavy ? 1200 : 120, chars / CHARS_PER_TOKEN);
            const rawUsd = (tokens / 1e6) * (isHeavy ? HEAVY_INPUT_RATE : LIGHT_INPUT_RATE);
            const costUsd = isHeavy ? Math.min(MAX_HEAVY_CALL_USD, rawUsd) : Math.max(MIN_LIGHT_CALL_USD, Math.min(0.05, rawUsd));
            const secKey = String(Math.floor(tsMs / 1000) * 1000);
            secondUsd[secKey] = Number(((Number(secondUsd[secKey]) || 0) + costUsd).toFixed(6));
            mutated = true;
          }
        }
      }
      if (committedPos !== offsets[fileId]) {
        offsets[fileId] = committedPos;
        mutated = true;
      }
    } catch {
      return false;
    } finally {
      if (fd !== null) { try { closeSync(fd); } catch {} }
    }
    return mutated;
  }

  function refresh(nowMs = Date.now(), { force = false } = {}) {
    if (!force && lastScanMs > 0 && nowMs - lastScanMs < SCAN_INTERVAL_MS) return;
    lastScanMs = nowMs;
    let changed = false;
    const sources = discover({ nowMs }) || [];
    const activeIds = new Set();
    for (const file of sources) {
      if (scanFile(file, nowMs, activeIds)) changed = true;
    }
    for (const k of Object.keys(offsets)) {
      if (!activeIds.has(k)) { delete offsets[k]; changed = true; }
    }
    for (const k of pendingByFile.keys()) if (!activeIds.has(k)) pendingByFile.delete(k);
    const cutoff = nowMs - SEVEN_DAYS_MS;
    for (const secKey of Object.keys(secondUsd)) {
      const ts = Number(secKey);
      if (!Number.isFinite(ts) || ts < cutoff || !(secondUsd[secKey] > 0)) {
        delete secondUsd[secKey];
        changed = true;
      }
    }
    if (changed) {
      try {
        mkdirSync(directory, { recursive: true });
        writeAtomicFile(statePath, JSON.stringify({ offsets, secondUsd }, null, 2));
      } catch {}
    }
  }

  function eventsSince(startMs, endMs = Date.now(), { force = false } = {}) {
    refresh(endMs, { force });
    const out = [];
    for (const [secKey, usd] of Object.entries(secondUsd)) {
      const tsMs = Number(secKey);
      const costUsd = Number(usd);
      if (tsMs > startMs && tsMs <= endMs && Number.isFinite(costUsd) && costUsd > 0) {
        out.push({ tsMs, costUsd });
      }
    }
    return out.sort((a, b) => a.tsMs - b.tsMs);
  }

  return { refresh, eventsSince };
}
