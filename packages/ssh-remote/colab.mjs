import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { ensureMaxKey } from './ssh-key.mjs';

// Google Colab runtimes as SSH hosts, through Google's own `colab` CLI (google-colab-cli).
// Colab lets one SSH connection into a runtime; Antigravity's ssh turns multiplexing off, so every
// connection goes one hop further in, through a shared ControlMaster that holds that single slot.
// The runtime is thrown away on every stop, so Google Drive is the only place that survives it.

export const COLAB_GPUS = Object.freeze(['T4', 'L4', 'A100', 'H100', 'G4']);
export const COLAB_LINK_PREFIX = 'agy-colab-link-';
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/;
// A folder under "My Drive"; it is pasted into a shell script.
const FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9._ /-]{0,200}$/;
// Paths are written into ProxyCommand lines that a shell runs.
const SAFE_PATH_RE = /^\/[^"'`$\\\r\n\0]*$/;
const AUTH_CODE_RE = /^[A-Za-z0-9/_.~-]{10,512}$/;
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
    return 'Colab 拒绝了 SSH 握手（HTTP 403）。这是 Colab 官方命令行工具的已知问题（github.com/googlecolab/google-colab-cli/issues/320），用 uv tool upgrade google-colab-cli 更新到 0.8.1 或更新版本即可。';
  }
  if (/Backend rejected accelerator/.test(text)) return '当前账号没有这种 GPU 的额度，换一种 GPU 再试。';
  if (/Allocation refused/.test(text)) return 'Colab 暂时分配不出这台机器（同时开的机器太多或这种 GPU 正紧张），稍后再试或换一种 GPU。';
  if (/SSH session limit|Already-active SSH session/.test(text)) return '这台 Colab 机器的 SSH 名额已被别的程序占用，关掉其他连到它的 colab ssh 后再试。';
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

