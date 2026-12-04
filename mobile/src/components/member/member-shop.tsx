import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { formatOfferPrice } from "@/src/lib/client-booking"
import { planCadenceLabel, planCancellationText, planCreditLabel } from "@/src/lib/client-plans"
import type { MobileBookingCatalogEntry, MobileClientCreditSnapshot, MobileClientPlan } from "@/src/types/mobile"
import { creditsText, perClassPrice, shortDay } from "./member-format"
import { haptic, memberShadow, memberTabBarSpace, memberType, useMemberTheme, type MemberTheme } from "./member-theme"
import { InlineError, InlineNotice, MemberSheet, Pill, RadioRow } from "./member-ui"
import { useMemberBooking } from "./use-member-booking"

type GroupId = "memberships" | "packs" | "single"
const GROUPS: { id: GroupId; label: string }[] = [
  { id: "memberships", label: "Memberships" },
  { id: "packs", label: "Class packs" },
  { id: "single", label: "Single classes" },
]

function groupFor(bookingType: string): GroupId {
  if (bookingType === "recurring") return "memberships"
  if (bookingType === "single") return "single"
  return "packs"
}

/** The same price formatting the plans screen uses (client-plans.tsx). */
function formatPlanPrice(amount?: number | null, currency?: string | null) {
  if (typeof amount !== "number") return null
  const normalizedCurrency = String(currency || "USD").trim().toUpperCase()
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: normalizedCurrency,
    minimumFractionDigits: Math.abs(amount % 1) > 0 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount)
}

