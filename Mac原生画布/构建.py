"""Build the native Metal canvas for this Mac with the installed Command Line Tools."""
import argparse
import json
import os
from pathlib import Path
import platform
import plistlib
import runpy
import shutil
import subprocess
import tempfile

here = Path(__file__).resolve().parent
product = here.parent
version = json.loads((product/'VERSION.json').read_text())
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory', type=Path, help='输出目录')
parser.add_argument('--benchmark', action='store_true')
parser.add_argument('--test-desktop', action='store_true', help='运行独立界面验收')
parser.add_argument('--runtime-dir', type=Path, help='随发布版嵌入的 runtime 目录')
args = parser.parse_args()
dest = args.directory.resolve()
dest.mkdir(parents=True, exist_ok=True)
name = '重子工作台性能测试' if args.benchmark else '重子工作台界面测试' if args.test_desktop else '重子工作台'
bundle = dest/(name+'.app')
bid = 'studio.zhongzi.canvas' + ('.benchmark' if args.benchmark else '.uitest' if args.test_desktop else '')
with tempfile.TemporaryDirectory(dir=dest) as tmp:
    work = Path(tmp)
    app = work/(name+'.app')
    contents = app/'Contents'
    mac = contents/'MacOS'
    resources = contents/'Resources'
    mac.mkdir(parents=True)
    resources.mkdir()
    files = [str(here/'main.swift')]
    flags = []
    if args.benchmark:
        files.extend(str(here/f) for f in ['Board.swift','MetalCanvas.swift','CardArt.swift','App.swift','Tests/Performance.swift'])
        flags = ['-D','CANVAS_PERF']
    else:
        files.extend(str(here/f) for f in ['DesktopWorkspace.swift','WorkspaceSurface.swift','WorkspaceFolders.swift'])
        if args.test_desktop:
            files.append(str(here/'Tests/Desktop.swift'))
            flags = ['-D', 'DESKTOP_TEST']
    subprocess.run(['xcrun','swiftc','-O','-swift-version','5','-target',platform.machine()+'-apple-macos14.0',*flags,*files,'-o',str(mac/'Studio')],check=True)
    shutil.copyfile(here/'Canvas.metal',resources/'Canvas.metal')
    source=product/'源码'
    runpy.run_path(str(here/'界面资源.py'))['build_interface'](source/'public',resources)
    shutil.copyfile(source/'public/announcement.json',resources/'announcement.json')
    # Use the public release manifest. Never bundle the live service's database, credentials or media.
    manifest=runpy.run_path(str(product/'发布工具/打包.py'))
    for rel in [*manifest['FILES'],*['public/'+s for s in manifest['PUBLIC']],'public/support-qr.png']:
        output=resources/'Service'/rel
        output.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(source/rel,output)
    (resources/'Service'/'VERSION.json').write_text(manifest['runtime_version'](version))
    if args.runtime_dir:
        list(manifest['runtime_files'](args.runtime_dir))
        shutil.copytree(args.runtime_dir,resources/'Service'/'runtime',symlinks=True)
    icons=work/'Studio.iconset';icons.mkdir()
    for size in [16,32,128,256,512]:
        for suffix,scale in [('',1),('@2x',2)]:
            subprocess.run(['sips','-z',str(size*scale),str(size*scale),str(source/'重子工作台-标志.png'),'--out',str(icons/f'icon_{size}x{size}{suffix}.png')],check=True,stdout=subprocess.DEVNULL)
    subprocess.run(['iconutil','-c','icns',str(icons),'-o',str(resources/'Studio.icns')],check=True)
    with (contents/'Info.plist').open('wb') as f:
        plistlib.dump(dict(CFBundleIdentifier=bid,CFBundleDisplayName=name,CFBundleName=name,CFBundleExecutable='Studio',
            CFBundlePackageType='APPL',CFBundleShortVersionString=version['version'],CFBundleVersion=version['build'],CFBundleIconFile='Studio.icns',
            LSMinimumSystemVersion='14.0',NSHighResolutionCapable=True,
            NSAppTransportSecurity={'NSAllowsLocalNetworking':True},
            NSPrincipalClass='NSApplication',LSApplicationCategoryType='public.app-category.video'),f)
    subprocess.run(['codesign','--force','--sign','-',str(app)],check=True)
    subprocess.run(['codesign','--verify','--strict',str(app)],check=True)
    if bundle.exists():
        old=plistlib.loads((bundle/'Contents/Info.plist').read_bytes())
        if old.get('CFBundleIdentifier')!=bid:raise SystemExit('目标目录包含其他应用：'+str(bundle))
        previous=work/'previous.app';os.rename(bundle,previous)
        try:os.rename(app,bundle)
        except BaseException:
            os.rename(previous,bundle);raise
    else:os.rename(app,bundle)
print(bundle)
