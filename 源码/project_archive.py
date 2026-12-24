"""Organize local workbench media in their production project directories."""
import argparse
from contextlib import closing
from datetime import date
from local_runtime import exclusive_file
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile
import unicodedata

DATA = Path(os.environ.get("ZTV_DATA", Path.home() / "Library/Application Support/重子TV"))
STAGES = ("01_策划", "02_剧本分镜", "03_视觉资产", "04_提示词", "05_LibTV", "06_剪辑声音", "07_发布传播", "08_重子工作台", "99_归档")
PROJECT = re.compile(r"^\d{8}_(\d{2,})([^/]+)$")
GROUPS = ("01_导入素材", "02_生成图片", "03_生成片段", "04_生成音频", "05_剪辑导出")
INDEX = Path("00_工作区总控/项目索引.md")
REGISTRY = Path("00_工作区总控/画布归属.json")


def safe_name(value):
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', ' ', unicodedata.normalize('NFC', value))
    return ' '.join(value.split()).strip('. ')[:60].rstrip('. ') or '未命名'


def child(parent, name):
    if not name or name.startswith('.') or Path(name).name != name or '/' in name or '\\' in name:
        raise ValueError(f"目录名无效 {name!r}")
    path = parent / name
    if path.is_symlink():
        raise ValueError(f"目录指向了其他位置 {path}")
    return path


def manifest_board_id(directory):
    manifest = directory / '画布.json'
    if not manifest.is_file():
        return None
    try:
        return json.loads(manifest.read_text(encoding='utf-8')).get('id')
    except (OSError, ValueError):
        return None


def external_board_dir(project, title, board_id):
    root_id = manifest_board_id(project)
    if root_id == board_id:
        return project
    if project.is_dir():
        for entry in sorted(project.iterdir()):
            if entry.is_dir() and not entry.is_symlink() and not entry.name.startswith('.'):
                if manifest_board_id(entry) == board_id:
                    return entry
    legacy_root = child(project, STAGES[-2])
    if legacy_root.is_dir():
        legacy_dir = child(legacy_root, f'{safe_name(title)}__{board_id}')
        if legacy_dir.is_dir():
            return legacy_dir
        for entry in sorted(legacy_root.iterdir()):
            if entry.is_dir() and not entry.is_symlink() and manifest_board_id(entry) == board_id:
                return entry
        return child(legacy_root, safe_name(title))
    if root_id is None and project.resolve() != (Path.home() / 'Documents').resolve():
        return project
    base = safe_name(title)
    candidate = child(project, base)
    if not candidate.exists() or manifest_board_id(candidate) == board_id:
        return candidate
    index = 2
    while True:
        candidate = child(project, f'{base} ({index})')
        if not candidate.exists() or manifest_board_id(candidate) == board_id:
            return candidate
        index += 1


def write_text(path, contents):
    if path.is_file() and path.read_text(encoding='utf-8') == contents:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.写入-', delete=False, mode='w', encoding='utf-8') as tmp:
        name = Path(tmp.name)
        try:
            tmp.write(contents)
            tmp.flush()
            os.fsync(tmp.fileno())
        except BaseException:
            name.unlink(missing_ok=True)
            raise
    try:
        os.replace(name, path)
    finally:
        name.unlink(missing_ok=True)


def write_json(path, obj):
    write_text(path, json.dumps(obj, ensure_ascii=False, indent=2) + '\n')


def register_project(root, folder, title):
    project = child(root, folder)
    project.mkdir(exist_ok=True)
    for stage in STAGES:
        child(project, stage).mkdir(exist_ok=True)
    brief = project / '项目说明.md'
    if not brief.exists():
        template = root / '90_制作系统/模板/项目说明模板.md'
        text = template.read_text(encoding='utf-8').replace('# 项目名 项目说明', '# ' + title + ' 项目说明').replace('- 项目目录：', '- 项目目录：' + folder)
        write_text(brief, text)
    index = root / INDEX
    text = index.read_text(encoding='utf-8')
    if folder not in text:
        marker = '\n## 新项目登记规则'
        if text.count(marker) != 1:
            raise ValueError('项目索引缺少新项目登记规则段')
        row = f'| {PROJECT.fullmatch(folder)[1]} | `{folder}` | 已建档 | 项目资料见项目说明。 |'
        before, after = text.split(marker)
        write_text(index, before.rstrip() + '\n' + row + '\n' + marker + after)
    return project


def next_folder(root, title, registry):
    names = [p.name for p in root.iterdir() if p.is_dir()] + [b['项目目录'] for b in registry.values()]
    number = max((int(m[1]) for name in names if (m := PROJECT.fullmatch(name))), default=0) + 1
    return f'{date.today():%Y%m%d}_{number:02d}{safe_name(title).replace(chr(96), " ")}'


