import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { ensureMaxKey } from './ssh-key.mjs';
import { COLAB_IDLE_PROBE, createColabIdleClock } from './colab-idle.mjs';
import { COLAB_RCLONE_CHECK, COLAB_RCLONE_FLUSH, COLAB_RCLONE_MOUNT, RCLONE_REMOTE, colabRcloneConfig } from './colab-rclone.mjs';
import { COLAB_WORKSPACE_PREP } from './colab-workspace.mjs';
import { COLAB_DRIVE_FLUSH } from './colab-drive.mjs';

// Google Colab runtimes as SSH hosts, through Google's own `colab` CLI (google-colab-cli).
// Colab lets one SSH connection into a runtime; Antigravity's ssh turns multiplexing off, so every
// connection goes one hop further in, through a shared ControlMaster that holds that single slot.
// The runtime is thrown away on every stop, so Google Drive is the only place that survives it.

export const COLAB_GPUS = Object.freeze(['T4', 'L4', 'A100', 'H100', 'G4']);
export const COLAB_LINK_PREFIX = 'agy-colab-link-';
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/;
// Each path segment becomes a quoted positional argument, not shell source.
const FOLDER_RE = /^[\p{L}\p{N}._ /-]{1,200}$/u;
// Paths are written into ProxyCommand lines that a shell runs.
const SAFE_PATH_RE = /^\/[^"'`$\\\r\n\0]*$/;
const AUTH_CODE_RE = /^[A-Za-z0-9/_.~-]{10,512}$/;
const ALLOCATION_UNKNOWN = '上次开机结果尚未确认，可能正在计费；已阻止重复开机。请在 Colab「管理会话」核对未识别的运行时；若没有机器，5 分钟后可重试。';
const execFileAsync = promisify(execFile);

export function parseColabUsage(text) {
  const out = String(text || '');
  const balance = out.match(/Current balance:\s*(-?[\d.]+)/);
  if (!balance) return null;
  return {
    balance: Number(balance[1]),
    ratePerHour: Number(out.match(/Usage rate:\s*([\d.]+)/)?.[1] || 0),
    assignments: Number(out.match(/Active assignments:\s*(\d+)/)?.[1] || 0)
  };
}

export const parseColabAuthUrl = text => String(text || '').match(/https:\/\/accounts\.google\.com\/\S+/)?.[0] || '';

// Column one of `colab sessions`: "[name] endpoint | Hardware: ..."; orphaned server assignments are "[?]".
export function parseColabSessions(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/^\[([^\]]+)\]\s+(\S+)\s+\|/);
    if (match) rows.push({ name: match[1], endpoint: match[2] });
  }
  return rows;
}

// The CLI's own explanation, e.g. "[colab] Backend rejected accelerator 'A100'. ...".
export function colabErrorMessage(stderr, fallback) {
  const text = String(stderr || '');
  if (/Forbidden \(HTTP 403\)/.test(text)) {
    return 'Colab 拒绝了 SSH 握手（HTTP 403）。旧版 CLI 有已知问题（github.com/googlecolab/google-colab-cli/issues/320），可用 uv tool upgrade google-colab-cli 更新；若已是新版，请核对登录与运行时权限后重试。';
  }
  if (/Backend rejected accelerator/.test(text)) return '当前账号没有这种 GPU 的额度，换一种 GPU 再试。';
  if (/Allocation refused/.test(text)) return 'Colab 暂时分配不出这台机器（同时开的机器太多或这种 GPU 正紧张），稍后再试或换一种 GPU。';
  if (/SSH session limit|Already-active SSH session/.test(text)) return '这台 Colab 机器的 SSH 名额已被别的程序占用，关掉其他连到它的 colab ssh 后再试。';
  if (/mount failed/.test(text)) return 'Drive 授权后挂载失败，请重新连接以重试挂载；运行时仍然保留。';
  // Progress lines ("Creating session…") come first; the reason is the last one.
  const line = text.split(/\r?\n/).map(item => item.trim()).filter(item => item.startsWith('[colab]')).at(-1);
  return line ? line.replace(/^\[colab\]\s*/, '') : fallback;
}

