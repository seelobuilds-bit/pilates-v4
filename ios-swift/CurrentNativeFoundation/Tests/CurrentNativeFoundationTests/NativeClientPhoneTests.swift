import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class NativeClientPhoneTests: XCTestCase {
    func testRosterDecodesPhoneAndStaysCompatibleWithOlderServers() throws {
        let withPhone = #"{"id":"b1","status":"CONFIRMED","paidAmount":null,"createdAt":"2026-11-04T10:00:00.000Z","cancelledAt":null,"client":{"id":"c1","firstName":"Ann","lastName":"Lee","email":"","phone":"+353 87 123 4567"}}"#
        let booking = try JSONDecoder().decode(MobileScheduleDetailRecentBooking.self, from: Data(withPhone.utf8))
        XCTAssertEqual(booking.client.id, "c1")
        XCTAssertEqual(booking.client.phone, "+353 87 123 4567")

        let olderServer = #"{"id":"b1","status":"CONFIRMED","paidAmount":null,"createdAt":"2026-11-04T10:00:00.000Z","cancelledAt":null,"client":{"firstName":"Ann","lastName":"Lee","email":"ann@example.test"}}"#
        let older = try JSONDecoder().decode(MobileScheduleDetailRecentBooking.self, from: Data(olderServer.utf8))
        XCTAssertNil(older.client.id)
        XCTAssertNil(older.client.phone)
    }

    func testCallAndTextLinks() {
        XCTAssertEqual(NativeClientPhone.linkTarget("+353 87 123 4567"), "+353871234567")
        XCTAssertEqual(NativeClientPhone.linkTarget("(087) 123-4567"), "0871234567")
        XCTAssertEqual(NativeClientPhone.linkTarget("07700 900+123"), "07700900123")
        XCTAssertNil(NativeClientPhone.linkTarget("n/a"))
        XCTAssertNil(NativeClientPhone.linkTarget("123"))
        XCTAssertNil(NativeClientPhone.linkTarget(nil))
        XCTAssertEqual(NativeClientPhone.callURL("087 123 4567")?.absoluteString, "tel:0871234567")
        XCTAssertEqual(NativeClientPhone.textURL("087 123 4567")?.absoluteString, "sms:0871234567")
    }
}
