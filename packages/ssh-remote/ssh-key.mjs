import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Antigravity Max's own key, created on first use and shared by password-installed servers and Colab runtimes.
export async function ensureMaxKey({ home = homedir(), platform = process.platform, execute = execFileAsync,
  keygen = platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen' } = {}) {
  const keyPath = join(home, '.ssh', 'agy-max_ed25519');
  if (!existsSync(keyPath)) {
    mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 });
    await execute(keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', 'antigravity-max', '-f', keyPath], { windowsHide: true });
  }
  const publicKey = readFileSync(`${keyPath}.pub`, 'utf8').trim();
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+ [\w.@-]+$/.test(publicKey)) throw Error('密钥文件异常');
  return { keyPath, publicKey };
}

// Every probe offers no login method, so ssh stops right after checking the host key.
const NO_LOGIN = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'PubkeyAuthentication=no', '-o', 'PasswordAuthentication=no',
  '-o', 'KbdInteractiveAuthentication=no', '-o', 'GSSAPIAuthentication=no', '-o', 'HostbasedAuthentication=no',
  '-o', 'ClearAllForwardings=yes', '-o', 'RemoteCommand=none'];
const stderrOf = (execute, ssh, args) => Promise.resolve(execute(ssh, args, { timeout: 30000, windowsHide: true }))
  .then(() => '', error => String(error?.stderr || error?.message || ''));

// Reads the server's host key without trusting it, so its fingerprint can be confirmed before a password is sent.
// A key already in known_hosts needs no confirmation; a changed one is refused.
export async function probeHostKey({
  targetArgs, dir = '', platform = process.platform, execute = execFileAsync,
  ssh = platform === 'win32' ? 'ssh.exe' : 'ssh', keygen = platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen'
}) {
  const strict = await stderrOf(execute, ssh, [...NO_LOGIN, '-o', 'StrictHostKeyChecking=yes', ...targetArgs, 'true']);
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(strict)) {
    throw Error('这台服务器的指纹和以前记录的不一样，可能有人冒充，已停止。确认没问题后，先从 ~/.ssh/known_hosts 删掉它的旧记录再试');
  }
  if (!/Host key verification failed/i.test(strict)) {
    if (!strict.trim() || /Permission denied/i.test(strict)) return { known: true, fingerprint: '' };
    throw Error(`连不上这台服务器：${strict.split('\n').map(line => line.trim()).find(Boolean)}`);
  }
  const workDir = dir || mkdtempSync(join(tmpdir(), 'agy-max-hostkey-'));
  try {
    const knownHosts = join(workDir, 'known_hosts');
    await stderrOf(execute, ssh, [...NO_LOGIN, '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile="${knownHosts}"`,
      '-o', `GlobalKnownHostsFile=${platform === 'win32' ? 'NUL' : '/dev/null'}`, '-o', 'HashKnownHosts=no', '-o', 'UpdateHostKeys=no', ...targetArgs, 'true']);
    const listed = await Promise.resolve(execute(keygen, ['-lf', knownHosts], { windowsHide: true })).then(res => String(res?.stdout || ''), () => '');
    const match = listed.match(/(SHA256:[A-Za-z0-9+/=]+)[^\n]*\((\w+)\)/);
    if (!match) throw Error('读不到这台服务器的指纹，无法确认连的是不是它');
    return { known: false, fingerprint: `${match[1]} (${match[2]})`, ...(dir ? { knownHosts } : {}) };
  } finally {
    if (!dir) rmSync(workDir, { recursive: true, force: true });
  }
}

// The confirmed key goes into known_hosts, so later key logins to this server are checked against it.
function rememberHostKey(home, file) {
  const lines = readFileSync(file, 'utf8').trim();
  if (!lines) return;
  const path = join(home, '.ssh', 'known_hosts');
  mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 });
  let prev = '';
  try { prev = readFileSync(path, 'utf8'); } catch { /* No known_hosts yet. */ }
  appendFileSync(path, `${prev && !prev.endsWith('\n') ? '\n' : ''}${lines}\n`, { mode: 0o600 });
}

// Uses a pasted password once to install Antigravity Max's key, so later SSH work (tunnel, Max install) needs no prompt.
// The password only reaches ssh through the askpass helper's environment; it is never written to disk or argv.
export async function installSshKey({
  targetArgs, password, hostKeyFingerprint = '', home = homedir(), platform = process.platform, execute = execFileAsync,
  ssh = platform === 'win32' ? 'ssh.exe' : 'ssh', keygen = platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen'
}) {
  if (typeof password !== 'string' || !password || password.length > 1024 || /[\r\n]/.test(password)) throw Error('密码格式无效');
  const { keyPath, publicKey } = await ensureMaxKey({ home, platform, execute, keygen });
  const dir = mkdtempSync(join(tmpdir(), 'agy-max-askpass-'));
  try {
    const hostKey = await probeHostKey({ targetArgs, dir, platform, execute, ssh, keygen });
    if (!hostKey.known && hostKey.fingerprint !== hostKeyFingerprint) {
      throw Error(hostKeyFingerprint ? '服务器指纹和你确认的不一致，已停止，没有发送密码' : '第一次连接这台服务器，请先确认服务器指纹');
    }
    // shortcut: the Windows .cmd askpass is untested on real Windows OpenSSH; verify there before relying on it.
    const askpass = join(dir, platform === 'win32' ? 'askpass.cmd' : 'askpass.sh');
    writeFileSync(askpass, platform === 'win32'
      ? `@"${process.execPath}" -e "process.stdout.write(process.env.AGY_MAX_SSH_PASSWORD+'\\n')"\r\n`
      : '#!/bin/sh\nprintf \'%s\\n\' "$AGY_MAX_SSH_PASSWORD"\n', { mode: 0o700 });
    const install = `umask 077; mkdir -p ~/.ssh; k='${publicKey}'; grep -qxF "$k" ~/.ssh/authorized_keys 2>/dev/null || printf '%s\\n' "$k" >> ~/.ssh/authorized_keys`;
    await execute(ssh, ['-T', '-o', 'PubkeyAuthentication=no', '-o', 'PreferredAuthentications=password,keyboard-interactive',
      '-o', 'NumberOfPasswordPrompts=1', '-o', 'StrictHostKeyChecking=yes', ...(hostKey.known ? [] : ['-o', `UserKnownHostsFile="${hostKey.knownHosts}"`]),
      '-o', 'ConnectTimeout=15',
      '-o', 'ClearAllForwardings=yes', '-o', 'RemoteCommand=none', ...targetArgs, install], {
      timeout: 45000, windowsHide: true,
      env: { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || ':0', AGY_MAX_SSH_PASSWORD: password }
    }).catch(error => {
      throw Error(/permission denied/i.test(String(error.stderr)) ? '密码不正确，未能配置免密登录' : '无法用密码登录服务器配置免密登录');
    });
    if (!hostKey.known) rememberHostKey(home, hostKey.knownHosts);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { identityFile: keyPath };
}
