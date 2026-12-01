#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

// One conversation, in the new member look (a member and their studio) and the new team look
// (an owner or instructor and one customer). Only those two looks open it: today's screens keep
// `InboxThreadLiveScreen`. It makes the same calls as today: load the conversation, send a message.

/// Who the conversation is with.
enum LookChatMode: Equatable {
    /// A member writing to their studio.
    case member(studioName: String, logoURL: URL?)
    /// An owner or instructor writing to one customer.
    case staff(role: AppRole, clientName: String, detail: String)

    var isMember: Bool {
        if case .member = self { return true }
        return false
    }
}

/// When a member last opened Messages. The server keeps no "read" for members, so the phone
/// remembers it: Home shows a dot, and the conversation a "New" line, for studio messages after it.
enum MemberInboxSeen {
    static let key = "CurrentNative.memberInbox.lastSeenAt"

    static func lastSeen(_ defaults: UserDefaults = .standard) -> Date? {
        let value = defaults.double(forKey: key)
        return value > 0 ? Date(timeIntervalSince1970: value) : nil
    }

    static func markSeen(_ date: Date, defaults: UserDefaults = .standard) {
        guard date > (lastSeen(defaults) ?? .distantPast) else { return }
        defaults.set(date.timeIntervalSince1970, forKey: key)
    }

    /// True when the studio wrote after the member last looked.
    static func hasUnread(latestStudioMessageAt: Date?, lastSeenAt: Double) -> Bool {
        guard let latestStudioMessageAt else { return false }
        return latestStudioMessageAt.timeIntervalSince1970 > lastSeenAt + 0.5
    }
}

/// A message on its way, shown straight away while the server catches up.
struct LookChatPending: Identifiable, Equatable {
    enum State: Equatable { case sending, sent, failed }

    let id = UUID().uuidString
    let body: String
    let channel: NativeInboxChannel
    let subject: String?
    let createdAt = Date()
    var state: State = .sending
}

/// One line of the conversation.
enum LookChatRow: Identifiable, Equatable {
    case day(String)
    case newMessages
    case message(LookChatBubbleModel)

    var id: String {
        switch self {
        case .day(let label): return "day-\(label)"
        case .newMessages: return "new-messages"
        case .message(let model): return model.id
        }
    }
}

struct LookChatBubbleModel: Equatable {
    let id: String
    let body: String
    let subject: String?
    let isMine: Bool
    /// Shown above the first bubble of a run ("Kelly"); nil when it adds nothing.
    let sender: String?
    let isFirstInRun: Bool
    let isLastInRun: Bool
    let time: String
    /// "By email" or "By text" when it didn't go through the in-app chat.
    let channelNote: String?
    let pending: LookChatPending?
    /// The member's (or staff's) newest sent message says "Sent".
    let showsSent: Bool
}

