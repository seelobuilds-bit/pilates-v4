import Foundation

public struct MobileScheduleResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let from: String
    public let to: String
    public let mode: String?
    public let creditSnapshot: MobileClientCreditSnapshot?
    public let bookingSettings: MobileBookingSettings?
    public let bookingCatalog: [MobileBookingCatalogEntry]?
    public let items: [MobileScheduleItem]
}

public struct MobileBookingSettings: Decodable, Equatable, Sendable {
    public let defaultPublicView: String?
    public let publicViewToggleEnabled: Bool?
    public let buyCreditsOnlyEnabled: Bool?
    /// The studio sells gift vouchers (Bookings shows "Gift vouchers"). Missing from older servers.
    public var giftVouchersEnabled: Bool? = nil
    /// Newer servers: the gift can be bought in the app (the booking page's own purchase route).
    /// Missing = keep opening the booking page.
    public var inAppGiftVouchers: MobileInAppGiftVouchers? = nil
}

/// What the app needs to sell a gift voucher itself. The server re-checks every rule when paying.
public struct MobileInAppGiftVouchers: Decodable, Equatable, Sendable {
    public let inApp: Bool
    public let singleCredits: Bool
    public let classPacks: Bool
    public let personalMessage: Bool
    public var claimExpiresAfterDays: Int? = nil

    public init(inApp: Bool, singleCredits: Bool, classPacks: Bool, personalMessage: Bool, claimExpiresAfterDays: Int? = nil) {
        self.inApp = inApp
        self.singleCredits = singleCredits
        self.classPacks = classPacks
        self.personalMessage = personalMessage
        self.claimExpiresAfterDays = claimExpiresAfterDays
    }
}

/// What a credit purchase carries besides the pack itself, sent exactly as the booking page sends it:
/// a special offer's link token (the offer screen) or a discount code checked in the Shop.
/// Empty for every other purchase, which then sends the same body as before.
public struct MobileCreditPurchaseExtras: Equatable, Sendable {
    public var specialOfferToken: String?
    public var promotionCode: String?
    public var promotionAttemptId: String?

    public init(specialOfferToken: String? = nil, promotionCode: String? = nil, promotionAttemptId: String? = nil) {
        self.specialOfferToken = specialOfferToken
        self.promotionCode = promotionCode
        self.promotionAttemptId = promotionAttemptId
    }

    public var isEmpty: Bool { specialOfferToken == nil && promotionCode == nil && promotionAttemptId == nil }
}

/// Who a gift voucher is for, sent exactly as the booking page sends it.
public struct MobileGiftRecipient: Encodable, Equatable, Sendable {
    public let firstName: String
    public let lastName: String
    public let email: String
    public let message: String

    public init(firstName: String, lastName: String, email: String, message: String) {
        self.firstName = firstName
        self.lastName = lastName
        self.email = email
        self.message = message
    }
}

public struct MobileWaitlistStatus: Decodable, Sendable {
    public let id: String
    public let status: String
    public let position: Int
}

public struct MobileWaitlistMutationResponse: Decodable, Sendable {
    public let success: Bool?
}

public struct MobileClientCreditSnapshot: Decodable, Sendable {
    public let status: String
    public let totalUsableCredits: Int
    public let locationScoped: Bool
    public let locations: [MobileClientCreditLocation]
    public let calculatedAt: String
}

public struct MobileClientCreditLocation: Decodable, Sendable, Identifiable {
    public let locationId: String
    public let locationName: String
    public let usableCredits: Int

    public var id: String { locationId }
}

public struct MobileScheduleItem: Decodable, Sendable, Identifiable {
    public let id: String
    public let bookingId: String?
    public let bookingStatus: String?
    public let availableCredits: Int?
    public let futureMembershipCreditAvailable: Bool?
    public let futureMembershipPlanId: String?
    public let canBook: Bool?
    public let canCheckoutOnWeb: Bool?
    public let canCheckoutInApp: Bool?
    public let bookingActionLabel: String?
    public let bookingActionDescription: String?
    public let bookingOptions: [MobileBookingOption]?
    public let remainingSpots: Int?
    public let availabilityLabel: String?
    public let canJoinWaitlist: Bool?
    public let waitlist: MobileWaitlistStatus?
    public let seatNumber: Int?
    public let seatCount: Int?
    public let startTime: String
    public let endTime: String
    public let capacity: Int
    public let bookedCount: Int
    public let classType: MobileScheduleClassType
    public let teacher: MobileScheduleTeacher
    public let location: MobileScheduleLocation
    /// Staff only, while the studio's new team look is on: people checked in and people waiting.
    public var checkedInCount: Int? = nil
    public var waitlistCount: Int? = nil
}

public struct MobileBookingOption: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    public let bookingType: String
    public let offerId: String
    public let label: String
    public let description: String
    public let price: Double
    public let currency: String
    public let credits: Int
    public let recurring: Bool
    public let autoRenewAvailable: Bool
    public let isDefault: Bool
    public let customerSavedMethodAvailable: Bool?
    public let totalPriceByQuantity: [String: Double]?

    public init(
        id: String,
        bookingType: String,
        offerId: String,
        label: String,
        description: String,
        price: Double,
        currency: String,
        credits: Int,
        recurring: Bool,
        autoRenewAvailable: Bool,
        isDefault: Bool,
        customerSavedMethodAvailable: Bool? = nil,
        totalPriceByQuantity: [String: Double]? = nil
    ) {
        self.id = id
        self.bookingType = bookingType
        self.offerId = offerId
        self.label = label
        self.description = description
        self.price = price
        self.currency = currency
        self.credits = credits
        self.recurring = recurring
        self.autoRenewAvailable = autoRenewAvailable
        self.isDefault = isDefault
        self.customerSavedMethodAvailable = customerSavedMethodAvailable
        self.totalPriceByQuantity = totalPriceByQuantity
    }
}

public struct MobileBookingCatalogEntry: Decodable, Sendable, Identifiable {
    public let id: String
    public let bookingOption: MobileBookingOption
    public let location: MobileScheduleLocation
    public let classType: MobileScheduleClassType
    public let requiresProviderCheckout: Bool?
}

public struct MobileScheduleClassType: Decodable, Sendable {
    public let id: String
    public let name: String
    public let price: Double
    /// The class's own photo, sent to members when the studio's branding switch is on. Missing otherwise.
    public var imageUrl: String? = nil
}

public struct MobileScheduleTeacher: Decodable, Sendable {
    public let id: String
    public let firstName: String
    public let lastName: String
}

public struct MobileScheduleLocation: Decodable, Sendable {
    public let id: String
    public let name: String
}

public struct MobileScheduleDetailResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let session: MobileScheduleDetailSession
    public let clientBooking: MobileScheduleDetailClientBooking?
    public let availableCredits: Int?
    public let futureMembershipCreditAvailable: Bool?
    public let futureMembershipPlanId: String?
    public let canBook: Bool?
    public let canCheckoutOnWeb: Bool?
    public let canCheckoutInApp: Bool?
    public let bookingActionLabel: String?
    public let bookingActionDescription: String?
    public let recentBookings: [MobileScheduleDetailRecentBooking]?
    /// Staff only: may take clients out of this class or move them (owner, or a teacher when the studio allows it).
    public let canChangeBookings: Bool?
}

public struct MobileScheduleDetailSession: Decodable, Sendable {
    public let id: String
    public let startTime: String
    public let endTime: String
    public let capacity: Int
    public let bookedCount: Int
    public let remainingSpots: Int
    public let waitlistCount: Int
    public let notes: String?
    public let classType: MobileScheduleDetailClassType
    public let teacher: MobileScheduleDetailTeacher
    public let location: MobileScheduleDetailLocation
    public let bookingSummary: MobileScheduleDetailBookingSummary
}

public struct MobileScheduleDetailClassType: Decodable, Sendable {
    public let id: String
    public let name: String
    public let description: String?
    public let duration: Int
    public let price: Double
}

public struct MobileScheduleDetailTeacher: Decodable, Sendable {
    public let id: String
    public let firstName: String
    public let lastName: String
    public let email: String
}

public struct MobileScheduleDetailLocation: Decodable, Sendable {
    public let id: String
    public let name: String
    public let address: String
    public let city: String
    public let state: String
    public let zipCode: String
}

public struct MobileScheduleDetailBookingSummary: Decodable, Sendable {
    public let pending: Int
    public let confirmed: Int
    public let completed: Int
    public let cancelled: Int
    public let noShow: Int
}

public struct MobileScheduleDetailClientBooking: Decodable, Sendable {
    public let id: String
    public let status: String
    public let paidAmount: Double?
    public let createdAt: String
    public let cancelledAt: String?
}

public struct MobileScheduleDetailRecentBooking: Decodable, Sendable, Identifiable {
    public let id: String
    public let status: String
    public let paidAmount: Double?
    public let createdAt: String
    public let cancelledAt: String?
    public let client: MobileScheduleDetailRecentBookingClient
}

public struct MobileScheduleDetailRecentBookingClient: Decodable, Sendable {
    public let id: String?
    public let firstName: String
    public let lastName: String
    public let email: String
    /// Teachers see it for everyone booked into their own class. Older servers leave it out.
    public let phone: String?
}

public struct MobileAttendanceMutationResponse: Decodable, Sendable {
    public let bookingId: String
    public let status: String
}

public struct MobileStaffCancelBookingResponse: Decodable, Sendable {
    public let success: Bool
    public let bookingId: String
    public let restoredCredit: Bool
    public let message: String?
}

public struct MobileStaffMoveTarget: Decodable, Sendable, Identifiable, Hashable {
    public let id: String
    public let startTime: String
    public let endTime: String
    public let className: String
    public let teacherName: String
    public let locationName: String
    public let spotsLeft: Int
}

public struct MobileStaffMoveTargetsResponse: Decodable, Sendable {
    public let blocker: String?
    public let targets: [MobileStaffMoveTarget]
}

public struct MobileStaffMoveBookingResponse: Decodable, Sendable {
    public let success: Bool
    public let fromBookingId: String
    public let toBookingId: String
    public let message: String?
}

public struct MobileReportsResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let periodDays: Int
    public let generatedAt: String
    public let range: MobileReportRange
    public let metrics: [MobileReportMetric]
    public let highlights: [MobileReportHighlight]
    /// The same figures split by day or week, oldest first (for charts). Older servers leave it out.
    public var series: [MobileReportSeriesPoint]? = nil
}

public struct MobileReportSeriesPoint: Decodable, Sendable {
    public let label: String
    public let metrics: [String: Double]
}

public struct MobileReportRange: Decodable, Sendable {
    public let start: String
    public let end: String
}

public struct MobileReportMetric: Decodable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let value: Double
    public let previousValue: Double
    public let changePct: Double
    public let format: String
}

public struct MobileReportHighlight: Decodable, Sendable, Identifiable {
    public let label: String
    public let value: String

    public var id: String { "\(label)-\(value)" }
}

public struct MobileInboxResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let conversations: [MobileConversationSummary]?
    public let messages: [MobileInboxMessage]?
}

public struct MobileInboxThreadResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let client: MobileInboxClient
    public let messages: [MobileInboxMessage]
}

public struct MobileInboxSendResponse: Decodable, Sendable {
    public let success: Bool
    public let messageId: String?
}

