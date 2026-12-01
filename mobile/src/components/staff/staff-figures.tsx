import { useCallback, useEffect, useRef, useState } from "react"
import { Animated, Easing, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker"
import { useFocusEffect, useRouter } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import type { MobileReportMetric, MobileReportsResponse } from "@/src/types/mobile"
import { money } from "../member/member-format"
import { BigButton, MemberSheet } from "../member/member-ui"
import { changeLabel, changeTone, lastDaysRange, seriesBars } from "./staff-logic"
import { haptic, rgba, staffColors, staffShadow, staffTabBarSpace, staffType, useStaffTheme, type StaffTheme } from "./staff-theme"
import { PressCard, Ring, RoundButton, Segmented, StatusShade } from "./staff-ui"

type RangeDays = "1" | "7" | "30" | "custom"

const RANGES: { value: RangeDays; label: string }[] = [
  { value: "1", label: "Today" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "custom", label: "Dates" },
]

type CustomRange = { start: Date; end: Date }

function startOfDay(value: Date) {
  const day = new Date(value)
  day.setHours(0, 0, 0, 0)
  return day
}

function dayKey(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
}

/** "3 Nov – 15 Nov 2026", or one day on its own. */
function rangeWords(range: CustomRange) {
  const sameYear = range.start.getFullYear() === range.end.getFullYear()
  const start = range.start.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })
  const end = range.end.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
  return range.start.getTime() === range.end.getTime() ? end : `${start} – ${end}`
}

/** Owner: Takings first. Instructor: people taught first. */
const HERO: Record<string, { id: string; label: string }> = {
  OWNER: { id: "revenue", label: "Takings" },
  TEACHER: { id: "students", label: "People in your classes" },
}

const TILES: Record<string, string[]> = {
  OWNER: ["bookings", "classes", "fill-rate", "new-clients"],
  TEACHER: ["classes", "fill-rate", "completion-rate", "revenue"],
}

const PLAIN_LABELS: Record<string, string> = {
  bookings: "Bookings",
  classes: "Classes",
  "fill-rate": "Fill rate",
  "new-clients": "New clients",
  "completion-rate": "Turned up",
  revenue: "Takings",
  students: "People",
}

