<p align="center"><img src="源码/重子工作台-标志.png" width="96" alt="BaryonTV"></p>
<h1 align="center">BaryonTV｜重子工作台</h1>
<p align="center"><strong>无限创意　自在创作</strong></p>
<p align="center">Windows · macOS · 网页版 · 本地无限画布 · 影像生成 · 多轨剪辑 · Agent 协作</p>

## 智能体自动安装与更新

复制下面的指令，交给电脑上的 **Codex** 或 **Claude Code**。新装和更新都用这一条。

```text
请从 https://github.com/crartlab/BaryonTV/releases/latest 安装或更新「BaryonTV｜重子工作台」。
先识别本机系统、芯片、已有版本及安装位置。升级时沿用已安装的类型，旧版 Mac 合辑按实际使用的桌面版和网页版分别更新。
首次安装时，Windows 10/11 x64 选 Windows 版（测试版），Apple 芯片 Mac 选 macOS 版。如果我指定用浏览器或侧栏，选网页版。系统不匹配时请停止并说明。
按该版本发布页的 SHA-256 校验安装包，按随包说明完整解压。等工作保存、生成与导出结束后再切换，保留原有项目、画布、素材、历史记录、数据目录和 API Key 配置。
启动新版，在「设置 → 本机服务」核对版本，验证画布和项目目录正常，并告诉我实际安装位置和打开方式。
```

