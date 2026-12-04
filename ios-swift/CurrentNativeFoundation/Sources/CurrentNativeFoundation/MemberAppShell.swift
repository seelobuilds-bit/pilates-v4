#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(Combine)
import Combine
#endif

/// The new member look: Home, Book, Shop, Vault (when the studio has it) and Profile, with a floating
/// tab bar. Shown only to members of studios whose `apps.memberNewLook` switch is on.
/// It reads the same stores and makes the same server calls as the current member screens.
struct MemberAppShell: View {
    enum Tab: String, Hashable {
        case home, book, shop, vault, profile
    }

    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    let features: FeatureAvailability
    let settings: NativeMemberAppSettings
    let sessionUser: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let appLinks: AppLinks?
    let viewSwitch: NativeViewSwitchState?
    @ObservedObject var bookings: ClientBookingsStore
    @ObservedObject var plans: ClientPlansStore
    let vault: ClientVaultFoldersStore?
    let inbox: InboxStore?
    let onSignOut: (() -> Void)?

    @State private var tab: Tab = .home
    @State private var selectedDate = Date()
    @State private var sheetCard: NativeBookingCard?
    @State private var sheetOffer: NativeBookingOffer?
    /// The gift voucher sheet (newer servers sell the gift in the app; older ones open the booking page).
    @State private var showGift = false
    @State private var showInbox = false
    @State private var didPickStartDay = false
    /// A discount code from a scanned QR code: shown in the Shop and checked on the next purchase.
    @State private var discountCode: String?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.nativeIncomingLinkRouter) private var incomingLinks
    @Environment(\.nativePushRegistrar) private var pushRegistrar
#if canImport(UIKit) && canImport(Combine)
    @StateObject private var keyboard = KeyboardObserver()
