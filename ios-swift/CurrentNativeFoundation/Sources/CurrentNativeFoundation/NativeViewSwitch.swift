import Foundation

// "View as" for studio owners: look at the teacher or member side without signing out.
// The server hands back a short-lived teacher or member login (see src/lib/mobile-view-as.ts);
// the owner's own login stays on the device and is never replaced.

public enum NativeViewSwitchError: Error, LocalizedError, Equatable {
    /// The owner has no account of that kind we can open for them; ask them to sign in to one.
    case needsSignIn(String)
    case message(String)

    public var errorDescription: String? {
        switch self {
        case .needsSignIn(let message), .message(let message):
            return message
        }
    }
}

public struct NativeViewSwitchState: Sendable {
    /// The side of the app on screen now.
    public let currentView: AppRole
    /// The name of the account being shown while the owner looks at another side.
    public let viewingName: String?
    public let isSwitching: Bool
    public let switchTo: @MainActor @Sendable (AppRole) -> Void

    public init(currentView: AppRole, viewingName: String?, isSwitching: Bool, switchTo: @escaping @MainActor @Sendable (AppRole) -> Void) {
        self.currentView = currentView
        self.viewingName = viewingName
        self.isSwitching = isSwitching
        self.switchTo = switchTo
    }

    public var isViewingAs: Bool { currentView != .owner }
}

public enum NativeViewSwitchCopy {
    public static func label(for view: AppRole) -> String {
        switch view {
        case .owner: return "Owner"
        case .teacher: return "Teacher"
        case .client: return "Member"
        }
    }

    public static func signInTitle(for view: AppRole) -> String {
        view == .teacher ? "Sign in to a teacher login" : "Sign in to a member account"
    }

    public static func signInSummary(for view: AppRole) -> String {
        switch view {
        case .teacher:
            return "Use a teacher login at your studio. You'll see exactly what that teacher sees. Your owner login stays signed in."
        default:
            return "Use the member account you show people the app with. Anything you book or buy in this view is real and goes on that member's account. Your owner login stays signed in."
        }
    }
}

public protocol NativeViewSwitchClientProtocol: Sendable {
    func requestView(baseURL: URL, ownerToken: String, view: AppRole, email: String?, password: String?) async throws -> NativeLoginResponse
}

public struct NativeViewSwitchClient: NativeViewSwitchClientProtocol, Sendable {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func requestView(baseURL: URL, ownerToken: String, view: AppRole, email: String?, password: String?) async throws -> NativeLoginResponse {
        var request = URLRequest(url: baseURL.appending(path: "/api/mobile/auth/view-as"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(ownerToken)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONEncoder().encode(Payload(view: view.rawValue, email: email, password: password))

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw NativeViewSwitchError.message("We couldn't switch view. Please try again.")
        }
        if (200 ..< 300).contains(http.statusCode) {
            return try JSONDecoder().decode(NativeLoginResponse.self, from: data)
        }

        let failure = try? JSONDecoder().decode(Failure.self, from: data)
        let message = failure?.error?.isEmpty == false ? failure!.error! : "We couldn't switch view. Please try again."
        if failure?.code == "NO_LINKED_ACCOUNT" {
            throw NativeViewSwitchError.needsSignIn(message)
        }
        throw NativeViewSwitchError.message(message)
    }

    private struct Payload: Encodable {
        let view: String
        let email: String?
        let password: String?
    }

    private struct Failure: Decodable {
        let error: String?
        let code: String?
    }
}

/// Short-lived logins already opened this app session, so switching back and forth is instant.
public struct NativeViewSessionCache: Sendable {
    private var entries: [AppRole: (response: NativeLoginResponse, expiresAt: Date)] = [:]

    public init() {}

    public func session(for view: AppRole, now: Date = Date()) -> NativeLoginResponse? {
        guard let entry = entries[view], entry.expiresAt.timeIntervalSince(now) > 120 else { return nil }
        return entry.response
    }

    public mutating func store(_ response: NativeLoginResponse, for view: AppRole, now: Date = Date()) {
        entries[view] = (response, now.addingTimeInterval(TimeInterval(response.expiresIn)))
    }

    public mutating func removeAll() {
        entries.removeAll()
    }
}
