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
    /// The new member look (per-studio switch, sent to members only). Off until the server says otherwise.
    @Published public private(set) var memberApp: NativeMemberAppSettings = .off
    /// The new team look (per-studio switch, sent to owners and instructors only). Off until the server says otherwise.
    @Published public private(set) var staffApp: NativeStaffAppSettings = .off
    /// True once the signed-in person's screens are decided (member or team look loaded, or failed).
    /// A scanned class waits for it, so screens about to be replaced never take it.
    @Published public private(set) var lookSettled = false

    private let client: NativeBootstrapClientProtocol
    private let fallbackTheme: StudioTheme
    public let baseURL: URL
    /// Goes up at every sign-out, so an answer for a login that has just ended is dropped
    /// instead of showing an error or the old person's details.
    private var sessionGeneration = 0

    public init(
        baseURL: URL,
        client: NativeBootstrapClientProtocol = NativeBootstrapClient(),
        fallbackTheme: StudioTheme = .currentDefault
    ) {
        self.baseURL = baseURL
        self.client = client
        self.fallbackTheme = fallbackTheme
        // A member whose studio has the new look opens straight into it (the shell only shows it to members).
        if
            let cached = UserDefaults.standard.data(forKey: "CurrentNative.memberApp.\(baseURL.host ?? "")"),
            let envelope = try? JSONDecoder().decode(NativeMemberAppEnvelope.self, from: cached),
            envelope.memberApp?.newLook == true
        {
            applyMemberApp(envelope)
        }
        // The same for owners and instructors whose studio has the new team look.
        if
            let cached = UserDefaults.standard.data(forKey: "CurrentNative.staffApp.\(baseURL.host ?? "")"),
            let envelope = try? JSONDecoder().decode(NativeMemberAppEnvelope.self, from: cached),
            envelope.staffApp?.newLook == true
        {
            applyStaffApp(envelope)
        }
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
        let generation = sessionGeneration
        isLoading = true
        errorMessage = nil
        lookSettled = false
        defer { if generation == sessionGeneration { lookSettled = true } }
        do {
            let bootstrap = try await client.fetchAuthenticatedBootstrap(baseURL: baseURL, bearerToken: token)
            guard generation == sessionGeneration else { return }
            authenticatedBootstrap = bootstrap
        } catch {
            guard generation == sessionGeneration else { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        isLoading = false
        // Members only: owners and instructors never get the member look, so they skip the extra read.
        guard authenticatedBootstrap == nil || authenticatedBootstrap?.role == .client else {
            memberApp = .off
            UserDefaults.standard.removeObject(forKey: memberAppCacheKey)
            await loadStaffApp(token: token, generation: generation)
            return
        }
        guard let envelope = try? await client.fetchMemberAppSettings(baseURL: baseURL, bearerToken: token),
              generation == sessionGeneration else { return }
        applyMemberApp(envelope)
        // Remembered only while the new look is on, so the app opens straight into it next time.
        if memberApp.newLook, let rawData = envelope.rawData {
            UserDefaults.standard.set(rawData, forKey: memberAppCacheKey)
        } else {
            UserDefaults.standard.removeObject(forKey: memberAppCacheKey)
        }
    }

    /// Owners and instructors: is the new team look on for this studio? Kept on the phone while it is on,
    /// so the app opens straight into it next time. A failed read leaves things as they are.
    private func loadStaffApp(token: String, generation: Int) async {
        guard let envelope = try? await client.fetchMemberAppSettings(baseURL: baseURL, bearerToken: token),
              generation == sessionGeneration else { return }
        applyStaffApp(envelope)
        if staffApp.newLook, let rawData = envelope.rawData {
            UserDefaults.standard.set(rawData, forKey: staffAppCacheKey)
        } else {
            UserDefaults.standard.removeObject(forKey: staffAppCacheKey)
        }
    }

    private var staffAppCacheKey: String {
        "CurrentNative.staffApp.\(baseURL.host ?? "")"
    }

    private func applyStaffApp(_ envelope: NativeMemberAppEnvelope) {
        var settings = envelope.staffApp ?? .off
#if DEBUG
        // Test builds only: show the new team look against a server that doesn't send the switch yet.
        if ProcessInfo.processInfo.environment["CURRENT_STAFF_NEW_LOOK"] == "1" {
            let photos = (ProcessInfo.processInfo.environment["CURRENT_STAFF_PHOTOS"] ?? "")
                .split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }
            settings = NativeStaffAppSettings(newLook: true, photos: photos)
        }
#endif
        if settings.newLook {
            settings.features = envelope.features
        }
        staffApp = settings
    }

    private var memberAppCacheKey: String {
        "CurrentNative.memberApp.\(baseURL.host ?? "")"
    }

    private func applyMemberApp(_ envelope: NativeMemberAppEnvelope) {
        var settings = envelope.memberApp ?? .off
#if DEBUG
        // Test builds only: show the new member look against a server that doesn't send the switch yet.
        if ProcessInfo.processInfo.environment["CURRENT_MEMBER_NEW_LOOK"] == "1" {
            let photos = (ProcessInfo.processInfo.environment["CURRENT_MEMBER_PHOTOS"] ?? "")
                .split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }
            settings = NativeMemberAppSettings(newLook: true, photos: photos)
        }
#endif
        if settings.newLook {
            settings.features = envelope.features
            if let branding = envelope.branding {
                settings.theme = StudioTheme(
                    primaryColorHex: branding.primaryColor,
                    primaryStrongHex: branding.primaryStrong,
                    accentSoftHex: branding.accentSoft,
                    canvasColorHex: branding.canvasColor,
                    surfaceColorHex: branding.surfaceColor,
                    subtleColorHex: branding.subtleColor,
                    textPrimaryHex: branding.textPrimary,
                    textMutedHex: branding.textMuted,
                    logoURL: URL(string: branding.logoUrl ?? ""),
                    logoInverseURL: URL(string: branding.logoInverseUrl ?? ""),
                    logoScale: branding.logoScale
                )
            }
        }
        memberApp = settings
    }

    /// Fetches the studio's sign-in details quietly while someone is signed in, so signing out goes
    /// straight to a ready sign-in screen instead of waiting on a loading screen.
    public func prefetchPublicConfig(subdomain: String) async {
        guard publicBootstrap == nil, !subdomain.isEmpty else { return }
        if let bootstrap = try? await client.fetchPublicAppConfig(baseURL: baseURL, subdomain: subdomain) {
            publicBootstrap = bootstrap
        }
    }

    public func resetSession() {
        sessionGeneration += 1
        isLoading = false
        errorMessage = nil
        lookSettled = false
        authenticatedBootstrap = nil
        memberApp = .off
        UserDefaults.standard.removeObject(forKey: memberAppCacheKey)
        staffApp = .off
        UserDefaults.standard.removeObject(forKey: staffAppCacheKey)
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
    /// The owner's own login, kept aside while they look at the teacher or member side.
    @Published public private(set) var ownerSession: (token: String, user: MobileSessionUser)?

    /// Runs at the start of every session end, with the login that is ending (the owner's own
    /// login during "Switch view"). Push notifications use it to stop this phone's pushes.
    public var onWillEndSession: (@MainActor (_ sessionToken: String?) -> Void)?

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
        onWillEndSession?(ownerSession?.token ?? token)
        role = nil
        token = nil
        user = nil
        ownerSession = nil
        defaults.removeObject(forKey: tokenKey)
    }

    public var isViewingAs: Bool { ownerSession != nil }

    /// Shows another side of the app with a short-lived login. Only the owner's own login is saved
    /// on the device, so the app always opens again as the owner.
    public func startViewing(user viewUser: MobileSessionUser, token viewToken: String) {
        guard ownerSession == nil, role == .owner, let token, let user else { return }
        ownerSession = (token, user)
        self.role = viewUser.role
        self.token = viewToken
        self.user = viewUser
    }

    public func stopViewing() {
        guard let ownerSession else { return }
        self.role = .owner
        self.token = ownerSession.token
        self.user = ownerSession.user
        self.ownerSession = nil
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
    @State private var viewCache = NativeViewSessionCache()
    @State private var switchingView: AppRole?
    @State private var viewSignIn: AppRole?
    @State private var viewSwitchErrorMessage: String?
    @StateObject private var incomingLinks = NativeIncomingLinkRouter()
    /// A scanned code's web page (a special offer, a discount code), opened once the app is in front.
    @State private var incomingWebPage: URL?
    /// A special offer to show on the app's offer screen once the app is in front and the login is known.
    @State private var incomingOffer: NativeOfferOpenRequest?
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    private let authClient: NativeBootstrapClientProtocol
    private let viewSwitchClient: NativeViewSwitchClientProtocol
    private let lockedStudioAppDisplayName: String?
    private let lockedStudioSubdomain: String?
    private let applePayConfiguration: NativeApplePayConfiguration?
    /// Push notifications (the app passes the shared registrar; previews and tests leave it off).
    private let pushRegistrar: NativePushRegistrar?

    public init(
        baseURL: URL,
        studioSubdomain: String,
        sessionRole: AppRole? = nil,
        token: String? = nil,
        client: NativeBootstrapClientProtocol = NativeBootstrapClient(),
        viewSwitchClient: NativeViewSwitchClientProtocol = NativeViewSwitchClient(),
        lockedStudioAppDisplayName: String? = nil,
        lockedStudioTheme: StudioTheme? = nil,
        applePayConfiguration: NativeApplePayConfiguration? = nil,
        pushRegistrar: NativePushRegistrar? = nil
    ) {
        let normalizedSubdomain = studioSubdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let normalizedLockedDisplayName = lockedStudioAppDisplayName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let lockedDisplayName = normalizedLockedDisplayName?.isEmpty == false ? normalizedLockedDisplayName : nil
        let lockedSubdomain = lockedDisplayName != nil ? normalizedSubdomain : nil
        _configStore = StateObject(wrappedValue: StudioAppConfigStore(baseURL: baseURL, client: client, fallbackTheme: lockedStudioTheme ?? .currentDefault))
        _sessionStore = StateObject(wrappedValue: {
            let store = SessionStore(role: sessionRole, token: token, studioSubdomain: lockedSubdomain)
            // Every way a session ends (Sign out, account deletion, a saved login that no longer
            // works) stops this phone's pushes first.
            pushRegistrar?.attach(to: store)
            return store
        }())
        _studioSubdomain = State(initialValue: lockedSubdomain ?? normalizedSubdomain)
        self.authClient = client
        self.viewSwitchClient = viewSwitchClient
        self.lockedStudioAppDisplayName = lockedDisplayName
        self.lockedStudioSubdomain = lockedSubdomain
        self.applePayConfiguration = applePayConfiguration
        self.pushRegistrar = pushRegistrar
    }

    public var body: some View {
        Group {
            if let role = sessionStore.role {
                SwiftUIAppShell(
                    role: role,
                    theme: configStore.theme,
                    typography: configStore.typography,
                    context: sessionStore.token.map {
                        NativeAuthenticatedContext(
                            baseURL: configStore.baseURL,
                            token: $0,
                            studioSubdomain: sessionStore.studioSubdomain ?? studioSubdomain,
                            applePayConfiguration: applePayConfiguration
                        )
                    },
                    features: configStore.features,
                    memberApp: configStore.memberApp,
                    staffApp: configStore.staffApp,
                    sessionUser: sessionStore.user,
                    appMetadata: configStore.authenticatedBootstrap?.brandingFoundation.app ?? configStore.publicBootstrap?.brandingFoundation.app,
                    appLinks: configStore.authenticatedBootstrap?.links ?? configStore.publicBootstrap?.links,
                    viewSwitch: viewSwitchState,
                    onSignOut: { signOut() }
                )
                    // A new login (owner, or the side they switched to) gets fresh screens.
                    .id(sessionStore.token)
                    .task(id: sessionStore.token) {
                        if let token = sessionStore.token {
                            await configStore.loadAuthenticatedConfig(token: token)
                        }
                    }
                    .sheet(item: $viewSignIn) { view in
                        NativeViewSignInSheet(
                            view: view,
                            theme: configStore.theme,
                            typography: configStore.typography,
                            onCancel: { viewSignIn = nil },
                            onSignIn: { email, password in
                                await signInToView(view, email: email, password: password)
                            }
                        )
                    }
                    .alert(
                        "Couldn't switch view",
                        isPresented: Binding(
                            get: { viewSwitchErrorMessage != nil },
                            set: { if !$0 { viewSwitchErrorMessage = nil } }
                        )
                    ) {
                        Button("OK", role: .cancel) { viewSwitchErrorMessage = nil }
                    } message: {
                        Text(viewSwitchErrorMessage ?? "Please try again.")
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
                        privacyPolicyURL: validatedWebURL(
                            configStore.publicBootstrap?.brandingFoundation.app.privacyPolicyUrl
                        ),
                        termsURL: validatedWebURL(
                            configStore.publicBootstrap?.brandingFoundation.app.termsUrl
                        ),
                        onBack: lockedStudioAppDisplayName == nil ? {
                            configStore.clearPublicConfig()
                            authErrorMessage = nil
                        } : nil,
                        onSignIn: { email, password in
                            await signIn(email: email, password: password)
                        },
                        onRegister: { registration in
                            await register(registration)
                        },
                        onRequestPasswordReset: { email in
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
        // Signing in, signing out and loading fade into each other instead of jumping.
        .animation(.easeInOut(duration: 0.35), value: sessionStore.role == nil)
        .animation(.easeInOut(duration: 0.35), value: configStore.publicBootstrap == nil)
        .onOpenURL { url in
#if canImport(StripePaymentSheet)
            StripeAPI.handleURLCallback(with: url)
#else
            _ = url
#endif
            receiveIncomingLink(url)
        }
        // iPhones hand a scanned web link over in up to three ways (a link, a web activity, and at
        // launch through the app delegate); all of them land in receiveIncomingLink, which ignores repeats.
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
            if let url = activity.webpageURL { receiveIncomingLink(url) }
        }
        .onReceive(NativeIncomingLinkInbox.shared.$urls) { urls in
            guard !urls.isEmpty else { return }
            NativeIncomingLinkInbox.shared.drain().forEach(receiveIncomingLink)
        }
        .environment(\.nativeIncomingLinkRouter, incomingLinks)
        .environment(\.nativePushRegistrar, pushRegistrar)
        // Signed in or restored (not "Switch view"): ask for notifications once and register.
        .onChange(of: pushSessionState, initial: true) { _, state in
            pushRegistrar?.sessionChanged(state)
        }
        .onChange(of: incomingLinks.waitingToShow) { _, _ in showWaitingIncomingLink() }
        .onChange(of: sessionStore.token) { _, _ in showWaitingIncomingLink() }
        .onChange(of: configStore.lookSettled) { _, _ in showWaitingIncomingLink() }
        .onChange(of: incomingLinks.webPage) { _, page in
            guard let page else { return }
            incomingLinks.webPage = nil
            incomingWebPage = page
            openIncomingWebPage()
        }
        .onChange(of: scenePhase) { _, _ in
            openIncomingWebPage()
            openIncomingOffer()
        }
        .onChange(of: incomingLinks.offerRequest) { _, request in
            guard let request else { return }
            incomingLinks.offerRequest = nil
            incomingOffer = request
            openIncomingOffer()
        }
        .onChange(of: sessionStore.role) { _, _ in openIncomingOffer() }
        .onChange(of: configStore.lookSettled) { _, _ in openIncomingOffer() }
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

    /// A scanned QR code, or another page of this studio on our site (see NativeIncomingLinks.swift).
    private func receiveIncomingLink(_ url: URL) {
        guard let link = NativeIncomingLink.parse(
            url,
            studioSubdomain: lockedStudioSubdomain ?? studioSubdomain,
            hosts: NativeIncomingLink.hosts(baseURL: configStore.baseURL),
            urlScheme: Self.appURLScheme
        ) else { return }
        incomingLinks.receive(
            link,
            baseURL: configStore.baseURL,
            studioSubdomain: lockedStudioSubdomain ?? studioSubdomain,
            role: sessionStore.role
        )
    }

    /// Shows a scanned code's web page in a browser sheet inside the app once the app is in front:
    /// straight after a scan the phone may still be handing over from the camera. If no screen is
    /// ready yet it tries again for a few seconds, then falls back to Safari so nothing is lost.
    private func openIncomingWebPage() {
        guard scenePhase == .active, let page = incomingWebPage else { return }
        incomingWebPage = nil
#if canImport(UIKit) && canImport(SafariServices)
        Task { @MainActor in
            for _ in 0..<6 {
                if NativeInAppBrowser.present(page) { return }
                try? await Task.sleep(for: .milliseconds(500))
            }
            openURL(page)
        }
#else
        openURL(page)
#endif
    }

    /// Shows a special offer on the app's own offer screen, over whatever is open. Signed out it shows
    /// at once (the screen asks for sign-in only to buy); with a saved login it waits until the login
    /// is confirmed, so a member never sees "Sign in to buy" by mistake.
    private func openIncomingOffer() {
        guard scenePhase == .active, let request = incomingOffer else { return }
        let signedIn = sessionStore.token != nil
        if signedIn, sessionStore.role == nil || !configStore.lookSettled { return }
#if canImport(UIKit)
        incomingOffer = nil
        let context: NativeAuthenticatedContext? = sessionStore.token.map {
            NativeAuthenticatedContext(
                baseURL: configStore.baseURL,
                token: $0,
                studioSubdomain: sessionStore.studioSubdomain ?? studioSubdomain,
                applePayConfiguration: applePayConfiguration
            )
        }
        let subdomain = lockedStudioSubdomain ?? sessionStore.studioSubdomain ?? studioSubdomain
        let baseURL = configStore.baseURL
        let theme = configStore.theme
        let router = incomingLinks
        Task { @MainActor in
            for _ in 0..<6 {
                let shown = NativeOfferPresenter.present { dismiss in
                    MemberOfferScreen(
                        request: request,
                        studioSubdomain: subdomain,
                        baseURL: baseURL,
                        context: context,
                        theme: theme,
                        onSignIn: {
                            router.holdOfferForSignIn(request)
                            dismiss()
                        },
                        onOpenWeb: { url in
                            NativeOfferPresenter.dismissShown { router.webPage = url }
                        },
                        onPurchased: { router.offerPurchased() },
                        onClose: dismiss
                    )
                }
                if shown { return }
                try? await Task.sleep(for: .milliseconds(500))
            }
            router.webPage = request.webPage
        }
#else
        incomingOffer = nil
        incomingLinks.webPage = request.webPage
#endif
    }

    /// Someone counts as signed in once their role is known (after sign-in, or once a saved login
    /// is confirmed by the website), so the sign-in screen never asks about notifications.
    private var pushSessionState: NativePushSessionState {
        NativePushSessionState(
            baseURL: configStore.baseURL,
            token: sessionStore.token,
            isSignedIn: sessionStore.role != nil && sessionStore.token != nil,
            isViewingAs: sessionStore.isViewingAs,
            accountKey: [sessionStore.studioSubdomain ?? studioSubdomain, sessionStore.user?.id ?? ""].joined(separator: ":")
        )
    }

    /// A scanned class or timetable waits on the sign-in screen and opens once someone is signed in.
    /// It also waits until the app has decided which screens to show (the new look arrives a moment
    /// after sign-in), so the class is not handed to screens that are about to be replaced.
    private func showWaitingIncomingLink() {
        guard let role = sessionStore.role, sessionStore.token != nil, configStore.lookSettled else { return }
        incomingLinks.showWaiting(role: role, baseURL: configStore.baseURL)
    }

    /// The app's own URL scheme from Info.plist (e.g. "reformedpilates").
    private static var appURLScheme: String? {
        let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
        return types?.lazy.compactMap { ($0["CFBundleURLSchemes"] as? [String])?.first }.first
    }

    /// Owners can switch sides; everyone else gets no switch at all.
    private var viewSwitchState: NativeViewSwitchState? {
        guard let currentRole = sessionStore.role else { return nil }
        guard currentRole == .owner || sessionStore.isViewingAs else { return nil }
        let viewingName: String? = sessionStore.isViewingAs
            ? [sessionStore.user?.firstName, sessionStore.user?.lastName]
                .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
                .joined(separator: " ")
            : nil
        return NativeViewSwitchState(
            currentView: currentRole,
            viewingName: viewingName,
            isSwitching: switchingView != nil,
            switchTo: { target in
                Task { await switchView(to: target) }
            }
        )
    }

    private func switchView(to target: AppRole) async {
        guard switchingView == nil, target != sessionStore.role else { return }
        if target == .owner {
            sessionStore.stopViewing()
            return
        }
        if sessionStore.isViewingAs {
            sessionStore.stopViewing()
        }
        guard sessionStore.role == .owner, let ownerToken = sessionStore.token else { return }

        if let cached = viewCache.session(for: target) {
            sessionStore.startViewing(user: cached.user, token: cached.token)
            return
        }

        switchingView = target
        defer { switchingView = nil }
        do {
            let response = try await viewSwitchClient.requestView(
                baseURL: configStore.baseURL,
                ownerToken: ownerToken,
                view: target,
                email: nil,
                password: nil
            )
            viewCache.store(response, for: target)
            sessionStore.startViewing(user: response.user, token: response.token)
        } catch NativeViewSwitchError.needsSignIn {
            viewSignIn = target
        } catch {
            viewSwitchErrorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    /// Signing out always lands on the sign-in screen: the old login's late answers are dropped and,
    /// if the sign-in details aren't here yet, they load behind the branded loading screen.
    private func signOut() {
        viewCache.removeAll()
        authErrorMessage = nil
        configStore.resetSession()
        withAnimation(.easeInOut(duration: 0.35)) {
            sessionStore.endSession()
        }
        if configStore.publicBootstrap == nil {
            let subdomain = lockedStudioSubdomain ?? (sessionStore.studioSubdomain?.isEmpty == false ? sessionStore.studioSubdomain! : studioSubdomain)
            Task { await configStore.loadPublicConfig(subdomain: subdomain) }
        }
    }

    /// Returns an error message to show in the sign-in sheet, or nil once the view is open.
    private func signInToView(_ target: AppRole, email: String, password: String) async -> String? {
        guard !sessionStore.isViewingAs, sessionStore.role == .owner, let ownerToken = sessionStore.token else {
            return "Switch back to the owner view first."
        }
        do {
            let response = try await viewSwitchClient.requestView(
                baseURL: configStore.baseURL,
                ownerToken: ownerToken,
                view: target,
                email: email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
                password: password
            )
            viewCache.store(response, for: target)
            viewSignIn = nil
            sessionStore.startViewing(user: response.user, token: response.token)
            return nil
        } catch {
            return (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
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
            await configStore.prefetchPublicConfig(subdomain: lockedStudioSubdomain ?? user.studio.subdomain)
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

    private func register(_ registration: NativeRegistrationRequest) async {
        isAuthenticating = true
        authErrorMessage = nil
        do {
            let response = try await authClient.register(
                baseURL: configStore.baseURL,
                request: registration,
                studioSubdomain: lockedStudioSubdomain ?? studioSubdomain
            )
            sessionStore.startSession(user: response.user, token: response.token)
            await configStore.loadAuthenticatedConfig(token: response.token)
        } catch {
            authErrorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        isAuthenticating = false
    }

    /// Returns an error message, or nil once the server accepted the request.
    private func requestPasswordReset(email: String) async -> String? {
        do {
            try await authClient.requestPasswordReset(
                baseURL: configStore.baseURL,
                email: email,
                studioSubdomain: lockedStudioSubdomain ?? studioSubdomain
            )
            return nil
        } catch {
            return NativePasswordResetCopy.failureMessage(for: error)
        }
    }

    private func validatedWebURL(_ rawValue: String?) -> URL? {
        guard
            let rawValue,
            let url = URL(string: rawValue),
            ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
            url.host != nil
        else {
            return nil
        }
        return url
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

    @State private var breathe = false

    private var palette: MemberPalette { MemberPalette(theme: theme) }

    var body: some View {
        let palette = palette
        ZStack {
            NativeStudioBackdrop(palette: palette)

            VStack(spacing: 26) {
                Spacer()

                NativeStudioBadge(displayName: displayName, logoURL: logoURL, palette: palette, size: 132)
                    .scaleEffect(breathe ? 1.03 : 0.97)
                    .animation(isLoading || errorMessage == nil ? .easeInOut(duration: 1.4).repeatForever(autoreverses: true) : .default, value: breathe)

                if let errorMessage {
                    VStack(spacing: 8) {
                        Text("We couldn't open \(displayName)")
                            .font(.system(size: 22, weight: .heavy))
                            .tracking(-0.5)
                            .foregroundStyle(palette.ink)
                            .multilineTextAlignment(.center)
                        Text(errorMessage)
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(palette.muted)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.horizontal, 32)
                    .transition(.opacity)

                    MemberPrimaryButton(title: "Try again", palette: palette, isWorking: isLoading) {
                        Task { await onRetry() }
                    }
                    .padding(.horizontal, 40)
                } else {
                    NativeLoadingDots(color: palette.deep)
                        .accessibilityLabel("Opening \(displayName)")
                }

                Spacer()
                Spacer()
            }
        }
        .animation(.easeInOut(duration: 0.3), value: errorMessage)
        .onAppear { breathe = true }
        // Never sit here doing nothing: if nothing is loading and nothing went wrong, start loading.
        .task {
            if !isLoading, errorMessage == nil { await onRetry() }
        }
    }
}

/// The studio's canvas with a soft wash of its colour from the top, behind sign-in and loading.
struct NativeStudioBackdrop: View {
    let palette: MemberPalette

    var body: some View {
        ZStack {
            palette.canvas
            LinearGradient(colors: [palette.soft, palette.canvas], startPoint: .top, endPoint: .center)
            RadialGradient(colors: [palette.brand.opacity(0.18), .clear], center: .topTrailing, startRadius: 20, endRadius: 420)
        }
        .ignoresSafeArea()
    }
}

/// The studio's logo on a white rounded tile (or its initial on its colour when there's no logo).
struct NativeStudioBadge: View {
    let displayName: String
    let logoURL: URL?
    let palette: MemberPalette
    var size: CGFloat = 112

    var body: some View {
        ZStack {
            if let logoURL {
                RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                    .fill(Color.white)
                AsyncImage(url: logoURL, transaction: Transaction(animation: .easeOut(duration: 0.25))) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFit().padding(size * 0.16)
                    } else {
                        initial.opacity(0.25)
                    }
                }
            } else {
                RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                    .fill(palette.brand)
                initial
            }
        }
        .frame(width: size, height: size)
        .shadow(color: palette.brand.opacity(0.25), radius: 22, y: 12)
        .shadow(color: .black.opacity(0.06), radius: 3, y: 1)
        .accessibilityLabel(displayName)
    }

    private var initial: some View {
        Text(String(displayName.prefix(1)).uppercased())
            .font(.system(size: size * 0.42, weight: .heavy))
            .foregroundStyle(logoURL == nil ? palette.onBrand : palette.deep)
    }
}

/// Three soft dots that take turns, for "opening" moments.
struct NativeLoadingDots: View {
    let color: Color
    @State private var phase = 0
    private let timer = Timer.publish(every: 0.35, on: .main, in: .common).autoconnect()

    var body: some View {
        HStack(spacing: 8) {
            ForEach(0..<3, id: \.self) { index in
                Circle()
                    .fill(color)
                    .frame(width: 9, height: 9)
                    .opacity(phase == index ? 1 : 0.3)
                    .scaleEffect(phase == index ? 1.15 : 0.9)
            }
        }
        .animation(.easeInOut(duration: 0.3), value: phase)
        .onReceive(timer) { _ in phase = (phase + 1) % 3 }
    }
}

enum NativeAuthenticationMode {
    case signIn
    case registration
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
    let privacyPolicyURL: URL?
    let termsURL: URL?
    let onBack: (() -> Void)?
    let onSignIn: (_ email: String, _ password: String) async -> Void
    let onRegister: (_ request: NativeRegistrationRequest) async -> Void
    let onRequestPasswordReset: ((_ email: String) async -> String?)?

    @State private var mode: NativeAuthenticationMode
    @State private var isShowingPasswordReset = false
    @State private var firstName = ""
    @State private var lastName = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var password = ""
    @State private var passwordConfirmation = ""
    // Marketing opt-ins start switched on at sign-up; the member can switch either off before creating the account.
    // SMS only counts (and only shows as on) once a phone number is entered.
    @State private var marketingEmailOptIn = true
    @State private var marketingSmsOptIn = true
    @State private var validationError: String?
    @FocusState private var focusedField: NativeLoginField?

    enum NativeLoginField: Hashable {
        case firstName, lastName, email, phone, password, confirmation
    }

    private var palette: MemberPalette { MemberPalette(theme: theme) }

    init(
        subdomain: Binding<String>,
        studioName: String?,
        appDisplayName: String?,
        logoURL: URL?,
        theme: StudioTheme,
        typography: StudioTypography,
        isLoading: Bool,
        errorMessage: String?,
        privacyPolicyURL: URL?,
        termsURL: URL?,
        initialMode: NativeAuthenticationMode = .signIn,
        onBack: (() -> Void)?,
        onSignIn: @escaping (_ email: String, _ password: String) async -> Void,
        onRegister: @escaping (_ request: NativeRegistrationRequest) async -> Void,
        onRequestPasswordReset: ((_ email: String) async -> String?)? = nil
    ) {
        _subdomain = subdomain
        self.studioName = studioName
        self.appDisplayName = appDisplayName
        self.logoURL = logoURL
        self.theme = theme
        self.typography = typography
        self.isLoading = isLoading
        self.errorMessage = errorMessage
        self.privacyPolicyURL = privacyPolicyURL
        self.termsURL = termsURL
        _mode = State(initialValue: initialMode)
        self.onBack = onBack
        self.onSignIn = onSignIn
        self.onRegister = onRegister
        self.onRequestPasswordReset = onRequestPasswordReset
    }

    private var isRegistering: Bool { mode == .registration }

    private var isMissingRequiredFields: Bool {
        email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            password.isEmpty ||
            (isRegistering && (
                firstName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                lastName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                passwordConfirmation.isEmpty
            ))
    }

    private var visibleError: String? {
        validationError ?? errorMessage
    }

    var body: some View {
        let palette = palette
        ScrollViewReader { proxy in
            ScrollView(showsIndicators: false) {
                VStack(spacing: 0) {
                    header(palette)

                    VStack(spacing: 16) {
                        VStack(spacing: 4) {
                            Text(isRegistering ? "Create your account" : "Welcome back")
                                .font(.system(size: 26, weight: .heavy))
                                .tracking(-0.8)
                                .foregroundStyle(palette.ink)
                            Text(isRegistering ? "Join and book without leaving the app." : "Sign in with your \(appDisplayName ?? studioName ?? "studio") account.")
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(palette.muted)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.bottom, 4)

                        if isRegistering {
                            HStack(alignment: .top, spacing: 12) {
                                nativeTextField(label: "First name", placeholder: "First", text: $firstName, field: .firstName)
                                nativeTextField(label: "Last name", placeholder: "Last", text: $lastName, field: .lastName)
                            }
                        }

                        nativeTextField(
                            label: "Email",
                            placeholder: "you@example.com",
                            text: $email,
                            behavior: .email,
                            field: .email
                        )

                        if isRegistering {
                            nativeTextField(
                                label: "Phone (optional)",
                                placeholder: "+353 ...",
                                text: $phone,
                                behavior: .phone,
                                field: .phone
                            )
                        }

                        nativeSecureField(label: "Password", placeholder: isRegistering ? "At least 8 characters" : "Your password", text: $password, field: .password)

                        if !isRegistering, onRequestPasswordReset != nil {
                            Button {
                                validationError = nil
                                isShowingPasswordReset = true
                            } label: {
                                Text("Forgot password?")
                                    .font(.system(size: 14, weight: .bold))
                                    .foregroundStyle(palette.deep)
                                    .frame(minHeight: 36)
                            }
                            .buttonStyle(.plain)
                            .disabled(isLoading)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                            .padding(.top, -8)
                            .accessibilityIdentifier("login.forgot-password")
                        }

                        if isRegistering {
                            nativeSecureField(label: "Confirm password", placeholder: "Repeat password", text: $passwordConfirmation, field: .confirmation)

                            VStack(alignment: .leading, spacing: 10) {
                                Toggle("Email me studio news and offers", isOn: $marketingEmailOptIn)
                                Toggle("Text me studio news and offers", isOn: $marketingSmsOptIn)
                                Text("You can switch these off now, or unsubscribe any time.")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(palette.muted)
                            }
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.ink)
                            .tint(palette.brand)
                        }

                        if let visibleError, !visibleError.isEmpty {
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "exclamationmark.circle.fill")
                                Text(visibleError)
                                    .font(.system(size: 14, weight: .semibold))
                            }
                            .foregroundStyle(palette.danger)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .transition(.opacity)
                        }

                        authenticationButton
                            .id("login.submit")

                        if isRegistering {
                            legalNotice
                        }

                        Button {
                            validationError = nil
                            withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
                                mode = isRegistering ? .signIn : .registration
                            }
                        } label: {
                            Text(isRegistering ? "Already have an account? Sign in" : "New here? Create an account")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundStyle(palette.deep)
                                .frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                        .disabled(isLoading)
                    }
                    .padding(22)
                    .background(
                        RoundedRectangle(cornerRadius: 30, style: .continuous)
                            .fill(palette.card)
                            .shadow(color: .black.opacity(0.08), radius: 24, y: 10)
                    )
                    .padding(.horizontal, 16)
                    .padding(.top, -44)

                    Spacer(minLength: 40)
                }
            }
            .scrollDismissesKeyboard(.interactively)
            // Whichever field is being typed in moves up into clear view above the keyboard.
            .onChange(of: focusedField) { _, field in
                guard let field else { return }
                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(field, anchor: .center) }
            }
        }
        .background(NativeStudioBackdrop(palette: palette))
        .ignoresSafeArea(.container, edges: .top)
        .sheet(isPresented: $isShowingPasswordReset) {
            NativePasswordResetSheet(
                initialEmail: email.trimmingCharacters(in: .whitespacesAndNewlines),
                theme: theme,
                typography: typography,
                onCancel: { isShowingPasswordReset = false },
                onSend: { resetEmail in
                    guard let onRequestPasswordReset else { return NativePasswordResetCopy.genericFailure }
                    return await onRequestPasswordReset(resetEmail)
                }
            )
        }
    }

    /// The studio's colour across the top with its logo, the form card tucked over its edge.
    private func header(_ palette: MemberPalette) -> some View {
        ZStack(alignment: .top) {
            palette.brand
            RadialGradient(colors: [palette.onBrand.opacity(0.18), .clear], center: .topTrailing, startRadius: 10, endRadius: 340)
            VStack(spacing: 14) {
                NativeStudioBadge(displayName: appDisplayName ?? studioName ?? "CURRENT", logoURL: logoURL, palette: palette, size: 96)
                Text(appDisplayName ?? studioName ?? "")
                    .font(.system(size: 17, weight: .heavy))
                    .foregroundStyle(palette.onBrand)
                    .opacity(0.92)
            }
            .padding(.top, 84)
        }
        .frame(height: 310)
        .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: 36, bottomTrailingRadius: 36, style: .continuous))
        .overlay(alignment: .topLeading) {
            if let onBack {
                Button(action: onBack) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(palette.onBrand)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(palette.onBrand.opacity(0.16)))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .padding(.top, 56)
                .padding(.leading, 20)
            }
        }
    }

    private var authenticationButton: some View {
        let palette = palette
        let disabled = isMissingRequiredFields && !isLoading
        return Button {
            validationError = nil
            focusedField = nil
            Task {
                if isRegistering {
                    guard validateRegistration() else { return }
                    await onRegister(
                        NativeRegistrationRequest(
                            firstName: firstName.trimmingCharacters(in: .whitespacesAndNewlines),
                            lastName: lastName.trimmingCharacters(in: .whitespacesAndNewlines),
                            email: email.trimmingCharacters(in: .whitespacesAndNewlines),
                            phone: phone.trimmingCharacters(in: .whitespacesAndNewlines),
                            password: password,
                            marketingEmailOptIn: marketingEmailOptIn,
                            marketingSmsOptIn: marketingSmsOptIn
                        )
                    )
                } else {
                    await onSignIn(email.trimmingCharacters(in: .whitespacesAndNewlines), password)
                }
            }
        } label: {
            HStack(spacing: 8) {
                if isLoading {
                    ProgressView()
                        .tint(palette.onBrand)
                        .controlSize(.small)
                }
                Text(isLoading ? (isRegistering ? "Creating account..." : "Signing in...") : (isRegistering ? "Create account" : "Sign in"))
            }
            .font(.system(size: 17, weight: .heavy))
            .foregroundStyle(disabled ? palette.muted : palette.onBrand)
            .frame(maxWidth: .infinity)
            .frame(height: 56)
            .background(Capsule().fill(disabled ? palette.line : palette.brand))
            .shadow(color: disabled ? .clear : palette.brand.opacity(0.3), radius: 12, y: 6)
        }
        .buttonStyle(MemberPressStyle())
        .disabled(isLoading || isMissingRequiredFields)
        .padding(.top, 4)
        .animation(.easeOut(duration: 0.2), value: disabled)
    }

    @ViewBuilder
    private var legalNotice: some View {
        if termsURL != nil || privacyPolicyURL != nil {
            VStack(spacing: 6) {
                Text("By creating an account, you agree to the studio policies.")
                HStack(spacing: 16) {
                    if let termsURL {
                        Link("Terms", destination: termsURL)
                    }
                    if let privacyPolicyURL {
                        Link("Privacy policy", destination: privacyPolicyURL)
                    }
                }
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
            }
            .font(NativeTypographyResolver.font(for: .caption, typography: typography))
            .foregroundStyle(Color(studioHex: theme.textMutedHex))
            .multilineTextAlignment(.center)
        }
    }

    private func validateRegistration() -> Bool {
        guard password.count >= 8 else {
            validationError = "Use at least 8 characters for your password."
            return false
        }
        guard password == passwordConfirmation else {
            validationError = "The passwords do not match."
            return false
        }
        guard email.contains("@") else {
            validationError = "Enter a valid email address."
            return false
        }
        return true
    }

    private enum NativeFieldBehavior {
        case standard
        case email
        case phone
    }

    private func nativeTextField(
        label: String,
        placeholder: String,
        text: Binding<String>,
        behavior: NativeFieldBehavior = .standard,
        field: NativeLoginField
    ) -> some View {
        let palette = palette
        return VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(palette.muted)

            Group {
                switch behavior {
                case .standard:
                    TextField(placeholder, text: text)
                case .email:
                    TextField(placeholder, text: text)
                        .modifier(NativeEmailFieldBehavior())
                case .phone:
                    TextField(placeholder, text: text)
                        .modifier(NativePhoneFieldBehavior())
                }
            }
            .focused($focusedField, equals: field)
            .submitLabel(.next)
            .onSubmit { focusedField = field == .email && !isRegistering ? .password : nextField(after: field) }
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(palette.ink)
            .tint(palette.deep)
            .padding(.horizontal, 16)
            .frame(height: 54)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(palette.canvas))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(focusedField == field ? palette.brand : palette.line, lineWidth: focusedField == field ? 2 : 1)
            )
            .animation(.easeOut(duration: 0.15), value: focusedField)
        }
        .id(field)
    }

    private func nativeSecureField(label: String, placeholder: String, text: Binding<String>, field: NativeLoginField) -> some View {
        let palette = palette
        return VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(palette.muted)

            SecureField(placeholder, text: text)
                .focused($focusedField, equals: field)
                .submitLabel(field == .password && !isRegistering ? .go : .next)
                .onSubmit {
                    if field == .password && !isRegistering {
                        focusedField = nil
                        guard !isMissingRequiredFields, !isLoading else { return }
                        Task { await onSignIn(email.trimmingCharacters(in: .whitespacesAndNewlines), password) }
                    } else {
                        focusedField = nextField(after: field)
                    }
                }
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(palette.ink)
                .tint(palette.deep)
                .padding(.horizontal, 16)
                .frame(height: 54)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(palette.canvas))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(focusedField == field ? palette.brand : palette.line, lineWidth: focusedField == field ? 2 : 1)
                )
                .animation(.easeOut(duration: 0.15), value: focusedField)
        }
        .id(field)
    }

    private func nextField(after field: NativeLoginField) -> NativeLoginField? {
        let order: [NativeLoginField] = isRegistering
            ? [.firstName, .lastName, .email, .phone, .password, .confirmation]
            : [.email, .password]
        guard let index = order.firstIndex(of: field), index + 1 < order.count else { return nil }
        return order[index + 1]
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

private struct NativePhoneFieldBehavior: ViewModifier {
    func body(content: Content) -> some View {
#if os(iOS)
        content
            .keyboardType(.phonePad)
            .textContentType(.telephoneNumber)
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

public struct NativeRegistrationPreviewScreen: View {
    @State private var subdomain: String
    private let displayName: String
    private let theme: StudioTheme

    public init(displayName: String, studioSubdomain: String, theme: StudioTheme) {
        _subdomain = State(initialValue: studioSubdomain)
        self.displayName = displayName
        self.theme = theme
    }

    public var body: some View {
        NativeLoginView(
            subdomain: $subdomain,
            studioName: displayName,
            appDisplayName: displayName,
            logoURL: theme.logoURL,
            theme: theme,
            typography: .currentDefault,
            isLoading: false,
            errorMessage: nil,
            privacyPolicyURL: URL(string: "https://www.thecurrent.app/privacy"),
            termsURL: URL(string: "https://www.thecurrent.app/terms"),
            initialMode: .registration,
            onBack: nil,
            onSignIn: { _, _ in },
            onRegister: { _ in }
        )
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
