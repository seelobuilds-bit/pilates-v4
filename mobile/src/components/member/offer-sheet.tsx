import { useEffect, useRef, useState } from "react"
import { StyleSheet, Text, View } from "react-native"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { formatOfferPrice, purchaseConsent } from "@/src/lib/client-booking"
import type { MobileBookingCatalogEntry } from "@/src/types/mobile"
import { balanceAfter } from "./class-sheet"
import { creditsText, perClassPrice } from "./member-format"
import { haptic, memberShadow, memberType, useMemberTheme, type MemberTheme } from "./member-theme"
import { BigButton, ConsentBlock, InlineError, MemberSheet, SuccessTick } from "./member-ui"
import { useMemberBooking } from "./use-member-booking"
import { discountPreviewBody, fromMinorUnits, newDiscountAttemptId, type MobilePromotionPreview } from "./special-offer-logic"

function money(amount: number, currency: string) {
  return new Intl.NumberFormat("en-IE", { style: "currency", currency: currency.toUpperCase() }).format(amount)
}

export function offerKindLabel(bookingType: string) {
  if (bookingType === "recurring") return "MEMBERSHIP"
  if (bookingType === "intro") return "INTRO OFFER"
  if (bookingType === "single") return "SINGLE CLASS"
  return "CLASS PACK"
}

/** The Shop's purchase sheet: the same purchase call the Bookings screen's "Get class credits" uses. */
export function OfferSheet() {
  const { sheetOffer, closeOffer, busy } = useMemberBooking()
  const theme = useMemberTheme()
  const last = useRef<MobileBookingCatalogEntry | null>(sheetOffer)
  if (sheetOffer) last.current = sheetOffer
  const shown = last.current
  return <MemberSheet visible={!!sheetOffer} onClose={() => { if (!busy) closeOffer() }} theme={theme} label={shown ? shown.bookingOption.label : "Buy"}>
    {shown && <OfferSheetBody key={shown.id} offer={shown} theme={theme} />}
  </MemberSheet>
}

function OfferSheetBody({ offer, theme }: { offer: MobileBookingCatalogEntry; theme: MemberTheme }) {
  const booking = useMemberBooking()
  const { busy, closeOffer, creditSnapshot, creditLocations, discountCode } = booking
  const { token } = useAuth()
  const option = offer.bookingOption
  const [autoRenew, setAutoRenew] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  // A scanned discount code, checked against this purchase before paying (nothing is held here).
  const [discount, setDiscount] = useState<{ preview: MobilePromotionPreview; attemptId: string } | null>(null)
  const [discountProblem, setDiscountProblem] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    const body = discountPreviewBody(discountCode, offer)
    if (!body || !token) return
    let cancelled = false
    setChecking(true)
    mobileApi.previewDiscount(token, body).then(
      ({ promotion }) => { if (!cancelled) setDiscount({ preview: promotion, attemptId: newDiscountAttemptId() }) },
      (reason) => { if (!cancelled) setDiscountProblem(`Code ${body.code} can't be used for this. ${reason instanceof Error ? reason.message : ""}`.trim()) },
    ).finally(() => { if (!cancelled) setChecking(false) })
    return () => { cancelled = true }
  }, [discountCode, offer, token])
  const consent = purchaseConsent(option, autoRenew)
  const fullPrice = formatOfferPrice(option)
  const price = discount ? money(fromMinorUnits(discount.preview.finalAmountMinor, option.currency), option.currency) : fullPrice
  const disabled = busy || working
  const perClass = perClassPrice(option)
  const balance = balanceAfter(creditSnapshot, offer.location.id)

  async function buy() {
    if (disabled) return
    setWorking(true); setError(null)
    try {
      const extras = discount ? { promotionCode: discount.preview.code, promotionAttemptId: discount.attemptId } : undefined
      if (await booking.purchase(offer, consent, extras)) {
        haptic.success()
        setDone(true)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The payment could not be completed.")
    } finally {
      setWorking(false)
    }
  }

  if (done) {
    return <View style={{ alignItems: "center", paddingTop: 22 }}>
      <SuccessTick theme={theme} />
      <Text accessibilityRole="header" style={[styles.doneTitle, { color: theme.text }]}>All set</Text>
      <Text style={{ marginTop: 8, color: theme.text, fontSize: 17, fontWeight: "600", textAlign: "center" }}>{option.label}</Text>
      <Text style={{ marginTop: 3, color: theme.muted, fontSize: 15, fontWeight: "500", textAlign: "center" }}>Your credits are ready to use.</Text>
      {balance !== null && <View style={[styles.donePill, { backgroundColor: theme.soft }]}><Text style={{ color: theme.deep, fontSize: 14, fontWeight: "700" }}>You have {creditsText(balance)}</Text></View>}
      <View style={{ alignSelf: "stretch", marginTop: 22 }}><BigButton title="Done" theme={theme} onPress={closeOffer} /></View>
    </View>
  }

  const place = creditLocations.length > 1 ? offer.location.name : null
  return <View>
    <View style={{ paddingTop: 6, paddingHorizontal: 4 }}>
      <Text style={[memberType.label, { color: theme.muted }]}>{offerKindLabel(option.bookingType)}</Text>
      <Text accessibilityRole="header" style={[memberType.sheetTitle, { color: theme.text, marginTop: 6 }]}>{option.label}</Text>
      {!!option.description && <Text style={{ marginTop: 8, color: theme.muted, fontSize: 15, fontWeight: "500", lineHeight: 21 }}>{option.description}</Text>}
      <Text style={{ marginTop: 8, color: theme.deep, fontSize: 14, fontWeight: "600" }}>
        {[`${option.credits} credit${option.credits === 1 ? "" : "s"}${option.recurring ? " each billing period" : ""}`, perClass, offer.classType.name, place].filter(Boolean).join(" · ")}
      </Text>
    </View>
    {discount && <View style={[styles.codeRow, { backgroundColor: theme.soft }]}>
      <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "700" }}>Code {discount.preview.code}</Text>
      <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "700" }}>{`${fullPrice} − ${money(fromMinorUnits(discount.preview.discountAmountMinor, option.currency), option.currency)}`}</Text>
    </View>}
    <View style={[styles.total, { backgroundColor: theme.surface }, memberShadow.card]}>
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{option.recurring ? "First payment" : "Total today"}</Text>
      <Text style={{ color: theme.text, fontSize: 26, fontWeight: "800", letterSpacing: -0.8 }}>{price}</Text>
    </View>
    {!!discountProblem && <Text style={{ marginTop: 10, color: theme.warn, fontSize: 13, fontWeight: "600", lineHeight: 18 }}>{discountProblem} You can still buy it at the full price.</Text>}
    <View style={{ marginTop: 12 }}>
      <ConsentBlock consent={consent} autoRenewAvailable={option.autoRenewAvailable} autoRenew={autoRenew} onAutoRenew={setAutoRenew} theme={theme} />
    </View>
    {!!error && <View style={{ marginTop: 12 }}><InlineError message={error} theme={theme} /></View>}
    <View style={{ marginTop: 14 }}>
      <BigButton title={`${option.recurring ? "Join for" : "Pay"} ${price}`} theme={theme} busy={working || checking} disabled={disabled || checking} onPress={() => void buy()} />
    </View>
  </View>
}

const styles = StyleSheet.create({
  codeRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 18, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 18 },
  total: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginTop: 18, paddingVertical: 18, paddingHorizontal: 20, borderRadius: 22 },
  doneTitle: { marginTop: 22, fontSize: 32, fontWeight: "800", letterSpacing: -1.1 },
  donePill: { marginTop: 16, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 18 },
})
