import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { dirname, join } from 'node:path';
import tls from 'node:tls';
import { pluginDataDir } from './paths.mjs';
import { DEFAULT_PROXY_BYPASS, normalizeProxyBypass, openProxyTunnel, parseProxyUrl } from './proxy.mjs';
import {
  maskTechnicalMarkdown,
  translateGoogleGtx,
  translateGoogleHtml,
  translateMicrosoftEdge,
  unmaskTechnicalMarkdown
} from './translator.mjs';

export const DEFAULT_MACHINE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
export const MAX_PROXY_RESPONSE_BYTES = 8 * 1024 * 1024;

const CACHE_FILE = 'marketplace-i18n-cache.json';
const DEFAULT_MAX_CONCURRENT = 3;
const DEFAULT_MAX_CACHE_ENTRIES = 400;
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_TITLE_ITEMS = 24;
const MAX_BATCH_ITEMS = 48;
const MAX_BATCH_ITEM_CHARS = 1600;
const MACHINE_BATCH_CHUNK_ITEMS = 16;
const MACHINE_BATCH_CHUNK_CHARS = 1800;
const MACHINE_GET_LIMIT = 1500;
const MACHINE_CHUNK_LIMIT = 4000;

const METADATA_HOSTS = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  'metadata.tencentyun.com',
  'instance-data',
  'instance-data.ec2.internal',
  '169.254.169.254',
  '169.254.170.2',
  '100.100.100.200',
  'fd00:ec2::254'
]);

const UNSAFE_URL_CHARS = /[\x00-\x1f\x7f\s]/;
const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/g;
const KANA_CHAR_RE = /[\u3040-\u30ff]/;
const LATIN_CHAR_RE = /[A-Za-z]/g;

function normalizeHost(hostname = '') {
  return String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
}

function extractMappedIpv4(host) {
  const dotted = host.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dotted) return dotted[1];
  const hex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return '';
}

function parseIpv4Octets(ip) {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return parts;
}

function isBlockedMetadataHost(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return true;
  if (METADATA_HOSTS.has(host) || host.endsWith('.metadata.google.internal')) return true;

  const mappedV4 = extractMappedIpv4(host);
  const v4 = parseIpv4Octets(mappedV4 || host);
  if (v4) {
    const [a, b, c, d] = v4;
    if (a === 169 && b === 254) return true;
    if (a === 0 && b === 0 && c === 0 && d === 0) return true;
    if (a === 100 && b === 100 && c === 100 && d === 200) return true;
    return false;
  }

  if (host === '::' || host === '0:0:0:0:0:0:0:0') return true;
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
  if (host.startsWith('fd00:ec2:')) return true;
  return false;
}

