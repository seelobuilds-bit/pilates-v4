import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import bcrypt from "bcryptjs"
import { PrismaClient } from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"

type StudioKey = "reformed" | "riverflow"
type StoredCredentials = {
  schemaVersion: 1
  clients: Partial<Record<StudioKey, {
    studioSubdomain: StudioKey
    email: string
    password: string
    updatedAt: string
  }>>
}

loadLocalEnv()

const db = new PrismaClient()
const apply = process.argv.includes("--apply")
const rotate = process.argv.includes("--rotate")
const studioIndex = process.argv.indexOf("--studio")
const studioArgument = studioIndex >= 0 ? process.argv[studioIndex + 1] : undefined

if (studioArgument !== "reformed" && studioArgument !== "riverflow") {
  throw new Error("Pass an exact release target with --studio reformed|riverflow")
}
const studioKey: StudioKey = studioArgument
if (rotate && !apply) {
  throw new Error("--rotate requires --apply")
}

const repoRoot = process.cwd()
const catalog = JSON.parse(fs.readFileSync(path.join(repoRoot, "ios-swift", "release-catalog.json"), "utf8"))
const release = catalog.releases?.[studioKey]
if (!release || release.studioSubdomain !== studioKey) {
  throw new Error(`Release catalog does not contain the exact ${studioKey} production identity`)
}

const credentialsPath = path.resolve(
  process.env.APP_STORE_REVIEW_CREDENTIALS_PATH ||
    path.join(repoRoot, "ios-swift", "Signing", "review-clients.json"),
)
const reviewBaseUrl = String(process.env.APP_STORE_REVIEW_BASE_URL || release.baseURL).replace(/\/+$/, "")
const email = `apple-review+${studioKey}@thecurrent.app`

function readCredentials(): StoredCredentials {
  if (!fs.existsSync(credentialsPath)) return { schemaVersion: 1, clients: {} }
  const parsed = JSON.parse(fs.readFileSync(credentialsPath, "utf8"))
  if (parsed?.schemaVersion !== 1 || !parsed?.clients || typeof parsed.clients !== "object") {
    throw new Error(`Unsupported review credential file at ${credentialsPath}`)
  }
  return parsed
}

function generatePassword() {
  return `${crypto.randomBytes(24).toString("base64url")}!9aA`
}

async function verifyLogin(password: string) {
  const response = await fetch(`${reviewBaseUrl}/api/mobile/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email, password, studioSubdomain: studioKey }),
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(`Production mobile login verification returned ${response.status}`)
  }
  if (payload?.user?.role !== "CLIENT" || payload?.user?.studio?.subdomain !== studioKey || !payload?.token) {
    throw new Error("Production mobile login returned the wrong role, studio, or token shape")
  }
  console.log(`PASS production mobile login: ${studioKey} CLIENT`)
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for the production environment")
  }
  if (!reviewBaseUrl.startsWith("https://")) {
    throw new Error("APP_STORE_REVIEW_BASE_URL must be public HTTPS")
  }

  const studio = await db.studio.findUnique({
    where: { subdomain: studioKey },
    select: {
      id: true,
      name: true,
      subdomain: true,
      clients: {
        where: { email },
        select: { id: true, isActive: true, password: true },
        take: 1,
      },
    },
  })
  if (!studio || studio.subdomain !== release.studioSubdomain) {
    throw new Error(`Production studio ${studioKey} does not match the release catalog`)
  }

  const existing = studio.clients[0]
  const stored = readCredentials()
  const storedClient = stored.clients[studioKey]

  console.log(`Apple review client preparation for ${studio.name} (${studioKey})`)
  console.log(`Email: ${email}`)
  console.log(`Mode: ${apply ? "apply" : "dry-run"}`)
  console.log(`Existing client: ${existing ? "yes" : "no"}`)
  console.log(`Stored credential: ${storedClient ? "yes" : "no"}`)

  if (!apply) {
    console.log("Dry run only. Re-run with --apply to create or refresh this dedicated review client.")
    return
  }

  if (existing && !storedClient && !rotate) {
    throw new Error("The review client exists but its local credential is unavailable; re-run with --rotate deliberately")
  }
  const password = rotate || !storedClient ? generatePassword() : storedClient.password
  const passwordHash = await bcrypt.hash(password, 12)

  await db.client.upsert({
    where: { email_studioId: { email, studioId: studio.id } },
    create: {
      email,
      password: passwordHash,
      firstName: "Apple",
      lastName: "Review",
      isActive: true,
      isGuest: false,
      marketingEmailOptIn: false,
      marketingSmsOptIn: false,
      staffNotes: "Dedicated App Store review client. No customer payment method or marketing consent.",
      studioId: studio.id,
    },
    update: {
      password: passwordHash,
      firstName: "Apple",
      lastName: "Review",
      isActive: true,
      isGuest: false,
      marketingEmailOptIn: false,
      marketingSmsOptIn: false,
      staffNotes: "Dedicated App Store review client. No customer payment method or marketing consent.",
      resetToken: null,
      resetTokenExpiry: null,
    },
  })

  stored.clients[studioKey] = {
    studioSubdomain: studioKey,
    email,
    password,
    updatedAt: new Date().toISOString(),
  }
  fs.mkdirSync(path.dirname(credentialsPath), { recursive: true })
  fs.writeFileSync(credentialsPath, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 })
  fs.chmodSync(credentialsPath, 0o600)
  console.log(`WROTE protected local review credentials (owner-only permissions): ${credentialsPath}`)

  await verifyLogin(password)
}

main()
  .catch((error) => {
    console.error("Failed to prepare App Store review client:", error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
