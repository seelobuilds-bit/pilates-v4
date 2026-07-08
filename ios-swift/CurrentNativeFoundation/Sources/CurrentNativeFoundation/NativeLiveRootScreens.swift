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
    @State private var isShowingAddBooking = false
    @State private var bookingToCancel: MobileScheduleDetailRecentBooking?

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
                                    Button {
                                        isShowingAddBooking = true
                                    } label: {
                                        Label("Add client to class", systemImage: "person.badge.plus")
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                            .frame(maxWidth: .infinity)
                                            .padding(14)
                                            .background(Color(studioHex: theme.primaryColorHex).opacity(0.12))
                                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                    }
                                    .buttonStyle(.plain)

                                    ForEach(recentBookings.prefix(20)) { booking in
                                        NativeRecentBookingCard(
                                            booking: booking,
                                            theme: theme,
                                            typography: typography,
                                            isBusy: store.mutatingBookingId == booking.id,
                                            onCheckIn: {
                                                Task { _ = await store.updateAttendance(bookingId: booking.id, status: "COMPLETED") }
                                            },
                                            onNoShow: {
                                                Task { _ = await store.updateAttendance(bookingId: booking.id, status: "NO_SHOW") }
                                            },
                                            onCancel: {
                                                bookingToCancel = booking
                                            }
                                        )
                                    }
                                }
                            }
                        } else if role == .owner || role == .teacher {
                            NativeSection(title: "Bookings", theme: theme) {
                                Button {
                                    isShowingAddBooking = true
                                } label: {
                                    Label("Add client to class", systemImage: "person.badge.plus")
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                        .frame(maxWidth: .infinity)
                                        .padding(14)
                                        .background(Color(studioHex: theme.primaryColorHex).opacity(0.12))
                                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                }
                                .buttonStyle(.plain)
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
        .toolbar {
            if role == .owner || role == .teacher {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        isShowingAddBooking = true
                    } label: {
                        Image(systemName: "person.badge.plus")
                    }
                }
            }
        }
        .sheet(isPresented: $isShowingAddBooking) {
            StaffBookingSheet(
                context: context,
                session: store.response?.session,
                theme: theme,
                typography: typography,
                isSubmitting: store.isAddingBooking,
                onCancel: { isShowingAddBooking = false },
                onSubmit: { request in
                    let succeeded = await store.addStaffBooking(request)
                    if succeeded {
                        isShowingAddBooking = false
                    }
                }
            )
        }
        .alert(
            "Remove booking?",
            isPresented: Binding(
                get: { bookingToCancel != nil },
                set: { if !$0 { bookingToCancel = nil } }
            )
        ) {
            Button("Keep booking", role: .cancel) {
                bookingToCancel = nil
            }
            Button("Remove", role: .destructive) {
                guard let booking = bookingToCancel else { return }
                bookingToCancel = nil
                Task { _ = await store.cancelStaffBooking(booking.id) }
            }
        } message: {
            Text("This applies the staff cancellation flow and restores a client credit when the booking used one.")
        }
        .task { if store.response == nil { await store.load() } }
    }
}

struct OwnerReportsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerReportsStore
    @State private var selectedDays = 30
    @State private var selectedCurrency: String?
    @State private var selectedLocationId: String?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerReportsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(days: selectedDays, displayCurrency: selectedCurrency, locationId: selectedLocationId)
        }) {
            VStack(spacing: 0) {
                NativeQuickRangeSelector(
                    selectedDays: $selectedDays,
                    theme: theme,
                    typography: typography,
                    options: [7, 30, 90],
                    onSelect: { days in
                        await store.load(days: days, displayCurrency: selectedCurrency, locationId: selectedLocationId)
                    }
                )

                OwnerReportsRootScreen(
                    snapshot: store.snapshot ?? NativePreviewDataFactory.ownerReports(),
                    theme: theme,
                    typography: typography,
                    selectedCurrency: selectedCurrency ?? store.snapshot?.displayCurrency,
                    selectedLocationId: selectedLocationId ?? store.snapshot?.selectedLocationId,
                    onSelectCurrency: { currency in
                        selectedCurrency = currency
                        await store.load(days: selectedDays, displayCurrency: currency, locationId: selectedLocationId)
                    },
                    onSelectLocation: { locationId in
                        selectedLocationId = locationId
                        await store.load(days: selectedDays, displayCurrency: selectedCurrency, locationId: locationId)
                    }
                )
            }
        }
        .task { if store.snapshot == nil { await store.load(days: selectedDays, displayCurrency: selectedCurrency, locationId: selectedLocationId) } }
    }
}

