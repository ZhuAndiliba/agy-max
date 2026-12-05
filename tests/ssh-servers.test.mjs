import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SERVER_PROBE_SCRIPT, conversationState, createServerStore, parseServerProbe, probeFailure } from '../packages/ssh-remote/servers.mjs';
import { unreachableError } from '../packages/ssh-remote/remote-max.mjs';
import { createSshTabsStore, createWindowRelay } from '../packages/ssh-remote/window-relay.mjs';
import { validateSshDestination } from '../lib/ssh-remote.mjs';

const b64 = text => Buffer.from(text).toString('base64');

test('server probe output becomes GPUs, memory (the container limit when lower), disks and conversation states', () => {
  const first = JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>\n[Image #1] 训练 ResNet 并汇报 "精度"@[]()\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x' });
  const raw = [
    'OK',
    'GPU,NVIDIA GeForce RTX 4090, 87, 20123, 24564',
    'GPU,NVIDIA A100-SXM4-80GB, 0, 3, 81920',
    'MEM,515616,399422',
    // 62 GiB limit, 55 GiB charged of which 0.3 GiB is cache that can be dropped.
    'CGMEM,66571993088,59512524800,343052288',
    'DISK,/,30720,2048',
    'DISK,/root/autodl-tmp,204800,153600',
    // A truncated first line still yields its title; the last step says the model answered 2 minutes ago.
    `CONV,120,${b64(first.slice(0, 70))},${b64('{"step_index":9,"type":"PLANNER_RESPONSE","status":"DONE"')}`,
    `CONV,5,${b64(first)},${b64('{"type":"GENERIC","status":"RUNNING"}')}`
  ].join('\n');
  const probe = parseServerProbe(b64(raw));
  assert.equal(probe.status, 'online');
  assert.deepEqual(parseServerProbe(b64('OK\nMEM,4000,2000\nCGMEM,NaN,1,0')).mem, { totalMb: 4000, availMb: 2000 }, 'no cgroup limit ("max") keeps the machine numbers');
  assert.deepEqual(probe.gpus, [
    { name: 'RTX 4090', util: 87, memUsedMb: 20123, memTotalMb: 24564 },
    { name: 'A100-SXM4-80GB', util: 0, memUsedMb: 3, memTotalMb: 81920 }
  ]);
  assert.deepEqual(probe.mem, { totalMb: 63488, availMb: 7060 });
  assert.deepEqual(probe.disks.map(disk => disk.mount), ['/', '/root/autodl-tmp']);
  assert.deepEqual(probe.convs.map(conv => conv.state), ['done', 'running']);
  assert.equal(probe.convs[1].title, '训练 ResNet 并汇报 "精度"');
  assert.match(probe.convs[0].title, /^训练 ResNet/);
});

test('conversation states follow the last transcript step and its age', () => {
  assert.equal(conversationState('GENERIC', 'RUNNING', 600), 'running', 'a long command is still running');
  assert.equal(conversationState('GENERIC', 'RUNNING', 2 * 86400), 'stalled');
  assert.equal(conversationState('ERROR_MESSAGE', 'DONE', 10), 'error');
  assert.equal(conversationState('PLANNER_RESPONSE', 'DONE', 10), 'running', 'a tool call may follow right after');
  assert.equal(conversationState('PLANNER_RESPONSE', 'DONE', 300), 'done');
  assert.equal(conversationState('GENERIC', 'DONE', 60), 'running');
  assert.equal(conversationState('GENERIC', 'DONE', 1800), 'stalled', 'probably waiting for the user');
});

test('probe failures are sorted into off, refused login, changed key and other errors', () => {
  assert.equal(probeFailure(unreachableError('gpu', 'Connection closed by 1.2.3.4 port 29758')).status, 'off');
  assert.equal(probeFailure(Error('root@x: Permission denied (publickey,password).')).status, 'auth');
  assert.equal(probeFailure(Error('Host key verification failed.')).status, 'hostkey');
  assert.deepEqual(probeFailure(Object.assign(Error('无法通过 SSH 同步 Antigravity Max'), { detail: 'bash: sh: not found' })), { status: 'error', message: 'bash: sh: not found' });
});

test('the probe script is valid sh and the hidden list keeps servers out of the + SSH list', { skip: process.platform === 'win32' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-ssh-servers-'));
  try {
    const script = join(root, 'probe.sh');
    writeFileSync(script, SERVER_PROBE_SCRIPT);
    execFileSync('sh', ['-n', script]);

    const store = createServerStore({ filePath: join(root, 'servers.json') });
    store.hide(['old-gpu', 'older-gpu']);
    store.hide(['older-gpu'], false);
    store.note('gpu', '  项目 A\n训练  ');
    assert.deepEqual(store.get().hidden, ['old-gpu']);
    assert.equal(store.get().notes.gpu, '项目 A 训练');

    const relay = createWindowRelay({
      hubWindows: { list: () => [], evalIn: async () => '' }, tabsStore: createSshTabsStore({ filePath: join(root, 'tabs.json') }),
      validateDestination: validateSshDestination, home: root, userDataDir: root, hiddenHosts: () => store.get().hidden
    });
    writeFileSync(join(root, 'app_storage.json'), JSON.stringify({ 'ssh.recentHosts': ['old-gpu', 'gpu'] }));
    assert.deepEqual(relay.snapshot().availableHosts.map(item => item.host), ['gpu']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
