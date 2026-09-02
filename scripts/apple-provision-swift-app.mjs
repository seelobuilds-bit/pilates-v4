#!/usr/bin/env node

import crypto from "node:crypto"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const repoRoot = process.cwd()
const catalogPath = path.join(repoRoot, "ios-swift", "release-catalog.json")
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"))

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return ""
  const value = process.argv[index + 1]
  return value && !value.startsWith("--") ? value : ""
}

const studioKey = arg("studio")
const apply = process.argv.includes("--apply")
const createProfile = process.argv.includes("--profile")
const createVersion = process.argv.includes("--version")
const alignVersion = process.argv.includes("--align-version")
const auditVersions = process.argv.includes("--audit-versions")
const failedUploadToDelete = arg("delete-failed-upload")
const release = catalog.releases?.[studioKey]

if (!release || !["reformed", "riverflow"].includes(studioKey)) {
  throw new Error("Pass an exact release target with --studio reformed|riverflow")
}

const keyId = String(process.env.ASC_KEY_ID || "").trim()
const issuerId = String(process.env.ASC_ISSUER_ID || "").trim()
const privateKeyPath = String(process.env.ASC_PRIVATE_KEY_PATH || "").trim()
const certificateId = String(process.env.ASC_DISTRIBUTION_CERTIFICATE_ID || "").trim()

for (const [label, value] of [
  ["ASC_KEY_ID", keyId],
  ["ASC_ISSUER_ID", issuerId],
  ["ASC_PRIVATE_KEY_PATH", privateKeyPath],
]) {
  if (!value) throw new Error(`${label} is required`)
}
if (!fs.existsSync(privateKeyPath)) {
  throw new Error("ASC_PRIVATE_KEY_PATH does not exist")
}
if (createProfile && !certificateId) {
  throw new Error("ASC_DISTRIBUTION_CERTIFICATE_ID is required with --profile")
}

function base64url(value) {
  return Buffer.from(value).toString("base64url")
}

function token() {
  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }))
  const payload = base64url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 900, aud: "appstoreconnect-v1" }))
  const unsigned = `${header}.${payload}`
  const signature = crypto.sign("sha256", Buffer.from(unsigned), {
    key: fs.readFileSync(privateKeyPath, "utf8"),
    dsaEncoding: "ieee-p1363",
  })
  return `${unsigned}.${signature.toString("base64url")}`
}

