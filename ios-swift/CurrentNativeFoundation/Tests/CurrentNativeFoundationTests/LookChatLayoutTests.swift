import XCTest
@testable import CurrentNativeFoundation

/// The new-look conversation: day lines, the "New" line, runs of bubbles and the Home dot.
final class LookChatLayoutTests: XCTestCase {
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Dublin")!
        return calendar
    }

    private func date(_ day: Int, _ hour: Int, _ minute: Int) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
    }

    private func message(_ id: String, mine: Bool, sender: String, at date: Date, channel: String = "CHAT") -> NativeThreadMessage {
        NativeThreadMessage(id: id, body: "Body \(id)", timestampLabel: "", channelLabel: channel.capitalized, isOutgoing: mine, senderLabel: sender, createdAt: date, channel: channel)
    }

    private func bubbles(_ rows: [LookChatRow]) -> [LookChatBubbleModel] {
        rows.compactMap { if case .message(let model) = $0 { return model } else { return nil } }
    }

    func testDayLinesRunsAndSentLabel() {
        let now = date(1, 18, 0)
        let messages = [
            message("a", mine: false, sender: "Kelly", at: date(1, 9, 0).addingTimeInterval(-2 * 86_400)),
            message("b", mine: true, sender: "You", at: date(1, 9, 0)),
            message("c", mine: true, sender: "You", at: date(1, 9, 3)),
            message("d", mine: false, sender: "Kelly", at: date(1, 10, 0), channel: "EMAIL"),
            message("e", mine: true, sender: "You", at: date(1, 11, 0)),
        ]
        let rows = LookChatLayout.rows(messages: messages, pending: [], unreadAfter: nil, showsMineSender: false, now: now, calendar: calendar)
        let days = rows.compactMap { if case .day(let label) = $0 { return label } else { return nil } }
        XCTAssertEqual(days.count, 2)
        XCTAssertEqual(days.last, "Today")
        XCTAssertFalse(rows.contains(.newMessages))

        let models = bubbles(rows)
        XCTAssertEqual(models.map(\.id), ["a", "b", "c", "d", "e"])
        // b and c are one run: only b starts it, only c ends it.
        XCTAssertTrue(models[1].isFirstInRun)
        XCTAssertFalse(models[1].isLastInRun)
        XCTAssertFalse(models[2].isFirstInRun)
        XCTAssertTrue(models[2].isLastInRun)
        // The studio's name shows on its runs; the member's own never do.
        XCTAssertEqual(models[0].sender, "Kelly")
        XCTAssertNil(models[1].sender)
        XCTAssertEqual(models[3].channelNote, "By email")
        // Only the newest message, when it's the member's, says "Sent".
        XCTAssertEqual(models.filter(\.showsSent).map(\.id), ["e"])
    }

    func testNewLineSitsBeforeTheFirstUnreadStudioMessage() {
        let messages = [
            message("a", mine: false, sender: "Kelly", at: date(1, 9, 0)),
            message("b", mine: true, sender: "You", at: date(1, 9, 30)),
            message("c", mine: false, sender: "Kelly", at: date(1, 10, 0)),
            message("d", mine: false, sender: "Kelly", at: date(1, 10, 1)),
        ]
        let rows = LookChatLayout.rows(messages: messages, pending: [], unreadAfter: date(1, 9, 45), showsMineSender: false, now: date(1, 12, 0), calendar: calendar)
        let newIndex = rows.firstIndex(of: .newMessages)
        let cIndex = rows.firstIndex { $0.id == "c" }
        XCTAssertNotNil(newIndex)
        XCTAssertEqual(newIndex.map { $0 + 1 }, cIndex)
        XCTAssertEqual(rows.filter { $0 == .newMessages }.count, 1)
    }

    func testPendingMessagesShowAfterTheConversation() {
        let messages = [message("a", mine: false, sender: "Kelly", at: Date().addingTimeInterval(-60))]
        var failed = LookChatPending(body: "Hello", channel: .chat, subject: nil)
        failed.state = .failed
        let models = bubbles(LookChatLayout.rows(messages: messages, pending: [failed], unreadAfter: nil, showsMineSender: false))
        XCTAssertEqual(models.last?.pending?.state, .failed)
        XCTAssertTrue(models.last?.isMine == true)
        XCTAssertFalse(models.contains(where: \.showsSent))
    }

    func testStaffSeeWhoWroteTheirSide() {
        let messages = [
            message("a", mine: true, sender: "Kelly", at: date(1, 9, 0)),
            message("b", mine: true, sender: "Aoife", at: date(1, 9, 1)),
        ]
        let models = bubbles(LookChatLayout.rows(messages: messages, pending: [], unreadAfter: nil, showsMineSender: true, now: date(1, 12, 0), calendar: calendar))
        XCTAssertEqual(models.map(\.sender), ["Kelly", "Aoife"])
        XCTAssertTrue(models.allSatisfy { $0.isFirstInRun && $0.isLastInRun })
    }

    func testHomeDotOnlyWhenTheStudioWroteAfterTheLastLook() {
        let latest = date(1, 10, 0)
        XCTAssertFalse(MemberInboxSeen.hasUnread(latestStudioMessageAt: nil, lastSeenAt: 0))
        XCTAssertTrue(MemberInboxSeen.hasUnread(latestStudioMessageAt: latest, lastSeenAt: 0))
        XCTAssertFalse(MemberInboxSeen.hasUnread(latestStudioMessageAt: latest, lastSeenAt: latest.timeIntervalSince1970))
        XCTAssertTrue(MemberInboxSeen.hasUnread(latestStudioMessageAt: latest, lastSeenAt: latest.timeIntervalSince1970 - 60))
    }

    func testSeenOnlyMovesForward() {
        let defaults = UserDefaults(suiteName: "LookChatLayoutTests")!
        defaults.removePersistentDomain(forName: "LookChatLayoutTests")
        MemberInboxSeen.markSeen(date(1, 10, 0), defaults: defaults)
        MemberInboxSeen.markSeen(date(1, 9, 0), defaults: defaults)
        XCTAssertEqual(MemberInboxSeen.lastSeen(defaults), date(1, 10, 0))
        defaults.removePersistentDomain(forName: "LookChatLayoutTests")
    }

    func testMapperKeepsWhenAndHow() throws {
        let json = """
        {"role":"CLIENT","studio":{"id":"s","name":"balance","subdomain":"balance","primaryColor":null,"currency":"EUR"},
         "client":{"id":"c","firstName":"Ann","lastName":"B","email":"a@example.com","phone":null},
         "messages":[{"id":"m1","channel":"EMAIL","direction":"OUTBOUND","subject":" Hi ","body":"Hello","fromName":"Kelly","toName":null,"createdAt":"2026-12-01T09:00:00.000Z"}]}
        """
        let response = try JSONDecoder().decode(MobileInboxThreadResponse.self, from: Data(json.utf8))
        let snapshot = NativeLiveMapper.inboxThread(from: response)
        let first = try XCTUnwrap(snapshot.messages.first)
        XCTAssertEqual(first.createdAt, ISO8601DateFormatter().date(from: "2026-12-01T09:00:00Z"))
        XCTAssertEqual(first.channel, "EMAIL")
        XCTAssertEqual(first.subject, "Hi")
        XCTAssertFalse(first.isOutgoing)
        XCTAssertEqual(first.senderLabel, "Kelly")
    }
}