#endif
    private var keyboardVisible: Bool {
#if canImport(UIKit) && canImport(Combine)
        keyboard.isVisible
#else
        false
#endif
    }

    private var palette: MemberPalette { MemberPalette(theme: theme) }
    /// The screens kept from the current look (Profile, Vault, Messages) use the phone's own font here too.
    private var plainTypography: StudioTypography { StudioTypography(displayFontKey: "dm-sans", bodyFontKey: "dm-sans") }
    private var photos: [URL] { settings.photoURLs }
    private var tabs: [Tab] {
        var list: [Tab] = [.home, .book, .shop]
        if features.vaultEnabled { list.append(.vault) }
        list.append(.profile)
        return list
    }

    var body: some View {
        let palette = palette
        ZStack(alignment: .bottom) {
            palette.canvas.ignoresSafeArea()
            screen(palette)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // A frosted strip behind the clock, so scrolled content never runs into it.
                .overlay(alignment: .top) {
                    Color.clear
                        .frame(maxWidth: .infinity)
                        .frame(height: 0)
                        .background(.ultraThinMaterial, ignoresSafeAreaEdges: .top)
                }
            // The bar steps aside while typing, so the keyboard can push any field into view.
            if !keyboardVisible {
                tabBar(palette)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeOut(duration: 0.2), value: keyboardVisible)
        .tint(palette.deep)
        .environment(\.nativeTypography, plainTypography)
        .sheet(item: $sheetCard, onDismiss: { Task { await reload(force: false) } }) { card in
            MemberClassSheet(
                card: card,
                photo: MemberFormat.photo(for: card, in: photos),
                palette: palette,
                theme: theme,
                store: bookings,
                context: context,
                availableDate: selectedDate,
                onClose: { sheetCard = nil }
            )
        }
        .sheet(item: $sheetOffer, onDismiss: { Task { await plans.load() } }) { offer in
            MemberPurchaseSheet(
                offer: offer,
                palette: palette,
                theme: theme,
                store: bookings,
                context: context,
                availableDate: selectedDate,
                discountCode: discountCode,
                onDiscountUsed: { discountCode = nil },
                onClose: { sheetOffer = nil }
            )
        }
        .sheet(isPresented: $showGift, onDismiss: { Task { await reload(force: false) } }) {
            if let gifts = MemberGiftLogic.settings(in: bookings.snapshot) {
                MemberGiftSheet(
                    offers: MemberGiftLogic.giftableOffers(in: bookings.snapshot),
                    settings: gifts,
                    ownEmail: sessionUser?.email,
                    palette: palette,
                    theme: theme,
                    store: bookings,
                    context: context,
                    availableDate: selectedDate,
                    onClose: { showGift = false }
                )
            }
        }
        .sheet(isPresented: $showInbox) {
            // Members have one conversation with their studio, so Messages opens straight into it.
            LookChatScreen(
                context: context,
                mode: .member(
                    studioName: appMetadata?.appDisplayName ?? sessionUser?.studio.name ?? "",
                    logoURL: theme.logoURL
                ),
                clientId: nil,
                palette: palette,
                onClose: { showInbox = false }
            )
            .environment(\.memberShortLinks, true)
            .environment(\.nativeTypography, plainTypography)
            .presentationDragIndicator(.visible)
        }
        .task {
            // Always ask: the screens this shell replaced may have had their own load cut short.
            await bookings.load(availableDate: selectedDate, forceRefresh: bookings.snapshot != nil)
            await pickStartDayIfNeeded()
        }
        .task {
            if plans.snapshot == nil, !plans.isLoading { await plans.load() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await reload(force: true) } }
        }
#if canImport(Combine)
        // A scanned QR code or a tapped notification: the same requests the current screens answer.
        .onReceive(incomingLinks?.$bookingsTabPending.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { pending in
            if pending, incomingLinks?.takeBookingsTab() == true { tab = .book }
        }
        .onReceive(incomingLinks?.$discountCodePending.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { pending in
            guard pending != nil, let code = incomingLinks?.takeDiscountCode() else { return }
            discountCode = code
            tab = .shop
        }
        .onReceive(incomingLinks?.$offerPurchases.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { count in
            if count > 0 { Task { await reload(force: true); await plans.load() } }
        }
        .onReceive(incomingLinks?.$classRequest.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { request in
            guard let request else { return }
            incomingLinks?.classRequest = nil
            Task { await openScannedClass(request) }
        }
        .onReceive(pushRegistrar?.$openRequest.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { request in
            guard let request else { return }
            pushRegistrar?.consume(request)
            var known: [RootTab] = [.bookings, .plans, .profile]
            if features.inboxEnabled { known.append(.inbox) }
            switch NativePushRouting.tab(forType: request.type, role: .client, tabs: known) {
            case .inbox: showInbox = true
            case .bookings: tab = .book
            default: break
            }
        }
#endif
    }

    // MARK: Screens

    @ViewBuilder
    private func screen(_ palette: MemberPalette) -> some View {
        switch tab {
        case .home:
            MemberHomeScreen(
                palette: palette,
                theme: theme,
                photos: photos,
                firstName: sessionUser?.firstName ?? "",
                studioName: appMetadata?.appDisplayName ?? sessionUser?.studio.name ?? "",
                snapshot: bookings.snapshot,
                isLoading: bookings.isLoading,
                errorMessage: bookings.errorMessage,
                inbox: features.inboxEnabled ? inbox : nil,
                inboxEnabled: features.inboxEnabled,
                onOpenInbox: { showInbox = true },
                onOpenCard: open,
                onSeeAll: { select(.book) },
                onRefresh: { await reload(force: true) }
            )
        case .book:
            MemberBookScreen(
                palette: palette,
                photos: photos,
                snapshot: bookings.snapshot,
                isLoading: bookings.isLoading,
                errorMessage: bookings.errorMessage,
                selectedDate: selectedDate,
                studioKey: context.studioSubdomain,
                onSelectDate: { date in
                    selectedDate = date
                    Task { await bookings.load(availableDate: date) }
                },
                onOpenCard: open,
                onOpenShop: { select(.shop) },
                onRefresh: { await reload(force: true) }
            )
        case .shop:
            MemberShopScreen(
                palette: palette,
                snapshot: bookings.snapshot,
                plans: plans,
                studioKey: context.studioSubdomain,
                onBuy: { offer in
                    MemberHaptics.tap()
                    sheetOffer = offer
                },
                giftVoucherURL: ClientBookingsLiveScreen.giftVoucherPageURL(baseURL: context.baseURL, studioSubdomain: context.studioSubdomain),
                discountCode: discountCode,
                onRemoveDiscount: { discountCode = nil },
                onGift: {
                    MemberHaptics.tap()
                    showGift = true
                },
                onRefresh: {
                    await reload(force: true)
                    await plans.load()
                }
            )
        case .vault:
            ClientVaultFoldersLiveScreen(context: context, theme: theme, typography: plainTypography, store: vault)
                .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 84) }
        case .profile:
            LiveProfileScreen(
                role: .client,
                user: sessionUser,
                appMetadata: appMetadata,
                appLinks: appLinks,
                context: context,
                theme: theme,
                typography: plainTypography,
                viewSwitch: viewSwitch,
                onSignOut: onSignOut
            )
            .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 84) }
        }
    }

    // MARK: Tab bar

    private func tabBar(_ palette: MemberPalette) -> some View {
        MemberTabBarRow(tabs: tabs, selected: tab, palette: palette) { select($0) }
            .padding(.horizontal, 8)
            .frame(height: 68)
            .background(.ultraThinMaterial, in: Capsule())
            .overlay(Capsule().strokeBorder(Color.black.opacity(0.05), lineWidth: 1))
            .shadow(color: .black.opacity(0.14), radius: 16, y: 12)
            .padding(.horizontal, 16)
            .padding(.bottom, 2)
    }

    fileprivate static func title(_ tab: Tab) -> String {
        switch tab {
        case .home: return "Home"
        case .book: return "Book"
        case .shop: return "Shop"
        case .vault: return "Vault"
        case .profile: return "Profile"
        }
    }

    fileprivate static func symbol(_ tab: Tab, active: Bool) -> String {
        switch tab {
        case .home: return active ? "house.fill" : "house"
        case .book: return "calendar"
        case .shop: return active ? "bag.fill" : "bag"
        case .vault: return active ? "play.circle.fill" : "play.circle"
        case .profile: return active ? "person.fill" : "person"
        }
    }

    // MARK: Actions

    private func select(_ next: Tab) {
        guard next != tab else { return }
        MemberHaptics.select()
        withAnimation(.spring(response: 0.38, dampingFraction: 0.82)) { tab = next }
    }

    private func open(_ card: NativeBookingCard) {
        MemberHaptics.tap()
        sheetCard = card
    }

    private func reload(force: Bool) async {
        await bookings.load(availableDate: selectedDate, forceRefresh: force)
    }

    /// Late in the day, when nothing is left to book today, Home and Book open on tomorrow.
    private func pickStartDayIfNeeded() async {
        guard !didPickStartDay, let snapshot = bookings.snapshot else { return }
        didPickStartDay = true
        let now = Date()
        let hasBookableToday = snapshot.bookNext.contains { $0.actionKind != nil && ($0.startsAt ?? now) > now }
        guard !hasBookableToday, Calendar.current.isDateInToday(selectedDate),
              let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: now)) else { return }
        selectedDate = tomorrow
        await bookings.load(availableDate: tomorrow)
    }

    /// A scanned class code: show its day and open its sheet. Nothing is booked without a tap.
    private func openScannedClass(_ request: NativeClassOpenRequest) async {
        let day = request.startsAt ?? selectedDate
        tab = .book
        selectedDate = day
        await bookings.load(availableDate: day)
        if let card = bookings.snapshot?.bookNext.first(where: { $0.id == request.classSessionId }) {
            sheetCard = card
        }
    }
}

// MARK: - Shared screen parts

/// The floating bar's row of tabs. Tap a tab, or press and slide: the highlight follows the finger across the
/// tabs and the screen changes to the one it is let go on.
private struct MemberTabBarRow: View {
    typealias Tab = MemberAppShell.Tab

    let tabs: [Tab]
    let selected: Tab
    let palette: MemberPalette
    let onSelect: (Tab) -> Void

