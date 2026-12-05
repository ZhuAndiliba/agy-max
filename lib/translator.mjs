import { createProxyFetcher } from './proxy.mjs';
const DEFAULT_BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const GOOGLE_HTML_URL = 'https://translate-pa.googleapis.com/v1/translateHtml';
// Public Chrome Translate (wt_lib) client identifier; not a private GCP API key.
const GOOGLE_HTML_API_KEY = 'AIzaSy' + 'ATBXajvzQLTDHEQbcpq0Ihe0vWDHmO520'; // gitleaks:allow
const GOOGLE_GTX_BASE_URL = 'https://translate.googleapis.com/translate_a/single';
const EDGE_TRANSLATE_BASE_URL = 'https://edge.microsoft.com/translate/translatetext';

const LANG_MAP = Object.freeze({
  'zh-CN': Object.freeze({ lang: 'zh-CN', google: 'zh-CN', edge: 'zh-Hans', label: 'Simplified Chinese' }),
  'zh-TW': Object.freeze({ lang: 'zh-TW', google: 'zh-TW', edge: 'zh-Hant', label: 'Traditional Chinese' }),
  yue: Object.freeze({ lang: 'zh-TW', google: 'zh-TW', edge: 'zh-Hant', label: 'Traditional Chinese (Cantonese)' }),
  en: Object.freeze({ lang: 'en', google: 'en', edge: 'en', label: 'English' }),
  fr: Object.freeze({ lang: 'fr', google: 'fr', edge: 'fr', label: 'French' }),
  ja: Object.freeze({ lang: 'ja', google: 'ja', edge: 'ja', label: 'Japanese' }),
  ko: Object.freeze({ lang: 'ko', google: 'ko', edge: 'ko', label: 'Korean' }),
  de: Object.freeze({ lang: 'de', google: 'de', edge: 'de', label: 'German' }),
  es: Object.freeze({ lang: 'es', google: 'es', edge: 'es', label: 'Spanish' }),
  ru: Object.freeze({ lang: 'ru', google: 'ru', edge: 'ru', label: 'Russian' }),
  vi: Object.freeze({ lang: 'vi', google: 'vi', edge: 'vi', label: 'Vietnamese' })
});

function matchTargetLocale(raw = '') {
  const clean = String(raw || '').trim().replace(/\..*$/, '').replace(/_/g, '-');
  if (!clean) return 'zh-CN';
  const lower = clean.toLowerCase();
  if (lower === 'yue' || lower.startsWith('yue-')) return 'yue';
  if (lower.startsWith('zh')) {
    if (/-(tw|hk|mo|hant)\b/.test(lower)) return 'zh-TW';
    return 'zh-CN';
  }
  const primary = lower.split('-')[0];
  if (Object.hasOwn(LANG_MAP, primary)) return primary;
  return 'en';
}

export function mapTargetLang(lang) {
  const raw = typeof lang === 'string' ? lang.trim() : '';
  if (!raw) return LANG_MAP['zh-CN'];
  if (Object.hasOwn(LANG_MAP, raw)) return LANG_MAP[raw];
  const matched = matchTargetLocale(raw);
  return LANG_MAP[matched] || LANG_MAP.en;
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const NAMED_HTML_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
});

function unescapeHtmlOnce(text) {
  return String(text || '').replace(/&(amp|lt|gt|quot|apos|nbsp|#(\d+)|#x([0-9a-fA-F]+));/gi, (full, body, dec, hex) => {
    if (dec !== undefined) {
      const code = Number.parseInt(dec, 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return full; }
      }
      return full;
    }
    if (hex !== undefined) {
      const code = Number.parseInt(hex, 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return full; }
      }
      return full;
    }
    const lower = String(body || '').toLowerCase();
    return Object.hasOwn(NAMED_HTML_ENTITIES, lower) ? NAMED_HTML_ENTITIES[lower] : full;
  });
}

function createAbortError(reason) {
  if (reason instanceof Error && reason.name === 'AbortError') return reason;
  const err = new Error(typeof reason === 'string' && reason ? reason : 'Request aborted');
  err.name = 'AbortError';
  err.code = 'ABORT_ERR';
  return err;
}

