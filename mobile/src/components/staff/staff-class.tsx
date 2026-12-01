import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, Alert, Animated, LayoutAnimation, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { ApiError, mobileApi } from "@/src/lib/api"
import { phoneLinkTarget } from "@/src/lib/phone-links"
import { CANCELLABLE, CHANGED_KINDS, cancelBookingQuestion, formatSlot, moveBookingQuestion, movedMessage } from "@/src/components/staff-booking-actions"
import type { MobileScheduleDetailResponse, MobileStaffMoveTarget } from "@/src/types/mobile"
import { timeLabel } from "../member/member-format"
import { MemberSheet } from "../member/member-ui"
import { initials, nextCheckStatus, rosterMatches, rosterStatusLabel, type RosterFilter } from "./staff-logic"
import { haptic, rgba, staffColors, staffShadow, useStaffTheme, type StaffTheme } from "./staff-theme"
import { Avatar, FillBar, RoundButton, Segmented } from "./staff-ui"

type Booking = NonNullable<MobileScheduleDetailResponse["recentBookings"]>[number]
type AttendanceStatus = "CONFIRMED" | "COMPLETED" | "NO_SHOW"

function fullName(booking: Booking) {
  return `${booking.client.firstName} ${booking.client.lastName}`.trim()
}

function calmLayout() {
  try { LayoutAnimation.configureNext(LayoutAnimation.create(200, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity)) } catch { /* not supported here */ }
}

