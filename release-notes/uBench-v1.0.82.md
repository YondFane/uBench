# uBench 1.0.82

## 中文

- 任务开发结束后默认只运行本地验收。在**任务中心**或**变更审查**点击**人工确认合入**，核对分支、差异和提交信息后选择**确认并合入**。应用会自动保存未提交的改动，合入本地分支后再次验收。

- 需要第二份意见时，在任务详情点击
  **AI 审查**。也可以点击任务输入框下方的**高级设置**，选择自动请求 AI 审查的合入模式。

- 只想保留文档或分析结果时，在任务详情选择**仅确认完成**。文件保存在任务分支，目标分支保持不变。

- 右键点击 Git 分支时，菜单只显示可用操作，省去顶部的分支名。悬停在分支行上可查看完整名称，也可选择**复制名称**。

## English

- Tasks now run only local checks by default after development. In **Tasks** or **Change review**,
  select **Review and merge**, inspect the branches, diff and commit message, then choose **Confirm
  merge**. uBench commits pending changes and repeats the check after merging locally.

- For a second opinion, select **AI review** in the task details. To request reviews automatically,
  choose an AI merge mode in **Advanced settings** below the task input.

- To keep documents or analysis results on the task branch, select **Finish without merging** in the
  task details. The target branch stays unchanged.

- Right-click a Git branch to see only available actions, without a branch name heading. Hover over
  the row to see the full name or choose **Copy name**.
