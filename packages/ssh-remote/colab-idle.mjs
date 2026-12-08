// Snapshot only before the first window on a new runtime. New or unidentifiable processes are busy.
export const COLAB_IDLE_PROBE = `exec /usr/bin/python3 -I - "$1" <<'PY'
import json, os, subprocess, sys
from pathlib import Path

processes = {}
for path in Path('/proc').glob('[0-9]*/stat'):
    try:
        head, tail = path.read_text().rsplit(')', 1)
        fields = tail.split()
        pid = int(path.parent.name)
        if fields[0] not in ('Z', 'X'):
            processes[pid] = (int(fields[1]), fields[19], head.split('(', 1)[1])
    except (FileNotFoundError, ProcessLookupError):
        continue

# Do not count our own shell and per-command sshd, but do count any unrelated SSH sessions.
pid = os.getpid()
while pid in processes and pid != 1:
    pid = processes.pop(pid)[0]

# The runtime's memory monitor restarts this timer continuously; it is not a workload.
current = sorted(f'{pid}:{start}:{name}' for pid, (parent, start, name) in processes.items()
                 if not (name == 'sleep' and processes.get(parent, (0, '', ''))[2] == 'oom_monitor.sh'))
mode = sys.argv[1]
if mode == 'baseline':
    print(json.dumps(current))
else:
    known = set(json.loads(mode))
    if not set(current) <= known:
        print('busy')
    else:
        gpu = subprocess.check_output(['nvidia-smi', '--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'], text=True, timeout=5)
        tasks = subprocess.check_output(['nvidia-smi', '--query-compute-apps=pid', '--format=csv,noheader,nounits'], text=True, timeout=5)
        loads = [int(value) for value in gpu.split()]
        print('idle' if loads and max(loads) <= 5 and not tasks.strip() else 'busy')
PY`;

export function createColabIdleClock({ idleMs = 30 * 60000, maxGapMs = 3 * 60000 } = {}) {
  const observations = new Map();
  return (alias, idle, now = Date.now()) => {
    if (!idle) { observations.delete(alias); return false; }
    const previous = observations.get(alias);
    const since = previous && now >= previous.last && now - previous.last <= maxGapMs ? previous.since : now;
    observations.set(alias, { since, last: now });
    return now - since >= idleMs;
  };
}
