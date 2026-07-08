import Foundation

public enum NativeWorkspaceFactory {
    public static func snapshot(for role: AppRole, features: FeatureAvailability) -> WorkspaceSnapshot {
        switch role {
        case .owner:
            var modules: [NativeModuleCard] = [
                .init(id: "clients", title: "Clients", subtitle: "Your people", systemImage: "person.3.fill"),
                .init(id: "teachers", title: "Teachers", subtitle: "Your team", systemImage: "person.badge.key.fill"),
                .init(id: "classes", title: "Classes", subtitle: "What you offer", systemImage: "square.grid.3x2.fill"),
                .init(id: "locations", title: "Locations", subtitle: "Where it happens", systemImage: "mappin.circle.fill"),
            ]

            if features.marketingEnabled {
                modules.append(.init(id: "marketing", title: "Marketing", subtitle: "Reach more people", systemImage: "megaphone.fill"))
            }
            if features.storeEnabled {
                modules.append(.init(id: "store", title: "Store", subtitle: "Merch and products", systemImage: "bag.fill"))
            }
            if features.leaderboardsEnabled {
                modules.append(.init(id: "leaderboards", title: "Leaderboards", subtitle: "See who's on top", systemImage: "trophy.fill"))
            }
            if features.employeesEnabled || features.timeOffEnabled {
                modules.append(.init(id: "employees", title: "Employees", subtitle: "Time off and pay", systemImage: "briefcase.fill"))
            }
            if features.invoicesEnabled {
                modules.append(.init(id: "invoices", title: "Invoices", subtitle: "Teacher pay runs", systemImage: "doc.text.fill"))
            }
            if features.vaultEnabled {
                modules.append(.init(id: "vault", title: "Vault", subtitle: "Courses and content", systemImage: "rectangle.stack.fill"))
            }

            return WorkspaceSnapshot(
                title: "Workspace",
                summary: "Everything you need, all in one place.",
                modules: modules
            )

        case .teacher:
            var modules: [NativeModuleCard] = []
            modules.append(.init(id: "clients", title: "Clients", subtitle: "Profiles and recent visits", systemImage: "person.3.fill"))
            if features.teacherInboxEnabled {
                modules.append(.init(id: "teacher-inbox", title: "Inbox", subtitle: "Your messages", systemImage: "bubble.left.and.bubble.right.fill"))
            }
            if features.leaderboardsEnabled {
                modules.append(.init(id: "leaderboards", title: "Leaderboards", subtitle: "See how you're doing", systemImage: "trophy.fill"))
            }
            if features.vaultEnabled {
                modules.append(.init(id: "teacher-vault", title: "Vault", subtitle: "Courses and resources", systemImage: "rectangle.stack.fill"))
            }
            if features.invoicesEnabled {
                modules.append(.init(id: "teacher-invoices", title: "Invoices", subtitle: "Your earnings", systemImage: "creditcard.fill"))
            }
            if features.timeOffEnabled {
                modules.append(.init(id: "teacher-timeoff", title: "Time Off", subtitle: "Book time away", systemImage: "calendar.badge.clock"))
            }

            return WorkspaceSnapshot(
                title: "Workspace",
                summary: "Your toolkit beyond the schedule.",
                modules: modules
            )

        case .client:
            var modules: [NativeModuleCard] = []
            if features.vaultEnabled {
                modules.append(.init(id: "client-vault", title: "Vault", subtitle: "On-demand classes", systemImage: "play.rectangle.fill"))
            }
            if features.storeEnabled {
                modules.append(.init(id: "client-store", title: "Store", subtitle: "Merch and extras", systemImage: "bag.fill"))
            }
            if features.leaderboardsEnabled {
                modules.append(.init(id: "client-leaderboards", title: "Leaderboards", subtitle: "Challenges and rankings", systemImage: "trophy.fill"))
            }
            return WorkspaceSnapshot(
                title: "Workspace",
                summary: "More from your studio.",
                modules: modules
            )
        }
    }
}
