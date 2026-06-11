import { PrismaClient } from "@prisma/client"
import { loadEnvConfig } from "@next/env"
import bcrypt from "bcryptjs"

type CheckStatus = "pass" | "fail" | "warn"

type CheckResult = {
  status: CheckStatus
  label: string
  detail?: string
}

loadEnvConfig(process.cwd())

const db = new PrismaClient()
const studioSubdomain = (process.env.APP_STORE_PREFLIGHT_STUDIO_SUBDOMAIN || "current-demo-admin").trim().toLowerCase()
const reviewBaseUrl = (process.env.APP_STORE_PREFLIGHT_BASE_URL || process.env.NEXTAUTH_URL || "").trim()
const mobileJwtSecret = (
  process.env.MOBILE_JWT_SECRET ||
  process.env.JWT_SECRET ||
  process.env.NEXTAUTH_SECRET ||
  ""
).trim()

const results: CheckResult[] = []
const HTTP_TIMEOUT_MS = 10_000

function add(status: CheckStatus, label: string, detail?: string) {
  results.push({ status, label, detail })
}

function isHttpsUrl(value: string | null | undefined) {
  if (!value) return false
  try {
    const url = new URL(value)
    return url.protocol === "https:"
  } catch {
    return false
  }
}

function normalizedReviewBaseUrl() {
  if (!isHttpsUrl(reviewBaseUrl)) return null
  return reviewBaseUrl.replace(/\/+$/, "")
}

async function fetchWithTimeout(url: string) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
  try {
    return await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: "application/json,text/html;q=0.9,*/*;q=0.8",
        "User-Agent": "Current-AppStore-Preflight/1.0",
      },
    })
  } finally {
    clearTimeout(timeout)
  }
}

