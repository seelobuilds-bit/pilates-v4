#if canImport(SwiftUI)
import Foundation
import SwiftUI

// The new team look (per-studio switch `apps.staffNewLook`): owner and instructor screens in the same
// family as the member look. Everything in the Staff* files is owner/instructor only; it reuses the
// member palette, press style and haptics so both sides of the app feel like one product.

/// One class as the team screens show it: plain numbers, worked out once from the schedule reply.
struct StaffClass: Identifiable, Equatable, Hashable {
    let id: String
    let title: String
    let startsAt: Date
    let endsAt: Date
    let capacity: Int
    let booked: Int
    /// Nil when the server doesn't send it (switch off on an older server).
    let checkedIn: Int?
    let waitlist: Int?
    let teacherName: String
    let locationName: String
    let photoURL: URL?

    init(item: MobileScheduleItem) {
        id = item.id
        title = item.classType.name
        startsAt = StaffFormat.parse(item.startTime) ?? Date.distantPast
        endsAt = StaffFormat.parse(item.endTime) ?? (StaffFormat.parse(item.startTime) ?? Date.distantPast)
        capacity = max(item.capacity, 0)
        booked = max(item.bookedCount, 0)
        checkedIn = item.checkedInCount
        waitlist = item.waitlistCount
        teacherName = "\(item.teacher.firstName) \(item.teacher.lastName)".trimmingCharacters(in: .whitespaces)
        locationName = item.location.name
        let raw = item.classType.imageUrl?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        photoURL = raw.lowercased().hasPrefix("https://") ? URL(string: raw) : nil
    }

    init(id: String, title: String, startsAt: Date, endsAt: Date, capacity: Int, booked: Int, checkedIn: Int?, waitlist: Int?, teacherName: String, locationName: String, photoURL: URL? = nil) {
        self.id = id
        self.title = title
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.capacity = capacity
        self.booked = booked
        self.checkedIn = checkedIn
        self.waitlist = waitlist
        self.teacherName = teacherName
        self.locationName = locationName
        self.photoURL = photoURL
    }

    var fill: Double { capacity > 0 ? min(Double(booked) / Double(capacity), 1) : 0 }
    var isFull: Bool { capacity > 0 && booked >= capacity }
    func isLive(at now: Date) -> Bool { startsAt <= now && now < endsAt }
    func isDone(at now: Date) -> Bool { endsAt <= now }
    var minutes: Int { max(Int((endsAt.timeIntervalSince(startsAt) / 60).rounded()), 0) }
}

/// What a day adds up to, for the Today tiles and the Schedule summary line.
struct StaffDaySummary: Equatable {
    let classes: Int
    let booked: Int
    let capacity: Int
    /// Nil when no class carried a check-in count.
    let checkedIn: Int?
    let waitlist: Int?
    let waitlistClasses: Int

    init(_ list: [StaffClass]) {
        classes = list.count
        booked = list.reduce(0) { $0 + $1.booked }
        capacity = list.reduce(0) { $0 + $1.capacity }
        let checks = list.compactMap(\.checkedIn)
        checkedIn = checks.isEmpty ? nil : checks.reduce(0, +)
        let waits = list.compactMap(\.waitlist)
        waitlist = waits.isEmpty ? nil : waits.reduce(0, +)
        waitlistClasses = list.filter { ($0.waitlist ?? 0) > 0 }.count
    }

    var fillPercent: Int { capacity > 0 ? Int((Double(booked) / Double(capacity) * 100).rounded()) : 0 }

    /// "6 classes · 54 booked · 82% full", or "No classes".
    var line: String {
        guard classes > 0 else { return "No classes" }
        return "\(classes) class\(classes == 1 ? "" : "es") · \(booked) booked · \(fillPercent)% full"
    }
}

/// The class to put in Today's big card: the one on now, else the next one, else the last one of the day.
enum StaffFocus {
    case live(StaffClass)
    case next(StaffClass)
    case finished(StaffClass)

    static func pick(_ list: [StaffClass], now: Date = Date()) -> StaffFocus? {
        let sorted = list.sorted { $0.startsAt < $1.startsAt }
        if let live = sorted.first(where: { $0.isLive(at: now) }) { return .live(live) }
        if let next = sorted.first(where: { $0.startsAt > now }) { return .next(next) }
        if let last = sorted.last { return .finished(last) }
        return nil
    }

