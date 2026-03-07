import { Tabs } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName, getStudioPrimaryColor, getStudioThemeColors } from "@/src/lib/theme"

export default function AppLayout() {
  const { user, bootstrap } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const themeColors = getStudioThemeColors()
  const studioName = getStudioAppDisplayName(
    bootstrap?.studio?.name || user?.studio?.name || mobileConfig.studioName
  )
  const insets = useSafeAreaInsets()
  const tabBarBottomPadding = Math.max(8, insets.bottom)

  return (
    <Tabs
      screenOptions={{
        sceneStyle: { backgroundColor: themeColors.canvas },
        headerStyle: {
          backgroundColor: themeColors.surface,
        },
        headerShadowVisible: false,
        headerTintColor: themeColors.text,
        headerTitleStyle: {
          fontWeight: "700",
          color: themeColors.text,
        },
        tabBarActiveTintColor: primaryColor,
        tabBarInactiveTintColor: themeColors.textSubtle,
        tabBarStyle: {
          backgroundColor: themeColors.surface,
          borderTopColor: themeColors.border,
          borderTopWidth: 1,
          height: 54 + tabBarBottomPadding,
          paddingBottom: tabBarBottomPadding,
          paddingTop: 8,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        tabBarLabelStyle: {
          fontWeight: "600",
          fontSize: 12,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          headerTitle: studioName,
          tabBarIcon: ({ color, size }) => <Ionicons name="home" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: "Schedule",
          tabBarIcon: ({ color, size }) => <Ionicons name="calendar" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="schedule/[sessionId]"
        options={{
          title: "Session",
          href: null,
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: "Inbox",
          tabBarIcon: ({ color, size }) => <Ionicons name="chatbubble-ellipses" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="workspace"
        options={{
          title: "More",
          tabBarIcon: ({ color, size }) => <Ionicons name="grid" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: "Reports",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="bar-chart" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="reports/[metricId]"
        options={{
          title: "Metric",
          href: null,
        }}
      />
      <Tabs.Screen
        name="people"
        options={{
          title: "Clients",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="people" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="people/[clientId]"
        options={{
          title: "Client",
          href: null,
        }}
      />
      <Tabs.Screen
        name="classes"
        options={{
          title: "Classes",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="grid" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="classes/[classTypeId]"
        options={{
          title: "Class",
          href: null,
        }}
      />
      <Tabs.Screen
        name="class-flows"
        options={{
          title: "Class Flows",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="play-circle" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="class-flows/[contentId]"
        options={{
          title: "Flow Content",
          href: null,
        }}
      />
      <Tabs.Screen
        name="teachers"
        options={{
          title: "Teachers",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="school" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="teachers/[teacherId]"
        options={{
          title: "Teacher",
          href: null,
        }}
      />
      <Tabs.Screen
        name="locations"
        options={{
          title: "Locations",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="location" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="locations/[locationId]"
        options={{
          title: "Location",
          href: null,
        }}
      />
      <Tabs.Screen
        name="invoices"
        options={{
          title: "Invoices",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="receipt" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="invoices/[invoiceId]"
        options={{
          title: "Invoice",
          href: null,
        }}
      />
      <Tabs.Screen
        name="payments"
        options={{
          title: "Payments",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="card" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="payments/[paymentId]"
        options={{
          title: "Payment",
          href: null,
        }}
      />
      <Tabs.Screen
        name="store"
        options={{
          title: "Store",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="bag-handle" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="store/[productId]"
        options={{
          title: "Store Product",
          href: null,
        }}
      />
      <Tabs.Screen
        name="vault"
        options={{
          title: "The Vault",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="folder-open" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="vault/[courseId]"
        options={{
          title: "Vault Course",
          href: null,
        }}
      />
      <Tabs.Screen
        name="community"
        options={{
          title: "Community",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="chatbubbles" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="marketing"
        options={{
          title: "Marketing",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="megaphone" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="marketing/[campaignId]"
        options={{
          title: "Campaign",
          href: null,
        }}
      />
      <Tabs.Screen
        name="marketing/automations/[automationId]"
        options={{
          title: "Automation",
          href: null,
        }}
      />
      <Tabs.Screen
        name="social"
        options={{
          title: "Social",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="images" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="social/flows/[flowId]"
        options={{
          title: "Social Flow",
          href: null,
        }}
      />
      <Tabs.Screen
        name="leaderboards"
        options={{
          title: "Leaderboards",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="trophy" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="leaderboards/[leaderboardId]"
        options={{
          title: "Leaderboard",
          href: null,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, size }) => <Ionicons name="person" color={color} size={size} />,
        }}
      />
    </Tabs>
  )
}