enum LookChatLayout {
    /// "Today", "Yesterday", "Monday", "Tue 1 Dec" or "Tue 1 Dec 2025".
    static func dayLabel(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return "Yesterday"
        }
        let formatter = DateFormatter()
        formatter.calendar = calendar
        let startOfToday = calendar.startOfDay(for: now)
        if let weekAgo = calendar.date(byAdding: .day, value: -6, to: startOfToday), date >= weekAgo, date < startOfToday {
            formatter.setLocalizedDateFormatFromTemplate("EEEE")
        } else if calendar.component(.year, from: date) == calendar.component(.year, from: now) {
            formatter.setLocalizedDateFormatFromTemplate("EEEdMMM")
        } else {
            formatter.setLocalizedDateFormatFromTemplate("EEEdMMMyyyy")
        }
        return formatter.string(from: date)
    }

    static func channelNote(_ channel: String) -> String? {
        switch channel.uppercased() {
        case "EMAIL": return "By email"
        case "SMS": return "By text"
        default: return nil
        }
    }

    /// Day lines, a "New" line before the first unread studio message, and runs of bubbles from the
    /// same person a few minutes apart.
    static func rows(
        messages: [NativeThreadMessage],
        pending: [LookChatPending],
        unreadAfter: Date?,
        showsMineSender: Bool,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> [LookChatRow] {
        struct Item {
            let id: String
            let body: String
            let subject: String?
            let isMine: Bool
            let sender: String
            let date: Date?
            let channel: String
            let pending: LookChatPending?
        }
        var items = messages.map {
            Item(id: $0.id, body: $0.body, subject: $0.subject, isMine: $0.isOutgoing, sender: $0.senderLabel, date: $0.createdAt, channel: $0.channel, pending: nil)
        }
        items += pending.map {
            Item(id: $0.id, body: $0.body, subject: $0.subject, isMine: true, sender: "You", date: $0.createdAt, channel: $0.channel.rawValue, pending: $0)
        }

        let lastSentMineId = items.last(where: { $0.isMine && ($0.pending == nil || $0.pending?.state == .sent) })?.id
        let lastId = items.last?.id
        var rows: [LookChatRow] = []
        var lastDay: String?
        var placedNewLine = false

        func sameRun(_ a: Item, _ b: Item) -> Bool {
            guard a.isMine == b.isMine, a.sender == b.sender else { return false }
            guard let first = a.date, let second = b.date else { return true }
            return calendar.isDate(first, inSameDayAs: second) && abs(second.timeIntervalSince(first)) < 10 * 60
        }

        for (index, item) in items.enumerated() {
            if let date = item.date {
                let label = dayLabel(date, now: now, calendar: calendar)
                if label != lastDay {
                    rows.append(.day(label))
                    lastDay = label
                }
            }
            if !placedNewLine, !item.isMine, let unreadAfter, let date = item.date, date > unreadAfter {
                rows.append(.newMessages)
                placedNewLine = true
            }
            let previous = index > 0 ? items[index - 1] : nil
            let next = index + 1 < items.count ? items[index + 1] : nil
            let startsRun = previous.map { !sameRun($0, item) } ?? true
            let endsRun = next.map { !sameRun(item, $0) } ?? true
            // Members see who at the studio wrote; staff see which of the team wrote (the customer is in the header).
            let showSender = startsRun && (showsMineSender ? item.isMine : !item.isMine) && !item.sender.isEmpty
            rows.append(.message(LookChatBubbleModel(
                id: item.id,
                body: item.body,
                subject: item.subject,
                isMine: item.isMine,
                sender: showSender ? item.sender : nil,
                isFirstInRun: startsRun,
                isLastInRun: endsRun,
                time: MemberFormat.time(item.date),
                channelNote: channelNote(item.channel),
                pending: item.pending,
                showsSent: item.id == lastSentMineId && item.id == lastId
            )))
        }
        return rows
    }
}

struct LookChatScreen: View {
    let mode: LookChatMode
    let palette: MemberPalette
    let onClose: () -> Void

