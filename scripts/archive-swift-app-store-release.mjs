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
const release = catalog.releases?.[studioKey]
const upload = process.argv.includes("--upload")
const xcodeUpload = process.argv.includes("--xcode-upload")
const resume = process.argv.includes("--resume")
const skipValidation = process.argv.includes("--skip-validation")
const validate = process.argv.includes("--validate") || (upload && !skipValidation)
const uploadTransport = arg("transport") || "Signiant"

if (!release || !["reformed", "riverflow"].includes(studioKey)) {
  throw new Error("Pass an exact release target with --studio reformed|riverflow")
}
if (!["Signiant", "Aspera", "HTTP"].includes(uploadTransport)) {
  throw new Error("--transport must be Signiant, Aspera, or HTTP")
}
if (upload && xcodeUpload) {
  throw new Error("Choose either --upload for API-key delivery or --xcode-upload for the signed-in Xcode account")
}
if (skipValidation && (!upload || !resume)) {
  throw new Error("--skip-validation is only allowed with --upload --resume for a previously validated IPA")
}

const credentialsPath = path.join(repoRoot, "mobile", "credentials.json")
if (!fs.existsSync(credentialsPath)) {
  throw new Error("Download the existing EAS iOS credentials to mobile/credentials.json first")
}
const credentials = JSON.parse(fs.readFileSync(credentialsPath, "utf8"))
const certificatePath = path.resolve(path.dirname(credentialsPath), credentials.ios?.distributionCertificate?.path || "")
const certificatePassword = credentials.ios?.distributionCertificate?.password
if (!fs.existsSync(certificatePath) || !certificatePassword) {
  throw new Error("The downloaded EAS distribution certificate is incomplete")
}

const profilePath = path.join(
  repoRoot,
  "ios-swift",
  "Signing",
  studioKey,
  `${studioKey}-app-store.mobileprovision`,
)
if (!fs.existsSync(profilePath)) {
  throw new Error(`Provisioning profile does not exist for ${studioKey}`)
}

const apiKeyId = String(process.env.ASC_KEY_ID || "").trim()
const apiIssuerId = String(process.env.ASC_ISSUER_ID || "").trim()
const apiPrivateKeyPath = String(process.env.ASC_PRIVATE_KEY_PATH || "").trim()
if ((validate || upload) && (!apiKeyId || !apiIssuerId || !apiPrivateKeyPath)) {
  throw new Error("ASC_KEY_ID, ASC_ISSUER_ID, and ASC_PRIVATE_KEY_PATH are required for validation or upload")
}
if ((validate || upload) && !fs.existsSync(apiPrivateKeyPath)) {
  throw new Error("ASC_PRIVATE_KEY_PATH does not exist")
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || repoRoot,
    encoding: options.encoding || "utf8",
    maxBuffer: 50 * 1024 * 1024,
    env: { ...process.env, ...(options.env || {}) },
  })
  if (result.status !== 0) {
    const output = `${result.stdout || ""}${result.stderr || ""}`.trim()
    throw new Error(`${command} failed (${result.status}):\n${output.slice(-12000)}`)
  }
  return result
}

function writePlist(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value), { mode: 0o600 })
  run("plutil", ["-convert", "xml1", filePath])
}

function plistValue(filePath, keyPath) {
  return run("plutil", ["-extract", keyPath, "raw", "-o", "-", filePath]).stdout.trim()
}

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), `current-${studioKey}-app-store-`))
const keychainPath = path.join(temporaryDirectory, "release.keychain-db")
const keychainPassword = crypto.randomBytes(32).toString("hex")
const decodedProfilePath = path.join(temporaryDirectory, "profile.plist")
const exportOptionsPath = path.join(temporaryDirectory, "ExportOptions.plist")
let installedProfilePath = null
let installedProfileWasNew = false
const localSigningPath = studioKey === "reformed"
  ? path.join(repoRoot, "ios-swift", "CurrentNativeApp", "Config", "LocalSigning.xcconfig")
  : path.join(repoRoot, "ios-swift", "RiverflowNativeApp", "Config", "LocalSigning.xcconfig")
let originalLocalSigning = null
let wroteLocalSigning = false
let originalKeychains = null

function cleanup() {
  if (wroteLocalSigning) {
    if (originalLocalSigning === null) {
      fs.rmSync(localSigningPath, { force: true })
    } else {
      fs.writeFileSync(localSigningPath, originalLocalSigning, { mode: 0o600 })
    }
  }
  if (originalKeychains) {
    spawnSync("security", ["list-keychains", "-d", "user", "-s", ...originalKeychains], { encoding: "utf8" })
  }
  if (installedProfileWasNew && installedProfilePath) {
    fs.rmSync(installedProfilePath, { force: true })
  }
  spawnSync("security", ["delete-keychain", keychainPath], { encoding: "utf8" })
  fs.rmSync(temporaryDirectory, { recursive: true, force: true })
}

