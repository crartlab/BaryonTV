"""重子工作台内置开源音乐与音效检索下载模块（零第三方依赖）。

内置开源站点：
- 免 Key 直通：Openverse（聚合 Freesound / Jamendo / Wikimedia）、Wikimedia Commons、ccMixter、Internet Archive
- 可选免费 Key：Freesound 官方直连（FREESOUND_API_KEY）、Jamendo 官方直连（JAMENDO_CLIENT_ID）
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import sys
from typing import Any
import urllib.parse
import urllib.request

USER_AGENT = "ZhongziWorkbenchAudio/1.0"
DATA_DIR = Path(os.environ.get("ZTV_DATA", Path.home() / "Library/Application Support/重子TV"))
CACHE_FILE = DATA_DIR / "open-audio-cache.json"
CREDITS_FILE = DATA_DIR / "open-audio-credits.json"

CN_TO_EN_DICT: list[tuple[str, str]] = [
    ("悬疑紧张", "suspense tension"),
    ("科幻氛围", "sci-fi ambient"),
    ("赛博朋克", "cyberpunk synth"),
    ("史诗宏大", "epic orchestral"),
    ("悲伤抒情", "sad piano"),
    ("温暖治愈", "warm acoustic"),
    ("科技感", "futuristic synth"),
    ("高级感", "minimal cinematic"),
    ("压迫感", "dark drone"),
    ("诡异志怪", "eerie dark"),
    ("民俗恐怖", "eerie horror"),
    ("纪录片", "documentary ambient"),
    ("宣传片", "uplifting cinematic"),
    ("预告片", "trailer cinematic"),
    ("新闻播报", "news broadcast"),
    ("热血动作", "action cinematic"),
    ("轻快活泼", "upbeat acoustic"),
    ("治愈", "calm gentle"),
    ("悬疑", "suspense"),
    ("紧张", "tension"),
    ("科幻", "sci-fi"),
    ("电影感", "cinematic"),
    ("史诗", "epic"),
    ("悲伤", "sad"),
    ("浪漫", "romantic"),
    ("温暖", "warm"),
    ("恐怖", "horror"),
    ("诡异", "eerie"),
    ("孤独", "lonely"),
    ("希望", "hopeful"),
    ("氛围", "ambient"),
    ("极简", "minimal"),
    ("暗黑", "dark"),
    ("欢快", "upbeat"),
    ("平静", "calm"),
    ("舒缓", "soft"),
    ("神秘", "mysterious"),
    ("空灵", "ethereal"),
    ("复古", "retro"),
    ("古风", "chinese flute"),
    ("国风", "chinese instrumental"),
    ("中式", "chinese"),
    ("背景音乐", "background music"),
    ("纯音乐", "instrumental"),
    ("配乐", "cinematic"),
    ("钢琴", "piano"),
    ("弦乐", "strings"),
    ("大提琴", "cello"),
    ("小提琴", "violin"),
    ("管弦乐", "orchestral"),
    ("合成器", "synth"),
    ("电子", "electronic"),
    ("吉他", "guitar"),
    ("鼓点", "drums"),
    ("低音", "bass"),
    ("钟声", "bell"),
    ("古筝", "guzheng"),
    ("笛子", "flute"),
    ("爵士", "jazz"),
    ("摇滚", "rock"),
    ("嘻哈", "hip hop"),
    ("咖啡厅", "cafe jazz"),
    ("音效", "sound"),
    ("雨夜", "rain night"),
    ("暴雨", "heavy rain"),
    ("下雨", "rain"),
    ("雨声", "rain"),
    ("雷声", "thunder"),
    ("打雷", "thunder"),
    ("风声", "wind"),
    ("大风", "strong wind"),
    ("海浪", "ocean waves"),
    ("流水", "water stream"),
    ("火焰", "fire"),
    ("燃烧", "fire crackle"),
    ("爆炸", "explosion"),
    ("枪声", "gunshot"),
    ("心跳", "heartbeat"),
    ("呼吸", "breathing"),
    ("脚步声", "footsteps"),
    ("脚步", "footsteps"),
    ("开门", "door open"),
    ("关门", "door close"),
    ("敲门", "door knock"),
    ("玻璃碎", "glass shatter"),
    ("碎裂", "shatter"),
    ("金属碰撞", "metal clang"),
    ("金属", "metal"),
    ("机械", "mechanical"),
    ("电流", "electric"),
    ("故障", "glitch"),
    ("转场", "whoosh"),
    ("扫过", "whoosh"),
    ("重击", "impact boom"),
    ("低频冲击", "sub bass boom"),
    ("警报", "alarm siren"),
    ("滴答", "clock tick"),
    ("时钟", "clock tick"),
    ("电话", "phone ring"),
    ("按键", "button click"),
    ("键盘", "keyboard typing"),
    ("快门", "camera shutter"),
    ("纸张", "paper rustle"),
    ("汽车", "car engine"),
    ("刹车", "car brake"),
    ("街道", "street ambient"),
    ("人群", "crowd"),
    ("集市", "market crowd"),
    ("咖啡机", "coffee machine"),
    ("倒水", "water pour"),
    ("鸟叫", "birds"),
    ("虫鸣", "crickets"),
    ("铃声", "bell ring"),
    ("提示音", "chime"),
    ("掌声", "applause"),
    ("笑声", "laughter"),
]


def build_ssl_context() -> ssl.SSLContext:
    for ca_path in ("/etc/ssl/cert.pem", "/private/etc/ssl/cert.pem"):
        if os.path.exists(ca_path):
            return ssl.create_default_context(cafile=ca_path)
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def build_media_headers(url: str) -> dict[str, str]:
    if "ccmixter.org" in url.lower():
        return {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Referer": "https://ccmixter.org/",
            "Accept": "*/*",
        }
    return {"User-Agent": USER_AGENT, "Accept": "*/*"}


def load_api_env() -> dict[str, str]:
    env: dict[str, str] = {}
    env_file = DATA_DIR / "open-audio.env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    for key in ("FREESOUND_API_KEY", "JAMENDO_CLIENT_ID"):
        if os.environ.get(key):
            env[key] = os.environ[key].strip()
    return env


def strip_html(raw: str | None) -> str:
    if not raw:
        return ""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", str(raw))).strip()


def normalize_license(raw_code: str, raw_url: str = "") -> tuple[str, bool, bool]:
    text = f"{raw_code} {raw_url}".lower()
    if "cc0" in text or "zero" in text or "publicdomain/zero" in text:
        return "CC0", True, False
    if "pdm" in text or "public domain" in text or "publicdomain/mark" in text or "pd-" in text or text.strip() == "pd":
        return "PD", True, False
    if "by-nc-nd" in text:
        return "CC-BY-NC-ND", False, True
    if "by-nc-sa" in text:
        return "CC-BY-NC-SA", False, True
    if "by-nc" in text or "noncommercial" in text or "non_commercial" in text:
        return "CC-BY-NC", False, True
    if "by-nd" in text:
        return "CC-BY-ND", True, True
    if "by-sa" in text:
        return "CC-BY-SA", True, True
    if "by" in text or "attribution" in text:
        return "CC-BY", True, True
    return (raw_code.upper() if raw_code else "UNKNOWN"), False, True


def translate_query(raw_query: str) -> tuple[str, list[str]]:
    text = raw_query.strip()
    if not text:
        return "", []
    if not re.search(r"[\u4e00-\u9fff]", text):
        return re.sub(r"\s+", " ", text), []
    tokens: list[str] = []
    notes: list[str] = []
    for w in re.findall(r"[A-Za-z0-9][A-Za-z0-9\-_+]*", text):
        if w.lower() not in [t.lower() for t in tokens]:
            tokens.append(w)
    remaining = text
    for cn, en in CN_TO_EN_DICT:
        if cn in remaining:
            notes.append(f"{cn}→{en}")
            remaining = remaining.replace(cn, " ")
            for w in en.split():
                if w.lower() not in [t.lower() for t in tokens]:
                    tokens.append(w)
    if not tokens:
        return text, ["保留原词"]
    return " ".join(tokens[:3]), notes


def http_get_json(url: str, params: dict[str, Any] | None = None, timeout: int = 12) -> Any:
    full_url = url
    if params:
        qs = urllib.parse.urlencode(
            {k: v for k, v in params.items() if v is not None and v != ""},
            doseq=True,
        )
        full_url = f"{url}{'&' if '?' in url else '?'}{qs}"
    req = urllib.request.Request(full_url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout, context=build_ssl_context()) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def parse_mmss(text: str | None) -> float | None:
    if not text:
        return None
    parts = str(text).strip().split(":")
    try:
        if len(parts) == 2:
            return float(int(parts[0]) * 60 + float(parts[1]))
        if len(parts) == 3:
            return float(int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2]))
        return float(text)
    except ValueError:
        return None


def guess_ext(url: str, fallback: str = "mp3") -> str:
    path = urllib.parse.urlparse(url).path.lower()
    for ext in ("mp3", "wav", "m4a", "ogg", "flac"):
        if path.endswith("." + ext):
            return ext
    return fallback


def _search_openverse(query: str, kind: str, limit: int, commercial_only: bool, min_sec: float | None, max_sec: float | None) -> list[dict[str, Any]]:
    endpoint = "https://api.openverse.org/v1/audio/"
    page_size = max(1, min(limit * 2, 20))

    def _run(q_str: str) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"q": q_str, "page_size": page_size}
        if kind == "music":
            params["category"] = "music"
        elif kind == "sfx":
            params["source"] = "freesound"
        if commercial_only:
            params["license_type"] = "commercial"
        return list((http_get_json(endpoint, params) or {}).get("results") or [])

    results = _run(query)
    words = [w for w in query.split() if w]
    if len(results) < 3 and len(words) > 2:
        seen = {r.get("id") for r in results}
        for item in _run(" ".join(words[:2])):
            if item.get("id") not in seen:
                results.append(item)
                seen.add(item.get("id"))
    if len(results) < 2 and len(words) >= 2:
        seen = {r.get("id") for r in results}
        for item in _run(words[-1]):
            if item.get("id") not in seen:
                results.append(item)
                seen.add(item.get("id"))

    out: list[dict[str, Any]] = []
    for item in results:
        url = item.get("url") or ""
        if not url:
            continue
        dur = round(float(item["duration"]) / 1000.0, 2) if item.get("duration") else None
        if min_sec is not None and dur is not None and dur < min_sec:
            continue
        if max_sec is not None and dur is not None and dur > max_sec:
            continue
        lic_code, comm_ok, attr_req = normalize_license(str(item.get("license") or ""), str(item.get("license_url") or ""))
        if commercial_only and not comm_ok:
            continue
        raw_src = str(item.get("source") or "openverse")
        label = {"freesound": "Openverse · Freesound", "jamendo": "Openverse · Jamendo", "wikimedia_audio": "Openverse · Wikimedia"}.get(raw_src, f"Openverse · {raw_src}")
        ft = str(item.get("filetype") or "").lower().strip(".")
        if ft in ("mp32", "mp31", "mpeg", ""):
            ft = guess_ext(url, "mp3")
        title = str(item.get("title") or "Untitled").strip()
        creator = str(item.get("creator") or "Unknown").strip()
        attr = str(item.get("attribution") or "").strip() or f'"{title}" by {creator} ({lic_code}) via {label}'
        item_kind = "music" if (item.get("category") == "music" or raw_src == "jamendo") else ("sfx" if (kind == "sfx" or (dur and dur < 25)) else kind)
        tags = [str(t.get("name")) for t in (item.get("tags") or []) if isinstance(t, dict) and t.get("name")][:10]
        out.append({
            "id": f"openverse:{item.get('id')}",
            "source": "openverse",
            "provider_label": label,
            "kind": item_kind if item_kind in ("music", "sfx") else "music",
            "title": title,
            "creator": creator,
            "license_code": lic_code,
            "license_url": str(item.get("license_url") or ""),
            "commercial_allowed": comm_ok,
            "attribution_required": attr_req,
            "attribution_text": attr,
            "download_url": url,
            "preview_url": url,
            "page_url": str(item.get("foreign_landing_url") or ""),
            "duration_sec": dur,
            "file_format": ft,
            "bpm": None,
            "tags": tags,
        })
        if len(out) >= limit:
            break
    return out


def _search_wikimedia(query: str, kind: str, limit: int, commercial_only: bool, min_sec: float | None, max_sec: float | None) -> list[dict[str, Any]]:
    data = http_get_json(
        "https://commons.wikimedia.org/w/api.php",
        {
            "action": "query",
            "generator": "search",
            "gsrsearch": f"filetype:audio {query}",
            "gsrnamespace": 6,
            "gsrlimit": max(6, min(limit * 2, 24)),
            "prop": "imageinfo",
            "iiprop": "url|extmetadata|mime|size",
            "format": "json",
        },
    )
    pages = sorted(((data.get("query") or {}).get("pages") or {}).values(), key=lambda p: p.get("index", 999))
    out: list[dict[str, Any]] = []
    for page in pages:
        infos = page.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = str(info.get("mime") or "").lower()
        url = str(info.get("url") or "")
        if not url or not (mime.startswith("audio/") or mime == "application/ogg"):
            continue
        ext = guess_ext(url, "ogg")
        if ext not in ("wav", "mp3", "ogg", "m4a", "flac"):
            continue
        dur = round(float(info["duration"]), 2) if info.get("duration") else None
        if min_sec is not None and dur is not None and dur < min_sec:
            continue
        if max_sec is not None and dur is not None and dur > max_sec:
            continue
        meta = info.get("extmetadata") or {}
        lic_short = strip_html((meta.get("LicenseShortName") or {}).get("value"))
        lic_url = strip_html((meta.get("LicenseUrl") or {}).get("value"))
        usage = strip_html((meta.get("UsageTerms") or {}).get("value"))
        lic_code, comm_ok, attr_req = normalize_license(f"{lic_short} {usage}", lic_url)
        if commercial_only and not comm_ok:
            continue
        creator = strip_html((meta.get("Artist") or {}).get("value")) or "Wikimedia Contributor"
        if len(creator) > 64:
            creator = creator[:61] + "..."
        title = str(page.get("title") or "Untitled").removeprefix("File:")
        title = re.sub(r"\.(wav|mp3|ogg|oga|flac|m4a)$", "", title, flags=re.I)
        page_url = str(info.get("descriptionurl") or "")
        out.append({
            "id": f"wikimedia:{page.get('pageid')}",
            "source": "wikimedia",
            "provider_label": "Wikimedia Commons",
            "kind": kind if kind in ("music", "sfx") else ("sfx" if (dur and dur < 25) else "music"),
            "title": title,
            "creator": creator,
            "license_code": lic_code,
            "license_url": lic_url,
            "commercial_allowed": comm_ok,
            "attribution_required": attr_req,
            "attribution_text": f'"{title}" by {creator}, {lic_short or lic_code}, via Wikimedia Commons ({page_url})',
            "download_url": url,
            "preview_url": url,
            "page_url": page_url,
            "duration_sec": dur,
            "file_format": ext,
            "bpm": None,
            "tags": ["wikimedia", ext],
        })
        if len(out) >= limit:
            break
    return out


def _search_ccmixter(query: str, kind: str, limit: int, commercial_only: bool, min_sec: float | None, max_sec: float | None) -> list[dict[str, Any]]:
    if kind == "sfx":
        return []
    words = [w.strip().lower() for w in query.replace(",", " ").split() if w.strip()]
    base: dict[str, Any] = {"f": "json", "limit": max(5, min(limit * 2, 20))}
    if commercial_only:
        base["lic"] = "by"
    items: list[dict[str, Any]] = []
    try:
        res = http_get_json("https://ccmixter.org/api/query", {**base, "search": " ".join(words[:2]) or query})
        if isinstance(res, list):
            items = res
    except Exception:
        pass
    if len(items) < 2 and words:
        try:
            res = http_get_json("https://ccmixter.org/api/query", {**base, "tags": words[0]})
            if isinstance(res, list):
                seen = {x.get("upload_id") for x in items}
                items.extend([x for x in res if x.get("upload_id") not in seen])
        except Exception:
            pass

    out: list[dict[str, Any]] = []
    for item in items:
        chosen = None
        for f in (item.get("files") or []):
            fmt = f.get("file_format_info") or {}
            ext = str(fmt.get("default-ext") or "").lower()
            if ext in ("mp3", "wav", "ogg", "flac") and f.get("download_url"):
                chosen = f
                if ext == "mp3":
                    break
        if not chosen:
            continue
        url = str(chosen.get("download_url") or "")
        fmt = chosen.get("file_format_info") or {}
        dur = parse_mmss(fmt.get("ps"))
        if min_sec is not None and dur is not None and dur < min_sec:
            continue
        if max_sec is not None and dur is not None and dur > max_sec:
            continue
        lic_code, comm_ok, attr_req = normalize_license(str(item.get("license_name") or ""), str(item.get("license_url") or ""))
        if commercial_only and not comm_ok:
            continue
        title = str(item.get("upload_name") or "Untitled").strip()
        creator = str(item.get("user_real_name") or item.get("user_name") or "Unknown").strip()
        page_url = str(item.get("file_page_url") or "")
        extra = item.get("upload_extra") or {}
        bpm = None
        try:
            if extra.get("bpm") and int(extra["bpm"]) > 0:
                bpm = int(extra["bpm"])
        except (TypeError, ValueError):
            pass
        tags = [t.strip() for t in str(extra.get("usertags") or "").split(",") if t.strip()][:10]
        out.append({
            "id": f"ccmixter:{item.get('upload_id')}",
            "source": "ccmixter",
            "provider_label": "ccMixter",
            "kind": "music",
            "title": title,
            "creator": creator,
            "license_code": lic_code,
            "license_url": str(item.get("license_url") or ""),
            "commercial_allowed": comm_ok,
            "attribution_required": attr_req,
            "attribution_text": f'"{title}" by {creator} ({lic_code}) — {page_url}',
            "download_url": url,
            "preview_url": url,
            "page_url": page_url,
            "duration_sec": dur,
            "file_format": str(fmt.get("default-ext") or guess_ext(url, "mp3")).lower(),
            "bpm": bpm,
            "tags": tags,
        })
        if len(out) >= limit:
            break
    return out


def _search_archive(query: str, kind: str, limit: int, commercial_only: bool, min_sec: float | None, max_sec: float | None) -> list[dict[str, Any]]:
    words = [w for w in query.replace('"', " ").split() if w]
    term_expr = " AND ".join(words[:2]) if words else query
    if kind == "sfx":
        extra = ' AND (subject:"sound effects" OR subject:sfx OR subject:foley OR title:sound)'
    else:
        extra = " AND collection:(opensource_audio OR netlabels OR audio_music)"
    data = http_get_json(
        "https://archive.org/advancedsearch.php",
        {
            "q": f"mediatype:audio AND ({term_expr}){extra}",
            "fl[]": ["identifier", "title", "creator", "licenseurl", "subject"],
            "rows": max(6, min(limit * 2, 14)),
            "output": "json",
            "sort[]": "downloads desc",
        },
    )
    raw_docs = (data.get("response") or {}).get("docs") or []
    docs = []
    for d in raw_docs:
        _, comm_ok, _ = normalize_license("", str(d.get("licenseurl") or ""))
        if commercial_only and not comm_ok:
            continue
        docs.append(d)
    docs = docs[: max(4, min(limit, 6))]
    if not docs:
        return []

    def _resolve(ident: str) -> tuple[dict[str, Any], str] | None:
        try:
            res = http_get_json(f"https://archive.org/metadata/{urllib.parse.quote(ident)}/files", timeout=8)
        except Exception:
            return None
        cands = []
        for f in (res.get("result") or []):
            low = str(f.get("name") or "").lower()
            if low.endswith(".mp3"):
                cands.append((1 if f.get("source") == "original" else 2, f, "mp3"))
            elif low.endswith(".wav"):
                cands.append((3, f, "wav"))
            elif low.endswith(".ogg"):
                cands.append((4, f, "ogg"))
        if not cands:
            return None
        cands.sort(key=lambda x: x[0])
        return cands[0][1], cands[0][2]

    with ThreadPoolExecutor(max_workers=min(4, len(docs))) as pool:
        resolved = list(pool.map(lambda d: _resolve(d["identifier"]), docs))

    out: list[dict[str, Any]] = []
    for doc, pair in zip(docs, resolved):
        if not pair:
            continue
        f, ext = pair
        ident = str(doc.get("identifier") or "")
        fname = str(f.get("name") or "")
        url = f"https://archive.org/download/{urllib.parse.quote(ident)}/{urllib.parse.quote(fname)}"
        page_url = f"https://archive.org/details/{urllib.parse.quote(ident)}"
        dur = parse_mmss(f.get("length"))
        if min_sec is not None and dur is not None and dur < min_sec:
            continue
        if max_sec is not None and dur is not None and dur > max_sec:
            continue
        lic_url = str(doc.get("licenseurl") or "")
        lic_code, comm_ok, attr_req = normalize_license("", lic_url)
        raw_c = doc.get("creator")
        creator = ", ".join(str(x) for x in raw_c[:2]) if isinstance(raw_c, list) else str(raw_c or "Archive Contributor")
        title = str(doc.get("title") or ident).strip()
        out.append({
            "id": f"archive:{ident}",
            "source": "archive",
            "provider_label": "Internet Archive",
            "kind": kind if kind in ("music", "sfx") else "music",
            "title": title,
            "creator": creator,
            "license_code": lic_code,
            "license_url": lic_url,
            "commercial_allowed": comm_ok,
            "attribution_required": attr_req,
            "attribution_text": f'"{title}" by {creator} ({lic_code}) via Internet Archive ({page_url})',
            "download_url": url,
            "preview_url": url,
            "page_url": page_url,
            "duration_sec": dur,
            "file_format": ext,
            "bpm": None,
            "tags": ["archive"],
        })
        if len(out) >= limit:
            break
    return out


def _search_freesound(query: str, kind: str, limit: int, commercial_only: bool, min_sec: float | None, max_sec: float | None, api_key: str) -> list[dict[str, Any]]:
    if not api_key:
        return []
    filters = []
    if commercial_only:
        filters.append('license:("Creative Commons 0" OR "Attribution")')
    if min_sec is not None or max_sec is not None:
        filters.append(f"duration:[{min_sec if min_sec is not None else '*'} TO {max_sec if max_sec is not None else '*'}]")
    data = http_get_json(
        "https://freesound.org/apiv2/search/text/",
        {
            "query": query,
            "page_size": max(1, min(limit, 20)),
            "fields": "id,name,username,license,duration,tags,previews,url",
            "filter": " ".join(filters) if filters else None,
            "token": api_key,
        },
    )
    out: list[dict[str, Any]] = []
    for item in (data.get("results") or []):
        previews = item.get("previews") or {}
        url = previews.get("preview-hq-mp3") or previews.get("preview-lq-mp3") or ""
        if not url:
            continue
        lic_url = str(item.get("license") or "")
        lic_code, comm_ok, attr_req = normalize_license("", lic_url)
        if commercial_only and not comm_ok:
            continue
        title = str(item.get("name") or "Untitled").strip()
        creator = str(item.get("username") or "Unknown").strip()
        page_url = str(item.get("url") or f"https://freesound.org/s/{item.get('id')}/")
        dur = round(float(item["duration"]), 2) if item.get("duration") else None
        out.append({
            "id": f"freesound:{item.get('id')}",
            "source": "freesound",
            "provider_label": "Freesound Direct",
            "kind": kind if kind in ("music", "sfx") else ("sfx" if (dur and dur < 25) else "music"),
            "title": title,
            "creator": creator,
            "license_code": lic_code,
            "license_url": lic_url,
            "commercial_allowed": comm_ok,
            "attribution_required": attr_req,
            "attribution_text": f'"{title}" by {creator} ({lic_code}) — {page_url}',
            "download_url": url,
            "preview_url": url,
            "page_url": page_url,
            "duration_sec": dur,
            "file_format": "mp3",
            "bpm": None,
            "tags": list(item.get("tags") or [])[:10],
        })
    return out


def _search_jamendo(query: str, kind: str, limit: int, commercial_only: bool, min_sec: float | None, max_sec: float | None, client_id: str) -> list[dict[str, Any]]:
    if not client_id or kind == "sfx":
        return []
    params: dict[str, Any] = {
        "client_id": client_id,
        "format": "json",
        "limit": max(1, min(limit, 20)),
        "search": query,
        "include": "licenses",
        "audioformat": "mp32",
    }
    if commercial_only:
        params["ccnc"] = "false"
    data = http_get_json("https://api.jamendo.com/v3.0/tracks/", params)
    out: list[dict[str, Any]] = []
    for item in (data.get("results") or []):
        url = str(item.get("audiodownload") or item.get("audio") or "")
        if not url:
            continue
        dur = float(item["duration"]) if item.get("duration") else None
        if min_sec is not None and dur is not None and dur < min_sec:
            continue
        if max_sec is not None and dur is not None and dur > max_sec:
            continue
        lic_url = str(item.get("license_ccurl") or "")
        lic_code, comm_ok, attr_req = normalize_license("", lic_url)
        if commercial_only and not comm_ok:
            continue
        title = str(item.get("name") or "Untitled").strip()
        creator = str(item.get("artist_name") or "Unknown").strip()
        page_url = str(item.get("shareurl") or "")
        out.append({
            "id": f"jamendo:{item.get('id')}",
            "source": "jamendo",
            "provider_label": "Jamendo Direct",
            "kind": "music",
            "title": title,
            "creator": creator,
            "license_code": lic_code,
            "license_url": lic_url,
            "commercial_allowed": comm_ok,
            "attribution_required": attr_req,
            "attribution_text": f'"{title}" by {creator} ({lic_code}) via Jamendo ({page_url})',
            "download_url": url,
            "preview_url": str(item.get("audio") or url),
            "page_url": page_url,
            "duration_sec": dur,
            "file_format": "mp3",
            "bpm": None,
            "tags": ["jamendo"],
        })
    return out


def _score(track: dict[str, Any], q_words: list[str], kind: str) -> float:
    s = 50.0
    s += {"CC0": 26.0, "PD": 24.0, "CC-BY": 16.0, "CC-BY-SA": 8.0, "CC-BY-ND": 4.0}.get(track.get("license_code", ""), -15.0)
    if track.get("commercial_allowed"):
        s += 10.0
    s += {"mp3": 12.0, "m4a": 12.0, "wav": 10.0, "flac": 6.0, "ogg": 1.0}.get((track.get("file_format") or "").lower(), 0.0)
    title_low = str(track.get("title") or "").lower()
    tags_low = " ".join(track.get("tags") or []).lower()
    for w in q_words:
        wl = w.lower()
        if len(wl) < 2:
            continue
        if wl in title_low:
            s += 9.0
        elif wl in tags_low:
            s += 5.0
    dur = track.get("duration_sec")
    if isinstance(dur, (int, float)):
        if kind == "music":
            if 25 <= dur <= 360:
                s += 10.0
            elif dur < 10:
                s -= 12.0
        elif kind == "sfx":
            if 0.5 <= dur <= 40:
                s += 10.0
            elif dur > 180:
                s -= 8.0
    if kind in ("music", "sfx") and track.get("kind") == kind:
        s += 6.0
    return round(s, 2)


def list_sources() -> list[dict[str, Any]]:
    env = load_api_env()
    return [
        {"name": "openverse", "display_name": "Openverse（聚合 Freesound / Jamendo / Wikimedia）", "requires_key": False, "configured": True, "supports_music": True, "supports_sfx": True},
        {"name": "wikimedia", "display_name": "Wikimedia Commons（维基共享资源）", "requires_key": False, "configured": True, "supports_music": True, "supports_sfx": True},
        {"name": "ccmixter", "display_name": "ccMixter（开源 CC 音乐社区）", "requires_key": False, "configured": True, "supports_music": True, "supports_sfx": False},
        {"name": "archive", "display_name": "Internet Archive（互联网档案馆）", "requires_key": False, "configured": True, "supports_music": True, "supports_sfx": True},
        {"name": "freesound", "display_name": "Freesound 官方直连", "requires_key": True, "configured": bool(env.get("FREESOUND_API_KEY")), "supports_music": True, "supports_sfx": True},
        {"name": "jamendo", "display_name": "Jamendo 官方直连", "requires_key": True, "configured": bool(env.get("JAMENDO_CLIENT_ID")), "supports_music": True, "supports_sfx": False},
    ]


def search_audio(
    query: str,
    *,
    kind: str = "music",
    commercial_only: bool = True,
    limit: int = 10,
    sources: list[str] | None = None,
    min_sec: float | None = None,
    max_sec: float | None = None,
) -> dict[str, Any]:
    translated, notes = translate_query(query)
    effective = translated or query.strip()
    env = load_api_env()

    default_sources = ["openverse", "wikimedia", "ccmixter", "archive"]
    if env.get("FREESOUND_API_KEY"):
        default_sources.append("freesound")
    if env.get("JAMENDO_CLIENT_ID"):
        default_sources.append("jamendo")
    selected = [s for s in (sources or default_sources) if s]

    per_limit = max(4, min(14, limit))
    tasks: dict[str, Any] = {}
    all_tracks: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    counts: dict[str, int] = {}

    with ThreadPoolExecutor(max_workers=max(1, len(selected))) as pool:
        for src in selected:
            if src == "openverse":
                tasks[pool.submit(_search_openverse, effective, kind, per_limit, commercial_only, min_sec, max_sec)] = src
            elif src == "wikimedia":
                tasks[pool.submit(_search_wikimedia, effective, kind, per_limit, commercial_only, min_sec, max_sec)] = src
            elif src == "ccmixter" and kind != "sfx":
                tasks[pool.submit(_search_ccmixter, effective, kind, per_limit, commercial_only, min_sec, max_sec)] = src
            elif src == "archive":
                tasks[pool.submit(_search_archive, effective, kind, per_limit, commercial_only, min_sec, max_sec)] = src
            elif src == "freesound" and env.get("FREESOUND_API_KEY"):
                tasks[pool.submit(_search_freesound, effective, kind, per_limit, commercial_only, min_sec, max_sec, env["FREESOUND_API_KEY"])] = src
            elif src == "jamendo" and env.get("JAMENDO_CLIENT_ID") and kind != "sfx":
                tasks[pool.submit(_search_jamendo, effective, kind, per_limit, commercial_only, min_sec, max_sec, env["JAMENDO_CLIENT_ID"])] = src

        for fut in as_completed(tasks):
            src = tasks[fut]
            try:
                items = fut.result()
                counts[src] = len(items)
                all_tracks.extend(items)
            except Exception as exc:
                counts[src] = 0
                errors[src] = str(exc)

    deduped: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    seen_keys: set[tuple[str, str]] = set()
    for t in all_tracks:
        ukey = str(t.get("download_url") or "").split("?")[0].lower()
        tkey = (str(t.get("title") or "").lower(), str(t.get("creator") or "").lower())
        if ukey in seen_urls or tkey in seen_keys:
            continue
        seen_urls.add(ukey)
        seen_keys.add(tkey)
        deduped.append(t)

    q_words = [w for w in effective.split() if w]
    for t in deduped:
        t["score"] = _score(t, q_words, kind)
    deduped.sort(key=lambda x: x["score"], reverse=True)
    final = deduped[:limit]

    payload = {
        "searched_at": datetime.now().isoformat(timespec="seconds"),
        "raw_query": query,
        "translated_query": effective,
        "translation_notes": notes,
        "kind": kind,
        "commercial_only": commercial_only,
        "source_counts": counts,
        "errors": errors,
        "total": len(final),
        "results": final,
    }

    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        cache: dict[str, dict[str, Any]] = {}
        if CACHE_FILE.exists():
            old = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
            if isinstance(old, dict):
                cache = old.get("by_id") or {}
        for item in final:
            cache[item["id"]] = item
        # 保留最近 200 条按 ID 查找
        if len(cache) > 200:
            keys = list(cache.keys())[-200:]
            cache = {k: cache[k] for k in keys}
        CACHE_FILE.write_text(
            json.dumps({"last": payload, "by_id": cache}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    except Exception:
        pass

    return payload


def find_cached_track(track_id: str) -> dict[str, Any] | None:
    if not CACHE_FILE.exists():
        return None
    try:
        data = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
        by_id = data.get("by_id") or {}
        if track_id in by_id:
            return by_id[track_id]
        if track_id.isdigit():
            last_res = ((data.get("last") or {}).get("results") or [])
            idx = int(track_id) - 1
            if 0 <= idx < len(last_res):
                return last_res[idx]
    except Exception:
        pass
    return None


def _safe_stem(text: str, max_len: int = 44) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", text).strip(" ._")
    cleaned = re.sub(r"\s+", "_", cleaned)
    return (cleaned or "open_audio")[:max_len].rstrip("._")


def _find_ffmpeg() -> str | None:
    for exe in (os.environ.get("FFMPEG"), shutil.which("ffmpeg"), "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"):
        if exe and os.path.exists(exe):
            return exe
    try:
        import imageio_ffmpeg  # type: ignore

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def _transcode_to_m4a(src: Path) -> Path | None:
    if src.suffix.lower() == ".m4a":
        return src
    dst = src.with_suffix(".m4a")
    # 对于 .ogg 等格式优先用 ffmpeg；其余在 macOS 上可用内置 afconvert
    ff = _find_ffmpeg()
    if ff:
        try:
            r = subprocess.run(
                [ff, "-nostdin", "-y", "-v", "error", "-i", str(src), "-vn", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(dst)],
                capture_output=True,
                timeout=60,
            )
            if r.returncode == 0 and dst.exists() and dst.stat().st_size > 1024:
                return dst
        except Exception:
            dst.unlink(missing_ok=True)
    afconvert = shutil.which("afconvert")
    if afconvert and src.suffix.lower() != ".ogg":
        try:
            r = subprocess.run(
                [afconvert, "-f", "m4af", "-d", "aac", "-b", "192000", str(src), str(dst)],
                capture_output=True,
                timeout=45,
            )
            if r.returncode == 0 and dst.exists() and dst.stat().st_size > 1024:
                return dst
        except Exception:
            dst.unlink(missing_ok=True)
    return None


def _probe_duration(path: Path) -> float | None:
    afinfo = shutil.which("afinfo")
    if afinfo:
        try:
            r = subprocess.run([afinfo, str(path)], capture_output=True, text=True, timeout=8)
            if r.returncode == 0:
                m = re.search(r"estimated duration:\s*([0-9.]+)\s*sec", r.stdout)
                if m:
                    return round(float(m.group(1)), 2)
        except Exception:
            pass
    return None


def download_track(track: dict[str, Any], *, convert_m4a: bool = True, dest_dir: Path | None = None) -> dict[str, Any]:
    """下载单条开源音频到本地缓存目录，校验并在需要时转码为工作台最兼容的 .m4a。"""
    target_dir = dest_dir or (DATA_DIR / "open-audio-downloads")
    target_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

    url = str(track.get("download_url") or track.get("preview_url") or "")
    if not url:
        raise ValueError("音频缺少下载链接")

    ext = str(track.get("file_format") or guess_ext(url, "mp3")).lower().lstrip(".")
    if ext in ("mp32", "mpeg", ""):
        ext = "mp3"
    if ext not in ("mp3", "wav", "m4a", "ogg", "flac"):
        ext = "mp3"

    short_hash = hashlib.sha1(str(track.get("id") or url).encode("utf-8")).hexdigest()[:8]
    stem = f"{_safe_stem(str(track.get('title') or 'audio'))}_{track.get('license_code', 'CC')}_{short_hash}"
    raw_path = target_dir / f"{stem}.{ext}"
    tmp_path = target_dir / f".{stem}.{ext}.part"

    if not raw_path.exists() or raw_path.stat().st_size < 512:
        req = urllib.request.Request(url, headers=build_media_headers(url))
        total = 0
        try:
            with urllib.request.urlopen(req, timeout=60, context=build_ssl_context()) as resp:
                ctype = (resp.headers.get("Content-Type") or "").lower()
                if "text/html" in ctype:
                    raise RuntimeError(f"上游返回了网页而非音频（{ctype}）")
                with tmp_path.open("wb") as fh:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        fh.write(chunk)
                        total += len(chunk)
            if total < 512:
                raise RuntimeError("下载音频为空或损坏")
            tmp_path.replace(raw_path)
        finally:
            tmp_path.unlink(missing_ok=True)

    final_path = raw_path
    # flac 不在工作台 media.mjs 白名单内，ogg 在 Safari 不播放；convert_m4a=True 或不兼容格式时统一转 m4a
    if convert_m4a or raw_path.suffix.lower() in (".flac", ".ogg"):
        converted = _transcode_to_m4a(raw_path)
        if converted and converted.exists():
            final_path = converted
        elif raw_path.suffix.lower() == ".flac":
            raise RuntimeError("FLAC 转码 M4A 失败，请换选 MP3/WAV 音频")

    dur = _probe_duration(final_path) or track.get("duration_sec")
    record = {
        "path": str(final_path),
        "filename": final_path.name,
        "format": final_path.suffix.lstrip(".").lower(),
        "size": final_path.stat().st_size,
        "duration_sec": dur,
        "track": track,
        "downloaded_at": datetime.now().isoformat(timespec="seconds"),
    }

    # 记录版权与署名台账到工作台数据目录
    try:
        history: list[dict[str, Any]] = []
        if CREDITS_FILE.exists():
            loaded = json.loads(CREDITS_FILE.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                history = loaded
        history = [h for h in history if h.get("track", {}).get("id") != track.get("id")]
        history.append(record)
        CREDITS_FILE.write_text(json.dumps(history[-200:], ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass

    return record


def main() -> int:
    parser = argparse.ArgumentParser(description="重子工作台内置开源音频桥接命令行")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("sources")

    ps = sub.add_parser("search")
    ps.add_argument("--query", required=True)
    ps.add_argument("--kind", default="music", choices=["music", "sfx", "all"])
    ps.add_argument("--commercial", default="1")
    ps.add_argument("--limit", type=int, default=10)
    ps.add_argument("--sources", default="")
    ps.add_argument("--min-sec", type=float)
    ps.add_argument("--max-sec", type=float)

    pd = sub.add_parser("download")
    pd.add_argument("--track-json", default="")
    pd.add_argument("--track-id", default="")
    pd.add_argument("--convert-m4a", default="1")

    args = parser.parse_args()
    try:
        if args.cmd == "sources":
            print(json.dumps({"sources": list_sources()}, ensure_ascii=False))
        elif args.cmd == "search":
            srcs = [s.strip() for s in args.sources.split(",") if s.strip()] if args.sources else None
            res = search_audio(
                args.query,
                kind=args.kind,
                commercial_only=args.commercial not in ("0", "false", "False"),
                limit=args.limit,
                sources=srcs,
                min_sec=args.min_sec,
                max_sec=args.max_sec,
            )
            print(json.dumps(res, ensure_ascii=False))
        elif args.cmd == "download":
            track = json.loads(args.track_json) if args.track_json else find_cached_track(args.track_id)
            if not track:
                raise ValueError("未找到目标音频信息，请重新搜索")
            rec = download_track(track, convert_m4a=args.convert_m4a not in ("0", "false", "False"))
            print(json.dumps(rec, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
