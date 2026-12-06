import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { validateSshDestination } from '../lib/ssh-remote.mjs';
import {
  COLAB_LINK_PREFIX,
  colabErrorMessage,
  createColab,
  findColabCli,
  findUv,
  parseColabAuthUrl,
  parseColabSessions,
  parseColabUsage,
  renderColabSshConfig
} from '../packages/ssh-remote/colab.mjs';
import { createRemoteMaxInstaller } from '../packages/ssh-remote/remote-max.mjs';
import { createSshTabsStore, createWindowRelay } from '../packages/ssh-remote/window-relay.mjs';

const USAGE = 'Current balance: 723.54 compute units\nUsage rate: 1.76/hr\nActive assignments: 1\n';
const AUTH_PROMPT = '\nTo authorize colab-cli, visit this URL in any browser:\n\n  https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x\n\n';
const MOUNT_PROMPT = '\n[colab] REQUIRED: Google Drive Authorization needed.\nPlease visit:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?access_type=offline&state=x\n\nPress Enter after you have granted access... ';
const SESSIONS = '[colab] Pruned 1 stale local session(s).\n[colab-a100] gpu-a100-s-usw1b2-abc123 | Hardware: A100 | Shape: Standard | Variant: GPU\n[?] gpu-t4-s-usw1b2-orphan | Hardware: T4 | Shape: Standard | Variant: GPU\n';
const hasSsh = spawnSync('ssh', ['-V']).status === 0;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'agy-colab-'));
  const home = join(root, 'home');
  const dataDir = join(root, 'data');
  const bin = join(root, 'bin');
  for (const dir of [join(home, '.ssh'), dataDir, bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(home, '.ssh', 'agy-max_ed25519'), 'private');
  writeFileSync(join(home, '.ssh', 'agy-max_ed25519.pub'), 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyOnlyForTests antigravity-max\n');
  // Stands in for Google's CLI: prints the arguments it was started with.
  const colabBin = join(bin, 'colab');
  writeFileSync(colabBin, '#!/bin/sh\necho "$@"\n');
  chmodSync(colabBin, 0o755);
  const uvBin = join(bin, 'uv');
  writeFileSync(uvBin, '#!/bin/sh\necho "installed $@"\n');
  chmodSync(uvBin, 0o755);
  return {
    root, home, dataDir, bin, colabBin, uvBin,
    conf: join(home, '.ssh', 'agy-max-colab.conf'),
    store: join(dataDir, 'colab-sessions.json'),
    log: join(dataDir, 'colab-ssh.log'),
    clean: () => rmSync(root, { recursive: true, force: true })
  };
}

// The CLI's own store layout: json.dumps(..., indent=2), one top-level key per session.
const writeStore = (file, names) => writeFileSync(file, JSON.stringify(Object.fromEntries(names.map(name => [name, { name, accelerator: 'A100' }])), null, 2));

test('Colab CLI output: balance, sign-in link, sessions and the reasons it gives', () => {
  assert.deepEqual(parseColabUsage(USAGE), { balance: 723.54, ratePerHour: 1.76, assignments: 1 });
  assert.equal(parseColabUsage('Traceback ...'), null);
  assert.equal(parseColabAuthUrl(AUTH_PROMPT), 'https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x');
  assert.equal(parseColabAuthUrl('no link'), '');
  assert.deepEqual(parseColabSessions(SESSIONS), [
    { name: 'colab-a100', endpoint: 'gpu-a100-s-usw1b2-abc123' },
    { name: '?', endpoint: 'gpu-t4-s-usw1b2-orphan' }
  ]);
  assert.match(colabErrorMessage('[colab] Forbidden (HTTP 403): the server refused this request'), /issues\/320/);
  assert.match(colabErrorMessage("[colab] Backend rejected accelerator 'H100'."), /没有这种 GPU 的额度/);
  assert.equal(colabErrorMessage("[colab] Creating session 'x'...\n[colab] Unexpected thing", 'fallback'), 'Unexpected thing');
  assert.equal(colabErrorMessage('', 'fallback'), 'fallback');
});

test('the Colab CLI and uv are found where uv, pipx and Homebrew put them, even on a short app PATH', () => {
  const f = fixture();
  try {
    assert.equal(findColabCli({ env: { PATH: f.bin }, home: f.home }), f.colabBin);
    assert.equal(findUv({ env: { PATH: f.bin }, home: f.home }), f.uvBin);
    const uvPath = join(f.home, '.local', 'bin', 'colab');
    assert.equal(findColabCli({ env: { PATH: '/usr/bin:/bin' }, home: f.home, exists: file => file === uvPath }), uvPath);
    assert.equal(findColabCli({ env: { PATH: '' }, home: f.home, exists: () => false }), '');
    assert.equal(findUv({ env: { PATH: '' }, home: f.home, exists: () => false }), '');
  } finally {
    f.clean();
  }
});

test('generated ssh config: Antigravity hops through one shared connection that never starts a runtime itself', { skip: !hasSsh && 'needs ssh' }, () => {
  const f = fixture();
  try {
    const keyPath = join(f.home, '.ssh', 'agy-max_ed25519');
    const text = renderColabSshConfig({
      hosts: [{ alias: 'colab-a100' }, { alias: 'colab-t4' }],
      configPath: f.conf, storePath: f.store, colabPath: f.colabBin, keyPath, logPath: f.log
    });
    writeFileSync(f.conf, text);
    const resolved = host => Object.fromEntries(execFileSync('ssh', ['-G', '-F', f.conf, host], { encoding: 'utf8' })
      .trim().split('\n').map(line => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]));

    const outer = resolved('colab-a100');
    assert.equal(outer.hostname, '127.0.0.1');
    assert.equal(outer.port, '2222');
    assert.equal(outer.stricthostkeychecking, 'false', 'a new runtime has a new host key');
    assert.equal(outer.proxycommand, `ssh -F "${f.conf}" -W %h:%p ${COLAB_LINK_PREFIX}colab-a100`);
    const link = resolved(`${COLAB_LINK_PREFIX}colab-a100`);
    assert.equal(link.controlmaster, 'auto');
    assert.equal(link.controlpersist, '600', 'Max holds the runtime open and releases it itself');
    assert.doesNotMatch(link.proxycommand, /--rm/, 'stopping is Max\'s decision, not ssh\'s');

    // Run the link's ProxyCommand the way ssh does.
    const proxy = text.split('\n').find(line => line.includes('sh colab-a100 ')).trim().replace(/^ProxyCommand /, '');
    const connect = () => spawnSync('/bin/sh', ['-c', `exec ${proxy}`], { encoding: 'utf8' });
    let run = connect();
    assert.equal(run.status, 1, 'no store yet: refused instead of letting the CLI create a runtime');
    // ssh discards a ControlPersist ProxyCommand's stderr, so the reason is in the log.
    assert.match(readFileSync(f.log, 'utf8'), /colab-a100 is not running/);
    assert.equal(run.stdout, '');
    writeStore(f.store, ['colab-a100-old']);
    assert.equal(connect().status, 1, 'only the exact name counts');
    writeStore(f.store, ['colab-a100']);
    run = connect();
    assert.equal(run.status, 0);
    assert.equal(run.stdout.trim(), `--config ${f.store} ssh --proxy-mode -s colab-a100 -i ${keyPath}.pub`);

    assert.throws(() => renderColabSshConfig({ hosts: [], configPath: '/tmp/a"b', storePath: '/s', colabPath: '/c', keyPath: '/k', logPath: '/l' }), /不支持的字符/);
  } finally {
    f.clean();
  }
});

