import Foundation

public struct NativeMetricPanel: Equatable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let value: String
    public let detail: String
    public let tone: NativeStatusTone

    public init(id: String, title: String, value: String, detail: String, tone: NativeStatusTone) {
        self.id = id
        self.title = title
        self.value = value
        self.detail = detail
        self.tone = tone
    }
}

public struct NativeModuleCard: Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let systemImage: String

    public init(id: String, title: String, subtitle: String, systemImage: String) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.systemImage = systemImage
    }
}

public struct NativeLibraryCard: Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let category: String
    public let title: String
    public let subtitle: String
    public let progressLabel: String?

    public init(id: String, category: String, title: String, subtitle: String, progressLabel: String? = nil) {
        self.id = id
        self.category = category
        self.title = title
        self.subtitle = subtitle
        self.progressLabel = progressLabel
    }
}

public struct NativeProfileItem: Equatable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let value: String

    public init(id: String, label: String, value: String) {
        self.id = id
        self.label = label
        self.value = value
    }
}

public struct NativeEntityListRow: Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let detail: String
    public let badge: String?

    public init(id: String, title: String, subtitle: String, detail: String, badge: String? = nil) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.detail = detail
        self.badge = badge
    }
}

public struct NativeEntityListSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let rows: [NativeEntityListRow]
    public let totalCount: Int?
    public let filteredCount: Int?
    public let returnedCount: Int?

    public init(title: String, summary: String, rows: [NativeEntityListRow], totalCount: Int? = nil, filteredCount: Int? = nil, returnedCount: Int? = nil) {
        self.title = title
        self.summary = summary
        self.rows = rows
        self.totalCount = totalCount
        self.filteredCount = filteredCount
        self.returnedCount = returnedCount
    }
}

public struct NativeEntityDetailSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let metrics: [NativeMetricPanel]
    public let items: [NativeProfileItem]
    public let sectionTitle: String
    public let rows: [NativeEntityListRow]

    public init(
        title: String,
        summary: String,
        metrics: [NativeMetricPanel],
        items: [NativeProfileItem],
        sectionTitle: String,
        rows: [NativeEntityListRow]
    ) {
        self.title = title
        self.summary = summary
        self.metrics = metrics
        self.items = items
        self.sectionTitle = sectionTitle
        self.rows = rows
    }
}

public struct OwnerReportsSnapshot: Equatable, Sendable {
    public let dateLabel: String
    public let metrics: [NativeMetricPanel]
    public let upcomingClassesSummary: [NativeScheduleBlock]
    public let displayCurrency: String
    public let availableCurrencies: [String]
    public let selectedLocationId: String?
    public let locations: [NativeReportLocation]

    public init(dateLabel: String, metrics: [NativeMetricPanel], upcomingClassesSummary: [NativeScheduleBlock], displayCurrency: String = "GBP", availableCurrencies: [String] = ["gbp"], selectedLocationId: String? = nil, locations: [NativeReportLocation] = []) {
        self.dateLabel = dateLabel
        self.metrics = metrics
        self.upcomingClassesSummary = upcomingClassesSummary
        self.displayCurrency = displayCurrency
        self.availableCurrencies = availableCurrencies
        self.selectedLocationId = selectedLocationId
        self.locations = locations
    }
}

public struct NativeReportLocation: Equatable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let isActive: Bool

    public init(id: String, name: String, isActive: Bool = true) {
        self.id = id
        self.name = name
        self.isActive = isActive
    }
}

public struct InboxSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let threads: [NativeConversationPreview]

    public init(title: String, summary: String, threads: [NativeConversationPreview]) {
        self.title = title
        self.summary = summary
        self.threads = threads
    }
}

public enum NativeInboxChannel: String, CaseIterable, Equatable, Sendable, Identifiable {
    case chat = "CHAT"
    case email = "EMAIL"
    case sms = "SMS"

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .chat:
            return "Chat"
        case .email:
            return "Email"
        case .sms:
            return "SMS"
        }
    }
}

public struct NativeThreadMessage: Equatable, Sendable, Identifiable {
    public let id: String
    public let body: String
    public let timestampLabel: String
    public let channelLabel: String
    public let isOutgoing: Bool
    public let senderLabel: String

