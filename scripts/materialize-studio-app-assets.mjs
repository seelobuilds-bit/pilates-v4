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
  return JSON.parse(fs.readFileSync(resolvedPath, "utf8"))
}

function extensionFromUrl(url, fallback = ".png") {
  try {
    const ext = path.extname(new URL(url).pathname)
    return ext || fallback
  } catch {
    return fallback
  }
}

async function downloadFile(url, outPath) {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: ${response.status} ${response.statusText}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, bytes)
}

const manifestPath = getArg("manifest")
if (!manifestPath) {
  console.error("Usage: node scripts/materialize-studio-app-assets.mjs --manifest releases/<slug>/studio-onboarding-manifest.json [--outDir releases/<slug>/app-assets] [--dry-run]")
  process.exit(1)
}

const manifest = loadManifest(manifestPath)
const slug = manifest?.studio?.subdomain || ""
if (!slug) {
  console.error("Manifest is missing studio.subdomain")
  process.exit(1)
}

const outDir = getArg("outDir") || path.join(process.cwd(), "releases", slug, "app-assets")
const dryRun = hasFlag("dry-run")
const iconUrl = manifest?.appRelease?.iconUrl || ""
const splashImageUrl = manifest?.appRelease?.splashImageUrl || ""
const splashBackgroundColor = manifest?.appRelease?.splashBackgroundColor || "#f9f9f9"

const outputs = {
  slug,
  appDisplayName: manifest?.appRelease?.appDisplayName || manifest?.studio?.name || slug,
  icon: iconUrl
    ? {
        url: iconUrl,
        localPath: path.join(outDir, `app-icon${extensionFromUrl(iconUrl)}`),
      }
    : null,
  splash: splashImageUrl
    ? {
        url: splashImageUrl,
        localPath: path.join(outDir, `splash-image${extensionFromUrl(splashImageUrl)}`),
        backgroundColor: splashBackgroundColor,
      }
    : null,
}

if (dryRun) {
  console.log(`[dry-run] Would create ${outDir}`)
  if (outputs.icon) console.log(`[dry-run] Would download ${outputs.icon.url} -> ${outputs.icon.localPath}`)
  if (outputs.splash) console.log(`[dry-run] Would download ${outputs.splash.url} -> ${outputs.splash.localPath}`)
} else {
  fs.mkdirSync(outDir, { recursive: true })
  if (outputs.icon) {
    await downloadFile(outputs.icon.url, outputs.icon.localPath)
    console.log(`Downloaded ${outputs.icon.localPath}`)
  }
  if (outputs.splash) {
    await downloadFile(outputs.splash.url, outputs.splash.localPath)
    console.log(`Downloaded ${outputs.splash.localPath}`)
  }
  const manifestOut = path.join(outDir, "app-assets-manifest.json")
  fs.writeFileSync(manifestOut, JSON.stringify(outputs, null, 2))
  console.log(`Created ${manifestOut}`)
}