struct TeacherReportsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherReportsStore
    @State private var selectedDays = 30
    @State private var selectedCurrency: String?
    @State private var selectedLocationId: String?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherReportsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(days: selectedDays, displayCurrency: selectedCurrency, locationId: selectedLocationId)
        }) {
            VStack(spacing: 0) {
                NativeQuickRangeSelector(
                    selectedDays: $selectedDays,
                    theme: theme,
                    typography: typography,
                    options: [7, 30, 90],
                    onSelect: { days in
                        await store.load(days: days, displayCurrency: selectedCurrency, locationId: selectedLocationId)
                    }
                )

                OwnerReportsRootScreen(
                    snapshot: store.snapshot ?? NativePreviewDataFactory.ownerReports(),
                    theme: theme,
                    typography: typography,
                    selectedCurrency: selectedCurrency ?? store.snapshot?.displayCurrency,
                    selectedLocationId: selectedLocationId ?? store.snapshot?.selectedLocationId,
                    onSelectCurrency: { currency in
                        selectedCurrency = currency
                        await store.load(days: selectedDays, displayCurrency: currency, locationId: selectedLocationId)
                    },
                    onSelectLocation: { locationId in
                        selectedLocationId = locationId
                        await store.load(days: selectedDays, displayCurrency: selectedCurrency, locationId: locationId)
                    },
                    summary: "Classes, students, attendance, and tracked revenue in \((selectedCurrency ?? store.snapshot?.displayCurrency ?? "GBP").uppercased())."
                )
            }
        }
        .task { if store.snapshot == nil { await store.load(days: selectedDays, displayCurrency: selectedCurrency, locationId: selectedLocationId) } }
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
    @State private var bookingFlowCard: NativeBookingCard?
    @State private var cancellationCard: NativeBookingCard?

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
                ClientBookingsRootScreen(
                    snapshot: store.snapshot ?? NativePreviewDataFactory.clientBookings(),
                    theme: theme,
                    typography: typography,
                    mutatingCardId: store.mutatingCardId,
                    selectedDate: selectedDate,
                    onSelectDate: { date in
                        selectedDate = date
                        await store.load(availableDate: date)
                    },
                    onBookingAction: { card in
                        switch card.actionKind {
                        case .book:
                            bookingFlowCard = card
                        case .cancel:
                            cancellationCard = card
                        case .managePlan, .none:
                            break
                        }
                    }
                )
            }
        }
        .sheet(item: $bookingFlowCard) { card in
            ClientBookingsGuidedFlowScreen(
                card: card,
                theme: theme,
                typography: typography,
                onCancel: {
                    bookingFlowCard = nil
                },
                onConfirm: { selection in
                    Task {
                        _ = await store.book(classSessionId: card.id, selection: selection)
                        if let pendingPaymentSheet = store.pendingPaymentSheet {
                            paymentSheetPayload = pendingPaymentSheet
                        }
                        bookingFlowCard = nil
                        await store.load(availableDate: selectedDate)
                    }
                }
            )
        }
        .alert(
            "Cancel booking?",
            isPresented: Binding(
                get: { cancellationCard != nil },
                set: { if !$0 { cancellationCard = nil } }
            )
        ) {
            Button("Keep booking", role: .cancel) {
                cancellationCard = nil
            }
            Button("Cancel booking", role: .destructive) {
                guard let card = cancellationCard else { return }
                cancellationCard = nil
                Task {
                    _ = await store.cancel(bookingId: card.id)
                    await store.load(availableDate: selectedDate)
                }
            }
        } message: {
            Text("Your studio cancellation policy will be applied. If a credit or refund can be returned, the app will update this booking after cancellation.")
        }
