import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { Image } from "expo-image"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { useCheckout } from "@/src/context/checkout-context"
import { mobileApi } from "@/src/lib/api"
import { closeOffer, holdOfferForSignIn, incomingOffersSnapshot, offerPurchased, subscribeIncomingOffers, type OfferRequest } from "@/src/lib/incoming-offers"
import { runCreditPurchase } from "@/src/lib/run-credit-purchase"
import { openWebPage } from "@/src/hooks/use-incoming-links"
import { haptic, memberShadow, rgba, useMemberTheme, type MemberTheme } from "./member-theme"
import { BigButton, InlineError, RadioRow, SuccessTick } from "./member-ui"
import { offerPriceText, offerPurchaseEntry, purchaseAttemptKey, showsOfferNatively, type MobileSpecialOfferResponse } from "./special-offer-logic"

// The app's own special offer screen (December 2026), opened by a scanned offer QR code or an offer
// link while the studio's new member look is on. Mounted once at the app's root, so it shows over
// the sign-in screen too. "Buy" is the Shop's own purchase (src/lib/run-credit-purchase.ts) with the
// offer's link token: the booking page's create-credit-purchase-intent, then confirm-credit-purchase.

export function SpecialOfferHost() {
  const { offer } = useSyncExternalStore(subscribeIncomingOffers, incomingOffersSnapshot, incomingOffersSnapshot)
  const { loading, token } = useAuth()
  // With a saved login, wait until it is confirmed so a member never sees "Sign in to buy" by mistake.
  const visible = !!offer && !loading
  return <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent onRequestClose={closeOffer}>
    {offer && visible && <SpecialOfferScreen key={`${offer.token}:${token ? "in" : "out"}`} request={offer} />}
  </Modal>
}

type Phase = { kind: "loading" } | { kind: "ready"; response: MobileSpecialOfferResponse } | { kind: "done" }

