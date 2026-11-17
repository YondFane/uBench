import Foundation
@testable import SwiftTerm
import XCTest

private final class SearchDelegate: TerminalDelegate {
    func send(source: Terminal, data: ArraySlice<UInt8>) {}
}

final class TerminalSearchTests: XCTestCase {
    func testWrappedUnicodeMatchesSurviveCaseTogglesAtEveryCellOffset() {
        for columns in [28, 29, 30, 51] {
            for offset in 0..<columns {
                let delegate = SearchDelegate()
                let terminal = Terminal(delegate: delegate)
                terminal.resize(cols: columns, rows: 27)
                terminal.feed(text: String(repeating: "x", count: offset) + "UTERM_FIND_中文_a\r\nUTERM_FIND_中文_b\r\n")
                let search = SearchService(terminal: terminal)
                let query = "uterm_find_中文"
                let context = "columns=\(columns), offset=\(offset)"
                XCTAssertEqual(search.findAll(term: query).count, 2, context)
                search.reset()
                XCTAssertNotNil(search.findNext(term: query), context)
                XCTAssertEqual(search.findAll(term: query).count, 2, context)
                search.reset()
                XCTAssertNil(search.findNext(term: query, options: SearchOptions(caseSensitive: true)), context)
                XCTAssertEqual(search.findAll(term: query, options: SearchOptions(caseSensitive: true)).count, 0, context)
                search.reset()
                XCTAssertNotNil(search.findNext(term: query), context)
                XCTAssertEqual(search.findAll(term: query).count, 2, context)
            }
        }
    }
}
