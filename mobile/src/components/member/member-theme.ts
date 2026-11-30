import { useMemo } from "react"
import * as Haptics from "expo-haptics"
import { getStudioPrimaryColor, getStudioThemeColors } from "@/src/lib/theme"
import type { MobileBootstrapResponse, MobileRole } from "@/src/types/mobile"

/** The one switch for the new member look. Off or missing = everything stays as it is today. */
export function isMemberNewLook(role: MobileRole | string | null | undefined, bootstrap: MobileBootstrapResponse | null | undefined) {
  return role === "CLIENT" && memberAppSettings(bootstrap).newLook === true
}

/**
 * The member settings the server sent. Development builds only can force the new look with
 * EXPO_PUBLIC_MEMBER_NEW_LOOK=1 (and EXPO_PUBLIC_MEMBER_PHOTOS, comma separated) to try it
 * against a server that doesn't send the switch yet. Store builds never read these.
 */
export function memberAppSettings(bootstrap: MobileBootstrapResponse | null | undefined): { newLook: boolean; photos: string[] } {
  if (__DEV__ && process.env.EXPO_PUBLIC_MEMBER_NEW_LOOK === "1") {
    const photos = String(process.env.EXPO_PUBLIC_MEMBER_PHOTOS || "").split(",").map((url) => url.trim()).filter(Boolean)
    return { newLook: true, photos }
  }
  return { newLook: bootstrap?.memberApp?.newLook === true, photos: bootstrap?.memberApp?.photos ?? [] }
}

type Rgb = [number, number, number]

const INK = "#14211A"
const FALLBACK_BRAND: Rgb = [124, 58, 237]
const FALLBACK_CANVAS: Rgb = [249, 249, 249]

export function parseColor(value: string | null | undefined): Rgb | null {
  const candidate = String(value || "").trim().toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(candidate)
  if (short) return [parseInt(short[1] + short[1], 16), parseInt(short[2] + short[2], 16), parseInt(short[3] + short[3], 16)]
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/.exec(candidate)
  if (long) return [parseInt(long[1], 16), parseInt(long[2], 16), parseInt(long[3], 16)]
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(candidate)
  if (rgb) return [Math.min(255, Number(rgb[1])), Math.min(255, Number(rgb[2])), Math.min(255, Number(rgb[3]))]
  return null
}

function toHex(color: Rgb) {
  return "#" + color.map((part) => Math.round(Math.max(0, Math.min(255, part))).toString(16).padStart(2, "0")).join("")
}

/** WCAG relative luminance (0 = black, 1 = white). */
export function luminance(color: Rgb) {
  const [r, g, b] = color.map((part) => {
    const channel = part / 255
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: Rgb, b: Rgb) {
  const first = luminance(a)
  const second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** `amount` of `top` laid over `bottom`. */
function mix(top: Rgb, bottom: Rgb, amount: number): Rgb {
  return [0, 1, 2].map((index) => top[index] * amount + bottom[index] * (1 - amount)) as Rgb
}

export function rgba(color: string, alpha: number) {
  const parsed = parseColor(color) || [0, 0, 0]
  return `rgba(${parsed[0]}, ${parsed[1]}, ${parsed[2]}, ${alpha})`
}

export type MemberTheme = {
  brand: string
  onBrand: string
  soft: string
  deep: string
  canvas: string
  surface: string
  text: string
  muted: string
  line: string
  chip: string
  warn: string
  danger: string
  brandIsLight: boolean
}

export function buildMemberTheme(brandColor: string, colors: { canvas: string; surface: string; text: string; textMuted: string }): MemberTheme {
  const brand = parseColor(brandColor) || FALLBACK_BRAND
  const canvas = parseColor(colors.canvas) || FALLBACK_CANVAS
  const text = parseColor(colors.text) || [13, 13, 13]
  const brandIsLight = luminance(brand) > 0.4
  // Accent text and links: the brand itself when it reads on the canvas, otherwise darkened until it does.
  let deep = brand
  for (let step = 0; step < 30 && contrastRatio(deep, canvas) < 4.5; step += 1) {
    deep = mix([0, 0, 0], deep, 0.08)
  }
  if (contrastRatio(deep, canvas) < 4.5) deep = text
  return {
    brand: toHex(brand),
    onBrand: brandIsLight ? INK : "#FFFFFF",
    soft: toHex(mix(brand, canvas, 0.18)),
    deep: toHex(deep),
    canvas: toHex(canvas),
    surface: colors.surface,
    text: colors.text,
    muted: colors.textMuted,
    line: rgba(colors.text, 0.12),
    chip: toHex(mix(text, canvas, 0.06)),
    warn: "#8A4B00",
    danger: "#A3261D",
    brandIsLight,
  }
}

export function useMemberTheme(): MemberTheme {
  const brand = getStudioPrimaryColor()
  const colors = getStudioThemeColors()
  return useMemo(
    () => buildMemberTheme(brand, colors),
    // Each colour is a string, so the theme only changes when the studio's colours do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [brand, colors.canvas, colors.surface, colors.text, colors.textMuted]
  )
}

/** One of the studio's photos for this class, the same one every time; null when there are none. */
/** The class's own photo when it has one (https only); otherwise one of the studio's photos, the same one every time. */
export function classPhoto(item: { id: string; classType: { imageUrl?: string | null } }, photos: string[] | null | undefined) {
  const own = String(item.classType.imageUrl || "").trim()
  return /^https:\/\//i.test(own) ? own : photoFor(photos, item.id)
}

export function photoFor(photos: string[] | null | undefined, key: string) {
  if (!photos || photos.length === 0) return null
  let hash = 0
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0
  return photos[hash % photos.length] || null
}

export const haptic = {
  tap() {
    try { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined) } catch { /* no haptics on this device */ }
  },
  success() {
    try { void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined) } catch { /* no haptics on this device */ }
  },
  warning() {
    try { void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined) } catch { /* no haptics on this device */ }
  },
}

/** Heavy, tight titles (system font only). */
export const memberType = {
  display: { fontSize: 34, fontWeight: "800" as const, letterSpacing: -1.2, lineHeight: 38 },
  title: { fontSize: 22, fontWeight: "800" as const, letterSpacing: -0.66 },
  sheetTitle: { fontSize: 28, fontWeight: "800" as const, letterSpacing: -1, lineHeight: 31 },
  label: { fontSize: 13, fontWeight: "700" as const, letterSpacing: 0.8 },
}

export const memberShadow = {
  card: { shadowColor: "#000000", shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  raised: { shadowColor: "#000000", shadowOpacity: 0.16, shadowRadius: 22, shadowOffset: { width: 0, height: 12 }, elevation: 6 },
  button: { shadowColor: "#000000", shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
}

/** Space a screen leaves at the bottom so nothing hides under the floating tab bar. */
export function memberTabBarSpace(bottomInset: number) {
  return memberTabBarBottom(bottomInset) + MEMBER_TAB_BAR_HEIGHT + 24
}

export const MEMBER_TAB_BAR_HEIGHT = 68

export function memberTabBarBottom(bottomInset: number) {
  return Math.max(bottomInset, 8) + 10
}
