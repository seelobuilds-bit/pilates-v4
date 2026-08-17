#!/usr/bin/env node

import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"

const repoRoot = process.cwd()
const catalog = JSON.parse(fs.readFileSync(path.join(repoRoot, "ios-swift", "release-catalog.json"), "utf8"))

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return ""
  const value = process.argv[index + 1]
  return value && !value.startsWith("--") ? value : ""
}

const studioKey = arg("studio")
const apply = process.argv.includes("--apply")
const commitOnly = process.argv.includes("--commit-only")
const release = catalog.releases?.[studioKey]
const pollSeconds = Number(arg("poll-seconds") || "1800")

if (!release || !["reformed", "riverflow"].includes(studioKey)) {
  throw new Error("Pass an exact release target with --studio reformed|riverflow")
}
if (!release.appStoreConnectAppId) {
  throw new Error(`${studioKey} does not have an App Store Connect app ID in ios-swift/release-catalog.json`)
}
if (!Number.isInteger(pollSeconds) || pollSeconds < 0 || pollSeconds > 7200) {
  throw new Error("--poll-seconds must be an integer from 0 to 7200")
}
if (commitOnly && !apply) throw new Error("--commit-only requires --apply")

const keyId = String(process.env.ASC_KEY_ID || "").trim()
const issuerId = String(process.env.ASC_ISSUER_ID || "").trim()
const privateKeyPath = String(process.env.ASC_PRIVATE_KEY_PATH || "").trim()
for (const [label, value] of [
  ["ASC_KEY_ID", keyId],
  ["ASC_ISSUER_ID", issuerId],
  ["ASC_PRIVATE_KEY_PATH", privateKeyPath],
]) {
  if (!value) throw new Error(`${label} is required`)
}
if (!fs.existsSync(privateKeyPath)) throw new Error("ASC_PRIVATE_KEY_PATH does not exist")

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

function errorDetails(payload, status) {
  if (!Array.isArray(payload?.errors)) return `HTTP ${status}`
  return payload.errors
    .map((error) => `${error.code || status}: ${error.detail || error.title || "Request failed"}`)
    .join("; ")
}

