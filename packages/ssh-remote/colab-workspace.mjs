// The interpreter selected by Colab carries its preinstalled GPU packages; /usr/bin/python3 may not.
export const COLAB_WORKSPACE_PREP = String.raw`python3 - "$1" "$2" <<'PY'
import os, shlex, subprocess, sys
from pathlib import Path

root = Path(sys.argv[1])
home = Path.home()
scratch = Path('/content/agy-max')
venv = Path('/content/.agy-colab-venv')
for path in (root, root / 'brain', root / 'runs', scratch):
    path.mkdir(parents=True, exist_ok=True)

def link(target, destination):
    if destination.is_symlink():
        if destination.readlink() != target:
            raise RuntimeError(f'{destination} already points elsewhere')
        return
    if destination.exists():
        destination.rmdir()  # Only replace an empty directory; never overwrite user files.
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.symlink_to(target, target_is_directory=True)

link(root, home / 'workspace')
link(root / 'brain', home / '.gemini/antigravity/brain')
# Colab's Debian Python may omit ensurepip, but already provides pip and CUDA packages.
subprocess.run([sys._base_executable, '-m', 'venv', '--without-pip', '--system-site-packages', str(venv)], check=True)
subprocess.run([str(venv / 'bin/python'), '-m', 'pip', '--version'], check=True)
for command in ('pip', 'pip3'):
    launcher = venv / 'bin' / command
    launcher.write_text('#!/bin/sh\nexec ' + shlex.quote(str(venv / 'bin/python')) + ' -m pip "$@"\n')
    launcher.chmod(0o755)

if sys.argv[2] == 'install' and (root / 'requirements.txt').is_file():
    # Let pip check the complete dependency graph, including nested -r files, on each explicit connection.
    subprocess.run([str(venv / 'bin/python'), '-m', 'pip', 'install', '-r', 'requirements.txt'], cwd=root, check=True)

config = home / '.config/agy-colab'
config.mkdir(parents=True, exist_ok=True)
exports = {
    'AGY_WORKSPACE': str(root),
    'AGY_OUTPUT_DIR': str(root / 'runs'),
    'AGY_SCRATCH': str(scratch),
    'VIRTUAL_ENV': str(venv),
}
environment = '\n'.join(f'export {key}={shlex.quote(value)}' for key, value in exports.items())
environment += '\ncase ":$PATH:" in *":$VIRTUAL_ENV/bin:"*) ;; *) export PATH="$VIRTUAL_ENV/bin:$PATH" ;; esac\n'
environment += 'case "$-" in *i*) [ "$PWD" != "$HOME" ] || cd "$AGY_WORKSPACE" ;; esac\n'
(config / 'env.sh').write_text(environment)
source = '[ ! -f "$HOME/.config/agy-colab/env.sh" ] || . "$HOME/.config/agy-colab/env.sh"'
login = next((home / name for name in ('.bash_profile', '.bash_login') if (home / name).exists()), home / '.profile')
for profile in (home / '.bashrc', login):
    text = profile.read_text() if profile.exists() else ''
    if source not in text.splitlines():
        profile.write_text(source + '\n' + text)
print('AGY_WORKSPACE_READY')
PY`;
