import SwiftUI
import CurrentNativeFoundation

@main
struct CurrentNativeApp: App {
    private let config = StudioNativeAppConfig.load()

    var body: some Scene {
        WindowGroup {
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
                )
            )
        }
    }
}