/** The new team look's Figures: takings with a bar chart, four tiles and the top classes. */
export function StaffFigures() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const theme = useStaffTheme()
  const { token, user, bootstrap, viewingAs } = useAuth()
  const role = user?.role === "TEACHER" ? "TEACHER" : "OWNER"
  const [days, setDays] = useState<RangeDays>("7")
  // Pick dates: the chosen start and end (the last 7 days until something else is picked).
  const [custom, setCustom] = useState<CustomRange>(() => {
    const end = startOfDay(new Date())
    const start = new Date(end)
    start.setDate(start.getDate() - 6)
    return { start, end }
  })
  const [choosingDates, setChoosingDates] = useState(false)
  const [data, setData] = useState<MobileReportsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipts, setReceipts] = useState(false)
  const latest = useRef(0)
  const range = days === "custom" ? { startDate: dayKey(custom.start), endDate: dayKey(custom.end) } : lastDaysRange(Number(days))

  const load = useCallback(async () => {
    if (!token) return
    const requestId = latest.current + 1
    latest.current = requestId
    setLoading(true)
    setError(null)
    try {
      const response = await mobileApi.reports(token, days === "custom"
        ? { startDate: dayKey(custom.start), endDate: dayKey(custom.end) }
        : lastDaysRange(Number(days)))
      if (requestId !== latest.current) return
      setData(response)
    } catch (err) {
      if (requestId !== latest.current) return
      setError(err instanceof Error ? err.message : "We couldn't load your figures. Pull down to try again.")
    } finally {
      if (requestId === latest.current) setLoading(false)
    }
  }, [custom, days, token])

  useFocusEffect(useCallback(() => { void load() }, [load]))

  // "Add a receipt" shows here too, for the owner, when Accounting is on (the same check Profile makes).
  useEffect(() => {
    let cancelled = false
    if (!token || user?.role !== "OWNER" || viewingAs) { setReceipts(false); return }
    mobileApi.accountancyStatus(token)
      .then((response) => { if (!cancelled) setReceipts(response?.enabled === true) })
      .catch(() => { if (!cancelled) setReceipts(false) })
    return () => { cancelled = true }
  }, [token, user?.role, viewingAs])

  const currency = data?.studio.currency || bootstrap?.studio?.currency || user?.studio?.currency || "eur"
  const format = (metric: MobileReportMetric) => metric.format === "currency" ? money(metric.value, currency)
    : metric.format === "percent" ? `${metric.value}%` : new Intl.NumberFormat("en-IE").format(metric.value)
  const byId = new Map((data?.metrics || []).map((metric) => [metric.id, metric]))
  const heroDef = HERO[role]
  const hero = byId.get(heroDef.id) || data?.metrics?.[0] || null
  const tiles = TILES[role].map((id) => byId.get(id)).filter((metric): metric is MobileReportMetric => !!metric && metric.id !== hero?.id)
  const openMetric = (id: string) => router.push(`/(app)/reports/${encodeURIComponent(id)}?startDate=${encodeURIComponent(range.startDate)}&endDate=${encodeURIComponent(range.endDate)}` as never)
  const bars = hero ? seriesBars(data?.series, hero.id, days === "1" ? 24 : 30) : []

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView style={{ flex: 1 }}
    contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: staffTabBarSpace(insets.bottom) }}
    refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void load()} tintColor={theme.deep} colors={[theme.deep]} />}>
    {role === "TEACHER" && <View style={{ paddingHorizontal: 18, paddingBottom: 12 }}>
      {/* Instructors open Figures from Studio (it isn't one of their tabs), so it needs a way back. */}
      <RoundButton icon="chevron-back" label="Back" theme={theme} onPress={() => (router.canGoBack() ? router.back() : router.navigate("/(app)/workspace" as never))} />
    </View>}
    <View style={{ paddingHorizontal: 24 }}>
      <Text accessibilityRole="header" style={[staffType.display, { color: theme.text }]}>Figures</Text>
      <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "600", marginTop: 2 }}>{days === "custom" ? rangeWords(custom) : role === "OWNER" ? "How the studio is doing" : "How your classes are doing"}</Text>
    </View>
    <View style={{ paddingHorizontal: 16, paddingTop: 18 }}>
      <Segmented<RangeDays> options={RANGES} value={days} theme={theme}
        onChange={(value) => { if (value === "custom") setChoosingDates(true); else setDays(value) }} />
      {days === "custom" && <PressCard onPress={() => setChoosingDates(true)} accessibilityLabel={`Dates: ${rangeWords(custom)}. Change the dates`}
        style={[styles.dateChip, { backgroundColor: theme.soft }]}>
        <Ionicons name="calendar-outline" size={16} color={theme.deep} />
        <Text style={{ color: theme.deep, fontSize: 14, fontWeight: "700" }}>{rangeWords(custom)}</Text>
        <Text style={{ color: theme.deep, fontSize: 14, fontWeight: "600", opacity: 0.8 }}>· Change</Text>
      </PressCard>}
    </View>

    {!!error && <View style={[styles.note, { backgroundColor: rgba(theme.danger, 0.09) }]}>
      <Ionicons name="alert-circle" size={18} color={theme.danger} />
      <Text style={{ flex: 1, color: theme.danger, fontSize: 14, fontWeight: "600" }}>{error}</Text>
    </View>}

    <PressCard onPress={hero ? () => openMetric(hero.id) : undefined} accessibilityLabel={hero ? `${heroDef.label}: ${format(hero)}. ${changeLabel(hero.changePct)}` : "Loading"} accessibilityHint="Opens the details"
      style={[styles.hero, staffShadow.raised, { backgroundColor: theme.brand }]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.onBrand, fontSize: 15, fontWeight: "700", opacity: 0.9 }}>{hero?.id === heroDef.id ? heroDef.label : hero?.label || heroDef.label}</Text>
        {hero && <ChangePill changePct={hero.changePct} theme={theme} onBrand />}
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: theme.onBrand, fontSize: 44, fontWeight: "800", letterSpacing: -1.8, marginTop: 6 }}>
        {hero ? format(hero) : loading ? "…" : "–"}
      </Text>
      {hero && <Text style={{ color: theme.onBrand, fontSize: 14, fontWeight: "600", opacity: 0.85 }}>
        {hero.format === "currency" ? `Before: ${money(hero.previousValue, currency)}` : `Before: ${new Intl.NumberFormat("en-IE").format(hero.previousValue)}`}
      </Text>}
      <BarChart bars={bars} color={theme.onBrand} />
    </PressCard>

    {tiles.length > 0 && <View style={styles.tiles}>
      {tiles.map((metric) => <PressCard key={metric.id} onPress={() => openMetric(metric.id)} accessibilityHint="Opens the details"
        accessibilityLabel={`${PLAIN_LABELS[metric.id] || metric.label}: ${format(metric)}. ${changeLabel(metric.changePct)}`}
        style={[styles.tile, staffShadow.card, { backgroundColor: theme.surface }]}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 34 }}>
          <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontSize: 13, fontWeight: "700" }}>{PLAIN_LABELS[metric.id] || metric.label}</Text>
          {metric.format === "percent" && <Ring progress={metric.value / 100} size={34} thickness={5} color={theme.brand} track={theme.soft} />}
        </View>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: theme.text, fontSize: 30, fontWeight: "800", letterSpacing: -1.1, marginTop: 6 }}>{format(metric)}</Text>
        <ChangeLine changePct={metric.changePct} theme={theme} />
      </PressCard>)}
    </View>}

    {!!data?.highlights?.length && <>
      <Text accessibilityRole="header" style={styles.sectionTitle(theme)}>Top classes</Text>
      <View style={[styles.list, staffShadow.card, { backgroundColor: theme.surface }]}>
        {data.highlights.map((highlight, index) => <View key={`${highlight.label}-${index}`} accessible accessibilityLabel={`${index + 1}. ${highlight.label}, ${highlight.value}`}
          style={[styles.listRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.line }]}>
          <View style={[styles.rank, { backgroundColor: index === 0 ? theme.brand : theme.soft }]}>
            <Text style={{ color: index === 0 ? theme.onBrand : theme.deep, fontSize: 15, fontWeight: "800" }}>{index + 1}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>{highlight.label}</Text>
            <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{highlight.value}</Text>
          </View>
        </View>)}
      </View>
    </>}

    {receipts && <PressCard onPress={() => router.push("/(app)/add-receipt" as never)} accessibilityLabel="Add a receipt" accessibilityHint="Take or choose a photo of a receipt"
      style={[styles.receipt, staffShadow.card, { backgroundColor: theme.surface }]}>
      <View style={[styles.rank, { width: 44, height: 44, borderRadius: 22, backgroundColor: theme.soft }]}><Ionicons name="receipt-outline" size={20} color={theme.deep} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>Add a receipt</Text>
        <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>Snap it and we&apos;ll file it in Accounting.</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.muted} />
    </PressCard>}
  </ScrollView>
    <StatusShade theme={theme} />
    <DatesSheet visible={choosingDates} theme={theme} initial={custom} onClose={() => setChoosingDates(false)}
      onApply={(next) => { setCustom(next); setDays("custom"); setChoosingDates(false) }} />
  </View>
}

