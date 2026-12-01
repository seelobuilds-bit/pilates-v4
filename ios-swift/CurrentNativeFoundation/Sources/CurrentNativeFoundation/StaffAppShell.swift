#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(Combine)
import Combine
#endif

/// The new team look: Today, Schedule, Inbox, Figures (owners) or Flows (instructors) and Studio, with
/// a floating tab bar. Shown only to owners and instructors of studios whose `apps.staffNewLook` switch
/// is on. It makes the same server calls as the current owner and instructor screens.
struct StaffAppShell: View {
    enum Tab: String, Hashable {
        case today, schedule, inbox, figures, flows, studio
    }

    let role: AppRole
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let features: FeatureAvailability
    let settings: NativeMemberAppSettings
    let sessionUser: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let appLinks: AppLinks?
    let viewSwitch: NativeViewSwitchState?
    let onSignOut: (() -> Void)?

    @State private var tab: Tab = .today
    @State private var openClass: StaffClass?
    @State private var showProfile = false
    @StateObject private var today: StaffDayStore
    @StateObject private var inbox: InboxStore
    /// Breeze, the owner's assistant: shown only when the studio has it switched on.
    @StateObject private var breeze: BreezeChatStore
    @State private var breezeOn = false
    @State private var showBreeze = false
    @State private var breezeQuestion: String?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.nativePushRegistrar) private var pushRegistrar
#if canImport(UIKit) && canImport(Combine)
    @StateObject private var keyboard = KeyboardObserver()
#endif

    init(
        role: AppRole,
        context: NativeAuthenticatedContext,
        theme: StudioTheme,
        features: FeatureAvailability,
        settings: NativeMemberAppSettings,
        sessionUser: MobileSessionUser?,
        appMetadata: BrandingFoundation.AppMetadata?,
        appLinks: AppLinks?,
        viewSwitch: NativeViewSwitchState?,
        onSignOut: (() -> Void)?
    ) {
        self.role = role
        self.context = context
        self.theme = theme
        self.features = features
        self.settings = settings
        self.sessionUser = sessionUser
        self.appMetadata = appMetadata
        self.appLinks = appLinks
        self.viewSwitch = viewSwitch
        self.onSignOut = onSignOut
        _today = StateObject(wrappedValue: StaffDayStore(baseURL: context.baseURL, token: context.token))
        _inbox = StateObject(wrappedValue: InboxStore(baseURL: context.baseURL, token: context.token))
        _breeze = StateObject(wrappedValue: BreezeChatStore(client: BreezeClient(baseURL: context.baseURL, token: context.token)))
    }

    private var palette: MemberPalette { MemberPalette(theme: theme) }
    private var plainTypography: StudioTypography { StudioTypography(displayFontKey: "dm-sans", bodyFontKey: "dm-sans") }
    private var photos: [URL] { settings.photoURLs }
    private var hasInbox: Bool { role == .owner ? features.inboxEnabled : features.teacherInboxEnabled }
    private var hasFigures: Bool { role == .owner ? features.reportsEnabled : features.teacherReportsEnabled }

    static func tabs(role: AppRole, features: FeatureAvailability) -> [Tab] {
        var list: [Tab] = [.today, .schedule]
        if role == .owner {
            if features.inboxEnabled { list.append(.inbox) }
            if features.reportsEnabled { list.append(.figures) }
        } else {
            if features.teacherInboxEnabled { list.append(.inbox) }
            if features.classFlowsEnabled { list.append(.flows) }
        }
        list.append(.studio)
        return list
    }

    private var tabs: [Tab] { Self.tabs(role: role, features: features) }

    var body: some View {
        let palette = palette
        ZStack(alignment: .bottom) {
            palette.canvas.ignoresSafeArea()
            screen(palette)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // Every scrolling list underneath (new screens and the ones kept from today, even
                // with their own navigation) ends clear of the floating bar.
                .contentMargins(.bottom, keyboardVisible ? 12 : 96, for: .scrollContent)
                .contentMargins(.bottom, keyboardVisible ? 0 : 84, for: .scrollIndicators)
                // A frosted strip behind the clock, so scrolled content never runs into it.
                .overlay(alignment: .top) {
                    Color.clear
                        .frame(maxWidth: .infinity)
                        .frame(height: 0)
                        .background(.ultraThinMaterial, ignoresSafeAreaEdges: .top)
                }
            // The bar steps aside while the keyboard is up, so the keyboard can push any field into view.
            if !keyboardVisible {
                StaffTabBar(tabs: tabs, selected: tab, palette: palette, badge: unreadCount) { select($0) }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 2)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            // Today has Breeze's own card, so the floating orb is on the other tabs.
            if breezeOn, tab != .today, !keyboardVisible, !showBreeze {
                BreezeFloatingButton(palette: palette, busy: breeze.isAsking) { openBreeze(nil) }
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding(.trailing, 18)
                    .padding(.bottom, 84)
                    .transition(.scale(scale: 0.4, anchor: .bottomTrailing).combined(with: .opacity))
            }
            if showBreeze {
                BreezeChatScreen(
                    store: breeze,
                    palette: palette,
                    firstName: sessionUser?.firstName ?? "",
                    initialQuestion: breezeQuestion,
                    studioKey: context.studioSubdomain,
                    userKey: sessionUser?.id ?? "owner",
                    onClose: closeBreeze
                )
                .transition(.asymmetric(
                    insertion: .scale(scale: 0.08, anchor: .bottomTrailing).combined(with: .opacity),
                    removal: .scale(scale: 0.08, anchor: .bottomTrailing).combined(with: .opacity)
                ))
                .zIndex(10)
            }
        }
        .animation(.easeOut(duration: 0.2), value: keyboardVisible)
        .tint(palette.deep)
        .environment(\.nativeTypography, plainTypography)
        .sheet(isPresented: $showProfile) {
            NavigationStack {
                profileScreen
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Done") { showProfile = false }
                        }
                    }
            }
            .presentationDragIndicator(.visible)
        }
        .task {
            if hasInbox, inbox.snapshot == nil { await inbox.load(title: "Inbox", summary: "Your latest conversations.") }
        }
        .task {
            guard role == .owner, viewSwitch?.isViewingAs != true else { return }
            let on = await breeze.client.isOn()
            withAnimation(.spring(response: 0.5, dampingFraction: 0.8)) { breezeOn = on }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            Task { await today.load(day: Date()) }
        }
