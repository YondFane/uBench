<p align="center">
  <img src="site/icon.svg" width="64" height="64" alt="uBench" />
</p>

# uBench

**终端、Agent，回到项目里。**

面向 Windows 与 macOS 的开发者工作台，集中管理编程 Agent、Git
Worktree 与远程开发。让终端、代码、运行任务和数据连接，留在所属项目身边。

uBench 原名 uTerm。已安装的用户可通过**设置 → 软件更新**升级。

**[下载 uBench](https://yondfane.github.io/uTerm/?lang=zh-CN#download)** ·
[探索官网](https://yondfane.github.io/uTerm/?lang=zh-CN) · [English](README.md) ·
[功能指南](docs/features.zh-CN.md)

![Windows 上的 uBench：示例项目、并排终端、Git 更改和 Worktree](site/media/workspace.png)

_真实 Windows 工作区，使用临时示例项目和真实本地 Shell 会话。_

[下载](#下载) · [快速开始](#快速开始) · [工作流](#可以做什么) · [命令安装](#一行命令安装) ·
[开发](#开发) · [许可与反馈](#许可与反馈)

## 下载

| 你的设备            | 安装包                                                                        |
| ------------------- | ----------------------------------------------------------------------------- |
| Windows x64         | [Windows · .exe](https://yondfane.github.io/uTerm/?lang=zh-CN#download)       |
| macOS Apple Silicon | [Apple Silicon · .dmg](https://yondfane.github.io/uTerm/?lang=zh-CN#download) |
| macOS Intel         | [Intel · .dmg](https://yondfane.github.io/uTerm/?lang=zh-CN#download)         |

官网会查找最新稳定版中匹配的安装包，也可以在
[GitHub Releases](https://github.com/YondFane/uTerm/releases/latest)
手动选择。桌面安装包无需 Node.js 或 Rust；下载需要访问 GitHub。

macOS 安装包未经 Apple 公证，首次启动可能需要在**系统设置 → 隐私与安全**中批准。Windows 按安装向导提示操作。

安装包和应用内更新由公开的 `YondFane/uTerm` 仓库提供，无需 GitHub 账号。

## 快速开始

1. **添加项目**。打开 uBench，选择**添加项目**并选取本地文件夹。已有 Git
   Worktree 会显示在所属项目下。
2. **打开会话**。启动终端，或在**设置 → Agent**中启用已安装的 Agent
   CLI。右击会话，选择**与……分组**，即可分屏工作。各 Agent CLI 使用自己的登录认证。
3. **运行与检查**。从左下角打开
   **Java 构建与运行**、**Python 运行**或**前端运行**。在编辑器下方查看日志，从右侧 **Git**
   检查代码变更。

退出应用会分离窗口，本地会话仍继续运行。再次打开即可重新连接；**关闭会话**才会终止所选进程。

悬停在项目或 Worktree 标题上可查看完整路径，右键单击可复制路径。主工具栏延伸到窗口右边缘，高度与左右图标栏宽度均为 42 像素。Agent 和设置位于工具栏右端。

拖动顶栏下方的分隔线可调整左侧列表宽度，工作区按钮和项目标题保持原位。

Agent 的安装、配置、Hooks 和通知都在**设置 →
Agent**中。选择支持用量查询的 Agent 后，可在配置按钮下方查看用量。参见
[Agent 配置](docs/features.zh-CN.md#agent-与设置)、 [TRAE CLI](docs/features.zh-CN.md#trae-cli) 和
[无需 Hooks 的通知](docs/features.zh-CN.md#无需-hooks-的通知)。

拖动设置窗口右下角可调整大小。在**设置 → 通用**的**终端**分组中可调整光标、滚动历史和选中文本时复制。

在**设置 → 开发工具**中可以切换数据库组件、Maven 设置和 Java 开发环境三个标签。Maven 设置直接打开系统全局表单。点击侧栏**数据库**标题旁的加号可添加连接。

## 可以做什么

| 把工作放在一起   | 在 uBench 中                                                                          |
| ---------------- | ------------------------------------------------------------------------------------- |
| **项目与 Agent** | 按工作区、项目和 Git Worktree 组织终端与 Agent，分屏处理并行任务。                    |
| **构建与运行**   | 用 Maven 构建 Java，运行 Java／Python／前端项目，查看可搜索日志，停止或重新启动任务。 |
| **文件与 Git**   | 查看差异与提交，编辑文件时保留冲突检查和草稿恢复，预览 PDF 和带本地图片的 Markdown。  |
| **远程与数据**   | 打开 SSH/SFTP，浏览 Redis，查询 MySQL、PostgreSQL、Oracle、Elasticsearch 和 MongoDB。 |

文件树、Git 变更和对比文件列表、文件／差异标签显示文件类型图标。

从左下角打开 **Git 历史**，查看分支和提交。右侧 **Git**
只显示所选项目或 Worktree 的未提交文件。[Git 历史指南](docs/features.zh-CN.md#git-提交历史)。

在差异工具栏选择**连线对比**，沿着连接带查看两列代码之间的改动。在两组行号之间拖动可调整两侧宽度。点击**Git 文件头**可查看原始头部行。[差异指南](docs/features.zh-CN.md#git-差异全展示)。

在右侧 **Git → 变更** 勾选文件，展开**提交**并填写信息，即可提交到当前本地分支。
[Git 提交指南](docs/features.zh-CN.md#提交选中的-git-变更)。

点击顶栏「项目搜索」或按 Cmd+Shift+F（Windows、Linux 为 Ctrl+Alt+F），在所选本地项目或 Worktree 中查找内容与文件名，预览后可在编辑器中打开。[项目搜索指南](docs/features.zh-CN.md#项目搜索)。

检测到 PyCharm 后，选择「工作目录 → 在 PyCharm 中打开」即可打开所选的本地项目或 Worktree。

从文件树新建文件时会弹窗输入文件名，删除文件或目录时会打开确认弹窗。文件标签按文件名长度排布并自动换行，单个标签整行放不下时才省略文件名。右键菜单可关闭全部、其他、左侧或右侧的文件标签。

本地 Git 项目的文件编辑器会显示光标所在行的提交作者、时间和标题。通过工具栏的「Git 行提交」开启或关闭。
[文件编辑器指南](docs/features.zh-CN.md#查看当前行的-git-提交)。

在左侧「全部」中右键点击项目，可为它设置颜色组。颜色组位于已固定、活动、Git 改动和可折叠的工作区分组上方。悬停组名可显示批量清除按钮。所有工作区的 SSH、Redis 和数据库连接在各自的分类中查看。调整或收起侧栏列表时，图标栏始终保持 42 像素宽。点击图标栏分类或按 Ctrl+B（macOS 为 Cmd+B）可重新展开列表。

顶部和周围的工具跟随左侧分类切换。在「全部」和「项目与会话」中可使用项目工具，打开 SSH 连接后可浏览远程文件。

在记事本中，通过右侧目录跳转到 Markdown 标题。[记事本指南](docs/features.zh-CN.md#使用-markdown-目录)。

在「记事本」下方打开「全局配置」，从编辑器旁的紧凑资源列表浏览 Claude Code 和 Codex 的技能与规则。
[全局配置指南](docs/features.zh-CN.md#全局配置)。

**运行任务归属对应项目**。底部面板可调整高度，上方仍可使用编辑器、终端和工具面板。点击标题栏的**配置**可在弹窗内修改启动设置。点击面板左侧的运行任务，右侧显示高亮日志。关闭面板后进程继续运行。[运行面板指南](docs/features.zh-CN.md#运行面板与前端脚本)。

- **Java**：Maven 构建、Spring Boot 开发运行和 JAR 启动，按需安装完整 JDK 8/11/17/21 与 Maven。
  [Java 与 Maven 指南](docs/features.zh-CN.md#java-与-maven-构建)。
- **Python**：使用自己的 Python
  3 或虚拟环境，运行脚本、模块、FastAPI、Flask 和 Django。Python 与项目依赖需单独准备。[Python 与日志指南](docs/features.zh-CN.md#python-项目与日志)。

界面支持简体中文与英文、六种配色、可配置字体和快捷键。数据工具默认只读，按需开启受保护的编辑。SQL 与 MongoDB 需要 Java
17+ 和所选驱动，可在应用内按需管理；Elasticsearch 无需额外运行时。

使用方法、限制与平台验证详见[完整功能指南](docs/features.zh-CN.md)。

### 看看工作流程

[打开五步工作区导览](https://yondfane.github.io/uTerm/media/tour.html?lang=zh-CN) ·
[观看 30 秒导览](site/media/workflow.mp4)

导览为上方真实 Windows 截图添加标注，属于截图导览，并非连续录屏，不展示模型请求或远程服务器连接。
[素材说明](site/media/README.md)。

## 一行命令安装

macOS · 终端：

```sh
curl -fsSL https://raw.githubusercontent.com/YondFane/uTerm/release/scripts/install/install.sh | bash
```

Windows x64 · PowerShell：

```powershell
irm https://raw.githubusercontent.com/YondFane/uTerm/release/scripts/install/install.ps1 | iex
```

已安装 Node.js 22.13 或以上：

```sh
npx @yondfane/uterm-install
```

也可以使用 `pnpm dlx @yondfane/uterm-install` 启动桌面安装器。全局安装 npm 包只管理 `uterm-install`
命令，不会安装或卸载桌面应用。使用 `uterm-install --help` 查看选项。

macOS 脚本安装至
`~/Applications/uBench.app`，无需 sudo，也不会自动启动应用。已有安装请使用应用内更新。下载支持有限重试；稳定版源提供大小和 SHA-256 时可校验并复用缓存。
[安装器说明](docs/features.zh-CN.md#一行命令安装)。

## 开发

基于 **Tauri · React · TypeScript · Rust ·
xterm.js**，使用 WebGL 渲染终端。编辑器使用 CodeMirror，记事本的 Markdown 代码块使用 Lezer 进行语法着色。

环境配置、命令、仓库布局、验证和发布步骤见[开发指南](docs/development.zh-CN.md)。贡献时请遵循
[AGENTS.md](AGENTS.md)
和[文档编写规范](docs/writing-rules.md)，使用项目的Prettier/rustfmt，提交前运行 `pnpm format` 与
`pnpm format:check`。

## 许可与反馈

uBench 按 [PolyForm Noncommercial License 1.0.0](LICENSE)
提供源码，在其允许范围内免费使用。超出许可已允许范围的商业用途需另行获得书面授权；条款和授权联系方式见
[NOTICE](NOTICE)。第三方组件保留各自许可。

[报告问题或提出功能建议](https://github.com/YondFane/uTerm/issues/new)，请附上操作系统、uBench 版本及复现步骤。
