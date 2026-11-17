import Foundation
import SwiftTerm
import XCTest

private final class ResizeDelegate: TerminalDelegate {
    func send(source: Terminal, data: ArraySlice<UInt8>) {}
}

final class TerminalResizeTests: XCTestCase {
    private struct GrowthFixture: Decodable {
        let initialColumns: Int, initialRows: Int
        let events: [Event]
        struct Event: Decodable {
            let event: String, sourceEventIndex: Int, columns: Int, rows: Int
            let reset: Bool?, bytesBase64: String?
            let expected: State
        }
        struct State: Decodable {
            let cursorX: Int, cursorY: Int, displayRow: Int
            let text: String
        }
    }

    private func feed(_ terminal: Terminal, _ text: String) {
        terminal.feed(buffer: Array(text.utf8)[...])
    }

    private func makeTerminal(_ delegate: ResizeDelegate, history: Bool = true) -> Terminal {
        let terminal = Terminal(delegate: delegate)
        terminal.changeScrollback(3000)
        terminal.resize(cols: 32, rows: 33)
        if history { feed(terminal, (0..<88).map { "history-\($0)\r\n" }.joined()) }
        return terminal
    }

    private func history(_ terminal: Terminal) -> [String] {
        let first = terminal.buffer.totalLinesTrimmed
        return (first..<(first + terminal.rows + terminal.options.scrollback)).compactMap { row in
            terminal.getScrollInvariantLine(row: row)?.translateToString(trimRight: true, skipNullCellsFollowingWide: true,
                characterProvider: { terminal.getCharacter(for: $0) })
        }.filter { $0.hasPrefix("history-") }
    }

    func testGrowthPreservesCursorAboveBlankRowsWithScrollback() {
        let delegate = ResizeDelegate(), terminal = makeTerminal(delegate)
        feed(terminal, "\u{1b}[25;6H")
        let before = history(terminal)
        XCTAssertEqual(before.count, 88)
        for _ in 0..<3 {
            terminal.resize(cols: 99, rows: 56)
            XCTAssertEqual(terminal.getCursorLocation().x, 5)
            XCTAssertEqual(terminal.getCursorLocation().y, 24)
            XCTAssertEqual(history(terminal), before)
            terminal.resize(cols: 32, rows: 33)
            XCTAssertEqual(terminal.getCursorLocation().y, 24)
            XCTAssertEqual(history(terminal), before)
        }
    }

    func testOldHostGridPacketAfterGrowthRetainsCursorPosition() {
        let delegate = ResizeDelegate(), terminal = makeTerminal(delegate)
        feed(terminal, "\u{1b}[25;6H")
        terminal.resize(cols: 99, rows: 56)
        terminal.resize(cols: 32, rows: 33)
        feed(terminal, "\r\u{1b}[K\u{1b}[Aold")
        XCTAssertEqual(terminal.getCursorLocation().x, 3)
        XCTAssertEqual(terminal.getCursorLocation().y, 23)
    }

    func testBottomCursorStillPullsHistoryWhenGrowing() {
        let delegate = ResizeDelegate(), terminal = makeTerminal(delegate)
        XCTAssertEqual(terminal.getCursorLocation().y, 32)
        let before = history(terminal), viewport = terminal.buffer.yDisp
        terminal.resize(cols: 99, rows: 56)
        XCTAssertEqual(terminal.getCursorLocation().y, 55)
        XCTAssertEqual(terminal.buffer.yDisp, viewport - 23)
        XCTAssertEqual(history(terminal), before)
    }

    func testGrowthWithoutScrollbackPreservesCursor() {
        let delegate = ResizeDelegate(), terminal = makeTerminal(delegate, history: false)
        feed(terminal, "\u{1b}[25;6H")
        terminal.resize(cols: 99, rows: 56)
        XCTAssertEqual(terminal.getCursorLocation().x, 5)
        XCTAssertEqual(terminal.getCursorLocation().y, 24)
        XCTAssertEqual(terminal.buffer.yDisp, 0)
    }

    func testCapturedIntelGrowthAndOldGridPacketMatchXterm() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let fixture = try JSONDecoder().decode(GrowthFixture.self, from: Data(contentsOf: root.appendingPathComponent("shared/fixtures/terminal-macos-growth-cursor.json")))
        let delegate = ResizeDelegate(), terminal = Terminal(delegate: delegate)
        terminal.changeScrollback(3000)
        terminal.resize(cols: fixture.initialColumns, rows: fixture.initialRows)
        for event in fixture.events {
            if event.reset == true { terminal.resetToInitialState() }
            terminal.resize(cols: event.columns, rows: event.rows)
            if let encoded = event.bytesBase64 {
                terminal.feed(buffer: Array(try XCTUnwrap(Data(base64Encoded: encoded)))[...])
            }
            let label = "Actual source event \(event.sourceEventIndex)"
            XCTAssertEqual(terminal.getCursorLocation().x, event.expected.cursorX, label)
            XCTAssertEqual(terminal.getCursorLocation().y, event.expected.cursorY, label)
            XCTAssertEqual(terminal.buffer.yDisp, event.expected.displayRow, label)
            let first = terminal.buffer.totalLinesTrimmed
            let lines = (first..<(first + terminal.rows + terminal.options.scrollback)).compactMap { row in
                terminal.getScrollInvariantLine(row: row)?.translateToString(trimRight: true, skipNullCellsFollowingWide: true,
                    characterProvider: { terminal.getCharacter(for: $0) })
            }
            let text = lines.joined(separator: "\n").replacingOccurrences(of: "\u{0}", with: " ")
                .replacingOccurrences(of: "\n+$", with: "", options: .regularExpression)
            XCTAssertEqual(text, event.expected.text, label)
        }
    }
}