#if os(iOS) && canImport(StripePaymentSheet)
        .sheet(item: $paymentSheetPayload, onDismiss: {
            store.clearPendingPaymentSheet()
            Task { await store.load(availableDate: selectedDate) }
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
}

struct ClientBookingsGuidedFlowScreen: View {
    let card: NativeBookingCard
    let theme: StudioTheme
    let typography: StudioTypography
    let onCancel: () -> Void
    let onConfirm: (NativeClientBookingSelection) -> Void

    @State private var selectedOptionId: String?
    @State private var useCredit: Bool
    @State private var autoRenew: Bool

    init(
        card: NativeBookingCard,
        theme: StudioTheme,
        typography: StudioTypography,
        onCancel: @escaping () -> Void,
        onConfirm: @escaping (NativeClientBookingSelection) -> Void
    ) {
        self.card = card
        self.theme = theme
        self.typography = typography
        self.onCancel = onCancel
        self.onConfirm = onConfirm
        let creditAvailable = (card.availableCredits ?? 0) > 0 || card.futureMembershipCreditAvailable
        _useCredit = State(initialValue: creditAvailable)
        _selectedOptionId = State(initialValue: card.bookingOptions.first(where: \.defaultSelected)?.id ?? card.bookingOptions.first?.id)
        _autoRenew = State(initialValue: false)
    }

    private var selectedOption: NativeClientBookingOption? {
        card.bookingOptions.first { $0.id == selectedOptionId } ?? card.bookingOptions.first
    }

    private var canConfirm: Bool {
        useCredit || selectedOption != nil || card.bookingOptions.isEmpty
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    NativeBookingCardView(card: card, theme: theme, isBusy: false, onAction: nil)
                        .environment(\.nativeTypography, typography)

                    if (card.availableCredits ?? 0) > 0 || card.futureMembershipCreditAvailable {
                        Toggle(isOn: $useCredit) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Use class credit")
                                    .font(.system(size: 16, weight: .semibold))
                                Text(creditDescription)
                                    .font(.system(size: 13))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            }
                        }
                        .toggleStyle(.switch)
                        .padding(16)
                        .background(Color(studioHex: theme.surfaceColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }

                    if !useCredit, !card.bookingOptions.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Select package")
                                .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                            ForEach(card.bookingOptions) { option in
                                Button {
                                    selectedOptionId = option.id
                                    if !option.autoRenewAvailable {
                                        autoRenew = false
                                    }
                                } label: {
                                    HStack(alignment: .top, spacing: 12) {
                                        Image(systemName: selectedOptionId == option.id ? "checkmark.circle.fill" : "circle")
                                            .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                        VStack(alignment: .leading, spacing: 4) {
                                            Text(option.label)
                                                .font(.system(size: 15, weight: .semibold))
                                                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                                            Text(option.description)
                                                .font(.system(size: 13))
                                                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                                .fixedSize(horizontal: false, vertical: true)
                                            Text(priceLabel(for: option))
                                                .font(.system(size: 13, weight: .semibold))
                                                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .padding(16)
                                    .background(Color(studioHex: theme.surfaceColorHex))
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    if !useCredit, selectedOption?.autoRenewAvailable == true {
                        Toggle("Auto-renew this pack", isOn: $autoRenew)
                            .font(.system(size: 15, weight: .semibold))
                            .padding(16)
                            .background(Color(studioHex: theme.surfaceColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                }
                .padding(20)
            }
            .background(Color(studioHex: theme.canvasColorHex))
            .navigationTitle("Book class")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onCancel)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(useCredit ? "Confirm" : "Continue") {
                        onConfirm(selection)
                    }
                    .disabled(!canConfirm)
                }
            }
        }
    }

    private var creditDescription: String {
        if card.futureMembershipCreditAvailable && (card.availableCredits ?? 0) == 0 {
            return "Use one credit from the next membership period."
        }
        let count = card.availableCredits ?? 0
        return "\(count) credit\(count == 1 ? "" : "s") available."
    }

    private var selection: NativeClientBookingSelection {
        if useCredit {
            return NativeClientBookingSelection(useCredit: true)
        }
        guard let option = selectedOption else {
            return NativeClientBookingSelection()
        }
        return NativeClientBookingSelection(
            bookingType: option.mode,
            offerId: option.offerId,
            packSize: option.packSize,
            autoRenew: option.autoRenewAvailable && autoRenew,
            useCredit: false
        )
    }

    private func priceLabel(for option: NativeClientBookingOption) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = option.currency.uppercased()
        let price = formatter.string(from: NSNumber(value: option.totalPrice)) ?? "\(option.totalPrice)"
        if option.mode == "pack" {
            return "\(price) - \(option.credits) credits"
        }
        if option.mode == "recurring" {
            return "\(price) - \(option.credits) credits per cycle"
        }
        return price
    }
}

enum NativeClientBookingStep: String, CaseIterable, Identifiable {
    case selectLocation = "Select location"
    case selectPackage = "Select package"
    case confirm = "Confirm"

    var id: String { rawValue }
}

private enum StaffBookingMode: String, CaseIterable, Identifiable {
    case existingExternal = "existing_external"
    case existingCredit = "existing_credit"
    case existingComp = "existing_comp"
    case guest = "guest"
    case createClient = "create_client"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .existingExternal: return "Paid"
        case .existingCredit: return "Credit"
        case .existingComp: return "Comp"
        case .guest: return "Guest"
        case .createClient: return "New"
        }
    }
}

private struct StaffBookingSheet: View {
    let context: NativeAuthenticatedContext
    let session: MobileScheduleDetailSession?
    let theme: StudioTheme
    let typography: StudioTypography
    let isSubmitting: Bool
    let onCancel: () -> Void
    let onSubmit: (NativeStaffBookingRequest) async -> Void

