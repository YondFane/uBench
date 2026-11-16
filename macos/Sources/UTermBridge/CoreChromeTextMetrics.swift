#if canImport(CoreText)
import CoreText
import Foundation

public enum CoreChromeTextMetrics {
    public static func width(_ text: String, fontName: String, pointSize: Double) -> Double {
        guard !text.isEmpty else { return 0 }
        let size = pointSize.isFinite && pointSize > 0 ? min(pointSize, 512) : 11
        // Resolve a concrete CTFont instead of passing AppKit virtual fonts through NSString drawing.
        // 解析具体 CTFont，避免将 AppKit 虚拟字体传入 NSString 绘制接口。
        let font = CTFontCreateWithName((fontName.isEmpty ? "Helvetica" : fontName) as CFString, CGFloat(size), nil)
        let attributes = [kCTFontAttributeName as String: font] as CFDictionary
        guard let string = CFAttributedStringCreate(nil, text as CFString, attributes) else { return 0 }
        let measured = CTLineGetTypographicBounds(CTLineCreateWithAttributedString(string), nil, nil, nil)
        return measured.isFinite ? max(0, measured) : 0
    }
}
#endif