export function findColabCli({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  // Apps started from the Dock get a short PATH, so also look where uv, pipx and Homebrew put the command.
  const dirs = [...String(env.PATH || '').split(delimiter), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  if (env.AGY_COLAB_BIN && exists(env.AGY_COLAB_BIN)) return env.AGY_COLAB_BIN;
  return dirs.filter(Boolean).map(dir => join(dir, 'colab')).find(file => exists(file)) || '';
}

export function findUv({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  const dirs = [...String(env.PATH || '').split(delimiter), join(home, '.local', 'bin'), join(home, '.cargo', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return dirs.filter(Boolean).map(dir => join(dir, 'uv')).find(file => exists(file)) || '';
}

export function renderColabSshConfig({ hosts, configPath, storePath, colabPath, keyPath, logPath, endpoints = {} }) {
  const dataDir = dirname(storePath);
  for (const value of [configPath, storePath, colabPath, keyPath, logPath, dataDir]) {
    if (!SAFE_PATH_RE.test(String(value || '')) || value.includes('%')) throw Error('Colab 相关文件的路径里有不支持的字符');
  }
  const lines = ['# Written by Antigravity Max for Google Colab runtimes; edits are overwritten.', ''];
  for (const { alias } of hosts) {
    if (!NAME_RE.test(alias)) continue;
    const link = `${COLAB_LINK_PREFIX}${alias}`;
    const auth = [`  IdentityFile "${keyPath}"`, '  IdentitiesOnly yes', '  StrictHostKeyChecking yes',
      `  UserKnownHostsFile "${join(dataDir, `colab-known-${alias}`)}"`, '  GlobalKnownHostsFile /dev/null', `  HostKeyAlias ${alias}`, '  LogLevel ERROR'];
    // Never reuse an unverified master from an old version or from a previous runtime.
    const socketId = createHash('sha256').update(JSON.stringify([configPath, alias, endpoints[alias]?.endpoint || ''])).digest('hex').slice(0, 32);
    lines.push(
      `Host ${alias}`,
      '  HostName 127.0.0.1',
      '  Port 2222',
      '  User root',
      `  ProxyCommand ssh -F "${configPath}" -W %h:%p ${link}`,
      ...auth,
      '',
      `Host ${link}`,
      '  User root',
      // The CLI's command mode refuses missing sessions even if the store changes after the local check.
      // shortcut: 0.8.1 exposes this as an internal option; switch to a public no-create flag when available.
      `  ProxyCommand /bin/sh -c 'exec 2>>"$5"; grep -qF "\\"$1\\": {" "$2" 2>/dev/null || { echo "[colab] $1 is not running" >&2; exit 1; }; exec "$3" --config "$2" ssh --proxy-mode --colab-internal-mode cmd -s "$1" -i "$4"' sh ${alias} "${storePath}" "${colabPath}" "${keyPath}.pub" "${logPath}"`,
      ...auth,
      '  ControlMaster auto',
      `  ControlPath ~/.ssh/agy-colab-v2-${socketId}`,
      // Antigravity Max keeps its own connection open while a host runs, so the runtime never idles out under it.
      '  ControlPersist 10m',
      '  ServerAliveInterval 30',
      '  ServerAliveCountMax 4',
      ''
    );
  }
  return lines.join('\n');
}

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

function readFileSafe(file) {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}

function writePrivate(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

export function createColab({
  home = homedir(), dataDir, platform = process.platform, env = process.env,
  execute = execFileAsync, spawnProcess = spawn, exists = existsSync, vault = null,
  timers = { setTimeout, clearTimeout }, ssh = env.ANTIGRAVITY_SSH_BIN || 'ssh'
}) {
  const configPath = join(home, '.ssh', 'agy-max-colab.conf');
  const storePath = join(dataDir, 'colab-sessions.json');
  const registryPath = join(dataDir, 'colab-hosts.json');
  const knownHostPath = alias => join(dataDir, `colab-known-${alias}`);
  const logPath = join(dataDir, 'colab-ssh.log');
  // shortcut: the shared SSH connection is only tested on macOS; validate other platforms before enabling them.
  const supported = platform === 'darwin';
  const cli = () => findColabCli({ env, home, exists });
  let login = null; // { child, done } while the CLI waits for the pasted authorization code
  const mounts = new Map(); // alias -> { child, output, url, done } while drivemount waits or runs
  const keepAlive = new Map(); // alias -> ssh child holding the runtime open while it runs
  const reconnects = new Map();
  const idleBaselines = new Map();
  const observeIdle = createColabIdleClock();
  const stopping = new Set();

  const hosts = () => (supported ? (readJson(registryPath, {})?.hosts || []) : [])
    .filter(item => NAME_RE.test(item?.alias || '') && COLAB_GPUS.includes(item.gpu));
  const find = alias => hosts().find(item => item.alias === alias) || null;
  const running = alias => Boolean(readJson(storePath, {})?.[alias]);
  const configFor = alias => (find(alias) ? configPath : '');
  const describe = () => {
    const sessions = readJson(storePath, {});
    return hosts().map(item => ({ ...item, running: Boolean(sessions?.[item.alias]), mounting: mounts.has(item.alias),
      activeGpu: sessions?.[item.alias]?.accelerator || '' }));
  };

  function requireCli() {
    if (!supported) throw Error('Colab 连接暂只支持 macOS');
    const colab = cli();
    if (!colab) throw Error('没有找到 Colab 命令行工具，请先在终端运行 uv tool install google-colab-cli');
    return colab;
  }

  function writeConfig(list, keyPath, colab) {
    mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 });
    writePrivate(configPath, renderColabSshConfig({ hosts: list, configPath, storePath, colabPath: colab, keyPath, logPath, endpoints: readJson(storePath, {}) }));
  }

  function saveHosts(list) {
    mkdirSync(dataDir, { recursive: true });
    writePrivate(registryPath, `${JSON.stringify({ hosts: list }, null, 2)}\n`);
  }

  // Runs a script through the one verified shared SSH connection.
  async function remoteScript(alias, script, { timeout = 120000, args = [], input } = {}) {
    const encoded = Buffer.from(script, 'utf8').toString('base64');
    const command = [`sh -c "$(echo ${encoded} | base64 -d)" sh`, ...args.map(arg => `'${String(arg).replace(/'/g, `'\\''`)}'`)].join(' ');
    const result = execute(ssh, ['-F', configPath, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', `${COLAB_LINK_PREFIX}${alias}`, command],
      { timeout, windowsHide: true });
    result.child?.stdin?.on?.('error', () => {});
    result.child?.stdin?.end(input);
    return result;
  }

  async function kernelExec(alias, code, seconds) {
    const run = execute(requireCli(), ['--config', storePath, 'exec', '-s', alias, '--timeout', String(seconds)], { timeout: (seconds + 15) * 1000 });
    run.child?.stdin?.on?.('error', () => {});
    run.child?.stdin?.end(code);
    return (await run).stdout;
  }

  const pins = new Map();
  async function pinHostKey(alias) {
    const endpoint = readJson(storePath, {})?.[alias]?.endpoint;
    if (!endpoint) throw Error('找不到要验证的 Colab 运行时');
    const pinned = knownHostPath(alias);
    if (pins.get(alias) === endpoint && existsSync(pinned)) return;
    const stdout = await kernelExec(alias, `from pathlib import Path\nprint('AGY_HOST_KEY', Path('/etc/ssh/ssh_host_ed25519_key.pub').read_text().strip())\n`, 20);
    const key = String(stdout).match(/^AGY_HOST_KEY ([A-Za-z0-9-]+ [A-Za-z0-9+/]{68})(?: [^\r\n]*)?$/m)?.[1];
    if (!key || key.split(' ')[0] !== 'ssh-ed25519' || readJson(storePath, {})?.[alias]?.endpoint !== endpoint) throw Error('无法验证 Colab 的 SSH 主机密钥');
    writePrivate(pinned, `${alias} ${key}\n`);
    pins.set(alias, endpoint);
  }

  async function prepareTransport(alias) {
    const colab = requireCli();
    const { keyPath } = await ensureMaxKey({ home, platform, execute });
    await pinHostKey(alias);
    writeConfig(hosts(), keyPath, colab);
  }

  async function trustedScript(alias, script, options) {
    await prepareTransport(alias);
    return remoteScript(alias, script, options);
  }

  const driveFolderOf = host => (host.driveFolder || `agy-max/${host.alias}`).replace(/^\/+|\/+$/g, '');
  const driveRoot = host => `/content/drive/MyDrive/${driveFolderOf(host)}`;

  // One session of the shared connection, so later ssh calls ride it at once.
  async function openShared(alias) {
    const result = await execute(ssh, ['-F', configPath, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=60', `${COLAB_LINK_PREFIX}${alias}`, 'true'],
      { timeout: 120000, windowsHide: true })
      .catch(error => {
        const reason = `${readFileSafe(logPath)}\n${error.stderr || ''}`;
        throw Error(colabErrorMessage(reason, `没能连上 Colab 机器 ${alias}`));
      });
    return result;
  }

  async function status() {
    if (!supported) return { supported: false };
    const colab = cli();
    const uv = findUv({ env, home, exists });
    if (!colab) return { supported: true, installed: false, uv: Boolean(uv) };
    const query = execute(colab, ['usage'], { timeout: 30000, windowsHide: true });
    // A signed-out CLI asks for an authorization code on stdin; closed stdin makes it stop instead of waiting.
    query.child?.stdin?.end();
    try {
      const usage = parseColabUsage((await query).stdout);
      if (!usage) throw Error('无法读取 Colab 额度');
      return { supported: true, installed: true, signedIn: true, uv: Boolean(uv), ...usage };
    } catch (error) {
      if (parseColabAuthUrl(error.stderr)) return { supported: true, installed: true, signedIn: false, uv: Boolean(uv) };
      throw Error(colabErrorMessage(error.stderr, error.message || '无法读取 Colab 额度'));
    }
  }

  // One-click install for computers that already have uv; without uv the dialog shows the command.
  async function installCli() {
    if (!supported) throw Error('Colab 连接暂只支持 macOS');
    const uv = findUv({ env, home, exists });
    if (!uv) return { installed: false, needsUv: true };
    await execute(uv, ['tool', 'install', 'google-colab-cli'], { timeout: 600000, windowsHide: true })
      .catch(error => { throw Error(colabErrorMessage(error.stderr || error.message, '安装 Colab 命令行工具失败')); });
    return status();
  }

  // Google's copy-paste flow: the CLI prints a sign-in URL, the page shows a code, and the CLI reads that code.
  async function startLogin() {
    const colab = requireCli();
    login?.child.kill();
    const child = spawnProcess(colab, ['usage'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    const current = { child };
    login = current;
    current.done = new Promise(resolve => child.on('close', code => {
      if (login === current) login = null;
      resolve({ code, stdout, stderr });
    }));
    const killTimer = setTimeout(() => child.kill(), 600000);
    killTimer.unref?.();
    child.on('close', () => clearTimeout(killTimer));
    child.stdout.on('data', chunk => { stdout += chunk; });
    const url = await new Promise((resolve, reject) => {
      const giveUp = setTimeout(() => reject(Error('Colab 命令行工具没有给出登录链接')), 30000);
      child.stderr.on('data', chunk => {
        stderr += chunk;
        const found = parseColabAuthUrl(stderr);
        if (found) { clearUp(found); }
      });
      const clearUp = found => { clearTimeout(giveUp); resolve(found); };
      current.done.then(({ code }) => {
        clearTimeout(giveUp);
        const usage = parseColabUsage(stdout);
        // Already signed in: there is nothing to paste.
        if (usage) resolve('');
        else reject(Error(colabErrorMessage(stderr, `Colab 命令行工具意外退出（${code}）`)));
      });
    });
    return url ? { url } : { signedIn: true, ...parseColabUsage(stdout) };
  }

  async function finishLogin(code) {
    const clean = String(code || '').trim();
    if (!AUTH_CODE_RE.test(clean)) throw Error('授权码格式不对，请从 Google 页面完整复制');
    if (!login) throw Error('登录已过期，请重新点「用 Google 登录」');
    const { done, child } = login;
    child.stdin.end(`${clean}\n`);
    const result = await done;
    const usage = parseColabUsage(result.stdout);
    if (result.code !== 0 || !usage) throw Error(colabErrorMessage(result.stderr, '授权码无效或已过期，请重新登录'));
    // The new sign-in may be another Google account; its runtimes must not receive a sign-in saved from the old one.
    for (const host of hosts()) vault?.deleteSecret(signInScope(host.alias));
    return { supported: true, installed: true, signedIn: true, ...usage };
  }

  async function saveHost({ alias, gpu, highMem = false, driveFolder = '', keepSignIn, rcloneRemote, installRequirements, autoStop }) {
    const name = String(alias || '').trim();
    if (!NAME_RE.test(name) || name.startsWith(COLAB_LINK_PREFIX)) throw Error('名称只能用字母、数字、点、横线和下划线');
    if (!COLAB_GPUS.includes(gpu)) throw Error('不支持的 GPU 类型');
    const folder = String(driveFolder || '').trim().replace(/\/+$/g, '');
    if (folder && (!FOLDER_RE.test(folder) || folder.split('/').some(part => !part.trim() || part === '.' || part === '..'))) {
      throw Error('Drive 文件夹必须是相对于「我的云端硬盘」的路径，例如 训练/实验一');
    }
    const prev = find(name);
    const selected = folder || prev?.driveFolder || `agy-max/${name}`;
    const remote = rcloneRemote === undefined ? prev?.rcloneRemote || '' : String(rcloneRemote).trim();
    if (remote && !RCLONE_REMOTE.test(remote)) throw Error('rclone remote 名称无效，只填本机配置的 remote 名，不带冒号。');
    if (prev && (selected !== driveFolderOf(prev) || remote !== (prev.rcloneRemote || ''))) throw Error('更换 Drive 或工作目录请新建一个 Colab 主机。');
    if (hosts().some(item => item.alias !== name && (item.rcloneRemote || '') === remote && driveFolderOf(item) === selected)) {
      throw Error('这个 Drive 工作目录已被另一台 Colab 主机使用。');
    }
    const colab = requireCli();
    const { keyPath } = await ensureMaxKey({ home, platform, execute });
    if (prev?.keepSignIn && keepSignIn === false && !vault?.deleteSecret(signInScope(name))?.ok) {
      throw Error('无法从本机钥匙串删除已保存的登录，请解锁钥匙串后重试。');
    }
    const entry = {
      alias: name,
      gpu,
      highMem: Boolean(highMem),
      driveFolder: selected,
      ...(remote ? { rcloneRemote: remote } : {}),
      keepSignIn: keepSignIn === undefined ? prev?.keepSignIn === true : keepSignIn === true,
      installRequirements: installRequirements === undefined ? prev?.installRequirements === true : installRequirements === true,
      autoStop: autoStop === undefined ? prev?.autoStop === true : autoStop === true,
      ...(prev?.allocationPending ? { allocationPending: prev.allocationPending } : {}),
      ...(prev?.startedAt ? { startedAt: prev.startedAt } : {})
    };
    const list = [...hosts().filter(item => item.alias !== name), entry];
    writeConfig(list, keyPath, colab);
    saveHosts(list);
    return { ok: true, alias: name, configFile: configPath };
  }

  const signInPath = '"$HOME/.gemini/jetski-standalone-oauth-token"';
  const signInScope = alias => `colab-signin:${alias}`;
  const validSignIn = value => typeof value === 'string' && value.length <= 65536 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
  async function saveSignIn(alias) {
    if (!vault) throw Error('macOS 钥匙串不可用，请先关闭「记住远端登录」或解锁钥匙串。');
    try {
      const { stdout } = await trustedScript(alias, `set -eu
T=${signInPath}
[ ! -L "$T" ] || exit 1
if [ -f "$T" ]; then
  [ "$(wc -c < "$T")" -le 49152 ]
  base64 -w 0 "$T"
fi`, { timeout: 30000 });
      const value = stdout.trim();
      if (value && (!validSignIn(value) || !vault.writeSecret(signInScope(alias), value)?.ok)) throw Error('Cannot save sign-in');
    } catch {
      throw Error('未能把远端登录保存到本机钥匙串，已取消关机。可解锁钥匙串后重试，或关闭「记住远端登录」。');
    }
  }

  async function restoreSignIn(alias) {
    const saved = vault?.readSecret(signInScope(alias));
    if (!saved?.ok) throw Error('无法读取本机钥匙串，请解锁钥匙串后重试，或关闭「记住远端登录」。');
    if (!saved.exists) return;
    if (!validSignIn(saved.value)) throw Error('保存的远端登录记录格式不正确。');
    try {
      await trustedScript(alias, `set -eu
umask 077
T=${signInPath}
[ ! -L "$T" ] || exit 1
[ ! -e "$T" ] || exit 0
mkdir -p "$HOME/.gemini"
tmp=$(mktemp "$HOME/.gemini/.agy-colab-auth.XXXXXX")
trap 'rm -f "$tmp"' EXIT
base64 -d > "$tmp"
[ -s "$tmp" ]
mv -n "$tmp" "$T"`, { timeout: 30000, input: saved.value });
    } catch { throw Error('没能在验证过的 Colab 运行时恢复远端登录。'); }
  }

  // beforeRelease runs once Drive is confirmed written, just before the runtime is given back (e.g. to close its window).
  async function stop(alias, { beforeRelease } = {}) {
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    stopping.add(alias);
    try { return await stopRuntime(alias, beforeRelease); }
    finally { stopping.delete(alias); }
  }

  async function stopRuntime(alias, beforeRelease) {
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    const colab = requireCli();
    if (!running(alias)) return { ok: true };
    const pending = mounts.get(alias);
    if (pending) {
      if (!pending.url || !pending.child) throw Error('Google Drive 正在挂载，请等挂载结束再关机。');
      pending.child.kill();
      await pending.done;
    }
    if (host.keepSignIn) await saveSignIn(alias);
    // DriveFS needs the Colab kernel's environment; a local sync does not confirm upload.
    try {
      const stdout = host.rcloneRemote
        ? (await trustedScript(alias, COLAB_RCLONE_FLUSH, { timeout: 140000 })).stdout
        : await kernelExec(alias, COLAB_DRIVE_FLUSH, 125);
      if (!String(stdout).split(/\r?\n/).some(line => line.trim() === 'AGY_DRIVE_FLUSHED')) throw Error('Drive flush was not confirmed');
    } catch (error) {
      throw new Error('未能确认 Google Drive 已写完，已取消关机。请稍后重试。', { cause: error });
    }
    await beforeRelease?.();
    await execute(colab, ['--config', storePath, 'stop', '-s', alias], { timeout: 60000, windowsHide: true })
      .catch(error => { throw Error(colabErrorMessage(error.stderr, 'Drive 已卸载，但没能关掉 Colab 机器；请重试关机。')); });
    dropKeepAlive(alias);
    idleBaselines.delete(alias);
    pins.delete(alias);
    observeIdle(alias, false);
    await execute(ssh, ['-F', configPath, '-O', 'exit', `${COLAB_LINK_PREFIX}${alias}`], { timeout: 10000, windowsHide: true }).catch(() => {});
    return { ok: true };
  }

  async function syncSessions() {
    const colab = requireCli();
    const query = execute(colab, ['--config', storePath, 'sessions'], { timeout: 30000, windowsHide: true });
    query.child?.stdin?.on?.('error', () => {});
    query.child?.stdin?.end();
    return parseColabSessions((await query).stdout);
  }

  // Starts the runtime if needed and opens the shared connection, so later ssh calls ride it at once.
  async function ensureRunning(alias, onStage = () => {}, gpu) {
    const host = find(alias);
    if (!host) return false;
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    observeIdle(alias, false);
    if (gpu !== undefined && !COLAB_GPUS.includes(gpu)) throw Error('不支持的 GPU 类型');
    const colab = requireCli();
    // Do not allocate when we cannot reconcile active runtimes against the local store.
    const before = await syncSessions().catch(error => { throw new Error('无法核对 Colab 运行时，没有开新机器。请检查网络后重试。', { cause: error }); });
    if (!running(alias)) {
      if (host.allocationPending) {
        const pending = host.allocationPending;
        if (Date.now() - pending.at < 300000 || before.some(row => !pending.endpoints.includes(row.endpoint))) throw Error(ALLOCATION_UNKNOWN);
      }
      onStage('colab');
      const allocationPending = { at: Date.now(), endpoints: before.map(row => row.endpoint) };
      saveHosts(hosts().map(item => item.alias === alias ? { ...item, allocationPending } : item));
      try {
        await execute(colab, ['--config', storePath, 'new', '-s', alias, '--gpu', gpu || host.gpu, ...(host.highMem ? ['--high-mem'] : [])],
          { timeout: 300000, windowsHide: true });
      } catch (error) {
        // A failed allocation request may have committed on Google's side before the response was lost.
        const after = await syncSessions().catch(() => null);
        if (!running(alias)) {
          const rejected = /Backend rejected accelerator|Allocation refused/.test(String(error.stderr || ''));
          if (!after || after.some(row => !allocationPending.endpoints.includes(row.endpoint)) || !rejected) throw new Error(ALLOCATION_UNKNOWN, { cause: error });
          saveHosts(hosts().map(item => { if (item.alias !== alias) return item; const { allocationPending: _, ...rest } = item; return rest; }));
          throw Error(colabErrorMessage(error.stderr, '没能开出 Colab 机器'));
        }
      }
      if (!running(alias)) throw Error(ALLOCATION_UNKNOWN);
      const list = hosts().map(item => { if (item.alias !== alias) return item; const { allocationPending: _, ...rest } = item; return { ...rest, startedAt: Date.now() }; });
      saveHosts(list);
      const endpoint = readJson(storePath, {})?.[alias]?.endpoint;
      if (endpoint) idleBaselines.set(alias, { endpoint, processes: null });
    }
    // Obtain the runtime key through the Colab kernel before opening the only SSH slot.
    await prepareTransport(alias);
    // Fresh log per start, so a failure shows this attempt's reason.
    writePrivate(logPath, '');
    await openShared(alias);
    ensureKeepAlive(alias);
    return true;
  }

  async function isMounted(alias) {
    try {
      const cmd = find(alias)?.rcloneRemote
        ? `set -e\nif ! mountpoint -q /content/drive/MyDrive; then echo no; exit 0; fi\n[ "$(findmnt -rn -M /content/drive/MyDrive -o FSTYPE)" = fuse.rclone ]\n${COLAB_RCLONE_CHECK}\necho yes`
        : 'mountpoint -q /content/drive && [ -d /content/drive/MyDrive ] && echo yes || echo no';
      const { stdout } = await remoteScript(alias, cmd, { timeout: 30000 });
      if (!['yes', 'no'].includes(stdout.trim())) throw Error('Unknown mount status');
      return stdout.trim() === 'yes';
    } catch (error) { throw new Error('无法确认 Drive 挂载状态，已保留现有挂载和缓存；请恢复连接后重试。', { cause: error }); }
  }

  // `colab drivemount` opens a Google consent page and then waits for Enter on stdin, so the mount
  // runs as a child the user can release from the dialog once the browser shows "allowed".
  function startMount(alias) {
    const colab = requireCli();
    const child = spawnProcess(colab, ['--config', storePath, 'drivemount', '-s', alias, '/content/drive'],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: true, env: { ...env, BROWSER: '/usr/bin/true' } });
    const state = { child, output: '', url: '', done: null, ready: null };
    mounts.set(alias, state);
    state.done = new Promise(resolve => {
      const finish = code => {
        if (mounts.get(alias) === state) mounts.delete(alias);
        resolve({ code });
      };
      child.once('error', () => finish('无法启动'));
      child.once('close', finish);
    });
    child.stdin.on?.('error', () => {});
    const scan = chunk => {
      state.output += String(chunk);
      const found = parseColabAuthUrl(state.output.slice(0, state.output.lastIndexOf('\n') + 1));
      if (found) state.url = found;
    };
    child.stdout.on('data', scan);
    child.stderr.on('data', scan);
    const waitTimer = setTimeout(() => { if (mounts.get(alias) === state) child.kill(); }, 900000);
    waitTimer.unref?.();
    state.ready = new Promise(resolve => {
      const poll = setInterval(() => {
        if (state.url) { clearInterval(poll); resolve({ needsConsent: state.url }); }
      }, 400);
      state.done.then(({ code }) => {
        clearInterval(poll); clearTimeout(waitTimer);
        if (code === 0 && /Mounted at/.test(state.output)) resolve({ mounted: true });
        else resolve({ failed: colabErrorMessage(state.output, `挂载 Google Drive 失败（退出码 ${code}）`) });
      });
    });
    return state.ready;
  }

  async function ensureMounted(alias) {
    if (await isMounted(alias)) return { mounted: true };
    const pending = mounts.get(alias);
    if (pending) return pending.url ? { needsConsent: pending.url } : pending.ready;
    const host = find(alias);
    if (!host?.rcloneRemote) return startMount(alias);
    const entry = { url: '' };
    mounts.set(alias, entry);
    entry.ready = (async () => {
      const folders = [...String(env.PATH || '').split(delimiter), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
      const rclone = folders.filter(Boolean).map(path => join(path, 'rclone')).find(exists);
      if (!rclone) return { failed: '请先在 Mac 上安装 rclone，并配置好使用自有 OAuth 客户端的 Drive remote。' };
      let config;
      try {
        const { stdout } = await execute(rclone, ['config', 'show', host.rcloneRemote], { timeout: 15000 });
        config = colabRcloneConfig(stdout, host.rcloneRemote);
      } catch {
        return { failed: '本机 rclone remote 不可用；请检查名称、自有 OAuth 客户端和 Google 授权。' };
      }
      try {
        await trustedScript(alias, COLAB_RCLONE_MOUNT, { timeout: 180000, input: config });
        return { mounted: true };
      } catch { return { failed: 'rclone 未能安全挂载；请检查 Colab 网络与 Drive 授权，或改用官方挂载新建主机。' }; }
    })().finally(() => { if (mounts.get(alias) === entry) mounts.delete(alias); });
    return entry.ready;
  }

  // The user has allowed Drive access in the browser; release the CLI's Enter so the mount finishes.
  async function mountContinue(alias) {
    if (await isMounted(alias)) return { mounted: true };
    const state = mounts.get(alias);
    if (!state) return { failed: '没有等待中的挂载，请重新连接' };
    if (!state.url) return state.ready;
    state.output = '';
    state.url = '';
    state.child.stdin.write('\n');
    state.ready = new Promise(resolve => {
      const poll = setInterval(() => {
        if (state.url) { clearInterval(poll); clearTimeout(timer); resolve({ needsConsent: state.url }); }
      }, 400);
      const timer = setTimeout(() => {
        clearInterval(poll);
        state.child.kill();
        resolve({ failed: '长时间没有完成挂载，请重新连接' });
      }, 180000);
      state.done.then(async ({ code }) => {
        clearInterval(poll); clearTimeout(timer);
        if (code === 0 && /Mounted at/.test(state.output)) resolve({ mounted: true });
        else if (/Credentials propagated/.test(state.output) && /mount failed/.test(state.output)) {
          // DriveFS can time out while the user is on Google's consent page. Reuse the granted credentials once.
          try { resolve(await ensureMounted(alias)); }
          catch (error) { resolve({ failed: error.message }); }
        }
        else resolve({ failed: colabErrorMessage(state.output, `挂载 Google Drive 失败（退出码 ${code}）`) });
      });
    });
    return state.ready;
  }

  // Rebuild the runtime tools locally; only workspace files and conversations live on Drive.
  async function prepareHost(alias) {
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    const script = `set -eu
${host.rcloneRemote ? '[ "$(findmnt -rn -M /content/drive/MyDrive -o FSTYPE)" = fuse.rclone ]' : 'mountpoint -q /content/drive'}
[ -d /content/drive/MyDrive ]
${host.rcloneRemote ? '' : ': > /content/.agy-drive-active\nrm -f /content/.agy-drive-flushed'}
${COLAB_WORKSPACE_PREP}`;
    await remoteScript(alias, script, { timeout: 240000, args: [driveRoot(host), host.installRequirements ? 'install' : 'skip'] })
      .catch(error => { throw new Error('Colab 工作目录或 Python 环境准备失败，请检查 Drive 挂载和 requirements.txt。运行时仍保留，可重试连接。', { cause: error }); });
    if (host.keepSignIn) await restoreSignIn(alias);
    const baseline = idleBaselines.get(alias);
    if (baseline && baseline.processes === null) {
      // A failed snapshot is never retried after an interactive window has opened.
      baseline.processes = '';
      try {
        const { stdout } = await remoteScript(alias, COLAB_IDLE_PROBE, { timeout: 20000, args: ['baseline'] });
        const rows = JSON.parse(stdout);
        if (Array.isArray(rows) && rows.length && rows.every(row => typeof row === 'string')) baseline.processes = JSON.stringify(rows);
      } catch { /* Without a clean baseline this runtime is only released manually. */ }
    }
    return { ok: true };
  }

  // A connection of our own keeps the runtime from idling out after every window closes,
  // so training started from a terminal keeps running.
  function ensureKeepAlive(alias, failures = 0) {
    if (!supported || keepAlive.has(alias) || reconnects.has(alias) || stopping.has(alias) || !find(alias) || !running(alias)) return;
    const child = spawnProcess(ssh, ['-F', configPath, '-N', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=30', `${COLAB_LINK_PREFIX}${alias}`],
      { stdio: 'ignore', windowsHide: true });
    const since = Date.now();
    const endpoint = readJson(storePath, {})?.[alias]?.endpoint;
    keepAlive.set(alias, child);
    // Prevent macOS idle sleep only while this connection lives. This does not override lid sleep.
    if (child.pid) {
      const wake = spawnProcess('/usr/bin/caffeinate', ['-i', '-w', String(child.pid)], { stdio: 'ignore' });
      wake.on('error', () => {});
      wake.unref?.();
    }
    child.unref?.();
    const disconnected = () => {
      if (keepAlive.get(alias) !== child) return;
      keepAlive.delete(alias);
      if (stopping.has(alias) || !running(alias)) return;
      const attempts = Date.now() - since > 60000 ? 0 : failures;
      const retry = timers.setTimeout(async () => {
        // Reconcile the original runtime before reconnecting; a failed query never creates a replacement.
        try { await syncSessions(); if (reconnects.get(alias) !== retry) return; }
        catch { /* The service's next sweep retries when the network recovers. */ return; }
        finally { if (reconnects.get(alias) === retry) reconnects.delete(alias); }
        if (!stopping.has(alias) && readJson(storePath, {})?.[alias]?.endpoint === endpoint) ensureKeepAlive(alias, Math.min(attempts + 1, 4));
      }, Math.min(60000, 5000 * (2 ** attempts)));
      retry?.unref?.();
      reconnects.set(alias, retry);
    };
    child.on('close', disconnected);
    child.on('error', disconnected);
  }

  function dropKeepAlive(alias) {
    const child = keepAlive.get(alias);
    keepAlive.delete(alias);
    if (reconnects.has(alias)) timers.clearTimeout(reconnects.get(alias));
    reconnects.delete(alias);
    try { child?.kill(); } catch {}
  }

  async function sweep(isInUse, now = Date.now()) {
    const released = [];
    for (const [alias, baseline] of idleBaselines) {
      if (find(alias)?.autoStop !== true) { observeIdle(alias, false); continue; }
      if (readJson(storePath, {})?.[alias]?.endpoint !== baseline.endpoint) {
        idleBaselines.delete(alias);
        observeIdle(alias, false);
        continue;
      }
      const inUse = () => isInUse(alias) || mounts.has(alias) || stopping.has(alias);
      let idle = false;
      if (baseline.processes && !inUse()) {
        try {
          const { stdout } = await remoteScript(alias, COLAB_IDLE_PROBE, { timeout: 20000, args: [baseline.processes] });
          idle = stdout.trim() === 'idle' && !inUse();
        } catch { /* A failed probe is not proof of idleness. */ }
      }
      if (!observeIdle(alias, idle, now)) continue;
      observeIdle(alias, false);
      if (await stop(alias).then(() => true, () => false)) released.push(alias);
    }
    return released;
  }

  return {
    supported, configPath, driveRoot,
    isHost: alias => Boolean(find(alias)),
    configFor, describe, status, installCli, startLogin, finishLogin,
    saveHost, ensureRunning, ensureMounted, mountContinue, prepareHost, stop, sweep,
    ensureKeepAlive, dropKeepAlive, syncSessions
  };
}
