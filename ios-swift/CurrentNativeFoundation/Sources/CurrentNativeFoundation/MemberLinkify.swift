import Foundation
#if canImport(SwiftUI)
import SwiftUI
#endif

/// Shows web addresses in a member's messages as short labels ("Booking link",
/// "balancestudios.ie › book") instead of the full address. The same rules as the web inbox
/// (src/lib/linkify.ts). Nothing here changes the stored message: it only decides how it is shown.
enum MemberLinkify {
    struct Segment: Equatable {
        /// Exactly what was written in the message.
        let text: String
        /// Where it goes, when this piece is an address. Always http or https.
        let url: URL?
        /// Short words shown instead of the address.
        let label: String
    }

    private static let maxLabelLength = 40
    private static let maxPathPartLength = 24

    /// Only http and https addresses on a real domain, with no login inside them, are ever linked.
    static func safeURL(_ raw: String) -> URL? {
        let candidate = raw.lowercased().hasPrefix("www.") ? "https://\(raw)" : raw
        guard
            let components = URLComponents(string: candidate),
            let scheme = components.scheme?.lowercased(), scheme == "http" || scheme == "https",
            let host = components.host, host.contains("."),
            components.user == nil, components.password == nil
        else { return nil }
        return components.url
    }

    /// Drops punctuation that ends a sentence and a closing bracket that has no opening one.
    private static func trimAddress(_ raw: String) -> String {
        var value = raw
        while true {
            let before = value
            while let last = value.last, ".,;:!?*_~".contains(last) { value.removeLast() }
            for (open, close) in [("(", ")"), ("[", "]"), ("{", "}")] where value.hasSuffix(close) {
                let opens = value.components(separatedBy: open).count - 1
                let closes = value.components(separatedBy: close).count - 1
                if closes > opens { value.removeLast() }
            }
            if value == before { return value }
        }
    }

    private static func matches(_ pattern: String, in text: String, options: NSRegularExpression.Options = []) -> Bool {
        text.range(of: pattern, options: options.contains(.caseInsensitive) ? [.regularExpression, .caseInsensitive] : .regularExpression) != nil
    }

    /// Path parts that read as noise: ids, tokens and long random strings.
    private static func looksLikeCode(_ part: String) -> Bool {
        if part.count > maxPathPartLength { return true }
        if !matches("[a-z]{3,}", in: part, options: .caseInsensitive) { return true }
        if matches("[^\\p{L}\\p{N}._ -]", in: part) { return true }
        if matches("^[0-9a-f-]{16,}$", in: part, options: .caseInsensitive) { return true }
        if part.count >= 12, matches("\\d", in: part), matches("[a-z]", in: part, options: .caseInsensitive), !matches("[-_.]", in: part) {
            return true
        }
        return false
    }

    private static func shorten(_ text: String, max: Int) -> String {
        guard text.count > max else { return text }
        return String(text.prefix(max - 1)).trimmingCharacters(in: .whitespaces) + "…"
    }

    private static let ownLinkNames: [(String, String)] = [
        ("^(reset-password|reset)$", "Password reset link"),
        ("^(setup|set-up|activate|welcome)$", "Account set-up link"),
        ("^(checkout|pay|payment|payment-link|membership-link)$", "Payment link"),
        ("^(book|booking|class|classes|schedule|timetable|events?)$", "Booking link"),
        ("^(vault|videos?|courses?)$", "Video link"),
        ("^(gift|gifts|voucher|offer|offers|refer|referral)$", "Offer link"),
        ("^q$", "QR code link"),
        ("^(account|profile|portal)$", "Your account"),
    ]

    /// "balancestudios.ie › book" for https://www.balancestudios.ie/book?utm_source=x. CURRENT's own
    /// pages get plain names; any other site keeps its name, so nobody can disguise where a link goes.
    static func describe(_ url: URL) -> String {
        guard let rawHost = URLComponents(url: url, resolvingAgainstBaseURL: false)?.host else {
            return shorten(url.absoluteString, max: maxLabelLength)
        }
        var host = rawHost.lowercased()
        if host.hasPrefix("www.") { host.removeFirst(4) }
        let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? ""
        let parts = path.split(separator: "/").map { part in
            (String(part).removingPercentEncoding ?? String(part)).trimmingCharacters(in: .whitespaces)
        }.filter { !$0.isEmpty }

        if host == "thecurrent.app" || host.hasSuffix(".thecurrent.app") {
            for (pattern, name) in ownLinkNames where parts.contains(where: { matches(pattern, in: $0, options: .caseInsensitive) }) {
                return name
            }
        }
        guard let first = parts.first, !looksLikeCode(first) else { return shorten(host, max: maxLabelLength) }
        let readable = first.replacingOccurrences(of: "\\.(html?|php|aspx?)$", with: "", options: [.regularExpression, .caseInsensitive])
        return shorten("\(host) › \(readable)", max: maxLabelLength)
    }

    /// Splits message text into plain text and links. Joining every piece's `text` gives the input back.
    static func segments(_ text: String) -> [Segment] {
        guard !text.isEmpty else { return [] }
        var result: [Segment] = []
        func pushText(_ piece: Substring) {
            guard !piece.isEmpty else { return }
            if let last = result.last, last.url == nil {
                result[result.count - 1] = Segment(text: last.text + piece, url: nil, label: last.label + piece)
            } else {
                result.append(Segment(text: String(piece), url: nil, label: String(piece)))
            }
        }
        // Either [label](https://address) or a bare http(s):// or www. address.
        let pattern = "\\[([^\\]\\n]{1,200})\\]\\((https?://[^\\s)]+)\\)|\\b(?:https?://|www\\.)[^\\s<>\"'` ‘’“”]+"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return [Segment(text: text, url: nil, label: text)]
        }
        let whole = text as NSString
        var cursor = 0
        for match in regex.matches(in: text, range: NSRange(location: 0, length: whole.length)) {
            guard match.range.location >= cursor else { continue }
            var written = whole.substring(with: match.range)
            var address = written
            var label: String?
            if match.range(at: 2).location != NSNotFound {
                address = whole.substring(with: match.range(at: 2))
                label = whole.substring(with: match.range(at: 1)).trimmingCharacters(in: .whitespaces)
            } else {
                written = trimAddress(written)
                address = written
            }
            guard !written.isEmpty, let url = safeURL(address) else { continue }
            pushText(Substring(whole.substring(with: NSRange(location: cursor, length: match.range.location - cursor))))
            let shown = (label?.isEmpty == false) ? shorten(label ?? "", max: 80) : describe(url)
            result.append(Segment(text: written, url: url, label: shown))
            cursor = match.range.location + (written as NSString).length
        }
        pushText(Substring(whole.substring(from: cursor)))
        return result
    }

    /// The same text with every address replaced by its short label.
    static func shortened(_ text: String) -> String {
        segments(text).map(\.label).joined()
    }

#if canImport(SwiftUI)
    /// Message text with short, tappable links. A long press on a link shows the full address.
    static func attributed(_ text: String, linkColor: Color) -> AttributedString {
        var output = AttributedString()
        for segment in segments(text) {
            var piece = AttributedString(segment.label)
            if let url = segment.url {
                piece.link = url
                piece.foregroundColor = linkColor
                piece.underlineStyle = .single
            }
            output.append(piece)
        }
        return output
    }
#endif
}

#if canImport(SwiftUI)
private struct MemberShortLinksKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// On inside the new member look: messages show short link labels instead of full addresses.
    var memberShortLinks: Bool {
        get { self[MemberShortLinksKey.self] }
        set { self[MemberShortLinksKey.self] = newValue }
    }
}
#endif
