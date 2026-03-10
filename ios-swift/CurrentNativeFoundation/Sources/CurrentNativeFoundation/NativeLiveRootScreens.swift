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
    @State private var selectedSession: NativeScheduleBlock?
    @State private var selectedDate = Date()

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(date: selectedDate)
            }) {
                VStack(spacing: 0) {
                    NativeDayNavigator(
                        selectedDate: $selectedDate,
                        theme: theme,
                        typography: typography,
                        onSelectDate: { date in
                            await store.load(date: date)
                        }
                    )

                    OwnerScheduleRootScreen(
                        snapshot: store.snapshot ?? NativePreviewDataFactory.ownerSchedule(),
                        theme: theme,
                        typography: typography,
                        onOpenSession: { selectedSession = $0 }
                    )
                    .navigationDestination(item: $selectedSession) { block in
                        ScheduleDetailLiveScreen(
                            context: context,
                            role: .owner,
                            sessionId: block.id,
                            titleFallback: block.title,
                            theme: theme,
                            typography: typography
                        )
                    }
                }
                .refreshable {
                    await store.load(date: selectedDate)
                }
            }
        }
        .task { if store.snapshot == nil { await store.load(date: selectedDate) } }
    }
}

struct TeacherScheduleLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherScheduleStore
    @State private var selectedSession: NativeScheduleBlock?
    @State private var selectedDate = Date()

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(date: selectedDate)
            }) {
                VStack(spacing: 0) {
                    NativeDayNavigator(
                        selectedDate: $selectedDate,
                        theme: theme,
                        typography: typography,
                        onSelectDate: { date in
                            await store.load(date: date)
                        }
                    )

                    TeacherScheduleRootScreen(
                        snapshot: store.snapshot ?? NativePreviewDataFactory.teacherSchedule(),
                        theme: theme,
                        typography: typography,
                        onOpenSession: { selectedSession = $0 }
                    )
                    .navigationDestination(item: $selectedSession) { block in
                        ScheduleDetailLiveScreen(
                            context: context,
                            role: .teacher,
                            sessionId: block.id,
                            titleFallback: block.title,
                            theme: theme,
                            typography: typography
                        )
                    }
                }
                .refreshable {
                    await store.load(date: selectedDate)
                }
            }
        }
        .task { if store.snapshot == nil { await store.load(date: selectedDate) } }
    }
}

struct ScheduleDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let sessionId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ScheduleDetailStore

    init(context: NativeAuthenticatedContext, role: AppRole, sessionId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.role = role
        self.sessionId = sessionId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ScheduleDetailStore(baseURL: context.baseURL, token: context.token, sessionId: sessionId))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if let response = store.response {
                        let session = response.session
                        NativeHeroCard(
                            eyebrow: role == .teacher ? "Teaching" : "Class detail",
                            title: session.classType.name,
                            summary: "\(NativeLiveMapper.dayLabel(session.startTime)) • \(NativeLiveMapper.timeLabel(session.startTime))-\(NativeLiveMapper.timeLabel(session.endTime))",
                            theme: theme,
                            typography: typography,
                            trailingDetail: session.location.name
                        )

                        NativeSection(title: "Overview", theme: theme) {
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                NativeMetricPanelCard(metric: .init(id: "booked", title: "Booked", value: "\(session.bookedCount)", detail: "\(session.remainingSpots) spots left", tone: .active), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "waitlist", title: "Waitlist", value: "\(session.waitlistCount)", detail: "Capacity \(session.capacity)", tone: .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "confirmed", title: "Confirmed", value: "\(session.bookingSummary.confirmed)", detail: "Pending \(session.bookingSummary.pending)", tone: .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "cancelled", title: "Cancelled", value: "\(session.bookingSummary.cancelled)", detail: "No-shows \(session.bookingSummary.noShow)", tone: .warning), theme: theme, typography: typography)
                            }
                        }

                        NativeSection(title: "Details", theme: theme) {
                            VStack(spacing: 12) {
                                NativeProfileItemCard(item: .init(id: "teacher", label: "Teacher", value: "\(session.teacher.firstName) \(session.teacher.lastName)"), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                NativeProfileItemCard(item: .init(id: "location", label: "Location", value: session.location.name), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                NativeProfileItemCard(item: .init(id: "duration", label: "Duration", value: "\(session.classType.duration) min"), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                if let notes = session.notes, !notes.isEmpty {
                                    NativeProfileItemCard(item: .init(id: "notes", label: "Notes", value: notes), theme: theme)
                                        .environment(\.nativeTypography, typography)
                                }
                            }
                        }

                        if let recentBookings = response.recentBookings, !recentBookings.isEmpty {
                            NativeSection(title: "Recent bookings", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(recentBookings.prefix(6)) { booking in
                                        NativeRecentBookingCard(booking: booking, theme: theme, typography: typography)
                                    }
                                }
                            }
                        }
                    } else {
                        NativeHeroCard(
                            eyebrow: "Class detail",
                            title: titleFallback,
                            summary: "Loading class information…",
                            theme: theme,
                            typography: typography,
                            trailingDetail: nil
                        )
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(store.response?.session.classType.name ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.response == nil { await store.load() } }
    }
}

struct OwnerReportsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerReportsStore
    @State private var selectedDays = 1

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerReportsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(days: selectedDays)
        }) {
            VStack(spacing: 0) {
                NativeQuickRangeSelector(
                    selectedDays: $selectedDays,
                    theme: theme,
                    typography: typography,
                    options: [1, 7, 30],
                    onSelect: { days in
                        await store.load(days: days)
                    }
                )

                OwnerReportsRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.ownerReports(), theme: theme, typography: typography)
            }
            .refreshable {
                await store.load(days: selectedDays)
            }
        }
        .task { if store.snapshot == nil { await store.load(days: selectedDays) } }
    }
}

struct InboxLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let theme: StudioTheme
    let typography: StudioTypography
    let title: String
    let summary: String
    @StateObject private var store: InboxStore
    @State private var selectedThread: NativeConversationPreview?
    @State private var searchText = ""
    @State private var unreadOnly = false

    init(context: NativeAuthenticatedContext, role: AppRole, theme: StudioTheme, typography: StudioTypography, title: String, summary: String) {
        self.context = context
        self.role = role
        self.theme = theme
        self.typography = typography
        self.title = title
        self.summary = summary
        _store = StateObject(wrappedValue: InboxStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(title: title, summary: summary)
            }) {
                InboxThreadListScreen(
                    snapshot: store.snapshot ?? InboxSnapshot(title: title, summary: summary, threads: []),
                    theme: theme,
                    typography: typography,
                    searchText: $searchText,
                    showUnreadOnly: $unreadOnly,
                    onOpenThread: { selectedThread = $0 }
                )
                .navigationDestination(item: $selectedThread) { thread in
                    InboxThreadLiveScreen(
                        context: context,
                        role: role,
                        initialThread: thread,
                        theme: theme,
                        typography: typography
                    )
                }
                .refreshable {
                    await store.load(title: title, summary: summary)
                }
            }
        }
        .task { if store.snapshot == nil { await store.load(title: title, summary: summary) } }
    }
}

