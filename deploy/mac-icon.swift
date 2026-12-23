// Run from the repository root with swift deploy/mac-icon.swift, then iconutil.
import AppKit
import SwiftUI
let art = NSImage(contentsOfFile: "assets/posse/scout.png")!
// Match the existing Scout gradient under the artwork where the Mac tile
// extends beyond its original, more rounded silhouette.
let gradient = CGGradient(
    colorsSpace: CGColorSpace(name: CGColorSpace.sRGB),
    colors: [
        NSColor(srgbRed: 52/255, green: 52/255, blue: 56/255, alpha: 1).cgColor,
        NSColor(srgbRed: 9/255, green: 9/255, blue: 11/255, alpha: 1).cgColor
    ] as CFArray, locations: nil
)!
let folder = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let size = points * scale
        let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        let context = NSGraphicsContext(bitmapImageRep: image)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        let inset = CGFloat(size) * 100 / 1024
        let box = CGRect(x: 0, y: 0, width: size, height: size)
        context.cgContext.clear(box)
        // macOS app search puts nonstandard silhouettes inside a second
        // pale tile. Keep the 824/1024 footprint and use continuous corners.
        let tile = box.insetBy(dx: inset, dy: inset)
        let shape = RoundedRectangle(cornerRadius: tile.width * 0.224, style: .continuous)
        let cg = context.cgContext
        cg.addPath(shape.path(in: tile).cgPath)
        cg.clip()
        cg.drawLinearGradient(gradient,
            start: CGPoint(x: tile.minX, y: tile.maxY),
            end: CGPoint(x: tile.minX + tile.width * 0.22, y: tile.minY),
            options: [.drawsAfterEndLocation])
        art.draw(in: tile)
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(points)x\(points)" + (scale == 2 ? "@2x" : "") + ".png"
        try image.representation(using: .png, properties: [:])!.write(to: folder.appendingPathComponent(name))
    }
}
