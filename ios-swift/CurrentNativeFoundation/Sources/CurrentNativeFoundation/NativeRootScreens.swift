#if canImport(SwiftUI)
import SwiftUI

struct OwnerScheduleRootScreen: View {
    let snapshot: OwnerScheduleSnapshot
    let theme: StudioTheme

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Schedule",
                    title: snapshot.dayLabel,
                    summary: snapshot.nowSummary,
                    theme: theme,
                    trailingDetail: snapshot.nextSummary
                )

                NativeSection(title: "Quick actions", theme: theme) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 12) {
                            ForEach(Array(snapshot.quickActions.enumerated()), id: \.offset) { _, action in
                                NativeMiniActionCard(item: action, theme: theme)
                            }
                        }
                    }
                }

                NativeSection(title: "Today timeline", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.timeline) { block in
                            NativeTimelineCard(block: block, theme: theme)
                        }
                    }
                }

                NativeSection(title: "Inbox highlights", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.inboxHighlights) { thread in
                            NativeConversationCard(thread: thread, theme: theme)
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

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Schedule",
                    title: snapshot.dayLabel,
                    summary: snapshot.teachingFocus,
                    theme: theme,
                    trailingDetail: nil
                )

                NativeSection(title: "Today’s teaching", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.timeline) { block in
                            NativeTimelineCard(block: block, theme: theme)
                        }
                    }
                }

                NativeSection(title: "Prep", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(Array(snapshot.prepActions.enumerated()), id: \.offset) { _, action in
                            ActionCard(item: action, theme: theme)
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

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Bookings",
                    title: "Your schedule",
                    summary: snapshot.creditSummary,
                    theme: theme,
                    trailingDetail: "Upcoming first. Book next below."
                )

                NativeSection(title: "Upcoming bookings", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.upcoming) { booking in
                            NativeBookingCardView(card: booking, theme: theme)
                        }
                    }
                }

                NativeSection(title: "Book next", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.bookNext) { booking in
                            NativeBookingCardView(card: booking, theme: theme)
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
    let trailingDetail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(eyebrow.uppercased())
                .font(.system(size: 12, weight: .semibold, design: .rounded))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .tracking(1.1)

            Text(title)
                .font(.system(size: 34, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Text(summary)
                .font(.system(size: 16, weight: .regular))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            if let trailingDetail, !trailingDetail.isEmpty {
                Text(trailingDetail)
                    .font(.system(size: 14, weight: .medium))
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

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.system(size: 21, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            content
        }
    }
}

struct NativeMiniActionCard: View {
    let item: ScreenActionItem
    let theme: StudioTheme

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(item.title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(item.subtitle)
                .font(.system(size: 13, weight: .medium))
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
                            .font(.system(size: 17, weight: .semibold))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        Text(block.subtitle)
                            .font(.system(size: 14, weight: .regular))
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
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Spacer(minLength: 0)
                    Text(thread.timestampLabel)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }

                Text(thread.preview)
                    .font(.system(size: 14, weight: .regular))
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
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text(card.scheduleLabel)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))

                HStack(spacing: 10) {
                    Label(card.teacherName, systemImage: "person.fill")
                    Label(card.locationName, systemImage: "mappin.and.ellipse")
                }
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }

            Spacer(minLength: 0)

            Text(card.actionLabel)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(actionColor)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(actionColor.opacity(0.12))
                .clipShape(Capsule())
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
#endif
