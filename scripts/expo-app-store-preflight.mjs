#!/usr/bin/env node

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const mobileRoot = path.join(repoRoot, "mobile")
const checks = []

function add(status, label, detail = "") {
  checks.push({ status, label, detail })
}

function hasFlag(flag) {
  return process.argv.includes(`--${flag}`)
}

function isHttpsUrl(value) {
  if (!value) return false
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

function isBundleIdentifier(value) {
  return /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*){2,}$/.test(String(value || ""))
}

function isSlug(value) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(value || ""))
}

function isSemver(value) {
  return /^\d+\.\d+\.\d+$/.test(String(value || ""))
}

function isHexColor(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value || ""))
}

function imageSize(imagePath) {
  const output = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", imagePath], {
    encoding: "utf8",
  })
  const width = Number(output.match(/pixelWidth:\s*(\d+)/)?.[1] || 0)
  const height = Number(output.match(/pixelHeight:\s*(\d+)/)?.[1] || 0)
  return { width, height }
}

function runExpoConfig(type, extraEnv) {
  const output = execFileSync("pnpm", ["--dir", "mobile", "exec", "expo", "config", "--type", type, "--json"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      ...extraEnv,
    },
  })

  return JSON.parse(output)
}

function pluginNames(config) {
  return (config.plugins || []).map((plugin) => {
    if (Array.isArray(plugin)) return plugin[0]
    return plugin
  })
}

const targetSubdomain = (
  process.env.APP_STORE_MOBILE_STUDIO_SUBDOMAIN ||
  process.env.EXPO_PUBLIC_STUDIO_SUBDOMAIN ||
  "current-demo-admin"
).trim().toLowerCase()
const targetName = (
  process.env.APP_STORE_MOBILE_STUDIO_NAME ||
  process.env.EXPO_PUBLIC_STUDIO_NAME ||
  "Current"
).trim()
const targetApiBaseUrl = (
  process.env.APP_STORE_MOBILE_API_BASE_URL ||
  process.env.EXPO_PUBLIC_API_BASE_URL ||
  "https://staging.thecurrent.app"
).trim()
const targetBundleIdentifier = (
  process.env.APP_STORE_MOBILE_IOS_BUNDLE_IDENTIFIER ||
  process.env.IOS_BUNDLE_IDENTIFIER ||
  `app.current.studio.${targetSubdomain.replace(/[^a-z0-9]+/g, "")}`
).trim()
const targetAndroidPackage = (
  process.env.APP_STORE_MOBILE_ANDROID_PACKAGE ||
  process.env.ANDROID_PACKAGE ||
  `app.current.studio.${targetSubdomain.replace(/[^a-z0-9]+/g, "")}`
).trim()
const targetExpoProjectId = (
  process.env.APP_STORE_MOBILE_EXPO_PROJECT_ID ||
  process.env.EXPO_PROJECT_ID ||
  ""
).trim()

const expoEnv = {
  EXPO_PUBLIC_STUDIO_SUBDOMAIN: targetSubdomain,
  EXPO_PUBLIC_STUDIO_NAME: targetName,
  EXPO_PUBLIC_API_BASE_URL: targetApiBaseUrl,
  IOS_BUNDLE_IDENTIFIER: targetBundleIdentifier,
  ANDROID_PACKAGE: targetAndroidPackage,
  EXPO_PROJECT_ID: targetExpoProjectId,
}

let publicConfig = null
let introspectConfig = null

try {
  publicConfig = runExpoConfig("public", expoEnv)
  add("pass", "Expo public config resolves")
} catch (error) {
  add("fail", "Expo public config resolves", error instanceof Error ? error.message : String(error))
}

try {
  introspectConfig = runExpoConfig("introspect", expoEnv)
  add("pass", "Expo iOS introspection config resolves")
} catch (error) {
  add("fail", "Expo iOS introspection config resolves", error instanceof Error ? error.message : String(error))
}

