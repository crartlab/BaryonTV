"""Publish a staged workbench timeline in Jianying's local multi-timeline format."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import uuid


def read_json(file):
    return json.loads(file.read_bytes())


def atomic_json(file, value):
    with tempfile.NamedTemporaryFile(dir=file.parent, prefix='.zhongzi-', delete=False) as output:
        temporary = Path(output.name)
        try:
            output.write(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode())
            output.flush()
            os.fsync(output.fileno())
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    try:
        os.replace(temporary, file)
    finally:
        temporary.unlink(missing_ok=True)


def locate(root, binding):
    name = binding['folder']
    if Path(name).name != name or name in ('', '.', '..'):
        raise ValueError('剪映草稿绑定的目录名无效')
    def matches(folder):
        file = folder/'Timelines/project.json'
        if folder.is_symlink() or not file.is_file():
            return False
        project = read_json(file)
        project_id = project.get('id')
        if project_id:
            return str(project_id).upper() == binding['id'].upper()
        # Jianying can clear the project ID on native save while retaining the main timeline.
        main = str(project.get('main_timeline_id') or '').upper()
        if main == binding.get('mainTimelineId', binding['id']).upper():
            return True
        # Older bindings only stored the project ID. Imports have a timeline UUID
        # derived from that project's UUID and the request recorded in the timeline.
        namespace = uuid.UUID(binding['id'])
        for entry in project.get('timelines', []):
            try:
                tid = uuid.UUID(entry['id'])
                marker = read_json(file.parent/entry['id']/'.zhongzi-import.json')
                if tid in (uuid.uuid5(namespace, str(uuid.UUID(marker['request']))),
                           uuid.uuid5(namespace, 'desk:'+marker['desk'])):
                    return True
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                continue
        return False
    preferred = root/name
    if matches(preferred):
        return preferred
    candidates = []
    for folder in root.iterdir():
        if folder.name.startswith('.') or folder == preferred:
            continue
        try:
            if matches(folder):
                candidates.append(folder)
        except (ValueError, OSError):
            continue
    if len(candidates) > 1:
        raise ValueError('发现多个相同 ID 的剪映草稿，请先确认草稿位置')
    return candidates[0] if candidates else None


def check_closed(folder):
    # An open editor may later write its old in-memory timeline index over ours.
    exe = Path('/usr/sbin/lsof')
    if sys.platform != 'darwin' or not exe.is_file():
        return
    handles = subprocess.run([str(exe), '-nP', '-w', '-F', 'n', '-c', 'JianyingPro'],
                             capture_output=True, timeout=12).stdout
    prefix = os.fsencode(folder) + b'/'
    if any(line.startswith(b'n' + prefix) for line in handles.splitlines()):
        raise ValueError('这个草稿正在剪映中打开。请先返回剪映首页保存编辑，再点「导入剪映」。')


def bind_paths(draft, meta, folder, timeline_id, name):
    dest = folder/'Timelines'/timeline_id/'Resources'
    for item in draft['materials']['videos'] + draft['materials']['audios']:
        item['path'] = str(dest/Path(item['path']).name)
    for group in meta['draft_materials']:
        for item in group['value']:
            item['file_Path'] = str(dest/Path(item['file_Path']).name)
    draft.update(id=timeline_id, name=name)


def add_tab(layout, timeline_id, name):
    docks = layout['dockItems']
    if not docks:
        docks.append(dict(dockIndex=0, ratio=1, timelineIds=[], timelineNames=[]))
    if not any(timeline_id in d['timelineIds'] for d in docks):
        active = layout.get('activeTimeline')
        dock = next((d for d in docks if active in d['timelineIds']), docks[0])
        dock['timelineIds'].append(timeline_id)
        dock['timelineNames'].append(name)
    layout['activeTimeline'] = timeline_id


def desk_entry(folder, entries, binding, desk_id):
    linked = binding.get('deskTimelines', {}).get(desk_id)
    active = [t for t in entries if not t.get('is_marked_delete')]
    for entry in reversed(active):
        if entry['id'] == linked:
            return entry
    # Adopt timelines created by the previous, per-click importer.
    for entry in reversed(active):
        tid = str(uuid.UUID(entry['id'])).upper()
        marker = folder/'Timelines'/tid/'.zhongzi-import.json'
        if marker.is_file() and read_json(marker).get('desk') == desk_id:
            return entry
    return None


def publish(options):
    root = Path(options['root']).resolve(strict=True)
    store = Path(options['stateDir'])
    store.mkdir(mode=0o700, parents=True, exist_ok=True)
    board = options['board']
    key = hashlib.sha256(board.encode()).hexdigest()
    state = store/(key+'.json')
    with (store/(key+'.lock')).open('a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        saved_binding = read_json(state) if state.exists() else None
        binding = saved_binding
        project_id = binding['id'] if binding else str(uuid.uuid5(uuid.NAMESPACE_URL, 'zhongzi:board:'+board)).upper()
        binding = binding or dict(board=board, id=project_id, folder=options['boardName']+' · '+project_id[:6])
        if binding['board'] != board:
            raise ValueError('剪映草稿绑定与当前画布不一致')
        folder = locate(root, binding)
        if not folder and state.exists():
            raise ValueError('找不到此画布绑定的剪映草稿「'+binding['folder']+'」。请检查剪映草稿目录及磁盘。')
        creating = folder is None
        folder = folder or root/binding['folder']
        if creating and folder.exists():
            raise ValueError('目标位置已有其他剪映草稿，请检查草稿名称')
        request = str(uuid.UUID(options['requestId']))
        desk_id = options['desk']
        namespace = uuid.UUID(project_id)
        timeline_id = str(uuid.uuid5(namespace, 'desk:'+desk_id)).upper()
        now = time.time_ns()//1000
        if creating:
            project = dict(id=project_id, main_timeline_id=timeline_id, timelines=[], version=0,
                           create_time=now, update_time=now, config=dict(color_space=-1,
                           hdr_vivid=False, mixed_track_mode_on=False, render_index_track_mode_on=False,
                           use_float_render=False))
            layout = dict(activeTimeline=timeline_id, layoutOrientation=1, dockItems=[])
        else:
            index = folder/'Timelines/project.json'
            layout_file = folder/'timeline_layout.json'
            before = index.read_bytes()
            layout_before = layout_file.read_bytes()
            project, layout = json.loads(before), json.loads(layout_before)
        binding = {**binding, 'folder': folder.name, 'mainTimelineId': project['main_timeline_id']}
        entries = project['timelines']
        if not isinstance(entries, list) or not isinstance(layout.get('dockItems'), list):
            raise ValueError('剪映草稿的时间线索引格式无法识别')
        published = desk_entry(folder, entries, binding, desk_id)
        if published:
            timeline_id = published['id']
        elif any(t['id'] == timeline_id for t in entries):
            # A timeline explicitly deleted in Jianying keeps its ID in the index.
            timeline_id = str(uuid.uuid5(namespace, request)).upper()
        name = published['name'] if published else options['title']
        result = dict(folder=str(folder), name=folder.name, timelineName=name, timelineId=timeline_id)
        dest = folder/'Timelines'/timeline_id
        binding['deskTimelines'] = {**binding.get('deskTimelines', {}), desk_id: timeline_id}
        if published and not (dest/'.zhongzi-pending').exists():
            if not (dest/'draft_info.json').is_file():
                raise ValueError('这条时间线的剪映文件缺失，请检查草稿')
            if not options.get('lookupOnly') and saved_binding != binding:
                atomic_json(state, binding)
            return {**result, 'alreadyImported': True}
        if options.get('lookupOnly'):
            return {**result, 'alreadyImported': False}
        stage = Path(options['stage'])
        marker = dict(request=request, desk=desk_id, revision=options['revision'], name=name)
        if dest.exists():
            original = read_json(dest/'.zhongzi-import.json')
            if original['desk'] != desk_id or not (dest/'.zhongzi-pending').exists():
                raise ValueError('草稿中已有同一编号的时间线，请先核对剪映草稿')
            name = result['timelineName'] = original.get('name', name)
        if not creating:
            check_closed(folder)
        draft, meta = read_json(stage/'draft_info.json'), read_json(stage/'draft_meta_info.json')
        bind_paths(draft, meta, folder, timeline_id, name)
        timeline = stage/'timeline'
        timeline.mkdir()
        (stage/'Resources').rename(timeline/'Resources')
        atomic_json(timeline/'draft_info.json', draft)
        atomic_json(timeline/'.zhongzi-import.json', marker)
        (timeline/'.zhongzi-pending').touch()
        if (stage/'draft_cover.jpg').exists():
            shutil.copyfile(stage/'draft_cover.jpg', timeline/'draft_cover.jpg')
        if not published:
            entries.append(dict(id=timeline_id, name=name, create_time=now, update_time=now, is_marked_delete=False))
            project['update_time'] = now
        add_tab(layout, timeline_id, name)
        if creating:
            first = stage/'project'
            (first/'Timelines').mkdir(parents=True)
            timeline.rename(first/'Timelines'/timeline_id)
            atomic_json(first/'Timelines/project.json', project)
            atomic_json(first/'timeline_layout.json', layout)
            atomic_json(first/'draft_info.json', draft)
            meta.update(draft_id=project_id, draft_name=folder.name, draft_root_path=str(root),draft_fold_path=str(folder))
            atomic_json(first/'draft_meta_info.json', meta)
            if (stage/'draft_cover.jpg').exists():
                (stage/'draft_cover.jpg').rename(first/'draft_cover.jpg')
            first.rename(folder)
        else:
            # Never rewrite the root draft or any previous timeline's media or edit data.
            if index.read_bytes() != before or layout_file.read_bytes() != layout_before:
                raise ValueError('剪映刚更新了此草稿，请返回剪映首页后重试')
            if not dest.exists():
                timeline.rename(dest)
            atomic_json(index, project)
            atomic_json(layout_file, layout)
        atomic_json(state, binding)
        (dest/'.zhongzi-pending').unlink(missing_ok=True)
        return {**result, 'alreadyImported': False}


if __name__ == '__main__':
    try:
        print(json.dumps(publish(json.loads(sys.argv[1])), ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
