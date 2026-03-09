import Foundation

public struct ScreenHeroMetric: Equatable, Sendable {
    public let title: String
    public let value: String
    public let detail: String

    public init(title: String, value: String, detail: String) {
        self.title = title
        self.value = value
        self.detail = detail
    }
}

public struct ScreenActionItem: Equatable, Sendable {
    public let title: String
    public let subtitle: String

    public init(title: String, subtitle: String) {
        self.title = title
        self.subtitle = subtitle
    }
}

public struct ScreenBlueprint: Equatable, Sendable {
    public let title: String
    public let eyebrow: String
    public let summary: String
    public let metrics: [ScreenHeroMetric]
    public let actions: [ScreenActionItem]

    public init(title: String, eyebrow: String, summary: String, metrics: [ScreenHeroMetric], actions: [ScreenActionItem]) {
        self.title = title
        self.eyebrow = eyebrow
        self.summary = summary
        self.metrics = metrics
        self.actions = actions
    }
}

public enum NativeScreenBlueprintFactory {
    public static func blueprint(for role: AppRole, tab: RootTab) -> ScreenBlueprint {
        switch (role, tab) {
        case (.owner, .schedule):
            return ScreenBlueprint(
                title: "Today",
                eyebrow: "Schedule",
                summary: "Operational view first. Owners land on what is running now, what is next, and what needs intervention today.",
                metrics: [
                    .init(title: "Live classes", value: "Now", detail: "See what is running"),
                    .init(title: "Upcoming", value: "Today", detail: "Next classes"),
                    .init(title: "Changes", value: "Fast", detail: "Quick actions"),
                ],
                actions: [
                    .init(title: "Day view first", subtitle: "Calendar-led, not list-led"),
                    .init(title: "Now / next rail", subtitle: "Operational visibility without drilling in"),
                    .init(title: "Quick add/edit", subtitle: "Owner actions surfaced above the fold"),
                ]
            )
        case (.owner, .reports):
            return ScreenBlueprint(
                title: "Today’s numbers",
                eyebrow: "Reports",
                summary: "Top business metrics above the fold with immediate operational context.",
                metrics: [
                    .init(title: "Revenue", value: "Today", detail: "Primary metric"),
                    .init(title: "Bookings", value: "Today", detail: "Operational throughput"),
                    .init(title: "Occupancy", value: "Live", detail: "Attendance / fill"),
                ],
                actions: [
                    .init(title: "Cancellations", subtitle: "Visible immediately"),
                    .init(title: "Upcoming classes", subtitle: "Remaining schedule today"),
                    .init(title: "Actionable drill-downs", subtitle: "Tap into deeper reports"),
                ]
            )
        case (.owner, .inbox):
            return ScreenBlueprint(
                title: "Conversations",
                eyebrow: "Inbox",
                summary: "Most recent and unread conversations first, designed for fast triage.",
                metrics: [],
                actions: [
                    .init(title: "Unread first", subtitle: "Recent threads float to top"),
                    .init(title: "Simple thread list", subtitle: "No split view complexity on iPhone"),
                    .init(title: "Fast replies", subtitle: "Thread -> compose -> back to list"),
                ]
            )
        case (.owner, .workspace):
            return ScreenBlueprint(
                title: "Workspace",
                eyebrow: "Modules",
                summary: "Everything else lives here in a simple module grid, not in the bottom navigation.",
                metrics: [],
                actions: [
                    .init(title: "Simple module grid", subtitle: "No nested complexity at root"),
                    .init(title: "Admin tools", subtitle: "Classes, teachers, clients, locations"),
                    .init(title: "Business tools", subtitle: "Marketing, store, leaderboards, employees"),
                ]
            )
        case (.owner, .profile):
            return ScreenBlueprint(
                title: "Studio profile",
                eyebrow: "Profile",
                summary: "Account state, studio settings summary, and core brand controls.",
                metrics: [],
                actions: [
                    .init(title: "Account summary", subtitle: "Owner identity and role"),
                    .init(title: "Studio settings", subtitle: "Branding, support, integrations"),
                    .init(title: "Operational settings", subtitle: "Notifications and preferences"),
                ]
            )
        case (.teacher, .schedule):
            return ScreenBlueprint(
                title: "Teaching today",
                eyebrow: "Schedule",
                summary: "Teachers land on the day view of their teaching schedule and class context.",
                metrics: [
                    .init(title: "Today", value: "Live", detail: "Teaching schedule first"),
                    .init(title: "Classes", value: "Upcoming", detail: "What is next"),
                ],
                actions: [
                    .init(title: "Day view first", subtitle: "No extra navigation to reach teaching schedule"),
                    .init(title: "Class context", subtitle: "Quick access to clients, notes, health flags"),
                    .init(title: "Teaching focus", subtitle: "Built for daily use"),
                ]
            )
        case (.teacher, .growthAcademy):
            return ScreenBlueprint(
                title: "Keep growing",
                eyebrow: "Growth Academy",
                summary: "Resume where the teacher left off, then surface relevant training content.",
                metrics: [],
                actions: [
                    .init(title: "Continue card first", subtitle: "Progress before catalogue"),
                    .init(title: "Recommended tracks", subtitle: "Relevant training surfaced next"),
                    .init(title: "Simple library below", subtitle: "No clutter"),
                ]
            )
        case (.teacher, .classFlows):
            return ScreenBlueprint(
                title: "Class flows",
                eyebrow: "Library",
                summary: "The core browse screen with search and category access near the top.",
                metrics: [],
                actions: [
                    .init(title: "Search first", subtitle: "Fast retrieval"),
                    .init(title: "Categories near top", subtitle: "Reformer, Mat, Tower, etc."),
                    .init(title: "Browse library", subtitle: "Preview and continue states"),
                ]
            )
        case (.teacher, .workspace):
            return ScreenBlueprint(
                title: "Workspace",
                eyebrow: "Modules",
                summary: "Everything outside the core daily teacher loop lives here.",
                metrics: [],
                actions: [
                    .init(title: "Simple module list", subtitle: "Low friction access to everything else"),
                    .init(title: "Secondary tools", subtitle: "Leaderboards, inbox extras, payments"),
                ]
            )
        case (.teacher, .profile):
            return ScreenBlueprint(
                title: "My profile",
                eyebrow: "Profile",
                summary: "Personal settings, availability, and account controls.",
                metrics: [],
                actions: [
                    .init(title: "Availability", subtitle: "Teacher-specific settings surfaced"),
                    .init(title: "Account", subtitle: "Profile and preferences"),
                ]
            )
        case (.client, .bookings):
            return ScreenBlueprint(
                title: "Bookings",
                eyebrow: "Book and manage",
                summary: "Upcoming bookings first, then available classes to book next.",
                metrics: [
                    .init(title: "Upcoming", value: "First", detail: "What have I got booked"),
                    .init(title: "Book next", value: "Second", detail: "Available classes below"),
                ],
                actions: [
                    .init(title: "Upcoming rail", subtitle: "Manage current bookings quickly"),
                    .init(title: "Available classes", subtitle: "Book from the same screen"),
                    .init(title: "One-tap booking flow", subtitle: "No buried entry point"),
                ]
            )
        case (.client, .vault):
            return ScreenBlueprint(
                title: "Vault",
                eyebrow: "Library",
                summary: "Continue and featured content first, then the broader library.",
                metrics: [],
                actions: [
                    .init(title: "Continue where relevant", subtitle: "Resume quickly"),
                    .init(title: "Featured content", subtitle: "Discovery above the fold"),
                    .init(title: "Library browse", subtitle: "Simple and clean"),
                ]
            )
        case (.client, .inbox):
            return ScreenBlueprint(
                title: "Inbox",
                eyebrow: "Messages",
                summary: "Thread list first, simple messaging flow.",
                metrics: [],
                actions: [
                    .init(title: "Thread list", subtitle: "Recent conversations first"),
                    .init(title: "Direct reply", subtitle: "Minimal friction messaging"),
                ]
            )
        case (.client, .plans):
            return ScreenBlueprint(
                title: "Plans",
                eyebrow: "Memberships and credits",
                summary: "Current plan, available credits, and membership state first.",
                metrics: [
                    .init(title: "Credits", value: "First", detail: "Always visible"),
                    .init(title: "Current plan", value: "Active", detail: "Membership status"),
                ],
                actions: [
                    .init(title: "Plan state", subtitle: "Active, cancelling, expired"),
                    .init(title: "Credits first", subtitle: "Core utility for bookings"),
                    .init(title: "Renewal controls", subtitle: "Manage plan directly"),
                ]
            )
        case (.client, .profile):
            return ScreenBlueprint(
                title: "My profile",
                eyebrow: "Profile",
                summary: "Account, settings, and payment info.",
                metrics: [],
                actions: [
                    .init(title: "Account", subtitle: "Personal profile and preferences"),
                    .init(title: "Payments", subtitle: "Stored methods and billing info"),
                ]
            )
        default:
            return ScreenBlueprint(
                title: "Workspace",
                eyebrow: "Current",
                summary: "Shared fallback blueprint.",
                metrics: [],
                actions: []
            )
        }
    }
}
