import type { ReactNode } from "react"
import { StyleSheet, Text } from "react-native"
import { LinearGradient } from "expo-linear-gradient"
import { getStudioPrimaryColor, getStudioThemeColors, withOpacity } from "@/src/lib/theme"

export function StudioHero({ eyebrow, title, summary, children }: { eyebrow: string; title: string; summary?: string; children?: ReactNode }) {
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  return <LinearGradient colors={[withOpacity(primary, 0.045), colors.surface]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.card}>
    <Text style={[styles.eyebrow, { color: primary }]}>{eyebrow.toUpperCase()}</Text>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
    {summary && <Text style={[styles.summary, { color: colors.textMuted }]}>{summary}</Text>}
    {children}
  </LinearGradient>
}
const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 24, gap: 10, boxShadow: "0 5px 22px rgba(0,0,0,0.035)" },
  eyebrow: { fontSize: 11, fontWeight: "600", letterSpacing: 1.5 },
  title: { fontFamily: "serif", fontSize: 30, fontWeight: "700", lineHeight: 38 },
  summary: { fontSize: 15, lineHeight: 22 },
})
