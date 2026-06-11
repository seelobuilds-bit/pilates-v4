import { PrismaClient } from "@prisma/client"
import { loadEnvConfig } from "@next/env"

loadEnvConfig(process.cwd())

const db = new PrismaClient()
const apply = process.argv.includes("--apply")

function normalizeSubdomain(value: string | undefined) {
  return String(value || "current-demo-admin")
    .trim()
    .toLowerCase()
}

function normalizeBaseUrl(value: string | undefined) {
  return String(value || "https://www.thecurrent.app")
    .trim()
    .replace(/\/+$/, "")
}

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

function appStoreBaseUrl() {
  const explicit =
    process.env.APP_STORE_CONFIG_BASE_URL ||
    process.env.APP_STORE_PREFLIGHT_BASE_URL ||
    ""
  const fallback = process.env.NEXTAUTH_URL || ""
  if (explicit.trim()) return normalizeBaseUrl(explicit)
  if (fallback.trim() && isHttpsUrl(fallback.trim())) return normalizeBaseUrl(fallback)
  return "https://www.thecurrent.app"
}

function packageSegment(value: string) {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")

  return /^[a-z]/.test(normalized) ? normalized : `studio${normalized || "app"}`
}

async function main() {
  const subdomain = normalizeSubdomain(process.env.APP_STORE_CONFIG_STUDIO_SUBDOMAIN)
  const baseUrl = appStoreBaseUrl()

  if (!isHttpsUrl(baseUrl)) {
    throw new Error(`APP_STORE_CONFIG_BASE_URL must be a public HTTPS URL. Current value: ${baseUrl}`)
  }

  const studio = await db.studio.findUnique({
    where: { subdomain },
    select: {
      id: true,
      name: true,
      subdomain: true,
      appConfig: {
        select: {
          appDisplayName: true,
          appStoreSubtitle: true,
          supportEmail: true,
          supportUrl: true,
          privacyPolicyUrl: true,
          termsUrl: true,
          iosBundleIdentifier: true,
          androidPackageName: true,
          expoProjectId: true,
        },
      },
    },
  })

  if (!studio) {
    throw new Error(`Studio not found for subdomain "${subdomain}"`)
  }

  const nextConfig = {
    appDisplayName: process.env.APP_STORE_CONFIG_APP_DISPLAY_NAME?.trim() || studio.name,
    appStoreSubtitle: process.env.APP_STORE_CONFIG_SUBTITLE?.trim() || "Studio bookings and insights",
    supportEmail: process.env.APP_STORE_CONFIG_SUPPORT_EMAIL?.trim() || "support@thecurrent.app",
    supportUrl: process.env.APP_STORE_CONFIG_SUPPORT_URL?.trim() || `${baseUrl}/support`,
    privacyPolicyUrl: process.env.APP_STORE_CONFIG_PRIVACY_POLICY_URL?.trim() || `${baseUrl}/privacy-policy`,
    termsUrl: process.env.APP_STORE_CONFIG_TERMS_URL?.trim() || `${baseUrl}/terms-of-service`,
    iosBundleIdentifier:
      process.env.APP_STORE_CONFIG_IOS_BUNDLE_IDENTIFIER?.trim() ||
      `app.current.studio.${packageSegment(studio.subdomain)}`,
    androidPackageName:
      process.env.APP_STORE_CONFIG_ANDROID_PACKAGE_NAME?.trim() ||
      `app.current.studio.${packageSegment(studio.subdomain)}`,
    expoProjectId: process.env.APP_STORE_CONFIG_EXPO_PROJECT_ID?.trim() || studio.appConfig?.expoProjectId || null,
  }

  for (const [label, url] of [
    ["supportUrl", nextConfig.supportUrl],
    ["privacyPolicyUrl", nextConfig.privacyPolicyUrl],
    ["termsUrl", nextConfig.termsUrl],
  ] as const) {
    if (!isHttpsUrl(url)) {
      throw new Error(`${label} must be a public HTTPS URL. Current value: ${url}`)
    }
  }

  console.log(`App Store StudioAppConfig preparation for ${studio.name} (${studio.subdomain})`)
  console.log(`Mode: ${apply ? "apply" : "dry-run"}`)
  console.log("Existing config:")
  console.log(JSON.stringify(studio.appConfig || null, null, 2))
  console.log("Next config:")
  console.log(JSON.stringify(nextConfig, null, 2))

  if (!apply) {
    console.log("Dry run only. Re-run with --apply to upsert this StudioAppConfig.")
    return
  }

  await db.studioAppConfig.upsert({
    where: { studioId: studio.id },
    create: {
      studioId: studio.id,
      ...nextConfig,
    },
    update: nextConfig,
  })

  console.log("StudioAppConfig upserted.")
}

main()
  .catch((error) => {
    console.error("Failed to prepare App Store studio config:", error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
