#if canImport(SwiftUI)
import Foundation
import SwiftUI

/// Today: the day at a glance. The class on now (or next) in a big card, four numbers, the day's classes
/// and, for owners, the latest messages.
struct StaffTodayScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette
    let photos: [URL]
    let features: FeatureAvailability
    let firstName: String
    let fullName: String
    let studioName: String
    @ObservedObject var store: StaffDayStore
    let inbox: InboxStore?
    let onOpenProfile: () -> Void
    let onOpenInbox: () -> Void
    let onOpenSchedule: () -> Void
    /// Breeze's card (owners whose studio has Breeze on).
    let breezeEntry: AnyView?

    @StateObject private var takings: StaffFiguresStore
    @State private var openClass: StaffClass?
    @State private var now = Date()
    @State private var showEarlier = false
    private let clock = Timer.publish(every: 30, on: .main, in: .common).autoconnect()

    init(
        role: AppRole,
        context: NativeAuthenticatedContext,
        theme: StudioTheme,
        palette: MemberPalette,
        photos: [URL],
        features: FeatureAvailability,
        firstName: String,
        fullName: String,
        studioName: String,
        store: StaffDayStore,
        inbox: InboxStore?,
        onOpenProfile: @escaping () -> Void,
        onOpenInbox: @escaping () -> Void,
        onOpenSchedule: @escaping () -> Void,
        breezeEntry: AnyView? = nil
    ) {
        self.role = role
        self.context = context
        self.theme = theme
        self.palette = palette
        self.photos = photos
        self.features = features
        self.firstName = firstName
        self.fullName = fullName
        self.studioName = studioName
        self.store = store
        self.inbox = inbox
        self.onOpenProfile = onOpenProfile
        self.onOpenInbox = onOpenInbox
        self.onOpenSchedule = onOpenSchedule
        self.breezeEntry = breezeEntry
        _takings = StateObject(wrappedValue: StaffFiguresStore(baseURL: context.baseURL, token: context.token))
    }

    private var showsTakings: Bool { role == .owner && features.reportsEnabled }
    private var classes: [StaffClass] { store.classes ?? [] }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                    .padding(.horizontal, 24)

                Text(MemberFormat.longDay(now))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 24)
                    .padding(.top, 22)
                StaffTitle(text: firstName.isEmpty ? MemberFormat.greeting(now: now) : "\(MemberFormat.greeting(now: now)), \(firstName)", palette: palette)
                    .padding(.horizontal, 24)
                    .padding(.top, 2)

                if let message = store.errorMessage, store.classes == nil {
                    StaffErrorCard(message: message, palette: palette) { await refresh() }
                        .padding(.horizontal, 16)
                        .padding(.top, 18)
                }

                if let breezeEntry {
                    breezeEntry
                        .padding(.horizontal, 16)
                        .padding(.top, 18)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }

                hero
                    .padding(.horizontal, 16)
                    .padding(.top, 20)

                tiles
                    .padding(.horizontal, 16)
                    .padding(.top, 14)

                if !classes.isEmpty {
                    let later = classes.filter { !$0.isDone(at: now) }
                    let earlier = classes.filter { $0.isDone(at: now) }
                    StaffSectionTitle(
                        text: later.isEmpty ? "Earlier today" : (role == .owner ? "Still to come" : "Your classes today"),
                        palette: palette,
                        actionTitle: "Week",
                        action: onOpenSchedule
                    )
                    .padding(.horizontal, 24)
                    .padding(.top, 26)
                    LazyVStack(spacing: 10) {
                        ForEach(later.isEmpty ? earlier : later) { item in
                            StaffClassRow(item: item, palette: palette, now: now, showsTeacher: role == .owner) {
                                open(item)
                            }
                        }
                        if !later.isEmpty, !earlier.isEmpty {
                            Button {
                                MemberHaptics.select()
                                withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { showEarlier.toggle() }
                            } label: {
                                HStack {
                                    Text("Earlier today · \(earlier.count) done")
                                        .font(.system(size: 15, weight: .bold))
                                    Spacer()
                                    Image(systemName: "chevron.down")
                                        .font(.system(size: 13, weight: .heavy))
                                        .rotationEffect(.degrees(showEarlier ? 180 : 0))
                                }
                                .foregroundStyle(palette.deep)
                                .padding(.horizontal, 18)
                                .frame(height: 50)
                                .background(Capsule().fill(palette.soft))
                            }
                            .buttonStyle(MemberPressStyle())
                            .padding(.top, 4)
                            if showEarlier {
                                ForEach(earlier) { item in
                                    StaffClassRow(item: item, palette: palette, now: now, showsTeacher: role == .owner) {
                                        open(item)
                                    }
                                    .transition(.opacity.combined(with: .move(edge: .top)))
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                }

                if role == .owner, let inbox {
                    StaffInboxPeek(store: inbox, palette: palette, onOpenInbox: onOpenInbox)
                        .padding(.top, 26)
                }
            }
            .padding(.top, 10)
            .padding(.bottom, 28)
        }
        .scrollIndicators(.hidden)
        .refreshable { await refresh() }
        .background(palette.canvas.ignoresSafeArea())
        .staffHidesNavigationBar()
        .navigationDestination(item: $openClass) { item in
            StaffClassScreen(role: role, context: context, theme: theme, palette: palette, item: item, photo: photo(for: item))
        }
        .task {
            if store.classes == nil || !(store.loadedDay.map { Calendar.current.isDateInToday($0) } ?? false) {
                await store.load(day: Date())
            }
        }
        .task {
            if showsTakings, takings.response == nil { await takings.load(days: 1) }
        }
        .onReceive(clock) { now = $0 }
    }

    // MARK: Parts

    private var header: some View {
        HStack(alignment: .center) {
            StaffStudioMark(theme: theme, studioName: studioName, palette: palette)
            Spacer()
            Button(action: onOpenProfile) {
                StaffAvatar(initials: StaffFormat.initials(fullName.isEmpty ? firstName : fullName), palette: palette, size: 44)
                    .overlay(Circle().strokeBorder(palette.card, lineWidth: 2))
                    .shadow(color: .black.opacity(0.1), radius: 6, y: 3)
            }
            .buttonStyle(MemberPressStyle())
            .frame(minWidth: 44, minHeight: 44)
            .accessibilityLabel("Your profile")
        }
    }

    @ViewBuilder
    private var hero: some View {
        if let focus = StaffFocus.pick(classes, now: now) {
            StaffHeroCard(focus: focus, now: now, palette: palette, photo: photo(for: focus.item), showsTeacher: role == .owner) {
                open(focus.item)
            }
        } else if store.classes != nil {
            VStack(alignment: .leading, spacing: 12) {
                Image(systemName: "sun.max.fill")
                    .font(.system(size: 28, weight: .bold))
                Text(role == .owner ? "No classes today" : "Nothing to teach today")
                    .font(.system(size: 26, weight: .heavy))
                    .tracking(-0.8)
                Text("Enjoy the quiet. Your week is one tap away.")
                    .font(.system(size: 15, weight: .medium))
                    .opacity(0.9)
                Button(action: onOpenSchedule) {
                    Text("See the week")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(palette.brand)
                        .padding(.horizontal, 22)
                        .frame(height: 48)
                        .background(Capsule().fill(palette.onBrand))
                }
                .buttonStyle(MemberPressStyle())
                .padding(.top, 4)
            }
            .foregroundStyle(palette.onBrand)
            .padding(24)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 30, style: .continuous).fill(palette.brand))
        } else {
            RoundedRectangle(cornerRadius: 30, style: .continuous)
                .fill(palette.soft)
                .frame(height: 280)
                .overlay(ProgressView().tint(palette.deep))
        }
    }

    private var tiles: some View {
        let summary = StaffDaySummary(classes)
        let loaded = store.classes != nil
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            if showsTakings {
                let revenue = takings.metric("revenue")
                StaffStatTile(
                    label: "Takings today",
                    value: revenue.map { StaffFormat.money($0.value, currency: takings.response?.studio.currency ?? store.currency) } ?? "–",
                    detail: revenue.map { StaffFormat.change($0.changePct) + " vs yesterday" },
                    systemImage: "banknote.fill",
                    palette: palette,
                    detailColor: revenue.map { $0.changePct > 0 ? palette.up : ($0.changePct < 0 ? palette.danger : palette.muted) }
                )
            } else {
                StaffStatTile(
                    label: role == .owner ? "Classes today" : "Classes to teach",
                    value: loaded ? "\(summary.classes)" : "–",
                    detail: classes.first.map { "First at \(StaffFormat.time($0.startsAt))" },
                    systemImage: "calendar",
                    palette: palette
                )
            }
            StaffStatTile(
                label: "Booked",
                value: loaded ? "\(summary.booked)" : "–",
                detail: summary.capacity > 0 ? "\(summary.fillPercent)% of \(summary.capacity) places" : nil,
                systemImage: "person.2.fill",
                palette: palette,
                progress: summary.capacity > 0 ? Double(summary.booked) / Double(summary.capacity) : nil
            )
            StaffStatTile(
                label: "Checked in",
                value: summary.checkedIn.map { "\($0)" } ?? (loaded ? "–" : "–"),
                detail: summary.checkedIn.map { _ in summary.booked > 0 ? "of \(summary.booked) booked" : "No one booked yet" } ?? "Tick people in a class",
                systemImage: "checkmark.circle.fill",
                palette: palette,
                progress: summary.checkedIn.flatMap { checked in summary.booked > 0 ? Double(checked) / Double(summary.booked) : nil }
            )
            StaffStatTile(
                label: "Waiting list",
                value: summary.waitlist.map { "\($0)" } ?? "–",
                detail: summary.waitlist.map { $0 > 0 ? "across \(summary.waitlistClasses) class\(summary.waitlistClasses == 1 ? "" : "es")" : "No one waiting" },
                systemImage: "hourglass",
                palette: palette,
                detailColor: (summary.waitlist ?? 0) > 0 ? palette.warn : nil
            )
        }
    }

    // MARK: Actions

    private func open(_ item: StaffClass) {
        MemberHaptics.tap()
        openClass = item
    }

    private func photo(for item: StaffClass) -> URL? {
        item.photoURL ?? MemberFormat.photo(for: item.id, in: photos)
    }

    private func refresh() async {
        now = Date()
        await store.load(day: Date())
        if showsTakings { await takings.load(days: 1) }
        if let inbox { await inbox.load(title: "Inbox", summary: "Your latest conversations.") }
    }
}

