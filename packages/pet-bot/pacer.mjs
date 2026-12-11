const VALID_TYPES = new Set(['waiting', 'failed', 'done', 'running', 'any']);
const VALID_ACTIONS = new Set(['tell', 'notify', 'ignore']);
const DEFAULT_GATHER_MS = 90_000;
const DEFAULT_MAX_PER_DAY = 8;

function tokenizeCriteria(str) {
  const tokens = [];
  const re = /([a-zA-Z]+:"[^"]*"|[a-zA-Z]+:'[^']*'|"[^"]*"|'[^']*'|\S+)/g;
  let match;
  while ((match = re.exec(str)) !== null) {
    tokens.push(match[1]);
  }
  return tokens;
}

function unquote(value) {
  const s = String(value || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function parseWatchRules(markdown) {
  if (typeof markdown !== 'string' || !markdown.trim()) return [];
  const rules = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('<!--') || trimmed.startsWith('//') || trimmed.startsWith('>')) {
      continue;
    }

    // Strip leading markdown bullet and trailing inline comment.
    const noBullet = trimmed.replace(/^[-*+]\s+/, '').trim();
    const noComment = noBullet.replace(/\s+#.*$/, '').trim();
    if (!noComment) continue;

    let lhs = '';
    let rhs = '';
    const arrowMatch = noComment.match(/^(.*?)\s*(?:->|=>)\s*([a-zA-Z]+)\s*$/);
    if (arrowMatch) {
      lhs = arrowMatch[1].trim();
      rhs = arrowMatch[2].trim().toLowerCase();
    } else {
      const colonMatch = noComment.match(/^(.*?)\s*:\s+(tell|notify|ignore)\s*$/i);
      if (!colonMatch) continue;
      lhs = colonMatch[1].trim();
      rhs = colonMatch[2].trim().toLowerCase();
    }

    if (!VALID_ACTIONS.has(rhs)) continue;

    const tokens = tokenizeCriteria(lhs);
    if (!tokens.length) continue;

    let type = null;
    const filters = { project: null, host: null, chat: null };
    let invalid = false;

    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (VALID_TYPES.has(lower)) {
        type = lower;
        continue;
      }
      const filterMatch = token.match(/^(project|host|chat):(.+)$/i);
      if (filterMatch) {
        const key = filterMatch[1].toLowerCase();
        const val = unquote(filterMatch[2]);
        if (val) filters[key] = val;
        continue;
      }
      invalid = true;
      break;
    }

    if (invalid) continue;
    const hasFilter = Boolean(filters.project || filters.host || filters.chat);
    if (!type && !hasFilter) continue;

    rules.push({
      type: type || 'any',
      filters,
      action: rhs,
      raw: rawLine,
      line: idx + 1
    });
  }

  return rules;
}

function matchGlob(pattern, value) {
  if (!pattern) return true;
  const actual = String(value || '').trim();
  if (!actual) return false;
  if (!pattern.includes('*')) {
    return actual.toLowerCase() === pattern.toLowerCase();
  }
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(actual);
}

export function matchWatchRule(rules, event) {
  const list = typeof rules === 'string' ? parseWatchRules(rules) : (Array.isArray(rules) ? rules : []);
  if (!list.length || !event || typeof event !== 'object') return null;

  const eventType = String(event.type || event.status || event.kind || '').trim().toLowerCase();
  const eventProject = String(event.project || event.projectName || event.workspace || '').trim();
  const eventHost = String(event.host || event.hostName || event.server || '').trim();
  const eventChat = String(event.chat || event.chatId || event.cascadeId || event.conversationId || '').trim();

  for (const rule of list) {
    if (!rule || !VALID_ACTIONS.has(rule.action)) continue;
    if (rule.type !== 'any' && rule.type !== eventType) continue;
    const filters = rule.filters || {};
    if (filters.project && !matchGlob(filters.project, eventProject)) continue;
    if (filters.host && !matchGlob(filters.host, eventHost)) continue;
    if (filters.chat && !matchGlob(filters.chat, eventChat)) continue;
    return rule;
  }

  return null;
}

