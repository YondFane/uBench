---
title: uBench feature guide
status: active
type: reference
created: 2026-09-24
updated: 2026-12-31
---

# uBench feature guide

[简体中文](features.zh-CN.md) · [Download and quick start](../README.md) ·
[Development](development.md)

**Contents**

- [Product scope](#product-scope)
- [Development and AI workbenches](#development-and-ai-workbenches)
- [Project website](#project-website)
- [Installation](#installation)
- [Workspaces and sessions](#workspaces-and-sessions)
- [SSH and remote files](#ssh-and-remote-files)
- [Redis connections and workbench](#redis-connections-and-workbench)
- [Files and source control](#files-and-source-control)
- [Notepad](#notepad)
- [Global agent configuration](#global-agent-configuration)
- [Run panel and frontend scripts](#run-panel-and-frontend-scripts)
- [API client, service groups and logs](#api-client-service-groups-and-logs)
- [Java and Maven builds](#java-and-maven-builds)
- [Python projects and logs](#python-projects-and-logs)
- [Java and Python code navigation](#java-and-python-code-navigation)
- [Agents and settings](#agents-and-settings)
- [Interface](#interface)
- [Architecture](#architecture)
- [Validation and limits](#validation-and-limits)
- [Database connections and optional components](#database-connections-and-optional-components)

## Product scope

uBench is a developer workbench for Windows and macOS. Local terminal and Agent processes run on the
desktop, and SSH remote shells run on their servers.

The interface supports Simplified Chinese and English.

## Development and AI workbenches

### Find a tool and switch modes

The first workspace opens a local terminal in the home directory. Closing the last session reveals
the welcome page with project, chat and connection actions. A saved empty workspace stays empty.

In Development, click **Search features or files** in the top bar. With the search box empty, you
can choose from 20 development pages and the AI workbench. Type a name to filter the list and find
project files.

The project list shows projects, worktrees and sessions. The left rail also opens SSH hosts,
databases, Redis, notes, global settings and Agent management. Use the right rail for files, search
and source control.

Both workbench sidebars show project names in regular 12 px text by default. Only the selected name
appears slightly heavier. In **Settings → Appearance → Fonts and layout**, the default **Interface
font size** of 13 px keeps project and Worktree names at 12 px. Other sizes apply directly to these
names in Development. The AI project list stays at 12 px.

Click the **AI workbench** sparkle at the left of the top bar to open project conversations. Hover
over the icon to see the keyboard shortcut.

In Development, the 34 px bottom bar opens Terminal, Run project, Services, Logs and Git branches.
Right-click **Run project** or focus it and press Shift+F10 to list running projects. Click **Git
branches** again to close the history panel.

If uBench cannot read the project task list, **Run status is temporarily unavailable** appears to
the left of the CPU reading in the bottom bar. When space is tight, hover over the warning icon to
read the message. The warning clears when the next check succeeds.

Use **Recent activity** to reopen tools, return to sessions with reminders or read suggestions saved
for this project.

| Action                            | Windows | macOS     |
| --------------------------------- | ------- | --------- |
| Switch workbench                  | Alt+A   | Option+A  |
| Search features and project files | Ctrl+K  | Command+K |
| Close a dismissible dialog        | Esc     | Esc       |

To return from the AI workbench, click the terminal icon where the sparkle was. The button stays in
the same place when you resize or collapse the sidebar, including in narrow windows. Hover over it
to see **Back to development** and the shortcut.

Both workbenches share the selected project. Switching keeps development pages, editor drafts,
terminals and API requests open. Arrow keys still work inside inputs, terminals and editors. Custom
development shortcuts take precedence.

### Use project conversations in the AI workbench

1. Use the workspace name in the left sidebar to search and switch workspaces. Select a project to
   see conversations ordered by recent activity. Use the display settings to show branches or hide
   agent icons and times. Ctrl+K or Command+K searches conversations across the current workspace.
   Work continues in the background and your draft stays with the conversation.
2. Choose **New session** or press Ctrl+N or Command+N. Check the directory and branch below the
   input. Choose another Worktree before sending the first message. Conversations stay in their
   original directory.
3. Choose a trusted CLI, model and access level. Type `@` or click **+** to attach a text file,
   selection or terminal output. For a Codex model that accepts images, copy a screenshot or image
   and paste it into the message with Ctrl+V or Command+V. Click a thumbnail to preview it or **×**
   to remove it. Send images alone or with text. During a reply, click **Add to this turn** to send
   them now or press Enter to queue them.
4. Press Enter to send or Shift+Enter for a line break. During a reply, Enter queues up to eight
   more messages. Edit or remove them before they run. Stop ends the current turn and returns
   pending text to the draft. Writes in one directory run in order in this window. When a turn ends,
   uBench releases its session and directory locks so the next turn can start immediately. Use
   separate Worktrees for concurrent edits. If you edit a message, its attachments, the model or
   permissions while history loads, check the draft and send it again.
5. Expand commands to see output. Select a changed file to see the diff for that turn. Open
   **Execution log** in the conversation menu to inspect commands and diagnostics by turn. Scroll up
   to pause following. Choose **Jump to bottom** to resume. Ask for tests or Git operations when
   needed. uBench adds no automatic checks, commits or merges.
6. Copy a reply or start another conversation from it in the same directory. Right-click a
   conversation to rename it, move it to **Done** or restore it. Sending again restores it too. Stop
   active work before deleting its history. Deletion keeps files, branches and CLI-owned data.

You can keep the conversation when the branch changes. The conversation follows a successful
`git switch` or `git checkout` in a completed turn when its explicit target matches the branch
checked out at the end of the turn.

If you switched branches in a terminal or another tool, or the source of the switch is unclear,
check both branch names above the input and select **Continue on current branch**. The conversation,
draft and pasted images stay in place. Send the message when ready. If the branch changes while a
message waits for the directory, the message and attachments return to the draft.

#### Adjust AI chat font size

Click the gear at the top right. In **Settings → Appearance → Fonts and layout**, set **AI chat font
size** to a whole number from 10 to 32 px. The default is 14 px. Press Enter or leave the field to
apply and save it.

The setting applies to messages, replies and the composer in all AI conversations. Code blocks and
command text scale with the conversation. Sidebar, terminal, file and Git diff sizes stay
independent.

#### Manage conversation tabs

Expand or collapse the conversation and project lists separately on the left. Select a conversation
to open its tab, or use **+** on the tab bar to start another. Drag tabs to reorder them. Tabs and
split positions are saved for each workspace and project. Closing a tab with **×** or Ctrl+W keeps
the conversation, its draft and any running turn. Select it in the sidebar to reopen it.

Right-click a tab or the chat area. On macOS use Command instead of Ctrl.

- **Find in chat** (Ctrl+F) and workspace search include follow-up instructions added to a turn. An
  older match opens a temporary page of up to 12 turns. Close search to return to the previous page,
  or choose **Jump to bottom** to follow new replies.
- **Quick commands** inserts a prompt for you to review and send.
- **Split right** (Ctrl+D) or **Split down** (Ctrl+Shift+D) puts the cursor in the new conversation.
  Each pane keeps its draft. An acknowledgement for **Add to this turn** leaves the cursor where you
  are typing. Click a pane and select a tab to change its conversation. Narrow views stack the
  panes. **Join panes** keeps both tabs.
- Both panes share the file sidebar. It stays on the left or right edge when you switch panes.
  Select a pane, then click a file or a changed file to open it there. Switching focus keeps each
  document and the open diff in place. In a narrow window the floating sidebar closes when you split
  the view or open a file from the tree.
- **Copy context** copies redacted messages from up to 12 recent turns, limited to 24,000
  characters. Check the text before sharing it. **Copy ID** offers conversation and turn
  identifiers.
- **Hand off to agent** opens a new conversation and keeps the author of each completed reply. Check
  the agent and permissions before sending. Deleting one conversation keeps recent image previews
  for turns still shared with another conversation.
- **Open a copy in terminal** and **Codex thread ID** appear when the conversation is idle and
  uBench verifies the latest turn and working directory. The terminal uses the configured Codex
  program and arguments. It requires a CLI with `fork` support. Reopening the terminal reconnects to
  that process. If the process has ended, open a new copy from the conversation. If an older session
  host lacks fork support, finish your running sessions and restart the app.

#### Inspect changes, files and terminals

Click **Panels** at the top right to open the sidebar in the focused pane. Click again to hide it.
Ctrl+E or Command+E does the same. The active document keeps its tab, reading position and preview
or source mode. If a full-width Git diff covers the sidebar, the button or shortcut returns to the
sidebar.

The gear next to **Panels** opens **Settings** without leaving the conversation or losing the draft.
You can confirm or cancel a directory workspace import or an update from the AI workbench.

Use **More actions** to move the sidebar to either side. The icons at the top switch between **File
explorer** and **Changed files**. Use the row below to search, collapse folders or refresh. When a
tab has focus, use the left and right arrow keys to switch. Reopening the sidebar restores the last
tab. Only the visible tab refreshes automatically.

- **Files** lets you search, expand folders and preview files. Click the plus button or choose **Add
  to conversation** in the context menu to attach text. Switching tabs preserves the search and
  expanded folders.
- **Recently opened** lists up to five successful previews per working directory while the app is
  running. Sensitive paths are excluded. Click a name to preview it again without attaching it. Use
  **More actions → Clear recent files** to clear that directory’s history. The list also appears
  under **Changed files** when there are no changes. Click **Browse files** to return to the file
  tree.
- **Changed files** includes edits by other tools in the conversation directory. Select **List**,
  **Tree** or **Extension**. This choice is independent of the Development workbench. Click a file
  for a side-by-side diff. Close the diff to return to the open document or conversation.
  Right-click for file actions.
- Check the versions to include. **Select all** applies to the current page when changes span
  multiple pages. Use **Commit** in the bottom bar to enter a message or **Roll back** to review the
  affected paths before confirming. Switching tabs preserves the page. Sensitive files and renames
  outside the conversation directory are unavailable. You can still chat and browse files outside a
  Git repository.
- Click **Terminal** at the top of the sidebar to open a shell below the composer in the
  conversation directory. If a Git diff covers the shell, this brings it back. When space permits,
  the full-width reader switches to split view. In narrow panes the document and floating sidebar
  give way to the terminal.
- Use the plus button for up to 12 terminal tabs. Hiding the sidebar or terminal keeps the shell
  running. **End terminal process** closes the selected shell. Commands you type run with your local
  permissions, independently of chat approval settings.
- Drag a divider to resize a panel. Double-click to restore its default size. Sidebars and file
  previews can overlay the conversation in narrow windows.

#### Choose a model

The ring beside the model shows the latest context usage reported by Codex. Hover or click to see
tokens used and the window size. The ring turns red at 90%. Compaction can lower the reading. The
ring stays hidden without a valid measurement. Account limits are separate.

Open the Agent or model name beside Send. Search across enabled agents and models, or select an
agent icon to browse. Use the arrow keys and Enter to choose a search result. Switching agents after
the first message opens a new conversation. The original conversation remains available.

Codex loads the model catalog in pages and can fall back to the CLI catalog. OpenCode and Pi list
models through their CLI. Claude and Gemini list local settings and common aliases. The list can
also include models used in this project. Availability depends on the installed CLI and account.
Refresh the list or enter an exact model ID when needed.

Choose **CLI default model** to return to the configured model. Use the slider for reasoning effort.
**Fast** appears on supported models and can increase usage. The Codex App Server checks the
selected model and speed before sending. The reply shows the model it reported. Codex and Claude
preserve read-only access when switching between them. Switching from read-only to an agent without
that mode requires confirmation.

#### Choose Codex approval settings

Click the shield in the input area and select **Full access**. The switch starts immediately without
another confirmation. Closing the menu without making a selection keeps the current setting.

A message waiting for its directory uses the new permissions when it starts. During a reply, uBench
asks Codex to interrupt the turn. This can stop a running command. After Codex confirms the
interruption, uBench resumes the same conversation and asks Codex to check completed work before
continuing. The original prompt is never replayed. Queued messages keep their order and use full
access.

If you press Stop or uBench cannot confirm the interruption or resume the conversation, it stops and
returns unsent messages to the draft. Check the execution log before continuing. Switching to **Ask
me** or **Approve for me** applies next turn and returns pending messages and attachments to the
draft. Instructions added to a running turn keep that turn's permissions.

- **Ask me** is the default for new conversations. Codex can read files and asks for approval before
  edits and other actions that require permission.
- **Approve for me** allows workspace writes. Codex reviews additional permissions and explains
  denials. You can approve an identifiable action once while the turn is still live. Switching
  conversations keeps the decision buttons disabled until the response arrives.
- **Full access** applies only to this conversation. Codex can access files outside the workspace,
  run commands and use the network within system permissions without asking again. Full access does
  not carry over to new conversations or app restarts.

Existing read-only and workspace write conversations keep their settings. These three approval modes
require a compatible Codex App Server. Sending stops if the policy cannot be verified. Other agents
use their own supported controls.

#### Add instructions and answer requests

- During a reply, type a message and choose **Queue for next turn** or press Enter. Up to eight
  messages run in order after each preceding turn succeeds. Drag the handle on the left or use the
  up and down arrows to reorder messages with their attachments. You can also edit or remove a
  queued message. Stopping or a branch change returns unsent messages to the draft.
- Click **Add to this turn** to send the draft to the active Codex turn. Click **Steer** on a queued
  message to send just that message and keep your draft. Both actions accept text, pasted images or
  both. Click a thumbnail in the conversation to preview the image.
- Wait for the turn to connect and resolve any pending requests first. Messages with attached files,
  selections or terminal output still need to queue. If delivery is unconfirmed, the text and images
  return to the draft alongside any newer edits. Check the execution log before resending.
- Permission requests appear above the input. Check the command, target or permissions before
  allowing it once or for this turn. Decline to keep the current scope. Read-only sessions decline
  permission increases. Requests without a clear command or file target and requests to allow writes
  for the rest of the session are declined. Answer a question by selecting an option or entering
  text. Skip questions when needed. Do not enter secrets. Requests for secret input are skipped.
- Stop asks Codex to interrupt the current turn. If it does not respond within four seconds, uBench
  closes the process. A connection loss triggers a history check for the known turn. uBench never
  resends the prompt automatically. Check the files if the outcome could not be confirmed.

If Codex reports that the original conversation is in use or closing, uBench waits briefly and
retries the connection once. If it is still busy, the message remains unsent. Finish the operation
in the other window and choose **Resend** to continue the same conversation.

#### Inspect a turn

Command groups count each retained step once. A command can fail even when its turn succeeds.
Running groups open by default. Collapse a group to keep it closed as output arrives. Groups with
failures, declined commands or stopped commands stay open after the turn unless you close them.

Rows show a short description, elapsed time and the original exit code when available. A search with
no matches or a Git comparison that found differences can return a nonzero exit code. uBench counts
these separately when a single command and its output clearly identify the result. It keeps failures
visible for compound scripts, explicit errors and incomplete evidence.

Expand a row to check the masked command and output before copying. Long failure previews include
the beginning and end. **Show full output** expands the preview. Windows PowerShell previews omit
the standard UTF-8 setup and identify inline Node.js scripts.

If Node reports `EPERM` or `EACCES` opening a file under `node_modules/.pnpm`, check read
permissions and file locks. For a temporary checkout, use **Copy install command** and run it in a
fresh copy with the same lockfile. It installs independent package files and skips installation
scripts. Review any required build steps before retrying. Copying the command runs nothing.

For new installs in Windows Codex conversations, uBench requests copy mode from pnpm 11 when the
working directory contains `pnpm-lock.yaml` and has neither `.npmrc` nor `pnpm-workspace.yaml`. An
explicit import method in the environment takes precedence. This can use more disk space but avoids
sharing file permissions through hard links. Existing installs and sandbox permissions stay
unchanged.

Consecutive retry notifications share one row. The fraction comes from Codex when available. Expand
the row to see the notifications received. Local command output can continue during a reconnection.
New model text or the end of the turn collapses the row. **Execution log** keeps the individual
notices.

uBench uses a local Codex App Server over standard input and output. For legacy read-only or
workspace write sessions, uBench can use JSON execution before submitting the prompt if the CLI
lacks this connection. This mode may deliver output only after a command finishes. Other agents
retain their CLI output. Older status-only records cannot reveal missing command details.

Each turn retains up to 160 steps, with up to 128 KiB per output and 512 KiB of combined step
output. Truncated output is marked. Common credentials are masked. Review the output before sharing
it.

#### Open files from a conversation

- Click a file in the file tree or a filename, link or path in a reply. The file opens in a tab
  beside the conversation. You can also open a path from a read or edit record, or use the open
  button or a new line number in a turn’s diff to view the source.
- Click **+** on the file tab bar to focus **Files**. Open another file to add a tab or select an
  existing file to return to its tab. Press Esc in the list to hide the sidebar.
- Wide panes can show the conversation, document and sidebar together. In panes up to 820 pixels
  wide, the sidebar floats over the document and folds away when you select a file.
- Drag tabs to reorder them. With a file tab focused, use the arrow keys to switch tabs, Home or End
  to jump to the first or last tab, and Delete to close the selected tab. Each open conversation
  keeps its own tabs and reading positions in memory. Switching tabs reads the file from disk.
- Drag a file tab outside the window or choose **Move to new window** for a separate reader. Its
  initial size is limited by the destination screen’s available space and scale. Drag the tab to a
  reader for the same working directory, or back to the main window. If several windows overlap at
  the drop point, uBench selects the one most recently focused, excluding the source window.
- **Move back to chat** sends the file to the active conversation in the same working directory. The
  source tab closes only after the destination confirms receipt. If the move fails or times out, the
  source stays open and the destination restores its previous tabs and reading position. If the
  working directory link points elsewhere, reopen the project in the main window.
- The conversation and file initially share the pane equally. Drag the divider or focus it and use
  the arrow keys. uBench remembers the proportion. Double-click the divider to restore equal widths.
- Choose **Read at full width** to fill the space beside the sidebar. **Return to split view**
  restores the previous proportions. The reader automatically fills the available space when less
  than 900 pixels remain.
- Source views in file tabs and separate windows use the file font size and the editor's syntax
  colors. Large files and files with more than 12,000 highlighted spans stay in plain text. Links to
  lines still highlight the target.
- For Markdown, switch between **Preview** and **Source**. Scroll wide tables horizontally. Relative
  links start at the document’s folder. After opening another file, use the back arrow to return to
  your reading position.
- With focus in the preview, press Esc, ⌘W on macOS or Ctrl+W on Windows and Linux to close the
  current file tab. Closing the last tab returns you to the conversation or file list, or closes the
  separate reader. To edit, choose **Open in editor** in the main window.
- Use the toolbar to refresh, copy the path or reveal the file in the file manager. Common documents
  and images can also open in the default app. Web links open in the default browser.
- Relative paths in replies start at the conversation’s working directory. Absolute paths, `file:`
  and `sandbox:` links must also point to local files inside that directory. Line references such as
  `#L12` and `:12:3` are supported. The preview reports missing files, paths outside the directory
  and unsupported formats. Text previews are limited to 2 MiB.

#### History and limits

- While working, uBench periodically saves summaries of finished steps without command output or
  attachment bodies. After a restart, opening an interrupted Codex conversation checks the original
  turn using local history. The saved run, native conversation, turn and working directory must
  match. An older record, a busy process or missing history may leave **Result unconfirmed**. Choose
  **Check again** to read history without sending a message. Check the working tree before starting
  another turn.
- You can **Check again** on an earlier unconfirmed Codex turn even after sending a follow-up. A
  recovered answer stays on its original turn. The next message still continues from the latest
  turn.
- The desktop app keeps an index and separate local turn files per project. The index and each file
  have a 12 MiB limit. Open an earlier page to load up to 12 more turns. Editing a draft only
  updates the index. The first save converts existing history. Older versions cannot read the new
  index. Interrupted requests never restart automatically. If another window saved first, export
  your draft before reloading.
- Returning to an idle project checks the saved revision. Changes from another window load when
  local state is clear. If the conversation changes during reload, uBench keeps the newer local
  input and attachments. Review them before reloading again.
- Titles and summaries preserve complete emoji and combined characters when shortened. Save errors
  distinguish invalid records from the 12 MiB size limit.
- Closing a search or changing its terms cancels the earlier lookup. Search reuses indexed text for
  unchanged turns. The in-memory search index covers up to three recent projects, each with at most
  16,384 entries and a 16 MiB text budget. Other turns remain searchable from disk.
- Each message accepts up to eight attachments. Text attachments can total 24,000 characters. PNG,
  JPEG, WebP and GIF images can total 8 MiB and require a compatible Codex App Server and model.
  Review screenshots for sensitive content before sending. uBench keeps recent previews in memory
  and saves only attachment names in conversation history. Paste the images again after reopening.
  The CLI and provider may keep their own copies.
- uBench reuses up to three idle Codex connections for about three minutes. The thread, directory,
  permissions and configuration must match. Codex can also resume a saved session. Switching among
  the three approval modes keeps the native conversation. A new conversation from a reply or an
  agent without native resume uses recent completed messages (up to 12 exchanges and 24,000
  characters). Switching agents starts a separate conversation.
- Git previews compare text before and after a turn, including other edits made at the same time.
  Large changes, binary or sensitive files and changes to HEAD may prevent a full preview. Check the
  Git panel in Development. Projects without Git still support conversation.

The workbench keeps up to three idle, clean projects in memory for quick reopening. Active jobs,
pending file attachments, unsaved edits and failed saves keep their projects available until
resolved.

### Inspect projects and background sessions

Click the project name in the top bar or conversation sidebar to open **Select project**. In both
workbenches, projects are grouped by workspace. The current workspace opens first, followed by the
other nonempty workspaces in their saved order. Click a heading to expand or collapse it. The count
includes projects only. Worktrees appear under their parent projects.

Search by workspace, project, Worktree, branch or path. Matches expand across workspaces. Clear the
search to restore the previous groups. Selecting a project or Worktree also switches to its
workspace.

Click the workspace name in the lower left or choose **Projects and sessions** in **Search features
or files**. The page lists projects, Worktrees and sessions in the current workspace. Open a project
or switch to a Worktree from its row. Use the menu at the end of a row for project actions. Add
multiple projects, add a directory workspace or create a Worktree for the current project. The
settings icon opens workspace management.

- Click **Discover sessions** to refresh local and SSH sessions immediately. Detaching a running
  session leaves its process running. Reconnect to resume output and click the open button to return
  to the session.
- **Workspace resources** in the Development bottom bar refresh about every two seconds. CPU uses
  two successive system samples. 100% means all cores are busy. Memory shows used and total physical
  memory. Disk shows available and total space on the volume containing the selected project or,
  without a project, the home directory. A dash indicates an unavailable sample. In narrow windows
  hover to see the full readings.
- **Connection categories** opens SSH, databases, Redis or Agent management.

### Chat with an Agent in a project

1. Select a local project or Worktree and open **Agent chats** on the tab strip, or select **Search
   features or files → Agent sessions**. Pick a configured Agent. For an interactive CLI, choose
   **New interactive session** or use the chat action in the sidebar.
2. Enter a question. Use **Add context** to select an editor selection or terminal output, or paste
   text. The attachment is sent directly with this question only. **Preview** the complete message
   first, especially any logs and credentials.
3. Press Enter to send or Shift+Enter for a line break. **Stop** keeps your input and attachment for
   a retry.

The local CLI runs in a temporary directory for each question. Drafts and the last 30 exchanges stay
in memory per project directory and Agent until you quit. Switching modes or projects retains
drafts. **New conversation** asks before clearing the current group. The CLI or provider may have
separate retention policies.

Questions allow 8,000 characters, attachments use the first 16,000 characters and replies retain up
to 32,000 characters. You can exclude recent exchanges. If enabled, up to six complete exchanges fit
within a budget of 12,000 UTF-16 code units. Previous replies may quote past attachments.

### Get suggestions from development tools

Select **AI diagnosis** in a terminal or an API response. Review the instructions and context.
Remove anything you do not want to send. If a request ID is available, the preview includes matching
logs from the current project. Confirm to send and read the suggestion. To retest an API call, check
the request in the API client and send it manually.

The local CLI runs in a temporary directory. Use a trusted CLI and check for sensitive content
before sending. **Recent activity** keeps the last 18 suggestions for the selected project
directory. Without a project, suggestions are temporary. If saving conflicts with changes in another
window, export the draft before reloading.

### Workbench validation

Linux component tests with delayed local reads cover title truncation, reloads during edits and
image pastes, project changes, cancelled searches and checks of earlier turns. Simulated window
transfers cover late receipts and restoration of an existing reading position. These tests do not
exercise native drag-and-drop across monitors.

- In isolated Linux x64 desktop tests, Chinese dark and English light windows showed project names
  at 12 px in both workbenches. Regular names used weight 400 and selected names used 550. The
  Workbench and Black themes matched. Setting **Interface font size** to 16 px and back to 13 px
  changed project and Worktree names in Development to 16 px and back to 12 px. Native macOS and
  Windows rendering remains unverified.
- In isolated Linux x64 desktop tests with sample conversations, Chinese and English windows
  verified the default 14 px, changing to 20 px and back, and resizing a two-line draft without
  losing text. Code and commands scaled while the sidebar stayed the same size. Automated checks
  cover older settings, range limits, saving failures and reset. Native Windows and macOS font
  checks are pending.
- On an isolated Linux x64 desktop, Chinese (1280×840) and English (780×720) checks verified
  one-click sidebar toggling, tab restoration and reopening the same shell from a Git diff. The
  narrow sidebar collapsed when the terminal opened. Closing **Settings** restored keyboard focus
  and preserved the draft. Automated tests used simulated workspace scans and updates to check both
  confirmation dialogs and cancellation. Native Windows and macOS checks for these controls are
  pending.
- Automated checks cover split focus, delayed acknowledgements, cancelled menu requests and shared
  image previews. In a 145-turn conversation, finding an early follow-up loaded one additional page
  of 12 turns. Closing search restored the recent page. On Linux x64, workspace search and **Find in
  chat** both found the same instruction in the second turn in Chinese and English windows.
- Isolated Linux x64 desktop checks covered right-click menus, chat search, two independent drafts,
  split directions, quick commands, closing and reopening tabs, and switching the file sidebar
  between sides. At 1,860 pixels, switching panes kept the sidebar and reader in place. At 800
  pixels, splitting the view closed the floating sidebar. In both windows a file opened in the
  selected pane, the other document stayed open and a Git diff stayed in its original pane when
  focus changed. Chinese dark and English light windows covered wide and narrow layouts. A pointer
  drag reordered tabs and the order survived switching workbenches. An agent handoff kept the
  completed replies without sending another message. A simulated Codex CLI received the configured
  profile and one fork command even after the terminal was reopened. Live provider sessions and
  native Windows and macOS behavior for these actions remain unverified.
- In Linux Chromium, search listed all 21 entries and opened the AI workbench. On an isolated Linux
  desktop, checks in Chinese and English covered wide and narrow windows with simulated macOS and
  Windows title bars. The switch kept the same center and 32 × 32 pixel target across workbenches
  and sidebar sizes. Native macOS and Windows layout checks are pending.
- In Chromium on Linux, a sample project verified the return button, search and keyboard switching
  in Chinese and English. Checks covered an open sidebar, a collapsed sidebar and a narrow window.
  Returning to Development preserved the input value and focus.
- On an isolated Linux x64 desktop, checks opened all 20 development pages, opened project
  conversations from the feature list and returned to Development. A temporary project covered
  drafts, history, file changes and terminal switching. A local API fixture verified that the
  diagnostics preview masked credentials and that the request required a manual resend.
- Automated checks cover reading saved suggestions, preserving the original archive, conflicting
  saves and cancellation. These UI paths still need native Windows and macOS verification.
- On an isolated Linux x64 desktop, Ctrl+V pasted a PNG from the system clipboard. Chinese and
  English windows verified image preview and removal. A simulated Codex App Server received
  image-only and mixed messages, then a text message with no image attached. Both windows also
  verified adding an image to the active turn and steering a queued image with text while keeping a
  separate draft. The saved index and turn files contained no image data.
- An isolated Linux x64 desktop used a temporary Git repository and a simulated Codex App Server to
  verify automatic branch updates, confirmation of external switches and sending text with an image
  in the same conversation in Chinese and English. Automated tests check that queued messages return
  to the draft on a branch change. Native macOS and Windows checks are pending.
- The desktop app used Codex CLI 0.172.0-alpha.2 to send a pasted PNG with Enter. A local test
  endpoint confirmed the image dimensions and verified that a later text-only message had no new
  image. The CLI also acknowledged two additions to the same active turn. The local endpoint
  received both images and the accompanying text. A separate CLI request delivered eight PNG images
  totaling 8,361,680 bytes. Automated tests cover the echoed message size, queued images, retries
  and restoring failed messages. Native Windows and macOS clipboard behavior and live model
  recognition remain unverified.

- An isolated Linux x64 desktop replayed 13 commands and four retry notices from a simulated Codex
  App Server in Chinese at 1280 × 1050 and English at 840 × 740. Both windows showed one running
  command, six successes, three failures, one empty search, one difference and one declined request.
  The Windows `EPERM` fixture showed the pnpm guidance. Model output collapsed the notices and
  enabled **Add to this turn**. All four notices remained in the saved turn.

- A fresh Linux install with pnpm 11.22.0 in copy mode loaded the conversation module and
  `lossless-json` from independent files. Local Git and ripgrep checks verified nonzero results for
  differences and empty searches. Windows file permissions, file locking and native Windows and
  macOS UI checks are pending.
- Automated checks cover command counts after completion, failure or interruption, masked copying,
  an unacknowledged follow-up and read-only recovery from paginated and legacy history. Mismatched
  directories and turns remain unconfirmed.
- Isolated Linux x64 desktop tests used temporary projects in Chinese (dark, 1520 × 960) and English
  (light, 840 × 720). They covered workspace switching, empty workspaces, draft recovery,
  cross-project search, preview, attachments and recent files in a clean repository. Checks at
  sidebar widths of 220 and 286 px covered file views, line counts, keyboard switching, commit
  drafts, rollback cancellation, diff navigation and restoring the search and tab. The Chinese run
  also checked 520 px. Native Windows and macOS checks are pending.
- Component tests verified the five-file limit, duplicate removal, clearing history, directory
  isolation and exclusion of failed, late or sensitive previews. They also checked the message for
  non-Git directories.
- A real shell retained a variable across tab changes and hiding the terminal, then wrote a file in
  the conversation directory. After a branch switch in that shell, a new conversation showed the
  checked-out branch.
- Automated checks cover changing drafts while history loads, withdrawing access before dispatch,
  preventing duplicate approvals and recovering a message after a branch switch. They also cover
  pausing hidden panels, keeping expanded directories and the Git page when switching tabs,
  resetting the page for another directory, slow directory reads and a delayed terminal close after
  switching workspaces.
- On Linux x64, six session and directory lock tests passed 100 consecutive rounds with four
  parallel test threads. They cover immediate resumption while a duplicate file descriptor remains
  open and rejection of a second active writer. Native desktop checks for this timing on Windows and
  macOS are pending.
- A test Codex App Server reported 42% context usage. Another run reached 90%, then dropped to 6%.
  The test confirmed that a one-time approval identified the denied command. Local CLI checks
  verified the sandbox and approval settings for all three modes. Native Windows and macOS checks
  for these controls are pending.
- On isolated Linux x64 with a simulated Codex App Server, the Chinese dark window at 1440 × 900 and
  English light window at 840 × 700 verified that dismissing the menu kept the current permissions.
  Selecting **Full access** with an idle conversation or a pending approval required no second
  click. Checks covered drag and arrow reordering and steering the middle of three queued messages.
  The remaining messages ran in the chosen order and the draft stayed intact. Codex CLI
  0.172.0-alpha.2 with a loopback model verified the same thread and original context after
  interruption and resumption with full access. Native Windows and macOS checks are pending.

- On an isolated Linux x64 desktop, a simulated Codex App Server handled four turns in one process.
  Checks covered events before the start response, a one-time command approval, a question, an
  additional instruction, interruption and continuation. After a simulated disconnect, uBench
  recovered the recorded answer without a duplicate submission. Separate protocol checks with Codex
  CLI 0.172.0-alpha.2 and a loopback service verified that returning to the CLI default restored its
  model and that Fast stayed off after a model change.

- Tests cover loading older turns, saving drafts without rewriting completed turns and keeping
  history shared by two conversations until both release it. In a Node.js sample with 32 turns and
  about 16 MiB of history, the draft update encoded about 5.6 KB of index data. This check excludes
  disk writes and desktop input latency.

- The installed Codex CLI connected to a loopback model simulator on an isolated Linux x64 desktop.
  The model and reasoning effort selected in the conversation reached the simulator. A separate
  request verified the Fast service tier. Two shell commands returned exit codes 0 and 1. The
  conversation showed their outputs and durations, kept the intermediate update and displayed the
  final reply once. The turn succeeded. Automated tests covered output limits, credential masking
  and reloading activity from local history.

- Isolated Linux x64 desktop tests used temporary projects. The Chinese dark window (1540 × 900)
  covered divider resizing and reset, full width, reordering file tabs and dragging a tab into a
  separate window and back. The English light window (780 × 720) covered automatic full width and
  moving a tab between windows using the buttons. Both checked that the reader fit on screen, kept
  the reading position and kept keyboard focus on the active file tab.
- Desktop checks on Linux x64 covered opening and closing **Panels** while reading in three layouts.
  At 1540 × 900 the conversation, document and file tree fit side by side. At 1250 × 850 the reader
  filled the space beside the tree. At 780 × 720 the tree opened over the document. All three
  layouts retained the reading position after opening and closing a Git diff. Automated tests
  verified that toggling the sidebar kept the source view and scroll offsets without rereading the
  file. They also covered canceling file selection and opening the terminal from full-width reading.
- Both windows covered opening files from replies, the file tree, activity and diff lines, Markdown
  modes, wide tables, following links, returning and restoring focus. Automated tests covered slow
  or failed reads, interrupted transfers, changes to directory links, switching conversations during
  a move, screen coordinates, Chinese and English paths, Windows drive letters, line numbers,
  symlinks and system app type restrictions. Physical multi-monitor setups and native Windows and
  macOS window and file handling remain unverified.
- Two Codex CLI 0.172.0-alpha.2 processes using a loopback model simulator reproduced the active
  writer error. After release, the second process resumed the same conversation. The simulator
  received only one request. Automated tests covered persistent contention, cancellation while
  waiting and a lost connection during resume.

- Linux x64 desktop tests in Chinese at 1440 × 900 and English at 840 × 680 covered the compact
  conversation list, branch visibility, the single toolbar in the input, attachments, queueing and
  stopping, command summaries, inline diffs, terminal output, search, renaming, moving to Done and
  deleting a conversation while keeping its edits. Returning to Development preserved the API input,
  editor draft, selection and focus. The installed Codex CLI used a loopback Responses server to
  verify native resume across project changes, separate drafts and starting from a selected reply.
  Tests used isolated profiles and simulated title bars. Native Windows and macOS interaction and
  live model accounts remain unverified.

- In Linux x64 desktop windows at 1360 × 860 in Chinese and 960 × 660 in English, the project picker
  grouped projects, restored collapsed groups after search and switched between a project and a Git
  Worktree in another workspace across both modes. Unit tests covered duplicate names and paths.
  This picker still needs native Windows and macOS validation.

## Project website

### Website preview

The GitHub Pages site in `site/` shows the desktop workspace and screenshots of project search,
linked diffs, Git history and running tasks. Select a thumbnail to open it at full resolution. The
five-screen tour explains the entry points, and the 30-second video shows the same frames.

The interactive illustrations cover terminals and agents, Git, Java/Python/frontend tasks, SSH/SFTP
and Redis/databases. The build and run illustration shows a task list alongside the selected log.
The six palettes apply to these illustrations. Use arrow keys, Home and End to move between their
tabs. The language switch translates the descriptions, image labels, metadata and documentation
links.

### Repository guides and presentation media

`README.md` and its English compatibility copy `README.en.md` match the Simplified Chinese
`README.zh-CN.md` in feature coverage, downloads and workflow screenshots. The READMEs link to
detailed guides for projects, search and files, Git, build and run, remote access and data.

The desktop icon, README, website favicon and sharing card use a white U on a black tile. The U has
a diagonal cut at the top right and a rounded base. On macOS, uBench sets the running app’s Dock
icon from the bundled artwork at launch, including after an in-app update.

The tray uses the same shape on a transparent background. A dot marks running tasks, a check marks
completion and a diamond marks tasks that need attention. The macOS menu bar tints the glyph and
status marker to match its background. The Windows tray uses the system taskbar theme for the glyph
and shows blue, green and amber status markers.

The workspace and workflow screenshots show the Linux desktop app with the Harbor API sample
project. The screenshots, video and editable sharing card live in `site/media/`. GitHub's repository
social preview is configured separately.

### Downloads and installation commands

Windows x64, macOS Apple Silicon and macOS Intel download links initially open the stable GitHub
release. When the public latest-release API succeeds, they resolve to the exact matching installer
assets from this repository.

Missing assets, rate limits or network failure retain the release-page fallback. Installation tabs
expose the existing npm/macOS/PowerShell commands; copying reports success or selects the command
with visible manual-copy guidance when clipboard access fails.

SQL and MongoDB use require Java 17+ and the selected drivers; Elasticsearch requires no additional
runtime, and macOS first launch may require Privacy & Security approval.

### Local preview and publication

Run `pnpm site:dev` for a loopback-only preview under `/uBench/`; `pnpm site:check` runs focused
interaction checks. The Pages workflow uploads only `site/` from `release`; repository Pages must
use GitHub Actions and the `github-pages` environment must allow that branch.

Publication requires the reviewed website changes to reach `release`. Local browser checks do not
establish hosted Pages deployment or desktop runtime acceptance.

#### Website and screenshot checks

- The Linux desktop app was captured against a disposable Git repository and a local frontend task.
  The captures show file search, code preview, linked diffs, commit files and frontend logs. Windows
  and macOS runtime, authenticated agent sessions and remote services were outside the screenshot
  check.

- Local Chrome checks on Windows cover the uBench demo and npm command in English and Simplified
  Chinese at 390 and 1380 px. Website tests compare both languages and all three README files with
  the installer package name and check tab switching, palettes, copying and release links. The
  screenshots and tour use sample data.

- The isolated Linux app loaded the white-on-black window icon. Asset checks decoded all Windows ICO
  and macOS ICNS sizes. Linux backend tests verified four distinct tray silhouettes and both color
  palettes. Native checks of the Windows icons and the macOS menu bar are pending.
- Both macOS update archives contain the white-on-black icon. The packaging test accepts the desktop
  artwork and rejects the red icon. The Dock module passed Rust compile checks for Apple Silicon and
  Intel on Windows. On a Mac, verify the Dock icon after an in-app update restarts uBench and again
  after quitting with the app pinned.

## Installation

### Stable releases

Signed Windows x64, macOS Apple Silicon and macOS Intel installers are published to
[YondFane/uBench Releases](https://github.com/YondFane/uBench/releases/latest). Settings → Software
update uses the same repository for manual downloads and in-app updates.

The `uBench-updates` channel serves `latest.json`, `latest-darwin-aarch64.json` and
`latest-darwin-x86_64.json`. Each manifest points to the versioned installer and signed updater
bundle for its platform. The workflow mirrors these manifests to `uTerm-updates` for earlier builds.
GitHub's repository rename redirect carries requests from `YondFane/uTerm` to the same releases in
`YondFane/uBench`. GitHub account access is unnecessary while the repository is public.

Use **Settings → Software update** for existing installations. The update channel, application
identifier `sh.uterm.desktop` and data directory stay the same. On macOS, an existing bundle can
keep its original `uTerm.app` path.

If the pinned icon in the Dock stays red after an update, pin the updated app again.

1. Command-click the Dock icon to locate the app in Finder. Check that it is the copy you updated.
2. Quit uBench with Command-Q. Drag the old icon out of the Dock until **Remove** appears, then
   release it. This removes only the shortcut.
3. Open the updated app in Finder. Control-click its Dock icon and choose **Options → Keep in
   Dock**.

New Windows installations use the `uBench` directory and `ubench.exe`. The stable NSIS installer
reuses the detected per-user installation directory and removes the previous uninstall record after
registering the new uninstaller. It migrates desktop and Start menu shortcuts only when they target
the previous executable. It updates the existing taskbar pin in place, preserving its position and
filename, and asks Explorer to refresh the icons.

The workflow creates a release draft to verify Contents write access, stages the signed bundles and
validates their signatures. It verifies the versioned downloads before advancing the stable
manifests and verifies both channels, including the old repository URL, before marking the version
Latest. Public download checks retry content mismatches and use the expected checksum to refresh
cached update feed redirects before comparing the bytes again. Inspect any draft or partially
published version before retrying and preserve existing version tags.

The `ubench-release` skill uses `ubench-commit` for commits and pushes. Release notes must start
with `# uBench MAJOR.MINOR.PATCH`, followed by matching Chinese and English feature highlights and
usage instructions. Release preparation checks that this heading matches the application version,
notes filename and release tag; publication verification also checks the heading in the release body
and stable update feed.

After an authorized stable release passes CI, download, stable-feed and Latest verification, the
release skill requires merging its published commit into `main` and pushing it. The workflow
preserves both histories, excludes later unpublished commits and checks remote ancestry. Branch
protection or unresolved conflicts leave synchronization explicitly incomplete.

#### Build dependency caches

PR/branch CI and stable-release jobs cache the pnpm store and Cargo dependencies, including compiled
dependencies under both `src-tauri/target` and `crates/ubenchd-local/target`. Rust debug/test and
release artifacts remain separate. Cargo cache keys account for the runner image, CPU architecture,
Rust compiler, build environment and both workspaces' manifests/lockfiles; pnpm keys include the OS,
architecture, pnpm major version and `pnpm-lock.yaml`.

The `uBench build cache` workflow runs after pushes to `main`, or manually with `main` selected. It
checks out `release` and compiles test targets and the release desktop application without running
tests or packaging installers on macOS ARM64, macOS Intel and Windows x64.

This seeds caches in the default branch's scope for later version tags; GitHub does not share caches
between different tags. Prewarming consumes additional CI runner time and does not sign or publish a
release.

Cache hits never skip frozen dependency installation, formatting, documentation checks, tests,
source/tag validation, signing or download/update-feed checks. A missing or expired cache falls back
to a normal build; first runs and compiler changes can still require cold compilation.

#### Stable-release checks

Repository checks confirmed that the `ubench-commit` and `ubench-release` names match their skill
directories and that the links in the READMEs and development guides resolve to the corresponding
`SKILL.md` files.

Release tasks keep a path, size and SHA-256 digest for each installer and handle one file at a time.
Download verification hashes the response as it arrives. Simulated repositories cover mismatched
downloads, retries and stable feed ordering. Peak memory during live publishing remains unmeasured.

Shared formatting, documentation and JavaScript tests run on Linux alongside the three platform
builds. Each platform runs native Rust and installer checks. All jobs use the validated tag commit,
and publishing waits for their results.

- An isolated Windows NSIS build produced `ubench.exe` with uBench as both the file description and
  product name. A separate test installer used temporary paths, registry entries and shortcuts to
  verify directory reuse, desktop and Start menu migration, pin retargeting and preservation of
  disabled startup entries. Automatic redrawing of a real taskbar pin after upgrade still needs
  visual verification.

- Automated checks cover both generations of session and note links, CLI launchers, Agent reporting
  and reserved run configuration prefixes. A Windows fixture checks the macOS login item path
  update. Native macOS login remains unverified.

- Linux desktop validation checked the uBench window, workspace and Software update labels and
  loaded an existing workspace from the original storage key. Automated checks cover both macOS
  bundle names and the existing signed update feed. Windows and macOS still need native upgrade
  validation from an installed uTerm release.

- Linux fixture checks cover the signed bundles, platform manifest URLs, Minisign verification,
  authenticated downloads for private repositories and anonymous downloads for public repositories.
  They verify that both channels serve the same manifests, check the old URL before replacing its
  feeds, retry stale public content, and prevent downgrades on either channel. GitHub redirects and
  Pages need a live check after the rename.

### Local control and session links

1. In **Settings → Local control**, allow local CLI control and create a CLI launcher.
2. Add the displayed directory to `PATH`. Keep the app running and run `ubench status` or
   `ubench sessions list`. The Windows launcher is `ubench.cmd`. Stable builds recognize launchers
   generated by the previous executable and keep the `uterm` command available. Custom scripts are
   preserved.
3. Copy a `ubench://session/…` link from the session menu. Stable builds also accept existing
   `uterm://` links. Links only select existing sessions and cannot carry commands. Development and
   test builds do not register the stable protocols.

New Markdown note links use `ubench-note:`. Existing links remain readable. New Worktrees default to
`ubench-worktrees` in the system temporary directory. Existing Worktrees stay in place.

The terminal sets `TERM_PROGRAM` to `uBenchDesktop`. Local sessions supply both `UBENCH_DESKTOP_*`
and the `UTERM_DESKTOP_*` variables used by existing reporters. Java and Python run configurations
reserve the `UBENCH_` and `UTERM_` prefixes.

### One-line installation

The [README](../README.md#one-line-installation) provides one-line Terminal and PowerShell commands
backed by `scripts/install/install.sh` and `scripts/install/install.ps1`. They read the platform
stable update feed and download the matching versioned installer over HTTPS from `YondFane/uBench`.
macOS selects Apple Silicon or Intel, including Rosetta detection, mounts the DMG read-only and
installs to `~/Applications/uBench.app` without sudo or launching the app. It also accepts
`uTerm.app` from a legacy release.

Existing user/system installations are preserved; use in-app updates. Windows x64 opens the
installation wizard and reports unsuccessful exit codes.

Installer payloads make at most three download attempts. With installer size and SHA-256 in the
stable feed, interrupted payloads are retained and resumed, and complete cached files are verified
before reuse.

Older feeds remain usable through fresh downloads without persistent payload reuse. Temporary
mount/staging files are cleaned up; verified installer caches retain up to four files and remove
inactive files older than seven days on subsequent use.

Windows uses a cache lock; macOS uses a lock directory that may need manual removal after a forced
termination. Failures print the official manual-download page.

GitHub access is required; no development toolchain is needed. Apple notarization is unavailable,
and first launch may require Privacy & Security approval.

The remote commands fetch the installation scripts from the public `release` branch.

### npm installation command

With Node.js 22.13 or newer, run `npx @yondfane/ubench-install` or
`pnpm dlx @yondfane/ubench-install`. To check the options without installing the app, run
`npx @yondfane/ubench-install --help`.

It invokes the bundled platform script with separate arguments and no shell interpolation,
preserving installer exit status. Help and invalid arguments never start installation.

The package in `scripts/install` has no install hooks. Installing or removing it globally only
manages the `ubench-install` command. Existing scripts can still use `@yondfane/uterm-install`.

#### Installer checks and pending acceptance

- Validation: all 150 frontend/build-helper tests, 39 backend tests, local-session service tests,
  locked dependency installation, formatting, localization, documentation checks and
  TypeScript/production and desktop builds pass on macOS. Shell syntax and mocked macOS installer
  tests cover native/Rosetta architecture selection, paths with spaces, unsupported platforms,
  malformed versions, download failure and existing-install protection.

- The npm entry test covers platform dispatch, separate arguments, help, invalid input and failure
  exit status. Windows checks verified that the public `@yondfane/ubench-install@0.1.1` archive
  matched the locally packed file byte for byte, including both platform scripts. Both npx and pnpm
  dlx displayed help for the local and published packages. The original npm command also displayed
  help.

- A Windows PowerShell test with a loopback server and a test executable verified retries, resuming
  downloads, cache reuse, corruption rejection and fallback to the earlier feed. These checks did
  not install the desktop app. End-to-end installation on Windows and macOS remains unverified.

## Workspaces and sessions

### Project and Worktree rows

Close the Worktree's sessions, right-click its sidebar entry and choose **Delete Worktree**. uBench
checks the project's current Git worktree list and keeps the local branch.

- An entry marked `!` is unavailable. Selecting it pauses file browsing, branch queries and run
  detection for that path. Scanning never unlocks or removes a Git registration.
- If the directory is missing and unlocked, uBench clears its registration without another prompt.
  If Git still holds a lock, check the project, path and lock owner. Choose **Unlock and clean up**
  only after confirming that the directory was deleted and no tool still uses it. Press **Esc** or
  choose **Cancel** to keep the lock. For a disconnected drive, reconnect it first.
- uBench rechecks the directory and lock before cleanup. A restored directory is kept. If removal
  fails after unlocking, uBench tries to restore the original lock on the same checkout and reports
  the result. A locked Worktree with an existing directory must be unlocked separately.
- For an available Worktree, confirm the prompt to remove the checkout and its registration.
  Uncommitted changes and untracked files block removal.
- If Git has already removed the registration, uBench clears the stale entry and leaves any files at
  that path untouched. Removing the selected entry returns you to its project.
- On Windows, a refresh preserves the name, pins and sessions when Git reports the same path with
  different casing, separators or an extended path prefix. When deleting an existing checkout,
  uBench can also match a short Windows directory name to its full name. This fallback requires a
  single registered directory and excludes symbolic links and junctions.

Project and Worktree rows keep their folder icons when hovered or focused, with no separate dropdown
button. Their inline actions show New terminal and enabled Agents, without a More actions (ellipsis)
button; right-click the row for its existing menu.

If the terminal and Agent buttons would shorten the name, they float to the right of the row.
Otherwise they stay inline. Hover over the name to see the full name and path.

Selecting a project or Worktree brings its row into view. If the window or bottom panel changes
height, the list keeps that row visible unless you have scrolled away.

Left-click the icon, name or remaining row-label space to expand or collapse the children;
Enter/Space on the focused row performs the same action. Existing project/session selection and
editor transition guards remain in effect.

Right-click menus, dragging and the row's quick-action buttons do not toggle folding. Active-tree
folding stays in memory, while inactive project/Worktree folding retains its existing saved setting;
activity rings remain visible when folded.

#### Missing Worktree removal checks

Linux tests with temporary Git repositories cover missing and restored directories, external
removal, reused paths, dangling symlinks, inaccessible parents, directory aliases, dirty checkouts,
changed locks and lock restoration after failure. They verify that local branches and other
Worktrees survive cleanup. Component tests cover skipped reads, confirmation and preservation of
other sessions.

An isolated Linux desktop run used a temporary Git repository with a simulated Orca lock. Both
languages displayed the project and path. **Cancel** received initial focus. **Esc** and **Cancel**
kept the lock. Confirming returned to the project, and the entry stayed gone after reload. Windows
drive, UNC and extended path fixtures and the Windows target compile check passed. Native Windows
menu verification is pending.

#### Project-action checks

- On Linux x64, Chromium ran the workbench with simulated desktop calls and 22 sample projects. At a
  sidebar width of 284 px, long names kept their space on hover and keyboard focus. Resizing the
  window and opening the Git panel kept the selected row visible. Scrolling away preserved the
  reading position. Native Windows and macOS checks for this layout are pending.

- Project-action validation on Windows: six existing sidebar checks, changed-source formatting,
  localization/documentation checks and TypeScript/production build pass. An isolated native
  Tauri/WebView2 host (`sh.uterm.desktop.qa.hidemore`) renders the real Sidebar with temporary
  state.

- Visual inspection covers absent ellipsis buttons on active project, Worktree and inactive project
  rows, Chinese/dark 248 px and English/light 176 px layouts, correct right-click target callbacks
  and retained terminal/Agent quick actions. The Windows fixture does not launch sessions.
  Full-application menu integration and native macOS/Linux acceptance remain unverified.

- The production build retains its large-chunk warning.

#### Folder-row checks on Windows

- Folder-row validation on Windows: both focused sidebar regressions pass, covering row toggling,
  independent Worktrees, retained activity rings, unchanged active-tree saved settings,
  inactive-folder persistence, drag-click suppression, right-click/quick-action isolation and
  pending-transition guards. Changed source/style/test formatting, localization,
  TypeScript/production build and documentation checks pass.

- An isolated native Tauri/WebView2 QA host (`sh.uterm.desktop.qa.sidebarmenus`) renders the real
  Sidebar with temporary state and verifies icon/name clicks, no hover arrow, Enter/Space,
  right-click and quick actions, saved inactive folding, dark/light appearance and a 176 px sidebar
  in Chinese/English. This verifies Sidebar layout and callbacks without starting real sessions or
  restarting the installed app.

- Full-application editor transitions and macOS/Linux runtime acceptance remain unverified; the
  production build retains its large-chunk warning.

### Close and Remove buttons

Sidebar session Close Session buttons and SSH/Redis/database Remove buttons appear only while their
row is hovered or contains keyboard focus. Selection alone does not keep them visible.

Hidden buttons ignore pointer input and retain their space, so row labels do not shift; keyboard
navigation still reveals the controls.

#### Close-button visibility checks

- Close-button visibility validation: two focused sidebar/connection regressions, changed-source
  formatting, localization/documentation checks and TypeScript/production build pass. An isolated
  Windows Tauri/WebView2 host (`sh.uterm.desktop.qa.sidebarclose`) renders the real Sidebar and
  verifies all five fixture rows hiding/showing on pointer entry/exit, unchanged label bounds, a
  selected mouse-focused row hiding after pointer exit, keyboard focus/Enter activation, disabled
  connection controls and dark/light appearance with both languages.

- Callbacks use temporary fixtures without launching or terminating sessions or connecting to
  servers. macOS/Linux runtime acceptance remains pending; the production build retains its existing
  large-chunk warning.

### Connection context menus

Right-click an SSH connection row for New SSH terminal and Edit SSH connection; right-click a Redis
or database connection row to edit its profile. These actions no longer appear as inline
plus/ellipsis buttons.

Section Add buttons and row Remove buttons remain available. Opening a menu does not select or
connect its target.

Existing session, transfer, connection and draft protections still disable editing. Shift+F10 or the
Menu key opens the focused row's menu; arrows and Home/End navigate available actions, and Escape
returns focus to the row.

Menus stay within the window and close on outside input, scrolling, resize, loss of window focus,
hiding/folding the section, changing workspace or removing the target.

#### Connection-menu checks on Windows

- Connection-menu validation on Windows: the focused regression and three existing sidebar
  regressions pass, covering target identity, no selection on right-click, live edit guards,
  bilingual labels, keyboard focus/navigation and stale-target dismissal. Changed-source/test
  formatting, localization, documentation and TypeScript/production build pass.

- An isolated native Tauri/WebView2 QA host (`sh.uterm.desktop.qa.sidebarmenus`) renders the real
  Sidebar with temporary profiles and verifies hidden inline actions, right-click menus, all four
  action targets, arrows/Escape and returned focus, Chinese/English labels, dark/light appearance, a
  176 px sidebar, window-edge placement and protected editing. This covers WebView layout and
  callbacks; it does not connect to servers or validate the complete application lifecycle.
  macOS/Linux menu acceptance remains incomplete.

- The existing large-chunk build warning remains. The installed application was not restarted.

### Resource activity rings

Sidebar project, Worktree, SSH, Redis and database icons keep their normal colors while in use; only
their outer ring and soft glow turn green. Projects count all unclosed terminal/Agent sessions,
including those in Worktrees; each Worktree counts only its own sessions.

- SSH profiles count unclosed SSH sessions. Idle or exited sessions still count until closed.

- A registered Worktree without sessions and a merely selected profile do not light up. Redis and
  database rings require a successful connected state; opening, disconnected, busy or dirty state
  alone does not qualify.

- Rings disappear after the last session closes or a connection disconnects, remain visible when a
  project is folded, and use a darker green in light mode. Accessible descriptions identify open
  sessions or a connection.

- This steady indicator is separate from the blinking unread-completion hint on session icons.

#### Resource-ring checks

- Resource-ring validation: 217 frontend/build-helper tests pass, with eight optional Java/database
  checks skipped; the final focused sidebar regressions also pass. Changed source/test formatting,
  localization, documentation checks, TypeScript, the production frontend build and an isolated
  macOS desktop build pass.

- Native QA (`sh.uterm.desktop.qa.resourcerings`) renders the real Sidebar with isolated fixture
  state and verifies green rings for all five resource types, dark/light contrast, retained
  indication when folded, disappearance after sessions/connections close, and single-line name
  truncation at 176 px. The fixtures do not connect to servers; live SSH/Redis/database and
  Windows/Linux runtime acceptance remain pending.

#### Ring-color checks on Windows

- Ring-color validation on Windows: the focused activity-state regression, changed-style formatting,
  documentation checks and TypeScript/production build pass. An isolated Tauri/WebView2 host
  (`sh.uterm.desktop.qa.sidebarclose`) verifies all five resource types in dark/light mode: active
  icons and Redis glyph borders retain their inactive colors, while only the outer ring and glow are
  green.

- Folding retains the ring and original icon color. The fixture uses no real sessions or server
  connections; macOS/Linux runtime acceptance remains pending.

### Section folding and bulk actions

Sidebar section headings, including Active, Pinned, SSH, Redis, Databases and Projects, let you
click the name, arrow or remaining blank space across the full heading height to expand or collapse
the section independently. Enter/Space on the focused heading performs the same action.

- Right-side Add and bulk expand/collapse buttons act independently without toggling the section.
  Sections start expanded; folding is kept for the current app run and retained when the footer
  hides and shows a section.

- Folding only hides the sidebar entries, preserving SSH sessions, connected workbenches, selection,
  drafts and transactions. Add buttons remain available while folded.

- The bulk expand/collapse button appears only when its section contains project or Worktree
  folders. Its tree icon has a minus sign for collapsing sessions and a plus sign for expanding
  them. An empty Projects section retains its heading and Add project entry.

#### Bulk-action visibility checks

- Bulk-action visibility validation: rendering the actual Sidebar component confirms that the action
  is absent with no projects, appears enabled after adding a project, still folds its folders, and
  disappears after the last project is removed. Five sidebar tests, TypeScript and changed-source
  formatting pass.

- Isolated Linux desktop checks verify both tree icons in dark and light themes and fold a temporary
  project with a Worktree. Native visibility checks for an empty section remain pending.

#### Section-heading checks on Windows

- Section-heading validation on Windows: all six focused sidebar checks, changed-style formatting,
  localization, documentation checks and TypeScript/production build pass. An isolated native
  Tauri/WebView2 QA host (`sh.uterm.desktop.qa.sidebarmenus`) renders the real Sidebar with
  temporary state and verifies all six headings: blank-space clicks at the top/bottom of the
  full-height button, independent folding, name/arrow clicks, Enter/Space, right-click isolation,
  independent Add/component/bulk actions, retained sessions/profiles/selection and retained folding
  after hiding/showing.

- Chinese/dark 248 px and English/light 176 px layouts pass visual inspection. The fixtures do not
  start real sessions, connect to servers or open application dialogs; full-application integration
  and macOS/Linux acceptance of the expanded click area remain unverified.

- The focused suite retains existing Vite WebSocket-port warnings, and the production build retains
  its large-chunk warning.

### Connection categories

The sidebar icon rail always offers SSH, Redis and database categories. Selecting a category filters
the list without changing profiles, sessions, connections, drafts or transactions. Settings →
Appearance → Icon highlight sets the selected navigation and inspector icon color.

### Adding connections from the footer

The rail's + menu offers New terminal, Add project, enabled Agent chats, Add SSH connection, Add
Redis connection and Add database connection. All three connection actions remain available,
including while a section is folded or the content list is hidden. Choosing an item closes the menu
and opens the existing connection dialog. Long labels wrap within the menu.

#### Connection-category and Add-menu checks

Automated checks cover folding, all eight legacy visibility-setting combinations, retained
profiles/sessions/selection, bilingual labels and a single correct Add callback with menu dismissal.
See [Sidebar styles](#sidebar-styles) for current platform validation.

### Middle-click to Close Session

Middle-click a sidebar session row or a terminal pane's title to Close Session, terminating that
session's process through the existing close flow. This works for project, Worktree, pinned and
standalone terminal/Agent sessions.

Middle-click does not select the sidebar target or trigger its context menu; terminal content
retains its existing mouse behavior. Close failures remain visible and retain the session for retry.

#### Validation and limits

- Windows validation: 158 frontend/build-helper tests pass, with two platform-specific tests
  skipped; 40 backend tests, 16 local-service tests, locked dependency installation,
  TypeScript/production build, localization and documentation checks pass. Component regression
  coverage includes project terminals, Agents, Worktrees and standalone terminals/chats,
  default-event suppression and right-button exclusion.

- Native Windows/macOS mouse acceptance remains pending. The production build retains its
  large-chunk warning.

### Active project tree

**Active** shows complete project trees for projects with open terminal or Agent sessions,
standalone builds or dependency installs. Activity in a Worktree also counts. **All** shows active
projects across workspaces. **Current** shows active projects in the current workspace.

- Projects with a running Java, Python or frontend launch appear in the bottom panel's **Running
  tasks** list, outside the regular workspace trees. Open sessions and standalone builds or installs
  are still accessible under **Active**. In **All**, pinned, color and Git shortcuts stay available.

- When the last launch exits and any remaining sessions, builds and installs end, the tree returns
  to its workspace group in **All** or to Projects/Pinned in **Current**.

- Active is hidden when no projects qualify. Standalone terminals and chats stay in their own
  sections. Active projects and Worktrees with sessions or running tasks initially expand. Their
  folding preferences apply while the project is active.

- Section-wide folding affects only that section; project dragging stays within the same section and
  pin status. Selecting an active project retains its selected session or opens its first stored
  session; selecting a session or a Worktree with sessions uses the editor save/close guard and is
  disabled during pending transitions.

- Project removal stays disabled until every session closes. Session and workspace changes update
  the tree immediately.

### Project paths and workspace moves

Project context menus offer **Copy project path** for the absolute local directory. In a logical
workspace, **Move to workspace** lists the other logical workspaces by name. Hover, click or press
Right Arrow to expand it. Use Up or Down to select a destination and Left Arrow or Escape to return.

- The submenu displays above the parent menu without being clipped by its scroll area. It opens
  toward the available space near window edges and scrolls for long lists. With no other workspace,
  moving is disabled.

- Moving changes workspace membership only, preserving project files and sessions. New Worktree
  remains in the project menu; New terminal and Refresh Worktrees are not offered there.

- Create terminals through the toolbar, welcome page or shortcuts. Logical workspaces load Worktrees
  with their projects. Clipboard failures remain visible.

### Delete a logical workspace

In **Settings → Workspace**, click **Delete** next to a logical workspace. If it has linked
projects, check the count and choose how to handle them before clicking **Delete workspace**.

- **Move to another workspace** keeps project settings and Worktrees. Choose another logical
  workspace. If you delete the current workspace, uBench switches to the destination.
- **Remove project links only** removes the projects from the list. You can add them again from
  their original folders. Both choices leave all files on disk.

Keep at least one workspace. If deletion is disabled, the reason appears below the workspace name.
Close its sessions and open files, stop running tasks and remove saved connections as indicated.

#### Logical workspace deletion validation

Automated tests cover invalid destinations, changes during confirmation, session and connection
checks, and retrying a failed save. In Linux Chromium with simulated desktop services, the Chinese
and English settings screens were checked for moving two projects, removing their links and
cancelling with Escape. Native desktop acceptance is pending.

### Directory workspaces

Use the workspace menu to create a **logical workspace** and add projects individually, or choose
**Add directory workspace…** to populate the project list from a root folder. Both types support
pinning, colors, sessions and per-workspace selection.

1. Select a root folder in the folder picker.
2. Check the project count, enter a name and select **Add**. Each visible immediate subfolder
   becomes a project, including folders without Git. The scan skips hidden folders, links and files
   at the root. It leaves nested folders inside their projects.
3. To pick up file manager changes, switch to the workspace, return focus to the app or select
   **Refresh directory** beside the root path. Directory projects load their Worktrees when
   selected.

If a root is unavailable, uBench keeps the last project list and shows a scan error. On successful
refresh, directories that still exist keep their project settings and sessions. A removed directory
with an open file, session or running task stays visible as unavailable while it is in use.

Use **Manage workspaces** to rename or remove a directory workspace. Removing its registration
leaves the root and its files on disk. Close its files, sessions and tasks and remove its
connections before removing it.

#### Clone a Git repository into the current workspace

1. Select **+** beside the workspace name, then **Clone Git repository…**.
2. Paste an HTTPS, HTTP or SSH address, or an absolute path to a local Git repository. You can
   include the `git clone` prefix. uBench suggests a project folder name that you can edit.
3. In a **directory workspace**, the new folder goes directly under the workspace root. In a
   **logical workspace**, use **Choose folder…** or enter the absolute path to an existing parent
   folder. Only the cloned project joins the logical workspace.
4. Check the destination path and select **Clone and add**. uBench selects the new project when the
   clone finishes. Existing folders are preserved. If the name is taken, choose another name.

Use an installed Git client and configure a credential manager or SSH key for private repositories.
Keep passwords and tokens out of the address. You can cancel a running clone. A clone times out
after 30 minutes. If the clone succeeds but the workspace cannot be saved, **Retry adding** uses the
completed checkout.

#### Copy to a directory workspace

Right-click a project or a Worktree and choose **Copy to directory workspace…**. Select another
directory workspace, confirm the destination folder name and select **Copy project**. This creates
an independent project at the destination and keeps the source directory and sessions in place.

- The copy includes Git history, the current checkout, remotes, staged changes and working files by
  default. A linked Worktree or a checkout with a separate Git directory gets its own `.git`
  directory at the destination.

- **Copy current files as a plain folder** is available when you only need the files. It also works
  for repositories that depend on external Git configuration or object stores, and linked Worktrees
  that share reftable references.

- The copy includes regular hidden files and folders, including entries ignored by Git such as
  `.env`. Use the local file tree to browse hidden configuration files and the Git panel to view the
  copied repository's branches and history.

- Enable **Skip dependency and cache folders** to omit directories named `node_modules`, `.venv` and
  `__pycache__`. The copy skips links and special files and reports the number of skipped entries.

- The dialog displays the number and size of files copied and allows cancellation. The destination
  appears after the copy finishes. An existing name produces an error and leaves the existing folder
  intact. On success, uBench refreshes the destination workspace and offers **Open a project**.

#### Directory workspace validation

- An isolated Linux desktop run in Chinese and English verified cloning from a local HTTP server and
  a local Git path. Checks covered both workspace types, destination paths, project selection,
  commit IDs, the HTTP remote, cancellation cleanup and name collisions. A frontend test covers
  retrying registration after a save failure and refreshing after an earlier scan. Private HTTPS and
  SSH authentication and native Windows and macOS cloning remain unverified.

- Frontend tests verify that refresh and reload preserve project identifiers, settings and sessions.
  They cover missing directories and independent destination projects. Backend tests with temporary
  folders and a Git repository under a Unicode path cover shallow discovery, Git history, Worktree
  copies, cancellation cleanup and protection against an existing destination. Linux backend
  fixtures verify that a linked checkout retains its branch, staged files and remote after the
  shared Git directory is moved. A separate Git directory fixture covers an empty repository. The
  fixtures also cover hidden files and preserving a file when its name matches a skipped directory.

- An isolated Linux desktop using real temporary directories and a Git repository verifies native
  folder selection, keyboard focus, manual refresh, offline list retention, same-name protection,
  optional dependency skipping, Git copy and opening the destination project. The Worktree context
  menu flow also confirms the destination Git panel shows its branch and history after moving the
  source Git directory. The workspace menu, dialogs and settings were visually checked. Native
  Windows and macOS validation remains pending.

<a id="next-and-previous-workspace"></a>

### Workspace shortcuts

The first nine workspaces in the saved list use Cmd+1 through Cmd+9 on macOS or Ctrl+1 through
Ctrl+9 on Windows and Linux. The menu groups workspaces by type and shows each assigned shortcut. A
custom command keeps priority over a number shortcut assigned to the same key.

Use Next workspace and Previous workspace in the command palette or Settings → Keyboard shortcuts.
The defaults are Cmd+Option+] / Cmd+Option+[ on macOS and Ctrl+Alt+] / Ctrl+Alt+[ on Windows. macOS
also lists both commands in the Workspace menu. Shortcuts can be customized or disabled; an existing
custom binding takes precedence over a new default that uses the same keys.

Switching follows the workspace list order, includes empty workspaces and wraps at either end. Each
workspace remembers its project, Worktree and session selection. With fewer than two workspaces,
both commands are unavailable.

Switching from a file uses the existing save/conflict and draft protections. Dialogs and pending
editor transitions block the shortcuts; switching is also available from Redis/database views.
Sessions remain running. Storage failures show an error and retain the current workspace.

#### Workspace shortcut checks

- Focused regression checks cover both platform modifiers, custom/disabled bindings, existing
  binding precedence, list order, empty workspaces, wrapping and selection restoration. App checks
  exercise actual keyboard events, native menu commands, dialog/repeat/composition guards and
  storage failures with mocked desktop services.

- On macOS, all 40 focused checks and 276 frontend/build-helper tests pass, with ten
  optional/platform checks skipped in the full suite. Formatting, localization,
  TypeScript/production and isolated desktop builds pass; the production build retains its
  large-chunk warning.

- Native QA (`sh.uterm.desktop.qa.workspaceshortcuts`) verifies both shortcuts and wrapping between
  two empty workspaces, disabled menu commands with one workspace, the Chinese shortcut settings
  layout and settings-dialog blocking.

- Linux x86-64 desktop QA with temporary projects verifies Ctrl+1 through Ctrl+3, including an empty
  workspace and switching with the menu open. A file modified on disk prompts for confirmation both
  when using a shortcut and when clicking another workspace's project. Choosing Keep Editing retains
  the saved workspace selection and draft. Automated tests exercise Cmd+number, the native menu
  command and custom-binding precedence. Native macOS and Windows number-key checks remain pending.

### Closing a session in another workspace

Close Session brings its target workspace and session into view before requesting termination,
including targets in other workspaces. Each invocation closes only one session; a failed close
retains the target for retry.

#### Validation and limits

- Regression tests cover draining another workspace's project, Worktree, standalone terminal and
  chat sessions. Native cross-workspace shortcut acceptance remains pending.

### Next and Previous session

Next session and Previous session cycle across all workspaces in stored workspace order, visiting
project sessions and then standalone terminals/chats within each workspace. Empty workspaces are
skipped and both directions wrap around.

- Navigation selects the destination workspace, project and Worktree together and remembers the
  previous workspace selection. With no active session it selects the first/last session in the
  current workspace, falling back to all workspaces.

- Editor and pending-transition guards remain active.

#### Validation and limits

- Regression tests cover cross-workspace navigation, wrapping, empty collections and selection
  restoration; native shortcut acceptance remains pending.

### Agent exit and close failures

Agent chats close automatically only on a successful exit (code 0), removing the chat pane and
sidebar entry after final output acknowledgement and successful host cleanup. Failed or unknown
exits retain diagnostics, as do ordinary shell terminals.

A failed Close Session retains the attachment and retries must confirm termination before removing
it; disconnected sessions may require reconnection first. Disconnection alone does not close a chat;
acknowledgement or cleanup failures remain visible.

Native Claude/Codex exit acceptance remains pending.

### Close Session shortcut order

Close Session closes one session per shortcut invocation: the active session in the selected
project, then its remaining sessions (including Worktrees), then other projects in stored order and
finally standalone sessions across workspaces. With no project selected, an active standalone
session takes priority.

When a file is displayed, the same Close Session shortcut (Cmd+W on macOS, Ctrl+W on Windows by
default) closes that file tab first, saving changes through the existing conflict/draft guard
without terminating a session. It is disabled during a pending file transition/dialog, or when
neither a file nor sessions remain.

#### Validation and limits

- Sequence tests cover draining all collections; an App shortcut regression test covers saving and
  removing the active file while preserving sessions. Native shortcut acceptance remains pending.

### Adding multiple projects

Add Project supports selecting multiple folders in the native chooser. Review the selected paths and
confirm Add to insert them into the workspace selected at confirmation.

All directories are validated before the batch is saved; existing projects in that workspace are
reused. Manual path entry replaces the multi-selection with a single path.

Choose **Add multiple projects** from **+** in the sidebar. Paste one absolute directory path per
line. Duplicate paths are combined. If any directory is invalid, correct it in the retained list and
submit again.

Native multi-selection interaction remains pending runtime acceptance.

### New chat working directory

New chat from the welcome page, command palette or shortcut uses the selected project's directory
(or selected Worktree directory) and belongs to that project. Without a selected project it uses the
standalone chat directory.

This routing uses the existing project-session creation flow; live Agent working-directory
acceptance remains pending.

### Background session discovery

Background local-session discovery retries every two seconds after each attempt. Connection timeouts
do not show an error banner; other synchronization failures remain visible.

A timeout does not clear saved sessions. When an idle local host exits, uBench waits up to one
second for it to release the lock after it removes its connection file. If a running host still owns
the lock and publishes a connection file, uBench leaves it and its sessions intact.

#### Validation and limits

- Focused automated tests cover timeout suppression and visibility of other failures. Live timeout
  recovery remains unverified.
- Linux tests verified restart after a delayed lock release and preservation of an unavailable
  host's published endpoint. A real terminal kept its alternate screen during reattachment and a
  resize, then returned to the main screen.

### Detach a terminal, switch tabs and set reminders

In the terminal header, choose **Detach session** to suspend input and output in this window while
the process keeps running. Choose **Reconnect** to resume available replay after the acknowledged
position. Replay capacity still limits long detaches. **Close Session** terminates the session.

New installations show terminals and chats from the same directory in the tab bar. Toggle this in
Settings. Existing settings without this option keep it off. Use the plus button to create a
session. Opening Terminal or Chat from the feature list prefers a matching existing session.

In Agent management, select whether new sessions of each CLI retain terminal output after a
successful exit. Set in-app reminders for completion or waiting for input. Clear a reminder to
disable it. **Recent activity** can take you back to a session that still exists.

### Session grouping

Workspaces contain projects, standalone terminals and chats. Projects can contain Git worktrees.

Sessions support pinning, ordering, grouping, ungrouping, split resizing and directional focus.
Groups cannot cross project, worktree or standalone collection boundaries.

### Detachment and reconnection

The Rust local service owns PTYs and output replay. Quitting detaches the UI; Close Session
terminates a process.

Reconnection retains session identity and acknowledges replay in order. The service requires
authentication and binds only to loopback.

After a local process exits, **Restart** starts a new session in the same tab and split.
**Reconnect** attaches to the existing process. Repeated reconnects share one attempt. If the stream
breaks, **Close Session** checks the original process before stopping it. If the host cannot verify
the process, check **Background sessions** before trying again.

Running sessions prevent replacement of their service executable.

#### Session recovery checks

Linux host and component tests cover repeated local restarts and the position of split tabs.
Simulated disconnects cover repeated reconnects, closing while reconnecting and a failed reconnect
followed by **Close Session**.

### Saved workspace data

The main window saves changes to workspace, project, Worktree and session selection in order. If
storage fails, the previous selection stays active and the error appears in the window. Identical
saved state is reused.

Workspace storage uses schema version 7, accepts versions 3, 4, 5 and 6 and retains each original
version backup before saving upgraded data; settings accept version 1 and require valid current
fields. Invalid or unsupported saved data produces an error without overwriting the original value.

Startup reads only this application's workspace, without importing another application's state.

An unchanged Worktree scan keeps the saved workspace as-is. Startup backs up and saves a validated
older schema during migration.

Worktree discovery runs at most four requests at once. A repository change refreshes the owning
project, including its linked Worktrees. Late results for removed or replaced projects are ignored.
Creating or deleting a Worktree also invalidates scans of the previous list.

#### Workspace refresh checks

Chromium with simulated desktop responses verified zero workspace writes after scanning 100
unchanged projects. Linux component checks cover Worktree creation and deletion during a pending
scan, failed storage writes and migration of saved Redis and database profiles.

### Agent detection in shell sessions

Ordinary shell sessions on macOS and Windows recognize descendant Claude/Codex executables and
display their Agent icon in the sidebar. Unix process snapshots retain full executable paths even
beyond the default ps column width; a real subprocess regression covers a long path with spaces.

Detection refreshes at most once per second; exiting the Agent restores the terminal icon. Only
executable names `claude`/`codex` (or their Windows `.exe` names) are recognized; Node.js wrappers
and custom Agent names are not identified.

#### Validation and limits

- Process-tree tests cover session isolation, ambiguous matches, paths with spaces and clearing
  identity after exit; all local-service tests, formatting, documentation checks and
  frontend/desktop builds pass on macOS. Native icon switching and Windows runtime acceptance remain
  unverified.

### Removing a saved connection

Removing an SSH, Redis or database connection opens a confirmation dialog showing the connection
name and explaining that its saved profile and remembered password will be deleted. Only Confirm
removal starts removal; Cancel or Escape keeps the profile and password and returns focus to the
entry.

Cancel receives initial focus. Existing session, file, transfer, connection, draft and
SSH-dependency protections still apply.

A pending confirmation is cancelled if the profile changes, becomes protected, disappears, the
workspace changes or the sidebar/connection section is hidden.

#### Connection-removal checks

- Connection-removal validation: five connection-related frontend regressions pass. Focused
  component coverage includes all three connection types in Simplified Chinese and English,
  cancellation, Escape, initial/returned focus, a single callback after confirmation, live
  protection changes and invalidated targets.

- An isolated Windows desktop app (`sh.uterm.desktop.qa.connectionremoval`) verifies both languages,
  Cancel/Escape preserving saved profiles, returned focus and confirmed profile removal for all
  three types using disposable profiles without credentials or server connections. Dark/light
  dialogs and long-name wrapping pass visual inspection.

- Frozen dependency installation, changed-file formatting, localization/documentation checks,
  TypeScript/production build and the isolated desktop build pass. The full frontend suite
  encountered a Vite SSR module-loading timeout.

- Remembered-credential integration and macOS/Linux runtime acceptance remain unverified; the
  production build retains its large-chunk warning.

## SSH and remote files

### Connection setup

The sidebar lists SSH connections from all workspaces. Selecting a connection or remote session
keeps the current workspace selected. Add a connection with a host address, port (default 22),
username, remote system (Linux/macOS or Windows) and optional file root.

- Choose Host address or OpenSSH configuration. Authentication defaults to OpenSSH automatic
  selection. More settings contains the optional connection name, remote system and file root; a
  blank name uses the host. Save only stores the profile; Save and connect stores it before creating
  a terminal. Failed storage never authorizes a new login.

- Show effective configuration runs the system client's configuration resolution without opening a
  remote login. It shows the effective username, address, port and whether a jump host or proxy is
  configured. Explicit username/port values override inherited configuration; blank values in alias
  mode remain inherited.

- A blank username uses OpenSSH configuration or the local account; a blank root uses the server
  login directory. Host alias mode retains existing profiles and reads `~/.ssh/config`, including
  Include files, without rewriting it.

- Blank port/username in alias mode inherit OpenSSH values. Authentication supports OpenSSH
  automatic selection, a private-key file/ssh-agent, or a password entered in the connection dialog.

- System OpenSSH must be installed; Windows users can install the OpenSSH Client optional feature.
  No SSH executable, JVM or new runtime dependency is bundled for these connection options.

### Quick connections and host search

Choose **Quick SSH connection** in the SSH sidebar and enter a Host alias, `user@host:port` or
`ssh://user@host:port`. IPv6 addresses with a port use brackets, such as `user@[::1]:2222`. A plain
alias inherits OpenSSH configuration; explicit addresses default to port 22. Commands, embedded
passwords, URL paths and invalid ports are rejected.

Quick connections use automatic OpenSSH authentication in the terminal. They appear as Temporary;
their local settings remain available for attachment after reopening the app. Closing the last
session removes a temporary connection after file channels, file tabs, transfers and tunnels have
been released. **Save connection** keeps the profile without changing existing sessions. Save it
before selecting it for a Redis or database tunnel.

**Search SSH hosts** filters all connections by name, host and username, ignoring case. Clear the
search to show every host.

### Jump hosts

In **More settings → Jump host (optional)**, choose an OpenSSH alias or enter one jump endpoint,
such as `ops@bastion:2222`. Leaving it blank inherits OpenSSH configuration. The effective
configuration preview includes the jump setting without logging in.

The same jump setting is used by terminals, SFTP, port forwarding and Redis tunnels. The jump host
uses its own OpenSSH configuration or ssh-agent; a saved target password or target-specific key is
not automatically applied to the jump host. Password mode does not support jump hosts. Multiple
jumps and ProxyCommand remain available through existing OpenSSH aliases. Older session hosts must
be safely restarted before creating sessions with an explicit jump setting.

### Local port forwarding

Open **Port forwarding** in the SSH connection header. Enter a local port, a remote address and a
remote port, then select **Add forwarding**. Rules are saved with the connection and start only when
**Start forwarding** is selected. The SSH server accesses the remote address, so `127.0.0.1` refers
to that server. Local listeners bind only to `127.0.0.1`.

Startup, listening, failure and stopped states are shown independently of terminals and SFTP. A
listening status confirms the local SSH listener, not remote service availability. **Stop
forwarding** releases the process and port; active rules cannot be removed. Hiding the panel keeps
forwarding active. Quitting stops these forwards; reopening does not restart them. Terminal
attachment continues to follow its existing lifecycle.

Opening Port forwarding hides the remote file panel while preserving its connection. Opening Remote
files hides the forwarding panel while leaving active forwards running.

- Save up to 16 rules per connection. Listening ports must be unique within each direction and
  connection. Up to 16 forwards can run across the app. Ports must be 1–65535. Occupied ports and
  authentication failures remain visible; startup waits up to 60 seconds.
- Automatic/key authentication requires trusted hosts and noninteractive keys/ssh-agent. Password
  authentication follows the existing password and fingerprint policy. The connection remains
  protected from editing or removal during startup or forwarding.
- Choose **Remote forwarding** to forward a loopback port on the SSH server to `127.0.0.1` on this
  device. Confirm again before starting. Check the server's `GatewayPorts` setting and permissions
  because they can expose the listener more widely. Remote confirmation only means that SSH accepted
  the listener.

- Both directions support TCP. This panel excludes dynamic SOCKS and automatic startup. Choose an
  OpenSSH profile without existing forwarding rules to avoid unintended listeners.

### Connection workspace

Selecting a host returns to its last selected session in the current app run, or shows the
connection overview if it has no sessions. The overview lists the remote system, authentication and
file root. Selection does not open an SFTP connection.

The connection header shows the current session's target, resolved endpoint, terminal process status
and file connection status. New SSH terminal, Remote files and Edit SSH connection stay nearby.
Editing remains disabled while sessions, file connections, retained file tabs, transfers or
dependent workbenches use the connection.

Terminal status describes the local SSH process or attachment, not successful server authentication.
Complete fingerprint and interactive authentication prompts in the terminal. Ended sessions retain
their output; reattaching restores an existing local attachment, while a new terminal starts a new
remote login.

### Passwords and host verification

Passwords last for the current app run unless Remember password is selected. Remembered SSH
passwords are stored in macOS Keychain or Windows Credential Manager; workspace/session data
contains only an opaque reference.

Editing can keep a password by leaving its field blank, or move it between temporary memory and the
system store. Passwords bind to the connection and resolved endpoint, so target changes require
reentry.

Storage failures roll back only newly created credentials and preserve the old profile. Secrets are
not returned from the store to the frontend or placed in process arguments, environment variables,
workspace files or logs.

A short-lived authenticated loopback helper supplies the password once through OpenSSH askpass; the
helper reuses the app executable. Password mode supports ordinary password authentication, with a
native confirmation for unknown host fingerprints.

It rejects ProxyJump/ProxyCommand, verification codes and password-change prompts. Automatic/key
modes retain OpenSSH jump-host behavior; add encrypted keys to ssh-agent before using files or
tunnels.

### SSH session lifecycle

Each connection supports multiple terminal sessions, pinning, ordering and splits within that
connection. SSH runs inside the existing local PTY service with normal terminal input, resizing and
output replay.

Automatic/key modes retain terminal fingerprint and interactive authentication prompts; password
mode uses the configured password and native fingerprint confirmation. Quitting detaches while the
local SSH process continues; Close Session terminates that SSH process.

Remote process survival depends on the server. Reopening attaches to existing sessions without
silently starting new network logins.

Restart creates a new session and retains the old output. A network failure does not restore the
original remote shell; persistent server tasks require a tool such as tmux.

Older background services must be safely restarted after closing their sessions to enable SSH.

### Opening remote files

Open Remote files, then choose Connect files to start SFTP using the profile's host, port, username
and authentication. Connection progress and errors are separate from terminal status. Closing the
panel retains its cached connection; Disconnect files passes through editor save protection and
releases only file channels. Reconnect also passes through that protection and keeps the previously
resolved endpoint and root as its expected target. Neither selecting a host nor disconnecting files
starts a login automatically.

Automatic/key modes require a trusted host and noninteractive key/ssh-agent authentication; confirm
an unknown host in an SSH terminal first.

Password mode can also confirm a new host in a native dialog. File roots are independent of shell
`cd`; Windows roots must use local drive paths, not UNC shares.

Remote Git, GitHub, local directory tools, full-tree search, directory transfers and transfer resume
are unavailable.

### Editing within the remote root

The file tree supports hidden files, text editing, supported image/PDF previews, creating
files/directories, renaming and deleting files or directories with all their contents. Deletion
requires confirmation and cannot remove the selected root. Text retains the existing 2 MB limit,
UTF-8/BOM and line-ending handling, conflict checks, save/close guards and local recovery drafts.

A file’s identity includes its SSH connection, resolved endpoint and canonical root, so drafts
cannot silently move to another server after configuration changes. Symbolic-link reads stay inside
the root; mutations through links are rejected.

Paths are interpreted using server rules. Remote filenames containing backslashes, colons or control
characters are excluded.

### Safe saves and conflicts

Saves use a same-directory temporary file, content version checks and the server’s
`posix-rename@openssh.com` extension; the original is never deleted as an overwrite fallback.
Servers without safe replacement allow reading, downloads and new-file uploads but open existing
files read-only.

Normal permission bits are retained when available; uBench does not preserve Windows ACLs. Conflict
checks are optimistic and do not lock out other server writers.

Network failure after a commit can leave its result uncertain; retain the draft and reread before
retrying.

### Transfers and connection protection

Upload files from the toolbar or a directory’s context menu; download an ordinary file from its
context menu into a native save dialog. Transfers stream bounded chunks and show byte progress,
completion, errors and cancellation.

Cancellation remains available during the final download check. If cancellation succeeds, the
existing destination stays intact. Once replacement starts, uBench reports that cancellation is no
longer possible.

While a host waits for authentication, other hosts remain available. Concurrent requests for the
same connection share the attempt. Failed attempts release the reserved slot.

- Upload overwrite is off until explicitly selected; directory and link transfers are rejected.
  Cancellation attempts to remove temporary files, while disconnection may leave a `.ubench-*`
  temporary file for manual cleanup.

- Quitting with active transfers offers waiting or cancelling transfers before the editor save
  guard. Updates are blocked during transfers.

- At most four transfers and sixteen cached remote file connections are allowed; Reconnect releases
  that connection’s previous file channels. Editing and removal are disabled while a connection has
  sessions, retained file tabs, active transfers, starting/running port forwards or a
  connected/busy/dirty Redis workbench using it.

- Removal also requires removing dependent Redis profiles. Saving an idle SSH profile updates
  dependent Redis profiles; remembered Redis credentials remain bound to their original endpoint.

- Existing sessions retain their target.

#### SSH and SFTP checks

Ten Linux backend tests cover connection reservations, cleanup after failure and cancellation before
the final download write. The concurrency checks use controlled waits. Real SSH authentication
prompts and network interruptions require separate checks.

- On Linux, five concurrent test runs covered SSH listener readiness, early exit, timeout and
  cancellation. The timeout test starts its short timer after the child reports a different
  listening port.

- Windows automated checks: 17 focused frontend tests pass, including quick-address validation,
  temporary connection cleanup/promotion, host filtering, jump/rule persistence, Redis profile
  resolution, forwarding save failures and explicit start/stop, plus the existing SSH/SFTP guards.
  All 102 regular backend tests and 26 local-service tests pass; six optional backend tests remain
  ignored. Process fixtures cover listener readiness, startup exit, timeout, cancellation and
  cleanup; they do not establish a real SSH forwarding connection.

- The full Windows frontend run passes with 241 passed and 11 skipped. Changed-file formatting,
  TypeScript, localization, documentation checks and the isolated desktop build pass.

- An isolated Windows application (`sh.uterm.desktop.qa.sshredesign`) verified the native connection
  form, default automatic authentication, Save only returning to an overview with zero sessions,
  effective OpenSSH endpoint display, a remote file panel that stays disconnected until requested,
  and independent SFTP connection progress and failure feedback. These checks used a loopback
  profile, not a successfully authenticated remote service. Real Windows SSH/SFTP authentication,
  Credential Manager and macOS/Linux acceptance of the redesigned interface remain pending.

- An isolated Windows application (`sh.uterm.desktop.qa.sshp1`) checked quick connection creation,
  the Temporary marker, saving a connection, explicit forwarding startup and separate failure
  feedback against an unavailable loopback endpoint. Reopening retained saved rules without starting
  them. At 640×420, the connection header, forwarding rules and scrollable jump-host form were
  visually inspected. Successful forwarding, a real jump server, password forwarding and the
  redesigned macOS/Linux runtime remain pending acceptance.

- Validation: macOS automated tests exercise migration, connection/session isolation, grouping,
  target validation, remote draft identity, attach-only restoration, exclusion of local tools and
  bounded progress updates. Real system SFTP-server tests cover Chinese names, safe saves,
  conflicts, root escape/link rejection, file mutations, streamed upload/download, cancelled
  overwrite and temporary-file cleanup.

- An isolated native app (`sh.uterm.desktop.qa.ssh`) connected to a loopback OpenSSH server and
  verified fingerprint confirmation, remote shell output, detach/relaunch attachment and replay,
  independent split closing, file editing, conflict retention, upload/download with matching bytes,
  file-channel reconnection, transfer progress, cancellation cleanup and the transfer exit guard.
  Additional password/connection validation: 187 frontend/build-helper tests, 32 host tests, 56
  regular backend tests and all six Redis-specific tests pass on macOS.

- Coverage includes legacy option serialization, schema 6 upgrades, invalid/secret-field rejection,
  distinct port/user/key arguments, credential target binding, failed-save cleanup, full Redis
  tunnel snapshots and authenticated one-use askpass with bounded messages, fingerprint
  approval/rejection and unexpected-prompt rejection.

- Isolated native QA (`sh.uterm.desktop.qa.sshauth`) uses real system OpenSSH with a disposable
  loopback password server to verify explicit port/username, alias inheritance/HostKeyAlias,
  password SFTP reading and Chinese-text saving, terminal output/reattachment, Redis tunnel PING and
  value reads, Keychain save/read after app restart, credential removal, temporary-password expiry
  on restart, and approving/cancelling the native host-fingerprint sheet.

- Windows client/server, Credential Manager and Linux runtime remain unverified; password-mode jump
  hosts and OTP are unsupported.

Current SSH authentication options add code without new runtime dependencies. Current release
installer sizes have not been measured; the isolated debug application build is validation evidence,
not an installer-size estimate.

## Redis connections and workbench

### Redis connection setup

The Redis sidebar lists connections from all workspaces. Open a profile while keeping the current
workspace selected. Add a name, host, port, database number and optional ACL username and password
from the sidebar.

- Clear **Remember password** to test and connect using only the password entered in the form.
  Leaving it blank tests unauthenticated access. Saving removes the old credential. To reuse a saved
  password, keep the option selected. If the connection target changes, enter the password again.

- Test connection performs authentication and PING, then releases its temporary connection. Profiles
  are restored without connecting automatically.

- Connections support direct TCP, TLS, or a system OpenSSH tunnel selected from an existing SSH
  connection. In tunnel mode the SSH server connects to the configured Redis host; `127.0.0.1`
  refers to that server.

- Tunnels reuse the selected profile’s host, port, username and automatic/key/password
  authentication and require TCP forwarding permission. Legacy alias-only Redis profiles remain
  supported.

- The SSH selector references saved profiles, including their jump setting. Opening the Redis
  connection editor or selecting a workbench resolves the current profile; saving an idle SSH
  profile also updates dependent Redis settings. Active workbenches retain their protected target
  until disconnected. Temporary SSH connections must be saved first. Redis owns its tunnel process
  independently of terminal, SFTP and local port forwarding processes.

- Password-mode host confirmation and credential lifetime follow the SSH profile. TLS can also run
  inside a tunnel and always verifies the Redis server name; use an optional PEM CA certificate and
  server-name override.

- System trust is used when CA is blank. Mutual TLS is unavailable.

### Read-only mode and connection lifecycle

The workbench shows server version, role and PING latency when permitted; unavailable metadata does
not prevent browsing. Select DB explicitly; server restrictions remain visible.

Each connection starts read-only, including after Reconnect. Rust enforces the write switch
independently of the UI, while Redis ACLs remain authoritative.

Multiple workbenches retain their connection and in-memory editor state when hidden or when another
workspace is selected. Cmd/Ctrl+W hides the Redis view without closing a local terminal.

Explicit Disconnect closes the database connection and SSH process. Reconnect creates a fresh
connection, retains the selected DB and verifies the original endpoint before reusing the in-memory
password.

Quit releases Redis connections and tunnels; terminal sessions keep their existing detach behavior.

### Toolbar and narrow-window layout

The toolbar shows connection status, name, endpoint, DB and the read-only/editing switch. Selecting
a key updates the detail area and leaves the toolbar focused on connection controls. Reconnect and
Disconnect are always visible side by side while connected.

- The two buttons stay together if a narrow toolbar wraps. Connection information retains its own
  menu.

- Key navigation starts at 280 pixels and supports pointer or keyboard resizing; grouping and width
  stay in memory for this run. Below 720 pixels of workbench width, Browse keys opens a drawer with
  search focus, trapped Tab navigation and Escape/backdrop dismissal.

- Selecting a key closes the drawer. Small windows scroll the detail area independently.

- Controls, menus and dialogs use the current interface theme and language.

#### Redis toolbar checks

- Linux Chromium checks with simulated Redis replies covered key selection, read-only mode,
  reconnecting and disconnecting at 980 pixels in Chinese and 640 pixels in English. The toolbar
  stayed free of AI actions in both layouts.

- Connection-toolbar validation: all nine existing Redis UI regressions, formatting, localization
  and TypeScript/production build checks pass. The isolated macOS app
  (`sh.uterm.desktop.qa.redistoolbar`) uses simulated Redis replies and verifies directly visible,
  side-by-side Reconnect/Disconnect buttons at 900 and 640 pixel workbench widths, Simplified
  Chinese/English labels, and both actions.

- This checks WebView interaction rather than a live Redis connection. Windows/Linux runtime
  acceptance remains pending; production builds retain the existing large-chunk warning.

### Key search and refresh

Key search accepts the entered Redis glob pattern without adding wildcards; Enter or Search starts a
new scan. Refresh keys restarts with the current input and retains the selected detail and draft,
including when that key is absent from the current scan batch.

Group counts describe loaded keys, not database totals. The footer distinguishes
incomplete/completed scans, empty batches and the 10,000-key limit.

Empty batches remain resumable until the cursor reaches zero. There is no background scanning or TTL
polling.

Keys longer than 4,096 bytes are skipped. The footer reports how many were skipped. **Load more**
still works when an entire batch was skipped and the cursor has more results.

### Collection browsing and drafts

Hash browsing retains its current member batch and pattern while a separate lower pane opens a
field. Changing fields, member searches/pages, reloading or closing the field editor protects
unsaved changes.

Successful field saves update a loaded row; initial Hash creation reads the server's member count
and TTL without closing the saved field. List tables show index/value, Set tables show members and
ZSet tables show member/score; range-based collections provide previous/next navigation.

String metadata reports bytes, collection metadata reports member counts, and field metadata reports
value bytes rather than Redis memory usage. TTL displays an explicit duration or No expiration, with
the millisecond snapshot available on hover.

**New key** requires an unused name. **Add field** requires an existing Hash and an unused field
name. Saving keeps the current TTL. If the Hash expires, the draft stays open. Before deleting a
field, uBench checks the value you read. If the field changed or disappeared, reload the Hash and
review the current value.

New keys, added fields, renames and TTL changes use dialogs; delete actions identify the connection,
DB and target. Creation dialogs open an unsaved value draft; Save writes it.

Rename, TTL and deletion dialogs use a single final confirmation. Dialogs and field panes restore
focus to their entry points.

Binary keys keep their original bytes; copying a key is available only for text names. Binary and
oversized values retain their bounded read-only previews.

The Console starts collapsed and continues to accept only the registered read-only commands.

#### Redis layout checks

- Redis layout validation: nine focused UI regressions cover retained dirty drafts and collapsed
  groups during refresh, resumable empty batches, Hash batch retention and save/discard/cancel
  guards, failed mutations, single confirmations and DB targeting, binary identities, type-specific
  tables, bounded large-value paging, initial Hash metadata and drawer/resizer keyboard behavior.

- On macOS, the full frontend suite passes 208 tests with eight skipped; 73 regular backend tests
  pass with four opt-in tests ignored, and explicitly running the Redis suite passes all seven tests
  including real Redis integration. Formatting, localization, documentation, TypeScript/production
  build and isolated desktop build checks pass.

- Native QA (`sh.uterm.desktop.qa.redislayout`) connects to disposable loopback Redis and verifies
  1440×900 and 1024×768 layouts, the 640×420 drawer and scrollable editor, Simplified Chinese/dark
  and English/light interfaces, Hash editing/formatting and save guards. Windows/Linux runtime
  acceptance of this layout remains pending.

### Scan and value limits

Keys use cursor-based SCAN with a COUNT hint of 200, optional glob patterns, deduplication and colon
grouping. Empty scan pages return without a metadata request or timeout and do not imply completion;
continue until cursor zero.

- At most 10,000 keys are retained per workbench; narrow the pattern at the limit. String values
  support 1 MB byte-range previews and editing when the complete value is valid UTF-8 and no larger
  than 1 MB.

- Hash fields support incremental browsing and individual editing. Lists and sorted sets use
  200-member ranges; sets and hashes use cursor scanning with member patterns.

- List browsing reads just the requested page. Before editing or deleting by index, uBench checks
  the length and visible page against a bounded full snapshot. Refresh and review the page if either
  has changed. Saving still checks the full snapshot for concurrent changes.

- Collection cells show at most 64 KB; unusually large scan batches are marked partial and require a
  narrower pattern. Keys/field names are limited to 4096 bytes.

- Binary keys retain their original byte identity, and invalid UTF-8 values show a hexadecimal
  preview. A 16 MB protocol-read budget closes oversized responses rather than retaining an
  unbounded reply.

### Binary and Java serialization previews

Redis previews show complete Java-serialized strings and boxed primitive values as readable values.
This works for String keys, Hash values and List, Set, or ZSet members. Java `Long` values display
their exact decimal digits. In collection tables, complex Java objects show their class name when it
can be read. Select a Hash field to inspect the details, or expand a Java List, Set, or ZSet member
to see its original hexadecimal preview.

String and Hash field details keep the first 256 bytes as hexadecimal. The serialization section
shows the stream version and, when readable, the first class description and serialVersionUID.
Expand **Fields** to see field names and types.

- Readable UTF-8 text preserves visible strings, replaces control characters with · and invalid
  bytes with �, and is limited to the current page’s first 64 KB. Metadata inspection is limited to
  256 fields and 4096 bytes per name/type string.

- Java inspection reads up to 4 KB per collection cell and 64 KB in the detail pane. Truncated or
  unsupported values fall back to the recognized metadata and original bytes. Only the first String
  page can identify the stream header. The preview is read-only and leaves the stored bytes intact.

- No JVM or additional runtime dependency is required.

### Editing and write protection

Enable editing to create String, Hash, List, Set or ZSet data, edit a String or individual Hash
field, delete a Hash field, rename without overwriting another key, delete a key, or set/clear TTL.
Saves serialize WATCH/read/compare/MULTI/EXEC on the connection and reject stale or missing
originals.

For List, Set and ZSet, choose **New key**, enter a name and select the type, then choose **Create**
to open the initial member draft. Enter the value and choose **Save** to create the key. An empty
value is a valid member; creating an empty collection without a member is unavailable. An existing
key is never overwritten.

- Use **Add member**, **Edit member** and **Delete member** above or inside the member table. List
  additions go to the start or end, and edits/deletions target the displayed zero-based index,
  including when values are duplicated. Set edits replace a member. ZSet edits change the member,
  its score, or both; scores accept finite, representable decimal numbers and scientific notation.
  Nonzero inputs that underflow to zero are rejected. Adding or replacing a Set/ZSet member refuses
  an existing destination member.

- Adding and editing open a draft; only **Save** writes. Score-only changes also count as unsaved.
  Changing members, paging, closing the editor, switching targets, disconnecting or exiting uses the
  save/discard/cancel guard. Failed saves retain the value and score. Deleting a member uses one
  confirmation showing the connection, DB, key and member/index; deleting the last member also
  deletes the key.

- List index edits compare a complete snapshot, limited to 10,000 members and 1 MB of combined value
  bytes. Larger lists remain browsable and accept start/end additions. Set edits check the original
  member; ZSet edits also compare its original score. Existing collection TTLs survive additions,
  edits and deletion of a member when the key remains.

- Complete UTF-8 members shown in the 64 KB table previews can be edited; binary or truncated
  previews cannot be edited. Complete binary members can be deleted. Each new member value is
  limited to 1 MB. Successful writes reread the collection and refresh keys; Set filters and ZSet
  ordering can place the changed member outside the displayed batch.

- Existing String saves preserve their current TTL and require server support for KEEPTTL. Save
  failures retain the draft.

- Write timeouts close the connection and report an uncertain result; reread before trying another
  write. No write is replayed automatically.

- Key deletion and key/TTL mutations require confirmation. The console accepts only PING, restricted
  INFO sections, DBSIZE, TYPE, TTL/PTTL, EXISTS and length commands; it does not execute arbitrary
  commands.

- Cluster/Sentinel discovery, subscriptions, Monitor, scripts, bulk import/export and dedicated
  Stream/module views are unavailable.

#### Redis collection editing checks on Windows

- Four focused backend checks pass, including input/score limits and three checks against disposable
  loopback Redis 5.0.14 servers. They cover creation, read-only and DB protection, collisions,
  empty/Unicode members, duplicate list positions, stale snapshots, concurrent edits, TTL
  preservation, score changes, rejection of underflowing scores without changing the original
  member, and removal of the last member.

- On Windows, the full frontend suite passes 246 checks with 11 optional/platform checks skipped.
  All 17 Redis UI/logic checks pass; the two final regressions also pass after the last adjustment,
  covering guarded previous-page navigation and returning to a valid page after deleting a member.
  The regular backend suite passes 105 checks with nine optional checks ignored. Locked dependency
  installation, localization, TypeScript/production build, desktop build, changed-source formatting
  and documentation checks pass. The production build retains its existing large-chunk warning.

- An isolated native Tauri/WebView2 app (`sh.uterm.desktop.qa.redismembers`) renders the real
  workbench and CodeMirror editor with simulated responses. It verifies all five creation options,
  List/Set/ZSet creation and member operations, list insertion position, score-only drafts, retained
  conflict drafts and one deletion confirmation. English/dark and Chinese/light inspection covers
  the wide layout and a 640×420 viewport, including visible Save and save/discard/cancel protection.

- The native UI fixture does not connect to a database; real-service coverage comes from the
  separate disposable Redis checks. macOS/Linux runtime acceptance and authenticated TLS/SSH service
  acceptance remain unverified for these member operations. Existing app and database processes were
  not restarted.

### Credentials and unsaved changes

Passwords are temporary by default. Remember password stores a target-bound entry in macOS Keychain
or Windows Credential Manager; workspace storage contains only its opaque reference.

Changing the endpoint, username, TLS trust or resolved SSH target requires entering and saving the
password again. Passwords are not returned to the frontend from the credential store, added to
command arguments, or written to logs.

Redis values and editor drafts are not written to local storage. Save/discard/cancel guards protect
changing the edited value or DB, disconnecting and reconnecting; quitting also reveals a hidden
dirty workbench.

Active handshakes/writes delay quitting, and unsaved edits or active operations block update
installation. At most eight Redis connections are open at once.

Connected, busy or dirty profiles cannot be edited or removed.

#### Redis connection and write checks

Fourteen Linux backend tests passed, including two-client Hash conflicts, expiry, TTL retention and
mixed or entirely oversized scan batches on disposable loopback Redis servers. Component tests
simulate credential selection and storage failures. They do not verify a native credential store.

- Linux tests with temporary Redis servers covered authenticated connections, TTL, concurrent edits,
  binary values, collection operations, TLS trust and server name checks. Run
  `pnpm test:services redis` to repeat them.

- On a temporary Redis server, command statistics confirmed a single `LRANGE` for the last 200
  members of a 10,000-member list. Tests also cover stale pages, expired keys, duplicate values and
  binary data.

- On macOS, `pnpm test:redis` covered authentication, binary values, DB isolation, SCAN,
  collections, permissions, TTL retention, conflicting concurrent saves, name collisions,
  large-value limits, trusted/untrusted TLS and incorrect certificate names.

- A deterministic lost-EXEC-reply test verifies an uncertain write is never replayed. Frontend tests
  cover schema upgrades, secret rejection, byte identities, quoting, read-only defaults, retained
  hidden drafts, conflicts, reconnection, late connection cleanup and avoiding local-session
  closure.

- Isolated native QA (`sh.uterm.desktop.qa.redis`) with loopback Redis 8.8 and OpenSSH verifies
  direct/TLS/SSH connections, Keychain save/read, Chinese String editing, Hash-field editing,
  conflict retention, draft discard/reload, the exit guard and tunnel cleanup. Windows
  runtime/Credential Manager, Linux desktop end-to-end checks, Redis 6/7, external cloud services
  and credentialed ProxyJump remain unverified.

#### Binary-preview checks

- Binary preview validation: regression tests use a real ObjectOutputStream fixture and cover shared
  type references, modified UTF-8 metadata, signed serialVersionUID, every truncated prefix,
  malformed references/lengths, field/text limits, later-page detection, exact Java scalar values
  and literal markup display without writes. An isolated macOS app
  (`sh.uterm.desktop.qa.redisbinary`) with loopback Redis verifies binary String and Hash-field
  previews, ordinary binary text and the 64 KB truncation message.

- An isolated Linux desktop with loopback Redis verifies session Hashes with boxed Java numbers and
  class names, plus a Set member serialized as a Java string. Automated workspace tests also cover
  List and ZSet members. Native Windows checks and native macOS checks of decoded values are
  pending.

#### Package measurements and scope

- Package measurement with the same macOS ARM64 QA identifier and build parameters: DMG size rises
  from 10,440,236 bytes (10.44 MB) to 10,866,289 bytes (10.87 MB), approximately +0.43 MB; the app
  bundle rises from 29,025,292 bytes (29.03 MB) to 30,484,572 bytes (30.48 MB), approximately +1.46
  MB. Both builds use the README's `CARGO_PROFILE_RELEASE_STRIP=none` workaround.

- No Redis/SSH executables, frontend runtime dependencies or second TLS cryptography backend are
  bundled by this feature. Final native checks additionally verify saved credentials after relaunch,
  read-only reset on reconnect, TLS-over-SSH connection testing and dialog button layout.

- Windows/x64 and signed installer sizes are unmeasured.

## Files and source control

### Code and configuration files

Finder saves folder view settings in `.DS_Store` files on macOS. Local and SSH file trees and local
**Quick open** hide these files. Other dotfiles such as `.env` and `.gitignore` keep their usual
visibility. The files remain on disk and Git status is unchanged.

Open a code or configuration file from the file tree or quick open to read and edit it in the center
pane. YAML (`.yml`/`.yaml`), Properties, TypeScript (`.ts`/`.tsx`) and the other registered
languages load syntax highlighting on demand. Extension matching accepts uppercase names and both
local path separators. Keys, values, comments, keywords and types use distinct syntax styles; colors
follow the actual interface appearance, including Paper and Clear Sky.

The tab shows the file name. Click the path below the tab to copy the project-relative path. Hover
for the full path. Narrow panes keep the file name in view. Use **More actions** for wrapping, font
size, line navigation and file operations.

- Code defaults to 14 px regular text. Indent guides follow the spacing in the file. Hover over the
  fold gutter to see available folds. Folded lines keep their indicator. Java annotations and their
  arguments use separate colors.
- Code and configuration files scroll horizontally with fixed line numbers. **More actions → Word
  wrap** applies to all code files and persists across restarts. Changing wrapping, appearance or
  size preserves your selection, undo history and draft. Markdown source and unknown text wrap
  automatically. Notepad, Redis and SQL retain their own settings.
- Select several lines and choose **Copy context** beside the selection or in the context menu. This
  copies the relative path, line range and selected text in a fenced code block. Ordinary copy only
  copies the selection. For eligible project files, choose **Explain code** from the context menu or
  **More actions**.
- In a local Git project, choose **View changes** to inspect saved changes. If both staged and
  unstaged changes exist, select the version to view. Auto-save keeps that choice while both
  versions are available. Use **Refresh** after external edits. You can open a file's changes even
  when it falls outside the first 2,000 changed paths. **Source** returns to the same editor with
  its draft and undo history intact. Unsaved edits stay out of the diff. A notice identifies
  truncated diffs.

Unknown files display **Plain text**. At the existing highlighting threshold of 262,144 UTF-16 code
units, recognized files display a large-file/plain-text status and remain editable without syntax
highlighting. Editing or undoing a change that reduces the file below this limit restores
highlighting. A failed language load shows an error and keeps plain-text editing available. Reading
limits, read-only access, BOM/line endings and save/conflict protection still apply.

#### Find and replace in a file

Select **Find/replace** or press `Ctrl+F` (`⌘F` on macOS) to search in the upper-right corner of the
editor. The panel reserves space above the code in narrow panes or when it would cover the selected
match.

- Toggle case sensitivity, whole words or regular expressions in the search box. Press `Enter` for
  the next match or `Shift+Enter` for the previous one.
- Use the arrow to the left of the search box or press `Ctrl+H` (`⌘⌥F` on macOS) to expand
  **Replace** and **Replace all**. Read-only files only offer search.
- Press `Esc` to close the panel and return focus to the code. With more than 1,000 matches, the
  counter shows `1000+` and **All matches** is unavailable. You can still navigate between matches.

#### Validation and limits

- All four file search tests passed on Linux using native shortcuts and again with simulated macOS
  and Windows shortcuts. They cover search options, replacement, undo, read-only access and counting
  matches in large files.
- Chromium on Linux verified that each shortcut pair opens Find and Replace and that `Esc` returns
  focus to the code. Checks also cover read-only controls, panel widths from 250 to 1,030 pixels and
  visibility of a selected match on a long first line.
- Tests cover Java annotation colors, YAML, Properties and TypeScript parsing, indentation, reversed
  selections, embedded code fences, line targets in AI source views, language loading failures,
  crossing the highlighting limit while editing, read-only files and draft recovery. Git checks
  cover a renamed file beyond the first status page, nested projects, delayed responses, failed
  diffs and keeping the selected version after auto-save.
- Chromium uses simulated file and Git operations to check both appearances, Chinese and English,
  widths of 320, 460 and 640 pixels, folding, font size, context copying, commit details and staged
  changes. Checks include scrolling a 25,000-line file, read-only files, non-Git folders, undo and
  retrying a failed save.
- Isolated Linux x64 desktop tests use a local Git repository to check the search panel position,
  focus after closing it, inline commit details after switching files, source and diff switching,
  selection and draft retention, file duplication and AI split panes. A Java fixture verifies gutter
  alignment in Black and Paper and word wrap at 640 pixels.
- File listing tests cover `.DS_Store` in the project root, nested folders and ignored configuration
  folders. They verify that a folder with that name and files such as `.DS_Store.bak` stay visible.
  An isolated Linux desktop check and a local OpenSSH SFTP server confirmed the filter.
- On Linux x64, 715 frontend checks, 352 backend checks and 81 local host checks pass with no
  failures. The suites skip 11, 14 and 3 checks respectively. Native Windows and macOS interaction
  checks remain pending.

### Export or duplicate a file

Use **More actions → File actions** in the local text editor to copy the path, export the current
file, open a copy in the same folder or choose a detected external editor. Export and duplication
include current edits and refuse to overwrite existing files. External editors open the on-disk
version. If the file changed on disk, compare it with the draft first.

### File structure

Open a source file and select **File structure** in the left rail. The sidebar lists declarations
from the current editor tab, including classes, interfaces, Java records, methods, functions and
fields. Expand a group to inspect its members. Select a declaration to jump to its name in the
editor. The tree highlights the innermost listed declaration at the caret and refreshes as you edit.

Type a name in **Filter declarations** to find a symbol within its enclosing declarations. The tree
follows source order by default. Use **A–Z** to sort each level by name. Close the panel or select
another left-rail view to return to the rest of the workspace.

The outline uses the text in the active editor buffer, including drafts and read-only files. It
works with Java, Python and Python stubs, JavaScript and TypeScript, including JSX and TSX, without
starting a language server. The tree displays declarations recognized by the parser within the
current file. The size limit is 262,144 UTF-16 code units.

#### Validation

An isolated Linux Tauri window verifies Java records, overloaded methods, collapsing, filtering,
sorting and jump highlighting. It follows Java, TSX and Python editor tabs, restores focus to the
rail on close and updates after a Python declaration is renamed in an unsaved draft. Parser tests
cover CRLF coordinates, Python type stubs and exported TSX declarations. A narrow light window
checks the unsupported-file message and switching sidebar views. Native Windows and macOS checks
remain pending.

### View the current line's Git commit

Place the caret on a line in a tracked local Git or Worktree file. By default, the author, local
date and time, and commit subject appear after the code on that line. Click the entry for the full
subject, timestamp and commit hash. Saved changes awaiting a commit show **Uncommitted**.

Choose **More actions → Git line history** to switch between **End of line**, **Status bar** and
**Off**. The choice persists across restarts. The status bar shows the author and relative time. It
also takes over on blank lines, when text is selected or when there is too little room after the
code.

Drafts pause attribution until you save or undo. Files without history and SSH files have no
attribution.

#### Validation

Git fixtures cover multiple commits by the same author, CRLF, Unicode paths, Worktrees and local
changes. Frontend tests cover inline timestamps and subjects, saved preferences, stale responses on
tab switches and refresh after saving or refocusing the window. Chromium checks with simulated Git
data cover selection, a 390-pixel window and all three display choices across reloads.

Isolated Linux x64 Tauri windows in Chinese and English verified inline history, commit details,
switching to the status bar and back, and uncommitted lines in a local Git repository. Desktop
checks also cover both themes, a 640-pixel window, wrapping, horizontal scrolling, draft suspension
and preference persistence. Windows and macOS interactive checks remain pending.

### File type icons

The file tree, Git change lists, commit details and central file and diff tabs share file type
icons. For example, `README.md` has a blue Markdown icon, `pom.xml` has an orange Maven icon, and
SQL scripts have a teal table icon. File names keep their Git status colors where applicable.

Icons are based on the file name, including for SSH files and historic or deleted Git files. Java
files all use the same icon. Git renames use the new name and show both paths in the hover tooltip.
An unfamiliar file type uses a neutral document icon.

#### Validation

- Automated tests cover filename and suffix precedence, list and tree selection, and file and diff
  tabs. Rust tests use a real repository to check root commits, deletions, and a rename across file
  types with both paths in the diff.
- An isolated Linux x64 desktop app used a temporary Git repository to verify English dark at 1,300
  px and Simplified Chinese light at 760 px. Checks covered file icons alongside Git status, commit
  renames and deletions, mouse and keyboard actions, and scrolling and closing overflowed tabs.
  macOS, Windows and live SSH UI checks remain pending.

### Git change colors in the file tree

**Files → File tree** colors changed files and their parent folders in local Git projects, including
changes in the index and working directory. Collapsed folders also show changes inside them. The
letter on the right and the hover description identify the status alongside its color.

| Marker | Status                           | Color |
| ------ | -------------------------------- | ----- |
| M      | Modified, including type changes | Amber |
| A      | Added or copied                  | Green |
| ?      | Untracked                        | Green |
| R      | Renamed                          | Blue  |
| D      | Deleted item                     | Red   |
| U      | Merge conflict                   | Red   |

Mixed folders use this priority: conflict, modified, renamed, deleted, added, untracked. A renamed
file marks its new location and the old location's parent folders. Deleted files do not create
placeholder rows; their remaining parent folders carry the status. Untracked embedded repositories
mark their directory and ancestors. Clean files use the normal color.

Status refreshes about every four seconds after the previous read finishes, on window focus, with
Refresh files and after file operations. Updating colors retains expanded folders. Selecting a
repository subdirectory marks only paths inside that selection; Worktree roots are supported.
Repeated manual refreshes wait for an unfinished status read of the same root before querying again.
The file tree and sidebar Git changes share a pending read for the same directory. After a local
change, the tree waits for an older sidebar read to finish and requests fresh status. The sidebar
scans the selected project or Worktree first.

The tree marks the first 2,000 changes under the selected root. If there are more, use the page
controls in **Git → Changes** to browse them. Read failures clear stale colors and show an error
while leaving the file list usable. Git change colors apply to the local Git file tree.

#### Validation and limits

- A Linux component test with simulated Git responses verifies that a file added during a sidebar
  read is marked as untracked without waiting for the next poll.

- Windows path/state checks cover both Git columns, conflict combinations, rename/copy handling,
  parent priority, selected-root boundaries, drive/UNC paths and case-sensitive POSIX names. Nine
  component checks cover shared reads, retained expansion, clearing/recovery, errors, truncation,
  stale-root responses, serialized manual refresh, view-switch isolation, focus/timer cleanup and
  canceling operations on colored rows. Chromium with simulated desktop responses verifies one
  selected-directory read on window focus with both the file tree and sidebar Git changes visible.
- The regular backend suite passes 131 checks with nine optional checks ignored. Real temporary Git
  repositories verify non-Git/unborn repositories, staged/working/untracked/deleted files, selected
  subdirectories, untracked embedded repositories and unchanged index bytes. File operations, menus
  and bilingual UI regressions, TypeScript/production build, isolated desktop build, localization,
  formatting and docs checks pass.
- The isolated Windows app (`sh.uterm.desktop.qa.gittree`) reads real files and Git status. Native
  checks cover all six markers, collapsed/expanded ancestors, Chinese filenames, dark/light themes,
  English status descriptions, Windows extended-path subdirectories and automatic clearing after
  restoring files while keeping folders expanded. macOS/Linux runtime and real UNC shares remain
  unverified.

### Opening changed files

In **Commit details → Changed files**, middle-click a file to open its current working copy in the
editor. Left-click to view the commit diff.

In **Git → Changes**, middle-click a file to open its current contents in a file tab. You can also
right-click and choose **Open file**. Left-click opens the diff in the central workspace. If the
file is already open, the editor focuses its existing tab.

The file menu also offers **Copy file path** and **Open in File Manager** for staged, working and
untracked files. The first copies the absolute path. The second reveals the file in the system file
manager when it exists on disk. Deleted files still have a path you can copy.

The menu supports Shift+F10, arrow keys, Home/End and Escape. Opening uses the existing editor tabs,
save-conflict protection and file-size limits. Missing or unreadable files show an error and retain
the current editor. Both ways to open a file are limited to the selected project directory,
including when it is a repository subdirectory.

#### Validation and limits

- Focused Windows regressions cover editor reads versus click diffs, staged/working and untracked
  files, bilingual menu labels, keyboard navigation, menu dismissal, read failures, draft conflicts
  and selected-root path conversion, including Windows extended and UNC paths. App regression also
  verifies returning from an expanded diff to the same cached file while retaining its draft.

- An isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.gitopenfile`) uses a disposable local
  Git repository and real file reads. Native inspection verifies opening files from the Chinese
  menu, clicking for a staged diff, opening full current content including unstaged lines, and
  returning from an expanded diff to an existing editor tab.

- Linux component checks cover middle-click for staged and untracked files, read errors, a pending
  save decision, and the selected project boundary. An isolated Linux desktop run used a disposable
  Git repository to verify left-click diff, middle-click file opening from both lists, and reuse of
  the existing file tab. Native middle-click checks on macOS and Windows remain pending.

- A Linux Tauri run with a temporary repository verified the four menu items fit near the window
  edge, the clipboard contains a full path with Chinese characters and spaces, and Thunar selects
  the file. A missing file shows an error. A component check covers Windows UNC path conversion.
  Native checks for the two menu actions on macOS and Windows remain pending.

- Repository formatting, localization, documentation, TypeScript/production and isolated desktop
  builds pass. The full frontend/build-helper suite reports 397 passed and 10 optional/platform
  checks skipped. The production build retains its existing large-chunk warning.

### Rolling back files

In Git → Changes, right-click a file in Staged or Working directory (or focus it and press
Shift+F10), choose Roll back file, review the path and confirm. This restores both the file's staged
and working changes to HEAD.

- **Select All** checks every selectable file, including collapsed groups. When the list spans
  several pages, **Select page** checks only the current page. For a file with two versions, it
  keeps your choice or defaults to the staged version. **Deselect all** clears the selection.
- To roll back several files, check them under **Changes** and choose **Roll back selected** in the
  header. Review the file list and choose **Confirm rollback**. The action uses the same rollback
  rules for each checked file and keeps unchecked files and the commit message draft.

- Added files, including untracked files and staged files before the first commit, are deleted;
  staged renames restore the original path and remove the new path. The prompt states that rollback
  cannot be undone and initially focuses Cancel.

- Compare and History do not offer rollback. Links, submodules, directories and paths outside the
  selected directory are rejected; a renamed file's original path with other changes must be
  resolved in a terminal.

- Other files are retained.

Rollback runs off the UI thread and is serialized with branch operations. The editor saves and
closes the directory's cached files first; save conflicts retain the draft and block rollback
through the existing Retry/Discard/Cancel flow.

Changing repositories during a pending save cancels rollback. Before the first write, uBench
rechecks HEAD and every selected path, including both sides of a rename. A change to the index, file
type or working contents stops the entire batch. Review the files and confirm again. If a write
fails partway through, refresh to see the remaining changes.

Completion refreshes the file, Git and GitHub panels; failures remain visible through background
refreshes.

#### Validation and limits

- Windows validation: 163 frontend/build-helper tests pass with two platform-specific skips, and all
  48 backend tests pass. Focused regression coverage includes bilingual confirmation/cancellation,
  menu dismissal and focus restoration, save conflicts, duplicate requests, delayed actions,
  persistent errors, staged/working content, deletion, additions, renames, literal Unicode paths,
  root boundaries, links, submodules and stale requests.

- Locked dependency installation, TypeScript/production build, localization, documentation,
  changed-file formatting, both Cargo formatting checks and the isolated desktop build pass. Native
  QA (`sh.uterm.desktop.qa.gitrollback`) verifies the right-click menu, the added-file warning and
  cancellation preserving its content.

- A Linux desktop check with a temporary repository verifies batch cancellation, restoration of
  staged and working edits, and deletion of checked untracked files. The unchecked file remains.
  Automated checks cover stale targets, path scope, renames and the editor save-conflict guard.

- Native rename rollback, editor-conflict interaction, and macOS and Windows batch acceptance remain
  unverified. The production build retains its large-chunk warning.

### Local and remote branches

The toolbar branch picker groups local branches under Local and server branches under Remote
(`remote/branch`). Opening the list queries every configured remote for all advertised branch heads,
including branches not fetched locally and branches outside a single-branch clone's fetch
configuration; tags and symbolic remote HEAD entries are excluded.

- Local branches refresh periodically and on window focus. Remote reads show a loading state and
  per-remote failures without hiding successful results.

- Network access and existing Git credentials are required; authentication or timeout failures
  remain visible and reopening retries the query. Non-Git directories have no picker.

- Detached HEAD and repositories without a first commit can select an available branch.

- **Pull** from the toolbar branch menu runs in the background after the editor's save check. You
  can switch projects and use their files while Git waits for the remote.

### Branch tree and reference previews

Click **Git branches** in the bottom bar to open the history panel. The bottom panel shows the
branch tree on the left and the commit list on the right. Click the launcher again to close it. Drag
the divider to resize the panel or use the header controls to expand and restore it.

- The checked-out branch appears once at the top of **Local branches**, above favorites. It shows
  its full name even when its folder is collapsed. Switching branches moves the new checkout to the
  top and returns the previous branch to its usual place. Previewing a reference keeps the order.
- Other branches and tags form folders by `/`. Remote branches are grouped by remote first. History
  initially follows the current checkout.

- Click a branch or tag to preview its history with the commit graph. Double-click also only
  previews. Use **Switch to this branch** or **Switch and track** in the context menu to change the
  checkout.
- Search matches the full name and expands matching paths. Clearing search restores the saved folder
  folds. Long names have full-name tooltips. Selection, search and folds are retained during this
  run.
- The current-branch dot is separate from the selection background. Local branches show upstream
  ahead/behind counts; branches in another Worktree show an occupancy marker and directory tooltip.
- Favorite local or remote branches from their context menu. After the current branch, favorites
  sort first among siblings. Favorites are saved per repository and shared with its Worktrees.
  Storage errors remain visible.

Local references load before server discovery. Periodic and window-focus refreshes read local state;
Refresh branches also queries servers. Unfetched branches show **Fetch to preview** and support
fetching or switching and tracking. History, comparison and creation from that base become available
after fetching. Remote reads require the existing Git credentials and show failures without hiding
local references. Tags support browsing and creation bases.

Selecting or refreshing a branch updates the bottom history. The right-hand Changes list and its
active diff stay scoped to the selected project or Worktree.

For a directory outside a Git repository, branch, change and history reads leave an empty view
without displaying Git's fatal diagnostic. Previously loaded repository data is cleared; the file
tree drops Git decorations and the top branch selector is hidden. Permission, repository corruption
and other read or action failures remain visible.

Windows regression checks cover plain-directory diagnostics, clearing stale Git/GitHub data,
repository recovery and preservation of permission errors, alongside branch operations, refreshes
and file-status lifecycle checks. An isolated native app (`sh.uterm.desktop.qa.java`) uses a bounded
Git-discovery fixture to verify the file view, hidden top branch selector, branch/Changes/History
views and GitHub empty list without fatal diagnostics. TypeScript/production and isolated desktop
builds, localization, formatting and documentation checks pass. This checks local reads and UI;
credential-dependent GitHub operations and macOS/Linux runtime acceptance remain outside this check.

Right-click a tree row or focus it and press Shift+F10. The menu lists only available actions and
omits the branch name heading. Hover over the row to see the full name or choose **Copy name** from
the menu.

While the editor saves changes before a Git operation, you can still copy a branch name and preview
the history of a fetched branch. Reopen the menu after the operation finishes to switch branches or
make other changes.

The current branch menu hides switching to itself, comparing or merging it with itself, and
deletion. If a local branch has the same name as a remote branch but does not track it, the remote
branch menu hides **Switch and track**.

Actions apply to the row that opened the menu even when another reference is previewed. Use the
arrow keys and Home/End in the tree or menu. Escape returns focus to the original row. The menu
stays within the window and closes on outside clicks, tree scrolling, window resize or loss of
focus.

### Branch and Worktree actions

Use a reference's context menu for these operations:

- **New branch** creates from the selected reference, selects the new branch and previews its
  history without switching the checkout. **Rename branch** changes only its local name and retains
  its upstream; another Worktree's occupied branch cannot be renamed.
- **Delete branch…** asks for confirmation before removing the selected local branch. Git checks for
  commits absent from its upstream when available and uses HEAD otherwise. If Git reports unmerged
  commits, choose **Cancel** to keep the branch or **Force delete branch** to proceed. Commits
  reachable only from that branch may be lost. Both actions protect branches checked out in any
  Worktree. If history was showing the deleted branch, it switches to the current checkout.
- **Set upstream**, **Change upstream** and **Unset upstream** manage a local branch's tracking
  relationship. Choose the remote and target branch name to set or replace it.
- **Update branch** fetches from the selected local branch's upstream and fast-forwards it. On a
  non-current branch, the current checkout, staged changes and working files stay in place. The
  action requires an upstream and is unavailable when another Worktree has the branch checked out.
  An update that would discard local commits is rejected.
- **Switch and update…** confirms a non-current branch before switching and fast-forwarding it. An
  update failure retains the completed switch and reports that result.
- **Merge into current branch…** merges a local or fetched remote branch into the current checkout.
  Confirm the source and destination in the dialog. Commit or stash tracked changes first. Use
  **Update branch** before merging a remote branch to fetch its latest tip. The merge uses Git's
  configured fast-forward policy.
- **Push branch** sends the selected local branch's committed content to its upstream, including a
  branch that is not checked out. For the first push, choose a remote and target name; tracking is
  established after success. This action uses a normal push.
- **New worktree** creates a new branch from the selected reference. Enter the branch name and
  accept or edit the generated absolute directory. The Worktree joins the project tree while
  retaining the current project/session selection; no terminal starts automatically.
- Right-click a remote branch and choose **Update branch** to fetch just that branch and open its
  history at the newest commit. The same action fetches branches listed as **Fetch to preview**. It
  leaves the local branches, checkout, staged changes and working files in place.
- Remote-group menus fetch all that remote's branches. Folder menus also expand, collapse and
  refresh. Branch and tag menus can copy the full name.

Operations run in the background and are serialized with existing Git writes. Targets are checked
again before mutation. Switching branches, updating the current branch and merging use the editor's
save/conflict and draft protection. Updating a non-current branch keeps the open editor and its
draft. While a pull or branch update waits for the remote, you can select another project. After
success or partial failure, the originating project refreshes its branch name and Git content. A
failure that arrives after switching projects identifies its originating checkout.

Branch action and remote branch read errors clear after about 12 seconds. Hover over or focus the
notice to keep reading, or choose **Close** to dismiss it. **Refresh branches** retries the remote
read. Local repository read errors remain visible while the read is failing.

#### Cherry-pick a single commit and request conflict suggestions

Choose a non-merge commit in branch history, preview the affected paths and confirm the cherry-pick.
Use a clean repository root and a local branch. Existing commits, an operation in progress or
overlapping untracked, ignored or unchecked paths block the action.

Request an AI suggestion in the conflict editor. Review the excerpts before sending. Apply the
suggestion to the result editor and inspect the complete file. Applying it does not stage it. After
saving and marking resolved, continue the current merge or cherry-pick, or abort. Continuing a
cherry-pick creates a local commit with one parent.

#### Resolve merge conflicts visually

1. Choose **Resolve conflicts** in **Changes** or **Review merge** in the branch tree. Select a
   file. The sides show the current and incoming Git stages. The middle editor contains the complete
   result. Show the common ancestor when needed.

2. Step through the marked blocks, take either side or keep both in your chosen order. You can edit
   the result, undo and redo. Replacing the entire file, accepting a deletion or staging an empty
   result requires confirmation.

3. Check the full result, then choose **Save and mark resolved** or press Ctrl+S on Windows or
   Command+S on macOS. This writes and stages only the selected path. The editor refuses remaining
   conflict markers and detects changed files or index entries. Copy your edits before reloading a
   stale view.

4. For a normal merge at the repository root, review **all** staged paths and confirm **Continue
   merge**. Git commits them using its merge message. **Abort merge** discards the merge after
   confirmation. Publishing is a separate **Push branch** action.

Before continuing, uBench checks added lines in the staged changes, including files staged outside
the editor. It uses the configured `conflict-marker-size`. If markers or stray code dividers remain,
fix the listed files, stage them again and choose **Reload**. A new line of equals signs in a
document can be a heading. Check the highlighted paths before confirming.

Each version must be a regular UTF-8 text file up to 2 MiB. Git and diff3 markers, add/add and
modify/delete conflicts are supported. In nested projects you can resolve paths inside the selected
folder. Use the repository root to finish. For unsupported files, unrelated unstaged edits, large
changes or another Git operation, inspect `git status` and complete the operation in a terminal.
During a merge, Git provides `git merge --continue` and `git merge --abort`.

#### Branch update and merge checks

An isolated Linux desktop resolved two diff3 blocks in one file with default and four-character
markers. The check covered cancelling an empty result, undo and redo, staging alongside a cleanly
merged file and continuing the merge. Git confirmed both parents and the combined content. Staging
the original conflict externally disabled **Continue merge** and preserved both HEAD and the index.
Repository tests also cover stray dividers, document headings, abort, changed attributes, stale
data, busy indexes, linked paths and binary files. Native Windows and macOS checks of the conflict
editor remain open.

An isolated Linux desktop with an unavailable Git remote verifies that the notice expires, appears
again after a manual refresh, and can be closed while local branches remain available. Component
tests also cover focus refreshes and successful results from other remotes.

An isolated Linux desktop with a bare Git remote verifies updating a cached branch and fetching a
newly discovered branch. Both open at the latest commit with the local branches, index and working
files preserved. Component tests also verify that a later branch selection stays active when a fetch
finishes.

A Linux desktop fixture with a deliberately delayed Git remote verifies that toolbar **Pull** and
history **Update branch** allow selecting another project and opening a file before Git returns. The
original checkout fast-forwards, and the second project's open file and selection stay in place. A
failed update identifies the originating checkout after leaving it. Native macOS and Windows
verification of this interaction is pending.

The Linux desktop checks cover the confirmation dialog, cancellation, a fast-forward from a fetched
remote branch, a local merge commit, preservation of uncommitted changes, and conflict guidance that
stays visible until the merge ends. Git tests also verify rejection when the current branch tip has
changed. Native macOS and Windows merge verification is pending.

#### Branch deletion checks

An isolated Linux desktop verifies the second confirmation for an unmerged branch, cancellation with
Enter on the focused **Cancel** button, and confirmed deletion with history returning to the current
branch. Git tests cover protection for changed branch tips and branches checked out in a Worktree,
along with preservation of the checkout, index, working files and remote refs. Native macOS and
Windows verification is pending.

### Reset a branch and review a force push

In **Git history**, right-click one older commit on the checked-out branch and choose **Reset
current branch to this commit…**. Check the source and target commits and how many commits will
leave the branch. uBench creates a local backup branch that points to the previous tip before moving
HEAD.

| Mode                  | Result                                                    |
| --------------------- | --------------------------------------------------------- |
| Soft reset            | Keeps the index and working tree.                         |
| Mixed reset (default) | Keeps the working tree and unstages all changes.          |
| Hard reset            | Restores the index and working tree to the target commit. |

The hard reset option is disabled when the checkout has uncommitted or unsaved changes, or when the
target would overwrite untracked or ignored files. Finish or abort any Git operation before
resetting. Reset applies to the entire current Worktree, including when the project is a subfolder.

Select **Review push…** in the reset result or **Force push…** from a local branch's context menu.
The review checks the configured upstream at its push address and lists the remote commits that
would leave the branch. If they would be removed, confirm the history change explicitly. A
fast-forward uses a normal push. The remote's authorization and branch protection still apply.

An upstream with an existing branch and one push address is required. If the local tip, upstream, or
remote tip changes after preview, refresh and review the new values before confirming again. The
remote update uses an explicit lease for the tip shown in the preview.

#### Validation

Git tests use real repositories to check all three reset modes, the backup branch, Worktree
isolation and protection for local changes, ignored paths and files Git skips. Reset fixtures use
the same checkout line endings even when the global Git setting enables CRLF. A bare remote and
second checkout verify normal push, force push, server rejection and refusal after a concurrent
push. An isolated Linux desktop verifies the context menus, keyboard access, reset and backup,
unsaved draft protection, reopening a file from disk after a hard reset, push confirmation and
refresh after the remote changes. Windows and macOS native checks and hosted remote authentication
remain pending.

### Comparing a reference with the working directory

Choose **Compare with working directory** on a local branch, fetched remote branch or tag. The
**Working directory comparison** view shows the direct difference from that reference to disk,
including staged and unstaged content, additions, deletions and binary-file indicators. Untracked
files are listed separately and can be previewed. Save editor drafts first to include them.

### Preview and compare branches

Choose **Branch preview** beside the branch picker. Select a branch or tag to see its history and
graph. Labels show local branches, remote branches and tags at each commit. **Open in history**
moves the preview into the bottom dock. To change the checkout, use the explicit switch action.

1. Choose **Compare with current branch**. The selected reference becomes the base and HEAD is the
   initial target. Choose either side independently or swap them.

2. **From merge base** shows the changes from the common ancestor to the target. **Branch tips**
   compares the two snapshots directly and works even without a common ancestor. Both modes use
   committed data only.

3. Select a file in the tree to review the diff. Totals count added and deleted text lines. Expand
   **Unique commits** to see the commits reachable only from each side. Scroll to load more, or
   select a commit and use **Back to branch comparison** to return.

Use **Refresh comparison** after a branch moves. To include local edits, use **Compare with working
directory** instead.

#### Branch tree validation and limits

An isolated Linux desktop with a temporary repository and a local bare remote verified menus for the
current branch, another local branch and a remote branch in Chinese dark and English light themes.
Checks used right-click and Shift+F10 and covered hidden headings and unavailable actions, as well
as focus return on Escape. With a simulated agent and a real local Git merge, delaying the merge
response verified that branch previews and commit diffs stayed available while write actions were
hidden. Reopening the menu after the merge restored write actions.

Linux Chromium tests with simulated Git responses verified right-clicks on branches and commits with
and without a `contextmenu` event, both during a write and when idle. Component tests also covered
branches checked out in another Worktree, unfetched remote branches, missing upstreams, repositories
without remotes and merges in progress. Native Windows and macOS checks of these menus are pending.

An isolated Linux desktop with a real repository verified preview without switching, both comparison
modes, swapping sides, reviewing a unique commit and returning to the comparison. The preview and
comparison were also checked at a window width of 760 pixels. Repository tests cover renames,
unrelated histories and preservation of the index. A component test verifies that an older response
cannot replace the comparison after swapping sides.

In the same Linux window, opening the preview in history preserved the selection. A switch that
would overwrite local edits was blocked. Switching to a compatible branch moved it to the top of the
tree. Native Windows and macOS checks for these controls are pending.

Windows Git regressions use real temporary repositories and local bare remotes. Coverage includes
reference-specific history, creation without checkout, stale-target rejection, rename/tracking,
selected-branch first push and non-force rejection, fast-forward/divergent updates, Worktree
ownership and creation from a tag, and direct comparisons containing staged, unstaged, deleted,
untracked and binary files. Frontend coverage checks hierarchy, full-name search, favorites,
keyboard menus, preview without switching, stale history, save-conflict guards and operation
targets.

- In a temporary Git repository on an isolated Linux desktop, switching branches from the context
  menu moved the checked-out branch above favorites. Collapsing its folder kept it visible. Search
  and history previews preserved the order. Native Windows and macOS checks of this ordering are
  pending.
- An isolated Linux desktop uses a temporary repository and a local bare remote. Updating a
  non-current branch from the context menu refreshes its history and preserves the current checkout,
  staged changes and working files. Automated checks exercise stale targets, divergent history and
  Worktree ownership. The Linux desktop also verifies manual and automatic dismissal after a real
  push rejection. Frontend checks cover keeping the notice while it has keyboard focus and clearing
  it on refresh.
- On Windows the full frontend suite passes with 297 tests and 11 optional checks skipped, and the
  additional App Worktree integration regression passes. Backend checks pass with 118 tests and nine
  optional tests ignored; host checks pass with 38 tests and two optional tests ignored. Frozen
  dependency installation, TypeScript, localization, formatting, documentation, production and
  desktop builds pass. Versioned bilingual release-note headers and stable-release/feed guards also
  pass validation. The production build retains the existing large-chunk warning.
- An isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.gitbranches`) runs the real Git
  panel, toolbar selector and Git commands against temporary repositories and a local bare remote.
  Native checks and screenshot inspection cover Chinese/dark and English/light, 320/640/760 px panel
  widths, the 220 px tree, the 35% stacked layout, collapse, edge menus, keyboard focus,
  preview-only single and double clicks, working/untracked diffs and central expansion. Native forms
  verify creation from a tag, first push and upstream establishment, rename preserving upstream and
  Worktree creation with an edited branch/path while retaining the original checkout. A native first
  push with a single-branch fetch configuration also verifies that upstream counts are immediately
  available. A real background HEAD update retains the Changes view and its central diff.
- Frontend regressions cover late first pages and pagination, background reference updates without
  forced navigation, targets captured before external checkout changes, retained
  project/Worktree/session selection without starting a terminal, and visible
  Worktree-registration/storage failures. Credentialed network remotes and macOS/Linux runtime
  acceptance remain pending.

### Switching branches

Selecting a remote branch fetches it and creates a same-named local tracking branch, extending a
narrow fetch configuration when needed. An existing local branch is reused only if it tracks that
exact remote branch; conflicting names are rejected without resetting the branch.

Selecting an existing local branch uses Git's normal switch checks. The editor saves and closes
before switching or syncing; save conflicts retain the draft and block the operation until resolved
or explicitly discarded.

Git rejects switches that would overwrite file changes or use a branch occupied by another Worktree.
No force, automatic stash or file discard is used.

### Push, Pull, Fetch and Refresh

Right-click anywhere on the branch control (or press Shift+F10) for Push, Pull (fast-forward only),
Fetch and Refresh branches. Push explicitly targets the current branch's configured upstream without
force or automatic tag pushing.

- Pull fetches the upstream and fast-forwards without requiring a clean working tree. Unrelated
  staged, unstaged and untracked files are retained; Git rejects updates that would overwrite local
  changes. No automatic stash, merge commit or rebase is used, and divergent history is rejected.

- Toolbar Push/Pull are disabled for detached/unborn branches or missing upstreams. Use the branch
  tree to configure an upstream or perform a local branch's first push.

- Fetch updates all branch references from each configured remote and prunes deleted remote
  references without switching or merging. Refresh branches re-reads the Local/Remote lists.

- Git actions run off the UI thread and are serialized. The control keeps the current branch name
  during Push, Pull, Fetch and branch switching, and stays disabled until the operation finishes.
  Screen readers receive progress announcements; the context menu reports completion. Failures are
  displayed, and file/Git/GitHub panels refresh after operations, including partial failures.

- Menu navigation supports arrows, Home/End, Enter, Escape and outside-click dismissal; application
  shortcuts are suppressed while the menu is open. Switching blocks duplicate requests and editor
  transitions, and stale responses cannot replace newer branch state.

#### Branch-label checks on Windows

- The focused branch-selector regression passes, including retained branch names during switching
  and delayed Pull in Simplified Chinese/English, busy-state protection, completion, editor-save
  conflicts, stale responses and visible Git errors. Windows validation passes frozen dependency
  installation, repository formatting, localization, documentation, TypeScript/production and
  isolated desktop builds, 278 frontend tests (11 skipped), 110 backend tests (nine ignored) and 38
  host tests (two ignored). The production build retains its existing large-chunk warning.

- An isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.branchlabel`) renders the real
  selector with simulated Git replies. Native inspection verifies that a pending Pull retains
  `release` in Chinese/dark and English/light appearances, keeps the selector disabled, preserves
  screen-reader status text and enables the control on completion. This does not validate live
  remote operations or credentials; macOS/Linux runtime acceptance remains pending.

### Git changes list and directory tree

Open **Git** on the right rail to see **Changes** for the selected project or Worktree. For a
project opened inside a repository, only files under the selected folder appear. If no preference is
saved, files are grouped by extension. Use the **Group by extension** icon to switch between groups
and a flat list, or use the tree icon to browse directories. The app restores your last view on
restart. Switching views keeps the selected file and its diff.

Both workbenches use one row of icons in the changes panel. From left to right, they refresh
changes, group files by extension, switch between tree and list views, select all and roll back
selected files. Hover for the action names. Check the branch in the Development top bar or below the
conversation input. Review the selected files before confirming a rollback.

Each extension group shows a file count. Click its heading to collapse or expand it. Groups use the
last suffix of the current file name, ignoring case. For example, `types.d.ts` and `main.TS` appear
under `.ts`. Files such as `Dockerfile` and `.gitignore` appear under **No extension**. Staged,
Changes and Untracked files keep separate groups.

Opening a file in Changes starts with a side-by-side diff, including when using **Previous file** or
**Next file**. Use the diff toolbar to switch the current file to a unified diff. Refreshing or
switching file views keeps the layout.

File names and status letters use the file sidebar's dark/light colors:

| Letter | Status    | Color |
| ------ | --------- | ----- |
| M      | Modified  | Amber |
| A      | Added     | Green |
| U      | Untracked | Green |
| D      | Deleted   | Red   |
| !      | Conflict  | Red   |
| R      | Renamed   | Blue  |

The list preserves snapshot order, with the file name before its muted directory. Long text is
truncated; hovering shows the complete path. Renames show both old and new paths. A file with staged
and unstaged edits appears in both groups, using each group's own status.

Staged, Changes and Untracked files have separate trees and loaded-file counts. Folders appear
before files at each level and show their changed-file count with a neutral name and icon. Folders
start collapsed; the selected file's ancestors expand when entering tree view or navigating to it.
Group and folder counts apply to the current page.

Both workbenches apply the project's `.gitignore` rules before counting or paging changes. This
includes tracked files that you edited or deleted. If changes are hidden, click the hidden count to
show them temporarily. Switching the filter clears checked files and returns to the first page.
Hidden files stay out of **Select all**, commits and batch rollbacks. Conflicts and renames from
visible paths remain visible.

This filter does not change Git's index, the working directory or the output of `git status`. Git
still excludes ignored untracked files. Personal exclude rules cannot hide tracked changes here.

When the selected folder has more than 2,000 changes, use **Previous page** and **Next page** above
the list. Each page holds up to 2,000 changes, even when the full Git status output exceeds 2 MiB. A
rename counts as one change. In large lists and extension groups, rows load as you scroll. **Select
page** includes files outside the visible area.

Switching pages clears the file selection and closes the open diff. It keeps the commit message.
Refresh keeps valid selections and returns to the last available page if the current page
disappears. Commit and rollback use only checked files. Conflicts elsewhere in the repository still
block commits.

In all three views, left-click to review a diff, middle-click to open an editor tab or right-click
for file actions. In the tree, use Enter, Space or the arrow keys to expand folders. Up, Down, Home
and End move focus. Previous and next file follow the current view's order and expand the
destination folder or extension group. The panel reports any error saving your view preference.

#### Changes-view validation

Linux desktop checks cover all five toolbar buttons in both workbenches, alignment at a conversation
sidebar width of 220 px in Chinese and English, file menus, switching diff layouts and the batch
rollback confirmation. Git fixtures cover 2,001 deleted build files, nested ignore rules,
exceptions, staged deletions and repositories without an initial commit. Native Windows and macOS
checks for these interactions are pending.

An isolated Linux x64 desktop with 2,004 changes verified paging, refresh and the diff of a SQL file
with a Chinese name on the last page. In both languages, selecting the first page checked all 2,000
files, including rows that appeared only after scrolling to the middle and bottom.

A backend test with 14,002 changes verified diff, commit and rollback on page eight and preserved
the other 14,000 staged files. Both fixtures produced more than 2 MiB of Git status output. Native
Windows and macOS checks for paging are pending.

An isolated Linux x64 Tauri window in both languages and light and dark themes verified initial
grouping by extension, counts, collapsing a group and files without an extension. SQL, CSS and TSX
files displayed language labels and colored tokens. Switching back to the list kept the selected
file. Restoring groups preserved the unified diff.

An isolated Linux x86_64 Tauri app with a temporary Git repository verified side-by-side diffs for
untracked files, previous/next navigation, and staged and working changes for the same path. A
manually selected unified diff survived a snapshot refresh and a switch to the directory tree.

Linux x86_64, Debian 13, runs the isolated Tauri app `sh.uterm.desktop.qa.gitchanges` against a real
temporary Git repository. Real-window checks cover all six colors in dark and light themes,
Chinese/English controls, different staged/working statuses for the same file, same-name files,
hidden/Chinese directories, rename/conflict/deletion, three mouse buttons, keyboard folders,
retained diffs, cross-group tree navigation and a 640px window. A distinct relaunched app process
restores tree view; eight original window captures are retained locally. This does not establish
macOS or Windows runtime acceptance.

Focused model/component checks also cover 2,000 leaves, list/tree order, identity, selection,
remount restoration, failed preference writes and narrow layout bounds. The frontend suite passes
397 checks, with ten conditional skips. Type checking, production build, localization and
changed-file format/documentation checks pass.

### Commit selected Git changes

Open **Git** on the right rail and check files in **Staged**, **Changes**, or **Untracked files**.
Click a file name separately to review its diff. Groups can collapse, and the checkboxes keep their
state when you switch file views.

1. Expand **Commit** at the bottom of the panel.
2. Enter a commit message.
3. Choose **Commit N files**. The local branch advances and the changes and history views refresh.

For a file with both staged and working changes, check one version. **Staged** uses the index
version, and the working edits remain available afterward. **Changes** uses the whole file on disk.
Save unsaved editor changes before committing the working version. Checkboxes and messages stay with
their project, Worktree and branch while the app is open.

To include part of a tracked text file, open its **Changes** diff in **Full file** mode. Choose
**Stage changes** and check the changed lines or use **Select current block**. For a replacement,
select both the removed and added lines.

**Stage selected lines** updates the index and checks this file’s staged version for commit. Review
it before committing. This version includes any earlier staged edits in the same file. The working
copy keeps the remaining changes. Partial staging requires a local branch and a complete patch for a
modified file without a rename or mode change. If the patch or branch changes, review the refreshed
diff and select again.

Only checked paths enter the commit. Other staged files keep their index entries, including files
outside the selected project folder. Resolve conflicts or complete an active merge, rebase, cherry
pick or revert before using the panel.

Git runs configured hooks and signing while preparing the commit with a private HEAD and index. Use
the terminal for hooks that require the checked-out branch or the published index. If the branch
advances and the index write fails, the panel shows the new commit and offers **Retry index sync**
while the app is open.

#### Local commit validation

Real Git fixtures cover staged and working versions of the same file, the first commit, renames,
deletes, linked Worktrees, other staged files, hook failures and guarded index retries. Component
tests cover draft retention, keyboard selection, dirty files, failed commits and retrying only the
index write.

An isolated Linux Tauri window verified a mixed commit and refreshed history. The two selected paths
entered the commit, an unrelated staged file stayed staged and the later edits to the committed
staged file remained in the working tree. The compact layout was checked at 640 pixels. macOS and
Windows runtime validation remains pending.

An isolated Linux window verified that committing one block left two other edits on disk and an
unrelated image staged. Repository tests also cover stale patches, individual lines and missing
final newlines. Component tests verify that a changed patch clears the line selection and that
staging checks the index version for commit. Native Windows and macOS checks for partial staging are
pending.

### Git commit history

The bottom Git panel opens to the selected checkout. Choose a named branch or tag to preview its
history. The graph shows commit relationships and merges. Search by text or hash. Scroll toward the
end to load older results automatically, up to 100 commits per page.

When you preview another local or remote branch, commit rows show **Merged** or **Not merged**
against the currently checked-out branch. Merged rows receive a subtle highlight. Click a commit to
inspect its changed files. The status uses the original commit hash in the available Git history.
Squash merges, cherry-picks and rebases create separate commits with their own status.

The header and its tooltip show standard drive-letter and UNC paths on Windows.

The panel has branches on the left, commit history in the middle and commit details on the right.
Drag either divider to resize the two neighboring columns. With a divider focused, use the Left and
Right arrows to resize or Home and End to reach the limits. Double-click a divider to restore the
default widths.

Select a commit to see its changed files, full message, hash, author and time on the right. Changed
files default to a collapsible directory tree for single and multiple commits. Folder rows show file
counts and combine single-child directory chains. In **Commit details**, use **Ext** to group by
extension or the view icon to switch between tree and list for the current app session. File
navigation in the diff follows the selected view's order.

Hold Shift and click to select a range in the displayed history. Hold Command on macOS or Ctrl on
Windows and Linux and click to add or remove individual commits. The right pane combines the
selected commits' files and keeps each commit's details below. Click a file to compare its state
before the earliest selected change with its state after the latest selected change.

The combined view merges repeated edits and consecutive renames. A file disappears when the selected
changes restore its original state. The view includes only files touched by the selected commits.

To open the commit comparison, right-click the commit or press Shift+F10 and choose **View commit
diff**. You can view commit diffs during another Git operation. Cherry-pick and reset stay hidden
until the operation finishes. For a branch, use **Compare with current branch** or **Compare with
working directory** in the branch menu.

Right-click a changed file in **Commit details** or press Shift+F10 for **Open file**, **Copy file
name**, and **Copy file path**. **Open file** opens the working copy in the editor. The path command
copies the full checkout path. For renames, the menu uses the new path and name. Files outside the
selected project support both copy commands.

Switching projects or Worktrees keeps the Git panel open and loads the destination history. An
oversized history page displays an error and can be read in the terminal with `git log`.

#### Commit graph settings

Open **Commit graph settings** next to Refresh in **Git branches** or beside the graph toggle in the
Git history tab. Both views share these choices until you quit the app.

- **Topological order** keeps all commits. Connections spanning at least 30 rows use arrows at both
  ends. Down points to a parent and up points to a child. **Show long edges** draws these
  connections in full.
- **Linearize merges** draws consecutive incoming commits above the first parent on one track. It
  keeps the original commits and their actual parents for details and Git operations.
- **First parent only** follows the first parent of each merge from each selected tip. Git applies
  this setting before pagination and search.

Hover over an arrow or focus it to preview the destination. Click to jump. When several commits
share an arrow, choose a target from the list. A jump can load several pages. Choose **Cancel** to
stop looking. A connection into an unloaded page can appear as an arrow until that page arrives.

Each row uses the space its visible tracks need. The shared alignment margin reserves at most six
tracks. Dense rows can use more space, especially with **Show long edges** enabled. Narrow windows
prioritize the subject over author and date.

#### History search and filters

Use the toolbar above the commit list to search commit messages or hashes. Search ignores case by
default. Use the adjacent buttons for regular expressions or case-sensitive matching. Enter runs the
search immediately.

Choose a branch to preview it, or clear the branch filter to search across local and remote-tracking
branches. Combine author name or email, an inclusive date range in the interface time zone, and
repository-relative file or directory paths. Enter one path per line. A commit can match any of the
paths. The **Filter commits** menu groups these controls when the history pane is narrow.

Scroll near the end of the commit list to automatically load or search older commits. If the current
results do not fill the list, the search continues automatically. Refresh rereads the local Git
history and branches with the applied filters. Clear the search and the author, date and path
filters to return to the commit graph.

Changing filters or closing history stops the old query’s log and branch checks. Other windows keep
their searches. A history search examines up to 100,000 commits. If older commits remain, paging
stops with a prompt to narrow the branch, date or path filters. **Cherry-pick** becomes available
only after uBench confirms the commit is absent from the current branch. This also applies when
searching all branches.

#### Git dock validation

On Linux, temporary repositories cover changes between rollback confirmation and execution, checks
across multiple paths and history paging at a reduced test limit. Component tests cover cancellation
on filter changes. After a jump across pages, a late list scroll leaves the graph settings menu
open. A process test verifies cancellation stops an active reader.

A temporary Git repository with 282 commits and 140 long connections verified previews, jumps across
pages and back, all three modes, expanded edges and context menus in isolated Linux windows using
Chinese dark and English light themes. Component tests cover both row heights with 10,000 simulated
commits, grouped targets and interrupted jumps. Layout tests compare paged and single-pass results,
including the 30-row boundary and cache eviction. Native macOS and Windows checks are pending.

A real Git fixture verifies searching beyond 500 candidates, combining author, date and literal
paths, matching short hashes, and deduplicating branch tips. Component tests check stale searches,
automatic pagination across empty pages, duplicate-request prevention, filter errors, branch
selection and refresh. An isolated Linux window verifies the wide toolbar, narrow filter panel,
keyboard search and automatic pagination in a repository with 531 commits. Native macOS and Windows
checks are pending.

An isolated Linux desktop with a temporary repository and bare remote verifies the merge status for
local and remote branch previews, the dark and light highlights, opening a marked commit's file
diff, and refreshing the status after the current branch advances. Git regression tests use a real
merge and cover later pages, current branch history and detached HEAD. Component tests cover the
labels and refresh without switching the preview. Native macOS and Windows checks are pending.

The isolated Linux desktop uses temporary repositories and a linked Worktree. It verifies that
branch preview leaves the selected Changes file and diff in place, commit and branch comparisons
open in the center, and the right rail follows projects, subdirectories and Worktrees. The wide dark
and 760 px light views retain the history, file list and diff together. Pointer and keyboard
resizing, expanding, restoring and closing the dock are also checked. A separate fixture verifies
dragging both column dividers, opening a renamed file’s diff from the selected commit, and resizing
the columns with the keyboard at 760 px. A backend regression verifies that project scoping takes
effect before paging. Native macOS and Windows checks of this layout remain pending.

The dock component check verifies the header and tooltip with simulated Windows drive and UNC paths.
Git history requests retain the original path. File menu tests in **Commit details** use a simulated
Windows checkout to verify renamed paths, file names and the selected project boundary.

On an isolated Linux desktop, a temporary Git repository verifies the single-commit tree, folder
counts, compact paths, collapsing folders, switching to list view and opening a file diff. A
component test verifies matching file navigation in all three views and reopening a folder for the
next selected file. Native macOS and Windows review of these controls is pending.

The component test covers range selection, individual toggles, the combined tree and opening a
combined diff. A real Git fixture covers the before and after versions, skipped commits, chains of
renames and reverted changes. An isolated Linux Tauri window verifies Ctrl and Shift clicks, the
combined tree, its file diffs and clearing selections when switching branches. Native macOS and
Windows multi-selection checks remain pending.

An isolated Linux Tauri window with a real Git repository verifies the file menu, clipboard
contents, opening the working copy, the missing-file error, keyboard focus and viewport placement.
Native macOS and Windows checks for these file actions remain pending.

### Git comparison tabs

File comparisons open by default as a closable Git/file-name tab in the central tab bar. Selecting a
terminal or file hides the comparison while retaining its tab; selecting the comparison tab restores
it.

A file selected in **Commit details** opens its diff across the full central pane. Text changes open
in **Linked diff** by default. Use the diff toolbar to change the layout. The selected layout stays
in effect while browsing files in the same comparison.

Use the file list at the bottom to choose another file. Toolbar buttons and keyboard shortcuts that
switch files also update the selection in **Commit details**. **View commit diff** opens the first
changed file when no file is specified.

Branch comparisons and comparisons with the working directory open with files grouped by extension.
For branch comparisons, right-click a file in the comparison list or press Shift+F10 for the same
file actions as in **Commit details**. Click a file to open its diff.

Closing a Git diff tab clears the diff and restores the workspace underneath. Closing a Changes
file’s diff leaves the file list and commit form in the right inspector. To move the diff into the
inspector, use **Expand in inspector** in the diff toolbar.

#### Validation and limits

- Windows App regression checks cover automatic activation of the central diff tab on a file click,
  returning through terminal/file tabs, retained diff content and closing back to a cached editor
  draft. TypeScript, production/desktop builds, formatting, localization and documentation checks
  pass.

- An isolated Linux Tauri app with a temporary Git repository verified tab-button and middle-click
  closure. Both clear the diff in the center and the inspector, restore the file editor, and retain
  checked files and the commit message. The App regression also covers middle-clicking a background
  diff tab while a terminal is visible. Native macOS and Windows checks for this behavior are
  pending.

- Native terminal/file/diff tab switching remains pending on Windows, macOS and Linux. Native diff
  placement is covered under [Expanded Git diffs](#expanded-git-diffs).

### Expanded Git diffs

Git diffs use the file editor's syntax colors. Added and removed lines keep their green and red
backgrounds and plus or minus signs. The diff font size is independent.

Click a file in **Changes**, **Commit details** or a branch comparison to view its diff in the
center. The right inspector keeps the current project’s changes, and the bottom Git dock keeps the
branch tree and history.

The diff toolbar shows the file type icon before the path. If the path is shortened, hover over it
to see the full path.

Use the toolbar to switch between unified, side-by-side and linked layouts. **More diff actions**
contains **Copy diff**, **Git file header** and **Full file** when available. Working-tree changes
can also move between the center and the right inspector.

Text comparisons show the full file by default. When you open or switch to a changed file, its first
change appears in the middle of the view when there is enough surrounding code. Scroll up or down to
read more. A refresh keeps your current scroll position.

Click a colored marker on the right to center a change. **Fold unchanged** keeps three context lines
on each side of a folded region. Click its line count to expand that region or choose **Expand
all**.

In **More diff actions**, turn off **Full file** to show changes with nearby lines. The setting
applies while browsing files in the same comparison. If the full patch exceeds 2 MB or 10,000 lines,
the view shows the compact patch and indicates the fallback. Metadata-only changes display their Git
details.

PNG, JPEG, GIF and WebP images up to 2 MB per side appear side by side with their dimensions. A dash
marks an absent version. Other binary changes show Git details. The preview reports unsupported
formats or oversized images.

Single-file text diffs fold the repeated Git file header by default. Use **Git file header** in the
**More diff actions** menu to show the original path and index lines. Rename and mode information,
binary messages and multi-file boundaries remain visible.

Choose **Linked diff** in the toolbar to give each column its own layout. Colored bands connect
replacement blocks and mark where insertions or deletions occur on the opposite side. The toolbar
shows added and removed line counts. Scroll either column to follow the matching context in the
other.

With focus in the diff or its changed-file list, use Alt+↑ and Alt+↓ to jump between changes in the
current file in all three views. Alt+← and Alt+→ switch to the previous or next changed file in the
list. On macOS, use Option in place of Alt. Hover over the toolbar navigation buttons to see their
shortcuts.

Click a line in a text diff and choose **Jump to Source** from the toolbar to open the working copy
at the corresponding line. With no line clicked, the command uses the current scroll position. Use
Command+↓ on macOS or Ctrl+↓ on Windows and Linux while the diff has focus. For staged and
historical versions, the editor adjusts the line to account for changes in the working tree. Jump to
Source is unavailable for binary diffs and files deleted by the change.

Use the workspace tabs to switch between the Git comparison and the opened source file. The editor
keeps its position and unsaved edits during the switch.

Side-by-side and linked diffs place the before and after line numbers between the code columns. Drag
the middle divider to resize the columns, or double-click it to restore equal widths. The split
stays in place while browsing diffs in the same Git panel. In linked diff, the middle drag area is
transparent. The pointer becomes a resize cursor over it.

With a diff visible, dragging the sidebar, inspector, bottom panel or code divider moves a guide
even for small files. Release the pointer to apply the size and reflow the code once. Dragging
preserves editor focus. Press Esc to cancel and restore the original size. To resize with the
keyboard, use Tab to focus the separator and press the arrow keys.

Browsers with deferred layout support render long unwrapped files in groups of rows. In a wrapped
linked diff each side with 1,000 or more lines also uses row groups. Groups outside the viewport
retain their measured height. Wrapped groups without an earlier measurement reserve a fixed height.
After a font change, individual lines use the selected size as they approach the viewport, which can
adjust the scrollbar. A selection spanning multiple lines within one code column copies as plain
text.

Unified, side-by-side and linked diffs start with horizontal scrolling. Use the bottom scrollbar or
Shift+wheel, or select **Word wrap** in the diff toolbar to wrap long lines. Line numbers and change
markers stay in place, and unified diff shows both old and new line numbers. Side-by-side diff keeps
paired rows aligned when wrapping is on. Wrap choices stay selected while the Git panel is open.

All three layouts use red for removed lines and green for added lines, including both sides of
replacements. The line numbers and `−` or `+` markers show the direction. On similar lines, a
stronger background and underline mark the exact changes while preserving syntax colors. Whole-line
changes and comparisons beyond the inline calculation limit use the row background.

The diff header shows the detected language or file extension. When a rename changes the language,
each side uses its own file name for syntax highlighting. Unknown file types and binary notices use
plain text. **Copy diff** copies the original patch.

Each side has its own highlighting limit of 262,144 UTF-16 code units, including one newline per
displayed code line. A side over the limit uses plain text. In long files, offscreen groups receive
highlights as they approach the viewport. Highlighting waits for an active selection in that group
to clear so copying can finish.

Inspector-only display returns the diff to the inspector; closing the diff restores the previous
central terminal/editor without terminating sessions or discarding file buffers. The inspector
remains resizable in central display mode.

#### Validation and limits

- An isolated Linux x64 Tauri window with a real Git repository and mouse events verified column
  resizing, unified diffs, linked scrolling and wrapping. Replacing 8,000 lines reached the
  10,000-line patch limit. The split view kept 6,005 empty cells free of extra line numbers or text
  containers. The final line aligned with the header and the column divider was still draggable at
  the end. A native selection covered all 9,990 expected code lines across groups.

- In Linux Chromium, a simulated 2,000-line TypeScript comparison was resized using the sidebar,
  inspector, bottom Git panel and diff divider. None of those drags measured individual text or
  table rows during pointer movement. Tests cover release, cancellation and lost pointer capture on
  both sides, horizontal scroll limits and remeasurement after font and wrapping changes. A Linux
  Tauri window preserved the last row at 1,100 and 760 pixels. A 1,967-line selection copied to the
  system clipboard without missing lines.

- [Native desktop checks](https://github.com/YondFane/uBench/actions/runs/50608130848) cover only
  the linked builds. They use optimized instrumented builds on Windows Server 2025 x64 and macOS 15
  ARM64. Each run compares generated 80-line and 2,000-line TypeScript files. The checks measure
  movement and the first two frames after release separately. They check linked scrolling, selection
  and font changes. System clipboard and high-DPI acceptance on those platforms remain manual.

- Linux Chromium with simulated Git responses verified extension groups, TypeScript, Java and SQL
  highlighting, all three diff layouts in dark and light themes, and narrow headers in Chinese and
  English. Automated tests cover group order, navigation and cross-language renames. Native desktop
  checks of these changes are pending.

- An isolated Linux desktop verified that the icon stays visible in narrow windows and updates when
  switching between TSX and Markdown files. Native Windows and macOS checks are pending.

- An isolated Linux desktop verified navigation by the colored markers, folding and expanding
  context, and a PNG comparison between the index and disk. Automated tests cover paired lines next
  to insertions, folded line numbers, image size and project scope. Native Windows and macOS checks
  for these features are pending.

- An isolated Linux desktop with a real Git repository verified that the button and Ctrl+↓ open the
  editor at the matching working-tree line after an insertion shifts a historical line. A Markdown
  commit diff in the Linux app also verified that switching back to the source tab preserves the
  cursor and scroll position. Automated tests cover draft retention during the switch, staged line
  mapping and navigation from deleted lines. Native macOS and Windows checks are pending.

- A real Git fixture verifies the first and last unchanged lines across working, staged, branch and
  commit diffs. It also verifies that compact fallback retains a change near the end of a large
  file. An isolated Linux desktop verifies scrolling from the beginning to the end of a linked
  commit diff, jumping between changes and switching to compact context. Native macOS and Windows
  checks of full-file context are pending.

- Component tests cover the four shortcuts, focus isolation and navigation in all three views. An
  isolated Linux Tauri window with a real Git repository verifies scrolling to change blocks in each
  view, including synchronized linked panes, and switching files from code or list focus. A Linux
  commit-history fixture verifies the full-width diff, selection sync with **Commit details**,
  toolbar and shortcut navigation, closing the diff, and opening the first changed file. The Linux
  check also verifies the default linked layout and retention of a manually selected layout when
  switching files. Component tests cover the linked default for multiple selected commits. Native
  macOS and Windows checks remain pending.

- An isolated Linux desktop verified that opening and switching files with changes past line 100
  centers the first change in working-tree and commit diffs. The check covered side-by-side, linked
  and unified views. Component tests also cover deferring positioning until the diff is visible and
  preserving the scroll position on refresh. Native macOS and Windows checks are pending.

- A Linux desktop check with long Markdown lines verifies default horizontal scrolling in commit
  history and working-tree diffs. It also verifies that manually enabled wrapping stays selected
  when switching between files in the same commit.

- An isolated Linux desktop with a real Git fixture verified inline highlights in all three layouts,
  including dark and light themes, long-line scrolling and wrapping, change navigation, and the
  original patch on the clipboard. Automated tests cover Chinese Markdown, separate edits on one
  line, compound emoji, syntax spans and the fallback to row highlights. Native macOS and Windows
  checks are pending.

- An isolated Linux Tauri/WebKitGTK build verified linked replacement, insertion and deletion bands
  using a temporary Git repository. Checks covered context-based scrolling from both columns, change
  navigation, wrapping and font-size changes, and dark and light layouts. Native macOS and Windows
  validation is pending.

- A Linux desktop check verified centered line numbers and divider dragging in both two-column
  views. Checks covered retaining the split across views, keyboard resizing, wrap and connector
  reflow, and the narrow light layout. The linked divider stayed transparent during hover and drag
  in both themes. The new layout awaits native macOS and Windows validation.

- A Linux desktop check with a temporary repository verified file-header folding, reopening the
  header in both views and retaining binary notices. At a 1,440 px window width, the Java fixture's
  first code line was 128 px higher with the file header folded. A 900 px window verified the
  compact unified layout. Regression checks cover retained rename information, multi-file boundaries
  and exact patch copying. Native macOS and Windows checks for this layout are pending.

- Six focused Windows Git/content/App regressions pass. Coverage includes automatic central display
  for staged, working, branch-comparison and commit files, retained font/diff modes, manual
  inspector display, tab activation, closing and cached editor drafts. TypeScript,
  production/desktop builds, formatting, localization and documentation checks pass.

- The isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.gitbranches`) uses a real temporary
  Git repository. Native clicks and screenshot inspection verify default central staged/untracked
  diffs, the retained file list, manual inspector display and reopening centrally after closing, in
  Chinese/dark and English/light with a 320 px inspector. macOS/Linux runtime acceptance remains
  pending. Production builds retain the existing large-chunk warning.

- An isolated Linux x86_64 Tauri app verified the code layout in dark and light themes at 1,450 px
  and 790 px. A temporary repository with long Python signatures covered shared horizontal
  scrolling, direct dragging, pinned headings and numbers, wrapping alignment, and offset behavior
  across file switches, refreshes and font size changes. Regression tests cover line numbering,
  split alignment, per-side highlighting, binary and newline markers, and exact patch copying.
  Native macOS and Windows checks for the code layout are pending.

### File tab limit

Settings → General → File tab limit sets the maximum number of open file tabs per directory (default
10, minimum 1, whole numbers only). The preference persists across restarts.

- Opening a file beyond the limit closes the earliest opened file tab; switching to an existing tab
  does not change its opening order. Lowering the limit also removes the oldest excess files.

- Terminal and Agent sessions are excluded and remain running. Saves and conflict protection run
  before automatic removal; failed saves retain drafts and require resolution.

#### Validation and limits

- All 157 frontend/build-helper tests, localization checks and frontend/isolated macOS desktop
  builds pass. Tests cover old-settings defaults, invalid values, FIFO eviction, existing-tab
  selection, reducing to one, conflict protection and retaining the session tab.

- Native QA (`sh.uterm.desktop.qa.tablimit`) verifies the General layout, default 10 and saving 1.
  Native automatic eviction and Windows runtime acceptance remain pending.

### Switching file tabs

Opening a local project or Worktree file reads the current disk version. Selecting a retained tab
refreshes its saved contents and keeps its position in the tab bar. Tabs with unsaved edits keep
their drafts and use the existing save conflict checks.

While the editor is visible, uBench checks the current local text file every 10 seconds and on
window focus. It updates clean text and previews in place. If the file cannot be read, the editor
keeps the last contents and shows an error until a successful refresh. Images and PDFs are read when
opened or selected. Periodic checks apply to local project and Worktree files.

#### Validation and limits

- Automated checks cover reopening, retained tabs, the refresh interval, stale responses, batched
  unsaved edits, and read failures. An isolated Linux desktop app verified external changes while
  the file was closed, retained in another tab, or visible in the Markdown preview or source editor.
  It also verified that deletion keeps the visible contents and restoration clears the read error.
  Native macOS and Windows checks of automatic refresh are pending.

- App regression checks verify switching between retained files, saving edits and returning from a
  terminal to a file. All 156 frontend/build-helper tests and frontend/isolated macOS desktop builds
  pass.

- Native QA (`sh.uterm.desktop.qa.tabswitch`) verifies switching between two file tabs and returning
  from a file to the terminal; the QA app exited before the final terminal-to-file native check.
  Windows runtime acceptance remains pending.

### Middle-click to close file and diff tabs

Middle-clicking a file or Git diff tab closes it through its existing close action. File
save/conflict guards still apply; closing a background file retains the visible tab.

Middle clicks never close terminal or Agent sessions, and disabled transitions ignore closing.

#### Validation and limits

- Component tests cover file closing, conflict protection, disabled guards, ignored right clicks,
  retained terminals and Git diff closing. All 159 frontend/build-helper tests and frontend/isolated
  macOS desktop builds pass.

- Native QA (`sh.uterm.desktop.qa.middletab`) verifies current/background file closing and keeping a
  terminal session. Native Git diff middle-click checks on macOS and Windows remain pending.

### Central tab bar

The tab bar shows sessions first, followed by Git diffs and open files. Supported local projects
also offer **Agent chats**. Tabs are 28 px high and take the width they need for the name and
controls. Tabs move to the next row when the current row runs out of room. A name is shortened only
when the whole tab cannot fit on a row. The bar can use up to half the center pane's height. Scroll
vertically to reach remaining rows.

Selecting a tab, resizing the workspace or closing a background tab keeps the active tab visible.
The bar appears when a file, Git diff or Agent chat is open for the current directory.

- With **Show tabs for all sessions in the same directory** on, you can switch sessions even when
  only terminals are open. Select the plus button where available to open another terminal.
- With this setting off, the bar stays hidden when only terminal or Agent sessions are open. While
  viewing a file, selecting a different session in the sidebar replaces the session tab. Use that
  tab to return to the session.

- Opening another file adds a tab; reopening the same directory/path selects its existing tab. File
  tabs show an unsaved marker. File and Git diff close buttons appear when hovering over their tab
  or navigating its controls with the keyboard. Their space stays reserved to keep tab widths
  stable. Devices without hover keep the close buttons visible.

- Closing a background file leaves the active view unchanged; closing the active file returns to the
  selected terminal or welcome page. Terminal and Agent tabs, and terminal pane headers, have no
  close button; the sidebar retains Close Session.

- Selecting a session from the tab bar or sidebar retains open file tabs and running terminal
  output. Switching or closing the active file saves changes first; save/conflict failures block the
  action and preserve the recovery draft until Retry, Discard or Cancel.

- Git operations and file-tree mutations retain their save guard and close cached files in the
  affected root to avoid stale content. File tabs remain in memory for this run and are scoped by
  directory; they are not restored after restart.

- File text is retained between switches, while editor view history and cursor position are
  recreated. Left/Right and Home/End navigate tabs in display order across rows. Hover over a file
  tab to see its full path. Language switching updates tab labels.

#### Validation and limits

- In an isolated Linux desktop build, 18 local file tabs formed seven visible rows in a 1320 px
  window. At 760 px, only the tab wider than a whole row shortened its label. Reducing the window
  height preserved editor space and kept the active tab visible. Home and End reached the first and
  last tabs across rows. The frontend suite passed 389 tests with 10 skipped. Native checks of the
  new layout on macOS and Windows remain pending.

- Three focused Windows tab/menu/App regressions pass. Coverage includes saved/conflicting drafts,
  active/background closing, retained sessions, active-tab reveal after width or tab-count changes,
  resize fallback and observer cleanup. TypeScript, production/desktop builds, formatting,
  localization and documentation checks pass. Production builds retain the existing large-chunk
  warning.

- Close-button visibility is verified in the isolated Windows app (`sh.uterm.desktop.qa.tabhover`)
  with the real tab bar and file/diff fixtures: hidden away from the pointer, visible on hover or
  keyboard focus, stable tab widths, retained unsaved markers and Enter to close. Both tab/menu
  component checks, production/isolated desktop builds, formatting and documentation checks pass.
  Hover behavior on macOS/Linux and non-hover devices remains unverified.

- An isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.compacttabs`) runs the real tab bar
  with file/session/diff fixtures. Native clicks, keyboard input and screenshot inspection verify 28
  px tabs, 22 px close buttons, active-tab visibility after resizing/background close, retained
  drafts, context menus and focus, in Chinese/dark and English/light at workspace widths of 900, 480
  and 260 px. Native Agent/save-conflict dialogs remain pending.

### Dragging files into uBench

Drag one or more local files from the system file manager. uBench highlights the destination as the
pointer moves over the workspace.

- Drop onto the center pane to open each supported file in its own tab. Project files keep their
  normal editor permissions. Files outside the current root open as read-only tabs, and the editor
  checks for unsaved changes before switching.

- Drop onto the tool pane's **Files → File tree** to copy files into the current project or Worktree
  root. A drop over a nested folder still targets the root. The tree refreshes after the import, and
  files with conflicting names are skipped with an error.

File drops support regular files in the local workspace. Preview types and size limits are the same
as for opening files from the tree. The file tree accepts other regular files for copying, including
files the editor cannot preview. Local Markdown links and images resolve within the selected root.

#### Validation

Ten focused frontend checks and fourteen Rust file checks pass. They cover drop targets, tab reuse,
project boundaries, directory and link rejection, and name collisions.

The isolated Linux desktop build accepts native drops from a separate GTK application. Checks cover
opening a PNG and HTML in tabs, dropping onto the HTML preview, copying over a folder row into the
project root, preserving an existing file on a name conflict, and dragging a sidebar session to
split the terminal. Native macOS and Windows drag and drop remain unverified.

### File-tab context menu

Right-click an open file tab, or focus it and press Shift+F10, to open its file menu:

- **Copy** places the file in the application's file clipboard; use Paste in the file tree to copy
  it into a folder, including a different project.
- **Copy file name** copies the final name to the system clipboard.
- **Copy file path** copies the full path. Windows drive and UNC paths omit the extended-path
  prefix.
- **Open in File Manager** reveals the local file in its containing folder.
- **Close all**, **Close other tabs**, **Close tabs to the right**, and **Close tabs to the left**
  act on file tabs in the current directory. Left and right follow the displayed order from the tab
  that opened the menu. The menu disables actions with no matching tabs.

Copy and Open in File Manager act on the clicked tab. Copy uses the file on disk. Save edits first
to include them in the copy. Remote tabs allow copying their name or SSH path. Closing a batch that
includes the active file uses the editor save guard before closing any tabs. If the tab that opened
the menu remains open, it becomes active when the previously active file closes.

The menu stays within the window and outside the tab bar's scroll clipping. Arrow keys and Home/End
navigate actions; Esc closes it and returns focus to the tab. Clicking outside, scrolling the tab
bar, resizing or leaving the window closes it. Copy and opening failures appear visibly.

#### File-tab menu checks

- Three focused component checks pass, including existing tab/draft guards and file-tree menus. The
  new regression covers background-tab targeting, cross-project paste, normalized Windows clipboard
  paths, remote restrictions, keyboard focus, edge positioning and visible failures. TypeScript,
  localization, changed-source formatting and production build pass.
- An isolated Windows app (`sh.uterm.desktop.qa.tabmenu`) uses the real tab bar, file panel and
  filesystem commands with disposable files. Chinese/dark and English/light views verify the copy
  and reveal actions, system clipboard writes, real file copy/paste, file-manager command success,
  retained active tab, keyboard controls and an unclipped menu at 640×420.
- Explorer's selected-file highlight and native macOS/Linux checks for copy and reveal remain
  unverified. The production build retains its existing large-chunk warning.
- Focused component checks cover the four close actions, directory scope and save conflict handling.
  An isolated Linux desktop check verifies all four actions with temporary file tabs. Native macOS
  and Windows bulk closure remain unverified.

### Deleting files and directories

In the local or remote file tree, right-click a file or directory and choose Delete. A centered
dialog shows the full path. Directory confirmation also describes the removal of all subdirectories
and files, including hidden entries and entries beyond the list's display limit. Cancel is focused
initially. Cancel or Escape closes the dialog and returns focus to the selected row.

- Deletion is permanent and cannot be undone. The selected project or remote root cannot be deleted.
  The editor save guard runs before deletion; save conflicts block the operation until resolved or
  explicitly discarded. Deleting a file or directory keeps all open center-pane tabs, the selected
  tab and its displayed content, including a tab for a deleted file. A failed deletion also keeps
  tabs open. Retaining a tab does not restore the deleted file.
- Selecting a symbolic link or a path through a link remains read-only. Deleting a containing
  directory removes its nested links without following their targets.
- The confirmation closes before editor save protection runs, allowing its own conflict dialog to
  remain usable. Replacing the target, switching roots or unmounting cancels a deferred mutation.
- Completion refreshes the list. Failure also refreshes it and reopens the confirmation. Some
  directory contents may already be deleted. Permission errors, connection loss or unsupported
  remote filenames stop the operation without automatically retrying or restoring deleted contents.

#### Deletion checks

- Linux component checks cover tab IDs, selected content and save protection through the actual
  local and SSH panels, using simulated filesystem/SSH commands. They verify successful deletion,
  permission failures, save conflicts, cancellation and discarding edits without closing tabs. Five
  focused checks pass. Native desktop and live SSH verification of tab retention remain unexecuted.
- Component regression checks cover Simplified Chinese and English confirmation, cancellation, modal
  placement and initial Cancel focus, root/link restrictions, deferred editor protection, unmount
  cancellation, duplicate requests, visible failures and list refresh for local and remote commands.
  All 360 frontend/build-helper tests pass, with ten optional checks skipped. TypeScript,
  localization, changed-file formatting, documentation checks and the production build pass.
- All 117 regular backend tests pass, with nine optional checks ignored. Temporary filesystem and
  real system SFTP-server fixtures cover nested/empty directories, hidden files, root/traversal
  rejection, missing targets, preserved siblings and external, cyclic and broken links. The SFTP
  fixture includes 2,100 files to verify deletion beyond the display limit.
- An isolated macOS app (`sh.uterm.desktop.qa.dialogsidebar`) verifies the centered directory modal,
  full path, initially focused Cancel button and Escape returning focus to the directory without
  deleting it.
- Twelve focused frontend checks pass. An isolated Linux desktop run verifies the centered file
  dialog, initial Cancel focus, Escape preserving the file and returning focus, and confirmation
  deleting only the temporary target. The file dialog remains unverified on native macOS and Windows
  and on a credentialed remote server.

### File-tree navigation

The local file tree toolbar places **Locate Active File**, **Expand Selected**, and **Collapse all**
beside the file creation and refresh buttons.

- **Locate Active File** opens the parent folders and selects the active editor file in the current
  project or Worktree. The selected row scrolls into view and receives keyboard focus.
- **Expand Selected** opens the selected folder and shows its immediate children.
- **Collapse all** closes the expanded folders and keeps the root list visible.

The location button requires a file from the current root. Git diff tabs and files outside the
current root leave the button disabled.

#### Validation

Linux component checks cover nested paths, one-level expansion, collapse, missing files, keyboard
focus, and cancellation when the root changes. An isolated Tauri window verified the toolbar and
file navigation with a temporary project in dark and light themes. All six buttons were visible in
the default narrow light panel. macOS and Windows native acceptance is pending.

### Automatic file-tree refresh

The visible file tree automatically refreshes its root and expanded folders five seconds after each
directory read completes. Manual Refresh files remains available.

Empty folders remain visible and expandable; their contents stay blank without an empty-directory
message. Directory read errors and partial-list warnings remain visible.

Refresh retains expanded folders, scroll position and inline name inputs; it does not reload editor
contents. Slow reads do not overlap within a folder’s refresh cycle, and collapsing a folder,
changing projects or closing the panel cancels its timer and ignores late results.

Quick-open and content-search results are not periodically queried.

#### Validation and limits

- Component tests cover updated listings, scheduling after completion and timer cleanup; frontend
  tests, TypeScript/production build, formatting, localization and documentation checks pass on
  macOS. Native timing and Windows runtime acceptance remain pending.
- The Windows file-tree refresh regression, scoped formatting and documentation checks pass. Native
  empty-folder visual acceptance remains pending.

### File-operation errors

File-list operation errors (creation, renaming, deletion, copying, pasting and opening in the file
manager) disappear after three seconds. Each failed action restarts the timer, including identical
errors; typed names remain intact.

Directory-loading and search errors remain visible.

#### Validation and limits

- Component timer tests cover dismissal and repeated failures; native timing acceptance remains
  pending.

### Quick-open file menu

Under Files → Quick open, right-click a result or press Shift+F10 on the focused result to open its
menu. Arrow keys move between actions; Escape closes the menu and returns focus to that result.

- **Copy** keeps the selected local file in uBench's internal clipboard. Switch to the file tree and
  choose Paste on the destination folder; the existing copy rules and conflict checks apply.

- **Copy file name** copies the final name to the system text clipboard.

- **Copy file path** copies the absolute path, omitting Windows extended-length prefixes.

- **Open in File Manager** reveals the local file in its containing folder; it is disabled for SSH
  files. Clipboard and opening failures remain visible.

The menu targets the result that opened it and keeps the current editor in view.

#### Validation and limits

- Windows component regression covers the four actions in both languages, the selected target,
  normalized paths, internal Copy/Paste, keyboard dismissal and visible failures.

- The isolated Windows app (`sh.uterm.desktop.qa.contentcontrols`) uses the real App, a temporary
  project and filesystem commands. Quick-open Copy followed by file-tree Paste writes the expected
  file in that root. Chinese/dark and English/light menus were visually inspected, including a 1000
  × 700 viewport. Clipboard and file-manager calls use fixtures; this check does not launch
  Explorer. macOS/Linux runtime acceptance remains pending.

### Project search

Select a local project or Worktree, then choose **Project search** in the top toolbar or Files
panel. The command palette also offers Search project. The default shortcut is Cmd+Shift+F on macOS
and Ctrl+Alt+F on Windows and Linux. The dialog shows the selected root, including when the project
is a subdirectory of a Git repository.

Drag the title bar to move the dialog and the bottom-right corner to resize it. Drag the divider
between Results and Preview to change how much space each pane uses. With the title bar or corner
handle focused, use the arrow keys to move or resize the window. Use Up or Down on the focused
divider to adjust the panes.

- **Contents** searches saved text. Use Match case, Whole word, Regular expression or a file filter
  such as `*.py,*.md`. Each result shows a syntax-colored excerpt on the left and its file name and
  line number on the right. Matches keep a distinct background. Unrecognized file types use plain
  text with the same match marker. Hover over a result for its relative path.
- **File name** searches names and relative paths. Exact names and name prefixes appear first among
  the returned results. Files → Quick open remains available with its own shortcut.
- Results appear above a full-width, read-only code preview. Press Up or Down to select, Enter or
  double-click to open in the editor, and Esc to close and return focus. When a match has moved or
  changed, use Search again to refresh its location. Opening a result uses the editor's existing
  tabs and draft protection.

Use **Search scope** in the dialog header to choose Quick, Standard or Deep. The app saves the
selection automatically and reruns the current query. Standard is the default.

| Search scope |  Scan time | Entries | Per text file | Total content read |
| ------------ | ---------: | ------: | ------------: | -----------------: |
| Quick        |  3 seconds |  30,000 |       512 KiB |             32 MiB |
| Standard     |  5 seconds |  60,000 |         1 MiB |             64 MiB |
| Deep         | 10 seconds | 120,000 |         2 MiB |            256 MiB |

Search reads one file at a time after a short typing delay and displays up to 300 results in
batches. Changing the query or scope, switching projects or closing the dialog cancels the old
search. The scan respects Git ignore rules, skips hidden files and uses the selected root. The
dialog identifies partial results and unreadable or oversized files.

#### Validation and limits

- An isolated Linux Tauri window verified title-bar dragging, corner resizing and pointer and
  keyboard adjustments to the divider while keeping the search result and preview visible. The
  dialog stayed within the app window after shrinking it to 645 px wide.
- An isolated Linux Tauri/WebKitGTK app verified colored Java and Python result rows and plain text
  fallback in dark and light themes. Checks covered Unicode match offsets, matches spanning multiple
  syntax tokens and consistent colors in the read-only preview. Result coloring uses each returned
  excerpt. Syntax that depends on surrounding lines may display differently from the preview.
- JavaScript and Rust tests cover matching, Unicode highlights, stale queries and previews, and
  opening the selected line. Tests also cover automatic saving, rerunning queries after a scope
  change and reading larger files in each scope. The frontend suite passes 408 tests with 10
  skipped. The Rust backend passes 192 with 10 ignored.
- An isolated Linux Tauri window verifies all three scopes with real text files. It previews a
  larger match in Deep, retains the selection after reopening and reloading, and keeps the control
  visible in the header at 760 pixels.
- An isolated Linux desktop app verifies the toolbar, shortcut, Files panel and command palette
  entries, a linked Git Worktree, an external edit that moves a match, and dark and narrow light
  layouts. Native macOS and Windows acceptance remains pending.
- In the Linux run with 10,000 fixture files, the first visible result took 257–397 ms across two
  queries, including the typing delay. The desktop process RSS peaked about 2.4 MiB above its
  baseline and remained about 2.3 MiB above it 300 ms after closing the dialog.

### Copying files and folders

The file tree supports Copy/Paste from its context menu and Ctrl+C/Ctrl+V (Cmd+C/Cmd+V on macOS)
while the list is focused. A folder receives the copy; a file targets its parent, and blank space
targets the project root.

- This single-entry internal clipboard retains the source project across project changes and panel
  remounts, allowing pasting into another project. It resets when the application reloads and does
  not import files from the system clipboard.

- Source and destination are separately validated within their project roots; missing sources report
  an error. Component and Windows backend tests cover cross-project copying, conflicts, missing
  sources and traversal.

- Files, binary content and complete directories are supported without overwriting existing names.
  Links, special files, root copies and self/descendant destinations are rejected.

- Copy runs off the UI thread, stages content locally and limits recursion to 64 levels and 100,000
  entries; extra disk space is required. A final write failure may leave an incomplete destination,
  reported visibly for inspection.

#### Validation and limits

- Component and backend tests cover destination routing, recursive copying, conflicts and traversal;
  a mocked browser preview verifies the menu and refreshed tree. Native WebView and macOS acceptance
  remain pending.

### Static HTML preview

HTML and HTM files open in static preview, with an Edit/Preview toggle that previews unsaved text
without saving. Full-document head styles, inline CSS and embedded data images are preserved.

The preview loads relative paths to `.css` stylesheets and PNG, JPEG, GIF, WebP and SVG images
within the selected project or SSH file root. Image URLs in a linked stylesheet resolve from that
stylesheet. The preview shows a notice when a resource is missing, unreadable or outside the root.

The isolated frame blocks scripts, network resources, forms and navigation. Pages that build their
content with JavaScript show a notice. Use a browser or the project development server for those
pages. CSS imports and linked fonts require a browser preview.

#### Validation and limits

- Regression tests cover linked styles, image paths and caching, missing or out-of-root resources,
  and script and navigation isolation.

- An isolated Linux desktop build verifies a previously blank fixture with a linked stylesheet, a
  CSS background image and an SVG image. It also verifies the JavaScript notice in a separate tab.
  Native macOS and Windows acceptance remains pending.

### Open in File Manager

Project, Worktree and local file-tree context menus offer Open in File Manager. The file-tree menu
expands to show its actions, including this entry after Copy path, and uses its measured size to
stay inside the window.

It scrolls only when the available window height cannot fit all actions; arrow keys still reach the
lower entries. The action is disabled for SSH remote files.

The Worktree action opens that Worktree's own directory and is disabled for a missing Worktree.
Folders open directly; files are revealed in their containing folder.

File-tree paths are checked against the selected root before opening. Opening failures remain
visible.

#### Validation and limits

- An isolated macOS QA app (`sh.uterm.desktop.qa.worktreeopen`) verified the Worktree menu layout,
  dismissal after activation and Finder opening the Worktree directory.

#### File-menu checks on Windows

- File-menu validation on Windows: 19 related frontend checks, changed-source/test formatting,
  localization/documentation checks and TypeScript/production build pass. The focused regression
  covers measured edge positioning, language-dependent height changes, short viewports, keyboard
  access, file/folder/root targets, menu dismissal and visible opening failures.

- An isolated native host (`sh.uterm.desktop.qa.filemenu`) uses the real FilePanel and
  filesystem/opener commands with a temporary root. Chinese/dark and English/light menus show all
  local actions without scrolling, including at the window's bottom-right edge; file and root
  actions open Explorer at the correct directory.

- Explorer file selection, Windows project/Worktree actions and macOS/Linux file-menu layout remain
  unverified. The production build retains its large-chunk warning.

### Name conflicts

Creation and renaming report conflicts separately for files and folders, including cross-type
collisions. Renaming to the unchanged name succeeds without writing.

Editing the input clears the previous validation message. Files and folders still cannot share a
name in the same parent directory.

#### Validation and limits

- Backend regression tests cover these rules; native interaction acceptance remains pending.

### Windows path display

The session header, file-viewer header, file-panel footer and their tooltips display Windows paths
without the extended-length prefix (`\\?\` or `//?/`). Local paths start at the drive letter, such
as `D:\project\AGENTS.md`; UNC paths retain `\\server\share\…`. Internal filesystem paths remain
unchanged.

#### Validation and limits

- Nine focused file-document and viewer-header checks pass on Windows. The header regression covers
  both prefix spellings, mixed separators, Unicode, drive roots, UNC shares and unchanged POSIX
  paths; it also checks that display formatting preserves the document's file identity.

- An isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.filepath`) uses the real FileEditor,
  sample Markdown documents and mocked desktop commands. Six path cases pass for the visible header
  and tooltip, with screenshots inspected for drive and UNC paths. TypeScript, the fixture's
  frontend and native builds, changed-test formatting and documentation checks pass. The real App
  fixture (`sh.uterm.desktop.qa.contentcontrols`) also verifies drive-letter paths in session/file
  headers and the file-panel footer. A focused path regression covers drive, UNC and POSIX display
  while desktop commands retain the original directory. macOS/Linux runtime acceptance remains
  pending.

### Creating and renaming files

Choose New file in the file tree to open a centered dialog with focus on the file name. New folders
are named inline inside the target folder, and renaming edits the existing row. Enter confirms and
Escape cancels. If creation fails, the dialog keeps the entered name and shows the error.

Creation from a folder's context menu expands that folder. Refresh preserves expanded folders.

A newly created file opens in its own tab. Existing tabs stay open within the configured file-tab
limit. The editor saves the current draft before switching and keeps it visible if saving fails. A
new folder leaves the active tab in place.

Deleting files or folders opens a confirmation dialog. Native inline-edit focus and input-method
acceptance remain unverified.

#### Creation checks

- Component tests cover the name dialog, initial focus, cancellation, conflict feedback and tab
  retention with local and SSH commands. An isolated Linux desktop run verifies Enter and Escape,
  creation from the toolbar and a folder's context menu, and preservation of existing tabs. Live SSH
  and native macOS and Windows creation remain unverified.

### Root boundaries and recovery drafts

File access stays within the selected project root. Text saves check for conflicts and retain
unsaved drafts for recovery.

Local files opened through a symbolic link or a linked parent directory are read-only, including
when the destination is inside the project. Open the actual path to edit. Saving checks the path
again, even when you choose to overwrite after a conflict.

For files and notes with at least 262,144 UTF-16 code units, the first edit writes a recovery
snapshot. Subsequent edits immediately store changes tied to that snapshot. Large changes start a
new snapshot. Other views receive the full text at intervals of up to 150 ms. Saving, switching
documents and closing flush pending edits. A recovered file draft pauses timed autosave until the
first save. Switching files still checks for conflicts and saves pending edits.

Notes have a 2 MiB UTF-8 disk limit. If a save exceeds it, the last successfully stored local draft
can still be reopened and shortened. Unreadable note drafts are backed up before new edits replace
them. If the backup fails, the original stays in storage and a warning appears.

A note conflict pauses autosave. Choose **Keep a copy** to preserve your edits or **Reload** to
discard them and read the saved note.

When draft storage temporarily fails, the editor preserves the current text and reports the error.
The next successful draft write clears the warning and resumes autosave.

Markdown is sanitized before rendering; PDF canvas dimensions are bounded. Git views include status,
diffs and commits, with worktree management.

GitHub integration requires the user's credentials and access. A non-Git directory leaves the list
empty without displaying Git's fatal diagnostic or retaining a previous repository selection. Other
discovery and GitHub operation failures remain visible.

#### Draft recovery checks

The 55 Linux document and draft checks cover delayed writes, undo while saving, switching notebooks
and trying to create a resource with an unsaved draft under the same name. File tests use temporary
paths and include linked files and linked parent directories. Native Windows reparse points need
separate validation.

Linux component tests with simulated desktop commands cover recovery after exceeding 2 MiB, backup
of malformed drafts and conflicts reported while a large note is being edited. The conflict notice
remains visible and no automatic retry occurs.

In Chromium with simulated desktop commands, typing 40 characters into a 1,920 KiB file wrote about
4.04 million characters of recovery data across 40 writes. Saving preserved BOM and CRLF. Reloading
immediately after two more keystrokes recovered both characters and left the file untouched until
manual save. Tests cover recovery before the next render, overlapping saves, storage limits and
switching files or notes.

Chromium with simulated file operations verified that the editor resumes autosave after draft
storage recovers. Component tests also verify that an older save completing during a newer draft
failure preserves both the newer text and its warning.

### Markdown images

Markdown previews display PNG, JPEG, GIF, WebP and SVG files referenced by paths relative to the
document. The paths resolve within the selected local project or SSH file root. Embedded raster
images also display. Missing files, paths outside the root and external URLs keep the image label.

#### Markdown image validation

- Automated checks cover relative paths, SSH read routing, embedded raster images and rejected
  paths. Chromium checks with simulated reads cover PNG and SVG rendering, missing images, file
  switches during reads and font changes.
- An isolated Linux desktop build displays PNG and SVG from real local files, including a PNG path
  with Chinese characters and a space. Live SSH and native macOS and Windows previews remain
  unverified.

### Hosted repositories and workflows

Choose GitHub or GitLab in the right-hand hosting panel. Sign in using `gh` for github.com or `glab`
for gitlab.com. Select a remote repository or enter the project path under **Link repository**. The
association applies only to this project's panel. Git remotes stay unchanged.

Inspect issues, pull or merge requests and diffs. Open **Workflows** to choose a build, inspect job
results and open the provider page. Each build lists up to 100 jobs. The Working directory panel can
still open self-hosted GitLab in a browser.

### Copy a Git URL

Open **Working directory** on the right rail and select **Copy Git URL** below **Copy path**. This
copies the fetch URL of `origin` for the current project or Worktree. If there is no `origin`,
uBench uses the first remote listed by Git.

SSH logins, bracketed IPv6 hosts and `.git` suffixes are preserved. HTTP credentials, passwords,
query strings and fragments are removed. uBench rejects ambiguous addresses that may expose
credentials. After changing a remote, reopen the panel or switch back to the window to refresh the
address. If the lookup fails, the panel shows an error and leaves the clipboard unchanged.

#### Validation and limits

Tests cover remote selection, distinct fetch and push URLs, missing remotes, credential removal,
malformed addresses, IPv6 SSH hosts, stale responses and clipboard errors. In an isolated Linux
desktop app, Chinese and English checks verified the pasted URL and local path with temporary
repositories. Copying from a project without a remote preserved the previous clipboard contents.
Native macOS and Windows checks are pending.

### View on GitLab

The Working directory panel places View on GitLab directly below View on GitHub. It opens a
repository whose remote hostname contains `gitlab` (case-insensitive), including self-hosted
instances and nested groups, preferring a matching `origin`.

HTTP/HTTPS remotes retain their web port; SSH remotes open the corresponding HTTPS site on its
default port. Custom web ports must be provided through an HTTP/HTTPS remote.

Embedded credentials are omitted from the browser link. Missing remotes and opening failures remain
visible.

#### Validation and limits

- Component tests cover button order, invocation, busy state and bilingual errors; backend tests
  cover remote conversion and selection. All 218 frontend/build-helper tests and 76 backend tests
  pass, with eight frontend tests skipped and four backend tests ignored.

- Formatting, localization, TypeScript/production build, documentation checks and an isolated macOS
  app build pass. The isolated app (`sh.uterm.desktop.qa.gitlab`) verifies the button order, icon
  and visible error when the directory is not a Git repository.

- Authenticated GitLab access and Windows runtime acceptance remain unverified.

### Open the working directory in PyCharm

Select **Working directory** in the right tool rail, then select **Open in PyCharm** to open the
current local project or Worktree. The action appears when uBench detects PyCharm.

- macOS detects `PyCharm.app` and `PyCharm CE.app` in `/Applications` or `~/Applications`.
- Windows detects `pycharm64.exe` in standard JetBrains or Programs installation folders, and looks
  for `pycharm.exe` or `pycharm64.exe` on `PATH`.
- Linux looks for `pycharm`, `pycharm.sh`, `pycharm-community` or `pycharm-professional` on `PATH`.

#### Validation and limits

- The component test verifies the Chinese and English labels and the directory passed to the open
  command. An isolated Linux desktop run with a fixture launcher verifies that the entry appears
  only when detected and passes a path containing Chinese characters and a space as one argument.
- Opening a real PyCharm installation and native macOS and Windows checks remain pending.

## Notepad

Select the notebook icon below Databases in the left navigation rail. The sidebar shows notes shared
by all workspaces. Open a note to edit it in the center pane. Switch back through the rail to
continue with your project tabs and sessions.

### Create and edit notes

1. Open **New note** and choose **Plain text** or **Markdown**.
2. Enter a title and press Enter to start editing the body.
3. For Markdown, use **Edit**, **Side by side**, or **Preview**. Side by side is available when the
   center pane is at least 720 pixels wide.

The editor saves after a short pause in typing. Press Cmd+S on macOS or Ctrl+S on Windows to save
immediately. Switching notes and closing the window wait for pending edits. The app keeps notes in
its local data directory and reselects the last note when you reopen Notepad. If the saved note
changed while a draft was open, choose **Keep a copy** or **Reload**.

Before switching notebooks or closing, uBench waits for a save already in progress. If you undo an
edit while saving, it writes the final text as needed. A failed save keeps your work available for
retry.

The Markdown preview renders headings, task lists, tables, and code blocks. Embedded images show
their labels. Click an HTTP or HTTPS link to open it in your browser.

Add a language after the opening fence to color a code block in the editor and preview. Use `json`
for keys and values or `log` for timestamps and levels such as `INFO`, `WARN`, and `ERROR`.
JavaScript, TypeScript, Python, Java, Shell, SQL, and YAML are also supported. Unlabeled and
unsupported blocks display as plain code. Preview highlighting is limited to 65,536 characters of
code per note.

Use **Word wrap**, **A− / A+**, and the font picker in the top toolbar to adjust the note editor.
The app remembers these settings for all notes across restarts. The Markdown preview also uses the
note font size.

**Find/replace** opens the search panel for the current note. Use **Replace** for one match or
**Replace all** for every match. Opening it from Markdown preview switches to editing.

Select text in a plain text or Markdown note and right-click for **Format JSON**, **Convert to
uppercase**, or **Convert to lowercase**. JSON formatting uses two-space indentation and keeps the
original values. Invalid JSON displays an error and leaves the selection intact. These edits support
undo and autosave.

### Navigate Markdown headings

Use the rightmost button on the Markdown view bar to show or hide **Contents**. The list updates as
you edit and indents headings by level. Hover over a truncated title to read it in full. Click a
heading to move the cursor in Edit, scroll to the section in Preview, or jump in both panes in Side
by side. The highlight follows the cursor in Edit and Side by side, and follows the scroll position
in Preview.

The 208-pixel outline opens by default when the center pane is at least 928 pixels wide. At narrower
widths, the button opens an overlay. Choose a heading or press Esc to close it. Use the arrow keys,
Home or End to move between headings, then press Enter to jump.

### Insert Markdown blocks

Right-click in the Markdown editor or press Shift+F10 with the editor focused. In Side by side mode,
use the editing pane. With text selected, the menu also shows the selection actions.

- Choose **Text**, a heading from 1 to 4, a list, or **Quote** to change the current or selected
  lines. **Text** removes a recognized block marker.
- **Collapsible list** and **Callout** wrap selected text or insert a template. Click the heading of
  a collapsible block in Preview to expand it. **Table** and **Divider** insert after the current or
  selected lines, and **Code** lets you choose a language.
- **Page** creates a linked Markdown note in the source note's notebook. Click the link in Preview
  to open it. The link still works after renaming or moving the target. Undo removes the link and
  keeps the created note.
- **Video**, **Audio**, and **File link** insert an HTTP or HTTPS link with the name you enter.
  Click the link in Preview to open it in your browser.

Block edits can be undone and are saved automatically. Collapsible lists and callouts use the
Markdown quote markers `> [!DETAILS] Title` and `> [!NOTE]`. Other readers can display them as
quotes. Page links refer to local notes in uBench.

### Markdown keyboard shortcuts

Open **Settings → Keyboard shortcuts → Markdown**. The **General** tab opens first. Click a binding
and press a new combination, Backspace to clear it, or Esc to cancel. A conflict keeps the current
binding and names the other command. **Reset keyboard shortcuts** applies to the selected tab.
Custom and cleared bindings are saved across restarts.

Shortcuts work in the editable Markdown body in Edit and Side by side. The right-click menu shows
the current bindings. The defaults use Cmd+Option on macOS and Ctrl+Alt on Windows and Linux. If an
existing General binding already uses a default key, assign a different key in Markdown.

| Key        | Action                                    |
| ---------- | ----------------------------------------- |
| 0          | Text                                      |
| 1–4        | Heading 1–4                               |
| 5, 6, 7    | Bulleted list, numbered list, task list   |
| 8, 9       | Quote, code block                         |
| J, A, T, E | Collapsible list, callout, table, divider |

### Find, import and organize notes

- Open **+ → New notebook** and enter a name. Choose a notebook above the search box to see its
  notes. New notes and imports go into the selected notebook. **All notes** shows every note, and
  **Unfiled** shows notes without a notebook.
- Right-click a note and choose **Move to notebook…**. Pick an existing notebook, choose
  **Unfiled**, or choose **New notebook** and enter a name in the same dialog. The list menu can
  rename or delete the selected notebook. Deleting a notebook moves its notes to **Unfiled**.
- **Open in File Manager** saves pending note edits first, then selects the clicked note's stored
  `.txt` or `.md` file. If saving fails, resolve the error before trying again.
- Search titles and contents in the current view. Pin a note from its action menu to keep it above
  recently edited notes.
- Choose **Import file…** from **New note** to copy a UTF-8 `.txt` or `.md` file into Notepad.
  Choose **Export note** in the note's action menu to save a separate file. Each note supports up to
  2 MB.
- **Move to Trash** removes a note from the active list. Open **Trash** from **List actions** to
  restore it or permanently delete it after confirmation.

### Validation

Linux automated checks cover reopening and searching the store, pinning and restoring notes, copying
UTF-8 imports, preserving content after failed saves, and rejecting stale writes. Markdown tests
exercise read-only checklists, code coloring in the editor and sanitized preview, and plain code
fallback. Notebook tests cover existing metadata, moving notes, import into a notebook, and
preserving active and trashed notes when a notebook is deleted. Selection tests cover JSON values,
invalid input, and case conversion across multiple selections.

Markdown block checks cover indentation, selection boundaries, single-step undo, the serialized size
limit, and preview markup. Linked note checks cover creation and save failures, renamed or moved
targets, and missing targets.

Shortcut tests cover the 14 defaults, saved and cleared bindings, conflicts, and IME and AltGr
input. File-action tests verify that a save conflict blocks opening the file manager, a failed move
can retry against its newly created notebook, and the Rust command resolves only active note files
inside the note store.

The isolated Linux x64 Tauri app verified shortcut recording, conflict feedback, clearing and
restarting, independent resets, menu hints, and focus in Edit and Side by side. The checks also
covered Preview, plain text, titles, search, and Trash, and verified the English and Chinese
settings labels. The desktop app moved a note to a newly created notebook, to an existing one, and
to Unfiled. Thunar selected both stored file types after the editor saved changes. macOS and Windows
runtime checks for these actions remain pending.

Markdown outline tests cover source lines, repeated titles and fenced code. An isolated Linux x64
Tauri window verified jumps in all three view modes, live title updates, long titles, keyboard
navigation and preview scrolling. It verified jumps into collapsed blocks, both themes, Chinese and
English labels, and the 928- and 720-pixel layout thresholds.

An isolated Linux desktop run verified editing after naming a note, autosave on window close,
selection after restart, recovering an interrupted draft as a copy, search, pinning, and Trash
restore. It also checked live Markdown preview at wide and narrow widths and compared a native
import and export byte for byte. A running terminal retained its shell state while Notepad was open.
The desktop run also checked notebook creation, moving an existing note, adding and importing notes,
reopening the selected notebook, renaming it, and placing its notes in Unfiled on deletion. It
verified right-click formatting and case conversion on selected text, including undo, autosave, and
the invalid JSON error. The Notepad toolbar retained its word wrap, font size, and font family
across note switches and a restart. Find/replace opened from Markdown preview, and replacing all
matches in a text note saved the changes.

An isolated Linux desktop run verified JSON, log, and Python coloring in the editor and preview with
light and dark interface themes. Desktop testing also covered the scrollable context menu in a
narrow window, keyboard insertion and undo, expanding a block in side-by-side preview, and creating
and opening a linked page. The linked page and its edits remained available after restart. Native
macOS and Windows acceptance is pending.

## Global agent configuration

Select **Global configuration** immediately below **Notepad** in the left rail. Choose Claude Code,
Codex, or both, then filter by Skills or Rules. Search by name or path. **Resource details** shows
the location on disk.

The resource list shows the most recently modified files first, including in filtered results.
Skills use the modification time of `SKILL.md`. Rules use their own file time. Files with the same
time are ordered by name. Entries without a modification time appear last. Saving a resource
refreshes the list. Use **Refresh** to pick up external changes.

In the two-column view, the resource list uses 24% of the available width, between 200 and 260
pixels. The editor fills the remaining space. On narrow windows, select a resource to open the
editor and use **Back to resources** to return to the list.

| Tool        | Global locations                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code | `CLAUDE_CONFIG_DIR` when set to an absolute path, otherwise `~/.claude`. Includes `CLAUDE.md`, `rules/**/*.md`, and `skills/<name>/SKILL.md`.                      |
| Codex       | `CODEX_HOME` when set to an absolute path, otherwise `~/.codex`, for `AGENTS.md` and `AGENTS.override.md`. User skills live in `~/.agents/skills/<name>/SKILL.md`. |

The Claude `skills/synced` and Codex legacy `$CODEX_HOME/skills` entries are read-only. Entries
containing symbolic links or Windows reparse points show a warning and cannot be edited. The
**Create** dialog opens an existing global instruction file if it is already present.

Each resource keeps its own draft across resource and workspace switches in the running app. Open a
skill's UTF-8 companion files with **Resource file**. **Save**, Cmd+S on macOS, or Ctrl+S on Windows
and Linux saves the whole resource. Binary files are kept byte for byte. **Compare** shows the
baseline, the current disk contents, and your draft. If the resource changed externally, review the
difference before reloading the disk version. Closing or updating the app prompts you to save all
drafts, discard drafts, or cancel.

If a file was moved outside uBench while you were editing, enter the same name under **New** and
choose **Open existing resource** to reopen your unsaved draft. Copy the draft somewhere safe before
discarding it. Refreshing the resource list does not discard edits.

Markdown resource files open in **Edit**. Use **Preview** next to **Compare** to read the current
draft, including changes you have yet to save. Switching back keeps the editor and its undo history.
**Save** and **Compare** are available in Preview. Images display their alternative text, and HTTP
or HTTPS links open in the browser when clicked.

**History** opens previews for restores and creation reversals. Deletion also opens a preview.
uBench checks the current version when applying each operation. Backups are kept under
`agent-config/history` in the application's local data directory. Skill files are treated as data
throughout the workflow. Editable files can be up to 2 MiB, and a whole skill can contain up to
5,000 entries and 200 MiB.

### Disable and re-enable global skills

Open an editable Claude Code or Codex skill. Save or discard all its drafts, then select **Disable
skill**. Check the source path and destination before confirming. The entire folder moves to
`.ubench-disabled-skills` next to the original `skills` directory. Select the **Disabled skill**,
choose **Enable skill** and start a new session. Existing sessions may continue to use a skill they
already loaded.

Disabling preserves scripts, attachments and subfolders. Moving does not create an edit backup.
History stays associated with the original path. Name collisions, external changes, incomplete
writes, links or moves across filesystems can block the operation. Read-only resources do not offer
this action.

### Global configuration checks

An isolated Linux x64 Tauri window created, edited, disabled and re-enabled a Codex skill under a
temporary home directory. Checks covered unsaved drafts, canceling confirmation, the active
directory and preserved text. Backend tests also covered auxiliary files, duplicate names, external
changes and symbolic links.

On 2026-11-20, an isolated Linux x64 Tauri window verified global path discovery, file filters,
read-only entries, multi-file saves, external conflicts, history restores, and window-close actions.
It also verified both languages and dark and light themes. Layout checks measured resource list
widths of 200, 238 and 260 pixels in 760-, 1062- and 1920-pixel windows, respectively. In a
640-pixel window, searching, opening a resource and returning to the list kept the selection.

An isolated Linux desktop run verified newest-first ordering with tool, type and search filters.
Refreshing picked up an external timestamp change. A draft kept its position until saving moved the
resource to the top and retained its selection.

An isolated Linux x64 Tauri app verified Markdown draft previews, retained undo, saving and
comparison from Preview, and switching between Markdown, plain-text and binary companion files. It
also verified read-only previews in English and Simplified Chinese, both themes, and 640- and
1,300-pixel windows.

Windows and macOS interactive checks remain pending.

<a name="frontend-scripts-and-run-tabs"></a>

## Run panel and frontend scripts

Select a local project or Worktree, then click **Run project** in the bottom bar. Click the Java,
Python or Frontend icon at the top of the left pane to switch types. The selected icon uses its
language colors and the others stay bright white. The stop button on the right stops every running
service in the current list across workspaces. The project or Worktree remembers its last selected
type during the session. Switching Java task logs skips saving an unchanged configuration. If
another project was saved, pending edits can use the latest revision after checking the current
project and global settings. Switching projects or Worktrees in the sidebar keeps the run panel open
and shows the destination directory. The run panel opens below the project list, editor and
inspector at 40% of the window height. Click the highlighted launcher again or use the close button
to hide it. Drag its top edge to resize, double-click the edge for the default height or use the
expand and restore buttons. With the divider focused, use the Up and Down arrows to resize, Home for
the minimum and End for the maximum.

Choose **Configure** in the run panel to open a centered dialog for the selected project or
Worktree. Edit launch settings or use Maven build goals, Python re-detection and frontend dependency
installation. Start or restart from the dialog. A successful launch closes it and selects the new
log. Failed operations show their error inside the dialog and keep your edits. Use Escape or Close
to dismiss the dialog and return focus to **Configure**.

Files, Git, GitHub and Working directory open from the right rail. While the run panel is open, you
can continue working in the editor or terminal and open Git diffs above it.

- When the selected project or Worktree supports the language, choose its type to open its run
  panel. Use **Run** in the panel or the configuration dialog to start the task.

- All three type icons remain available during detection. Java and Python require matching projects
  for configuration. Frontend also allows manual folder selection when detection finds no packages.
  Choose a valid script to enable **Run**.

The button background indicates the open panel. A green dot indicates a live launch of any supported
type in any workspace. Standalone builds and dependency installs do not light the toolbar run
buttons.

Detection enables Java for a root `pom.xml`, Frontend for a detected `package.json` and Python for
Python manifests or `.py` sources. Python scanning skips dependencies, virtual environments and
build output, visits at most 2,000 entries and descends four directory levels. Select the package
directory for sources outside that range. Detection caches up to 32 directories and rechecks on
project changes, focus, returning to the foreground, Git updates and local file tree operations. A
visible window also rechecks every 30 seconds for external changes. Pending results for the previous
directory are ignored.

The left side of the bottom run panel lists running launches of the selected type across workspaces,
grouped by project or Worktree. Select a task to switch the log on the right while the editor and
workspace above stay in place. The context menu offers Open, Restart and Stop. A task leaves the
list after exit, and its output remains in the run panel's task history. A failed status read keeps
the last confirmed list until the next successful read.

The workspace run indicators, run list and frontend panel use one task snapshot. Periodic task reads
pause while the window is hidden and resume when it becomes visible. Component tests verify that a
failed read keeps the previous snapshot. Chromium with simulated desktop responses verifies the
pause and refresh on return.

Each language and directory retains its configuration and log view during the app session. Closing
the panel saves Java/Python configuration, and tasks continue in the background. Reopening the app
discovers tasks still running on the host.

**Stop** in the frontend log panel applies to the selected task. Viewing a finished task leaves
other running scripts alone. To stop a different script, select it in the run list first.

Before restarting a frontend, Java or Python task, uBench validates the launch configuration and
checks that the running process is the one you selected. A failed check leaves the current task
running. If startup fails after the old process has stopped, check the error and start the task
again.

### Choose development tool paths

In **Settings → Development tools → Node.js / Python**, choose system-wide or current-project
settings. Set the Node.js path, package manager, Python interpreter or virtual environment and
working directories relative to the project root. Detect the tools to check the resolved paths,
save, then reopen the run configuration. Detection and saving run the specified Python interpreter
to read its version. Use trusted paths only.

Blank project fields inherit the global values. Saved run configurations take precedence over these
defaults. Restoring inheritance or automatic detection changes the current form until you save.

### Inspect running services

Close the run panel to see **Running** below the terminal. It lists services in the current
workspace with this project first. Click the name to open the run panel or the icon at the end of
the row to see logs for this run alone. Ports come from the matching service group configuration.
While visible, the list samples CPU and resident memory across each process tree about every two
seconds. A fully used core is 100%, so totals can exceed 100%. Shared memory pages may count more
than once. A dash indicates missing data during initial sampling, after a process exits or with an
unsupported host.

### Frontend working directory

Open **Run → Frontend → Configure** for the project or Worktree. In **Working directory**, select
the folder containing the intended `package.json`. The script list and command come from that file.
Use **Rescan** after adding packages or changing scripts. **Choose folder** also reaches packages
beyond the scan depth. The folder must belong to this project and cannot pass through directory
links.

- Scanning runs in the background, checks the root and up to eight levels below it, and stops at
  20,000 entries or 512 packages. It skips links, dependency directories and build output such as
  `node_modules`, `dist`, `build` and `target`. An incomplete scan shows a notice in configuration.

- uBench remembers the last package per project or Worktree. By default it selects a root with
  scripts first, then packages matching the root `pnpm-workspace.yaml` or `package.json`
  `workspaces`, then other packages. A root without scripts comes last. Patterns starting with `!`
  exclude matching packages from the list.

- Package manager detection checks the package's `packageManager`, then lockfiles or pnpm workspace
  configuration. It repeats these checks in parent directories up to the selected project root and
  falls back to npm. Choose an installed npm, pnpm, Yarn or Bun to override detection.

On macOS, uBench checks PATH and common install directories, including `/opt/homebrew/bin` and
`/usr/local/bin`. It passes those directories to frontend tasks so package managers started from the
desktop can find Node.js.

The Frontend title and tooltip show regular Windows drive-letter or UNC paths. Project detection and
task operations keep the original directory value. When the panel times out while reading task
status from the local background service, it retries and clears the status notice once the next read
succeeds. If a manual operation times out, check the task status before retrying it.

Windows supports native executables and the standard npm/pnpm/Yarn JavaScript entry points beside
PATH directories. Corepack shims and custom installations may require an ordinary project terminal.

Select a script, optionally add literal arguments and per-run environment variables, then choose
**Run**. Install dependencies only runs when explicitly clicked and may execute the package
manager's usual lifecycle scripts. Manager, script and arguments are saved separately for each
working directory. Environment values are not persisted. Restart checks the launch settings before
stopping the selected frontend task. It waits for the process to exit before starting it again.
Complete HTTP/HTTPS addresses found in logs have an Open in browser action; an address is not proof
of service readiness. Logs support search, copying, clearing the displayed buffer and auto-follow.

Java and Python each allow one task per root. Different languages may run together. To start two
frontend services such as `apps/admin` and `apps/web`, select each folder in turn and run `dev`. The
run list shows the relative paths. Select a task to view its logs, restart it or stop it
independently. Within one package, different scripts may run together. Duplicate launches are
blocked and dependency installation requires exclusive use of that package.

### Validation and limits

Linux component tests simulate parallel scripts, selection of an exited task, failed restart checks
and replacement of a running task. They check which process receives the stop request.

An isolated Linux desktop verified nested package discovery, rescanning after adding a package, two
concurrent `dev` scripts and restarting just one of them. The native folder picker launched a script
nine levels deep and the panel restored that selection after reload. The configuration dialog was
checked in English and Simplified Chinese, including a narrow window. Automated tests cover
workspace patterns, link and parent path rejection, Windows path matching, stale responses and
per-package preferences. Native Windows and macOS verification of this flow is pending.

Linux component checks cover dock selection by project and Worktree, preserving the editor and
inspector, keyboard resizing, draft-safe closing, run list navigation, frontend launch arguments,
operation guards, URL extraction and restart. Host tests cover package metadata, package-manager
precedence, escaped package paths and task concurrency. A Linux regression test uses a simulated
Homebrew layout and starts an npm shim that resolves Node.js through the task's PATH.

An isolated Linux desktop verifies the dock with a temporary Git project in wide dark and narrow
light layouts. It opens all three launchers, checks the default height, drags the divider, expands
and restores the dock, and opens files and Git diffs above it. An executable Java JAR, a Python
script and an npm script start, produce live logs and stop through the dock. The Python process
keeps running when the dock is hidden and reopened. Native macOS and Windows checks remain pending.

A Frontend component test covers timeout recovery, manual-operation errors and Windows drive and UNC
path display. A Linux desktop check confirms that the notice clears when the local task service
becomes available and that the panel can then launch and stop an npm script.

Component tests cover switching to a task in another workspace while keeping the editor selected,
Worktree grouping, returning projects to the sidebar and retaining the dialog after a failed launch.
xterm tests cover wrapped log lines, explicit ANSI colors, scrolling and viewport updates.

Launcher tests cover opening a supported project's own panel, choosing the newest live task for an
unsupported project and disabling an unavailable launcher. They also check that a completed run,
standalone build or dependency install does not enable a launcher.

The isolated Linux desktop verifies all three launchers with a Java JAR, a Python script and an npm
script. A project without those runtimes can open the live logs below its editor. An empty workspace
can also open a live log. After the last task stops, the unavailable buttons dim and the displayed
log remains accessible. Native launcher checks on Windows and macOS remain pending.

An isolated Linux desktop verifies the launch dialogs with a Java JAR, Python script and npm script.
It checks Escape focus return, selection of the new log after launch, switching logs from the left
list and removal after both a natural exit and Stop. The dark and narrow light views show
highlighting alongside program-supplied ANSI colors. Native checks for this layout and highlighting
on Windows and macOS remain pending.

## API client, service groups and logs

Open **API client** on the right rail of a local project. The tab bar lets you switch between **API
client**, **Services** and **Logs**. Check the current project in the top bar. You can also open
**Services** or **Logs** from the run panel.

### Send and reuse a request

1. Choose a method and enter an HTTP or HTTPS URL. Add query parameters and headers. For requests
   with a body, choose JSON, plain text, URL-encoded fields or multipart fields. Select uploads
   inside the current project.

2. Use `{{baseUrl}}` or another named variable in the request. Select an environment, enter its
   values and enable the environment’s Bearer token only for requests that need it.

3. Check the destination and choose **Send**, or press Ctrl+Enter on Windows or Command+Enter on
   macOS. Review the status, duration, headers and formatted or raw body. Cancelling stops the
   client waiting. The server may already have processed the request.

For Bearer requests, check the environment and the expanded destination’s scheme, host and port.
Opening a favorite or history item, switching environments, changing the destination origin or
editing the token in another tab requires a new decision. Choose **Allow token** or **Omit token**,
then **Send**. Removing an environment leaves its tabs waiting for a new selection.

Use **Import** to paste a cURL command or an `.http` file, choose a project file or read the active
editor. OpenAPI 3 and Swagger 2 definitions in JSON or a supported YAML subset and common Spring
Controller annotations can generate drafts. Review paths, parameters, authentication and bodies.
Import neither runs shell commands nor sends requests. External references, scripts and generated
framework routes need manual review.

For cURL, paste one request, including all its lines, and choose **Preview requests**. You can keep
the trailing backslashes copied from a browser. Inline cookies supplied with `-b` or `--cookie`
become a `Cookie` header. Check the destination before sending. Cookie files are not read.

Integer IDs in query parameters, headers and JSON examples retain their digits, including values
above `2^53`. When the YAML reader would convert a large number to an imprecise floating-point
value, the import stops and identifies the field. Use JSON or quote the ID if the API expects a
string.

**History** keeps up to 50 recent templates in memory. Environment values and the Bearer token also
stay in memory. **Save as favorite** shows the template that will be stored on this device in plain
text.

Check the name, URL and body before saving. Known credential fields are cleared in headers, query
parameters, forms and recognized JSON or URL-encoded bodies, including imported cURL requests. Use a
whole variable reference such as `{{password}}` to keep a placeholder. If uBench cannot inspect the
body, review the preview and confirm before saving it as shown. Select upload files again before
sending.

| Limit                      | Value                                        |
| -------------------------- | -------------------------------------------- |
| Open request tabs          | 8                                            |
| Request timeout            | 1 to 120 seconds                             |
| Text body / multipart data | 1 MiB / 8 MiB                                |
| Response preview           | 2 MiB, larger bodies are marked as truncated |
| Local favorites            | 50 templates, 1 MiB total                    |

The client leaves redirects for you to review. Binary bodies show a notice.

#### Export requests and responses

Use **Export request** to preview and copy a cURL command or export an `.http` template. Environment
variables such as `{{token}}` stay in the template. In sensitive fields, use a placeholder as the
whole value. Literal credentials and mixed values may be masked. Environment values, authentication
tokens and uploaded files are omitted. Check the body and custom fields before use.

When importing an `.http` template, uBench keeps trailing spaces and line endings in the body and
restores CRLF separators in pasted multipart forms. Multipart export generates a matching boundary.
File references are never loaded automatically. Select the files again before sending.

Response export saves only the received body. It preserves sensitive data and cannot recover any
truncated content.

### Start a group of services

1. In **Services**, name a group and choose **Add service** for each local project or Worktree in
   this workspace. Java and Python use their saved run configurations. For a frontend service,
   select a package folder, package manager and script.

2. Arrange services in launch order and select prerequisites. Optionally specify a local port and an
   HTTP health path such as `/health`. Development and test environment overrides are kept in
   memory. Each set belongs to the selected service, project, language, package folder, manager and
   script. **Discard changes** restores the saved target’s values. Copying a group leaves the
   variables blank. Re-enter them after reopening the app.

3. Choose **Save and start**. Next time use **Start group**. Inspect progress for each service or
   switch to **Logs** to see its output.

Groups support up to 12 services each, with up to 40 groups per workspace. The group checks
configuration, dependencies and port conflicts before starting. The default is sequential startup,
with prerequisites first. Parallel startup batches up to four services whose dependencies are ready.
If a service fails, later batches stay stopped. A port checks TCP readiness on loopback. Adding a
path requires an HTTP GET that returns 2xx within the configured wait. Without a port, only process
survival is checked.

A failed check or cancellation stops the remaining steps and leaves services already started
running. Late health responses cannot start the next service. The group checks the task and run IDs
of earlier services during startup and again before reporting success.

**Stop** walks the group in reverse dependency order. **Restart** checks each service’s launch
configuration before stopping any process. An invalid entry point leaves the current group running.
A service can still fail at launch after this check. Only processes started by that group with
matching task and run IDs are stopped. Use the run panel for independently started tasks. Force stop
requires confirmation.

The service list displays health check results, uptime and resource use. Open a service's logs or
confirm stopping just that service. Opening a configured HTTP health check in **API client**
prepares a GET request. Verify the target, then click **Send**.

### Inspect aggregated logs

**Logs** combines the selected workspace’s project runs by timestamp. Choose a group or service,
then filter by local time (including the last minute), level, thread, trace ID or text. A recognized
log timestamp takes precedence over capture time. Continuation lines can inherit context from the
preceding diagnostic. Stack frames retain the thread, trace ID and level even when a package name
contains `error` or `debug`. Exports use the same filter.

If a log source briefly disappears, the same run resumes at its previous position. Displayed and
exported lines stay in sync without duplicates. Restarting the task starts a new log stream.

Group runs belong to the workspace that launched them, even when another workspace includes a nested
project. The viewer keeps up to 32 previous group run references per workspace for replay.
Independent runs use the closest project directory. Replay history never grants permission to stop a
process.

- **Pause** stops fetching new lines. **Follow** controls scrolling. Services keep running.
- Select a line to inspect the full retained text. **Open source** jumps to a unique match inside
  the service root. **Open in API client** puts a detected HTTP link in a new request tab for
  review.
- Bookmark up to 100 lines in this session. **Clear view** keeps bookmarks and the original task
  logs. **Export logs** writes the filtered lines as plain text. Check for sensitive data before
  sharing.

The local view retains up to 5,000 lines and about two million characters, with a 12,288-character
limit per line. Gaps can occur when a task’s replay buffer rolls over. The viewer reports gaps and
discarded entries. Export is limited to 8 MiB.

### Checks for the API client, services and logs

Isolated Linux desktop checks in Chinese and English verified that the three tabs showed no project
name, the right rail contained five tools and both the top bar and Ctrl+Alt+F opened project search.

Automated tests covered multiline cURL requests with LF and CRLF endings, inline cookies, quoted
bodies, JSON with duplicate fields and large IDs, and credentials in imported forms. Component tests
compared the favorite preview with local storage and checked confirmation for unrecognized bodies.
No requests were sent. Simulated log sources verified that reconnects preserve the export position.

Chromium checks covered English and Chinese with sample requests and logs. They did not cover the
native desktop app.

- The API toolbar showed no **Generate test cases** button for blank or imported requests. The
  export preview omitted the token. Import and preview sent no requests.
- The log toolbar showed no **AI diagnosis** button. After filtering by trace ID, the export
  included only matching lines.

On an isolated Linux desktop, two local endpoints verified the Bearer authorization prompt for
history, favorites, changed origins and deleted environments. JSON and YAML examples preserved
`9007199254740993`.

After a discarded project change, a Python service received its original variables. Separate runs
renamed its entry script, moved a Java JAR and removed an npm script. Each restart stopped at the
invalid configuration and both existing processes kept their run IDs. When the Python service
returned HTTP 200 after the one-second deadline, the dependent Node.js service never started. In
another run, Python exited while Node.js was waiting for readiness. The panel named the failed
dependency and allowed the remaining service to stop.

Filtering a group by trace ID kept the error and both stack frames. The file saved through the
native dialog contained exactly those three lines. Switching to a workspace with a nested project
showed no lines from that run and disabled export. Switching back restored all three.

An isolated Linux desktop started a Python HTTP service and a dependent Node.js service from an npm
script. The check filtered their logs, opened a URL as a draft, received HTTP 200 with an exact
large integer, jumped to the Python source line, restarted the group and stopped it. Local HTTP
fixtures cover uploads, redirects, cancellation and bounded responses. Automated checks cover
imports, concurrent changes to favorites, edits made during script discovery, dependency cycles,
occupied ports, late responses, dependency exits, nested workspace ownership, stack filtering,
exports and split UTF-8 records.

A desktop check paused and cleared the log view, then resumed after a service emitted 16,000 short
lines. The view retained 5,000 lines and rendered 27 rows in the test window. After another clear
and group stop, fresh output remained available and the cleared lines stayed hidden.

Native Windows and macOS checks for these workflows remain open.

## Java and Maven builds

### Build and run a project

Open a local project and click **Run project** in the bottom bar, then choose Java. The bottom panel
shows the task output. Closing it saves its configuration and leaves tasks running on the background
host.

The toolbar summarizes running projects across all local projects and Worktrees managed by this
app's background host. The Java icon turns Spring green while any Development run or JAR run task is
alive, including preparation steps in that run. Standalone builds, tests and installs do not light
it up. The Python icon turns blue/yellow while any Python run task is alive. Otherwise the icons are
gray; light appearance uses darker colors for contrast.

The sidebar replaces a project's or Worktree's folder icon with the matching colored Java or Python
icon while a managed run task is alive. Each row reflects its own root, including pinned projects.
The folder icon returns after the host confirms exit. Switching projects or closing the run panel
keeps a running task's icon visible; standalone builds and completed history use folder icons. A
failed status query retains the last confirmed icon and marks its tooltip unavailable.

Switching projects or closing a run panel keeps these indicators active. Tooltips and accessible
labels give each language's running project count. The counts refresh 1.5 seconds after the previous
request finishes and immediately on returning to the window. A stop request leaves the icon colored
until the host confirms exit. Other running projects keep it lit.

Each language and project keeps its own run panel state. Switching projects retains existing drafts
and tasks.

Right-click **Run project** in the bottom bar to list running projects. Each entry shows the task
name and project root; choose one to switch to its project or Worktree, including in another
workspace, and open the matching run panel. Only live run tasks appear, excluding standalone builds
and completed history. The list refreshes every 1.5 seconds while open, reports empty or failed
reads, and retries failed reads automatically. Arrow keys navigate, Enter selects and Escape returns
focus to the icon; Shift+F10 also opens the list. Re-add a removed project before selecting its
running task from this list.

The indicators describe running tasks, not web-service readiness. Commands started manually in an
ordinary terminal are excluded. Reopening the app reads the host's current state without opening a
run panel. A failed status query keeps the last confirmed colors and marks the tooltip unavailable,
with the last confirmed count; a later successful query updates both.

Choose **Configure** in the Java run panel to open its launch settings.

1. Select a module declared by the root `pom.xml`. Project discovery reads at most 200 modules
   inside the selected root; aggregator POMs can build but cannot run.
2. Select Java 8, 11, 17 or 21 and the Maven configuration source. Maven profiles and Spring
   profiles are separate fields. Advanced settings provide a full JDK path, JVM/application
   arguments, environment variables, Skip tests and Maven offline mode.
3. Choose Package, Test or Install, then Build; or choose Development run / JAR run, then Run.

In Development run, **Main class** detects public static `void main(String[])` entry points in Java
classes under each module's `src/main/java`. A unique class annotated with `@SpringBootApplication`
takes priority over ordinary main classes. Multiple preferred candidates require a selection;
**Enter manually** accepts a fully qualified class name. Manual and selected values are saved with
the project's run configuration. Changing the target module resets the entry selection. Detect again
refreshes candidates without replacing the current draft.

Automatic mode shows the unique candidate and passes it to Maven with `spring-boot.run.main-class`.
With no candidates, Maven retains its own entry-point discovery. Scanning skips comments, literals,
nested classes and symbolic links, and is limited to 5,000 entries, 64 directory levels, 1 MiB per
Java file and 32 MiB per module. Custom source directories, generated sources, Kotlin and composed
annotations require manual entry. JAR run uses the packaged manifest; this field does not override
an existing JAR's entry point.

Development run uses `spring-boot:run`. A selected submodule in a multi-module project first
installs its reactor dependencies with tests skipped. JAR run packages the selected reactor and runs
the only ordinary JAR in the module's `target`; when several artifacts exist, select one explicitly.
Selecting an existing JAR runs it with the selected JDK without rebuilding, resolving Maven or
downloading a Wrapper distribution. Sources, Javadoc and test JARs are excluded from automatic
selection.

Run configuration saves before starting a task and when closing its tab. Switching tabs retains the
draft. Failed saves remain visible and keep the draft. Environment variables apply to this run only
and never enter the saved configuration. Arguments are split with literal quote handling, without
shell expansion; Windows paths, spaces and shell metacharacters remain argument data.

Saving or preparing a task locks configuration edits and prevents closing its tab. Switching to SSH,
Redis or database views retains the local Java draft until returning. Check again refreshes
project/tool detection without discarding an existing draft. To adopt saved values after a conflict,
explicitly choose Reload saved configuration.

### Development tools in Settings

Open **Settings → Development tools** to manage **Database components**, **Maven settings**, **Java
development tools**, **Code navigation** and **Node.js / Python**. The Database components tab opens
first. Use the Left and Right arrow keys to move between focused tabs, or Home and End to select the
first or last tab.

The component list starts below the current Java path or detection status. Expand **Installation
notes** for database driver requirements, local Java selection, and download resumption.

Switching between these tabs keeps the Maven draft and any component progress visible when you
return. Installing Maven from its settings form, saving Maven settings, selecting native paths and
detecting or saving Node.js and Python settings temporarily block tab changes.

#### Validation

- Settings integration tests cover tab selection, keyboard focus, draft retention and the Maven
  path-picker lock. Chromium checks with simulated desktop commands cover the direct Maven form, JDK
  headings and actions, and wrapping for long paths and managed-tool buttons in Chinese and English.
  Isolated Linux desktop inspection covers the Maven form and Java headings at normal and minimum
  window widths. Managed downloads and native path selection remain unverified.
- The isolated Linux desktop also verified the compact database component header and keyboard
  operation of Installation notes in English and Simplified Chinese at 1,100 and 640 pixels.
- At those widths, the isolated Linux x64 app verified Maven's compact form, persistence of path,
  source and Wrapper changes after reopening Settings, and draft retention and reloading after an
  external edit. Automated tests cover batched edits, edits during a write, picker results and
  retries.

### System-wide and project Maven configuration

**Settings → Development tools → Maven settings** opens the system-wide form directly. To switch
between system-wide and project configuration, open **Maven configuration → Settings** in the run
panel. Both forms configure local/managed Maven, Maven home, `settings.xml`, the local repository
and preference for the project's Wrapper.

To install the managed version, check the version and size under **Maven source** and choose
**Download and use**. You can cancel and resume the download. For offline installation, use
**Download manually** to get the matching ZIP, then select it with **Offline install**.

After verification and installation, the form selects **Managed Maven** and shows its read-only
home. If Maven is already installed, select it directly in **Maven source**. Switching back to
**Local Maven** restores the previous local path. A canceled or failed installation leaves the
source unchanged.

The settings file, repository and Wrapper preference stay in place. If you prefer the project's
Wrapper, it still takes precedence when present. Java code navigation uses the selected Maven
installation's global settings when available.

Choose opens a native folder picker for Maven home and the local repository, or an XML file picker
for `settings.xml`. Canceling retains the previous value.

In Settings, the compact Maven form saves changes automatically after a short pause. Select values,
type paths, or choose them with the picker. The status below the fields shows whether the save has
finished. The Maven form in the run panel applies its changes with **Save**.

A save failure keeps your input in the form. Use **Retry save** to repeat a failed write. If the
file was changed elsewhere, use **Reload** to replace the draft with the current saved values.

- Projects inherit the system-wide configuration by default. First choosing Project configuration
  copies the current defaults; saved project overrides remain independent from later global edits.
- Inherit system-wide configuration retains the saved override for later reuse. Worktree roots have
  separate configuration. No POM, system environment variable or existing `settings.xml` is
  rewritten.
- A blank settings path uses Maven's defaults; a blank repository uses the chosen settings file or
  Maven's default. An explicit repository is passed as `maven.repo.local`. Configuration writes use
  revision checks and atomic replacement; Reload recovers from another window's update. The combined
  configuration is limited to 2 MiB; a rejected save retains the previous readable file.
- Changes apply to the next build/run. Existing processes continue with their original environment.
- Saving one scope retains unsaved edits in the other scope. Maven saves prevent closing the
  settings panel or changing its category until the write finishes.

The runner supports Maven 3 and launches its Classworlds entry point directly with the selected JDK.
It reads `.mvn/jvm.config`, Maven's `.mvn/maven.config` and `MAVEN_OPTS`; it does not execute custom
`mvnw` or `mavenrc` scripts. Wrapper mode follows `distributionUrl` in
`.mvn/wrapper/maven-wrapper.properties`, accepts HTTPS ZIP distributions and verifies
`distributionSha256Sum` when provided. Initial Wrapper use requires network access; downloaded
distributions are cached separately. Wrapper configuration and discovery never trigger a download
before the user starts a build/run.

#### Validation

Linux tests with simulated desktop commands cover cancellation, resumption, failed verification,
global autosave, project-only saves and restoring the local path. Chromium checks covered both
languages at 640 and 1,100 pixels. The Rust installer verified and extracted the Maven 3.10.0 ZIP
from Maven Central through the cache and offline import paths. The installed Maven reported its
version with JDK 21. The settings flow still needs native Windows and macOS checks.

### Optional JDK and Maven tools

**Settings → Development tools → Java development tools**, also available through Manage tools in
the run panel, downloads or imports only selected components. A full JDK needs both `java` and
`javac`; the database JRE cannot compile projects. Choose a local JDK home or use detection through
`JAVA_HOME`, `PATH` and platform installation directories. Selecting a macOS `.jdk` bundle resolves
its `Contents/Home` directory before JDK validation.

Detected JDKs lists full local installation paths separately from optional managed downloads. The
**Detect local JDKs** and **Add local JDK** buttons are in that section's heading. Each optional
managed tool has its own install, offline install and manual download buttons, which wrap in narrow
windows. The run panel also shows the selected or detected JDK home. Detect local JDKs updates
detection without installing tools. Repeated detection sources for the same JDK home appear only
once.

Choose **Add local JDK**, enter its home or use **Choose JDK home**, then choose **Add**.
Registration validates a complete JDK 8/11/17/21 and saves its canonical path across restarts.
Invalid paths keep the form open with an error. The run panel's JDK selector lists manually added
installations by version and path, including multiple installations of the same version.

**Remove record** removes only the saved reference; it preserves JDK files and project overrides. An
installation still found automatically remains listed. Missing or invalid registered homes stay
visible as unavailable and can be removed; they cannot be selected as a detected runtime. Up to 64
manual records are stored separately from Maven/project configuration, preserving existing draft
revision checks. Invalid saved records are reported without overwriting the file.

Local paths in the run header, working-directory footer, project/Worktree tooltips and Java/Maven
fields display without the Windows `\\?\` prefix. UNC paths retain their `\\server\share` form;
filesystem operations and project identity retain their original path values.

Windows x64 and macOS Intel/Apple Silicon have pinned JDK 8/11/17/21 and Maven components. Temurin
is used except for native Apple Silicon Java 8, which uses Zulu. Archive versions, exact byte sizes
and SHA-256 live in `components/java/catalog.json`; installed archives retain their licenses and
notices. The main installer contains none of these tool archives or project dependencies.

Downloads show progress, retain interrupted prefixes and allow bounded retries, cancellation, manual
download and verified offline installation. Verified downloads remain cached after installation
failure or cancellation. Large-file copying and verification run on background workers. Extraction
bounds paths, file count and expanded size; only internal archive links may be materialized for
development tools. Installation uses versioned directories and does not change system Java or Maven.
Main application builds still need no JDK. Maintainers refresh the catalog with
`node scripts/java-components.mjs` using curl and vendor metadata; the helper checks Maven against
Apache's SHA-512 before recording SHA-256.

### Task lifetime and validation

Each project root runs one Java task at a time. Stop requests interruption; Force stop terminates
its process tree. Rerun checks the launch settings before stopping the previous task and waiting for
it to exit. Process state and exit code are shown independently of whether a web service is ready.

Stop lets the process finish its interruption cleanup and preserves its final logs. Later steps in
the same task do not start after interruption. Force stop remains available while cleanup is
pending.

Some Windows Java processes do not exit after the interruption request. Use Force stop before
rerunning when the process remains active; the action remains available after a failed Stop request.

Build and run logs retain the most recent 1 MiB of process output. Long lines wrap to the current
pane width without losing their endings when the panel is narrowed, expanded or reopened. Java
standard streams use UTF-8, including Spring Boot processes launched by Maven; application file
encoding remains configurable through JVM arguments. Output already discarded by an older host
cannot be reconstructed. Starting tasks requires a host with pipe-output support; an older host
reports the existing upgrade instruction while its running tasks remain accessible and stoppable.

Java, Python and frontend logs use the selected terminal palette. Common uncolored output gets
highlights for log levels, exceptions and HTTP or HTTPS addresses. Timestamps and Spring Boot
process and logger details are muted. Program-supplied ANSI colors and copied log text are
preserved, and the same highlighting applies to retained logs. Change the palette under **Settings →
Appearance** to update the colors while tasks keep running.

Task log replay shows the most recent retained text when the host snapshot ends in a blank screen
after a terminal resize. Reopening the panel or switching task history does not require new output
to reveal existing logs. Later text follows the log tail without jumping through padded blank rows;
manual scrolling cancels this automatic following. This adjusts the viewport only, preserving the
received bytes, acknowledgement order, session identity and running process. Ordinary interactive
terminals and alternate-screen applications retain their existing viewport behavior.

Quitting detaches from the host. Reopen the same project's Java panel to restore its task and
ordered terminal replay. Tasks stay separate from ordinary terminal discovery; the host retains a
bounded history of completed task output for its current lifetime. An older host without task
support is reported without stopping existing sessions.

- Windows native-host regression verifies that ordinary Stop keeps a task running throughout child
  cleanup, retains final stdout/stderr and prevents later task steps from starting. It also verifies
  Force stop during pending cleanup. Real Java and Python processes complete two-second shutdown
  handlers before exit. The Agent enablement, notification and database App regressions pass with
  valid run-summary IPC fixtures. The host suite passes 51 checks with three optional checks
  ignored; backend checks pass 144 with ten ignored. These checks do not establish macOS/Linux
  runtime acceptance.
- Windows JDK registration checks cover invalid paths, native-picker cancellation, concurrent
  detection, add/remove and saving a specific registered JDK in a run configuration. Backend checks
  cover persistent deduplication, removal without deleting JDK files, Maven-file preservation and
  rejection of damaged records. The isolated native Windows app (`sh.uterm.desktop.qa.java`)
  verifies the folder picker, visible invalid-directory errors, adding JDK 21, restoration after
  restart, selection by path and removal back to automatic detection. Four focused frontend tests
  and 136 backend tests pass, with nine optional backend checks ignored; TypeScript, localization,
  formatting, documentation and production/isolated desktop builds pass. macOS/Linux runtime
  acceptance and registering JDK 8/11/17 remain unverified.
- Windows log-theme validation reproduces transparent Java/Python log backgrounds in Clear Sky
  before the fix. The isolated native app (`sh.uterm.desktop.qa.runnavigation`) passes 28 live
  palette-switch checks using real JDK 21 JARs and Python 3.13.5 scripts: all six interface themes
  in both appearance modes, all eight built-in terminal palettes and two custom palettes are covered
  across the cases. Foreground and opaque background match the selected terminal palette; the log
  view, task IDs and generations remain attached. Screenshots verify readable Java and Python logs
  with light interfaces and dark terminal palettes, and with custom light palettes. Production and
  isolated desktop builds, formatting and documentation checks pass. Native macOS/Linux visual
  acceptance remains pending.
- Shared Java/Python project-navigation validation on Windows passes 22 focused frontend checks and
  144 backend checks with ten ignored. Coverage includes project and Worktree selection, save
  failure recovery, cancelled transitions, Windows path matching, language filtering, empty/error
  lists, keyboard focus and cross-workspace navigation. The isolated native app
  (`sh.uterm.desktop.qa.runnavigation`) runs two real JDK 21 JARs and two Python 3.13.5 scripts;
  configuration roots and task logs follow project changes, and list selection opens a project in
  another workspace. Screenshots verify Chinese dark and English light lists and a 680 px viewport;
  Escape restores icon focus. Formatting, localization, documentation, TypeScript, production build
  and isolated desktop compilation pass. Native macOS/Linux navigation acceptance remains pending.
- Windows run-indicator validation passes six focused frontend checks and 144 backend checks with
  ten ignored. Coverage includes global counts, per-root sidebar icons, build/history exclusion,
  root changes without count changes, retained failed snapshots and recovery. The isolated native
  app (`sh.uterm.desktop.qa.runnavigation`) runs three JDK 21 JAR tasks, including an actual Git
  Worktree, and two Python 3.13.5 scripts. It verifies colored 16 px sidebar icons in dark/light
  appearance, pinned projects, cross-workspace navigation, retained icons with panels closed and
  independent stops that restore only the matching folders. The native toolbar checks
  (`sh.uterm.desktop.qa.runicons`) also verify 17 px icons, app-restart recovery and independent
  stops back to gray. TypeScript, localization, formatting, documentation and production/isolated
  desktop builds pass. Native macOS/Linux sidebar-icon acceptance remains pending.
- Windows panel-height checks cover pointer previews, size limits, cancellation, keyboard bounds,
  double-click reset and Expand/Restore. The React task-terminal probe remains mounted during a
  committed drag and is not rerendered for pointer previews. An isolated native Windows app
  (`sh.uterm.desktop.qa.java`) verifies dragging from 380 to 550 px, restoring the same height after
  expansion, double-click reset and keyboard minimum/maximum heights. TypeScript, localization,
  formatting and production/isolated desktop builds pass. macOS/Linux pointer acceptance and
  resizing with a live Spring Boot task remain unverified.
- Windows task-log capture checks cover long stdout/stderr lines through narrow/wide reattachment,
  UTF-8 chunk boundaries, ANSI/newline retention, authenticated loopback capture, final-output drain
  before exit and force-stop disconnects without false read errors. Authentication also covers
  delayed token arrival after connecting; archive extraction covers link chains whose parent
  directories are absent and rejects targets outside the installation root. The isolated native app
  (`sh.uterm.desktop.qa.tasklogs`) runs Spring Boot 3.5.7 on JDK 21 through both an existing JAR and
  Maven 3.10.0 development startup. Both modes preserve 300-character messages and Chinese endings;
  JAR checks also cover pane-width changes, closing/reopening and HTTP readiness. The user's running
  service is left untouched. The host suite passes 48 checks with two optional checks ignored;
  backend checks pass 137 with nine optional checks ignored; 16 focused frontend checks pass.
  Production/isolated desktop builds, formatting, localization and documentation checks pass.
  macOS/Linux runtime and JDK 8/11/17 redirected-stream encoding remain unverified.
- Windows task-log viewport regressions cover blank-padded replay, short and one-row panes, fitting
  after replay, subsequent output, manual scrolling and alternate-screen preservation. An isolated
  native Tauri/WebView2 app (`sh.uterm.desktop.qa.taskreplay`) feeds 80 synthetic startup log lines
  followed by a cleared screen to the real TerminalView. The unadjusted buffer reproduces the blank
  viewport; the repaired view shows the latest retained lines after panel reopening and task
  switching, retains earlier context as new text arrives, and respects manual scrolling. Replay
  acknowledgements continue without fixture errors. This checks simulated frames, not a new live
  Spring Boot service; the user's running service was not stopped. macOS/Linux runtime acceptance
  for this viewport adjustment remains pending.
- Focused Windows checks cover literal arguments/environment variables, Maven scope isolation,
  retained overrides, save-conflict drafts, bounded POM parsing and root escapes. Native host
  integration covers task attachment identity, output retention, force stopping and separation from
  shell discovery, including Unicode, spaces, ampersands and percent signs.
- Windows automated validation passes: 32 focused frontend checks, 131 backend checks with nine
  optional checks ignored, and 42 host checks with two platform/optional checks ignored. Frontend
  coverage includes Java drafts, pending saves, stale task/tool responses, installation
  cancellation, file-tree lifecycle and guarded database/Redis/SSH/project transitions. Backend
  regressions cover configuration size rejection, verified-cache retention, native Maven arguments,
  JDK bundle paths, environment key casing and archive link bounds. Host checks cover generated-JAR
  selection after packaging, GUI-subsystem console attachment, duplicate-task rejection, stale Stop
  generations and live-task restart protection. Formatting, localization, production frontend build
  and isolated desktop build pass. The existing large-chunk warning remains.
- Main-class checks on Windows cover annotated and ordinary entry points, comments/literals, nested
  classes, source bounds, legacy configuration defaults, invalid names and Maven arguments. React
  checks cover unique/multiple candidates, manual drafts, module changes and saving. Isolated native
  QA (`sh.uterm.desktop.qa.java`) verifies automatic identification, candidate selection, manual
  input and restoration after reopening. Selecting a second Spring Boot entry starts that class and
  its HTTP endpoint returns the expected response. macOS/Linux runtime acceptance and nonstandard
  source layouts remain outside this native check.
- Windows path-selection regressions cover global/project scope, picker cancellation and failures,
  pending-operation protection, local JDK paths and clean drive/UNC display while preserving
  original IPC paths. The isolated native Java QA app verifies XML filtering, Chinese/space filename
  selection, folder-picker cancellation and detected JDK 21 at its actual local path.
- The isolated Windows native app (`sh.uterm.desktop.qa.java`) verifies the bottom/expanded panel,
  Maven global/project saves, narrow-window scrolling and task reattachment. A real Spring Boot
  3.5.7 fixture with Maven 3.10.0 and local JDK 21 packages successfully and serves HTTP through
  development and JAR launches. HTTP checks confirm Spring profiles and literal Chinese, ampersand
  and percent-sign arguments/environment values; JAR checks also confirm JVM properties and that
  temporary environment values are absent after reopening the panel. Managed Maven download,
  checksum verification, installation and development launch also pass in the isolated app. The
  service survives application exit; authenticated host reattachment preserves its task generation,
  and force stopping releases the service port. An existing JAR also serves HTTP with nonexistent
  Maven home and settings paths, preserving its Spring profile, literal arguments and JVM property.
- The unsigned Windows x64 Java QA NSIS installer measurement is 9,419,233 bytes (9.42 MB, 8.98
  MiB), excluding optional tools and Maven dependencies. macOS runtime acceptance, Java 8/11/17
  execution, Wrapper downloads and full multi-module Spring Boot service acceptance remain pending.
  Gradle, Java language services, breakpoint debugging and remote deployment are outside this panel.

## Python projects and logs

### Configure and run a project

Open a local project or Worktree, then click **Run project** in the bottom bar and choose Python.
The bottom panel displays live logs. Choose **Configure** to edit the run settings. Switching panels
preserves the draft. Closing the panel saves its configuration and leaves the task running.

The toolbar's Python icon is blue/yellow while any managed Python project or Worktree has a live
script, module, FastAPI, Flask or Django task. It stays colored across project and panel changes,
and returns to gray after the last Python task exits. Its tooltip gives the global running project
count; this indicates process lifetime rather than web-service readiness.

Python keeps separate panel state for each project or Worktree. Right-click the Python icon to
select a live task and open its configuration and logs; see
[Build and run a project](#build-and-run-a-project).

1. Select an existing Python 3 executable. Detection lists project `.venv` and `venv` environments
   before executables on PATH; a saved selection is retained. Enter a path or use the file picker
   for another environment. Virtual environments run directly without an activation script.
2. Select Python script, Python module, FastAPI, Flask or Django. Choose a project-relative script,
   a module such as `package.main`, or an application entry such as `app.main:app`. Flask also
   accepts a factory such as `app:create_app()`.
3. Set the working directory. Web presets expose an IP address, port and Auto reload. Defaults are
   `127.0.0.1:8000`, or port `5000` for Flask; reload and Flask's interactive debugger start
   disabled.
4. Choose **Run**. The panel shows the process state, exit code and live stdout/stderr, including
   exception tracebacks. A web task offers its configured service URL; it is not a readiness check.

Detection reads Python sources without importing the project. It suggests simple top-level
`FastAPI(...)` / `Flask(...)` assignments and `manage.py`, and leaves ambiguous entries for explicit
selection. It skips virtual environments, generated directories and symlinks. Scanning is bounded to
2,000 entries, six directory levels, 128 KiB per source file, 2 MiB total source and approximately
100 candidates. Aliases, multiline declarations and nonstandard layouts may need a manual entry.

**Advanced settings** provides literal application arguments and temporary environment variables.
Arguments respect quoting without shell expansion. Environment variables are not saved; UTF-8 and
unbuffered Python output are enforced for readable live logs. Missing interpreters or framework
packages produce visible errors. Prepare Python and dependencies outside the panel: uBench does not
download Python, create environments or install packages, and includes none of them in its
installer.

**Save configuration** appears as a compact button below the advanced fields, aligned to the right.

### Configuration, logs and task lifetime

Each project root, including each Worktree, saves one run configuration in uBench's application
data. Atomic saves check revisions. A failed or conflicting save retains the draft and existing
file; **Check again** refreshes detection without replacing edits or accepting a newer revision. Use
**Reload saved configuration** explicitly after a conflict. Saves and task preparation block panel
switching and repeated actions. SSH, Redis and database views retain the hidden local draft.

The log view is read-only, uses the terminal palette's foreground and background, and supports
search, copying retained plain text and Auto follow. Scrolling up pauses following; checking Auto
follow resumes it. Its checkbox stays beside the label in both Java and Python logs; clicking the
label also toggles following. Task history remains available after exit, with the most recent 1 MiB
per task and up to 32 completed tasks across the host. History is bounded and lives only for the
host's lifetime; it is not a permanent log archive or a file-log viewer.

Use an ordinary terminal for programs requiring interactive input or a Python REPL; the log panel
does not accept process input.

Each root allows one Python task at a time; Java and frontend tasks have separate limits. Different
roots run independently. **Stop** requests interruption, and **Force stop** terminates the process
tree, including reload workers. Some Windows processes remain alive after interruption; use Force
stop before running again.

Ordinary Stop allows interruption cleanup to finish and retains the process's final logs. The task
stays running during cleanup, and Force stop remains available.

**Run again** waits for the old task to exit before starting another. Quitting uBench detaches;
reopen the project's Python panel to reattach to the same task and replay its output. Ordinary
terminal discovery excludes these tasks.

Older hosts without task/pipe support report an upgrade error while existing sessions remain
running. Script and working-directory selection cannot escape the selected root; the interpreter may
be installed elsewhere.

#### Python control layout validation on Linux

- The isolated native app (`sh.uterm.desktop.qa.pythonlayout`) passes 16 layout combinations: script
  and FastAPI configuration forms, 1380 px and 800 px windows, English and Simplified Chinese, and
  dark and light appearance. Save configuration stays below the advanced fields, right-aligned and
  28 px high; its size remains compact when advanced settings are reopened. The log checkbox stays
  beside its label and vertically centered. Clicking the label, toggling with Space and scrolling up
  to pause following pass; saving still shows confirmation.
- A real Python script fixture supplies the logs; FastAPI is a configuration-form layout check. All
  25 focused Python-panel, argument, replay, renderer and resize tests pass, along with type
  checking, production and Linux desktop builds, formatting, localization and documentation checks.
  These checks cover the controls; macOS/Windows acceptance of this layout remains pending.
- Release preflight on Linux passes 343 frontend tests with ten skipped, 59 host tests with three
  ignored, and 150 backend tests with ten ignored. Production build, version consistency and the
  bilingual release-note checks pass.

#### Python validation on Windows

- Shared toolbar-indicator validation uses a real Java JAR and Python script in
  `sh.uterm.desktop.qa.runicons`. Dark/light 17 px rendering, global counts across project changes
  and closed panels, restoration after app restart and independent stopping back to gray pass.
  Focused frontend and backend summary checks also cover query failures without clearing the last
  confirmed state. This checks the toolbar; narrow-window and light-mode run-panel acceptance remain
  pending.
- Focused frontend checks cover literal arguments/environment values, unique and ambiguous entry
  defaults, immutable running-task URLs, failed saves, hidden drafts, pending actions and force-stop
  recovery. Backend checks cover all five command forms, source detection bounds, root containment,
  configuration conflicts and corrupt-file preservation.
- A real isolated Python 3.13.5 environment validates UTF-8 stdout/stderr, literal
  Chinese/space/shell characters, missing dependencies and nonzero exits. Host integration runs
  scripts, modules, FastAPI 0.162.0 with Uvicorn 0.54.0, Flask 3.1.3 and Django 6.1.2, checks HTTP
  responses, reconnects with the same generation, rejects stale stops and verifies that stopping
  reload trees releases ports.
- The isolated native Windows application (`sh.uterm.desktop.qa.python`) validates Chinese dark-mode
  configuration, FastAPI entry selection, an actual HTTP response, live logs, search, expanded
  layout, panel reopening and retained output after exit. After the QA application process ends,
  HTTP remains available and authenticated IPC reattaches the same generation and replays startup
  logs. Force stop releases the port; the isolated host is then shut down. No existing application
  or service is stopped.
- Python and Java panel regressions pass separately, alongside 29 argument, replay, log-copy,
  resize, lifecycle and internationalization checks. Python backend checks, the backend suite with
  four test threads, host tests, formatting, documentation, production build and desktop compilation
  pass. Desktop compilation uses an isolated Cargo target because the existing executable is in use.
- The full frontend suite passes 341 checks with 11 optional/platform checks skipped, including
  content-font, database-app and Git-worktree coverage. The build retains the existing large-chunk
  warning. Narrow-window and light-mode native acceptance remain pending.
- macOS/Linux runtime acceptance and final installer size remain unmeasured. Framework fixtures are
  local and do not connect to existing databases or external services.

## Java and Python code navigation

Open **Settings → Development tools → Code navigation** to install Eclipse JDT LS or Pyright. The
optional tools support verified downloads and offline archive import. JDT LS 1.61.0 requires a local
JDK 21 for the server. Pyright 1.1.414 uses local Node.js and the project's Python interpreter.

Open a local Java or Python file. If a tool is missing, choose **Go to installation** in the editor.
When the tool is installed, check the directory in the notice and choose **Trust project and
enable** only if you trust its interpreter and build configuration. The notice leaves the editor
available. **Not now** dismisses it. Press F12 to return to the choice.

By default, opening a supported file in a trusted project starts its language service automatically.
uBench remembers trust on this device for Java and Python in that directory, including after a
restart. Other Worktrees have separate permissions. A language-specific approval covers only that
language.

Under **Settings → Development tools → Code navigation**, use **Manage trusted projects** to revoke
trust and stop navigation for a project. Press F12 to grant permission again. Turn off **Start code
navigation automatically** for manual startup. F12 and **More actions** still work. Turning off
**Start automatically only in trusted projects** allows other local projects to run interpreters or
Maven plugins after you confirm the warning. Explicit revocations still apply.

Java imports a Maven root with `pom.xml` and its modules. Import uses the configured project JDK,
Maven user settings, local repository and offline option. Maven may need to resolve project
dependencies and build plugins to import the classpath. Eclipse indexing metadata is stored in the
app cache. Python uses the interpreter selected in **Python run** or the project's `.venv` or
`venv`.

| Action               | In the editor                                                          |
| -------------------- | ---------------------------------------------------------------------- |
| Go to definition     | Ctrl-click on Windows, Command-click on macOS, F12 or the context menu |
| Go to implementation | Ctrl+F12 or Command+F12 in Java, or the context menu                   |
| Find usages          | Shift+F12 or the context menu                                          |
| Walk jump history    | Back and Forward under **More actions**                                |

One definition or implementation opens directly. Multiple targets are grouped by file with line and
column positions. Navigation uses current editor text, including unsaved changes, and follows the
editor's save and conflict flow when opening a different file. Queries include the last keystroke
even in large files. Editing the source while a query is pending prevents a jump to an outdated
result.

**Find usages** opens a panel below the editor. Filter by **All**, **Project**, or **Dependencies**.
The panel groups matches by file and shows the line, column and highlighted code snippet. Hover over
a file name for the full path. Dependency groups include the archive or directory location. Expand a
dependency file to load any missing snippets from available source.

Click a match to jump in the editor and keep the list open. With a match focused, use the up and
down arrows to move through results and Enter to jump. Drag the top edge to resize the panel, or use
the header controls to collapse or close it. After switching to Git history or a run panel, select
**Show usages** in the left rail to return to the same list.

Maven and JDK sources open in read-only dependency tabs. Python dependency tabs show available
source or a type stub from the selected interpreter. Missing Java source archives show a message.
Python runtime-generated symbols depend on static types and available stubs. Navigation applies to
the current local editor. Gradle, SSH files, historical Git diffs, Java decompilation and
refactoring are outside this feature.

Choose **More actions → Reindex** to rebuild the current project's index. Changing the saved Maven
or Python run configuration or changing branches from uBench resets the language session. In manual
mode, the next query starts it again. If startup fails, correct the reported issue and choose
**Retry**.

### Validation and limits

- Linux desktop checks with Pyright cover trusting a project, jumping with F12 before and after
  restarting the app, opening settings for a missing Java service and revoking trust. Component
  tests cover language-specific permissions, manual startup, switching projects during startup and
  discarding late results after revocation.

- A Linux component test with a simulated language service checks immediate definition and usage
  requests after consecutive edits in a large file and ignores a late definition after another edit.

- Isolated Linux Tauri checks with the real JDT LS and Pyright archives cover component
  verification, Maven multi-module definitions, implementations and references, a custom offline
  Maven repository and read-only dependency and JDK sources. A Spring annotation opens its source.
  The tested Lombok-generated getter has no definition target with the default JDT LS setup.

- The Python fixture covers virtual environment source, references and an unsaved target buffer at a
  Unicode position. Two linked Git Worktrees resolve their own versions of a file. Desktop checks
  cover opt-in, F12, Ctrl-click, Find usages from the context menu, result selection and jump
  history.

- The isolated Linux desktop exercises the bottom panel with Pyright and JDT LS. It checks Unicode
  highlights, keyboard selection, repeated jumps, resizing, collapsing and restoring results after
  switching to Git history or a run panel. The Maven fixture groups two references from one JAR and
  opens the corresponding read-only source. Automated checks cover draft synchronization, UTF-16
  snippet offsets and keeping results across file jumps. Native Windows and macOS validation remains
  pending.

## Agents and settings

### Enabling Agents

Settings → Agent and the standalone Agent panel place an Enable switch after each program’s
availability status. Agents start disabled until explicitly enabled; the choice is saved across
restarts.

- Only enabled, detected Agents appear in project/Worktree creation buttons, the Add menu and the
  default chat Agent selector. Missing programs cannot be enabled; a previously enabled program that
  becomes unavailable can still be disabled.

- New chat uses the preferred Agent when enabled and available, otherwise the first enabled,
  available Agent; without one, the action is disabled. Turning an Agent off hides its creation
  entries without closing existing sessions or removing its program, configuration or Hooks.

- Saving failures remain visible and preserve the previous selection.

### Finding and configuring Agents

Settings → Agent and the standalone Agent panel provide a compact list with enable switches. Search
by name, ID or program command, or filter to available or enabled Agents. Select an Agent to see its
availability, program and applicable installation, configuration and Hooks actions in the detail
area. Use Add agent to configure a custom program.

Wide panels place the list and details side by side with separate scrolling. Narrow panels stack
them vertically. Search and filters affect this view only; they do not change which Agents are
enabled or close existing sessions.

#### Layout checks and limits

- Nineteen focused interface checks pass, including search, empty results, filter and switch
  interaction, custom Agents, installation confirmation/errors and Hooks targets in both languages.
  The complete frontend/build-helper suite passes 284 tests with ten optional/platform checks
  skipped. Formatting, localization, TypeScript/production build and an isolated macOS desktop build
  pass.

- Native macOS QA (`sh.uterm.desktop.qa.agentlayout`) uses the real Agent settings with mock
  availability and temporary preferences. Visual inspection covers wide and narrow containers,
  Chinese/dark and English/light views, search and the configuration form. Native dropdown
  selection, a complete keyboard-only flow, actual installation/Hook changes and Windows/Linux
  runtime acceptance remain unverified. The installed application was not replaced or restarted.

### Usage and quota refresh

In Settings → Agent, select Claude, Codex, Kimi or Grok to view local seven-day token totals and
available provider quota windows under the configuration buttons. Custom Agents that use one of
these CLI executables show that CLI’s shared usage data.

- Selecting a supported Agent refreshes its usage. The panel retains the latest result for each
  provider while you browse the Agent list. For Claude on macOS, select **Read usage using
  Keychain** to allow access to Keychain credentials.

- Set the shared refresh interval under **Usage** to a whole number between 10 and 3600 seconds. The
  default is 60 seconds, and the value is saved across restarts.

- For an active supported Agent session, the workspace title bar queries immediately and then at
  that interval, without overlapping a still-running request. Clicking the remaining percentage
  opens every valid quota window with its remaining percentage, progress and reset time; clicking
  outside or pressing Escape closes the details.

- A failed or credential-less quota query hides the title-bar indicator until a later refresh
  succeeds.

#### Validation and limits

- Tests cover provider selection, custom Agents, and the shared refresh interval. Browser checks use
  simulated desktop responses and cover usage placement and the Keychain button. Authenticated
  provider queries and native interaction remain unverified.

### Token logs and incomplete UTF-8 records

Local token logs are read as bounded byte records. When reading a large file tail, the incomplete
first record is discarded before UTF-8 decoding.

Records containing invalid UTF-8, including unfinished characters in logs being written, are skipped
and the totals show a partial-record notice; valid records and provider quota requests can still be
processed. Real filesystem read errors remain visible.

The seven-day filter, 8 MiB per-file limit, 64 MiB total budget, five-second scan limit and
deduplication rules remain in effect.

#### UTF-8 usage checks on Windows

- UTF-8 usage validation on Windows: all 84 backend checks pass (six optional/resource checks
  ignored), together with 18 focused usage and bilingual interface checks. Regression fixtures cover
  a fully valid UTF-8 file whose 8 MiB tail starts inside a Chinese character, invalid bytes between
  valid records and incomplete final characters for Claude, Codex, Kimi and Grok.

- Interface checks retain token totals and quota windows alongside the partial-record notice in both
  languages. Changed-source formatting, localization, documentation, TypeScript/production and the
  isolated Windows desktop build (`sh.uterm.desktop.qa.usageutf8`) pass.

- The production build retains its large-chunk warning. Authenticated provider queries and
  macOS/Linux runtime acceptance of these paths remain unverified.

#### Agent-enablement checks

- Agent enablement validation: all 145 frontend/build-helper tests, 39 backend tests, local-session
  service tests, locked dependency installation, formatting, localization, documentation checks,
  TypeScript/production build and the isolated macOS desktop build pass. Settings and component
  tests cover explicit defaults, invalid saved values, built-in/custom Agents, immediate entry
  updates, default-chat fallback, existing-session retention, persistence, bilingual labels and
  storage failures.

- The isolated macOS QA app (`sh.uterm.desktop.qa.agentenable`) verifies switch alignment after
  availability, the unavailable-program disabled state, shared settings/Agent-panel state, and Codex
  disappearing from and returning to the Add menu when toggled. Native restart persistence, keyboard
  interaction and Windows runtime acceptance remain pending.

### Kimi executable discovery

Kimi detection and Agent launch search `~/.kimi-code/bin` after inherited PATH entries, alongside
the existing default installation directories. This lets macOS apps launched with a minimal GUI PATH
find Kimi without depending on a terminal startup environment.

Explicit program paths and PATH precedence are preserved. Custom installation locations still need a
configured absolute executable path.

#### Validation and limits

- An isolated subprocess regression test with an empty PATH verifies detection and the launch PATH;
  another verifies PATH precedence. Local-service tests, 39 backend tests and the desktop/production
  build pass on macOS.

- The installed application has not been replaced, and authenticated Kimi sessions and Windows
  runtime behavior remain unverified.

### Agent brand icons

Kimi, OpenCode, Grok, Hermes, Pi, MiniMax, Qwen Code, Copilot CLI, iFlow CLI and TRAE CLI use their
brand icons in Agent settings, sidebar creation/session controls and session tabs. Hermes, MiniMax,
Qwen Code, Copilot CLI and TRAE CLI use Lobe Icons' original brand paths; Pi uses its official SVG
geometry, and iFlow uses the official CLI site's favicon. Sources and applicable rights are retained
in `NOTICE`.

Vector marks inherit the interface color in dark and light themes; iFlow retains its original image
colors. All assets ship locally and need no network request. Unknown agents retain the terminal
icon.

#### Brand-icon checks on Windows

- Windows validation passes 17 focused frontend checks, changed-source/test formatting and
  TypeScript/production build. Icon checks cover the bundled paths, original iFlow image, distinct
  marks and safe fallback for unknown identifiers.

- The isolated native Tauri/WebView2 fixture (`sh.uterm.desktop.qa.agenthooksicons`) renders the
  real Agent settings with temporary availability data. Visual inspection confirms all six
  additional marks and Hook controls in Chinese/dark and English/light views. It does not launch
  providers or restart the installed app; macOS/Linux visual acceptance remains pending. The tests
  retain Vite WebSocket-port/React act warnings and production builds retain the large-chunk
  warning.

### Agent installation

Settings → Agent and the standalone Agent panel include Claude, Codex, Gemini, OpenCode, Kimi, Grok,
Hermes, Pi, MiniMax, Qwen Code, Copilot CLI, iFlow CLI and TRAE CLI. Each uses the existing
project/chat launch flow and starts disabled.

1. For a missing program, select Install program, then confirm installation or open the official
   installation guide.
2. After installation, select Check again. Configure a custom executable path when needed.
3. Turn on Enable, then create a session from a project/Worktree row or the Add menu.

| Agent                                                                                                        | Default command | Installation entry                     |
| ------------------------------------------------------------------------------------------------------------ | --------------- | -------------------------------------- |
| [Hermes](https://hermes-agent.nousresearch.com/docs/getting-started/installation/)                           | `hermes`        | Official installer script              |
| [Pi](https://pi.dev/)                                                                                        | `pi`            | npm: `@earendil-works/pi-coding-agent` |
| [MiniMax](https://agent.minimax.io/docs/cli/quick-start)                                                     | `mcode`         | npm: `@minimax-ai/code`                |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/)                                    | `qwen`          | npm: `@qwen-code/qwen-code`            |
| [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) | `copilot`       | npm: `@github/copilot`                 |
| [iFlow CLI](https://docs.iflow.cn/cli/quickstart/)                                                           | `iflow`         | npm: `@iflow-ai/iflow-cli`             |
| [TRAE CLI](https://docs.trae.cn/cli_get-started-with-trae-cli-2)                                             | `traecli`       | Official TRAE CLI 2.0 installer script |

- OpenCode, Claude, Codex, Gemini, Pi, MiniMax, Qwen Code, Copilot CLI and iFlow CLI support
  confirmed global npm installation. Node.js/npm, a version supported by the CLI and network access
  are required; installation does not elevate privileges. Only fixed package identifiers are
  accepted; installation runs off the UI thread, concurrent installs are rejected, and errors remain
  visible.

- Completion refreshes program detection; custom npm prefixes may require configuring the executable
  path or restarting uBench. Kimi links to official installation instructions; Grok and custom
  executables require publisher-directed manual installation and path configuration.

- Detection preserves inherited PATH precedence. Default search paths include `~/.local/bin`,
  `~/.opencode/bin`, `~/.kimi-code/bin`, `~/.pi/agent/bin` and `~/.minimax-code/bin`. Windows also
  searches `%APPDATA%\npm`, `%LOCALAPPDATA%\hermes\bin`, `%USERPROFILE%\.minimax-code` and
  `%LOCALAPPDATA%\Programs\TraeCLI\bin`.

- Hermes downloads its official platform script and runs it without interactive setup, browser or
  computer-use installation. The download is limited to 1 MiB; execution is limited to ten minutes
  and 10 MiB of output. It does not elevate privileges or bypass PowerShell execution policy.
  MiniMax's npm installation includes optional dependencies and permits its SQLite install scripts.

- Complete provider login and model configuration in the CLI itself. Hermes, Pi, MiniMax, Qwen Code,
  Copilot CLI, iFlow CLI and TRAE CLI do not provide uBench usage integration. The iFlow project has
  announced service shutdown; retaining its installer and Hooks does not guarantee that its hosted
  services are available.

#### Validation and limits

- Bilingual component tests cover confirmation, failure/retry, refresh, official installation links,
  enablement and the MiniMax `mcode` configuration default. Backend tests cover the package
  allowlist. Windows local-service fixtures verify all seven additional command mappings, default
  installation directories, inherited PATH precedence, launch command construction and custom
  program overrides.

- Windows validation passes 278 frontend/build-helper checks (11 optional/platform checks skipped),
  111 backend checks (nine ignored) and 38 local-service checks (two ignored). Tests cover custom
  identifier isolation, literal installer paths, MiniMax dependency flags, Hook reinstall/removal
  without unnecessary files or backups, retained user entries, malformed JSON, configuration
  conflicts and Pi's settled completion and closed reporter input. Formatting of the changed
  source/tests and Rust files, documentation, TypeScript/production and the isolated desktop build
  (`sh.uterm.desktop.qa.traebuild`) pass.

- Localization passes. These automated checks do not establish live provider, database or SSH
  acceptance.

- An isolated native Tauri/WebView2 fixture (`sh.uterm.desktop.qa.additionalagents`) renders the
  real Agent settings with temporary availability and settings data. Visual inspection confirms the
  six names, availability and switch alignment in the Chinese dark interface, English label
  switching and the MiniMax `mcode` field. The fixture does not launch provider CLIs or replace the
  installed app.

- Actual package downloads, authenticated Agent sessions and macOS/Linux runtime acceptance remain
  unverified.

### TRAE CLI

Open Settings → Agent → TRAE CLI, install the program, then enable it to create project, Worktree or
standalone chat sessions. The default command is `traecli`; Configure accepts an absolute program
path and a JSON array of arguments for custom installations. A `trae` editor launcher does not count
as the CLI.

Installation downloads the official TRAE CLI 2.0 platform script and runs it in the background with
unattended confirmation. The script download is limited to 1 MiB; execution is limited to ten
minutes and 10 MiB of output. PowerShell execution policy and installation errors remain visible.
Sign in and complete any first-run sandbox setup inside the CLI using an account with the required
access.

TRAE CLI uses its bundled brand icon and generic terminal notifications when emitted by the CLI.
Automatic uBench Hooks, precise task-state events and usage/quota integration are unavailable.

#### Validation and limits

- Windows component fixtures verify bilingual installation confirmation, official guide links,
  program defaults, brand icons and enablement. Local-service fixtures verify `traecli` detection
  with an empty PATH, inherited PATH precedence, launch construction and custom program overrides.
  Backend checks verify official script URLs, unattended confirmation and literal script paths
  without Hermes-only arguments.

- All 17 focused frontend checks, 111 backend checks (nine ignored) and 38 local-service checks (two
  ignored) pass on Windows, together with formatting, localization, documentation,
  TypeScript/production and the isolated Windows desktop build. The full frontend/build-helper suite
  passes 278 checks with 11 optional/platform checks skipped.

- The isolated native Tauri/WebView2 fixture (`sh.uterm.desktop.qa.trae`) renders the real Agent
  settings with temporary availability and settings data. Visual inspection confirms the brand icon,
  availability, enable switch, `traecli` configuration and installation prompt in Chinese/dark and
  English/light views. The fixture does not install or launch TRAE or replace the installed app.

- Actual TRAE installation, authenticated model requests and macOS/Linux runtime acceptance remain
  unverified.

### Dismissing break reminders

Clicking blank space inside or outside a break reminder, or pressing Escape, does not dismiss it.
Use Keep working to close it manually, or wait ten seconds for automatic dismissal.

#### Validation and limits

- Component interaction and timer tests pass for these paths; native WebView interaction remains
  unverified.

### Break reminder settings layout

The break reminder switch and interval input share one row in General settings, without the
auto-dismiss helper text. Reminder timing and validation are unchanged.

#### Validation and limits

- A browser preview verifies the row alignment; bilingual component tests check both controls and
  removal of the helper text.

### Break reminder timing

Settings → General includes a Break reminder switch (off by default) and an interval of 1–1440 whole
minutes (default 60). Interval edits save on leaving the field.

- While the app runs, a non-blocking reminder appears without taking focus, closes automatically
  after ten seconds, and can be dismissed with Keep working. Dismissal restarts the interval;
  changing the interval or restarting the app also resets it.

- Disabling cancels pending reminders. Missed intervals during sleep are not queued, and the app
  does not force its window to the foreground.

#### Validation and limits

- Timer and settings regression tests cover automatic/manual dismissal, cleanup and invalid values;
  native timing and visual acceptance remain pending.

### Resetting interface settings

The global Reset interface and terminal settings action appears only in Settings → General. Other
settings categories do not repeat it, so its scope is distinct from category-specific controls.

Resetting keeps the existing backup and visible error behavior.

### Launch at login

Settings → General → Launch at login controls automatic startup after OS sign-in on Windows and
macOS. Login startup keeps the main window hidden and runs in the system tray (macOS menu bar);
click the tray icon to open it.

Right-click the tray icon and left-click **Launch at login** to turn it on or off. A check mark
means startup is enabled. This item and the General settings switch share the same system
registration; changes also update an open settings dialog. The menu follows the application's
language.

- Manual launches and session links still open the window, while repeated background launches leave
  an existing window hidden. For an existing startup entry, turn this setting off and on to apply
  background startup.

- Opening settings reads the system registration without enabling it. Changes apply immediately;
  failures remain visible and can be retried. A failed tray-menu change restores the last confirmed
  check mark and shows an error dialog.

- Resetting interface settings does not change the OS registration. Development builds use a
  separate startup entry.

#### Validation and limits

- On Windows, all 22 focused taskbar, settings/localization and highlight-setting checks pass,
  including bilingual tray labels, enabling/disabling, failure recovery and updates to an open
  settings dialog from mocked tray events. TypeScript and the production frontend build pass. An
  isolated browser preview verifies the General settings layout.

- Windows backend checks pass with 107 tests passed and nine optional checks ignored. The isolated
  desktop build (`sh.uterm.desktop.qa.tray-autostart`), localization and documentation checks pass.
  Native startup and visual inspection confirm that background startup keeps the main window hidden
  and a subsequent manual launch shows the application without startup errors.

- Actual OS sign-in, visual tray-click acceptance and macOS acceptance remain pending.

### Agent definitions and activity

Agent definitions specify a program and argument list. Structured events and native terminal
reminders report activity; Hooks remain optional. Usage can combine local logs with provider
requests when enabled.

Custom identifiers keep their own configuration actions and do not inherit built-in installation
guides or defaults, including identifiers such as `constructor`.

Provider credentials and permissions determine availability. Terminal input and process I/O are
handled independently of UI rendering.

### Installing and removing Hooks

Settings → Agent → Install Hooks configures Claude, Codex, Gemini, Pi, MiniMax, Qwen Code, Copilot
CLI and iFlow CLI. Reinstalling keeps one uBench reporter per supported event, replacing recognized
entries from other release, development or QA installations even when their paths differ.

- Remove Hooks also removes these recognized entries for the selected Agent. Other tools' commands
  and settings, including commands in the same group, are preserved.

- Unchanged Hook configurations are not rewritten or backed up again. Removing absent Hooks does not
  create configuration files or extensions; unrelated empty Hook groups are preserved.

- Only literal standalone uBench reporter commands are managed; double-quoted command substitutions
  or variable expressions, custom wrappers and combined shell commands remain untouched.
  Configuration conflict checks and backups remain in effect, and changes apply to new Agent
  sessions.

| Agent       | Hook file or extension                      | Activity                                     |
| ----------- | ------------------------------------------- | -------------------------------------------- |
| Qwen Code   | `~/.qwen/settings.json`                     | Idle, working, permission waiting, completed |
| iFlow CLI   | `~/.iflow/settings.json`                    | Idle, working, notification, completed       |
| Copilot CLI | `~/.copilot/hooks/ubench-activity.json`     | Idle, working, completed                     |
| Pi          | `~/.pi/agent/extensions/ubench-activity.js` | Idle, working, settled completion            |
| MiniMax     | `~/.minimax/plugins/ubench-activity/`       | Idle, working, permission waiting, completed |

Copilot uses direct executable/argument entries. Pi runs its reporter off the UI thread, closes the
reporter's input and waits for `agent_settled`, so an intermediate `agent_end` does not report a
finished task. Pi requires a version that exposes this event; update older installations. Pi and
Copilot do not report a separate permission-waiting state.

Existing `uterm-activity` files and plugin directories are reused to avoid duplicate reports. For a
previously installed plugin, use its original name in the plugin list.

MiniMax uses a local compatible plugin. If it was manually disabled, enable `ubench-activity` in
`/plugins`. Custom directories honor `COPILOT_HOME`, `PI_CODING_AGENT_DIR`, `MINIMAX_DATA_DIR` and
`MAVIS_DATA_DIR`; set the MiniMax data directory to the active custom profile when applicable.
Existing hook-disable settings and unrelated plugins are preserved. Remove Hooks leaves Pi's
extension inactive and removes uBench commands from the JSON configurations, retaining backups.

Hermes provides a Hook setup guide instead of automatic uBench state integration. Its shared gateway
can serve multiple terminal clients without their individual uBench environment, so gateway hooks
cannot reliably identify a terminal session. Follow its official guide for manual hooks; enabling
them does not establish uBench session-state integration.

### Windows Hook commands

Windows Hooks explicitly invoke PowerShell with a literal executable path, so PowerShell and cmd.exe
runners support spaces, Chinese and shell metacharacters without treating the quoted path as an
expression. To configure reporting, select Install Hooks and open a new Agent session.

Other tools' Hooks remain independently configured and may need their own Windows commands.

### Notifications without Hooks

Enable Settings → Agent → Notify when tasks finish or need attention, then open a new Agent session.
The original interactive terminal interface is retained. Installing Hooks is optional.

| Agent                                                                                | Notification source                                                                                                                                                                |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex                                                                                | A dedicated authenticated loopback app-server and the original TUI connected through `--remote`; unsupported versions or invocation-specific configuration use terminal reminders. |
| OpenCode                                                                             | Authenticated loopback SSE when the CLI supports `--hostname` and `--port`. Other builds and custom server or attach arguments use terminal reminders.                             |
| Claude                                                                               | A terminal bell enabled for this launch with `--settings`; explicit later CLI settings retain precedence.                                                                          |
| Gemini, Kimi, Grok, Hermes, Pi, MiniMax, Qwen Code, Copilot CLI, iFlow CLI, TRAE CLI | Native terminal notifications or BEL when the CLI emits them. Availability and enablement depend on the CLI version and settings.                                                  |

- All thirteen built-in Agents, custom Agents and ordinary terminals share the OSC 9, OSC 777, basic
  OSC 99 and BEL reminder channel. A generic signal displays “Session has a new notification” with
  an amber indicator; it never establishes task completion or permission waiting. Viewing the
  session acknowledges the reminder. OSC title, clipboard, directory and progress controls do not
  trigger reminders.

- Generic reminders also appear in the tray task list with an amber attention indicator and their
  own label. Failure labels say “Task failed”, including failures while the Agent process remains
  running.

- Codex invocation-specific profiles, config/feature overrides, OSS selection, worktree creation and
  starting-directory overrides retain the original local launch with terminal reminders, so an
  independent server cannot silently change those settings. Configuration from `CODEX_HOME` remains
  available to the managed event server.

- OpenCode builds that omit the listener flags start with their original arguments. This preserves
  the CLI's default background service or a user-selected server.

- Codex and OpenCode use structured status to distinguish work, completion, attention and failure.
  Codex excludes subagents and temporary helper threads and supports both paginated and legacy
  history. A cancelled Codex turn does not report success. OpenCode ignores child sessions and
  requires observed work before reporting completion; an error followed by idle is not completion.

- Native reminders may require a CLI setting: Gemini uses `general.enableNotifications`; Hermes
  offers `display.bell_on_complete`; Copilot uses `beep`. Other CLIs must emit a supported terminal
  notification or bell themselves. If no signal is emitted, only process exit can be detected;
  silence, CPU usage and displayed prose are not treated as completion. Process-exit notifications
  say “Session ended” on success or “Session exited with an error” on failure, independently of a
  turn completing while its process remains alive.

- Each event has its own ID, so consecutive completed turns can notify without an intervening
  working frame. Up to 128 recent events are retained per session. Replay and reattachment do not
  resend history, and acknowledging an older event does not clear a newer one. Bell bursts are
  combined, and structured events take precedence over terminal reminders and compatible Hooks.

- Event connections stay on authenticated loopback endpoints and retry after disconnection. Their
  errors appear separately from terminal connection errors and clear after recovery. Existing Hooks
  and user configuration files are preserved. Codex WebSocket app-server transport remains
  experimental upstream; unsupported API behavior is visible and retains terminal reminders.

- Starting an Agent's event service does not hold the session-list lock, so existing sessions remain
  available while a CLI probe or server startup is pending. New-session creation and safe host
  shutdown remain serialized.

- Existing host processes keep their current capabilities until safely replaced; existing sessions
  are not restarted automatically. Notifications require the application to remain running,
  including in the background. Reopening after quitting restores state without sending historical
  notifications. SSH and terminal-multiplexer forwarding remain dependent on those tools passing the
  escape sequences through.

#### No-Hook notification validation

Windows host regressions cover every built-in Agent's generic event path, split escape sequences,
non-notification controls, replay, independent event IDs and structured-event precedence. Frontend
regressions cover old-host frames, invalid event metadata, repeated completed turns, generic copy,
failure copy, native permissions and duplicate suppression.

- Windows serial host checks pass (38 checks); two installed-CLI checks run separately and pass.
  Serial backend checks pass (108 passed, nine opt-in checks ignored). Serial execution avoids
  process-startup and executable-cleanup timing failures in the QA environment.

- The complete frontend/build-helper suite passes (273 passed, 11 optional/platform checks skipped).
  Focused checks cover batched font adjustments, tray reminder labels, repository switching, legacy
  Codex turn ordering and retaining custom invocation settings. A slow-CLI regression verifies that
  host requests remain responsive during startup.

- Changed-source/test and Rust formatting, localization, documentation, TypeScript/production and
  Windows desktop checks pass. Vite's WebSocket-port and large-chunk warnings remain.

The installed Codex CLI 0.163.0 runs its real TUI against an isolated deterministic loopback model
fixture, with no Hooks or real provider credentials. Two successive turns produce distinct
authenticated completion events, and closing the session removes its temporary authentication file.
OpenCode CLI 1.18.32 runs its original TUI with authenticated SSE and rejects unauthenticated
requests; it makes no model request in this check. A loopback SSE fixture covers child-session
filtering, permissions, failures and completion.

Linux host tests cover OpenCode help with and without listener flags, including help written to
standard error, custom server modes and subcommands. An isolated Linux PTY run with OpenCode 1.19.6
also verifies authenticated SSE without model requests. macOS testing with the reported CLI build
remains pending.

An isolated native Tauri/WebView2 app (`sh.uterm.desktop.qa.nativeactivity`) renders the real
settings and indicators with fixture availability. Chinese/dark and English/light screenshots
confirm the six-pixel generic reminder indicator, labels and notification description without
horizontal overflow. A real native tray sync accepts the generic reminder with attention status; two
file-font increments and one diff-font increment persist independently before another render. The
installed app and active sessions are not restarted. Real-provider acceptance for all Agents,
installed notification delivery/branding and macOS/Linux runtime acceptance remain unverified.

### Agent state and notifications

The sidebar and Agent pane header display the same idle, working, needs-attention or completed
state, plus a distinct generic-reminder state. Unviewed completion highlights the sidebar icon until
acknowledged.

- Settings → Agent → Notify when tasks finish or need attention is off by default and requests
  permission through the native notification service when enabled. The switch and delivery checks
  use native permission results, so a stale WebView denial does not block enabling native
  notifications. A failed permission request or preference save leaves the switch unchanged and
  displays an error. Completion and attention notify when the app is unfocused or another session is
  selected; development builds, restored history and repeated identical states do not send
  notifications. Independent events from capable hosts are deduplicated by event ID rather than
  state, so successive completed turns can each notify.

- Pending permission results are ignored after a newer Agent state, session closure or view unmount;
  dispatch also rechecks the current notification setting, focus and selected session. Native
  dispatch failures remain visible.

#### Hook and notification automated checks

- Hook regressions cover idempotent installation, old/encoded paths, mixed groups, removal,
  unrelated commands, preservation of dynamic shell expressions, no-op file/backup protection and
  actual PowerShell/cmd execution with literal special-character paths.

- Notification and settings regressions pass. The App regression covers indicator states, unread
  acknowledgement, opt-in, focus, native permissions, replay, duplicate suppression, development
  builds and dispatch failures. Deferred permission checks verify cancellation after opting out,
  viewing/closing a session, receiving a newer state or unmounting, including delivery of only the
  latest pending state.

- Settings coverage includes a denied WebView cache with native permission granted, native
  permission requests, denial, query/save failures, pending requests, provider reload and disabling
  without requesting permission.

- Changed-source/test and Rust formatting, localization, documentation checks, TypeScript/production
  and the isolated Windows desktop build (`sh.uterm.desktop.qa.nativeactivity`) pass. Tests/builds
  retain the Vite WebSocket-port and large-chunk warnings.

- Permission and deferred-notification regressions use mocked native commands. Native acceptance of
  enabling and delivering notifications through the updated permission path in installed Windows
  builds, installed notification branding, authenticated providers and macOS/Linux acceptance remain
  unverified.

#### Hook and notification native checks

- An isolated native app (`sh.uterm.desktop.qa.agenthooks`, unoptimized with the production
  notification gate enabled) runs the installed Codex CLI 0.163.0 against a deterministic loopback
  model fixture. Real prompt/Stop Hooks update both working/completed indicators without Hook
  failures, and the completed sidebar icon glows.

- Executing the generated attention Hook with 64 KiB of stdin verifies yellow indicators;
  acknowledgement clears completion. Windows toast history confirms completion and attention
  messages.

- Repeated attention reports and reattachment do not resend notifications, and repeated installation
  retains one reporter per event. A combined CLI smoke test also preserves another tool's
  Windows-specific Hook overrides with its remote-session environment cleared.

- The unpackaged QA app uses the notification plugin's PowerShell identity; installed-app
  notification branding, authenticated provider runs and macOS/Linux runtime acceptance remain
  unverified. The user's active app and sessions are not restarted.

### Appearance and terminal preferences

Settings include appearance, color themes, fonts, terminal cursor and scrollback, keyboard
shortcuts, default shell and Agent. Theme import accepts supported color fields only.

The settings dialog opens at 960 × 720 pixels when space allows. Its default size is capped at 94%
of the app viewport width and 90% of its height. The settings sidebar pairs each category with an
icon and keeps its label on one line. Drag the lower-right handle to resize the dialog within the
app window. With the handle focused, use the arrow keys to resize or press Enter to restore the
default size.

App dialogs use compact titles, thin separators and the active interface theme. Search results and
previews keep most of the dialog space. Destructive file confirmations highlight the affected path
and the delete action.

**General** groups application, workspace and terminal options. **Appearance** groups interface
settings, terminal colors, and font and layout controls. SSH, Redis and database forms group
connection details and authentication, with network and security options in a separate section when
available. At narrow window widths, connection groups stack vertically.

Open **Settings → General** and find the **Terminal** group to change the cursor style, blinking,
scrollback limit, or copy on selection. Changes save automatically. Press Enter or leave the field
to apply a new scrollback limit.

On Windows, open **Add** at the top left and choose **PowerShell** or **Command Prompt** under
**Shell for new sessions**. The menu stays open so you can choose **New terminal** next. The
selection applies to new local sessions opened through the interface. To set the default for future
app launches, use **Settings → Workspace → Shell for new sessions**.

#### Validation

The settings integration test covers both languages, navigation icons, keyboard resizing and saving
the four terminal preferences. An isolated Linux x64 app verified the 960 × 720 default in a
1,150-pixel window, mouse resizing to both size limits and keyboard reset. In a 1,024-pixel window,
all database component rows were visible on opening Development Tools. In a 640-pixel Chinese/light
window, the navigation stayed on single lines and the content scrolled vertically. The same platform
verified that terminal preferences survive relaunch and can be restored to their defaults. macOS and
Windows layouts remain unverified.

A simulated Windows runtime verifies the Add menu, keyboard navigation and the shell recorded for
new terminals. The Linux desktop app verifies that the Add menu opens without the Windows options.
Launching the two shells on Windows remains unverified.

The isolated Linux WebKit app verified the compact settings and search headers, results with source
previews, and cancellation from the file deletion dialog with the file left intact. The SSH, Redis
and database dialogs were checked at desktop width and at 640 pixels, including initial field focus
and stacked groups. These layout checks used local fixtures.

### Terminal text selection and rendering

Visible terminal and Agent panes use GPU rendering when WebGL2 is available. Dragging to select text
updates the highlight without rebuilding the visible text nodes at every mouse movement. Copy
shortcuts and the optional Copy on selection setting retain their existing behavior.

Visible panes, including grouped panes, keep their GPU contexts. Up to three recently hidden panes
also retain their renderers for 15 seconds, allowing quick switches to reuse them. The oldest hidden
renderer is released when the idle cache is full; visible panes are never evicted by this cache.
Closing a view releases its renderer immediately. Session identity, scrollback and selection remain
intact when a renderer is released.

Hidden panes leave the page layout and disable their screen-reader text layer, pausing DOM rendering
and screen-reader row measurements. They continue consuming and acknowledging output. Showing them
restores rendering and the screen-reader layer without restarting sessions. Unchanged panes skip
React rendering when another session receives focus; callbacks still use current workspace state.
Workspace persistence and the resize/replay ordering remain unchanged.

Unsupported GPUs, initialization failures and context loss that cannot be restored fall back to DOM
rendering automatically. This fallback can still slow down when selecting dense output.

Live screen-reader announcements retain at most 8,192 UTF-16 code units, including the overflow
message. Older announcement text is discarded when applications redraw without line feeds. The
readable terminal rows, scrollback, selection and input remain intact.

#### Selection-rendering checks

- Windows renderer, accessibility, input, scrolling, replay/resize and workspace regressions pass
  (55 focused checks plus three React rendering checks). They cover idle limits/expiry, visible
  split-pane protection, GPU failure/context loss, no remounting, skipped unrelated panes and fresh
  callbacks after memoization. TypeScript, localization and production builds pass.

- An isolated native Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.switchperf`) uses the real
  TerminalWorkspace and TerminalView with four simulated session channels and ongoing output.
  Eighteen switches retain four initial attachments and create GPU renderers only for the three
  visited panes. Two visible split panes continue showing output; hidden panes have no accessibility
  layer, output acknowledgements continue and no fixture errors are reported. These checks use
  simulated frames and do not establish live Codex/OpenCode process performance.

- An isolated Windows Chrome comparison uses two real xterm instances, 800 simulated output lines
  each and 18 switches per strategy. Synchronous main-thread switch time has a median of 24.2 ms
  with immediate renderer disposal and 4.6 ms with the idle pool; GPU activations fall from 20 to
  two. This is a component comparison, not desktop end-to-end latency. Background-tab frame
  scheduling is excluded from the reported synchronous timing.

- On macOS, all 28 focused accessibility, renderer, input, scrolling and resize regressions pass.
  The full frontend suite passes (280 passed, ten optional/platform checks skipped), alongside
  repository formatting, localization, TypeScript, the production build and desktop compilation. The
  production build retains its large-chunk warning. Locked dependency installation, local-session
  service tests and backend tests pass; the backend suite has 114 passes and nine opt-in checks
  ignored.

- An isolated native Tauri/WebKit app (`sh.uterm.desktop.qa.terminalselection`) uses the real
  terminal view and 600 rows of colored Chinese/English fixture output. Across 120 selection
  updates, visible-screen node additions/removals fall from 424,257 with DOM rendering to zero with
  GPU rendering; the longest measured frame falls from 66 ms to 18 ms. These fixture measurements do
  not guarantee the same frame timings on other hardware or live workloads.

- Native mouse dragging shows multi-line selection highlights. Injected context loss returns to DOM
  rendering, retains selection and accepts more output; showing the pane again enables GPU
  rendering.

- An isolated macOS Tauri/WebKit fixture (`sh.uterm.desktop.qa.selectionfreeze`) exercises eight
  real terminal views, 300 simulated project entries and 180 frames of colored Chinese/English
  output and selection updates. Pausing hidden views reduces the measured 95th-percentile frame time
  from 233 ms to 20 ms and accessibility-row measurements from 10,416 to 126. These fixture timings
  are hardware/load dependent and do not establish live Agent acceptance.

- The same fixture verifies hidden-session replay and live output, with both frames acknowledged.
  Hiding/showing preserves selected text and coordinates, restores the visible screen-reader layer
  and keeps the start count at eight. Native mouse dragging and subsequent input remain responsive.

- The installed macOS app (0.1.37) reproduces the whole-window stall when the existing Codex session
  is scrolled and selected manually. During the confirmed stall, a three-second sample stays almost
  entirely in WebKit's `characterIndexForPoint` / `previousCandidate` text traversal and CPU usage
  approaches 100%; a window screenshot request also times out. This is separate from background
  rendering overhead.

- The accessibility regression covers repeated redraws without line feeds, Chinese/emoji boundaries,
  retained readable rows and selection, replacing the accessibility layer and observer disposal. An
  isolated native Tauri/WebKit fixture (`sh.uterm.desktop.qa.selectionhittest`) writes 8,000
  cursor-based redraws without line feeds through the real terminal. Announcements remain bounded at
  8,192 code units, retain the latest text and preserve all 43 readable row elements and the input
  textarea.

The announcement limit still needs acceptance in the installed app against the same live Codex
session; the running installation was not replaced or restarted. Clipboard shortcut routing remains
covered by automated tests; native clipboard, grouped-pane acceptance and Windows/Linux runtime
checks remain pending.

### Content font shortcuts and session headers

Use Ctrl+- to decrease or Ctrl++ to increase the font of the content shown in the middle workspace.
Ctrl+= also increases it; Ctrl+Shift+= produces Ctrl++ on common keyboards. macOS uses Command in
place of Ctrl. Settings → Shortcuts provides Decrease content font size and Increase content font
size; existing custom shortcuts keep priority over these defaults.

Terminal and Agent sessions share the terminal font setting. Text, HTML source and Markdown use the
file setting; an expanded Git diff in the middle workspace uses the Git diff setting. These three
sizes are independent, change by 1 px within 10–32 px and save immediately. Consecutive adjustments
retain each increment, including when different content types change before the next render. Images,
PDF and static HTML previews keep their existing sizing behavior. Dialogs and context menus retain
their own keyboard handling.

Session headers show the configured starting directory beside the session name, with the complete
path in its tooltip. This directory does not follow shell `cd` commands. Long paths truncate to keep
**A−**, the current pixel size and **A+** accessible. The buttons adjust the shared terminal font
setting and disable at its bounds; save failures appear in the session.

#### Windows checks and limits

- All 29 focused settings, path, viewer-header, content-font and file-menu tests pass. Coverage
  includes Ctrl and Command combinations, the shifted plus alias, custom-binding priority,
  independent saved sizes, menu targets and visible failures. TypeScript, localization,
  production/native QA builds and changed-file formatting checks pass; the production build retains
  its large-chunk warning.

- An isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.contentcontrols`) runs the real App,
  shell and temporary Git project. Native key input verifies all three font targets, terminal input
  suppression, terminal buttons and the upper bound, and retained CodeMirror instance/selection.
  Visual inspection covers session headers, file text and an expanded Git diff in Chinese/dark, plus
  the header and menu in English/light at 1000 × 700. Clipboard and reveal calls are mocked; no
  model requests are used. macOS/Linux runtime acceptance remains pending.

### Mouse wheel and trackpad scrolling

Terminal and Agent panes use small steps for slow mouse-wheel scrolling and accelerate consecutive
faster turns. A typical isolated notch moves about one history row; faster same-direction input
increases the multiplier up to six times.

- Pausing for more than 200 ms, reversing direction or changing the scrolling context resets
  acceleration and fractional carry. Fine trackpad pixels retain proportional distance and
  fractional accumulation without extra acceleration; larger pixel deltas and line-based events use
  wheel normalization, since browsers do not identify the physical device.

- Alt/Option adds its existing speed multiplier. Horizontal/Shift and Ctrl/Cmd gestures retain their
  existing handling.

- History moves immediately, bounded to four viewports per event; page-based events move by viewport
  height. Application scrolling keeps xterm's original mouse or cursor-key encoding, with at most 12
  steps (or the pane's row count when smaller) per event, combined into one input write.

- Applications decide how many rows each step moves; saved scrollback limits still apply.

#### Scrolling checks on Windows

- Scrolling validation on Windows: all 17 focused input/scroll regressions, changed-source/test
  formatting, localization/documentation checks and TypeScript/production build pass. A probe of
  1,000 discrete wheel events and ten page events records zero layout measurements; a fine pixel
  event still measures the rendered row height.

- Tests cover slow/fast pixel and line notches, bounded acceleration, pause/reversal/context resets,
  fractional trackpad input, modifiers, mouse protocols, disabled input and cleanup. An isolated
  native Tauri/WebView2 host (`sh.uterm.desktop.qa.terminalscroll`) runs seven scenarios with the
  real xterm renderer and injected wheel events: four 300 ms-spaced notches move four history rows,
  four 30 ms-spaced notches move 13, and eight 2 px events move one row.

- SGR/legacy binary mouse and alternate-screen cursor reports retain encoding and use one batched
  input write per event; disabled application input sends nothing. The fixture uses no real
  processes or Agent credentials and does not restart the installed application.

- Physical-wheel/trackpad feel, live Agent behavior and macOS/Linux runtime acceptance remain
  pending. The production build retains its large-chunk warning.

### File and Git diff font sizes

Settings → Appearance provides independent File font size and Git diff font size controls alongside
the existing font controls. Both default to 14 px and accept whole numbers from 10 to 32 px.

Choose **More actions** or click the size in the editor status bar for **A−**, the current pixel
size and **A+**. Each click changes the shared file font size by 1 px and saves it immediately. The
buttons disable at the size limits and are available for editable/read-only text, HTML source and
Markdown previews. Image, PDF and static HTML previews keep their own sizing controls or styles.

- Enter or leaving the field applies and saves the value; existing files and diffs update
  immediately, and the values persist across restarts. File font size covers editable/read-only text
  and Markdown previews, with headings and code scaling proportionally.

- Git diff font size covers working/staged changes, branch comparisons and commit history in
  unified, side-by-side and expanded views. Interface and terminal sizes remain independent; PDF
  zoom and HTML page styles retain their existing behavior.

- Older version-1 settings receive the defaults for missing fields; invalid values and save failures
  remain visible without replacing saved data. Reset interface and terminal settings resets both
  sizes.

- Font changes preserve the mounted editor, draft, selection and undo history and do not save or
  reload the file.

#### Font-size checks on Windows

- Windows validation: 21 content-font, settings and localization tests pass, including toolbar
  clicks, 10/32 px disabled states, immediate persistence, visible save failures and retry,
  old-setting defaults and independent font settings. The real CodeMirror regression retains its
  instance, unsaved text, selection and undo history, covers read-only text/Markdown switching and
  all Git diff modes with portal expansion, and confirms that font changes do not save files or
  reload diffs.

- Production build, TypeScript, localization, documentation and changed-file formatting checks pass.
  The production build retains its large-chunk warning.

- An isolated Windows Tauri/WebView2 fixture (`sh.uterm.desktop.qa.filefont`) runs the real file
  editor with sample documents and mocked desktop commands. Native clicks verify immediate sizing,
  retained drafts/selection, disabled limits, save failure/retry and persistence after reloading.
  Visual inspection covers Chinese/dark text at 20 px, English/light text at 32 px in a 640 px
  viewport and Markdown at 20 px. HTML source offers the buttons; static HTML and image previews
  hide them. No real file writes are used.

- The expanded unified Git diff was visually checked with the content shortcuts above; other Git
  diff layouts and macOS/Linux runtime acceptance remain pending.

### Automatic updates and confirmation

Settings → Software update → Automatic updates is off by default and persists across restarts. In
builds with online updates enabled, turning it on checks immediately and then hourly while running,
automatically downloads available updates, verifies their signature through the existing updater,
and prompts before installing and restarting.

- The confirmation dialog offers Install now and Cancel, with automatic installation after ten
  seconds without a response. Cancel or Escape stops the countdown and suppresses automatic
  installation of the same version for this run; manual installation remains available in Software
  update.

- Cancelling an installation leaves checks for newer versions enabled. You can still install the
  downloaded version manually. A newer version gets its own confirmation.

- Manual Install and restart uses the same confirmation. Closing settings does not dismiss the
  prompt.

- Disabling automatic updates cancels an automatic prompt. Turning it off stops future automatic
  steps; an already running download may finish.

- Unsaved files block installation through the existing editor guard. Failures are shown in Software
  update and stop automatic progression until a manual retry.

#### Validation and limits

- Hook tests cover opt-in behavior, automatic download, installation guards, restoration after
  failure, avoiding retry loops and manual retry; settings tests cover old-data defaults and
  validation. All 159 frontend/build-helper tests, formatting, localization, documentation checks
  and frontend/isolated macOS desktop builds pass.

- Native QA (`sh.uterm.desktop.qa.autoupdate`) verifies the switch layout and disabled state in a
  build without online updates. Actual signed download/install/restart and Windows runtime
  acceptance remain pending.

#### Update-confirmation checks

Linux component tests with simulated updates cover cancellation, repeated checks of the downloaded
version and discovery of a newer version. They do not run the native installer.

- Update confirmation validation: all 159 frontend/build-helper tests, formatting,
  documentation/localization checks, frontend production and isolated macOS desktop builds pass.
  Hook/component tests cover cancel-button focus, cancellation preventing timeout installation,
  ten-second installation, duplicate confirmation guards and unsaved-file protection.

- A browser preview of the real dialog component verifies the Chinese layout and Cancel button. The
  preview uses mock update callbacks; native signed-update confirmation, installation/restart and
  Windows runtime acceptance remain pending.

### Update progress and release notes

Settings → Software update checks for updates after startup. Progress, action buttons and error
messages appear before Release notes at the bottom.

Release notes render Markdown headings and lists with spacing and their own scrolling region, so
long notes do not push actions below them. HTML, images and interactive content are excluded.

Component regression checks verify headings/lists, excluded script elements and progress/install
controls preceding notes. All 159 frontend/build-helper tests and the frontend production build
pass; native signed-update notes and Windows runtime acceptance remain pending.

While an update downloads, and after its download has completed, its progress bar remains visible
with the downloaded size immediately beside it. A completed update additionally reports successful
signature verification before Install and restart is available.

The bilingual settings component regression test covers this completed-download layout;
signed-update runtime acceptance remains pending.

### Terminal clipboard shortcuts

In a focused Windows terminal, Ctrl+C copies selected terminal text; without a selection it remains
the terminal interrupt key. Ctrl+V and Ctrl+Shift+V paste clipboard text using the terminal's
bracketed-paste mode when enabled.

- Ctrl+Shift+C also copies selected text. macOS sends Cmd+C/Cmd+V through native copy/paste events
  to xterm, without requesting asynchronous browser clipboard access: pasting needs no extra WebKit
  “Paste” click and does not produce that API's `NotAllowedError` banner. Control keys remain
  available to terminal programs.

- Native paste retains bracketed-paste handling and disabled-input protection. Other clipboard and
  session failures remain visible; a pending asynchronous paste is discarded if its connection
  closes or changes.

#### Validation and limits

- Shortcut regression tests cover native macOS routing, selection states and Shift modifiers,
  alongside Windows copy/paste and Control passthrough; native acceptance is recorded below.

### Input-method punctuation

Terminal and Agent sessions let the input method transform punctuation before forwarding committed
punctuation through the normal terminal input queue. After pasting text, use Left/Right to move the
terminal cursor and continue typing Chinese at that position without resending old text.

Before new typing or composition starts, the hidden input field's caret is aligned with the end of
its committed value, independently of the terminal cursor. Its value, active composition, paste,
navigation and Control/Alt/Meta shortcuts are preserved, and disabled input is respected.

#### Validation and limits

- Ten focused tests cover Chinese and ASCII punctuation, composition boundaries, cancellation,
  disabled input and listener cleanup, including real xterm composition and key-229 input after
  caret movement. The frontend/build-helper suite passes 283 tests with ten optional/platform checks
  skipped. Formatting, localization, TypeScript/production build and an isolated macOS desktop build
  pass.

- Native macOS QA (`sh.uterm.desktop.qa.imeediting`) uses the real Terminal view with a mock input
  receiver. Injected composition verifies Chinese insertion after paste and Left; native paste,
  Left/Right and trusted input-method commits, including Chinese text, send only the new committed
  text at the requested position. Acceptance in the user's live Agent session and Windows/Linux
  runtime acceptance remain pending. The installed application was not replaced or restarted.

### Update download retries and caches

Update downloads make at most three attempts for transient connection/server failures, preserve
partial bytes across restarts, and reuse complete disk caches only after checking the current public
key, Minisign signature and signed-version policy. Unsupported or inconsistent Range responses
restart the download.

- Verification runs off the UI thread before the existing installer, confirmation and
  session/editor/database/Redis/SFTP guards. Network, timeout, certificate, missing-file,
  access-denied, rate-limit, server, metadata/response and cache-storage errors have separate
  bilingual guidance.

- Software update always offers Download installer manually, including builds without online
  updates. Cache cleanup runs on use, retaining the selected file and at most three other files
  within a 512 MiB budget and removing inactive files older than seven days; each update is limited
  to 512 MiB.

- Downloads still require access to their configured source.

### Agent package download failures

Agent installation continues through npm with its existing cache and user registry/proxy
configuration. Package fetches allow two retries, 2–10 second retry delays and a 120 second request
timeout, within the existing ten minute installation limit.

- Permission and Node.js-version failures are distinguished from network failures; raw installation
  output remains available. The installation command and lifecycle scripts are never automatically
  rerun.

- Official installation instructions remain available.

### Windows installer launch

Windows launches a temporary `.exe` copy after validating a cached installer, preserving the normal
installation wizard and elevation behavior. The cached `.part` remains reusable; the launch copy is
removed when the script exits.

This requires temporary disk space for one additional installer payload.

#### Download checks on Windows

- Download validation on Windows: 82 backend checks pass, including bounded retries, resumed
  prefixes, complete-cache reuse, ignored/malformed ranges, permanent HTTP failures, long
  Retry-After, storage/cancellation/certificate classification and signed content/key/version
  rejection. The PowerShell integration check uses real loopback HTTP and a disposable native
  Windows executable in place of an installer to cover 503, interrupted responses, resume,
  verified-cache reuse, actual process launch, modified-content rejection and 404 without
  installation retries.

- Frozen dependency installation, the complete frontend suite (228 passed), 31 affected-module
  checks, 15 UI/localization regressions, seven Windows installer/release-helper checks and 24 host
  checks pass; ten optional/platform frontend checks are skipped. Changed-file formatting,
  localization, documentation and TypeScript/production checks pass.

- Native isolated Windows QA (`sh.uterm.desktop.qa.downloads`) inspects the actual
  settings/components views in English/dark at 900×650 and Chinese/light at 640×600, and confirms
  the manual-release target with mocked external navigation. No real packages are installed.

- The isolated desktop build uses `sh.uterm.desktop.qa.downloadcheck`; the installed app is not
  restarted. The production build retains its large-chunk warning.

- Real signed application installation/restart, Agent package installation and macOS
  installer/runtime acceptance remain unverified.

## Interface

### Shared close icons

In-app close icons share a small circular ×: gray by default and muted red on hover. This applies to
dialog headers, file/diff tabs, session controls, terminal search, SQL query tabs and Redis
drawer/field-editor controls.

Sidebar session rows show only the × at rest, revealing its circle on hover or keyboard focus.
Existing actions, accessible names, disabled states and keyboard focus are retained, including the
Redis drawer close control's responsive visibility.

Settings and the Agent dialog initially focus their titles, so opening them does not draw an extra
outline around the close icon. Tab moves to the close button and shows its keyboard focus outline;
Enter activates it, and Escape dismisses the dialog when closing is allowed.

#### Close-icon checks

- Close-icon validation on macOS: 274 frontend/build-helper tests pass, with ten optional/platform
  checks skipped. Repository formatting, localization, TypeScript checks, production frontend and
  isolated desktop builds pass. The build retains its large-chunk warning; tests report an occupied
  Vite WebSocket port without failures.

- Native QA (`sh.uterm.desktop.qa.dialogfocus`) verifies Settings and Agent titles receive initial
  focus without an outline around the title or close icon. Tab reveals the close button's focus
  outline; Settings closes with Enter, and Agent closes with Escape or a mouse click. Native
  Redis/database close controls and Windows/Linux runtime acceptance remain unverified.

### Windows workspace title bar

At the right end of the Windows workspace toolbar, use **Minimize** to send the window to the
taskbar. The middle button switches between **Maximize** and **Restore Window**. **Close Window**
checks for unsaved drafts before hiding the workspace. Running sessions stay open.

Drag a blank area of the toolbar to move the window or double-click it to maximize or restore the
window. Press Alt+Space to open the Windows system menu. Drag to a screen edge to snap, or use Win+Z
on Windows 11 to open Snap Layouts.

#### Windows title-bar checks

- A configuration test verifies that Tauri enables the three button commands only for the main
  window on Windows. An application test with simulated Windows IPC verifies control placement,
  minimize, maximize and restore, close and the system-menu request.

- Browser checks at 640 and 1,440 px verify that the buttons and drag area fit in the toolbar. The
  isolated Linux app still shows its existing toolbar. The Windows x64 cross-target check passes.

- The Windows desktop build passes. In an isolated Windows workspace, the buttons minimized,
  maximized, restored and hid the window. Reopening the app brought back the same window.
  Double-clicking the blank toolbar area maximized it. Native checks for the system menu, dragging
  and snapping remain pending.

### macOS window controls

On macOS, the close, minimize and zoom/full-screen controls use system window buttons at their
native size, with a 14 pt left inset in the 42 px title bar. macOS 26 draws the 14 pt circles, fine
rims and hover symbols for Tahoe. Earlier macOS releases draw their own system appearance. AppKit
manages hit areas, pressed and inactive states, accessibility and the green button’s window
arrangement and full-screen menu.

Closing hides the window while keeping sessions; the buttons remain usable above application
dialogs.

The 42 px top bar reserves space for the native window buttons even when the sidebar is collapsed. A
1 px divider separates the bar from the navigation rail and project list below it.

#### macOS window-button checks

- The Apple Silicon cross-target check passes. An isolated Linux desktop starts with the 42 px title
  bar, and the full frontend suite reports 399 passed and 10 skipped. Native macOS 26 visual
  verification of the circles, outlines, spacing and state transitions is pending.

- On macOS, 284 frontend/build-helper tests pass, including the ten focused sidebar layout,
  visibility, navigation and native-menu regressions; ten optional checks are skipped. Repository
  formatting and TypeScript/production frontend builds pass. The production build retains its
  existing large-chunk warning; tests report an occupied Vite WebSocket port without failures.

- Native QA uses an isolated application (`sh.uterm.desktop.qa.nativetitlebar`) with its own data.
  Desktop compilation, the native close/minimize/full-screen accessibility roles, Black/Paper
  title-bar backgrounds, navigation-list collapse/reopen and full-screen entry/exit are verified.

- The macOS screen-capture badge obscures the button area during capture. Button hover symbols and
  the green button’s arrangement menu have not been directly visually accepted. Windows/Linux
  runtime checks were not run for this macOS-only layout change.

### macOS menu bar

The macOS menu bar provides the same commands as the application controls and command palette.

- **uBench** opens Settings, Agent configuration and About, with the standard Services, Hide and
  Quit actions. **File** adds projects, opens terminals or chats, quickly opens files and closes the
  current session, file or workbench. Close Window hides the window and keeps sessions running.

- **Edit** provides native undo, redo, cut, copy, paste and select-all actions for the focused
  control. **View** opens the command palette, toggles the sidebar and inspector tools and searches
  the project.

- **Session** switches to the previous or next session, or selects one by workspace and project, SSH
  connection or standalone session type. It also provides splitting, pane focus, zoom, Ungroup,
  terminal search and Copy session link.

- **Workspace** creates or selects a workspace. Current sessions, workspaces and visible panels are
  checked. **Window** provides native minimize, zoom, full-screen and bring-to-front actions.
  **Help** opens the feature guide, website and issue form.

Menu labels follow Settings → General → App language immediately. Help links select the matching
guide and website language; user-entered names keep their original text. macOS manages the language
of system-provided Services entries and other system additions.

Command shortcuts follow Settings → Keyboard shortcuts, including custom and disabled bindings.
Unavailable actions are disabled; dialogs and pending file operations block session and workspace
changes. File switching and Quit retain the existing draft, conflict and exit safeguards.

#### Menu-bar checks on macOS

- On macOS, 258 frontend/build-helper tests pass with 10 optional/platform checks skipped, and 108
  backend tests pass with 9 ignored. Repository formatting, localization/documentation checks,
  TypeScript/production build and an isolated desktop build pass. The production build retains its
  large-chunk warning.

- Automated checks cover bilingual labels, stable session/workspace targets, SSH and Worktree
  grouping, panel checks, custom and disabled shortcuts, dialog guards, stale menu replacement and
  visible native-menu failures. Native menus are installed only on macOS.

- An isolated Tauri app (`sh.uterm.desktop.qa.macosmenu`) uses the real App and native menu APIs
  with temporary workspaces and simulated sessions. Native inspection verifies menu clicks, sidebar
  switching with Cmd+B, Settings with Cmd+Comma, cross-workspace session selection, workspace
  selection, a custom Cmd+Option+L binding and immediate Chinese/English switching. Session actions
  are disabled while Settings is open. Names containing an ampersand remain intact.

- Real process/SSH switching, dirty-file exit interaction and system-managed menu additions remain
  unverified. Native popup screenshots are unavailable in the current capture tool; menu labels and
  resulting application states are verified through native accessibility.

### Inspector tools and panel toggles

In a local project, the right rail shows Files, Git, GitHub, Working directory and API client. Open
**Project search** from the top bar or the **Files** panel. The Git Changes button uses a horizontal
line with a circle in the middle. Working directory uses a circled exclamation mark. Select a tool
to open its panel to the left of the rail. Select the highlighted tool again to hide it. The
inspector shortcut reopens the last available tool. Add is at the top left.

The tool panel and rail start below the top bar. Open Agent management from the left rail. Select
the gear beside the avatar to open Settings.

Other icons retain their normal colors. Connection visibility switches and the selected sidebar
navigation icon use the same highlight color.

Settings → Appearance → Icon highlight defaults to Follow theme, using the current interface theme's
accent color as the theme or color mode changes. Older saved settings also use this default.

- Choose Custom color to use the color picker or enter a six-digit hexadecimal color such as
  `#62d98a`. Press Enter or leave the text field to apply it. Changes save automatically and persist
  after restart; a custom color stays the same across themes and dark/light modes.

- Choose Follow theme to restore automatic colors. Restore interface and terminal defaults also
  restores this mode. Invalid colors or failed saves show an error and retain the saved highlight.

In **Settings → Appearance → Toolbar style**, choose **Icons and text** (default) or **Icons only**.
Both side rails and the Development bottom bar update immediately. The setting saves automatically.
Icons only keeps resource readings visible. The bottom bar hides some labels in narrow windows.
Hover for full names. Keyboard focus follows the interface palette.

#### Tool rail checks

- Component tests verify the names and order of the six project tools and check that toggling Files
  preserves the active run panel. They also cover upgrades, reloading the saved style, restoring
  defaults, used memory, free disk space and unavailable readings.
- Isolated Linux desktop checks cover Chinese and English, light and dark themes, short windows,
  resource readings and toggling Git history. Native Windows and macOS checks remain pending.

In a temporary project, isolated Linux desktop tests open and close Files, Git, GitHub and Working
directory from the right rail. With the inspector closed, the rail stays visible and the keyboard
shortcut reopens the last tool. Component checks verify the reopen hint after dragging the inspector
closed on either side. Linux desktop inspection also verifies the Changes and Working directory
icons and panel toggles in dark and light themes.

#### Highlight-color checks on Windows

- The complete frontend/build-helper suite passes on Windows (252 passed, 11 optional/platform
  checks skipped), together with changed-file formatting, localization, documentation checks and
  TypeScript/production build. Tests cover old settings, all six palettes in both color modes,
  custom-color persistence and provider reload, invalid colors, save failures and restoring
  defaults. The existing Vite WebSocket-port and production large-chunk warnings remain.

- An isolated Tauri/WebView2 host (`sh.uterm.desktop.qa.activeicons`) runs the real App with
  temporary settings and mocked desktop commands. Visual inspection verifies the appearance
  controls, default theme highlighting and applying a custom color to visible connection switches
  and the selected tool. The custom color survives an app restart, dark/light mode and a theme
  change; choosing Follow theme restores the selected palette's accent. No real server connections
  are used; macOS/Linux runtime acceptance of these controls remains pending.

### Sidebar action buttons

Sidebar section actions show only their icons at rest, revealing compact circular borders and
backgrounds on hover or keyboard focus without changing button size. Project and Worktree quick
actions appear in capsule groups on row hover or keyboard focus.

The Settings close button uses the shared circular close icon, retaining its accessible name and
installation-time disabled state.

<a name="footer-add-button"></a>

### Add project or session

Select the plus beside the workspace name to open the Add menu. When the project list is collapsed,
the plus moves to the top of the left rail.

#### Hover-frame checks

- Hover-frame validation: 16 focused sidebar and bilingual UI tests, formatting, documentation
  checks, TypeScript/production build and an isolated macOS desktop build pass. Native preview
  (`sh.uterm.desktop.qa.hovercontrols`) confirms icon-only default controls and their alignment
  while resizing the sidebar.

- Pointer/focus transition acceptance and Windows/Linux runtime acceptance remain pending.

### File-list controls

The file list's New file, New folder and Refresh controls use compact 24 px circular buttons with 14
px icons and 4 px gaps. They have no persistent border/background; hover and keyboard focus remain
visible, and action tooltips and accessible names are retained.

#### Compact file-control checks

- Compact file controls validation: 15 focused file-refresh and bilingual UI tests, formatting,
  documentation checks, TypeScript/production build and an isolated macOS desktop build pass. Native
  QA (`sh.uterm.desktop.qa.compactfiles`) verifies the smaller controls in the dark file list,
  refresh interaction, hover and the visible keyboard focus ring.

- Windows/Linux runtime acceptance remains pending.

#### Rounded-control checks

- Rounded controls validation: 209 frontend/build-helper tests pass, with eight optional
  Java/database checks skipped. Formatting, localization, documentation checks,
  TypeScript/production build and an isolated macOS desktop build pass.

- Native QA (`sh.uterm.desktop.qa.roundtoolbar`) verifies the toolbar, sidebar section buttons,
  project quick-action capsule and Settings close button in dark/light modes at the default 248 px
  sidebar width, plus the dark layout at 176 px. It also verifies Files/Git/Working directory
  selection, keyboard activation and visible circular focus, hiding/reopening both panels,
  connection-switch states and closing Settings with Enter.

- Windows/Linux runtime acceptance remains pending.

### Inspector visibility in workbenches

Database and Redis workbenches hide the project inspector and its layout column. Returning to a
project restores the inspector on the right. GitHub falls back to Files when the workbench clears
project selection.

#### Inspector visibility checks

- Component tests cover all four local tools on both sides, pausing inspector requests while a
  database workbench is open, restoring the tool, and retaining local sessions.

- An isolated Linux desktop run verifies the database section's Add button and access to Database
  components in Settings → Development tools using a temporary workspace.

### Application context menus

Right-clicking the application page suppresses the browser's default menu, including Print, Save as
and More tools. Project, Worktree, session, file-tree and branch menus remain available.

Windows also disables WebView2's default menus for embedded frames, including isolated HTML
previews, without relaxing their sandbox.

#### Validation and limits

- Windows validation: 158 frontend/build-helper tests pass, with two platform-specific tests
  skipped; 40 backend tests, 16 local-service tests, locked dependency installation,
  TypeScript/production build, localization and documentation checks pass. Event tests cover blank
  space, inputs, dialogs and application handlers that stop propagation.

- Native Windows menu acceptance and macOS interaction (including isolated previews) remain
  unverified. The production build's large-chunk warning remains.

### Drag-to-collapse and reopen hints

The sidebar and inspector dividers use the same thin, theme-colored highlight on hover or keyboard
focus, including in both themes. Drag either divider to resize its panel.

The project sidebar highlights at 72 px or less, and the inspector highlights at 30 px or less. Both
collapse on pointer release. Drag the inspector divider to the right to narrow it. Use Left and
Right to adjust its width and Enter or double-click to reset it. The inspector defaults to 17.5% of
the available workspace width, subject to its layout limits.

- Dragging back above the threshold while holding cancels the snap. The inspector checks this
  threshold before applying its minimum width, remembers the current panel and reopens through its
  button or shortcut.

- Release restores the pre-drag width for reopening; pointer cancellation clears the highlight
  without hiding. Window resizing alone does not trigger collapse.

- After dragging the inspector closed, its active tool button blinks for three seconds. Reduced
  motion uses a steady highlight. Reopening the inspector stops the hint immediately.

- The hint starts only after releasing a drag that collapses the inspector.

#### Validation and limits

- Focused sidebar and inspector layout tests pass, together with repository formatting,
  documentation checks, TypeScript/production build and an isolated macOS desktop build. The
  production build retains its existing large-chunk warning.

- Native macOS QA (`sh.uterm.desktop.qa.panelhover`) verifies matching dark-theme divider
  highlights, inspector resizing, drag collapse and reopen hints with the previous width restored.
  Windows/Linux runtime acceptance of these divider styles remains pending.

### Panel keyboard shortcuts

Toggle left sidebar uses Ctrl+B on Windows and Cmd+B on macOS; toggle inspector uses Ctrl+Alt+B or
Cmd+Option+B. Both appear in Settings → Keyboard shortcuts and the command palette, and can be
rebound or disabled.

The inspector shortcut restores the last panel (falling back to Files when its project is
unavailable) and requires a working directory. Dialogs and pending editor transitions suppress these
shortcuts.

#### Validation and limits

- Automated tests cover defaults, conflicts and custom bindings; native terminal shortcut acceptance
  remains pending.

### Sidebar styles

The application uses an icon navigation sidebar with a vertical rail beside the content list.
Settings → Appearance starts with Interface theme; no sidebar-style picker is needed. Existing
settings and restored defaults use the same navigation layout.

- Select the first folder icon on the left to open **Projects and sessions**. Above the list, choose
  **All** to see all workspaces or **Current** to see only the current workspace. Returning from a
  connection restores the previous scope.

- A thin horizontal line separates **Projects and sessions** and **File structure** from **SSH
  connections**, **Database connections**, **Redis connections**, **Notepad**, **Global
  configuration** and **Agent management**. Connection categories, lists, Add actions and welcome
  actions stay available regardless of saved connection-visibility preferences.

- **All** groups projects without open sessions or running tasks by workspace, in workspace menu
  order. Each group starts expanded and keeps its collapse state during this run. Select a project's
  row or session to open its workspace, with the usual editor save and conflict checks. Standalone
  terminals and chats follow the current workspace in both views.

- Right-click a project in **All** and choose **Temporary color group**. The presets appear in this
  order: red, orange, yellow, green, cyan, blue, purple and gray. A project has one color at a time.
  Choose a different color to replace it, or choose **Clear color** to remove the mark.

- Color groups appear first, in preset order. Each can be collapsed independently and appears while
  it contains projects. Marked projects can also be reached through their workspace group or
  **Active** when displayed there, as well as any applicable **Pinned** and **Git changes**
  shortcuts. The color persists across restarts, renaming and moving to another workspace.

- Hover over a color group heading, or reach it with the keyboard, to reveal **Clear all marks**.
  Use it to clear that group's color from its projects across workspaces, including while the group
  is collapsed. The empty group disappears.

- **All** places **Pinned**, **Active** and **Git changes** below the color groups, in that order.
  Each list can be collapsed and appears when it has entries. **Pinned** includes pinned projects
  and Worktrees across workspaces, plus pinned standalone sessions in the current workspace.
  **Active** shows terminal and Agent sessions, standalone builds and dependency installs within
  their project trees. Java, Python and frontend launches appear in the bottom run panel.

- **Git changes** lists local project directories and Worktrees with staged, unstaged or untracked
  changes. It refreshes while **All** is visible, including when the app regains focus. Select a row
  to open the corresponding project or Worktree. The same project's tree can be reached through its
  workspace group or **Active**, depending on its activity.

- Use the dedicated SSH, Redis and Database categories to browse profiles from all workspaces.
  Opening a connection keeps the current workspace selected. Add stores a profile in the workspace
  selected when the dialog opens. Edit and Remove act on the original profile with its session and
  credential references.

- The top title follows the selected connection category, or shows the connection name when that
  category has an open connection. Connection categories, Notepad and Global configuration hide
  project search, Git and run tools. An open SSH connection can show **Files** on the right for
  remote files. Agent management stays on the left rail and Settings in the top bar.

- Select **Projects and sessions** to return to the previous local project or Worktree. SSH details,
  remote files, port forwarding, and the Redis or database workbench leave the screen as soon as you
  switch. Project tools and the project run panel become available again. Running sessions,
  connections and tasks continue in the background. When leaving an edited remote file, the editor
  resolves unsaved changes before switching views.

- The project list fills the space above the Git or Run panel. Drag the top edge of the panel to
  resize it. The list and its divider follow the panel, while the navigation rail stays full height.
  Scroll to the end to reach the last project.

- The project list defaults to **Current** on macOS and **All** on other platforms. Restoring a
  selected SSH session opens **SSH connections**.

- Click the highlighted icon to hide the list. The workspace controls and 42 px rail stay visible,
  with the current category highlighted. Click the same icon to restore the previous width, or click
  another category to open its list directly. Hiding the list keeps the current session, connection
  and unsaved edits in place.

- This works for Projects and sessions, File structure, SSH, Redis, Database and Notepad. The close
  button in File structure returns to the previous category. Global configuration, Git and Run open
  their own views.

- You can also toggle the list with the sidebar shortcut, drag the divider left to hide it or drag
  the rail's right edge below the toolbar to expand it.

- The Add button is at the top left. Its menu starts with New terminal, followed by Add project and
  enabled Agent chats, then SSH, Redis and database connections. Use the Command Palette shortcut or
  the macOS View menu to open the palette. Selected navigation icons use the configured Icon
  highlight color.

#### Sidebar checks and limits

- An isolated Linux WebKit desktop with 34 project entries verified the sidebar and Git panel at
  1280 × 1023 in Chinese (dark) and 900 × 713 in English (light). The list and divider aligned after
  opening, dragging, keyboard resizing, maximizing and restoring, reopening the sidebar and closing
  the panel. The last row remained reachable. The macOS and Windows title bars were simulated.
  Native checks on both systems are pending.

- On an isolated Linux desktop, the Chinese interface showed matching button sizes and captions on
  both rails at 1440 × 909 in dark mode and 1100 × 541 in light mode. Both layouts and the English
  interface at 1280 × 773 passed checks for collapsing and reopening the list, switching project
  scope, returning from SSH and opening Settings with the gear. Windows and macOS title bars were
  simulated.

- Component tests cover the default project scope on simulated macOS and Windows, switching between
  **All** and **Current**, and restoring the scope after leaving a connection. Native macOS and
  Windows verification is pending.

- An isolated Linux desktop verifies the rail separator in dark and light themes, including when the
  content list is collapsed.

- On an isolated Linux desktop, sidebar categories collapse to 42 px and reopen at the custom width
  of 320 px. Checks also cover switching categories while collapsed, using the shortcut and keeping
  an unsaved editor draft. Component tests with simulated connections verify that a restored SSH
  session and the Redis workbench stay open. Native macOS and Windows checks are pending.

- An isolated Linux desktop with temporary Git projects and saved connection profiles verifies
  switching back from SSH, Redis, Database, Notepad and Global configuration. It covers SSH profiles
  from both the current and another workspace, leaving the remote Files and port forwarding views,
  and restoring the previous project or Worktree with local Files and Git history. Component tests
  cover the sidebar return with a restored SSH session and with Redis or database open. Live SSH
  file access and native macOS and Windows checks remain pending.

- An isolated Linux desktop verifies a new terminal and a restored Agent entry from another
  workspace in **All → Active**. Component tests cover Worktree activity, closing the last session
  and shortcuts for pinned or marked projects.

- An isolated Linux x86-64 app verifies the color menu with mouse and keyboard, the dark and Paper
  themes, and the submenu in a 780 px window. Recoloring and clearing hide empty groups. Moving the
  project and reopening the app preserve its color. Opening it from the color group keeps the file
  editor's unsaved-change protection.

- An isolated Linux desktop verifies the bulk-clear button on hover and with a keyboard. Clearing a
  collapsed group removes just its marks across workspaces, and the result persists after reload.
  Component tests also cover selection, pinned shortcuts and active sessions. Native bulk-clear
  checks on Windows and macOS remain pending.

- The isolated Linux x86-64 app verifies the order and empty-state behavior of the three lists. A
  temporary repository and linked Worktree verify staged and untracked changes, navigation to a
  Worktree in another workspace, and removal from **Git changes** after the directories are clean.
  The automated sidebar check also covers focus refresh and pausing reads in other categories.

- Linux x86-64 desktop QA uses two temporary projects with the same name and a third, empty
  workspace. It verifies independent collapse and cross-workspace project selection in **All**. Each
  connection list appears only in its dedicated category. Profiles from another workspace open
  without changing the current workspace. Editing a Redis profile shows SSH options from its owning
  workspace. Saving and removing that profile updates its owner. Automated coverage includes global
  activity indicators and selection and creation of SSH sessions under the owning workspace. The
  connection checks use fixture profiles. Live server login and the new sidebar behavior on macOS
  and Windows remain unverified.

- On Linux x86-64 with Node.js 26, `pnpm test` passes 447 tests and skips 11 optional or
  platform-specific checks. Coverage includes legacy layout normalization, settings reload/reset,
  connection categories, bilingual menus and dialogs, retained session data and rail
  collapse/resize/restore. Formatting, localization, documentation, TypeScript, production frontend
  build and the isolated desktop build pass.
- Native inspection uses `sh.uterm.desktop.qa.sidebarremoval` with temporary legacy settings and
  mocked desktop commands. Chinese/dark Appearance starts at Interface theme with no style picker.
  Paper appearance preserves the rail when collapsed, the complete Add menu with Escape dismissal,
  and category selection restores the 248 px list. Connection categories and welcome actions remain
  available with all saved visibility switches off.
- Chromium with mocked desktop commands verifies the visible gear and confirms that clicking it or
  pressing Enter while it is focused opens Settings, including when the rail is collapsed.
- Native restart persistence of sidebar settings remains pending. Existing Vite WebSocket-port and
  production large-chunk warnings remain.

### Workspace header and sidebar width

The 42 px top bar combines the AI workbench button, workspace menu, Add button, project and branch
selectors, search and settings. Drag the blank space between the project controls and search to move
the window.

- Select the project name to choose a project. For a local project or Worktree, hover over its name
  to see the full path or right-click to copy it.

- The magnifying glass searches features and files. The document with a magnifying glass opens
  project search. In narrow windows, labels collapse to icons. Select the branch icon to open the
  branch menu.

- In Notepad and Global configuration, open Agent management from the left rail and Settings from
  the top bar. Formatting controls appear inside the note editor.

- Select the workspace name to open the 244 px menu grouped by workspace type. Directory workspaces
  show the root beneath the name. The menu supports keyboard navigation and selection.

- Long names are truncated in the header with their full name in a tooltip and wrap inside the menu.
  Drag the divider below the toolbar to resize the sidebar. The workspace controls and project title
  stay in place. The 42 px icon rail and its buttons keep their size as the list narrows or
  collapses. The maximum sidebar width is the smaller of 320 px or 30% of the window (with a 180 px
  floor).

- Dragging to 72 px or less highlights the collapse threshold. Releasing keeps the navigation rail
  while hiding its list. Click a navigation category, drag the divider right or use the sidebar
  shortcut to reopen the list. Width is retained for the current app run.

- The separator also supports arrow keys, Home to hide, End for maximum width and Enter/double-click
  to reset.

- Narrow sidebars keep section headings on one line. Hovering or focusing a project/Worktree row
  floats its terminal/Agent capsule to the right when inline space is insufficient, retaining the
  original target and missing-folder restrictions. Escape, outside clicks, scrolling or resizing
  dismiss the floating capsule. The More actions menu remains a fallback when floating controls are
  unavailable.

- Very narrow sidebars use resource/session icons with full names in tooltips and accessible labels.
  Section actions wrap. The category icons scroll in short windows to keep the run launchers visible
  at the bottom. SSH host search and its quick-connect button return when the sidebar is widened.

- Add and workspace menus open outside the sidebar with their normal readable widths, bounded by the
  window. Near the collapse threshold, content is hidden to avoid crushed controls. Widening
  restores the complete layout while preserving selection, sessions and connection settings.

#### Validation and limits

- Development has a 42 px top bar and a 34 px bottom bar. The AI workbench uses a conversation
  sidebar and chat area. Native window controls still need verification on macOS and Windows.

- Linux Chromium checks used simulated task queries in Chinese and English at 17 window widths from
  640 to 1400 px. The warning stayed clear of the buttons and resource readings. Recovery left the
  main area in place. Native desktop verification of this warning is pending.

- Selecting Git branches in the bottom bar opens the Git dock directly above it. The Linux desktop
  check verifies that the two edges meet. The frontend suite passed 586 tests with 11 skipped. The
  production frontend and Linux debug desktop builds passed.

- Interaction tests cover sidebar resizing and collapse, path copying, file drops and switching
  modes. An isolated Linux desktop run verified the single 32 × 32 px AI workbench button, its click
  target and its shortcut tooltip in simulated macOS and Windows title bars. Checks used Chinese
  dark windows at 1200 and 1540 px and an English light window at 760 px.

- An isolated Linux desktop run in a 1100 px window verified that the rail stays 42 px wide and that
  navigation and run buttons retain their size during drag previews, collapse, reopening and
  keyboard resizing. At 640 px, dragging still resizes the project list while keeping the rail and
  buttons at the same size.

- Workspace and Add remain available with the sidebar expanded or collapsed. Drag the divider or
  press Ctrl+B to toggle the list. Selecting a navigation category restores the previous list width.

- On macOS, nine focused sidebar tests, TypeScript/production build, repository formatting and
  localization checks pass. Regression coverage includes floating placement, unchanged Agent targets
  and folding, resize dismissal and retained keyboard focus in wide rows.

- The isolated native app (`sh.uterm.desktop.qa.sidebaractions`) renders the real Sidebar with
  temporary state. Visual checks cover 176 px and 112 px navigation sidebars, Chinese/dark and
  English/light layouts, long names, project/Worktree Agent callbacks and Escape dismissal.

  Keyboard focus restoration is also covered by automated checks. No real sessions or servers are
  used; Windows/Linux acceptance of floating controls remains unverified. The production build
  retains its large-chunk warning.

- On Windows, 23 focused sidebar, welcome and bilingual UI checks pass, together with changed-file
  formatting, localization/documentation checks and TypeScript/production build. Coverage includes
  project/Worktree quick-menu targets, enabled Agents, missing folders, Escape focus return,
  connection guards, visibility settings and collapse boundaries.

- An isolated Tauri/WebView2 app (`sh.uterm.desktop.qa.activeicons`) runs the real App with long
  names, temporary profiles and mocked desktop commands. Native pointer drags verify the compact 176
  px layout and the 88 px icon layout, single-line Chinese headings and fully visible footer
  controls. No real processes or servers are used. Native acceptance of the final popup placement,
  narrow light/English layouts on Windows and Linux interaction remains pending.

### Terminal resizing

Drag the project sidebar, inspector or session divider to adjust the central terminal area. The
terminal keeps its current character grid while the layout changes and fits after the size has
remained stable for 120 ms. Existing output is consumed before fitting. During a drag, the viewport
may clip the old grid or temporarily leave extra space until fitting finishes.

Sidebar and inspector drags follow the latest pointer position once per display frame and commit the
final width on release. Task output and activity indicators continue updating during the drag. The
dividers support collapse highlighting and keyboard resizing. Cancelling a drag clears the highlight
without hiding the panel; a navigation sidebar returns to its previous width and collapsed state.

The host processes one resize at a time and retains only the latest pending size. Replaying a
session keeps its saved dimensions until replay completes; closing or reconnecting drops pending
resizes for the old attachment. Resize errors remain visible in the session.

#### Panel-drag checks on macOS

- App regressions cover frame coalescing without session rerenders on pointer movement, task-state
  updates during a drag, the final release position, cancellation, unmount cleanup, collapse hints,
  and navigation-rail reopening. A 60-move regression produces 60 extra session renders with the
  previous implementation and none during pointer movement with the current implementation;
  pointer-down, release and task-state changes still render normally.

- The frontend/build-helper suite passes (274 passed, ten optional/platform checks skipped), along
  with repository formatting, localization, TypeScript/production build, documentation checks,
  locked dependency installation, host/backend suites and desktop compilation. The isolated desktop
  build also passes. Vite's existing WebSocket-port and large-chunk warnings remain.

- The isolated native app (`sh.uterm.desktop.qa.paneldrag`) runs the real App and xterm views with
  45 fixture projects and six simulated terminal-output streams, redrawing 28 rows every 32 ms.
  Native pointer checks at 1200×760 cover sidebar resizing, inspector resizing, collapse and
  reopening, navigation-rail expansion, Chinese/dark and English/light appearance, and aligned
  output after fitting. This verifies WebView interaction with simulated output, not live Agent
  tasks or SSH services. The updated drag preview still needs Windows and Linux runtime acceptance.

#### Resize checks on Windows

- All 51 focused terminal, sidebar/inspector layout and workspace tests pass, including seven resize
  regressions for continuous dragging, output consumption, replay, hidden/disposed terminals, slow
  hosts, failures and attachment cleanup. Changed-file formatting, localization and
  TypeScript/production build pass, together with an isolated desktop build.

- An isolated Windows Tauri/WebView2 app (`sh.uterm.desktop.qa.terminalresize`) runs real local
  sessions. Repeated project-sidebar and inspector drags with OpenCode 1.18.32 show aligned content
  during and after resizing, without model requests. A continuously redrawing Node terminal fixture
  verifies split-divider resizing and consecutive row markers in both panes, including a narrow
  eight-column pane. OpenCode emitted a Bun 1.3.14 segmentation-fault report during narrow split
  testing; acceptance of that OpenCode scenario remains incomplete.

- The complete frontend/build-helper suite passes (273 passed, 11 optional/platform checks skipped),
  including the workspace-layout App regression. Vite's WebSocket-port and large-chunk warnings
  remain. Linux runtime acceptance remains pending; macOS panel-drag checks are described above.

### Error-banner timing

Central error banners hide after 1.5 seconds without clearing the underlying error state. A
different message starts a new timer; unchanged background errors do not keep reopening the banner.

Workspace-load retry remains available after the banner hides. Native timing acceptance remains
pending.

### Clicking outside dialogs

Settings, the command palette and the Agent dialog close when a primary pointer click starts and
ends outside their bounds. Internal clicks and drags starting inside do not dismiss them.

Settings cannot be dismissed during update installation.

#### Validation and limits

- Boundary tests cover inside/outside coordinates; native pointer interaction remains unverified.

### Language switching

Settings → General switches Simplified Chinese and English immediately, including open panels,
menus, command search, validation messages, accessible labels and editor search controls. Switching
language does not recreate terminal sessions or replace editor documents.

Application-owned backend diagnostics are localized at display time; unknown OS/provider output,
terminal content, filenames and user-entered names remain unchanged. Native operating-system dialog
controls follow the OS language; the project chooser title follows the app language.

### Translation diagnostics and checks

Missing message keys produce an explicit diagnostic marker and a deduplicated console error instead
of silently returning Chinese. `pnpm i18n:check` rejects unregistered Chinese source literals,
untranslated JSX text/accessibility attributes and invalid literal-key parameters.

Tests verify all registered translations and placeholder parity, negative checker fixtures, live
language subscriptions, all nine settings tabs and major panel rendering in both languages. Source
analysis and mocked component tests are regression gates, not proof of every dynamic or native
runtime state.

### Interface themes

Settings → Appearance → Interface theme offers Workbench (default for new installs), Black (black
and silver), Sandstone (warm charcoal and sand), Ocean (navy and ice blue), Moss (forest green and
mint), Paper (warm white and terracotta), and Clear Sky (cool white and sky blue), with preview
cards. Paper and Clear Sky always use light interface colors without changing terminal color-mode
preferences.

- The other five support dark, light and system color modes. Selection applies immediately and saves
  automatically without changing terminal color selections or recreating sessions.

- Preview cards keep their representative palettes as the color mode changes. Workbench, Black,
  Sandstone, Ocean and Moss show dark previews. Paper and Clear Sky show light previews.

- Existing settings without an interface theme use Black. Invalid values are rejected.

In Black's dark mode, the welcome page, toolbar and side panels share a base background. Code uses a
blue-black background. Dividers, selected items and Git diff highlights still distinguish their
respective states. Terminal and Agent sessions use the configured terminal colors and background
effects.

In light color mode, the renderer improves the contrast of colored, dim and inverse video text
against the selected terminal background. The selected palette and background opacity stay saved.

Workspace and section names, project entries, branch selectors, panel tabs and settings labels use
semibold text. Shared buttons and form controls also use heavier text, and navigation and toolbar
icons use thicker outlines. Secondary text has stronger contrast in both dark and light themes;
selected icons retain the configured Icon highlight color.

#### Theme validation

An isolated Linux desktop run checked the shared Black background with a local Java file and Git
changes, including the line-number gutter and added and removed lines. Switching between the file
and a live terminal retained a custom terminal palette and 72% opacity. Black Light and Paper
retained their respective palettes. The frontend suite passed 390 tests with 10 skipped. Native
validation on macOS and Windows remains pending.

An isolated Linux desktop run in Paper compared the six preview cards across color modes and
replayed fixture output in a live shell. Sampled pixels confirmed stronger contrast for bright ANSI,
truecolor and inverse video text, with dim text visible on the light background. Switching modes
retained the session and its output. Background opacity controls still applied to that session.
Native validation of this rendering on macOS and Windows remains pending.

### Welcome page and connection actions

The welcome page uses the active interface palette, fine dividers and compact controls. The project
name stays at 20 px as you resize the window. Long names wrap. Action labels use 13 px medium
weight, with the description and hints in regular weight at 12 px and 11 px respectively. Sidebar
selection, terminal pane focus and inspector tabs use consistent states.

- A welcome page offers project, terminal and chat actions with configured shortcut hints;
  unavailable actions are disabled. Below these actions, compact Add SSH connection, Add Redis
  connection and Add database connection buttons match the sidebar and its + menu: all three remain
  available.

- Each button opens the existing connection dialog and remains disabled until the runtime and
  workspace are ready. Folding a section or hiding the content list keeps these actions available.

- The buttons reflow with the available width; short windows scroll without losing access to the
  heading or footer. Empty inspectors do not reserve screen space.

- UI colors and terminal ANSI colors are independent, and reduced-motion preferences are respected.
  See [DESIGN.md](../DESIGN.md) for tokens and design references.

#### Welcome-action checks

Automated checks cover startup-disabled controls, all eight legacy visibility-setting combinations,
existing welcome actions, bilingual labels, and opening/cancelling each connection dialog without
changing profiles. See [Sidebar styles](#sidebar-styles) for platform coverage of these actions.

In an isolated Linux x64 desktop app with a sample project, the Chinese dark view (1250×778) and
English light view (1150×573) both showed a 20 px heading. Font size and weight checks passed, and
the buttons and footer fit without clipping. Native macOS and Windows typography remains unverified.

## Architecture

### Binary terminal output

Terminal output crosses the desktop-to-WebView boundary as binary frames with a small JSON metadata
header. The renderer passes a byte view of the received buffer to xterm without constructing a JSON
number array or copying the output again; consumption acknowledgements retain only metadata.

The desktop negotiates binary output with the local host and reuses an authenticated loopback
connection per terminal. Older hosts use individual JSON requests. A dropped read connection can
resume from the last acknowledged position in the same session generation. Writes are never replayed
automatically. The desktop releases the source frame before waiting for acknowledgement. Session
identity, replay order, dimensions, backpressure and scrollback settings are preserved.

Malformed frames show a connection error and detach the affected view. Tauri may internally encode
small binary messages as JavaScript byte arrays; large frames use its binary IPC response path.

#### Binary-output checks

- A Linux host with 20 local terminals and five reads per terminal used 20 read connections with
  reuse and 100 with individual requests. The count excludes handshake and control traffic. The run
  did not establish CPU or peak memory savings. Socket tests cover reconnects, stale generations and
  older hosts.

- Validation: 156 frontend/build-helper tests and 40 backend tests, formatting, localization,
  TypeScript/production build and an isolated macOS desktop build pass. Local-service tests pass on
  a full rerun; the initial run encountered intermittent host startup lock contention.

- Tests cover every byte value, empty output, metadata preservation, shared-buffer decoding and
  malformed headers. A 1 MiB sample cycling through all byte values occupies 3,743,840 bytes as the
  previous JSON frame and 1,048,667 bytes as a binary frame (about 72% less transport data); this is
  not a total application memory measurement.

- Native QA (`sh.uterm.desktop.qa.memory`) verifies 10,000 output lines through the completion
  marker, detach/relaunch replay, green ANSI text with Chinese/Unicode characters, exit code 7 and
  Close Session. Long-running memory reduction, real Agent traffic and Windows/Linux runtime
  acceptance remain unmeasured.

### On-demand editor and PDF resources

The file editor and its Markdown/syntax dependencies load on demand, with loading and failure
states. Unchanged Git branch polls preserve React state identity.

- PDF thumbnails render near the viewport and release offscreen canvas buffers. The development
  server streams local PDF resources instead of retaining all resource bytes in memory; production
  retains the complete PDF resources for offline compatibility.

- Key resource-lifetime decisions have English/Chinese comments.

### On-demand workspace panels

Database, Redis, Git Changes, Git History, GitHub and Settings load independently when first opened.
Choose **Retry loading** to reopen a failed panel without reloading the workspace. On WebViews
supporting import maps, the first three retries also request fresh copies of lazy dependencies. If
failures persist, save your work before restarting uBench. Restoring a visible panel can load it
during startup.

A detached file reader loads the reading view directly. Workspace navigation, command routing and
panel layout stay in the main window. Return the file to the conversation to edit it in the
workbench.

#### Panel loading checks

An isolated Linux desktop verified reading Markdown side by side, moving the file to a separate
window, returning it to the conversation and restoring the reading position. Dragging across
displays on macOS and Windows still needs native checks.

The Vite dependency report verified that the reader opens without the main application module. Run
`pnpm report:bundle` after building to compare startup, reader and main window paths. Each path
includes its entry and static JavaScript dependencies, compressed separately with gzip. CSS is
excluded. These figures do not measure launch time or memory use.

An isolated Linux desktop verified opening Settings, resizing the window and pressing Escape to
return to the workspace. Chromium tests blocked the Settings module and two shared dependencies
separately. Restoring access before either the first or the third retry opened Settings without
reloading the workspace. Native retry behavior on macOS and Windows and cold startup on both
platforms remain unverified.

### Workspace and session lookups

Session lists resolve project and Worktree directories in one pass. Explicit session directories,
including an empty directory, retain their precedence. Project, SSH, terminal and chat order and
session identities remain unchanged. Selection checks the selected project first and falls back to
the other rosters when that selection is stale.

The sidebar indexes project and roster IDs instead of scanning the lists for each row. Project
ordering is reused until the project collection, active workspace or ordering preference changes;
connection rosters are read on each render. Terminal views reuse session entries and split geometry
across activity updates, while session edits, workspace switches and split changes refresh the
affected data. Each view retains its current derived data without accumulating a cache of past
workspaces.

#### Workspace lookup checks

- On macOS, six focused regressions cover linear lookup work, directory precedence and identity,
  stale selection fallback, roster ID collisions, ordering reuse, source updates, split previews,
  zoom and mounted-session retention. The full frontend/build-helper suite passes 293 tests with ten
  skips. Frozen installation, repository formatting, localization, TypeScript/production build and
  an isolated desktop build pass; the existing large-chunk warning remains.

- A synthetic macOS ARM64/Node 26.3.0 benchmark compares the stable baseline with the current
  implementation in five independent processes. Each operation uses five warmups and five
  alternating before/after batches; each list batch runs five iterations. Median per-call list
  calculation times are:

  | Projects | Worktrees per project | Sessions per project | Baseline  | Current  |
  | -------- | --------------------- | -------------------- | --------- | -------- |
  | 100      | 8                     | 24                   | 0.398 ms  | 0.061 ms |
  | 300      | 16                    | 32                   | 3.213 ms  | 0.282 ms |
  | 1,000    | 32                    | 64                   | 86.907 ms | 1.615 ms |

  In the largest fixture, selecting the last session's roster takes 0.008 ms versus 0.217 ms with
  the baseline, using 100 iterations per batch. These are data-derivation measurements; they do not
  measure terminal rendering, total application CPU/RSS or network performance.

- The isolated native macOS app (`sh.uterm.desktop.qa.workspaceperformance`) verifies real PTY
  startup in the project directory, keyboard and pointer split resizing, zoom/restore, session
  switching, retained background output through a Chinese completion marker and Close Session.
  Windows/Linux runtime behavior and long-running whole-app resource gains remain unmeasured.

### Git refresh, file search and replay

Simultaneous requests for the same Git status share one read. Adjacent pages can reuse the parsed
list when the repository, HEAD, live status and ignored paths still match. File contents, diff
statistics and rollback checks use fresh data.

The Git panel issues one snapshot read when window focus or visibility returns. Selected
working/staged diffs refresh after that read succeeds, including when Git status is unchanged but
file contents have changed. Switching away from Git stops its scheduled reads.

- Hidden-window polls skip reads; failures remain visible and keep the current diff available.
  Directory listings cache sort keys while retaining directories-first, case-insensitive name
  ordering and the original-name tie-breaker.

- Case-sensitive file search borrows paths and lines; LF-only content skips newline-copying, while
  CRLF/CR normalization, Unicode matching, line numbers, ignore rules and search limits remain
  intact. Terminal delta replay reserves one output buffer and copies whole retained chunks in
  order, preserving reset decisions, sequence numbers, empty output and exit metadata.

#### Refresh, search and replay checks

- The database app test advances the clock to verify Files and Git polling while open, then checks
  that polling and window focus trigger no inspector reads in the database workbench.

- Windows validation of these paths: 162 frontend/build-helper tests pass with two platform-specific
  skips, alongside 43 backend and 18 local-service tests. Five focused regressions cover
  focus/visibility request counts, unchanged-status diff refresh, hidden polls, failure recovery and
  cleanup, directory ordering, Unicode/case-sensitive search, mixed line endings, all byte values,
  replay order, exit metadata and expired/future cursors.

- Frozen dependency installation, TypeScript/production build, localization, documentation checks,
  changed-file formatting, both Cargo format checks and desktop compilation with isolated identifier
  `sh.uterm.desktop.qa.optimization` pass. The production build retains its large-chunk warning.

- Native focus/visibility interaction, whole-app CPU/RSS gains and macOS/Linux runtime acceptance
  remain unmeasured; the installed application was not restarted.

### Connection and component resources

Connection resource controls: Redis handshakes reserve slots without holding the connection-map
lock, leaving other connections usable and disconnectable. Both Redis and database eight-connection
limits include handshakes and release reservations on failure.

- Component downloads retain partial files for resuming after interruption or cancellation; offline
  imports and extraction use temporary files that are removed on failure/cancellation. Verification
  uses a 64 KiB buffer and extraction reads directly from files.

- Completion events refresh component status without rehashing drivers every second; closed
  component details and hidden disconnected workbenches do not load status. Database replies
  transfer ownership without a result clone, and editing SQL preserves unchanged result-cell
  renders.

- Disconnects release cached rows/metadata while preserving SQL drafts; hiding a connected workbench
  keeps its results. JSON serialization shares one output buffer; Redis hex previews decode at most
  258 bytes.

- The parent owns each database worker temporary directory and removes certificate files after
  disconnect or unexpected worker exit. One-use SSH password servers check idle state every 100 ms,
  wake immediately on disposal and stop after rejecting a fingerprint.

#### Connection-resource measurements

- Resource validation: five independent-process stress microbenchmarks on macOS ARM64/Java 26.0.2.1
  with `-Xmx192m`, 200×32 Chinese/control-character cells, 10 warmups and 40 serializations reduce
  median elapsed time from 621 ms to 103 ms and median peak process RSS from 153,124,864 to
  103,809,024 bytes. This synthetic stress sample compares serialization, not whole-app gains.

- In a five-second idle sample after connecting the isolated Release app to TLS MySQL, native-main
  CPU is approximately 0.39% with 45.6 MB RSS; JDBC CPU is approximately 0% with 21.4–21.5 MB RSS.
  The snapshot excludes WebView/session-service processes, and RSS depends on system paging.

- Each database worker retains a 192 MiB Java heap cap excluding native memory;
  long-running/multiple-connection process-tree peaks remain unmeasured.

### Idle control and PTY monitoring

Idle resource handling uses queue notifications for local control, with a 30 second wait deadline
instead of repeated empty reads. Waiting does not claim requests, so reloaded views can still
process them; expired queue entries are removed before reuse.

- Authentication, loopback binding, request expiry and reply handling remain in effect. Windows PTY
  exit monitoring blocks in the operating system, while Close Session terminates the job
  independently of the child wait lock.

- The output reader waits on a condition variable for exit, preserving output order and
  acknowledgement. Unix child monitoring retains its existing behavior.

### Update verification and log scanning

Ready updates retain a verified cache path rather than the complete payload in memory. Prehashed
Minisign signatures are checked in 64 KiB chunks; legacy signatures retain the compatible bounded
byte-verification fallback.

- Installation loads and rechecks the payload before the existing session/editor/database/Redis/SFTP
  guards and installer. A missing or invalidated cache returns to Download update; a bad signature
  discards the corrupt cache without installing or automatically retrying.

- Online Java archives are read directly from their verified cache, avoiding a complete archive
  staging copy; driver replacement and offline import retain staging and atomic installation. Agent
  log scans reuse line buffers and 64 KiB readers.

- Claude parsing ignores conversation content and stores four integer token counters per response
  ID; duplicate fields, fallback request IDs, seven-day filtering, deduplication and read/time
  limits retain their existing behavior.

#### Idle and verification resource checks

- Resource validation on Windows: 82 backend checks, six focused control checks and 24 local-session
  service checks pass. Real ConPTY checks cover a blocked exit waiter with independent Close
  Session, normal exit code 7 and output sequence/order.

- Renderer regression coverage verifies no control claim while waiting, one reply after
  notification, unchanged update confirmation/guards, and manual recovery after cache verification
  failure. Component checks verify direct cache reads, retained cached content, driver staging and
  offline temporary-file cleanup.

- A synthetic 64 MiB signed update is checked in six independent debug-test processes (three per
  method), with a 500 ms post-verification hold for sampling: median peak working set is 73,662,464
  bytes with whole-payload verification and 6,586,368 bytes with streaming verification (about 70.3
  and 6.3 MiB). This measures the verification process, not whole-app RSS or installation peaks; the
  installer still needs a complete byte buffer.

- A two-file, 6,000-row Claude sample with 2 KiB message bodies scanned five times takes 925 ms with
  the baseline parser and 936 ms with the reduced-allocation parser; this sample does not
  demonstrate a CPU-time improvement. Whole-app idle CPU, long-running process-tree memory and
  macOS/Linux runtime acceptance of these paths remain unmeasured.

### Source layout

React components live in `src/components/`, state and pure logic in `src/lib/`, and Tauri commands
in `src-tauri/src/`. The `utermd-local` package in `crates/ubenchd-local/` handles PTYs, replay and
hooks. The backend and session service use separate Cargo manifests and lockfiles.

Run `pnpm ubench:dev` for the desktop app. Vite and TypeScript watch mode ignore local QA output
under `.qa-*.local/` at the repository root.

- `src/App.tsx` coordinates workbench selection through named view-transition handlers and the
  editor's save/discard/cancel guard. Components retain their own domain forms and drafts.
- `src/lib/useGitFileStatus.ts` owns Git file-tree reads, polling and stale-response protection;
  `FilePanel` owns the file rows and file operations.
- `src-tauri/src/java.rs` separates configuration, environment detection and native launch planning.
  `java_components.rs` coordinates verified downloads, cached archives and installation.
- `crates/ubenchd-local/src/tasks.rs` validates launch steps and resolves generated JARs before
  execution. `daemon.rs` owns task identity, snapshots and bounded replay history.

## Validation and limits

Linux checks cover version metadata, versioned bilingual release notes, release helpers, TypeScript
and the production frontend build. The publisher resolves its draft by release ID before
publication; native platform acceptance remains as recorded below.

### Automated checks

Workbench checks cover conversation controls, navigation, editing, Git, databases and services in
separate scenarios. The main CI workflow exercises delayed saves, concurrent changes and paging
limits. It checks Rust warnings with Clippy and reports the JavaScript dependencies included in each
startup path. Native behavior still needs verification on the target platform.

### Windows automated checks

- Repository-wide `pnpm format:check` passes, including Prettier and both Cargo workspaces.
  `.gitattributes` keeps text files on LF and Windows `.cmd`/`.bat` files on CRLF. A fresh Windows
  checkout with `core.autocrlf=true` passes Prettier, preserves batch-file CRLF and leaves binary
  assets unchanged.

- `.editorconfig` aligns editor defaults with the formatters: UTF-8, LF, two-space indentation, four
  spaces for Rust/Java and CRLF for Windows batch files; Markdown keeps intentional trailing spaces.
  Shared Linux jobs run `pnpm format:check` after installing locked dependencies for pull requests,
  branch checks and stable releases. Windows and macOS retain platform tests and desktop builds.

- Windows validation passes the full formatting check, workflow/Markdown formatting and ten existing
  packaging/release-helper regressions. Workflow parsing verifies the unconditional check order and
  rustfmt installation; Prettier configuration resolution verifies LF source files and CRLF batch
  files.

- Windows checks passed in a clean copy of the project with 420 frontend and build-helper tests and
  12 optional or platform-specific skips. The backend passed 200 tests with 10 ignored. The session
  service passed 59 tests with three optional checks ignored. Frozen dependency installation,
  formatting, localization, documentation, TypeScript and the production build passed.

- Both desktop development commands displayed the Tauri help. In a temporary project, Vite and
  TypeScript watch mode ignored local QA output and detected edits under `src/`. TypeScript reported
  a deliberate type error and cleared it after correction.

- Windows desktop compilation (`pnpm desktop:check`) also passes. Application, desktop
  configuration, Cargo manifest and lockfile versions agree; the versioned bilingual release body
  loads through `releaseNotes(tag)` and both production updater configurations use the stable
  platform feeds without a notes override.

- Native acceptance remains feature-specific as recorded above; build and CI results do not
  establish untested native interactions or live credential/server integration. Production builds
  retain the large-chunk warning.

### macOS automated checks

- Current validation on macOS: 284 frontend/build-helper tests, 114 backend tests and 46
  local-session service tests pass. Ten optional frontend checks are skipped, nine backend tests and
  two native CLI service tests are ignored.

- Frozen dependency installation, formatting, localization, documentation checks,
  TypeScript/production build and desktop compilation pass. The production build retains its
  large-chunk warning.

- Native acceptance and credential limitations remain as described for each feature; macOS
  compilation does not establish Windows/Linux runtime acceptance.

### Panel collapse hints

- Layout regressions cover the inspector hint's three-second timeout, cancellation and reversal of
  drags, and immediate clearing on reopen. They also cover reversing a sidebar drag and reopening
  from the navigation rail.

- Native QA (`sh.uterm.desktop.qa.collapsehint`) verifies the inspector hint after dragging closed
  and its normal appearance on reopening. Native reduced-motion and Windows acceptance remain
  pending.

### Sidebar header and workspace menu

- Sidebar header validation: 143 frontend/build-helper tests, formatting for the changed source
  files, localization, documentation checks, TypeScript/production build and the isolated macOS
  desktop build pass. Native QA (`sh.uterm.desktop.qa.compactheader`) verifies the compact header,
  workspace menu placement, switching workspaces and long-name truncation.

- Additional native QA (`sh.uterm.desktop.qa.headeralign`) verifies vertical alignment with the main
  toolbar and the menu opening below the aligned header. The text-only workspace trigger and compact
  menu pass 16 targeted sidebar/localization tests, source formatting, TypeScript/production build
  and an isolated macOS desktop build.

- Native QA (`sh.uterm.desktop.qa.workspacetext`) verifies the text-only appearance, compact menu,
  click/Enter activation, arrow-key navigation and Escape dismissal with focus returned to the
  trigger. Windows runtime and narrow-sidebar menu acceptance remain pending.

### Active-tree coverage

- Active-tree validation: all 140 frontend/build-helper tests, formatting, localization,
  documentation checks, TypeScript/production build and the isolated macOS desktop build pass.
  Component coverage includes complete trees, pinned descendants without duplicates, workspace
  filtering and moves, section-specific folding, independent folder-state restoration, selection
  guards, removal protection and drag boundaries.

- Native QA (`sh.uterm.desktop.qa.activitytree`) verifies project migration into Active, root and
  Worktree terminal creation and selection, Worktree folding, disabled project removal, pinned
  projects remaining only in Active, long names at 248 and 176 pixel sidebar widths, retention with
  only a Worktree session, and returning to Pinned while hiding Active after the last session
  closes. Native drag ordering, save-conflict handling and Windows runtime behavior remain
  unverified.

- Existing large-chunk and Rust unused-code warnings remain.

### Project-menu coverage

- Linux component regression passes for independent submenu mounting, destination pointer events
  without outside dismissal, focus retention and keyboard return. TypeScript and production build
  pass. Linux Chromium with the actual menu component, application styles and fixture workspaces
  confirms visible destinations at 800×600 and 410×375 and verifies destination clicks. The current
  fix still requires macOS/Windows native WebView acceptance.

- Project-menu validation on macOS: 139 frontend/build-helper tests, formatting, localization,
  TypeScript/production build and an isolated desktop build pass. Component tests cover path copying
  and failure reporting, bilingual labels, keyboard expansion/return, destination selection, empty
  destinations and edge positioning.

- Native QA (`sh.uterm.desktop.qa.projectmenu`) verifies the removed entries, submenu layout and
  Escape behavior, copying the exact project path and moving a test project into another workspace
  while retaining its files. Windows/Linux native menu interaction and long-list scrolling remain
  unverified.

### Branch-picker coverage

- Branch picker regression tests cover editor save conflicts, deferred actions after repository
  changes, repeated requests, stale polling, Local/Remote groups, remote switching, context actions,
  missing upstreams, visible remote/authentication failures and keyboard dismissal. Backend tests
  use temporary local/bare repositories for unfetched remote listings, partial remote failures,
  narrow clone tracking, name collisions, branch-switch conflict protection, upstream push/pull,
  divergent history and force-push prevention.

- Pull coverage includes retaining unrelated staged, unstaged and untracked files both when already
  up to date and during a fast-forward, and rejecting file overwrites even when automatic stash is
  enabled in Git configuration.

- On macOS, `pnpm test` passes 274 frontend/build-helper tests with ten skips; `pnpm test:backend`
  passes 113 tests with nine default-ignored service/benchmark tests. TypeScript/production build,
  repository formatting, localization, documentation metadata/index and feature-guide formatting
  checks pass. The generated `docs/README.md` retains a pre-existing Prettier formatting warning.

- Native QA (`sh.uterm.desktop.qa.remotebranches`) verified both menu layouts, selecting an
  unfetched remote branch from a single-branch clone, creating its tracking configuration, pushing a
  test commit to a local bare remote, pulling a newer remote commit with file-list refresh, and
  fetching a new remote reference without changing the current branch. Native Pull with local
  changes, Windows/Linux runtime and authenticated network remotes still require acceptance testing.

- Existing large-chunk and Rust dead-code warnings remain.

### Clipboard coverage

- Clipboard validation on macOS: 137 frontend/build-helper tests, frozen dependency installation,
  formatting, documentation and localization checks, TypeScript/production build and an isolated
  desktop debug build pass. Native QA with bundle ID `sh.uterm.desktop.qa.clipboard` shows Chinese
  text pasted directly into a shell without a WebKit “Paste” confirmation or `NotAllowedError`
  banner.

- The installed app was not restarted. Native copy, multiline paste and live Agent clipboard
  acceptance remain pending; Windows and Linux runtime behavior was not retested on macOS.

- Existing large-chunk and Rust dead-code warnings remain.

### File-copy coverage

- File-copy validation on Windows: 135 frontend tests, 32 backend tests, TypeScript, production
  build and localization checks pass. The browser preview uses mocked filesystem commands; native
  integration remains unverified.

- The production build retains its large-chunk warning.

### Lifecycle and sanitization coverage

- Lifecycle regression tests cover successful versus failed/unknown Agent exits, repeated close
  failures and duplicate close requests. Windows process tests verify that installer cleanup
  terminates both its parent and child processes using an isolated Job Object; Unix uses an isolated
  process group and still needs native acceptance.

- HTML sanitization tests reject SVG `xlink:href` navigation as well as ordinary links. No Agent
  package installation is performed by these tests.

### Agent-installation coverage

- Agent installation and lifecycle validation: 133 frontend tests, 31 backend tests, 15
  local-service tests, production build, formatting and localization checks pass. A browser preview
  verifies the OpenCode installation panel and confirmation command.

- Tests do not install packages on the user's machine; native download/install/launch and macOS
  acceptance remain pending. The build still reports chunks over 500 kB.

### Panel drag boundaries

- Snap eligibility tests cover entering and leaving the threshold during a drag. Browser checks
  confirm release-to-collapse on the left; held-pointer highlight/reversal and native right-panel
  interaction still require runtime acceptance.

- Both panel minimum widths equal the 30 px collapse threshold. Layout tests verify 31 px remains
  visible and 30 px arms collapse during dragging; a browser check verifies left-panel resizing
  through 50 px to collapse without content spilling into the main area.

- Native right-panel acceptance remains pending.

- Sidebar browser acceptance verifies the 320 px drag limit and collapse on release within the
  threshold. Native macOS pointer acceptance remains pending.

### HTML-preview coverage

- HTML preview validation: 122 frontend tests, production build and localization checks pass. A
  browser run of the real file editor verifies full-document styles and content.

- See the static HTML preview section for native checks. [Static HTML preview](#static-html-preview)

### Performance measurements

- Performance validation: 119 frontend/build-helper tests, localization checks and the
  TypeScript/production build pass. The main JavaScript chunk measures 909.45 kB versus a 1,343.64
  kB baseline (approximately 32% smaller); this is startup chunk size, not total installer size.

- Total installer reduction and runtime CPU/RSS improvements have not been measured. Deferred-editor
  failure/recovery and offscreen PDF rendering still need desktop interaction checks; the >500 kB
  chunk warning remains.

### Localization coverage

- Localization validation on Windows: 119 frontend/build-helper tests, 29 backend tests and the
  TypeScript/production build pass. An isolated browser preview of the real settings components
  verifies English → Chinese → English without reload and the translated reset button.

- Component tests mock desktop APIs and terminal/PDF rendering; live native dialogs, tray
  interactions, authenticated provider states and macOS localization still require runtime
  acceptance. The running desktop app is not restarted for these checks.

### Theme coverage

- On macOS, 254 frontend/build-helper tests pass, with 10 optional/platform checks skipped. Coverage
  includes settings round-trips, invalid values, custom icon highlights and at least 7:1 secondary
  text contrast against the canvas, sidebar and surface in all six themes and both color modes.

- Repository formatting, localization/documentation checks, TypeScript/production build and an
  isolated desktop build pass. The production build retains its large-chunk warning.

- An isolated macOS Tauri app (`sh.uterm.desktop.qa.legibility`) runs the real App with temporary
  profiles and mocked desktop commands. Native inspection verifies Chinese dark and English light
  settings labels, navigation, reset and close buttons; heavier sidebar, toolbar and Git icons; and
  branch labels.

  Native inspection also covers Black, Paper and Clear Sky theme switching and readable navigation
  sidebars at 248 and 176 px. An existing browser check covers Ocean selection, Moss light rendering
  and persistence after reload.

- No real sessions or server connections are used. Native Windows/Linux inspection, the other
  themes' desktop appearance and custom interface fonts remain unverified.

### macOS integration scope

- Current macOS validation: frozen dependency installation, all 187 frontend/build-helper tests, 56
  standard backend tests plus four explicitly executed real Redis integration tests, 32
  local-session service tests, formatting, documentation/localization checks, TypeScript/production
  build, desktop compilation and an isolated ARM64 app build pass. Native feature-specific
  acceptance remains as recorded above; Windows/Linux runtime acceptance is not inferred from these
  macOS checks.

### Target-system checks

Automated checks cover state validation, session identity and layout, file recovery, input handling,
build helpers, Rust backend and local service behavior. Run the commands in the README on the target
OS.

### Windows integration scope

- Current Windows verification: frozen dependency installation, documentation/localization checks,
  163 frontend/build-helper tests (two platform-specific tests skipped), 18 local-service tests, 48
  backend tests, six release-helper tests and the TypeScript/frontend production build pass. The
  full frontend suite passes with test-file concurrency limited to four; the initial parallel run
  encountered Vite SSR loading timeouts.

- Backend tests and desktop compilation with the isolated identifier
  `sh.uterm.desktop.qa.release014` pass with single-job compilation, without restarting the
  installed app. Frontend, desktop configuration, Cargo manifest and lockfile versions agree; the
  versioned bilingual release body loads through `releaseNotes(tag)` and agrees with the
  Windows/macOS updater configuration without an override.

- Changed version files and both Cargo formatting checks pass. Native mouse, localization,
  signed-update and installer acceptance remain as recorded for each feature; build results do not
  establish runtime acceptance.

- Shortcut tests cover selection-dependent copying, Control interrupt passthrough, paste keys, macOS
  modifiers and composition/AltGr exclusion. Clipboard shortcuts in live Claude/Codex sessions still
  require interactive verification.

- The frontend build reports a bundle-size warning for chunks above 500 kB.

### Visual acceptance and platform limits

- The Windows app was built and visually inspected in a separate design-QA window. Browser checks
  cover the welcome page at 680×500 without overflow and light-palette rendering.

- Full keyboard, split-pane, file/editor/dialog and macOS visual acceptance remains unverified.

- Interactive Windows/macOS acceptance, installer execution, credential-dependent GitHub/provider
  calls and signed updates require separate runtime checks. Browser preview does not exercise
  desktop commands.

- Unix-only PTY tests do not run on Windows.

### Documentation checks

Documentation metadata, the generated index, Markdown formatting, heading structure and local
navigation links pass their checks. These checks validate documentation only and do not change the
runtime acceptance recorded for each feature.

## Database connections and optional components

### Database setup and visibility

The Databases section lists connections from all workspaces. It supports MySQL, PostgreSQL, Oracle
service-name, Elasticsearch and MongoDB. SQL databases open the SQL workbench; Elasticsearch and
MongoDB open the document workbench. Add a profile with the section's plus button, select it and
click Connect.

- The connection list and type picker use the same icon for each database engine. Hover over a
  connection to see its type, environment, name and address. The green ring indicates a live
  connection.
- The footer database icon independently shows/hides the section, retaining its connections, SQL and
  transactions. Connected, busy or dirty profiles cannot be edited or removed; referenced SSH
  profiles and workspaces are protected.

### Create, edit and test a connection

Click the plus button in **Databases**, or right-click a profile and choose **Edit database
connection**.

1. Select a database type on the left or at the top in narrow windows. Each type starts with its
   default port. Switching back restores that type's entries, including the password. Closing the
   dialog clears unsaved drafts.
2. Enter the host, port and authentication details. Leave the name blank to use the previewed name.
   Oracle requires a service name. Switching Elasticsearch authentication methods clears the
   password or API key you typed.
3. Check TLS, the CA certificate and the SSH tunnel. **Test connection** opens and closes a
   temporary connection and shows how long it took to connect. Editing the form clears the result.
   Input errors focus the affected field. If Java or a driver is missing, choose **Database
   components** in the message to manage installation.
4. Choose **Save connection** to save the selected type's profile. Testing does not save the
   profile, and you can save without testing. Clearing **Remember password** excludes the stored
   credential from tests and removes it when you save.

### Production database protection

In **Add database connection** or **Edit database connection**, choose **Environment**. The sidebar
and workbench show Dev, Test or Prod. Profiles without a label behave as Dev. Mark production
connections explicitly. To remove the Prod label, disconnect and enter the original name. This
setting covers SQL, MongoDB and Elasticsearch profiles.

- Production connections start read-only. Choose **Allow writes** or request temporary access from
  the block notice. Enter the connection name and a purpose of 1–200 UTF-16 code units. Blank text
  and control characters are rejected. The purpose is used only for confirmation and stays out of
  history and database requests. Access lasts ten minutes and can be revoked earlier. The desktop
  checks access when each operation starts. Expiry blocks new writes and commits. It does not cancel
  work in progress. A pending SQL transaction stays open for rollback or renewal. Renewing keeps the
  transaction intact.

- The SQL engine checks the whole requested batch before running it in write mode. Each `UPDATE` or
  `DELETE` needs a `WHERE` in its own scope. Comments, quoted text and filters in subqueries do not
  qualify. Type the requested verb to run `DROP` or `TRUNCATE`, including destructive `ALTER TABLE`
  clauses. Use the transaction buttons to commit or roll back. Dynamic SQL and procedural blocks are
  restricted. DDL can commit immediately.

- Columns and JSON properties with common credential, email, phone or identity names are masked in
  results, details, copies and result exports. **Reveal sensitive fields** requires the connection
  name and shows original values for up to 60 seconds. Switching connections or entering the AI
  workbench masks them again. Table and document edits require both write access and visible values.
  Masking preserves the original draft and prevents writing placeholders.

- Ordinary PostgreSQL arrays such as `{orange,blue}` and log messages such as `[INFO] shipped` stay
  visible in non-sensitive columns. If a value looks like JSON but cannot be parsed, the whole cell
  stays masked. The result footer counts these cells. Copies and exports match the masked view.

- **Activity** shows the current profile’s operation times, types and outcomes, including blocked
  requests. Up to 256 events across production connections remain in memory until exit. Activity
  excludes SQL text, credentials and row contents.

Use least-privilege database accounts. These checks cannot detect every side effect, a condition
matching every row, aliases hiding sensitive fields or secrets in free text. SQL drafts and the
session’s query history can include literal values.

### Database credentials

Profiles retain endpoint, database/service, username, verified TLS/PEM CA, optional system OpenSSH
target and opaque credential reference. Passwords remain in memory unless Remember password stores
them in macOS Keychain or Windows Credential Manager.

- Credentials bind to the configured endpoint, TLS trust and resolved SSH identity; changing those
  requires reentry. Secrets pass through worker stdin, never process arguments or diagnostics.

- Workspace schema 7 retains a backup when upgrading older data; older apps reject it rather than
  silently dropping database profiles.

### Java and driver components

The app bundles the SQL and MongoDB connection engine (38,382 bytes). Build checks verify the
source, checksum and JAR together. Connection restores missing or modified versioned cache copies
atomically.

- Main builds need no JDK. Java and vendor drivers remain optional and excluded from installers.

- The app validates an explicitly selected Java first, then detects working Java 17+ from JAVA_HOME,
  PATH and platform locations, then uses a managed runtime. Manage components in **Settings →
  Development tools → Database components** or the connection dialog. The SQL editor remains
  available when a component is missing.

- Install required components displays the missing download size and installs only selected
  dependencies. No automatic downloads or system Java changes occur.

- Online/offline installation requires catalog versions, exact sizes and SHA-256; the portable
  Temurin 21 runtime uses TUNA mirror packages. Archive extraction bounds paths, size and file
  count.

- Interrupted/cancelled downloads retain their prefix across restarts; Resume uses validated HTTP
  Range or restarts when unsupported. Verified complete packages are retained for installation
  retries; every reuse checks catalog size and SHA-256, online runtime archives are verified and
  extracted directly from the retained cache, while offline imports and driver replacement use
  separate temporary staging.

- Transient network/server failures allow at most three download attempts; cancellation,
  certificate, storage, missing-file and verification failures do not loop. Rate limits and server
  Retry-After guidance return a retry-later error.

- Each component offers Download manually beside Offline installation. Complete and partial caches
  use the same bounded cleanup policy as update caches.

- Uninstall retains profiles and is disabled while a database connection is open.

### Database TLS and SSH

Direct TCP, verified TLS and existing OpenSSH profiles are supported. Tunnels use a
destination-restricted loopback SOCKS proxy with a one-time authentication token; JDBC retains the
original hostname for certificate verification.

- TLS uses the selected Java trust store or provided PEM CA without disabling hostname checks.
  MySQL/PostgreSQL use official JDBC drivers; Oracle uses JDBC Thin service names.

- SID, Wallet/cloud presets, arbitrary JDBC URLs, custom driver imports and server installation are
  unavailable.

### Elasticsearch and MongoDB document workbench

Add a connection from Databases and choose Elasticsearch or MongoDB. Elasticsearch defaults to port
9200 and accepts username/password or an encoded API Key. MongoDB defaults to port 27017 with a
separate authentication database, defaulting to `admin`. Leave credentials empty for services that
permit anonymous access.

For Elasticsearch, Host address accepts a domain, IP address or HTTP/HTTPS root URL. Leaving the
field, testing or saving a connection extracts the URL's host, port and TLS setting. For example,
`https://es.example.com` becomes host `es.example.com`, port `443` and enabled TLS;
`http://127.0.0.1:9200/` retains port `9200` without TLS. A URL without an explicit port uses `443`
for HTTPS or `80` for HTTP. Entering only a host retains the separate port and TLS settings.

URLs cannot contain credentials, index paths, query parameters or fragments; enter authentication
and the default index in their separate fields. Invalid addresses and ports show specific errors.
Saved profiles and desktop commands continue to use separate host, port and TLS fields.

- Elasticsearch reuses the built-in HTTP client without Java or driver downloads. Install MongoDB's
  pinned Sync, Core and BSON drivers on demand through Database components: 2,779,903 bytes in
  total. These drivers and the optional Java runtime stay outside the main installer.

- MongoDB uses one host and port with `directConnection=true`. Standalone servers and directly
  reachable replica-set members are supported; SRV, multiple-host discovery, sharded routing
  configuration and arbitrary connection URIs are unavailable. SQL transactions, grid editing and
  execution plans do not apply to document connections.

#### Browse and query documents

1. Connect and select a database and collection, or specify one Elasticsearch index. Refresh objects
   loads at most 500 names; you can also enter an authorized name directly.
2. Enter an Elasticsearch Query DSL body such as `{"query":{"match_all":{}}}` and inspect index
   Mapping. For MongoDB, enter `{"filter":{},"sort":{"_id":1}}` with an optional `projection`, or
   use `{"pipeline":[{"$match":{}}]}` for read-only aggregation.
3. Click Run query or press Ctrl/Cmd+Enter. Each page contains at most 50 documents within the first
   10,000 results. Pagination reissues the query without a snapshot. After editing a query, run it
   again from the first page before using pagination. Elasticsearch pagination fields including
   `from`, `size` and `search_after` are managed by the workbench and cannot be supplied in the
   query.

Query results and the document editor use regular-weight monospace text. An outline marks the
selected result.

MongoDB uses canonical Extended JSON to preserve ObjectId, dates and numeric types. Queries, edits
and exports retain JSON text without frontend number reserialization. Aggregation rejects `$out`,
`$merge` and server JavaScript operations, including nested pipelines. Elasticsearch preserves large
integers; source-filtered documents cannot be replaced or deleted.

- Queries and individual documents are limited to 262,144 characters, page documents to about 1 MiB,
  Elasticsearch documents plus additional metadata to 2 MiB, and transport to 8 MiB. Excess results
  fail explicitly instead of allowing edits to truncated documents. Server query budgets are 30
  seconds; Cancel query and disconnect closes the connection and retains drafts.

- Save JSON saves the current query; Export page JSON exports only loaded documents. Query and
  document drafts stay in memory. Hidden workbenches retain connections and drafts; switching
  targets or documents requires confirmation before discarding unsaved document changes. Exit guards
  cover both draft types.

Use **Filter loaded objects** to narrow the list of collections or indices without changing the
target or sending a request. The footer shows the range of loaded documents. When you edit the
query, a reminder identifies the previous results until you run the query again.

For MongoDB and Elasticsearch, **Generate query** prepares a JSON query. Review it and choose
**Replace query draft** to put it in the editor. Run the query manually.

#### Document writes and connection protection

Connections start read-only. Enable editing to create documents or replace/delete a selected query
result; each write requires confirmation. Writes take effect immediately without commit, rollback or
automatic retries. MongoDB account permissions and Elasticsearch server permissions still apply.

- Replacement and deletion check for conflicts. Elasticsearch sends the original sequence number and
  primary term; MongoDB matches `_id` and the entire original document with BSON types preserved.
  Changed documents, incomplete projections or transformed aggregation results can fail the check,
  retaining drafts for review. MongoDB replacement cannot change `_id`.

- TLS verifies certificates and hostnames, with optional PEM CA files. Both reuse the authenticated
  loopback-only SSH SOCKS channel, restricted to the configured endpoint; MongoDB does not discover
  additional nodes. Passwords and API Keys can use the existing system credential store, bound to
  endpoint, authentication method/database, TLS trust and SSH identity.

- Timeouts or lost connections can leave write results unknown. Reconnect and check server state
  before trying again. Fixed diagnostic codes avoid echoing documents or credentials from vendor
  errors. Connections and handshakes share the existing eight database slots; document connections
  do not create SQL browsing workers.

Protocol references:
[Elasticsearch Search API](https://www.elastic.co/docs/api/doc/elasticsearch/operation/operation-search),
[MongoDB Extended JSON](https://www.mongodb.com/docs/drivers/java/sync/current/data-formats/document-data-format-extended-json/)
and [MongoDB SOCKS5](https://www.mongodb.com/docs/drivers/java/sync/current/security/socks/).

### Object browsing and menus

Expand a catalog or schema to load its tables and views. The browser shows counts for each group and
folds system objects. **Filter loaded objects** matches catalog and schema names and searches loaded
objects even in collapsed groups. Press Enter for a single matching object or Escape to clear the
filter. Searching does not load unopened catalogs or schemas.

Right-click a table or view, or use its **⋯** button, to open the object menu.

- Double-click, Enter or View data opens the current table's Data/Structure views without replacing
  SQL. Object menus open beside their table's action button, stay within the window and open upward
  near the bottom, outside the scrolling tree's clipping area.

- View data, View structure and Generate SELECT remain available for tables at the bottom of a long
  list. Only one object menu opens at a time.

- Outside pointer input, Escape, scrolling the tree, resizing, losing window focus or hiding the
  browser/workbench closes it; Escape returns focus to its trigger. Arrow keys and Home/End navigate
  the actions.

- Generate SELECT quotes actual names and confirms replacing an unsaved draft. Metadata treats `%`
  and `_` literally.

- Eight loaded namespace groups are cached per workbench, with up to 500 metadata rows per request.

### SQL tabs and execution scope

Up to eight SQL query tabs retain separate drafts, undo, selections and results during this run. All
tabs explicitly share one connection and transaction. The header identifies the connection and
access mode. Press Enter in the password field to connect.

- The scope selector sits beside **Execute SQL**. Narrow toolbars show icons with tooltips for
  formatting, plans, history, saving, copying and discarding edits. Starting a batch clears the
  previous output. If a statement fails, completed results from the current batch remain available
  while connected.

- Execute SQL runs the selection or caret statement by default; the scope selector also offers
  current/selection/all. Ctrl/Cmd+Enter uses automatic scope; Ctrl/Cmd+Shift+Enter runs all.

- Batches contain at most 100 statements, execute sequentially and stop on the first failure.
  Statement boundaries understand MySQL strings/comments, PostgreSQL dollar quotes/nested comments
  and Oracle alternative quotes.

- DELIMITER scripts and Oracle procedural blocks are rejected rather than split incorrectly.
  Commented SELECT and nonwriting WITH queries work read-only; mutating CTEs, locks and ambiguous
  MySQL backslash-quote strings require editing.

- Server account permissions remain authoritative.

### Completion, formatting and SQL drafts

Completion uses the selected dialect and loaded object/column names. Formatting changes whitespace,
retains identifier case, literals, comments and compound operators, and has its own undo step.

Line comments keep the following line break even before punctuation. If formatting changes a token
or a statement separator, the original selection stays in place.

- Format a selection or the entire draft. Numeric server error positions/lines support Jump to
  failed statement; otherwise it jumps to that statement's start.

- Vendor error messages and SQL values are not returned in diagnostics. History retains the latest
  50 attempts within 262,144 SQL characters in memory; restore confirms replacing an unsaved draft,
  and Clear removes history.

- Search **Query history** by SQL text. Choose **Open in new query** to keep the current draft and
  load the statement in a separate tab. Opening an entry does not execute it. Close a tab first if
  all eight are in use.

- Restart recovery is unavailable. Each SQL draft is limited to 262,144 characters; each tab retains
  up to four recent result sets within a two-million-cell-character cache budget.

- Disconnection clears results, while SQL drafts remain. Copy SQL and Discard SQL changes are flat
  toolbar buttons; copy retains draft protection and discard requires confirmation.

- Save SQL clears that draft's guard only after the selected file is written.

### Result-grid layout and filtering

Hide/resize the object browser and resize the editor/result split with pointer or focused arrow
keys. Choose **Expand results** to hide the SQL editor. Use **Restore editor** or press Escape to
return. Execution shortcuts are inactive while the editor is hidden. Toolbars scroll horizontally
when needed. The footer shows the loaded row range for paged results. Paging retains the selected
statement in a batch.

- Column headers and row numbers stay fixed while scrolling, with opaque backgrounds covering the
  cells beneath them. When columns exceed the result viewport, a visible horizontal scrollbar at its
  bottom lets you drag to additional columns without scrolling to the last row.

- The grid renders visible rows and columns rather than a complete wide table. Drag/Shift-arrow
  selection, row selection, Ctrl/Cmd+A/C, TSV copying with optional headers and adjustable column
  widths are supported.

- Double-click/Enter inspects the complete loaded value as literal text. NULL differs from empty
  text; truncated values are never fetched in full.

- **Filter this page** searches the loaded rows including drafts and shows the match count. **Server
  filter** issues a prepared table query. Press Enter in the value field to apply it. Equality,
  comparison, literal substring and NULL conditions apply before paging. Clearing the filter resets
  its controls. Another table opens without the previous table's conditions.

- Pages use primary-key order when available and rerun the query; they do not hold a snapshot or
  count the entire table.

- Read-only MySQL and PostgreSQL table views use the last primary key on each page to fetch the next
  200 rows and check for another row. Supported native integer and variable-length text keys can be
  combined. Enums and unrecognized native types use bounded offset paging even if the driver reports
  a text column. Each worker keeps up to 50 boundaries for one table and filter set. Changing
  filters or reloading the first page resets the boundaries. Missing boundaries, unsupported keys,
  other engines, editable transactions and custom SQL use the bounded offset path.

### SQL query activity

In **SQL → Active query**, view the current tab, statement category, batch progress and time elapsed
for SQL issued by this workbench on this connection. Cancelling closes the connection. Check the
server separately to determine the outcome of any write.

### Read-only workers and cancellation

Connections start read-only. In this mode browsing reuses the existing worker and rolls back reads;
enabling editing opens an independent read-only browser worker only when needed, so browsing never
settles SQL writes.

- Turning editing off releases that auxiliary worker. Disconnect closes both.

- The eight-worker limit includes owners, auxiliary browser workers and opening connections: eight
  read-only workbenches or four using both workers fill it. Browser-worker failure preserves the SQL
  connection and transaction; retry opens a fresh browser worker.

- SQL reply timeout/confirmed loss closes the connection and retains drafts. Queries have a
  30-second server timeout and a 40-second reply deadline.

- Cancel query deliberately closes the connection; connection-preserving driver cancellation remains
  deferred because write outcomes must stay explicit. Uncertain writes are never retried
  automatically.

### Editing tables and transactions

Enable editing to execute other SQL after confirmation. Commit and Roll back explicitly settle the
shared transaction; DDL may commit automatically.

- The pending indicator is conservative, including SELECT in editing mode. Editable table grids
  require an ordinary table, non-null primary key, supported scalar columns and transaction support
  (InnoDB for MySQL).

- Views, missing primary keys, BLOB/CLOB/vendor-specific columns and nontransactional tables stay
  read-only; arbitrary SQL query results are also read-only. Primary keys/generated columns cannot
  be updated; generated insert values are omitted.

- Double-click a writable cell or use Edit cell, distinguish NULL from text, then Stage cell change.
  Add row and Delete/Restore current row create drafts.

- At most 100 row changes and 768 KiB of draft payload are retained; values are limited to 16,384
  characters. Rows with truncated values cannot be edited or deleted.

### Applying drafts and recovering failures

Preview table changes shows generated SQL with placeholders and bound parameters. Apply to
transaction locks rows by primary key and compares original scalar values; stale/deleted rows or
changed table metadata fail visibly.

- A failure rolls back this batch's savepoint, retaining drafts and earlier SQL writes. The batch
  has a 25-second execution budget before its bounded refresh.

- Successful apply displays the current transaction's data and still requires Commit; Roll back
  restores committed data. Refresh, server filtering, export and paging cannot replace unapplied
  table drafts; switching tables, disconnecting or discarding requires confirmation.

- Unexpected connection loss retains the table snapshot and drafts for inspection, but requires
  reconnecting and checking server state before reuse. Quit/update guards cover all SQL and table
  drafts, active work and transactions, revealing hidden workbenches that require action.

### Export and execution plans

Export CSV/JSON writes only the loaded page through a native save dialog, with an 8 MiB output limit
and atomic save. CSV uses UTF-8 BOM, quoted fields, `\N` for NULL and spreadsheet-formula
protection; JSON preserves column descriptors, precision strings, NULL, binary and truncation
markers.

- Export excludes unapplied grid drafts and does not query all rows. Execution plan explains one
  selected/current read query without ANALYZE.

- MySQL uses EXPLAIN and PostgreSQL uses EXPLAIN (FORMAT JSON). Oracle requires editing plus
  PLAN_TABLE/DBMS_XPLAN permissions; it uses a savepoint to remove plan rows without settling
  earlier writes.

- PostgreSQL/Oracle live acceptance remains pending.

### Result and memory limits

Result limits: 256 columns, 200 rows per page, offset at most 10,000, 16,384 text characters or
4,096 binary bytes per cell, 1,048,576 serialized-cell characters and 8 MiB transport. Numerics
remain strings and binary is Base64.

- Each JVM has a 192 MiB heap cap; drivers may buffer data internally, so these result limits are
  not process RSS guarantees. History, drafts and result caches stay in memory unless explicitly
  saved/exported.

- Development JDKs, Cargo targets, test databases and node_modules never enter installers.

### Database validation

#### SQL formatting and transaction checks

On Linux, the original and formatted queries returned the same two columns and values on a
disposable MySQL 8.4 server. Dialect tests cover commas, periods, closing parentheses, semicolons
and multiple statements. Java 21 checks covered the database bridge, direct and proxied MySQL
connections, transaction conflicts and savepoints. PostgreSQL and Oracle formatting was checked at
the token level.

#### Production protection checks

- An isolated Linux desktop connected to a disposable MySQL 8.4 database. The check verified
  masking, temporary reveal, connection name checks, whole-batch rejection of a condition hidden in
  a comment and typed `DROP` confirmation. After the full ten-minute write window, the commit
  control was disabled. Renewal preserved the pending edit. Rollback restored both original rows,
  verified from a separate connection. The activity list omitted statement text.
- A disposable PostgreSQL 16.11 server verified read-only mode, rejection of unrestricted writes
  including a writable CTE, scoped updates, typed `TRUNCATE` confirmation and rollback through the
  bundled JDBC worker. An isolated desktop displayed PostgreSQL arrays and log text while masking
  email, a nested phone field and incomplete JSON. All five fields matched across the system
  clipboard and the CSV and JSON files saved through the native dialogs. Automated checks covered
  nested document masking, clipboard and export contents, retaining the original document for
  conflict checks and ignoring late reveal responses after switching views.
- Native Windows and macOS checks and production protection against live Oracle, MongoDB and
  Elasticsearch servers remain open.

#### Java and MySQL checks on Linux

The bundled worker passed composite-key pagination, SQL guard and JSON checks with JDK 21. A
disposable MySQL 8.4 database verified direct and authenticated SOCKS connections. Independent
sessions confirmed that pending edits stay private, committed edits become visible, stale edits fail
and a failed batch rolls back to its savepoint. The fixture used a generated database and
credentials. These checks do not cover other database engines.

#### Connection dialog checks

An isolated Linux x64 desktop app with sample connections and simulated MongoDB results showed
matching icons for all five engines in the sidebar and dialog. Both the Chinese dark window and the
narrow English light window used regular weight for connection names, type labels and JSON,
including selected rows. Native macOS and Windows rendering remains unverified.

Linux Chromium checks with simulated desktop commands covered Chinese and English, light and dark
themes, narrow windows, creation from the welcome page, keyboard type selection, error focus,
component management access and saving. Automated tests cover draft isolation, authentication
changes, clearing test results and disconnect failures. These checks did not exercise live
databases, SSH tunnels, system credential stores or native WebViews.

#### Workbench interaction checks

Linux Chromium checks with simulated desktop commands covered SQL execution, switching between data
and structure, server filters, expanding and restoring results, opening history in another tab and
document search. Automated tests also cover collapsed object search, editing safeguards, switching
tables, paging within a batch and pending query edits. These interaction checks used fixtures and do
not verify live services or native WebViews.

Linux Chromium checks with simulated database replies verified the Chinese toolbar at full width and
the English toolbar at a narrow width. In both layouts, **Format SQL** follows the scope selector
before and after connecting. The checks also covered running a query and opening a new tab.

#### Read-only table paging checks

On Linux, PostgreSQL 16.11 and MySQL 8.4.13 returned all 450 rows in the same order as offset paging
for composite keys containing a VARCHAR or an enum. A PostgreSQL domain also passed. Captured
statements confirmed that VARCHAR keys use the last key and enums and the domain use offsets.

On Linux, MySQL 8.4 and PostgreSQL 16 each served 51 consecutive pages from a temporary 25,555-row
table with a composite integer key. On page 51, `EXPLAIN ANALYZE` showed an index read of 201 rows
on both engines. Tests covered backward paging, filter changes, inserts and deletes between reads
and a table without a primary key. Execution plans depend on schema, filters and data distribution.

#### Elasticsearch address checks on macOS

- All 287 frontend/build-helper tests pass, with ten optional checks skipped. Address and dialog
  regressions cover HTTP/HTTPS default and explicit ports, IPv6, retained manual settings, rejected
  URL options/credentials, normalized connection tests and credential saves, default names and
  unchanged SQL URL restrictions. IPC replies are simulated and credentials are not stored in the
  system keychain during these tests.
- TypeScript, localization, formatting, documentation checks, local-session and backend suites,
  production and isolated desktop builds pass. The production build retains its existing large-chunk
  warning.
- The isolated macOS app (`sh.uterm.desktop.qa.esaddress`) verifies the Chinese connection dialog,
  HTTPS host/port normalization, explicit port retention and visible path errors without clipping
  the dialog controls. The installed app was not restarted. No credentialed Elasticsearch deployment
  was contacted; Windows/Linux runtime acceptance remains pending.

#### Document database checks on Windows

- The ordinary `pnpm test` suite passes with 241 tests and 11 opt-in/platform skips. A separate run
  enabling the MongoDB driver wire fixture passes both document-database tests. The final 19 focused
  frontend checks pass, including query-change pagination protection and retained drafts. Backend
  validation passes with 104 tests and six opt-in skips; the local-session service passes 26 tests.

- Focused checks cover exact JSON/BSON numbers, ObjectId, NULL, nested aggregation write guards,
  default read-only access, explicit write confirmation, original-document conflicts, encoded
  Elasticsearch document IDs, sequence/primary-term conditions, projection protection and bounded
  pagination and disconnecting an in-flight Elasticsearch request. The MongoDB fixture uses the real
  pinned Java driver against a disposable loopback protocol server; it does not connect to an
  existing database.

- Frozen dependency installation, TypeScript/production build, bundled-engine verification and
  `pnpm desktop:check` pass. Database source formatting and the global localization check pass.
  Documentation metadata/index and changed Markdown formatting pass. Production builds retain the
  existing large-chunk warning.

- Isolated Windows applications (`sh.uterm.desktop.qa.documents` and `.documents.narrow`) use the
  real workbench with simulated replies to inspect Elasticsearch and MongoDB queries, 40 object
  names, 50-document pages, immediate-write confirmation, Chinese/English switching and light/dark
  appearances. The 1,000-pixel window and the 640-pixel narrow window keep query and pagination
  controls usable; the narrow layout retains the pagination bar while results scroll.

- These fixtures do not establish acceptance against live Elasticsearch/MongoDB deployments,
  authenticated TLS/SSH servers or native credential/export dialogs. macOS/Linux runtime acceptance
  remains pending. The installed application and existing database services were not restarted.
  Java, MongoDB drivers and database servers remain outside the main installer; an isolated final
  installer-size comparison has not been measured.

#### Grid-scrolling checks on macOS

- Grid scrolling validation on macOS: 209 frontend/build-helper tests pass, with eight optional
  checks skipped. The isolated native app (`sh.uterm.desktop.qa.dbgrid`) uses simulated 256-column,
  200-row results to verify fixed opaque headers and row numbers, visible draggable bottom
  horizontal scrollbars, access to the final column and retained pagination at 900×600 and 640×420.

- Both light and dark appearances are inspected after scrolling. Formatting, localization,
  TypeScript/production build and isolated desktop builds pass; production builds retain the
  existing large-chunk warning.

- This validates the WebView layout rather than a live database connection. Windows/Linux runtime
  acceptance of this scrolling layout remains pending.

#### Object-menu checks on macOS

- Object-menu validation on macOS: 209 frontend/build-helper tests pass, with eight optional checks
  skipped. A focused 40-table regression covers bottom/right edge positioning, all three actions on
  the final table, one open menu, keyboard focus/navigation, scroll/resize/blur dismissal and
  cleanup when hidden, disabled, collapsed or unmounted.

- Formatting, localization, TypeScript/production build and the isolated macOS QA application build
  pass. Native QA (`sh.uterm.desktop.qa.dbmenufix`) at 900×600 verifies the menu opening upward on
  the final table of a 39-table list and all three actions targeting `user_roles`, using the real
  workbench with simulated database replies.

- This validates WebView interaction, not a live database connection. Production builds retain the
  existing large-chunk warning.

- Windows/Linux runtime acceptance of menu positioning remains pending.

#### Database automated checks on Windows

- Validation on Windows: 200 frontend/build-helper tests pass and ten opt-in/platform checks skip;
  69 backend tests and 22 local-session service tests pass, with four opt-in Redis tests ignored.
  Focused regressions cover SQL dialect boundaries/read-only guards, formatting (including Unicode
  prefixes, variables and compound operators), NULL/precision/CSV safety, draft coalescing, bounded
  wide-grid rendering and keyboard navigation, menu dismissal, retained SQL/results and transaction
  guards.

- An explicitly enabled write suite passes using uniquely named tables in a disposable loopback
  MySQL 5.7.33 schema on port 33379. It verifies bound Unicode/quoted values, preview, observer
  isolation, commit/rollback, duplicate-key batch rollback preserving earlier SQL, stale-row
  rejection, literal filters, insertion/deletion, read-only table restrictions and EXPLAIN.

- Java probes verify independent SQL guards and allocation-free JSON length accounting; real
  read-only MySQL checks pass directly and through authenticated SOCKS.

#### Database native checks on Windows

- The isolated native Windows app (`sh.uterm.desktop.qa.dbmenus`, local Java 21) verifies batch
  execution shortcuts without modifying SQL, query/result retention across tabs, formatting undo,
  in-memory history, loaded-table completion, outside-click/Escape menu dismissal and focus, staged
  cell editing, parameter previews, apply and rollback. Table viewports at 1280×800, 900×600 and
  640×420 keep the result footer visible.

- Turning editing off removes the auxiliary Java worker (two workers become one). An idle two-second
  snapshot records no CPU increase for the app/Java workers: the app main process is about 47 MiB
  RSS and Java workers about 66–68 MiB each; these exclude WebView subprocesses and do not establish
  peaks.

- Frozen installation, TypeScript/production build, pinned-JDK engine verification, isolated desktop
  build, changed-source formatting, localization and documentation checks pass. Production builds
  retain the existing large-chunk warning.

- New native export-save dialogs, macOS UI, PostgreSQL/Oracle live servers and complete database
  SSH/TLS acceptance remain unverified; authenticated SOCKS does not establish full SSH acceptance.
  The installed app/database service was not restarted.
