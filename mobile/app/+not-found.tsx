import { router } from "expo-router"
import { Pressable, StyleSheet, Text, View } from "react-native"
import { LinearGradient } from "expo-linear-gradient"
import { rgba, useMemberTheme } from "@/src/components/member/member-theme"

export default function NotFoundScreen() {
  const theme = useMemberTheme()
  return (
    <View style={[styles.container, { backgroundColor: theme.canvas }]}>
      <LinearGradient pointerEvents="none" colors={[rgba(theme.brand, 0.2), theme.canvas]} style={StyleSheet.absoluteFill} />
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Screen not found</Text>
      <Pressable accessibilityRole="button" onPress={() => router.replace("/(app)")}
        style={({ pressed }) => [styles.button, { backgroundColor: theme.brand, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
        <Text style={[styles.buttonText, { color: theme.onBrand }]}>Back to app</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", gap: 20, padding: 24 },
  title: { fontSize: 28, fontWeight: "800", letterSpacing: -0.9, textAlign: "center" },
  button: { minHeight: 52, paddingHorizontal: 28, borderRadius: 26, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 17, fontWeight: "800" },
})
