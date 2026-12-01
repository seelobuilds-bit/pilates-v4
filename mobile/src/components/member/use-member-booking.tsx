import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { Alert } from "react-native"
import * as WebBrowser from "expo-web-browser"
import { useAuth } from "@/src/context/auth-context"
import { useCheckout } from "@/src/context/checkout-context"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { bookingUsesCredit, purchaseConsent } from "@/src/lib/client-booking"
import { runCreditPurchase as runSharedCreditPurchase } from "@/src/lib/run-credit-purchase"
import { incomingOffersSnapshot, subscribeIncomingOffers, takeDiscountCode } from "@/src/lib/incoming-offers"
import type { MobileCreditPurchaseExtras } from "@/src/lib/api"
import { purchaseAttemptKey } from "./special-offer-logic"
import { confirmBookingCheckout } from "@/src/lib/confirm-booking-checkout"
import { clearMobileBookingPaymentAttemptId, getMobileBookingPaymentAttemptId } from "@/src/lib/provider-checkout"
import { creditLocationChoices, giftVoucherPageUrl } from "@/src/components/client-bookings"
import { giftAttemptKey, giftableOffers, inAppGiftSettings } from "./gift-logic"
import type { MobileBookingCatalogEntry, MobileBookingOption, MobileCreditPurchaseConfirmation, MobileGiftRecipient, MobileInAppGiftVouchers, MobileScheduleItem, MobileScheduleResponse } from "@/src/types/mobile"

// The new member look's data. It is a second caller of the payment path the Bookings screen
// (client-bookings.tsx) uses: the same calls, in the same order, with the same arguments and the
// same attempt-id rules. Only what happens on screen afterwards is different.

export type Consent = ReturnType<typeof purchaseConsent>
export type BookOutcome = "booked" | "web-checkout-closed"
const LOOKAHEAD_DAYS = 7

type MemberBookingValue = {
  date: Date
  setDate: (date: Date) => void
  locationId: string | null
  setLocationId: (locationId: string | null) => void
  available: MobileScheduleResponse | null
  upcoming: MobileScheduleResponse | null
  /** Read-only look at the next week of classes, for Home's carousel and Book's "next day" hint. */
  lookahead: MobileScheduleResponse | null
  loading: boolean
  error: string | null
  busy: boolean
  creditSnapshot: MobileScheduleResponse["creditSnapshot"]
  bookingSettings: MobileScheduleResponse["bookingSettings"]
  locations: { locationId: string; locationName: string; usableCredits: number }[]
  effectiveLocation: string | null
  /** True when the old screen would ask for a location before listing classes. */
  mustChooseLocation: boolean
  allLocationsAllowed: boolean
  allOffers: MobileBookingCatalogEntry[]
  creditLocations: { id: string; name: string }[]
  giftPage: string | null
  /** In-app gift settings from the server; null = open the booking page (older server or gifts off). */
  giftSettings: MobileInAppGiftVouchers | null
  /** What can be bought as a gift in the app. Empty = open the booking page instead. */
  giftOffers: MobileBookingCatalogEntry[]
  refresh: () => Promise<void>
  spacesFor: (item: MobileScheduleItem) => number
  clampQuantity: (item: MobileScheduleItem, quantity: number) => number
  creditCovers: (item: MobileScheduleItem, quantity: number) => boolean
  book: (item: MobileScheduleItem, quantity: number, option?: MobileBookingOption, consent?: Consent) => Promise<BookOutcome | undefined>
  /** With `extras`, the same purchase with a checked discount code. */
  purchase: (offer: MobileBookingCatalogEntry, consent: Consent, extras?: MobileCreditPurchaseExtras) => Promise<boolean>
  /** A discount code from a scanned QR code, waiting for the next Shop purchase. */
  discountCode: string | null
  clearDiscountCode: () => void
  /** Pays for a gift voucher with the Shop's purchase path; resolves with the studio's confirmation. */
  purchaseGift: (offer: MobileBookingCatalogEntry, recipient: MobileGiftRecipient) => Promise<MobileCreditPurchaseConfirmation | null>
  joinWaitlist: (item: MobileScheduleItem) => Promise<boolean>
  cancel: (item: MobileScheduleItem) => Promise<string | null>
  openGiftVouchers: () => Promise<string | null>
  findItem: (id: string) => MobileScheduleItem | null
  sheetItem: MobileScheduleItem | null
  openClass: (item: MobileScheduleItem) => void
  closeClass: () => void
  sheetOffer: MobileBookingCatalogEntry | null
  openOffer: (offer: MobileBookingCatalogEntry) => void
  closeOffer: () => void
  giftSheetOpen: boolean
  closeGift: () => void
}

const MemberBookingContext = createContext<MemberBookingValue | null>(null)

