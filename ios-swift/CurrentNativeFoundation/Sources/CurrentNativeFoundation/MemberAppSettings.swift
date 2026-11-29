import Foundation

/// What the member side of the app needs beyond the shared start-up data: the per-studio
/// "new member look" switch and the studio's own photos. Sent by `/api/mobile/bootstrap` to members only.
public struct NativeMemberAppSettings: Decodable, Equatable, Sendable {
    public let newLook: Bool
    public let photos: [String]

    public static let off = NativeMemberAppSettings(newLook: false, photos: [])

    public init(newLook: Bool, photos: [String] = []) {
        self.newLook = newLook
        self.photos = photos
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

/// Reads only the member part of the start-up reply, so a field this app version doesn't know never breaks it.
struct NativeMemberAppEnvelope: Decodable {
    let memberApp: NativeMemberAppSettings?

    enum CodingKeys: String, CodingKey {
        case memberApp
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        memberApp = try? container.decodeIfPresent(NativeMemberAppSettings.self, forKey: .memberApp)
    }
}