struct InboxThreadLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let initialThread: NativeConversationPreview
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: InboxThreadStore
    @State private var composerText = ""
    @State private var selectedChannel: NativeInboxChannel
    @State private var subject = ""
    @FocusState private var composerFocused: Bool

    init(context: NativeAuthenticatedContext, role: AppRole, initialThread: NativeConversationPreview, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.role = role
        self.initialThread = initialThread
        self.theme = theme
        self.typography = typography
        let availableChannels: [NativeInboxChannel] = role == .client ? [.chat] : [.chat, .email, .sms]
        _selectedChannel = State(initialValue: availableChannels.first ?? .chat)
        _store = StateObject(
            wrappedValue: InboxThreadStore(
                baseURL: context.baseURL,
                token: context.token,
                role: role,
                clientId: role == .client ? nil : initialThread.id
            )
        )
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView(showsIndicators: false) {
                        VStack(alignment: .leading, spacing: 14) {
                            NativeHeroCard(
                                eyebrow: "Thread",
                                title: store.snapshot?.threadTitle ?? initialThread.title,
                                summary: store.snapshot?.threadSummary ?? initialThread.preview,
                                theme: theme,
                                typography: typography,
                                trailingDetail: role == .client ? "Chat with your studio" : "Chat, email, or SMS"
                            )

                            VStack(spacing: 12) {
                                ForEach(store.snapshot?.messages ?? []) { message in
                                    NativeThreadMessageBubble(message: message, theme: theme, typography: typography)
                                        .id(message.id)
                                }
                            }
                        }
                        .padding(.horizontal, 20)
                        .padding(.top, 20)
                        .padding(.bottom, 12)
                    }
                    .onChange(of: store.snapshot?.messages.last?.id) { _, latestId in
                        guard let latestId else { return }
                        withAnimation(.easeInOut(duration: 0.2)) {
                            proxy.scrollTo(latestId, anchor: .bottom)
                        }
                    }
                }

                NativeComposerBar(
                    role: role,
                    availableChannels: store.snapshot?.availableChannels ?? (role == .client ? [.chat] : [.chat, .email, .sms]),
                    selectedChannel: $selectedChannel,
                    subject: $subject,
                    message: $composerText,
                    isComposerFocused: $composerFocused,
                    isSending: store.isSending,
                    theme: theme,
                    typography: typography,
                    onSend: {
                        let succeeded = await store.send(
                            message: composerText,
                            channel: selectedChannel,
                            subject: selectedChannel == .email ? subject : nil
                        )
                        if succeeded {
                            composerText = ""
                            if selectedChannel != .email {
                                subject = ""
                            }
                        }
                    }
                )
            }
        }
        .navigationTitle(store.snapshot?.threadTitle ?? initialThread.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct ClientBookingsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientBookingsStore
    @State private var selectedDate = Date()

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientBookingsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(availableDate: selectedDate)
        }) {
            VStack(spacing: 0) {
                ClientBookingsRootScreen(
                    snapshot: store.snapshot ?? NativePreviewDataFactory.clientBookings(),
                    theme: theme,
                    typography: typography,
                    mutatingCardId: store.mutatingCardId,
                    selectedDate: selectedDate,
                    onSelectDate: { date in
                        selectedDate = date
                        await store.load(availableDate: date)
                    },
                    onBookingAction: { card in
                        Task {
                            switch card.actionKind {
                            case .book:
                                _ = await store.book(classSessionId: card.id)
                                await store.load(availableDate: selectedDate)
                            case .cancel:
                                _ = await store.cancel(bookingId: card.id)
                                await store.load(availableDate: selectedDate)
                            case .none:
                                break
                            }
                        }
                    }
                )
            }
            .refreshable {
                await store.load(availableDate: selectedDate)
            }
        }
        .task { if store.snapshot == nil { await store.load(availableDate: selectedDate) } }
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
            PlansRootScreen(
                snapshot: store.snapshot ?? NativePreviewDataFactory.clientPlans(),
                theme: theme,
                typography: typography,
                mutatingPlanId: store.mutatingPlanId,
                onPlanAction: { plan in
                    Task {
                        guard plan.actionKind == .cancel else { return }
                        _ = await store.cancel(planId: plan.id)
                    }
                }
            )
            .refreshable {
                await store.load()
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct ClientVaultLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultStore
    @State private var selectedCourse: NativeLibraryCard?
    @State private var searchText = ""

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientVaultStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                VaultRootScreen(
                    snapshot: filteredVaultSnapshot,
                    theme: theme,
                    typography: typography,
                    searchText: $searchText,
                    onOpenCourse: { selectedCourse = $0 }
                )
                .navigationDestination(item: $selectedCourse) { course in
                    ClientVaultDetailLiveScreen(
                        context: context,
                        course: course,
                        theme: theme,
                        typography: typography
                    )
                }
                .refreshable {
                    await store.load()
                }
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }

    private var filteredVaultSnapshot: VaultSnapshot {
        let base = store.snapshot ?? NativePreviewDataFactory.clientVault()
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return base }

        let matches: (NativeLibraryCard) -> Bool = { card in
            [card.title, card.subtitle, card.category, card.progressLabel ?? ""]
                .joined(separator: " ")
                .lowercased()
                .contains(query)
        }

        return VaultSnapshot(
            continueTitle: base.continueTitle,
            continueSubtitle: base.continueSubtitle,
            featured: base.featured.filter(matches),
            library: base.library.filter(matches)
        )
    }
}

struct WorkspaceLiveScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext?
    let features: FeatureAvailability
    let theme: StudioTheme
    let typography: StudioTypography
    @State private var selectedModule: NativeModuleCard?
    @State private var searchText = ""

    private var snapshot: WorkspaceSnapshot {
        let base = NativeWorkspaceFactory.snapshot(for: role, features: features)
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return base }

        let filteredModules = base.modules.filter { module in
            [module.title, module.subtitle]
                .joined(separator: " ")
                .lowercased()
                .contains(query)
        }

        return WorkspaceSnapshot(
            title: base.title,
            summary: base.summary,
            modules: filteredModules
        )
    }

    var body: some View {
        NavigationStack {
            WorkspaceRootScreen(
                snapshot: snapshot,
                theme: theme,
                typography: typography,
                searchText: $searchText,
                onOpenModule: { selectedModule = $0 }
            )
            .navigationDestination(item: $selectedModule) { module in
                WorkspaceModuleLiveScreen(role: role, context: context, module: module, theme: theme, typography: typography)
            }
        }
    }
}

private struct WorkspaceModuleLiveScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext?
    let module: NativeModuleCard
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        if let context, let liveMode = liveMode {
            switch liveMode {
            case .teacherInbox:
                InboxLiveScreen(context: context, role: .teacher, theme: theme, typography: typography, title: "Inbox", summary: "Unread and most recent conversations first.")
            default:
                WorkspaceEntityListLiveScreen(context: context, module: module, mode: liveMode, theme: theme, typography: typography)
            }
        } else {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: module.title,
                        summary: module.subtitle,
                        theme: theme,
                        typography: typography,
                        trailingDetail: module.systemImage.replacingOccurrences(of: ".fill", with: "").replacingOccurrences(of: ".", with: " ")
                    )

                    NativeSection(title: "What lives here", theme: theme) {
                        VStack(spacing: 12) {
                            NativeProfileItemCard(item: .init(id: "module-role", label: "Role", value: roleLabel), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "module-focus", label: "Focus", value: module.subtitle), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "module-status", label: "Status", value: "Ready for deeper native build"), theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            .navigationTitle(module.title)
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
        }
    }

    private var liveMode: WorkspaceEntityListLiveScreen.Mode? {
        switch (role, module.id) {
        case (.owner, "clients"): return .clients
        case (.owner, "teachers"): return .teachers
        case (.owner, "classes"): return .classes
        case (.owner, "locations"): return .locations
        case (.owner, "marketing"): return .marketing
        case (.owner, "leaderboards"): return .leaderboards
        case (.owner, "store"): return .store
        case (.owner, "invoices"): return .invoices
        case (.owner, "vault"): return .vault
        case (.owner, "employees"): return .employees
        case (.teacher, "teacher-inbox"): return .teacherInbox
        case (.teacher, "leaderboards"): return .leaderboards
        case (.teacher, "teacher-vault"): return .teacherVault
        case (.teacher, "teacher-invoices"): return .teacherInvoices
        case (.teacher, "teacher-timeoff"): return .teacherTimeOff
        case (.client, "client-vault"): return .clientVault
        case (.client, "client-store"): return .store
        case (.client, "client-leaderboards"): return .leaderboards
        default: return nil
        }
    }

    private var roleLabel: String {
        switch role {
        case .owner: return "Studio owner"
        case .teacher: return "Teacher"
        case .client: return "Client"
        }
    }
}

private struct WorkspaceEntityListLiveScreen: View {
    enum Mode {
        case clients, teachers, classes, locations, marketing, leaderboards, store, invoices, vault, clientVault, employees, teacherInbox, teacherVault, teacherInvoices, teacherTimeOff
    }

    private enum DetailRoute: Hashable, Identifiable {
        case client(String, String)
        case teacher(String, String)
        case classType(String, String)
        case location(String, String)
        case invoice(String, String)
        case storeProduct(String, String)
        case vaultCourse(String, String)
        case campaign(String, String)
        case automation(String, String)
        case leaderboard(String, String)

