// Run in the Colab kernel: DriveFS needs its environment to confirm cloud uploads.
export const COLAB_DRIVE_FLUSH = `from google.colab import drive
from pathlib import Path

active = Path('/content/.agy-drive-active')
flushed = Path('/content/.agy-drive-flushed')
def agy_drive_mounted():
    with open('/proc/self/mountinfo') as mounts:
        return any(line.split()[4] == '/content/drive' for line in mounts)

if agy_drive_mounted():
    drive.flush_and_unmount(timeout_ms=120000)
elif not flushed.exists() and (active.exists() or Path('/root/.gemini/antigravity/brain').is_symlink()):
    raise RuntimeError('Drive disappeared before uploads were confirmed')
if agy_drive_mounted():
    raise RuntimeError('Drive is still mounted after flush')
flushed.touch()
active.unlink(missing_ok=True)
print('AGY_DRIVE_FLUSHED')
`;
