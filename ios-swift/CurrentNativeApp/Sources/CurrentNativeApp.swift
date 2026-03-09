import SwiftUI
import CurrentNativeFoundation

@main
struct CurrentNativeApp: App {
    var body: some Scene {
        WindowGroup {
            NativeAppHostView(
                baseURL: URL(string: "https://www.thecurrent.app")!,
                studioSubdomain: "current-demo-admin"
            )
        }
    }
}
