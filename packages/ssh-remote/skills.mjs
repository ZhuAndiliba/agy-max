import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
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
  const ancestors = new Set();
  const skillReal = realpathSync(join(root, name));
  // The skill itself may be a link into a library, but nothing inside it may reach outside it: those files would be uploaded too.
  const inside = path => {
    const real = realpathSync(join(root, path));
    if (real !== skillReal && !real.startsWith(skillReal + sep)) throw new Error('Skill links to files outside its folder');
    return real;
  };
  const walk = rel => {
    const real = inside(rel);
    if (ancestors.has(real)) throw new Error('Skill contains a circular directory link');
    ancestors.add(real);
    for (const entry of readdirSync(join(root, rel))) {
      const path = `${rel}/${entry}`;
      let st;
      try { st = statSync(join(root, path)); } catch { continue; }
      if (st.isDirectory()) walk(path);
      else if (st.isFile()) { inside(path); files.push({ path, size: st.size }); }
    }
    ancestors.delete(real);
  };
  walk(name);
  files.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const listing = files.map(file => {
    const hash = sha256(readFileSync(join(root, file.path)));
    // Match sha256sum's escaped filename format on the server.
    const escaped = file.path.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r');
    return (escaped === file.path ? '' : '\\') + hash + '  ' + escaped + '\n';
  }).join('');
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
  let names;
  try { names = readdirSync(root); } catch { return []; }
  const skills = [];
  for (const name of names) {
    if (!SKILL_NAME.test(name)) continue;
    // Read directly (no stat pre-check): a folder named SKILL.md, a broken link or an unreadable skill just throws and is left out.
    try { skills.push({ name, description: skillDescription(readFileSync(join(root, name, 'SKILL.md'), 'utf8')), ...digestSkill(root, name) }); } catch {}
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

const REMOTE_SKILL_DIGEST = String.raw`export LC_ALL=C
skill_digest() {
  find -L "$1" -type f -print0 | sort -z | xargs -0 -r sha256sum | sha256sum | cut -c1-64
}
`;

// One line per skill already on the server: name and the same digest as digestSkill.
export const REMOTE_SKILLS_SCRIPT = String.raw`${REMOTE_SKILL_DIGEST}
d="$HOME/.gemini/config/skills"
cd "$d" 2>/dev/null || exit 0
for s in */; do
  n=$(basename "$s")
  [ -f "$n/SKILL.md" ] || continue
  printf 'SKILL\t%s\t%s\n' "$n" "$(skill_digest "$n")"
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
  const base = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ClearAllForwardings=yes',
    '-o', 'RemoteCommand=none', '-o', 'PermitLocalCommand=no', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no'];
  const failure = (host, stderr, fallback) => unreachableError(host, stderr)
    || new Error(String(stderr || '').split('\n').map(line => line.trim()).find(line => line && !/Ignoring unknown extended header|^Warning:/i.test(line)) || fallback);

  async function runScript(host, script, timeout, fallback) {
    const query = execute(ssh, [...base, ...sshArgsFor(host), 'sh -s'], { timeout, maxBuffer: 1024 * 1024, windowsHide: true });
    query.child?.stdin?.on('error', () => {});
    query.child?.stdin?.end(script);
    try { return (await query).stdout; }
    catch (error) { throw failure(host, error.stderr, fallback); }
  }

  async function status(host) {
    const local = listLocalSkills({ home });
    const stdout = await runScript(host, REMOTE_SKILLS_SCRIPT, 60000, '无法读取服务器上的 skill');
    const remote = parseRemoteSkills(stdout);
    return { skills: compareSkills(local, remote), remoteCount: remote.size };
  }

  // Replaces each chosen skill on the server with this computer's copy; other skills there are left alone.
  async function sync(host, names) {
    const known = new Map(listLocalSkills({ home }).map(skill => [skill.name, skill.hash]));
    const chosen = [...new Set(names)].filter(name => SKILL_NAME.test(name) && known.has(name));
    if (!chosen.length) throw new Error('没有可同步的 skill');
    const quoted = chosen.map(name => `'${name}'`).join(' ');
    const stagePath = `d="$HOME/.gemini/config/skills"; stage="$d/.agy-sync-${randomUUID()}"`;
    const remoteCommand = `${stagePath}; umask 077; mkdir -p "$d" && mkdir "$stage" && mkdir "$stage/new" && exec tar -xf - -C "$stage/new"`;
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
    if (failed) {
      await runScript(host, `${stagePath}; rm -rf -- "$stage"\n`, 20000, '无法清理未完成的传输').catch(() => {});
      throw failed.reason;
    }

    // Commit only once the local tar and the remote extraction have both finished successfully.
    await runScript(host, String.raw`set -eu
${stagePath}
${REMOTE_SKILL_DIGEST}
set -- ${quoted}
lock="$d/.agy-sync.lock"
locked=0
cleanup() {
  rc=$?
  keep=0
  if [ "$locked" = 1 ]; then
    if [ "$rc" -ne 0 ]; then
      for n do
        if [ ! -e "$stage/new/$n" ]; then
          mv -- "$d/$n" "$stage/new/" || { keep=1; continue; }
        fi
        if [ -e "$stage/old/$n" ] || [ -L "$stage/old/$n" ]; then
          mv -- "$stage/old/$n" "$d/" || keep=1
        fi
      done
    fi
    rmdir "$lock" || :
  fi
  if [ "$keep" = 0 ]; then rm -rf -- "$stage" || :
  else printf 'Skill backup: %s/old\n' "$stage" >&2; fi
  exit "$rc"
}
check() {
  [ -d "$1" ] && [ ! -L "$1" ] && [ -f "$1/SKILL.md" ] && [ "$(skill_digest "$1")" = "$2" ] ||
    { printf 'Skill verification failed: %s\n' "$1" >&2; exit 1; }
}
trap 'cleanup "$@"' EXIT
trap 'exit 1' HUP INT TERM
(
  cd "$stage/new"
  ${chosen.map(name => `check '${name}' '${known.get(name)}'`).join('\n  ')}
)
mkdir "$stage/old"
# A disconnect during these same-filesystem renames must not interrupt promotion or rollback.
trap '' HUP INT TERM
mkdir "$lock" || { printf 'Another skill sync is committing\n' >&2; exit 1; }
locked=1
for n do
  if [ -e "$d/$n" ] || [ -L "$d/$n" ]; then
    mv -- "$d/$n" "$stage/old/"
  fi
  mv -- "$stage/new/$n" "$d/"
done
`, 600000, '无法校验或保存服务器上的 skill');
    return { synced: chosen };
  }

  return { status, sync };
}
