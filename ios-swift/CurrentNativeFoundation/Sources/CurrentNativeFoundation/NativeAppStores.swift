#if canImport(SwiftUI)
import Foundation
import SwiftUI

@MainActor
public final class StudioAppConfigStore: ObservableObject {
    @Published public private(set) var publicBootstrap: StudioAppBootstrap?
    @Published public private(set) var authenticatedBootstrap: AuthenticatedStudioBootstrap?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeBootstrapClientProtocol
    public let baseURL: URL

    public init(
        baseURL: URL,
        client: NativeBootstrapClientProtocol = NativeBootstrapClient()
    ) {
        self.baseURL = baseURL
        self.client = client
    }

    public var theme: StudioTheme {
        let branding = authenticatedBootstrap?.brandingFoundation.branding ?? publicBootstrap?.brandingFoundation.branding

        return StudioTheme(
            primaryColorHex: branding?.primaryColor ?? StudioTheme.currentDefault.primaryColorHex,
            primaryStrongHex: branding?.primaryStrong ?? StudioTheme.currentDefault.primaryStrongHex,
            accentSoftHex: branding?.accentSoft ?? StudioTheme.currentDefault.accentSoftHex,
            canvasColorHex: branding?.canvasColor ?? StudioTheme.currentDefault.canvasColorHex,
            surfaceColorHex: branding?.surfaceColor ?? StudioTheme.currentDefault.surfaceColorHex,
            subtleColorHex: branding?.subtleColor ?? StudioTheme.currentDefault.subtleColorHex,
            textPrimaryHex: branding?.textPrimary ?? StudioTheme.currentDefault.textPrimaryHex,
            textMutedHex: branding?.textMuted ?? StudioTheme.currentDefault.textMutedHex,
            logoURL: URL(string: branding?.logoUrl ?? ""),
            logoInverseURL: URL(string: branding?.logoInverseUrl ?? ""),
            logoScale: branding?.logoScale ?? StudioTheme.currentDefault.logoScale
        )
    }

    public var typography: StudioTypography {
        let typography = authenticatedBootstrap?.brandingFoundation.typography ?? publicBootstrap?.brandingFoundation.typography
        return StudioTypography(
            displayFontKey: typography?.displayFontKey ?? StudioTypography.currentDefault.displayFontKey,
            bodyFontKey: typography?.bodyFontKey ?? StudioTypography.currentDefault.bodyFontKey,
            displayFontFamily: typography?.displayFontFamily,
            bodyFontFamily: typography?.bodyFontFamily,
            displayFontSourceURL: URL(string: typography?.displayFontSourceUrl ?? ""),
            bodyFontSourceURL: URL(string: typography?.bodyFontSourceUrl ?? "")
        )
    }

    public var features: FeatureAvailability {
        authenticatedBootstrap?.features ?? publicBootstrap?.features ?? FeatureAvailability(
            invoicesEnabled: true,
            employeesEnabled: false,
            timeOffEnabled: true,
            marketingEnabled: true,
            vaultEnabled: true,
            storeEnabled: false,
            leaderboardsEnabled: true
        )
    }

