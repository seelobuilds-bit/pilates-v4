#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
#if canImport(Combine)
import Combine
#endif

@MainActor
final class ClientTabStoreRegistry: ObservableObject {
    let bookings: ClientBookingsStore?
    let plans: ClientPlansStore?
    let vault: ClientVaultFoldersStore?
    let inbox: InboxStore?

    private var didStartPrefetch = false

    init(context: NativeAuthenticatedContext?) {
        guard let context else {
            bookings = nil
            plans = nil
            vault = nil
            inbox = nil
            return
        }

        bookings = ClientBookingsStore(baseURL: context.baseURL, token: context.token)
        plans = ClientPlansStore(baseURL: context.baseURL, token: context.token)
        vault = ClientVaultFoldersStore(client: VaultFolderClient(baseURL: context.baseURL, token: context.token))
        inbox = InboxStore(baseURL: context.baseURL, token: context.token)
    }

    func prefetch() {
        guard !didStartPrefetch else { return }
        didStartPrefetch = true

        if let bookings {
            Task {
                if bookings.snapshot == nil, !bookings.isLoading {
                    await bookings.load()
                }
            }
        }
        if let plans {
            Task {
                if plans.snapshot == nil, !plans.isLoading {
                    await plans.load()
                }
            }
        }
        if let vault {
            Task {
                if vault.folders == nil, !vault.isLoading {
                    await vault.load()
                }
            }
        }
        if let inbox {
            Task {
                if inbox.snapshot == nil, !inbox.isLoading {
                    await inbox.load(title: "Inbox", summary: "Chat with your studio.")
                }
            }
        }
    }
}

public struct SwiftUIAppShell: View {
    private let role: AppRole
    private let theme: StudioTheme
    private let typography: StudioTypography
    private let features: FeatureAvailability
    private let memberApp: NativeMemberAppSettings
    private let staffApp: NativeStaffAppSettings
    private let context: NativeAuthenticatedContext?
    private let sessionUser: MobileSessionUser?
    private let appMetadata: BrandingFoundation.AppMetadata?
    private let appLinks: AppLinks?
    private let viewSwitch: NativeViewSwitchState?
    private let onSignOut: (() -> Void)?
    @State private var selectedTab: RootTab
    @Environment(\.nativeIncomingLinkRouter) private var incomingLinks
    @Environment(\.nativePushRegistrar) private var pushRegistrar
    @StateObject private var clientStores: ClientTabStoreRegistry
#if canImport(UIKit)
    @StateObject private var keyboardObserver = KeyboardObserver()
#endif

    public init(
        role: AppRole,
        theme: StudioTheme = .currentDefault,
        typography: StudioTypography = .currentDefault,
        context: NativeAuthenticatedContext? = nil,
        features: FeatureAvailability = FeatureAvailability(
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
        ),
        memberApp: NativeMemberAppSettings = .off,
        staffApp: NativeStaffAppSettings = .off,
        sessionUser: MobileSessionUser? = nil,
        appMetadata: BrandingFoundation.AppMetadata? = nil,
        appLinks: AppLinks? = nil,
        initialTab: RootTab? = nil,
        viewSwitch: NativeViewSwitchState? = nil,
        onSignOut: (() -> Void)? = nil
    ) {
        self.role = role
        self.theme = theme
        self.typography = typography
        self.context = context
        self.features = features
        self.memberApp = memberApp
        self.staffApp = staffApp
        self.sessionUser = sessionUser
        self.appMetadata = appMetadata
        self.appLinks = appLinks
        self.viewSwitch = viewSwitch
        self.onSignOut = onSignOut
        _clientStores = StateObject(
            wrappedValue: ClientTabStoreRegistry(context: role == .client ? context : nil)
        )
        let tabs = RoleWorkspaceFactory.make(role: role, features: features).tabs
        _selectedTab = State(initialValue: initialTab.flatMap { tabs.contains($0) ? $0 : nil } ?? tabs.first ?? .workspace)
    }

