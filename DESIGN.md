# uBench interface / uBench 界面

## Direction / 设计方向

A quiet desktop workspace for terminals, projects and agents. The visual direction references the
restrained surfaces in
[Warp's design analysis](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/warp/DESIGN.md),
from [Awesome DESIGN.md](https://github.com/VoltAgent/awesome-design-md). This implementation uses
original application layouts, local fonts and existing icons. All assets are local.

面向终端、项目和 Agent 的安静桌面工作空间。视觉参考上述 Warp 设计分析中的克制表面处理。本实现使用独立应用布局、本地字体和现有图标，不嵌入第三方品牌或远程资源。

## Tokens / 设计变量

| Token / 变量         | Dark / 深色 | Light / 浅色 |
| -------------------- | ----------- | ------------ |
| Canvas / 画布        | #101116     | #f6f7fa      |
| Sidebar / 侧栏       | #16181e     | #f0f2f8      |
| Surface / 表面       | #1c1e27     | #ffffff      |
| Border / 边框        | #2a2d37     | #d8ddea      |
| Text / 文字          | #edf0f8     | #242838      |
| Secondary / 次要文字 | #b0b7ca     | #454e65      |
| Accent / 强调        | #78c6ff     | #205f97      |

The table shows Workbench, the default for new installations. Keep saved preferences. Workbench,
Black, Sandstone, Ocean and Moss have dark and light variants. Paper and Clear Sky always use light
interface colors. Select a palette from the preview cards under Settings → Appearance.
`src/lib/interface-themes.ts` supplies the `--ui-*` variables. The shared header and AI workbench
use `--wb-*` variables for task states and navigation. Terminal ANSI colors remain configurable
separately. Use system sans-serif for controls and monospace for paths and keyboard hints.

表格展示新安装时默认的工作台配色。保留用户已保存的偏好。工作台、暗黑、砂岩、深海和青苔均有深浅变体，纸白和晴空固定使用浅色界面。在设置 → 外观中通过预览卡片选择主题。
`src/lib/interface-themes.ts` 提供 `--ui-*` 变量。共用顶栏和 AI 工作台使用 `--wb-*`
变量区分任务状态和导航。终端 ANSI 配色独立可调。控件使用系统无衬线字体，路径和快捷键提示使用等宽字体。

## Navigation / 导航

- Keep the mode switch, project, branch and search in one shared header. Reserve space for native
  window controls. In a narrow window, preserve accessible names when labels collapse to icons.
- 两种模式共用顶栏，包含模式切换、项目、分支和搜索，并为原生窗口控件留出空间。窄窗口中将文字收起为图标时，保留无障碍名称。
- Keep the development panes mounted when switching to AI. Prevent focus and clicks on hidden
  controls. Return to the previous editor or terminal without discarding drafts or sessions.
- 切换到 AI 工作台时保留开发窗格，隐藏的控件不可获得焦点或接收点击。返回原编辑器或终端时保留草稿与会话。
- Use blue for development navigation and purple for AI tasks. Pair status colors with text or
  icons. Show the affected project, branch and scope before asking for confirmation.
- 开发导航使用蓝色，AI 任务使用紫色。状态颜色应搭配文字或图标。请在确认操作前显示受影响的项目、分支和范围。

## Components / 组件

- In-app close icons use an 18 px circular ×, gray by default and muted red on hover, with existing
  accessible names, disabled states and keyboard focus. Sidebar session rows reveal the circle only
  on hover or keyboard focus.
- 应用内关闭图标使用 18
  px 圆形 ×，默认灰色、悬停时柔和红色，保留原有无障碍名称、禁用状态和键盘焦点。侧栏会话行仅在悬停或键盘聚焦时显示圆形底色。
- Use a 43–56 px header, compact controls and one-pixel dividers. Inspector, sidebar footer and
  project quick-action icons share capsules with circular hover/selected states. Panel toggles
  retain 36 px targets, and sidebar section actions stay compact. Both reveal circular frames only
  on hover or keyboard focus. Settings close uses a compact circular button. Use accent sparingly
  for selected items and focus.
- 使用 43–56 px 顶栏、紧凑的控件和 1
  px 分隔线。工具面板、侧栏底部及项目快捷操作图标共用胶囊底座并采用圆形悬停／选中状态。侧栏开关保留 36
  px 点击区域，侧栏分区操作保持紧凑，两者仅在悬停或键盘聚焦时显示圆框。设置关闭采用紧凑的圆形按钮。强调色只突出选中项和焦点。
- The welcome page provides real project, terminal and chat actions. Disable unavailable actions and
  show only measured data and actual sessions.
- 欢迎页提供真实的项目、终端和聊天入口。不可用操作应禁用，不展示虚构指标或模拟会话。
- Preserve pane geometry, keyboard shortcuts, accessible names and visible focus. Respect
  reduced-motion preferences. Hide an inspector's column when it has no content.
- 保留窗格布局、快捷键、无障碍名称和可见焦点。遵循减少动态效果偏好。工具面板无内容时不占用列宽。
- Keep both language versions aligned. Use no external fonts, CDN scripts, decorative gradients or
  marketing illustrations.
- 中英文保持一致。不使用外部字体、CDN 脚本、装饰渐变或营销插画。
