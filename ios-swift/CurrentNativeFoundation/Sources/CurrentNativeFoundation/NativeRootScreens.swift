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
                    trailingDetail: snapshot.nextSummary.isEmpty ? nil : snapshot.nextSummary
                )

                if !snapshot.quickActions.isEmpty {
                    NativeSection(title: "Jump in", theme: theme) {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 12) {
                                ForEach(Array(snapshot.quickActions.enumerated()), id: \.offset) { _, action in
                                    NativeMiniActionCard(item: action, theme: theme)
                                        .environment(\.nativeTypography, typography)
                                }
                            }
                        }
                        .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
                    }
                }

                NativeSection(title: "Classes", theme: theme) {
                    VStack(spacing: 12) {
                        if snapshot.timeline.isEmpty {
                            NativeEmptyStateCard(message: "No classes on this day.", theme: theme, typography: typography)
                        }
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

                if !snapshot.inboxHighlights.isEmpty {
                    NativeSection(title: "Latest messages", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(snapshot.inboxHighlights) { thread in
                                NativeConversationCard(thread: thread, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 24)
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

                NativeSection(title: "Your classes", theme: theme) {
                    VStack(spacing: 12) {
                        if snapshot.timeline.isEmpty {
                            NativeEmptyStateCard(message: "No classes on this day.", theme: theme, typography: typography)
                        }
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

                if !snapshot.prepActions.isEmpty {
                    NativeSection(title: "Get ready", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(Array(snapshot.prepActions.enumerated()), id: \.offset) { _, action in
                                ActionCard(item: action, theme: theme, typography: typography)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 24)
        }
    }
}

private enum ClientBookingView: String, CaseIterable {
    case flow
    case schedule

    var label: String {
        switch self {
        case .flow: "Flow"
        case .schedule: "Schedule"
        }
    }
}

/// One location the member can buy credits at ("Get class credits" on the Bookings home).
struct NativeCreditLocationChoice: Equatable, Identifiable, Sendable {
    let id: String
    let name: String
}

private enum ClientBookingsSection: String, CaseIterable {
    case bookClass
    case myClasses
    case memberships

    var label: String {
        switch self {
        case .bookClass: "Book a class"
        case .myClasses: "My Classes"
        case .memberships: "My memberships"
        }
    }

    var systemImage: String {
        switch self {
        case .bookClass: "calendar.badge.plus"
        case .myClasses: "checkmark.circle"
        case .memberships: "creditcard"
        }
    }
}

struct ClientBookingsRootScreen: View {
    let snapshot: ClientBookingsSnapshot
    let plansSnapshot: PlansSnapshot?
    let theme: StudioTheme
    let typography: StudioTypography
    let mutatingCardId: String?
    let mutatingPlanId: String?
    let plansLoading: Bool
    let plansErrorMessage: String?
    let selectedDate: Date
    let onSelectDate: ((Date) async -> Void)?
    let onBrowseOffers: (([NativeBookingOffer]) -> Void)?
    let onBookingAction: ((NativeBookingCard) -> Void)?
    let onPlanAction: ((NativeBookingCard) -> Void)?
    let onReloadPlans: (() -> Void)?
    /// "Gift vouchers" on the Bookings home (the studio's gift page). Hidden when nil.
    var onOpenGiftVouchers: (() -> Void)? = nil

    @State private var navigationPath: [ClientBookingsSection] = []
    /// Several locations sell credits: the member picks one before the credits sheet opens.
    @State private var choosingCreditLocation = false
    @State private var selectedBookingView: ClientBookingView?
    private var bookingView: ClientBookingView {
        if snapshot.bookingSettings?.publicViewToggleEnabled == false {
            return snapshot.bookingSettings?.defaultPublicView == "schedule" ? .schedule : .flow
        }
        return selectedBookingView ?? (snapshot.bookingSettings?.defaultPublicView == "schedule" ? .schedule : .flow)
    }
    @State private var selectedLocationID: String?

    private var effectiveLocationID: String? {
        selectedLocationID ?? (snapshot.creditBalances.count == 1
            ? snapshot.creditBalances.first?.locationId
            : nil)
    }

    private var selectedBalance: NativeCreditBalance? {
        guard let effectiveLocationID else { return nil }
        return snapshot.creditBalances.first(where: { $0.locationId == effectiveLocationID })
    }

    private var locationFilterLabel: String {
        guard let selectedLocationID else { return "All locations" }
        return snapshot.creditBalances.first(where: { $0.locationId == selectedLocationID })?.locationName
            ?? "All locations"
    }

    private var requiresFlowLocationChoice: Bool {
        bookingView == .flow &&
        selectedLocationID == nil &&
        snapshot.creditBalances.count > 1
    }

    private var visibleBookings: [NativeBookingCard] {
        guard let effectiveLocationID else { return snapshot.bookNext }
        return snapshot.bookNext.filter { $0.locationId == effectiveLocationID }
    }

    /// Offers shown under "Get class credits". A studio that has switched off buying credits on their own
    /// (`buyCreditsOnlyEnabled == false`) shows none, the same as the Android app and the website.
    static func visibleOffers(in snapshot: ClientBookingsSnapshot, locationID: String?) -> [NativeBookingOffer] {
        guard snapshot.bookingSettings?.buyCreditsOnlyEnabled != false, let locationID else { return [] }
        return snapshot.availableOffers.filter { $0.locationId == locationID }
    }

    /// Locations that sell credits, in the order the studio's catalog lists them. "Get class credits"
    /// on the Bookings home opens the only one straight away, or asks which one first.
    static func creditLocations(in snapshot: ClientBookingsSnapshot) -> [NativeCreditLocationChoice] {
        guard snapshot.bookingSettings?.buyCreditsOnlyEnabled != false else { return [] }
        var seen = Set<String>()
        return snapshot.availableOffers.compactMap { offer in
            guard seen.insert(offer.locationId).inserted else { return nil }
            return NativeCreditLocationChoice(id: offer.locationId, name: offer.locationName)
        }
    }

    /// Whether the Bookings home shows "Gift vouchers".
    static func showsGiftVouchers(in snapshot: ClientBookingsSnapshot) -> Bool {
        snapshot.bookingSettings?.giftVouchersEnabled == true
    }

    private var creditLocations: [NativeCreditLocationChoice] {
        Self.creditLocations(in: snapshot)
    }

    private func browseCredits(at locationID: String) {
        let offers = Self.visibleOffers(in: snapshot, locationID: locationID)
        guard !offers.isEmpty else { return }
        onBrowseOffers?(offers)
    }

    private func heroTitle(for section: ClientBookingsSection) -> String {
        switch section {
        case .bookClass:
            return "\(snapshot.totalCredits) credit\(snapshot.totalCredits == 1 ? "" : "s") available"
        case .myClasses:
            guard !snapshot.upcoming.isEmpty else { return "No upcoming classes" }
            return "\(snapshot.upcoming.count) upcoming class\(snapshot.upcoming.count == 1 ? "" : "es")"
        case .memberships:
            return plansSnapshot?.creditSummary
                ?? "\(snapshot.totalCredits) credit\(snapshot.totalCredits == 1 ? "" : "s") available"
        }
    }

    private func heroSummary(for section: ClientBookingsSection) -> String {
        switch section {
        case .bookClass:
            return snapshot.creditSummary
        case .myClasses:
            return snapshot.upcoming.isEmpty
                ? "Classes you book will appear here."
                : "View and manage the classes you have booked."
        case .memberships:
            return plansSnapshot?.statusSummary
                ?? (plansLoading ? "Loading your memberships…" : "Manage your active memberships and renewals.")
        }
    }

    private func heroDetail(for section: ClientBookingsSection) -> String? {
        switch section {
        case .bookClass:
            return "Choose a location, then book with a credit or select another option."
        case .myClasses:
            return "Cancel a booking here if your studio's cancellation policy allows it."
        case .memberships:
            return nil
        }
    }

    var body: some View {
        NavigationStack(path: $navigationPath) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Bookings",
                        title: "\(snapshot.totalCredits) credit\(snapshot.totalCredits == 1 ? "" : "s") available",
                        summary: snapshot.creditSummary,
                        theme: theme,
                        typography: typography,
                        trailingDetail: nil
                    )

                    bookingMenu
                }
                .padding(.horizontal, 20)
                .padding(.top, 28)
            }
            .navigationDestination(for: ClientBookingsSection.self) { section in
                destination(for: section)
            }
        }
        .onChange(of: snapshot.bookingSettings) { _, _ in selectedBookingView = nil }
#if DEBUG
        .onAppear {
            let environment = ProcessInfo.processInfo.environment
            if environment["CURRENT_SCREENSHOT_BOOKING_VIEW"] == "schedule" {
                selectedBookingView = .schedule
            }
            if let locationID = environment["CURRENT_SCREENSHOT_LOCATION"],
               snapshot.creditBalances.contains(where: { $0.locationId == locationID })
            {
                selectedLocationID = locationID
            }
            if let requestedSection = environment["CURRENT_SCREENSHOT_BOOKINGS_SECTION"],
               let section = ClientBookingsSection(rawValue: requestedSection)
            {
                navigationPath = [section]
            }
        }
#endif
    }

    private var bookingMenu: some View {
        VStack(spacing: 12) {
            ForEach(ClientBookingsSection.allCases, id: \.self) { section in
                NavigationLink(value: section) {
                    bookingMenuRow(title: section.label, systemImage: section.systemImage)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(section.label)
            }

            // Tommy (Reformed, 13 Nov 2026): buying credits and gift vouchers one tap from Bookings.
            if !creditLocations.isEmpty, onBrowseOffers != nil {
                Button {
                    if creditLocations.count == 1, let only = creditLocations.first {
                        browseCredits(at: only.id)
                    } else {
                        choosingCreditLocation = true
                    }
                } label: {
                    bookingMenuRow(title: "Get class credits", systemImage: "ticket")
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Get class credits")
                .accessibilityHint("Class packs and memberships")
                .confirmationDialog("Which location?", isPresented: $choosingCreditLocation, titleVisibility: .visible) {
                    ForEach(creditLocations) { location in
                        Button(location.name) { browseCredits(at: location.id) }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Credits are specific to each studio location.")
                }
            }

            if Self.showsGiftVouchers(in: snapshot), let onOpenGiftVouchers {
                Button(action: onOpenGiftVouchers) {
                    bookingMenuRow(title: "Gift vouchers", systemImage: "gift")
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Gift vouchers")
                .accessibilityHint("Opens the studio's gift voucher page")
            }
        }
    }

    private func bookingMenuRow(title: String, systemImage: String) -> some View {
        HStack(spacing: 14) {
            Image(systemName: systemImage)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .frame(width: 42, height: 42)
                .background(Color(studioHex: theme.primaryColorHex).opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

            Text(title)
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Spacer(minLength: 12)

            Image(systemName: "chevron.right")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
        .padding(.horizontal, 14)
        .background(Color(studioHex: theme.surfaceColorHex))
        .overlay {
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(Color(studioHex: theme.textPrimaryHex).opacity(0.08), lineWidth: 1)
        }
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func destination(for section: ClientBookingsSection) -> some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: section.label,
                    title: heroTitle(for: section),
                    summary: heroSummary(for: section),
                    theme: theme,
                    typography: typography,
                    trailingDetail: heroDetail(for: section)
                )

                switch section {
                case .bookClass:
                    bookClassContent
                case .myClasses:
                    myClassesContent
                case .memberships:
                    membershipsContent
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
        .navigationTitle(section.label)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }

    @ViewBuilder
    private var bookClassContent: some View {
        if snapshot.bookingSettings?.publicViewToggleEnabled != false {
            Picker("Booking view", selection: Binding(get: { bookingView }, set: { selectedBookingView = $0 })) {
                ForEach(ClientBookingView.allCases, id: \.self) { view in
                    Text(view.label).tag(view)
                }
            }
            .pickerStyle(.segmented)
        }

        if requiresFlowLocationChoice {
            NativeSection(title: "Choose a location", theme: theme) {
                VStack(spacing: 10) {
                    ForEach(snapshot.creditBalances) { balance in
                        Button {
                            selectedLocationID = balance.locationId
                        } label: {
                            locationBalanceRow(balance, showsChevron: true)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        } else {
            // "Get class credits" moved to the Bookings home (Tommy, 13 Nov 2026).
            locationControls

            NativeDayNavigator(
                selectedDate: .constant(selectedDate),
                theme: theme,
                typography: typography,
                onSelectDate: { date in
                    await onSelectDate?(date)
                }
            )

            NativeSection(
                title: selectedBalance.map { "Classes at \($0.locationName)" } ?? "Book a class",
                theme: theme
            ) {
                if visibleBookings.isEmpty {
                    emptyCard("No classes match this location and date. Try another date or location.")
                } else {
                    VStack(spacing: 12) {
                        ForEach(visibleBookings) { booking in
                            bookingCard(booking)
                        }
                    }
                }
            }
        }
    }

    private var myClassesContent: some View {
        NativeSection(title: "My Classes", theme: theme) {
            if snapshot.upcoming.isEmpty {
                emptyCard("You have no upcoming classes. Choose Book a class to find your next session.")
            } else {
                VStack(spacing: 12) {
                    ForEach(snapshot.upcoming) { booking in
                        bookingCard(booking)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var membershipsContent: some View {
        NativeSection(title: "My memberships", theme: theme) {
            if plansLoading, plansSnapshot == nil {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("Loading your memberships…")
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            } else if let plansErrorMessage, plansSnapshot == nil {
                VStack(alignment: .leading, spacing: 12) {
                    Text(plansErrorMessage)
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    if let onReloadPlans {
                        Button("Try again", action: onReloadPlans)
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            } else if let plansSnapshot, plansSnapshot.plans.isEmpty {
                emptyCard("You have no active memberships yet. Memberships selected while booking will appear here.")
            } else if let plansSnapshot {
                VStack(spacing: 12) {
                    ForEach(plansSnapshot.plans) { plan in
                        NativeBookingCardView(
                            card: plan,
                            theme: theme,
                            isBusy: mutatingPlanId == plan.id,
                            onAction: onPlanAction == nil ? nil : { onPlanAction?(plan) }
                        )
                        .environment(\.nativeTypography, typography)
                    }
                }
            } else {
                emptyCard("Membership details are unavailable right now.")
            }
        }
    }

    private func bookingCard(_ booking: NativeBookingCard) -> some View {
        NativeBookingCardView(
            card: booking,
            theme: theme,
            isBusy: mutatingCardId == booking.id,
            onAction: onBookingAction == nil ? nil : { onBookingAction?(booking) }
        )
        .environment(\.nativeTypography, typography)
    }

    private func emptyCard(_ message: String) -> some View {
        Text(message)
            .font(NativeTypographyResolver.font(for: .body, typography: typography))
            .foregroundStyle(Color(studioHex: theme.textMutedHex))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Color(studioHex: theme.surfaceColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    @ViewBuilder
    private var locationControls: some View {
        if bookingView == .schedule && !snapshot.creditBalances.isEmpty {
            NativeSection(title: "Location", theme: theme) {
                VStack(alignment: .leading, spacing: 12) {
                    Menu {
                        Button {
                            selectedLocationID = nil
                        } label: {
                            if selectedLocationID == nil {
                                Label("All locations", systemImage: "checkmark")
                            } else {
                                Text("All locations")
                            }
                        }
                        ForEach(snapshot.creditBalances) { balance in
                            Button {
                                selectedLocationID = balance.locationId
                            } label: {
                                if selectedLocationID == balance.locationId {
                                    Label(balance.locationName, systemImage: "checkmark")
                                } else {
                                    Text(balance.locationName)
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "mappin.and.ellipse")
                                .font(.system(size: 15, weight: .semibold))
                            Text(locationFilterLabel)
                                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.down")
                                .font(.system(size: 13, weight: .bold))
                        }
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .padding(.horizontal, 14)
                        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                        .background(Color(studioHex: theme.surfaceColorHex))
                        .overlay {
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .stroke(Color(studioHex: theme.textPrimaryHex).opacity(0.12), lineWidth: 1)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Filter classes by location")
                    .accessibilityValue(locationFilterLabel)

                    if let selectedBalance {
                        locationBalanceRow(selectedBalance, showsChevron: false)
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(snapshot.creditBalances.enumerated()), id: \.element.id) { index, balance in
                                locationBalanceRow(balance, showsChevron: false)
                                if index < snapshot.creditBalances.count - 1 {
                                    Divider()
                                }
                            }
                        }
                        .background(Color(studioHex: theme.surfaceColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                }
            }
        } else if let selectedBalance {
            NativeSection(title: "Selected location", theme: theme) {
                HStack(spacing: 12) {
                    locationBalanceRow(selectedBalance, showsChevron: false)
                    Button("Change") {
                        selectedLocationID = nil
                    }
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                }
            }
        }
    }

    private func locationBalanceRow(
        _ balance: NativeCreditBalance,
        showsChevron: Bool
    ) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "mappin.and.ellipse")
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
            VStack(alignment: .leading, spacing: 2) {
                Text(balance.locationName)
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Text("\(balance.credits) credit\(balance.credits == 1 ? "" : "s") available")
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
            Spacer(minLength: 8)
            if showsChevron {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
        }
        .padding(14)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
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
                    summary: "Here's how your studio is doing.",
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                NativeSection(title: "The headlines", theme: theme) {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        ForEach(snapshot.metrics) { metric in
                            NativeMetricPanelCard(metric: metric, theme: theme, typography: typography)
                        }
                    }
                }

                if !snapshot.upcomingClassesSummary.isEmpty {
                    NativeSection(title: "Still to come today", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(snapshot.upcomingClassesSummary) { block in
                                NativeTimelineCard(block: block, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
            .padding(.bottom, 24)
        }
    }
}

struct InboxRootScreen: View {
    let snapshot: InboxSnapshot
    let theme: StudioTheme
    let typography: StudioTypography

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

struct WorkspaceRootScreen: View {
    let snapshot: WorkspaceSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenModule: ((NativeModuleCard) -> Void)?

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

                NativeSection(title: "Your tools", theme: theme) {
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
    let onOpenTrack: ((NativeLibraryCard) -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Growth Academy",
                    title: snapshot.continueTitle,
                    summary: snapshot.continueSubtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: "Pick up where you left off"
                )

                NativeSection(title: "Recommended for you", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.tracks) { track in
                            NativeLibraryCardButton(item: track, theme: theme, typography: typography, action: onOpenTrack)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct ClassFlowsRootScreen: View {
    let snapshot: ClassFlowsSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenFlow: ((NativeLibraryCard) -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Class Flows",
                    title: "Find your flow",
                    summary: snapshot.searchHint,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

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
                    .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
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
    let onOpenCourse: ((NativeLibraryCard) -> Void)?

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Vault",
                    title: snapshot.continueTitle,
                    summary: snapshot.continueSubtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: "Keep going — you're doing great"
                )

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

                NativeSection(title: "Your plans", theme: theme) {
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
    var onAction: ((ScreenActionItem) -> Void)? = nil
    /// Shown straight under the heading (the owner's view switch).
    var headerAccessory: AnyView? = nil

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

                if let headerAccessory {
                    headerAccessory
                }

                NativeSection(title: "About you", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.items) { item in
                            NativeProfileItemCard(item: item, theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }

                if !snapshot.actions.isEmpty {
                    NativeSection(title: "Actions", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(Array(snapshot.actions.enumerated()), id: \.offset) { _, action in
                                if let onAction {
                                    Button { onAction(action) } label: {
                                        ActionCard(item: action, theme: theme, typography: typography)
                                    }
                                    .buttonStyle(.plain)
                                } else {
                                    ActionCard(item: action, theme: theme, typography: typography)
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

struct NativeEmptyStateCard: View {
    let message: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        Text(message)
            .font(NativeTypographyResolver.font(for: .body, typography: typography))
            .foregroundStyle(Color(studioHex: theme.textMutedHex))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .background(Color(studioHex: theme.surfaceColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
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
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .tracking(1.4)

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
                    .padding(.top, 4)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            ZStack {
                Color(studioHex: theme.surfaceColorHex)
                LinearGradient(
                    colors: [
                        Color(studioHex: theme.primaryColorHex).opacity(0.06),
                        Color(studioHex: theme.primaryColorHex).opacity(0.0)
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            }
        )
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 10, x: 0, y: 4)
    }
}

struct NativeSection<Content: View>: View {
    let title: String
    let theme: StudioTheme
    @ViewBuilder let content: Content
    @Environment(\.nativeTypography) private var typography

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                RoundedRectangle(cornerRadius: 2, style: .continuous)
                    .fill(Color(studioHex: theme.primaryColorHex))
                    .frame(width: 4, height: 18)
                Text(title)
                    .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            }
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
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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
        HStack(alignment: .top, spacing: 0) {
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(statusColor)
                .frame(width: 4)
                .padding(.vertical, 4)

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
            .padding(16)
        }
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

struct NativeBookingCardView: View {
    let card: NativeBookingCard
    let theme: StudioTheme
    let isBusy: Bool
    let onAction: (() -> Void)?
    @Environment(\.nativeTypography) private var typography

    private var isPrimaryAction: Bool {
        card.actionKind == .book || card.actionKind == .waitlist
    }

    private var actionColor: Color {
        isPrimaryAction
            ? Color(studioHex: theme.primaryColorHex)
            : Color(studioHex: theme.textMutedHex)
    }

    private var actionForegroundColor: Color {
        isPrimaryAction ? .white : actionColor
    }

    private var actionBackgroundColor: Color {
        isPrimaryAction ? actionColor : actionColor.opacity(0.12)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 14) {
                Text(card.title)
                    .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                Spacer(minLength: 0)
                actionPill
            }

            Text(card.scheduleLabel)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))

            HStack(spacing: 10) {
                Label(card.teacherName, systemImage: "person.fill")
                Label(card.locationName, systemImage: "mappin.and.ellipse")
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Color(studioHex: theme.textMutedHex))

            if let availabilityLabel = card.availabilityLabel {
                Label(availabilityLabel, systemImage: "person.2.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
            }

            if let availableCredits = card.availableCredits {
                Label(
                    "\(availableCredits) credit\(availableCredits == 1 ? "" : "s") at \(card.locationName)",
                    systemImage: "ticket.fill"
                )
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
            }

            if let bookingActionDescription = card.bookingActionDescription,
               !bookingActionDescription.isEmpty {
                Text(bookingActionDescription)
                    .font(.system(size: 12, weight: .regular))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }

    @ViewBuilder
    private var actionPill: some View {
        if let onAction, card.actionKind != nil {
            Button(action: onAction) {
                HStack(spacing: 6) {
                    if isBusy {
                        ProgressView()
                            .controlSize(.small)
                            .tint(actionForegroundColor)
                    }
                    Text(isBusy ? "Working..." : card.actionLabel)
                        .font(.system(size: 12, weight: .semibold))
                }
                .foregroundStyle(actionForegroundColor)
                .padding(.horizontal, 12)
                .frame(minHeight: 40)
                .background(actionBackgroundColor)
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(isBusy)
            .opacity(isBusy ? 0.72 : 1)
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
}

private struct NativeBookingOfferCardView: View {
    let offer: NativeBookingOffer
    let theme: StudioTheme
    let onAction: (() -> Void)?
    @Environment(\.nativeTypography) private var typography

    private var typeLabel: String {
        switch offer.option.bookingType {
        case "intro": return "Intro offer"
        case "recurring": return "Membership"
        default: return "Class pack"
        }
    }

    private var priceLabel: String {
        let price = offer.option.price.formatted(
            .currency(code: offer.option.currency.uppercased())
                .presentation(.narrow)
        )
        return offer.option.recurring ? "\(price) / cycle" : price
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(typeLabel.uppercased())
                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .tracking(0.8)
                    Text(offer.option.label)
                        .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                }
                Spacer(minLength: 12)
                Text(priceLabel)
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            }

            Text(offer.option.description)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            HStack(spacing: 12) {
                Label(
                    "\(offer.option.credits) credit\(offer.option.credits == 1 ? "" : "s")",
                    systemImage: "ticket.fill"
                )
                Label(offer.locationName, systemImage: "mappin.and.ellipse")
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Color(studioHex: theme.textMutedHex))

            if let onAction {
                Button(action: onAction) {
                    Text(offer.option.recurring ? "Start membership" : "Buy credits")
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(Color(studioHex: theme.primaryColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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
        VStack(alignment: .leading, spacing: 6) {
            Text(metric.title.uppercased())
                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .tracking(0.6)
            Text(metric.value)
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            Text(metric.detail)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(accentColor)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(
            ZStack {
                Color(studioHex: theme.surfaceColorHex)
                accentColor.opacity(0.04)
            }
        )
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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
        .frame(maxWidth: .infinity, minHeight: 104, alignment: .topLeading)
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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