async function request(apiPath, { method = "GET", body } = {}) {
  const retryable = ["GET", "PATCH"].includes(method)
  const attempts = retryable ? 6 : 1
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(`https://api.appstoreconnect.apple.com${apiPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${token()}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60000),
      })
      const text = await response.text()
      const payload = text ? JSON.parse(text) : null
      if (response.ok) return payload
      if (!(retryable && (response.status === 429 || response.status >= 500) && attempt < attempts)) {
        throw new Error(`${method} ${apiPath} failed: ${errorDetails(payload, response.status)}`)
      }
      console.log(`RETRY ${method} ${apiPath.split("?")[0]} after HTTP ${response.status} (${attempt}/${attempts})`)
    } catch (error) {
      if (!retryable || attempt === attempts || /^GET|^PATCH/.test(error.message || "")) throw error
      console.log(`RETRY ${method} ${apiPath.split("?")[0]} after network error (${attempt}/${attempts})`)
    }
    await sleep(Math.min(16000, 1000 * 2 ** (attempt - 1)))
  }
  throw new Error(`${method} ${apiPath} exhausted its retry budget`)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || repoRoot,
    encoding: options.encoding === undefined ? "utf8" : options.encoding,
    maxBuffer: 100 * 1024 * 1024,
  })
  if (result.status !== 0) {
    const output = `${result.stdout || ""}${result.stderr || ""}`.trim()
    throw new Error(`${command} failed (${result.status}):\n${output.slice(-12000)}`)
  }
  return result.stdout
}

function findIpa() {
  const exportPath = path.join(
    repoRoot,
    "ios-swift",
    "releases",
    studioKey,
    `${release.marketingVersion}-${release.buildNumber}`,
    "export",
  )
  if (!fs.existsSync(exportPath)) throw new Error(`Signed export does not exist at ${exportPath}`)
  const ipaFiles = fs.readdirSync(exportPath).filter((name) => name.endsWith(".ipa"))
  if (ipaFiles.length !== 1) throw new Error(`Expected exactly one IPA in ${exportPath}, found ${ipaFiles.length}`)
  return path.join(exportPath, ipaFiles[0])
}

function plistValue(filePath, key) {
  return run("plutil", ["-extract", key, "raw", "-o", "-", filePath]).trim()
}

function inspectIpa(ipaPath) {
  const entries = run("unzip", ["-Z1", ipaPath]).split(/\r?\n/).filter(Boolean)
  const infoEntries = entries.filter((entry) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry))
  if (infoEntries.length !== 1) throw new Error(`Expected one top-level app Info.plist in the IPA, found ${infoEntries.length}`)
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), `current-${studioKey}-ipa-`))
  try {
    const infoPath = path.join(temporaryDirectory, "Info.plist")
    const infoBytes = run("unzip", ["-p", ipaPath, infoEntries[0]], { encoding: null })
    fs.writeFileSync(infoPath, infoBytes, { mode: 0o600 })
    const actual = {
      bundleIdentifier: plistValue(infoPath, "CFBundleIdentifier"),
      marketingVersion: plistValue(infoPath, "CFBundleShortVersionString"),
      buildNumber: plistValue(infoPath, "CFBundleVersion"),
    }
    for (const [label, value, expected] of [
      ["bundle identifier", actual.bundleIdentifier, release.bundleIdentifier],
      ["marketing version", actual.marketingVersion, release.marketingVersion],
      ["build number", actual.buildNumber, release.buildNumber],
    ]) {
      if (String(value) !== String(expected)) throw new Error(`IPA ${label} is ${value}, expected ${expected}`)
    }
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true })
  }
}

function uploadState(upload) {
  return upload?.attributes?.state?.state || upload?.attributes?.state || "UNKNOWN"
}

function stateDetails(upload) {
  const state = upload?.attributes?.state
  const details = [...(state?.errors || []), ...(state?.warnings || [])]
  return details.map((detail) => detail?.message || detail?.code || detail?.description).filter(Boolean)
}

async function verifyApp() {
  const response = await request(`/v1/apps/${encodeURIComponent(release.appStoreConnectAppId)}`)
  const app = response.data
  if (app?.attributes?.bundleId !== release.bundleIdentifier) {
    throw new Error(
      `App Store Connect app ${release.appStoreConnectAppId} is ${app?.attributes?.bundleId || "unknown"}, expected ${release.bundleIdentifier}`,
    )
  }
  console.log(`PASS App Store app: ${app.attributes?.name || studioKey} (${app.id})`)
  return app
}

async function exactUploads(appId) {
  const query = new URLSearchParams({
    "filter[cfBundleShortVersionString]": String(release.marketingVersion),
    "filter[cfBundleVersion]": String(release.buildNumber),
    "filter[platform]": "IOS",
    limit: "200",
    sort: "-uploadedDate",
  })
  const response = await request(`/v1/apps/${encodeURIComponent(appId)}/buildUploads?${query}`)
  return response.data || []
}

async function createBuildUpload(appId) {
  const response = await request("/v1/buildUploads", {
    method: "POST",
    body: {
      data: {
        type: "buildUploads",
        attributes: {
          cfBundleShortVersionString: String(release.marketingVersion),
          cfBundleVersion: String(release.buildNumber),
          platform: "IOS",
        },
        relationships: { app: { data: { type: "apps", id: appId } } },
      },
    },
  })
  console.log(`CREATED build upload ${response.data.id}`)
  return response.data
}

async function uploadFiles(buildUploadId) {
  const response = await request(
    `/v1/buildUploads/${encodeURIComponent(buildUploadId)}/buildUploadFiles?limit=200`,
  )
  return response.data || []
}

async function createBuildUploadFile(buildUploadId, ipaPath, fileSize) {
  const response = await request("/v1/buildUploadFiles", {
    method: "POST",
    body: {
      data: {
        type: "buildUploadFiles",
        attributes: {
          assetType: "ASSET",
          fileName: path.basename(ipaPath),
          fileSize,
          uti: "com.apple.ipa",
        },
        relationships: {
          buildUpload: { data: { type: "buildUploads", id: buildUploadId } },
        },
      },
    },
  })
  console.log(`RESERVED IPA upload ${response.data.id}`)
  return response.data
}

async function readUploadFile(fileId) {
  const response = await request(`/v1/buildUploadFiles/${encodeURIComponent(fileId)}`)
  return response.data
}

function validateOperations(operations, fileSize) {
  if (!Array.isArray(operations) || operations.length === 0) throw new Error("Apple returned no IPA upload operations")
  const sorted = [...operations].sort((left, right) => Number(left.offset) - Number(right.offset))
  let cursor = 0
  for (const operation of sorted) {
    const offset = Number(operation.offset)
    const length = Number(operation.length)
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length <= 0) {
      throw new Error("Apple returned an invalid IPA upload byte range")
    }
    if (offset !== cursor) throw new Error(`Apple upload byte ranges are not contiguous at offset ${cursor}`)
    if (!operation.url || !operation.method) throw new Error("Apple returned an incomplete IPA upload operation")
    cursor += length
  }
  if (cursor !== fileSize) throw new Error(`Apple upload byte ranges cover ${cursor} bytes, expected ${fileSize}`)
  return sorted
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function uploadPart(operation, bytes, index, total) {
  const headers = Object.fromEntries(
    (operation.requestHeaders || []).map((header) => [String(header.name), String(header.value)]),
  )
  const body = bytes.subarray(Number(operation.offset), Number(operation.offset) + Number(operation.length))
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), `current-${studioKey}-upload-part-`))
  try {
    const partPath = path.join(temporaryDirectory, "part.bin")
    const configPath = path.join(temporaryDirectory, "curl.conf")
    fs.writeFileSync(partPath, body, { mode: 0o600 })
    const quote = (value) => `"${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`
    const headerLines = Object.entries(headers).map(([name, value]) => {
      if (!/^[A-Za-z0-9-]+$/.test(name) || /[\r\n]/.test(value)) throw new Error("Apple returned an unsafe upload header")
      return `header = ${quote(`${name}: ${value}`)}`
    })
    fs.writeFileSync(
      configPath,
      [
        "silent",
        "show-error",
        "fail",
        `request = ${quote(operation.method)}`,
        `url = ${quote(operation.url)}`,
        ...headerLines,
        `header = ${quote("Expect:")}`,
        `upload-file = ${quote(partPath)}`,
        "ipv4",
        "http1.1",
        "connect-timeout = 20",
        "max-time = 180",
        "output = /dev/null",
        `write-out = ${quote("HTTP %{http_code}; uploaded %{size_upload}; connect %{time_connect}s; first-byte %{time_starttransfer}s")}`,
        "",
      ].join("\n"),
      { mode: 0o600 },
    )

    let lastError = null
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const result = spawnSync("curl", ["--config", configPath], {
        cwd: temporaryDirectory,
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
      })
      if (result.status === 0) {
        console.log(`UPLOADED IPA part ${index + 1}/${total} (${body.length} bytes)`)
        return
      }
      const rawError = `${result.stderr || ""}${result.stdout || ""}`.trim() || `curl exit ${result.status}`
      lastError = rawError.replaceAll(operation.url, "[signed upload URL]")
      const sentBytes = Number(rawError.match(/uploaded\s+(\d+)/)?.[1] || "0")
      if (result.status === 28 && sentBytes === body.length) {
        console.log(
          `SENT IPA part ${index + 1}/${total} (${body.length} bytes); Apple response timed out, checksum commit will verify delivery`,
        )
        return
      }
      if (attempt === 6) break
      const delay = Math.min(16000, 1000 * 2 ** (attempt - 1))
      console.log(`RETRY IPA part ${index + 1}/${total} after ${lastError} (${attempt}/6)`)
      await sleep(delay)
    }
    throw new Error(`IPA part ${index + 1}/${total} failed after 6 attempts: ${lastError}`)
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true })
  }
}

