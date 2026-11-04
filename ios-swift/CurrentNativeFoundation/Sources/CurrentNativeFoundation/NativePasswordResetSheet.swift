import Foundation

public enum NativePasswordResetCopy {
    /// Shown after any accepted request, so the app never says whether the email has an account.
    public static let sentMessage = "If that email has an account, we've sent a link to reset your password. Check your inbox and spam folder."
    public static let genericFailure = "Something went wrong. Please try again."

    /// The server's own "try again later" line is safe to show; anything else gets the generic retry line.
    public static func failureMessage(for error: Error) -> String {
        if case NativeBootstrapClientError.message(let message) = error, message.localizedCaseInsensitiveContains("too many") {
            return message
        }
        return genericFailure
    }
}

#if canImport(SwiftUI)
import SwiftUI

/// Members only: asks for an email and sends the same reset email as the studio website.
struct NativePasswordResetSheet: View {
    let theme: StudioTheme
    let typography: StudioTypography
    let onCancel: () -> Void
    /// Returns an error message, or nil once the request was accepted.
    let onSend: (String) async -> String?

    @State private var email: String
    @State private var isSending = false
    @State private var didSend = false
    @State private var errorMessage: String?

    init(
        initialEmail: String,
        theme: StudioTheme,
        typography: StudioTypography,
        onCancel: @escaping () -> Void,
        onSend: @escaping (String) async -> String?
    ) {
        _email = State(initialValue: initialEmail)
        self.theme = theme
        self.typography = typography
        self.onCancel = onCancel
        self.onSend = onSend
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if didSend {
                        Label {
                            Text(NativePasswordResetCopy.sentMessage)
                                .fixedSize(horizontal: false, vertical: true)
                        } icon: {
                            Image(systemName: "envelope.badge")
                                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        }
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                        primaryButton(title: "Back to sign in", isEnabled: true, action: onCancel)
                    } else {
                        Text("Enter your email and we'll send you a link to set a new password.")
                            .font(NativeTypographyResolver.font(for: .body, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .fixedSize(horizontal: false, vertical: true)

                        VStack(alignment: .leading, spacing: 8) {
                            Text("Email")
                                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            TextField("", text: $email, prompt: Text(verbatim: "you@example.com").foregroundStyle(Color(studioHex: theme.textMutedHex).opacity(0.7)))
#if os(iOS)
                                .keyboardType(.emailAddress)
                                .textInputAutocapitalization(.never)
                                .textContentType(.username)
                                .submitLabel(.send)
#endif
                                .autocorrectionDisabled()
                                .onSubmit { Task { await submit() } }
                                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                                .tint(Color(studioHex: theme.primaryColorHex))
                                .padding(16)
                                .background(Color(studioHex: theme.surfaceColorHex))
                                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                )
                        }

                        if let errorMessage {
                            Text(errorMessage)
                                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                .foregroundStyle(Color.red)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        primaryButton(title: isSending ? "Sending..." : "Send reset link", isEnabled: canSubmit) {
                            Task { await submit() }
                        }
                        .accessibilityIdentifier("password-reset.send")
                    }
                }
                .padding(20)
            }
            .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
            .navigationTitle("Reset your password")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(didSend ? "Done" : "Cancel", action: onCancel)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private var trimmedEmail: String {
        email.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var canSubmit: Bool {
        !isSending && !trimmedEmail.isEmpty
    }

    private func submit() async {
        guard canSubmit else { return }
        guard trimmedEmail.contains("@") else {
            errorMessage = "Enter a valid email address."
            return
        }
        isSending = true
        errorMessage = nil
        let failure = await onSend(trimmedEmail)
        isSending = false
        if let failure {
            errorMessage = failure
        } else {
            didSend = true
        }
    }

    private func primaryButton(title: String, isEnabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if isSending {
                    ProgressView().tint(.white)
                }
                Text(title)
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 16)
            .background(Color(studioHex: theme.primaryColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(isEnabled ? 1 : 0.5)
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
    }
}
#endif