    var item: StaffClass {
        switch self {
        case let .live(item), let .next(item), let .finished(item): return item
        }
    }
}

enum StaffFormat {
    static func parse(_ iso: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: iso) { return date }
        return ISO8601DateFormatter().date(from: iso)
    }

    static func time(_ date: Date) -> String { MemberFormat.time(date) }

    /// "in 25 min", "in 2 h 10 min", "tomorrow" style countdown to a start time.
    static func countdown(to date: Date, now: Date = Date()) -> String {
        let minutes = Int((date.timeIntervalSince(now) / 60).rounded(.up))
        if minutes <= 0 { return "now" }
        if minutes < 60 { return "in \(minutes) min" }
        let hours = minutes / 60
        let rest = minutes % 60
        return rest == 0 ? "in \(hours) h" : "in \(hours) h \(rest) min"
    }

    static func minutesLeft(until date: Date, now: Date = Date()) -> String {
        let minutes = max(Int((date.timeIntervalSince(now) / 60).rounded(.up)), 0)
        return "\(minutes) min left"
    }

    static func money(_ amount: Double, currency: String?) -> String {
        let code = (currency?.isEmpty == false ? currency! : "EUR").uppercased()
        return amount.formatted(
            .currency(code: code)
                .presentation(.narrow)
                .precision(.fractionLength(0))
        )
    }

    static func compactMoney(_ amount: Double, currency: String?) -> String {
        guard amount >= 10_000 else { return money(amount, currency: currency) }
        let code = (currency?.isEmpty == false ? currency! : "EUR").uppercased()
        let symbol = 0.0.formatted(.currency(code: code).presentation(.narrow).precision(.fractionLength(0)))
            .replacingOccurrences(of: "0", with: "")
            .trimmingCharacters(in: .whitespaces)
        let thousands = amount / 1000
        let text = thousands >= 100 ? String(Int(thousands.rounded())) : String(format: "%.1f", thousands)
        return "\(symbol)\(text)k"
    }

    static func initials(_ first: String, _ last: String) -> String {
        let letters = [first.first, last.first].compactMap { $0 }.map { String($0).uppercased() }
        return letters.isEmpty ? "?" : letters.joined()
    }

    static func initials(_ fullName: String) -> String {
        let parts = fullName.split(separator: " ").map(String.init)
        return initials(parts.first ?? "", parts.count > 1 ? parts[parts.count - 1] : "")
    }

    static func monthTitle(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("MMMMyyyy")
        return formatter.string(from: date)
    }

    static func weekdayShort(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("EEE")
        return formatter.string(from: date)
    }

    static func dayNumber(_ date: Date) -> String {
        String(Calendar.current.component(.day, from: date))
    }

    /// "+12%" / "-4%" / "Same as before".
    static func change(_ pct: Double) -> String {
        if abs(pct) < 0.05 { return "Same as before" }
        let rounded = abs(pct) >= 10 ? String(Int(pct.rounded())) : String(format: "%.1f", pct)
        return pct > 0 ? "+\(rounded)%" : "\(rounded)%"
    }
}

extension MemberPalette {
    /// Ticks for "here" stay green whatever the studio colour is, so they read the same in every studio.
    var here: Color { Color(.sRGB, red: 0.106, green: 0.478, blue: 0.247, opacity: 1) }
    var hereSoft: Color { Color(.sRGB, red: 0.106, green: 0.478, blue: 0.247, opacity: 0.12) }
    var up: Color { Color(.sRGB, red: 0.106, green: 0.478, blue: 0.247, opacity: 1) }
}

// MARK: - Shared parts

/// A ring that fills with the class (booked out of places), with the number in the middle.
struct StaffFillRing: View {
    let value: Double
    let label: String
    let sublabel: String?
    let track: Color
    let fill: Color
    let text: Color
    var size: CGFloat = 96
    var lineWidth: CGFloat = 10

    @State private var shown: Double = 0