/** Pick a start and an end day (never in the future; the end is never before the start). */
function DatesSheet({ visible, theme, initial, onClose, onApply }: {
  visible: boolean; theme: StaffTheme; initial: CustomRange; onClose: () => void; onApply: (range: CustomRange) => void
}) {
  const [draft, setDraft] = useState<CustomRange>(initial)
  const [iosPicking, setIosPicking] = useState<"start" | "end" | null>(null)
  useEffect(() => { if (visible) { setDraft(initial); setIosPicking(null) } }, [initial, visible])
  const today = startOfDay(new Date())

  const choose = (which: "start" | "end", picked: Date) => {
    const day = startOfDay(picked)
    setDraft((current) => {
      if (which === "start") return { start: day, end: current.end.getTime() < day.getTime() ? day : current.end }
      return { start: current.start.getTime() > day.getTime() ? day : current.start, end: day }
    })
  }

  const open = (which: "start" | "end") => {
    haptic.tap()
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: which === "start" ? draft.start : draft.end,
        mode: "date",
        maximumDate: today,
        minimumDate: which === "end" ? draft.start : undefined,
        onChange: (event, picked) => { if (event.type === "set" && picked) choose(which, picked) },
      })
    } else {
      setIosPicking((current) => (current === which ? null : which))
    }
  }

  const row = (which: "start" | "end", label: string) => {
    const value = which === "start" ? draft.start : draft.end
    return <View key={which}>
      <PressCard onPress={() => open(which)} accessibilityLabel={`${label}: ${value.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}. Change`}
        style={[styles.dateRow, staffShadow.card, { backgroundColor: theme.surface }]}>
        <View style={[styles.rank, { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.soft }]}>
          <Ionicons name={which === "start" ? "play-outline" : "stop-outline"} size={18} color={theme.deep} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700" }}>{label}</Text>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: "800", letterSpacing: -0.4 }}>
            {value.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.muted} />
      </PressCard>
      {Platform.OS === "ios" && iosPicking === which && <DateTimePicker value={value} mode="date" display="inline" maximumDate={today}
        minimumDate={which === "end" ? draft.start : undefined} onChange={(_event, picked) => { if (picked) choose(which, picked) }} />}
    </View>
  }

  return <MemberSheet visible={visible} onClose={onClose} theme={theme} label="Choose dates">
    <View style={{ gap: 12 }}>
      <Text style={{ color: theme.text, fontSize: 28, fontWeight: "800", letterSpacing: -1 }}>Choose dates</Text>
      <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500", marginTop: -6 }}>See your figures for any stretch of days.</Text>
      {row("start", "From")}
      {row("end", "To")}
      <View style={{ marginTop: 6 }}>
        <BigButton title={`Show ${rangeWords(draft)}`} onPress={() => { haptic.tap(); onApply(draft) }} theme={theme} />
      </View>
      <BigButton title="Cancel" variant="plain" onPress={onClose} theme={theme} />
    </View>
  </MemberSheet>
}

