import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { unreachableError } from './remote-max.mjs';

// Antigravity reads global skills from here (workspace ones live in <repo>/.agents/skills and travel with the code).
export const skillsDir = (home = homedir()) => join(home, '.gemini', 'config', 'skills');
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const sha256 = data => createHash('sha256').update(data).digest('hex');

// Same digest the server computes: sha256sum over the skill's files (symlinks followed), sorted by path in byte order.
function digestSkill(root, name) {
  const files = [];
  const seen = new Set();
  const walk = rel => {
    const real = realpathSync(join(root, rel));
    if (seen.has(real)) return;
    seen.add(real);
    for (const entry of readdirSync(join(root, rel))) {
      const path = `${rel}/${entry}`;
      let st;
      try { st = statSync(join(root, path)); } catch { continue; }
      if (st.isDirectory()) walk(path);
      else if (st.isFile()) files.push({ path, size: st.size });
    }
  };
  walk(name);
  files.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const listing = files.map(file => `${sha256(readFileSync(join(root, file.path)))}  ${file.path}\n`).join('');
  return { hash: sha256(listing), sizeBytes: files.reduce((sum, file) => sum + file.size, 0) };
}

function skillDescription(text) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || '';
  const lines = front.split(/\r?\n/);
  const i = lines.findIndex(line => /^description\s*:/.test(line));
  if (i < 0) return '';
  let value = lines[i].replace(/^description\s*:\s*/, '').trim();
  // Folded / literal block: the text is on the indented lines below.
  if (/^[>|][-+]?$/.test(value)) value = lines.slice(i + 1).filter(line => /^\s+\S/.test(line)).map(line => line.trim()).join(' ');
  return value.replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').slice(0, 140);
}

export function listLocalSkills({ home = homedir() } = {}) {
  const root = skillsDir(home);
  if (!existsSync(root)) return [];
  const skills = [];
  for (const name of readdirSync(root)) {
    if (!SKILL_NAME.test(name)) continue;
    const manifest = join(root, name, 'SKILL.md');
    try {
      if (!statSync(manifest).isFile()) continue;
      skills.push({ name, description: skillDescription(readFileSync(manifest, 'utf8')), ...digestSkill(root, name) });
    } catch { /* a broken link or unreadable skill is left out */ }
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

// One line per skill already on the server: name and the same digest as digestSkill.
export const REMOTE_SKILLS_SCRIPT = String.raw`export LC_ALL=C
d="$HOME/.gemini/config/skills"
cd "$d" 2>/dev/null || exit 0
for s in */; do
  n=$(basename "$s")
  [ -f "$n/SKILL.md" ] || continue
  printf 'SKILL\t%s\t%s\n' "$n" "$(find -L "$n" -type f -print0 | sort -z | xargs -0 -r sha256sum | sha256sum | cut -c1-64)"
done
`;

export function parseRemoteSkills(stdout) {
  const remote = new Map();
  for (const line of String(stdout).split('\n')) {
    const [tag, name, hash] = line.split('\t');
    if (tag === 'SKILL' && name && /^[0-9a-f]{64}$/.test(hash || '')) remote.set(name, hash);
  }
  return remote;
}

export function compareSkills(local, remote) {
  return local.map(skill => ({ ...skill, state: !remote.has(skill.name) ? 'missing' : remote.get(skill.name) === skill.hash ? 'same' : 'different' }));
}

export function createSkillSync({
  sshArgsFor, home = homedir(), platform = process.platform, env = process.env,
  ssh = env.ANTIGRAVITY_SSH_BIN || (platform === 'win32' ? 'ssh.exe' : 'ssh'),
  execute = promisify(execFile), spawnProcess = spawn
}) {
  const base = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'ClearAllForwardings=yes',
    '-o', 'RemoteCommand=none', '-o', 'PermitLocalCommand=no', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no'];
  const failure = (host, stderr, fallback) => unreachableError(host, stderr)
    || new Error(String(stderr || '').split('\n').map(line => line.trim()).find(line => line && !/Ignoring unknown extended header|^Warning:/i.test(line)) || fallback);

  async function status(host) {
    const local = listLocalSkills({ home });
    const query = execute(ssh, [...base, ...sshArgsFor(host), 'sh -s'], { timeout: 60000, maxBuffer: 1024 * 1024, windowsHide: true });
    query.child?.stdin?.on('error', () => {});
    query.child?.stdin?.end(REMOTE_SKILLS_SCRIPT);
    let stdout;
    try { ({ stdout } = await query); }
    catch (error) { throw failure(host, error.stderr, '无法读取服务器上的 skill'); }
    const remote = parseRemoteSkills(stdout);
    return { skills: compareSkills(local, remote), remoteCount: remote.size };
  }

  // Replaces each chosen skill on the server with this computer's copy; other skills there are left alone.
  async function sync(host, names) {
    const known = new Set(listLocalSkills({ home }).map(skill => skill.name));
    const chosen = [...new Set(names)].filter(name => SKILL_NAME.test(name) && known.has(name));
    if (!chosen.length) throw new Error('没有可同步的 skill');
    const quoted = chosen.map(name => `'${name}'`).join(' ');
    const remoteCommand = `d="$HOME/.gemini/config/skills"; mkdir -p "$d" && cd "$d" && rm -rf -- ${quoted} && exec tar -xf -`;
    // -h copies the files behind symlinks (skills are often links into a library); no macOS metadata files.
    const tar = spawnProcess('tar', ['-ch', ...(platform === 'darwin' ? ['--no-mac-metadata'] : []), '-f', '-', '-C', skillsDir(home), '--', ...chosen],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, COPYFILE_DISABLE: '1' } });
    const remote = spawnProcess(ssh, [...base, ...sshArgsFor(host), remoteCommand], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], env });
    const exited = (child, label) => new Promise((resolve, reject) => {
      let stderr = '';
      child.stderr?.setEncoding?.('utf8');
      child.stderr?.on?.('data', chunk => { if (stderr.length < 4096) stderr += chunk; });
      child.on('error', error => reject(new Error(`${label}启动失败: ${error.message}`)));
      child.on('close', code => (code === 0 ? resolve() : reject(failure(host, stderr, `${label}退出码 ${code}`))));
    });
    remote.stdin.on('error', () => {});
    const results = await Promise.allSettled([exited(tar, '本机 tar '), exited(remote, 'SSH '), pipeline(tar.stdout, remote.stdin)]);
    // The server's reason beats the broken pipe it leaves here.
    const failed = [results[1], results[0], results[2]].find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    return { synced: chosen };
  }

  return { status, sync };
}
