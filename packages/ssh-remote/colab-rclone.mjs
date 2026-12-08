export const RCLONE_REMOTE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;

// Only forward the supported fields from the one Drive remote the user picked.
export function colabRcloneConfig(text, name) {
  const fields = new Map();
  let selected = false;
  for (const line of String(text).split(/\r?\n/)) {
    const section = /^\[([^\]]+)\]\s*$/.exec(line);
    if (section) { selected = section[1] === name; continue; }
    if (!selected) continue;
    const pair = /^([a-z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (pair) fields.set(pair[1], pair[2]);
  }
  if (fields.get('type') !== 'drive' || !fields.get('client_id')?.endsWith('.apps.googleusercontent.com') || !fields.get('client_secret')) {
    throw Error('请在本机 rclone 中配置一个使用自有 OAuth 客户端的 Google Drive remote。');
  }
  let token;
  try { token = JSON.parse(fields.get('token')); } catch { /* Invalid tokens must not reach the runtime. */ }
  if (typeof token?.refresh_token !== 'string' || !token.refresh_token) throw Error('这个 rclone remote 还没有完成 Google 授权。');
  return ['[agy-drive]', ...['type', 'client_id', 'client_secret', 'scope', 'token', 'root_folder_id', 'team_drive']
    .filter(key => fields.get(key)).map(key => `${key} = ${fields.get(key)}`), ''].join('\n');
}

const RCLONE_STATS = `import base64, json, urllib.request
from pathlib import Path

def vfs_stats():
    port, key = Path('/root/.agy-colab-rclone/control').read_text().split()
    endpoint = f'http://127.0.0.1:{int(port)}/vfs/stats'
    secret = base64.b64encode(f'agy:{key}'.encode()).decode()
    request = urllib.request.Request(endpoint, data=b'{}', headers={'Authorization': f'Basic {secret}', 'Content-Type': 'application/json'})
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with direct.open(request, timeout=5) as response:
        return json.load(response)
`;

export const COLAB_RCLONE_CHECK = `/usr/bin/python3 -I - <<'PY'
${RCLONE_STATS}
assert 'uploadsQueued' in vfs_stats()['diskCache']
PY`;

export const COLAB_RCLONE_MOUNT = `set -eu
umask 077
R=/root/.agy-colab-rclone
if mountpoint -q /content/drive || mountpoint -q /content/drive/MyDrive; then exit 1; fi
mkdir -p "$R" /content/drive/MyDrive
rm -f "$R/flushed"
if ! command -v rclone >/dev/null || ! command -v fusermount3 >/dev/null; then
  apt-get -qq update >&2
  apt-get -qq install -y --no-install-recommends rclone fuse3 >&2
fi
# Do not pass the OAuth config in argv or leave it in the mounted folder.
cat > "$R/drive.conf"
/usr/bin/python3 -I - <<'PY' > "$R/control"
import secrets, socket
with socket.socket() as server:
    server.bind(('127.0.0.1', 0))
    print(server.getsockname()[1], secrets.token_hex(24))
PY
read -r port password < "$R/control"
# Colab's distro rclone can mount in foreground mode even when --daemon readiness times out.
RCLONE_RC_USER=agy RCLONE_RC_PASS="$password" nohup rclone mount agy-drive: /content/drive/MyDrive --config "$R/drive.conf" --cache-dir "$R/cache" \\
  --vfs-cache-mode writes --vfs-write-back 1s --rc --rc-addr "127.0.0.1:$port" </dev/null >"$R/mount.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 20); do
  [ "$(findmnt -rn -M /content/drive/MyDrive -o FSTYPE)" = fuse.rclone ] && break
  kill -0 "$pid" 2>/dev/null || exit 1
  sleep 1
done
[ "$(findmnt -rn -M /content/drive/MyDrive -o FSTYPE)" = fuse.rclone ]
${COLAB_RCLONE_CHECK}
trap - EXIT`;

export const COLAB_RCLONE_FLUSH = `set -eu
R=/root/.agy-colab-rclone
M=/content/drive/MyDrive
kind=$(findmnt -rn -M "$M" -o FSTYPE || true)
if [ -z "$kind" ] && { [ -f "$R/flushed" ] || [ ! -d "$R/cache" ]; }; then
  printf '%s\\n' AGY_DRIVE_FLUSHED
  exit 0
fi
[ "$kind" = fuse.rclone ] || exit 1
/usr/bin/python3 -I - <<'PY'
${RCLONE_STATS}
import os, time

def files_open():
    for fd in Path('/proc').glob('[0-9]*/fd/*'):
        try:
            if os.readlink(fd).startswith('/content/drive/MyDrive/'):
                return True
        except (FileNotFoundError, ProcessLookupError):
            continue
    return False

for _ in range(60):
    if files_open():
        time.sleep(2)
        continue
    cache = vfs_stats()['diskCache']
    if cache['erroredFiles'] or cache.get('outOfSpace'):
        raise RuntimeError('rclone reports a failed upload')
    if all(cache[key] == 0 for key in ('uploadsInProgress', 'uploadsQueued')):
        break
    time.sleep(2)
else:
    raise RuntimeError('rclone still has open or pending files')
PY
fusermount3 -u "$M"
if findmnt -rn -M "$M" >/dev/null; then exit 1; fi
: > "$R/flushed"
printf '%s\\n' AGY_DRIVE_FLUSHED`;