// Answers `execute` from a tiny script: sessions, new, stop, ssh open, ssh remote scripts and uv.
function fakeExecute(f, calls, state) {
  return (file, args) => {
    const line = [file, ...args].join(' ');
    calls.push(line);
    let result;
    if (file.endsWith('uv')) {
      result = Promise.resolve({ stdout: 'installed google-colab-cli' });
    } else if (args.includes('usage')) {
      result = state.signedIn ? Promise.resolve({ stdout: USAGE }) : Promise.reject(Object.assign(Error('exit 1'), { stderr: AUTH_PROMPT }));
    } else if (args.includes('sessions')) {
      result = Promise.resolve({ stdout: state.sessions ?? '' });
    } else if (args.includes('new')) {
      if (state.newError) result = Promise.reject(Object.assign(Error('exit 1'), { stderr: state.newError }));
      else { writeStore(f.store, [args[args.indexOf('-s') + 1]]); result = Promise.resolve({ stdout: '' }); }
    } else if (args.includes('stop')) {
      writeStore(f.store, []);
      result = Promise.resolve({ stdout: '' });
    } else if (args.at(-1) === 'true' && state.linkError) {
      writeFileSync(f.log, state.linkError);
      result = Promise.reject(Object.assign(Error('exit 255'), { stderr: '' }));
    } else {
      // Remote scripts travel as base64, so the text to look for is inside the encoded part.
      const command = String(args.at(-1));
      const encoded = command.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/);
      const decoded = encoded ? Buffer.from(encoded[1], 'base64').toString('utf8') : command;
      if (decoded.includes('nvidia-smi')) {
        result = state.gpu == null
          ? Promise.reject(Object.assign(Error('exit 255'), { stderr: 'unreachable' }))
          : Promise.resolve({ stdout: `${state.gpu}\n` });
      } else {
        result = Promise.resolve({ stdout: decoded.includes('mountpoint') && state.mounted ? 'yes\n' : 'no\n' });
      }
    }
    result.child = { stdin: { end() {} } };
    return result;
  };
}