export function MemberShop() {
  const insets = useSafeAreaInsets()
  const theme = useMemberTheme()
  const { token, bootstrap, user, refreshBootstrap } = useAuth()
  const booking = useMemberBooking()
  const { refresh, loading, allOffers, creditLocations, creditSnapshot, effectiveLocation, giftPage, giftOffers, openOffer, openGiftVouchers, sheetOffer, discountCode, clearDiscountCode } = booking
  const [plans, setPlans] = useState<MobileClientPlan[]>([])
  const [plansSnapshot, setPlansSnapshot] = useState<MobileClientCreditSnapshot | null>(null)
  const [plansLoading, setPlansLoading] = useState(true)
  const [plansError, setPlansError] = useState<string | null>(null)
  const [cancellingPlanId, setCancellingPlanId] = useState<string | null>(null)
  const [chosenGroup, setChosenGroup] = useState<GroupId | null>(null)
  const [chosenLocation, setChosenLocation] = useState<string | null>(null)
  const [pickingLocation, setPickingLocation] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const studioCurrency = bootstrap?.studio?.currency || user?.studio?.currency || null

  const loadPlans = useCallback(async () => {
    if (!token) { setPlans([]); setPlansLoading(false); return }
    setPlansLoading(true)
    setPlansError(null)
    try {
      const response = await mobileApi.clientPlans(token)
      setPlans(response.plans)
      setPlansSnapshot(response.creditSnapshot ?? null)
    } catch {
      setPlansError("Your plans could not be loaded. Pull down to try again.")
    } finally {
      setPlansLoading(false)
    }
  }, [token])

  const reloadAll = useCallback(async () => { await Promise.all([refresh(), loadPlans()]) }, [loadPlans, refresh])
  useFocusEffect(useCallback(() => { void reloadAll() }, [reloadAll]))

  // After a purchase sheet closes, the plans list picks up the new pack or membership.
  const previousOffer = useRef(sheetOffer)
  useEffect(() => {
    if (previousOffer.current && !sheetOffer) void loadPlans()
    previousOffer.current = sheetOffer
  }, [loadPlans, sheetOffer])

  // The plans screen's own question, words and cancel call.
  const cancelPlan = useCallback((plan: MobileClientPlan) => {
    if (!token) { Alert.alert("Session expired", "Please sign in again."); return }
    haptic.warning()
    Alert.alert("Cancel plan?", planCancellationText(plan), [
      { text: "Keep plan", style: "cancel" },
      { text: "Cancel plan", style: "destructive", onPress: () => {
        setCancellingPlanId(plan.id)
        void mobileApi.cancelClientPlan(token, plan.id)
          .then(async (response) => {
            Alert.alert("Plan updated", response.message)
            await Promise.all([loadPlans(), refreshBootstrap()])
          })
          .catch((error) => {
            const message = error instanceof Error ? error.message : "Failed to cancel class plan"
            Alert.alert("Could not cancel", message)
          })
          .finally(() => setCancellingPlanId(null))
      } },
    ])
  }, [loadPlans, refreshBootstrap, token])

  const snapshot = plansSnapshot || creditSnapshot || null
  const total = snapshot?.totalUsableCredits ?? 0
  const perLocation = snapshot?.locationScoped && snapshot.locations.length > 1 ? snapshot.locations : []

  // Catalogue: one location at a time when the studio sells per location (as "Get class credits" does).
  const shopLocation = creditLocations.length > 1
    ? (creditLocations.find((location) => location.id === (chosenLocation || effectiveLocation)) || creditLocations[0])
    : creditLocations[0] || null
  const offers = useMemo(() => allOffers.filter((entry) => !shopLocation || creditLocations.length <= 1 || entry.location.id === shopLocation.id), [allOffers, creditLocations.length, shopLocation])
  const classTypeNames = new Set(offers.map((entry) => entry.classType.name))
  const grouped = useMemo(() => {
    const result: Record<GroupId, MobileBookingCatalogEntry[]> = { memberships: [], packs: [], single: [] }
    for (const entry of offers) result[groupFor(entry.bookingOption.bookingType)].push(entry)
    // Intro offers first among the packs.
    // Cheapest first in every group; intro offers lead the packs.
    const byPrice = (a: MobileBookingCatalogEntry, b: MobileBookingCatalogEntry) => a.bookingOption.price - b.bookingOption.price
    result.memberships.sort(byPrice)
    result.single.sort(byPrice)
    result.packs.sort((a, b) => (a.bookingOption.bookingType === "intro" ? 0 : 1) - (b.bookingOption.bookingType === "intro" ? 0 : 1) || byPrice(a, b))
    return result
  }, [offers])
  const groups = GROUPS.filter((group) => grouped[group.id].length > 0)
  const group = groups.find((entry) => entry.id === chosenGroup) || groups[0] || null
  const shown = group ? grouped[group.id] : []
  const bestValueId = bestValueIn(shown)

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: memberTabBarSpace(insets.bottom) }}
      refreshControl={<RefreshControl refreshing={loading || plansLoading} onRefresh={() => void reloadAll()} tintColor={theme.deep} colors={[theme.deep]} />}>
      <Text accessibilityRole="header" style={[memberType.display, { color: theme.text, paddingHorizontal: 24 }]}>Shop</Text>

      {total > 0 ? <View accessible accessibilityLabel={`You have ${creditsText(total)}`} style={[styles.wallet, memberShadow.raised, { backgroundColor: theme.brand }]}>
        <Text style={[memberType.label, { color: theme.onBrand }]}>YOU HAVE</Text>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10, marginTop: 6 }}>
          <Text style={{ color: theme.onBrand, fontSize: 64, fontWeight: "800", letterSpacing: -3.2, lineHeight: 68 }}>{total}</Text>
          <Text style={{ color: theme.onBrand, fontSize: 19, fontWeight: "700", letterSpacing: -0.4 }}>{total === 1 ? "credit" : "credits"}</Text>
        </View>
        {perLocation.length > 0 && <View style={{ marginTop: 12, gap: 4 }}>
          {perLocation.map((location) => <View key={location.locationId} style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: theme.onBrand, fontSize: 14, fontWeight: "600", opacity: 0.9 }}>{location.locationName}</Text>
            <Text style={{ color: theme.onBrand, fontSize: 14, fontWeight: "700" }}>{location.usableCredits}</Text>
          </View>)}
        </View>}
      </View> : <View style={[styles.walletEmpty, { backgroundColor: theme.soft }]}>
        <Text style={{ color: theme.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.4 }}>{snapshot || !(loading || plansLoading) ? "Nothing to book with yet" : "Checking your credits"}</Text>
        {allOffers.length > 0 && <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500" }}>Pick a membership or a pack below.</Text>}
      </View>}

      {!!discountCode && <View style={[styles.codeBanner, { backgroundColor: theme.soft }]}>
        <View style={[styles.codeIcon, { backgroundColor: theme.brand }]}><Ionicons name="pricetag" size={17} color={theme.onBrand} /></View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>Code {discountCode} is ready</Text>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500", lineHeight: 18 }}>Choose what to buy. We&apos;ll take the discount off before you pay.</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Remove code" hitSlop={10} onPress={clearDiscountCode}>
          <Ionicons name="close" size={18} color={theme.muted} />
        </Pressable>
      </View>}

      <View style={{ paddingHorizontal: 16, gap: 10 }}>
        <InlineError message={plansError} theme={theme} />
        <InlineNotice message={notice} theme={theme} />
      </View>

      {/* Buying comes first; what the member already has sits underneath. */}
      {groups.length > 0 && <>
        <View style={[styles.catalogHeader]}>
          <Text accessibilityRole="header" style={[memberType.title, { color: theme.text, flex: 1 }]}>Get more classes</Text>
          {creditLocations.length > 1 && shopLocation && <Pressable accessibilityRole="button" accessibilityLabel={`Location: ${shopLocation.name}. Change location`}
            onPress={() => { haptic.tap(); setPickingLocation(true) }} style={[styles.locationPill, { backgroundColor: theme.surface }, memberShadow.card]}>
            <Ionicons name="location-outline" size={16} color={theme.text} />
            <Text numberOfLines={1} style={{ color: theme.text, fontSize: 14, fontWeight: "600", maxWidth: 140 }}>{shopLocation.name}</Text>
            <Ionicons name="chevron-down" size={14} color={theme.text} />
          </Pressable>}
        </View>
        {groups.length > 1 && <View accessibilityRole="tablist" style={[styles.segments, { backgroundColor: theme.chip }]}>
          {groups.map((entry) => {
            const selected = entry.id === group?.id
            return <Pressable key={entry.id} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={entry.label}
              onPress={() => { haptic.tap(); setChosenGroup(entry.id) }}
              style={[styles.segment, selected && [{ backgroundColor: theme.surface }, styles.segmentShadow]]}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: selected ? theme.text : theme.muted, fontSize: 14, fontWeight: "700" }}>{entry.label}</Text>
            </Pressable>
          })}
        </View>}
        {groups.length === 1 && group && <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", letterSpacing: 0.8, paddingHorizontal: 24, paddingTop: 12 }}>{group.label.toUpperCase()}</Text>}
        <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 14 }}>
          {shown.map((entry) => <ProductCard key={entry.id} entry={entry} theme={theme} best={entry.id === bestValueId}
            showClassType={classTypeNames.size > 1} onPress={() => { haptic.tap(); openOffer(entry) }} />)}
        </View>
      </>}

      {!!giftPage && <Pressable accessibilityRole="button" accessibilityLabel="Gift vouchers" accessibilityHint={giftOffers.length > 0 ? "Buy a gift voucher in the app" : "Opens the studio's gift voucher page"}
        onPress={() => { haptic.tap(); void openGiftVouchers().then(setNotice) }}
        style={[styles.giftRow, { backgroundColor: theme.surface }, memberShadow.card]}>
        <View style={[styles.giftIcon, { backgroundColor: theme.soft }]}><Ionicons name="gift-outline" size={21} color={theme.deep} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>Gift vouchers</Text>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>Give someone classes</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.muted} />
      </Pressable>}

      {plans.length > 0 && <>
        <Text accessibilityRole="header" style={[memberType.title, styles.sectionTitle, { color: theme.text }]}>Your memberships and packs</Text>
        <View style={{ gap: 10, paddingHorizontal: 16 }}>
          {plans.map((plan) => <PlanCard key={plan.id} plan={plan} theme={theme} price={formatPlanPrice(plan.pricePerCycle, plan.currency || studioCurrency)}
            cancelling={cancellingPlanId === plan.id} onCancel={() => cancelPlan(plan)} />)}
        </View>
      </>}
    </ScrollView>

    <MemberSheet visible={pickingLocation} onClose={() => setPickingLocation(false)} theme={theme} label="Choose a location">
      <Text accessibilityRole="header" style={[memberType.title, { color: theme.text, paddingHorizontal: 4, paddingBottom: 6 }]}>Which location?</Text>
      <Text style={{ color: theme.muted, fontSize: 14, paddingHorizontal: 4, paddingBottom: 12 }}>Credits are specific to each studio location.</Text>
      <View style={{ gap: 8 }}>
        {creditLocations.map((location) => <RadioRow key={location.id} theme={theme} selected={location.id === shopLocation?.id} title={location.name}
          onPress={() => { haptic.tap(); setChosenLocation(location.id); setPickingLocation(false) }} />)}
      </View>
    </MemberSheet>
  </View>
}