        var id: String {
            switch self {
            case let .client(id, _): return "client-\(id)"
            case let .teacher(id, _): return "teacher-\(id)"
            case let .classType(id, _): return "class-\(id)"
            case let .location(id, _): return "location-\(id)"
            case let .invoice(id, _): return "invoice-\(id)"
            case let .storeProduct(id, _): return "store-\(id)"
            case let .vaultCourse(id, _): return "vault-\(id)"
            case let .campaign(id, _): return "campaign-\(id)"
            case let .automation(id, _): return "automation-\(id)"
            case let .leaderboard(id, _): return "leaderboard-\(id)"
            }
        }

        var title: String {
            switch self {
            case let .client(_, title), let .teacher(_, title), let .classType(_, title), let .location(_, title), let .invoice(_, title), let .storeProduct(_, title), let .vaultCourse(_, title), let .campaign(_, title), let .automation(_, title), let .leaderboard(_, title):
                return title
            }
        }
    }

    let context: NativeAuthenticatedContext
    let module: NativeModuleCard
    let mode: Mode
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var entityStore: WorkspaceEntityListStore
    @StateObject private var vaultStore: TeacherVaultStore
    @StateObject private var invoiceStore: TeacherInvoicesStore
    @State private var selectedDetail: DetailRoute?
    @State private var searchText = ""

