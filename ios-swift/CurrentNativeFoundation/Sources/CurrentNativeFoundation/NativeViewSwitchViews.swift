#if canImport(SwiftUI)
import SwiftUI

extension AppRole: Identifiable {
    public var id: String { rawValue }
}

/// Owner profile: pick which side of the app to look at.
struct NativeViewSwitchSection: View {
    let state: NativeViewSwitchState
    let theme: StudioTheme
    let typography: StudioTypography

    private let views: [AppRole] = [.owner, .teacher, .client]

    var body: some View {
        NativeSection(title: "Switch view", theme: theme) {
            VStack(alignment: .leading, spacing: 12) {
                Text("See the app the way your teachers and members do, without signing out.")
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    .fixedSize(horizontal: false, vertical: true)

                HStack(spacing: 8) {
                    ForEach(views) { view in
                        Button {
                            state.switchTo(view)
                        } label: {
                            HStack(spacing: 6) {
                                if state.isSwitching && view != state.currentView {
                                    ProgressView().controlSize(.mini)
                                }
                                Text(NativeViewSwitchCopy.label(for: view))
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            }
                            .foregroundStyle(view == state.currentView ? Color.white : Color(studioHex: theme.textPrimaryHex))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(view == state.currentView ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .stroke(view == state.currentView ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                        .allowsHitTesting(!state.isSwitching && view != state.currentView)
                        .accessibilityIdentifier("view-switch.\(view.rawValue.lowercased())")
                        .accessibilityLabel("View as \(NativeViewSwitchCopy.label(for: view).lowercased())")
                    }
                }
            }
        }
    }
}

/// Shown on every screen while an owner is looking at another side of the app.
struct NativeViewingAsBanner: View {
    let state: NativeViewSwitchState
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "eye.fill")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
            VStack(alignment: .leading, spacing: 1) {
                Text("\(NativeViewSwitchCopy.label(for: state.currentView)) view")
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                if let name = state.viewingName, !name.isEmpty {
                    Text(name)
                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            Button {
                state.switchTo(.owner)
            } label: {
                Text("Back to owner")
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(Color(studioHex: theme.primaryColorHex)))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("view-switch.back-to-owner")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(
            Color(studioHex: theme.surfaceColorHex)
                .overlay(alignment: .bottom) {
                    Rectangle()
                        .fill(Color(studioHex: theme.subtleColorHex))
                        .frame(height: 1)
                }
        )
    }
}

/// Asks for a teacher or member login when the owner has none we can open for them.
struct NativeViewSignInSheet: View {
    let view: AppRole
    let theme: StudioTheme
    let typography: StudioTypography
    let onCancel: () -> Void
    let onSignIn: (String, String) async -> String?

    @State private var email = ""
    @State private var password = ""
    @State private var isSigningIn = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text(NativeViewSwitchCopy.signInSummary(for: view))
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .fixedSize(horizontal: false, vertical: true)

                    field(label: "Email") {
                        TextField("", text: $email, prompt: Text(verbatim: "name@example.com").foregroundStyle(Color(studioHex: theme.textMutedHex).opacity(0.7)))
#if os(iOS)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .textContentType(.username)
#endif
                            .autocorrectionDisabled()
                    }

                    field(label: "Password") {
                        SecureField("", text: $password, prompt: Text("Password").foregroundStyle(Color(studioHex: theme.textMutedHex).opacity(0.7)))
#if os(iOS)
                            .textContentType(.password)
#endif
                    }

                    if let errorMessage {
                        Text(errorMessage)
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(Color.red)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    Button {
                        Task { await submit() }
                    } label: {
                        HStack(spacing: 8) {
                            if isSigningIn {
                                ProgressView().tint(.white)
                            }
                            Text(isSigningIn ? "Switching…" : "Switch to \(NativeViewSwitchCopy.label(for: view).lowercased()) view")
                                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        }
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 16)
                        .background(Color(studioHex: theme.primaryColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .opacity(canSubmit ? 1 : 0.5)
                    }
                    .buttonStyle(.plain)
                    .disabled(!canSubmit)
                    .accessibilityIdentifier("view-switch.sign-in")
                }
                .padding(20)
            }
            .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
            .navigationTitle(NativeViewSwitchCopy.signInTitle(for: view))
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                }
            }
        }
        .presentationDetents([.large])
    }

    private var canSubmit: Bool {
        !isSigningIn && !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !password.isEmpty
    }

    private func submit() async {
        guard canSubmit else { return }
        isSigningIn = true
        errorMessage = await onSignIn(email, password)
        isSigningIn = false
    }

    private func field<Content: View>(label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            content()
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .padding(16)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                )
        }
    }
}
#endif