    public init(id: String, body: String, timestampLabel: String, channelLabel: String, isOutgoing: Bool, senderLabel: String) {
        self.id = id
        self.body = body
        self.timestampLabel = timestampLabel
        self.channelLabel = channelLabel
        self.isOutgoing = isOutgoing
        self.senderLabel = senderLabel
    }
}

public struct InboxThreadSnapshot: Equatable, Sendable {
    public let threadTitle: String
    public let threadSummary: String
    public let availableChannels: [NativeInboxChannel]
    public let messages: [NativeThreadMessage]

    public init(threadTitle: String, threadSummary: String, availableChannels: [NativeInboxChannel], messages: [NativeThreadMessage]) {
        self.threadTitle = threadTitle
        self.threadSummary = threadSummary
        self.availableChannels = availableChannels
        self.messages = messages
    }
}

public struct WorkspaceSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let modules: [NativeModuleCard]

    public init(title: String, summary: String, modules: [NativeModuleCard]) {
        self.title = title
        self.summary = summary
        self.modules = modules
    }
}

public struct GrowthAcademySnapshot: Equatable, Sendable {
    public let continueTitle: String
    public let continueSubtitle: String
    public let tracks: [NativeLibraryCard]

    public init(continueTitle: String, continueSubtitle: String, tracks: [NativeLibraryCard]) {
        self.continueTitle = continueTitle
        self.continueSubtitle = continueSubtitle
        self.tracks = tracks
    }
}

public struct ClassFlowsSnapshot: Equatable, Sendable {
    public let searchHint: String
    public let categories: [String]
    public let flows: [NativeLibraryCard]

    public init(searchHint: String, categories: [String], flows: [NativeLibraryCard]) {
        self.searchHint = searchHint
        self.categories = categories
        self.flows = flows
    }
}

public struct VaultSnapshot: Equatable, Sendable {
    public let continueTitle: String
    public let continueSubtitle: String
    public let featured: [NativeLibraryCard]
    public let library: [NativeLibraryCard]

    public init(continueTitle: String, continueSubtitle: String, featured: [NativeLibraryCard], library: [NativeLibraryCard]) {
        self.continueTitle = continueTitle
        self.continueSubtitle = continueSubtitle
        self.featured = featured
        self.library = library
    }
}

public struct ClientVaultLessonSnapshot: Equatable, Hashable, Sendable, Identifiable {
    public struct Resource: Equatable, Hashable, Sendable, Identifiable {
        public let id: String
        public let title: String
        public let type: String
        public let url: String

        public init(id: String, title: String, type: String, url: String) {
            self.id = id
            self.title = title
            self.type = type
            self.url = url
        }
    }

    public let id: String
    public let title: String
    public let subtitle: String
    public let stateLabel: String?
    public let isCompleted: Bool
    public let description: String?
    public let contentType: String
    public let videoDuration: Int?
    public let hasTextContent: Bool
    public let hasPdf: Bool
    public let hasVideo: Bool
    public let pdfUrl: String?
    public let videoUrl: String?
    public let resources: [Resource]

    public init(id: String, title: String, subtitle: String, stateLabel: String?, isCompleted: Bool, description: String?, contentType: String, videoDuration: Int?, hasTextContent: Bool, hasPdf: Bool, hasVideo: Bool, pdfUrl: String?, videoUrl: String?, resources: [Resource]) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.stateLabel = stateLabel
        self.isCompleted = isCompleted
        self.description = description
        self.contentType = contentType
        self.videoDuration = videoDuration
        self.hasTextContent = hasTextContent
        self.hasPdf = hasPdf
        self.hasVideo = hasVideo
        self.pdfUrl = pdfUrl
        self.videoUrl = videoUrl
        self.resources = resources
    }
}

public struct ClientVaultModuleSnapshot: Equatable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let lessons: [ClientVaultLessonSnapshot]

    public init(id: String, title: String, subtitle: String, lessons: [ClientVaultLessonSnapshot]) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.lessons = lessons
    }
}

public struct ClientVaultDetailSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let progressSummary: String
    public let continueLabel: String?
    public let modules: [ClientVaultModuleSnapshot]

    public init(title: String, summary: String, progressSummary: String, continueLabel: String?, modules: [ClientVaultModuleSnapshot]) {
        self.title = title
        self.summary = summary
        self.progressSummary = progressSummary
        self.continueLabel = continueLabel
        self.modules = modules
    }
}

