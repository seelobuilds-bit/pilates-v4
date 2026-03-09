#if canImport(SwiftUI)
import SwiftUI

public enum NativeTypographyStyle {
    case heroEyebrow
    case heroTitle
    case sectionTitle
    case cardTitle
    case body
    case bodyStrong
    case detail
    case caption
    case tabLabel
}

public enum NativeTypographyResolver {
    public static func font(for style: NativeTypographyStyle, typography: StudioTypography) -> Font {
        switch style {
        case .heroEyebrow:
            return bodyFont(size: 12, weight: .semibold, typography: typography)
        case .heroTitle:
            return displayFont(size: 34, weight: .bold, typography: typography)
        case .sectionTitle:
            return displayFont(size: 21, weight: .bold, typography: typography)
        case .cardTitle:
            return bodyFont(size: 17, weight: .semibold, typography: typography)
        case .body:
            return bodyFont(size: 16, weight: .regular, typography: typography)
        case .bodyStrong:
            return bodyFont(size: 15, weight: .semibold, typography: typography)
        case .detail:
            return bodyFont(size: 14, weight: .medium, typography: typography)
        case .caption:
            return bodyFont(size: 12, weight: .semibold, typography: typography)
        case .tabLabel:
            return bodyFont(size: 11, weight: .semibold, typography: typography)
        }
    }

    private static func displayFont(size: CGFloat, weight: Font.Weight, typography: StudioTypography) -> Font {
        if let family = typography.displayFontFamily, !family.isEmpty {
            return .custom(family, size: size)
        }
        return .system(size: size, weight: weight, design: NativeTypographyCatalog.isSerif(typography.displayFontKey) ? .serif : .default)
    }

    private static func bodyFont(size: CGFloat, weight: Font.Weight, typography: StudioTypography) -> Font {
        if let family = typography.bodyFontFamily, !family.isEmpty {
            return .custom(family, size: size)
        }
        return .system(size: size, weight: weight, design: NativeTypographyCatalog.isSerif(typography.bodyFontKey) ? .serif : .default)
    }
}
#endif
