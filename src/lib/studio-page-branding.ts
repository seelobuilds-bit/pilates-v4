import { cache } from "react"
import { db } from "@/lib/db"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { buildStudioPageBranding, type StudioPageBranding } from "@/components/booking/studio-page-branding"

export type LoadedStudioPageBranding = {
  studioId: string
  name: string
  subdomain: string
  primaryColor: string | null
  /** Switch `booking.studioBranding`. False: pages look exactly as before (studio colour only). */
  enabled: boolean
  logoUrl: string | null
  logoScale: number
  /** Only when `enabled`. */
  branding: StudioPageBranding | null
}

/** The studio's look for customer web pages, read once per request. Null when no such studio. */
export const loadStudioPageBranding = cache(async function loadStudioPageBranding(
  subdomain: string
): Promise<LoadedStudioPageBranding | null> {
  const studio = await db.studio.findFirst({
    where: { subdomain: { equals: subdomain, mode: "insensitive" } },
    select: {
      id: true,
      name: true,
      subdomain: true,
      primaryColor: true,
      logoUrl: true,
      logoScale: true,
    },
  })
  if (!studio) return null
  return withStudioPageBranding(studio)
})

/** Same as above, for pages that already have the studio row (payment and membership link pages). */
export async function withStudioPageBranding(studio: {
  id: string
  name: string
  subdomain: string
  primaryColor: string | null
  logoUrl: string | null
  logoScale: number | null
}): Promise<LoadedStudioPageBranding> {
  const enabled = await isStudioFeatureOn(studio.id, "booking.studioBranding")
  const base = {
    studioId: studio.id,
    name: studio.name,
    subdomain: studio.subdomain,
    primaryColor: studio.primaryColor,
    enabled,
    logoUrl: studio.logoUrl,
    logoScale: studio.logoScale ?? 100,
    branding: null,
  }
  if (!enabled) return base

  const [brandingConfig, typographyConfig] = await Promise.all([
    db.studioBrandingConfig.findUnique({
      where: { studioId: studio.id },
      select: { primaryColorStrong: true, canvasColor: true, surfaceColor: true, logoUrl: true, logoScale: true },
    }),
    db.studioTypographyConfig.findUnique({
      where: { studioId: studio.id },
      select: { displayFontKey: true, bodyFontKey: true },
    }),
  ])

  return {
    ...base,
    logoUrl: studio.logoUrl || brandingConfig?.logoUrl || null,
    logoScale: studio.logoScale ?? brandingConfig?.logoScale ?? 100,
    branding: buildStudioPageBranding({
      primaryColor: studio.primaryColor,
      secondaryColor: brandingConfig?.primaryColorStrong,
      backgroundColor: brandingConfig?.canvasColor,
      surfaceColor: brandingConfig?.surfaceColor,
      headingFontKey: typographyConfig?.displayFontKey,
      bodyFontKey: typographyConfig?.bodyFontKey,
    }),
  }
}
