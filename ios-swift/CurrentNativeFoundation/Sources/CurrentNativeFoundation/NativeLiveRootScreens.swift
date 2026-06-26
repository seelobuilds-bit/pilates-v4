#if canImport(SwiftUI)
import SwiftUI
#if os(iOS)
import UIKit
#endif
#if canImport(StripePaymentSheet)
import StripePaymentSheet
#endif

public struct NativeAuthenticatedContext: Sendable {
    public let baseURL: URL
    public let token: String

    public init(baseURL: URL, token: String) {
        self.baseURL = baseURL
        self.token = token
    }
}

#if os(iOS) && canImport(StripePaymentSheet)
struct NativeStripePaymentSheetView: UIViewControllerRepresentable {
    let payload: MobileBookingPaymentSheet
    let onCompletion: (PaymentSheetResult) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(payload: payload, onCompletion: onCompletion)
    }

    func makeUIViewController(context: Context) -> UIViewController {
        let viewController = UIViewController()
        DispatchQueue.main.async {
            context.coordinator.present(from: viewController)
        }
        return viewController
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}

    final class Coordinator {
        private var didPresent = false
        private let paymentSheet: PaymentSheet
        private let onCompletion: (PaymentSheetResult) -> Void

        init(payload: MobileBookingPaymentSheet, onCompletion: @escaping (PaymentSheetResult) -> Void) {
            STPAPIClient.shared.publishableKey = payload.publishableKey
            STPAPIClient.shared.stripeAccount = payload.connectedAccountId
            var configuration = PaymentSheet.Configuration()
            configuration.merchantDisplayName = payload.merchantDisplayName
            configuration.customer = .init(id: payload.customerId, ephemeralKeySecret: payload.customerEphemeralKeySecret)
            configuration.allowsDelayedPaymentMethods = false
            configuration.returnURL = "reformedpilates://stripe-redirect"
            paymentSheet = PaymentSheet(
                paymentIntentClientSecret: payload.paymentIntentClientSecret,
                configuration: configuration
            )
            self.onCompletion = onCompletion
        }

        func present(from viewController: UIViewController) {
            guard !didPresent else { return }
            didPresent = true
            paymentSheet.present(from: viewController, completion: onCompletion)
        }
    }
}
#endif

struct OwnerScheduleLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerScheduleStore
    @State private var selectedSession: NativeScheduleBlock?
    @State private var selectedDate = Date()

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(date: selectedDate)
            }) {
                VStack(spacing: 0) {
                    NativeDayNavigator(
                        selectedDate: $selectedDate,
                        theme: theme,
                        typography: typography,
                        onSelectDate: { date in
                            await store.load(date: date)
                        }
                    )

                    OwnerScheduleRootScreen(
                        snapshot: store.snapshot ?? NativePreviewDataFactory.ownerSchedule(),
                        theme: theme,
                        typography: typography,
                        onOpenSession: { selectedSession = $0 }
                    )
                    .navigationDestination(item: $selectedSession) { block in
                        ScheduleDetailLiveScreen(
                            context: context,
                            role: .owner,
                            sessionId: block.id,
                            titleFallback: block.title,
                            theme: theme,
                            typography: typography
                        )
                    }
                }
            }
        }
        .task { if store.snapshot == nil { await store.load(date: selectedDate) } }
    }
}

struct TeacherScheduleLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherScheduleStore
    @State private var selectedSession: NativeScheduleBlock?
    @State private var selectedDate = Date()

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(date: selectedDate)
            }) {
                VStack(spacing: 0) {
                    NativeDayNavigator(
                        selectedDate: $selectedDate,
                        theme: theme,
                        typography: typography,
                        onSelectDate: { date in
                            await store.load(date: date)
                        }
                    )

                    TeacherScheduleRootScreen(
                        snapshot: store.snapshot ?? NativePreviewDataFactory.teacherSchedule(),
                        theme: theme,
                        typography: typography,
                        onOpenSession: { selectedSession = $0 }
                    )
                    .navigationDestination(item: $selectedSession) { block in
                        ScheduleDetailLiveScreen(
                            context: context,
                            role: .teacher,
                            sessionId: block.id,
                            titleFallback: block.title,
                            theme: theme,
                            typography: typography
                        )
                    }
                }
            }
        }
        .task { if store.snapshot == nil { await store.load(date: selectedDate) } }
    }
}

struct ScheduleDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let sessionId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ScheduleDetailStore

    init(context: NativeAuthenticatedContext, role: AppRole, sessionId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.role = role
        self.sessionId = sessionId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ScheduleDetailStore(baseURL: context.baseURL, token: context.token, sessionId: sessionId))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if let response = store.response {
                        let session = response.session
                        NativeHeroCard(
                            eyebrow: role == .teacher ? "Teaching" : "Class details",
                            title: session.classType.name,
                            summary: "\(NativeLiveMapper.dayLabel(session.startTime)) • \(NativeLiveMapper.timeLabel(session.startTime))-\(NativeLiveMapper.timeLabel(session.endTime))",
                            theme: theme,
                            typography: typography,
                            trailingDetail: session.location.name
                        )

                        NativeSection(title: "Overview", theme: theme) {
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                NativeMetricPanelCard(metric: .init(id: "booked", title: "Booked", value: "\(session.bookedCount)", detail: "\(session.remainingSpots) spots left", tone: .active), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "waitlist", title: "Waitlist", value: "\(session.waitlistCount)", detail: "Capacity \(session.capacity)", tone: .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "confirmed", title: "Confirmed", value: "\(session.bookingSummary.confirmed)", detail: "Pending \(session.bookingSummary.pending)", tone: .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "cancelled", title: "Cancelled", value: "\(session.bookingSummary.cancelled)", detail: "No-shows \(session.bookingSummary.noShow)", tone: .warning), theme: theme, typography: typography)
                            }
                        }

                        NativeSection(title: "Details", theme: theme) {
                            VStack(spacing: 12) {
                                NativeProfileItemCard(item: .init(id: "teacher", label: "Teacher", value: "\(session.teacher.firstName) \(session.teacher.lastName)"), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                NativeProfileItemCard(item: .init(id: "location", label: "Location", value: session.location.name), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                NativeProfileItemCard(item: .init(id: "duration", label: "Duration", value: "\(session.classType.duration) min"), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                if let notes = session.notes, !notes.isEmpty {
                                    NativeProfileItemCard(item: .init(id: "notes", label: "Notes", value: notes), theme: theme)
                                        .environment(\.nativeTypography, typography)
                                }
                            }
                        }

                        if let recentBookings = response.recentBookings, !recentBookings.isEmpty {
                            NativeSection(title: "Who's booked", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(recentBookings.prefix(6)) { booking in
                                        NativeRecentBookingCard(
                                            booking: booking,
                                            theme: theme,
                                            typography: typography,
                                            isUpdating: store.updatingBookingId == booking.id,
                                            onStatusChange: { status in
                                                Task {
                                                    _ = await store.updateAttendance(bookingId: booking.id, status: status)
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                        }
                    } else {
                        NativeHeroCard(
                            eyebrow: "Class detail",
                            title: titleFallback,
                            summary: "Loading class information…",
                            theme: theme,
                            typography: typography,
                            trailingDetail: nil
                        )
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(store.response?.session.classType.name ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.response == nil { await store.load() } }
    }
}

struct OwnerReportsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerReportsStore
    @State private var selectedDays = 1

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerReportsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(days: selectedDays)
        }) {
            VStack(spacing: 0) {
                NativeQuickRangeSelector(
                    selectedDays: $selectedDays,
                    theme: theme,
                    typography: typography,
                    options: [1, 7, 30],
                    onSelect: { days in
                        await store.load(days: days)
                    }
                )

                OwnerReportsRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.ownerReports(), theme: theme, typography: typography)
            }
        }
        .task { if store.snapshot == nil { await store.load(days: selectedDays) } }
    }
}

struct InboxLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let theme: StudioTheme
    let typography: StudioTypography
    let title: String
    let summary: String
    @StateObject private var store: InboxStore
    @State private var selectedThread: NativeConversationPreview?

    init(context: NativeAuthenticatedContext, role: AppRole, theme: StudioTheme, typography: StudioTypography, title: String, summary: String) {
        self.context = context
        self.role = role
        self.theme = theme
        self.typography = typography
        self.title = title
        self.summary = summary
        _store = StateObject(wrappedValue: InboxStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(title: title, summary: summary)
            }) {
                InboxThreadListScreen(
                    snapshot: store.snapshot ?? InboxSnapshot(title: title, summary: summary, threads: []),
                    theme: theme,
                    typography: typography,
                    onOpenThread: { selectedThread = $0 }
                )
                .navigationDestination(item: $selectedThread) { thread in
                    InboxThreadLiveScreen(
                        context: context,
                        role: role,
                        initialThread: thread,
                        theme: theme,
                        typography: typography
                    )
                }
            }
        }
        .task { if store.snapshot == nil { await store.load(title: title, summary: summary) } }
    }
}

struct InboxThreadLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let initialThread: NativeConversationPreview
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: InboxThreadStore
    @State private var composerText = ""
    @State private var selectedChannel: NativeInboxChannel
    @State private var subject = ""
    @FocusState private var composerFocused: Bool

    init(context: NativeAuthenticatedContext, role: AppRole, initialThread: NativeConversationPreview, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.role = role
        self.initialThread = initialThread
        self.theme = theme
        self.typography = typography
        let availableChannels: [NativeInboxChannel] = role == .client ? [.chat] : [.chat, .email, .sms]
        _selectedChannel = State(initialValue: availableChannels.first ?? .chat)
        _store = StateObject(
            wrappedValue: InboxThreadStore(
                baseURL: context.baseURL,
                token: context.token,
                role: role,
                clientId: role == .client ? nil : initialThread.id
            )
        )
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView(showsIndicators: false) {
                        VStack(alignment: .leading, spacing: 14) {
                            NativeHeroCard(
                                eyebrow: "Thread",
                                title: store.snapshot?.threadTitle ?? initialThread.title,
                                summary: store.snapshot?.threadSummary ?? initialThread.preview,
                                theme: theme,
                                typography: typography,
                                trailingDetail: nil
                            )

                            VStack(spacing: 12) {
                                ForEach(store.snapshot?.messages ?? []) { message in
                                    NativeThreadMessageBubble(message: message, theme: theme, typography: typography)
                                        .id(message.id)
                                }
                            }
                        }
                        .padding(.horizontal, 20)
                        .padding(.top, 20)
                        .padding(.bottom, 12)
                    }
                    .onChange(of: store.snapshot?.messages.last?.id) { _, latestId in
                        guard let latestId else { return }
                        withAnimation(.easeInOut(duration: 0.2)) {
                            proxy.scrollTo(latestId, anchor: .bottom)
                        }
                    }
                }

                NativeComposerBar(
                    role: role,
                    availableChannels: store.snapshot?.availableChannels ?? (role == .client ? [.chat] : [.chat, .email, .sms]),
                    selectedChannel: $selectedChannel,
                    subject: $subject,
                    message: $composerText,
                    isComposerFocused: $composerFocused,
                    isSending: store.isSending,
                    theme: theme,
                    typography: typography,
                    onSend: {
                        let succeeded = await store.send(
                            message: composerText,
                            channel: selectedChannel,
                            subject: selectedChannel == .email ? subject : nil
                        )
                        if succeeded {
                            composerText = ""
                            if selectedChannel != .email {
                                subject = ""
                            }
                        }
                    }
                )
            }
        }
        .navigationTitle(store.snapshot?.threadTitle ?? initialThread.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct ClientBookingsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientBookingsStore
    @State private var selectedDate = Date()
    @State private var paymentSheetPayload: MobileBookingPaymentSheet?
    @State private var bookingStep: NativeClientBookingStep = .location
    @State private var selectedLocation: MobileBookingFlowLocation?
    @State private var selectedClassType: MobileBookingFlowClassType?
    @State private var selectedTeacher: MobileBookingFlowTeacher?
    @State private var selectedSlot: MobileBookingFlowSlot?
    @State private var selectedBookingType = "single"
    @State private var selectedOfferId: String?
    @State private var autoRenew = false

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientBookingsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(availableDate: selectedDate)
        }) {
            VStack(spacing: 0) {
                ClientBookingsGuidedFlowScreen(
                    snapshot: store.snapshot ?? NativePreviewDataFactory.clientBookings(),
                    bookingFlow: store.bookingFlow,
                    slots: store.slots,
                    slotsLoading: store.slotsLoading,
                    theme: theme,
                    typography: typography,
                    mutatingCardId: store.mutatingCardId,
                    step: bookingStep,
                    selectedLocation: selectedLocation,
                    selectedClassType: selectedClassType,
                    selectedTeacher: selectedTeacher,
                    selectedDate: selectedDate,
                    selectedSlot: selectedSlot,
                    selectedBookingType: selectedBookingType,
                    selectedOfferId: selectedOfferId,
                    autoRenew: autoRenew,
                    onBack: goBackInBookingFlow,
                    onSelectLocation: { location in
                        selectedLocation = location
                        selectedClassType = nil
                        selectedTeacher = nil
                        selectedSlot = nil
                        store.clearSlots()
                        bookingStep = .classType
                    },
                    onSelectClassType: { classType in
                        selectedClassType = classType
                        selectedTeacher = nil
                        selectedSlot = nil
                        store.clearSlots()
                        applyDefaultBookingOption()
                        bookingStep = .teacher
                    },
                    onSelectTeacher: { teacher in
                        selectedTeacher = teacher
                        selectedSlot = nil
                        bookingStep = .time
                        await loadSelectedSlots()
                    },
                    onSelectDate: { date in
                        selectedDate = date
                        selectedSlot = nil
                        await loadSelectedSlots()
                    },
                    onSelectSlot: { slot in
                        selectedSlot = slot
                        bookingStep = .checkout
                    },
                    onSelectBookingType: { mode, offerId in
                        selectedBookingType = mode
                        selectedOfferId = offerId
                        if mode != "pack" {
                            autoRenew = false
                        }
                    },
                    onAutoRenewChange: { autoRenew = $0 },
                    onBookingAction: { card in
                        switch card.actionKind {
                        case .book:
                            break
                        case .cancel:
                            Task {
                                _ = await store.cancel(bookingId: card.id)
                                await store.load(availableDate: selectedDate)
                            }
                        case .none:
                            break
                        }
                    },
                    onConfirmBooking: {
                        await confirmGuidedBooking()
                    }
                )
            }
        }
