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
        make(
            role: role,
            features: FeatureAvailability(
                invoicesEnabled: true,
                employeesEnabled: false,
                timeOffEnabled: true,
                marketingEnabled: true,
                vaultEnabled: true,
                storeEnabled: false,
                leaderboardsEnabled: true
            )
        )
    }

    public static func make(role: AppRole, features: FeatureAvailability) -> RoleWorkspace {
        switch role {
        case .owner:
            var tabs: [RootTab] = [.schedule]
            if features.reportsEnabled {
                tabs.append(.reports)
            }
            if features.inboxEnabled {
                tabs.append(.inbox)
            }
            tabs.append(contentsOf: [.workspace, .profile])
            return RoleWorkspace(role: role, tabs: tabs)
        case .teacher:
            var tabs: [RootTab] = [.schedule]
            if features.teacherReportsEnabled {
                tabs.append(.reports)
            }
            if features.socialEnabled || features.communityEnabled {
                tabs.append(.growthAcademy)
            }
            if features.classFlowsEnabled {
                tabs.append(.classFlows)
            }
            tabs.append(contentsOf: [.workspace, .profile])
            return RoleWorkspace(role: role, tabs: tabs)
        case .client:
            var tabs: [RootTab] = [.bookings]
            if features.vaultEnabled {
                tabs.append(.vault)
            }
            if features.inboxEnabled {
                tabs.append(.inbox)
            }
            tabs.append(contentsOf: [.plans, .profile])
            return RoleWorkspace(role: role, tabs: tabs)
        }
    }
}
