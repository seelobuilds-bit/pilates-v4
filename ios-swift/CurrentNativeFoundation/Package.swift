// swift-tools-version: 6.0
import PackageDescription
import Foundation

// Xcode/iOS builds keep Stripe PaymentSheet by default. Host-only CI can set
// CURRENT_NATIVE_DISABLE_STRIPE=1 so `swift test` exercises the provider-
// neutral code without resolving or compiling the iOS-only SDK.
let includeStripePaymentSheet =
    ProcessInfo.processInfo.environment["CURRENT_NATIVE_DISABLE_STRIPE"] != "1"

let packageDependencies: [Package.Dependency] = includeStripePaymentSheet
    ? [.package(url: "https://github.com/stripe/stripe-ios-spm", from: "25.0.0")]
    : []

let foundationDependencies: [Target.Dependency] = includeStripePaymentSheet
    ? [
        .product(
            name: "StripePaymentSheet",
            package: "stripe-ios-spm",
            condition: .when(platforms: [.iOS])
        )
    ]
    : []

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
    dependencies: packageDependencies,
    targets: [
        .target(
            name: "CurrentNativeFoundation",
            dependencies: foundationDependencies
        ),
        .testTarget(
            name: "CurrentNativeFoundationTests",
            dependencies: ["CurrentNativeFoundation"]
        )
    ]
)