    /// Where the finger is along the row while it is pressed; nil when nothing is touching the bar.
    @State private var fingerX: CGFloat?
    @State private var hovered: Tab?

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let slot = width / CGFloat(max(tabs.count, 1))
            let restX = (CGFloat(tabs.firstIndex(of: selected) ?? 0) + 0.5) * slot
            let pillX = fingerX.map { min(max($0, slot / 2), width - slot / 2) } ?? restX
            let lit = hovered ?? selected

            ZStack {
                Capsule()
                    .fill(palette.soft)
                    .frame(width: max(slot - 2, 0), height: 52)
                    .scaleEffect(fingerX == nil ? 1 : 1.07)
                    .shadow(color: .black.opacity(fingerX == nil ? 0 : 0.10), radius: 8, y: 3)
                    .position(x: pillX, y: geometry.size.height / 2)

                HStack(spacing: 0) {
                    ForEach(tabs, id: \.self) { item in
                        let isOn = item == lit
                        VStack(spacing: 3) {
                            Image(systemName: MemberAppShell.symbol(item, active: isOn))
                                .font(.system(size: 19, weight: .semibold))
                                .frame(height: 23)
                            Text(MemberAppShell.title(item))
                                .font(.system(size: 11, weight: .bold))
                        }
                        .foregroundStyle(isOn ? palette.deep : palette.muted)
                        .frame(width: slot, height: 52)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(MemberAppShell.title(item))
                        .accessibilityAddTraits(item == selected ? [.isButton, .isSelected] : .isButton)
                        .accessibilityAction { onSelect(item) }
                    }
                }
                .animation(.easeOut(duration: 0.14), value: lit)
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .local)
                    .onChanged { value in
                        let over = tab(at: value.location.x, slot: slot)
                        if hovered != over {
                            // A tick each time the highlight crosses onto another tab.
                            if hovered != nil { MemberHaptics.select() }
                            hovered = over
                        }
                        if fingerX == nil {
                            withAnimation(.spring(response: 0.26, dampingFraction: 0.78)) { fingerX = value.location.x }
                        } else {
                            fingerX = value.location.x
                        }
                    }
                    .onEnded { value in
                        let target = tab(at: value.location.x, slot: slot)
                        withAnimation(.spring(response: 0.38, dampingFraction: 0.8)) {
                            fingerX = nil
                            hovered = nil
                            onSelect(target)
                        }
                    }
            )
        }
        .frame(height: 52)
    }

    private func tab(at x: CGFloat, slot: CGFloat) -> Tab {
        guard slot > 0, !tabs.isEmpty else { return selected }
        return tabs[min(max(Int(x / slot), 0), tabs.count - 1)]
    }
}

private struct MemberScreenTitle: View {
    let text: String
    let palette: MemberPalette

    var body: some View {
        Text(text)
            .font(.system(size: 34, weight: .heavy))
            .tracking(-1.1)
            .foregroundStyle(palette.ink)
    }
}

private struct MemberNotice: View {
    let message: String
    let palette: MemberPalette

    var body: some View {
        Text(message)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(palette.danger)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
            .padding(.horizontal, 16)
    }
}

/// One class in a list: picture, time, name, teacher and what you can do.
private struct MemberClassRow: View {
    let card: NativeBookingCard
    let photo: URL?
    let palette: MemberPalette
    let showsDay: Bool
    var showsLocation = false
    let action: () -> Void

    private var isBooked: Bool { card.actionKind == .cancel }
    private var pill: (text: String, strong: Bool) {
        if isBooked { return ("Booked", false) }
        switch card.actionKind {
        case .book: return ("Book", true)
        case .waitlist: return ("Waitlist", false)
        default: return (card.isOnWaitlist ? "On the list" : "Full", false)
        }
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 13) {
                MemberClassThumb(card: card, photo: photo, palette: palette)
                VStack(alignment: .leading, spacing: 2) {
                    Text(timeLine)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(showsDay ? palette.deep : palette.muted)
                    Text(card.title)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(palette.ink)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(detailLine)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(lowSpots ? palette.warn : palette.muted)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                MemberPill(
                    text: pill.text,
                    foreground: pill.strong ? palette.onBrand : palette.deep,
                    background: pill.strong ? palette.brand : palette.soft
                )
            }
            .padding(.leading, 10)
            .padding(.trailing, 14)
            .padding(.vertical, 10)
            .memberCard(palette)
        }
        .buttonStyle(MemberPressStyle())
    }

    private var lowSpots: Bool {
        !isBooked && card.actionKind == .book && (card.remainingSpots ?? 99) <= 3
    }

    private var timeLine: String {
        let time = MemberFormat.time(card.startsAt)
        if showsDay { return "\(MemberFormat.day(card.startsAt)) · \(time)" }
        if let minutes = MemberFormat.minutes(from: card.startsAt, to: card.endsAt) { return "\(time) · \(minutes) min" }
        return time.isEmpty ? card.scheduleLabel : time
    }

    private var detailLine: String {
        let teacher = MemberFormat.firstName(card.teacherName)
        if isBooked { return "\(teacher) · \(card.locationName)" }
        let who = showsLocation ? "\(teacher) · \(card.locationName)" : teacher
        if let label = card.availabilityLabel, !label.isEmpty { return "\(who) · \(label)" }
        return who
    }
}

// MARK: - Home

private struct MemberHomeScreen: View {
    let palette: MemberPalette
    let theme: StudioTheme
    let photos: [URL]
    let firstName: String
    let studioName: String
    let snapshot: ClientBookingsSnapshot?
    let isLoading: Bool
    let errorMessage: String?
    let inbox: InboxStore?
    let inboxEnabled: Bool
    let onOpenInbox: () -> Void
    let onOpenCard: (NativeBookingCard) -> Void
    let onSeeAll: () -> Void
    let onRefresh: () async -> Void

    private var upcoming: [NativeBookingCard] {
        (snapshot?.upcoming ?? []).sorted { ($0.startsAt ?? .distantFuture) < ($1.startsAt ?? .distantFuture) }
    }
    private var picks: [NativeBookingCard] {
        let now = Date()
        return (snapshot?.bookNext ?? [])
            .filter { $0.actionKind == .book && ($0.startsAt ?? now) > now }
            .sorted { ($0.startsAt ?? .distantFuture) < ($1.startsAt ?? .distantFuture) }
            .prefix(8)
            .map { $0 }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    logo
                    Spacer()
                    if inboxEnabled {
                        MemberInboxButton(store: inbox, palette: palette, action: onOpenInbox)
                    }
                }
                .padding(.horizontal, 24)

