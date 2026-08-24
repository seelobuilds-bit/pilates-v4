import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class MobileAttendanceTests: XCTestCase {
    override func tearDown() {
        AttendanceStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testFeatureClientSendsScopedAttendancePatch() async throws {
        var capturedMethod: String?
        var capturedPath: String?
        var capturedAuthorization: String?
        var capturedStatus: String?

        AttendanceStubURLProtocol.requestHandler = { request in
            capturedMethod = request.httpMethod
            capturedPath = request.url?.path
            capturedAuthorization = request.value(forHTTPHeaderField: "Authorization")
            let body = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: Any]
            capturedStatus = body?["status"] as? String
            return (
                HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!,
                Data(#"{"bookingId":"booking_123","status":"COMPLETED"}"#.utf8)
            )
        }

        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [AttendanceStubURLProtocol.self]
        let client = NativeFeatureClient(session: URLSession(configuration: configuration))

        let response = try await client.updateAttendance(
            baseURL: URL(string: "https://api.example.test")!,
            bearerToken: "mobile-token",
            sessionId: "session_123",
            bookingId: "booking_123",
            status: "COMPLETED"
        )

        XCTAssertEqual(response.bookingId, "booking_123")
        XCTAssertEqual(response.status, "COMPLETED")
        XCTAssertEqual(capturedMethod, "PATCH")
        XCTAssertEqual(capturedPath, "/api/mobile/schedule/session_123/bookings/booking_123")
        XCTAssertEqual(capturedAuthorization, "Bearer mobile-token")
        XCTAssertEqual(capturedStatus, "COMPLETED")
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

private final class AttendanceStubURLProtocol: URLProtocol {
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
