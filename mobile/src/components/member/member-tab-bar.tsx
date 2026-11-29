import { Ionicons } from "@expo/vector-icons"
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs"
import { Pressable, StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { haptic, MEMBER_TAB_BAR_HEIGHT, memberTabBarBottom, useMemberTheme } from "./member-theme"

type TabDefinition = { name: string; label: string; icon: keyof typeof Ionicons.glyphMap; activeIcon: keyof typeof Ionicons.glyphMap }

const TABS: TabDefinition[] = [
  { name: "index", label: "Home", icon: "home-outline", activeIcon: "home" },
  { name: "schedule", label: "Book", icon: "calendar-outline", activeIcon: "calendar" },
  { name: "plans", label: "Shop", icon: "bag-handle-outline", activeIcon: "bag-handle" },
  { name: "vault", label: "Vault", icon: "play-circle-outline", activeIcon: "play-circle" },
  { name: "profile", label: "Profile", icon: "person-outline", activeIcon: "person" },
]

/** Routes that open full screen from Home, with no tab bar over them. */
const HIDDEN_ON = new Set(["inbox"])

/** The new look's floating pill tab bar (members only, behind the studio's switch). */
export function MemberTabBar({ state, navigation, vaultEnabled }: BottomTabBarProps & { vaultEnabled: boolean }) {
  const insets = useSafeAreaInsets()
  const theme = useMemberTheme()
  const focusedName = state.routes[state.index]?.name
  if (focusedName && HIDDEN_ON.has(focusedName)) return null
  const tabs = TABS.filter((tab) => tab.name !== "vault" || vaultEnabled)

  return <View pointerEvents="box-none" style={[styles.wrap, { bottom: memberTabBarBottom(insets.bottom) }]}>
    <View accessibilityRole="tablist" style={[styles.bar, { backgroundColor: "rgba(255,255,255,0.94)" }]}>
      {tabs.map((tab) => {
        const route = state.routes.find((entry) => entry.name === tab.name)
        if (!route) return null
        // Book also covers a class opened from a QR code.
        const focused = focusedName === tab.name || (tab.name === "schedule" && focusedName === "schedule/[sessionId]") || (tab.name === "vault" && focusedName === "vault/[courseId]")
        const color = focused ? theme.deep : theme.muted
        return <Pressable key={tab.name} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: focused }}
          onPress={() => {
            const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true })
            if (!focused) haptic.tap()
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params)
          }}
          onLongPress={() => navigation.emit({ type: "tabLongPress", target: route.key })}
          style={[styles.tab, focused && { backgroundColor: theme.soft }]}>
          <Ionicons name={focused ? tab.activeIcon : tab.icon} size={23} color={color} />
          <Text numberOfLines={1} style={[styles.label, { color }]}>{tab.label}</Text>
        </Pressable>
      })}
    </View>
  </View>
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 16, right: 16 },
  bar: {
    height: MEMBER_TAB_BAR_HEIGHT, borderRadius: 34, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 8,
    shadowColor: "#000000", shadowOpacity: 0.14, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 10,
    borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(0,0,0,0.06)",
  },
  tab: { flex: 1, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", gap: 3 },
  label: { fontSize: 11, fontWeight: "700" },
})
