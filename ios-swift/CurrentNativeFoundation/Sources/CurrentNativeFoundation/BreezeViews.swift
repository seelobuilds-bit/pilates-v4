#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(QuickLook)
import QuickLook
#endif
#if canImport(SafariServices) && canImport(UIKit)
import SafariServices
#endif

// MARK: Colours

/// Breeze's orb shades, from the studio colour (the web panel's --as-300 / 600 / 800).
struct BreezeShades {
    let light: Color
    let mid: Color
    let dark: Color

    init(palette: MemberPalette) {
        let brand = palette.brandRGB
        // A very dark studio colour (Reformed's black) still gets a lit, readable ball.
        let base = brand.luminance < 0.04 ? brand.mixed(with: .white, amount: 0.22) : brand
        light = base.mixed(with: .white, amount: 0.55).color
        mid = base.color
        dark = base.mixed(with: .black, amount: 0.35).color
    }
}

// MARK: The orb

/// Breeze's face: the glossy orb with a ribbon and two eyes (the web's option C), drawn in the
/// studio colour. It floats, blinks now and then, and glows while Breeze is thinking.
struct BreezeOrb: View {
    let palette: MemberPalette
    var size: CGFloat = 40
    var thinking = false
    var floats = true

    @State private var blink = false
    @State private var lifted = false
    @State private var glow = false

    var body: some View {
        let shades = BreezeShades(palette: palette)
        let unit = size / 96
        ZStack {
            if thinking {
                Circle()
                    .fill(shades.mid.opacity(glow ? 0.35 : 0.12))
                    .frame(width: size * 0.95, height: size * 0.95)
                    .blur(radius: size * 0.12)
                    .offset(y: -2 * unit)
            }
            BreezeOrbShape(path: "ribbonBack")
                .stroke(shades.light, style: StrokeStyle(lineWidth: 5 * unit, lineCap: .round))
            Circle()
                .fill(
                    RadialGradient(
                        colors: [shades.light, shades.mid, shades.dark],
                        center: UnitPoint(x: 0.34, y: 0.28),
                        startRadius: 0,
                        endRadius: 68 * unit * 0.85 * 1.2
                    )
                )
                .frame(width: 68 * unit, height: 68 * unit)
                .position(x: 48 * unit, y: 46 * unit)
            Ellipse()
                .fill(Color.white.opacity(0.28))
                .frame(width: 26 * unit, height: 14 * unit)
                .rotationEffect(.degrees(-28))
                .position(x: 36 * unit, y: 27 * unit)
            BreezeOrbShape(path: "ribbonFront")
                .stroke(Color.white.opacity(0.95), style: StrokeStyle(lineWidth: 5 * unit, lineCap: .round))
            ForEach([38.7, 57.2], id: \.self) { x in
                RoundedRectangle(cornerRadius: 3.2 * unit)
                    .fill(Color.white)
                    .frame(width: 6.4 * unit, height: 12.5 * unit)
                    .scaleEffect(x: 1, y: blink ? 0.12 : 1, anchor: .center)
                    .position(x: x * unit, y: 44.25 * unit)
            }
        }
        .frame(width: size, height: size)
        .offset(y: floats && lifted ? -size * 0.035 : 0)
        .accessibilityHidden(true)
        .task {
            if floats {
                withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { lifted = true }
            }
            await blinkLoop()
        }
        .onAppear {
            if thinking { withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { glow = true } }
        }
        .onChange(of: thinking) { _, now in
            if now {
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { glow = true }
            } else {
                glow = false
            }
        }
    }

    private func blinkLoop() async {
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: UInt64.random(in: 3_500_000_000...6_000_000_000))
            guard !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.08)) { blink = true }
            try? await Task.sleep(nanoseconds: 110_000_000)
            withAnimation(.easeOut(duration: 0.12)) { blink = false }
        }
    }
}

/// The two ribbon curves from the web SVG (viewBox 0 0 96 96), scaled to the frame.
private struct BreezeOrbShape: Shape {
    let path: String