                Text(MemberFormat.longDay(Date()))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 24)
                    .padding(.top, 24)
                MemberScreenTitle(
                    text: firstName.isEmpty ? MemberFormat.greeting() : "\(MemberFormat.greeting()), \(firstName)",
                    palette: palette
                )
                .padding(.horizontal, 24)
                .padding(.top, 2)

                if let errorMessage, snapshot == nil {
                    MemberNotice(message: errorMessage, palette: palette).padding(.top, 18)
                    Button("Try again") { Task { await onRefresh() } }
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(palette.deep)
                        .frame(minHeight: 44)
                        .padding(.horizontal, 24)
                }

                if let next = upcoming.first {
                    hero(next).padding(.horizontal, 24).padding(.top, 20)
                } else if snapshot != nil {
                    emptyHero.padding(.horizontal, 24).padding(.top, 20)
                } else if isLoading {
                    RoundedRectangle(cornerRadius: 30, style: .continuous)
                        .fill(palette.soft)
                        .frame(height: 300)
                        .padding(.horizontal, 24)
                        .padding(.top, 20)
                }

                if !picks.isEmpty {
                    HStack(alignment: .firstTextBaseline) {
                        Text("Book your next one")
                            .font(.system(size: 22, weight: .heavy))
                            .tracking(-0.6)
                            .foregroundStyle(palette.ink)
                        Spacer()
                        Button("See all", action: onSeeAll)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(palette.deep)
                            .frame(minHeight: 44)
                    }
                    .padding(.horizontal, 24)
                    .padding(.top, 22)

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 12) {
                            ForEach(picks) { card in
                                pickCard(card)
                            }
                        }
                        .padding(.horizontal, 24)
                        .padding(.vertical, 6)
                    }
                    .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
                }

                if upcoming.count > 1 {
                    Text("Coming up")
                        .font(.system(size: 22, weight: .heavy))
                        .tracking(-0.6)
                        .foregroundStyle(palette.ink)
                        .padding(.horizontal, 24)
                        .padding(.top, 24)
                    VStack(spacing: 10) {
                        ForEach(upcoming.dropFirst()) { card in
                            MemberClassRow(
                                card: card,
                                photo: MemberFormat.photo(for: card, in: photos),
                                palette: palette,
                                showsDay: true
                            ) { onOpenCard(card) }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                }
            }
            .padding(.top, 12)
            .padding(.bottom, 110)
        }
        .scrollIndicators(.hidden)
        .refreshable { await onRefresh() }
    }

    @ViewBuilder
    private var logo: some View {
        if let url = theme.logoURL {
            AsyncImage(url: url) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFit()
                } else {
                    Color.clear
                }
            }
            .frame(maxWidth: 170, maxHeight: 54, alignment: .leading)
            .accessibilityLabel(studioName)
        } else {
            Text(studioName)
                .font(.system(size: 24, weight: .heavy))
                .tracking(-0.8)
                .foregroundStyle(palette.ink)
        }
    }

    private func hero(_ card: NativeBookingCard) -> some View {
        let photo = MemberFormat.photo(for: card, in: photos)
        let hasPhoto = photo != nil
        let foreground: Color = hasPhoto ? .white : palette.onBrand
        return Button {
            onOpenCard(card)
        } label: {
            ZStack(alignment: .topLeading) {
                if hasPhoto {
                    MemberPhoto(url: photo, palette: palette)
                    LinearGradient(colors: [.black.opacity(0.05), .black.opacity(0.78)], startPoint: .center, endPoint: .bottom)
                } else {
                    palette.brand
                }
                Text("Your next class · \(MemberFormat.day(card.startsAt))")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(hasPhoto ? Color.black : palette.brand)
                    .padding(.horizontal, 13)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(hasPhoto ? Color.white.opacity(0.94) : palette.onBrand))
                    .padding(16)
                VStack(alignment: .leading, spacing: 5) {
                    Spacer(minLength: 0)
                    Text(MemberFormat.time(card.startsAt))
                        .font(.system(size: 46, weight: .heavy))
                        .tracking(-1.8)
                    Text(card.title)
                        .font(.system(size: 24, weight: .bold))
                        .tracking(-0.6)
                        .multilineTextAlignment(.leading)
                    Text(heroDetail(card))
                        .font(.system(size: 15, weight: .medium))
                        .opacity(0.92)
                        .multilineTextAlignment(.leading)
                }
                .foregroundStyle(foreground)
                .padding(20)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            }
            .frame(height: hasPhoto ? 380 : 250)
            .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
            .shadow(color: .black.opacity(0.18), radius: 19, y: 16)
        }
        .buttonStyle(MemberPressStyle())
        .accessibilityLabel("Your next class, \(card.title), \(MemberFormat.day(card.startsAt)) at \(MemberFormat.time(card.startsAt))")
    }

    private func heroDetail(_ card: NativeBookingCard) -> String {
        var parts = ["with \(MemberFormat.firstName(card.teacherName))", card.locationName]
        if let minutes = MemberFormat.minutes(from: card.startsAt, to: card.endsAt) { parts.append("\(minutes) min") }
        return parts.joined(separator: " · ")
    }

    private var emptyHero: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Nothing booked yet")
                .font(.system(size: 26, weight: .heavy))
                .tracking(-0.8)
            Text("Pick a class and you're in with three taps.")
                .font(.system(size: 15, weight: .medium))
            Button(action: onSeeAll) {
                Text("Find a class")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(palette.brand)
                    .padding(.horizontal, 22)
                    .frame(height: 48)
                    .background(Capsule().fill(palette.onBrand))
            }
            .buttonStyle(MemberPressStyle())
        }
        .foregroundStyle(palette.onBrand)
        .padding(22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 30, style: .continuous).fill(palette.brand))
    }

    private func pickCard(_ card: NativeBookingCard) -> some View {
        let photo = MemberFormat.photo(for: card, in: photos)
        return Button {
            onOpenCard(card)
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                if photo != nil {
                    MemberPhoto(url: photo, palette: palette)
                        .frame(width: 168, height: 132)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text("\(MemberFormat.day(card.startsAt)) · \(MemberFormat.time(card.startsAt))")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(palette.deep)
                    Text(card.title)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(palette.ink)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text([MemberFormat.firstName(card.teacherName), card.availabilityLabel ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .lineLimit(1)
                }
                .padding(.horizontal, 14)
                .padding(.top, 12)
                .padding(.bottom, 14)
                .frame(width: 168, alignment: .leading)
                Spacer(minLength: 0)
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .background(palette.card)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .shadow(color: .black.opacity(0.07), radius: 3, y: 1)
        }
        .buttonStyle(MemberPressStyle())
    }
}

/// The round messages button on Home, with a red dot when something is unread.
private struct MemberInboxButton: View {
    let store: InboxStore?
    let palette: MemberPalette
    let action: () -> Void

    var body: some View {
        if let store {
            MemberInboxButtonLive(store: store, palette: palette, action: action)
        } else {
            MemberInboxButtonFace(unread: 0, palette: palette, action: action)
        }
    }
}

private struct MemberInboxButtonLive: View {
    @ObservedObject var store: InboxStore
    let palette: MemberPalette
    let action: () -> Void
    /// When the member last opened Messages (the phone remembers it; see `MemberInboxSeen`).
    @AppStorage(MemberInboxSeen.key) private var lastSeenAt: Double = 0
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let studioWroteSince = MemberInboxSeen.hasUnread(latestStudioMessageAt: store.latestStudioMessageAt, lastSeenAt: lastSeenAt)
        MemberInboxButtonFace(
            unread: (store.snapshot?.threads ?? []).reduce(0) { $0 + $1.unreadCount } + (studioWroteSince ? 1 : 0),
            palette: palette,
            action: action
        )
        .onChange(of: scenePhase) { _, phase in
            // Back in the app: look for replies, so the dot is right.
            guard phase == .active, !store.isLoading else { return }
            Task { await store.load(title: "Inbox", summary: "Chat with your studio.") }
        }
    }
}

