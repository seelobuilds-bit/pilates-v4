import XCTest
@testable import CurrentNativeFoundation

final class MobileBookingCreditTests: XCTestCase {
    func testCreditBookingActionsDecodeAndMapWithoutChangingFreeOrCardPayments() throws {
        let response = try decodeSchedule(
            creditSnapshotJSON: """
            {
              "status": "AVAILABLE",
              "totalUsableCredits": 5,
              "locationScoped": true,
              "locations": [
                { "locationId": "donegal", "locationName": "Donegal", "usableCredits": 3 },
                { "locationId": "enniskillen", "locationName": "Enniskillen", "usableCredits": 2 }
              ],
              "calculatedAt": "2026-08-01T00:00:00.000Z"
            }
            """,
            bookingCatalogJSON: """
            [
              {
                "id": "catalog-pack-studio",
                "bookingOption": {
                  "id": "pack:five-pack",
                  "bookingType": "pack",
                  "offerId": "five-pack",
                  "label": "Five class pack",
                  "description": "Five flexible classes",
                  "price": 75,
                  "currency": "GBP",
                  "credits": 5,
                  "recurring": false,
                  "autoRenewAvailable": true,
                  "isDefault": false
                },
                "location": { "id": "location", "name": "Studio" },
                "classType": { "id": "paid", "name": "Card class", "price": 18 },
                "requiresProviderCheckout": true,
                "classTypeNames": ["Card class"],
                "sessions": []
              }
            ]
            """,
            itemsJSON: """
            [
              {
                "id": "current-credit",
                "availableCredits": 2,
                "futureMembershipCreditAvailable": false,
                "futureMembershipPlanId": null,
                "canBook": true,
                "canCheckoutOnWeb": false,
                "bookingActionLabel": "Use 1 credit",
                "bookingActionDescription": "2 class credits available. This booking will use 1 credit.",
                "startTime": "2026-08-01T09:00:00.000Z",
                "endTime": "2026-08-01T10:00:00.000Z",
                "capacity": 10,
                "bookedCount": 2,
                "classType": { "id": "paid", "name": "Paid class", "price": 18 },
                "teacher": { "id": "teacher", "firstName": "Tess", "lastName": "Trainer" },
                "location": { "id": "location", "name": "Studio" }
              },
              {
                "id": "future-credit",
                "availableCredits": 0,
                "futureMembershipCreditAvailable": true,
                "futureMembershipPlanId": "membership-plan-1",
                "canBook": true,
                "canCheckoutOnWeb": false,
                "bookingActionLabel": "Use 1 credit",
                "bookingActionDescription": "This class can use 1 credit from your next membership period.",
                "startTime": "2026-08-02T09:00:00.000Z",
                "endTime": "2026-08-02T10:00:00.000Z",
                "capacity": 10,
                "bookedCount": 2,
                "classType": { "id": "paid", "name": "Future class", "price": 18 },
                "teacher": { "id": "teacher", "firstName": "Tess", "lastName": "Trainer" },
                "location": { "id": "location", "name": "Studio" }
              },
              {
                "id": "free-class",
                "availableCredits": 2,
                "futureMembershipCreditAvailable": false,
                "futureMembershipPlanId": null,
                "canBook": true,
                "canCheckoutOnWeb": false,
                "bookingActionLabel": "Book free",
                "bookingActionDescription": "Free class — no credits or card payment needed.",
                "startTime": "2026-08-03T09:00:00.000Z",
                "endTime": "2026-08-03T10:00:00.000Z",
                "capacity": 10,
                "bookedCount": 2,
                "classType": { "id": "free", "name": "Free class", "price": 0 },
                "teacher": { "id": "teacher", "firstName": "Tess", "lastName": "Trainer" },
                "location": { "id": "location", "name": "Studio" }
              },
              {
                "id": "card-payment",
                "availableCredits": 0,
                "futureMembershipCreditAvailable": false,
                "futureMembershipPlanId": null,
                "canBook": false,
                "canCheckoutOnWeb": true,
                "canCheckoutInApp": true,
                "bookingActionLabel": "Book class",
                "bookingActionDescription": "0 credits at this location. Pay for this class or choose a membership or class pack.",
                "bookingOptions": [
                  {
                    "id": "intro:intro-four",
                    "bookingType": "intro",
                    "offerId": "intro-four",
                    "label": "Intro four pack",
                    "description": "Four classes for new clients",
                    "price": 60,
                    "currency": "GBP",
                    "credits": 4,
                    "recurring": false,
                    "autoRenewAvailable": false,
                    "isDefault": true
                  }
                ],
                "startTime": "2026-08-04T09:00:00.000Z",
                "endTime": "2026-08-04T10:00:00.000Z",
                "capacity": 10,
                "bookedCount": 2,
                "classType": { "id": "paid", "name": "Card class", "price": 18 },
                "teacher": { "id": "teacher", "firstName": "Tess", "lastName": "Trainer" },
                "location": { "id": "location", "name": "Studio" }
              }
            ]
            """
        )

        XCTAssertEqual(response.items[0].availableCredits, 2)
        XCTAssertEqual(response.items[1].futureMembershipPlanId, "membership-plan-1")
        XCTAssertEqual(response.items[0].bookingActionLabel, "Use 1 credit")
        XCTAssertEqual(
            response.items[0].bookingActionDescription,
            "2 class credits available. This booking will use 1 credit."
        )

        let snapshot = NativeLiveMapper.clientBookings(
            upcoming: try decodeSchedule(itemsJSON: "[]"),
            available: response
        )

        XCTAssertEqual(snapshot.bookNext.map(\.actionLabel), ["Book with 1 credit", "Book with 1 credit", "Book free", "Book class"])
        XCTAssertEqual(snapshot.bookNext.map(\.useCredit), [true, true, false, false])
        XCTAssertEqual(snapshot.bookNext.map(\.actionKind), [.book, .book, .book, .book])
        XCTAssertNil(snapshot.bookNext[0].futureMembershipPlanId)
        XCTAssertEqual(snapshot.bookNext[1].futureMembershipPlanId, "membership-plan-1")
        XCTAssertNil(snapshot.bookNext[2].futureMembershipPlanId)
        XCTAssertNil(snapshot.bookNext[3].futureMembershipPlanId)
        XCTAssertEqual(snapshot.creditSummary, "Credits are specific to each studio location.")
        XCTAssertEqual(snapshot.totalCredits, 5)
        XCTAssertTrue(snapshot.locationScopedCredits)
        XCTAssertEqual(snapshot.creditBalances.map(\.locationName), ["Donegal", "Enniskillen"])
        XCTAssertEqual(snapshot.creditBalances.map(\.credits), [3, 2])
        XCTAssertEqual(snapshot.bookNext[3].bookingOptions.first?.bookingType, "intro")
        XCTAssertEqual(snapshot.bookNext[3].bookingOptions.first?.credits, 4)
        XCTAssertEqual(snapshot.availableOffers.count, 1)
        XCTAssertEqual(snapshot.availableOffers.first?.option.label, "Five class pack")
        XCTAssertEqual(snapshot.availableOffers.first?.locationId, "location")
        XCTAssertEqual(snapshot.availableOffers.first?.classTypeId, "paid")
        XCTAssertEqual(snapshot.availableOffers.first?.classTypeName, "Card class")
        XCTAssertEqual(snapshot.availableOffers.first?.requiresProviderCheckout, true)
        XCTAssertEqual(
            snapshot.bookNext[0].bookingActionDescription,
            "2 class credits available. This booking will use 1 credit."
        )
    }