public struct MobileBookingMutationResponse: Decodable, Sendable {
    public let success: Bool
    public let bookingId: String?
    public let status: String?
    public let requiresCheckout: Bool?
    public let checkoutUrl: String?
    public let requiresWebCheckout: Bool?
    public let requiresProviderCheckout: Bool?
    public let checkout: MobileProviderCheckoutEnvelope?
    public let sessionId: String?
    public let requiresPaymentSheet: Bool?
    public let paymentSheet: MobileBookingPaymentSheet?
    public let message: String?
    public let chargedCardOnFile: Bool?
    public let paymentId: String?
}

public struct MobileBookingPaymentSheet: Decodable, Sendable, Identifiable {
    public let paymentIntentClientSecret: String
    public let paymentIntentId: String
    public let paymentId: String
    public let customerId: String?
    public let customerEphemeralKeySecret: String?
    public let customerSessionClientSecret: String?
    public let publishableKey: String
    public let merchantDisplayName: String
    public let connectedAccountId: String
    public let amount: Int
    public let currency: String
    public let returnUrl: String?
    public let checkoutId: String?

    public var id: String { paymentIntentId }

    public init(
        paymentIntentClientSecret: String,
        paymentIntentId: String,
        paymentId: String,
        customerId: String?,
        customerEphemeralKeySecret: String? = nil,
        customerSessionClientSecret: String? = nil,
        publishableKey: String,
        merchantDisplayName: String,
        connectedAccountId: String,
        amount: Int,
        currency: String,
        returnUrl: String? = nil,
        checkoutId: String? = nil
    ) {
        self.paymentIntentClientSecret = paymentIntentClientSecret
        self.paymentIntentId = paymentIntentId
        self.paymentId = paymentId
        self.customerId = customerId
        self.customerEphemeralKeySecret = customerEphemeralKeySecret
        self.customerSessionClientSecret = customerSessionClientSecret
        self.publishableKey = publishableKey
        self.merchantDisplayName = merchantDisplayName
        self.connectedAccountId = connectedAccountId
        self.amount = amount
        self.currency = currency
        self.returnUrl = returnUrl
        self.checkoutId = checkoutId
    }
}

public struct MobileCreditPurchaseResponse: Decodable, Sendable {
    public let checkout: MobileProviderCheckoutEnvelope?
    public let paymentId: String?
    public let clientSecret: String?
    public let paymentIntentId: String?
    public let customerId: String?
    public let customerEphemeralKeySecret: String?
    public let publishableKey: String?
    public let merchantDisplayName: String?
    public let connectedAccountId: String?
    public let amount: Int?
    public let currency: String?
    public let bookingType: String?
    public let offerId: String?
    public let creditsPurchased: Int?
    public let autoRenew: Bool?
    public let locationName: String?
    public let classTypeName: String?

    public func legacyPaymentSheet(returnUrl: String?) throws -> MobileBookingPaymentSheet? {
        guard checkout == nil else { return nil }
        guard
            let clientSecret, !clientSecret.isEmpty,
            let paymentIntentId, !paymentIntentId.isEmpty,
            let paymentId, !paymentId.isEmpty,
            let publishableKey, !publishableKey.isEmpty,
            let amount,
            let currency, !currency.isEmpty
        else {
            throw MobileCheckoutValidationError.unsupportedPresentation
        }
        return MobileBookingPaymentSheet(
            paymentIntentClientSecret: clientSecret,
            paymentIntentId: paymentIntentId,
            paymentId: paymentId,
            customerId: customerId,
            customerEphemeralKeySecret: customerEphemeralKeySecret,
            publishableKey: publishableKey,
            merchantDisplayName: merchantDisplayName ?? "CURRENT",
            connectedAccountId: connectedAccountId ?? "",
            amount: amount,
            currency: currency,
            returnUrl: returnUrl
        )
    }
}

public struct MobileCreditPurchaseCompletion: Decodable, Sendable {
    public let success: Bool
    public let creditsPurchased: Int?
    public let locationName: String?
    public let offerLabel: String?
    public let balanceAfter: Int?
    /// "giftPurchase" for a gift voucher.
    public var kind: String? = nil
    public var recipientEmail: String? = nil
    /// False when the payment went through but the gift email still needs sending by the studio.
    public var delivered: Bool? = nil
}

public struct MobileClientPlanCancelMutationResponse: Decodable, Sendable {
    public let success: Bool
    public let alreadyCancelled: Bool?
    public let message: String?
    public let accessUntil: String?
}

public struct MobileAccountDeletionResponse: Decodable, Sendable {
    public let success: Bool
    public let deletedAt: String
    public let retainedRecords: String
}

public struct MobileInboxClient: Decodable, Sendable {
    public let id: String
    public let firstName: String
    public let lastName: String
    public let email: String
    public let phone: String?
}

public struct MobileConversationSummary: Decodable, Sendable, Identifiable {
    public let clientId: String
    public let clientName: String
    public let clientEmail: String
    public let clientPhone: String?
    public let messageCount: Int
    public let unreadCount: Int
    public let lastMessage: MobileInboxMessageSummary?

    public var id: String { clientId }
}

public struct MobileInboxMessageSummary: Decodable, Sendable {
    public let id: String
    public let direction: String
    public let channel: String
    public let body: String
    public let createdAt: String
}

/// "New message": customers the signed-in owner or instructor may message.
public struct MobileInboxClientSearchResponse: Decodable, Sendable {
    public let clients: [MobileInboxClientSearchResult]
}

public struct MobileInboxClientSearchResult: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let firstName: String
    public let lastName: String
    public let name: String
    public let email: String
}

public struct MobileInboxMessage: Decodable, Sendable, Identifiable {
    public let id: String
    public let channel: String
    public let direction: String
    public let subject: String?
    public let body: String
    public let fromName: String?
    public let toName: String?
    public let createdAt: String
}

public struct MobileTimeOffRequest: Decodable, Sendable, Identifiable {
    public let id: String
    public let teacherId: String
    public let teacherName: String
    public let teacherEmail: String
    public let type: String
    public let status: String
    public let startDate: String
    public let endDate: String
    public let isHalfDayStart: Bool
    public let isHalfDayEnd: Bool
    public let durationDays: Double
    public let reasonText: String
    public let adminNotes: String?
    public let createdAt: String
    public let approvedAt: String?
}

public struct MobileTeacherTimeOffBalance: Decodable, Sendable {
    public let year: Int
    public let annualLeaveEntitledDays: Double
    public let annualLeaveUsedDays: Double
    public let annualLeaveRemainingDays: Double
    public let sickPaidEntitledDays: Double
    public let sickPaidUsedDays: Double
    public let sickPaidRemainingDays: Double
}

public struct MobileTeacherTimeOffPolicy: Decodable, Sendable {
    public let defaultAnnualLeaveWeeks: Double
    public let defaultPaidSickDaysPerYear: Int
    public let workingDaysPerWeekDefault: Int
}

public struct MobileTeacherTimeOffResponse: Decodable, Sendable {
    public struct Teacher: Decodable, Sendable {
        public let id: String
        public let firstName: String
        public let lastName: String
        public let email: String
        public let engagementType: String
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let teacher: Teacher
    public let isPaidLeaveTracked: Bool
    public let policy: MobileTeacherTimeOffPolicy?
    public let balance: MobileTeacherTimeOffBalance
    public let requests: [MobileTimeOffRequest]
}

public struct MobileOwnerTimeOffSummary: Decodable, Sendable {
    public let pendingRequests: Int
    public let approvedUpcoming: Int
    public let employeesCount: Int
    public let contractorsCount: Int
}

public struct MobileOwnerTimeOffResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let summary: MobileOwnerTimeOffSummary
    public let pendingRequests: [MobileTimeOffRequest]
    public let upcomingApproved: [MobileTimeOffRequest]
}

public struct MobileTimeOffMutationResponse: Decodable, Sendable {
    public let status: String?
}

public struct MobileSocialResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let stats: MobileSocialStats
    public let homework: MobileSocialHomework
    public let training: MobileSocialTraining
    public let trending: [MobileSocialTrendingItem]
}

public struct MobileSocialStats: Decodable, Sendable {
    public let totalAccounts: Int
    public let activeFlows: Int
    public let unreadMessages: Int
    public let unreadConversations: Int
    public let totalTrackingClicks: Int
    public let totalTrackingConversions: Int
    public let totalTrackingRevenue: Double
}

public struct MobileSocialHomework: Decodable, Sendable {
    public let active: MobileSocialHomeworkActive?
    public let totals: MobileSocialHomeworkTotals
}

public struct MobileSocialHomeworkActive: Decodable, Sendable {
    public let id: String
    public let status: String
    public let isCompleted: Bool
    public let startedAt: String
    public let completedAt: String?
    public let progress: [String: Double]
    public let trackingCode: String?
    public let fullTrackingUrl: String?
    public let homework: MobileSocialHomeworkDetail
}

public struct MobileSocialHomeworkDetail: Decodable, Sendable {
    public let id: String
    public let title: String
    public let points: Int
    public let moduleTitle: String
    public let categoryName: String
}

public struct MobileSocialHomeworkTotals: Decodable, Sendable {
    public let submissions: Int
    public let active: Int
    public let completed: Int
}

public struct MobileSocialTraining: Decodable, Sendable {
    public let totalModules: Int
    public let completedModules: Int
    public let averageWatchedPercent: Int
}

public struct MobileSocialTrendingItem: Decodable, Sendable, Identifiable {
    public let id: String
    public let platform: String
    public let creatorUsername: String
    public let category: String?
    public let contentStyle: String?
    public let viewCount: Int
    public let engagementRate: Double
    public let postUrl: String
}

public struct MobileClassFlowsResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let stats: MobileClassFlowStats
    public let categories: [MobileClassFlowCategory]
    public let featured: [MobileClassFlowContent]
}

public struct MobileClassFlowDetailResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let content: MobileClassFlowDetailContent
    public let progress: MobileClassFlowProgress?
    public let relatedContent: [MobileClassFlowContent]
    public let recentRequests: [MobileClassFlowTrainingRequest]
    public let stats: MobileClassFlowDetailStats
    public let permissions: MobileClassFlowPermissions
}

public struct MobileClassFlowStats: Decodable, Sendable {
    public let categories: Int
    public let totalContent: Int
    public let featuredContent: Int
    public let completedContent: Int
    public let pendingTrainingRequests: Int
}

public struct MobileClassFlowCategory: Decodable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let description: String?
    public let icon: String?
    public let color: String?
    public let contentCount: Int
    public let contents: [MobileClassFlowContent]
}

public struct MobileClassFlowContent: Decodable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let description: String?
    public let type: String
    public let difficulty: String
    public let duration: Int?
    public let thumbnailUrl: String?
    public let isFeatured: Bool
    public let tags: [String]
    public let progress: MobileClassFlowProgress?
}

public struct MobileClassFlowDetailContent: Decodable, Sendable {
    public let id: String
    public let title: String
    public let description: String?
    public let type: String
    public let difficulty: String
    public let duration: Int?
    public let videoUrl: String?
    public let pdfUrl: String?
    public let thumbnailUrl: String?
    public let articlePreview: String?
    public let isFeatured: Bool
    public let tags: [String]
    public let createdAt: String
    public let updatedAt: String
    public let category: MobileClassFlowDetailCategory
    public let resourceAvailability: MobileClassFlowResourceAvailability
}

public struct MobileClassFlowDetailCategory: Decodable, Sendable {
    public let id: String
    public let name: String
    public let description: String?
    public let icon: String?
    public let color: String?
}

public struct MobileClassFlowResourceAvailability: Decodable, Sendable {
    public let video: Bool
    public let pdf: Bool
    public let article: Bool
}

