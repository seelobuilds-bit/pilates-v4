#if canImport(SwiftUI)
import Foundation
import SwiftUI

@MainActor
final class StaffClientsStore: ObservableObject {
    @Published private(set) var clients: [MobileClientSummary]?
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?
    private var latestRequest = 0
    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String

    init(baseURL: URL, token: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.client = client
    }

    func load(search: String = "") async {
        latestRequest += 1
        let request = latestRequest
        isLoading = true
        defer { if request == latestRequest { isLoading = false } }
        do {
            let trimmed = search.trimmingCharacters(in: .whitespacesAndNewlines)
            let response = try await client.fetchClients(baseURL: baseURL, bearerToken: token, search: trimmed.isEmpty ? nil : trimmed)
            // A slower answer for an older search must not replace the newest results.
            guard request == latestRequest else { return }
            clients = response.clients
            errorMessage = nil
        } catch {
            guard request == latestRequest else { return }
            if error is CancellationError { return }
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

/// Clients: search anyone, newest first, as clean cards. Opens the client's own page.
struct StaffClientsScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette

    @StateObject private var store: StaffClientsStore
    @State private var search = ""
    @State private var openClient: MobileClientSummaryRoute?
    @Environment(\.dismiss) private var dismiss

    init(context: NativeAuthenticatedContext, theme: StudioTheme, palette: MemberPalette) {
        self.context = context
        self.theme = theme
        self.palette = palette
        _store = StateObject(wrappedValue: StaffClientsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Button { dismiss() } label: {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(palette.ink)
                            .frame(width: 44, height: 44)
                            .background(Circle().fill(palette.card).shadow(color: .black.opacity(0.06), radius: 3, y: 1))
                    }
                    .accessibilityLabel("Back")
                    Spacer()
                }
                StaffTitle(text: "Clients", palette: palette)
                    .padding(.horizontal, 8)

                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(palette.muted)
                    TextField("Name, email or phone", text: $search)
                        .font(.system(size: 17, weight: .semibold))
#if os(iOS)
                        .textInputAutocapitalization(.never)
#endif
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                    if !search.isEmpty {
                        Button { search = "" } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(palette.muted)
                        }
                        .accessibilityLabel("Clear search")
                    }
                }
                .padding(.horizontal, 16)
                .frame(height: 52)
                .background(Capsule().fill(palette.card).shadow(color: .black.opacity(0.06), radius: 3, y: 1))

                Text(search.trimmingCharacters(in: .whitespaces).isEmpty ? "Newest first. Search to find anyone." : "Results")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 8)
                    .padding(.top, 4)

                if let message = store.errorMessage, store.clients == nil {
                    StaffErrorCard(message: message, palette: palette) { await store.load(search: search) }
                } else if let clients = store.clients {
                    if clients.isEmpty {
                        Text("No one matches that.")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(palette.muted)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 32)
                            .memberCard(palette, radius: 22)
                    } else {
                        LazyVStack(spacing: 0) {
                            ForEach(Array(clients.enumerated()), id: \.element.id) { index, person in
                                Button {
                                    MemberHaptics.tap()
                                    openClient = MobileClientSummaryRoute(id: person.id, name: "\(person.firstName) \(person.lastName)")
                                } label: {
                                    row(person)
                                }
                                .buttonStyle(MemberPressStyle())
                                if index < clients.count - 1 {
                                    Divider().overlay(palette.line).padding(.leading, 74)
                                }
                            }
                        }
                        .memberCard(palette, radius: 24)
                    }
                } else {
                    ForEach(0..<6, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 20, style: .continuous).fill(palette.soft).frame(height: 66)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 120)
            .opacity(store.isLoading && store.clients != nil ? 0.6 : 1)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .background(palette.canvas.ignoresSafeArea())
        .staffHidesNavigationBar()
        .navigationDestination(item: $openClient) { route in
            StaffClientScreen(context: context, theme: theme, palette: palette, clientId: route.id, nameFallback: route.name)
        }
        .task { if store.clients == nil { await store.load() } }
        .task(id: search) {
            // Wait for a pause in typing before asking the server.
            guard store.clients != nil else { return }
            try? await Task.sleep(nanoseconds: 350_000_000)
            guard !Task.isCancelled else { return }
            await store.load(search: search)
        }
    }

    private func row(_ person: MobileClientSummary) -> some View {
        HStack(spacing: 12) {
            StaffAvatar(initials: StaffFormat.initials(person.firstName, person.lastName), palette: palette, size: 46)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(person.firstName) \(person.lastName)")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(palette.ink)
                    .lineLimit(1)
                Text(detail(person))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            if !person.isActive {
                StaffChip(text: "Inactive", foreground: palette.muted, background: palette.line)
            }
            Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(palette.muted)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
    }

    private func detail(_ person: MobileClientSummary) -> String {
        guard person.totalBookings > 0 else { return "No bookings yet" }
        var parts = ["\(person.totalBookings) class\(person.totalBookings == 1 ? "" : "es")"]
        if let last = person.lastBookingAt.flatMap(StaffFormat.parse) {
            let day = MemberFormat.day(last)
            parts.append("last \(Calendar.current.isDateInToday(last) || Calendar.current.isDateInTomorrow(last) ? day.lowercased() : day)")
        }
        return parts.joined(separator: " · ")
    }
}

