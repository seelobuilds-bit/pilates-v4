import { useCallback, useEffect, useMemo, useState } from "react"
import { LayoutAnimation, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect, useRouter } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName } from "@/src/lib/theme"
import type { MobileConversationSummary, MobileScheduleItem } from "@/src/types/mobile"
import { durationMinutes, greeting, longDay, money, sameDay, timeLabel } from "../member/member-format"
import { classPhase, daySummary, fillRatio, heroClass, initials, plural, startsIn, lastDaysRange } from "./staff-logic"
import { classPhoto, rgba, staffAppSettings, staffShadow, staffTabBarSpace, staffType, useStaffTheme, type StaffTheme } from "./staff-theme"
import { Avatar, ClassRow, FillBar, PressCard, Ring, SectionHeader, StatusShade } from "./staff-ui"
import { useStaffSchedule } from "./use-staff-schedule"
import { BreezeTodayCard } from "./breeze"

export function openClassRoute(item: MobileScheduleItem, photo: string | null) {
  return `/(app)/schedule/${encodeURIComponent(item.id)}${photo ? `?photo=${encodeURIComponent(photo)}` : ""}`
}

export function StaffToday() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const theme = useStaffTheme()
  const { user, token, bootstrap } = useAuth()
  const isOwner = user?.role === "OWNER"
  const features = bootstrap?.features
  const reportsOn = isOwner && features?.reportsEnabled !== false
  const inboxOn = isOwner && features?.inboxEnabled !== false
  const photos = staffAppSettings(bootstrap).photos
  const logoUrl = bootstrap?.brandingFoundation?.branding?.logoUrl || null
  const studioName = getStudioAppDisplayName(bootstrap?.studio?.name || user?.studio?.name || mobileConfig.studioName)
  const [logoFailed, setLogoFailed] = useState(false)
  const { items, currency, loading, error, refresh } = useStaffSchedule(1)
  const [takings, setTakings] = useState<number | null>(null)
  const [threads, setThreads] = useState<MobileConversationSummary[] | null>(null)
  const [now, setNow] = useState(() => Date.now())

  // Keep "On now" and "in 25 min" true while the screen stays open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const loadExtras = useCallback(async () => {
    if (!token) return
    setNow(Date.now())
    const jobs: Promise<unknown>[] = []
    if (reportsOn) {
      jobs.push(mobileApi.reports(token, lastDaysRange(1))
        .then((response) => setTakings(response.metrics.find((metric) => metric.id === "revenue")?.value ?? null))
        .catch(() => setTakings(null)))
    }
    if (inboxOn) {
      jobs.push(mobileApi.inbox(token)
        .then((response) => setThreads(response.conversations || []))
        .catch(() => setThreads(null)))
    }
    await Promise.all(jobs)
  }, [inboxOn, reportsOn, token])

  useFocusEffect(useCallback(() => { void loadExtras() }, [loadExtras]))

  const today = useMemo(() => (items || []).filter((item) => sameDay(item.startTime, new Date(now))), [items, now])
  const hero = heroClass(today, now)
  // A busy day lists what's still to come; finished classes fold away behind one button.
  const finished = today.filter((item) => classPhase(item, now) === "done")
  const [showDone, setShowDone] = useState(false)
  const summary = daySummary(today)
  const latestThreads = useMemo(() => [...(threads || [])]
    .filter((thread) => thread.lastMessage)
    .sort((a, b) => new Date(b.lastMessage?.createdAt || 0).getTime() - new Date(a.lastMessage?.createdAt || 0).getTime())
    .slice(0, 3), [threads])
  const formatMoney = (value: number) => money(value, currency || bootstrap?.studio?.currency || user?.studio?.currency || "eur")
  const open = (item: MobileScheduleItem) => router.push(openClassRoute(item, classPhoto(item, photos)) as never)

  const tiles: TileData[] = isOwner
    ? [
      reportsOn
        ? { label: "Takings today", value: takings === null ? "–" : formatMoney(takings), detail: "Paid today", icon: "cash-outline" }
        : { label: "Bookings today", value: String(bootstrap?.metrics?.todayBookings ?? "–"), detail: "Made today", icon: "bookmark-outline" },
      { label: "Booked today", value: summary.capacity > 0 ? `${summary.booked}/${summary.capacity}` : String(summary.booked), detail: summary.fullPercent === null ? "No places today" : `${summary.fullPercent}% full`, icon: "people-outline", ring: summary.capacity > 0 ? summary.booked / summary.capacity : undefined },
      checkedInTile(summary),
      waitlistTile(summary),
    ]
    : [
      { label: "Classes today", value: String(summary.classes), detail: hero?.phase === "next" ? `Next at ${timeLabel(hero.item.startTime)}` : summary.classes > 0 ? "All done" : "A free day", icon: "calendar-outline" },
      { label: "People booked", value: String(summary.booked), detail: summary.fullPercent === null ? "No places today" : `${summary.fullPercent}% full`, icon: "people-outline", ring: summary.capacity > 0 ? summary.booked / summary.capacity : undefined },
      checkedInTile(summary),
      waitlistTile(summary),
    ]

  const refreshAll = () => { void refresh(); void loadExtras() }

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView style={{ flex: 1 }}
    contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: staffTabBarSpace(insets.bottom) }}
    refreshControl={<RefreshControl refreshing={loading && !!items} onRefresh={refreshAll} tintColor={theme.deep} colors={[theme.deep]} />}>
    <View style={styles.topRow}>
      {logoUrl && !logoFailed
        ? <Image source={{ uri: logoUrl }} contentFit="contain" contentPosition="left" style={{ width: 170, height: 50 }} accessibilityLabel={studioName} onError={() => setLogoFailed(true)} />
        : <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: theme.text, fontSize: 26, fontWeight: "800", letterSpacing: -1.1 }}>{studioName}</Text>}
      <PressCard onPress={() => router.push("/(app)/profile" as never)} accessibilityLabel="Your profile" style={[styles.avatarButton, staffShadow.card, { backgroundColor: theme.surface }]}>
        <Avatar text={initials(user?.firstName, user?.lastName)} theme={theme} size={40} />
      </PressCard>
    </View>

    <View style={{ paddingHorizontal: 24, paddingTop: 24 }}>
      <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "600" }}>{longDay(new Date(now))}</Text>
      <Text accessibilityRole="header" style={[staffType.display, { color: theme.text, marginTop: 4 }]}>{greeting(new Date(now))}{user?.firstName ? `, ${user.firstName}` : ""}</Text>
    </View>

    {isOwner && <BreezeTodayCard firstName={user?.firstName} />}

    {!!error && <View style={[styles.errorBox, { backgroundColor: rgba(theme.danger, 0.09) }]}>
      <Ionicons name="alert-circle" size={18} color={theme.danger} />
      <Text style={{ flex: 1, color: theme.danger, fontSize: 14, fontWeight: "600" }}>{error}</Text>
    </View>}

    {hero
      ? <HeroCard item={hero.item} phase={hero.phase} now={now} photo={classPhoto(hero.item, photos)} theme={theme} onPress={() => open(hero.item)} />
      : <View style={[styles.emptyHero, staffShadow.raised, { backgroundColor: theme.brand }]}>
        <Text style={{ color: theme.onBrand, fontSize: 28, fontWeight: "800", letterSpacing: -0.9 }}>{loading || !items ? "Getting today ready" : "No classes today"}</Text>
        <Text style={{ color: theme.onBrand, fontSize: 15, fontWeight: "500", opacity: 0.9 }}>{loading || !items ? "One moment." : "Enjoy the quiet. Your week is one tap away."}</Text>
        {!loading && !!items && <PressCard onPress={() => router.navigate("/(app)/schedule" as never)} accessibilityLabel="See the week" style={[styles.heroButton, { backgroundColor: theme.onBrand }]}>
          <Text style={{ color: theme.brand, fontSize: 16, fontWeight: "800" }}>See the week</Text>
        </PressCard>}
      </View>}

    <View style={styles.tiles}>
      {tiles.map((tile) => <Tile key={tile.label} tile={tile} theme={theme} />)}
    </View>

    {today.length > 0 && <>
      <SectionHeader title="Today's classes" theme={theme} action={{ label: "Week", onPress: () => router.navigate("/(app)/schedule" as never) }} />
      <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 6 }}>
        {(showDone || finished.length === today.length ? today : today.filter((item) => classPhase(item, now) !== "done"))
          .map((item) => <ClassRow key={item.id} item={item} theme={theme} now={now} onPress={() => open(item)} />)}
        {finished.length > 0 && finished.length < today.length && <PressCard
          onPress={() => { try { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut) } catch { /* not supported */ } setShowDone((value) => !value) }}
          accessibilityLabel={showDone ? "Hide finished classes" : `Show ${plural(finished.length, "finished class", "finished classes")}`}
          style={[styles.showDone, { backgroundColor: theme.chip }]}>
          <Ionicons name={showDone ? "chevron-up" : "time-outline"} size={18} color={theme.text} />
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{showDone ? "Hide finished classes" : `Show ${plural(finished.length, "finished class", "finished classes")}`}</Text>
        </PressCard>}
      </View>
    </>}

    {inboxOn && latestThreads.length > 0 && <>
      <SectionHeader title="Messages" theme={theme} action={{ label: "See all", onPress: () => router.navigate("/(app)/inbox" as never) }} />
      <View style={[styles.messages, staffShadow.card, { backgroundColor: theme.surface }]}>
        {latestThreads.map((thread, index) => {
          const [first, ...rest] = thread.clientName.split(" ")
          const unread = thread.unreadCount > 0
          return <PressCard key={thread.clientId} onPress={() => router.push(`/(app)/inbox?clientId=${encodeURIComponent(thread.clientId)}` as never)}
            accessibilityLabel={`${thread.clientName}${unread ? ", unread" : ""}. ${thread.lastMessage?.body || ""}`}
            style={[styles.thread, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.line }]}>
            <Avatar text={initials(first, rest.join(" "))} theme={theme} size={44} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: unread ? "800" : "700" }}>{thread.clientName}</Text>
                <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "600" }}>{messageTime(thread.lastMessage?.createdAt)}</Text>
              </View>
              <Text numberOfLines={1} style={{ color: unread ? theme.text : theme.muted, fontSize: 14, fontWeight: unread ? "600" : "500" }}>
                {thread.lastMessage?.direction === "OUTBOUND" ? "You: " : ""}{(thread.lastMessage?.body || "").replace(/\s+/g, " ").trim()}
              </Text>
            </View>
            {unread && <View accessibilityElementsHidden style={[styles.unreadDot, { backgroundColor: theme.deep }]} />}
          </PressCard>
        })}
      </View>
    </>}
  </ScrollView>
    <StatusShade theme={theme} />
  </View>
}