#if canImport(Combine)
        // A tapped notification opens its tab, as it does in the current look.
        .onReceive(pushRegistrar?.$openRequest.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { request in
            guard let request else { return }
            pushRegistrar?.consume(request)
            if request.type == "breeze_finished", role == .owner {
                if let id = request.conversationId { Task { await breeze.open(conversationId: id) } }
                openBreeze(nil)
                return
            }
            let known: [RootTab] = hasInbox ? [.schedule, .inbox] : [.schedule]
            switch NativePushRouting.tab(forType: request.type, role: role, tabs: known) {
            case .inbox: select(.inbox)
            case .schedule: select(.today)
            default: break
            }
        }
#endif
    }

    private var keyboardVisible: Bool {
#if canImport(UIKit) && canImport(Combine)
        keyboard.isVisible
#else
        false
#endif
    }

    private var unreadCount: Int {
        guard hasInbox else { return 0 }
        return (inbox.snapshot?.threads ?? []).filter { $0.unreadCount > 0 }.count
    }

    // MARK: Screens

    @ViewBuilder
    private func screen(_ palette: MemberPalette) -> some View {
        switch tab {
        case .today:
            NavigationStack {
                StaffTodayScreen(
                    role: role,
                    context: context,
                    theme: theme,
                    palette: palette,
                    photos: photos,
                    features: features,
                    firstName: sessionUser?.firstName ?? "",
                    fullName: [sessionUser?.firstName, sessionUser?.lastName].compactMap { $0 }.joined(separator: " "),
                    studioName: appMetadata?.appDisplayName ?? sessionUser?.studio.name ?? "",
                    store: today,
                    inbox: hasInbox ? inbox : nil,
                    onOpenProfile: { showProfile = true },
                    onOpenInbox: { select(.inbox) },
                    onOpenSchedule: { select(.schedule) },
                    breezeEntry: breezeOn ? AnyView(
                        BreezeTodayCard(palette: palette, firstName: sessionUser?.firstName ?? "") { openBreeze($0) }
                    ) : nil
                )
            }
        case .schedule:
            NavigationStack {
                StaffScheduleScreen(role: role, context: context, theme: theme, palette: palette, photos: photos)
            }
        case .inbox:
            NavigationStack {
                StaffInboxScreen(role: role, context: context, theme: theme, palette: palette, store: inbox)
            }
        case .figures:
            NavigationStack {
                StaffFiguresScreen(role: role, context: context, theme: theme, palette: palette)
            }
        case .flows:
            TeacherClassFlowsLiveScreen(context: context, theme: theme, typography: plainTypography)
        case .studio:
            NavigationStack {
                StaffStudioScreen(
                    role: role,
                    context: context,
                    theme: theme,
                    palette: palette,
                    features: features,
                    hasInboxTab: hasInbox,
                    showsFiguresTile: role == .teacher && hasFigures,
                    sessionUser: sessionUser,
                    studioName: appMetadata?.appDisplayName ?? sessionUser?.studio.name ?? "",
                    profile: { profileScreen }
                )
            }
        }
    }

    private var profileScreen: some View {
        LiveProfileScreen(
            role: role,
            user: sessionUser,
            appMetadata: appMetadata,
            appLinks: appLinks,
            context: context,
            theme: theme,
            typography: plainTypography,
            viewSwitch: viewSwitch,
            onSignOut: onSignOut
        )
        .environment(\.nativeTypography, plainTypography)
    }

    private func openBreeze(_ question: String?) {
        breezeQuestion = question
        if let question, !breeze.isEmpty {
            breeze.startNewChat()
            breezeQuestion = question
        }
        withAnimation(.spring(response: 0.48, dampingFraction: 0.84)) { showBreeze = true }
    }

    private func closeBreeze() {
        MemberHaptics.select()
        breezeQuestion = nil
        withAnimation(.spring(response: 0.42, dampingFraction: 0.9)) { showBreeze = false }
    }

    private func select(_ next: Tab) {
        guard next != tab else { return }
        MemberHaptics.select()
        withAnimation(.spring(response: 0.38, dampingFraction: 0.82)) { tab = next }
    }

    fileprivate static func title(_ tab: Tab) -> String {
        switch tab {
        case .today: return "Today"
        case .schedule: return "Schedule"
        case .inbox: return "Inbox"
        case .figures: return "Figures"
        case .flows: return "Flows"
        case .studio: return "Studio"
        }
    }

    fileprivate static func symbol(_ tab: Tab, active: Bool) -> String {
        switch tab {
        case .today: return active ? "sun.max.fill" : "sun.max"
        case .schedule: return "calendar"
        case .inbox: return active ? "bubble.left.and.bubble.right.fill" : "bubble.left.and.bubble.right"
        case .figures: return active ? "chart.bar.fill" : "chart.bar"
        case .flows: return active ? "play.square.fill" : "play.square"
        case .studio: return active ? "square.grid.2x2.fill" : "square.grid.2x2"
        }
    }
}

