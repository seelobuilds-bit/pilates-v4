import Foundation

// Refer a friend for members (GET /api/mobile/referrals): the same words as the website's box in
// their account. The server says whether the studio runs it (`live`) and sends every sentence ready
// to show, so the app holds no reward logic. Teachers, owners and "View as" get `{ "live": false }`.
// Profile only reads (GET, never makes a link); the screen asks for the link (POST) when it opens.

public struct MobileReferralReward: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let code: String
    public let description: String
    public let expiresLabel: String
    public let used: Bool
}

public struct MobileReferralSummary: Decodable, Equatable, Sendable {
    public let live: Bool
    public let code: String?
    public let url: String?
    public let shareMessage: String?
    public let shareText: String?
    public let offerSentence: String?
    public let friendsJoined: Int?
    public let friendsCounted: Int?
    public let friendsLabel: String?
    /// One line under "Your rewards"; older servers don't send it.
    public let rewardsHint: String?
    public let rewards: [MobileReferralReward]?

    public init(
        live: Bool,
        code: String? = nil,
        url: String? = nil,
        shareMessage: String? = nil,
        shareText: String? = nil,
        offerSentence: String? = nil,
        friendsJoined: Int? = nil,
        friendsCounted: Int? = nil,
        friendsLabel: String? = nil,
        rewardsHint: String? = nil,
        rewards: [MobileReferralReward]? = nil
    ) {
        self.rewardsHint = rewardsHint
        self.live = live
        self.code = code
        self.url = url
        self.shareMessage = shareMessage
        self.shareText = shareText
        self.offerSentence = offerSentence
        self.friendsJoined = friendsJoined
        self.friendsCounted = friendsCounted
        self.friendsLabel = friendsLabel
        self.rewards = rewards
    }

    /// Show the Profile entry whenever the studio runs it for this member, link or not (the screen makes it).
    public var isShowable: Bool {
        live && !(offerSentence ?? "").isEmpty
    }

    /// The member's link, once made. Share and Copy link stay off until there is one.
    public var linkURL: String? {
        guard live, let url, !url.isEmpty else { return nil }
        return url
    }

