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
        .package(url: "https://github.com/stripe/stripe-ios-spm", from: "25.0.0"),
        .package(url: "https://github.com/RyftPay/ryft-ios", from: "2.0.0")
    ],
    targets: [
        .target(
            name: "CurrentNativeFoundation",
            dependencies: [
                .product(
                    name: "StripePaymentSheet",
                    package: "stripe-ios-spm",
                    condition: .when(platforms: [.iOS])
                ),
                .product(
                    name: "RyftCore",
                    package: "ryft-ios",
                    condition: .when(platforms: [.iOS])
                ),
                .product(
                    name: "RyftUI",
                    package: "ryft-ios",
                    condition: .when(platforms: [.iOS])
                )
            ]
        ),
        .testTarget(
            name: "CurrentNativeFoundationTests",
            dependencies: ["CurrentNativeFoundation"]
        )
    ]
)