/// The floating bar. Tap a tab, or press and slide: the highlight follows the finger and the screen
/// changes to the tab it is let go on (the same feel as the member look).
private struct StaffTabBar: View {
    typealias Tab = StaffAppShell.Tab

    let tabs: [Tab]
    let selected: Tab
    let palette: MemberPalette
    let badge: Int
    let onSelect: (Tab) -> Void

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
                    .fill(palette.brand)
                    .frame(width: max(slot - 2, 0), height: 56)
                    .scaleEffect(fingerX == nil ? 1 : 1.07)
                    .shadow(color: palette.brand.opacity(0.35), radius: fingerX == nil ? 8 : 12, y: 4)
                    .position(x: pillX, y: geometry.size.height / 2)

                HStack(spacing: 0) {
                    ForEach(tabs, id: \.self) { item in
                        let isOn = item == lit
                        VStack(spacing: 3) {
                            Image(systemName: StaffAppShell.symbol(item, active: isOn))
                                .font(.system(size: 19, weight: .semibold))
                                .frame(height: 23)
                                .overlay(alignment: .topTrailing) {
                                    if item == .inbox, badge > 0 {
                                        Text("\(min(badge, 9))")
                                            .font(.system(size: 9, weight: .heavy))
                                            .foregroundStyle(.white)
                                            .frame(minWidth: 15, minHeight: 15)
                                            .background(Circle().fill(palette.danger))
                                            .overlay(Circle().strokeBorder(isOn ? palette.brand : Color.white.opacity(0.9), lineWidth: 1.5))
                                            .offset(x: 8, y: -1)
                                    }
                                }
                            Text(StaffAppShell.title(item))
                                .font(.system(size: 10.5, weight: .bold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                                // Inside the highlight with room to spare on both sides.
                                .padding(.horizontal, 10)
                                .frame(maxWidth: slot)
                        }
                        .foregroundStyle(isOn ? palette.onBrand : palette.muted)
                        .frame(width: slot, height: 56)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(item == .inbox && badge > 0 ? "Inbox, \(badge) unread" : StaffAppShell.title(item))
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
        .frame(height: 56)
        .padding(.horizontal, 6)
        .frame(height: 70)
        .background(.ultraThinMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(Color.black.opacity(0.05), lineWidth: 1))
        .shadow(color: .black.opacity(0.14), radius: 16, y: 12)
    }

    private func tab(at x: CGFloat, slot: CGFloat) -> Tab {
        guard slot > 0, !tabs.isEmpty else { return selected }
        return tabs[min(max(Int(x / slot), 0), tabs.count - 1)]
    }
}
#endif
