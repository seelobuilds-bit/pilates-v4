import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class StaffBookingChangeTests: XCTestCase {
    func testMoveTargetsAndResultsDecode() throws {
        let targets = #"{"blocker":null,"targets":[{"id":"cs_2","startTime":"2026-11-06T09:00:00.000Z","endTime":"2026-11-06T10:00:00.000Z","className":"Reformer","teacherName":"Tess Teacher","locationName":"Main","spotsLeft":3}]}"#
        let decoded = try JSONDecoder().decode(MobileStaffMoveTargetsResponse.self, from: Data(targets.utf8))
        XCTAssertNil(decoded.blocker)
        XCTAssertEqual(decoded.targets.first?.id, "cs_2")
        XCTAssertEqual(decoded.targets.first?.spotsLeft, 3)

        let blocked = #"{"blocker":"This place was paid for by card, not with a credit.","targets":[]}"#
        let blockedDecoded = try JSONDecoder().decode(MobileStaffMoveTargetsResponse.self, from: Data(blocked.utf8))
        XCTAssertEqual(blockedDecoded.targets.count, 0)
        XCTAssertNotNil(blockedDecoded.blocker)

        let moved = #"{"success":true,"fromBookingId":"b1","toBookingId":"b2","message":"Moved"}"#
        XCTAssertEqual(try JSONDecoder().decode(MobileStaffMoveBookingResponse.self, from: Data(moved.utf8)).toBookingId, "b2")

        let cancelled = #"{"success":true,"bookingId":"b1","restoredCredit":true,"waitlistNotifiedCount":0,"message":"Booking cancelled and the credit was given back."}"#
        XCTAssertTrue(try JSONDecoder().decode(MobileStaffCancelBookingResponse.self, from: Data(cancelled.utf8)).restoredCredit)
    }
}