    func path(in rect: CGRect) -> Path {
        let s = rect.width / 96
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        if self.path == "ribbonBack" {
            // M10 62 c-7 9 4 14 22 10
            path.move(to: p(10, 62))
            path.addCurve(to: p(32, 72), control1: p(3, 71), control2: p(14, 76))
        } else {
            // M32 72 c20 4 46-7 55-22 4-7 0-11-7-9
            path.move(to: p(32, 72))
            path.addCurve(to: p(87, 50), control1: p(52, 76), control2: p(78, 65))
            path.addCurve(to: p(80, 41), control1: p(91, 43), control2: p(87, 39))
        }
        return path
    }
}

// MARK: Entry points

/// The Breeze card at the top of the owner's Today screen.
struct BreezeTodayCard: View {
    let palette: MemberPalette
    let firstName: String
    let onOpen: (String?) -> Void

    private let chips = ["How did this week go?", "Who hasn't been in for 3 weeks?"]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button {
                MemberHaptics.tap()
                onOpen(nil)
            } label: {
                HStack(spacing: 14) {
                    BreezeOrb(palette: palette, size: 52)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(firstName.isEmpty ? "Hi, I'm Breeze" : "Hi \(firstName), I'm Breeze")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(palette.ink)
                        Text("Ask me anything about your studio")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(palette.muted)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up.right")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(palette.deep)
                        .frame(width: 34, height: 34)
                        .background(Circle().fill(palette.soft))
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Ask Breeze, your studio assistant")

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(chips, id: \.self) { chip in
                        BreezeChip(text: chip, palette: palette) { onOpen(chip) }
                    }
                }
            }
            .contentMargins(.vertical, 0)
        }
        .padding(16)
        .background(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .fill(palette.card)
                .overlay(
                    RoundedRectangle(cornerRadius: 24, style: .continuous)
                        .fill(LinearGradient(colors: [palette.soft.opacity(0.9), palette.card.opacity(0)], startPoint: .topLeading, endPoint: .bottomTrailing))
                )
        )
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(palette.line, lineWidth: 1))
        .shadow(color: palette.brand.opacity(0.10), radius: 14, y: 6)
    }
}

struct BreezeChip: View {
    let text: String
    let palette: MemberPalette
    let action: () -> Void

