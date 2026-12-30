<p align="center">
  <img src="site/icon.svg" width="64" height="64" alt="uBench" />
</p>

# uBench

uBench is a desktop developer workbench for Windows and macOS. Organize terminals and coding agents
by project, search and review changes, and keep Java, Python and frontend runs in view.

For existing installations, use **Settings → Software update**.

**[Download uBench](https://yondfane.github.io/uBench/?lang=en#download)** ·
[Explore the website](https://yondfane.github.io/uBench/?lang=en) · [简体中文](README.zh-CN.md) ·
[Feature guide](docs/features.md)

![uBench workspace with a Git Worktree, the code editor and uncommitted files](site/media/workspace.png)

_uBench desktop app on Linux, with the Harbor API sample project._

[Download](#download) · [Quick start](#quick-start) · [Workflows](#what-you-can-do) ·
[Install commands](#one-line-installation) · [Development](#development) ·
[License & feedback](#license-and-feedback)

## Download

| Your device         | Installer                                                                   |
| ------------------- | --------------------------------------------------------------------------- |
| Windows x64         | [Windows · .exe](https://yondfane.github.io/uBench/?lang=en#download)       |
| macOS Apple Silicon | [Apple Silicon · .dmg](https://yondfane.github.io/uBench/?lang=en#download) |
| macOS Intel         | [Intel · .dmg](https://yondfane.github.io/uBench/?lang=en#download)         |

The website finds the matching installers from the latest stable release. You can also choose an
installer on [GitHub Releases](https://github.com/YondFane/uBench/releases/latest). Desktop
installers need no Node.js or Rust; downloads require GitHub access.

macOS builds are not Apple-notarized. First launch may require approval in **System Settings →
Privacy & Security**. On Windows, follow the installation wizard.

Installers and in-app updates use the public `YondFane/uBench` repository and require no GitHub
account.

If the Dock icon stays red after an update,
[pin the updated app again](docs/features.md#stable-releases).

## Quick start

1. **Add your project.** Open uBench, choose **Add project** and select a local folder. Existing Git
   Worktrees appear under their project.
2. **Open a session.** Start a terminal, or enable an installed Agent CLI in **Settings → Agent**.
   Right-click a session and choose **Group with …** to work in split panes. Each Agent CLI uses its
   own authentication.
3. **Run and review.** Choose **Run project** in the bottom bar, then select Java, Python or
   Frontend. Review output below the editor and inspect changes in **Git** on the right.

4. **Switch workbenches.** Click the **AI workbench** sparkle at the left of the top bar. Click the
   terminal icon in the same spot to return to your terminal or editor with drafts intact. Alt+A on
   Windows or Option+A on macOS switches in either direction. Open **Search features or files**
   with Ctrl+K or Command+K. Leave the search box empty to see all tools.

Install JDT LS or Pyright in **Settings → Development tools → Code navigation**. Open a Java or
Python file and choose **Trust project and enable** for a local project you trust. Navigation starts
automatically the next time you open a supported file there. **Find usages** keeps the results open
below the editor as you jump between matches.
[Code navigation guide](docs/features.md#java-and-python-code-navigation)

Quitting detaches the window while local sessions keep running. Reopen to reconnect; **Close
Session** terminates the selected process.

Hover over the project or Worktree title for its full path and right-click it to copy the path. The
main toolbar extends to the window’s right edge, above the editor, tool panel and right-hand tool
rail. It is 42 px high, matching the width of both side rails. Open Agent management from the left
rail and Settings from the top right.

Project names in both sidebars default to 12 px. The selected name appears slightly heavier.
To resize project and Worktree names in Development, change **Interface font size** in
**Settings → Appearance → Fonts and layout**.

**Settings → Appearance → Toolbar style** switches both side rails and the bottom bar between
**Icons and text** and **Icons only**. The bottom bar keeps CPU usage, memory in use and free disk
space visible in either style.

Drag the divider below the toolbar to resize the left list. The workspace controls and project title
stay in place. In the left rail, a thin line marks the start of the tool group at **SSH
connections**.

Select **All** or **Projects and sessions** to return to the local project from a connection
workbench. Running sessions stay available in their connection category.

Agent installation, configuration, Hooks and notifications are in **Settings → Agent**. Select a
supported Agent to view its usage below the configuration controls. See
[Agent setup](docs/features.md#agents-and-settings), [TRAE CLI](docs/features.md#trae-cli) and
[notifications without Hooks](docs/features.md#notifications-without-hooks).

Drag the lower-right corner of Settings to resize it. Open **Settings → General → Terminal** for
cursor, scrollback and copy-on-selection preferences.

Open **Settings → Development tools** for database components, Maven, Java, code navigation and
Node.js / Python defaults. In **Maven settings**, choose **Download and use** to install and select
managed Maven for projects that inherit the system-wide settings. Use the plus button beside
**Databases** to add a connection.

## What you can do

### Work with AI

Open the **AI workbench** from the top bar. Choose a workspace and project on the left. Select a
conversation or start one with Ctrl+N or Command+N. Check the directory and permissions, attach a
file with `@` and press Enter. Continue in the same conversation or queue follow-ups. The agent
works in the selected directory without a separate acceptance or merge step.

Drag conversation tabs to reorder them. Right-click a tab or chat to search messages, split the view
or close the tab. Reopen a conversation from the left sidebar. Closing its tab keeps drafts and
running turns. In a split view, both panes share the file sidebar. Select a pane, then click a
file to open it there. Switching panes keeps the sidebar in place.

Click **Panels** at the top right to open the sidebar on its last tab. Click again to hide it. The
gear opens **Settings** without leaving the conversation. Choose **Appearance → Fonts and layout →
AI chat font size** to adjust messages and the composer.

Use **More actions** to move the sidebar to either side. In the **File explorer**, browse the
project or reopen up to five recent previews from the conversation directory. Under **Changed
files**, choose a view and click a file to compare versions. Check files to show **Roll back** and
**Commit** at the bottom.

Open files from replies or the file tree in tabs beside the conversation. Drag a file tab to reorder
it, drag it outside the window to read separately or drag it back to a conversation in the same
working directory. Drag the divider to resize the preview or choose **Read at full width**. Narrow
panes use the full width automatically. Toggle **Panels** to browse files without closing the
document. Press Esc in the file list to hide the sidebar or in the reader to close the current tab.

Both workbenches filter changes using the project's `.gitignore`. Click the hidden count to inspect
matching tracked changes. A diff below a reply covers that turn. Click **Terminal** at the top of
the sidebar to open a shell below the composer. Commands you enter there run with your local user
permissions.

Select **AI workbench** in the top bar to return to project conversations. In Development, use
**Recent activity** to reopen tools and read saved suggestions. Before sending anything to a CLI,
check for sensitive content. The CLI uses your local permissions.

[Workbenches, safeguards and limits](docs/features.md#development-and-ai-workbenches)

### Projects, terminals and agents

Group local projects by workspace, pin frequent projects or assign color groups. Keep a separate set
of sessions for each Git Worktree. Split the terminal to work in parallel and reconnect to
background sessions when you reopen the app.

Use the workspace menu to add a directory workspace that discovers projects from a root folder.
Right-click a project to copy it to another directory workspace.

Select **+** beside the workspace name, then **Clone Git repository…**. A directory workspace saves
the project under its root. In a logical workspace, choose the parent folder before cloning.
[Directory workspace guide](docs/features.md#directory-workspaces)

Launch an installed coding agent alongside your shells. Open **Global configuration** to browse
Claude Code and Codex skills and rules.
[Agent configuration guide](docs/features.md#global-agent-configuration)

### Project search and files

Open **Project search** from the top bar or the **Files** panel. On macOS use `Cmd+Shift+F`, and on
Windows or Linux use `Ctrl+Alt+F`. Search file contents or names in the current project or Worktree,
filter by file pattern and see syntax highlighting in the matches and the read-only preview. Press
Enter to open the selected line. Drag the title bar to move the dialog, the corner to resize it, or
the divider to adjust the result and preview panes.
[Project search guide](docs/features.md#project-search)

![Project search for load_workspace, with highlighted Python matches and a line preview](site/media/project-search.png)

Use the file tree to open and edit code with conflict checks and draft recovery. Preview Markdown
and PDF in tabs. Use Notepad's outline to navigate longer Markdown notes.

Select **File structure** in the left rail to browse and jump to declarations in the active editor
tab. [File structure guide](docs/features.md#file-structure)

### Git changes and history

Click a changed file to open the side-by-side diff. Choose **Linked diff** to connect corresponding
changes across the two columns, then drag between the line numbers to resize either side. Long lines
scroll horizontally by default. Select **Word wrap** in the diff toolbar to wrap them. In
**Changes**, select files to commit or roll back together.
[Diff guide](docs/features.md#expanded-git-diffs)
[Commit selected files](docs/features.md#commit-selected-git-changes)

![Linked Git diff with line numbers in the center and bands connecting the changed Python lines](site/media/git-diff.png)

Open **Git history** to browse branches, commits and the selected commit's files in three resizable
panes. Select another branch to see which commits the current checkout contains.
[Git history guide](docs/features.md#git-commit-history)

Right-click a branch and choose **Merge into current branch…** to merge it into the current
checkout.

If Git reports conflicts, choose **Resolve conflicts** in Changes. Pick each side by block, edit the
combined result, then save and stage it. Review all staged files before continuing the merge.
[Conflict editor guide](docs/features.md#resolve-merge-conflicts-visually)

Reset the current branch from a commit's menu, or review a protected force push from a local
branch's menu.
[Branch reset and push guide](docs/features.md#reset-a-branch-and-review-a-force-push)

![Git history with branches on the left, the commit graph in the middle and files on the right](site/media/git-history.png)

### Build, run and inspect logs

Open the Java, Python or Frontend tool, then choose **Configure** to set up the project. Run Maven
builds, Spring Boot or a JAR, use a Python interpreter or virtual environment, or run an npm, pnpm,
Yarn or Bun project script.

The bottom panel lists running tasks on the left and shows the selected task's color-highlighted
output on the right. Use it to switch tasks, stop a process or open a local server link in the logs.
Closing the panel leaves the process running.
[Run panel guide](docs/features.md#run-panel-and-frontend-scripts)

![Running tasks panel showing the Harbor Dashboard task and its local server URL](site/media/run-tasks.png)

Open **Services** in the run panel to start a group of local projects in dependency order. Use
**Logs** to filter their output by service, level or trace ID, jump to source or open a URL as a
draft in the **API client**. The API client also opens from the right rail and imports cURL, `.http`
and OpenAPI requests. It uses `lossless-json` to preserve integer IDs in OpenAPI examples.
[API, services and logs guide](docs/features.md#api-client-service-groups-and-logs)

### Remote access and data

Use system OpenSSH and SFTP to work with remote shells and files. Browse Redis, run SQL queries and
inspect Elasticsearch or MongoDB. Data tools start in read-only mode. SQL and MongoDB use Java 17+
and the corresponding drivers. [Full feature guide](docs/features.md)

Set **Environment** to **Prod** in the database connection dialog to mask common sensitive fields
and require a time-limited write authorization.
[Production protection guide](docs/features.md#production-database-protection)

### See the workflow

[Open the five-screen tour](https://yondfane.github.io/uBench/media/tour.html?lang=en) ·
[Watch the 30-second screenshot tour](site/media/workflow.mp4) ·
[Media details](site/media/README.md)

## One-line installation

macOS · Terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/YondFane/uBench/release/scripts/install/install.sh | bash
```

Windows x64 · PowerShell:

```powershell
irm https://raw.githubusercontent.com/YondFane/uBench/release/scripts/install/install.ps1 | iex
```

With Node.js 22.13 or newer:

```sh
npx @yondfane/ubench-install
```

You can also run `pnpm dlx @yondfane/ubench-install`. To see the options without starting the
installer, run `npx @yondfane/ubench-install --help`. A global npm installation only manages the
`ubench-install` command.

The macOS script installs to `~/Applications/uBench.app` without sudo or launching the app. Existing
installations are preserved; use in-app updates. Downloads support bounded retries and verified
cache reuse when the stable feed supplies size and SHA-256.
[Installer details](docs/features.md#one-line-installation).

## Local control

In **Settings → Local control**, allow local CLI control and create a launcher. Add its directory to
`PATH`, keep the app running and run `ubench sessions list` to list sessions. Copy a
`ubench://session/…` link from the session menu to select an existing session.

## Development

Built with **Tauri · React · TypeScript · Rust · xterm.js**, with WebGL terminal rendering. The
editor uses CodeMirror, with Lezer syntax highlighting for Notepad's Markdown code blocks.

Follow the [development guide](docs/development.md) to set up the project, then run
`pnpm ubench:dev` to start the desktop app. The guide also covers repository layout, validation and
releases. Follow [AGENTS.md](AGENTS.md) and the [documentation writing rules](docs/writing-rules.md)
when contributing. Use the project's Prettier/rustfmt and run `pnpm format` and `pnpm format:check`
before committing.

The development guide covers `pnpm test:services java`, `pnpm test:services mysql`,
`pnpm test:services redis`, `pnpm check:clippy` and `pnpm report:bundle`. The native startup and
resize workflow uses the probes in `qa/native/` on disposable Windows and macOS runners.

The main window and detached reader load separately. Run `pnpm report:bundle` to inspect the static
JavaScript dependencies for each window.

An isolated Linux desktop check is available with `python3 qa/workbench/run.py navigation --build`.
See [dependencies and scenarios](docs/development.md#workbench-desktop-checks).

The repository skills cover [commits and pushes](.agents/skills/ubench-commit/SKILL.md) and
[stable releases](.agents/skills/ubench-release/SKILL.md).

## License and feedback

uBench is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE), free for its
permitted uses. Commercial uses outside those already permitted require separate written
authorization; see [NOTICE](NOTICE) for terms and the authorization contact. Third-party components
retain their licenses.

[Report a bug or request a feature](https://github.com/YondFane/uBench/issues/new). Include your OS,
uBench version and steps to reproduce the issue.
