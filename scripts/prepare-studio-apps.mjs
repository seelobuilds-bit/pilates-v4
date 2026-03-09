#!/usr/bin/env node

import { spawnSync } from "node:child_process"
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

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    stdio: "inherit",
    env: process.env,
  })

  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

const manifestPath = getArg("manifest")
if (!manifestPath) {
  console.error("Usage: node scripts/prepare-studio-apps.mjs --manifest releases/<slug>/studio-onboarding-manifest.json [--apply-ios-config] [--dry-run]")
  process.exit(1)
}

const resolvedManifest = path.resolve(process.cwd(), manifestPath)
const dryRun = hasFlag("dry-run")

const assetArgs = ["scripts/materialize-studio-app-assets.mjs", "--manifest", resolvedManifest]
const mobileArgs = ["mobile/scripts/create-studio-variant.mjs", "--manifest", resolvedManifest]
const iosArgs = ["ios-swift/scripts/create-studio-native-config.mjs", "--manifest", resolvedManifest]
const briefArgs = ["scripts/generate-studio-release-brief.mjs", "--manifest", resolvedManifest]

if (dryRun) {
  assetArgs.push("--dry-run")
  mobileArgs.push("--dry-run")
  iosArgs.push("--dry-run")
  briefArgs.push("--dry-run")
}

if (hasFlag("apply-ios-config")) {
  iosArgs.push("--apply")
}

run("node", assetArgs)
run("node", mobileArgs)
run("node", iosArgs)
run("node", briefArgs)

console.log("\nStudio app prep complete.")
console.log(`- Manifest: ${resolvedManifest}`)
console.log("- Mobile app source assets materialized from shared config")
console.log("- React Android variant prepared from shared config")
console.log("- Swift iOS config plist prepared from shared config")
console.log("- Unified mobile release brief generated")
