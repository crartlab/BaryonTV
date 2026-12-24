---
name: zhongzi-workbench
description: 在本机重子工作台创建画布、导入影视素材、运行生成节点并核对归档。用户说「香蕉高清放大」时，用画布里的 GRS AI Nano Banana 3（auto，4K）保真修复指定图片。
---

# 重子工作台

通过本机 MCP 服务 `zhongzi-tv` 操作工作台。用 `list_boards` 找画布，用 `get_canvas` 核对 ID、名称、节点与状态。默认侧栏入口为 `http://127.0.0.1:47831/`。

## 项目与画布

- 在启用项目归档的总编工作区，先读 `00_工作区总控/项目索引.md` 和 `画布归属.json`。用画布 ID 确认归属。同一作品的不同版本可使用同一项目下的独立画布。
- 用户指定主画布时，用 list_boards 核对其 parentId 为空，再用 create_canvas(title, parent_id=主画布ID) 新建子画布，自动沿用项目目录。最多两层。移入已有画布只改列表分组，不改文件归属。
- 在已有项目开新版本，调用 `create_canvas(title, project)`，其中 `project` 是索引中的完整项目目录名。旧版 MCP 可在源码目录运行 `python3 canvas.py new '画布名' --project '项目目录名'`。
- 全新作品可直接创建画布，归档服务会建独立项目并登记。只需先建制作目录时，运行 `python3 project_archive.py new '作品名'`，以后建画布时选择这个目录。

## 素材与交付

### 内置摄影指导

撰写视频提示词前，用 `get_cinema_skills()` 选最贴合本镜的一到两项，再用 `get_cinema_skills(skill_id)` 读取所选方法。将方法落实到新的镜头正文，例如舞蹈写清支撑脚、重心转移和结束姿态，正反打写清人物画面左右、对谁说话和两支机位与轴线的关系。产品镜头描述实际材质和反射；有参考素材时逐一说明用途。保留用户的台词、声音约束、场景与切点。上游方法仅供写作，生成继续用用户在工作台选定的模型。

新视频节点省略 `config.cinemaSkill` 时，默认为包含所有内置摄影指导 ID 的数组（手动多选，当前 12 项全选）。`auto` 按场景匹配，`[]` 保留手动全不选。可指定一个技能 ID，或使用 ID 数组手动多选，例如 `["camera-framing","camera-lighting"]`。勾选项按选择顺序合并；原词模式使用 `off`。节点「提示词 → 摄影指导」可在提交前预览合并连入便签、画布规则及摄影补充后的正文。已有节点保留已存选择，无此字段的旧节点沿用原词。接口原文与许可随工作台附在 `cinema-skills/`。

### 本机拼图

用 `create_generator` 创建 `route=stitch` 节点。按顺序接入 2–12 张已就绪的图片，角色为 `image`，`text` 为空。`run_generator` 在本机输出 PNG。按用户要求选择参数。

- 横版或竖版固定成图使用 `ratio=16:9` 或 `9:16`。`layout=strip` 为单排，`grid3`、`grid4`、`grid6` 分别接 3、4、6 张，按行排列。三张竖图拼横版用 `{"route":"stitch","ratio":"16:9","layout":"grid3","direction":"horizontal"}`。四宫格固定 2 列 2 行。六宫格 `horizontal` 为 3 列 2 行，`vertical` 为 2 列 3 行。`fit=contain` 默认完整显示补白，`cover` 居中裁切铺满宫格。
- 原图直拼用 `ratio=auto`，可选 `strip` 单排、`grid3`、`grid4`、`grid6`。按行填图选 `horizontal`，按列填图选 `vertical`。例如 `{"route":"stitch","ratio":"auto","layout":"grid4","direction":"vertical"}` 左列是 1、2，右列是 3、4。六宫格横向三列两行，竖向两列三行。等比适配，不裁切、不补底，保留透明度。二次拼接优先连接指定的上一次输出图片 ID，原图内已有白边会保留。
- 不指定参数时沿用 16:9 横拼补白。核对输出顺序、画幅和图像后，用输出图片 ID 接 `firstFrame`。视频另行确认。

### 低价默认线路

新建同类节点优先低价，用户指定的供应商和现有节点保持不变。HappyWan 用 `route=eva-happywan`、`model=auto`，4–45 秒，按是否带视频参考与时长自动比较 NV、标准与按条。Wan 3.0 用 `wan-auto`，MiniMax H3 用 `h3-auto`，可比较已配置的 GRS AI 和 EVA。在输出记录核实实际使用的接口。MiniMax 文字生成音乐用 `eva-music`，自填歌词用 `music`。GPT-6.2 Sol 纯文字用 `eva-responses`。使用前核对所选平台，提交失败不能换线重复下单。

