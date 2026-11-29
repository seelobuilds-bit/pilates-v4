"use client"

import { setViewerDateLocale } from "@/lib/date-locale"

/**
 * Tells the browser which country the signed-in studio is in, so dates on every dashboard
 * page are written its way round (day first for Ireland and the UK). Renders nothing.
 * Runs while rendering, before the page's own dates are drawn.
 */
export function StudioDateLocale({ country }: { country: string | null | undefined }) {
  if (typeof window !== "undefined") setViewerDateLocale(country)
  return null
}
