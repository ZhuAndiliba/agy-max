import { readJsonSafe, writeJsonAtomic } from './window-relay.mjs';

// Read-only status of one server in a single ssh call: GPUs, memory, disks, load and the newest Antigravity conversations.
// Wrapped in base64 so it rides the AGY_MAX_PREP=<json> line remote-max's run() already parses.
export const SERVER_PROBE_SCRIPT = String.raw`printf 'AGY_MAX_PREP="'
{
echo "OK"
command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits | sed 's/^/GPU,/'
awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{if(t) print "MEM," int(t/1024) "," int(a/1024)}' /proc/meminfo
# Containers (AutoDL and the like) see the host's memory in /proc; their own limit is in the cgroup. Cache that can be dropped counts as free.
c=/sys/fs/cgroup
if [ -f $c/memory.max ]; then echo "CGMEM,$(cat $c/memory.max),$(cat $c/memory.current),$(awk '/^inactive_file /{print $2}' $c/memory.stat)"
elif [ -f $c/memory/memory.limit_in_bytes ]; then echo "CGMEM,$(cat $c/memory/memory.limit_in_bytes),$(cat $c/memory/memory.usage_in_bytes),$(awk '/^total_inactive_file /{print $2}' $c/memory/memory.stat)"; fi
for d in / "$HOME" /root/autodl-tmp; do [ -d "$d" ] && df -Pk "$d" | awk 'NR==2{print "DISK," $6 "," int($2/1024) "," int($4/1024)}'; done | sort -u
now=$(date +%s)
ls -t "$HOME"/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl | head -5 | while IFS= read -r f; do
  echo "CONV,$((now-$(stat -c %Y "$f"))),$(head -n 1 "$f" | head -c 600 | base64 | tr -d '\n'),$(tail -n 1 "$f" | head -c 300 | base64 | tr -d '\n')"
done
} 2>/dev/null | base64 | tr -d '\n'
printf '"\n'
`;

const b64 = text => Buffer.from(String(text || ''), 'base64').toString('utf8').replace(/\uFFFD+$/, '');

// The first user message, as far as the 600 bytes read reach.
function conversationTitle(firstLine) {
  const raw = b64(firstLine).match(/"content":"((?:[^"\\]|\\.)*)/)?.[1] || '';
  const text = raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n|\\t|\\r/g, ' ').replace(/\\(.)/g, '$1').replace(/\\$/, '');
  const body = text.replace(/^\s*<USER_REQUEST>/, '').split(/<\/USER_REQUEST>|<ADDITIONAL_METADATA>/)[0];
  return body.replace(/\[Image #\d+\]|@\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

// From the transcript's last step and how long ago it was written.
export function conversationState(type, status, ageSec) {
  if (status === 'RUNNING') return ageSec < 86400 ? 'running' : 'stalled';
  if (type === 'ERROR_MESSAGE' || status === 'ERROR') return 'error';
  if (type === 'PLANNER_RESPONSE') return ageSec > 30 ? 'done' : 'running';
  return ageSec < 180 ? 'running' : 'stalled';
}

export function parseServerProbe(encoded) {
  const out = { status: 'online', gpus: [], mem: null, disks: [], convs: [] };
  let cgroup = [];
  for (const line of b64(encoded).split('\n')) {
    const [kind, ...f] = line.split(',');
    if (kind === 'GPU' && f.length >= 4) {
      const [util, used, total] = f.slice(-3).map(Number);
      out.gpus.push({ name: f.slice(0, -3).join(',').trim().replace(/^NVIDIA (GeForce )?/, ''), util, memUsedMb: used, memTotalMb: total });
    } else if (kind === 'MEM') out.mem = { totalMb: Number(f[0]), availMb: Number(f[1]) };
    else if (kind === 'CGMEM') cgroup = f.map(Number);
    else if (kind === 'DISK') out.disks.push({ mount: f[0], totalMb: Number(f[1]), availMb: Number(f[2]) });
    else if (kind === 'CONV') {
      const ageSec = Number(f[0]) || 0;
      const last = b64(f[2]);
      const type = last.match(/"type":"(\w+)"/)?.[1] || '';
      const status = last.match(/"status":"(\w+)"/)?.[1] || '';
      out.convs.push({ title: conversationTitle(f[1]), ageSec, state: conversationState(type, status, ageSec) });
    }
  }
  // A cgroup limit below the machine's memory ("max" when unlimited is NaN here) is what this server may use.
  const [limit, usage, inactive] = cgroup;
  if (limit > 0 && out.mem && limit / 1048576 < out.mem.totalMb) {
    out.mem = { totalMb: Math.round(limit / 1048576), availMb: Math.max(0, Math.round((limit - usage + (inactive || 0)) / 1048576)) };
  }
  return out;
}

// remote-max's run() errors: unreachable (off), a login refusal, a changed host key, or anything else.
export function probeFailure(error) {
  const message = String(error?.message || error);
  const status = error?.unreachable ? 'off' : /permission denied/i.test(message) ? 'auth' : /host key/i.test(message) ? 'hostkey' : 'error';
  return { status, message: status === 'error' && error?.detail ? error.detail : message };
}

export function createServerStore({ filePath }) {
  const load = () => {
    const raw = readJsonSafe(filePath, {});
    return {
      hidden: Array.isArray(raw.hidden) ? raw.hidden.filter(h => typeof h === 'string') : [],
      notes: raw.notes && typeof raw.notes === 'object' ? raw.notes : {},
      checks: raw.checks && typeof raw.checks === 'object' ? raw.checks : {},
      skillPromptOff: Array.isArray(raw.skillPromptOff) ? raw.skillPromptOff.filter(h => typeof h === 'string') : []
    };
  };
  const update = fn => { const data = load(); fn(data); writeJsonAtomic(filePath, data); return data; };
  return {
    get: load,
    hide: (hosts, hidden = true) => update(data => {
      const set = new Set(data.hidden);
      for (const host of hosts) hidden ? set.add(host) : set.delete(host);
      data.hidden = [...set];
    }),
    note: (host, text) => update(data => {
      const clean = String(text || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80);
      if (clean) data.notes[host] = clean; else delete data.notes[host];
    }),
    saveCheck: (host, result) => update(data => { data.checks[host] = result; }),
    muteSkillPrompt: host => update(data => { if (!data.skillPromptOff.includes(host)) data.skillPromptOff.push(host); })
  };
}
