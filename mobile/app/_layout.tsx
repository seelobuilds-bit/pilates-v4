import { Stack, useRouter, useSegments } from "expo-router"
import { StatusBar } from "expo-status-bar"
import * as Notifications from "expo-notifications"
import { useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, View } from "react-native"
import { AuthProvider, useAuth } from "@/src/context/auth-context"
import { CheckoutProvider } from "@/src/context/checkout-context"
import { useIncomingLinks } from "@/src/hooks/use-incoming-links"
import { isAllowedAppRoute, parseRequestedAppRoute, resolveActiveAppRouteRedirect, resolvePostLoginRoute, type AppRoute } from "@/src/lib/auth-routing"
import { configurePushPresentation, routeFromPushPayload } from "@/src/lib/push"
import { getStudioPrimaryColor, getStudioThemeColors } from "@/src/lib/theme"
import { isMemberNewLook } from "@/src/components/member/member-theme"

function RootNavigator() {
  const router = useRouter()
  const segments = useSegments()
  const { bootstrap, loading, user } = useAuth()
  const themeColors = getStudioThemeColors()
  const primaryColor = getStudioPrimaryColor()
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
      setPostLoginRoute((existing) => existing ?? pendingPushRoute ?? requestedAppRoute)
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
  }, [loading, pendingPushRoute, postLoginRoute, requestedAppRoute, routeContext, router, segments, user])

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

      const route = routeFromPushPayload(response.notification.request.content.data, routeContext)
      if (!route || !isAllowedAppRoute(route)) return

      handledNotificationIdRef.current = notificationId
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

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: themeColors.canvas }}>
        <ActivityIndicator size="large" color={primaryColor} />
      </View>
    )
  }

  return <Stack screenOptions={{ headerShown: false }} />
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <CheckoutProvider><RootNavigator /></CheckoutProvider>
    </AuthProvider>
  )
}
