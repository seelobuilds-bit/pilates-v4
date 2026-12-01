import Foundation

private func staffRequestWasCancelled(_ error: Error) -> Bool {
    if error is CancellationError { return true }
    if let urlError = error as? URLError, urlError.code == .cancelled { return true }
    let nsError = error as NSError
    return nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled
}

private func staffErrorText(_ error: Error) -> String {
    (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
}

/// One day of classes for the new team look (the same schedule call the current screens make).
@MainActor
final class StaffDayStore: ObservableObject {
    @Published private(set) var classes: [StaffClass]?
    @Published private(set) var currency: String?
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?
    @Published private(set) var loadedDay: Date?
    private var latestRequest = 0

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    func load(day: Date) async {
        // Only the latest day picked may update the screen; a slow earlier answer is dropped.
        latestRequest += 1
        let request = latestRequest
        isLoading = true
        defer { if request == latestRequest { isLoading = false } }
        let start = Calendar.current.startOfDay(for: day)
        let end = Calendar.current.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86_400)
        do {
            let response = try await client.fetchSchedule(baseURL: baseURL, bearerToken: token, from: start, to: end, mode: nil)
            guard request == latestRequest else { return }
            classes = response.items.map(StaffClass.init(item:)).sorted { $0.startsAt < $1.startsAt }
            currency = response.studio.currency
            loadedDay = start
            errorMessage = nil
        } catch {
            guard request == latestRequest, !staffRequestWasCancelled(error) else { return }
            errorMessage = staffErrorText(error)
        }
    }
}

/// The studio's figures (the same reports call the current Reports tab makes).
@MainActor
final class StaffFiguresStore: ObservableObject {
    @Published private(set) var response: MobileReportsResponse?
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?
    private var latestRequest = 0

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    func load(days: Int) async {
        latestRequest += 1
        let request = latestRequest
        isLoading = true
        defer { if request == latestRequest { isLoading = false } }
        do {
            let fresh = try await client.fetchReports(baseURL: baseURL, bearerToken: token, days: days)
            guard request == latestRequest else { return }
            response = fresh
            errorMessage = nil
        } catch {
            guard request == latestRequest, !staffRequestWasCancelled(error) else { return }
            errorMessage = staffErrorText(error)
        }
    }

    /// Figures for the days picked (both included), compared with the same number of days before.
    func load(from start: Date, to end: Date) async {
        latestRequest += 1
        let request = latestRequest
        isLoading = true
        defer { if request == latestRequest { isLoading = false } }
        do {
            let fresh = try await client.fetchReports(
                baseURL: baseURL,
                bearerToken: token,
                startDate: Self.dayString(min(start, end)),
                endDate: Self.dayString(max(start, end))
            )
            guard request == latestRequest else { return }
            response = fresh
            errorMessage = nil
        } catch {
            guard request == latestRequest, !staffRequestWasCancelled(error) else { return }
            errorMessage = staffErrorText(error)
        }
    }

    static func dayString(_ date: Date, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 2000, parts.month ?? 1, parts.day ?? 1)
    }

    func metric(_ id: String) -> MobileReportMetric? {
        response?.metrics.first { $0.id == id }
    }
}

/// A class's list of people, with check-in that answers straight away: each tap shows at once and
/// is saved in the background, so a teacher can tick a whole class in a few seconds. Cancel and move
/// make the same calls (and show the same words) as the current class screen.
@MainActor
final class StaffRosterStore: ObservableObject {
    @Published private(set) var response: MobileScheduleDetailResponse?
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?
    /// Statuses shown while their save is on its way.
    @Published private(set) var pendingStatus: [String: String] = [:]
    @Published private(set) var busyBookingId: String?
    @Published var noticeMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    let sessionId: String
    private var refreshTask: Task<Void, Never>?

    init(baseURL: URL, token: String, sessionId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.sessionId = sessionId
        self.client = client
    }

    func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            response = try await client.fetchScheduleDetail(baseURL: baseURL, bearerToken: token, sessionId: sessionId)
            errorMessage = nil
        } catch {
            guard !staffRequestWasCancelled(error) else { return }
            errorMessage = staffErrorText(error)
        }
    }

    func status(of booking: MobileScheduleDetailRecentBooking) -> String {
        pendingStatus[booking.id] ?? booking.status
    }

    /// Tick, untick or mark as not coming. Shows straight away; puts it back and says so if the save fails.
    func setAttendance(_ booking: MobileScheduleDetailRecentBooking, to status: String) async {
        guard ["CONFIRMED", "COMPLETED", "NO_SHOW"].contains(booking.status) || pendingStatus[booking.id] != nil else { return }
        pendingStatus[booking.id] = status
        do {
            let mutation = try await client.updateAttendance(baseURL: baseURL, bearerToken: token, sessionId: sessionId, bookingId: booking.id, status: status)
            guard mutation.bookingId == booking.id, mutation.status == status else {
                throw NativeBootstrapClientError.invalidResponse
            }
            scheduleRefresh()
        } catch {
            pendingStatus[booking.id] = nil
            noticeMessage = "Couldn't save \(booking.client.firstName)'s check-in. \(staffErrorText(error))"
        }
    }

    /// Take a client out of the class. The class credit goes back to them (server side, same as the website).
    func cancel(_ booking: MobileScheduleDetailRecentBooking) async {
        guard busyBookingId == nil else { return }
        busyBookingId = booking.id
        defer { busyBookingId = nil }
        do {
            let result = try await client.staffCancelBooking(baseURL: baseURL, bearerToken: token, sessionId: sessionId, bookingId: booking.id)
            noticeMessage = result.message ?? (result.restoredCredit ? "Booking cancelled and the credit was given back." : "Booking cancelled.")
        } catch {
            noticeMessage = staffErrorText(error)
        }
        await reloadQuietly()
    }

    func moveTargets(for booking: MobileScheduleDetailRecentBooking) async throws -> MobileStaffMoveTargetsResponse {
        try await client.fetchStaffMoveTargets(baseURL: baseURL, bearerToken: token, sessionId: sessionId, bookingId: booking.id)
    }

    @discardableResult
    func move(_ booking: MobileScheduleDetailRecentBooking, to target: MobileStaffMoveTarget) async -> Bool {
        guard busyBookingId == nil else { return false }
        busyBookingId = booking.id
        defer { busyBookingId = nil }
        var moved = false
        do {
            _ = try await client.staffMoveBooking(baseURL: baseURL, bearerToken: token, sessionId: sessionId, bookingId: booking.id, toClassSessionId: target.id)
            noticeMessage = "Moved to \(target.className), \(NativeLiveMapper.dayLabel(target.startTime)) \(NativeLiveMapper.timeLabel(target.startTime)), with the same credit."
            moved = true
        } catch {
            noticeMessage = staffErrorText(error)
        }
        // Reload either way: a refused move can still have changed the list (for example put back).
        await reloadQuietly()
        return moved
    }

    /// Several quick ticks share one refresh once the taps stop.
    private func scheduleRefresh() {
        refreshTask?.cancel()
        refreshTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 900_000_000)
            guard !Task.isCancelled, let self else { return }
            await self.reloadQuietly()
        }
    }

    private func reloadQuietly() async {
        guard let fresh = try? await client.fetchScheduleDetail(baseURL: baseURL, bearerToken: token, sessionId: sessionId) else { return }
        response = fresh
        // Drop the shown-early statuses the server now agrees with.
        let saved = Dictionary(uniqueKeysWithValues: (fresh.recentBookings ?? []).map { ($0.id, $0.status) })
        pendingStatus = pendingStatus.filter { saved[$0.key] != $0.value }
    }
}