    /// What the share sheet gets: the studio's message and the link (the link alone if the message is
    /// missing); nil until there is a link.
    public var textToShare: String? {
        guard let linkURL else { return nil }
        let text = (shareText ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? linkURL : text
    }

    public var visibleRewards: [MobileReferralReward] { rewards ?? [] }

    /// The line under "Your rewards" (the same words when an older server doesn't send it).
    public var rewardsHintText: String {
        let hint = (rewardsHint ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return hint.isEmpty ? "Use a code when you book." : hint
    }
}

extension MobileReferralReward {
    /// "a free class" reads as "A free class" in a row of its own.
    public var displayDescription: String {
        guard let first = description.first else { return description }
        return first.uppercased() + description.dropFirst()
    }
}

#if canImport(SwiftUI)
import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

enum ReferFriendClipboard {
    @MainActor static func copy(_ text: String) {
#if os(iOS)
        UIPasteboard.general.string = text
#elseif os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
#endif
    }
}

/// The row in a member's Profile. The caller shows it only when `summary.isShowable`.
struct ReferFriendProfileEntry: View {
    let context: NativeAuthenticatedContext
    let summary: MobileReferralSummary
    let theme: StudioTheme
    let typography: StudioTypography
    @State private var showingScreen = false

    var body: some View {
        NativeSection(title: "Refer a friend", theme: theme) {
            Button {
                showingScreen = true
            } label: {
                HStack(alignment: .center, spacing: 14) {
                    Image(systemName: "gift.fill")
                        .font(.title3)
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .frame(width: 42, height: 42)
                        .background(Color(studioHex: theme.primaryColorHex).opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(summary.offerSentence ?? "")
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Text("Share your link")
                            .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Refer a friend")
            .accessibilityIdentifier("profile.refer-friend")
        }
        .sheet(isPresented: $showingScreen) {
            ReferFriendSheet(context: context, initialSummary: summary, theme: theme, typography: typography)
        }
    }
}

/// The Refer a friend screen: what they earn, their link, Share, Copy link, friends and rewards.
struct ReferFriendSheet: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @State private var summary: MobileReferralSummary?
    @State private var loading = false
    @State private var errorMessage: String?
    @State private var copied = false
    @State private var copiedResetTask: Task<Void, Never>?
    @Environment(\.dismiss) private var dismiss

    init(context: NativeAuthenticatedContext, initialSummary: MobileReferralSummary?, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _summary = State(initialValue: initialSummary)
    }

    var body: some View {
        NavigationStack {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if loading && summary == nil {
                        ProgressView("Getting your link…")
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 32)
                    } else if let errorMessage, summary == nil {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(errorMessage).foregroundStyle(.red)
                            Button("Try again") { Task { await load() } }
                        }
                    } else if let summary, summary.isShowable {
                        linkCard(summary)
                        if !summary.visibleRewards.isEmpty {
                            rewardsSection(summary.visibleRewards, hint: summary.rewardsHintText)
                        }
                    } else if summary != nil {
                        Text("Refer a friend isn't available at this studio right now.")
                            .font(NativeTypographyResolver.font(for: .body, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                }
                .padding(20)
            }
            .background(Color(studioHex: theme.canvasColorHex))
            .navigationTitle("Refer a friend")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .refreshable {
                // Its own task: SwiftUI cancels the refresh action's task when this screen's state
                // changes mid-refresh, which dropped the request. Once the link exists, refresh only reads.
                let readOnly = summary?.linkURL != nil
                await Task { await load(readOnly: readOnly) }.value
            }
        }
        .tint(Color(studioHex: theme.primaryColorHex))
        .task { await load() }
        .onDisappear { copiedResetTask?.cancel() }
    }

    @ViewBuilder
    private func linkCard(_ summary: MobileReferralSummary) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(summary.offerSentence ?? "")
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .fixedSize(horizontal: false, vertical: true)

            if let linkURL = summary.linkURL {
                // One line: shrinks a little, then shortens in the middle. Share and Copy use the full link.
                Text(linkURL)
                    .font(.system(.callout, design: .monospaced))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .truncationMode(.middle)
                    .textSelection(.enabled)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(studioHex: theme.canvasColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityLabel("Your link \(linkURL)")
            } else if loading {
                ProgressView("Getting your link…")
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 10)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Text(errorMessage ?? "Your link could not be made. Please try again.")
                        .font(.callout)
                        .foregroundStyle(.red)
                    Button("Try again") { Task { await load() } }
                        .accessibilityIdentifier("refer-friend.retry")
                }
            }

            if let textToShare = summary.textToShare {
                ShareLink(item: textToShare) { shareLabel }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("refer-friend.share")
            } else {
                shareLabel
                    .opacity(0.5)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel("Share, available once your link is ready")
                    .accessibilityIdentifier("refer-friend.share")
            }

            Button {
                copy(summary.linkURL ?? "")
            } label: {
                // Both labels are always laid out (one hidden), so the button keeps the same height
                // when it says "Copied" (the tick icon is shorter than the copy icon).
                ZStack {
                    Label("Copy link", systemImage: "doc.on.doc")
                        .opacity(copied ? 0 : 1)
                        .accessibilityHidden(copied)
                    Label("Copied", systemImage: "checkmark")
                        .opacity(copied ? 1 : 0)
                        .accessibilityHidden(!copied)
                }
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 15)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .stroke(Color(studioHex: theme.primaryColorHex).opacity(0.4), lineWidth: 1)
                }
            }
            .buttonStyle(.plain)
            .disabled(summary.linkURL == nil)
            .opacity(summary.linkURL == nil ? 0.5 : 1)
            .accessibilityIdentifier("refer-friend.copy")

            if let friendsLabel = summary.friendsLabel {
                Text(friendsLabel)
                    .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }

    private var shareLabel: some View {
        Label("Share", systemImage: "square.and.arrow.up")
            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 15)
            .background(Color(studioHex: theme.primaryColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    @ViewBuilder
    private func rewardsSection(_ rewards: [MobileReferralReward], hint: String) -> some View {
        NativeSection(title: "Your rewards", theme: theme) {
            VStack(alignment: .leading, spacing: 12) {
                Text(hint)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                ForEach(rewards) { reward in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(reward.code)
                                .font(.system(.body, design: .monospaced).weight(.semibold))
                                .foregroundStyle(Color(studioHex: reward.used ? theme.textMutedHex : theme.textPrimaryHex))
                                .strikethrough(reward.used)
                                .textSelection(.enabled)
                            Spacer(minLength: 8)
                            Text(reward.used ? "Used" : "Ready to use")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color(studioHex: reward.used ? theme.textMutedHex : theme.primaryColorHex))
                        }
                        Text(reward.displayDescription)
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        Text(reward.expiresLabel)
                            .font(.caption)
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
            }
        }
        .environment(\.nativeTypography, typography)
    }

    @MainActor private func copy(_ url: String) {
        guard !url.isEmpty else { return }
        ReferFriendClipboard.copy(url)
        copied = true
        copiedResetTask?.cancel()
        copiedResetTask = Task {
            try? await Task.sleep(nanoseconds: 1_600_000_000)
            if !Task.isCancelled { copied = false }
        }
    }

    /// Opening this screen is the member asking for their link: made the first time, then the same one.
    /// `readOnly` (pull to refresh once the link exists) only reads.
    @MainActor private func load(readOnly: Bool = false) async {
        loading = true
        errorMessage = nil
        defer { loading = false }
        do {
            let client = NativeFeatureClient()
            summary = readOnly
                ? try await client.fetchReferrals(baseURL: context.baseURL, bearerToken: context.token)
                : try await client.createReferralLink(baseURL: context.baseURL, bearerToken: context.token)
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}
#endif
