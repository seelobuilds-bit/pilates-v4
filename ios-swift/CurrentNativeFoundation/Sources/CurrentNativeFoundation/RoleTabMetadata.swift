import Foundation

public struct RoleTabMetadata: Equatable, Sendable {
    public let tab: RootTab
    public let title: String
    public let systemImage: String

    public init(tab: RootTab, title: String, systemImage: String) {
        self.tab = tab
        self.title = title
        self.systemImage = systemImage
    }
}

public enum RoleTabMetadataFactory {
    public static func metadata(for workspace: RoleWorkspace) -> [RoleTabMetadata] {
        workspace.tabs.map { tab in
            switch tab {
            case .schedule:
                return RoleTabMetadata(tab: tab, title: "Schedule", systemImage: "calendar")
            case .reports:
                return RoleTabMetadata(tab: tab, title: "Reports", systemImage: "chart.bar.fill")
            case .inbox:
                return RoleTabMetadata(tab: tab, title: "Inbox", systemImage: "bubble.left.and.bubble.right.fill")
            case .workspace:
                return RoleTabMetadata(tab: tab, title: "Workspace", systemImage: "square.grid.2x2.fill")
            case .profile:
                return RoleTabMetadata(tab: tab, title: "Profile", systemImage: "person.crop.circle")
            case .growthAcademy:
                return RoleTabMetadata(tab: tab, title: "Growth", systemImage: "sparkles")
            case .classFlows:
                return RoleTabMetadata(tab: tab, title: "Flows", systemImage: "play.square.fill")
            case .bookings:
                return RoleTabMetadata(tab: tab, title: "Bookings", systemImage: "calendar.badge.plus")
            case .vault:
                return RoleTabMetadata(tab: tab, title: "Vault", systemImage: "rectangle.stack.fill")
            case .plans:
                return RoleTabMetadata(tab: tab, title: "Plans", systemImage: "creditcard.fill")
            }
        }
    }
}
