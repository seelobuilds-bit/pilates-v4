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
}

@MainActor
public final class SessionStore: ObservableObject {
    @Published public private(set) var role: AppRole?
    @Published public private(set) var token: String?

    public init(role: AppRole? = nil, token: String? = nil) {
        self.role = role
        self.token = token
    }

    public func startSession(role: AppRole, token: String) {
        self.role = role
        self.token = token
    }

    public func endSession() {
        role = nil
        token = nil
    }
}

public struct NativeAppHostView: View {
    @StateObject private var configStore: StudioAppConfigStore
    @StateObject private var sessionStore: SessionStore
    @State private var studioSubdomain: String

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
    }

    public var body: some View {
        Group {
            if let role = sessionStore.role {
                SwiftUIAppShell(role: role, theme: configStore.theme, typography: configStore.typography, features: configStore.features)
                    .task(id: sessionStore.token) {
                        if let token = sessionStore.token {
                            await configStore.loadAuthenticatedConfig(token: token)
                        }
                    }
            } else {
                NativePreloginBootstrapView(
                    subdomain: $studioSubdomain,
                    store: configStore
                )
            }
        }
        .background(Color(studioHex: configStore.theme.canvasColorHex).ignoresSafeArea())
    }
}

struct NativePreloginBootstrapView: View {
    @Binding var subdomain: String
    @ObservedObject var store: StudioAppConfigStore

    var body: some View {
        VStack(spacing: 18) {
            Text("CURRENT")
                .font(.system(size: 28, weight: .black))
                .foregroundStyle(Color(studioHex: store.theme.textPrimaryHex))

            VStack(alignment: .leading, spacing: 12) {
                Text("Studio subdomain")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Color(studioHex: store.theme.textMutedHex))

                TextField("coastal-motion", text: $subdomain)
                    .padding(14)
                    .background(Color(studioHex: store.theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(Color(studioHex: store.theme.subtleColorHex), lineWidth: 1)
                    )

                Button {
                    Task {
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
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Color(studioHex: store.theme.primaryColorHex))
                }

                if let errorMessage = store.errorMessage {
                    Text(errorMessage)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(.red)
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