    public var body: some View {
        // The new member look: only for members, only when the studio's switch is on.
        if role == .client, memberApp.newLook, let context, let bookings = clientStores.bookings, let plans = clientStores.plans {
            VStack(spacing: 0) {
                if let viewSwitch, viewSwitch.isViewingAs {
                    NativeViewingAsBanner(state: viewSwitch, theme: theme, typography: typography)
                }
                MemberAppShell(
                    context: context,
                    theme: memberApp.theme ?? theme,
                    typography: typography,
                    features: memberApp.features ?? features,
                    settings: memberApp,
                    sessionUser: sessionUser,
                    appMetadata: appMetadata,
                    appLinks: appLinks,
                    viewSwitch: viewSwitch,
                    bookings: bookings,
                    plans: plans,
                    vault: clientStores.vault,
                    inbox: clientStores.inbox,
                    onSignOut: onSignOut
                )
            }
            .background(Color(studioHex: (memberApp.theme ?? theme).canvasColorHex).ignoresSafeArea())
            .onAppear { clientStores.prefetch() }
        } else if role == .owner || role == .teacher, staffApp.newLook, let context {
            // The new team look: only for owners and instructors, only when the studio's switch is on.
            VStack(spacing: 0) {
                if let viewSwitch, viewSwitch.isViewingAs {
                    NativeViewingAsBanner(state: viewSwitch, theme: theme, typography: typography)
                }
                StaffAppShell(
                    role: role,
                    context: context,
                    theme: theme,
                    features: staffApp.features ?? features,
                    settings: staffApp,
                    sessionUser: sessionUser,
                    appMetadata: appMetadata,
                    appLinks: appLinks,
                    viewSwitch: viewSwitch,
                    onSignOut: onSignOut
                )
            }
            .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
        } else {
            classicBody
        }
    }