public struct MobileClassFlowProgress: Decodable, Sendable {
    public let isCompleted: Bool
    public let progressPercent: Int
    public let lastViewedAt: String?
    public let completedAt: String?
    public let notes: String?
}

public struct MobileClassFlowTrainingRequest: Decodable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let status: String
    public let createdAt: String
    public let preferredDate1: String?
    public let scheduledDate: String?
}

public struct MobileClassFlowDetailStats: Decodable, Sendable {
    public let categoryContentCount: Int
    public let relatedContentCount: Int
    public let requestCount: Int
}

public struct MobileClassFlowPermissions: Decodable, Sendable {
    public let canUpdateProgress: Bool
}

public struct MobileClientPlansResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let creditSnapshot: MobileClientCreditSnapshot?
    public let plans: [MobileClientPlan]
}

public struct MobilePaymentMethodsResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let methods: [MobilePaymentMethod]
}

public struct MobilePaymentMethod: Decodable, Sendable, Identifiable {
    public let id: String
    public let type: String
    public let brand: String?
    public let last4: String?
    public let expiryMonth: Int?
    public let expiryYear: Int?
    public let isDefault: Bool
    public let provider: String
}

public struct MobileClientVaultResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let stats: MobileClientVaultStats
    public let courses: [MobileClientVaultCourse]
}

public struct MobileClientVaultStats: Decodable, Sendable {
    public let totalCourses: Int
    public let inProgressCourses: Int
    public let completedCourses: Int
}

public struct MobileClientVaultCourse: Decodable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let subtitle: String?
    public let slug: String
    public let category: String?
    public let thumbnailUrl: String?
    public let updatedAt: String
    public let moduleCount: Int
    public let progressPercent: Int
}

public struct MobileClientVaultCourseDetailResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let course: MobileClientVaultCourseDetail
    public let stats: MobileClientVaultCourseStats
    public let continueLesson: MobileClientVaultContinueLesson?
    public let modules: [MobileClientVaultModule]
}

public struct MobileClientVaultCourseDetail: Decodable, Sendable {
    public let id: String
    public let title: String
    public let slug: String
    public let subtitle: String?
    public let description: String?
    public let thumbnailUrl: String?
    public let promoVideoUrl: String?
    public let audience: String
    public let category: String?
    public let difficulty: String?
    public let updatedAt: String
}

public struct MobileClientVaultCourseStats: Decodable, Sendable {
    public let totalModules: Int
    public let totalLessons: Int
    public let completedLessons: Int
    public let progressPercent: Int
    public let lastAccessedAt: String?
}

public struct MobileClientVaultContinueLesson: Decodable, Sendable {
    public let moduleId: String
    public let moduleTitle: String
    public let lessonId: String
    public let lessonTitle: String
    public let contentType: String
}

public struct MobileClientVaultModule: Decodable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let description: String?
    public let order: Int
    public let lessonCount: Int
    public let lessons: [MobileClientVaultLesson]
}

public struct MobileClientVaultLesson: Decodable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let description: String?
    public let order: Int
    public let contentType: String
    public let isPreview: Bool
    public let videoDuration: Int?
    public let hasTextContent: Bool
    public let hasPdf: Bool
    public let hasVideo: Bool
    public let pdfUrl: String?
    public let videoUrl: String?
    public let isCompleted: Bool
    public let lastPosition: Int
    public let resources: [MobileClientVaultLessonResource]
}

public struct MobileClientVaultLessonResource: Decodable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let type: String
    public let url: String
}

public struct MobileVaultProgressMutationResponse: Decodable, Sendable {
    public let success: Bool
    public let progressPercent: Int?
    public let lessonsCompleted: Int?
    public let isCompleted: Bool?
}

public struct MobileClientPlan: Decodable, Sendable, Identifiable {
    public let id: String
    public let kind: String
    public let status: String
    public let title: String
    public let description: String?
    public let autoRenew: Bool
    public let creditsPerRenewal: Int?
    public let creditsPerInterval: Int?
    public let creditsUsedInInterval: Int?
    public let remainingCredits: Int?
    public let currentIntervalBonusCredits: Int?
    public let currentIntervalCreditAllowance: Int?
    public let pricePerCycle: Double?
    public let currency: String?
    public let billingInterval: String?
    public let billingIntervalCount: Int?
    public let currentIntervalStart: String?
    public let currentIntervalEnd: String?
    public let nextChargeAt: String?
    public let failedBillingAt: String?
    public let billingFailureMessage: String?
    public let classTypeName: String?
    public let teacherName: String?
    public let locationName: String?
    public let cancelledAt: String?
    public let updatedAt: String
}

public struct MobileClientsResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let clients: [MobileClientSummary]
}

public struct MobileClientSummary: Decodable, Sendable, Identifiable {
    public let id: String
    public let firstName: String
    public let lastName: String
    public let email: String
    public let phone: String?
    public let isActive: Bool
    public let totalBookings: Int
    public let lastBookingAt: String?
    public let createdAt: String
}

public struct MobileTeachersResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let status: String
    public let teachers: [MobileTeacherSummary]
}

public struct MobileTeacherSummary: Decodable, Sendable, Identifiable {
    public struct PayRate: Decodable, Sendable {
        public let type: String
        public let rate: Double
        public let currency: String
    }

    public let id: String
    public let firstName: String
    public let lastName: String
    public let email: String
    public let bio: String?
    public let specialties: [String]
    public let isActive: Bool
    public let createdAt: String
    public let upcomingSessions: Int
    public let totalSessions: Int
    public let payRate: PayRate?
}

public struct MobileClassTypesResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let status: String
    public let classTypes: [MobileClassTypeSummary]
}

public struct MobileClassTypeSummary: Decodable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let description: String?
    public let duration: Int
    public let capacity: Int
    public let price: Double
    public let isActive: Bool
    public let createdAt: String
    public let upcomingSessions: Int
    public let totalSessions: Int
}

public struct MobileLocationsResponse: Decodable, Sendable {
    public let role: AppRole
    public let studio: StudioSessionStudio
    public let status: String
    public let locations: [MobileLocationSummary]
}

public struct MobileLocationSummary: Decodable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let address: String
    public let city: String
    public let state: String
    public let zipCode: String
    public let phone: String?
    public let isActive: Bool
    public let createdAt: String
    public let upcomingSessions: Int
    public let totalSessions: Int
}

public struct MobileInvoicesResponse: Decodable, Sendable {
    public struct Stats: Decodable, Sendable {
        public let total: Int
        public let pending: Int
        public let paid: Int
        public let totalPending: Double
        public let totalPaid: Double
    }

    public struct Invoice: Decodable, Sendable, Identifiable {
        public struct Teacher: Decodable, Sendable {
            public let id: String
            public let firstName: String
            public let lastName: String
            public let email: String
        }

        public let id: String
        public let invoiceNumber: String
        public let status: String
        public let periodStart: String
        public let periodEnd: String
        public let subtotal: Double
        public let tax: Double
        public let total: Double
        public let paidAmount: Double?
        public let currency: String
        public let sentAt: String?
        public let paidAt: String?
        public let createdAt: String
        public let teacher: Teacher?
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let status: String
    public let stats: Stats
    public let invoices: [Invoice]
}

public struct MobileVaultCatalogResponse: Decodable, Sendable {
    public struct Stats: Decodable, Sendable {
        public let totalCourses: Int
        public let publishedCourses: Int
        public let featuredCourses: Int
        public let totalEnrollments: Int
    }

    public struct Course: Decodable, Sendable, Identifiable {
        public let id: String
        public let title: String
        public let slug: String
        public let subtitle: String?
        public let description: String?
        public let thumbnailUrl: String?
        public let audience: String
        public let category: String?
        public let difficulty: String?
        public let pricingType: String
        public let price: Double?
        public let currency: String?
        public let isPublished: Bool
        public let isFeatured: Bool
        public let includeInSubscription: Bool
        public let enrollmentCount: Int
        public let averageRating: Double?
        public let moduleCount: Int
        public let reviewCount: Int
        public let createdAt: String
        public let creatorName: String?
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let filters: MobileVaultFilters
    public let categories: [String]
    public let courses: [Course]
    public let stats: Stats
}

public struct MobileVaultFilters: Decodable, Sendable {
    public let search: String
    public let audience: String
    public let status: String
}

public struct MobileMarketingResponse: Decodable, Sendable {
    public struct Stats: Decodable, Sendable {
        public let campaignsTotal: Int
        public let campaignsScheduled: Int
        public let campaignsSent: Int
        public let automationsTotal: Int
        public let automationsActive: Int
        public let automationsDraft: Int
    }

    public struct Campaign: Decodable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let channel: String
        public let status: String
        public let scheduledAt: String?
        public let sentAt: String?
        public let totalRecipients: Int
        public let sentCount: Int
        public let deliveredCount: Int
        public let openedCount: Int
        public let clickedCount: Int
        public let failedCount: Int
        public let createdAt: String
    }

    public struct Automation: Decodable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let trigger: String
        public let channel: String
        public let status: String
        public let totalSent: Int
        public let totalDelivered: Int
        public let totalOpened: Int
        public let totalClicked: Int
        public let stepCount: Int
        public let updatedAt: String
    }

    public struct Filters: Decodable, Sendable {
        public let search: String
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let filters: Filters
    public let stats: Stats
    public let campaigns: [Campaign]
    public let automations: [Automation]
}

public struct MobileLeaderboardPeriodSummary: Decodable, Sendable {
    public let id: String
    public let name: String
    public let startDate: String
    public let endDate: String
    public let totalEntries: Int
}

public struct MobileLeaderboardSummaryResponse: Decodable, Sendable {
    public struct Leaderboard: Decodable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let description: String?
        public let category: String
        public let participantType: String
        public let timeframe: String
        public let metricName: String
        public let metricUnit: String?
        public let color: String?
        public let icon: String?
        public let isFeatured: Bool
        public let currentPeriod: MobileLeaderboardPeriodSummary?
    }

    public struct MyRank: Decodable, Sendable {
        public let rank: Int
        public let score: Double
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let participantType: String
    public let leaderboards: [Leaderboard]
    public let myRanks: [String: MyRank?]
}

public struct MobileStoreOverviewResponse: Decodable, Sendable {
    public struct Filters: Decodable, Sendable {
        public let search: String
        public let status: String
    }

    public struct Stats: Decodable, Sendable {
        public let totalProducts: Int
        public let activeProducts: Int
        public let pendingOrders: Int
        public let totalRevenue: Double
    }

    public struct Store: Decodable, Sendable {
        public struct Product: Decodable, Sendable, Identifiable {
            public struct Catalog: Decodable, Sendable {
                public let id: String
                public let name: String
                public let category: String
                public let images: [String]
                public let suggestedRetail: Double
                public let inStock: Bool
            }

            public let id: String
            public let price: Double
            public let compareAtPrice: Double?
            public let isActive: Bool
            public let hasCustomLogo: Bool
            public let customTitle: String?
            public let displayOrder: Int
            public let product: Catalog
        }

        public struct Order: Decodable, Sendable, Identifiable {
            public let id: String
            public let orderNumber: String
            public let status: String
            public let paymentStatus: String
            public let total: Double
            public let customerName: String
            public let createdAt: String
        }