    var body: some View {
        ZStack {
            Circle().stroke(track, lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: max(min(shown, 1), 0.001))
                .stroke(fill, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
            VStack(spacing: 0) {
                Text(label)
                    .font(.system(size: size * 0.25, weight: .heavy))
                    .tracking(-0.8)
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                if let sublabel {
                    Text(sublabel)
                        .font(.system(size: max(size * 0.12, 10), weight: .bold))
                        .opacity(0.8)
                        .lineLimit(1)
                }
            }
            .foregroundStyle(text)
            .padding(lineWidth + 4)
        }
        .frame(width: size, height: size)
        .onAppear { withAnimation(.spring(response: 0.9, dampingFraction: 0.85).delay(0.1)) { shown = value } }
        .onChange(of: value) { _, next in withAnimation(.spring(response: 0.6, dampingFraction: 0.85)) { shown = next } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([label, sublabel].compactMap { $0 }.joined(separator: " "))
    }
}

/// A thin rounded progress bar.
struct StaffBar: View {
    let value: Double
    let track: Color
    let fill: Color
    var height: CGFloat = 6

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(track)
                Capsule()
                    .fill(fill)
                    .frame(width: max(geometry.size.width * min(max(value, 0), 1), value > 0 ? height : 0))
            }
        }
        .frame(height: height)
        .animation(.spring(response: 0.5, dampingFraction: 0.85), value: value)
        .accessibilityHidden(true)
    }
}

/// The round letters that stand in for a person.
struct StaffAvatar: View {
    let initials: String
    let palette: MemberPalette
    var size: CGFloat = 44
    var isHere = false

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Circle()
                .fill(isHere ? palette.hereSoft : palette.soft)
                .overlay(
                    Text(initials)
                        .font(.system(size: size * 0.36, weight: .heavy))
                        .foregroundStyle(isHere ? palette.here : palette.deep)
                )
                .frame(width: size, height: size)
            if isHere {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: size * 0.34, weight: .bold))
                    .foregroundStyle(.white, palette.here)
                    .background(Circle().fill(palette.card).padding(1))
                    .offset(x: 2, y: 2)
                    .transition(.scale.combined(with: .opacity))
            }
        }
        .accessibilityHidden(true)
    }
}

/// Screen title, the same weight as the member look's.
struct StaffTitle: View {
    let text: String
    let palette: MemberPalette

    var body: some View {
        Text(text)
            .font(.system(size: 34, weight: .heavy))
            .tracking(-1.1)
            .foregroundStyle(palette.ink)
            .accessibilityAddTraits(.isHeader)
    }
}

struct StaffSectionTitle: View {
    let text: String
    let palette: MemberPalette
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(text)
                .font(.system(size: 22, weight: .heavy))
                .tracking(-0.6)
                .foregroundStyle(palette.ink)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.deep)
                    .frame(minHeight: 44)
            }
        }
    }
}

/// A quiet error card with a way to try again.
struct StaffErrorCard: View {
    let message: String
    let palette: MemberPalette
    let retry: () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(message)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(palette.danger)
            Button("Try again") { Task { await retry() } }
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(palette.deep)
                .frame(minHeight: 44)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .memberCard(palette, radius: 22)
    }
}

/// One class in a list: time column, name, who and where, how full, and what's going on.
struct StaffClassRow: View {
    let item: StaffClass
    let palette: MemberPalette
    var now: Date = Date()
    var showsTeacher = true
    let action: () -> Void