type TileData = { label: string; value: string; detail: string; icon: keyof typeof Ionicons.glyphMap; ring?: number }

function checkedInTile(summary: ReturnType<typeof daySummary>): TileData {
  if (summary.checkedIn === null) return { label: "Checked in", value: "–", detail: "Open a class to check in", icon: "checkmark-circle-outline" }
  return {
    label: "Checked in",
    value: String(summary.checkedIn),
    detail: summary.booked > 0 ? `of ${summary.booked} booked` : "No one booked yet",
    icon: "checkmark-circle-outline",
    ring: summary.booked > 0 ? summary.checkedIn / summary.booked : undefined,
  }
}

function waitlistTile(summary: ReturnType<typeof daySummary>): TileData {
  if (summary.waitlist === null) return { label: "Waiting list", value: "–", detail: "Open a class to see it", icon: "hourglass-outline" }
  return {
    label: "Waiting list",
    value: String(summary.waitlist),
    detail: summary.waitlist > 0 ? `across ${plural(summary.classesWithWaitlist, "class", "classes")}` : "No one waiting",
    icon: "hourglass-outline",
  }
}

function messageTime(iso: string | null | undefined) {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  if (sameDay(date, new Date())) return timeLabel(iso)
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

function Tile({ tile, theme }: { tile: TileData; theme: StaffTheme }) {
  return <View accessible accessibilityLabel={`${tile.label}: ${tile.value}. ${tile.detail}`} style={[styles.tile, staffShadow.card, { backgroundColor: theme.surface }]}>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <View style={[styles.tileIcon, { backgroundColor: theme.soft }]}><Ionicons name={tile.icon} size={18} color={theme.deep} /></View>
      {typeof tile.ring === "number" && <Ring progress={tile.ring} size={30} thickness={4} color={theme.brand} track={theme.soft} />}
    </View>
    <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={{ color: theme.text, fontSize: 30, fontWeight: "800", letterSpacing: -1.1, marginTop: 12 }}>{tile.value}</Text>
    <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={{ color: theme.text, fontSize: 13, fontWeight: "700", marginTop: 2 }}>{tile.label}</Text>
    <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={{ color: theme.muted, fontSize: 12, fontWeight: "500", marginTop: 1 }}>{tile.detail || " "}</Text>
  </View>
}

function HeroCard({ item, phase, now, photo, theme, onPress }: {
  item: MobileScheduleItem; phase: "live" | "next" | "done"; now: number; photo: string | null; theme: StaffTheme; onPress: () => void
}) {
  const ink = photo ? "#FFFFFF" : theme.onBrand
  const minutes = durationMinutes(item)
  const teacher = (item.teacher.firstName || "").trim()
  const details = [teacher ? `with ${teacher}` : null, item.location.name, minutes ? `${minutes} min` : null].filter(Boolean).join(" · ")
  const chip = phase === "live" ? "On now" : phase === "next" ? `Up next · ${startsIn(item.startTime, now, timeLabel)}` : "Last class done"
  const checkedIn = typeof item.checkedInCount === "number" ? item.checkedInCount : null
  const booked = item.bookedCount
  const label = `${chip}. ${item.classType.name} at ${timeLabel(item.startTime)}. ${details}. ${booked} of ${item.capacity} booked.${checkedIn !== null ? ` ${checkedIn} checked in.` : ""}`
  return <PressCard onPress={onPress} accessibilityLabel={label} accessibilityHint="Opens the class list"
    style={[styles.hero, staffShadow.raised, { backgroundColor: theme.brand }]}>
    {photo && <>
      <Image source={{ uri: photo }} contentFit="cover" transition={200} style={StyleSheet.absoluteFill} accessible={false} />
      <LinearGradient colors={["rgba(0,0,0,0.35)", "rgba(0,0,0,0.45)", "rgba(0,0,0,0.82)"]} locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} />
    </>}
    <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
      <View style={[styles.heroChip, { backgroundColor: photo ? "rgba(255,255,255,0.94)" : rgba(theme.onBrand, 0.16) }]}>
        {phase === "live" && <View style={[styles.liveDot, { backgroundColor: photo ? "#D92D20" : theme.onBrand }]} />}
        <Text style={{ color: photo ? "#111111" : theme.onBrand, fontSize: 13, fontWeight: "800" }}>{chip}</Text>
      </View>
      <Ring progress={fillRatio(item)} size={78} thickness={7} color={ink} track={rgba(ink, 0.24)}>
        <Text style={{ color: ink, fontSize: 22, fontWeight: "800", letterSpacing: -0.8 }}>{booked}</Text>
        <Text style={{ color: ink, fontSize: 11, fontWeight: "700", opacity: 0.85, marginTop: -2 }}>of {item.capacity}</Text>
      </Ring>
    </View>
    <View style={{ gap: 4, marginTop: 2 }}>
      <Text style={{ color: ink, fontSize: 46, fontWeight: "800", letterSpacing: -1.9, lineHeight: 50 }}>{timeLabel(item.startTime)}</Text>
      <Text numberOfLines={2} style={{ color: ink, fontSize: 24, fontWeight: "700", letterSpacing: -0.6 }}>{item.classType.name}</Text>
      {!!details && <Text numberOfLines={2} style={{ color: ink, fontSize: 15, fontWeight: "500", opacity: 0.92 }}>{details}</Text>}
    </View>
    <View style={{ gap: 8, marginTop: 18 }}>
      <Text style={{ color: ink, fontSize: 14, fontWeight: "700" }}>
        {checkedIn !== null ? `${checkedIn} of ${booked} checked in` : `${booked} booked · ${Math.max(0, item.capacity - booked)} places left`}
      </Text>
      <FillBar progress={checkedIn !== null ? (booked > 0 ? checkedIn / booked : 0) : fillRatio(item)} color={ink} track={rgba(ink, 0.24)} height={5} />
    </View>
    <View style={[styles.heroButton, { backgroundColor: photo ? "#FFFFFF" : theme.onBrand, marginTop: 18 }]}>
      <Text style={{ color: photo ? "#111111" : theme.brand, fontSize: 16, fontWeight: "800" }}>Open class</Text>
      <Ionicons name="arrow-forward" size={18} color={photo ? "#111111" : theme.brand} />
    </View>
  </PressCard>
}

