import { useCallback, useEffect, useState } from "react"
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native"
import { useFocusEffect, useRouter } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName } from "@/src/lib/theme"
import type { MobileReferralResponse, MobileScheduleItem } from "@/src/types/mobile"
import { ClassPill, classActionWord } from "./class-sheet"
import { durationMinutes, greeting, hasStarted, longDay, relativeDay, remainingSpotsFor, spotsText, teacherFirstName, timeLabel } from "./member-format"
import { haptic, memberAppSettings, memberShadow, memberTabBarSpace, memberType, classPhoto, rgba, useMemberTheme, type MemberTheme } from "./member-theme"
import { InlineError, Thumb } from "./member-ui"
import { useMemberBooking } from "./use-member-booking"
import { useMemberInboxDot } from "./member-messages"

type LiveReferral = Extract<MobileReferralResponse, { live: true }>

export function MemberHome() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const theme = useMemberTheme()
  const { width } = useWindowDimensions()
  const { user, token, bootstrap } = useAuth()
  const booking = useMemberBooking()
  const { refresh, loading, upcoming, lookahead, effectiveLocation, error, openClass } = booking
  const photos = memberAppSettings(bootstrap).photos
  const inboxEnabled = bootstrap?.features?.inboxEnabled !== false
  const inboxDot = useMemberInboxDot(inboxEnabled)
  const logoUrl = bootstrap?.brandingFoundation?.branding?.logoUrl || null
  const studioName = getStudioAppDisplayName(bootstrap?.studio?.name || user?.studio?.name || mobileConfig.studioName)
  const [logoFailed, setLogoFailed] = useState(false)
  const [referral, setReferral] = useState<LiveReferral | null>(null)

  useFocusEffect(useCallback(() => { void refresh() }, [refresh]))

  // The same check the Profile's "Refer a friend" entry makes: shown only while the studio runs it.
  const isClient = user?.role === "CLIENT"
  useEffect(() => {
    let cancelled = false
    if (!token || !isClient) { setReferral(null); return }
    mobileApi.referrals(token)
      .then((response) => { if (!cancelled) setReferral(response.live ? response : null) })
      .catch(() => { if (!cancelled) setReferral(null) })
    return () => { cancelled = true }
  }, [isClient, token])

  const now = Date.now()
  const booked = (upcoming?.items || [])
    .filter((item) => !!item.bookingId && new Date(item.endTime).getTime() > now)
    .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
  const next = booked[0] || null
  const others = booked.slice(1)
  const picks = (lookahead?.items || [])
    .filter((item) => !item.bookingId && !hasStarted(item, now) && remainingSpotsFor(item) > 0 && (!effectiveLocation || item.location.id === effectiveLocation)
      && (item.canBook || item.canCheckoutInApp || item.canCheckoutOnWeb || (item.bookingOptions?.length || 0) > 0))
    .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
    .slice(0, 8)

  const open = (item: MobileScheduleItem) => { haptic.tap(); openClass(item) }
  const goBook = () => router.navigate("/(app)/schedule" as never)
  const heroWidth = width - 48

  return <ScrollView style={{ flex: 1, backgroundColor: theme.canvas }}
    contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: memberTabBarSpace(insets.bottom) }}
    refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void refresh()} tintColor={theme.deep} colors={[theme.deep]} />}>
    <View style={styles.topRow}>
      {logoUrl && !logoFailed
        ? <Image source={{ uri: logoUrl }} contentFit="contain" contentPosition="left" style={{ width: 170, height: 54 }} accessibilityLabel={studioName} onError={() => setLogoFailed(true)} />
        : <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: theme.text, fontSize: 26, fontWeight: "800", letterSpacing: -1.1 }}>{studioName}</Text>}
      {inboxEnabled && <Pressable accessibilityRole="button" accessibilityLabel={inboxDot ? "Messages, new message" : "Messages"} onPress={() => { haptic.tap(); router.push("/(app)/inbox" as never) }}
        style={[styles.roundButton, { backgroundColor: theme.surface }, memberShadow.card]}>
        <Ionicons name="chatbubble-outline" size={22} color={theme.text} />
        {inboxDot && <View style={[styles.inboxDot, { borderColor: theme.surface }]} />}
      </Pressable>}
    </View>

    <View style={{ paddingHorizontal: 24, paddingTop: 26 }}>
      <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "600" }}>{longDay(new Date())}</Text>
      <Text accessibilityRole="header" style={[memberType.display, { color: theme.text, marginTop: 4 }]}>{greeting()}{user?.firstName ? `, ${user.firstName}` : ""}</Text>
    </View>

    {!!error && <View style={{ marginHorizontal: 24, marginTop: 16 }}><InlineError message={error} theme={theme} /></View>}

    {next ? <HeroCard item={next} photo={classPhoto(next, photos)} theme={theme} width={heroWidth} onPress={() => open(next)} />
      : <View style={[styles.emptyHero, { backgroundColor: theme.brand }]}>
        <Text style={{ color: theme.onBrand, fontSize: 26, fontWeight: "800", letterSpacing: -0.8 }}>{loading && !upcoming ? "Loading your classes" : "Nothing booked yet"}</Text>
        <Text style={{ color: theme.onBrand, fontSize: 15, fontWeight: "500", opacity: 0.9 }}>Pick a class and you&apos;re in with three taps.</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Find a class" onPress={goBook} style={[styles.findButton, { backgroundColor: theme.onBrand }]}>
          <Text style={{ color: theme.brand, fontSize: 16, fontWeight: "700" }}>Find a class</Text>
        </Pressable>
      </View>}

    {picks.length > 0 && <>
      <View style={styles.sectionRow}>
        <Text accessibilityRole="header" style={[memberType.title, { color: theme.text }]}>Book your next one</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="See all classes" onPress={goBook} hitSlop={8} style={{ minHeight: 44, justifyContent: "center", paddingLeft: 12 }}>
          <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "600" }}>See all</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingHorizontal: 24, paddingTop: 4, paddingBottom: 8 }}>
        {picks.map((item) => <PickCard key={item.id} item={item} photo={classPhoto(item, photos)} theme={theme} onPress={() => open(item)} />)}
      </ScrollView>
    </>}

    {others.length > 0 && <>
      <View style={styles.sectionRow}>
        <Text accessibilityRole="header" style={[memberType.title, { color: theme.text }]}>Upcoming</Text>
      </View>
      <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 4 }}>
        {others.map((item) => <Pressable key={item.bookingId || item.id} accessibilityRole="button"
          accessibilityLabel={`${item.classType.name}, ${relativeDay(item.startTime)} at ${timeLabel(item.startTime)}, booked`}
          onPress={() => open(item)} style={[styles.row, { backgroundColor: theme.surface }, memberShadow.card]}>
          <Thumb photo={classPhoto(item, photos)} fallback={timeLabel(item.startTime)} theme={theme} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ color: theme.deep, fontSize: 13, fontWeight: "700" }}>{relativeDay(item.startTime)} · {timeLabel(item.startTime)}</Text>
            <Text numberOfLines={1} style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>{item.classType.name}</Text>
            <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{[teacherFirstName(item), item.location.name].filter(Boolean).join(" · ")}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.muted} />
        </Pressable>)}
      </View>
    </>}

    {referral && <Pressable accessibilityRole="button" accessibilityLabel="Bring a friend" accessibilityHint={referral.offerSentence}
      onPress={() => { haptic.tap(); router.push("/(app)/refer-a-friend" as never) }}
      style={[styles.friend, { backgroundColor: theme.soft }]}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>Bring a friend</Text>
        <Text style={{ color: theme.muted, fontSize: 14, fontWeight: "500", lineHeight: 19 }}>{referral.offerSentence}</Text>
      </View>
      <View style={[styles.sharePill, { backgroundColor: theme.surface }]}><Text style={{ color: theme.text, fontSize: 14, fontWeight: "700" }}>Share</Text></View>
    </Pressable>}
  </ScrollView>
}

