// Export a word as SVG path data from a font file, for `installer/assets/wordmark.svg`.
//
// usage: swift apps/desktop/scripts/installer-wordmark-outlines.swift <font file> <text>
//
// The first output line is the bounding box of the outlines in the font's units, "minX minY width height", with y
// growing downward and the baseline at y = 0. The second line is the path data. Copy the first line into the viewBox
// and the second line into the single path of `wordmark.svg`.
//
// macOS only. CoreGraphics reads the Web shell's WOFF2 brand font directly, and CoreText positions the glyphs of
// the line (kerning included) before their outlines are read. The font must have 1000 units per em.
import Foundation
import CoreGraphics
import CoreText

func fail(_ message: String) -> Never {
    fputs(message + "\n", stderr)
    exit(1)
}

func number(_ value: CGFloat) -> String {
    let rounded = (value * 100).rounded() / 100
    if rounded == rounded.rounded() { return String(Int(rounded)) }
    return String(format: "%.2f", rounded)
}

let arguments = CommandLine.arguments
guard arguments.count == 3 else { fail("usage: installer-wordmark-outlines <font file> <text>") }
guard let data = FileManager.default.contents(atPath: arguments[1]) as CFData? else { fail("cannot read font") }
guard let provider = CGDataProvider(data: data), let cgFont = CGFont(provider) else { fail("cannot open font") }

// One em is one thousand units here: the outlines come out in the font's own units.
let unitsPerEm = cgFont.unitsPerEm
guard unitsPerEm == 1000 else { fail("expected a font with 1000 units per em, got \(unitsPerEm)") }
let font = CTFontCreateWithGraphicsFont(cgFont, CGFloat(unitsPerEm), nil, nil)
guard CTFontGetGlyphCount(font) > 0 else { fail("font has no glyphs") }
let attributed = NSAttributedString(string: arguments[2], attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
let line = CTLineCreateWithAttributedString(attributed)
guard let runs = CTLineGetGlyphRuns(line) as? [CTRun] else { fail("no glyph runs") }

var pathData = ""
var minX = CGFloat.greatestFiniteMagnitude
var minY = CGFloat.greatestFiniteMagnitude
var maxX = -CGFloat.greatestFiniteMagnitude
var maxY = -CGFloat.greatestFiniteMagnitude

for run in runs {
    let count = CTRunGetGlyphCount(run)
    guard count > 0 else { continue }
    var glyphs = [CGGlyph](repeating: 0, count: count)
    var positions = [CGPoint](repeating: .zero, count: count)
    CTRunGetGlyphs(run, CFRangeMake(0, count), &glyphs)
    CTRunGetPositions(run, CFRangeMake(0, count), &positions)
    for index in 0..<count {
        guard let path = CTFontCreatePathForGlyph(font, glyphs[index], nil) else { fail("glyph \(index) has no outline") }
        let originX = positions[index].x
        path.applyWithBlock { pointer in
            let element = pointer.pointee
            let type = element.type
            // A move or line carries one point, a quadratic curve two and a cubic curve three.
            let count: Int
            var command = ""
            switch type {
            case .moveToPoint: count = 1; command = "M"
            case .addLineToPoint: count = 1; command = "L"
            case .addQuadCurveToPoint: count = 2; command = "Q"
            case .addCurveToPoint: count = 3; command = "C"
            case .closeSubpath: count = 0; command = "Z"
            @unknown default: fail("unknown path element")
            }
            if count == 0 { pathData += command; return }
            let list = Array(UnsafeBufferPointer(start: element.points, count: count))
            let coords = list.map { point -> String in
                let x = point.x + originX
                let y = -point.y
                minX = min(minX, x); maxX = max(maxX, x)
                minY = min(minY, y); maxY = max(maxY, y)
                return "\(number(x)) \(number(y))"
            }.joined(separator: " ")
            pathData += command + coords
        }
    }
}
guard !pathData.isEmpty else { fail("no outline") }
let left = floor(minX)
let top = floor(minY)
let right = ceil(maxX)
let bottom = ceil(maxY)
print("\(Int(left)) \(Int(top)) \(Int(right - left)) \(Int(bottom - top))")
print(pathData)
