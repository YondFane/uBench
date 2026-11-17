# SwiftTerm resize cursor patch / SwiftTerm 缩放光标补丁

The patch applies to SwiftTerm 1.20.0, revision `5d14406844143538cd8f8851d2d8a67c1fe443e5`,
[Buffer.swift](https://github.com/migueldeicaza/SwiftTerm/blob/5d14406844143538cd8f8851d2d8a67c1fe443e5/Sources/SwiftTerm/Buffer.swift).
The upstream MIT notice is retained in `LICENSE` and in packaged applications.

补丁应用于上述固定版本的 `Buffer.swift`，保留 `LICENSE` 中的上游 MIT 声明，应用包也继续包含该许可。

The row-growth loop shadows the cursor property with its index. Using `self.y` and discarding the
unused loop index preserves blank rows below the cursor while still pulling history when the cursor
is at the bottom. Both Mac build/test helpers apply `scripts/swiftterm-resize-patch.py` before
compiling. Changed pins, unknown sources and redirected checkouts stop the build; read-only modes
are preserved and repeated application is safe.

增加行数的循环用循环索引遮蔽了光标属性。改用 `self.y`
并忽略未使用的循环索引，可保留光标下方空白，同时保留光标在底部时拉取历史的行为。两个 Mac 构建／测试脚本在编译前应用补丁。锁定版本变化、未知源码或检出重定向均停止构建；保留只读权限，支持重复应用。

- Original / 原始 SHA256: `c3961ac379e51bb4a5eaf958c247b1e3a6298361d90579fe51ac38b6f09c98f6`
- Patched / 修补 SHA256: `1c9a20098d289f543ff9c5646bbd64e416775a4a17e7446945f8bb1d09687784`

`shared/fixtures/terminal-macos-growth-cursor.json` reduces the actual Intel trace at events 112,
116 and 117. It retains complete packet bytes and report provenance. Expected states come from the
production xterm frame writer, not a post-fix native capture. Five Swift parser regressions cover
that transition, repeated growth, history, bottom cursors and growth without history. Linux parser
checks do not establish macOS window acceptance. Shared Bash prompt fragments remain under #53.

上述样例缩减自真实 Intel 追踪的 112、116、117 号事件，保留完整包字节及报告来源。预期状态来自生产 xterm 帧写入器，不是修复后的原生截图。五项 Swift 解析器回归覆盖该转换、反复增高、历史、底部光标及无历史增高。Linux 解析检查不代表 macOS 窗口验收；共用 Bash 提示符残留仍由 #53 跟踪。