    private var done: Bool { item.isDone(at: now) }
    private var live: Bool { item.isLive(at: now) }

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 14) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(StaffFormat.time(item.startsAt))
                        .font(.system(size: 17, weight: .heavy))
                        .foregroundStyle(live ? palette.deep : palette.ink)
                        .monospacedDigit()
                        .lineLimit(1)
                        .fixedSize()
                    Text(StaffFormat.time(item.endsAt))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(palette.muted)
                        .monospacedDigit()
                        .lineLimit(1)
                        .fixedSize()
                }
                .frame(minWidth: 50, alignment: .leading)

                Rectangle()
                    .fill(live ? palette.brand : palette.line)
                    .frame(width: live ? 3 : 1)
                    .clipShape(Capsule())
                    .padding(.vertical, 2)

                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(item.title)
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(palette.ink)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        chip
                    }
                    Text(detail)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(palette.muted)
                        .lineLimit(1)
                    HStack(spacing: 10) {
                        StaffBar(value: item.fill, track: palette.soft, fill: item.isFull ? palette.warn : palette.brand)
                        Text("\(item.booked)/\(item.capacity)")
                            .font(.system(size: 13, weight: .heavy))
                            .foregroundStyle(item.isFull ? palette.warn : palette.ink)
                            .monospacedDigit()
                            .frame(minWidth: 40, alignment: .trailing)
                    }
                    .padding(.top, 2)
                }
            }
            .padding(.vertical, 14)
            .padding(.horizontal, 16)
            .memberCard(palette, radius: 22)
            .opacity(done ? 0.62 : 1)
        }
        .buttonStyle(MemberPressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibility)
        .accessibilityAddTraits(.isButton)
    }

    private var detail: String {
        var parts: [String] = []
        if showsTeacher, !item.teacherName.isEmpty { parts.append(MemberFormat.firstName(item.teacherName)) }
        if !item.locationName.isEmpty { parts.append(item.locationName) }
        if let checked = item.checkedIn, checked > 0 { parts.append("\(checked) here") }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder
    private var chip: some View {
        if live {
            StaffChip(text: "Live", foreground: palette.onBrand, background: palette.brand, pulse: true)
        } else if done {
            StaffChip(text: "Done", foreground: palette.muted, background: palette.line)
        } else if let waiting = item.waitlist, waiting > 0 {
            StaffChip(text: "+\(waiting) waiting", foreground: palette.warn, background: palette.warn.opacity(0.12))
        } else if item.isFull {
            StaffChip(text: "Full", foreground: palette.deep, background: palette.soft)
        }
    }

    private var accessibility: String {
        var parts = ["\(item.title) at \(StaffFormat.time(item.startsAt))", "\(item.booked) of \(item.capacity) booked"]
        if !item.teacherName.isEmpty { parts.append("with \(item.teacherName)") }
        if live { parts.append("on now") } else if done { parts.append("finished") }
        if let waiting = item.waitlist, waiting > 0 { parts.append("\(waiting) waiting") }
        return parts.joined(separator: ", ")
    }
}

struct StaffChip: View {
    let text: String
    let foreground: Color
    let background: Color
    var pulse = false
    @State private var dim = false

    var body: some View {
        HStack(spacing: 5) {
            if pulse {
                Circle()
                    .fill(foreground)
                    .frame(width: 6, height: 6)
                    .opacity(dim ? 0.35 : 1)
                    .onAppear {
                        withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { dim = true }
                    }
            }
            Text(text)
                .font(.system(size: 12, weight: .heavy))
                .lineLimit(1)
        }
        .foregroundStyle(foreground)
        .padding(.horizontal, 9)
        .frame(height: 24)
        .background(Capsule().fill(background))
    }
}

/// A big-number tile for Today and Figures.
struct StaffStatTile: View {
    let label: String
    let value: String
    let detail: String?
    let systemImage: String
    let palette: MemberPalette
    var progress: Double?
    var detailColor: Color?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: systemImage)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(palette.deep)
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(palette.soft))
                Spacer()
            }
            Text(value)
                .font(.system(size: 30, weight: .heavy))
                .tracking(-1)
                .foregroundStyle(palette.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .monospacedDigit()
                .contentTransition(.numericText())
            Text(label)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(palette.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            // Every tile keeps a slot for the bar and the detail line, so all four are the same size.
            StaffBar(value: progress ?? 0, track: progress == nil ? .clear : palette.soft, fill: palette.brand, height: 5)
                .accessibilityHidden(true)
            Text(detail ?? " ")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(detailColor ?? palette.muted)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .padding(16)
        .frame(maxWidth: .infinity, minHeight: 176, maxHeight: 176, alignment: .topLeading)
        .memberCard(palette, radius: 24)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([label, value, detail].compactMap { $0 }.joined(separator: ", "))
    }
}

extension View {
    /// The team look draws its own headers, so the system bar is hidden (iPhone only).
    @ViewBuilder
    func staffHidesNavigationBar(_ hidden: Bool = true) -> some View {
#if os(iOS)
        toolbar(hidden ? .hidden : .visible, for: .navigationBar)
#else
        self
#endif
    }
}

/// The studio's logo, or its name in heavy letters.
struct StaffStudioMark: View {
    let theme: StudioTheme
    let studioName: String
    let palette: MemberPalette

    var body: some View {
        if let url = theme.logoURL {
            AsyncImage(url: url) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFit()
                } else {
                    Text(studioName)
                        .font(.system(size: 22, weight: .heavy))
                        .tracking(-0.7)
                        .foregroundStyle(palette.ink)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: 160, maxHeight: 44, alignment: .leading)
            .accessibilityLabel(studioName)
        } else {
            Text(studioName)
                .font(.system(size: 22, weight: .heavy))
                .tracking(-0.7)
                .foregroundStyle(palette.ink)
                .lineLimit(1)
        }
    }
}
#endif