/// The big card: the class on now or next, how full it is and how many are in.
struct StaffHeroCard: View {
    let focus: StaffFocus
    let now: Date
    let palette: MemberPalette
    let photo: URL?
    let showsTeacher: Bool
    let action: () -> Void

    private var item: StaffClass { focus.item }
    private var hasPhoto: Bool { photo != nil }
    private var foreground: Color { hasPhoto ? .white : palette.onBrand }

    private var chip: String {
        switch focus {
        case .live: return "On now · \(StaffFormat.minutesLeft(until: item.endsAt, now: now))"
        case .next: return "Up next · \(StaffFormat.countdown(to: item.startsAt, now: now))"
        case .finished: return "Done for today"
        }
    }

    var body: some View {
        Button(action: action) {
            ZStack(alignment: .topLeading) {
                if hasPhoto {
                    MemberPhoto(url: photo, palette: palette)
                    LinearGradient(colors: [.black.opacity(0.15), .black.opacity(0.82)], startPoint: .top, endPoint: .bottom)
                } else {
                    palette.brand
                    // A soft sweep of light across the studio colour.
                    RadialGradient(colors: [palette.onBrand.opacity(0.16), .clear], center: .topTrailing, startRadius: 10, endRadius: 320)
                }

                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 6) {
                        if case .live = focus {
                            Circle().fill(Color.red).frame(width: 7, height: 7)
                        }
                        Text(chip)
                            .font(.system(size: 13, weight: .heavy))
                    }
                    .foregroundStyle(hasPhoto ? Color.black : palette.brand)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(hasPhoto ? Color.white.opacity(0.94) : palette.onBrand))

                    Spacer(minLength: 18)

                    HStack(alignment: .bottom, spacing: 12) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(StaffFormat.time(item.startsAt))
                                .font(.system(size: 46, weight: .heavy))
                                .tracking(-1.8)
                                .monospacedDigit()
                            Text(item.title)
                                .font(.system(size: 24, weight: .bold))
                                .tracking(-0.6)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                            Text(detail)
                                .font(.system(size: 15, weight: .medium))
                                .opacity(0.92)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                        Spacer(minLength: 0)
                        StaffFillRing(
                            value: item.fill,
                            label: "\(item.booked)",
                            sublabel: "of \(item.capacity)",
                            track: foreground.opacity(0.22),
                            fill: foreground,
                            text: foreground,
                            size: 92,
                            lineWidth: 9
                        )
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(checkLine)
                                .font(.system(size: 14, weight: .bold))
                            Spacer()
                            Text("Open class")
                                .font(.system(size: 14, weight: .heavy))
                            Image(systemName: "arrow.right")
                                .font(.system(size: 13, weight: .heavy))
                        }
                        StaffBar(value: checkFraction, track: foreground.opacity(0.22), fill: foreground, height: 6)
                    }
                    .padding(.top, 18)
                }
                .foregroundStyle(foreground)
                .padding(20)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
            .frame(height: hasPhoto ? 360 : 300)
            .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
            .shadow(color: palette.brand.opacity(hasPhoto ? 0 : 0.28), radius: 22, y: 14)
            .shadow(color: .black.opacity(0.12), radius: 12, y: 8)
        }
        .buttonStyle(MemberPressStyle())
        .accessibilityLabel("\(chip). \(item.title) at \(StaffFormat.time(item.startsAt)). \(item.booked) of \(item.capacity) booked. \(checkLine).")
    }

    private var detail: String {
        var parts: [String] = []
        if showsTeacher, !item.teacherName.isEmpty { parts.append("with \(MemberFormat.firstName(item.teacherName))") }
        if !item.locationName.isEmpty { parts.append(item.locationName) }
        if item.minutes > 0 { parts.append("\(item.minutes) min") }
        return parts.joined(separator: " · ")
    }

    private var checkLine: String {
        guard let checked = item.checkedIn else { return item.booked == 0 ? "No one booked yet" : "\(item.booked) booked" }
        if item.booked == 0 { return "No one booked yet" }
        return "\(checked) of \(item.booked) checked in"
    }

    private var checkFraction: Double {
        guard let checked = item.checkedIn, item.booked > 0 else { return 0 }
        return Double(checked) / Double(item.booked)
    }
}

