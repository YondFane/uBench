import AppKit
import SwiftUI
import UTermBridge

@MainActor
struct NativeWorkspaceToolbar: View {
    @ObservedObject var model: WorkspaceModel
    var sidebarWidth: CGFloat = CGFloat(CoreChrome.sidebarDefaultWidth)
    var body: some View {
        HStack(spacing: model.viewportWidth <= 760 ? 6 : 12) {
            heading.frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            actions
        }
        .buttonStyle(.borderless).controlSize(.small)
        .disabled(!model.ready || model.busy || model.gitFavoritesRecoveryPresented)
        .padding(.leading, model.fullScreen || (model.inspectorVisible && model.settings["inspectorPosition"].string == "left") ? 18 : max(18, 96 - sidebarWidth)).padding(.trailing, model.viewportWidth <= 760 ? 10 : 18)
        .frame(height: CGFloat(CoreChrome.titlebarHeight))
        .background(Color(nsColor: NativePreferences.color(NativePreferences.interfacePalette(model.settings, catalog: model.settingsCatalog)["sidebar"], fallback: .windowBackgroundColor)))
        .overlay(alignment: .bottom) { Color(nsColor: NativePreferences.color(NativePreferences.interfacePalette(model.settings, catalog: model.settingsCatalog)["border"], fallback: .separatorColor)).frame(height: 1) }
        .background(NativeChromeMeasurement { frame in
            model.measureToolbar(frame.height); model.measureToolbarTop(frame.minY)
        }.allowsHitTesting(false))
        .accessibilityIdentifier("native-workspace-toolbar")
        .task(id: model.ready) {
            while !Task.isCancelled {
                await model.projectRuns.refresh()
                do { try await Task.sleep(for: .milliseconds(1500)) } catch { return }
            }
        }
        .task(id: model.inspectorContextKey + String(model.ready)) {
            while !Task.isCancelled {
                await model.branchPicker.refresh()
                do { try await Task.sleep(for: .seconds(4)) } catch { return }
            }
        }
    }
    private var heading: some View {
        HStack(spacing: 10) {
            if !model.sidebarVisible { sidebarTool(.sidebar, localized("Show sidebar", "显示侧栏")) { model.sidebarVisible = true } }
            Text(headingTitle)
                .font(.custom(NativePreferences.semiboldFont(model.settings["interfaceFont"].string ?? "", size: 13).fontName, size: 13))
                .lineLimit(1).truncationMode(.tail)
            if model.workspace["selectedProject"].string != nil { NativeBranchPicker(picker: model.branchPicker, settings: model.settings) }
        }
    }
    private var headingTitle: String {
        if let project = model.projects.first(where: { $0["id"] == model.workspace["selectedProject"] }) {
            let name = project["name"].string ?? ""
            if let tree = project["worktrees"].array.first(where: { $0["id"] == model.workspace["selectedWorktree"] }), let title = tree["name"].string { return name + " / " + title }
            return name
        }
        let session = model.sessionEntries.first { $0.sessionID == model.selectedID }
        if let id = session?.session["ssh"]["connection_id"].string,
           let name = model.groups.flatMap({ $0["sshConnections"].array }).first(where: { $0["id"].string == id })?["name"].string { return name }
        return session?.session["agent"].string != nil ? localized("Chat", "聊天") : localized("Terminal", "终端")
    }
    private var actions: some View {
        HStack(spacing: 6) {
            if model.busy { ProgressView().controlSize(.small) }
            if model.workspace["selectedProject"].string != nil {
                NativeProjectRunButton(model: model, runs: model.projectRuns, panels: model.panels, language: "java")
                NativeProjectRunButton(model: model, runs: model.projectRuns, panels: model.panels, language: "python")
            }
            if model.paneZoomed || model.state?.layout["kind"].string == "split" {
                tool(model.paneZoomed ? .restore : .maximize, localized("Toggle pane zoom", "切换面板缩放")) { model.performCommandRequested?("zoom") }.disabled(model.commandIsAvailable?("zoom") != true)
            }
            sidebarTool(model.settings["inspectorPosition"].string == "left" ? .sidebar : .sidebarRight, localized("Toggle tools", "显示或隐藏工具")) { if model.inspectorVisible { model.hideInspector() } else { model.showInspector(.files) } }.padding(.trailing, -10)
        }
    }
    private func tool(_ icon: CoreToolbarIcon, _ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { NativeChromeIcon(toolbar: icon).frame(width: 30, height: 30) }
            .help(title).accessibilityLabel(title)
    }
    private func sidebarTool(_ icon: CoreSidebarIcon, _ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { NativeChromeIcon(sidebar: icon).frame(width: 36, height: 36) }.help(title).accessibilityLabel(title)
    }
}