#if os(iOS) && canImport(StripePaymentSheet)
        .sheet(item: $paymentSheetPayload, onDismiss: {
            store.clearPendingPaymentSheet()
        }) { payload in
            NativeStripePaymentSheetView(payload: payload) { result in
                Task { @MainActor in
                    switch result {
                    case .completed:
                        _ = await store.confirmPaymentSheet(
                            paymentIntentId: payload.paymentIntentId,
                            paymentId: payload.paymentId,
                            availableDate: selectedDate
                        )
                    case .canceled:
                        store.clearPendingPaymentSheet()
                    case .failed(let error):
                        store.clearPendingPaymentSheet()
                        store.setPaymentError(error.localizedDescription)
                    }
                    paymentSheetPayload = nil
                }
            }
            .ignoresSafeArea()
        }
#endif
        .task { if store.snapshot == nil { await store.load(availableDate: selectedDate) } }
    }

    private func goBackInBookingFlow() {
        switch bookingStep {
        case .location:
            break
        case .classType:
            bookingStep = .location
        case .teacher:
            bookingStep = .classType
        case .time:
            bookingStep = .teacher
        case .checkout:
            bookingStep = .time
        }
    }

    private func applyDefaultBookingOption() {
        guard let flowData = store.bookingFlow else { return }
        let flow = NativeBookingFlowResolver.resolve(
            base: flowData.bookingFlowConfig.normal,
            classType: selectedClassType,
            location: selectedLocation
        )
        selectedBookingType = flow.defaultSelection.mode
        selectedOfferId = flow.defaultSelection.offerId
    }

    private func loadSelectedSlots() async {
        guard let selectedLocation, let selectedClassType else { return }
        await store.loadSlots(
            locationId: selectedLocation.id,
            classTypeId: selectedClassType.id,
            teacherId: selectedTeacher?.id,
            date: selectedDate
        )
    }

    private func confirmGuidedBooking() async {
        guard let slotToBook = selectedSlot else { return }
        let flow = store.bookingFlow.map {
            NativeBookingFlowResolver.resolve(
                base: $0.bookingFlowConfig.normal,
                classType: selectedClassType,
                location: selectedLocation
            )
        }
        let selectedPack = flow?.packOffers.first(where: { $0.id == selectedOfferId })
        let useCredit = selectedBookingType == "single" && selectedLocationCredits() > 0
        _ = await store.book(
            classSessionId: slotToBook.id,
            bookingType: selectedBookingType,
            offerId: selectedOfferId,
            packSize: selectedPack?.packSize,
            autoRenew: autoRenew,
            useCredit: useCredit
        )
        if let pendingPaymentSheet = store.pendingPaymentSheet {
            paymentSheetPayload = pendingPaymentSheet
            return
        }
        await store.load(availableDate: selectedDate)
        if store.errorMessage == nil {
            bookingStep = .location
            selectedLocation = nil
            selectedClassType = nil
            selectedTeacher = nil
            selectedSlot = nil
        }
    }

    private func selectedLocationCredits() -> Int {
        guard let flow = store.bookingFlow else { return 0 }
        if flow.client.locationScopedCreditsEnabled, let selectedLocation {
            return flow.client.creditBalances.first(where: { $0.locationId == selectedLocation.id })?.credits ?? 0
        }
        return flow.client.credits
    }
}

private enum NativeClientBookingStep: String, CaseIterable {
    case location
    case classType
    case teacher
    case time
    case checkout

    var title: String {
        switch self {
        case .location: return "Select location"
        case .classType: return "Select class"
        case .teacher: return "Select teacher"
        case .time: return "Select time"
        case .checkout: return "Select package"
        }
    }
}

private struct ClientBookingsGuidedFlowScreen: View {
    let snapshot: ClientBookingsSnapshot
    let bookingFlow: MobileBookingFlowResponse?
    let slots: [MobileBookingFlowSlot]
    let slotsLoading: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let mutatingCardId: String?
    let step: NativeClientBookingStep
    let selectedLocation: MobileBookingFlowLocation?
    let selectedClassType: MobileBookingFlowClassType?
    let selectedTeacher: MobileBookingFlowTeacher?
    let selectedDate: Date
    let selectedSlot: MobileBookingFlowSlot?
    let selectedBookingType: String
    let selectedOfferId: String?
    let autoRenew: Bool
    let onBack: () -> Void
    let onSelectLocation: (MobileBookingFlowLocation) -> Void
    let onSelectClassType: (MobileBookingFlowClassType) -> Void
    let onSelectTeacher: (MobileBookingFlowTeacher?) async -> Void
    let onSelectDate: (Date) async -> Void
    let onSelectSlot: (MobileBookingFlowSlot) -> Void
    let onSelectBookingType: (String, String?) -> Void
    let onAutoRenewChange: (Bool) -> Void
    let onBookingAction: ((NativeBookingCard) -> Void)?
    let onConfirmBooking: () async -> Void

    private var resolvedFlow: MobileBookingFlowNormal? {
        guard let bookingFlow else { return nil }
        return NativeBookingFlowResolver.resolve(
            base: bookingFlow.bookingFlowConfig.normal,
            classType: selectedClassType,
            location: selectedLocation
        )
    }

    private var selectedLocationCredits: Int {
        guard let bookingFlow else { return 0 }
        if bookingFlow.client.locationScopedCreditsEnabled, let selectedLocation {
            return bookingFlow.client.creditBalances.first(where: { $0.locationId == selectedLocation.id })?.credits ?? 0
        }
        return bookingFlow.client.credits
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Bookings",
                    title: "Your classes",
                    summary: bookingFlow.map { "\($0.client.credits) credit\($0.client.credits == 1 ? "" : "s") available" } ?? snapshot.creditSummary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: "Book in a few steps"
                )

                if !snapshot.upcoming.isEmpty {
                    NativeSection(title: "Coming up", theme: theme) {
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
                }

                NativeSection(title: "Book a class", theme: theme) {
                    VStack(alignment: .leading, spacing: 14) {
                        NativeBookingFlowProgress(step: step, theme: theme, typography: typography)
                        if step != .location {
                            Button(action: onBack) {
                                Label("Back", systemImage: "chevron.left")
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        }
                        bookingStepContent
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }

    @ViewBuilder
    private var bookingStepContent: some View {
        if let bookingFlow {
            switch step {
            case .location:
                VStack(spacing: 10) {
                    ForEach(bookingFlow.locations) { location in
                        NativeBookingChoiceButton(
                            title: location.name,
                            subtitle: [location.city, location.state].compactMap { $0 }.joined(separator: ", "),
                            isSelected: selectedLocation?.id == location.id,
                            theme: theme,
                            typography: typography
                        ) {
                            onSelectLocation(location)
                        }
                    }
                }
            case .classType:
                VStack(spacing: 10) {
                    ForEach(bookingFlow.classTypes) { classType in
                        NativeBookingChoiceButton(
                            title: classType.name,
                            subtitle: "\(classType.duration) min • from \(NativeBookingFlowResolver.formatPrice(NativeBookingFlowResolver.price(for: classType, mode: "single", offerId: nil, flow: resolvedFlow), currency: currencyForSelectedLocation(in: bookingFlow)))",
                            isSelected: selectedClassType?.id == classType.id,
                            theme: theme,
                            typography: typography
                        ) {
                            onSelectClassType(classType)
                        }
                    }
                }
            case .teacher:
                VStack(spacing: 10) {
                    NativeBookingChoiceButton(
                        title: "Any teacher",
                        subtitle: "Show every available class time.",
                        isSelected: selectedTeacher == nil,
                        theme: theme,
                        typography: typography
                    ) {
                        Task { await onSelectTeacher(nil) }
                    }
                    ForEach(bookingFlow.teachers) { teacher in
                        NativeBookingChoiceButton(
                            title: "\(teacher.firstName) \(teacher.lastName)",
                            subtitle: "Filter times by this teacher.",
                            isSelected: selectedTeacher?.id == teacher.id,
                            theme: theme,
                            typography: typography
                        ) {
                            Task { await onSelectTeacher(teacher) }
                        }
                    }
                }
            case .time:
                VStack(alignment: .leading, spacing: 14) {
                    NativeDayNavigator(
                        selectedDate: .constant(selectedDate),
                        theme: theme,
                        typography: typography,
                        onSelectDate: { date in
                            await onSelectDate(date)
                        }
                    )
                    if slotsLoading {
                        ProgressView()
                            .tint(Color(studioHex: theme.primaryColorHex))
                            .frame(maxWidth: .infinity)
                    } else if slots.isEmpty {
                        Text("No times available for this date.")
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 20)
                    } else {
                        VStack(spacing: 10) {
                            ForEach(slots) { slot in
                                NativeBookingChoiceButton(
                                    title: NativeLiveMapper.timeLabel(slot.startTime),
                                    subtitle: "\(slot.teacher.firstName) \(slot.teacher.lastName) • \(slot.spotsLeft) spot\(slot.spotsLeft == 1 ? "" : "s") left",
                                    isSelected: selectedSlot?.id == slot.id,
                                    theme: theme,
                                    typography: typography
                                ) {
                                    onSelectSlot(slot)
                                }
                                .disabled(slot.isFull)
                                .opacity(slot.isFull ? 0.45 : 1)
                            }
                        }
                    }
                }
            case .checkout:
                NativeBookingCheckoutStep(
                    flow: resolvedFlow,
                    bookingFlow: bookingFlow,
                    classType: selectedClassType,
                    location: selectedLocation,
                    slot: selectedSlot,
                    currency: currencyForSelectedLocation(in: bookingFlow),
                    selectedBookingType: selectedBookingType,
                    selectedOfferId: selectedOfferId,
                    autoRenew: autoRenew,
                    availableCredits: selectedLocationCredits,
                    theme: theme,
                    typography: typography,
                    isBusy: selectedSlot.map { mutatingCardId == $0.id } ?? false,
                    onSelectBookingType: onSelectBookingType,
                    onAutoRenewChange: onAutoRenewChange,
                    onConfirmBooking: onConfirmBooking
                )
            }
        } else {
            Text("Booking flow is updating. Please try again shortly.")
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 20)
        }
    }

    private func currencyForSelectedLocation(in bookingFlow: MobileBookingFlowResponse) -> String {
        guard let selectedLocation else { return bookingFlow.defaultCurrency }
        return bookingFlow.locationCurrencies.first(where: { $0.locationId == selectedLocation.id })?.currency ?? bookingFlow.defaultCurrency
    }
}

private struct NativeBookingFlowProgress: View {
    let step: NativeClientBookingStep
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(step.title)
                .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            HStack(spacing: 6) {
                ForEach(NativeClientBookingStep.allCases, id: \.rawValue) { item in
                    Capsule()
                        .fill(progressColor(for: item))
                        .frame(height: 5)
                }
            }
        }
    }

    private func progressColor(for item: NativeClientBookingStep) -> Color {
        let all = NativeClientBookingStep.allCases
        guard
            let currentIndex = all.firstIndex(of: step),
            let itemIndex = all.firstIndex(of: item)
        else {
            return Color(studioHex: theme.subtleColorHex)
        }
        return itemIndex <= currentIndex ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.subtleColorHex)
    }
}

