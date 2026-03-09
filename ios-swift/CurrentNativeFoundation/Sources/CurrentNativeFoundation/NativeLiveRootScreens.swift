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
