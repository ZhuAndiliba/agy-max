import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const WALLPAPER_FILE = 'optics-wallpaper.json';
const DATA_URL_RE = /^data:image\/(?:webp|png|jpeg|jpg|gif);base64,[A-Za-z0-9+/=]+$/;
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const MAX_DATA_URL_CHARS = 1_750_000;

function sanitizeSwatches(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const primary = typeof item.primary === 'string' && HEX_RE.test(item.primary.trim()) ? item.primary.trim().toUpperCase() : '';
    if (!primary) continue;
    const lightPrimary = typeof item.lightPrimary === 'string' && HEX_RE.test(item.lightPrimary.trim()) ? item.lightPrimary.trim().toUpperCase() : primary;
    const aura2 = typeof item.aura2 === 'string' && HEX_RE.test(item.aura2.trim()) ? item.aura2.trim().toUpperCase() : primary;
    const lightAura2 = typeof item.lightAura2 === 'string' && HEX_RE.test(item.lightAura2.trim()) ? item.lightAura2.trim().toUpperCase() : aura2;
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 24) : '';
    out.push({ label, primary, lightPrimary, aura2, lightAura2 });
  }
  return out;
}

export async function registerModule(bus, ctx = {}) {
  bus.on('optics.active', 'optics', () => true);

  const filePath = ctx?.dataDir ? join(ctx.dataDir, WALLPAPER_FILE) : '';
  let cached = undefined;

  const readStored = () => {
    if (cached !== undefined) return cached;
    if (!filePath || !existsSync(filePath)) {
      cached = null;
      return null;
    }
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed.dataUrl === 'string' && DATA_URL_RE.test(parsed.dataUrl) && parsed.dataUrl.length <= MAX_DATA_URL_CHARS) {
        cached = {
          hasWallpaper: true,
          dataUrl: parsed.dataUrl,
          name: typeof parsed.name === 'string' ? parsed.name.slice(0, 80) : '',
          tone: parsed.tone === 'light' ? 'light' : (parsed.tone === 'dark' ? 'dark' : ''),
          portrait: typeof parsed.portrait === 'boolean' ? parsed.portrait : null,
          swatches: sanitizeSwatches(parsed.swatches),
          updatedAt: Number(parsed.updatedAt) || 0
        };
        return cached;
      }
    } catch {}
    cached = null;
    return null;
  };

  bus.registerRpc('optics', 'optics.wallpaperGet', async () => {
    const cur = readStored();
    return cur || { hasWallpaper: false, dataUrl: '', name: '', swatches: [], updatedAt: 0 };
  });

  bus.registerRpc('optics', 'optics.wallpaperSet', async request => {
    const dataUrl = typeof request?.dataUrl === 'string' ? request.dataUrl.trim() : '';
    if (!dataUrl || !DATA_URL_RE.test(dataUrl)) throw new Error('图片格式无效，请上传 PNG / JPG / WebP 图片');
    if (dataUrl.length > MAX_DATA_URL_CHARS) throw new Error('图片体积过大，请换一张或重试自动压缩');
    const record = {
      hasWallpaper: true,
      dataUrl,
      name: typeof request?.name === 'string' ? request.name.trim().slice(0, 80) : '',
      tone: request?.tone === 'light' ? 'light' : (request?.tone === 'dark' ? 'dark' : ''),
      portrait: typeof request?.portrait === 'boolean' ? request.portrait : null,
      swatches: sanitizeSwatches(request?.swatches),
      updatedAt: Date.now()
    };
    if (filePath) {
      mkdirSync(ctx.dataDir, { recursive: true });
      const tmp = `${filePath}.${randomUUID()}.tmp`;
      try {
        writeFileSync(tmp, JSON.stringify(record) + '\n', { mode: 0o600 });
        renameSync(tmp, filePath);
      } finally {
        try { unlinkSync(tmp); } catch {}
      }
    }
    cached = record;
    return record;
  });

  bus.registerRpc('optics', 'optics.wallpaperClear', async () => {
    cached = null;
    if (filePath) {
      try { unlinkSync(filePath); } catch {}
    }
    return { ok: true, hasWallpaper: false };
  });
}