process.on("SIGINT", () => {
  cleanup()
  process.exit(130)
})
process.on("SIGTERM", () => {
  cleanup()
  process.exit(143)
})

try {
  if (validate || upload) {
    const privateKeysDirectory = path.join(temporaryDirectory, "private_keys")
    fs.mkdirSync(privateKeysDirectory, { recursive: true })
    fs.copyFileSync(apiPrivateKeyPath, path.join(privateKeysDirectory, `AuthKey_${apiKeyId}.p8`))
  }
  const profileXml = run("security", ["cms", "-D", "-i", profilePath]).stdout
  fs.writeFileSync(decodedProfilePath, profileXml, { mode: 0o600 })
  const profile = {
    UUID: plistValue(decodedProfilePath, "UUID"),
    Name: plistValue(decodedProfilePath, "Name"),
    ExpirationDate: plistValue(decodedProfilePath, "ExpirationDate"),
    applicationIdentifier: plistValue(decodedProfilePath, "Entitlements.application-identifier"),
  }
  const expectedApplicationIdentifier = `${release.teamId || "QD4897N7DH"}.${release.bundleIdentifier}`
  if (profile.applicationIdentifier !== expectedApplicationIdentifier) {
    throw new Error(`Profile is bound to ${profile.applicationIdentifier || "unknown"}, expected ${expectedApplicationIdentifier}`)
  }
  if (profile.ExpirationDate && Date.parse(profile.ExpirationDate) <= Date.now()) {
    throw new Error(`Provisioning profile ${profile.UUID} is expired`)
  }
  let profileApplePayMerchantIds = []
  try {
    const profileEntitlements = JSON.parse(
      run("plutil", [
        "-extract",
        "Entitlements",
        "json",
        "-o",
        "-",
        decodedProfilePath,
      ]).stdout,
    )
    profileApplePayMerchantIds = profileEntitlements?.["com.apple.developer.in-app-payments"] || []
  } catch {
    profileApplePayMerchantIds = []
  }
  if (!profileApplePayMerchantIds.includes(release.applePayMerchantIdentifier)) {
    throw new Error(
      `Provisioning profile ${profile.UUID} does not include Apple Pay merchant ${release.applePayMerchantIdentifier}`,
    )
  }

  const provisioningDirectory = path.join(os.homedir(), "Library", "Developer", "Xcode", "UserData", "Provisioning Profiles")
  fs.mkdirSync(provisioningDirectory, { recursive: true })
  installedProfilePath = path.join(provisioningDirectory, `${profile.UUID}.mobileprovision`)
  installedProfileWasNew = !fs.existsSync(installedProfilePath)
  fs.copyFileSync(profilePath, installedProfilePath)

  run("security", ["create-keychain", "-p", keychainPassword, keychainPath])
  run("security", ["set-keychain-settings", "-lut", "21600", keychainPath])
  run("security", ["unlock-keychain", "-p", keychainPassword, keychainPath])
  run("security", [
    "import", certificatePath,
    "-k", keychainPath,
    "-P", certificatePassword,
    "-T", "/usr/bin/codesign",
    "-T", "/usr/bin/security",
  ])
  run("security", [
    "set-key-partition-list",
    "-S", "apple-tool:,apple:",
    "-s",
    "-k", keychainPassword,
    keychainPath,
  ])
  const identities = run("security", ["find-identity", "-v", "-p", "codesigning", keychainPath]).stdout
  const signingIdentities = Array.from(
    identities.matchAll(/\d+\)\s+([A-F0-9]{40})\s+"([^"]+)"/g),
    (match) => ({ hash: match[1], name: match[2] }),
  )
  const identityHash = signingIdentities.find((identity) => /Distribution/i.test(identity.name))?.hash
  if (!identityHash) {
    throw new Error(`The recovered keychain does not contain a valid code-signing identity:\n${identities.trim()}`)
  }
  originalKeychains = Array.from(
    run("security", ["list-keychains", "-d", "user"]).stdout.matchAll(/"([^"]+)"/g),
    (match) => match[1],
  )
  run("security", ["list-keychains", "-d", "user", "-s", keychainPath, ...originalKeychains])

  originalLocalSigning = fs.existsSync(localSigningPath)
    ? fs.readFileSync(localSigningPath)
    : null
  fs.writeFileSync(
    localSigningPath,
    [
      "CURRENT_CODE_SIGN_STYLE = Manual",
      `DEVELOPMENT_TEAM = ${release.teamId || "QD4897N7DH"}`,
      `CURRENT_CODE_SIGN_IDENTITY = ${identityHash}`,
      `CURRENT_PROVISIONING_PROFILE_SPECIFIER = ${profile.Name}`,
      "",
    ].join("\n"),
    { mode: 0o600 },
  )
  wroteLocalSigning = true

  const releaseDirectory = path.join(
    repoRoot,
    "ios-swift",
    "releases",
    studioKey,
    `${release.marketingVersion}-${release.buildNumber}`,
  )
  const archivePath = path.join(releaseDirectory, `${release.scheme}.xcarchive`)
  const exportPath = path.join(releaseDirectory, "export")
  const archiveExists = fs.existsSync(archivePath)
  const exportExists = fs.existsSync(exportPath)
  if ((exportExists || archiveExists) && !resume) {
    throw new Error(`Release output already exists at ${releaseDirectory}; preserve it and increment the build number before rebuilding`)
  }
  if (resume && !archiveExists) {
    throw new Error(`Cannot resume because ${archivePath} does not exist`)
  }
  fs.mkdirSync(releaseDirectory, { recursive: true })

  if (resume) {
    console.log(`RESUME ${studioKey} ${release.marketingVersion} (${release.buildNumber})`)
  } else {
    console.log(`ARCHIVE ${studioKey} ${release.marketingVersion} (${release.buildNumber})`)
    run("xcodebuild", [
      "-project", path.join(repoRoot, "ios-swift", "CurrentNativeApp.xcodeproj"),
      "-scheme", release.scheme,
      "-configuration", "Release",
      "-destination", "generic/platform=iOS",
      "-archivePath", archivePath,
      `OTHER_CODE_SIGN_FLAGS=--keychain ${keychainPath}`,
      "archive",
    ])
  }

  const applicationPropertiesPath = path.join(archivePath, "Info.plist")
  for (const [label, actual, expected] of [
    ["bundle ID", plistValue(applicationPropertiesPath, "ApplicationProperties.CFBundleIdentifier"), release.bundleIdentifier],
    ["marketing version", plistValue(applicationPropertiesPath, "ApplicationProperties.CFBundleShortVersionString"), release.marketingVersion],
    ["build number", plistValue(applicationPropertiesPath, "ApplicationProperties.CFBundleVersion"), release.buildNumber],
  ]) {
    if (String(actual) !== String(expected)) {
      throw new Error(`Archived ${label} is ${actual || "missing"}, expected ${expected}`)
    }
  }

  writePlist(exportOptionsPath, {
    destination: xcodeUpload ? "upload" : "export",
    manageAppVersionAndBuildNumber: false,
    method: "app-store-connect",
    provisioningProfiles: {
      [release.bundleIdentifier]: profile.Name,
    },
    signingCertificate: identityHash,
    signingStyle: "manual",
    stripSwiftSymbols: true,
    teamID: release.teamId || "QD4897N7DH",
    uploadSymbols: true,
  })

  if (xcodeUpload) {
    const uploadExportPath = path.join(temporaryDirectory, "upload-output")
    console.log(`UPLOAD ${studioKey} via signed-in Xcode account`)
    run("xcodebuild", [
      "-exportArchive",
      "-archivePath", archivePath,
      "-exportPath", uploadExportPath,
      "-exportOptionsPlist", exportOptionsPath,
      "-allowProvisioningUpdates",
      `OTHER_CODE_SIGN_FLAGS=--keychain ${keychainPath}`,
    ])
    console.log(`PASS App Store upload accepted: ${studioKey}`)
  } else {
    if (exportExists) {
      console.log(`REUSE EXPORT ${studioKey}`)
    } else {
      console.log(`EXPORT ${studioKey}`)
      run("xcodebuild", [
        "-exportArchive",
        "-archivePath", archivePath,
        "-exportPath", exportPath,
        "-exportOptionsPlist", exportOptionsPath,
        `OTHER_CODE_SIGN_FLAGS=--keychain ${keychainPath}`,
      ])
    }
    const ipaFiles = fs.readdirSync(exportPath).filter((name) => name.endsWith(".ipa"))
    if (ipaFiles.length !== 1) {
      throw new Error(`Expected one IPA in ${exportPath}, found ${ipaFiles.length}`)
    }
    const ipaPath = path.join(exportPath, ipaFiles[0])
    console.log(`PASS signed IPA: ${ipaPath}`)

    if (validate) {
      console.log(`VALIDATE ${studioKey}`)
      run("xcrun", [
        "altool", "--validate-app",
        "-f", ipaPath,
        "-t", "ios",
        "--apiKey", apiKeyId,
        "--apiIssuer", apiIssuerId,
      ], { cwd: temporaryDirectory })
      console.log(`PASS App Store validation: ${studioKey}`)
    }

    if (upload) {
      console.log(`UPLOAD ${studioKey} via ${uploadTransport}`)
      const uploadArguments = [
        "iTMSTransporter",
        "-m", "upload",
        "-assetFile", ipaPath,
        "-apiKey", apiKeyId,
        "-apiIssuer", apiIssuerId,
        "-t", uploadTransport,
        "-vp", "text",
      ]
      if (uploadTransport !== "HTTP") uploadArguments.push("-k", "100000")
      run("xcrun", uploadArguments, { cwd: temporaryDirectory })
      console.log(`PASS upload accepted: ${studioKey}`)
    }
  }
} finally {
  cleanup()
}
