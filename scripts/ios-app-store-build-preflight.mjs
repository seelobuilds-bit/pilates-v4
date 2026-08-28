#!/usr/bin/env node

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const repoRoot = process.cwd()
const iosRoot = path.join(repoRoot, "ios-swift")
const projectPath = path.join(iosRoot, "CurrentNativeApp.xcodeproj")
const catalogPath = path.join(iosRoot, "release-catalog.json")
const metadataPath = path.join(iosRoot, "app-store-metadata.json")
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"))
const metadataCatalog = JSON.parse(fs.readFileSync(metadataPath, "utf8"))
const requestedStudio = readArg("studio") || "all"
const skipBuild = hasFlag("skip-build")
const availableStudios = Object.keys(catalog.releases || {})
const selectedStudios = requestedStudio === "all" ? availableStudios : [requestedStudio]

if (selectedStudios.some((studio) => !catalog.releases?.[studio])) {
  console.error(`Unknown --studio value. Expected one of: all, ${availableStudios.join(", ")}`)
  process.exit(2)
}

const checks = []
const temporaryBuildPaths = []

process.on("exit", () => {
  for (const buildPath of temporaryBuildPaths) fs.rmSync(buildPath, { recursive: true, force: true })
})

function add(studio, status, label, detail = "") {
  checks.push({ studio, status, label, detail })
}

function hasFlag(flag) {
  return process.argv.includes(`--${flag}`)
}

function readArg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return ""
  return process.argv[index + 1] || ""
}

function parseXCConfig(raw) {
  const config = new Map()
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#")) continue
    const match = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/)
    if (match) config.set(match[1], match[2].trim())
  }
  return config
}

function readPlist(plistPath) {
  const output = execFileSync("plutil", ["-convert", "json", "-o", "-", plistPath], { encoding: "utf8" })
  return JSON.parse(output)
}

function requiredFile(studio, filePath, label) {
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
    add(studio, "pass", label, filePath)
    return true
  }
  add(studio, "fail", label, `${filePath} is missing or empty.`)
  return false
}

function pngDimensions(filePath) {
  const header = fs.readFileSync(filePath).subarray(0, 24)
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  if (header.length < 24 || !header.subarray(0, 8).equals(signature) || header.toString("ascii", 12, 16) !== "IHDR") {
    return null
  }
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) }
}

function verifyScreenshots(studio, release) {
  for (const set of release.screenshotSets || []) {
    if (["APP_IPHONE_67", "APP_IPAD_PRO_3GEN_129"].includes(set.displayType)) {
      add(studio, "pass", `Screenshot API display type ${set.width}x${set.height}`, set.displayType)
    } else {
      add(studio, "fail", `Screenshot API display type ${set.width}x${set.height}`, set.displayType || "missing")
    }
    const directory = path.join(iosRoot, set.path)
    if (!fs.existsSync(directory)) {
      add(studio, "fail", `Screenshot set ${set.width}x${set.height} exists`, directory)
      continue
    }
    const files = fs.readdirSync(directory).filter((name) => name.toLowerCase().endsWith(".png")).sort()
    if (files.length >= Number(set.minimumCount || 1) && files.length <= 10) {
      add(studio, "pass", `Screenshot set ${set.width}x${set.height} count`, String(files.length))
    } else {
      add(studio, "fail", `Screenshot set ${set.width}x${set.height} count`, `${files.length} is outside ${set.minimumCount || 1}...10`)
    }
    for (const name of files) {
      const dimensions = pngDimensions(path.join(directory, name))
      if (dimensions?.width === Number(set.width) && dimensions?.height === Number(set.height)) {
        add(studio, "pass", `${name} dimensions`, `${dimensions.width}x${dimensions.height}`)
      } else {
        add(studio, "fail", `${name} dimensions`, dimensions ? `${dimensions.width}x${dimensions.height}` : "invalid PNG")
      }
    }
  }
}

