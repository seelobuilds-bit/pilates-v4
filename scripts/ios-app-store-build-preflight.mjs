#!/usr/bin/env node

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const repoRoot = process.cwd()
const iosRoot = path.join(repoRoot, "ios-swift")
const projectPath = path.join(iosRoot, "CurrentNativeApp.xcodeproj")
const buildConfigPath = path.join(iosRoot, "CurrentNativeApp", "Config", "StudioNativeBuild.xcconfig")
const studioConfigPath = path.join(iosRoot, "CurrentNativeApp", "Resources", "StudioNativeConfig.plist")
const privacyManifestPath = path.join(iosRoot, "CurrentNativeApp", "Resources", "PrivacyInfo.xcprivacy")
const appIconContentsPath = path.join(
  iosRoot,
  "CurrentNativeApp",
  "Resources",
  "Assets.xcassets",
  "AppIcon.appiconset",
  "Contents.json",
)
const appIconMarketingPath = path.join(
  iosRoot,
  "CurrentNativeApp",
  "Resources",
  "Assets.xcassets",
  "AppIcon.appiconset",
  "icon-1024.png",
)
const derivedDataPath = path.join(os.tmpdir(), "current-ios-app-store-preflight-derived-data")

const checks = []

function add(status, label, detail = "") {
  checks.push({ status, label, detail })
}

function hasFlag(flag) {
  return process.argv.includes(`--${flag}`)
}

function readFile(filePath) {
  return fs.readFileSync(filePath, "utf8")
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

function isBundleIdentifier(value) {
  return /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*){2,}$/.test(value)
}

function isMarketingVersion(value) {
  return /^\d+(\.\d+){1,2}$/.test(value)
}

function isBuildNumber(value) {
  return /^[1-9]\d*$/.test(value)
}

function readPlist(plistPath) {
  const output = execFileSync("plutil", ["-convert", "json", "-o", "-", plistPath], {
    encoding: "utf8",
  })
  return JSON.parse(output)
}

function findBuiltApp() {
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

function runXcodeBuild() {
  fs.rmSync(derivedDataPath, { recursive: true, force: true })
  execFileSync(
    "xcodebuild",
    [
      "-scheme",
      "CurrentNativeApp",
      "-project",
      projectPath,
      "-configuration",
      "Release",
      "-destination",
      "generic/platform=iOS Simulator",
      "-derivedDataPath",
      derivedDataPath,
      "build",
    ],
    {
      cwd: iosRoot,
      stdio: "pipe",
      encoding: "utf8",
      maxBuffer: 25 * 1024 * 1024,
    },
  )
}

function checkRequiredFile(filePath, label) {
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
    add("pass", label, filePath)
  } else {
    add("fail", label, `${filePath} is missing or empty.`)
  }
}

checkRequiredFile(projectPath, "Xcode project exists")
checkRequiredFile(buildConfigPath, "Swift build xcconfig exists")
checkRequiredFile(studioConfigPath, "Studio native config plist exists")
checkRequiredFile(privacyManifestPath, "Privacy manifest exists")
checkRequiredFile(appIconContentsPath, "AppIcon catalog exists")
checkRequiredFile(appIconMarketingPath, "1024px marketing icon exists")

const buildConfig = fs.existsSync(buildConfigPath) ? parseXCConfig(readFile(buildConfigPath)) : new Map()
const bundleIdentifier = buildConfig.get("PRODUCT_BUNDLE_IDENTIFIER") || ""
const displayName = buildConfig.get("INFOPLIST_KEY_CFBundleDisplayName") || buildConfig.get("PRODUCT_NAME") || ""
const marketingVersion = buildConfig.get("MARKETING_VERSION") || ""
const buildNumber = buildConfig.get("CURRENT_PROJECT_VERSION") || ""

if (isBundleIdentifier(bundleIdentifier)) {
  add("pass", "Bundle identifier is App Store-shaped", bundleIdentifier)
} else {
  add("fail", "Bundle identifier is App Store-shaped", `Current value: ${bundleIdentifier || "<missing>"}`)
}

if (displayName && !/^current studio$/i.test(displayName)) {
  add("pass", "Display name is set", displayName)
} else {
  add("fail", "Display name is set", `Current value: ${displayName || "<missing>"}`)
}

if (isMarketingVersion(marketingVersion)) {
  add("pass", "Marketing version is set", marketingVersion)
} else {
  add("fail", "Marketing version is set", `Expected x.y or x.y.z, got ${marketingVersion || "<missing>"}.`)
}

if (isBuildNumber(buildNumber)) {
  add("pass", "Build number is set", buildNumber)
} else {
  add("fail", "Build number is set", `Expected positive integer, got ${buildNumber || "<missing>"}.`)
}

try {
  const studioConfig = readPlist(studioConfigPath)
  if (typeof studioConfig.BaseURL === "string" && studioConfig.BaseURL.startsWith("https://")) {
    add("pass", "Studio config uses HTTPS backend", studioConfig.BaseURL)
  } else {
    add("fail", "Studio config uses HTTPS backend", `Current value: ${studioConfig.BaseURL || "<missing>"}`)
  }

  if (studioConfig.StudioSubdomain) {
    add("pass", "Studio config has subdomain", studioConfig.StudioSubdomain)
  } else {
    add("fail", "Studio config has subdomain")
  }
} catch (error) {
  add("fail", "Studio native config plist parses", error instanceof Error ? error.message : String(error))
}