/** The class list for owners and instructors (new team look): one tap to check someone in. */
export function StaffClass() {
  const router = useRouter()
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()
  const theme = useStaffTheme()
  const { token } = useAuth()
  const params = useLocalSearchParams<{ sessionId?: string; photo?: string }>()
  const sessionId = String(params.sessionId || "").trim()
  const photo = /^https:\/\//i.test(String(params.photo || "")) ? String(params.photo) : null

  const [data, setData] = useState<MobileScheduleDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [statuses, setStatuses] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [filter, setFilter] = useState<RosterFilter>("all")
  const [actionsFor, setActionsFor] = useState<Booking | null>(null)
  const [moving, setMoving] = useState<Booking | null>(null)

  const load = useCallback(async (isRefresh = false) => {
    if (!token || !sessionId) { setLoading(false); return }
    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    try {
      const response = await mobileApi.scheduleDetail(token, sessionId)
      setData(response)
      setStatuses({})
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn't load this class. Pull down to try again.")
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [sessionId, token])

  useEffect(() => { void load() }, [load])

  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack()
    else router.navigate("/(app)/schedule" as never)
  }

  const session = data?.session
  const roster = useMemo(() => (data?.recentBookings || [])
    .filter((booking) => booking.status !== "CANCELLED")
    .map((booking) => ({ ...booking, status: (statuses[booking.id] || booking.status) as Booking["status"] }))
    .sort((a, b) => fullName(a).localeCompare(fullName(b))), [data?.recentBookings, statuses])
  const here = roster.filter((booking) => booking.status === "COMPLETED").length
  const notHere = roster.length - here
  const shown = roster.filter((booking) => rosterMatches(booking.status, filter))

  const setAttendance = useCallback(async (booking: Booking, status: AttendanceStatus) => {
    if (!token || !session || busy[booking.id]) return
    const before = statuses[booking.id] || booking.status
    calmLayout()
    setStatuses((current) => ({ ...current, [booking.id]: status }))
    setBusy((current) => ({ ...current, [booking.id]: true }))
    setError(null)
    setNotice(null)
    if (status === "COMPLETED") haptic.success()
    else haptic.tap()
    try {
      await mobileApi.updateAttendance(token, session.id, booking.id, status)
    } catch (err) {
      haptic.warning()
      setStatuses((current) => ({ ...current, [booking.id]: before }))
      setError(err instanceof Error ? err.message : "That didn't save. Please try again.")
    } finally {
      setBusy((current) => ({ ...current, [booking.id]: false }))
    }
  }, [busy, session, statuses, token])

  const afterChange = useCallback((message: string, kind: "success" | "error") => {
    if (kind === "success") { setError(null); setNotice(message); haptic.success() }
    else { setNotice(null); setError(message); haptic.warning() }
    void load(true)
  }, [load])

  const cancelBooking = useCallback((booking: Booking) => {
    if (!token || !session) return
    const name = fullName(booking)
    Alert.alert("Cancel booking?", cancelBookingQuestion(name), [
      { text: "Keep booking", style: "cancel" },
      {
        text: "Cancel booking",
        style: "destructive",
        onPress: () => {
          setBusy((current) => ({ ...current, [booking.id]: true }))
          mobileApi.staffCancelBooking(token, session.id, booking.id)
            .then((result) => afterChange(result.message || "Booking cancelled.", "success"))
            .catch((err) => afterChange(err instanceof Error ? err.message : "Could not cancel the booking", "error"))
            .finally(() => setBusy((current) => ({ ...current, [booking.id]: false })))
        },
      },
    ])
  }, [afterChange, session, token])

  // One sheet closes before the next thing opens.
  const later = (action: () => void) => { setActionsFor(null); setTimeout(action, 260) }

  const dateLine = session
    ? `${new Date(session.startTime).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${timeLabel(session.startTime)}–${timeLabel(session.endTime)}`
    : ""
  const teacher = session ? [session.teacher.firstName, session.teacher.lastName].filter(Boolean).join(" ").trim() : ""
  const ink = photo ? "#FFFFFF" : theme.onBrand

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={theme.deep} colors={[theme.deep]} progressViewOffset={insets.top} />}>
      <View style={[styles.hero, { backgroundColor: theme.brand, paddingTop: insets.top + 10 }]}>
        {photo && <>
          <Image source={{ uri: photo }} contentFit="cover" transition={200} style={StyleSheet.absoluteFill} accessible={false} />
          <LinearGradient colors={["rgba(0,0,0,0.55)", "rgba(0,0,0,0.45)", "rgba(0,0,0,0.8)"]} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />
        </>}
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <RoundButton icon="chevron-back" label="Back" onPress={goBack} theme={theme} onBrand={!photo} />
          <RoundButton icon="refresh" label="Refresh the list" onPress={() => void load(true)} theme={theme} onBrand={!photo} />
        </View>
        {session ? <>
          <Text accessibilityRole="header" numberOfLines={3} style={{ color: ink, fontSize: 30, fontWeight: "800", letterSpacing: -1.1, lineHeight: 34, marginTop: 18 }}>{session.classType.name}</Text>
          <Text style={{ color: ink, fontSize: 16, fontWeight: "700", marginTop: 6 }}>{dateLine}</Text>
          <Text numberOfLines={2} style={{ color: ink, fontSize: 15, fontWeight: "500", opacity: 0.92, marginTop: 2 }}>{[teacher ? `with ${teacher}` : null, session.location.name].filter(Boolean).join(" · ")}</Text>
          <View style={styles.statRow}>
            <StatPill label="Booked" value={`${session.bookedCount}/${session.capacity}`} ink={ink} />
            <StatPill label="Here" value={String(here)} ink={ink} />
            <StatPill label="Waiting" value={String(session.waitlistCount)} ink={ink} />
          </View>
        </> : <Text style={{ color: ink, fontSize: 26, fontWeight: "800", marginTop: 18 }}>{loading ? "Loading the class" : "Class not found"}</Text>}
      </View>

      {!!error && <View accessibilityRole="alert" style={[styles.note, { backgroundColor: rgba(theme.danger, 0.09) }]}>
        <Ionicons name="alert-circle" size={18} color={theme.danger} />
        <Text style={{ flex: 1, color: theme.danger, fontSize: 14, fontWeight: "600", lineHeight: 19 }}>{error}</Text>
      </View>}
      {!!notice && <View accessibilityLiveRegion="polite" style={[styles.note, { backgroundColor: staffColors.successSoft }]}>
        <Ionicons name="checkmark-circle" size={18} color={staffColors.success} />
        <Text style={{ flex: 1, color: staffColors.success, fontSize: 14, fontWeight: "600", lineHeight: 19 }}>{notice}</Text>
      </View>}

      {session && <>
        <View style={[styles.progressCard, staffShadow.card, { backgroundColor: theme.surface }]}>
          <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
            <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.5 }}>{here} of {roster.length} here</Text>
            {roster.length > 0 && <Text style={{ color: here === roster.length ? staffColors.success : theme.muted, fontSize: 14, fontWeight: "700" }}>{here === roster.length ? "Everyone's in" : `${notHere} to go`}</Text>}
          </View>
          <FillBar progress={roster.length > 0 ? here / roster.length : 0} color={staffColors.success} track={theme.chip} height={8} />
        </View>

        <View style={{ paddingHorizontal: 16, paddingTop: 14 }}>
          <Segmented<RosterFilter> theme={theme} value={filter} onChange={(value) => { calmLayout(); setFilter(value) }}
            options={[{ value: "all", label: "Everyone" }, { value: "waiting", label: "Not here yet" }, { value: "here", label: "Here" }]} />
        </View>

        <View style={[styles.rosterCard, staffShadow.card, { backgroundColor: theme.surface }]}>
          {shown.length === 0 && <View style={{ alignItems: "center", paddingVertical: 28, paddingHorizontal: 20, gap: 6 }}>
            <Ionicons name={filter === "waiting" && roster.length > 0 ? "happy-outline" : "people-outline"} size={28} color={theme.deep} />
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>
              {roster.length === 0 ? "No one booked yet" : filter === "waiting" ? "Everyone's checked in" : "No one checked in yet"}
            </Text>
          </View>}
          {shown.map((booking, index) => <RosterRow key={booking.id} booking={booking} theme={theme} first={index === 0} busy={!!busy[booking.id]}
            onCheck={() => { const next = nextCheckStatus(booking.status); if (next) void setAttendance(booking, next) }}
            onMore={() => { haptic.tap(); setActionsFor(booking) }} />)}
        </View>

        <View style={[styles.details, { backgroundColor: theme.chip }]}>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", letterSpacing: 0.8 }}>ABOUT THIS CLASS</Text>
          {!!teacher && <Detail icon="person-outline" text={`Taught by ${teacher}`} theme={theme} />}
          <Detail icon="location-outline" text={[session.location.name, session.location.address, session.location.city].filter((part) => String(part || "").trim()).join(", ")} theme={theme} />
          {session.classType.duration > 0 && <Detail icon="time-outline" text={`${session.classType.duration} minutes`} theme={theme} />}
          {!!session.notes && <Detail icon="document-text-outline" text={session.notes} theme={theme} />}
          {!!session.classType.description && <Detail icon="information-circle-outline" text={session.classType.description} theme={theme} />}
        </View>
      </>}
    </ScrollView>

    <ActionsSheet booking={actionsFor} theme={theme} canChange={data?.canChangeBookings === true}
      onClose={() => setActionsFor(null)}
      onStatus={(booking, status) => later(() => void setAttendance(booking, status))}
      onMove={(booking) => later(() => setMoving(booking))}
      onCancel={(booking) => later(() => cancelBooking(booking))} />

    {session && token && <MoveSheet booking={moving} token={token} sessionId={session.id} theme={theme} onClose={() => setMoving(null)}
      onDone={(message, kind) => afterChange(message, kind)} />}
  </View>
}