    @StateObject private var store: InboxThreadStore
    @State private var draft = ""
    @State private var subject = ""
    @State private var channel: NativeInboxChannel = .chat
    @State private var outbox: [LookChatPending] = []
    @State private var unreadAfter: Date?
    @State private var didReadSeen = false
    @State private var sendCount = 0
    @FocusState private var composerFocused: Bool
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.memberShortLinks) private var shortLinks

    init(context: NativeAuthenticatedContext, mode: LookChatMode, clientId: String?, palette: MemberPalette, onClose: @escaping () -> Void) {
        self.mode = mode
        self.palette = palette
        self.onClose = onClose
        let role: AppRole
        switch mode {
        case .member: role = .client
        case .staff(let staffRole, _, _): role = staffRole
        }
        _store = StateObject(wrappedValue: InboxThreadStore(
            baseURL: context.baseURL,
            token: context.token,
            role: role,
            clientId: role == .client ? nil : clientId
        ))
    }

    private var messages: [NativeThreadMessage] { store.snapshot?.messages ?? [] }
    private var rows: [LookChatRow] {
        LookChatLayout.rows(messages: messages, pending: outbox, unreadAfter: unreadAfter, showsMineSender: !mode.isMember)
    }
    private var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var isEmptyConversation: Bool { store.snapshot != nil && messages.isEmpty && outbox.isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollViewReader { proxy in
                ScrollView {
                    // A plain stack (at most 400 messages): every height is known up front, so the
                    // conversation lands exactly on the newest message.
                    VStack(spacing: 0) {
                        content
                        Color.clear.frame(height: 1).id("chat-bottom")
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 8)
                    .padding(.bottom, 10)
                }
                .defaultScrollAnchor(.bottom)
                // The team look leaves room under its screens for the floating tab bar; a conversation has none.
                .contentMargins(.vertical, 0, for: .scrollContent)
                .contentMargins(.vertical, 0, for: .scrollIndicators)
                .scrollDismissesKeyboard(.interactively)
                .scrollIndicators(.hidden)
                .refreshable { await store.load() }
                .onChange(of: rows.count) { _, _ in
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.86)) {
                        proxy.scrollTo("chat-bottom", anchor: .bottom)
                    }
                }
                .onChange(of: composerFocused) { _, focused in
                    guard focused else { return }
                    // After the keyboard has started to rise, so the newest message lands just above the box.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                        withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("chat-bottom", anchor: .bottom) }
                    }
                }
            }
            // Below the conversation, not over it: the keyboard lifts it, and the newest message stays just above it.
            composer
        }
        .background(palette.canvas.ignoresSafeArea())
        .tint(palette.deep)
        .animation(.spring(response: 0.38, dampingFraction: 0.86), value: rows)
        .task { if store.snapshot == nil { await store.load() } }
        // A quiet check for replies while the conversation is open.
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                guard !Task.isCancelled else { return }
                await store.load()
            }
        }
        .onChange(of: store.snapshot) { _, snapshot in
            guard mode.isMember, let snapshot else { return }
            if !didReadSeen {
                didReadSeen = true
                unreadAfter = MemberInboxSeen.lastSeen()
            }
            if let latest = snapshot.messages.compactMap(\.createdAt).max() {
                MemberInboxSeen.markSeen(latest)
            }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 12) {
            switch mode {
            case .member(let studioName, let logoURL):
                LookChatStudioMark(name: studioName, logoURL: logoURL, palette: palette, size: 44)
                Text(studioName.isEmpty ? "Messages" : studioName)
                    .font(.system(size: 19, weight: .heavy))
                    .tracking(-0.4)
                    .foregroundStyle(palette.ink)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
            case .staff(_, let clientName, let detail):
                StaffAvatar(initials: StaffFormat.initials(clientName), palette: palette, size: 44)
                VStack(alignment: .leading, spacing: 1) {
                    Text(store.snapshot?.threadTitle ?? clientName)
                        .font(.system(size: 19, weight: .heavy))
                        .tracking(-0.4)
                        .foregroundStyle(palette.ink)
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                    let summary = store.snapshot?.threadSummary ?? detail
                    if !summary.isEmpty, summary != "Conversation" {
                        Text(summary)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(palette.muted)
                            .lineLimit(1)
                    }
                }
            }
            Spacer(minLength: 8)
            Button {
                MemberHaptics.tap()
                onClose()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(palette.ink)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(palette.card).shadow(color: .black.opacity(0.07), radius: 3, y: 1))
            }
            .buttonStyle(MemberPressStyle())
            .accessibilityLabel("Close")
        }
        .padding(.horizontal, 18)
        .padding(.top, 20)
        .padding(.bottom, 10)
        .background(palette.canvas)
        .overlay(alignment: .bottom) {
            Rectangle().fill(palette.line).frame(height: 0.5).opacity(isEmptyConversation ? 0 : 1)
        }
    }

    // MARK: Conversation

    @ViewBuilder
    private var content: some View {
        if store.snapshot == nil, let message = store.errorMessage {
            StaffErrorCard(message: message, palette: palette) { await store.load() }
                .padding(.top, 24)
        } else if store.snapshot == nil {
            LookChatSkeleton(palette: palette)
        } else if isEmptyConversation {
            emptyState
        } else {
            ForEach(rows) { row in
                rowView(row)
                    .transition(.asymmetric(
                        insertion: .move(edge: .bottom).combined(with: .opacity),
                        removal: .opacity
                    ))
            }
        }
    }

    @ViewBuilder
    private func rowView(_ row: LookChatRow) -> some View {
        switch row {
        case .day(let label):
            Text(label)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(palette.muted)
                .padding(.horizontal, 12)
                .padding(.vertical, 5)
                .background(Capsule().fill(palette.card.opacity(0.9)))
                .frame(maxWidth: .infinity)
                .padding(.top, 18)
                .padding(.bottom, 8)
                .accessibilityAddTraits(.isHeader)
        case .newMessages:
            HStack(spacing: 10) {
                Rectangle().fill(palette.deep.opacity(0.35)).frame(height: 1)
                Text("New")
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundStyle(palette.deep)
                Rectangle().fill(palette.deep.opacity(0.35)).frame(height: 1)
            }
            .padding(.vertical, 10)
            .accessibilityLabel("New messages")
        case .message(let model):
            LookChatBubble(
                model: model,
                palette: palette,
                shortLinks: shortLinks,
                retry: { retry(model.pending) }
            )
        }
    }

    private var emptyState: some View {
        VStack(spacing: 14) {
            switch mode {
            case .member(let studioName, let logoURL):
                LookChatStudioMark(name: studioName, logoURL: logoURL, palette: palette, size: 76)
                    .padding(.bottom, 4)
                Text(studioName.isEmpty ? "Say hello" : "Say hello to \(studioName)")
                    .font(.system(size: 24, weight: .heavy))
                    .tracking(-0.7)
                    .foregroundStyle(palette.ink)
                    .multilineTextAlignment(.center)
                Text("Ask about classes, your plan or anything else. The team replies right here.")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16)
                LookChatSuggestions(palette: palette) { suggestion in
                    MemberHaptics.select()
                    draft = suggestion
                    composerFocused = true
                }
                .padding(.top, 6)
            case .staff(_, let clientName, _):
                StaffAvatar(initials: StaffFormat.initials(clientName), palette: palette, size: 68)
                Text("No messages yet")
                    .font(.system(size: 22, weight: .heavy))
                    .foregroundStyle(palette.ink)
                Text("Write to \(MemberFormat.firstName(clientName)) below. They'll see it in their app.")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 56)
        .padding(.horizontal, 12)
    }

    // MARK: Composer

    private var composer: some View {
        VStack(spacing: 10) {
            if case .staff = mode {
                HStack(spacing: 8) {
                    ForEach(store.snapshot?.availableChannels ?? [.chat, .email, .sms]) { option in
                        Button {
                            MemberHaptics.select()
                            withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) { channel = option }
                        } label: {
                            Text(option == .sms ? "Text" : option.title)
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(channel == option ? palette.onBrand : palette.ink)
                                .padding(.horizontal, 14)
                                .frame(height: 34)
                                .background(Capsule().fill(channel == option ? palette.brand : palette.card))
                                .overlay(Capsule().strokeBorder(channel == option ? Color.clear : palette.line, lineWidth: 1))
                        }
                        .buttonStyle(MemberPressStyle())
                        .accessibilityAddTraits(channel == option ? [.isButton, .isSelected] : .isButton)
                    }
                    Spacer(minLength: 0)
                }
                if channel == .email {
                    TextField("Subject", text: $subject)
                        .font(.system(size: 16, weight: .semibold))
                        .focused($composerFocused)
                        .padding(.horizontal, 16)
                        .frame(height: 44)
                        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(palette.card))
                        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(palette.line, lineWidth: 1))
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }

            HStack(alignment: .bottom, spacing: 10) {
                TextField(placeholder, text: $draft, axis: .vertical)
                    .font(.system(size: 17))
                    .foregroundStyle(palette.ink)
                    .lineLimit(1 ... 6)
                    .focused($composerFocused)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
                    .frame(minHeight: 46)
                    .background(RoundedRectangle(cornerRadius: 23, style: .continuous).fill(palette.card))
                    .overlay(RoundedRectangle(cornerRadius: 23, style: .continuous).strokeBorder(palette.line, lineWidth: 1))
                    .accessibilityIdentifier("chat-composer")

                Button {
                    Task { await sendDraft() }
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 18, weight: .heavy))
                        .foregroundStyle(canSend ? palette.onBrand : palette.muted)
                        .symbolEffect(.bounce, value: sendCount)
                        .frame(width: 46, height: 46)
                        .background(Circle().fill(canSend ? palette.brand : palette.line))
                        .scaleEffect(canSend ? 1 : 0.86)
                        .shadow(color: canSend ? palette.brand.opacity(0.35) : .clear, radius: 8, y: 4)
                }
                .buttonStyle(MemberPressStyle())
                .disabled(!canSend)
                .animation(.spring(response: 0.32, dampingFraction: 0.62), value: canSend)
                .accessibilityLabel("Send")
                .accessibilityIdentifier("chat-send")
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 10)
        .padding(.bottom, 10)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) { Rectangle().fill(palette.line).frame(height: 0.5) }
    }

    private var placeholder: String {
        switch mode {
        case .member: return "Message"
        case .staff(_, let clientName, _):
            let name = MemberFormat.firstName(store.snapshot?.threadTitle ?? clientName)
            return name.isEmpty ? "Write a message" : "Message \(name)"
        }
    }

    // MARK: Sending

    private func sendDraft() async {
        let body = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return }
        MemberHaptics.tap()
        sendCount += 1
        let pending = LookChatPending(
            body: body,
            channel: mode.isMember ? .chat : channel,
            subject: !mode.isMember && channel == .email ? subject.trimmingCharacters(in: .whitespacesAndNewlines) : nil
        )
        draft = ""
        if pending.channel == .email { subject = "" }
        // Writing back means the member has read what came before.
        unreadAfter = nil
        outbox.append(pending)
        await deliver(pending)
    }

    private func retry(_ pending: LookChatPending?) {
        guard let pending, pending.state == .failed else { return }
        MemberHaptics.tap()
        setState(.sending, for: pending.id)
        Task { await deliver(pending) }
    }

    private func deliver(_ pending: LookChatPending) async {
        let sent = await store.send(message: pending.body, channel: pending.channel, subject: pending.subject)
        if sent {
            if store.errorMessage == nil {
                // The conversation was re-read and now holds the message itself.
                outbox.removeAll { $0.id == pending.id }
            } else {
                setState(.sent, for: pending.id)
            }
        } else {
            MemberHaptics.warning()
            setState(.failed, for: pending.id)
        }
    }

    private func setState(_ state: LookChatPending.State, for id: String) {
        guard let index = outbox.firstIndex(where: { $0.id == id }) else { return }
        outbox[index].state = state
    }
}