async function commitUploadFile(fileId, checksum) {
  try {
    await request(`/v1/buildUploadFiles/${encodeURIComponent(fileId)}`, {
      method: "PATCH",
      body: {
        data: {
          type: "buildUploadFiles",
          id: fileId,
          attributes: {
            uploaded: true,
            sourceFileChecksums: {
              file: { algorithm: "MD5", hash: checksum },
            },
          },
        },
      },
    })
  } catch (error) {
    const current = await readUploadFile(fileId)
    const state = current.attributes?.assetDeliveryState?.state || current.attributes?.assetDeliveryState
    if (!["UPLOAD_COMPLETE", "COMPLETE"].includes(state)) throw error
    console.log(`PASS IPA checksum commit already accepted: ${state}`)
  }
  console.log(`COMMITTED IPA upload ${fileId}`)
}

async function readBuildUpload(buildUploadId) {
  const response = await request(`/v1/buildUploads/${encodeURIComponent(buildUploadId)}`)
  return response.data
}

async function waitForUpload(buildUpload) {
  const deadline = Date.now() + pollSeconds * 1000
  let current = buildUpload
  let previousState = ""
  while (true) {
    const state = uploadState(current)
    if (state !== previousState) console.log(`BUILD UPLOAD ${current.id}: ${state}`)
    previousState = state
    if (state === "COMPLETE") return current
    if (state === "FAILED") {
      const details = stateDetails(current)
      throw new Error(`Build upload ${current.id} failed${details.length ? `: ${details.join("; ")}` : ""}`)
    }
    if (Date.now() >= deadline) {
      console.log(`WAIT build upload ${current.id}: ${state}; polling window ended without changing the upload`)
      return current
    }
    await sleep(15000)
    current = await readBuildUpload(current.id)
  }
}

