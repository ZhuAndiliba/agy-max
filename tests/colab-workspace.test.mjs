import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COLAB_WORKSPACE_PREP } from '../packages/ssh-remote/colab-workspace.mjs';

test('workspace survives runtime replacement; Python and shell integration rebuild without overwriting files', { skip: process.platform === 'win32' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-workspace-'));
  const root = join(base, 'drive', '实验 一');
  const home = join(base, 'home');
  const content = join(base, 'content');
  const script = join(base, 'prepare.sh');
  const env = { ...process.env, HOME: home, PIP_NO_INDEX: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  const run = mode => execFileSync('sh', [script, root, mode], { env, encoding: 'utf8', stdio: 'pipe' });
  try {
    mkdirSync(home); mkdirSync(content); mkdirSync(root, { recursive: true });
    writeFileSync(join(home, '.bashrc'), '[ -n "$PS1" ] || return\n# user setting\n');
    writeFileSync(join(root, 'requirements.txt'), '-r extra.txt\n');
    writeFileSync(join(root, 'extra.txt'), '# No external packages needed for this test\n');
    // Only relocate the Colab disk for this real shell/Python execution.
    writeFileSync(script, COLAB_WORKSPACE_PREP.replaceAll("Path('/content/", `Path('${content}/`));
    assert.match(run('install'), /AGY_WORKSPACE_READY/);
    assert.equal(readlinkSync(join(home, 'workspace')), root);
    assert.equal(readlinkSync(join(home, '.gemini/antigravity/brain')), join(root, 'brain'));
    const bashrc = readFileSync(join(home, '.bashrc'), 'utf8');
    assert.ok(bashrc.endsWith('# user setting\n'));
    const shell = () => execFileSync('bash', ['-c', '. "$HOME/.bashrc"; command -v python; printf "%s\\n" "$AGY_WORKSPACE" "$AGY_OUTPUT_DIR" "$AGY_SCRATCH"'], { env, encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(shell(), [join(content, '.agy-colab-venv/bin/python'), root, join(root, 'runs'), join(content, 'agy-max')]);
    const python = shell()[0];
    assert.match(execFileSync(python, ['-c', 'import sys; assert sys.prefix != sys.base_prefix; print("venv works")'], { encoding: 'utf8' }), /venv works/);
    run('install');
    assert.equal(readFileSync(join(home, '.bashrc'), 'utf8'), bashrc, 'reconnecting does not duplicate profile hooks');
    writeFileSync(join(root, 'extra.txt'), '-r missing.txt\n');
    assert.throws(() => run('install'), /Command failed/, 'changes in included requirements are not hidden by an old ready marker');
    writeFileSync(join(root, 'extra.txt'), '');
    writeFileSync(join(root, 'runs', 'checkpoint'), 'saved result');
    rmSync(home, { recursive: true }); rmSync(content, { recursive: true });
    mkdirSync(home); mkdirSync(content);
    run('install');
    assert.equal(readFileSync(join(home, 'workspace/runs/checkpoint'), 'utf8'), 'saved result');
    assert.equal(shell()[0], python, 'a new runtime gets the same Python path');
    rmSync(join(home, 'workspace'));
    mkdirSync(join(home, 'workspace'));
    writeFileSync(join(home, 'workspace', 'keep.txt'), 'user file');
    const blocked = spawnSync('sh', [script, root, 'skip'], { env, encoding: 'utf8' });
    assert.notEqual(blocked.status, 0);
    assert.equal(readFileSync(join(home, 'workspace', 'keep.txt'), 'utf8'), 'user file');
  } finally { rmSync(base, { recursive: true, force: true }); }
});
