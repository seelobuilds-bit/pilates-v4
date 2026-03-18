import Foundation

public enum NativeWorkspaceFactory {
    public static func snapshot(for role: AppRole, features: FeatureAvailability) -> WorkspaceSnapshot {
        switch role {
        case .owner:
            var modules: [NativeModuleCard] = [
                .init(id: "clients", title: "Clients", subtitle: "Profiles, notes, credits", systemImage: "person.3.fill"),
                .init(id: "teachers", title: "Teachers", subtitle: "Team, reports, invoices", systemImage: "person.badge.key.fill"),
                .init(id: "classes", title: "Classes", subtitle: "Class types and settings", systemImage: "square.grid.3x2.fill"),
                .init(id: "locations", title: "Locations", subtitle: "Studios and rooms", systemImage: "mappin.circle.fill"),
            ]

            if features.marketingEnabled {
                modules.append(.init(id: "marketing", title: "Marketing", subtitle: "Campaigns and automations", systemImage: "megaphone.fill"))
            }
            if features.storeEnabled {
                modules.append(.init(id: "store", title: "Store", subtitle: "Products and fulfilment", systemImage: "bag.fill"))
            }
            if features.leaderboardsEnabled {
                modules.append(.init(id: "leaderboards", title: "Leaderboards", subtitle: "Studio and teacher performance", systemImage: "trophy.fill"))
            }
            if features.employeesEnabled || features.timeOffEnabled {
                modules.append(.init(id: "employees", title: "Employees", subtitle: "Time off and payroll", systemImage: "briefcase.fill"))
            }
            if features.invoicesEnabled {
                modules.append(.init(id: "invoices", title: "Invoices", subtitle: "Teacher billing and approvals", systemImage: "doc.text.fill"))
            }
            if features.vaultEnabled {
                modules.append(.init(id: "vault", title: "Vault", subtitle: "Courses and digital products", systemImage: "rectangle.stack.fill"))
            }

            return WorkspaceSnapshot(
                title: "Workspace",
                summary: "Everything else lives here in a clean module grid.",
                modules: modules
            )

        case .teacher:
            var modules: [NativeModuleCard] = []
            if features.teacherInboxEnabled {
                modules.append(.init(id: "teacher-inbox", title: "Inbox", subtitle: "Messages and conversations", systemImage: "bubble.left.and.bubble.right.fill"))
            }
            modules.append(.init(id: "leaderboards", title: "Leaderboards", subtitle: "Performance and competitions", systemImage: "trophy.fill"))
            if features.vaultEnabled {
                modules.append(.init(id: "teacher-vault", title: "Vault", subtitle: "Teacher content access", systemImage: "rectangle.stack.fill"))
            }
            if features.invoicesEnabled {
                modules.append(.init(id: "teacher-invoices", title: "Invoices", subtitle: "Earnings and billing", systemImage: "creditcard.fill"))
            }
            if features.timeOffEnabled {
                modules.append(.init(id: "teacher-timeoff", title: "Time Off", subtitle: "Requests and approvals", systemImage: "calendar.badge.clock"))
            }

            return WorkspaceSnapshot(
                title: "Workspace",
                summary: "Secondary tools for the teaching workflow.",
                modules: modules
            )

        case .client:
            var modules: [NativeModuleCard] = []
            if features.vaultEnabled {
                modules.append(.init(id: "client-vault", title: "Vault", subtitle: "On-demand movement content", systemImage: "play.rectangle.fill"))
            }
            if features.storeEnabled {
                modules.append(.init(id: "client-store", title: "Store", subtitle: "Products and bundles", systemImage: "bag.fill"))
            }
            if features.leaderboardsEnabled {
                modules.append(.init(id: "client-leaderboards", title: "Leaderboards", subtitle: "Challenges and rankings", systemImage: "trophy.fill"))
            }
            return WorkspaceSnapshot(
                title: "Workspace",
                summary: "Client extras and secondary modules.",
                modules: modules
            )
        }
    }
}
