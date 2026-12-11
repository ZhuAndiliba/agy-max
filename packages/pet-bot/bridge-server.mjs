import { execFile } from 'node:child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_UI_DIR = join(MODULE_DIR, 'ui');
const MAX_BODY_BYTES = 512 * 1024;
const MAX_SSE_CLIENTS = 64;
const SSE_HEARTBEAT_MS = 25000;
const SAFE_ASSET_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\.(?:js|css)$/;
const WINDOWS_REPLACE_ERRORS = new Set(['EPERM', 'EACCES', 'EBUSY']);

const STATIC_HTML_ROUTES = Object.freeze({
  '/pet': 'pet-3d.html',
  '/chat': 'chat.html',
  '/notify': 'notify.html'
});

const ASSET_CONTENT_TYPES = Object.freeze({
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
});

const STATIC_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

const WIN_TOAST_SCRIPT = [
  "$t = [string]$env:AGY_PET_NOTIFY_TITLE;",
  "$b = [string]$env:AGY_PET_NOTIFY_BODY;",
  "if (-not $t) { $t = 'Antigravity Pet' }",
  "try {",
  "  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null;",
  "  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null;",
  "  $et = [System.Security.SecurityElement]::Escape($t);",
  "  $eb = [System.Security.SecurityElement]::Escape($b);",
  "  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument;",
  "  $xml.LoadXml('<toast><visual><binding template=\"ToastText02\"><text id=\"1\">' + $et + '</text><text id=\"2\">' + $eb + '</text></binding></visual></toast>');",
  "  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml);",
  "  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Antigravity').Show($toast);",
  "} catch {",
  "  Add-Type -AssemblyName System.Windows.Forms;",
  "  $ni = New-Object System.Windows.Forms.NotifyIcon;",
  "  $ni.Icon = [System.Drawing.SystemIcons]::Information;",
  "  $ni.Visible = $true;",
  "  $ni.ShowBalloonTip(4000, $t, $b, [System.Windows.Forms.ToolTipIcon]::Info);",
  "  Start-Sleep -Milliseconds 150;",
  "  $ni.Dispose();",
  "}"
].join(' ');

export function sanitizeNotificationText(value, maxLength = 400) {
  return String(value ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function buildSystemNotificationCommand({ title = '', body = '' } = {}, platform = process.platform) {
  const cleanTitle = sanitizeNotificationText(title, 120) || 'Antigravity Pet';
  const cleanBody = sanitizeNotificationText(body, 400);
  if (platform === 'darwin') {
    return {
      file: 'osascript',
      args: [
        '-e', 'on run argv',
        '-e', 'display notification (item 2 of argv) with title (item 1 of argv)',
        '-e', 'end run',
        '--',
        cleanTitle,
        cleanBody
      ],
      env: null
    };
  }
  if (platform === 'win32') {
    return {
      file: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_TOAST_SCRIPT],
      env: {
        AGY_PET_NOTIFY_TITLE: cleanTitle,
        AGY_PET_NOTIFY_BODY: cleanBody
      }
    };
  }
  return {
    file: 'notify-send',
    args: ['--', cleanTitle, cleanBody],
    env: null
  };
}

export function sendSystemNotification({ title = '', body = '' } = {}, { platform = process.platform, execFileImpl = execFile } = {}) {
  const cmd = buildSystemNotificationCommand({ title, body }, platform);
  return new Promise(resolvePromise => {
    try {
      execFileImpl(
        cmd.file,
        cmd.args,
        {
          timeout: 5000,
          windowsHide: true,
          ...(cmd.env ? { env: { ...process.env, ...cmd.env } } : {})
        },
        err => {
          if (err) resolvePromise({ ok: false, error: String(err.message || err), command: cmd.file });
          else resolvePromise({ ok: true, command: cmd.file });
        }
      );
    } catch (err) {
      resolvePromise({ ok: false, error: String(err?.message || err), command: cmd.file });
    }
  });
}

export function activateAntigravityApp({ platform = process.platform, execFileImpl = execFile } = {}) {
  if (platform !== 'darwin') return Promise.resolve({ ok: true, skipped: true });
  return new Promise(resolvePromise => {
    try {
      execFileImpl(
        'osascript',
        ['-e', 'tell application "Antigravity" to activate'],
        { timeout: 3000 },
        err => {
          if (err) resolvePromise({ ok: false, error: String(err.message || err) });
          else resolvePromise({ ok: true });
        }
      );
    } catch (err) {
      resolvePromise({ ok: false, error: String(err?.message || err) });
    }
  });
}

export function timingSafeTokenEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

export function extractAuthToken(req, urlObj) {
  const authHeader = typeof req?.headers?.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerMatch = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (bearerMatch) return bearerMatch[1];
  const queryToken = urlObj?.searchParams?.get('token');
  return typeof queryToken === 'string' ? queryToken : '';
}

export function resolveSafeAssetPath(uiDir, rawFilename) {
  if (typeof rawFilename !== 'string' || !rawFilename) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(rawFilename);
  } catch {
    return null;
  }
  if (
    !decoded
    || decoded.includes('/')
    || decoded.includes('\\')
    || decoded.includes('..')
    || decoded.includes('\0')
    || !SAFE_ASSET_NAME_RE.test(decoded)
  ) {
    return null;
  }
  const root = resolve(uiDir);
  const fullPath = resolve(root, decoded);
  const rel = relative(root, fullPath);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.includes('/') || rel.includes('\\')) {
    return null;
  }
  return { fullPath, filename: decoded, ext: extname(decoded).toLowerCase() };
}