async function checkReachableUrl(label: string, value: string | null | undefined) {
  const url = String(value || "").trim()
  if (!isHttpsUrl(url)) {
    add("fail", `${label} is reachable`, value ? `Current value is "${value}".` : "Value is missing.")
    return
  }

  try {
    const response = await fetchWithTimeout(url)
    if (response.ok) {
      add("pass", `${label} is reachable`, `${url} returned ${response.status}`)
      return
    }

    add("fail", `${label} is reachable`, `${url} returned ${response.status}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown fetch error"
    add("fail", `${label} is reachable`, `${url} failed: ${message}`)
  }
}

function getNestedString(payload: unknown, path: string[]) {
  let current: unknown = payload
  for (const segment of path) {
    if (!current || typeof current !== "object" || !(segment in current)) {
      return null
    }
    current = (current as Record<string, unknown>)[segment]
  }

  return typeof current === "string" ? current : null
}

async function columnExists(tableName: string, columnName: string) {
  const rows = await db.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
        AND column_name = ${columnName}
    ) AS "exists"
  `

  return rows[0]?.exists === true
}

async function tableExists(tableName: string) {
  const rows = await db.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
    ) AS "exists"
  `

  return rows[0]?.exists === true
}

async function enumExists(enumName: string) {
  const rows = await db.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM pg_type
      WHERE typname = ${enumName}
    ) AS "exists"
  `

  return rows[0]?.exists === true
}

function normalizeEmail(value: string | undefined) {
  return String(value || "")
    .trim()
    .toLowerCase()
}

async function checkPassword(label: string, hash: string | null | undefined, password: string | undefined) {
  if (!hash) {
    add("fail", `${label} has a password hash`, "The mobile login route requires a stored password for review accounts.")
    return
  }

  if (!password) {
    add("warn", `${label} password was provided for preflight`, `Set APP_STORE_REVIEW_${label.toUpperCase()}_PASSWORD to verify login credentials.`)
    return
  }

  if (await bcrypt.compare(password, hash)) {
    add("pass", `${label} password is valid`)
  } else {
    add("fail", `${label} password is valid`, "The supplied preflight password does not match the stored hash.")
  }
}

async function checkReviewAccounts(studio: { id: string }) {
  const ownerEmail = normalizeEmail(process.env.APP_STORE_REVIEW_OWNER_EMAIL)
  const teacherEmail = normalizeEmail(process.env.APP_STORE_REVIEW_TEACHER_EMAIL)
  const clientEmail = normalizeEmail(process.env.APP_STORE_REVIEW_CLIENT_EMAIL)

  if (!ownerEmail) {
    add("fail", "Owner review account email is provided", "Set APP_STORE_REVIEW_OWNER_EMAIL.")
  } else {
    const owner = await db.user.findUnique({
      where: { email: ownerEmail },
      select: {
        role: true,
        password: true,
        ownedStudio: {
          select: { id: true },
        },
      },
    })

    if (!owner) {
      add("fail", "Owner review account exists", `No user found for ${ownerEmail}.`)
    } else if (owner.role !== "OWNER" || owner.ownedStudio?.id !== studio.id) {
      add("fail", "Owner review account belongs to this studio", "The owner email must be an OWNER for the submitted studio.")
    } else {
      add("pass", "Owner review account belongs to this studio", ownerEmail)
      await checkPassword("owner", owner.password, process.env.APP_STORE_REVIEW_OWNER_PASSWORD)
    }
  }

  if (!teacherEmail) {
    add("fail", "Teacher review account email is provided", "Set APP_STORE_REVIEW_TEACHER_EMAIL.")
  } else {
    const teacherUser = await db.user.findUnique({
      where: { email: teacherEmail },
      select: {
        role: true,
        password: true,
        teacher: {
          select: { studioId: true },
        },
      },
    })

    if (!teacherUser) {
      add("fail", "Teacher review account exists", `No user found for ${teacherEmail}.`)
    } else if (teacherUser.role !== "TEACHER" || teacherUser.teacher?.studioId !== studio.id) {
      add("fail", "Teacher review account belongs to this studio", "The teacher email must be a TEACHER for the submitted studio.")
    } else {
      add("pass", "Teacher review account belongs to this studio", teacherEmail)
      await checkPassword("teacher", teacherUser.password, process.env.APP_STORE_REVIEW_TEACHER_PASSWORD)
    }
  }

  if (!clientEmail) {
    add("fail", "Client review account email is provided", "Set APP_STORE_REVIEW_CLIENT_EMAIL.")
  } else {
    const client = await db.client.findFirst({
      where: {
        email: clientEmail,
        studioId: studio.id,
      },
      select: {
        password: true,
      },
    })

    if (!client) {
      add("fail", "Client review account belongs to this studio", `No client found for ${clientEmail} on this studio.`)
    } else {
      add("pass", "Client review account belongs to this studio", clientEmail)
      await checkPassword("client", client.password, process.env.APP_STORE_REVIEW_CLIENT_PASSWORD)
    }
  }
}

async function checkPublicAppConfigEndpoint() {
  const baseUrl = normalizedReviewBaseUrl()
  if (!baseUrl) {
    add("fail", "Public app-config endpoint is reachable", "A public HTTPS review backend URL is required first.")
    return
  }

  const endpoint = `${baseUrl}/api/public/studios/${encodeURIComponent(studioSubdomain)}/app-config`
  try {
    const response = await fetchWithTimeout(endpoint)
    if (!response.ok) {
      add("fail", "Public app-config endpoint is reachable", `${endpoint} returned ${response.status}`)
      return
    }

    const payload = await response.json().catch(() => null)
    if (!payload) {
      add("fail", "Public app-config endpoint returns JSON", `${endpoint} did not return JSON.`)
      return
    }

    add("pass", "Public app-config endpoint is reachable", `${endpoint} returned ${response.status}`)

    const returnedSubdomain = getNestedString(payload, ["studio", "subdomain"])
    if (returnedSubdomain === studioSubdomain) {
      add("pass", "Public app-config studio matches preflight studio", returnedSubdomain)
    } else {
      add(
        "fail",
        "Public app-config studio matches preflight studio",
        `Expected "${studioSubdomain}", got "${returnedSubdomain || "missing"}".`,
      )
    }

    const appDisplayName = getNestedString(payload, ["brandingFoundation", "app", "appDisplayName"])
    if (appDisplayName?.trim()) {
      add("pass", "Public app-config app display name is set", appDisplayName)
    } else {
      add("fail", "Public app-config app display name is set")
    }

    const supportUrl = getNestedString(payload, ["brandingFoundation", "app", "supportUrl"])
    const privacyPolicyUrl = getNestedString(payload, ["brandingFoundation", "app", "privacyPolicyUrl"])
    const termsUrl = getNestedString(payload, ["brandingFoundation", "app", "termsUrl"])
    const accountDeletionUrl = getNestedString(payload, ["links", "accountDeletionUrl"])

    await checkReachableUrl("Public app support URL", supportUrl)
    await checkReachableUrl("Public app privacy policy URL", privacyPolicyUrl)
    await checkReachableUrl("Public app terms URL", termsUrl)
    await checkReachableUrl("Public app account deletion URL", accountDeletionUrl)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown fetch error"
    add("fail", "Public app-config endpoint is reachable", `${endpoint} failed: ${message}`)
  }
}

async function run() {
  if (!process.env.DATABASE_URL) {
    add("fail", "DATABASE_URL is configured", "Set DATABASE_URL for the backend environment being submitted.")
  } else {
    add("pass", "DATABASE_URL is configured")
  }

  if (mobileJwtSecret) {
    add("pass", "Mobile auth JWT secret is configured")
  } else {
    add(
      "fail",
      "Mobile auth JWT secret is configured",
      "Set MOBILE_JWT_SECRET, JWT_SECRET, or NEXTAUTH_SECRET for mobile login token signing.",
    )
  }

  if (!reviewBaseUrl) {
    add("fail", "Review backend base URL is configured", "Set APP_STORE_PREFLIGHT_BASE_URL or NEXTAUTH_URL.")
  } else if (!isHttpsUrl(reviewBaseUrl)) {
    add(
      "fail",
      "Review backend base URL is public HTTPS",
      `Current value is "${reviewBaseUrl}". App Review cannot use localhost or non-HTTPS backend URLs.`,
    )
  } else {
    add("pass", "Review backend base URL is public HTTPS", reviewBaseUrl)
  }

  const requiredColumns: Array<[string, string, string]> = [
    [
      "Studio",
      "locationScopedCreditsEnabled",
      "Required by mobile auth/bootstrap/schedule credit flows. Apply prisma/sql/add_location_scoped_credits.sql to the review database.",
    ],
    [
      "ClientBookingPlan",
      "locationId",
      "Required by location-scoped credit plans. Apply prisma/sql/add_location_scoped_credits.sql to the review database.",
    ],
    [
      "MobilePushDevice",
      "notificationCategories",
      "Required by mobile push category preferences. Apply scripts/sql/2026-02-19-mobile-push-category-preferences.sql to the review database.",
    ],
    ["StudioAppConfig", "supportEmail", "Required to surface support contact details."],
    ["StudioAppConfig", "supportUrl", "Required for App Store support metadata."],
    ["StudioAppConfig", "privacyPolicyUrl", "Required for App Store privacy metadata."],
    ["StudioAppConfig", "termsUrl", "Required for in-app legal handoff."],
  ]

  for (const [tableName, columnName, detail] of requiredColumns) {
    if (await columnExists(tableName, columnName)) {
      add("pass", `${tableName}.${columnName} exists`)
    } else {
      add("fail", `${tableName}.${columnName} exists`, detail)
    }
  }

  const requiredTables: Array<[string, string]> = [
    ["ClientLocationCreditBalance", "Apply prisma/sql/add_location_scoped_credits.sql to the review database."],
    ["ClientCreditLedger", "Apply prisma/sql/add_location_scoped_credits.sql to the review database."],
    ["MobilePushDevice", "Required by production push registration."],
    ["StudioAppConfig", "Required for public legal/support/mobile app metadata."],
  ]

  for (const [tableName, detail] of requiredTables) {
    if (await tableExists(tableName)) {
      add("pass", `${tableName} table exists`)
    } else {
      add("fail", `${tableName} table exists`, detail)
    }
  }

  if (await enumExists("MobilePushCategory")) {
    add("pass", "MobilePushCategory enum exists")
  } else {
    add("fail", "MobilePushCategory enum exists", "Apply scripts/sql/2026-02-19-mobile-push-category-preferences.sql.")
  }

  const studio = await db.studio.findUnique({
    where: { subdomain: studioSubdomain },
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
          expoProjectId: true,
        },
      },
    },
  })

  if (!studio) {
    add("fail", `Studio "${studioSubdomain}" exists`, "Set APP_STORE_PREFLIGHT_STUDIO_SUBDOMAIN to the studio being submitted.")
  } else {
    add("pass", `Studio "${studioSubdomain}" exists`, studio.name)

    const appConfig = studio.appConfig
    if (!appConfig) {
      add("fail", "Studio app config exists", "Create a StudioAppConfig row before App Store review.")
    } else {
      add("pass", "Studio app config exists")

      if (appConfig.appDisplayName?.trim()) {
        add("pass", "App display name is set", appConfig.appDisplayName)
      } else {
        add("warn", "App display name is set", "Falls back to the studio name, but final App Store identity should be explicit.")
      }

      if (appConfig.appStoreSubtitle?.trim()) {
        add("pass", "App Store subtitle is set", appConfig.appStoreSubtitle)
      } else {
        add("warn", "App Store subtitle is set", "A draft subtitle exists in docs/app-store-submission-package-2026-06-04.md.")
      }

      if (appConfig.supportEmail?.trim()) {
        add("pass", "Support email is set", appConfig.supportEmail)
      } else {
        add("fail", "Support email is set", "Apple review/support metadata needs a real contact route.")
      }

      for (const [label, value] of [
        ["Support URL", appConfig.supportUrl],
        ["Privacy Policy URL", appConfig.privacyPolicyUrl],
        ["Terms URL", appConfig.termsUrl],
      ] as const) {
        if (isHttpsUrl(value)) {
          add("pass", `${label} is public HTTPS`, value || undefined)
        } else {
          add("fail", `${label} is public HTTPS`, value ? `Current value is "${value}".` : "Value is missing.")
        }
      }

      if (appConfig.iosBundleIdentifier?.trim()) {
        add("pass", "iOS bundle identifier is set", appConfig.iosBundleIdentifier)
      } else {
        add("warn", "iOS bundle identifier is set", "Native configs may supply a fallback, but App Store Connect needs a final ID.")
      }

      if (appConfig.expoProjectId?.trim()) {
        add("pass", "Expo project ID is set", appConfig.expoProjectId)
      } else {
        add("warn", "Expo project ID is set", "Required before production Expo push notification verification.")
      }
    }

    await checkReviewAccounts(studio)
  }

  await checkPublicAppConfigEndpoint()
}

function printResults() {
  const icon: Record<CheckStatus, string> = {
    pass: "PASS",
    fail: "FAIL",
    warn: "WARN",
  }

  console.log(`App Store backend preflight for studio: ${studioSubdomain}`)
  for (const result of results) {
    const detail = result.detail ? ` - ${result.detail}` : ""
    console.log(`${icon[result.status]} ${result.label}${detail}`)
  }

  const failures = results.filter((result) => result.status === "fail")
  const warnings = results.filter((result) => result.status === "warn")
  console.log(`Summary: ${failures.length} failure(s), ${warnings.length} warning(s), ${results.length} check(s).`)

  if (failures.length > 0) {
    process.exitCode = 1
  }
}

run()
  .catch((error) => {
    console.error("App Store backend preflight failed unexpectedly:", error)
    process.exitCode = 1
  })
  .finally(async () => {
    printResults()
    await db.$disconnect()
  })
