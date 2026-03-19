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
                summary: "See what’s happening right now and what’s coming up next.",
                metrics: [
                    .init(title: "Live", value: "Now", detail: "Classes running"),
                    .init(title: "Coming up", value: "Today", detail: "What’s next"),
                    .init(title: "Actions", value: "Ready", detail: "Jump in fast"),
                ],
                actions: [
                    .init(title: "Your day at a glance", subtitle: "See what’s on without digging"),
                    .init(title: "What’s live now", subtitle: "Classes running right this second"),
                    .init(title: "Make changes quickly", subtitle: "Add, edit, or swap in seconds"),
                ]
            )
        case (.owner, .reports):
            return ScreenBlueprint(
                title: "Today’s numbers",
                eyebrow: "Reports",
                summary: "How your studio is doing today.",
                metrics: [
                    .init(title: "Revenue", value: "Today", detail: "What you’ve earned"),
                    .init(title: "Bookings", value: "Today", detail: "Classes filled"),
                    .init(title: "Occupancy", value: "Live", detail: "How full your classes are"),
                ],
                actions: [
                    .init(title: "Cancellations", subtitle: "Spot them early"),
                    .init(title: "Upcoming classes", subtitle: "What’s still to come"),
                    .init(title: "Dig deeper", subtitle: "Tap into the full picture"),
                ]
            )
        case (.owner, .inbox):
            return ScreenBlueprint(
                title: "Conversations",
                eyebrow: "Inbox",
                summary: "Your latest messages — newest first.",
                metrics: [],
                actions: [
                    .init(title: "New messages first", subtitle: "Never miss anything important"),
                    .init(title: "All your threads", subtitle: "Everything in one place"),
                    .init(title: "Reply fast", subtitle: "Get back to people quickly"),
                ]
            )
        case (.owner, .workspace):
            return ScreenBlueprint(
                title: "Workspace",
                eyebrow: "Your tools",
                summary: "Everything you need, all in one place.",
                metrics: [],
                actions: [
                    .init(title: "All your tools", subtitle: "Quick access to everything"),
                    .init(title: "Studio admin", subtitle: "Classes, teachers, clients, locations"),
                    .init(title: "Grow your business", subtitle: "Marketing, store, leaderboards"),
                ]
            )
        case (.owner, .profile):
            return ScreenBlueprint(
                title: "Your profile",
                eyebrow: "Profile",
                summary: "Your account and studio settings.",
                metrics: [],
                actions: [
                    .init(title: "Your account", subtitle: "The basics about you"),
                    .init(title: "Studio settings", subtitle: "Branding, support, integrations"),
                    .init(title: "Preferences", subtitle: "Notifications and how things work"),
                ]
            )
        case (.teacher, .schedule):
            return ScreenBlueprint(
                title: "Teaching today",
                eyebrow: "Schedule",
                summary: "Your classes for today, ready to go.",
                metrics: [
                    .init(title: "Today", value: "Live", detail: "Your teaching day"),
                    .init(title: "Classes", value: "Upcoming", detail: "What’s next"),
                ],
                actions: [
                    .init(title: "Your day", subtitle: "Jump straight to what matters"),
                    .init(title: "Class details", subtitle: "Clients, notes, and anything to know"),
                    .init(title: "Built for you", subtitle: "Made for your daily flow"),
                ]
            )
        case (.teacher, .growthAcademy):
            return ScreenBlueprint(
                title: "Keep growing",
                eyebrow: "Growth Academy",
                summary: "Pick up where you left off and keep building your skills.",
                metrics: [],
                actions: [
                    .init(title: "Continue learning", subtitle: "Pick up right where you stopped"),
                    .init(title: "Recommended for you", subtitle: "Content that fits your journey"),
                    .init(title: "Browse everything", subtitle: "Explore the full library"),
                ]
            )
        case (.teacher, .classFlows):
            return ScreenBlueprint(
                title: "Class flows",
                eyebrow: "Library",
                summary: "Find the perfect flow for your next class.",
                metrics: [],
                actions: [
                    .init(title: "Search", subtitle: "Find exactly what you need"),
                    .init(title: "By category", subtitle: "Reformer, Mat, Tower, and more"),
                    .init(title: "Browse all", subtitle: "See everything available"),
                ]
            )
        case (.teacher, .workspace):
            return ScreenBlueprint(
                title: "Workspace",
                eyebrow: "Your tools",
                summary: "Your toolkit beyond the schedule.",
                metrics: [],
                actions: [
                    .init(title: "All your extras", subtitle: "Everything else you need"),
                    .init(title: "More tools", subtitle: "Leaderboards, inbox, pay"),
                ]
            )
        case (.teacher, .profile):
            return ScreenBlueprint(
                title: "My profile",
                eyebrow: "Profile",
                summary: "Your account and teaching preferences.",
                metrics: [],
                actions: [
                    .init(title: "Availability", subtitle: "Let the studio know when you’re free"),
                    .init(title: "Account", subtitle: "Your details and preferences"),
                ]
            )
        case (.client, .bookings):
            return ScreenBlueprint(
                title: "Bookings",
                eyebrow: "Your classes",
                summary: "See what you’ve booked and find your next class.",
                metrics: [
                    .init(title: "Upcoming", value: "First", detail: "What you’ve got booked"),
                    .init(title: "Book next", value: "Below", detail: "Find your next class"),
                ],
                actions: [
                    .init(title: "Your upcoming classes", subtitle: "Manage what’s booked"),
                    .init(title: "Available classes", subtitle: "Find and book your next one"),
                    .init(title: "Book in one tap", subtitle: "Quick and easy"),
                ]
            )
        case (.client, .vault):
            return ScreenBlueprint(
                title: "Vault",
                eyebrow: "On demand",
                summary: "Keep going with your courses or discover something new.",
                metrics: [],
                actions: [
                    .init(title: "Pick up where you left off", subtitle: "Continue your journey"),
                    .init(title: "Featured", subtitle: "Handpicked content for you"),
                    .init(title: "Browse all", subtitle: "Explore the full library"),
                ]
            )
        case (.client, .inbox):
            return ScreenBlueprint(
                title: "Inbox",
                eyebrow: "Messages",
                summary: "Chat with your studio.",
                metrics: [],
                actions: [
                    .init(title: "Your conversations", subtitle: "All your messages in one place"),
                    .init(title: "Reply quickly", subtitle: "Get back to your studio fast"),
                ]
            )
        case (.client, .plans):
            return ScreenBlueprint(
                title: "Plans",
                eyebrow: "Your membership",
                summary: "Your plan, credits, and membership details.",
                metrics: [
                    .init(title: "Credits", value: "First", detail: "What you’ve got to spend"),
                    .init(title: "Your plan", value: "Active", detail: "Membership details"),
                ],
                actions: [
                    .init(title: "Plan status", subtitle: "See where you stand"),
                    .init(title: "Your credits", subtitle: "How many you have left"),
                    .init(title: "Manage your plan", subtitle: "Renew, change, or cancel"),
                ]
            )
        case (.client, .profile):
            return ScreenBlueprint(
                title: "My profile",
                eyebrow: "Profile",
                summary: "Your account and payment details.",
                metrics: [],
                actions: [
                    .init(title: "Account", subtitle: "Your personal details"),
                    .init(title: "Payments", subtitle: "How you pay for classes"),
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
