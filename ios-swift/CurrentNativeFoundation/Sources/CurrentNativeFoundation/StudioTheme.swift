import Foundation

public struct StudioTheme: Equatable, Sendable {
    public let primaryColorHex: String
    public let primaryStrongHex: String
    public let accentSoftHex: String
    public let canvasColorHex: String
    public let surfaceColorHex: String
    public let subtleColorHex: String
    public let textPrimaryHex: String
    public let textMutedHex: String
    public let logoURL: URL?
    public let logoInverseURL: URL?
    public let logoScale: Int

    public init(
        primaryColorHex: String,
        primaryStrongHex: String,
        accentSoftHex: String,
        canvasColorHex: String,
        surfaceColorHex: String,
        subtleColorHex: String,
        textPrimaryHex: String,
        textMutedHex: String,
        logoURL: URL?,
        logoInverseURL: URL?,
        logoScale: Int
    ) {
        self.primaryColorHex = primaryColorHex
        self.primaryStrongHex = primaryStrongHex
        self.accentSoftHex = accentSoftHex
        self.canvasColorHex = canvasColorHex
        self.surfaceColorHex = surfaceColorHex
        self.subtleColorHex = subtleColorHex
        self.textPrimaryHex = textPrimaryHex
        self.textMutedHex = textMutedHex
        self.logoURL = logoURL
        self.logoInverseURL = logoInverseURL
        self.logoScale = logoScale
    }
}

public struct StudioTypography: Equatable, Sendable {
    public let displayFontKey: String
    public let bodyFontKey: String
    public let displayFontFamily: String?
    public let bodyFontFamily: String?
    public let displayFontSourceURL: URL?
    public let bodyFontSourceURL: URL?

    public init(
        displayFontKey: String,
        bodyFontKey: String,
        displayFontFamily: String? = nil,
        bodyFontFamily: String? = nil,
        displayFontSourceURL: URL? = nil,
        bodyFontSourceURL: URL? = nil
    ) {
        self.displayFontKey = displayFontKey
        self.bodyFontKey = bodyFontKey
        self.displayFontFamily = displayFontFamily
        self.bodyFontFamily = bodyFontFamily
        self.displayFontSourceURL = displayFontSourceURL
        self.bodyFontSourceURL = bodyFontSourceURL
    }
}

public extension StudioTypography {
    static let currentDefault = StudioTypography(
        displayFontKey: "instrument-serif",
        bodyFontKey: "dm-sans",
        displayFontFamily: nil,
        bodyFontFamily: nil,
        displayFontSourceURL: nil,
        bodyFontSourceURL: nil
    )
}
