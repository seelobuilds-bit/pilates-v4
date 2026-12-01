#if canImport(SwiftUI)
import Foundation
import SwiftUI

/// Studio: you at the top, then everything else as big tiles. Each tile opens today's screen for it.
struct StaffStudioScreen<Profile: View>: View {
    enum Route: Hashable {
        case profile
        case module(NativeModuleCard)
        case figures
    }

    let role: AppRole
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette
    let features: FeatureAvailability
    let hasInboxTab: Bool
    let showsFiguresTile: Bool
    let sessionUser: MobileSessionUser?
    let studioName: String
    @ViewBuilder let profile: () -> Profile

    @State private var route: Route?
    /// Growth keeps its own navigation, so it opens over the tab rather than inside it.
    @State private var showGrowth = false

    private var plainTypography: StudioTypography { StudioTypography(displayFontKey: "dm-sans", bodyFontKey: "dm-sans") }

    private var modules: [NativeModuleCard] {
        NativeWorkspaceFactory.snapshot(for: role, features: features).modules
            // The instructor inbox has its own tab in this look.
            .filter { !(hasInboxTab && $0.id == "teacher-inbox") }
    }

    private var showsGrowth: Bool { role == .teacher && (features.socialEnabled || features.communityEnabled) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 2) {
                    StaffTitle(text: "Studio", palette: palette)
                    Text(role == .owner ? "Everything else, one tap away." : "Your toolkit beyond the schedule.")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.muted)
                }
                .padding(.horizontal, 8)

                profileCard

                LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                    if showsFiguresTile {
                        tile(title: "Your figures", subtitle: "Classes, people, takings", symbol: "chart.bar.fill") { route = .figures }
                    }
                    if showsGrowth {
                        tile(title: "Growth", subtitle: "Learn and share", symbol: "graduationcap.fill") { showGrowth = true }
                    }
                    ForEach(modules) { module in
                        tile(title: module.title, subtitle: module.subtitle, symbol: module.systemImage) { route = .module(module) }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 120)
        }
        .scrollIndicators(.hidden)
        .background(palette.canvas.ignoresSafeArea())
        .staffHidesNavigationBar()
        .navigationDestination(item: $route) { route in
            destination(route)
        }
        .sheet(isPresented: $showGrowth) {
            TeacherGrowthLiveScreen(context: context, theme: theme, typography: plainTypography)
                .environment(\.nativeTypography, plainTypography)
                .presentationDragIndicator(.visible)
        }
    }

    @ViewBuilder
    private func destination(_ route: Route) -> some View {
        switch route {
        case .profile:
            profile()
                .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 84) }
        case let .module(module) where role == .owner && module.id == "clients":
            StaffClientsScreen(context: context, theme: theme, palette: palette)
        case let .module(module):
            WorkspaceModuleLiveScreen(role: role, context: context, module: module, theme: theme, typography: plainTypography)
                .environment(\.nativeTypography, plainTypography)
                .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 84) }
        case .figures:
            StaffFiguresScreen(role: role, context: context, theme: theme, palette: palette)
        }
    }

    private var profileCard: some View {
        let first = sessionUser?.firstName ?? ""
        let last = sessionUser?.lastName ?? ""
        return Button {
            MemberHaptics.tap()
            route = .profile
        } label: {
            HStack(spacing: 14) {
                StaffAvatar(initials: StaffFormat.initials(first, last), palette: palette, size: 58)
                    .overlay(Circle().strokeBorder(palette.onBrand.opacity(0.5), lineWidth: 2))
                VStack(alignment: .leading, spacing: 3) {
                    Text("\(first) \(last)".trimmingCharacters(in: .whitespaces))
                        .font(.system(size: 20, weight: .heavy))
                        .tracking(-0.5)
                    Text("\(role == .owner ? "Owner" : "Instructor") · \(studioName)")
                        .font(.system(size: 14, weight: .semibold))
                        .opacity(0.85)
                        .lineLimit(1)
                }
                Spacer()
                Text("Profile")
                    .font(.system(size: 14, weight: .heavy))
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .heavy))
            }
            .foregroundStyle(palette.onBrand)
            .padding(18)
            .background(
                ZStack {
                    palette.brand
                    RadialGradient(colors: [palette.onBrand.opacity(0.16), .clear], center: .topTrailing, startRadius: 10, endRadius: 260)
                }
            )
            .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .shadow(color: palette.brand.opacity(0.25), radius: 16, y: 10)
        }
        .buttonStyle(MemberPressStyle())
        .accessibilityLabel("Your profile, settings and sign out")
    }

    private func tile(title: String, subtitle: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button {
            MemberHaptics.tap()
            action()
        } label: {
            VStack(alignment: .leading, spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(palette.deep)
                    .frame(width: 48, height: 48)
                    .background(RoundedRectangle(cornerRadius: 15, style: .continuous).fill(palette.soft))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 17, weight: .heavy))
                        .tracking(-0.3)
                        .foregroundStyle(palette.ink)
                    Text(subtitle)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(palette.muted)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, minHeight: 140, alignment: .topLeading)
            .memberCard(palette, radius: 24)
        }
        .buttonStyle(MemberPressStyle())
    }
}
#endif
