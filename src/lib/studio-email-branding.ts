import { db } from "@/lib/db"
import { PLATFORM_EMAIL_BRANDING, type EmailBranding } from "@/lib/email-layout"

type StudioBrandingRecord = {
  name: string
  primaryColor?: string | null
  logoUrl?: string | null
  brandingConfig?: {
    primaryColor?: string | null
    canvasColor?: string | null
    surfaceColor?: string | null
    textPrimary?: string | null
    textMuted?: string | null
    logoUrl?: string | null
  } | null
  typographyConfig?: {
    displayFontFamily?: string | null
    bodyFontFamily?: string | null
  } | null
}

/** The same mapping campaigns use, so every email resolves a studio's look identically. */
export function toEmailBranding(studio: StudioBrandingRecord): EmailBranding {
  return {
    studioName: studio.name,
    primaryColor: studio.brandingConfig?.primaryColor || studio.primaryColor,
    canvasColor: studio.brandingConfig?.canvasColor,
    surfaceColor: studio.brandingConfig?.surfaceColor,
    textColor: studio.brandingConfig?.textPrimary,
    mutedColor: studio.brandingConfig?.textMuted,
    logoUrl: studio.brandingConfig?.logoUrl || studio.logoUrl,
    displayFontFamily: studio.typographyConfig?.displayFontFamily,
    bodyFontFamily: studio.typographyConfig?.bodyFontFamily,
  }
}

export const studioEmailBrandingSelect = {
  name: true,
  primaryColor: true,
  logoUrl: true,
  brandingConfig: {
    select: {
      primaryColor: true,
      canvasColor: true,
      surfaceColor: true,
      textPrimary: true,
      textMuted: true,
      logoUrl: true,
    },
  },
  typographyConfig: {
    select: { displayFontFamily: true, bodyFontFamily: true },
  },
} as const

/** A studio's email look; the platform's own look when there is no studio. */
export async function loadStudioEmailBranding(studioId: string | null | undefined): Promise<EmailBranding> {
  if (!studioId) return PLATFORM_EMAIL_BRANDING
  try {
    const studio = await db.studio.findUnique({ where: { id: studioId }, select: studioEmailBrandingSelect })
    return studio ? toEmailBranding(studio) : PLATFORM_EMAIL_BRANDING
  } catch (error) {
    // Branding must never be the reason an email does not go out.
    console.error("[EMAIL] Could not load studio branding; using plain look", error)
    return { studioName: "" }
  }
}