export function renderColabSshConfig({ hosts, configPath, storePath, colabPath, keyPath, logPath }) {
  for (const value of [configPath, storePath, colabPath, keyPath, logPath]) {
    if (!SAFE_PATH_RE.test(String(value || ''))) throw Error('Colab 相关文件的路径里有不支持的字符');
  }
  const auth = [`  IdentityFile "${keyPath}"`, '  IdentitiesOnly yes', '  StrictHostKeyChecking no', '  UserKnownHostsFile /dev/null', '  LogLevel ERROR'];
  const lines = ['# Written by Antigravity Max for Google Colab runtimes; edits are overwritten.', ''];
  for (const { alias } of hosts) {
    if (!NAME_RE.test(alias)) continue;
    const link = `${COLAB_LINK_PREFIX}${alias}`;
    lines.push(
      `Host ${alias}`,
      '  HostName 127.0.0.1',
      '  Port 2222',
      '  User root',
      `  HostKeyAlias ${alias}`,
      `  ProxyCommand ssh -F "${configPath}" -W %h:%p ${link}`,
      ...auth,
      '',
      `Host ${link}`,
      '  User root',
      // Only a running runtime: given a name it does not know, the CLI would start a new one on every reconnect.
      // ssh sends a ControlPersist ProxyCommand's stderr to /dev/null, so the reason goes to a log as well.
      `  ProxyCommand /bin/sh -c 'exec 2>>"$5"; grep -qF "\\"$1\\": {" "$2" 2>/dev/null || { echo "[colab] $1 is not running" >&2; exit 1; }; exec "$3" --config "$2" ssh --proxy-mode -s "$1" -i "$4"' sh ${alias} "${storePath}" "${colabPath}" "${keyPath}.pub" "${logPath}"`,
      ...auth,
      '  ControlMaster auto',
      '  ControlPath ~/.ssh/agy-max-colab-%C',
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
  execute = execFileAsync, spawnProcess = spawn, exists = existsSync,
  ssh = env.ANTIGRAVITY_SSH_BIN || 'ssh'
}) {
  const configPath = join(home, '.ssh', 'agy-max-colab.conf');
  const storePath = join(dataDir, 'colab-sessions.json');
  const registryPath = join(dataDir, 'colab-hosts.json');
  const logPath = join(dataDir, 'colab-ssh.log');
  // shortcut: needs /bin/sh for the generated ProxyCommand; Windows would need its own wrapper.
  const supported = platform !== 'win32';
  const cli = () => findColabCli({ env, home, exists });
  let login = null; // { child, done } while the CLI waits for the pasted authorization code
  const mounts = new Map(); // alias -> { child, output, url, done } while drivemount waits or runs
  const keepAlive = new Map(); // alias -> ssh child holding the runtime open while it runs

  const hosts = () => (readJson(registryPath, {})?.hosts || [])
    .filter(item => NAME_RE.test(item?.alias || '') && COLAB_GPUS.includes(item.gpu));
  const find = alias => hosts().find(item => item.alias === alias) || null;
  const running = alias => Boolean(readJson(storePath, {})?.[alias]);
  const configFor = alias => (find(alias) ? configPath : '');
  const describe = () => hosts().map(item => ({
    ...item, running: running(item.alias), mounting: mounts.has(item.alias)
  }));

  function requireCli() {
    if (!supported) throw Error('Colab 连接暂不支持 Windows');
    const colab = cli();
    if (!colab) throw Error('没有找到 Colab 命令行工具，请先在终端运行 uv tool install google-colab-cli');
    return colab;
  }

  function writeConfig(list, keyPath, colab) {
    mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 });
    writePrivate(configPath, renderColabSshConfig({ hosts: list, configPath, storePath, colabPath: colab, keyPath, logPath }));
  }

  function saveHosts(list) {
    mkdirSync(dataDir, { recursive: true });
    writePrivate(registryPath, `${JSON.stringify({ hosts: list }, null, 2)}\n`);
  }

  // Runs a shell script on the runtime through the shared connection. The script travels as base64,
  // so quoting never depends on what it contains; its arguments follow as $1, $2…
  async function remoteScript(alias, script, { timeout = 120000, args = [] } = {}) {
    const encoded = Buffer.from(script, 'utf8').toString('base64');
    const command = [`echo ${encoded} | base64 -d | sh -s --`, ...args.map(arg => `'${String(arg).replace(/'/g, `'\\''`)}'`)].join(' ');
    return execute(ssh, ['-F', configPath, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', `${COLAB_LINK_PREFIX}${alias}`, command],
      { timeout, windowsHide: true });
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
    if (!supported) throw Error('Colab 连接暂不支持 Windows');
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
    return { supported: true, installed: true, signedIn: true, ...usage };
  }

  async function saveHost({ alias, gpu, highMem = false, driveFolder = '' }) {
    const name = String(alias || '').trim();
    if (!NAME_RE.test(name) || name.startsWith(COLAB_LINK_PREFIX)) throw Error('名称只能用字母、数字、点、横线和下划线');
    if (!COLAB_GPUS.includes(gpu)) throw Error('不支持的 GPU 类型');
    const folder = String(driveFolder || '').trim().replace(/^\/+|\/+$/g, '');
    if (folder && (!FOLDER_RE.test(folder) || folder.includes('..'))) throw Error('Drive 文件夹只能是「我的云端硬盘」里的英文路径');
    const colab = requireCli();
    const { keyPath } = await ensureMaxKey({ home, platform, execute });
    const prev = find(name);
    const entry = {
      alias: name,
      gpu,
      highMem: Boolean(highMem),
      driveFolder: folder || prev?.driveFolder || `agy-max/${name}`,
      ...(prev?.startedAt ? { startedAt: prev.startedAt } : {})
    };
    const list = [...hosts().filter(item => item.alias !== name), entry];
    writeConfig(list, keyPath, colab);
    saveHosts(list);
    return { ok: true, alias: name, configFile: configPath };
  }

  async function stop(alias) {
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    const colab = requireCli();
    dropKeepAlive(alias);
    // Last writes reach DriveFS' cache; give it a moment before the runtime goes away.
    await remoteScript(alias, 'sync 2>/dev/null; sleep 3; true', { timeout: 60000 }).catch(() => {});
    await execute(ssh, ['-F', configPath, '-O', 'exit', `${COLAB_LINK_PREFIX}${alias}`], { timeout: 10000, windowsHide: true }).catch(() => {});
    if (running(alias)) {
      await execute(colab, ['--config', storePath, 'stop', '-s', alias], { timeout: 60000, windowsHide: true })
        .catch(error => { throw Error(colabErrorMessage(error.stderr, '没能关掉 Colab 机器')); });
    }
    const pending = mounts.get(alias);
    if (pending) { pending.child.kill(); mounts.delete(alias); }
    return { ok: true };
  }

  async function syncSessions() {
    const colab = requireCli();
    const result = await execute(colab, ['--config', storePath, 'sessions'], { timeout: 30000, windowsHide: true });
    return parseColabSessions(result.stdout);
  }

  // Starts the runtime if needed and opens the shared connection, so later ssh calls ride it at once.
  async function ensureRunning(alias, onStage = () => {}) {
    const host = find(alias);
    if (!host) return false;
    const colab = requireCli();
    // The CLI path or key may have moved since the host was saved.
    writeConfig(hosts(), (await ensureMaxKey({ home, platform, execute })).keyPath, colab);
    // Prunes local sessions whose runtime is already gone, so `running` below tells the truth.
    await syncSessions().catch(() => {});
    if (!running(alias)) {
      onStage('colab');
      await execute(colab, ['--config', storePath, 'new', '-s', alias, '--gpu', host.gpu, ...(host.highMem ? ['--high-mem'] : [])],
        { timeout: 300000, windowsHide: true })
        .catch(error => { throw Error(colabErrorMessage(error.stderr, '没能开出 Colab 机器')); });
      const list = hosts().map(item => (item.alias === alias ? { ...item, startedAt: Date.now() } : item));
      saveHosts(list);
    }
    // Fresh log per start, so a failure shows this attempt's reason.
    writePrivate(logPath, '');
    await openShared(alias);
    ensureKeepAlive(alias);
    return true;
  }

  async function isMounted(alias) {
    try {
      const { stdout } = await remoteScript(alias, 'mountpoint -q /content/drive && [ -d /content/drive/MyDrive ] && echo yes || echo no', { timeout: 30000 });
      return /yes/.test(stdout);
    } catch { return false; }
  }

  // `colab drivemount` opens a Google consent page and then waits for Enter on stdin, so the mount
  // runs as a child the user can release from the dialog once the browser shows "allowed".
  function startMount(alias) {
    const colab = requireCli();
    const child = spawnProcess(colab, ['--config', storePath, 'drivemount', '-s', alias, '/content/drive'],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const state = { child, output: '', url: '', done: null };
    mounts.set(alias, state);
    state.done = new Promise(resolve => child.on('close', code => {
      if (mounts.get(alias) === state) mounts.delete(alias);
      resolve({ code });
    }));
    const scan = chunk => {
      state.output += String(chunk);
      const found = parseColabAuthUrl(state.output);
      if (found) state.url = found;
    };
    child.stdout.on('data', scan);
    child.stderr.on('data', scan);
    const waitTimer = setTimeout(() => { if (mounts.get(alias) === state) child.kill(); }, 900000);
    waitTimer.unref?.();
    return new Promise(resolve => {
      const poll = setInterval(() => {
        if (state.url) { clearInterval(poll); resolve({ needsConsent: state.url }); }
      }, 400);
      state.done.then(({ code }) => {
        clearInterval(poll); clearTimeout(waitTimer);
        if (/Mounted at/.test(state.output)) resolve({ mounted: true });
        else if (state.url) resolve({ needsConsent: state.url });
        else resolve({ failed: colabErrorMessage(state.output, `挂载 Google Drive 失败（退出码 ${code}）`) });
      });
    });
  }

  async function ensureMounted(alias) {
    if (await isMounted(alias)) return { mounted: true };
    const pending = mounts.get(alias);
    if (pending) return pending.url ? { needsConsent: pending.url } : { pending: true };
    return startMount(alias);
  }

  // The user has allowed Drive access in the browser; release the CLI's Enter so the mount finishes.
  async function mountContinue(alias) {
    if (await isMounted(alias)) return { mounted: true };
    const state = mounts.get(alias);
    if (!state) return { failed: '没有等待中的挂载，请重新连接' };
    state.output = '';
    state.url = '';
    state.child.stdin.write('\n');
    return new Promise(resolve => {
      const poll = setInterval(() => {
        if (state.url) { clearInterval(poll); clearTimeout(timer); resolve({ needsConsent: state.url }); }
      }, 400);
      const timer = setTimeout(() => { clearInterval(poll); resolve({ failed: '长时间没有完成挂载，请重新连接' }); }, 180000);
      state.done.then(({ code }) => {
        clearInterval(poll); clearTimeout(timer);
        if (/Mounted at/.test(state.output)) resolve({ mounted: true });
        else if (state.url) resolve({ needsConsent: state.url });
        else resolve({ failed: colabErrorMessage(state.output, `挂载 Google Drive 失败（退出码 ${code}）`) });
      });
    });
  }

  // Points the remote Antigravity data that must survive a runtime at the host's Drive folder.
  // Runs before the remote service starts on a fresh runtime.
  async function prepareHost(alias) {
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    const script = [
      'set -e',
      'D="/content/drive/MyDrive/$1"',
      'mkdir -p "$D/brain" "$D/home" "$D/antigravity"',
      'mkdir -p "$HOME/.gemini/antigravity"',
      // Antigravity conversations.
      'if [ -d "$HOME/.gemini/antigravity/brain" ] && [ ! -L "$HOME/.gemini/antigravity/brain" ]; then',
      '  cp -a "$HOME/.gemini/antigravity/brain/." "$D/brain/" 2>/dev/null || true',
      '  rm -rf "$HOME/.gemini/antigravity/brain"',
      'fi',
      'ln -sfn "$D/brain" "$HOME/.gemini/antigravity/brain"',
      // Google sign-in of the remote service; a fresh sign-in follows the link into Drive.
      'T="$HOME/.gemini/jetski-standalone-oauth-token"',
      'if [ -f "$T" ] && [ ! -L "$T" ]; then',
      '  cp -a "$T" "$D/oauth-token"',
      '  rm -f "$T"',
      'fi',
      'ln -sfn "$D/oauth-token" "$T"',
      // The remote service itself, so a fresh runtime does not download it again.
      'S="$HOME/.antigravity-hub-server"',
      'if [ -d "$D/antigravity-hub-server" ] && [ ! -e "$S" ]; then',
      '  ln -sfn "$D/antigravity-hub-server" "$S"',
      'elif [ -d "$S" ] && [ ! -L "$S" ]; then',
      '  [ -e "$D/antigravity-hub-server" ] || cp -a "$S" "$D/antigravity-hub-server"',
      '  rm -rf "$S"',
      '  ln -sfn "$D/antigravity-hub-server" "$S"',
      'fi',
      'echo prepared'
    ].join('\n');
    await remoteScript(alias, script, { timeout: 600000, args: [driveFolderOf(host)] });
    return { ok: true };
  }

  // A connection of our own keeps the runtime from idling out after every window closes,
  // so training started from a terminal keeps running.
  function ensureKeepAlive(alias) {
    if (!supported || keepAlive.has(alias) || !find(alias)) return;
    const child = spawnProcess(ssh, ['-F', configPath, '-N', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30', `${COLAB_LINK_PREFIX}${alias}`],
      { stdio: 'ignore', windowsHide: true });
    keepAlive.set(alias, child);
    child.on('close', () => { if (keepAlive.get(alias) === child) keepAlive.delete(alias); });
    child.on('error', () => { if (keepAlive.get(alias) === child) keepAlive.delete(alias); });
  }

  function dropKeepAlive(alias) {
    const child = keepAlive.get(alias);
    keepAlive.delete(alias);
    try { child?.kill(); } catch {}
  }

  // GPU use is the "is something running" signal that does not need the user to mark anything.
  async function gpuBusy(alias) {
    try {
      const { stdout } = await remoteScript(alias, 'nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits', { timeout: 20000 });
      const values = String(stdout).split(/\r?\n/).map(Number).filter(Number.isFinite);
      return values.length ? Math.max(...values) : null;
    } catch { return null; }
  }

  const idleSince = new Map(); // alias -> first time the runtime looked idle
  // Stops runtimes nobody uses: no window, GPU quiet, for `idleMinutes`. The shared connection
  // keeps them alive meanwhile, so this is the only thing that ends an abandoned runtime.
  async function sweep({ openHosts = new Set(), idleMinutes = 30 } = {}) {
    const stopped = [];
    for (const host of hosts()) {
      const alias = host.alias;
      if (!running(alias)) { idleSince.delete(alias); continue; }
      if (openHosts.has(alias)) { idleSince.delete(alias); continue; }
      const busy = await gpuBusy(alias);
      if (busy == null || busy > 5) { idleSince.delete(alias); continue; }
      const since = idleSince.get(alias) || Date.now();
      idleSince.set(alias, since);
      if (Date.now() - since >= idleMinutes * 60000) {
        await stop(alias).catch(() => {});
        idleSince.delete(alias);
        stopped.push(alias);
      }
    }
    return stopped;
  }

  return {
    supported, configPath, driveRoot,
    isHost: alias => Boolean(find(alias)),
    configFor, describe, status, installCli, startLogin, finishLogin,
    saveHost, ensureRunning, ensureMounted, mountContinue, prepareHost, stop, sweep,
    ensureKeepAlive, dropKeepAlive, syncSessions, gpuBusy
  };
}