        public let isEnabled: Bool
        public let storeName: String
        public let storeDescription: String?
        public let accentColor: String?
        public let products: [Product]
        public let orders: [Order]
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let subdomain: String
    public let filters: Filters
    public let store: Store
    public let stats: Stats
}

public struct MobileClientDetailResponse: Decodable, Sendable {
    public struct Client: Decodable, Sendable {
        public struct Stats: Decodable, Sendable {
            public let totalBookings: Int
            public let completedBookings: Int
            public let cancelledBookings: Int
            public let noShowBookings: Int
            public let totalSpent: Double
        }

        public let id: String
        public let firstName: String
        public let lastName: String
        public let email: String
        public let phone: String?
        public let credits: Int
        public let isActive: Bool
        public let createdAt: String
        public let lastBookingAt: String?
        public let stats: Stats
    }

    public struct RecentBooking: Decodable, Sendable, Identifiable {
        public struct ClassSession: Decodable, Sendable {
            public struct ClassType: Decodable, Sendable {
                public let id: String
                public let name: String
            }

            public struct Teacher: Decodable, Sendable {
                public let id: String
                public let firstName: String
                public let lastName: String
            }

            public struct Location: Decodable, Sendable {
                public let id: String
                public let name: String
            }

            public let startTime: String
            public let endTime: String
            public let classType: ClassType
            public let teacher: Teacher
            public let location: Location
        }

        public let id: String
        public let status: String
        public let createdAt: String
        public let paidAmount: Double
        public let classSession: ClassSession
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let client: Client
    public let recentBookings: [RecentBooking]
}

public struct MobileTeacherDetailResponse: Decodable, Sendable {
    public struct Teacher: Decodable, Sendable {
        public struct PayRate: Decodable, Sendable {
            public let type: String
            public let rate: Double
            public let currency: String
        }

        public let id: String
        public let firstName: String
        public let lastName: String
        public let email: String
        public let bio: String?
        public let specialties: [String]
        public let isActive: Bool
        public let createdAt: String
        public let payRate: PayRate?
    }

    public struct Stats: Decodable, Sendable {
        public let totalSessions: Int
        public let upcomingSessions: Int
        public let totalBookings: Int
        public let completedBookings: Int
        public let fillRate: Double
        public let completionRate: Double
        public let totalRevenue: Double
        public let averageRevenuePerSession: Double
    }

    public struct TopClassType: Decodable, Sendable, Identifiable {
        public var id: String { classType }
        public let classType: String
        public let count: Int
    }

    public struct RecentSession: Decodable, Sendable, Identifiable {
        public struct ClassType: Decodable, Sendable {
            public let id: String
            public let name: String
        }

        public struct Location: Decodable, Sendable {
            public let id: String
            public let name: String
        }

        public let id: String
        public let startTime: String
        public let endTime: String
        public let capacity: Int
        public let bookedCount: Int
        public let classType: ClassType
        public let location: Location
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let teacher: Teacher
    public let stats: Stats
    public let topClassTypes: [TopClassType]
    public let recentSessions: [RecentSession]
}

public struct MobileClassTypeDetailResponse: Decodable, Sendable {
    public struct ClassType: Decodable, Sendable {
        public let id: String
        public let name: String
        public let description: String?
        public let duration: Int
        public let capacity: Int
        public let price: Double
        public let isActive: Bool
        public let createdAt: String
    }

    public struct Stats: Decodable, Sendable {
        public let totalSessions: Int
        public let upcomingSessions: Int
        public let totalBookings: Int
        public let completedBookings: Int
        public let fillRate: Double
        public let completionRate: Double
        public let totalRevenue: Double
        public let averageRevenuePerSession: Double
    }

    public struct TopLocation: Decodable, Sendable, Identifiable {
        public var id: String { location }
        public let location: String
        public let count: Int
    }

    public struct RecentSession: Decodable, Sendable, Identifiable {
        public struct Teacher: Decodable, Sendable {
            public let id: String
            public let firstName: String
            public let lastName: String
        }

        public struct Location: Decodable, Sendable {
            public let id: String
            public let name: String
        }

        public let id: String
        public let startTime: String
        public let endTime: String
        public let capacity: Int
        public let bookedCount: Int
        public let teacher: Teacher
        public let location: Location
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let classType: ClassType
    public let stats: Stats
    public let topLocations: [TopLocation]
    public let recentSessions: [RecentSession]
}

public struct MobileLocationDetailResponse: Decodable, Sendable {
    public struct Location: Decodable, Sendable {
        public let id: String
        public let name: String
        public let address: String?
        public let city: String?
        public let state: String?
        public let zipCode: String?
        public let phone: String?
        public let isActive: Bool
        public let createdAt: String
    }

    public struct Stats: Decodable, Sendable {
        public let totalSessions: Int
        public let upcomingSessions: Int
        public let totalBookings: Int
        public let completedBookings: Int
        public let fillRate: Double
        public let completionRate: Double
        public let totalRevenue: Double
        public let averageRevenuePerSession: Double
    }

    public struct TopClassType: Decodable, Sendable, Identifiable {
        public var id: String { classType }
        public let classType: String
        public let count: Int
    }

    public struct RecentSession: Decodable, Sendable, Identifiable {
        public struct ClassType: Decodable, Sendable {
            public let id: String
            public let name: String
        }

        public struct Teacher: Decodable, Sendable {
            public let id: String
            public let firstName: String
            public let lastName: String
        }

        public let id: String
        public let startTime: String
        public let endTime: String
        public let capacity: Int
        public let bookedCount: Int
        public let classType: ClassType
        public let teacher: Teacher
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let location: Location
    public let stats: Stats
    public let topClassTypes: [TopClassType]
    public let recentSessions: [RecentSession]
}

public struct MobileInvoiceDetailResponse: Decodable, Sendable {
    public struct Invoice: Decodable, Sendable {
        public struct Teacher: Decodable, Sendable {
            public let id: String
            public let firstName: String
            public let lastName: String
            public let email: String
        }

        public struct LineItem: Decodable, Sendable, Identifiable {
            public var id: String { (description ?? "line-item") + "-\(amount ?? 0)" }
            public let description: String?
            public let classId: String?
            public let quantity: Double?
            public let rate: Double?
            public let amount: Double?
        }

        public let id: String
        public let invoiceNumber: String
        public let status: String
        public let periodStart: String
        public let periodEnd: String
        public let subtotal: Double
        public let tax: Double
        public let taxRate: Double
        public let total: Double
        public let paidAmount: Double?
        public let paymentMethod: String?
        public let paymentReference: String?
        public let currency: String
        public let notes: String?
        public let sentAt: String?
        public let paidAt: String?
        public let createdAt: String
        public let updatedAt: String
        public let teacher: Teacher
        public let lineItems: [LineItem]
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let invoice: Invoice
}

public struct MobileStoreProductDetailResponse: Decodable, Sendable {
    public struct Product: Decodable, Sendable {
        public struct Catalog: Decodable, Sendable {
            public let id: String
            public let name: String
            public let slug: String
            public let description: String?
            public let shortDescription: String?
            public let category: String
            public let images: [String]
            public let suggestedRetail: Double
            public let baseCost: Double
            public let inStock: Bool
            public let leadTimeDays: Int?
            public let materials: String?
            public let careInstructions: String?
        }

        public struct VariantRow: Decodable, Sendable, Identifiable {
            public struct Variant: Decodable, Sendable {
                public let id: String
                public let name: String
                public let sku: String
                public let size: String?
                public let color: String?
                public let inStock: Bool
            }

            public let id: String
            public let price: Double
            public let isActive: Bool
            public let variant: Variant
        }

        public let id: String
        public let price: Double
        public let compareAtPrice: Double?
        public let isActive: Bool
        public let hasCustomLogo: Bool
        public let logoUrl: String?
        public let logoPlacement: String?
        public let customTitle: String?
        public let customDescription: String?
        public let displayOrder: Int
        public let createdAt: String
        public let updatedAt: String
        public let catalog: Catalog
        public let variants: [VariantRow]
    }

    public struct Stats: Decodable, Sendable {
        public let unitsSold: Int
        public let grossSales: Double
        public let pendingFulfillmentUnits: Int
    }

    public struct RecentOrder: Decodable, Sendable, Identifiable {
        public struct Order: Decodable, Sendable {
            public let id: String
            public let orderNumber: String
            public let status: String
            public let paymentStatus: String
            public let customerName: String
            public let customerEmail: String
            public let createdAt: String
            public let shippedAt: String?
            public let deliveredAt: String?
        }

        public let id: String
        public let quantity: Int
        public let unitPrice: Double
        public let totalPrice: Double
        public let fulfilledQuantity: Int
        public let variantName: String?
        public let order: Order
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let product: Product
    public let stats: Stats
    public let recentOrders: [RecentOrder]
}

public struct MobileVaultCourseDetailResponse: Decodable, Sendable {
    public struct Course: Decodable, Sendable {
        public struct Creator: Decodable, Sendable {
            public let id: String
            public let firstName: String
            public let lastName: String
            public let email: String
        }

        public let id: String
        public let title: String
        public let slug: String
        public let subtitle: String?
        public let description: String?
        public let thumbnailUrl: String?
        public let promoVideoUrl: String?
        public let audience: String
        public let category: String?
        public let tags: [String]
        public let difficulty: String?
        public let pricingType: String
        public let price: Double?
        public let currency: String?
        public let subscriptionInterval: String?
        public let subscriptionPrice: Double?
        public let accessType: String
        public let accessDays: Int?
        public let dripIntervalDays: Int?
        public let hasLiveEvents: Bool
        public let hasCertificate: Bool
        public let includeInSubscription: Bool
        public let isPublished: Bool
        public let isFeatured: Bool
        public let enrollmentCount: Int
        public let reviewCount: Int
        public let averageRating: Double?
        public let createdAt: String
        public let updatedAt: String
        public let publishedAt: String?
        public let creator: Creator?
    }

    public struct Stats: Decodable, Sendable {
        public let totalEnrollments: Int
        public let activeEnrollments: Int
        public let completedEnrollments: Int
        public let completionRate: Double
        public let averageProgress: Double
        public let totalModules: Int
        public let publishedModules: Int
        public let totalLessons: Int
        public let publishedLessons: Int
    }

    public struct RecentEnrollment: Decodable, Sendable, Identifiable {
        public struct Participant: Decodable, Sendable {
            public let type: String
            public let firstName: String
            public let lastName: String
            public let email: String
        }

        public let id: String
        public let status: String
        public let enrolledAt: String
        public let expiresAt: String?
        public let completedAt: String?
        public let progressPercent: Double?
        public let lessonsCompleted: Int?
        public let lastAccessedAt: String?
        public let paidAmount: Double?
        public let participant: Participant
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let course: Course
    public let stats: Stats
    public let recentEnrollments: [RecentEnrollment]
}

public struct MobileMarketingCampaignDetailResponse: Decodable, Sendable {
    public struct Campaign: Decodable, Sendable {
        public struct SegmentRef: Decodable, Sendable {
            public let id: String
            public let name: String
        }

        public struct LocationRef: Decodable, Sendable {
            public let id: String
            public let name: String
        }

        public struct TemplateRef: Decodable, Sendable {
            public let id: String
            public let name: String
            public let type: String
        }

        public let id: String
        public let name: String
        public let channel: String
        public let status: String
        public let subject: String?
        public let body: String?
        public let htmlBody: String?
        public let scheduledAt: String?
        public let sentAt: String?
        public let targetAll: Bool
        public let totalRecipients: Int
        public let sentCount: Int
        public let deliveredCount: Int
        public let openedCount: Int
        public let clickedCount: Int
        public let failedCount: Int
        public let createdAt: String
        public let updatedAt: String
        public let segment: SegmentRef?
        public let location: LocationRef?
        public let template: TemplateRef?
    }

