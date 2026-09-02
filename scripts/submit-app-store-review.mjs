#!/usr/bin/env node

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const catalog = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "ios-swift", "release-catalog.json"), "utf8"),
)

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return ""
  const value = process.argv[index + 1]
  return value && !value.startsWith("--") ? value : ""
}

const studioKey = arg("studio")
const apply = process.argv.includes("--apply")
const cancel = process.argv.includes("--cancel")
const release = catalog.releases?.[studioKey]

if (!release || !["reformed", "riverflow"].includes(studioKey)) {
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
  const payload = base64url(JSON.stringify({
    iss: issuerId,
    iat: now,
    exp: now + 900,
    aud: "appstoreconnect-v1",
  }))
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
  if (response.status === 204) return null
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const details = Array.isArray(payload?.errors)
      ? payload.errors
        .map((error) => `${error.code || response.status}: ${error.detail || error.title || "Request failed"}`)
        .join("; ")
      : `HTTP ${response.status}`
    throw new Error(`${method} ${apiPath} failed: ${details}`)
  }
  return payload
}

async function findVersion() {
  const query = new URLSearchParams({
    "filter[platform]": "IOS",
    "filter[versionString]": String(release.marketingVersion),
    limit: "20",
  })
  const versions = await request(
    `/v1/apps/${encodeURIComponent(release.appStoreConnectAppId)}/appStoreVersions?${query}`,
  )
  const version = versions.data?.find(
    (item) => item.attributes?.versionString === String(release.marketingVersion),
  )
  if (!version) {
    throw new Error(`App Store version ${release.marketingVersion} does not exist for ${studioKey}`)
  }
  return version
}

function isAlreadySubmitted(version) {
  return [
    "WAITING_FOR_REVIEW",
    "IN_REVIEW",
    "PENDING_DEVELOPER_RELEASE",
    "PENDING_APPLE_RELEASE",
    "PROCESSING_FOR_APP_STORE",
    "READY_FOR_SALE",
  ].includes(version.attributes?.appStoreState)
}

async function findReadySubmission() {
  const query = new URLSearchParams({
    "filter[state]": "READY_FOR_REVIEW",
    "filter[platform]": "IOS",
    limit: "200",
  })
  const submissions = await request(
    `/v1/apps/${encodeURIComponent(release.appStoreConnectAppId)}/reviewSubmissions?${query}`,
  )
  if ((submissions.data || []).length > 1) {
    throw new Error(`Apple returned multiple ready iOS review submissions for ${studioKey}`)
  }
  return submissions.data?.[0] || null
}

async function findActiveSubmission(version) {
  const state = version.attributes?.appStoreState
  if (!["WAITING_FOR_REVIEW", "IN_REVIEW"].includes(state)) {
    throw new Error(
      `App Store version ${release.marketingVersion} cannot be canceled from state ${state || "UNKNOWN"}`,
    )
  }
  const query = new URLSearchParams({
    "filter[state]": state,
    "filter[platform]": "IOS",
    limit: "200",
  })
  const submissions = await request(
    `/v1/apps/${encodeURIComponent(release.appStoreConnectAppId)}/reviewSubmissions?${query}`,
  )
  if ((submissions.data || []).length !== 1) {
    throw new Error(
      `Expected one ${state} iOS review submission for ${studioKey}; Apple returned ${(submissions.data || []).length}`,
    )
  }
  const submission = submissions.data[0]
  const items = await request(
    `/v1/reviewSubmissions/${encodeURIComponent(submission.id)}/items?include=appStoreVersion&limit=200`,
  )
  const containsVersion = (items.included || []).some(
    (item) => item.type === "appStoreVersions" && item.id === version.id,
  )
  if (!containsVersion) {
    throw new Error(
      `Active review submission ${submission.id} does not contain version ${release.marketingVersion}`,
    )
  }
  return submission
}

async function cancelSubmission(submission) {
  if (!apply) {
    console.log(`WOULD_CANCEL review submission ${submission.id}`)
    return submission
  }
  const updated = await request(`/v1/reviewSubmissions/${encodeURIComponent(submission.id)}`, {
    method: "PATCH",
    body: {
      data: {
        type: "reviewSubmissions",
        id: submission.id,
        attributes: { canceled: true },
      },
    },
  })
  console.log(
    `CANCELED ${studioKey} ${release.marketingVersion} review submission ${submission.id}: ${updated.data.attributes?.state || "UNKNOWN"}`,
  )
  return updated.data
}

async function createSubmission() {
  const created = await request("/v1/reviewSubmissions", {
    method: "POST",
    body: {
      data: {
        type: "reviewSubmissions",
        attributes: { platform: "IOS" },
        relationships: {
          app: { data: { type: "apps", id: release.appStoreConnectAppId } },
        },
      },
    },
  })
  console.log(`CREATED review submission: ${created.data.id}`)
  return created.data
}

async function ensureVersionItem(submission, version) {
  const items = await request(
    `/v1/reviewSubmissions/${encodeURIComponent(submission.id)}/items?include=appStoreVersion&limit=200`,
  )
  const existing = (items.included || []).some(
    (item) => item.type === "appStoreVersions" && item.id === version.id,
  )
  if (existing) {
    console.log(`PASS version ${release.marketingVersion} is in review submission ${submission.id}`)
    return
  }
  if (!apply) {
    console.log(`WOULD_ADD version ${release.marketingVersion} to review submission ${submission.id}`)
    return
  }
  const created = await request("/v1/reviewSubmissionItems", {
    method: "POST",
    body: {
      data: {
        type: "reviewSubmissionItems",
        relationships: {
          reviewSubmission: {
            data: { type: "reviewSubmissions", id: submission.id },
          },
          appStoreVersion: {
            data: { type: "appStoreVersions", id: version.id },
          },
        },
      },
    },
  })
  console.log(`ADDED version ${release.marketingVersion} to review submission (${created.data.id})`)
}

async function submit(submission) {
  if (!apply) {
    console.log(`WOULD_SUBMIT review submission ${submission.id}`)
    return submission
  }
  const updated = await request(`/v1/reviewSubmissions/${encodeURIComponent(submission.id)}`, {
    method: "PATCH",
    body: {
      data: {
        type: "reviewSubmissions",
        id: submission.id,
        attributes: { submitted: true },
      },
    },
  })
  console.log(
    `SUBMITTED ${studioKey} ${release.marketingVersion} (${release.buildNumber}): ${updated.data.attributes?.state || "UNKNOWN"}`,
  )
  return updated.data
}

const version = await findVersion()
console.log(
  `PASS App Store version ${release.marketingVersion}: ${version.attributes?.appStoreState || "UNKNOWN"} (${version.id})`,
)
if (cancel) {
  const submission = await findActiveSubmission(version)
  console.log(`PASS active review submission contains version ${release.marketingVersion}: ${submission.id}`)
  await cancelSubmission(submission)
} else if (isAlreadySubmitted(version)) {
  console.log(`ALREADY_SUBMITTED ${studioKey} ${release.marketingVersion}: ${version.attributes.appStoreState}`)
} else {
  let submission = await findReadySubmission()
  if (!submission && !apply) {
    console.log(`WOULD_CREATE iOS review submission for ${studioKey}`)
    console.log(`WOULD_ADD version ${release.marketingVersion} to the new review submission`)
    console.log("WOULD_SUBMIT the new review submission")
  } else {
    submission = submission || await createSubmission()
    await ensureVersionItem(submission, version)
    await submit(submission)
  }
}
console.log(`Mode: ${apply ? "apply" : "dry-run"}`)