function ChangePill({ changePct, theme, onBrand }: { changePct: number; theme: StaffTheme; onBrand?: boolean }) {
  const tone = changeTone(changePct)
  const icon = tone === "up" ? "arrow-up" : tone === "down" ? "arrow-down" : "remove"
  const color = onBrand ? theme.onBrand : tone === "up" ? staffColors.success : tone === "down" ? theme.danger : theme.muted
  return <View style={[styles.changePill, { backgroundColor: onBrand ? rgba(theme.onBrand, 0.16) : theme.chip }]}>
    <Ionicons name={icon} size={13} color={color} />
    <Text style={{ color, fontSize: 13, fontWeight: "800" }}>{tone === "flat" ? "Same as before" : `${Math.abs(changePct)}% vs before`}</Text>
  </View>
}

function ChangeLine({ changePct, theme }: { changePct: number; theme: StaffTheme }) {
  const tone = changeTone(changePct)
  const color = tone === "up" ? staffColors.success : tone === "down" ? theme.danger : theme.muted
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 }}>
    <Ionicons name={tone === "up" ? "arrow-up" : tone === "down" ? "arrow-down" : "remove"} size={14} color={color} />
    <Text numberOfLines={1} style={{ color, fontSize: 13, fontWeight: "700" }}>{tone === "flat" ? "Same as before" : `${Math.abs(changePct)}% vs before`}</Text>
  </View>
}

/** Rounded bars that rise in; the last (most recent) one is solid. */
function BarChart({ bars, color }: { bars: number[]; color: string }) {
  const rise = useRef(new Animated.Value(0)).current
  const key = bars.map((value) => value.toFixed(2)).join(",")
  useEffect(() => {
    rise.setValue(0)
    Animated.timing(rise, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start()
  }, [key, rise])
  if (bars.length === 0) return <View style={{ height: 96 }} />
  const height = 96
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height, flexDirection: "row", alignItems: "flex-end", gap: bars.length > 20 ? 3 : 6, marginTop: 18 }}>
    {bars.map((value, index) => {
      const barHeight = Math.max(4, value * height)
      return <Animated.View key={index} style={{
        flex: 1, height: barHeight, borderRadius: 6, backgroundColor: rgba(color, index === bars.length - 1 ? 1 : 0.4),
        transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [barHeight, 0] }) }],
      }} />
    })}
  </View>
}

const styles = {
  ...StyleSheet.create({
    note: { flexDirection: "row", gap: 9, marginHorizontal: 16, marginTop: 14, padding: 14, borderRadius: 18 },
    hero: { marginTop: 16, marginHorizontal: 16, borderRadius: 30, padding: 22, overflow: "hidden" },
    changePill: { flexDirection: "row", alignItems: "center", gap: 4, height: 30, paddingHorizontal: 11, borderRadius: 15 },
    tiles: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingHorizontal: 16, paddingTop: 14 },
    tile: { flexBasis: "47%", flexGrow: 1, borderRadius: 24, padding: 16 },
    list: { marginHorizontal: 16, marginTop: 6, borderRadius: 24, overflow: "hidden" },
    listRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 14, paddingHorizontal: 16, minHeight: 64 },
    rank: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
    dateChip: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, minHeight: 44, paddingHorizontal: 16, borderRadius: 22, marginTop: 10 },
    dateRow: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14, borderRadius: 22 },
    receipt: { flexDirection: "row", alignItems: "center", gap: 14, marginHorizontal: 16, marginTop: 16, padding: 16, borderRadius: 24 },
  }),
  sectionTitle: (theme: StaffTheme) => ({ color: theme.text, fontSize: 22, fontWeight: "800" as const, letterSpacing: -0.66, paddingHorizontal: 24, paddingTop: 28, paddingBottom: 4 }),
}
