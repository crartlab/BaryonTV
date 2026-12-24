"""Local service and archive locks. Closing the descriptor releases the lock."""
from contextlib import contextmanager
import os


@contextmanager
def exclusive_file(path):
    with path.open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def windows_documents():
    """The Documents known folder can reside on another drive or in OneDrive."""
    import winreg
    try:
        key = r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as folders:
            value, _ = winreg.QueryValueEx(folders, "Personal")
        return os.path.expandvars(value)
    except OSError:
        return os.path.expanduser(r"~\Documents")
