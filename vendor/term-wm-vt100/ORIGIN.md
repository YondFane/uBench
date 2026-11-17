# Terminal replay parser / 终端回放解析器

Unmodified files come from `term-wm-vt100 0.16.2-patch7`, under the retained MIT license in
`LICENSE`. Original package: https://crates.io/crates/term-wm-vt100/0.16.2-patch7 Upstream:
https://github.com/jzombie/term-wm-vt100/tree/4cdd2b82cf63b93e6907ed45128b55e6cc7f626d Published
crate SHA-256: `762b2c3aad638a9227dc22442dbf0670d7eb88a932fb55d5fbd35c9eb639793e`.

未修改的文件来自 `term-wm-vt100 0.16.2-patch7`，适用 `LICENSE`
中保留的 MIT 许可。上列链接及摘要标明原软件包和上游源码。

Local patches / 本地补丁：

- `src/grid.rs`: retain written or styled rows below the cursor during normal-screen width reflow;
  trim only trailing default padding. Height-only shrinking also retains the tail in history. When
  widening, keep the active wrapped line's physical rows so a shell's old-row-count redraw cannot
  overwrite preceding output. Reflow history and the live viewport separately, keeping historical
  prefixes outside a later full-screen repaint and enforcing the configured history capacity. Cursor
  movement alone must not erase retained output. The normal-history capacity setter trims excess
  older rows and clamps its viewport offset without replacing decoder state or the alternate buffer.
  Confirmed POSIX PTYs also retain active physical rows while narrowing, preserve wrap metadata and
  clear half a wide glyph at a clipped margin. The explicit cursor-line policy leaves the existing
  ConPTY and default-parser reflow behavior intact.
- `src/screen.rs`: expose the normal-grid cursor-line resize policy while keeping alternate-screen
  matrix resizing; check whether a wide glyph fits before both wrapping policies, avoiding
  one-column margin underflow. Raw PTY bytes remain unchanged.

- `src/grid.rs`：正常屏幕改变列宽并重排时，保留光标下方已写入或带样式的行，仅裁掉末尾默认填充；仅缩小高度时也将末尾保留在历史中。变宽时保留当前软换行行的物理行，避免 shell 按旧行数重绘时覆盖先前输出。历史与当前视口分别重排，避免后续整屏重绘覆盖历史前缀，并遵守配置的历史容量上限。仅移动光标不能删除保留输出。正常历史容量设置器裁掉超出的较早行并收紧视口偏移，不替换解码状态或备用缓冲区。确认网格的POSIX
  PTY变窄时也保留活动物理行，保持软换行元数据，并清除裁剪边界上的半个宽字符。显式光标行策略保留现有ConPTY和默认解析器重排行为。
- `src/screen.rs`：提供正常网格的光标行缩放策略，备用屏幕仍按矩阵缩放；两种换行策略均先检查宽字符能否放入，避免单列边距下溢；原始 PTY 字节不变。

Host regressions live in `crates/utermd-local/src/daemon.rs`; the fixture retains the identity and
scope of captured Mac and Windows packets, including authenticated Windows trailing host reads.
Model regressions do not replace native acceptance.

宿主回归位于
`crates/utermd-local/src/daemon.rs`；样例保留真实 Mac／Windows 包及已认证 Windows 宿主尾部读取的来源身份和范围。模型回归不能代替原生验收。