// Stands in for `colab drivemount`: prints the consent link, waits for Enter, then finishes.
function fakeMount(f, state) {
  return (file, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => child.emit('close', null);
    child.stdin = { write: () => { state.continued = true; setImmediate(() => { child.stdout.write('[colab] Credentials propagated. Resuming mount...\nMounted at /content/drive\n'); child.emit('close', 0); }); } };
    setImmediate(() => child.stderr.write(MOUNT_PROMPT));
    return child;
  };
}

test('Colab hosts: sign-in, saving with a Drive folder, starting once, mounting, preparing and stopping', async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: false };
    const colab = createColab({
      home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin },
      execute: fakeExecute(f, calls, state), ssh: 'ssh',
      // The keep-alive connection is a long-running child; nothing to start in a test.
      spawnProcess: () => ({ on() {}, kill() {} })
    });
    assert.equal((await colab.status()).signedIn, false);
    state.signedIn = true;
    assert.equal((await colab.status()).balance, 723.54);
    assert.equal((await colab.status()).uv, true, 'the dialog may offer one-click install');
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, env: { PATH: '' }, exists: () => false }).status(), { supported: true, installed: false, uv: false });
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'win32' }).status(), { supported: false });
    assert.deepEqual(await colab.installCli(), { supported: true, installed: true, signedIn: true, uv: true, balance: 723.54, ratePerHour: 1.76, assignments: 1 });
    assert.ok(calls.some(call => call.endsWith('tool install google-colab-cli')));
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: '' }, exists: file => file === f.colabBin }).installCli(), { installed: false, needsUv: true });

    await assert.rejects(colab.saveHost({ alias: 'bad name', gpu: 'A100' }), /名称/);
    await assert.rejects(colab.saveHost({ alias: `${COLAB_LINK_PREFIX}x`, gpu: 'A100' }), /名称/);
    await assert.rejects(colab.saveHost({ alias: 'gpu-box', gpu: 'V100' }), /GPU/);
    await assert.rejects(colab.saveHost({ alias: 'gpu-box', gpu: 'A100', driveFolder: '../escape' }), /Drive 文件夹/);
    const saved = await colab.saveHost({ alias: 'colab-a100', gpu: 'A100', driveFolder: 'labs/a100' });
    assert.deepEqual(saved, { ok: true, alias: 'colab-a100', configFile: f.conf });
    assert.match(readFileSync(f.conf, 'utf8'), /^Host colab-a100$/m);
    assert.equal(colab.configFor('colab-a100'), f.conf);
    assert.equal(colab.configFor('autodl-4090'), '');
    assert.equal(colab.driveRoot({ alias: 'colab-a100', driveFolder: 'labs/a100' }), '/content/drive/MyDrive/labs/a100');
    assert.equal(colab.describe()[0].running, false);
    assert.equal(colab.describe()[0].driveFolder, 'labs/a100');

    calls.length = 0;
    let started = 0;
    assert.equal(await colab.ensureRunning('colab-a100', () => started++), true);
    const link = `ssh -F ${f.conf} -o BatchMode=yes -o ConnectTimeout=60 ${COLAB_LINK_PREFIX}colab-a100 true`;
    assert.deepEqual(calls.filter(call => !call.includes('-N')), [
      `${f.colabBin} --config ${f.store} sessions`,
      `${f.colabBin} --config ${f.store} new -s colab-a100 --gpu A100`,
      link
    ], 'the account is reconciled first, then the runtime starts, then the one shared connection opens');
    assert.equal(started, 1);
    assert.equal(colab.describe()[0].running, true);
    calls.length = 0;
    await colab.ensureRunning('colab-a100', () => started++);
    assert.deepEqual(calls.filter(call => !call.includes('-N')), [`${f.colabBin} --config ${f.store} sessions`, link], 'a running runtime is reused');
    assert.equal(started, 1);
    assert.equal(await colab.ensureRunning('autodl-4090'), false);

    calls.length = 0;
    await colab.stop('colab-a100');
    assert.equal(calls.some(call => call.includes('base64')), true, 'the last writes reach DriveFS before the runtime goes');
    assert.deepEqual(calls.filter(call => !call.includes('base64')), [`ssh -F ${f.conf} -O exit ${COLAB_LINK_PREFIX}colab-a100`, `${f.colabBin} --config ${f.store} stop -s colab-a100`]);
    assert.equal(colab.describe()[0].running, false);

    state.newError = "[colab] Creating session 'colab-a100'...\n[colab] Backend rejected accelerator 'A100'. You may not have quota";
    await assert.rejects(colab.ensureRunning('colab-a100'), /没有这种 GPU 的额度/);
    state.newError = '';
    state.linkError = '[colab] Forbidden (HTTP 403): the server refused this request\n';
    await assert.rejects(colab.ensureRunning('colab-a100'), /issues\/320/, 'the reason is read back from the log');
  } finally {
    f.clean();
  }
});

