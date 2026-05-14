// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CurrentNativeFoundation",
    platforms: [
        .iOS(.v18),
        .macOS(.v15)
    ],
    products: [
        .library(
            name: "CurrentNativeFoundation",
            targets: ["CurrentNativeFoundation"]
        )
    ],
    targets: [
        .target(
            name: "CurrentNativeFoundation"
        ),
        .testTarget(
            name: "CurrentNativeFoundationTests",
            dependencies: ["CurrentNativeFoundation"]
        )
    ]
)
