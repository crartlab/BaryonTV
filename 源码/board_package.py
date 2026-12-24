"""Pack and unpack portable 重子工作台 board packages (.ztv / ZIP)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

ALLOWED_MEDIA_EXTS = {
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif",
    ".mp4", ".mov", ".webm", ".m4v",
    ".mp3", ".wav", ".m4a", ".ogg",
}
MAX_FILES = 2000
MAX_MANIFEST_BYTES = 32 * 1024 * 1024
MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def pack(spec_path: Path, output_path: Path) -> None:
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    manifest = spec["manifest"]
    media_entries = spec.get("media", [])
    packed_media = []

    output_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=output_path.parent, prefix=".export-", suffix=".ztv")
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with ZipFile(tmp_path, "w", allowZip64=True) as zf:
            seen = set()
            for item in media_entries:
                arcname = item["file"]
                if arcname in seen:
                    continue
                src = Path(item["src"])
                if not src.is_file():
                    continue
                seen.add(arcname)
                size = src.stat().st_size
                digest = sha256_file(src)
                # Media files are already compressed; store without recompression for speed.
                zf.write(src, f"media/{arcname}", compress_type=ZIP_STORED)
                packed_media.append({"file": arcname, "size": size, "sha256": digest})
            manifest["media"] = packed_media
            info = ZipInfo("board.json")
            info.compress_type = ZIP_DEFLATED
            zf.writestr(info, json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
        os.replace(tmp_path, output_path)
    finally:
        tmp_path.unlink(missing_ok=True)
    print(json.dumps({"output": str(output_path), "mediaCount": len(packed_media)}, ensure_ascii=False))


def unpack(archive_path: Path, dest_dir: Path) -> None:
    dest_dir.mkdir(parents=True, exist_ok=True)
    media_out = dest_dir / "media"
    media_out.mkdir(exist_ok=True)
    extracted = {}
    total_bytes = 0

    with ZipFile(archive_path, "r") as zf:
        infos = zf.infolist()
        if len(infos) > MAX_FILES:
            raise ValueError("画布包内文件数量过多")
        board_info = None
        for info in infos:
            name = info.filename
            if name.startswith("/") or "\\" in name or ".." in Path(name).parts:
                raise ValueError(f"画布包路径不安全：{name}")
            if (info.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError(f"画布包不允许包含符号链接：{name}")
            if name == "board.json":
                board_info = info
        if board_info is None:
            raise ValueError("不是有效的重子工作台画布包（缺少 board.json）")
        if board_info.file_size > MAX_MANIFEST_BYTES:
            raise ValueError("画布配置文件过大")

        manifest = json.loads(zf.read(board_info).decode("utf-8"))
        if not isinstance(manifest, dict) or manifest.get("format") != "zhongzi-workbench-board":
            raise ValueError("画布包格式不受支持")
        if not isinstance(manifest.get("nodes"), list):
            raise ValueError("画布节点数据无效")

        for info in infos:
            if info.is_dir() or info.filename == "board.json":
                continue
            parts = Path(info.filename).parts
            if len(parts) != 2 or parts[0] != "media":
                continue
            fname = parts[1]
            if not fname or fname.startswith("."):
                continue
            ext = Path(fname).suffix.lower()
            if ext not in ALLOWED_MEDIA_EXTS:
                continue
            total_bytes += info.file_size
            if total_bytes > MAX_TOTAL_BYTES:
                raise ValueError("画布包解压后体积超出限制")
            target = media_out / fname
            with zf.open(info, "r") as src, target.open("wb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 1024)
            extracted[fname] = {"path": str(target), "size": target.stat().st_size}

    manifest_path = dest_dir / "board.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"manifestPath": str(manifest_path), "media": extracted}, ensure_ascii=False))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_pack = sub.add_parser("pack")
    p_pack.add_argument("spec", type=Path)
    p_pack.add_argument("output", type=Path)
    p_unpack = sub.add_parser("unpack")
    p_unpack.add_argument("archive", type=Path)
    p_unpack.add_argument("dest", type=Path)
    args = parser.parse_args()
    if args.cmd == "pack":
        pack(args.spec, args.output)
    else:
        unpack(args.archive, args.dest)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(str(exc))