    func testLegacySchedulePayloadStillMapsToTheExistingBookAction() throws {
        let response = try decodeSchedule(
            itemsJSON: """
            [
              {
                "id": "legacy-class",
                "startTime": "2026-08-01T09:00:00.000Z",
                "endTime": "2026-08-01T10:00:00.000Z",
                "capacity": 10,
                "bookedCount": 2,
                "classType": { "id": "paid", "name": "Legacy class", "price": 18 },
                "teacher": { "id": "teacher", "firstName": "Tess", "lastName": "Trainer" },
                "location": { "id": "location", "name": "Studio" }
              }
            ]
            """
        )

        let snapshot = NativeLiveMapper.clientBookings(
            upcoming: try decodeSchedule(itemsJSON: "[]"),
            available: response
        )

        XCTAssertEqual(snapshot.bookNext.first?.actionLabel, "Book")
        XCTAssertEqual(snapshot.bookNext.first?.actionKind, .book)
        XCTAssertEqual(snapshot.bookNext.first?.useCredit, false)
        XCTAssertNil(snapshot.bookNext.first?.futureMembershipPlanId)
    }

    func testScheduleOnlySettingsAvailabilityAndWaitlistActions() throws {
        let response = try decodeSchedule(bookingSettingsJSON: #"{"defaultPublicView":"schedule","publicViewToggleEnabled":false,"buyCreditsOnlyEnabled":false}"#, itemsJSON: #"[{"id":"full","canBook":false,"canCheckoutOnWeb":false,"canJoinWaitlist":true,"availabilityLabel":"Class full","remainingSpots":0,"startTime":"2026-09-16T09:00:00Z","endTime":"2026-09-16T10:00:00Z","capacity":10,"bookedCount":10,"classType":{"id":"class","name":"Reformer","price":20},"teacher":{"id":"teacher","firstName":"Tess","lastName":"Trainer"},"location":{"id":"location","name":"Studio"}}]"#)
        let snapshot = NativeLiveMapper.clientBookings(upcoming: nil, available: response)
        XCTAssertEqual(snapshot.bookingSettings?.defaultPublicView, "schedule")
        XCTAssertEqual(snapshot.bookingSettings?.publicViewToggleEnabled, false)
        XCTAssertEqual(snapshot.bookingSettings?.buyCreditsOnlyEnabled, false)
        XCTAssertEqual(snapshot.bookNext.first?.actionKind, .waitlist)
        XCTAssertEqual(snapshot.bookNext.first?.actionLabel, "Join waitlist")
        XCTAssertEqual(snapshot.bookNext.first?.availabilityLabel, "Class full")
        XCTAssertEqual(snapshot.bookNext.first?.remainingSpots, 0)
    }

    func testCancelledBookingCanBeBookedAgainAndWaitingClientCannotRejoin() throws {
        let item = #"{"id":"session","bookingId":"cancelled","bookingStatus":"CANCELLED","canBook":true,"availabilityLabel":"3/10 spots left","remainingSpots":3,"startTime":"2026-09-16T09:00:00Z","endTime":"2026-09-16T10:00:00Z","capacity":10,"bookedCount":7,"classType":{"id":"class","name":"Reformer","price":0},"teacher":{"id":"teacher","firstName":"Tess","lastName":"Trainer"},"location":{"id":"location","name":"Studio"}}"#
        let response = try decodeSchedule(itemsJSON: "[\(item)]")
        XCTAssertEqual(NativeLiveMapper.clientBookings(upcoming: nil, available: response).bookNext.first?.actionKind, .book)
        let waitingItem = item.replacingOccurrences(of: #""canBook":true"#, with: #""canBook":false,"waitlist":{"id":"waitlist","position":2,"status":"WAITING"}"#)
        let waiting = NativeLiveMapper.clientBookings(upcoming: nil, available: try decodeSchedule(itemsJSON: "[\(waitingItem)]"))
        XCTAssertEqual(waiting.bookNext.first?.actionLabel, "On waitlist")
        XCTAssertNil(waiting.bookNext.first?.actionKind)
        let openedItem = waitingItem.replacingOccurrences(of: #""canBook":false"#, with: #""canBook":true"#)
        let opened = NativeLiveMapper.clientBookings(upcoming: nil, available: try decodeSchedule(itemsJSON: "[\(openedItem)]"))
        XCTAssertEqual(opened.bookNext.first?.actionKind, .book, "A waitlisted client can book when a space opens")
    }

    func testGroupBookingSeatsAreNumberedOnUpcomingCards() throws {
        let seat = #"{"id":"session","bookingId":"seat-%d","bookingStatus":"CONFIRMED","seatNumber":%d,"seatCount":2,"startTime":"2026-09-16T09:00:00Z","endTime":"2026-09-16T10:00:00Z","capacity":10,"bookedCount":7,"classType":{"id":"class","name":"Reformer","price":20},"teacher":{"id":"teacher","firstName":"Tess","lastName":"Trainer"},"location":{"id":"location","name":"Studio"}}"#
        let upcoming = try decodeSchedule(itemsJSON: "[\(String(format: seat, 1, 1)),\(String(format: seat, 2, 2))]")
        let single = try decodeSchedule(itemsJSON: "[\(String(format: seat, 1, 1).replacingOccurrences(of: #""seatCount":2"#, with: #""seatCount":1"#))]")
        let snapshot = NativeLiveMapper.clientBookings(upcoming: upcoming, available: try decodeSchedule(itemsJSON: "[]"))
        XCTAssertEqual(snapshot.upcoming.map(\.id), ["seat-1", "seat-2"])
        XCTAssertTrue(snapshot.upcoming[0].scheduleLabel.hasSuffix("Space 1 of 2"))
        XCTAssertTrue(snapshot.upcoming[1].scheduleLabel.hasSuffix("Space 2 of 2"))
        XCTAssertEqual(snapshot.upcoming.map(\.actionKind), [.cancel, .cancel])
        let singleSnapshot = NativeLiveMapper.clientBookings(upcoming: single, available: try decodeSchedule(itemsJSON: "[]"))
        XCTAssertFalse(singleSnapshot.upcoming[0].scheduleLabel.contains("Space"))
    }

    func testBookingDayLabelShowsTheDateSoRepeatWeeklyClassesDiffer() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "Europe/Dublin"))
        let locale = Locale(identifier: "en_GB")
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-10-27T08:00:00Z"))

        func label(_ iso: String) -> String {
            NativeLiveMapper.bookingDayLabel(iso, now: now, calendar: calendar, locale: locale)
        }

        XCTAssertEqual(label("2026-10-27T17:30:00Z"), "Today")
        XCTAssertEqual(label("2026-10-28T17:30:00Z"), "Tomorrow")
        XCTAssertEqual(label("2026-11-03T17:30:00.000Z"), "Tue 3 Nov")
        XCTAssertEqual(label("2026-11-10T17:30:00.000Z"), "Tue 10 Nov")
    }

