// Run with swift render.swift on macOS with FFmpeg on PATH.
import CoreGraphics
import CoreText
import Foundation

private struct Film {
    let name: String
    let height: Int
    let duration: Double
    let lockupAt: Double
    let dark: Bool
    let width = 1440
    let rate = 30

    static let web = Film(name: "invariant-web", height: 810, duration: 3.5, lockupAt: 1.65, dark: true)
    static let macOS = Film(name: "invariant-macos", height: 900, duration: 2.4, lockupAt: 0.94, dark: false)
}

private let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
private let ink = color(0x101420)
private let paper = color(0xF5F2EA)
private let cobalt = color(0x2448DB)
private let frost = color(0xDCE7FF)

private func color(_ hex: Int, alpha: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: sRGB, components: [
        CGFloat((hex >> 16) & 255) / 255,
        CGFloat((hex >> 8) & 255) / 255,
        CGFloat(hex & 255) / 255,
        alpha,
    ])!
}

private func opacity(_ color: CGColor, _ alpha: Double) -> CGColor {
    color.copy(alpha: CGFloat(alpha))!
}

private func gradient(_ colors: [CGColor]) -> CGGradient {
    CGGradient(colorsSpace: sRGB, colors: colors as CFArray, locations: nil)!
}

private func point(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x, y: y) }
private func lerp(_ left: Double, _ right: Double, _ t: Double) -> Double { left + (right - left) * t }

private func progress(_ t: Double, _ start: Double, _ end: Double) -> Double {
    min(max((t - start) / (end - start), 0), 1)
}

private struct Easing {
    let a: CGPoint
    let b: CGPoint

    static let arrive = Easing(a: point(0.23, 1), b: point(0.32, 1))
    static let travel = Easing(a: point(0.77, 0), b: point(0.175, 1))

    func callAsFunction(_ x: Double) -> Double {
        if x == 0 || x == 1 { return x }
        func sample(_ t: Double, _ p: Double, _ q: Double) -> Double {
            let s = 1 - t
            return 3 * s * s * t * p + 3 * s * t * t * q + t * t * t
        }
        var min = 0.0
        var max = 1.0
        for _ in 0..<18 {
            let t = (min + max) / 2
            if sample(t, a.x, b.x) < x { min = t } else { max = t }
        }
        return sample((min + max) / 2, a.y, b.y)
    }
}

private func polygon(_ points: [CGPoint]) -> CGPath {
    let path = CGMutablePath()
    path.addLines(between: points)
    path.closeSubpath()
    return path
}

private func markPaths() -> [CGPath] {
    // Same 24-degree shear and opposed open brackets as the site mark.
    let shear = tan(24 * Double.pi / 180)
    func bracket(_ vertices: [(Double, Double)]) -> CGPath {
        polygon(vertices.map { x, y in point(x - 11.5 - (y - 11) * shear, y - 11) })
    }
    return [
        bracket([(2, 0), (10, 0), (10, 2), (4, 2), (4, 20), (10, 20), (10, 22), (2, 22)]),
        bracket([(13, 0), (21, 0), (21, 22), (13, 22), (13, 20), (19, 20), (19, 2), (13, 2)]),
    ]
}

private func wordmark(_ font: CGFont) -> CGPath {
    let base = CTFontCreateWithGraphicsFont(font, 73, nil, nil)
    let descriptor = CTFontDescriptorCreateCopyWithVariation(CTFontCopyFontDescriptor(base), 0x77676874 as NSNumber, 570)
    let face = CTFontCreateCopyWithAttributes(base, 73, nil, descriptor)
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: "INVARIANT", attributes: [
        NSAttributedString.Key(rawValue: kCTFontAttributeName as String): face,
        NSAttributedString.Key(rawValue: kCTKernAttributeName as String): -1.7,
    ]))
    let result = CGMutablePath()
    for run in CTLineGetGlyphRuns(line) as! [CTRun] {
        let count = CTRunGetGlyphCount(run)
        var glyphs = Array(repeating: CGGlyph(0), count: count)
        var positions = Array(repeating: CGPoint.zero, count: count)
        CTRunGetGlyphs(run, CFRange(), &glyphs)
        CTRunGetPositions(run, CFRange(), &positions)
        for (glyph, position) in zip(glyphs, positions) {
            if let outline = CTFontCreatePathForGlyph(face, glyph, nil) {
                result.addPath(outline, transform: CGAffineTransform(translationX: position.x, y: position.y))
            }
        }
    }
    return result
}

private struct Stage {
    let context: CGContext
    let film: Film
    let word: CGPath
    let marks = markPaths()

    var width: Double { Double(film.width) }
    var height: Double { Double(film.height) }
    var centerY: Double { height * (film.dark ? 0.455 : 0.48) }

