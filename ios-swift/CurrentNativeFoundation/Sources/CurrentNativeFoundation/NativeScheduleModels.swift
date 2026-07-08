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
    public let locationName: String
    public let tone: NativeStatusTone
    public let actionLabel: String
    public let actionDescription: String?
    public let actionKind: NativeBookingActionKind?
    public let availableCredits: Int?
    public let futureMembershipCreditAvailable: Bool
    public let bookingOptions: [NativeClientBookingOption]

    public init(
        id: String,
        sessionId: String? = nil,
        title: String,
        scheduleLabel: String,
        teacherName: String,
        locationName: String,
        tone: NativeStatusTone,
        actionLabel: String,
        actionDescription: String? = nil,
        actionKind: NativeBookingActionKind? = nil,
        availableCredits: Int? = nil,
        futureMembershipCreditAvailable: Bool = false,
        bookingOptions: [NativeClientBookingOption] = []
    ) {
        self.id = id
        self.sessionId = sessionId
        self.title = title
        self.scheduleLabel = scheduleLabel
        self.teacherName = teacherName
        self.locationName = locationName
        self.tone = tone
        self.actionLabel = actionLabel
        self.actionDescription = actionDescription
        self.actionKind = actionKind
        self.availableCredits = availableCredits
        self.futureMembershipCreditAvailable = futureMembershipCreditAvailable
        self.bookingOptions = bookingOptions
    }
}

public enum NativeBookingActionKind: Equatable, Sendable {
    case book
    case cancel
    case managePlan
}

public struct NativeClientBookingOption: Equatable, Sendable, Identifiable {
    public let id: String
    public let mode: String
    public let offerId: String
    public let label: String
    public let description: String
    public let totalPrice: Double
    public let currency: String
    public let credits: Int
    public let packSize: Int?
    public let autoRenewAvailable: Bool
    public let billingInterval: String?
    public let intervalCount: Int?
    public let defaultSelected: Bool

    public init(
        id: String,
        mode: String,
        offerId: String,
        label: String,
        description: String,
        totalPrice: Double,
        currency: String,
        credits: Int,
        packSize: Int? = nil,
        autoRenewAvailable: Bool = false,
        billingInterval: String? = nil,
        intervalCount: Int? = nil,
        defaultSelected: Bool = false
    ) {
        self.id = id
        self.mode = mode
        self.offerId = offerId
        self.label = label
        self.description = description
        self.totalPrice = totalPrice
        self.currency = currency
        self.credits = credits
        self.packSize = packSize
        self.autoRenewAvailable = autoRenewAvailable
        self.billingInterval = billingInterval
        self.intervalCount = intervalCount
        self.defaultSelected = defaultSelected
    }
}

public struct NativeClientBookingSelection: Equatable, Sendable {
    public let bookingType: String?
    public let offerId: String?
    public let packSize: Int?
    public let autoRenew: Bool
    public let useCredit: Bool

    public init(
        bookingType: String? = nil,
        offerId: String? = nil,
        packSize: Int? = nil,
        autoRenew: Bool = false,
        useCredit: Bool = false
    ) {
        self.bookingType = bookingType
        self.offerId = offerId
        self.packSize = packSize
        self.autoRenew = autoRenew
        self.useCredit = useCredit
    }
}

public struct NativeStaffBookingRequest: Equatable, Sendable {
    public let mode: String
    public let clientId: String?
    public let clientName: String?
    public let clientEmail: String?
    public let clientPhone: String?
    public let guestName: String?
    public let amount: Double?
    public let currency: String?
    public let quantity: Int

    public init(
        mode: String,
        clientId: String? = nil,
        clientName: String? = nil,
        clientEmail: String? = nil,
        clientPhone: String? = nil,
        guestName: String? = nil,
        amount: Double? = nil,
        currency: String? = nil,
        quantity: Int = 1
    ) {
        self.mode = mode
        self.clientId = clientId
        self.clientName = clientName
        self.clientEmail = clientEmail
        self.clientPhone = clientPhone
        self.guestName = guestName
        self.amount = amount
        self.currency = currency
        self.quantity = quantity
    }
}

public struct NativeClientCreateRequest: Codable, Equatable, Sendable {
    public let firstName: String
    public let lastName: String
    public let email: String
    public let phone: String?
    public let credits: Int
    public let marketingEmailOptIn: Bool
    public let marketingSmsOptIn: Bool

    public init(
        firstName: String,
        lastName: String,
        email: String,
        phone: String? = nil,
        credits: Int = 0,
        marketingEmailOptIn: Bool = false,
        marketingSmsOptIn: Bool = false
    ) {
        self.firstName = firstName
        self.lastName = lastName
        self.email = email
        self.phone = phone
        self.credits = credits
        self.marketingEmailOptIn = marketingEmailOptIn
        self.marketingSmsOptIn = marketingSmsOptIn
    }
}

public enum NativeStatusTone: String, Equatable, Sendable {
    case active
    case warning
    case calm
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
    public let upcoming: [NativeBookingCard]
    public let bookNext: [NativeBookingCard]

    public init(creditSummary: String, upcoming: [NativeBookingCard], bookNext: [NativeBookingCard]) {
        self.creditSummary = creditSummary
        self.upcoming = upcoming
        self.bookNext = bookNext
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
            creditSummary: "8 class credits available",
            upcoming: [
                .init(id: "booking-1", title: "Athletic Core", scheduleLabel: "Tomorrow • 09:30", teacherName: "Mia Turner", locationName: "Central Studio", tone: .active, actionLabel: "Manage"),
                .init(id: "booking-2", title: "Mat Flow", scheduleLabel: "Thu • 18:00", teacherName: "Grace Jones", locationName: "Riverside", tone: .calm, actionLabel: "Reschedule"),
            ],
            bookNext: [
                .init(id: "available-1", title: "Reformer Beginner", scheduleLabel: "Today • 17:30", teacherName: "Poppy Brown", locationName: "Northside", tone: .warning, actionLabel: "Book"),
                .init(id: "available-2", title: "Jumpboard Conditioning", scheduleLabel: "Fri • 07:00", teacherName: "Noah Mitchell", locationName: "Central Studio", tone: .calm, actionLabel: "Book"),
                .init(id: "available-3", title: "Prenatal Pilates", scheduleLabel: "Sat • 10:00", teacherName: "Amelia Wilson", locationName: "Riverside", tone: .calm, actionLabel: "Book"),
            ]
        )
    }
}
