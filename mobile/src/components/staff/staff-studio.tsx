import { useMemo } from "react"
import { ScrollView, StyleSheet, Text, View } from "react-native"
import { useRouter } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName } from "@/src/lib/theme"
import { getWorkspaceFeatures } from "@/src/lib/workspace-links"
import { initials, staffStudioTiles } from "./staff-logic"
import { staffShadow, staffTabBarSpace, staffType, useStaffTheme } from "./staff-theme"
import { Avatar, PressCard, StatusShade } from "./staff-ui"

/** Everything that isn't a tab: the profile card first, then a big tile for each studio tool. */
export function StaffStudio() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const theme = useStaffTheme()
  const { user, bootstrap, viewingAs } = useAuth()
  const studioName = getStudioAppDisplayName(bootstrap?.studio?.name || user?.studio?.name || mobileConfig.studioName)
  const subdomain = (bootstrap?.studio?.subdomain || user?.studio?.subdomain || "").trim().toLowerCase()
  const tiles = useMemo(
    () => staffStudioTiles(user?.role, getWorkspaceFeatures(user?.role, subdomain, bootstrap?.features), bootstrap?.features),
    [bootstrap?.features, subdomain, user?.role],
  )
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() || "Your profile"
  const role = user?.role === "OWNER" ? "Owner" : "Instructor"

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView style={{ flex: 1 }}
    contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: staffTabBarSpace(insets.bottom) }}>
    <View style={{ paddingHorizontal: 24 }}>
      <Text accessibilityRole="header" style={[staffType.display, { color: theme.text }]}>Studio</Text>
      <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "600", marginTop: 2 }}>Everything else, one tap away</Text>
    </View>

    <PressCard onPress={() => router.push("/(app)/profile" as never)} accessibilityLabel={`${name}, ${role} at ${studioName}. Your profile and settings`}
      style={[styles.profile, staffShadow.raised, { backgroundColor: theme.brand }]}>
      <Avatar text={initials(user?.firstName, user?.lastName)} theme={theme} size={60} onBrand />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ color: theme.onBrand, fontSize: 22, fontWeight: "800", letterSpacing: -0.7 }}>{name}</Text>
        <Text numberOfLines={1} style={{ color: theme.onBrand, fontSize: 14, fontWeight: "600", opacity: 0.9 }}>{viewingAs ? `Viewing as ${role.toLowerCase()}` : role} · {studioName}</Text>
        <Text style={{ color: theme.onBrand, fontSize: 13, fontWeight: "700", opacity: 0.9, marginTop: 4 }}>Profile, alerts and sign out</Text>
      </View>
      <Ionicons name="chevron-forward" size={22} color={theme.onBrand} />
    </PressCard>

    <View style={styles.grid}>
      {tiles.map((tile) => <PressCard key={tile.id} onPress={() => router.push(tile.route as never)} accessibilityLabel={`${tile.title}. ${tile.subtitle}`}
        style={[styles.tile, staffShadow.card, { backgroundColor: theme.surface }]}>
        <View style={[styles.icon, { backgroundColor: theme.soft }]}>
          <Ionicons name={tile.icon as keyof typeof Ionicons.glyphMap} size={24} color={theme.deep} />
        </View>
        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 16, fontWeight: "700", letterSpacing: -0.3, marginTop: 14 }}>{tile.title}</Text>
        <Text numberOfLines={2} style={{ color: theme.muted, fontSize: 13, fontWeight: "500", lineHeight: 18, marginTop: 2 }}>{tile.subtitle}</Text>
      </PressCard>)}
    </View>
  </ScrollView>
    <StatusShade theme={theme} />
  </View>
}

const styles = StyleSheet.create({
  profile: { flexDirection: "row", alignItems: "center", gap: 16, marginHorizontal: 16, marginTop: 20, padding: 20, borderRadius: 30 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingHorizontal: 16, paddingTop: 16 },
  tile: { flexBasis: "47%", flexGrow: 1, minHeight: 150, borderRadius: 26, padding: 18 },
  icon: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
})
