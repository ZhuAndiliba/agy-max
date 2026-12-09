import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSshDestination } from '../lib/ssh-remote.mjs';
import {
  WSL_INSPECT_SCRIPT,
  WSL_INSTALL_SSHD_SCRIPT,
  WSL_SETUP_SCRIPT,
  createWslHosts,
  decodeWslOutput,
  parseWslListVerbose,
  renderWslSshConfig,
  wslHostAlias
} from '../packages/ssh-remote/wsl-hosts.mjs';
import { createSshTabsStore, createWindowRelay } from '../packages/ssh-remote/window-relay.mjs';
import { registerModule } from '../packages/ssh-remote/service.mjs';

function makeTempDir() {
  const root = mkdtempSync(join(tmpdir(), 'agy-wsl-hosts-'));
  const home = join(root, 'home');
  const dataDir = join(root, 'data');
  mkdirSync(join(home, '.ssh'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  return { root, home, dataDir, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test('WSL discovery is strictly disabled outside Windows (darwin and linux never invoke wsl.exe)', async () => {
  const f = makeTempDir();
  try {
    let calls = 0;
    for (const platform of ['darwin', 'linux']) {
      const wsl = createWslHosts({
        home: f.home,
        dataDir: f.dataDir,
        platform,
        execSync: () => { calls++; return Buffer.from(''); }
      });
      assert.equal(wsl.supported, false);
      assert.deepEqual(wsl.describe(), []);
      assert.deepEqual(wsl.refresh(), []);
      assert.equal(wsl.isHost('wsl-Ubuntu-24.04'), false);
      assert.equal(wsl.configFor('wsl-Ubuntu-24.04'), '');
      await assert.rejects(() => wsl.prepareHost('wsl-Ubuntu-24.04'), /仅支持 Windows/);
    }
    assert.equal(calls, 0);
  } finally {
    f.clean();
  }
});

test('decodeWslOutput and parseWslListVerbose handle UTF-16LE, localized states, spaces, and filter internal distros', () => {
  const english = [
    '  NAME                   STATE           VERSION',
    '* Ubuntu-24.04           Running         2',
    '  Debian                 Stopped         2',
    '  Ubuntu 22.04           Stopped         2',
    '  docker-desktop         Running         2',
    '  docker-desktop-data    Stopped         2',
    '  rancher-desktop        Stopped         2',
    '  evil;rm -rf /          Stopped         2'
  ].join('\r\n');
  const utf16WithBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(english, 'utf16le')]);
  assert.ok(decodeWslOutput(utf16WithBom).includes('Ubuntu-24.04'));

  const parsed = parseWslListVerbose(utf16WithBom);
  assert.deepEqual(parsed, [
    { alias: 'wsl-Ubuntu-24.04', distro: 'Ubuntu-24.04', state: 'Running', running: true, version: 2, isDefault: true },
    { alias: 'wsl-Debian', distro: 'Debian', state: 'Stopped', running: false, version: 2, isDefault: false },
    { alias: 'wsl-Ubuntu-22.04', distro: 'Ubuntu 22.04', state: 'Stopped', running: false, version: 2, isDefault: false }
  ]);

  const chinese = Buffer.from([
    '  名称                   状态            版本',
    '* Ubuntu-24.04           正在运行        2',
    '  Arch                   已停止          2'
  ].join('\r\n'), 'utf16le');
  const parsedZh = parseWslListVerbose(chinese);
  assert.deepEqual(parsedZh.map(item => [item.alias, item.running, item.isDefault]), [
    ['wsl-Ubuntu-24.04', true, true],
    ['wsl-Arch', false, false]
  ]);

  // Empty / error messages yield no distros; leading '-' and cmd/OpenSSH metacharacters are rejected
  assert.deepEqual(parseWslListVerbose('Windows Subsystem for Linux has no installed distributions.\r\n'), []);
  assert.equal(wslHostAlias('bad`name'), '');
  assert.equal(wslHostAlias('-option-flag'), '');
  assert.equal(wslHostAlias('bad%TEMP%'), '');
  assert.equal(wslHostAlias('bad^caret'), '');

  // Empty WSL list backs off to 60s TTL on background polls while refresh() forces immediate re-probe
  const f = makeTempDir();
  try {
    let probes = 0;
    const emptyWsl = createWslHosts({
      home: f.home,
      dataDir: f.dataDir,
      platform: 'win32',
      ttlMs: 10,
      execSync: () => { probes++; return Buffer.from('Windows Subsystem for Linux has no installed distributions.\r\n', 'utf16le'); }
    });
    assert.deepEqual(emptyWsl.describe(), []);
    assert.deepEqual(emptyWsl.describe(), []);
    assert.equal(probes, 1, 'empty WSL result must stay cached under 60s backoff');
    assert.deepEqual(emptyWsl.refresh(), []);
    assert.equal(probes, 2, 'explicit refresh() bypasses empty backoff');
  } finally {
    f.clean();
  }
});

test('WSL inspect, setup, and install scripts are valid POSIX sh', { skip: process.platform === 'win32' }, () => {
  const f = makeTempDir();
  try {
    const inspectFile = join(f.root, 'inspect.sh');
    const setupFile = join(f.root, 'setup.sh');
    const installFile = join(f.root, 'install.sh');
    writeFileSync(inspectFile, WSL_INSPECT_SCRIPT);
    writeFileSync(setupFile, WSL_SETUP_SCRIPT);
    writeFileSync(installFile, WSL_INSTALL_SSHD_SCRIPT);
    execFileSync('sh', ['-n', inspectFile]);
    execFileSync('sh', ['-n', setupFile]);
    execFileSync('sh', ['-n', installFile]);
  } finally {
    f.clean();
  }
});

test('prepareHost configures strict host-key pinned SSH bridge and surfaces clear hint when openssh-server is missing', async () => {
  const f = makeTempDir();
  try {
    const keyPath = join(f.home, '.ssh', 'agy-max_ed25519');
    const clientPubKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIClientKey antigravity-max';
    writeFileSync(keyPath, 'PRIVATE');
    writeFileSync(`${keyPath}.pub`, `${clientPubKey}\n`);

    const wslListBuf = Buffer.from(
      '  NAME           STATE    VERSION\r\n* Ubuntu-24.04   Running  2\r\n  Arch           Stopped  2\r\n',
      'utf16le'
    );
    const execCalls = [];
    let stdinCaptured = '';
    const wsl = createWslHosts({
      home: f.home,
      dataDir: f.dataDir,
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      exists: p => p === 'C:\\Windows\\System32\\wsl.exe' ? true : existsSync(p),
      ensureKey: async () => ({ keyPath, publicKey: clientPubKey }),
      execSync: () => wslListBuf,
      execute: (cmd, args) => {
        execCalls.push({ cmd, args });
        if (args.includes('Arch') && !args.includes('-u')) {
          return Promise.resolve({ stdout: 'AGY_WSL_INFO=alice\t/home/alice\t\tpacman\n', stderr: '' });
        }
        if (!args.includes('-u')) {
          return Promise.resolve({ stdout: 'AGY_WSL_INFO=alice\t/home/alice\t/usr/sbin/sshd\tapt\n', stderr: '' });
        }
        const promise = Promise.resolve({
          stdout: 'AGY_WSL_HOSTKEY=ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey root@wsl\n',
          stderr: ''
        });
        promise.child = {
          stdin: {
            on() {},
            end(chunk) { stdinCaptured += String(chunk || ''); }
          }
        };
        return promise;
      }
    });

    await assert.rejects(
      () => wsl.prepareHost('wsl-Arch'),
      /未安装 openssh-server.*pacman -Sy --noconfirm openssh/
    );

    const prepared = await wsl.prepareHost('wsl-Ubuntu-24.04');
    assert.equal(prepared.ok, true);
    assert.equal(prepared.user, 'alice');
    assert.equal(prepared.configFile, join(f.home, '.ssh', 'agy-max-wsl.conf'));
    assert.equal(wsl.configFor('wsl-Ubuntu-24.04'), prepared.configFile);
    assert.equal(stdinCaptured.trim(), clientPubKey);
    // All wsl.exe invocations must use -e (direct exec) instead of -- (which runs the distro's default shell and expands $vars early)
    assert.equal(execCalls.length, 3);
    for (const call of execCalls) {
      assert.ok(call.args.includes('-e'), `expected -e in wsl args: ${JSON.stringify(call.args)}`);
      assert.equal(call.args.includes('--'), false, `unexpected -- in wsl args: ${JSON.stringify(call.args)}`);
    }

    const known = readFileSync(join(f.dataDir, 'wsl-known-wsl-Ubuntu-24.04'), 'utf8');
    assert.match(known, /^wsl-Ubuntu-24\.04 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey/);

    const conf = readFileSync(prepared.configFile, 'utf8');
    assert.match(conf, /^Host wsl-Ubuntu-24\.04$/m);
    assert.match(conf, /^\s+User alice$/m);
    assert.match(conf, /^\s+StrictHostKeyChecking yes$/m);
    assert.match(conf, /^\s+GlobalKnownHostsFile none$/m);
    assert.match(conf, /^\s+HostKeyAlias wsl-Ubuntu-24\.04$/m);
    assert.match(conf, /ProxyCommand C:\\Windows\\System32\\wsl\.exe -d Ubuntu-24\.04 -u root -e \/var\/lib\/agy-max-wsl\/proxy\.sh/);

    // Verify quoting when distro contains spaces
    const spacedConf = renderWslSshConfig({
      hosts: [{ alias: 'wsl-Ubuntu-22.04', distro: 'Ubuntu 22.04', user: 'alice' }],
      keyPath,
      dataDir: f.dataDir,
      wslExe: 'C:\\Windows\\System32\\wsl.exe'
    });
    assert.match(spacedConf, /ProxyCommand C:\\Windows\\System32\\wsl\.exe -d "Ubuntu 22\.04" -u root -e \/var\/lib\/agy-max-wsl\/proxy\.sh/);
  } finally {
    f.clean();
  }
});

test('window relay and ssh-remote service expose WSL hosts only on Windows, preserve ~/.ssh/config precedence, and prepare on connect', async () => {
  const f = makeTempDir();
  try {
    // Explicit user ~/.ssh/config entry for wsl-Debian must not be shadowed by auto-discovery
    writeFileSync(join(f.home, '.ssh', 'config'), 'Host wsl-Debian\n  HostName 127.0.0.1\n  User custom\n  Port 2222\n');

    const fakeConfigPath = join(f.home, '.ssh', 'agy-max-wsl.conf');
    const preparedHosts = new Set();
    const wslHostsWin = {
      supported: true,
      describe: () => [
        { alias: 'wsl-Ubuntu-24.04', distro: 'Ubuntu-24.04', state: 'Running', running: true, version: 2, isDefault: true, user: '', prepared: preparedHosts.has('wsl-Ubuntu-24.04') },
        { alias: 'wsl-Debian', distro: 'Debian', state: 'Stopped', running: false, version: 2, isDefault: false, user: '', prepared: false }
      ],
      refresh() { return this.describe(); },
      isHost: alias => alias === 'wsl-Ubuntu-24.04' || alias === 'wsl-Debian',
      configFor: alias => (preparedHosts.has(alias) ? fakeConfigPath : ''),
      prepareHost: async alias => {
        preparedHosts.add(alias);
        writeFileSync(fakeConfigPath, `# prepared ${alias}\n`);
        return { ok: true, alias, distro: 'Ubuntu-24.04', user: 'alice', configFile: fakeConfigPath };
      }
    };

    const windows = new Map([
      ['win-local', { targetId: 'win-local', sshHost: '', sshKind: 'local' }]
    ]);
    const connectCalls = [];
    const hubWindows = {
      list: () => [...windows.values()],
      cdpSend: async () => ({}),
      pollNow: async () => {},
      evalIn: async (_id, expr) => {
        if (expr.includes('sshRemote?.connect')) {
          connectCalls.push(expr);
          windows.set('win-wsl', { targetId: 'win-wsl', sshHost: 'wsl-Ubuntu-24.04', sshKind: 'ssh' });
          return { ok: true };
        }
        return null;
      }
    };

    const tabsStore = createSshTabsStore({ filePath: join(f.dataDir, 'ssh-tabs.json') });
    const relay = createWindowRelay({
      hubWindows,
      tabsStore,
      validateDestination: validateSshDestination,
      home: f.home,
      userDataDir: f.dataDir,
      wslHosts: wslHostsWin,
      sleep: async () => {}
    });

    const snap = relay.snapshot('');
    const ubuntu = snap.availableHosts.find(item => item.host === 'wsl-Ubuntu-24.04');
    const debian = snap.availableHosts.find(item => item.host === 'wsl-Debian');
    assert.ok(ubuntu);
    assert.equal(ubuntu.source, 'wsl');
    assert.equal(ubuntu.detail, 'WSL 2 (Ubuntu-24.04)');
    assert.equal(ubuntu.wsl.running, true);
    // User's ~/.ssh/config entry wins over auto-discovered WSL with the same alias
    assert.ok(debian);
    assert.equal(debian.source, 'config');
    assert.equal(debian.detail, 'custom@127.0.0.1:2222');

    // Connecting prepares the WSL SSH bridge and passes the generated configFile to sshRemote.connect
    const switched = await relay.switchTo({ sourceTargetId: 'win-local', callerHost: '', targetHost: 'wsl-Ubuntu-24.04' });
    assert.equal(switched.ok, true);
    assert.equal(preparedHosts.has('wsl-Ubuntu-24.04'), true);
    assert.equal(connectCalls.length, 1);
    assert.ok(connectCalls[0].includes(JSON.stringify(fakeConfigPath)));

    // Verify service.mjs sshServers.list includes WSL on Windows and excludes on Linux
    const makeServiceHandlers = async ({ platform, wslHosts }) => {
      const handlers = new Map();
      const bus = {
        registerRpc: (_mod, names, handler) => {
          for (const name of names instanceof Set ? names : [names]) handlers.set(name, handler);
        },
        on() {},
        onUnload() {}
      };
      await registerModule(bus, {
        pluginRoot: join(import.meta.dirname, '..'),
        dataDir: f.dataDir,
        userDataDir: f.dataDir,
        home: f.home,
        platform,
        ...(wslHosts ? { wslHosts } : {}),
        settings: { get: () => ({}) },
        hubWindows: { list: () => [] }
      });
      return handlers;
    };

    const winHandlers = await makeServiceHandlers({ platform: 'win32', wslHosts: wslHostsWin });
    const winServers = (await winHandlers.get('sshServers.')({ method: 'sshServers.list' }, { sshKind: 'local', resolveHost: async () => '' })).servers;
    const winUbuntu = winServers.find(r => r.host === 'wsl-Ubuntu-24.04');
    const winDebian = winServers.find(r => r.host === 'wsl-Debian');
    assert.ok(winUbuntu);
    assert.equal(winUbuntu.inConfig, false);
    assert.equal(winUbuntu.manualOnly, true);
    assert.equal(winUbuntu.wsl.distro, 'Ubuntu-24.04');
    assert.equal(winDebian.inConfig, true);
    assert.equal(winDebian.wsl, undefined);
    const winTabsSnap = await winHandlers.get('sshTabs.')({ method: 'sshTabs.list' }, { sshKind: 'local', resolveHost: async () => '' });
    assert.equal(winTabsSnap.availableHosts.find(h => h.host === 'wsl-Ubuntu-24.04')?.source, 'wsl');

    const linuxHandlers = await makeServiceHandlers({ platform: 'linux' });
    const linuxServers = (await linuxHandlers.get('sshServers.')({ method: 'sshServers.list' }, { sshKind: 'local', resolveHost: async () => '' })).servers;
    assert.equal(linuxServers.some(r => r.host === 'wsl-Ubuntu-24.04'), false);
    assert.equal(linuxServers.some(r => r.wsl), false);
    const linuxTabsSnap = await linuxHandlers.get('sshTabs.')({ method: 'sshTabs.list' }, { sshKind: 'local', resolveHost: async () => '' });
    assert.equal(linuxTabsSnap.availableHosts.some(h => h.source === 'wsl'), false);
  } finally {
    f.clean();
  }
});

test('installSshd installs openssh-server on demand, surfaces needsWslSshd on switch/check, and restricts install RPC to local window', async () => {
  const f = makeTempDir();
  try {
    writeFileSync(join(f.home, '.ssh', 'config'), 'Host wsl-Debian\n  HostName 127.0.0.1\n  User custom\n');
    const keyPath = join(f.home, '.ssh', 'agy-max_ed25519');
    const clientPubKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIClientKey antigravity-max';
    writeFileSync(keyPath, 'PRIVATE');
    writeFileSync(`${keyPath}.pub`, `${clientPubKey}\n`);

    const wslListBuf = Buffer.from(
      '  NAME           STATE    VERSION\r\n* Ubuntu-24.04   Running  2\r\n  Custom         Stopped  2\r\n  Debian         Stopped  2\r\n',
      'utf16le'
    );
    let ubuntuHasSshd = false;
    let failInstall = false;
    const execCalls = [];
    const wsl = createWslHosts({
      home: f.home,
      dataDir: f.dataDir,
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      exists: p => p === 'C:\\Windows\\System32\\wsl.exe' ? true : existsSync(p),
      ensureKey: async () => ({ keyPath, publicKey: clientPubKey }),
      execSync: () => wslListBuf,
      execute: (cmd, args) => {
        execCalls.push({ cmd, args });
        if (args.includes('Custom') && !args.includes('-u')) {
          return Promise.resolve({ stdout: 'AGY_WSL_INFO=root\t/root\t\t\n', stderr: '' });
        }
        if (args.includes('agy-wsl-install-sshd')) {
          if (failInstall) {
            return Promise.reject(Object.assign(Error('exit 100'), { stderr: 'E: Unable to fetch some archives\nE: Failed to fetch\n' }));
          }
          ubuntuHasSshd = true;
          return Promise.resolve({ stdout: 'Setting up openssh-server ...\n', stderr: '' });
        }
        if (!args.includes('-u')) {
          return Promise.resolve({
            stdout: `AGY_WSL_INFO=root\t/root\t${ubuntuHasSshd ? '/usr/sbin/sshd' : ''}\tapt\n`,
            stderr: ''
          });
        }
        const promise = Promise.resolve({
          stdout: 'AGY_WSL_HOSTKEY=ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey root@wsl\n',
          stderr: ''
        });
        promise.child = { stdin: { on() {}, end() {} } };
        return promise;
      }
    });

    // allowMissingSshd returns structured install payload for supported package managers, throws for unknown PM
    const missing = await wsl.prepareHost('wsl-Ubuntu-24.04', { allowMissingSshd: true });
    assert.equal(missing.ok, false);
    assert.deepEqual(missing.needsSshdInstall, {
      alias: 'wsl-Ubuntu-24.04',
      distro: 'Ubuntu-24.04',
      packageManager: 'apt',
      installCommand: 'sudo apt update && sudo apt install -y openssh-server',
      canAutoInstall: true
    });
    await assert.rejects(() => wsl.prepareHost('wsl-Custom', { allowMissingSshd: true }), /未安装 openssh-server/);

    // Window relay returns needsWslSshd without leaving a stray unpinned tab, and refuses from SSH windows
    const tabsStore = createSshTabsStore({ filePath: join(f.dataDir, 'ssh-tabs.json') });
    const relay = createWindowRelay({
      hubWindows: {
        list: () => [{ targetId: 'win-local', sshHost: '', sshKind: 'local' }],
        cdpSend: async () => ({}),
        pollNow: async () => {},
        evalIn: async () => ({ ok: true })
      },
      tabsStore,
      validateDestination: validateSshDestination,
      home: f.home,
      userDataDir: f.dataDir,
      wslHosts: wsl,
      sleep: async () => {}
    });

    const sw = await relay.switchTo({ sourceTargetId: 'win-local', callerHost: '', targetHost: 'wsl-Ubuntu-24.04' });
    assert.equal(sw.ok, true);
    assert.equal(sw.needsWslSshd?.distro, 'Ubuntu-24.04');
    assert.equal(tabsStore.list().some(t => t.host === 'wsl-Ubuntu-24.04'), false);
    await assert.rejects(
      () => relay.switchTo({ sourceTargetId: 'win-other', callerHost: 'prod', targetHost: 'wsl-Ubuntu-24.04' }),
      /本机窗口/
    );

    // Service RPCs: sshServers.check reports wslSshdMissing, sshTabs.installWslSshd enforces local window & installs
    const handlers = new Map();
    const progressEvents = [];
    const bus = {
      registerRpc: (_mod, names, handler) => {
        for (const name of names instanceof Set ? names : [names]) handlers.set(name, handler);
      },
      on() {},
      onUnload() {}
    };
    await registerModule(bus, {
      pluginRoot: join(import.meta.dirname, '..'),
      dataDir: f.dataDir,
      userDataDir: f.dataDir,
      home: f.home,
      platform: 'win32',
      wslHosts: wsl,
      settings: { get: () => ({}) },
      hubWindows: {
        list: () => [{ targetId: 'win-local', sshHost: '', sshKind: 'local' }],
        evalIn: async (_id, expr) => {
          if (expr.includes('__agySshTabsProgress')) progressEvents.push(expr);
          return null;
        }
      }
    });

    const checkBefore = await handlers.get('sshServers.')(
      { method: 'sshServers.check', host: 'wsl-Ubuntu-24.04' },
      { sshKind: 'local', resolveHost: async () => '' }
    );
    assert.equal(checkBefore.check.status, 'error');
    assert.equal(checkBefore.check.wslSshdMissing?.canAutoInstall, true);

    const checkUnsupportedPm = await handlers.get('sshServers.')(
      { method: 'sshServers.check', host: 'wsl-Custom' },
      { sshKind: 'local', resolveHost: async () => '' }
    );
    assert.equal(checkUnsupportedPm.ok, true);
    assert.equal(checkUnsupportedPm.check.status, 'error');
    assert.equal(checkUnsupportedPm.check.wslSshdMissing?.canAutoInstall, false);

    await assert.rejects(
      () => handlers.get('sshTabs.')({ method: 'sshTabs.installWslSshd', host: 'wsl-Ubuntu-24.04' }, { sshKind: 'ssh', resolveHost: async () => 'prod' }),
      /本机窗口/
    );
    await assert.rejects(
      () => handlers.get('sshTabs.')({ method: 'sshTabs.installWslSshd', host: 'wsl-Debian' }, { sshKind: 'local', resolveHost: async () => '' }),
      /不是可自动配置的本地 WSL/
    );

    // Failure surfaces package manager stderr details cleanly
    failInstall = true;
    await assert.rejects(
      () => handlers.get('sshTabs.')({ method: 'sshTabs.installWslSshd', host: 'wsl-Ubuntu-24.04' }, { sshKind: 'local', resolveHost: async () => '' }),
      /安装 openssh-server 失败[\s\S]*Failed to fetch/
    );

    // Successful install runs -u root -e sh -c <install script> agy-wsl-install-sshd apt, then configures SSH bridge
    failInstall = false;
    const installed = await handlers.get('sshTabs.')(
      { method: 'sshTabs.installWslSshd', host: 'wsl-Ubuntu-24.04' },
      { sshKind: 'local', resolveHost: async () => '' }
    );
    assert.equal(installed.ok, true);
    assert.equal(installed.installed, true);
    assert.equal(installed.user, 'root');
    assert.equal(wsl.configFor('wsl-Ubuntu-24.04'), join(f.home, '.ssh', 'agy-max-wsl.conf'));
    assert.ok(progressEvents.some(e => e.includes('"stage":"wslInstall"')));
    assert.ok(progressEvents.some(e => e.includes('"stage":"done"')));
    const installCall = execCalls.find(c => c.args.includes('agy-wsl-install-sshd'));
    assert.ok(installCall);
    assert.ok(installCall.args.includes('-e'));
    assert.equal(installCall.args.includes('--'), false);
    assert.equal(installCall.args.at(-1), 'apt');

    // Second call when sshd is already installed skips package manager
    const beforeCalls = execCalls.length;
    const second = await wsl.installSshd('wsl-Ubuntu-24.04');
    assert.equal(second.alreadyInstalled, true);
    assert.equal(execCalls.slice(beforeCalls).some(c => c.args.includes('agy-wsl-install-sshd')), false);
  } finally {
    f.clean();
  }
});
