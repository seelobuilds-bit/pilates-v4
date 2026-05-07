#!/usr/bin/env node

import fs from "node:fs"
import path from "node:path"

function getArg(name) {
  const token = `--${name}`
  const idx = process.argv.indexOf(token)
  if (idx === -1) return ""
  const next = process.argv[idx + 1]
  if (!next || next.startsWith("--")) return ""
  return next
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`)
}

function sanitize(input) {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}

function nativeIdentifierSegment(input) {
  const compact = sanitize(input).replace(/-/g, "")
  return /^[a-z]/.test(compact) ? compact : `studio${compact}`
}

function isHexColor(value) {
  return /^#[0-9a-f]{6}$/i.test(value)
}

function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

function ensureNonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0
}

function isIosBundleIdentifier(value) {
  return /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z][A-Za-z0-9-]*)+$/.test(value)
}

function isAndroidPackageName(value) {
  return /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(value)
}

function loadManifest(manifestPath) {
  if (!manifestPath) return null
  const resolvedPath = path.resolve(process.cwd(), manifestPath)
  const raw = fs.readFileSync(resolvedPath, "utf8")
  return JSON.parse(raw)
}

function buildChecklistContent({ studioName, slug, iosBundle, androidPackage, apiBaseUrl, manifest }) {
  const migration = manifest?.migration || null
  const appRelease = manifest?.appRelease || null

  return `# ${studioName} Mobile Release Checklist

## Studio Variant

- Studio name: ${studioName}
- Studio slug: ${slug}
- iOS bundle identifier: ${iosBundle}
- Android package: ${androidPackage}
- API base URL: ${apiBaseUrl}
${appRelease?.expoProjectId ? `- Expo Project ID: ${appRelease.expoProjectId}` : "- Expo Project ID: <OPTIONAL>"}
${appRelease?.iconUrl ? `- App icon URL: ${appRelease.iconUrl}` : "- App icon URL: <OPTIONAL>"}
${appRelease?.splashImageUrl ? `- Splash image URL: ${appRelease.splashImageUrl}` : "- Splash image URL: <OPTIONAL>"}
${appRelease?.splashBackgroundColor ? `- Splash background color: ${appRelease.splashBackgroundColor}` : "- Splash background color: <OPTIONAL>"}

## Migration

- Onboarding mode: ${migration?.mode || "migration"}
- Source system: ${migration?.sourceSystem || "<SET_PROVIDER>"}
- Source label: ${migration?.sourceLabel || "<SET_SOURCE_LABEL>"}
- Export received: ${migration?.exportReceived ? "yes" : "no"}
- Import validated: ${migration?.importValidated ? "yes" : "no"}
- Historical data imported: ${migration?.historicalDataImported ? "yes" : "no"}
- Cutover scheduled: ${migration?.cutoverScheduled ? "yes" : "no"}
- Notes: ${migration?.notes || "<ADD_MIGRATION_NOTES>"}

## Required Metadata (fill before release)

- App Store Connect App ID: <REQUIRED>
- Apple Team ID: <REQUIRED>
- Apple Business Manager Organization ID(s): <REQUIRED>
- Google Play Developer Account ID: <REQUIRED>
- Managed Google Play Organization / Enterprise ID: <REQUIRED>
- Support URL: <REQUIRED>
- Privacy Policy URL: <REQUIRED>
- Terms of Use URL: <REQUIRED>
- App contact email: <REQUIRED>
- Release owner: <REQUIRED>
- QA approver: <REQUIRED>

## Pre-Release Checks

- [ ] Variant env file reviewed
- [ ] iOS build completed and smoke tested
- [ ] Android build completed and smoke tested
- [ ] Login/bootstrap flow verified
- [ ] Private distribution assignment confirmed
`
}

const dryRun = hasFlag("dry-run")
const manifestPath = getArg("manifest")
const manifest = loadManifest(manifestPath)
const slugInput = getArg("slug")
const nameInput = getArg("name")
const primaryColor =
  getArg("primaryColor") ||
  manifest?.brandingFoundation?.branding?.primaryColor ||
  process.env.EXPO_PUBLIC_BRAND_PRIMARY ||
  "#7c3aed"
const apiBaseUrl =
  getArg("apiBaseUrl") ||
  manifest?.links?.appBaseUrl ||
  process.env.EXPO_PUBLIC_API_BASE_URL ||
  "https://www.thecurrent.app"

if ((!slugInput || !nameInput) && !manifest) {
  console.error("Usage: pnpm prepare:studio --slug <studio-subdomain> --name \"Studio Name\" [--manifest releases/<slug>/studio-onboarding-manifest.json] [--primaryColor #7c3aed] [--apiBaseUrl https://www.thecurrent.app] [--iosBundleIdentifier app.current.studio.slug] [--androidPackage app.current.studio.slug] [--dry-run]")
  process.exit(1)
}

const slug = sanitize(slugInput || manifest?.studio?.subdomain || "")
if (!slug) {
  console.error("Invalid slug")
  process.exit(1)
}

const nativeSlug = nativeIdentifierSegment(slug)
const studioName = nameInput || manifest?.studio?.name || ""
const iosBundle =
  getArg("iosBundleIdentifier") ||
  manifest?.appRelease?.iosBundleIdentifier ||
  `app.current.studio.${nativeSlug}`
const androidPackage =
  getArg("androidPackage") ||
  manifest?.appRelease?.androidPackageName ||
  `app.current.studio.${nativeSlug}`
const expoProjectId = manifest?.appRelease?.expoProjectId || process.env.EXPO_PROJECT_ID || ""

const validationErrors = []
if (!ensureNonEmpty(studioName)) validationErrors.push("Studio name is required")
if (!ensureNonEmpty(slug)) validationErrors.push("Studio slug is required")
if (!isHexColor(primaryColor)) validationErrors.push("primaryColor must be a hex color like #7c3aed")
if (!isHttpUrl(apiBaseUrl)) validationErrors.push("apiBaseUrl must be a valid http/https URL")
if (!ensureNonEmpty(iosBundle)) validationErrors.push("iosBundleIdentifier is required")
if (!ensureNonEmpty(androidPackage)) validationErrors.push("androidPackage is required")
if (ensureNonEmpty(iosBundle) && !isIosBundleIdentifier(iosBundle)) {
  validationErrors.push("iosBundleIdentifier must use dot-separated segments that start with a letter")
}
if (ensureNonEmpty(androidPackage) && !isAndroidPackageName(androidPackage)) {
  validationErrors.push("androidPackage must use dot-separated Java package segments that start with a letter")
}

if (validationErrors.length > 0) {
  console.error("Input validation failed:")
  for (const error of validationErrors) {
    console.error(`- ${error}`)
  }
  process.exit(1)
}

const envFile = path.join(process.cwd(), `.env.studio.${slug}`)
const envContent = [
  `EXPO_PUBLIC_STUDIO_SUBDOMAIN=${slug}`,
  `EXPO_PUBLIC_STUDIO_NAME=${studioName}`,
  `EXPO_PUBLIC_BRAND_PRIMARY=${primaryColor}`,
  `EXPO_PUBLIC_API_BASE_URL=${apiBaseUrl}`,
  "EXPO_PUBLIC_ALLOW_SUBDOMAIN_OVERRIDE=0",
  `IOS_BUNDLE_IDENTIFIER=${iosBundle}`,
  `ANDROID_PACKAGE=${androidPackage}`,
  `EXPO_PROJECT_ID=${expoProjectId}`,
  ""
].join("\n")

const checklistPath = path.join(process.cwd(), "releases", slug, "release-checklist.md")
const checklistContent = buildChecklistContent({
  studioName,
  slug,
  iosBundle,
  androidPackage,
  apiBaseUrl,
  manifest,
})

const releaseManifestPath = path.join(process.cwd(), "releases", slug, "studio-onboarding-manifest.json")

const plannedWrites = [
  { path: envFile, content: envContent },
  { path: checklistPath, content: checklistContent },
  ...(manifest ? [{ path: releaseManifestPath, content: `${JSON.stringify(manifest, null, 2)}\n` }] : []),
]

if (dryRun) {
  console.log("[dry-run] No files written. Planned outputs:")
  for (const item of plannedWrites) {
    console.log(`- ${item.path}`)
  }
  process.exit(0)
}

for (const item of plannedWrites) {
  fs.mkdirSync(path.dirname(item.path), { recursive: true })
  fs.writeFileSync(item.path, item.content)
  console.log(`Created ${item.path}`)
}

console.log("\nNext steps:")
console.log(`1. cp ${path.basename(envFile)} .env.local`)
console.log("2. pnpm start")
console.log("3. pnpm build:ios:production && pnpm build:android:production")
console.log(`4. Complete ${path.relative(process.cwd(), checklistPath)}`)