def media_group(n):
    if n.get('roughcut') or n.get('extractedAudio') or (n.get('parent') and not n.get('model')):
        return GROUPS[4]
    if n.get('model') or n.get('outputNumber') or n.get('runKey'):
        return {'image':GROUPS[1], 'video':GROUPS[2], 'audio':GROUPS[3]}.get(n['kind'], GROUPS[0])
    return GROUPS[0]


def asset_path(board, relative):
    relative = Path(relative)
    if len(relative.parts) != 2 or relative.parts[0] not in GROUPS:
        raise ValueError('素材清单路径无效')
    return child(child(board, relative.parts[0]), relative.name)


def locate_media(node_id, root, registry, kind=None):
    with closing(sqlite3.connect((DATA/'canvas.sqlite').resolve().as_uri()+'?mode=ro', uri=True)) as db:
        row = db.execute('''SELECT n.body, b.id, b.title, p.project FROM nodes n
            JOIN boards b ON b.id=n.board LEFT JOIN archive_projects p ON p.board=b.id
            WHERE n.id=?''', (node_id,)).fetchone()
    if not row:
        raise ValueError('找不到素材节点')
    body, board_id, title, project = row
    n = json.loads(body)
    file = n.get('file')
    if kind and (n.get('kind') != kind or not file):
        raise ValueError('节点尚无可定位的素材文件')
    try:
        board_dir = None
        if project and Path(project).is_absolute():
            board_dir = external_board_dir(Path(project), title, board_id)
        elif root and board_id in registry:
            binding = registry[board_id]
            folder = child(root, binding['项目目录'])
            board_dir = child(child(folder, STAGES[-2]), binding['画布目录'])
        manifest = child(board_dir, '画布.json') if board_dir else None
        if manifest and manifest.is_file():
            snapshot = json.loads(manifest.read_text(encoding='utf-8'))
            if snapshot.get('id') == board_id:
                if not file:
                    return manifest
                record = snapshot.get('assets', {}).get(node_id + '/' + file)
                if record:
                    archived = asset_path(board_dir, record['path'])
                    if archived.is_file() and archived.stat().st_size == n['size']:
                        return archived
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        # An unavailable or incomplete project archive must not hide a usable local copy.
        pass
    if not file:
        raise FileNotFoundError('此节点暂无独立文件，未找到画布归档，请检查项目文件夹')
    local = child(DATA/'media', file)
    if local.is_file() and local.stat().st_size == n['size']:
        return local
    raise FileNotFoundError('找不到此素材的本地文件，请确认项目磁盘已连接')


def archive_board(root, registry, b, request, nodes, media, roughcut, mj_style=None):
    board_id, title = b
    if request and Path(request).is_absolute():
        project = Path(request)
        if not project.is_dir():
            raise FileNotFoundError(f'项目目录未挂载 {project}')
        folder = str(project)
        board = external_board_dir(project, title, board_id)
    else:
        if root is None:
            raise FileNotFoundError('工作区未挂载')
        if board_id not in registry:
            folder = request or next_folder(root, title, registry)
            if request and not child(root, folder).is_dir():
                raise ValueError(f'绑定的项目目录未找到 {folder}')
            # Persist the reservation first so a retry reuses the same project and number.
            registry[board_id] = {'项目目录':folder, '画布目录':f'{safe_name(title)}__{board_id}'}
            write_json(root / REGISTRY, registry)
        binding = registry[board_id]
        folder = binding['项目目录']
        if not PROJECT.fullmatch(folder):
            raise ValueError(f'项目目录无效 {folder}')
        project = register_project(root, folder, PROJECT.fullmatch(folder)[2])
        board = child(child(project, STAGES[-2]), binding['画布目录'])
    board.mkdir(exist_ok=True)
    for group in GROUPS:
        child(board, group).mkdir(exist_ok=True)
    manifest = board / '画布.json'
    previous = json.loads(manifest.read_text(encoding='utf-8')) if manifest.exists() else {}
    if previous and previous.get('id') != board_id:
        raise ValueError(f'画布归属冲突 {board}')
    assets = previous.get('assets', {})
    archive_media = list(media.values())
    for n in media.values():
        original = n.get('modelOriginal')
        if original:
            archive_media.append(dict(n, **original, title=n['title']+' · 模型原版'))
    for n in archive_media:
        file = n.get('file')
        if not file:
            continue
        src = child(DATA/'media', file)
        key = n['id'] + '/' + file
        record = assets.get(key)
        relative = Path(record['path']) if record else Path(media_group(n)) / (safe_name(n['title']) + '__' + file)
        target = asset_path(board, relative)
        expected = n.get('size')
        if not target.exists() or target.stat().st_size != expected:
            if not src.is_file() or src.stat().st_size != expected:
                raise ValueError(f'找不到完整的画布媒体 {file}')
            with tempfile.NamedTemporaryFile(dir=target.parent,prefix='.素材-',delete=False) as tmp:
                temp_path = Path(tmp.name)
            try:
                shutil.copyfile(src, temp_path)
                if temp_path.stat().st_size != expected:
                    raise OSError('素材复制不完整')
                os.replace(temp_path,target)
            finally:
                temp_path.unlink(missing_ok=True)
        assets[key] = dict(node=n['id'], title=n['title'], path=relative.as_posix(), bytes=expected)
    skip = {'originUrl','remote','runKey','importKey','next','progress','version'}
    snapshot = [{k:v for k,v in n.items() if k not in skip} for n in nodes]
    write_json(manifest, dict(id=board_id, title=title, project=folder, nodes=snapshot, assets=assets, roughcut=roughcut, **({'mjStyle':mj_style} if mj_style else {})))
    return len(assets)