    var body: some View {
        Button {
            MemberHaptics.select()
            action()
        } label: {
            Text(text)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(palette.deep)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Capsule().fill(palette.soft))
                .overlay(Capsule().strokeBorder(palette.brand.opacity(0.18), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

/// The floating orb above the tab bar on the owner's screens.
struct BreezeFloatingButton: View {
    let palette: MemberPalette
    let busy: Bool
    let action: () -> Void

    var body: some View {
        Button {
            MemberHaptics.tap()
            action()
        } label: {
            BreezeOrb(palette: palette, size: 58, thinking: busy)
                .padding(4)
                .background(Circle().fill(.ultraThinMaterial))
                .shadow(color: palette.brand.opacity(0.35), radius: 12, y: 6)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Ask Breeze")
    }
}

// MARK: Chat

/// The full-screen chat with Breeze.
struct BreezeChatScreen: View {
    @ObservedObject var store: BreezeChatStore
    let palette: MemberPalette
    let firstName: String
    let initialQuestion: String?
    /// Whose permission to use AI this is (studio and owner), kept on this phone.
    let studioKey: String
    let userKey: String
    let onClose: () -> Void

    @State private var consented = false
    @State private var reportTurn: BreezeTurn?
    @State private var thanked: String?
    @State private var draft = ""
    @State private var showChats = false
    @State private var report: URL?
    @State private var openingReport: String?
    @State private var browserLink: BreezeLink?
    @StateObject private var dictation = BreezeDictation()
    @FocusState private var typing: Bool
    @Environment(\.scenePhase) private var scenePhase

    private let suggestions = [
        "How did this week go?",
        "Who hasn't been in for 3 weeks?",
        "Which classes are filling up?",
        "Make me a report on last month",
    ]

    var body: some View {
        // Read straight from the phone, so a returning owner never sees this step flash by.
        if consented || BreezeConsent.isGiven(studio: studioKey, user: userKey) {
            chat
        } else {
            BreezeConsentView(palette: palette, firstName: firstName, onAllow: {
                BreezeConsent.set(true, studio: studioKey, user: userKey)
                MemberHaptics.success()
                withAnimation(.spring(response: 0.45, dampingFraction: 0.85)) { consented = true }
            }, onClose: onClose)
            .onAppear { consented = BreezeConsent.isGiven(studio: studioKey, user: userKey) }
        }
    }

    private var chat: some View {
        ZStack(alignment: .bottom) {
            palette.canvas.ignoresSafeArea()
            LinearGradient(colors: [palette.soft, palette.canvas], startPoint: .top, endPoint: .center)
                .ignoresSafeArea()
                .opacity(0.8)
            VStack(spacing: 0) {
                header
                if store.isEmpty, !store.isLoading {
                    emptyState
                } else {
                    messages
                }
                inputBar
            }
        }
        .sheet(isPresented: $showChats) { chatsSheet }
        .sheet(item: $reportTurn) { turn in
            BreezeReportSheet(palette: palette) { reason, note in
                reportTurn = nil
                Task {
                    if await store.report(turn, reason: reason, note: note) {
                        MemberHaptics.success()
                        thanked = turn.id
                    }
                }
            } onCancel: {
                reportTurn = nil
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
#if canImport(QuickLook)
        .quickLookPreview($report)
#endif
#if canImport(SafariServices) && canImport(UIKit)
        .sheet(item: $browserLink) { link in
            BreezeSafariView(url: link.url).ignoresSafeArea()
        }
#endif
        .environment(\.openURL, OpenURLAction { url in
            browserLink = BreezeLink(url: url)
            return .handled
        })
        .task {
            if let question = initialQuestion, store.isEmpty { store.ask(question) }
            await store.refreshChats()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, !store.isAsking { Task { await store.reload() } }
        }
        .onChange(of: dictation.transcript) { _, text in
            if !text.isEmpty { draft = text }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button(action: onClose) {
                Image(systemName: "chevron.down")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(palette.ink)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(palette.card))
            }
            .accessibilityLabel("Close Breeze")
            BreezeOrb(palette: palette, size: 38, thinking: store.isAsking, floats: false)
            VStack(alignment: .leading, spacing: 1) {
                Text("Breeze")
                    .font(.system(size: 18, weight: .heavy))
                    .foregroundStyle(palette.ink)
                Text(store.isAsking ? "Thinking…" : "Your studio assistant")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .contentTransition(.opacity)
            }
            Spacer()
            Button {
                MemberHaptics.select()
                showChats = true
            } label: {
                Image(systemName: "text.bubble")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(palette.ink)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(palette.card))
            }
            .accessibilityLabel("Your chats")
            Button {
                MemberHaptics.select()
                withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { store.startNewChat() }
            } label: {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(palette.onBrand)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(palette.brand))
            }
            .accessibilityLabel("New chat")
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    private var emptyState: some View {
        ScrollView {
            VStack(spacing: 18) {
                BreezeOrb(palette: palette, size: 120)
                    .padding(.top, 40)
                Text(firstName.isEmpty ? "What would you like to know?" : "Hi \(firstName), what would you like to know?")
                    .font(.system(size: 24, weight: .heavy))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(palette.ink)
                Text("I can look at anything in your studio, make reports, and get changes ready for you to approve.")
                    .font(.system(size: 15, weight: .medium))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 12)
                VStack(spacing: 10) {
                    ForEach(suggestions, id: \.self) { text in
                        Button {
                            MemberHaptics.tap()
                            withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { store.ask(text) }
                        } label: {
                            HStack {
                                Text(text)
                                    .font(.system(size: 15.5, weight: .semibold))
                                    .foregroundStyle(palette.ink)
                                Spacer()
                                Image(systemName: "arrow.up")
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundStyle(palette.deep)
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
                            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(palette.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.top, 8)
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var messages: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if store.isLoading {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                    }
                    ForEach(store.turns) { turn in
                        BreezeOwnerBubble(text: turn.question, palette: palette)
                        BreezeAnswerView(
                            turn: turn,
                            palette: palette,
                            baseURL: store.client.baseURL,
                            statusText: turn.isRunning ? store.statusText : nil,
                            isLive: turn.isRunning && store.isAsking,
                            openingReport: openingReport,
                            deciding: store.deciding,
                            onOpenFile: open,
                            onDecide: { card, approve, money in Task { await store.decide(card, approve: approve, moneyConfirmed: money) } },
                            reported: store.reported.contains(turn.id) || thanked == turn.id,
                            onReport: store.runId(for: turn) == nil ? nil : { reportTurn = turn }
                        )
                        .id(turn.id)
                    }
                    if let error = store.errorMessage {
                        Text(error)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.danger)
                            .padding(.horizontal, 6)
                    }
                    Color.clear.frame(height: 8).id("end")
                }
                .padding(.horizontal, 16)
                .padding(.top, 6)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: store.turns.last?.answer.count) { _, _ in
                withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("end", anchor: .bottom) }
            }
            .onChange(of: store.turns.count) { _, _ in
                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) }
            }
            .onAppear { proxy.scrollTo("end", anchor: .bottom) }
        }
    }

    private var inputBar: some View {
        HStack(alignment: .bottom, spacing: 10) {
            HStack(alignment: .bottom, spacing: 6) {
                TextField(dictation.isListening ? "Listening…" : "Ask Breeze anything", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .font(.system(size: 16, weight: .medium))
                    .focused($typing)
                    .padding(.vertical, 12)
                    .padding(.leading, 16)
                    .submitLabel(.send)
                    .onSubmit(send)
                if dictation.isAvailable {
                    Button {
                        MemberHaptics.tap()
                        if dictation.isListening { dictation.stop() } else { typing = false; dictation.start() }
                    } label: {
                        Image(systemName: dictation.isListening ? "waveform" : "mic.fill")
                            .font(.system(size: 16, weight: .bold))
                            .symbolEffect(.variableColor.iterative, isActive: dictation.isListening)
                            .foregroundStyle(dictation.isListening ? palette.onBrand : palette.deep)
                            .frame(width: 36, height: 36)
                            .background(Circle().fill(dictation.isListening ? palette.brand : palette.soft))
                    }
                    .padding(.bottom, 6)
                    .accessibilityLabel(dictation.isListening ? "Stop listening" : "Speak your question")
                }
            }
            .padding(.trailing, 6)
            .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(palette.card))
            .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(palette.line, lineWidth: 1))

            Button(action: send) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 18, weight: .heavy))
                    .foregroundStyle(palette.onBrand)
                    .frame(width: 48, height: 48)
                    .background(Circle().fill(canSend ? palette.brand : palette.brand.opacity(0.35)))
            }
            .disabled(!canSend)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, 14)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            if let message = dictation.problem {
                Text(message)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Capsule().fill(palette.card))
                    .offset(y: -34)
            }
        }
    }

    private var canSend: Bool {
        !store.isAsking && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func send() {
        guard canSend else { return }
        dictation.stop()
        MemberHaptics.tap()
        let text = draft
        draft = ""
        withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { store.ask(text) }
    }

    private func open(_ file: BreezeFile) {
        guard openingReport == nil else { return }
        openingReport = file.url
        Task {
            defer { openingReport = nil }
            do {
                report = try await store.client.downloadReport(file)
            } catch {
                store.errorMessage = error.localizedDescription
            }
        }
    }

    private var chatsSheet: some View {
        NavigationStack {
            List {
                Button {
                    showChats = false
                    store.startNewChat()
                } label: {
                    Label("New chat", systemImage: "square.and.pencil")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(palette.deep)
                }
                if !store.chats.isEmpty {
                    Section("Your chats") {
                        ForEach(store.chats) { chat in
                            Button {
                                showChats = false
                                Task { await store.open(conversationId: chat.id) }
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(chat.title)
                                        .font(.system(size: 15.5, weight: .semibold))
                                        .foregroundStyle(palette.ink)
                                        .lineLimit(2)
                                    HStack(spacing: 6) {
                                        if chat.running {
                                            Text("Working on it…")
                                                .font(.system(size: 12.5, weight: .bold))
                                                .foregroundStyle(palette.deep)
                                        }
                                        Text(BreezeTime.ago(chat.updatedAt))
                                            .font(.system(size: 12.5, weight: .medium))
                                            .foregroundStyle(palette.muted)
                                    }
                                }
                                .padding(.vertical, 4)
                            }
                        }
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button(role: .destructive) {
                    BreezeConsent.set(false, studio: studioKey, user: userKey)
                    showChats = false
                    onClose()
                } label: {
                    Text("Stop Breeze using AI")
                        .font(.system(size: 14.5, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                }
                .background(.bar)
            }
            .navigationTitle("Chats with Breeze")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { showChats = false }
                }
            }
            .task { await store.refreshChats() }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

/// A website page opened from Breeze's answer, in the in-app browser.
struct BreezeLink: Identifiable, Equatable {
    let url: URL
    var id: String { url.absoluteString }
}

enum BreezeTime {
    static func ago(_ iso: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        return formatter.localizedString(for: date, relativeTo: Date())
    }
}

// MARK: Bubbles

struct BreezeOwnerBubble: View {
    let text: String
    let palette: MemberPalette

    var body: some View {
        HStack {
            Spacer(minLength: 48)
            Text(text)
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(palette.onBrand)
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
                .background(
                    UnevenRoundedRectangle(topLeadingRadius: 22, bottomLeadingRadius: 22, bottomTrailingRadius: 6, topTrailingRadius: 22, style: .continuous)
                        .fill(palette.brand)
                )
                .textSelection(.enabled)
        }
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }
}

struct BreezeAnswerView: View {
    let turn: BreezeTurn
    let palette: MemberPalette
    let baseURL: URL
    let statusText: String?
    let isLive: Bool
    let openingReport: String?
    let deciding: Set<String>
    let onOpenFile: (BreezeFile) -> Void
    let onDecide: (BreezeCard, Bool, Bool) -> Void
    var reported = false
    var onReport: (() -> Void)?

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            BreezeOrb(palette: palette, size: 30, thinking: turn.isRunning, floats: false)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 10) {
                if turn.answer.isEmpty, turn.isRunning {
                    BreezeTyping(palette: palette, status: statusText ?? (isLive ? nil : "Working on it. You can leave; I'll let you know when it's done."))
                } else if !turn.answer.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        BreezeRichText(source: turn.answer, palette: palette, baseURL: baseURL)
                        if turn.isRunning, let statusText {
                            BreezeTyping(palette: palette, status: statusText)
                        }
                    }
                    .padding(.horizontal, 15)
                    .padding(.vertical, 12)
                    .background(
                        UnevenRoundedRectangle(topLeadingRadius: 6, bottomLeadingRadius: 22, bottomTrailingRadius: 22, topTrailingRadius: 22, style: .continuous)
                            .fill(palette.card)
                    )
                    .overlay(
                        UnevenRoundedRectangle(topLeadingRadius: 6, bottomLeadingRadius: 22, bottomTrailingRadius: 22, topTrailingRadius: 22, style: .continuous)
                            .strokeBorder(palette.line, lineWidth: 1)
                    )
                }
                ForEach(turn.files, id: \.self) { file in
                    BreezeFileCard(file: file, palette: palette, isOpening: openingReport == file.url) { onOpenFile(file) }
                }
                ForEach(turn.actions) { card in
                    BreezeApproveCard(card: card, palette: palette, isWorking: deciding.contains(card.id), onDecide: onDecide)
                }
                if !turn.isRunning, !turn.answer.isEmpty {
                    if reported {
                        Label("Thanks, the CURRENT team will look at it.", systemImage: "checkmark")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(palette.muted)
                    } else if let onReport {
                        Button {
                            MemberHaptics.select()
                            onReport()
                        } label: {
                            Label("Report", systemImage: "flag")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(palette.muted)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Report this answer")
                    }
                }
            }
            Spacer(minLength: 12)
        }
        .transition(.opacity)
    }
}