    @State private var mode: StaffBookingMode = .existingExternal
    @State private var clients: [MobileClientSummary] = []
    @State private var selectedClientId: String?
    @State private var clientName = ""
    @State private var clientEmail = ""
    @State private var clientPhone = ""
    @State private var guestName = ""
    @State private var amountText = ""
    @State private var quantity = 1
    @State private var errorMessage: String?
    @State private var isLoadingClients = false

    private var needsExistingClient: Bool {
        mode == .existingExternal || mode == .existingCredit || mode == .existingComp
    }

    private var canSubmit: Bool {
        if isSubmitting { return false }
        if needsExistingClient { return selectedClientId != nil }
        if mode == .guest { return !guestName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if mode == .createClient {
            return !clientName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && clientEmail.contains("@")
        }
        return true
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Booking type") {
                    Picker("Mode", selection: $mode) {
                        ForEach(StaffBookingMode.allCases) { option in
                            Text(option.title).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                if needsExistingClient {
                    Section("Client") {
                        if isLoadingClients {
                            ProgressView()
                        } else {
                            Picker("Client", selection: $selectedClientId) {
                                Text("Select client").tag(String?.none)
                                ForEach(clients) { client in
                                    Text(clientLabel(client)).tag(Optional(client.id))
                                }
                            }
                        }
                    }
                }

                if mode == .guest {
                    Section("Guest") {
                        TextField("Guest name", text: $guestName)
                        Stepper("Seats: \(quantity)", value: $quantity, in: 1...20)
                    }
                }

                if mode == .createClient {
                    Section("New client") {
                        TextField("Full name", text: $clientName)
                        TextField("Email", text: $clientEmail)
                            .textInputAutocapitalization(.never)
#if os(iOS)
                            .keyboardType(.emailAddress)
#endif
                        TextField("Phone", text: $clientPhone)
                    }
                }

                if mode == .existingExternal || mode == .guest || mode == .createClient {
                    Section("Payment") {
                        TextField("Amount", text: $amountText)
#if os(iOS)
                            .keyboardType(.decimalPad)
#endif
                        Text("Leave blank to use the class price.")
                            .font(.footnote)
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .foregroundStyle(Color.red)
                    }
                }
            }
            .navigationTitle("Add booking")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onCancel)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSubmitting ? "Adding..." : "Add") {
                        Task { await submit() }
                    }
                    .disabled(!canSubmit)
                }
            }
            .task { await loadClientsIfNeeded() }
        }
    }

    private func loadClientsIfNeeded() async {
        guard clients.isEmpty else { return }
        isLoadingClients = true
        defer { isLoadingClients = false }
        do {
            let response = try await NativeFeatureClient().fetchClients(baseURL: context.baseURL, bearerToken: context.token, search: nil, status: "active", sort: "name", limit: 5000)
            clients = response.clients
            selectedClientId = selectedClientId ?? clients.first?.id
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    private func submit() async {
        errorMessage = nil
        let amount = Double(amountText.trimmingCharacters(in: .whitespacesAndNewlines))
        let request = NativeStaffBookingRequest(
            mode: mode.rawValue,
            clientId: needsExistingClient ? selectedClientId : nil,
            clientName: mode == .createClient ? clientName : nil,
            clientEmail: mode == .createClient ? clientEmail : nil,
            clientPhone: mode == .createClient ? clientPhone : nil,
            guestName: mode == .guest ? guestName : nil,
            amount: amount,
            currency: session?.classType.price == nil ? nil : nil,
            quantity: quantity
        )
        await onSubmit(request)
    }

    private func clientLabel(_ client: MobileClientSummary) -> String {
        let name = "\(client.firstName) \(client.lastName)"
        guard let email = client.email, !email.isEmpty else { return name }
        return "\(name) - \(email)"
    }
}

private struct ClientCreateSheet: View {
    let theme: StudioTheme
    let typography: StudioTypography
    let isSubmitting: Bool
    let onCancel: () -> Void
    let onSubmit: (NativeClientCreateRequest) async -> Void

    @State private var firstName = ""
    @State private var lastName = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var credits = 0
    @State private var marketingEmailOptIn = false
    @State private var marketingSmsOptIn = false

    private var canSubmit: Bool {
        !isSubmitting &&
        !firstName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        !lastName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        email.contains("@")
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Client") {
                    TextField("First name", text: $firstName)
                    TextField("Last name", text: $lastName)
                    TextField("Email", text: $email)
                        .textInputAutocapitalization(.never)
#if os(iOS)
                        .keyboardType(.emailAddress)
#endif
                    TextField("Phone", text: $phone)
                }

                Section("Credits") {
                    Stepper("Starting credits: \(credits)", value: $credits, in: 0...200)
                }

                Section("Marketing") {
                    Toggle("Email opt-in", isOn: $marketingEmailOptIn)
                    Toggle("SMS opt-in", isOn: $marketingSmsOptIn)
                }
            }
            .navigationTitle("Add client")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onCancel)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSubmitting ? "Adding..." : "Add") {
                        Task {
                            await onSubmit(
                                NativeClientCreateRequest(
                                    firstName: firstName.trimmingCharacters(in: .whitespacesAndNewlines),
                                    lastName: lastName.trimmingCharacters(in: .whitespacesAndNewlines),
                                    email: email.trimmingCharacters(in: .whitespacesAndNewlines),
                                    phone: phone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : phone.trimmingCharacters(in: .whitespacesAndNewlines),
                                    credits: credits,
                                    marketingEmailOptIn: marketingEmailOptIn,
                                    marketingSmsOptIn: marketingSmsOptIn
                                )
                            )
                        }
                    }
                    .disabled(!canSubmit)
                }
            }
        }
    }
}

