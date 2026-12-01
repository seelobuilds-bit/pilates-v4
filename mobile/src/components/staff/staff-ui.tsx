import { useEffect, useRef, useState } from "react"
import { Animated, Easing, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { timeLabel } from "../member/member-format"
import type { MobileScheduleItem } from "@/src/types/mobile"
import { classPhase, fillRatio, isFull, type ClassPhase } from "./staff-logic"
import { haptic, rgba, staffColors, staffShadow, type StaffTheme } from "./staff-theme"

/**
 * A progress ring drawn with two clipped half circles (no drawing library needed).
 * `progress` 0-1; the number or text in the middle is up to the caller.
 */
export function Ring({ progress, size, thickness, color, track, children }: {
  progress: number; size: number; thickness: number; color: string; track: string; children?: React.ReactNode
}) {
  const value = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0))
  const angle = value * 360
  const right = Math.min(angle, 180)
  const left = Math.max(angle, 180)
  const half = (side: "left" | "right", degrees: number) => (
    <View style={{ position: "absolute", top: 0, left: side === "right" ? size / 2 : 0, width: size / 2, height: size, overflow: "hidden" }}>
      <View style={{
        position: "absolute", top: 0, left: side === "right" ? -size / 2 : 0, width: size, height: size, borderRadius: size / 2, borderWidth: thickness,
        borderColor: "transparent", borderTopColor: color, borderRightColor: color, transform: [{ rotate: `${degrees - 135}deg` }],
      }} />
    </View>
  )
  return <View style={{ width: size, height: size }}>
    <View style={{ position: "absolute", width: size, height: size, borderRadius: size / 2, borderWidth: thickness, borderColor: track }} />
    {value > 0 && half("right", right)}
    {value > 0.5 && half("left", left)}
    <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>{children}</View>
  </View>
}

/** Keeps the phone's clock readable over content that scrolls under it. */
export function StatusShade({ theme }: { theme: StaffTheme }) {
  const insets = useSafeAreaInsets()
  return <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top, backgroundColor: rgba(theme.canvas, 0.94) }} />
}

/** A thin rounded bar that grows to its value. */
export function FillBar({ progress, color, track, height = 6, style }: { progress: number; color: string; track: string; height?: number; style?: StyleProp<ViewStyle> }) {
  const value = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0))
  const grow = useRef(new Animated.Value(value)).current
  useEffect(() => {
    Animated.timing(grow, { toValue: value, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start()
  }, [grow, value])
  const width = grow.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] })
  return <View style={[{ height, borderRadius: height / 2, backgroundColor: track, overflow: "hidden" }, style]}>
    <Animated.View style={{ height, borderRadius: height / 2, backgroundColor: color, width }} />
  </View>
}

/** A card that sinks a little when pressed, with a light tap. */
export function PressCard({ onPress, style, children, accessibilityLabel, accessibilityHint, disabled }: {
  onPress?: () => void; style?: StyleProp<ViewStyle>; children: React.ReactNode; accessibilityLabel?: string; accessibilityHint?: string; disabled?: boolean
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} disabled={disabled || !onPress}
    onPress={onPress ? () => { haptic.tap(); onPress() } : undefined}
    style={({ pressed }) => [style, { transform: [{ scale: pressed ? 0.975 : 1 }], opacity: pressed ? 0.96 : 1 }]}>
    {children}
  </Pressable>
}

export function Avatar({ text, theme, size = 46, onBrand }: { text: string; theme: StaffTheme; size?: number; onBrand?: boolean }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: onBrand ? rgba(theme.onBrand, 0.18) : theme.soft, alignItems: "center", justifyContent: "center" }}>
    <Text style={{ color: onBrand ? theme.onBrand : theme.deep, fontSize: size * 0.36, fontWeight: "800", letterSpacing: -0.3 }}>{text}</Text>
  </View>
}

export function Chip({ label, tone, theme }: { label: string; tone: "brand" | "soft" | "muted" | "warn" | "success"; theme: StaffTheme }) {
  const background = tone === "brand" ? theme.brand : tone === "soft" ? theme.soft : tone === "warn" ? staffColors.warnSoft : tone === "success" ? staffColors.successSoft : theme.chip
  const color = tone === "brand" ? theme.onBrand : tone === "soft" ? theme.deep : tone === "warn" ? theme.warn : tone === "success" ? staffColors.success : theme.muted
  return <View style={[styles.chip, { backgroundColor: background }]}>
    {tone === "brand" && <View style={[styles.liveDot, { backgroundColor: theme.onBrand }]} />}
    <Text numberOfLines={1} style={{ color, fontSize: 13, fontWeight: "800", letterSpacing: -0.1 }}>{label}</Text>
  </View>
}