public struct PlansSnapshot: Equatable, Sendable {
    public let creditSummary: String
    public let statusSummary: String
    public let plans: [NativeBookingCard]

    public init(creditSummary: String, statusSummary: String, plans: [NativeBookingCard]) {
        self.creditSummary = creditSummary
        self.statusSummary = statusSummary
        self.plans = plans
    }
}

public struct ProfileSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let items: [NativeProfileItem]
    public let actions: [ScreenActionItem]

    public init(title: String, summary: String, items: [NativeProfileItem], actions: [ScreenActionItem]) {
        self.title = title
        self.summary = summary
        self.items = items
        self.actions = actions
    }
}

public struct TimeOffRequestSnapshot: Equatable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let detail: String
    public let badge: String?

    public init(id: String, title: String, subtitle: String, detail: String, badge: String?) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.detail = detail
        self.badge = badge
    }
}

public struct OwnerEmployeesSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let metrics: [NativeMetricPanel]
    public let pendingRequests: [TimeOffRequestSnapshot]
    public let upcomingApproved: [TimeOffRequestSnapshot]

    public init(title: String, summary: String, metrics: [NativeMetricPanel], pendingRequests: [TimeOffRequestSnapshot], upcomingApproved: [TimeOffRequestSnapshot]) {
        self.title = title
        self.summary = summary
        self.metrics = metrics
        self.pendingRequests = pendingRequests
        self.upcomingApproved = upcomingApproved
    }
}

public struct TeacherTimeOffSnapshot: Equatable, Sendable {
    public let title: String
    public let summary: String
    public let metrics: [NativeMetricPanel]
    public let requests: [TimeOffRequestSnapshot]

    public init(title: String, summary: String, metrics: [NativeMetricPanel], requests: [TimeOffRequestSnapshot]) {
        self.title = title
        self.summary = summary
        self.metrics = metrics
        self.requests = requests
    }
}

public extension NativePreviewDataFactory {
    static func ownerReports() -> OwnerReportsSnapshot {
        OwnerReportsSnapshot(
            dateLabel: "Today",
            metrics: [
                .init(id: "revenue", title: "Revenue", value: "£2,460", detail: "Today so far", tone: .active),
                .init(id: "bookings", title: "Bookings", value: "48", detail: "Confirmed today", tone: .active),
                .init(id: "classes", title: "Classes", value: "12", detail: "Scheduled today", tone: .calm),
                .init(id: "fill-rate", title: "Fill Rate", value: "86%", detail: "Attendance / capacity", tone: .calm),
            ],
            upcomingClassesSummary: [
                .init(id: "report-class-1", title: "Athletic Core", subtitle: "10:30 • Mia Turner", startTimeLabel: "10:30", endTimeLabel: "11:20", locationName: "Northside", statusLabel: "Soon", statusTone: .warning, occupancyLabel: "10/10"),
                .init(id: "report-class-2", title: "Jumpboard Conditioning", subtitle: "12:00 • Poppy Brown", startTimeLabel: "12:00", endTimeLabel: "12:45", locationName: "Central Studio", statusLabel: "Today", statusTone: .calm, occupancyLabel: "7/12"),
            ]
        )
    }

    static func ownerInbox() -> InboxSnapshot {
        InboxSnapshot(
            title: "Inbox",
            summary: "Your latest conversations.",
            threads: [
                .init(id: "inbox-1", title: "Ava Murphy", preview: "Can I move my booking to Friday morning?", timestampLabel: "4m", unreadCount: 2),
                .init(id: "inbox-2", title: "Thomas McCaffery", preview: "I can cover the reformer session if needed.", timestampLabel: "16m", unreadCount: 1),
                .init(id: "inbox-3", title: "Support", preview: "Stripe onboarding is ready to review.", timestampLabel: "43m", unreadCount: 0),
            ]
        )
    }