    public func loadPublicConfig(subdomain: String) async {
        isLoading = true
        errorMessage = nil
        do {
            publicBootstrap = try await client.fetchPublicAppConfig(baseURL: baseURL, subdomain: subdomain)
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        isLoading = false
    }

    public func loadAuthenticatedConfig(token: String) async {
        isLoading = true
        errorMessage = nil
        do {
            authenticatedBootstrap = try await client.fetchAuthenticatedBootstrap(baseURL: baseURL, bearerToken: token)
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        isLoading = false
    }

    public func resetSession() {
        authenticatedBootstrap = nil
    }

    public func clearPublicConfig() {
        publicBootstrap = nil
    }
}

@MainActor
public final class SessionStore: ObservableObject {
    @Published public private(set) var role: AppRole?
    @Published public private(set) var token: String?
    @Published public private(set) var user: MobileSessionUser?
    @Published public private(set) var studioSubdomain: String?
    @Published public private(set) var recentSubdomains: [String]

    private let defaults: UserDefaults
    private let tokenKey = "CurrentNative.session.token"
    private let subdomainKey = "CurrentNative.session.subdomain"
    private let recentSubdomainsKey = "CurrentNative.session.recentSubdomains"

    public init(role: AppRole? = nil, token: String? = nil, user: MobileSessionUser? = nil, studioSubdomain: String? = nil, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        self.recentSubdomains = defaults.stringArray(forKey: recentSubdomainsKey) ?? []
        if let token {
            self.role = role
            self.token = token
            self.user = user
            self.studioSubdomain = studioSubdomain
            if let currentSubdomain = studioSubdomain, !currentSubdomain.isEmpty {
                rememberSubdomain(currentSubdomain)
            }
        } else {
            let storedToken = defaults.string(forKey: tokenKey)
            let storedSubdomain = defaults.string(forKey: subdomainKey)
            self.token = storedToken
            self.studioSubdomain = studioSubdomain ?? storedSubdomain
            self.role = role
            self.user = user
            if let currentSubdomain = self.studioSubdomain, !currentSubdomain.isEmpty {
                rememberSubdomain(currentSubdomain)
            }
        }
    }

    public func startSession(user: MobileSessionUser, token: String) {
        self.role = user.role
        self.token = token
        self.user = user
        self.studioSubdomain = user.studio.subdomain
        defaults.set(token, forKey: tokenKey)
        defaults.set(user.studio.subdomain, forKey: subdomainKey)
        rememberSubdomain(user.studio.subdomain)
    }

    public func updateUser(_ user: MobileSessionUser) {
        self.user = user
        self.role = user.role
        self.studioSubdomain = user.studio.subdomain
        defaults.set(user.studio.subdomain, forKey: subdomainKey)
        rememberSubdomain(user.studio.subdomain)
    }

    public func endSession() {
        role = nil
        token = nil
        user = nil
        defaults.removeObject(forKey: tokenKey)
    }

    public func resetToStudioChooser() {
        endSession()
        clearStudioSubdomain()
    }

    public func setStudioSubdomain(_ subdomain: String) {
        let normalized = subdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        studioSubdomain = normalized
        defaults.set(normalized, forKey: subdomainKey)
        if !normalized.isEmpty {
            rememberSubdomain(normalized)
        }
    }

    public func clearStudioSubdomain() {
        studioSubdomain = nil
        defaults.removeObject(forKey: subdomainKey)
    }

    public func removeRecentSubdomain(_ subdomain: String) {
        recentSubdomains.removeAll { $0.caseInsensitiveCompare(subdomain) == .orderedSame }
        defaults.set(recentSubdomains, forKey: recentSubdomainsKey)
    }

    private func rememberSubdomain(_ subdomain: String) {
        let normalized = subdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return }
        recentSubdomains.removeAll { $0.caseInsensitiveCompare(normalized) == .orderedSame }
        recentSubdomains.insert(normalized, at: 0)
        if recentSubdomains.count > 5 {
            recentSubdomains = Array(recentSubdomains.prefix(5))
        }
        defaults.set(recentSubdomains, forKey: recentSubdomainsKey)
    }
}

public struct NativeAppHostView: View {
    @StateObject private var configStore: StudioAppConfigStore
    @StateObject private var sessionStore: SessionStore
    @State private var studioSubdomain: String
    @State private var isAuthenticating = false
    @State private var authErrorMessage: String?
    private let authClient: NativeBootstrapClientProtocol

    public init(
        baseURL: URL,
        studioSubdomain: String,
        sessionRole: AppRole? = nil,
        token: String? = nil,
        client: NativeBootstrapClientProtocol = NativeBootstrapClient()
    ) {
        _configStore = StateObject(wrappedValue: StudioAppConfigStore(baseURL: baseURL, client: client))
        _sessionStore = StateObject(wrappedValue: SessionStore(role: sessionRole, token: token))
        _studioSubdomain = State(initialValue: studioSubdomain)
        self.authClient = client
    }

