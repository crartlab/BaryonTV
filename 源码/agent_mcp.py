"""重子工作台 local stdio server. All writes go through the same API as the UI."""
import sys
from pathlib import Path

# The embedded service is a signed resource. Keep local module imports read-only.
if Path(__file__).resolve().parent.parts[-3:] == ("Contents", "Resources", "Service"):
    sys.dont_write_bytecode = True

from urllib.parse import urlencode
from mcp.server.fastmcp import FastMCP
from canvas import (
    add_note,
    add_open_audio as add_open_audio_to_board,
    board_state,
    call,
    ensure_server,
    import_asset as import_file,
    new_board,
    search_open_audio as query_open_audio,
)

mcp = FastMCP("重子工作台")

@mcp.tool()
def list_boards() -> list[dict]:
    """列出本机画布。parentId 为主画布 ID，顶层为 null。"""
    return board_state()["boards"]

@mcp.tool()
def get_canvas(board: str) -> dict:
    """读取指定画布的素材、便签、坐标、节点版本与生成状态。"""
    return board_state(board)

@mcp.tool()
def set_mj_style(board: str, sref: str, sw: int = 100) -> dict:
    """设置本画布后续 MJ 生成共用的风格。sref 填数字风格码、公开 HTTPS 图片直链或 image:加本画布 MJ 输出图节点 ID。空字符串清除。sw 为 0–1000。无需上传或生成。"""
    ensure_server()
    return call("PUT", "/api/boards/"+board+"/mj-style", dict(sref=sref,sw=sw))

@mcp.tool()
def create_canvas(title: str, project: str | None = None, parent_id: str | None = None) -> dict:
    """创建画布。parent_id 指定主画布 ID，在其项目内新建子画布，仅支持两层。独立画布可传 project（绝对路径或已有项目目录名），省略时在已启用归档的工作区新建独立项目。"""
    if parent_id is not None:
        if project is not None:
            raise ValueError("子画布沿用主画布的项目目录")
        ensure_server()
        return call("POST", "/api/boards", dict(title=title, parentId=parent_id))
    return new_board(title, project)

@mcp.tool()
def import_asset(board: str, path: str, title: str = "", x: float | None = None, y: float | None = None) -> dict:
    """把这台电脑上的图片、视频或音频复制到画布。path 是绝对文件路径。"""
    return import_file(board, path, title, x, y)

@mcp.tool()
def import_assets(board: str, paths: list[str]) -> list[dict]:
    """批量导入本地素材，自动分行摆放，逐个返回结果。相同文件的原样重试会复用节点。"""
    results = []
    for path in paths:
        try:
            node = import_file(board, path)
            results.append({"path": path, "id": node["id"], "title": node["title"]})
        except (ValueError, OSError, RuntimeError) as exc:
            results.append({"path": path, "error": str(exc)})
    return results

@mcp.tool()
def create_note(board: str, title: str, text: str, x: float | None = None, y: float | None = None) -> dict:
    """添加可编辑的分镜或导演便签。"""
    return add_note(board, title, text, x, y)

@mcp.tool()
def edit_node(node_id: str, version: int, title: str | None = None, text: str | None = None,
              x: float | None = None, y: float | None = None,
              width: int | None = None, height: int | str | None = None) -> dict:
    """修改节点标题、内容、位置或文本节点尺寸。height 可设为 auto 展开全文。"""
    ensure_server()
    fields = dict(version=version, title=title, text=text, x=x, y=y, width=width, height=height)
    return call("PATCH","/api/nodes/"+node_id, {k:v for k,v in fields.items() if v is not None})

@mcp.tool()
def trim_video(node_id: str, start: float, end: float) -> dict:
    """按入点、出点秒数裁剪已导入的视频，新片段回到原画布。"""
    ensure_server()
    return call("POST","/api/nodes/"+node_id+"/trim", dict(start=start,end=end))

@mcp.tool()
def extract_audio(node_id: str) -> dict:
    """把本地视频的第一条音轨提取为 M4A 素材。重复调用可取回同一个音频节点。"""
    ensure_server()
    return call("POST", "/api/nodes/"+node_id+"/audio", {})

@mcp.tool()
def get_cinema_skills(skill_id: str = "") -> list | dict:
    """按镜头选用工作台内置的摄影技能。留空列出技能与中文写作指引，传入 ID 读取具体方法、原文和出处。只读，无需 API Key。"""
    ensure_server()
    query = "?" + urlencode({"id": skill_id}) if skill_id else ""
    return call("GET", "/api/cinema-skills" + query)