export function MemberBookingProvider({ children }: { children: React.ReactNode }) {
  const { token, user, refreshBootstrap } = useAuth()
  const { present, presentCard, presentWeb } = useCheckout()
  const [date, setDate] = useState(() => new Date())
  const [locationId, setLocationId] = useState<string | null>(null)
  const [available, setAvailable] = useState<MobileScheduleResponse | null>(null)
  const [upcoming, setUpcoming] = useState<MobileScheduleResponse | null>(null)
  const [catalog, setCatalog] = useState<MobileScheduleResponse | null>(null)
  const [lookahead, setLookahead] = useState<MobileScheduleResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sheetItem, setSheetItem] = useState<MobileScheduleItem | null>(null)
  const [sheetOffer, setSheetOffer] = useState<MobileBookingCatalogEntry | null>(null)
  const [giftSheetOpen, setGiftSheetOpen] = useState(false)
  const [discountCode, setDiscountCode] = useState<string | null>(null)
  const incoming = useSyncExternalStore(subscribeIncomingOffers, incomingOffersSnapshot, incomingOffersSnapshot)
  const mutation = useRef(false)
  const generation = useRef(0)

  const creditSnapshot = available?.creditSnapshot || upcoming?.creditSnapshot
  const bookingSettings = available?.bookingSettings
  // Same location rules as the Bookings screen: "flow" (the default) asks for a location first when
  // there are several; the schedule view (or the view switch) also offers "All locations".
  const defaultView: "flow" | "schedule" = bookingSettings?.defaultPublicView === "schedule" ? "schedule" : "flow"
  const viewToggleEnabled = bookingSettings?.publicViewToggleEnabled !== false
  // Every location the member can see: the ones with a credit balance, plus any with classes or bookings
  // (a studio whose credits work everywhere sends no per-location balances). -1 = no balance to show.
  const locations = useMemo(() => {
    const list = [...(creditSnapshot?.locations || [])]
    const seen = new Set(list.map((location) => location.locationId))
    for (const item of [...(upcoming?.items || []), ...(available?.items || []), ...(lookahead?.items || [])]) {
      if (item.location?.id && !seen.has(item.location.id)) {
        seen.add(item.location.id)
        list.push({ locationId: item.location.id, locationName: item.location.name, usableCredits: -1 })
      }
    }
    return list
  }, [available?.items, creditSnapshot, lookahead?.items, upcoming?.items])
  const [allLocationsChosen, setAllLocationsChosen] = useState(false)
  // Before the member picks, start where their next class is.
  const usualLocation = useMemo(() => {
    const next = [...(upcoming?.items || [])].sort((a, b) => a.startTime.localeCompare(b.startTime))[0]
    return next && locations.some((location) => location.locationId === next.location.id) ? next.location.id : null
  }, [locations, upcoming?.items])
  const effectiveLocation = locationId || (locations.length === 1 ? locations[0].locationId : allLocationsChosen ? null : usualLocation)
  const allLocationsAllowed = viewToggleEnabled || defaultView === "schedule"
  const mustChooseLocation = defaultView === "flow" && !effectiveLocation && locations.length > 1 && !allLocationsChosen
  const chooseLocation = useCallback((next: string | null) => {
    setLocationId(next)
    setAllLocationsChosen(next === null)
  }, [])
  const allOffers = useMemo(
    () => (bookingSettings?.buyCreditsOnlyEnabled === false ? [] : (catalog?.bookingCatalog || available?.bookingCatalog || [])),
    [available?.bookingCatalog, bookingSettings?.buyCreditsOnlyEnabled, catalog?.bookingCatalog]
  )
  const creditLocations = useMemo(() => creditLocationChoices(allOffers), [allOffers])
  const giftPage = bookingSettings?.giftVouchersEnabled === true ? giftVoucherPageUrl(mobileConfig.apiBaseUrl, mobileConfig.studioSubdomain) : null
  const giftSettings = useMemo(() => inAppGiftSettings(bookingSettings), [bookingSettings])
  // Gifts come from the full catalogue (the studio's offers at every location), never the Shop's filter.
  const giftOffers = useMemo(
    () => giftableOffers(giftSettings, catalog?.bookingCatalog || available?.bookingCatalog || []),
    [available?.bookingCatalog, catalog?.bookingCatalog, giftSettings]
  )

  const spacesFor = useCallback((item: MobileScheduleItem) => Math.max(1, Math.min(10, item.remainingSpots ?? Math.max(0, item.capacity - item.bookedCount))), [])
  const clampQuantity = useCallback((item: MobileScheduleItem, quantity: number) => Math.max(1, Math.min(quantity || 1, spacesFor(item))), [spacesFor])
  // Credits only cover the booking when there are enough for every space (as on the Bookings screen).
  const creditCovers = useCallback((item: MobileScheduleItem, quantity: number) => {
    const spaces = clampQuantity(item, quantity)
    return bookingUsesCredit(item) && ((item.availableCredits ?? 0) >= spaces || (spaces === 1 && !!item.futureMembershipPlanId))
  }, [clampQuantity])

  const load = useCallback(async () => {
    if (!token) return
    const current = ++generation.current
    setLoading(true)
    setError(null)
    const start = new Date(date); start.setHours(0, 0, 0, 0)
    const end = new Date(start); end.setDate(end.getDate() + 1); end.setMilliseconds(-1)
    const requests = Promise.allSettled([
      mobileApi.schedule(token, { mode: "all", from: start.toISOString(), to: end.toISOString() }),
      mobileApi.schedule(token, { mode: "booked" }),
      mobileApi.schedule(token, { mode: "catalog" }),
    ])
    // Read only: the next week of classes for Home and the day strip. Never used to pay.
    const now = new Date()
    const aheadEnd = startOfNextDays(now, LOOKAHEAD_DAYS)
    const ahead = mobileApi.schedule(token, { mode: "all", from: now.toISOString(), to: aheadEnd.toISOString() }).then((value) => value, () => null)
    const results = await requests
    const aheadResult = await ahead
    if (current !== generation.current) return
    const [day, bookings, products] = results
    if (day.status === "fulfilled") setAvailable(day.value)
    else { setAvailable(null); setError("Classes could not be loaded. Pull down to retry.") }
    if (bookings.status === "fulfilled") setUpcoming(bookings.value)
    else setError("Upcoming bookings could not be refreshed. Pull down to retry.")
    if (products.status === "fulfilled") setCatalog(products.value)
    else setError("Purchase options could not be refreshed. Pull down to retry.")
    if (aheadResult) setLookahead(aheadResult)
    setLoading(false)
  }, [date, token])

  /** Runs one booking or purchase at a time; refreshes everything afterwards like the Bookings screen. */
  const mutate = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (mutation.current) return undefined
    mutation.current = true; setBusy(true)
    try {
      const result = await action()
      await Promise.all([load(), refreshBootstrap()])
      return result
    } finally { mutation.current = false; setBusy(false) }
  }, [load, refreshBootstrap])

  const confirmBooking = useCallback(async (checkoutId: string, attemptKey: string) => {
    if (!token) throw new Error("Please sign in again.")
    await confirmBookingCheckout(
      () => mobileApi.completeProviderBookingCheckout(token, checkoutId),
      () => clearMobileBookingPaymentAttemptId(attemptKey),
    )
  }, [token])

  const joinWaitlist = useCallback(async (item: MobileScheduleItem) => {
    const done = await mutate(async () => {
      if (!token) throw new Error("Please sign in again.")
      await mobileApi.joinWaitlist(token, item.id)
      return true
    })
    return done === true
  }, [mutate, token])

  const book = useCallback(async (item: MobileScheduleItem, requestedQuantity: number, option?: MobileBookingOption, consent?: Consent) => {
    return mutate<BookOutcome>(async () => {
      if (!token) throw new Error("Please sign in again.")
      const quantity = clampQuantity(item, requestedQuantity)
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
        return "web-checkout-closed"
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
      return "booked"
    })
  }, [clampQuantity, confirmBooking, mutate, present, presentCard, presentWeb, token])

  /**
   * One credit purchase, for yourself or as a gift: the same call, the same card sheet or secure page,
   * and the same confirmation. `key` keeps the attempt id so a retry reuses the same checkout.
   * The steps live in src/lib/run-credit-purchase.ts, shared with the special offer screen.
   */
  const runCreditPurchase = useCallback(
    (offer: MobileBookingCatalogEntry, consent: Consent, key: string, gift?: MobileGiftRecipient, extras?: MobileCreditPurchaseExtras) =>
      runSharedCreditPurchase({ token, present, presentCard }, offer, consent, key, gift, extras),
    [present, presentCard, token]
  )

  // A scanned discount code: kept here for the Shop's purchase sheet.
  useEffect(() => {
    if (!incoming.discountCode) return
    const code = takeDiscountCode()
    if (code) setDiscountCode(code)
  }, [incoming.discountCode])

  const purchase = useCallback(async (offer: MobileBookingCatalogEntry, consent: Consent, extras?: MobileCreditPurchaseExtras) => {
    const done = await mutate(async () => {
      // Encode catalog IDs because SecureStore keys cannot contain colons or slashes. A discount code
      // gets its own attempt per check, so a payment never switches between full and discounted price.
      const key = purchaseAttemptKey(user?.id || "", extras?.promotionAttemptId ? `${offer.id}:code:${extras.promotionAttemptId}` : offer.id)
      await runCreditPurchase(offer, consent, key, undefined, extras)
      if (extras?.promotionCode) setDiscountCode(null)
      return true
    })
    return done === true
  }, [mutate, runCreditPurchase, user?.id])

  // An offer bought on the offer screen: show the new credits.
  const seenPurchases = useRef(incoming.purchases)
  useEffect(() => {
    if (incoming.purchases === seenPurchases.current) return
    seenPurchases.current = incoming.purchases
    void Promise.all([load(), refreshBootstrap()])
  }, [incoming.purchases, load, refreshBootstrap])

  const purchaseGift = useCallback(async (offer: MobileBookingCatalogEntry, recipient: MobileGiftRecipient) => {
    // A gift never renews and never saves the buyer's card.
    const consent: Consent = { autoRenew: false, recurringConsentAccepted: false, savePaymentMethod: false }
    const done = await mutate(() => runCreditPurchase(offer, consent, giftAttemptKey(user?.id || "", offer.id, recipient), recipient))
    return done ?? null
  }, [mutate, runCreditPurchase, user?.id])

  /** The Bookings screen's own question and cancel call. Resolves with the studio's message, or null if kept. */
  const cancel = useCallback((item: MobileScheduleItem) => new Promise<string | null>((resolve, reject) => {
    if (!item.bookingId || !token) { resolve(null); return }
    Alert.alert("Cancel booking?", "The studio’s cancellation window determines whether your credit is returned.", [
      { text: "Keep booking", style: "cancel", onPress: () => resolve(null) },
      { text: "Cancel booking", style: "destructive", onPress: () => {
        mutate(async () => {
          const result = await mobileApi.cancelBooking(token, item.bookingId!)
          if (!result.success) throw new Error("The booking could not be cancelled.")
          return result.message || "Booking cancelled."
        }).then((message) => resolve(message ?? null), reject)
      } },
    ], { cancelable: true, onDismiss: () => resolve(null) })
  }), [mutate, token])

  const openGiftVouchers = useCallback(async () => {
    // Newer servers sell the gift right here; otherwise (or with nothing giftable) the booking page opens.
    if (giftOffers.length > 0) { setGiftSheetOpen(true); return null }
    if (!giftPage) return null
    try {
      await WebBrowser.openBrowserAsync(giftPage, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET })
      return null
    } catch {
      return "The gift voucher page couldn't open. Please try again."
    }
  }, [giftOffers.length, giftPage])

  /** The freshest copy of a class from what has loaded (the chosen day, the week ahead, then bookings). */
  const findItem = useCallback((id: string) => {
    return available?.items.find((item) => item.id === id)
      || lookahead?.items.find((item) => item.id === id)
      || upcoming?.items.find((item) => item.id === id)
      || null
  }, [available, lookahead, upcoming])

  const value = useMemo<MemberBookingValue>(() => ({
    date, setDate, locationId, setLocationId: chooseLocation, available, upcoming, lookahead, loading, error, busy,
    creditSnapshot, bookingSettings, locations, effectiveLocation, mustChooseLocation, allLocationsAllowed,
    allOffers, creditLocations, giftPage, giftSettings, giftOffers, refresh: load, spacesFor, clampQuantity, creditCovers,
    book, purchase, purchaseGift, joinWaitlist, cancel, openGiftVouchers, findItem,
    sheetItem, openClass: setSheetItem, closeClass: () => setSheetItem(null),
    sheetOffer, openOffer: setSheetOffer, closeOffer: () => setSheetOffer(null),
    giftSheetOpen, closeGift: () => setGiftSheetOpen(false),
    discountCode, clearDiscountCode: () => setDiscountCode(null),
  }), [discountCode, allLocationsAllowed, allOffers, available, book, bookingSettings, busy, cancel, chooseLocation, clampQuantity, creditCovers, creditLocations, creditSnapshot, date, effectiveLocation, error, findItem, giftOffers, giftPage, giftSettings, giftSheetOpen, joinWaitlist, load, loading, locationId, locations, lookahead, mustChooseLocation, openGiftVouchers, purchase, purchaseGift, sheetItem, sheetOffer, spacesFor, upcoming])

  return <MemberBookingContext.Provider value={value}>{children}</MemberBookingContext.Provider>
}

function startOfNextDays(from: Date, days: number) {
  const end = new Date(from)
  end.setHours(0, 0, 0, 0)
  end.setDate(end.getDate() + days + 1)
  end.setMilliseconds(-1)
  return end
}

export function useMemberBooking() {
  const context = useContext(MemberBookingContext)
  if (!context) throw new Error("useMemberBooking must be used within MemberBookingProvider")
  return context
}
