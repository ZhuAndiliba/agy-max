import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OPTICS_DEFAULTS, OPTICS_KEYS } from './settings.mjs';
import { registerModule } from './service.mjs';
import { createHookBus } from '../core/hook-bus.mjs';

test('optics package owns prism-optics.js, manifest, wallpaper RPC storage, and isolated settings slice', async () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, 'module.json'), 'utf8'));
  assert.equal(manifest.id, 'optics');
  assert.equal(manifest.displayName['zh-CN'], '主题');
  assert.equal(manifest.defaultInstalled, false);
  assert.equal(existsSync(join(import.meta.dirname, 'prism-optics.js')), true);
  assert.equal(OPTICS_DEFAULTS.themePalette, 'native');
  assert.equal(OPTICS_DEFAULTS.wallpaperOpacity, 78);
  assert.ok(OPTICS_KEYS.includes('mascotMode'));

  const dataDir = mkdtempSync(join(tmpdir(), 'agy-optics-wp-'));
  try {
    const bus = createHookBus();
    await registerModule(bus, { dataDir });
    assert.equal(bus.runSync('optics.active', false), true);

    const empty = await bus.dispatchRpc('optics.wallpaperGet', {});
    assert.equal(empty.reply.hasWallpaper, false);

    await assert.rejects(
      () => bus.dispatchRpc('optics.wallpaperSet', { dataUrl: 'https://evil.example/a.png' }),
      /图片格式无效/
    );

    const sampleUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const saved = await bus.dispatchRpc('optics.wallpaperSet', {
      dataUrl: sampleUrl,
      name: 'night-portrait',
      swatches: [{ label: '月光冰银', primary: '#96bcd8', lightPrimary: '#1d4ed8', aura2: '#e6b580', lightAura2: '#d97706' }]
    });
    assert.equal(saved.reply.hasWallpaper, true);
    assert.equal(saved.reply.name, 'night-portrait');
    assert.equal(saved.reply.swatches[0].primary, '#96BCD8');
    assert.equal(existsSync(join(dataDir, 'optics-wallpaper.json')), true);

    // Fresh bus reloads persisted wallpaper from disk
    const bus2 = createHookBus();
    await registerModule(bus2, { dataDir });
    const reloaded = await bus2.dispatchRpc('optics.wallpaperGet', {});
    assert.equal(reloaded.reply.hasWallpaper, true);
    assert.equal(reloaded.reply.dataUrl, sampleUrl);

    await bus2.dispatchRpc('optics.wallpaperClear', {});
    assert.equal(existsSync(join(dataDir, 'optics-wallpaper.json')), false);
    const cleared = await bus2.dispatchRpc('optics.wallpaperGet', {});
    assert.equal(cleared.reply.hasWallpaper, false);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
