---
title: uBench 开发指南
status: active
type: reference
created: 2026-10-17
updated: 2026-12-22
---

# uBench 开发指南

[English](development.md) · [下载与快速开始](../README.zh-CN.md)

在本仓库中构建、验证和打包 uBench。功能用法与当前验收状态见[功能指南](features.zh-CN.md)。

**章节导航**

- [开发](#开发)
- [数据库组件开发](#数据库组件开发)
- [安装器维护](#安装器维护)
- [项目官网](#项目官网)
- [验证](#验证)
- [打包与发布](#打包与发布)
- [目录](#目录)

## 开发

Agent 设置可在确认后使用本机 Node.js/npm 安装 OpenCode、Claude、Codex、Gemini、Pi、MiniMax、Qwen
Code、Copilot CLI 和 iFlow CLI，需要网络及 npm 全局目录写入权限。Hermes 使用官方平台安装脚本。

Agent 软件包为可选组件，不随 uBench 打包；其他程序可手动安装并配置可执行文件路径。

登录自启动由 Rust 依赖 `tauri-plugin-autostart`
提供，可在设置 → 通用中开关，无需额外 JavaScript 依赖。

需要 Node.js 22.13 或以上、pnpm 11.22.0、Rust stable 和 Git。Windows 需要 MSVC 工具链、Visual Studio
C++ Build Tools、Windows SDK 和 WebView2。

macOS 需要 Xcode 命令行工具。

```sh
pnpm install --frozen-lockfile
pnpm ubench:dev
```

已有脚本仍可使用别名 `pnpm uterm:dev`。`pnpm dev`
仅启动浏览器前端预览。桌面文件、进程和系统集成需要运行 Tauri 应用。

Vite 和 TypeScript 监听模式会跳过 `src-tauri/`、`crates/` 和本地 `.qa-*.local/`
目录。可将临时预览页面放在 `.qa-*.local/` 中，避免刷新开发窗口。

### 编辑与格式检查

使用支持 EditorConfig 的编辑器。`.editorconfig`
设置 UTF-8、LF 和两空格缩进；Rust 与 Java 使用四空格，Windows `.cmd`／`.bat`
文件使用 CRLF，Markdown 保留有意添加的行尾空格。Git 检出时由 `.gitattributes` 应用相同的换行规则。

前端文件使用项目的 Prettier，Rust 使用 rustfmt，按需开启保存时格式化。提交前运行 `pnpm format`
应用仓库格式化工具，再运行 `pnpm format:check`
验证。检查覆盖前端源码、测试、脚本、官网、根目录 JSON／TypeScript／HTML、桌面 JSON 配置及两个 Cargo 清单对应的源码。修改的 Markdown 按[文档编写规范](writing-rules.md)单独格式化。

针对 `release`
的拉取请求和该分支的推送统一在 Linux 检查文档、类型、格式及国际化。Windows 和 macOS 仍执行 JavaScript、Rust 测试并构建桌面应用。同一拉取请求的新推送会取消旧任务，分支构建和稳定版发布独立运行。稳定版流程也在 Linux 上按锁文件安装依赖后检查格式。

### CI 依赖缓存

PR／分支及稳定版工作流缓存 pnpm 存储和两个 Cargo
target 目录，不跳过任何现有检查。Cargo 依赖按运行器镜像、架构及编译器／构建输入区分；pnpm 依赖以操作系统、架构、pnpm 主版本和锁文件为键。

`.github/workflows/uterm-cache.yml` 在推送 `main` 后，从 `release`
为三个发布平台预热调试／测试及发布依赖。手动预热时，打开 Actions → uBench build cache → Run
workflow，选择 `main`。工作流仅使用仓库只读权限，不执行测试、不创建安装器，也不需要签名密钥。

它额外消耗运行器时间，让后续版本标签能够读取默认分支缓存，避开 GitHub 的标签隔离限制。缓存限制与验证状态见[功能指南](features.zh-CN.md#构建依赖缓存)。

## 数据库组件开发

### 内置引擎与重新构建

内置连接引擎源码位于 `components/database/src/`，纳入版本控制的 `components/database/engine.jar`
嵌入桌面可执行文件。`components/database/catalog.json` 固定引擎校验值及可选驱动/运行时下载信息。

构建主应用不需要 Java；重新构建引擎需要与校验目录一致的 JDK 21.0.2，运行 `pnpm database:build`
校验生成结果与内置 JAR 一致。

修改源码后运行 `node scripts/database-component.mjs --record`，审核并同步提交源码、内置 JAR 及目录。

临时编译产物仍位于忽略的 `components/database/target/`。`.github/workflows/database-components.yml`
手动校验内置产物，无需单独发布引擎。

### 真实数据库与代理检查

`pnpm test:database` 默认跳过真实数据库测试；设置 `UTERM_MYSQL_TEST=1`、`UTERM_MYSQL_PASSWORD`
及可选的 `UTERM_MYSQL_HOST`、`UTERM_MYSQL_PORT`、`UTERM_MYSQL_USER`、`UTERM_MYSQL_DATABASE`
后执行本机集成验证。先下载与目录匹配的驱动到忽略的 `components/database/target/mysql.jar`。

测试只查询元数据/构造数据并设置会话变量，不创建或修改业务表。请勿将密码写入源文件、命令历史或测试夹具。

如需验证三种驱动的代理认证，将匹配的 `mysql.jar`、`postgresql.jar` 和 `oracle.jar`
放入同一忽略目录，并设置
`UTERM_DATABASE_PROXY_TEST=1`；此路由测试使用可丢弃的回环 SOCKS 代理，无需数据库服务。

### MongoDB 驱动协议检查

目录固定使用 Apache-2.0 许可的官方 MongoDB
Java 驱动 5.13.0（Sync、Core、BSON），按大小和 SHA-256 校验，运行时按需安装，不进入主安装包。源码中的反射适配使主应用与内置引擎构建无需下载这些驱动。

将目录中相同版本的三个 JAR 下载到忽略的 `components/database/target/mongodb/`，文件名分别为
`mongodb-driver-sync.jar`、`mongodb-driver-core.jar` 与 `bson.jar`。设置
`UTERM_MONGODB_DRIVER_TEST=1` 后运行
`node --experimental-strip-types --test tests/document-database.test.mjs`，使用真实 Java 驱动连接临时回环协议模拟服务，检查 BSON 保真、查询、聚合、写入保护与原始文档冲突检查。此测试不连接现有数据库，也不代表真实 MongoDB 部署验收。

Elasticsearch 在 `pnpm test:backend`
中使用临时 HTTP 模拟服务检查分页、精确数字、来源投影和写入版本条件，无需安装服务端。桌面原生检查使用独立应用标识符，不重启用户正在运行的应用。

### Java 与 TLS 检查

使用 JDK 17 或更新版本，可设置 `UTERM_DATABASE_JAVA_TEST=1`
验证内置 JSON 的 Unicode、控制字符及精确数值，无需数据库。启用 MySQL 测试时可加 `UTERM_MYSQL_TLS=1`
和 `UTERM_MYSQL_CA` 验证 TLS；会话超时测试只关闭测试自身的连接。

### 受控写入检查

受控写入验证需显式设置 `UTERM_DATABASE_WRITE_TEST=1`，配合上述 MySQL 变量执行
`node --experimental-strip-types --test tests/database-maintenance.test.mjs`。必须使用临时回环服务、显式非 3306 端口及
`uterm_*` 专用库；仅创建／删除唯一名称的测试表，请勿指向业务数据。

`pnpm test` 限制文件并发为四，约束并行 Vite／DOM 测试进程。SQL 补全将已有 CodeMirror
SQL 包声明为直接依赖，不捆绑额外编辑器或表格框架。

## 安装器维护

### npm 包维护

npm 安装器包名为 `@yondfane/ubench-install`。维护者可在 `scripts/install` 目录运行
`npm pack --dry-run` 检查包内容，确认后使用 `npm publish --access public` 发布。

开发验证可直接运行 `node scripts/install/cli.mjs --help`。

### 下载缓存

安装包下载支持有限重试；更新清单提供大小和 SHA-256 时，还支持断点续传及校验后复用完整缓存。旧清单仍可安装，但重新下载。

缓存位于 Windows 的 `%LOCALAPPDATA%/uBench/installer-cache-v1` 或 macOS 的
`~/Library/Caches/uBench/installer-cache-v1`，最多保留四个文件，后续使用时清理超过七天的非当前文件。macOS 强制终止脚本后，确认没有安装器运行再移除缓存中的
`installer.lock` 目录。

脚本位于 `scripts/install/`，远程命令读取 `release` 分支中的脚本。也可从
[Releases](https://github.com/YondFane/uBench/releases) 手动下载安装包。

## 项目官网

GitHub Pages 官网源码位于
`site/`，为无需构建的独立静态页面，支持中英文、真实截图导览、功能示意、配色预览、稳定版下载及安装命令复制。

展示素材及来源说明位于 `site/media/`；GitHub 仓库社交预览需单独上传其中的 `social-preview.png`。

使用 `pnpm site:dev` 在 `http://127.0.0.1:1431/uBench/` 预览，使用 `pnpm site:check`
验证官网交互；可通过 `UTERM_SITE_PORT` 修改预览端口。

部署前，在仓库 Settings → Pages → Build and deployment 中将 Source 选择为 **GitHub Actions**，并确保
`github-pages` 环境允许 `release` 分支部署。`.github/workflows/pages.yml` 在 `release`
上官网文件变化时发布 `site/`，也可从该分支手动运行；不会发布桌面应用的 `index.html`。

无需新增域名或密钥。

## 验证

```sh
pnpm format:check
pnpm docs:check
pnpm i18n:check
pnpm test
pnpm build
pnpm test:host
pnpm test:backend
pnpm desktop:check
```

使用 `pnpm format` 格式化源码，使用 `pnpm docs:sync` 生成文档索引。构建通过不代表平台交互验收通过。

国际化检查使用仅开发环境依赖 `@babel/parser` 扫描界面源码和已登记的后端消息。`pnpm test`
还通过仅开发环境依赖 `jsdom` 运行词典、占位符及双语组件测试，桌面接口与画布渲染器使用模拟实现。

独立设置预览可运行 `pnpm dev --port 1422`，然后打开
`/tests/i18n-preview.html`；它使用模拟桌面数据和独立浏览器来源设置，不连接真实会话。

### 专项服务测试

Java 和 MySQL 检查使用仓库内置的 JDBC 进程。数据库与 Redis 工作流在 `release`
相关文件变动、拉取请求、每周定时或手动触发时执行。缺少依赖或跳过必要探针会使任务失败。

- `pnpm test:services java` 使用 PATH 中的 JDK 验证复合键分页、SQL 防护和 JSON。CI 使用 JDK 21。
- `pnpm test:services mysql`
  需要 Docker、curl 和 Java。命令校验组件目录中的驱动，在随机回环端口启动固定镜像的 MySQL
  8.4，使用新建数据库和随机凭据，结束后移除容器及数据卷。检查覆盖直连、认证 SOCKS 代理、隔离、回滚、保存点、过期修改及提交。运行器自行提供连接配置。
- `pnpm test:services redis` 使用 PATH 中支持 TLS 的 `redis-server` 和
  `openssl`，在临时回环端口运行真实服务专项。`pnpm test:backend`
  覆盖离线测试，跳过真实服务测试。`pnpm test:redis` 同时执行两类 Redis 检查。
- `pnpm check:clippy` 在 Linux 使用 Rust
  1.99.1 和 Clippy，按文件及规则检查两个工作区的警告上限。调整上限前须核对新增诊断。

Redis 客户端关闭默认可选功能，TLS 复用现有 rustls/ring，凭据访问使用系统原生 API。

### 工作台桌面检查

使用独立的 Linux 账号，准备 Tauri 工具链、Python 3、Git、Node.js、pnpm、带 `xauth`
的 Xvfb、D-Bus、`xdotool`、ImageMagick 的 `import`
和中文字体。先按锁文件安装依赖。测试脚本构建带探针的副本，应用标识为
`sh.ubench.qa.workbench`。首次运行或修改应用、探针源码后加上 `--build`。

```sh
python3 qa/workbench/run.py navigation --build
python3 qa/workbench/run.py threads --titlebar macos
python3 qa/workbench/run.py routes
python3 qa/workbench/run.py titlebar --titlebar windows --language en --size 640x420
python3 qa/workbench/run.py tasks --language en --theme light --size 1200x788
python3 qa/workbench/run.py integration
python3 qa/workbench/run.py dragging --layout linked --lines 2000
python3 qa/workbench/run.py automatic
```

每次运行创建临时 Git 仓库、独立用户配置和虚拟显示器。查看脚本输出的 `OUTPUT` 目录内的 `trace.jsonl`
和 PNG 截图。测试完成后可删除 `.qa-workbench.local/` 中的测试程序和产物。

- 用 `threads` 检查会话附件、行内差异、追问、取消和历史记录。将 `UBENCH_QA_CODEX` 指向已安装的 Codex 可执行文件，运行 `threads_codex`，通过本地模拟模型验证原生续聊、项目隔离和从回复另开会话。
- 用 `routes` 打开导览中全部 28 个入口。`titlebar` 配合 `--titlebar windows` 或 `--titlebar macos`
  在 Linux WebKit 中模拟标题栏布局并检查按钮可点击区域，未调用原生窗口操作。
- 用 `extensions` 验证按后缀分组、文件计数、语言高亮和在不同视图之间保留选择。
- 用 `terminal_links` 验证自动折行的地址、Trace ID 筛选、查询参数移除和未自动发送的 GET 草稿。
- 用 `mcp_http` 验证本机 Streamable HTTP 服务、分段事件、会话请求头、取消调用和会话清理。
- 用 `runner` 通过 pnpm 启动并重启前端服务，同时运行 Python 脚本，再分别停止进程。`skills`
  在临时主目录新建 Codex 技能，验证草稿保护、停用和重新启用。
- 用 `fresh`、`empty`、`projects`、`editor`、`chat` 和 `notes` 测试启动、会话、文件和记忆。用
  `parallel`、`imports`、`assistance`、`replay`、`conflicts`、`cherry`
  检查任务、API 与 Git 操作。Agent CLI 和 MCP 服务使用本地测试程序。
- 通过 `UBENCH_QA_CODEX` 或 `UBENCH_QA_OPENCODE` 指定已安装的可执行文件，再运行可选的 `codex` 或
  `opencode`
  场景。请在没有外网访问的一次性环境中运行。测试程序提供临时 CLI 配置和本机回环模型响应，覆盖两轮对话、生成计划和确认执行。Codex 使用 Responses
  API。OpenCode 使用 Chat
  Completions 及一次真实的写文件工具调用，核对修改落在任务目录，原项目保持干净。无需个人账号，未评估模型能力。
- `services` 启动两个回环地址上的 Node 服务。`redis` 和 `ssh`
  场景需要本机 Redis 和 OpenSSH 服务端程序。SSH 使用临时密钥、回环监听和内置 SFTP。请以非 root 账号运行。`database`
  需要 JDK、`pg_config` 能定位到的 PostgreSQL 服务端程序，以及指向组件目录清单所列 PostgreSQL JDBC
  JAR 的 `UBENCH_QA_PG_DRIVER`。
- `relaunch`
  在任务执行期间退出应用，使用同一配置重新打开，检查进程退出、未提交文件、暂停记录和确认继续。`signatures`
  使用临时密钥和示例更新包，验证签名、版本、文件内容及失败时的界面状态。
- 用 `hosting`、`delivery`、`publish`、`tag`、`dispatch`
  检查托管平台与发布操作。测试构建将 GitHub 请求限定在本机测试程序。后三项可核对 `offline-post.json`
  中的请求记录。`dispatch` 还会模拟运行失败，再次确认后核对 `offline-retry.json`
  中的重试内容与首次请求一致。测试不会发起远程发布或运行 CI。
- `dragging` 可选
  `linked`、`wrap`、`split`、`unified`，文件长度可选 40、2,000、4,000 或 8,000 行。`--varied`
  生成有中文注释的长短行。整段替换 8,000 行用于检查 10,000 行补丁上限和截断提示。功能检查和帧间隔、松手耗时需分开判断。`--profile`
  分别记录事件处理、强制读取布局和前两帧的耗时。与 `--layout wrap`
  一起使用时，依次切换 18、12、24 和 14 像素字号，采集两侧滚动位置和顶部可见行。`--render cairo`
  可对照关闭合成后的 WebKit 表现。虚拟显示器的结果无法证明 Windows 或 macOS 上的性能。

### 原生拖动与启动检查

工作流进入默认分支后，可在 Actions 中手动运行 **Native diff resize QA** 或查看每周任务。推送
`qa/native-diff-*`
分支也会触发检查。请使用一次性托管运行器。探针会控制鼠标，在独立副本中使用单独的应用标识构建，正式入口文件保持原样。

Windows x64 与 macOS
ARM64 使用生成的 Git 仓库，覆盖 80 行及 2,000 行 TypeScript 修改、连线对比、左右对比和连线换行。每组正反各预热一次，再测十次 60 像素拖动。任务产物包含
`observations.jsonl` 和
`summary.md`。帧间隔只统计移动阶段，松手耗时计算至第二个动画帧。启动耗时从创建进程算到 Git 按钮可见、可用并经过两帧，使用一个全新配置目录并重启四次。探针还检查缩小视口后的末行、跨 1,967 行的选区和字号变化后的联动位置。Windows 主机任务分别独立和并行重复执行响应测试。

运行 `pnpm report:bundle`
查看入口包字节数、gzip 大小、导入关系和压缩前的模块长度。原生计时之外仍需人工检查选区、滚动、焦点和高分屏。

## 打包与发布

[打包脚本](../packaging/README.md)提供 Windows 和 macOS 的计划预览、调试和发行包命令。
`pnpm desktop:build` 在当前系统打包原生安装程序。运行 `pnpm desktop:build --help`
查看安装包和目标平台选项。

开发构建使用 `sh.uterm.desktop.dev`；签名更新构建使用 `sh.uterm.desktop`。

macOS 上如果 Rust 构建报告过程宏动态库的 `mis-aligned LINKEDIT string pool`，可使用
`CARGO_PROFILE_RELEASE_STRIP=none pnpm desktop:build` 绕过当前工具链的剥离问题，参见
[Rust 问题记录](https://github.com/rust-lang/rust/issues/157750)。此设置只作用于该次构建，不修改项目配置。

发布工作流构建 Windows x64 和 macOS ARM64/x64。在 `release` 分支上从已审查提交创建
`uBench-vMAJOR.MINOR.PATCH` 标签，先推送分支，再推送标签。

Linux 公共检查和各平台打包任务使用经核验的同一个标签提交。Linux 集中运行一次格式、文档及 JavaScript 全量测试。各平台在打包前运行原生 Rust 测试以及安装器和发布脚本测试。公共检查及各平台打包全部通过后才发布。

首次发布 `uBench-v*` 前，在 GitHub 将仓库改名为 `YondFane/uBench`，然后执行
`git remote set-url origin https://github.com/YondFane/uBench.git` 更新本地远端，并验证
`https://yondfane.github.io/uBench/`。保留旧仓库名供 GitHub 重定向，已安装的 uTerm 可借此访问旧更新通道。如果 npm 上的安装器仍按
`uTerm-v*` 拼接下载地址，先发布带新版脚本的 npm 包，再推进更新清单。

在 CI 中配置 `DESKTOP_UPDATER_PUBLIC_KEY`、`DESKTOP_UPDATER_PRIVATE_KEY` 和
`DESKTOP_UPDATER_KEY_PASSWORD`。Windows 证书签名还使用 `DESKTOP_WINDOWS_CERT_P12` 和
`DESKTOP_WINDOWS_CERT_PASSWORD`。

发布流水线使用仓库提供的 `GITHUB_TOKEN`，通过 Contents 写权限准备草稿、暂存附件并发布。

`scripts/publish-release.mjs prepare TAG` 创建或验证指向标签提交的草稿。`stage TAG TARGET DIRECTORY`
将签名包暂存到草稿。`publish TAG DIRECTORY` 验证 Minisign 签名、生成各平台清单并发布版本。工作流提供
`RELEASE_COMMIT`、`GH_TOKEN` 和 `DESKTOP_UPDATER_PUBLIC_KEY`。

`SHA256SUMS`
覆盖安装包、更新包和独立签名。版本附件下载验证通过后才推进稳定清单，清单验证通过后才标记 Latest。公开下载用匿名方式验证，私有仓库通过认证 API 验证下载。失败后先核对草稿或部分发布状态，保留已有版本标签。

不要提交签名密钥。

稳定版本通过 CI、公开下载和更新清单检查后，将本次已发布的 `release` 提交合入 `main`
并推送。保留双方历史，不夹带后续未发布提交。冲突、分支保护及远端验证遵循发布技能；只有远端 `main`
已包含发布提交，发版收尾才算完成。

提交与推送流程见 [`ubench-commit`](../.agents/skills/ubench-commit/SKILL.md)，完整发版流程见
[`ubench-release`](../.agents/skills/ubench-release/SKILL.md)。

## 目录

| 路径                     | 职责                                      |
| ------------------------ | ----------------------------------------- |
| `src/components/`        | React 视图                                |
| `src/lib/`               | 状态、设置和纯逻辑                        |
| `src-tauri/src/`         | 桌面命令和系统集成                        |
| `crates/ubenchd-local/`  | 本地 PTY、输出回放和 Agent hooks          |
| `components/database/`   | 内置 JDBC 进程源码/JAR 与固定组件下载目录 |
| `qa/workbench/`          | Linux 隔离工作台场景、测试程序和桌面探针  |
| `qa/native/`             | 一次性 CI 运行器使用的原生指针与启动探针  |
| `tests/`                 | 前端和构建工具测试                        |
| `scripts/`、`packaging/` | 构建、发布和文档工具                      |
| `.github/workflows/`     | CI 与发布                                 |
| `docs/`                  | 当前功能与验证说明                        |
| `site/`                  | GitHub Pages 双语官网及静态资源           |
| `LICENSE`、`NOTICE`      | 公开许可、版权及中英文商业授权说明        |
| `DESIGN.md`              | 中英文界面规范、颜色变量与设计参考        |

桌面后端和本地会话服务各自维护 Cargo 清单及锁文件。源码和运行资源均保存在本仓库内。
