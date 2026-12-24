#!/bin/bash
# Release maintainer tool. End users get the generated runtime directory.
set -euo pipefail
[[ $# == 1 ]] || { echo '用法：bash 准备运行环境.sh 构建暂存目录' >&2; exit 2; }
[[ "$(uname -m)" == arm64 ]] || { echo '请在 Apple 芯片 Mac 上构建。' >&2; exit 2; }
tool_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
mkdir -p -- "$1"
cd -- "$1"
stage="$PWD"
export MACOSX_DEPLOYMENT_TARGET=14.0
export SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
jobs="$(sysctl -n hw.logicalcpu)"

fetch() {
    local name="$1" url="$2" sha="$3"
    if [[ ! -f "$name" ]]; then
        curl --fail --location --silent --show-error --retry 2 "$url" -o "$name.part"
        mv "$name.part" "$name"
    fi
    printf '%s  %s\n' "$sha" "$name" | shasum -a 256 -c
}

fetch node.tar.xz 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-darwin-arm64.tar.xz' b44dda7ea8b483f634fc68905757ce3f75f20a52467d748a12dfc364eb605960
fetch python.tar.gz 'https://github.com/astral-sh/python-build-standalone/releases/download/20261211/cpython-3.13.18%2B20261211-aarch64-apple-darwin-install_only_stripped.tar.gz' 20f92cc152f5aa46ea47acace237833feb7c1b2a538e7845cca186aa69f99041
fetch ffmpeg-8.1.4.tar.xz 'https://ffmpeg.org/releases/ffmpeg-8.1.4.tar.xz' 8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
fetch pkgconf.tar.xz 'https://distfiles.ariadne.space/pkgconf/pkgconf-2.3.0.tar.xz' 3a9080ac51d03615e7c1910a0a2a8df08424892b5f13b0628a204d3fcce0ea8b
for pair in 'node-v24.24.0-darwin-arm64 node.tar.xz' 'python python.tar.gz' 'ffmpeg-8.1.4 ffmpeg-8.1.4.tar.xz' 'pkgconf-2.3.0 pkgconf.tar.xz'; do
    read -r directory archive <<< "$pair"
    [[ -d "$directory" ]] || tar -xf "$archive"
done
revision=b35605ace3ddf7c1a5d67a2eb553f034aef41d55
if [[ ! -d x264 ]]; then
    git init -q x264
    git -C x264 fetch --depth 1 https://code.videolan.org/videolan/x264.git "$revision"
    git -C x264 checkout -q FETCH_HEAD
fi
[[ "$(git -C x264 rev-parse HEAD)" == "$revision" ]]
git -C x264 diff --exit-code HEAD
git -C x264 archive --prefix=x264/ HEAD | gzip -n > x264-b35605a.tar.gz
if [[ ! -x build-tools/bin/pkgconf ]]; then
    (cd pkgconf-2.3.0 && ./configure --prefix="$stage/build-tools" && make -j "$jobs" && make install) > pkgconf.log 2>&1
fi
if [[ ! -f encoder/lib/libx264.a ]]; then
    (cd x264 && ./configure --prefix="$stage/encoder" --enable-static --disable-cli --host=aarch64-apple-darwin && make -j "$jobs" && make install) > x264.log 2>&1
fi
has_png_codec() {
    [[ -x "$1" ]] && "$1" -hide_banner -codecs 2>/dev/null | grep -E '^[[:space:]]*DEV[^ ]* +png ' >/dev/null
}
if [[ ! -x ffmpeg-8.1.4/ffprobe ]] || ! has_png_codec ffmpeg-8.1.4/ffmpeg; then
    (cd ffmpeg-8.1.4
     export PKG_CONFIG_LIBDIR="$stage/encoder/lib/pkgconfig"
     ./configure --pkg-config="$stage/build-tools/bin/pkgconf" --disable-autodetect --disable-doc --disable-debug --disable-ffplay \
        --enable-zlib --enable-gpl --enable-libx264 --enable-videotoolbox --enable-audiotoolbox --target-os=darwin --arch=arm64
     make -j "$jobs" ffmpeg ffprobe
    ) > ffmpeg.log 2>&1
fi
has_png_codec ffmpeg-8.1.4/ffmpeg || { echo '拼图及剪辑台波形需要 FFmpeg 的 PNG 编解码支持。' >&2; exit 1; }

[[ ! -e runtime ]] || { echo 'runtime 已存在，请为新构建使用空的目标。' >&2; exit 2; }
temp="$(mktemp -d "$stage/runtime-build.XXXXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
mkdir -p "$temp/arm64/bin" "$temp/third-party/FFmpeg"
cp -p node-v24.24.0-darwin-arm64/bin/node ffmpeg-8.1.4/{ffmpeg,ffprobe} "$temp/arm64/bin"
cp -Rp python "$temp/arm64/python"
site="$temp/arm64/python/lib/python3.13/site-packages"
mkdir "$temp/mcp"
python/bin/python3 -B -m pip --isolated --disable-pip-version-check install --only-binary=:all: --no-compile \
    --target "$temp/mcp" -r "$tool_dir/运行环境-MCP-依赖.txt"
find "$temp/mcp" -mindepth 1 -maxdepth 1 ! -name bin -exec cp -Rp {} "$site" \;
rm -rf -- "$temp/mcp"
find "$temp/arm64/python" -type d -name __pycache__ -prune -exec rm -rf {} +
cp node-v24.24.0-darwin-arm64/LICENSE "$temp/third-party/Node.js-LICENSE"
cp ffmpeg-8.1.4/COPYING.GPLv2 "$temp/third-party/FFmpeg/FFmpeg-COPYING.GPLv2"
cp x264/COPYING "$temp/third-party/FFmpeg/x264-COPYING"
cp ffmpeg-8.1.4.tar.xz x264-b35605a.tar.gz "$temp/third-party/FFmpeg"
cp "$tool_dir/第三方组件.md" "$temp/第三方组件.md"
cp "$tool_dir/准备运行环境.sh" "$temp/third-party/"
cp "$tool_dir/运行环境-MCP-依赖.txt" "$temp/third-party/"
cp "$tool_dir/第三方组件.md" "$temp/third-party/"
mv "$temp" runtime
