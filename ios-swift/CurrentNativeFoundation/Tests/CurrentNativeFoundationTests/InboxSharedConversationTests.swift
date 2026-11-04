import XCTest
@testable import CurrentNativeFoundation

/// One conversation per member, shared by the owner and every instructor.
final class InboxSharedConversationTests: XCTestCase {
    private func thread(role: String) throws -> MobileInboxThreadResponse {
        let json = """
        {
          "role": "\(role)",
          "studio": { "id": "s1", "name": "Reformed", "subdomain": "reformed", "primaryColor": null, "currency": "EUR" },
          "client": { "id": "c1", "firstName": "Nell", "lastName": "Murphy", "email": "nell@example.com", "phone": null },
          "messages": [
            { "id": "m1", "channel": "CHAT", "direction": "OUTBOUND", "subject": null, "body": "Hi Nell", "fromName": "Sarah Byrne", "toName": "Nell Murphy", "createdAt": "2026-11-04T10:00:00.000Z" },
            { "id": "m2", "channel": "CHAT", "direction": "INBOUND", "subject": null, "body": "Thanks!", "fromName": "Nell Murphy", "toName": "Reformed", "createdAt": "2026-11-04T10:01:00.000Z" },
            { "id": "m3", "channel": "CHAT", "direction": "OUTBOUND", "subject": null, "body": "From Tommy", "fromName": "Tommy Owner", "toName": "Nell Murphy", "createdAt": "2026-11-04T10:02:00.000Z" },
            { "id": "m4", "channel": "EMAIL", "direction": "OUTBOUND", "subject": "News", "body": "Newsletter", "fromName": null, "toName": "Nell Murphy", "createdAt": "2026-11-04T10:03:00.000Z" }
          ]
        }
        """
        return try JSONDecoder().decode(MobileInboxThreadResponse.self, from: Data(json.utf8))
    }

    func testMemberSeesEachInstructorsNameAndTheirOwnMessagesOnTheirSide() throws {
        let snapshot = NativeLiveMapper.inboxThread(from: try thread(role: "CLIENT"))
        XCTAssertEqual(snapshot.messages.map(\.senderLabel), ["Sarah Byrne", "You", "Tommy Owner", "Reformed"])
        XCTAssertEqual(snapshot.messages.map(\.isOutgoing), [false, true, false, false], "the member's own messages sit on their side")
        XCTAssertEqual(snapshot.availableChannels, [.chat])
    }

    func testStaffSeeWhoOnTheTeamWroteEachReply() throws {
        let snapshot = NativeLiveMapper.inboxThread(from: try thread(role: "TEACHER"))
        XCTAssertEqual(snapshot.messages.map(\.senderLabel), ["Sarah Byrne", "Nell Murphy", "Tommy Owner", "Reformed"])
        XCTAssertEqual(snapshot.messages.map(\.isOutgoing), [true, false, true, true])
        XCTAssertEqual(snapshot.threadTitle, "Nell Murphy")
    }

    func testMemberInboxIsNeverUnreadBecauseOfTheirOwnMessages() throws {
        let json = """
        { "role": "CLIENT", "studio": { "id": "s1", "name": "Reformed", "subdomain": "reformed", "primaryColor": null, "currency": "EUR" },
          "messages": [ { "id": "m2", "channel": "CHAT", "direction": "INBOUND", "subject": null, "body": "Hello", "fromName": "Nell Murphy", "toName": "Reformed", "createdAt": "2026-11-04T10:01:00.000Z" } ] }
        """
        let response = try JSONDecoder().decode(MobileInboxResponse.self, from: Data(json.utf8))
        let snapshot = NativeLiveMapper.inbox(from: response, title: "Inbox", summary: "")
        XCTAssertEqual(snapshot.threads.first?.unreadCount, 0)
    }

    func testClientSearchResultsDecode() throws {
        let json = #"{ "clients": [ { "id": "c1", "firstName": "Nell", "lastName": "Murphy", "name": "Nell Murphy", "email": "nell@example.com" } ] }"#
        let response = try JSONDecoder().decode(MobileInboxClientSearchResponse.self, from: Data(json.utf8))
        XCTAssertEqual(response.clients.map(\.name), ["Nell Murphy"])
    }
}
