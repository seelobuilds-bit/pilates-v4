#if canImport(SwiftUI)
import SwiftUI

struct OwnerScheduleRootScreen: View {
    let snapshot: OwnerScheduleSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenSession: ((NativeScheduleBlock) -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Schedule",
                    title: snapshot.dayLabel,
                    summary: snapshot.nowSummary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: snapshot.nextSummary
                )

                NativeSection(title: "Quick actions", theme: theme) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 12) {
                            ForEach(Array(snapshot.quickActions.enumerated()), id: \.offset) { _, action in
                                NativeMiniActionCard(item: action, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                        }
                    }
                }

                NativeSection(title: "Today timeline", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.timeline) { block in
                            if let onOpenSession {
                                Button {
                                    onOpenSession(block)
                                } label: {
                                    NativeTimelineCard(block: block, theme: theme)
                                        .environment(\.nativeTypography, typography)
                                }
                                .buttonStyle(.plain)
                            } else {
                                NativeTimelineCard(block: block, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                        }
                    }
                }

                NativeSection(title: "Inbox highlights", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.inboxHighlights) { thread in
                            NativeConversationCard(thread: thread, theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct TeacherScheduleRootScreen: View {
    let snapshot: TeacherScheduleSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenSession: ((NativeScheduleBlock) -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Schedule",
                    title: snapshot.dayLabel,
                    summary: snapshot.teachingFocus,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                NativeSection(title: "Today’s teaching", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.timeline) { block in
                            if let onOpenSession {
                                Button {
                                    onOpenSession(block)
                                } label: {
                                    NativeTimelineCard(block: block, theme: theme)
                                        .environment(\.nativeTypography, typography)
                                }
                                .buttonStyle(.plain)
                            } else {
                                NativeTimelineCard(block: block, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                        }
                    }
                }

                NativeSection(title: "Prep", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(Array(snapshot.prepActions.enumerated()), id: \.offset) { _, action in
                            ActionCard(item: action, theme: theme, typography: typography)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct ClientBookingsRootScreen: View {
    let snapshot: ClientBookingsSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let mutatingCardId: String?
    let selectedDate: Date
    let onSelectDate: ((Date) async -> Void)?
    let onBookingAction: ((NativeBookingCard) -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Bookings",
                    title: "Your schedule",
                    summary: snapshot.creditSummary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: "Upcoming first. Book next below."
                )

                NativeSection(title: "Upcoming bookings", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.upcoming) { booking in
                            NativeBookingCardView(
                                card: booking,
                                theme: theme,
                                isBusy: mutatingCardId == booking.id,
                                onAction: onBookingAction == nil ? nil : { onBookingAction?(booking) }
                            )
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }

                NativeDayNavigator(
                    selectedDate: .constant(selectedDate),
                    theme: theme,
                    typography: typography,
                    onSelectDate: { date in
                        await onSelectDate?(date)
                    }
                )

                NativeSection(title: "Book next", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.bookNext) { booking in
                            NativeBookingCardView(
                                card: booking,
                                theme: theme,
                                isBusy: mutatingCardId == booking.id,
                                onAction: onBookingAction == nil ? nil : { onBookingAction?(booking) }
                            )
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct OwnerReportsRootScreen: View {
    let snapshot: OwnerReportsSnapshot
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Reports",
                    title: snapshot.dateLabel,
                    summary: "Core business numbers first.",
                    theme: theme,
                    typography: typography,
                    trailingDetail: "Revenue, bookings, occupancy, cancellations, upcoming classes"
                )

                NativeSection(title: "At a glance", theme: theme) {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        ForEach(snapshot.metrics) { metric in
                            NativeMetricPanelCard(metric: metric, theme: theme, typography: typography)
                        }
                    }
                }

                NativeSection(title: "Upcoming classes today", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.upcomingClassesSummary) { block in
                            NativeTimelineCard(block: block, theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct InboxRootScreen: View {
    let snapshot: InboxSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let searchText: Binding<String>?
    let showUnreadOnly: Binding<Bool>?

    init(
        snapshot: InboxSnapshot,
        theme: StudioTheme,
        typography: StudioTypography,
        searchText: Binding<String>? = nil,
        showUnreadOnly: Binding<Bool>? = nil
    ) {
        self.snapshot = snapshot
        self.theme = theme
        self.typography = typography
        self.searchText = searchText
        self.showUnreadOnly = showUnreadOnly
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
                            NativeConversationCard(thread: thread, theme: theme)
                                .environment(\.nativeTypography, typography)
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

struct NativeFilterToggleRow: View {
    let title: String
    let isOn: Binding<Bool>
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack {
            Button {
                isOn.wrappedValue.toggle()
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: isOn.wrappedValue ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                        .font(.system(size: 16, weight: .medium))
                    Text(title)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                }
                .foregroundStyle(isOn.wrappedValue ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.textMutedHex))
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(
                    Capsule(style: .continuous)
                        .fill(isOn.wrappedValue ? Color(studioHex: theme.accentSoftHex).opacity(0.65) : Color(studioHex: theme.surfaceColorHex))
                )
                .overlay(
                    Capsule(style: .continuous)
                        .stroke(isOn.wrappedValue ? Color(studioHex: theme.primaryColorHex).opacity(0.18) : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                )
            }
            .buttonStyle(.plain)

            Spacer(minLength: 0)
        }
    }
}

struct WorkspaceRootScreen: View {
    let snapshot: WorkspaceSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let searchText: Binding<String>?
    let onOpenModule: ((NativeModuleCard) -> Void)?

    init(
        snapshot: WorkspaceSnapshot,
        theme: StudioTheme,
        typography: StudioTypography,
        searchText: Binding<String>? = nil,
        onOpenModule: ((NativeModuleCard) -> Void)?
    ) {
        self.snapshot = snapshot
        self.theme = theme
        self.typography = typography
        self.searchText = searchText
        self.onOpenModule = onOpenModule
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Workspace",
                    title: snapshot.title,
                    summary: snapshot.summary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                if let searchText {
                    NativeSearchField(
                        placeholder: "Search modules",
                        text: searchText,
                        theme: theme,
                        typography: typography
                    )
                }

                NativeSection(title: "Modules", theme: theme) {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        ForEach(snapshot.modules) { module in
                            NativeModuleCardButton(module: module, theme: theme, typography: typography, action: onOpenModule)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

private struct NativeModuleCardButton: View {
    let module: NativeModuleCard
    let theme: StudioTheme
    let typography: StudioTypography
    let action: ((NativeModuleCard) -> Void)?

    var body: some View {
        Group {
            if let action {
                Button {
                    action(module)
                } label: {
                    NativeModuleCardView(module: module, theme: theme)
                        .environment(\.nativeTypography, typography)
                }
                .buttonStyle(.plain)
            } else {
                NativeModuleCardView(module: module, theme: theme)
                    .environment(\.nativeTypography, typography)
            }
        }
    }
}

struct GrowthAcademyRootScreen: View {
    let snapshot: GrowthAcademySnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let searchText: Binding<String>?
    let onOpenTrack: ((NativeLibraryCard) -> Void)?

    init(
        snapshot: GrowthAcademySnapshot,
        theme: StudioTheme,
        typography: StudioTypography,
        searchText: Binding<String>? = nil,
        onOpenTrack: ((NativeLibraryCard) -> Void)?
    ) {
        self.snapshot = snapshot
        self.theme = theme
        self.typography = typography
        self.searchText = searchText
        self.onOpenTrack = onOpenTrack
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Growth Academy",
                    title: snapshot.continueTitle,
                    summary: snapshot.continueSubtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: "Continue first, then content"
                )

                if let searchText {
                    NativeSearchField(
                        placeholder: "Search growth content",
                        text: searchText,
                        theme: theme,
                        typography: typography
                    )
                }

                NativeSection(title: "Recommended", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(filteredTracks) { track in
                            NativeLibraryCardButton(item: track, theme: theme, typography: typography, action: onOpenTrack)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }

    private var filteredTracks: [NativeLibraryCard] {
        let query = searchText?.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        guard !query.isEmpty else { return snapshot.tracks }
        return snapshot.tracks.filter { track in
            [track.title, track.subtitle, track.category, track.progressLabel ?? ""]
                .joined(separator: " ")
                .lowercased()
                .contains(query)
        }
    }
}

struct ClassFlowsRootScreen: View {
    let snapshot: ClassFlowsSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let searchText: Binding<String>?
    let onOpenFlow: ((NativeLibraryCard) -> Void)?

    init(
        snapshot: ClassFlowsSnapshot,
        theme: StudioTheme,
        typography: StudioTypography,
        searchText: Binding<String>? = nil,
        onOpenFlow: ((NativeLibraryCard) -> Void)?
    ) {
        self.snapshot = snapshot
        self.theme = theme
        self.typography = typography
        self.searchText = searchText
        self.onOpenFlow = onOpenFlow
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Class Flows",
                    title: "Browse the library",
                    summary: snapshot.searchHint,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                if let searchText {
                    NativeSearchField(
                        placeholder: "Search flows",
                        text: searchText,
                        theme: theme,
                        typography: typography
                    )
                }

                NativeSection(title: "Categories", theme: theme) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(snapshot.categories, id: \.self) { category in
                                Text(category)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 10)
                                    .background(Color(studioHex: theme.accentSoftHex))
                                    .clipShape(Capsule())
                            }
                        }
                    }
                }

                NativeSection(title: "Flows", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.flows) { flow in
                            NativeLibraryCardButton(item: flow, theme: theme, typography: typography, action: onOpenFlow)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct VaultRootScreen: View {
    let snapshot: VaultSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let searchText: Binding<String>?
    let onOpenCourse: ((NativeLibraryCard) -> Void)?

    init(
        snapshot: VaultSnapshot,
        theme: StudioTheme,
        typography: StudioTypography,
        searchText: Binding<String>? = nil,
        onOpenCourse: ((NativeLibraryCard) -> Void)?
    ) {
        self.snapshot = snapshot
        self.theme = theme
        self.typography = typography
        self.searchText = searchText
        self.onOpenCourse = onOpenCourse
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Vault",
                    title: snapshot.continueTitle,
                    summary: snapshot.continueSubtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: "Continue and featured first"
                )

                if let searchText {
                    NativeSearchField(
                        placeholder: "Search the vault",
                        text: searchText,
                        theme: theme,
                        typography: typography
                    )
                }

                NativeSection(title: "Featured", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.featured) { item in
                            NativeLibraryCardButton(item: item, theme: theme, typography: typography, action: onOpenCourse)
                        }
                    }
                }

                NativeSection(title: "Library", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.library) { item in
                            NativeLibraryCardButton(item: item, theme: theme, typography: typography, action: onOpenCourse)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

private struct NativeLibraryCardButton: View {
    let item: NativeLibraryCard
    let theme: StudioTheme
    let typography: StudioTypography
    let action: ((NativeLibraryCard) -> Void)?

    var body: some View {
        Group {
            if let action {
                Button {
                    action(item)
                } label: {
                    NativeLibraryCardView(item: item, theme: theme)
                        .environment(\.nativeTypography, typography)
                }
                .buttonStyle(.plain)
            } else {
                NativeLibraryCardView(item: item, theme: theme)
                    .environment(\.nativeTypography, typography)
            }
        }
    }
}

struct NativeSearchField: View {
    let placeholder: String
    @Binding var text: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            TextField(placeholder, text: $text)
                .textFieldStyle(.plain)
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 14)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

struct PlansRootScreen: View {
    let snapshot: PlansSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let mutatingPlanId: String?
    let onPlanAction: ((NativeBookingCard) -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Plans",
                    title: snapshot.creditSummary,
                    summary: snapshot.statusSummary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                NativeSection(title: "Current plans", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.plans) { plan in
                            NativeBookingCardView(
                                card: plan,
                                theme: theme,
                                isBusy: mutatingPlanId == plan.id,
                                onAction: onPlanAction == nil ? nil : { onPlanAction?(plan) }
                            )
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct ProfileRootScreen: View {
    let snapshot: ProfileSnapshot
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Profile",
                    title: snapshot.title,
                    summary: snapshot.summary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                NativeSection(title: "Summary", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.items) { item in
                            NativeProfileItemCard(item: item, theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }

                NativeSection(title: "Actions", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(Array(snapshot.actions.enumerated()), id: \.offset) { _, action in
                            ActionCard(item: action, theme: theme, typography: typography)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct NativeHeroCard: View {
    let eyebrow: String
    let title: String
    let summary: String
    let theme: StudioTheme
    let typography: StudioTypography
    let trailingDetail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(eyebrow.uppercased())
                .font(NativeTypographyResolver.font(for: .heroEyebrow, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .tracking(1.1)

            Text(title)
                .font(NativeTypographyResolver.font(for: .heroTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Text(summary)
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            if let trailingDetail, !trailingDetail.isEmpty {
                Text(trailingDetail)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
            }
        }
        .padding(22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

struct NativeSection<Content: View>: View {
    let title: String
    let theme: StudioTheme
    @ViewBuilder let content: Content
    @Environment(\.nativeTypography) private var typography

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            content
        }
    }
}

struct NativeMiniActionCard: View {
    let item: ScreenActionItem
    let theme: StudioTheme
    @Environment(\.nativeTypography) private var typography

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(item.title)
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(item.subtitle)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(width: 190, alignment: .leading)
        .padding(16)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

struct NativeTimelineCard: View {
    let block: NativeScheduleBlock
    let theme: StudioTheme
    @Environment(\.nativeTypography) private var typography

    var statusColor: Color {
        switch block.statusTone {
        case .active:
            return Color(studioHex: theme.primaryColorHex)
        case .warning:
            return Color.orange
        case .calm:
            return Color(studioHex: theme.textMutedHex)
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(block.startTimeLabel)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text(block.endTimeLabel)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
            .frame(width: 64, alignment: .leading)

            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(block.title)
                            .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        Text(block.subtitle)
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                    Spacer(minLength: 0)
                    Text(block.statusLabel)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(statusColor)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(statusColor.opacity(0.12))
                        .clipShape(Capsule())
                }

                HStack(spacing: 10) {
                    Label(block.locationName, systemImage: "mappin.and.ellipse")
                    Label(block.occupancyLabel, systemImage: "person.2.fill")
                }
                .font(.system(size: 13, weight: .medium))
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

struct NativeConversationCard: View {
    let thread: NativeConversationPreview
    let theme: StudioTheme
    @Environment(\.nativeTypography) private var typography

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle()
                .fill(Color(studioHex: theme.accentSoftHex))
                .frame(width: 42, height: 42)
                .overlay(
                    Text(String(thread.title.prefix(1)))
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                )

            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(thread.title)
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Spacer(minLength: 0)
                    Text(thread.timestampLabel)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }

                Text(thread.preview)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    .lineLimit(2)

                if thread.unreadCount > 0 {
                    Text("\(thread.unreadCount) unread")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                }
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

struct NativeBookingCardView: View {
    let card: NativeBookingCard
    let theme: StudioTheme
    let isBusy: Bool
    let onAction: (() -> Void)?
    @Environment(\.nativeTypography) private var typography

    var actionColor: Color {
        switch card.tone {
        case .active:
            return Color(studioHex: theme.primaryColorHex)
        case .warning:
            return Color.orange
        case .calm:
            return Color(studioHex: theme.textMutedHex)
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text(card.title)
                    .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text(card.scheduleLabel)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))

                HStack(spacing: 10) {
                    Label(card.teacherName, systemImage: "person.fill")
                    Label(card.locationName, systemImage: "mappin.and.ellipse")
                }
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }

            Spacer(minLength: 0)

            if let onAction, card.actionKind != nil {
                Button(action: onAction) {
                    HStack(spacing: 6) {
                        if isBusy {
                            ProgressView()
                                .controlSize(.small)
                                .tint(actionColor)
                        }
                        Text(isBusy ? "Working..." : card.actionLabel)
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(actionColor)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(actionColor.opacity(0.12))
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(isBusy)
            } else {
                Text(card.actionLabel)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(actionColor)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(actionColor.opacity(0.12))
                    .clipShape(Capsule())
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

struct NativeMetricPanelCard: View {
    let metric: NativeMetricPanel
    let theme: StudioTheme
    let typography: StudioTypography

    var accentColor: Color {
        switch metric.tone {
        case .active:
            return Color(studioHex: theme.primaryColorHex)
        case .warning:
            return Color.orange
        case .calm:
            return Color(studioHex: theme.textMutedHex)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(metric.title)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Text(metric.value)
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(metric.detail)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(accentColor)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

struct NativeModuleCardView: View {
    let module: NativeModuleCard
    let theme: StudioTheme
    @Environment(\.nativeTypography) private var typography

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Image(systemName: module.systemImage)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .frame(width: 38, height: 38)
                .background(Color(studioHex: theme.accentSoftHex))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

            Text(module.title)
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Text(module.subtitle)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: 150, alignment: .topLeading)
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

struct NativeLibraryCardView: View {
    let item: NativeLibraryCard
    let theme: StudioTheme
    @Environment(\.nativeTypography) private var typography

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(item.category.uppercased())
                    .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                    .tracking(0.8)
                Spacer(minLength: 0)
                if let progress = item.progressLabel, !progress.isEmpty {
                    Text(progress)
                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
            }

            Text(item.title)
                .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Text(item.subtitle)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

struct NativeProfileItemCard: View {
    let item: NativeProfileItem
    let theme: StudioTheme
    @Environment(\.nativeTypography) private var typography

    var body: some View {
        HStack(alignment: .top) {
            Text(item.label)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Spacer(minLength: 16)
            Text(item.value)
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .multilineTextAlignment(.trailing)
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

private struct NativeTypographyEnvironmentKey: EnvironmentKey {
    static let defaultValue: StudioTypography = .currentDefault
}

extension EnvironmentValues {
    var nativeTypography: StudioTypography {
        get { self[NativeTypographyEnvironmentKey.self] }
        set { self[NativeTypographyEnvironmentKey.self] = newValue }
    }
}
#endif
