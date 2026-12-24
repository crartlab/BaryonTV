<p align="center"><img src="源码/重子工作台-标志.png" width="96" alt="BaryonTV"></p>
<h1 align="center">BaryonTV｜重子工作台</h1>
<p align="center"><strong>无限创意　自在创作</strong></p>
<p align="center">macOS · 本地无限画布 · 影像生成 · 多轨剪辑 · Agent 协作</p>

## 智能体自动安装与更新

点击下方指令右上角的复制按钮，粘贴给 Mac 上的 **Codex** 或 **Claude Code** 执行。首次安装和以后更新都用这一条。

```text
请从 https://github.com/crartlab/BaryonTV/releases/latest
获取「BaryonTV｜重子工作台」最新正式版，自动检测本机环境和已安装版本，
未安装则自动安装，已有旧版则自动升级，校验安装包完整性，
保留全部原有项目、画布、素材、历史记录及 API Key 配置，
完成后启动工作台并验证版本及服务是否正常。
```

适用于 Apple 芯片 Mac。更新前请先保存工作，等生成和导出任务结束。

## 关于重子工作台

重子工作台是重子视觉工作室基于自身创作实践，为影像创作者开发的一款本地 AI 创作工具。

它以无限画布为核心，将创意构思、分镜设计、素材管理、AI 生成与多轨剪辑融入同一个创作空间。创作者可以自由连接不同模型与素材，保留同一镜头的多个版本，并排比较构图、光影与表演的细微差异，再回到时间线上审视整部作品的叙事与节奏。

我们希望通过更加开放、自由的创作方式，让技术更好地服务于创意与表达。

**重子工作台以非营利为目的开发与维护，源代码公开，非商业使用免费，禁止商用。** 详见[使用许可](LICENSE)。

第三方 API 由用户自主配置，相关费用由服务商直接收取。我们会根据模型表现、服务稳定性及使用成本，不定期调整接入平台。重子视觉工作室不为平台做商业推广，也不从 API 调用中获利。

## 下载与安装

[下载双端完整包 · v1.2.79](https://github.com/crartlab/BaryonTV/releases/download/v1.2.79/BaryonTV-1.2.79-macOS-All.zip)　·　[最新版本](https://github.com/crartlab/BaryonTV/releases/latest)　·　[完整更新说明](docs/更新说明-v1.2.79.txt)

在下表或 [v1.2.79 发布页](https://github.com/crartlab/BaryonTV/releases/tag/v1.2.79) 选择一个 ZIP，完整解压后打开随包的《安装与使用说明》。推荐使用搭载 Apple 芯片、运行 macOS 14 或更高版本的 Mac。

| 安装包 | 适合谁 | 启动方式 |
| --- | --- | --- |
| **[双端完整包 · 212 MiB](https://github.com/crartlab/BaryonTV/releases/download/v1.2.79/BaryonTV-1.2.79-macOS-All.zip)** | 初次体验或需要 Agent 协作 | 内含两个版本，任选一种启动 |
| [Mac 原生版 · 107 MiB](https://github.com/crartlab/BaryonTV/releases/download/v1.2.79/BaryonTV-1.2.79-Mac-arm64.zip) | 喜欢独立应用窗口 | 将「重子工作台.app」移入「应用程序」，双击打开 |
| [本机网页版 · 104 MiB](https://github.com/crartlab/BaryonTV/releases/download/v1.2.79/BaryonTV-1.2.79-Web-macOS.zip) | 习惯用浏览器或 Codex 侧栏 | 把整个文件夹放在固定位置，双击「启动重子工作台.command」 |

三个安装包都内置 Node.js、Python、FFmpeg、FFprobe 和 MCP 组件。GitHub 自动提供的 Source code 仅包含源码。Mac 应用使用本机签名，未经 Apple 公证。下载后可核对 [SHA-256 校验值](docs/SHA256SUMS.txt)。

两个版本共用同一台 Mac 的本机服务和项目数据。升级前等任务结束，保存工作，退出旧客户端。保留项目文件夹和本机数据目录，启动新版后刷新原网页，在「设置 → 本机服务」确认版本号。移动网页版目录后需同步更新 MCP 路径。

## 从第一张画布开始

1. **建项目**　点「新建项目」，选一个素材目录。长片可以按场次新建子画布，把分镜、人物设定和剪辑分开管理。
2. **放参考**　拖入图片，双击空白处或按 N 添加文本节点，写下镜头动作。双击图片后点「查看原图」，可以按 100% 检查细节。
3. **做版本**　从素材右侧拖线到生成节点，在「参数」里选择模型、画幅和线路。检查参考图顺序和费用后，再点运行。多个输出会在右侧依次排开。
4. **剪片子**　把选中的视频、音乐和原声接入剪辑台。可以解除音画关联、吸附剪点、预览和导出 MP4，也可将同一画布的不同剪辑台导入同一个剪映草稿中的不同时间线。

无需配置在线模型就能先试本地流程。拖入三张图，按住 Shift 依次选中，点「拼图」，选择三宫格并导出 PNG。

## 模型与数据

在「设置」中按需配置 GRS AI、EVA、阿里云百炼或 MiniMax。密钥可保存在 macOS 登录钥匙串。画布、项目素材和剪辑在本机管理。调用在线模型时，提示词和所需参考素材会发往所选服务商。

- 图像可用 Nano Banana 3、Midjourney 等。视频可用可灵 4.5、HappyWan、Wan 3.0、MiniMax H3 和 Muse 2 等。
- 音乐支持 Suno 和 MiniMax Music 3。文本可用 GPT-6.2 Sol 等。
- 自动比价使用版本内置价表，实际费用以服务商账单为准。若素材有平台限制，先在「参数 → 接口」指定平台。

## 和本机 Agent 协作

安装好 Codex CLI 后，在解压的「网页版」目录或网页单端包里的「重子工作台」目录打开终端，运行一次以下命令。

```sh
codex mcp add zhongzi-tv -- "$PWD/runtime/arm64/python/bin/python3" -B -E -s "$PWD/agent_mcp.py"
```

在新对话里试试这条指令。

> 在重子工作台新建一张「夜班车」画布。把末班车进站、乘客上车、车窗倒影、街灯远去写成四个分镜，横向排列。每个分镜下方连接一个视频生成节点，先让我检查提示词，暂不提交生成。

[操作手册与接口说明](源码/README.md) · [工作台 Skill](使用技能/zhongzi-workbench/SKILL.md) · [版本更新说明](docs/更新说明-v1.2.79.txt) · [源码构建](docs/构建.md)

---

版权所有 © 2026 郑州火种文化创意有限公司　作者　疯兔

第三方组件和技能沿用各自许可，详见[第三方组件](发布工具/第三方组件.md)与[技能来源](源码/cinema-skills/sources.json)。
