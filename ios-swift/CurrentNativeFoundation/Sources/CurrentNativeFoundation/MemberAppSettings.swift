import Foundation

/// What the member side of the app needs beyond the shared start-up data: the per-studio
/// "new member look" switch and the studio's own photos. Sent by `/api/mobile/bootstrap` to members only.
public struct NativeMemberAppSettings: Decodable, Equatable, Sendable {
    public let newLook: Bool
    public let photos: [String]
    /// The studio's own colours and logo, and which tabs it has, as the server sent them with the
    /// switch. Only the new look uses these; the current look keeps the colours it has today.
    public var theme: StudioTheme?
    public var features: FeatureAvailability?

    public static let off = NativeMemberAppSettings(newLook: false, photos: [])

    public init(newLook: Bool, photos: [String] = [], theme: StudioTheme? = nil, features: FeatureAvailability? = nil) {
        self.newLook = newLook
        self.photos = photos
        self.theme = theme
        self.features = features
    }

    enum CodingKeys: String, CodingKey {
        case newLook
        case photos
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        newLook = (try? container.decodeIfPresent(Bool.self, forKey: .newLook)) ?? false
        photos = (try? container.decodeIfPresent([String].self, forKey: .photos)) ?? []
    }

    /// Photo addresses that are safe to load (https only).
    public var photoURLs: [URL] {
        photos.compactMap { URL(string: $0) }.filter { $0.scheme?.lowercased() == "https" }
    }
}

/// The owner and instructor side's switch (`apps.staffNewLook`) has the same shape: on/off and the studio's photos.
public typealias NativeStaffAppSettings = NativeMemberAppSettings

/// Reads only the parts of the start-up reply the new member look needs, each one on its own,
/// so a field this app version doesn't know never breaks it.
public struct NativeMemberAppEnvelope: Decodable, Sendable {
    public let memberApp: NativeMemberAppSettings?
    /// Sent to owners and instructors only: the new team look switch.
    public var staffApp: NativeStaffAppSettings? = nil
    public let branding: BrandingFoundation.Branding?
    public let features: FeatureAvailability?
    /// The reply as it arrived, kept so the app can open straight into the new look next time.
    public var rawData: Data? = nil

    public static let empty = NativeMemberAppEnvelope(memberApp: nil, branding: nil, features: nil)

    public init(memberApp: NativeMemberAppSettings?, branding: BrandingFoundation.Branding?, features: FeatureAvailability?) {
        self.memberApp = memberApp
        self.branding = branding
        self.features = features
    }

    enum CodingKeys: String, CodingKey {
        case memberApp
        case staffApp
        case brandingFoundation
        case features
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        memberApp = try? container.decodeIfPresent(NativeMemberAppSettings.self, forKey: .memberApp)
        staffApp = try? container.decodeIfPresent(NativeStaffAppSettings.self, forKey: .staffApp)
        branding = (try? container.decodeIfPresent(BrandingFoundation.self, forKey: .brandingFoundation))?.branding
        features = try? container.decodeIfPresent(FeatureAvailability.self, forKey: .features)
    }
}
