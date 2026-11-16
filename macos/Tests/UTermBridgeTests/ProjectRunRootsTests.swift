import XCTest
@testable import UTermBridge
#if canImport(Darwin)
import Darwin
#else
import Glibc
#endif

final class ProjectRunRootsTests: XCTestCase {
    func testPosixTaskRootsAndCocoaProjectAliasesUseOneDisplayNamespace() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let project = root.appendingPathComponent("project 中文")
        let alias = root.appendingPathComponent("selected")
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: alias, withDestinationURL: project)
        let pointer = try XCTUnwrap(project.path.withCString { realpath($0, nil) })
        defer { free(pointer) }
        let canonical = String(cString: pointer)
        let snapshot = [task(canonical)]
        XCTAssertEqual(ProjectRunRoots.languages(snapshot)[ProjectRunRoots.localKey(alias.path)], "java")
        XCTAssertEqual(snapshot[0]["task"]["root"].string, canonical)
    }
    func testLocalAliasesMatchCanonicalTasksWithoutChangingTheSavedSpelling() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let actual = root.appendingPathComponent("project 中文 & %")
        let alias = root.appendingPathComponent("alias")
        try FileManager.default.createDirectory(at: actual, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: actual.appendingPathComponent("tree"), withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: alias, withDestinationURL: actual)
        let saved = alias.path
        let canonical = actual.resolvingSymlinksInPath().path
        XCTAssertNotEqual(ProjectRunRoots.key(saved), ProjectRunRoots.key(canonical))
        XCTAssertEqual(ProjectRunRoots.localKey(saved), ProjectRunRoots.key(canonical))
        XCTAssertEqual(ProjectRunRoots.localKey(alias.appendingPathComponent("tree").path), ProjectRunRoots.key(actual.appendingPathComponent("tree").resolvingSymlinksInPath().path))
        XCTAssertEqual(saved, alias.path)
        XCTAssertEqual(ProjectRunRoots.localKey(#"C:\Work\中文\"#), #"c:\work\中文"#)
    }
    private func task(_ root: String, _ action: String = "run", running: Bool = true) -> JSONValue {
        .object(["running": .bool(running), "task": .object(["root": .string(root), "action": .string(action)])])
    }
    func testRunningRootsExcludeBuildHistoryAndUnrelatedDirectories() {
        let roots = ProjectRunRoots.languages([task("/project"), task("/project/tree", "python:run|server"), task("/history", running: false), task("/build", "install"), task("", "run")])
        XCTAssertEqual(roots, ["/project": "java", "/project/tree": "python"])
        XCTAssertNil(roots["/project-other"])
    }
    func testPythonPrecedenceDoesNotDependOnTaskCreationOrder() {
        let tasks = [task("/same/", "python:run"), task("/same", "run")]
        XCTAssertEqual(ProjectRunRoots.languages(tasks), ["/same": "python"])
        XCTAssertEqual(ProjectRunRoots.languages(Array(tasks.reversed())), ["/same": "python"])
        XCTAssertEqual(ProjectRunRoots.languages([task("/same", running: false)]), [:])
    }
    func testMacRootsRetainCaseUnicodeAndLiteralBytes() {
        XCTAssertEqual(ProjectRunRoots.key("/Project 中文 & %/"), "/Project 中文 & %")
        XCTAssertNotEqual(ProjectRunRoots.key("/Project"), ProjectRunRoots.key("/project"))
        XCTAssertNotEqual(Array(ProjectRunRoots.key("/é").utf8), Array(ProjectRunRoots.key("/e\u{301}").utf8))
    }
    func testWindowsDriveUncAndExtendedPathsMatchOrdinaryKeys() {
        for path in ["C:/Work/中文/", #"c:\Work\中文\"#, #"\\?\C:\Work\中文\"#] {
            XCTAssertEqual(ProjectRunRoots.key(path), #"c:\work\中文"#)
        }
        XCTAssertEqual(ProjectRunRoots.key(#"\\?\UNC\Server\Share\"#), #"\\server\share"#)
    }
}
