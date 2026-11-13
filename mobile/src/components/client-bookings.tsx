import { useCallback, useEffect, useRef, useState } from "react"
import { useFocusEffect } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { LinearGradient } from "expo-linear-gradient"
import * as WebBrowser from "expo-web-browser"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { ClientPlans } from "./client-plans"
import DateTimePicker from "@react-native-community/datetimepicker"
import { ActivityIndicator, Alert, BackHandler, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { useAuth } from "@/src/context/auth-context"
import { useCheckout } from "@/src/context/checkout-context"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { bookingUsesCredit, purchaseConsent } from "@/src/lib/client-booking"
import { confirmBookingCheckout } from "@/src/lib/confirm-booking-checkout"
import { clearMobileBookingPaymentAttemptId, getMobileBookingPaymentAttemptId } from "@/src/lib/provider-checkout"
import { getStudioPrimaryColor, getStudioThemeColors, withOpacity } from "@/src/lib/theme"
import { BookingOptions } from "./booking-options"
import type { MobileBookingCatalogEntry, MobileBookingOption, MobileBookingPaymentSheet, MobileScheduleItem, MobileScheduleResponse } from "@/src/types/mobile"

type Selection = { kind: "booking"; item: MobileScheduleItem } | { kind: "credits"; offers: MobileBookingCatalogEntry[]; locationName: string }

/** Locations that sell credits, in catalog order ("Get class credits" on the Bookings home). */
export function creditLocationChoices(offers: MobileBookingCatalogEntry[]) {
  const seen = new Set<string>()
  return offers.flatMap((entry) => {
    if (seen.has(entry.location.id)) return []
    seen.add(entry.location.id)
    return [{ id: entry.location.id, name: entry.location.name }]
  })
}

/** The studio's booking page, opened on "buy credits as a gift". */
export function giftVoucherPageUrl(baseUrl: string, studioSubdomain: string) {
  const subdomain = studioSubdomain.trim().toLowerCase()
  if (!/^[a-z0-9-]+$/.test(subdomain)) return null
  return `${baseUrl.replace(/\/+$/, "")}/${subdomain}/book?gift=1`
}
type Consent = ReturnType<typeof purchaseConsent>

export function ClientBookings() {
  const { token, user, refreshBootstrap } = useAuth()
  const { present, presentCard, presentWeb } = useCheckout()
  const insets = useSafeAreaInsets()
  const [destination, setDestination] = useState<"book" | "classes" | "memberships" | null>(null)
  const [confirmation, setConfirmation] = useState<MobileScheduleItem | null>(null)
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (destination) { setDestination(null); return true }
      return false
    })
    return () => subscription.remove()
  }, [destination])
  const [date, setDate] = useState(new Date())
  const [datePicker, setDatePicker] = useState(false)
  const [chosenView, setChosenView] = useState<"flow" | "schedule" | null>(null)
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [locationId, setLocationId] = useState<string | null>(null)
  const [available, setAvailable] = useState<MobileScheduleResponse | null>(null)
  const [upcoming, setUpcoming] = useState<MobileScheduleResponse | null>(null)
  const [catalog, setCatalog] = useState<MobileScheduleResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const mutation = useRef(false)
  const generation = useRef(0)
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  const creditSnapshot = available?.creditSnapshot || upcoming?.creditSnapshot
  // The studio's booking-flow settings decide the default view and whether it can be switched.
  const bookingSettings = available?.bookingSettings
  const defaultView: "flow" | "schedule" = bookingSettings?.defaultPublicView === "schedule" ? "schedule" : "flow"
  const viewToggleEnabled = bookingSettings?.publicViewToggleEnabled !== false
  const view = viewToggleEnabled ? chosenView || defaultView : defaultView
  const setView = (next: "flow" | "schedule") => setChosenView(next)
  const spacesFor = (item: MobileScheduleItem) => Math.max(1, Math.min(10, item.remainingSpots ?? Math.max(0, item.capacity - item.bookedCount)))
  const quantityFor = (item: MobileScheduleItem) => Math.max(1, Math.min(quantities[item.id] || 1, spacesFor(item)))
  const locations = creditSnapshot?.locations || []
  const effectiveLocation = locationId || (locations.length === 1 ? locations[0].locationId : null)
  const selectedLocation = locations.find((location) => location.locationId === effectiveLocation)
  const chooseLocation = view === "flow" && !effectiveLocation && locations.length > 1
  const classes = (available?.items || []).filter((item) => !item.bookingId && (!effectiveLocation || item.location.id === effectiveLocation))
  // "Get class credits" and "Gift vouchers" sit on the Bookings home (Tommy, Reformed, 13 Nov 2026).
  const allOffers = bookingSettings?.buyCreditsOnlyEnabled === false ? [] : (catalog?.bookingCatalog || available?.bookingCatalog || [])
  const creditLocations = creditLocationChoices(allOffers)
  const giftPage = bookingSettings?.giftVouchersEnabled === true ? giftVoucherPageUrl(mobileConfig.apiBaseUrl, mobileConfig.studioSubdomain) : null
  const [choosingCreditLocation, setChoosingCreditLocation] = useState(false)
  const browseCredits = (location: { id: string; name: string }) => {
    setChoosingCreditLocation(false)
    const offers = allOffers.filter((entry) => entry.location.id === location.id)
    if (offers.length) setSelection({ kind: "credits", offers, locationName: location.name })
  }
  const getCredits = () => {
    if (creditLocations.length === 1) browseCredits(creditLocations[0])
    else if (creditLocations.length > 1) setChoosingCreditLocation(true)
  }
  const openGiftVouchers = () => {
    if (!giftPage) return
    void WebBrowser.openBrowserAsync(giftPage, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET }).catch(() => {
      setNotice("The gift voucher page couldn't open. Please try again.")
    })
  }

  const load = useCallback(async () => {
    if (!token) return
    const current = ++generation.current
    setLoading(true)
    setError(null)
    const start = new Date(date); start.setHours(0, 0, 0, 0)
    const end = new Date(start); end.setDate(end.getDate() + 1); end.setMilliseconds(-1)
    const results = await Promise.allSettled([
      mobileApi.schedule(token, { mode: "all", from: start.toISOString(), to: end.toISOString() }),
      mobileApi.schedule(token, { mode: "booked" }),
      mobileApi.schedule(token, { mode: "catalog" }),
    ])
    if (current !== generation.current) return
    const [day, bookings, products] = results
    if (day.status === "fulfilled") setAvailable(day.value)
    else { setAvailable(null); setError("Classes could not be loaded. Pull down to retry.") }
    if (bookings.status === "fulfilled") setUpcoming(bookings.value)
    else setError("Upcoming bookings could not be refreshed. Pull down to retry.")
    if (products.status === "fulfilled") setCatalog(products.value)
    else setError("Purchase options could not be refreshed. Pull down to retry.")
    setLoading(false)
  }, [date, token])

  useFocusEffect(useCallback(() => {
    void load()
    return () => { generation.current += 1 }
  }, [load]))

  async function mutate(action: () => Promise<void>) {
    if (mutation.current) return
    mutation.current = true; setBusy(true); setError(null); setNotice(null); setSelection(null)
    try { await action(); await Promise.all([load(), refreshBootstrap()]) }
    catch (err) { setError(err instanceof Error ? err.message : "The action could not be completed.") }
    finally { mutation.current = false; setBusy(false) }
  }

  async function confirmBooking(checkoutId: string, attemptKey: string) {
    if (!token) throw new Error("Please sign in again.")
    await confirmBookingCheckout(
      () => mobileApi.completeProviderBookingCheckout(token, checkoutId),
      () => clearMobileBookingPaymentAttemptId(attemptKey),
    )
  }

  async function joinWaitlist(item: MobileScheduleItem) {
    await mutate(async () => {
      if (!token) throw new Error("Please sign in again.")
      await mobileApi.joinWaitlist(token, item.id)
      setNotice("You are on the waitlist. We'll let you know when a space opens.")
    })
  }

  async function book(item: MobileScheduleItem, option?: MobileBookingOption, consent?: Consent) {
    await mutate(async () => {
      if (!token) throw new Error("Please sign in again.")
      const quantity = quantityFor(item)
      // Credits only cover the booking when there are enough for every space.
      const useCredit = bookingUsesCredit(item) && ((item.availableCredits ?? 0) >= quantity || (quantity === 1 && !!item.futureMembershipPlanId))
      const result = await mobileApi.bookClass(token, item.id, {
        useCredit, futureMembershipPlanId: useCredit ? item.futureMembershipPlanId : null,
        requireProviderCheckout: !useCredit && item.canCheckoutInApp === true,
        paymentAttemptId: await getMobileBookingPaymentAttemptId(item.id),
        bookingOption: option, ...consent, nativeCheckout: true, quantity,
      })
      if (result.requiresWebCheckout) {
        if (!result.checkoutUrl) throw new Error("The studio did not return a checkout link.")
        await clearMobileBookingPaymentAttemptId(item.id)
        await presentWeb(result.checkoutUrl)
        setNotice("Checkout closed. Your bookings and credits have been refreshed.")
        return
      }
      if (result.requiresProviderCheckout) {
        if (!result.checkout) throw new Error("The studio did not return a complete checkout.")
        if (result.checkout.status === "FAILED" || result.checkout.status === "CANCELED") await clearMobileBookingPaymentAttemptId(item.id)
        await present(result.checkout, "BOOKING", result.paymentId)
        await confirmBooking(result.checkout.checkoutId, item.id)
      } else if (result.requiresPaymentSheet) {
        if (!result.paymentSheet) throw new Error("The studio did not return a complete card checkout.")
        await presentCard(result.paymentSheet)
        const confirmed = await mobileApi.confirmCardBooking(token, result.paymentSheet.paymentIntentId, result.paymentSheet.paymentId)
        if (!confirmed.success) throw new Error("Payment is still being confirmed. Do not pay again; refresh your bookings shortly.")
      } else if (!result.success) throw new Error(result.message || "The booking was not completed.")
      await clearMobileBookingPaymentAttemptId(item.id)
      setConfirmation(item)
    })
  }

  async function purchase(offer: MobileBookingCatalogEntry, consent: Consent) {
    await mutate(async () => {
      if (!token) throw new Error("Please sign in again.")
      // Encode catalog IDs because SecureStore keys cannot contain colons or slashes.
      const key = "credit." + Array.from((user?.id || "") + ":" + offer.id).map((char) => char.charCodeAt(0).toString(16).padStart(4, "0")).join("")
      const result = await mobileApi.purchaseCredits(token, offer, { purchaseAttemptId: await getMobileBookingPaymentAttemptId(key), ...consent })
      if (result.checkout) {
        if (result.checkout.status === "FAILED" || result.checkout.status === "CANCELED") await clearMobileBookingPaymentAttemptId(key)
        await present(result.checkout, "CREDIT_PURCHASE", result.paymentId)
      }
      else {
        if (!result.clientSecret || !result.paymentIntentId || !result.paymentId || !result.publishableKey || !result.amount || !result.currency) throw new Error("The studio did not return a supported card checkout.")
        const sheet: MobileBookingPaymentSheet = {
          paymentIntentClientSecret: result.clientSecret, paymentIntentId: result.paymentIntentId, paymentId: result.paymentId,
          publishableKey: result.publishableKey, merchantDisplayName: result.merchantDisplayName || mobileConfig.studioName,
          amount: result.amount, currency: result.currency, connectedAccountId: result.connectedAccountId,
          customerId: result.customerId, customerEphemeralKeySecret: result.customerEphemeralKeySecret,
          returnUrl: mobileConfig.urlScheme + "://stripe-redirect",
        }
        await presentCard(sheet)
      }
      const confirmed = await mobileApi.confirmCreditPurchase(token, {
        checkoutId: result.checkout?.checkoutId, paymentIntentId: result.checkout ? undefined : result.paymentIntentId, paymentId: result.paymentId,
      })
      if (!confirmed.success) throw new Error("Payment is still being confirmed. Do not pay again; refresh your credits shortly.")
      await clearMobileBookingPaymentAttemptId(key)
      setNotice("Your credits are ready to use.")
    })
  }

  function cancel(item: MobileScheduleItem) {
    if (!item.bookingId || !token) return
    Alert.alert("Cancel booking?", "The studio’s cancellation window determines whether your credit is returned.", [
      { text: "Keep booking", style: "cancel" },
      { text: "Cancel booking", style: "destructive", onPress: () => void mutate(async () => {
        const result = await mobileApi.cancelBooking(token, item.bookingId!)
        if (!result.success) throw new Error("The booking could not be cancelled.")
        setNotice(result.message || "Booking cancelled.")
      }) },
    ])
  }

  function card(item: MobileScheduleItem, booked: boolean) {
    const quantity = quantityFor(item)
    const spaces = spacesFor(item)
    const creditsCoverSpaces = (item.availableCredits ?? 0) >= quantity || (quantity === 1 && !!item.futureMembershipPlanId)
    const useCredit = bookingUsesCredit(item) && creditsCoverSpaces
    const waiting = !booked && !!item.waitlist && !item.canBook && !item.canCheckoutOnWeb
    const canJoinWaitlist = !booked && item.canJoinWaitlist === true
    const canAct = booked || canJoinWaitlist || item.canBook || item.canCheckoutInApp || item.canCheckoutOnWeb || (item.bookingOptions?.length || 0) > 0
    const seatLabel = booked && (item.seatCount || 1) > 1 && item.seatNumber ? ` · Space ${item.seatNumber} of ${item.seatCount}` : ""
    const label = booked ? "Cancel" : waiting ? "On waitlist" : canJoinWaitlist ? "Join waitlist" : quantity > 1 ? `Book ${quantity} spaces` : useCredit ? "Book with 1 credit" : item.bookingActionLabel || "Book"
    return <View key={item.bookingId || item.id} style={[styles.card, { backgroundColor: colors.surface }]}>
      <View style={{ flex: 1, gap: 7 }}>
        <Text style={[styles.classTitle, { color: colors.text }]}>{item.classType.name}</Text>
        <Text style={{ color: primary }}>{new Date(item.startTime).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · {new Date(item.startTime).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}{seatLabel}</Text>
        <Text style={{ color: colors.textMuted }}>{item.teacher.firstName} {item.teacher.lastName} · {item.location.name}</Text>
        {!booked && <Text style={{ color: primary, fontSize: 12, fontWeight: "600" }}>{item.availabilityLabel || `${spaces} spaces available`}</Text>}
        {!booked && item.availableCredits !== undefined && <Text style={{ color: primary, fontSize: 12 }}>{item.availableCredits} credit{item.availableCredits === 1 ? "" : "s"} at {item.location.name}</Text>}
        {!booked && item.bookingActionDescription && <Text style={{ color: colors.textMuted, fontSize: 12 }}>{item.bookingActionDescription}</Text>}
        {!booked && !waiting && !canJoinWaitlist && spaces > 1 && (item.canBook || item.canCheckoutInApp || item.canCheckoutOnWeb) && <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Fewer spaces" disabled={busy || quantity <= 1} onPress={() => setQuantities((current) => ({ ...current, [item.id]: Math.max(1, quantity - 1) }))} style={[styles.stepper, { borderColor: colors.border, opacity: quantity <= 1 ? 0.4 : 1 }]}><Text style={{ color: colors.text, fontSize: 18, fontWeight: "700" }}>−</Text></Pressable>
          <Text style={{ color: colors.text, fontWeight: "600" }}>{quantity} space{quantity === 1 ? "" : "s"}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="More spaces" disabled={busy || quantity >= spaces} onPress={() => setQuantities((current) => ({ ...current, [item.id]: Math.min(spaces, quantity + 1) }))} style={[styles.stepper, { borderColor: colors.border, opacity: quantity >= spaces ? 0.4 : 1 }]}><Text style={{ color: colors.text, fontSize: 18, fontWeight: "700" }}>+</Text></Pressable>
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>Up to {spaces}</Text>
        </View>}
      </View>
      <Pressable accessibilityRole="button" disabled={busy || loading || !canAct || waiting} style={[styles.pill, { backgroundColor: withOpacity(primary, 0.1), opacity: busy || !canAct || waiting ? 0.5 : 1 }]}
        onPress={() => {
          if (booked) cancel(item)
          else if (canJoinWaitlist) void joinWaitlist(item)
          else if (!useCredit && item.bookingOptions?.length) setSelection({ kind: "booking", item })
          else void book(item)
        }}><Text style={{ color: primary, fontWeight: "600", fontSize: 12 }}>{label}</Text></Pressable>
    </View>
  }

  const section = (title: string) => <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}><View style={{ width: 4, height: 20, borderRadius: 2, backgroundColor: primary }} /><Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>{title}</Text></View>
  return <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
    {destination && <View style={styles.navigationBar}><Pressable accessibilityRole="button" accessibilityLabel="Back to Bookings" hitSlop={12} onPress={() => setDestination(null)} style={styles.backButton}><Ionicons name="chevron-back" size={22} color={primary} /></Pressable><Text style={[styles.navigationTitle, { color: colors.text }]}>{destination === "book" ? "Book a class" : destination === "classes" ? "My Classes" : "My memberships"}</Text></View>}
    {destination === "memberships" ? <ClientPlans title="My memberships" onBookClass={() => setDestination("book")} /> : <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={primary} />}>
      <LinearGradient colors={[withOpacity(primary, 0.045), colors.surface]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <Text style={{ color: primary, fontSize: 11, fontWeight: "600", letterSpacing: 1.5 }}>{destination === "book" ? "BOOK A CLASS" : destination === "classes" ? "MY CLASSES" : "BOOKINGS"}</Text>
        <Text style={[styles.heroTitle, { color: colors.text }]}>{destination === "classes" ? (!upcoming ? "Your classes" : upcoming.items.length ? `${upcoming.items.length} upcoming class${upcoming.items.length === 1 ? "" : "es"}` : "No upcoming classes") : creditSnapshot ? `${creditSnapshot.totalUsableCredits} credit${creditSnapshot.totalUsableCredits === 1 ? "" : "s"} available` : "Your bookings"}</Text>
        <Text style={{ color: colors.textMuted, fontSize: 15, lineHeight: 22 }}>{destination === "classes" ? "View and manage the classes you have booked." : "Credits are specific to each studio location."}</Text>
        {destination === "book" && <Text style={{ color: colors.text, fontSize: 14, lineHeight: 19 }}>Choose a location, then book with a credit or select another option.</Text>}
      </LinearGradient>
      {error && <Text accessibilityRole="alert" style={{ color: "#b91c1c" }}>{error}</Text>}
      {notice && <Text accessibilityLiveRegion="polite" style={{ color: primary }}>{notice}</Text>}
      {!destination && <View style={{ gap: 12 }}>{([{ id: "book", title: "Book a class", icon: "calendar-outline" }, { id: "classes", title: "My Classes", icon: "checkmark-circle-outline" }, { id: "memberships", title: "My memberships", icon: "card-outline" }] as const).map(action => <Pressable key={action.id} accessibilityRole="button" onPress={() => setDestination(action.id)} style={[styles.menuRow, { backgroundColor: colors.surface, borderColor: withOpacity(colors.text, 0.06) }]}><View style={[styles.menuIcon, { backgroundColor: withOpacity(primary, 0.1) }]}><Ionicons name={action.icon} color={primary} size={21} /></View><Text style={[styles.menuTitle, { color: colors.text }]}>{action.title}</Text><Ionicons name="chevron-forward" color={colors.textMuted} size={18} /></Pressable>)}
        {creditLocations.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel="Get class credits" accessibilityHint="Class packs and memberships" disabled={busy || loading} onPress={getCredits} style={[styles.menuRow, { backgroundColor: colors.surface, borderColor: withOpacity(colors.text, 0.06) }]}><View style={[styles.menuIcon, { backgroundColor: withOpacity(primary, 0.1) }]}><Ionicons name="ticket-outline" color={primary} size={21} /></View><Text style={[styles.menuTitle, { color: colors.text }]}>Get class credits</Text><Ionicons name="chevron-forward" color={colors.textMuted} size={18} /></Pressable>}
        {!!giftPage && <Pressable accessibilityRole="button" accessibilityLabel="Gift vouchers" accessibilityHint="Opens the studio's gift voucher page" onPress={openGiftVouchers} style={[styles.menuRow, { backgroundColor: colors.surface, borderColor: withOpacity(colors.text, 0.06) }]}><View style={[styles.menuIcon, { backgroundColor: withOpacity(primary, 0.1) }]}><Ionicons name="gift-outline" color={primary} size={21} /></View><Text style={[styles.menuTitle, { color: colors.text }]}>Gift vouchers</Text><Ionicons name="chevron-forward" color={colors.textMuted} size={18} /></Pressable>}
      </View>}
      {destination === "classes" && <>{!loading && !upcoming?.items.length && <Text style={{ color: colors.textMuted, lineHeight: 22 }}>You have no upcoming classes. Choose Book a class to find your next session.</Text>}{upcoming?.items.map(item => card(item, true))}</>}
      {destination === "book" && <>{viewToggleEnabled && <View style={[styles.segment, { backgroundColor: colors.border }]}>{(["flow", "schedule"] as const).map((mode) => <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: view === mode }} onPress={() => setView(mode)} style={[styles.segmentButton, view === mode && { backgroundColor: colors.surface }]}><Text style={{ color: colors.text, fontWeight: "600" }}>{mode === "flow" ? "Flow" : "Schedule"}</Text></Pressable>)}</View>}

      {chooseLocation ? <>
        {section("Choose a location")}
        {locations.map((location) => <Pressable key={location.locationId} accessibilityRole="button" onPress={() => setLocationId(location.locationId)} style={[styles.location, { backgroundColor: colors.surface }]}><Ionicons name="location-outline" size={21} color={primary} /><View style={{ flex: 1, gap: 4 }}><Text style={[styles.classTitle, { color: colors.text }]}>{location.locationName}</Text><Text style={{ color: primary }}>{location.usableCredits} credits available</Text></View><Text style={{ color: primary }}>›</Text></Pressable>)}
      </> : <>
        {section(view === "schedule" ? "Location" : "Selected location")}
        {view === "schedule" && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {[{ locationId: "", locationName: "All locations" }, ...locations].map((location) => <Pressable key={location.locationId} accessibilityRole="button" onPress={() => setLocationId(location.locationId || null)} style={[styles.pill, { backgroundColor: withOpacity(primary, locationId === location.locationId ? 0.16 : 0.06) }]}><Text style={{ color: primary }}>{location.locationName}</Text></Pressable>)}
        </ScrollView>}
        {selectedLocation && <View style={[styles.location, { backgroundColor: colors.surface }]}><View style={{ flex: 1 }}><Text style={[styles.classTitle, { color: colors.text }]}>{selectedLocation.locationName}</Text><Text style={{ color: primary }}>{selectedLocation.usableCredits} credits available</Text></View>{locations.length > 1 && <Pressable accessibilityRole="button" onPress={() => setLocationId(null)}><Text style={{ color: primary }}>Change</Text></Pressable>}</View>}
        <View style={styles.dateRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous day" disabled={busy} onPress={() => { const next = new Date(date); next.setDate(next.getDate() - 1); setDate(next) }}><Text style={[styles.arrow, { color: primary }]}>‹</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => setDatePicker(true)}><Text style={[styles.classTitle, { color: colors.text }]}>{date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" })}</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Next day" disabled={busy} onPress={() => { const next = new Date(date); next.setDate(next.getDate() + 1); setDate(next) }}><Text style={[styles.arrow, { color: primary }]}>›</Text></Pressable>
        </View>
        {section(selectedLocation ? "Classes at " + selectedLocation.locationName : "Book a class")}
        {!loading && classes.length === 0 && <Text style={{ color: colors.textMuted }}>No classes match this location and date. Try another date or location.</Text>}
        {!loading && classes.map((item) => card(item, false))}

      </>}
      </>}
    </ScrollView>}
    <Modal visible={!!confirmation} animationType="slide" onRequestClose={() => setConfirmation(null)}>
      <View style={[styles.confirmation, { backgroundColor: colors.canvas, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]}>
        <View style={[styles.confirmationIcon, { backgroundColor: withOpacity(primary, 0.1) }]}><Ionicons name="checkmark" size={40} color={primary} /></View>
        <Text accessibilityRole="header" style={[styles.heroTitle, { color: colors.text }]}>You’re booked</Text>
        <Text style={{ color: colors.textMuted, fontSize: 16 }}>This class is now in My Classes.</Text>
        {confirmation && <View style={[styles.confirmationDetails, { backgroundColor: colors.surface }]}><Text style={[styles.classTitle, { color: colors.text }]}>{confirmation.classType.name}</Text><Text style={{ color: colors.text }}>{new Date(confirmation.startTime).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</Text><Text style={{ color: colors.textMuted }}>{confirmation.teacher.firstName} {confirmation.teacher.lastName} · {confirmation.location.name}</Text></View>}
        <Pressable accessibilityRole="button" style={[styles.confirmationDone, { backgroundColor: primary }]} onPress={() => { setConfirmation(null); setDestination("classes") }}><Text style={{ color: "white", fontSize: 16, fontWeight: "600" }}>View My Classes</Text></Pressable>
        <Pressable accessibilityRole="button" style={{ padding: 14 }} onPress={() => setConfirmation(null)}><Text style={{ color: primary }}>Done</Text></Pressable>
      </View>
    </Modal>
    <Modal visible={choosingCreditLocation} transparent animationType="fade" onRequestClose={() => setChoosingCreditLocation(false)}>
      <Pressable accessibilityLabel="Close" style={styles.busy} onPress={() => setChoosingCreditLocation(false)}>
        <Pressable style={[styles.busyCard, { backgroundColor: colors.surface, alignItems: "stretch", minWidth: 280 }]} onPress={() => undefined}>
          <Text accessibilityRole="header" style={[styles.classTitle, { color: colors.text }]}>Which location?</Text>
          <Text style={{ color: colors.textMuted }}>Credits are specific to each studio location.</Text>
          {creditLocations.map((location) => <Pressable key={location.id} accessibilityRole="button" onPress={() => browseCredits(location)} style={[styles.location, { backgroundColor: withOpacity(primary, 0.06) }]}><Ionicons name="location-outline" size={20} color={primary} /><Text style={[styles.classTitle, { color: colors.text, flex: 1 }]}>{location.name}</Text><Text style={{ color: primary }}>›</Text></Pressable>)}
          <Pressable accessibilityRole="button" onPress={() => setChoosingCreditLocation(false)} style={{ padding: 10, alignItems: "center" }}><Text style={{ color: primary }}>Cancel</Text></Pressable>
        </Pressable>
      </Pressable>
    </Modal>
    {datePicker && <DateTimePicker value={date} mode="date" onChange={(_, next) => { setDatePicker(false); if (next) setDate(next) }} />}
    {selection && <BookingOptions title={selection.kind === "booking" ? "Booking options" : "Get class credits"} quantity={selection.kind === "booking" ? quantityFor(selection.item) : 1}
      subtitle={selection.kind === "booking" ? selection.item.classType.name + " · " + selection.item.location.name : selection.locationName || "Choose your credits"}
      options={selection.kind === "booking" ? selection.item.bookingOptions || [] : selection.offers.map((entry) => ({ ...entry.bookingOption, id: entry.id, label: entry.bookingOption.label + " · " + entry.classType.name }))}
      onClose={() => setSelection(null)} onContinue={(option, consent) => {
        if (selection.kind === "booking") void book(selection.item, option, consent)
        else { const offer = selection.offers.find((entry) => entry.id === option.id); if (offer) void purchase(offer, consent) }
      }} />}
    {busy && <View style={styles.busy}><View style={[styles.busyCard, { backgroundColor: colors.surface }]}><ActivityIndicator size="large" color={primary} /><Text style={{ color: colors.text }}>Preparing and confirming your booking…</Text></View></View>}
  </View>
}

const styles = StyleSheet.create({
  navigationBar: { height: 48, justifyContent: "center", alignItems: "center" },
  backButton: { position: "absolute", left: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", width: 42, height: 42, borderRadius: 21, backgroundColor: "white" },
  navigationTitle: { fontSize: 16, fontWeight: "600", marginHorizontal: 54 },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 60, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1 },
  menuIcon: { width: 42, height: 42, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  menuTitle: { flex: 1, fontSize: 15, fontWeight: "600" },
  confirmation: { flex: 1, alignItems: "center", paddingHorizontal: 24, gap: 20, justifyContent: "center" },
  confirmationIcon: { width: 88, height: 88, borderRadius: 44, justifyContent: "center", alignItems: "center" },
  confirmationDetails: { alignSelf: "stretch", borderRadius: 20, padding: 22, gap: 12, marginVertical: 12 },
  confirmationDone: { alignSelf: "stretch", padding: 17, borderRadius: 16, alignItems: "center" },
  content: { padding: 20, paddingTop: 28, paddingBottom: 110, gap: 20 },
  hero: { borderRadius: 28, padding: 24, gap: 10, boxShadow: "0 5px 22px rgba(0,0,0,0.035)" }, heroTitle: { fontFamily: "serif", fontSize: 30, fontWeight: "700", lineHeight: 38 },
  sectionTitle: { fontFamily: "serif", fontSize: 21, fontWeight: "700" }, classTitle: { fontSize: 17, fontWeight: "600" },
  segment: { flexDirection: "row", padding: 3, borderRadius: 10 }, segmentButton: { flex: 1, paddingVertical: 6, paddingHorizontal: 9, alignItems: "center", borderRadius: 8 },
  card: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 18, borderRadius: 20, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" },
  pill: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 22, maxWidth: 135 },
  stepper: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  location: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 18 },
  dateRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, arrow: { fontSize: 34, paddingHorizontal: 12 },
  busy: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.22)", justifyContent: "center", alignItems: "center" },
  busyCard: { padding: 28, margin: 28, borderRadius: 20, gap: 16, alignItems: "center" },
})
