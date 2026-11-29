import Foundation

public struct NativeScheduleBlock: Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let startTimeLabel: String
    public let endTimeLabel: String
    public let locationName: String
    public let statusLabel: String
    public let statusTone: NativeStatusTone
    public let occupancyLabel: String

    public init(
        id: String,
        title: String,
        subtitle: String,
        startTimeLabel: String,
        endTimeLabel: String,
        locationName: String,
        statusLabel: String,
        statusTone: NativeStatusTone,
        occupancyLabel: String
    ) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.startTimeLabel = startTimeLabel
        self.endTimeLabel = endTimeLabel
        self.locationName = locationName
        self.statusLabel = statusLabel
        self.statusTone = statusTone
        self.occupancyLabel = occupancyLabel
    }
}

public struct NativeConversationPreview: Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let preview: String
    public let timestampLabel: String
    public let unreadCount: Int

    public init(id: String, title: String, preview: String, timestampLabel: String, unreadCount: Int) {
        self.id = id
        self.title = title
        self.preview = preview
        self.timestampLabel = timestampLabel
        self.unreadCount = unreadCount
    }
}

public struct NativeBookingCard: Equatable, Sendable, Identifiable {
    public let id: String
    public let sessionId: String?
    public let title: String
    public let scheduleLabel: String
    public let teacherName: String
    public let locationId: String?
    public let locationName: String
    public let tone: NativeStatusTone
    public let actionLabel: String
    public let bookingActionDescription: String?
    public let availableCredits: Int?
    public let useCredit: Bool
    public let futureMembershipPlanId: String?
    public let requireProviderCheckout: Bool
    public let bookingOptions: [MobileBookingOption]
    public let actionKind: NativeBookingActionKind?
    public let availabilityLabel: String?
    public let remainingSpots: Int?
    /// What the app says before cancelling this plan (plans only). Bookings use the shared booking wording.
    public let cancelConfirmationMessage: String?
    /// Raw class times and waitlist state for the new member look. Older screens use the labels above.
    public let startsAt: Date?
    public let endsAt: Date?
    public let isOnWaitlist: Bool
    /// The class's own photo (https only), when the studio has given the class one.
    public let photoURL: URL?

    public init(
        id: String,
        sessionId: String? = nil,
        title: String,
        scheduleLabel: String,
        teacherName: String,
        locationId: String? = nil,
        locationName: String,
        tone: NativeStatusTone,
        actionLabel: String,
        bookingActionDescription: String? = nil,
        availableCredits: Int? = nil,
        useCredit: Bool = false,
        futureMembershipPlanId: String? = nil,
        requireProviderCheckout: Bool = false,
        bookingOptions: [MobileBookingOption] = [],
        actionKind: NativeBookingActionKind? = nil,
        availabilityLabel: String? = nil,
        remainingSpots: Int? = nil,
        cancelConfirmationMessage: String? = nil,
        startsAt: Date? = nil,
        endsAt: Date? = nil,
        isOnWaitlist: Bool = false,
        photoURL: URL? = nil
    ) {
        self.id = id
        self.sessionId = sessionId
        self.title = title
        self.scheduleLabel = scheduleLabel
        self.teacherName = teacherName
        self.locationId = locationId
        self.locationName = locationName
        self.tone = tone
        self.actionLabel = actionLabel
        self.bookingActionDescription = bookingActionDescription
        self.availableCredits = availableCredits
        self.useCredit = useCredit
        self.futureMembershipPlanId = futureMembershipPlanId
        self.requireProviderCheckout = requireProviderCheckout
        self.bookingOptions = bookingOptions
        self.actionKind = actionKind
        self.availabilityLabel = availabilityLabel
        self.remainingSpots = remainingSpots
        self.cancelConfirmationMessage = cancelConfirmationMessage
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.isOnWaitlist = isOnWaitlist
        self.photoURL = photoURL
    }
}