    init(context: NativeAuthenticatedContext, module: NativeModuleCard, mode: Mode, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.module = module
        self.mode = mode
        self.theme = theme
        self.typography = typography
        _entityStore = StateObject(wrappedValue: WorkspaceEntityListStore(baseURL: context.baseURL, token: context.token, moduleId: module.id))
        _vaultStore = StateObject(wrappedValue: TeacherVaultStore(baseURL: context.baseURL, token: context.token))
        _invoiceStore = StateObject(wrappedValue: TeacherInvoicesStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: isLoading, errorMessage: errorMessage, theme: theme, typography: typography, retry: {
            await load()
        }) {
            if mode == .employees {
                OwnerEmployeesLiveScreen(context: context, theme: theme, typography: typography)
            } else if mode == .clientVault {
                ClientVaultLiveScreen(context: context, theme: theme, typography: typography)
            } else if mode == .teacherTimeOff {
                TeacherTimeOffLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if mode == .teacherVault {
                        let snapshot = vaultStore.snapshot ?? NativePreviewDataFactory.clientVault()
                        NativeHeroCard(
                            eyebrow: "Workspace",
                            title: "Vault",
                            summary: snapshot.continueSubtitle,
                            theme: theme,
                            typography: typography,
                            trailingDetail: countLabel(for: snapshot.library.count)
                        )

                        NativeSection(title: "Courses", theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(snapshot.library) { course in
                                    Button {
                                        selectedDetail = .vaultCourse(course.id, course.title)
                                    } label: {
                                        NativeLibraryCardView(item: course, theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    } else {
                        let snapshot = filteredSnapshot(invoiceStore.snapshot ?? entityStore.snapshot ?? fallbackSnapshot)
                        NativeHeroCard(
                            eyebrow: "Workspace",
                            title: snapshot.title,
                            summary: snapshot.summary,
                            theme: theme,
                            typography: typography,
                            trailingDetail: countLabel(for: snapshot.rows.count)
                        )

                        NativeSearchField(
                            placeholder: searchPlaceholder,
                            text: $searchText,
                            theme: theme,
                            typography: typography
                        )

                        NativeSection(title: sectionTitle, theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(snapshot.rows) { row in
                                    Button {
                                        selectedDetail = detailRoute(for: row)
                                    } label: {
                                        NativeEntityListRowCard(row: row, theme: theme, typography: typography)
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(detailRoute(for: row) == nil)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            }
        }
        .navigationTitle(module.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .navigationDestination(item: $selectedDetail) { route in
            switch route {
            case let .client(id, title):
                ClientEntityDetailLiveScreen(context: context, clientId: id, titleFallback: title, theme: theme, typography: typography)
            case let .teacher(id, title):
                TeacherEntityDetailLiveScreen(context: context, teacherId: id, titleFallback: title, theme: theme, typography: typography)
            case let .classType(id, title):
                ClassTypeEntityDetailLiveScreen(context: context, classTypeId: id, titleFallback: title, theme: theme, typography: typography)
            case let .location(id, title):
                LocationEntityDetailLiveScreen(context: context, locationId: id, titleFallback: title, theme: theme, typography: typography)
            case let .invoice(id, title):
                InvoiceEntityDetailLiveScreen(context: context, invoiceId: id, titleFallback: title, theme: theme, typography: typography)
            case let .storeProduct(id, title):
                StoreProductEntityDetailLiveScreen(context: context, studioProductId: id, titleFallback: title, theme: theme, typography: typography)
            case let .vaultCourse(id, title):
                VaultCourseEntityDetailLiveScreen(context: context, courseId: id, titleFallback: title, theme: theme, typography: typography)
            case let .campaign(id, title):
                CampaignEntityDetailLiveScreen(context: context, campaignId: id, titleFallback: title, theme: theme, typography: typography)
            case let .automation(id, title):
                AutomationEntityDetailLiveScreen(context: context, automationId: id, titleFallback: title, theme: theme, typography: typography)
            case let .leaderboard(id, title):
                LeaderboardEntityDetailLiveScreen(context: context, leaderboardId: id, titleFallback: title, theme: theme, typography: typography)
            }
        }
        .task { await loadIfNeeded() }
    }

    private var isLoading: Bool {
        switch mode {
        case .clientVault, .employees, .teacherTimeOff:
            return false
        case .teacherVault: return vaultStore.isLoading
        case .teacherInvoices: return invoiceStore.isLoading
        default: return entityStore.isLoading
        }
    }

    private var errorMessage: String? {
        switch mode {
        case .clientVault, .employees, .teacherTimeOff:
            return nil
        case .teacherVault: return vaultStore.errorMessage
        case .teacherInvoices: return invoiceStore.errorMessage
        default: return entityStore.errorMessage
        }
    }

    private func load() async {
        switch mode {
        case .clientVault, .employees, .teacherTimeOff:
            break
        case .teacherVault:
            await vaultStore.load()
        case .teacherInvoices:
            await invoiceStore.load()
        default:
            await entityStore.load()
        }
    }

    private func loadIfNeeded() async {
        switch mode {
        case .clientVault, .employees, .teacherTimeOff:
            break
        case .teacherVault:
            if vaultStore.snapshot == nil { await vaultStore.load() }
        case .teacherInvoices:
            if invoiceStore.snapshot == nil { await invoiceStore.load() }
        case .clients, .teachers, .classes, .locations, .marketing, .leaderboards, .store, .invoices, .vault, .teacherInbox:
            if entityStore.snapshot == nil { await entityStore.load() }
        }
    }

    private var fallbackSnapshot: NativeEntityListSnapshot {
        NativeEntityListSnapshot(title: module.title, summary: module.subtitle, rows: [])
    }

    private var sectionTitle: String {
        switch mode {
        case .clientVault: return "Courses"
        case .teacherVault: return "Courses"
        case .teacherInbox: return "Threads"
        default: return "Directory"
        }
    }

    private var searchPlaceholder: String {
        switch mode {
        case .clients: return "Search clients"
        case .teachers: return "Search teachers"
        case .classes: return "Search classes"
        case .locations: return "Search locations"
        case .marketing: return "Search campaigns"
        case .leaderboards: return "Search leaderboards"
        case .store: return "Search products"
        case .invoices, .teacherInvoices: return "Search invoices"
        case .vault, .clientVault, .teacherVault: return "Search courses"
        case .teacherInbox: return "Search conversations"
        case .employees: return "Search requests"
        case .teacherTimeOff: return "Search requests"
        }
    }

    private func filteredSnapshot(_ snapshot: NativeEntityListSnapshot) -> NativeEntityListSnapshot {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return snapshot }

        let filteredRows = snapshot.rows.filter { row in
            [row.title, row.subtitle, row.detail, row.badge ?? ""]
                .joined(separator: " ")
                .lowercased()
                .contains(query)
        }

        return NativeEntityListSnapshot(
            title: snapshot.title,
            summary: snapshot.summary,
            rows: filteredRows
        )
    }

    private func countLabel(for count: Int) -> String {
        switch mode {
        case .clients: return count == 1 ? "1 client" : "\(count) clients"
        case .teachers: return count == 1 ? "1 teacher" : "\(count) teachers"
        case .classes: return count == 1 ? "1 type" : "\(count) types"
        case .locations: return count == 1 ? "1 location" : "\(count) locations"
        case .marketing: return count == 1 ? "1 item" : "\(count) items"
        case .leaderboards: return count == 1 ? "1 leaderboard" : "\(count) leaderboards"
        case .store: return count == 1 ? "1 product" : "\(count) products"
        case .invoices: return count == 1 ? "1 invoice" : "\(count) invoices"
        case .vault: return count == 1 ? "1 course" : "\(count) courses"
        case .clientVault: return count == 1 ? "1 course" : "\(count) courses"
        case .employees: return count == 1 ? "1 request" : "\(count) requests"
        case .teacherInbox: return count == 1 ? "1 thread" : "\(count) threads"
        case .teacherVault: return count == 1 ? "1 course" : "\(count) courses"
        case .teacherInvoices: return count == 1 ? "1 invoice" : "\(count) invoices"
        case .teacherTimeOff: return count == 1 ? "1 request" : "\(count) requests"
        }
    }

    private func detailRoute(for row: NativeEntityListRow) -> DetailRoute? {
        switch mode {
        case .clients:
            return .client(row.id, row.title)
        case .teachers:
            return .teacher(row.id, row.title)
        case .classes:
            return .classType(row.id, row.title)
        case .locations:
            return .location(row.id, row.title)
        case .store:
            return .storeProduct(row.id, row.title)
        case .invoices, .teacherInvoices:
            return .invoice(row.id, row.title)
        case .vault:
            return .vaultCourse(row.id, row.title)
        case .marketing:
            if row.id.hasPrefix("campaign-") {
                return .campaign(String(row.id.dropFirst("campaign-".count)), row.title)
            }
            if row.id.hasPrefix("automation-") {
                return .automation(String(row.id.dropFirst("automation-".count)), row.title)
            }
            return nil
        case .leaderboards:
            return .leaderboard(row.id, row.title)
        default:
            return nil
        }
    }
}

private struct OwnerEmployeesLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerEmployeesStore
    @State private var processingError: String?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerEmployeesStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    let snapshot = store.snapshot ?? NativePreviewDataFactory.ownerEmployees()

                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: snapshot.title,
                        summary: snapshot.summary,
                        theme: theme,
                        typography: typography,
                        trailingDetail: "Time off and payroll"
                    )

                    NativeSection(title: "At a glance", theme: theme) {
                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                            ForEach(snapshot.metrics) { metric in
                                NativeMetricPanelCard(metric: metric, theme: theme, typography: typography)
                            }
                        }
                    }

                    NativeSection(title: "Pending requests", theme: theme) {
                        VStack(spacing: 12) {
                            if snapshot.pendingRequests.isEmpty {
                                NativeProfileItemCard(item: .init(id: "employees-none", label: "Nothing pending", value: "No time-off approvals need attention right now."), theme: theme)
                                    .environment(\.nativeTypography, typography)
                            } else {
                                ForEach(snapshot.pendingRequests) { request in
                                    VStack(spacing: 10) {
                                        NativeEntityListRowCard(
                                            row: .init(id: request.id, title: request.title, subtitle: request.subtitle, detail: request.detail, badge: request.badge),
                                            theme: theme,
                                            typography: typography
                                        )

                                        HStack(spacing: 10) {
                                            Button("Reject") {
                                                Task {
                                                    let ok = await store.updateRequest(request.id, action: "REJECT")
                                                    if !ok { processingError = store.errorMessage }
                                                }
                                            }
                                            .buttonStyle(.plain)
                                            .frame(maxWidth: .infinity)
                                            .padding(.vertical, 12)
                                            .background(Color(studioHex: theme.surfaceColorHex))
                                            .clipShape(Capsule(style: .continuous))
                                            .overlay(
                                                Capsule(style: .continuous)
                                                    .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                            )

                                            Button(store.updatingRequestId == request.id ? "Approving..." : "Approve") {
                                                Task {
                                                    let ok = await store.updateRequest(request.id, action: "APPROVE")
                                                    if !ok { processingError = store.errorMessage }
                                                }
                                            }
                                            .disabled(store.updatingRequestId == request.id)
                                            .buttonStyle(.plain)
                                            .frame(maxWidth: .infinity)
                                            .padding(.vertical, 12)
                                            .background(Color(studioHex: theme.accentSoftHex))
                                            .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                            .clipShape(Capsule(style: .continuous))
                                        }
                                    }
                                }
                            }
                        }
                    }

                    NativeSection(title: "Upcoming approved", theme: theme) {
                        VStack(spacing: 12) {
                            if snapshot.upcomingApproved.isEmpty {
                                NativeProfileItemCard(item: .init(id: "employees-approved-none", label: "No upcoming leave", value: "Approved time off will appear here for the next 30 days."), theme: theme)
                                    .environment(\.nativeTypography, typography)
                            } else {
                                ForEach(snapshot.upcomingApproved) { request in
                                    NativeEntityListRowCard(
                                        row: .init(id: request.id, title: request.title, subtitle: request.subtitle, detail: request.detail, badge: request.badge),
                                        theme: theme,
                                        typography: typography
                                    )
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .alert("Time off update failed", isPresented: Binding(get: {
            processingError != nil
        }, set: { showing in
            if !showing { processingError = nil }
        })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(processingError ?? "Please try again.")
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct TeacherTimeOffLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherTimeOffStore
    @State private var showingRequestSheet = false
    @State private var processingError: String?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherTimeOffStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    let snapshot = store.snapshot ?? NativePreviewDataFactory.teacherTimeOff()

                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: snapshot.title,
                        summary: snapshot.summary,
                        theme: theme,
                        typography: typography,
                        trailingDetail: "Balance and requests"
                    )

                    Button {
                        showingRequestSheet = true
                    } label: {
                        HStack {
                            Image(systemName: "plus")
                            Text("Request time off")
                        }
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color(studioHex: theme.accentSoftHex))
                        .clipShape(Capsule(style: .continuous))
                    }
                    .buttonStyle(.plain)

                    NativeSection(title: "Balance", theme: theme) {
                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                            ForEach(snapshot.metrics) { metric in
                                NativeMetricPanelCard(metric: metric, theme: theme, typography: typography)
                            }
                        }
                    }

                    NativeSection(title: "Recent requests", theme: theme) {
                        VStack(spacing: 12) {
                            if snapshot.requests.isEmpty {
                                NativeProfileItemCard(item: .init(id: "teacher-timeoff-none", label: "No requests yet", value: "Your recent time-off requests will appear here."), theme: theme)
                                    .environment(\.nativeTypography, typography)
                            } else {
                                ForEach(snapshot.requests) { request in
                                    VStack(spacing: 10) {
                                        NativeEntityListRowCard(
                                            row: .init(id: request.id, title: request.title, subtitle: request.subtitle, detail: request.detail, badge: request.badge),
                                            theme: theme,
                                            typography: typography
                                        )

                                        if request.badge == "Pending" {
                                            Button(store.updatingRequestId == request.id ? "Cancelling..." : "Cancel request") {
                                                Task {
                                                    let ok = await store.cancelRequest(request.id)
                                                    if !ok { processingError = store.errorMessage }
                                                }
                                            }
                                            .disabled(store.updatingRequestId == request.id)
                                            .buttonStyle(.plain)
                                            .frame(maxWidth: .infinity)
                                            .padding(.vertical, 12)
                                            .background(Color(studioHex: theme.surfaceColorHex))
                                            .clipShape(Capsule(style: .continuous))
                                            .overlay(
                                                Capsule(style: .continuous)
                                                    .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .sheet(isPresented: $showingRequestSheet) {
            NativeTimeOffRequestSheet(
                theme: theme,
                typography: typography,
                isSubmitting: store.isSubmitting,
                onSubmit: { type, startDate, endDate, isHalfDayStart, isHalfDayEnd, reasonText in
                    let ok = await store.submitRequest(
                        type: type,
                        startDate: startDate,
                        endDate: endDate,
                        isHalfDayStart: isHalfDayStart,
                        isHalfDayEnd: isHalfDayEnd,
                        reasonText: reasonText
                    )
                    if ok {
                        showingRequestSheet = false
                    } else {
                        processingError = store.errorMessage
                    }
                }
            )
            .presentationDetents([.medium, .large])
        }
        .alert("Time off action failed", isPresented: Binding(get: {
            processingError != nil
        }, set: { showing in
            if !showing { processingError = nil }
        })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(processingError ?? "Please try again.")
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct NativeTimeOffRequestSheet: View {
    let theme: StudioTheme
    let typography: StudioTypography
    let isSubmitting: Bool
    let onSubmit: (String, Date, Date, Bool, Bool, String) async -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var type = "HOLIDAY"
    @State private var startDate = Date()
    @State private var endDate = Date()
    @State private var isHalfDayStart = false
    @State private var isHalfDayEnd = false
    @State private var reasonText = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Request type") {
                    Picker("Type", selection: $type) {
                        Text("Holiday").tag("HOLIDAY")
                        Text("Sick").tag("SICK")
                        Text("Unpaid").tag("UNPAID")
                        Text("Other").tag("OTHER")
                    }
                    .pickerStyle(.segmented)
                }

                Section("Dates") {
                    DatePicker("Start", selection: $startDate, displayedComponents: .date)
                    DatePicker("End", selection: $endDate, in: startDate..., displayedComponents: .date)
                    Toggle("Half day at start", isOn: $isHalfDayStart)
                    Toggle("Half day at end", isOn: $isHalfDayEnd)
                }

                Section("Reason") {
                    TextEditor(text: $reasonText)
                        .frame(minHeight: 120)
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color(studioHex: theme.canvasColorHex))
            .navigationTitle("Request time off")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSubmitting ? "Submitting..." : "Submit") {
                        Task {
                            await onSubmit(type, startDate, endDate, isHalfDayStart, isHalfDayEnd, reasonText.trimmingCharacters(in: .whitespacesAndNewlines))
                        }
                    }
                    .disabled(isSubmitting || reasonText.trimmingCharacters(in: .whitespacesAndNewlines).count < 2)
                }
            }
        }
    }
}

private struct ClientEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let clientId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientDetailStore

    init(context: NativeAuthenticatedContext, clientId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.clientId = clientId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientDetailStore(baseURL: context.baseURL, token: context.token, clientId: clientId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct TeacherEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let teacherId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherDetailStore

    init(context: NativeAuthenticatedContext, teacherId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.teacherId = teacherId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherDetailStore(baseURL: context.baseURL, token: context.token, teacherId: teacherId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct ClassTypeEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let classTypeId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClassTypeDetailStore

    init(context: NativeAuthenticatedContext, classTypeId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.classTypeId = classTypeId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClassTypeDetailStore(baseURL: context.baseURL, token: context.token, classTypeId: classTypeId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct LocationEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let locationId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: LocationDetailStore

    init(context: NativeAuthenticatedContext, locationId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.locationId = locationId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: LocationDetailStore(baseURL: context.baseURL, token: context.token, locationId: locationId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct InvoiceEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let invoiceId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: InvoiceDetailStore

    init(context: NativeAuthenticatedContext, invoiceId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.invoiceId = invoiceId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: InvoiceDetailStore(baseURL: context.baseURL, token: context.token, invoiceId: invoiceId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct StoreProductEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let studioProductId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: StoreProductDetailStore

    init(context: NativeAuthenticatedContext, studioProductId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.studioProductId = studioProductId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: StoreProductDetailStore(baseURL: context.baseURL, token: context.token, studioProductId: studioProductId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct VaultCourseEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let courseId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: VaultCourseDetailStore

    init(context: NativeAuthenticatedContext, courseId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.courseId = courseId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: VaultCourseDetailStore(baseURL: context.baseURL, token: context.token, courseId: courseId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct CampaignEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let campaignId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: CampaignDetailStore

    init(context: NativeAuthenticatedContext, campaignId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.campaignId = campaignId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: CampaignDetailStore(baseURL: context.baseURL, token: context.token, campaignId: campaignId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct AutomationEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let automationId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: AutomationDetailStore

    init(context: NativeAuthenticatedContext, automationId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.automationId = automationId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: AutomationDetailStore(baseURL: context.baseURL, token: context.token, automationId: automationId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct LeaderboardEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let leaderboardId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: LeaderboardDetailStore

    init(context: NativeAuthenticatedContext, leaderboardId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.leaderboardId = leaderboardId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: LeaderboardDetailStore(baseURL: context.baseURL, token: context.token, leaderboardId: leaderboardId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct EntityDetailScaffold: View {
    let snapshot: NativeEntityDetailSnapshot?
    let isLoading: Bool
    let errorMessage: String?
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    let retry: @Sendable () async -> Void

    var body: some View {
        NativeLoadableContainer(isLoading: isLoading, errorMessage: errorMessage, theme: theme, typography: typography, retry: retry) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: snapshot?.title ?? titleFallback,
                        summary: snapshot?.summary ?? "Loading details…",
                        theme: theme,
                        typography: typography,
                        trailingDetail: nil
                    )

                    if let snapshot {
                        if !snapshot.metrics.isEmpty {
                            NativeSection(title: "Overview", theme: theme) {
                                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                    ForEach(snapshot.metrics) { metric in
                                        NativeMetricPanelCard(metric: metric, theme: theme, typography: typography)
                                    }
                                }
                            }
                        }

                        if !snapshot.items.isEmpty {
                            NativeSection(title: "Details", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(snapshot.items) { item in
                                        NativeProfileItemCard(item: item, theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                }
                            }
                        }

                        if !snapshot.rows.isEmpty {
                            NativeSection(title: snapshot.sectionTitle, theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(snapshot.rows) { row in
                                        NativeEntityListRowCard(row: row, theme: theme, typography: typography)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(snapshot?.title ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }
}

private struct NativeEntityListRowCard: View {
    let row: NativeEntityListRow
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.title)
                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(row.subtitle)
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                Spacer()
                if let badge = row.badge {
                    Text(badge)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color(studioHex: theme.subtleColorHex))
                        .clipShape(Capsule())
                }
            }
            Text(row.detail)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

struct ClientVaultDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let course: NativeLibraryCard
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultDetailStore
    @State private var selectedLesson: ClientVaultLessonSnapshot?

    init(context: NativeAuthenticatedContext, course: NativeLibraryCard, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.course = course
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientVaultDetailStore(baseURL: context.baseURL, token: context.token, courseId: course.id))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    let snapshot = store.snapshot
                    NativeHeroCard(
                        eyebrow: "Vault course",
                        title: snapshot?.title ?? course.title,
                        summary: snapshot?.summary ?? course.subtitle,
                        theme: theme,
                        typography: typography,
                        trailingDetail: snapshot?.progressSummary ?? course.progressLabel
                    )

                    if let continueLabel = snapshot?.continueLabel, !continueLabel.isEmpty {
                        NativeSection(title: "Continue", theme: theme) {
                            NativeProfileItemCard(
                                item: .init(id: "continue-lesson", label: "Next lesson", value: continueLabel),
                                theme: theme
                            )
                            .environment(\.nativeTypography, typography)
                        }
                    }

                    if let modules = snapshot?.modules, !modules.isEmpty {
                        NativeSection(title: "Modules", theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(modules) { module in
                                    ClientVaultModuleCard(
                                        module: module,
                                        theme: theme,
                                        typography: typography,
                                        onOpenLesson: { selectedLesson = $0 }
                                    )
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            .navigationDestination(item: $selectedLesson) { lesson in
                ClientVaultLessonDetailScreen(
                    lesson: lesson,
                    theme: theme,
                    typography: typography,
                    isUpdating: store.isUpdatingLesson,
                    onMarkComplete: {
                        await store.completeLesson(lesson.id)
                    }
                )
            }
        }
        .navigationTitle(store.snapshot?.title ?? course.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct ClientVaultModuleCard: View {
    let module: ClientVaultModuleSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenLesson: ((ClientVaultLessonSnapshot) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(module.title)
                .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Text(module.subtitle)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            VStack(spacing: 10) {
                ForEach(module.lessons) { lesson in
                    Button {
                        onOpenLesson?(lesson)
                    } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Circle()
                                .fill(Color(studioHex: lesson.isCompleted ? theme.primaryColorHex : theme.subtleColorHex))
                                .frame(width: 10, height: 10)
                                .padding(.top, 6)

                            VStack(alignment: .leading, spacing: 4) {
                                Text(lesson.title)
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                                Text(lesson.subtitle)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))

                                if let stateLabel = lesson.stateLabel, !stateLabel.isEmpty {
                                    Text(stateLabel)
                                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(Color(studioHex: theme.canvasColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

private struct ClientVaultLessonDetailScreen: View {
    let lesson: ClientVaultLessonSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let isUpdating: Bool
    let onMarkComplete: (() async -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Lesson",
                    title: lesson.title,
                    summary: lesson.description ?? lesson.subtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: lesson.stateLabel
                )

                NativeSection(title: "Content", theme: theme) {
                    VStack(spacing: 12) {
                        NativeProfileItemCard(item: .init(id: "content-type", label: "Type", value: lesson.contentType.capitalized), theme: theme)
                            .environment(\.nativeTypography, typography)
                        if let videoDuration = lesson.videoDuration {
                            NativeProfileItemCard(item: .init(id: "duration", label: "Duration", value: "\(videoDuration / 60) min"), theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                        NativeProfileItemCard(item: .init(id: "available", label: "Available", value: contentSummary), theme: theme)
                            .environment(\.nativeTypography, typography)
                    }
                }

                if lesson.videoUrl != nil || lesson.pdfUrl != nil {
                    NativeSection(title: "Open lesson", theme: theme) {
                        VStack(spacing: 12) {
                            if let videoUrl = lesson.videoUrl, let url = URL(string: videoUrl) {
                                Link(destination: url) {
                                    NativeProfileItemCard(
                                        item: .init(id: "lesson-video", label: "Video", value: "Open lesson video"),
                                        theme: theme
                                    )
                                    .environment(\.nativeTypography, typography)
                                }
                                .buttonStyle(.plain)
                            }

                            if let pdfUrl = lesson.pdfUrl, let url = URL(string: pdfUrl) {
                                Link(destination: url) {
                                    NativeProfileItemCard(
                                        item: .init(id: "lesson-pdf", label: "PDF", value: "Open lesson PDF"),
                                        theme: theme
                                    )
                                    .environment(\.nativeTypography, typography)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                if !lesson.resources.isEmpty {
                    NativeSection(title: "Resources", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(lesson.resources) { resource in
                                if let url = URL(string: resource.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(
                                            item: .init(id: resource.id, label: resource.type.capitalized, value: resource.title),
                                            theme: theme
                                        )
                                        .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }

                if !lesson.isCompleted, let onMarkComplete {
                    Button {
                        Task { await onMarkComplete() }
                    } label: {
                        Text(isUpdating ? "Updating..." : "Mark as complete")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Color(studioHex: theme.primaryColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(isUpdating)
                    .opacity(isUpdating ? 0.7 : 1)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
        .navigationTitle(lesson.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }

    private var contentSummary: String {
        var parts: [String] = []
        if lesson.hasVideo { parts.append("Video") }
        if lesson.hasTextContent { parts.append("Text") }
        if lesson.hasPdf { parts.append("PDF") }
        if parts.isEmpty { return "Lesson details available" }
        return parts.joined(separator: " • ")
    }
}

struct LiveProfileScreen: View {
    let role: AppRole
    let user: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let appLinks: AppLinks?
    let logoURL: URL?
    let theme: StudioTheme
    let typography: StudioTypography
    let onSignOut: (() -> Void)?
    let onSwitchStudio: (() -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 16) {
                    NativeBrandMark(
                        displayName: user?.studio.name ?? appMetadata?.appDisplayName ?? "Current",
                        logoURL: logoURL,
                        theme: theme,
                        typography: typography
                    )

                    HStack {
                        Text(roleLabel.uppercased())
                            .font(NativeTypographyResolver.font(for: .heroEyebrow, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                            .tracking(1.0)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(
                                Capsule(style: .continuous)
                                    .fill(Color(studioHex: theme.accentSoftHex).opacity(0.75))
                            )
                        Spacer(minLength: 0)
                    }
                }
                .padding(.horizontal, 20)

                ProfileRootScreen(
                    snapshot: snapshot,
                    theme: theme,
                    typography: typography
                )

                if let supportSectionItems, !supportSectionItems.isEmpty {
                    NativeSection(title: "Support & policies", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(supportSectionItems) { item in
                                if let url = URL(string: item.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(item: .init(id: item.id, label: item.label, value: item.value), theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }

                if let webSectionItems, !webSectionItems.isEmpty {
                    NativeSection(title: "Open on web", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(webSectionItems) { item in
                                if let url = URL(string: item.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(item: .init(id: item.id, label: item.label, value: item.value), theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }

                if let onSwitchStudio {
                    Button(action: onSwitchStudio) {
                        Text("Switch studio")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Color(studioHex: theme.surfaceColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 22, style: .continuous)
                                    .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 20)
                }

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

    private var roleLabel: String {
        switch role {
        case .owner: return "Studio admin"
        case .teacher: return "Teacher"
        case .client: return "Client"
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
        let subdomain = user?.studio.subdomain ?? "Not set"

        switch role {
        case .owner:
            return ProfileSnapshot(
                title: "Studio profile",
                summary: "Account and studio settings at a glance.",
                items: [
                    .init(id: "owner-account", label: "Account", value: "\(displayName) • \(user?.email ?? "")"),
                    .init(id: "owner-studio", label: "Studio", value: studioName),
                    .init(id: "owner-subdomain", label: "Subdomain", value: subdomain),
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
                    .init(id: "teacher-subdomain", label: "Subdomain", value: subdomain),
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
                    .init(id: "client-subdomain", label: "Subdomain", value: subdomain),
                    .init(id: "client-credits", label: "Credits", value: user?.credits.map(String.init) ?? "0"),
                ],
                actions: [
                    .init(title: "Manage payment methods", subtitle: "Billing and plan settings"),
                    .init(title: "Edit preferences", subtitle: "Notifications and profile info"),
                ]
            )
        }
    }

    private var supportSectionItems: [ProfileLinkItem]? {
        var items: [ProfileLinkItem] = []
        if let supportEmail = appMetadata?.supportEmail, !supportEmail.isEmpty {
            items.append(.init(id: "support-email", label: "Email support", value: supportEmail, url: "mailto:\(supportEmail)"))
        }
        if let supportURL = appMetadata?.supportUrl, !supportURL.isEmpty {
            items.append(.init(id: "support-url", label: "Support centre", value: supportURL, url: supportURL))
        }
        if let privacyURL = appMetadata?.privacyPolicyUrl, !privacyURL.isEmpty {
            items.append(.init(id: "privacy-url", label: "Privacy policy", value: "View policy", url: privacyURL))
        }
        if let termsURL = appMetadata?.termsUrl, !termsURL.isEmpty {
            items.append(.init(id: "terms-url", label: "Terms", value: "View terms", url: termsURL))
        }
        return items.isEmpty ? nil : items
    }

    private var webSectionItems: [ProfileLinkItem]? {
        guard let appLinks else { return nil }
        switch role {
        case .client:
            return [
                .init(id: "web-account", label: "Account", value: "Open your account on web", url: appLinks.accountUrl),
                .init(id: "web-booking", label: "Booking", value: "Book through the web app", url: appLinks.bookingUrl),
            ]
        case .owner, .teacher:
            return [
                .init(id: "web-booking", label: "Booking flow", value: "Open the public booking flow", url: appLinks.bookingUrl),
                .init(id: "web-account", label: "Client account", value: "Open the account experience", url: appLinks.accountUrl),
            ]
        }
    }
}

private struct ProfileLinkItem: Identifiable {
    let id: String
    let label: String
    let value: String
    let url: String
}

struct TeacherGrowthLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherGrowthStore
    @State private var selectedTrack: NativeLibraryCard?
    @State private var searchText = ""

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherGrowthStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                if let response = store.response {
                    TeacherGrowthContentScreen(
                        response: response,
                        theme: theme,
                        typography: typography,
                        searchText: $searchText,
                        onOpenTrack: { selectedTrack = $0 }
                    )
                    .navigationDestination(item: $selectedTrack) { track in
                        TeacherGrowthTrackDetailScreen(track: track, response: response, theme: theme, typography: typography)
                    }
                } else {
                    GrowthAcademyRootScreen(
                        snapshot: store.snapshot ?? NativePreviewDataFactory.teacherGrowthAcademy(),
                        theme: theme,
                        typography: typography,
                        searchText: $searchText,
                        onOpenTrack: { selectedTrack = $0 }
                    )
                }
            }
            .refreshable {
                await store.load()
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct TeacherClassFlowsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherClassFlowsStore
    @State private var selectedFlow: NativeLibraryCard?
    @State private var searchText = ""

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherClassFlowsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                ClassFlowsRootScreen(
                    snapshot: filteredClassFlowsSnapshot,
                    theme: theme,
                    typography: typography,
                    searchText: $searchText,
                    onOpenFlow: { selectedFlow = $0 }
                )
                .navigationDestination(item: $selectedFlow) { flow in
                    TeacherClassFlowDetailLiveScreen(
                        context: context,
                        contentId: flow.id,
                        titleFallback: flow.title,
                        theme: theme,
                        typography: typography
                    )
                }
                .refreshable {
                    await store.load()
                }
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }

    private var filteredClassFlowsSnapshot: ClassFlowsSnapshot {
        let base = store.snapshot ?? NativePreviewDataFactory.teacherClassFlows()
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return base }

        let flows = base.flows.filter { flow in
            [flow.title, flow.subtitle, flow.category, flow.progressLabel ?? ""]
                .joined(separator: " ")
                .lowercased()
                .contains(query)
        }

        let categories = Array(Set(flows.map(\.category))).sorted()

        return ClassFlowsSnapshot(
            searchHint: base.searchHint,
            categories: categories,
            flows: flows
        )
    }
}

private struct TeacherGrowthContentScreen: View {
    let response: MobileSocialResponse
    let theme: StudioTheme
    let typography: StudioTypography
    let searchText: Binding<String>
    let onOpenTrack: (NativeLibraryCard) -> Void

    var body: some View {
        let snapshot = filteredSnapshot
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                GrowthAcademyRootScreen(
                    snapshot: snapshot,
                    theme: theme,
                    typography: typography,
                    searchText: searchText,
                    onOpenTrack: onOpenTrack
                )

                NativeSection(title: "Performance", theme: theme) {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        NativeMetricPanelCard(metric: .init(id: "accounts", title: "Accounts", value: "\(response.stats.totalAccounts)", detail: "Connected profiles", tone: .calm), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "flows", title: "Flows", value: "\(response.stats.activeFlows)", detail: "Active automations", tone: .active), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "clicks", title: "Clicks", value: "\(response.stats.totalTrackingClicks)", detail: "\(response.stats.totalTrackingConversions) conversions", tone: .calm), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "training", title: "Training", value: "\(response.training.completedModules)/\(max(response.training.totalModules, 1))", detail: "\(response.training.averageWatchedPercent)% watched", tone: .active), theme: theme, typography: typography)
                    }
                }

                if let active = response.homework.active {
                    NativeSection(title: "Active homework", theme: theme) {
                        NativeProfileItemCard(
                            item: .init(
                                id: active.id,
                                label: active.homework.title,
                                value: active.fullTrackingUrl ?? active.trackingCode ?? active.homework.categoryName
                            ),
                            theme: theme
                        )
                        .environment(\.nativeTypography, typography)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
    }

    private var filteredSnapshot: GrowthAcademySnapshot {
        let base = NativeLiveMapper.teacherGrowth(from: response)
        let query = searchText.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return base }

        return GrowthAcademySnapshot(
            continueTitle: base.continueTitle,
            continueSubtitle: base.continueSubtitle,
            tracks: base.tracks.filter { track in
                [track.title, track.subtitle, track.category, track.progressLabel ?? ""]
                    .joined(separator: " ")
                    .lowercased()
                    .contains(query)
            }
        )
    }
}

private struct TeacherGrowthTrackDetailScreen: View {
    let track: NativeLibraryCard
    let response: MobileSocialResponse
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: track.category,
                    title: track.title,
                    summary: track.subtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: track.progressLabel
                )

                NativeSection(title: "Signal", theme: theme) {
                    VStack(spacing: 12) {
                        NativeProfileItemCard(item: .init(id: "unread", label: "Unread conversations", value: "\(response.stats.unreadConversations)"), theme: theme)
                            .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "revenue", label: "Tracked revenue", value: formattedCurrency(response.stats.totalTrackingRevenue)), theme: theme)
                            .environment(\.nativeTypography, typography)
                        NativeProfileItemCard(item: .init(id: "homework", label: "Homework completed", value: "\(response.homework.totals.completed)"), theme: theme)
                            .environment(\.nativeTypography, typography)
                    }
                }

                if let matchingTrend = response.trending.first(where: { $0.id == track.id }) {
                    NativeSection(title: "Trending detail", theme: theme) {
                        VStack(spacing: 12) {
                            NativeProfileItemCard(item: .init(id: "creator", label: "Creator", value: matchingTrend.creatorUsername), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "views", label: "Views", value: "\(matchingTrend.viewCount)"), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "engagement", label: "Engagement", value: "\(Int(matchingTrend.engagementRate.rounded()))%"), theme: theme)
                                .environment(\.nativeTypography, typography)
                            Link(destination: URL(string: matchingTrend.postUrl) ?? URL(string: "https://www.thecurrent.app")!) {
                                Label("Open source post", systemImage: "arrow.up.right.square")
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
        .navigationTitle(track.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }
}

private struct TeacherClassFlowDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let contentId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClassFlowDetailStore

    init(context: NativeAuthenticatedContext, contentId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.contentId = contentId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClassFlowDetailStore(baseURL: context.baseURL, token: context.token, contentId: contentId))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if let response = store.response {
                        NativeHeroCard(
                            eyebrow: response.content.category.name,
                            title: response.content.title,
                            summary: response.content.description ?? response.content.type.capitalized,
                            theme: theme,
                            typography: typography,
                            trailingDetail: response.content.difficulty.capitalized
                        )

                        NativeSection(title: "Availability", theme: theme) {
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                NativeMetricPanelCard(metric: .init(id: "video", title: "Video", value: response.content.resourceAvailability.video ? "Yes" : "No", detail: "Playback", tone: response.content.resourceAvailability.video ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "pdf", title: "PDF", value: response.content.resourceAvailability.pdf ? "Yes" : "No", detail: "Reference sheet", tone: response.content.resourceAvailability.pdf ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "article", title: "Article", value: response.content.resourceAvailability.article ? "Yes" : "No", detail: "Written guidance", tone: response.content.resourceAvailability.article ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "progress", title: "Progress", value: "\(response.progress?.progressPercent ?? 0)%", detail: response.progress?.isCompleted == true ? "Completed" : "In progress", tone: response.progress?.isCompleted == true ? .active : .calm), theme: theme, typography: typography)
                            }
                        }

                        if let articlePreview = response.content.articlePreview, !articlePreview.isEmpty {
                            NativeSection(title: "Preview", theme: theme) {
                                Text(articlePreview)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(16)
                                    .background(Color(studioHex: theme.surfaceColorHex))
                                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                            }
                        }

                        if !response.relatedContent.isEmpty {
                            NativeSection(title: "Related", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(response.relatedContent.prefix(6)) { item in
                                        NativeLibraryCardView(
                                            item: .init(
                                                id: item.id,
                                                category: item.difficulty.capitalized,
                                                title: item.title,
                                                subtitle: item.description ?? item.type.capitalized,
                                                progressLabel: classFlowProgressLabel(for: item.progress)
                                            ),
                                            theme: theme
                                        )
                                        .environment(\.nativeTypography, typography)
                                    }
                                }
                            }
                        }
                    } else {
                        NativeHeroCard(
                            eyebrow: "Class Flow",
                            title: titleFallback,
                            summary: "Loading content…",
                            theme: theme,
                            typography: typography,
                            trailingDetail: nil
                        )
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            .refreshable {
                await store.load()
            }
        }
        .navigationTitle(store.response?.content.title ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.response == nil { await store.load() } }
    }
}

private func formattedCurrency(_ value: Double) -> String {
    let formatter = NumberFormatter()
    formatter.numberStyle = .currency
    formatter.currencyCode = "GBP"
    formatter.maximumFractionDigits = 0
    return formatter.string(from: NSNumber(value: value)) ?? String(format: "£%.0f", value)
}

private func classFlowProgressLabel(for progress: MobileClassFlowProgress?) -> String? {
    guard let progress else { return nil }
    if progress.isCompleted {
        return "Completed"
    }
    if progress.progressPercent > 0 {
        return "\(progress.progressPercent)% complete"
    }
    return nil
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

private struct InboxThreadListScreen: View {
    let snapshot: InboxSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let searchText: Binding<String>?
    let showUnreadOnly: Binding<Bool>?
    let onOpenThread: (NativeConversationPreview) -> Void

    init(
        snapshot: InboxSnapshot,
        theme: StudioTheme,
        typography: StudioTypography,
        searchText: Binding<String>? = nil,
        showUnreadOnly: Binding<Bool>? = nil,
        onOpenThread: @escaping (NativeConversationPreview) -> Void
    ) {
        self.snapshot = snapshot
        self.theme = theme
        self.typography = typography
        self.searchText = searchText
        self.showUnreadOnly = showUnreadOnly
        self.onOpenThread = onOpenThread
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Inbox",
                    title: snapshot.title,
                    summary: snapshot.summary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                if let searchText {
                    NativeSearchField(
                        placeholder: "Search threads",
                        text: searchText,
                        theme: theme,
                        typography: typography
                    )
                }

                if let showUnreadOnly {
                    NativeFilterToggleRow(
                        title: "Unread only",
                        isOn: showUnreadOnly,
                        theme: theme,
                        typography: typography
                    )
                }

                NativeSection(title: "Threads", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(filteredThreads) { thread in
                            Button {
                                onOpenThread(thread)
                            } label: {
                                NativeConversationCard(thread: thread, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }

    private var filteredThreads: [NativeConversationPreview] {
        let query = searchText?.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        let unreadOnly = showUnreadOnly?.wrappedValue ?? false
        return snapshot.threads.filter { thread in
            let matchesUnread = !unreadOnly || thread.unreadCount > 0
            let matchesQuery = query.isEmpty || [thread.title, thread.preview].joined(separator: " ").lowercased().contains(query)
            return matchesUnread && matchesQuery
        }
    }
}

private struct NativeThreadMessageBubble: View {
    let message: NativeThreadMessage
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: message.isOutgoing ? .trailing : .leading, spacing: 6) {
            Text(message.senderLabel)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Text(message.body)
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(message.isOutgoing ? .white : Color(studioHex: theme.textPrimaryHex))
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
                .background(message.isOutgoing ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .stroke(message.isOutgoing ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                )
            Text("\(message.channelLabel) • \(message.timestampLabel)")
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(maxWidth: .infinity, alignment: message.isOutgoing ? .trailing : .leading)
    }
}

struct NativeDayNavigator: View {
    @Binding var selectedDate: Date
    let theme: StudioTheme
    let typography: StudioTypography
    let onSelectDate: (Date) async -> Void

    private var calendar: Calendar { .current }

    private var visibleDates: [Date] {
        (-2...2).compactMap { calendar.date(byAdding: .day, value: $0, to: selectedDate) }
    }

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                Button {
                    shift(by: -1)
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .frame(width: 38, height: 38)
                        .background(
                            Circle()
                                .fill(Color(studioHex: theme.surfaceColorHex))
                                .overlay(
                                    Circle()
                                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)

                Spacer()

                VStack(spacing: 2) {
                    Text(monthLabel(for: selectedDate))
                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(daySummaryLabel(for: selectedDate))
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }

                Spacer()

                Button {
                    shift(by: 1)
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .frame(width: 38, height: 38)
                        .background(
                            Circle()
                                .fill(Color(studioHex: theme.surfaceColorHex))
                                .overlay(
                                    Circle()
                                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(visibleDates, id: \.self) { date in
                        Button {
                            select(date)
                        } label: {
                            VStack(spacing: 4) {
                                Text(shortWeekdayLabel(for: date))
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                Text(dayNumberLabel(for: date))
                                    .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                            }
                            .foregroundStyle(isSelected(date) ? Color.white : Color(studioHex: theme.textPrimaryHex))
                            .frame(width: 60, height: 64)
                            .background(
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .fill(isSelected(date) ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                                            .stroke(isSelected(date) ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                    )
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 20)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 20)
        .padding(.bottom, 12)
    }

    private func shift(by days: Int) {
        guard let next = calendar.date(byAdding: .day, value: days, to: selectedDate) else { return }
        select(next)
    }

    private func select(_ date: Date) {
        selectedDate = date
        Task { await onSelectDate(date) }
    }

    private func isSelected(_ date: Date) -> Bool {
        calendar.isDate(date, inSameDayAs: selectedDate)
    }

    private func monthLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "LLLL yyyy"
        return formatter.string(from: date)
    }

    private func daySummaryLabel(for date: Date) -> String {
        if calendar.isDateInToday(date) {
            return "Today"
        }
        if calendar.isDateInTomorrow(date) {
            return "Tomorrow"
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEEE"
        return formatter.string(from: date)
    }

    private func shortWeekdayLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE"
        return formatter.string(from: date)
    }

    private func dayNumberLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "d"
        return formatter.string(from: date)
    }
}

struct NativeQuickRangeSelector: View {
    @Binding var selectedDays: Int
    let theme: StudioTheme
    let typography: StudioTypography
    let options: [Int]
    let onSelect: (Int) async -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(options, id: \.self) { days in
                    Button {
                        selectedDays = days
                        Task { await onSelect(days) }
                    } label: {
                        Text(label(for: days))
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(selectedDays == days ? Color.white : Color(studioHex: theme.textPrimaryHex))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(
                                Capsule(style: .continuous)
                                    .fill(selectedDays == days ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                                    .overlay(
                                        Capsule(style: .continuous)
                                            .stroke(selectedDays == days ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                    )
                            )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 20)
        }
        .padding(.top, 20)
        .padding(.bottom, 8)
    }

    private func label(for days: Int) -> String {
        switch days {
        case 1: return "Today"
        case 7: return "7d"
        case 30: return "30d"
        default: return "\(days)d"
        }
    }
}

private struct NativeRecentBookingCard: View {
    let booking: MobileScheduleDetailRecentBooking
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(booking.client.firstName) \(booking.client.lastName)")
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(booking.client.email)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            HStack {
                Text(booking.status.replacingOccurrences(of: "_", with: " ").capitalized)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                Spacer()
                Text(NativeLiveMapper.relativeTime(booking.createdAt))
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

private struct NativeComposerBar: View {
    let role: AppRole
    let availableChannels: [NativeInboxChannel]
    @Binding var selectedChannel: NativeInboxChannel
    @Binding var subject: String
    @Binding var message: String
    @FocusState.Binding var isComposerFocused: Bool
    let isSending: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let onSend: () async -> Void

    var body: some View {
        VStack(spacing: 12) {
            if availableChannels.count > 1 {
                Picker("Channel", selection: $selectedChannel) {
                    ForEach(availableChannels) { channel in
                        Text(channel.title).tag(channel)
                    }
                }
                .pickerStyle(.segmented)
            }

            if selectedChannel == .email && role != .client {
                TextField("Subject", text: $subject)
                    .textFieldStyle(.plain)
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .focused($isComposerFocused)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )
            }

            HStack(alignment: .bottom, spacing: 12) {
                TextField(role == .client ? "Message your studio" : "Write a message", text: $message, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .focused($isComposerFocused)
                    .lineLimit(1 ... 5)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 22, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )

                Button {
                    Task { await onSend() }
                } label: {
                    if isSending {
                        ProgressView()
                            .tint(.white)
                            .frame(width: 52, height: 52)
                    } else {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 52, height: 52)
                    }
                }
                .buttonStyle(.plain)
                .background(Color(studioHex: theme.primaryColorHex))
                .clipShape(Circle())
                .disabled(isSending || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(isSending || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.55 : 1)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 14)
        .padding(.bottom, 24)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(Color(studioHex: theme.subtleColorHex))
                .frame(height: 1)
        }
    }
}
#endif
