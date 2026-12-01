import Foundation
import Testing
@testable import CurrentNativeFoundation

// Breeze in the owner's app (December 2026): the streamed answer lines, the small markdown it
// writes, and the "Breeze has finished" notification's chat.
@Suite("Breeze")
struct BreezeTests {
    private let base = URL(string: "https://www.thecurrent.app")!

    @Test func readsEachKindOfStreamedLine() {
        #expect(BreezeEvent.parse(#"{"t":"run","id":"abc"}"#) == .run("abc"))
        #expect(BreezeEvent.parse(#"{"t":"status","text":"Looking at bookings…"}"#) == .status("Looking at bookings…"))
        #expect(BreezeEvent.parse(#"{"t":"delta","text":"Hi"}"#) == .delta("Hi"))
        #expect(BreezeEvent.parse(#"{"t":"done","status":"DONE"}"#) == .done("DONE"))
        #expect(BreezeEvent.parse(#"{"t":"error","text":"Nope"}"#) == .error("Nope"))
        #expect(BreezeEvent.parse(#"{"t":"file","file":{"title":"Report","subtitle":"Last month","url":"/api/mobile/breeze/reports/r1"}}"#)
            == .file(BreezeFile(title: "Report", subtitle: "Last month", url: "/api/mobile/breeze/reports/r1")))
        #expect(BreezeEvent.parse("not json") == nil)
        #expect(BreezeEvent.parse(#"{"t":"something-new"}"#) == nil)
    }

    @Test func readsAChangeCardWithItsSteps() throws {
        let line = #"{"t":"action","action":{"id":"a1","kind":"studio_action","title":"Move Tuesday's class","summary":"From 6pm to 7pm","risk":"normal","page":"/studio/schedule","steps":[{"label":"Change the time","name":"update","risk":"normal","details":["6:00pm → 7:00pm"]}]}}"#
        guard case let .action(card) = try #require(BreezeEvent.parse(line)) else {
            Issue.record("not a card")
            return
        }
        #expect(card.id == "a1")
        #expect(!card.isCampaign && !card.isMoney && !card.isDecided)
        #expect(card.steps?.first?.details == ["6:00pm → 7:00pm"])
    }

    @Test func splitsAnswersIntoBlocks() {
        let blocks = BreezeMarkdown.blocks("""
        ## This week
        You had **42** bookings.

        - Monday: 8
        - Tuesday: 9
        1. First
        2. Second

        | Class | Booked |
        |---|---|
        | Reformer | 12 |
        """)
        #expect(blocks == [
            .heading("This week"),
            .paragraph("You had **42** bookings."),
            .list(ordered: false, items: ["Monday: 8", "Tuesday: 9"]),
            .list(ordered: true, items: ["First", "Second"]),
            .table(head: ["Class", "Booked"], rows: [["Reformer", "12"]]),
        ])
    }

    @Test func onlyStudioLinksBecomeLinks() {
        let inside = BreezeMarkdown.inline("See [your clients](/studio/clients) now", baseURL: base)
        #expect(inside.runs.contains { $0.link?.absoluteString == "https://www.thecurrent.app/studio/clients" })
        let outside = BreezeMarkdown.inline("[elsewhere](https://example.com)", baseURL: base)
        #expect(!outside.runs.contains { $0.link != nil })
        #expect(String(outside.characters) == "elsewhere")
        #expect(BreezeMarkdown.teamLinkText(in: "[Message the CURRENT team](/studio/talk-to-current)") == "Message the CURRENT team")
    }

    @Test func finishedNotificationNamesItsChat() {
        #expect(NativePushRouting.conversationId(fromPayload: ["type": "breeze_finished", "conversationId": "3f2a9c1e-0000-4000-8000-1234567890ab"]) == "3f2a9c1e-0000-4000-8000-1234567890ab")
        #expect(NativePushRouting.conversationId(fromPayload: ["conversationId": "../../bad"]) == nil)
        #expect(NativePushRouting.conversationId(fromPayload: [:]) == nil)
    }
}