function verifyMetadata(studio) {
  const metadata = metadataCatalog.releases?.[studio]
  if (!metadata) {
    add(studio, "fail", "App Store metadata exists")
    return
  }
  add(studio, "pass", "App Store metadata exists", metadataPath)
  exact(studio, "App Store locale is English (UK)", metadata.locale, "en-GB")
  const bounded = [
    ["App Store name", metadata.appInfo?.name, 2, 30],
    ["App Store subtitle", metadata.appInfo?.subtitle, 1, 30],
    ["App Store description", metadata.version?.description, 1, 4000],
    ["App Store keywords", metadata.version?.keywords, 1, 100],
    ["App Store promotional text", metadata.version?.promotionalText, 1, 170],
    ["App Review notes", metadata.reviewNotes, 1, 4000],
  ]
  for (const [label, value, minimum, maximum] of bounded) {
    const length = String(value || "").length
    if (length >= minimum && length <= maximum) add(studio, "pass", `${label} length`, String(length))
    else add(studio, "fail", `${label} length`, `${length} is outside ${minimum}...${maximum}`)
  }
  if (studio === "reformed") {
    const length = String(metadata.version?.whatsNew || "").length
    if (length >= 1 && length <= 4000) add(studio, "pass", "What's New length", String(length))
    else add(studio, "fail", "What's New length", String(length))
  }
  for (const [label, value] of [
    ["privacy policy URL", metadata.appInfo?.privacyPolicyUrl],
    ["privacy choices URL", metadata.appInfo?.privacyChoicesUrl],
    ["marketing URL", metadata.version?.marketingUrl],
    ["support URL", metadata.version?.supportUrl],
  ]) {
    try {
      const url = new URL(String(value || ""))
      if (url.protocol === "https:" && url.hostname === "www.thecurrent.app") add(studio, "pass", `App Store ${label}`, url.toString())
      else add(studio, "fail", `App Store ${label}`, String(value || "missing"))
    } catch {
      add(studio, "fail", `App Store ${label}`, String(value || "missing"))
    }
  }
}

function exact(studio, label, actual, expected) {
  if (String(actual ?? "") === String(expected ?? "")) {
    add(studio, "pass", label, String(actual))
  } else {
    add(studio, "fail", label, `${actual ?? "<missing>"} !== ${expected ?? "<missing>"}`)
  }
}

function findBuiltApp(derivedDataPath) {
  const productsRoot = path.join(derivedDataPath, "Build", "Products")
  if (!fs.existsSync(productsRoot)) return null
  const stack = [productsRoot]
  while (stack.length) {
    const current = stack.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name)
      if (entry.isDirectory() && entry.name.endsWith(".app")) return entryPath
      if (entry.isDirectory()) stack.push(entryPath)
    }
  }
  return null
}

