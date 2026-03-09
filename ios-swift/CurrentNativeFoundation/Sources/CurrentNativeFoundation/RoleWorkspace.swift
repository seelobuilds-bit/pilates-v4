import Foundation

public enum AppRole: String, Codable, CaseIterable, Sendable {
    case owner = "OWNER"
    case teacher = "TEACHER"
    case client = "CLIENT"
}

public enum RootTab: String, CaseIterable, Sendable {
    case schedule
    case reports
    case inbox
    case workspace
    case profile
    case growthAcademy
    case classFlows
    case bookings
    case vault
    case plans
}

public struct RoleWorkspace: Equatable, Sendable {
    public let role: AppRole
    public let tabs: [RootTab]

    public init(role: AppRole, tabs: [RootTab]) {
        self.role = role
        self.tabs = tabs
    }
}

public enum RoleWorkspaceFactory {
    public static func make(role: AppRole) -> RoleWorkspace {
        switch role {
        case .owner:
            return RoleWorkspace(role: role, tabs: [.schedule, .reports, .inbox, .workspace, .profile])
        case .teacher:
            return RoleWorkspace(role: role, tabs: [.schedule, .growthAcademy, .classFlows, .workspace, .profile])
        case .client:
            return RoleWorkspace(role: role, tabs: [.bookings, .vault, .inbox, .plans, .profile])
        }
    }
}