function writeAtomicBridgeFile(filePath, payload) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const text = `${JSON.stringify(payload, null, 2)}\n`;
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

function removeOwnedBridgeFile(filePath, token) {
  if (!filePath || !existsSync(filePath)) return;
  try {
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (parsed?.token && parsed.token !== token) return;
  } catch {
    // If corrupted or unreadable, still remove only if we wrote to this path.
  }
  try { unlinkSync(filePath); } catch {}
}

function writeJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = err => {
      if (settled) return;
      settled = true;
      rejectPromise(err);
    };
    req.on('data', chunk => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('请求体过大');
        err.statusCode = 413;
        fail(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!chunks.length) {
        resolvePromise({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolvePromise({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('JSON 请求体必须是对象');
          err.statusCode = 400;
          rejectPromise(err);
          return;
        }
        resolvePromise(parsed);
      } catch {
        const err = new Error('JSON 格式无效');
        err.statusCode = 400;
        rejectPromise(err);
      }
    });
    req.on('error', err => fail(err));
  });
}

function serveStaticFile(res, filePath, contentType, extraHeaders = {}) {
  try {
    const st = lstatSync(filePath);
    if (!st.isFile() || st.isSymbolicLink()) {
      writeJson(res, 404, { ok: false, error: 'Not found' });
      return;
    }
    const content = readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': content.length,
      ...extraHeaders
    });
    res.end(content);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      writeJson(res, 404, { ok: false, error: 'Not found' });
      return;
    }
    writeJson(res, 500, { ok: false, error: 'Failed to read static asset' });
  }
}

function sanitizeSseEventName(name) {
  const clean = String(name || 'message').replace(/[^a-zA-Z0-9._-]/g, '');
  return clean || 'message';
}

