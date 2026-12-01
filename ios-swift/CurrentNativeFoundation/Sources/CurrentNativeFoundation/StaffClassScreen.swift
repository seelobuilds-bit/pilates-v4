#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// One class: who's coming, one-tap check-in, and the same cancel and move as today.
struct StaffClassScreen: View {
    enum Filter: String, CaseIterable, Identifiable {
        case everyone, notYet, here
        var id: String { rawValue }
        var title: String {
            switch self {
            case .everyone: return "Everyone"
            case .notYet: return "Not here yet"
            case .here: return "Here"
            }
        }
    }

    let role: AppRole
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette
    let item: StaffClass
    let photo: URL?

    @StateObject private var store: StaffRosterStore
    @State private var filter: Filter = .everyone
    @State private var actionsFor: MobileScheduleDetailRecentBooking?
    @State private var cancelCandidate: MobileScheduleDetailRecentBooking?
    @State private var moveCandidate: MobileScheduleDetailRecentBooking?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    init(role: AppRole, context: NativeAuthenticatedContext, theme: StudioTheme, palette: MemberPalette, item: StaffClass, photo: URL?) {
        self.role = role
        self.context = context
        self.theme = theme
        self.palette = palette
        self.item = item
        self.photo = photo
        _store = StateObject(wrappedValue: StaffRosterStore(baseURL: context.baseURL, token: context.token, sessionId: item.id))
    }

    private static let rosterStatuses: Set<String> = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

    private var people: [MobileScheduleDetailRecentBooking] {
        (store.response?.recentBookings ?? [])
            .filter { Self.rosterStatuses.contains($0.status) }
            .sorted { "\($0.client.firstName) \($0.client.lastName)".localizedCaseInsensitiveCompare("\($1.client.firstName) \($1.client.lastName)") == .orderedAscending }
    }

    private var cancelled: [MobileScheduleDetailRecentBooking] {
        (store.response?.recentBookings ?? []).filter { !Self.rosterStatuses.contains($0.status) }
    }

    private var shown: [MobileScheduleDetailRecentBooking] {
        switch filter {
        case .everyone: return people
        case .here: return people.filter { store.status(of: $0) == "COMPLETED" }
        case .notYet: return people.filter { store.status(of: $0) != "COMPLETED" }
        }
    }

    private var hereCount: Int { people.filter { store.status(of: $0) == "COMPLETED" }.count }
    private var session: MobileScheduleDetailSession? { store.response?.session }
    private var canChange: Bool { store.response?.canChangeBookings == true }

    var body: some View {
        GeometryReader { geometry in
            content(topInset: geometry.safeAreaInsets.top)
        }
    }

    private func content(topInset: CGFloat) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                hero(topInset: topInset)

