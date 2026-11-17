# uTerm 0.2.13

## 中文

- 修复本地及 SSH 终端在调整窗口、切换视图和恢复回放时的文字丢失、网格错位及历史截断，保留配置的滚动历史；运行中调整尺寸时仍可正常输入。
- 修复 macOS 原生个人版跨行中文等宽字符的搜索，并在新输出到达后保留选中的匹配结果。
- macOS 原生个人版统一顶栏、侧栏、分支控件及窄窗口布局，完整显示快速 SSH 标题；项目和 Worktree 显示对应的 Java／Python 运行图标及会话活动状态。
- macOS 原生设置新增 Agent 目录搜索与筛选，完善未激活工作区管理、快捷键清除和恢复默认操作；设置窗口保留当前工作区内容。
- Java／Python 运行面板改善窄窗口表单和保存按钮布局。即使正在查看旧任务日志，停止及强制停止仍作用于当前运行任务。
- 修复重新打开已有共享 Git 收藏时的读取问题，保留原有收藏与显式恢复保护。

## English

- Fix lost text, misaligned grids and truncated history when resizing, switching or replaying local
  and SSH terminals. Retain configured scrollback and keep input available during live resizes.
- Fix wrapped wide-character searches, including Chinese text, in the native personal macOS app and
  retain the selected match when new output arrives.
- Align the native personal macOS toolbar, sidebar, branch controls and narrow-window layout. Show
  the full Quick SSH title and Java/Python run icons plus session activity on projects and
  Worktrees.
- Native macOS settings adds Agent catalog search and filters, improves inactive-workspace
  management and shortcut clearing/reset actions, and retains the current workspace beneath
  settings.
- Improve narrow Java/Python run forms and Save configuration placement. Stop and Force stop target
  the active task even while an older task's log is selected.
- Fix reopening existing shared Git favorites while preserving saved entries and explicit recovery
  safeguards.