function StatPill({ label, value, ink }: { label: string; value: string; ink: string }) {
  return <View accessible accessibilityLabel={`${label}: ${value}`} style={[styles.statPill, { backgroundColor: rgba(ink, 0.16) }]}>
    <Text style={{ color: ink, fontSize: 20, fontWeight: "800", letterSpacing: -0.5 }}>{value}</Text>
    <Text style={{ color: ink, fontSize: 12, fontWeight: "700", opacity: 0.9 }}>{label}</Text>
  </View>
}

function Detail({ icon, text, theme }: { icon: keyof typeof Ionicons.glyphMap; text: string; theme: StaffTheme }) {
  if (!text.trim()) return null
  return <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
    <Ionicons name={icon} size={18} color={theme.muted} style={{ marginTop: 1 }} />
    <Text style={{ flex: 1, color: theme.text, fontSize: 15, fontWeight: "500", lineHeight: 21 }}>{text}</Text>
  </View>
}

function RosterRow({ booking, theme, first, busy, onCheck, onMore }: {
  booking: Booking; theme: StaffTheme; first: boolean; busy: boolean; onCheck: () => void; onMore: () => void
}) {
  const name = fullName(booking)
  const isHere = booking.status === "COMPLETED"
  const noShow = booking.status === "NO_SHOW"
  const canCheck = nextCheckStatus(booking.status) !== null
  const pop = useRef(new Animated.Value(1)).current
  const wasHere = useRef(isHere)
  useEffect(() => {
    if (isHere && !wasHere.current) {
      pop.setValue(0.7)
      Animated.spring(pop, { toValue: 1, useNativeDriver: true, damping: 9, stiffness: 260, mass: 0.7 }).start()
    }
    wasHere.current = isHere
  }, [isHere, pop])
  const statusColor = isHere ? staffColors.success : noShow ? theme.danger : theme.muted
  return <View style={[styles.rosterRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.line }]}>
    <View>
      <Avatar text={initials(booking.client.firstName, booking.client.lastName)} theme={theme} size={46} />
      {isHere && <View style={[styles.badge, { backgroundColor: staffColors.success, borderColor: theme.surface }]}><Ionicons name="checkmark" size={11} color="#FFFFFF" /></View>}
    </View>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Text numberOfLines={1} style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>{name}</Text>
      <Text style={{ color: statusColor, fontSize: 13, fontWeight: "700" }}>{rosterStatusLabel(booking.status)}</Text>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={`More for ${name}`} hitSlop={4} onPress={onMore}
      style={({ pressed }) => [styles.moreButton, { backgroundColor: pressed ? theme.chip : "transparent" }]}>
      <Ionicons name="ellipsis-horizontal" size={22} color={theme.muted} />
    </Pressable>
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: isHere, disabled: !canCheck || busy, busy }}
      accessibilityLabel={isHere ? `${name} is here. Tap to undo` : `Check in ${name}`} disabled={!canCheck || busy} onPress={onCheck}
      style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.9 : 1 }], opacity: canCheck ? 1 : 0.35 })}>
      <Animated.View style={[styles.check, isHere
        ? { backgroundColor: staffColors.success, borderColor: staffColors.success }
        : { backgroundColor: theme.surface, borderColor: noShow ? rgba(theme.danger, 0.45) : rgba(theme.text, 0.22) },
      { transform: [{ scale: pop }] }]}>
        {busy && !isHere ? <ActivityIndicator size="small" color={theme.deep} />
          : <Ionicons name="checkmark" size={24} color={isHere ? "#FFFFFF" : rgba(theme.text, 0.28)} />}
      </Animated.View>
    </Pressable>
  </View>
}