async function request(apiPath, { method = "GET", body } = {}) {
  const response = await fetch(`https://api.appstoreconnect.apple.com${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token()}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const details = Array.isArray(payload?.errors)
      ? payload.errors.map((error) => `${error.code || response.status}: ${error.detail || error.title || "Request failed"}`).join("; ")
      : `HTTP ${response.status}`
    throw new Error(`${method} ${apiPath} failed: ${details}`)
  }
  return payload
}

function profileHasApplePayMerchant(profile, merchantIdentifier) {
  if (!profile.attributes?.profileContent) return false
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "current-profile-audit-"))
  const profilePath = path.join(temporaryDirectory, "profile.mobileprovision")
  const plistPath = path.join(temporaryDirectory, "profile.plist")
  try {
    fs.writeFileSync(
      profilePath,
      Buffer.from(profile.attributes.profileContent, "base64"),
      { mode: 0o600 },
    )
    execFileSync("security", ["cms", "-D", "-i", profilePath, "-o", plistPath])
    const raw = execFileSync(
      "plutil",
      [
        "-extract",
        "Entitlements",
        "json",
        "-o",
        "-",
        plistPath,
      ],
      { encoding: "utf8" },
    )
    const entitlements = JSON.parse(raw)
    const merchantIdentifiers = entitlements?.["com.apple.developer.in-app-payments"]
    return Array.isArray(merchantIdentifiers) && merchantIdentifiers.includes(merchantIdentifier)
  } catch {
    return false
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true })
  }
}

async function ensureBundleId() {
  const query = new URLSearchParams({ "filter[identifier]": release.bundleIdentifier, limit: "20" })
  const existing = await request(`/v1/bundleIds?${query}`)
  if (existing.data?.length > 1) {
    throw new Error(`Apple returned multiple bundle IDs for ${release.bundleIdentifier}`)
  }
  if (existing.data?.[0]) {
    const bundle = existing.data[0]
    if (!["IOS", "UNIVERSAL"].includes(bundle.attributes?.platform)) {
      throw new Error(`${release.bundleIdentifier} exists for unsupported platform ${bundle.attributes?.platform}`)
    }
    console.log(`PASS bundle ID exists: ${release.bundleIdentifier} (${bundle.id})`)
    return bundle
  }
  if (!apply) {
    console.log(`WOULD_CREATE bundle ID: ${release.bundleIdentifier}`)
    return null
  }
  const created = await request("/v1/bundleIds", {
    method: "POST",
    body: {
      data: {
        type: "bundleIds",
        attributes: {
          identifier: release.bundleIdentifier,
          name: `${release.runtimeDisplayName} iOS App`,
          platform: "IOS",
        },
      },
    },
  })
  console.log(`CREATED bundle ID: ${release.bundleIdentifier} (${created.data.id})`)
  return created.data
}

async function inspectAppRecord() {
  const query = new URLSearchParams({ "filter[bundleId]": release.bundleIdentifier, limit: "20" })
  const apps = await request(`/v1/apps?${query}`)
  const app = apps.data?.find((item) => item.attributes?.bundleId === release.bundleIdentifier) || apps.data?.[0]
  if (!app) {
    console.log(`ACTION_REQUIRED App Store app record: ${release.bundleIdentifier}`)
    return null
  }
  console.log(`PASS App Store app exists: ${app.attributes?.name || release.displayName} (${app.id})`)
  return app
}

async function auditVersion(version) {
  const versionId = encodeURIComponent(version.id)
  const localizations = await request(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations?limit=200`)
  const buildRelationship = await request(`/v1/appStoreVersions/${versionId}/relationships/build`)
  let reviewDetail = null
  try {
    reviewDetail = await request(`/v1/appStoreVersions/${versionId}/appStoreReviewDetail`)
  } catch (error) {
    if (!String(error?.message || error).includes("HTTP 404")) throw error
  }
  console.log(
    `AUDIT version ${version.attributes?.versionString || "unknown"}: ${localizations.data?.length || 0} localizations, build ${buildRelationship.data?.id || "none"}`,
  )
  console.log(
    `AUDIT release settings: copyright ${version.attributes?.copyright ? "set" : "missing"}; release type ${version.attributes?.releaseType || "missing"}; IDFA ${version.attributes?.usesIdfa === true ? "yes" : "no"}`,
  )
  const review = reviewDetail?.data?.attributes
  const contactComplete = Boolean(review?.contactFirstName && review?.contactLastName && review?.contactEmail && review?.contactPhone)
  console.log(
    `AUDIT review details: ${review ? "present" : "missing"}; contact ${contactComplete ? "complete" : "incomplete"}; notes ${review?.notes ? "set" : "missing"}; demo account ${review?.demoAccountRequired && review?.demoAccountName && review?.demoAccountPassword ? "complete" : "incomplete"}`,
  )
  for (const localization of localizations.data || []) {
    const populatedFields = ["description", "keywords", "marketingUrl", "promotionalText", "supportUrl", "whatsNew"]
      .filter((field) => String(localization.attributes?.[field] || "").trim())
    const screenshotSets = await request(
      `/v1/appStoreVersionLocalizations/${encodeURIComponent(localization.id)}/appScreenshotSets?limit=200`,
    )
    let screenshotCount = 0
    const screenshotTypes = []
    for (const screenshotSet of screenshotSets.data || []) {
      const screenshots = await request(
        `/v1/appScreenshotSets/${encodeURIComponent(screenshotSet.id)}/appScreenshots?limit=200`,
      )
      screenshotCount += screenshots.data?.length || 0
      screenshotTypes.push(`${screenshotSet.attributes?.screenshotDisplayType || "unknown"}:${screenshots.data?.length || 0}`)
    }
    console.log(
      `AUDIT localization ${localization.attributes?.locale || localization.id}: fields ${populatedFields.join(",") || "none"}; screenshot sets ${screenshotSets.data?.length || 0}; screenshots ${screenshotCount}; types ${screenshotTypes.join(",") || "none"}`,
    )
    console.log(
      `AUDIT URLs marketing ${localization.attributes?.marketingUrl || "none"}; support ${localization.attributes?.supportUrl || "none"}`,
    )
  }
}

