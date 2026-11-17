# SwiftTerm wrapped Unicode search patch / SwiftTerm 跨行中文搜索补丁

`SearchLineCache.swift` and `LICENSE` come from SwiftTerm 1.20.0, revision
`5d14406844143538cd8f8851d2d8a67c1fe443e5`:
[upstream source](https://github.com/migueldeicaza/SwiftTerm/blob/5d14406844143538cd8f8851d2d8a67c1fe443e5/Sources/SwiftTerm/SearchLineCache.swift).
The MIT copyright and permission notice are retained in `LICENSE` and in the packaged SwiftTerm
license.

`SearchLineCache.swift` 与 `LICENSE`
来自上述固定版本，保留 MIT 版权和许可声明；应用包继续包含 SwiftTerm 许可文件。

The single code change requires `lastCell.width == 1` instead of `<= 1` when removing an unused
right-margin cell before a wrapped wide character. A width-zero continuation belongs to the previous
wide character and must not remove that character from the searchable text. Terminal cells and
rendered output are unchanged.

唯一代码修改是在移除宽字符换行前未使用的行尾格时，要求 `lastCell.width == 1`，而不是
`<= 1`。宽度为零的延续格属于前一个宽字符，不能从搜索文本中删除该字符。终端单元格和显示输出不变。

Both Mac build/test helpers resolve the locked packages and call `scripts/swiftterm-search-patch.py`
before compiling. It accepts only the original or already patched source, preserving unknown local
changes. It checks the pin and these SHA256 digests:

两个 Mac 构建／测试脚本在编译前解析锁定依赖并执行补丁脚本。脚本只接受原始源码或已修补源码，拒绝覆盖未知修改，并核对锁定版本及以下摘要：

- Original / 原始：`b5af5ee373839691bf1abf7ef22295fcb076842b08bbbabb52f90ab8a11abe4a`
- Patched / 修补：`2de2689bdc5a4b69ab47bc9c7f5bf7758ab743d9d62e9428ede97c46570e914b`
