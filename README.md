<p align="center">
  <img src="site/icon.svg" width="64" height="64" alt="uBench" />
</p>

# uBench

**Your project. All together.**

A developer workbench for projects, coding agents, Git and remote development on Windows and macOS.

uBench was previously called uTerm. Use **Settings → Software update** to upgrade an existing
installation. Keep terminals, code, run tasks and data connections beside the project they belong
to.

**[Download uBench](https://yondfane.github.io/uTerm/?lang=en#download)** ·
[Explore the website](https://yondfane.github.io/uTerm/?lang=en) · [简体中文](README.zh-CN.md) ·
[Feature guide](docs/features.md)

![uBench on Windows with a sample project, split terminals, Git changes and a Worktree](site/media/workspace.png)

_An actual Windows workspace with a disposable sample project and real local shell sessions._

[Download](#download) · [Quick start](#quick-start) · [Workflows](#what-you-can-do) ·
[Install commands](#one-line-installation) · [Development](#development) ·
[License & feedback](#license-and-feedback)

## Download

| Your device         | Installer                                                                  |
| ------------------- | -------------------------------------------------------------------------- |
| Windows x64         | [Windows · .exe](https://yondfane.github.io/uTerm/?lang=en#download)       |
| macOS Apple Silicon | [Apple Silicon · .dmg](https://yondfane.github.io/uTerm/?lang=en#download) |
| macOS Intel         | [Intel · .dmg](https://yondfane.github.io/uTerm/?lang=en#download)         |

The website finds the matching installers from the latest stable release. You can also choose an
installer on [GitHub Releases](https://github.com/YondFane/uTerm/releases/latest). Desktop
installers need no Node.js or Rust; downloads require GitHub access.

macOS builds are not Apple-notarized. First launch may require approval in **System Settings →
Privacy & Security**. On Windows, follow the installation wizard.

Installers and in-app updates use the public `YondFane/uTerm` repository and require no GitHub
account.

## Quick start

1. **Add your project.** Open uBench, choose **Add project** and select a local folder. Existing Git
   Worktrees appear under their project.
2. **Open a session.** Start a terminal, or enable an installed Agent CLI in **Settings → Agent**.
   Right-click a session and choose **Group with …** to work in split panes. Each Agent CLI uses its
   own authentication.
3. **Run and review.** Open **Java build and run**, **Python run** or **Frontend run** from the
   bottom of the left rail. Review output below the editor and inspect changes in **Git** on the
   right.

Quitting detaches the window while local sessions keep running. Reopen to reconnect; **Close
Session** terminates the selected process.

Hover over the project or Worktree title for its full path and right-click it to copy the path. The
main toolbar extends to the window’s right edge, above the editor, tool panel and right-hand tool
rail. It is 42 px high, matching the width of both side rails. Agent and Settings are at its right
end.

Drag the divider below the toolbar to resize the left list. The workspace controls and project title
stay in place.

Agent installation, configuration, Hooks and notifications are in **Settings → Agent**. Select a
supported Agent to view its usage below the configuration controls. See
[Agent setup](docs/features.md#agents-and-settings), [TRAE CLI](docs/features.md#trae-cli) and
[notifications without Hooks](docs/features.md#notifications-without-hooks).

Drag the lower-right corner of Settings to resize it. Open **Settings → General → Terminal** for
cursor, scrollback and copy-on-selection preferences.

Open **Settings → Development tools** for the Database components, Maven settings and Java
development tools tabs. The Maven tab opens the system-wide form directly. Use the plus button
beside **Databases** to add a connection.

## What you can do

| Keep the work together | In uBench                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Projects & Agents**  | Organize terminals and Agents by workspace, project and Git Worktree. Split panes for parallel tasks.                     |
| **Build & run**        | Build Java with Maven; run Java, Python and frontend projects with searchable logs and stop/restart controls.             |
| **Files & Git**        | Review diffs and commits, edit files with conflict checks and draft recovery, preview PDF and Markdown with local images. |
| **Remote & data**      | Open SSH/SFTP, browse Redis, and query MySQL, PostgreSQL, Oracle, Elasticsearch and MongoDB.                              |

File type icons appear in the file tree, Git change lists, comparison file lists, and file and diff
tabs.

Open **Git history** from the bottom left for branches and commits. The **Git** button on the right
shows only the selected project or Worktree's uncommitted changes.
[Git history guide](docs/features.md#git-commit-history).

Select **Linked diff** in the diff toolbar to follow changes between two independently laid-out
columns. Drag between the line numbers to resize either column. Select **Git file header** to see
the original header lines. [Diff guide](docs/features.md#expanded-git-diffs).

Check files in **Git → Changes**, expand **Commit**, and submit to the current local branch.
[Git commit guide](docs/features.md#commit-selected-git-changes).

Use **Project search** in the toolbar, or press Cmd+Shift+F on macOS or Ctrl+Alt+F on Windows and
Linux, to search the selected local project or Worktree. Preview a result and open it in the editor.
[Project search guide](docs/features.md#project-search).

With PyCharm detected, choose **Working directory → Open in PyCharm** to open the selected local
project or Worktree.

In the file tree, New file opens a dialog for the file name. Delete opens a confirmation dialog for
files and folders. File tabs wrap onto new rows at their natural width. A name is shortened only
when its tab cannot fit on a row. The file-tab context menu can close all, other, left or right file
tabs.

In a local Git project, the file editor shows the author, time and subject for the cursor line. Use
**Git line history** in the file toolbar to toggle it.
[File editor guide](docs/features.md#view-the-current-lines-git-commit).

Select **All** in the sidebar and right-click a project to assign it to a color group. Color groups
appear above Pinned, Active, Git changes and the collapsible workspace groups. Hover over a color
group heading to clear all its marks. Use the SSH, Redis or Database category to browse its
connections across all workspaces. The icon rail stays 42 px wide as you resize or collapse the
sidebar list. Click a navigation category or use Ctrl+B (Cmd+B on macOS) to reopen the list.

The top bar and surrounding tools follow the selected sidebar category. Project tools are available
in **All** and **Projects and sessions**. Open an SSH connection to browse its remote files.

In Notepad, use the right-hand contents pane to jump between Markdown headings.
[Notepad guide](docs/features.md#navigate-markdown-headings).

Open **Global configuration** below **Notepad** to browse Claude Code and Codex skills and rules in
a compact resource list beside the editor.
[Global configuration guide](docs/features.md#global-agent-configuration).

**Run tasks stay with their projects.** The resizable bottom panel shows logs while the editor,
terminal and inspector remain available above it. Open **Configure** in the panel header to edit
launch settings in a dialog. Select a running task from the list on the left to show its highlighted
log on the right. Closing the panel leaves the process running.
[Run panel guide](docs/features.md#run-panel-and-frontend-scripts).

- **Java:** Maven builds, Spring Boot development runs and JAR launches. Full JDK 8/11/17/21 and
  Maven tools install on demand. [Java and Maven guide](docs/features.md#java-and-maven-builds).
- **Python:** Scripts, modules, FastAPI, Flask and Django using your Python 3 or virtual
  environment. Prepare Python and project dependencies separately.
  [Python and logs guide](docs/features.md#python-projects-and-logs).

The interface supports English and Simplified Chinese, six palettes, configurable fonts and keyboard
shortcuts. Data tools default to read-only with guarded editing. SQL and MongoDB require Java 17+
and the selected drivers, managed on demand; Elasticsearch needs no additional runtime.

[Read the full feature guide](docs/features.md) for usage, limits and platform validation.

### See the workflow

[Open the five-step workspace tour](https://yondfane.github.io/uTerm/media/tour.html?lang=en) ·
[Watch the 30-second tour](site/media/workflow.mp4)

The tour annotates the actual Windows screenshot above. It is a screenshot tour rather than a
continuous recording, with no model requests or remote-server connections.
[Media details](site/media/README.md).

## One-line installation

macOS · Terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/YondFane/uTerm/release/scripts/install/install.sh | bash
```

Windows x64 · PowerShell:

```powershell
irm https://raw.githubusercontent.com/YondFane/uTerm/release/scripts/install/install.ps1 | iex
```

With Node.js 22.13 or newer:

```sh
npx @yondfane/uterm-install
```

`pnpm dlx @yondfane/uterm-install` also starts the desktop installer. A global npm installation
manages the `uterm-install` command only, not the desktop app. Run `uterm-install --help` for
options.

The macOS script installs to `~/Applications/uBench.app` without sudo or launching the app. Existing
installations are preserved; use in-app updates. Downloads support bounded retries and verified
cache reuse when the stable feed supplies size and SHA-256.
[Installer details](docs/features.md#one-line-installation).

## Development

Built with **Tauri · React · TypeScript · Rust · xterm.js**, with WebGL terminal rendering. The
editor uses CodeMirror, with Lezer syntax highlighting for Notepad's Markdown code blocks.

Start with the [development guide](docs/development.md) for setup, commands, repository layout,
validation and releases. Follow [AGENTS.md](AGENTS.md) and the
[documentation writing rules](docs/writing-rules.md) when contributing. Use the project's
Prettier/rustfmt and run `pnpm format` and `pnpm format:check` before committing.

## License and feedback

uBench is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE), free for its
permitted uses. Commercial uses outside those already permitted require separate written
authorization; see [NOTICE](NOTICE) for terms and the authorization contact. Third-party components
retain their licenses.

[Report a bug or request a feature](https://github.com/YondFane/uTerm/issues/new). Include your OS,
uBench version and steps to reproduce the issue.
