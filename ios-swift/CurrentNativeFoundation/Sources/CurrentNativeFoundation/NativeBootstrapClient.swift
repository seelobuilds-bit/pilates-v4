import Foundation

public struct AuthenticatedStudioBootstrap: Codable, Equatable, Sendable {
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
        }
    }
}

public protocol NativeBootstrapClientProtocol: Sendable {
    func fetchPublicAppConfig(baseURL: URL, subdomain: String) async throws -> StudioAppBootstrap
    func fetchAuthenticatedBootstrap(baseURL: URL, bearerToken: String) async throws -> AuthenticatedStudioBootstrap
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
        try validate(response: response)
        return try decoder.decode(AuthenticatedStudioBootstrap.self, from: data)
    }

    private func validate(response: URLResponse) throws {
        guard let httpResponse = response as? HTTPURLResponse else {
            throw NativeBootstrapClientError.invalidResponse
        }

        switch httpResponse.statusCode {
        case 200 ..< 300:
            return
        case 401:
            throw NativeBootstrapClientError.unauthorized
        default:
            throw NativeBootstrapClientError.serverError(httpResponse.statusCode)
        }
    }
}