private struct NativeBookingChoiceButton: View {
    let title: String
    let subtitle: String
    let isSelected: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    if !subtitle.isEmpty {
                        Text(subtitle)
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer()
                Image(systemName: isSelected ? "checkmark.circle.fill" : "chevron.right")
                    .foregroundStyle(Color(studioHex: isSelected ? theme.primaryColorHex : theme.textMutedHex))
            }
            .padding(14)
            .background(Color(studioHex: theme.surfaceColorHex))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(Color(studioHex: isSelected ? theme.primaryColorHex : theme.subtleColorHex), lineWidth: isSelected ? 1.5 : 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

private struct NativeBookingCheckoutStep: View {
    let flow: MobileBookingFlowNormal?
    let bookingFlow: MobileBookingFlowResponse
    let classType: MobileBookingFlowClassType?
    let location: MobileBookingFlowLocation?
    let slot: MobileBookingFlowSlot?
    let currency: String
    let selectedBookingType: String
    let selectedOfferId: String?
    let autoRenew: Bool
    let availableCredits: Int
    let theme: StudioTheme
    let typography: StudioTypography
    let isBusy: Bool
    let onSelectBookingType: (String, String?) -> Void
    let onAutoRenewChange: (Bool) -> Void
    let onConfirmBooking: () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            NativeBookingSummaryPanel(
                className: classType?.name ?? "Selected class",
                locationName: location?.name ?? "Selected location",
                timeLabel: slot.map { NativeLiveMapper.timeLabel($0.startTime) } ?? "Selected time",
                teacherName: slot.map { "\($0.teacher.firstName) \($0.teacher.lastName)" } ?? "Selected teacher",
                theme: theme,
                typography: typography
            )

            if let flow {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Choose your plan")
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                    if flow.enabledModes.contains("single"), let singleOffer {
                        NativeBookingPlanModeCard(
                            title: singleTitle(for: singleOffer),
                            subtitle: availableCredits > 0 ? "Use 1 class credit for this booking." : singleOffer.description,
                            price: availableCredits > 0 ? "Use credit" : priceLabel(mode: "single", offerId: singleOffer.id),
                            badge: availableCredits > 0 ? "\(availableCredits) credit\(availableCredits == 1 ? "" : "s")" : nil,
                            systemImage: "calendar",
                            isSelected: selectedBookingType == "single",
                            theme: theme,
                            typography: typography
                        ) {
                            onSelectBookingType("single", singleOffer.id)
                        }
                        if selectedBookingType == "single", flow.singleOffers.count > 1 {
                            NativeBookingOfferList(
                                options: flow.singleOffers.map { offer in
                                    NativeBookingCheckoutOption(
                                        id: offer.id,
                                        title: offer.label,
                                        subtitle: offer.description,
                                        price: priceLabel(mode: "single", offerId: offer.id),
                                        badge: nil
                                    )
                                },
                                selectedOfferId: selectedOfferId,
                                theme: theme,
                                typography: typography
                            ) { offerId in
                                onSelectBookingType("single", offerId)
                            }
                        }
                    }

                    if flow.enabledModes.contains("recurring"), let subscriptionOffer {
                        NativeBookingPlanModeCard(
                            title: "Membership",
                            subtitle: subscriptionOffer.description,
                            price: recurringPriceLabel(for: subscriptionOffer),
                            badge: subscriptionSavingBadge,
                            systemImage: "arrow.triangle.2.circlepath",
                            isSelected: selectedBookingType == "recurring",
                            theme: theme,
                            typography: typography
                        ) {
                            onSelectBookingType("recurring", subscriptionOffer.id)
                        }
                        if selectedBookingType == "recurring" {
                            NativeBookingMembershipDetail(
                                offer: subscriptionOffer,
                                savingBadge: savingBadge(forSubscription: subscriptionOffer),
                                theme: theme,
                                typography: typography
                            )
                            if flow.subscriptionOffers.count > 1 {
                                NativeBookingOfferList(
                                    options: flow.subscriptionOffers.map { offer in
                                        NativeBookingCheckoutOption(
                                            id: offer.id,
                                            title: offer.label,
                                            subtitle: subscriptionCadence(for: offer),
                                            price: recurringPriceLabel(for: offer),
                                            badge: savingBadge(forSubscription: offer)
                                        )
                                    },
                                    selectedOfferId: selectedOfferId,
                                    theme: theme,
                                    typography: typography
                                ) { offerId in
                                    onSelectBookingType("recurring", offerId)
                                }
                            }
                        }
                    }

                    if flow.enabledModes.contains("pack"), let packOffer {
                        NativeBookingPlanModeCard(
                            title: "Class Pack",
                            subtitle: packOffer.description,
                            price: priceLabel(mode: "pack", offerId: packOffer.id),
                            badge: packSavingBadge,
                            systemImage: "sparkles",
                            isSelected: selectedBookingType == "pack",
                            theme: theme,
                            typography: typography
                        ) {
                            onSelectBookingType("pack", packOffer.id)
                        }
                        if selectedBookingType == "pack" {
                            NativeBookingPackDetail(
                                offer: packOffer,
                                savingBadge: savingBadge(forPack: packOffer),
                                autoRenew: autoRenew,
                                autoRenewAvailable: flow.autoRenewPackEnabled && packOffer.autoRenewEnabled,
                                theme: theme,
                                typography: typography,
                                onAutoRenewChange: onAutoRenewChange
                            )
                            if flow.packOffers.count > 1 {
                                NativeBookingPackSizePicker(
                                    offers: flow.packOffers,
                                    selectedOfferId: selectedOfferId,
                                    currency: currency,
                                    classType: classType,
                                    flow: flow,
                                    theme: theme,
                                    typography: typography
                                ) { offerId in
                                    onSelectBookingType("pack", offerId)
                                }
                            }
                        }
                    }
                }
            }

            NativeBookingTotalPanel(
                label: totalLabel,
                value: totalPriceLabel,
                note: checkoutNote,
                theme: theme,
                typography: typography
            )

            Button {
                Task { await onConfirmBooking() }
            } label: {
                HStack {
                    Spacer()
                    if isBusy {
                        ProgressView()
                            .controlSize(.small)
                            .tint(Color(studioHex: theme.canvasColorHex))
                    }
                    Text(isBusy ? "Working..." : confirmLabel)
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    Spacer()
                }
                .foregroundStyle(Color(studioHex: theme.canvasColorHex))
                .padding(.vertical, 15)
                .background(Color(studioHex: theme.primaryColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .buttonStyle(.plain)
            .disabled(isBusy || slot == nil)
        }
    }

    private var summaryText: String {
        let time = slot.map { NativeLiveMapper.timeLabel($0.startTime) } ?? "Selected time"
        let teacher = slot.map { "\($0.teacher.firstName) \($0.teacher.lastName)" } ?? ""
        return [location?.name, time, teacher].compactMap { value in
            guard let value, !value.isEmpty else { return nil }
            return value
        }.joined(separator: " • ")
    }

    private var confirmLabel: String {
        if selectedBookingType == "single", availableCredits > 0 {
            return "Use Credit & Confirm"
        }
        if selectedBookingType == "single" {
            return "Pay \(totalPriceLabel) & Book"
        }
        if selectedBookingType == "pack" {
            return "Buy Pack & Book"
        }
        if selectedBookingType == "recurring" {
            return "Start Membership"
        }
        return "Continue to Payment"
    }

    private var singleOffer: MobileBookingFlowSingleOffer? {
        guard let flow else { return nil }
        if selectedBookingType == "single", let selectedOfferId {
            return flow.singleOffers.first(where: { $0.id == selectedOfferId }) ?? flow.singleOffers.first
        }
        if flow.defaultSelection.mode == "single", let offerId = flow.defaultSelection.offerId {
            return flow.singleOffers.first(where: { $0.id == offerId }) ?? flow.singleOffers.first
        }
        return flow.singleOffers.first
    }

    private var subscriptionOffer: MobileBookingFlowSubscriptionOffer? {
        guard let flow else { return nil }
        if selectedBookingType == "recurring", let selectedOfferId {
            return flow.subscriptionOffers.first(where: { $0.id == selectedOfferId }) ?? flow.subscriptionOffers.first
        }
        if flow.defaultSelection.mode == "recurring", let offerId = flow.defaultSelection.offerId {
            return flow.subscriptionOffers.first(where: { $0.id == offerId }) ?? flow.subscriptionOffers.first
        }
        return flow.subscriptionOffers.first
    }

    private var packOffer: MobileBookingFlowPackOffer? {
        guard let flow else { return nil }
        if selectedBookingType == "pack", let selectedOfferId {
            return flow.packOffers.first(where: { $0.id == selectedOfferId }) ?? flow.packOffers.first
        }
        if flow.defaultSelection.mode == "pack", let offerId = flow.defaultSelection.offerId {
            return flow.packOffers.first(where: { $0.id == offerId }) ?? flow.packOffers.first
        }
        return flow.packOffers.first
    }

    private var selectedPackOffer: MobileBookingFlowPackOffer? {
        guard let flow else { return nil }
        return flow.packOffers.first(where: { $0.id == selectedOfferId }) ?? packOffer
    }

    private var totalLabel: String {
        if selectedBookingType == "pack", let selectedPackOffer {
            return "Total (\(selectedPackOffer.packSize) classes)"
        }
        if selectedBookingType == "recurring" {
            return "Membership payment"
        }
        return "Today"
    }

    private var totalPriceLabel: String {
        if selectedBookingType == "single", availableCredits > 0 {
            return "Credit"
        }
        return priceLabel(mode: selectedBookingType, offerId: selectedOfferId)
    }

    private var checkoutNote: String {
        if selectedBookingType == "single", availableCredits > 0 {
            return "No card charge. One credit will be used for this class."
        }
        if selectedBookingType == "pack", let selectedPackOffer {
            let remaining = max(selectedPackOffer.packSize - 1, 0)
            return "This class is booked now. \(remaining) remaining credit\(remaining == 1 ? "" : "s") will be added to your account."
        }
        if selectedBookingType == "recurring", let subscriptionOffer {
            return "\(subscriptionCadence(for: subscriptionOffer)). You can manage cancellation from your account."
        }
        return "Secure payment is handled by Stripe in the app."
    }

    private var subscriptionSavingBadge: String? {
        guard let flow, !flow.subscriptionOffers.isEmpty else { return nil }
        let bestSaving = flow.subscriptionOffers.map { savingPercent(forSubscription: $0) }.max() ?? 0
        return bestSaving > 0 ? "Save up to \(bestSaving)%" : nil
    }

    private var packSavingBadge: String? {
        guard let flow, !flow.packOffers.isEmpty else { return nil }
        let bestSaving = flow.packOffers.map { savingPercent(forPack: $0) }.max() ?? 0
        return bestSaving > 0 ? "Save up to \(bestSaving)%" : nil
    }

    private func singleTitle(for offer: MobileBookingFlowSingleOffer) -> String {
        if offer.pricingMode == "classPrice", offer.fixedPrice == nil, (offer.discountPercent ?? 0) == 0 {
            return "Drop-in Class"
        }
        return offer.label
    }

    private func recurringPriceLabel(for offer: MobileBookingFlowSubscriptionOffer) -> String {
        let countPrefix = offer.intervalCount > 1 ? "\(offer.intervalCount) " : ""
        let pluralSuffix = offer.intervalCount > 1 ? "s" : ""
        return "\(priceLabel(mode: "recurring", offerId: offer.id))/\(countPrefix)\(offer.billingInterval)\(pluralSuffix)"
    }

    private func subscriptionCadence(for offer: MobileBookingFlowSubscriptionOffer) -> String {
        if offer.intervalCount > 1 {
            return "Renews every \(offer.intervalCount) \(offer.billingInterval)s"
        }
        return "Renews every \(offer.billingInterval)"
    }

    private func savingBadge(forSubscription offer: MobileBookingFlowSubscriptionOffer) -> String? {
        let saving = savingPercent(forSubscription: offer)
        return saving > 0 ? "Save \(saving)%" : nil
    }

    private func savingBadge(forPack offer: MobileBookingFlowPackOffer) -> String? {
        let saving = savingPercent(forPack: offer)
        return saving > 0 ? "Save \(saving)%" : nil
    }

    private func savingPercent(forSubscription offer: MobileBookingFlowSubscriptionOffer) -> Int {
        guard let classType else { return 0 }
        let single = max(NativeBookingFlowResolver.price(for: classType, mode: "single", offerId: singleOffer?.id, flow: flow), 0.01)
        let subscription = NativeBookingFlowResolver.price(for: classType, mode: "recurring", offerId: offer.id, flow: flow)
        return max(0, Int(((1 - (subscription / single)) * 100).rounded()))
    }

    private func savingPercent(forPack offer: MobileBookingFlowPackOffer) -> Int {
        guard let classType else { return 0 }
        let single = max(NativeBookingFlowResolver.price(for: classType, mode: "single", offerId: singleOffer?.id, flow: flow), 0.01)
        let total = NativeBookingFlowResolver.price(for: classType, mode: "pack", offerId: offer.id, flow: flow)
        let perClass = total / Double(max(offer.packSize, 1))
        return max(0, Int(((1 - (perClass / single)) * 100).rounded()))
    }

    private func priceLabel(mode: String, offerId: String?) -> String {
        guard let classType else { return "" }
        return NativeBookingFlowResolver.formatPrice(
            NativeBookingFlowResolver.price(for: classType, mode: mode, offerId: offerId, flow: flow),
            currency: currency
        )
    }
}

private struct NativeBookingSummaryPanel: View {
    let className: String
    let locationName: String
    let timeLabel: String
    let teacherName: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(className)
                .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            VStack(spacing: 10) {
                NativeBookingSummaryRow(systemImage: "mappin.and.ellipse", label: "Location", value: locationName, theme: theme, typography: typography)
                NativeBookingSummaryRow(systemImage: "clock", label: "Time", value: timeLabel, theme: theme, typography: typography)
                NativeBookingSummaryRow(systemImage: "person.fill", label: "Teacher", value: teacherName, theme: theme, typography: typography)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

private struct NativeBookingSummaryRow: View {
    let systemImage: String
    let label: String
    let value: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: systemImage)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .frame(width: 18)
            Text(label)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Spacer()
            Text(value)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .multilineTextAlignment(.trailing)
        }
    }
}

private struct NativeBookingPlanModeCard: View {
    let title: String
    let subtitle: String
    let price: String
    let badge: String?
    let systemImage: String
    let isSelected: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: systemImage)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(Color(studioHex: isSelected ? theme.canvasColorHex : theme.textMutedHex))
                    .frame(width: 40, height: 40)
                    .background(Color(studioHex: isSelected ? theme.primaryColorHex : theme.subtleColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        Text(title)
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        if let badge, !badge.isEmpty {
                            Text(badge)
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(Color(studioHex: theme.primaryColorHex).opacity(0.10))
                                .clipShape(Capsule())
                        }
                    }
                    Text(subtitle)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .fixedSize(horizontal: false, vertical: true)
                }

