import { appendFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const stagingKeys = {
  DATABASE_URL: "SUPABASE_STAGING_DATABASE_URL",
  DIRECT_URL: "SUPABASE_STAGING_DIRECT_URL",
  SUPABASE_URL: "SUPABASE_STAGING_URL",
  SUPABASE_SERVICE_ROLE_KEY: "SUPABASE_STAGING_SERVICE_ROLE_KEY",
}

// Names alone cannot prove target isolation. Operators must verify that these
// credentials belong only to the commissioned staging project, never production.
export function buildStagingEnvironment(env) {
  const lines = []
  for (const [output, input] of Object.entries(stagingKeys)) {
    const value = env[input]
    if (typeof value !== "string" || !value.trim() || /[\r\n\0]/.test(value)) {
      throw new Error(`Missing or invalid staging-only credential: ${input}`)
    }
    lines.push(`${output}=${value}`)
  }
  return `${lines.join("\n")}\nSUPABASE_STORAGE_BUCKET=uploads\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    // Validate every value before any output. Never fall back to generic secrets.
    const output = buildStagingEnvironment(process.env)
    if (!process.env.GITHUB_ENV) throw new Error("GITHUB_ENV is required")
    appendFileSync(process.env.GITHUB_ENV, output, { encoding: "utf8", mode: 0o600 })
    console.log("Staging-only CI environment selected")
  } catch (error) {
    // Avoid logging filesystem errors or credential values.
    const message = error instanceof Error && /^(Missing or invalid staging-only credential: |GITHUB_ENV is required$)/.test(error.message)
      ? error.message
      : "Could not write staging CI environment"
    console.error(`::error::${message}`)
    process.exitCode = 1
  }
}
