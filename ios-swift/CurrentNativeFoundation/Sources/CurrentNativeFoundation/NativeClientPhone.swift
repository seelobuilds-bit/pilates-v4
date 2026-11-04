import Foundation

/// Call and text links for a client's phone number (teachers see it for everyone booked into their class).
public enum NativeClientPhone {
    /// Digits and a leading + only. Nil when nothing callable is left.
    public static func linkTarget(_ phone: String?) -> String? {
        let raw = (phone ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return nil }
        var cleaned = ""
        for character in raw {
            if character.isASCII, character.isNumber {
                cleaned.append(character)
            } else if character == "+", cleaned.isEmpty {
                cleaned.append(character)
            }
        }
        let digitCount = cleaned.filter { $0.isNumber }.count
        return digitCount >= 5 ? cleaned : nil
    }

    public static func callURL(_ phone: String?) -> URL? {
        linkTarget(phone).flatMap { URL(string: "tel:\($0)") }
    }

    public static func textURL(_ phone: String?) -> URL? {
        linkTarget(phone).flatMap { URL(string: "sms:\($0)") }
    }
}
