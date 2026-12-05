// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "InvariantMac",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "InvariantMac", targets: ["InvariantMac"])],
    targets: [
        .executableTarget(
            name: "InvariantMac",
            resources: [.copy("BrandAssets")],
            swiftSettings: [
                .defaultIsolation(MainActor.self),
                .enableUpcomingFeature("NonisolatedNonsendingByDefault")
            ]
        )
    ]
)
