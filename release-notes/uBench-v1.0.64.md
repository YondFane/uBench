# uBench 1.0.64

## 中文

- macOS 启动后默认显示“项目”。点击侧栏顶部的 uBench 图标可查看“全部”，Dock 图标也会在启动时刷新。
- 切换项目时，运行列表和 Git 文件标记会跟随当前目录刷新。新建或删除 Worktree 后，后台扫描不会再把列表改回旧状态。
- 编辑大文件和笔记时，草稿会随输入保存。笔记超过 2
  MiB 时可重新打开已保存的本地草稿，删减后再保存。发生保存冲突时，可选择“保留为副本”或“重新读取”。
- 连续输入后立即跳转到定义或查找用法，会使用最新的编辑内容。
- Redis 列表按页读取。MySQL 和 PostgreSQL 只读表浏览优化了连续翻页，含枚举主键的 PostgreSQL 表也能正常读取下一页。
- 终端输出连接中断后可从上次读取的位置继续。设置、Git、Redis 或数据库面板加载失败时，点击“重试读取”即可重新加载该面板。

## English

- On macOS, uBench opens in Projects and refreshes the Dock icon at launch. Click the uBench icon at
  the top of the sidebar to see All.
- Run tasks and Git file badges refresh for the selected project. Background scans no longer undo
  Worktree additions or removals in the list.
- Large files and notes save drafts as you type. If a note exceeds 2 MiB, reopen the saved local
  draft and shorten it before saving. For a save conflict, choose **Keep a copy** or **Reload**.
- Go to definition and Find usages use your latest edits, even immediately after typing.
- Redis lists load one page at a time. Read-only MySQL and PostgreSQL tables support more efficient
  sequential paging, and PostgreSQL tables with enum keys can load the next page.
- Terminal output can resume from the last read position after a disconnect. If Settings, Git, Redis
  or Database fails to load, choose **Retry loading** to reopen the panel.
