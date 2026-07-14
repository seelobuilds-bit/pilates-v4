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
  paymentProvider?: "STRIPE" | "RYFT" | null
  multiStripeAccountsAllowed?: boolean | null
  multiStripeAccountsEnabled?: boolean | null
  locationScopedCreditsEnabled?: boolean | null
  paymentAccounts?: Array<{
    id: string
    provider: "STRIPE" | "RYFT"
    providerAccountId: string
    label: string
    currency: string
    country: string | null
    businessName: string | null
    isDefault: boolean
    status: string
    chargesEnabled: boolean
    payoutsEnabled: boolean
    detailsSubmitted: boolean
    onboardingComplete: boolean
    disabledAt: Date | string | null
    locationId: string | null
    location?: {
      id: string
      name: string
    } | null
  }>
  stripeAccounts?: Array<{
    id: string
    label: string
    stripeAccountId: string
    currency: string
    country: string | null
    businessName: string | null
    isDefault: boolean
    status: string
    chargesEnabled: boolean
    payoutsEnabled: boolean
    detailsSubmitted: boolean
    onboardingComplete: boolean
    locationId: string | null
    location?: {
      id: string
      name: string
    } | null
  }>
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
    paymentProvider: "STRIPE" | "RYFT"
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
  payments: {
    provider: "STRIPE" | "RYFT"
    multiAccountRoutingEnabled: boolean
    multiStripeAccountsAllowed: boolean
    multiStripeAccountsEnabled: boolean
    locationScopedCreditsEnabled: boolean
    ready: boolean
    defaultCurrency: string | null
    accounts: Array<{
      id: string
      provider: "STRIPE" | "RYFT"
      label: string
      locationId: string | null
      locationName: string | null
      currency: string
      isDefault: boolean
      status: string
      ready: boolean
      chargesEnabled: boolean
      payoutsEnabled: boolean
      detailsSubmitted: boolean
      onboardingComplete: boolean
      providerAccountIdLast4: string
      accountIdLast4: string
    }>
  }
  appPackageRequirements: {
    ready: boolean
    validationErrors: Array<{
      key: string
      label: string
      message: string
    }>
    required: Array<{
      key: string
      label: string
      value: string | null
      ready: boolean
      description: string
    }>
    recommended: Array<{
      key: string
      label: string
      value: string | null
      ready: boolean
      description: string
    }>
    commands: {
      exportManifest: string
      prepareAppsDryRun: string
      prepareApps: string
    }
    artifacts: Array<{
      key: string
      label: string
      path: string
      status: "planned"
      required: boolean
      generatedBy: string
      description: string
    }>
    releaseChecklistLinks: Array<{
      key: string
      label: string
      path: string
      description: string
    }>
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

function isReadyRyftManifestAccount(account: NonNullable<StudioManifestSource["paymentAccounts"]>[number]) {
  return (
    account.provider === "RYFT" &&
    account.disabledAt === null &&
    account.status === "ACTIVE" &&
    account.chargesEnabled &&
    account.payoutsEnabled &&
    account.detailsSubmitted &&
    account.onboardingComplete &&
    /^ac_/i.test(account.providerAccountId)
  )
}

export function buildStudioOnboardingManifest(args: {
  studio: StudioManifestSource
  appBaseUrl: string
}): StudioOnboardingManifest {
  const { studio, appBaseUrl } = args
  const brandingFoundation = buildStudioBrandingFoundation(studio)
  const normalizedBaseUrl = appBaseUrl.replace(/\/+$/, "")
  const bookingBase = `${normalizedBaseUrl}/${studio.subdomain}`
  const requiredPackageItems = [
    {
      key: "appDisplayName",
      label: "App display name",
      value: brandingFoundation.app.appDisplayName,
      description: "Name shown on the mobile app and release checklist.",
    },
    {
      key: "iosBundleIdentifier",
      label: "iOS bundle identifier",
      value: brandingFoundation.app.iosBundleIdentifier,
      description: "Unique private app identity for Apple Business Manager distribution.",
    },
    {
      key: "androidPackageName",
      label: "Android package name",
      value: brandingFoundation.app.androidPackageName,
      description: "Unique private app identity for Managed Google Play distribution.",
    },
    {
      key: "apiBaseUrl",
      label: "API base URL",
      value: normalizedBaseUrl,
      description: "Backend base URL injected into the studio mobile variant.",
    },
    {
      key: "primaryColor",
      label: "Primary brand color",
      value: brandingFoundation.branding.primaryColor,
      description: "Hex brand color used for generated mobile env and native theme config.",
    },
  ].map((item) => ({
    ...item,
    ready: Boolean(item.value),
  }))
  const recommendedPackageItems = [
    {
      key: "iconUrl",
      label: "App icon asset",
      value: brandingFoundation.app.iconUrl,
      description: "Source asset used by the app asset materialization script.",
    },
    {
      key: "splashImageUrl",
      label: "Splash image asset",
      value: brandingFoundation.app.splashImageUrl,
      description: "Source splash/launch asset used by the app asset materialization script.",
    },
    {
      key: "supportEmail",
      label: "Support email",
      value: brandingFoundation.app.supportEmail,
      description: "Support contact needed for release metadata and client help paths.",
    },
    {
      key: "privacyPolicyUrl",
      label: "Privacy policy URL",
      value: brandingFoundation.app.privacyPolicyUrl,
      description: "Required by store/private distribution metadata before submission.",
    },
    {
      key: "termsUrl",
      label: "Terms URL",
      value: brandingFoundation.app.termsUrl,
      description: "Required by release checklist and legal metadata review.",
    },
    {
      key: "expoProjectId",
      label: "Expo project ID",
      value: brandingFoundation.app.expoProjectId,
      description: "Needed when wiring EAS Update/project-specific runtime behavior.",
    },
  ].map((item) => ({
    ...item,
    ready: Boolean(item.value),
  }))
  const manifestPath = `releases/${studio.subdomain}/studio-onboarding-manifest.json`
  const prepareAppsCommand = `pnpm onboarding:apps -- --manifest ${manifestPath}`
  const appPackageArtifacts = [
    {
      key: "manifest",
      label: "Canonical onboarding manifest",
      path: manifestPath,
      status: "planned" as const,
      required: true,
      generatedBy: "pnpm onboarding:manifest",
      description: "The shared studio package manifest consumed by React Native and Swift prep scripts.",
    },
    {
      key: "expoEnv",
      label: "Expo env variant",
      path: `.env.studio.${studio.subdomain}`,
      status: "planned" as const,
      required: true,
      generatedBy: "pnpm onboarding:apps",
      description: "Studio-scoped React Native environment values for private app builds.",
    },
    {
      key: "reactReleaseChecklist",
      label: "React Native release checklist",
      path: `releases/${studio.subdomain}/release-checklist.md`,
      status: "planned" as const,
      required: true,
      generatedBy: "pnpm onboarding:apps",
      description: "Operator checklist for mobile variant metadata, QA, and distribution readiness.",
    },
    {
      key: "swiftRuntimePlist",
      label: "Swift runtime plist",
      path: `ios-swift/releases/${studio.subdomain}/StudioNativeConfig.plist`,
      status: "planned" as const,
      required: true,
      generatedBy: "pnpm onboarding:apps",
      description: "Native iOS runtime configuration with base URL, studio slug, and app display name.",
    },
    {
      key: "swiftBuildConfig",
      label: "Swift build xcconfig",
      path: `ios-swift/releases/${studio.subdomain}/StudioNativeBuild.xcconfig`,
      status: "planned" as const,
      required: true,
      generatedBy: "pnpm onboarding:apps",
      description: "Native iOS bundle identifier and display-name build settings.",
    },
    {
      key: "mobileReleaseBrief",
      label: "Unified mobile release brief",
      path: `releases/${studio.subdomain}/mobile-release-brief.md`,
      status: "planned" as const,
      required: true,
      generatedBy: "pnpm onboarding:apps",
      description: "Human-readable release package summary for Current staff and studio stakeholders.",
    },
    {
      key: "assetManifest",
      label: "App asset manifest",
      path: `releases/${studio.subdomain}/app-assets/app-assets-manifest.json`,
      status: "planned" as const,
      required: false,
      generatedBy: "pnpm onboarding:apps",
      description: "Downloaded icon and splash source asset locations when source URLs are configured.",
    },
    {
      key: "prepSummary",
      label: "App prep summary",
      path: `releases/${studio.subdomain}/app-package-prep-summary.json`,
      status: "planned" as const,
      required: true,
      generatedBy: "pnpm onboarding:apps",
      description: "Machine-readable summary of generated artifacts and remaining validation issues.",
    },
  ]
  const appPackageValidationErrors = requiredPackageItems
    .filter((item) => !item.ready)
    .map((item) => ({
      key: item.key,
      label: item.label,
      message: `${item.label} is required before app package prep can be treated as ready.`,
    }))
  const releaseChecklistLinks = [
    {
      key: "generatedChecklist",
      label: "Generated release checklist",
      path: `releases/${studio.subdomain}/release-checklist.md`,
      description: "Studio-specific checklist produced by the app prep runner.",
    },
    {
      key: "releaseBrief",
      label: "Mobile release brief",
      path: `releases/${studio.subdomain}/mobile-release-brief.md`,
      description: "Generated package summary including branding, links, payment readiness, and next ops steps.",
    },
    {
      key: "privateAppsGuide",
      label: "Private apps guide",
      path: "docs/mobile-private-apps.md",
      description: "Internal process for preparing private iOS and Android app packages.",
    },
    {
      key: "releaseRunbook",
      label: "Private release runbook",
      path: "docs/mobile-private-release-runbook.md",
      description: "Operational runbook for app build, QA, and release handoff.",
    },
    {
      key: "complianceChecklist",
      label: "Mobile compliance checklist",
      path: "docs/mobile-compliance-checklist.md",
      description: "Compliance checklist for support, privacy, terms, account deletion, and review notes.",
    },
  ]
  const paymentProvider = studio.paymentProvider === "RYFT" ? "RYFT" : "STRIPE"
  const legacyStripeAccountsAllowed = studio.multiStripeAccountsAllowed === true
  const legacyStripeAccountsEnabled =
    legacyStripeAccountsAllowed && studio.multiStripeAccountsEnabled === true
  const providerPaymentAccounts =
    paymentProvider === "RYFT"
      ? (studio.paymentAccounts || [])
          .filter((account) => account.provider === "RYFT")
          .map((account) => {
            const accountIdLast4 = account.providerAccountId.slice(-4)
            return {
              id: account.id,
              provider: "RYFT" as const,
              label: account.label,
              locationId: account.locationId,
              locationName: account.location?.name || null,
              currency: account.currency,
              isDefault: account.isDefault,
              status: account.status,
              ready: isReadyRyftManifestAccount(account),
              chargesEnabled: account.chargesEnabled,
              payoutsEnabled: account.payoutsEnabled,
              detailsSubmitted: account.detailsSubmitted,
              onboardingComplete: account.onboardingComplete,
              providerAccountIdLast4: accountIdLast4,
              // Compatibility alias for older app-package consumers.
              accountIdLast4,
            }
          })
      : (studio.stripeAccounts || []).map((account) => {
          const accountIdLast4 = account.stripeAccountId.slice(-4)
          return {
            id: account.id,
            provider: "STRIPE" as const,
            label: account.label,
            locationId: account.locationId,
            locationName: account.location?.name || null,
            currency: account.currency,
            isDefault: account.isDefault,
            status: account.status,
            ready: account.status !== "DISABLED" && account.chargesEnabled,
            chargesEnabled: account.chargesEnabled,
            payoutsEnabled: account.payoutsEnabled,
            detailsSubmitted: account.detailsSubmitted,
            onboardingComplete: account.onboardingComplete,
            providerAccountIdLast4: accountIdLast4,
            accountIdLast4,
          }
        })
  const enabledRyftAccounts = (studio.paymentAccounts || []).filter(
    (account) => account.provider === "RYFT" && account.disabledAt === null
  )
  const configuredRyftDefaults = enabledRyftAccounts.filter((account) => account.isDefault)
  const configuredRyftDefault =
    configuredRyftDefaults.length === 1 && configuredRyftDefaults[0].locationId === null
      ? configuredRyftDefaults[0]
      : null
  const ryftLocationRouteCounts = new Map<string, number>()
  for (const account of enabledRyftAccounts) {
    if (!account.locationId) continue
    ryftLocationRouteCounts.set(
      account.locationId,
      (ryftLocationRouteCounts.get(account.locationId) || 0) + 1
    )
  }
  const defaultCurrency =
    paymentProvider === "RYFT"
      ? configuredRyftDefault?.currency || null
      : studio.stripeCurrency || null
  const paymentsReady =
    paymentProvider === "RYFT"
      ? Boolean(
          configuredRyftDefault &&
            isReadyRyftManifestAccount(configuredRyftDefault) &&
            enabledRyftAccounts
              .filter((account) => account.locationId !== null)
              .every(isReadyRyftManifestAccount) &&
            [...ryftLocationRouteCounts.values()].every((count) => count === 1)
        )
      : providerPaymentAccounts.some((account) => account.isDefault && account.chargesEnabled)

  return {
    generatedAt: new Date().toISOString(),
    studio: {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      country: studio.country || null,
      currency: defaultCurrency,
      paymentProvider,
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
    payments: {
      provider: paymentProvider,
      multiAccountRoutingEnabled:
        paymentProvider === "RYFT"
          ? enabledRyftAccounts.length > 1
          : legacyStripeAccountsEnabled,
      // Compatibility fields retained for older release tooling. They describe
      // legacy Stripe access only and are not used to decide Ryft readiness.
      multiStripeAccountsAllowed: legacyStripeAccountsAllowed,
      multiStripeAccountsEnabled: legacyStripeAccountsEnabled,
      locationScopedCreditsEnabled: studio.locationScopedCreditsEnabled === true,
      ready: paymentsReady,
      defaultCurrency,
      accounts: providerPaymentAccounts,
    },
    appPackageRequirements: {
      ready: requiredPackageItems.every((item) => item.ready),
      validationErrors: appPackageValidationErrors,
      required: requiredPackageItems,
      recommended: recommendedPackageItems,
      commands: {
        exportManifest: `pnpm onboarding:manifest -- --studioId ${studio.id}`,
        prepareAppsDryRun: `${prepareAppsCommand} --dry-run`,
        prepareApps: prepareAppsCommand,
      },
      artifacts: appPackageArtifacts,
      releaseChecklistLinks,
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
