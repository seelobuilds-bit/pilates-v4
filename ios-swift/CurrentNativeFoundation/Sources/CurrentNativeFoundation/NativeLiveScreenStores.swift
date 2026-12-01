import Foundation

private func nativeRequestWasCancelled(_ error: Error) -> Bool {
    if error is CancellationError {
        return true
    }
    if let urlError = error as? URLError, urlError.code == .cancelled {
        return true
    }
    let nsError = error as NSError
    return nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled
}

@MainActor
public final class OwnerScheduleStore: ObservableObject {
    @Published public private(set) var snapshot: OwnerScheduleSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    private var latestRequest = 0

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load(date: Date = Date()) async {
        // Only the latest day picked may update the screen; a slow earlier answer is dropped.
        latestRequest += 1
        let request = latestRequest
        isLoading = true
        defer {
            if request == latestRequest { isLoading = false }
        }
        do {
            let bounds = Self.dayBounds(for: date)
            let response = try await client.fetchSchedule(
                baseURL: baseURL,
                bearerToken: token,
                from: bounds.start,
                to: bounds.end,
                mode: nil
            )
            guard request == latestRequest else { return }
            snapshot = NativeLiveMapper.ownerSchedule(from: response, date: date)
            errorMessage = nil
        } catch {
            guard request == latestRequest, !nativeRequestWasCancelled(error) else { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    private static func dayBounds(for date: Date) -> (start: Date, end: Date) {
        let calendar = Calendar.current
        let start = calendar.startOfDay(for: date)
        let end = calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(60 * 60 * 24)
        return (start, end)
    }
}

@MainActor
public final class TeacherScheduleStore: ObservableObject {
    @Published public private(set) var snapshot: TeacherScheduleSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    private var latestRequest = 0

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load(date: Date = Date()) async {
        // Only the latest day picked may update the screen; a slow earlier answer is dropped.
        latestRequest += 1
        let request = latestRequest
        isLoading = true
        defer {
            if request == latestRequest { isLoading = false }
        }
        do {
            let bounds = Self.dayBounds(for: date)
            let response = try await client.fetchSchedule(
                baseURL: baseURL,
                bearerToken: token,
                from: bounds.start,
                to: bounds.end,
                mode: nil
            )
            guard request == latestRequest else { return }
            snapshot = NativeLiveMapper.teacherSchedule(from: response, date: date)
            errorMessage = nil
        } catch {
            guard request == latestRequest, !nativeRequestWasCancelled(error) else { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    private static func dayBounds(for date: Date) -> (start: Date, end: Date) {
        let calendar = Calendar.current
        let start = calendar.startOfDay(for: date)
        let end = calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(60 * 60 * 24)
        return (start, end)
    }
}

@MainActor
public final class ScheduleDetailStore: ObservableObject {
    @Published public private(set) var response: MobileScheduleDetailResponse?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var mutatingBookingId: String?
    /// A plain-words result of the last cancel or move, shown above the class list.
    @Published public private(set) var noticeMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let sessionId: String

    public init(baseURL: URL, token: String, sessionId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.sessionId = sessionId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            response = try await client.fetchScheduleDetail(baseURL: baseURL, bearerToken: token, sessionId: sessionId)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    public func updateAttendance(bookingId: String, status: String) async {
        guard mutatingBookingId == nil else { return }
        mutatingBookingId = bookingId
        defer { mutatingBookingId = nil }

        do {
            let mutation = try await client.updateAttendance(
                baseURL: baseURL,
                bearerToken: token,
                sessionId: sessionId,
                bookingId: bookingId,
                status: status
            )
            guard mutation.bookingId == bookingId, mutation.status == status else {
                throw NativeBootstrapClientError.invalidResponse
            }
            response = try await client.fetchScheduleDetail(
                baseURL: baseURL,
                bearerToken: token,
                sessionId: sessionId
            )
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    /// Take a client out of the class. The class credit goes back to them (server side, same as the website).
    public func cancelBooking(bookingId: String) async {
        guard mutatingBookingId == nil else { return }
        mutatingBookingId = bookingId
        defer { mutatingBookingId = nil }
        do {
            let result = try await client.staffCancelBooking(baseURL: baseURL, bearerToken: token, sessionId: sessionId, bookingId: bookingId)
            noticeMessage = result.message ?? (result.restoredCredit ? "Booking cancelled and the credit was given back." : "Booking cancelled.")
            errorMessage = nil
        } catch {
            noticeMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        await reloadQuietly()
    }

    public func loadMoveTargets(bookingId: String) async throws -> MobileStaffMoveTargetsResponse {
        try await client.fetchStaffMoveTargets(baseURL: baseURL, bearerToken: token, sessionId: sessionId, bookingId: bookingId)
    }

    /// Move a client to another class with the same credit. Returns true when the move finished.
    @discardableResult
    public func moveBooking(bookingId: String, to target: MobileStaffMoveTarget) async -> Bool {
        guard mutatingBookingId == nil else { return false }
        mutatingBookingId = bookingId
        defer { mutatingBookingId = nil }
        var moved = false
        do {
            _ = try await client.staffMoveBooking(baseURL: baseURL, bearerToken: token, sessionId: sessionId, bookingId: bookingId, toClassSessionId: target.id)
            noticeMessage = "Moved to \(target.className), \(NativeLiveMapper.dayLabel(target.startTime)) \(NativeLiveMapper.timeLabel(target.startTime)), with the same credit."
            moved = true
        } catch {
            noticeMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        // Reload either way: a refused move can still have changed the list (for example put back).
        await reloadQuietly()
        return moved
    }

    private func reloadQuietly() async {
        if let fresh = try? await client.fetchScheduleDetail(baseURL: baseURL, bearerToken: token, sessionId: sessionId) {
            response = fresh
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

    public func load(days: Int = 1) async {
        isLoading = true
        defer { isLoading = false }
        do {
            let bounds = Self.dayBounds(for: Date())
            async let reports = client.fetchReports(baseURL: baseURL, bearerToken: token, days: days)
            async let schedule = client.fetchSchedule(baseURL: baseURL, bearerToken: token, from: bounds.start, to: bounds.end, mode: nil)
            snapshot = try await NativeLiveMapper.ownerReports(from: reports, schedule: schedule, days: days)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    private static func dayBounds(for date: Date) -> (start: Date, end: Date) {
        let calendar = Calendar.current
        let start = calendar.startOfDay(for: date)
        let end = calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(60 * 60 * 24)
        return (start, end)
    }
}

@MainActor
public final class InboxStore: ObservableObject {
    @Published public private(set) var snapshot: InboxSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    /// Members only: when the studio last wrote to them. The new member look compares it with
    /// when they last opened Messages to show a dot on Home (the server keeps no "read" for members).
    @Published public private(set) var latestStudioMessageAt: Date?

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
        errorMessage = nil
        defer { isLoading = false }
        do {
            let response = try await client.fetchInbox(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.inbox(from: response, title: title, summary: summary)
            latestStudioMessageAt = (response.messages ?? [])
                .filter { $0.direction == "OUTBOUND" }
                .compactMap { NativeLiveMapper.parseISODate($0.createdAt) }
                .max()
            errorMessage = nil
        } catch {
            guard !nativeRequestWasCancelled(error) else { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class OwnerEmployeesStore: ObservableObject {
    @Published public private(set) var snapshot: OwnerEmployeesSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var updatingRequestId: String?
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
            let response = try await client.fetchOwnerTimeOff(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.ownerEmployees(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    public func updateRequest(_ requestId: String, action: String, adminNotes: String? = nil) async -> Bool {
        updatingRequestId = requestId
        defer { updatingRequestId = nil }
        do {
            _ = try await client.updateTimeOffRequest(
                baseURL: baseURL,
                bearerToken: token,
                requestId: requestId,
                action: action,
                adminNotes: adminNotes
            )
            await load()
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }
}

@MainActor
public final class TeacherTimeOffStore: ObservableObject {
    @Published public private(set) var snapshot: TeacherTimeOffSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var isSubmitting = false
    @Published public private(set) var updatingRequestId: String?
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
            let response = try await client.fetchTeacherTimeOff(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.teacherTimeOff(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    public func submitRequest(
        type: String,
        startDate: Date,
        endDate: Date,
        isHalfDayStart: Bool,
        isHalfDayEnd: Bool,
        reasonText: String
    ) async -> Bool {
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime]
            _ = try await client.createTeacherTimeOffRequest(
                baseURL: baseURL,
                bearerToken: token,
                type: type,
                startDate: formatter.string(from: startDate),
                endDate: formatter.string(from: endDate),
                isHalfDayStart: isHalfDayStart,
                isHalfDayEnd: isHalfDayEnd,
                reasonText: reasonText,
            )
            await load()
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }

    public func cancelRequest(_ requestId: String) async -> Bool {
        updatingRequestId = requestId
        defer { updatingRequestId = nil }
        do {
            _ = try await client.updateTimeOffRequest(
                baseURL: baseURL,
                bearerToken: token,
                requestId: requestId,
                action: "CANCEL",
                adminNotes: nil
            )
            await load()
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }
}

/// "New message" for owners and instructors: finds customers this login may message.
/// The server applies the studio's "Who instructors can message" rule.
@MainActor
public final class InboxClientSearchStore: ObservableObject {
    @Published public private(set) var results: [MobileInboxClientSearchResult] = []
    @Published public private(set) var isSearching = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func search(_ query: String) async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else {
            results = []
            errorMessage = nil
            return
        }
        isSearching = true
        defer { isSearching = false }
        do {
            let response = try await client.searchInboxClients(baseURL: baseURL, bearerToken: token, search: trimmed)
            results = response.clients
            errorMessage = nil
        } catch {
            guard !nativeRequestWasCancelled(error) else { return }
            results = []
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class InboxThreadStore: ObservableObject {
    @Published public private(set) var snapshot: InboxThreadSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var isSending = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let role: AppRole
    private let clientId: String?

    public init(baseURL: URL, token: String, role: AppRole, clientId: String?, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.role = role
        self.clientId = clientId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchInboxThread(baseURL: baseURL, bearerToken: token, clientId: clientId)
            snapshot = NativeLiveMapper.inboxThread(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    public func send(message: String, channel: NativeInboxChannel, subject: String?) async -> Bool {
        let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            errorMessage = "Message cannot be empty."
            return false
        }
        isSending = true
        defer { isSending = false }
        do {
            _ = try await client.sendInboxMessage(
                baseURL: baseURL,
                bearerToken: token,
                clientId: role == .client ? nil : clientId,
                channel: channel.rawValue,
                message: trimmed,
                subject: subject?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            )
            errorMessage = nil
            await load()
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }
}

@MainActor
public final class ClientPaymentMethodsStore: ObservableObject {
    @Published public private(set) var methods: [MobilePaymentMethod] = []
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    public init(
        baseURL: URL,
        token: String,
        client: NativeFeatureClientProtocol = NativeFeatureClient()
    ) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            methods = try await client.fetchPaymentMethods(
                baseURL: baseURL,
                bearerToken: token
            ).methods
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
    @Published public private(set) var mutatingCardId: String?
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var pendingPaymentSheet: MobileBookingPaymentSheet?
    @Published public private(set) var pendingProviderCheckout: MobileProviderCheckoutEnvelope?
    @Published public private(set) var pendingWebCheckoutURL: URL?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let attemptStore: MobileBookingAttemptStoring
    private let providerPollAttempts: Int
    private let providerPollDelay: @Sendable () async -> Void
    private var loadGeneration = 0
    private var availableByDay: [Int: MobileScheduleResponse] = [:]
    private var cachedUpcoming: MobileScheduleResponse?
    private var cachedCatalog: MobileScheduleResponse?
    private var upcomingLoadedAt: Date?
    private var catalogLoadedAt: Date?
    public private(set) var pendingPaymentSheetClassSessionID: String?
    public private(set) var pendingCreditPurchaseOfferID: String?
    /// The attempt key of the purchase in progress (a pack's, or a gift's own per recipient).
    private var pendingCreditPurchaseAttemptKey: String?
    /// Set after a gift voucher is paid: false when the studio still needs to send the gift email.
    public private(set) var lastGiftDelivered: Bool?

    public init(
        baseURL: URL,
        token: String,
        client: NativeFeatureClientProtocol = NativeFeatureClient(),
        attemptStore: MobileBookingAttemptStoring = MobileBookingAttemptStore(),
        providerPollAttempts: Int = 5,
        providerPollDelay: @escaping @Sendable () async -> Void = {
            try? await Task.sleep(nanoseconds: 1_200_000_000)
        }
    ) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
        self.attemptStore = attemptStore
        self.providerPollAttempts = max(providerPollAttempts, 1)
        self.providerPollDelay = providerPollDelay
    }

    public func load(availableDate: Date = Date(), forceRefresh: Bool = false) async {
        loadGeneration += 1
        let generation = loadGeneration
        let bounds = Self.dayBounds(for: availableDate)
        let dayKey = Int(bounds.start.timeIntervalSince1970)
        let cachedAvailable = availableByDay[dayKey]
        let now = Date()
        let shouldRefreshUpcoming =
            forceRefresh || cachedUpcoming == nil ||
            now.timeIntervalSince(upcomingLoadedAt ?? .distantPast) > 30
        let shouldRefreshCatalog =
            forceRefresh || cachedCatalog == nil ||
            now.timeIntervalSince(catalogLoadedAt ?? .distantPast) > 300

        if let cachedAvailable {
            snapshot = NativeLiveMapper.clientBookings(
                upcoming: cachedUpcoming,
                available: cachedAvailable,
                catalog: cachedCatalog
            )
        }
        isLoading = cachedAvailable == nil
        errorMessage = nil

        let upcomingTask = shouldRefreshUpcoming
            ? Task {
                try await client.fetchSchedule(
                    baseURL: baseURL,
                    bearerToken: token,
                    from: nil,
                    to: nil,
                    mode: "booked"
                )
            }
            : nil
        let catalogTask = shouldRefreshCatalog
            ? Task {
                try await client.fetchSchedule(
                    baseURL: baseURL,
                    bearerToken: token,
                    from: nil,
                    to: nil,
                    mode: "catalog"
                )
            }
            : nil

        do {
            let available = try await client.fetchSchedule(
                baseURL: baseURL,
                bearerToken: token,
                from: bounds.start,
                to: bounds.end,
                mode: "all"
            )
            guard generation == loadGeneration else {
                upcomingTask?.cancel()
                catalogTask?.cancel()
                return
            }
            if snapshot?.bookingSettings != available.bookingSettings {
                cachedCatalog = nil
                catalogLoadedAt = nil
            }
            availableByDay[dayKey] = available

            // Render the selected day's classes and credit balances immediately.
            // Upcoming bookings and the offer catalog continue loading in parallel
            // and never hold the primary booking screen behind a second request.
            snapshot = NativeLiveMapper.clientBookings(
                upcoming: cachedUpcoming,
                available: available,
                catalog: cachedCatalog
            )
            isLoading = false
            errorMessage = nil

            if let upcomingTask {
                do {
                    let loadedUpcoming = try await upcomingTask.value
                    guard generation == loadGeneration else {
                        catalogTask?.cancel()
                        return
                    }
                    cachedUpcoming = loadedUpcoming
                    upcomingLoadedAt = Date()
                    snapshot = NativeLiveMapper.clientBookings(
                        upcoming: loadedUpcoming,
                        available: available,
                        catalog: cachedCatalog
                    )
                } catch {
                    // The day's classes remain usable if upcoming bookings are briefly unavailable.
                }
            }

            if let catalogTask {
                do {
                    let catalogResponse = try await catalogTask.value
                    guard generation == loadGeneration else { return }
                    cachedCatalog = catalogResponse
                    catalogLoadedAt = Date()
                    snapshot = NativeLiveMapper.clientBookings(
                        upcoming: cachedUpcoming,
                        available: available,
                        catalog: catalogResponse
                    )
                } catch {
                    // Classes and current credits remain usable if the optional
                    // offer catalog is briefly unavailable.
                }
            }
        } catch {
            upcomingTask?.cancel()
            catalogTask?.cancel()
            guard generation == loadGeneration else { return }
            isLoading = false
            guard !nativeRequestWasCancelled(error) else { return }
            errorMessage = cachedAvailable == nil
                ? ((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
                : nil
        }
    }

    public func joinWaitlist(classSessionId: String, availableDate: Date) async {
        mutatingCardId = classSessionId
        defer { mutatingCardId = nil }
        do {
            _ = try await client.joinWaitlist(baseURL: baseURL, bearerToken: token, classSessionId: classSessionId)
            await load(availableDate: availableDate)
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    public func book(
        classSessionId: String,
        useCredit: Bool,
        futureMembershipPlanId: String?,
        requireProviderCheckout: Bool = false,
        bookingOption: MobileBookingOption? = nil,
        autoRenew: Bool = false,
        savePaymentMethod: Bool = false,
        recurringConsentAccepted: Bool = false,
        quantity: Int = 1,
        availableDate: Date = Date()
    ) async -> Bool {
        mutatingCardId = classSessionId
        defer { mutatingCardId = nil }
        pendingPaymentSheet = nil
        pendingPaymentSheetClassSessionID = nil
        pendingCreditPurchaseOfferID = nil
        pendingProviderCheckout = nil
        pendingWebCheckoutURL = nil
        do {
            let paymentAttemptID = attemptStore.attemptID(for: classSessionId)
            let recurringPaymentRequested =
                !useCredit &&
                (bookingOption?.recurring == true || autoRenew)
            let customerSavedMethodRequested =
                !useCredit &&
                !recurringPaymentRequested &&
                (bookingOption?.customerSavedMethodAvailable == true || savePaymentMethod)
            let response: MobileBookingMutationResponse
            if quantity > 1 {
                response = try await client.bookSeats(baseURL: baseURL, bearerToken: token, classSessionId: classSessionId, quantity: quantity, useCredit: useCredit, futureMembershipPlanId: useCredit ? futureMembershipPlanId : nil, paymentAttemptId: paymentAttemptID, option: bookingOption, autoRenew: autoRenew, savePaymentMethod: customerSavedMethodRequested, recurringConsentAccepted: recurringPaymentRequested || recurringConsentAccepted)
            } else {
                response = try await client.bookClass(
                baseURL: baseURL,
                bearerToken: token,
                classSessionId: classSessionId,
                useCredit: useCredit,
                futureMembershipPlanId: useCredit ? futureMembershipPlanId : nil,
                paymentAttemptId: paymentAttemptID,
                requireProviderCheckout: requireProviderCheckout,
                bookingType: useCredit ? "single" : bookingOption?.bookingType,
                offerId: useCredit ? nil : bookingOption?.offerId,
                packSize: useCredit ? nil : bookingOption?.credits,
                autoRenew: !useCredit && autoRenew,
                savePaymentMethod: customerSavedMethodRequested,
                recurringConsentAccepted:
                    recurringPaymentRequested ||
                    (!useCredit && recurringConsentAccepted),
                nativeReturnUrl: Self.nativeStripeReturnURL()
            )
            }
            if response.requiresWebCheckout == true {
                let checkoutURL = try validatedSecureCheckoutURL(response.checkoutUrl)
                // The server returns this before any provider write. The web
                // flow owns its own operation key and versioned consent.
                attemptStore.clearAttemptID(for: classSessionId)
                pendingWebCheckoutURL = checkoutURL
                errorMessage = nil
                return false
            }
            if response.requiresProviderCheckout == true {
                guard let checkout = response.checkout else {
                    throw MobileCheckoutValidationError.unsupportedEnvelope
                }
                switch checkout.status {
                case "FAILED", "CANCELED":
                    attemptStore.clearAttemptID(for: classSessionId)
                    throw NativeBootstrapClientError.message(
                        response.message ?? "Payment was not completed."
                    )
                case "MANUAL_REVIEW":
                    throw NativeBootstrapClientError.message(
                        response.message ?? "Payment needs review. Do not try to pay again until the studio confirms it."
                    )
                case "REQUIRES_ACTION":
                    pendingProviderCheckout = checkout
                    if checkout.presentation?.kind == "NATIVE_STRIPE" {
                        pendingPaymentSheet = try checkout.nativeStripePaymentSheetForBooking(
                            paymentId: response.paymentId
                        )
                        pendingPaymentSheetClassSessionID = classSessionId
                    } else {
                        _ = try checkout.validatedInAppURLForBooking()
                    }
                    errorMessage = nil
                    return false
                case "PROCESSING", "SUCCEEDED":
                    _ = try checkout.validatedHostedURLForBooking()
                    pendingProviderCheckout = checkout
                    return await confirmProviderCheckout(
                        classSessionId: classSessionId,
                        availableDate: availableDate
                    )
                default:
                    throw MobileCheckoutValidationError.unsupportedEnvelope
                }
            }
            if response.requiresPaymentSheet == true, let paymentSheet = response.paymentSheet {
                pendingPaymentSheet = paymentSheet
                pendingPaymentSheetClassSessionID = classSessionId
                errorMessage = nil
                return false
            }
            guard response.success else {
                throw NativeBootstrapClientError.message(
                    response.message ?? "The booking was not completed."
                )
            }
            attemptStore.clearAttemptID(for: classSessionId)
            errorMessage = nil
            invalidateBookingCaches()
            await load(availableDate: availableDate)
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }

    public func purchaseCredits(
        offer: NativeBookingOffer,
        studioSubdomain: String,
        autoRenew: Bool = false,
        savePaymentMethod: Bool = false,
        recurringConsentAccepted: Bool = false,
        availableDate: Date = Date(),
        gift: MobileGiftRecipient? = nil,
        extras: MobileCreditPurchaseExtras = MobileCreditPurchaseExtras()
    ) async -> Bool {
        mutatingCardId = offer.id
        defer { mutatingCardId = nil }
        pendingPaymentSheet = nil
        pendingPaymentSheetClassSessionID = nil
        pendingCreditPurchaseOfferID = nil
        pendingCreditPurchaseAttemptKey = nil
        pendingProviderCheckout = nil
        pendingWebCheckoutURL = nil
        lastGiftDelivered = nil

        do {
            // A gift keeps its own attempt per recipient, so Pay again for the same gift reuses the
            // same checkout, and a different recipient starts a fresh one (as on the booking page).
            // A discount code gets its own attempt per check, so a payment never switches between
            // the full and the discounted price.
            let attemptKey = gift.map { MemberGiftLogic.attemptKey(offerID: offer.id, recipient: $0) }
                ?? extras.promotionAttemptId.map { "credit-purchase:\(offer.id):code:\($0)" }
                ?? "credit-purchase:\(offer.id)"
            let purchaseAttemptID = attemptStore.attemptID(for: attemptKey)
            let returnURL = Self.nativeStripeReturnURL()
            let response: MobileCreditPurchaseResponse
            if let gift {
                // Same route as the booking page's "As a gift": never renews, never saves the card.
                response = try await client.purchaseGiftCredits(
                    baseURL: baseURL,
                    bearerToken: token,
                    studioSubdomain: studioSubdomain,
                    locationId: offer.locationId,
                    classTypeId: offer.classTypeId,
                    option: offer.option,
                    purchaseAttemptId: purchaseAttemptID,
                    recipient: gift,
                    nativeReturnUrl: returnURL
                )
            } else {
                let recurringPaymentRequested = offer.option.recurring || autoRenew
                let customerSavedMethodRequested =
                    !recurringPaymentRequested &&
                    (offer.option.customerSavedMethodAvailable == true || savePaymentMethod)
                // `extras` is empty for every Shop purchase (the same body as always); it carries a
                // special offer's link token or a checked discount code, as the booking page sends them.
                response = try await client.purchaseCredits(
                    baseURL: baseURL,
                    bearerToken: token,
                    studioSubdomain: studioSubdomain,
                    locationId: offer.locationId,
                    classTypeId: offer.classTypeId,
                    option: offer.option,
                    purchaseAttemptId: purchaseAttemptID,
                    autoRenew: autoRenew,
                    savePaymentMethod: customerSavedMethodRequested,
                    recurringConsentAccepted:
                        recurringPaymentRequested || recurringConsentAccepted,
                    nativeReturnUrl: returnURL,
                    extras: extras
                )
            }

            if let checkout = response.checkout {
                pendingProviderCheckout = checkout
                pendingCreditPurchaseOfferID = offer.id
                pendingCreditPurchaseAttemptKey = attemptKey
                switch checkout.status {
                case "FAILED", "CANCELED":
                    attemptStore.clearAttemptID(for: attemptKey)
                    pendingProviderCheckout = nil
                    pendingCreditPurchaseOfferID = nil
                    throw NativeBootstrapClientError.message("Payment was not completed.")
                case "MANUAL_REVIEW":
                    throw NativeBootstrapClientError.message(
                        "Payment needs review. Do not try to pay again until the studio confirms it."
                    )
                case "REQUIRES_ACTION":
                    if checkout.presentation?.kind == "NATIVE_STRIPE" {
                        pendingPaymentSheet = gift == nil
                            ? try checkout.nativeStripePaymentSheetForCreditPurchase(paymentId: response.paymentId)
                            : try checkout.nativeStripePaymentSheetForGiftPurchase(paymentId: response.paymentId)
                    } else if gift == nil {
                        _ = try checkout.validatedInAppURLForCreditPurchase()
                    } else {
                        _ = try checkout.validatedInAppURLForGiftPurchase()
                    }
                    errorMessage = nil
                    return false
                case "PROCESSING", "SUCCEEDED":
                    return await confirmCreditProviderCheckout(
                        offerID: offer.id,
                        studioSubdomain: studioSubdomain,
                        availableDate: availableDate
                    )
                default:
                    throw MobileCheckoutValidationError.unsupportedEnvelope
                }
            }

            if let paymentSheet = try response.legacyPaymentSheet(returnUrl: returnURL) {
                pendingPaymentSheet = paymentSheet
                pendingCreditPurchaseOfferID = offer.id
                pendingCreditPurchaseAttemptKey = attemptKey
                errorMessage = nil
                return false
            }

            throw MobileCheckoutValidationError.unsupportedPresentation
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }

    private static func nativeStripeReturnURL(bundle: Bundle = .main) -> String? {
        guard
            let urlTypes = bundle.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
        else { return nil }
        for urlType in urlTypes {
            guard let schemes = urlType["CFBundleURLSchemes"] as? [String] else { continue }
            if let scheme = schemes.first(where: {
                $0.range(of: "^[a-z][a-z0-9+.-]*$", options: [.regularExpression, .caseInsensitive]) != nil
            }) {
                return "\(scheme)://stripe-redirect"
            }
        }
        return nil
    }

    public func confirmPaymentSheet(paymentIntentId: String, paymentId: String, availableDate: Date = Date()) async -> Bool {
        let classSessionID = pendingPaymentSheetClassSessionID
        do {
            _ = try await client.confirmPaymentSheetBooking(
                baseURL: baseURL,
                bearerToken: token,
                paymentIntentId: paymentIntentId,
                paymentId: paymentId
            )
            if let classSessionID {
                attemptStore.clearAttemptID(for: classSessionID)
            }
            pendingPaymentSheet = nil
            pendingPaymentSheetClassSessionID = nil
            errorMessage = nil
            invalidateBookingCaches()
            await load(availableDate: availableDate)
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }

    public func confirmCreditPaymentSheet(
        studioSubdomain: String,
        paymentIntentId: String,
        paymentId: String,
        availableDate: Date = Date()
    ) async -> Bool {
        guard let offerID = pendingCreditPurchaseOfferID else {
            errorMessage = "Payment completed, but the credit purchase could not be identified safely. Reopen memberships and packs to check the same purchase."
            return false
        }
        do {
            let completion = try await client.confirmCreditPurchase(
                baseURL: baseURL,
                bearerToken: token,
                studioSubdomain: studioSubdomain,
                checkoutId: nil,
                paymentIntentId: paymentIntentId,
                paymentId: paymentId
            )
            guard completion.success else {
                throw NativeBootstrapClientError.message("The credit purchase was not completed.")
            }
            attemptStore.clearAttemptID(for: pendingCreditPurchaseAttemptKey ?? "credit-purchase:\(offerID)")
            recordGiftDelivery(completion)
            pendingPaymentSheet = nil
            pendingCreditPurchaseOfferID = nil
            pendingCreditPurchaseAttemptKey = nil
            errorMessage = nil
            await load(availableDate: availableDate)
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }

    public func clearPendingPaymentSheet() {
        if pendingPaymentSheet?.checkoutId != nil {
            pendingProviderCheckout = nil
        }
        pendingPaymentSheet = nil
        pendingPaymentSheetClassSessionID = nil
        pendingCreditPurchaseOfferID = nil
    }

    public func clearPendingWebCheckout() {
        pendingWebCheckoutURL = nil
        invalidateBookingCaches()
    }

    public func confirmProviderCheckout(
        classSessionId: String,
        availableDate: Date = Date()
    ) async -> Bool {
        guard let checkout = pendingProviderCheckout else {
            errorMessage = "The payment checkout is no longer available. Reopen this class to check the same attempt."
            return false
        }

        do {
            for pollIndex in 0 ..< providerPollAttempts {
                let completion = try await client.confirmProviderCheckout(
                    baseURL: baseURL,
                    bearerToken: token,
                    checkoutId: checkout.checkoutId
                )
                switch completion.status {
                case "SUCCEEDED" where completion.success:
                    attemptStore.clearAttemptID(for: classSessionId)
                    pendingProviderCheckout = nil
                    pendingPaymentSheet = nil
                    pendingPaymentSheetClassSessionID = nil
                    errorMessage = nil
                    invalidateBookingCaches()
                    await load(availableDate: availableDate)
                    return true
                case "FAILED":
                    attemptStore.clearAttemptID(for: classSessionId)
                    pendingProviderCheckout = nil
                    errorMessage = completion.message ?? "Payment was not completed."
                    return false
                case "MANUAL_REVIEW":
                    pendingProviderCheckout = nil
                    errorMessage = completion.message ?? "Payment needs review. Do not try to pay again until the studio confirms it."
                    return false
                case "PROCESSING":
                    if pollIndex + 1 < providerPollAttempts {
                        await providerPollDelay()
                    }
                default:
                    pendingProviderCheckout = nil
                    errorMessage = "Payment could not be matched safely. Do not try to pay again until the studio confirms it."
                    return false
                }
            }
            pendingProviderCheckout = nil
            errorMessage = "Payment is still being confirmed. Do not pay again; reopen this class later to check the same attempt."
            return false
        } catch {
            // The stable attempt remains stored. Reopening this class replays
            // the exact provider operation instead of creating another charge.
            pendingProviderCheckout = nil
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }

    public func confirmCreditProviderCheckout(
        offerID: String,
        studioSubdomain: String,
        availableDate: Date = Date()
    ) async -> Bool {
        guard let checkout = pendingProviderCheckout else {
            errorMessage = "The payment checkout is no longer available. Reopen this credit offer to check the same purchase."
            return false
        }

        var latestError: Error?
        for pollIndex in 0 ..< providerPollAttempts {
            do {
                let completion = try await client.confirmCreditPurchase(
                    baseURL: baseURL,
                    bearerToken: token,
                    studioSubdomain: studioSubdomain,
                    checkoutId: checkout.checkoutId,
                    paymentIntentId: nil,
                    paymentId: nil
                )
                if completion.success {
                    attemptStore.clearAttemptID(for: pendingCreditPurchaseAttemptKey ?? "credit-purchase:\(offerID)")
                    recordGiftDelivery(completion)
                    pendingProviderCheckout = nil
                    pendingCreditPurchaseOfferID = nil
                    pendingCreditPurchaseAttemptKey = nil
                    errorMessage = nil
                    await load(availableDate: availableDate)
                    return true
                }
            } catch {
                latestError = error
            }
            if pollIndex + 1 < providerPollAttempts {
                await providerPollDelay()
            }
        }

        pendingProviderCheckout = nil
        pendingCreditPurchaseOfferID = nil
        errorMessage = latestError.map {
            ($0 as? LocalizedError)?.errorDescription ?? $0.localizedDescription
        } ?? "Payment is still being confirmed. Do not pay again; reopen this credit offer later to check the same purchase."
        return false
    }

    public func setPaymentError(_ message: String) {
        errorMessage = message
    }

    private func recordGiftDelivery(_ completion: MobileCreditPurchaseCompletion) {
        lastGiftDelivered = completion.kind == "giftPurchase" ? (completion.delivered ?? true) : nil
    }

    public func cancel(bookingId: String, availableDate: Date = Date()) async -> Bool {
        mutatingCardId = bookingId
        defer { mutatingCardId = nil }
        do {
            _ = try await client.cancelBooking(baseURL: baseURL, bearerToken: token, bookingId: bookingId)
            errorMessage = nil
            invalidateBookingCaches()
            await load(availableDate: availableDate)
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }

    private func invalidateBookingCaches() {
        cachedUpcoming = nil
        upcomingLoadedAt = nil
    }

    private static func dayBounds(for date: Date) -> (start: Date, end: Date) {
        let calendar = Calendar.current
        let start = calendar.startOfDay(for: date)
        let end = calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(60 * 60 * 24)
        return (start, end)
    }
}

@MainActor
public final class ClientPlansStore: ObservableObject {
    @Published public private(set) var snapshot: PlansSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var mutatingPlanId: String?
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
        errorMessage = nil
        defer { isLoading = false }
        do {
            let response = try await client.fetchClientPlans(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.clientPlans(from: response)
            errorMessage = nil
        } catch {
            guard !nativeRequestWasCancelled(error) else { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    public func cancel(planId: String) async -> Bool {
        mutatingPlanId = planId
        defer { mutatingPlanId = nil }
        do {
            _ = try await client.cancelClientPlan(baseURL: baseURL, bearerToken: token, planId: planId)
            errorMessage = nil
            await load()
            return true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }
}

@MainActor
public final class ClientVaultStore: ObservableObject {
    @Published public private(set) var snapshot: VaultSnapshot?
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
        errorMessage = nil
        defer { isLoading = false }
        do {
            let response = try await client.fetchClientVault(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.clientVault(from: response)
            errorMessage = nil
        } catch {
            guard !nativeRequestWasCancelled(error) else { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class ClientVaultDetailStore: ObservableObject {
    @Published public private(set) var snapshot: ClientVaultDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var isUpdatingLesson = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let courseId: String

    public init(baseURL: URL, token: String, courseId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.courseId = courseId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchClientVaultCourseDetail(baseURL: baseURL, bearerToken: token, courseId: courseId)
            snapshot = NativeLiveMapper.clientVaultDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    public func completeLesson(_ lessonId: String) async {
        guard !lessonId.isEmpty else { return }
        isUpdatingLesson = true
        defer { isUpdatingLesson = false }
        do {
            _ = try await client.completeClientVaultLesson(
                baseURL: baseURL,
                bearerToken: token,
                courseId: courseId,
                lessonId: lessonId
            )
            let response = try await client.fetchClientVaultCourseDetail(baseURL: baseURL, bearerToken: token, courseId: courseId)
            snapshot = NativeLiveMapper.clientVaultDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class TeacherGrowthStore: ObservableObject {
    @Published public private(set) var snapshot: GrowthAcademySnapshot?
    @Published public private(set) var response: MobileSocialResponse?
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
            self.response = response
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
    @Published public private(set) var response: MobileClassFlowsResponse?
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
            self.response = response
            snapshot = NativeLiveMapper.teacherClassFlows(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class ClassFlowDetailStore: ObservableObject {
    @Published public private(set) var response: MobileClassFlowDetailResponse?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let contentId: String

    public init(baseURL: URL, token: String, contentId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.contentId = contentId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            response = try await client.fetchClassFlowDetail(baseURL: baseURL, bearerToken: token, contentId: contentId)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class ClientDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let clientId: String

    public init(baseURL: URL, token: String, clientId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.clientId = clientId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchClientDetail(baseURL: baseURL, bearerToken: token, clientId: clientId)
            snapshot = NativeLiveMapper.clientDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class TeacherDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let teacherId: String

    public init(baseURL: URL, token: String, teacherId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.teacherId = teacherId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchTeacherDetail(baseURL: baseURL, bearerToken: token, teacherId: teacherId)
            snapshot = NativeLiveMapper.teacherDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class ClassTypeDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let classTypeId: String

    public init(baseURL: URL, token: String, classTypeId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.classTypeId = classTypeId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchClassTypeDetail(baseURL: baseURL, bearerToken: token, classTypeId: classTypeId)
            snapshot = NativeLiveMapper.classTypeDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class LocationDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let locationId: String

    public init(baseURL: URL, token: String, locationId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.locationId = locationId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchLocationDetail(baseURL: baseURL, bearerToken: token, locationId: locationId)
            snapshot = NativeLiveMapper.locationDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class InvoiceDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let invoiceId: String

    public init(baseURL: URL, token: String, invoiceId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.invoiceId = invoiceId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchInvoiceDetail(baseURL: baseURL, bearerToken: token, invoiceId: invoiceId)
            snapshot = NativeLiveMapper.invoiceDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class StoreProductDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let studioProductId: String

    public init(baseURL: URL, token: String, studioProductId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.studioProductId = studioProductId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchStoreProductDetail(baseURL: baseURL, bearerToken: token, studioProductId: studioProductId)
            snapshot = NativeLiveMapper.storeProductDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class VaultCourseDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let courseId: String

    public init(baseURL: URL, token: String, courseId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.courseId = courseId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchVaultCourseDetail(baseURL: baseURL, bearerToken: token, courseId: courseId)
            snapshot = NativeLiveMapper.vaultCourseDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class CampaignDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let campaignId: String

    public init(baseURL: URL, token: String, campaignId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.campaignId = campaignId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchMarketingCampaignDetail(baseURL: baseURL, bearerToken: token, campaignId: campaignId)
            snapshot = NativeLiveMapper.campaignDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class AutomationDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let automationId: String

    public init(baseURL: URL, token: String, automationId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.automationId = automationId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchMarketingAutomationDetail(baseURL: baseURL, bearerToken: token, automationId: automationId)
            snapshot = NativeLiveMapper.automationDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
public final class LeaderboardDetailStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityDetailSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let leaderboardId: String

    public init(baseURL: URL, token: String, leaderboardId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.leaderboardId = leaderboardId
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchLeaderboardDetail(baseURL: baseURL, bearerToken: token, leaderboardId: leaderboardId)
            snapshot = NativeLiveMapper.leaderboardDetail(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

enum NativeLiveMapper {
    static func ownerSchedule(from response: MobileScheduleResponse, date: Date = Date(), now: Date = Date()) -> OwnerScheduleSnapshot {
        let timeline = response.items.map { mapScheduleBlock($0) }
        let liveNowCount = timeline.filter { $0.statusLabel == "Live now" }.count
        let isToday = Calendar.current.isDate(date, inSameDayAs: now)
        let nextItem = isToday ? response.items.first { (parseISODate($0.startTime) ?? .distantPast) > now } : nil
        let classCount = timeline.isEmpty ? "No classes" : "\(timeline.count) class\(timeline.count == 1 ? "" : "es")"
        return OwnerScheduleSnapshot(
            dayLabel: scheduleDayLabel(for: date, now: now),
            nowSummary: liveNowCount == 0 ? classCount : "\(classCount) • \(liveNowCount) live now",
            nextSummary: nextItem.map { "Next up: \($0.classType.name) at \(timeLabel($0.startTime))" } ?? "",
            quickActions: [],
            timeline: timeline,
            inboxHighlights: []
        )
    }

    static func teacherSchedule(from response: MobileScheduleResponse, date: Date = Date(), now: Date = Date()) -> TeacherScheduleSnapshot {
        let timeline = response.items.map { mapScheduleBlock($0) }
        let dayName = Calendar.current.isDate(date, inSameDayAs: now) ? "today" : "this day"
        return TeacherScheduleSnapshot(
            dayLabel: scheduleDayLabel(for: date, now: now),
            teachingFocus: timeline.first.map { "\(timeline.count) class\(timeline.count == 1 ? "" : "es"). First starts at \($0.startTimeLabel)." } ?? "No classes \(dayName).",
            timeline: timeline,
            prepActions: []
        )
    }

    /// "Today", "Tomorrow", "Yesterday", or the full date, so the heading always matches the day picked.
    static func scheduleDayLabel(for date: Date, now: Date = Date()) -> String {
        let calendar = Calendar.current
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) { return "Tomorrow" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) { return "Yesterday" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_GB")
        formatter.dateFormat = "EEEE d MMMM"
        return formatter.string(from: date)
    }

    static func ownerReports(from response: MobileReportsResponse, schedule: MobileScheduleResponse, days: Int) -> OwnerReportsSnapshot {
        let metricTones: [String: NativeStatusTone] = [
            "revenue": .active,
            "bookings": .active,
            "classes": .calm,
            "fill-rate": .calm,
            "new-clients": .active,
        ]
        let metrics = response.metrics.prefix(4).map { metric in
            NativeMetricPanel(
                id: metric.id,
                title: metric.label,
                value: formatMetricValue(metric, currency: response.studio.currency),
                detail: metric.changePct == 0 ? "No change yet" : formattedChange(metric.changePct),
                tone: metricTones[metric.id] ?? .calm
            )
        }
        let now = Date()
        let upcoming = schedule.items
            .filter { (parseISODate($0.endTime) ?? .distantFuture) > now }
            .prefix(4)
            .map { mapScheduleBlock($0) }
        return OwnerReportsSnapshot(dateLabel: reportWindowLabel(for: days), metrics: Array(metrics), upcomingClassesSummary: Array(upcoming))
    }

    private static func reportWindowLabel(for days: Int) -> String {
        switch days {
        case 1:
            return "Today"
        case 7:
            return "Last 7 days"
        case 30:
            return "Last 30 days"
        default:
            return "Last \(days) days"
        }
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
                    // INBOUND are the member's own messages, so they were never unread.
                    unreadCount: 0
                )
            ]
        } else {
            threads = []
        }
        return InboxSnapshot(title: title, summary: summary, threads: threads)
    }

    static func inboxThread(from response: MobileInboxThreadResponse) -> InboxThreadSnapshot {
        let fullName = [response.client.firstName, response.client.lastName]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        let title = response.role == .client ? response.studio.name : (fullName.isEmpty ? "Client" : fullName)
        let summarySource = response.role == .client
            ? response.studio.subdomain
            : [response.client.email, response.client.phone].compactMap { $0 }.joined(separator: " • ")
        let summary = summarySource.isEmpty ? "Conversation" : summarySource
        let availableChannels: [NativeInboxChannel] = response.role == .client ? [.chat] : [.chat, .email, .sms]
        // One conversation per member, shared by the owner and every instructor: each message
        // shows the name of the person who wrote it. A member's own messages are theirs ("You").
        let isClient = response.role == .client
        let messages = response.messages.map { message in
            let writtenByMember = message.direction == "INBOUND"
            let name = message.fromName?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            return NativeThreadMessage(
                id: message.id,
                body: message.body,
                timestampLabel: relativeTime(message.createdAt),
                channelLabel: message.channel.capitalized,
                isOutgoing: isClient ? writtenByMember : !writtenByMember,
                senderLabel: isClient && writtenByMember
                    ? "You"
                    : (name ?? (writtenByMember ? title : response.studio.name)),
                createdAt: parseISODate(message.createdAt),
                channel: message.channel,
                subject: message.subject?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            )
        }
        return InboxThreadSnapshot(
            threadTitle: title,
            threadSummary: summary,
            availableChannels: availableChannels,
            messages: messages
        )
    }

    static func ownerEmployees(from response: MobileOwnerTimeOffResponse) -> OwnerEmployeesSnapshot {
        OwnerEmployeesSnapshot(
            title: "Employees",
            summary: "Pending approvals, upcoming leave, and team mix.",
            metrics: [
                .init(id: "pending", title: "Pending", value: "\(response.summary.pendingRequests)", detail: "Awaiting review", tone: response.summary.pendingRequests > 0 ? .warning : .calm),
                .init(id: "approved", title: "Upcoming", value: "\(response.summary.approvedUpcoming)", detail: "Next 30 days", tone: .calm),
                .init(id: "employees", title: "Employees", value: "\(response.summary.employeesCount)", detail: "Paid leave tracked", tone: .active),
                .init(id: "contractors", title: "Contractors", value: "\(response.summary.contractorsCount)", detail: "Approval only", tone: .calm),
            ],
            pendingRequests: response.pendingRequests.map(timeOffRequest),
            upcomingApproved: response.upcomingApproved.map(timeOffRequest)
        )
    }

    static func teacherTimeOff(from response: MobileTeacherTimeOffResponse) -> TeacherTimeOffSnapshot {
        let balance = response.balance
        let summary: String
        if response.isPaidLeaveTracked {
            summary = "Annual leave \(formattedDays(balance.annualLeaveRemainingDays)) left • Sick \(formattedDays(balance.sickPaidRemainingDays)) left"
        } else {
            summary = "Contractor mode: requests still go for approval, paid leave is not tracked."
        }

        return TeacherTimeOffSnapshot(
            title: "Time Off",
            summary: summary,
            metrics: [
                .init(id: "annual-remaining", title: "Annual leave", value: formattedDays(balance.annualLeaveRemainingDays), detail: "days remaining", tone: response.isPaidLeaveTracked ? .active : .calm),
                .init(id: "annual-used", title: "Used", value: formattedDays(balance.annualLeaveUsedDays), detail: "days this year", tone: .calm),
                .init(id: "sick-remaining", title: "Sick days", value: formattedDays(balance.sickPaidRemainingDays), detail: response.isPaidLeaveTracked ? "paid days left" : "not tracked", tone: response.isPaidLeaveTracked ? .active : .calm),
                .init(id: "requests", title: "Requests", value: "\(response.requests.count)", detail: "recent activity", tone: .warning),
            ],
            requests: response.requests.map {
                let start = dayLabel($0.startDate)
                let end = dayLabel($0.endDate)
                let dateLabel = start == end ? start : "\(start) → \(end)"
                return TimeOffRequestSnapshot(
                    id: $0.id,
                    title: $0.type.capitalized,
                    subtitle: dateLabel,
                    detail: "\(formattedDays($0.durationDays)) days • \($0.status.replacingOccurrences(of: "_", with: " ").capitalized)",
                    badge: $0.status.replacingOccurrences(of: "_", with: " ").capitalized
                )
            }
        )
    }

    static func clientBookings(
        upcoming: MobileScheduleResponse?,
        available: MobileScheduleResponse,
        catalog: MobileScheduleResponse? = nil
    ) -> ClientBookingsSnapshot {
        let upcomingCards = (upcoming?.items ?? []).map {
            let seatLabel = ($0.seatCount ?? 1) > 1 && ($0.seatNumber ?? 0) > 0
                ? " • Space \($0.seatNumber ?? 0) of \($0.seatCount ?? 1)"
                : ""
            return NativeBookingCard(
                id: $0.bookingId ?? $0.id,
                sessionId: $0.id,
                title: $0.classType.name,
                scheduleLabel: "\(bookingDayLabel($0.startTime)) • \(timeLabel($0.startTime))\(seatLabel)",
                teacherName: "\($0.teacher.firstName) \($0.teacher.lastName)",
                locationId: $0.location.id,
                locationName: $0.location.name,
                tone: .active,
                actionLabel: "Cancel",
                actionKind: .cancel,
                startsAt: parseISODate($0.startTime),
                endsAt: parseISODate($0.endTime),
                photoURL: classPhotoURL($0.classType.imageUrl)
            )
        }
        let availableCards = available.items.filter { $0.bookingId == nil || $0.bookingStatus == "CANCELLED" || $0.bookingStatus == "NO_SHOW" }.map {
            let hasCurrentCredit = ($0.availableCredits ?? 0) > 0
            let hasExactFutureMembershipCredit = !($0.futureMembershipPlanId ?? "").isEmpty
            let canPerformBookingAction =
                $0.canBook != false ||
                $0.canCheckoutOnWeb == true ||
                $0.canCheckoutInApp == true
            let isWaiting = $0.waitlist != nil && !canPerformBookingAction
            let useCredit =
                $0.classType.price > 0 &&
                $0.canBook == true &&
                (hasCurrentCredit || hasExactFutureMembershipCredit)

            return NativeBookingCard(
                id: $0.id,
                sessionId: $0.id,
                title: $0.classType.name,
                scheduleLabel: "\(bookingDayLabel($0.startTime)) • \(timeLabel($0.startTime))",
                teacherName: "\($0.teacher.firstName) \($0.teacher.lastName)",
                locationId: $0.location.id,
                locationName: $0.location.name,
                tone: .calm,
                actionLabel: isWaiting
                    ? "On waitlist"
                    : ($0.canJoinWaitlist == true
                        ? "Join waitlist"
                        : (useCredit
                            ? "Book with 1 credit"
                            : ($0.bookingActionLabel ?? (canPerformBookingAction ? "Book" : "Booking closed")))),
                bookingActionDescription: $0.bookingActionDescription,
                availableCredits: $0.availableCredits,
                useCredit: useCredit,
                futureMembershipPlanId: useCredit ? $0.futureMembershipPlanId : nil,
                requireProviderCheckout: !useCredit && $0.canCheckoutInApp == true,
                bookingOptions: $0.bookingOptions ?? [],
                actionKind: isWaiting ? nil : ($0.canJoinWaitlist == true ? .waitlist : (canPerformBookingAction ? .book : nil)),
                availabilityLabel: $0.availabilityLabel ?? "\(max(0, $0.capacity - $0.bookedCount)) spaces available",
                remainingSpots: $0.remainingSpots ?? max(0, $0.capacity - $0.bookedCount),
                startsAt: parseISODate($0.startTime),
                endsAt: parseISODate($0.endTime),
                isOnWaitlist: isWaiting,
                photoURL: classPhotoURL($0.classType.imageUrl)
            )
        }
        let availableOffers = (catalog?.bookingCatalog ?? available.bookingCatalog ?? []).map { entry in
            NativeBookingOffer(
                id: entry.id,
                option: entry.bookingOption,
                locationId: entry.location.id,
                locationName: entry.location.name,
                classTypeId: entry.classType.id,
                classTypeName: entry.classType.name,
                requiresProviderCheckout: entry.requiresProviderCheckout ?? false
            )
        }
        let creditSnapshot = available.creditSnapshot ?? upcoming?.creditSnapshot
        return ClientBookingsSnapshot(
            creditSummary: clientBookingCreditSummary(creditSnapshot),
            totalCredits: creditSnapshot?.totalUsableCredits ?? 0,
            locationScopedCredits: creditSnapshot?.locationScoped ?? false,
            creditBalances: (creditSnapshot?.locations ?? []).map {
                NativeCreditBalance(
                    locationId: $0.locationId,
                    locationName: $0.locationName,
                    credits: $0.usableCredits
                )
            },
            availableOffers: availableOffers,
            upcoming: Array(upcomingCards),
            bookNext: Array(availableCards),
            bookingSettings: available.bookingSettings
        )
    }

    static func clientPlans(from response: MobileClientPlansResponse) -> PlansSnapshot {
        let plans = response.plans.map { plan in
            let isActive = plan.status.lowercased() == "active"
            let hasBillingFailure = plan.failedBillingAt != nil || !(plan.billingFailureMessage ?? "").isEmpty
            let intervalCount = max(plan.billingIntervalCount ?? 1, 1)
            let intervalLabel = plan.billingInterval.map { interval in
                let normalized = interval.lowercased()
                return intervalCount == 1 ? normalized : "\(intervalCount) \(normalized)s"
            }
            let scheduleLabel: String
            if hasBillingFailure {
                scheduleLabel = "Payment needs attention"
            } else if !isActive {
                scheduleLabel = plan.status.replacingOccurrences(of: "_", with: " ").capitalized
            } else if plan.autoRenew, let intervalLabel {
                scheduleLabel = "Renews every \(intervalLabel)"
            } else if plan.autoRenew {
                scheduleLabel = "Auto-renew enabled"
            } else {
                scheduleLabel = "No automatic renewal"
            }

            let creditLabel: String
            if let remaining = plan.remainingCredits, let allowance = plan.currentIntervalCreditAllowance {
                creditLabel = "\(remaining) of \(allowance) credits remaining"
            } else if let remaining = plan.remainingCredits {
                creditLabel = "\(remaining) credit\(remaining == 1 ? "" : "s") remaining"
            } else if let allowance = plan.creditsPerInterval ?? plan.creditsPerRenewal {
                creditLabel = "\(allowance) credit\(allowance == 1 ? "" : "s") / cycle"
            } else {
                creditLabel = plan.classTypeName ?? plan.kind.capitalized
            }

            let dateLabel: String
            if let failedBillingAt = plan.failedBillingAt {
                dateLabel = "Payment issue \(dayLabel(failedBillingAt))"
            } else if let nextChargeAt = plan.nextChargeAt {
                dateLabel = "Next charge \(dayLabel(nextChargeAt))"
            } else if let currentIntervalEnd = plan.currentIntervalEnd {
                dateLabel = "Current period ends \(dayLabel(currentIntervalEnd))"
            } else if let locationName = plan.locationName, !locationName.isEmpty {
                dateLabel = locationName
            } else {
                dateLabel = "Updated \(dayLabel(plan.updatedAt))"
            }

            return NativeBookingCard(
                id: plan.id,
                title: plan.title,
                scheduleLabel: scheduleLabel,
                teacherName: creditLabel,
                locationName: dateLabel,
                tone: hasBillingFailure ? .warning : (isActive ? .active : .calm),
                actionLabel: isActive ? "Cancel" : plan.status.replacingOccurrences(of: "_", with: " ").capitalized,
                bookingActionDescription: hasBillingFailure ? plan.billingFailureMessage : plan.description,
                availableCredits: plan.remainingCredits,
                actionKind: isActive ? .cancel : nil,
                cancelConfirmationMessage: NativeCancellationCopy.planMessage(kind: plan.kind)
            )
        }
        let activePlans = response.plans.filter { $0.status.lowercased() == "active" }
        let activeCount = activePlans.count
        let knownRemainingCredits = activePlans.compactMap(\.remainingCredits)
        let billingIssueCount = activePlans.filter {
            $0.failedBillingAt != nil || !($0.billingFailureMessage ?? "").isEmpty
        }.count
        let statusSummary = billingIssueCount > 0
            ? "\(activeCount) active plan\(activeCount == 1 ? "" : "s") • \(billingIssueCount) payment issue\(billingIssueCount == 1 ? "" : "s")"
            : "\(activeCount) active plan\(activeCount == 1 ? "" : "s")"
        return PlansSnapshot(
            creditSummary: response.creditSnapshot.map(clientCreditSummary) ?? (knownRemainingCredits.isEmpty
                ? "0 credits available"
                : "\(knownRemainingCredits.reduce(0, +)) credits remaining across active plans"),
            statusSummary: statusSummary,
            plans: plans
        )
    }

    private static func clientCreditSummary(_ snapshot: MobileClientCreditSnapshot?) -> String {
        guard let snapshot else { return "Credit balance unavailable" }
        let total = snapshot.totalUsableCredits
        let totalLabel = "\(total) credit\(total == 1 ? "" : "s") available"
        guard snapshot.locationScoped, !snapshot.locations.isEmpty else { return totalLabel }

        let locationLabels = snapshot.locations.map { location in
            "\(location.locationName): \(location.usableCredits)"
        }
        return ([totalLabel] + locationLabels).joined(separator: " • ")
    }

    private static func clientBookingCreditSummary(_ snapshot: MobileClientCreditSnapshot?) -> String {
        guard let snapshot else { return "Credit balance unavailable" }
        if snapshot.locationScoped {
            return "Credits are specific to each studio location."
        }
        let total = snapshot.totalUsableCredits
        return "\(total) credit\(total == 1 ? "" : "s") available for any location."
    }

    static func clientVault(from response: MobileClientVaultResponse) -> VaultSnapshot {
        let featured = response.courses
            .filter { $0.progressPercent > 0 }
            .prefix(2)
            .map { course in
                NativeLibraryCard(
                    id: course.id,
                    category: course.category ?? "Vault",
                    title: course.title,
                    subtitle: course.subtitle ?? "\(course.moduleCount) modules",
                    progressLabel: course.progressPercent >= 100 ? "Completed" : "\(course.progressPercent)% complete"
                )
            }

        let library = response.courses.map { course in
            NativeLibraryCard(
                id: course.id,
                category: course.category ?? "Vault",
                title: course.title,
                subtitle: course.subtitle ?? "\(course.moduleCount) modules",
                progressLabel: course.progressPercent > 0 ? "\(course.progressPercent)% complete" : nil
            )
        }

        return VaultSnapshot(
            continueTitle: featured.first?.title ?? "Your library",
            continueSubtitle: response.stats.inProgressCourses > 0
                ? "\(response.stats.inProgressCourses) courses in progress"
                : "\(response.stats.totalCourses) courses ready",
            featured: Array(featured),
            library: library
        )
    }

    static func clientVaultDetail(from response: MobileClientVaultCourseDetailResponse) -> ClientVaultDetailSnapshot {
        let modules = response.modules.map { module in
            ClientVaultModuleSnapshot(
                id: module.id,
                title: module.title,
                subtitle: module.description ?? "\(module.lessonCount) lessons",
                lessons: module.lessons.map { lesson in
                    let details = [
                        lesson.contentType.capitalized,
                        lesson.videoDuration.map { "\($0 / 60)m" },
                        lesson.resources.isEmpty ? nil : "\(lesson.resources.count) resources",
                    ]
                        .compactMap { $0 }
                        .joined(separator: " • ")
                    return ClientVaultLessonSnapshot(
                        id: lesson.id,
                        title: lesson.title,
                        subtitle: details.isEmpty ? "Lesson" : details,
                        stateLabel: lesson.isCompleted ? "Completed" : (lesson.isPreview ? "Preview" : nil),
                        isCompleted: lesson.isCompleted,
                        description: lesson.description,
                        contentType: lesson.contentType,
                        videoDuration: lesson.videoDuration,
                        hasTextContent: lesson.hasTextContent,
                        hasPdf: lesson.hasPdf,
                        hasVideo: lesson.hasVideo,
                        pdfUrl: lesson.pdfUrl,
                        videoUrl: lesson.videoUrl,
                        resources: lesson.resources.map {
                            .init(id: $0.id, title: $0.title, type: $0.type, url: $0.url)
                        }
                    )
                }
            )
        }

        let continueLabel = response.continueLesson.map {
            "Continue with \($0.lessonTitle) in \($0.moduleTitle)"
        }

        let summary = response.course.subtitle ?? response.course.description ?? "\(response.stats.totalModules) modules • \(response.stats.totalLessons) lessons"
        let progressSummary: String
        if response.stats.progressPercent >= 100 {
            progressSummary = "Completed"
        } else if response.stats.progressPercent > 0 {
            progressSummary = "\(response.stats.progressPercent)% complete • \(response.stats.completedLessons)/\(response.stats.totalLessons) lessons"
        } else {
            progressSummary = "\(response.stats.totalLessons) lessons ready"
        }

        return ClientVaultDetailSnapshot(
            title: response.course.title,
            summary: summary,
            progressSummary: progressSummary,
            continueLabel: continueLabel,
            modules: modules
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

    static func clientDetail(from response: MobileClientDetailResponse) -> NativeEntityDetailSnapshot {
        let client = response.client
        let currency = response.studio.currency ?? "GBP"
        let metrics: [NativeMetricPanel] = [
            .init(id: "bookings", title: "Bookings", value: "\(client.stats.totalBookings)", detail: "Completed \(client.stats.completedBookings)", tone: .active),
            .init(id: "spent", title: "Spent", value: invoiceAmountLabel(amount: client.stats.totalSpent, currency: currency), detail: "Credits \(client.credits)", tone: .calm),
            .init(id: "cancelled", title: "Cancelled", value: "\(client.stats.cancelledBookings)", detail: "No-shows \(client.stats.noShowBookings)", tone: .warning),
        ]
        let items: [NativeProfileItem] = [
            .init(id: "email", label: "Email", value: client.email),
            .init(id: "phone", label: "Phone", value: client.phone ?? "No phone"),
            .init(id: "status", label: "Status", value: client.isActive ? "Active" : "Inactive"),
            .init(id: "joined", label: "Joined", value: dayLabel(client.createdAt)),
            .init(id: "last-booking", label: "Last booking", value: client.lastBookingAt.map(dayLabel) ?? "No bookings yet"),
        ]
        let rows = response.recentBookings.map { booking in
            NativeEntityListRow(
                id: booking.id,
                title: booking.classSession.classType.name,
                subtitle: "\(dayLabel(booking.classSession.startTime)) • \(timeLabel(booking.classSession.startTime)) • \(booking.classSession.location.name)",
                detail: "\(booking.classSession.teacher.firstName) \(booking.classSession.teacher.lastName) • \(invoiceAmountLabel(amount: booking.paidAmount, currency: currency))",
                badge: booking.status.capitalized
            )
        }
        return NativeEntityDetailSnapshot(
            title: "\(client.firstName) \(client.lastName)",
            summary: "Client profile, recent bookings, and account health.",
            metrics: metrics,
            items: items,
            sectionTitle: "Recent bookings",
            rows: rows
        )
    }

    static func teacherDetail(from response: MobileTeacherDetailResponse) -> NativeEntityDetailSnapshot {
        let teacher = response.teacher
        let currency = response.studio.currency ?? "GBP"
        let metrics: [NativeMetricPanel] = [
            .init(id: "sessions", title: "Sessions", value: "\(response.stats.totalSessions)", detail: "Upcoming \(response.stats.upcomingSessions)", tone: .active),
            .init(id: "fill", title: "Fill rate", value: percentageLabel(response.stats.fillRate), detail: "Completion \(percentageLabel(response.stats.completionRate))", tone: .calm),
            .init(id: "revenue", title: "Revenue", value: invoiceAmountLabel(amount: response.stats.totalRevenue, currency: currency), detail: "Avg/session \(invoiceAmountLabel(amount: response.stats.averageRevenuePerSession, currency: currency))", tone: .active),
        ]
        let specialties = teacher.specialties.isEmpty ? "No specialties set" : teacher.specialties.joined(separator: ", ")
        let payRate = teacher.payRate.map { "\($0.type.capitalized) • \(invoiceAmountLabel(amount: $0.rate, currency: $0.currency))" } ?? "No pay rate"
        let items: [NativeProfileItem] = [
            .init(id: "email", label: "Email", value: teacher.email),
            .init(id: "specialties", label: "Specialties", value: specialties),
            .init(id: "pay-rate", label: "Pay rate", value: payRate),
            .init(id: "status", label: "Status", value: teacher.isActive ? "Active" : "Inactive"),
        ]
        let rows = response.recentSessions.map { session in
            NativeEntityListRow(
                id: session.id,
                title: session.classType.name,
                subtitle: "\(dayLabel(session.startTime)) • \(timeLabel(session.startTime)) • \(session.location.name)",
                detail: "\(session.bookedCount)/\(session.capacity) booked",
                badge: nil
            )
        }
        return NativeEntityDetailSnapshot(
            title: "\(teacher.firstName) \(teacher.lastName)",
            summary: teacher.bio ?? "Teacher performance, pay, and recent sessions.",
            metrics: metrics,
            items: items,
            sectionTitle: "Recent sessions",
            rows: rows
        )
    }

    static func classTypeDetail(from response: MobileClassTypeDetailResponse) -> NativeEntityDetailSnapshot {
        let classType = response.classType
        let currency = response.studio.currency ?? "GBP"
        let metrics: [NativeMetricPanel] = [
            .init(id: "sessions", title: "Sessions", value: "\(response.stats.totalSessions)", detail: "Upcoming \(response.stats.upcomingSessions)", tone: .active),
            .init(id: "fill", title: "Fill rate", value: percentageLabel(response.stats.fillRate), detail: "Completion \(percentageLabel(response.stats.completionRate))", tone: .calm),
            .init(id: "revenue", title: "Revenue", value: invoiceAmountLabel(amount: response.stats.totalRevenue, currency: currency), detail: "Avg/session \(invoiceAmountLabel(amount: response.stats.averageRevenuePerSession, currency: currency))", tone: .active),
        ]
        let topLocations = response.topLocations.map { "\($0.location) (\($0.count))" }.joined(separator: ", ")
        let items: [NativeProfileItem] = [
            .init(id: "duration", label: "Duration", value: "\(classType.duration) min"),
            .init(id: "capacity", label: "Capacity", value: "\(classType.capacity)"),
            .init(id: "price", label: "Price", value: invoiceAmountLabel(amount: classType.price, currency: currency)),
            .init(id: "status", label: "Status", value: classType.isActive ? "Active" : "Inactive"),
            .init(id: "top-locations", label: "Top locations", value: topLocations.isEmpty ? "No sessions yet" : topLocations),
        ]
        let rows = response.recentSessions.map { session in
            NativeEntityListRow(
                id: session.id,
                title: "\(session.teacher.firstName) \(session.teacher.lastName)",
                subtitle: "\(dayLabel(session.startTime)) • \(timeLabel(session.startTime)) • \(session.location.name)",
                detail: "\(session.bookedCount)/\(session.capacity) booked",
                badge: nil
            )
        }
        return NativeEntityDetailSnapshot(
            title: classType.name,
            summary: classType.description ?? "Class settings, performance, and recent sessions.",
            metrics: metrics,
            items: items,
            sectionTitle: "Recent sessions",
            rows: rows
        )
    }

    static func locationDetail(from response: MobileLocationDetailResponse) -> NativeEntityDetailSnapshot {
        let location = response.location
        let currency = response.studio.currency ?? "GBP"
        let metrics: [NativeMetricPanel] = [
            .init(id: "sessions", title: "Sessions", value: "\(response.stats.totalSessions)", detail: "Upcoming \(response.stats.upcomingSessions)", tone: .active),
            .init(id: "fill", title: "Fill rate", value: percentageLabel(response.stats.fillRate), detail: "Completion \(percentageLabel(response.stats.completionRate))", tone: .calm),
            .init(id: "revenue", title: "Revenue", value: invoiceAmountLabel(amount: response.stats.totalRevenue, currency: currency), detail: "Avg/session \(invoiceAmountLabel(amount: response.stats.averageRevenuePerSession, currency: currency))", tone: .active),
        ]
        let address = [location.address, location.city, location.state, location.zipCode]
            .compactMap { $0?.nilIfEmpty }
            .joined(separator: ", ")
        let topClasses = response.topClassTypes.map { "\($0.classType) (\($0.count))" }.joined(separator: ", ")
        let items: [NativeProfileItem] = [
            .init(id: "address", label: "Address", value: address.isEmpty ? "No address set" : address),
            .init(id: "phone", label: "Phone", value: location.phone ?? "No phone"),
            .init(id: "status", label: "Status", value: location.isActive ? "Active" : "Inactive"),
            .init(id: "top-classes", label: "Top classes", value: topClasses.isEmpty ? "No sessions yet" : topClasses),
        ]
        let rows = response.recentSessions.map { session in
            NativeEntityListRow(
                id: session.id,
                title: session.classType.name,
                subtitle: "\(dayLabel(session.startTime)) • \(timeLabel(session.startTime)) • \(session.teacher.firstName) \(session.teacher.lastName)",
                detail: "\(session.bookedCount)/\(session.capacity) booked",
                badge: nil
            )
        }
        return NativeEntityDetailSnapshot(
            title: location.name,
            summary: "Location performance, classes, and recent sessions.",
            metrics: metrics,
            items: items,
            sectionTitle: "Recent sessions",
            rows: rows
        )
    }

    static func invoiceDetail(from response: MobileInvoiceDetailResponse) -> NativeEntityDetailSnapshot {
        let invoice = response.invoice
        let metrics: [NativeMetricPanel] = [
            .init(id: "total", title: "Total", value: invoiceAmountLabel(amount: invoice.total, currency: invoice.currency), detail: "Subtotal \(invoiceAmountLabel(amount: invoice.subtotal, currency: invoice.currency))", tone: .active),
            .init(id: "tax", title: "Tax", value: invoiceAmountLabel(amount: invoice.tax, currency: invoice.currency), detail: "Rate \(percentageLabel(invoice.taxRate))", tone: .calm),
            .init(id: "paid", title: "Paid", value: invoiceAmountLabel(amount: invoice.paidAmount ?? 0, currency: invoice.currency), detail: invoice.paidAt == nil ? "Awaiting payment" : "Paid \(dayLabel(invoice.paidAt!))", tone: invoice.paidAt == nil ? .warning : .active),
        ]
        let items: [NativeProfileItem] = [
            .init(id: "teacher", label: "Teacher", value: "\(invoice.teacher.firstName) \(invoice.teacher.lastName)"),
            .init(id: "status", label: "Status", value: invoice.status.capitalized),
            .init(id: "period", label: "Period", value: "\(dayLabel(invoice.periodStart)) → \(dayLabel(invoice.periodEnd))"),
            .init(id: "sent", label: "Sent", value: invoice.sentAt.map(dayLabel) ?? "Not sent"),
            .init(id: "method", label: "Payment method", value: invoice.paymentMethod ?? "Not set"),
            .init(id: "reference", label: "Reference", value: invoice.paymentReference ?? "No reference"),
        ]
        let rows = invoice.lineItems.map { item in
            NativeEntityListRow(
                id: item.id,
                title: item.description ?? "Line item",
                subtitle: "Qty \(item.quantity ?? 0) • Rate \(invoiceAmountLabel(amount: item.rate ?? 0, currency: invoice.currency))",
                detail: invoiceAmountLabel(amount: item.amount ?? 0, currency: invoice.currency),
                badge: item.classId == nil ? nil : "Class"
            )
        }
        return NativeEntityDetailSnapshot(
            title: invoice.invoiceNumber,
            summary: invoice.notes ?? "Teacher invoice, payment status, and line items.",
            metrics: metrics,
            items: items,
            sectionTitle: "Line items",
            rows: rows
        )
    }

    static func storeProductDetail(from response: MobileStoreProductDetailResponse) -> NativeEntityDetailSnapshot {
        let product = response.product
        let metrics: [NativeMetricPanel] = [
            .init(id: "price", title: "Price", value: invoiceAmountLabel(amount: product.price, currency: "USD"), detail: product.compareAtPrice.map { "Compare \(invoiceAmountLabel(amount: $0, currency: "USD"))" } ?? "Live price", tone: .active),
            .init(id: "sold", title: "Units sold", value: "\(response.stats.unitsSold)", detail: "\(response.stats.pendingFulfillmentUnits) pending", tone: .calm),
            .init(id: "gross", title: "Gross sales", value: invoiceAmountLabel(amount: response.stats.grossSales, currency: "USD"), detail: "\(product.variants.count) variants", tone: .active),
        ]
        let items: [NativeProfileItem] = [
            .init(id: "category", label: "Category", value: product.catalog.category.capitalized),
            .init(id: "status", label: "Status", value: product.isActive ? "Active" : "Inactive"),
            .init(id: "stock", label: "Stock", value: product.catalog.inStock ? "In stock" : "Out of stock"),
            .init(id: "logo", label: "Custom logo", value: product.hasCustomLogo ? (product.logoPlacement ?? "Enabled") : "Not applied"),
            .init(id: "lead-time", label: "Lead time", value: product.catalog.leadTimeDays.map { "\($0) days" } ?? "Standard"),
        ]
        let rows = response.recentOrders.map { item in
            NativeEntityListRow(
                id: item.id,
                title: item.order.orderNumber,
                subtitle: "\(item.order.customerName) • \(relativeTime(item.order.createdAt))",
                detail: "\(item.quantity)x • \(invoiceAmountLabel(amount: item.totalPrice, currency: "USD"))",
                badge: item.order.status.capitalized
            )
        }
        return NativeEntityDetailSnapshot(
            title: product.customTitle ?? product.catalog.name,
            summary: product.customDescription ?? product.catalog.shortDescription ?? "Store product, order flow, and fulfillment status.",
            metrics: metrics,
            items: items,
            sectionTitle: "Recent orders",
            rows: rows
        )
    }

    static func vaultCourseDetail(from response: MobileVaultCourseDetailResponse) -> NativeEntityDetailSnapshot {
        let course = response.course
        let currency = course.currency ?? response.studio.currency ?? "GBP"
        let metrics: [NativeMetricPanel] = [
            .init(id: "enrollments", title: "Enrollments", value: "\(response.stats.totalEnrollments)", detail: "\(response.stats.activeEnrollments) active", tone: .active),
            .init(id: "completion", title: "Completion", value: percentageLabel(response.stats.completionRate), detail: "Avg progress \(percentageLabel(response.stats.averageProgress))", tone: .calm),
            .init(id: "content", title: "Content", value: "\(response.stats.totalModules) modules", detail: "\(response.stats.totalLessons) lessons", tone: .active),
        ]
        let pricing: String
        switch course.pricingType {
        case "FREE":
            pricing = "Free"
        case "SUBSCRIPTION":
            if let subscriptionPrice = course.subscriptionPrice {
                pricing = "\(invoiceAmountLabel(amount: subscriptionPrice, currency: currency)) / \(course.subscriptionInterval?.lowercased() ?? "cycle")"
            } else {
                pricing = "Subscription"
            }
        default:
            pricing = course.price.map { invoiceAmountLabel(amount: $0, currency: currency) } ?? course.pricingType.capitalized
        }
        let items: [NativeProfileItem] = [
            .init(id: "creator", label: "Creator", value: course.creator.map { "\($0.firstName) \($0.lastName)" } ?? "Studio team"),
            .init(id: "audience", label: "Audience", value: course.audience.capitalized),
            .init(id: "pricing", label: "Pricing", value: pricing),
            .init(id: "access", label: "Access", value: course.accessType.replacingOccurrences(of: "_", with: " ").capitalized),
            .init(id: "status", label: "Status", value: course.isPublished ? "Published" : "Draft"),
            .init(id: "featured", label: "Featured", value: course.isFeatured ? "Featured" : "Standard"),
        ]
        let rows = response.recentEnrollments.map { enrollment in
            let participantName = "\(enrollment.participant.firstName) \(enrollment.participant.lastName)"
            let progress = enrollment.progressPercent.map(percentageLabel) ?? "0%"
            return NativeEntityListRow(
                id: enrollment.id,
                title: participantName,
                subtitle: "\(enrollment.participant.type.capitalized) • \(relativeTime(enrollment.enrolledAt))",
                detail: "\(progress) progress • \(enrollment.lessonsCompleted ?? 0) lessons",
                badge: enrollment.status.capitalized
            )
        }
        return NativeEntityDetailSnapshot(
            title: course.title,
            summary: course.subtitle ?? course.description ?? "Vault course performance and recent enrollments.",
            metrics: metrics,
            items: items,
            sectionTitle: "Recent enrollments",
            rows: rows
        )
    }

    static func campaignDetail(from response: MobileMarketingCampaignDetailResponse) -> NativeEntityDetailSnapshot {
        let campaign = response.campaign
        let metrics: [NativeMetricPanel] = [
            .init(id: "sent", title: "Sent", value: "\(campaign.sentCount)", detail: "\(campaign.totalRecipients) recipients", tone: .active),
            .init(id: "opened", title: "Open rate", value: percentageLabel(response.stats.openRate), detail: "\(campaign.openedCount) opens", tone: .calm),
            .init(id: "clicked", title: "Click rate", value: percentageLabel(response.stats.clickRate), detail: "\(campaign.clickedCount) clicks", tone: .active),
        ]
        let items: [NativeProfileItem] = [
            .init(id: "channel", label: "Channel", value: campaign.channel.capitalized),
            .init(id: "status", label: "Status", value: campaign.status.capitalized),
            .init(id: "segment", label: "Segment", value: campaign.segment?.name ?? (campaign.targetAll ? "All clients" : "Custom audience")),
            .init(id: "location", label: "Location", value: campaign.location?.name ?? "All locations"),
            .init(id: "template", label: "Template", value: campaign.template?.name ?? "Custom"),
        ]
        let rows = response.recentMessages.map { message in
            NativeEntityListRow(
                id: message.id,
                title: message.toName ?? message.toAddress,
                subtitle: "\(message.channel.capitalized) • \(relativeTime(message.createdAt))",
                detail: message.failedReason ?? message.status.capitalized,
                badge: message.status.capitalized
            )
        }
        return NativeEntityDetailSnapshot(
            title: campaign.name,
            summary: campaign.subject ?? campaign.body ?? "Campaign performance, audience, and recent deliveries.",
            metrics: metrics,
            items: items,
            sectionTitle: "Recent deliveries",
            rows: rows
        )
    }

    static func automationDetail(from response: MobileMarketingAutomationDetailResponse) -> NativeEntityDetailSnapshot {
        let automation = response.automation
        let metrics: [NativeMetricPanel] = [
            .init(id: "sent", title: "Sent", value: "\(automation.totalSent)", detail: "\(response.steps.count) steps", tone: .active),
            .init(id: "opened", title: "Open rate", value: percentageLabel(response.stats.openRate), detail: "\(automation.totalOpened) opens", tone: .calm),
            .init(id: "clicked", title: "Click rate", value: percentageLabel(response.stats.clickRate), detail: "\(automation.totalClicked) clicks", tone: .active),
        ]
        let triggerParts = [
            automation.trigger.replacingOccurrences(of: "_", with: " ").capitalized,
            automation.triggerDelay.map { "Delay \($0)m" },
            automation.reminderHours.map { "Reminder \($0)h" }
        ].compactMap { $0 }
        let items: [NativeProfileItem] = [
            .init(id: "channel", label: "Channel", value: automation.channel.capitalized),
            .init(id: "status", label: "Status", value: automation.status.capitalized),
            .init(id: "trigger", label: "Trigger", value: triggerParts.joined(separator: " • ")),
            .init(id: "location", label: "Location", value: automation.location?.name ?? "All locations"),
            .init(id: "template", label: "Template", value: automation.template?.name ?? "Custom"),
            .init(id: "stop", label: "Stop on booking", value: automation.stopOnBooking ? "Enabled" : "Disabled"),
        ]
        let rows = response.steps.map { step in
            NativeEntityListRow(
                id: step.id,
                title: "Step \(step.stepOrder)",
                subtitle: "\(step.channel.capitalized) • Delay \(step.delayMinutes)m",
                detail: step.subject ?? step.body ?? "Automation step",
                badge: step.stepId
            )
        }
        return NativeEntityDetailSnapshot(
            title: automation.name,
            summary: automation.subject ?? automation.body ?? "Automation triggers, steps, and recent delivery health.",
            metrics: metrics,
            items: items,
            sectionTitle: "Steps",
            rows: rows
        )
    }

    static func leaderboardDetail(from response: MobileLeaderboardDetailResponse) -> NativeEntityDetailSnapshot {
        let board = response.leaderboard
        let activePeriod = response.activePeriod
        let metricUnitSuffix = board.metricUnit.map { " \($0)" } ?? ""
        let topScore = response.stats.activeTopScore.map { "\($0)\(metricUnitSuffix)" } ?? "No score"
        let metrics: [NativeMetricPanel] = [
            .init(id: "top", title: "Top score", value: topScore, detail: activePeriod?.name ?? board.timeframe.capitalized, tone: .active),
            .init(id: "average", title: "Average", value: response.stats.activeAverageScore.map { "\($0)\(metricUnitSuffix)" } ?? "No score", detail: "\(activePeriod?.totalEntries ?? 0) participants", tone: .calm),
            .init(id: "my-rank", title: "My rank", value: response.stats.myRank.map { "#\($0)" } ?? "—", detail: response.stats.myScore.map { "\($0)\(metricUnitSuffix)" } ?? "No entry yet", tone: .active),
        ]
        let items: [NativeProfileItem] = [
            .init(id: "category", label: "Category", value: board.category.capitalized),
            .init(id: "participants", label: "Participants", value: board.participantType.capitalized),
            .init(id: "timeframe", label: "Timeframe", value: board.timeframe.capitalized),
            .init(id: "metric", label: "Metric", value: board.metricName),
            .init(id: "minimum", label: "Minimum entries", value: "\(board.minimumEntries)"),
        ]
        let rows = (activePeriod?.entries ?? []).map { entry in
            NativeEntityListRow(
                id: entry.id,
                title: entry.participant?.name ?? "Participant",
                subtitle: entry.participant?.subtitle ?? "Leaderboard entry",
                detail: "\(entry.score)\(metricUnitSuffix) • \(relativeTime(entry.lastUpdated))",
                badge: entry.rank.map { "#\($0)" }
            )
        }
        return NativeEntityDetailSnapshot(
            title: board.name,
            summary: board.description ?? "Current standings, prizes, and active period performance.",
            metrics: metrics,
            items: items,
            sectionTitle: "Standings",
            rows: rows
        )
    }

    private static func mapScheduleBlock(_ item: MobileScheduleItem) -> NativeScheduleBlock {
        let booked = item.bookedCount
        let capacity = max(item.capacity, 1)
        let scheduleStatus = scheduleStatus(startISO: item.startTime, endISO: item.endTime, booked: booked, capacity: capacity)
        return NativeScheduleBlock(
            id: item.id,
            title: item.classType.name,
            subtitle: "\(item.teacher.firstName) \(item.teacher.lastName)",
            startTimeLabel: timeLabel(item.startTime),
            endTimeLabel: timeLabel(item.endTime),
            locationName: item.location.name,
            statusLabel: scheduleStatus.label,
            statusTone: scheduleStatus.tone,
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

    private static func formatMetricValue(_ metric: MobileReportMetric, currency: String?) -> String {
        switch metric.format {
        case "currency":
            let formatter = NumberFormatter()
            formatter.numberStyle = .currency
            formatter.currencyCode = (currency?.isEmpty == false ? currency! : "GBP").uppercased()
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

    static func timeLabel(_ iso: String) -> String {
        guard let date = parseISODate(iso) else { return iso }
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    static func dayLabel(_ iso: String) -> String {
        guard let date = parseISODate(iso) else { return iso }
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInTomorrow(date) { return "Tomorrow" }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE"
        return formatter.string(from: date)
    }

    /// Day label for a member's booking, with the date so repeat weekly classes are told apart:
    /// "Today", "Tomorrow", or "Tue 5 Nov" (ordered for the device's language).
    static func bookingDayLabel(_ iso: String, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String {
        guard let date = parseISODate(iso) else { return iso }
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) {
            return "Tomorrow"
        }
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = locale
        formatter.setLocalizedDateFormatFromTemplate("EEEdMMM")
        return formatter.string(from: date)
    }

    static func relativeTime(_ iso: String?) -> String {
        guard let iso, let date = parseISODate(iso) else { return "Now" }
        let interval = max(Int(Date().timeIntervalSince(date)), 0)
        if interval < 3600 { return "\(max(interval / 60, 1))m" }
        if interval < 86_400 { return "\(interval / 3600)h" }
        return "\(interval / 86_400)d"
    }

    private static func scheduleStatus(startISO: String, endISO: String, booked: Int, capacity: Int) -> (label: String, tone: NativeStatusTone) {
        guard
            let startDate = parseISODate(startISO),
            let endDate = parseISODate(endISO)
        else {
            return (booked >= capacity ? "Full" : "Today", booked >= capacity ? .warning : .calm)
        }

        let now = Date()
        let calendar = Calendar.current

        if startDate <= now && now < endDate {
            return ("Live now", .active)
        }

        if now < startDate {
            if booked >= capacity {
                return ("Full", .warning)
            }
            if calendar.isDateInToday(startDate) {
                return ("Next", .warning)
            }
            if calendar.isDateInTomorrow(startDate) {
                return ("Tomorrow", .calm)
            }
            return (dayLabel(startISO), .calm)
        }

        return ("Done", .calm)
    }

    /// A class photo address that is safe to load: https only.
    static func classPhotoURL(_ raw: String?) -> URL? {
        guard let raw, let url = URL(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)), url.scheme?.lowercased() == "https" else { return nil }
        return url
    }

    static func parseISODate(_ iso: String) -> Date? {
        let fractionalFormatter = ISO8601DateFormatter()
        fractionalFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractionalFormatter.date(from: iso) {
            return date
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: iso)
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}

private extension NativeLiveMapper {
    static func workspaceClients(from response: MobileClientsResponse, search: String = "") -> NativeEntityListSnapshot {
        let rows = response.clients.map {
            NativeEntityListRow(
                id: $0.id,
                title: "\($0.firstName) \($0.lastName)",
                subtitle: $0.email,
                detail: $0.totalBookings == 0 ? "No bookings yet" : "\($0.totalBookings) bookings",
                badge: $0.isActive ? "Active" : "Inactive"
            )
        }
        let isSearching = !search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let summary: String
        if isSearching {
            summary = rows.isEmpty ? "No one matches that search." : "Matching name, email or phone."
        } else if rows.count >= 250 {
            summary = "Your newest clients. Search to find anyone else."
        } else {
            summary = "Profiles, notes, credits, and recent activity."
        }
        return NativeEntityListSnapshot(title: "Clients", summary: summary, rows: rows)
    }

    static func workspaceTeachers(from response: MobileTeachersResponse) -> NativeEntityListSnapshot {
        let rows = response.teachers.prefix(40).map {
            NativeEntityListRow(
                id: $0.id,
                title: "\($0.firstName) \($0.lastName)",
                subtitle: $0.email,
                detail: "\($0.upcomingSessions) upcoming • \($0.totalSessions) total",
                badge: $0.isActive ? "Active" : "Inactive"
            )
        }
        return NativeEntityListSnapshot(title: "Teachers", summary: "Team, reports, pay, and teaching load.", rows: Array(rows))
    }

    static func workspaceClassTypes(from response: MobileClassTypesResponse) -> NativeEntityListSnapshot {
        let rows = response.classTypes.prefix(40).map {
            NativeEntityListRow(
                id: $0.id,
                title: $0.name,
                subtitle: $0.description ?? "\($0.duration) min • capacity \($0.capacity)",
                detail: "\($0.upcomingSessions) upcoming • \($0.totalSessions) total",
                badge: $0.isActive ? "Active" : "Inactive"
            )
        }
        return NativeEntityListSnapshot(title: "Classes", summary: "Class types, settings, pricing, and upcoming sessions.", rows: Array(rows))
    }

    static func workspaceLocations(from response: MobileLocationsResponse) -> NativeEntityListSnapshot {
        let rows = response.locations.prefix(40).map {
            NativeEntityListRow(
                id: $0.id,
                title: $0.name,
                subtitle: "\($0.address), \($0.city)",
                detail: "\($0.upcomingSessions) upcoming • \($0.totalSessions) total",
                badge: $0.isActive ? "Active" : "Inactive"
            )
        }
        return NativeEntityListSnapshot(title: "Locations", summary: "Studios, rooms, and where classes are running.", rows: Array(rows))
    }

    static func workspaceMarketing(from response: MobileMarketingResponse) -> NativeEntityListSnapshot {
        let campaignRows = response.campaigns.prefix(10).map {
            NativeEntityListRow(
                id: "campaign-\($0.id)",
                title: $0.name,
                subtitle: "\($0.channel.capitalized) campaign",
                detail: "\($0.sentCount)/\($0.totalRecipients) sent • \($0.clickedCount) clicks",
                badge: $0.status.capitalized
            )
        }
        let automationRows = response.automations.prefix(10).map {
            let triggerLabel = $0.trigger.replacingOccurrences(of: "_", with: " ").capitalized
            return NativeEntityListRow(
                id: "automation-\($0.id)",
                title: $0.name,
                subtitle: "\($0.channel.capitalized) • \(triggerLabel)",
                detail: "\($0.stepCount) steps • \($0.totalSent) sent",
                badge: $0.status.capitalized
            )
        }
        return NativeEntityListSnapshot(
            title: "Marketing",
            summary: "Campaigns \(response.stats.campaignsTotal) • Automations \(response.stats.automationsTotal)",
            rows: Array((campaignRows + automationRows).prefix(20))
        )
    }

    static func workspaceLeaderboards(from response: MobileLeaderboardSummaryResponse) -> NativeEntityListSnapshot {
        let rows = response.leaderboards.prefix(20).map { leaderboard in
            let myRank = response.myRanks[leaderboard.id] ?? nil
            let periodLabel = leaderboard.currentPeriod?.name ?? leaderboard.timeframe.capitalized
            let detail: String
            if let myRank {
                detail = "\(periodLabel) • Rank #\(myRank.rank)"
            } else if let currentPeriod = leaderboard.currentPeriod {
                detail = "\(periodLabel) • \(currentPeriod.totalEntries) entries"
            } else {
                detail = periodLabel
            }

            return NativeEntityListRow(
                id: leaderboard.id,
                title: leaderboard.name,
                subtitle: leaderboard.metricName,
                detail: detail,
                badge: leaderboard.category.capitalized
            )
        }
        return NativeEntityListSnapshot(
            title: "Leaderboards",
            summary: "\(response.participantType.capitalized) competitions and rankings.",
            rows: Array(rows)
        )
    }

    static func workspaceStore(from response: MobileStoreOverviewResponse) -> NativeEntityListSnapshot {
        let productRows = response.store.products.prefix(16).map { product in
            NativeEntityListRow(
                id: product.id,
                title: product.customTitle ?? product.product.name,
                subtitle: product.product.category.capitalized,
                detail: invoiceAmountLabel(amount: product.price, currency: "USD"),
                badge: product.isActive ? "Active" : "Inactive"
            )
        }
        return NativeEntityListSnapshot(
            title: response.store.storeName,
            summary: "Products \(response.stats.totalProducts) • Pending orders \(response.stats.pendingOrders)",
            rows: Array(productRows)
        )
    }

    static func workspaceInbox(from response: MobileInboxResponse) -> NativeEntityListSnapshot {
        let rows = (response.conversations ?? []).prefix(20).map { thread in
            NativeEntityListRow(
                id: thread.id,
                title: thread.clientName,
                subtitle: thread.lastMessage?.body ?? thread.clientEmail,
                detail: "\(thread.messageCount) messages • \(thread.unreadCount) unread",
                badge: thread.unreadCount > 0 ? "\(thread.unreadCount)" : nil
            )
        }
        return NativeEntityListSnapshot(
            title: "Inbox",
            summary: "Recent client conversations and unread threads.",
            rows: Array(rows)
        )
    }
}

private extension NativeLiveMapper {
    static func invoiceAmountLabel(amount: Double, currency: String) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = currency
        formatter.maximumFractionDigits = amount.rounded() == amount ? 0 : 2
        return formatter.string(from: NSNumber(value: amount)) ?? "\(amount) \(currency)"
    }

    static func teacherVault(from response: MobileVaultCatalogResponse) -> VaultSnapshot {
        let featured = response.courses.filter { $0.isFeatured }.prefix(4).map {
            NativeLibraryCard(id: $0.id, category: $0.category ?? $0.audience, title: $0.title, subtitle: $0.subtitle ?? $0.description ?? "Vault course", progressLabel: $0.isPublished ? "Published" : "Draft")
        }
        let library = response.courses.prefix(16).map {
            NativeLibraryCard(id: $0.id, category: $0.category ?? $0.audience, title: $0.title, subtitle: $0.subtitle ?? $0.description ?? "Vault course", progressLabel: "\($0.moduleCount) modules")
        }
        return VaultSnapshot(
            continueTitle: "Vault library",
            continueSubtitle: "Teaching content, subscriptions, and featured courses.",
            featured: Array(featured),
            library: Array(library)
        )
    }

    private static func timeOffRequest(from request: MobileTimeOffRequest) -> TimeOffRequestSnapshot {
        let dateLabel: String
        let start = dayLabel(request.startDate)
        let end = dayLabel(request.endDate)
        if start == end {
            dateLabel = start
        } else {
            dateLabel = "\(start) → \(end)"
        }

        return TimeOffRequestSnapshot(
            id: request.id,
            title: request.teacherName.isEmpty ? request.type.capitalized : request.teacherName,
            subtitle: request.teacherName.isEmpty ? dateLabel : "\(request.type.capitalized) • \(dateLabel)",
            detail: "\(formattedDays(request.durationDays)) days • \(request.status.replacingOccurrences(of: "_", with: " ").capitalized)",
            badge: request.status.replacingOccurrences(of: "_", with: " ").capitalized
        )
    }

    private static func formattedDays(_ value: Double) -> String {
        if value.rounded() == value {
            return String(Int(value))
        }
        return String(format: "%.1f", value)
    }

    static func teacherInvoices(from response: MobileInvoicesResponse) -> NativeEntityListSnapshot {
        let rows = response.invoices.prefix(30).map { invoice in
            NativeEntityListRow(
                id: invoice.id,
                title: invoice.invoiceNumber,
                subtitle: invoice.paidAmount == nil ? invoiceAmountLabel(amount: invoice.total, currency: invoice.currency) : "Paid \(invoiceAmountLabel(amount: invoice.paidAmount ?? invoice.total, currency: invoice.currency))",
                detail: "\(invoice.status.capitalized) • \(relativeTime(invoice.createdAt))",
                badge: invoice.status.capitalized
            )
        }
        return NativeEntityListSnapshot(title: "Invoices", summary: "Pending: \(response.stats.pending) • Paid: \(response.stats.paid)", rows: Array(rows))
    }

    static func ownerInvoices(from response: MobileInvoicesResponse) -> NativeEntityListSnapshot {
        let rows = response.invoices.prefix(30).map { invoice in
            let teacherName = [invoice.teacher?.firstName, invoice.teacher?.lastName]
                .compactMap { $0 }
                .joined(separator: " ")
            return NativeEntityListRow(
                id: invoice.id,
                title: invoice.invoiceNumber,
                subtitle: teacherName.isEmpty ? invoiceAmountLabel(amount: invoice.total, currency: invoice.currency) : "\(teacherName) • \(invoiceAmountLabel(amount: invoice.total, currency: invoice.currency))",
                detail: "\(invoice.status.capitalized) • \(relativeTime(invoice.createdAt))",
                badge: invoice.status.capitalized
            )
        }
        return NativeEntityListSnapshot(title: "Invoices", summary: "Pending: \(response.stats.pending) • Paid: \(response.stats.paid)", rows: Array(rows))
    }

    static func ownerVault(from response: MobileVaultCatalogResponse) -> NativeEntityListSnapshot {
        let rows = response.courses.prefix(24).map { course in
            NativeEntityListRow(
                id: course.id,
                title: course.title,
                subtitle: course.category ?? course.audience,
                detail: "\(course.moduleCount) modules • \(course.enrollmentCount) enrollments",
                badge: course.isPublished ? "Published" : "Draft"
            )
        }
        return NativeEntityListSnapshot(
            title: "Vault",
            summary: "Courses \(response.stats.totalCourses) • Enrollments \(response.stats.totalEnrollments)",
            rows: Array(rows)
        )
    }

    static func percentageLabel(_ value: Double) -> String {
        let rounded = (value * 10).rounded() / 10
        if rounded.rounded() == rounded {
            return "\(Int(rounded))%"
        }
        return "\(rounded)%"
    }
}

@MainActor
final class WorkspaceEntityListStore: ObservableObject {
    @Published public private(set) var snapshot: NativeEntityListSnapshot?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    private var latestRequest = 0

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let moduleId: String

    public init(baseURL: URL, token: String, moduleId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.moduleId = moduleId
        self.client = client
    }

    public func load(search: String = "") async {
        latestRequest += 1
        let request = latestRequest
        isLoading = true
        defer {
            if request == latestRequest { isLoading = false }
        }
        do {
            switch moduleId {
            case "clients":
                let response = try await client.fetchClients(baseURL: baseURL, bearerToken: token, search: search)
                // A slower answer for an older search must not replace the newest results.
                guard request == latestRequest else { return }
                snapshot = NativeLiveMapper.workspaceClients(from: response, search: search)
            case "teachers":
                let response = try await client.fetchTeachers(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.workspaceTeachers(from: response)
            case "classes":
                let response = try await client.fetchClassTypes(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.workspaceClassTypes(from: response)
            case "locations":
                let response = try await client.fetchLocations(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.workspaceLocations(from: response)
            case "marketing":
                let response = try await client.fetchMarketing(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.workspaceMarketing(from: response)
            case "leaderboards", "client-leaderboards":
                let response = try await client.fetchLeaderboards(baseURL: baseURL, bearerToken: token, type: nil)
                snapshot = NativeLiveMapper.workspaceLeaderboards(from: response)
            case "store", "client-store":
                let response = try await client.fetchStore(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.workspaceStore(from: response)
            case "invoices":
                let response = try await client.fetchInvoices(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.ownerInvoices(from: response)
            case "vault":
                let response = try await client.fetchVaultCatalog(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.ownerVault(from: response)
            case "teacher-inbox":
                let response = try await client.fetchInbox(baseURL: baseURL, bearerToken: token)
                snapshot = NativeLiveMapper.workspaceInbox(from: response)
            default:
                snapshot = nil
            }
            errorMessage = nil
        } catch {
            guard request == latestRequest, !nativeRequestWasCancelled(error) else { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}


@MainActor
final class TeacherVaultStore: ObservableObject {
    @Published private(set) var snapshot: VaultSnapshot?
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchVaultCatalog(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.teacherVault(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

@MainActor
final class TeacherInvoicesStore: ObservableObject {
    @Published private(set) var snapshot: NativeEntityListSnapshot?
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?

    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchInvoices(baseURL: baseURL, bearerToken: token)
            snapshot = NativeLiveMapper.teacherInvoices(from: response)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}