    static func ownerWorkspace() -> WorkspaceSnapshot {
        WorkspaceSnapshot(
            title: "Workspace",
            summary: "Everything else lives here in a clean module grid.",
            modules: [
                .init(id: "clients", title: "Clients", subtitle: "Profiles, notes, credits", systemImage: "person.3.fill"),
                .init(id: "teachers", title: "Teachers", subtitle: "Team, reports, invoices", systemImage: "person.badge.key.fill"),
                .init(id: "classes", title: "Classes", subtitle: "Class types and settings", systemImage: "square.grid.3x2.fill"),
                .init(id: "locations", title: "Locations", subtitle: "Studios and rooms", systemImage: "mappin.circle.fill"),
                .init(id: "marketing", title: "Marketing", subtitle: "Campaigns and automations", systemImage: "megaphone.fill"),
                .init(id: "store", title: "Store", subtitle: "Products and fulfilment", systemImage: "bag.fill"),
                .init(id: "leaderboards", title: "Leaderboards", subtitle: "Studio and teacher performance", systemImage: "trophy.fill"),
                .init(id: "employees", title: "Employees", subtitle: "Time off and payroll", systemImage: "briefcase.fill"),
            ]
        )
    }

    static func teacherGrowthAcademy() -> GrowthAcademySnapshot {
        GrowthAcademySnapshot(
            continueTitle: "Continue: Reformer hooks that convert",
            continueSubtitle: "14 minutes left • last watched yesterday",
            tracks: [
                .init(id: "growth-1", category: "Hooks", title: "Daily hook library", subtitle: "High-performing starts for Instagram and TikTok", progressLabel: "Updated today"),
                .init(id: "growth-2", category: "Campaigns", title: "Fill your 6pm classes", subtitle: "Short-form content system for local demand", progressLabel: "3/8 complete"),
                .init(id: "growth-3", category: "Content", title: "Teacher content routine", subtitle: "Stay consistent without overthinking", progressLabel: nil),
            ]
        )
    }

    static func teacherClassFlows() -> ClassFlowsSnapshot {
        ClassFlowsSnapshot(
            searchHint: "Search flows, drills, categories",
            categories: ["Reformer", "Mat", "Tower", "Programming"],
            flows: [
                .init(id: "flow-1", category: "Reformer", title: "Athletic Reform 45", subtitle: "High-energy intermediate reformer sequence", progressLabel: "Continue"),
                .init(id: "flow-2", category: "Mat", title: "Core Reset Flow", subtitle: "Foundational mat sequence for mixed levels", progressLabel: "New"),
                .init(id: "flow-3", category: "Programming", title: "Waitlist Optimiser", subtitle: "Owner-approved framework for packed evenings", progressLabel: nil),
            ]
        )
    }

    static func clientVault() -> VaultSnapshot {
        VaultSnapshot(
            continueTitle: "Continue your programme",
            continueSubtitle: "2 sessions left in Mobility Reset",
            featured: [
                .init(id: "vault-featured-1", category: "Featured", title: "Mobility Reset", subtitle: "Gentle recovery sequence for busy weeks", progressLabel: "Continue"),
                .init(id: "vault-featured-2", category: "Featured", title: "Reformer Foundations", subtitle: "Build confidence between studio sessions", progressLabel: nil),
            ],
            library: [
                .init(id: "vault-library-1", category: "At Home", title: "Morning Core Activation", subtitle: "12-minute home sequence", progressLabel: nil),
                .init(id: "vault-library-2", category: "Strength", title: "Glutes and Control", subtitle: "Progressive lower-body focus", progressLabel: nil),
                .init(id: "vault-library-3", category: "Recovery", title: "Lower Back Release", subtitle: "Restore after reformer work", progressLabel: nil),
            ]
        )
    }

    static func clientPlans() -> PlansSnapshot {
        PlansSnapshot(
            creditSummary: "8 credits available",
            statusSummary: "1 active weekly subscription • 1 pack on auto-renew",
            plans: [
                .init(id: "plan-1", title: "Weekly Subscription", scheduleLabel: "Renews every week", teacherName: "8 classes / cycle", locationName: "Next charge tomorrow", tone: .active, actionLabel: "Manage"),
                .init(id: "plan-2", title: "20 Class Pack", scheduleLabel: "Auto-renew enabled", teacherName: "20 credits / pack", locationName: "12 credits remaining", tone: .calm, actionLabel: "Manage"),
            ]
        )
    }

