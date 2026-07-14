import { buildStudioBrandingFoundation, type StudioBrandingFoundation } from "./studio-branding-foundation"
import { applyGlobalFeatureVisibility } from "./studio-feature-visibility"
import { resolveProviderDefaultCurrency } from "./provider-default-currency"

export type StudioAppBootstrapStudio = {
  id: string
  name: string
  subdomain: string
  country: string | null
  currency: string | null
  primaryColor?: string | null
}

export type StudioAppBootstrapFeatures = {
  invoicesEnabled: boolean
  employeesEnabled: boolean
  timeOffEnabled: boolean
  teacherInboxEnabled: boolean
  inboxEnabled: boolean
  teacherReportsEnabled: boolean
  classFlowsEnabled: boolean
  reportsEnabled: boolean
  marketingEnabled: boolean
  communityEnabled: boolean
  vaultEnabled: boolean
  storeEnabled: boolean
  leaderboardsEnabled: boolean
  socialEnabled: boolean
  formsEnabled: boolean
}

export type StudioAppBootstrapLinks = {
  bookingUrl: string
  accountUrl: string
  accountDeletionUrl: string
  embedUrl: string
}

export type StudioAppBootstrapPayload = {
  studio: StudioAppBootstrapStudio
  brandingFoundation: StudioBrandingFoundation
  features: StudioAppBootstrapFeatures
  links: StudioAppBootstrapLinks
}

type StudioAppBootstrapSource = {
  id: string
  name: string
  subdomain: string
  country?: string | null
  primaryColor: string | null
  logoUrl: string | null
  logoScale: number | null
  stripeCurrency: string | null
  paymentProvider?: string | null
  paymentAccounts?: Array<{
    currency: string
    locationId: string | null
    isDefault: boolean
    status: string
    chargesEnabled: boolean
    payoutsEnabled: boolean
    onboardingComplete: boolean
    disabledAt: Date | null
  }>
  invoicesEnabled?: boolean | null
  employeesEnabled?: boolean | null
  timeOffEnabled?: boolean | null
  teacherInboxEnabled?: boolean | null
  teacherReportsEnabled?: boolean | null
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
    featureVisibilityConfig?: unknown
  } | null
  globalFeatureVisibilityConfig?: unknown
  demoFeatureVisibilityConfig?: unknown
  isDemoStudio?: boolean
  vaultCourses?: Array<{ id: string }> | null
  merchStore?: { id: string } | null
}

export function buildStudioAppBootstrap(args: {
  studio: StudioAppBootstrapSource
  appBaseUrl: string
}): StudioAppBootstrapPayload {
  const { studio, appBaseUrl } = args
  const featureVisibility = applyGlobalFeatureVisibility(
    studio.appConfig?.featureVisibilityConfig,
    studio.globalFeatureVisibilityConfig,
    {
      demoValue: studio.demoFeatureVisibilityConfig,
      isDemoStudio: studio.isDemoStudio,
    }
  )
  const normalizedBaseUrl = appBaseUrl.trim().replace(/\/+$/, "")
  const bookingBase = `${normalizedBaseUrl}/${studio.subdomain}`
  const currency = resolveProviderDefaultCurrency(studio)

  return {
    studio: {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      country: studio.country || null,
      currency: currency || null,
      primaryColor: studio.primaryColor,
    },
    brandingFoundation: buildStudioBrandingFoundation(studio),
    features: {
      invoicesEnabled: studio.invoicesEnabled ?? true,
      employeesEnabled: studio.employeesEnabled ?? false,
      timeOffEnabled: studio.timeOffEnabled ?? true,
      inboxEnabled: featureVisibility.inboxEnabled,
      teacherInboxEnabled: (studio.teacherInboxEnabled ?? true) && featureVisibility.inboxEnabled,
      teacherReportsEnabled: (studio.teacherReportsEnabled ?? true) && featureVisibility.reportsEnabled,
      classFlowsEnabled: featureVisibility.classFlowsEnabled,
      reportsEnabled: featureVisibility.reportsEnabled,
      marketingEnabled: featureVisibility.marketingEnabled,
      communityEnabled: featureVisibility.communityEnabled,
      vaultEnabled: featureVisibility.vaultEnabled && Boolean(studio.vaultCourses?.length),
      storeEnabled: featureVisibility.storeEnabled && Boolean(studio.merchStore),
      leaderboardsEnabled: featureVisibility.leaderboardsEnabled,
      socialEnabled: featureVisibility.socialEnabled,
      formsEnabled: featureVisibility.formsEnabled,
    },
    links: {
      bookingUrl: bookingBase,
      accountUrl: `${bookingBase}/account`,
      accountDeletionUrl: `${bookingBase}/account?source=mobile&intent=deletion-request`,
      embedUrl: `${bookingBase}/embed`,
    },
  }
}