                VStack(alignment: .leading, spacing: 14) {
                    progressCard

                    if let notice = store.noticeMessage {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "info.circle.fill").foregroundStyle(palette.deep)
                            Text(notice)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(palette.ink)
                            Spacer(minLength: 0)
                            Button {
                                store.noticeMessage = nil
                            } label: {
                                Image(systemName: "xmark").font(.system(size: 12, weight: .bold)).foregroundStyle(palette.muted)
                            }
                            .frame(width: 32, height: 32)
                            .accessibilityLabel("Dismiss")
                        }
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.soft))
                    }

                    filterBar

                    if let message = store.errorMessage, store.response == nil {
                        StaffErrorCard(message: message, palette: palette) { await store.load() }
                    } else if store.response == nil {
                        ForEach(0..<5, id: \.self) { _ in
                            RoundedRectangle(cornerRadius: 20, style: .continuous).fill(palette.soft).frame(height: 70)
                        }
                    } else if people.isEmpty {
                        emptyCard("No one is booked in yet.")
                    } else if shown.isEmpty {
                        emptyCard(filter == .here ? "No one checked in yet." : "Everyone's here.")
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(shown.enumerated()), id: \.element.id) { index, booking in
                                rosterRow(booking)
                                if index < shown.count - 1 {
                                    Divider().overlay(palette.line).padding(.leading, 74)
                                }
                            }
                        }
                        .memberCard(palette, radius: 24)
                        .animation(.spring(response: 0.35, dampingFraction: 0.85), value: shown.map(\.id))
                    }

                    if !cancelled.isEmpty {
                        DisclosureGroup {
                            VStack(alignment: .leading, spacing: 8) {
                                ForEach(cancelled) { booking in
                                    HStack {
                                        Text("\(booking.client.firstName) \(booking.client.lastName)")
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(palette.ink)
                                        Spacer()
                                        Text(statusWord(booking.status))
                                            .font(.system(size: 13, weight: .semibold))
                                            .foregroundStyle(palette.muted)
                                    }
                                    .frame(minHeight: 32)
                                }
                            }
                            .padding(.top, 8)
                        } label: {
                            Text("Cancelled (\(cancelled.count))")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundStyle(palette.ink)
                        }
                        .tint(palette.deep)
                        .padding(16)
                        .memberCard(palette, radius: 22)
                    }

                    if let session {
                        detailsCard(session)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 16)
            }
            .padding(.bottom, 120)
        }
        .scrollIndicators(.hidden)
        .refreshable { await store.load() }
        .background(palette.canvas.ignoresSafeArea())
        .ignoresSafeArea(edges: .top)
        .staffHidesNavigationBar()
        .task { if store.response == nil { await store.load() } }
        .confirmationDialog(
            actionsFor.map { "\($0.client.firstName) \($0.client.lastName)" } ?? "",
            isPresented: Binding(get: { actionsFor != nil }, set: { if !$0 { actionsFor = nil } }),
            titleVisibility: .visible,
            presenting: actionsFor
        ) { booking in
            actionButtons(booking)
        }
        .confirmationDialog(
            "Cancel this booking?",
            isPresented: Binding(get: { cancelCandidate != nil }, set: { if !$0 { cancelCandidate = nil } }),
            titleVisibility: .visible,
            presenting: cancelCandidate
        ) { booking in
            Button("Cancel \(booking.client.firstName)'s booking", role: .destructive) {
                Task { await store.cancel(booking) }
            }
            Button("Keep booking", role: .cancel) {}
        } message: { _ in
            Text("Their class credit goes back to them. A card payment is not refunded automatically.")
        }
        .sheet(item: $moveCandidate) { booking in
            StaffMoveSheet(store: store, booking: booking, palette: palette)
        }
    }

    // MARK: Hero

    private func hero(topInset: CGFloat) -> some View {
        let hasPhoto = photo != nil
        let foreground: Color = hasPhoto ? .white : palette.onBrand
        let booked = session?.bookedCount ?? item.booked
        let capacity = session?.capacity ?? item.capacity
        let waiting = session?.waitlistCount ?? item.waitlist ?? 0
        return ZStack(alignment: .bottomLeading) {
            if hasPhoto {
                MemberPhoto(url: photo, palette: palette)
                LinearGradient(colors: [.black.opacity(0.35), .black.opacity(0.85)], startPoint: .top, endPoint: .bottom)
            } else {
                palette.brand
                RadialGradient(colors: [palette.onBrand.opacity(0.16), .clear], center: .topTrailing, startRadius: 10, endRadius: 360)
            }

            VStack(alignment: .leading, spacing: 0) {
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(foreground)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(foreground.opacity(0.18)))
                }
                .accessibilityLabel("Back")
                .padding(.bottom, 18)

                Text(dayLine)
                    .font(.system(size: 15, weight: .bold))
                    .opacity(0.9)
                Text(session?.classType.name ?? item.title)
                    .font(.system(size: 32, weight: .heavy))
                    .tracking(-1.1)
                    .lineLimit(2)
                    .padding(.top, 2)
                Text(whoLine)
                    .font(.system(size: 15, weight: .medium))
                    .opacity(0.9)
                    .padding(.top, 4)

                HStack(spacing: 8) {
                    heroStat("\(booked)/\(capacity)", "Booked", foreground: foreground)
                    heroStat("\(hereCount)", "Here", foreground: foreground)
                    heroStat("\(waiting)", "Waiting", foreground: foreground)
                }
                .padding(.top, 18)
            }
            .foregroundStyle(foreground)
            .padding(.horizontal, 20)
            .padding(.bottom, 22)
            .padding(.top, topInset + 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: 32, bottomTrailingRadius: 32, style: .continuous))
    }

    private func heroStat(_ value: String, _ label: String, foreground: Color) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value)
                .font(.system(size: 22, weight: .heavy))
                .monospacedDigit()
                .contentTransition(.numericText())
            Text(label)
                .font(.system(size: 12, weight: .bold))
                .opacity(0.85)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(foreground.opacity(0.14)))
        .accessibilityElement(children: .combine)
    }

    private var dayLine: String {
        "\(MemberFormat.day(item.startsAt)) · \(StaffFormat.time(item.startsAt))–\(StaffFormat.time(item.endsAt))"
    }

    private var whoLine: String {
        var parts: [String] = []
        let teacher = session.map { "\($0.teacher.firstName) \($0.teacher.lastName)" } ?? item.teacherName
        if !teacher.trimmingCharacters(in: .whitespaces).isEmpty { parts.append("with \(MemberFormat.firstName(teacher))") }
        let location = session?.location.name ?? item.locationName
        if !location.isEmpty { parts.append(location) }
        return parts.joined(separator: " · ")
    }

    // MARK: Check-in

    private var progressCard: some View {
        let total = people.count
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(total == 0 ? "Check-in" : "\(hereCount) of \(total) here")
                    .font(.system(size: 20, weight: .heavy))
                    .tracking(-0.5)
                    .foregroundStyle(palette.ink)
                    .contentTransition(.numericText())
                Spacer()
                if total > 0, hereCount == total {
                    Label("All in", systemImage: "checkmark.seal.fill")
                        .font(.system(size: 13, weight: .heavy))
                        .foregroundStyle(palette.here)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            StaffBar(value: total > 0 ? Double(hereCount) / Double(total) : 0, track: palette.soft, fill: palette.here, height: 8)
            Text("Tap the circle next to someone when they arrive.")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(palette.muted)
        }
        .padding(16)
        .memberCard(palette, radius: 22)
        .animation(.spring(response: 0.35, dampingFraction: 0.8), value: hereCount)
    }

    private var filterBar: some View {
        HStack(spacing: 6) {
            ForEach(Filter.allCases) { option in
                let on = option == filter
                Button {
                    MemberHaptics.select()
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) { filter = option }
                } label: {
                    Text(option.title)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(on ? palette.onBrand : palette.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                        .frame(maxWidth: .infinity)
                        .frame(height: 40)
                        .background(Capsule().fill(on ? palette.brand : Color.clear))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
            }
        }
        .padding(4)
        .background(Capsule().fill(palette.card).shadow(color: .black.opacity(0.05), radius: 3, y: 1))
    }

    private func rosterRow(_ booking: MobileScheduleDetailRecentBooking) -> some View {
        let status = store.status(of: booking)
        let here = status == "COMPLETED"
        let name = "\(booking.client.firstName) \(booking.client.lastName)"
        let canTick = ["CONFIRMED", "COMPLETED", "NO_SHOW"].contains(booking.status)
        return HStack(spacing: 12) {
            StaffAvatar(initials: StaffFormat.initials(booking.client.firstName, booking.client.lastName), palette: palette, size: 46, isHere: here)
                .animation(.spring(response: 0.3, dampingFraction: 0.7), value: here)
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(palette.ink)
                    .lineLimit(1)
                Text(statusWord(status))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(status == "NO_SHOW" ? palette.danger : (here ? palette.here : palette.muted))
            }
            Spacer(minLength: 4)
            Button {
                actionsFor = booking
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(palette.muted)
                    .frame(width: 40, height: 44)
            }
            .accessibilityLabel("More for \(name)")
            .disabled(store.busyBookingId == booking.id)

            if canTick {
                Button {
                    toggle(booking, current: status)
                } label: {
                    ZStack {
                        Circle()
                            .strokeBorder(here ? Color.clear : palette.line.opacity(2.5), lineWidth: 2)
                            .background(Circle().fill(here ? palette.here : Color.clear))
                        Image(systemName: "checkmark")
                            .font(.system(size: 18, weight: .heavy))
                            .foregroundStyle(here ? Color.white : palette.muted.opacity(0.5))
                            .scaleEffect(here ? 1 : 0.8)
                    }
                    .frame(width: 46, height: 46)
                    .animation(.spring(response: 0.28, dampingFraction: 0.6), value: here)
                }
                .buttonStyle(MemberPressStyle())
                .accessibilityLabel(here ? "\(name) is here. Tap to undo." : "Check in \(name)")
            } else if store.busyBookingId == booking.id {
                ProgressView().tint(palette.deep).frame(width: 46, height: 46)
            } else {
                Color.clear.frame(width: 46, height: 46)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
    }

    private func toggle(_ booking: MobileScheduleDetailRecentBooking, current: String) {
        let next = current == "COMPLETED" ? "CONFIRMED" : "COMPLETED"
        if next == "COMPLETED" { MemberHaptics.success() } else { MemberHaptics.tap() }
        Task { await store.setAttendance(booking, to: next) }
    }

    @ViewBuilder
    private func actionButtons(_ booking: MobileScheduleDetailRecentBooking) -> some View {
        let status = store.status(of: booking)
        let attendanceAllowed = ["CONFIRMED", "COMPLETED", "NO_SHOW"].contains(booking.status)
        if attendanceAllowed, status != "COMPLETED" {
            Button("Check in") { Task { await store.setAttendance(booking, to: "COMPLETED") } }
        }
        if attendanceAllowed, status != "NO_SHOW" {
            Button("Mark as no-show") { Task { await store.setAttendance(booking, to: "NO_SHOW") } }
        }
        if attendanceAllowed, status != "CONFIRMED" {
            Button("Back to booked") { Task { await store.setAttendance(booking, to: "CONFIRMED") } }
        }
        if let call = NativeClientPhone.callURL(booking.client.phone) {
            Button("Call") { openURL(call) }
        }
        if let text = NativeClientPhone.textURL(booking.client.phone) {
            Button("Text") { openURL(text) }
        }
        if !booking.client.email.isEmpty, let mail = URL(string: "mailto:\(booking.client.email)") {
            Button("Email") { openURL(mail) }
        }
        if canChange, attendanceAllowed, booking.status == "CONFIRMED" {
            Button("Move to another class") { moveCandidate = booking }
        }
        if canChange, attendanceAllowed {
            Button("Cancel booking", role: .destructive) { cancelCandidate = booking }
        }
        Button("Close", role: .cancel) {}
    }

    private func statusWord(_ status: String) -> String {
        switch status {
        case "COMPLETED": return "Here"
        case "NO_SHOW": return "Didn't come"
        case "CONFIRMED": return "Booked"
        case "PENDING": return "Waiting for payment"
        case "CANCELLED": return "Cancelled"
        default: return status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    private func emptyCard(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 16, weight: .bold))
            .foregroundStyle(palette.muted)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 32)
            .memberCard(palette, radius: 22)
    }

    private func detailsCard(_ session: MobileScheduleDetailSession) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("About this class")
                .font(.system(size: 17, weight: .heavy))
                .foregroundStyle(palette.ink)
            detailLine("person.fill", "Teacher", "\(session.teacher.firstName) \(session.teacher.lastName)")
            detailLine("mappin.circle.fill", "Location", session.location.name)
            detailLine("clock.fill", "Length", "\(session.classType.duration) min")
            if session.bookingSummary.cancelled > 0 || session.bookingSummary.noShow > 0 {
                detailLine("xmark.circle.fill", "Cancelled", "\(session.bookingSummary.cancelled) · didn't come \(session.bookingSummary.noShow)")
            }
            if let notes = session.notes, !notes.isEmpty {
                detailLine("note.text", "Notes", notes)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .memberCard(palette, radius: 22)
    }

    private func detailLine(_ symbol: String, _ label: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(palette.deep)
                .frame(width: 30, height: 30)
                .background(Circle().fill(palette.soft))
            VStack(alignment: .leading, spacing: 1) {
                Text(label)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(palette.muted)
                Text(value)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.ink)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Pick another class to move someone into. Their credit moves with them (server side).
private struct StaffMoveSheet: View {
    @ObservedObject var store: StaffRosterStore
    let booking: MobileScheduleDetailRecentBooking
    let palette: MemberPalette
    @Environment(\.dismiss) private var dismiss
    @State private var isLoading = true
    @State private var blocker: String?
    @State private var targets: [MobileStaffMoveTarget] = []
    @State private var confirmTarget: MobileStaffMoveTarget?

    private var clientName: String { "\(booking.client.firstName) \(booking.client.lastName)" }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if isLoading {
                        ProgressView().tint(palette.deep).frame(maxWidth: .infinity).padding(.top, 40)
                    } else if let blocker {
                        Text(blocker)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(palette.ink)
                    } else if targets.isEmpty {
                        Text("No class in the next four weeks has a free space for them.")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(palette.muted)
                    } else {
                        Text("Their credit moves with them.")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.muted)
                        ForEach(targets) { target in
                            Button {
                                confirmTarget = target
                            } label: {
                                HStack(spacing: 14) {
                                    VStack(alignment: .leading, spacing: 0) {
                                        Text(NativeLiveMapper.dayLabel(target.startTime))
                                            .font(.system(size: 12, weight: .bold))
                                            .foregroundStyle(palette.deep)
                                        Text(NativeLiveMapper.timeLabel(target.startTime))
                                            .font(.system(size: 18, weight: .heavy))
                                            .foregroundStyle(palette.ink)
                                    }
                                    .frame(width: 70, alignment: .leading)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(target.className)
                                            .font(.system(size: 16, weight: .bold))
                                            .foregroundStyle(palette.ink)
                                        Text("\(target.locationName) · \(target.spotsLeft) \(target.spotsLeft == 1 ? "space" : "spaces") left")
                                            .font(.system(size: 13, weight: .semibold))
                                            .foregroundStyle(palette.muted)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").foregroundStyle(palette.muted)
                                }
                                .padding(14)
                                .memberCard(palette, radius: 20)
                            }
                            .buttonStyle(MemberPressStyle())
                            .disabled(store.busyBookingId != nil)
                        }
                    }
                }
                .padding(16)
            }
            .background(palette.canvas.ignoresSafeArea())
            .navigationTitle("Move \(booking.client.firstName)")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
            .confirmationDialog(
                "Move this booking?",
                isPresented: Binding(get: { confirmTarget != nil }, set: { if !$0 { confirmTarget = nil } }),
                titleVisibility: .visible,
                presenting: confirmTarget
            ) { target in
                Button("Move to \(target.className)") {
                    Task {
                        await store.move(booking, to: target)
                        dismiss()
                    }
                }
                Button("Not now", role: .cancel) {}
            } message: { target in
                Text("\(clientName) moves to \(NativeLiveMapper.dayLabel(target.startTime)) \(NativeLiveMapper.timeLabel(target.startTime)). Their credit moves with them.")
            }
        }
        .task {
            do {
                let result = try await store.moveTargets(for: booking)
                blocker = result.blocker
                targets = result.targets
            } catch {
                blocker = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
            isLoading = false
        }
    }
}
#endif
