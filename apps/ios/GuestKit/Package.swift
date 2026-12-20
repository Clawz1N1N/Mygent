// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GuestKit",
    platforms: [.iOS(.v16), .macOS(.v12)],
    products: [.library(name: "GuestKit", targets: ["GuestKit"])],
    dependencies: [
        // ZIPFoundation 0.9.21. Only its streaming reader is used at runtime.
        .package(url: "https://github.com/weichsel/ZIPFoundation.git",
                 revision: "e7048f0569f0ba37df26f8357f560b9d25e9a284")
    ],
    targets: [
        .target(name: "GuestKit", dependencies: ["ZIPFoundation"]),
        .testTarget(name: "GuestKitTests", dependencies: ["GuestKit", "ZIPFoundation"])
    ])