function SheetRow({ icon, label, onPress, theme, tone = "normal", hint }: {
  icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; theme: StaffTheme; tone?: "normal" | "danger"; hint?: string
}) {
  const color = tone === "danger" ? theme.danger : theme.text
  return <Pressable accessibilityRole="button" accessibilityLabel={hint ? `${label}, ${hint}` : label} onPress={() => { haptic.tap(); onPress() }}
    style={({ pressed }) => [styles.sheetRow, { backgroundColor: pressed ? theme.chip : theme.surface }]}>
    <View style={[styles.sheetIcon, { backgroundColor: tone === "danger" ? rgba(theme.danger, 0.1) : theme.soft }]}>
      <Ionicons name={icon} size={20} color={tone === "danger" ? theme.danger : theme.deep} />
    </View>
    <View style={{ flex: 1, gap: 1 }}>
      <Text style={{ color, fontSize: 16, fontWeight: "700" }}>{label}</Text>
      {!!hint && <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{hint}</Text>}
    </View>
  </Pressable>
}

function ActionsSheet({ booking, theme, canChange, onClose, onStatus, onMove, onCancel }: {
  booking: Booking | null; theme: StaffTheme; canChange: boolean; onClose: () => void
  onStatus: (booking: Booking, status: AttendanceStatus) => void; onMove: (booking: Booking) => void; onCancel: (booking: Booking) => void
}) {
  // Keep the last person while the sheet slides away.
  const last = useRef<Booking | null>(null)
  if (booking) last.current = booking
  const shown = booking || last.current
  const phone = shown ? phoneLinkTarget(shown.client.phone) : null
  const email = String(shown?.client.email || "").trim()
  const status = shown?.status || ""
  const open = (url: string) => { onClose(); void Linking.openURL(url).catch(() => undefined) }
  return <MemberSheet visible={!!booking} onClose={onClose} theme={theme} label={shown ? `Options for ${fullName(shown)}` : "Options"}>
    {shown && <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 8 }}>
        <Avatar text={initials(shown.client.firstName, shown.client.lastName)} theme={theme} size={52} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.text, fontSize: 24, fontWeight: "800", letterSpacing: -0.8 }}>{fullName(shown)}</Text>
          <Text style={{ color: theme.muted, fontSize: 14, fontWeight: "600" }}>{rosterStatusLabel(status)}</Text>
        </View>
      </View>
      {(status === "CONFIRMED" || status === "COMPLETED") && <SheetRow icon="close-circle-outline" label="No-show" hint="They didn't come" theme={theme} onPress={() => onStatus(shown, "NO_SHOW")} />}
      {(status === "COMPLETED" || status === "NO_SHOW") && <SheetRow icon="arrow-undo-outline" label="Back to booked" theme={theme} onPress={() => onStatus(shown, "CONFIRMED")} />}
      {canChange && status === "CONFIRMED" && <SheetRow icon="swap-horizontal" label="Move to another class" hint="Their credit moves with them" theme={theme} onPress={() => onMove(shown)} />}
      {!!phone && <SheetRow icon="call-outline" label="Call" hint={shown.client.phone || undefined} theme={theme} onPress={() => open(`tel:${phone}`)} />}
      {!!phone && <SheetRow icon="chatbubble-outline" label="Text" hint={shown.client.phone || undefined} theme={theme} onPress={() => open(`sms:${phone}`)} />}
      {!!email && <SheetRow icon="mail-outline" label="Email" hint={email} theme={theme} onPress={() => open(`mailto:${email}`)} />}
      {canChange && CANCELLABLE.has(status) && <SheetRow icon="trash-outline" label="Cancel booking" tone="danger" theme={theme} onPress={() => onCancel(shown)} />}
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.closeButton}>
        <Text style={{ color: theme.deep, fontSize: 16, fontWeight: "700" }}>Close</Text>
      </Pressable>
    </View>}
  </MemberSheet>
}

