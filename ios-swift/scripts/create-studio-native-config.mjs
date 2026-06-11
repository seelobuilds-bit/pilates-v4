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

function buildPlist({ baseURL, studioSubdomain, appDisplayName }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>BaseURL</key>
  <string>${xmlEscape(baseURL)}</string>
  <key>StudioSubdomain</key>
  <string>${xmlEscape(studioSubdomain)}</string>
  <key>AppDisplayName</key>
  <string>${xmlEscape(appDisplayName)}</string>
</dict>
</plist>
`
}

function buildXCConfig({ appDisplayName, bundleIdentifier, marketingVersion, buildNumber }) {
  return `PRODUCT_BUNDLE_IDENTIFIER = ${bundleIdentifier}
INFOPLIST_KEY_CFBundleDisplayName = ${appDisplayName}
PRODUCT_NAME = ${appDisplayName}
MARKETING_VERSION = ${marketingVersion}
CURRENT_PROJECT_VERSION = ${buildNumber}
`
}

const manifestPath = getArg("manifest")
if (!manifestPath) {
  console.error("Usage: node ios-swift/scripts/create-studio-native-config.mjs --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json [--out ios-swift/releases/<slug>/StudioNativeConfig.plist] [--apply] [--baseURL https://www.thecurrent.app]")
  process.exit(1)
}

const manifest = loadManifest(manifestPath)
const studioSubdomain = manifest?.studio?.subdomain || ""
const appDisplayName = manifest?.appRelease?.appDisplayName || manifest?.studio?.name || "CURRENT"
const baseURL = getArg("baseURL") || manifest?.links?.appBaseUrl || "https://www.thecurrent.app"
const dryRun = hasFlag("dry-run")
const bundleIdentifier = manifest?.appRelease?.iosBundleIdentifier || "app.thecurrent.native"
const marketingVersion = getArg("marketingVersion") || manifest?.appRelease?.iosMarketingVersion || "1.0.0"
const buildNumber = getArg("buildNumber") || manifest?.appRelease?.iosBuildNumber || "1"

if (!studioSubdomain) {
  console.error("Manifest is missing studio.subdomain")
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
  studioSubdomain,
  appDisplayName,
})
const xcconfig = buildXCConfig({
  appDisplayName,
  bundleIdentifier,
  marketingVersion,
  buildNumber,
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
  if (dryRun) {
    console.log("[dry-run] Would apply ios-swift/CurrentNativeApp/Resources/StudioNativeConfig.plist")
    console.log("[dry-run] Would apply ios-swift/CurrentNativeApp/Config/StudioNativeBuild.xcconfig")
    process.exit(0)
  }

  const targetPath = path.join(
    process.cwd(),
    "ios-swift",
    "CurrentNativeApp",
    "Resources",
    "StudioNativeConfig.plist",
  )
  fs.copyFileSync(out, targetPath)
  console.log(`Applied ${targetPath}`)

  const buildConfigTargetPath = path.join(
    process.cwd(),
    "ios-swift",
    "CurrentNativeApp",
    "Config",
    "StudioNativeBuild.xcconfig",
  )
  fs.copyFileSync(xcconfigOut, buildConfigTargetPath)
  console.log(`Applied ${buildConfigTargetPath}`)
}
