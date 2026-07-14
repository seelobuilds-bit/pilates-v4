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

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"))
}

const manifestArg = getArg("manifest")
if (!manifestArg) {
  console.error("Usage: node scripts/generate-studio-release-brief.mjs --manifest releases/<slug>/studio-onboarding-manifest.json [--out releases/<slug>/mobile-release-brief.md] [--dry-run]")
  process.exit(1)
}

const manifestPath = path.resolve(process.cwd(), manifestArg)
const manifest = loadJson(manifestPath)
const slug = manifest?.studio?.subdomain || ""
if (!slug) {
  console.error("Manifest is missing studio.subdomain")
  process.exit(1)
}

const outPath =
  getArg("out") ||
  path.join(process.cwd(), "releases", slug, "mobile-release-brief.md")
const assetsManifestPath = path.join(process.cwd(), "releases", slug, "app-assets", "app-assets-manifest.json")
const hasAssetsManifest = fs.existsSync(assetsManifestPath)
const assets = hasAssetsManifest ? loadJson(assetsManifestPath) : null
const dryRun = hasFlag("dry-run")
const validationErrors = Array.isArray(manifest?.appPackageRequirements?.validationErrors)
  ? manifest.appPackageRequirements.validationErrors
  : []
const artifacts = Array.isArray(manifest?.appPackageRequirements?.artifacts)
  ? manifest.appPackageRequirements.artifacts
  : []
const releaseChecklistLinks = Array.isArray(manifest?.appPackageRequirements?.releaseChecklistLinks)
  ? manifest.appPackageRequirements.releaseChecklistLinks
  : []

const content = `# ${manifest?.appRelease?.appDisplayName || manifest?.studio?.name || slug} Mobile Release Brief

## Studio

- Studio: ${manifest?.studio?.name || slug}
- Subdomain: ${slug}
- Country: ${manifest?.studio?.country || "<unset>"}
- Currency: ${manifest?.studio?.currency || "<unset>"}

## Shared App Identity

- App display name: ${manifest?.appRelease?.appDisplayName || "<unset>"}
- iOS bundle identifier: ${manifest?.appRelease?.iosBundleIdentifier || "<unset>"}
- Android package: ${manifest?.appRelease?.androidPackageName || "<unset>"}
- Expo project ID: ${manifest?.appRelease?.expoProjectId || "<unset>"}

## Branding

- Primary color: ${manifest?.brandingFoundation?.branding?.primaryColor || "<unset>"}
- Display font: ${manifest?.brandingFoundation?.typography?.displayFontKey || "instrument-serif"}
- Body font: ${manifest?.brandingFoundation?.typography?.bodyFontKey || "dm-sans"}
- Logo URL: ${manifest?.brandingFoundation?.branding?.logoUrl || "<unset>"}
- Splash background: ${manifest?.appRelease?.splashBackgroundColor || "<unset>"}

## Links

- App base URL: ${manifest?.links?.appBaseUrl || "<unset>"}
- Booking URL: ${manifest?.links?.bookingUrl || "<unset>"}
- Account URL: ${manifest?.links?.accountUrl || "<unset>"}
- Embed URL: ${manifest?.links?.embedUrl || "<unset>"}

## Migration

- Mode: ${manifest?.migration?.mode || "migration"}
- Source system: ${manifest?.migration?.sourceSystem || "<unset>"}
- Source label: ${manifest?.migration?.sourceLabel || "<unset>"}
- Export received: ${manifest?.migration?.exportReceived ? "yes" : "no"}
- Import validated: ${manifest?.migration?.importValidated ? "yes" : "no"}
- Historical data imported: ${manifest?.migration?.historicalDataImported ? "yes" : "no"}
- Cutover scheduled: ${manifest?.migration?.cutoverScheduled ? "yes" : "no"}
- Notes: ${manifest?.migration?.notes || "<none>"}

## Payment Readiness

- Provider: ${manifest?.payments?.provider || manifest?.studio?.paymentProvider || "STRIPE"}
- Multi-account routing: ${(manifest?.payments?.multiAccountRoutingEnabled ?? manifest?.payments?.multiStripeAccountsEnabled) ? "configured" : "single account"}
${(manifest?.payments?.provider || manifest?.studio?.paymentProvider || "STRIPE") === "STRIPE"
  ? `- Legacy Stripe multi-account access: ${manifest?.payments?.multiStripeAccountsAllowed ? "allowed" : "restricted"}`
  : "- Ryft routes: configured directly by location and currency"}
- Default currency: ${manifest?.payments?.defaultCurrency || manifest?.studio?.currency || "<unset>"}
- Provider routing ready: ${manifest?.payments?.ready ? "yes" : "no"}
${Array.isArray(manifest?.payments?.accounts) && manifest.payments.accounts.length
  ? manifest.payments.accounts.map((account) => `- ${account.label || "Payment account"}: ${account.provider || manifest?.payments?.provider || "payment provider"} / ${account.currency || "<currency unset>"}${account.locationName ? ` / ${account.locationName}` : ""} / ${account.status || "unknown"} / ${(account.ready ?? account.chargesEnabled) ? "ready" : "not ready"} / account ****${account.providerAccountIdLast4 || account.accountIdLast4 || "????"}`).join("\n")
  : "- Accounts: <none configured>"}

## Generated Outputs

- React env variant: ${path.join(process.cwd(), `.env.studio.${slug}`)}
- React release checklist: ${path.join(process.cwd(), "releases", slug, "release-checklist.md")}
- iOS runtime plist: ${path.join(process.cwd(), "ios-swift", "releases", slug, "StudioNativeConfig.plist")}
- iOS build config: ${path.join(process.cwd(), "ios-swift", "releases", slug, "StudioNativeBuild.xcconfig")}
${assets ? `- App icon source asset: ${assets?.icon?.localPath || "<missing>"}
- Splash source asset: ${assets?.splash?.localPath || "<missing>"}` : "- App source assets: run `pnpm onboarding:app-assets -- --manifest ...` to materialize them"}
- App prep summary: ${path.join(process.cwd(), "releases", slug, "app-package-prep-summary.json")}

## App Package Validation

${validationErrors.length
  ? validationErrors.map((error) => `- ${error.label || error.key}: ${error.message}`).join("\n")
  : "- Required app package inputs are ready."}

## Expected Artifacts

${artifacts.length
  ? artifacts.map((artifact) => `- ${artifact.label}: ${artifact.path} / ${artifact.required ? "required" : "optional"} / ${artifact.status}`).join("\n")
  : "- No artifact plan was included in the manifest."}

## Checklist Links

${releaseChecklistLinks.length
  ? releaseChecklistLinks.map((link) => `- ${link.label}: ${link.path}`).join("\n")
  : "- No checklist links were included in the manifest."}

## Next Ops Steps

1. Verify migration state against the exported competitor data.
2. Materialize icon/splash assets from the shared manifest.
3. Prepare React Android and Swift iOS outputs from the same manifest.
4. Smoke test login, bootstrap, bookings, inbox, and plans on both native clients.
5. Only then create store submissions / internal distribution builds.
`

if (dryRun) {
  console.log(`[dry-run] Would create ${outPath}`)
  process.exit(0)
}

fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, content)
console.log(`Created ${outPath}`)
