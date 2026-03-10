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
        onSignOut: (() -> Void)? = nil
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
        let tabs = RoleWorkspaceFactory.make(role: role).tabs
        _selectedTab = State(initialValue: tabs.first ?? .workspace)
    }

    public var body: some View {
        let workspace = RoleWorkspaceFactory.make(role: role)
        let metadata = RoleTabMetadataFactory.metadata(for: workspace)
        ZStack(alignment: .bottom) {
            Color(studioHex: theme.canvasColorHex)
                .ignoresSafeArea()

            CurrentRootScreen(role: role, tab: selectedTab, theme: theme, typography: typography, context: context, features: features, sessionUser: sessionUser, appMetadata: appMetadata, appLinks: appLinks, onSignOut: onSignOut)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .safeAreaPadding(.bottom, keyboardVisible ? 12 : 18)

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
            LiveProfileScreen(role: .owner, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, theme: theme, typography: typography, onSignOut: onSignOut)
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
            LiveProfileScreen(role: .teacher, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, theme: theme, typography: typography, onSignOut: onSignOut)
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
            LiveProfileScreen(role: .client, user: sessionUser, appMetadata: appMetadata, appLinks: appLinks, theme: theme, typography: typography, onSignOut: onSignOut)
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
        GeometryReader { proxy in
            let horizontalInset: CGFloat = 10
            let verticalInset: CGFloat = 8
            let shellHeight: CGFloat = 92
            let tabWidth = max((proxy.size.width - (horizontalInset * 2)) / CGFloat(max(items.count, 1)), 0)
            let selectedIndex = CGFloat(items.firstIndex(where: { $0.tab == selectedTab }) ?? 0)
            let indicatorWidth = max(tabWidth - 8, 0)

            ZStack(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(.regularMaterial)
                    .overlay(
                        Capsule(style: .continuous)
                            .fill(shellTint)
                    )
                    .overlay(
                        Capsule(style: .continuous)
                            .stroke(Color.white.opacity(shellIsDark ? 0.15 : 0.26), lineWidth: 0.8)
                    )
                    .overlay(
                        Capsule(style: .continuous)
                            .stroke(Color.black.opacity(shellIsDark ? 0.2 : 0.05), lineWidth: 0.35)
                    )

                PrismaticSlidingPill(
                    isDark: shellIsDark,
                    accentSoftHex: theme.accentSoftHex
                )
                .frame(width: indicatorWidth, height: shellHeight - (verticalInset * 2))
                .offset(x: horizontalInset + 4 + (selectedIndex * tabWidth), y: verticalInset)

                HStack(spacing: 0) {
                    ForEach(items, id: \.tab) { item in
                        Button {
                            withAnimation(.spring(response: 0.34, dampingFraction: 0.84)) {
                                selectedTab = item.tab
                            }
                        } label: {
                            VStack(spacing: 4) {
                                Image(systemName: selectedTab == item.tab ? item.activeSystemImage : item.inactiveSystemImage)
                                    .font(.system(size: 21, weight: selectedTab == item.tab ? .semibold : .medium))
                                Text(item.title)
                                    .font(.system(size: 11.5, weight: selectedTab == item.tab ? .semibold : .medium))
                                    .lineLimit(1)
                            }
                            .foregroundStyle(selectedTab == item.tab ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.textMutedHex).opacity(0.88))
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
        }
        .frame(height: 92)
        .shadow(color: .black.opacity(shellIsDark ? 0.24 : 0.12), radius: 28, x: 0, y: 12)
    }

    private var shellIsDark: Bool {
        perceivedLuminance(hex: theme.canvasColorHex) < 0.42
    }

    private var shellTint: Color {
        shellIsDark ? Color.black.opacity(0.2) : Color.white.opacity(0.08)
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
    @State private var shimmerAngle: Double = -18

    var body: some View {
        let capsule = Capsule(style: .continuous)

        capsule
            .fill(.ultraThinMaterial)
            .overlay(
                capsule.fill(isDark ? Color.white.opacity(0.06) : Color.white.opacity(0.12))
            )
            .overlay(
                capsule.fill(
                    LinearGradient(
                        colors: [
                            Color.white.opacity(isDark ? 0.18 : 0.28),
                            Color.white.opacity(0.04),
                            Color.black.opacity(isDark ? 0.08 : 0.03)
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
            )
            .overlay(
                capsule.fill(
                    RadialGradient(
                        colors: [
                            Color.white.opacity(isDark ? 0.12 : 0.24),
                            Color.clear
                        ],
                        center: .topLeading,
                        startRadius: 4,
                        endRadius: 56
                    )
                )
            )
            .overlay(
                capsule.strokeBorder(
                    AngularGradient(
                        colors: [
                            .pink.opacity(0.9),
                            .orange.opacity(0.82),
                            .yellow.opacity(0.78),
                            .mint.opacity(0.7),
                            .blue.opacity(0.82),
                            .purple.opacity(0.86),
                            .pink.opacity(0.9),
                        ],
                        center: .center,
                        angle: .degrees(shimmerAngle)
                    ),
                    lineWidth: 1.2
                )
                .opacity(isDark ? 0.72 : 0.58)
            )
            .overlay(
                capsule.stroke(Color.white.opacity(isDark ? 0.12 : 0.18), lineWidth: 0.6)
            )
            .shadow(color: Color(studioHex: accentSoftHex).opacity(isDark ? 0.18 : 0.1), radius: 10, x: 0, y: 4)
            .onAppear {
                withAnimation(.linear(duration: 5.6).repeatForever(autoreverses: false)) {
                    shimmerAngle = 342
                }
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
