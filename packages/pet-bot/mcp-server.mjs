import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_INFO = Object.freeze({
  name: 'pet-bridge',
  version: '1.5.0'
});

const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export const MCP_TOOLS = Object.freeze([
  {
    name: 'pet_emote',
    description: 'Update the 3D desktop pet mood, animation, and optional speech bubble.',
    inputSchema: {
      type: 'object',
      properties: {
        mood: {
          type: 'string',
          enum: ['idle', 'working', 'thinking', 'waiting', 'alert', 'happy'],
          description: 'Target pet mood state.'
        },
        anim: { type: 'string', description: 'Optional animation override.' },
        bubble: { type: 'string', description: 'Optional short speech bubble text.' },
        durationMs: { type: 'number', description: 'Optional bubble/emote duration in milliseconds.' }
      },
      required: ['mood']
    }
  },
  {
    name: 'pet_notify',
    description: 'Show a concise desktop notification card with optional jump-to-window metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short notification title.' },
        body: { type: 'string', description: 'Concise notification body.' },
        host: { type: 'string', description: 'Source host label (e.g. local, ssh host, wsl, colab).' },
        cascadeId: { type: 'string', description: 'Related Antigravity conversation ID.' },
        severity: { type: 'string', enum: ['info', 'success', 'warn', 'error'] },
        actions: { type: 'array', items: { type: 'string' }, description: 'Optional action hints.' }
      },
      required: ['title', 'body']
    }
  },
  {
    name: 'pet_memory_update',
    description: 'Append, remove, or replace durable facts in the pet workspace MEMORY.md.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['append', 'remove', 'replace'], default: 'append' },
        text: { type: 'string', description: 'Memory text to add, remove, or set.' },
        section: { type: 'string', description: 'Target MEMORY.md section (e.g. Preferences, Projects, Notes).' }
      },
      required: ['text']
    }
  },
  {
    name: 'pet_later_add',
    description: 'Add a follow-up reminder item to the pet workspace LATER.md.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Reminder description.' },
        title: { type: 'string', description: 'Optional short reminder title.' },
        due: { type: 'string', description: 'Optional due date or time string.' },
        host: { type: 'string', description: 'Optional related host.' },
        cascadeId: { type: 'string', description: 'Optional related conversation ID.' },
        note: { type: 'string', description: 'Optional extra note.' }
      },
      required: ['text']
    }
  },
  {
    name: 'windows_list',
    description: 'List connected local, SSH, WSL, and Colab Antigravity windows and compact conversation summaries (prioritizing failed/waiting/running/unread).',
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'string', description: 'Optional host filter (e.g. local, ssh alias, wsl distro).' },
        status: {
          type: 'string',
          enum: ['all', 'active', 'failed', 'waiting', 'running', 'unread', 'idle'],
          description: 'Optional conversation status filter ("active" returns failed/waiting/running/unread).'
        },
        limit: { type: 'number', description: 'Max conversations per connected window (default 15, max 50).' }
      }
    }
  },
  {
    name: 'window_focus',
    description: 'Focus a connected Antigravity window or conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'string', description: 'Target host name (local, SSH alias, WSL distro, or Colab).' },
        targetId: { type: 'string', description: 'Specific window target ID.' },
        cascadeId: { type: 'string', description: 'Conversation ID to select after focusing.' }
      }
    }
  },
  {
    name: 'project_create',
    description: 'Register or create a project workspace in Antigravity.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Project display name.' },
        folderPath: { type: 'string', description: 'Absolute folder path for the project.' },
        host: { type: 'string', description: 'Optional target host.' }
      },
      required: ['name', 'folderPath']
    }
  },
  {
    name: 'conversation_create',
    description: 'Create and optionally start a new conversation in a target project/window.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Target project ID.' },
        folderPath: { type: 'string', description: 'Optional folder path if projectId is omitted.' },
        host: { type: 'string', description: 'Optional target host.' },
        targetId: { type: 'string', description: 'Optional window target ID.' },
        title: { type: 'string', description: 'Optional conversation title.' },
        model: { type: 'string', description: 'Optional model preference.' },
        prompt: { type: 'string', description: 'Optional initial user prompt.' }
      }
    }
  },
  {
    name: 'conversation_send',
    description: 'Send a message to an existing Antigravity conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        cascadeId: { type: 'string', description: 'Target conversation ID.' },
        text: { type: 'string', description: 'Message text to send.' },
        host: { type: 'string', description: 'Optional target host.' },
        targetId: { type: 'string', description: 'Optional window target ID.' }
      },
      required: ['cascadeId', 'text']
    }
  },
  {
    name: 'conversation_cancel',
    description: 'Cancel an active generation in an Antigravity conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        cascadeId: { type: 'string', description: 'Target conversation ID.' },
        host: { type: 'string', description: 'Optional target host.' },
        targetId: { type: 'string', description: 'Optional window target ID.' }
      },
      required: ['cascadeId']
    }
  },
  {
    name: 'conversation_read',
    description: 'Read recent turns or messages from an Antigravity conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        cascadeId: { type: 'string', description: 'Target conversation ID.' },
        limit: { type: 'number', description: 'Maximum number of recent turns to fetch.' },
        host: { type: 'string', description: 'Optional target host.' },
        targetId: { type: 'string', description: 'Optional window target ID.' }
      },
      required: ['cascadeId']
    }
  }
]);

