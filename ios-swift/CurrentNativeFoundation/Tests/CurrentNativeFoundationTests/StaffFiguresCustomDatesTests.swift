import Foundation
import XCTest
@testable import CurrentNativeFoundation

/// Figures with the owner's own dates (December 2026). The store holds the client as the protocol,
/// so the custom-dates call must be a protocol requirement: when it was only a default, the store
/// called the default (which refuses) and the screen kept showing the 7-day numbers.
@MainActor
final class StaffFiguresCustomDatesTests: XCTestCase {
    override func tearDown() {
        FiguresStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testPickedDatesReachTheServerAndChangeTheNumbers() async throws {
        var bodies: [[String: Any]] = []
        FiguresStubURLProtocol.requestHandler = { request in
            let body = (try? JSONSerialization.jsonObject(with: Self.bodyData(for: request))) as? [String: Any] ?? [:]
            bodies.append(body)
            XCTAssertEqual(request.url?.path, "/api/mobile/reports")
            XCTAssertEqual(request.httpMethod, "POST")
            let bookings = body["startDate"] != nil ? 99 : 7
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!, Data(Self.reportsJSON(bookings: bookings).utf8))
        }
        let store = StaffFiguresStore(baseURL: URL(string: "https://example.test")!, token: "t", client: makeClient())

        await store.load(days: 7)
        XCTAssertEqual(store.metric("bookings")?.value, 7)

        var parts = DateComponents()
        parts.year = 2026; parts.month = 11; parts.day = 18
        let start = try XCTUnwrap(Calendar.current.date(from: parts))
        parts.day = 30
        let end = try XCTUnwrap(Calendar.current.date(from: parts))
        // Picked back to front on purpose: the earlier day is always sent as the start.
        await store.load(from: end, to: start)

        XCTAssertNil(store.errorMessage)
        XCTAssertEqual(bodies.last?["startDate"] as? String, "2026-11-18")
        XCTAssertEqual(bodies.last?["endDate"] as? String, "2026-11-30")
        XCTAssertEqual(store.metric("bookings")?.value, 99, "the screen shows the picked dates' figures")
    }

    // MARK: Helpers

    private func makeClient() -> NativeFeatureClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FiguresStubURLProtocol.self]
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        return NativeFeatureClient(session: URLSession(configuration: configuration, delegate: nil, delegateQueue: queue))
    }

    private static func reportsJSON(bookings: Int) -> String {
        """
        {
          "role": "OWNER",
          "studio": { "id": "s1", "name": "Studio", "subdomain": "studio", "primaryColor": null, "currency": "EUR" },
          "periodDays": 13,
          "generatedAt": "2026-12-01T00:00:00.000Z",
          "range": { "start": "2026-11-18", "end": "2026-11-30" },
          "metrics": [{ "id": "bookings", "label": "Bookings", "value": \(bookings), "previousValue": 1, "changePct": 0, "format": "number" }],
          "highlights": []
        }
        """
    }

    private static func bodyData(for request: URLRequest) -> Data {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1_024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}

private final class FiguresStubURLProtocol: URLProtocol {
    nonisolated(unsafe) static var requestHandler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let handler = Self.requestHandler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
    override func stopLoading() {}
}
