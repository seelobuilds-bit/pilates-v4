#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

// The new member look (per-studio switch `apps.memberNewLook`). Everything in the Member* files is
// member-only: owner and instructor screens never use it.

/// A colour as plain numbers, so the studio's colour can be measured and mixed.
struct MemberRGB: Equatable, Sendable {
    var red: Double
    var green: Double
    var blue: Double

    static let black = MemberRGB(red: 0, green: 0, blue: 0)
    static let white = MemberRGB(red: 1, green: 1, blue: 1)

    init(red: Double, green: Double, blue: Double) {
        self.red = red
        self.green = green
        self.blue = blue
    }

    init?(hex: String) {
        let cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        guard cleaned.count == 6, let value = UInt32(cleaned, radix: 16) else { return nil }
        red = Double((value >> 16) & 0xFF) / 255
        green = Double((value >> 8) & 0xFF) / 255
        blue = Double(value & 0xFF) / 255
    }

    /// WCAG relative luminance, 0 (black) to 1 (white).
    var luminance: Double {
        func channel(_ value: Double) -> Double {
            value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
    }

    func mixed(with other: MemberRGB, amount: Double) -> MemberRGB {
        let t = min(max(amount, 0), 1)
        return MemberRGB(
            red: red + (other.red - red) * t,
            green: green + (other.green - green) * t,
            blue: blue + (other.blue - blue) * t
        )
    }

    static func contrast(_ first: MemberRGB, _ second: MemberRGB) -> Double {
        let lighter = max(first.luminance, second.luminance)
        let darker = min(first.luminance, second.luminance)
        return (lighter + 0.05) / (darker + 0.05)
    }

    var color: Color {
        Color(.sRGB, red: red, green: green, blue: blue, opacity: 1)
    }
}

/// Every colour the member screens use, worked out from the studio's own colours.
/// A light studio colour (balance's sage) gets dark writing on it; a dark one (Reformed's black) gets white.
struct MemberPalette: Equatable, Sendable {
    let brandRGB: MemberRGB
    let onBrandRGB: MemberRGB
    let softRGB: MemberRGB
    let deepRGB: MemberRGB
    let canvasRGB: MemberRGB
    let cardRGB: MemberRGB
    let inkRGB: MemberRGB
    let mutedRGB: MemberRGB

    init(theme: StudioTheme) {
        let brand = MemberRGB(hex: theme.primaryColorHex) ?? MemberRGB(red: 0.067, green: 0.067, blue: 0.067)
        let canvas = MemberRGB(hex: theme.canvasColorHex) ?? MemberRGB(red: 0.976, green: 0.976, blue: 0.976)
        let card = MemberRGB(hex: theme.surfaceColorHex) ?? .white
        let ink = MemberRGB(hex: theme.textPrimaryHex) ?? MemberRGB(red: 0.05, green: 0.05, blue: 0.05)
        var muted = MemberRGB(hex: theme.textMutedHex) ?? MemberRGB(red: 0.44, green: 0.435, blue: 0.43)
        var mutedSteps = 0
        while MemberRGB.contrast(muted, canvas) < 4.5, mutedSteps < 12 {
            muted = muted.mixed(with: .black, amount: 0.12)
            mutedSteps += 1
        }

        let brandIsLight = brand.luminance > 0.4
        let soft = canvas.mixed(with: brand, amount: brandIsLight ? 0.30 : 0.09)
        // Accent writing sits on the canvas and on the soft tint: it has to read on both.
        var deep = brand
        var steps = 0
        while min(MemberRGB.contrast(deep, canvas), MemberRGB.contrast(deep, soft)) < 4.6, steps < 20 {
            deep = deep.mixed(with: .black, amount: 0.1)
            steps += 1
        }

        brandRGB = brand
        onBrandRGB = brandIsLight ? brand.mixed(with: .black, amount: 0.86) : .white
        softRGB = soft
        deepRGB = deep
        canvasRGB = canvas
        cardRGB = card
        inkRGB = ink
        mutedRGB = muted
    }

    var brand: Color { brandRGB.color }
    var onBrand: Color { onBrandRGB.color }
    var soft: Color { softRGB.color }
    var deep: Color { deepRGB.color }
    var canvas: Color { canvasRGB.color }
    var card: Color { cardRGB.color }
    var ink: Color { inkRGB.color }
    var muted: Color { mutedRGB.color }
    var line: Color { inkRGB.color.opacity(0.10) }
    var track: Color { onBrandRGB.color.opacity(0.22) }
    var warn: Color { Color(.sRGB, red: 0.541, green: 0.294, blue: 0, opacity: 1) }
    var danger: Color { Color(.sRGB, red: 0.639, green: 0.149, blue: 0.114, opacity: 1) }
}

enum MemberHaptics {
    @MainActor static func tap() {
#if os(iOS)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
#endif
    }

    @MainActor static func select() {
#if os(iOS)
        UISelectionFeedbackGenerator().selectionChanged()
#endif
    }

    @MainActor static func success() {
#if os(iOS)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
#endif
    }

