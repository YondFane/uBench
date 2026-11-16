import Foundation
import SwiftTerm
import XCTest
@testable import UTermBridge

private final class GridDelegate: TerminalDelegate {
    func send(source: Terminal, data: ArraySlice<UInt8>) {}
}
final class TerminalGridTests: XCTestCase {
    private struct CapturedFrame: Decodable {
        let sequence: String
        let rows: Int, cols: Int
        let data: [UInt8]
    }
    private struct MixedFixture: Decodable {
        let initialColumns: Int, initialRows: Int, originalEventCount: Int, failureSourceEventIndex: Int
        let originalBatchSequence: String
        let events: [Event], expectedSplitFrames: [CapturedFrame]
    }
    private struct Fixture: Decodable {
        let initialColumns: Int, initialRows: Int, originalEventCount: Int
        let events: [Event]
    }
    private struct Event: Decodable {
        let event: String, columns: Int, rows: Int, sourceEventIndex: Int
        let observedCursorX: Int, observedCursorY: Int, markerObserved: Bool
        let packetColumns: Int?, packetRows: Int?, sequence: String?, reset: Bool?, bytesBase64: String?
    }
    private func fixture() throws -> Fixture {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: root.appendingPathComponent("shared/fixtures/terminal-macos-resize.json")))
    }
    private func packet(cols: Int, rows: Int, sequence: UInt64, reset: Bool, payload: Data) throws -> TerminalPacket {
        let header = Data("{\"attachment\":\"trace\",\"generation\":\"trace-generation\",\"cols\":\(cols),\"rows\":\(rows),\"sequence\":\(sequence),\"reset\":\(reset),\"exited\":false}".utf8)
        var size = UInt32(header.count).littleEndian
        var data = withUnsafeBytes(of: &size) { Data($0) }
        data.append(header); data.append(payload)
        return try TerminalPacket(data)
    }
    private func text(_ terminal: Terminal, visible: Bool = false) -> String {
        let first = terminal.buffer.totalLinesTrimmed + (visible ? terminal.buffer.yDisp : 0)
        return (first..<(first + (visible ? terminal.rows : terminal.rows + terminal.options.scrollback))).compactMap { row in
            terminal.getScrollInvariantLine(row: row)?.translateToString(trimRight: true, skipNullCellsFollowingWide: true, characterProvider: { terminal.getCharacter(for: $0) })
        }.joined(separator: "\n").replacingOccurrences(of: "\n", with: "")
    }
    private func replay(correctGrid: Bool) throws {
        let fixture = try fixture(), delegate = GridDelegate()
        let terminal = Terminal(delegate: delegate)
        terminal.changeScrollback(3000)
        terminal.resize(cols: fixture.initialColumns, rows: fixture.initialRows)
        XCTAssertEqual(fixture.originalEventCount, 121)
        var markerSeen = false, lossIndices: [Int] = []
        for event in fixture.events {
            if event.event == "view-resize" {
                terminal.resize(cols: event.columns, rows: event.rows); terminal.softReset()
            } else {
                let viewport = (terminal.cols, terminal.rows)
                let cols = try XCTUnwrap(event.packetColumns), rows = try XCTUnwrap(event.packetRows)
                let sequence = try XCTUnwrap(UInt64(XCTUnwrap(event.sequence)))
                let reset = try XCTUnwrap(event.reset)
                let payload = try XCTUnwrap(Data(base64Encoded: XCTUnwrap(event.bytesBase64)))
                let frame = try packet(cols: cols, rows: rows, sequence: sequence, reset: reset, payload: payload)
                if frame.header.reset { terminal.resetToInitialState() }
                if correctGrid {
                    frame.renderAtHostSize(restoring: viewport, resize: { terminal.resize(cols: $0, rows: $1) }, feed: { terminal.feed(buffer: Array($0)[...]) })
                } else {
                    if frame.header.reset { terminal.resize(cols: Int(frame.header.cols), rows: Int(frame.header.rows)) }
                    terminal.feed(buffer: Array(frame.bytes)[...])
                    if frame.header.reset { terminal.resize(cols: viewport.0, rows: viewport.1) }
                }
                XCTAssertEqual(terminal.cols, viewport.0); XCTAssertEqual(terminal.rows, viewport.1)
            }
            let marker = text(terminal).contains("PERSONAL_READY 中文")
            if correctGrid {
                if markerSeen { XCTAssertTrue(marker, "Lost output at actual event \(event.sourceEventIndex)") }
            } else {
                XCTAssertEqual(terminal.getCursorLocation().x, event.observedCursorX, "event \(event.sourceEventIndex)")
                XCTAssertEqual(terminal.getCursorLocation().y, event.observedCursorY, "event \(event.sourceEventIndex)")
                XCTAssertEqual(marker, event.markerObserved, "event \(event.sourceEventIndex)")
                if markerSeen && !marker && lossIndices.isEmpty { lossIndices.append(event.sourceEventIndex + 1) }
            }
            markerSeen = markerSeen || marker
        }
        XCTAssertTrue(markerSeen)
        if correctGrid { XCTAssertTrue(text(terminal, visible: true).contains("PERSONAL_READY 中文")) }
        else { XCTAssertEqual(lossIndices, [113]); XCTAssertFalse(text(terminal).contains("PERSONAL_READY 中文")) }
    }
    func testCapturedMacFailureIsReproducedByOldClientGridParsing() throws { try replay(correctGrid: false) }
    func testHostGridParsingPreservesOutputAcrossTheSameMacTrace() throws { try replay(correctGrid: true) }
    func testViewerKeepsHostSizeAndExactUnsignedSequence() throws {
        let delegate = GridDelegate()
        let terminal = Terminal(delegate: delegate)
        terminal.resize(cols: 51, rows: 30)
        let bytes = Data("VIEWER 中文".utf8)
        let frame = try packet(cols: 28, rows: 24, sequence: UInt64.max, reset: false, payload: bytes)
        frame.renderAtHostSize(restoring: nil, resize: { terminal.resize(cols: $0, rows: $1) }, feed: { terminal.feed(buffer: Array($0)[...]) })
        XCTAssertEqual(terminal.cols, 28); XCTAssertEqual(terminal.rows, 24)
        XCTAssertEqual(frame.header.sequence, UInt64.max); XCTAssertEqual(frame.bytes, bytes)
        XCTAssertTrue(text(terminal).contains("VIEWER 中文"))
    }

    private func replayMixedGrids(split: Bool) throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let fixture = try JSONDecoder().decode(MixedFixture.self, from: Data(contentsOf: root.appendingPathComponent("shared/fixtures/terminal-macos-mixed-grid.json")))
        XCTAssertEqual(fixture.originalEventCount, 128)
        let delegate = GridDelegate()
        let terminal = Terminal(delegate: delegate)
        terminal.changeScrollback(3000)
        terminal.resize(cols: fixture.initialColumns, rows: fixture.initialRows)
        var seen = false, losses: [Int] = []
        for event in fixture.events {
            if event.event == "view-resize" {
                terminal.resize(cols: event.columns, rows: event.rows); terminal.softReset()
            } else {
                let viewport = (terminal.cols, terminal.rows)
                let payload = try XCTUnwrap(Data(base64Encoded: XCTUnwrap(event.bytesBase64)))
                let sequence = try XCTUnwrap(UInt64(XCTUnwrap(event.sequence)))
                let original = try packet(cols: XCTUnwrap(event.packetColumns), rows: XCTUnwrap(event.packetRows), sequence: sequence, reset: XCTUnwrap(event.reset), payload: payload)
                var frames = [original]
                if split && event.sequence == fixture.originalBatchSequence {
                    XCTAssertEqual(Data(fixture.expectedSplitFrames.flatMap(\.data)), payload)
                    frames = try fixture.expectedSplitFrames.map { row in
                        try packet(cols: row.cols, rows: row.rows, sequence: XCTUnwrap(UInt64(row.sequence)), reset: false, payload: Data(row.data))
                    }
                }
                for frame in frames {
                    if frame.header.reset { terminal.resetToInitialState() }
                    frame.renderAtHostSize(restoring: viewport, resize: { terminal.resize(cols: $0, rows: $1) }, feed: { terminal.feed(buffer: Array($0)[...]) })
                    XCTAssertEqual(terminal.cols, viewport.0); XCTAssertEqual(terminal.rows, viewport.1)
                }
            }
            let marker = text(terminal).contains("PERSONAL_READY 中文")
            if split {
                if seen { XCTAssertTrue(marker, "Lost mixed-grid output at actual event \(event.sourceEventIndex)") }
            } else {
                XCTAssertEqual(terminal.getCursorLocation().x, event.observedCursorX)
                XCTAssertEqual(terminal.getCursorLocation().y, event.observedCursorY)
                XCTAssertEqual(marker, event.markerObserved)
                if seen && !marker { losses.append(event.sourceEventIndex + 1) }
            }
            seen = seen || marker
        }
        XCTAssertTrue(seen)
        if split { XCTAssertTrue(text(terminal, visible: true).contains("PERSONAL_READY 中文")) }
        else { XCTAssertEqual(losses, [fixture.failureSourceEventIndex]); XCTAssertFalse(text(terminal).contains("PERSONAL_READY 中文")) }
    }
    func testCapturedMixedGridBatchReproducesOutputLoss() throws { try replayMixedGrids(split: false) }
    func testSeparatedHostGridBatchesRetainOutputAndViewport() throws { try replayMixedGrids(split: true) }
    func testUTF8ScalarCanSpanDifferentGridBatches() throws {
        let delegate = GridDelegate()
        let terminal = Terminal(delegate: delegate)
        terminal.resize(cols: 51, rows: 30)
        let bytes = Data("中文 e\u{301} 🧪".utf8)
        for (index, payload) in [Data(bytes.prefix(2)), Data(bytes.dropFirst(2))].enumerated() {
            let frame = try packet(cols: index == 0 ? 28 : 51, rows: index == 0 ? 24 : 30, sequence: UInt64(index + 1), reset: false, payload: payload)
            frame.renderAtHostSize(restoring: (51, 30), resize: { terminal.resize(cols: $0, rows: $1) }, feed: { terminal.feed(buffer: Array($0)[...]) })
        }
        XCTAssertTrue(text(terminal).contains("中文 e\u{301} 🧪"))
    }
}
