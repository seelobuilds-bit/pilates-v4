import { buildStudioBrandingFoundation, type StudioBrandingFoundation } from "./studio-branding-foundation"

type StudioManifestSource = {
  id: string
  name: string
  subdomain: string
  country?: string | null
  primaryColor: string | null
  logoUrl: string | null
  logoScale: number | null
  stripeCurrency: string | null
  owner?: {
    email: string | null
    firstName: string | null
    lastName: string | null
  } | null
  typographyConfig?: {
    displayFontKey: string | null
    bodyFontKey: string | null
    displayFontFamily: string | null
    bodyFontFamily: string | null
    displayFontSourceUrl: string | null
    bodyFontSourceUrl: string | null
  } | null
  brandingConfig?: {
    primaryColor: string | null
    primaryColorStrong: string | null
    accentSoft: string | null
    canvasColor: string | null
    surfaceColor: string | null
    subtleColor: string | null
    textPrimary: string | null
    textMuted: string | null
    logoUrl: string | null
    logoInverseUrl: string | null
    logoScale: number | null
  } | null
  appConfig?: {
    appDisplayName: string | null
    supportEmail: string | null
    supportUrl: string | null
    privacyPolicyUrl: string | null
    termsUrl: string | null
    appStoreSubtitle: string | null
    iconUrl: string | null
    splashImageUrl: string | null
    splashBackgroundColor: string | null
    iosBundleIdentifier: string | null
    androidPackageName: string | null
    expoProjectId: string | null
  } | null
  onboardingConfig?: {
    sourceSystem: "MINDBODY" | "MOMENCE" | "OTHER" | null
    sourceLabel: string | null
    exportReceived: boolean
    importValidated: boolean
    historicalDataImported: boolean
    cutoverScheduled: boolean
    notes: string | null
  } | null
}

export type StudioOnboardingManifest = {
  generatedAt: string
  studio: {
    id: string
    name: string
    subdomain: string
    country: string | null
    currency: string | null
    owner: {
      email: string | null
      firstName: string | null
      lastName: string | null
    }
  }
  brandingFoundation: StudioBrandingFoundation
  links: {
    appBaseUrl: string
    bookingUrl: string
    accountUrl: string
    embedUrl: string
    accountEmbedUrl: string
  }
  appRelease: {
    appDisplayName: string
    iosBundleIdentifier: string
    androidPackageName: string
    expoProjectId: string | null
    iconUrl: string | null
    splashImageUrl: string | null
    splashBackgroundColor: string
  }
  migration: {
    mode: "migration"
    sourceSystem: "MINDBODY" | "MOMENCE" | "OTHER" | null
    sourceLabel: string | null
    exportReceived: boolean
    importValidated: boolean
    historicalDataImported: boolean
    cutoverScheduled: boolean
    notes: string | null
  }
}

export function buildStudioOnboardingManifest(args: {
  studio: StudioManifestSource
  appBaseUrl: string
}): StudioOnboardingManifest {
  const { studio, appBaseUrl } = args
  const brandingFoundation = buildStudioBrandingFoundation(studio)
  const normalizedBaseUrl = appBaseUrl.replace(/\/+$/, "")
  const bookingBase = `${normalizedBaseUrl}/${studio.subdomain}`

  return {
    generatedAt: new Date().toISOString(),
    studio: {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      country: studio.country || null,
      currency: studio.stripeCurrency || null,
      owner: {
        email: studio.owner?.email || null,
        firstName: studio.owner?.firstName || null,
        lastName: studio.owner?.lastName || null,
      },
    },
    brandingFoundation,
    links: {
      appBaseUrl: normalizedBaseUrl,
      bookingUrl: bookingBase,
      accountUrl: `${bookingBase}/account`,
      embedUrl: `${bookingBase}/embed`,
      accountEmbedUrl: `${bookingBase}/embed/account`,
    },
    appRelease: {
      appDisplayName: brandingFoundation.app.appDisplayName,
      iosBundleIdentifier: brandingFoundation.app.iosBundleIdentifier,
      androidPackageName: brandingFoundation.app.androidPackageName,
      expoProjectId: brandingFoundation.app.expoProjectId,
      iconUrl: brandingFoundation.app.iconUrl,
      splashImageUrl: brandingFoundation.app.splashImageUrl,
      splashBackgroundColor: brandingFoundation.app.splashBackgroundColor,
    },
    migration: {
      mode: "migration",
      sourceSystem: studio.onboardingConfig?.sourceSystem || null,
      sourceLabel: studio.onboardingConfig?.sourceLabel || null,
      exportReceived: studio.onboardingConfig?.exportReceived ?? false,
      importValidated: studio.onboardingConfig?.importValidated ?? false,
      historicalDataImported: studio.onboardingConfig?.historicalDataImported ?? false,
      cutoverScheduled: studio.onboardingConfig?.cutoverScheduled ?? false,
      notes: studio.onboardingConfig?.notes || null,
    },
  }
}