export function validateUpstreamUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2048 || UNSAFE_URL_CHARS.test(trimmed)) {
    throw new Error('上游接口地址格式无效');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('上游接口地址无法解析');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不允许的协议: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('接口地址不允许内嵌账号密码');
  }
  if (!parsed.hostname || isBlockedMetadataHost(parsed.hostname)) {
    throw new Error('目标主机被安全策略拦截（SSRF 防护）');
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.origin}${pathname}`;
  return { url: normalized, hostname: normalizeHost(parsed.hostname) };
}

export function isPrimarilyCjk(text = '') {
  const str = String(text || '').trim();
  if (!str) return false;
  if (KANA_CHAR_RE.test(str)) return false;
  const cjkCount = (str.match(CJK_CHAR_RE) || []).length;
  if (cjkCount === 0) return false;
  const latinCount = (str.match(LATIN_CHAR_RE) || []).length;
  if (latinCount === 0) return true;
  return cjkCount / (cjkCount + latinCount) >= 0.4;
}

function writeJsonAtomic(filePath, data) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const payload = JSON.stringify(data, null, 2) + '\n';
  writeFileSync(tmpPath, payload, 'utf8');
  renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function shouldBypassProxy(targetHost, bypassList = DEFAULT_PROXY_BYPASS) {
  const host = normalizeHost(targetHost);
  if (!host) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  const entries = String(bypassList || '')
    .split(/[,;\s]+/)
    .map(item => normalizeHost(item))
    .filter(Boolean);
  for (const rule of entries) {
    if (rule === '*') return true;
    if (rule === host) return true;
    if (rule.startsWith('.') && host.endsWith(rule)) return true;
    if (rule.startsWith('*.') && host.endsWith(rule.slice(1))) return true;
  }
  return false;
}

function resolveActiveProxy(getSettings, env = process.env) {
  const settings = typeof getSettings === 'function' ? (getSettings() || {}) : {};
  const settingsUrl = settings.proxyEnabled && typeof settings.proxyUrl === 'string' ? settings.proxyUrl.trim() : '';
  const envRaw = env?.HTTPS_PROXY || env?.https_proxy || env?.HTTP_PROXY || env?.http_proxy || env?.ALL_PROXY || env?.all_proxy || '';
  const url = settingsUrl || (typeof envRaw === 'string' ? envRaw.trim() : '');
  const bypass = settingsUrl ? settings.proxyBypass : env?.NO_PROXY || env?.no_proxy;
  return { active: Boolean(url), url, bypass: normalizeProxyBypass(bypass ?? DEFAULT_PROXY_BYPASS) || DEFAULT_PROXY_BYPASS };
}

export async function fetchViaProxy(targetUrlStr, init = {}, proxyUrl, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (init?.signal?.aborted) {
    throw new Error('请求已取消');
  }
  const target = new URL(targetUrlStr);
  const proxy = parseProxyUrl(proxyUrl);
  const isTargetHttps = target.protocol === 'https:';
  const targetPort = target.port ? Number(target.port) : (isTargetHttps ? 443 : 80);
  const targetHost = normalizeHost(target.hostname);

  let customSocket = null;
  if (proxy.socks || isTargetHttps) {
    const rawSocket = await openProxyTunnel(proxy, { targetHost, targetPort, timeoutMs, signal: init?.signal }).catch(error => {
      if (init?.signal?.aborted) throw new Error('请求已取消', { cause: error });
      throw error;
    });
    if (init?.signal?.aborted) {
      rawSocket.on('error', () => {});
      try { rawSocket.destroy(); } catch {}
      throw new Error('请求已取消');
    }
    customSocket = isTargetHttps ? tls.connect({ socket: rawSocket, servername: targetHost }) : rawSocket;
  }

  const tunnelAgent = customSocket ? new (isTargetHttps ? https.Agent : http.Agent)() : null;
  if (tunnelAgent) tunnelAgent.createConnection = () => customSocket;
  let abortHandler;
  return new Promise((resolve, reject) => {
    let settled = false;
    const maxResponseBytes = Math.max(1024, Number(init?.maxResponseBytes) || MAX_PROXY_RESPONSE_BYTES);
    const reqHeaders = { ...(init.headers || {}) };
    let reqOpts;
    let client;

    const fail = err => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err || '上游请求失败')));
    };

    const finish = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    if (customSocket) {
      client = isTargetHttps ? https : http;
      reqOpts = {
        method: init.method || 'GET',
        host: targetHost,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        headers: reqHeaders,
        agent: tunnelAgent
      };
    } else {
      client = proxy.url.protocol === 'https:' ? https : http;
      const proxyHost = normalizeHost(proxy.url.hostname);
      const proxyPort = Number(proxy.url.port) || (proxy.url.protocol === 'https:' ? 443 : 80);
      if (proxy.authentication) reqHeaders['Proxy-Authorization'] = proxy.authentication;
      reqHeaders.Host = target.host;
      reqOpts = {
        method: init.method || 'GET',
        host: proxyHost,
        port: proxyPort,
        path: target.href,
        headers: reqHeaders,
        agent: false
      };
    }

    const req = client.request(reqOpts, res => {
      const status = res.statusCode || 0;
      if (init.redirect === 'error' && status >= 300 && status < 400 && res.headers.location) {
        fail(new Error('请求被重定向，已按安全策略中止'));
        res.resume();
        req.destroy();
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      let ended = false;
      res.on('data', chunk => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxResponseBytes) {
          fail(new Error(`上游响应体超过上限 (${maxResponseBytes} 字节)`));
          res.destroy();
          req.destroy();
          return;
        }
        chunks.push(buf);
      });
      res.on('error', err => {
        fail(err);
        req.destroy();
      });
      res.on('aborted', () => {
        if (!ended) {
          fail(new Error('上游响应流异常中断'));
          req.destroy();
        }
      });
      res.on('close', () => {
        if (!ended && !settled) {
          fail(new Error('上游响应流提前关闭'));
          req.destroy();
        }
      });
      res.on('end', () => {
        ended = true;
        if (settled) return;
        const rawText = Buffer.concat(chunks, totalBytes).toString('utf8');
        finish({
          ok: status >= 200 && status < 300,
          status,
          statusText: res.statusMessage || '',
          headers: new Headers(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')])),
          async text() { return rawText; },
          async json() { return JSON.parse(rawText); }
        });
      });
    });

    req.on('error', err => fail(err));

    req.setTimeout(timeoutMs, () => {
      const err = new Error('上游请求超时');
      fail(err);
      req.destroy(err);
    });

    if (init.signal) {
      abortHandler = () => {
        const err = new Error('请求已取消');
        fail(err);
        req.destroy(err);
      };
      if (init.signal.aborted) {
        abortHandler();
        return;
      }
      init.signal.addEventListener('abort', abortHandler, { once: true });
    }

    if (init.body !== undefined && init.body !== null) {
      req.end(init.body);
    } else {
      req.end();
    }
  }).finally(() => {
    if (abortHandler) init.signal.removeEventListener('abort', abortHandler);
    tunnelAgent?.destroy();
    customSocket?.destroy();
  });
}

function splitTextForMachine(text, limit = MACHINE_CHUNK_LIMIT) {
  if (text.length <= limit) return [text];
  const chunks = [];
  let remaining = text;
  while (remaining.length > limit) {
    let cut = remaining.lastIndexOf('\n\n', limit);
    if (cut < Math.floor(limit * 0.4)) cut = remaining.lastIndexOf('\n', limit);
    if (cut < Math.floor(limit * 0.4)) cut = remaining.lastIndexOf(' ', limit);
    if (cut <= 0) cut = limit;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

function parseGoogleTranslatePayload(payload) {
  if (typeof payload === 'string') return payload;
  if (Array.isArray(payload) && Array.isArray(payload[0])) {
    const out = [];
    for (const seg of payload[0]) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') out.push(seg[0]);
    }
    return out.join('');
  }
  if (payload && typeof payload === 'object' && typeof payload.translated === 'string') {
    return payload.translated;
  }
  throw new Error('机器翻译响应格式异常');
}

export function createThoughtTranslator(
  dataDir = pluginDataDir(),
  {
    getSettings,
    fetchImpl = globalThis.fetch,
    machineEndpoint = DEFAULT_MACHINE_ENDPOINT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxConcurrent = DEFAULT_MAX_CONCURRENT,
    maxCacheEntries = DEFAULT_MAX_CACHE_ENTRIES,
    cacheFile = CACHE_FILE
  } = {}
) {
  const resolvedDir = String(dataDir || pluginDataDir());
  const safeCacheFile = String(cacheFile || CACHE_FILE).replace(/[\\/]/g, '_') || CACHE_FILE;
  const cachePath = join(resolvedDir, safeCacheFile);
  const concurrencyCap = Math.max(1, Number.isInteger(maxConcurrent) ? maxConcurrent : DEFAULT_MAX_CONCURRENT);
  const cacheCap = Math.max(1, Number.isInteger(maxCacheEntries) ? maxCacheEntries : DEFAULT_MAX_CACHE_ENTRIES);
  const reqTimeoutMs = Math.max(500, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);

  const loadCacheMap = () => {
    const map = new Map();
    const raw = readJsonSafe(cachePath, null);
    if (!raw || typeof raw !== 'object') return map;
    const entries = Array.isArray(raw.entries) ? raw.entries : [];
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const [key, val] = entry;
      if (typeof key !== 'string' || !val || typeof val.translated !== 'string') continue;
      map.set(key, {
        translated: val.translated,
        mode: String(val.mode || 'machine'),
        model: String(val.model || ''),
        updatedAt: Number(val.updatedAt) || 0
      });
    }
    while (map.size > cacheCap) {
      map.delete(map.keys().next().value);
    }
    return map;
  };

  const cache = loadCacheMap();

  const persistCache = () => {
    try {
      writeJsonAtomic(cachePath, { version: 1, entries: [...cache.entries()] });
    } catch { /* Best effort persistence. */ }
  };

  const cacheGet = key => {
    if (!cache.has(key)) return null;
    const entry = cache.get(key);
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  };

  const cacheSet = (key, value) => {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { ...value, updatedAt: Date.now() });
    while (cache.size > cacheCap) {
      cache.delete(cache.keys().next().value);
    }
    persistCache();
  };

  let activeRequests = 0;
  const queue = [];
  const inFlight = new Map();

  const runWithConcurrency = fn => new Promise((resolve, reject) => {
    const start = () => {
      activeRequests++;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          activeRequests--;
          const next = queue.shift();
          if (next) next();
        });
    };
    if (activeRequests < concurrencyCap) start();
    else queue.push(start);
  });

  const doFetch = async (urlStr, init = {}) => {
    const checked = validateUpstreamUrl(urlStr);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('请求超时')), reqTimeoutMs);
    const mergedInit = {
      ...init,
      redirect: 'error',
      signal: controller.signal
    };
    try {
      const proxy = resolveActiveProxy(getSettings);
      if (fetchImpl === globalThis.fetch && proxy.active && !shouldBypassProxy(checked.hostname, proxy.bypass)) {
        return await fetchViaProxy(urlStr, mergedInit, proxy.url, reqTimeoutMs);
      }
      return await fetchImpl(urlStr, mergedInit);
    } finally {
      clearTimeout(timer);
    }
  };

  const runMachineTranslateChunk = async (chunk, targetLang) => {
    if (machineEndpoint === DEFAULT_MACHINE_ENDPOINT && fetchImpl === globalThis.fetch) {
      const proxy = resolveActiveProxy(getSettings);
      const { masked, tokens } = maskTechnicalMarkdown(chunk);
      const opts = {
        dataDir: resolvedDir,
        ...(proxy.active ? { proxyUrl: proxy.url, bypass: proxy.bypass } : {}),
        timeoutMs: reqTimeoutMs
      };
      let lastErr = null;
      for (const fn of [translateGoogleHtml, translateGoogleGtx, translateMicrosoftEdge]) {
        try {
          const out = await fn(masked, targetLang, opts);
          const restored = unmaskTechnicalMarkdown(out, tokens);
          if (restored.ok) return restored.text;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) throw lastErr;
    }
    const endpoint = validateUpstreamUrl(machineEndpoint).url;
    const baseParams = new URLSearchParams({
      client: 'gtx',
      sl: 'auto',
      tl: targetLang,
      dt: 't'
    });
    let response;
    if (chunk.length <= MACHINE_GET_LIMIT) {
      baseParams.set('q', chunk);
      response = await doFetch(`${endpoint}?${baseParams.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });
    } else {
      response = await doFetch(`${endpoint}?${baseParams.toString()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json'
        },
        body: new URLSearchParams({ q: chunk }).toString()
      });
    }
    if (!response?.ok) {
      throw new Error(`机器翻译接口返回 HTTP ${response?.status || 'unknown'}`);
    }
    const data = await response.json();
    return parseGoogleTranslatePayload(data);
  };

  const runMachineTranslate = async (text, targetLang) => {
    const chunks = splitTextForMachine(text, MACHINE_CHUNK_LIMIT);
    const parts = [];
    for (const chunk of chunks) {
      parts.push(await runMachineTranslateChunk(chunk, targetLang));
    }
    return parts.join('');
  };

  // Keep the existing keys so cached marketplace translations remain usable.
  const makeCacheKey = (text, targetLang) => createHash('sha256')
    .update(JSON.stringify(['machine', targetLang, 'technical', '', '', 'google-gtx', text]))
    .digest('hex');

  const cacheTranslation = (key, translated) => cacheSet(key, { translated, mode: 'machine', model: 'google-gtx' });

  async function translate(text, targetLang) {
    const cacheKey = makeCacheKey(text, targetLang);
    const hit = cacheGet(cacheKey);
    if (hit) return hit.translated;
    const pending = inFlight.get(cacheKey);
    if (pending) return pending;

    const task = runWithConcurrency(async () => {
      const translated = await runMachineTranslate(text, targetLang);
      cacheTranslation(cacheKey, translated);
      return translated;
    });
    inFlight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlight.delete(cacheKey);
    }
  }

  async function translateTitles({ items = [], targetLang = 'zh-CN' } = {}) {
    const normalizedLang = String(targetLang || 'zh-CN').trim() || 'zh-CN';
    const skipCjk = normalizedLang.toLowerCase().startsWith('zh');
    const list = Array.isArray(items) ? items : [];
    const selected = [];
    for (const item of list) {
      if (selected.length >= MAX_TITLE_ITEMS) break;
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim();
      const title = String(item.title || '').trim();
      if (!id || !title) continue;
      if (skipCjk && isPrimarilyCjk(title)) continue;
      selected.push({ id, title });
    }

    if (selected.length === 0) {
      return { ok: true, translations: {} };
    }

    const translations = {};
    let firstError = null;
    const settled = await Promise.allSettled(selected.map(async ({ id, title }) => {
      const translated = await translate(title, normalizedLang);
      return { id, translated: translated.replace(/\r?\n/g, ' ').trim() };
    }));

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        if (outcome.value.translated) {
          translations[outcome.value.id] = outcome.value.translated;
        }
      } else if (!firstError) {
        firstError = outcome.reason;
      }
    }

    if (Object.keys(translations).length === 0 && firstError) {
      throw firstError;
    }
    return { ok: true, translations };
  }

  async function translateBatch({ texts = [], targetLang = 'zh-CN' } = {}) {
    const normalizedLang = String(targetLang || 'zh-CN').trim() || 'zh-CN';
    const skipCjk = normalizedLang.toLowerCase().startsWith('zh');
    const list = Array.isArray(texts) ? texts : [];

    const translations = {};
    const uncached = [];
    const seen = new Set();

    for (const raw of list) {
      if (seen.size >= MAX_BATCH_ITEMS) break;
      if (typeof raw !== 'string') continue;
      const text = raw.trim();
      if (!text || text.length > MAX_BATCH_ITEM_CHARS || seen.has(text)) continue;
      seen.add(text);
      if (skipCjk && isPrimarilyCjk(text)) continue;

      const cacheKey = makeCacheKey(text, normalizedLang);
      const hit = cacheGet(cacheKey);
      if (hit && hit.translated) {
        translations[text] = hit.translated;
      } else {
        uncached.push({ text, cacheKey });
      }
    }

    if (uncached.length === 0) {
      return { ok: true, translations };
    }

    let firstError = null;
    const fallbackItems = [];

    const singleLine = [];
    for (const entry of uncached) {
      if (entry.text.includes('\n') || entry.text.includes('\r')) fallbackItems.push(entry);
      else singleLine.push(entry);
    }

    const groups = [];
    let curGroup = [];
    let curChars = 0;
    for (const entry of singleLine) {
      const nextChars = curChars + (curGroup.length ? 1 : 0) + entry.text.length;
      if (curGroup.length >= MACHINE_BATCH_CHUNK_ITEMS || (curGroup.length > 0 && nextChars > MACHINE_BATCH_CHUNK_CHARS)) {
        groups.push(curGroup);
        curGroup = [entry];
        curChars = entry.text.length;
      } else {
        curGroup.push(entry);
        curChars = nextChars;
      }
    }
    if (curGroup.length) groups.push(curGroup);

    const groupOutcomes = await Promise.allSettled(groups.map(group => {
      if (group.length === 1) {
        return translate(group[0].text, normalizedLang).then(text => ({ group, parts: [text.trim()] }));
      }
      return runWithConcurrency(async () => {
        const joined = group.map(item => item.text).join('\n');
        const rawOut = await runMachineTranslate(joined, normalizedLang);
        const parts = rawOut.split(/\r?\n/).map(line => line.trim());
        return { group, parts };
      });
    }));

    for (let i = 0; i < groupOutcomes.length; i++) {
      const outcome = groupOutcomes[i];
      const group = groups[i];
      if (outcome.status === 'fulfilled') {
        const { parts } = outcome.value;
        if (parts.length === group.length && parts.every(Boolean)) {
          for (let j = 0; j < group.length; j++) {
            const item = group[j];
            const translated = parts[j];
            cacheTranslation(item.cacheKey, translated);
            translations[item.text] = translated;
          }
        } else {
          fallbackItems.push(...group);
        }
      } else {
        if (!firstError) firstError = outcome.reason;
        if (group.length > 1) fallbackItems.push(...group);
      }
    }

    if (fallbackItems.length > 0) {
      const settled = await Promise.allSettled(fallbackItems.map(async item => {
        const translated = await translate(item.text, normalizedLang);
        return { text: item.text, translated: translated.trim() };
      }));
      for (const outcome of settled) {
        if (outcome.status === 'fulfilled' && outcome.value.translated) {
          translations[outcome.value.text] = outcome.value.translated;
        } else if (outcome.status === 'rejected' && !firstError) {
          firstError = outcome.reason;
        }
      }
    }

    if (Object.keys(translations).length === 0 && firstError) {
      throw firstError;
    }
    return { ok: true, translations };
  }

  return { translateTitles, translateBatch };
}