function createScopedSignal(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  let onParentAbort = null;

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(createAbortError(parentSignal.reason));
    } else {
      onParentAbort = () => controller.abort(createAbortError(parentSignal.reason));
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0 && !controller.signal.aborted) {
    timer = setTimeout(() => {
      const err = new Error(`Translation request timed out after ${timeoutMs}ms`);
      err.name = 'TimeoutError';
      err.code = 'TIMEOUT';
      controller.abort(err);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  return {
    signal: controller.signal,
    cleanup() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (parentSignal && onParentAbort) {
        parentSignal.removeEventListener('abort', onParentAbort);
        onParentAbort = null;
      }
    }
  };
}

function resolveFreeFetcher({ fetcher, home, env, dataDir, proxyUrl, bypass } = {}) {
  if (typeof fetcher === 'function') return fetcher;
  return createProxyFetcher({ home, env, dataDir, proxyUrl, bypass });
}

async function readJsonSafe(res) {
  if (typeof res?.json === 'function') {
    return await res.json();
  }
  if (typeof res?.text === 'function') {
    return JSON.parse(await res.text());
  }
  throw new Error('Translation response cannot be read as JSON');
}

const HR_LINE_RE = /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*$/;
const FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;
const INLINE_CODE_RE = /(`+)([^\n]*?)\1/g;
const URL_RE = /https?:\/\/[^\s<>"'`\])]+/g;
const WIN_PATH_RE = /\b[A-Za-z]:\\(?:[^\s"'`<>|*?]+\\)*[^\s"'`<>|*?]+|\b[A-Za-z]:\/(?:[^\s"'`<>|*?]+\/)+[^\s"'`<>|*?]+/g;
const POSIX_OR_REL_PATH_RE = /(?<![A-Za-z0-9_.:])(?:(?:\.\.?|~)\/[^\s"'`<>),;:!?]+|\/(?:Users|home|etc|var|tmp|opt|usr|bin|lib|src|app|mnt|proc|dev|Applications|Library|System|Volumes)(?:\/[^\s"'`<>),;:!?]+)+|(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z][A-Za-z0-9]{0,7})(?![A-Za-z0-9_/-])/g;

function trimUrlTrailingPunctuation(rawUrl) {
  let url = rawUrl;
  let suffix = '';
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,;:!?]/.test(last)) {
      suffix = last + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        suffix = last + suffix;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, suffix };
}

export function maskTechnicalMarkdown(text) {
  const input = String(text ?? '');
  if (!input) {
    return { masked: '', tokens: [] };
  }

  const usedIndices = new Set();
  for (const match of input.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    usedIndices.add(Number(match[1]));
  }

  let nextIdx = 0;
  const tokens = [];
  const register = (value, kind) => {
    while (usedIndices.has(nextIdx)) nextIdx += 1;
    const index = nextIdx;
    usedIndices.add(index);
    nextIdx += 1;
    const placeholder = `{{${index}}}`;
    tokens.push({ index, placeholder, value, kind });
    return placeholder;
  };

  const lines = input.split('\n');
  const outLines = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const openMatch = FENCE_OPEN_RE.exec(line);
    if (openMatch) {
      const fenceChar = openMatch[2][0];
      const fenceLen = openMatch[2].length;
      const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${fenceLen},}[ \\t]*$`);
      const blockLines = [line];
      i += 1;
      while (i < lines.length) {
        blockLines.push(lines[i]);
        if (closeRe.test(lines[i])) {
          i += 1;
          break;
        }
        i += 1;
      }
      outLines.push(register(blockLines.join('\n'), 'fenced-code'));
      continue;
    }
    if (HR_LINE_RE.test(line)) {
      outLines.push(register(line, 'hr'));
      i += 1;
      continue;
    }
    outLines.push(line);
    i += 1;
  }

  let masked = outLines.join('\n');
  masked = masked.replace(INLINE_CODE_RE, match => register(match, 'inline-code'));
  masked = masked.replace(URL_RE, match => {
    const { url, suffix } = trimUrlTrailingPunctuation(match);
    if (!url) return match;
    return `${register(url, 'url')}${suffix}`;
  });
  masked = masked.replace(WIN_PATH_RE, match => register(match, 'file-path'));
  masked = masked.replace(POSIX_OR_REL_PATH_RE, match => register(match, 'file-path'));

  return { masked, tokens };
}

export function unmaskTechnicalMarkdown(text, tokens = []) {
  const input = String(text ?? '');
  const list = Array.isArray(tokens) ? tokens : [];
  if (!list.length) {
    return {
      text: input,
      ok: true,
      intact: true,
      missing: [],
      restoredCount: 0,
      totalCount: 0
    };
  }

  const byIndex = new Map();
  for (const item of list) {
    if (item && Number.isInteger(item.index) && typeof item.value === 'string') {
      byIndex.set(item.index, item);
    }
  }

  const found = new Set();
  const restored = input.replace(/(?:\{\s*\{|｛\s*｛)\s*(\d+)\s*(?:\}\s*\}|｝\s*｝)/g, (full, rawIndex) => {
    const idx = Number(rawIndex);
    const entry = byIndex.get(idx);
    if (!entry) return full;
    found.add(idx);
    return entry.value;
  });

  const missing = [];
  for (const item of list) {
    if (!found.has(item.index)) {
      missing.push(item);
    }
  }

  return {
    text: restored,
    ok: missing.length === 0,
    intact: missing.length === 0,
    missing,
    restoredCount: found.size,
    totalCount: list.length
  };
}

export async function translateGoogleHtml(text, targetLang, {
  fetcher,
  home,
  env,
  dataDir,
  proxyUrl,
  bypass,
  signal,
  timeoutMs = 10000
} = {}) {
  const { google: googleLang } = mapTargetLang(targetLang);
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  const escapedHtml = escapeHtml(normalized).replace(/\n/g, '<br>');
  const fetchFn = resolveFreeFetcher({ fetcher, home, env, dataDir, proxyUrl, bypass });
  const scoped = createScopedSignal(signal, timeoutMs);

  try {
    if (scoped.signal.aborted) throw createAbortError(scoped.signal.reason);
    const res = await fetchFn(GOOGLE_HTML_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json+protobuf',
        'X-Goog-API-Key': GOOGLE_HTML_API_KEY,
        'User-Agent': DEFAULT_BROWSER_UA
      },
      body: JSON.stringify([[[escapedHtml], 'auto', googleLang], 'wt_lib']),
      signal: scoped.signal,
      timeoutMs
    });
    if (!res?.ok) {
      throw new Error(`Google translateHtml failed with HTTP ${Number(res?.status) || 0}`);
    }
    const data = await readJsonSafe(res);
    const rawTranslated = Array.isArray(data?.[0])
      ? data[0][0]
      : (typeof data?.[0] === 'string' ? data[0] : null);
    if (typeof rawTranslated !== 'string') {
      throw new Error('Google translateHtml returned an unexpected payload');
    }
    const withNewlines = rawTranslated.replace(/<br\s*\/?>/gi, '\n');
    return unescapeHtmlOnce(withNewlines);
  } catch (err) {
    if (err?.name === 'AbortError' || scoped.signal.aborted) {
      throw createAbortError(scoped.signal.reason || err);
    }
    throw err;
  } finally {
    scoped.cleanup();
  }
}

export async function translateGoogleGtx(text, targetLang, {
  fetcher,
  home,
  env,
  dataDir,
  proxyUrl,
  bypass,
  signal,
  timeoutMs = 10000
} = {}) {
  const { google: googleLang } = mapTargetLang(targetLang);
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  const fetchFn = resolveFreeFetcher({ fetcher, home, env, dataDir, proxyUrl, bypass });
  const scoped = createScopedSignal(signal, timeoutMs);
  const url = `${GOOGLE_GTX_BASE_URL}?client=gtx&sl=auto&tl=${encodeURIComponent(googleLang)}&dt=t`;

  try {
    if (scoped.signal.aborted) throw createAbortError(scoped.signal.reason);
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': DEFAULT_BROWSER_UA
      },
      body: `q=${encodeURIComponent(normalized)}`,
      signal: scoped.signal,
      timeoutMs
    });
    if (!res?.ok) {
      throw new Error(`Google GTX translate failed with HTTP ${Number(res?.status) || 0}`);
    }
    const data = await readJsonSafe(res);
    if (!Array.isArray(data?.[0])) {
      throw new Error('Google GTX translate returned an unexpected payload');
    }
    let out = '';
    for (const seg of data[0]) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') {
        out += seg[0];
      }
    }
    return out;
  } catch (err) {
    if (err?.name === 'AbortError' || scoped.signal.aborted) {
      throw createAbortError(scoped.signal.reason || err);
    }
    throw err;
  } finally {
    scoped.cleanup();
  }
}

export async function translateMicrosoftEdge(text, targetLang, {
  fetcher,
  home,
  env,
  dataDir,
  proxyUrl,
  bypass,
  signal,
  timeoutMs = 10000
} = {}) {
  const { edge: edgeLang } = mapTargetLang(targetLang);
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  const escapedText = escapeHtml(normalized);
  const fetchFn = resolveFreeFetcher({ fetcher, home, env, dataDir, proxyUrl, bypass });
  const scoped = createScopedSignal(signal, timeoutMs);
  const url = `${EDGE_TRANSLATE_BASE_URL}?from=&to=${encodeURIComponent(edgeLang)}&isEnterpriseClient=false`;

  try {
    if (scoped.signal.aborted) throw createAbortError(scoped.signal.reason);
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': DEFAULT_BROWSER_UA
      },
      body: JSON.stringify([escapedText]),
      signal: scoped.signal,
      timeoutMs
    });
    if (!res?.ok) {
      throw new Error(`Microsoft Edge translate failed with HTTP ${Number(res?.status) || 0}`);
    }
    const data = await readJsonSafe(res);
    let rawTranslated = null;
    if (Array.isArray(data)) {
      if (typeof data[0] === 'string') {
        rawTranslated = data[0];
      } else if (typeof data[0]?.translations?.[0]?.text === 'string') {
        rawTranslated = data[0].translations[0].text;
      }
    }
    if (typeof rawTranslated !== 'string') {
      throw new Error('Microsoft Edge translate returned an unexpected payload');
    }
    return unescapeHtmlOnce(rawTranslated);
  } catch (err) {
    if (err?.name === 'AbortError' || scoped.signal.aborted) {
      throw createAbortError(scoped.signal.reason || err);
    }
    throw err;
  } finally {
    scoped.cleanup();
  }
}

// Batch variants: one POST carries many short texts. Ported from agy-powertools v2.17.2 (MIT).
