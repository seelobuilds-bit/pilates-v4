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

public protocol NativeBootstrapClientProtocol: Sendable {
    func fetchPublicAppConfig(baseURL: URL, subdomain: String) async throws -> StudioAppBootstrap
    func fetchAuthenticatedBootstrap(baseURL: URL, bearerToken: String) async throws -> AuthenticatedStudioBootstrap
    func login(baseURL: URL, email: String, password: String, studioSubdomain: String) async throws -> NativeLoginResponse
    func requestPasswordReset(baseURL: URL, email: String, studioSubdomain: String) async throws -> NativePasswordResetResponse
    func fetchCurrentSession(baseURL: URL, bearerToken: String) async throws -> MobileSessionUser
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

    public func requestPasswordReset(baseURL: URL, email: String, studioSubdomain: String) async throws -> NativePasswordResetResponse {
        let requestURL = baseURL.appending(path: "/api/mobile/auth/forgot-password")
        let body = try JSONEncoder().encode(PasswordResetPayload(email: email, studioSubdomain: studioSubdomain))
        var request = URLRequest(url: requestURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body

        let (data, response) = try await session.data(for: request)
        if let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 404 {
            return try await requestPasswordResetThroughExistingWebRoutes(
                baseURL: baseURL,
                email: email,
                studioSubdomain: studioSubdomain
            )
        }
        try validate(response: response, data: data)
        return try decoder.decode(NativePasswordResetResponse.self, from: data)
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

    private func requestPasswordResetThroughExistingWebRoutes(baseURL: URL, email: String, studioSubdomain: String) async throws -> NativePasswordResetResponse {
        let clientPath = "/api/booking/\(studioSubdomain.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? studioSubdomain)/forgot-password"
        let payload = try JSONEncoder().encode(EmailOnlyPayload(email: email))
        var clientRequest = URLRequest(url: baseURL.appending(path: clientPath))
        clientRequest.httpMethod = "POST"
        clientRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        clientRequest.httpBody = payload

        let (_, clientResponse) = try await session.data(for: clientRequest)
        if let httpResponse = clientResponse as? HTTPURLResponse, (200 ..< 300).contains(httpResponse.statusCode) {
            return NativePasswordResetResponse(message: "If an account exists, you will receive a reset link.")
        }

        var platformRequest = URLRequest(url: baseURL.appending(path: "/api/auth/forgot-password"))
        platformRequest.httpMethod = "POST"
        platformRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        platformRequest.httpBody = payload
        let (platformData, platformResponse) = try await session.data(for: platformRequest)
        try validate(response: platformResponse, data: platformData)
        return NativePasswordResetResponse(message: "If an account exists, you will receive a reset link.")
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
        let studioSubdomain: String
    }

    struct EmailOnlyPayload: Encodable {
        let email: String
    }

    struct ErrorPayload: Decodable {
        let error: String?
    }
}