@MainActor
struct NativeSidebarNavigation: View {
    @ObservedObject var model: WorkspaceModel
    var body: some View {
        GeometryReader { geometry in
            let trafficPadding: CGFloat = model.fullScreen ? 0 : 36
            let menuWidth = max(0, geometry.size.width - trafficPadding - 5 - 6 - 36 + 7)
            HStack(spacing: 6) {
                // Narrow Cocoa captions need four fewer leading pixels; keep the same total width and toggle target.
                // 窄窗口 Cocoa 标题需减少四像素左内边距；保持总宽度和侧栏按钮点击区域不变。
                NativeWorkspaceMenu(model: model)
                    .frame(width: max(0, menuWidth - 8), height: CGFloat(CoreChrome.titlebarHeight))
                    .padding(.leading, model.viewportWidth <= 760 ? 2 : 6)
                    .padding(.trailing, model.viewportWidth <= 760 ? 6 : 2)
                Button { model.sidebarVisible = false } label: { NativeChromeIcon(sidebar: .sidebar).frame(width: 18, height: 18).frame(width: 36, height: 36).contentShape(Circle()) }
                    .help(localized("Hide sidebar", "隐藏侧栏")).accessibilityLabel(localized("Hide sidebar", "隐藏侧栏"))
                    .frame(width: 36, height: 36).padding(.trailing, -7)
            }
            .buttonStyle(.borderless)
            .padding(.leading, trafficPadding).padding(.trailing, 5)
            .frame(width: geometry.size.width, height: CGFloat(CoreChrome.titlebarHeight), alignment: .leading)
        }
        .frame(height: CGFloat(CoreChrome.titlebarHeight))
        .disabled(!model.ready || model.busy || model.gitFavoritesRecoveryPresented)
    }
}

