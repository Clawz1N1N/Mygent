// Compile the app's existing vector mark into the Finder icon set.
import AppKit
import Foundation

let input = URL(fileURLWithPath: CommandLine.arguments[1])
let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let source = try String(contentsOf: input, encoding: .utf8)
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let side = CGFloat(pixels)
        let bounds = CGRect(x: 0, y: 0, width: side, height: side)
        // The shared SVG has only a viewBox. Supply its intrinsic size for AppKit.
        let svg = source.replacingOccurrences(of: "<svg ", with: "<svg width='\(pixels)' height='\(pixels)' ")
        guard let image = NSImage(data: Data(svg.utf8)),
              let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
                  bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                  colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: bitmap) else {
            fatalError("Cannot render Mygent mark")
        }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        image.draw(in: bounds, from: .zero, operation: .copy, fraction: 1)
        NSGraphicsContext.restoreGraphicsState()
        guard let color = bitmap.colorAt(x: pixels / 2, y: pixels / 2),
              color.alphaComponent > 0.95,
              let png = bitmap.representation(using: .png, properties: [:]) else {
            fatalError("Empty Mygent icon")
        }
        let suffix = scale == 2 ? "@2x" : ""
        try png.write(to: output.appendingPathComponent("icon_\(size)x\(size)\(suffix).png"))
    }
}
