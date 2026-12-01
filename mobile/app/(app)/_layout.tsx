import { Tabs, router } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { Pressable, View } from "react-native"
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { ViewingAsBanner } from "@/src/components/view-switch"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName, getStudioPrimaryColor, getStudioThemeColors, withOpacity } from "@/src/lib/theme"
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs"
import { MemberAppGate } from "@/src/components/member/member-app"
import { MemberTabBar } from "@/src/components/member/member-tab-bar"
import { isMemberNewLook, memberTabBarSpace } from "@/src/components/member/member-theme"
import { StaffTabBar } from "@/src/components/staff/staff-tab-bar"
import { BreezeProvider } from "@/src/components/staff/breeze"
import { isStaffNewLook, staffTabBarSpace } from "@/src/components/staff/staff-theme"
import { useAndroidKeyboardInset } from "@/src/hooks/use-android-keyboard-inset"

function isOwner(role: string | undefined | null) {
  return role === "OWNER"
}

function isTeacher(role: string | undefined | null) {
  return role === "TEACHER"
}

function isClient(role: string | undefined | null) {
  return role === "CLIENT"
}

export default function AppLayout() {
  const { user, bootstrap, token, viewingAs } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const themeColors = getStudioThemeColors()
  const studioName = getStudioAppDisplayName(
    bootstrap?.studio?.name || user?.studio?.name || mobileConfig.studioName
  )
  const insets = useSafeAreaInsets()
  const role = user?.role
  const features = bootstrap?.features
  const tabBarBottomPadding = Math.max(10, insets.bottom)
  const floatingBackground = withOpacity(themeColors.surface, 0.94)
  // The new member look (studio switch, members only). Off = every option below is as before.
  const memberLook = isMemberNewLook(role, bootstrap)
  // While the keyboard is up the floating bars step aside, so screens don't keep room for them.
  const keyboardUp = useAndroidKeyboardInset() > 0
  const memberScene = { sceneStyle: { backgroundColor: themeColors.canvas, paddingBottom: keyboardUp ? 0 : memberTabBarSpace(insets.bottom) - 24 } }
  // The new team look (studio switch, owners and instructors). Off = every option below is as before.
  const staffLook = isStaffNewLook(role, bootstrap)
  // Its own screens draw their own top; the screens it keeps sit above the floating bar with a way back.
  const staffOwn = { headerShown: false }
  const staffBack = (fallback: string) => ({
    sceneStyle: { backgroundColor: themeColors.canvas, paddingBottom: keyboardUp ? 0 : staffTabBarSpace(insets.bottom) - 24 },
    headerLeft: () => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={12}
        style={{ paddingHorizontal: 12, minHeight: 44, justifyContent: "center" }}
        onPress={() => (router.canGoBack() ? router.back() : router.navigate(fallback as never))}
      >
        <Ionicons name="chevron-back" size={24} color={themeColors.text} />
      </Pressable>
    ),
  })
  const staffTab = { sceneStyle: { backgroundColor: themeColors.canvas, paddingBottom: keyboardUp ? 0 : staffTabBarSpace(insets.bottom) - 24 } }
  const staffModule = staffBack("/(app)/workspace")

  return (
    <View style={{ flex: 1, backgroundColor: themeColors.canvas }}>
      <ViewingAsBanner />
      {/* The banner already sits under the status bar, so screens below it must not pad for it again. */}
      <SafeAreaInsetsContext.Provider value={viewingAs ? { ...insets, top: 0 } : insets}>
      <MemberAppGate key={token ? token.slice(-16) : "signed-out"} enabled={memberLook}>
      {/* Breeze, the owner's assistant (new team look only; draws nothing unless the server says it is on). */}
      <BreezeProvider key={token ? `breeze-${token.slice(-16)}` : "breeze-signed-out"} enabled={staffLook && isOwner(role)}>
    <Tabs
      // A new login (owner, or the side they switched to) starts on fresh screens.
      key={token ? token.slice(-16) : "signed-out"}
      {...(memberLook ? { tabBar: (props: BottomTabBarProps) => <MemberTabBar {...props} vaultEnabled={features?.vaultEnabled !== false} /> } : {})}
      {...(staffLook ? { tabBar: (props: BottomTabBarProps) => <StaffTabBar {...props} role={role} features={features} />, backBehavior: "history" as const } : {})}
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
          position: "absolute",
          marginHorizontal: 14,
          bottom: Math.max(10, insets.bottom - 2),
          backgroundColor: floatingBackground,
          borderTopColor: withOpacity(themeColors.border, 0.65),
          borderTopWidth: 1,
          borderWidth: 1,
          borderColor: withOpacity(themeColors.border, 0.55),
          borderRadius: 26,
          height: 54 + tabBarBottomPadding,
          paddingBottom: tabBarBottomPadding,
          paddingTop: 5,
          paddingHorizontal: 8,
          shadowColor: "#000000",
          shadowOpacity: 0.04,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 10 },
          elevation: 3,
        },
        tabBarItemStyle: {
          paddingVertical: 4,
          borderRadius: 18,
        },
        tabBarLabelStyle: {
          fontWeight: "600",
          fontSize: 11,
          marginTop: -1,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          headerTitle: studioName,
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="home" color={color} size={size} />,
          ...(memberLook ? { headerShown: false } : {}),
          ...(staffLook ? staffOwn : {}),
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: isClient(role) ? "Bookings" : "Schedule",
          headerShown: !isClient(role),
          href: isOwner(role) || isTeacher(role) || isClient(role) ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="calendar" color={color} size={size} />,
          ...(memberLook ? { title: "Book" } : {}),
          ...(staffLook ? staffOwn : {}),
        }}
      />
      <Tabs.Screen
        name="schedule/[sessionId]"
        options={{
          title: "Session",
          href: null,
          ...(staffLook ? staffOwn : {}),
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: "Reports",
          href:
            (isOwner(role) && features?.reportsEnabled !== false) ||
            (isTeacher(role) && features?.teacherReportsEnabled !== false)
              ? undefined
              : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="bar-chart" color={color} size={size} />,
          ...(staffLook ? staffOwn : {}),
        }}
      />
      <Tabs.Screen
        name="reports/[metricId]"
        options={{
          title: "Metric",
          href: null,
          ...(staffLook ? staffBack("/(app)/reports") : {}),
        }}
      />
      <Tabs.Screen
        name="vault"
        options={{
          title: "Vault",
          href: isClient(role) && features?.vaultEnabled !== false ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="folder-open" color={color} size={size} />,
          ...(memberLook ? memberScene : {}),
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: "Inbox",
          href:
            ((isOwner(role) || isClient(role)) && features?.inboxEnabled !== false) ||
            (isTeacher(role) && features?.teacherInboxEnabled !== false)
              ? undefined
              : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="chatbubble-ellipses" color={color} size={size} />,
          // New member look: opened from Home's message button, full screen; the screen draws its own top with a way back.
          ...(memberLook ? {
            headerShown: false,
            headerLeft: () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back to home"
                hitSlop={12}
                style={{ paddingHorizontal: 12, minHeight: 44, justifyContent: "center" }}
                onPress={() => router.navigate("/(app)" as never)}
              >
                <Ionicons name="chevron-back" size={24} color={themeColors.text} />
              </Pressable>
            ),
          } : {}),
          ...(staffLook ? staffTab : {}),
        }}
      />
      <Tabs.Screen
        name="workspace"
        options={{
          title: "Workspace",
          href: isOwner(role) || isTeacher(role) ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="grid" color={color} size={size} />,
          ...(staffLook ? staffOwn : {}),
        }}
      />
      <Tabs.Screen
        name="people"
        options={{
          title: "Clients",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="people" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="people/[clientId]"
        options={{
          title: "Client",
          href: null,
          ...(staffLook ? staffBack("/(app)/people") : {}),
        }}
      />
      <Tabs.Screen
        name="classes"
        options={{
          title: "Classes",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="grid" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="classes/[classTypeId]"
        options={{
          title: "Class",
          href: null,
          ...(staffLook ? staffBack("/(app)/classes") : {}),
        }}
      />
      <Tabs.Screen
        name="social"
        options={{
          title: "Growth",
          href: isTeacher(role) && features?.socialEnabled !== false ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="images" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="social/flows/[flowId]"
        options={{
          title: "Social Flow",
          href: null,
          ...(staffLook ? staffBack("/(app)/social") : {}),
        }}
      />
      <Tabs.Screen
        name="class-flows"
        options={{
          title: "Class Flows",
          // Owners open class flows from Workspace; a sixth tab cut every label short ("Workspa…").
          tabBarLabel: "Flows",
          href: isTeacher(role) && features?.classFlowsEnabled !== false ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="play-circle" color={color} size={size} />,
          ...(staffLook ? (isTeacher(role) ? staffTab : staffModule) : {}),
        }}
      />
      <Tabs.Screen
        name="class-flows/[contentId]"
        options={{
          title: "Flow Content",
          href: null,
          ...(staffLook ? staffBack("/(app)/class-flows") : {}),
        }}
      />
      <Tabs.Screen
        name="locations"
        options={{
          title: "Locations",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="location" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="locations/[locationId]"
        options={{
          title: "Location",
          href: null,
          ...(staffLook ? staffBack("/(app)/locations") : {}),
        }}
      />
      <Tabs.Screen
        name="invoices"
        options={{
          title: "Invoices",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="receipt" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="invoices/[invoiceId]"
        options={{
          title: "Invoice",
          href: null,
          ...(staffLook ? staffBack("/(app)/invoices") : {}),
        }}
      />
      <Tabs.Screen
        name="payments"
        options={{
          title: "Payments",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="card" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="payments/[paymentId]"
        options={{
          title: "Payment",
          href: null,
          ...(staffLook ? staffBack("/(app)/payments") : {}),
        }}
      />
      <Tabs.Screen
        name="store"
        options={{
          title: "Store",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="bag-handle" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="store/[productId]"
        options={{
          title: "Store Product",
          href: null,
          ...(staffLook ? staffBack("/(app)/store") : {}),
        }}
      />
      <Tabs.Screen
        name="teachers"
        options={{
          title: "Teachers",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="school" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="teachers/[teacherId]"
        options={{
          title: "Teacher",
          href: null,
          ...(staffLook ? staffBack("/(app)/teachers") : {}),
        }}
      />
      <Tabs.Screen
        name="community"
        options={{
          title: "Community",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="chatbubbles" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="marketing"
        options={{
          title: "Marketing",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="megaphone" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="marketing/[campaignId]"
        options={{
          title: "Campaign",
          href: null,
          ...(staffLook ? staffBack("/(app)/marketing") : {}),
        }}
      />
      <Tabs.Screen
        name="marketing/automations/[automationId]"
        options={{
          title: "Automation",
          href: null,
          ...(staffLook ? staffBack("/(app)/marketing") : {}),
        }}
      />
      <Tabs.Screen
        name="vault/[courseId]"
        options={{
          title: "Vault Course",
          href: null,
          ...(memberLook ? memberScene : {}),
          ...(staffLook ? staffBack("/(app)/vault") : {}),
        }}
      />
      <Tabs.Screen
        name="plans"
        options={{
          title: "Plans",
          href: isClient(role) ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="card-outline" color={color} size={size} />,
          ...(memberLook ? { title: "Shop", headerShown: false } : {}),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          href: isOwner(role) || isTeacher(role) || isClient(role) ? undefined : null,
          tabBarIcon: ({ color, size }) => <Ionicons name="person" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="refer-a-friend"
        options={{
          title: "Refer a friend",
          // Opened from Profile (members only); the entry is hidden unless the studio runs it.
          href: null,
          headerLeft: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to profile"
              hitSlop={12}
              style={{ paddingHorizontal: 12 }}
              onPress={() => router.navigate("/(app)/profile" as never)}
            >
              <Ionicons name="chevron-back" size={24} color={themeColors.text} />
            </Pressable>
          ),
        }}
      />
      <Tabs.Screen
        name="add-receipt"
        options={{
          title: "Add a receipt",
          // Opened from Profile (owners only); the entry is hidden unless Accounting is on.
          href: null,
          headerLeft: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to profile"
              hitSlop={12}
              style={{ paddingHorizontal: 12 }}
              onPress={() => router.navigate("/(app)/profile" as never)}
            >
              <Ionicons name="chevron-back" size={24} color={themeColors.text} />
            </Pressable>
          ),
          ...(staffLook ? staffBack("/(app)/profile") : {}),
        }}
      />
      <Tabs.Screen
        name="leaderboards"
        options={{
          title: "Leaderboards",
          href: null,
          tabBarIcon: ({ color, size }) => <Ionicons name="trophy" color={color} size={size} />,
          ...(staffLook ? staffModule : {}),
        }}
      />
      <Tabs.Screen
        name="leaderboards/[leaderboardId]"
        options={{
          title: "Leaderboard",
          href: null,
          ...(staffLook ? staffBack("/(app)/leaderboards") : {}),
        }}
      />
    </Tabs>
      </BreezeProvider>
      </MemberAppGate>
      </SafeAreaInsetsContext.Provider>
    </View>
  )
}