struct NativeAttendanceButton: View {
    let title: String
    let systemImage: String
    let theme: StudioTheme
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color(studioHex: theme.primaryColorHex).opacity(0.12))
                .clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

struct NativeAttendanceActionsRow: View {
    let theme: StudioTheme
    let onCheckIn: () -> Void
    let onNoShow: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            NativeAttendanceButton(title: "Check in", systemImage: "checkmark.circle.fill", theme: theme, action: onCheckIn)
            NativeAttendanceButton(title: "No show", systemImage: "xmark.circle.fill", theme: theme, action: onNoShow)
        }
    }
}

struct ClientPlansLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientPlansStore
    @State private var managingPlan: NativeBookingCard?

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
                    guard plan.actionKind == .managePlan else { return }
                    managingPlan = plan
                }
            )
        }
        .confirmationDialog(
            "Manage membership",
            isPresented: Binding(
                get: { managingPlan != nil },
                set: { if !$0 { managingPlan = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Pause next billing period") {
                guard let plan = managingPlan else { return }
                managingPlan = nil
                Task {
                    _ = await store.pause(planId: plan.id, periodOffset: 1)
                }
            }
            Button("Cancel auto-renew", role: .destructive) {
                guard let plan = managingPlan else { return }
                managingPlan = nil
                Task {
                    _ = await store.cancel(planId: plan.id)
                }
            }
            Button("Keep membership", role: .cancel) {
                managingPlan = nil
            }
        } message: {
            Text("Choose whether to pause the next period or cancel future renewals. Current access remains governed by the membership terms.")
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
        case (.teacher, "clients"): return .clients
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

    private enum ClientStatusFilter: String, CaseIterable, Identifiable {
        case all
        case active
        case inactive

        var id: String { rawValue }

        var title: String {
            switch self {
            case .all: return "All"
            case .active: return "Active"
            case .inactive: return "Inactive"
            }
        }
    }

    private enum ClientSortFilter: String, CaseIterable, Identifiable {
        case recent
        case name
        case newest

        var id: String { rawValue }

        var title: String {
            switch self {
            case .recent: return "Recent"
            case .name: return "Name"
            case .newest: return "Newest"
            }
        }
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
    @State private var isShowingCreateClient = false
    @State private var clientSearchText = ""
    @State private var clientStatusFilter: ClientStatusFilter = .all
    @State private var clientSortFilter: ClientSortFilter = .recent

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
                            trailingDetail: countLabel(for: snapshot)
                        )

                        if mode == .clients {
                            NativeSection(title: "Find clients", theme: theme) {
                                VStack(alignment: .leading, spacing: 12) {
                                    HStack(spacing: 10) {
                                        Image(systemName: "magnifyingglass")
                                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                        TextField("Search name, email, or phone", text: $clientSearchText)
                                            .font(NativeTypographyResolver.font(for: .body, typography: typography))
                                            .textInputAutocapitalization(.never)
                                            .autocorrectionDisabled()
                                            .submitLabel(.search)
                                            .onSubmit {
                                                Task { await loadClientsWithFilters() }
                                            }
                                    }
                                    .padding(14)
                                    .background(Color(studioHex: theme.surfaceColorHex))
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                    )

                                    Picker("Status", selection: $clientStatusFilter) {
                                        ForEach(ClientStatusFilter.allCases) { option in
                                            Text(option.title).tag(option)
                                        }
                                    }
                                    .pickerStyle(.segmented)
                                    .onChange(of: clientStatusFilter) { _, _ in
                                        Task { await loadClientsWithFilters() }
                                    }

                                    HStack(spacing: 12) {
                                        Picker("Sort", selection: $clientSortFilter) {
                                            ForEach(ClientSortFilter.allCases) { option in
                                                Text(option.title).tag(option)
                                            }
                                        }
                                        .pickerStyle(.menu)
                                        .onChange(of: clientSortFilter) { _, _ in
                                            Task { await loadClientsWithFilters() }
                                        }

                                        Button {
                                            Task { await loadClientsWithFilters() }
                                        } label: {
                                            Text("Apply")
                                                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                                .foregroundStyle(.white)
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 12)
                                                .background(Color(studioHex: theme.primaryColorHex))
                                                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                        }

                        NativeSection(title: sectionTitle, theme: theme) {
                            VStack(spacing: 12) {
                                if snapshot.rows.isEmpty {
                                    NativeInlineMessageRow(
                                        systemImage: mode == .clients ? "person.crop.circle.badge.questionmark" : "tray",
                                        label: emptyStateLabel,
                                        theme: theme,
                                        typography: typography
                                    )
                                } else {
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
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(module.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .toolbar {
            if mode == .clients {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        isShowingCreateClient = true
                    } label: {
                        Image(systemName: "person.badge.plus")
                    }
                }
            }
        }
        .sheet(isPresented: $isShowingCreateClient) {
            ClientCreateSheet(
                theme: theme,
                typography: typography,
                isSubmitting: entityStore.isLoading,
                onCancel: { isShowingCreateClient = false },
                onSubmit: { request in
                    let succeeded = await entityStore.createClient(request)
                    if succeeded {
                        isShowingCreateClient = false
                        await loadClientsWithFilters()
                    }
                }
            )
        }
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
            if mode == .clients {
                await loadClientsWithFilters()
            } else {
                await entityStore.load()
            }
        }
    }

    private func loadIfNeeded() async {
        switch mode {
        case .teacherVault:
            if vaultStore.snapshot == nil { await vaultStore.load() }
        case .teacherInvoices:
            if invoiceStore.snapshot == nil { await invoiceStore.load() }
        case .clients, .teachers, .classes, .locations, .marketing, .leaderboards, .store, .invoices, .vault, .teacherInbox:
            if entityStore.snapshot == nil {
                if mode == .clients {
                    await loadClientsWithFilters()
                } else {
                    await entityStore.load()
                }
            }
        }
    }

    private var fallbackSnapshot: NativeEntityListSnapshot {
        NativeEntityListSnapshot(title: module.title, summary: module.subtitle, rows: [])
    }

    private var sectionTitle: String {
        switch mode {
        case .teacherVault: return "Courses"
        case .teacherInbox: return "Threads"
        case .clients: return clientStatusFilter == .all ? "Clients" : "\(clientStatusFilter.title) clients"
        default: return "All"
        }
    }

    private var emptyStateLabel: String {
        switch mode {
        case .clients:
            return clientSearchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? "No clients match this filter."
                : "No clients match that search."
        default:
            return "Nothing to show yet."
        }
    }

    private func loadClientsWithFilters() async {
        await entityStore.load(
            search: clientSearchText,
            status: clientStatusFilter.rawValue,
            sort: clientSortFilter.rawValue
        )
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

    private func countLabel(for snapshot: NativeEntityListSnapshot) -> String {
        if mode == .clients {
            if let filtered = snapshot.filteredCount, let total = snapshot.totalCount, filtered != total {
                return "\(filtered) of \(total)"
            }
            if let total = snapshot.totalCount {
                return total == 1 ? "1 client" : "\(total) clients"
            }
        }
        return countLabel(for: snapshot.rows.count)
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
    let context: NativeAuthenticatedContext?
    let user: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let appLinks: AppLinks?
    let theme: StudioTheme
    let typography: StudioTypography
    let onSignOut: (() -> Void)?

    var body: some View {
        if role == .client, let context {
            ClientProfileHubLiveScreen(
                context: context,
                user: user,
                appMetadata: appMetadata,
                appLinks: appLinks,
                theme: theme,
                typography: typography,
                onSignOut: onSignOut
            )
        } else {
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

struct ClientProfileHubLiveScreen: View {
    let context: NativeAuthenticatedContext
    let user: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let appLinks: AppLinks?
    let theme: StudioTheme
    let typography: StudioTypography
    let onSignOut: (() -> Void)?

    @StateObject private var bookingsStore: ClientBookingsStore
    @StateObject private var plansStore: ClientPlansStore

    init(
        context: NativeAuthenticatedContext,
        user: MobileSessionUser?,
        appMetadata: BrandingFoundation.AppMetadata?,
        appLinks: AppLinks?,
        theme: StudioTheme,
        typography: StudioTypography,
        onSignOut: (() -> Void)?
    ) {
        self.context = context
        self.user = user
        self.appMetadata = appMetadata
        self.appLinks = appLinks
        self.theme = theme
        self.typography = typography
        self.onSignOut = onSignOut
        _bookingsStore = StateObject(wrappedValue: ClientBookingsStore(baseURL: context.baseURL, token: context.token))
        _plansStore = StateObject(wrappedValue: ClientPlansStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Profile",
                        title: displayName,
                        summary: "Bookings, memberships, payments, and account details.",
                        theme: theme,
                        typography: typography,
                        trailingDetail: studioName
                    )

                    NativeSection(title: "Account", theme: theme) {
                        VStack(spacing: 12) {
                            NativeProfileItemCard(item: .init(id: "client-account", label: "Email", value: user?.email ?? ""), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "client-studio", label: "Studio", value: studioName), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "client-credits", label: "Credits", value: user?.credits.map(String.init) ?? "0"), theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }

                    NativeSection(title: "Manage", theme: theme) {
                        VStack(spacing: 12) {
                            NavigationLink {
                                ClientBookingsLiveScreen(context: context, theme: theme, typography: typography)
                            } label: {
                                ClientProfileActionCard(
                                    systemImage: "calendar.badge.plus",
                                    title: "Bookings and schedule",
                                    subtitle: "See upcoming classes, book from the schedule, cancel where allowed, and complete payment.",
                                    theme: theme,
                                    typography: typography
                                )
                            }
                            .buttonStyle(.plain)

                            NavigationLink {
                                ClientPlansLiveScreen(context: context, theme: theme, typography: typography)
                            } label: {
                                ClientProfileActionCard(
                                    systemImage: "creditcard.and.123",
                                    title: "Memberships and packs",
                                    subtitle: "Review credits, pause the next period, or cancel auto-renew.",
                                    theme: theme,
                                    typography: typography
                                )
                            }
                            .buttonStyle(.plain)

                            if let paymentUrl {
                                Link(destination: paymentUrl) {
                                    ClientProfileActionCard(
                                        systemImage: "creditcard",
                                        title: "Update payment details",
                                        subtitle: "Open your secure account page for saved cards and billing information.",
                                        theme: theme,
                                        typography: typography
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    NativeSection(title: "Upcoming bookings", theme: theme) {
                        VStack(spacing: 12) {
                            if bookingsStore.isLoading, bookingsStore.snapshot == nil {
                                NativeInlineProgressRow(label: "Loading bookings", theme: theme, typography: typography)
                            } else if let errorMessage = bookingsStore.errorMessage {
                                NativeInlineMessageRow(systemImage: "exclamationmark.circle.fill", label: errorMessage, theme: theme, typography: typography)
                            } else if let upcoming = bookingsStore.snapshot?.upcoming, !upcoming.isEmpty {
                                ForEach(upcoming.prefix(3)) { booking in
                                    NativeBookingCardView(card: booking, theme: theme, isBusy: false, onAction: nil)
                                        .environment(\.nativeTypography, typography)
                                }
                            } else {
                                NativeInlineMessageRow(systemImage: "calendar", label: "No upcoming bookings yet.", theme: theme, typography: typography)
                            }

                            NavigationLink {
                                ClientBookingsLiveScreen(context: context, theme: theme, typography: typography)
                            } label: {
                                ClientProfileCompactLink(title: "Open full booking flow", theme: theme, typography: typography)
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    NativeSection(title: "Memberships", theme: theme) {
                        VStack(spacing: 12) {
                            if plansStore.isLoading, plansStore.snapshot == nil {
                                NativeInlineProgressRow(label: "Loading memberships", theme: theme, typography: typography)
                            } else if let errorMessage = plansStore.errorMessage {
                                NativeInlineMessageRow(systemImage: "exclamationmark.circle.fill", label: errorMessage, theme: theme, typography: typography)
                            } else if let snapshot = plansStore.snapshot {
                                NativeProfileItemCard(item: .init(id: "plan-summary", label: "Status", value: snapshot.statusSummary), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                ForEach(snapshot.plans.prefix(2)) { plan in
                                    NativeBookingCardView(card: plan, theme: theme, isBusy: false, onAction: nil)
                                        .environment(\.nativeTypography, typography)
                                }
                            } else {
                                NativeInlineMessageRow(systemImage: "creditcard.and.123", label: "No active memberships found.", theme: theme, typography: typography)
                            }
                        }
                    }

                    if let accountDeletionUrl {
                        Link(destination: accountDeletionUrl) {
                            ClientProfileActionCard(
                                systemImage: "person.crop.circle.badge.xmark",
                                title: "Account deletion request",
                                subtitle: "Open account settings to request deletion.",
                                theme: theme,
                                typography: typography
                            )
                        }
                        .buttonStyle(.plain)
                    }

                    supportLinks

                    if let onSignOut {
                        Button(action: onSignOut) {
                            Text("Sign out")
                                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                .foregroundStyle(.white)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 16)
                                .background(Color(studioHex: theme.primaryColorHex))
                                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .padding(.bottom, 28)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 28)
            }
            .navigationTitle("Profile")
            .navigationBarTitleDisplayMode(.inline)
        }
        .task {
            if bookingsStore.snapshot == nil { await bookingsStore.load() }
            if plansStore.snapshot == nil { await plansStore.load() }
        }
    }

    private var displayName: String {
        let fullName = [user?.firstName, user?.lastName]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        return fullName.isEmpty ? "Your account" : fullName
    }

    private var studioName: String {
        user?.studio.name ?? appMetadata?.appDisplayName ?? "Current"
    }

    private var paymentUrl: URL? {
        guard let accountUrl = appLinks?.accountUrl else { return nil }
        return URL(string: mobileIntentUrl(accountUrl, intent: "payment-methods"))
    }

    private var accountDeletionUrl: URL? {
        guard let appLinks else { return nil }
        let url = appLinks.accountDeletionUrl ?? mobileIntentUrl(appLinks.accountUrl, intent: "deletion-request")
        return URL(string: url)
    }

    @ViewBuilder
    private var supportLinks: some View {
        let items = supportSectionItems
        if !items.isEmpty {
            NativeSection(title: "Help & policies", theme: theme) {
                VStack(spacing: 12) {
                    ForEach(items) { item in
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
        }
    }

    private var supportSectionItems: [ProfileLinkItem] {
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
        return items
    }

    private func mobileIntentUrl(_ url: String, intent: String) -> String {
        let separator = url.contains("?") ? "&" : "?"
        return "\(url)\(separator)source=mobile&intent=\(intent)"
    }
}

private struct ClientProfileActionCard: View {
    let systemImage: String
    let title: String
    let subtitle: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: systemImage)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .frame(width: 38, height: 38)
                .background(Color(studioHex: theme.primaryColorHex).opacity(0.12))
                .clipShape(Circle())

            VStack(alignment: .leading, spacing: 5) {
                Text(title)
                    .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text(subtitle)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    .fixedSize(horizontal: false, vertical: true)
            }

            Spacer(minLength: 0)

            Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .padding(.top, 8)
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
        )
    }
}

private struct ClientProfileCompactLink: View {
    let title: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack {
            Text(title)
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
            Spacer(minLength: 12)
            Image(systemName: "arrow.right")
                .font(.system(size: 13, weight: .semibold))
        }
        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
        .padding(.vertical, 14)
        .padding(.horizontal, 16)
        .background(Color(studioHex: theme.primaryColorHex).opacity(0.1))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct NativeInlineProgressRow: View {
    let label: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(spacing: 10) {
            ProgressView()
                .controlSize(.small)
                .tint(Color(studioHex: theme.primaryColorHex))
            Text(label)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct NativeInlineMessageRow: View {
    let systemImage: String
    let label: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: systemImage)
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Text(label)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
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
    let isBusy: Bool
    let onCheckIn: (() -> Void)?
    let onNoShow: (() -> Void)?
    let onCancel: (() -> Void)?

    init(
        booking: MobileScheduleDetailRecentBooking,
        theme: StudioTheme,
        typography: StudioTypography,
        isBusy: Bool = false,
        onCheckIn: (() -> Void)? = nil,
        onNoShow: (() -> Void)? = nil,
        onCancel: (() -> Void)? = nil
    ) {
        self.booking = booking
        self.theme = theme
        self.typography = typography
        self.isBusy = isBusy
        self.onCheckIn = onCheckIn
        self.onNoShow = onNoShow
        self.onCancel = onCancel
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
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

            if isBusy {
                ProgressView()
                    .controlSize(.small)
            } else {
                HStack(spacing: 10) {
                    if let onCheckIn {
                        NativeAttendanceButton(title: "Check in", systemImage: "checkmark.circle.fill", theme: theme, action: onCheckIn)
                    }
                    if let onNoShow {
                        NativeAttendanceButton(title: "No show", systemImage: "xmark.circle.fill", theme: theme, action: onNoShow)
                    }
                    Spacer(minLength: 0)
                    if let onCancel {
                        Button(role: .destructive, action: onCancel) {
                            Image(systemName: "trash")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Color.red)
                                .frame(width: 34, height: 34)
                                .background(Color.red.opacity(0.1))
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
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