@mcp.tool()
def create_generator(board: str, title: str | None = None, text: str = "", config: dict | None = None,
                     x: float | None = None, y: float | None = None) -> dict:
    """创建未运行的生成节点，默认 wan-auto。EVA 后期声音使用 eva-seed-audio（Seed Audio 1.5），默认 omni-dubbing，环境声、动作拟音、画面配乐或综合声音，可接一张图片或最多六条音频和一条视频。完整歌曲和独立纯音乐使用 suno。人声克隆用 eva-indextts2，备选 model=mimo-v2.5-audio 仅接一条授权音色，style 为表演指导，maxSeconds=1–3600。默认 model=indextts2-v1，maxSeconds=1–120，第一条 audio 为授权音色，第二条可选音频为情绪参考。emotionMode=vector 时只接音色，另填 emotion 八维数组。GPT-6.2 Sol 纯文字用 eva-responses，图片输入用 responses。新建优先同规格低价线路。wan-auto 与 h3-auto 在 GRS AI 和 EVA 之间比较，明确指定线路请用 wan、minimax（GRS AI）或 eva-wan、eva-h3。MAGI 2.5 用 route=eva-magi，model=magi-2.5-request，固定 1080p 按次，duration 4–30 秒，默认 5 秒，audio 控制声音。首帧或首尾帧与多模态参考互斥，参考视频与音频分别累计最多 30 秒。HappyWan 默认 route=eva-happywan，model=auto 按时长和参考素材选 happywan-nv、happywan、happywan-request，4–45 秒，720p 5 秒起始，首帧可选，尾帧须配首帧。MiniMax 文字生成音乐优先 eva-music，musicMode=instrumental 或 auto，自填词用 suno。本机拼图用 route=stitch，按顺序接入 2–12 张 image，留空提示词，输出 PNG。ratio=16:9 或 9:16，layout=strip 单排或 grid3/grid4/grid6 宫格，按格数接图。fit=contain 保留整图补白，cover 居中裁切铺满宫格。ratio=auto 支持 strip、grid3、grid4、grid6 无底直拼，保留透明，不裁切。direction=horizontal 按行，vertical 按列。直拼四宫格横向上行 1、2，下行 3、4，竖向左列 1、2，右列 3、4。EVA 接口的 config.route 可选 eva-banana（gemini-nano-banana-3，默认 4K、auto。可选 1K/2K/4K/8K，thinkingLevel 为 minimal/medium/high，background 为 auto/opaque/transparent，按序接入 0–14 张参考图，每次出一张）、muse（默认 muse-video-v2-720p，16:9、5 秒。另可选 muse-video-v2-1080p。muse-video-2.0-L 支持 720p 4–30 秒，无首尾帧。两条 V2 支持 5–10 整秒及 15/20/30/40/50/60 秒，首尾帧与参考图、视频、音频互斥。muse-video-2 默认 480p，支持 5–30 秒，无首尾帧）、kling（默认 kling-4.5-preview-J，另可选 kling-4.5-preview，5 秒 480p，可选 4–45 整秒、480p 或 1080p，audio 控制声音。两线均可文生、单首帧、首尾帧或按顺序接 1–9 张 image，提示词按 @图片1、@图片2 引用。多图与首尾帧互斥，不接参考视频、音频）、midjourney（仅 midjourney-v9，mode 默认 relax，可选 fast，1K 或原生 2K，每组四张，最多 4 张参考图）、suno（musicMode 为 instrumental/auto/lyrics）、suno-extend（continueAt 为续写起点秒数，text 为续写歌词）、suno-separate（连接一段音频）。用 config={"route":"banana-upscale"} 创建 banana3高清放大节点（nano-banana-3，画幅 auto，4K），接入一张原图后运行。GRS AI 的 HappyWan 视频用 config={"route":"grs-happywan"}，图像生成用 config={"route":"banana"}，默认 nano-banana-3、4K、auto。模型及连接端口见 get_canvas 的 catalog。视频默认手动多选全部摄影指导。可用 config.cinemaSkill 指定一个或多个 get_cinema_skills 返回的技能 ID（多项用数组）、auto（按镜头匹配）或 off（沿用原词）。"""
    ensure_server()
    return call("POST","/api/generators",dict(board=board,title=title,text=text,config=config or {},x=x,y=y))

@mcp.tool()
def connect_nodes(source: str, generator: str, role: str = "", disconnect: bool = False) -> dict:
    """将素材、便签或上游生成器接入目标。role 可为 image、audio、video、prompt、firstFrame、lastFrame。Muse 图片默认作参考图，首帧需显式指定 firstFrame。可灵两条 Preview 线路省略 role 时图片按顺序作为参考图，最多 9 张。固定首帧请指定 firstFrame，后续可接 lastFrame，不能与参考图混用。"""
    ensure_server()
    return call("DELETE" if disconnect else "POST","/api/generators/"+generator+"/inputs",dict(source=source,role=role))

@mcp.tool()
def configure_generator(generator: str, version: int, config: dict, text: str,
                        inputs: list[dict] | None = None) -> dict:
    """设置接口、模型和提示词，可传有序的 {source,role} 输入列表。保存不计费。"""
    ensure_server()
    data = dict(version=version,config=config,text=text)
    if inputs is not None:
        data["inputs"] = inputs
    return call("PATCH","/api/generators/"+generator,data)