const TOOL_MAP = new Map(MCP_TOOLS.map(tool => [tool.name, tool]));

function isLoopbackUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function readBridgeInfo(bridgeInfoPath) {
  if (!bridgeInfoPath) throw new Error('Bridge info path is not configured');
  const resolved = resolve(bridgeInfoPath);
  if (!existsSync(resolved)) {
    throw new Error(`Bridge info file not found: ${resolved}`);
  }
  const raw = readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw);
  const url = String(parsed?.url || '').trim().replace(/\/+$/, '');
  const token = String(parsed?.token || '').trim();
  if (!isLoopbackUrl(url)) {
    throw new Error('Bridge URL must be a local loopback http:// address');
  }
  return { url, token };
}

function cleanObject(obj) {
  const out = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) out[key] = val;
  }
  return out;
}

function mapToolToRequest(name, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'pet_emote':
      return {
        method: 'POST',
        path: '/api/pet/emote',
        body: cleanObject({
          mood: a.mood ?? a.anim ?? 'idle',
          anim: a.anim ?? a.mood,
          bubble: a.bubble,
          durationMs: a.durationMs
        })
      };
    case 'pet_notify':
      return {
        method: 'POST',
        path: '/api/pet/notify',
        body: cleanObject({
          title: a.title ?? '',
          body: a.body ?? '',
          host: a.host,
          cascadeId: a.cascadeId,
          severity: a.severity,
          actions: a.actions
        })
      };
    case 'pet_memory_update':
      return {
        method: 'POST',
        path: '/api/pet/memory',
        body: cleanObject({
          action: a.action || 'append',
          text: a.text ?? '',
          section: a.section
        })
      };
    case 'pet_later_add':
      return {
        method: 'POST',
        path: '/api/pet/later',
        body: cleanObject({
          text: a.text ?? a.title ?? '',
          title: a.title,
          due: a.due,
          host: a.host,
          cascadeId: a.cascadeId,
          note: a.note
        })
      };
    case 'windows_list':
      return { method: 'GET', path: '/api/windows' };
    case 'window_focus':
      return {
        method: 'POST',
        path: '/api/windows/focus',
        body: cleanObject({
          host: a.host,
          targetId: a.targetId,
          cascadeId: a.cascadeId
        })
      };
    case 'project_create':
      return {
        method: 'POST',
        path: '/api/projects/create',
        body: cleanObject({
          name: a.name ?? '',
          folderPath: a.folderPath ?? '',
          host: a.host
        })
      };
    case 'conversation_create':
      return {
        method: 'POST',
        path: '/api/conversations/create',
        body: cleanObject({
          projectId: a.projectId,
          folderPath: a.folderPath,
          host: a.host,
          targetId: a.targetId,
          title: a.title,
          model: a.model,
          prompt: a.prompt
        })
      };
    case 'conversation_send':
      return {
        method: 'POST',
        path: '/api/conversations/send',
        body: cleanObject({
          cascadeId: a.cascadeId ?? '',
          text: a.text ?? '',
          host: a.host,
          targetId: a.targetId
        })
      };
    case 'conversation_cancel':
      return {
        method: 'POST',
        path: '/api/conversations/cancel',
        body: cleanObject({
          cascadeId: a.cascadeId ?? '',
          host: a.host,
          targetId: a.targetId
        })
      };
    case 'conversation_read': {
      const params = new URLSearchParams();
      if (a.cascadeId !== undefined) params.set('cascadeId', String(a.cascadeId));
      if (a.limit !== undefined) params.set('limit', String(a.limit));
      if (a.host !== undefined) params.set('host', String(a.host));
      if (a.targetId !== undefined) params.set('targetId', String(a.targetId));
      const qs = params.toString();
      return {
        method: 'GET',
        path: qs ? `/api/conversations/read?${qs}` : '/api/conversations/read'
      };
    }
    default:
      return null;
  }
}