function verifySourceRelease(studio, release) {
  const buildConfigPath = path.join(iosRoot, release.buildConfigPath)
  const studioConfigPath = path.join(iosRoot, release.studioConfigPath)
  const privacyManifestPath = path.join(iosRoot, release.privacyManifestPath)
  const entitlementsPath = path.join(iosRoot, release.entitlementsPath)
  const appIconContentsPath = path.join(iosRoot, release.appIconContentsPath)
  const appIconMarketingPath = path.join(iosRoot, release.appIconMarketingPath)

  requiredFile(studio, projectPath, "Xcode project exists")
  const hasBuildConfig = requiredFile(studio, buildConfigPath, "Build xcconfig exists")
  const hasStudioConfig = requiredFile(studio, studioConfigPath, "Studio runtime plist exists")
  const hasPrivacyManifest = requiredFile(studio, privacyManifestPath, "Privacy manifest exists")
  const hasEntitlements = requiredFile(studio, entitlementsPath, "Apple Pay entitlements exist")
  const hasIconContents = requiredFile(studio, appIconContentsPath, "AppIcon catalog exists")
  requiredFile(studio, appIconMarketingPath, "1024px marketing icon exists")
  verifyScreenshots(studio, release)

  if (hasBuildConfig) {
    const config = parseXCConfig(fs.readFileSync(buildConfigPath, "utf8"))
    exact(studio, "Bundle identifier matches release catalog", config.get("PRODUCT_BUNDLE_IDENTIFIER"), release.bundleIdentifier)
    exact(studio, "Display name matches release catalog", config.get("INFOPLIST_KEY_CFBundleDisplayName"), release.displayName)
    exact(studio, "Marketing version matches release catalog", config.get("MARKETING_VERSION"), release.marketingVersion)
    exact(studio, "Build number matches release catalog", config.get("CURRENT_PROJECT_VERSION"), release.buildNumber)
    exact(studio, "URL scheme matches release catalog", config.get("CURRENT_URL_SCHEME"), release.urlScheme)
    exact(studio, "Release xcconfig is production", config.get("CURRENT_STUDIO_RELEASE_ENVIRONMENT"), "production")
    exact(studio, "Release xcconfig uses the Apple Pay entitlements", config.get("CODE_SIGN_ENTITLEMENTS"), release.entitlementsPath)
    if (config.get("DEVELOPMENT_TEAM")) add(studio, "pass", "Apple development team is configured", config.get("DEVELOPMENT_TEAM"))
    else add(studio, "fail", "Apple development team is configured")
  }

  if (hasStudioConfig) {
    try {
      const runtime = readPlist(studioConfigPath)
      exact(studio, "Runtime backend matches release catalog", runtime.BaseURL, release.baseURL)
      exact(studio, "Runtime studio matches release catalog", runtime.StudioSubdomain, release.studioSubdomain)
      exact(studio, "Runtime environment matches release catalog", runtime.Environment, release.environment)
      exact(studio, "Runtime app name matches release catalog", runtime.AppDisplayName, release.runtimeDisplayName)
      exact(studio, "Runtime Apple Pay merchant matches release catalog", runtime.ApplePayMerchantIdentifier, release.applePayMerchantIdentifier)
      if (
        JSON.stringify(runtime.ApplePayCountryCodesByCurrency || {}) ===
        JSON.stringify(release.applePayCountryCodesByCurrency || {})
      ) {
        add(studio, "pass", "Runtime Apple Pay countries match release catalog")
      } else {
        add(
          studio,
          "fail",
          "Runtime Apple Pay countries match release catalog",
          JSON.stringify(runtime.ApplePayCountryCodesByCurrency || {}),
        )
      }
      if (runtime.Environment === "production" && runtime.BaseURL === "https://www.thecurrent.app" && !String(runtime.StudioSubdomain).includes("review")) {
        add(studio, "pass", "Production runtime cannot resolve to a review tenant")
      } else {
        add(studio, "fail", "Production runtime cannot resolve to a review tenant", JSON.stringify(runtime))
      }
    } catch (error) {
      add(studio, "fail", "Studio runtime plist parses", error instanceof Error ? error.message : String(error))
    }
  }

  if (hasEntitlements) {
    try {
      const entitlements = readPlist(entitlementsPath)
      const merchantIds = entitlements["com.apple.developer.in-app-payments"]
      if (
        Array.isArray(merchantIds) &&
        merchantIds.length === 1 &&
        merchantIds[0] === release.applePayMerchantIdentifier
      ) {
        add(studio, "pass", "Apple Pay entitlement is studio-specific", merchantIds[0])
      } else {
        add(studio, "fail", "Apple Pay entitlement is studio-specific", JSON.stringify(merchantIds || []))
      }
    } catch (error) {
      add(studio, "fail", "Apple Pay entitlements parse", error instanceof Error ? error.message : String(error))
    }
  }

  if (hasPrivacyManifest) {
    try {
      const privacy = readPlist(privacyManifestPath)
      if (privacy.NSPrivacyTracking === false) add(studio, "pass", "Privacy manifest declares no tracking")
      else add(studio, "fail", "Privacy manifest declares no tracking")
      const expectedCollectedTypes = [
        "NSPrivacyCollectedDataTypeName",
        "NSPrivacyCollectedDataTypeEmailAddress",
        "NSPrivacyCollectedDataTypePhoneNumber",
        "NSPrivacyCollectedDataTypeFitness",
        "NSPrivacyCollectedDataTypePaymentInfo",
        "NSPrivacyCollectedDataTypeUserID",
        "NSPrivacyCollectedDataTypeDeviceID",
        "NSPrivacyCollectedDataTypePurchaseHistory",
        "NSPrivacyCollectedDataTypeProductInteraction",
      ]
      const declarations = Array.isArray(privacy.NSPrivacyCollectedDataTypes) ? privacy.NSPrivacyCollectedDataTypes : []
      const actualCollectedTypes = declarations.map((item) => item.NSPrivacyCollectedDataType)
      const exactPublishedDisclosure =
        declarations.length === expectedCollectedTypes.length &&
        new Set(actualCollectedTypes).size === expectedCollectedTypes.length &&
        expectedCollectedTypes.every((type) => actualCollectedTypes.includes(type)) &&
        declarations.every((item) =>
          item.NSPrivacyCollectedDataTypeLinked === true &&
          item.NSPrivacyCollectedDataTypeTracking === false &&
          Array.isArray(item.NSPrivacyCollectedDataTypePurposes) &&
          item.NSPrivacyCollectedDataTypePurposes.includes("NSPrivacyCollectedDataTypePurposeAppFunctionality")
        )
      if (exactPublishedDisclosure) {
        add(studio, "pass", "Privacy manifest matches published disclosure", "9 linked app-functionality categories")
      } else {
        add(studio, "fail", "Privacy manifest matches published disclosure", actualCollectedTypes.join(", "))
      }
    } catch (error) {
      add(studio, "fail", "Privacy manifest parses", error instanceof Error ? error.message : String(error))
    }
  }

  if (hasIconContents) {
    try {
      const contents = JSON.parse(fs.readFileSync(appIconContentsPath, "utf8"))
      const hasMarketing = contents.images?.some((image) => image.idiom === "ios-marketing" && image.size === "1024x1024")
      if (hasMarketing) add(studio, "pass", "AppIcon includes a 1024px marketing slot")
      else add(studio, "fail", "AppIcon includes a 1024px marketing slot")
      const iconInfo = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", "-g", "hasAlpha", appIconMarketingPath], { encoding: "utf8" })
      if (/pixelWidth:\s*1024/.test(iconInfo) && /pixelHeight:\s*1024/.test(iconInfo) && /hasAlpha:\s*no/.test(iconInfo)) {
        add(studio, "pass", "Marketing icon is opaque 1024x1024")
      } else {
        add(studio, "fail", "Marketing icon is opaque 1024x1024", iconInfo.trim())
      }
    } catch (error) {
      add(studio, "fail", "AppIcon validates", error instanceof Error ? error.message : String(error))
    }
  }
}

