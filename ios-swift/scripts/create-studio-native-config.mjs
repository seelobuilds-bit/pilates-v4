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

function loadManifest(manifestPath) {
  const resolvedPath = path.resolve(process.cwd(), manifestPath)
  const raw = fs.readFileSync(resolvedPath, "utf8")
  return JSON.parse(raw)
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function buildPlist({ baseURL, environment, studioSubdomain, appDisplayName, primaryColor }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>BaseURL</key>
  <string>${xmlEscape(baseURL)}</string>
  <key>Environment</key>
  <string>${xmlEscape(environment)}</string>
  <key>StudioSubdomain</key>
  <string>${xmlEscape(studioSubdomain)}</string>
  <key>AppDisplayName</key>
  <string>${xmlEscape(appDisplayName)}</string>
  <key>PrimaryColor</key>
  <string>${xmlEscape(primaryColor)}</string>
</dict>
</plist>
`
}

function buildXCConfig({ appDisplayName, bundleIdentifier, marketingVersion, buildNumber, environment, urlScheme, teamId }) {
  return `PRODUCT_BUNDLE_IDENTIFIER = ${bundleIdentifier}
INFOPLIST_KEY_CFBundleDisplayName = ${appDisplayName}
PRODUCT_NAME = ${appDisplayName}
MARKETING_VERSION = ${marketingVersion}
CURRENT_PROJECT_VERSION = ${buildNumber}
DEVELOPMENT_TEAM = ${teamId}
CURRENT_CODE_SIGN_STYLE = Automatic
CURRENT_CODE_SIGN_IDENTITY = Apple Development
CURRENT_PROVISIONING_PROFILE_SPECIFIER =
CURRENT_STUDIO_RELEASE_ENVIRONMENT = ${environment}
CURRENT_URL_SCHEME_IDENTIFIER = ${bundleIdentifier}
CURRENT_URL_SCHEME = ${urlScheme}
CURRENT_CAMERA_USAGE_DESCRIPTION = ${appDisplayName} may use the camera to scan a payment card when you choose to add a card for class bookings, and for studio owners to take a photo of a receipt for the studio's accounts.
INFOPLIST_KEY_UISupportedInterfaceOrientations = UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight
INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight

// Local signing material stays out of Git.
#include? "LocalSigning.xcconfig"
`
}

const manifestPath = getArg("manifest")
if (!manifestPath) {
  console.error("Usage: node ios-swift/scripts/create-studio-native-config.mjs --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json [--out ios-swift/releases/<slug>/StudioNativeConfig.plist] [--apply --target <reformed|riverflow>] [--baseURL https://www.thecurrent.app]")
  process.exit(1)
}

const manifest = loadManifest(manifestPath)
const studioSubdomain = manifest?.studio?.subdomain || ""
const appDisplayName = manifest?.appRelease?.appDisplayName || manifest?.studio?.name || "CURRENT"
const baseURL = getArg("baseURL") || manifest?.links?.appBaseUrl || "https://www.thecurrent.app"
const inferredEnvironment = baseURL === "https://www.thecurrent.app" ? "production" : "review"
const environment = (getArg("environment") || manifest?.appRelease?.environment || inferredEnvironment).toLowerCase()
const dryRun = hasFlag("dry-run")
const bundleIdentifier = manifest?.appRelease?.iosBundleIdentifier || "app.thecurrent.native"
const marketingVersion = getArg("marketingVersion") || manifest?.appRelease?.iosMarketingVersion || "1.0.0"
const buildNumber = getArg("buildNumber") || manifest?.appRelease?.iosBuildNumber || "1"
const primaryColor = manifest?.branding?.primaryColor || manifest?.studio?.primaryColor || "#111111"
const urlScheme = manifest?.appRelease?.iosUrlScheme || bundleIdentifier.replace(/[^A-Za-z0-9]/g, "")
const teamId = manifest?.appRelease?.appleTeamId || "QD4897N7DH"

if (!studioSubdomain) {
  console.error("Manifest is missing studio.subdomain")
  process.exit(1)
}
if (!/^#[0-9A-Fa-f]{6}$/.test(primaryColor)) {
  console.error("Manifest primary colour must use #RRGGBB format")
  process.exit(1)
}
if (!["production", "review"].includes(environment)) {
  console.error("iOS environment must be production or review")
  process.exit(1)
}
if (environment === "production" && (baseURL !== "https://www.thecurrent.app" || studioSubdomain.includes("review"))) {
  console.error("Production iOS configuration must use https://www.thecurrent.app and a non-review studio subdomain")
  process.exit(1)
}

const out =
  getArg("out") ||
  path.join(process.cwd(), "ios-swift", "releases", studioSubdomain, "StudioNativeConfig.plist")
const xcconfigOut =
  getArg("xcconfigOut") ||
  path.join(process.cwd(), "ios-swift", "releases", studioSubdomain, "StudioNativeBuild.xcconfig")

const plist = buildPlist({
  baseURL,
  environment,
  studioSubdomain,
  appDisplayName,
  primaryColor,
})
const xcconfig = buildXCConfig({
  appDisplayName,
  bundleIdentifier,
  marketingVersion,
  buildNumber,
  environment,
  urlScheme,
  teamId,
})

if (dryRun) {
  console.log(`[dry-run] Would create ${out}`)
  console.log(`[dry-run] Would create ${xcconfigOut}`)
} else {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, plist)
  console.log(`Created ${out}`)
  fs.mkdirSync(path.dirname(xcconfigOut), { recursive: true })
  fs.writeFileSync(xcconfigOut, xcconfig)
  console.log(`Created ${xcconfigOut}`)
}

if (hasFlag("apply")) {
  const target = getArg("target")
  const targetMap = {
    reformed: {
      plist: "ios-swift/CurrentNativeApp/Resources/StudioNativeConfig.plist",
      xcconfig: "ios-swift/CurrentNativeApp/Config/StudioNativeBuild.xcconfig",
    },
    riverflow: {
      plist: "ios-swift/RiverflowNativeApp/Resources/StudioNativeConfig.plist",
      xcconfig: "ios-swift/RiverflowNativeApp/Config/StudioNativeBuild.xcconfig",
    },
  }
  if (!targetMap[target] || target !== studioSubdomain || environment !== "production") {
    console.error("--apply requires an exact production --target matching the manifest studio (reformed or riverflow)")
    process.exit(1)
  }
  if (dryRun) {
    console.log(`[dry-run] Would apply ${targetMap[target].plist}`)
    console.log(`[dry-run] Would apply ${targetMap[target].xcconfig}`)
    process.exit(0)
  }

  const targetPath = path.join(process.cwd(), targetMap[target].plist)
  fs.copyFileSync(out, targetPath)
  console.log(`Applied ${targetPath}`)

  const buildConfigTargetPath = path.join(process.cwd(), targetMap[target].xcconfig)
  fs.copyFileSync(xcconfigOut, buildConfigTargetPath)
  console.log(`Applied ${buildConfigTargetPath}`)
}
