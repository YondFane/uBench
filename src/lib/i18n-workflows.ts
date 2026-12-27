export const workflowMessages: Record<string, string> = {
  "API 调试": "API client",
  不自动跟随重定向: "Redirects are not followed",
  "二进制响应，无法以文本显示。": "Binary response. Text preview is unavailable.",
  "仅上传当前项目中的文件，合计最多 8 MiB。": "Choose files in this project, up to 8 MiB in total.",
  "仅保留本次运行的请求模板，不记录响应。":
    "Request templates are kept for this session only. Responses are not recorded.",
  "仅支持单条 cURL 请求及常用方法、请求头和请求体参数。":
    "Import one cURL request using common method, header and body options.",
  "请使用 name=value 格式的 Cookie，不支持导入 Cookie 文件。":
    "Provide cookies as name=value pairs. Cookie files cannot be imported.",
  "令牌仅保留在内存中。其他认证方式可在请求头中填写。":
    "The token stays in memory. Use headers for other authentication methods.",
  "传输失败。请检查网络和服务端状态。": "Transfer failed. Check the network and server status.",
  "使用当前环境的 Bearer Token": "Use this environment’s bearer token",
  选择环境: "Select environment",
  "此请求的环境已移除。请先在上方重新选择环境。":
    "This request’s environment was removed. Select an environment above.",
  "确认将环境 {p0} 的令牌用于 {p1}？": "Use the token from {p0} for {p1}?",
  确认授权: "Allow token",
  不使用令牌: "Omit token",
  "请先填写有效的请求地址和环境变量。":
    "Enter a valid request URL and any required variables first.",
  保存收藏: "Save favorite",
  "关闭请求 {p0}": "Close request {p0}",
  "内容过大。文本上限为 1 MiB，上传合计最多 8 MiB。":
    "Content too large. Text is limited to 1 MiB and uploads to 8 MiB in total.",
  切换环境: "Switch environment",
  原文: "Raw",
  参数: "Params",
  发送: "Send",
  发送请求后在这里查看响应: "Send a request to see the response",
  取消请求: "Cancel request",
  "变量名无效或重复，请检查环境配置。":
    "Check the environment for invalid or duplicate variable names.",
  "启用第 {p0} 行": "Enable row {p0}",
  响应: "Response",
  响应体为空: "Empty response body",
  响应头: "Response headers",
  "响应超过 2 MiB，仅显示开头部分。": "Response exceeds 2 MiB. Showing the beginning only.",
  "在请求中用双花括号引用变量。变量仅本次运行有效。":
    "Use double braces for variables. They last for this session only.",
  复制失败: "Copy failed",
  导入格式: "Import format",
  导入请求: "Import",
  尚未收藏请求: "No favorites yet",
  "已取消等待，请核对服务端是否已处理请求。":
    "Stopped waiting. Check whether the server processed the request.",
  已复制: "Copied",
  我的收藏: "Favorites",
  "按名称、地址或方法筛选": "Filter by name, URL or method",
  "支持 JSON 格式化、原文和响应头": "Inspect formatted JSON, raw text and headers",
  收藏名称: "Favorite name",
  收藏请求: "Save as favorite",
  新增环境: "Add environment",
  新建请求: "New request",
  "无法保存收藏，请检查存储空间。最多 50 条、共 1 MiB。":
    "Could not save favorites. Check available space. Limit of 50 entries and 1 MiB total.",
  "无法准确读取 YAML 中的数字 {p0}。请用 JSON 导入，或将 ID 写成字符串。":
    "Cannot read the YAML number at {p0} precisely. Import JSON or quote the ID as a string.",
  "无法解析 OpenAPI 文档，请检查版本和 paths。":
    "Could not parse the OpenAPI document. Check the version and paths.",
  "无法读取收藏，原有数据已保留。": "Could not read favorites. Existing data was preserved.",
  无请求体: "No body",
  暂无请求历史: "No request history",
  更新同名收藏: "Replace existing favorite",
  "最多同时打开 8 个请求，请先关闭一个标签。": "Up to 8 requests can be open. Close a tab first.",
  未命名环境: "Unnamed environment",
  未完成: "Incomplete",
  格式化: "Pretty",
  "正在处理其他请求，请稍后重试。": "Other requests are in progress. Try again shortly.",
  "正在等待响应…": "Waiting for a response…",
  "没有找到可导入的请求，请检查格式。": "No requests found. Check the import format.",
  添加缺少的变量: "Add missing variables",
  环境: "Environment",
  环境名称: "Environment name",
  移除环境: "Remove environment",
  "移除第 {p0} 行": "Remove row {p0}",
  "第 {p0} 行值": "Row {p0} value",
  "第 {p0} 行名称": "Row {p0} name",
  筛选请求: "Filter requests",
  粘贴请求定义: "Paste request definition",
  解析请求: "Preview requests",
  认证: "Auth",
  "请先填写环境变量 {p0}。": "Set the {p0} environment variable first.",
  请先选择项目: "Select a project first",
  "请删除重复的 Authorization 请求头。": "Remove the duplicate Authorization header.",
  "请在当前环境中填写 Bearer Token。": "Enter a bearer token for this environment.",
  "请在请求体中手动选择项目内的文件。": "Select a project file manually in the request body.",
  "请填写有效的字段名。": "Enter a valid field name.",
  "请求 {p0}": "Request {p0}",
  请求体: "Body",
  "请求体不是有效的 JSON。": "The request body is not valid JSON.",
  请求体格式: "Body type",
  "请求体格式会自动设置内容类型。": "The body type sets Content-Type automatically.",
  请求内容: "Request body",
  请求历史: "History",
  请求地址: "Request URL",
  请求头: "Headers",
  "请求头格式无效，最多 100 项、共 64 KiB。":
    "Invalid headers. Use at most 100 entries and 64 KiB in total.",
  请求方法: "Method",
  "请求方法无效，GET 和 HEAD 不支持请求体。":
    "Invalid method. GET and HEAD do not support request bodies.",
  "请求模板将明文保存在本机。环境变量、Bearer Token 和上传路径不会保存。请将正文和地址中的私密信息改用变量。":
    "Templates are stored in plain text on this device. Environment values, bearer tokens and upload paths are excluded. Replace sensitive data in the body and URL with variables.",
  "无法自动检查正文。我已核对预览，确认将正文原样保存在本机。":
    "The body could not be checked automatically. I reviewed the preview and agree to save the body as shown on this device.",
  "请求超时。请检查服务端状态后再重试。":
    "Request timed out. Check the server status before retrying.",
  "请移除由客户端管理的请求头，例如 Host、Content-Length、Accept-Encoding 或上传时的 Content-Type。":
    "Remove client-managed headers such as Host, Content-Length, Accept-Encoding or Content-Type for multipart uploads.",
  "请输入有效的 HTTP 或 HTTPS 地址，地址中不能包含登录凭据。":
    "Use an HTTP or HTTPS URL without embedded credentials.",
  "请选择当前项目内的普通文件，确认文件仍存在且可以读取。":
    "Select a readable file inside the current project.",
  读取当前编辑器: "Use active editor",
  "超时时间应为 1 到 120 秒。": "Timeout must be between 1 and 120 seconds.",
  "超时（秒）": "Timeout (s)",
  返回请求: "Back to request",
  "这些参数会附加到地址已有的查询参数之后。":
    "These parameters are appended to any query in the URL.",
  "连接失败，请检查服务地址、端口、网络和 TLS 证书。":
    "Connection failed. Check the URL, port, network and TLS certificate.",
  "选择格式以添加请求体。": "Select a format to add a request body.",
  "选择请求后在新标签打开。请核对地址与参数，导入时不会发送请求。":
    "Choose a request to open in a new tab. Review the URL and parameters before sending. Importing sends nothing.",
  选择项目文件: "Choose project file",
  "最多支持 12 个环境，请先移除一个。":
    "Remove an environment before adding another. Up to 12 are supported.",
  "Java 和 Python 复用运行面板中保存的配置。前端可按子目录选择脚本。":
    "Java and Python use saved run settings. For web projects, choose a package and script.",
  "{p0} 副本": "{p0} copy",
  "{p0}/{p1} 运行中": "{p0}/{p1} running",
  "一组服务，一次启动": "Start related services together",
  一键启动: "Start group",
  "仅启动可信项目。运行中的服务不会随面板关闭而停止。":
    "Only start trusted projects. Services keep running when the panel closes.",
  "从当前工作区选择项目或工作树。": "Choose a project or worktree in this workspace.",
  "使用本机 HTTP GET，收到 2xx 后继续。端口仅用于检测。":
    "Wait for a local HTTP GET to return 2xx. This check does not set the service port.",
  "依赖服务 {p0} 已退出。": "Dependency {p0} has exited.",
  仍在运行: "Still running",
  保存并启动: "Save and start",
  "保存服务组失败。请检查存储空间或其他窗口的修改，运行中的进程可在运行面板里停止。":
    "Could not save the group. Check storage space and changes in other windows. Use the run panel to stop active processes.",
  "健康检查超时，最后一次返回 HTTP {p0}。": "Health check timed out. Last response was HTTP {p0}.",
  "健康检查超时，请检查路径 {p0} 和服务响应时间。":
    "Health check timed out. Check {p0} and the service response time.",
  健康检查路径: "Health check path",
  "健康检查需要端口和以 / 开头的本机路径，超时时间为 1 到 600 秒。":
    "Enter a port, a local path starting with / and a timeout from 1 to 600 seconds.",
  "删除服务组 {p0}？项目和运行配置将保留。":
    "Delete group {p0}? Projects and run settings will be kept.",
  删除组: "Delete group",
  前端目录: "Package folder",
  取消后续操作: "Cancel remaining steps",
  可选: "Optional",
  "同一项目不能重复添加相同的运行任务。": "Each run task can appear only once per project.",
  启动环境: "Run environment",
  复制组: "Duplicate",
  "已取消后续操作，已经启动的服务保留运行。":
    "Remaining steps cancelled. Services already started will keep running.",
  "已有其他任务占用此运行配置。请在运行面板中检查，原任务未受影响。":
    "Another task is using this run configuration. Review it in the run panel. It was left running.",
  开发环境: "Development",
  "强制结束此组启动的所有进程？未写入的数据可能丢失。":
    "Force stop all processes started by this group? Unsaved data could be lost.",
  当前环境的临时变量: "Temporary variables for this environment",
  打开运行面板: "Open run panel",
  "找不到 {p0} 对应的项目，请重新选择。": "Project unavailable for {p0}. Select a project again.",
  "按列表顺序启动，优先满足依赖。停止时顺序相反。":
    "Start in list order with dependencies first. Stop in reverse order.",
  放弃更改: "Discard changes",
  新建组: "New group",
  新服务组: "New service group",
  "服务依赖不存在或形成循环，请调整依赖关系。": "Check for missing or circular dependencies.",
  服务名称: "Service name",
  服务组: "Services",
  "服务组已保存。": "Group saved.",
  "服务组已停止。": "Group stopped.",
  "服务组已启动。": "Group started.",
  "服务组配置无法读取，原数据已保留。":
    "Could not read service groups. The saved data is preserved.",
  服务配置: "Service settings",
  未启动: "Idle",
  检查中: "Checking",
  正在停止: "Stopping",
  测试环境: "Test",
  添加服务: "Add service",
  添加第一个服务: "Add the first service",
  "留空仅检查进程是否仍在运行。需要等待就绪时请填写端口。":
    "Leave empty to check only that the process is running. Enter a port to wait for readiness.",
  监听端口: "Port",
  移除服务: "Remove service",
  "端口 {p0} 已占用或不可用。": "Port {p0} is already in use or unavailable.",
  等待以下服务就绪: "Wait for these services",
  等待就绪: "Waiting",
  "等待本机 TCP 端口可连接。端口仅用于检测。":
    "Wait for a local TCP connection. This check does not set the service port.",
  "等待端口就绪超时，请检查服务监听地址和端口。":
    "Readiness timed out. Check the service address and port.",
  组名: "Group name",
  聚合日志: "Logs",
  "请为 {p0} 选择前端目录、包管理器和脚本。":
    "Choose a package folder, manager and script for {p0}.",
  "请使用不同的服务组名称。每个工作区最多 40 组。":
    "Use a unique group name. Up to 40 groups per workspace.",
  "请先在 {p0} 运行面板中保存启动配置。": "Save a run configuration in the {p0} run panel first.",
  请先添加本地项目: "Add a local project first",
  "请填写 1 到 65535 之间的端口，组内端口不能重复。":
    "Enter a unique port in the group from 1 to 65535.",
  "请填写服务组名称，并添加 1 到 12 个服务。": "Name the group and add 1 to 12 services.",
  "请检查服务名称和项目。组内的服务名称不能重复。":
    "Check the project and enter a unique name for each service.",
  "读取配置中…": "Loading settings…",
  "进程尚未退出，请检查日志或选择强制停止。":
    "The process is still running. Review logs or use Force stop.",
  "进程已退出。请在聚合日志中检查启动输出。": "The process exited. Check startup output in Logs.",
  "退出码 {p0}": "Exit code {p0}",
  选择服务组: "Select service group",
  选择服务项目: "Choose project",
  选择脚本: "Select script",
  "逐行填写，仅在本次运行期间保留。切换环境会切换这组变量。":
    "One per line, kept in memory only. Switching environments changes this set of variables.",
  "项目中未识别到可运行的 Java、Python 或前端服务。":
    "No runnable Java, Python or web project was detected.",
  全部服务: "All services",
  全部级别: "All levels",
  关闭详情: "Close details",
  "匹配 {p0} 行": "{p0} matching lines",
  "导出内容超过 8 MiB，请缩小筛选范围。": "Export exceeds 8 MiB. Narrow the filters.",
  "导出失败，请检查保存位置和文件权限。": "Export failed. Check the folder and file permissions.",
  导出日志: "Export logs",
  "将筛选到的日志明文保存到本机，请注意敏感信息。":
    "Save the filtered logs in plain text. Check for sensitive data.",
  "已导出筛选结果。": "Filtered logs exported.",
  已暂停: "Paused",
  "已清空本地视图，收藏行和服务原始日志已保留。":
    "View cleared. Bookmarks and original service logs have been kept.",
  "已移出 {p0} 行": "{p0} lines evicted",
  打开源码: "Open source",
  搜索日志内容: "Search logs",
  收藏此行: "Bookmark line",
  收藏行: "Bookmarks",
  整个工作区: "Workspace",
  "无法读取后台服务日志，请检查服务状态。": "Could not read service logs. Check the session host.",
  日志内容: "Log message",
  日志级别: "Log level",
  时间: "Time",
  暂停接收: "Pause",
  "最近 5,000 行 · 点击正文查看详情": "Last 5,000 lines · Click a message for details",
  "未在项目内找到唯一匹配的源文件。": "No unique matching source file in the project.",
  "本次运行最多可收藏 100 行日志。": "Bookmark up to 100 lines per session.",
  正在接收: "Live",
  没有匹配的收藏行: "No matching bookmarks",
  没有匹配的日志: "No matching logs",
  清空视图: "Clear view",
  等待服务输出: "Waiting for service output",
  筛选服务: "Filter by service",
  筛选服务组: "Filter by service group",
  级别: "Level",
  线程名: "Thread",
  继续接收: "Resume",
  自动滚动: "Follow",
  "转到 API 调试": "Open in API client",
  "输出过快或回放已过期，部分日志已跳过。":
    "Some output was skipped because the stream exceeded the replay buffer.",
  "这里汇总当前工作区中由 uBench 启动的 Java、Python 和前端服务日志。":
    "Logs from Java, Python and web services started by uBench in this workspace appear here.",
  重置筛选: "Reset filters",
  上一个冲突: "Previous conflict",
  下一个冲突: "Next conflict",
  "中止会撤销本次合并，当前冲突编辑和本次合并的暂存结果会丢失。确认中止？":
    "Abort this merge? Your resolution edits and the staged results of this merge will be discarded.",
  中止合并: "Abort merge",
  "仍有冲突标记，请编辑合并结果后再暂存。":
    "Conflict markers remain. Edit the result before staging.",
  "从工作区删除此文件并暂存删除操作？":
    "Remove this file from the working tree and stage its deletion?",
  "传入 · 阶段 3": "Incoming · Stage 3",
  使用整个文件: "Take file",
  保存并标记已解决: "Save and mark resolved",
  先传入后当前: "Incoming then current",
  先当前后传入: "Current then incoming",
  "共同祖先 · 完整文件": "Base · Full file",
  "共同祖先 · 当前冲突块": "Base · Selected conflict",
  "冲突 {p0} / {p1}": "Conflict {p0} / {p1}",
  冲突文件: "Conflicted file",
  "分支、暂存区或磁盘内容已变化。当前编辑仍保留，请复制所需内容后重新读取。":
    "Branch, index or file changed. Your edits are still here. Copy what you need before reloading.",
  "剩余 {p0} 个文件": "Files left · {p0}",
  "只可处理所选目录内的文件。请打开仓库根目录后继续或中止合并。":
    "Only files in the selected directory can be resolved. Open the repository root to continue or abort.",
  "可视化合并只支持不超过 2 MiB 的 UTF-8 文本文件。":
    "Visual merge supports UTF-8 text files up to 2 MiB.",
  合并结果: "Merge result",
  "合并进行中 · 终端命令": "Merge in progress · Terminal commands",
  处理合并: "Review merge",
  "将使用合并消息提交以下全部暂存文件。确认继续合并？":
    "Continue the merge and commit all staged files listed below with the merge message?",
  "工作区已变化，暂存未成功。请在终端核对文件和暂存区。":
    "The working tree changed and staging failed. Check the file and index in a terminal.",
  "已解决并暂存 {p0}": "Resolved and staged {p0}",
  "当前 · 阶段 2": "Current · Stage 2",
  "当前合并涉及特殊文件、过大的变更或其他 Git 操作。请在终端继续或中止。":
    "This merge includes special files, large changes or other Git operations. Continue or abort in a terminal.",
  "当前合并结果尚未暂存。放弃本文件的编辑？":
    "The merge result is unstaged. Discard your edits to this file?",
  "当前没有待继续的合并。其他 Git 操作请在终端完成。":
    "No merge is in progress. Complete other Git operations in a terminal.",
  所有冲突已解决: "All conflicts resolved",
  所选目录之外还有冲突: "Conflicts remain outside this folder",
  接受删除: "Accept deletion",
  无未解决文件: "No unresolved files",
  "暂存文件（{p0}）": "Staged files ({p0})",
  未检测到冲突标记: "No conflict markers",
  暂存区仍有冲突标记: "Conflict markers remain in staged files",
  检查暂存区: "Check staged changes",
  暂存区检查未完成: "Staged changes could not be verified",
  "需核对 {p0} 个文件": "Files to review · {p0}",
  请核对文档中的分隔线: "Review the dividers in these documents",
  "以下文档新增了等号分隔线。请确认它们用于标题或正文，再继续合并。":
    "These documents contain new lines of equals signs. Check that they belong to headings or text before continuing the merge.",
  "请修复以下文件中的标记，重新暂存后点击“重新读取”。":
    "Fix the markers in these files, stage them again and choose Reload.",
  "本次变更过多，请在终端完成合并。": "Too many changes. Finish the merge in a terminal.",
  查看完整文件: "Show full files",
  查看当前冲突块: "Show active conflict",
  "检测到其他未暂存的改动。请先检查工作区，再继续或中止合并。":
    "Other unstaged edits are present. Check your working tree before continuing or aborting.",
  "正在读取冲突文件…": "Loading conflicts…",
  "此冲突涉及链接、特殊文件、重命名或权限变动，请在终端处理。":
    "Use a terminal for conflicts involving links, special files, renames or mode changes.",
  此处没有内容: "Empty section",
  此版本已删除文件: "File deleted in this version",
  "用阶段 2 的完整文件覆盖当前合并结果？":
    "Replace the merge result with the complete stage 2 file?",
  "用阶段 3 的完整文件覆盖当前合并结果？":
    "Replace the merge result with the complete stage 3 file?",
  继续合并: "Continue merge",
  "解决 Git 冲突": "Resolve Git conflicts",
  "解决冲突（{p0}）": "Resolve conflicts ({p0})",
  请修复不完整的冲突标记: "Fix incomplete conflict markers",
  "请先解决所有冲突。": "Resolve all conflicts first.",
  "请在冲突解决窗口处理当前 Git 操作。":
    "Use the conflict resolver to finish the current Git operation.",
  "请检查完整结果，再保存并暂存。": "Check the complete result before saving and staging.",
  "逐块选择或直接编辑中间的文件。": "Choose a side for each conflict or edit the center file.",
  采用传入: "Take incoming",
  采用当前: "Take current",
  "SQL 执行前检查": "SQL preflight",
  "仅此连接允许写入 10 分钟。到期后会阻止新的写入及提交，未提交的事务仍可回滚。":
    "Allow writes on this connection for 10 minutes. Once access expires, new writes and commits are blocked. You can still roll back a pending transaction.",
  失败或已阻止: "Failed or blocked",
  已显示原文: "Values visible",
  开发: "Dev",
  恢复只读: "Return to read-only",
  "授权 10 分钟": "Allow for 10 minutes",
  授权写入: "Allow writes",
  授权已过期: "Write access expired",
  "授权已过期，可续期或回滚": "Write access expired. Renew or roll back.",
  操作记录: "Activity",
  敏感字段已遮盖: "Sensitive fields masked",
  "无法解析，已整格遮盖 {count} 项": "Could not parse {count} cells. Masked in full.",
  数据库操作: "Database action",
  "显示 60 秒": "Show for 60 seconds",
  显示敏感字段: "Reveal sensitive fields",
  "显示敏感字段后可编辑文档。": "Reveal sensitive fields to edit documents.",
  "显示敏感字段后可编辑表格和查看修改草稿。":
    "Reveal sensitive fields to edit rows and review drafts.",
  暂无操作记录: "No activity yet",
  "本次运行最多保留 256 条生产库操作，仅显示当前连接的时间、操作和结果。":
    "This session keeps up to 256 production events. Only times, actions and outcomes for this connection appear here.",
  "本页将在 60 秒内显示原文，复制和导出将包含原始值。切换连接后重新遮盖。":
    "Reveal original values for 60 seconds. Copy and export will include these values. Switching connections masks them again.",
  "此操作可能无法回滚。输入「{command}」确认执行":
    "This action may be irreversible. Type “{command}” to run it.",
  测试: "Test",
  浏览对象: "Browse objects",
  生产: "Prod",
  生产库写入授权: "Allow production writes",
  "生产库写入授权已过期。请重新授权或回滚未提交的事务。":
    "Production write access expired. Renew access or roll back your pending transaction.",
  "生产库禁止缺少同层 WHERE 条件的 UPDATE 或 DELETE。本批 SQL 未执行。":
    "Production UPDATE and DELETE require a WHERE clause at the same level. No statements in this batch ran.",
  "生产库限制此类语句。请使用常规查询、带条件的修改语句或事务按钮。":
    "Production protection blocks this statement. Use a regular query, a filtered update or the transaction controls.",
  "生产库默认只读并遮盖敏感字段。写入需输入连接名，授权 10 分钟。":
    "Production connections start read-only with sensitive fields masked. Type the connection name to allow writes for 10 minutes.",
  "确认内容不匹配，已阻止生产库操作。":
    "The confirmation did not match. The production operation was blocked.",
  立即遮盖: "Mask now",
  续期写入: "Renew write access",
  "请输入原连接名，确认移除生产环境保护。":
    "Enter the original connection name to remove production protection.",
  读取表数据: "Read table data",
  "输入「{name}」移除生产环境保护": "Type “{name}” to remove production protection",
  "输入连接名「{name}」确认": "Type the connection name “{name}” to confirm",
  连接环境: "Environment",
  开始时间: "From",
  "按本地时间筛选，包含结束分钟。": "Local time, including the final minute.",
  时间范围: "Time range",
  结束时间: "Through",
  "结束时间不能早于开始时间。": "The end time must be on or after the start time.",
  "收藏已在其他窗口更改，已重新读取。请核对后重试。":
    "Favorites changed in another window. Review the refreshed list and try again.",
  "合并结果为空。确认保存并暂存空文件？":
    "The merge result is empty. Save and stage an empty file?",
};