struct BreezeTyping: View {
    let palette: MemberPalette
    let status: String?
    @State private var phase = 0

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { index in
                    Circle()
                        .fill(palette.deep)
                        .frame(width: 8, height: 8)
                        .offset(y: phase == index ? -4 : 0)
                        .opacity(phase == index ? 1 : 0.45)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 13)
            .background(Capsule().fill(palette.card))
            .overlay(Capsule().strokeBorder(palette.line, lineWidth: 1))
            if let status, !status.isEmpty {
                Text(status)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .transition(.opacity)
            }
        }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 220_000_000)
                withAnimation(.spring(response: 0.25, dampingFraction: 0.5)) { phase = (phase + 1) % 3 }
            }
        }
        .accessibilityLabel(status ?? "Breeze is thinking")
    }
}

/// Breeze's answer: paragraphs, headings, lists and tables, with bold and links.
struct BreezeRichText: View {
    let source: String
    let palette: MemberPalette
    let baseURL: URL

    var body: some View {
        let blocks = BreezeMarkdown.blocks(source)
        VStack(alignment: .leading, spacing: 9) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case let .paragraph(text):
                    if let team = BreezeMarkdown.teamLinkText(in: text), text.trimmingCharacters(in: .whitespaces).hasPrefix("[") {
                        teamButton(team)
                    } else {
                        Text(BreezeMarkdown.inline(text, baseURL: baseURL))
                            .font(.system(size: 16))
                            .foregroundStyle(palette.ink)
                            .tint(palette.deep)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                case let .heading(text):
                    Text(BreezeMarkdown.inline(text, baseURL: baseURL))
                        .font(.system(size: 17, weight: .heavy))
                        .foregroundStyle(palette.ink)
                case let .list(ordered, items):
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text(ordered ? "\(index + 1)." : "•")
                                    .font(.system(size: 15, weight: .bold))
                                    .foregroundStyle(palette.deep)
                                Text(BreezeMarkdown.inline(item, baseURL: baseURL))
                                    .font(.system(size: 16))
                                    .foregroundStyle(palette.ink)
                                    .tint(palette.deep)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                case let .table(head, rows):
                    BreezeTable(head: head, rows: rows, palette: palette, baseURL: baseURL)
                }
            }
        }
    }

    private func teamButton(_ title: String) -> some View {
        Link(destination: URL(string: BreezeMarkdown.teamLink, relativeTo: baseURL)?.absoluteURL ?? baseURL) {
            Label(title, systemImage: "headphones")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(palette.onBrand)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Capsule().fill(palette.brand))
        }
    }
}