    func frame(at t: Double) {
        context.saveGState()
        context.translateBy(x: 0, y: height)
        context.scaleBy(x: 1, y: -1)
        background()
        terrain(at: t)
        signal(at: t)
        lockup(at: t)
        context.restoreGState()
    }

    private func background() {
        let colors = film.dark
            ? [color(0x071329), color(0x0B1C4E), color(0x112A78)]
            : [color(0xFCFAF5), paper, color(0xE7E5F0)]
        let extend: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        context.drawLinearGradient(gradient(colors), start: point(0, 0), end: point(width, height), options: extend)
        let glow = film.dark ? color(0x2F53E3, alpha: 0.46) : color(0xFFFFFF, alpha: 0.78)
        let origin = point(width * (film.dark ? 0.87 : 0.32), height * 0.63)
        context.drawRadialGradient(
            gradient([glow, opacity(glow, 0)]), startCenter: origin, startRadius: 0,
            endCenter: origin, endRadius: 680, options: []
        )
    }

    private func terrain(at t: Double) {
        let arrive = Easing.arrive(progress(t, 0, film.dark ? 2.06 : 1.15))
        let count = film.dark ? 30 : 14
        let base = film.dark ? 0.65 : 0.72
        let crest = lerp(0.74, 0.64, arrive)
        let drift = (1 - arrive) * (film.dark ? 33 : 15)
        let rows = (0...count).map { line in
            let depth = Double(line) / Double(count)
            return (0...108).map { vertex -> CGPoint in
                let u = Double(vertex) / 96 - 0.06
                let fold = exp(-pow((u - crest - depth * 0.13) / (0.20 + depth * 0.06), 2))
                let rise = height * ((film.dark ? 0.19 : 0.10) + depth * 0.07) * fold
                let tide = sin(u * 7.3 + depth * 1.6 - 0.5) * (film.dark ? 32 : 20)
                let y = height * (base + depth * (0.24 + 0.20 * u)) + tide - rise + drift
                return point(u * width, y)
            }
        }

        if film.dark {
            for index in 0..<count {
                let fraction = Double(index) / Double(count)
                context.setFillColor(color(index.isMultiple(of: 3) ? 0x395BE5 : 0x163DAA, alpha: lerp(0.04, 0.24, fraction)))
                context.addPath(polygon(rows[index] + rows[index + 1].reversed()))
                context.fillPath()
            }
        }

        for (index, row) in rows.enumerated() {
            context.setLineWidth(index.isMultiple(of: 5) ? 1.35 : 0.8)
            let fraction = Double(index) / Double(count)
            let tint = film.dark ? frost : cobalt
            let alpha = film.dark ? lerp(0.32, 0.14, fraction) : lerp(0.14, 0.04, fraction)
            context.setStrokeColor(opacity(tint, alpha))
            context.addLines(between: row)
            context.strokePath()
        }
    }

    private func signal(at t: Double) {
        let begin = film.dark ? 0.94 : 0.56
        let pass = Easing.travel(progress(t, 0, begin))
        let exit = Easing.travel(progress(t, begin * 0.63, begin * 1.34))
        let fade = 1 - Easing.arrive(progress(t, begin * 0.86, begin * 1.85))
        guard fade > 0 else { return }
        let signal = film.dark ? frost : cobalt
        let center = width * 0.5
        let entry = lerp(width * 0.10, center - 68, pass)
        let leave = lerp(center + 64, width * 0.89, exit)
        for lane in [-1, 0, 1] {
            let y = centerY + Double(lane) * 14
            let tail = Double(68 - 22 * abs(lane))
            context.setStrokeColor(opacity(signal, fade * (lane == 0 ? 0.47 : 0.15)))
            context.setLineWidth(lane == 0 ? 1.8 : 1)
            context.addLines(between: [point(max(0, entry - tail), y), point(entry, y)])
            context.strokePath()
            if exit > 0 {
                context.addLines(between: [point(max(center + 64, leave - tail), y), point(leave, y)])
                context.strokePath()
            }
        }
        context.setFillColor(opacity(signal, fade))
        context.fillEllipse(in: CGRect(x: entry - 3, y: centerY - 3, width: 6, height: 6))
        if exit > 0 {
            context.fillEllipse(in: CGRect(x: leave - 3, y: centerY - 3, width: 6, height: 6))
        }
    }

