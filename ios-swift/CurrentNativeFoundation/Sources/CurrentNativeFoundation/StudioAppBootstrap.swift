import Foundation

public struct StudioAppBootstrap: Decodable, Equatable, Sendable {
    public let studio: StudioIdentity
    public let brandingFoundation: BrandingFoundation
    public let features: FeatureAvailability
    public let links: AppLinks

    public init(
        studio: StudioIdentity,
        brandingFoundation: BrandingFoundation,
        features: FeatureAvailability,
        links: AppLinks
    ) {
        self.studio = studio
        self.brandingFoundation = brandingFoundation
        self.features = features
        self.links = links
    }
}

public struct StudioIdentity: Decodable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let subdomain: String
    public let country: String?
    public let currency: String?

    public init(id: String, name: String, subdomain: String, country: String? = nil, currency: String? = nil) {
        self.id = id
        self.name = name
        self.subdomain = subdomain
        self.country = country
        self.currency = currency
    }
}

public struct BrandingFoundation: Decodable, Equatable, Sendable {
    public let branding: Branding
    public let typography: Typography
    public let app: AppMetadata

    public init(branding: Branding, typography: Typography, app: AppMetadata) {
        self.branding = branding
        self.typography = typography
        self.app = app
    }

    public struct Branding: Decodable, Equatable, Sendable {
        public let primaryColor: String
        public let primaryStrong: String
        public let accentSoft: String
        public let canvasColor: String
        public let surfaceColor: String
        public let subtleColor: String
        public let textPrimary: String
        public let textMuted: String
        public let logoUrl: String?
        public let logoInverseUrl: String?
        public let logoScale: Int

        enum CodingKeys: String, CodingKey {
            case primaryColor
            case primaryStrong
            case primaryColorStrong
            case accentSoft
            case canvasColor
            case surfaceColor
            case subtleColor
            case textPrimary
            case textMuted
            case logoUrl
            case logoInverseUrl
            case logoScale
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            primaryColor = try container.decode(String.self, forKey: .primaryColor)
            primaryStrong =
                try container.decodeIfPresent(String.self, forKey: .primaryStrong) ??
                container.decode(String.self, forKey: .primaryColorStrong)
            accentSoft = try container.decode(String.self, forKey: .accentSoft)
            canvasColor = try container.decode(String.self, forKey: .canvasColor)
            surfaceColor = try container.decode(String.self, forKey: .surfaceColor)
            subtleColor = try container.decode(String.self, forKey: .subtleColor)
            textPrimary = try container.decode(String.self, forKey: .textPrimary)
            textMuted = try container.decode(String.self, forKey: .textMuted)
            logoUrl = try container.decodeIfPresent(String.self, forKey: .logoUrl)
            logoInverseUrl = try container.decodeIfPresent(String.self, forKey: .logoInverseUrl)
            logoScale = try container.decode(Int.self, forKey: .logoScale)
        }
    }

    public struct Typography: Decodable, Equatable, Sendable {
        public let displayFontKey: String
        public let bodyFontKey: String
        public let displayFontFamily: String?
        public let bodyFontFamily: String?
        public let displayFontSourceUrl: String?
        public let bodyFontSourceUrl: String?
    }

    public struct AppMetadata: Decodable, Equatable, Sendable {
        public let appDisplayName: String
        public let appStoreSubtitle: String?
        public let supportEmail: String?
        public let supportUrl: String?
        public let privacyPolicyUrl: String?
        public let termsUrl: String?
        public let appIconUrl: String?
        public let splashImageUrl: String?
        public let splashBackgroundColor: String?
        public let iosBundleIdentifier: String?
        public let androidPackageName: String?

        enum CodingKeys: String, CodingKey {
            case appDisplayName
            case appStoreSubtitle
            case supportEmail
            case supportUrl
            case privacyPolicyUrl
            case termsUrl
            case appIconUrl
            case iconUrl
            case splashImageUrl
            case splashBackgroundColor
            case iosBundleIdentifier
            case androidPackageName
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            appDisplayName = try container.decode(String.self, forKey: .appDisplayName)
            appStoreSubtitle = try container.decodeIfPresent(String.self, forKey: .appStoreSubtitle)
            supportEmail = try container.decodeIfPresent(String.self, forKey: .supportEmail)
            supportUrl = try container.decodeIfPresent(String.self, forKey: .supportUrl)
            privacyPolicyUrl = try container.decodeIfPresent(String.self, forKey: .privacyPolicyUrl)
            termsUrl = try container.decodeIfPresent(String.self, forKey: .termsUrl)
            appIconUrl =
                try container.decodeIfPresent(String.self, forKey: .appIconUrl) ??
                container.decodeIfPresent(String.self, forKey: .iconUrl)
            splashImageUrl = try container.decodeIfPresent(String.self, forKey: .splashImageUrl)
            splashBackgroundColor = try container.decodeIfPresent(String.self, forKey: .splashBackgroundColor)
            iosBundleIdentifier = try container.decodeIfPresent(String.self, forKey: .iosBundleIdentifier)
            androidPackageName = try container.decodeIfPresent(String.self, forKey: .androidPackageName)
        }
    }
}