function HeroCard({ item, photo, theme, width, onPress }: { item: MobileScheduleItem; photo: string | null; theme: MemberTheme; width: number; onPress: () => void }) {
  const minutes = durationMinutes(item)
  const teacher = teacherFirstName(item)
  const details = [teacher ? `with ${teacher}` : null, item.location.name, minutes ? `${minutes} min` : null].filter(Boolean).join(" · ")
  const label = `Your next class · ${relativeDay(item.startTime)}`
  const ink = photo ? "#FFFFFF" : theme.onBrand
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${item.classType.name} at ${timeLabel(item.startTime)}, ${details}`} onPress={onPress}
    style={({ pressed }) => [styles.hero, memberShadow.raised, { width, backgroundColor: photo ? theme.soft : theme.brand, height: photo ? 388 : undefined, minHeight: photo ? undefined : 250, transform: [{ scale: pressed ? 0.985 : 1 }] }]}>
    {photo && <>
      <Image source={{ uri: photo }} contentFit="cover" transition={200} style={StyleSheet.absoluteFill} accessible={false} />
      <LinearGradient colors={["rgba(0,0,0,0.05)", "rgba(0,0,0,0.05)", "rgba(0,0,0,0.78)"]} locations={[0, 0.3, 1]} style={StyleSheet.absoluteFill} />
    </>}
    <View style={[styles.heroChip, { backgroundColor: photo ? "rgba(255,255,255,0.94)" : rgba(theme.onBrand, 0.14) }]}>
      <Text style={{ color: photo ? "#111111" : theme.onBrand, fontSize: 13, fontWeight: "700" }}>{label}</Text>
    </View>
    <View style={styles.heroText}>
      <Text style={{ color: ink, fontSize: 46, fontWeight: "800", letterSpacing: -1.9, lineHeight: 50 }}>{timeLabel(item.startTime)}</Text>
      <Text numberOfLines={2} style={{ color: ink, fontSize: 24, fontWeight: "700", letterSpacing: -0.6 }}>{item.classType.name}</Text>
      {!!details && <Text numberOfLines={2} style={{ color: ink, fontSize: 15, fontWeight: "500", opacity: 0.92 }}>{details}</Text>}
    </View>
  </Pressable>
}

function PickCard({ item, photo, theme, onPress }: { item: MobileScheduleItem; photo: string | null; theme: MemberTheme; onPress: () => void }) {
  const teacher = teacherFirstName(item)
  const spots = spotsText(item)
  return <Pressable accessibilityRole="button" accessibilityLabel={`${item.classType.name}, ${relativeDay(item.startTime)} at ${timeLabel(item.startTime)}. ${spots}. ${classActionWord(item)}`} onPress={onPress}
    style={({ pressed }) => [styles.pick, memberShadow.card, { backgroundColor: theme.surface, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
    {photo && <Image source={{ uri: photo }} contentFit="cover" transition={150} style={{ width: 168, height: 132 }} accessible={false} />}
    <View style={{ gap: 3, paddingHorizontal: 14, paddingTop: photo ? 12 : 16, paddingBottom: 14, flex: 1 }}>
      <Text style={{ color: theme.deep, fontSize: 13, fontWeight: "700" }}>{relativeDay(item.startTime)} · {timeLabel(item.startTime)}</Text>
      <Text numberOfLines={2} style={{ color: theme.text, fontSize: 16, fontWeight: "700", letterSpacing: -0.32 }}>{item.classType.name}</Text>
      <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{[teacher, spots].filter(Boolean).join(" · ")}</Text>
      {!photo && <View style={{ flex: 1, justifyContent: "flex-end", paddingTop: 14 }}><ClassPill item={item} theme={theme} /></View>}
    </View>
  </Pressable>
}

const styles = StyleSheet.create({
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 24, minHeight: 46 },
  roundButton: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  inboxDot: { position: "absolute", top: 8, right: 8, width: 11, height: 11, borderRadius: 6, borderWidth: 2, backgroundColor: "#D33D29" },
  hero: { marginTop: 20, marginHorizontal: 24, borderRadius: 30, overflow: "hidden", justifyContent: "flex-end" },
  heroChip: { position: "absolute", top: 16, left: 16, paddingVertical: 8, paddingHorizontal: 13, borderRadius: 16 },
  heroText: { padding: 20, paddingTop: 70, gap: 5 },
  emptyHero: { marginTop: 20, marginHorizontal: 24, borderRadius: 30, paddingVertical: 26, paddingHorizontal: 22, gap: 14 },
  findButton: { alignSelf: "flex-start", height: 48, paddingHorizontal: 22, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  sectionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 24, paddingTop: 26 },
  pick: { width: 168, borderRadius: 24, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 13, paddingVertical: 10, paddingLeft: 10, paddingRight: 14, borderRadius: 24 },
  friend: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 22, marginHorizontal: 24, paddingVertical: 18, paddingHorizontal: 20, borderRadius: 24 },
  sharePill: { height: 40, paddingHorizontal: 16, borderRadius: 20, alignItems: "center", justifyContent: "center" },
})