/// The wording shown before a member cancels a booking or a plan. Kept the same as the Android app
/// (mobile/src/components/client-bookings.tsx and mobile/src/lib/client-plans.ts).
public enum NativeCancellationCopy {
    public static let bookingTitle = "Cancel booking?"
    public static let bookingMessage = "The studio’s cancellation window determines whether your credit is returned."
    public static let keepBooking = "Keep booking"
    public static let confirmBooking = "Cancel booking"

    public static let planTitle = "Cancel plan?"
    public static let keepPlan = "Keep plan"
    public static let confirmPlan = "Cancel plan"

    public static func planMessage(kind: String) -> String {
        switch kind.uppercased() {
        case "MEMBERSHIP", "WEEKLY":
            return "This keeps the current billing period active, then stops future membership charges."
        default:
            return "This stops future pack renewals. Any credits already on your account stay available."
        }
    }
}

public enum NativeBookingActionKind: Equatable, Sendable {
    case book
    case waitlist
    case cancel
}

public enum NativeStatusTone: String, Equatable, Sendable {
    case active
    case warning
    case calm
}

public struct NativeBookingOffer: Equatable, Sendable, Identifiable {
    public let id: String
    public let option: MobileBookingOption
    public let locationId: String
    public let locationName: String
    public let classTypeId: String
    public let classTypeName: String
    public let requiresProviderCheckout: Bool

    public init(
        id: String,
        option: MobileBookingOption,
        locationId: String,
        locationName: String,
        classTypeId: String,
        classTypeName: String,
        requiresProviderCheckout: Bool = false
    ) {
        self.id = id
        self.option = option
        self.locationId = locationId
        self.locationName = locationName
        self.classTypeId = classTypeId
        self.classTypeName = classTypeName
        self.requiresProviderCheckout = requiresProviderCheckout
    }
}

public struct NativeCreditBalance: Equatable, Sendable, Identifiable {
    public let locationId: String
    public let locationName: String
    public let credits: Int

    public var id: String { locationId }

    public init(locationId: String, locationName: String, credits: Int) {
        self.locationId = locationId
        self.locationName = locationName
        self.credits = credits
    }
}

public struct OwnerScheduleSnapshot: Equatable, Sendable {
    public let dayLabel: String
    public let nowSummary: String
    public let nextSummary: String
    public let quickActions: [ScreenActionItem]
    public let timeline: [NativeScheduleBlock]
    public let inboxHighlights: [NativeConversationPreview]

    public init(
        dayLabel: String,
        nowSummary: String,
        nextSummary: String,
        quickActions: [ScreenActionItem],
        timeline: [NativeScheduleBlock],
        inboxHighlights: [NativeConversationPreview]
    ) {
        self.dayLabel = dayLabel
        self.nowSummary = nowSummary
        self.nextSummary = nextSummary
        self.quickActions = quickActions
        self.timeline = timeline
        self.inboxHighlights = inboxHighlights
    }
}

public struct TeacherScheduleSnapshot: Equatable, Sendable {
    public let dayLabel: String
    public let teachingFocus: String
    public let timeline: [NativeScheduleBlock]
    public let prepActions: [ScreenActionItem]

    public init(
        dayLabel: String,
        teachingFocus: String,
        timeline: [NativeScheduleBlock],
        prepActions: [ScreenActionItem]
    ) {
        self.dayLabel = dayLabel
        self.teachingFocus = teachingFocus
        self.timeline = timeline
        self.prepActions = prepActions
    }
}

public struct ClientBookingsSnapshot: Equatable, Sendable {
    public let creditSummary: String
    public let totalCredits: Int
    public let locationScopedCredits: Bool
    public let creditBalances: [NativeCreditBalance]
    public let availableOffers: [NativeBookingOffer]
    public let upcoming: [NativeBookingCard]
    public let bookNext: [NativeBookingCard]
    public let bookingSettings: MobileBookingSettings?

