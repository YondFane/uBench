# uBench 1.0.93

## 中文

- 在 Codex 输入框点击盾牌，选择**完全访问**并确认即可立即切换。若正在执行，运行中的命令可能停止。确认中断后，Codex 会在原会话继续任务。

- 拖动排队消息左侧的排序图标或点击上下箭头调整顺序。点击纯文字消息旁的**引导**，可将它直接发给当前轮次，保留输入框中的草稿。

- 执行记录会单独统计搜索无匹配、Git 有差异和请求被拒绝。展开失败的命令可查看错误详情。在 Windows 临时仓库遇到 pnpm 依赖读取错误时，可点**复制安装命令**，在锁文件相同的新副本中安装后重试。

- 修复了上一轮结束后立即继续对话或切换权限时，偶尔仍提示会话或目录被占用的问题。

## English

- In the Codex composer, click the shield and confirm **Full access** to switch immediately. Running
  commands may stop. Once the interruption is confirmed, Codex continues in the same session.

- Drag a queued message by its handle or use the arrows to reorder it. Click **Steer** beside a
  text-only message to send it to the current turn while keeping your draft.

- Activity counts searches with no matches, Git differences and declined requests separately. Expand
  a failed command for details. If a temporary checkout on Windows cannot read a pnpm dependency,
  click **Copy install command**, run it in a fresh checkout with the same lockfile and retry.

- Fixed occasional session or directory busy errors when continuing a conversation or switching
  permissions immediately after a turn ends.
