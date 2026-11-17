# uTerm 1.0.1

## 中文

- 新增前端运行面板。选择项目后点击工具栏 Node.js 图标，读取 `package.json`
  脚本，选择已安装的 npm、pnpm、Yarn 或 Bun，安装依赖并启动项目。
- Java、Python、前端运行面板统一在顶部标签中占满主内容区。启动的任务显示在所属项目或 Worktree 下，点击即可查看日志；右键可重启或停止，关闭标签后任务继续运行。
- 运行按钮按当前项目类型启用，不支持时置灰并提示原因。混合项目可同时启用多个入口，前端不同脚本可并行运行。

## English

- Added a frontend run panel. Select a project and click the Node.js toolbar icon to read its
  `package.json` scripts, choose an installed npm, pnpm, Yarn or Bun, install dependencies and start
  the project.
- Java, Python and frontend panels now fill the main content area in top-level tabs. Started tasks
  appear beneath their project or Worktree; click to view logs or right-click to restart or stop.
  Closing a tab leaves its task running.
- Run buttons follow the selected project type, with unsupported entries disabled and explained.
  Mixed projects can enable multiple entries, and different frontend scripts can run concurrently.
