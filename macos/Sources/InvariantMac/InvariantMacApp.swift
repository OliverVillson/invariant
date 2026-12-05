import AppKit
import AVKit
import SwiftUI

@main
struct InvariantMacApp: App {
    @State private var host = Host()

    var body: some Scene {
        Window("INVARIANT", id: "workspaces") {
            WorkspaceView()
                .frame(minWidth: 830, minHeight: 600)
                .tint(Brand.accent)
        }
        .defaultSize(width: 1240, height: 800)
        .commands {
            CommandGroup(after: .appInfo) { OpeningFilmCommand() }
        }

        Window("Journal de sécurité", id: "activity") {
            ActivityView(host: host)
                .frame(minWidth: 970, minHeight: 610)
                .tint(Brand.accent)
                .task { await host.watch() }
        }
        .defaultSize(width: 1240, height: 760)

        Window("Film d’ouverture", id: "opening-film") {
            OpeningFilmView().frame(minWidth: 450, minHeight: 282)
        }
        .defaultSize(width: 720, height: 450)

        MenuBarExtra {
            MenuBarMenu()
        } label: {
            Image(nsImage: Brand.menuBarMark).accessibilityLabel("INVARIANT")
        }
    }
}

private struct MenuBarMenu: View {
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Button("Espaces de travail") { show("workspaces") }
        Button("Journal de sécurité") { show("activity") }
        Divider()
        Button("Quitter INVARIANT") { NSApp.terminate(nil) }.keyboardShortcut("q")
    }

    private func show(_ id: String) {
        openWindow(id: id)
        NSApp.activate()
    }
}

private struct OpeningFilmCommand: View {
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Button("Voir le film d’ouverture") { openWindow(id: "opening-film") }
    }
}

private struct OpeningFilmView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var player: AVPlayer?

    var body: some View {
        Group {
            if reduceMotion, let url = asset("webp"), let poster = NSImage(contentsOf: url) {
                Image(nsImage: poster).resizable().scaledToFit().accessibilityLabel("Film d’ouverture INVARIANT")
            } else if let player {
                VideoPlayer(player: player).accessibilityLabel("Film d’ouverture INVARIANT")
            } else if asset("mp4") == nil {
                ContentUnavailableView("Film d’ouverture indisponible", systemImage: "play.rectangle")
                    .foregroundStyle(Brand.paper)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Brand.hero)
        .task(id: reduceMotion) {
            guard !reduceMotion, let url = asset("mp4") else {
                player?.pause()
                player = nil
                return
            }
            let clip = AVPlayer(url: url)
            player = clip
            clip.play()
        }
        .onDisappear {
            player?.pause()
            player = nil
        }
    }

    private func asset(_ extensionName: String) -> URL? {
        Bundle.main.url(forResource: "invariant-macos", withExtension: extensionName, subdirectory: "Motion")
    }
}

enum Brand {
    static let canvas = adaptive(light: 0xF5F2EA, dark: 0x151A26)
    static let surface = adaptive(light: 0xFFFCF6, dark: 0x1B2230)
    static let ink = adaptive(light: 0x101420, dark: 0xF5F2EA)
    static let muted = adaptive(light: 0x5D6576, dark: 0xAEB8CD)
    static let rule = adaptive(light: 0xD7D9DE, dark: 0x3B4353)
    static let accent = adaptive(light: 0x2448DB, dark: 0x9EAEFF)
    static let hero = Color(nsColor: rgb(0x101420))
    static let paper = Color(nsColor: rgb(0xF5F2EA))

    static func status(_ decision: Decision) -> (foreground: Color, background: Color) {
        switch decision {
        case .allow: (adaptive(light: 0x176344, dark: 0xA0DFC0), adaptive(light: 0xE7F2E9, dark: 0x203932))
        case .review: (adaptive(light: 0x805108, dark: 0xF4C985), adaptive(light: 0xF8EBD3, dark: 0x483925))
        case .block: (adaptive(light: 0x9C2E39, dark: 0xFFADB3), adaptive(light: 0xF8E7E8, dark: 0x4A2C36))
        }
    }

    /// The split parallelogram (landing/assets/vector/mark-cobalt.svg), drawn as a template so macOS tints it.
    static let menuBarMark: NSImage = {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
            let s: CGFloat = 18 / 32
            let mark = NSBezierPath()
            for half in [[(16, 5), (9, 5), (1, 27), (8, 27)], [(24, 5), (31, 5), (23, 27), (16, 27)]] {
                mark.move(to: NSPoint(x: CGFloat(half[0].0) * s, y: CGFloat(half[0].1) * s))
                for point in half.dropFirst() { mark.line(to: NSPoint(x: CGFloat(point.0) * s, y: CGFloat(point.1) * s)) }
            }
            mark.lineWidth = 1.6
            mark.lineJoinStyle = .round
            mark.lineCapStyle = .square
            NSColor.black.setStroke()
            mark.stroke()
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "INVARIANT"
        return image
    }()

    static let wordmark = asset("wordmark")
    static let cover = asset("seuil")

    private static func asset(_ name: String) -> NSImage? {
        let packaged = Bundle.main.resourceURL?
            .appendingPathComponent("InvariantMac_InvariantMac.bundle")
            .appendingPathComponent("BrandAssets")
            .appendingPathComponent(name)
            .appendingPathExtension("png")
        if let packaged, let image = NSImage(contentsOf: packaged) { return image }

        guard let url = Bundle.module.url(
            forResource: name,
            withExtension: "png",
            subdirectory: "BrandAssets"
        ) else { return nil }
        return NSImage(contentsOf: url)
    }

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            rgb(appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light)
        })
    }

    private nonisolated static func rgb(_ hex: UInt32) -> NSColor {
        NSColor(
            srgbRed: CGFloat((hex >> 16) & 255) / 255,
            green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255,
            alpha: 1
        )
    }
}
