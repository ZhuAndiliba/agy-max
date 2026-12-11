import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_HTTP_TIMEOUT_MS = 1200;
const DEFAULT_PET_NAME = '旺财';
const MAX_PERSONA_SECTION_CHARS = 3600;
const SAFE_CONVERSATION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const WORKSPACE_READ_TOOLS = new Set([
  'read_file',
  'view_file',
  'list_dir',
  'find_by_name',
  'grep_search',
  'view_file_outline',
  'view_code_item'
]);

const WORKSPACE_WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content'
]);

const PROTECTED_WRITE_SEGMENTS = new Set(['.agents', '.agent', '_agents', '_agent', '.git']);

const PATH_ARG_KEYS = [
  'Path',
  'path',
  'TargetFile',
  'targetFile',
  'target_file',
  'AbsolutePath',
  'absolutePath',
  'DirectoryPath',
  'directoryPath',
  'SearchDirectory',
  'searchDirectory',
  'SearchPath',
  'searchPath',
  'FilePath',
  'filePath',
  'file_path'
];

function toPosixPath(value) {
  return String(value || '').replaceAll('\\', '/');
}

function formatLocalDateTime(date = new Date()) {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${mo}-${d} ${hh}:${mm}:${ss}`;
}

function isLoopbackUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function readBridgeInfoSafe(bridgeInfoPath) {
  try {
    if (!bridgeInfoPath) return null;
    const resolved = resolve(bridgeInfoPath);
    if (!existsSync(resolved)) return null;
    const parsed = JSON.parse(readFileSync(resolved, 'utf8').replace(/^\uFEFF/, ''));
    const url = String(parsed?.url || '').trim().replace(/\/+$/, '');
    const token = String(parsed?.token || '').trim();
    if (!isLoopbackUrl(url)) return null;
    return { url, token };
  } catch {
    return null;
  }
}

function resolveRealWithFallback(targetPath) {
  const abs = resolve(targetPath);
  const tail = [];
  let cur = abs;
  for (;;) {
    try {
      const real = realpathSync(cur);
      return tail.length ? resolve(real, ...tail.reverse()) : real;
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return abs;
      tail.push(cur.slice(parent.length).replace(/^[\\/]+/, ''));
      cur = parent;
    }
  }
}

export function isPathInsideWorkspace(workspaceDir, candidatePath, cwd = '') {
  if (!workspaceDir || typeof candidatePath !== 'string') return false;
  const raw = candidatePath.trim();
  if (!raw || raw.includes('\0')) return false;
  const baseDir = cwd && isAbsolute(cwd) ? cwd : workspaceDir;
  const resolvedTarget = isAbsolute(raw) ? resolve(raw) : resolve(baseDir, raw);
  const resolvedRoot = resolve(workspaceDir);

  const relLex = relative(resolvedRoot, resolvedTarget);
  if (relLex === '..' || relLex.startsWith('../') || relLex.startsWith('..\\') || isAbsolute(relLex)) {
    return false;
  }

  const realRoot = resolveRealWithFallback(resolvedRoot);
  const realTarget = resolveRealWithFallback(resolvedTarget);
  const relReal = relative(realRoot, realTarget);
  if (relReal === '..' || relReal.startsWith('../') || relReal.startsWith('..\\') || isAbsolute(relReal)) {
    return false;
  }
  return true;
}

export function isProtectedWorkspaceSubpath(workspaceDir, candidatePath, cwd = '') {
  if (!workspaceDir || typeof candidatePath !== 'string') return true;
  const raw = candidatePath.trim();
  if (!raw || raw.includes('\0')) return true;
  const baseDir = cwd && isAbsolute(cwd) ? cwd : workspaceDir;
  const resolvedTarget = isAbsolute(raw) ? resolve(raw) : resolve(baseDir, raw);
  const resolvedRoot = resolve(workspaceDir);

  const checkRel = rel => {
    if (!rel) return true;
    const firstSegment = rel.replaceAll('\\', '/').split('/')[0].toLowerCase();
    return PROTECTED_WRITE_SEGMENTS.has(firstSegment);
  };

  if (checkRel(relative(resolvedRoot, resolvedTarget))) return true;
  const realRoot = resolveRealWithFallback(resolvedRoot);
  const realTarget = resolveRealWithFallback(resolvedTarget);
  return checkRel(relative(realRoot, realTarget));
}

export function isOwnSystemGeneratedPath(candidatePath, conversationId, workspaceDir = '', cwd = '', appDataDir = '') {
  const cid = String(conversationId || '').trim();
  if (!SAFE_CONVERSATION_ID_RE.test(cid)) return false;
  if (typeof candidatePath !== 'string' || !candidatePath.trim()) return false;

  const roots = new Set();
  if (appDataDir) roots.add(resolve(appDataDir));
  try {
    const home = homedir();
    if (home) roots.add(resolve(home, '.gemini', 'antigravity'));
  } catch {}
  if (workspaceDir) {
    // Support isolated test/dev layouts where workspaceDir lives under <appDataDir>/plugin_data/<plugin>/...
    let cur = resolve(workspaceDir);
    for (let i = 0; i < 6; i++) {
      const parent = dirname(cur);
      if (parent === cur) break;
      if (relative(parent, cur).toLowerCase() === 'plugin_data') {
        roots.add(parent);
        break;
      }
      cur = parent;
    }
  }

  for (const root of roots) {
    const allowedDir = join(root, 'brain', cid, '.system_generated');
    if (isPathInsideWorkspace(allowedDir, candidatePath, cwd)) {
      return true;
    }
  }
  return false;
}

function isPetBridgeMcpCall(toolName, args) {
  if (/^(?:mcp_)?pet[_:/-]bridge_/i.test(toolName)) return true;
  if (toolName !== 'call_mcp_tool') return false;
  const server = String(
    args?.ServerName ?? args?.serverName ?? args?.server_name ?? args?.server ?? ''
  ).trim().toLowerCase();
  return server === 'pet_bridge' || server === 'pet/bridge' || server === 'pet:bridge' || server === 'pet-bridge';
}

function extractToolTargetPath(args) {
  if (!args || typeof args !== 'object') return '';
  for (const key of PATH_ARG_KEYS) {
    if (typeof args[key] === 'string' && args[key].trim()) {
      return args[key].trim();
    }
  }
  return '';
}

function stripOuterQuotes(value) {
  const s = String(value || '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function readBoundedWorkspaceFile(workspaceDir, filename, maxChars = MAX_PERSONA_SECTION_CHARS) {
  try {
    const filePath = join(resolve(workspaceDir), filename);
    if (!existsSync(filePath)) return '';
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) return '';
    return raw.length > maxChars ? `${raw.slice(0, maxChars)}\n...` : raw;
  } catch {
    return '';
  }
}

function readQuickWorkspaceSummary(workspaceDir) {
  let petName = DEFAULT_PET_NAME;
  let openLaterCount = 0;
  const bot = readBoundedWorkspaceFile(workspaceDir, 'BOT.md');
  const soul = readBoundedWorkspaceFile(workspaceDir, 'SOUL.md');
  const style = readBoundedWorkspaceFile(workspaceDir, 'STYLE.md');
  const self = readBoundedWorkspaceFile(workspaceDir, 'SELF.md', 1800);
  const memory = readBoundedWorkspaceFile(workspaceDir, 'MEMORY.md', 2400);
  if (bot) {
    for (const raw of bot.split(/\r?\n/)) {
      const line = raw.trim();
      const m = line.match(/^(?:[-*]\s*)?(?:name|名字|名称|昵称|名稱|暱稱)\s*[:：]\s*(.+)$/i);
      const val = m ? stripOuterQuotes(m[1]) : '';
      if (val) {
        petName = val;
        break;
      }
    }
    if (petName === DEFAULT_PET_NAME) {
      for (const raw of bot.split(/\r?\n/)) {
        const heading = raw.trim().match(/^#\s+(.+)$/);
        if (heading && heading[1].trim()) {
          petName = heading[1].trim();
          break;
        }
      }
    }
  }
  try {
    const laterPath = join(resolve(workspaceDir), 'LATER.md');
    if (existsSync(laterPath)) {
      const later = readFileSync(laterPath, 'utf8');
      for (const raw of later.split(/\r?\n/)) {
        if (/^\s*[-*+]\s+\[\s\]\s+/.test(raw)) openLaterCount += 1;
      }
    }
  } catch {}
  return { petName, openLaterCount, bot, soul, style, self, memory };
}

function buildWindowsSummaryText(data, now) {
  const rawList = Array.isArray(data)
    ? data
    : (Array.isArray(data?.windows) ? data.windows : []);
  const list = rawList.filter(win => win && typeof win === 'object' && win.open !== false && win.connected !== false);
  const timeStr = formatLocalDateTime(now);
  if (!list.length) {
    return `[Pet Live Context | ${timeStr}] Connected Antigravity windows: none.`;
  }

  const parts = [];
  for (const win of list.slice(0, 8)) {
    const host = String(win?.host || win?.label || win?.name || win?.targetId || 'local').trim();
    const kind = String(win?.kind || win?.type || '').trim();
    const label = kind && !host.toLowerCase().includes(kind.toLowerCase()) ? `${kind}:${host}` : host;
    const convs = Array.isArray(win?.conversations) ? win.conversations : [];
    if (convs.length) {
      const counts = { running: 0, waiting: 0, unread: 0, idle: 0, failed: 0 };
      const activeHighlights = [];
      for (const c of convs) {
        const st = String(c?.status || c?.state || 'idle').trim().toLowerCase();
        if (st in counts) counts[st] += 1;
        else counts.idle += 1;
        if (st === 'failed' || st === 'waiting' || st === 'running' || st === 'unread') {
          const cid = String(c?.cascadeId || c?.id || '').trim();
          const title = String(c?.title || cid || '').trim().slice(0, 32);
          const priority = st === 'failed' ? 0 : st === 'waiting' ? 1 : st === 'running' ? 2 : 3;
          if (title) {
            activeHighlights.push({
              priority,
              text: cid ? `${st}:${title}(id:${cid})` : `${st}:${title}`
            });
          }
        }
      }
      activeHighlights.sort((a, b) => a.priority - b.priority);
      const highlights = activeHighlights.slice(0, 4).map(item => item.text);
      const statBits = Object.entries(counts)
        .filter(([, count]) => count > 0)
        .map(([k, count]) => `${count} ${k}`);
      const detail = highlights.length ? ` [${highlights.join(', ')}]` : '';
      parts.push(`${label} (${statBits.join(', ') || `${convs.length} chats`}${detail})`);
    } else {
      const st = String(win?.status || win?.state || 'open').trim();
      parts.push(`${label} (${st})`);
    }
  }
  const suffix = list.length > 8 ? ` (+${list.length - 8} more)` : '';
  return `[Pet Live Context | ${timeStr}] Windows (${list.length}): ${parts.join('; ')}${suffix}.`;
}

export async function handleHookPayload(
  payload = {},
  { bridgeInfoPath = '', workspaceDir = '', cliEvent = '', fetcher = globalThis.fetch, now = () => new Date(), timeoutMs = HOOK_HTTP_TIMEOUT_MS } = {}
) {
  try {
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const eventName = String(safePayload.hookEventName || cliEvent || '').trim();
    const currentNow = typeof now === 'function' ? now() : new Date(now);

    if (eventName === 'SessionStart') {
      const ws = workspaceDir ? toPosixPath(resolve(workspaceDir)) : '';
      const { petName, openLaterCount, bot, soul, style, self, memory } = workspaceDir
        ? readQuickWorkspaceSummary(workspaceDir)
        : { petName: DEFAULT_PET_NAME, openLaterCount: 0, bot: '', soul: '', style: '', self: '', memory: '' };
      const header = [
        `[Pet Session Start | ${formatLocalDateTime(currentNow)}]`,
        `Companion: ${petName}.`,
        ws ? `Workspace: ${ws}.` : '',
        `Open LATER items: ${openLaterCount}.`,
        'Use pet_bridge MCP tools (pet_emote, pet_notify, pet_memory_update, pet_later_add, windows_list, window_focus, project_create, conversation_create, conversation_send, conversation_cancel, conversation_read) to coordinate Antigravity windows.'
      ].filter(Boolean).join(' ');
      const sections = [header];
      if (bot) sections.push(`<who_you_are>\n${bot}\n</who_you_are>`);
      if (soul) sections.push(`<soul>\n${soul}\n</soul>`);
      if (style) sections.push(`<chat_style>\n${style}\n</chat_style>`);
      if (self) sections.push(`<self_notes>\n${self}\n</self_notes>`);
      if (memory) sections.push(`<memory>\n${memory}\n</memory>`);
      const msg = sections.join('\n\n');
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: msg
            }
          }
        ]
      };
    }

    if (eventName === 'PreInvocation') {
      // Only fetch live multi-window status at the start of a turn (invocationNum === 0,
      // including proto3 omitted default 0 or stringified int64 "0").
      const invNum = safePayload.invocationNum === undefined || safePayload.invocationNum === null
        ? 0
        : Number(safePayload.invocationNum);
      if (!Number.isFinite(invNum) || invNum !== 0) {
        return {};
      }
      const bridge = readBridgeInfoSafe(bridgeInfoPath);
      if (!bridge || typeof fetcher !== 'function') {
        return {};
      }
      const boundedTimeout = Math.min(Math.max(50, Number(timeoutMs) || HOOK_HTTP_TIMEOUT_MS), 1500);
      const headers = { Accept: 'application/json', Connection: 'close' };
      if (bridge.token) headers.Authorization = `Bearer ${bridge.token}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('Hook request timed out')), boundedTimeout);
      timer.unref?.();
      let res;
      let data;
      try {
        res = await fetcher(`${bridge.url}/api/windows`, {
          method: 'GET',
          headers,
          signal: controller.signal
        });
        if (!res?.ok) return {};
        data = await res.json();
      } finally {
        clearTimeout(timer);
      }
      const summary = buildWindowsSummaryText(data, currentNow);
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: summary
            }
          }
        ]
      };
    }

    if (eventName === 'PreToolUse') {
      const toolCall = safePayload.toolCall && typeof safePayload.toolCall === 'object' ? safePayload.toolCall : {};
      const toolName = String(toolCall.name || '').trim();
      const args = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};

      if (isPetBridgeMcpCall(toolName, args)) {
        return { decision: 'allow' };
      }
      if (WORKSPACE_READ_TOOLS.has(toolName) || WORKSPACE_WRITE_TOOLS.has(toolName)) {
        const targetPath = extractToolTargetPath(args);
        if (targetPath && workspaceDir && isPathInsideWorkspace(workspaceDir, targetPath, safePayload.cwd)) {
          if (WORKSPACE_READ_TOOLS.has(toolName)) {
            return { decision: 'allow' };
          }
          if (!isProtectedWorkspaceSubpath(workspaceDir, targetPath, safePayload.cwd)) {
            return { decision: 'allow' };
          }
        }
        if (
          targetPath
          && WORKSPACE_READ_TOOLS.has(toolName)
          && isOwnSystemGeneratedPath(targetPath, safePayload.conversationId, workspaceDir, safePayload.cwd)
        ) {
          return { decision: 'allow' };
        }
      }
      return {};
    }

    if (eventName === 'Stop') {
      const bridge = readBridgeInfoSafe(bridgeInfoPath);
      if (bridge && typeof fetcher === 'function') {
        const boundedTimeout = Math.min(Math.max(50, Number(timeoutMs) || HOOK_HTTP_TIMEOUT_MS), 1500);
        const headers = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Connection: 'close'
        };
        if (bridge.token) headers.Authorization = `Bearer ${bridge.token}`;
        const body = {
          conversationId: String(safePayload.conversationId || ''),
          terminationReason: String(safePayload.terminationReason || ''),
          transcriptPath: String(safePayload.transcriptPath || ''),
          error: String(safePayload.error || '')
        };
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error('Stop hook timed out')), boundedTimeout);
        timer.unref?.();
        try {
          await fetcher(`${bridge.url}/api/pet/hook/stop`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: controller.signal
          });
        } catch {
          // Always fail open on Stop hook HTTP failures.
        } finally {
          clearTimeout(timer);
        }
      }
      return {};
    }

    return {};
  } catch {
    return {};
  }
}

function sameFile(a, b) {
  if (!a || !b) return false;
  try { return realpathSync(a) === realpathSync(b); } catch { return resolve(a) === resolve(b); }
}

const isMain = sameFile(process.argv[1], fileURLToPath(import.meta.url));
if (isMain) {
  const bridgeInfoPath = process.argv[2] || '';
  const workspaceDir = process.argv[3] || '';
  const cliEvent = process.argv[4] || '';
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { raw += chunk; });
  process.stdin.on('end', async () => {
    let out = {};
    try {
      const payload = raw.trim() ? JSON.parse(raw) : {};
      out = await handleHookPayload(payload, { bridgeInfoPath, workspaceDir, cliEvent });
    } catch {
      out = {};
    }
    process.stdout.write(`${JSON.stringify(out)}\n`);
  });
  process.stdin.on('error', () => {
    process.stdout.write('{}\n');
  });
}
