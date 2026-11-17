import SwiftUI
import CurrentNativeFoundation

@main
struct CurrentNativeApp: App {
    // Push notifications: Apple's token, foreground banners and taps (NativePushNotifications.swift).
    @UIApplicationDelegateAdaptor(NativePushAppDelegate.self) private var pushAppDelegate
    private let configResult: Result<StudioNativeAppConfig, Error>

    init() {
        configResult = Result { try StudioNativeAppConfig.load() }
        // Apple's sandbox or production push service, read from this build's signing (App Store
        // and TestFlight builds use production); the simulator follows Debug/Release.
#if DEBUG
        NativePushRegistrar.shared.environment = .detect(debugBuild: true)
#else
        NativePushRegistrar.shared.environment = .detect(debugBuild: false)
#endif
    }

    var body: some Scene {
        WindowGroup {
            Group {
                switch configResult {
                case .success(let config):
#if DEBUG
                    if ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_MODE"] == "member-notes" {
                        NativePersonalNotesPreviewScreen(theme: screenshotTheme(config: config))
                    } else if ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_MODE"] == "booking-options" {
                        NativeBookingOptionsSheet(
                            card: NativePreviewDataFactory.clientBookings().bookNext[0],
                            theme: screenshotTheme(config: config)
                        ) { _, _, _, _ in }
                    } else if ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_MODE"] == "booking-confirmation" {
                        NativeBookingConfirmationSheet(
                            card: NativePreviewDataFactory.clientBookings().bookNext[0],
                            theme: screenshotTheme(config: config)
                        )
                    } else if ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_MODE"] == "calendar" {
                        NativeCalendarPickerPreviewScreen(
                            theme: screenshotTheme(config: config)
                        )
                    } else if ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_MODE"] == "signup" {
                        NativeRegistrationPreviewScreen(
                            displayName: config.appDisplayName,
                            studioSubdomain: config.studioSubdomain,
                            theme: screenshotTheme(config: config)
                        )
                    } else if ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_MODE"] == "1" {
                        SwiftUIAppShell(
                            role: .client,
                            theme: screenshotTheme(config: config),
                            initialTab: ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_TAB"]
                                .flatMap(RootTab.init(rawValue:))
                        )
                    } else {
                        productionHost(config: config)
                    }
#else
                    productionHost(config: config)
#endif
                case .failure(let error):
                    ContentUnavailableView(
                        "Configuration unavailable",
                        systemImage: "exclamationmark.triangle",
                        description: Text(
                            (error as? LocalizedError)?.errorDescription
                                ?? "This app build is not configured for a studio."
                        )
                    )
                }
            }
            .preferredColorScheme(.light)
        }
    }

    private func productionHost(config: StudioNativeAppConfig) -> some View {
        NativeAppHostView(
            baseURL: config.baseURL,
            studioSubdomain: config.studioSubdomain,
            lockedStudioAppDisplayName: config.appDisplayName,
            lockedStudioTheme: StudioTheme(
                primaryColorHex: config.primaryColor,
                primaryStrongHex: config.primaryColor,
                accentSoftHex: "#F2F2F2",
                canvasColorHex: "#F9F9F9",
                surfaceColorHex: "#FFFFFF",
                subtleColorHex: "#EBEBEB",
                textPrimaryHex: "#0D0D0D",
                textMutedHex: "#706F6E",
                logoURL: nil,
                logoInverseURL: nil,
                logoScale: 100
            ),
            applePayConfiguration: config.applePayConfiguration,
            pushRegistrar: NativePushRegistrar.shared
        )
    }

    private func screenshotTheme(config: StudioNativeAppConfig) -> StudioTheme {
        StudioTheme(
            primaryColorHex: config.primaryColor,
            primaryStrongHex: config.primaryColor,
            accentSoftHex: "#F2F2F2",
            canvasColorHex: "#F9F9F9",
            surfaceColorHex: "#FFFFFF",
            subtleColorHex: "#EBEBEB",
            textPrimaryHex: "#0D0D0D",
            textMutedHex: "#706F6E",
            logoURL: nil,
            logoInverseURL: nil,
            logoScale: 100
        )
    }
}