@MainActor
struct NativeWorkspaceMenu: NSViewRepresentable {
    @ObservedObject var model: WorkspaceModel
    func makeCoordinator() -> Coordinator { Coordinator(model) }
    func makeNSView(context: Context) -> NSPopUpButton {
        let button = NSPopUpButton(frame: .zero, pullsDown: true)
        button.identifier = .init("native-workspace-switcher")
        button.isBordered = false; button.alignment = .left
        button.imagePosition = .noImage
        button.cell?.usesSingleLineMode = true
        button.cell?.lineBreakMode = .byTruncatingTail
        (button.cell as? NSPopUpButtonCell)?.arrowPosition = .noArrow
        (button.cell as? NSPopUpButtonCell)?.altersStateOfSelectedItem = false
        button.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let menu = NSMenu(); menu.autoenablesItems = false; menu.delegate = context.coordinator
        button.menu = menu; context.coordinator.button = button
        return button
    }
    func updateNSView(_ button: NSPopUpButton, context: Context) {
        context.coordinator.model = model
        button.isEnabled = context.environment.isEnabled && model.ready && !model.busy && !model.gitFavoritesRecoveryPresented
        button.font = NativePreferences.semiboldFont(model.settings["interfaceFont"].string ?? "", size: 12)
        button.setAccessibilityLabel(localized("Switch workspace", "切换工作区"))
        if !context.coordinator.tracking, let menu = button.menu { context.coordinator.populate(menu) }
    }
    @MainActor final class Coordinator: NSObject, NSMenuDelegate {
        var model: WorkspaceModel
        weak var button: NSPopUpButton?
        private(set) var tracking = false
        init(_ model: WorkspaceModel) { self.model = model }
        func menuNeedsUpdate(_ menu: NSMenu) { populate(menu) }
        func menuWillOpen(_ menu: NSMenu) { tracking = true }
        func menuDidClose(_ menu: NSMenu) { tracking = false }
        func populate(_ menu: NSMenu) {
            guard let button else { return }
            let name = model.groupItems.first { $0.id == model.groupID }?.name ?? localized("Workspace", "工作区")
            let paragraph = NSMutableParagraphStyle(); paragraph.lineBreakMode = .byTruncatingTail
            // Set the actual Cocoa caption: SwiftUI Menu discarded the label's truncation in real windows.
            // 设置实际 Cocoa 标题：真实窗口中的 SwiftUI Menu 未采用标签的截断规则。
            let caption = NSMenuItem(title: name, action: nil, keyEquivalent: "")
            caption.attributedTitle = NSAttributedString(string: name, attributes: [
                .font: button.font ?? NSFont.systemFont(ofSize: 12), .paragraphStyle: paragraph,
                .foregroundColor: NativePreferences.color(NativePreferences.interfacePalette(model.settings, catalog: model.settingsCatalog)["text"], fallback: .labelColor)
            ])
            menu.removeAllItems(); menu.addItem(caption)
            func add(_ title: String, action: String, target: String? = nil, enabled: Bool = true) {
                let item = NSMenuItem(title: title, action: #selector(choose(_:)), keyEquivalent: "")
                item.target = self; item.isEnabled = enabled
                item.representedObject = ["action": action, "workspace": model.groupID,
                    "revision": model.state?.snapshot.revision ?? "", "target": target ?? model.groupID]
                if action == "switch" { item.state = target == model.groupID ? .on : .off }
                menu.addItem(item)
            }
            for group in model.groupItems { add(group.name, action: "switch", target: group.id) }
            menu.addItem(.separator())
            add(localized("New workspace…", "新建工作区…"), action: "new")
            add(localized("Rename workspace…", "重命名工作区…"), action: "rename")
            add(localized("Delete workspace…", "删除工作区…"), action: "remove", enabled: model.canRemoveWorkspace)
            button.selectItem(at: 0); button.toolTip = name; button.setAccessibilityHelp(name)
        }
        @objc private func choose(_ item: NSMenuItem) {
            guard button?.isEnabled == true, item.isEnabled, model.ready, !model.busy, !model.gitFavoritesRecoveryPresented,
                  let values = item.representedObject as? [String: String], let action = values["action"],
                  let revision = values["revision"], !revision.isEmpty, let target = values["target"] else { return }
            guard model.groupID == values["workspace"], model.state?.snapshot.revision == revision else {
                model.error = localized("The workspace changed. Open its menu again.", "工作区已变化，请重新打开菜单。")
                return
            }
            switch action {
            case "switch": Task { await model.mutate("workspace.switch", ["id": .string(target)], revision: revision) }
            case "new": model.newWorkspace()
            case "rename": model.renameWorkspace(id: target)
            case "remove": model.removeWorkspace(id: target)
            default: break
            }
        }
    }
}

@MainActor
struct NativeSidebarRail: View {
    @ObservedObject var model: WorkspaceModel
    private var palette: JSONValue { NativePreferences.interfacePalette(model.settings, catalog: model.settingsCatalog) }
    var body: some View {
        VStack(spacing: 6) {
            navigation("all", .home, localized("All", "全部"))
            navigation("projects", .folder, localized("Projects and sessions", "项目与会话"))
            if model.settings["showSshConnections"].bool != false { navigation("ssh", .terminal, localized("SSH connections", "SSH 连接")) }
            if model.settings["showRedisConnections"].bool != false { navigation("redis", .database, localized("Redis connections", "Redis 连接")) }
            if model.settings["showDatabaseConnections"].bool != false { navigation("database", .sqlDatabase, localized("Database connections", "数据库连接")) }
            Spacer(minLength: 12)
            Color(nsColor: NativePreferences.color(palette["border"], fallback: .separatorColor)).frame(height: 1).padding(.bottom, 2)
            Menu {
                Button(localized("Open project…", "打开项目…")) { model.openProject() }
                Button(localized("Open file…", "打开文件…")) { model.openFileRequested?() }.disabled(model.workspace["selectedProject"].string == nil)
                Button(localized("New terminal", "新建终端")) { Task { await model.newTerminal() } }
                Button(localized("New Agent session", "新建 Agent 会话")) { Task { await model.newDefaultAgent() } }
                ForEach(model.environment["agents"].array.compactMap(\.string), id: \.self) { agent in
                    if model.settings["enabledAgents"].array.contains(.string(agent)) {
                        Button(agent) { Task { await model.newTerminal(agent: agent) } }
                    }
                }
                Divider()
                Button(localized("SSH connections…", "SSH 连接…")) { model.openSSHRequested?(nil) }
                Button(localized("Databases…", "数据库…")) { model.openDatabasesRequested?() }
                Button(localized("Redis connections…", "Redis 连接…")) { model.openRedisRequested?() }
                Divider()
                Button(localized("Command palette", "命令面板")) { model.performCommandRequested?("palette") }.disabled(model.commandIsAvailable?("palette") != true)
                Button(localized("Split right", "向右分屏")) { Task { await model.split("horizontal") } }.disabled(model.selectedID == nil)
                Button(localized("Split down", "向下分屏")) { Task { await model.split("vertical") } }.disabled(model.selectedID == nil)
                Button(localized("Files", "文件")) { model.performCommandRequested?("files") }.disabled(model.commandIsAvailable?("files") != true)
                Button(localized("Quick open", "快速打开")) { model.performCommandRequested?("quick") }.disabled(model.commandIsAvailable?("quick") != true)
                Button(localized("Search file contents", "搜索文件内容")) { model.performCommandRequested?("search") }.disabled(model.commandIsAvailable?("search") != true)
                Button(localized("Swap tools position", "交换工具位置")) { model.performCommandRequested?("swapPanes") }.disabled(model.commandIsAvailable?("swapPanes") != true)
                Button("Git") { model.performCommandRequested?("git") }.disabled(model.commandIsAvailable?("git") != true)
                Button("GitHub") { model.performCommandRequested?("github") }.disabled(model.commandIsAvailable?("github") != true)
                Divider()
                Button(localized("New workspace…", "新建工作区…")) { model.newWorkspace() }
                Button(localized("Manage Agents…", "管理 Agent…")) { model.openAgentsRequested?() }
            } label: { NativeChromeIcon(sidebar: .plus, size: CGFloat(CoreChrome.railIconSize)).frame(width: CGFloat(CoreChrome.railButtonSize), height: CGFloat(CoreChrome.railButtonSize)) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).help(localized("Add", "添加"))
            Button { model.performCommandRequested?("palette") } label: {
                NativeChromeIcon(toolbar: .command, size: CGFloat(CoreChrome.railIconSize)).frame(width: CGFloat(CoreChrome.railButtonSize), height: CGFloat(CoreChrome.railButtonSize))
            }.help(localized("Commands", "命令")).accessibilityLabel(localized("Commands", "命令"))
            Button { model.openSettingsRequested?() } label: {
                NativeChromeIcon(toolbar: .settings, size: CGFloat(CoreChrome.railIconSize)).frame(width: CGFloat(CoreChrome.railButtonSize), height: CGFloat(CoreChrome.railButtonSize))
            }.help(localized("Settings", "设置")).accessibilityLabel(localized("Settings", "设置"))
            Button { model.openAgentsRequested?() } label: {
                NativeChromeIcon(toolbar: .agent, size: CGFloat(CoreChrome.railIconSize)).frame(width: CGFloat(CoreChrome.railButtonSize), height: CGFloat(CoreChrome.railButtonSize))
            }.help("Agent").accessibilityLabel("Agent")
        }
        .buttonStyle(.borderless).padding(.horizontal, 6).padding(.top, CGFloat(CoreChrome.titlebarHeight) + 8).padding(.bottom, 8)
        .frame(width: CGFloat(CoreChrome.sidebarRailWidth))
        .background(NativeChromeMeasurement { frame in model.measureSidebarRail(frame) }.allowsHitTesting(false))
        .foregroundStyle(Color(nsColor: NativePreferences.color(palette["muted"], fallback: .secondaryLabelColor)))
        .background(Color(nsColor: NativePreferences.color(palette["sidebar"], fallback: .windowBackgroundColor).blended(withFraction: 0.2, of: NativePreferences.color(palette["hover"], fallback: .controlBackgroundColor)) ?? .windowBackgroundColor))
        .overlay(alignment: .top) { Color(nsColor: NativePreferences.color(palette["sidebar"], fallback: .windowBackgroundColor)).frame(height: CGFloat(CoreChrome.titlebarHeight)).allowsHitTesting(false) }
        .disabled(!model.ready || model.busy || model.gitFavoritesRecoveryPresented)
        .accessibilityIdentifier("native-sidebar-rail")
    }
    private func navigation(_ id: String, _ icon: CoreSidebarIcon, _ title: String) -> some View {
        Button { model.sidebarSection = id; model.sidebarVisible = true } label: {
            NativeChromeIcon(sidebar: icon, size: CGFloat(CoreChrome.railIconSize))
                .frame(width: CGFloat(CoreChrome.railButtonSize), height: CGFloat(CoreChrome.railButtonSize))
                .foregroundStyle(Color(nsColor: NativePreferences.color(model.sidebarSection == id ? model.settings["activeIconColor"] : palette["muted"], fallback: NativePreferences.color(palette[model.sidebarSection == id ? "accent" : "muted"], fallback: .labelColor))))
                .background(model.sidebarSection == id ? Color(nsColor: NativePreferences.color(palette["accent"], fallback: .controlAccentColor)).opacity(NativePreferences.light(model.settings) ? 18.0 / 255 : 22.0 / 255) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                .overlay(alignment: .leading) {
                    if model.sidebarSection == id {
                        Color(nsColor: NativePreferences.color(model.settings["activeIconColor"], fallback: NativePreferences.color(palette["accent"], fallback: .controlAccentColor))).frame(width: 2, height: 16).offset(x: -5)
                    }
                }
        }.help(title).accessibilityLabel(title)
            .background(NativeChromeMeasurement { frame in if id == "all" { model.measureSidebarAllButton(frame) } }.allowsHitTesting(false))
            .accessibilityAddTraits(model.sidebarSection == id ? .isSelected : [])
            .accessibilityIdentifier("native-sidebar-category-" + id)
    }
}
