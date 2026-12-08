import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COLAB_DRIVE_FLUSH } from '../packages/ssh-remote/colab-drive.mjs';

test('official Drive flush distinguishes a lost mount from a confirmed unmount', { skip: process.platform === 'win32' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-drive-flush-'));
  const content = join(base, 'content');
  const info = join(base, 'mountinfo');
  const active = join(content, '.agy-drive-active');
  const flushed = join(content, '.agy-drive-flushed');
  const mounted = () => writeFileSync(info, `1 0 0:1 / ${content}/drive rw - fuse.drivefs drive rw\n`);
  const run = action => spawnSync('python3', ['-c', `import sys, types\nfrom pathlib import Path\ndef flush(**kwargs):\n    ${action}\nsys.modules['google'] = types.ModuleType('google')\nsys.modules['google.colab'] = types.SimpleNamespace(drive=types.SimpleNamespace(flush_and_unmount=flush))\n` + COLAB_DRIVE_FLUSH
    .replaceAll('/content', content).replaceAll('/root', join(base, 'home')).replace('/proc/self/mountinfo', info)], { encoding: 'utf8' });
  try {
    mkdirSync(content);
    writeFileSync(info, '');
    assert.equal(run('raise RuntimeError("not expected")').status, 0, 'never mounted: safe to release');
    rmSync(flushed);
    writeFileSync(active, '');
    assert.match(run('pass').stderr, /Drive disappeared/);
    assert.equal(existsSync(flushed), false);
    mounted();
    assert.match(run('raise RuntimeError("upload failed")').stderr, /upload failed/);
    assert.equal(existsSync(active), true);
    assert.match(run('pass').stderr, /still mounted/);
    assert.equal(existsSync(flushed), false);
    assert.equal(run(`Path(${JSON.stringify(info)}).write_text('')`).status, 0);
    assert.equal(existsSync(active), false);
    assert.equal(existsSync(flushed), true);
    assert.equal(run('raise RuntimeError("not expected")').status, 0, 'retry after CLI stop failure keeps confirmed flush');
  } finally { rmSync(base, { recursive: true, force: true }); }
});
