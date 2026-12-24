#!/bin/zsh
cd -- "${0:A:h}" || exit 1
arch="$(/usr/bin/uname -m)"
if [[ "$arch" == x86_64 ]] && [[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null)" == 1 ]]; then
  arch=arm64
fi
python="./runtime/$arch/python/bin/python3"
if [[ ! -x "$python" ]]; then
  python="$(command -v python3)" || { print -u2 '请使用包含运行环境的 Apple 芯片版发布包，或安装 Python 3。'; exit 1; }
fi
url="$("$python" -B -E canvas.py start)" || exit 1
print -r -- "Codex 侧栏地址：$url"
open "$url"