private struct MemberInboxButtonFace: View {
    let unread: Int
    let palette: MemberPalette
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "bubble.left")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(palette.ink)
                .frame(width: 46, height: 46)
                .background(Circle().fill(palette.card).shadow(color: .black.opacity(0.07), radius: 3, y: 1))
                .overlay(alignment: .topTrailing) {
                    if unread > 0 {
                        Circle()
                            .fill(Color(.sRGB, red: 0.83, green: 0.24, blue: 0.16, opacity: 1))
                            .frame(width: 11, height: 11)
                            .overlay(Circle().strokeBorder(palette.card, lineWidth: 2))
                            .offset(x: -8, y: 8)
                    }
                }
        }
        .buttonStyle(MemberPressStyle())
        .accessibilityLabel(unread > 0 ? "Messages, \(unread) new" : "Messages")
    }
}

// MARK: - Book

private struct MemberBookScreen: View {
    let palette: MemberPalette
    let photos: [URL]
    let snapshot: ClientBookingsSnapshot?
    let isLoading: Bool
    let errorMessage: String?
    let selectedDate: Date
    let studioKey: String
    let onSelectDate: (Date) -> Void
    let onOpenCard: (NativeBookingCard) -> Void
    let onOpenShop: () -> Void
    let onRefresh: () async -> Void

    @AppStorage private var storedLocation: String

    init(
        palette: MemberPalette,
        photos: [URL],
        snapshot: ClientBookingsSnapshot?,
        isLoading: Bool,
        errorMessage: String?,
        selectedDate: Date,
        studioKey: String,
        onSelectDate: @escaping (Date) -> Void,
        onOpenCard: @escaping (NativeBookingCard) -> Void,
        onOpenShop: @escaping () -> Void,
        onRefresh: @escaping () async -> Void
    ) {
        self.palette = palette
        self.photos = photos
        self.snapshot = snapshot
        self.isLoading = isLoading
        self.errorMessage = errorMessage
        self.selectedDate = selectedDate
        self.studioKey = studioKey
        self.onSelectDate = onSelectDate
        self.onOpenCard = onOpenCard
        self.onOpenShop = onOpenShop
        self.onRefresh = onRefresh
        _storedLocation = AppStorage(wrappedValue: "", "CurrentNative.member.location.\(studioKey)")
    }

    private var calendar: Calendar { .current }
    private var days: [Date] {
        let start = calendar.startOfDay(for: Date())
        return (0..<28).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
    }

    /// Every class on the chosen day: the ones still open, plus the ones the member has booked.
    private var dayCards: [NativeBookingCard] {
        let now = Date()
        let open = (snapshot?.bookNext ?? []).filter { ($0.startsAt ?? now) > now }
        let booked = (snapshot?.upcoming ?? []).filter {
            guard let start = $0.startsAt else { return false }
            return calendar.isDate(start, inSameDayAs: selectedDate) && start > now
        }
        let bookedSessions = Set(booked.compactMap(\.sessionId))
        return (open.filter { !bookedSessions.contains($0.id) } + booked)
            .sorted { ($0.startsAt ?? .distantFuture) < ($1.startsAt ?? .distantFuture) }
    }

    private var locations: [NativeCreditLocationChoice] {
        var seen = Set<String>()
        var list: [NativeCreditLocationChoice] = []
        for balance in snapshot?.creditBalances ?? [] where seen.insert(balance.locationId).inserted {
            list.append(NativeCreditLocationChoice(id: balance.locationId, name: balance.locationName))
        }
        for card in dayCards {
            if let id = card.locationId, seen.insert(id).inserted {
                list.append(NativeCreditLocationChoice(id: id, name: card.locationName))
            }
        }
        return list
    }

