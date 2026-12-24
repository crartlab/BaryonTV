"""Create an immutable local web release from public product files."""
import argparse
import hashlib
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

# Windows archives are assembled on the build host without executing Windows binaries.
WINDOWS_DEPS = {
    'node': ('https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip',
             '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'),
    'python': ('https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip',
               '52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964'),
    'ffmpeg': ('https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
               'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'),
}

def add_windows_runtime(archive, deps, mac_notice=''):
    prefix = '重子工作台/runtime/win-x64/'
    sources = ['# Windows x64 运行环境', '', '以下独立组件适用各自的许可，许可文件随包提供。']
    for component, (url, digest) in WINDOWS_DEPS.items():
        filename = deps / url.rsplit('/',1)[-1]
        with filename.open('rb') as src:
            if hashlib.file_digest(src,'sha256').hexdigest()!=digest:
                raise ValueError('运行环境校验不通过：'+filename.name)
        sources.append(f'- [{component}]({url})　SHA-256 `{digest}`')
        with ZipFile(filename) as src:
            if component=='python':
                for name in src.namelist():
                    if '/' in name or '\\' in name or name in {'.','..'}:
                        raise ValueError('Python 运行环境目录结构异常')
                    data=src.read(name)
                    if name.endswith('._pth'):
                        # The embedded interpreter otherwise excludes sibling workbench modules.
                        data+=b'\r\n..\\..\\..\r\n'
                    archive.writestr(prefix+'python/'+name, data)
            else:
                files = {'node.exe':'bin/node.exe','LICENSE':'node-LICENSE.txt'} if component=='node' else {
                    'bin/ffmpeg.exe':'bin/ffmpeg.exe','bin/ffprobe.exe':'bin/ffprobe.exe',
                    'LICENSE':'ffmpeg-LICENSE.txt','README.txt':'ffmpeg-README.txt'}
                for rel,dest in files.items():
                    member, = [n for n in src.namelist() if n.partition('/')[2]==rel]
                    with src.open(member) as inp, archive.open(prefix+dest,'w') as out:
                        shutil.copyfileobj(inp,out)
    sources.append('\nFFmpeg 9.1 essentials 使用 GPL v3。[源代码](https://github.com/FFmpeg/FFmpeg/commit/74e4393595)与构建配置见 win-x64/ffmpeg-README.txt。')
    archive.writestr('重子工作台/runtime/第三方组件.md',mac_notice+'\n'.join(sources)+'\n')


def pack(version, dest, runtime, *, windows=False, windows_runtime=None, notes=None):
    if windows and windows_runtime:
        raise ValueError('Windows 独立窗口与通用网页版请分别打包')
    if version != json.loads((ROOT/'VERSION.json').read_text())['version']:
        raise ValueError('版本号与 VERSION.json 不一致')
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}', version):
        raise ValueError('请使用数字、英文字母、点、横线或下划线命名版本')
    dest.mkdir(parents=True, exist_ok=True)
    platform = 'Windows-x64' if windows else 'Web' if windows_runtime else 'macOS'
    output = dest / f'重子工作台-{platform}-{version}.zip'
    entries = {name: ROOT/'源码'/name for name in FILES + ['public/'+f for f in PUBLIC]}
    announcement = json.loads(entries['public/announcement.json'].read_text())
    if announcement.get('showSupportQR'):
        entries['public/support-qr.png'] = ROOT/'源码/public/support-qr.png'
    prompt = announcement['setupPrompt'].strip()
    if windows or windows_runtime:
        entries['Windows 使用说明.md'] = ROOT/'发布工具/Windows网页版说明.md'
        if windows:
            entries.pop('启动重子工作台.command')
            entries['BaryonTV.cmd'] = ROOT/'源码/BaryonTV.cmd'
            entries['windows_desktop.py'] = ROOT/'源码/windows_desktop.py'
            prompt = '请在这台 Windows 电脑上完整解压重子工作台 Windows 版，保留已有数据和项目，用内置运行环境运行 BaryonTV.cmd，并验证本机服务版本和工作台窗口。'
        else:
            entries['Start-BaryonTV.cmd'] = ROOT/'源码/Start-BaryonTV.cmd'
            prompt = '请完整解压重子工作台网页版，保留原有项目、数据和配置。Windows x64 请运行 Start-BaryonTV.cmd，Apple 芯片 Mac 请运行 启动重子工作台.command。验证本机服务版本，在浏览器中打开画布。'
        announcement['setupPrompt'] = prompt
    if not prompt:
        raise ValueError('公告缺少启动配置提示词')
    entries['安装与使用说明.html'] = ROOT/'发布工具/安装与使用说明.html'
    if notes:
        entries['更新说明.txt'] = notes
    if not windows:
        entries['README.md']=ROOT/'发布工具/分发说明.md'
        skill = '使用技能/zhongzi-workbench/SKILL.md'
        entries[skill] = ROOT/skill
    secret = re.compile(rb'\bsk-[A-Za-z0-9_-]{16,}|-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|/Users/[^/\s]+/|/Volumes/[^/\n]+/')
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        partial = Path(tmp)/'release.zip'
        with ZipFile(partial,'x',compression=ZIP_DEFLATED) as archive:
            for name, file in entries.items():
                data = file.read_bytes()
                if (windows or windows_runtime) and name=='public/announcement.json':
                    data=(json.dumps(announcement,ensure_ascii=False,indent=2)+'\n').encode()
                if secret.search(data):
                    raise ValueError('文件包含密钥特征或本机路径：'+name)
                info = ZipInfo.from_file(file,'重子工作台/'+name)
                info.create_system = 3
                info.compress_type = ZIP_DEFLATED
                info.external_attr = (0o100755 if name.endswith('.command') else 0o100644)<<16
                archive.writestr(info,data)
            archive.writestr('重子工作台/启动配置提示词.txt', prompt+'\n')
            archive.writestr('重子工作台/VERSION.json',runtime_version(json.loads((ROOT/'VERSION.json').read_text())))
            if windows:
                add_windows_runtime(archive,runtime)
            else:
                if windows_runtime:
                    add_windows_runtime(archive, windows_runtime, (runtime/'第三方组件.md').read_text()+'\n\n')
                for file in runtime_files(runtime):
                    rel = file.relative_to(runtime.resolve()).as_posix()
                    if windows_runtime and rel == '第三方组件.md':
                        continue
                    # The shared ZIP must extract without symlink privileges in Explorer.
                    write_file(archive,file.resolve() if windows_runtime else file,'重子工作台/runtime/'+rel)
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
    cli.add_argument('--windows', action='store_true', help='生成 Windows x64 独立窗口版')
    cli.add_argument('--windows-runtime-dir', type=Path, help='通用网页版使用。传入 Windows 三个依赖 ZIP 的目录，--runtime-dir 指向 Mac runtime')
    cli.add_argument('--notes', type=Path, help='附带本版的更新说明')
    cli.add_argument('--runtime-dir', type=Path, required=True, help='Mac runtime 目录，Windows 请放入 WINDOWS_DEPS 所列三个原始 ZIP')
    args = cli.parse_args()
    print(pack(args.version,args.output,args.runtime_dir,windows=args.windows,windows_runtime=args.windows_runtime_dir,notes=args.notes))
