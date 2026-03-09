import SwiftUI
import CurrentNativeFoundation

@main
struct CurrentNativeApp: App {
    private let config = StudioNativeAppConfig.load()

    var body: some Scene {
        WindowGroup {
            NativeAppHostView(
                baseURL: config.baseURL,
                studioSubdomain: config.studioSubdomain
            )
        }
    }
}