    static func ownerProfile() -> ProfileSnapshot {
        ProfileSnapshot(
            title: "Studio profile",
            summary: "Account and studio settings at a glance.",
            items: [
                .init(id: "owner-name", label: "Account", value: "Demo • demo@thecurrent.app"),
                .init(id: "studio", label: "Studio", value: "Current"),
                .init(id: "support", label: "Support", value: "admin@thecurrent.app"),
                .init(id: "brand", label: "Branding", value: "Accent, fonts, logos"),
            ],
            actions: [
                .init(title: "Open branding", subtitle: "Theme, fonts, app assets"),
                .init(title: "Review settings", subtitle: "Modules, integrations, website"),
            ]
        )
    }

    static func teacherProfile() -> ProfileSnapshot {
        ProfileSnapshot(
            title: "Teacher profile",
            summary: "Availability, account, and day-to-day preferences.",
            items: [
                .init(id: "teacher-name", label: "Account", value: "Grace Jones"),
                .init(id: "availability", label: "Availability", value: "Mon / Wed / Fri"),
                .init(id: "training", label: "Training", value: "Growth Academy + Class Flows"),
            ],
            actions: [
                .init(title: "Update availability", subtitle: "Keep schedule swaps accurate"),
                .init(title: "Manage notifications", subtitle: "Inbox and class alerts"),
            ]
        )
    }

    static func clientProfile() -> ProfileSnapshot {
        ProfileSnapshot(
            title: "My profile",
            summary: "Account, payments, and studio preferences.",
            items: [
                .init(id: "client-name", label: "Account", value: "Ava Murphy"),
                .init(id: "payments", label: "Payments", value: "Visa ending 2042"),
                .init(id: "studio", label: "Home studio", value: "Current"),
            ],
            actions: [
                .init(title: "Manage payment methods", subtitle: "Billing and plan settings"),
                .init(title: "Edit preferences", subtitle: "Notifications and profile info"),
            ]
        )
    }

    static func ownerEmployees() -> OwnerEmployeesSnapshot {
        OwnerEmployeesSnapshot(
            title: "Employees",
            summary: "Time off, payroll mix, and upcoming leave.",
            metrics: [
                .init(id: "pending", title: "Pending", value: "3", detail: "Need review", tone: .warning),
                .init(id: "approved", title: "Upcoming", value: "5", detail: "Next 30 days", tone: .calm),
                .init(id: "employees", title: "Employees", value: "4", detail: "Paid leave tracked", tone: .active),
                .init(id: "contractors", title: "Contractors", value: "2", detail: "Approval only", tone: .calm),
            ],
            pendingRequests: [
                .init(id: "pending-1", title: "Grace Jones", subtitle: "Holiday • Mar 18 → Mar 20", detail: "3 days requested", badge: "Pending"),
                .init(id: "pending-2", title: "Mia Turner", subtitle: "Sick • Mar 12", detail: "1 day requested", badge: "Pending"),
            ],
            upcomingApproved: [
                .init(id: "approved-1", title: "Poppy Brown", subtitle: "Holiday • Mar 28 → Apr 2", detail: "6 days approved", badge: "Approved"),
            ]
        )
    }

    static func teacherTimeOff() -> TeacherTimeOffSnapshot {
        TeacherTimeOffSnapshot(
            title: "Time Off",
            summary: "Leave balance, sick days, and recent requests.",
            metrics: [
                .init(id: "annual-remaining", title: "Annual leave", value: "14", detail: "days remaining", tone: .active),
                .init(id: "annual-used", title: "Used", value: "6", detail: "days this year", tone: .calm),
                .init(id: "sick-remaining", title: "Sick days", value: "4", detail: "paid days left", tone: .active),
                .init(id: "requests", title: "Requests", value: "3", detail: "recent activity", tone: .warning),
            ],
            requests: [
                .init(id: "teacher-timeoff-1", title: "Holiday", subtitle: "Mar 18 → Mar 20", detail: "3 days • Approved", badge: "Approved"),
                .init(id: "teacher-timeoff-2", title: "Sick", subtitle: "Feb 26", detail: "1 day • Completed", badge: "Approved"),
                .init(id: "teacher-timeoff-3", title: "Other", subtitle: "Apr 9", detail: "0.5 days • Pending", badge: "Pending"),
            ]
        )
    }
}
