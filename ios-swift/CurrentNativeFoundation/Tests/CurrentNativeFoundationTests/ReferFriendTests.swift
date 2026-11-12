import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class ReferFriendTests: XCTestCase {
    override func tearDown() {
        ReferFriendStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func client(status: Int = 200, payload: String, capture: ((URLRequest) -> Void)? = nil) -> NativeFeatureClient {
        ReferFriendStubURLProtocol.requestHandler = { request in
            capture?(request)
            return (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!, Data(payload.utf8))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ReferFriendStubURLProtocol.self]
        return NativeFeatureClient(session: URLSession(configuration: configuration))
    }

    func testLiveSummaryDecodesReadyToShowText() async throws {
        var captured: URLRequest?
        let payload = #"""
        {"live":true,"code":"MARY7K2Q","url":"https://www.thecurrent.app/r/MARY7K2Q",
         "shareMessage":"I love my classes at Reformed. Join with my link:",
         "shareText":"I love my classes at Reformed. Join with my link: https://www.thecurrent.app/r/MARY7K2Q",
         "offerSentence":"Share your link. When a friend joins and books their first class, you get 20% off.",
         "friendsJoined":3,"friendsCounted":1,"friendsLabel":"Friends joined: 3",
         "rewards":[{"id":"r1","code":"THANKS-AAAA","description":"20% off","expiresLabel":"Use by 3 December 2026","used":false},
                    {"id":"r2","code":"THANKS-BBBB","description":"20% off","expiresLabel":"Use by 1 October 2026","used":true}]}
        """#
        let summary = try await client(payload: payload, capture: { captured = $0 })
            .fetchReferrals(baseURL: URL(string: "https://api.example.test")!, bearerToken: "member-token")

        XCTAssertEqual(captured?.httpMethod, "GET")
        XCTAssertEqual(captured?.url?.path, "/api/mobile/referrals")
        XCTAssertNil(captured?.url?.query, "the studio comes from the login, never the request")
        XCTAssertEqual(captured?.value(forHTTPHeaderField: "Authorization"), "Bearer member-token")
        XCTAssertTrue(summary.isShowable)
        XCTAssertEqual(summary.textToShare, "I love my classes at Reformed. Join with my link: https://www.thecurrent.app/r/MARY7K2Q")
        XCTAssertEqual(summary.friendsLabel, "Friends joined: 3")
        XCTAssertEqual(summary.visibleRewards.map(\.code), ["THANKS-AAAA", "THANKS-BBBB"])
        XCTAssertEqual(summary.visibleRewards.map(\.used), [false, true])
        XCTAssertEqual(summary.visibleRewards.first?.expiresLabel, "Use by 3 December 2026")
    }

    func testNotLiveHidesTheEntry() async throws {
        let summary = try await client(payload: #"{"live":false}"#)
            .fetchReferrals(baseURL: URL(string: "https://api.example.test")!, bearerToken: "teacher-token")
        XCTAssertFalse(summary.isShowable)
        XCTAssertTrue(summary.visibleRewards.isEmpty)
    }

    func testProfileReadWithNoLinkYetShowsTheEntryButNothingToShare() async throws {
        var captured: URLRequest?
        let payload = #"""
        {"live":true,"code":null,"url":null,"shareMessage":"I love my classes at Reformed. Join with my link:","shareText":null,
         "offerSentence":"Share your link. When a friend joins and books their first class, you get 20% off.",
         "friendsJoined":0,"friendsCounted":0,"friendsLabel":"Friends joined: 0","rewards":[]}
        """#
        let summary = try await client(payload: payload, capture: { captured = $0 })
            .fetchReferrals(baseURL: URL(string: "https://api.example.test")!, bearerToken: "member-token")
        XCTAssertEqual(captured?.httpMethod, "GET", "Profile's check only reads")
        XCTAssertTrue(summary.isShowable, "the entry shows whenever the programme is live")
        XCTAssertNil(summary.linkURL)
        XCTAssertNil(summary.textToShare, "Share and Copy link stay off until there is a link")
    }

    func testOpeningTheScreenAsksForTheLinkWithPost() async throws {
        var captured: URLRequest?
        let payload = #"{"live":true,"code":"MARY7K2Q","url":"https://www.thecurrent.app/r/MARY7K2Q","shareMessage":"","shareText":"https://www.thecurrent.app/r/MARY7K2Q","offerSentence":"Share your link.","friendsJoined":0,"friendsCounted":0,"friendsLabel":"Friends joined: 0","rewards":[]}"#
        let summary = try await client(payload: payload, capture: { captured = $0 })
            .createReferralLink(baseURL: URL(string: "https://api.example.test")!, bearerToken: "member-token")
        XCTAssertEqual(captured?.httpMethod, "POST")
        XCTAssertEqual(captured?.url?.path, "/api/mobile/referrals")
        XCTAssertNil(captured?.httpBody, "nothing about the member or studio is sent; the login says who")
        XCTAssertEqual(captured?.value(forHTTPHeaderField: "Authorization"), "Bearer member-token")
        XCTAssertEqual(summary.linkURL, "https://www.thecurrent.app/r/MARY7K2Q")
        XCTAssertEqual(summary.textToShare, "https://www.thecurrent.app/r/MARY7K2Q")
    }

    func testShowingAndSharingRules() {
        XCTAssertFalse(MobileReferralSummary(live: false, url: "https://www.thecurrent.app/r/A", offerSentence: "Share your link.").isShowable)
        XCTAssertFalse(MobileReferralSummary(live: true, url: "https://www.thecurrent.app/r/A", offerSentence: nil).isShowable)
        XCTAssertTrue(MobileReferralSummary(live: true, url: nil, offerSentence: "Share your link.").isShowable)
        let bare = MobileReferralSummary(live: true, url: "https://www.thecurrent.app/r/MARY7K2Q", shareText: "  ", offerSentence: "Share your link.")
        XCTAssertEqual(bare.textToShare, "https://www.thecurrent.app/r/MARY7K2Q", "the link alone when the message is missing")
        XCTAssertNil(MobileReferralSummary(live: true, url: "", offerSentence: "Share your link.").linkURL)
    }

    func testRewardWordingIsTidyAndWorksWithOlderServers() throws {
        let older = try JSONDecoder().decode(MobileReferralSummary.self, from: Data(#"{"live":true,"offerSentence":"Share your link.","rewards":[{"id":"r1","code":"THANKS-A","description":"a free class","expiresLabel":"No end date","used":false}]}"#.utf8))
        XCTAssertNil(older.rewardsHint)
        XCTAssertEqual(older.rewardsHintText, "Use a code when you book.")
        XCTAssertEqual(older.visibleRewards.first?.displayDescription, "A free class")
        XCTAssertEqual(MobileReferralSummary(live: true, rewardsHint: "Use a code when you book.").rewardsHintText, "Use a code when you book.")
        XCTAssertEqual(MobileReferralReward(id: "r2", code: "C", description: "", expiresLabel: "", used: false).displayDescription, "")
        XCTAssertEqual(MobileReferralReward(id: "r3", code: "C", description: "20% off", expiresLabel: "", used: false).displayDescription, "20% off")
    }

    func testFailedLinkIsThrownSoTheScreenOffersRetry() async {
        do {
            _ = try await client(status: 500, payload: #"{"error":"Your link could not be made. Please try again."}"#)
                .createReferralLink(baseURL: URL(string: "https://api.example.test")!, bearerToken: "member-token")
            XCTFail("A failed link must not look like a link")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Your link could not be made. Please try again.")
        }
    }

    func testServerErrorIsThrownSoTheEntryStaysHidden() async {
        do {
            _ = try await client(status: 500, payload: #"{"error":"Refer a friend could not be loaded."}"#)
                .fetchReferrals(baseURL: URL(string: "https://api.example.test")!, bearerToken: "member-token")
            XCTFail("A failed load must not look like a live programme")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Refer a friend could not be loaded.")
        }
    }
}

private final class ReferFriendStubURLProtocol: URLProtocol {
    nonisolated(unsafe) static var requestHandler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            guard let handler = Self.requestHandler else { throw URLError(.badServerResponse) }
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}
}