    /// The chosen location; before any choice, wherever the member's next class is. "all" means every location.
    private var activeLocation: NativeCreditLocationChoice? {
        if storedLocation == "all" { return nil }
        if let chosen = locations.first(where: { $0.id == storedLocation }) { return chosen }
        let usual = (snapshot?.upcoming ?? [])
            .sorted { ($0.startsAt ?? .distantFuture) < ($1.startsAt ?? .distantFuture) }
            .first?.locationId
        return locations.first(where: { $0.id == usual })
    }

    private var visibleCards: [NativeBookingCard] {
        guard let activeLocation else { return dayCards }
        return dayCards.filter { $0.locationId == activeLocation.id }
    }

    private var creditsText: String {
        var count = snapshot?.totalCredits ?? 0
        // Where credits belong to one location, show what can be used at the chosen one.
        if snapshot?.locationScopedCredits == true, let activeLocation {
            count = snapshot?.creditBalances.first(where: { $0.locationId == activeLocation.id })?.credits ?? 0
        }
        return count > 0 ? MemberFormat.credits(count) : "Get classes"
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    MemberScreenTitle(text: "Book", palette: palette)
                    Spacer()
                    Button(action: onOpenShop) {
                        MemberPill(text: creditsText, foreground: palette.deep, background: palette.soft)
                    }
                    .buttonStyle(MemberPressStyle())
                    .accessibilityHint("Opens the Shop")
                }
                .padding(.horizontal, 24)

                if locations.count > 1 {
                    locationMenu.padding(.horizontal, 24).padding(.top, 12)
                }

                dayStrip.padding(.top, 16)

                Text(MemberFormat.longDay(selectedDate))
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 24)
                    .padding(.top, 20)

                if let errorMessage, snapshot == nil {
                    MemberNotice(message: errorMessage, palette: palette).padding(.top, 12)
                }

                VStack(spacing: 10) {
                    ForEach(visibleCards) { card in
                        MemberClassRow(
                            card: card,
                            photo: MemberFormat.photo(for: card, in: photos),
                            palette: palette,
                            showsDay: false,
                            showsLocation: activeLocation == nil && locations.count > 1
                        ) { onOpenCard(card) }
                    }
                    if visibleCards.isEmpty {
                        if isLoading {
                            ForEach(0..<3, id: \.self) { _ in
                                RoundedRectangle(cornerRadius: 24, style: .continuous)
                                    .fill(palette.soft)
                                    .frame(height: 86)
                            }
                        } else {
                            emptyDay
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .animation(.easeOut(duration: 0.2), value: visibleCards.map(\.id))
            }
            .padding(.top, 12)
            .padding(.bottom, 110)
        }
        .scrollIndicators(.hidden)
        .refreshable { await onRefresh() }
    }

    private var locationMenu: some View {
        Menu {
            Button("All locations") { storedLocation = "all" }
            ForEach(locations) { location in
                Button(location.name) { storedLocation = location.id }
            }
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "mappin.and.ellipse")
                    .font(.system(size: 14, weight: .semibold))
                Text(activeLocation?.name ?? "All locations")
                    .font(.system(size: 15, weight: .semibold))
                Image(systemName: "chevron.down")
                    .font(.system(size: 12, weight: .bold))
            }
            .foregroundStyle(palette.ink)
            .padding(.horizontal, 15)
            .frame(height: 44)
            .background(Capsule().fill(palette.card).shadow(color: .black.opacity(0.07), radius: 3, y: 1))
        }
        .accessibilityLabel("Location, \(activeLocation?.name ?? "all locations")")
    }

    private var dayStrip: some View {
        let bookedDays = Set((snapshot?.upcoming ?? []).compactMap { $0.startsAt.map { calendar.startOfDay(for: $0) } })
        return ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(days, id: \.self) { day in
                        let isOn = calendar.isDate(day, inSameDayAs: selectedDate)
                        Button {
                            MemberHaptics.select()
                            onSelectDate(day)
                        } label: {
                            VStack(spacing: 2) {
                                Text(Self.weekday(day))
                                    .font(.system(size: 12, weight: .semibold))
                                Text("\(calendar.component(.day, from: day))")
                                    .font(.system(size: 19, weight: .heavy))
                                Circle()
                                    .fill(bookedDays.contains(day) ? (isOn ? palette.onBrand : palette.deep) : .clear)
                                    .frame(width: 5, height: 5)
                            }
                            .foregroundStyle(isOn ? palette.onBrand : palette.ink)
                            .frame(width: 50, height: 70)
                            .background(
                                RoundedRectangle(cornerRadius: 22, style: .continuous)
                                    .fill(isOn ? palette.brand : palette.card)
                            )
                        }
                        .buttonStyle(MemberPressStyle())
                        .id(day)
                        .accessibilityLabel(MemberFormat.longDay(day))
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 20)
            }
            .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
            .onChange(of: selectedDate) { _, date in
                withAnimation(.easeInOut(duration: 0.25)) {
                    proxy.scrollTo(calendar.startOfDay(for: date), anchor: .center)
                }
            }
        }
    }

    private var emptyDay: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("No classes this day")
                .font(.system(size: 18, weight: .heavy))
                .foregroundStyle(palette.ink)
            Text(activeLocation == nil ? "Try another day." : "Try another day, or look at all locations.")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(palette.soft))
    }

    private static func weekday(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE"
        return formatter.string(from: date)
    }
}

// MARK: - Shop

extension MemberShopScreen {
    /// "Code LEAFLET10 is ready": the code from a scanned QR code, used on the next pack or membership.
    func discountBanner(_ code: String) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Image(systemName: "tag.fill")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(palette.onBrand)
                .frame(width: 38, height: 38)
                .background(Circle().fill(palette.brand))
            VStack(alignment: .leading, spacing: 2) {
                Text("Code \(code) is ready")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(palette.ink)
                Text("Choose what to buy. We'll take the discount off before you pay.")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Button(action: onRemoveDiscount) {
                Image(systemName: "xmark")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(palette.muted)
                    .frame(width: 30, height: 30)
            }
            .accessibilityLabel("Remove code")
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(palette.soft))
    }
}

private struct MemberShopScreen: View {
    enum Group: String, CaseIterable, Identifiable {
        case memberships, packs, singles
        var id: String { rawValue }
        var title: String {
            switch self {
            case .memberships: return "Memberships"
            case .packs: return "Class packs"
            case .singles: return "Single classes"
            }
        }
    }

