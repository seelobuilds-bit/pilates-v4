#if canImport(SwiftUI)
import Foundation
import SwiftUI

/// Figures: takings and the numbers that matter, for today, the last 7 or the last 30 days.
struct StaffFiguresScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette

    @StateObject private var store: StaffFiguresStore
    @State private var days = 7
    /// Set when the owner picks their own start and end days.
    @State private var customRange: ClosedRange<Date>?
    @State private var showRangePicker = false
    @State private var pickStart = Calendar.current.date(byAdding: .day, value: -13, to: Calendar.current.startOfDay(for: Date())) ?? Date()
    @State private var pickEnd = Calendar.current.startOfDay(for: Date())
    private let ranges: [(days: Int, title: String)] = [(1, "Today"), (7, "7 days"), (30, "30 days")]

    init(role: AppRole, context: NativeAuthenticatedContext, theme: StudioTheme, palette: MemberPalette) {
        self.role = role
        self.context = context
        self.theme = theme
        self.palette = palette
        _store = StateObject(wrappedValue: StaffFiguresStore(baseURL: context.baseURL, token: context.token))
    }

    private var currency: String? { store.response?.studio.currency }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 2) {
                    StaffTitle(text: role == .owner ? "Figures" : "Your figures", palette: palette)
                    Text(rangeLine)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.muted)
                }
                .padding(.horizontal, 8)

                rangePicker

                if let message = store.errorMessage, store.response == nil {
                    StaffErrorCard(message: message, palette: palette) { await reload() }
                } else if store.response == nil {
                    RoundedRectangle(cornerRadius: 30, style: .continuous).fill(palette.soft).frame(height: 300)
                        .overlay(ProgressView().tint(palette.deep))
                } else {
                    hero
                    tiles
                    if let highlights = store.response?.highlights, !highlights.isEmpty {
                        topClasses(highlights)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 28)
            .opacity(store.isLoading && store.response != nil ? 0.6 : 1)
            .animation(.easeOut(duration: 0.2), value: store.isLoading)
        }
        .scrollIndicators(.hidden)
        .refreshable { await reload() }
        .background(palette.canvas.ignoresSafeArea())
        .staffHidesNavigationBar(role == .owner)
        .navigationTitle("")
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.response == nil { await store.load(days: days) } }
        .sheet(isPresented: $showRangePicker) { rangeSheet }
    }

    private func reload() async {
        if let customRange {
            await store.load(from: customRange.lowerBound, to: customRange.upperBound)
        } else {
            await store.load(days: days)
        }
    }

    private var rangeLine: String {
        if let customRange {
            let count = (Calendar.current.dateComponents([.day], from: customRange.lowerBound, to: customRange.upperBound).day ?? 0) + 1
            return "\(Self.shortDay(customRange.lowerBound)) – \(Self.shortDay(customRange.upperBound)), compared with the \(count) day\(count == 1 ? "" : "s") before"
        }
        switch days {
        case 1: return "So far today"
        case 7: return "The last 7 days, compared with the 7 before"
        default: return "The last 30 days, compared with the 30 before"
        }
    }

    private var rangePicker: some View {
        HStack(spacing: 6) {
            ForEach(ranges, id: \.days) { range in
                let on = customRange == nil && range.days == days
                Button {
                    guard !on else { return }
                    MemberHaptics.select()
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
                        days = range.days
                        customRange = nil
                    }
                    Task { await store.load(days: range.days) }
                } label: {
                    Text(range.title)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(on ? palette.onBrand : palette.ink)
                        .frame(maxWidth: .infinity)
                        .frame(height: 42)
                        .background(Capsule().fill(on ? palette.brand : Color.clear))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
            }
            Button {
                MemberHaptics.tap()
                if let customRange {
                    pickStart = customRange.lowerBound
                    pickEnd = customRange.upperBound
                }
                showRangePicker = true
            } label: {
                Image(systemName: "calendar")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(customRange != nil ? palette.onBrand : palette.ink)
                    .frame(width: 50, height: 42)
                    .background(Capsule().fill(customRange != nil ? palette.brand : Color.clear))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(customRange != nil ? "Your own dates, chosen. Change them" : "Pick your own dates")
            .accessibilityAddTraits(customRange != nil ? [.isButton, .isSelected] : .isButton)
        }
        .padding(4)
        .background(Capsule().fill(palette.card).shadow(color: .black.opacity(0.05), radius: 3, y: 1))
    }

    // MARK: Your own dates

    private var rangeSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("From")
                            .font(.system(size: 15, weight: .heavy))
                            .foregroundStyle(palette.ink)
                        DatePicker("From", selection: $pickStart, in: ...Date(), displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .labelsHidden()
                    }
                    .padding(16)
                    .memberCard(palette, radius: 22)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("To")
                            .font(.system(size: 15, weight: .heavy))
                            .foregroundStyle(palette.ink)
                        DatePicker("To", selection: $pickEnd, in: pickStart...max(pickStart, Date()), displayedComponents: .date)
                            .datePickerStyle(.compact)
                            .labelsHidden()
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .memberCard(palette, radius: 22)
                }
                .padding(16)
            }
            .background(palette.canvas.ignoresSafeArea())
            .tint(palette.deep)
            .navigationTitle("Pick your dates")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { showRangePicker = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Show") {
                        let start = Calendar.current.startOfDay(for: min(pickStart, pickEnd))
                        let end = Calendar.current.startOfDay(for: max(pickStart, pickEnd))
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) { customRange = start...end }
                        showRangePicker = false
                        Task { await store.load(from: start, to: end) }
                    }
                    .fontWeight(.heavy)
                }
            }
            .onChange(of: pickStart) { _, start in
                if pickEnd < start { pickEnd = start }
            }
        }
        .presentationDetents([.large])
    }

    private static func shortDay(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("dMMM")
        return formatter.string(from: date)
    }

    // MARK: Hero

    @ViewBuilder
    private var hero: some View {
        let headline = store.metric("revenue") ?? store.response?.metrics.first
        if let headline {
            let series = (store.response?.series ?? []).map { ($0.label, $0.metrics[headline.id] ?? 0) }
            VStack(alignment: .leading, spacing: 6) {
                Text(headline.id == "revenue" ? (role == .owner ? "Takings" : "Your takings") : headline.label)
                    .font(.system(size: 15, weight: .bold))
                    .opacity(0.9)
                Text(value(headline))
                    .font(.system(size: 46, weight: .heavy))
                    .tracking(-1.8)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .monospacedDigit()
                    .contentTransition(.numericText())
                changePill(headline.changePct, onBrand: true)
                if series.count > 1 {
                    StaffBarChart(points: series, foreground: palette.onBrand)
                        .frame(height: 130)
                        .padding(.top, 14)
                        .accessibilityLabel("Chart of \(headline.label.lowercased()) by day")
                }
            }
            .foregroundStyle(palette.onBrand)
            .padding(22)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                ZStack {
                    palette.brand
                    RadialGradient(colors: [palette.onBrand.opacity(0.16), .clear], center: .topTrailing, startRadius: 10, endRadius: 340)
                }
            )
            .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
            .shadow(color: palette.brand.opacity(0.28), radius: 20, y: 12)
        }
    }

    private func changePill(_ pct: Double, onBrand: Bool) -> some View {
        let up = pct > 0.05
        let down = pct < -0.05
        let text = up || down ? "\(StaffFormat.change(pct)) vs before" : "Same as before"
        return HStack(spacing: 4) {
            if up || down {
                Image(systemName: up ? "arrow.up.right" : "arrow.down.right")
                    .font(.system(size: 11, weight: .heavy))
            }
            Text(text)
                .font(.system(size: 13, weight: .heavy))
        }
        .foregroundStyle(onBrand ? palette.brand : (up ? palette.up : (down ? palette.danger : palette.muted)))
        .padding(.horizontal, 10)
        .frame(height: 28)
        .background(Capsule().fill(onBrand ? palette.onBrand : (up ? palette.hereSoft : (down ? palette.danger.opacity(0.1) : palette.line))))
    }

    // MARK: Tiles

    private var tiles: some View {
        let others = (store.response?.metrics ?? []).filter { $0.id != "revenue" }
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            ForEach(others) { metric in
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Image(systemName: symbol(metric.id))
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(palette.deep)
                            .frame(width: 30, height: 30)
                            .background(Circle().fill(palette.soft))
                        Spacer()
                        if metric.format == "percent" {
                            StaffFillRing(value: metric.value / 100, label: "", sublabel: nil, track: palette.soft, fill: palette.brand, text: palette.ink, size: 30, lineWidth: 5)
                        }
                    }
                    Text(value(metric))
                        .font(.system(size: 30, weight: .heavy))
                        .tracking(-1)
                        .foregroundStyle(palette.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .monospacedDigit()
                        .contentTransition(.numericText())
                    Text(label(metric))
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(palette.ink)
                    changePill(metric.changePct, onBrand: false)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .memberCard(palette, radius: 24)
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func topClasses(_ highlights: [MobileReportHighlight]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            StaffSectionTitle(text: "Top classes", palette: palette)
                .padding(.horizontal, 8)
                .padding(.top, 8)
            VStack(spacing: 0) {
                ForEach(Array(highlights.prefix(5).enumerated()), id: \.element.id) { index, highlight in
                    HStack(spacing: 14) {
                        Text("\(index + 1)")
                            .font(.system(size: 15, weight: .heavy))
                            .foregroundStyle(index == 0 ? palette.onBrand : palette.deep)
                            .frame(width: 34, height: 34)
                            .background(Circle().fill(index == 0 ? palette.brand : palette.soft))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(highlight.label)
                                .font(.system(size: 16, weight: .bold))
                                .foregroundStyle(palette.ink)
                            Text(highlight.value)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(palette.muted)
                        }
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    if index < min(highlights.count, 5) - 1 {
                        Divider().overlay(palette.line).padding(.leading, 64)
                    }
                }
            }
            .memberCard(palette, radius: 24)
        }
    }

    // MARK: Words and numbers

    private func value(_ metric: MobileReportMetric) -> String {
        switch metric.format {
        case "currency": return StaffFormat.money(metric.value, currency: currency)
        case "percent": return "\(Int(metric.value.rounded()))%"
        default: return Int(metric.value.rounded()).formatted()
        }
    }

    private func label(_ metric: MobileReportMetric) -> String {
        switch metric.id {
        case "bookings": return "Bookings"
        case "classes": return "Classes"
        case "fill-rate": return "How full"
        case "new-clients": return "New clients"
        case "students": return "People taught"
        case "completion-rate": return "Turned up"
        default: return metric.label
        }
    }

    private func symbol(_ id: String) -> String {
        switch id {
        case "bookings": return "ticket.fill"
        case "classes": return "calendar"
        case "fill-rate": return "chart.pie.fill"
        case "new-clients": return "person.badge.plus"
        case "students": return "person.2.fill"
        case "completion-rate": return "checkmark.circle.fill"
        default: return "chart.bar.fill"
        }
    }
}

/// Rounded bars, the latest one solid, with the first and last labels underneath.
struct StaffBarChart: View {
    let points: [(String, Double)]
    let foreground: Color
    @State private var grown = false

    var body: some View {
        let peak = max(points.map(\.1).max() ?? 0, 1)
        VStack(spacing: 6) {
            GeometryReader { geometry in
                HStack(alignment: .bottom, spacing: points.count > 12 ? 3 : 6) {
                    ForEach(Array(points.enumerated()), id: \.offset) { index, point in
                        let height = max(geometry.size.height * CGFloat(point.1 / peak), 4)
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(foreground.opacity(index == points.count - 1 ? 1 : 0.38))
                            .frame(height: grown ? height : 4)
                            .frame(maxWidth: .infinity)
                    }
                }
                .frame(maxHeight: .infinity, alignment: .bottom)
            }
            HStack {
                Text(points.first?.0 ?? "")
                Spacer()
                Text(points.last?.0 ?? "")
            }
            .font(.system(size: 12, weight: .bold))
            .foregroundStyle(foreground.opacity(0.8))
        }
        .onAppear { withAnimation(.spring(response: 0.8, dampingFraction: 0.8).delay(0.05)) { grown = true } }
    }
}
#endif