const CONV_STATUS_RANK = Object.freeze({
  failed: 0,
  waiting: 1,
  running: 2,
  unread: 3,
  idle: 4
});

export function compactWindowsListPayload(parsed, args = {}) {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.windows)) {
    return parsed;
  }
  const a = args && typeof args === 'object' ? args : {};
  const hostFilter = String(a.host || '').trim().toLowerCase();
  const statusFilter = String(a.status || 'all').trim().toLowerCase();
  const maxPerWindow = Math.max(1, Math.min(50, Number.isFinite(Number(a.limit)) ? Math.floor(Number(a.limit)) : 15));

  const windows = [];
  let connectedCount = 0;
  for (const win of parsed.windows) {
    if (!win || typeof win !== 'object') continue;
    const isOpen = win.open !== false && win.connected !== false;
    if (!isOpen) continue;
    connectedCount += 1;

    const winHost = String(win.host || '').trim();
    const winKind = String(win.kind || (winHost ? 'ssh' : 'local')).trim();
    const winTitle = String(win.title || win.label || winHost || '本机').trim();

    if (hostFilter) {
      const hostMatch = hostFilter === 'local'
        ? (!winHost || winKind.toLowerCase() === 'local')
        : (winHost.toLowerCase().includes(hostFilter) || winTitle.toLowerCase().includes(hostFilter));
      if (!hostMatch) continue;
    }

    const rawConvs = Array.isArray(win.conversations) ? win.conversations : [];
    const filtered = rawConvs.filter(c => {
      if (!c || typeof c !== 'object') return false;
      const st = String(c.status || c.state || 'idle').trim().toLowerCase();
      if (!statusFilter || statusFilter === 'all') return true;
      if (statusFilter === 'active') return st === 'failed' || st === 'waiting' || st === 'running' || st === 'unread';
      return st === statusFilter;
    });

    const sorted = [...filtered].sort((x, y) => {
      const sx = String(x.status || x.state || 'idle').trim().toLowerCase();
      const sy = String(y.status || y.state || 'idle').trim().toLowerCase();
      const rx = Object.hasOwn(CONV_STATUS_RANK, sx) ? CONV_STATUS_RANK[sx] : 4;
      const ry = Object.hasOwn(CONV_STATUS_RANK, sy) ? CONV_STATUS_RANK[sy] : 4;
      if (rx !== ry) return rx - ry;
      return (Number(y.updatedAtMs) || 0) - (Number(x.updatedAtMs) || 0);
    });

    const shown = sorted.slice(0, maxPerWindow).map(c => {
      const item = {
        cascadeId: String(c.cascadeId || c.id || '').trim(),
        title: String(c.title || c.cascadeId || c.id || '').trim().slice(0, 80),
        status: String(c.status || c.state || 'idle').trim().toLowerCase()
      };
      const proj = String(c.projectName || c.project || '').trim();
      if (proj) item.project = proj;
      const err = String(c.error || '').trim();
      if (err) item.error = err.slice(0, 160);
      return item;
    });

    const entry = {
      host: winHost,
      title: winTitle,
      kind: winKind,
      open: true,
      ...(win.targetId ? { targetId: String(win.targetId) } : {}),
      ...(win.activeCascadeId ? { activeCascadeId: String(win.activeCascadeId) } : {}),
      ...(win.counts && typeof win.counts === 'object' ? { counts: win.counts } : {}),
      conversations: shown
    };
    if (sorted.length > shown.length) {
      entry.omittedConversations = sorted.length - shown.length;
    }
    windows.push(entry);
  }

  const summary = parsed.summary && typeof parsed.summary === 'object'
    ? { ...parsed.summary, totalWindows: connectedCount, openWindows: connectedCount }
    : null;

  return {
    ok: parsed.ok !== false,
    ...(summary ? { summary } : {}),
    windows
  };
}