struct BreezeTable: View {
    let head: [String]
    let rows: [[String]]
    let palette: MemberPalette
    let baseURL: URL

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 8) {
                GridRow {
                    ForEach(Array(head.enumerated()), id: \.offset) { _, cell in
                        Text(BreezeMarkdown.inline(cell, baseURL: baseURL))
                            .font(.system(size: 13, weight: .heavy))
                            .foregroundStyle(palette.muted)
                    }
                }
                Divider()
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                            Text(BreezeMarkdown.inline(cell, baseURL: baseURL))
                                .font(.system(size: 14.5, weight: .medium))
                                .foregroundStyle(palette.ink)
                                .lineLimit(2)
                        }
                    }
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(palette.soft.opacity(0.55)))
        }
        .contentMargins(.vertical, 0)
    }
}

// MARK: Cards

struct BreezeFileCard: View {
    let file: BreezeFile
    let palette: MemberPalette
    let isOpening: Bool
    let action: () -> Void

    var body: some View {
        Button {
            MemberHaptics.tap()
            action()
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "doc.richtext.fill")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(palette.onBrand)
                    .frame(width: 46, height: 46)
                    .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(palette.brand))
                VStack(alignment: .leading, spacing: 2) {
                    Text(file.title)
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(palette.ink)
                        .multilineTextAlignment(.leading)
                    Text(isOpening ? "Opening…" : (file.subtitle.isEmpty ? "Tap to read, share or save" : file.subtitle))
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .lineLimit(2)
                }
                Spacer(minLength: 0)
                if isOpening {
                    ProgressView()
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(palette.muted)
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(palette.brand.opacity(0.25), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(isOpening)
    }
}

/// Something Breeze has got ready: what will change, then Approve or Not now.
struct BreezeApproveCard: View {
    let card: BreezeCard
    let palette: MemberPalette
    let isWorking: Bool
    let onDecide: (BreezeCard, Bool, Bool) -> Void