def sync(root, registry, configured=False, board_id=None):
    with closing(sqlite3.connect((DATA/'canvas.sqlite').resolve().as_uri()+'?mode=ro',uri=True)) as db:
        db.execute('BEGIN')
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        boards = db.execute('SELECT id,title FROM boards WHERE id=?', (board_id,)).fetchall() if board_id else db.execute('SELECT id,title FROM boards ORDER BY rowid').fetchall()
        requests = dict(db.execute('SELECT board,project FROM archive_projects')) if 'archive_projects' in tables else {}
        styles = {bid:dict(sref=ref,sw=sw) for bid,ref,sw in db.execute('SELECT board,sref,sw FROM board_mj_styles')} if 'board_mj_styles' in tables else {}
        payload = []
        for b in boards:
            if not configured and not Path(requests.get(b[0], "")).is_absolute():
                continue
            nodes = [json.loads(r[0]) for r in db.execute('SELECT body FROM nodes WHERE board=? ORDER BY rowid',(b[0],))]
            saved = {}
            if 'archive_media' in tables:
                for (body,) in db.execute('SELECT body FROM archive_media WHERE board=? ORDER BY rowid',(b[0],)):
                    n = json.loads(body)
                    saved[(n['id'],n['file'])] = n
            saved.update({(n['id'],n['file']):n for n in nodes if n.get('file')})
            cut = db.execute('SELECT body,version FROM roughcuts WHERE board=?',(b[0],)).fetchone()
            payload.append((b, requests.get(b[0]), nodes, saved, dict(json.loads(cut[0]),version=cut[1]) if cut else None,styles.get(b[0])))
    failures = []
    for item in payload:
        try:
            print(item[0][1], archive_board(root, registry, *item))
        except (OSError, ValueError, KeyError) as error:
            failures.append(f'{item[0][1]}：{error}')
    if failures:
        raise ValueError('\n'.join(failures))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('command', choices=['sync','new','locate-node','locate-video','locate-image','locate-audio'])
    cli.add_argument('title', nargs='?')
    cli.add_argument('--board', help='仅同步指定画布')
    args = cli.parse_args()
    config = DATA/'project-archive.json'
    root = Path(json.loads(config.read_text(encoding='utf-8'))['workspace']) if config.is_file() else None
    available = root and (root/INDEX).is_file() and (root/REGISTRY).is_file()
    if args.command.startswith('locate-'):
        registry = json.loads((root/REGISTRY).read_text(encoding='utf-8')) if available else {}
        kind = None if args.command == 'locate-node' else args.command.split('-', 1)[1]
        print(locate_media(args.title, root, registry, kind))
        return
    with exclusive_file(DATA/'project-archive.lock'):
        registry = json.loads((root/REGISTRY).read_text(encoding='utf-8')) if available else {}
        owners = [(v['项目目录'].casefold(),v['画布目录'].casefold()) for v in registry.values()]
        if len(owners) != len(set(owners)):
            raise ValueError('两个画布绑定了相同的归档目录')
        if args.command == 'sync':
            sync(root if available else None, registry, root is not None, args.board)
        else:
            if not available:
                raise FileNotFoundError('工作区未挂载或缺少项目索引')
            if not args.title or not args.title.strip():
                cli.error('请提供项目名称')
            print(register_project(root, next_folder(root,args.title,registry), safe_name(args.title)))


if __name__ == '__main__':
    try:
        main()
    except (OSError, KeyError, ValueError, sqlite3.Error) as exc:
        sys.exit(str(exc))