    public var body: some View {
        Group {
            if let role = sessionStore.role {
                SwiftUIAppShell(
                    role: role,
                    theme: configStore.theme,
                    typography: configStore.typography,
                    context: sessionStore.token.map { NativeAuthenticatedContext(baseURL: configStore.baseURL, token: $0) },
                    features: configStore.features,
                    sessionUser: sessionStore.user,
                    appMetadata: configStore.authenticatedBootstrap?.brandingFoundation.app ?? configStore.publicBootstrap?.brandingFoundation.app,
                    appLinks: configStore.authenticatedBootstrap?.links ?? configStore.publicBootstrap?.links,
                    onSignOut: {
                        configStore.resetSession()
                        sessionStore.endSession()
                    },
                    onSwitchStudio: {
                        configStore.resetSession()
                        configStore.clearPublicConfig()
                        sessionStore.resetToStudioChooser()
                        studioSubdomain = ""
                        authErrorMessage = nil
                    }
                )
                    .task(id: sessionStore.token) {
                        if let token = sessionStore.token {
                            await configStore.loadAuthenticatedConfig(token: token)
                        }
                    }
            } else {
                if configStore.publicBootstrap != nil {
                    NativeLoginView(
                        subdomain: $studioSubdomain,
                        studioName: configStore.publicBootstrap?.studio.name,
                        appDisplayName: configStore.publicBootstrap?.brandingFoundation.app.appDisplayName,
                        logoURL: configStore.theme.logoURL,
                        theme: configStore.theme,
                        typography: configStore.typography,
                        isLoading: isAuthenticating,
                        errorMessage: authErrorMessage,
                        onBack: {
                            configStore.clearPublicConfig()
                            authErrorMessage = nil
                        },
                        onSignIn: { email, password in
                            await signIn(email: email, password: password)
                        }
                    )
                } else {
                    NativePreloginBootstrapView(
                        subdomain: $studioSubdomain,
                        store: configStore,
                        recentSubdomains: sessionStore.recentSubdomains,
                        onPickRecent: { picked in
                            sessionStore.setStudioSubdomain(picked)
                            studioSubdomain = picked
                            authErrorMessage = nil
                        },
                        onRemoveRecent: { picked in
                            sessionStore.removeRecentSubdomain(picked)
                        },
                        onSelectSubdomain: {
                            sessionStore.setStudioSubdomain(studioSubdomain)
                        }
                    )
                }
            }
        }
        .background(Color(studioHex: configStore.theme.canvasColorHex).ignoresSafeArea())
        .task {
            if sessionStore.token != nil {
                if let storedSubdomain = sessionStore.studioSubdomain, !storedSubdomain.isEmpty {
                    studioSubdomain = storedSubdomain
                }
                await restoreSessionIfPossible()
            } else if configStore.publicBootstrap == nil {
                let candidate = (sessionStore.studioSubdomain?.isEmpty == false ? sessionStore.studioSubdomain : studioSubdomain)?
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if let candidate, !candidate.isEmpty {
                    studioSubdomain = candidate
                    await configStore.loadPublicConfig(subdomain: candidate)
                }
            }
        }
    }

    private func restoreSessionIfPossible() async {
        guard let token = sessionStore.token else { return }
        do {
            let user = try await authClient.fetchCurrentSession(baseURL: configStore.baseURL, bearerToken: token)
            sessionStore.updateUser(user)
            await configStore.loadAuthenticatedConfig(token: token)
        } catch {
            sessionStore.endSession()
            authErrorMessage = nil
        }
    }

    private func signIn(email: String, password: String) async {
        isAuthenticating = true
        authErrorMessage = nil
        do {
            let response = try await authClient.login(
                baseURL: configStore.baseURL,
                email: email,
                password: password,
                studioSubdomain: studioSubdomain
            )
            sessionStore.startSession(user: response.user, token: response.token)
            await configStore.loadAuthenticatedConfig(token: response.token)
        } catch {
            authErrorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        isAuthenticating = false
    }
}

struct NativePreloginBootstrapView: View {
    @Binding var subdomain: String
    @ObservedObject var store: StudioAppConfigStore
    let recentSubdomains: [String]
    let onPickRecent: (String) -> Void
    let onRemoveRecent: (String) -> Void
    let onSelectSubdomain: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            NativeBrandMark(
                displayName: store.publicBootstrap?.brandingFoundation.app.appDisplayName ?? "CURRENT",
                logoURL: store.theme.logoURL,
                theme: store.theme,
                typography: store.typography
            )

            VStack(alignment: .leading, spacing: 12) {
                Text("Studio subdomain")
                    .font(NativeTypographyResolver.font(for: .detail, typography: store.typography))
                    .foregroundStyle(Color(studioHex: store.theme.textMutedHex))

                TextField("coastal-motion", text: $subdomain)
                    .modifier(NativeSubdomainFieldBehavior())
                    .padding(14)
                    .background(Color(studioHex: store.theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(Color(studioHex: store.theme.subtleColorHex), lineWidth: 1)
                    )

                Button {
                    Task {
                        onSelectSubdomain()
                        await store.loadPublicConfig(subdomain: subdomain)
                    }
                } label: {
                    Text(store.isLoading ? "Loading..." : "Load studio")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color(studioHex: store.theme.primaryColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
                .buttonStyle(.plain)

                if let studio = store.publicBootstrap?.studio {
                    Text("Loaded \(studio.name)")
                        .font(NativeTypographyResolver.font(for: .detail, typography: store.typography))
                        .foregroundStyle(Color(studioHex: store.theme.primaryColorHex))
                }

                if let errorMessage = store.errorMessage {
                    Text(errorMessage)
                        .font(NativeTypographyResolver.font(for: .detail, typography: store.typography))
                        .foregroundStyle(.red)
                }

                if !recentSubdomains.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Recent studios")
                            .font(NativeTypographyResolver.font(for: .detail, typography: store.typography))
                            .foregroundStyle(Color(studioHex: store.theme.textMutedHex))

                        ForEach(recentSubdomains, id: \.self) { recent in
                            HStack(spacing: 10) {
                                Button {
                                    onPickRecent(recent)
                                    Task {
                                        await store.loadPublicConfig(subdomain: recent)
                                    }
                                } label: {
                                    HStack {
                                        Text(recent)
                                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: store.typography))
                                            .foregroundStyle(Color(studioHex: store.theme.textPrimaryHex))
                                        Spacer()
                                        Image(systemName: "arrow.up.right")
                                            .foregroundStyle(Color(studioHex: store.theme.textMutedHex))
                                    }
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 12)
                                    .background(Color(studioHex: store.theme.canvasColorHex).opacity(0.6))
                                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                }
                                .buttonStyle(.plain)

                                Button {
                                    onRemoveRecent(recent)
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(Color(studioHex: store.theme.textMutedHex))
                                        .frame(width: 34, height: 34)
                                        .background(Color(studioHex: store.theme.canvasColorHex).opacity(0.6))
                                        .clipShape(Circle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(.top, 4)
                }
            }
            .padding(20)
            .background(Color(studioHex: store.theme.surfaceColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 28, style: .continuous)
                    .stroke(Color(studioHex: store.theme.subtleColorHex), lineWidth: 1)
            )
            .padding(.horizontal, 20)
        }
    }
}

struct NativeLoginView: View {
    @Binding var subdomain: String
    let studioName: String?
    let appDisplayName: String?
    let logoURL: URL?
    let theme: StudioTheme
    let typography: StudioTypography
    let isLoading: Bool
    let errorMessage: String?
    let onBack: () -> Void
    let onSignIn: (_ email: String, _ password: String) async -> Void

