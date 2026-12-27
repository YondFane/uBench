# uBench 1.1.2

## 中文

- 在 AI 工作台点击回复里的文件链接或文件树中的文件，即可在会话旁分栏阅读。拖出文件标签可独立查看，点**移回会话**可返回原来的阅读位置。
- 重新载入会话时保留新输入和待发送图片。即使已经追问，也可以在较早的 Codex 轮次上点**重新核对**找回中断后的回复。
- 在**设置 → 工作区**删除逻辑工作区时，可将项目移至其他工作区，或仅移除项目关联。两种方式都保留磁盘文件。
- 在 API 调试中点**导入请求**可粘贴含 Cookie 的多行 cURL 命令。收藏前可核对敏感字段的处理结果。
- Git 回滚前会再次检查选中文件。确认后文件内容有变化时，回滚会停止。历史搜索会在切换筛选条件时停止旧查询。
- 修复了切换笔记本时撤销结果丢失、终端反复重连和脚本停止对象不匹配的问题。SQL 格式化保留行注释后的换行，Redis 删除字段前会核对最新值。

## English

- In the AI workbench, click a file link in a reply or a file in the tree to read it beside the conversation. Drag its tab out to read in a separate window, then choose **Move back to chat** to keep your place.
- Reloading a conversation preserves new text and pending images. Choose **Check again** on an earlier Codex turn to recover an interrupted reply, even after a follow-up.
- When deleting a logical workspace in **Settings → Workspace**, move its projects to another workspace or remove only their links. Both options keep the files on disk.
- In the API client, choose **Import** to paste a multiline cURL command with cookies. Review how sensitive fields are handled before saving a favorite.
- Git rechecks selected files before rollback and stops if their contents changed after confirmation. Changing history filters stops the previous search.
- Switching notebooks preserves edits made with Undo. Terminals avoid duplicate reconnects, and Stop targets the displayed script. SQL formatting preserves newlines after line comments, and Redis checks the latest value before deleting a field.