    public struct Stats: Decodable, Sendable {
        public let deliveryRate: Double
        public let openRate: Double
        public let clickRate: Double
        public let failureRate: Double
    }

    public struct RecentMessage: Decodable, Sendable, Identifiable {
        public let id: String
        public let channel: String
        public let direction: String
        public let status: String
        public let toAddress: String
        public let toName: String?
        public let sentAt: String?
        public let deliveredAt: String?
        public let openedAt: String?
        public let clickedAt: String?
        public let failedReason: String?
        public let createdAt: String
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let campaign: Campaign
    public let stats: Stats
    public let recentMessages: [RecentMessage]
}

public struct MobileMarketingAutomationDetailResponse: Decodable, Sendable {
    public struct Automation: Decodable, Sendable {
        public struct LocationRef: Decodable, Sendable {
            public let id: String
            public let name: String
        }

        public struct TemplateRef: Decodable, Sendable {
            public let id: String
            public let name: String
            public let type: String
        }

        public let id: String
        public let name: String
        public let trigger: String
        public let channel: String
        public let status: String
        public let subject: String?
        public let body: String?
        public let htmlBody: String?
        public let stopOnBooking: Bool
        public let triggerDelay: Int?
        public let triggerDays: Int?
        public let reminderHours: Int?
        public let totalSent: Int
        public let totalDelivered: Int
        public let totalOpened: Int
        public let totalClicked: Int
        public let createdAt: String
        public let updatedAt: String
        public let location: LocationRef?
        public let template: TemplateRef?
    }

    public struct Stats: Decodable, Sendable {
        public let deliveryRate: Double
        public let openRate: Double
        public let clickRate: Double
        public let failureRate: Double
    }

    public struct Step: Decodable, Sendable, Identifiable {
        public let id: String
        public let stepId: String
        public let stepOrder: Int
        public let channel: String
        public let subject: String?
        public let body: String?
        public let htmlBody: String?
        public let delayMinutes: Int
        public let createdAt: String
        public let updatedAt: String
    }

    public struct RecentMessage: Decodable, Sendable, Identifiable {
        public let id: String
        public let channel: String
        public let direction: String
        public let status: String
        public let toAddress: String
        public let toName: String?
        public let sentAt: String?
        public let deliveredAt: String?
        public let openedAt: String?
        public let clickedAt: String?
        public let failedReason: String?
        public let createdAt: String
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let automation: Automation
    public let stats: Stats
    public let steps: [Step]
    public let recentMessages: [RecentMessage]
}

public struct MobileLeaderboardDetailResponse: Decodable, Sendable {
    public struct Prize: Decodable, Sendable, Identifiable {
        public let id: String
        public let position: Int
        public let name: String
        public let description: String?
        public let prizeType: String
        public let prizeValue: Double?
        public let prizeCurrency: String?
        public let imageUrl: String?
        public let sponsorName: String?
    }

    public struct Leaderboard: Decodable, Sendable {
        public let id: String
        public let name: String
        public let slug: String
        public let description: String?
        public let category: String
        public let participantType: String
        public let timeframe: String
        public let metricName: String
        public let metricUnit: String?
        public let higherIsBetter: Bool
        public let minimumEntries: Int
        public let icon: String?
        public let color: String?
        public let isFeatured: Bool
        public let lastCalculated: String?
        public let prizes: [Prize]
    }

    public struct EntryParticipant: Decodable, Sendable {
        public let id: String
        public let name: String
        public let avatarUrl: String?
        public let subtitle: String?
    }

    public struct Entry: Decodable, Sendable, Identifiable {
        public let id: String
        public let score: Double
        public let rank: Int?
        public let previousRank: Int?
        public let lastUpdated: String
        public let participant: EntryParticipant?
    }

    public struct Period: Decodable, Sendable {
        public let id: String
        public let name: String
        public let status: String
        public let startDate: String
        public let endDate: String
        public let totalEntries: Int
        public let entries: [Entry]
    }

    public struct Stats: Decodable, Sendable {
        public let trackedPeriods: Int
        public let activeTopScore: Double?
        public let activeAverageScore: Double?
        public let myRank: Int?
        public let myScore: Double?
    }

    public let role: AppRole
    public let studio: StudioSessionStudio
    public let leaderboard: Leaderboard
    public let activePeriod: Period?
    public let myEntry: Entry?
    public let recentPeriods: [Period]
    public let stats: Stats
}

public protocol NativeFeatureClientProtocol: Sendable {
    func fetchSchedule(baseURL: URL, bearerToken: String, from: Date?, to: Date?, mode: String?) async throws -> MobileScheduleResponse
    func fetchScheduleDetail(baseURL: URL, bearerToken: String, sessionId: String) async throws -> MobileScheduleDetailResponse
    func updateAttendance(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String, status: String) async throws -> MobileAttendanceMutationResponse
    func staffCancelBooking(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String) async throws -> MobileStaffCancelBookingResponse
    func fetchStaffMoveTargets(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String) async throws -> MobileStaffMoveTargetsResponse
    func staffMoveBooking(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String, toClassSessionId: String) async throws -> MobileStaffMoveBookingResponse
    func fetchReports(baseURL: URL, bearerToken: String, days: Int) async throws -> MobileReportsResponse
    /// Figures for the owner's own dates (both included). A requirement, not only a default, so the
    /// real client's version is the one called through this protocol.
    func fetchReports(baseURL: URL, bearerToken: String, startDate: String, endDate: String) async throws -> MobileReportsResponse
    func fetchInbox(baseURL: URL, bearerToken: String) async throws -> MobileInboxResponse
    func fetchInboxThread(baseURL: URL, bearerToken: String, clientId: String?) async throws -> MobileInboxThreadResponse
    func sendInboxMessage(baseURL: URL, bearerToken: String, clientId: String?, channel: String, message: String, subject: String?) async throws -> MobileInboxSendResponse
    func searchInboxClients(baseURL: URL, bearerToken: String, search: String) async throws -> MobileInboxClientSearchResponse
    func fetchTeacherTimeOff(baseURL: URL, bearerToken: String) async throws -> MobileTeacherTimeOffResponse
    func fetchOwnerTimeOff(baseURL: URL, bearerToken: String) async throws -> MobileOwnerTimeOffResponse
    func createTeacherTimeOffRequest(
        baseURL: URL,
        bearerToken: String,
        type: String,
        startDate: String,
        endDate: String,
        isHalfDayStart: Bool,
        isHalfDayEnd: Bool,
        reasonText: String
    ) async throws -> MobileTimeOffMutationResponse
    func updateTimeOffRequest(
        baseURL: URL,
        bearerToken: String,
        requestId: String,
        action: String,
        adminNotes: String?
    ) async throws -> MobileTimeOffMutationResponse
    func bookClass(
        baseURL: URL,
        bearerToken: String,
        classSessionId: String,
        useCredit: Bool,
        futureMembershipPlanId: String?,
        paymentAttemptId: String,
        requireProviderCheckout: Bool,
        bookingType: String?,
        offerId: String?,
        packSize: Int?,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        nativeReturnUrl: String?
    ) async throws -> MobileBookingMutationResponse
    func bookSeats(baseURL: URL, bearerToken: String, classSessionId: String, quantity: Int, useCredit: Bool, futureMembershipPlanId: String?, paymentAttemptId: String, option: MobileBookingOption?, autoRenew: Bool, savePaymentMethod: Bool, recurringConsentAccepted: Bool) async throws -> MobileBookingMutationResponse
    func joinWaitlist(baseURL: URL, bearerToken: String, classSessionId: String) async throws -> MobileWaitlistMutationResponse
    func confirmProviderCheckout(baseURL: URL, bearerToken: String, checkoutId: String) async throws -> MobileProviderCheckoutCompletion
    func confirmPaymentSheetBooking(baseURL: URL, bearerToken: String, paymentIntentId: String, paymentId: String) async throws -> MobileBookingMutationResponse
    func purchaseCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        nativeReturnUrl: String?
    ) async throws -> MobileCreditPurchaseResponse
    func confirmCreditPurchase(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        checkoutId: String?,
        paymentIntentId: String?,
        paymentId: String?
    ) async throws -> MobileCreditPurchaseCompletion
    /// The same purchase as `purchaseCredits`, with a special offer's token or a discount code.
    func purchaseCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        nativeReturnUrl: String?,
        extras: MobileCreditPurchaseExtras
    ) async throws -> MobileCreditPurchaseResponse
    /// A gift voucher: the same purchase route as `purchaseCredits`, with `purchaseFor: "gift"`.
    func purchaseGiftCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        recipient: MobileGiftRecipient,
        nativeReturnUrl: String?
    ) async throws -> MobileCreditPurchaseResponse
    func cancelBooking(baseURL: URL, bearerToken: String, bookingId: String) async throws -> MobileBookingMutationResponse
    func fetchClientPlans(baseURL: URL, bearerToken: String) async throws -> MobileClientPlansResponse
    func fetchPaymentMethods(baseURL: URL, bearerToken: String) async throws -> MobilePaymentMethodsResponse
    func cancelClientPlan(baseURL: URL, bearerToken: String, planId: String) async throws -> MobileClientPlanCancelMutationResponse
    func deleteAccount(baseURL: URL, bearerToken: String) async throws -> MobileAccountDeletionResponse
    func fetchClientVault(baseURL: URL, bearerToken: String) async throws -> MobileClientVaultResponse
    func fetchClientVaultCourseDetail(baseURL: URL, bearerToken: String, courseId: String) async throws -> MobileClientVaultCourseDetailResponse
    func completeClientVaultLesson(baseURL: URL, bearerToken: String, courseId: String, lessonId: String) async throws -> MobileVaultProgressMutationResponse
    func fetchSocial(baseURL: URL, bearerToken: String) async throws -> MobileSocialResponse
    func fetchClassFlows(baseURL: URL, bearerToken: String) async throws -> MobileClassFlowsResponse
    func fetchClassFlowDetail(baseURL: URL, bearerToken: String, contentId: String) async throws -> MobileClassFlowDetailResponse
    func fetchClients(baseURL: URL, bearerToken: String, search: String?) async throws -> MobileClientsResponse
    func fetchClientDetail(baseURL: URL, bearerToken: String, clientId: String) async throws -> MobileClientDetailResponse
    func fetchTeachers(baseURL: URL, bearerToken: String) async throws -> MobileTeachersResponse
    func fetchTeacherDetail(baseURL: URL, bearerToken: String, teacherId: String) async throws -> MobileTeacherDetailResponse
    func fetchClassTypes(baseURL: URL, bearerToken: String) async throws -> MobileClassTypesResponse
    func fetchClassTypeDetail(baseURL: URL, bearerToken: String, classTypeId: String) async throws -> MobileClassTypeDetailResponse
    func fetchLocations(baseURL: URL, bearerToken: String) async throws -> MobileLocationsResponse
    func fetchLocationDetail(baseURL: URL, bearerToken: String, locationId: String) async throws -> MobileLocationDetailResponse
    func fetchInvoices(baseURL: URL, bearerToken: String) async throws -> MobileInvoicesResponse
    func fetchInvoiceDetail(baseURL: URL, bearerToken: String, invoiceId: String) async throws -> MobileInvoiceDetailResponse
    func fetchVaultCatalog(baseURL: URL, bearerToken: String) async throws -> MobileVaultCatalogResponse
    func fetchVaultCourseDetail(baseURL: URL, bearerToken: String, courseId: String) async throws -> MobileVaultCourseDetailResponse
    func fetchMarketing(baseURL: URL, bearerToken: String) async throws -> MobileMarketingResponse
    func fetchLeaderboards(baseURL: URL, bearerToken: String, type: String?) async throws -> MobileLeaderboardSummaryResponse
    func fetchStore(baseURL: URL, bearerToken: String) async throws -> MobileStoreOverviewResponse
    func fetchStoreProductDetail(baseURL: URL, bearerToken: String, studioProductId: String) async throws -> MobileStoreProductDetailResponse
    func fetchMarketingCampaignDetail(baseURL: URL, bearerToken: String, campaignId: String) async throws -> MobileMarketingCampaignDetailResponse
    func fetchMarketingAutomationDetail(baseURL: URL, bearerToken: String, automationId: String) async throws -> MobileMarketingAutomationDetailResponse
    func fetchLeaderboardDetail(baseURL: URL, bearerToken: String, leaderboardId: String) async throws -> MobileLeaderboardDetailResponse
}

public extension NativeFeatureClientProtocol {
    /// Clients without offer or discount support make plain purchases only.
    func purchaseCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        nativeReturnUrl: String?,
        extras: MobileCreditPurchaseExtras
    ) async throws -> MobileCreditPurchaseResponse {
        guard extras.isEmpty else { throw URLError(.unsupportedURL) }
        return try await purchaseCredits(
            baseURL: baseURL,
            bearerToken: bearerToken,
            studioSubdomain: studioSubdomain,
            locationId: locationId,
            classTypeId: classTypeId,
            option: option,
            purchaseAttemptId: purchaseAttemptId,
            autoRenew: autoRenew,
            savePaymentMethod: savePaymentMethod,
            recurringConsentAccepted: recurringConsentAccepted,
            nativeReturnUrl: nativeReturnUrl
        )
    }