export async function callBridgeTool(name, args, { bridgeInfoPath, fetcher = globalThis.fetch, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS } = {}) {
  const reqSpec = mapToolToRequest(name, args);
  if (!reqSpec) {
    return { unknownTool: true };
  }
  try {
    const { url, token } = readBridgeInfo(bridgeInfoPath);
    const headers = { Accept: 'application/json', Connection: 'close' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Bridge request timed out')), timeoutMs);
    timer.unref?.();
    const init = {
      method: reqSpec.method,
      headers,
      signal: controller.signal
    };
    if (reqSpec.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(reqSpec.body);
    }
    let res;
    let rawText;
    try {
      res = await fetcher(`${url}${reqSpec.path}`, init);
      rawText = await res.text();
    } finally {
      clearTimeout(timer);
    }
    let parsed;
    try {
      parsed = rawText ? JSON.parse(rawText) : { ok: res.ok };
    } catch {
      parsed = { ok: res.ok, text: rawText };
    }
    if (name === 'windows_list' && res.ok) {
      parsed = compactWindowsListPayload(parsed, args);
    }
    const text = typeof parsed === 'string' ? parsed : JSON.stringify(parsed);
    return {
      content: [{ type: 'text', text }],
      isError: !res.ok || parsed?.ok === false
    };
  } catch (error) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: false, error: error?.message || String(error) }) }],
      isError: true
    };
  }
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: '2.0', id, error: err };
}

export async function handleJsonRpcMessage(msg, ctx = {}) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return jsonRpcError(null, -32600, 'Invalid Request');
  }

  const hasId = Object.hasOwn(msg, 'id') && msg.id !== undefined;
  const id = hasId ? msg.id : null;
  const method = typeof msg.method === 'string' ? msg.method : '';

  if (!method) {
    return hasId ? jsonRpcError(id, -32600, 'Invalid Request: missing method') : null;
  }

  // Notifications carry no id and must not receive a JSON-RPC response.
  if (method === 'notifications/initialized' || method.startsWith('notifications/') || !hasId) {
    return null;
  }

  if (method === 'server/discover') {
    return jsonRpcResult(id, {});
  }

  if (method === 'initialize') {
    const clientVersion = typeof msg.params?.protocolVersion === 'string' && msg.params.protocolVersion.trim()
      ? msg.params.protocolVersion.trim()
      : DEFAULT_PROTOCOL_VERSION;
    return jsonRpcResult(id, {
      protocolVersion: clientVersion,
      capabilities: {
        tools: { listChanged: false }
      },
      serverInfo: SERVER_INFO
    });
  }

  if (method === 'ping') {
    return jsonRpcResult(id, {});
  }

  if (method === 'tools/list') {
    return jsonRpcResult(id, { tools: MCP_TOOLS });
  }

  if (method === 'tools/call') {
    const toolName = String(msg.params?.name || '').trim();
    const toolArgs = msg.params?.arguments && typeof msg.params.arguments === 'object'
      ? msg.params.arguments
      : {};
    if (!TOOL_MAP.has(toolName)) {
      return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
    }
    const result = await callBridgeTool(toolName, toolArgs, ctx);
    return jsonRpcResult(id, result);
  }

  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}

