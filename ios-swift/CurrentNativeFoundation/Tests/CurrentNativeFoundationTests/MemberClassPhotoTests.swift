import XCTest
@testable import CurrentNativeFoundation

#if canImport(SwiftUI)
/// The new member look shows a class's own photo when the server sends one, else a studio photo.
final class MemberClassPhotoTests: XCTestCase {
    private func card(id: String, photo: String?) -> NativeBookingCard {
        NativeBookingCard(
            id: id,
            sessionId: id,
            title: "Reformer Classic",
            scheduleLabel: "Today • 10:30",
            teacherName: "Zoe Borda",
            locationName: "Clane",
            tone: .calm,
            actionLabel: "Book",
            photoURL: NativeLiveMapper.classPhotoURL(photo)
        )
    }

    func testOnlySecureAddressesAreUsed() {
        XCTAssertEqual(NativeLiveMapper.classPhotoURL(" https://example.com/a.jpg ")?.absoluteString, "https://example.com/a.jpg")
        XCTAssertNil(NativeLiveMapper.classPhotoURL("http://example.com/a.jpg"))
        XCTAssertNil(NativeLiveMapper.classPhotoURL("javascript:alert(1)"))
        XCTAssertNil(NativeLiveMapper.classPhotoURL(nil))
        XCTAssertNil(NativeLiveMapper.classPhotoURL(""))
    }

    func testTheClassPhotoWinsOverStudioPhotos() {
        let studio = [URL(string: "https://example.com/studio-1.jpg")!, URL(string: "https://example.com/studio-2.jpg")!]
        XCTAssertEqual(
            MemberFormat.photo(for: card(id: "a", photo: "https://example.com/class.jpg"), in: studio)?.absoluteString,
            "https://example.com/class.jpg"
        )
        let fallback = MemberFormat.photo(for: card(id: "a", photo: nil), in: studio)
        XCTAssertNotNil(fallback)
        XCTAssertEqual(fallback, MemberFormat.photo(for: card(id: "a", photo: nil), in: studio), "the same class keeps the same studio photo")
        XCTAssertNil(MemberFormat.photo(for: card(id: "a", photo: nil), in: []))
    }

    func testOlderServersWithoutThePhotoKeyStillDecode() throws {
        let old = try JSONDecoder().decode(MobileScheduleClassType.self, from: Data(#"{"id":"c1","name":"Reformer","price":24}"#.utf8))
        XCTAssertNil(old.imageUrl)
        let new = try JSONDecoder().decode(MobileScheduleClassType.self, from: Data(#"{"id":"c1","name":"Reformer","price":24,"imageUrl":"https://example.com/c.jpg"}"#.utf8))
        XCTAssertEqual(new.imageUrl, "https://example.com/c.jpg")
    }
}
#endif