const styles = StyleSheet.create({
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 24, minHeight: 50 },
  avatarButton: { width: 50, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center" },
  errorBox: { flexDirection: "row", gap: 9, marginHorizontal: 24, marginTop: 16, padding: 14, borderRadius: 18 },
  hero: { marginTop: 20, marginHorizontal: 20, borderRadius: 30, overflow: "hidden", padding: 20 },
  heroChip: { flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 8, paddingHorizontal: 13, borderRadius: 16 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  heroButton: { flexDirection: "row", gap: 8, alignSelf: "flex-start", height: 48, paddingHorizontal: 22, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  emptyHero: { marginTop: 20, marginHorizontal: 20, borderRadius: 30, paddingVertical: 26, paddingHorizontal: 22, gap: 12 },
  tiles: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12, paddingHorizontal: 20, paddingTop: 16 },
  // Same width and height for all four tiles, whatever the numbers or text size.
  tile: { flexGrow: 0, flexShrink: 0, width: "48.4%", height: 150, borderRadius: 24, padding: 16, overflow: "hidden" },
  tileIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  messages: { marginHorizontal: 16, marginTop: 6, borderRadius: 24, overflow: "hidden" },
  thread: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 13, paddingHorizontal: 16, minHeight: 68 },
  showDone: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 52, borderRadius: 20 },
  unreadDot: { width: 10, height: 10, borderRadius: 5 },
})