    let palette: MemberPalette
    let snapshot: ClientBookingsSnapshot?
    @ObservedObject var plans: ClientPlansStore
    let studioKey: String
    let onBuy: (NativeBookingOffer) -> Void
    let giftVoucherURL: URL?
    /// A scanned discount code waiting for the next purchase (nil when none).
    var discountCode: String? = nil
    var onRemoveDiscount: () -> Void = {}
    /// Opens the in-app gift sheet. Used only when the server offers in-app gifts and something is giftable.
    let onGift: () -> Void
    let onRefresh: () async -> Void

    @State private var group: Group = .memberships
    @State private var bookingPendingCancel: NativeBookingCard?
    @State private var planPendingCancel: NativeBookingCard?
    @AppStorage private var storedLocation: String
    @Environment(\.openURL) private var openURL
    @Namespace private var segment

    init(
        palette: MemberPalette,
        snapshot: ClientBookingsSnapshot?,
        plans: ClientPlansStore,
        studioKey: String,
        onBuy: @escaping (NativeBookingOffer) -> Void,
        giftVoucherURL: URL?,
        discountCode: String? = nil,
        onRemoveDiscount: @escaping () -> Void = {},
        onGift: @escaping () -> Void = {},
        onRefresh: @escaping () async -> Void
    ) {
        self.discountCode = discountCode
        self.onRemoveDiscount = onRemoveDiscount
        self.palette = palette
        self.snapshot = snapshot
        self.plans = plans
        self.studioKey = studioKey
        self.onBuy = onBuy
        self.giftVoucherURL = giftVoucherURL
        self.onGift = onGift
        self.onRefresh = onRefresh
        _storedLocation = AppStorage(wrappedValue: "", "CurrentNative.member.location.\(studioKey)")
    }