public struct FeatureAvailability: Decodable, Equatable, Sendable {
    public let invoicesEnabled: Bool
    public let employeesEnabled: Bool
    public let timeOffEnabled: Bool
    public let marketingEnabled: Bool
    public let inboxEnabled: Bool
    public let reportsEnabled: Bool
    public let classFlowsEnabled: Bool
    public let communityEnabled: Bool
    public let vaultEnabled: Bool
    public let storeEnabled: Bool
    public let leaderboardsEnabled: Bool
    public let socialEnabled: Bool
    public let formsEnabled: Bool
    public let teacherInboxEnabled: Bool
    public let teacherReportsEnabled: Bool

    enum CodingKeys: String, CodingKey {
        case invoicesEnabled
        case employeesEnabled
        case timeOffEnabled
        case marketingEnabled
        case inboxEnabled
        case reportsEnabled
        case classFlowsEnabled
        case communityEnabled
        case vaultEnabled
        case storeEnabled
        case leaderboardsEnabled
        case socialEnabled
        case formsEnabled
        case teacherInboxEnabled
        case teacherReportsEnabled
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            invoicesEnabled: try container.decode(Bool.self, forKey: .invoicesEnabled),
            employeesEnabled: try container.decode(Bool.self, forKey: .employeesEnabled),
            timeOffEnabled: try container.decode(Bool.self, forKey: .timeOffEnabled),
            marketingEnabled: try container.decode(Bool.self, forKey: .marketingEnabled),
            inboxEnabled: try container.decodeIfPresent(Bool.self, forKey: .inboxEnabled) ?? true,
            reportsEnabled: try container.decodeIfPresent(Bool.self, forKey: .reportsEnabled) ?? true,
            classFlowsEnabled: try container.decodeIfPresent(Bool.self, forKey: .classFlowsEnabled) ?? true,
            communityEnabled: try container.decodeIfPresent(Bool.self, forKey: .communityEnabled) ?? true,
            vaultEnabled: try container.decode(Bool.self, forKey: .vaultEnabled),
            storeEnabled: try container.decode(Bool.self, forKey: .storeEnabled),
            leaderboardsEnabled: try container.decode(Bool.self, forKey: .leaderboardsEnabled),
            socialEnabled: try container.decodeIfPresent(Bool.self, forKey: .socialEnabled) ?? true,
            formsEnabled: try container.decodeIfPresent(Bool.self, forKey: .formsEnabled) ?? true,
            teacherInboxEnabled: try container.decodeIfPresent(Bool.self, forKey: .teacherInboxEnabled) ?? true,
            teacherReportsEnabled: try container.decodeIfPresent(Bool.self, forKey: .teacherReportsEnabled) ?? true
        )
    }

    public init(
        invoicesEnabled: Bool,
        employeesEnabled: Bool,
        timeOffEnabled: Bool,
        marketingEnabled: Bool,
        inboxEnabled: Bool = true,
        reportsEnabled: Bool = true,
        classFlowsEnabled: Bool = true,
        communityEnabled: Bool = true,
        vaultEnabled: Bool,
        storeEnabled: Bool,
        leaderboardsEnabled: Bool,
        socialEnabled: Bool = true,
        formsEnabled: Bool = true,
        teacherInboxEnabled: Bool = true,
        teacherReportsEnabled: Bool = true
    ) {
        self.invoicesEnabled = invoicesEnabled
        self.employeesEnabled = employeesEnabled
        self.timeOffEnabled = timeOffEnabled
        self.marketingEnabled = marketingEnabled
        self.inboxEnabled = inboxEnabled
        self.reportsEnabled = reportsEnabled
        self.classFlowsEnabled = classFlowsEnabled
        self.communityEnabled = communityEnabled
        self.vaultEnabled = vaultEnabled
        self.storeEnabled = storeEnabled
        self.leaderboardsEnabled = leaderboardsEnabled
        self.socialEnabled = socialEnabled
        self.formsEnabled = formsEnabled
        self.teacherInboxEnabled = teacherInboxEnabled
        self.teacherReportsEnabled = teacherReportsEnabled
    }
}

public struct AppLinks: Decodable, Equatable, Sendable {
    public let bookingUrl: String
    public let accountUrl: String
    public let accountDeletionUrl: String?
    public let embedUrl: String

    public init(bookingUrl: String, accountUrl: String, accountDeletionUrl: String? = nil, embedUrl: String) {
        self.bookingUrl = bookingUrl
        self.accountUrl = accountUrl
        self.accountDeletionUrl = accountDeletionUrl
        self.embedUrl = embedUrl
    }
}

public struct MobileSessionUser: Decodable, Equatable, Sendable {
    public let id: String
    public let role: AppRole
    public let email: String
    public let firstName: String
    public let lastName: String
    public let teacherId: String?
    public let clientId: String?
    public let credits: Int?
    public let studio: StudioSessionStudio

    public init(
        id: String,
        role: AppRole,
        email: String,
        firstName: String,
        lastName: String,
        teacherId: String? = nil,
        clientId: String? = nil,
        credits: Int? = nil,
        studio: StudioSessionStudio
    ) {
        self.id = id
        self.role = role
        self.email = email
        self.firstName = firstName
        self.lastName = lastName
        self.teacherId = teacherId
        self.clientId = clientId
        self.credits = credits
        self.studio = studio
    }
}

public struct StudioSessionStudio: Decodable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let subdomain: String
    public let primaryColor: String?
    public let currency: String?
}

public struct NativeLoginResponse: Decodable, Equatable, Sendable {
    public let token: String
    public let expiresIn: Int
    public let user: MobileSessionUser
}

public struct NativePasswordResetResponse: Decodable, Equatable, Sendable {
    public let message: String
}
