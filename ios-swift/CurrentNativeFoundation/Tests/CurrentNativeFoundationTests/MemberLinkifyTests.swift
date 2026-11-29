import XCTest
@testable import CurrentNativeFoundation

/// The member inbox's short link labels: the same answers as the web inbox (scripts/tests/linkify-logic.ts).
final class MemberLinkifyTests: XCTestCase {
    private func label(_ address: String) -> String {
        MemberLinkify.describe(URL(string: address)!)
    }

    func testOtherSitesKeepTheirNameAndFirstReadablePathPart() {
        XCTAssertEqual(label("https://www.balancestudios.ie/book?utm_source=x"), "balancestudios.ie › book")
        XCTAssertEqual(label("https://balancestudios.ie/"), "balancestudios.ie")
        XCTAssertEqual(label("https://balancestudios.ie/classes/reformer-beginners"), "balancestudios.ie › classes")
        XCTAssertEqual(label("https://example.com/cmhz3k9v40000abcdxyz12345"), "example.com")
        XCTAssertEqual(label("https://example.com/terms.html"), "example.com › terms")
        XCTAssertEqual(label("https://thecurrent.app.evil.example/book"), "thecurrent.app.evil.example › book")
        XCTAssertLessThanOrEqual(label("https://a-very-long-sub-domain-name.for-a-studio-website.example.com/page").count, 40)
    }

    func testOwnPagesGetPlainNames() {
        XCTAssertEqual(label("https://www.thecurrent.app/reformed/account/setup?token=abc123def456ghi789"), "Account set-up link")
        XCTAssertEqual(label("https://www.thecurrent.app/balance/book/class/cmhz3k9v40000abcdxyz12345?link=x"), "Booking link")
        XCTAssertEqual(label("https://www.thecurrent.app/balance/reset-password?token=x"), "Password reset link")
        XCTAssertEqual(label("https://pay.thecurrent.app/balance/checkout/abc"), "Payment link")
        XCTAssertEqual(label("https://www.thecurrent.app/balance/q/abc123"), "QR code link")
        XCTAssertEqual(label("https://www.thecurrent.app/balance/account"), "Your account")
        XCTAssertEqual(label("https://www.thecurrent.app/balance"), "thecurrent.app › balance")
    }

    func testOnlySafeWebAddressesBecomeLinks() {
        XCTAssertNil(MemberLinkify.safeURL("javascript:alert(1)"))
        XCTAssertNil(MemberLinkify.safeURL("ftp://files.example.com"))
        XCTAssertNil(MemberLinkify.safeURL("https://user:pass@example.com"))
        XCTAssertNil(MemberLinkify.safeURL("https://localhost"))
        XCTAssertEqual(MemberLinkify.safeURL("www.balancestudios.ie")?.host, "www.balancestudios.ie")
        XCTAssertTrue(MemberLinkify.segments("javascript:alert(1) and data:text/html,hi").allSatisfy { $0.url == nil })
        XCTAssertTrue(MemberLinkify.segments("[Click](javascript:alert(1))").allSatisfy { $0.url == nil })
    }

    func testSplittingKeepsTheMessageAndTrimsSentencePunctuation() {
        let sample = "See www.balancestudios.ie/book, then http://a.com/x and http://b.com/y. Also (https://example.com/a_(b)) and [Book now](https://balancestudios.ie/book?x=1)!"
        let pieces = MemberLinkify.segments(sample)
        XCTAssertEqual(pieces.map(\.text).joined(), sample)
        let links = pieces.filter { $0.url != nil }
        XCTAssertEqual(links.map(\.text), [
            "www.balancestudios.ie/book",
            "http://a.com/x",
            "http://b.com/y",
            "https://example.com/a_(b)",
            "[Book now](https://balancestudios.ie/book?x=1)",
        ])
        XCTAssertEqual(links.last?.label, "Book now")
        XCTAssertEqual(links.last?.url?.absoluteString, "https://balancestudios.ie/book?x=1")
    }

    func testShortenedTextReplacesAddressesWithLabels() {
        XCTAssertEqual(
            MemberLinkify.shortened("Set up your account: https://www.thecurrent.app/reformed/account/setup?token=abc123def456ghi789 thanks"),
            "Set up your account: Account set-up link thanks"
        )
        XCTAssertEqual(MemberLinkify.shortened("Plain text"), "Plain text")
    }
}
