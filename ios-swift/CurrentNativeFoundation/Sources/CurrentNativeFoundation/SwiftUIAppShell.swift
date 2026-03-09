#if canImport(SwiftUI)
import SwiftUI

public struct SwiftUIAppShell: View {
    private let role: AppRole
    private let theme: StudioTheme
    @State private var selectedTab: RootTab

    public init(role: AppRole, theme: StudioTheme = .currentDefault) {
        self.role = role
        self.theme = theme
        let tabs = RoleWorkspaceFactory.make(role: role).tabs
        _selectedTab = State(initialValue: tabs.first ?? .workspace)
    }

    public var body: some View {
        let workspace = RoleWorkspaceFactory.make(role: role)
        let metadata = RoleTabMetadataFactory.metadata(for: workspace)
        ZStack(alignment: .bottom) {
            Color(studioHex: theme.canvasColorHex)
                .ignoresSafeArea()

            CurrentRootScreen(role: role, tab: selectedTab, theme: theme)
                .padding(.bottom, 110)

            FloatingTabBar(
                items: metadata,
                selectedTab: $selectedTab,
                theme: theme
            )
            .padding(.horizontal, 16)
            .padding(.bottom, 12)
        }
    }
}

public struct CurrentRootScreen: View {
    public let role: AppRole
    public let tab: RootTab
    public let theme: StudioTheme

    public init(role: AppRole, tab: RootTab, theme: StudioTheme) {
        self.role = role
        self.tab = tab
        self.theme = theme
    }

    public var body: some View {
        switch (role, tab) {
        case (.owner, .schedule):
            OwnerScheduleRootScreen(snapshot: NativePreviewDataFactory.ownerSchedule(), theme: theme)
        case (.owner, .reports):
            OwnerReportsRootScreen(snapshot: NativePreviewDataFactory.ownerReports(), theme: theme)
        case (.owner, .inbox):
            InboxRootScreen(snapshot: NativePreviewDataFactory.ownerInbox(), theme: theme)
        case (.owner, .workspace):
            WorkspaceRootScreen(snapshot: NativePreviewDataFactory.ownerWorkspace(), theme: theme)
        case (.owner, .profile):
            ProfileRootScreen(snapshot: NativePreviewDataFactory.ownerProfile(), theme: theme)
        case (.teacher, .schedule):
            TeacherScheduleRootScreen(snapshot: NativePreviewDataFactory.teacherSchedule(), theme: theme)
        case (.teacher, .growthAcademy):
            GrowthAcademyRootScreen(snapshot: NativePreviewDataFactory.teacherGrowthAcademy(), theme: theme)
        case (.teacher, .classFlows):
            ClassFlowsRootScreen(snapshot: NativePreviewDataFactory.teacherClassFlows(), theme: theme)
        case (.teacher, .workspace):
            WorkspaceRootScreen(
                snapshot: WorkspaceSnapshot(
                    title: "Workspace",
                    summary: "Secondary tools live here for teachers.",
                    modules: [
                        .init(id: "teacher-inbox", title: "Inbox", subtitle: "Messages and conversations", systemImage: "bubble.left.and.bubble.right.fill"),
                        .init(id: "teacher-leaderboards", title: "Leaderboards", subtitle: "Performance and competitions", systemImage: "trophy.fill"),
                        .init(id: "teacher-vault", title: "Vault", subtitle: "Teacher-only content access", systemImage: "rectangle.stack.fill"),
                        .init(id: "teacher-payments", title: "Invoices", subtitle: "Earnings and billing", systemImage: "creditcard.fill"),
                    ]
                ),
                theme: theme
            )
        case (.teacher, .profile):
            ProfileRootScreen(snapshot: NativePreviewDataFactory.teacherProfile(), theme: theme)
        case (.client, .bookings):
            ClientBookingsRootScreen(snapshot: NativePreviewDataFactory.clientBookings(), theme: theme)
        case (.client, .vault):
            VaultRootScreen(snapshot: NativePreviewDataFactory.clientVault(), theme: theme)
        case (.client, .inbox):
            InboxRootScreen(
                snapshot: InboxSnapshot(
                    title: "Inbox",
                    summary: "Messages with your studio in one simple thread list.",
                    threads: [
                        .init(id: "client-thread-1", title: "Current", preview: "We’ve held your spot for tomorrow’s 09:30 class.", timestampLabel: "9m", unreadCount: 1),
                        .init(id: "client-thread-2", title: "Mia Turner", preview: "Bring your long loop band for today’s session.", timestampLabel: "1h", unreadCount: 0),
                    ]
                ),
                theme: theme
            )
        case (.client, .plans):
            PlansRootScreen(snapshot: NativePreviewDataFactory.clientPlans(), theme: theme)
        case (.client, .profile):
            ProfileRootScreen(snapshot: NativePreviewDataFactory.clientProfile(), theme: theme)
        default:
            let blueprint = NativeScreenBlueprintFactory.blueprint(for: role, tab: tab)
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(blueprint.eyebrow.uppercased())
                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .tracking(1.1)

                        Text(blueprint.title)
                            .font(.system(size: 34, weight: .bold, design: .default))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                        Text(blueprint.summary)
                            .font(.system(size: 16, weight: .regular, design: .default))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if !blueprint.metrics.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 12) {
                                ForEach(Array(blueprint.metrics.enumerated()), id: \.offset) { _, metric in
                                    MetricCard(metric: metric, theme: theme)
                                }
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(Array(blueprint.actions.enumerated()), id: \.offset) { _, item in
                            ActionCard(item: item, theme: theme)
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

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(metric.title)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Text(metric.value)
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(metric.detail)
                .font(.system(size: 13, weight: .medium))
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
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text(item.subtitle)
                    .font(.system(size: 14, weight: .regular))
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

    var body: some View {
        HStack(spacing: 6) {
            ForEach(items, id: \.tab) { item in
                Button {
                    selectedTab = item.tab
                } label: {
                    VStack(spacing: 5) {
                        Image(systemName: item.systemImage)
                            .font(.system(size: 16, weight: .semibold))
                        Text(item.title)
                            .font(.system(size: 11, weight: .semibold))
                            .lineLimit(1)
                    }
                    .foregroundStyle(selectedTab == item.tab ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.textMutedHex))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .background(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .fill(selectedTab == item.tab ? Color(studioHex: theme.accentSoftHex) : .clear)
                    )
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 10)
        .background(.ultraThinMaterial)
        .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 30, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex).opacity(0.9), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.08), radius: 20, x: 0, y: 10)
    }
}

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