function startStdioServer(bridgeInfoPath, workspaceDir) {
  let buf = Buffer.alloc(0);
  let framing = 'ndjson';
  let stdinClosed = false;
  let inFlight = 0;
  let exiting = false;

  function writeMessage(payload) {
    if (!payload || exiting) return;
    const json = JSON.stringify(payload);
    if (framing === 'lsp') {
      const body = Buffer.from(json, 'utf8');
      process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
      process.stdout.write(body);
    } else {
      process.stdout.write(`${json}\n`);
    }
  }

  function exitNow() {
    if (exiting) return;
    exiting = true;
    process.exitCode = 0;
    try { process.stdin.pause(); } catch {}
    try { process.stdin.unref?.(); } catch {}
    const forceTimer = setTimeout(() => process.exit(0), 250);
    forceTimer.unref?.();
  }

  function maybeExit() {
    if (stdinClosed && inFlight === 0) {
      exitNow();
    }
  }

  function dispatchRawJson(rawText) {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeMessage(jsonRpcError(null, -32700, 'Parse error'));
      return;
    }

    inFlight += 1;
    Promise.resolve(handleJsonRpcMessage(parsed, { bridgeInfoPath, workspaceDir }))
      .then(response => {
        if (response) writeMessage(response);
      })
      .catch(error => {
        if (parsed && Object.hasOwn(parsed, 'id') && parsed.id !== undefined) {
          writeMessage(jsonRpcError(parsed.id, -32603, error?.message || 'Internal error'));
        }
      })
      .finally(() => {
        inFlight -= 1;
        maybeExit();
      });
  }

  function consumeBuffer(flushRemainder = false) {
    while (buf.length > 0) {
      // Skip leading CR/LF whitespace between frames.
      let start = 0;
      while (start < buf.length && (buf[start] === 0x0d || buf[start] === 0x0a)) {
        start++;
      }
      if (start > 0) buf = buf.subarray(start);
      if (buf.length === 0) break;

      const headPreview = buf.subarray(0, Math.min(buf.length, 48)).toString('ascii');
      if (/^(?:Content-Length|Content-Type)\s*:/i.test(headPreview)) {
        let sepIdx = buf.indexOf('\r\n\r\n');
        let sepLen = 4;
        if (sepIdx < 0) {
          sepIdx = buf.indexOf('\n\n');
          sepLen = 2;
        }
        if (sepIdx < 0) break;
        const headerText = buf.subarray(0, sepIdx).toString('ascii');
        const lenMatch = headerText.match(/Content-Length\s*:\s*(\d+)/i);
        if (!lenMatch) {
          buf = buf.subarray(sepIdx + sepLen);
          continue;
        }
        const contentLength = Number(lenMatch[1]);
        const bodyStart = sepIdx + sepLen;
        if (buf.length < bodyStart + contentLength) break;
        framing = 'lsp';
        const body = buf.subarray(bodyStart, bodyStart + contentLength).toString('utf8');
        buf = buf.subarray(bodyStart + contentLength);
        dispatchRawJson(body);
        continue;
      }

      const nlIdx = buf.indexOf(0x0a);
      if (nlIdx < 0) {
        if (flushRemainder) {
          const rest = buf.toString('utf8');
          buf = Buffer.alloc(0);
          dispatchRawJson(rest);
        }
        break;
      }
      const line = buf.subarray(0, nlIdx).toString('utf8');
      buf = buf.subarray(nlIdx + 1);
      dispatchRawJson(line);
    }
  }

  process.stdin.on('data', chunk => {
    const nextChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    buf = buf.length === 0 ? nextChunk : Buffer.concat([buf, nextChunk]);
    consumeBuffer(false);
  });

  const onStdinEnd = () => {
    if (stdinClosed) return;
    stdinClosed = true;
    consumeBuffer(true);
    maybeExit();
  };

  process.stdin.on('end', onStdinEnd);
  process.stdin.on('close', onStdinEnd);
  process.stdin.on('error', onStdinEnd);
  process.stdout.on('error', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
  process.stdin.resume();
}

function sameFile(a, b) {
  if (!a || !b) return false;
  try { return realpathSync(a) === realpathSync(b); } catch { return resolve(a) === resolve(b); }
}

const isMain = sameFile(process.argv[1], fileURLToPath(import.meta.url));
if (isMain) {
  const bridgeInfoPath = process.argv[2] || '';
  const workspaceDir = process.argv[3] || '';
  startStdioServer(bridgeInfoPath, workspaceDir);
}