// MARK: - Parts

/// The studio's logo on a white circle, or its first letter on its colour.
struct LookChatStudioMark: View {
    let name: String
    let logoURL: URL?
    let palette: MemberPalette
    var size: CGFloat = 44

    var body: some View {
        ZStack {
            Circle().fill(logoURL == nil ? palette.brand : Color.white)
            if let logoURL {
                AsyncImage(url: logoURL, transaction: Transaction(animation: .easeOut(duration: 0.2))) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFit().padding(size * 0.18)
                    } else {
                        initial.opacity(0.3)
                    }
                }
            } else {
                initial
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(Circle().strokeBorder(palette.line, lineWidth: logoURL == nil ? 0 : 1))
        .shadow(color: .black.opacity(0.06), radius: 3, y: 1)
        .accessibilityHidden(true)
    }

    private var initial: some View {
        Text(String(name.prefix(1)).uppercased())
            .font(.system(size: size * 0.42, weight: .heavy))
            .foregroundStyle(logoURL == nil ? palette.onBrand : palette.deep)
    }
}

struct LookChatBubble: View {
    let model: LookChatBubbleModel
    let palette: MemberPalette
    let shortLinks: Bool
    let retry: () -> Void

    private var failed: Bool { model.pending?.state == .failed }
    private var sending: Bool { model.pending?.state == .sending }

