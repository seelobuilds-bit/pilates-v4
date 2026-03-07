import { mobileConfig } from "@/src/lib/config"
import type { MobileStudioBrandingFoundation } from "@/src/types/mobile"

export const mobileTheme = {
  radius: {
    sm: 8,
    md: 10,
    lg: 12,
    xl: 14,
  },
  colors: {
    canvas: "#f8fafc",
    surface: "#ffffff",
    border: "#e2e8f0",
    borderMuted: "#cbd5e1",
    text: "#0f172a",
    textMuted: "#334155",
    textSubtle: "#64748b",
    textFaint: "#475569",
    danger: "#dc2626",
    success: "#16a34a",
  },
}

export type MobileThemeColors = typeof mobileTheme.colors

let runtimeStudioPrimaryColor: string | null = null
let runtimeStudioBrandingFoundation: MobileStudioBrandingFoundation | null = null

function normalizeHexColor(value: string | null | undefined) {
  const candidate = String(value || "").trim().toLowerCase()
  if (!/^#[0-9a-f]{6}$/.test(candidate)) {
    return null
  }
  return candidate
}

export function setStudioRuntimePrimaryColor(value: string | null | undefined) {
  runtimeStudioPrimaryColor = normalizeHexColor(value)
}

export function setStudioRuntimeBrandingFoundation(value: MobileStudioBrandingFoundation | null | undefined) {
  runtimeStudioBrandingFoundation = value || null
  runtimeStudioPrimaryColor = normalizeHexColor(value?.branding?.primaryColor) || runtimeStudioPrimaryColor
}

export function getStudioPrimaryColor() {
  return runtimeStudioPrimaryColor || normalizeHexColor(mobileConfig.primaryColor) || "#7c3aed"
}

export function getStudioBrandingFoundation() {
  return runtimeStudioBrandingFoundation
}

export function getStudioThemeColors(): MobileThemeColors {
  const foundation = runtimeStudioBrandingFoundation
  return {
    ...mobileTheme.colors,
    canvas: foundation?.branding?.canvasColor || mobileTheme.colors.canvas,
    surface: foundation?.branding?.surfaceColor || mobileTheme.colors.surface,
    border: foundation?.branding?.subtleColor || mobileTheme.colors.border,
    borderMuted: foundation?.branding?.subtleColor || mobileTheme.colors.borderMuted,
    text: foundation?.branding?.textPrimary || mobileTheme.colors.text,
    textMuted: foundation?.branding?.textMuted || mobileTheme.colors.textMuted,
    textSubtle: foundation?.branding?.textMuted || mobileTheme.colors.textSubtle,
    textFaint: foundation?.branding?.textMuted || mobileTheme.colors.textFaint,
  }
}

export function getStudioAppDisplayName(fallback: string) {
  return runtimeStudioBrandingFoundation?.app?.appDisplayName || fallback
}

export function withOpacity(hexColor: string, opacity: number) {
  const hex = hexColor.replace("#", "").trim()
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    return hexColor
  }

  const normalized = Math.max(0, Math.min(1, opacity))
  const alpha = Math.round(normalized * 255)
    .toString(16)
    .padStart(2, "0")
  return `#${hex}${alpha}`
}
