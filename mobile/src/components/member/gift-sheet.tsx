import { useState } from "react"
import { StyleSheet, Text, TextInput, View } from "react-native"
import { useAuth } from "@/src/context/auth-context"
import { formatOfferPrice } from "@/src/lib/client-booking"
import type { MobileCreditPurchaseConfirmation, MobileGiftRecipient } from "@/src/types/mobile"
import { GIFT_MESSAGE_LIMIT, cleanGiftRecipient, giftClaimWindowText, giftRecipientProblem } from "./gift-logic"
import { creditsText } from "./member-format"
import { haptic, memberShadow, memberType, rgba, useMemberTheme, type MemberTheme } from "./member-theme"
import { BigButton, InlineError, MemberSheet, RadioRow, SuccessTick, useMemberSheetReveal } from "./member-ui"
import { useMemberBooking } from "./use-member-booking"

type Step = "choose" | "details" | "review"
const EMPTY: MobileGiftRecipient = { firstName: "", lastName: "", email: "", message: "" }

/**
 * Buy a gift voucher without leaving the app: pick what to give, who it's for, check the summary,
 * then pay with the Shop's own card sheet / secure payment page. The studio emails the recipient a
 * link to claim the credits, exactly as when the gift is bought on the booking page.
 */
export function GiftSheet() {
  const { giftSheetOpen, closeGift, busy } = useMemberBooking()
  const theme = useMemberTheme()
  const [round, setRound] = useState(0)
  return <MemberSheet visible={giftSheetOpen} theme={theme} label="Gift voucher"
    onClose={() => { if (!busy) { closeGift(); setRound((value) => value + 1) } }}>
    {giftSheetOpen && <GiftSheetBody key={round} theme={theme} onFinished={() => { closeGift(); setRound((value) => value + 1) }} />}
  </MemberSheet>
}

function GiftSheetBody({ theme, onFinished }: { theme: MemberTheme; onFinished: () => void }) {
  const booking = useMemberBooking()
  const { user } = useAuth()
  const { giftOffers, giftSettings, busy } = booking
  const allowMessage = giftSettings?.personalMessage === true
  const [step, setStep] = useState<Step>("choose")
  const [offerId, setOfferId] = useState<string | null>(giftOffers.length === 1 ? giftOffers[0].id : null)
  const [recipient, setRecipient] = useState<MobileGiftRecipient>(EMPTY)
  const [showProblem, setShowProblem] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<MobileCreditPurchaseConfirmation | null>(null)
  const offer = giftOffers.find((entry) => entry.id === offerId) || null
  const manyPlaces = new Set(giftOffers.map((entry) => entry.location.id)).size > 1
  const problem = giftRecipientProblem(recipient, allowMessage, user?.email)
  const clean = cleanGiftRecipient(recipient, allowMessage)

  async function pay() {
    if (!offer || problem || working || busy) return
    setWorking(true); setError(null)
    try {
      const confirmed = await booking.purchaseGift(offer, clean)
      if (confirmed) { haptic.success(); setDone(confirmed) }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The payment could not be completed.")
    } finally {
      setWorking(false)
    }
  }

  if (done && offer) {
    const emailed = done.delivered !== false
    return <View style={{ alignItems: "center", paddingTop: 22 }}>
      <SuccessTick theme={theme} />
      <Text accessibilityRole="header" style={[styles.doneTitle, { color: theme.text }]}>Gift sent</Text>
      <Text style={{ marginTop: 8, color: theme.text, fontSize: 17, fontWeight: "600", textAlign: "center" }}>{offer.bookingOption.label} for {clean.firstName}</Text>
      <Text style={{ marginTop: 3, color: theme.muted, fontSize: 15, fontWeight: "500", textAlign: "center", lineHeight: 21 }}>
        {emailed
          ? `We've emailed ${done.recipientEmail || clean.email} a link to claim it.`
          : "Your payment went through. The studio will send the gift email to them shortly."}
      </Text>
      <View style={{ alignSelf: "stretch", marginTop: 22 }}><BigButton title="Done" theme={theme} onPress={onFinished} /></View>
    </View>
  }

  if (step === "choose") {
    return <View>
      <Header theme={theme} kicker="GIFT VOUCHER" title="Choose a gift" sub="They claim the credits with their email, then book their own classes." />
      <View style={{ gap: 8, marginTop: 16 }}>
        {giftOffers.map((entry) => <RadioRow key={entry.id} theme={theme} selected={entry.id === offerId}
          title={entry.bookingOption.label}
          sub={[creditsText(entry.bookingOption.credits), manyPlaces ? entry.location.name : null].filter(Boolean).join(" · ")}
          extra={formatOfferPrice(entry.bookingOption)}
          onPress={() => { haptic.tap(); setOfferId(entry.id) }} />)}
      </View>
      <View style={{ marginTop: 16 }}>
        <BigButton title="Next" theme={theme} disabled={!offer} onPress={() => { haptic.tap(); setStep("details") }} />
      </View>
    </View>
  }

  if (step === "details") {
    const set = (key: keyof MobileGiftRecipient) => (value: string) => setRecipient((current) => ({ ...current, [key]: value }))
    return <View>
      <Header theme={theme} kicker="GIFT VOUCHER" title="Who is it for?" sub="They'll need this email address to claim the gift." />
      <View style={{ gap: 10, marginTop: 16 }}>
        <Field theme={theme} label="Their first name" value={recipient.firstName} onChange={set("firstName")} autoComplete="off" textContentType="none" autoCapitalize="words" maxLength={100} />
        <Field theme={theme} label="Their last name" value={recipient.lastName} onChange={set("lastName")} autoComplete="off" textContentType="none" autoCapitalize="words" maxLength={100} />
        <Field theme={theme} label="Their email" value={recipient.email} onChange={set("email")} autoComplete="off" textContentType="none" autoCapitalize="none" keyboardType="email-address" maxLength={320} />
        {allowMessage && <Field theme={theme} label="A message (optional)" value={recipient.message} onChange={set("message")} multiline maxLength={GIFT_MESSAGE_LIMIT}
          hint={`${recipient.message.length}/${GIFT_MESSAGE_LIMIT}`} />}
      </View>
      {showProblem && !!problem && <View style={{ marginTop: 12 }}><InlineError message={problem} theme={theme} /></View>}
      <View style={{ marginTop: 16 }}>
        <BigButton title="Review gift" theme={theme} onPress={() => { haptic.tap(); if (problem) setShowProblem(true); else { setShowProblem(false); setStep("review") } }} />
        <BigButton title="Back" theme={theme} variant="plain" onPress={() => setStep("choose")} />
      </View>
    </View>
  }

  if (!offer) return null
  const price = formatOfferPrice(offer.bookingOption)
  const claimWindow = giftClaimWindowText(giftSettings?.claimExpiresAfterDays)
  return <View>
    <Header theme={theme} kicker="CHECK YOUR GIFT" title={offer.bookingOption.label} sub={null} />
    <View style={[styles.summary, { backgroundColor: theme.surface }, memberShadow.card]}>
      <Row theme={theme} label="For" value={`${clean.firstName} ${clean.lastName}`} />
      <Row theme={theme} label="Sent to" value={clean.email} />
      <Row theme={theme} label="What they get" value={creditsText(offer.bookingOption.credits)} />
      <Row theme={theme} label="Use at" value={offer.location.name} />
      {!!clean.message && <Row theme={theme} label="Your message" value={clean.message} />}
      <View style={[styles.totalRow, { borderTopColor: theme.line }]}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>Total today</Text>
        <Text style={{ color: theme.text, fontSize: 26, fontWeight: "800", letterSpacing: -0.8 }}>{price}</Text>
      </View>
    </View>
    <View style={[styles.consent, { backgroundColor: rgba(theme.brand, 0.08) }]}>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>One payment, nothing more</Text>
      <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 19 }}>
        {`You pay ${price} once by card without leaving the app. Your card is not saved and nothing renews. After payment we email ${clean.firstName} a link to claim the credits.${claimWindow ? " " + claimWindow : ""}`}
      </Text>
    </View>
    {!!error && <View style={{ marginTop: 12 }}><InlineError message={error} theme={theme} /></View>}
    <View style={{ marginTop: 14 }}>
      <BigButton title={`Pay ${price}`} theme={theme} busy={working} disabled={working || busy} onPress={() => void pay()} />
      <BigButton title="Change details" theme={theme} variant="plain" disabled={working || busy} onPress={() => setStep("details")} />
    </View>
  </View>
}