    /// Locations that sell something, and what each sells: the same rules as today's "Get class credits".
    private var locations: [NativeCreditLocationChoice] {
        snapshot.map { ClientBookingsRootScreen.creditLocations(in: $0) } ?? []
    }
    private var activeLocation: NativeCreditLocationChoice? {
        if let chosen = locations.first(where: { $0.id == storedLocation }) { return chosen }
        let usual = (snapshot?.upcoming ?? [])
            .sorted { ($0.startsAt ?? .distantFuture) < ($1.startsAt ?? .distantFuture) }
            .first?.locationId
        return locations.first(where: { $0.id == usual }) ?? locations.first
    }
    private var offers: [NativeBookingOffer] {
        guard let snapshot, let activeLocation else { return [] }
        return ClientBookingsRootScreen.visibleOffers(in: snapshot, locationID: activeLocation.id)
    }
    private func offers(in group: Group) -> [NativeBookingOffer] {
        offers.filter { offer in
            switch group {
            case .memberships: return offer.option.bookingType == "recurring"
            case .packs: return offer.option.bookingType == "pack" || offer.option.bookingType == "intro"
            case .singles: return offer.option.bookingType == "single"
            }
        }
        .sorted { first, second in
            if (first.option.bookingType == "intro") != (second.option.bookingType == "intro") {
                return first.option.bookingType == "intro"
            }
            return first.option.price < second.option.price
        }
    }
    private var groups: [Group] { Group.allCases.filter { !offers(in: $0).isEmpty } }
    private var activeGroup: Group { groups.contains(group) ? group : (groups.first ?? .memberships) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                MemberScreenTitle(text: "Shop", palette: palette)
                    .padding(.horizontal, 24)

                wallet.padding(.horizontal, 24).padding(.top, 16)

                if let discountCode {
                    discountBanner(discountCode).padding(.horizontal, 16).padding(.top, 14)
                }

                if let message = plans.errorMessage, plans.snapshot == nil {
                    MemberNotice(message: message, palette: palette).padding(.top, 14)
                }

                // Buying comes first; what the member already has sits underneath.
                if !groups.isEmpty {
                    sectionTitle("Get more classes")
                    if locations.count > 1 {
                        locationMenu.padding(.horizontal, 24).padding(.top, 12)
                    }
                    if groups.count > 1 {
                        segments.padding(.horizontal, 24).padding(.top, 14)
                    }
                    let list = offers(in: activeGroup)
                    let best = bestValueID(in: list)
                    VStack(spacing: 10) {
                        ForEach(list) { offer in
                            offerCard(offer, isBest: offer.id == best)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                    .animation(.easeOut(duration: 0.2), value: activeGroup)
                }

                if let snapshot, ClientBookingsRootScreen.showsGiftVouchers(in: snapshot), let giftVoucherURL {
                    Button {
                        // Sold right here when the server offers it; otherwise the booking page opens, as before.
                        if !MemberGiftLogic.giftableOffers(in: snapshot).isEmpty {
                            onGift()
                        } else {
                            openURL(giftVoucherURL)
                        }
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("Gift vouchers")
                                    .font(.system(size: 17, weight: .bold))
                                    .foregroundStyle(palette.ink)
                                Text("Buy classes for someone else.")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(palette.muted)
                            }
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(palette.muted)
                        }
                        .padding(18)
                        .memberCard(palette)
                    }
                    .buttonStyle(MemberPressStyle())
                    .padding(.horizontal, 16)
                    .padding(.top, 22)
                }

                let myPlans = plans.snapshot?.plans ?? []
                if !myPlans.isEmpty {
                    sectionTitle("Yours")
                    VStack(spacing: 10) {
                        ForEach(myPlans) { plan in
                            planCard(plan)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                }
            }
            .padding(.top, 12)
            .padding(.bottom, 110)
        }
        .scrollIndicators(.hidden)
        .refreshable { await onRefresh() }
        .modifier(
            NativeCancelConfirmationModifier(
                booking: $bookingPendingCancel,
                plan: $planPendingCancel,
                onCancelBooking: { _ in },
                onCancelPlan: { plan in
                    Task { _ = await plans.cancel(planId: plan.id) }
                }
            )
        )
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 22, weight: .heavy))
            .tracking(-0.6)
            .foregroundStyle(palette.ink)
            .padding(.horizontal, 24)
            .padding(.top, 26)
    }

    /// The one place credits are shown in full.
    private var wallet: some View {
        let total = snapshot?.totalCredits ?? 0
        return VStack(alignment: .leading, spacing: 0) {
            Text(total > 0 ? "YOU HAVE" : "NOTHING TO BOOK WITH YET")
                .font(.system(size: 13, weight: .bold))
                .tracking(0.8)
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("\(total)")
                    .font(.system(size: 64, weight: .heavy))
                    .tracking(-3)
                    .contentTransition(.numericText())
                    .animation(.snappy, value: total)
                Text(total == 1 ? "credit" : "credits")
                    .font(.system(size: 19, weight: .bold))
            }
            .padding(.top, 2)
            if snapshot?.locationScopedCredits == true, let balances = snapshot?.creditBalances, !balances.isEmpty {
                Rectangle().fill(palette.track).frame(height: 1).padding(.top, 12)
                VStack(spacing: 6) {
                    ForEach(balances) { balance in
                        HStack {
                            Text(balance.locationName)
                            Spacer()
                            Text("\(balance.credits)")
                        }
                        .font(.system(size: 14, weight: .semibold))
                    }
                }
                .padding(.top, 12)
            } else {
                Text(total > 0 ? "One credit books one class." : "Pick a membership or a pack below.")
                    .font(.system(size: 14, weight: .semibold))
                    .padding(.top, 8)
            }
        }
        .foregroundStyle(palette.onBrand)
        .padding(22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 30, style: .continuous).fill(palette.brand))
        .shadow(color: .black.opacity(0.14), radius: 16, y: 14)
        .accessibilityElement(children: .combine)
    }

    private func planCard(_ plan: NativeBookingCard) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top) {
                Text(plan.title)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                if plan.tone == .warning {
                    MemberPill(text: "Needs attention", foreground: palette.danger, background: palette.soft, height: 28)
                }
            }
            Text(plan.teacherName)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(palette.deep)
            Text("\(plan.scheduleLabel) · \(plan.locationName)")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(palette.muted)
                .fixedSize(horizontal: false, vertical: true)
            if plan.tone == .warning, let detail = plan.bookingActionDescription, !detail.isEmpty {
                Text(detail)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if plan.actionKind == .cancel {
                Button {
                    MemberHaptics.warning()
                    planPendingCancel = plan
                } label: {
                    Text(plans.mutatingPlanId == plan.id ? "Cancelling…" : "Cancel plan")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(palette.danger)
                        .frame(minHeight: 44, alignment: .leading)
                }
                .disabled(plans.mutatingPlanId == plan.id)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.top, 18)
        .padding(.bottom, plan.actionKind == .cancel ? 6 : 18)
        .memberCard(palette)
    }

    private var locationMenu: some View {
        Menu {
            ForEach(locations) { location in
                Button(location.name) { storedLocation = location.id }
            }
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "mappin.and.ellipse")
                    .font(.system(size: 14, weight: .semibold))
                Text(activeLocation?.name ?? "")
                    .font(.system(size: 15, weight: .semibold))
                Image(systemName: "chevron.down")
                    .font(.system(size: 12, weight: .bold))
            }
            .foregroundStyle(palette.ink)
            .padding(.horizontal, 15)
            .frame(height: 44)
            .background(Capsule().fill(palette.card).shadow(color: .black.opacity(0.07), radius: 3, y: 1))
        }
        .accessibilityLabel("Location, \(activeLocation?.name ?? "")")
    }

    private var segments: some View {
        HStack(spacing: 4) {
            ForEach(groups) { item in
                let isOn = item == activeGroup
                Button {
                    MemberHaptics.select()
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { group = item }
                } label: {
                    Text(item.title)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(isOn ? palette.ink : palette.muted)
                        .frame(maxWidth: .infinity)
                        .frame(height: 40)
                        .background {
                            if isOn {
                                Capsule()
                                    .fill(palette.card)
                                    .shadow(color: .black.opacity(0.12), radius: 2, y: 1)
                                    .matchedGeometryEffect(id: "segment", in: segment)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isOn ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Capsule().fill(palette.inkRGB.color.opacity(0.06)))
    }

    private func perClass(_ offer: NativeBookingOffer) -> Double? {
        offer.option.credits > 1 ? offer.option.price / Double(offer.option.credits) : nil
    }

    private func bestValueID(in list: [NativeBookingOffer]) -> String? {
        let priced = list.compactMap { offer in perClass(offer).map { (offer.id, $0) } }
        guard priced.count > 1, let best = priced.min(by: { $0.1 < $1.1 }) else { return nil }
        return priced.filter({ $0.1 == best.1 }).count == 1 ? best.0 : nil
    }

    private func offerCard(_ offer: NativeBookingOffer, isBest: Bool) -> some View {
        Button {
            onBuy(offer)
        } label: {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    if isBest || offer.option.bookingType == "intro" {
                        Text(offer.option.bookingType == "intro" ? "New here" : "Best value")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(palette.deep)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(Capsule().fill(palette.soft))
                    }
                    Text(offer.option.label)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(palette.ink)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(offerDetail(offer))
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .multilineTextAlignment(.leading)
                        .lineLimit(3)
                }
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 6) {
                    Text(MemberFormat.price(offer.option.price, currency: offer.option.currency))
                        .font(.system(size: 22, weight: .heavy))
                        .tracking(-0.7)
                        .foregroundStyle(palette.ink)
                    MemberPill(
                        text: offer.option.recurring ? "Join" : "Buy",
                        foreground: palette.onBrand,
                        background: palette.brand,
                        height: 36
                    )
                }
            }
            .padding(.leading, 20)
            .padding(.trailing, 16)
            .padding(.vertical, 18)
            .memberCard(palette)
        }
        .buttonStyle(MemberPressStyle())
    }

    private func offerDetail(_ offer: NativeBookingOffer) -> String {
        if let each = perClass(offer) {
            let line = "\(MemberFormat.price(each, currency: offer.option.currency)) a class"
            return offer.option.recurring ? "\(line), renews until you cancel" : line
        }
        return offer.option.description
    }
}
#endif
