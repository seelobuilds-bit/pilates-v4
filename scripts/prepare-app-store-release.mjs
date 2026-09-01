#!/usr/bin/env node

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const iosRoot = path.join(repoRoot, "ios-swift")
const releaseCatalog = JSON.parse(fs.readFileSync(path.join(iosRoot, "release-catalog.json"), "utf8"))
const metadataCatalog = JSON.parse(fs.readFileSync(path.join(iosRoot, "app-store-metadata.json"), "utf8"))

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return ""
  const value = process.argv[index + 1]
  return value && !value.startsWith("--") ? value : ""
}

const studioKey = arg("studio")
const apply = process.argv.includes("--apply")
const uploadScreenshots = process.argv.includes("--screenshots")
const prepareReview = process.argv.includes("--review")
const attachBuild = process.argv.includes("--attach-build")
const copyAgeRating = process.argv.includes("--copy-age-rating")
const refreshAgeRating = process.argv.includes("--refresh-age-rating")
const release = releaseCatalog.releases?.[studioKey]
const metadata = metadataCatalog.releases?.[studioKey]

if (!release || !metadata || !["reformed", "riverflow"].includes(studioKey)) {
  throw new Error("Pass an exact release target with --studio reformed|riverflow")
}
if (!release.appStoreConnectAppId) {
  throw new Error(`${studioKey} does not have an App Store Connect app ID in ios-swift/release-catalog.json`)
}

