import { useRouter } from "expo-router"
import * as WebBrowser from "expo-web-browser"
import { useEffect, useState, useSyncExternalStore } from "react"
import { Platform } from "react-native"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { peekIncomingLink, subscribeIncomingLinks, takeIncomingLink } from "@/src/lib/incoming-links"
import type { MobileQrCodeOpenResponse, MobileSessionUser } from "@/src/types/mobile"

function openWebPage(url: string) {
  void WebBrowser.openBrowserAsync(url, {
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
    controlsColor: "#111827",
  }).catch(() => {
    // The person can still scan again or use the website.
  })
}

/**
 * Shows a scanned QR code inside the app: one class, or the timetable. Codes the app can't show
 * itself (special offers, discount codes) open the web page in an in-app browser straight away, so
 * no price or code is lost. A class or timetable waits until the person has signed in.
 */
export function useIncomingLinks(params: { loading: boolean; user: MobileSessionUser | null; inAuthGroup: boolean }) {
  const router = useRouter()
  const link = useSyncExternalStore(subscribeIncomingLinks, peekIncomingLink, peekIncomingLink)
  const [ready, setReady] = useState<MobileQrCodeOpenResponse | null>(null)
  const role = params.user?.role || null

  useEffect(() => {
    if (!link) return
    const incoming = takeIncomingLink()
    if (!incoming) return
    const fallbackUrl = `${mobileConfig.apiBaseUrl}/q/${incoming.code}`
    // Staff see the page their customers see; members get the class or timetable in the app.
    const screens = role && role !== "CLIENT" ? [] : ["class", "schedule"]
    mobileApi
      .openQrCode(incoming.code, { studioSubdomain: mobileConfig.studioSubdomain, device: Platform.OS === "ios" ? "ios" : "android", screens })
      .then((result) => {
        if (result.open === "web") openWebPage(result.webUrl || fallbackUrl)
        else setReady(result)
      })
      .catch(() => openWebPage(fallbackUrl))
  }, [link, role])

  useEffect(() => {
    if (!ready || params.loading || !params.user || params.inAuthGroup) return
    setReady(null)
    if (params.user.role !== "CLIENT") {
      openWebPage(ready.webUrl)
      return
    }
    if (ready.open === "class" && ready.classSessionId) {
      router.push(`/(app)/schedule/${encodeURIComponent(ready.classSessionId)}` as never)
      return
    }
    router.navigate("/(app)/schedule")
  }, [params.inAuthGroup, params.loading, params.user, ready, router])
}