                Spacer(minLength: 8)

                VStack(alignment: .trailing, spacing: 7) {
                    Text(price)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .multilineTextAlignment(.trailing)
                    Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(Color(studioHex: isSelected ? theme.primaryColorHex : theme.textMutedHex))
                }
            }
            .padding(14)
            .background(Color(studioHex: isSelected ? theme.primaryColorHex : theme.surfaceColorHex).opacity(isSelected ? 0.08 : 1))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(Color(studioHex: isSelected ? theme.primaryColorHex : theme.subtleColorHex), lineWidth: isSelected ? 1.5 : 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

private struct NativeBookingCheckoutOption: Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let price: String
    let badge: String?
}

private struct NativeBookingSmallBadge: View {
    let text: String?
    let theme: StudioTheme

    var body: some View {
        if let text, !text.isEmpty {
            Text(text)
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(Color(studioHex: theme.primaryColorHex).opacity(0.10))
                .clipShape(Capsule())
        }
    }
}

private struct NativeBookingOfferList: View {
    let options: [NativeBookingCheckoutOption]
    let selectedOfferId: String?
    let theme: StudioTheme
    let typography: StudioTypography
    let onSelect: (String) -> Void

    var body: some View {
        VStack(spacing: 8) {
            ForEach(options) { option in
                Button {
                    onSelect(option.id)
                } label: {
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Text(option.title)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                                NativeBookingSmallBadge(text: option.badge, theme: theme)
                            }
                            Text(option.subtitle)
                                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        Text(option.price)
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                            .multilineTextAlignment(.trailing)
                    }
                    .padding(12)
                    .background(Color(studioHex: selectedOfferId == option.id ? theme.primaryColorHex : theme.surfaceColorHex).opacity(selectedOfferId == option.id ? 0.08 : 1))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(Color(studioHex: selectedOfferId == option.id ? theme.primaryColorHex : theme.subtleColorHex), lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(10)
        .background(Color(studioHex: theme.subtleColorHex).opacity(0.45))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

private struct NativeBookingMembershipDetail: View {
    let offer: MobileBookingFlowSubscriptionOffer
    let savingBadge: String?
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                Text(offer.label)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                if let savingBadge {
                    Text(savingBadge)
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(Color(studioHex: theme.primaryColorHex).opacity(0.10))
                        .clipShape(Capsule())
                }
            }
            Text("This reserves the selected class and starts the recurring membership.")
                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .padding(14)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct NativeBookingPackDetail: View {
    let offer: MobileBookingFlowPackOffer
    let savingBadge: String?
    let autoRenew: Bool
    let autoRenewAvailable: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let onAutoRenewChange: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                Text("\(offer.packSize) total class credits")
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                if let savingBadge {
                    Text(savingBadge)
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(Color(studioHex: theme.primaryColorHex).opacity(0.10))
                        .clipShape(Capsule())
                }
            }
            Text("Your selected class is booked now and the rest stay on the account for future bookings.")
                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Auto-renew pack")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(autoRenewAvailable ? "Buy another pack automatically when empty." : "Disabled for this pack.")
                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                Spacer()
                Toggle("", isOn: Binding(
                    get: { autoRenew },
                    set: { nextValue in onAutoRenewChange(nextValue) }
                ))
                .labelsHidden()
                .tint(Color(studioHex: theme.primaryColorHex))
                .disabled(!autoRenewAvailable)
            }
            .padding(12)
            .background(Color(studioHex: theme.canvasColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .padding(14)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct NativeBookingPackSizePicker: View {
    let offers: [MobileBookingFlowPackOffer]
    let selectedOfferId: String?
    let currency: String
    let classType: MobileBookingFlowClassType?
    let flow: MobileBookingFlowNormal?
    let theme: StudioTheme
    let typography: StudioTypography
    let onSelect: (String) -> Void

    var body: some View {
        HStack(spacing: 8) {
            ForEach(offers) { offer in
                Button {
                    onSelect(offer.id)
                } label: {
                    VStack(spacing: 4) {
                        Text("\(offer.packSize)")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        Text("classes")
                            .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        Text(price(for: offer))
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                            .lineLimit(1)
                            .minimumScaleFactor(0.75)
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity)
                    .background(Color(studioHex: selectedOfferId == offer.id ? theme.primaryColorHex : theme.surfaceColorHex).opacity(selectedOfferId == offer.id ? 0.08 : 1))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(Color(studioHex: selectedOfferId == offer.id ? theme.primaryColorHex : theme.subtleColorHex), lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func price(for offer: MobileBookingFlowPackOffer) -> String {
        guard let classType else { return "" }
        return NativeBookingFlowResolver.formatPrice(
            NativeBookingFlowResolver.price(for: classType, mode: "pack", offerId: offer.id, flow: flow),
            currency: currency
        )
    }
}

private struct NativeBookingTotalPanel: View {
    let label: String
    let value: String
    let note: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(label)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                Spacer()
                Text(value)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    .multilineTextAlignment(.trailing)
            }
            Text(note)
                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

private struct NativeBookingOptionButton: View {
    let title: String
    let subtitle: String
    let price: String
    let isSelected: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(subtitle)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 6) {
                    Text(price)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(Color(studioHex: isSelected ? theme.primaryColorHex : theme.textMutedHex))
                }
            }
            .padding(14)
            .background(Color(studioHex: theme.surfaceColorHex))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(Color(studioHex: isSelected ? theme.primaryColorHex : theme.subtleColorHex), lineWidth: isSelected ? 1.5 : 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

private enum NativeBookingFlowResolver {
    static func resolve(base: MobileBookingFlowNormal, classType: MobileBookingFlowClassType?, location: MobileBookingFlowLocation?) -> MobileBookingFlowNormal {
        var flow = base
        if let override = classType?.bookingFlowConfig {
            flow = MobileBookingFlowNormal(
                enabledModes: override.enabledModes ?? flow.enabledModes,
                defaultMode: override.defaultMode ?? flow.defaultMode,
                defaultSelection: override.defaultSelection ?? flow.defaultSelection,
                subscriptionDiscountPercent: flow.subscriptionDiscountPercent,
                subscriptionLabel: flow.subscriptionLabel,
                subscriptionDescription: flow.subscriptionDescription,
                packSizes: flow.packSizes,
                packDiscountPercentBySize: flow.packDiscountPercentBySize,
                autoRenewPackEnabled: flow.autoRenewPackEnabled,
                singleOffers: override.singleOffers ?? flow.singleOffers,
                subscriptionOffers: override.subscriptionOffers ?? flow.subscriptionOffers,
                packOffers: override.packOffers ?? flow.packOffers,
                locationOverrides: override.locationOverrides ?? flow.locationOverrides
            )
        }

        guard let location else { return flow }
        let locationName = location.name.lowercased()
        guard let locationOverride = flow.locationOverrides?.first(where: { entry in
            entry.locationId == location.id || entry.locationName?.lowercased() == locationName
        }) else {
            return flow
        }
        return MobileBookingFlowNormal(
            enabledModes: locationOverride.enabledModes ?? flow.enabledModes,
            defaultMode: locationOverride.defaultMode ?? flow.defaultMode,
            defaultSelection: locationOverride.defaultSelection ?? flow.defaultSelection,
            subscriptionDiscountPercent: flow.subscriptionDiscountPercent,
            subscriptionLabel: flow.subscriptionLabel,
            subscriptionDescription: flow.subscriptionDescription,
            packSizes: flow.packSizes,
            packDiscountPercentBySize: flow.packDiscountPercentBySize,
            autoRenewPackEnabled: flow.autoRenewPackEnabled,
            singleOffers: locationOverride.singleOffers ?? flow.singleOffers,
            subscriptionOffers: locationOverride.subscriptionOffers ?? flow.subscriptionOffers,
            packOffers: locationOverride.packOffers ?? flow.packOffers,
            locationOverrides: flow.locationOverrides
        )
    }

    static func price(for classType: MobileBookingFlowClassType, mode: String, offerId: String?, flow: MobileBookingFlowNormal?) -> Double {
        guard let flow else { return classType.price }
        if mode == "recurring" {
            let offer = flow.subscriptionOffers.first(where: { $0.id == offerId }) ?? flow.subscriptionOffers.first
            if let fixedPrice = offer?.fixedPrice { return fixedPrice }
            let discount = offer?.discountPercent ?? flow.subscriptionDiscountPercent
            return classType.price * (1 - discount / 100)
        }
        if mode == "pack" {
            let offer = flow.packOffers.first(where: { $0.id == offerId }) ?? flow.packOffers.first
            if let fixedPrice = offer?.fixedPrice { return fixedPrice }
            let packSize = Double(offer?.packSize ?? flow.packSizes.first ?? 1)
            let discount = offer?.discountPercent ?? flow.packDiscountPercentBySize[String(Int(packSize))] ?? 0
            return classType.price * packSize * (1 - discount / 100)
        }
        let offer = flow.singleOffers.first(where: { $0.id == offerId }) ?? flow.singleOffers.first
        if offer?.pricingMode == "fixedPrice", let fixedPrice = offer?.fixedPrice { return fixedPrice }
        if offer?.pricingMode == "discountPercent", let discount = offer?.discountPercent {
            return classType.price * (1 - discount / 100)
        }
        return classType.price
    }

    static func formatPrice(_ amount: Double, currency: String) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = currency.uppercased()
        formatter.maximumFractionDigits = amount.rounded() == amount ? 0 : 2
        return formatter.string(from: NSNumber(value: amount)) ?? "\(currency.uppercased()) \(amount)"
    }
}

private struct NativeBookingReviewSheet: View {
    let card: NativeBookingCard
    let theme: StudioTheme
    let typography: StudioTypography
    let isBusy: Bool
    let onCancel: () -> Void
    let onConfirm: () -> Void

    private var confirmLabel: String {
        if card.actionLabel.isEmpty || card.actionLabel == "Book" {
            return "Continue"
        }
        return card.actionLabel
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Review your booking")
                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text("Check the class details before we reserve your space.")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                Spacer()
                Button(action: onCancel) {
                    Image(systemName: "xmark")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .frame(width: 34, height: 34)
                        .background(Color(studioHex: theme.surfaceColorHex))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }

            VStack(alignment: .leading, spacing: 12) {
                Text(card.title)
                    .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                NativeBookingReviewRow(systemImage: "calendar", label: "When", value: card.scheduleLabel, theme: theme)
                NativeBookingReviewRow(systemImage: "person.fill", label: "Teacher", value: card.teacherName, theme: theme)
                NativeBookingReviewRow(systemImage: "mappin.and.ellipse", label: "Location", value: card.locationName, theme: theme)
            }
            .padding(16)
            .background(Color(studioHex: theme.surfaceColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))

            VStack(alignment: .leading, spacing: 10) {
                NativeBookingStepRow(number: "1", title: "Select class", detail: "You chose \(card.title).", theme: theme, typography: typography)
                NativeBookingStepRow(number: "2", title: "Confirm details", detail: card.detail ?? "We will use your available credit or continue to secure payment.", theme: theme, typography: typography)
                NativeBookingStepRow(number: "3", title: "Reserve space", detail: "Your booking appears in Upcoming once complete.", theme: theme, typography: typography)
            }

            Spacer(minLength: 0)

            Button {
                onConfirm()
            } label: {
                HStack {
                    Spacer()
                    if isBusy {
                        ProgressView()
                            .controlSize(.small)
                            .tint(Color(studioHex: theme.canvasColorHex))
                    }
                    Text(isBusy ? "Working..." : confirmLabel)
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    Spacer()
                }
                .foregroundStyle(Color(studioHex: theme.canvasColorHex))
                .padding(.vertical, 15)
                .background(Color(studioHex: theme.primaryColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .buttonStyle(.plain)
            .disabled(isBusy)
        }
        .padding(22)
        .background(Color(studioHex: theme.canvasColorHex))
    }
}

private struct NativeBookingReviewRow: View {
    let systemImage: String
    let label: String
    let value: String
    let theme: StudioTheme

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: systemImage)
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .frame(width: 18)
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Spacer()
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .multilineTextAlignment(.trailing)
        }
    }
}

private struct NativeBookingStepRow: View {
    let number: String
    let title: String
    let detail: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text(number)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.canvasColorHex))
                .frame(width: 24, height: 24)
                .background(Color(studioHex: theme.primaryColorHex))
                .clipShape(Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text(detail)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

struct ClientPlansLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientPlansStore

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientPlansStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            PlansRootScreen(
                snapshot: store.snapshot ?? NativePreviewDataFactory.clientPlans(),
                theme: theme,
                typography: typography,
                mutatingPlanId: store.mutatingPlanId,
                onPlanAction: { plan in
                    Task {
                        guard plan.actionKind == .cancel else { return }
                        _ = await store.cancel(planId: plan.id)
                    }
                }
            )
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct ClientVaultLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultStore
    @State private var selectedCourse: NativeLibraryCard?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientVaultStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                VaultRootScreen(
                    snapshot: store.snapshot ?? NativePreviewDataFactory.clientVault(),
                    theme: theme,
                    typography: typography,
                    onOpenCourse: { selectedCourse = $0 }
                )
                .navigationDestination(item: $selectedCourse) { course in
                    ClientVaultDetailLiveScreen(
                        context: context,
                        course: course,
                        theme: theme,
                        typography: typography
                    )
                }
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct WorkspaceLiveScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext?
    let features: FeatureAvailability
    let theme: StudioTheme
    let typography: StudioTypography
    @State private var selectedModule: NativeModuleCard?

    private var snapshot: WorkspaceSnapshot {
        NativeWorkspaceFactory.snapshot(for: role, features: features)
    }

    var body: some View {
        NavigationStack {
            WorkspaceRootScreen(
                snapshot: snapshot,
                theme: theme,
                typography: typography,
                onOpenModule: { selectedModule = $0 }
            )
            .navigationDestination(item: $selectedModule) { module in
                WorkspaceModuleLiveScreen(role: role, context: context, module: module, theme: theme, typography: typography)
            }
        }
    }
}

private struct WorkspaceModuleLiveScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext?
    let module: NativeModuleCard
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        if let context, let liveMode = liveMode {
            switch liveMode {
            case .teacherInbox:
                InboxLiveScreen(context: context, role: .teacher, theme: theme, typography: typography, title: "Inbox", summary: "Your latest conversations.")
            default:
                WorkspaceEntityListLiveScreen(context: context, module: module, mode: liveMode, theme: theme, typography: typography)
            }
        } else {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: module.title,
                        summary: module.subtitle,
                        theme: theme,
                        typography: typography,
                        trailingDetail: module.systemImage.replacingOccurrences(of: ".fill", with: "").replacingOccurrences(of: ".", with: " ")
                    )

                    NativeSection(title: "Details", theme: theme) {
                        VStack(spacing: 12) {
                            NativeProfileItemCard(item: .init(id: "module-role", label: "For", value: roleLabel), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "module-focus", label: "About", value: module.subtitle), theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            .navigationTitle(module.title)
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
        }
    }

    private var liveMode: WorkspaceEntityListLiveScreen.Mode? {
        switch (role, module.id) {
        case (.owner, "clients"): return .clients
        case (.owner, "teachers"): return .teachers
        case (.owner, "classes"): return .classes
        case (.owner, "locations"): return .locations
        case (.owner, "marketing"): return .marketing
        case (.owner, "leaderboards"): return .leaderboards
        case (.owner, "store"): return .store
        case (.owner, "invoices"): return .invoices
        case (.owner, "vault"): return .vault
        case (.teacher, "teacher-inbox"): return .teacherInbox
        case (.teacher, "leaderboards"): return .leaderboards
        case (.teacher, "teacher-vault"): return .teacherVault
        case (.teacher, "teacher-invoices"): return .teacherInvoices
        default: return nil
        }
    }

    private var roleLabel: String {
        switch role {
        case .owner: return "Studio owner"
        case .teacher: return "Teacher"
        case .client: return "Client"
        }
    }
}

private struct WorkspaceEntityListLiveScreen: View {
    enum Mode {
        case clients, teachers, classes, locations, marketing, leaderboards, store, invoices, vault, teacherInbox, teacherVault, teacherInvoices
    }

    private enum DetailRoute: Hashable, Identifiable {
        case client(String, String)
        case teacher(String, String)
        case classType(String, String)
        case location(String, String)
        case invoice(String, String)
        case storeProduct(String, String)
        case vaultCourse(String, String)
        case campaign(String, String)
        case automation(String, String)
        case leaderboard(String, String)

        var id: String {
            switch self {
            case let .client(id, _): return "client-\(id)"
            case let .teacher(id, _): return "teacher-\(id)"
            case let .classType(id, _): return "class-\(id)"
            case let .location(id, _): return "location-\(id)"
            case let .invoice(id, _): return "invoice-\(id)"
            case let .storeProduct(id, _): return "store-\(id)"
            case let .vaultCourse(id, _): return "vault-\(id)"
            case let .campaign(id, _): return "campaign-\(id)"
            case let .automation(id, _): return "automation-\(id)"
            case let .leaderboard(id, _): return "leaderboard-\(id)"
            }
        }

        var title: String {
            switch self {
            case let .client(_, title), let .teacher(_, title), let .classType(_, title), let .location(_, title), let .invoice(_, title), let .storeProduct(_, title), let .vaultCourse(_, title), let .campaign(_, title), let .automation(_, title), let .leaderboard(_, title):
                return title
            }
        }
    }

    let context: NativeAuthenticatedContext
    let module: NativeModuleCard
    let mode: Mode
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var entityStore: WorkspaceEntityListStore
    @StateObject private var vaultStore: TeacherVaultStore
    @StateObject private var invoiceStore: TeacherInvoicesStore
    @State private var selectedDetail: DetailRoute?

    init(context: NativeAuthenticatedContext, module: NativeModuleCard, mode: Mode, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.module = module
        self.mode = mode
        self.theme = theme
        self.typography = typography
        _entityStore = StateObject(wrappedValue: WorkspaceEntityListStore(baseURL: context.baseURL, token: context.token, moduleId: module.id))
        _vaultStore = StateObject(wrappedValue: TeacherVaultStore(baseURL: context.baseURL, token: context.token))
        _invoiceStore = StateObject(wrappedValue: TeacherInvoicesStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: isLoading, errorMessage: errorMessage, theme: theme, typography: typography, retry: {
            await load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if mode == .teacherVault {
                        let snapshot = vaultStore.snapshot ?? NativePreviewDataFactory.clientVault()
                        NativeHeroCard(
                            eyebrow: "Workspace",
                            title: "Vault",
                            summary: snapshot.continueSubtitle,
                            theme: theme,
                            typography: typography,
                            trailingDetail: countLabel(for: snapshot.library.count)
                        )

                        NativeSection(title: "Courses", theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(snapshot.library) { course in
                                    Button {
                                        selectedDetail = .vaultCourse(course.id, course.title)
                                    } label: {
                                        NativeLibraryCardView(item: course, theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    } else {
                        let snapshot = invoiceStore.snapshot ?? entityStore.snapshot ?? fallbackSnapshot
                        NativeHeroCard(
                            eyebrow: "Workspace",
                            title: snapshot.title,
                            summary: snapshot.summary,
                            theme: theme,
                            typography: typography,
                            trailingDetail: countLabel(for: snapshot.rows.count)
                        )

                        NativeSection(title: sectionTitle, theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(snapshot.rows) { row in
                                    Button {
                                        selectedDetail = detailRoute(for: row)
                                    } label: {
                                        NativeEntityListRowCard(row: row, theme: theme, typography: typography)
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(detailRoute(for: row) == nil)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(module.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .navigationDestination(item: $selectedDetail) { route in
            switch route {
            case let .client(id, title):
                ClientEntityDetailLiveScreen(context: context, clientId: id, titleFallback: title, theme: theme, typography: typography)
            case let .teacher(id, title):
                TeacherEntityDetailLiveScreen(context: context, teacherId: id, titleFallback: title, theme: theme, typography: typography)
            case let .classType(id, title):
                ClassTypeEntityDetailLiveScreen(context: context, classTypeId: id, titleFallback: title, theme: theme, typography: typography)
            case let .location(id, title):
                LocationEntityDetailLiveScreen(context: context, locationId: id, titleFallback: title, theme: theme, typography: typography)
            case let .invoice(id, title):
                InvoiceEntityDetailLiveScreen(context: context, invoiceId: id, titleFallback: title, theme: theme, typography: typography)
            case let .storeProduct(id, title):
                StoreProductEntityDetailLiveScreen(context: context, studioProductId: id, titleFallback: title, theme: theme, typography: typography)
            case let .vaultCourse(id, title):
                VaultCourseEntityDetailLiveScreen(context: context, courseId: id, titleFallback: title, theme: theme, typography: typography)
            case let .campaign(id, title):
                CampaignEntityDetailLiveScreen(context: context, campaignId: id, titleFallback: title, theme: theme, typography: typography)
            case let .automation(id, title):
                AutomationEntityDetailLiveScreen(context: context, automationId: id, titleFallback: title, theme: theme, typography: typography)
            case let .leaderboard(id, title):
                LeaderboardEntityDetailLiveScreen(context: context, leaderboardId: id, titleFallback: title, theme: theme, typography: typography)
            }
        }
        .task { await loadIfNeeded() }
    }

    private var isLoading: Bool {
        switch mode {
        case .teacherVault: return vaultStore.isLoading
        case .teacherInvoices: return invoiceStore.isLoading
        default: return entityStore.isLoading
        }
    }

    private var errorMessage: String? {
        switch mode {
        case .teacherVault: return vaultStore.errorMessage
        case .teacherInvoices: return invoiceStore.errorMessage
        default: return entityStore.errorMessage
        }
    }

    private func load() async {
        switch mode {
        case .teacherVault:
            await vaultStore.load()
        case .teacherInvoices:
            await invoiceStore.load()
        default:
            await entityStore.load()
        }
    }

    private func loadIfNeeded() async {
        switch mode {
        case .teacherVault:
            if vaultStore.snapshot == nil { await vaultStore.load() }
        case .teacherInvoices:
            if invoiceStore.snapshot == nil { await invoiceStore.load() }
        case .clients, .teachers, .classes, .locations, .marketing, .leaderboards, .store, .invoices, .vault, .teacherInbox:
            if entityStore.snapshot == nil { await entityStore.load() }
        }
    }

    private var fallbackSnapshot: NativeEntityListSnapshot {
        NativeEntityListSnapshot(title: module.title, summary: module.subtitle, rows: [])
    }

    private var sectionTitle: String {
        switch mode {
        case .teacherVault: return "Courses"
        case .teacherInbox: return "Threads"
        default: return "All"
        }
    }

    private func countLabel(for count: Int) -> String {
        switch mode {
        case .clients: return count == 1 ? "1 client" : "\(count) clients"
        case .teachers: return count == 1 ? "1 teacher" : "\(count) teachers"
        case .classes: return count == 1 ? "1 type" : "\(count) types"
        case .locations: return count == 1 ? "1 location" : "\(count) locations"
        case .marketing: return count == 1 ? "1 item" : "\(count) items"
        case .leaderboards: return count == 1 ? "1 leaderboard" : "\(count) leaderboards"
        case .store: return count == 1 ? "1 product" : "\(count) products"
        case .invoices: return count == 1 ? "1 invoice" : "\(count) invoices"
        case .vault: return count == 1 ? "1 course" : "\(count) courses"
        case .teacherInbox: return count == 1 ? "1 thread" : "\(count) threads"
        case .teacherVault: return count == 1 ? "1 course" : "\(count) courses"
        case .teacherInvoices: return count == 1 ? "1 invoice" : "\(count) invoices"
        }
    }

    private func detailRoute(for row: NativeEntityListRow) -> DetailRoute? {
        switch mode {
        case .clients:
            return .client(row.id, row.title)
        case .teachers:
            return .teacher(row.id, row.title)
        case .classes:
            return .classType(row.id, row.title)
        case .locations:
            return .location(row.id, row.title)
        case .store:
            return .storeProduct(row.id, row.title)
        case .invoices, .teacherInvoices:
            return .invoice(row.id, row.title)
        case .vault:
            return .vaultCourse(row.id, row.title)
        case .marketing:
            if row.id.hasPrefix("campaign-") {
                return .campaign(String(row.id.dropFirst("campaign-".count)), row.title)
            }
            if row.id.hasPrefix("automation-") {
                return .automation(String(row.id.dropFirst("automation-".count)), row.title)
            }
            return nil
        case .leaderboards:
            return .leaderboard(row.id, row.title)
        default:
            return nil
        }
    }
}

private struct ClientEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let clientId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientDetailStore

    init(context: NativeAuthenticatedContext, clientId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.clientId = clientId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientDetailStore(baseURL: context.baseURL, token: context.token, clientId: clientId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct TeacherEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let teacherId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherDetailStore

    init(context: NativeAuthenticatedContext, teacherId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.teacherId = teacherId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherDetailStore(baseURL: context.baseURL, token: context.token, teacherId: teacherId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct ClassTypeEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let classTypeId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClassTypeDetailStore

    init(context: NativeAuthenticatedContext, classTypeId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.classTypeId = classTypeId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClassTypeDetailStore(baseURL: context.baseURL, token: context.token, classTypeId: classTypeId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct LocationEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let locationId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: LocationDetailStore

    init(context: NativeAuthenticatedContext, locationId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.locationId = locationId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: LocationDetailStore(baseURL: context.baseURL, token: context.token, locationId: locationId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct InvoiceEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let invoiceId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: InvoiceDetailStore

    init(context: NativeAuthenticatedContext, invoiceId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.invoiceId = invoiceId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: InvoiceDetailStore(baseURL: context.baseURL, token: context.token, invoiceId: invoiceId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct StoreProductEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let studioProductId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: StoreProductDetailStore

    init(context: NativeAuthenticatedContext, studioProductId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.studioProductId = studioProductId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: StoreProductDetailStore(baseURL: context.baseURL, token: context.token, studioProductId: studioProductId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct VaultCourseEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let courseId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: VaultCourseDetailStore

    init(context: NativeAuthenticatedContext, courseId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.courseId = courseId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: VaultCourseDetailStore(baseURL: context.baseURL, token: context.token, courseId: courseId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct CampaignEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let campaignId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: CampaignDetailStore

    init(context: NativeAuthenticatedContext, campaignId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.campaignId = campaignId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: CampaignDetailStore(baseURL: context.baseURL, token: context.token, campaignId: campaignId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct AutomationEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let automationId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: AutomationDetailStore

    init(context: NativeAuthenticatedContext, automationId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.automationId = automationId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: AutomationDetailStore(baseURL: context.baseURL, token: context.token, automationId: automationId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct LeaderboardEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let leaderboardId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: LeaderboardDetailStore

    init(context: NativeAuthenticatedContext, leaderboardId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.leaderboardId = leaderboardId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: LeaderboardDetailStore(baseURL: context.baseURL, token: context.token, leaderboardId: leaderboardId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct EntityDetailScaffold: View {
    let snapshot: NativeEntityDetailSnapshot?
    let isLoading: Bool
    let errorMessage: String?
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    let retry: @Sendable () async -> Void

    var body: some View {
        NativeLoadableContainer(isLoading: isLoading, errorMessage: errorMessage, theme: theme, typography: typography, retry: retry) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: snapshot?.title ?? titleFallback,
                        summary: snapshot?.summary ?? "Loading details…",
                        theme: theme,
                        typography: typography,
                        trailingDetail: nil
                    )

                    if let snapshot {
                        if !snapshot.metrics.isEmpty {
                            NativeSection(title: "Overview", theme: theme) {
                                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                    ForEach(snapshot.metrics) { metric in
                                        NativeMetricPanelCard(metric: metric, theme: theme, typography: typography)
                                    }
                                }
                            }
                        }

                        if !snapshot.items.isEmpty {
                            NativeSection(title: "Details", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(snapshot.items) { item in
                                        NativeProfileItemCard(item: item, theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                }
                            }
                        }

                        if !snapshot.rows.isEmpty {
                            NativeSection(title: snapshot.sectionTitle, theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(snapshot.rows) { row in
                                        NativeEntityListRowCard(row: row, theme: theme, typography: typography)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(snapshot?.title ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }
}

private struct NativeEntityListRowCard: View {
    let row: NativeEntityListRow
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.title)
                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(row.subtitle)
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                Spacer()
                if let badge = row.badge {
                    Text(badge)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color(studioHex: theme.subtleColorHex))
                        .clipShape(Capsule())
                }
            }
            Text(row.detail)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

struct ClientVaultDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let course: NativeLibraryCard
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultDetailStore
    @State private var selectedLesson: ClientVaultLessonSnapshot?

    init(context: NativeAuthenticatedContext, course: NativeLibraryCard, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.course = course
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientVaultDetailStore(baseURL: context.baseURL, token: context.token, courseId: course.id))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    let snapshot = store.snapshot
                    NativeHeroCard(
                        eyebrow: "Vault course",
                        title: snapshot?.title ?? course.title,
                        summary: snapshot?.summary ?? course.subtitle,
                        theme: theme,
                        typography: typography,
                        trailingDetail: snapshot?.progressSummary ?? course.progressLabel
                    )

                    if let continueLabel = snapshot?.continueLabel, !continueLabel.isEmpty {
                        NativeSection(title: "Continue", theme: theme) {
                            NativeProfileItemCard(
                                item: .init(id: "continue-lesson", label: "Next lesson", value: continueLabel),
                                theme: theme
                            )
                            .environment(\.nativeTypography, typography)
                        }
                    }

                    if let modules = snapshot?.modules, !modules.isEmpty {
                        NativeSection(title: "Modules", theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(modules) { module in
                                    ClientVaultModuleCard(
                                        module: module,
                                        theme: theme,
                                        typography: typography,
                                        onOpenLesson: { selectedLesson = $0 }
                                    )
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            .navigationDestination(item: $selectedLesson) { lesson in
                ClientVaultLessonDetailScreen(lesson: lesson, theme: theme, typography: typography)
            }
        }
        .navigationTitle(store.snapshot?.title ?? course.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct ClientVaultModuleCard: View {
    let module: ClientVaultModuleSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenLesson: ((ClientVaultLessonSnapshot) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(module.title)
                .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Text(module.subtitle)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            VStack(spacing: 10) {
                ForEach(module.lessons) { lesson in
                    Button {
                        onOpenLesson?(lesson)
                    } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Circle()
                                .fill(Color(studioHex: lesson.isCompleted ? theme.primaryColorHex : theme.subtleColorHex))
                                .frame(width: 10, height: 10)
                                .padding(.top, 6)

                            VStack(alignment: .leading, spacing: 4) {
                                Text(lesson.title)
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                                Text(lesson.subtitle)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))

                                if let stateLabel = lesson.stateLabel, !stateLabel.isEmpty {
                                    Text(stateLabel)
                                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(Color(studioHex: theme.canvasColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

private struct ClientVaultLessonDetailScreen: View {
    let lesson: ClientVaultLessonSnapshot
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Lesson",
                    title: lesson.title,
                    summary: lesson.description ?? lesson.subtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: lesson.stateLabel
                )

                NativeSection(title: "Content", theme: theme) {
                    VStack(spacing: 12) {
                        NativeProfileItemCard(item: .init(id: "content-type", label: "Type", value: lesson.contentType.capitalized), theme: theme)
                            .environment(\.nativeTypography, typography)
                        if let videoDuration = lesson.videoDuration {
                            NativeProfileItemCard(item: .init(id: "duration", label: "Duration", value: "\(videoDuration / 60) min"), theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                        NativeProfileItemCard(item: .init(id: "available", label: "Available", value: contentSummary), theme: theme)
                            .environment(\.nativeTypography, typography)
                    }
                }

                if !lesson.resources.isEmpty {
                    NativeSection(title: "Resources", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(lesson.resources) { resource in
                                if let url = URL(string: resource.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(
                                            item: .init(id: resource.id, label: resource.type.capitalized, value: resource.title),
                                            theme: theme
                                        )
                                        .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
        .navigationTitle(lesson.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }

    private var contentSummary: String {
        var parts: [String] = []
        if lesson.hasVideo { parts.append("Video") }
        if lesson.hasTextContent { parts.append("Text") }
        if lesson.hasPdf { parts.append("PDF") }
        if parts.isEmpty { return "Lesson details available" }
        return parts.joined(separator: " • ")
    }
}

struct LiveProfileScreen: View {
    let role: AppRole
    let user: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let appLinks: AppLinks?
    let theme: StudioTheme
    let typography: StudioTypography
    let onSignOut: (() -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                ProfileRootScreen(
                    snapshot: snapshot,
                    theme: theme,
                    typography: typography
                )

                if let supportSectionItems, !supportSectionItems.isEmpty {
                    NativeSection(title: "Help & policies", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(supportSectionItems) { item in
                                if let url = URL(string: item.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(item: .init(id: item.id, label: item.label, value: item.value), theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }

                if let webSectionItems, !webSectionItems.isEmpty {
                    NativeSection(title: "On the web", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(webSectionItems) { item in
                                if let url = URL(string: item.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(item: .init(id: item.id, label: item.label, value: item.value), theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }

                if let onSignOut {
                    Button(action: onSignOut) {
                        Text("Sign out")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Color(studioHex: theme.primaryColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 28)
                }
            }
            .padding(.top, 28)
        }
    }

    private var snapshot: ProfileSnapshot {
        let fullName = [user?.firstName, user?.lastName]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        let displayName = fullName.isEmpty ? "Account" : fullName
        let studioName = user?.studio.name ?? appMetadata?.appDisplayName ?? "Current"
        let support = appMetadata?.supportEmail ?? "admin@thecurrent.app"

        switch role {
        case .owner:
            return ProfileSnapshot(
                title: displayName,
                summary: "Your studio, your way.",
                items: [
                    .init(id: "owner-account", label: "Account", value: user?.email ?? ""),
                    .init(id: "owner-studio", label: "Studio", value: studioName),
                    .init(id: "owner-support", label: "Support", value: support),
                    .init(id: "owner-brand", label: "Branding", value: "Colours, fonts, logos"),
                ],
                actions: [
                    .init(title: "Customise your brand", subtitle: "Make it yours"),
                    .init(title: "Studio settings", subtitle: "Features, integrations, and more"),
                ]
            )
        case .teacher:
            return ProfileSnapshot(
                title: displayName,
                summary: "Your teaching hub.",
                items: [
                    .init(id: "teacher-account", label: "Account", value: user?.email ?? ""),
                    .init(id: "teacher-studio", label: "Studio", value: studioName),
                    .init(id: "teacher-support", label: "Support", value: support),
                ],
                actions: [
                    .init(title: "Update availability", subtitle: "Let your studio know when you're free"),
                    .init(title: "Notifications", subtitle: "Stay on top of classes and messages"),
                ]
            )
        case .client:
            return ProfileSnapshot(
                title: displayName,
                summary: "Your account and membership.",
                items: [
                    .init(id: "client-account", label: "Account", value: user?.email ?? ""),
                    .init(id: "client-studio", label: "Studio", value: studioName),
                    .init(id: "client-credits", label: "Credits", value: user?.credits.map(String.init) ?? "0"),
                ],
                actions: [
                    .init(title: "Payment methods", subtitle: "Manage how you pay"),
                    .init(title: "Preferences", subtitle: "Notifications and personal info"),
                ]
            )
        }
    }

    private var supportSectionItems: [ProfileLinkItem]? {
        var items: [ProfileLinkItem] = []
        if let supportEmail = appMetadata?.supportEmail, !supportEmail.isEmpty {
            items.append(.init(id: "support-email", label: "Email support", value: supportEmail, url: "mailto:\(supportEmail)"))
        }
        if let supportURL = appMetadata?.supportUrl, !supportURL.isEmpty {
            items.append(.init(id: "support-url", label: "Support centre", value: supportURL, url: supportURL))
        }
        if let privacyURL = appMetadata?.privacyPolicyUrl, !privacyURL.isEmpty {
            items.append(.init(id: "privacy-url", label: "Privacy policy", value: "View policy", url: privacyURL))
        }
        if let termsURL = appMetadata?.termsUrl, !termsURL.isEmpty {
            items.append(.init(id: "terms-url", label: "Terms", value: "View terms", url: termsURL))
        }
        return items.isEmpty ? nil : items
    }

    private var webSectionItems: [ProfileLinkItem]? {
        guard let appLinks else { return nil }
        let accountDeletionUrl = appLinks.accountDeletionUrl ?? "\(appLinks.accountUrl)?source=mobile&intent=deletion-request"
        switch role {
        case .client:
            return [
                .init(id: "web-account", label: "Account", value: "Open your account on web", url: appLinks.accountUrl),
                .init(id: "web-account-deletion", label: "Account deletion request", value: "Open account settings", url: accountDeletionUrl),
                .init(id: "web-booking", label: "Booking", value: "Book through the web app", url: appLinks.bookingUrl),
            ]
        case .owner, .teacher:
            return [
                .init(id: "web-booking", label: "Booking flow", value: "Open the public booking flow", url: appLinks.bookingUrl),
                .init(id: "web-account", label: "Client account", value: "Open the account experience", url: appLinks.accountUrl),
                .init(id: "web-account-deletion", label: "Account deletion request", value: "Open account settings", url: accountDeletionUrl),
            ]
        }
    }
}

private struct ProfileLinkItem: Identifiable {
    let id: String
    let label: String
    let value: String
    let url: String
}

struct TeacherGrowthLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherGrowthStore
    @State private var selectedTrack: NativeLibraryCard?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherGrowthStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                if let response = store.response {
                    TeacherGrowthContentScreen(
                        response: response,
                        theme: theme,
                        typography: typography,
                        onOpenTrack: { selectedTrack = $0 }
                    )
                    .navigationDestination(item: $selectedTrack) { track in
                        TeacherGrowthTrackDetailScreen(track: track, response: response, theme: theme, typography: typography)
                    }
                } else {
                    GrowthAcademyRootScreen(snapshot: store.snapshot ?? NativePreviewDataFactory.teacherGrowthAcademy(), theme: theme, typography: typography, onOpenTrack: { selectedTrack = $0 })
                }
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct TeacherClassFlowsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherClassFlowsStore
    @State private var selectedFlow: NativeLibraryCard?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherClassFlowsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                ClassFlowsRootScreen(
                    snapshot: store.snapshot ?? NativePreviewDataFactory.teacherClassFlows(),
                    theme: theme,
                    typography: typography,
                    onOpenFlow: { selectedFlow = $0 }
                )
                .navigationDestination(item: $selectedFlow) { flow in
                    TeacherClassFlowDetailLiveScreen(
                        context: context,
                        contentId: flow.id,
                        titleFallback: flow.title,
                        theme: theme,
                        typography: typography
                    )
                }
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct TeacherGrowthContentScreen: View {
    let response: MobileSocialResponse
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenTrack: (NativeLibraryCard) -> Void

    var body: some View {
        let snapshot = NativeLiveMapper.teacherGrowth(from: response)
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                GrowthAcademyRootScreen(snapshot: snapshot, theme: theme, typography: typography, onOpenTrack: onOpenTrack)

                NativeSection(title: "Performance", theme: theme) {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        NativeMetricPanelCard(metric: .init(id: "accounts", title: "Accounts", value: "\(response.stats.totalAccounts)", detail: "Connected profiles", tone: .calm), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "flows", title: "Flows", value: "\(response.stats.activeFlows)", detail: "Active automations", tone: .active), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "clicks", title: "Clicks", value: "\(response.stats.totalTrackingClicks)", detail: "\(response.stats.totalTrackingConversions) conversions", tone: .calm), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "training", title: "Training", value: "\(response.training.completedModules)/\(max(response.training.totalModules, 1))", detail: "\(response.training.averageWatchedPercent)% watched", tone: .active), theme: theme, typography: typography)
                    }
                }

                if let active = response.homework.active {
                    NativeSection(title: "Active homework", theme: theme) {
                        NativeProfileItemCard(
                            item: .init(
                                id: active.id,
                                label: active.homework.title,
                                value: active.fullTrackingUrl ?? active.trackingCode ?? active.homework.categoryName
                            ),
                            theme: theme
                        )
                        .environment(\.nativeTypography, typography)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
    }
}

private struct TeacherGrowthTrackDetailScreen: View {
    let track: NativeLibraryCard
    let response: MobileSocialResponse
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: track.category,
                    title: track.title,
                    summary: track.subtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: track.progressLabel
                )

                NativeSection(title: "Signal", theme: theme) {
                    VStack(spacing: 12) {
                        NativeProfileItemCard(item: .init(id: "unread", label: "Unread conversations", value: "\(response.stats.unreadConversations)"), theme: theme)
                            .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "revenue", label: "Tracked revenue", value: formattedCurrency(response.stats.totalTrackingRevenue)), theme: theme)
                            .environment(\.nativeTypography, typography)
                        NativeProfileItemCard(item: .init(id: "homework", label: "Homework completed", value: "\(response.homework.totals.completed)"), theme: theme)
                            .environment(\.nativeTypography, typography)
                    }
                }

                if let matchingTrend = response.trending.first(where: { $0.id == track.id }) {
                    NativeSection(title: "Trending detail", theme: theme) {
                        VStack(spacing: 12) {
                            NativeProfileItemCard(item: .init(id: "creator", label: "Creator", value: matchingTrend.creatorUsername), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "views", label: "Views", value: "\(matchingTrend.viewCount)"), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "engagement", label: "Engagement", value: "\(Int(matchingTrend.engagementRate.rounded()))%"), theme: theme)
                                .environment(\.nativeTypography, typography)
                            Link(destination: URL(string: matchingTrend.postUrl) ?? URL(string: "https://www.thecurrent.app")!) {
                                Label("Open source post", systemImage: "arrow.up.right.square")
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
        .navigationTitle(track.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }
}

private struct TeacherClassFlowDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let contentId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClassFlowDetailStore

    init(context: NativeAuthenticatedContext, contentId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.contentId = contentId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClassFlowDetailStore(baseURL: context.baseURL, token: context.token, contentId: contentId))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if let response = store.response {
                        NativeHeroCard(
                            eyebrow: response.content.category.name,
                            title: response.content.title,
                            summary: response.content.description ?? response.content.type.capitalized,
                            theme: theme,
                            typography: typography,
                            trailingDetail: response.content.difficulty.capitalized
                        )

                        NativeSection(title: "Availability", theme: theme) {
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                NativeMetricPanelCard(metric: .init(id: "video", title: "Video", value: response.content.resourceAvailability.video ? "Yes" : "No", detail: "Playback", tone: response.content.resourceAvailability.video ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "pdf", title: "PDF", value: response.content.resourceAvailability.pdf ? "Yes" : "No", detail: "Reference sheet", tone: response.content.resourceAvailability.pdf ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "article", title: "Article", value: response.content.resourceAvailability.article ? "Yes" : "No", detail: "Written guidance", tone: response.content.resourceAvailability.article ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "progress", title: "Progress", value: "\(response.progress?.progressPercent ?? 0)%", detail: response.progress?.isCompleted == true ? "Completed" : "In progress", tone: response.progress?.isCompleted == true ? .active : .calm), theme: theme, typography: typography)
                            }
                        }

                        if let articlePreview = response.content.articlePreview, !articlePreview.isEmpty {
                            NativeSection(title: "Preview", theme: theme) {
                                Text(articlePreview)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(16)
                                    .background(Color(studioHex: theme.surfaceColorHex))
                                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                            }
                        }

                        if !response.relatedContent.isEmpty {
                            NativeSection(title: "Related", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(response.relatedContent.prefix(6)) { item in
                                        NativeLibraryCardView(
                                            item: .init(
                                                id: item.id,
                                                category: item.difficulty.capitalized,
                                                title: item.title,
                                                subtitle: item.description ?? item.type.capitalized,
                                                progressLabel: classFlowProgressLabel(for: item.progress)
                                            ),
                                            theme: theme
                                        )
                                        .environment(\.nativeTypography, typography)
                                    }
                                }
                            }
                        }
                    } else {
                        NativeHeroCard(
                            eyebrow: "Class Flow",
                            title: titleFallback,
                            summary: "Loading content…",
                            theme: theme,
                            typography: typography,
                            trailingDetail: nil
                        )
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(store.response?.content.title ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.response == nil { await store.load() } }
    }
}

private func formattedCurrency(_ value: Double) -> String {
    let formatter = NumberFormatter()
    formatter.numberStyle = .currency
    formatter.currencyCode = "GBP"
    formatter.maximumFractionDigits = 0
    return formatter.string(from: NSNumber(value: value)) ?? String(format: "£%.0f", value)
}

private func classFlowProgressLabel(for progress: MobileClassFlowProgress?) -> String? {
    guard let progress else { return nil }
    if progress.isCompleted {
        return "Completed"
    }
    if progress.progressPercent > 0 {
        return "\(progress.progressPercent)% complete"
    }
    return nil
}

private struct NativeLoadableContainer<Content: View>: View {
    let isLoading: Bool
    let errorMessage: String?
    let theme: StudioTheme
    let typography: StudioTypography
    let retry: () async -> Void
    @ViewBuilder let content: Content

    var body: some View {
        ZStack {
            content
            if isLoading {
                ProgressView()
                    .tint(Color(studioHex: theme.primaryColorHex))
                    .controlSize(.large)
            }
        }
        .overlay(alignment: .top) {
            if let errorMessage, !errorMessage.isEmpty {
                HStack(spacing: 12) {
                    Text(errorMessage)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Spacer()
                    Button("Retry") {
                        Task { await retry() }
                    }
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .buttonStyle(.plain)
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                }
                .padding(14)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .shadow(color: Color.black.opacity(0.08), radius: 8, x: 0, y: 2)
                .padding(.horizontal, 20)
                .padding(.top, 12)
            }
        }
    }
}

private struct InboxThreadListScreen: View {
    let snapshot: InboxSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenThread: (NativeConversationPreview) -> Void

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

                NativeSection(title: "Threads", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.threads) { thread in
                            Button {
                                onOpenThread(thread)
                            } label: {
                                NativeConversationCard(thread: thread, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

private struct NativeThreadMessageBubble: View {
    let message: NativeThreadMessage
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: message.isOutgoing ? .trailing : .leading, spacing: 6) {
            Text(message.senderLabel)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Text(message.body)
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(message.isOutgoing ? .white : Color(studioHex: theme.textPrimaryHex))
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
                .background(message.isOutgoing ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .stroke(message.isOutgoing ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                )
            Text("\(message.channelLabel) • \(message.timestampLabel)")
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(maxWidth: .infinity, alignment: message.isOutgoing ? .trailing : .leading)
    }
}

struct NativeDayNavigator: View {
    @Binding var selectedDate: Date
    let theme: StudioTheme
    let typography: StudioTypography
    let onSelectDate: (Date) async -> Void

    private var calendar: Calendar { .current }

    private var visibleDates: [Date] {
        (-2...2).compactMap { calendar.date(byAdding: .day, value: $0, to: selectedDate) }
    }

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                Button {
                    shift(by: -1)
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .frame(width: 38, height: 38)
                        .background(
                            Circle()
                                .fill(Color(studioHex: theme.surfaceColorHex))
                                .overlay(
                                    Circle()
                                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)

                Spacer()

                VStack(spacing: 2) {
                    Text(monthLabel(for: selectedDate))
                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(daySummaryLabel(for: selectedDate))
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }

                Spacer()

                Button {
                    shift(by: 1)
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .frame(width: 38, height: 38)
                        .background(
                            Circle()
                                .fill(Color(studioHex: theme.surfaceColorHex))
                                .overlay(
                                    Circle()
                                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(visibleDates, id: \.self) { date in
                        Button {
                            select(date)
                        } label: {
                            VStack(spacing: 4) {
                                Text(shortWeekdayLabel(for: date))
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                Text(dayNumberLabel(for: date))
                                    .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                            }
                            .foregroundStyle(isSelected(date) ? Color.white : Color(studioHex: theme.textPrimaryHex))
                            .frame(width: 60, height: 64)
                            .background(
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .fill(isSelected(date) ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                                            .stroke(isSelected(date) ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                    )
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 20)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 20)
        .padding(.bottom, 12)
    }

    private func shift(by days: Int) {
        guard let next = calendar.date(byAdding: .day, value: days, to: selectedDate) else { return }
        select(next)
    }

    private func select(_ date: Date) {
        selectedDate = date
        Task { await onSelectDate(date) }
    }

    private func isSelected(_ date: Date) -> Bool {
        calendar.isDate(date, inSameDayAs: selectedDate)
    }

    private func monthLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "LLLL yyyy"
        return formatter.string(from: date)
    }

    private func daySummaryLabel(for date: Date) -> String {
        if calendar.isDateInToday(date) {
            return "Today"
        }
        if calendar.isDateInTomorrow(date) {
            return "Tomorrow"
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEEE"
        return formatter.string(from: date)
    }

    private func shortWeekdayLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE"
        return formatter.string(from: date)
    }

    private func dayNumberLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "d"
        return formatter.string(from: date)
    }
}

struct NativeQuickRangeSelector: View {
    @Binding var selectedDays: Int
    let theme: StudioTheme
    let typography: StudioTypography
    let options: [Int]
    let onSelect: (Int) async -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(options, id: \.self) { days in
                    Button {
                        selectedDays = days
                        Task { await onSelect(days) }
                    } label: {
                        Text(label(for: days))
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(selectedDays == days ? Color.white : Color(studioHex: theme.textPrimaryHex))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(
                                Capsule(style: .continuous)
                                    .fill(selectedDays == days ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                                    .overlay(
                                        Capsule(style: .continuous)
                                            .stroke(selectedDays == days ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                    )
                            )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 20)
        }
        .padding(.top, 20)
        .padding(.bottom, 8)
    }

    private func label(for days: Int) -> String {
        switch days {
        case 1: return "Today"
        case 7: return "7d"
        case 30: return "30d"
        default: return "\(days)d"
        }
    }
}

private struct NativeRecentBookingCard: View {
    let booking: MobileScheduleDetailRecentBooking
    let theme: StudioTheme
    let typography: StudioTypography
    let isUpdating: Bool
    let onStatusChange: ((String) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(booking.client.firstName) \(booking.client.lastName)")
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            if !booking.client.email.isEmpty {
                Text(booking.client.email)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }

            HStack {
                Text(booking.status.replacingOccurrences(of: "_", with: " ").capitalized)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                Spacer()
                Text(NativeLiveMapper.relativeTime(booking.createdAt))
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }

            if let onStatusChange {
                HStack(spacing: 8) {
                    if booking.status != "COMPLETED" {
                        NativeAttendanceButton(
                            title: "Check in",
                            systemImage: "checkmark.circle.fill",
                            tone: .active,
                            isBusy: isUpdating,
                            theme: theme,
                            action: { onStatusChange("COMPLETED") }
                        )
                    }
                    if booking.status != "NO_SHOW" {
                        NativeAttendanceButton(
                            title: "No show",
                            systemImage: "xmark.circle.fill",
                            tone: .warning,
                            isBusy: isUpdating,
                            theme: theme,
                            action: { onStatusChange("NO_SHOW") }
                        )
                    }
                    if booking.status != "CONFIRMED" {
                        NativeAttendanceButton(
                            title: "Undo",
                            systemImage: "arrow.uturn.backward.circle.fill",
                            tone: .calm,
                            isBusy: isUpdating,
                            theme: theme,
                            action: { onStatusChange("CONFIRMED") }
                        )
                    }
                }
            }
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

private struct NativeAttendanceButton: View {
    let title: String
    let systemImage: String
    let tone: NativeStatusTone
    let isBusy: Bool
    let theme: StudioTheme
    let action: () -> Void

    private var color: Color {
        switch tone {
        case .active:
            return Color(studioHex: theme.primaryColorHex)
        case .warning:
            return Color.orange
        case .calm:
            return Color(studioHex: theme.textMutedHex)
        }
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if isBusy {
                    ProgressView()
                        .controlSize(.small)
                        .tint(color)
                } else {
                    Image(systemName: systemImage)
                }
                Text(isBusy ? "Saving" : title)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(color.opacity(0.12))
            .clipShape(Capsule(style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(isBusy)
    }
}

private struct NativeComposerBar: View {
    let role: AppRole
    let availableChannels: [NativeInboxChannel]
    @Binding var selectedChannel: NativeInboxChannel
    @Binding var subject: String
    @Binding var message: String
    @FocusState.Binding var isComposerFocused: Bool
    let isSending: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let onSend: () async -> Void

    var body: some View {
        VStack(spacing: 12) {
            if availableChannels.count > 1 {
                Picker("Channel", selection: $selectedChannel) {
                    ForEach(availableChannels) { channel in
                        Text(channel.title).tag(channel)
                    }
                }
                .pickerStyle(.segmented)
            }

            if selectedChannel == .email && role != .client {
                TextField("Subject", text: $subject)
                    .textFieldStyle(.plain)
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .focused($isComposerFocused)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )
            }

            HStack(alignment: .bottom, spacing: 12) {
                TextField(role == .client ? "Message your studio" : "Write a message", text: $message, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .focused($isComposerFocused)
                    .lineLimit(1 ... 5)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 22, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )

                Button {
                    Task { await onSend() }
                } label: {
                    if isSending {
                        ProgressView()
                            .tint(.white)
                            .frame(width: 52, height: 52)
                    } else {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 52, height: 52)
                    }
                }
                .buttonStyle(.plain)
                .background(Color(studioHex: theme.primaryColorHex))
                .clipShape(Circle())
                .disabled(isSending || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(isSending || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.55 : 1)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 14)
        .padding(.bottom, 24)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(Color(studioHex: theme.subtleColorHex))
                .frame(height: 1)
        }
    }
}
#endif