@mcp.tool()
def run_generator(generator: str, version: int, run_key: str) -> dict:
    """运行生成节点。eva-banana（Nano Banana 3）、eva-happywan、eva-magi、eva-h3、eva-wan、eva-indextts2、eva-seed-audio、eva-music、eva-responses、Muse 2、可灵 Kling 4.5、Midjourney 和 Suno 使用 EVA，speech 为本机配音。wan-auto 和 h3-auto 在已配置的 GRS AI 与 EVA 间按适用规格比价，其余远程生成使用 GRS AI。run_key 使用本次执行的 UUID，重试时沿用。返回输出节点 ID。"""
    ensure_server()
    return call("POST","/api/generators/"+generator+"/run",dict(version=version,runKey=run_key))

@mcp.tool()
def save_roughcut(board: str, version: int, clips: list[dict], ratio: str = "16:9") -> dict:
    """保存粗剪顺序。在 get_canvas 的 roughcut 读取版本。图片用 {source,duration}，视频用 {source,start,end}，省略 end 使用片尾。画幅支持 16:9、9:16、1:1。"""
    ensure_server()
    return call("PUT", "/api/boards/"+board+"/roughcut", dict(version=version, ratio=ratio, clips=clips))

@mcp.tool()
def export_roughcut(board: str, version: int) -> dict:
    """在本机将指定版本的粗剪草稿导出成画布上的 MP4。同版本重复调用复用已有结果。"""
    ensure_server()
    return call("POST", "/api/boards/"+board+"/roughcut/export", dict(version=version))

@mcp.tool()
def create_edit_desk(board: str, title: str = "剪辑台", sources: list[str] | None = None,
                     x: float | None = None, y: float | None = None) -> dict:
    """在画布新建剪辑台。按 sources 顺序接入视频和图片，音频进入音效轨。"""
    ensure_server()
    return call("POST", "/api/desks", dict(board=board,title=title,sources=sources or [],x=x,y=y))

@mcp.tool()
def save_edit_desk(desk: str, revision: int, picture: list[dict], voice: list[dict],
                   music: list[dict], ratio: str = "16:9", lanes: list[dict] | None = None,
                   linked_tracks: list[str] | None = None, master_gain: float | None = None) -> dict:
    """保存多轨时间线。额外轨道用 {id:"lane-…",kind:"picture|voice|music",clips:[…]}。自由轨用 at 指定位置，linked_tracks 中的轨道按片段顺序连续排列。两项省略时保留。start/end、fadeIn/fadeOut 和 audioIn/audioOut 单位为秒，片段 gain 和总音量 master_gain 为 0–2，1 为原音量，省略 master_gain 保留现值。"""
    ensure_server()
    data = dict(revision=revision,picture=picture,voice=voice,music=music,ratio=ratio)
    if master_gain is not None:
        data["masterGain"] = master_gain
    if lanes is not None:
        data["lanes"] = lanes
    if linked_tracks is not None:
        data["linkedTracks"] = linked_tracks
    return call("PUT", "/api/desks/"+desk, data)

@mcp.tool()
def export_edit_desk(desk: str, revision: int) -> dict:
    """在本机导出指定剪辑台版本并连到成片节点。同版本重试复用结果。"""
    ensure_server()
    return call("POST", "/api/desks/"+desk+"/export", dict(revision=revision))

@mcp.tool()
def search_open_audio(query: str, kind: str = "music", commercial_only: bool = True,
                      limit: int = 8, sources: list[str] | None = None,
                      min_sec: float | None = None, max_sec: float | None = None) -> dict:
    """检索开源背景音乐或音效（内置 Openverse/Freesound/Jamendo/Wikimedia/ccMixter/Internet Archive，免 Key 直通）。支持中英文情绪或音效描述，默认仅返回可商用（CC0/PD/CC-BY）结果。返回候选 track 的 id、标题、授权、时长与署名文本，可直接传给 add_open_audio 加入画布。"""
    return query_open_audio(
        query,
        kind=kind,
        commercial_only=commercial_only,
        limit=limit,
        sources=sources,
        min_sec=min_sec,
        max_sec=max_sec,
    )

@mcp.tool()
def add_open_audio(board: str, query: str = "", track_id: str = "", kind: str = "music",
                   count: int = 1, commercial_only: bool = True, convert_m4a: bool = True,
                   title: str = "", x: float | None = None, y: float | None = None,
                   include_credit_note: bool = False, sources: list[str] | None = None,
                   min_sec: float | None = None, max_sec: float | None = None) -> dict:
    """自动寻找、下载开源音乐或音效并直接加入重子工作台指定画布成为音频卡片（同时自动归档到项目目录）。可传 query 一步到位优选前 count 首，或传 search_open_audio 返回的 track_id 精准下载。默认转码高兼容 M4A；include_credit_note=True 时在旁边附带一张版权署名便签。"""
    return add_open_audio_to_board(
        board,
        query=query,
        track_id=track_id,
        kind=kind,
        count=count,
        commercial_only=commercial_only,
        convert_m4a=convert_m4a,
        title=title,
        x=x,
        y=y,
        include_credit_note=include_credit_note,
        sources=sources,
        min_sec=min_sec,
        max_sec=max_sec,
    )

if __name__ == "__main__":
    mcp.run()
