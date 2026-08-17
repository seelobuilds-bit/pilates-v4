import Foundation

enum StudioNativeAppConfigError: LocalizedError {
    case missingResource
    case invalidResource
    case invalidEnvironment
    case invalidProductionIdentity

    var errorDescription: String? {
        switch self {
        case .missingResource:
            "The studio release configuration is missing."
        case .invalidResource:
            "The studio release configuration is invalid."
        case .invalidEnvironment:
            "The studio release environment is invalid."
        case .invalidProductionIdentity:
            "The production studio identity does not match this release."
        }
    }
}

struct StudioNativeAppConfig: Sendable {
    let baseURL: URL
    let environment: String
    let studioSubdomain: String
    let appDisplayName: String
    let primaryColor: String

    static func load(bundle: Bundle = .main) throws -> StudioNativeAppConfig {
        guard
            let url = bundle.url(forResource: "StudioNativeConfig", withExtension: "plist")
        else {
            throw StudioNativeAppConfigError.missingResource
        }
        guard
            let data = try? Data(contentsOf: url),
            let raw = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
        else {
            throw StudioNativeAppConfigError.invalidResource
        }

        guard
            let baseURLValue = (raw["BaseURL"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
            let baseURL = URL(string: baseURLValue),
            baseURL.scheme?.lowercased() == "https",
            let environment = (raw["Environment"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
            let studioSubdomain = (raw["StudioSubdomain"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
            !studioSubdomain.isEmpty,
            let appDisplayName = (raw["AppDisplayName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
            !appDisplayName.isEmpty,
            let primaryColor = (raw["PrimaryColor"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
            primaryColor.range(of: "^#[0-9A-Fa-f]{6}$", options: .regularExpression) != nil
        else {
            throw StudioNativeAppConfigError.invalidResource
        }

        guard environment == "production" || environment == "review" else {
            throw StudioNativeAppConfigError.invalidEnvironment
        }
        if environment == "production" {
            guard
                baseURL.host?.lowercased() == "www.thecurrent.app",
                !studioSubdomain.contains("review")
            else {
                throw StudioNativeAppConfigError.invalidProductionIdentity
            }
        }

        return StudioNativeAppConfig(
            baseURL: baseURL,
            environment: environment,
            studioSubdomain: studioSubdomain,
            appDisplayName: appDisplayName,
            primaryColor: primaryColor
        )
    }
}