async function inspectReleaseState(app) {
  if (!app) return null

  if (auditVersions) {
    const appInfos = await request(`/v1/apps/${encodeURIComponent(app.id)}/appInfos?limit=200`)
    const appInfo = appInfos.data?.find((item) => item.attributes?.appStoreState === "PREPARE_FOR_SUBMISSION")
      || appInfos.data?.[0]
    if (appInfo) {
      const declaration = await request(`/v1/appInfos/${encodeURIComponent(appInfo.id)}/ageRatingDeclaration`)
      const rating = declaration.data?.attributes || {}
      const capabilityFields = [
        "healthOrWellnessTopics",
        "messagingAndChat",
        "userGeneratedContent",
        "socialMedia",
        "socialMediaAgeRestricted",
        "ageAssurance",
        "unrestrictedWebAccess",
        "advertising",
      ]
      console.log(
        `AUDIT age-rating capabilities: ${capabilityFields.map((field) => `${field}=${rating[field] === undefined || rating[field] === null ? "missing" : rating[field]}`).join("; ")}`,
      )
    } else {
      console.log("AUDIT age rating: app information missing")
    }
  }

  const uploadQuery = new URLSearchParams({
    "filter[cfBundleShortVersionString]": String(release.marketingVersion),
    "filter[cfBundleVersion]": String(release.buildNumber),
    "filter[platform]": "IOS",
    limit: "20",
    sort: "-uploadedDate",
  })
  const buildUploads = await request(`/v1/apps/${encodeURIComponent(app.id)}/buildUploads?${uploadQuery}`)
  for (const upload of buildUploads.data || []) {
    const state = upload.attributes?.state?.state || upload.attributes?.state || "UNKNOWN"
    const errors = upload.attributes?.state?.errors?.length || 0
    const warnings = upload.attributes?.state?.warnings?.length || 0
    console.log(`INFO build upload ${release.marketingVersion} (${release.buildNumber}): ${state}, ${errors} errors, ${warnings} warnings (${upload.id})`)
  }
  if (!(buildUploads.data || []).length) {
    const recentUploads = await request(`/v1/apps/${encodeURIComponent(app.id)}/buildUploads?limit=10&sort=-uploadedDate`)
    for (const upload of recentUploads.data || []) {
      const state = upload.attributes?.state?.state || upload.attributes?.state || "UNKNOWN"
      console.log(
        `INFO recent build upload ${upload.attributes?.cfBundleShortVersionString || "?"} (${upload.attributes?.cfBundleVersion || "?"}): ${state} (${upload.id})`,
      )
    }
  }

  const buildQuery = new URLSearchParams({
    "filter[app]": app.id,
    "filter[version]": String(release.buildNumber),
    limit: "20",
  })
  const builds = await request(`/v1/builds?${buildQuery}`)
  const matchingBuild = builds.data?.find((item) => item.attributes?.version === String(release.buildNumber))
  if (matchingBuild) {
    console.log(
      `PASS App Store build ${release.buildNumber}: ${matchingBuild.attributes?.processingState || "UNKNOWN"} (${matchingBuild.id})`,
    )
  } else {
    console.log(`WAIT App Store build ${release.buildNumber}: not visible yet`)
  }

  const versionQuery = new URLSearchParams({
    "filter[platform]": "IOS",
    "filter[versionString]": String(release.marketingVersion),
    limit: "20",
  })
  const versions = await request(`/v1/apps/${encodeURIComponent(app.id)}/appStoreVersions?${versionQuery}`)
  const matchingVersion = versions.data?.find(
    (item) => item.attributes?.versionString === String(release.marketingVersion),
  )
  if (matchingVersion) {
    console.log(
      `PASS App Store version ${release.marketingVersion}: ${matchingVersion.attributes?.appStoreState || "UNKNOWN"} (${matchingVersion.id})`,
    )
    if (auditVersions) await auditVersion(matchingVersion)
  } else {
    const allVersions = await request(
      `/v1/apps/${encodeURIComponent(app.id)}/appStoreVersions?${new URLSearchParams({ "filter[platform]": "IOS", limit: "200" })}`,
    )
    for (const version of allVersions.data || []) {
      console.log(
        `INFO existing App Store version ${version.attributes?.versionString || "unknown"}: ${version.attributes?.appStoreState || "UNKNOWN"} (${version.id})`,
      )
      if (auditVersions) await auditVersion(version)
    }
    const editableVersions = (allVersions.data || []).filter(
      (version) => version.attributes?.appStoreState === "PREPARE_FOR_SUBMISSION",
    )
    if (alignVersion && editableVersions.length === 1) {
      const editableVersion = editableVersions[0]
      if (!apply) {
        console.log(
          `WOULD_UPDATE App Store version ${editableVersion.attributes?.versionString || "unknown"} to ${release.marketingVersion}`,
        )
        return null
      }
      const updated = await request(`/v1/appStoreVersions/${encodeURIComponent(editableVersion.id)}`, {
        method: "PATCH",
        body: {
          data: {
            type: "appStoreVersions",
            id: editableVersion.id,
            attributes: { versionString: String(release.marketingVersion) },
          },
        },
      })
      console.log(
        `UPDATED App Store version ${editableVersion.attributes?.versionString || "unknown"} to ${release.marketingVersion}: ${updated.data.id}`,
      )
      return updated.data
    }
    if (alignVersion && editableVersions.length !== 1) {
      throw new Error(
        `Refusing to align ${studioKey}: expected one editable App Store version, found ${editableVersions.length}`,
      )
    }
    if (!createVersion) {
      console.log(`ACTION_REQUIRED App Store version ${release.marketingVersion}: create version record`)
    } else if (!apply) {
      console.log(`WOULD_CREATE App Store version ${release.marketingVersion}`)
    } else {
      const created = await request("/v1/appStoreVersions", {
        method: "POST",
        body: {
          data: {
            type: "appStoreVersions",
            attributes: {
              platform: "IOS",
              versionString: String(release.marketingVersion),
            },
            relationships: {
              app: { data: { type: "apps", id: app.id } },
            },
          },
        },
      })
      console.log(`CREATED App Store version ${release.marketingVersion}: ${created.data.id}`)
      return created.data
    }
  }
  return matchingVersion || null
}