    /// Figures for any pair of days (YYYY-MM-DD, end on or after start), compared with the same number of days before.
    func fetchReports(baseURL: URL, bearerToken: String, startDate: String, endDate: String) async throws -> MobileReportsResponse {
        throw NativeBootstrapClientError.message("Picking your own dates is not available in this client.")
    }

    func searchInboxClients(baseURL: URL, bearerToken: String, search: String) async throws -> MobileInboxClientSearchResponse {
        throw NativeBootstrapClientError.message("Client search is not available in this client.")
    }

    func staffCancelBooking(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String) async throws -> MobileStaffCancelBookingResponse {
        throw NativeBootstrapClientError.message("Cancelling bookings is not available in this client.")
    }

    func fetchStaffMoveTargets(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String) async throws -> MobileStaffMoveTargetsResponse {
        throw NativeBootstrapClientError.message("Moving bookings is not available in this client.")
    }

    func staffMoveBooking(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String, toClassSessionId: String) async throws -> MobileStaffMoveBookingResponse {
        throw NativeBootstrapClientError.message("Moving bookings is not available in this client.")
    }

    func deleteAccount(baseURL: URL, bearerToken: String) async throws -> MobileAccountDeletionResponse {
        throw NativeBootstrapClientError.message("Account deletion is not available in this client.")
    }

    func fetchPaymentMethods(baseURL: URL, bearerToken: String) async throws -> MobilePaymentMethodsResponse {
        throw NativeBootstrapClientError.message("Payment methods are not available in this client.")
    }

    func purchaseCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        nativeReturnUrl: String?
    ) async throws -> MobileCreditPurchaseResponse {
        throw NativeBootstrapClientError.message("Credit purchases are not available in this client.")
    }

    func confirmCreditPurchase(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        checkoutId: String?,
        paymentIntentId: String?,
        paymentId: String?
    ) async throws -> MobileCreditPurchaseCompletion {
        throw NativeBootstrapClientError.message("Credit purchase confirmation is not available in this client.")
    }

    func purchaseGiftCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        recipient: MobileGiftRecipient,
        nativeReturnUrl: String?
    ) async throws -> MobileCreditPurchaseResponse {
        throw NativeBootstrapClientError.message("Gift vouchers are not available in this client.")
    }
}

public struct NativeFeatureClient: NativeFeatureClientProtocol, Sendable {
    private let session: URLSession
    private let decoder: JSONDecoder

    public init(session: URLSession = .shared, decoder: JSONDecoder = JSONDecoder()) {
        self.session = session
        self.decoder = decoder
    }

    public func fetchSchedule(baseURL: URL, bearerToken: String, from: Date?, to: Date?, mode: String?) async throws -> MobileScheduleResponse {
        var components = URLComponents(url: baseURL.appending(path: "/api/mobile/schedule"), resolvingAgainstBaseURL: false)
        var items: [URLQueryItem] = []
        if let from {
            items.append(URLQueryItem(name: "from", value: ISO8601DateFormatter().string(from: from)))
        }
        if let to {
            items.append(URLQueryItem(name: "to", value: ISO8601DateFormatter().string(from: to)))
        }
        if let mode {
            items.append(URLQueryItem(name: "mode", value: mode))
        }
        components?.queryItems = items.isEmpty ? nil : items
        guard let url = components?.url else { throw NativeBootstrapClientError.invalidBaseURL }
        return try await send(url: url, method: "GET", bearerToken: bearerToken)
    }

    public func fetchScheduleDetail(baseURL: URL, bearerToken: String, sessionId: String) async throws -> MobileScheduleDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/schedule/\(sessionId)"), method: "GET", bearerToken: bearerToken)
    }

    public func updateAttendance(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String, status: String) async throws -> MobileAttendanceMutationResponse {
        let url = baseURL.appending(path: "/api/mobile/schedule/\(sessionId)/bookings/\(bookingId)")
        let body = try JSONEncoder().encode(AttendanceUpdatePayload(status: status))
        return try await send(url: url, method: "PATCH", bearerToken: bearerToken, body: body)
    }

    public func staffCancelBooking(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String) async throws -> MobileStaffCancelBookingResponse {
        let url = baseURL.appending(path: "/api/mobile/schedule/\(sessionId)/bookings/\(bookingId)")
        return try await send(url: url, method: "DELETE", bearerToken: bearerToken)
    }

    public func fetchStaffMoveTargets(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String) async throws -> MobileStaffMoveTargetsResponse {
        let url = baseURL.appending(path: "/api/mobile/schedule/\(sessionId)/bookings/\(bookingId)/move")
        return try await send(url: url, method: "GET", bearerToken: bearerToken)
    }

    public func staffMoveBooking(baseURL: URL, bearerToken: String, sessionId: String, bookingId: String, toClassSessionId: String) async throws -> MobileStaffMoveBookingResponse {
        let url = baseURL.appending(path: "/api/mobile/schedule/\(sessionId)/bookings/\(bookingId)/move")
        let body = try JSONEncoder().encode(["toClassSessionId": toClassSessionId])
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func fetchReports(baseURL: URL, bearerToken: String, days: Int) async throws -> MobileReportsResponse {
        let url = baseURL.appending(path: "/api/mobile/reports")
        let body = try JSONEncoder().encode(["days": days])
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func fetchReports(baseURL: URL, bearerToken: String, startDate: String, endDate: String) async throws -> MobileReportsResponse {
        let url = baseURL.appending(path: "/api/mobile/reports")
        let body = try JSONEncoder().encode(["startDate": startDate, "endDate": endDate])
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func fetchInbox(baseURL: URL, bearerToken: String) async throws -> MobileInboxResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/inbox"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchInboxThread(baseURL: URL, bearerToken: String, clientId: String?) async throws -> MobileInboxThreadResponse {
        var components = URLComponents(url: baseURL.appending(path: "/api/mobile/inbox/thread"), resolvingAgainstBaseURL: false)
        if let clientId, !clientId.isEmpty {
            components?.queryItems = [URLQueryItem(name: "clientId", value: clientId)]
        }
        guard let url = components?.url else { throw NativeBootstrapClientError.invalidBaseURL }
        return try await send(url: url, method: "GET", bearerToken: bearerToken)
    }

    public func sendInboxMessage(baseURL: URL, bearerToken: String, clientId: String?, channel: String, message: String, subject: String?) async throws -> MobileInboxSendResponse {
        let url = baseURL.appending(path: "/api/mobile/inbox/send")
        let payload = InboxSendPayload(
            clientId: clientId,
            channel: channel,
            message: message,
            subject: subject
        )
        let body = try JSONEncoder().encode(payload)
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func searchInboxClients(baseURL: URL, bearerToken: String, search: String) async throws -> MobileInboxClientSearchResponse {
        var components = URLComponents(url: baseURL.appending(path: "/api/mobile/inbox/clients"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "search", value: search)]
        guard let url = components?.url else { throw NativeBootstrapClientError.invalidBaseURL }
        return try await send(url: url, method: "GET", bearerToken: bearerToken)
    }

    public func fetchTeacherTimeOff(baseURL: URL, bearerToken: String) async throws -> MobileTeacherTimeOffResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/time-off"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchOwnerTimeOff(baseURL: URL, bearerToken: String) async throws -> MobileOwnerTimeOffResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/time-off"), method: "GET", bearerToken: bearerToken)
    }