test('Drive mount: the consent link reaches the dialog, Enter releases it, and nothing connects unmounted', async () => {
  const f = fixture();
  try {
    const state = { signedIn: true };
    const colab = createColab({
      home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin },
      execute: fakeExecute(f, [], state), spawnProcess: fakeMount(f, state), ssh: 'ssh'
    });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100' });

    const mount = await colab.ensureMounted('colab-a100');
    assert.equal(mount.needsConsent, 'https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&state=x');
    const again = await colab.ensureMounted('colab-a100');
    assert.equal(again.needsConsent, mount.needsConsent, 'a second call reports the same waiting mount');
    assert.equal(state.continued, undefined);
    assert.deepEqual(await colab.mountContinue('colab-a100'), { mounted: true });
    assert.equal(state.continued, true);
    assert.deepEqual(await colab.mountContinue('colab-a100'), { failed: '没有等待中的挂载，请重新连接' });
  } finally {
    f.clean();
  }
});

test('drive mount is skipped when the runtime already has it', async () => {
  const f = fixture();
  try {
    const state = { signedIn: true, mounted: true };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute: fakeExecute(f, [], state), ssh: 'ssh' });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100' });
    assert.deepEqual(await colab.ensureMounted('colab-a100'), { mounted: true }, 'already mounted, nothing to ask');
    assert.deepEqual(await colab.mountContinue('colab-a100'), { mounted: true });
  } finally {
    f.clean();
  }
});

