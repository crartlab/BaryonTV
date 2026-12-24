"""Open the Windows build in an Edge app window using the local web service."""
import os
from pathlib import Path
import subprocess
import webbrowser

from canvas import ensure_server


def open_window(url):
    for name in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        base = os.environ.get(name)
        if not base or not Path(base).is_absolute():
            continue
        edge = Path(base) / "Microsoft/Edge/Application/msedge.exe"
        if not edge.is_file():
            continue
        try:
            subprocess.Popen([str(edge), "--app=" + url])
            return
        except OSError:
            continue
    if not webbrowser.open(url):
        raise RuntimeError("请在浏览器中打开 " + url)


if __name__ == "__main__":
    address = ensure_server(upgrade=True)
    print("BaryonTV", address, flush=True)
    open_window(address)
