import { isVisibleAppRoute } from "./auth-routing"
import type { MobileRole, MobileStudioAppFeatures } from "../types/mobile"

export type MobilePushRoute = "/(app)" | "/(app)/schedule" | "/(app)/inbox" | "/(app)/workspace" | "/(app)/profile"

type PushRouteContext = {
  role?: MobileRole | null
  features?: MobileStudioAppFeatures | null
}

function visiblePushRoute(route: MobilePushRoute, context?: PushRouteContext) {
  return isVisibleAppRoute(route, context) ? route : null
}

export function routeFromPushPayload(data: unknown, context?: PushRouteContext): MobilePushRoute | null {
  if (!data || typeof data !== "object") return null
  const type = String((data as { type?: unknown }).type || "").trim().toLowerCase()

  if (type === "mobile_inbox_message") {
    return visiblePushRoute("/(app)/inbox", context)
  }

  if (type === "mobile_booking_created" || type === "mobile_booking_reactivated" || type === "mobile_booking_cancelled") {
    return visiblePushRoute("/(app)/schedule", context)
  }

  // A place opened in a class this member is on the waiting list for: straight to booking.
  if (type === "waitlist_place_open") {
    return visiblePushRoute("/(app)/schedule", context)
  }

  // Breeze finished an answer the owner left: their Today screen, where Breeze opens on that chat.
  if (type === "breeze_finished") {
    return context?.role && context.role !== "OWNER" ? null : visiblePushRoute("/(app)", context)
  }

  if (type === "mobile_push_test") {
    return visiblePushRoute("/(app)/profile", context)
  }

  return null
}
