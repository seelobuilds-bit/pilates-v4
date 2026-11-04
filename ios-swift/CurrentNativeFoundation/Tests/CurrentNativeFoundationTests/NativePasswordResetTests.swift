import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class NativePasswordResetTests: XCTestCase {
    override func tearDown() {
        PasswordResetStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testResetPostsEmailToTheStudioWebsiteResetEndpoint() async throws {
        var capturedMethod: String?
        var capturedPath: String?
        var capturedBody: [String: Any] = [:]

        PasswordResetStubURLProtocol.requestHandler = { request in
            capturedMethod = request.httpMethod
            capturedPath = request.url?.path
            capturedBody = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: Any] ?? [:]
            return Self.response(for: request, statusCode: 200, body: #"{"message":"If an account exists, you will receive a reset link."}"#)
        }

        try await makeClient().requestPasswordReset(
            baseURL: URL(string: "https://api.example.test")!,
            email: "amy@example.com",
            studioSubdomain: "reformed"
        )

        XCTAssertEqual(capturedMethod, "POST")
        XCTAssertEqual(capturedPath, "/api/booking/reformed/forgot-password")
        XCTAssertEqual(capturedBody["email"] as? String, "amy@example.com")
        XCTAssertEqual(capturedBody.count, 1)
    }

    func testRateLimitMessageIsShownButOtherFailuresStayGeneric() async {
        PasswordResetStubURLProtocol.requestHandler = { request in
            Self.response(for: request, statusCode: 429, body: #"{"error":"Too many reset requests. Please try again later."}"#)
        }

        do {
            try await makeClient().requestPasswordReset(
                baseURL: URL(string: "https://api.example.test")!,
                email: "amy@example.com",
                studioSubdomain: "reformed"
            )
            XCTFail("Expected the rate limit to throw")
        } catch {
            XCTAssertEqual(
                NativePasswordResetCopy.failureMessage(for: error),
                "Too many reset requests. Please try again later."
            )
        }

        XCTAssertEqual(
            NativePasswordResetCopy.failureMessage(for: NativeBootstrapClientError.message("Failed to process request")),
            NativePasswordResetCopy.genericFailure
        )
        XCTAssertEqual(
            NativePasswordResetCopy.failureMessage(for: NativeBootstrapClientError.serverError(500)),
            NativePasswordResetCopy.genericFailure
        )
    }

    func testSentMessageDoesNotRevealWhetherTheAccountExists() {
        XCTAssertTrue(NativePasswordResetCopy.sentMessage.hasPrefix("If that email has an account"))
    }

    private func makeClient() -> NativeBootstrapClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PasswordResetStubURLProtocol.self]
        return NativeBootstrapClient(session: URLSession(configuration: configuration))
    }

    private static func response(for request: URLRequest, statusCode: Int, body: String) -> (HTTPURLResponse, Data) {
        (
            HTTPURLResponse(
                url: request.url!,
                statusCode: statusCode,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!,
            Data(body.utf8)
        )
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

private final class PasswordResetStubURLProtocol: URLProtocol {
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