async function deleteFailedBuildUpload(app) {
  if (!failedUploadToDelete) return
  const uploads = await request(`/v1/apps/${encodeURIComponent(app.id)}/buildUploads?limit=200`)
  const upload = (uploads.data || []).find((item) => item.id === failedUploadToDelete)
  if (!upload) throw new Error(`${failedUploadToDelete} is not a build upload for ${release.bundleIdentifier}`)
  const state = upload.attributes?.state?.state || upload.attributes?.state
  if (state !== "FAILED") {
    throw new Error(`Refusing to delete build upload ${failedUploadToDelete} because its state is ${state || "UNKNOWN"}, not FAILED`)
  }
  if (String(upload.attributes?.cfBundleVersion) !== String(release.buildNumber)) {
    throw new Error(`Refusing to delete build upload ${failedUploadToDelete} because its build number is not ${release.buildNumber}`)
  }
  if (!apply) {
    console.log(
      `WOULD_DELETE failed build upload ${upload.attributes?.cfBundleShortVersionString || "?"} (${upload.attributes?.cfBundleVersion || "?"}): ${upload.id}`,
    )
    return
  }
  await request(`/v1/buildUploads/${encodeURIComponent(upload.id)}`, { method: "DELETE" })
  console.log(`DELETED failed build upload: ${upload.id}`)
}

