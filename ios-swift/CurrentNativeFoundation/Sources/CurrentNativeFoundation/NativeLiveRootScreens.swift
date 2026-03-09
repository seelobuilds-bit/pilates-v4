#if canImport(SwiftUI)
import SwiftUI

public struct NativeAuthenticatedContext: Sendable {
    public let baseURL: URL
    public let token: String

    public init(baseURL: URL, token: String) {
        self.baseURL = baseURL
        self.token = token
    }
}

struct OwnerScheduleLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerScheduleStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            OwnerScheduleRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.ownerSchedule(), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct TeacherScheduleLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherScheduleStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            TeacherScheduleRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.teacherSchedule(), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct OwnerReportsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerReportsStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerReportsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            OwnerReportsRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.ownerReports(), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct InboxLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    let title: String
    let summary: String
    @StateObject private var store: InboxStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography, title: String, summary: String) {
        self.context = context
        self.theme = theme
        self.typography = typography
        self.title = title
        self.summary = summary
        _store = StateObject(wrappedValue: InboxStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(title: title, summary: summary)
        }) {
            InboxRootScreen(snapshot: store.snapshot ?? InboxSnapshot(title: title, summary: summary, threads: []), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load(title: title, summary: summary) } }
    }
}

struct ClientBookingsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientBookingsStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientBookingsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ClientBookingsRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.clientBookings(), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct ClientPlansLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientPlansStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientPlansStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            PlansRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.clientPlans(), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct LiveProfileScreen: View {
    let role: AppRole
    let user: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let theme: StudioTheme
    let typography: StudioTypography
    let onSignOut: (() -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                ProfileRootScreen(
                    snapshot: snapshot,
                    theme: theme,
                    typography: typography
                )

                if let onSignOut {
                    Button(action: onSignOut) {
                        Text("Sign out")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Color(studioHex: theme.primaryColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 28)
                }
            }
            .padding(.top, 28)
        }
    }

    private var snapshot: ProfileSnapshot {
        let fullName = [user?.firstName, user?.lastName]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        let displayName = fullName.isEmpty ? "Account" : fullName
        let studioName = user?.studio.name ?? appMetadata?.appDisplayName ?? "Current"
        let support = appMetadata?.supportEmail ?? "admin@thecurrent.app"

        switch role {
        case .owner:
            return ProfileSnapshot(
                title: "Studio profile",
                summary: "Account and studio settings at a glance.",
                items: [
                    .init(id: "owner-account", label: "Account", value: "\(displayName) • \(user?.email ?? "")"),
                    .init(id: "owner-studio", label: "Studio", value: studioName),
                    .init(id: "owner-support", label: "Support", value: support),
                    .init(id: "owner-brand", label: "Branding", value: "Accent, fonts, logos"),
                ],
                actions: [
                    .init(title: "Open branding", subtitle: "Theme, fonts, app assets"),
                    .init(title: "Review settings", subtitle: "Modules, integrations, website"),
                ]
            )
        case .teacher:
            return ProfileSnapshot(
                title: "Teacher profile",
                summary: "Availability, account, and day-to-day preferences.",
                items: [
                    .init(id: "teacher-account", label: "Account", value: "\(displayName) • \(user?.email ?? "")"),
                    .init(id: "teacher-studio", label: "Studio", value: studioName),
                    .init(id: "teacher-support", label: "Support", value: support),
                ],
                actions: [
                    .init(title: "Update availability", subtitle: "Keep schedule swaps accurate"),
                    .init(title: "Manage notifications", subtitle: "Inbox and class alerts"),
                ]
            )
        case .client:
            return ProfileSnapshot(
                title: "My profile",
                summary: "Account, plans, and payment settings.",
                items: [
                    .init(id: "client-account", label: "Account", value: "\(displayName) • \(user?.email ?? "")"),
                    .init(id: "client-studio", label: "Studio", value: studioName),
                    .init(id: "client-credits", label: "Credits", value: user?.credits.map(String.init) ?? "0"),
                ],
                actions: [
                    .init(title: "Manage payment methods", subtitle: "Billing and plan settings"),
                    .init(title: "Edit preferences", subtitle: "Notifications and profile info"),
                ]
            )
        }
    }
}

struct TeacherGrowthLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherGrowthStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherGrowthStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            GrowthAcademyRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.teacherGrowthAcademy(), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct TeacherClassFlowsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherClassFlowsStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherClassFlowsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ClassFlowsRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.teacherClassFlows(), theme: theme, typography: typography)
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct NativeLoadableContainer<Content: View>: View {
    let isLoading: Bool
    let errorMessage: String?
    let theme: StudioTheme
    let typography: StudioTypography
    let retry: () async -> Void
    @ViewBuilder let content: Content

    var body: some View {
        ZStack {
            content
            if isLoading {
                ProgressView()
                    .tint(Color(studioHex: theme.primaryColorHex))
                    .controlSize(.large)
            }
        }
        .overlay(alignment: .top) {
            if let errorMessage, !errorMessage.isEmpty {
                HStack(spacing: 12) {
                    Text(errorMessage)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Spacer()
                    Button("Retry") {
                        Task { await retry() }
                    }
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .buttonStyle(.plain)
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                }
                .padding(14)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                )
                .padding(.horizontal, 20)
                .padding(.top, 12)
            }
        }
    }
}
#endif
