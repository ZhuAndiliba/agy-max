import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { ensureMaxKey } from './ssh-key.mjs';
import { readJsonSafe, writeJsonAtomic } from './window-relay.mjs';

const execFileAsync = promisify(execFile);

const UNSAFE_DISTRO_RE = /^[-]|[\x00-\x1f\x7f`'"\\;$|&<>%^!()]/;
const IGNORED_DISTRO_RE = /^(?:docker-desktop|docker-desktop-data|rancher-desktop|rancher-desktop-data)$/i;
const RUNNING_STATE_RE = /^(?:running|正在运行|実行中|실행 중)$/i;
const SAFE_LINUX_USER_RE = /^[a-zA-Z0-9._-]+$/;
const SAFE_LINUX_PATH_RE = /^\/[a-zA-Z0-9._/@+-]+$/;

export const WSL_INSPECT_SCRIPT = [
  'uid=$(id -u 2>/dev/null || true)',
  'u=$(id -un 2>/dev/null || true)',
  'h=""',
  'if [ -n "$uid" ] && command -v getent >/dev/null 2>&1; then',
  '  h=$(getent passwd "$uid" 2>/dev/null | head -n 1 | cut -d: -f6 || true)',
  'fi',
  'if [ -z "$h" ] && [ -n "$u" ] && [ -r /etc/passwd ]; then',
  '  h=$(awk -F: -v u="$u" \'$1==u{print $6; exit}\' /etc/passwd 2>/dev/null || true)',
  'fi',
  'if [ -z "$h" ]; then h=${HOME:-}; fi',
  's=""',
  'for c in /usr/sbin/sshd /usr/bin/sshd /sbin/sshd /usr/local/sbin/sshd; do if [ -x "$c" ]; then s=$c; break; fi; done',
  'if [ -z "$s" ]; then s=$(command -v sshd 2>/dev/null || true); fi',
  'pm=""',
  'if command -v apt-get >/dev/null 2>&1; then pm=apt',
  'elif command -v dnf >/dev/null 2>&1; then pm=dnf',
  'elif command -v pacman >/dev/null 2>&1; then pm=pacman',
  'elif command -v zypper >/dev/null 2>&1; then pm=zypper',
  'elif command -v apk >/dev/null 2>&1; then pm=apk',
  'fi',
  'printf "AGY_WSL_INFO=%s\\t%s\\t%s\\t%s\\n" "$u" "$h" "$s" "$pm"'
].join('\n');

export const WSL_SETUP_SCRIPT = [
  'set -eu',
  'user=$1',
  'home=$2',
  'sshd=$3',
  'pub=$(cat)',
  '[ -n "$pub" ] || { echo "missing client public key" >&2; exit 1; }',
  'dir=/var/lib/agy-max-wsl',
  'umask 077',
  'mkdir -p "$dir"',
  'chmod 0700 "$dir"',
  'if [ ! -f "$dir/ssh_host_ed25519_key" ] || [ ! -f "$dir/ssh_host_ed25519_key.pub" ]; then',
  '  rm -f "$dir/ssh_host_ed25519_key" "$dir/ssh_host_ed25519_key.pub"',
  '  ssh-keygen -q -t ed25519 -N "" -f "$dir/ssh_host_ed25519_key"',
  'fi',
  'chmod 0600 "$dir/ssh_host_ed25519_key"',
  'for d in "$home/.gemini" "$home/.gemini/antigravity"; do',
  '  if [ ! -d "$d" ]; then',
  '    mkdir -p "$d"',
  '    chmod 0700 "$d"',
  '    chown "$user:" "$d" 2>/dev/null || chown "$user" "$d"',
  '  fi',
  'done',
  'auth_dir="$home/.gemini/antigravity/agy-max-wsl"',
  'auth_file="$auth_dir/authorized_keys"',
  'mkdir -p "$auth_dir"',
  'chmod 0700 "$auth_dir"',
  'touch "$auth_file"',
  'chmod 0600 "$auth_file"',
  'if ! grep -Fqx -- "$pub" "$auth_file" 2>/dev/null; then',
  '  printf "%s\\n" "$pub" >> "$auth_file"',
  'fi',
  'chown -R "$user:" "$auth_dir" 2>/dev/null || chown -R "$user" "$auth_dir"',
  'root_login=no',
  'if [ "$user" = root ]; then root_login=prohibit-password; fi',
  'cat > "$dir/sshd_config" <<EOF',
  'HostKey $dir/ssh_host_ed25519_key',
  'AuthorizedKeysFile $auth_file',
  'AllowUsers $user',
  'PermitRootLogin $root_login',
  'PubkeyAuthentication yes',
  'AuthenticationMethods publickey',
  'PasswordAuthentication no',
  'UsePAM no',
  'AllowTcpForwarding yes',
  'GatewayPorts no',
  'X11Forwarding no',
  'PrintMotd no',
  'StrictModes no',
  'PidFile none',
  'Subsystem sftp internal-sftp',
  'EOF',
  'chmod 0600 "$dir/sshd_config"',
  'cat > "$dir/proxy.sh" <<EOF',
  '#!/bin/sh',
  'mkdir -p /run/sshd >/dev/null 2>&1 && chmod 0755 /run/sshd >/dev/null 2>&1 || true',
  'exec "$sshd" -i -f "$dir/sshd_config"',
  'EOF',
  'chmod 0755 "$dir/proxy.sh"',
  'printf "AGY_WSL_HOSTKEY=%s\\n" "$(cat "$dir/ssh_host_ed25519_key.pub")"'
].join('\n');

const SSHD_INSTALL_HINTS = {
  apt: 'sudo apt update && sudo apt install -y openssh-server',
  dnf: 'sudo dnf install -y openssh-server',
  pacman: 'sudo pacman -Sy --noconfirm openssh',
  zypper: 'sudo zypper install -y openssh',
  apk: 'apk add openssh-server'
};

export const WSL_INSTALL_SSHD_SCRIPT = [
  'set -eu',
  'pm=$1',
  'case "$pm" in',
  '  apt) DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" openssh-server ;;',
  '  dnf) dnf install -y openssh-server ;;',
  '  pacman) pacman -Sy --noconfirm openssh ;;',
  '  zypper) zypper --non-interactive install -y openssh ;;',
  '  apk) apk add --no-cache openssh-server ;;',
  '  *) echo "unsupported package manager: $pm" >&2; exit 2 ;;',
  'esac'
].join('\n');

export function decodeWslOutput(raw) {
  let text;
  if (Buffer.isBuffer(raw)) {
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
      text = raw.subarray(2).toString('utf16le');
    } else if (raw.includes(0)) {
      text = raw.toString('utf16le');
    } else {
      text = raw.toString('utf8');
    }
  } else {
    text = String(raw || '');
  }
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export function wslHostAlias(distroName) {
  const raw = String(distroName || '').trim();
  if (!raw || UNSAFE_DISTRO_RE.test(raw)) return '';
  const slug = raw
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  return slug ? `wsl-${slug}` : '';
}

export function parseWslListVerbose(raw) {
  const text = decodeWslOutput(raw);
  const out = [];
  const usedAliases = new Set();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const isDefault = /^\s*\*/.test(line);
    const body = line.replace(/^\s*\*?\s*/, '').trim();
    const match = body.match(/^(.+?)\s{2,}(.+?)\s+(\d+)$/) || body.match(/^(.+?)\s+(\S+)\s+(\d+)$/);
    if (!match) continue;
    const distro = match[1].trim();
    const state = match[2].trim();
    const version = Number(match[3]);
    if (!distro || !Number.isInteger(version) || version < 1 || version > 9) continue;
    if (/https?:\/\//i.test(body)) continue;
    if (IGNORED_DISTRO_RE.test(distro) || UNSAFE_DISTRO_RE.test(distro)) continue;
    const baseAlias = wslHostAlias(distro);
    if (!baseAlias) continue;
    let alias = baseAlias;
    for (let n = 2; usedAliases.has(alias); n++) alias = `${baseAlias}-${n}`;
    usedAliases.add(alias);
    out.push({
      alias,
      distro,
      state,
      running: RUNNING_STATE_RE.test(state),
      version,
      isDefault
    });
  }
  return out;
}

const toSshPath = value => String(value || '').replaceAll('\\', '/');
const quoteWinArg = value => (/\s/.test(value) ? `"${value}"` : value);

export function renderWslSshConfig({ hosts, keyPath, dataDir, wslExe = 'wsl.exe' }) {
  for (const value of [keyPath, dataDir, wslExe]) {
    if (typeof value !== 'string' || !value || /["\r\n\0]/.test(value)) {
      throw Error('WSL SSH 配置路径包含非法字符');
    }
  }
  const lines = ['# Managed by Antigravity Max for local Windows WSL hosts.', ''];
  for (const item of hosts) {
    if (!item?.alias || !item?.distro || !item?.user) continue;
    if (UNSAFE_DISTRO_RE.test(item.distro) || !SAFE_LINUX_USER_RE.test(item.user) || /["\r\n\0]/.test(item.alias)) {
      throw Error(`WSL 主机配置无效：${item.alias || item.distro}`);
    }
    const knownHostsPath = toSshPath(join(dataDir, `wsl-known-${item.alias}`));
    lines.push(
      `Host ${item.alias}`,
      '  HostName 127.0.0.1',
      `  User ${item.user}`,
      `  IdentityFile "${toSshPath(keyPath)}"`,
      '  IdentitiesOnly yes',
      '  StrictHostKeyChecking yes',
      `  UserKnownHostsFile "${knownHostsPath}"`,
      '  GlobalKnownHostsFile none',
      `  HostKeyAlias ${item.alias}`,
      '  LogLevel ERROR',
      `  ProxyCommand ${quoteWinArg(wslExe)} -d ${quoteWinArg(item.distro)} -u root -e /var/lib/agy-max-wsl/proxy.sh`,
      ''
    );
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function writePrivateText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  try {
    renameSync(tmp, filePath);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

export function createWslHosts({
  home = homedir(),
  dataDir = '',
  platform = process.platform,
  env = process.env,
  execSync = execFileSync,
  execute = execFileAsync,
  ensureKey = ensureMaxKey,
  exists = existsSync,
  ttlMs = 10000
} = {}) {
  const supported = platform === 'win32';
  const knownDir = dataDir || join(home, '.ssh');
  const configPath = join(home, '.ssh', 'agy-max-wsl.conf');
  const statePath = dataDir ? join(dataDir, 'wsl-hosts.json') : '';

  let cachedList = null;
  let cachedAt = 0;
  let missingUntil = 0;
  const installingHosts = new Map();

  const resolveWslExe = () => {
    const root = env.SystemRoot || env.WINDIR || 'C:\\Windows';
    const candidate = `${root}\\System32\\wsl.exe`;
    return exists(candidate) ? candidate : 'wsl.exe';
  };

  const readState = () => {
    if (!statePath) return { hosts: {} };
    const raw = readJsonSafe(statePath, { hosts: {} });
    return { hosts: raw?.hosts && typeof raw.hosts === 'object' ? raw.hosts : {} };
  };

  const writeState = hosts => {
    if (statePath) writeJsonAtomic(statePath, { hosts });
  };

  function discover({ force = false } = {}) {
    if (!supported) return [];
    const now = Date.now();
    if (!force && now < missingUntil) return [];
    const effectiveTtl = cachedList?.length ? ttlMs : Math.max(ttlMs, 60000);
    if (!force && cachedList && now - cachedAt < effectiveTtl) return cachedList;
    try {
      const out = execSync(resolveWslExe(), ['-l', '-v'], {
        env: { ...env, WSL_UTF8: '1' },
        timeout: 2500,
        maxBuffer: 256 * 1024,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      cachedList = parseWslListVerbose(out);
      cachedAt = now;
      missingUntil = 0;
      return cachedList;
    } catch (error) {
      if (error?.code === 'ENOENT') missingUntil = now + 60000;
      cachedList = [];
      cachedAt = now;
      return [];
    }
  }

  function describe({ force = false } = {}) {
    if (!supported) return [];
    const saved = readState().hosts;
    const hasConfig = exists(configPath);
    return discover({ force }).map(item => {
      const rec = saved[item.alias];
      return {
        ...item,
        user: rec?.user || '',
        prepared: Boolean(rec?.user && hasConfig)
      };
    });
  }

  function isHost(alias) {
    if (!supported || !alias) return false;
    if (describe().some(item => item.alias === alias)) return true;
    return Boolean(readState().hosts[alias]);
  }

  function configFor(alias) {
    if (!supported || !alias) return '';
    const saved = readState().hosts;
    return saved[alias]?.user && exists(configPath) ? configPath : '';
  }

  function closeChildStdin(query) {
    if (query?.child?.stdin) {
      query.child.stdin.on('error', () => {});
      query.child.stdin.end();
    }
  }

  async function inspectDistro(distro, { wslExe, wslEnv }) {
    const inspectQuery = execute(wslExe, ['-d', distro, '-e', 'sh', '-c', WSL_INSPECT_SCRIPT], {
      env: wslEnv,
      timeout: 20000,
      maxBuffer: 64 * 1024,
      windowsHide: true
    });
    closeChildStdin(inspectQuery);
    const inspectRes = await inspectQuery;
    const inspectLine = decodeWslOutput(inspectRes?.stdout || '')
      .split('\n')
      .find(line => line.startsWith('AGY_WSL_INFO='));
    if (!inspectLine) throw Error(`无法读取 WSL 发行版 ${distro} 的环境信息`);
    const [user = '', wslHome = '', sshdPath = '', pm = ''] = inspectLine.slice('AGY_WSL_INFO='.length).split('\t');
    if (!SAFE_LINUX_USER_RE.test(user) || !SAFE_LINUX_PATH_RE.test(wslHome) || wslHome.includes('..')) {
      throw Error(`WSL 发行版 ${distro} 的用户或主目录路径无效`);
    }
    return { user, wslHome, sshdPath, pm };
  }

  async function prepareHost(alias, { allowMissingSshd = false } = {}) {
    if (!supported) throw Error('WSL 自动发现仅支持 Windows');
    const found = discover({ force: true }).find(item => item.alias === alias);
    if (!found) throw Error(`未找到 WSL 发行版：${alias}`);
    const wslExe = resolveWslExe();
    const wslEnv = { ...env, WSL_UTF8: '1' };

    const { user, wslHome, sshdPath, pm } = await inspectDistro(found.distro, { wslExe, wslEnv });
    if (!sshdPath || !SAFE_LINUX_PATH_RE.test(sshdPath) || sshdPath.includes('..')) {
      const hint = Object.hasOwn(SSHD_INSTALL_HINTS, pm) ? SSHD_INSTALL_HINTS[pm] : '';
      const missingInfo = {
        alias: found.alias,
        distro: found.distro,
        packageManager: hint ? pm : '',
        installCommand: hint,
        canAutoInstall: Boolean(hint)
      };
      if (allowMissingSshd && missingInfo.canAutoInstall) {
        return { ok: false, alias: found.alias, distro: found.distro, needsSshdInstall: missingInfo };
      }
      throw Object.assign(
        Error(hint
          ? `WSL 发行版 ${found.distro} 未安装 openssh-server。请先在 WSL 终端运行：${hint}`
          : `WSL 发行版 ${found.distro} 未安装 openssh-server，请先安装后重试`),
        { code: 'WSL_SSHD_MISSING', wslSshd: missingInfo }
      );
    }

    const ensured = await ensureKey({ home, platform });
    const keyPath = typeof ensured === 'string' ? ensured : ensured?.keyPath || '';
    const rawPubKey = typeof ensured === 'object' && ensured?.publicKey
      ? String(ensured.publicKey)
      : (keyPath ? readFileSync(`${keyPath}.pub`, 'utf8') : '');
    const pubKey = rawPubKey.trim().split(/\r?\n/)[0]?.trim() || '';
    if (!keyPath || !pubKey || /[\r\n]/.test(pubKey)) throw Error('无法读取本机 SSH 公钥');

    const setupQuery = execute(
      wslExe,
      ['-d', found.distro, '-u', 'root', '-e', 'sh', '-c', WSL_SETUP_SCRIPT, 'agy-wsl-setup', user, wslHome, sshdPath],
      { env: wslEnv, timeout: 20000, maxBuffer: 64 * 1024, windowsHide: true }
    );
    if (setupQuery.child?.stdin) {
      setupQuery.child.stdin.on('error', () => {});
      setupQuery.child.stdin.end(`${pubKey}\n`);
    }
    const setupRes = await setupQuery;
    const hostKeyLine = decodeWslOutput(setupRes?.stdout || '')
      .split('\n')
      .find(line => line.startsWith('AGY_WSL_HOSTKEY='));
    const hostPubKey = hostKeyLine ? hostKeyLine.slice('AGY_WSL_HOSTKEY='.length).trim() : '';
    if (!hostPubKey || !/^ssh-[a-z0-9-]+\s+[A-Za-z0-9+/=]+(?:\s+.*)?$/.test(hostPubKey)) {
      throw Error(`无法初始化 WSL 发行版 ${found.distro} 的 SSH 主机密钥`);
    }

    writePrivateText(join(knownDir, `wsl-known-${found.alias}`), `${found.alias} ${hostPubKey}\n`);
    const saved = readState().hosts;
    saved[found.alias] = { distro: found.distro, user, updatedAtMs: Date.now() };
    writeState(saved);

    const allPrepared = Object.entries(saved)
      .filter(([, rec]) => rec?.distro && rec?.user)
      .map(([name, rec]) => ({ alias: name, distro: rec.distro, user: rec.user }));
    writePrivateText(configPath, renderWslSshConfig({ hosts: allPrepared, keyPath, dataDir: knownDir, wslExe }));
    return { ok: true, alias: found.alias, distro: found.distro, user, configFile: configPath };
  }

  async function installSshd(alias) {
    if (!supported) throw Error('WSL 自动发现仅支持 Windows');
    const active = installingHosts.get(alias);
    if (active) return active;
    const task = (async () => {
      const found = discover({ force: true }).find(item => item.alias === alias);
      if (!found) throw Error(`未找到 WSL 发行版：${alias}`);
      const wslExe = resolveWslExe();
      const wslEnv = { ...env, WSL_UTF8: '1' };

      const { sshdPath, pm } = await inspectDistro(found.distro, { wslExe, wslEnv });
      if (sshdPath && SAFE_LINUX_PATH_RE.test(sshdPath) && !sshdPath.includes('..')) {
        const prepared = await prepareHost(alias);
        return { ...prepared, alreadyInstalled: true };
      }
      if (!Object.hasOwn(SSHD_INSTALL_HINTS, pm)) {
        throw Error(`WSL 发行版 ${found.distro} 不支持自动安装 openssh-server，请手动安装后重试`);
      }

      const installQuery = execute(
        wslExe,
        ['-d', found.distro, '-u', 'root', '-e', 'sh', '-c', WSL_INSTALL_SSHD_SCRIPT, 'agy-wsl-install-sshd', pm],
        { env: wslEnv, timeout: 300000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }
      );
      closeChildStdin(installQuery);
      try {
        await installQuery;
      } catch (error) {
        const rawOut = decodeWslOutput(error?.stderr || error?.stdout || '');
        const lines = rawOut.split('\n').map(line => line.trim()).filter(Boolean);
        const detail = lines.slice(-2).join('\n').slice(0, 240);
        throw Error(
          `在 WSL 发行版 ${found.distro} 安装 openssh-server 失败${error?.killed ? '（超时）' : ''}`
          + (detail ? `\n${detail}` : '')
        );
      }

      const prepared = await prepareHost(alias);
      return { ...prepared, installed: true };
    })();
    installingHosts.set(alias, task);
    try {
      return await task;
    } finally {
      if (installingHosts.get(alias) === task) installingHosts.delete(alias);
    }
  }

  return {
    supported,
    configPath,
    describe,
    refresh: () => describe({ force: true }),
    isHost,
    configFor,
    prepareHost,
    installSshd
  };
}