async function ensureProfile(bundle) {
  if (!createProfile) return null
  if (!bundle) {
    console.log("SKIP profile until the bundle ID is created")
    return null
  }
  const certificate = await request(`/v1/certificates/${encodeURIComponent(certificateId)}`)
  const certificateType = certificate.data?.attributes?.certificateType
  if (!["DISTRIBUTION", "IOS_DISTRIBUTION"].includes(certificateType)) {
    throw new Error(`${certificateId} has unsupported certificate type ${certificateType || "missing"}`)
  }
  const expiresAt = Date.parse(certificate.data.attributes.expirationDate)
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error(`${certificateId} is expired`)
  }
  console.log(`PASS distribution certificate is active: ${certificateId}`)

  const profiles = await request(`/v1/bundleIds/${encodeURIComponent(bundle.id)}/profiles?limit=200`)
  const activeProfiles = (profiles.data || []).filter((profile) =>
    profile.attributes?.profileType === "IOS_APP_STORE" &&
    profile.attributes?.profileState === "ACTIVE"
  )
  let profile = null
  for (const candidate of activeProfiles) {
    const hydrated = candidate.attributes?.profileContent
      ? candidate
      : (await request(`/v1/profiles/${encodeURIComponent(candidate.id)}`)).data
    if (profileHasApplePayMerchant(hydrated, release.applePayMerchantIdentifier)) {
      profile = hydrated
      break
    }
    console.log(
      `INFO ignoring App Store profile without Apple Pay merchant ${release.applePayMerchantIdentifier}: ${candidate.attributes?.name || candidate.id}`,
    )
  }
  if (!profile && !apply) {
    console.log(
      `WOULD_CREATE IOS_APP_STORE profile for ${release.bundleIdentifier} with ${release.applePayMerchantIdentifier}`,
    )
    return null
  }
  if (!profile) {
    const created = await request("/v1/profiles", {
      method: "POST",
      body: {
        data: {
          type: "profiles",
          attributes: {
          name: `Current ${release.runtimeDisplayName} Apple Pay ${new Date().toISOString().replace(/[:.]/g, "-")}`,
            profileType: "IOS_APP_STORE",
          },
          relationships: {
            bundleId: { data: { type: "bundleIds", id: bundle.id } },
            certificates: { data: [{ type: "certificates", id: certificateId }] },
          },
        },
      },
    })
    profile = created.data
    console.log(`CREATED App Store profile: ${profile.attributes.name} (${profile.id})`)
  } else {
    console.log(
      `PASS App Store profile includes ${release.applePayMerchantIdentifier}: ${profile.attributes.name} (${profile.id})`,
    )
  }

  if (!profile.attributes?.profileContent) {
    profile = (await request(`/v1/profiles/${encodeURIComponent(profile.id)}`)).data
  }
  const outputDirectory = path.join(repoRoot, "ios-swift", "Signing", studioKey)
  fs.mkdirSync(outputDirectory, { recursive: true })
  const outputPath = path.join(outputDirectory, `${studioKey}-app-store.mobileprovision`)
  fs.writeFileSync(outputPath, Buffer.from(profile.attributes.profileContent, "base64"), { mode: 0o600 })
  console.log(`WROTE provisioning profile: ${outputPath}`)
  return profile
}

const bundle = await ensureBundleId()
const app = await inspectAppRecord()
await inspectReleaseState(app)
await deleteFailedBuildUpload(app)
await ensureProfile(bundle)
console.log(`Mode: ${apply ? "apply" : "dry-run"}`)
