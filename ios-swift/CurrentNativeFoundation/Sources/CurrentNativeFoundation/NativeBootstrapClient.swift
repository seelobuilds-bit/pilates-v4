import Foundation

public struct AuthenticatedStudioBootstrap: Decodable, Equatable, Sendable {
    public let role: AppRole
    public let studio: StudioIdentity
    public let brandingFoundation: BrandingFoundation
    public let features: FeatureAvailability
    public let links: AppLinks
    public let metrics: [String: Int]?

    public init(
        role: AppRole,
        studio: StudioIdentity,
        brandingFoundation: BrandingFoundation,
        features: FeatureAvailability,
        links: AppLinks,
        metrics: [String: Int]? = nil
    ) {
        self.role = role
        self.studio = studio
        self.brandingFoundation = brandingFoundation
        self.features = features
        self.links = links
        self.metrics = metrics
    }
}

public enum NativeBootstrapClientError: Error, LocalizedError {
    case invalidBaseURL
    case invalidResponse
    case unauthorized
    case serverError(Int)
    case message(String)

    public var errorDescription: String? {
        switch self {
        case .invalidBaseURL:
            return "Invalid base URL."
        case .invalidResponse:
            return "Invalid server response."
        case .unauthorized:
            return "Unauthorized."
        case .serverError(let statusCode):
            return "Server returned status \(statusCode)."
        case .message(let message):
            return message
        }
    }
}

public struct NativeRegistrationRequest: Equatable, Sendable {
    public let firstName: String
    public let lastName: String
    public let email: String
    public let phone: String
    public let password: String
    public let marketingEmailOptIn: Bool
    public let marketingSmsOptIn: Bool

    public init(
        firstName: String,
        lastName: String,
        email: String,
        phone: String,
        password: String,
        marketingEmailOptIn: Bool,
        marketingSmsOptIn: Bool
    ) {
        self.firstName = firstName
        self.lastName = lastName
        self.email = email
        self.phone = phone
        self.password = password
        self.marketingEmailOptIn = marketingEmailOptIn
        self.marketingSmsOptIn = marketingSmsOptIn
    }
}

public protocol NativeBootstrapClientProtocol: Sendable {
    func fetchPublicAppConfig(baseURL: URL, subdomain: String) async throws -> StudioAppBootstrap
    func fetchAuthenticatedBootstrap(baseURL: URL, bearerToken: String) async throws -> AuthenticatedStudioBootstrap
    func login(baseURL: URL, email: String, password: String, studioSubdomain: String) async throws -> NativeLoginResponse
    func register(baseURL: URL, request: NativeRegistrationRequest, studioSubdomain: String) async throws -> NativeLoginResponse
    func requestPasswordReset(baseURL: URL, email: String, studioSubdomain: String) async throws
    func fetchCurrentSession(baseURL: URL, bearerToken: String) async throws -> MobileSessionUser
    func fetchMemberAppSettings(baseURL: URL, bearerToken: String) async throws -> NativeMemberAppEnvelope
}

public extension NativeBootstrapClientProtocol {
    /// Test doubles and older clients: the new member look stays off.
    func fetchMemberAppSettings(baseURL: URL, bearerToken: String) async throws -> NativeMemberAppEnvelope { .empty }
}

public struct NativeBootstrapClient: NativeBootstrapClientProtocol, Sendable {
    private let session: URLSession
    private let decoder: JSONDecoder

    public init(session: URLSession = .shared, decoder: JSONDecoder = JSONDecoder()) {
        self.session = session
        self.decoder = decoder
    }

    public func fetchPublicAppConfig(baseURL: URL, subdomain: String) async throws -> StudioAppBootstrap {
        let path = "/api/public/studios/\(subdomain.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? subdomain)/app-config"
        let requestURL = baseURL.appending(path: path)
        var request = URLRequest(url: requestURL)
        request.httpMethod = "GET"

        let (data, response) = try await session.data(for: request)
        try validate(response: response)
        return try decoder.decode(StudioAppBootstrap.self, from: data)
    }

    public func fetchAuthenticatedBootstrap(baseURL: URL, bearerToken: String) async throws -> AuthenticatedStudioBootstrap {
        let requestURL = baseURL.appending(path: "/api/mobile/bootstrap")
        var request = URLRequest(url: requestURL)
        request.httpMethod = "GET"
        request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        return try decoder.decode(AuthenticatedStudioBootstrap.self, from: data)
    }

    public func fetchMemberAppSettings(baseURL: URL, bearerToken: String) async throws -> NativeMemberAppEnvelope {
        let requestURL = baseURL.appending(path: "/api/mobile/bootstrap")
        var request = URLRequest(url: requestURL)
        request.httpMethod = "GET"
        request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        var envelope = try decoder.decode(NativeMemberAppEnvelope.self, from: data)
        envelope.rawData = data
        return envelope
    }

    public func login(baseURL: URL, email: String, password: String, studioSubdomain: String) async throws -> NativeLoginResponse {
        let requestURL = baseURL.appending(path: "/api/mobile/auth/login")
        var request = URLRequest(url: requestURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(LoginPayload(email: email, password: password, studioSubdomain: studioSubdomain))

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        return try decoder.decode(NativeLoginResponse.self, from: data)
    }

    public func register(
        baseURL: URL,
        request registration: NativeRegistrationRequest,
        studioSubdomain: String
    ) async throws -> NativeLoginResponse {
        let requestURL = baseURL.appending(path: "/api/mobile/auth/register")
        var request = URLRequest(url: requestURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(
            RegistrationPayload(
                studioSubdomain: studioSubdomain,
                firstName: registration.firstName,
                lastName: registration.lastName,
                email: registration.email,
                phone: registration.phone,
                password: registration.password,
                marketingEmailOptIn: registration.marketingEmailOptIn,
                marketingSmsOptIn: registration.marketingSmsOptIn
            )
        )

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        return try decoder.decode(NativeLoginResponse.self, from: data)
    }

    /// Members only: the same reset email the studio website sends. A success reply never says whether the email has an account.
    public func requestPasswordReset(baseURL: URL, email: String, studioSubdomain: String) async throws {
        let subdomain = studioSubdomain.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? studioSubdomain
        let requestURL = baseURL.appending(path: "/api/booking/\(subdomain)/forgot-password")
        var request = URLRequest(url: requestURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(PasswordResetPayload(email: email))

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
    }

    public func fetchCurrentSession(baseURL: URL, bearerToken: String) async throws -> MobileSessionUser {
        let requestURL = baseURL.appending(path: "/api/mobile/auth/me")
        var request = URLRequest(url: requestURL)
        request.httpMethod = "GET"
        request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        return try decoder.decode(MobileSessionUser.self, from: data)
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
}

private extension NativeBootstrapClient {
    struct LoginPayload: Encodable {
        let email: String
        let password: String
        let studioSubdomain: String
    }

    struct PasswordResetPayload: Encodable {
        let email: String
    }

    struct RegistrationPayload: Encodable {
        let studioSubdomain: String
        let firstName: String
        let lastName: String
        let email: String
        let phone: String
        let password: String
        let marketingEmailOptIn: Bool
        let marketingSmsOptIn: Bool
    }

    struct ErrorPayload: Decodable {
        let error: String?
    }
}