    @State private var moneyTicked = false

    private var accent: Color {
        switch card.risk {
        case "money", "destructive": return palette.danger
        case "sends": return palette.warn
        default: return palette.deep
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: card.isCampaign ? "envelope.open.fill" : (card.isMoney ? "creditcard.fill" : "sparkles"))
                    .font(.system(size: 13, weight: .bold))
                Text(card.isCampaign ? "Draft campaign" : "Ready for your OK")
                    .font(.system(size: 12.5, weight: .heavy))
                    .textCase(.uppercase)
                    .kerning(0.6)
            }
            .foregroundStyle(accent)

            if card.isCampaign { campaign } else { change }

            if let outcomes = card.outcomes, !outcomes.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(outcomes.enumerated()), id: \.offset) { _, outcome in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Image(systemName: outcome.ok ? "checkmark.circle.fill" : "xmark.circle.fill")
                                .foregroundStyle(outcome.ok ? Color.green : palette.danger)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(outcome.label).font(.system(size: 14.5, weight: .semibold)).foregroundStyle(palette.ink)
                                if let message = outcome.message, !outcome.ok {
                                    Text(message).font(.system(size: 13)).foregroundStyle(palette.muted)
                                }
                            }
                        }
                    }
                }
            }

            if card.isDecided {
                Text(decidedText)
                    .font(.system(size: 14.5, weight: .bold))
                    .foregroundStyle(card.state == "dismissed" ? palette.muted : palette.deep)
            } else {
                if card.isMoney {
                    Toggle(isOn: $moneyTicked) {
                        Text("I understand this moves money")
                            .font(.system(size: 14.5, weight: .semibold))
                            .foregroundStyle(palette.ink)
                    }
                    .tint(palette.danger)
                }
                HStack(spacing: 10) {
                    Button {
                        MemberHaptics.tap()
                        onDecide(card, true, moneyTicked)
                    } label: {
                        HStack(spacing: 6) {
                            if isWorking { ProgressView().tint(palette.onBrand) }
                            Text(isWorking ? "Doing it…" : (card.isCampaign ? "Create the draft" : "Approve"))
                        }
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(card.isMoney ? Color.white : palette.onBrand)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 13)
                        .background(Capsule().fill(card.isMoney ? palette.danger : palette.brand))
                    }
                    .disabled(isWorking || (card.isMoney && !moneyTicked))
                    .opacity(card.isMoney && !moneyTicked ? 0.45 : 1)
                    Button {
                        MemberHaptics.select()
                        onDecide(card, false, false)
                    } label: {
                        Text("Not now")
                            .font(.system(size: 15.5, weight: .bold))
                            .foregroundStyle(palette.ink)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 13)
                            .background(Capsule().fill(palette.soft))
                    }
                    .disabled(isWorking)
                }
            }
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(palette.card))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(accent.opacity(0.35), lineWidth: 1.5))
        .shadow(color: accent.opacity(0.10), radius: 10, y: 4)
    }

    private var decidedText: String {
        switch card.state {
        case "dismissed": return "Left as it was. Nothing changed."
        case "failed": return "That didn't go through. Nothing else changed."
        case "partly": return "Partly done. See above."
        case "approved": return card.isCampaign ? "Draft campaign ready. Finish and send it from your dashboard." : "Done."
        default: return "Done."
        }
    }

    @ViewBuilder private var change: some View {
        if let title = card.title {
            Text(title)
                .font(.system(size: 17, weight: .heavy))
                .foregroundStyle(palette.ink)
        }
        if let summary = card.summary, !summary.isEmpty {
            Text(summary)
                .font(.system(size: 15))
                .foregroundStyle(palette.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let steps = card.steps, !steps.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("What will change")
                    .font(.system(size: 13, weight: .heavy))
                    .foregroundStyle(palette.muted)
                ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(step.label)
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(palette.ink)
                        ForEach(step.details ?? [], id: \.self) { detail in
                            Text(detail)
                                .font(.system(size: 14))
                                .foregroundStyle(palette.muted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(palette.soft.opacity(0.6)))
        }
        if card.risk == "sends" {
            Label("This sends to clients", systemImage: "paperplane.fill")
                .font(.system(size: 13.5, weight: .bold))
                .foregroundStyle(palette.warn)
        }
    }

    @ViewBuilder private var campaign: some View {
        Text(card.campaignName ?? "New campaign")
            .font(.system(size: 17, weight: .heavy))
            .foregroundStyle(palette.ink)
        VStack(alignment: .leading, spacing: 6) {
            if let group = card.groupName {
                Label("Group: \(group)", systemImage: "person.3.fill")
            }
            if let matching = card.matching {
                Label("\(matching) \(matching == 1 ? "client matches" : "clients match")\(card.canEmail.map { ", \($0) can get emails" } ?? "")", systemImage: "checkmark.seal.fill")
            }
            if let subject = card.subject {
                Label("Subject: \(subject)", systemImage: "envelope.fill")
            }
        }
        .font(.system(size: 14.5, weight: .semibold))
        .foregroundStyle(palette.ink)
        if let body = card.body, !body.isEmpty {
            Text(body)
                .font(.system(size: 14))
                .foregroundStyle(palette.muted)
                .lineLimit(5)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(palette.soft.opacity(0.6)))
        }
        Text("Nothing is sent. You'll get a draft to check first.")
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(palette.muted)
    }
}