export async function createBridgeServer({
  dataDir = '',
  bridgeInfoPath = '',
  uiDir = DEFAULT_UI_DIR,
  token: tokenOverride = '',
  heartbeatMs = SSE_HEARTBEAT_MS,
  handlers = {}
} = {}) {
  const token = (typeof tokenOverride === 'string' && tokenOverride.trim()) || randomBytes(32).toString('hex');
  const resolvedUiDir = resolve(uiDir || DEFAULT_UI_DIR);
  const infoFilePath = bridgeInfoPath || (dataDir ? join(dataDir, 'pet-bridge.json') : '');
  const sseClients = new Set();
  const shellSseClients = new Set();
  let stopped = false;
  let heartbeatTimer = null;

  function dropSseClient(res) {
    sseClients.delete(res);
    shellSseClients.delete(res);
  }

  function sendSse(res, eventName, data) {
    if (res.writableEnded || res.destroyed) return false;
    try {
      const frame = `event: ${sanitizeSseEventName(eventName)}\ndata: ${JSON.stringify(data)}\n\n`;
      res.write(frame);
      return true;
    } catch {
      return false;
    }
  }

  function broadcast(eventName, data) {
    for (const res of [...sseClients]) {
      if (!sendSse(res, eventName, data)) {
        dropSseClient(res);
        try { res.end(); } catch {}
      }
    }
  }

  async function invokeHandler(name, ...args) {
    const fn = handlers?.[name];
    if (typeof fn !== 'function') {
      const err = new Error(`未实现的操作: ${name}`);
      err.statusCode = 501;
      throw err;
    }
    return await fn(...args);
  }

  const server = createServer(async (req, res) => {
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const rawUrl = String(req.url || '/');
      let parsedUrl;
      try {
        parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
      } catch {
        writeJson(res, 400, { ok: false, error: 'Invalid URL' });
        return;
      }
      const pathname = parsedUrl.pathname;

      // Static HTML pages (/pet, /chat, /notify)
      if (method === 'GET' && Object.hasOwn(STATIC_HTML_ROUTES, pathname)) {
        const htmlFile = join(resolvedUiDir, STATIC_HTML_ROUTES[pathname]);
        serveStaticFile(res, htmlFile, 'text/html; charset=utf-8', {
          'Content-Security-Policy': STATIC_CSP
        });
        return;
      }

      // Static JS/CSS assets (/assets/<safe-filename>) with strict path traversal guard
      if (method === 'GET' && pathname.startsWith('/assets/')) {
        const rawRest = rawUrl.split('?')[0].slice('/assets/'.length);
        if (rawRest.includes('/') || rawRest.includes('\\') || rawRest.includes('..') || rawRest.toLowerCase().includes('%2f') || rawRest.toLowerCase().includes('%5c')) {
          writeJson(res, 400, { ok: false, error: 'Invalid asset path' });
          return;
        }
        const safe = resolveSafeAssetPath(resolvedUiDir, rawRest);
        if (!safe) {
          writeJson(res, 400, { ok: false, error: 'Invalid asset filename' });
          return;
        }
        const contentType = ASSET_CONTENT_TYPES[safe.ext];
        if (!contentType) {
          writeJson(res, 400, { ok: false, error: 'Unsupported asset type' });
          return;
        }
        serveStaticFile(res, safe.fullPath, contentType);
        return;
      }

      // All /api/* endpoints strictly require Bearer or ?token= authentication
      if (!pathname.startsWith('/api/')) {
        writeJson(res, 404, { ok: false, error: 'Not found' });
        return;
      }

      const providedToken = extractAuthToken(req, parsedUrl);
      if (!timingSafeTokenEqual(providedToken, token)) {
        writeJson(res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }

      if (method === 'GET' && pathname === '/api/events') {
        if (sseClients.size >= MAX_SSE_CLIENTS) {
          writeJson(res, 503, { ok: false, error: 'Too many SSE clients' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
          'X-Content-Type-Options': 'nosniff'
        });
        res.write(': connected\n\n');
        sseClients.add(res);
        const isShellClient = parsedUrl.searchParams.get('client') === 'shell'
          || String(req.headers['x-pet-shell'] || '').trim() === '1';
        if (isShellClient) shellSseClients.add(res);
        req.on('close', () => {
          dropSseClient(res);
        });
        if (typeof handlers.getState === 'function') {
          try {
            const initialState = await handlers.getState();
            sendSse(res, 'state', initialState);
          } catch {}
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        const result = await invokeHandler('getState');
        writeJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/windows') {
        const result = await invokeHandler('listWindows');
        writeJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/conversations/read') {
        const cascadeId = parsedUrl.searchParams.get('cascadeId') || '';
        const limitRaw = parsedUrl.searchParams.get('limit');
        const limit = limitRaw ? Number(limitRaw) : 20;
        const host = parsedUrl.searchParams.get('host') || '';
        const targetId = parsedUrl.searchParams.get('targetId') || '';
        const result = await invokeHandler('readConversation', { cascadeId, limit, host, targetId });
        writeJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/pet/profile') {
        const result = await invokeHandler('getProfile');
        writeJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/pet/memory') {
        const result = await invokeHandler('getMemory');
        writeJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/pet/later') {
        const result = await invokeHandler('listLater');
        writeJson(res, 200, result);
        return;
      }

      if (method !== 'POST') {
        writeJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }

      const body = await readJsonBody(req);

      if (pathname === '/api/pet/chat') {
        writeJson(res, 200, await invokeHandler('petChat', body));
        return;
      }
      if (pathname === '/api/pet/visibility') {
        writeJson(res, 200, await invokeHandler('petVisibility', body));
        return;
      }
      if (pathname === '/api/pet/emote') {
        writeJson(res, 200, await invokeHandler('petEmote', body));
        return;
      }
      if (pathname === '/api/pet/notify') {
        writeJson(res, 200, await invokeHandler('petNotify', body));
        return;
      }
      if (pathname === '/api/pet/memory') {
        writeJson(res, 200, await invokeHandler('petMemory', body));
        return;
      }
      if (pathname === '/api/pet/later') {
        writeJson(res, 200, await invokeHandler('petLater', body));
        return;
      }
      if (pathname === '/api/pet/settings') {
        writeJson(res, 200, await invokeHandler('petSettings', body));
        return;
      }
      if (pathname === '/api/pet/hook/stop') {
        writeJson(res, 200, await invokeHandler('petHookStop', body));
        return;
      }
      if (pathname === '/api/windows/focus') {
        writeJson(res, 200, await invokeHandler('focusWindow', body));
        return;
      }
      if (pathname === '/api/projects/create') {
        writeJson(res, 200, await invokeHandler('createProject', body));
        return;
      }
      if (pathname === '/api/conversations/create') {
        writeJson(res, 200, await invokeHandler('createConversation', body));
        return;
      }
      if (pathname === '/api/conversations/send') {
        writeJson(res, 200, await invokeHandler('sendConversation', body));
        return;
      }
      if (pathname === '/api/conversations/cancel') {
        writeJson(res, 200, await invokeHandler('cancelConversation', body));
        return;
      }
      if (pathname === '/api/shell/command') {
        writeJson(res, 200, await invokeHandler('shellCommand', body));
        return;
      }

      writeJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const code = Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;
      writeJson(res, code, { ok: false, error: String(err?.message || err || 'Internal error') });
    }
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectPromise);
      resolvePromise();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}`;
  const startedAt = new Date().toISOString();
  const bridgeInfo = {
    port,
    url,
    token,
    pid: process.pid,
    startedAt
  };

  if (infoFilePath) {
    writeAtomicBridgeFile(infoFilePath, bridgeInfo);
  }

  if (heartbeatMs > 0) {
    heartbeatTimer = setInterval(() => {
      for (const res of [...sseClients]) {
        if (res.writableEnded || res.destroyed) {
          dropSseClient(res);
          continue;
        }
        try {
          res.write(': heartbeat\n\n');
        } catch {
          dropSseClient(res);
          try { res.end(); } catch {}
        }
      }
    }, heartbeatMs);
    heartbeatTimer.unref?.();
  }

  async function close() {
    if (stopped) return;
    stopped = true;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    for (const res of [...sseClients]) {
      try { res.end(); } catch {}
    }
    sseClients.clear();
    shellSseClients.clear();
    if (infoFilePath) {
      removeOwnedBridgeFile(infoFilePath, token);
    }
    await new Promise(resolvePromise => {
      server.close(() => resolvePromise());
      server.closeAllConnections?.();
    });
  }

  return {
    port,
    url,
    token,
    pid: process.pid,
    startedAt,
    bridgeInfoPath: infoFilePath,
    server,
    broadcast,
    clientCount: () => sseClients.size,
    shellClientCount: () => shellSseClients.size,
    isShellConnected: () => shellSseClients.size > 0,
    close
  };
}