Windows 版和 Windows 上的网页启动方式目前均为测试版。手动安装请看[下载与安装](#下载与安装)。

## 关于重子工作台

重子工作台是重子视觉工作室基于自身创作实践，为影像创作者开发的一款本地 AI 创作工具。

它以无限画布为核心，将创意构思、分镜设计、素材管理、AI 生成与多轨剪辑融入同一个创作空间。创作者可以自由连接不同模型与素材，保留同一镜头的多个版本，并排比较构图、光影与表演的细微差异，再回到时间线上审视整部作品的叙事与节奏。

我们希望通过更加开放、自由的创作方式，让技术更好地服务于创意与表达。

**重子工作台以非营利为目的开发与维护，源代码公开，非商业使用免费，禁止商用。** 详见[使用许可](LICENSE)。

第三方 API 由用户自主配置，相关费用由服务商直接收取。我们会根据模型表现、服务稳定性及使用成本，不定期调整接入平台。重子视觉工作室不为平台做商业推广，也不从 API 调用中获利。

## 下载与安装

**[v1.2.81 发布页](https://github.com/crartlab/BaryonTV/releases/tag/v1.2.81)**　·　[更新说明](docs/更新说明-v1.2.81.txt)　·　[SHA-256 校验值](docs/SHA256SUMS.txt)

本版将 Midjourney 统一为 EVA V9，默认 Relax、1K，可切换原生 2K HD。仪表盘与密钥设置保留 GRS AI 和 EVA。使用旧版 MiniMax 官方音乐或阿里云百炼 HappyWan 直连节点时，请先在「参数 → 接口」手动切换。已生成的作品和历史记录保留。

选一个版本，完整解压后按下表启动。要在浏览器或 Codex 侧栏使用，直接下载网页版即可。

| 下载 | 适用环境 | 完整解压后启动 |
| --- | --- | --- |
| [Windows 版 · 125 MiB](https://github.com/crartlab/BaryonTV/releases/download/v1.2.81/BaryonTV-1.2.81-Windows-x64.zip) | Windows 10 / 11 x64 · 测试版 | 双击 `BaryonTV.cmd`，优先使用 Edge 独立窗口 |
| [macOS 版 · 107 MiB](https://github.com/crartlab/BaryonTV/releases/download/v1.2.81/BaryonTV-1.2.81-macOS-arm64.zip) | Apple 芯片 · macOS 14 及以上 | 将「重子工作台.app」移入「应用程序」并打开 |
| [网页版 · 236 MiB](https://github.com/crartlab/BaryonTV/releases/download/v1.2.81/BaryonTV-1.2.81-Web.zip) | Apple 芯片 Mac 和 Windows x64 | Mac 双击「启动重子工作台.command」，Windows 双击 `Start-BaryonTV.cmd` |

三个包都内置 Node.js、Python、FFmpeg 和 FFprobe。网页版包含两个系统的运行环境，在本机浏览器中使用。macOS 应用使用本机签名，未经 Apple 公证。

**Windows 测试说明**　已完成路径和界面模拟及安装包校验，尚未通过 Windows 实机验证。找不到 Edge 时，Windows 版会尝试在默认浏览器打开。Windows 上的两种启动方式均通过用户环境变量配置在线模型，暂不含 macOS 钥匙串、本机配音、剪映直连及 MCP 依赖。详见 [Windows 使用说明](发布工具/Windows网页版说明.md)。

**旧版升级**　先保存工作，等生成和导出结束后退出旧版。Windows 请关闭旧服务窗口。保留原有项目文件夹、本机数据目录和密钥配置，解压到新目录后启动。刷新已打开的网页，在「设置 → 本机服务」核对版本。同一台电脑上的客户端和网页版默认共用项目数据。Mac 上若移动网页版目录，请同步更新 MCP 路径。GitHub 自动提供的 Source code 仅包含源码。

## 从第一张画布开始

1. **建项目**　网页版点「新建项目」，输入项目名会自动填好保存路径。可点「选择文件夹…」或粘贴已有文件夹的完整路径，点「默认目录」恢复自动命名。长片可以按场次新建子画布，把分镜、人物设定和剪辑分开管理。
2. **放参考**　拖入图片，双击空白处或按 N 添加文本节点，写下镜头动作。双击图片后点「查看原图」，可以按 100% 检查细节。
3. **做版本**　从素材右侧拖线到生成节点，在「参数」里选择模型、画幅和线路。检查参考图顺序和费用后，再点运行。多个输出会在右侧依次排开。
4. **剪片子**　把选中的视频、音乐和原声接入剪辑台。可以解除音画关联、吸附剪点、预览和导出 MP4，在 Mac 上也可将同一画布的不同剪辑台导入同一个剪映草稿中的不同时间线。

无需配置在线模型就能先试本地流程。拖入三张图，按住 Shift 依次选中，点「拼图」，选择三宫格并导出 PNG。

## 模型与数据

Mac 通过「设置」配置模型服务，密钥可保存在 macOS 登录钥匙串。Windows 请按使用说明设置用户环境变量。画布、项目素材和剪辑在本机管理。调用在线模型时，提示词和所需参考素材会发往所选服务商。

- 图像可用 Nano Banana 3、Midjourney 等。视频可用可灵 4.5、HappyWan、Wan 3.0、MiniMax H3 和 Muse 2 等。
- 音乐支持 Suno 和 MiniMax Music 3。文本可用 GPT-6.2 Sol 等。
- 自动比价使用版本内置价表，实际费用以服务商账单为准。若素材有平台限制，先在「参数 → 接口」指定平台。

## 和本机 Agent 协作

在 Apple 芯片 Mac 上安装好 Codex CLI 后，打开网页版解压出的「重子工作台」目录，在此处打开终端，运行一次以下命令。

```sh
codex mcp add zhongzi-tv -- "$PWD/runtime/arm64/python/bin/python3" -B -E -s "$PWD/agent_mcp.py"
```

在新对话里试试这条指令。

> 在重子工作台新建一张「夜班车」画布。把末班车进站、乘客上车、车窗倒影、街灯远去写成四个分镜，横向排列。每个分镜下方连接一个视频生成节点，先让我检查提示词，暂不提交生成。

[操作手册与接口说明](源码/README.md) · [工作台 Skill](使用技能/zhongzi-workbench/SKILL.md) · [版本更新说明](docs/更新说明-v1.2.81.txt) · [源码构建](docs/构建.md)

---

版权所有 © 2026 郑州火种文化创意有限公司　作者　疯兔

第三方组件和技能沿用各自许可，详见[第三方组件](发布工具/第三方组件.md)与[技能来源](源码/cinema-skills/sources.json)。