    private var shape: UnevenRoundedRectangle {
        let big: CGFloat = 20
        let small: CGFloat = 6
        // The corner nearest the next bubble of the same run stays tight, so a run reads as one.
        if model.isMine {
            return UnevenRoundedRectangle(
                topLeadingRadius: big,
                bottomLeadingRadius: big,
                bottomTrailingRadius: model.isLastInRun ? big : small,
                topTrailingRadius: model.isFirstInRun ? big : small,
                style: .continuous
            )
        }
        return UnevenRoundedRectangle(
            topLeadingRadius: model.isFirstInRun ? big : small,
            bottomLeadingRadius: model.isLastInRun ? big : small,
            bottomTrailingRadius: big,
            topTrailingRadius: big,
            style: .continuous
        )
    }

    private var bodyText: Text {
        guard shortLinks else { return Text(model.body) }
        return Text(MemberLinkify.attributed(model.body, linkColor: model.isMine ? palette.onBrand : palette.deep))
    }

    var body: some View {
        VStack(alignment: model.isMine ? .trailing : .leading, spacing: 4) {
            if let sender = model.sender {
                Text(sender)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 6)
            }
            HStack(spacing: 0) {
                if model.isMine { Spacer(minLength: 52) }
                VStack(alignment: .leading, spacing: 4) {
                    if let subject = model.subject {
                        Text(subject)
                            .font(.system(size: 15, weight: .heavy))
                    }
                    bodyText
                        .font(.system(size: 16.5))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .foregroundStyle(model.isMine ? palette.onBrand : palette.ink)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(
                    shape
                        .fill(model.isMine ? palette.brand : palette.card)
                        .shadow(color: .black.opacity(model.isMine ? 0 : 0.05), radius: 2, y: 1)
                )
                .opacity(sending ? 0.7 : (failed ? 0.55 : 1))
                .contentShape(shape)
                .onTapGesture { if failed { retry() } }
#if os(iOS)
                .contextMenu {
                    Button {
                        UIPasteboard.general.string = model.body
                    } label: {
                        Label("Copy", systemImage: "doc.on.doc")
                    }
                }
#endif
                if !model.isMine { Spacer(minLength: 52) }
            }
            if model.isLastInRun || model.pending != nil {
                footer
                    .padding(.horizontal, 6)
            }
        }
        .frame(maxWidth: .infinity, alignment: model.isMine ? .trailing : .leading)
        .padding(.top, model.isFirstInRun ? 8 : 2)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityText)
        .accessibilityHint(failed ? "Not sent. Double-tap to try again." : "")
        .accessibilityAddTraits(failed ? .isButton : [])
    }

    @ViewBuilder
    private var footer: some View {
        if failed {
            Button(action: retry) {
                HStack(spacing: 4) {
                    Image(systemName: "exclamationmark.circle.fill")
                    Text("Not sent. Tap to try again")
                }
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(palette.danger)
            }
            .buttonStyle(.plain)
        } else if sending {
            Text("Sending…")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(palette.muted)
        } else {
            HStack(spacing: 4) {
                if let note = model.channelNote { Text(note) ; Text("·") }
                Text(model.time)
                if model.showsSent {
                    Text("·")
                    Text("Sent")
                }
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(palette.muted)
        }
    }

    private var accessibilityText: String {
        let who = model.isMine ? "You" : (model.sender ?? "Studio")
        return [who, model.time, model.subject, model.body].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// Grey bubbles while the conversation loads.
struct LookChatSkeleton: View {
    let palette: MemberPalette
    @State private var glow = false

    var body: some View {
        VStack(spacing: 10) {
            ForEach(Array([(false, 190.0), (false, 140.0), (true, 210.0), (false, 170.0), (true, 120.0)].enumerated()), id: \.offset) { _, item in
                HStack {
                    if item.0 { Spacer() }
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .fill(item.0 ? palette.soft : palette.card)
                        .frame(width: item.1, height: 42)
                    if !item.0 { Spacer() }
                }
            }
        }
        .opacity(glow ? 0.55 : 1)
        .padding(.top, 24)
        .onAppear {
            withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { glow = true }
        }
        .accessibilityLabel("Loading messages")
    }
}

/// Starters for an empty conversation. A tap puts the words in the box; nothing is sent until Send.
struct LookChatSuggestions: View {
    let palette: MemberPalette
    let pick: (String) -> Void

    static let suggestions = ["Hi! I have a question about a class", "Can you help me with my plan?", "Hello!"]

    var body: some View {
        VStack(spacing: 8) {
            ForEach(Self.suggestions, id: \.self) { suggestion in
                Button { pick(suggestion) } label: {
                    Text(suggestion)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.deep)
                        .padding(.horizontal, 16)
                        .frame(height: 40)
                        .background(Capsule().fill(palette.soft))
                }
                .buttonStyle(MemberPressStyle())
            }
        }
    }
}
#endif