function MoveSheet({ booking, token, sessionId, theme, onClose, onDone }: {
  booking: Booking | null; token: string; sessionId: string; theme: StaffTheme; onClose: () => void; onDone: (message: string, kind: "success" | "error") => void
}) {
  const [loadingTargets, setLoadingTargets] = useState(false)
  const [blocker, setBlocker] = useState<string | null>(null)
  const [targets, setTargets] = useState<MobileStaffMoveTarget[]>([])
  const [working, setWorking] = useState(false)
  const last = useRef<Booking | null>(null)
  if (booking) last.current = booking
  const shown = booking || last.current
  const name = shown ? fullName(shown) : ""

  useEffect(() => {
    if (!booking) return
    let cancelled = false
    setLoadingTargets(true)
    setBlocker(null)
    setTargets([])
    mobileApi.staffMoveTargets(token, sessionId, booking.id)
      .then((result) => { if (!cancelled) { setBlocker(result.blocker); setTargets(result.targets || []) } })
      .catch((err) => { if (!cancelled) setBlocker(err instanceof Error ? err.message : "Classes could not be loaded.") })
      .finally(() => { if (!cancelled) setLoadingTargets(false) })
    return () => { cancelled = true }
  }, [booking, sessionId, token])

  const moveTo = (target: MobileStaffMoveTarget) => {
    if (!booking) return
    Alert.alert("Move booking?", moveBookingQuestion(name, target), [
      { text: "Not now", style: "cancel" },
      {
        text: "Move",
        onPress: () => {
          setWorking(true)
          mobileApi.staffMoveBooking(token, sessionId, booking.id, target.id)
            .then(() => { onClose(); onDone(movedMessage(name, target), "success") })
            .catch((err) => {
              const payload = err instanceof ApiError ? (err.payload as { kind?: string } | null) : null
              if (payload?.kind && CHANGED_KINDS.has(payload.kind)) onClose()
              onDone(err instanceof Error ? err.message : "Could not move the booking", "error")
            })
            .finally(() => setWorking(false))
        },
      },
    ])
  }

  return <MemberSheet visible={!!booking} onClose={onClose} theme={theme} label={`Move ${name}`}>
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.text, fontSize: 26, fontWeight: "800", letterSpacing: -0.9 }}>Move {name}</Text>
      <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500", marginBottom: 6 }}>Pick another class. Their credit moves with them.</Text>
      {loadingTargets ? <ActivityIndicator color={theme.deep} style={{ marginVertical: 26 }} />
        : blocker ? <View style={[styles.note, { marginHorizontal: 0, marginTop: 0, backgroundColor: staffColors.warnSoft }]}>
          <Ionicons name="information-circle" size={18} color={theme.warn} />
          <Text style={{ flex: 1, color: theme.warn, fontSize: 14, fontWeight: "600", lineHeight: 19 }}>{blocker}</Text>
        </View>
          : targets.length === 0 ? <Text style={{ color: theme.muted, fontSize: 15 }}>No class in the next four weeks has a free space for them.</Text>
            : targets.map((target) => <Pressable key={target.id} accessibilityRole="button" disabled={working}
              accessibilityLabel={`${target.className}, ${formatSlot(target)}, ${target.locationName}, ${target.spotsLeft} space${target.spotsLeft === 1 ? "" : "s"} left`}
              onPress={() => { haptic.tap(); moveTo(target) }}
              style={({ pressed }) => [styles.target, staffShadow.card, { backgroundColor: pressed ? theme.chip : theme.surface, opacity: working ? 0.5 : 1 }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>{target.className}</Text>
                <Text style={{ color: theme.deep, fontSize: 14, fontWeight: "700" }}>{formatSlot(target)}</Text>
                <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{target.locationName} · {target.spotsLeft} space{target.spotsLeft === 1 ? "" : "s"} left</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.muted} />
            </Pressable>)}
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} disabled={working} style={styles.closeButton}>
        <Text style={{ color: theme.deep, fontSize: 16, fontWeight: "700" }}>Close</Text>
      </Pressable>
    </View>
  </MemberSheet>
}