    func testExplicitlyIneligibleClassDoesNotRenderAsABookAction() throws {
        let response = try decodeSchedule(
            itemsJSON: """
            [
              {
                "id": "started-class",
                "availableCredits": 3,
                "canBook": false,
                "canCheckoutOnWeb": false,
                "canCheckoutInApp": false,
                "bookingActionLabel": null,
                "startTime": "2026-08-01T09:00:00.000Z",
                "endTime": "2026-08-01T10:00:00.000Z",
                "capacity": 10,
                "bookedCount": 2,
                "classType": { "id": "paid", "name": "Started class", "price": 18 },
                "teacher": { "id": "teacher", "firstName": "Tess", "lastName": "Trainer" },
                "location": { "id": "location", "name": "Studio" }
              }
            ]
            """
        )

        let snapshot = NativeLiveMapper.clientBookings(
            upcoming: try decodeSchedule(itemsJSON: "[]"),
            available: response
        )

        XCTAssertEqual(snapshot.bookNext.first?.actionLabel, "Booking closed")
        XCTAssertNil(snapshot.bookNext.first?.actionKind)
        XCTAssertEqual(snapshot.bookNext.first?.availableCredits, 3)
    }

    private func decodeSchedule(
        creditSnapshotJSON: String = "null",
        bookingCatalogJSON: String = "[]",
        bookingSettingsJSON: String = "null",
        itemsJSON: String
    ) throws -> MobileScheduleResponse {
        let data = """
        {
          "role": "CLIENT",
          "studio": {
            "id": "studio",
            "name": "Test Studio",
            "subdomain": "test-studio",
            "primaryColor": "#111111",
            "currency": "GBP"
          },
          "from": "2026-08-01T00:00:00.000Z",
          "to": "2026-08-05T00:00:00.000Z",
          "mode": "all",
          "creditSnapshot": \(creditSnapshotJSON),
          "bookingSettings": \(bookingSettingsJSON),
          "bookingCatalog": \(bookingCatalogJSON),
          "items": \(itemsJSON)
        }
        """.data(using: .utf8)!

        return try JSONDecoder().decode(MobileScheduleResponse.self, from: data)
    }
}
