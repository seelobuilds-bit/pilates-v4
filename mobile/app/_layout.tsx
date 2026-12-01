import { Stack, useRouter, useSegments } from "expo-router"
import { StatusBar } from "expo-status-bar"
import * as Notifications from "expo-notifications"
import { useEffect, useMemo, useRef, useState } from "react"
import { View } from "react-native"
import * as SplashScreen from "expo-splash-screen"
import { FadingBrandSplash } from "@/src/components/brand-splash"
import { useAndroidKeyboardInset } from "@/src/hooks/use-android-keyboard-inset"
import { AuthProvider, useAuth } from "@/src/context/auth-context"
import { CheckoutProvider } from "@/src/context/checkout-context"
import { useIncomingLinks } from "@/src/hooks/use-incoming-links"
import { isAllowedAppRoute, parseRequestedAppRoute, resolveActiveAppRouteRedirect, resolvePostLoginRoute, type AppRoute } from "@/src/lib/auth-routing"
import { configurePushPresentation, routeFromPushPayload } from "@/src/lib/push"
import { breezeConversationFromPush, requestBreezeOpen } from "@/src/lib/breeze-launch"
import { getStudioThemeColors } from "@/src/lib/theme"
import { isMemberNewLook } from "@/src/components/member/member-theme"
import { SpecialOfferHost } from "@/src/components/member/special-offer-screen"

// The phone's own start screen stays up until the studio's look is known, then the studio's loading screen takes over.
SplashScreen.preventAutoHideAsync().catch(() => undefined)

function RootNavigator() {
  const router = useRouter()
  const segments = useSegments()
  const { bootstrap, loading, user, signingOut, brandReady } = useAuth()
  const themeColors = getStudioThemeColors()
  const keyboardInset = useAndroidKeyboardInset()
  const [postLoginRoute, setPostLoginRoute] = useState<AppRoute | null>(null)
  const [pendingPushRoute, setPendingPushRoute] = useState<AppRoute | null>(null)
  const handledNotificationIdRef = useRef<string | null>(null)
  const memberNewLook = isMemberNewLook(user?.role, bootstrap)
  // A member who has just signed in lands on Bookings before the studio's settings arrive. If those
  // settings turn out to include the new member look, they belong on Home instead.
  const landedOnDefaultStartRef = useRef(false)
  const routeContext = useMemo(
    () => ({ role: user?.role, features: bootstrap?.features, memberNewLook }),
    [bootstrap?.features, memberNewLook, user?.role]
  )
  const requestedAppRoute = useMemo(() => parseRequestedAppRoute(segments, routeContext), [routeContext, segments])
  // Scanned QR codes for this studio open the class or timetable here (after sign-in if needed).
  useIncomingLinks({ loading, user, inAuthGroup: segments[0] === "(auth)" })

  useEffect(() => {
    if (loading) return

    const firstSegment = segments[0]
    const inAuthGroup = firstSegment === "(auth)"

    if (!user && !inAuthGroup) {
      // After signing out there is nothing to come back to: straight to sign-in, nothing remembered.
      if (!signingOut) setPostLoginRoute((existing) => existing ?? pendingPushRoute ?? requestedAppRoute)
      if (pendingPushRoute) {
        setPendingPushRoute(null)
      }
      router.replace("/(auth)/login")
      return
    }

    if (user && inAuthGroup) {
      const target = resolvePostLoginRoute({ pendingPushRoute, postLoginRoute, ...routeContext })
      landedOnDefaultStartRef.current = user.role === "CLIENT" && !pendingPushRoute && !postLoginRoute && target === "/(app)/schedule"
      setPostLoginRoute(null)
      setPendingPushRoute(null)
      router.replace(target as never)
      return
    }

    if (user && !inAuthGroup) {
      const redirectTarget = resolveActiveAppRouteRedirect(segments, routeContext)
      if (redirectTarget) {
        router.replace(redirectTarget as never)
      }
    }
  }, [loading, pendingPushRoute, postLoginRoute, requestedAppRoute, routeContext, router, segments, signingOut, user])

  // Belt and braces: if a sign-out's move to sign-in got lost while the screens were being rebuilt, try once more.
  const segmentsRef = useRef(segments)
  segmentsRef.current = segments
  useEffect(() => {
    if (loading || user) return
    const timer = setTimeout(() => {
      if (segmentsRef.current[0] !== "(auth)") router.replace("/(auth)/login")
    }, 1200)
    return () => clearTimeout(timer)
  }, [loading, router, user])

  useEffect(() => {
    if (!brandReady) return
    SplashScreen.hideAsync().catch(() => undefined)
  }, [brandReady])

  useEffect(() => {
    // Never leave the phone's start screen up, whatever happens.
    const timer = setTimeout(() => { SplashScreen.hideAsync().catch(() => undefined) }, 3000)
    return () => clearTimeout(timer)
  }, [])

  const lastCaption = useRef<string | undefined>(undefined)
  if (signingOut) lastCaption.current = "Signing out"
  else if (loading) lastCaption.current = undefined

  useEffect(() => {
    if (!memberNewLook || !landedOnDefaultStartRef.current) return
    landedOnDefaultStartRef.current = false
    // Only if they are still where sign-in put them; never pull them back from somewhere they chose.
    const parts = segments as string[]
    if (parts[0] === "(app)" && parts[1] === "schedule" && parts.length === 2) {
      router.replace("/(app)" as never)
    }
  }, [memberNewLook, router, segments])

  useEffect(() => {
    const firstSegment = segments[0]
    const inAuthGroup = firstSegment === "(auth)"

    if (loading || !user || !pendingPushRoute || inAuthGroup) {
      return
    }

    const target = resolvePostLoginRoute({ pendingPushRoute, postLoginRoute: null, ...routeContext })
    router.replace(target as never)
    setPendingPushRoute(null)
  }, [loading, pendingPushRoute, routeContext, router, segments, user])

  useEffect(() => {
    configurePushPresentation()

    function queueRouteFromResponse(response: Notifications.NotificationResponse | null) {
      if (!response?.notification) return

      const notificationId = response.notification.request.identifier
      if (handledNotificationIdRef.current === notificationId) return

      const data = response.notification.request.content.data
      const route = routeFromPushPayload(data, routeContext)
      if (!route || !isAllowedAppRoute(route)) return

      handledNotificationIdRef.current = notificationId
      // "Breeze has finished": Breeze opens on that chat once the owner's screens are up (it shows nothing if Breeze is off).
      const breezeChat = breezeConversationFromPush(data)
      if (breezeChat) requestBreezeOpen(breezeChat)
      setPendingPushRoute(route)
    }

    const subscription = Notifications.addNotificationResponseReceivedListener(queueRouteFromResponse)

    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        queueRouteFromResponse(response)
      })
      .catch(() => {
        // Ignore startup notification lookup failures.
      })

    return () => {
      subscription.remove()
    }
  }, [routeContext])

  return (
    <View style={{ flex: 1, backgroundColor: themeColors.canvas, paddingBottom: keyboardInset }}>
      {loading ? null : <Stack screenOptions={{ headerShown: false, animation: "fade", contentStyle: { backgroundColor: themeColors.canvas } }} />}
      <FadingBrandSplash visible={loading || signingOut} caption={lastCaption.current} />
      {/* A scanned offer QR code or offer link: the app's own offer screen, signed in or not. */}
      <SpecialOfferHost />
    </View>
  )
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <CheckoutProvider><RootNavigator /></CheckoutProvider>
    </AuthProvider>
  )
}
