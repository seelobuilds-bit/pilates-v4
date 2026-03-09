import Foundation

@MainActor
public final class OwnerScheduleStore: ObservableObject {
    @Published public private(set) var snapshot: OwnerScheduleSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchSchedule(baseURL: baseURL, bearerToken: token, from: nil, to: nil, mode: nil)
            snapshot = NativeLiveMapper.ownerSchedule(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class TeacherScheduleStore: ObservableObject {
    @Published public private(set) var snapshot: TeacherScheduleSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchSchedule(baseURL: baseURL, bearerToken: token, from: nil, to: nil, mode: nil)
            snapshot = NativeLiveMapper.teacherSchedule(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class OwnerReportsStore: ObservableObject {
    @Published public private(set) var snapshot: OwnerReportsSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            async let reports = client.fetchReports(baseURL: baseURL, bearerToken: token, days: 1)
            async let schedule = client.fetchSchedule(baseURL: baseURL, bearerToken: token, from: nil, to: nil, mode: nil)
            snapshot = try await NativeLiveMapper.ownerReports(from: reports, schedule: schedule)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class InboxStore: ObservableObject {
    @Published public private(set) var snapshot: InboxSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load(title: String, summary: String) async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchInbox(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.inbox(from: response, title: title, summary: summary)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class ClientBookingsStore: ObservableObject {
    @Published public private(set) var snapshot: ClientBookingsSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            async let upcoming = client.fetchSchedule(baseURL: baseURL, bearerToken: token, from: nil, to: nil, mode: "booked")
            async let available = client.fetchSchedule(baseURL: baseURL, bearerToken: token, from: nil, to: nil, mode: "all")
            snapshot = try await NativeLiveMapper.clientBookings(upcoming: upcoming, available: available)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class ClientPlansStore: ObservableObject {
    @Published public private(set) var snapshot: PlansSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchClientPlans(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.clientPlans(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class TeacherGrowthStore: ObservableObject {
    @Published public private(set) var snapshot: GrowthAcademySnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchSocial(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.teacherGrowth(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class TeacherClassFlowsStore: ObservableObject {
    @Published public private(set) var snapshot: ClassFlowsSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchClassFlows(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.teacherClassFlows(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

enum NativeLiveMapper {
    static func ownerSchedule(from response: MobileScheduleResponse) -> OwnerScheduleSnapshot {
        let timeline = response.items.prefix(8).map { mapScheduleBlock($0) }
        return OwnerScheduleSnapshot(
            dayLabel: "Today",
            nowSummary: timeline.isEmpty ? "No classes right now" : "\(timeline.count) classes in view",
            nextSummary: timeline.first.map { "Next up: \($0.title) at \($0.startTimeLabel)" } ?? "Nothing upcoming today",
            quickActions: [
                .init(title: "Add class", subtitle: "Create or adjust the timetable"),
                .init(title: "Open inbox", subtitle: "Review client and team messages"),
                .init(title: "View reports", subtitle: "Track what is happening today"),
            ],
            timeline: Array(timeline),
            inboxHighlights: []
        )
    }

    static func teacherSchedule(from response: MobileScheduleResponse) -> TeacherScheduleSnapshot {
        let timeline = response.items.prefix(8).map { mapScheduleBlock($0) }
        return TeacherScheduleSnapshot(
            dayLabel: "Today",
            teachingFocus: timeline.first.map { "First class starts at \($0.startTimeLabel)." } ?? "No classes scheduled today.",
            timeline: Array(timeline),
            prepActions: [
                .init(title: "Open class flow", subtitle: "Review today’s sequence"),
                .init(title: "Review client notes", subtitle: "Check alerts before class"),
                .init(title: "Message studio", subtitle: "Resolve swaps or questions fast"),
            ]
        )
    }

    static func ownerReports(from response: MobileReportsResponse, schedule: MobileScheduleResponse) -> OwnerReportsSnapshot {
        let metricTones: [String: NativeStatusTone] = [
            "today_revenue": .active,
            "today_bookings": .active,
            "occupancy": .calm,
            "attendance": .calm,
            "cancellations": .warning,
        ]
        let metrics = response.metrics.prefix(4).map { metric in
            NativeMetricPanel(
                id: metric.id,
                title: metric.label,
                value: formatMetricValue(metric),
                detail: metric.changePct == 0 ? "No change yet" : formattedChange(metric.changePct),
                tone: metricTones[metric.id] ?? .calm
            )
        }
        let upcoming = schedule.items.prefix(4).map { mapScheduleBlock($0) }
        return OwnerReportsSnapshot(dateLabel: "Today", metrics: Array(metrics), upcomingClassesSummary: Array(upcoming))
    }

    static func inbox(from response: MobileInboxResponse, title: String, summary: String) -> InboxSnapshot {
        let threads: [NativeConversationPreview]
        if let conversations = response.conversations {
            threads = conversations.map {
                NativeConversationPreview(
                    id: $0.id,
                    title: $0.clientName,
                    preview: $0.lastMessage?.body ?? "No messages yet",
                    timestampLabel: relativeTime($0.lastMessage?.createdAt),
                    unreadCount: $0.unreadCount
                )
            }
        } else if let messages = response.messages {
            let latest = messages.max { $0.createdAt < $1.createdAt }
            threads = [
                NativeConversationPreview(
                    id: "client-thread",
                    title: response.studio.name,
                    preview: latest?.body ?? "No messages yet",
                    timestampLabel: relativeTime(latest?.createdAt),
                    unreadCount: messages.filter { $0.direction == "INBOUND" }.count
                )
            ]
        } else {
            threads = []
        }
        return InboxSnapshot(title: title, summary: summary, threads: threads)
    }

    static func clientBookings(upcoming: MobileScheduleResponse, available: MobileScheduleResponse) -> ClientBookingsSnapshot {
        let upcomingCards = upcoming.items.prefix(4).map {
            NativeBookingCard(
                id: $0.bookingId ?? $0.id,
                title: $0.classType.name,
                scheduleLabel: "\(dayLabel($0.startTime)) • \(timeLabel($0.startTime))",
                teacherName: "\($0.teacher.firstName) \($0.teacher.lastName)",
                locationName: $0.location.name,
                tone: .active,
                actionLabel: "Manage"
            )
        }
        let availableCards = available.items.filter { $0.bookingId == nil }.prefix(4).map {
            NativeBookingCard(
                id: $0.id,
                title: $0.classType.name,
                scheduleLabel: "\(dayLabel($0.startTime)) • \(timeLabel($0.startTime))",
                teacherName: "\($0.teacher.firstName) \($0.teacher.lastName)",
                locationName: $0.location.name,
                tone: .calm,
                actionLabel: "Book"
            )
        }
        return ClientBookingsSnapshot(
            creditSummary: upcoming.studio.currency.map { _ in "Bookings ready to manage" } ?? "Bookings ready to manage",
            upcoming: Array(upcomingCards),
            bookNext: Array(availableCards)
        )
    }

    static func clientPlans(from response: MobileClientPlansResponse) -> PlansSnapshot {
        let plans = response.plans.map { plan in
            NativeBookingCard(
                id: plan.id,
                title: plan.title,
                scheduleLabel: plan.autoRenew ? "Auto-renew enabled" : "Manual renewal",
                teacherName: plan.creditsPerRenewal.map { "\($0) credits / cycle" } ?? (plan.classTypeName ?? "Plan"),
                locationName: plan.nextChargeAt.map { "Next charge \(dayLabel($0))" } ?? "Updated \(dayLabel(plan.updatedAt))",
                tone: plan.status == "active" ? .active : .calm,
                actionLabel: "Manage"
            )
        }
        let activeCount = response.plans.filter { $0.status == "active" }.count
        let credits = response.plans.compactMap(\.creditsPerRenewal).reduce(0, +)
        return PlansSnapshot(
            creditSummary: credits > 0 ? "\(credits) credits across active plans" : "No credit plans yet",
            statusSummary: "\(activeCount) active plan\(activeCount == 1 ? "" : "s")",
            plans: plans
        )
    }

    static func teacherGrowth(from response: MobileSocialResponse) -> GrowthAcademySnapshot {
        let continueTitle = response.homework.active?.homework.title ?? "Continue your growth work"
        let continueSubtitle: String
        if let active = response.homework.active {
            let progress = active.progress.values.max().map { Int($0.rounded()) } ?? 0
            continueSubtitle = progress > 0
                ? "\(progress)% complete • \(active.homework.categoryName)"
                : "\(active.homework.categoryName) • in progress"
        } else if response.training.totalModules > 0 {
            continueSubtitle = "\(response.training.completedModules)/\(response.training.totalModules) modules complete"
        } else {
            continueSubtitle = "Keep building reach, bookings, and confidence."
        }

        let trendingTracks = response.trending.prefix(3).enumerated().map { index, item in
            NativeLibraryCard(
                id: item.id,
                category: item.platform.capitalized,
                title: item.creatorUsername,
                subtitle: item.contentStyle ?? item.category ?? "Trending content",
                progressLabel: index == 0 ? "Trending now" : "\(Int(item.engagementRate.rounded()))% engagement"
            )
        }

        return GrowthAcademySnapshot(
            continueTitle: continueTitle,
            continueSubtitle: continueSubtitle,
            tracks: Array(trendingTracks)
        )
    }

    static func teacherClassFlows(from response: MobileClassFlowsResponse) -> ClassFlowsSnapshot {
        let categories = response.categories.map(\.name)
        let featured = response.featured.prefix(5).map { item in
            NativeLibraryCard(
                id: item.id,
                category: item.difficulty.capitalized,
                title: item.title,
                subtitle: item.description ?? item.type.capitalized,
                progressLabel: progressLabel(for: item.progress)
            )
        }

        let fallback = response.categories
            .flatMap(\.contents)
            .prefix(5)
            .map { item in
                NativeLibraryCard(
                    id: item.id,
                    category: item.difficulty.capitalized,
                    title: item.title,
                    subtitle: item.description ?? item.type.capitalized,
                    progressLabel: progressLabel(for: item.progress)
                )
            }

        return ClassFlowsSnapshot(
            searchHint: "Search flows, drills, categories",
            categories: categories,
            flows: Array(featured.isEmpty ? fallback : featured)
        )
    }

    private static func mapScheduleBlock(_ item: MobileScheduleItem) -> NativeScheduleBlock {
        let booked = item.bookedCount
        let capacity = max(item.capacity, 1)
        let statusTone: NativeStatusTone = booked >= capacity ? .warning : .calm
        return NativeScheduleBlock(
            id: item.id,
            title: item.classType.name,
            subtitle: "\(item.teacher.firstName) \(item.teacher.lastName)",
            startTimeLabel: timeLabel(item.startTime),
            endTimeLabel: timeLabel(item.endTime),
            locationName: item.location.name,
            statusLabel: booked >= capacity ? "Full" : "Open",
            statusTone: statusTone,
            occupancyLabel: "\(booked)/\(capacity)"
        )
    }

    private static func progressLabel(for progress: MobileClassFlowProgress?) -> String? {
        guard let progress else { return nil }
        if progress.isCompleted {
            return "Completed"
        }
        if progress.progressPercent > 0 {
            return "\(progress.progressPercent)% complete"
        }
        return nil
    }

    private static func formatMetricValue(_ metric: MobileReportMetric) -> String {
        switch metric.format {
        case "currency":
            let formatter = NumberFormatter()
            formatter.numberStyle = .currency
            formatter.currencyCode = "GBP"
            formatter.maximumFractionDigits = metric.value.rounded() == metric.value ? 0 : 2
            return formatter.string(from: NSNumber(value: metric.value)) ?? "\(metric.value)"
        case "percent":
            return String(format: "%.0f%%", metric.value)
        default:
            return metric.value.rounded() == metric.value ? String(Int(metric.value)) : String(format: "%.1f", metric.value)
        }
    }

    private static func formattedChange(_ value: Double) -> String {
        let prefix = value > 0 ? "+" : ""
        return "\(prefix)\(String(format: "%.0f", value))% vs last period"
    }

    private static func timeLabel(_ iso: String) -> String {
        guard let date = ISO8601DateFormatter().date(from: iso) else { return iso }
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    private static func dayLabel(_ iso: String) -> String {
        guard let date = ISO8601DateFormatter().date(from: iso) else { return iso }
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInTomorrow(date) { return "Tomorrow" }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE"
        return formatter.string(from: date)
    }

    private static func relativeTime(_ iso: String?) -> String {
        guard let iso, let date = ISO8601DateFormatter().date(from: iso) else { return "Now" }
        let interval = max(Int(Date().timeIntervalSince(date)), 0)
        if interval < 3600 { return "\(max(interval / 60, 1))m" }
        if interval < 86_400 { return "\(interval / 3600)h" }
        return "\(interval / 86_400)d"
    }
}
