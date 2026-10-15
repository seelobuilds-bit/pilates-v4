import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class ClientPersonalNotesTests: XCTestCase {
    override func tearDown() {
        PersonalNotesStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testFetchAndClearOwnNotePreservesTheOtherField() async throws {
        var requests: [URLRequest] = []
        var capturedBody: [String: String]?
        PersonalNotesStubURLProtocol.requestHandler = { request in
            requests.append(request)
            if request.httpMethod == "PUT" {
                capturedBody = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: String]
            }
            let payload = request.httpMethod == "PUT"
                ? #"{"classNotes":null,"healthIssues":"Knee injury"}"#
                : #"{"classNotes":"Beginner","healthIssues":"Knee injury"}"#
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!, Data(payload.utf8))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PersonalNotesStubURLProtocol.self]
        let client = NativeFeatureClient(session: URLSession(configuration: configuration))
        let url = URL(string: "https://api.example.test")!
        let initial = try await client.fetchClientPersonalNotes(baseURL: url, bearerToken: "member-token")
        XCTAssertEqual(initial.value(for: .classNotes), "Beginner")
        let updated = try await client.updateClientPersonalNote(baseURL: url, bearerToken: "member-token", field: .classNotes, value: "")
        XCTAssertEqual(updated.value(for: .classNotes), "")
        XCTAssertEqual(updated.healthIssues, "Knee injury")
        XCTAssertEqual(requests.map(\.httpMethod), ["GET", "PUT"])
        XCTAssertTrue(requests.allSatisfy { $0.url?.path == "/api/mobile/profile" })
        XCTAssertTrue(requests.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == "Bearer member-token" })
        XCTAssertEqual(capturedBody, ["classNotes": ""])
    }

    private static func bodyData(for request: URLRequest) -> Data {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }

    func testFailedSaveSurfacesServerError() async throws {
        PersonalNotesStubURLProtocol.requestHandler = { request in
            (HTTPURLResponse(url: request.url!, statusCode: 400, httpVersion: "HTTP/1.1", headerFields: nil)!, Data(#"{"error":"Notes must be text."}"#.utf8))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PersonalNotesStubURLProtocol.self]
        let client = NativeFeatureClient(session: URLSession(configuration: configuration))
        do {
            _ = try await client.updateClientPersonalNote(baseURL: URL(string: "https://api.example.test")!, bearerToken: "member-token", field: .healthIssues, value: "updated")
            XCTFail("A failed save must not be reported as saved")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Notes must be text.")
        }
    }
}

private final class PersonalNotesStubURLProtocol: URLProtocol {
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
