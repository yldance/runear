import AppKit
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: swift generate-icon.swift <output-png-path>\n", stderr)
    exit(1)
}

let outputPath = CommandLine.arguments[1]
let size: CGFloat = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(size),
    pixelsHigh: Int(size),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!

NSGraphicsContext.saveGraphicsState()
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = ctx
let cg = ctx.cgContext

// Clear transparent canvas
cg.clear(CGRect(x: 0, y: 0, width: size, height: size))

// macOS Big Sur / Sequoia standard icon inset & squircle rounded rect
let inset: CGFloat = 96
let iconRect = CGRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let cornerRadius: CGFloat = 190
let squircle = CGPath(roundedRect: iconRect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

// Subtle outer shadow
cg.saveGState()
cg.setShadow(offset: CGSize(width: 0, height: -18), blur: 36, color: NSColor(calibratedRed: 0.02, green: 0.03, blue: 0.08, alpha: 0.48).cgColor)
cg.addPath(squircle)
cg.setFillColor(NSColor(calibratedRed: 0.08, green: 0.10, blue: 0.18, alpha: 1.0).cgColor)
cg.fillPath()
cg.restoreGState()

// Clip to squircle for rich dark-indigo studio gradient
cg.saveGState()
cg.addPath(squircle)
cg.clip()

let colorSpace = CGColorSpaceCreateDeviceRGB()
let bgColors = [
    NSColor(calibratedRed: 0.07, green: 0.09, blue: 0.16, alpha: 1.0).cgColor,
    NSColor(calibratedRed: 0.13, green: 0.16, blue: 0.34, alpha: 1.0).cgColor,
    NSColor(calibratedRed: 0.22, green: 0.28, blue: 0.62, alpha: 1.0).cgColor,
] as CFArray
let bgGradient = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.55, 1.0])!
cg.drawLinearGradient(
    bgGradient,
    start: CGPoint(x: iconRect.minX, y: iconRect.minY),
    end: CGPoint(x: iconRect.maxX, y: iconRect.maxY),
    options: []
)

// Soft radial glow behind waveform
let glowColors = [
    NSColor(calibratedRed: 0.22, green: 0.74, blue: 0.97, alpha: 0.32).cgColor,
    NSColor(calibratedRed: 0.39, green: 0.40, blue: 0.95, alpha: 0.0).cgColor,
] as CFArray
let glowGradient = CGGradient(colorsSpace: colorSpace, colors: glowColors, locations: [0.0, 1.0])!
cg.drawRadialGradient(
    glowGradient,
    startCenter: CGPoint(x: size * 0.5, y: size * 0.48),
    startRadius: 20,
    endCenter: CGPoint(x: size * 0.5, y: size * 0.48),
    endRadius: 340,
    options: []
)

// Subtle glass rim highlight
cg.addPath(squircle)
cg.setStrokeColor(NSColor(calibratedWhite: 1.0, alpha: 0.18).cgColor)
cg.setLineWidth(8)
cg.strokePath()

// Headphone outer arc
let center = CGPoint(x: size / 2, y: size * 0.50)
let arcRadius: CGFloat = 235
cg.setStrokeColor(NSColor(calibratedWhite: 0.98, alpha: 0.96).cgColor)
cg.setLineWidth(44)
cg.setLineCap(.round)
cg.addArc(center: center, radius: arcRadius, startAngle: 0, endAngle: .pi, clockwise: false)
cg.strokePath()

// Left & Right ear cups (rounded capsules)
let cupWidth: CGFloat = 86
let cupHeight: CGFloat = 178
let cupY: CGFloat = center.y - 138
let leftCup = CGRect(x: center.x - arcRadius - cupWidth * 0.42, y: cupY, width: cupWidth, height: cupHeight)
let rightCup = CGRect(x: center.x + arcRadius - cupWidth * 0.58, y: cupY, width: cupWidth, height: cupHeight)

cg.setFillColor(NSColor(calibratedWhite: 0.98, alpha: 0.96).cgColor)
cg.addPath(CGPath(roundedRect: leftCup, cornerWidth: 38, cornerHeight: 38, transform: nil))
cg.addPath(CGPath(roundedRect: rightCup, cornerWidth: 38, cornerHeight: 38, transform: nil))
cg.fillPath()

// 3 central equalizer sound wave bars (emerald -> sky -> indigo)
let barWidth: CGFloat = 46
let barGap: CGFloat = 34
let barHeights: [CGFloat] = [128, 210, 152]
let barColors: [NSColor] = [
    NSColor(calibratedRed: 0.20, green: 0.83, blue: 0.60, alpha: 1.0), // emerald-400
    NSColor(calibratedRed: 0.22, green: 0.74, blue: 0.97, alpha: 1.0), // sky-400
    NSColor(calibratedRed: 0.51, green: 0.55, blue: 0.97, alpha: 1.0), // indigo-400
]
let totalBarsWidth = CGFloat(barHeights.count) * barWidth + CGFloat(barHeights.count - 1) * barGap
let startX = center.x - totalBarsWidth / 2
let barCenterY = center.y - 44

for (idx, h) in barHeights.enumerated() {
    let x = startX + CGFloat(idx) * (barWidth + barGap)
    let rect = CGRect(x: x, y: barCenterY - h / 2, width: barWidth, height: h)
    cg.setFillColor(barColors[idx].cgColor)
    cg.addPath(CGPath(roundedRect: rect, cornerWidth: barWidth / 2, cornerHeight: barWidth / 2, transform: nil))
    cg.fillPath()
}

cg.restoreGState()
NSGraphicsContext.restoreGraphicsState()

let pngData = rep.representation(using: .png, properties: [:])!
try pngData.write(to: URL(fileURLWithPath: outputPath))
print("ICON_PNG_OK \(outputPath)")