function SpecialOfferScreen({ request }: { request: OfferRequest }) {
  const theme = useMemberTheme()
  const insets = useSafeAreaInsets()
  const { token, user } = useAuth()
  const { present, presentCard } = useCheckout()
  const [phase, setPhase] = useState<Phase>({ kind: "loading" })
  const [locationId, setLocationId] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fallBack = useCallback(() => {
    closeOffer()
    openWebPage(request.webPage)
  }, [request.webPage])

  useEffect(() => {
    let cancelled = false
    mobileApi.specialOffer(request.token, token).then((response) => {
      if (cancelled) return
      // Can't be shown here (new look off, an unknown answer): the offer's web page, as before.
      if (!showsOfferNatively(response)) { fallBack(); return }
      setLocationId(response.locations[0]?.id || null)
      setPhase({ kind: "ready", response })
    }, () => { if (!cancelled) fallBack() })
    return () => { cancelled = true }
  }, [fallBack, request.token, token])

  if (phase.kind === "loading") {
    return <View style={[styles.fill, { backgroundColor: theme.canvas, alignItems: "center", justifyContent: "center" }]}>
      <ActivityIndicator color={theme.deep} />
    </View>
  }

  if (phase.kind === "done") {
    return <View style={[styles.fill, { backgroundColor: theme.canvas, paddingTop: insets.top + 40, paddingHorizontal: 24, alignItems: "center" }]}>
      <SuccessTick theme={theme} />
      <Text accessibilityRole="header" style={[styles.doneTitle, { color: theme.text }]}>All set</Text>
      <Text style={{ marginTop: 8, color: theme.muted, fontSize: 16, fontWeight: "500", textAlign: "center", lineHeight: 22 }}>Your classes are ready. Book them from the Book tab.</Text>
      <View style={{ alignSelf: "stretch", marginTop: 26 }}><BigButton title="Done" theme={theme} onPress={closeOffer} /></View>
    </View>
  }

  const { response } = phase
  const { offer, locations } = response
  const location = locations.find((entry) => entry.id === locationId) || (locations.length === 1 ? locations[0] : null)

  async function buy() {
    if (!location || working) return
    const entry = offerPurchaseEntry(offer, location)
    if (!entry) { setError("This offer can't be bought in the app right now. Please try again later."); return }
    setWorking(true); setError(null); haptic.tap()
    try {
      // One payment: never renews, card not saved, no gift, no discount code.
      await runCreditPurchase({ token, present, presentCard }, entry, { autoRenew: false, recurringConsentAccepted: false, savePaymentMethod: false },
        purchaseAttemptKey(user?.id || "", entry.id), undefined, { specialOfferToken: offer.token })
      haptic.success()
      offerPurchased()
      setPhase({ kind: "done" })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The payment could not be completed.")
    } finally {
      setWorking(false)
    }
  }

  function footer() {
    switch (response.action) {
      case "BUY":
        return <View style={{ gap: 6 }}>
          {!!error && <InlineError message={error} theme={theme} />}
          <BigButton title={location ? `Buy for ${location.price.label}` : "Choose where you'll use it"} theme={theme} busy={working} disabled={!location || working} onPress={() => void buy()} />
          <Text style={[styles.small, { color: theme.muted }]}>One payment. Nothing renews and your card isn&apos;t saved.</Text>
        </View>
      case "SIGN_IN":
        return <View style={{ gap: 6 }}>
          <BigButton title="Sign in to buy" theme={theme} onPress={() => { haptic.tap(); void holdOfferForSignIn(request).finally(closeOffer) }} />
          <Text style={[styles.small, { color: theme.muted }]}>New here? You can create an account on the next screen. We&apos;ll bring you back to this offer.</Text>
        </View>
      case "WEB":
        return <View style={{ gap: 6 }}>
          <BigButton title="Choose your first class" theme={theme} onPress={() => { haptic.tap(); closeOffer(); openWebPage(safeWebUrl(response.webUrl) || request.webPage) }} />
          {!!response.message && <Text style={[styles.small, { color: theme.muted }]}>{response.message}</Text>}
        </View>
      case "PREVIEW":
        return <Note theme={theme} title="Staff preview" text={response.message || "This is what members see."} tone="calm" />
      default:
        return <Note theme={theme} title="Not available" text={response.message || "This offer isn't available."} tone="warn" />
    }
  }

  const heroText = offer.imageUrl ? "#FFFFFF" : theme.onBrand
  return <View style={[styles.fill, { backgroundColor: theme.canvas }]}>
    <ScrollView contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
      <View style={[styles.hero, { backgroundColor: theme.brand, paddingTop: insets.top + 14 }]}>
        {!!offer.imageUrl && <Image source={{ uri: offer.imageUrl }} contentFit="cover" style={StyleSheet.absoluteFill} accessible={false} />}
        <View style={styles.heroTop}>
          <Tag text="SPECIAL OFFER" color={heroText} />
          {offer.newClientsOnly && <Tag text="NEW CUSTOMERS" color={heroText} />}
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={closeOffer} hitSlop={10}
            style={[styles.close, { backgroundColor: rgba(heroText, 0.16) }]}>
            <Ionicons name="close" size={20} color={heroText} />
          </Pressable>
        </View>
        <View style={{ marginTop: 56 }}>
          <Text style={{ color: heroText, opacity: 0.85, fontSize: 15, fontWeight: "600" }}>{response.studio.name}</Text>
          <Text accessibilityRole="header" style={{ color: heroText, fontSize: 32, fontWeight: "800", letterSpacing: -1, lineHeight: 36, marginTop: 4 }}>{offer.name}</Text>
          <Text style={{ color: heroText, opacity: 0.9, fontSize: 16, fontWeight: "600", marginTop: 6, lineHeight: 21 }}>{offer.whatYouGet}</Text>
        </View>
      </View>
      <View style={{ paddingHorizontal: 20 }}>
        {!!offer.description && <Text style={{ color: theme.text, fontSize: 16, fontWeight: "500", lineHeight: 22, marginTop: 20 }}>{offer.description}</Text>}
        <View style={[styles.priceCard, { backgroundColor: theme.surface }, memberShadow.card]}>
          <View>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>You pay</Text>
            <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500", marginTop: 2 }}>
              {offer.unlimited ? "One class a day" : offer.credits === 1 ? "1 class" : `${offer.credits} classes`}
            </Text>
          </View>
          <Text style={{ color: theme.text, fontSize: 28, fontWeight: "800", letterSpacing: -0.8 }}>{offerPriceText(locations, locations.length > 1 ? locationId : null)}</Text>
        </View>
        {locations.length > 1 && <>
          <Text style={[styles.label, { color: theme.muted }]}>WHERE WILL YOU USE IT?</Text>
          <View style={{ gap: 8, marginTop: 10 }}>
            {locations.map((entry) => <RadioRow key={entry.id} theme={theme} selected={entry.id === locationId} title={entry.name}
              sub={entry.address || null} extra={entry.price.label} onPress={() => { haptic.tap(); setLocationId(entry.id) }} />)}
          </View>
        </>}
        {offer.terms.length > 0 && <>
          <Text style={[styles.label, { color: theme.muted }]}>GOOD TO KNOW</Text>
          <View style={[styles.terms, { backgroundColor: theme.surface }, memberShadow.card]}>
            {offer.terms.map((line) => <View key={line} style={{ flexDirection: "row", gap: 10 }}>
              <View style={[styles.dot, { backgroundColor: theme.deep }]} />
              <Text style={{ flex: 1, color: theme.text, fontSize: 15, fontWeight: "500", lineHeight: 21 }}>{line}</Text>
            </View>)}
          </View>
        </>}
      </View>
    </ScrollView>
    <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 14, backgroundColor: theme.canvas }}>{footer()}</View>
  </View>
}

/** Only https pages on our own site are opened. */
function safeWebUrl(value: string | null) {
  return value && /^https:\/\/[^/]*thecurrent\.app\//i.test(value) ? value : null
}

function Tag({ text, color }: { text: string; color: string }) {
  return <View style={[styles.tag, { backgroundColor: rgba(color, 0.16) }]}>
    <Text style={{ color, fontSize: 12, fontWeight: "800", letterSpacing: 1 }}>{text}</Text>
  </View>
}

function Note({ theme, title, text, tone }: { theme: MemberTheme; title: string; text: string; tone: "calm" | "warn" }) {
  return <View style={[styles.note, { backgroundColor: tone === "warn" ? theme.surface : theme.soft }]}>
    <Text style={{ color: tone === "warn" ? theme.warn : theme.deep, fontSize: 15, fontWeight: "700" }}>{title}</Text>
    <Text style={{ color: theme.text, fontSize: 14, fontWeight: "500", lineHeight: 20, marginTop: 4 }}>{text}</Text>
  </View>
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hero: { paddingHorizontal: 20, paddingBottom: 24, borderBottomLeftRadius: 32, borderBottomRightRadius: 32, overflow: "hidden", minHeight: 280 },
  heroTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  tag: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  priceCard: { marginTop: 18, borderRadius: 22, padding: 18, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  label: { marginTop: 22, fontSize: 13, fontWeight: "700", letterSpacing: 0.8 },
  terms: { marginTop: 10, borderRadius: 20, padding: 16, gap: 10 },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 8 },
  small: { fontSize: 13, fontWeight: "500", textAlign: "center", lineHeight: 18 },
  note: { borderRadius: 20, padding: 16 },
  doneTitle: { marginTop: 22, fontSize: 32, fontWeight: "800", letterSpacing: -1.1 },
})