### EVA Muse 2 视频

- 用 `create_generator` 和 `config={"route":"muse"}` 创建未运行节点。默认 [muse-video-v2-720p](https://www.eveapis.com/pricing/muse-video-v2-720p)，16:9、5 秒，参考价 ¥0.30。4–30 整秒无首尾帧可选 `muse-video-2.0-L`。另可选 `muse-video-v2-1080p`，分辨率须匹配型号。两条 V2 仅支持 5–10 整秒、15、20、30、40、50、60 秒。无 45 秒档，勿擅自加长。
- V2 允许 `firstFrame` 和可选 `lastFrame`，不可混入其他参考素材。多素材模式用 `image` 最多 20 张、`video` 和 `audio` 各最多 5 段。按各类型接入顺序写 @图片1、@视频1、@音频1。
- 第一条 `muse-video-2` 支持 5–30 整秒、480p / 720p / 1080p，默认 480p。无首尾帧，素材合计最多 10 个，单文件上限 30 MB。仅获生成授权后运行，已有任务号只查进度和下载。

### EVA 可灵 Kling 4.5 三条线路

- 用 `create_generator` 创建未运行节点，`config={"route":"kling"}` 默认特价 A、480p、5 秒。要单独控制音频时选 Preview，`config={"route":"kling","model":"kling-4.5-preview","resolution":"480p","duration":5,"ratio":"16:9","audio":true}`。时长 4–45 秒，画幅支持 16:9、9:16、1:1、4:3、3:4、21:9。480p 为样片，1080p 为独立新生成的正片。
- Preview 可只连一张图到 `firstFrame`，可选第二张图连 `lastFrame`。不要连普通参考图、视频或音频。首帧已接、正文和便签留空时自动补入默认轻微运动，也可直接写动作覆盖。文生视频须有正文或提示词便签。按实际画布预览核对。
- [线路 L](https://www.eveapis.com/pricing/kling-4-5-second-line-l) 使用 `config.model="kling-4-5-second-line-l"`，可纯文字或接两张不同的图片，`firstFrame`、`lastFrame` 各一张。限定 16:9 或 9:16，4–45 秒，480p 或 1080p，省略 `audio`。三线都不接普通参考图（`max_images=0`），不得将角色图自动当尾帧。未经用户指定不要自动换线。
- [特价线路 A](https://www.eveapis.com/pricing/kling-4.5-preview-A) 使用 `config.model="kling-4.5-preview-A"`。3–45 整秒，新建默认 5 秒、480p，可选 1080p。可文生、单首帧、单尾帧或首尾帧，单尾帧用 `lastFrame`。每帧一张 JPEG 或 PNG，每张不超过 30 MiB。带图自动适配画幅，省略 `audio` 和 `draft`。
- 设置中检查 EVA 权限只读。仅在用户要求生成时运行，图片届时经 EVA 分片上传。沿用同一次提交的 run key，已取得任务编号时只查进度和结果。[官方文档](https://www.eveapis.com/docs/published/kling-4-5-preview-video-api)

### EVA Nano Banana 3

用户点名 EVA 时用 `{"route":"eva-banana","model":"gemini-nano-banana-3","ratio":"auto","resolution":"4K"}`。可选 1K、2K、4K、8K，`thinkingLevel` 可选 minimal、medium、high，`background` 可选 auto、opaque、transparent。每次一张，文字必填，可连便签。按顺序接 0–14 张参考图，PNG、JPG 或 WebP，单张不超过 20 MiB。只在明确要求生成后运行。已有任务号时查原任务，不自动换平台。未指定渠道时普通香蕉 3 和高清放大沿用 GRS AI。

### EVA 图像和音乐

先核对本机 `eva` 状态，在工作台设置中检查 EVA 的模型权限。只在用户要求生成时提交计费任务。优先复用已有任务编号，恢复进度时不要重复提交。请勿把密钥或临时下载地址写入作品、提示词或说明。

- 统一的 **Midjourney** 生成器有三条线路。新节点默认 midjourney-v9-X、1K，一组四张，最多 5 张普通参考图，不能续作。已有画布风格时优先独立 V9。手动选择独立 V9 时传 `config={"route":"midjourney","model":"midjourney-v9","ratio":"16:9","resolution":"1K"}`。支持 1K、2K、4K，最多 5 张图，风格化、变化度和种子可选。续作连接单张独立 V9 原始输出并设 `mjAction=upsample` 或 `variation`。
- 官方 8.2 传 `config={"route":"midjourney","model":"midjourney-v8.2-jm","ratio":"16:9","resolution":"1K"}`。支持 1K、2K，最多 20 张图，每组预扣 4 张。按实际返回的张数与像素核账。不套用 V9 风格、种子和续作参数。
- 三线仅在运行时按连线顺序上传到 EVA 临时图床。保存不上传。不要填写旧的 speed、SD/HD 或 --v、--niji 等提示词命令。旧配方先显式选线后保存。已有原单只查原号，不自动切线补单。历史图片保持原归属。
- 音乐用 `config={"route":"suno","musicMode":"instrumental"}`，`auto` 自动作词，`lyrics` 模式在 `config.lyrics` 填歌词、正文写曲风。续写用 `route=suno-extend` 和 `continueAt` 秒数，正文填续写歌词。分离用 `route=suno-separate`，不填提示词。两者都连接用户选中的一段音频。运行时本地音频会上传至 EVA。
- 一次请求可能产出多张图或多首歌。按 `parent` 核对所有输出，点选版本时连接对应输出卡，勿直接连接上游生成器。

### Midjourney 风格参考

EVA 返回 `requires_review: true` 时，工作台保留原任务号并暂停查询，节点显示「EVA 待核实」。双击输出查看任务号。不要重复提交或继续自动轮询。只有 99% 进度而没有该标记的任务仍按原编号查询。

悬停本画布的 MJ 原生输出，点击调色盘，或在图片详情选「设为本画布 MJ 风格参考」。独立 V9 的生成节点默认跟随本画布，官方 8.2 仅接普通参考图，已完成的图片保留。再次点击调色盘可取消。在「参数 → 风格参考」可选另一张输出图、数字风格码、公开 HTTPS 图片直链或「本节点关闭」，权重 0–1000，默认 100。点「设为画布默认」可更新整张画布。

数字码来自已有样式或生成参数。使用过数字码的结果可在详情中复制。普通图片直接用图作参考，风格不保证人物身份。每次提交从 EVA 原任务按输出序号取链接，链接只随本次请求使用。原任务到期、原图删除或 .ztv 跨机导入后，重新选择可用的源图或风格码。普通参考图仍单独连接。U/V 和放大按原任务执行。

Agent 使用 set_mj_style(board, sref, sw=100)，sref 为数字码字符串、公开 HTTPS 图片直链或 image: 加输出图片的节点 ID。传空字符串清除画布默认。单个生成器可用 config.sref 与 config.sw 覆盖，sref=off 关闭，省略跟随。用 get_canvas 读取 mjStyle。用户选定后才设置，测试用单节点覆盖，不擅改整张画布。设置不触发计费。

### HappyWan 镜头与提示词

使用 GRS AI 账户时，HappyWan 视频节点配置为 `{"route":"grs-happywan","model":"happywan"}`，图像节点可用 `{"route":"banana","model":"nano-banana-3"}`。Nano Banana 3 支持 1K、2K、4K；拆层和透明底写在提示词里。

在重子工作台用阿里云 HappyWan 时，通过 `create_generator` 选择 `config={"route":"happywan"}`。标准版和 Prime 沿用同一套提示词。先确定要新拍、编辑原片还是接着原片拍。[官方提示词指南](https://www.happywan.cn/.well-known/agent-skills/happywan-pe/SKILL.md) · [百炼 API 参数与示例](https://help.aliyun.com/zh/model-studio/happywan-video-generation-api-reference)

- **选择输入。** 需要模型自由设计开场时，直接写文生视频提示词。只需继承角色、商品或场景时，连到普通参考端口。需要精确接上某一帧时，用首帧、尾帧或首尾帧模式。首尾帧与普通参考图、视频、音频互斥。
- **逐项说明用途。** 按当前节点输入连线顺序，图片、视频、音频分别从 1 编号。百炼正文可写“图1定人物外观，图2定柜台布局；成片开头沿用视频1第3至5秒的推镜”。清楚区分源素材时间和成片时间。音频要说明是借音色说新台词，还是直接播放某段原声并对口型。连线重排后重新核对编号。
- **按镜头复杂度写正文。** 单镜直接写主体、动作、机位和落点。复杂段落先给出事件和素材分工，再按镜头描述动作如何接续。正反打写清对话轴、两人画面左右和各自看向哪侧，反应镜头承接上一镜动作。用户指定切点或声画同步时再标镜内时段。总时长、画幅、分辨率和声音开关填入节点参数。
- **执行本工作台的声音约定。** 每条视频提示词第一行固定为“视频画面中禁止出现文字字幕、烧录字幕、禁止背景配乐、背景音乐”。需要对白或现场声时开启同步声音，写明谁何时开口或哪个动作触发音效。原台词按指定语言完整写一次，表演提示放在引号外。普通中文对白可按每秒约 4.5 个发声字初估，为呼吸、停顿及反应另留时间。完全静音时关闭同步声音。
- **修改和续写。** 编辑时接入原视频，按原片的秒数、镜号或可辨认动作定位，指出要改的对象和应保留的表演、画面或原声；节点使用自适应画幅和跟随原片时长。若用户要求改提示词重新生成，使用生成模式，从原始参考另出一条。延长模式接入参考视频，说明向前或向后、交接处的动作与声音。单向延长填新增段时长，双向延长填含原片的总时长。
- **提交前核对。** 新生成片可选 2–45 秒。全能参考最多 50 张图、10 段视频和 10 段音频；参考视频和参考音频各自累计最多 45 秒。复查素材指代、画幅、人物视线、对白能否说完，以及最后一拍是否适合剪接。

### 香蕉高清放大

- 用户用这个口令指定图片时，打开重子工作台，复用这些图片所属的画布；只有本地文件时，打开或建立该项目的高清修复画布。同一批图片排在同一张画布，各自保留原图。一个原图只连一个生成器的 `image` 端口，原图、生成器和该图的 4K 输出顺次排开。
- 用 `create_generator` 和 `config={"route":"banana-upscale"}` 创建「banana3高清放大」节点，连接单张原图后运行。亦可在画布双击菜单、图片快捷操作或从图片拖线建立。节点固定使用 GRS AI `nano-banana-3`、画幅 `auto`、4K 和以下提示词。直接提交原图，不预先补边或裁切。续跑同一次请求复用其 run key。
- 核对输出的实际像素和原图的轮廓、留白与颜色。节点交付等比长边 4096 的保真图，输出详情可下载模型原版。

> 仅对输入原图做保真 4K 高清放大与轻度画质修复。将原图视为唯一的像素和构图基准，等比例完整保留四边、留白、主体数量与位置、轮廓、姿态、透视和遮挡关系。锁定原有色相、明暗、光源、反射和景深，保留原有文字、标志和图案的准确形状。仅在已有信息支持的地方改善边缘采样，轻微抑制压缩块、色带和锯齿，保留自然颗粒、细纹与渐变。模糊或缺失处保持原貌。禁止补画、增删元素、重新设计、裁切、扩图、换色、美颜、锐化光晕或添加文字水印。输出同画幅的单张高清图。

### 常用素材操作

- 悬停任一已就绪的图像节点，点「在文件夹中显示图像」可在 Finder 选中该图。优先定位项目归档，归档未就绪时定位工作台本地文件。
- 用 `import_assets` 把素材导入指定画布。接线后复核实际角色、参考顺序、模型和输出格式。运行获准的生成节点时给这次提交分配唯一的 run key，重试同一提交时沿用它。
- 需要背景音乐或音效时，直接调用内置的开源音频 MCP 工具，无需启动额外服务：
  - `search_open_audio(query, kind="music"|"sfx", commercial_only=True, limit=8)`：免 Key 并发检索 Openverse（Freesound / Jamendo / Wikimedia）、Wikimedia Commons、ccMixter、Internet Archive（配好可选 Key 时自动启用 Freesound / Jamendo 直连），支持中文情绪与音效描述，默认过滤仅可商用（CC0 / PD / CC-BY）。
  - `add_open_audio(board, query=..., track_id=..., kind="music"|"sfx", count=1, convert_m4a=True, include_credit_note=False)`：自动优选或按 `track_id` 下载、校验并转码为高兼容 M4A，直接加入目标画布成为音频卡片（同时自动归档到项目目录；卡片正文保留授权与片尾署名文本，可按需附带独立署名便签）。
- 视频、图片和配音结果使用「上游名 · 输出 N」。要固定某个版本时连接该输出节点。剪辑导出和原生生成片段各自归档。
- 总编作品进入 `08_重子工作台/<画布目录>/画布.json`；自定义目录和默认目录的项目直接读项目文件夹（或同项目下以画布名命名的子文件夹）里的 `画布.json`，按节点 ID 从 `assets` 查找本地文件。画布目录内按导入、生成图片、生成片段、生成音频和剪辑导出分类。节点标题可变，匹配时使用 ID。
- 服务会自动补归档。若外置盘离线，在磁盘恢复后复核；需要立即交付时可从源码目录运行 `python3 project_archive.py sync`，确认目标文件可读。发布软件使用产品目录中的打包工具。
- 需要把画布交给其他设备或其他用户时，用顶栏「导出画布」生成 `.ztv` 包（含节点、素材、连线和提示词），对方用「导入画布」打开。HTTP 接口为 `GET /api/boards/{id}/export` 与 `POST /api/boards/import`。
