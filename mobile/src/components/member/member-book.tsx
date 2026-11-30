import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect, useRouter } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import type { MobileScheduleItem } from "@/src/types/mobile"
import { ClassPill, classActionWord } from "./class-sheet"
import { creditsText, durationMinutes, hasStarted, longDay, sameDay, shortDay, spotsAreLow, spotsText, startOfDay, teacherFirstName, timeLabel } from "./member-format"
import { haptic, memberAppSettings, memberShadow, memberTabBarSpace, memberType, classPhoto, useMemberTheme, type MemberTheme } from "./member-theme"
import { InlineError, MemberSheet, RadioRow, Thumb } from "./member-ui"
import { useMemberBooking } from "./use-member-booking"

const DAY_COUNT = 21
const DAY_WIDTH = 54

export function MemberBook() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const theme = useMemberTheme()
  const { bootstrap } = useAuth()
  const booking = useMemberBooking()
  const { refresh, loading, available, upcoming, lookahead, date, setDate, locations, locationId, setLocationId, effectiveLocation, mustChooseLocation, allLocationsAllowed, creditSnapshot, bookingSettings, error, openClass } = booking
  const photos = memberAppSettings(bootstrap).photos
  const [pickingLocation, setPickingLocation] = useState(false)
  const strip = useRef<ScrollView>(null)

  useFocusEffect(useCallback(() => { void refresh() }, [refresh]))

  const today = startOfDay(new Date())
  const days = useMemo(() => Array.from({ length: DAY_COUNT }, (_, index) => {
    const day = new Date(today)
    day.setDate(day.getDate() + index)
    return day
    // Rebuilt once a day is enough; `today` is a fresh Date each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [today.getTime()])
  const selectedIndex = Math.max(0, days.findIndex((day) => sameDay(day, date)))
  const bookedDays = useMemo(() => new Set((upcoming?.items || []).filter((item) => !!item.bookingId).map((item) => startOfDay(new Date(item.startTime)).getTime())), [upcoming])

  useEffect(() => {
    strip.current?.scrollTo({ x: Math.max(0, selectedIndex * (DAY_WIDTH + 6) - 2 * (DAY_WIDTH + 6)), animated: true })
  }, [selectedIndex])

  const now = Date.now()
  const classes = (available?.items || [])
    .filter((item) => !hasStarted(item, now) && (!effectiveLocation || item.location.id === effectiveLocation) && sameDay(item.startTime, date))
    .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
  const nextDayWithClasses = (lookahead?.items || [])
    .filter((item) => !hasStarted(item, now) && (!effectiveLocation || item.location.id === effectiveLocation) && startOfDay(new Date(item.startTime)).getTime() > startOfDay(date).getTime())
    .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())[0]
  // Where credits belong to one location, show what can be used at the chosen one.
  const total = creditSnapshot?.locationScoped && effectiveLocation
    ? creditSnapshot.locations.find((location) => location.locationId === effectiveLocation)?.usableCredits ?? 0
    : creditSnapshot?.totalUsableCredits ?? 0
  const creditsPill = creditSnapshot && total > 0 ? creditsText(total) : "Get classes"
  const locationName = effectiveLocation ? locations.find((location) => location.locationId === effectiveLocation)?.locationName || "Location" : "All locations"

  const pickDay = (day: Date) => { haptic.tap(); setDate(day) }
  const open = (item: MobileScheduleItem) => { haptic.tap(); openClass(item) }

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: memberTabBarSpace(insets.bottom) }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void refresh()} tintColor={theme.deep} colors={[theme.deep]} />}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[memberType.display, { color: theme.text }]}>Book</Text>
        {(!!creditSnapshot || !loading) && <Pressable accessibilityRole="button" accessibilityLabel={creditsPill === "Get classes" ? "Get classes in the Shop" : `${creditsPill}. Open the Shop`}
          onPress={() => { haptic.tap(); router.navigate("/(app)/plans" as never) }} style={[styles.creditsPill, { backgroundColor: theme.soft }]}>
          <Text style={{ color: theme.deep, fontSize: 14, fontWeight: "700" }}>{creditsPill}</Text>
        </Pressable>}
      </View>

      {locations.length > 1 && <View style={{ paddingHorizontal: 24, paddingTop: 12, flexDirection: "row" }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Location: ${mustChooseLocation ? "choose a location" : locationName}. Change location`}
          onPress={() => { haptic.tap(); setPickingLocation(true) }} style={[styles.locationPill, { backgroundColor: theme.surface }, memberShadow.card]}>
          <Ionicons name="location-outline" size={18} color={theme.text} />
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{mustChooseLocation ? "Choose a location" : locationName}</Text>
          <Ionicons name="chevron-down" size={16} color={theme.text} />
        </Pressable>
      </View>}

      {mustChooseLocation ? <View style={{ paddingHorizontal: 16, paddingTop: 22, gap: 10 }}>
        <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "700", paddingHorizontal: 8 }}>Where would you like to go?</Text>
        {locationChoices(locations, allLocationsAllowed).map((location) => <Pressable key={location.id || "all"} accessibilityRole="button" accessibilityLabel={location.name}
          onPress={() => { haptic.tap(); setLocationId(location.id) }} style={[styles.row, { backgroundColor: theme.surface }, memberShadow.card]}>
          <View style={[styles.locationIcon, { backgroundColor: theme.soft }]}><Ionicons name="location" size={22} color={theme.deep} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>{location.name}</Text>
            {location.credits !== null && <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{creditsText(location.credits)} here</Text>}
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.muted} />
        </Pressable>)}
      </View> : <>
        <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 20, paddingTop: 18 }}>
          {days.map((day, index) => {
            const selected = index === selectedIndex
            const hasBooking = bookedDays.has(day.getTime())
            return <Pressable key={day.getTime()} accessibilityRole="button" accessibilityState={{ selected }}
              accessibilityLabel={`${longDay(day)}${hasBooking ? ", you have a booking" : ""}`} onPress={() => pickDay(day)}
              style={[styles.day, { backgroundColor: selected ? theme.brand : theme.surface }]}>
              <Text style={{ color: selected ? theme.onBrand : theme.muted, fontSize: 12, fontWeight: "600" }}>{day.toLocaleDateString("en-GB", { weekday: "short" })}</Text>
              <Text style={{ color: selected ? theme.onBrand : theme.text, fontSize: 19, fontWeight: "800", letterSpacing: -0.4 }}>{day.getDate()}</Text>
              <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: hasBooking ? (selected ? theme.onBrand : theme.deep) : "transparent" }} />
            </Pressable>
          })}
        </ScrollView>

        <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "700", paddingHorizontal: 24, paddingTop: 22 }}>{longDay(date)}</Text>
        {!!error && <View style={{ marginHorizontal: 16, marginTop: 10 }}><InlineError message={error} theme={theme} /></View>}
        <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 10 }}>
          {loading && classes.length === 0 ? <ActivityIndicator color={theme.deep} style={{ paddingVertical: 30 }} /> : null}
          {classes.map((item) => <ClassRow key={item.id} item={item} photo={classPhoto(item, photos)} theme={theme} threshold={bookingSettings?.lowAvailabilityThreshold} showLocation={!effectiveLocation && locations.length > 1} onPress={() => open(item)} />)}
          {!loading && !!available && classes.length === 0 && <View style={[styles.empty, { backgroundColor: theme.surface }, memberShadow.card]}>
            <Text style={{ color: theme.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.4 }}>No classes this day</Text>
            <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500" }}>{nextDayWithClasses ? "There are classes coming up soon." : "Try another day."}</Text>
            {nextDayWithClasses && <Pressable accessibilityRole="button" accessibilityLabel={`Go to ${longDay(nextDayWithClasses.startTime)}`}
              onPress={() => pickDay(startOfDay(new Date(nextDayWithClasses.startTime)))} style={[styles.jump, { backgroundColor: theme.brand }]}>
              <Text style={{ color: theme.onBrand, fontSize: 15, fontWeight: "700" }}>Go to {shortDay(nextDayWithClasses.startTime)}</Text>
            </Pressable>}
          </View>}
        </View>
      </>}
    </ScrollView>

    <MemberSheet visible={pickingLocation} onClose={() => setPickingLocation(false)} theme={theme} label="Choose a location">
      <Text accessibilityRole="header" style={[memberType.title, { color: theme.text, paddingHorizontal: 4, paddingBottom: 12 }]}>Choose a location</Text>
      <View style={{ gap: 8 }}>
        {locationChoices(locations, allLocationsAllowed).map((location) => <RadioRow key={location.id || "all"} theme={theme}
          selected={mustChooseLocation ? false : (location.id || null) === (locationId || (locations.length === 1 ? effectiveLocation : null))}
          title={location.name} sub={location.credits !== null ? `${creditsText(location.credits)} here` : null}
          onPress={() => { haptic.tap(); setLocationId(location.id); setPickingLocation(false) }} />)}
      </View>
    </MemberSheet>
  </View>
}

function locationChoices(locations: { locationId: string; locationName: string; usableCredits: number }[], allowAll: boolean) {
  const choices: { id: string | null; name: string; credits: number | null }[] = locations.map((location) => ({ id: location.locationId, name: location.locationName, credits: location.usableCredits < 0 ? null : location.usableCredits }))
  return allowAll ? [{ id: null, name: "All locations", credits: null }, ...choices] : choices
}

function ClassRow({ item, photo, theme, threshold, showLocation = false, onPress }: { item: MobileScheduleItem; photo: string | null; theme: MemberTheme; threshold?: number; showLocation?: boolean; onPress: () => void }) {
  const minutes = durationMinutes(item)
  const teacher = teacherFirstName(item)
  const spots = item.bookingId ? null : spotsText(item)
  const low = !item.bookingId && spotsAreLow(item, threshold)
  const top = [timeLabel(item.startTime), minutes ? `${minutes} min` : null].filter(Boolean).join(" · ")
  return <Pressable accessibilityRole="button" accessibilityLabel={`${item.classType.name} at ${timeLabel(item.startTime)}${teacher ? ` with ${teacher}` : ""}. ${spots ? spots + ". " : ""}${classActionWord(item)}`}
    onPress={onPress} style={({ pressed }) => [styles.row, memberShadow.card, { backgroundColor: theme.surface, transform: [{ scale: pressed ? 0.985 : 1 }] }]}>
    <Thumb photo={photo} fallback={(item.classType.name.trim()[0] || "•").toUpperCase()} theme={theme} />
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700" }}>{top}</Text>
      <Text numberOfLines={1} style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>{item.classType.name}</Text>
      <Text numberOfLines={1} style={{ color: low ? theme.warn : theme.muted, fontSize: 13, fontWeight: "600" }}>{[teacher, showLocation ? item.location.name : null, spots].filter(Boolean).join(" · ")}</Text>
    </View>
    <ClassPill item={item} theme={theme} />
  </Pressable>
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 24 },
  creditsPill: { height: 44, paddingHorizontal: 16, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  locationPill: { height: 44, paddingLeft: 14, paddingRight: 16, borderRadius: 22, flexDirection: "row", alignItems: "center", gap: 7 },
  locationIcon: { width: 66, height: 66, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  day: { width: DAY_WIDTH, height: 70, borderRadius: 22, alignItems: "center", justifyContent: "center", gap: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 13, paddingVertical: 10, paddingLeft: 10, paddingRight: 14, borderRadius: 24 },
  empty: { borderRadius: 24, padding: 22, gap: 6 },
  jump: { alignSelf: "flex-start", marginTop: 10, height: 44, paddingHorizontal: 18, borderRadius: 22, alignItems: "center", justifyContent: "center" },
})
