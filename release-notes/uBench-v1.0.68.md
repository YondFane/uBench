# uBench 1.0.68

## 中文

- Worktree 目录已删除但仍被 Orca 等工具锁定时，关闭相关会话，右键点击侧栏条目，选择
  **删除 Worktree**。核对项目和路径，确认没有工具仍在使用后，点击 **解锁并清理**。
- 清理仅移除该条 Git 登记，保留本地分支和提交。若目录已恢复或锁已变更，uBench 会停止清理。

## English

- If a tool such as Orca still holds a lock after you delete a Worktree directory, close its
  sessions, right-click the sidebar entry and choose **Delete worktree**. Check the project and
  path, then choose **Unlock and clean up** once no tool is using it.
- Cleanup removes only that Git registration and keeps local branches and commits. uBench stops if
  the directory is restored or the lock changes.