if (publicConfig) {
  const names = pluginNames(publicConfig)
  const studioSubdomain = publicConfig.extra?.studioSubdomain
  const apiBaseUrl = publicConfig.extra?.apiBaseUrl
  const primaryColor = publicConfig.extra?.primaryColor
  const expoProjectId = publicConfig.extra?.eas?.projectId

  if (publicConfig.name && !/template/i.test(publicConfig.name)) {
    add("pass", "Expo app name is not a template", publicConfig.name)
  } else {
    add("fail", "Expo app name is not a template", `Current value: ${publicConfig.name || "<missing>"}`)
  }

  if (isSlug(publicConfig.slug)) {
    add("pass", "Expo slug is App Store-shaped", publicConfig.slug)
  } else {
    add("fail", "Expo slug is App Store-shaped", `Current value: ${publicConfig.slug || "<missing>"}`)
  }

  if (isSemver(publicConfig.version)) {
    add("pass", "Expo marketing version is set", publicConfig.version)
  } else {
    add("fail", "Expo marketing version is set", `Current value: ${publicConfig.version || "<missing>"}`)
  }

  if (publicConfig.orientation === "portrait") {
    add("pass", "Expo orientation is locked to portrait")
  } else {
    add("warn", "Expo orientation is locked to portrait", `Current value: ${publicConfig.orientation || "<missing>"}`)
  }

  if (publicConfig.ios?.supportsTablet === true) {
    add("warn", "iPad support is enabled", "Prepare iPad screenshots or disable tablet support before submission.")
  } else {
    add("pass", "iPad support decision is explicit", String(publicConfig.ios?.supportsTablet))
  }

  if (isBundleIdentifier(publicConfig.ios?.bundleIdentifier)) {
    add("pass", "Expo iOS bundle identifier is valid", publicConfig.ios.bundleIdentifier)
  } else {
    add("fail", "Expo iOS bundle identifier is valid", `Current value: ${publicConfig.ios?.bundleIdentifier || "<missing>"}`)
  }

  if (publicConfig.ios?.bundleIdentifier === targetBundleIdentifier) {
    add("pass", "Expo iOS bundle identifier matches App Store target", targetBundleIdentifier)
  } else {
    add("fail", "Expo iOS bundle identifier matches App Store target", `${publicConfig.ios?.bundleIdentifier || "<missing>"} !== ${targetBundleIdentifier}`)
  }

  if (studioSubdomain === targetSubdomain) {
    add("pass", "Expo studio subdomain matches App Store target", studioSubdomain)
  } else {
    add("fail", "Expo studio subdomain matches App Store target", `${studioSubdomain || "<missing>"} !== ${targetSubdomain}`)
  }

  if (isHttpsUrl(apiBaseUrl)) {
    add("pass", "Expo API base URL is HTTPS", apiBaseUrl)
  } else {
    add("fail", "Expo API base URL is HTTPS", `Current value: ${apiBaseUrl || "<missing>"}`)
  }

  if (isHexColor(primaryColor)) {
    add("pass", "Expo primary color is a hex token", primaryColor)
  } else {
    add("fail", "Expo primary color is a hex token", `Current value: ${primaryColor || "<missing>"}`)
  }

  for (const requiredPlugin of ["expo-router", "expo-secure-store", "expo-splash-screen"]) {
    if (names.includes(requiredPlugin)) {
      add("pass", `Expo plugin configured: ${requiredPlugin}`)
    } else {
      add("fail", `Expo plugin configured: ${requiredPlugin}`)
    }
  }

  if (names.includes("expo-notifications")) {
    add("pass", "Expo notifications plugin is configured")
    if (expoProjectId) {
      add("pass", "Expo project ID is configured for push builds", expoProjectId)
    } else {
      add("fail", "Expo project ID is configured for push builds", "Set APP_STORE_MOBILE_EXPO_PROJECT_ID or EXPO_PROJECT_ID before production push/TestFlight.")
    }
  } else {
    add("warn", "Expo notifications plugin is configured", "Push notifications are not included in this Expo build.")
  }

  for (const [label, assetPath, expectedWidth, expectedHeight] of [
    ["Expo app icon", publicConfig.icon, 1024, 1024],
    ["Expo splash image", publicConfig.plugins?.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen")?.[1]?.image, 1024, 1024],
  ]) {
    const resolvedPath = path.resolve(mobileRoot, assetPath || "")
    if (!assetPath || !fs.existsSync(resolvedPath)) {
      add("fail", `${label} exists`, assetPath || "<missing>")
      continue
    }

    try {
      const { width, height } = imageSize(resolvedPath)
      if (width === expectedWidth && height === expectedHeight) {
        add("pass", `${label} has expected dimensions`, `${width}x${height}`)
      } else {
        add("fail", `${label} has expected dimensions`, `${width}x${height}, expected ${expectedWidth}x${expectedHeight}`)
      }
    } catch (error) {
      add("fail", `${label} dimensions can be inspected`, error instanceof Error ? error.message : String(error))
    }
  }
}

if (introspectConfig) {
  const infoPlist = introspectConfig.ios?.infoPlist || introspectConfig._internal?.modResults?.ios?.infoPlist || {}
  const entitlements = introspectConfig.ios?.entitlements || introspectConfig._internal?.modResults?.ios?.entitlements || {}

  if (infoPlist.CFBundleShortVersionString === publicConfig?.version) {
    add("pass", "Expo iOS Info.plist marketing version matches config", infoPlist.CFBundleShortVersionString)
  } else {
    add("fail", "Expo iOS Info.plist marketing version matches config", `${infoPlist.CFBundleShortVersionString || "<missing>"} !== ${publicConfig?.version || "<missing>"}`)
  }

  if (/^[1-9]\d*$/.test(String(infoPlist.CFBundleVersion || ""))) {
    add("pass", "Expo iOS build number is set", String(infoPlist.CFBundleVersion))
  } else {
    add("fail", "Expo iOS build number is set", `Current value: ${infoPlist.CFBundleVersion || "<missing>"}`)
  }

  if (infoPlist.ITSAppUsesNonExemptEncryption === false) {
    add("pass", "Expo iOS export compliance flag is set", "ITSAppUsesNonExemptEncryption=false")
  } else {
    add("fail", "Expo iOS export compliance flag is set", `Current value: ${String(infoPlist.ITSAppUsesNonExemptEncryption)}`)
  }

  if (String(infoPlist.CFBundleDisplayName || "") === publicConfig?.name) {
    add("pass", "Expo iOS display name matches config", infoPlist.CFBundleDisplayName)
  } else {
    add("fail", "Expo iOS display name matches config", `${infoPlist.CFBundleDisplayName || "<missing>"} !== ${publicConfig?.name || "<missing>"}`)
  }

  if (infoPlist.NSFaceIDUsageDescription) {
    add("warn", "Face ID usage description is present", "SecureStore adds this; confirm whether biometric prompts appear in the release build.")
  }

  if (entitlements["aps-environment"] === "production") {
    add("pass", "Expo iOS production push entitlement is present", entitlements["aps-environment"])
  } else if (entitlements["aps-environment"]) {
    add("warn", "Expo iOS push entitlement is present", `${entitlements["aps-environment"]}; verify production APNs entitlement in the EAS/TestFlight archive.`)
  } else if (pluginNames(publicConfig || {}).includes("expo-notifications")) {
    add("fail", "Expo iOS push entitlement is present", "expo-notifications is configured but aps-environment was not generated.")
  }
}

if (hasFlag("allow-external-missing")) {
  for (const check of checks) {
    if (
      check.status === "fail" &&
      /Expo project ID|iPad support/.test(check.label)
    ) {
      check.status = "warn"
    }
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
