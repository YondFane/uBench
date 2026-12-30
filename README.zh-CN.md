<p align="center">
  <img src="site/icon.svg" width="64" height="64" alt="uBench" />
</p>

# uBench

uBench 是面向 Windows 与 macOS 的开发者工作台。按项目组织终端和编程 Agent，搜索代码、审阅 Git 变更，并在同一工作区查看 Java、Python 和前端任务的运行状态。

已有安装可通过**设置 → 软件更新**升级。

**[下载 uBench](https://yondfane.github.io/uBench/?lang=zh-CN#download)** ·
[探索官网](https://yondfane.github.io/uBench/?lang=zh-CN) · [English](README.md) ·
[功能指南](docs/features.zh-CN.md)

![uBench 工作区显示 Git Worktree、代码编辑器和未提交文件](site/media/workspace.png)

_Linux 上的 uBench 桌面应用，使用 Harbor API 演示项目。_

[下载](#下载) · [快速开始](#快速开始) · [工作流](#可以做什么) · [命令安装](#一行命令安装) ·
[开发](#开发) · [许可与反馈](#许可与反馈)

## 下载

| 你的设备            | 安装包                                                                         |
| ------------------- | ------------------------------------------------------------------------------ |
| Windows x64         | [Windows · .exe](https://yondfane.github.io/uBench/?lang=zh-CN#download)       |
| macOS Apple Silicon | [Apple Silicon · .dmg](https://yondfane.github.io/uBench/?lang=zh-CN#download) |
| macOS Intel         | [Intel · .dmg](https://yondfane.github.io/uBench/?lang=zh-CN#download)         |

官网会查找最新稳定版中匹配的安装包，也可以在
[GitHub Releases](https://github.com/YondFane/uBench/releases/latest)
手动选择。桌面安装包无需 Node.js 或 Rust；下载需要访问 GitHub。

macOS 安装包未经 Apple 公证，首次启动可能需要在**系统设置 → 隐私与安全**中批准。Windows 按安装向导提示操作。

安装包和应用内更新由公开的 `YondFane/uBench` 仓库提供，无需 GitHub 账号。

如果更新后程序坞中的图标仍是红色，可[重新固定更新后的应用](docs/features.zh-CN.md#稳定版本)。

## 快速开始

1. **添加项目**。打开 uBench，选择**添加项目**并选取本地文件夹。已有 Git
   Worktree 会显示在所属项目下。
2. **打开会话**。启动终端，或在**设置 → Agent**中启用已安装的 Agent
   CLI。右击会话，选择**与……分组**，即可分屏工作。各 Agent CLI 使用自己的登录认证。
3. **运行与检查**。点击底栏的**项目运行**，选择 Java、Python 或前端。在编辑器下方查看日志，从右侧
   **Git** 检查代码变更。

4. **切换工作台**。点击顶栏左侧的
   **AI 工作台**星光图标，再点击原位的终端图标即可回到终端或编辑器，草稿会保留。也可在 Windows 按 Alt+A、在 macOS 按 Option+A 来回切换。按 Ctrl+K 或 Command+K 打开**搜索功能或文件**，留空即可查看所有工具。

在**设置 → 开发工具 → 代码导航**中按需安装 JDT
LS 或 Pyright。打开 Java 或 Python 文件，确认信任该本地项目后，点击**信任项目并启用**。下次打开该项目中支持的文件时会自动启动导航。点击用法结果跳转时，编辑器下方的面板会继续显示。[代码导航指南](docs/features.zh-CN.md#java-与-python-代码导航)

退出应用会分离窗口，本地会话仍继续运行。再次打开即可重新连接；**关闭会话**才会终止所选进程。

悬停在项目或 Worktree 标题上可查看完整路径，右键单击可复制路径。主工具栏延伸到窗口右边缘，高度与左右图标栏宽度均为 42 像素。从左侧工具栏打开 Agent 管理，点击右上角齿轮打开设置。

两个工作台左侧的项目名默认使用 12 px 字号，选中项稍微加粗。要调整开发工作台的项目名和 Worktree 名称大小，可在**设置 → 外观 → 字体与布局**中修改**界面字号**。

在**设置 → 外观 → 工具栏样式**中，可将左右工具栏和底栏切换为「图标 + 文字」或「纯图标」。两种样式均保留底栏的 CPU 使用率、内存已用量和磁盘可用空间。

拖动顶栏下方的分隔线可调整左侧列表宽度，工作区按钮和项目标题保持原位。左侧图标栏在「SSH 连接」上方用细横线标出工具组。

从连接工作台点击「全部」或「项目与会话」可返回本地项目。运行中的会话仍可从对应连接分类打开。

Agent 的安装、配置、Hooks 和通知都在**设置 →
Agent**中。选择支持用量查询的 Agent 后，可在配置按钮下方查看用量。参见
[Agent 配置](docs/features.zh-CN.md#agent-与设置)、 [TRAE CLI](docs/features.zh-CN.md#trae-cli) 和
[无需 Hooks 的通知](docs/features.zh-CN.md#无需-hooks-的通知)。

拖动设置窗口右下角可调整大小。在**设置 → 通用**的**终端**分组中可调整光标、滚动历史和选中文本时复制。

在**设置 → 开发工具**中可以配置数据库组件、Maven、Java、代码导航及 Node.js / Python 默认值。在
**Maven 设置**中点击**下载并使用**，即可为继承全局配置的项目安装并选用托管 Maven。点击侧栏**数据库**标题旁的加号可添加连接。

## 可以做什么

### 使用 AI 工作台

点击顶栏的
**AI 工作台**，在左侧选择工作区和项目。选择会话，或按 Ctrl+N、Command+N 新建。确认目录和权限后可用
`@`
附加文件，按 Enter 发送。在同一会话继续追问或排队补充要求。Agent 直接在所选目录工作，无需另走验收或合入流程。

拖动顶部会话标签可调整顺序。右键标签或聊天区可查找消息、拆分窗格或关闭标签。关掉标签会保留草稿和运行中的任务，可从左栏重新打开会话。分屏时，两个窗格共用文件侧栏。先选中窗格，再点文件即可在该窗格打开。切换窗格时，侧栏位置不变。

点击右上角的**面板**直接展开侧栏，回到上次使用的页签。再点一次收起。点击旁边的齿轮可在当前会话中打开**设置**。在**外观 → 字体与布局 →
AI 对话字号**中可调整消息和输入框的字号。

通过**更多操作**切换侧栏位置。在**资源管理器**中浏览项目，或从**最近打开**重新查看当前会话目录中最近预览的五个文件。在**变更文件**中选择视图，点击文件查看差异。勾选文件后，底部显示**回滚**和**提交**。

点击回复或文件树中的文件，在会话旁的标签页中查看。拖动文件标签可排序，拖出窗口可独立阅读，也能拖回同一工作目录的会话。拖动分隔线调整宽度，或点**全宽阅读**。窄窗格自动全宽显示。点击**面板**可在保留文档的同时浏览文件。在文件列表中按 Esc 收起侧栏，在阅读区按 Esc 关闭当前文件标签。

两个工作台都按项目的 `.gitignore`
过滤变更。点击隐藏数量可查看匹配的已跟踪文件。回复下方的差异只展示该轮改动。点击侧栏顶部的**终端**，在输入框下方打开 Shell。在终端中输入的命令使用本机用户权限。

点击顶栏的
**AI 工作台**可回到项目会话。在开发工作台点击**最近使用**可重新打开工具、查看已保存的建议。发送前请检查敏感信息。CLI 使用本机账号权限。

[双模式使用方法、保护与限制](docs/features.zh-CN.md#开发工作台与-ai-工作台)

### 项目、终端与 Agent

按工作区整理本地项目，固定常用项目或设置颜色分组。每个 Git
Worktree 可以保留自己的会话。终端支持分屏，重新打开应用后可连接之前的后台会话。

在工作区菜单中添加目录工作区，即可从根目录发现项目。右键点击项目可将它复制到另一个目录工作区。

点击工作区名称旁的 **＋**，选择**克隆 Git 仓库…**。目录工作区会将项目保存到当前根目录下。逻辑工作区可在克隆前选择保存位置。
[目录工作区指南](docs/features.zh-CN.md#目录工作区)

在 Shell 旁启动已安装的编程 Agent，通过「全局配置」浏览 Claude Code 和 Codex 的技能与规则。
[Agent 配置指南](docs/features.zh-CN.md#全局配置)

### 项目搜索与文件

点击顶栏或文件面板的「项目搜索」，或按 `Cmd+Shift+F`（macOS）或
`Ctrl+Alt+F`（Windows、Linux），在当前项目或 Worktree 中查找内容与文件名。支持按文件模式筛选，匹配结果和只读预览均有语法高亮。按回车可打开选中的代码行。拖动标题栏可移动窗口，拖动右下角可调整大小，拖动分隔线可调整结果和预览的高度。
[项目搜索指南](docs/features.zh-CN.md#项目搜索)

![搜索 load_workspace 时，高亮的 Python 匹配结果与对应行的代码预览](site/media/project-search.png)

从文件树打开代码，编辑时可使用冲突检查与草稿恢复，也可在标签页预览 Markdown 和 PDF。记事本的目录可跳转到长文档中的标题。

点击左侧图标栏的**文件结构**，即可浏览当前编辑器标签中的声明并跳转。[文件结构指南](docs/features.zh-CN.md#文件结构)

### Git 变更与历史

点击变更文件打开左右对比。切换到「连线对比」可查看两列之间对应的改动，在两组行号之间拖动可调整宽度。长行默认横向滚动，可点击差异工具栏的「自动换行」折行显示。在「变更」中勾选文件，可批量提交或回滚。
[差异指南](docs/features.zh-CN.md#git-差异全展示)
[提交所选文件](docs/features.zh-CN.md#提交选中的-git-变更)

![连线对比在中间显示两侧行号，用连接带标注 Python 文件的变更](site/media/git-diff.png)

打开「Git 历史」，在三个可拖动调整的区域中浏览分支、提交和所选提交的文件。选择其他分支，可查看哪些提交已合入当前分支。
[Git 历史指南](docs/features.zh-CN.md#git-提交历史)

右键点击分支并选择「合入到当前分支…」，即可将其合入当前检出。

遇到冲突时，在「变更」中点击「解决冲突」。逐块选择版本，编辑合并结果后保存并暂存。继续合并前请核对全部暂存文件。
[冲突编辑器指南](docs/features.zh-CN.md#可视化解决合并冲突)

在提交右键菜单重置当前分支，或在本地分支右键菜单检查带保护的强制推送。[分支重置与推送指南](docs/features.zh-CN.md#重置分支与检查强制推送)

![Git 历史左侧是分支，中间是提交记录，右侧是所选提交的文件](site/media/git-history.png)

### 构建、运行与日志

在 Java、Python 或前端工具中点击「配置」，设置当前项目。可执行 Maven 构建、运行 Spring
Boot 或 JAR，使用 Python 解释器或虚拟环境，也可启动 npm、pnpm、Yarn 或 Bun 项目脚本。

底部面板左侧列出运行任务，右侧显示所选任务的高亮日志。可切换任务、停止进程，或打开日志中的本地服务链接。关闭面板后进程仍会运行。
[运行面板指南](docs/features.zh-CN.md#运行面板与前端脚本)

![运行列表与 Harbor Dashboard 的前端日志，日志中显示本地服务链接](site/media/run-tasks.png)

在运行面板打开「服务组」，按依赖顺序一键启动多个本地项目。在「聚合日志」中按服务、级别或 trace
ID 筛选，可跳转源码或将链接转为「API 调试」的请求草稿。右侧工具栏也能直接打开「API 调试」，支持导入 cURL、`.http`
和 OpenAPI 请求。导入 OpenAPI 样例时，`lossless-json` 会保留整数 ID 的精度。
[API 调试、服务组与聚合日志指南](docs/features.zh-CN.md#api-调试服务组与聚合日志)

### 远程连接与数据

使用系统 OpenSSH 和 SFTP 打开远程终端与文件。支持浏览 Redis、运行 SQL 查询，以及查看 Elasticsearch 和 MongoDB 数据。数据工具默认只读。SQL 与 MongoDB 需要 Java
17+ 和对应驱动。 [完整功能指南](docs/features.zh-CN.md)

在数据库连接对话框将「连接环境」设为「生产」，可遮盖常见敏感字段，写入前需要限时授权。
[生产环境保护指南](docs/features.zh-CN.md#数据库生产环境保护)

### 看看工作流程

[打开五屏截图导览](https://yondfane.github.io/uBench/media/tour.html?lang=zh-CN) ·
[观看 30 秒截图导览](site/media/workflow.mp4) · [素材说明](site/media/README.md)

## 一行命令安装

macOS · 终端：

```sh
curl -fsSL https://raw.githubusercontent.com/YondFane/uBench/release/scripts/install/install.sh | bash
```

Windows x64 · PowerShell：

```powershell
irm https://raw.githubusercontent.com/YondFane/uBench/release/scripts/install/install.ps1 | iex
```

已安装 Node.js 22.13 或以上：

```sh
npx @yondfane/ubench-install
```

也可运行 `pnpm dlx @yondfane/ubench-install`。使用 `npx @yondfane/ubench-install --help`
查看选项，不会启动安装器。全局安装 npm 包仅管理 `ubench-install` 命令。

macOS 脚本安装至
`~/Applications/uBench.app`，无需 sudo，也不会自动启动应用。已有安装请使用应用内更新。下载支持有限重试；稳定版源提供大小和 SHA-256 时可校验并复用缓存。
[安装器说明](docs/features.zh-CN.md#一行命令安装)。

## 本地控制

在 **设置 → 本地控制** 中允许本地 CLI 控制并创建启动器。将启动器目录加入 `PATH`，保持应用运行，执行
`ubench sessions list` 查看会话。在会话菜单中选择复制链接可获得 `ubench://session/…` 链接。

## 开发

基于 **Tauri · React · TypeScript · Rust ·
xterm.js**，使用 WebGL 渲染终端。编辑器使用 CodeMirror，记事本的 Markdown 代码块使用 Lezer 进行语法着色。

配置完成后，运行 `pnpm ubench:dev`
启动桌面应用。环境配置、命令、仓库布局、验证和发布步骤见[开发指南](docs/development.zh-CN.md)。贡献时请遵循
[AGENTS.md](AGENTS.md)
和[文档编写规范](docs/writing-rules.md)，使用项目的Prettier/rustfmt，提交前运行 `pnpm format` 与
`pnpm format:check`。

开发指南列出了
`pnpm test:services java`、`pnpm test:services mysql`、`pnpm test:services redis`、`pnpm check:clippy`
和 `pnpm report:bundle` 的运行条件。原生启动与拖动工作流在一次性 Windows 和 macOS 运行器上使用
`qa/native/` 中的探针。

主窗口与独立阅读器分别加载。运行 `pnpm report:bundle` 查看各窗口的静态 JavaScript 依赖。

Linux 上可通过 `python3 qa/workbench/run.py navigation --build`
执行隔离桌面检查。参见[依赖与测试场景](docs/development.zh-CN.md#工作台桌面检查)。

仓库技能提供[提交与推送](.agents/skills/ubench-commit/SKILL.md)和[稳定版发布](.agents/skills/ubench-release/SKILL.md)的操作步骤。

## 许可与反馈

uBench 按 [PolyForm Noncommercial License 1.0.0](LICENSE)
提供源码，在其允许范围内免费使用。超出许可已允许范围的商业用途需另行获得书面授权；条款和授权联系方式见
[NOTICE](NOTICE)。第三方组件保留各自许可。

[报告问题或提出功能建议](https://github.com/YondFane/uBench/issues/new)，请附上操作系统、uBench 版本及复现步骤。
