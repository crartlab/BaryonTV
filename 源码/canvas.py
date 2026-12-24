"""Local client shared by the 重子工作台 command line and MCP tools."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import socket
import subprocess
import sys
import time
from urllib.parse import urlencode

HERE = Path(__file__).resolve().parent
if HERE.parts[-3:] == ("Contents", "Resources", "Service"):
    sys.dont_write_bytecode = True
from local_runtime import exclusive_file, windows_documents

DATA = Path(os.environ.get("ZTV_DATA", Path.home() / "Library/Application Support/重子TV"))
PORT = int(os.environ.get("ZTV_PORT", "47831"))
BASE = f"http://127.0.0.1:{PORT}"
BUNDLED = HERE / "runtime" / ("win-x64" if os.name == "nt" else platform.machine())

def service_environment():
    env = os.environ.copy()
    if os.name == "nt":
        env["ZTV_PYTHON"] = sys.executable
        env["ZTV_DOCUMENTS"] = windows_documents()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        env["PATH"] = os.pathsep.join((str(BUNDLED / "bin"), env.get("PATH", "")))
        return env
    python_bin = BUNDLED / "python/bin"
    if (python_bin / "python3").is_file():
        env.pop("PYTHONHOME", None)
        env.pop("PYTHONPATH", None)
        env["PYTHONNOUSERSITE"] = "1"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["PATH"] = os.pathsep.join((str(BUNDLED / "bin"), str(python_bin), os.defpath, env.get("PATH", "")))
    return env

def call(method, route, data=None, body_file=None, import_key=None):
    headers = {"X-Canvas-Client": "1"}
    if import_key:
        headers["Idempotency-Key"] = import_key
    body = None
    if data is not None:
        body = json.dumps(data, ensure_ascii=False).encode()
        headers["Content-Type"] = "application/json"
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=1850)
    try:
        if body_file:
            headers["Content-Length"] = str(body_file.stat().st_size)
            with body_file.open("rb") as stream:
                conn.request(method, route, stream, headers)
        else:
            conn.request(method, route, body, headers)
        response = conn.getresponse()
        result = json.load(response)
        if response.status >= 400:
            raise ValueError(result.get("error", f"HTTP {response.status}"))
        return result
    finally:
        conn.close()

def online():
    try:
        if call("GET", "/api/state").get("app") in {"重子工作台", "重子TV"}:
            return True
        raise RuntimeError("本机端口已被其他服务占用")
    except (ConnectionRefusedError, ConnectionResetError, socket.timeout):
        return False

def release_number(info):
    def parts(key):
        return tuple(int(part) for part in info.get(key, '').split('.') if part.isdecimal())
    return parts('version'), parts('build')

def installed_release():
    for file in (HERE / 'VERSION.json', HERE.parent / 'VERSION.json'):
        if file.is_file():
            return release_number(json.loads(file.read_text(encoding="utf-8")))
    return (), ()

def replace_old_service():
    own = installed_release()
    if not own[0]:
        return
    try:
        runtime = call("GET", "/api/runtime")
    except ValueError:
        runtime = {}
    if release_number(runtime) >= own:
        return
    if runtime.get("busy") or runtime.get("restarting"):
        raise RuntimeError("旧版服务正在处理任务。待任务结束后重新启动工作台以完成更新。")
    # Earlier releases cannot report pending work at the service level.
    if not runtime:
        state = call("GET", "/api/state")
        for canvas in state.get("boards", []):
            data = state if canvas["id"] == state.get("board") else call("GET", "/api/state?" + urlencode({"board": canvas["id"]}))
            if any(node.get("status") in {"submitting", "running"} for node in data.get("nodes", [])):
                raise RuntimeError("旧版服务还有视频、图像或音频在生成。待生成结束后重新启动工作台以完成更新。")
    if os.name == "nt":
        raise RuntimeError("请先关闭旧版重子工作台的服务窗口，再运行新版启动脚本。")
    def listeners():
        return subprocess.run(["/usr/sbin/lsof", "-nP", "-t", "-a", f"-iTCP:{PORT}", "-sTCP:LISTEN"],
                              capture_output=True, text=True).stdout.split()
    pids = listeners()
    if not pids:
        return
    if len(pids) != 1 or not pids[0].isdecimal():
        raise RuntimeError("无法识别本机工作台服务，请关闭旧版服务后重试。")
    pid = int(pids[0])
    command = subprocess.run(["/bin/ps", "-ww", "-p", pids[0], "-o", "args="], capture_output=True, text=True).stdout.strip()
    paths = subprocess.run(["/usr/sbin/lsof", "-a", "-p", pids[0], "-Fn"], capture_output=True, text=True).stdout.splitlines()
    if not command.endswith("/server.mjs") or "n" + str((DATA / "canvas.sqlite").resolve()) not in paths:
        raise RuntimeError("端口上的服务未使用当前工作台数据目录，请关闭占用端口的服务后重试。")
    if listeners() != pids:
        raise RuntimeError("工作台服务状态发生变化，请重新启动工作台。")
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    until = time.monotonic() + 20
    while time.monotonic() < until:
        status = subprocess.run(["/bin/ps", "-p", pids[0], "-o", "stat="], capture_output=True, text=True).stdout.strip()
        if not listeners() and (not status or status.startswith("Z")):
            return
        time.sleep(0.15)
    raise RuntimeError("旧版服务正在退出，请稍后重新启动工作台。")

def ensure_server(upgrade=False):
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
    with exclusive_file(DATA / "startup.lock"):
        if online():
            if not upgrade:
                return BASE
            replace_old_service()
            if online():
                return BASE
        env = service_environment()
        if os.name == "nt":
            bundled_node = BUNDLED / "bin/node.exe"
            node = str(bundled_node) if bundled_node.is_file() else shutil.which("node.exe")
            if not node:
                raise RuntimeError("请使用内置运行环境的 Windows 网页版，或安装 Node.js 24。")
        else:
            node = shutil.which("node", path=env["PATH"]) or "/usr/local/bin/node"
        with (DATA / "service.log").open("ab") as log:
            proc = subprocess.Popen([node, str(HERE / "server.mjs")], cwd=HERE, env=env,
                     stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=os.name != "nt",
                     creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0)
        for _ in range(100):
            if online():
                return BASE
            if proc.poll() is not None:
                break
            time.sleep(0.15)
        raise RuntimeError(f"重子工作台启动失败，请查看 {DATA / 'service.log'}")

def board_state(board=""):
    ensure_server()
    return call("GET", "/api/state?" + urlencode({"board": board, "client": "mac"}))

def new_board(title, project=None):
    ensure_server()
    if project:
        folder = Path(project).expanduser()
        if folder.is_absolute():
            if "folder" not in call("GET", "/api/projects"):
                raise ValueError("请重新启动新版工作台服务后再指定项目文件夹")
            return call("POST", "/api/boards", {"title": title, "projectFolder": str(folder)})
    return call("POST", "/api/boards", {"title": title, "project": project})

def import_asset(board, path, title="", x=None, y=None):
    ensure_server()
    file = Path(path).expanduser().resolve(strict=True)
    params = {"board": board, "name": file.name, "title": title}
    if x is not None:
        params["x"] = x
    if y is not None:
        params["y"] = y
    stamp = file.stat()
    identity = json.dumps([board, str(file), title, x, y, stamp.st_size, stamp.st_mtime_ns])
    token = hashlib.sha256(identity.encode()).hexdigest()
    return call("POST", "/api/upload?" + urlencode(params), body_file=file, import_key=token)

def add_note(board, title, text, x=None, y=None):
    ensure_server()
    return call("POST", "/api/note", dict(board=board,title=title,text=text,x=x,y=y))

def search_open_audio(query, kind="music", commercial_only=True, limit=8, sources=None, min_sec=None, max_sec=None):
    from open_audio import search_audio
    return search_audio(
        query,
        kind=kind,
        commercial_only=commercial_only,
        limit=limit,
        sources=sources,
        min_sec=min_sec,
        max_sec=max_sec,
    )

def add_open_audio(board, query="", track_id="", kind="music", count=1, commercial_only=True,
                   convert_m4a=True, title="", x=None, y=None, include_credit_note=False,
                   sources=None, min_sec=None, max_sec=None):
    ensure_server()
    payload = {
        "board": board,
        "kind": kind,
        "count": count,
        "commercial": commercial_only,
        "convertM4a": convert_m4a,
        "includeCreditNote": include_credit_note,
    }
    if query:
        payload["query"] = query
    if track_id:
        payload["trackId"] = track_id
    if title:
        payload["title"] = title
    if x is not None:
        payload["x"] = x
    if y is not None:
        payload["y"] = y
    if sources:
        payload["sources"] = sources
    if min_sec is not None:
        payload["minSec"] = min_sec
    if max_sec is not None:
        payload["maxSec"] = max_sec
    try:
        return call("POST", "/api/open-audio/add", payload)
    except ValueError as exc:
        # 兼容尚未重启的新版前 server.mjs：自动走本地 open_audio 下载 + 原生 import_asset 上传
        if "未找到" not in str(exc) and "404" not in str(exc):
            raise
    from open_audio import download_track, find_cached_track, search_audio
    targets = []
    if track_id:
        found = find_cached_track(str(track_id))
        if not found:
            raise ValueError(f"未找到缓存音频：{track_id}，请先调用 search_open_audio")
        targets = [found]
    elif query:
        res = search_audio(
            query,
            kind=kind,
            commercial_only=commercial_only,
            limit=max(count * 3, 8),
            sources=sources,
            min_sec=min_sec,
            max_sec=max_sec,
        )
        targets = (res.get("results") or [])[: max(1, min(int(count), 6))]
        if not targets:
            raise ValueError("未找到符合条件的开源音频，请尝试更换关键词")
    else:
        raise ValueError("请提供 query 或 track_id")

    added = []
    errors = []
    for item in targets:
        try:
            rec = download_track(item, convert_m4a=convert_m4a)
            t = rec["track"]
            idx = len(added)
            nx = None if x is None else x + (idx % 3) * 395
            ny = y if x is None else (y or 0) + (idx // 3) * 260
            kind_tag = "音效" if t.get("kind") == "sfx" else "配乐"
            node_title = title if (len(targets) == 1 and title) else f"{kind_tag} · {t.get('title', '开源音频')}"
            node = import_asset(board, rec["path"], title=node_title, x=nx, y=ny)
            credit_note = None
            if include_credit_note:
                credit_text = "\n".join(filter(None, [
                    f"来源：{t.get('provider_label') or t.get('source')}",
                    f"授权：{t.get('license_code')}{'（可商用）' if t.get('commercial_allowed') else '（仅非商）'}",
                    f"署名：{t.get('attribution_text', '')}",
                    f"原页：{t.get('page_url', '')}" if t.get("page_url") else "",
                ]))
                credit_note = add_note(board, f"版权署名 · {t.get('title', node_title)}", credit_text, x=node["x"] + 400, y=node["y"])
            added.append({"node": node, "creditNote": credit_note, "track": t})
        except Exception as err:
            errors.append(str(err))
    if not added:
        raise RuntimeError(errors[0] if errors else "开源音频下载失败")
    return {"added": added, "count": len(added), "errors": errors}

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="重子工作台本机画布")
    sub = parser.add_subparsers(dest="operation", required=True)
    start = sub.add_parser("start", help="启动服务并输出侧栏地址")
    start.add_argument("--open", action="store_true", help="启动后打开系统浏览器")
    sub.add_parser("state", help="查询画布和当前节点").add_argument("--board", default="")
    new = sub.add_parser("new", help="创建空白画布")
    new.add_argument("title")
    new.add_argument("--project", help="已有影视项目目录名，或项目文件夹的绝对路径")
    imp = sub.add_parser("import", help="将一个或多个文件导入指定画布")
    imp.add_argument("--board", required=True)
    imp.add_argument("files", nargs="+")
    note = sub.add_parser("note", help="添加便签")
    for key in ("board", "title", "text"):
        note.add_argument("--"+key, required=True)
    asrc = sub.add_parser("audio-search", help="搜索开源音乐或音效（支持中英文）")
    asrc.add_argument("query")
    asrc.add_argument("--kind", choices=["music", "sfx", "all"], default="music")
    asrc.add_argument("--limit", type=int, default=8)
    asrc.add_argument("--all-licenses", action="store_true")
    aadd = sub.add_parser("audio-add", help="自动搜索/下载开源音乐或音效并直接加入指定画布")
    aadd.add_argument("--board", required=True)
    aadd.add_argument("query", nargs="?", default="")
    aadd.add_argument("--track-id", default="")
    aadd.add_argument("--kind", choices=["music", "sfx", "all"], default="music")
    aadd.add_argument("--count", type=int, default=1)
    aadd.add_argument("--title", default="")
    aadd.add_argument("--no-m4a", action="store_true")
    aadd.add_argument("--credit-note", action="store_true")
    aadd.add_argument("--all-licenses", action="store_true")
    args = parser.parse_args()
    try:
        if args.operation == "import":
            for file in args.files:
                print(json.dumps(import_asset(args.board, file), ensure_ascii=False), flush=True)
        elif args.operation == "audio-search":
            res = search_open_audio(args.query, kind=args.kind, commercial_only=not args.all_licenses, limit=args.limit)
            print(json.dumps(res, ensure_ascii=False, indent=2))
        elif args.operation == "audio-add":
            res = add_open_audio(
                args.board,
                query=args.query,
                track_id=args.track_id,
                kind=args.kind,
                count=args.count,
                commercial_only=not args.all_licenses,
                convert_m4a=not args.no_m4a,
                title=args.title,
                include_credit_note=args.credit_note,
            )
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            operations = {"start": lambda: ensure_server(upgrade=True), "state": lambda: board_state(args.board),
                          "new": lambda: new_board(args.title, args.project), "note": lambda: add_note(args.board,args.title,args.text)}
            result = operations[args.operation]()
            if args.operation == "start" and args.open:
                import webbrowser
                webbrowser.open(result)
            print(result if isinstance(result,str) else json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, OSError, RuntimeError) as exc:
        parser.exit(1, str(exc)+"\n")