#if canImport(SafariServices) && canImport(UIKit)
struct BreezeSafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
#endif
#endif

#if canImport(SwiftUI)
/// Asked once, before Breeze is first used on this phone: what is sent, and to whom.
struct BreezeConsentView: View {
    let palette: MemberPalette
    let firstName: String
    let onAllow: () -> Void
    let onClose: () -> Void

    @State private var showPolicy = false

    var body: some View {
        ZStack {
            palette.canvas.ignoresSafeArea()
            LinearGradient(colors: [palette.soft, palette.canvas], startPoint: .top, endPoint: .center).ignoresSafeArea()
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Spacer()
                    Button(action: onClose) {
                        Image(systemName: "xmark")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(palette.ink)
                            .frame(width: 40, height: 40)
                            .background(Circle().fill(palette.card))
                    }
                    .accessibilityLabel("Not now")
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        BreezeOrb(palette: palette, size: 96)
                            .frame(maxWidth: .infinity)
                            .padding(.top, 8)
                        Text(firstName.isEmpty ? "Before we start" : "Before we start, \(firstName)")
                            .font(.system(size: 28, weight: .heavy))
                            .foregroundStyle(palette.ink)
                        point("sparkles", "Breeze uses AI from **Anthropic**, an AI company, to answer you.")
                        point("arrow.up.doc", "When you ask something, your question and the studio information needed to answer it (for example classes, bookings, client names and payments) are sent securely to Anthropic to work out the answer.")
                        point("hand.raised", "Breeze can only get changes ready. Nothing changes and no money moves until you tap Approve.")
                        point("flag", "If an answer looks wrong, tap Report under it and the CURRENT team will look.")
                        Button {
                            showPolicy = true
                        } label: {
                            Label("Read the privacy policy", systemImage: "lock.shield")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundStyle(palette.deep)
                        }
                        .padding(.top, 4)
                    }
                    .padding(.bottom, 20)
                }
                VStack(spacing: 10) {
                    Button(action: onAllow) {
                        Text("Allow and continue")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(palette.onBrand)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Capsule().fill(palette.brand))
                    }
                    Button(action: onClose) {
                        Text("Not now")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(palette.muted)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                    }
                }
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 10)
        }