function Header({ theme, kicker, title, sub }: { theme: MemberTheme; kicker: string; title: string; sub: string | null }) {
  return <View style={{ paddingTop: 6, paddingHorizontal: 4 }}>
    <Text style={[memberType.label, { color: theme.muted }]}>{kicker}</Text>
    <Text accessibilityRole="header" style={[memberType.sheetTitle, { color: theme.text, marginTop: 6 }]}>{title}</Text>
    {!!sub && <Text style={{ marginTop: 8, color: theme.muted, fontSize: 15, fontWeight: "500", lineHeight: 21 }}>{sub}</Text>}
  </View>
}

function Field({ theme, label, value, onChange, hint, multiline, ...input }: {
  theme: MemberTheme; label: string; value: string; onChange: (value: string) => void; hint?: string; multiline?: boolean
} & Pick<React.ComponentProps<typeof TextInput>, "autoCapitalize" | "keyboardType" | "maxLength" | "autoComplete" | "textContentType">) {
  const reveal = useMemberSheetReveal()
  return <View style={[styles.field, { backgroundColor: theme.surface }, memberShadow.card]}>
    <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} onFocus={reveal} multiline={multiline} autoCorrect={false}
      placeholderTextColor={theme.muted} style={[styles.input, { color: theme.text }, multiline && { minHeight: 72, textAlignVertical: "top" }]} {...input} />
    {!!hint && <Text style={{ color: theme.muted, fontSize: 12, textAlign: "right" }}>{hint}</Text>}
  </View>
}

function Row({ theme, label, value }: { theme: MemberTheme; label: string; value: string }) {
  return <View style={styles.row}>
    <Text style={{ color: theme.muted, fontSize: 14, fontWeight: "600" }}>{label}</Text>
    <Text style={{ flex: 1, color: theme.text, fontSize: 15, fontWeight: "600", textAlign: "right" }}>{value}</Text>
  </View>
}

const styles = StyleSheet.create({
  doneTitle: { marginTop: 22, fontSize: 32, fontWeight: "800", letterSpacing: -1.1 },
  summary: { marginTop: 18, paddingTop: 8, paddingHorizontal: 18, borderRadius: 22 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 16, paddingVertical: 10 },
  totalRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingVertical: 16, borderTopWidth: StyleSheet.hairlineWidth, marginTop: 4 },
  consent: { marginTop: 12, borderRadius: 22, padding: 16, gap: 6 },
  field: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 10, gap: 2 },
  input: { fontSize: 17, fontWeight: "600", paddingVertical: 6 },
})
