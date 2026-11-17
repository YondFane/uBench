import Foundation

public enum ProjectRunRoots {
    public static func localKey(_ path: String) -> String {
        // Resolve filesystem aliases only for display matching; saved paths and task identities stay literal.
        // 仅为显示匹配解析文件系统别名，保存路径及任务身份仍保留原文。
        guard path.hasPrefix("/") else { return key(path) }
        return key(URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath().path)
    }
    public static func key(_ path: String) -> String {
        var display = path
        let windows = path.replacingOccurrences(of: "/", with: "\\")
        if windows.range(of: #"^\\\\\?\\[a-z]:\\"#, options: [.regularExpression, .caseInsensitive]) != nil {
            display = String(windows.dropFirst(4))
        } else if windows.lowercased().hasPrefix("\\\\?\\unc\\") {
            display = "\\\\" + windows.dropFirst(8)
        } else if path.range(of: #"^[a-z]:[\\/]|^\\\\"#, options: [.regularExpression, .caseInsensitive]) != nil {
            display = windows
        }
        let isWindows = display.range(of: #"^[a-z]:[\\/]|^\\\\"#, options: [.regularExpression, .caseInsensitive]) != nil
        while display.last == "/" || display.last == "\\" { display.removeLast() }
        return isWindows ? display.lowercased() : display
    }

    public static func languages(_ tasks: [JSONValue]) -> [String: String] {
        var roots: [String: String] = [:]
        // Match the ordinary summary: Python wins when both languages run at the same root.
        // 对齐普通版汇总：同一根目录同时运行两种语言时显示 Python。
        for language in ["java", "python"] {
            for task in tasks where task["running"].bool == true {
                let action = task["task"]["action"].string ?? ""
                let matches = language == "java" ? action == "run" : action == "python:run" || action.hasPrefix("python:run|")
                if matches, let root = task["task"]["root"].string, !root.isEmpty { roots[localKey(root)] = language }
            }
        }
        return roots
    }
}
