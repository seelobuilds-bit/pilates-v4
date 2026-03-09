import Foundation

public enum StudioThemeTokens {
    public static let currentAccent = "#E3120B"
    public static let currentAccentStrong = "#B10E08"
    public static let currentAccentSoft = "#F2E5E5"
    public static let currentCanvas = "#F9F9F9"
    public static let currentSurface = "#FFFFFF"
    public static let currentSubtle = "#EBEBEB"
    public static let currentTextPrimary = "#0D0D0D"
    public static let currentTextMuted = "#706F6E"
}

public extension StudioTheme {
    static let currentDefault = StudioTheme(
        primaryColorHex: StudioThemeTokens.currentAccent,
        primaryStrongHex: StudioThemeTokens.currentAccentStrong,
        accentSoftHex: StudioThemeTokens.currentAccentSoft,
        canvasColorHex: StudioThemeTokens.currentCanvas,
        surfaceColorHex: StudioThemeTokens.currentSurface,
        subtleColorHex: StudioThemeTokens.currentSubtle,
        textPrimaryHex: StudioThemeTokens.currentTextPrimary,
        textMutedHex: StudioThemeTokens.currentTextMuted,
        logoURL: nil,
        logoInverseURL: nil,
        logoScale: 100
    )
}