const keyId = String(process.env.ASC_KEY_ID || "").trim()
const issuerId = String(process.env.ASC_ISSUER_ID || "").trim()
const privateKeyPath = String(process.env.ASC_PRIVATE_KEY_PATH || "").trim()
if (!keyId || !issuerId || !privateKeyPath || !fs.existsSync(privateKeyPath)) {
  throw new Error("ASC_KEY_ID, ASC_ISSUER_ID, and an existing ASC_PRIVATE_KEY_PATH are required")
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

async function request(apiPath, { method = "GET", body, allowNotFound = false } = {}) {
  const response = await fetch(`https://api.appstoreconnect.apple.com${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token()}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (allowNotFound && response.status === 404) return null
  if (response.status === 204) return null
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const details = Array.isArray(payload?.errors)
      ? payload.errors.map((error) => `${error.code || response.status}: ${error.detail || error.title || "Request failed"}`).join("; ")
      : `HTTP ${response.status}`
    throw new Error(`${method} ${apiPath} failed: ${details}`)
  }
  return payload
}

function updateRequest(type, id, attributes, relationships) {
  return {
    data: {
      type,
      id,
      ...(attributes ? { attributes } : {}),
      ...(relationships ? { relationships } : {}),
    },
  }
}

async function findVersion() {
  const query = new URLSearchParams({
    "filter[platform]": "IOS",
    "filter[versionString]": String(release.marketingVersion),
    limit: "20",
  })
  const versions = await request(`/v1/apps/${encodeURIComponent(release.appStoreConnectAppId)}/appStoreVersions?${query}`)
  const version = versions.data?.find((item) => item.attributes?.versionString === String(release.marketingVersion))
  if (!version) throw new Error(`App Store version ${release.marketingVersion} does not exist for ${studioKey}`)
  console.log(`PASS App Store version: ${release.marketingVersion} (${version.id})`)
  return version
}

async function ensureVersionSettings(version) {
  const settings = metadata.releaseSettings
  if (!settings) return
  if (!apply) {
    console.log(`WOULD_UPDATE App Store version release settings for ${studioKey}`)
    return
  }
  await request(`/v1/appStoreVersions/${encodeURIComponent(version.id)}`, {
    method: "PATCH",
    body: updateRequest("appStoreVersions", version.id, settings),
  })
  console.log(
    `UPDATED App Store version release settings: ${settings.releaseType}; copyright set; IDFA ${settings.usesIdfa ? "yes" : "no"}`,
  )
}

async function ensureAppSettings() {
  const settings = metadata.appSettings
  if (!settings) return
  if (!apply) {
    console.log(`WOULD_UPDATE App Store app settings for ${studioKey}`)
    return
  }
  await request(`/v1/apps/${encodeURIComponent(release.appStoreConnectAppId)}`, {
    method: "PATCH",
    body: updateRequest("apps", release.appStoreConnectAppId, settings),
  })
  console.log(`UPDATED App Store app settings: ${settings.contentRightsDeclaration}`)
}

async function ensureVersionLocalization(version) {
  const localizations = await request(`/v1/appStoreVersions/${encodeURIComponent(version.id)}/appStoreVersionLocalizations?limit=200`)
  let localization = localizations.data?.find((item) => item.attributes?.locale === metadata.locale)
  const versionMetadata = { ...metadata.version }
  if (String(release.marketingVersion) === "1.0.0") delete versionMetadata.whatsNew
  const attributes = { locale: metadata.locale, ...versionMetadata }
  if (localization) {
    if (apply) {
      await request(`/v1/appStoreVersionLocalizations/${encodeURIComponent(localization.id)}`, {
        method: "PATCH",
        body: updateRequest("appStoreVersionLocalizations", localization.id, versionMetadata),
      })
      console.log(`UPDATED ${metadata.locale} version metadata`)
    } else {
      console.log(`WOULD_UPDATE ${metadata.locale} version metadata`)
    }
    return localization
  }
  if (!apply) {
    console.log(`WOULD_CREATE ${metadata.locale} version localization`)
    return null
  }
  const created = await request("/v1/appStoreVersionLocalizations", {
    method: "POST",
    body: {
      data: {
        type: "appStoreVersionLocalizations",
        attributes,
        relationships: {
          appStoreVersion: { data: { type: "appStoreVersions", id: version.id } },
        },
      },
    },
  })
  localization = created.data
  console.log(`CREATED ${metadata.locale} version localization (${localization.id})`)
  return localization
}

async function findEditableAppInfo(appId = release.appStoreConnectAppId) {
  const appInfos = await request(`/v1/apps/${encodeURIComponent(appId)}/appInfos?limit=200`)
  const editable = appInfos.data?.find((item) => item.attributes?.appStoreState === "PREPARE_FOR_SUBMISSION")
    || appInfos.data?.find((item) => item.attributes?.state === "PREPARE_FOR_SUBMISSION")
    || appInfos.data?.[0]
  if (!editable) throw new Error(`No editable App Info exists for app ${appId}`)
  return editable
}

async function ensureAppInfo() {
  const appInfo = await findEditableAppInfo()
  const localizations = await request(`/v1/appInfos/${encodeURIComponent(appInfo.id)}/appInfoLocalizations?limit=50`)
  const localization = localizations.data?.find((item) => item.attributes?.locale === metadata.locale)
  if (localization) {
    const changedAttributes = Object.fromEntries(
      Object.entries(metadata.appInfo).filter(
        ([key, value]) => localization.attributes?.[key] !== value,
      ),
    )
    if (Object.keys(changedAttributes).length === 0) {
      console.log(`PASS ${metadata.locale} app information is already current`)
    } else if (apply) {
      await request(`/v1/appInfoLocalizations/${encodeURIComponent(localization.id)}`, {
        method: "PATCH",
        body: updateRequest("appInfoLocalizations", localization.id, changedAttributes),
      })
      console.log(`UPDATED ${metadata.locale} app information`)
    } else {
      console.log(
        `WOULD_UPDATE ${metadata.locale} app information: ${Object.keys(changedAttributes).join(", ")}`,
      )
    }
  } else if (apply) {
    await request("/v1/appInfoLocalizations", {
      method: "POST",
      body: {
        data: {
          type: "appInfoLocalizations",
          attributes: { locale: metadata.locale, ...metadata.appInfo },
          relationships: { appInfo: { data: { type: "appInfos", id: appInfo.id } } },
        },
      },
    })
    console.log(`CREATED ${metadata.locale} app information`)
  } else {
    console.log(`WOULD_CREATE ${metadata.locale} app information`)
  }

  const primaryCategory = await request(
    `/v1/appInfos/${encodeURIComponent(appInfo.id)}/relationships/primaryCategory`,
  )
  if (primaryCategory?.data?.id === metadata.primaryCategory) {
    console.log(`PASS primary category is already current: ${metadata.primaryCategory}`)
  } else if (apply) {
    await request(`/v1/appInfos/${encodeURIComponent(appInfo.id)}`, {
      method: "PATCH",
      body: updateRequest("appInfos", appInfo.id, null, {
        primaryCategory: { data: { type: "appCategories", id: metadata.primaryCategory } },
      }),
    })
    console.log(`UPDATED primary category: ${metadata.primaryCategory}`)
  } else {
    console.log(`WOULD_UPDATE primary category: ${metadata.primaryCategory}`)
  }
  return appInfo
}

async function copyReformedAgeRating(targetAppInfo) {
  if (!copyAgeRating || studioKey === "reformed") return
  const sourceAppInfo = await findEditableAppInfo(releaseCatalog.releases.reformed.appStoreConnectAppId)
  const source = await request(`/v1/appInfos/${encodeURIComponent(sourceAppInfo.id)}/ageRatingDeclaration`)
  const target = await request(`/v1/appInfos/${encodeURIComponent(targetAppInfo.id)}/ageRatingDeclaration`)
  if (!source?.data || !target?.data) throw new Error("Could not resolve source and target age-rating declarations")
  if (!apply) {
    console.log("WOULD_COPY Reformed age-rating answers to Riverflow")
    return
  }
  await request(`/v1/ageRatingDeclarations/${encodeURIComponent(target.data.id)}`, {
    method: "PATCH",
    body: updateRequest(
      "ageRatingDeclarations",
      target.data.id,
      Object.fromEntries(
        Object.entries(source.data.attributes).filter(
          ([key, value]) => value !== null && !["ageRatingOverride", "ageRatingOverrideV2"].includes(key),
        ),
      ),
    ),
  })
  console.log("COPIED Reformed age-rating answers to Riverflow")
}

async function ensureCurrentAgeRating(appInfo) {
  if (!refreshAgeRating) return
  const declaration = await request(`/v1/appInfos/${encodeURIComponent(appInfo.id)}/ageRatingDeclaration`)
  if (!declaration?.data) throw new Error(`Could not resolve the ${studioKey} age-rating declaration`)
  if (
    declaration.data.attributes?.socialMedia === false &&
    declaration.data.attributes?.socialMediaAgeRestricted === false
  ) {
    console.log("PASS current social-media age-rating answers are already set")
    return
  }
  if (!apply) {
    console.log("WOULD_SET current social-media age-rating answers: no social media; no under-13 social-media mode")
    return
  }
  await request(`/v1/ageRatingDeclarations/${encodeURIComponent(declaration.data.id)}`, {
    method: "PATCH",
    body: updateRequest("ageRatingDeclarations", declaration.data.id, {
      socialMedia: false,
      socialMediaAgeRestricted: false,
    }),
  })
  console.log("UPDATED current social-media age-rating answers")
}

async function attachReleaseBuild(version) {
  if (!attachBuild) return
  const query = new URLSearchParams({
    "filter[app]": release.appStoreConnectAppId,
    "filter[version]": String(release.buildNumber),
    limit: "20",
  })
  const builds = await request(`/v1/builds?${query}`)
  const build = builds.data?.find((item) => item.attributes?.version === String(release.buildNumber))
  if (!build) throw new Error(`Build ${release.buildNumber} is not visible in App Store Connect yet`)
  if (build.attributes?.processingState !== "VALID") {
    throw new Error(`Build ${release.buildNumber} is ${build.attributes?.processingState || "UNKNOWN"}, not VALID`)
  }
  if (!apply) {
    console.log(`WOULD_ATTACH build ${release.buildNumber} (${build.id})`)
    return
  }
  await request(`/v1/appStoreVersions/${encodeURIComponent(version.id)}/relationships/build`, {
    method: "PATCH",
    body: { data: { type: "builds", id: build.id } },
  })
  console.log(`ATTACHED build ${release.buildNumber} (${build.id})`)
}

async function uploadAsset(filePath, screenshotSetId) {
  const file = fs.readFileSync(filePath)
  const reservation = await request("/v1/appScreenshots", {
    method: "POST",
    body: {
      data: {
        type: "appScreenshots",
        attributes: { fileName: path.basename(filePath), fileSize: file.length },
        relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: screenshotSetId } } },
      },
    },
  })
  const screenshot = reservation.data
  for (const operation of screenshot.attributes?.uploadOperations || []) {
    const offset = Number(operation.offset || 0)
    const length = Number(operation.length || 0)
    const headers = Object.fromEntries((operation.requestHeaders || []).map((header) => [header.name, header.value]))
    const response = await fetch(operation.url, {
      method: operation.method || "PUT",
      headers,
      body: file.subarray(offset, offset + length),
    })
    if (!response.ok) throw new Error(`Screenshot upload operation failed with HTTP ${response.status}`)
  }
  await request(`/v1/appScreenshots/${encodeURIComponent(screenshot.id)}`, {
    method: "PATCH",
    body: updateRequest("appScreenshots", screenshot.id, { uploaded: true }),
  })
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const status = await request(`/v1/appScreenshots/${encodeURIComponent(screenshot.id)}`)
    const state = status.data?.attributes?.assetDeliveryState?.state
    if (state === "COMPLETE") return status.data
    if (state === "FAILED") {
      throw new Error(`Apple rejected screenshot ${path.basename(filePath)} during asset processing`)
    }
    await new Promise((resolve) => setTimeout(resolve, 5000))
  }
  throw new Error(`Screenshot ${path.basename(filePath)} did not finish processing within two minutes`)
}

async function backupScreenshots(screenshotSpec, screenshots) {
  if (!screenshots.length) return
  const backupDirectory = path.join(
    iosRoot,
    "releases",
    "app-store-backups",
    studioKey,
    release.marketingVersion,
    screenshotSpec.displayType,
  )
  fs.mkdirSync(backupDirectory, { recursive: true })
  const manifest = []
  for (const [index, screenshot] of screenshots.entries()) {
    const asset = screenshot.attributes?.imageAsset
    const templateUrl = String(asset?.templateUrl || "")
    if (!templateUrl || !asset?.width || !asset?.height) {
      throw new Error(`Cannot back up existing screenshot ${screenshot.id}: Apple did not return an image asset`)
    }
    const imageUrl = templateUrl
      .replaceAll("{w}", String(asset.width))
      .replaceAll("{h}", String(asset.height))
      .replaceAll("{f}", "png")
    const response = await fetch(imageUrl)
    if (!response.ok) {
      throw new Error(
        `Could not back up existing screenshot ${screenshot.id}: HTTP ${response.status}; template ${templateUrl}; attempted ${imageUrl}`,
      )
    }
    const fileName = `${String(index + 1).padStart(2, "0")}-${screenshot.id}.png`
    fs.writeFileSync(path.join(backupDirectory, fileName), Buffer.from(await response.arrayBuffer()))
    manifest.push({
      id: screenshot.id,
      fileName: screenshot.attributes?.fileName || null,
      sourceFileChecksum: screenshot.attributes?.sourceFileChecksum || null,
      width: asset.width,
      height: asset.height,
      backupFile: fileName,
    })
  }
  fs.writeFileSync(path.join(backupDirectory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`BACKED_UP ${screenshots.length} existing ${screenshotSpec.displayType} screenshots`)
}

async function replaceScreenshots(localization) {
  if (!uploadScreenshots) return
  if (!localization) throw new Error("Create the version localization before uploading screenshots")
  const existingSets = await request(
    `/v1/appStoreVersionLocalizations/${encodeURIComponent(localization.id)}/appScreenshotSets?limit=200`,
  )
  for (const screenshotSpec of release.screenshotSets || []) {
    const directory = path.join(iosRoot, screenshotSpec.path)
    const files = fs.readdirSync(directory)
      .filter((name) => name.toLowerCase().endsWith(".png"))
      .sort()
      .map((name) => path.join(directory, name))
    let screenshotSet = existingSets.data?.find(
      (item) => item.attributes?.screenshotDisplayType === screenshotSpec.displayType,
    )
    if (!apply) {
      console.log(`WOULD_REPLACE ${screenshotSpec.displayType} screenshots with ${files.length} checked assets`)
      continue
    }
    if (!screenshotSet) {
      const created = await request("/v1/appScreenshotSets", {
        method: "POST",
        body: {
          data: {
            type: "appScreenshotSets",
            attributes: { screenshotDisplayType: screenshotSpec.displayType },
            relationships: {
              appStoreVersionLocalization: {
                data: { type: "appStoreVersionLocalizations", id: localization.id },
              },
            },
          },
        },
      })
      screenshotSet = created.data
    }
    const currentScreenshots = await request(`/v1/appScreenshotSets/${encodeURIComponent(screenshotSet.id)}/appScreenshots?limit=200`)
    const currentByFileName = new Map(
      (currentScreenshots.data || []).map((item) => [item.attributes?.fileName, item]),
    )
    const uploaded = []
    for (const filePath of files) {
      const existingScreenshot = currentByFileName.get(path.basename(filePath))
      const screenshot = existingScreenshot || await uploadAsset(filePath, screenshotSet.id)
      uploaded.push(screenshot)
      console.log(`${existingScreenshot ? "REUSED" : "UPLOADED"} ${screenshotSpec.displayType}: ${path.basename(filePath)}`)
    }
    const oldScreenshots = (currentScreenshots.data || []).filter(
      (item) => !uploaded.some((uploadedItem) => uploadedItem.id === item.id),
    )
    await backupScreenshots(screenshotSpec, oldScreenshots)
    for (const oldScreenshot of oldScreenshots) {
      await request(`/v1/appScreenshots/${encodeURIComponent(oldScreenshot.id)}`, {
        method: "DELETE",
        allowNotFound: true,
      })
    }
    await request(`/v1/appScreenshotSets/${encodeURIComponent(screenshotSet.id)}/relationships/appScreenshots`, {
      method: "PATCH",
      body: { data: uploaded.map((item) => ({ type: "appScreenshots", id: item.id })) },
    })
    console.log(`REPLACED ${screenshotSpec.displayType} screenshot set with ${uploaded.length} assets`)
  }
}

async function readReviewCredentials() {
  const credentialsPath = path.join(iosRoot, "Signing", "review-clients.json")
  if (fs.existsSync(credentialsPath)) {
    const credentials = JSON.parse(fs.readFileSync(credentialsPath, "utf8"))
    const client = credentials.clients?.[studioKey]
    if (!client?.email || !client?.password) throw new Error(`Missing protected review client credentials for ${studioKey}`)
    return client
  }

  const versions = await request(
    `/v1/apps/${encodeURIComponent(release.appStoreConnectAppId)}/appStoreVersions?filter[platform]=IOS&limit=200`,
  )
  for (const priorVersion of versions.data || []) {
    const detail = await request(
      `/v1/appStoreVersions/${encodeURIComponent(priorVersion.id)}/appStoreReviewDetail`,
      { allowNotFound: true },
    )
    const attributes = detail?.data?.attributes
    if (attributes?.demoAccountName && attributes?.demoAccountPassword) {
      console.log("REUSED protected App Review demo access from an existing Apple version")
      return {
        email: attributes.demoAccountName,
        password: attributes.demoAccountPassword,
      }
    }
  }
  throw new Error(`Missing protected review client credentials for ${studioKey}`)
}

async function findReferenceReviewContact() {
  const envContact = {
    contactFirstName: process.env.ASC_REVIEW_CONTACT_FIRST_NAME,
    contactLastName: process.env.ASC_REVIEW_CONTACT_LAST_NAME,
    contactEmail: process.env.ASC_REVIEW_CONTACT_EMAIL,
    contactPhone: process.env.ASC_REVIEW_CONTACT_PHONE,
  }
  if (Object.values(envContact).every(Boolean)) return envContact

  const reformedAppId = releaseCatalog.releases.reformed.appStoreConnectAppId
  const versions = await request(`/v1/apps/${encodeURIComponent(reformedAppId)}/appStoreVersions?filter[platform]=IOS&limit=200`)
  for (const version of versions.data || []) {
    const detail = await request(`/v1/appStoreVersions/${encodeURIComponent(version.id)}/appStoreReviewDetail`, {
      allowNotFound: true,
    })
    const attributes = detail?.data?.attributes
    if (attributes?.contactFirstName && attributes?.contactLastName && attributes?.contactEmail && attributes?.contactPhone) {
      return {
        contactFirstName: attributes.contactFirstName,
        contactLastName: attributes.contactLastName,
        contactEmail: attributes.contactEmail,
        contactPhone: attributes.contactPhone,
      }
    }
  }
  throw new Error("No existing App Review contact was found; set the four ASC_REVIEW_CONTACT_* environment variables")
}

async function ensureReviewDetails(version) {
  if (!prepareReview) return
  const client = await readReviewCredentials()
  const contact = await findReferenceReviewContact()
  const attributes = {
    ...contact,
    demoAccountRequired: true,
    demoAccountName: client.email,
    demoAccountPassword: client.password,
    notes: metadata.reviewNotes,
  }
  const existing = await request(`/v1/appStoreVersions/${encodeURIComponent(version.id)}/appStoreReviewDetail`, {
    allowNotFound: true,
  })
  if (!apply) {
    console.log(`WOULD_${existing?.data ? "UPDATE" : "CREATE"} App Review details with protected ${studioKey} demo credentials`)
    return
  }
  if (existing?.data) {
    await request(`/v1/appStoreReviewDetails/${encodeURIComponent(existing.data.id)}`, {
      method: "PATCH",
      body: updateRequest("appStoreReviewDetails", existing.data.id, attributes),
    })
    console.log("UPDATED App Review details and demo access")
  } else {
    await request("/v1/appStoreReviewDetails", {
      method: "POST",
      body: {
        data: {
          type: "appStoreReviewDetails",
          attributes,
          relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: version.id } } },
        },
      },
    })
    console.log("CREATED App Review details and demo access")
  }
}

const version = await findVersion()
await ensureAppSettings()
await ensureVersionSettings(version)
const localization = await ensureVersionLocalization(version)
const appInfo = await ensureAppInfo()
await copyReformedAgeRating(appInfo)
await ensureCurrentAgeRating(appInfo)
await replaceScreenshots(localization)
await ensureReviewDetails(version)
await attachReleaseBuild(version)
console.log(`Mode: ${apply ? "apply" : "dry-run"}`)