function buildAndVerify(studio, release) {
  const derivedDataPath = path.join(os.tmpdir(), `current-ios-${studio}-app-store-preflight`)
  temporaryBuildPaths.push(derivedDataPath)
  fs.rmSync(derivedDataPath, { recursive: true, force: true })
  try {
    execFileSync(
      "xcodebuild",
      [
        "-scheme", release.scheme,
        "-project", projectPath,
        "-configuration", "Release",
        "-destination", "generic/platform=iOS Simulator",
        "-derivedDataPath", derivedDataPath,
        "CODE_SIGNING_ALLOWED=NO",
        "build",
      ],
      { cwd: iosRoot, stdio: "pipe", encoding: "utf8", maxBuffer: 50 * 1024 * 1024 },
    )
    add(studio, "pass", "Release simulator build succeeds", release.scheme)
  } catch (error) {
    add(studio, "fail", "Release simulator build succeeds", error instanceof Error ? error.message : String(error))
    return
  }

  const appPath = findBuiltApp(derivedDataPath)
  if (!appPath) {
    add(studio, "fail", "Built .app bundle exists", derivedDataPath)
    return
  }
  add(studio, "pass", "Built .app bundle exists", appPath)

  try {
    const info = readPlist(path.join(appPath, "Info.plist"))
    exact(studio, "Built bundle identifier is exact", info.CFBundleIdentifier, release.bundleIdentifier)
    exact(studio, "Built display name is exact", info.CFBundleDisplayName, release.displayName)
    exact(studio, "Built marketing version is exact", info.CFBundleShortVersionString, release.marketingVersion)
    exact(studio, "Built build number is exact", info.CFBundleVersion, release.buildNumber)
    exact(studio, "Built app keeps the studio light theme in system Dark Mode", info.UIUserInterfaceStyle, "Light")
    const schemes = (info.CFBundleURLTypes || []).flatMap((entry) => entry.CFBundleURLSchemes || [])
    if (schemes.length === 1 && schemes[0] === release.urlScheme) add(studio, "pass", "Built return URL scheme is studio-specific", schemes[0])
    else add(studio, "fail", "Built return URL scheme is studio-specific", schemes.join(", ") || "<none>")
    if (info.ITSAppUsesNonExemptEncryption === false) add(studio, "pass", "Built app declares no non-exempt encryption")
    else add(studio, "fail", "Built app declares no non-exempt encryption")
    if (typeof info.NSCameraUsageDescription === "string" && info.NSCameraUsageDescription.length >= 20) add(studio, "pass", "Built app has a camera purpose string")
    else add(studio, "fail", "Built app has a camera purpose string")
  } catch (error) {
    add(studio, "fail", "Built Info.plist validates", error instanceof Error ? error.message : String(error))
  }

  for (const bundledFile of ["Assets.car", "PrivacyInfo.xcprivacy", "StudioNativeConfig.plist"]) {
    requiredFile(studio, path.join(appPath, bundledFile), `Built app bundles ${bundledFile}`)
  }
  try {
    const runtime = readPlist(path.join(appPath, "StudioNativeConfig.plist"))
    exact(studio, "Bundled backend is production", runtime.BaseURL, "https://www.thecurrent.app")
    exact(studio, "Bundled studio identity is exact", runtime.StudioSubdomain, release.studioSubdomain)
    exact(studio, "Bundled environment is production", runtime.Environment, "production")
    exact(studio, "Bundled Apple Pay merchant is exact", runtime.ApplePayMerchantIdentifier, release.applePayMerchantIdentifier)
  } catch (error) {
    add(studio, "fail", "Bundled StudioNativeConfig.plist validates", error instanceof Error ? error.message : String(error))
  }
}