const styles = StyleSheet.create({
  hero: { paddingHorizontal: 20, paddingBottom: 22, borderBottomLeftRadius: 32, borderBottomRightRadius: 32, overflow: "hidden" },
  statRow: { flexDirection: "row", gap: 10, marginTop: 18 },
  statPill: { flex: 1, borderRadius: 20, paddingVertical: 12, paddingHorizontal: 14, gap: 1 },
  note: { flexDirection: "row", alignItems: "flex-start", gap: 9, marginHorizontal: 16, marginTop: 14, padding: 14, borderRadius: 18 },
  progressCard: { marginHorizontal: 16, marginTop: 16, borderRadius: 24, padding: 18, gap: 12 },
  rosterCard: { marginHorizontal: 16, marginTop: 14, borderRadius: 24, overflow: "hidden" },
  rosterRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingLeft: 14, paddingRight: 12, minHeight: 72 },
  badge: { position: "absolute", right: -2, bottom: -2, width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  moreButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  check: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  details: { marginHorizontal: 16, marginTop: 16, borderRadius: 24, padding: 18, gap: 12 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 60, paddingHorizontal: 12, borderRadius: 18 },
  sheetIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  closeButton: { height: 52, alignItems: "center", justifyContent: "center", marginTop: 4 },
  target: { flexDirection: "row", alignItems: "center", gap: 10, padding: 16, borderRadius: 20 },
})
