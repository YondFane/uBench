# uBench installer / uBench 安装器

Install the stable [uBench desktop app](https://github.com/YondFane/uBench) on macOS or Windows x64.
Use Node.js 22.13 or newer and a connection to GitHub. If you already have the app, use **Settings →
Software update**.

在 macOS 或 Windows x64 上安装稳定版
[uBench 桌面应用](https://github.com/YondFane/uBench)。需要 Node.js
22.13 或更高版本，并能访问 GitHub。已有安装请使用**设置 → 软件更新**。

## Install / 安装

```sh
npx @yondfane/ubench-install
```

You can also run `pnpm dlx @yondfane/ubench-install`. On Windows, follow the installer prompts. On
macOS, open `~/Applications/uBench.app` after installation.

也可运行 `pnpm dlx @yondfane/ubench-install`。Windows 请按安装向导操作。macOS 安装完成后打开
`~/Applications/uBench.app`。

## Help / 帮助

```sh
npx @yondfane/ubench-install --help
```

Help does not start installation. Installing or removing this npm package globally only manages the
`ubench-install` command.

查看帮助不会启动安装。全局安装或移除此 npm 包仅管理 `ubench-install` 命令。
