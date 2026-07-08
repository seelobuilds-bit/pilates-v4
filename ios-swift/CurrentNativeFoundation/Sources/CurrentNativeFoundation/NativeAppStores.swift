#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(StripePaymentSheet)
import StripePaymentSheet
#endif

@MainActor
public final class StudioAppConfigStore: ObservableObject {
    @Published public private(set) var publicBootstrap: StudioAppBootstrap?
    @Published public private(set) var authenticatedBootstrap: AuthenticatedStudioBootstrap?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeBootstrapClientProtocol
    private let fallbackTheme: StudioTheme
    public let baseURL: URL

    public init(
        baseURL: URL,
        client: NativeBootstrapClientProtocol = NativeBootstrapClient(),
        fallbackTheme: StudioTheme = .currentDefault
    ) {
        self.baseURL = baseURL
        self.client = client
        self.fallbackTheme = fallbackTheme
    }

    public var theme: StudioTheme {
        let branding = authenticatedBootstrap?.brandingFoundation.branding ?? publicBootstrap?.brandingFoundation.branding

        return StudioTheme(
            primaryColorHex: branding?.primaryColor ?? fallbackTheme.primaryColorHex,
            primaryStrongHex: branding?.primaryStrong ?? fallbackTheme.primaryStrongHex,
            accentSoftHex: branding?.accentSoft ?? fallbackTheme.accentSoftHex,
            canvasColorHex: branding?.canvasColor ?? fallbackTheme.canvasColorHex,
            surfaceColorHex: branding?.surfaceColor ?? fallbackTheme.surfaceColorHex,
            subtleColorHex: branding?.subtleColor ?? fallbackTheme.subtleColorHex,
            textPrimaryHex: branding?.textPrimary ?? fallbackTheme.textPrimaryHex,
            textMutedHex: branding?.textMuted ?? fallbackTheme.textMutedHex,
            logoURL: URL(string: branding?.logoUrl ?? ""),
            logoInverseURL: URL(string: branding?.logoInverseUrl ?? ""),
            logoScale: branding?.logoScale ?? fallbackTheme.logoScale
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
            inboxEnabled: true,
            reportsEnabled: true,
            classFlowsEnabled: true,
            communityEnabled: true,
            vaultEnabled: true,
            storeEnabled: false,
            leaderboardsEnabled: true,
            socialEnabled: true,
            formsEnabled: true,
            teacherInboxEnabled: true,
            teacherReportsEnabled: true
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
    @State private var isRequestingPasswordReset = false
    @State private var authErrorMessage: String?
    @State private var authStatusMessage: String?
    private let authClient: NativeBootstrapClientProtocol
    private let lockedStudioAppDisplayName: String?
    private let lockedStudioSubdomain: String?

    public init(
        baseURL: URL,
        studioSubdomain: String,
        sessionRole: AppRole? = nil,
        token: String? = nil,
        client: NativeBootstrapClientProtocol = NativeBootstrapClient(),
        lockedStudioAppDisplayName: String? = nil,
        lockedStudioTheme: StudioTheme? = nil
    ) {
        let normalizedSubdomain = studioSubdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let normalizedLockedDisplayName = lockedStudioAppDisplayName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let lockedDisplayName = normalizedLockedDisplayName?.isEmpty == false ? normalizedLockedDisplayName : nil
        let lockedSubdomain = lockedDisplayName != nil ? normalizedSubdomain : nil
        _configStore = StateObject(wrappedValue: StudioAppConfigStore(baseURL: baseURL, client: client, fallbackTheme: lockedStudioTheme ?? .currentDefault))
        _sessionStore = StateObject(wrappedValue: SessionStore(role: sessionRole, token: token, studioSubdomain: lockedSubdomain))
        _studioSubdomain = State(initialValue: lockedSubdomain ?? normalizedSubdomain)
        self.authClient = client
        self.lockedStudioAppDisplayName = lockedDisplayName
        self.lockedStudioSubdomain = lockedSubdomain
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
                        isRequestingPasswordReset: isRequestingPasswordReset,
                        errorMessage: authErrorMessage,
                        statusMessage: authStatusMessage,
                        onBack: lockedStudioAppDisplayName == nil ? {
                            configStore.clearPublicConfig()
                            authErrorMessage = nil
                            authStatusMessage = nil
                        } : nil,
                        onSignIn: { email, password in
                            await signIn(email: email, password: password)
                        },
                        onForgotPassword: { email in
                            await requestPasswordReset(email: email)
                        }
                    )
                } else if lockedStudioAppDisplayName != nil {
                    NativeLockedStudioLoadingView(
                        displayName: lockedStudioAppDisplayName ?? studioSubdomain,
                        logoURL: configStore.theme.logoURL,
                        theme: configStore.theme,
                        typography: configStore.typography,
                        isLoading: configStore.isLoading,
                        errorMessage: configStore.errorMessage,
                        onRetry: {
                            await configStore.loadPublicConfig(subdomain: lockedStudioSubdomain ?? studioSubdomain)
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
        .onOpenURL { url in
#if canImport(StripePaymentSheet)
            StripeAPI.handleURLCallback(with: url)
#else
            _ = url
#endif
        }
        .task {
            if let lockedStudioSubdomain {
                studioSubdomain = lockedStudioSubdomain
                if sessionStore.studioSubdomain != lockedStudioSubdomain {
                    sessionStore.setStudioSubdomain(lockedStudioSubdomain)
                }
            }

            if sessionStore.token != nil {
                if lockedStudioSubdomain == nil, let storedSubdomain = sessionStore.studioSubdomain, !storedSubdomain.isEmpty {
                    studioSubdomain = storedSubdomain
                }
                await restoreSessionIfPossible()
            } else if configStore.publicBootstrap == nil {
                let candidate = (lockedStudioSubdomain ?? (sessionStore.studioSubdomain?.isEmpty == false ? sessionStore.studioSubdomain : studioSubdomain))?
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
            if let lockedStudioSubdomain, user.studio.subdomain != lockedStudioSubdomain {
                sessionStore.endSession()
                sessionStore.setStudioSubdomain(lockedStudioSubdomain)
                await configStore.loadPublicConfig(subdomain: lockedStudioSubdomain)
                return
            }
            sessionStore.updateUser(user)
            await configStore.loadAuthenticatedConfig(token: token)
        } catch {
            sessionStore.endSession()
            authErrorMessage = nil
            if let lockedStudioSubdomain {
                sessionStore.setStudioSubdomain(lockedStudioSubdomain)
                await configStore.loadPublicConfig(subdomain: lockedStudioSubdomain)
            }
        }
    }

    private func signIn(email: String, password: String) async {
        isAuthenticating = true
        authErrorMessage = nil
        authStatusMessage = nil
        do {
            let response = try await authClient.login(
                baseURL: configStore.baseURL,
                email: email,
                password: password,
                studioSubdomain: lockedStudioSubdomain ?? studioSubdomain
            )
            sessionStore.startSession(user: response.user, token: response.token)
            await configStore.loadAuthenticatedConfig(token: response.token)
        } catch {
            authErrorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        isAuthenticating = false
    }

    private func requestPasswordReset(email: String) async {
        let normalizedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalizedEmail.isEmpty else {
            authErrorMessage = "Enter your email first."
            authStatusMessage = nil
            return
        }

        isRequestingPasswordReset = true
        authErrorMessage = nil
        authStatusMessage = nil
        do {
            let response = try await authClient.requestPasswordReset(
                baseURL: configStore.baseURL,
                email: normalizedEmail,
                studioSubdomain: lockedStudioSubdomain ?? studioSubdomain
            )
            authStatusMessage = response.message
        } catch {
            authErrorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        isRequestingPasswordReset = false
    }
}

struct NativePreloginBootstrapView: View {
    @Binding var subdomain: String
    @ObservedObject var store: StudioAppConfigStore
    let recentSubdomains: [String]
    let onPickRecent: (String) -> Void
    let onRemoveRecent: (String) -> Void
    let onSelectSubdomain: () -> Void

    private var isSubdomainMissing: Bool {
        subdomain.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(spacing: 0) {
                Spacer(minLength: 60)

                NativeBrandMark(
                    displayName: store.publicBootstrap?.brandingFoundation.app.appDisplayName ?? "CURRENT",
                    logoURL: store.theme.logoURL,
                    theme: store.theme,
                    typography: store.typography
                )
                .padding(.bottom, 12)

                Text("Welcome")
                    .font(NativeTypographyResolver.font(for: .heroTitle, typography: store.typography))
                    .foregroundStyle(Color(studioHex: store.theme.textPrimaryHex))
                    .padding(.bottom, 6)

                Text("Enter your studio to get started.")
                    .font(NativeTypographyResolver.font(for: .body, typography: store.typography))
                    .foregroundStyle(Color(studioHex: store.theme.textMutedHex))
                    .padding(.bottom, 32)

                VStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Studio name")
                            .font(NativeTypographyResolver.font(for: .detail, typography: store.typography))
                            .foregroundStyle(Color(studioHex: store.theme.textMutedHex))

                        TextField("e.g. coastal-motion", text: $subdomain)
                            .modifier(NativeSubdomainFieldBehavior())
                            .font(NativeTypographyResolver.font(for: .body, typography: store.typography))
                            .padding(16)
                            .background(Color(studioHex: store.theme.surfaceColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                    .stroke(Color(studioHex: store.theme.subtleColorHex), lineWidth: 1)
                            )
                    }

                    Button {
                        Task {
                            onSelectSubdomain()
                            await store.loadPublicConfig(subdomain: subdomain)
                        }
                    } label: {
                        HStack(spacing: 8) {
                            if store.isLoading {
                                ProgressView()
                                    .tint(.white)
                                    .controlSize(.small)
                            }
                            Text(store.isLoading ? "Finding your studio..." : "Continue")
                        }
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: store.typography))
                        .foregroundStyle(isSubdomainMissing && !store.isLoading ? Color(studioHex: store.theme.textMutedHex) : .white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 16)
                        .background(Color(studioHex: isSubdomainMissing && !store.isLoading ? store.theme.subtleColorHex : store.theme.primaryColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(store.isLoading || isSubdomainMissing)

                    if let errorMessage = store.errorMessage {
                        Text(errorMessage)
                            .font(NativeTypographyResolver.font(for: .detail, typography: store.typography))
                            .foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(24)
                .background(Color(studioHex: store.theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                .shadow(color: Color.black.opacity(0.06), radius: 12, x: 0, y: 4)
                .padding(.horizontal, 24)

                if !recentSubdomains.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Recent studios")
                            .font(NativeTypographyResolver.font(for: .caption, typography: store.typography))
                            .foregroundStyle(Color(studioHex: store.theme.textMutedHex))
                            .tracking(0.6)
                            .textCase(.uppercase)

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
                                        Image(systemName: "arrow.right")
                                            .font(.system(size: 14, weight: .semibold))
                                            .foregroundStyle(Color(studioHex: store.theme.primaryColorHex))
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 14)
                                    .background(Color(studioHex: store.theme.surfaceColorHex))
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .shadow(color: Color.black.opacity(0.04), radius: 6, x: 0, y: 2)
                                }
                                .buttonStyle(.plain)

                                Button {
                                    onRemoveRecent(recent)
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(Color(studioHex: store.theme.textMutedHex))
                                        .frame(width: 32, height: 32)
                                        .background(Color(studioHex: store.theme.surfaceColorHex))
                                        .clipShape(Circle())
                                        .shadow(color: Color.black.opacity(0.04), radius: 4, x: 0, y: 1)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(.horizontal, 24)
                    .padding(.top, 28)
                }

                Spacer(minLength: 40)
            }
        }
    }
}

struct NativeLockedStudioLoadingView: View {
    let displayName: String
    let logoURL: URL?
    let theme: StudioTheme
    let typography: StudioTypography
    let isLoading: Bool
    let errorMessage: String?
    let onRetry: () async -> Void

    var body: some View {
        VStack(spacing: 28) {
            Spacer()

            VStack(spacing: 18) {
                NativeBrandMark(
                    displayName: displayName,
                    logoURL: logoURL,
                    theme: theme,
                    typography: typography
                )

                VStack(spacing: 8) {
                    Text(errorMessage == nil ? "Preparing your studio" : "We couldn't open your studio")
                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .multilineTextAlignment(.center)

                    Text(errorMessage ?? "Syncing schedule, bookings, and account settings.")
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .multilineTextAlignment(.center)
                        .lineLimit(3)
                }
            }
            .padding(.horizontal, 28)

            if isLoading {
                ProgressView()
                    .tint(Color(studioHex: theme.primaryColorHex))
            } else if errorMessage != nil {
                Button {
                    Task { await onRetry() }
                } label: {
                    Text("Try again")
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 16)
                        .background(Color(studioHex: theme.primaryColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 32)
            }

            Spacer()
        }
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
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
    let isRequestingPasswordReset: Bool
    let errorMessage: String?
    let statusMessage: String?
    let onBack: (() -> Void)?
    let onSignIn: (_ email: String, _ password: String) async -> Void
    let onForgotPassword: (_ email: String) async -> Void

    @State private var email = ""
    @State private var password = ""

    private var isMissingCredentials: Bool {
        email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || password.isEmpty
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(spacing: 24) {
                if let onBack {
                    Button(action: onBack) {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                            .frame(width: 40, height: 40)
                            .background(Color(studioHex: theme.surfaceColorHex))
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 14)
                }

                VStack(spacing: 12) {
                    NativeBrandMark(
                        displayName: appDisplayName ?? studioName ?? "CURRENT",
                        logoURL: logoURL,
                        theme: theme,
                        typography: typography
                    )

                    Text("Welcome back")
                        .font(NativeTypographyResolver.font(for: .heroTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .multilineTextAlignment(.center)

                    Text(studioName ?? subdomain)
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .multilineTextAlignment(.center)
                }
                .padding(.top, onBack == nil ? 54 : 10)

                VStack(spacing: 14) {
                    NativeLoginFieldShell(icon: "envelope", theme: theme) {
                        TextField(
                            "Email address",
                            text: $email,
                            prompt: Text("Email address")
                                .foregroundStyle(Color(studioHex: theme.textMutedHex).opacity(0.65))
                        )
                        .modifier(NativeEmailFieldBehavior())
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .tint(Color(studioHex: theme.primaryColorHex))
                    }

                    VStack(alignment: .trailing, spacing: 10) {
                        NativeLoginFieldShell(icon: "lock", theme: theme) {
                            SecureField("", text: $password)
                                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                                .tint(Color(studioHex: theme.primaryColorHex))
                                .overlay(alignment: .leading) {
                                    if password.isEmpty {
                                        Text("Password")
                                            .font(NativeTypographyResolver.font(for: .body, typography: typography))
                                            .foregroundStyle(Color(studioHex: theme.textMutedHex).opacity(0.65))
                                            .allowsHitTesting(false)
                                    }
                                }
                        }

                        Button {
                            Task {
                                await onForgotPassword(email.trimmingCharacters(in: .whitespacesAndNewlines))
                            }
                        } label: {
                            HStack(spacing: 6) {
                                if isRequestingPasswordReset {
                                    ProgressView()
                                        .controlSize(.small)
                                        .tint(Color(studioHex: theme.primaryColorHex))
                                }
                                Text(isRequestingPasswordReset ? "Sending reset link" : "Forgot password?")
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                            }
                            .frame(minHeight: 28)
                        }
                        .buttonStyle(.plain)
                        .disabled(isLoading || isRequestingPasswordReset)
                    }

                    Button {
                        Task {
                            await onSignIn(email.trimmingCharacters(in: .whitespacesAndNewlines), password)
                        }
                    } label: {
                        HStack(spacing: 8) {
                            if isLoading {
                                ProgressView()
                                    .tint(.white)
                                    .controlSize(.small)
                            }
                            Text(isLoading ? "Signing in" : "Sign in")
                                .foregroundStyle(isMissingCredentials && !isLoading ? Color(studioHex: theme.textMutedHex) : .white)
                        }
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 16)
                        .background(Color(studioHex: isMissingCredentials && !isLoading ? theme.subtleColorHex : theme.primaryColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(isLoading || isMissingCredentials)
                    .padding(.top, 4)

                    if let statusMessage, !statusMessage.isEmpty {
                        NativeLoginMessageRow(
                            systemImage: "checkmark.circle.fill",
                            message: statusMessage,
                            color: Color(studioHex: theme.primaryColorHex),
                            theme: theme,
                            typography: typography
                        )
                    }

                    if let errorMessage, !errorMessage.isEmpty {
                        NativeLoginMessageRow(
                            systemImage: "exclamationmark.circle.fill",
                            message: errorMessage,
                            color: .red,
                            theme: theme,
                            typography: typography
                        )
                    }
                }
                .padding(18)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                )
                .shadow(color: Color.black.opacity(0.04), radius: 10, x: 0, y: 6)

                Text("Use the same details you use on the booking website.")
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 10)

                Spacer(minLength: 40)
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 28)
        }
        .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
    }
}

private struct NativeLoginFieldShell<Content: View>: View {
    let icon: String
    let theme: StudioTheme
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .frame(width: 22)

            content
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 54)
        .background(Color(studioHex: theme.canvasColorHex).opacity(0.82))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

private struct NativeLoginMessageRow: View {
    let systemImage: String
    let message: String
    let color: Color
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(alignment: .top, spacing: 9) {
            Image(systemName: systemImage)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(color)
                .padding(.top, 1)

            Text(message)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(color.opacity(0.08))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}

struct NativeBrandMark: View {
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