    public init(
        creditSummary: String,
        totalCredits: Int = 0,
        locationScopedCredits: Bool = false,
        creditBalances: [NativeCreditBalance] = [],
        availableOffers: [NativeBookingOffer] = [],
        upcoming: [NativeBookingCard],
        bookNext: [NativeBookingCard],
        bookingSettings: MobileBookingSettings? = nil
    ) {
        self.creditSummary = creditSummary
        self.totalCredits = totalCredits
        self.locationScopedCredits = locationScopedCredits
        self.creditBalances = creditBalances
        self.availableOffers = availableOffers
        self.upcoming = upcoming
        self.bookNext = bookNext
        self.bookingSettings = bookingSettings
    }
}

public enum NativePreviewDataFactory {
    public static func ownerSchedule() -> OwnerScheduleSnapshot {
        OwnerScheduleSnapshot(
            dayLabel: "Tuesday, March 9",
            nowSummary: "2 classes live now",
            nextSummary: "Next up: Reformer Strength at 10:30",
            quickActions: [
                .init(title: "Add class", subtitle: "Create a session fast"),
                .init(title: "Open inbox", subtitle: "7 unread threads"),
                .init(title: "Review changes", subtitle: "2 substitutions pending"),
            ],
            timeline: [
                .init(id: "owner-1", title: "Reformer Strength", subtitle: "Grace Jones • 12 clients", startTimeLabel: "09:30", endTimeLabel: "10:15", locationName: "Main Studio", statusLabel: "Live now", statusTone: .active, occupancyLabel: "12/12"),
                .init(id: "owner-2", title: "Athletic Core", subtitle: "Mia Turner • waitlist active", startTimeLabel: "10:30", endTimeLabel: "11:20", locationName: "Northside", statusLabel: "Next", statusTone: .warning, occupancyLabel: "10/10"),
                .init(id: "owner-3", title: "Beginner Flow", subtitle: "Poppy Brown • new clients", startTimeLabel: "12:00", endTimeLabel: "12:45", locationName: "Riverside", statusLabel: "Today", statusTone: .calm, occupancyLabel: "7/12"),
            ],
            inboxHighlights: [
                .init(id: "owner-thread-1", title: "Ava Murphy", preview: "Can I switch into the 12:00 class?", timestampLabel: "5m", unreadCount: 2),
                .init(id: "owner-thread-2", title: "Team Chat", preview: "Need cover for Friday 18:00.", timestampLabel: "18m", unreadCount: 1),
            ]
        )
    }

    public static func teacherSchedule() -> TeacherScheduleSnapshot {
        TeacherScheduleSnapshot(
            dayLabel: "Today",
            teachingFocus: "You teach 4 classes today. First class starts in 22 minutes.",
            timeline: [
                .init(id: "teacher-1", title: "Athletic Core", subtitle: "12 clients booked", startTimeLabel: "09:30", endTimeLabel: "10:20", locationName: "Main Studio", statusLabel: "Up next", statusTone: .warning, occupancyLabel: "12/12"),
                .init(id: "teacher-2", title: "Reformer Restore", subtitle: "Health flags: 2", startTimeLabel: "11:00", endTimeLabel: "11:45", locationName: "Northside", statusLabel: "Later", statusTone: .calm, occupancyLabel: "8/10"),
                .init(id: "teacher-3", title: "Tower Balance", subtitle: "Waitlist: 3", startTimeLabel: "17:30", endTimeLabel: "18:20", locationName: "Main Studio", statusLabel: "Later", statusTone: .calm, occupancyLabel: "9/9"),
            ],
            prepActions: [
                .init(title: "Open class flow", subtitle: "Resume today’s sequence"),
                .init(title: "Review client notes", subtitle: "Health issues and teacher notes"),
                .init(title: "Request swap", subtitle: "Need cover for a session"),
            ]
        )
    }

