import { useRouter } from "expo-router"
import * as WebBrowser from "expo-web-browser"
import { useEffect, useState, useSyncExternalStore } from "react"
import { Platform } from "react-native"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { peekIncomingLink, subscribeIncomingLinks, takeIncomingLink } from "@/src/lib/incoming-links"
import { queueDiscountCode, showHeldOffer, showOffer } from "@/src/lib/incoming-offers"
import { isOfferToken } from "@/src/components/member/special-offer-logic"
import type { MobileQrCodeOpenResponse, MobileSessionUser } from "@/src/types/mobile"

export function openWebPage(url: string) {
  void WebBrowser.openBrowserAsync(url, {
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
    controlsColor: "#111827",
  }).catch(() => {
    // The person can still scan again or use the website.
  })
}

/** Screens the app can show itself; the website offers "offer" and "discount" only while the new member look is on. */
export const MEMBER_QR_SCREENS = ["class", "schedule", "offer", "discount"]
/** Owners and instructors see an offer as members see it (read-only); everything else is the web page. */
export const STAFF_QR_SCREENS = ["offer"]

/**
 * Shows a scanned QR code or an offer link inside the app: a special offer on the app's own offer
 * screen straight away (signed in or not), and a class, the timetable or the Shop with a discount
 * code once the person has signed in. Anything the app can't show opens the web page in an in-app
 * browser, so no price or code is lost.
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
    if (incoming.kind === "offer") {
      showOffer({ token: incoming.token, webPage: incoming.page })
      return
    }
    const fallbackUrl = `${mobileConfig.apiBaseUrl}/q/${incoming.code}`
    // Staff see the page their customers see (offers on the app's own screen, read-only).
    const screens = role && role !== "CLIENT" ? STAFF_QR_SCREENS : MEMBER_QR_SCREENS
    mobileApi
      .openQrCode(incoming.code, { studioSubdomain: mobileConfig.studioSubdomain, device: Platform.OS === "ios" ? "ios" : "android", screens })
      .then((result) => {
        if (result.open === "offer" && isOfferToken(result.offerToken)) showOffer({ token: result.offerToken, webPage: result.webUrl || fallbackUrl })
        else if (result.open === "web" || result.open === "offer" || (result.open === "discount" && !result.promotionCode)) openWebPage(result.webUrl || fallbackUrl)
        else setReady(result)
      })
      .catch(() => openWebPage(fallbackUrl))
  }, [link, role])

  // An offer kept through "Sign in to buy" comes back once someone is signed in.
  useEffect(() => {
    if (params.loading || !params.user || params.inAuthGroup) return
    void showHeldOffer()
  }, [params.inAuthGroup, params.loading, params.user])

  useEffect(() => {
    if (!ready || params.loading || !params.user || params.inAuthGroup) return
    setReady(null)
    if (params.user.role !== "CLIENT") {
      openWebPage(ready.webUrl)
      return
    }
    if (ready.open === "discount" && ready.promotionCode) {
      queueDiscountCode(ready.promotionCode)
      router.navigate("/(app)/plans" as never)
      return
    }
    if (ready.open === "class" && ready.classSessionId) {
      router.push(`/(app)/schedule/${encodeURIComponent(ready.classSessionId)}` as never)
      return
    }
    router.navigate("/(app)/schedule")
  }, [params.inAuthGroup, params.loading, params.user, ready, router])
}
