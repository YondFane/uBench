# Packaging uBench / 打包 uBench

Run `pnpm install --frozen-lockfile` from the repository root first. Use the wrapper for your
current operating system. Each wrapper passes extra arguments to `scripts/package.mjs`.

先在仓库根目录运行 `pnpm install --frozen-lockfile`，再使用当前系统对应的脚本。脚本将额外参数传给
`scripts/package.mjs`。

| Task / 操作                         | Windows               | macOS                     |
| ----------------------------------- | --------------------- | ------------------------- |
| Preview the plan / 预览打包计划     | `package-dry-run.cmd` | `bash package-dry-run.sh` |
| Unsigned debug build / 未签名调试包 | `package-debug.cmd`   | `bash package-debug.sh`   |
| Local release build / 本地发行包    | `package-release.cmd` | `bash package-release.sh` |

Run the commands in this table from `packaging/`. The macOS debug wrapper builds the app bundle
only. For all options, run `pnpm desktop:build --help` from the repository root. Local builds do not
publish a GitHub release.

表中命令在 `packaging/` 目录运行。macOS 调试脚本只生成应用包。在仓库根目录运行
`pnpm desktop:build --help` 查看完整选项。本地打包不会发布 GitHub 版本。
