import { useState } from "react"
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { formatOfferPrice, purchaseConsent, recurringDisclosure, savedCardDisclosure } from "@/src/lib/client-booking"
import { getStudioPrimaryColor, getStudioThemeColors, withOpacity } from "@/src/lib/theme"
import type { MobileBookingOption } from "@/src/types/mobile"

export function BookingOptions({ options, title, subtitle, quantity = 1, onClose, onContinue }: {
  options: MobileBookingOption[]; title: string; subtitle: string; quantity?: number; onClose: () => void
  onContinue: (option: MobileBookingOption, consent: ReturnType<typeof purchaseConsent>) => void
}) {
  const totalFor = (item: MobileBookingOption) => quantity > 1 && item.totalPriceByQuantity?.[String(quantity)] !== undefined
    ? new Intl.NumberFormat("en-IE", { style: "currency", currency: item.currency.toUpperCase() }).format(item.totalPriceByQuantity[String(quantity)])
    : formatOfferPrice(item)
  const [selected, setSelected] = useState(options.find((option) => option.isDefault)?.id || options[0]?.id)
  const [autoRenew, setAutoRenew] = useState(false)
  const option = options.find((item) => item.id === selected)
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  const consent = option ? purchaseConsent(option, autoRenew) : null
  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}>
      <View style={styles.header}><Pressable accessibilityRole="button" hitSlop={12} onPress={onClose}><Text style={{ color: primary }}>Close</Text></Pressable><Text style={[styles.heading, { color: colors.text }]}>{title}</Text><View style={{ width: 32 }} /></View>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.subtitle, { color: colors.textMuted }]}>{subtitle}</Text>
        {quantity > 1 && <Text style={{ color: colors.text, fontWeight: "600" }}>Booking {quantity} spaces. Prices show today&apos;s total for all spaces.</Text>}
        {options.map((item) => <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{ selected: selected === item.id }}
          onPress={() => { setSelected(item.id); setAutoRenew(false) }}
          style={[styles.option, { backgroundColor: colors.surface, borderColor: selected === item.id ? primary : colors.border }]}>
          <View style={styles.row}><Text style={[styles.heading, { color: colors.text, flex: 1 }]}>{item.label}</Text><Text style={{ color: primary, fontWeight: "700" }}>{totalFor(item)}</Text></View>
          <Text style={{ color: colors.textMuted }}>{item.description}</Text>
          <Text style={{ color: primary }}>{item.credits} credit{item.credits === 1 ? "" : "s"}{item.recurring ? " each billing period" : ""}</Text>
        </Pressable>)}
        {option?.autoRenewAvailable && <View style={styles.row}><Text style={{ flex: 1, color: colors.text }}>Automatically refill this pack</Text><Switch accessibilityLabel="Automatically refill this pack" value={autoRenew} onValueChange={setAutoRenew} trackColor={{ true: primary }} /></View>}
        {consent && <View style={[styles.option, { backgroundColor: withOpacity(primary, 0.06), borderColor: colors.border }]}>
          <Text style={[styles.heading, { color: colors.text }]}>{consent.recurringConsentAccepted ? "Future payments are included" : consent.savePaymentMethod ? "Card saved for faster checkout" : "Secure card payment"}</Text>
          <Text style={{ color: colors.textMuted, lineHeight: 20 }}>{consent.recurringConsentAccepted ? recurringDisclosure : consent.savePaymentMethod ? savedCardDisclosure : "This processor supports secure in-app card payment, but it does not offer saved cards for this purchase."}</Text>
        </View>}
        <Text style={{ color: colors.textMuted }}>Continue to enter card details securely without leaving the app.</Text>
      </ScrollView>
      <View style={{ padding: 20 }}><Pressable accessibilityRole="button" disabled={!option} onPress={() => { if (option && consent) onContinue(option, consent) }} style={[styles.button, { backgroundColor: primary }]}><Text style={styles.buttonText}>{consent?.recurringConsentAccepted ? "Authorise" : "Continue"}</Text></Pressable></View>
    </SafeAreaView>
  </Modal>
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 20 },
  heading: { fontSize: 17, fontWeight: "600" }, subtitle: { fontSize: 16 },
  content: { padding: 20, gap: 16 }, option: { padding: 18, borderWidth: 1, borderRadius: 18, gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 }, button: { padding: 18, borderRadius: 16, alignItems: "center" },
  buttonText: { fontSize: 16, fontWeight: "600", color: "white" },
})
