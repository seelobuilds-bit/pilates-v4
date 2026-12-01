import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { ActivityIndicator, Linking, Modal, Pressable, Text, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { WebView } from "react-native-webview"
import { handleURLCallback, initPaymentSheet, initStripe, presentPaymentSheet } from "@stripe/stripe-react-native"
import { mobileConfig } from "@/src/lib/config"
import { checkoutNavigationAction, resolveNativeCheckout } from "@/src/lib/native-checkout"
import { requireSecureMobileCheckoutUrl } from "@/src/lib/secure-checkout-url"
import { getStudioPrimaryColor, getStudioThemeColors } from "@/src/lib/theme"
import type { MobileBookingPaymentSheet, MobileProviderCheckoutEnvelope } from "@/src/types/mobile"

type CheckoutPresenter = {
  presentWeb: (url: string) => Promise<void>
  presentCard: (sheet: MobileBookingPaymentSheet) => Promise<void>
  present: (checkout: MobileProviderCheckoutEnvelope, purpose: "BOOKING" | "CREDIT_PURCHASE" | "GIFT_CREDIT_PURCHASE", paymentId?: string) => Promise<void>
}
const CheckoutContext = createContext<CheckoutPresenter | null>(null)

export function CheckoutProvider({ children }: { children: React.ReactNode }) {
  const [webUrl, setWebUrl] = useState<string | null>(null)
  const [webApplePayEnabled, setWebApplePayEnabled] = useState(false)
  const pending = useRef<{ resolve: () => void; reject: (error: Error) => void } | null>(null)
  const busy = useRef(false)
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  const close = useCallback(() => {
    const current = pending.current
    pending.current = null
    setWebUrl(null)
    setWebApplePayEnabled(false)
    current?.resolve()
  }, [])

  useEffect(() => {
    const handle = ({ url }: { url: string }) => { if (url.startsWith(mobileConfig.urlScheme + "://")) void handleURLCallback(url) }
    const listener = Linking.addEventListener("url", handle)
    void Linking.getInitialURL().then((url) => { if (url) handle({ url }) })
    return () => {
      listener.remove()
      pending.current?.reject(new Error("Checkout was closed. Refresh your bookings before paying again."))
      pending.current = null
    }
  }, [])

  const presentWeb = useCallback(async (url: string, enableApplePay = false) => {
    const safeUrl = requireSecureMobileCheckoutUrl(url).toString()
    if (busy.current) throw new Error("Another checkout is already open.")
    busy.current = true
    try {
      await new Promise<void>((resolve, reject) => {
        pending.current = { resolve, reject }
        setWebApplePayEnabled(enableApplePay)
        setWebUrl(safeUrl)
      })
    } finally { busy.current = false }
  }, [])

  const presentCard = useCallback(async (sheet: MobileBookingPaymentSheet) => {
    if (busy.current) throw new Error("Another checkout is already open.")
    if (!sheet.paymentIntentClientSecret || !sheet.publishableKey || !sheet.paymentId) throw new Error("The card checkout is incomplete.")
    const returnURL = mobileConfig.urlScheme + "://stripe-redirect"
    if (sheet.returnUrl && sheet.returnUrl !== returnURL) throw new Error("The payment return URL does not match this app.")
    busy.current = true
    try {
      await initStripe({ publishableKey: sheet.publishableKey, stripeAccountId: sheet.connectedAccountId || undefined, urlScheme: mobileConfig.urlScheme })
      const customer = sheet.customerId && sheet.customerSessionClientSecret
        ? { customerId: sheet.customerId, customerSessionClientSecret: sheet.customerSessionClientSecret }
        : sheet.customerId && sheet.customerEphemeralKeySecret
          ? { customerId: sheet.customerId, customerEphemeralKeySecret: sheet.customerEphemeralKeySecret }
          : {}
      const setup = await initPaymentSheet({
        merchantDisplayName: sheet.merchantDisplayName,
        paymentIntentClientSecret: sheet.paymentIntentClientSecret,
        ...customer, returnURL, allowsDelayedPaymentMethods: false,
      })
      if (setup.error) throw new Error(setup.error.message)
      const result = await presentPaymentSheet()
      if (result.error) throw new Error(result.error.code === "Canceled" ? "Checkout closed. Refresh your bookings before trying again." : result.error.message)
      // The caller must verify with CURRENT before reporting success or granting credits.
    } finally { busy.current = false }
  }, [])

  const present = useCallback(async (checkout: MobileProviderCheckoutEnvelope, purpose: "BOOKING" | "CREDIT_PURCHASE" | "GIFT_CREDIT_PURCHASE", paymentId?: string) => {
    const presentation = resolveNativeCheckout(checkout, purpose, paymentId, mobileConfig.apiBaseUrl)
    if (presentation.kind === "stripe") await presentCard(presentation.paymentSheet)
    // SumUp's iOS wallet needs WebView's script-free Apple Pay mode. Other
    // providers keep their existing presentation and cookie/script behaviour.
    if (presentation.kind === "web") await presentWeb(presentation.url, checkout.provider === "SUMUP")
  }, [presentCard, presentWeb])

  return <CheckoutContext.Provider value={{ presentWeb, presentCard, present }}>
    {children}
    <Modal visible={!!webUrl} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.surface }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 }}>
          <Text accessibilityRole="header" style={{ color: colors.text, fontSize: 18, fontWeight: "600" }}>Secure payment</Text>
          <Pressable accessibilityRole="button" onPress={close} hitSlop={12}><Text style={{ color: primary }}>Close</Text></Pressable>
        </View>
        {webUrl && <WebView source={{ uri: webUrl }} style={{ flex: 1 }} startInLoadingState
          renderLoading={() => <ActivityIndicator style={{ position: "absolute", alignSelf: "center", top: "50%" }} color={primary} />}
          originWhitelist={["*"]} mixedContentMode="never" allowFileAccess={false}
          paymentRequestEnabled
          enableApplePay={webApplePayEnabled}
          setSupportMultipleWindows={false} javaScriptCanOpenWindowsAutomatically={false}
          onShouldStartLoadWithRequest={(request) => {
            const action = checkoutNavigationAction(request.url)
            if (action === "finish") close()
            return action === "allow"
          }}
          renderError={() => <View style={{ padding: 24 }}><Text style={{ color: colors.text }}>Checkout could not load. Close this screen and refresh your bookings before trying again.</Text></View>}
        />}
      </SafeAreaView>
    </Modal>
  </CheckoutContext.Provider>
}

export function useCheckout() {
  const context = useContext(CheckoutContext)
  if (!context) throw new Error("useCheckout must be used within CheckoutProvider")
  return context
}