    private func lockup(at t: Double) {
        let found = Easing.arrive(progress(t, 0, film.dark ? 0.92 : 0.53))
        let compose = Easing.travel(progress(t, film.lockupAt * 0.47, film.lockupAt))
        let showWord = Easing.arrive(progress(t, film.lockupAt * 0.70, film.lockupAt * 1.24))
        let wordBounds = word.boundingBoxOfPath
        let groupSize = 122 + 30 + wordBounds.width
        let markAtRest = (width - groupSize) / 2 + 61
        let x = lerp(width / 2, markAtRest, compose)
        let size = lerp(5.8, 4.65, compose)
        let fill = film.dark ? paper : cobalt
        let bevel = film.dark ? color(0x6E98FF) : color(0x142C95)

        for (index, mark) in marks.enumerated() {
            let direction = index == 0 ? -1.0 : 1.0
            context.saveGState()
            context.translateBy(x: x + direction * (1 - found) * 68, y: centerY + direction * (1 - found) * 14)
            context.scaleBy(x: size, y: size)
            context.saveGState()
            context.translateBy(x: 0.94, y: 1.13)
            context.setFillColor(opacity(bevel, lerp(0.6, 0.10, compose) * found))
            context.addPath(mark)
            context.fillPath()
            context.restoreGState()
            context.setFillColor(opacity(fill, lerp(0.12, 1, found)))
            context.addPath(mark)
            context.fillPath()
            context.restoreGState()
        }

        if showWord > 0 {
            let wordX = x + size * 14.5 + 24 - wordBounds.minX + (1 - showWord) * 8
            context.saveGState()
            context.translateBy(x: wordX, y: centerY + wordBounds.midY)
            context.scaleBy(x: 1, y: -1)
            context.setFillColor(opacity(film.dark ? paper : ink, showWord))
            context.addPath(word)
            context.fillPath()
            context.restoreGState()
        }
    }
}

private struct RenderError: Error { let message: String }

private func encode(_ stage: Stage, directory: URL, poster: Bool) throws {
    let film = stage.film
    let ffmpeg = Process()
    let input = Pipe()
    let format = poster ? "webp" : "mp4"
    let output = directory.appendingPathComponent(film.name).appendingPathExtension(format)
    let staging = directory.appendingPathComponent(".\(film.name)-\(UUID().uuidString)").appendingPathExtension(format)
    defer { try? FileManager.default.removeItem(at: staging) }
    let args = poster
        ? ["-frames:v", "1", "-c:v", "libwebp", "-quality", "88"]
        : ["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-an", "-c:v", "libx264",
           "-preset", "medium", "-tune", "animation", "-crf", "18", "-profile:v", "high", "-movflags", "+faststart",
           "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]
    ffmpeg.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    ffmpeg.arguments = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pixel_format", "bgra",
                        "-video_size", "\(film.width)x\(film.height)", "-framerate", "\(film.rate)", "-i", "pipe:0"] + args + [staging.path]
    ffmpeg.standardInput = input
    try ffmpeg.run()
    let buffer = Data(bytesNoCopy: stage.context.data!, count: stage.context.bytesPerRow * film.height, deallocator: .none)
    let frameCount = poster ? 1 : Int(film.duration * Double(film.rate))
    for frame in 0..<frameCount {
        stage.frame(at: poster ? film.duration : Double(frame) / Double(film.rate))
        try input.fileHandleForWriting.write(contentsOf: buffer)
    }
    try input.fileHandleForWriting.close()
    ffmpeg.waitUntilExit()
    guard ffmpeg.terminationStatus == 0, rename(staging.path, output.path) == 0 else {
        throw RenderError(message: "FFmpeg could not write \(output.path)")
    }
}

private func main() throws {
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    let fontStyle = directory.deletingLastPathComponent().appendingPathComponent("space-grotesk.css")
    let source = try String(contentsOf: fontStyle, encoding: .utf8)
    let dataRange = source.range(of: "data:font/ttf;base64,")
    guard let dataRange, let encoded = source[dataRange.upperBound...].split(separator: "\"").first,
          let bytes = Data(base64Encoded: String(encoded)), let provider = CGDataProvider(data: bytes as CFData),
          let font = CGFont(provider) else { throw RenderError(message: "The site's local Space Grotesk font could not load") }
    let word = wordmark(font)
    for film in [Film.web, .macOS] {
        let bitmap = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let context = CGContext(data: nil, width: film.width, height: film.height, bitsPerComponent: 8,
                                      bytesPerRow: film.width * 4, space: sRGB, bitmapInfo: bitmap) else {
            throw RenderError(message: "Unable to create the frame for \(film.name)")
        }
        let stage = Stage(context: context, film: film, word: word)
        try encode(stage, directory: directory, poster: false)
        try encode(stage, directory: directory, poster: true)
        print("\(film.name): \(film.width)×\(film.height), \(film.duration) s, \(film.rate) fps")
    }
}

try main()