#if canImport(SafariServices) && canImport(UIKit)
        .sheet(isPresented: $showPolicy) {
            BreezeSafariView(url: BreezeConsent.privacyPolicyURL).ignoresSafeArea()
        }
#endif
    }

    private func point(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(palette.deep)
                .frame(width: 34, height: 34)
                .background(Circle().fill(palette.soft))
            Text(.init(text))
                .font(.system(size: 16))
                .foregroundStyle(palette.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
#endif

#if canImport(SwiftUI)
/// Tell the CURRENT team an answer was wrong or not OK.
struct BreezeReportSheet: View {
    let palette: MemberPalette
    let onSend: (String, String?) -> Void
    let onCancel: () -> Void

    @State private var reason = "wrong"
    @State private var note = ""
    private let reasons = [("wrong", "It's wrong"), ("offensive", "It's offensive"), ("unsafe", "It's harmful or unsafe"), ("other", "Something else")]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(reasons, id: \.0) { item in
                        Button {
                            MemberHaptics.select()
                            reason = item.0
                        } label: {
                            HStack {
                                Text(item.1).foregroundStyle(palette.ink)
                                Spacer()
                                if reason == item.0 {
                                    Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(palette.deep)
                                }
                            }
                        }
                    }
                } header: {
                    Text("What's wrong with this answer?")
                } footer: {
                    Text("The CURRENT team will look at it and use it to make Breeze better.")
                }
                Section("Anything to add? (optional)") {
                    TextField("Tell us more", text: $note, axis: .vertical)
                        .lineLimit(2...5)
                }
            }
            .navigationTitle("Report")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") { onSend(reason, note.isEmpty ? nil : note) }.bold()
                }
            }
        }
    }
}
#endif