/** The lowest price per class in a group of at least two priced options, when it is actually lower. */
function bestValueIn(entries: MobileBookingCatalogEntry[]) {
  const priced = entries.filter((entry) => entry.bookingOption.price > 0 && entry.bookingOption.credits > 0)
  if (priced.length < 2) return null
  const perClass = (entry: MobileBookingCatalogEntry) => entry.bookingOption.price / entry.bookingOption.credits
  const best = priced.reduce((lowest, entry) => (perClass(entry) < perClass(lowest) ? entry : lowest))
  return priced.some((entry) => entry !== best && perClass(entry) > perClass(best)) ? best.id : null
}

function PlanCard({ plan, theme, price, cancelling, onCancel }: { plan: MobileClientPlan; theme: MemberTheme; price: string | null; cancelling: boolean; onCancel: () => void }) {
  const active = plan.status === "active"
  const creditLine = planCreditLabel(plan)
  return <View style={[styles.card, { backgroundColor: theme.surface }, memberShadow.card]}>
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={[styles.tag, { backgroundColor: active ? theme.soft : theme.chip }]}>
          <Text style={{ color: active ? theme.deep : theme.muted, fontSize: 12, fontWeight: "700" }}>{active ? "Active" : "Cancelling"}</Text>
        </View>
        <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>{plan.title}</Text>
      </View>
      {!!price && <Text style={{ color: theme.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.6 }}>{price}<Text style={{ fontSize: 13, fontWeight: "600", color: theme.muted }}>{plan.kind === "WEEKLY" ? "/week" : ""}</Text></Text>}
    </View>
    <Text style={[styles.meta, { color: theme.muted }]}>{planCadenceLabel(plan)}</Text>
    {!!creditLine && <Text style={[styles.meta, { color: theme.muted }]}>{creditLine}</Text>}
    {!!plan.nextChargeAt && <Text style={[styles.meta, { color: theme.muted }]}>{active ? "Next charge" : "Ends"}: {shortDay(plan.nextChargeAt)}</Text>}
    {!!plan.locationName && <Text style={[styles.meta, { color: theme.muted }]}>{plan.locationName}</Text>}
    {!!plan.billingFailureMessage && <Text style={{ color: theme.danger, fontSize: 14, fontWeight: "600" }}>{plan.billingFailureMessage}</Text>}
    {active && <Pressable accessibilityRole="button" accessibilityLabel={`Cancel ${plan.title}`} disabled={cancelling} onPress={onCancel}
      style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center", opacity: cancelling ? 0.5 : 1 }}>
      <Text style={{ color: theme.danger, fontSize: 15, fontWeight: "600" }}>{cancelling ? "Cancelling..." : "Cancel plan"}</Text>
    </Pressable>}
  </View>
}

