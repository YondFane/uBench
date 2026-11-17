#if canImport(AppKit) && canImport(CoreText)
import AppKit
import XCTest
@testable import UTermBridge

final class CoreChromeTextMetricsTests: XCTestCase {
    func testConcreteFontMeasurementMatchesAppKitAcrossScripts() throws {
        for name in ["Helvetica", "Menlo-Regular"] {
            let font = try XCTUnwrap(NSFont(name: name, size: 11))
            for text in ["Terminal", "Read-only attachment", "只读连接", "中文 é 😀", "trailing  "] {
                let reference = Double((text as NSString).size(withAttributes: [.font: font]).width)
                let measured = CoreChromeTextMetrics.width(text, fontName: font.fontName, pointSize: 11)
                XCTAssertEqual(measured, reference, accuracy: 0.1, "\(name): \(text)")
            }
        }
    }

    func testVirtualSystemFontNamesMeasureWithoutNSStringDrawing() {
        let fonts = [NSFont.systemFont(ofSize: 11), NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)]
        for _ in 0..<100 {
            for font in fonts {
                for text in ["Terminal", "Take control", "接管输入 é 😀"] {
                    let value = CoreChromeTextMetrics.width(text, fontName: font.fontName, pointSize: Double(font.pointSize))
                    XCTAssertTrue(value.isFinite && value > 0)
                }
            }
        }
        XCTAssertEqual(CoreChromeTextMetrics.width("", fontName: "", pointSize: .nan), 0)
        let baseline = CoreChromeTextMetrics.width("Terminal", fontName: "Helvetica", pointSize: 11)
        for invalid in [Double.nan, .infinity, -1, 0] {
            XCTAssertEqual(CoreChromeTextMetrics.width("Terminal", fontName: "Helvetica", pointSize: invalid), baseline)
        }
    }
}
#endif