    public static func clientBookings() -> ClientBookingsSnapshot {
        ClientBookingsSnapshot(
            creditSummary: "Credits are specific to each studio location.",
            totalCredits: 0,
            locationScopedCredits: true,
            creditBalances: [
                .init(locationId: "donegal", locationName: "Donegal Town", credits: 0),
                .init(locationId: "enniskillen", locationName: "Enniskillen", credits: 0),
            ],
            availableOffers: [
                .init(
                    id: "offer-membership",
                    option: .init(
                        id: "recurring:monthly-four",
                        bookingType: "recurring",
                        offerId: "monthly-four",
                        label: "Four Classes Monthly",
                        description: "Four studio classes every month",
                        price: 72,
                        currency: "EUR",
                        credits: 4,
                        recurring: true,
                        autoRenewAvailable: false,
                        isDefault: false,
                        customerSavedMethodAvailable: true
                    ),
                    locationId: "donegal",
                    locationName: "Donegal Town",
                    classTypeId: "reformer",
                    classTypeName: "Reformer"
                ),
                .init(
                    id: "offer-pack",
                    option: .init(
                        id: "pack:ten-class",
                        bookingType: "pack",
                        offerId: "ten-class",
                        label: "Ten Class Pack",
                        description: "Ten flexible class credits",
                        price: 150,
                        currency: "EUR",
                        credits: 10,
                        recurring: false,
                        autoRenewAvailable: true,
                        isDefault: false,
                        customerSavedMethodAvailable: true
                    ),
                    locationId: "donegal",
                    locationName: "Donegal Town",
                    classTypeId: "reformer",
                    classTypeName: "Reformer"
                ),
            ],
            upcoming: [
                .init(id: "booking-1", title: "Athletic Core", scheduleLabel: "Tomorrow • 09:30", teacherName: "Mia Turner", locationName: "Central Studio", tone: .active, actionLabel: "Manage"),
                .init(id: "booking-2", title: "Mat Flow", scheduleLabel: "Thu • 18:00", teacherName: "Grace Jones", locationName: "Riverside", tone: .calm, actionLabel: "Reschedule"),
            ],
            bookNext: [
                .init(
                    id: "available-1",
                    sessionId: "available-1",
                    title: "Reformer Beginner",
                    scheduleLabel: "Today • 17:30",
                    teacherName: "Poppy Brown",
                    locationId: "donegal",
                    locationName: "Donegal Town",
                    tone: .warning,
                    actionLabel: "Book class",
                    bookingActionDescription: "0 credits at this location. Pay for this class or choose a membership or class pack.",
                    availableCredits: 0,
                    bookingOptions: [
                        .init(
                            id: "single:single-class",
                            bookingType: "single",
                            offerId: "single-class",
                            label: "Single class",
                            description: "Book this class without buying a pack",
                            price: 20,
                            currency: "EUR",
                            credits: 1,
                            recurring: false,
                            autoRenewAvailable: false,
                            isDefault: true,
                            customerSavedMethodAvailable: true
                        ),
                        .init(
                            id: "recurring:monthly-four",
                            bookingType: "recurring",
                            offerId: "monthly-four",
                            label: "Four Classes Monthly",
                            description: "Four class credits every month",
                            price: 72,
                            currency: "EUR",
                            credits: 4,
                            recurring: true,
                            autoRenewAvailable: false,
                            isDefault: false,
                            customerSavedMethodAvailable: true
                        ),
                        .init(
                            id: "pack:ten-class",
                            bookingType: "pack",
                            offerId: "ten-class",
                            label: "Ten Class Pack",
                            description: "Ten flexible class credits",
                            price: 150,
                            currency: "EUR",
                            credits: 10,
                            recurring: false,
                            autoRenewAvailable: false,
                            isDefault: false,
                            customerSavedMethodAvailable: true
                        ),
                    ],
                    actionKind: .book
                ),
                .init(id: "available-2", title: "Community Mat", scheduleLabel: "Fri • 07:00", teacherName: "Noah Mitchell", locationId: "enniskillen", locationName: "Enniskillen", tone: .calm, actionLabel: "Book free", bookingActionDescription: "Free class — no credits or card payment needed."),
            ],
            bookingSettings: MobileBookingSettings(
                defaultPublicView: nil,
                publicViewToggleEnabled: nil,
                buyCreditsOnlyEnabled: true,
                giftVouchersEnabled: true
            )
        )
    }
}