try {
  const privacyManifest = readPlist(privacyManifestPath)
  if (privacyManifest.NSPrivacyTracking === false) {
    add("pass", "Privacy manifest declares no tracking")
  } else {
    add("fail", "Privacy manifest declares no tracking")
  }

  if (Array.isArray(privacyManifest.NSPrivacyCollectedDataTypes) && privacyManifest.NSPrivacyCollectedDataTypes.length > 0) {
    add("pass", "Privacy manifest declares collected data categories", `${privacyManifest.NSPrivacyCollectedDataTypes.length} categories`)
  } else {
    add("fail", "Privacy manifest declares collected data categories")
  }
} catch (error) {
  add("fail", "Privacy manifest parses", error instanceof Error ? error.message : String(error))
}

try {
  const appIconContents = JSON.parse(readFile(appIconContentsPath))
  const hasMarketingIcon = Array.isArray(appIconContents.images)
    && appIconContents.images.some((image) => image.idiom === "ios-marketing" && image.size === "1024x1024")
  if (hasMarketingIcon) {
    add("pass", "AppIcon catalog includes iOS marketing icon")
  } else {
    add("fail", "AppIcon catalog includes iOS marketing icon")
  }
} catch (error) {
  add("fail", "AppIcon catalog parses", error instanceof Error ? error.message : String(error))
}

if (hasFlag("skip-build")) {
  add("warn", "Release simulator build was skipped", "Run without --skip-build before upload.")
} else {
  try {
    runXcodeBuild()
    add("pass", "Release simulator build succeeds")
    const appPath = findBuiltApp()
    if (!appPath) {
      add("fail", "Built .app bundle exists", `No .app found under ${derivedDataPath}.`)
    } else {
      add("pass", "Built .app bundle exists", appPath)
      const info = readPlist(path.join(appPath, "Info.plist"))
      if (info.CFBundleIdentifier === bundleIdentifier) {
        add("pass", "Built bundle identifier matches config", info.CFBundleIdentifier)
      } else {
        add("fail", "Built bundle identifier matches config", `${info.CFBundleIdentifier} !== ${bundleIdentifier}`)
      }

      if (info.CFBundleShortVersionString === marketingVersion) {
        add("pass", "Built marketing version matches config", info.CFBundleShortVersionString)
      } else {
        add("fail", "Built marketing version matches config", `${info.CFBundleShortVersionString || "<missing>"} !== ${marketingVersion}`)
      }

      if (String(info.CFBundleVersion) === buildNumber) {
        add("pass", "Built build number matches config", String(info.CFBundleVersion))
      } else {
        add("fail", "Built build number matches config", `${info.CFBundleVersion || "<missing>"} !== ${buildNumber}`)
      }

      const urlSchemes = (info.CFBundleURLTypes || [])
        .flatMap((entry) => Array.isArray(entry.CFBundleURLSchemes) ? entry.CFBundleURLSchemes : [])
      if (urlSchemes.includes("reformedpilates")) {
        add("pass", "Built app registers Stripe return URL scheme", "reformedpilates")
      } else {
        add("fail", "Built app registers Stripe return URL scheme", `Current schemes: ${urlSchemes.join(", ") || "<none>"}`)
      }

      if (info.ITSAppUsesNonExemptEncryption === false) {
        add("pass", "Built app declares no non-exempt encryption")
      } else {
        add("fail", "Built app declares no non-exempt encryption")
      }

      if (typeof info.NSCameraUsageDescription === "string" && info.NSCameraUsageDescription.trim().length >= 20) {
        add("pass", "Built app includes camera usage purpose string", info.NSCameraUsageDescription)
      } else {
        add("fail", "Built app includes camera usage purpose string", "Required because Stripe's card scanning APIs reference camera access.")
      }

      for (const bundledFile of ["Assets.car", "PrivacyInfo.xcprivacy", "StudioNativeConfig.plist"]) {
        const bundledPath = path.join(appPath, bundledFile)
        if (fs.existsSync(bundledPath) && fs.statSync(bundledPath).size > 0) {
          add("pass", `Built app bundles ${bundledFile}`)
        } else {
          add("fail", `Built app bundles ${bundledFile}`, bundledPath)
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    add("fail", "Release simulator build succeeds", message)
  }
}

const fails = checks.filter((check) => check.status === "fail")
const warns = checks.filter((check) => check.status === "warn")

for (const check of checks) {
  const icon = check.status === "pass" ? "PASS" : check.status === "warn" ? "WARN" : "FAIL"
  console.log(`${icon} ${check.label}${check.detail ? ` - ${check.detail}` : ""}`)
}

console.log(`\n${checks.length} checks, ${fails.length} failures, ${warns.length} warnings`)

if (fails.length > 0) {
  process.exitCode = 1
}