    @State private var email = ""
    @State private var password = ""

    var body: some View {
        VStack(spacing: 20) {
            NativeBrandMark(
                displayName: appDisplayName ?? studioName ?? "CURRENT",
                logoURL: logoURL,
                theme: theme,
                typography: typography
            )
            .padding(.horizontal, 20)
            .padding(.top, 8)

            HStack {
                Button(action: onBack) {
                    Label("Back", systemImage: "chevron.left")
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                }
                .buttonStyle(.plain)
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

                Spacer()

                Text(studioName ?? subdomain)
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
            .padding(.horizontal, 20)

            VStack(alignment: .leading, spacing: 12) {
                Text("Sign in")
                    .font(NativeTypographyResolver.font(for: .heroTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                Text("Use the same login you already use on the web app.")
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 20)

            VStack(spacing: 12) {
                TextField("Email", text: $email)
                    .modifier(NativeEmailFieldBehavior())
                    .padding(14)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )

                SecureField("Password", text: $password)
                    .padding(14)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )

                Button {
                    Task {
                        await onSignIn(email.trimmingCharacters(in: .whitespacesAndNewlines), password)
                    }
                } label: {
                    Text(isLoading ? "Signing in..." : "Continue")
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color(studioHex: theme.primaryColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
                .buttonStyle(.plain)
                .disabled(isLoading || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || password.isEmpty)
                .opacity(isLoading || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || password.isEmpty ? 0.6 : 1)

                if let errorMessage, !errorMessage.isEmpty {
                    Text(errorMessage)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(.red)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(20)
            .background(Color(studioHex: theme.surfaceColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 28, style: .continuous)
                    .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
            )
            .padding(.horizontal, 20)

            Spacer(minLength: 0)
        }
        .padding(.top, 20)
    }
}

private struct NativeBrandMark: View {
    let displayName: String
    let logoURL: URL?
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(spacing: 12) {
            if let logoURL {
                AsyncImage(url: logoURL) { phase in
                    switch phase {
                    case .success(let image):
                        image
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: 150, maxHeight: 64)
                    default:
                        Text(displayName)
                            .font(NativeTypographyResolver.font(for: .heroTitle, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    }
                }
            } else {
                Text(displayName)
                    .font(NativeTypographyResolver.font(for: .heroTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            }
        }
        .frame(maxWidth: .infinity)
    }
}

private struct NativeEmailFieldBehavior: ViewModifier {
    func body(content: Content) -> some View {
#if os(iOS)
        content
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .keyboardType(.emailAddress)
#else
        content
#endif
    }
}

private struct NativeSubdomainFieldBehavior: ViewModifier {
    func body(content: Content) -> some View {
#if os(iOS)
        content
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .keyboardType(.URL)
            .textContentType(.URL)
            .submitLabel(.go)
#else
        content
#endif
    }
}

#Preview("Pre-login bootstrap") {
    NativeAppHostView(
        baseURL: URL(string: "https://www.thecurrent.app")!,
        studioSubdomain: "current-demo-admin"
    )
}

#Preview("Owner host") {
    NativeAppHostView(
        baseURL: URL(string: "https://www.thecurrent.app")!,
        studioSubdomain: "current-demo-admin",
        sessionRole: .owner,
        token: "preview-token"
    )
}
#endif