requiredFile("catalog", catalogPath, "Release catalog exists")
if (catalog.schemaVersion === 1) add("catalog", "pass", "Release catalog schema is supported", "1")
else add("catalog", "fail", "Release catalog schema is supported", String(catalog.schemaVersion))
requiredFile("catalog", metadataPath, "App Store metadata catalog exists")
if (metadataCatalog.schemaVersion === 1) add("catalog", "pass", "App Store metadata schema is supported", "1")
else add("catalog", "fail", "App Store metadata schema is supported", String(metadataCatalog.schemaVersion))

for (const studio of selectedStudios) {
  const release = catalog.releases[studio]
  verifyMetadata(studio)
  verifySourceRelease(studio, release)
  if (skipBuild) add(studio, "warn", "Release simulator build was skipped", "Run without --skip-build before upload.")
  else buildAndVerify(studio, release)
}

for (const check of checks) {
  const icon = check.status === "pass" ? "PASS" : check.status === "warn" ? "WARN" : "FAIL"
  console.log(`${icon} [${check.studio}] ${check.label}${check.detail ? ` - ${check.detail}` : ""}`)
}

const failures = checks.filter((check) => check.status === "fail")
const warnings = checks.filter((check) => check.status === "warn")
console.log(`\n${checks.length} checks, ${failures.length} failures, ${warnings.length} warnings`)
if (failures.length) process.exitCode = 1