function ProductCard({ entry, theme, best, showClassType, onPress }: { entry: MobileBookingCatalogEntry; theme: MemberTheme; best: boolean; showClassType: boolean; onPress: () => void }) {
  const option = entry.bookingOption
  const perClass = perClassPrice(option)
  const price = formatOfferPrice(option)
  const action = option.recurring ? "Join" : "Buy"
  return <Pressable accessibilityRole="button" accessibilityLabel={`${option.label}, ${price}${best ? ", best value" : ""}. ${action}`} onPress={onPress}
    style={({ pressed }) => [styles.product, memberShadow.card, { backgroundColor: theme.surface, transform: [{ scale: pressed ? 0.985 : 1 }] }]}>
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      {best && <View style={[styles.tag, { backgroundColor: theme.soft }]}><Text style={{ color: theme.deep, fontSize: 12, fontWeight: "700" }}>Best value</Text></View>}
      {showClassType && <Text numberOfLines={1} style={{ color: theme.deep, fontSize: 12, fontWeight: "700" }}>{entry.classType.name}</Text>}
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>{option.label}</Text>
      {!!option.description && <Text numberOfLines={2} style={{ color: theme.muted, fontSize: 13, fontWeight: "500", lineHeight: 18 }}>{option.description}</Text>}
      {!!perClass && <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>{perClass}</Text>}
    </View>
    <View style={{ alignItems: "flex-end", gap: 6 }}>
      <Text style={{ color: theme.text, fontSize: 22, fontWeight: "800", letterSpacing: -0.66 }}>{price}</Text>
      <Pill label={action} tone="brand" theme={theme} style={{ height: 36, borderRadius: 18 }} />
    </View>
  </Pressable>
}

const styles = StyleSheet.create({
    wallet: { marginTop: 16, marginHorizontal: 24, paddingTop: 22, paddingBottom: 20, paddingHorizontal: 22, borderRadius: 30, marginBottom: 6 },
    walletEmpty: { marginTop: 16, marginHorizontal: 24, padding: 22, borderRadius: 30, gap: 4, marginBottom: 6 },
    codeBanner: { flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 16, marginTop: 14, padding: 14, borderRadius: 20 },
    codeIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
    sectionTitle: { paddingHorizontal: 24, paddingTop: 26, paddingBottom: 12 },
    catalogHeader: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 24, paddingTop: 28 },
    locationPill: { height: 44, paddingLeft: 12, paddingRight: 14, borderRadius: 22, flexDirection: "row", alignItems: "center", gap: 6 },
    segments: { flexDirection: "row", gap: 4, marginTop: 14, marginHorizontal: 24, padding: 4, borderRadius: 22 },
    segment: { flex: 1, height: 44, borderRadius: 18, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
    segmentShadow: { shadowColor: "#000000", shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
    card: { borderRadius: 24, paddingVertical: 18, paddingHorizontal: 20, gap: 6 },
    tag: { alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 10, borderRadius: 10 },
    product: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 18, paddingLeft: 20, paddingRight: 16, borderRadius: 24 },
    giftRow: { flexDirection: "row", alignItems: "center", gap: 13, marginTop: 22, marginHorizontal: 16, paddingVertical: 12, paddingLeft: 12, paddingRight: 16, borderRadius: 24 },
    giftIcon: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
    meta: { fontSize: 14, fontWeight: "500" },
})
