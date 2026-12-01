import { useEffect, useMemo, useRef, useState } from "react"
import { LayoutAnimation, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { useRouter } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { sameDay, startOfDay } from "../member/member-format"
import { daySummary, daySummaryLine } from "./staff-logic"
import { classPhoto, haptic, rgba, staffAppSettings, staffShadow, staffTabBarSpace, staffType, useStaffTheme } from "./staff-theme"
import { ClassRow, PressCard, StatusShade } from "./staff-ui"
import { openClassRoute } from "./staff-today"
import { useStaffSchedule } from "./use-staff-schedule"

const DAY_COUNT = 14
const DAY_WIDTH = 52
const DAY_GAP = 8

function calmLayout() {
  try { LayoutAnimation.configureNext(LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity)) } catch { /* not supported here */ }
}

export function StaffSchedule() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const theme = useStaffTheme()
  const { bootstrap } = useAuth()
  const photos = staffAppSettings(bootstrap).photos
  const { items, loading, error, refresh } = useStaffSchedule(DAY_COUNT)
  const strip = useRef<ScrollView>(null)
  const today = startOfDay(new Date())
  const todayKey = today.getTime()
  const days = useMemo(() => Array.from({ length: DAY_COUNT }, (_, index) => {
    const day = new Date(todayKey)
    day.setDate(day.getDate() + index)
    return day
  }), [todayKey])
  const [selected, setSelected] = useState(() => new Date(todayKey))
  const selectedIndex = Math.max(0, days.findIndex((day) => sameDay(day, selected)))
  const daysWithClasses = useMemo(() => new Set((items || []).map((item) => startOfDay(new Date(item.startTime)).getTime())), [items])
  const dayItems = useMemo(() => (items || []).filter((item) => sameDay(item.startTime, selected)), [items, selected])
  const summary = daySummary(dayItems)
  const isToday = sameDay(selected, today)

  useEffect(() => {
    strip.current?.scrollTo({ x: Math.max(0, (selectedIndex - 2) * (DAY_WIDTH + DAY_GAP)), animated: true })
  }, [selectedIndex])

  const pick = (day: Date) => { haptic.tap(); calmLayout(); setSelected(day) }
  const monthLabel = selected.toLocaleDateString("en-GB", { month: "long", year: "numeric" })
  const dayLabel = isToday ? "Today" : selected.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView style={{ flex: 1 }}
    contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: staffTabBarSpace(insets.bottom) }}
    refreshControl={<RefreshControl refreshing={loading && !!items} onRefresh={() => void refresh()} tintColor={theme.deep} colors={[theme.deep]} />}>
    <View style={styles.header}>
      <View style={{ flex: 1 }}>
        <Text accessibilityRole="header" style={[staffType.display, { color: theme.text }]}>Schedule</Text>
        <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "600", marginTop: 2 }}>{monthLabel}</Text>
      </View>
      {!isToday && <PressCard onPress={() => { calmLayout(); setSelected(new Date(todayKey)) }} accessibilityLabel="Back to today" style={[styles.todayButton, { backgroundColor: theme.soft }]}>
        <Ionicons name="return-up-back" size={16} color={theme.deep} />
        <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "800" }}>Today</Text>
      </PressCard>}
    </View>

    <View style={{ backgroundColor: theme.canvas, paddingBottom: 6 }}>
      <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: DAY_GAP, paddingHorizontal: 20, paddingVertical: 12 }}>
        {days.map((day, index) => {
          const chosen = index === selectedIndex
          const hasClasses = daysWithClasses.has(day.getTime())
          const weekday = index === 0 ? "Today" : day.toLocaleDateString("en-GB", { weekday: "short" })
          return <Pressable key={day.getTime()} accessibilityRole="button" accessibilityState={{ selected: chosen }}
            accessibilityLabel={`${day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}${hasClasses ? ", has classes" : ", no classes"}`}
            onPress={() => pick(day)}
            style={({ pressed }) => [styles.day, chosen ? [staffShadow.button, { backgroundColor: theme.brand }] : { backgroundColor: theme.surface }, !chosen && staffShadow.card, { transform: [{ scale: pressed ? 0.94 : 1 }] }]}>
            <Text style={{ color: chosen ? theme.onBrand : theme.muted, fontSize: index === 0 ? 11 : 12, fontWeight: "700" }}>{weekday}</Text>
            <Text style={{ color: chosen ? theme.onBrand : theme.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.6 }}>{day.getDate()}</Text>
            <View style={[styles.dot, { backgroundColor: hasClasses ? (chosen ? theme.onBrand : theme.brand) : "transparent" }]} />
          </Pressable>
        })}
      </ScrollView>
    </View>

    <View style={{ paddingHorizontal: 24, paddingTop: 8, gap: 4 }}>
      <Text style={{ color: theme.text, fontSize: 22, fontWeight: "800", letterSpacing: -0.66 }}>{dayLabel}</Text>
      <Text accessibilityLiveRegion="polite" style={{ color: theme.muted, fontSize: 15, fontWeight: "600" }}>
        {!items && loading ? "Loading classes" : daySummaryLine(summary)}
      </Text>
    </View>

    {!!error && <View style={[styles.errorBox, { backgroundColor: rgba(theme.danger, 0.09) }]}>
      <Ionicons name="alert-circle" size={18} color={theme.danger} />
      <Text style={{ flex: 1, color: theme.danger, fontSize: 14, fontWeight: "600" }}>{error}</Text>
    </View>}

    <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 14 }}>
      {dayItems.map((item) => <ClassRow key={item.id} item={item} theme={theme}
        onPress={() => router.push(openClassRoute(item, classPhoto(item, photos)) as never)} />)}
      {items && dayItems.length === 0 && <View style={[styles.empty, { backgroundColor: theme.surface }, staffShadow.card]}>
        <View style={[styles.emptyIcon, { backgroundColor: theme.soft }]}><Ionicons name="cafe-outline" size={26} color={theme.deep} /></View>
        <Text style={{ color: theme.text, fontSize: 18, fontWeight: "800" }}>Nothing on this day</Text>
        <Text style={{ color: theme.muted, fontSize: 14, fontWeight: "500", textAlign: "center" }}>Pick another day above to see its classes.</Text>
      </View>}
    </View>
  </ScrollView>
    <StatusShade theme={theme} />
  </View>
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "flex-end", gap: 12, paddingHorizontal: 24 },
  todayButton: { flexDirection: "row", alignItems: "center", gap: 6, height: 44, paddingHorizontal: 16, borderRadius: 22 },
  day: { width: DAY_WIDTH, height: 68, borderRadius: 20, alignItems: "center", justifyContent: "center", gap: 1 },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 3 },
  errorBox: { flexDirection: "row", gap: 9, marginHorizontal: 20, marginTop: 14, padding: 14, borderRadius: 18 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 32, paddingHorizontal: 24, borderRadius: 24 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", marginBottom: 4 },
})