struct MobileClientSummaryRoute: Hashable, Identifiable {
    let id: String
    let name: String
}

@MainActor
final class StaffClientStore: ObservableObject {
    @Published private(set) var response: MobileClientDetailResponse?
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?
    private let client: NativeFeatureClientProtocol
    private let baseURL: URL
    private let token: String
    private let clientId: String

    init(baseURL: URL, token: String, clientId: String, client: NativeFeatureClientProtocol = NativeFeatureClient()) {
        self.baseURL = baseURL
        self.token = token
        self.clientId = clientId
        self.client = client
    }

    func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            response = try await client.fetchClientDetail(baseURL: baseURL, bearerToken: token, clientId: clientId)
            errorMessage = nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

/// One client: who they are, how to reach them, how often they come, and their latest classes.
struct StaffClientScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette
    let clientId: String
    let nameFallback: String

    @StateObject private var store: StaffClientStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    init(context: NativeAuthenticatedContext, theme: StudioTheme, palette: MemberPalette, clientId: String, nameFallback: String) {
        self.context = context
        self.theme = theme
        self.palette = palette
        self.clientId = clientId
        self.nameFallback = nameFallback
        _store = StateObject(wrappedValue: StaffClientStore(baseURL: context.baseURL, token: context.token, clientId: clientId))
    }