    @MainActor static func warning() {
#if os(iOS)
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
#endif
    }
}

/// Words and numbers the member screens share.
enum MemberFormat {
    static func time(_ date: Date?) -> String {
        guard let date else { return "" }
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    /// "Today", "Tomorrow" or "Tue 1 Dec".
    static func day(_ date: Date?, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let date else { return "" }
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) {
            return "Tomorrow"
        }
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.setLocalizedDateFormatFromTemplate("EEEdMMM")
        return formatter.string(from: date)
    }

    static func longDay(_ date: Date, calendar: Calendar = .current) -> String {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.setLocalizedDateFormatFromTemplate("EEEEdMMMM")
        return formatter.string(from: date)
    }

    static func minutes(from start: Date?, to end: Date?) -> Int? {
        guard let start, let end, end > start else { return nil }
        return Int((end.timeIntervalSince(start) / 60).rounded())
    }

    static func price(_ amount: Double, currency: String) -> String {
        amount.formatted(
            .currency(code: currency.uppercased())
                .presentation(.narrow)
                .precision(.fractionLength(amount == amount.rounded() ? 0 : 2))
        )
    }

    static func firstName(_ fullName: String) -> String {
        fullName.split(separator: " ").first.map(String.init) ?? fullName
    }

    static func credits(_ count: Int) -> String {
        "\(count) credit\(count == 1 ? "" : "s")"
    }

    static func greeting(now: Date = Date(), calendar: Calendar = .current) -> String {
        let hour = calendar.component(.hour, from: now)
        if hour < 12 { return "Morning" }
        if hour < 18 { return "Afternoon" }
        return "Evening"
    }

    /// The class's own photo when it has one; otherwise the same studio photo for the same class every
    /// time. Nil when there is neither.
    static func photo(for card: NativeBookingCard, in photos: [URL]) -> URL? {
        card.photoURL ?? photo(for: card.sessionId ?? card.id, in: photos)
    }

    static func photo(for key: String, in photos: [URL]) -> URL? {
        guard !photos.isEmpty else { return nil }
        var hash: UInt64 = 5381
        for byte in key.utf8 { hash = (hash &* 33) &+ UInt64(byte) }
        return photos[Int(hash % UInt64(photos.count))]
    }
}

/// A studio photo, or a quiet block of the studio's colour while it loads or when there is none.
struct MemberPhoto: View {
    let url: URL?
    let palette: MemberPalette

    var body: some View {
        // The picture sits in an overlay so its own size can never push the layout wider than the screen.
        palette.soft
            .overlay {
                if let url {
                    AsyncImage(url: url, transaction: Transaction(animation: .easeOut(duration: 0.25))) { phase in
                        if let image = phase.image {
                            image.resizable().scaledToFill()
                        }
                    }
                }
            }
            .clipped()
        .accessibilityHidden(true)
    }
}

/// The small square beside a class in a list: a photo, or the start time on the studio's colour.
struct MemberClassThumb: View {
    let card: NativeBookingCard
    let photo: URL?
    let palette: MemberPalette

    var body: some View {
        ZStack {
            if photo != nil {
                MemberPhoto(url: photo, palette: palette)
            } else {
                palette.soft
                Text(MemberFormat.time(card.startsAt).isEmpty ? String(card.title.prefix(1)) : MemberFormat.time(card.startsAt))
                    .font(.system(size: 15, weight: .heavy))
                    .foregroundStyle(palette.deep)
            }
        }
        .frame(width: 66, height: 66)
        .clipShape(RoundedRectangle(cornerRadius: 17, style: .continuous))
        .accessibilityHidden(true)
    }
}

/// The big button at the bottom of a sheet.
struct MemberPrimaryButton: View {
    let title: String
    let palette: MemberPalette
    var isWorking = false
    var isDisabled = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                Text(title)
                    .font(.system(size: 18, weight: .heavy))
                    .opacity(isWorking ? 0 : 1)
                if isWorking {
                    ProgressView().tint(palette.onBrand)
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 58)
            .foregroundStyle(palette.onBrand)
            .background(Capsule().fill(palette.brand))
            .shadow(color: .black.opacity(0.16), radius: 11, y: 8)
            .opacity(isDisabled ? 0.5 : 1)
        }
        .buttonStyle(MemberPressStyle())
        .disabled(isWorking || isDisabled)
    }
}

/// Buttons sink slightly under the finger.
struct MemberPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

/// A small rounded label such as "Book", "Booked" or "6 credits".
struct MemberPill: View {
    let text: String
    let foreground: Color
    let background: Color
    var height: CGFloat = 40

    var body: some View {
        Text(text)
            .font(.system(size: 14, weight: .bold))
            .foregroundStyle(foreground)
            .padding(.horizontal, 16)
            .frame(height: height)
            .background(Capsule().fill(background))
    }
}

extension View {
    /// The white rounded card every list row sits on.
    func memberCard(_ palette: MemberPalette, radius: CGFloat = 24) -> some View {
        background(
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(palette.card)
                .shadow(color: .black.opacity(0.06), radius: 3, y: 1)
        )
    }
}
#endif