test('preparing a host links brain, the sign-in token and the service to its Drive folder', async () => {
  const f = fixture();
  try {
    const scripts = [];
    const execute = (file, args) => {
      const command = String(args.at(-1));
      const match = command.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/);
      if (match) scripts.push(Buffer.from(match[1], 'base64').toString('utf8'));
      const out = Promise.resolve({ stdout: '' });
      out.child = { stdin: { end() {} } };
      return out;
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute, ssh: 'ssh' });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100', driveFolder: 'labs/a100' });
    await colab.prepareHost('colab-a100');
    assert.equal(scripts.length, 1);
    const script = scripts[0];
    assert.match(script, /D="\/content\/drive\/MyDrive\/\$1"/);
    assert.match(script, /ln -sfn "\$D\/brain" "\$HOME\/\.gemini\/antigravity\/brain"/);
    assert.match(script, /jetski-standalone-oauth-token/);
    assert.match(script, /antigravity-hub-server/);
    await assert.rejects(colab.prepareHost('not-a-colab-host'), /不是 Colab 服务器/);
  } finally {
    f.clean();
  }
});

test('idle sweep stops a runtime nobody uses, and leaves busy or open ones alone', async () => {
  const f = fixture();
  try {
    const state = { signedIn: true, gpu: 0 };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute: fakeExecute(f, [], state), ssh: 'ssh' });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100' });
    writeStore(f.store, ['colab-a100']);
    // A window is open: never touched.
    assert.deepEqual(await colab.sweep({ openHosts: new Set(['colab-a100']), idleMinutes: 0 }), []);
    // GPU busy: training is running, keep it.
    state.gpu = 80;
    assert.deepEqual(await colab.sweep({ openHosts: new Set(), idleMinutes: 0 }), []);
    // Quiet and unwatched: stopped on this sweep.
    state.gpu = 0;
    assert.deepEqual(await colab.sweep({ openHosts: new Set(), idleMinutes: 0 }), ['colab-a100']);
    assert.equal(colab.describe()[0].running, false);
  } finally {
    f.clean();
  }
});

test('Colab sign-in: the link comes from the CLI and the pasted code goes back to it', async () => {
  const f = fixture();
  try {
    let pasted = '';
    const spawnProcess = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => child.emit('close', null);
      child.stdin = { end: text => { pasted = text; child.stdout.write(USAGE); setImmediate(() => child.emit('close', 0)); } };
      setImmediate(() => child.stderr.write(AUTH_PROMPT));
      return child;
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, spawnProcess });
    await assert.rejects(colab.finishLogin('4/0AeaYSHB_abcdefghij'), /过期/, 'no sign-in waiting yet');
    assert.deepEqual(await colab.startLogin(), { url: 'https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x' });
    await assert.rejects(colab.finishLogin('not a code!'), /授权码格式不对/);
    const status = await colab.finishLogin(' 4/0AeaYSHB_abcdefghij ');
    assert.equal(pasted, '4/0AeaYSHB_abcdefghij\n');
    assert.equal(status.signedIn, true);
    assert.equal(status.balance, 723.54);
  } finally {
    f.clean();
  }
});