    private var currency: String? { store.response?.studio.currency }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Button { dismiss() } label: {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(palette.ink)
                            .frame(width: 44, height: 44)
                            .background(Circle().fill(palette.card).shadow(color: .black.opacity(0.06), radius: 3, y: 1))
                    }
                    .accessibilityLabel("Back")
                    Spacer()
                }

                header

                if let message = store.errorMessage, store.response == nil {
                    StaffErrorCard(message: message, palette: palette) { await store.load() }
                } else if let response = store.response {
                    contactRow(response.client)
                    stats(response.client)
                    if !response.recentBookings.isEmpty {
                        StaffSectionTitle(text: "Latest classes", palette: palette)
                            .padding(.horizontal, 8)
                            .padding(.top, 6)
                        VStack(spacing: 0) {
                            ForEach(Array(response.recentBookings.prefix(12).enumerated()), id: \.element.id) { index, booking in
                                bookingRow(booking)
                                if index < min(response.recentBookings.count, 12) - 1 {
                                    Divider().overlay(palette.line).padding(.leading, 16)
                                }
                            }
                        }
                        .memberCard(palette, radius: 24)
                    }
                } else {
                    RoundedRectangle(cornerRadius: 24, style: .continuous).fill(palette.soft).frame(height: 220)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 120)
        }
        .scrollIndicators(.hidden)
        .refreshable { await store.load() }
        .background(palette.canvas.ignoresSafeArea())
        .staffHidesNavigationBar()
        .task { if store.response == nil { await store.load() } }
    }

    private var header: some View {
        let person = store.response?.client
        let name = person.map { "\($0.firstName) \($0.lastName)" } ?? nameFallback
        return VStack(spacing: 10) {
            StaffAvatar(initials: StaffFormat.initials(name), palette: palette, size: 88)
                .shadow(color: .black.opacity(0.08), radius: 10, y: 6)
            Text(name)
                .font(.system(size: 28, weight: .heavy))
                .tracking(-0.9)
                .foregroundStyle(palette.ink)
                .multilineTextAlignment(.center)
            if let person {
                HStack(spacing: 8) {
                    StaffChip(text: person.isActive ? "Active" : "Inactive", foreground: person.isActive ? palette.here : palette.muted, background: person.isActive ? palette.hereSoft : palette.line)
                    if let since = StaffFormat.parse(person.createdAt) {
                        Text("Client since \(Self.monthYear(since))")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(palette.muted)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.bottom, 4)
    }

    private func contactRow(_ person: MobileClientDetailResponse.Client) -> some View {
        HStack(spacing: 10) {
            contactButton("Call", "phone.fill", NativeClientPhone.callURL(person.phone))
            contactButton("Text", "message.fill", NativeClientPhone.textURL(person.phone))
            contactButton("Email", "envelope.fill", person.email.isEmpty ? nil : URL(string: "mailto:\(person.email)"))
        }
    }

    private func contactButton(_ title: String, _ symbol: String, _ url: URL?) -> some View {
        Button {
            if let url { openURL(url) }
        } label: {
            VStack(spacing: 6) {
                Image(systemName: symbol)
                    .font(.system(size: 18, weight: .bold))
                Text(title)
                    .font(.system(size: 13, weight: .bold))
            }
            .foregroundStyle(url == nil ? palette.muted : palette.deep)
            .frame(maxWidth: .infinity)
            .frame(height: 70)
            .memberCard(palette, radius: 20)
            .opacity(url == nil ? 0.5 : 1)
        }
        .buttonStyle(MemberPressStyle())
        .disabled(url == nil)
        .accessibilityLabel(url == nil ? "\(title), not available" : title)
    }

    private func stats(_ person: MobileClientDetailResponse.Client) -> some View {
        let s = person.stats
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            StaffStatTile(label: "Classes booked", value: "\(s.totalBookings)", detail: person.lastBookingAt.flatMap(StaffFormat.parse).map { date in
                let day = MemberFormat.day(date)
                return "Latest \(Calendar.current.isDateInToday(date) || Calendar.current.isDateInTomorrow(date) ? day.lowercased() : day)"
            }, systemImage: "calendar", palette: palette)
            StaffStatTile(label: "Turned up", value: "\(s.completedBookings)", detail: s.noShowBookings > 0 ? "Didn't come \(s.noShowBookings)" : (s.completedBookings > 0 ? "Never missed one" : nil), systemImage: "checkmark.circle.fill", palette: palette)
            StaffStatTile(label: "Credits left", value: "\(person.credits)", detail: nil, systemImage: "ticket.fill", palette: palette)
            StaffStatTile(label: "Spent", value: StaffFormat.money(s.totalSpent, currency: currency), detail: s.cancelledBookings > 0 ? "Cancelled \(s.cancelledBookings)" : nil, systemImage: "banknote.fill", palette: palette)
        }
    }

    private func bookingRow(_ booking: MobileClientDetailResponse.RecentBooking) -> some View {
        let start = StaffFormat.parse(booking.classSession.startTime)
        return HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(booking.classSession.classType.name)
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(palette.ink)
                Text([start.map { "\(MemberFormat.day($0)) · \(StaffFormat.time($0))" }, booking.classSession.location.name].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)
            }
            Spacer()
            StaffChip(text: word(booking.status), foreground: color(booking.status), background: color(booking.status).opacity(0.12))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private func word(_ status: String) -> String {
        switch status {
        case "COMPLETED": return "Came"
        case "NO_SHOW": return "Didn't come"
        case "CANCELLED": return "Cancelled"
        case "CONFIRMED": return "Booked"
        case "PENDING": return "Waiting"
        default: return status.capitalized
        }
    }

    private func color(_ status: String) -> Color {
        switch status {
        case "COMPLETED": return palette.here
        case "NO_SHOW", "CANCELLED": return palette.danger
        default: return palette.deep
        }
    }

    private static func monthYear(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("MMMyyyy")
        return formatter.string(from: date)
    }
}
#endif
