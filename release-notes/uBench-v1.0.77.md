# uBench 1.0.77

## 中文

- 点击 **uBench**
  标志打开**全部功能**。按 Alt+A（macOS 用 Option+A）切换开发工作台与 AI 工作台，保留当前项目、终端和草稿。按 Ctrl+K 或 Command+K 搜索工具、任务和文件。

- 在本地 Git 项目的
  **Agent 对话**中添加选区或终端输出，预览后发送。点击回答下方的**派任务**，或在**并行开发**中把不同目标分给多个 Agent。每个任务使用独立的 Git 工作目录。

- 在**项目记忆**中选择允许共享的 Agent，在
  **MCP 工具中心**设置访问权限。执行任务前可预览本次发送的完整内容。

- 在**自动验收 → 项目检查**中运行测试，回放输出。打开**变更审查**核对当前版本的验收结果和代码，确认后选择**合入本地分支**。已结束的任务可在**任务中心**导出并归档。

- Git 变更默认按扩展名分组。任务审查也能显示仅改大小写的重命名。打开对比后，拖动面板时参考线跟随鼠标，松开后代码重新排版，按 Esc 可取消。还可在提交历史中拣选单次提交，在冲突编辑器中请求 AI 建议。

- 从 **API 调试**打开 **AI 排障**，按 Trace
  ID 查找相关日志和源码。收起运行面板后，可在**正在运行**中查看服务资源占用，打开单个服务的日志。

- 选中数据库对象，点击**生成查询**或**分析查询**，核对内容后手动执行。生产连接申请临时写入时需填写连接名和用途，授权有效期为 10 分钟。

- 在**发布中心**编辑双语说明、核对版本和构建记录。登录 GitHub CLI 后，可检查远程状态并确认发布。

## English

- Click the **uBench** logo to open **All features**. Press Alt+A (Option+A on macOS) to switch
  between the development and AI workbenches while keeping your project, terminals and drafts open.
  Use Ctrl+K or Command+K to find tools, tasks and files.

- In **Agent chats** for a local Git project, attach a selection or terminal output and preview the
  message before sending. Choose **Assign task** below a reply or use **Parallel development** to
  give different goals to multiple agents. Each task uses its own Git worktree.

- Choose which agents can use each entry in **Project memory** and set access permissions in **MCP
  tools**. Preview the full prompt before starting a task.

- Run tests and replay output in **Acceptance checks → Project checks**. Inspect the results for the
  current revision and its code in **Change review**, then choose **Merge locally**. Export and
  archive finished tasks under **Tasks**.

- Git changes are grouped by extension by default. Task reviews show both paths for case-only
  renames. With a diff open, a guide follows the pointer while you resize a panel. Release to reflow
  the code or press Esc to cancel. You can also cherry-pick a commit from history and request AI
  suggestions in the conflict editor.

- Open **AI diagnosis** from the **API client** to find related logs and source code by trace ID.
  Close the run panel to check resource usage under **Running** and open logs for a single service.

- Select a database object and choose **Generate query** or **Analyze query**. Review the query
  before running it manually. To allow production writes for ten minutes, enter the connection name
  and a reason.

- Open **Releases** to edit bilingual notes and check versions and builds. Sign in to GitHub CLI to
  check the remote repository and confirm publication.