/// Up to three latest conversations on Today, with a way into the Inbox.
private struct StaffInboxPeek: View {
    @ObservedObject var store: InboxStore
    let palette: MemberPalette
    let onOpenInbox: () -> Void

    var body: some View {
        let threads = Array((store.snapshot?.threads ?? []).prefix(3))
        if !threads.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                StaffSectionTitle(text: "Messages", palette: palette, actionTitle: "See all", action: onOpenInbox)
                    .padding(.horizontal, 24)
                VStack(spacing: 0) {
                    ForEach(Array(threads.enumerated()), id: \.element.id) { index, thread in
                        Button(action: onOpenInbox) {
                            HStack(spacing: 12) {
                                StaffAvatar(initials: StaffFormat.initials(thread.title), palette: palette, size: 42)
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack {
                                        Text(thread.title)
                                            .font(.system(size: 16, weight: thread.unreadCount > 0 ? .heavy : .bold))
                                            .foregroundStyle(palette.ink)
                                            .lineLimit(1)
                                        Spacer()
                                        Text(thread.timestampLabel)
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(palette.muted)
                                    }
                                    Text(thread.preview)
                                        .font(.system(size: 14, weight: .medium))
                                        .foregroundStyle(thread.unreadCount > 0 ? palette.ink : palette.muted)
                                        .lineLimit(1)
                                }
                                if thread.unreadCount > 0 {
                                    Circle().fill(palette.brand).frame(width: 10, height: 10)
                                        .accessibilityLabel("Unread")
                                }
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 12)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(MemberPressStyle())
                        if index < threads.count - 1 {
                            Divider().overlay(palette.line).padding(.leading, 70)
                        }
                    }
                }
                .memberCard(palette, radius: 24)
                .padding(.horizontal, 16)
            }
        }
    }
}
#endif
