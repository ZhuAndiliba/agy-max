import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { compareSkills, createSkillSync, listLocalSkills, parseRemoteSkills } from '../packages/ssh-remote/skills.mjs';

const hasTools = process.platform !== 'win32' && spawnSync('sh', ['-c', 'command -v sha256sum && command -v tar'], { encoding: 'utf8' }).status === 0;

function makeSkill(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
}

test('local skills: only folders with SKILL.md, links followed, description read from the front matter', () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-skills-'));
  try {
    const root = join(home, '.gemini', 'config', 'skills');
    makeSkill(join(root, 'alpha'), { 'SKILL.md': '---\nname: alpha\ndescription: >\n  Does the\n  alpha thing.\n---\nbody', 'refs/a.md': 'aaa' });
    makeSkill(join(home, 'library', 'beta'), { 'SKILL.md': '---\ndescription: "Beta helper"\n---\n' });
    symlinkSync(join(home, 'library', 'beta'), join(root, 'beta'));
    makeSkill(join(root, 'notes'), { 'README.md': 'not a skill' });
    makeSkill(join(root, 'bad name'), { 'SKILL.md': '---\n---' });
    // A link inside a skill that reaches outside it would upload those files too, so that skill is left out.
    makeSkill(join(home, 'secrets'), { 'id_rsa': 'private' });
    makeSkill(join(root, 'leaky'), { 'SKILL.md': '---\ndescription: leaks\n---\n' });
    symlinkSync(join(home, 'secrets'), join(root, 'leaky', 'refs'));
    makeSkill(join(root, 'leaky-file'), { 'SKILL.md': '---\ndescription: leaks a file\n---\n' });
    symlinkSync(join(home, 'secrets', 'id_rsa'), join(root, 'leaky-file', 'key.txt'));
    const skills = listLocalSkills({ home });
    assert.deepEqual(skills.map(skill => [skill.name, skill.description]), [['alpha', 'Does the alpha thing.'], ['beta', 'Beta helper']]);
    assert.equal(skills[0].sizeBytes, Buffer.byteLength('---\nname: alpha\ndescription: >\n  Does the\n  alpha thing.\n---\nbody') + 3);
    const remote = parseRemoteSkills(`SKILL\talpha\t${skills[0].hash}\nSKILL\tbeta\t${'0'.repeat(64)}\nnoise\n`);
    assert.deepEqual(compareSkills(skills, remote).map(skill => skill.state), ['same', 'different']);
    assert.deepEqual(compareSkills(skills, new Map()).map(skill => skill.state), ['missing', 'missing']);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('skill sync: the server digest matches, chosen skills are replaced whole, others on the server stay', { skip: !hasTools && 'needs sh, sha256sum and tar' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-skill-sync-'));
  const home = join(root, 'local');
  const serverHome = join(root, 'server');
  try {
    const skills = join(home, '.gemini', 'config', 'skills');
    makeSkill(join(skills, 'alpha'), { 'SKILL.md': '---\ndescription: a\n---\n', 'scripts/run.sh': 'echo hi\n' });
    makeSkill(join(home, 'library', 'beta'), { 'SKILL.md': '---\ndescription: b\n---\n' });
    symlinkSync(join(home, 'library', 'beta'), join(skills, 'beta'));
    // The server already has an older alpha with a file since removed locally, and a skill of its own.
    const serverSkills = join(serverHome, '.gemini', 'config', 'skills');
    makeSkill(join(serverSkills, 'alpha'), { 'SKILL.md': 'old', 'stale.txt': 'x' });
    makeSkill(join(serverSkills, 'zeta'), { 'SKILL.md': 'server only' });
    // "ssh" runs the remote command here, in the server's home.
    const bin = join(root, 'bin');
    mkdirSync(bin);
    makeSkill(join(serverSkills, 'beta'), { 'SKILL.md': 'original beta' });
    const asServer = opts => ({ ...opts, env: { ...process.env, HOME: serverHome, PATH: bin + ':' + process.env.PATH } });
    let failArchive = false;
    const sync = createSkillSync({
      sshArgsFor: () => ['--', 'gpu'],
      home,
      execute: (cmd, args, opts) => promisify(execFile)('sh', ['-s'], asServer(opts)),
      spawnProcess: (cmd, args, opts) => {
        if (cmd !== 'tar') return spawn('sh', ['-c', args.at(-1)], asServer(opts));
        return failArchive ? spawn('sh', ['-c', 'printf incomplete; exit 1'], opts) : spawn(cmd, args, opts);
      }
    });
    let status = await sync.status('gpu');
    assert.deepEqual(status.skills.map(skill => [skill.name, skill.state]), [['alpha', 'different'], ['beta', 'different']]);
    assert.equal(status.remoteCount, 3);

    const assertOriginals = () => {
      assert.deepEqual(readdirSync(serverSkills).sort(), ['alpha', 'beta', 'zeta']);
      assert.equal(readFileSync(join(serverSkills, 'alpha', 'SKILL.md'), 'utf8'), 'old');
      assert.equal(readFileSync(join(serverSkills, 'alpha', 'stale.txt'), 'utf8'), 'x');
      assert.equal(readFileSync(join(serverSkills, 'beta', 'SKILL.md'), 'utf8'), 'original beta');
    };
    failArchive = true;
    await assert.rejects(sync.sync('gpu', ['alpha', 'beta']));
    assertOriginals();
    failArchive = false;

    // Fail the final promotion after alpha was replaced and beta's original was backed up.
    writeFileSync(join(bin, 'mv'), '#!/bin/sh\ncase "$2" in */new/beta) exit 1 ;; esac\nexec /bin/mv "$@"\n', { mode: 0o755 });
    await assert.rejects(sync.sync('gpu', ['alpha', 'beta']));
    assertOriginals();
    rmSync(join(bin, 'mv'));

    await sync.sync('gpu', ['alpha', 'beta', '../escape', 'unknown']);
    status = await sync.status('gpu');
    assert.deepEqual(status.skills.map(skill => [skill.name, skill.state]), [['alpha', 'same'], ['beta', 'same']], 'the server digest equals the local one');
    assert.equal(existsSync(join(serverSkills, 'alpha', 'stale.txt')), false, 'a synced skill is replaced, not merged');
    assert.equal(existsSync(join(serverSkills, 'zeta', 'SKILL.md')), true, 'skills only on the server are left alone');

    const progressEvents = [];
    await sync.sync('gpu', ['alpha'], { onProgress: ev => progressEvents.push(ev) });
    assert.equal(progressEvents[0]?.phase, 'connecting');
    assert.equal(progressEvents[0]?.uploadedBytes, 0);
    assert.ok(progressEvents.some(ev => ev.phase === 'uploading' && ev.uploadedBytes === ev.totalBytes && ev.totalBytes > 0));
    assert.equal(progressEvents.at(-1)?.phase, 'verifying');
    assert.equal(progressEvents.at(-1)?.totalCount, 1);

    writeFileSync(join(skills, 'alpha', 'SKILL.md'), '---\ndescription: a2\n---\n');
    status = await sync.status('gpu');
    assert.equal(status.skills.find(skill => skill.name === 'alpha').state, 'different');
    await assert.rejects(sync.sync('gpu', ['../escape']), /没有可同步的 skill/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