    public func createTeacherTimeOffRequest(
        baseURL: URL,
        bearerToken: String,
        type: String,
        startDate: String,
        endDate: String,
        isHalfDayStart: Bool,
        isHalfDayEnd: Bool,
        reasonText: String
    ) async throws -> MobileTimeOffMutationResponse {
        let url = baseURL.appending(path: "/api/mobile/time-off")
        let body = try JSONEncoder().encode(
            TimeOffCreatePayload(
                type: type,
                startDate: startDate,
                endDate: endDate,
                isHalfDayStart: isHalfDayStart,
                isHalfDayEnd: isHalfDayEnd,
                reasonText: reasonText
            )
        )
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func updateTimeOffRequest(
        baseURL: URL,
        bearerToken: String,
        requestId: String,
        action: String,
        adminNotes: String?
    ) async throws -> MobileTimeOffMutationResponse {
        let url = baseURL.appending(path: "/api/mobile/time-off/\(requestId)")
        let body = try JSONEncoder().encode(
            TimeOffUpdatePayload(
                action: action,
                adminNotes: adminNotes
            )
        )
        return try await send(url: url, method: "PATCH", bearerToken: bearerToken, body: body)
    }

    public func joinWaitlist(baseURL: URL, bearerToken: String, classSessionId: String) async throws -> MobileWaitlistMutationResponse {
        let body = try JSONEncoder().encode(["classSessionId": classSessionId])
        return try await send(url: baseURL.appending(path: "/api/mobile/schedule/waitlist"), method: "POST", bearerToken: bearerToken, body: body)
    }

    public func bookSeats(baseURL: URL, bearerToken: String, classSessionId: String, quantity: Int, useCredit: Bool, futureMembershipPlanId: String?, paymentAttemptId: String, option: MobileBookingOption?, autoRenew: Bool, savePaymentMethod: Bool, recurringConsentAccepted: Bool) async throws -> MobileBookingMutationResponse {
        var payload: [String: Any] = ["classSessionId": classSessionId, "quantity": quantity, "useCredit": useCredit, "paymentAttemptId": paymentAttemptId, "bookingType": useCredit ? "single" : (option?.bookingType ?? "single"), "autoRenew": autoRenew]
        if let futureMembershipPlanId { payload["futureMembershipPlanId"] = futureMembershipPlanId }
        if let option, !useCredit { payload["offerId"] = option.offerId; payload["packSize"] = option.credits }
        if savePaymentMethod { payload["customerSavedMethodConsent"] = ["accepted": true, "version": 1] }
        if recurringConsentAccepted { payload["recurringConsent"] = ["accepted": true, "version": 1] }
        let body = try JSONSerialization.data(withJSONObject: payload)
        return try await send(url: baseURL.appending(path: "/api/mobile/schedule/book-seats"), method: "POST", bearerToken: bearerToken, body: body)
    }

    public func bookClass(
        baseURL: URL,
        bearerToken: String,
        classSessionId: String,
        useCredit: Bool,
        futureMembershipPlanId: String?,
        paymentAttemptId: String,
        requireProviderCheckout: Bool,
        bookingType: String? = nil,
        offerId: String? = nil,
        packSize: Int? = nil,
        autoRenew: Bool = false,
        savePaymentMethod: Bool = false,
        recurringConsentAccepted: Bool = false,
        nativeReturnUrl: String? = nil
    ) async throws -> MobileBookingMutationResponse {
        let url = baseURL.appending(path: "/api/mobile/schedule/book")
        let body = try JSONEncoder().encode(
            BookingCreatePayload(
                classSessionId: classSessionId,
                useCredit: useCredit,
                futureMembershipPlanId: futureMembershipPlanId,
                paymentAttemptId: paymentAttemptId,
                requireProviderCheckout: requireProviderCheckout,
                bookingType: bookingType,
                offerId: offerId,
                packSize: packSize,
                autoRenew: autoRenew,
                savePaymentMethod: savePaymentMethod,
                customerSavedMethodConsent: savePaymentMethod
                    ? .init(accepted: true, version: 1)
                    : nil,
                recurringConsent: recurringConsentAccepted
                    ? .init(accepted: true, version: 1)
                    : nil,
                checkoutPresentation: "EMBEDDED_WEB",
                nativeReturnUrl: nativeReturnUrl
            )
        )
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func confirmProviderCheckout(baseURL: URL, bearerToken: String, checkoutId: String) async throws -> MobileProviderCheckoutCompletion {
        let url = baseURL.appending(path: "/api/mobile/schedule/confirm-provider-checkout")
        let body = try JSONEncoder().encode(["checkoutId": checkoutId])
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func confirmPaymentSheetBooking(baseURL: URL, bearerToken: String, paymentIntentId: String, paymentId: String) async throws -> MobileBookingMutationResponse {
        let url = baseURL.appending(path: "/api/mobile/schedule/confirm-payment")
        let body = try JSONEncoder().encode([
            "paymentIntentId": paymentIntentId,
            "paymentId": paymentId,
        ])
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func purchaseCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        nativeReturnUrl: String? = nil
    ) async throws -> MobileCreditPurchaseResponse {
        try await purchaseCredits(
            baseURL: baseURL,
            bearerToken: bearerToken,
            studioSubdomain: studioSubdomain,
            locationId: locationId,
            classTypeId: classTypeId,
            option: option,
            purchaseAttemptId: purchaseAttemptId,
            autoRenew: autoRenew,
            savePaymentMethod: savePaymentMethod,
            recurringConsentAccepted: recurringConsentAccepted,
            nativeReturnUrl: nativeReturnUrl,
            extras: MobileCreditPurchaseExtras()
        )
    }

    /// The booking page's own purchase route. A special offer token sells only that offer, at the
    /// server's price for it; a discount code needs the attempt id it was checked with.
    public func purchaseCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        nativeReturnUrl: String?,
        extras: MobileCreditPurchaseExtras
    ) async throws -> MobileCreditPurchaseResponse {
        let url = baseURL.appending(
            path: "/api/booking/\(studioSubdomain)/create-credit-purchase-intent"
        )
        var payload = CreditPurchasePayload(
                locationId: locationId,
                classTypeId: classTypeId,
                bookingType: option.bookingType,
                offerId: option.offerId,
                packSize: option.credits,
                autoRenew: autoRenew,
                purchaseFor: "self",
                purchaseAttemptId: purchaseAttemptId,
                currency: option.currency,
                returnSource: "book",
                checkoutPresentation: "EMBEDDED_WEB",
                nativeReturnUrl: nativeReturnUrl,
                customerSavedMethodConsent: savePaymentMethod
                    ? .init(accepted: true, version: 1)
                    : nil,
                recurringConsent: recurringConsentAccepted
                    ? .init(accepted: true, version: 1)
                    : nil
            )
        payload.specialOfferToken = extras.specialOfferToken
        payload.promotionCode = extras.promotionCode
        payload.promotionAttemptId = extras.promotionAttemptId
        let body = try JSONEncoder().encode(payload)
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func purchaseGiftCredits(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        locationId: String,
        classTypeId: String,
        option: MobileBookingOption,
        purchaseAttemptId: String,
        recipient: MobileGiftRecipient,
        nativeReturnUrl: String? = nil
    ) async throws -> MobileCreditPurchaseResponse {
        let url = baseURL.appending(
            path: "/api/booking/\(studioSubdomain)/create-credit-purchase-intent"
        )
        // A gift never renews and never saves the buyer's card.
        let body = try JSONEncoder().encode(
            CreditPurchasePayload(
                locationId: locationId,
                classTypeId: classTypeId,
                bookingType: option.bookingType,
                offerId: option.offerId,
                packSize: option.credits,
                autoRenew: false,
                purchaseFor: "gift",
                purchaseAttemptId: purchaseAttemptId,
                currency: option.currency,
                returnSource: "book",
                checkoutPresentation: "EMBEDDED_WEB",
                nativeReturnUrl: nativeReturnUrl,
                customerSavedMethodConsent: nil,
                recurringConsent: nil,
                giftRecipient: recipient
            )
        )
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func confirmCreditPurchase(
        baseURL: URL,
        bearerToken: String,
        studioSubdomain: String,
        checkoutId: String?,
        paymentIntentId: String?,
        paymentId: String?
    ) async throws -> MobileCreditPurchaseCompletion {
        let url = baseURL.appending(
            path: "/api/booking/\(studioSubdomain)/confirm-credit-purchase"
        )
        let body = try JSONEncoder().encode(
            CreditPurchaseConfirmationPayload(
                checkoutId: checkoutId,
                paymentIntentId: paymentIntentId,
                paymentId: paymentId
            )
        )
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func cancelBooking(baseURL: URL, bearerToken: String, bookingId: String) async throws -> MobileBookingMutationResponse {
        let url = baseURL.appending(path: "/api/mobile/schedule/cancel")
        let body = try JSONEncoder().encode(["bookingId": bookingId])
        return try await send(url: url, method: "POST", bearerToken: bearerToken, body: body)
    }

    public func fetchClientPlans(baseURL: URL, bearerToken: String) async throws -> MobileClientPlansResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/client-plans"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchPaymentMethods(baseURL: URL, bearerToken: String) async throws -> MobilePaymentMethodsResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/payment-methods"), method: "GET", bearerToken: bearerToken)
    }

    public func cancelClientPlan(baseURL: URL, bearerToken: String, planId: String) async throws -> MobileClientPlanCancelMutationResponse {
        try await send(
            url: baseURL.appending(path: "/api/mobile/client-plans/\(planId)/cancel"),
            method: "POST",
            bearerToken: bearerToken
        )
    }

    public func fetchClientPersonalNotes(baseURL: URL, bearerToken: String) async throws -> MobileClientPersonalNotes {
        try await send(url: baseURL.appending(path: "/api/mobile/profile"), method: "GET", bearerToken: bearerToken)
    }

    public func updateClientPersonalNote(baseURL: URL, bearerToken: String, field: ClientPersonalNoteField, value: String) async throws -> MobileClientPersonalNotes {
        let body = try JSONEncoder().encode([field.rawValue: value])
        return try await send(url: baseURL.appending(path: "/api/mobile/profile"), method: "PUT", bearerToken: bearerToken, body: body)
    }

    /// Refer a friend, read only (Profile's check): whether the studio runs it, what the member earns,
    /// friends and rewards, and their link only if one already exists. Never makes a link.
    public func fetchReferrals(baseURL: URL, bearerToken: String) async throws -> MobileReferralSummary {
        try await send(url: baseURL.appending(path: "/api/mobile/referrals"), method: "GET", bearerToken: bearerToken)
    }

    /// Refer a friend screen only: makes the member's link the first time (then the same one), like the
    /// website's "Get my link". Returns `live: false` and makes nothing when the studio doesn't run it.
    public func createReferralLink(baseURL: URL, bearerToken: String) async throws -> MobileReferralSummary {
        try await send(url: baseURL.appending(path: "/api/mobile/referrals"), method: "POST", bearerToken: bearerToken)
    }

    // MARK: Add a receipt (owners; AddReceipt.swift)

    /// Whether to show "Add a receipt": the studio owner's own login with Reports and Accounting on.
    /// Teachers, members and "View as" get `enabled: false`. Reads only.
    public func fetchAccountancyStatus(baseURL: URL, bearerToken: String) async throws -> MobileAccountancyStatus {
        try await send(url: baseURL.appending(path: "/api/mobile/accountancy/status"), method: "GET", bearerToken: bearerToken)
    }

    /// Step 1: a signed link to put one receipt photo straight into the studio's private storage.
    public func startReceiptUpload(baseURL: URL, bearerToken: String, photo: ReceiptPhotoUpload) async throws -> MobileReceiptUploadLink {
        let body = try JSONEncoder().encode(ReceiptUploadRequest(fileName: photo.fileName, contentType: photo.mimeType, size: photo.data.count))
        return try await send(url: baseURL.appending(path: "/api/mobile/accountancy/receipts/upload"), method: "POST", bearerToken: bearerToken, body: body)
    }

    /// Step 2: PUT the photo with the signed link, as the website does (no overwrite). A dropped
    /// connection or a storage hiccup is tried again. A 400/409 on a retry is not taken as "already
    /// there": it throws `ReceiptUploadNeedsFreshLink` so the whole upload starts again with a new link.
    public func putReceiptPhoto(_ photo: ReceiptPhotoUpload, to link: MobileReceiptUploadLink, retryDelay: Duration = .seconds(1)) async throws {
        guard let url = URL(string: link.signedUploadUrl) else { throw NativeBootstrapClientError.message(ReceiptWords.somethingWentWrong) }
        let mimeType = link.mimeType ?? photo.mimeType
        var lastStatus = 0
        for attempt in 1 ... 3 {
            var request = URLRequest(url: url, timeoutInterval: 120)
            request.httpMethod = "PUT"
            for (name, value) in ReceiptUploadRules.storageHeaders(mimeType: mimeType) {
                request.setValue(value, forHTTPHeaderField: name)
            }
            var status = 0
            do {
                let (_, response) = try await session.upload(for: request, from: photo.data)
                status = (response as? HTTPURLResponse)?.statusCode ?? 0
            } catch {
                status = 0
            }
            if (200 ..< 300).contains(status) { return }
            if attempt > 1, status == 400 || status == 409 { throw ReceiptUploadNeedsFreshLink() }
            lastStatus = status
            if (400 ..< 500).contains(status) { break }
            if attempt < 3 { try? await Task.sleep(for: retryDelay * attempt) }
        }
        throw NativeBootstrapClientError.message(
            lastStatus == 0 ? ReceiptWords.connectionDropped : "The upload failed (storage error \(lastStatus)). Please try again."
        )
    }

    /// Step 3: read the uploaded receipt, rename it and file it by month (up to about 25 seconds).
    /// Exactly ONE request with a 70 second timeout: a second POST for the same upload while the first
    /// is still reading can leave a broken second receipt, so this never resends.
    public func registerReceipt(baseURL: URL, bearerToken: String, path: String, originalFileName: String) async throws -> MobileReceiptRegistration {
        let url = baseURL.appending(path: "/api/mobile/accountancy/receipts")
        let body = try JSONEncoder().encode(ReceiptRegisterRequest(path: path, originalFileName: originalFileName))
        var request = URLRequest(url: url, timeoutInterval: ReceiptUploadRules.registerTimeout)
        request.httpMethod = "POST"
        request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        // A reply without a receipt is never shown as filed.
        guard let registration = try? decoder.decode(MobileReceiptRegistration.self, from: data) else {
            throw NativeBootstrapClientError.message(ReceiptWords.somethingWentWrong)
        }
        return registration
    }

    /// All three steps. A failure before reading means nothing was filed (safe to try again). Any
    /// failure while reading throws `ReceiptReadingNotFinished`: it may have been saved, so the owner
    /// checks the website before starting again; the app never posts the same upload twice.
    public func addReceipt(
        baseURL: URL,
        bearerToken: String,
        photo: ReceiptPhotoUpload,
        retryDelay: Duration = .seconds(1),
        onStage: @Sendable (ReceiptUploadStage) async -> Void = { _ in }
    ) async throws -> MobileFiledReceipt {
        if let problem = ReceiptUploadRules.problem(forSize: photo.data.count) {
            throw NativeBootstrapClientError.message(problem)
        }
        await onStage(.uploading)
        var path: String?
        // At most two uploads: the second, with a fresh link, only after storage refused a retry.
        for flow in 1 ... 2 {
            let link = try await startReceiptUpload(baseURL: baseURL, bearerToken: bearerToken, photo: photo)
            do {
                try await putReceiptPhoto(photo, to: link, retryDelay: retryDelay)
                path = link.path
                break
            } catch is ReceiptUploadNeedsFreshLink {
                if flow == 2 { throw NativeBootstrapClientError.message(ReceiptWords.uploadFailed) }
            }
        }
        guard let path else { throw NativeBootstrapClientError.message(ReceiptWords.uploadFailed) }
        await onStage(.reading)
        do {
            return try await registerReceipt(baseURL: baseURL, bearerToken: bearerToken, path: path, originalFileName: photo.fileName).receipt
        } catch {
            throw ReceiptReadingNotFinished()
        }
    }

    public func deleteAccount(baseURL: URL, bearerToken: String) async throws -> MobileAccountDeletionResponse {
        try await send(
            url: baseURL.appending(path: "/api/mobile/account"),
            method: "DELETE",
            bearerToken: bearerToken
        )
    }

    public func fetchClientVault(baseURL: URL, bearerToken: String) async throws -> MobileClientVaultResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/client-vault"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchClientVaultCourseDetail(baseURL: URL, bearerToken: String, courseId: String) async throws -> MobileClientVaultCourseDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/client-vault/\(courseId)"), method: "GET", bearerToken: bearerToken)
    }

