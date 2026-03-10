#if canImport(SwiftUI)
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
#if canImport(Combine)
import Combine
#endif

public struct SwiftUIAppShell: View {
    private let role: AppRole
    private let theme: StudioTheme
    private let typography: StudioTypography
    private let features: FeatureAvailability
    private let context: NativeAuthenticatedContext?
    private let sessionUser: MobileSessionUser?
    private let appMetadata: BrandingFoundation.AppMetadata?
    private let appLinks: AppLinks?
    private let onSignOut: (() -> Void)?
    private let onSwitchStudio: (() -> Void)?
    @State private var selectedTab: RootTab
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
            vaultEnabled: true,
            storeEnabled: false,
            leaderboardsEnabled: true
        ),
        sessionUser: MobileSessionUser? = nil,
        appMetadata: BrandingFoundation.AppMetadata? = nil,
        appLinks: AppLinks? = nil,
        onSignOut: (() -> Void)? = nil,
        onSwitchStudio: (() -> Void)? = nil
    ) {
        self.role = role
        self.theme = theme
        self.typography = typography
        self.context = context
        self.features = features
        self.sessionUser = sessionUser
        self.appMetadata = appMetadata
        self.appLinks = appLinks
        self.onSignOut = onSignOut
        self.onSwitchStudio = onSwitchStudio
        let tabs = RoleWorkspaceFactory.make(role: role).tabs
        _selectedTab = State(initialValue: tabs.first ?? .workspace)
    }

    public var body: some View {
        let workspace = RoleWorkspaceFactory.make(role: role)
        let metadata = RoleTabMetadataFactory.metadata(for: workspace)
        ZStack(alignment: .bottom) {
            Color(studioHex: theme.canvasColorHex)
                .ignoresSafeArea()

            CurrentRootScreen(role: role, tab: selectedTab, theme: theme, typography: typography, context: context, features: features, sessionUser: sessionUser, appMetadata: appMetadata, appLinks: appLinks, onSignOut: onSignOut, onSwitchStudio: onSwitchStudio)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .safeAreaPadding(.bottom, keyboardVisible ? 8 : 92)

            if !keyboardVisible {
                FloatingTabBar(
                    items: metadata,
                    selectedTab: $selectedTab,
                    theme: theme,
                    typography: typography
                )
                .padding(.horizontal, 22)
                .padding(.bottom, 10)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: keyboardVisible)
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
    public let onSwitchStudio: (() -> Void)?

    public init(role: AppRole, tab: RootTab, theme: StudioTheme, typography: StudioTypography, context: NativeAuthenticatedContext?, features: FeatureAvailability, sessionUser: MobileSessionUser?, appMetadata: BrandingFoundation.AppMetadata?, appLinks: AppLinks? = nil, onSignOut: (() -> Void)?, onSwitchStudio: (() -> Void)? = nil) {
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
        self.onSwitchStudio = onSwitchStudio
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
                InboxLiveScreen(context: context, role: .owner, theme: theme, typography: typography, title: "Inbox", summary: "Unread and most recent conversations first.")
            } else {
                InboxRootScreen(snapshot: NativePreviewDataFactory.ownerInbox(), theme: theme, typography: typography)
            }
        case (.owner, .workspace):
            WorkspaceLiveScreen(role: .owner, context: context, features: features, theme: theme, typography: typography)
        case (.owner, .profile):
            LiveProfileScreen(role: .owner, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, logoURL: theme.logoURL, theme: theme, typography: typography, onSignOut: onSignOut, onSwitchStudio: onSwitchStudio)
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
            LiveProfileScreen(role: .teacher, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, logoURL: theme.logoURL, theme: theme, typography: typography, onSignOut: onSignOut, onSwitchStudio: onSwitchStudio)
        case (.client, .bookings):
            if let context {
                ClientBookingsLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                ClientBookingsRootScreen(
                    snapshot: NativePreviewDataFactory.clientBookings(),
                    theme: theme,
                    typography: typography,
                    mutatingCardId: nil,
                    selectedDate: .now,
                    onSelectDate: nil,
                    onBookingAction: nil
                )
            }
        case (.client, .vault):
            if let context {
                ClientVaultLiveScreen(context: context, theme: theme, typography: typography)
            } else {
                VaultRootScreen(snapshot: NativePreviewDataFactory.clientVault(), theme: theme, typography: typography, onOpenCourse: nil)
            }
        case (.client, .inbox):
            if let context {
                InboxLiveScreen(context: context, role: .client, theme: theme, typography: typography, title: "Inbox", summary: "Messages with your studio in one simple thread list.")
            } else {
                InboxRootScreen(
                    snapshot: InboxSnapshot(
                        title: "Inbox",
                        summary: "Messages with your studio in one simple thread list.",
                        threads: [
                            .init(id: "client-thread-1", title: "Current", preview: "We’ve held your spot for tomorrow’s 09:30 class.", timestampLabel: "9m", unreadCount: 1),
                            .init(id: "client-thread-2", title: "Mia Turner", preview: "Bring your long loop band for today’s session.", timestampLabel: "1h", unreadCount: 0),
                        ]
                    ),
                    theme: theme,
                    typography: typography
                )
            }
        case (.client, .plans):
            if let context {
                ClientPlansLiveScreen(context: context, theme: theme, typography: typography)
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
            LiveProfileScreen(role: .client, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, logoURL: theme.logoURL, theme: theme, typography: typography, onSignOut: onSignOut, onSwitchStudio: onSwitchStudio)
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
            Text(metric.title)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Text(metric.value)
                .font(.system(size: 24, weight: .bold, design: NativeTypographyCatalog.isSerif(typography.displayFontKey) ? .serif : .default))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(metric.detail)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(width: 170, alignment: .leading)
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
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
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

private struct FloatingTabBar: View {
    let items: [RoleTabMetadata]
    @Binding var selectedTab: RootTab
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(spacing: 4) {
            ForEach(items, id: \.tab) { item in
                FloatingTabBarItem(
                    item: item,
                    isSelected: selectedTab == item.tab,
                    itemWidth: itemWidth,
                    theme: theme,
                    typography: typography,
                    action: { selectedTab = item.tab }
                )
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 18)
        .frame(maxWidth: shellMaxWidth)
        .background(barBackground)
        .shadow(color: .black.opacity(0.12), radius: 28, x: 0, y: 14)
    }

    private var itemWidth: CGFloat {
        switch items.count {
        case 5:
            return 88
        case 4:
            return 102
        default:
            return 92
        }
    }

    private var shellMaxWidth: CGFloat {
        let horizontalPadding: CGFloat = 36
        let baseWidth = CGFloat(items.count) * itemWidth + CGFloat(max(items.count - 1, 0)) * 4 + horizontalPadding
        return min(baseWidth, 430)
    }

    private var barBackground: some View {
        let chrome = Capsule(style: .continuous)
        return chrome
            .fill(.regularMaterial)
            .overlay(chrome.fill(Color.black.opacity(0.02)))
            .overlay(chrome.stroke(Color.white.opacity(0.18), lineWidth: 0.8))
            .overlay(chrome.stroke(Color.black.opacity(0.05), lineWidth: 0.35))
    }
}

private struct FloatingTabBarItem: View {
    let item: RoleTabMetadata
    let isSelected: Bool
    let itemWidth: CGFloat
    let theme: StudioTheme
    let typography: StudioTypography
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 3) {
                Image(systemName: item.systemImage)
                    .font(.system(size: 20, weight: .medium))
                Text(item.title)
                    .font(.system(size: 12.5, weight: .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(isSelected ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.textMutedHex))
            .frame(width: itemWidth)
            .frame(height: 82)
            .background(tabBackground)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var tabBackground: some View {
        if isSelected {
            Capsule(style: .continuous)
                .fill(Color.white.opacity(0.05))
                .overlay(
                    Capsule(style: .continuous)
                        .fill(Color(studioHex: theme.accentSoftHex).opacity(0.26))
                )
                .overlay(
                    Capsule(style: .continuous)
                        .stroke(Color.white.opacity(0.12), lineWidth: 0.6)
                )
        } else {
            Color.clear
        }
    }
}

#if canImport(UIKit) && canImport(Combine)
private final class KeyboardObserver: ObservableObject {
    @Published fileprivate var isVisible = false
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