    @ViewBuilder
    private var classicBody: some View {
        let workspace = RoleWorkspaceFactory.make(role: role, features: features)
        let metadata = RoleTabMetadataFactory.metadata(for: workspace)

        VStack(spacing: 0) {
            if let viewSwitch, viewSwitch.isViewingAs {
                NativeViewingAsBanner(state: viewSwitch, theme: theme, typography: typography)
            }

            TabView(selection: $selectedTab) {
                ForEach(metadata, id: \.tab) { item in
                    CurrentRootScreen(
                        role: role,
                        tab: item.tab,
                        theme: theme,
                        typography: typography,
                        context: context,
                        clientStores: clientStores,
                        features: features,
                        sessionUser: sessionUser,
                        appMetadata: appMetadata,
                        appLinks: appLinks,
                        viewSwitch: viewSwitch,
                        onSignOut: onSignOut
                    )
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
                    .tag(item.tab)
                    .tabItem {
                        Label(item.title, systemImage: item.inactiveSystemImage)
                    }
                }
            }
            .tint(Color(studioHex: theme.primaryColorHex))
        }
        .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
        .onAppear {
            clientStores.prefetch()
        }
#if canImport(Combine)
        // A scanned QR code brings the member's Bookings tab to the front (a new shell starts there).
        .onReceive(incomingLinks?.$bookingsTabPending.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { pending in
            if pending, workspace.tabs.contains(.bookings), incomingLinks?.takeBookingsTab() == true {
                selectedTab = .bookings
            }
        }
        // A tapped notification opens its tab. A tap that launched the app waits in the registrar
        // until this shell is on screen (the publisher hands over the waiting request at once).
        .onReceive(pushRegistrar?.$openRequest.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { request in
            guard let request else { return }
            pushRegistrar?.consume(request)
            if let tab = NativePushRouting.tab(forType: request.type, role: role, tabs: workspace.tabs) {
                selectedTab = tab
            }
        }
#endif
    }

    private var keyboardVisible: Bool {
#if canImport(UIKit)
        keyboardObserver.isVisible
#else
        false
#endif
    }
}

public struct CurrentRootScreen: View {
    public let role: AppRole
    public let tab: RootTab
    public let theme: StudioTheme
    public let typography: StudioTypography
    public let context: NativeAuthenticatedContext?
    public let features: FeatureAvailability
    public let sessionUser: MobileSessionUser?
    public let appMetadata: BrandingFoundation.AppMetadata?
    public let appLinks: AppLinks?
    public let onSignOut: (() -> Void)?
    private let clientStores: ClientTabStoreRegistry?
    private let viewSwitch: NativeViewSwitchState?

    public init(role: AppRole, tab: RootTab, theme: StudioTheme, typography: StudioTypography, context: NativeAuthenticatedContext?, features: FeatureAvailability, sessionUser: MobileSessionUser?, appMetadata: BrandingFoundation.AppMetadata?, appLinks: AppLinks? = nil, onSignOut: (() -> Void)?) {
        self.role = role
        self.tab = tab
        self.theme = theme
        self.typography = typography
        self.context = context
        self.features = features
        self.sessionUser = sessionUser
        self.appMetadata = appMetadata
        self.appLinks = appLinks
        self.onSignOut = onSignOut
        self.clientStores = nil
        self.viewSwitch = nil
    }

    init(role: AppRole, tab: RootTab, theme: StudioTheme, typography: StudioTypography, context: NativeAuthenticatedContext?, clientStores: ClientTabStoreRegistry, features: FeatureAvailability, sessionUser: MobileSessionUser?, appMetadata: BrandingFoundation.AppMetadata?, appLinks: AppLinks? = nil, viewSwitch: NativeViewSwitchState? = nil, onSignOut: (() -> Void)?) {
        self.role = role
        self.tab = tab
        self.theme = theme
        self.typography = typography
        self.context = context
        self.features = features
        self.sessionUser = sessionUser
        self.appMetadata = appMetadata
        self.appLinks = appLinks
        self.onSignOut = onSignOut
        self.clientStores = clientStores
        self.viewSwitch = viewSwitch
    }

    public var body: some View {
        switch (role, tab) {
        case (.owner, .schedule):
            if let context {
                OwnerScheduleLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                OwnerScheduleRootScreen(snapshot: NativePreviewDataFactory.ownerSchedule(), theme: theme, typography: typography, onOpenSession: nil)
            }
        case (.owner, .reports):
            if let context {
                OwnerReportsLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                OwnerReportsRootScreen(snapshot: NativePreviewDataFactory.ownerReports(), theme: theme, typography: typography)
            }
        case (.owner, .inbox):
            if let context {
                InboxLiveScreen(context: context, role: .owner, theme: theme, typography: typography, title: "Inbox", summary: "Your latest conversations.")
            } else {
                InboxRootScreen(snapshot: NativePreviewDataFactory.ownerInbox(), theme: theme, typography: typography)
            }
        case (.owner, .workspace):
            WorkspaceLiveScreen(role: .owner, context: context, features: features, theme: theme, typography: typography)
        case (.owner, .profile):
            LiveProfileScreen(role: .owner, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, context: context, theme: theme, typography: typography, viewSwitch: viewSwitch, onSignOut: onSignOut)
        case (.teacher, .schedule):
            if let context {
                TeacherScheduleLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                TeacherScheduleRootScreen(snapshot: NativePreviewDataFactory.teacherSchedule(), theme: theme, typography: typography, onOpenSession: nil)
            }
        case (.teacher, .growthAcademy):
            if let context {
                TeacherGrowthLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                GrowthAcademyRootScreen(snapshot: NativePreviewDataFactory.teacherGrowthAcademy(), theme: theme, typography: typography, onOpenTrack: nil)
            }
        case (.teacher, .classFlows):
            if let context {
                TeacherClassFlowsLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                ClassFlowsRootScreen(snapshot: NativePreviewDataFactory.teacherClassFlows(), theme: theme, typography: typography, onOpenFlow: nil)
            }
        case (.teacher, .workspace):
            WorkspaceLiveScreen(role: .teacher, context: context, features: features, theme: theme, typography: typography)
        case (.teacher, .profile):
            LiveProfileScreen(role: .teacher, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, context: context, theme: theme, typography: typography, viewSwitch: viewSwitch, onSignOut: onSignOut)
        case (.client, .bookings):
            if let context {
                ClientBookingsLiveScreen(
                    context: context,
                    theme: theme,
                    typography: typography,
                    store: clientStores?.bookings,
                    plansStore: clientStores?.plans
                )
            } else {
                ClientBookingsRootScreen(
                    snapshot: NativePreviewDataFactory.clientBookings(),
                    plansSnapshot: NativePreviewDataFactory.clientPlans(),
                    theme: theme,
                    typography: typography,
                    mutatingCardId: nil,
                    mutatingPlanId: nil,
                    plansLoading: false,
                    plansErrorMessage: nil,
                    selectedDate: .now,
                    onSelectDate: nil,
                    onBrowseOffers: { _ in },
                    onBookingAction: nil,
                    onPlanAction: nil,
                    onReloadPlans: nil,
                    onOpenGiftVouchers: {}
                )
            }
        case (.client, .vault):
            if let context {
                // Video folders with ticks and a player (26 Oct 2026).
                ClientVaultFoldersLiveScreen(
                    context: context,
                    theme: theme,
                    typography: typography,
                    store: clientStores?.vault
                )
            } else {
                VaultRootScreen(snapshot: NativePreviewDataFactory.clientVault(), theme: theme, typography: typography, onOpenCourse: nil)
            }
        case (.client, .inbox):
            if let context {
                InboxLiveScreen(
                    context: context,
                    role: .client,
                    theme: theme,
                    typography: typography,
                    title: "Inbox",
                    summary: "Chat with your studio.",
                    store: clientStores?.inbox
                )
            } else {
                InboxRootScreen(
                    snapshot: InboxSnapshot(
                        title: "Inbox",
                        summary: "Chat with your studio.",
                        threads: [
                            .init(id: "client-thread-1", title: "Studio team", preview: "We’ve held your spot for tomorrow’s 09:30 class.", timestampLabel: "9m", unreadCount: 1),
                            .init(id: "client-thread-2", title: "Mia Turner", preview: "Bring your long loop band for today’s session.", timestampLabel: "1h", unreadCount: 0),
                        ]
                    ),
                    theme: theme,
                    typography: typography
                )
            }
        case (.client, .plans):
            if let context {
                ClientPlansLiveScreen(
                    context: context,
                    theme: theme,
                    typography: typography,
                    store: clientStores?.plans
                )
            } else {
                PlansRootScreen(
                    snapshot: NativePreviewDataFactory.clientPlans(),
                    theme: theme,
                    typography: typography,
                    mutatingPlanId: nil,
                    onPlanAction: nil
                )
            }
        case (.client, .profile):
            LiveProfileScreen(role: .client, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, context: context, theme: theme, typography: typography, viewSwitch: viewSwitch, onSignOut: onSignOut)
        default:
            let blueprint = NativeScreenBlueprintFactory.blueprint(for: role, tab: tab)
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(blueprint.eyebrow.uppercased())
                            .font(NativeTypographyResolver.font(for: .heroEyebrow, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .tracking(1.1)

                        Text(blueprint.title)
                            .font(NativeTypographyResolver.font(for: .heroTitle, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                        Text(blueprint.summary)
                            .font(NativeTypographyResolver.font(for: .body, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if !blueprint.metrics.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 12) {
                                ForEach(Array(blueprint.metrics.enumerated()), id: \.offset) { _, metric in
                                    MetricCard(metric: metric, theme: theme, typography: typography)
                                }
                            }
                        }
                        .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
                    }

                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(Array(blueprint.actions.enumerated()), id: \.offset) { _, item in
                            ActionCard(item: item, theme: theme, typography: typography)
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 32)
            }
        }
    }
}

struct MetricCard: View {
    let metric: ScreenHeroMetric
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(metric.title.uppercased())
                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .tracking(0.6)
            Text(metric.value)
                .font(.system(size: 28, weight: .bold, design: NativeTypographyCatalog.isSerif(typography.displayFontKey) ? .serif : .default))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(metric.detail)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(width: 170, alignment: .leading)
        .padding(18)
        .background(
            ZStack {
                Color(studioHex: theme.surfaceColorHex)
                Color(studioHex: theme.primaryColorHex).opacity(0.04)
            }
        )
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

struct ActionCard: View {
    let item: ScreenActionItem
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            Circle()
                .fill(Color(studioHex: theme.accentSoftHex))
                .frame(width: 42, height: 42)
                .overlay(
                    Image(systemName: "arrow.up.right")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                )

            VStack(alignment: .leading, spacing: 4) {
                Text(item.title)
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text(item.subtitle)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }

            Spacer(minLength: 0)
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

private struct FloatingTabBar: View {
    let items: [RoleTabMetadata]
    @Binding var selectedTab: RootTab
    let theme: StudioTheme
    let typography: StudioTypography
    @GestureState private var dragLocationX: CGFloat? = nil

    var body: some View {
        GeometryReader { proxy in
            let horizontalInset: CGFloat = 10
            let verticalInset: CGFloat = 6
            let shellHeight: CGFloat = 72
            let contentWidth = max(proxy.size.width - (horizontalInset * 2), 0)
            let tabWidth = max(contentWidth / CGFloat(max(items.count, 1)), 0)
            let selectedIndex = CGFloat(items.firstIndex(where: { $0.tab == selectedTab }) ?? 0)
            let indicatorVerticalInset: CGFloat = 2
            let restingCenterX = horizontalInset + (tabWidth * selectedIndex) + (tabWidth / 2)
            let projectedCenterX = dragLocationX ?? restingCenterX
            let highlightedIndex = min(
                max(Int(round((projectedCenterX - horizontalInset - (tabWidth / 2)) / max(tabWidth, 1))), 0),
                max(items.count - 1, 0)
            )
            let leadingIndicatorInset: CGFloat = highlightedIndex == 0 ? 2 : 4
            let trailingIndicatorInset: CGFloat = highlightedIndex == items.count - 1 ? 2 : 4
            let indicatorWidth = max(tabWidth - (leadingIndicatorInset + trailingIndicatorInset), 0)
            let indicatorHeight = shellHeight - (indicatorVerticalInset * 2)
            let minCenterX = horizontalInset + leadingIndicatorInset + (indicatorWidth / 2)
            let maxCenterX = proxy.size.width - horizontalInset - trailingIndicatorInset - (indicatorWidth / 2)
            let activeCenterX = min(
                max(projectedCenterX, minCenterX),
                maxCenterX
            )
            let clampedOffset = activeCenterX - (indicatorWidth / 2)

            ZStack(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(.ultraThinMaterial)
                    .overlay(
                        Capsule(style: .continuous)
                            .fill(shellTint)
                    )
                    .overlay(
                        Capsule(style: .continuous)
                            .stroke(Color.white.opacity(shellIsDark ? 0.12 : 0.22), lineWidth: 0.8)
                    )

                PrismaticSlidingPill(
                    isDark: true,
                    accentSoftHex: theme.accentSoftHex,
                    isDragging: dragLocationX != nil,
                    edgePosition: indicatorEdgePosition(for: highlightedIndex)
                )
                .frame(width: indicatorWidth, height: indicatorHeight)
                .offset(x: clampedOffset, y: indicatorVerticalInset)
                .allowsHitTesting(false)

                HStack(spacing: 0) {
                    ForEach(items, id: \.tab) { item in
                        Button {
                            withAnimation(.spring(response: 0.34, dampingFraction: 0.84)) {
                                selectedTab = item.tab
                            }
                        } label: {
                            VStack(spacing: 4) {
                                tabIcon(for: item, isSelected: selectedTab == item.tab)
                                Text(item.title)
                                    .font(.system(size: 11, weight: selectedTab == item.tab ? .semibold : .medium))
                                    .lineLimit(1)
                            }
                            .offset(y: -2)
                            .foregroundStyle(tabForeground(for: item.tab, highlightedIndex: highlightedIndex))
                            .frame(width: tabWidth, height: shellHeight - (verticalInset * 2))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, horizontalInset)
                .padding(.vertical, verticalInset)
            }
            .frame(height: shellHeight)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .local)
                    .updating($dragLocationX) { value, state, _ in
                        state = value.location.x
                    }
                    .onEnded { value in
                        let clampedX = min(max(value.location.x, minCenterX), maxCenterX)
                        let rawIndex = Int(round((clampedX - horizontalInset - (tabWidth / 2)) / max(tabWidth, 1)))
                        let nextIndex = min(max(rawIndex, 0), max(items.count - 1, 0))
                        guard items.indices.contains(nextIndex) else { return }
                        withAnimation(.interactiveSpring(response: 0.28, dampingFraction: 0.82)) {
                            selectedTab = items[nextIndex].tab
                        }
                    }
            )
        }
        .frame(height: 72)
        .shadow(color: .black.opacity(shellIsDark ? 0.10 : 0.05), radius: 6, x: 0, y: 2)
    }

    private var shellIsDark: Bool {
        perceivedLuminance(hex: theme.canvasColorHex) < 0.42
    }

    private var shellTint: Color {
        shellIsDark ? Color.black.opacity(0.14) : Color.white.opacity(0.09)
    }

    private func tabForeground(for tab: RootTab, highlightedIndex: Int) -> Color {
        let isActive = activeTab(for: highlightedIndex) == tab
        if shellIsDark {
            return isActive ? Color.white.opacity(0.96) : Color.white.opacity(0.78)
        }
        return isActive ? Color.black.opacity(0.94) : Color.black.opacity(0.72)
    }

    private func activeTab(for highlightedIndex: Int) -> RootTab {
        if dragLocationX == nil {
            return selectedTab
        }
        guard items.indices.contains(highlightedIndex) else {
            return selectedTab
        }
        return items[highlightedIndex].tab
    }

    private func indicatorEdgePosition(for highlightedIndex: Int) -> SelectorEdgePosition {
        if highlightedIndex == 0 {
            return .leading
        }
        if highlightedIndex == max(items.count - 1, 0) {
            return .trailing
        }
        return .center
    }

    @ViewBuilder
    private func tabIcon(for item: RoleTabMetadata, isSelected: Bool) -> some View {
        Image(systemName: isSelected ? item.activeSystemImage : item.inactiveSystemImage)
            .font(.system(size: 20, weight: isSelected ? .semibold : .medium))
    }

    private func perceivedLuminance(hex: String) -> Double {
        let sanitized = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        guard sanitized.count == 6, let int = UInt64(sanitized, radix: 16) else {
            return 0.97
        }

        let red = Double((int >> 16) & 0xFF) / 255
        let green = Double((int >> 8) & 0xFF) / 255
        let blue = Double(int & 0xFF) / 255
        return (0.2126 * red) + (0.7152 * green) + (0.0722 * blue)
    }
}

private struct PrismaticSlidingPill: View {
    let isDark: Bool
    let accentSoftHex: String
    let isDragging: Bool
    let edgePosition: SelectorEdgePosition
    @State private var shimmerAngle: Double = -18

    var body: some View {
        selectorShape
            .fill(.ultraThinMaterial)
            .overlay(
                selectorShape.fill(Color.white.opacity(isDark ? 0.02 : 0.06))
            )
            .overlay(
                selectorShape.fill(
                    LinearGradient(
                        colors: [
                            Color.white.opacity(isDark ? 0.1 : 0.18),
                            Color.white.opacity(0.01),
                            Color.black.opacity(isDark ? 0.05 : 0.03)
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
            )
            .overlay(
                selectorShape.fill(
                    RadialGradient(
                        colors: [
                            Color.white.opacity(isDark ? 0.12 : 0.2),
                            Color.clear
                        ],
                        center: .center,
                        startRadius: 4,
                        endRadius: 76
                    )
                )
            )
            .overlay(
                selectorShape.strokeBorder(
                    AngularGradient(
                        colors: [
                            Color.white.opacity(0.55),
                            .cyan.opacity(0.22),
                            .blue.opacity(0.18),
                            .purple.opacity(0.14),
                            .pink.opacity(0.16),
                            .orange.opacity(0.18),
                            .yellow.opacity(0.2),
                            Color.white.opacity(0.55),
                        ],
                        center: .center,
                        angle: .degrees(shimmerAngle)
                    ),
                    lineWidth: 1.1
                )
                .opacity(isDragging ? 0.8 : 0.35)
            )
            .overlay(
                selectorShape.stroke(Color.white.opacity(isDark ? 0.14 : 0.18), lineWidth: 0.65)
            )
            .overlay(
                selectorShape.stroke(
                    LinearGradient(
                        colors: [
                            Color.white.opacity(0.45),
                            Color.clear,
                            Color.white.opacity(0.16)
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 0.8
                )
                .blendMode(.screen)
            )
            .scaleEffect(isDragging ? 1.02 : 1)
            .shadow(color: Color.white.opacity(0.06), radius: 6, x: 0, y: -1)
            .shadow(color: Color(studioHex: accentSoftHex).opacity(isDragging ? 0.1 : 0.04), radius: 12, x: 0, y: 4)
            .onAppear {
                withAnimation(.linear(duration: 4.8).repeatForever(autoreverses: false)) {
                    shimmerAngle = 330
                }
            }
    }

    private var selectorShape: Capsule {
        Capsule(style: .continuous)
    }
}

private enum SelectorEdgePosition {
    case leading
    case center
    case trailing
}

#if canImport(UIKit) && canImport(Combine)
final class KeyboardObserver: ObservableObject {
    @Published private(set) var isVisible = false
    private var cancellables = Set<AnyCancellable>()

    init(center: NotificationCenter = .default) {
        center.publisher(for: UIResponder.keyboardWillShowNotification)
            .merge(with: center.publisher(for: UIResponder.keyboardWillHideNotification))
            .receive(on: RunLoop.main)
            .sink { [weak self] notification in
                self?.isVisible = notification.name == UIResponder.keyboardWillShowNotification
            }
            .store(in: &cancellables)
    }
}
#endif

#Preview("Owner shell") {
    SwiftUIAppShell(role: .owner)
}

#Preview("Teacher shell") {
    SwiftUIAppShell(role: .teacher)
}

#Preview("Client shell") {
    SwiftUIAppShell(role: .client)
}
#endif
