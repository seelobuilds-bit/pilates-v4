import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class MobileAccountDeletionTests: XCTestCase {
    override func tearDown() {
        AccountDeletionStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testFeatureClientDeletesTheAuthenticatedAccountDirectly() async throws {
        var capturedMethod: String?
        var capturedPath: String?
        var capturedAuthorization: String?

        AccountDeletionStubURLProtocol.requestHandler = { request in
            capturedMethod = request.httpMethod
            capturedPath = request.url?.path
            capturedAuthorization = request.value(forHTTPHeaderField: "Authorization")
            return (
                HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!,
                Data(
                    #"{"success":true,"deletedAt":"2026-09-03T08:00:00.000Z","retainedRecords":"Financial records may be retained."}"#.utf8
                )
            )
        }

        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [AccountDeletionStubURLProtocol.self]
        let client = NativeFeatureClient(session: URLSession(configuration: configuration))

        let response = try await client.deleteAccount(
            baseURL: URL(string: "https://api.example.test")!,
            bearerToken: "mobile-token"
        )

        XCTAssertTrue(response.success)
        XCTAssertEqual(capturedMethod, "DELETE")
        XCTAssertEqual(capturedPath, "/api/mobile/account")
        XCTAssertEqual(capturedAuthorization, "Bearer mobile-token")
    }
}

private final class AccountDeletionStubURLProtocol: URLProtocol {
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
