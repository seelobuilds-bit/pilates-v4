import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import CurrentNativeFoundation

/// "Add a receipt" for owners: the status check, the three calls in order (signed link, PUT to storage,
/// register), tolerant decoding, retries that never file twice, and the one line shown afterwards.
final class AddReceiptTests: XCTestCase {
    private let baseURL = URL(string: "https://api.example.test")!
    private let photo = ReceiptPhotoUpload(data: Data(repeating: 0xFF, count: 812), fileName: "receipt.jpg", mimeType: "image/jpeg")

    override func tearDown() {
        AddReceiptStubURLProtocol.reset()
        super.tearDown()
    }

    private func client(_ handler: @escaping @Sendable (URLRequest, Data?) throws -> (Int, String)) -> NativeFeatureClient {
        AddReceiptStubURLProtocol.handler = { request in
            let body = request.httpBody ?? request.httpBodyStream.map(Self.readAll)
            AddReceiptStubURLProtocol.record(request, body: body)
            let (status, payload) = try handler(request, body)
            return (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!, Data(payload.utf8))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [AddReceiptStubURLProtocol.self]
        return NativeFeatureClient(session: URLSession(configuration: configuration))
    }

    private static func readAll(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }

    private static let filedPayload = #"""
    {"receipt":{"id":"receipt-1","fileName":"2026-11-03 Studio supplies - Tesco.jpg","originalFileName":"receipt.jpg",
     "mimeType":"image/jpeg","sizeBytes":812,"folderMonth":"2026-11","receiptDate":"2026-11-03","supplier":"Tesco",
     "category":"SUPPLIES","totalMinor":2340,"vatMinor":438,"currency":"eur","readStatus":"READ","readSource":"ai",
     "needsCheck":false,"checkReasons":[],"expenseId":null,"createdAt":"2026-11-12T10:00:00.000Z","somethingNew":true}}
    """#

    private func steps(
        putStatuses: [Int] = [200],
        registerStatus: Int = 201,
        registerPayload: String = AddReceiptTests.filedPayload,
        registerDrops: Bool = false
    ) -> NativeFeatureClient {
        let puts = Counter(putStatuses)
        let links = Counter([1, 2, 3])
        return client { request, _ in
            switch (request.httpMethod, request.url?.path) {
            case ("POST", "/api/mobile/accountancy/receipts/upload"):
                let n = links.next()
                let path = "accountancy/s/receipts/incoming/\(n)-receipt.jpg"
                return (200, #"{"signedUploadUrl":"https://storage.example.test/storage/v1/object/upload/sign/private/"# + path + #"?token=t","bucket":"private","path":""# + path + #"","mimeType":"image/jpeg"}"#)
            case ("PUT", _):
                let status = puts.next()
                if status == -1 { throw URLError(.networkConnectionLost) }
                return (status, "{}")
            case ("POST", "/api/mobile/accountancy/receipts"):
                if registerDrops { throw URLError(.networkConnectionLost) }
                return (registerStatus, registerPayload)
            default:
                return (404, #"{"error":"Not found"}"#)
            }
        }
    }

    // MARK: Status

    func testStatusDecidesTheEntry() async throws {
        let status = try await client { request, _ in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.path, "/api/mobile/accountancy/status")
            XCTAssertNil(request.url?.query, "the studio comes from the login, never the request")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer owner-token")
            return (200, #"{"enabled":true}"#)
        }.fetchAccountancyStatus(baseURL: baseURL, bearerToken: "owner-token")
        XCTAssertTrue(status.enabled)

        let off = try await client { _, _ in (200, #"{"enabled":false}"#) }.fetchAccountancyStatus(baseURL: baseURL, bearerToken: "teacher-token")
        XCTAssertFalse(off.enabled)
        let missing = try await client { _, _ in (200, #"{}"#) }.fetchAccountancyStatus(baseURL: baseURL, bearerToken: "t")
        XCTAssertFalse(missing.enabled, "no answer means hidden")
        let odd = try await client { _, _ in (200, #"{"enabled":"yes","extra":1}"#) }.fetchAccountancyStatus(baseURL: baseURL, bearerToken: "t")
        XCTAssertFalse(odd.enabled)
        do {
            _ = try await client { _, _ in (401, #"{"error":"Invalid token"}"#) }.fetchAccountancyStatus(baseURL: baseURL, bearerToken: "old")
            XCTFail("a bad login is an error, so the entry stays hidden")
        } catch {}
    }

    // MARK: The three calls

    func testAddReceiptUploadsThenFiles() async throws {
        let stages = Recorder<ReceiptUploadStage>()
        let receipt = try await steps().addReceipt(
            baseURL: baseURL,
            bearerToken: "owner-token",
            photo: photo,
            retryDelay: .zero,
            onStage: { await stages.add($0) }
        )
        XCTAssertEqual(receipt.id, "receipt-1")
        XCTAssertEqual(ReceiptResultText.summary(for: receipt), "Filed under November 2026: Tesco, €23.40")
        let stageList = await stages.items
        XCTAssertEqual(stageList, [.uploading, .reading])

        let requests = AddReceiptStubURLProtocol.requests
        XCTAssertEqual(requests.map(\.method), ["POST", "PUT", "POST"])
        XCTAssertEqual(requests[0].path, "/api/mobile/accountancy/receipts/upload")
        XCTAssertEqual(requests[0].authorization, "Bearer owner-token")
        XCTAssertEqual(requests[0].json?["fileName"] as? String, "receipt.jpg")
        XCTAssertEqual(requests[0].json?["contentType"] as? String, "image/jpeg")
        XCTAssertEqual(requests[0].json?["size"] as? Int, 812)
        XCTAssertEqual(requests[1].host, "storage.example.test")
        XCTAssertNil(requests[1].authorization, "the storage link carries its own token; the app login never goes to storage")
        XCTAssertEqual(requests[1].headers["Content-Type"], "image/jpeg")
        XCTAssertEqual(requests[1].headers["x-upsert"], "false")
        XCTAssertEqual(requests[1].body?.count, 812)
        XCTAssertEqual(requests[2].path, "/api/mobile/accountancy/receipts")
        XCTAssertEqual(requests[2].authorization, "Bearer owner-token")
        XCTAssertEqual(requests[2].json?["path"] as? String, "accountancy/s/receipts/incoming/1-receipt.jpg")
        XCTAssertEqual(requests[2].json?["originalFileName"] as? String, "receipt.jpg")
        XCTAssertEqual(requests[2].timeout, 70, "one register request with a 70 second timeout")
        XCTAssertNil(requests[2].json?["studioId"], "the studio comes from the login")
    }

    func testTooBigIsRefusedBeforeAnyCall() async {
        let big = ReceiptPhotoUpload(data: Data(count: ReceiptUploadRules.maxBytes + 1))
        do {
            _ = try await steps().addReceipt(baseURL: baseURL, bearerToken: "t", photo: big, retryDelay: .zero)
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual((error as? LocalizedError)?.errorDescription, ReceiptWords.tooBig)
        }
        XCTAssertTrue(AddReceiptStubURLProtocol.requests.isEmpty)
    }

    func testStorageRetriesAndNeverFilesAnUploadThatDidNotLand() async throws {
        _ = try await steps(putStatuses: [-1, 409]).addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
        let restarted = AddReceiptStubURLProtocol.requests
        XCTAssertEqual(restarted.map(\.method), ["POST", "PUT", "PUT", "POST", "PUT", "POST"], "a refused retry is not taken as landed: a fresh link")
        XCTAssertEqual(restarted.last?.json?["path"] as? String, "accountancy/s/receipts/incoming/2-receipt.jpg", "the new upload is the one filed")

        AddReceiptStubURLProtocol.reset()
        do {
            _ = try await steps(putStatuses: [-1, 409, -1, 400]).addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
            XCTFail("expected a failure")
        } catch {
            XCTAssertEqual((error as? LocalizedError)?.errorDescription, ReceiptWords.uploadFailed)
        }
        XCTAssertFalse(AddReceiptStubURLProtocol.requests.contains { $0.path == "/api/mobile/accountancy/receipts" }, "nothing filed")

        AddReceiptStubURLProtocol.reset()
        do {
            _ = try await steps(putStatuses: [-1, -1, -1]).addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
            XCTFail("expected a failure")
        } catch {
            XCTAssertEqual((error as? LocalizedError)?.errorDescription, ReceiptWords.connectionDropped)
        }
        XCTAssertEqual(AddReceiptStubURLProtocol.requests.map(\.method), ["POST", "PUT", "PUT", "PUT"], "nothing filed")

        AddReceiptStubURLProtocol.reset()
        do {
            _ = try await steps(putStatuses: [403]).addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
            XCTFail("expected a failure")
        } catch {
            XCTAssertEqual((error as? LocalizedError)?.errorDescription, "The upload failed (storage error 403). Please try again.")
        }
        XCTAssertEqual(AddReceiptStubURLProtocol.requests.filter { $0.method == "PUT" }.count, 1, "a refusal isn't tried again")
    }

    func testReadingIsNeverSentTwice() async throws {
        do {
            _ = try await steps(registerDrops: true).addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
            XCTFail("expected a failure")
        } catch {
            XCTAssertTrue(error is ReceiptReadingNotFinished)
            XCTAssertEqual(
                (error as? LocalizedError)?.errorDescription,
                "We couldn't finish reading that receipt. Check Accounting on the website before trying again, in case it was saved."
            )
        }
        XCTAssertEqual(AddReceiptStubURLProtocol.requests.filter { $0.path == "/api/mobile/accountancy/receipts" }.count, 1, "a dropped connection is not resent")

        AddReceiptStubURLProtocol.reset()
        do {
            _ = try await steps(registerStatus: 500, registerPayload: #"{"error":"Something went wrong. Please try again."}"#)
                .addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
            XCTFail("expected a failure")
        } catch {
            XCTAssertTrue(error is ReceiptReadingNotFinished, "it may have been saved, so the owner checks first")
        }
        XCTAssertEqual(AddReceiptStubURLProtocol.requests.filter { $0.path == "/api/mobile/accountancy/receipts" }.count, 1)

        AddReceiptStubURLProtocol.reset()
        do {
            _ = try await steps(registerPayload: #"{"ok":true}"#).addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
            XCTFail("a reply without a receipt is not shown as filed")
        } catch {
            XCTAssertTrue(error is ReceiptReadingNotFinished)
        }

        AddReceiptStubURLProtocol.reset()
        do {
            _ = try await client { _, _ in (400, #"{"error":"Only photos and PDFs can be added as receipts"}"#) }
                .addReceipt(baseURL: baseURL, bearerToken: "t", photo: photo, retryDelay: .zero)
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual((error as? LocalizedError)?.errorDescription, "Only photos and PDFs can be added as receipts", "the server's words before reading")
        }
    }

    // MARK: Decoding and the result line

    func testFiledReceiptDecodesWithMissingFields() throws {
        let receipt = try JSONDecoder().decode(MobileReceiptRegistration.self, from: Data(#"{"receipt":{"id":"r","folderMonth":"2026-11","readSource":"ai","totalMinor":"oops"}}"#.utf8)).receipt
        XCTAssertEqual(receipt.folderMonth, "2026-11")
        XCTAssertNil(receipt.totalMinor)
        XCTAssertNil(receipt.supplier)
        XCTAssertEqual(ReceiptResultText.summary(for: receipt), "Filed under November 2026")
        XCTAssertEqual(ReceiptResultText.summary(for: MobileFiledReceipt(supplier: "Tesco")), "Filed in Accounting: Tesco")
    }

    func testSummaryLines() {
        let read = MobileFiledReceipt(folderMonth: "2026-11", supplier: "Tesco", totalMinor: 2340, currency: "eur", readStatus: "READ", readSource: "ai", needsCheck: false, checkReasons: [])
        XCTAssertEqual(ReceiptResultText.summary(for: read), "Filed under November 2026: Tesco, €23.40")
        XCTAssertNil(ReceiptResultText.checkNote(for: read))
        XCTAssertEqual(ReceiptResultText.summary(for: MobileFiledReceipt(folderMonth: "2026-11", supplier: "Boots", totalMinor: 1599, currency: "GBP", readSource: "ai")), "Filed under November 2026: Boots, £15.99")
        XCTAssertEqual(ReceiptResultText.summary(for: MobileFiledReceipt(folderMonth: "2026-11", totalMinor: 2340, currency: "eur", readSource: "ai")), "Filed under November 2026: €23.40")
        XCTAssertEqual(ReceiptResultText.summary(for: MobileFiledReceipt(folderMonth: "2026-11", supplier: "Tesco", totalMinor: 2340, readSource: "ai")), "Filed under November 2026: Tesco", "no business picked: no amount in a made-up currency")

        let photoDated = MobileFiledReceipt(
            folderMonth: "2026-10", supplier: "Tesco", totalMinor: 2340, currency: "eur", readStatus: "NEEDS_CHECK", readSource: "photo", needsCheck: true,
            checkReasons: ["We couldn't read the date, so we used the day the photo was taken. Check the date."]
        )
        XCTAssertEqual(ReceiptResultText.summary(for: photoDated), "Filed under October 2026: Tesco, €23.40")
        XCTAssertEqual(ReceiptResultText.checkNote(for: photoDated), "We couldn't read the date, so we used the day the photo was taken. Check the date. You can change it on the website.")
        XCTAssertEqual(ReceiptResultText.checkNote(for: MobileFiledReceipt(folderMonth: "2026-11", supplier: "Tesco", readSource: "ai", needsCheck: true)), "Please check the details on the website.")

        let failed = MobileFiledReceipt(folderMonth: "2026-11", currency: "eur", readStatus: "FAILED", readSource: "upload", needsCheck: true, checkReasons: ["We couldn't read this receipt."])
        XCTAssertEqual(ReceiptResultText.summary(for: failed), "Saved. We couldn't read it, so check it on the website.")
        XCTAssertNil(ReceiptResultText.checkNote(for: failed))
        let blank = MobileFiledReceipt(folderMonth: "2026-11", readStatus: "NEEDS_CHECK", readSource: "upload", needsCheck: true)
        XCTAssertEqual(ReceiptResultText.summary(for: blank), ReceiptWords.notRead)
        XCTAssertFalse(ReceiptResultText.isUnread(MobileFiledReceipt(folderMonth: "2026-11", supplier: "Tesco", readSource: "upload")), "a shop was read even without a date")
        // Only a date from the photo: nothing was read off the receipt itself.
        let photoDateOnly = MobileFiledReceipt(
            folderMonth: "2026-11", currency: "eur", readStatus: "NEEDS_CHECK", readSource: "photo", needsCheck: true,
            checkReasons: ["We couldn't read the date, so we used the day the photo was taken. Check the date."]
        )
        XCTAssertTrue(ReceiptResultText.isUnread(photoDateOnly))
        XCTAssertEqual(ReceiptResultText.summary(for: photoDateOnly), "Saved. We couldn't read it, so check it on the website.")
        XCTAssertNil(ReceiptResultText.checkNote(for: photoDateOnly))
        XCTAssertFalse(ReceiptResultText.isUnread(MobileFiledReceipt(folderMonth: "2026-11", readStatus: "NEEDS_CHECK", readSource: "ai")), "the reader answered (a date)")

        XCTAssertEqual(ReceiptResultText.monthLabel("2027-01"), "January 2027")
        XCTAssertEqual(ReceiptResultText.monthLabel("2026-13"), "2026-13")
        XCTAssertEqual(ReceiptResultText.monthLabel("soon"), "soon")
    }

    // MARK: The JPEG

    func testPhotoBecomesASmallUprightJPEG() throws {
        let width = 4000, height = 3000
        let context = try XCTUnwrap(CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 400, y: 400, width: 1200, height: 80))
        let image = try XCTUnwrap(context.makeImage())
        let png = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(png, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destination))

        let jpeg = try XCTUnwrap(ReceiptJPEG.make(from: png as Data))
        XCTAssertEqual(Array(jpeg.prefix(3)), [0xFF, 0xD8, 0xFF], "a JPEG")
        XCTAssertLessThanOrEqual(jpeg.count, ReceiptUploadRules.readableBytes)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        XCTAssertEqual(properties[kCGImagePropertyPixelWidth] as? Int, 2400)
        XCTAssertEqual(properties[kCGImagePropertyPixelHeight] as? Int, 1800)

        XCTAssertNil(ReceiptJPEG.make(from: Data("not a photo".utf8)))

        // A photo with a location and a date: the date stays (the server can use it), the location never goes up.
        let tagged = NSMutableData()
        let taggedDestination = try XCTUnwrap(CGImageDestinationCreateWithData(tagged, UTType.jpeg.identifier as CFString, 1, nil))
        let metadata: [CFString: Any] = [
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 54.34, kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 7.64, kCGImagePropertyGPSLongitudeRef: "W",
            ] as [CFString: Any],
            kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:11:03 10:15:00"] as [CFString: Any],
        ]
        CGImageDestinationAddImage(taggedDestination, image, metadata as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(taggedDestination))
        let taggedSource = try XCTUnwrap(CGImageSourceCreateWithData(tagged as CFData, nil))
        let taggedProperties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(taggedSource, 0, nil) as? [CFString: Any])
        XCTAssertNotNil(taggedProperties[kCGImagePropertyGPSDictionary], "the test photo has a location")
        let stripped = try XCTUnwrap(ReceiptJPEG.make(from: tagged as Data))
        let strippedSource = try XCTUnwrap(CGImageSourceCreateWithData(stripped as CFData, nil))
        let strippedProperties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(strippedSource, 0, nil) as? [CFString: Any])
        XCTAssertNil(strippedProperties[kCGImagePropertyGPSDictionary], "no location in the upload")
        let strippedExif = strippedProperties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        XCTAssertEqual(strippedExif?[kCGImagePropertyExifDateTimeOriginal] as? String, "2026:11:03 10:15:00")
        XCTAssertEqual(ReceiptUploadRules.problem(forSize: ReceiptUploadRules.maxBytes), nil, "10 MB exactly is fine, like the website")
        XCTAssertEqual(ReceiptUploadRules.problem(forSize: 0), ReceiptWords.cantOpen)
    }
}

// MARK: - Helpers

private actor Recorder<Item: Sendable> {
    private(set) var items: [Item] = []
    func add(_ item: Item) { items.append(item) }
}

private final class Counter: @unchecked Sendable {
    private var values: [Int]
    private let lock = NSLock()
    init(_ values: [Int]) { self.values = values }
    func next() -> Int {
        lock.lock()
        defer { lock.unlock() }
        return values.isEmpty ? 200 : values.removeFirst()
    }
}

private struct RecordedRequest {
    let method: String
    let host: String?
    let path: String
    let authorization: String?
    let timeout: TimeInterval
    let headers: [String: String]
    let body: Data?
    var json: [String: Any]? { body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
}

private final class AddReceiptStubURLProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    nonisolated(unsafe) private static var recorded: [RecordedRequest] = []
    private static let lock = NSLock()

    static var requests: [RecordedRequest] {
        lock.lock()
        defer { lock.unlock() }
        return recorded
    }

    static func record(_ request: URLRequest, body: Data?) {
        lock.lock()
        defer { lock.unlock() }
        recorded.append(
            RecordedRequest(
                method: request.httpMethod ?? "GET",
                host: request.url?.host,
                path: request.url?.path ?? "",
                authorization: request.value(forHTTPHeaderField: "Authorization"),
                timeout: request.timeoutInterval,
                headers: request.allHTTPHeaderFields ?? [:],
                body: body
            )
        )
    }

    static func reset() {
        lock.lock()
        defer { lock.unlock() }
        recorded = []
        handler = nil
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            guard let handler = Self.handler else { throw URLError(.badServerResponse) }
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}
}
