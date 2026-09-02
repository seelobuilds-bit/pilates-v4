import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class NativeRegistrationTests: XCTestCase {
    override func tearDown() {
        RegistrationStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testRegistrationPostsStudioScopedConsentAndReturnsSignedInClient() async throws {
        var capturedMethod: String?
        var capturedPath: String?
        var capturedBody: [String: Any] = [:]

        RegistrationStubURLProtocol.requestHandler = { request in
            capturedMethod = request.httpMethod
            capturedPath = request.url?.path
            capturedBody = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: Any] ?? [:]
            return (
                HTTPURLResponse(
                    url: request.url!,
                    statusCode: 201,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!,
                Data(
                    ##"{"token":"mobile-token","expiresIn":604800,"user":{"id":"client-1","role":"CLIENT","email":"amy@example.com","firstName":"Amy","lastName":"Client","clientId":"client-1","credits":0,"studio":{"id":"studio-1","name":"Reformed","subdomain":"reformed","primaryColor":"#111111","currency":"GBP"}}}"##.utf8
                )
            )
        }

        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [RegistrationStubURLProtocol.self]
        let client = NativeBootstrapClient(session: URLSession(configuration: configuration))

        let response = try await client.register(
            baseURL: URL(string: "https://api.example.test")!,
            request: NativeRegistrationRequest(
                firstName: "Amy",
                lastName: "Client",
                email: "amy@example.com",
                phone: "+353871234567",
                password: "password-123",
                marketingEmailOptIn: true,
                marketingSmsOptIn: false
            ),
            studioSubdomain: "reformed"
        )

        XCTAssertEqual(capturedMethod, "POST")
        XCTAssertEqual(capturedPath, "/api/mobile/auth/register")
        XCTAssertEqual(capturedBody["studioSubdomain"] as? String, "reformed")
        XCTAssertEqual(capturedBody["email"] as? String, "amy@example.com")
        XCTAssertEqual(capturedBody["marketingEmailOptIn"] as? Bool, true)
        XCTAssertEqual(capturedBody["marketingSmsOptIn"] as? Bool, false)
        XCTAssertEqual(response.token, "mobile-token")
        XCTAssertEqual(response.user.role, .client)
        XCTAssertEqual(response.user.clientId, "client-1")
        XCTAssertEqual(response.user.credits, 0)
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

private final class RegistrationStubURLProtocol: URLProtocol {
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
