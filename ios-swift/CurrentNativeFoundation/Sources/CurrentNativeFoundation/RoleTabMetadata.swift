import Foundation

public struct RoleTabMetadata: Equatable, Sendable {
    public let tab: RootTab
    public let title: String
    public let activeSystemImage: String
    public let inactiveSystemImage: String

    public init(tab: RootTab, title: String, activeSystemImage: String, inactiveSystemImage: String) {
        self.tab = tab
        self.title = title
        self.activeSystemImage = activeSystemImage
        self.inactiveSystemImage = inactiveSystemImage
    }
}

public enum RoleTabMetadataFactory {
    public static func metadata(for workspace: RoleWorkspace) -> [RoleTabMetadata] {
        workspace.tabs.map { tab in
            switch tab {
            case .schedule:
                return RoleTabMetadata(tab: tab, title: "Schedule", activeSystemImage: "calendar.circle.fill", inactiveSystemImage: "calendar")
            case .reports:
                return RoleTabMetadata(tab: tab, title: "Reports", activeSystemImage: "chart.bar.fill", inactiveSystemImage: "chart.bar")
            case .inbox:
                return RoleTabMetadata(tab: tab, title: "Inbox", activeSystemImage: "bubble.left.and.bubble.right.fill", inactiveSystemImage: "bubble.left.and.bubble.right")
            case .workspace:
                return RoleTabMetadata(tab: tab, title: "Workspace", activeSystemImage: "square.grid.2x2.fill", inactiveSystemImage: "square.grid.2x2")
            case .profile:
                return RoleTabMetadata(tab: tab, title: "Profile", activeSystemImage: "person.crop.circle.fill", inactiveSystemImage: "person.crop.circle")
            case .growthAcademy:
                return RoleTabMetadata(tab: tab, title: "Growth", activeSystemImage: "sparkles", inactiveSystemImage: "sparkles")
            case .classFlows:
                return RoleTabMetadata(tab: tab, title: "Flows", activeSystemImage: "play.square.fill", inactiveSystemImage: "play.square")
            case .bookings:
                return RoleTabMetadata(tab: tab, title: "Bookings", activeSystemImage: "calendar.badge.plus.fill", inactiveSystemImage: "calendar.badge.plus")
            case .vault:
                return RoleTabMetadata(tab: tab, title: "Vault", activeSystemImage: "rectangle.stack.fill", inactiveSystemImage: "rectangle.stack")
            case .plans:
                return RoleTabMetadata(tab: tab, title: "Plans", activeSystemImage: "creditcard.fill", inactiveSystemImage: "creditcard")
            }
        }
    }
}
