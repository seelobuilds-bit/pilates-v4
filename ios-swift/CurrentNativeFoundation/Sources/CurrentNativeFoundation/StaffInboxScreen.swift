#if canImport(SwiftUI)
import Foundation
import SwiftUI

/// Inbox for owners and instructors: conversations as clean rows, unread first to the eye, with a
/// search and a new-message button. Opening one shows today's conversation screen.
struct StaffInboxScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette
    @ObservedObject var store: InboxStore

    @State private var openThread: NativeConversationPreview?
    @State private var composing = false
    @State private var search = ""
    @State private var unreadOnly = false

    private var plainTypography: StudioTypography { StudioTypography(displayFontKey: "dm-sans", bodyFontKey: "dm-sans") }

    private var threads: [NativeConversationPreview] {
        var list = store.snapshot?.threads ?? []
        if unreadOnly { list = list.filter { $0.unreadCount > 0 } }
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if !query.isEmpty {
            list = list.filter { $0.title.localizedCaseInsensitiveContains(query) || $0.preview.localizedCaseInsensitiveContains(query) }
        }
        return list
    }

    private var unreadCount: Int { (store.snapshot?.threads ?? []).filter { $0.unreadCount > 0 }.count }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        StaffTitle(text: "Inbox", palette: palette)
                        Text(unreadCount == 0 ? "You're all caught up." : "\(unreadCount) waiting for a reply")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(unreadCount == 0 ? palette.muted : palette.deep)
                    }
                    Spacer()
                    Button {
                        MemberHaptics.tap()
                        composing = true
                    } label: {
                        Image(systemName: "square.and.pencil")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(palette.onBrand)
                            .frame(width: 48, height: 48)
                            .background(Circle().fill(palette.brand))
                            .shadow(color: palette.brand.opacity(0.35), radius: 8, y: 4)
                    }
                    .buttonStyle(MemberPressStyle())
                    .accessibilityLabel("New message")
                    .accessibilityIdentifier("inbox-new-message")
                }
                .padding(.horizontal, 8)

                HStack(spacing: 10) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(palette.muted)
                        TextField("Search messages", text: $search)
                            .font(.system(size: 16, weight: .semibold))
                            .autocorrectionDisabled()
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 46)
                    .background(Capsule().fill(palette.card).shadow(color: .black.opacity(0.05), radius: 3, y: 1))

                    Button {
                        MemberHaptics.select()
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) { unreadOnly.toggle() }
                    } label: {
                        Text("Unread")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(unreadOnly ? palette.onBrand : palette.ink)
                            .padding(.horizontal, 14)
                            .frame(height: 46)
                            .background(Capsule().fill(unreadOnly ? palette.brand : palette.card).shadow(color: .black.opacity(0.05), radius: 3, y: 1))
                    }
                    .buttonStyle(MemberPressStyle())
                    .accessibilityAddTraits(unreadOnly ? [.isButton, .isSelected] : .isButton)
                }

                if let message = store.errorMessage, store.snapshot == nil {
                    StaffErrorCard(message: message, palette: palette) { await reload() }
                } else if store.snapshot == nil {
                    ForEach(0..<6, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 20, style: .continuous).fill(palette.soft).frame(height: 72)
                    }
                } else if threads.isEmpty {
                    VStack(spacing: 10) {
                        Image(systemName: "tray.fill")
                            .font(.system(size: 28, weight: .bold))
                            .foregroundStyle(palette.deep)
                        Text(unreadOnly || !search.isEmpty ? "Nothing matches." : "No conversations yet.")
                            .font(.system(size: 17, weight: .heavy))
                            .foregroundStyle(palette.ink)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 40)
                    .memberCard(palette, radius: 24)
                } else {
                    LazyVStack(spacing: 0) {
                        ForEach(Array(threads.enumerated()), id: \.element.id) { index, thread in
                            Button {
                                MemberHaptics.tap()
                                openThread = thread
                            } label: {
                                row(thread)
                            }
                            .buttonStyle(MemberPressStyle())
                            if index < threads.count - 1 {
                                Divider().overlay(palette.line).padding(.leading, 76)
                            }
                        }
                    }
                    .memberCard(palette, radius: 24)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 120)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await reload() }
        .background(palette.canvas.ignoresSafeArea())
        .staffHidesNavigationBar()
        // A sheet, so the message box at the bottom sits above the keyboard, not under the tab bar.
        .sheet(item: $openThread, onDismiss: { Task { await reload() } }) { thread in
            NavigationStack {
                InboxThreadLiveScreen(context: context, role: role, initialThread: thread, theme: theme, typography: plainTypography)
                    .environment(\.nativeTypography, plainTypography)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Done") { openThread = nil }
                        }
                    }
            }
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $composing) {
            InboxNewMessageSheet(context: context, theme: theme, typography: plainTypography) { client in
                composing = false
                // Opens their conversation; a first message starts it.
                openThread = NativeConversationPreview(id: client.id, title: client.name, preview: client.email, timestampLabel: "", unreadCount: 0)
            }
        }
        .task {
            if store.snapshot == nil, !store.isLoading { await reload() }
        }
    }

    private func reload() async {
        await store.load(title: "Inbox", summary: "Your latest conversations.")
    }

    private func row(_ thread: NativeConversationPreview) -> some View {
        let unread = thread.unreadCount > 0
        return HStack(spacing: 12) {
            StaffAvatar(initials: StaffFormat.initials(thread.title), palette: palette, size: 48)
                .overlay(alignment: .topTrailing) {
                    if unread {
                        Circle()
                            .fill(palette.brand)
                            .frame(width: 14, height: 14)
                            .overlay(Circle().strokeBorder(palette.card, lineWidth: 2))
                            .offset(x: 2, y: -2)
                    }
                }
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(thread.title)
                        .font(.system(size: 17, weight: unread ? .heavy : .bold))
                        .foregroundStyle(palette.ink)
                        .lineLimit(1)
                    Spacer(minLength: 6)
                    Text(thread.timestampLabel)
                        .font(.system(size: 12, weight: unread ? .heavy : .semibold))
                        .foregroundStyle(unread ? palette.deep : palette.muted)
                }
                Text(thread.preview)
                    .font(.system(size: 14, weight: unread ? .semibold : .medium))
                    .foregroundStyle(unread ? palette.ink : palette.muted)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(unread ? "Unread" : "")
    }
}
#endif
