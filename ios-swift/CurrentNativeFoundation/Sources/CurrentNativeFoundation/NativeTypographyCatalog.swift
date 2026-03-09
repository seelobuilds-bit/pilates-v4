import Foundation

public struct NativeTypographyCatalogEntry: Equatable, Sendable {
    public let key: String
    public let familyName: String
    public let isSerif: Bool

    public init(key: String, familyName: String, isSerif: Bool) {
        self.key = key
        self.familyName = familyName
        self.isSerif = isSerif
    }
}

public enum NativeTypographyCatalog {
    public static let entries: [NativeTypographyCatalogEntry] = [
        .init(key: "instrument-serif", familyName: "Instrument Serif", isSerif: true),
        .init(key: "dm-sans", familyName: "DM Sans", isSerif: false),
        .init(key: "poppins", familyName: "Poppins", isSerif: false),
        .init(key: "montserrat", familyName: "Montserrat", isSerif: false),
        .init(key: "manrope", familyName: "Manrope", isSerif: false),
        .init(key: "raleway", familyName: "Raleway", isSerif: false),
        .init(key: "playfair-display", familyName: "Playfair Display", isSerif: true),
        .init(key: "outfit", familyName: "Outfit", isSerif: false),
        .init(key: "cormorant-garamond", familyName: "Cormorant Garamond", isSerif: true),
        .init(key: "cormorant", familyName: "Cormorant", isSerif: true),
        .init(key: "lora", familyName: "Lora", isSerif: true),
    ]

    public static func entry(for key: String) -> NativeTypographyCatalogEntry? {
        entries.first { $0.key == key.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    }

    public static func isSerif(_ key: String) -> Bool {
        entry(for: key)?.isSerif ?? false
    }
}