/** Segmented control with a sliding highlight. */
export function Segmented<T extends string>({ options, value, onChange, theme }: {
  options: { value: T; label: string }[]; value: T; onChange: (value: T) => void; theme: StaffTheme
}) {
  const index = Math.max(0, options.findIndex((option) => option.value === value))
  const slide = useRef(new Animated.Value(index)).current
  const [rowWidth, setRowWidth] = useState(0)
  useEffect(() => {
    Animated.spring(slide, { toValue: index, useNativeDriver: true, damping: 20, stiffness: 240, mass: 0.9 }).start()
  }, [index, slide])
  const segment = rowWidth > 0 ? rowWidth / Math.max(1, options.length) : 0
  return <View accessibilityRole="tablist" style={[styles.segmented, { backgroundColor: theme.chip }]}
    onLayout={(event) => setRowWidth(Math.max(0, event.nativeEvent.layout.width - 8))}>
    {segment > 0 && <Animated.View pointerEvents="none" style={[styles.segmentPill, staffShadow.card, {
      backgroundColor: theme.surface,
      width: segment,
      transform: [{ translateX: slide.interpolate({ inputRange: [0, Math.max(1, options.length - 1)], outputRange: [0, segment * Math.max(1, options.length - 1)] }) }],
    }]} />}
    {options.map((option) => {
      const selected = option.value === value
      return <Pressable key={option.value} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={option.label}
        onPress={() => { if (!selected) { haptic.tap(); onChange(option.value) } }} style={styles.segment}>
        <Text numberOfLines={1} style={{ color: selected ? theme.text : theme.muted, fontSize: 14, fontWeight: selected ? "800" : "600" }}>{option.label}</Text>
      </Pressable>
    })}
  </View>
}

export function RoundButton({ icon, label, onPress, theme, onBrand, size = 46 }: {
  icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; theme: StaffTheme; onBrand?: boolean; size?: number
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={() => { haptic.tap(); onPress() }}
    style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center",
      backgroundColor: onBrand ? rgba(theme.onBrand, 0.18) : theme.surface, transform: [{ scale: pressed ? 0.92 : 1 }] }, !onBrand && staffShadow.card]}>
    <Ionicons name={icon} size={22} color={onBrand ? theme.onBrand : theme.text} />
  </Pressable>
}

export function SectionHeader({ title, theme, action }: { title: string; theme: StaffTheme; action?: { label: string; onPress: () => void } }) {
  return <View style={styles.sectionHeader}>
    <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 22, fontWeight: "800", letterSpacing: -0.66 }}>{title}</Text>
    {action && <Pressable accessibilityRole="button" accessibilityLabel={action.label} hitSlop={8} onPress={() => { haptic.tap(); action.onPress() }}
      style={{ minHeight: 44, justifyContent: "center", paddingLeft: 12 }}>
      <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "700" }}>{action.label}</Text>
    </Pressable>}
  </View>
}

export function phaseChip(item: MobileScheduleItem, now = Date.now()): { label: string; tone: "brand" | "soft" | "muted" | "warn" } | null {
  const phase: ClassPhase = classPhase(item, now)
  if (phase === "live") return { label: "Live", tone: "brand" }
  if (phase === "done") return { label: "Done", tone: "muted" }
  const waiting = item.waitlistCount || 0
  if (waiting > 0) return { label: `+${waiting} waiting`, tone: "warn" }
  if (isFull(item)) return { label: "Full", tone: "soft" }
  return null
}

/** One class on Today and Schedule: time, name, who and where, how full, and a status chip. */
export function ClassRow({ item, theme, onPress, now = Date.now() }: { item: MobileScheduleItem; theme: StaffTheme; onPress: () => void; now?: number }) {
  const done = classPhase(item, now) === "done"
  const chip = phaseChip(item, now)
  const full = isFull(item)
  const teacher = [item.teacher.firstName, item.teacher.lastName].filter(Boolean).join(" ").trim()
  const who = [teacher, item.location.name].filter(Boolean).join(" · ")
  const capacityText = item.capacity > 0 ? `${item.bookedCount}/${item.capacity}` : `${item.bookedCount}`
  const label = `${item.classType.name}, ${timeLabel(item.startTime)} to ${timeLabel(item.endTime)}. ${who}. ${item.bookedCount} of ${item.capacity} booked.${chip ? ` ${chip.label}.` : ""}`
  return <PressCard onPress={onPress} accessibilityLabel={label} accessibilityHint="Opens the class list"
    style={[styles.row, staffShadow.card, { backgroundColor: theme.surface, opacity: done ? 0.62 : 1 }]}>
    <View style={styles.timeColumn}>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "800", letterSpacing: -0.4 }}>{timeLabel(item.startTime)}</Text>
      <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>{timeLabel(item.endTime)}</Text>
    </View>
    <View style={[styles.rowDivider, { backgroundColor: classPhase(item, now) === "live" ? theme.brand : theme.line }]} />
    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>{item.classType.name}</Text>
        {chip && <Chip label={chip.label} tone={chip.tone} theme={theme} />}
      </View>
      {!!who && <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{who}</Text>}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 5 }}>
        <FillBar progress={fillRatio(item)} color={full ? staffColors.warnBar : theme.brand} track={theme.soft} style={{ flex: 1 }} />
        <Text style={{ color: full ? theme.warn : theme.text, fontSize: 13, fontWeight: "800", minWidth: 38, textAlign: "right" }}>{capacityText}</Text>
      </View>
    </View>
  </PressCard>
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 14 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  segmented: { flexDirection: "row", height: 48, borderRadius: 24, padding: 4 },
  segmentPill: { position: "absolute", top: 4, left: 4, bottom: 4, borderRadius: 20 },
  segment: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 40 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 24, paddingTop: 28, paddingBottom: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 15, paddingHorizontal: 16, borderRadius: 24 },
  timeColumn: { width: 52, gap: 1 },
  rowDivider: { width: 3, alignSelf: "stretch", borderRadius: 2 },
})
