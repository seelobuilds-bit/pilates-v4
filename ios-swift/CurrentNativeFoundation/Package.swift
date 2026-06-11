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
    dependencies: [
        .package(url: "https://github.com/stripe/stripe-ios-spm", from: "25.0.0")
    ],
    targets: [
        .target(
            name: "CurrentNativeFoundation",
            dependencies: [
                .product(name: "StripePaymentSheet", package: "stripe-ios-spm")
            ]
        ),
        .testTarget(
            name: "CurrentNativeFoundationTests",
            dependencies: ["CurrentNativeFoundation"]
        )
    ]
)
