#if canImport(SwiftUI)
import Foundation
import SwiftUI

/// Schedule: a strip of days and the classes on the one picked.
struct StaffScheduleScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let palette: MemberPalette
    let photos: [URL]

    @StateObject private var store: StaffDayStore
    @State private var day = Calendar.current.startOfDay(for: Date())
    @State private var openClass: StaffClass?
    @State private var showPicker = false
    /// Studios with several locations can look at one at a time. Nil = all of them.
    @State private var location: String?

    /// Three weeks either side of today, like the current day picker.
    private let days: [Date] = {
        let today = Calendar.current.startOfDay(for: Date())
        return (-21...42).compactMap { Calendar.current.date(byAdding: .day, value: $0, to: today) }
    }()

    init(role: AppRole, context: NativeAuthenticatedContext, theme: StudioTheme, palette: MemberPalette, photos: [URL]) {
        self.role = role
        self.context = context
        self.theme = theme
        self.palette = palette
        self.photos = photos
        _store = StateObject(wrappedValue: StaffDayStore(baseURL: context.baseURL, token: context.token))
    }

    private var isToday: Bool { Calendar.current.isDateInToday(day) }

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    StaffTitle(text: "Schedule", palette: palette)
                    Spacer()
                    if !isToday {
                        Button("Today") { pick(Calendar.current.startOfDay(for: Date())) }
                            .font(.system(size: 15, weight: .heavy))
                            .foregroundStyle(palette.onBrand)
                            .padding(.horizontal, 16)
                            .frame(height: 36)
                            .background(Capsule().fill(palette.brand))
                            .frame(minHeight: 44)
                            .transition(.scale.combined(with: .opacity))
                    }
                    Button {
                        showPicker = true
                    } label: {
                        Image(systemName: "calendar")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(palette.deep)
                            .frame(width: 44, height: 44)
                            .background(Circle().fill(palette.soft))
                    }
                    .accessibilityLabel("Pick a date")
                }
                Text(StaffFormat.monthTitle(day))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.muted)
            }
            .padding(.horizontal, 24)
            .padding(.top, 10)

            dayStrip
                .padding(.top, 14)

            if locations.count > 1 {
                locationChips
                    .padding(.top, 8)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if let all = store.classes, store.loadedDay == day {
                        let classes = activeLocation.map { picked in all.filter { $0.locationName == picked } } ?? all
                        Text(StaffDaySummary(classes).line)
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(palette.muted)
                            .padding(.horizontal, 8)
                            .padding(.bottom, 2)
                        if classes.isEmpty {
                            VStack(spacing: 10) {
                                Image(systemName: "moon.stars.fill")
                                    .font(.system(size: 30, weight: .bold))
                                    .foregroundStyle(palette.deep)
                                Text("No classes on this day")
                                    .font(.system(size: 18, weight: .heavy))
                                    .foregroundStyle(palette.ink)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 48)
                            .memberCard(palette, radius: 24)
                        }
                        ForEach(classes) { item in
                            StaffClassRow(item: item, palette: palette, showsTeacher: role == .owner) {
                                MemberHaptics.tap()
                                openClass = item
                            }
                        }
                    } else if let message = store.errorMessage {
                        StaffErrorCard(message: message, palette: palette) { await store.load(day: day) }
                    } else {
                        ForEach(0..<4, id: \.self) { _ in
                            RoundedRectangle(cornerRadius: 22, style: .continuous)
                                .fill(palette.soft)
                                .frame(height: 92)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 14)
                .padding(.bottom, 28)
                .opacity(store.isLoading && store.loadedDay != day ? 0.5 : 1)
            }
            .scrollIndicators(.hidden)
            .refreshable { await store.load(day: day) }
        }
        .background(palette.canvas.ignoresSafeArea())
        .staffHidesNavigationBar()
        .navigationDestination(item: $openClass) { item in
            StaffClassScreen(role: role, context: context, theme: theme, palette: palette, item: item, photo: item.photoURL ?? MemberFormat.photo(for: item.id, in: photos))
        }
        .sheet(isPresented: $showPicker) {
            NavigationStack {
                DatePicker("Day", selection: Binding(get: { day }, set: { pick(Calendar.current.startOfDay(for: $0)); showPicker = false }), displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .tint(palette.deep)
                    .padding()
                    .navigationTitle("Pick a day")
#if os(iOS)
                    .navigationBarTitleDisplayMode(.inline)
#endif
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Close") { showPicker = false } }
                    }
            }
            .presentationDetents([.medium, .large])
        }
        .task { if store.classes == nil { await store.load(day: day) } }
    }

    /// The picked studio, while the day shown has classes there.
    private var activeLocation: String? {
        location.flatMap { locations.contains($0) ? $0 : nil }
    }

    private var locations: [String] {
        Array(Set((store.classes ?? []).map(\.locationName).filter { !$0.isEmpty })).sorted()
    }

    private var locationChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip(title: "All studios", isOn: activeLocation == nil) { location = nil }
                ForEach(locations, id: \.self) { name in
                    chip(title: name, isOn: activeLocation == name) { location = name }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 4)
        }
        .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
    }

    private func chip(title: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button {
            MemberHaptics.select()
            withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) { action() }
        } label: {
            Text(title)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(isOn ? palette.canvas : palette.ink)
                .padding(.horizontal, 14)
                .frame(height: 36)
                .background(Capsule().fill(isOn ? palette.ink.opacity(0.88) : palette.card))
                .overlay(Capsule().strokeBorder(palette.line, lineWidth: isOn ? 0 : 1))
        }
        .buttonStyle(MemberPressStyle())
        .frame(minHeight: 44)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
    }

    private var dayStrip: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(days, id: \.self) { date in
                        let selected = Calendar.current.isDate(date, inSameDayAs: day)
                        let today = Calendar.current.isDateInToday(date)
                        Button {
                            pick(date)
                        } label: {
                            VStack(spacing: 2) {
                                Text(StaffFormat.weekdayShort(date))
                                    .font(.system(size: 12, weight: .bold))
                                Text(StaffFormat.dayNumber(date))
                                    .font(.system(size: 21, weight: .heavy))
                                    .monospacedDigit()
                                Circle()
                                    .fill(selected ? palette.onBrand : palette.brand)
                                    .frame(width: 5, height: 5)
                                    .opacity(today ? 1 : 0)
                            }
                            .foregroundStyle(selected ? palette.onBrand : palette.ink)
                            .frame(width: 52, height: 70)
                            .background(
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .fill(selected ? palette.brand : palette.card)
                                    .shadow(color: selected ? palette.brand.opacity(0.35) : .black.opacity(0.05), radius: selected ? 10 : 3, y: selected ? 6 : 1)
                            )
                        }
                        .buttonStyle(MemberPressStyle())
                        .id(date)
                        .accessibilityLabel(MemberFormat.longDay(date))
                        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 6)
            }
            .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
            .onAppear { proxy.scrollTo(day, anchor: .center) }
            .onChange(of: day) { _, next in
                withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { proxy.scrollTo(next, anchor: .center) }
            }
        }
    }

    private func pick(_ date: Date) {
        guard date != day else { return }
        MemberHaptics.select()
        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { day = date }
        Task { await store.load(day: date) }
    }
}
#endif