    public func completeClientVaultLesson(baseURL: URL, bearerToken: String, courseId: String, lessonId: String) async throws -> MobileVaultProgressMutationResponse {
        let url = baseURL.appending(path: "/api/mobile/client-vault/\(courseId)/progress")
        let body = try JSONEncoder().encode([
            "action": "completeLesson",
            "lessonId": lessonId,
        ])
        return try await send(url: url, method: "PATCH", bearerToken: bearerToken, body: body)
    }

    public func fetchSocial(baseURL: URL, bearerToken: String) async throws -> MobileSocialResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/social"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchClassFlows(baseURL: URL, bearerToken: String) async throws -> MobileClassFlowsResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/class-flows"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchClassFlowDetail(baseURL: URL, bearerToken: String, contentId: String) async throws -> MobileClassFlowDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/class-flows/\(contentId)"), method: "GET", bearerToken: bearerToken)
    }


    public func fetchClients(baseURL: URL, bearerToken: String, search: String? = nil) async throws -> MobileClientsResponse {
        var components = URLComponents(url: baseURL.appending(path: "/api/mobile/clients"), resolvingAgainstBaseURL: false)
        let query = search?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !query.isEmpty {
            components?.queryItems = [URLQueryItem(name: "search", value: query)]
        }
        guard let url = components?.url else { throw NativeBootstrapClientError.invalidBaseURL }
        return try await send(url: url, method: "GET", bearerToken: bearerToken)
    }

    public func fetchClientDetail(baseURL: URL, bearerToken: String, clientId: String) async throws -> MobileClientDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/clients/\(clientId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchTeachers(baseURL: URL, bearerToken: String) async throws -> MobileTeachersResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/teachers"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchTeacherDetail(baseURL: URL, bearerToken: String, teacherId: String) async throws -> MobileTeacherDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/teachers/\(teacherId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchClassTypes(baseURL: URL, bearerToken: String) async throws -> MobileClassTypesResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/class-types"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchClassTypeDetail(baseURL: URL, bearerToken: String, classTypeId: String) async throws -> MobileClassTypeDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/class-types/\(classTypeId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchLocations(baseURL: URL, bearerToken: String) async throws -> MobileLocationsResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/locations"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchLocationDetail(baseURL: URL, bearerToken: String, locationId: String) async throws -> MobileLocationDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/locations/\(locationId)"), method: "GET", bearerToken: bearerToken)
    }


    public func fetchInvoices(baseURL: URL, bearerToken: String) async throws -> MobileInvoicesResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/invoices"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchInvoiceDetail(baseURL: URL, bearerToken: String, invoiceId: String) async throws -> MobileInvoiceDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/invoices/\(invoiceId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchVaultCatalog(baseURL: URL, bearerToken: String) async throws -> MobileVaultCatalogResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/vault"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchVaultCourseDetail(baseURL: URL, bearerToken: String, courseId: String) async throws -> MobileVaultCourseDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/vault/courses/\(courseId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchMarketing(baseURL: URL, bearerToken: String) async throws -> MobileMarketingResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/marketing"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchLeaderboards(baseURL: URL, bearerToken: String, type: String?) async throws -> MobileLeaderboardSummaryResponse {
        var components = URLComponents(url: baseURL.appending(path: "/api/mobile/leaderboards"), resolvingAgainstBaseURL: false)
        if let type, !type.isEmpty {
            components?.queryItems = [URLQueryItem(name: "type", value: type)]
        }
        guard let url = components?.url else { throw NativeBootstrapClientError.invalidBaseURL }
        return try await send(url: url, method: "GET", bearerToken: bearerToken)
    }

    public func fetchStore(baseURL: URL, bearerToken: String) async throws -> MobileStoreOverviewResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/store"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchStoreProductDetail(baseURL: URL, bearerToken: String, studioProductId: String) async throws -> MobileStoreProductDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/store/products/\(studioProductId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchMarketingCampaignDetail(baseURL: URL, bearerToken: String, campaignId: String) async throws -> MobileMarketingCampaignDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/marketing/campaigns/\(campaignId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchMarketingAutomationDetail(baseURL: URL, bearerToken: String, automationId: String) async throws -> MobileMarketingAutomationDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/marketing/automations/\(automationId)"), method: "GET", bearerToken: bearerToken)
    }

    public func fetchLeaderboardDetail(baseURL: URL, bearerToken: String, leaderboardId: String) async throws -> MobileLeaderboardDetailResponse {
        try await send(url: baseURL.appending(path: "/api/mobile/leaderboards/\(leaderboardId)"), method: "GET", bearerToken: bearerToken)
    }

    private func send<T: Decodable>(url: URL, method: String, bearerToken: String, body: Data? = nil) async throws -> T {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)
        return try decoder.decode(T.self, from: data)
    }

    private func validate(response: URLResponse, data: Data? = nil) throws {
        guard let httpResponse = response as? HTTPURLResponse else {
            throw NativeBootstrapClientError.invalidResponse
        }

        switch httpResponse.statusCode {
        case 200 ..< 300:
            return
        case 401:
            throw NativeBootstrapClientError.unauthorized
        default:
            if
                let data,
                let payload = try? decoder.decode(ErrorPayload.self, from: data),
                let message = payload.error,
                !message.isEmpty
            {
                throw NativeBootstrapClientError.message(message)
            }
            throw NativeBootstrapClientError.serverError(httpResponse.statusCode)
        }
    }

    private struct ErrorPayload: Decodable {
        let error: String?
    }

    private struct InboxSendPayload: Encodable {
        let clientId: String?
        let channel: String
        let message: String
        let subject: String?
    }

    private struct TimeOffCreatePayload: Encodable {
        let type: String
        let startDate: String
        let endDate: String
        let isHalfDayStart: Bool
        let isHalfDayEnd: Bool
        let reasonText: String
    }

    private struct TimeOffUpdatePayload: Encodable {
        let action: String
        let adminNotes: String?
    }

    private struct AttendanceUpdatePayload: Encodable {
        let status: String
    }

    private struct BookingCreatePayload: Encodable {
        struct Consent: Encodable {
            let accepted: Bool
            let version: Int
        }

        let classSessionId: String
        let useCredit: Bool
        let futureMembershipPlanId: String?
        let paymentAttemptId: String
        let requireProviderCheckout: Bool
        let bookingType: String?
        let offerId: String?
        let packSize: Int?
        let autoRenew: Bool
        let savePaymentMethod: Bool
        let customerSavedMethodConsent: Consent?
        let recurringConsent: Consent?
        let checkoutPresentation: String
        let nativeReturnUrl: String?
    }

    private struct CreditPurchasePayload: Encodable {
        struct Consent: Encodable {
            let accepted: Bool
            let version: Int
        }

        let locationId: String
        let classTypeId: String
        let bookingType: String
        let offerId: String
        let packSize: Int
        let autoRenew: Bool
        let purchaseFor: String
        let purchaseAttemptId: String
        let currency: String
        let returnSource: String
        let checkoutPresentation: String
        let nativeReturnUrl: String?
        let customerSavedMethodConsent: Consent?
        let recurringConsent: Consent?
        /// Only on a gift; left out of the body otherwise.
        var giftRecipient: MobileGiftRecipient? = nil
        /// Only on a special offer bought from the offer screen; left out otherwise.
        var specialOfferToken: String? = nil
        /// Only with a discount code checked in the Shop; left out otherwise.
        var promotionCode: String? = nil
        var promotionAttemptId: String? = nil
    }

    private struct CreditPurchaseConfirmationPayload: Encodable {
        let checkoutId: String?
        let paymentIntentId: String?
        let paymentId: String?
    }
}

public extension NativeFeatureClientProtocol {
    func bookSeats(baseURL: URL, bearerToken: String, classSessionId: String, quantity: Int, useCredit: Bool, futureMembershipPlanId: String?, paymentAttemptId: String, option: MobileBookingOption?, autoRenew: Bool, savePaymentMethod: Bool, recurringConsentAccepted: Bool) async throws -> MobileBookingMutationResponse {
        throw URLError(.unsupportedURL)
    }
    func joinWaitlist(baseURL: URL, bearerToken: String, classSessionId: String) async throws -> MobileWaitlistMutationResponse {
        throw URLError(.unsupportedURL)
    }
}
