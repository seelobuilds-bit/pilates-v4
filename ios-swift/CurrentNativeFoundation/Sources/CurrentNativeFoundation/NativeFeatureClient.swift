import Foundation

public struct MobileScheduleResponse: Codable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let from: String
    public let to: String
    public let mode: String?
    public let items: [MobileScheduleItem]
}

public struct MobileScheduleItem: Codable, Sendable, Identifiable {
    public let id: String
    public let bookingId: String?
    public let bookingStatus: String?
    public let startTime: String
    public let endTime: String
    public let capacity: Int
    public let bookedCount: Int
    public let classType: MobileScheduleClassType
    public let teacher: MobileScheduleTeacher
    public let location: MobileScheduleLocation
}

public struct MobileScheduleClassType: Codable, Sendable {
    public let id: String
    public let name: String
    public let price: Double
}

public struct MobileScheduleTeacher: Codable, Sendable {
    public let id: String
    public let firstName: String
    public let lastName: String
}

public struct MobileScheduleLocation: Codable, Sendable {
    public let id: String
    public let name: String
}

public struct MobileReportsResponse: Codable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let periodDays: Int
    public let generatedAt: String
    public let range: MobileReportRange
    public let metrics: [MobileReportMetric]
    public let highlights: [MobileReportHighlight]
}

public struct MobileReportRange: Codable, Sendable {
    public let start: String
    public let end: String
}

public struct MobileReportMetric: Codable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let value: Double
    public let previousValue: Double
    public let changePct: Double
    public let format: String
}

public struct MobileReportHighlight: Codable, Sendable, Identifiable {
    public let id = UUID()
    public let label: String
    public let value: String
}

public struct MobileInboxResponse: Codable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let conversations: [MobileConversationSummary]?
    public let messages: [MobileInboxMessage]?
}

public struct MobileConversationSummary: Codable, Sendable, Identifiable {
    public let clientId: String
    public let clientName: String
    public let clientEmail: String
    public let clientPhone: String?
    public let messageCount: Int
    public let unreadCount: Int
    public let lastMessage: MobileInboxMessageSummary?

    public var id: String { clientId }
}

public struct MobileInboxMessageSummary: Codable, Sendable {
    public let id: String
    public let direction: String
    public let channel: String
    public let body: String
    public let createdAt: String
}

public struct MobileInboxMessage: Codable, Sendable, Identifiable {
    public let id: String
    public let channel: String
    public let direction: String
    public let subject: String?
    public let body: String
    public let fromName: String?
    public let toName: String?
    public let createdAt: String
}

public struct MobileClientPlansResponse: Codable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let plans: [MobileClientPlan]
}

public struct MobileClientPlan: Codable, Sendable, Identifiable {
    public let id: String
    public let kind: String
    public let status: String
    public let title: String
    public let description: String?
    public let autoRenew: Bool
    public let creditsPerRenewal: Int?
    public let pricePerCycle: Double?
    public let currency: String?
    public let nextChargeAt: String?
    public let classTypeName: String?
    public let teacherName: String?
    public let locationName: String?
    public let cancelledAt: String?
    public let updatedAt: String
}

public protocol NativeFeatureClientProtocol: Sendable {
    func fetchSchedule(baseURL: URL, bearerToken: String, from: Date?, to: Date?, mode: String?) async throws -> MobileScheduleResponse
    func fetchReports(baseURL: URL, bearerToken: String, days: Int) async throws -> MobileReportsResponse
    func fetchInbox(baseURL: URL, bearerToken: String) async throws -> MobileInboxResponse
    func fetchClientPlans(baseURL: URL, bearerToken: String) async throws -> MobileClientPlansResponse
}

public struct NativeFeatureClient: NativeFeatureClientProtocol, Sendable {
    private let session: URLSession
    private let decoder: JSONDecoder

    public init(session: URLSession = .shared, decoder: JSONDecoder = JSONDecoder()) {
        self.session = session
        self.decoder = decoder
    }

    public func fetchSchedule(baseURL: URL, bearerToken: String, from: Date?, to: Date?, mode: String?) async throws -> MobileScheduleResponse {
        var components = URLComponents(url: baseURL.appending(path: "/api/mobile/schedule"), resolvingAgainstBaseURL: false)
        var items: [URLQueryItem] = []
        if let from {
            items.append(URLQueryItem(name: "from", value: ISO8601DateFormatter().string(from: from)))
        }
        if let to {
            items.append(URLQueryItem(name: "to", value: ISO8601DateFormatter().string(from: to)))
        }
        if let mode {
            items.append(URLQueryItem(name: "mode", value: mode))
        }
        components?.queryItems = items.isEmpty ? nil : items
        guard let url = components?.url else { throw NativeBootstrapClientError.invalidBaseURL }
        return try await send(url: url, method: "GET", bearerToken: bearerToken)
    }

    public func fetchReports(baseURL: URL, bearerToken: String, days: Int) async throws -> MobileReportsResponse {
        let url = baseURL.appending(path: "/api/mobile/reports")
        let body = try JSONEncoder().encode(["days": days])
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func fetchInbox(baseURL: URL, bearerToken: String) async throws -> MobileInboxResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/inbox"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchClientPlans(baseURL: URL, bearerToken: String) async throws -> MobileClientPlansResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/client-plans"), method: "GET", bearerToken: bearerToken)
    }

    private func send<T: Decodable>(url: URL, method: String, bearerToken: String, body: Data? = nil) async throws -> T {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        return try decoder.decode(T.self, from: data)
    }

    private func validate(response: URLResponse, data: Data? = nil) throws {
        guard let httpResponse = response as? HTTPURLResponse else {
            throw NativeBootstrapClientError.invalidResponse
        }

        switch httpResponse.statusCode {
        case 200 ..< 300:
            return
        case 401:
            throw NativeBootstrapClientError.unauthorized
        default:
            if
                let data,
                let payload = try? decoder.decode(ErrorPayload.self, from: data),
                let message = payload.error,
                !message.isEmpty
            {
                throw NativeBootstrapClientError.message(message)
            }
            throw NativeBootstrapClientError.serverError(httpResponse.statusCode)
        }
    }

    private struct ErrorPayload: Decodable {
        let error: String?
    }
}
