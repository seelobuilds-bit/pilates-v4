import XCTest
@testable import CurrentNativeFoundation

final class StaffNewLookTests: XCTestCase {
    private func item(_ id: String, start: Date, minutes: Int = 45, booked: Int = 6, capacity: Int = 10, checkedIn: Int? = nil, waitlist: Int? = nil, location: String = "Clane") -> StaffClass {
        StaffClass(
            id: id,
            title: "Reformer",
            startsAt: start,
            endsAt: start.addingTimeInterval(TimeInterval(minutes * 60)),
            capacity: capacity,
            booked: booked,
            checkedIn: checkedIn,
            waitlist: waitlist,
            teacherName: "Aoife Brennan",
            locationName: location
        )
    }

    func testTheSwitchIsReadFromTheStartUpReplyForOwnersAndInstructors() throws {
        let on = #"{"role":"OWNER","staffApp":{"newLook":true,"photos":["https://example.com/a.jpg","http://example.com/b.jpg"]}}"#
        let envelope = try JSONDecoder().decode(NativeMemberAppEnvelope.self, from: Data(on.utf8))
        XCTAssertEqual(envelope.staffApp?.newLook, true)
        XCTAssertEqual(envelope.staffApp?.photoURLs.map(\.absoluteString), ["https://example.com/a.jpg"], "only https photos are used")
        XCTAssertNil(envelope.memberApp)

        let missing = try JSONDecoder().decode(NativeMemberAppEnvelope.self, from: Data(#"{"role":"TEACHER"}"#.utf8))
        XCTAssertNil(missing.staffApp, "older servers: the look stays as it is")

        let odd = try JSONDecoder().decode(NativeMemberAppEnvelope.self, from: Data(#"{"staffApp":"yes"}"#.utf8))
        XCTAssertNil(odd.staffApp, "a reply this version doesn't understand never turns it on")
    }

    func testScheduleItemsReadCheckInsAndWaitingListsWhenSent() throws {
        let json = #"""
        {"id":"s1","startTime":"2026-12-01T09:30:00.000Z","endTime":"2026-12-01T10:15:00.000Z","capacity":10,"bookedCount":7,
         "classType":{"id":"c","name":"Reformer","price":20,"imageUrl":"https://example.com/c.jpg"},
         "teacher":{"id":"t","firstName":"Aoife","lastName":"Brennan"},"location":{"id":"l","name":"Clane"},
         "checkedInCount":5,"waitlistCount":2}
        """#
        let decoded = try JSONDecoder().decode(MobileScheduleItem.self, from: Data(json.utf8))
        let staff = StaffClass(item: decoded)
        XCTAssertEqual(staff.checkedIn, 5)
        XCTAssertEqual(staff.waitlist, 2)
        XCTAssertEqual(staff.booked, 7)
        XCTAssertEqual(staff.minutes, 45)
        XCTAssertEqual(staff.photoURL?.absoluteString, "https://example.com/c.jpg")

        let older = json.replacingOccurrences(of: #""checkedInCount":5,"waitlistCount":2"#, with: #""bookedCount2":0"#)
        let plain = StaffClass(item: try JSONDecoder().decode(MobileScheduleItem.self, from: Data(older.utf8)))
        XCTAssertNil(plain.checkedIn)
        XCTAssertNil(plain.waitlist)
    }

    func testDaySummaryAddsUpTheDay() {
        let now = Date()
        let summary = StaffDaySummary([
            item("a", start: now, booked: 8, capacity: 10, checkedIn: 6, waitlist: 0),
            item("b", start: now.addingTimeInterval(3600), booked: 10, capacity: 10, checkedIn: 0, waitlist: 3),
        ])
        XCTAssertEqual(summary.classes, 2)
        XCTAssertEqual(summary.booked, 18)
        XCTAssertEqual(summary.fillPercent, 90)
        XCTAssertEqual(summary.checkedIn, 6)
        XCTAssertEqual(summary.waitlist, 3)
        XCTAssertEqual(summary.waitlistClasses, 1)
        XCTAssertEqual(summary.line, "2 classes · 18 booked · 90% full")
        XCTAssertEqual(StaffDaySummary([]).line, "No classes")
        XCTAssertNil(StaffDaySummary([item("c", start: now)]).checkedIn, "no count sent: shown as unknown, not zero")
    }

    func testTodayPicksTheClassOnNowThenTheNextThenTheLast() {
        let now = Date()
        let earlier = item("early", start: now.addingTimeInterval(-7200))
        let live = item("live", start: now.addingTimeInterval(-600))
        let next = item("next", start: now.addingTimeInterval(1800))

        guard case let .live(onNow)? = StaffFocus.pick([next, live, earlier], now: now) else { return XCTFail("expected the class on now") }
        XCTAssertEqual(onNow.id, "live")
        guard case let .next(upNext)? = StaffFocus.pick([next, earlier], now: now) else { return XCTFail("expected the next class") }
        XCTAssertEqual(upNext.id, "next")
        guard case let .finished(last)? = StaffFocus.pick([earlier], now: now) else { return XCTFail("expected the last class") }
        XCTAssertEqual(last.id, "early")
        XCTAssertNil(StaffFocus.pick([], now: now))
    }

    func testTabsFollowTheStudiosSwitches() {
        let all = FeatureAvailability(invoicesEnabled: true, employeesEnabled: false, timeOffEnabled: true, marketingEnabled: true, inboxEnabled: true, reportsEnabled: true, classFlowsEnabled: true, communityEnabled: true, vaultEnabled: true, storeEnabled: false, leaderboardsEnabled: true, socialEnabled: true, formsEnabled: true, teacherInboxEnabled: true, teacherReportsEnabled: true)
        XCTAssertEqual(StaffAppShell.tabs(role: .owner, features: all), [.today, .schedule, .inbox, .figures, .studio])
        XCTAssertEqual(StaffAppShell.tabs(role: .teacher, features: all), [.today, .schedule, .inbox, .flows, .studio])

        let none = FeatureAvailability(invoicesEnabled: false, employeesEnabled: false, timeOffEnabled: false, marketingEnabled: false, inboxEnabled: false, reportsEnabled: false, classFlowsEnabled: false, communityEnabled: false, vaultEnabled: false, storeEnabled: false, leaderboardsEnabled: false, socialEnabled: false, formsEnabled: false, teacherInboxEnabled: false, teacherReportsEnabled: false)
        XCTAssertEqual(StaffAppShell.tabs(role: .owner, features: none), [.today, .schedule, .studio])
        XCTAssertEqual(StaffAppShell.tabs(role: .teacher, features: none), [.today, .schedule, .studio])
    }

    func testWordsAndNumbers() {
        XCTAssertEqual(StaffFormat.initials("Aoife", "Brennan"), "AB")
        XCTAssertEqual(StaffFormat.initials("Kelly O'Neill"), "KO")
        XCTAssertEqual(StaffFormat.initials(""), "?")
        XCTAssertEqual(StaffFormat.change(12.4), "+12%")
        XCTAssertEqual(StaffFormat.change(-3.4), "-3.4%")
        XCTAssertEqual(StaffFormat.change(0), "Same as before")
        let now = Date()
        XCTAssertEqual(StaffFormat.countdown(to: now.addingTimeInterval(25 * 60), now: now), "in 25 min")
        XCTAssertEqual(StaffFormat.countdown(to: now.addingTimeInterval(130 * 60), now: now), "in 2 h 10 min")
        XCTAssertEqual(StaffFormat.countdown(to: now.addingTimeInterval(-60), now: now), "now")
    }
}