test('connecting a Colab server starts it, mounts Drive and prepares it before anything connects', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-colab-relay-'));
  try {
    const events = [];
    const windows = [{ targetId: 'win-local', sshHost: '', sshKind: 'local' }];
    const conf = '/home/u/.ssh/agy-max-colab.conf';
    const colab = {
      describe: () => [{ alias: 'colab-a100', gpu: 'A100', running: false, mounting: false }],
      isHost: host => host === 'colab-a100',
      configFor: host => (host === 'colab-a100' ? conf : ''),
      ensureRunning: async (host, onStart) => {
        events.push(`start:${host}`);
        if (colab.fail) throw Error('没能开出 Colab 机器');
        onStart();
      },
      ensureMounted: async () => {
        events.push('mount');
        return colab.consent ? { needsConsent: 'https://accounts.google.com/x' } : { mounted: true };
      },
      prepareHost: async host => { events.push(`prepare-host:${host}`); }
    };
    const relay = createWindowRelay({
      hubWindows: {
        list: () => windows,
        cdpSend: async () => ({}),
        evalIn: async (_targetId, expr) => {
          if (expr.includes('sshRemote?.connect')) {
            events.push(`connect:${expr.slice(expr.indexOf('('))}`);
            windows.push({ targetId: 'win-colab', sshHost: 'colab-a100', sshKind: 'ssh' });
            return { ok: true };
          }
          return null;
        },
        pollNow: async () => {}
      },
      tabsStore: createSshTabsStore({ filePath: join(root, 'tabs.json') }),
      validateDestination: validateSshDestination,
      home: root,
      userDataDir: root,
      prepareRemote: async host => { events.push(`prepare:${host}`); },
      colab,
      onProgress: (host, stage) => events.push(`progress:${stage}`),
      sleep: async () => {}
    });

    const listed = relay.snapshot('').availableHosts.find(item => item.host === 'colab-a100');
    assert.deepEqual(listed, { host: 'colab-a100', detail: 'Colab A100', configFile: conf, source: 'colab', colab: { gpu: 'A100', running: false, mounting: false }, open: false });

    colab.fail = true;
    await assert.rejects(relay.switchTo({ sourceTargetId: 'win-local', targetHost: 'colab-a100' }), /没能开出/);
    assert.equal(events.some(event => event.startsWith('connect:')), false, 'nothing connects to a runtime that did not start');
    colab.fail = false;
    events.length = 0;
    await relay.switchTo({ sourceTargetId: 'win-local', targetHost: 'colab-a100' });
    assert.deepEqual(events, [
      'start:colab-a100', 'progress:colab', 'mount', 'prepare-host:colab-a100', 'progress:prepare', 'prepare:colab-a100', 'progress:connect',
      `connect:("colab-a100",{"configFile":"${conf}"})`, 'progress:window', 'progress:done'
    ]);
    assert.deepEqual(relay.snapshot('').tabs.find(tab => tab.host === 'colab-a100').colab, { gpu: 'A100', running: false, mounting: false });

    // Without an allowed Drive, no window is opened and the caller is told to ask the user.
    colab.consent = true;
    events.length = 0;
    windows.splice(1); // forget the window opened above, so this call goes through the full path again
    const consent = await relay.switchTo({ sourceTargetId: 'win-local', targetHost: 'colab-a100' });
    assert.deepEqual(consent, { ok: true, host: 'colab-a100', needsDriveConsent: 'https://accounts.google.com/x' });
    assert.equal(events.some(event => event.startsWith('connect:')), false);
    assert.equal(events.includes('prepare-host:colab-a100'), false, 'the host is prepared after the mount');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('remote Max install leaves host-key checking to the config for Colab runtimes only', async () => {
  const seen = [];
  const install = createRemoteMaxInstaller({
    targetOf: host => ({ host, port: '' }),
    configOf: () => ({ configFile: '' }),
    installedBundle: () => null,
    latestBundle: async () => null,
    compareVersions: () => 0,
    hostKeyArgs: host => (host === 'colab-a100' ? ['-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null'] : ['-o', 'StrictHostKeyChecking=yes']),
    execute(_exe, args) {
      seen.push(args);
      const out = Promise.resolve({ stdout: 'AGY_MAX_PREP={"google":1}\n' });
      out.child = { stdin: { on() {}, end() {} } };
      return out;
    }
  });
  await install.prepare('colab-a100');
  await install.prepare('autodl-4090');
  assert.equal(seen[0].includes('StrictHostKeyChecking=yes'), false);
  assert.equal(seen[1].includes('StrictHostKeyChecking=yes'), true);
});
