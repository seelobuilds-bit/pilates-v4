import { useRef, useState } from "react"
import { StyleSheet, Text, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { Image } from "expo-image"
import { useAuth } from "@/src/context/auth-context"
import { purchaseConsent } from "@/src/lib/client-booking"
import type { MobileClientCreditSnapshot, MobileScheduleItem } from "@/src/types/mobile"
import { creditsText, durationMinutes, optionTotal, shortDay, spotsAreLow, spotsText, teacherFullName, timeLabel } from "./member-format"
import { haptic, memberAppSettings, memberType, classPhoto, rgba, useMemberTheme, type MemberTheme } from "./member-theme"
import { BigButton, ConsentBlock, InlineError, InlineNotice, MemberSheet, Pill, RadioRow, SectionLabel, SpacesStepper, SuccessTick } from "./member-ui"
import { useMemberBooking } from "./use-member-booking"

type Done = { kind: "booked" | "waitlist" | "cancelled"; message?: string }

/** The class sheet shared by Home and Book: tap a class, tap confirm, booked. */
export function ClassSheet() {
  const { sheetItem, closeClass, busy } = useMemberBooking()
  const theme = useMemberTheme()
  // Keep showing the last class while the sheet slides away.
  const last = useRef<MobileScheduleItem | null>(sheetItem)
  if (sheetItem) last.current = sheetItem
  const shown = last.current
  return <MemberSheet visible={!!sheetItem} onClose={() => { if (!busy) closeClass() }} theme={theme} label={shown ? shown.classType.name : "Class"}>
    {shown && <ClassSheetBody key={shown.id} base={shown} theme={theme} />}
  </MemberSheet>
}

export function balanceAfter(snapshot: MobileClientCreditSnapshot | undefined, locationId?: string | null) {
  if (!snapshot) return null
  if (snapshot.locationScoped && locationId) {
    const location = snapshot.locations.find((entry) => entry.locationId === locationId)
    if (location) return location.usableCredits
  }
  return snapshot.totalUsableCredits
}

function ClassSheetBody({ base, theme }: { base: MobileScheduleItem; theme: MemberTheme }) {
  const { bootstrap } = useAuth()
  const booking = useMemberBooking()
  const { findItem, spacesFor, clampQuantity, creditCovers, closeClass, busy, creditSnapshot, bookingSettings } = booking
  const item = findItem(base.id) || base
  const [chosenQuantity, setChosenQuantity] = useState(1)
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null)
  const [autoRenew, setAutoRenew] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [webClosed, setWebClosed] = useState(false)

  const photo = classPhoto(item, memberAppSettings(bootstrap).photos)
  const booked = !!item.bookingId
  const spaces = spacesFor(item)
  const quantity = clampQuantity(item, chosenQuantity)
  const useCredit = creditCovers(item, quantity)
  // The same rules the Bookings screen's class card uses.
  const waiting = !booked && !!item.waitlist && !item.canBook && !item.canCheckoutOnWeb
  const canJoinWaitlist = !booked && item.canJoinWaitlist === true
  const options = item.bookingOptions || []
  const canAct = booked || canJoinWaitlist || item.canBook || item.canCheckoutInApp || item.canCheckoutOnWeb || options.length > 0
  const showStepper = !booked && !waiting && !canJoinWaitlist && spaces > 1 && (item.canBook || item.canCheckoutInApp || item.canCheckoutOnWeb)
  const mode = booked ? "booked" : canJoinWaitlist ? "waitlist" : waiting ? "on-list" : !canAct ? "closed" : useCredit ? "credit" : options.length ? "options" : "plain"
  const defaultOptionId = options.find((option) => option.isDefault)?.id || options[0]?.id || null
  const option = options.find((entry) => entry.id === (selectedOptionId || defaultOptionId)) || null
  const consent = option ? purchaseConsent(option, autoRenew) : null
  const disabled = busy || working
  const minutes = durationMinutes(item)
  const low = spotsAreLow(item, bookingSettings?.lowAvailabilityThreshold)
  const balance = balanceAfter(creditSnapshot, item.location.id)

  async function run(action: () => Promise<"booked" | "web-checkout-closed" | "waitlist" | undefined>) {
    if (disabled) return
    setWorking(true); setError(null); setNotice(null)
    try {
      const outcome = await action()
      if (outcome === "booked" || outcome === "waitlist") {
        haptic.success()
        setDone({ kind: outcome })
      } else if (outcome === "web-checkout-closed") {
        setWebClosed(true)
        setNotice("Checkout closed. Your bookings and credits have been refreshed.")
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That didn't work. Please try again.")
    } finally {
      setWorking(false)
    }
  }

  async function cancelBooking() {
    if (disabled) return
    haptic.warning()
    setError(null)
    setWorking(true)
    try {
      const message = await booking.cancel(item)
      if (message) setDone({ kind: "cancelled", message })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The booking could not be cancelled.")
    } finally {
      setWorking(false)
    }
  }

  const when = `${shortDay(item.startTime)} · ${timeLabel(item.startTime)} to ${timeLabel(item.endTime)}`
  const teacher = teacherFullName(item)
  const showDone = done || (webClosed && booked ? { kind: "booked" as const } : null)

  if (showDone) {
    const title = showDone.kind === "waitlist" ? "You're on the list" : showDone.kind === "cancelled" ? "Booking cancelled" : "You're in"
    const pill = showDone.kind === "waitlist" ? "We'll let you know when a space opens" : balance !== null ? `${creditsText(balance)} left` : null
    return <View style={{ alignItems: "center", paddingTop: 22 }}>
      <SuccessTick theme={theme} />
      <Text accessibilityRole="header" style={[styles.doneTitle, { color: theme.text }]}>{title}</Text>
      <Text style={{ marginTop: 8, color: theme.text, fontSize: 17, fontWeight: "600", textAlign: "center" }}>{item.classType.name}</Text>
      <Text style={{ marginTop: 3, color: theme.muted, fontSize: 15, fontWeight: "500", textAlign: "center" }}>{shortDay(item.startTime)} · {timeLabel(item.startTime)} · {item.location.name}</Text>
      {showDone.kind === "cancelled" && !!showDone.message && <Text style={{ marginTop: 10, color: theme.muted, fontSize: 14, textAlign: "center", lineHeight: 20 }}>{showDone.message}</Text>}
      {!!pill && <View style={[styles.donePill, { backgroundColor: theme.soft }]}><Text style={{ color: theme.deep, fontSize: 14, fontWeight: "700" }}>{pill}</Text></View>}
      <View style={{ alignSelf: "stretch", marginTop: 22 }}>
        <BigButton title="Done" theme={theme} onPress={closeClass} />
      </View>
    </View>
  }

  const chip = booked ? "Booked" : spotsText(item)
  const chipColor = !booked && low ? theme.warn : "#111111"
  // With several ways to pay, the big picture or time block gives way so the choices stay in view.
  const compactTop = mode === "options" && options.length > 1
  return <View>
    {compactTop ? (chip ? <View style={[styles.chip, { position: "relative", top: 0, left: 0, alignSelf: "flex-start", backgroundColor: theme.soft }]}><Text style={{ color: chipColor, fontSize: 13, fontWeight: "700" }}>{chip}</Text></View> : null)
    : photo ? <View style={styles.banner}>
      <Image source={{ uri: photo }} contentFit="cover" transition={150} style={StyleSheet.absoluteFill} accessible={false} />
      {!!chip && <View style={[styles.chip, { backgroundColor: "rgba(255,255,255,0.94)" }]}><Text style={{ color: chipColor, fontSize: 13, fontWeight: "700" }}>{chip}</Text></View>}
    </View> : <View style={[styles.banner, styles.brandBanner, { backgroundColor: theme.brand }]}>
      {!!chip && <View style={[styles.chip, styles.chipInline, { backgroundColor: rgba(theme.onBrand, 0.14) }]}><Text style={{ color: theme.onBrand, fontSize: 13, fontWeight: "700" }}>{chip}</Text></View>}
      <Text style={{ color: theme.onBrand, fontSize: 44, fontWeight: "800", letterSpacing: -1.8, lineHeight: 48 }}>{timeLabel(item.startTime)}</Text>
      {minutes !== null && <Text style={{ color: theme.onBrand, fontSize: 15, fontWeight: "600", opacity: 0.85 }}>{minutes} min</Text>}
    </View>}

    <View style={{ paddingTop: 18, paddingHorizontal: 4 }}>
      <Text accessibilityRole="header" style={[memberType.sheetTitle, { color: theme.text }]}>{item.classType.name}</Text>
      <Text style={{ marginTop: 6, color: theme.text, fontSize: 16, fontWeight: "600" }}>{when}</Text>
      <Text style={{ marginTop: 3, color: theme.muted, fontSize: 15, fontWeight: "500" }}>{[teacher ? `with ${teacher}` : null, item.location.name].filter(Boolean).join(" · ")}</Text>
      {booked && (item.seatCount || 1) > 1 && !!item.seatNumber && <Text style={{ marginTop: 3, color: theme.muted, fontSize: 15, fontWeight: "500" }}>Space {item.seatNumber} of {item.seatCount}</Text>}
    </View>

    <View style={{ gap: 10, marginTop: 14 }}>
      <InlineError message={error} theme={theme} />
      <InlineNotice message={notice} theme={theme} />
    </View>

    {mode === "booked" && <View style={{ marginTop: 6 }}>
      <View style={[styles.panel, { backgroundColor: theme.soft }]}>
        <Ionicons name="checkmark" size={22} color={theme.deep} />
        <Text style={{ color: theme.deep, fontSize: 17, fontWeight: "700" }}>You&apos;re booked</Text>
      </View>
      <View style={{ marginTop: 14 }}><BigButton title="Done" theme={theme} onPress={closeClass} disabled={disabled} /></View>
      <View style={{ marginTop: 6 }}><BigButton title="Cancel this booking" variant="danger" theme={theme} busy={working} disabled={disabled} onPress={() => void cancelBooking()} /></View>
    </View>}

    {mode === "waitlist" && <View style={{ marginTop: 6 }}>
      <View style={[styles.note, { backgroundColor: theme.surface }]}>
        <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500", lineHeight: 21 }}>This class is full. Join the waiting list and we&apos;ll let you know when a space opens.</Text>
      </View>
      <View style={{ marginTop: 14 }}>
        <BigButton title="Join the waiting list" theme={theme} busy={working} disabled={disabled}
          onPress={() => void run(async () => (await booking.joinWaitlist(item)) ? "waitlist" : undefined)} />
      </View>
    </View>}

    {mode === "on-list" && <View style={{ marginTop: 6 }}>
      <View style={[styles.panel, { backgroundColor: theme.soft }]}>
        <Text style={{ color: theme.deep, fontSize: 17, fontWeight: "700" }}>You&apos;re on the list</Text>
      </View>
      {!!item.waitlist?.position && <Text style={{ marginTop: 10, color: theme.muted, fontSize: 14, textAlign: "center" }}>You&apos;re number {item.waitlist.position}. We&apos;ll let you know when a space opens.</Text>}
      <View style={{ marginTop: 14 }}><BigButton title="Done" theme={theme} onPress={closeClass} /></View>
    </View>}

    {mode === "closed" && <View style={[styles.note, { backgroundColor: theme.surface, marginTop: 6 }]}>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{item.availabilityLabel || "This class can't be booked right now"}</Text>
      {!!item.bookingActionDescription && <Text style={{ color: theme.muted, fontSize: 14, lineHeight: 20, marginTop: 4 }}>{item.bookingActionDescription}</Text>}
    </View>}

    {(mode === "credit" || mode === "options" || mode === "plain") && <View>
      {showStepper && <View style={{ marginTop: 6 }}><SpacesStepper quantity={quantity} max={spaces} theme={theme} disabled={disabled} onChange={(next) => { haptic.tap(); setChosenQuantity(next) }} /></View>}

      {mode === "credit" && <View>
        <SectionLabel title="PAYING WITH" theme={theme} />
        <View style={{ marginTop: 8 }}>
          <RadioRow theme={theme} selected title={quantity > 1 ? `Use ${quantity} credits` : "Use 1 credit"}
            sub={typeof item.availableCredits === "number" && item.availableCredits >= quantity ? `${item.availableCredits - quantity} left after this` : item.bookingActionDescription} />
        </View>
        <View style={{ marginTop: 16 }}>
          <BigButton title={quantity > 1 ? `Book ${quantity} spaces` : item.bookingActionLabel || "Book with 1 credit"} theme={theme} busy={working} disabled={disabled}
            onPress={() => void run(() => booking.book(item, quantity))} />
        </View>
      </View>}

      {mode === "options" && option && consent && <View>
        <SectionLabel title="PAYING WITH" theme={theme} />
        {quantity > 1 && <Text style={{ color: theme.text, fontWeight: "600", marginTop: 4, paddingHorizontal: 4 }}>Booking {quantity} spaces. Prices show today&apos;s total for all spaces.</Text>}
        <View style={{ gap: 8, marginTop: 8 }}>
          <RadioRow theme={theme} selected title={`${option.label} · ${optionTotal(option, quantity)}`} sub={option.description || null}
            extra={`${option.credits} credit${option.credits === 1 ? "" : "s"}${option.recurring ? " each billing period" : ""}`} />
        </View>
        <View style={{ marginTop: 12 }}>
          <ConsentBlock consent={consent} autoRenewAvailable={option.autoRenewAvailable} autoRenew={autoRenew} onAutoRenew={setAutoRenew} theme={theme} />
        </View>
        <View style={{ marginTop: 14 }}>
          <BigButton title={`${option.recurring ? "Join for" : "Pay"} ${optionTotal(option, quantity)} and book`} theme={theme} busy={working} disabled={disabled}
            onPress={() => void run(() => booking.book(item, quantity, option, consent))} />
        </View>
        {/* Every other way to pay the studio allows for this class, in plain view under the button. */}
        {options.length > 1 && <View style={{ marginTop: 6 }}>
          <SectionLabel title="OR PAY ANOTHER WAY" theme={theme} />
          <View style={{ gap: 8, marginTop: 8 }}>
            {options.filter((entry) => entry.id !== option.id).map((entry) => <RadioRow key={entry.id} theme={theme} selected={false}
              title={`${entry.label} · ${optionTotal(entry, quantity)}`} sub={entry.description || null}
              extra={`${entry.credits} credit${entry.credits === 1 ? "" : "s"}${entry.recurring ? " each billing period" : ""}`}
              onPress={() => { haptic.tap(); setSelectedOptionId(entry.id); setAutoRenew(false) }} />)}
          </View>
        </View>}
      </View>}

      {mode === "plain" && <View style={{ marginTop: 16 }}>
        {!!item.bookingActionDescription && <Text style={{ color: theme.muted, fontSize: 14, lineHeight: 20, marginBottom: 12, paddingHorizontal: 4 }}>{item.bookingActionDescription}</Text>}
        <BigButton title={quantity > 1 ? `Book ${quantity} spaces` : item.bookingActionLabel || "Book"} theme={theme} busy={working} disabled={disabled}
          onPress={() => void run(() => booking.book(item, quantity))} />
      </View>}
    </View>}
  </View>
}

export function ClassPill({ item, theme }: { item: MobileScheduleItem; theme: MemberTheme }) {
  const booked = !!item.bookingId
  const waiting = !booked && !!item.waitlist && !item.canBook && !item.canCheckoutOnWeb
  const canJoinWaitlist = !booked && item.canJoinWaitlist === true
  const canAct = booked || canJoinWaitlist || item.canBook || item.canCheckoutInApp || item.canCheckoutOnWeb || (item.bookingOptions?.length || 0) > 0
  if (booked) return <Pill label="Booked" tone="soft" theme={theme} />
  if (canJoinWaitlist) return <Pill label="Waitlist" tone="soft" theme={theme} />
  if (waiting) return <Pill label="On the list" tone="soft" theme={theme} />
  if (!canAct) return <Pill label={(item.remainingSpots ?? 1) <= 0 ? "Full" : "Closed"} tone="muted" theme={theme} />
  return <Pill label="Book" tone="brand" theme={theme} />
}

/** "Book", "Booked" and so on in words, for screen readers. */
export function classActionWord(item: MobileScheduleItem) {
  if (item.bookingId) return "Booked"
  if (item.canJoinWaitlist === true) return "Full, join the waiting list"
  if (item.waitlist && !item.canBook && !item.canCheckoutOnWeb) return "On the waiting list"
  const canAct = item.canBook || item.canCheckoutInApp || item.canCheckoutOnWeb || (item.bookingOptions?.length || 0) > 0
  return canAct ? "Book" : (item.remainingSpots ?? 1) <= 0 ? "Full" : "Closed"
}

const styles = StyleSheet.create({
  banner: { height: 176, borderRadius: 26, overflow: "hidden" },
  brandBanner: { height: 150, justifyContent: "flex-end", padding: 18 },
  chip: { position: "absolute", top: 12, left: 12, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 14 },
  chipInline: { top: 14, left: 14 },
  panel: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 16, paddingHorizontal: 18, borderRadius: 22 },
  note: { padding: 16, borderRadius: 22 },
  doneTitle: { marginTop: 22, fontSize: 32, fontWeight: "800", letterSpacing: -1.1 },
  donePill: { marginTop: 16, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 18 },
})
