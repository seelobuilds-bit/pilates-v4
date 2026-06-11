import Foundation

struct StudioNativeAppConfig: Sendable {
    let baseURL: URL
    let studioSubdomain: String
    let appDisplayName: String
    let primaryColor: String

    static func load(bundle: Bundle = .main) -> StudioNativeAppConfig {
        let fallback = StudioNativeAppConfig(
            baseURL: URL(string: "https://staging.thecurrent.app")!,
            studioSubdomain: "current-demo-admin",
            appDisplayName: "Current",
            primaryColor: "#111111"
        )

        guard
            let url = bundle.url(forResource: "StudioNativeConfig", withExtension: "plist"),
            let data = try? Data(contentsOf: url),
            let raw = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
        else {
            return fallback
        }

        let baseURL = (raw["BaseURL"] as? String).flatMap(URL.init(string:)) ?? fallback.baseURL
        let studioSubdomain = (raw["StudioSubdomain"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let appDisplayName = (raw["AppDisplayName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let primaryColor = (raw["PrimaryColor"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return StudioNativeAppConfig(
            baseURL: baseURL,
            studioSubdomain: (studioSubdomain?.isEmpty == false ? studioSubdomain! : fallback.studioSubdomain),
            appDisplayName: (appDisplayName?.isEmpty == false ? appDisplayName! : fallback.appDisplayName),
            primaryColor: (primaryColor?.isEmpty == false ? primaryColor! : fallback.primaryColor)
        )
    }
}
