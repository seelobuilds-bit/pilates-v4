import { appendFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const stagingKeys = {
  DATABASE_URL: "SUPABASE_STAGING_DATABASE_URL",
  DIRECT_URL: "SUPABASE_STAGING_DIRECT_URL",
  SUPABASE_URL: "SUPABASE_STAGING_URL",
  SUPABASE_SERVICE_ROLE_KEY: "SUPABASE_STAGING_SERVICE_ROLE_KEY",
}

// This is the existing Current staging project, verified against the owner's
// local staging connections. A credential's name alone does not establish scope.
export const STAGING_PROJECT_REF = "qedkwzakvnbwqpcnxtah"

function stagingDatabase(value) {
  try {
    const url = new URL(value)
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.password) return false
    if (url.hostname === `db.${STAGING_PROJECT_REF}.supabase.co`) {
      return decodeURIComponent(url.username) === "postgres"
    }
    return /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) &&
      decodeURIComponent(url.username) === `postgres.${STAGING_PROJECT_REF}`
  } catch { return false }
}

function stagingService(value, token, allowDisabledStorage) {
  try {
    const url = new URL(value)
    if (url.origin !== `https://${STAGING_PROJECT_REF}.supabase.co` ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) return false
    if (allowDisabledStorage && token === "") return true
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"))
    // This checks scope before any network use; Supabase verifies the signature.
    return url.origin === `https://${STAGING_PROJECT_REF}.supabase.co` &&
      !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash &&
      payload.ref === STAGING_PROJECT_REF && payload.role === "service_role"
  } catch { return false }
}

export function buildStagingEnvironment(env, { allowDisabledStorage = false } = {}) {
  const lines = []
  for (const [output, input] of Object.entries(stagingKeys)) {
    const value = env[input]
    const disabledStorage = allowDisabledStorage && output === "SUPABASE_SERVICE_ROLE_KEY" && value === ""
    if (typeof value !== "string" || (!value.trim() && !disabledStorage) || /[\r\n\0]/.test(value)) {
      throw new Error(`Missing or invalid staging-only credential: ${input}`)
    }
    lines.push(`${output}=${value}`)
  }
  const invalid = []
  if (!stagingDatabase(env.SUPABASE_STAGING_DATABASE_URL)) invalid.push("SUPABASE_STAGING_DATABASE_URL")
  if (!stagingDatabase(env.SUPABASE_STAGING_DIRECT_URL)) invalid.push("SUPABASE_STAGING_DIRECT_URL")
  if (!stagingService(env.SUPABASE_STAGING_URL, env.SUPABASE_STAGING_SERVICE_ROLE_KEY, allowDisabledStorage)) {
    invalid.push("SUPABASE_STAGING_URL/SUPABASE_STAGING_SERVICE_ROLE_KEY")
  }
  if (invalid.length) throw new Error(`Invalid Current staging scope: ${invalid.join(", ")}`)
  return `${lines.join("\n")}\nSUPABASE_STORAGE_BUCKET=uploads\nCURRENT_QA_READ_ONLY=true\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    // Validate every value before any output. Never fall back to generic secrets.
    const output = buildStagingEnvironment(process.env, { allowDisabledStorage: true })
    if (!process.env.GITHUB_ENV) throw new Error("GITHUB_ENV is required")
    appendFileSync(process.env.GITHUB_ENV, output, { encoding: "utf8", mode: 0o600 })
    console.log("Staging-only CI environment selected")
  } catch (error) {
    // Avoid logging filesystem errors or credential values.
    const message = error instanceof Error && /^(Missing or invalid staging-only credential: |GITHUB_ENV is required$|Invalid Current staging scope: )/.test(error.message)
      ? error.message
      : "Could not write staging CI environment"
    console.error(`::error::${message}`)
    process.exitCode = 1
  }
}
