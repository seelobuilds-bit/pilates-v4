import { useState } from "react"
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, getStudioThemeColors } from "@/src/lib/theme"

export function PaymentMethods() {
  const { token } = useAuth()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [methods, setMethods] = useState<Awaited<ReturnType<typeof mobileApi.paymentMethods>>["methods"]>([])
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  async function load() {
    if (!token) return
    setOpen(true); setLoading(true); setError(null)
    try { setMethods((await mobileApi.paymentMethods(token)).methods) }
    catch { setError("Your saved payment methods could not be loaded. Please try again.") }
    finally { setLoading(false) }
  }
  return <>
    <Pressable accessibilityRole="button" onPress={() => void load()} style={{ padding: 20, borderRadius: 20, backgroundColor: colors.surface }}><Text style={{ fontSize: 18, fontWeight: "600", color: primary }}>Payment methods ›</Text></Pressable>
    <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}><SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", padding: 20 }}><Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: "600", color: colors.text }}>Payment methods</Text><Pressable accessibilityRole="button" onPress={() => setOpen(false)}><Text style={{ color: primary }}>Close</Text></Pressable></View>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <Text style={{ color: colors.textMuted }}>Your card details are stored securely by the studio’s payment provider.</Text>
        {loading && <ActivityIndicator color={primary} />}
        {error && <Pressable accessibilityRole="button" onPress={() => void load()}><Text style={{ color: "#b91c1c" }}>{error} Tap to retry.</Text></Pressable>}
        {!loading && !error && !methods.length && <Text style={{ color: colors.text }}>No saved payment methods yet.</Text>}
        {!loading && !error && methods.map((method) => <View key={method.id} style={{ backgroundColor: colors.surface, padding: 20, borderRadius: 18, gap: 8 }}>
          <Text style={{ color: colors.text, fontSize: 18, fontWeight: "600" }}>{method.brand || method.type} •••• {method.last4 || ""}</Text>
          {method.expiryMonth && method.expiryYear && <Text style={{ color: colors.textMuted }}>Expires {String(method.expiryMonth).padStart(2, "0")}/{method.expiryYear}</Text>}
          {method.isDefault && <Text style={{ color: primary }}>Default</Text>}
        </View>)}
        <Text style={{ color: colors.textMuted }}>Choose a saved card during your next secure checkout. Contact the studio if a card used by a membership needs changing.</Text>
      </ScrollView>
    </SafeAreaView></Modal>
  </>
}