function parseClockMinutes(hhmm) {
  if (typeof hhmm !== 'string') return null;
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function isQuietHours(now, quietFrom, quietTo) {
  const fromMin = parseClockMinutes(quietFrom);
  const toMin = parseClockMinutes(quietTo);
  if (fromMin === null || toMin === null || fromMin === toMin) return false;
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return false;
  const curMin = d.getHours() * 60 + d.getMinutes();
  if (fromMin < toMin) {
    return curMin >= fromMin && curMin < toMin;
  }
  // Spans midnight (e.g. 23:00 -> 08:00).
  return curMin >= fromMin || curMin < toMin;
}

function localDayKey(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const y = safe.getFullYear();
  const m = String(safe.getMonth() + 1).padStart(2, '0');
  const day = String(safe.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeGatherMs(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_GATHER_MS;
}

function normalizeMaxPerDay(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_MAX_PER_DAY;
}

export function createBotPacer({
  gatherMs = DEFAULT_GATHER_MS,
  maxPerDay = DEFAULT_MAX_PER_DAY,
  quietFrom = '23:00',
  quietTo = '08:00',
  clock = () => Date.now()
} = {}) {
  const nowFn = typeof clock === 'function' ? clock : () => Date.now();
  const cfg = {
    gatherMs: normalizeGatherMs(gatherMs),
    maxPerDay: normalizeMaxPerDay(maxPerDay),
    quietFrom: String(quietFrom || ''),
    quietTo: String(quietTo || '')
  };

  let pending = [];
  let batchStartedAt = null;
  let dueAt = null;
  let lastProactiveAt = null;
  const dailyCounts = new Map();

  function resolveNow(now) {
    if (now instanceof Date) return now.getTime();
    if (typeof now === 'number' && Number.isFinite(now)) return now;
    return Number(nowFn());
  }

  function countFor(ts) {
    return dailyCounts.get(localDayKey(ts)) || 0;
  }

  function pruneOldDays(keepKey) {
    if (dailyCounts.size <= 14) return;
    for (const key of dailyCounts.keys()) {
      if (key !== keepKey && dailyCounts.size > 14) dailyCounts.delete(key);
    }
  }

  function push(event) {
    const ts = Number.isFinite(Number(event?.ts)) ? Number(event.ts) : resolveNow();
    const item = event && typeof event === 'object' ? { ...event, ts } : { value: event, ts };
    if (pending.length === 0) {
      batchStartedAt = ts;
      dueAt = ts + cfg.gatherMs;
    }
    pending.push(item);
    return {
      pendingCount: pending.length,
      batchStartedAt,
      dueAt
    };
  }

  function flushDue(now) {
    const ts = resolveNow(now);
    if (pending.length === 0 || dueAt === null || ts < dueAt) {
      return [];
    }
    const batch = pending;
    pending = [];
    batchStartedAt = null;
    dueAt = null;
    return batch;
  }

  function clear() {
    pending = [];
    batchStartedAt = null;
    dueAt = null;
  }

  function canProactive(now) {
    const ts = resolveNow(now);
    if (isQuietHours(ts, cfg.quietFrom, cfg.quietTo)) return false;
    if (cfg.maxPerDay <= 0) return false;
    return countFor(ts) < cfg.maxPerDay;
  }

  function recordProactive(now) {
    const ts = resolveNow(now);
    const dayKey = localDayKey(ts);
    const nextCount = (dailyCounts.get(dayKey) || 0) + 1;
    dailyCounts.set(dayKey, nextCount);
    pruneOldDays(dayKey);
    lastProactiveAt = ts;
    return {
      count: nextCount,
      remaining: Math.max(0, cfg.maxPerDay - nextCount),
      dayKey
    };
  }

  function snapshot(now) {
    const ts = resolveNow(now);
    const proactiveToday = countFor(ts);
    return {
      pendingCount: pending.length,
      batchStartedAt,
      dueAt,
      gatherMs: cfg.gatherMs,
      maxPerDay: cfg.maxPerDay,
      quietFrom: cfg.quietFrom,
      quietTo: cfg.quietTo,
      quiet: isQuietHours(ts, cfg.quietFrom, cfg.quietTo),
      proactiveToday,
      remainingToday: Math.max(0, cfg.maxPerDay - proactiveToday),
      canProactive: canProactive(ts),
      lastProactiveAt
    };
  }

  function updateConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return snapshot();
    if ('gatherMs' in patch) {
      cfg.gatherMs = normalizeGatherMs(patch.gatherMs);
      if (batchStartedAt !== null) dueAt = batchStartedAt + cfg.gatherMs;
    }
    if ('maxPerDay' in patch) cfg.maxPerDay = normalizeMaxPerDay(patch.maxPerDay);
    if ('quietFrom' in patch) cfg.quietFrom = String(patch.quietFrom || '');
    if ('quietTo' in patch) cfg.quietTo = String(patch.quietTo || '');
    return snapshot();
  }

  return {
    push,
    flushDue,
    clear,
    canProactive,
    recordProactive,
    snapshot,
    updateConfig
  };
}
