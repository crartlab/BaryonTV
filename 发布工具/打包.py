"""Create an immutable macOS source release from public product files."""
import argparse
import json
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
manifest = json.loads((ROOT/'源码/release-files.json').read_text())
FILES, PUBLIC = manifest['files'], manifest['public']

def runtime_files(runtime):
    runtime = runtime.resolve()
    for name in ('arm64/bin/node','arm64/bin/ffmpeg','arm64/bin/ffprobe','arm64/python/bin/python3','第三方组件.md'):
        if not (runtime/name).is_file():
            raise ValueError('内置运行环境缺少 '+name)
    codecs = subprocess.check_output([runtime/'arm64/bin/ffmpeg','-hide_banner','-codecs'], text=True)
    if not re.search(r'^\s*DEV\S*\s+png\s', codecs, re.M):
        raise ValueError('内置 FFmpeg 缺少 PNG 编解码支持，请启用 zlib 后重建运行环境')
    for file in sorted(runtime.rglob('*')):
        if file.is_symlink():
            if file.readlink().is_absolute() or not file.resolve().is_relative_to(runtime) or not file.exists():
                raise ValueError('运行环境包含失效或越界的链接：'+str(file.relative_to(runtime)))
        elif not file.is_file():
            continue
        yield file

def write_file(archive, file, name):
    if file.is_symlink():
        info = ZipInfo(name)
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        archive.writestr(info, str(file.readlink()))
    else:
        archive.write(file, name)

def runtime_version(version):
    return json.dumps({key: version[key] for key in ('version','build')}, indent=2)+'\n'

def pack(version, dest, runtime):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}', version):
        raise ValueError('请使用数字、英文字母、点、横线或下划线命名版本')
    dest.mkdir(parents=True, exist_ok=True)
    output = dest / f'重子工作台-macOS-{version}.zip'
    entries = {name: ROOT/'源码'/name for name in FILES + ['public/'+f for f in PUBLIC]}
    announcement = json.loads(entries['public/announcement.json'].read_text())
    if announcement.get('showSupportQR'):
        entries['public/support-qr.png'] = ROOT/'源码/public/support-qr.png'
    prompt = announcement['setupPrompt'].strip()
    if not prompt:
        raise ValueError('公告缺少启动配置提示词')
    entries['README.md'] = ROOT/'发布工具/分发说明.md'
    skill = '使用技能/zhongzi-workbench/SKILL.md'
    entries[skill] = ROOT/skill
    secret = re.compile(rb'\bsk-[A-Za-z0-9_-]{16,}|-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|/Users/[^/\s]+/|/Volumes/[^/\n]+/')
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        partial = Path(tmp)/'release.zip'
        with ZipFile(partial,'x',compression=ZIP_DEFLATED) as archive:
            for name, file in entries.items():
                data = file.read_bytes()
                if secret.search(data):
                    raise ValueError('文件包含密钥特征或本机路径：'+name)
                info = ZipInfo.from_file(file,'重子工作台/'+name)
                info.create_system = 3
                info.compress_type = ZIP_DEFLATED
                info.external_attr = (0o100755 if name.endswith('.command') else 0o100644)<<16
                archive.writestr(info,data)
            archive.writestr('重子工作台/启动配置提示词.txt', prompt+'\n')
            archive.writestr('重子工作台/VERSION.json',runtime_version(json.loads((ROOT/'VERSION.json').read_text())))
            for file in runtime_files(runtime):
                write_file(archive,file,'重子工作台/runtime/'+file.relative_to(runtime.resolve()).as_posix())
        with ZipFile(partial) as archive:
            if archive.testzip() is not None:
                raise ValueError('ZIP 校验失败')
        # Use exclusive creation so an earlier delivery is never overwritten.
        with partial.open('rb') as inp, output.open('xb') as out:
            try:
                shutil.copyfileobj(inp,out)
            except BaseException:
                output.unlink(missing_ok=True)
                raise
    return output


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('version')
    cli.add_argument('--output', type=Path, default=ROOT/'发行包')
    cli.add_argument('--runtime-dir', type=Path, required=True, help='准备运行环境.sh 生成的 runtime 目录')
    args = cli.parse_args()
    print(pack(args.version,args.output,args.runtime_dir))