const ipaPath = findIpa()
inspectIpa(ipaPath)
const fileBytes = fs.readFileSync(ipaPath)
const checksum = crypto.createHash("md5").update(fileBytes).digest("hex")
console.log(`PASS signed IPA identity: ${studioKey} ${release.marketingVersion} (${release.buildNumber})`)
console.log(`PASS IPA size and checksum calculated: ${fileBytes.length} bytes`)

const app = await verifyApp()
const existing = await exactUploads(app.id)
for (const upload of existing) console.log(`INFO existing build upload ${upload.id}: ${uploadState(upload)}`)

let buildUpload = existing.find((upload) => uploadState(upload) === "COMPLETE")
  || existing.find((upload) => uploadState(upload) === "PROCESSING")
  || existing.find((upload) => uploadState(upload) === "AWAITING_UPLOAD")

if (buildUpload && ["COMPLETE", "PROCESSING"].includes(uploadState(buildUpload))) {
  console.log(`PASS reusable build upload ${buildUpload.id}: ${uploadState(buildUpload)}`)
  if (apply && uploadState(buildUpload) === "PROCESSING") await waitForUpload(buildUpload)
  process.exit(0)
}

if (!apply) {
  console.log(
    buildUpload
      ? `WOULD_RESUME build upload ${buildUpload.id}`
      : `WOULD_CREATE build upload for ${studioKey} ${release.marketingVersion} (${release.buildNumber})`,
  )
  process.exit(0)
}

if (!buildUpload) buildUpload = await createBuildUpload(app.id)
let files = await uploadFiles(buildUpload.id)
files = await Promise.all(files.map((file) => readUploadFile(file.id)))
for (const file of files) {
  const state = file.attributes?.assetDeliveryState?.state || file.attributes?.assetDeliveryState || "UNKNOWN"
  console.log(
    `INFO reserved file ${file.id}: ${file.attributes?.assetType || "unknown"}, ${file.attributes?.uti || "unknown"}, ${file.attributes?.fileName || "unknown"}, ${file.attributes?.fileSize || "?"} bytes, ${state}`,
  )
}
const ipaCandidates = files.filter((file) =>
  file.attributes?.assetType === "ASSET" &&
  file.attributes?.uti === "com.apple.ipa" &&
  file.attributes?.fileName === path.basename(ipaPath) &&
  Number(file.attributes?.fileSize) === fileBytes.length
)
if (ipaCandidates.length > 1) {
  throw new Error(`Build upload ${buildUpload.id} has ${ipaCandidates.length} exact IPA reservations; refusing an ambiguous resume`)
}
const mismatchedIpa = files.find((file) => file.attributes?.assetType === "ASSET" && !ipaCandidates.includes(file))
if (mismatchedIpa) {
  throw new Error(`Build upload ${buildUpload.id} has a different primary ASSET reservation; refusing to replace it`)
}
let uploadFile = ipaCandidates[0]
if (!uploadFile) uploadFile = await createBuildUploadFile(buildUpload.id, ipaPath, fileBytes.length)
uploadFile = await readUploadFile(uploadFile.id)

if (Number(uploadFile.attributes?.fileSize) !== fileBytes.length) {
  throw new Error(`Reserved IPA size is ${uploadFile.attributes?.fileSize}, expected ${fileBytes.length}`)
}
if (uploadFile.attributes?.fileName !== path.basename(ipaPath)) {
  throw new Error(`Reserved IPA is ${uploadFile.attributes?.fileName}, expected ${path.basename(ipaPath)}`)
}

const deliveryState = uploadFile.attributes?.assetDeliveryState?.state || uploadFile.attributes?.assetDeliveryState
if (!["UPLOAD_COMPLETE", "COMPLETE"].includes(deliveryState)) {
  if (commitOnly) {
    console.log(`COMMIT ONLY IPA upload ${uploadFile.id}; Apple will verify all bytes and the full MD5`)
  } else {
    const operations = validateOperations(uploadFile.attributes?.uploadOperations, fileBytes.length)
    for (let index = 0; index < operations.length; index += 1) {
      await uploadPart(operations[index], fileBytes, index, operations.length)
    }
  }
  await commitUploadFile(uploadFile.id, checksum)
} else {
  console.log(`PASS IPA upload file ${uploadFile.id}: ${deliveryState}`)
}

buildUpload = await readBuildUpload(buildUpload.id)
await waitForUpload(buildUpload)
